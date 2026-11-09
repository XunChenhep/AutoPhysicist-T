import { dataPresentationAuthorResponse, type DataPresentationContext } from "../v4/dataPresentationContext.js";
import { DATA_AUTHOR_DECLARATIONS, dataAuthoringRemainders } from "./dataAuthoringRemainders.js";
import { isDeepStrictEqual } from "node:util";

type Row = Record<string, unknown>;
type Text = { literal: (value: string) => string; prose: (value: string) => string };
const record = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);
const label = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, value => value.toUpperCase());
const titles: Record<string, string> = { data_need_check: "Data Need", data_contract: "Data Contract", data_auto_acquisition: "Data Acquisition", data_intake_validation: "Data Intake",
  derivation_plan: "Derivation Plan", derivation_execution: "Derivation Execution", derivation_review: "Derivation Review", calculation_need_check: "Calculation-Need Check" };

/** A structural reader projection only: all accepted fields and unmatched
 * original author strings remain visible; hashes and identity maps move to the
 * appendix. No scientific interpretation, shortening or notation inference. */
export function renderDataReaderBody(value: Row, context: DataPresentationContext, text: Text): string[] {
  const out: string[] = [], literal = text.literal, prose = text.prose, usedIdentities = new Set<string>(), displayed = new Set(["status", "summary", "dataDerivationAssessment"]);
  const author = dataPresentationAuthorResponse(context), audit = value.dataDerivationAssessment as Row;
  const heading = (title: string, sub = false) => out.push("\\needspace{4\\baselineskip}", `\\${sub ? "subsection" : "section"}*{${literal(title)}}`);
  const reference = (value: string, key?: string) => {
    const identityField = ({ sourceEntryIds: "sourceEntryId", sourceEntryId: "sourceEntryId", claimIds: "claimId", claimId: "claimId",
      assumptionIds: "dependencyId", dependencyIds: "dependencyId", dependencyId: "dependencyId", planStepId: "planStepId", downstreamUses: "planStepId",
      obligationIds: "obligationId", obligationId: "obligationId", unresolvedObligations: "obligationId", inputIds: "dataNeedId", dataNeedId: "dataNeedId",
      requiredDataNeedIds: "dataNeedId", disjointFromDataNeedIds: "dataNeedId", usableSelectors: "selector" } as Record<string, string>)[key ?? ""];
    if (identityField) {
      const entries = context.identityAliases.filter(row => row.field === identityField), exact = entries.filter(row => row.value === value);
      const matches = exact.length ? exact : entries.filter(row => row.ref === value);
      if (matches.length === 1) { usedIdentities.add(JSON.stringify(matches[0])); return literal(matches[0].ref); }
      return literal(value);
    }
    const exact = context.artifactAliases.filter(row => row.artifactId === value);
    const matches = exact.length ? exact : context.artifactAliases.filter(row => row.ref === value || `${row.ref}:${row.artifactId}` === value);
    return literal(matches.length === 1 ? matches[0].ref : value);
  };
  const field = (key: string, item: unknown, depth = 0): void => {
    if (depth > 25) { out.push(`\\textbf{${literal(label(key))}:} ${literal(JSON.stringify(item))}\\par`); return; }
    if (Array.isArray(item)) {
      if (!item.length) { out.push(`\\textbf{${literal(label(key))}:} [none recorded]\\par`); return; }
      if (item.every(value => typeof value === "string")) {
        if (/Ids$|Selectors$|Read$|^(read|evidence|downstreamUses|unresolvedObligations)$/.test(key)) out.push(`\\textbf{${literal(label(key))}:} ${item.map(value => reference(value, key)).join(", ")}\\par`);
        else {
          out.push(`\\textbf{${literal(label(key))}}\\par`, "\\begin{enumerate}\\setlength{\\itemsep}{0.2em}\\setlength{\\parsep}{0pt}\\setlength{\\topsep}{0.2em}");
          item.forEach(value => out.push(`\\item ${prose(value)}`)); out.push("\\end{enumerate}");
        }
      } else item.forEach((value, index) => field(`${label(key)} ${index + 1}`, value, depth + 1));
    } else if (record(item)) {
      heading(label(key), true);
      if (!Object.keys(item).length) out.push("[empty object]\\par");
      Object.entries(item).forEach(([name, value]) => field(name, value, depth + 1));
    } else out.push(`\\textbf{${literal(label(key))}:} ${typeof item === "string" ? /Ids?$|Sha256$|^(sourceIdentity|selector|rawJson|rawResponse)$/.test(key) ? reference(item, key) : prose(item) : literal(JSON.stringify(item))}\\par`);
  };
  const fields = (row: Row, priority: string[] = [], skip: string[] = []) => {
    for (const key of [...priority.filter(key => Object.hasOwn(row, key)), ...Object.keys(row).filter(key => !priority.includes(key))])
      if (!skip.includes(key)) field(key, row[key]);
  };
  const cell = (value: unknown) => Array.isArray(value) ? value.map(item => typeof item === "string" ? reference(item) : literal(JSON.stringify(item))).join(", ") || "[none]"
    : typeof value === "string" ? literal(value) : literal(JSON.stringify(value) ?? "[not recorded]");
  const table = (headers: string[], values: unknown[][], widths: number[]) => {
    out.push(`\\begin{longtable}{@{}${widths.map(width => `>{\\raggedright\\arraybackslash}p{${width}\\linewidth}`).join("")}@{}}`,
      "\\toprule", headers.map(value => `\\textbf{${literal(value)}}`).join(" & ") + " \\\\ \\midrule\\endhead");
    values.forEach(row => out.push(row.map(cell).join(" & ") + " \\\\"));
    out.push("\\bottomrule", "\\end{longtable}");
  };
  const inventory = (key: string, title: string, columns: string[], headers: string[], widths: number[], priority: string[]) => {
    if (!Object.hasOwn(value, key)) return;
    displayed.add(key);
    heading(title);
    const collection = value[key];
    if (!Array.isArray(collection) || collection.some(row => !record(row))) { field(key, collection); return; }
    if (!collection.length) { out.push("[No rows recorded in this accepted stage.]\\par"); return; }
    table(headers, collection.map(row => columns.map(column => row[column])), widths);
    collection.forEach((row, index) => {
      heading(String(row.id ?? row.dataNeedId ?? row.obligationId ?? `${title} ${index + 1}`), true);
      // Table cells are complete, so only those exact fields are indexed there.
      fields(row, priority, columns);
    });
  };
  // Arguments, methods and adverse findings can span pages. Native derivation
  // rows deliberately flow as paragraphs rather than unbreakable table cells.
  const flowingRows = (parent: Row, key: string, title: string, priority: string[], idKeys: string[] = ["id", "planStepId", "sourceEntryId", "targetId"]) => {
    if (!Object.hasOwn(parent, key)) return;
    if (parent === value) displayed.add(key);
    heading(title);
    const collection = parent[key];
    if (!Array.isArray(collection) || collection.some(row => !record(row))) { field(key, collection); return; }
    if (!collection.length) out.push("[No rows recorded in this stage record.]\\par");
    collection.forEach((row, index) => {
      const idKey = idKeys.find(key => typeof row[key] === "string"), id = idKey ? String(row[idKey]) : `${title} ${index + 1}`;
      heading(idKey ? `${label(idKey)}: ${id}` : id, true);
      fields(row, priority, idKey ? [idKey] : []);
    });
  };
  const sectionField = (parent: Row, key: string, title: string) => {
    if (!Object.hasOwn(parent, key)) return;
    if (parent === value) displayed.add(key);
    heading(title); field(key, parent[key]);
  };
  out.push("\\setlength{\\parskip}{0.25em}", "\\pagestyle{myheadings}", `\\markright{${literal(`${titles[context.stageId]} | Scientific record`)}}`);
  heading("Stage conclusion and recorded decision");
  if (context.adverseDecision) {
    out.push(`\\textbf{Recorded adverse conclusion: ${literal(context.adverseDecision.kind)}. This stage remains failed.}\\par`,
      "The saved response is retained for its scientific content and negative findings. This reader does not establish a stage pass, completed proof or publication readiness.\\par");
  }
  fields(value, ["status", "summary"], Object.keys(value).filter(key => !["status", "summary"].includes(key)));
  if (author) {
    out.push("\\textit{The following decision and issues are from the exact saved author response; they are not additional accepted-content fields.}\\par");
    for (const key of ["action", "reason", "issues", "blockingIssues"]) if (Object.hasOwn(author, key) && !(Array.isArray(author[key]) && !author[key].length)
      && !(Object.hasOwn(value, key) && isDeepStrictEqual(value[key], author[key]))) field(key, author[key]);
  }
  heading("Reading boundary", true);
  out.push("\\textit{Inventory availability, supplied representation, declared reading and intake usability are separate. Supplied/full-text access alone does not establish that the author read the underlying full text.}\\par");
  if (author && Object.hasOwn(author, "read")) {
    const aliases = context.artifactAliases, declared = author.read === "all" ? aliases.map(row => row.artifactId)
      : Array.isArray(author.read) ? author.read : [];
    const read = aliases.filter(row => declared.includes(row.ref) || declared.includes(row.artifactId));
    const unread = aliases.filter(row => !read.includes(row));
    field("authorDeclaredRead", read.map(row => row.ref));
    field("suppliedButNotDeclaredRead", unread.map(row => row.ref));
    out.push("\\textit{Aliases identify the exact representations in this request; reading a record or descriptor does not assert full scientific reading of its source. The appendix preserves their identities and hashes.}\\par");
  } else out.push("\\textit{A complete reading declaration is not extracted from this exact response carrier. No earlier declaration is inferred or inherited.}\\par");
  inventory("inputs", "Input inventory", ["id", "purpose", "requirement", "availability", "obligationIds"], ["Input", "Purpose", "Requirement", "Availability", "Obligations"], [0.08, 0.17, 0.18, 0.18, 0.22], ["description", "evidenceIds"]);
  inventory("obligationCoverage", "Obligation coverage", ["obligationId", "disposition", "inputIds"], ["Obligation", "Disposition", "Inputs"], [0.15, 0.43, 0.31], ["reason", "evidenceIds"]);
  inventory("requirements", "Contracted inputs and acceptance requirements", ["dataNeedId", "requiredAccess", "sourceIdentity"], ["Input", "Required access", "Exact source identity"], [0.10, 0.24, 0.55], ["quantities", "unitsAndNormalization", "uncertaintyRequirement", "domainCoverage", "independenceRequirement", "disjointFromDataNeedIds", "acceptanceChecks", "fallbackBoundary"]);
  inventory("acquisitions", "Acquisition inventory", ["dataNeedId", "status", "accessLevel", "sourceIdentity"], ["Input", "Status", "Access", "Exact source identity"], [0.09, 0.20, 0.18, 0.39], ["reason", "evidenceArtifactIds", "limitations"]);
  if (Object.hasOwn(value, "validations")) {
    displayed.add("validations");
    heading("Intake decisions and checks");
    const validations = value.validations;
    if (!Array.isArray(validations) || validations.some(row => !record(row))) field("validations", validations);
    else {
      if (!validations.length) out.push("[No validation rows recorded in this accepted stage.]\\par");
      else table(["Input", "Status", "Evidence", "Usable selectors"], validations.map(row => [row.dataNeedId, row.status, row.evidenceArtifactIds, row.usableSelectors]), [0.09, 0.18, 0.27, 0.32]);
      for (const row of validations) {
        heading(String(row.dataNeedId), true);
        fields(row, ["reason", "limitations"], ["dataNeedId", "status", "evidenceArtifactIds", "usableSelectors", "checks"]);
        if (Array.isArray(row.checks) && row.checks.every(record)) {
          table(["Check", "Subject", "Status"], row.checks.map((check: Row) => [check.id, check.subjectId, check.status]), [0.16, 0.43, 0.30]);
          for (const check of row.checks) { out.push(`\\textbf{${literal(String(check.id))}}\\par`); fields(check, ["method", "finding", "evidenceIds"], ["id", "subjectId", "status"]); }
        } else if (Object.hasOwn(row, "checks")) field("checks", row.checks);
      }
    }
  }
  sectionField(value, "conventions", "Conventions and fixed assumptions");
  flowingRows(value, "steps", "Derivation steps and decision criteria", ["objective", "method", "assumptionIds", "sourceEntryIds", "claimIds", "successCriterion", "failureConsequence"]);
  sectionField(value, "fatalPremiseChecks", "Premise checks and failure boundaries");
  sectionField(value, "numericalWorkNotYetExecuted", "Numerical work not yet executed");
  if (Object.hasOwn(value, "analysis")) {
    displayed.add("analysis");
    if (!record(value.analysis)) { heading("Derivation analysis"); field("analysis", value.analysis); }
    else {
      const analysis = value.analysis;
      heading("Derivation analysis and serialization boundary");
      fields(analysis, ["title", "summary", "stage", "serializationStatus"], Object.keys(analysis).filter(key => !["title", "summary", "stage", "serializationStatus"].includes(key)));
      sectionField(analysis, "equationConventionLock", "Equation conventions");
      sectionField(analysis, "symbolTable", "Symbols and definitions");
      sectionField(analysis, "derivation", "Complete mathematical argument");
      sectionField(analysis, "equations", "Recorded equations");
      sectionField(analysis, "algebraAudit", "Algebra audit");
      sectionField(analysis, "checks", "Derivation checks");
      flowingRows(analysis, "coverageManifest", "Plan coverage and unresolved obligations", ["status", "evidence", "unresolvedReason"]);
      flowingRows(analysis, "sourceDependencyClosure", "Source dependencies and their boundaries", ["dependencyRole", "reason", "sourceLocator", "downstreamUses"]);
      flowingRows(analysis, "sourceUseAssessments", "Declared source uses", ["sourceEntryIds", "use", "reason"]);
      flowingRows(analysis, "sourceRegressionManifest", "Source comparison and regression checks", ["quantityOrBehavior", "sourceLocator", "referenceType", "referenceValueOrBehavior", "acceptanceCriterion", "status"]);
      sectionField(analysis, "dataRequirements", "Remaining data requirements");
      sectionField(analysis, "computationTargets", "Computation targets");
      sectionField(analysis, "revisionNote", "Recorded revision note");
      sectionField(analysis, "continuationItems", "Recorded continuation items");
      const known = ["title", "summary", "stage", "serializationStatus", "equationConventionLock", "symbolTable", "derivation", "equations", "algebraAudit", "checks",
        "coverageManifest", "sourceDependencyClosure", "sourceUseAssessments", "sourceRegressionManifest", "dataRequirements", "computationTargets", "revisionNote", "continuationItems"];
      if (Object.keys(analysis).some(key => !known.includes(key))) { heading("Additional analysis fields"); fields(analysis, [], known); }
    }
  }
  flowingRows(value, "stepResults", "Step results and complete arguments", ["status", "fullArgument", "conditionalSources", "claimIds", "evidenceIds"]);
  flowingRows(value, "checks", "Review checks and findings", ["subjectId", "status", "method", "finding", "evidenceIds"]);
  flowingRows(value, "planStepAssessments", "Review of each planned step", ["algebra", "targetConsequence", "reason", "evidenceIds"]);
  for (const key of ["blockingIssues", "reviewMode", "reviewerIdentity", "reviewedArtifactIds"]) sectionField(value, key, label(key));
  sectionField(value, "rationale", "Calculation-need rationale");
  flowingRows(value, "calculations", "Required calculations and diagnostic work", ["executionRole", "objective", "claimIds", "requiredDataNeedIds", "acceptanceCriterion"]);
  sectionField(value, "nonNumericalEvidenceIds", "Recorded non-numerical evidence");
  sectionField(value, "unresolvedObligations", "Unresolved obligations");
  heading("Scientific limitations and scope");
  fields(value, ["limitations", "scopeChanges"], [...displayed]);
  const remainder = dataAuthoringRemainders(value, context);
  if (remainder.length) {
    heading("Additional original author content");
    out.push("\\textit{These exact original values are not indexed as accepted duplicates. Their original location is retained; display here does not accept or repair them.}\\par");
    remainder.forEach(row => field(row.path, row.authoredValue));
  }
  out.push("\\clearpage", `\\markright{${literal(`${titles[context.stageId]} | Audit appendix`)}}`);
  heading("Identity and authoring audit appendix");
  out.push("\\textit{The accepted JSON and lossless text companion remain byte-for-byte authoritative. The exact author response remains in its immutable attempt and this separately bound display snapshot. Only exact accepted copies and original identity mappings are indexed instead of repeated.}\\par");
  heading("Original supplied representations", true);
  out.push("\\begingroup\\small");
  for (const alias of context.artifactAliases) {
    out.push(`\\textbf{${literal(`${alias.ref} | ${alias.kind}`)}}\\par`, `${literal(alias.artifactId)}\\par`, `SHA-256: ${literal(alias.sha256)}\\par`);
  }
  const scientificText = JSON.stringify(value) + context.rawResponse;
  const printedIdentities = new Set<string>();
  for (const entry of context.identityAliases) if (usedIdentities.has(JSON.stringify(entry)) || scientificText.includes(entry.value) || new RegExp(`\\b${entry.ref}\\b`).test(scientificText)) {
    const unique = JSON.stringify(entry); if (printedIdentities.has(unique)) continue; printedIdentities.add(unique);
    out.push(`\\textbf{${literal(entry.ref)}} (${literal(entry.field)}): ${literal(entry.value)}${entry.artifactId ? `; ${literal(entry.artifactId)}` : ""}\\par`);
  }
  heading("Exact author declarations and mechanical provenance", true);
  if (author) for (const key of DATA_AUTHOR_DECLARATIONS) if (Object.hasOwn(author, key) && !["action", "reason", "issues", "blockingIssues"].includes(key)) field(key, author[key]);
  fields(audit);
  fields({ attemptId: context.attemptId, rawResponseUtf8Bytes: Buffer.byteLength(context.rawResponse), presentationContextSha256: context.bindingSha256 });
  out.push(`${literal(context.warning)}\\par`, "\\endgroup");
  return out;
}
