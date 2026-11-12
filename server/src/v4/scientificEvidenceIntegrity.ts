import { executionCanonical, executionHash } from "./programPackage.js";
import { isFullTextResourceArtifact } from "./fullTextResources.js";
import { FULL_TEXT_READING_KIND, validatedReadingNotes, usableFullTextReadingNotes } from "./fullTextReading.js";
import { hasSourceAssessmentPolicy } from "./sourceAssessmentPolicy.js";
import { typedSourceUseEnabled, typedSourceUseIssues, referenceOnlySourceUse, declaredConditionalSource } from "./derivationSourceUse.js";
import { scientificValidationIssue, type ScientificValidationReporter } from "./scientificValidationDiagnostics.js";
import { projectResearchScope, researchArtifact, researchDependencyAncestors, researchRecord as rec, researchRows as rows,
  researchStrings as strings, type ResearchScopeProjection } from "./scientificScope.js";
import type { V4Artifact, V4ProviderRequest } from "./types.js";

export interface EvidenceIntegrityContext extends ScientificValidationReporter {
  artifacts: readonly V4Artifact[];
  readArtifactIds: readonly string[];
  /** Trusted request binding, never copied from an API artifact. */
  sourceAssessmentPolicy?: V4ProviderRequest["sourceAssessmentPolicy"];
  allowTypedSourceUses?: boolean;
  typedSourceUseArtifactIds?: readonly string[];
  /** Exact engine-bound final-amendment review scope; never an API-supplied authority. */
  pendingProgramAmendment?: { preparation: V4Artifact; execution: V4Artifact };
}
function scopeAt(context: EvidenceIntegrityContext, content: Record<string, unknown>): ResearchScopeProjection {
  return projectResearchScope([...context.artifacts, { id: "evidence-integrity:pending", kind: "pending", stageId: "pending",
    content: { scopeChanges: content.scopeChanges ?? [] }, sha256: "pending", author: "externally_supplied" }]);
}
const getArtifact = (context: EvidenceIntegrityContext, kind: string) => kind === "program_data_preparation" && context.pendingProgramAmendment
  ? context.pendingProgramAmendment.preparation : kind === "program_execution" && context.pendingProgramAmendment
    ? context.pendingProgramAmendment.execution : researchArtifact(context.artifacts, kind);
const get = (context: EvidenceIntegrityContext, kind: string) => getArtifact(context, kind)?.content ?? {};
export function calculationExecutionRole(calculation: Record<string, unknown>): string { return String(calculation.executionRole ?? "required"); }
// Research artifacts use controller.ts's locale-key canonicalization; execution
// package JSON has a different wire hash. In particular reviewMode sorts after
// reviewedArtifactIds here. Never re-hash a scientific review as a code package.
const artifactCanonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(artifactCanonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${artifactCanonical(child)}`).join(",")}}`
    : JSON.stringify(value) ?? "null";
const artifactHash = (value: unknown) => executionHash(artifactCanonical(value));

export function hasSparseSourceAssessment(context: EvidenceIntegrityContext): boolean {
  const ledger = get(context, "source_formula_ledger");
  return hasSourceAssessmentPolicy(context) && ledger.schemaVersion === "v4-source-assessment-v1" && ledger.status === "recorded";
}

/** Existing execution fields carry the author's selected-use assessment. This
 * verifies its explicit boundaries only; it does not assess source science or
 * edit the frozen catalog's original assessed/unassessed state. */
export function selectedSourceDerivationIssues(content: Record<string, unknown>, context: EvidenceIntegrityContext): string[] {
  if (!hasSparseSourceAssessment(context)) return [];
  const issues: string[] = [], steps = rows(get(context, "derivation_plan").steps);
  const results = rows(content.stepResults), analysis = rec(content.analysis);
  const typed = typedSourceUseEnabled(content, context);
  if (typed) issues.push(...typedSourceUseIssues(content, context));
  for (const [sourceIndex, assessment] of rows(analysis.sourceDependencyClosure).entries()) {
    const entryId = String(assessment.sourceEntryId), role = String(assessment.dependencyRole), uses = strings(assessment.downstreamUses);
    const planned = steps.filter(step => strings(step.sourceEntryIds).includes(entryId)
      && !(typed && referenceOnlySourceUse(content, entryId, String(step.id)))).map(step => String(step.id));
    // A source whose every planned pair is explicitly reference-only has no logical downstream use to declare.
    const referenceOnlyEverywhere = typed && !planned.length && steps.some(step => strings(step.sourceEntryIds).includes(entryId));
    if (["load_bearing", "supporting"].includes(role)
      && ((!uses.length && !referenceOnlyEverywhere) || typeof assessment.sourceLocator !== "string" || !assessment.sourceLocator.trim()
        || typeof assessment.reason !== "string" || !assessment.reason.trim()))
      issues.push(`Selected source ${entryId} needs its actual locator, authored assessment reason, and downstream step uses; catalog presence is not an assessment.`);
    if (role === "unresolved") for (const stepId of new Set([...planned, ...uses])) {
      const step = results.find(row => row.planStepId === stepId);
      const manifest = rows(analysis.coverageManifest).find(row => row.planStepId === stepId);
      if (step && !["unresolved", "invalid_premise"].includes(String(step.status))
        && !(typed && declaredConditionalSource(content, entryId, stepId)))
        scientificValidationIssue(context, issues, "selected_source_step_unresolved", `/stepResults/${results.indexOf(step)}/status`, [entryId, stepId],
          `Selected source ${entryId} remains unresolved for step ${stepId}; that dependent step cannot be derived, source_adopted or conditional solely from catalog availability.`);
      if (manifest?.status === "covered")
        scientificValidationIssue(context, issues, "selected_source_coverage_complete", `/analysis/coverageManifest/${rows(analysis.coverageManifest).indexOf(manifest)}/status`, [entryId, stepId],
          `Selected source ${entryId} remains unresolved for step ${stepId}; its coverage manifest cannot be covered.`);
    }
    if (role === "not_applicable" && uses.length)
      scientificValidationIssue(context, issues, "selected_source_not_applicable_use", `/analysis/sourceDependencyClosure/${sourceIndex}/dependencyRole`, [entryId, ...uses],
        `Selected source ${entryId} cannot be not_applicable while declaring actual downstream step uses.`);
  }
  return issues;
}

function sparseReviewedDerivation(context: EvidenceIntegrityContext) {
  const source = researchArtifact(context.artifacts, "source_formula_ledger");
  const plan = researchArtifact(context.artifacts, "derivation_plan"), execution = researchArtifact(context.artifacts, "derivation_execution");
  const review = researchArtifact(context.artifacts, "derivation_review");
  // researchArtifact validates the existing revised-proof binding. The final
  // reviewer read the candidate, not its later engine-created proof projection.
  const acceptedVersion = execution?.kind === "reviewed_derivation" ? researchArtifact(context.artifacts, "derivation_accepted_version") : undefined;
  const candidate = acceptedVersion ? context.artifacts.find(artifact => artifact.id === acceptedVersion.content.candidateId) : undefined;
  const required = [source, plan, execution, review];
  const trusted = required.every(artifact => artifact && context.readArtifactIds.includes(artifact.id)
    && artifact.id === `${artifact.stageId}:${artifact.kind}` && ["externally_supplied", "simulated_api"].includes(artifact.author)
    && /^[a-f0-9]{64}$/.test(artifact.sha256) && artifactHash(artifact.content) === artifact.sha256);
  const candidateValid = !acceptedVersion || !!candidate && context.readArtifactIds.includes(candidate.id)
    && ["externally_supplied", "simulated_api"].includes(candidate.author)
    && candidate.sha256 === artifactHash(candidate.content)
    && context.readArtifactIds.includes(acceptedVersion.id)
    && acceptedVersion.sha256 === artifactHash(acceptedVersion.content);
  const reviewed = review && [source, plan, candidate ?? execution].every(artifact => artifact && strings(review.content.reviewedArtifactIds).includes(artifact.id));
  return { source, plan, execution, review, valid: trusted && candidateValid && !!reviewed && review?.content.status === "passed"
    && ["fresh_context_same_model", "independent_reviewer"].includes(String(review?.content.reviewMode)) };
}

/** The one authored value that turns the lineage-wide refusal below from a thrown defect into a recorded one.
 * Honoured only where this module's own predicate produced that refusal, so it can never assert a bar that did
 * not happen, and it makes no science acceptable: a plan carrying one may neither advance nor be prepared. */
export const REFUSED_UNBINDABLE_LINEAGE = "refused_unbindable_lineage";

/** sparseReviewedDerivation(...).valid and selectedSourceDerivationIssues(execution, ...)
 * are properties of the shared derivation lineage: neither reads the binding, the entry,
 * the locator or the calculation. Reported per binding, one lineage-wide condition looks
 * like N independently correctable defects and escapes the exact-string deduplication
 * that would otherwise state it once. */
const UNBINDABLE_DERIVATION_LINEAGE = "No sourceBindings entry to this Source Ledger or to the current derivation can be authored in this stage: that derivation's lineage is not a complete immutable derivation carrying a passed fresh-context review (review status/mode, reviewed inputs, artifact hashes), or the derivation's own selected-source assessment is not internally consistent. This one condition refuses every such binding alike; no per-binding locator, entry or hash edit can satisfy it. Emptying sourceBindings is not the remedy and is not what this refusal asks for: an empty array asserts that the algorithm imports no scientific source, which is false of any algorithm that evaluates a recorded formula or constant. Bindings to authorities outside this lineage stay authorable. Do not empty the array and do not drop the artifact: keep each imported row with its exact artifactId, sha256 and resolving locator and set its authority to refused_unbindable_lineage. This engine verifies the refusal itself, so that value is rejected on any row it would otherwise accept. Such a plan is accepted and preserved as a complete truthful record; it cannot advance and no program may be prepared from it, so register it with an explicit adverse scientific decision.";

/** Exact catalog locators may become scientifically usable through the existing
 * authored derivation plus fresh review. A Source annotation, hash, or pointer
 * alone cannot supply that path, and conditional tests remain conditional. */
function sparseCatalogBindingIssues(source: V4Artifact, locator: unknown, context: EvidenceIntegrityContext, calculationId: unknown): string[] {
  if (!hasSparseSourceAssessment(context) || source.kind !== "source_formula_ledger") return [];
  const match = typeof locator === "string" ? /^\/(equations|inlineMathEntries|statementsAndConstraints)\/(0|[1-9]\d*)(?:\/|$)/u.exec(locator) : null;
  const entry = match ? rows(source.content[match[1]])[Number(match[2])] : undefined;
  if (!entry || typeof entry.id !== "string")
    return [`Algorithm ${calculationId} sparse Source binding locator ${String(locator)} needs an exact canonical equation/inline/source-statement entry locator; a catalog container, raw authoring note or whole Ledger is not assessed scientific input.`];
  const { plan, execution, review, valid } = sparseReviewedDerivation(context);
  const assessed = rows(rec(execution?.content.analysis).sourceDependencyClosure).filter(row => row.sourceEntryId === entry.id);
  const assessment = assessed.length === 1 ? assessed[0] : undefined;
  const uses = strings(assessment?.downstreamUses), steps = rows(plan?.content.steps);
  const validUses = uses.length > 0 && new Set(uses).size === uses.length && uses.every(stepId =>
    steps.some(step => step.id === stepId)
    && rows(execution?.content.stepResults).some(row => row.planStepId === stepId && ["derived", "source_adopted", "conditional"].includes(String(row.status)))
    && rows(review?.content.planStepAssessments).some(row => row.planStepId === stepId && row.algebra === "correct" && row.targetConsequence === "supports"));
  if (!valid) return [UNBINDABLE_DERIVATION_LINEAGE];
  if (!assessment || !["load_bearing", "supporting"].includes(String(assessment.dependencyRole))
    || typeof assessment.reason !== "string" || !assessment.reason.trim()
    || typeof assessment.sourceLocator !== "string" || !assessment.sourceLocator.trim() || !validUses)
    return [`Algorithm ${calculationId} source ${entry.id} lacks an actual selected-use derivation in the complete current inputs; catalog presence or Source assessmentStatus cannot authorize execution.`];
  if (selectedSourceDerivationIssues(execution?.content ?? {}, context).length) return [UNBINDABLE_DERIVATION_LINEAGE];
  return [];
}

/** A source cannot acquire scientific support by first being copied into an
 * unresolved derivation and then cited as that output. Exact step selectors
 * retain their own dependency scope; unscoped formula/prose selectors cover the
 * complete derivation because the existing schema gives no equation-step map. */
function sparseDerivationBindingIssues(source: V4Artifact, locator: unknown, context: EvidenceIntegrityContext, calculationId: unknown): string[] {
  if (!hasSparseSourceAssessment(context) || !["derivation_execution", "reviewed_derivation"].includes(source.kind)) return [];
  const path = sparseReviewedDerivation(context), { plan, execution, review } = path;
  if (!path.valid) return [UNBINDABLE_DERIVATION_LINEAGE];
  if (source.id !== execution?.id)
    return [`Algorithm ${calculationId} derivation binding ${source.id} is not the current accepted derivation ${String(execution?.id)}; a superseded derivation is not executable evidence.`];
  const analysis = rec(execution.content.analysis), closure = rows(analysis.sourceDependencyClosure);
  const exactStep = typeof locator === "string" ? /^\/(stepResults|analysis\/coverageManifest)\/(0|[1-9]\d*)(?:\/|$)/u.exec(locator) : null;
  const selectedStep = exactStep ? rows(exactStep[1] === "stepResults" ? execution.content.stepResults : analysis.coverageManifest)[Number(exactStep[2])]?.planStepId : undefined;
  const selectedClosure = typeof locator === "string" ? /^\/analysis\/sourceDependencyClosure\/(0|[1-9]\d*)(?:\/|$)/u.exec(locator) : null;
  const scopedAssessment = selectedClosure ? closure[Number(selectedClosure[1])] : undefined;
  const stepIds = selectedStep !== undefined ? [String(selectedStep)] : scopedAssessment ? strings(scopedAssessment.downstreamUses)
    : rows(execution.content.stepResults).map(row => String(row.planStepId));
  if (!stepIds.length || stepIds.some(id => !rows(plan?.content.steps).some(row => row.id === id)
    || !rows(execution.content.stepResults).some(row => row.planStepId === id && ["derived", "source_adopted", "conditional"].includes(String(row.status)))
    || !rows(review?.content.planStepAssessments).some(row => row.planStepId === id && row.algebra === "correct" && row.targetConsequence === "supports")))
    return [`Algorithm ${calculationId} derivation locator ${String(locator)} includes unresolved/invalid or unreviewed steps; importing their formulas cannot discharge their selected Source prerequisites.`];
  const typed = typedSourceUseEnabled(execution.content, context);
  const selected = new Set(stepIds), planned = rows(plan?.content.steps).filter(step => selected.has(String(step.id)))
    .flatMap(step => strings(step.sourceEntryIds).filter(id => !(typed && referenceOnlySourceUse(execution.content, id, String(step.id)))));
  // Exclude only trusted, explicitly assessed reference pairs. Actual uses are
  // always retained; an unscoped selector still covers every derived step.
  const sourceIds = [...new Set([...planned, ...closure.filter(row => strings(row.downstreamUses).some(id => selected.has(id)))
    .map(row => String(row.sourceEntryId))])].filter(id => !closure.some(row => row.sourceEntryId === id && row.dependencyRole === "not_applicable" && !strings(row.downstreamUses).length));
  const issues: string[] = [];
  for (const id of sourceIds) {
    const field = ["equations", "inlineMathEntries", "statementsAndConstraints"].find(key => rows(path.source?.content[key]).some(row => row.id === id));
    const index = field ? rows(path.source?.content[field]).findIndex(row => row.id === id) : -1;
    if (!field || !path.source || index < 0) issues.push(`Algorithm ${calculationId} derivation uses unknown selected Source entry ${id}.`);
    else issues.push(...sparseCatalogBindingIssues(path.source, `/${field}/${index}`, context, calculationId));
  }
  return issues;
}

/** Inspect mechanical current-state contradictions, never choose whether a scientific calculation is useful. */
export function calculationEvidenceIntegrityIssues(content: Record<string, unknown>, context: EvidenceIntegrityContext): string[] {
  const issues: string[] = [], scope = scopeAt(context, content), executable = content.status === "calculation_required";
  const validations = rows(get(context, "data_intake_validation").validations);
  if (content.status === "no_calculation_required") {
    const retained = scope.claims.filter(claim => scope.retainedClaimIds.includes(claim.id));
    const obligationIds = new Set(retained.flatMap(claim => claim.evidenceRequirementIds));
    const obligations = rows(rec(get(context, "research_contract_bundle").claimEvidenceContract).obligations);
    if (obligations.some(row => row.type === "computation" && strings(row.claimIds).some(id => scope.retainedClaimIds.includes(id)))
      || computationDependencies(scope, scope.retainedClaimIds).size)
      issues.push("No-calculation cannot erase a retained frozen computational obligation/dependency; unavailable computation is blocked, not unnecessary.");
    for (const input of rows(get(context, "data_need_check").inputs))
      if (strings(input.obligationIds).some(id => obligationIds.has(id)) && !validations.some(row => row.dataNeedId === input.id && row.status === "usable"))
        issues.push(`No-calculation cannot bypass retained input ${input.id} whose actual Intake record is missing, invalid or unresolved.`);
  }
  for (const calculation of rows(content.calculations)) {
    const role = calculationExecutionRole(calculation), claims = strings(calculation.claimIds);
    const retained = claims.filter(id => scope.retainedClaimIds.includes(id));
    if (role === "diagnostic_only" && retained.length)
      scientificValidationIssue(context, issues, "diagnostic_calculation_claims", `/calculations/${rows(content.calculations).indexOf(calculation)}/executionRole`, retained,
        `Diagnostic calculation ${calculation.id} cannot serve retained claims [${retained}]: either mark it required (a decisive test of those claims) or set its claimIds to []; do not change the frozen contract.`);
    if (executable && role === "required" && !retained.length)
      scientificValidationIssue(context, issues, "required_calculation_unclaimed", `/calculations/${rows(content.calculations).indexOf(calculation)}/claimIds`, claims,
        `Required calculation ${calculation.id} ${claims.length ? "serves only withdrawn/blocked claims" : "names no claim (claimIds is empty; only diagnostic_only calculations use [])"}. Remove this unexecuted branch in the current stage or explicitly declare a scientifically justified diagnostic_only calculation.`);
    if (executable) for (const id of strings(calculation.requiredDataNeedIds)) {
      const validation = validations.find(item => item.dataNeedId === id);
      if (validation?.status !== "usable")
        issues.push(`Executable calculation ${calculation.id} requires data ${id} with current Intake status ${validation?.status ?? "missing"}; diagnostic_only cannot invent missing inputs. Preserve the blocked work/obligation, not no_calculation_required.`);
    }
  }
  return issues;
}

function resolves(content: unknown, locator: unknown): boolean {
  if (typeof locator !== "string" || !locator.startsWith("/")) return false;
  let current = content;
  for (const encoded of locator.slice(1).split("/")) {
    if (/~(?![01])/u.test(encoded)) return false;
    const key = encoded.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!current || typeof current !== "object" || !Object.hasOwn(current, key)) return false;
    current = (current as Record<string, unknown>)[key];
  }
  return current !== undefined && current !== null;
}
/** Same printing contract as scientificValidation.ts's idList (quoted, deduplicated, capped at 12 with a
 * remainder count). Restated here rather than imported because scientificValidation.ts:11 imports this
 * module, so importing back would create a cycle; a shared leaf module is the eventual single source. */
const needList = (ids: string[]): string => {
  const shown = [...new Set(ids)];
  return `[${shown.slice(0, 12).map(id => JSON.stringify(id)).join(",")}${shown.length > 12 ? `,+${shown.length - 12} more` : ""}]`;
};
/** Intake adjudicates DATA NEEDS, never artifacts. validations[].status is one contracted need's verdict:
 * "Intake input coverage" and "Data contract input coverage" run sameIds over the same declared need IDs,
 * so there is exactly one validation row and exactly one data_contract requirement per need.
 * validations[].evidenceArtifactIds is that row's citation list, not a dependence list: a usable row's
 * payload obligations are existential (SOME cited id must carry the contracted access and resolve each
 * selector), and a nonusable row owes no payload obligation beyond the global walk/assertEvidence rule
 * that each cited id was actually supplied to this stage. The array therefore admits every Contract,
 * Need-Check, Ledger and reading record the author consulted in order to reach a negative, so "cited by a
 * nonusable row" is a fact about the author's reading, not about the artifact.
 * The relation that IS about the artifact is the frozen Data Contract's own. This artifact is the dataset of
 * a need contracted at numeric_payload when all of the following hold, none of which the binding author
 * writes here:
 *  - the need's frozen requirement sets requiredAccess numeric_payload. A need contracted at full_text
 *    expects a document, which prints more than the contracted quantity, so an adverse verdict on that
 *    quantity is not a verdict on the document.
 *  - the requirement's sourceIdentity matches this artifact. For a Source Ledger the match must be the
 *    artifact ID itself, which is exactly the one contracted structured-theory route
 *    suppliedTheorySourcePayload admits (scientificValidation.ts:184); the Ledger's own content is never
 *    consulted, so a top-level sourceUrl/rawSha256 added to a Ledger later cannot start matching here. Every
 *    other artifact uses the same four-way identity test the Acquisition validator applies to a supplied
 *    record (scientificValidation.ts:475), minus its full-text-resource branch, which the next clause
 *    excludes outright.
 *  - the artifact is not one the engine's own document machinery owns. A full-text resource descriptor or a
 *    reading note is adjudicated by the reading-note gate below (:255-266), a verdict on whether the
 *    document was read.
 *  - and either the record itself declares numeric_payload access (equivalent to
 *    accessSatisfies(..., "numeric_payload") only because numeric_payload is the top of accessRank,
 *    scientificValidation.ts:158-161), or the frozen contract nowhere contracts this same identity at
 *    full_text. That last disjunct, not the record's own accessLevel, is what keeps a document out: a
 *    record's declared level must never be able to switch this gate off, because it is below the contracted
 *    level in most failed numeric needs, and an author who declared honestly would then be the only one
 *    refused.
 * Deliberate, named residual: a plain external_evidence record that is neither a resource descriptor nor a
 * reading note, and whose identity the contract also contracts at full_text, is carried only by the
 * external-evidence admission check below (:253-254), which is a provenance test and not a usability verdict.
 * Restated locally rather than imported, because scientificValidation.ts imports this module. */
function contractedDataset(source: V4Artifact, requirement: Record<string, unknown> | undefined,
  requirements: readonly Record<string, unknown>[]): boolean {
  if (!requirement || requirement.requiredAccess !== "numeric_payload") return false;
  const identity = requirement.sourceIdentity;
  if (typeof identity !== "string") return false;
  const ledger = source.kind === "source_formula_ledger" || source.id === "source_formula_ledger:source_formula_ledger";
  if (ledger) return identity === source.id;
  const record = rec(source.kind === "external_evidence" ? source.content.record : source.content);
  if (![source.id, record.sourceIdentity, record.rawSha256, record.sourceUrl].includes(identity)) return false;
  if (isFullTextResourceArtifact(source) || source.kind === FULL_TEXT_READING_KIND) return false;
  return record.accessLevel === "numeric_payload"
    || !requirements.some(row => row.requiredAccess === "full_text" && row.sourceIdentity === identity);
}
export function programmingSourceBindingIssues(content: Record<string, unknown>, context: EvidenceIntegrityContext): string[] {
  const issues: string[] = [], reads = new Set(context.readArtifactIds);
  const cnc = get(context, "calculation_need_check"), intake = rows(get(context, "data_intake_validation").validations);
  const requirements = rows(get(context, "data_contract").requirements);
  if (cnc.status !== "calculation_required") issues.push("Programming Plan cannot execute a blocked/no-calculation Calculation-Need record.");
  issues.push(...calculationEvidenceIntegrityIssues({ ...cnc, scopeChanges: content.scopeChanges ?? [] }, context));
  let notes: ReturnType<typeof validatedReadingNotes> | undefined;
  let usableNotes: ReturnType<typeof usableFullTextReadingNotes> | undefined;
  for (const algorithm of rows(content.algorithms)) {
    for (const id of strings(algorithm.inputDataNeedIds)) if (intake.find(row => row.dataNeedId === id)?.status !== "usable")
      issues.push(`Algorithm ${algorithm.calculationId} runtime input ${id} is not currently usable; sourceBindings do not waive real runtime files.`);
    const seen = new Set<string>();
    for (const binding of rows(algorithm.sourceBindings)) {
      const matches = context.artifacts.filter(item => item.id === binding.artifactId), source = matches.length === 1 ? matches[0] : undefined;
      const key = `${binding.artifactId}:${binding.locator}`;
      if (seen.has(key)) issues.push(`Algorithm ${algorithm.calculationId} repeats source binding ${key}.`);
      seen.add(key);
      if (!source || !reads.has(source.id)) {
        issues.push(`Algorithm ${algorithm.calculationId} source ${binding.artifactId} is not a unique admitted complete current input; a previous task's reading ID is not evidence.`);
        continue;
      }
      const hashMatches = hasSparseSourceAssessment(context) && ["source_formula_ledger", "derivation_execution", "reviewed_derivation"].includes(source.kind)
        ? artifactHash(source.content) === source.sha256 : executionHash(executionCanonical(source.content)) === source.sha256;
      if (!/^[a-f0-9]{64}$/.test(String(binding.sha256)) || binding.sha256 !== source.sha256 || !hashMatches)
        issues.push(`Algorithm ${algorithm.calculationId} source ${source.id} does not match its immutable artifact hash.`);
      if (!resolves(source.content, binding.locator)) issues.push(`Algorithm ${algorithm.calculationId} source locator ${binding.locator} does not resolve in artifact.content ${source.id}.`);
      const sparse = [...sparseCatalogBindingIssues(source, binding.locator, context, algorithm.calculationId),
        ...sparseDerivationBindingIssues(source, binding.locator, context, algorithm.calculationId)];
      // Engine-minted, never author-asserted: the declaration is honoured only where this module itself produced the
      // loop-invariant lineage refusal, so it cannot assert a bar that did not happen and cannot dress up an
      // external_evidence decoy, whose sparse result is empty because both functions early-return on kind. Every other
      // sparse defect is still reported. Its exact limit: under an invalid lineage both functions return before their
      // entry-assessment and superseded-derivation checks, so a declared row is verified for identity, hash and locator
      // resolution only, within this run's own admitted read Ledger/derivation artifacts.
      const declared = String(binding.authority) === REFUSED_UNBINDABLE_LINEAGE;
      if (declared && !sparse.includes(UNBINDABLE_DERIVATION_LINEAGE))
        issues.push(`Algorithm ${algorithm.calculationId} binding ${key} is authorable in this state, so it cannot declare authority ${REFUSED_UNBINDABLE_LINEAGE}: that value records only the lineage-wide refusal this stage itself reports, never a chosen omission, an unbound authority or a defect repairable here.`);
      issues.push(...(declared ? sparse.filter(issue => issue !== UNBINDABLE_DERIVATION_LINEAGE) : sparse));
      if (source.kind === "external_evidence" && !["operator_supplied", "engine_observed"].includes(String(source.content.admission)))
        issues.push(`Algorithm ${algorithm.calculationId} source ${source.id} has no actual evidence admission.`);
      if (isFullTextResourceArtifact(source) || source.kind === FULL_TEXT_READING_KIND) {
        notes ??= validatedReadingNotes(context.artifacts);
        usableNotes ??= usableFullTextReadingNotes(context.artifacts);
        const noteIndex = typeof binding.locator === "string" ? /^\/notes\/(0|[1-9]\d*)(?:\/|$)/u.exec(binding.locator) : null;
        const selectedResourceId = source.kind === FULL_TEXT_READING_KIND && noteIndex
          ? rows(source.content.notes)[Number(noteIndex[1])]?.resourceArtifactId : undefined;
        const selected = (source.kind === FULL_TEXT_READING_KIND ? notes : usableNotes).filter(note => source.kind === FULL_TEXT_READING_KIND
          ? note.artifact.id === source.id && (selectedResourceId === undefined || note.resource.artifact.id === selectedResourceId)
          : note.resource.artifact.id === source.id);
        // A whole-note binding cannot borrow one usable paper's status for a different unusable paper.
        const complete = selected.length > 0 && selected.every(note => usableNotes!.some(usable => usable.artifact.id === note.artifact.id
          && usable.resource.artifact.id === note.resource.artifact.id)
          && reads.has(note.artifact.id) && reads.has(note.resource.artifact.id));
        if (!complete) issues.push(`Algorithm ${algorithm.calculationId} source ${source.id} lacks a valid complete supplied reading record; downloaded is not read.`);
      }
      // Intake's verdict is about the NEED, so it condemns this artifact only where the artifact IS that
      // need's contracted dataset. An artifact the Intake author merely consulted to reach a negative --
      // the Source Ledger, the Data Contract, the Need Check, a reading note -- is not reached here.
      const bound = intake.filter(item => contractedDataset(source, requirements.find(row => row.dataNeedId === item.dataNeedId), requirements));
      if (bound.length && bound.every(item => item.status !== "usable"))
        issues.push(`Algorithm ${algorithm.calculationId} source ${source.id} is the contracted numeric_payload dataset of data need(s) ${needList(bound.map(item => String(item.dataNeedId)))} and no Intake record admits any of them usable (${needList(bound.map(item => String(item.status)))}); an existing artifact ID does not cure failed scientific admission of the dataset it is. Only a data need whose contracted payload this artifact is reaches this refusal; citing this artifact in an Intake record as evidence the author consulted does not. No wording of this row lifts the refusal while that need has no usable Intake record.`);
    }
  }
  return issues;
}

/** Runtime output bindings preserve scientific purpose without making paper constants runtime files. */
export function preparationEvidenceIntegrityIssues(content: Record<string, unknown>, context: EvidenceIntegrityContext): string[] {
  const issues: string[] = [], cnc = get(context, "calculation_need_check");
  if (cnc.status !== "calculation_required") issues.push("Program Data Preparation cannot execute a blocked/no-calculation Calculation-Need record.");
  // A stored plan is not an execution permit, however it was stored. A programming_plan stage can be status failed and
  // still hold an accepted artifact that the forward driver treats as a recorded stage output, so the forward-disposition
  // gate alone does not cover this boundary; this check is disposition-blind and is the one that actually closes it.
  if (rows(get(context, "programming_plan").algorithms).some(algorithm =>
    rows(algorithm.sourceBindings).some(binding => String(binding.authority) === REFUSED_UNBINDABLE_LINEAGE)))
    issues.push("The frozen Programming Plan declares a refused_unbindable_lineage source, so no program package may be prepared from it: its algorithms import an authority whose derivation lineage this evidence policy bars. Close this computational track with an explicit adverse scientific decision instead of preparing code; deleting the declaration to proceed asserts that the algorithm imports no scientific source.");
  issues.push(...calculationEvidenceIntegrityIssues({ ...cnc, scopeChanges: content.scopeChanges ?? [] }, context));
  for (const output of rows(rec(content.programPackage).outputContracts)) {
    const algorithms = rows(get(context, "programming_plan").algorithms).filter(row => strings(row.outputs).includes(String(output.id)));
    const calculations = rows(cnc.calculations).filter(row => algorithms.some(algorithm => algorithm.calculationId === row.id));
    const claimIds = new Set(calculations.flatMap(row => strings(row.claimIds)));
    if (strings(output.claimIds).some(id => !claimIds.has(id)))
      issues.push(`Program output ${output.id} cannot introduce a claim outside its frozen algorithm/calculation binding, including a diagnostic promoted into retained evidence. Actual claimIds=${JSON.stringify(strings(output.claimIds))}; allowedClaimIds=${JSON.stringify([...claimIds])}; owningCalculationIds=${JSON.stringify([...new Set(algorithms.map(row => String(row.calculationId)))])}. This same subset rule applies to summary and run-log outputs; preserve the accepted plan instead of enlarging its claim mapping.`);
  }
  return issues;
}

function computationDependencies(scope: ResearchScopeProjection, claimIds: string[]): Set<string> {
  return new Set(scope.claims.filter(claim => claimIds.includes(claim.id)).flatMap(claim => claim.dependencyIds
    .flatMap(id => [id, ...researchDependencyAncestors(scope.dependencies, id)]))
    .filter(id => scope.dependencies.find(dep => dep.id === id)?.kind === "computation"));
}
function outputBindings(outputId: unknown, context: EvidenceIntegrityContext) {
  const output = rows(rec(get(context, "program_data_preparation").programPackage).outputContracts).find(row => row.id === outputId);
  const algorithms = rows(get(context, "programming_plan").algorithms).filter(row => strings(row.outputs).includes(String(outputId)));
  const calculations = rows(get(context, "calculation_need_check").calculations).filter(row => algorithms.some(algorithm => algorithm.calculationId === row.id));
  return { output, algorithms, calculations, claimIds: [...new Set([...strings(output?.claimIds), ...calculations.flatMap(row => strings(row.claimIds))])] };
}
export function computationEvidenceUseIssues(content: Record<string, unknown>, context: EvidenceIntegrityContext): string[] {
  const issues: string[] = [], scope = scopeAt(context, content), excludedClaims = new Set<string>();
  const retainedDeps = computationDependencies(scope, scope.retainedClaimIds);
  for (const id of scope.minimumContributionDependencyIds.flatMap(id => [id, ...researchDependencyAncestors(scope.dependencies, id)]))
    if (scope.dependencies.find(dep => dep.id === id)?.kind === "computation") retainedDeps.add(id);
  for (const assessment of rows(content.outputAssessments)) {
    const bindings = outputBindings(assessment.outputId, context), claims = bindings.claimIds;
    const retained = claims.filter(id => scope.retainedClaimIds.includes(id) || scope.minimumContributionClaimIds.includes(id));
    const diagnostic = bindings.calculations.some(row => calculationExecutionRole(row) === "diagnostic_only");
    if (assessment.evidenceUse === "excluded_from_claims") {
      claims.forEach(id => excludedClaims.add(id));
      if (!bindings.output || !bindings.algorithms.length || !bindings.calculations.length)
        issues.push(`Output ${assessment.outputId} cannot be quarantined without its exact frozen algorithm/calculation/claim bindings.`);
      if (retained.length || [...computationDependencies(scope, claims)].some(id => retainedDeps.has(id)))
        issues.push(`Output ${assessment.outputId} is decisive for retained/minimum-contribution claims or shared computational prerequisites; excluded_from_claims cannot bypass their review.`);
    } else if (diagnostic || !retained.length) {
      issues.push(`Output ${assessment.outputId} from a diagnostic or withdrawn-only branch must be explicitly excluded_from_claims, even if its arithmetic is validated.`);
    }
    if (assessment.evidenceUse === "eligible_for_claims" && assessment.status !== "validated")
      issues.push(`Output ${assessment.outputId} cannot be eligible_for_claims without actual validated computation status.`);
    if (assessment.evidenceUse === "unresolved_for_claims" && content.status === "passed")
      issues.push(`Output ${assessment.outputId} still has unresolved_for_claims evidence; retain an honest failed/inconclusive review, never a passed evidence verdict.`);
    if ((assessment.evidenceUse === "illustration_only" && assessment.status !== "supplementary_not_visually_reviewed")
      || (assessment.status === "supplementary_not_visually_reviewed" && assessment.evidenceUse !== "illustration_only"))
      issues.push(`Output ${assessment.outputId} illustration_only must match its predeclared supplementary visual non-review status; it is not additional scientific evidence.`);
  }
  const excludedDependencies = computationDependencies(scope, [...excludedClaims]);
  for (const event of rows(content.scopeChanges)) if (event.kind === "dependency" && event.status === "supported"
    && [String(event.id), ...researchDependencyAncestors(scope.dependencies, String(event.id))].some(id => excludedDependencies.has(id)))
    issues.push(`Dependency ${event.id} cannot become supported through excluded computation outputs, including transitive interpretation dependencies.`);
  return issues;
}

/** Keep an actual failed diagnostic check visible without turning it into a failed retained-claim review.
 * This is not a general waiver for adverse checks: the exact frozen output/calculation, real receipt,
 * failed assessment and already validated quarantine must all identify the same isolated branch.
 */
export function isolatedQuarantinedCheck(check: Record<string, unknown>, content: Record<string, unknown>, context: EvidenceIntegrityContext): boolean {
  if (!["failed", "unresolved"].includes(String(check.status)) || computationEvidenceUseIssues(content, context).length) return false;
  const scope = scopeAt(context, content);
  if (scope.claims.some(claim => claim.id === check.subjectId) || scope.dependencies.some(dep => dep.id === check.subjectId)) return false;
  const pkg = getArtifact(context, "program_data_preparation"), receiptId = get(context, "program_execution").receiptArtifactId;
  if (!pkg || typeof receiptId !== "string" || !context.readArtifactIds.includes(pkg.id) || !context.readArtifactIds.includes(receiptId)
    || !strings(check.evidenceIds).includes(pkg.id) || !strings(check.evidenceIds).includes(receiptId)) return false;
  const output = rows(rec(pkg.content.programPackage).outputContracts).filter(row => row.id === check.subjectId);
  const algorithms = rows(get(context, "programming_plan").algorithms).filter(row => row.calculationId === check.subjectId);
  // Ambiguous collisions between namespaces, claim/global/dependency IDs and unbound text get no exception.
  if ((output.length === 1) === (algorithms.length === 1)) return false;
  const outputIds = output.length === 1 ? [String(output[0].id)] : strings(algorithms[0].outputs);
  if (!outputIds.length || outputIds.length !== new Set(outputIds).size) return false;
  const assessments = rows(content.outputAssessments).filter(row => outputIds.includes(String(row.outputId)));
  if (assessments.length !== outputIds.length || assessments.some(row => row.evidenceUse !== "excluded_from_claims"
    || !strings(row.evidenceIds).includes(receiptId))) return false;
  // Never describe the failed/unperformed underlying check as validated just to get the review accepted.
  return assessments.some(row => row.status === (check.status === "failed" ? "invalid" : "unresolved"));
}

/** Accepted quarantine survives into synthesis; a passed review is not a blanket authorization for every output. */
export function synthesisEvidenceUseIssues(content: Record<string, unknown>, context: EvidenceIntegrityContext): string[] {
  const quarantined = rows(get(context, "computation_review").outputAssessments).filter(row => row.evidenceUse === "excluded_from_claims");
  if (quarantined.length && ["program_data_preparation", "programming_plan", "calculation_need_check"].some(kind => !researchArtifact(context.artifacts, kind)))
    return ["Synthesis must retain the exact accepted package/plan/calculation bindings for quarantined outputs; a passed review is not blanket evidence permission."];
  const scope = scopeAt(context, content), excluded = quarantined.flatMap(row => outputBindings(row.outputId, context).claimIds);
  if (!excluded.length) return [];
  const issues: string[] = [], dependencies = computationDependencies(scope, excluded);
  const affected = (id: string) => [id, ...researchDependencyAncestors(scope.dependencies, id)].some(value => dependencies.has(value));
  for (const row of [...rows(content.dependencyAssessments).map(row => ({ id: row.dependencyId, status: row.status })),
    ...rows(content.scopeChanges).filter(row => row.kind === "dependency")])
    if (row.status === "supported" && affected(String(row.id))) issues.push(`Synthesis dependency ${row.id} cannot certify an excluded computational branch.`);
  for (const row of rows(content.claimAssessments)) if (row.status === "supported" && (excluded.includes(String(row.claimId))
    || scope.claims.find(claim => claim.id === row.claimId)?.dependencyIds.some(affected)))
    issues.push(`Synthesis claim ${row.claimId} cannot be supported by excluded outputs or their transitive dependencies.`);
  const obligations = rows(rec(get(context, "research_contract_bundle").claimEvidenceContract).obligations);
  for (const row of rows(content.obligationAssessments)) if (row.status === "fulfilled" && obligations.some(obligation => obligation.id === row.obligationId
    && obligation.type === "computation" && strings(obligation.claimIds).some(id => excluded.includes(id))))
    issues.push(`Synthesis obligation ${row.obligationId} cannot be fulfilled by an excluded computational branch.`);
  return issues;
}
