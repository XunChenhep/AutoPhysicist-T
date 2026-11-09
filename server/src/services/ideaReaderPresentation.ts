import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { IdeaPresentationContext } from "../v4/ideaPresentationContext.js";
import { ideaAuthoringRemainders } from "./ideaAuthoringRemainders.js";

type Row = Record<string, unknown>;
export interface IdeaReaderText {
  literal: (value: string) => string;
  prose: (value: string) => string;
}
const record = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value);
const label = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, x => x.toUpperCase());
const empty = (value: unknown) => Array.isArray(value) && value.length === 0;

/** A lossless reader projection of an already bound native Idea artifact.
 * Reordering is structural. Only exact mechanical copies are indexed instead
 * of repeated; no scientific judgment or notation inference occurs here. */
export function renderIdeaReaderBody(value: Row, audit: Row, context: IdeaPresentationContext, text: IdeaReaderText): string[] {
  const out: string[] = [], usedAliases = new Set<string>(), usedSources = new Set<string>();
  const literal = text.literal, prose = text.prose;
  const link = (value: string) => {
    try {
      const url = new URL(value);
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password
        && !/[\\\s]/u.test(value)) {
        const target = url.href.replace(/[{}^]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
          .replace(/[%#$&_]/g, c => `\\${c}`);
        return `\\href{${target}}{${literal(value)}}`;
      }
    } catch { /* Unsafe display URLs remain inert. */ }
    return literal(value);
  };
  const bodyString = JSON.stringify(value, (key, item) => key === "ideaAssessment" ? undefined : item);
  for (const item of context.artifactAliases) if (new RegExp(`\\b${item.ref}\\b`).test(bodyString)) usedAliases.add(item.ref);
  for (const item of context.sourceEntries) if (new RegExp(`\\b${item.ref}\\b`).test(bodyString)) usedSources.add(item.ref);
  const candidate = (id: unknown) => {
    const name = context.candidates.find(item => item.id === id || item.ref === id);
    return name ? `${String(id)}: ${name.title}` : String(id);
  };
  const reference = (id: string): string => {
    const item = context.artifactAliases.find(row => row.artifactId === id || row.ref === id);
    if (item) { usedAliases.add(item.ref); return literal(item.ref); }
    const source = context.sourceEntries.find(row => row.sourceEntryId === id || row.ref === id);
    if (source) { usedSources.add(source.ref); return literal(source.ref); }
    return literal(id);
  };
  let pendingMark: string | undefined;
  let marked = false;
  const heading = (title: string, level = 0) => {
    out.push("\\needspace{4\\baselineskip}", `\\${level ? "subsection" : "section"}*{${literal(title)}}`);
    if (pendingMark) { out.push(`\\markright{${literal(pendingMark)}}`); pendingMark = undefined; }
  };
  const mark = (title: string) => {
    // Place subsequent marks after the heading's page-break decision. A mark
    // before needspace would mislabel the preceding page with the next section.
    if (!marked) { out.push(`\\markright{${literal(title)}}`); marked = true; }
    else pendingMark = title;
  };
  const field = (key: string, item: unknown, depth = 0): void => {
    if (depth > 25) { out.push(`${literal(JSON.stringify(item))}\\par`); return; }
    const name = label(key);
    const ids = /(?:Ids?|Refs?|dependsOn|read|evidence)$/.test(key);
    if (Array.isArray(item)) {
      if (ids) {
        out.push(`\\textbf{${literal(name)}:} ${item.length ? item.map(v => typeof v === "string" ? reference(v) : literal(JSON.stringify(v))).join(", ") : "[none recorded]"}\\par`);
      } else if (item.every(v => typeof v === "string")) {
        out.push(`\\textbf{${literal(name)}}\\par`);
        if (!item.length) out.push("[none recorded]\\par");
        else {
          out.push("\\begin{enumerate}\\setlength{\\itemsep}{0.2em}\\setlength{\\parsep}{0pt}\\setlength{\\topsep}{0.2em}");
          for (const v of item) out.push(`\\item ${prose(v)}`);
          out.push("\\end{enumerate}");
        }
      } else {
        heading(name, 1);
        if (!item.length) out.push("[none recorded]\\par");
        item.forEach((v, i) => {
          if (record(v)) {
            const identifier = v.id ?? v.candidateId;
            heading(`${identifier ? v.candidateId ? candidate(identifier) : String(identifier) : `${name} ${i + 1}`}${v.role ? ` | ${String(v.role)}` : ""}${v.status ? ` | ${String(v.status)}` : ""}`, 1);
            for (const [k, entry] of Object.entries(v)) field(k, entry, depth + 1);
          } else field(`${name} ${i + 1}`, v, depth + 1);
        });
      }
    } else if (record(item)) {
      heading(name, 1);
      if (!Object.keys(item).length) out.push("[empty object]\\par");
      for (const [k, v] of Object.entries(item)) field(k, v, depth + 1);
    } else {
      const rendered = typeof item === "string" ? ids ? reference(item) : prose(item) : literal(JSON.stringify(item));
      out.push(`\\textbf{${literal(name)}:} ${rendered}\\par`);
    }
  };
  const fields = (row: Row, priority: string[] = [], skip: string[] = []) => {
    for (const key of [...priority.filter(k => Object.hasOwn(row, k)), ...Object.keys(row).filter(k => !priority.includes(k))])
      if (!skip.includes(key)) field(key, row[key]);
  };
  const table = (headers: string[], rows: string[][], widths: string[]) => {
    out.push(`\\begin{longtable}{@{}${widths.map(width => `>{\\raggedright\\arraybackslash}p{${width}\\linewidth}`).join("")}@{}}`,
      "\\toprule", headers.map(h => `\\textbf{${literal(h)}}`).join(" & ") + " \\\\ \\midrule\\endhead");
    for (const row of rows) out.push(row.map(literal).join(" & ") + " \\\\");
    out.push("\\bottomrule", "\\end{longtable}");
  };
  const works = (rows: unknown, title: string) => {
    if (!Array.isArray(rows)) { field(title, rows); return; }
    heading(title, 1);
    rows.forEach((entry, index) => {
      if (!record(entry)) { field(`Work ${index + 1}`, entry); return; }
      const meta = context.references.find(ref => ref.evidenceArtifactId === entry.evidenceArtifactId);
      const alias = context.artifactAliases.find(ref => ref.artifactId === entry.evidenceArtifactId);
      out.push("\\needspace{3\\baselineskip}", `\\textbf{${literal(`${alias?.ref ?? `Work ${index + 1}`} | ${meta?.title ?? "Bibliographic title unavailable in bound evidence"}`)}}\\par`);
      fields(entry, ["accessLevel", "locator", "overlap", "distinctDelta", "limitation"]);
    });
  };
  out.push("\\pagestyle{myheadings}");
  if (Array.isArray(value.candidates)) {
    mark("Idea Generation | Candidate overview");
    field("summary", value.summary);
    table(["ID", "Candidate title", "Feasibility"], value.candidates.filter(record).map(row => [String(row.id), String(row.title), String(row.feasibility)]), ["0.10", "0.65", "0.18"]);
    if (Object.hasOwn(value, "limitations")) field("limitations", value.limitations);
    for (const row of value.candidates) {
      if (!record(row)) { field("candidate", row); continue; }
      mark(`Idea Generation | ${String(row.id)}`);
      heading(`${String(row.id)}: ${String(row.title)}`);
      fields(row, ["question", "feasibility", "feasibilityReason", "noveltyProposition", "method", "assumptions", "evidenceRequirements", "successCriteria", "centralFailureConsequence", "sourceEntryIds"], ["id", "title"]);
    }
    fields(value, [], ["summary", "candidates", "limitations", "ideaAssessment"]);
  } else if (Array.isArray(value.assessments)) {
    mark("Novelty Context | Candidate overview");
    field("summary", value.summary);
    table(["ID", "Candidate title", "Status"], value.assessments.filter(record).map(row => [String(row.candidateId), context.candidates.find(v => v.id === row.candidateId || v.ref === row.candidateId)?.title ?? "Title unavailable", String(row.status)]), ["0.10", "0.65", "0.18"]);
    fields(value, ["searchCoverage", "limitations"], ["summary", "assessments", "ideaAssessment"]);
    for (const row of value.assessments) {
      if (!record(row)) { field("assessment", row); continue; }
      mark(`Novelty Context | ${String(row.candidateId)}`);
      heading(candidate(row.candidateId));
      fields(row, ["status", "overlap", "distinctDelta", "decisiveRisks"], ["candidateId", "closestWorks", "evidenceIds"]);
      if (Object.hasOwn(row, "closestWorks")) works(row.closestWorks, "Closest works and reading limitations");
      if (Object.hasOwn(row, "evidenceIds")) field("evidenceIds", row.evidenceIds);
    }
  } else if (record(value.target) && record(value.targetNovelty) && record(value.claimEvidenceContract)) {
    const target = value.target, novelty = value.targetNovelty, contract = value.claimEvidenceContract;
    mark("Research Contract | Target and open dependencies");
    field("noveltyStatus", novelty.status);
    field("question", target.question);
    if (Object.hasOwn(contract, "minimumContribution")) field("minimumContribution", contract.minimumContribution);
    if (Array.isArray(contract.dependencies)) table(["Dependency", "Kind", "Status"], contract.dependencies.filter(record).map(row => [String(row.id), String(row.kind), String(row.status)]), ["0.17", "0.43", "0.30"]);
    heading("Research target");
    fields(target, ["selectedCandidateIds", "model", "domain", "assumptions", "successCriteria", "scopeExclusions"], ["question"]);
    mark("Research Contract | Claims and required evidence");
    heading("Claims and required evidence");
    if (isDeepStrictEqual(contract.targetQuestion, target.question)) out.push("\\textit{Target question is an exact copy of the question printed above; full copy retained at /claimEvidenceContract/targetQuestion in accepted.json.}\\par");
    else field("targetQuestion", contract.targetQuestion);
    fields(contract, ["claims", "dependencies", "obligations", "stopConditions", "limitations"], ["targetQuestion", "minimumContribution"]);
    mark("Research Contract | Novelty and unresolved issues");
    heading("Novelty and unresolved issues");
    if (isDeepStrictEqual(novelty.assessedTarget, target)) out.push("\\textit{Assessed target exactly equals /target above. It is displayed once; the full copy remains at /targetNovelty/assessedTarget in accepted.json.}\\par");
    else field("assessedTarget", novelty.assessedTarget);
    fields(novelty, ["unresolvedIssues", "noveltyDependencyIds", "evidenceIds"], ["status", "assessedTarget", "workComparisons"]);
    if (Object.hasOwn(novelty, "workComparisons")) works(novelty.workComparisons, "Prior-work comparisons");
    fields(value, [], ["target", "targetNovelty", "claimEvidenceContract", "ideaAssessment"]);
  } else {
    mark("Idea Confirmation | Selected research question");
    heading("Selected research question");
    if (Array.isArray(value.selectedCandidateIds)) out.push(`\\textbf{${value.selectedCandidateIds.map(id => literal(candidate(id))).join("; ")}}\\par`);
    fields(value, ["synthesisQuestion", "integrationRationale", "risks", "contributionRoles", "rejectedAlternatives"], ["ideaAssessment"]);
  }
  const merged = JSON.parse(String(audit.mergedResponseJson)) as Row;
  // Read/evidence declarations use original aliases, never a newly numbered list.
  for (const key of ["read", "evidence"]) {
    const ids = merged[key] === "all" ? context.artifactAliases.map(item => item.ref) : merged[key];
    if (Array.isArray(ids)) ids.forEach(id => { if (typeof id === "string") reference(id); });
  }
  mark("Idea reader | Evidence directory");
  heading("Evidence directory and bibliography");
  out.push("\\textit{Aliases below belong to this stage's frozen input directory. Metadata describes the supplied representation; actual reading is declared separately in the audit. Display metadata never upgrades abstract access to full-text reading.}\\par");
  for (const entry of context.artifactAliases.filter(item => usedAliases.has(item.ref))) {
    const meta = context.references.find(item => item.evidenceArtifactId === entry.artifactId);
    out.push("\\needspace{3\\baselineskip}", `\\textbf{${literal(entry.ref)} | ${literal(meta?.title ?? entry.label)}}\\par`);
    if (meta) {
      if (meta.authors?.length) out.push(`${literal(meta.authors.join(", "))}${meta.year ? ` (${literal(meta.year)})` : ""}.\\par`);
      else if (meta.year) out.push(`Year: ${literal(meta.year)}.\\par`);
      if (meta.sourceUrl) out.push(`${link(meta.sourceUrl)}\\par`);
      out.push(`Supplied access: ${literal(meta.accessLevel ?? "unavailable")}. Binding: ${literal(meta.status)}.\\par`);
      if (meta.issues.length) out.push(`${literal(meta.issues.join("; "))}\\par`);
      if (meta.aliases.length) out.push(`Literature aliases: ${literal(meta.aliases.join(", "))}.\\par`);
    }
    out.push(`{\\footnotesize ${literal(entry.artifactId)}\\par}`);
  }
  const sourceEntries = context.sourceEntries.filter(row => usedSources.has(row.ref));
  if (sourceEntries.length) {
    heading("Source formula identifiers", 1);
    table(["Alias", "Original source entry"], sourceEntries.map(row => [row.ref, row.sourceEntryId]), ["0.13", "0.80"]);
  }
  // A/L aliases may be present only in authored prose. Preserve the original
  // mapping even when the artifact's A alias was not otherwise referenced.
  const extra = context.references.filter(row => row.aliases.some(alias => new RegExp(`\\b${alias}\\b`).test(bodyString)) && !context.artifactAliases.some(a => a.artifactId === row.evidenceArtifactId && usedAliases.has(a.ref)));
  for (const meta of extra) {
    out.push(`\\textbf{${literal(meta.aliases.join(", "))}: ${literal(meta.title ?? "Bibliographic title unavailable in bound evidence")}}\\par`, `${meta.sourceUrl ? link(meta.sourceUrl) : literal(meta.evidenceArtifactId)}\\par`);
  }
  mark("Idea reader | Authoring audit");
  heading("Authoring audit appendix");
  out.push("\\textit{Exact raw and merged author responses remain in accepted.json and the lossless text companion. Their repeated scientific fields are not printed a second time. Known empty operational arrays are omitted below.}\\par");
  for (const key of ["action", "read", "reason", "evidence", "issues", "blockingIssues", "boundaryComplete"])
    if (Object.hasOwn(merged, key) && !empty(merged[key])) field(key, merged[key]);
  const remainders = ideaAuthoringRemainders(value, audit, context);
  if (remainders.length) field("additionalOrUnmatchedAuthoringValuesNotAcceptedScience", remainders);
  const raw = String(audit.rawResponse), combined = String(audit.mergedResponseJson);
  out.push("\\begingroup\\small\\setlength{\\parskip}{0.2em}");
  fields({ schemaVersion: audit.schemaVersion, ...(record(audit.policy) ? { policyVersion: audit.policy.version, policySha256: audit.policy.sha256 } : { policy: audit.policy }), directorySha256: audit.directorySha256,
    rawResponseSha256: audit.rawResponseSha256, rawResponseUtf8Bytes: Buffer.byteLength(raw),
    mergedResponseSha256: createHash("sha256").update(combined).digest("hex"), mergedResponseUtf8Bytes: Buffer.byteLength(combined),
    presentationContextSha256: context.bindingSha256, boundary: audit.boundary });
  if (Array.isArray(audit.quarantinedRows) && audit.quarantinedRows.length) field("quarantinedFieldsNotAcceptedScience", audit.quarantinedRows);
  out.push(`${literal(context.warning)}\\par`);
  out.push("\\endgroup");
  return out;
}
