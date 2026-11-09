import { V4ResultValidationError } from "./contract.js";

export type AssessmentObject = Record<string, unknown>;
export const assessmentObject = (value: unknown): value is AssessmentObject => !!value && typeof value === "object" && !Array.isArray(value);
export const assessmentText = (value: unknown): value is string => typeof value === "string" && !!value.trim();
export function assessmentError(message: string): never { throw new V4ResultValidationError([message]); }

/** ONE declared-reading rule for every native compact assessment template. It generalises the limited Final
 *  Report check in forwardCompletion.ts to the four templates that carry a `read` slot, with the same three
 *  conjuncts and the same refusal to demand completeness:
 *    1. every declared read is a representation this request actually supplied;
 *    2. the bound subject, when this request supplied it, is declared read;
 *    3. nothing this answer cites may lie outside its own declaration.
 *  Completeness is never required, because completeness is not checkable. Citing unread material is.
 *  `units` is the sub-artifact granularity only Source supplies (its source chunks). A chunk is PART of its
 *  artifact, so naming the artifact declares every chunk this request supplied for it, and naming a chunk
 *  declares that chunk and records its owning artifact at the artifact granularity the decision layer can
 *  express. A template that passes no units reduces to exactly the forwardCompletion rule. */
export const READING_DECLARATION_REFUSAL = "Explicit truthful read declaration required: send read:'all' after actually reading every complete supplied representation in READ_MANIFEST, or the exact nonempty array of the supplied identities you did read in full; an omitted key, false, an empty array and any other value declare no reading";
export const READING_DECLARATION_RULE = "read is your own reading declaration, and a truthful partial one is an ordinary accepted answer here: not a downgrade, not a repair round, not an extra call and not a scientific finding. Send read:'all' when you actually read every complete supplied representation, or the exact nonempty array of the supplied identities you did read in full, for example read:['<identity>','<identity>']. Every identity you declare must be one this request actually supplied, and your declaration must reach the bound subject when this request supplied it. An omitted key, false, an empty array and any other value declare no reading and reject the whole response. What you leave out is simply recorded unread and costs you no allowance or repair, so asserting 'all' is never required in order to be accepted. But everything this same answer cites must lie inside your declaration: cite only what you declared reading, and leave the rest unassessed. Reading is never review, scientific support or acceptance.";
export interface DeclaredReading {
  readonly ids: string[];
  readonly unitIds: string[];
  readonly complete: boolean;
  readonly declaration: "author_declared_all_supplied_text" | "author_declared_partial_supplied_text";
  declares(id: string): boolean;
  declaresUnit(unitId: string): boolean;
  cite(path: string, id: string): string;
}
export function declaredReading(options: {
  read: unknown;
  supplied: readonly string[];
  subjectId?: string;
  aliases?: ReadonlyArray<{ ref: string; id: string }>;
  units?: { ownerId: string; ids: readonly string[] };
}): DeclaredReading {
  const supplied = options.supplied, owner = options.units?.ownerId, allUnits = options.units?.ids ?? [];
  const complete = options.read === "all";
  const entries: string[] = complete ? []
    : Array.isArray(options.read) && options.read.length > 0 && options.read.every(assessmentText) ? options.read as string[]
      : assessmentError(`${READING_DECLARATION_REFUSAL}.`);
  const ids: string[] = [], unitIds: string[] = [];
  const add = (list: string[], value: string) => { if (!list.includes(value)) list.push(value); };
  if (complete) { for (const id of supplied) add(ids, id); for (const unit of allUnits) add(unitIds, unit); }
  else for (const entry of entries) {
    const alias = (options.aliases ?? []).filter(row => row.ref === entry);
    const value = supplied.includes(entry) || allUnits.includes(entry) ? entry : alias.length === 1 ? alias[0].id : entry;
    if (supplied.includes(value)) { add(ids, value); if (value === owner) for (const unit of allUnits) add(unitIds, unit); continue; }
    if (allUnits.includes(value)) { add(unitIds, value); if (owner !== undefined && supplied.includes(owner)) add(ids, owner); continue; }
    assessmentError(`${READING_DECLARATION_REFUSAL}. This request did not supply ${entry}.`);
  }
  if (options.subjectId !== undefined && supplied.includes(options.subjectId) && !ids.includes(options.subjectId))
    assessmentError(`${READING_DECLARATION_REFUSAL}. Your declaration must also reach the bound subject ${options.subjectId}, which this request supplied; an assessment of material you did not read is not an assessment of it.`);
  // The recorded label follows COVERAGE, not the literal token: an answer that lists every supplied
  // identity explicitly declared exactly as much as read:"all" did, and must not read as "partial".
  const exhaustive = complete || supplied.every(id => ids.includes(id)) && allUnits.every(unit => unitIds.includes(unit));
  return { ids, unitIds, complete,
    declaration: exhaustive ? "author_declared_all_supplied_text" : "author_declared_partial_supplied_text",
    declares: id => ids.includes(id), declaresUnit: unitId => unitIds.includes(unitId),
    cite: (path, id) => { if (!ids.includes(id)) assessmentError(`${path} cites ${id}, which this answer did not declare reading; cite only what your read declaration names, or declare reading it.`); return id; } };
}

/** Remove only a whole-response Markdown wrapper. Never guess missing JSON/science or use last-key-wins. */
export function parseCompactAssessment(raw: string): AssessmentObject {
  const trimmed = raw.trim(), fence = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  const json = fence ? fence[1] : trimmed;
  let value: unknown;
  try { value = JSON.parse(json); } catch { return assessmentError("Return one complete small JSON object; incomplete or ambiguous JSON cannot be guessed."); }
  if (!assessmentObject(value)) assessmentError("Return a small JSON object, not an array or prose.");
  const containers: Array<Set<string> | null> = [];
  for (let at = 0; at < json.length;) {
    const token = json[at];
    if (token === '"') {
      const start = at++;
      while (at < json.length) { if (json[at] === "\\") at += 2; else if (json[at++] === '"') break; }
      const end = at;
      while (at < json.length && /\s/.test(json[at])) at++;
      if (json[at] === ":") {
        const names = containers.at(-1)!; const name: string = JSON.parse(json.slice(start, end));
        if (names.has(name)) assessmentError("Duplicate JSON member names are ambiguous; return one complete object without duplicate keys.");
        names.add(name);
      }
    } else {
      if (token === "{" || token === "[") containers.push(token === "{" ? new Set<string>() : null);
      else if (token === "}" || token === "]") containers.pop();
      at++;
    }
  }
  const queue: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  while (queue.length) {
    const item = queue.pop()!;
    if (item.depth > 60 || typeof item.value === "number" && !Number.isFinite(item.value)) assessmentError("JSON contains excessive nesting or a non-finite number.");
    if (item.value && typeof item.value === "object") for (const child of Object.values(item.value)) queue.push({ value: child, depth: item.depth + 1 });
  }
  return value;
}
