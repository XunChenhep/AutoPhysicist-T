import { isDeepStrictEqual } from "node:util";
import type { IdeaPresentationContext } from "../v4/ideaPresentationContext.js";

type Row = Record<string, unknown>;
type Origin = "raw" | "merged";
const record = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);
const operations = new Set(["action", "read", "reason", "evidence", "issues", "blockingIssues", "boundaryComplete"]);
export interface IdeaAuthoringRemainder {
  responses: Origin[];
  path: string;
  authoredValue: unknown;
  reason: string;
}

/** Determine which archived author values cannot be indexed as duplicate
 * accepted content. This is a display-only comparison, never a decoder or a
 * scientific repair. It expands only original, unambiguous identity aliases;
 * unmatched values remain exact. It does not trim or normalize prose. */
export function ideaAuthoringRemainders(accepted: Row, audit: Row, context: IdeaPresentationContext): IdeaAuthoringRemainder[] {
  const output: IdeaAuthoringRemainder[] = [];
  const emit = (origin: Origin, path: string, authoredValue: unknown, reason: string) => {
    const existing = output.find(row => row.path === path && row.reason === reason && isDeepStrictEqual(row.authoredValue, authoredValue));
    if (existing) { if (!existing.responses.includes(origin)) existing.responses.push(origin); }
    else output.push({ responses: [origin], path, authoredValue: structuredClone(authoredValue), reason });
  };
  const quarantined = (path: string, value: unknown) => {
    const matches = Array.isArray(audit.quarantinedRows) ? audit.quarantinedRows.filter(row => record(row)
      && typeof row.path === "string" && row.path.replace(/^\./, "") === path && typeof row.rawJson === "string") : [];
    if (matches.length !== 1) return false;
    try { return isDeepStrictEqual(JSON.parse((matches[0] as Row).rawJson as string), value); } catch { return false; }
  };
  const identity = (key: string, value: unknown): unknown => {
    if (typeof value !== "string") return value;
    if (["evidenceIds", "evidenceArtifactId"].includes(key)) {
      const matches = context.artifactAliases.filter(row => row.ref === value || row.artifactId === value);
      if (matches.length === 1) return matches[0].artifactId;
    }
    if (key === "sourceEntryIds") {
      const matches = context.sourceEntries.filter(row => row.ref === value || row.sourceEntryId === value);
      if (matches.length === 1) return matches[0].sourceEntryId;
    }
    if (["candidateId", "selectedCandidateIds"].includes(key)) {
      const matches = context.candidates.filter(row => row.ref === value || row.id === value);
      if (matches.length === 1) return matches[0].id;
    }
    return value;
  };
  const compare = (origin: Origin, source: unknown, target: unknown, path: string, key: string, depth = 0): void => {
    if (isDeepStrictEqual(source, target)) return;
    if (depth > 64) { emit(origin, path, source, "Deep authored content was not proven to be an exact accepted duplicate."); return; }
    // Native string-list shorthand is mechanical only when the accepted value
    // is a string array. No other scalar, enum or object coercion is attempted.
    if (typeof source === "string" && Array.isArray(target) && target.every(item => typeof item === "string")) {
      if (target.length === 1 && isDeepStrictEqual(identity(key, source), target[0])) return;
    }
    if (Array.isArray(source) && Array.isArray(target)) {
      if (source.length !== target.length) {
        emit(origin, path, source, "Authored array length differs from the accepted field; no entries were discarded."); return;
      }
      source.forEach((value, index) => compare(origin, value, target[index], `${path}[${index}]`, key, depth + 1));
      return;
    }
    if (record(source) && record(target)) {
      const additions = Object.keys(target).filter(name => !Object.hasOwn(source, name));
      const copyFields = new Set(["target.selectionArtifactId", "target.selectedCandidateIds", "target.question",
        "targetNovelty.assessedTarget", "claimEvidenceContract.targetQuestion"]);
      const generatedId = /^(candidates|claimEvidenceContract\.(claims|dependencies|obligations))\[(\d+)\]$/.exec(path);
      const expectedId = generatedId ? `${generatedId[1] === "candidates" ? "I" : generatedId[1].endsWith("claims") ? "C"
        : generatedId[1].endsWith("dependencies") ? "D" : "O"}${Number(generatedId[3]) + 1}` : null;
      const comparison = Object.hasOwn(source, "ref") && /(?:^|\.)(?:closestWorks|workComparisons)\[\d+\]$/.test(path);
      if (additions.some(name => !(Array.isArray(target[name]) && target[name].length === 0)
        && !copyFields.has(`${path}.${name}`) && !(name === "id" && expectedId !== null && target.id === expectedId)
        && !(comparison && ["evidenceArtifactId", "accessLevel", "locator"].includes(name)))) {
        emit(origin, path, source, "Accepted object has additional nonmechanical fields; the authored object is retained in full."); return;
      }
      for (const [name, value] of Object.entries(source)) {
        const childPath = path ? `${path}.${name}` : name;
        if (name === "ref" && /(?:^|\.)(?:closestWorks|workComparisons)\[\d+\]$/.test(path)) {
          const matches = context.references.filter(row => row.aliases.includes(String(value)) && /^L[1-9]\d*$/.test(String(value)));
          if (matches.length === 1 && matches[0].evidenceArtifactId === target.evidenceArtifactId) continue;
          emit(origin, childPath, value, "The original literature alias does not bind this accepted comparison.");
        } else if (Object.hasOwn(target, name)) compare(origin, value, target[name], childPath, name, depth + 1);
        else if (!quarantined(childPath, value)) emit(origin, childPath, value, "Additional authored field is absent from accepted science and the printed quarantine.");
      }
      return;
    }
    if (!isDeepStrictEqual(identity(key, source), target))
      emit(origin, path, source, "Authored value differs from the accepted field after exact original identity expansion.");
  };
  let merged: Row | null = null;
  try { const value = JSON.parse(String(audit.mergedResponseJson)); if (record(value)) merged = value; } catch { /* retained below */ }
  for (const origin of ["raw", "merged"] as const) {
    const serialized = audit[origin === "raw" ? "rawResponse" : "mergedResponseJson"];
    let parsed: unknown;
    try { parsed = JSON.parse(String(serialized)); } catch {
      emit(origin, "$", serialized, "The exact archived response could not be parsed as a JSON object for duplicate comparison."); continue;
    }
    if (!record(parsed)) { emit(origin, "$", parsed, "The archived response is not a supported authoring object."); continue; }
    // A bound format patch repeats only its own patched values. Its missing
    // fields are not missing science, and the final merged result is compared
    // separately. Unknown siblings prevent this special case.
    const source = origin === "raw" && Object.keys(parsed).length === 1 && record(parsed.patch) ? parsed.patch : parsed;
    for (const [key, value] of Object.entries(source)) {
      if (operations.has(key)) {
        if (origin === "raw" && (!merged || !Object.hasOwn(merged, key) || !isDeepStrictEqual(value, merged[key])))
          emit(origin, key, value, "Raw operational value differs from the separately printed merged author declaration.");
      } else if (Object.hasOwn(accepted, key)) compare(origin, value, accepted[key], key, key);
      else if (!quarantined(key, value)) emit(origin, key, value, "Additional authored field is absent from accepted science and the printed quarantine.");
    }
  }
  return output;
}
