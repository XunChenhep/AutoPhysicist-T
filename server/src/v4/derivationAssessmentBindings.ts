import type { V4Artifact } from "./types.js";
import { projectResearchScope, researchArtifact } from "./scientificScope.js";
import { assessmentObject as object, assessmentText as text, assessmentError as fail } from "./compactAssessmentJson.js";

export const DERIVATION_ASSESSMENT_STAGES = ["derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check"] as const;
export type DerivationReferenceKind = "source" | "planStep" | "claim" | "dependency" | "obligation" | "dataNeed";
type IdentityRow = { ref: string };
export interface DerivationAssessmentDirectory {
  dependencyStatusMeaning?: string;
  sourceEntries: Array<IdentityRow & { sourceEntryId: string; artifactId: string; locator: string }>;
  planSteps: Array<IdentityRow & { planStepId: string; claimIds: string[]; sourceEntryIds: string[] }>;
  claims: Array<IdentityRow & { claimId: string; role: unknown }>;
  dependencies: Array<IdentityRow & { dependencyId: string; kind: unknown; status: unknown; frozenDeclaredStatus?: unknown; dependsOn: string[] }>;
  obligations: Array<IdentityRow & { obligationId: string; type: unknown; claimIds: string[] }>;
  dataNeeds: Array<IdentityRow & { dataNeedId: string; purpose: unknown; requirement: unknown; availability: unknown }>;
}
const rec = (value: unknown): Record<string, unknown> => object(value) ? value : {};
const rows = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.filter(object) : [];
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter(text) : [];

function aliases<T>(values: T[], prefix: string, identity: (value: T) => string,
  reserved: ReadonlySet<string>): Array<T & IdentityRow> {
  const ids = new Set(values.map(identity)), used = new Set<string>();
  if (ids.size !== values.length) fail(`Ambiguous ${prefix} directory identities cannot be silently selected.`);
  let index = 1;
  return values.map(value => {
    let ref = `${prefix}${index++}`;
    while (used.has(ref) || reserved.has(ref) && identity(value) !== ref) ref = `${prefix}${index++}`;
    used.add(ref); return { ...value, ref };
  });
}

/** Exact supplied identities only. No source selection, relevance ranking, reading or scientific support is inferred. */
export function derivationAssessmentDirectory(artifacts: readonly V4Artifact[], readArtifactIds: readonly string[],
  statusView: "current" | "frozen" = "current"): DerivationAssessmentDirectory {
  const selected = artifacts.filter(artifact => readArtifactIds.includes(artifact.id));
  if (new Set(selected.map(artifact => artifact.id)).size !== selected.length) fail("Ambiguous supplied artifact identities cannot form a derivation directory.");
  const ledger = researchArtifact(selected, "source_formula_ledger"), plan = researchArtifact(selected, "derivation_plan");
  const contract = rec(researchArtifact(selected, "research_contract_bundle")?.content.claimEvidenceContract);
  const scope = statusView === "current" ? projectResearchScope(selected) : null;
  const data = researchArtifact(selected, "data_need_check");
  const sourceEntries: Array<{ sourceEntryId: string; artifactId: string; locator: string }> = [];
  const addEntries = (values: unknown, prefix: string) => {
    if (!ledger || !Array.isArray(values)) return;
    values.forEach((value, index) => {
      const id = rec(value).id;
      if (text(id)) sourceEntries.push({ sourceEntryId: id, artifactId: ledger.id, locator: `${prefix}/${index}` });
    });
  };
  for (const field of ["equations", "inlineMathEntries", "parametersAndQuantities", "statementsAndConstraints"])
    addEntries(ledger?.content[field], `/${field}`);
  if (Array.isArray(ledger?.content.reportedTables)) ledger.content.reportedTables.forEach((table, index) =>
    addEntries(rec(table).rows, `/reportedTables/${index}/rows`));
  const reserved = new Set([...sourceEntries.map(row => row.sourceEntryId),
    ...[plan?.content.steps, contract.claims, contract.dependencies, contract.obligations, data?.content.inputs]
      .flatMap(value => rows(value).map(row => row.id).filter(text))]);
  return {
    ...(scope ? { dependencyStatusMeaning: "status is the existing append-only scope projection over supplied accepted records; frozenDeclaredStatus is the original contract declaration. This is not new science or support. Acquisition, reading and correct algebra do not create support events." } : {}),
    sourceEntries: aliases(sourceEntries, "F", row => row.sourceEntryId, reserved),
    planSteps: aliases(rows(plan?.content.steps).filter(row => text(row.id)).map(row => ({ planStepId: row.id as string,
      claimIds: strings(row.claimIds), sourceEntryIds: strings(row.sourceEntryIds) })), "P", row => row.planStepId, reserved),
    claims: aliases(rows(contract.claims).filter(row => text(row.id)).map(row => ({ claimId: row.id as string, role: row.role })), "C", row => row.claimId, reserved),
    dependencies: aliases(rows(contract.dependencies).filter(row => text(row.id)).map(row => ({ dependencyId: row.id as string,
      kind: row.kind, ...(scope ? { frozenDeclaredStatus: row.status } : {}),
      status: scope ? scope.dependencyStatuses[row.id as string] : row.status, dependsOn: strings(row.dependsOn) })), "D", row => row.dependencyId, reserved),
    obligations: aliases(rows(contract.obligations).filter(row => text(row.id)).map(row => ({ obligationId: row.id as string,
      type: row.type, claimIds: strings(row.claimIds) })), "O", row => row.obligationId, reserved),
    dataNeeds: aliases(rows(data?.content.inputs).filter(row => text(row.id)).map(row => ({ dataNeedId: row.id as string,
      purpose: row.purpose, requirement: row.requirement, availability: row.availability })), "N", row => row.dataNeedId, reserved),
  };
}

function identityRows(kind: DerivationReferenceKind, directory: DerivationAssessmentDirectory): Array<{ ref: string; id: string }> {
  switch (kind) {
    case "source": return directory.sourceEntries.map(row => ({ ref: row.ref, id: row.sourceEntryId }));
    case "planStep": return directory.planSteps.map(row => ({ ref: row.ref, id: row.planStepId }));
    case "claim": return directory.claims.map(row => ({ ref: row.ref, id: row.claimId }));
    case "dependency": return directory.dependencies.map(row => ({ ref: row.ref, id: row.dependencyId }));
    case "obligation": return directory.obligations.map(row => ({ ref: row.ref, id: row.obligationId }));
    case "dataNeed": return directory.dataNeeds.map(row => ({ ref: row.ref, id: row.dataNeedId }));
  }
}

/** Reusable by Data stages. The caller chooses the scientific reference kind; no cross-kind guessing. */
export function resolveDerivationReference(kind: DerivationReferenceKind, value: unknown,
  directory: DerivationAssessmentDirectory, path: string = kind): string {
  if (!text(value)) fail(`${path} requires an explicit nonempty ${kind} identity.`);
  const entries = identityRows(kind, directory);
  if (entries.filter(row => row.id === value).length === 1) return value;
  const matches = entries.filter(row => row.ref === value);
  if (matches.length !== 1) fail(`${path} references unknown or ambiguous ${kind} ${value}; use the supplied directory.`);
  return matches[0].id;
}

function assignIds(value: unknown, key: string, prefix: string): void {
  if (!Array.isArray(value)) return;
  const items = value.filter(object), explicit = items.map(row => row[key]).filter(text), used = new Set(explicit);
  if (used.size !== explicit.length) fail(`Duplicate authored ${prefix} identities cannot be repaired by renaming.`);
  items.forEach((row, index) => {
    if (row[key] !== undefined) return;
    let suffix = index + 1, id = `${prefix}${suffix}`;
    while (used.has(id)) id = `${prefix}${++suffix}`;
    row[key] = id; used.add(id);
  });
}

/** Only administrative identity binding. Missing science stays missing for the unchanged validators. */
export function bindDerivationAssessmentContent(stageId: string, content: Record<string, unknown>,
  directory: DerivationAssessmentDirectory): Record<string, unknown> {
  if (!DERIVATION_ASSESSMENT_STAGES.includes(stageId as typeof DERIVATION_ASSESSMENT_STAGES[number]))
    fail("Derivation content binding requires one of its four declared stages; Data stages can reuse the explicit reference resolver.");
  const result = structuredClone(content);
  const id = (row: Record<string, unknown>, key: string, kind: DerivationReferenceKind, path: string) => {
    if (row[key] !== undefined) row[key] = resolveDerivationReference(kind, row[key], directory, `${path}.${key}`);
  };
  const list = (row: Record<string, unknown>, key: string, kind: DerivationReferenceKind, path: string) => {
    if (row[key] === undefined) return;
    const values = text(row[key]) ? [row[key]] : row[key];
    if (!Array.isArray(values)) fail(`${path}.${key} needs an explicit identity or identity array.`);
    row[key] = values.map(value => resolveDerivationReference(kind, value, directory, `${path}.${key}`));
  };
  rows(result.scopeChanges).forEach((row, index) => {
    if (row.kind === "claim" || row.kind === "dependency") id(row, "id", row.kind, `scopeChanges[${index}]`);
  });
  if (stageId === "derivation_plan") {
    assignIds(result.steps, "id", "P");
    rows(result.steps).forEach((row, index) => {
      list(row, "assumptionIds", "dependency", `steps[${index}]`);
      list(row, "sourceEntryIds", "source", `steps[${index}]`);
      list(row, "claimIds", "claim", `steps[${index}]`);
    });
  }
  if (stageId === "derivation_execution") {
    if (object(result.analysis)) {
      const analysis = result.analysis;
      if (analysis.stage !== undefined && analysis.stage !== "derivation_execution") fail("analysis.stage conflicts with the current fixed derivation stage.");
      analysis.stage = "derivation_execution";
      // serializationStatus, coverage, roles, arguments and all support judgments remain authored.
      rows(analysis.coverageManifest).forEach((row, index) => id(row, "planStepId", "planStep", `analysis.coverageManifest[${index}]`));
      rows(analysis.sourceDependencyClosure).forEach((row, index) => {
        id(row, "sourceEntryId", "source", `analysis.sourceDependencyClosure[${index}]`);
        list(row, "downstreamUses", "planStep", `analysis.sourceDependencyClosure[${index}]`);
        if (row.sourceLocator === undefined && text(row.sourceEntryId)) {
          const source = directory.sourceEntries.find(entry => entry.sourceEntryId === row.sourceEntryId);
          if (source) row.sourceLocator = source.locator;
        }
      });
      assignIds(analysis.sourceRegressionManifest, "targetId", "REG");
    }
    rows(result.stepResults).forEach((row, index) => {
      id(row, "planStepId", "planStep", `stepResults[${index}]`);
      list(row, "claimIds", "claim", `stepResults[${index}]`);
    });
  }
  if (stageId === "derivation_review") {
    assignIds(result.checks, "id", "CHECK");
    rows(result.planStepAssessments).forEach((row, index) => id(row, "planStepId", "planStep", `planStepAssessments[${index}]`));
    // subjectId may name a global check subject, not only a frozen scientific ID.
    const subjects = (["source", "planStep", "claim", "dependency", "obligation", "dataNeed"] as const).flatMap(kind => identityRows(kind, directory));
    rows(result.checks).forEach((row, index) => {
      if (!text(row.subjectId) || subjects.some(subject => subject.id === row.subjectId)) return;
      const matches = [...new Set(subjects.filter(subject => subject.ref === row.subjectId).map(subject => subject.id))];
      if (matches.length > 1) fail(`checks[${index}].subjectId is an ambiguous cross-kind alias; author its exact subject identity.`);
      if (matches.length === 1) row.subjectId = matches[0];
    });
  }
  if (stageId === "calculation_need_check") {
    assignIds(result.calculations, "id", "CALC");
    rows(result.calculations).forEach((row, index) => {
      list(row, "claimIds", "claim", `calculations[${index}]`);
      list(row, "requiredDataNeedIds", "dataNeed", `calculations[${index}]`);
    });
    list(result, "unresolvedObligations", "obligation", "content");
  }
  return result;
}
