import { isDeepStrictEqual } from "node:util";
import { collectDerivationExecutionArtifactIssues, collectSourceFormulaLedgerEntryIds } from "../services/derivationExecutionContract.js";
import { executionRelativePath, executionHash, executionCanonical } from "./programPackage.js";
import { executionRuntimeBindingIssues } from "./executionRuntimeBinding.js";
import { programAmendmentReviewIssues } from "./programAmendmentBindings.js";
import { matchesVerifiedFullTextSourceIdentity } from "./liveFullTextEvidence.js";
import { matchesOperatorFullTextSourceIdentity } from "./operatorFullTextSourceIdentity.js";
import { isFullTextResourceArtifact, validatedFullTextResources, resourceMatchesDataRequirement } from "./fullTextResources.js";
import { usableFullTextReadingNotes } from "./fullTextReading.js";
import { manualSourceContext } from "./manualSourceStages.js";
import { validateProvidedSourceStage } from "./providedSourceProtocol.js";
import { validateDataDependencyResponsibilities } from "./dataDependencyResponsibilities.js";
import { calculationEvidenceIntegrityIssues, programmingSourceBindingIssues, preparationEvidenceIntegrityIssues, computationEvidenceUseIssues, isolatedQuarantinedCheck, synthesisEvidenceUseIssues, hasSparseSourceAssessment, selectedSourceDerivationIssues, REFUSED_UNBINDABLE_LINEAGE } from "./scientificEvidenceIntegrity.js";
import { researchStageSchema, type ResearchValueSchema } from "./scientificSchemas.js";
import { typedSourceUseEnabled, typedSourceUseIssues, referenceOnlySourceUse } from "./derivationSourceUse.js";
import { scientificValidationIssue, SCIENTIFIC_CORRECTION_POLICY, type ScientificValidationReporter } from "./scientificValidationDiagnostics.js";
import type { V4ValidationFinding } from "./stageProtocol.js";
import { projectResearchScope, researchArtifact, researchDependencyAncestors, researchRecord as rec, researchRows as rows, researchStrings as strings, validateResearchScopeChanges } from "./scientificScope.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "./types.js";
import { hasDataSourceDiscoveryPolicy } from "./dataSourceDiscoveryPolicy.js";
import { dataContractSourceIdentityIssues } from "./dataSourceDiscovery.js";

export interface ResearchValidationContext extends ScientificValidationReporter {
  /** Creation/frozen-request bound only; identity availability never declares full-text reading. */
  dataSourceDiscoveryPolicy?: V4ProviderRequest["dataSourceDiscoveryPolicy"];
  artifacts: readonly V4Artifact[];
  /** Exact complete records actually supplied to this author/reviewer, never merely catalogued. */
  readArtifactIds: readonly string[];
  /** Engine admission after verification against the execution journal; never taken from API fields. */
  verifiedExternalEvidenceIds?: readonly string[];
  /** Complete source/plan-bound engine literature receipts, not execution IDs or a scientific novelty verdict. */
  verifiedLiteratureReceiptIds?: readonly string[];
  independentReviewerIds?: readonly string[];
  /** Trusted engine-only capability from current policy-bound prepared instructions. */
  allowDeferredNoncomputationalNovelty?: boolean;
  /** New-session engine capability; never inferred from an authored classification or binary filename. */
  allowSupplementaryOutputs?: boolean;
  /** Creation-bound engine instructions only; never retroactive on old Intake artifacts. */
  allowDataDependencyResponsibilities?: boolean;
  /** Exact new-session reading-completion capability; old notes never acquire new semantics. */
  requireCompleteFullTextReading?: boolean;
  /** Creation-bound evidence lineage and output-use capability; never inferred from authored fields. */
  allowEvidenceIntegrity?: boolean;
  /** Exact creation-bound policy only; a Ledger's own schema/status never enables it. */
  sourceAssessmentPolicy?: V4ProviderRequest["sourceAssessmentPolicy"];
  allowTypedSourceUses?: boolean;
  typedSourceUseArtifactIds?: readonly string[];
  /** Exact pending final-window candidate, checked by the engine wrapper; not an accepted authority. */
  pendingDerivationReviewContent?: Record<string, unknown>;
  /** Engine-bound candidate plus actual new receipt, solely for the pending final assessment. */
  pendingProgramAmendment?: { preparation: V4Artifact; execution: V4Artifact };
}
export function validateResearchValue(value: unknown, schema: ResearchValueSchema, path = "content", depth = 0): string[] {
  if (depth > 64) return [`${path} exceeds the structural depth limit.`];
  const issues: string[] = [];
  const object = value !== null && typeof value === "object" && !Array.isArray(value);
  const validType = schema.type === "array" ? Array.isArray(value) : schema.type === "object" ? object : typeof value === schema.type;
  if (!validType) return [`${path} must be ${schema.type}.`];
  if (schema.enum && !schema.enum.includes(value as string | boolean)) issues.push(`${path} must be one of ${schema.enum.join(", ")}.`);
  if (schema.type === "string" && schema.minLength && !(value as string).trim()) issues.push(`${path} must be a non-empty string.`);
  if (schema.type === "number" && !Number.isFinite(value)) issues.push(`${path} must be finite.`);
  if (schema.type === "object") {
    const item = rec(value);
    for (const key of schema.required ?? []) if (!(key in item)) issues.push(`${path}.${key} is required; disclose unknown explicitly rather than omitting it.`);
    for (const [key, child] of Object.entries(item)) {
      if (!schema.properties?.[key]) issues.push(`${path}.${key} is not a declared scientific field.`);
      else issues.push(...validateResearchValue(child, schema.properties[key], `${path}.${key}`, depth + 1));
    }
  }
  if (schema.type === "array") {
    const array = value as unknown[];
    if (array.length < (schema.minItems ?? 0) || array.length > (schema.maxItems ?? Infinity)) issues.push(`${path} has an invalid number of items (${array.length}).`);
    if (schema.items) array.forEach((child, i) => issues.push(...validateResearchValue(child, schema.items!, `${path}[${i}]`, depth + 1)));
  }
  return issues;
}
// Same report as subset for a field that must cover the accepted set exactly: name the repeated ID so one
// correction can act on it, quote both lists, and print only the clause that fired. repeated.length > 0 is
// exactly actual.length !== new Set(actual).size, and the second push keeps its own guard, so both messages
// fire on exactly the conditions they fire on now. The unexpected entries are the offenders and stay licensed
// for deletion; repeated and missing go on REFERENCE_ONLY lines - a repeated ID is removed by de-duplication,
// which consumes no licence, and a missing ID is absent from this array and has to be restored, so licensing
// it would only permit erasing that same valid ID from another cross-link.
function sameIds(actual: string[], expected: string[], name: string, issues: string[]): void {
  const label = name.replace(/\s+/gu, " ");
  const repeated = actual.filter((id, index) => actual.indexOf(id) !== index);
  if (repeated.length) issues.push(`${label} contains duplicate IDs.${referenceLines([["repeated", repeated]])}`);
  const missing = expected.filter(id => !actual.includes(id));
  const extra = actual.filter(id => !expected.includes(id));
  if (missing.length || extra.length) issues.push(`${label} must cover exact accepted IDs${extra.length ? `; unexpected ${fullIdList(extra)}` : ""}${missing.length ? "; add the missing IDs shown on the reference line below" : ""}.${missing.length ? referenceLines([["missing", missing, true]]) : ""}`);
}
// An accepted set can be a whole ledger: print enough IDs to repair the field, then count the rest.
const idList = (ids: string[]): string => {
  const shown = [...new Set(ids)];
  return `[${shown.slice(0, 12).map(id => JSON.stringify(id)).join(",")}${shown.length > 12 ? `,+${shown.length - 12} more` : ""}]`;
};
// Uncapped companion for the two lists sameIds has always printed in full. The 12-ID cap exists to bound the
// deletion licence and the prompt; neither applies to a list that licenses nothing, and truncating the
// offender list of an exact-cover message would license only the first 12 of the deletions one repair has to
// make. Quoting is the only change to those two lists.
const fullIdList = (ids: string[]): string => `[${[...new Set(ids)].map(id => JSON.stringify(id)).join(",")}]`;
/** IDs printed to inform a correction, never to permit one. Printing the accepted set is what lets a
 * correction repair the field in one round instead of guessing, but the rejection text is also the deletion
 * licence (rejectedReferenceIds), so a valid ID was becoming erasable merely by being shown to be valid.
 * This marker separates the two: the extractor drops every line that starts with it, so WITHIN THIS FAMILY
 * (subset/sameIds) an ID reaches the licence only where a rejection names it as an offender. Other
 * validators that print a valid ID still contribute it; routing them through here is a follow-up this does
 * not do.
 * The fence is outside the IDs, so each ID stays byte-exact and copyable. idList/fullIdList render every ID
 * through JSON.stringify, which escapes every control character, and add only [ , ] " and "+N more", so each
 * entry prints as exactly one line that starts with the marker. The leading and trailing newlines are
 * load-bearing: an issue list is sometimes collapsed into one string (controller.ts:957 issues.join("; "),
 * reached by controller.ts:1703's [attempt.error] fallback, and fail(issues.join("; "))), and without the
 * trailing newline the next issue would continue the marked line and lose its own licence. */
const REFERENCE_ONLY = "reference only, no ID on this line is licensed for deletion: ";
type ReferenceEntry = [label: string, ids: string[], full?: boolean];
const referenceLines = (entries: ReferenceEntry[]): string => entries.length
  ? `\n${entries.map(([label, ids, full]) => `${REFERENCE_ONLY}${label} ${full ? fullIdList(ids) : idList(ids)}`).join("\n")}\n` : "";
/** The engine joins two identities with : or / and nothing else - a source-use pair P7/entry
 * (derivationSourceUse.ts:78,84), an artifact identity stage:kind (manualResearchProtocol.ts:401) -
 * so a token built that way contributes its parts as well as itself. It splits ONLY when every part
 * carries a digit, because every identity this engine assigns or displays carries one (P7, N1,
 * CALC1, D4, document_001_source_chunk_0008__inline_0020) while prose pairs do not (Fit/holdout,
 * generator/data, text/numeric, failed/unresolved), and neither do JSON pointers (/equations/12),
 * DOIs or URLs. A part that is only digits is an array index or a count, never an identity, and is
 * dropped. A token this does not split contributes nothing new, so the rule can only fail closed:
 * an unrecognized compound licenses exactly what it licensed before, which is a refusal. */
const compoundParts = (token: string): string[] => {
  const parts = token.split(/[:/]+/).filter(Boolean);
  return parts.length > 1 && parts.every(part => /\d/.test(part)) ? parts.filter(part => !/^\d+$/.test(part)) : [];
};
/** The exact IDs a rejection named, tokenized so a longer ID never licenses dropping a shorter one.
 * A bound format repair may drop a cross-link entry only when it appears here, so the rejection is
 * itself the licence for every deletion. This lives beside the messages it reads so the two cannot
 * drift apart: an ID a rejection does not print is an ID no repair may erase. */
export function rejectedReferenceIds(issues: readonly string[] | undefined): ReadonlySet<string> {
  // A REFERENCE_ONLY line is removed before tokenizing: showing a correction which IDs are still valid must
  // never be what makes them erasable. Splitting on newlines changes nothing else, because the token pattern
  // below already treats a newline as a separator, so every issue string written before this marker existed
  // yields exactly the set it yields today. Dropping a line can only REMOVE tokens, so text that imitates the
  // marker narrows this licence and can never widen it; subset/sameIds additionally collapse whitespace in
  // their field label so no authored ID can inject such a line through a message name.
  return new Set((issues ?? []).flatMap(issue => issue.split("\n")).filter(line => !line.startsWith(REFERENCE_ONLY))
    .flatMap(line => line.split(/[^\w.:@/-]+/)).filter(Boolean)
    .flatMap(token => [token, ...compoundParts(token)]));
}
/** What that licence covers over one exact array, printed inside the refusal that applies it. The
 * rule alone names no ID, which is why the observed author read the refusal as self-referential and
 * concluded no admissible answer existed. Only entries this repair ALREADY removed are echoed,
 * never the ones it kept: a refusal must not read as a list of valid science that may be deleted
 * next. Echoing them also keeps them licensed on the following round, whose CORRECTION_ISSUES are
 * this message - controller.ts:1703 replaces the issue list, it does not append to it. The separate
 * non-empty floor still refuses a cleared cross-link however the deletion is worded. */
export function licensedDeletions(removed: readonly unknown[], rejected: ReadonlySet<string>, crossLink: boolean): string {
  if (!crossLink) return "this path is not a cross-link ID array, so none of its entries may be dropped";
  const named = removed.filter((item): item is string => typeof item === "string" && rejected.has(item));
  return `of what you removed they name ${named.length ? idList(named) : "none"}; an ID shown only on a reference-only line is not named, and an entry they do not name may instead be re-pointed to another accepted ID in place`;
}
// Same acceptance rule - distinct IDs, each drawn from expected - only the report changed, so one
// correction can see which IDs failed and which are accepted instead of having to infer the rule.
// Six sites pass the same array as both arguments as a pure duplicate check: there nothing can be
// unknown and no accepted set exists, so those messages print the repeated clause alone.
function subset(actual: string[], expected: string[], name: string, issues: string[]): void {
  const label = name.replace(/\s+/gu, " ");
  const repeated = actual.filter((id, index) => actual.indexOf(id) !== index);
  const unknown = actual.filter(id => !expected.includes(id));
  if (!repeated.length && !unknown.length) return;
  // The accepted set and the repeated ID moved to REFERENCE_ONLY lines: both are still printed, so the field
  // can still be repaired in one round, and neither licenses a deletion any more. A repeated ID never needed
  // one - removing one copy leaves the ID in the array, so the erase rule's `dropped` is empty - while the
  // accepted set is the valid science the rejection was protecting. Only unknown stays licensed, which is the
  // deletion a repair actually needs.
  const references: ReferenceEntry[] = [];
  if (repeated.length) references.push(["repeated", repeated]);
  if (unknown.length) references.push(["accepted", expected]);
  issues.push(`${label} must be distinct${unknown.length ? " accepted" : ""} IDs${unknown.length ? `; unknown ${idList(unknown)}` : ""}.${referenceLines(references)}`);
}
function payload(artifact: V4Artifact | undefined): Record<string, unknown> {
  return artifact?.kind === "external_evidence" ? rec(artifact.content.record) : rec(artifact?.content);
}
function supplementaryPlanIssues(plan: Record<string, unknown>, claimIds: string[]): string[] {
  const issues: string[] = [];
  if (plan.supplementaryOutputs !== undefined) issues.push(...validateResearchValue(plan.supplementaryOutputs,
    researchStageSchema("programming_plan", true).content.properties!.supplementaryOutputs, "supplementaryOutputs"));
  const declarations = rows(plan.supplementaryOutputs), plannedIds = rows(plan.algorithms).flatMap(item => strings(item.outputs));
  const auxiliaryIds = declarations.map(item => String(item.outputId));
  subset(auxiliaryIds, [...new Set(plannedIds)], "Supplementary planned output IDs", issues);
  for (const item of declarations) {
    subset(strings(item.sourceOutputIds), [...new Set(plannedIds)].filter(id => !auxiliaryIds.includes(id)), "Supplementary numeric source IDs", issues);
    subset(strings(item.claimIds), claimIds, "Supplementary frozen claim IDs", issues);
    try { executionRelativePath(item.generatorPath); } catch { issues.push(`Supplementary output ${item.outputId} needs a safe declared generator path.`); }
  }
  return issues;
}
function supplementaryPreparationIssues(plan: Record<string, unknown>, preparation: Record<string, unknown>, claimIds: string[]): string[] {
  const issues = supplementaryPlanIssues(plan, claimIds), pkg = rec(preparation.programPackage);
  if (!isDeepStrictEqual(plan.supplementaryOutputs ?? [], preparation.supplementaryOutputs ?? []))
    issues.push("Supplementary output declarations must exactly preserve the frozen Programming Plan; no later image exemption is permitted.");
  const declarations = rows(plan.supplementaryOutputs), auxiliaryIds = declarations.map(item => String(item.outputId));
  const outputs = rows(pkg.outputContracts);
  for (const item of declarations) {
    const output = outputs.find(value => value.id === item.outputId), sources = outputs.filter(value => strings(item.sourceOutputIds).includes(String(value.id)));
    if (!output || output.kind !== "image" || !isDeepStrictEqual(output.claimIds, item.claimIds))
      issues.push(`Supplementary output ${item.outputId} must be an explicitly contracted illustration-only image with unchanged claim bindings.`);
    if (!rows(pkg.files).some(file => file.path === item.generatorPath && typeof file.content === "string" && file.content.trim()))
      issues.push(`Supplementary output ${item.outputId} requires its actual complete generator in the accepted package.`);
    if (sources.length !== strings(item.sourceOutputIds).length || sources.some(source => auxiliaryIds.includes(String(source.id)) || !["json", "csv", "text"].includes(String(source.kind))))
      issues.push(`Supplementary output ${item.outputId} requires complete non-supplementary JSON/CSV/text source outputs, not binary or circular provenance.`);
    const sourceClaims = sources.flatMap(source => strings(source.claimIds));
    if (strings(item.claimIds).some(id => !sourceClaims.includes(id)))
      issues.push(`Supplementary output ${item.outputId} cannot introduce a claim not covered by its numerical source outputs.`);
  }
  return issues;
}
const accessRank: Record<string, number> = { none: 0, metadata: 1, abstract: 2, full_text: 3, numeric_payload: 4 };
function accessSatisfies(actual: string, needed: string): boolean {
  if (needed === "numeric_payload") return actual === "numeric_payload";
  if (needed === "full_text") return actual === "full_text";
  if (needed === "abstract") return actual === "abstract" || actual === "full_text";
  return needed === "none" || needed === "metadata" && actual !== "none";
}
export function researchEvidenceAccessLevel(artifact: V4Artifact | undefined): string {
  // An authored Source Ledger cannot declare itself downloaded/read full text or
  // external numerical evidence by adding an accessLevel field. Its explicitly
  // contracted structured-theory reuse is checked separately in the data stages.
  if (artifact?.kind === "source_formula_ledger" || artifact?.id === "source_formula_ledger:source_formula_ledger") return "none";
  // Local-mechanical authorship alone is not engine execution or full-text access.
  const level = payload(artifact).accessLevel;
  return typeof level === "string" && level in accessRank ? level : "none";
}
/**
 * An already accepted model can be an explicitly declared structured theory input.
 * Its equations and numerical parameters are not external full-text evidence or an
 * experimental dataset. Keep this exception local to data acquisition/intake: it
 * never raises the ledger's global access level or supplies novelty evidence.
 */
function suppliedTheorySourcePayload(
  artifactId: string, requirement: Record<string, unknown> | undefined,
  input: Record<string, unknown> | undefined, context: ResearchValidationContext,
): boolean {
  if (requirement?.requiredAccess !== "numeric_payload" || requirement.sourceIdentity !== artifactId
    || input?.purpose !== "theory" || input.availability !== "supplied"
    || requirement.dataNeedId !== input.id || !strings(input.evidenceIds).includes(artifactId)
    || !context.readArtifactIds.includes(artifactId)) return false;
  const exact = (kind: string): V4Artifact | undefined => {
    const matches = context.artifacts.filter(item => item.kind === kind);
    if (matches.length !== 1) return undefined;
    const artifact = matches[0];
    return /^[a-f0-9]{64}$/.test(artifact.sha256)
      && executionHash(executionCanonical(artifact.content)) === artifact.sha256 ? artifact : undefined;
  };
  const ledger = exact("source_formula_ledger"), intake = exact("reference_intake"), digest = exact("source_resolution_digest");
  const need = exact("data_need_check"), contract = exact("data_contract");
  if (!ledger || ledger.id !== artifactId || ledger.id !== "source_formula_ledger:source_formula_ledger"
    || ledger.stageId !== "source_formula_ledger" || !["externally_supplied", "simulated_api"].includes(ledger.author)
    || ledger.content.schemaVersion === "v4-source-assessment-v1"
    || ledger.content.status !== "complete" || !intake || intake.stageId !== "reference_intake"
    || !digest || digest.stageId !== "source_resolution_digest" || !need || !contract
    || need.stageId !== "data_need_check" || contract.stageId !== "data_contract"
    || !context.readArtifactIds.includes(need.id) || !context.readArtifactIds.includes(contract.id)) return false;
  const seeds = context.artifacts.filter(item => item.author === "user_seed");
  if (seeds.length !== 1 || !/^[a-f0-9]{64}$/.test(seeds[0].sha256)
    || executionHash(executionCanonical(seeds[0].content)) !== seeds[0].sha256) return false;
  try {
    // Reuse the original receipt/fidelity validators, not an author-created trust
    // label. This temporary wrapper only revalidates existing accepted bytes;
    // no provider request, research result, reading claim or record is emitted.
    const sourceRequest: V4ProviderRequest = {
      sessionId: "source-payload-integrity-check", attemptId: "source-payload-integrity-check",
      stageId: "source_formula_ledger", kind: "author", modelId: "local-integrity-check",
      inputFingerprint: ledger.sha256, subject: { kind: "source_scope", artifactId: seeds[0].id },
      artifacts: [...context.artifacts], requiredArtifactKinds: ["source_formula_ledger"],
      repairIssues: [], signal: new AbortController().signal,
    };
    const source = manualSourceContext(sourceRequest);
    if (!isDeepStrictEqual(intake.content.sourceReceipt, source.sourceReceipt)
      || !isDeepStrictEqual(digest.content.sourceReceipt, source.sourceReceipt)) return false;
    const existing: V4StageResult = {
      schemaVersion: "autophysicist-v4-stage-result-v1", stageId: "source_formula_ledger", disposition: "advance",
      artifacts: [{ kind: "source_formula_ledger", content: ledger.content }],
      decision: { summary: "Mechanical integrity check of existing accepted source payload.", evidenceIds: [], readArtifactIds: [],
        unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" },
    };
    return validateProvidedSourceStage(existing, sourceRequest, source).length === 0;
  } catch { return false; }
}
function suppliedPointer(record: unknown, pointer: string): boolean {
  if (pointer === "") return true;
  if (!pointer.startsWith("/")) return false;
  let current: unknown = record;
  for (const part of pointer.slice(1).split("/")) {
    if (/~(?![01])/u.test(part)) return false;
    const key = part.replace(/~1/g, "/").replace(/~0/g, "~");
    if (current === null || typeof current !== "object" || !Object.hasOwn(current, key)) return false;
    current = (current as Record<string, unknown>)[key];
  }
  return current !== undefined;
}

/** Pure mechanical scientific-structure, coverage, provenance and scope validation.
 * A structurally acceptable authored finding is not a local scientific endorsement.
 */
/** Which stage may record a supported event for each dependency kind (a derivation dependency with computational parents may
 * also be discharged at Computation Review). Exposed to the author in scopeChangeRules and the contract guidance. */
export const DEPENDENCY_DISCHARGE_STAGES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  data: ["data_intake_validation"], premise: ["data_intake_validation", "derivation_review"], derivation: ["derivation_review"],
  computation: ["computation_review"], novelty: ["evidence_synthesis", "journal_fit_review"], minimum_contribution: ["evidence_synthesis"] });
export function validateResearchStageContent(stageId: string, content: unknown, context: ResearchValidationContext): string[] {
  const schema = researchStageSchema(stageId, context.allowSupplementaryOutputs, context.allowEvidenceIntegrity, context.allowTypedSourceUses);
  const issues = validateResearchValue(content, schema.content);
  if (issues.length) return issues;
  const c = rec(content);
  const artifacts = context.artifacts;
  const read = new Set(context.readArtifactIds);
  const byId = new Map(artifacts.map(x => [x.id, x]));
  const fullTextReadFor = (ids: string[]) => ids.some(id => {
    const artifact = byId.get(id);
    if (researchEvidenceAccessLevel(artifact) !== "full_text") return false;
    if (!artifact || !isFullTextResourceArtifact(artifact)) return true;
    return usableFullTextReadingNotes(artifacts, context.requireCompleteFullTextReading).some(note => note.resource.artifact.id === id
      && ids.includes(note.artifact.id) && read.has(id) && read.has(note.artifact.id));
  });
  const getArtifact = (kind: string): V4Artifact | undefined => kind === "program_data_preparation" && context.pendingProgramAmendment
    ? context.pendingProgramAmendment.preparation : kind === "program_execution" && context.pendingProgramAmendment
      ? context.pendingProgramAmendment.execution : researchArtifact(artifacts, kind);
  const get = (kind: string) => getArtifact(kind)?.content ?? {};
  for (const kind of schema.requiredInputKinds) {
    const artifact = getArtifact(kind);
    if (!artifact || !read.has(artifact.id)) issues.push(`Complete required input ${kind} was not actually supplied to this stage.`);
  }
  const assertEvidence = (id: string, path: string): void => {
    if (!byId.has(id) || !read.has(id)) issues.push(`${path} cites ${id}, which was not supplied as a complete current input.`);
  };
  const walk = (node: unknown, path: string): void => {
    if (Array.isArray(node)) { node.forEach((value, i) => walk(value, `${path}[${i}]`)); return; }
    for (const [key, value] of Object.entries(rec(node))) {
      if (["evidenceIds", "evidenceArtifactIds", "reviewedArtifactIds", "nonNumericalEvidenceIds"].includes(key))
        strings(value).forEach(id => assertEvidence(id, `${path}.${key}`));
      if (["evidenceArtifactId", "receiptArtifactId"].includes(key) && typeof value === "string" && value) assertEvidence(value, `${path}.${key}`);
      walk(value, `${path}.${key}`);
    }
  };
  walk(c, "content");
  const ledgerIds = collectSourceFormulaLedgerEntryIds(JSON.stringify(get("source_formula_ledger")));
  const scope = projectResearchScope(artifacts);
  const bundle = get("research_contract_bundle");
  const cec = rec(bundle.claimEvidenceContract);
  const claimIds = scope.claims.map(x => x.id);
  const dependencyIds = scope.dependencies.map(x => x.id);
  const obligations = rows(cec.obligations);
  const obligationIds = obligations.map(x => String(x.id));
  const inputRows = rows(get("data_need_check").inputs);
  const inputIds = inputRows.map(x => String(x.id));
  const dataInputAccess = (id: string, needed: string, requirement: Record<string, unknown> | undefined, input: Record<string, unknown> | undefined): boolean => {
    const artifact = byId.get(id);
    if (artifact?.kind === "source_formula_ledger" || id === "source_formula_ledger:source_formula_ledger")
      return needed === "numeric_payload" && suppliedTheorySourcePayload(id, requirement, input, context);
    return accessSatisfies(researchEvidenceAccessLevel(artifact), needed);
  };
  const steps = rows(get("derivation_plan").steps);
  const stepIds = steps.map(x => String(x.id));
  const calculations = rows(get("calculation_need_check").calculations);
  const calculationIds = calculations.map(x => String(x.id));
  if ("scopeChanges" in c) issues.push(...validateResearchScopeChanges(artifacts, c.scopeChanges));
  const currentScope = "scopeChanges" in c ? projectResearchScope([...artifacts, { id: `${stageId}:pending`, stageId, kind: schema.artifactKind, content: c, sha256: "pending", author: "externally_supplied" }]) : scope;
  for (const change of rows(c.scopeChanges)) if (change.kind === "dependency" && change.status === "supported") {
    const dep = scope.dependencies.find(x => x.id === change.id);
    const computationalParents = dep ? researchDependencyAncestors(scope.dependencies, dep.id)
      .filter(id => scope.dependencies.find(item => item.id === id)?.kind === "computation") : [];
    const lateDerivationReview = dep?.kind === "derivation" && stageId === "computation_review" && computationalParents.length > 0;
    const allowedStages = DEPENDENCY_DISCHARGE_STAGES;
    if (dep && !allowedStages[dep.kind]?.includes(stageId) && !lateDerivationReview) issues.push(`Dependency ${dep.id} support must be discharged by its actual validation/review stage, not merely proposed earlier.`);
    if (["derivation_review", "computation_review", "journal_fit_review"].includes(stageId) && c.status !== "passed") issues.push(`A nonpass review cannot discharge dependency ${change.id}.`);
    if (dep?.kind === "novelty" && !fullTextReadFor(strings(change.evidenceIds))) issues.push(`Novelty support ${change.id} requires actual supplied full-text evidence and complete resource reading, not availability alone.`);
    if (dep?.kind === "computation") {
      const receiptId = get("program_execution").receiptArtifactId;
      if (get("program_execution").status !== "completed" || typeof receiptId !== "string" || !context.verifiedExternalEvidenceIds?.includes(receiptId) || !read.has(receiptId)) issues.push(`Computation support ${change.id} requires the actual admitted engine receipt in the reviewer context.`);
    }
    if (lateDerivationReview && dep) {
      // A conditional derivation is not a supported interpretation until its numerical
      // prerequisites exist. The existing fresh computation review may close it once,
      // with a dedicated check; this neither reruns nor edits the frozen derivation.
      const earlierReview = researchArtifact(artifacts, "derivation_review");
      const receiptId = String(get("program_execution").receiptArtifactId ?? "");
      const receiptArtifact = byId.get(receiptId); const receipt = payload(receiptArtifact);
      const pkgArtifact = getArtifact("program_data_preparation");
      const requiredEvidence = [scope.contractArtifactId, researchArtifact(artifacts, "derivation_execution")?.id, earlierReview?.id, getArtifact("program_execution")?.id, receiptId];
      const checks = rows(c.checks).filter(item => item.subjectId === dep.id);
      if (c.status !== "passed" || !["fresh_context_same_model", "independent_reviewer"].includes(String(c.reviewMode))) issues.push(`Late derivation support ${dep.id} requires a passed fresh-context computation review.`);
      if (earlierReview?.content.status !== "passed") issues.push(`Late derivation support ${dep.id} requires the accepted passed derivation review.`);
      if (checks.length !== 1 || checks[0]?.status !== "passed") issues.push(`Late derivation support ${dep.id} requires exactly one dedicated passed check with subjectId ${dep.id}.`);
      if (requiredEvidence.some(id => !id || !read.has(id) || !strings(c.reviewedArtifactIds).includes(id) || !strings(change.evidenceIds).includes(id) || !strings(checks[0]?.evidenceIds).includes(id)))
        issues.push(`Late derivation support ${dep.id} must explicitly read, review, and cite the exact contract, derivation, prior derivation review, program execution, and verified receipt in both its support event and dedicated check.`);
      for (const parent of computationalParents) {
        const events = [c, ...artifacts.filter(item => item.stageId === "computation_review" && item.kind === "computation_review" && item.content.status === "passed" && read.has(item.id)).map(item => item.content)];
        if (!events.some(event => rows(event.scopeChanges).some(item => item.kind === "dependency" && item.id === parent && item.status === "supported" && strings(item.evidenceIds).includes(receiptId))))
          issues.push(`Late derivation support ${dep.id} requires actual computation-review support for parent ${parent} bound to the same verified receipt.`);
      }
      if (get("program_execution").status !== "completed" || !context.verifiedExternalEvidenceIds?.includes(receiptId)
        || receiptArtifact?.kind !== "external_evidence" || receiptArtifact.author !== "local_mechanical" || receiptArtifact.content.admission !== "engine_observed"
        || receipt.schemaVersion !== "v4-execution-receipt-v1" || receipt.provenance !== "engine_observed_host_execution" || receipt.isolation !== "host_execution_not_sandboxed"
        || receipt.status !== "completed" || receipt.exitCode !== 0 || receipt.processStarted !== true || receipt.processExitConfirmed !== true || strings(receipt.missingOutputIds).length
        || receipt.packageArtifactId !== pkgArtifact?.id || receipt.packageArtifactSha256 !== pkgArtifact?.sha256)
        issues.push(`Late derivation support ${dep.id} requires an actual completed engine-verified process receipt bound to the exact accepted program package.`);
      const { receiptSha256, ...receiptBody } = receipt;
      if (receiptSha256 !== executionHash(executionCanonical(receiptBody))) issues.push("Late derivation execution receipt payload hash is inconsistent.");
      for (const file of [rec(receipt.stdout), rec(receipt.stderr), ...rows(receipt.outputs)]) {
        if (typeof file.contentBase64 !== "string") { issues.push("Late derivation review requires complete output/stdout/stderr bytes, not only file hashes."); continue; }
        const bytes = Buffer.from(file.contentBase64, "base64");
        if (bytes.toString("base64") !== file.contentBase64 || bytes.length !== file.bytes || executionHash(bytes) !== file.sha256) issues.push("Late derivation execution file payload differs from its complete byte hash/length.");
        if (file.text !== undefined && (typeof file.text !== "string" || !Buffer.from(file.text, "utf8").equals(bytes))) issues.push("Late derivation execution text does not preserve actual output bytes.");
      }
    }
  }
  const refs = (node: unknown, path = "content"): void => {
    if (Array.isArray(node)) { node.forEach((value, i) => refs(value, `${path}[${i}]`)); return; }
    for (const [key, value] of Object.entries(rec(node))) {
      const fieldPath = path ? `${path}.${key}` : key;
      if (key === "sourceEntryIds") {
        const ids = strings(value);
        const unknown = [...new Set(ids.filter(id => !ledgerIds.includes(id)))];
        const duplicate = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
        if (unknown.length || duplicate.length) issues.push(`${fieldPath} contains duplicate or unknown frozen IDs; unknown IDs: ${JSON.stringify(unknown)}; duplicate IDs: ${JSON.stringify(duplicate)}.`);
      }
      if (key === "claimIds" && stageId !== "research_target_contract") subset(strings(value), claimIds, key, issues);
      refs(value, fieldPath);
    }
  };
  refs(c);
  const workChecks = (works: unknown): void => {
    for (const work of rows(works)) {
      const artifact = byId.get(String(work.evidenceArtifactId));
      if (!accessSatisfies(researchEvidenceAccessLevel(artifact), String(work.accessLevel)))
        issues.push(`Work ${work.evidenceArtifactId} claims a higher access level than its supplied receipt.`);
      if (!suppliedPointer(payload(artifact), String(work.locator))) issues.push(`Work ${work.evidenceArtifactId} locator does not resolve in the actual supplied record.`);
    }
  };
  const coverage = (entries: unknown, key: string, expected: string[], name = key) => sameIds(rows(entries).map(x => String(x[key])), expected, name, issues);
  switch (stageId) {
    case "idea_generation": {
      const candidates = rows(c.candidates);
      subset(candidates.map(x => String(x.id)), candidates.map(x => String(x.id)), "Candidate board", issues);
      break;
    }
    case "novelty_context_check": {
      const board = researchArtifact(artifacts, "idea_board");
      if (c.boardArtifactId !== board?.id) issues.push("Novelty must bind the current frozen board.");
      coverage(c.assessments, "candidateId", rows(board?.content.candidates).map(x => String(x.id)), "Novelty five-board coverage");
      rows(c.assessments).forEach(x => workChecks(x.closestWorks));
      if (c.searchCoverage === "live_receipt_verified" && !artifacts.some(x => read.has(x.id) && x.kind === "external_evidence" && x.author === "local_mechanical" && x.content.admission === "engine_observed"
        && context.verifiedLiteratureReceiptIds?.includes(x.id)))
        issues.push("Live search coverage requires an actually verified retrieval receipt, not no-live/supplied-only metadata.");
      break;
    }
    case "idea_confirmation": {
      const board = researchArtifact(artifacts, "idea_board");
      const candidates = rows(board?.content.candidates).map(x => String(x.id));
      const selected = strings(c.selectedCandidateIds);
      if (c.boardArtifactId !== board?.id) issues.push("Selection must reference the frozen board artifact.");
      subset(selected, candidates, "Selection", issues);
      coverage(c.contributionRoles, "candidateId", selected, "Selected contribution roles");
      coverage(c.rejectedAlternatives, "candidateId", candidates.filter(id => !selected.includes(id)), "Unselected alternatives");
      for (const entry of rows(get("novelty_context_check").assessments)) if (selected.includes(String(entry.candidateId)) && entry.status === "excluded") issues.push(`Excluded candidate ${entry.candidateId} cannot be selected under this board.`);
      break;
    }
    case "research_target_contract": {
      const target = rec(c.target); const novelty = rec(c.targetNovelty); const contract = rec(c.claimEvidenceContract);
      const selection = researchArtifact(artifacts, "idea_selection");
      if (target.selectionArtifactId !== selection?.id || !isDeepStrictEqual(target.selectedCandidateIds, selection?.content.selectedCandidateIds)) issues.push("Target must preserve the exact accepted selection and candidate order.");
      if (target.question !== selection?.content.synthesisQuestion) issues.push("Target question must equal the accepted synthesis question; a new question requires a new task.");
      if (!isDeepStrictEqual(novelty.assessedTarget, target)) issues.push("Exact-target novelty must assess this complete target, not a prior board or a different model/domain.");
      if (contract.targetQuestion !== target.question) issues.push("CEC targetQuestion must exactly bind the target.");
      workChecks(novelty.workComparisons);
      const projected = projectResearchScope([...artifacts, { id: "research_target_contract:research_contract_bundle", stageId, kind: "research_contract_bundle", content: c, sha256: "pending", author: "externally_supplied" }]);
      issues.push(...projected.issues);
      if (!projected.centralTargetViable || !projected.minimumContributionViable) issues.push("A contract with an invalid central premise or minimum contribution cannot be accepted as a viable target.");
      const deps = rows(contract.dependencies); const claims = rows(contract.claims); const obs = rows(contract.obligations);
      const depIds = deps.map(x => String(x.id)); const clIds = claims.map(x => String(x.id)); const obIds = obs.map(x => String(x.id));
      subset(obIds, obIds, "CEC obligations", issues);
      // Name the JSON slot, never an authored ID: the label sits on the licensed line, so `Claim C1 ...` put
      // the valid, frozen C1 into rejectedReferenceIds and licensed erasing it from another cross-link. The
      // index is what both correction protocols patch by, and a format repair cannot delete a row, so it is
      // stable for the round it addresses. Same convention as the walker at :365 and programming_plan below.
      claims.forEach((item, index) => subset(strings(item.evidenceRequirementIds), obIds, `claims[${index}].evidenceRequirementIds`, issues));
      obs.forEach((item, index) => subset(strings(item.claimIds), clIds, `obligations[${index}].claimIds`, issues));
      for (const item of claims) for (const id of strings(item.evidenceRequirementIds)) if (!strings(obs.find(x => x.id === id)?.claimIds).includes(String(item.id))) issues.push(`Claim ${item.id} and obligation ${id} must bind each other.`);
      subset(strings(novelty.noveltyDependencyIds), deps.filter(d => d.kind === "novelty").map(d => String(d.id)), "Exact novelty dependencies", issues);
      const minimum = rec(contract.minimumContribution);
      subset(strings(minimum.dependencyIds), depIds, "Minimum contribution dependencies", issues);
      if (!strings(minimum.dependencyIds).some(id => deps.find(d => d.id === id)?.kind === "minimum_contribution") || !strings(minimum.dependencyIds).some(id => deps.find(d => d.id === id)?.kind === "novelty")) issues.push("Minimum contribution must explicitly depend on both novelty and minimum-contribution nodes.");
      if (novelty.status === "blocked") issues.push("Blocked exact-target novelty is not an accepted viable contract.");
      for (const dep of deps) if (dep.status === "supported" && !strings(dep.evidenceIds).length) issues.push(`Initially supported dependency ${dep.id} requires actual supplied evidence.`);
      for (const dep of deps) if (["computation", "derivation"].includes(String(dep.kind)) && dep.status === "supported") issues.push(`Future ${dep.kind} dependency ${dep.id} cannot be predeclared supported before execution/review.`);
      for (const dep of deps) if (dep.kind === "novelty" && dep.status === "supported" && (novelty.status !== "distinct" || !fullTextReadFor(strings(dep.evidenceIds)))) issues.push(`Novelty dependency ${dep.id} cannot claim established support from provisional or metadata-only assessment.`);
      if (novelty.status === "provisional" && !strings(novelty.unresolvedIssues).length) issues.push("Provisional novelty must disclose unresolved issues.");
      if (novelty.status === "distinct" && (!rows(novelty.workComparisons).length || !rows(novelty.workComparisons).some(x => x.accessLevel === "full_text") || strings(novelty.unresolvedIssues).length)) issues.push("Distinct novelty requires supplied full-text comparison and no unresolved novelty issues.");
      break;
    }
    case "data_need_check": {
      const inputs = rows(c.inputs); const ids = inputs.map(x => String(x.id));
      subset(ids, ids, "Data input IDs", issues);
      coverage(c.obligationCoverage, "obligationId", obligationIds, "Data-need obligation coverage");
      inputs.forEach((item, index) => { subset(strings(item.obligationIds), obligationIds, `inputs[${index}].obligationIds`, issues); if (item.availability === "supplied" && !strings(item.evidenceIds).length) issues.push(`Supplied input ${item.id} requires actual evidence.`); });
      rows(c.obligationCoverage).forEach((item, index) => {
        subset(strings(item.inputIds), ids, `obligationCoverage[${index}].inputIds`, issues);
        if (item.disposition === "input" && !strings(item.inputIds).length) issues.push(`Input obligation ${item.obligationId} requires at least one input.`);
        if (item.disposition !== "input" && strings(item.inputIds).length) issues.push(`Non-input obligation ${item.obligationId} cannot silently retain input IDs.`);
        if (item.disposition === "supplied_source" && !strings(item.evidenceIds).length) issues.push(`Supplied-source obligation ${item.obligationId} needs evidence.`);
        for (const id of strings(item.inputIds)) if (!strings(inputs.find(x => x.id === id)?.obligationIds).includes(String(item.obligationId))) issues.push(`Input ${id} does not bind obligation ${item.obligationId} reciprocally.`);
      });
      if (c.status === "no_external_data_required" && inputs.length) issues.push("No external data required must not hide declared input requirements.");
      if (c.status === "data_required" && !inputs.length) issues.push("Data-required needs declared inputs.");
      break;
    }
    case "data_contract": {
      coverage(c.requirements, "dataNeedId", inputIds, "Data contract input coverage");
      if (hasDataSourceDiscoveryPolicy(context)) issues.push(...dataContractSourceIdentityIssues(c.requirements, artifacts));
      const fitIds = inputRows.filter(x => x.purpose === "fit").map(x => String(x.id));
      for (const requirement of rows(c.requirements)) {
        const disjoint = strings(requirement.disjointFromDataNeedIds);
        subset(disjoint, inputIds.filter(id => id !== requirement.dataNeedId), "Disjoint data input IDs", issues);
        if (inputRows.find(x => x.id === requirement.dataNeedId)?.purpose === "holdout" && fitIds.some(id => !disjoint.includes(id))) issues.push(`Holdout ${requirement.dataNeedId} must explicitly require independence from every fit input.`);
      }
      break;
    }
    case "data_auto_acquisition": {
      coverage(c.acquisitions, "dataNeedId", inputIds, "Acquisition input coverage");
      for (const item of rows(c.acquisitions)) {
        const ids = strings(item.evidenceArtifactIds);
        if (item.status === "supplied" && !ids.length) issues.push(`Supplied acquisition ${item.dataNeedId} needs actual artifacts.`);
        const requirement = rows(get("data_contract").requirements).find(x => x.dataNeedId === item.dataNeedId);
        if (item.status === "supplied" && item.sourceIdentity !== requirement?.sourceIdentity) issues.push(`Acquired input ${item.dataNeedId} must preserve its contracted source identity.`);
        if (item.status === "supplied" && !ids.some(id => {
          const artifact = byId.get(id), record = payload(artifact);
          // Resource admission already checked the frozen contract's canonical arXiv base/version.
          // Preserve the author's exact contracted spelling (arXiv:, abs/pdf URL, or bare ID).
          if (artifact && isFullTextResourceArtifact(artifact)) return item.sourceIdentity === requirement?.sourceIdentity
            && read.has(id) && validatedFullTextResources(artifacts).some(resource => resource.artifact.id === id
              && resourceMatchesDataRequirement(resource, String(item.dataNeedId), requirement, researchArtifact(artifacts, "data_contract")));
          return [id, record.sourceIdentity, record.rawSha256, record.sourceUrl].includes(item.sourceIdentity)
            || matchesVerifiedFullTextSourceIdentity(item.sourceIdentity, artifact, context)
            || matchesOperatorFullTextSourceIdentity(item.sourceIdentity, artifact, context);
        })) issues.push(`Acquired input ${item.dataNeedId} identity is not confirmed by its actual supplied record.`);
        if (item.status !== "supplied" && item.accessLevel !== "none") issues.push(`Unavailable acquisition ${item.dataNeedId} cannot claim acquired access.`);
        if (ids.length && !ids.some(id => dataInputAccess(id, String(item.accessLevel), requirement, inputRows.find(input => input.id === item.dataNeedId))))
          issues.push(`Acquisition ${item.dataNeedId} exceeds its supplied evidence access level.`);
      }
      break;
    }
    case "data_intake_validation": {
      if (context.allowDataDependencyResponsibilities)
        issues.push(...validateDataDependencyResponsibilities(artifacts, c.scopeChanges));
      coverage(c.validations, "dataNeedId", inputIds, "Intake input coverage");
      for (const item of rows(c.validations)) if (item.status === "usable") {
        const ids = strings(item.evidenceArtifactIds); const required = rows(get("data_contract").requirements).find(x => x.dataNeedId === item.dataNeedId);
        for (const id of ids.filter(id => byId.get(id) && isFullTextResourceArtifact(byId.get(id)!))) {
          const resource = validatedFullTextResources(context.artifacts).find(value => value.artifact.id === id);
          const reading = usableFullTextReadingNotes(context.artifacts, context.requireCompleteFullTextReading).find(value => value.resource.artifact.id === id
            && ids.includes(value.artifact.id) && context.readArtifactIds.includes(value.artifact.id));
          if (!resource || !resourceMatchesDataRequirement(resource, String(item.dataNeedId), required, researchArtifact(artifacts, "data_contract")) || !reading)
            issues.push(`Usable input ${item.dataNeedId} requires the exact engine-bound resource and an actually supplied complete source-reading note; availability alone is not reading.`);
        }
        if (!ids.length || !ids.some(id => dataInputAccess(id, String(required?.requiredAccess), required, inputRows.find(input => input.id === item.dataNeedId))))
          issues.push(`Usable input ${item.dataNeedId} lacks its contracted full-text/numeric evidence.`);
        if (rows(item.checks).some(x => x.status === "failed" || x.status === "unresolved")) issues.push(`Usable input ${item.dataNeedId} still has failed/unresolved validation checks.`);
        const disjoint = strings(required?.disjointFromDataNeedIds);
        if (disjoint.length && item.independenceStatus !== "verified") issues.push(`Usable input ${item.dataNeedId} has not verified its declared fit/holdout independence.`);
        if (["unresolved", "violated"].includes(String(item.independenceStatus))) issues.push(`Usable input ${item.dataNeedId} cannot retain unresolved/violated independence.`);
        for (const otherId of disjoint) {
          const other = rows(c.validations).find(x => x.dataNeedId === otherId);
          if (other?.status !== "usable") issues.push(`Input ${item.dataNeedId} independence from ${otherId} cannot be verified before that input is usable.`);
          if (ids.some(id => strings(other?.evidenceArtifactIds).includes(id)) && strings(item.usableSelectors).some(selector => strings(other?.usableSelectors).includes(selector))) issues.push(`Fit/holdout ${item.dataNeedId} and ${otherId} share an identical evidence payload selector; they are not disjoint.`);
        }
        if (!strings(item.usableSelectors).length) issues.push(`Usable input ${item.dataNeedId} requires exact payload selectors.`);
        for (const selector of strings(item.usableSelectors)) if (!ids.some(id => suppliedPointer(payload(byId.get(id)), selector))) issues.push(`Input ${item.dataNeedId} selector ${selector} does not resolve in supplied evidence.`);
      }
      if (c.status === "usable" && rows(c.validations).some(x => x.status !== "usable")) issues.push("Overall usable intake cannot include unusable inputs.");
      if (c.status === "partial" && rows(c.validations).some(x => x.status !== "usable" && inputRows.find(i => i.id === x.dataNeedId)?.requirement === "central")) issues.push("Missing central input cannot be relabeled an optional partial result.");
      break;
    }
    case "derivation_plan": {
      const ids = rows(c.steps).map(x => String(x.id)); subset(ids, ids, "Derivation step IDs", issues);
      rows(c.steps).forEach((step, index) => subset(strings(step.assumptionIds), dependencyIds, `steps[${index}].assumptionIds`, issues));
      break;
    }
    case "derivation_execution": {
      const analysis = rec(c.analysis);
      const selectedSource = hasSparseSourceAssessment(context);
      if (!selectedSource && typedSourceUseEnabled(c, context)) issues.push(...typedSourceUseIssues(c, context));
      // A complete catalog is not a mandate to reassess every occurrence. The
      // accepted plan and explicit actual uses define the selected closure; no
      // source text, omitted assessment, or upstream record is rewritten.
      const closureIds = selectedSource ? [...new Set([
        ...steps.flatMap(step => strings(step.sourceEntryIds)),
        ...rows(analysis.sourceDependencyClosure).filter(row => ["load_bearing", "supporting"].includes(String(row.dependencyRole))
          || strings(row.downstreamUses).length > 0).map(row => String(row.sourceEntryId)),
      ])] : ledgerIds;
      if (selectedSource) {
        subset(closureIds, ledgerIds, "Selected source closure", issues);
        issues.push(...selectedSourceDerivationIssues(c, context));
      }
      // Pure legacy coverage kernel only: no orchestrator, repair packet or back-routing logic.
      const legacyIssues = collectDerivationExecutionArtifactIssues(analysis, { expectedSourceLedgerEntryIds: closureIds, expectedPlanStepIds: stepIds, minimumPlanCoverageEntries: stepIds.length });
      issues.push(...legacyIssues.filter(issue => {
        if (closureIds.length === 0 && issue === "Derivation Execution artifactJson must contain a non-empty array field sourceDependencyClosure.") return false;
        const match = /^Derivation Execution sourceDependencyClosure\[(\d+)\] must contain a non-empty array field downstreamUses\.$/.exec(issue);
        const row = match ? rows(analysis.sourceDependencyClosure)[Number(match[1])] : undefined;
        const planned = row ? steps.filter(step => strings(step.sourceEntryIds).includes(String(row.sourceEntryId))) : [];
        // The old kernel equates every selected source with a logical use. Only
        // explicit, validly checked all-reference-only pairs remove that single
        // empty-use requirement; the original role/reason remain unchanged.
        if (row && typedSourceUseEnabled(c, context)
          && !strings(row.downstreamUses).length && planned.length
          && planned.every(step => referenceOnlySourceUse(c, String(row.sourceEntryId), String(step.id)))) return false;
        return true;
      }));
      coverage(c.stepResults, "planStepId", stepIds, "Executed step coverage");
      coverage(analysis.sourceDependencyClosure, "sourceEntryId", closureIds, selectedSource ? "Selected source dependency closure" : "Complete ledger dependency closure");
      rows(analysis.sourceDependencyClosure).forEach((item, index) => subset(strings(item.downstreamUses), stepIds, `analysis.sourceDependencyClosure[${index}].downstreamUses`, issues));
      for (const item of rows(c.stepResults)) if (item.status === "unresolved" && rows(analysis.coverageManifest).find(x => x.planStepId === item.planStepId)?.status !== "unresolved") issues.push(`Unresolved step ${item.planStepId} cannot have covered manifest status.`);
      break;
    }
    case "derivation_review": {
      coverage(c.planStepAssessments, "planStepId", stepIds, "Review step coverage");
      const proof = context.pendingDerivationReviewContent ?? get("derivation_execution");
      const proofContext = context.pendingDerivationReviewContent ? { ...context, allowTypedSourceUses: true } : context;
      if (hasSparseSourceAssessment(context) && c.status === "passed")
        issues.push(...selectedSourceDerivationIssues(proof, proofContext));
      if (c.status === "passed" && rows(c.planStepAssessments).some(x => x.algebra !== "correct" || x.targetConsequence !== "supports")) scientificValidationIssue(context, issues, "review_pass_step_support", "/status", [], "Passed derivation review must support the unchanged target, not merely find a correct negative proof: a passed review needs every planStepAssessment with algebra correct and targetConsequence supports; otherwise report failed or inconclusive.");
      if (typedSourceUseEnabled(proof, proofContext)) for (const result of rows(proof.stepResults)) if (rows(result.conditionalSources).length
        && rows(c.planStepAssessments).some(row => row.planStepId === result.planStepId && row.targetConsequence === "supports"))
        scientificValidationIssue(context, issues, "conditional_target_support", `/planStepAssessments/${rows(c.planStepAssessments).findIndex(row => row.planStepId === result.planStepId)}/targetConsequence`, [String(result.planStepId)],
          `Conditional source algebra for ${result.planStepId} cannot establish unconditional target support while its explicit premises remain unresolved.`);
      break;
    }
    case "calculation_need_check": {
      if (context.allowEvidenceIntegrity) issues.push(...calculationEvidenceIntegrityIssues(c, context));
      const ids = rows(c.calculations).map(x => String(x.id)); subset(ids, ids, "Calculation IDs", issues);
      for (const item of rows(c.calculations)) subset(strings(item.requiredDataNeedIds), inputIds, "Calculation input IDs", issues);
      if (c.status === "calculation_required" && !ids.length) issues.push("Calculation-required must declare actual calculations.");
      if (c.status === "no_calculation_required") {
        const residual = strings(c.unresolvedObligations);
        const pendingNovelty = scope.unresolvedRetainedDependencyIds.some(id => scope.dependencies.find(d => d.id === id)?.kind === "novelty");
        const scopedDeferral = context.allowDeferredNoncomputationalNovelty === true && (residual.length > 0 || pendingNovelty);
        if (scopedDeferral) issues.push(...deferredNoveltySkipIssues(c, context));
        if (ids.length || (!scopedDeferral && residual.length) || !strings(c.nonNumericalEvidenceIds).length || get("derivation_review").status !== "passed")
          issues.push("No-calculation skip requires complete non-numerical evidence and passed derivation review, not unavailable or unresolved work.");
      }
      subset(strings(c.unresolvedObligations), obligationIds, "Unresolved calculation obligations", issues);
      break;
    }
    case "programming_plan":
      if (context.allowEvidenceIntegrity) issues.push(...programmingSourceBindingIssues(c, context));
      // Address each defect by the slot the displayed shape actually holds: programming_plan's algorithms[]
      // carries no id of its own, so the row index is the only identity a correction can act on, and it stays
      // usable in the very case this reports, a duplicated or wrong calculationId. Naming the JSON slot rather
      // than an authored ID also keeps a valid ID off the licensed line (see REFERENCE_ONLY above).
      sameIds(strings(c.calculationIds), calculationIds, "calculationIds", issues);
      coverage(c.algorithms, "calculationId", calculationIds, "algorithms[].calculationId");
      rows(c.algorithms).forEach((algorithm, index) => subset(strings(algorithm.inputDataNeedIds), inputIds, `algorithms[${index}].inputDataNeedIds`, issues));
      if (context.allowSupplementaryOutputs) issues.push(...supplementaryPlanIssues(c, claimIds));
      break;
    case "program_data_preparation": {
      if (context.allowEvidenceIntegrity) issues.push(...preparationEvidenceIntegrityIssues(c, context));
      const pkg = rec(c.programPackage); const paths = new Set<string>();
      if (rows(pkg.files).reduce((sum, file) => sum + Buffer.byteLength(String(file.content), "utf8"), 0) > 128 * 1024) issues.push("Complete program package exceeds the declared 128 KiB execution code bound.");
      if ((pkg.arguments as string[]).some(arg => arg.includes("\0") || arg.length > 4096) || (pkg.arguments as string[]).length > 64) issues.push("Program arguments must be bounded literal argv strings without NUL.");
      const pathCheck = (raw: unknown): void => {
        try {
          const path = executionRelativePath(raw).toLowerCase();
          if ([...paths].some(x => x === path || x.startsWith(`${path}/`) || path.startsWith(`${x}/`))) issues.push("Program paths collide, including case or file-directory collisions.");
          paths.add(path);
        } catch (error) { issues.push(error instanceof Error ? error.message : "Unsafe program path."); }
      };
      rows(pkg.files).forEach(x => pathCheck(x.path)); rows(pkg.inputBindings).forEach(x => pathCheck(x.relativePath)); rows(pkg.outputContracts).forEach(x => pathCheck(x.relativePath));
      if (!rows(pkg.files).some(x => x.path === pkg.entryPoint) || !String(pkg.entryPoint).endsWith(".py")) issues.push("The entry point must be an exact declared Python file.");
      const usable = rows(get("data_intake_validation").validations);
      for (const binding of rows(pkg.inputBindings)) {
        const validated = usable.find(x => x.dataNeedId === binding.dataNeedId);
        const artifact = byId.get(String(binding.evidenceArtifactId)); const file = payload(artifact);
        const original = typeof file.contentBase64 === "string" ? Buffer.from(file.contentBase64, "base64") : null;
        const exactBytes = original !== null && original.toString("base64") === file.contentBase64 && original.length === file.rawBytes && executionHash(original) === file.rawSha256;
        const exactText = exactBytes && typeof file.text === "string" && Buffer.from(file.text, "utf8").equals(original!);
        const rawSelector = artifact?.kind === "external_evidence" && binding.selector === "/contentBase64";
        const validatedSelector = strings(validated?.usableSelectors).includes("/contentBase64") || exactText && strings(validated?.usableSelectors).includes("/text");
        if (!validated || validated.status !== "usable" || !strings(validated.evidenceArtifactIds).includes(String(binding.evidenceArtifactId)) || !validatedSelector) issues.push(`Program input ${binding.dataNeedId} is not an exact accepted usable original file/selector.`);
        if (!rawSelector || !exactBytes) issues.push(`Program input selector ${binding.selector} must resolve to admitted original /contentBase64 bytes; arbitrary JSON subsets are not executable file bindings.`);
      }
      const requiredProgramInputs = [...new Set(rows(get("programming_plan").algorithms).flatMap(x => strings(x.inputDataNeedIds)))];
      sameIds([...new Set(rows(pkg.inputBindings).map(x => String(x.dataNeedId)))], requiredProgramInputs, "Program package required input coverage", issues);
      const plannedOutputIds = [...new Set(rows(get("programming_plan").algorithms).flatMap(x => strings(x.outputs)))];
      sameIds(rows(pkg.outputContracts).map(x => String(x.id)), plannedOutputIds, "Program package planned output coverage", issues);
      subset(rows(pkg.outputContracts).map(x => String(x.id)), rows(pkg.outputContracts).map(x => String(x.id)), "Program output IDs", issues);
      if (context.allowSupplementaryOutputs) {
        issues.push(...supplementaryPreparationIssues(get("programming_plan"), c, claimIds));
        const auxiliaryIds = rows(c.supplementaryOutputs).map(item => String(item.outputId));
        for (const output of rows(pkg.outputContracts)) subset(strings(output.claimIds), claimIds, "Program output frozen claim IDs", issues);
        for (const algorithm of rows(get("programming_plan").algorithms)) {
          const calculation = rows(get("calculation_need_check").calculations).find(item => item.id === algorithm.calculationId);
          const decisiveClaims = rows(pkg.outputContracts).filter(output => strings(algorithm.outputs).includes(String(output.id)) && !auxiliaryIds.includes(String(output.id)))
            .flatMap(output => strings(output.claimIds));
          if (strings(calculation?.claimIds).some(id => !decisiveClaims.includes(id)))
            issues.push(`Calculation ${algorithm.calculationId} needs decisive non-supplementary output coverage for every declared claim; an illustration alone is not evidence.`);
        }
      }
      break;
    }
    case "program_execution": {
      const pkgArtifact = getArtifact("program_data_preparation");
      const pkg = rec(pkgArtifact?.content.programPackage);
      coverage(c.outputAssessments, "outputId", rows(pkg.outputContracts).map(x => String(x.id)), "Execution output coverage");
      if (c.status === "not_executed") {
        if (c.receiptArtifactId || rows(c.outputAssessments).some(x => x.status === "present")) issues.push("Not-executed must not claim a receipt or present computed outputs.");
        break;
      }
      const receiptArtifact = byId.get(String(c.receiptArtifactId)); const receipt = payload(receiptArtifact);
      issues.push(...executionRuntimeBindingIssues(artifacts, receipt, context.readArtifactIds));
      if (receiptArtifact?.kind !== "external_evidence" || receiptArtifact.content.admission !== "engine_observed" || !context.verifiedExternalEvidenceIds?.includes(String(c.receiptArtifactId))
        || receipt.schemaVersion !== "v4-execution-receipt-v1" || receipt.provenance !== "engine_observed_host_execution" || receipt.isolation !== "host_execution_not_sandboxed") issues.push("Execution requires independently engine-verified receipt admission; operator-reported or API-authored success is insufficient.");
      if (receipt.packageArtifactId !== pkgArtifact?.id || receipt.packageArtifactSha256 !== pkgArtifact?.sha256) issues.push("Execution receipt does not bind the exact accepted program package.");
      const { receiptSha256, ...receiptBody } = receipt;
      if (receiptSha256 !== executionHash(executionCanonical(receiptBody))) issues.push("Execution receipt payload hash is inconsistent.");
      for (const file of [rec(receipt.stdout), rec(receipt.stderr), ...rows(receipt.outputs)]) {
        if (typeof file.contentBase64 !== "string") { issues.push("Execution receipt must supply complete output/stdout/stderr bytes, not only file hashes."); continue; }
        const bytes = Buffer.from(file.contentBase64, "base64");
        if (bytes.toString("base64") !== file.contentBase64 || bytes.length !== file.bytes || executionHash(bytes) !== file.sha256) issues.push("Execution file payload differs from its declared complete byte hash/length.");
        if (file.text !== undefined && (typeof file.text !== "string" || !Buffer.from(file.text, "utf8").equals(bytes))) issues.push("Execution text rendering does not preserve actual output bytes.");
      }
      if (c.status === "completed" && (receipt.status !== "completed" || receipt.exitCode !== 0 || receipt.processStarted !== true || receipt.processExitConfirmed !== true || strings(receipt.missingOutputIds).length || rows(c.outputAssessments).some(x => x.status !== "present"))) issues.push("Completed execution requires actual successful confirmed process receipt and all declared output files.");
      for (const item of rows(c.outputAssessments)) if (item.status === "present" && !rows(receipt.outputs).some(x => x.outputId === item.outputId)) issues.push(`Output ${item.outputId} is not present in the verified receipt.`);
      break;
    }
    case "computation_review": {
      issues.push(...programAmendmentReviewIssues(artifacts, c));
      if (context.allowEvidenceIntegrity) issues.push(...computationEvidenceUseIssues(c, context));
      const outputIds = rows(rec(get("program_data_preparation").programPackage).outputContracts).map(x => String(x.id));
      coverage(c.outputAssessments, "outputId", outputIds, "Computation review output coverage");
      const supplementary = context.allowSupplementaryOutputs ? rows(get("program_data_preparation").supplementaryOutputs) : [];
      if (supplementary.length) {
        const plan = researchArtifact(artifacts, "programming_plan");
        if (!plan || !read.has(plan.id)) issues.push("Complete required input programming_plan was not actually supplied for the predeclared supplementary illustration review.");
        if (plan && !strings(c.reviewedArtifactIds).includes(plan.id)) issues.push("Review must explicitly account for its complete decisive programming_plan input before using a supplementary illustration declaration.");
        issues.push(...supplementaryPreparationIssues(get("programming_plan"), get("program_data_preparation"), claimIds));
      }
      if (c.status === "passed" && (get("program_execution").status !== "completed" || rows(c.outputAssessments).some(x => x.status !== "validated"
        && !(context.allowSupplementaryOutputs && x.status === "supplementary_not_visually_reviewed" && supplementary.some(item => item.outputId === x.outputId))
        && !(context.allowEvidenceIntegrity && x.evidenceUse === "excluded_from_claims"))))
        issues.push(context.allowSupplementaryOutputs
          ? "Passed computation review requires completed execution and validated decisive outputs; only predeclared supplementary illustrations may retain explicit visual non-review."
          : "Passed computation review requires completed execution and validated outputs, not only exit zero.");
      const receiptId = String(get("program_execution").receiptArtifactId ?? "");
      if (!read.has(receiptId) || !context.verifiedExternalEvidenceIds?.includes(receiptId)) issues.push("Computation reviewer must receive the complete verified engine receipt, not only an author summary.");
      const receipt = payload(byId.get(receiptId));
      issues.push(...executionRuntimeBindingIssues(artifacts, receipt, context.readArtifactIds));
      if (context.allowSupplementaryOutputs) for (const assessment of rows(c.outputAssessments)) {
        const declaration = supplementary.find(item => item.outputId === assessment.outputId);
        if (assessment.status !== "supplementary_not_visually_reviewed") {
          if (declaration && assessment.status === "validated") issues.push(`Supplementary output ${assessment.outputId} cannot be promoted to visually validated by its numerical sources; disclose its separate visual non-review.`);
          if (assessment.supplementaryDisclosure !== undefined) issues.push(`Output ${assessment.outputId} cannot attach a supplementary disclosure to a decisive/ordinary assessment.`);
          continue;
        }
        if (!declaration) { issues.push(`Output ${assessment.outputId} has no predeclared supplementary illustration permission.`); continue; }
        const disclosure = rec(assessment.supplementaryDisclosure);
        if (disclosure.visualInspection !== "not_performed" || typeof disclosure.limitation !== "string" || !disclosure.limitation.trim())
          issues.push(`Supplementary output ${assessment.outputId} must explicitly disclose the unperformed visual inspection and its limitation.`);
        if (!strings(assessment.evidenceIds).includes(receiptId) || !strings(assessment.evidenceIds).includes(getArtifact("program_data_preparation")?.id ?? ""))
          issues.push(`Supplementary output ${assessment.outputId} must cite the exact verified receipt and complete generator/data-binding package.`);
        if (strings(declaration.sourceOutputIds).some(id => !rows(c.outputAssessments).some(item => item.outputId === id && item.status === "validated")))
          issues.push(`Supplementary output ${assessment.outputId} requires every predeclared numerical source to be actually validated.`);
        const output = rows(receipt.outputs).find(item => item.outputId === assessment.outputId), contract = rows(rec(get("program_data_preparation").programPackage).outputContracts).find(item => item.id === assessment.outputId);
        const bytes = typeof output?.contentBase64 === "string" ? Buffer.from(output.contentBase64, "base64") : null;
        // Contract paths are work-relative; v1 receipts bind immutable archived
        // outputs. Validate the original path before mapping the exact namespace.
        let archivedPath: string | null = null;
        try { archivedPath = `outputs/${executionRelativePath(contract?.relativePath)}`; } catch { /* Invalid paths never acquire an archive alias. */ }
        if (!output || !contract || archivedPath === null || output.relativePath !== archivedPath || bytes === null || !bytes.length
          || bytes.toString("base64") !== output.contentBase64 || bytes.length !== output.bytes || executionHash(bytes) !== output.sha256)
          issues.push(`Supplementary output ${assessment.outputId} needs the actual complete hash-bound image bytes at its declared path; existence is not visual validation.`);
      }
      for (const assessment of rows(c.outputAssessments)) if (assessment.status === "validated") {
        const output = rows(receipt.outputs).find(x => x.outputId === assessment.outputId);
        const completeText = output && typeof output.text === "string" && typeof output.contentBase64 === "string" && Buffer.from(output.text, "utf8").equals(Buffer.from(output.contentBase64, "base64"));
        if (!completeText) issues.push(`Output ${assessment.outputId} has no complete byte-equivalent text in the review request; binary metadata is not numerical or visual validation.`);
      }
      break;
    }
    case "evidence_synthesis": {
      if (context.allowEvidenceIntegrity) issues.push(...synthesisEvidenceUseIssues(c, context));
      coverage(c.claimAssessments, "claimId", claimIds, "Evidence claim coverage");
      coverage(c.dependencyAssessments, "dependencyId", dependencyIds, "Evidence dependency coverage");
      coverage(c.obligationAssessments, "obligationId", obligationIds, "Evidence obligation coverage");
      for (const item of rows(c.dependencyAssessments)) {
        if (item.status !== currentScope.dependencyStatuses[String(item.dependencyId)]) issues.push(`Dependency assessment ${item.dependencyId} must match append-only support events, not silently upgrade scope.`);
        if (item.status === "supported" && !strings(item.evidenceIds).length) issues.push(`Dependency ${item.dependencyId} cannot be supported without evidence.`);
        if (item.status === "supported" && scope.dependencies.find(x => x.id === item.dependencyId)?.kind === "novelty" && !fullTextReadFor(strings(item.evidenceIds))) issues.push(`Novelty dependency ${item.dependencyId} needs an actually supplied full-text comparison, not no-live absence.`);
      }
      const supportedDeps = new Set(rows(c.dependencyAssessments).filter(x => x.status === "supported").map(x => String(x.dependencyId)));
      const fulfilled = new Set(rows(c.obligationAssessments).filter(x => x.status === "fulfilled").map(x => String(x.obligationId)));
      for (const item of rows(c.obligationAssessments)) if (item.status === "fulfilled" && !strings(item.evidenceIds).length) issues.push(`Fulfilled obligation ${item.obligationId} requires actual evidence.`);
      const closure = (id: string, seen = new Set<string>()): string[] => { if (seen.has(id)) return []; seen.add(id); return [id, ...(scope.dependencies.find(x => x.id === id)?.dependsOn ?? []).flatMap(parent => closure(parent, seen))]; };
      for (const item of rows(c.claimAssessments)) {
        const claim = scope.claims.find(x => x.id === item.claimId);
        if (item.status === "supported" && (!strings(item.evidenceIds).length || currentScope.claimStatuses[String(item.claimId)] !== "active" || claim?.dependencyIds.flatMap(id => closure(id)).some(id => !supportedDeps.has(id)) || claim?.evidenceRequirementIds.some(id => !fulfilled.has(id)))) issues.push(`Supported claim ${item.claimId} lacks complete retained dependency/obligation evidence.`);
        if (currentScope.claimStatuses[String(item.claimId)] !== "active" && item.status !== currentScope.claimStatuses[String(item.claimId)]) issues.push(`Claim ${item.claimId} assessment must preserve its withdrawn/blocked scope status.`);
      }
      if (get("calculation_need_check").status === "calculation_required") {
        const reviewArtifact = researchArtifact(artifacts, "computation_review");
        // Reporting a gap must remain possible without manufacturing a passed
        // review. Every positive computational assertion still needs that review,
        // including transitive interpretation claims and fulfilled obligations.
        const computedDependencies = new Set(scope.dependencies.filter(dep =>
          closure(dep.id).some(id => scope.dependencies.find(parent => parent.id === id)?.kind === "computation")
        ).map(dep => dep.id));
        const computedObligations = new Set(obligations.filter(item => item.type === "computation").map(item => String(item.id)));
        const certifiesComputation = c.contributionStatus === "supported"
          || rows(c.dependencyAssessments).some(item => item.status === "supported" && computedDependencies.has(String(item.dependencyId)))
          || rows(c.obligationAssessments).some(item => item.status === "fulfilled" && computedObligations.has(String(item.obligationId)))
          || rows(c.claimAssessments).some(item => {
            const claim = scope.claims.find(claim => claim.id === item.claimId);
            return item.status === "supported" && (claim?.dependencyIds.some(id => computedDependencies.has(id))
              || claim?.evidenceRequirementIds.some(id => computedObligations.has(id)));
          });
        if (certifiesComputation && (!reviewArtifact || !read.has(reviewArtifact.id) || reviewArtifact.content.status !== "passed"))
          issues.push("Computed evidence synthesis needs the actual complete passed computation review before certifying computational support or fulfilled computational obligations.");
      }
      if (c.contributionStatus === "supported") {
        const unsupportedRetained = currentScope.retainedClaimIds.filter(id => !rows(c.claimAssessments).some(x => x.claimId === id && x.status === "supported"));
        if (unsupportedRetained.length) issues.push(`Retained claims [${unsupportedRetained}] are not assessed supported but stay retained; withdraw or block them in scopeChanges (an optional claim may be withdrawn with its reason) or assess them supported, because Manuscript Draft and Final Report list exactly the retained claims and require every one of them supported.`);
      }
      if (c.contributionStatus === "supported" && (!currentScope.centralTargetViable || !currentScope.minimumContributionViable || currentScope.minimumContributionClaimIds.some(id => !rows(c.claimAssessments).some(x => x.claimId === id && x.status === "supported")) || currentScope.minimumContributionDependencyIds.some(id => !supportedDeps.has(id)))) issues.push("Supported contribution must retain every frozen minimum-contribution claim and dependency.");
      break;
    }
    case "manuscript_draft": {
      const assessments = rows(get("evidence_synthesis").claimAssessments);
      const supported = assessments.filter(x => x.status === "supported").map(x => String(x.claimId));
      const unsupportedRetained = currentScope.retainedClaimIds.filter(id => !supported.includes(id));
      if (unsupportedRetained.length) issues.push(`Retained claims [${unsupportedRetained}] are not supported by the accepted Evidence Synthesis and were not withdrawn or blocked there, so no manuscript can either list or omit them; this is repaired at Evidence Synthesis, not here.`);
      else {
        sameIds(strings(c.retainedClaimIds), currentScope.retainedClaimIds, "Manuscript retained claims", issues);
        subset(strings(c.retainedClaimIds), supported, "Manuscript supported claims", issues);
      }
      for (const section of rows(c.sections)) subset(strings(section.claimIds), supported, `Section ${section.id} claims`, issues);
      for (const figure of rows(c.figureTableReferences)) if (!suppliedPointer(payload(byId.get(String(figure.evidenceArtifactId))), String(figure.locator))) issues.push(`Figure/table ${figure.id} locator does not resolve in the supplied artifact.`);
      break;
    }
    case "manuscript_review": {
      coverage(c.claimAssessments, "claimId", claimIds, "Manuscript review claim coverage");
      if (c.status === "passed" && rows(c.findings).some(x => x.severity === "blocking" || x.severity === "major")) issues.push("Passed manuscript review cannot contain blocking or major findings.");
      break;
    }
    case "journal_fit_review": {
      coverage(c.dimensions, "dimension", ["correctness", "novelty", "evidence", "reproducibility", "positioning"], "Journal dimensions");
      if (c.candidateAssessment === "candidate" && (c.status !== "passed" || get("manuscript_review").status !== "passed" || rows(c.dimensions).some(x => x.status !== "sufficient"))) issues.push("Journal candidate cannot exceed manuscript-review readiness or average away an insufficient dimension.");
      break;
    }
    case "final_report": {
      sameIds(strings(c.retainedClaimIds), currentScope.retainedClaimIds, "Final retained claims", issues);
      if (c.outcome === "manuscript_candidate") {
        if (strings(c.unresolvedIssues).length || get("journal_fit_review").candidateAssessment !== "candidate" || get("journal_fit_review").status !== "passed" || get("manuscript_review").status !== "passed" || get("evidence_synthesis").contributionStatus !== "supported") issues.push("A final candidate requires complete unblocked manuscript/journal/evidence gates.");
        const supported = rows(get("evidence_synthesis").claimAssessments).filter(x => x.status === "supported").map(x => String(x.claimId));
        if (!currentScope.centralTargetViable || !currentScope.minimumContributionViable || !currentScope.retainedDependenciesSupported || currentScope.retainedClaimIds.some(id => !supported.includes(id))) issues.push("A final candidate cannot contain unsupported retained claims/dependencies or lose the frozen central/minimum contribution.");
      }
      break;
    }
  }
  if (["derivation_review", "computation_review", "manuscript_review", "journal_fit_review"].includes(stageId)) {
    if (c.reviewMode === "independent_reviewer" && !context.independentReviewerIds?.includes(String(c.reviewerIdentity))) issues.push("Independent-reviewer identity requires operator-verified provenance; a fresh context alone is not a different reviewer.");
    if (c.status === "passed" && (strings(c.blockingIssues).length || rows(c.checks).some(x => (x.status === "failed" || x.status === "unresolved")
      && !(stageId === "computation_review" && context.allowEvidenceIntegrity && isolatedQuarantinedCheck(x, c, context)))))
      scientificValidationIssue(context, issues, "review_pass_adverse_checks", "/status", [], "A passed review cannot retain failed or unresolved checks or blocking issues: use not_applicable only for checks outside this review's scope, otherwise report failed or inconclusive."
        + (stageId === "computation_review" && context.allowEvidenceIntegrity
          ? " Only exact evidence-bound excluded diagnostic checks may remain adverse without blocking retained computation; global/decisive/unbound checks are never exempt." : ""));
    const exactKinds = schema.requiredInputKinds;
    for (const kind of exactKinds) { const id = getArtifact(kind)?.id; if (id && !strings(c.reviewedArtifactIds).includes(id)) issues.push(`Review must explicitly account for its complete decisive ${kind} input.`); }
  }
  return [...new Set(issues)];
}

/** Mechanical guidance for an exact identity-bound unaccepted DE baseline.
 * Uses the same rule emitters as acceptance validation, never inferred prose. */
export function scientificSourceStepGuidance(content: Record<string, unknown>, context: ResearchValidationContext) {
  const findings: V4ValidationFinding[] = [];
  const checked = { ...context, reportValidationFinding: (finding: V4ValidationFinding) => findings.push(finding) };
  if (hasSparseSourceAssessment(checked)) selectedSourceDerivationIssues(content, checked);
  else typedSourceUseIssues(content, checked);
  return { policyId: SCIENTIFIC_CORRECTION_POLICY.version,
    findings: [...new Map(findings.map(finding => [JSON.stringify(finding), finding])).values()],
    rule: "These are rule-emitted conflicts in the exact unaccepted baseline, not scientific verdicts or suggested answers. Resolve the source/step classification scientifically, or retain unresolved work. A reference_only declaration needs the actual frozen source/step pair and cannot contradict downstreamUses. Conditional algebra needs explicit actual unresolved source premises and unresolved overall coverage; a derived/covered declaration cannot be retained with unresolved logical prerequisites. The program does not choose a classification, assumption, argument or support status. Empty findings do not mean the complete answer passed its other validators." };
}

/** Structural safeguards only. The API owns the actual route/correctness judgment. */
function deferredNoveltySkipIssues(c: Record<string, unknown>, context: ResearchValidationContext): string[] {
  const issues: string[] = [], artifacts = context.artifacts, reads = new Set(context.readArtifactIds);
  const canonical = (value: unknown): string => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
    : value && typeof value === "object" ? "{" + Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, child]) => JSON.stringify(key) + ":" + canonical(child)).join(",") + "}" : JSON.stringify(value) ?? "null";
  const get = (kind: string) => researchArtifact(artifacts, kind);
  const contract = get("research_contract_bundle"), proof = get("derivation_execution"), review = get("derivation_review");
  const plan = get("derivation_plan"), dataNeed = get("data_need_check"), intake = get("data_intake_validation");
  for (const artifact of [contract, proof, review, plan, dataNeed, intake]) {
    if (!artifact || !reads.has(artifact.id) || artifact.sha256 !== executionHash(canonical(artifact.content)))
      issues.push("Deferred novelty requires the exact complete current contract, proof, passed review, plan, Data-Need and Intake authorities.");
  }
  if (!contract || !proof || !review || !plan || !dataNeed || !intake) return [...new Set(issues)];
  const scope = projectResearchScope(artifacts), obligations = rows(rec(contract.content.claimEvidenceContract).obligations);
  const residual = strings(c.unresolvedObligations), pending = new Set(scope.unresolvedRetainedDependencyIds);
  const pendingNovelty = scope.dependencies.filter(d => d.kind === "novelty" && pending.has(d.id));
  const minimumHasPendingNovelty = scope.minimumContributionDependencyIds.some(id =>
    [id, ...researchDependencyAncestors(scope.dependencies, id)].some(parent => pendingNovelty.some(d => d.id === parent)));
  const affectedClaims = scope.claims.filter(claim => scope.retainedClaimIds.includes(claim.id)
    && (claim.dependencyIds.some(id => [id, ...researchDependencyAncestors(scope.dependencies, id)].some(parent => pendingNovelty.some(d => d.id === parent)))
      || minimumHasPendingNovelty && scope.minimumContributionClaimIds.includes(claim.id)));
  // There is no earlier per-obligation fulfillment artifact. Conservatively retain
  // every frozen novelty obligation attached to an affected retained claim.
  const requiredResidual = obligations.filter(o => o.type === "novelty"
    && strings(o.claimIds).some(id => affectedClaims.some(claim => claim.id === id))).map(o => String(o.id));
  if (!residual.length || !pendingNovelty.length || !requiredResidual.length
    || residual.length !== new Set(residual).size
    || residual.length !== requiredResidual.length || residual.some(id => !requiredResidual.includes(id)))
    issues.push("Deferred novelty must preserve every exact unresolved novelty obligation for the affected retained claims; no omitted, invented or non-novelty obligation.");
  if (scope.issues.length || !scope.centralTargetViable || !scope.minimumContributionViable
    || scope.unresolvedRetainedDependencyIds.some(id => !["novelty", "minimum_contribution"].includes(scope.dependencies.find(d => d.id === id)?.kind ?? "")))
    issues.push("Deferred novelty cannot conceal invalid scope or an unsupported retained non-novelty/minimum-contribution prerequisite.");
  if (rows(c.scopeChanges).length) issues.push("Deferred novelty only skips programming; it cannot mutate or promote the frozen scope.");
  if (obligations.some(o => o.type === "computation") || scope.dependencies.some(d => d.kind === "computation")
    || rows(dataNeed.content.inputs).some(input => input.availability === "future_computed")
    || rows(dataNeed.content.obligationCoverage).some(item => item.disposition === "future_computation"))
    issues.push("Deferred novelty cannot bypass computational commitments, including novelty-labelled numerical comparisons.");
  const validations = rows(intake.content.validations);
  if (intake.content.status !== "usable" || rows(dataNeed.content.inputs).some(input => !validations.some(v => v.dataNeedId === input.id && v.status === "usable")))
    issues.push("Deferred novelty cannot bypass unavailable or unvalidated contracted data.");
  const proofIds = strings(c.nonNumericalEvidenceIds);
  if (!proofIds.includes(proof.id) || !proofIds.includes(review.id))
    issues.push("Deferred novelty must cite the exact current complete proof and passed review in nonNumericalEvidenceIds.");
  const version = get("derivation_accepted_version");
  const reviewedProofId = version ? String(version.content.candidateId) : proof.id;
  if (version && (!reads.has(version.id) || !reads.has(reviewedProofId)))
    issues.push("Deferred novelty requires complete current reviewed-version binding and candidate, not only an original proof.");
  const reviewedIds = strings(review.content.reviewedArtifactIds);
  if (![contract.id, plan.id, reviewedProofId, intake.id].every(id => reviewedIds.includes(id))
    || review.content.status !== "passed" || strings(review.content.blockingIssues).length
    || !["fresh_context_same_model", "independent_reviewer"].includes(String(review.content.reviewMode))
    || typeof review.content.reviewerIdentity !== "string" || !review.content.reviewerIdentity.trim()
    || !rows(review.content.checks).length || rows(review.content.checks).some(check => !["passed", "not_applicable"].includes(String(check.status))))
    issues.push("Deferred novelty requires the accepted passed independent review of these exact complete proof/prerequisite identities.");
  const planned = rows(plan.content.steps), stepIds = planned.map(step => String(step.id));
  const assessed = rows(review.content.planStepAssessments), executed = rows(proof.content.stepResults);
  const manifest = rows(rec(proof.content.analysis).coverageManifest);
  const pendingNoveltyIds = new Set(pendingNovelty.map(d => d.id));
  const deferredStep = (entry: Record<string, unknown>, coverage: Record<string, unknown> | undefined): boolean => {
    const step = planned.find(item => item.id === entry.planStepId);
    const assessment = assessed.find(item => item.planStepId === entry.planStepId);
    const explicitlyDeferred = strings(step?.assumptionIds).some(id => pending.has(id)
      && (pendingNoveltyIds.has(id) || scope.dependencies.find(d => d.id === id)?.kind === "minimum_contribution"
        && researchDependencyAncestors(scope.dependencies, id).some(parent => pendingNoveltyIds.has(parent))));
    return explicitlyDeferred && entry.status === "unresolved" && coverage?.status === "unresolved"
      && assessment?.algebra === "correct" && assessment.targetConsequence === "supports";
  };
  const covers = (items: Record<string, unknown>[]) => items.length === stepIds.length
    && new Set(items.map(item => item.planStepId)).size === stepIds.length
    && stepIds.every(id => items.some(item => item.planStepId === id));
  if (!stepIds.length || rec(proof.content.analysis).serializationStatus !== "complete"
    || strings(rec(proof.content.analysis).continuationItems).length
    || !covers(executed) || !covers(manifest) || executed.some(step => {
      const coverage = manifest.find(item => item.planStepId === step.planStepId);
      return !(["derived", "source_adopted"].includes(String(step.status)) && coverage?.status === "covered")
        && !deferredStep(step, coverage);
    })
    || !covers(assessed) || assessed.some(step => step.algebra !== "correct" || step.targetConsequence !== "supports"))
    issues.push("Deferred novelty cannot substitute incomplete, conditional or unresolved analytic work for the complete passed proof.");
  for (const id of residual) if (typeof c.rationale !== "string" || !c.rationale.includes(id))
    issues.push("Explain the actual frozen noncomputational completion route for " + id + " in rationale; an obligation type alone is not a scientific justification.");
  return [...new Set(issues)];
}

/** Envelope/content consistency; preserves nonpass artifacts for authored closure without fake advancement. */
export function validateResearchStageDisposition(result: V4StageResult, context: ResearchValidationContext): string[] {
  const artifact = result.artifacts.find(x => x.kind === researchStageSchema(result.stageId).artifactKind);
  if (!artifact) return []; // Diagnostic retry/closure is validated by the core envelope, not fabricated here.
  const c = artifact.content; const issues: string[] = [];
  if (context.allowDeferredNoncomputationalNovelty && result.stageId === "calculation_need_check"
    && c.status === "no_calculation_required" && strings(c.unresolvedObligations).length) {
    if (result.decision.remainingContribution === "supported")
      issues.push("Deferred novelty cannot certify a supported contribution.");
    for (const id of strings(c.unresolvedObligations)) if (!result.decision.unresolvedIssues.some(issue => issue.includes(id)))
      issues.push("Preserve deferred novelty obligation " + id + " explicitly in decision.unresolvedIssues.");
  }
  const forward = ["advance", "no_calculation_required", "finish_manuscript_candidate"].includes(result.disposition);
  if (forward) {
    if (["blocked", "failed", "inconclusive", "not_executed"].includes(String(c.status))) issues.push("Nonpass scientific status cannot be silently advanced; use current-stage retry or authored scientific closure.");
    if (["evidence_synthesis"].includes(result.stageId) && c.contributionStatus !== "supported") issues.push("Insufficient contribution cannot advance to a manuscript candidate.");
    if (result.stageId === "journal_fit_review" && c.candidateAssessment !== "candidate") issues.push("Non-candidate journal assessment cannot advance as a candidate path.");
    // The declaration makes the plan a valid record, never an execution permit. Unconditional on policy by design: a
    // declared barred import must not advance under any configuration, while every close_* stays open so the truthful
    // plan is preserved instead of vanishing with artifacts:[].
    if (result.stageId === "programming_plan" && rows(c.algorithms).some(algorithm =>
      rows(algorithm.sourceBindings).some(binding => String(binding.authority) === REFUSED_UNBINDABLE_LINEAGE)))
      issues.push("An algorithm declaring a refused_unbindable_lineage source imports an authority this stage is barred from binding, so this plan cannot advance into execution. Keep the declaration and register an explicit adverse scientific decision; deleting it to advance asserts that the algorithm imports no scientific source.");
    if (result.stageId === "calculation_need_check" && (c.status === "no_calculation_required") !== (result.disposition === "no_calculation_required")) issues.push("Calculation content and registered no-calculation disposition must match exactly.");
    const scope = projectResearchScope([...context.artifacts, { id: `${result.stageId}:${artifact.kind}`, stageId: result.stageId, kind: artifact.kind, content: c, sha256: "pending", author: "externally_supplied" }]);
    if (scope.contractArtifactId && (!scope.centralTargetViable || !scope.minimumContributionViable)) issues.push("Loss of the frozen central target or minimum contribution requires explicit scientific closure, not silent downgrade.");
  }
  if (result.stageId === "final_report") {
    const expected: Record<string, string> = { manuscript_candidate: "finish_manuscript_candidate", evidence_insufficient: "close_evidence_insufficient", invalid_premise: "close_invalid_premise" };
    if (expected[String(c.outcome)] !== result.disposition) issues.push("Final report scientific outcome must match the terminal disposition.");
  }
  return issues;
}
