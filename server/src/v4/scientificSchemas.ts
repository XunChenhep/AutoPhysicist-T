/** Bounded structured scientific contracts for the manual research profile.
 * These descriptors validate disclosure and evidence linkage, not physical truth.
 * They deliberately contain no legacy upstream-route fields or invented answers.
 */
export interface ResearchValueSchema {
  type: "object" | "array" | "string" | "boolean" | "number";
  description?: string;
  properties?: Record<string, ResearchValueSchema>;
  required?: string[];
  additionalProperties?: false;
  items?: ResearchValueSchema;
  minItems?: number;
  maxItems?: number;
  minLength?: number;
  enum?: readonly (string | boolean)[];
}
export interface ResearchStageSchema {
  artifactKind: string;
  requiredInputKinds: readonly string[];
  content: ResearchValueSchema;
  scientificInstructions: readonly string[];
}
const s = (description?: string): ResearchValueSchema => ({ type: "string", minLength: 1, ...(description ? { description } : {}) });
const e = (...values: string[]): ResearchValueSchema => ({ type: "string", enum: values });
const a = (items: ResearchValueSchema, minItems = 0, maxItems?: number): ResearchValueSchema =>
  ({ type: "array", items, minItems, ...(maxItems === undefined ? {} : { maxItems }) });
const ss = (min = 0): ResearchValueSchema => a(s(), min);
const o = (properties: Record<string, ResearchValueSchema>): ResearchValueSchema =>
  ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const evidence = ss();
const scopeChanges = a(o({ kind: e("claim", "dependency"), id: s(), status: e("withdrawn", "blocked", "invalid", "unresolved", "supported"), reason: s(), evidenceIds: evidence }));
const common = { summary: s(), limitations: ss(), scopeChanges };
const check = o({ id: s(), subjectId: s(), status: e("passed", "failed", "unresolved", "not_applicable"), method: s(), finding: s(), evidenceIds: evidence });
const review = { ...common, status: e("passed", "failed", "inconclusive"), checks: a(check, 1), blockingIssues: ss(), reviewMode: e("fresh_context_same_model", "independent_reviewer"), reviewerIdentity: s(), reviewedArtifactIds: ss(1) };
const dataNeed = o({ id: s(), obligationIds: ss(1), purpose: e("fit", "holdout", "theory", "comparison", "other"), description: s(), requirement: e("central", "optional"), availability: e("supplied", "to_acquire", "future_computed", "unresolved"), evidenceIds: evidence });
const target = o({ selectionArtifactId: s(), selectedCandidateIds: a(s(), 1, 3), question: s(), model: s(), domain: s(), assumptions: ss(1), successCriteria: ss(1), scopeExclusions: ss() });
const workComparison = o({ evidenceArtifactId: s(), locator: s("An existing JSON pointer into the exact supplied evidence record, for example /text. A section/page citation belongs in the prose; do not invent a server path or an unresolvable locator."), accessLevel: e("metadata", "abstract", "full_text", "numeric_payload"), overlap: s(), distinctDelta: s(), limitation: s() });
const claim = o({ id: s(), role: e("central", "optional"), statement: s(), dependencyIds: ss(1), successCriterion: s(), evidenceRequirementIds: ss(1) });
const dependency = o({ id: s(), kind: e("premise", "data", "derivation", "computation", "novelty", "minimum_contribution"), description: s(), dependsOn: ss(), status: e("supported", "unresolved", "invalid"), evidenceIds: evidence });
const obligation = o({ id: s(), claimIds: ss(1), type: e("source", "data", "derivation", "computation", "novelty"), description: s(), acceptanceCriterion: s() });
const candidate = o({ id: s(), title: s(), question: s(), noveltyProposition: s(), sourceEntryIds: ss(), assumptions: ss(1), method: s(), evidenceRequirements: ss(1), feasibility: e("plausible", "uncertain", "blocked"), feasibilityReason: s(), successCriteria: ss(1), centralFailureConsequence: s() });
export const RESEARCH_IDEA_CANDIDATE_KEYS: readonly string[] = Object.freeze(Object.keys(candidate.properties!));
const result = (artifactKind: string, requiredInputKinds: string[], content: ResearchValueSchema, ...scientificInstructions: string[]): ResearchStageSchema => ({ artifactKind, requiredInputKinds, content, scientificInstructions });
const derivationAnalysis = o({
  stage: e("derivation_execution"), serializationStatus: e("complete"), title: s(), summary: s(), derivation: s("Complete mathematical argument, including intermediate steps and negative results; use LaTeX delimiters."),
  equations: ss(1), symbolTable: ss(1), dataRequirements: ss(), computationTargets: ss(1), checks: ss(1), revisionNote: { type: "string" },
  equationConventionLock: ss(1), algebraAudit: ss(1),
  coverageManifest: a(o({ planStepId: s(), status: e("covered", "unresolved"), evidence: ss(), unresolvedReason: { type: "string" } }), 1),
  sourceDependencyClosure: a(o({ sourceEntryId: s(), dependencyRole: e("load_bearing", "supporting", "not_applicable", "unresolved"), reason: s(), sourceLocator: { type: "string" }, downstreamUses: ss() })),
  sourceRegressionManifest: a(o({ targetId: s(), quantityOrBehavior: s(), sourceLocator: { type: "string" }, referenceType: e("numeric", "table", "curve", "qualitative", "not_available"), referenceValueOrBehavior: { type: "string" }, acceptanceCriterion: s(), status: e("required", "supporting", "not_applicable", "unresolved") }), 1),
  continuationItems: a(s(), 0, 0),
});
const programPackage = o({ files: a(o({ path: s(), content: s() }), 1, 64), entryPoint: s(), arguments: a({ type: "string" }, 0, 64), requirements: ss(),
  inputBindings: a(o({ dataNeedId: s(), evidenceArtifactId: s(), selector: s("Execution uses only /contentBase64 of an admitted original external file. Its complete byte-equivalent /text may have been scientifically validated; arbitrary JSON subobjects are not silently serialized as new data files."), relativePath: s() }), 0, 64),
  outputContracts: a(o({ id: s(), relativePath: s(), kind: e("json", "csv", "text", "image", "binary"), claimIds: ss(1) }), 1, 64),
  smokeChecks: a(o({ id: s(), description: s(), successCriterion: s() }), 1),
});
const claimAssessment = o({ claimId: s(), status: e("supported", "insufficient", "withdrawn", "blocked"), reason: s(), evidenceIds: evidence });
const definitions: Record<string, ResearchStageSchema> = {
  idea_generation: result("idea_board", ["source_resolution_digest", "source_formula_ledger", "literature_survey"], o({ summary: s(), candidates: a(candidate, 5, 5), limitations: ss() }),
    "Exactly five genuinely proposed candidates. Source-entry IDs are identities from the accepted ledger, not fabricated citations. Missing evidence may be disclosed without claiming novelty has been established."),
  novelty_context_check: result("novelty_context_check", ["idea_board", "literature_survey", "source_formula_ledger"], o({ summary: s(), boardArtifactId: s(), assessments: a(o({ candidateId: s(), status: e("eligible", "reserve", "excluded"), closestWorks: a(workComparison), overlap: s(), distinctDelta: s(), decisiveRisks: ss(), evidenceIds: evidence }), 5, 5), searchCoverage: e("supplied_only", "live_receipt_verified"), limitations: ss() }),
    "Assess all and only the frozen five. Supplied-only/no-live evidence is not a verified zero-hit search. Metadata supports limited overlap judgments, never a claim to have read full text."),
  idea_confirmation: result("idea_selection", ["idea_board", "novelty_context_check"], o({ boardArtifactId: s(), selectedCandidateIds: a(s(), 1, 3), synthesisQuestion: s(), integrationRationale: s(), contributionRoles: a(o({ candidateId: s(), contribution: s() }), 1, 3), rejectedAlternatives: a(o({ candidateId: s(), reason: s() })), risks: ss() }),
    "Select one or coherently combine only two or three candidates on this exact board. Excluded candidates cannot be silently promoted. Combining candidates requires its own exact-target novelty assessment in the next atomic contract."),
  research_target_contract: result("research_contract_bundle", ["idea_board", "idea_selection", "novelty_context_check", "source_formula_ledger", "literature_survey"], o({
    target, targetNovelty: o({ assessedTarget: target, status: e("distinct", "provisional", "blocked"), workComparisons: a(workComparison), evidenceIds: evidence, noveltyDependencyIds: ss(1), unresolvedIssues: ss() }),
    claimEvidenceContract: o({ targetQuestion: s(), claims: a(claim, 1), dependencies: a(dependency, 1), obligations: a(obligation, 1), minimumContribution: o({ description: s(), claimIds: ss(1), dependencyIds: ss(1) }), stopConditions: ss(1), limitations: ss() }),
  }), "Target, exact-target novelty and Claim-Evidence Contract are one atomic acceptance. assessedTarget must exactly equal target; this avoids asking the API to guess a hash. Freeze the model, central question, domain, assumptions and criteria. Include novelty and minimum-contribution dependencies, not only numerical dependencies. Provisional is not publication-ready; an invalid central premise cannot be accepted as a viable target."),
  data_need_check: result("data_need_check", ["research_contract_bundle", "source_formula_ledger", "literature_survey"], o({ ...common, status: e("data_required", "no_external_data_required", "blocked"), inputs: a(dataNeed), obligationCoverage: a(o({ obligationId: s(), disposition: e("input", "future_derivation", "future_computation", "supplied_source", "unresolved"), inputIds: ss(), evidenceIds: evidence, reason: s() }), 1) }),
    "Every frozen obligation is accounted for. No external data needed is not equivalent to unavailable data. Future computation is not already acquired evidence."),
  data_contract: result("data_contract", ["research_contract_bundle", "data_need_check", "source_formula_ledger"], o({ ...common, requirements: a(o({ dataNeedId: s(), sourceIdentity: s("Exact admitted artifact ID, rawSha256, sourceUrl or explicit sourceIdentity from the supplied record; do not guess a title or version."), requiredAccess: e("full_text", "numeric_payload"), quantities: ss(1), unitsAndNormalization: s(), uncertaintyRequirement: s(), domainCoverage: s(), independenceRequirement: s(), disjointFromDataNeedIds: ss(), acceptanceChecks: ss(1), fallbackBoundary: s() })) }),
    "Exactly one requirement per declared input. Distinct theory sources have distinct IDs. A bibliographic paper record is not numerical data. Preserve fit/holdout separation, uncertainty, normalization and source/version identity."),
  data_auto_acquisition: result("data_auto_acquisition", ["data_contract", "data_need_check", "research_contract_bundle"], o({ ...common, acquisitions: a(o({ dataNeedId: s(), status: e("supplied", "unavailable", "not_attempted"), evidenceArtifactIds: ss(), sourceIdentity: s(), accessLevel: e("none", "metadata", "abstract", "full_text", "numeric_payload"), reason: s() })) }),
    "This stage only assesses actual supplied or tool receipts. Do not invent retrieval, downloads, zero hits or files. Missing inputs remain missing."),
  data_intake_validation: result("data_intake_validation", ["data_contract", "data_need_check", "data_auto_acquisition", "research_contract_bundle"], o({ ...common, status: e("usable", "partial", "blocked"), validations: a(o({ dataNeedId: s(), status: e("usable", "missing", "invalid", "unresolved"), evidenceArtifactIds: ss(), checks: a(check, 1), unitsAndNormalization: s(), uncertaintyAssessment: s(), independenceAssessment: s(), independenceStatus: e("verified", "not_applicable", "unresolved", "violated"), usableSelectors: ss(), reason: s() })) }),
    "Acquisition is not scientific usability. A usable input must meet its declared full-text/numeric level and every required check. Missing central data may cause evidence-insufficient closure; it does not prove the physical premise false."),
  derivation_plan: result("derivation_plan", ["research_contract_bundle", "source_formula_ledger", "data_intake_validation"], o({ ...common, conventions: ss(1), steps: a(o({ id: s(), objective: s(), method: s(), assumptionIds: ss(), sourceEntryIds: ss(), claimIds: ss(1), successCriterion: s(), failureConsequence: s() }), 1), fatalPremiseChecks: ss(1), numericalWorkNotYetExecuted: ss() }),
    "Test load-bearing premises before expensive formulas. Stable step IDs, complete source dependency coverage and conditional derivations must be retained. This plan does not constitute execution."),
  derivation_execution: result("derivation_execution", ["research_contract_bundle", "source_formula_ledger", "derivation_plan", "data_intake_validation"], o({ ...common, analysis: derivationAnalysis, stepResults: a(o({ planStepId: s(), status: e("derived", "source_adopted", "conditional", "unresolved", "invalid_premise"), fullArgument: s(), evidenceIds: evidence, claimIds: ss(1) }), 1) }),
    "Provide complete algebra, not an outline or a proposed test. serializationStatus=complete means the response is complete, not all science passed. Classify every exact ledger entry, including reported-table rows. Never mark unexecuted numerical checks as passed."),
  derivation_review: result("derivation_review", ["research_contract_bundle", "source_formula_ledger", "derivation_plan", "derivation_execution", "data_intake_validation"], o({ ...review, planStepAssessments: a(o({ planStepId: s(), algebra: e("correct", "incorrect", "unresolved"), targetConsequence: e("supports", "conditional", "invalidates", "unresolved"), reason: s(), evidenceIds: evidence }), 1) }),
    "Independently review the complete derivation. Correct algebra proving the target premise false is not a pass for the unchanged target. Preserve the proof and report invalid premise; do not invent a same-target repair or spend a fake retry."),
  calculation_need_check: result("calculation_need_check", ["research_contract_bundle", "derivation_execution", "derivation_review", "data_intake_validation"], o({ ...common, status: e("calculation_required", "no_calculation_required", "blocked"), rationale: s(), calculations: a(o({ id: s(), claimIds: ss(1), objective: s(), requiredDataNeedIds: ss(), acceptanceCriterion: s() })), nonNumericalEvidenceIds: ss(), unresolvedObligations: ss() }),
    "No-calculation permits the registered forward skip only when every retained obligation is genuinely fulfilled without computation. Unavailable data, unexecuted calculations or a failed review cannot be relabeled no calculation."),
  programming_plan: result("programming_plan", ["research_contract_bundle", "calculation_need_check", "derivation_execution", "data_intake_validation"], o({ ...common, calculationIds: ss(1), algorithms: a(o({ calculationId: s(), method: s(), assumptions: ss(), inputDataNeedIds: ss(), outputs: ss(1), validationChecks: ss(1) }), 1), environment: s(), reproducibilityPlan: ss(1), errorAndConvergencePlan: ss(1), resourceLimits: s() }),
    "Preserve the accepted formulas, inputs and thresholds. Specify independent numerical controls, uncertainty and convergence; an executable script is not sufficient scientific evidence."),
  program_data_preparation: result("program_data_preparation", ["research_contract_bundle", "programming_plan", "data_intake_validation", "calculation_need_check"], o({ ...common, programPackage }),
    "Complete source files, explicit relative input paths and output contracts are required. No path traversal, shell command strings or automatic package installation. Requirements are declarations. Execution requires separate explicit approval of these exact bytes and inputs; host execution is not a strong sandbox."),
  program_execution: result("program_execution", ["research_contract_bundle", "program_data_preparation", "programming_plan"], o({ ...common, status: e("completed", "failed", "not_executed"), receiptArtifactId: { type: "string" }, outputAssessments: a(o({ outputId: s(), status: e("present", "missing", "invalid"), evidenceIds: evidence, reason: s() })) }),
    "Only cite an actually admitted engine-observed receipt for the accepted package. The API cannot create an execution receipt, measured result or trust label. Exit zero alone is not a scientific pass; not executed is a valid disclosure, not forward-ready execution."),
  computation_review: result("computation_review", ["research_contract_bundle", "program_data_preparation", "program_execution", "derivation_execution", "data_intake_validation"], o({ ...review, outputAssessments: a(o({ outputId: s(), status: e("validated", "invalid", "unresolved"), convergence: s(), uncertainty: s(), independentControl: s(), evidenceIds: evidence }), 1) }),
    "Review actual output bytes, errors, convergence and controls, not only the author summary or process exit status. No unprovided full file or visual QA may be claimed."),
  evidence_synthesis: result("evidence_synthesis", ["research_contract_bundle", "source_formula_ledger", "data_intake_validation", "derivation_execution", "derivation_review", "calculation_need_check"], o({ ...common, claimAssessments: a(claimAssessment, 1), dependencyAssessments: a(o({ dependencyId: s(), status: e("supported", "unresolved", "invalid"), evidenceIds: evidence, reason: s() }), 1), contributionStatus: e("supported", "insufficient"), contributionReason: s(), obligationAssessments: a(o({ obligationId: s(), status: e("fulfilled", "unresolved", "withdrawn"), evidenceIds: evidence, reason: s() }), 1), provenanceDistinctions: ss(1) }),
    "Account for every claim and obligation. Distinguish source-reported, analytically derived and genuinely executed outputs. Computation-required paths additionally require complete accepted computation review. No withdrawn dependency may support a retained contribution."),
  manuscript_draft: result("manuscript_draft", ["research_contract_bundle", "evidence_synthesis", "derivation_execution", "calculation_need_check"], o({ ...common, title: s(), abstract: s(), sections: a(o({ id: s(), heading: s(), text: s(), claimIds: ss(), evidenceIds: evidence }), 1), bibliography: a(o({ id: s(), citation: s(), evidenceArtifactId: s(), locator: s() })), figureTableReferences: a(o({ id: s(), evidenceArtifactId: s(), locator: s(), caption: s() })), retainedClaimIds: ss(1) }),
    "Write complete scientific prose and mathematical detail with exact references. Only supported retained claims enter the manuscript. Figures and tables need real supplied output, not invented captions or visual inspection."),
  manuscript_review: result("manuscript_review", ["research_contract_bundle", "evidence_synthesis", "manuscript_draft", "derivation_review", "calculation_need_check"], o({ ...review, claimAssessments: a(claimAssessment, 1), findings: a(o({ id: s(), severity: e("blocking", "major", "minor", "observation"), location: s(), finding: s(), requiredAction: s(), evidenceIds: evidence })), citationAudit: s(), evidenceCompleteness: s() }),
    "Use a fresh review context and disclose whether it is the same model. Read the actual manuscript and decisive evidence. Empty findings must be explicit, never filled locally. Accepted manuscript cannot be silently rewritten by the reviewer."),
  journal_fit_review: result("journal_fit_review", ["research_contract_bundle", "evidence_synthesis", "manuscript_draft", "manuscript_review", "literature_survey"], o({ ...review, dimensions: a(o({ dimension: e("correctness", "novelty", "evidence", "reproducibility", "positioning"), status: e("sufficient", "insufficient", "unresolved"), reason: s(), evidenceIds: evidence }), 5, 5), candidateAssessment: e("candidate", "not_candidate"), submissionAuthorized: { type: "boolean", enum: [false] } }),
    "All five dimensions must be separately assessed; averaging cannot hide blockers. Manuscript review and exact-target novelty constrain the ceiling. Candidate means suitable for human journal review, not guaranteed acceptance or authorization to submit."),
  final_report: result("final_report", ["research_contract_bundle", "evidence_synthesis", "manuscript_draft", "manuscript_review", "journal_fit_review"], o({ ...common, outcome: e("manuscript_candidate", "evidence_insufficient", "invalid_premise"), report: s(), retainedClaimIds: ss(), evidenceIds: evidence, unresolvedIssues: ss(), publicationReady: { type: "boolean", enum: [false] }, nextActions: ss() }),
    "Candidate requires all retained central/minimum-contribution claims supported, review complete, adequate novelty evidence and no blocking issues. Evidence insufficient and invalid premise are distinct scientific outcomes. Never fabricate a manuscript for a failed premise or confuse a technical stop with a scientific verdict."),
};
function freeze<T>(value: T): T {
  if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
export const RESEARCH_STAGE_SCHEMAS: Readonly<Record<string, ResearchStageSchema>> = freeze(definitions);
export const RESEARCH_SCIENTIFIC_SCHEMA_VERSION = "manual-research-scientific-v1";
/** Additive engine-selected capability. The historical registry and its protocol hash stay unchanged. */
export const SUPPLEMENTARY_OUTPUT_SCHEMA_VERSION = "v4-supplementary-illustration-v1";
const supplementaryOutput = o({ outputId: s(), sourceOutputIds: ss(1), claimIds: ss(1), generatorPath: s(),
  visualRole: e("illustration_only"), rationale: s() });
const supplementarySchemas: Readonly<Record<string, ResearchStageSchema>> = freeze(Object.fromEntries(
  ["programming_plan", "program_data_preparation", "computation_review"].map(stageId => {
    const schema = structuredClone(RESEARCH_STAGE_SCHEMAS[stageId]);
    if (stageId === "computation_review") {
      schema.content.properties!.outputAssessments.items!.properties!.status = e("validated", "invalid", "unresolved", "supplementary_not_visually_reviewed");
      schema.content.properties!.outputAssessments.items!.properties!.supplementaryDisclosure = o({ visualInspection: e("not_performed"), limitation: s() });
    } else {
      schema.content.properties!.supplementaryOutputs = a(supplementaryOutput, 0, 64);
      // Optional means no illustration exception. There is never inferred classification by file suffix.
    }
    return [stageId, schema];
  }),
));
export const EVIDENCE_INTEGRITY_SCHEMA_VERSION = "v4-evidence-integrity-v1";
const evidenceIntegritySchemas = new Map<string, ResearchStageSchema>();
/** Creation-bound extension. Historical descriptors and hashes are never mutated. */
const sourceUseSchemas = new Map<string, ResearchStageSchema>();
export function researchStageSchema(stageId: string, allowSupplementaryOutputs = false, allowEvidenceIntegrity = false, allowTypedSourceUses = false): ResearchStageSchema {
  const schema = allowSupplementaryOutputs && supplementarySchemas[stageId] || RESEARCH_STAGE_SCHEMAS[stageId];
  if (!schema) throw new Error(`No declared research scientific schema for ${stageId}.`);
  if (allowTypedSourceUses && stageId === "derivation_execution") {
    if (sourceUseSchemas.has(stageId)) return sourceUseSchemas.get(stageId)!;
    const extended = structuredClone(schema);
    extended.content.properties!.analysis.properties!.sourceUseAssessments = a(o({ planStepId: s(), sourceEntryIds: ss(1),
      use: e("reference_only", "logical_dependency"), reason: s("Your scientific reason for this exact source/step use; no role is inferred from step names or prose.") }));
    extended.content.properties!.stepResults.items!.properties!.conditionalSources = a(o({ sourceEntryId: s(),
      assumption: s("State the exact unverified source premise under which the written algebra holds; this does not establish that premise or complete later numerical work.") }));
    sourceUseSchemas.set(stageId, freeze(extended));
    return sourceUseSchemas.get(stageId)!;
  }
  if (allowEvidenceIntegrity && ["calculation_need_check", "programming_plan", "program_data_preparation", "computation_review"].includes(stageId)) {
    const key = `${stageId}:${allowSupplementaryOutputs}`;
    const cached = evidenceIntegritySchemas.get(key);
    if (cached) return cached;
    const extended = structuredClone(schema);
    if (stageId === "program_data_preparation") {
      // Outputs owned solely by a diagnostic_only calculation serve no retained claim; the subset rule ([] within []) and the
      // Computation Review evidence-use rules keep them excluded_from_claims. The frozen base schema keeps claimIds >= 1.
      extended.content.properties!.programPackage.properties!.outputContracts.items!.properties!.claimIds = { ...ss(),
        description: "Retained claim IDs served by this output: at least one for outputs of a required calculation, exactly [] for outputs of a diagnostic_only calculation (which later stay excluded_from_claims)." };
    } else if (stageId === "calculation_need_check") {
      // Omission preserves the ordinary required calculation role; diagnoses must be explicit.
      extended.content.properties!.calculations.items!.properties!.executionRole = { ...e("required", "diagnostic_only"),
        description: "required (the default when omitted): a decisive test that serves at least one retained claim. diagnostic_only: an auxiliary check that serves no retained claim and therefore uses claimIds: []; fold a check that a claim depends on into a required calculation instead." };
      // The frozen base schema keeps claimIds >= 1; the evidence-integrity extension (which introduces diagnostic_only) lets a
      // diagnostic calculation carry [] so that "serves no retained claim" and "at least one claim" cannot contradict each other.
      extended.content.properties!.calculations.items!.properties!.claimIds = { ...ss(), description: "Retained claim IDs served by this calculation: at least one for a required calculation, exactly [] for diagnostic_only." };
    } else if (stageId === "programming_plan") {
      const algorithm = extended.content.properties!.algorithms.items!;
      algorithm.properties!.sourceBindings = a(o({ artifactId: s(), sha256: s(),
        locator: s("An exact existing JSON Pointer relative to the complete artifact.content, including /record for external evidence. Bind an admitted, currently supplied source, not a prose citation or file path.") }));
      algorithm.required!.push("sourceBindings");
      // Optional exactly like executionRole above: o() fixed required at construction, so omission is the ordinary
      // authorized import, every historical three-field row stays valid, and the frozen base registry (hence
      // definitionSha256) is untouched. [] must keep one meaning - this algorithm imports no scientific source - so a
      // dependence this stage refuses to bind is declared as a row, never deleted.
      algorithm.properties!.sourceBindings.items!.properties!.authority = { ...e("refused_unbindable_lineage"),
        description: "Omit for an ordinary authorized import. refused_unbindable_lineage declares a source this algorithm does import while this stage refuses every binding to it for the one lineage-wide reason it reports; keep the row's exact artifactId, sha256 and resolving locator. The engine verifies that refusal itself, so this value is rejected on any row it would otherwise accept and waives no repairable locator or selected-use defect. Such a plan is accepted and preserved as a truthful record; it cannot advance and no program may be prepared from it." };
    } else {
      extended.requiredInputKinds = [...new Set([...extended.requiredInputKinds, "programming_plan", "calculation_need_check"])];
      const assessment = extended.content.properties!.outputAssessments.items!;
      assessment.properties!.evidenceUse = e("eligible_for_claims", "unresolved_for_claims", "excluded_from_claims", "illustration_only");
      assessment.properties!.evidenceUseReason = s("Separate the actual computation/inspection status from permission to use this output as evidence. Explain any quarantine and preserve every affected claim/dependency boundary.");
      assessment.required!.push("evidenceUse", "evidenceUseReason");
    }
    evidenceIntegritySchemas.set(key, freeze(extended));
    return extended;
  }
  return schema;
}
export function researchAllowedContentKeys(stageId: string, allowSupplementaryOutputs = false, allowEvidenceIntegrity = false): string[] {
  return Object.keys(researchStageSchema(stageId, allowSupplementaryOutputs, allowEvidenceIntegrity).content.properties!);
}
