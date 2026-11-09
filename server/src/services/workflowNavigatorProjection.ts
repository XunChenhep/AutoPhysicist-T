import {
  WORKFLOW_DEFINITION,
  type WorkflowNavigatorStageId,
} from "../generated/workflowDefinition.generated.js";
import type {
  ResearchSession,
  ResearchValidationGateId,
  ResearchWorkflowNavigatorProjection,
  ResearchWorkflowNavigatorStageStatus,
  ResearchWorkflowStage,
} from "../types.js";
import { dataNeedCheckRequiresAutoAcquisition } from "./dataNeedCheck.js";
import { candidateNoveltyClosureStage } from "../../../shared/candidate-novelty-presentation.mjs";
import { dataNeedCheckRoutingHold } from "../../../shared/data-need-routing.mjs";

const STAGES = WORKFLOW_DEFINITION.navigatorStages;
const STAGE_IDS = STAGES.map((stage) => stage.id);
type StageId = WorkflowNavigatorStageId;

const NO_CALCULATION_PROGRAM_STAGE_IDS = new Set<StageId>([
  "programming_plan",
  "program_data_preparation",
  "program_execution",
  "computation_review",
]);

const VALIDATION_GATE_STAGE: Record<ResearchValidationGateId, StageId> = {
  novelty_context_check: "novelty_context_check",
  publication_viability: "research_target_contract",
  data_need_check: "data_need_check",
  data_contract: "data_contract",
  data_intake_validation: "data_intake_validation",
  derivation_review: "derivation_review",
  calculation_need_check: "calculation_need_check",
  computation_review: "computation_review",
  evidence_ledger: "evidence_synthesis",
  claim_reconciliation: "evidence_synthesis",
  manuscript_review: "manuscript_review",
  journal_fit_review: "journal_fit_review",
};

const ACTIVE_LABELS: Record<StageId, string> = {
  reference_intake: "receiving",
  source_resolution_digest: "resolving",
  source_formula_ledger: "extracting",
  literature_survey: "surveying",
  idea_generation: "generating",
  novelty_context_check: "reviewing",
  idea_confirmation: "selecting",
  research_target_contract: "authoring",
  data_need_check: "assessing",
  data_contract: "authoring",
  data_auto_acquisition: "acquiring",
  data_intake_validation: "validating",
  derivation_plan: "planning",
  derivation_execution: "deriving",
  derivation_review: "reviewing",
  calculation_need_check: "assessing",
  programming_plan: "planning",
  program_data_preparation: "preparing",
  program_execution: "executing",
  computation_review: "reviewing",
  evidence_synthesis: "synthesizing",
  manuscript_draft: "drafting",
  manuscript_review: "reviewing",
  journal_fit_review: "reviewing",
  final_report: "finalizing",
};

const DONE_LABELS: Record<StageId, string> = {
  reference_intake: "received",
  source_resolution_digest: "resolved",
  source_formula_ledger: "extracted",
  literature_survey: "completed",
  idea_generation: "generated",
  novelty_context_check: "reviewed",
  idea_confirmation: "selected",
  research_target_contract: "authored",
  data_need_check: "assessed",
  data_contract: "authored",
  data_auto_acquisition: "acquired",
  data_intake_validation: "validated",
  derivation_plan: "authored",
  derivation_execution: "completed",
  derivation_review: "reviewed",
  calculation_need_check: "assessed",
  programming_plan: "authored",
  program_data_preparation: "prepared",
  program_execution: "completed",
  computation_review: "reviewed",
  evidence_synthesis: "synthesized",
  manuscript_draft: "drafted",
  manuscript_review: "reviewed",
  journal_fit_review: "reviewed",
  final_report: "completed",
};

// Runtime stages are checkpoints, not navigator stages. This map records the latest
// navigator stage that must already have been reached at each durable checkpoint.
const RUNTIME_STAGE_FLOOR: Partial<Record<ResearchWorkflowStage, StageId>> = {
  literature_confirmation: "literature_survey",
  idea_generation_confirmation: "idea_generation",
  idea_check_confirmation: "novelty_context_check",
  idea_confirm_selection: "idea_confirmation",
  idea_scoring_choice: "idea_confirmation",
  user_scoring: "idea_confirmation",
  idea_selection: "idea_confirmation",
  idea_custom_confirmation: "idea_confirmation",
  idea_selected: "idea_confirmation",
  claim_evidence_contract: "research_target_contract",
  data_need_check: "research_target_contract",
  data_contract: "data_need_check",
  data_auto_acquisition: "data_contract",
  data_intake_validation: "data_auto_acquisition",
  plan_feedback_choice: "data_intake_validation",
  plan_user_feedback: "data_intake_validation",
  plan_selection: "derivation_plan",
  plan_custom_confirmation: "data_intake_validation",
  plan_selected: "derivation_plan",
  derivation_review: "derivation_execution",
  derivation_feedback_choice: "derivation_execution",
  derivation_user_feedback: "derivation_execution",
  data_feedback_choice: "data_intake_validation",
  data_revision: "data_intake_validation",
  data_user_feedback: "data_intake_validation",
  calculation_need_check: "derivation_review",
  program_plan_feedback_choice: "calculation_need_check",
  program_plan_user_feedback: "calculation_need_check",
  program_data_preparation: "programming_plan",
  program_feedback_choice: "program_data_preparation",
  program_user_feedback: "program_data_preparation",
  program_scoring_choice: "program_data_preparation",
  program_user_scoring: "program_data_preparation",
  computation_review: "program_execution",
  evidence_ledger: "computation_review",
  claim_reconciliation: "computation_review",
  manuscript_draft: "evidence_synthesis",
  manuscript_review: "manuscript_draft",
  journal_fit_review: "manuscript_review",
  paper_feedback_choice: "journal_fit_review",
  paper_user_feedback: "journal_fit_review",
  paper_scoring_choice: "journal_fit_review",
  paper_user_scoring: "journal_fit_review",
  export_complete: "final_report",
  final_report: "final_report",
};

const ROUTE_STAGE: Record<string, StageId> = {
  "reference intake": "reference_intake",
  "source resolution": "source_resolution_digest",
  "source digest": "source_resolution_digest",
  "source resolution source digest": "source_resolution_digest",
  "source formula ledger": "source_formula_ledger",
  "literature survey": "literature_survey",
  "idea generation": "idea_generation",
  "novelty context check": "novelty_context_check",
  "idea selection": "idea_confirmation",
  "idea confirmation": "idea_confirmation",
  "research contract": "research_target_contract",
  "research target contract": "research_target_contract",
  "publication viability gate": "research_target_contract",
  "claim evidence contract": "research_target_contract",
  "data need check": "data_need_check",
  "data contract": "data_contract",
  "data auto acquisition": "data_auto_acquisition",
  "data intake validation": "data_intake_validation",
  "derivation plan": "derivation_plan",
  "research plan": "derivation_plan",
  "derivation execution": "derivation_execution",
  "derivation review": "derivation_review",
  "calculation need check": "calculation_need_check",
  "programming plan": "programming_plan",
  "program data preparation": "program_data_preparation",
  "code generation": "program_execution",
  "program execution": "program_execution",
  figures: "program_execution",
  "computation review": "computation_review",
  "evidence synthesis": "evidence_synthesis",
  "evidence ledger": "evidence_synthesis",
  "claim reconciliation": "evidence_synthesis",
  "manuscript draft": "manuscript_draft",
  "manuscript review": "manuscript_review",
  "journal fit review": "journal_fit_review",
  "final report": "final_report",
};

function stageIndex(stageId: StageId): number {
  return STAGE_IDS.indexOf(stageId);
}

function normalizeRoute(value: string): string {
  return value
    .trim()
    .replace(/[`*_#>]+/g, "")
    .replace(/[\s_/-]+/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function routeStage(value?: string): StageId | null {
  return value ? ROUTE_STAGE[normalizeRoute(value)] ?? null : null;
}

function hasSource(session: ResearchSession): boolean {
  return session.documents.some((document) => !["csv", "tsv", "data"].includes(document.fileType ?? ""));
}

type SourcePrerequisiteStageId =
  | "reference_intake"
  | "source_resolution_digest"
  | "source_formula_ledger"
  | "literature_survey";

interface SourcePrerequisiteProgress {
  completedIndex: number;
  missingStageId?: SourcePrerequisiteStageId;
  missingStageHasNonArtifactEvidence: boolean;
  laterEvidenceStageIds: SourcePrerequisiteStageId[];
}

function hasAnyArtifactPath(...paths: Array<string | null | undefined>): boolean {
  return paths.some((candidate) => Boolean(candidate?.trim()));
}

function hasCompleteArtifactSet(...paths: Array<string | null | undefined>): boolean {
  return paths.every((candidate) => Boolean(candidate?.trim()));
}

// Source is a strict prerequisite chain. Durable stage artifacts, rather than a
// later runtime checkpoint or an in-memory summary/reference, complete each
// stage. This prevents a later Source artifact from concealing an earlier gap.
function sourcePrerequisiteProgress(session: ResearchSession): SourcePrerequisiteProgress {
  const workflow = session.workflow;
  const sourceDigestPaths = [
    workflow.sourceDigestMarkdownPath,
    workflow.sourceDigestJsonPath,
    workflow.sourceDigestPdfPath,
  ] as const;
  const sourceFormulaLedgerPaths = [
    workflow.sourceFormulaLedgerMarkdownPath,
    workflow.sourceFormulaLedgerJsonPath,
    workflow.sourceFormulaLedgerPath,
  ] as const;
  const literatureSurveyPaths = [
    workflow.literatureSurveyMarkdownPath,
    workflow.literatureSurveyJsonPath,
    workflow.literatureSurveyPdfPath,
  ] as const;
  const sourceDigestArtifactExists = hasCompleteArtifactSet(...sourceDigestPaths);
  const sourceFormulaLedgerArtifactExists = hasCompleteArtifactSet(...sourceFormulaLedgerPaths);
  const literatureSurveyArtifactExists = hasCompleteArtifactSet(...literatureSurveyPaths);
  const stages: Array<{
    id: SourcePrerequisiteStageId;
    artifactExists: boolean;
    evidenceExists: boolean;
  }> = [
    {
      id: "reference_intake",
      artifactExists: hasSource(session),
      evidenceExists: hasSource(session),
    },
    {
      id: "source_resolution_digest",
      artifactExists: sourceDigestArtifactExists,
      evidenceExists: hasAnyArtifactPath(...sourceDigestPaths) || Boolean(workflow.topicSummary?.trim()),
    },
    {
      id: "source_formula_ledger",
      artifactExists: sourceFormulaLedgerArtifactExists,
      evidenceExists: hasAnyArtifactPath(...sourceFormulaLedgerPaths),
    },
    {
      id: "literature_survey",
      artifactExists: literatureSurveyArtifactExists,
      evidenceExists: hasAnyArtifactPath(...literatureSurveyPaths) || workflow.literatureReferences.length > 0,
    },
  ];

  const missingIndex = stages.findIndex((stage) => !stage.artifactExists);
  if (missingIndex < 0) {
    return {
      completedIndex: stageIndex("literature_survey"),
      missingStageHasNonArtifactEvidence: false,
      laterEvidenceStageIds: [],
    };
  }

  return {
    completedIndex: missingIndex === 0 ? -1 : stageIndex(stages[missingIndex - 1].id),
    missingStageId: stages[missingIndex].id,
    missingStageHasNonArtifactEvidence: stages[missingIndex].evidenceExists,
    laterEvidenceStageIds: stages
      .slice(missingIndex + 1)
      .filter((stage) => stage.evidenceExists)
      .map((stage) => stage.id),
  };
}

function dataAutoAcquisitionRequired(session: ResearchSession): boolean {
  return dataNeedCheckRequiresAutoAcquisition(
    session.workflow.dataNeedCheck,
    session.workflow.claimEvidenceContract,
    Boolean(session.externalDataAcquisitionEnabled),
  );
}

function computationPassed(session: ResearchSession): boolean {
  return session.workflow.computationReview?.status === "passed";
}

function programExecutionCompleted(session: ResearchSession): boolean {
  const workflow = session.workflow;
  return (
    workflow.programRun?.status === "completed" ||
    ["execution_complete", "research_pass", "passed"].includes(workflow.programCheck?.status ?? "")
  );
}

function progressCap(session: ResearchSession): StageId | null {
  const workflow = session.workflow;
  const runtimeStage = workflow.stage;

  if (runtimeStage === "idea_generation_confirmation" && !workflow.noveltyContextCheckPath) return "idea_generation";
  if (runtimeStage === "idea_check_confirmation" && !workflow.selectedIdeaId && !workflow.researchTargetContractPath) return "novelty_context_check";
  if (runtimeStage === "idea_confirm_selection" && !workflow.researchTargetContractPath) return "idea_confirmation";
  if (runtimeStage === "idea_selected" && workflow.researchTargetContractPath && !workflow.claimEvidenceContractPath) return "research_target_contract";
  if (runtimeStage === "data_contract" && !workflow.dataContractPath) return "data_need_check";
  if (runtimeStage === "data_auto_acquisition" && !workflow.dataAutoAcquisitionPath && !workflow.dataAutoAcquisition) return "data_contract";
  if (runtimeStage === "data_intake_validation" && !workflow.dataIntakeValidationPath && !workflow.dataIntakeValidation) return "data_auto_acquisition";

  if (!workflow.researchTargetContractPath && !workflow.selectedIdeaId) {
    if (workflow.noveltyContextCheckPath) return "novelty_context_check";
    if (workflow.ideas.length) return "idea_generation";
  }
  if (workflow.researchTargetContractPath && !workflow.claimEvidenceContractPath && !workflow.claimEvidenceContract) return "research_target_contract";
  if ((workflow.claimEvidenceContractPath || workflow.claimEvidenceContract) && !workflow.dataNeedCheckPath && !workflow.dataNeedCheck) return "research_target_contract";
  if ((workflow.dataNeedCheckPath || workflow.dataNeedCheck) && !workflow.dataContractPath) return "data_need_check";
  if (workflow.dataContractPath && !workflow.dataAutoAcquisitionPath && !workflow.dataIntakeValidationPath) return "data_contract";
  if ((workflow.dataAutoAcquisitionPath || workflow.dataAutoAcquisition) && !workflow.dataIntakeValidationPath && !workflow.dataIntakeValidation) return "data_auto_acquisition";
  if ((workflow.dataIntakeValidationPath || workflow.dataIntakeValidation) && !workflow.plans.length && !workflow.selectedPlanId) return "data_intake_validation";
  if (runtimeStage === "plan_selection" && (workflow.plans.length || workflow.selectedPlanId)) return "derivation_plan";
  if (
    workflow.selectedPlanId &&
    !workflow.derivations.length &&
    !workflow.topDerivationId &&
    runtimeStage === "plan_selected"
  ) {
    return "derivation_plan";
  }
  if (["program_plan_feedback_choice", "program_plan_user_feedback"].includes(runtimeStage)) return "programming_plan";
  if (runtimeStage === "program_data_preparation") return "program_data_preparation";
  if (["program_feedback_choice", "program_user_feedback", "program_scoring_choice", "program_user_scoring"].includes(runtimeStage)) {
    return workflow.programs.length || workflow.topProgramId
      ? "program_execution"
      : "program_data_preparation";
  }
  if (runtimeStage === "computation_review" && !computationPassed(session)) {
    return "program_execution";
  }
  if (workflow.computationReview && !computationPassed(session)) {
    return "program_execution";
  }
  return null;
}

function pendingRepairStage(session: ResearchSession): StageId | null {
  const workflow = session.workflow;
  if (workflow.activeRepairPacket?.status === "active") {
    return routeStage(workflow.activeRepairPacket.targetRoute) ?? routeStage(workflow.activeRepairPacket.targetStage);
  }
  if (workflow.derivationPlanRepairPending) return "derivation_plan";
  if (workflow.manuscriptDraftRepairPending) return "manuscript_draft";
  if (workflow.programGenerationUpstreamRepairArtifact && workflow.programGenerationUpstreamRepairRoute) {
    return routeStage(workflow.programGenerationUpstreamRepairRoute);
  }
  return null;
}

function runningStage(session: ResearchSession): StageId | null {
  const workflow = session.workflow;
  const run = workflow.generationRun;
  if (run?.status === "running") {
    switch (run.kind) {
      case "topic": return "source_resolution_digest";
      case "literature": return "literature_survey";
      case "idea_generation":
      case "idea": return "idea_generation";
      case "idea_check": return "novelty_context_check";
      case "idea_confirm": return "idea_confirmation";
      case "research_target_contract": return "research_target_contract";
      case "claim_evidence_contract": return "research_target_contract";
      case "data_need_check": return "data_need_check";
      case "data_contract": return "data_contract";
      case "data_auto_acquisition": return "data_auto_acquisition";
      case "data_intake_validation": return "data_intake_validation";
      case "plan": return "derivation_plan";
      case "derivation": return "derivation_execution";
      case "derivation_review": return "derivation_review";
      case "calculation_need_check": return "calculation_need_check";
      case "program_plan": return "programming_plan";
      case "program": return "program_execution";
      case "computation_review": return "computation_review";
      case "evidence_ledger":
      case "claim_reconciliation": return "evidence_synthesis";
      case "manuscript_draft": return "manuscript_draft";
      case "manuscript_review": return "manuscript_review";
      case "journal_fit_review":
      case "export": return "journal_fit_review";
      case "final_report": return "final_report";
    }
  }
  if (workflow.programRun?.status === "running") {
    return "program_execution";
  }
  if (workflow.paperRun?.status === "running") return "manuscript_draft";
  return null;
}

function failedReviewCheckpointStage(session: ResearchSession): StageId | null {
  const workflow = session.workflow;
  const run = workflow.generationRun;
  if (run?.status !== "completed" || !run.issues?.length) {
    return null;
  }

  const reviewStageByRunKind: Partial<Record<typeof run.kind, StageId>> = {
    derivation_review: "derivation_review",
    computation_review: "computation_review",
    manuscript_review: "manuscript_review",
    journal_fit_review: "journal_fit_review",
  };
  const reviewStage = reviewStageByRunKind[run.kind];
  if (!reviewStage) {
    return null;
  }

  // A failed review remains the current gate until the next operator turn
  // executes its API-authored route. This is workflow-state projection only:
  // the API already authored the verdict and the local navigator does not
  // reinterpret the scientific issues.
  return workflow.stage === reviewStage ? reviewStage : null;
}

function isProgramFigurePath(value?: string | null): boolean {
  const normalized = String(value ?? "").replace(/\\/g, "/");
  if (!normalized || ["*", "?", "[", "]", "{", "}", "!"].some((token) => normalized.includes(token))) return false;
  const fileName = normalized.split("/").filter(Boolean).pop()?.toLowerCase() ?? "";
  if (!/\.pdf$/i.test(fileName)) return false;
  if (/(?:^|\/)figures?\//i.test(normalized)) return true;
  if (/(?:report|review|ledger|contract|summary|manifest|diagnostic_report|calculation_diagnostic_report)/i.test(fileName)) return false;
  return /(?:^fig(?:ure)?|[_-]fig(?:ure)?|plot|chart|residual|curve)/i.test(fileName);
}

// The program that actually executed takes precedence over topProgramId when the two
// disagree (a stale selection must not judge another program's declared outputs).
function figureAuthorityProgram(workflow: ResearchSession["workflow"]) {
  return (
    workflow.programs.find((entry) => entry.id === (workflow.programRun as { programId?: string } | undefined)?.programId) ??
    workflow.programs.find((entry) => entry.id === workflow.topProgramId) ??
    [...workflow.programs].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99))[0]
  );
}

function programFigurePaths(session: ResearchSession): string[] {
  const workflow = session.workflow;
  const topProgram = figureAuthorityProgram(workflow);
  // A generated PDF the top program explicitly declared as an output is a figure
  // contract (the same declaration expectsFigures trusts); the filename heuristic
  // must not veto it.
  const declaredPdfKeys = (topProgram?.outputs ?? [])
    .map((value) => String(value ?? "").trim().replace(/\\/g, "/").toLowerCase())
    .filter((value) => /\.pdf$/.test(value));
  const declaredHits = (workflow.programRun?.generatedFiles ?? []).filter((candidate) => {
    const key = String(candidate ?? "").trim().replace(/\\/g, "/").toLowerCase();
    if (!/\.pdf$/.test(key)) return false;
    const fileName = key.split("/").filter(Boolean).pop() ?? "";
    if (/(?:report|review|ledger|contract|summary|manifest|diagnostic_report|calculation_diagnostic_report)/i.test(fileName)) return false;
    return declaredPdfKeys.some((declared) =>
      declared === key || declared.endsWith(`/${key}`) || key.endsWith(`/${declared}`));
  });
  const candidates = [
    ...declaredHits,
    ...[
      ...(workflow.programRun?.generatedFiles ?? []),
      ...(workflow.manuscriptFigurePaths ?? []),
    ].filter(isProgramFigurePath),
  ];
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const basename = candidate.replace(/^.*[\\/]/, "").toLowerCase();
    if (seen.has(basename)) return false;
    seen.add(basename);
    return true;
  });
}

function expectsFigures(session: ResearchSession): boolean {
  const workflow = session.workflow;
  const topProgram = figureAuthorityProgram(workflow);
  const topDerivation = workflow.derivations.find((entry) => entry.id === workflow.topDerivationId) ??
    [...workflow.derivations].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99))[0];
  return [...(topProgram?.outputs ?? []), ...(topDerivation?.figurePlan ?? [])].some((value) => /\.pdf(?:\b|$)/i.test(String(value ?? "")));
}

function skippedStage(session: ResearchSession, stageId: StageId): boolean {
  const workflow = session.workflow;
  if (
    workflow.calculationNeedCheck?.status === "no_calculation_required" &&
    NO_CALCULATION_PROGRAM_STAGE_IDS.has(stageId)
  ) {
    return true;
  }
  if (stageId === "data_auto_acquisition") {
    const dataContractReached = Boolean(workflow.dataContractPath);
    return (
      dataContractReached &&
      !dataAutoAcquisitionRequired(session) &&
      !workflow.dataAutoAcquisitionPath &&
      !workflow.dataAutoAcquisition
    );
  }
  return false;
}

function completedIndex(session: ResearchSession): number {
  const workflow = session.workflow;
  const sourceProgress = sourcePrerequisiteProgress(session);
  let completed = hasSource(session) ? stageIndex("reference_intake") : -1;
  const mark = (stageId: StageId, condition: unknown) => {
    if (condition) completed = Math.max(completed, stageIndex(stageId));
  };

  mark("source_resolution_digest", sourceProgress.completedIndex >= stageIndex("source_resolution_digest"));
  mark("source_formula_ledger", sourceProgress.completedIndex >= stageIndex("source_formula_ledger"));
  mark("literature_survey", sourceProgress.completedIndex >= stageIndex("literature_survey"));
  mark("idea_generation", workflow.ideas.length);
  const checkedLedgerStatuses = new Set(["prior_art_passed", "prior_art_unverified", "prior_art_provisional", "prior_art_rejected"]);
  mark(
    "novelty_context_check",
    !workflow.researchTargetNoveltyCheckRequired &&
      (
        workflow.noveltyContextCheckPath ||
        workflow.ideaLedger.some((entry) => checkedLedgerStatuses.has(entry.status))
      ),
  );
  mark("idea_confirmation", workflow.selectedIdeaId || workflow.researchTargetContractPath);
  mark(
    "research_target_contract",
    workflow.researchTargetContractPath && (workflow.claimEvidenceContractPath || workflow.claimEvidenceContract),
  );
  mark("data_need_check", workflow.dataNeedCheckPath || workflow.dataNeedCheck);
  mark("data_contract", workflow.dataContractPath);
  mark("data_auto_acquisition", workflow.dataAutoAcquisitionPath || workflow.dataAutoAcquisition);
  mark("data_intake_validation", workflow.dataIntakeValidationPath || workflow.dataIntakeValidation);
  mark("derivation_plan", workflow.plans.length || workflow.selectedPlanId);
  mark("derivation_execution", workflow.derivations.length || workflow.topDerivationId);
  mark("derivation_review", workflow.derivationReviewPath || workflow.stage === "calculation_need_check");
  mark("calculation_need_check", workflow.calculationNeedCheckPath || workflow.calculationNeedCheck);
  mark("programming_plan", workflow.programPlans.length || workflow.topProgramPlanId);
  mark("program_data_preparation", workflow.programDataPreparationPath || workflow.programDataPreparationJsonPath || workflow.programDataBindingManifestPath);

  mark(
    "program_execution",
    workflow.programRun?.status === "completed" ||
      ["execution_complete", "research_pass", "passed"].includes(workflow.programCheck?.status ?? ""),
  );
  mark("computation_review", computationPassed(session) && (workflow.computationReviewPath || workflow.computationReview));
  mark("evidence_synthesis", workflow.claimReconciliationPath || workflow.claimReconciliation);
  mark("manuscript_draft", workflow.manuscriptDraftPath || workflow.manuscriptDraftTexPath);
  mark("manuscript_review", workflow.manuscriptReviewPath || workflow.manuscriptReview);
  mark("journal_fit_review", workflow.journalFitReviewPath || workflow.journalFitReview);
  mark("final_report", workflow.finalReportPath || workflow.finalReport || workflow.stage === "final_report");

  const cap = progressCap(session);
  if (cap) completed = Math.min(completed, stageIndex(cap));
  const floor = RUNTIME_STAGE_FLOOR[workflow.stage];
  if (floor) completed = Math.max(completed, stageIndex(floor));
  const repair = pendingRepairStage(session);
  if (repair) completed = Math.min(completed, stageIndex(repair) - 1);
  // Floors and downstream artifacts may confirm that later work was attempted,
  // but they cannot complete a missing Source prerequisite.
  if (sourceProgress.missingStageId) {
    completed = Math.min(completed, sourceProgress.completedIndex);
  }
  return completed;
}

function runningSubactivityLabel(session: ResearchSession): string | null {
  const run = session.workflow.generationRun;
  if (run?.status !== "running") return null;
  switch (run.activity) {
    case "waiting_for_model": return "waiting for model";
    case "resuming": return "resuming checkpoints";
    case "finalizing": return "finalizing";
    case "paused": return "paused";
    default: return null;
  }
}

function hasDerivationReviewNoEffectiveChangeDecision(session?: ResearchSession | null): boolean {
  const workflow = session?.workflow;
  const decision = workflow?.pendingValidationGateDecision;
  const marker = decision?.noEffectiveChange;
  const packet = workflow?.activeRepairPacket;
  const run = workflow?.generationRun;
  // Presentation only: the engine additionally verifies the immutable snapshot
  // and exact authority bytes before restoring or continuing this narrow route.
  return Boolean(
    decision?.gateId === "derivation_review" && decision.continueStage === "calculation_need_check" &&
    marker && packet?.sourceGateId === "derivation_review" && packet.status === "active" &&
    packet.targetStage === "idea_selected" &&
    packet.derivationReviewContinuationSnapshot?.schemaVersion === "derivation-review-repair-continuation-v1" &&
    packet.repairId === marker.repairId && packet.packetSha256 === marker.packetSha256 &&
    run?.id === marker.runId && run.kind === "research_target_contract" &&
    run.status === "stopped" && Boolean(run.finishedAt) && run.finishedAt === marker.recordedAt,
  );
}

function labelForStatus(
  session: ResearchSession,
  stageId: StageId,
  status: ResearchWorkflowNavigatorStageStatus,
  reason: ResearchWorkflowNavigatorProjection["reason"],
): string {
  const ideaSelection = session.workflow.ideaSelectionContract;
  const constituentCount = Array.isArray(ideaSelection?.constituentIdeaIds)
    ? ideaSelection.constituentIdeaIds.length
    : 0;
  if (status === "failed") {
    const pendingDecision = session.workflow.pendingValidationGateDecision;
    if (stageId === "data_intake_validation" && pendingDecision?.gateId === "data_intake_validation" && pendingDecision.noEffectiveChange) {
      return `paused / no effective change / budget ${pendingDecision.automaticRepairRounds}/${pendingDecision.maxAutomaticRepairRounds} used`;
    }
    if (stageId === "derivation_review" && pendingDecision?.gateId === "derivation_review" && hasDerivationReviewNoEffectiveChangeDecision(session)) {
      return `paused / no effective change / budget ${pendingDecision.automaticRepairRounds}/${pendingDecision.maxAutomaticRepairRounds} used`;
    }
    if (stageId === "data_need_check" && session.workflow.pendingValidationGateDecision?.gateId === "data_need_check") {
      return "needs repair / automatic 1/1 exhausted";
    }
    return stageId === "program_execution" && programExecutionCompleted(session)
      ? "needs figure outputs"
      : "needs repair";
  }
  if (status === "skipped") return "skipped";
  if (status === "upcoming") {
    if (
      stageId === "idea_confirmation" &&
      ideaSelection?.selectionMode === "composite" &&
      session.workflow.researchTargetNoveltyCheckRequired
    ) {
      return `combined ${constituentCount} ideas / awaiting target review`;
    }
    return "waiting";
  }
  if (status === "current") {
    if (stageId === "data_need_check") {
      const hold = dataNeedCheckRoutingHold(session.workflow);
      if (hold) {
        if (hold.kind === "invalid") return "held / route conflict";
        return (session.workflow.validationGateRepairRounds?.data_need_check ?? 0) >= 1
          ? "repair exhausted / automatic 1/1"
          : "repair ready / automatic 0/1";
      }
    }
    if (reason === "running") {
      const subactivityLabel = runningSubactivityLabel(session);
      if (subactivityLabel) return subactivityLabel;
    }
    if (stageId === "computation_review" && session.workflow.computationReview?.status === "needs_repair") {
      return "needs repair";
    }
    if (reason === "waiting_for_source") return "waiting for source";
    if (
      stageId === "idea_confirmation" &&
      ideaSelection?.journalLevelPotential === "regenerate_required"
    ) {
      return "regeneration required";
    }
    if (
      stageId === "novelty_context_check" &&
      ideaSelection?.selectionMode === "composite" &&
      session.workflow.researchTargetNoveltyCheckRequired
    ) {
      return `reviewing combined ${constituentCount}-idea target`;
    }
    if (reason === "checkpoint") return "ready";
    if (reason === "repair") return "repair ready";
    return ACTIVE_LABELS[stageId];
  }
  if (stageId === "data_need_check" && session.workflow.continuedValidationGateIds?.includes("data_need_check")) {
    return "assessed / unresolved caveat";
  }
  if (stageId === "derivation_review" && session.workflow.continuedValidationGateIds?.includes("derivation_review")) {
    return "reviewed / continued with caveat";
  }
  if (stageId === "program_execution") return session.workflow.programRun?.issues?.length ? "completed / issues recorded" : "completed";
  if (stageId === "idea_confirmation" && ideaSelection) {
    if (ideaSelection.journalLevelPotential === "regenerate_required") {
      return "regeneration required";
    }
    return ideaSelection.selectionMode === "composite"
      ? `combined ${constituentCount} ideas`
      : "selected 1 idea";
  }
  return DONE_LABELS[stageId];
}

// A regenerate-required decision is the explicit absence of a scientific
// target. None of the target-rooted authority that invalidateWorkflowAfterResearchTarget
// clears may remain live beside it. Empty arrays/default false values are not
// authority, but any durable artifact, selected downstream object, or active
// target identity is.
const REGENERATE_REQUIRED_FORBIDDEN_AUTHORITY_FIELDS = [
  "selectedIdeaLiteratureCompletedForIdeaId",
  "researchTargetContractPath",
  "researchTargetContractMarkdownPath",
  "researchTargetContractJsonPath",
  "activeResearchTargetTitle",
  "activeResearchTargetSummary",
  "activeResearchTargetSemanticProjection",
  "activeResearchTargetScientificIdentityHash",
  "activeResearchTargetSignature",
  "researchTargetAcceptanceId",
  "activeResearchTargetUsesSelectionCompanionBindings",
  "activeCandidateNoveltyReuseReceipt",
  "activeResearchTargetSemanticSignature",
  "researchTargetNoveltyCheckRequired",
  "researchTargetNoveltyRepairRequired",
  "researchTargetNoveltyCheckedSignature",
  "researchTargetRepairContext",
  "scientificRepairContext",
  "claimEvidenceContract",
  "claimEvidenceContractPath",
  "claimEvidenceContractMarkdownPath",
  "claimEvidenceContractJsonPath",
  "dataNeedCheck",
  "dataNeedCheckPath",
  "dataNeedCheckMarkdownPath",
  "dataNeedCheckJsonPath",
  "dataContractPath",
  "dataContractMarkdownPath",
  "dataContractJsonPath",
  "dataContractCsvPath",
  "dataAutoAcquisition",
  "dataAutoAcquisitionPath",
  "dataAutoAcquisitionMarkdownPath",
  "dataAutoAcquisitionJsonPath",
  "dataAutoAcquisitionCsvPaths",
  "dataAutoAcquisitionRawPaths",
  "dataAutoAcquisitionFetchManifest",
  "dataAutoAcquisitionFetchManifestPath",
  "dataIntakeValidation",
  "dataIntakeValidationPath",
  "dataIntakeValidationMarkdownPath",
  "dataIntakeValidationJsonPath",
  "dataUploadManifest",
  "dataUploadManifestPath",
  "manuscriptClaimSchema",
  "paperEvidence",
  "plans",
  "topPlanIds",
  "selectedPlanId",
  "derivations",
  "topDerivationId",
  "derivationReviewPath",
  "derivationReviewMarkdownPath",
  "derivationReviewJsonPath",
  "derivationAddendumPath",
  "derivationAddendumMarkdownPath",
  "derivationAddendumJsonPath",
  "calculationNeedCheck",
  "calculationNeedCheckPath",
  "calculationNeedCheckMarkdownPath",
  "calculationNeedCheckJsonPath",
  "dataArtifacts",
  "topDataId",
  "programPlans",
  "topProgramPlanId",
  "programPlanningHandoffPath",
  "programPlanningHandoffMarkdownPath",
  "programPlanningHandoffJsonPath",
  "programPlanPath",
  "programPlanMarkdownPath",
  "programPlanJsonPath",
  "programDataPreparationPath",
  "programDataPreparationMarkdownPath",
  "programDataPreparationJsonPath",
  "programDataBindingManifestPath",
  "programs",
  "topProgramId",
  "programExecutionApprovalRequest",
  "programRun",
  "programCheck",
  "computationReview",
  "computationReviewPath",
  "computationReviewMarkdownPath",
  "computationReviewJsonPath",
  "evidenceLedger",
  "evidenceLedgerPath",
  "evidenceLedgerMarkdownPath",
  "evidenceLedgerJsonPath",
  "claimReconciliation",
  "claimReconciliationPath",
  "claimReconciliationMarkdownPath",
  "claimReconciliationJsonPath",
  "papers",
  "topPaperId",
  "manuscriptDraftPath",
  "manuscriptDraftMarkdownPath",
  "manuscriptDraftTexPath",
  "manuscriptDraftJsonPath",
  "manuscriptFigurePaths",
  "manuscriptFigureDisposition",
  "manuscriptReview",
  "manuscriptReviewPath",
  "manuscriptReviewMarkdownPath",
  "manuscriptReviewJsonPath",
  "repairRouter",
  "repairRouterPath",
  "repairRouterMarkdownPath",
  "repairRouterJsonPath",
  "journalFitReview",
  "journalFitReviewPath",
  "journalFitReviewMarkdownPath",
  "journalFitReviewJsonPath",
  "finalReport",
  "finalReportPath",
  "finalReportMarkdownPath",
  "finalReportJsonPath",
  "paperRun",
  "paperCheck",
  "exportGate",
  "exportArtifact",
  "pendingValidationGateDecision",
  "activeManualValidationGateRoute",
  "continuedValidationGateIds",
  "activeRepairPacket",
  "activeRepairPacketPath",
  "activeRepairReceipt",
  "activeRepairReceiptPath",
] as const;

function hasMaterialWorkflowAuthority(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return Boolean(value.trim());
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function ideaSelectionInvariantIssues(session: ResearchSession): string[] {
  const workflow = session.workflow;
  const selection = workflow.ideaSelectionContract;
  if (!selection) return [];

  const issues: string[] = [];
  const selectionRecord = selection as unknown as Record<string, unknown>;
  const constituentIds = Array.isArray(selection.constituentIdeaIds)
    ? selection.constituentIdeaIds
    : [];
  const uniqueConstituentIds = new Set(constituentIds);
  if (selection.journalLevelPotential === "regenerate_required") {
    if (selection.schemaVersion !== "autophysicist-idea-selection-v2") {
      issues.push("regenerate-required Idea Selection must use v2 schema");
    }
    if (selection.selectionMode !== "none") {
      issues.push("regenerate-required Idea Selection must use none mode");
    }
    if (!Array.isArray(selection.constituentIdeaIds) || !Array.isArray(selection.constituents)) {
      issues.push("regenerate-required Idea Selection must use explicit empty constituent arrays");
    } else if (constituentIds.length !== 0 || selection.constituents.length !== 0) {
      issues.push("regenerate-required Idea Selection must not bind constituents");
    }
    if (
      (typeof workflow.selectedIdeaId === "string" && workflow.selectedIdeaId.trim()) ||
      typeof selection.selectedIdeaId !== "string" ||
      selection.selectedIdeaId.trim() ||
      typeof selection.selectedIdeaTitle !== "string" ||
      selection.selectedIdeaTitle.trim()
    ) {
      issues.push("regenerate-required Idea Selection must not bind a selected target");
    }
    if (!Array.isArray(selection.companionSections)) {
      issues.push("regenerate-required Idea Selection must use an explicit empty companionSections array");
    } else if (selection.companionSections.length !== 0) {
      issues.push("regenerate-required Idea Selection must not bind companion sections");
    }
    if (Object.prototype.hasOwnProperty.call(selectionRecord, "consolidatedIdea")) {
      issues.push("regenerate-required Idea Selection must omit consolidatedIdea");
    }
    if (selection.requiresConsolidatedNoveltyRecheck !== false) {
      issues.push("regenerate-required Idea Selection must set requiresConsolidatedNoveltyRecheck=false");
    }
    const integrationMechanism = selectionRecord.loadBearingIntegrationMechanism;
    if (integrationMechanism !== undefined && typeof integrationMechanism !== "string") {
      issues.push("regenerate-required Idea Selection loadBearingIntegrationMechanism must be a string when present");
    } else if (typeof integrationMechanism === "string" && integrationMechanism.trim()) {
      issues.push("regenerate-required Idea Selection must leave loadBearingIntegrationMechanism empty");
    }
    const workflowRecord = workflow as unknown as Record<string, unknown>;
    const staleAuthorityFields = REGENERATE_REQUIRED_FORBIDDEN_AUTHORITY_FIELDS.filter(
      (field) => hasMaterialWorkflowAuthority(workflowRecord[field]),
    );
    if (staleAuthorityFields.length) {
      issues.push(
        `regenerate-required Idea Selection must not coexist with Research Target or downstream authority (${staleAuthorityFields.join(", ")})`,
      );
    }
    return issues;
  }
  if (selection.selectionMode !== "single" && selection.selectionMode !== "composite") {
    issues.push("journal-candidate Idea Selection must use single or composite mode");
    return issues;
  }
  if (constituentIds.length < 1 || constituentIds.length > 3) {
    issues.push(`Idea Selection must bind 1-3 constituents, found ${constituentIds.length}`);
  }
  if (uniqueConstituentIds.size !== constituentIds.length) {
    issues.push("Idea Selection constituent IDs must be unique");
  }

  const ideaIds = new Set(workflow.ideas.map((idea) => idea.id));
  const eligibleLedgerStatuses = new Set(["prior_art_passed", "prior_art_provisional"]);
  for (const constituentId of uniqueConstituentIds) {
    if (!ideaIds.has(constituentId)) {
      issues.push(`Idea Selection constituent ${constituentId} is missing from the candidate board`);
    }
    const hasEligibleNoveltyAssessment = workflow.ideaLedger.some(
      (entry) => entry.ideaId === constituentId && eligibleLedgerStatuses.has(entry.status),
    );
    if (!hasEligibleNoveltyAssessment) {
      issues.push(`Idea Selection constituent ${constituentId} lacks an eligible completed novelty assessment`);
    }
  }

  if (selection.selectionMode === "single") {
    if (constituentIds.length !== 1) {
      issues.push("single Idea Selection must bind exactly one constituent");
    }
    if (selection.consolidatedIdea) {
      issues.push("single Idea Selection must not manufacture a consolidated target");
    }
    if (workflow.selectedIdeaId && workflow.selectedIdeaId !== constituentIds[0]) {
      issues.push("single Idea Selection selectedIdeaId must equal its constituent idea ID");
    }
  } else if (selection.selectionMode === "composite") {
    if (constituentIds.length < 2 || constituentIds.length > 3) {
      issues.push("composite Idea Selection must bind two or three constituents");
    }
    if (!selection.requiresConsolidatedNoveltyRecheck) {
      issues.push("composite Idea Selection must require consolidated-target novelty recheck");
    }
    if (!selection.consolidatedIdea) {
      issues.push("composite Idea Selection is missing its consolidated target");
    } else {
      if (constituentIds.includes(selection.consolidatedIdea.id)) {
        issues.push("composite target ID must be distinct from every constituent idea ID");
      }
      if (workflow.selectedIdeaId && workflow.selectedIdeaId !== selection.consolidatedIdea.id) {
        issues.push("composite Idea Selection selectedIdeaId must identify the consolidated target");
      }
      if (!ideaIds.has(selection.consolidatedIdea.id)) {
        issues.push("composite Idea Selection consolidated target is missing from the workflow idea board");
      }
    }
  }

  if (!workflow.selectedIdeaId && workflow.stage !== "idea_confirm_selection") {
    issues.push("completed Idea Selection contract is missing selectedIdeaId");
  }
  return issues;
}

export function projectWorkflowNavigator(
  session: ResearchSession,
  revision = Math.max(0, Number(session.workflowRevision ?? 0) || 0),
): ResearchWorkflowNavigatorProjection {
  const workflow = session.workflow;
  const sourceAvailable = hasSource(session);
  if (workflow.candidateNoveltyClosure?.status === "closed") {
    // A terminal operational record must not turn historical downstream paths
    // or stage position into completed science or a submission candidate.
    return {
      schemaVersion: "autophysicist-workflow-navigator-projection-v1",
      revision,
      generatedAt: session.updatedAt,
      runtimeStage: workflow.stage,
      badge: "Internally closed / no publishable target",
      reason: "complete",
      stages: STAGES.map((stage) => ({
        id: stage.id,
        ...candidateNoveltyClosureStage(workflow, stage.id, sourceAvailable)!,
      })),
      invariantIssues: [],
    };
  }
  const gateStage = workflow.pendingValidationGateDecision
    ? VALIDATION_GATE_STAGE[workflow.pendingValidationGateDecision.gateId]
    : workflow.noveltyContextRouteRetryRequired
      ? "novelty_context_check"
      : workflow.publicationViabilityRouteRetryRequired
        ? "research_target_contract"
        : null;
  const figureBlocked = programExecutionCompleted(session) && expectsFigures(session) && !programFigurePaths(session).length;
  const activeRunningStage = runningStage(session);
  const failedReviewCheckpoint = failedReviewCheckpointStage(session);
  const activeRepairStage = pendingRepairStage(session);
  const sourceProgress = sourcePrerequisiteProgress(session);
  const completed = completedIndex(session);

  let activeStageId: StageId | undefined;
  let failedStageId: StageId | undefined;
  let reason: ResearchWorkflowNavigatorProjection["reason"] = "checkpoint";
  if (!sourceAvailable) {
    activeStageId = "reference_intake";
    reason = "waiting_for_source";
  } else if (sourceProgress.missingStageId) {
    activeStageId = sourceProgress.missingStageId;
    reason = "checkpoint";
  } else if (gateStage) {
    failedStageId = gateStage;
    activeStageId = gateStage;
    reason = "gate_decision";
  } else if (figureBlocked) {
    failedStageId = "program_execution";
    activeStageId = "program_execution";
    reason = "gate_decision";
  } else if (activeRunningStage) {
    activeStageId = activeRunningStage;
    reason = "running";
  } else if (failedReviewCheckpoint) {
    failedStageId = failedReviewCheckpoint;
    activeStageId = failedReviewCheckpoint;
    reason = "gate_decision";
  } else if (activeRepairStage) {
    activeStageId = activeRepairStage;
    reason = "repair";
  } else if (dataNeedCheckRoutingHold(workflow)) {
    // The completed assessment remains visible until its independent repair or
    // explicit caveated continuation is dispatched. Never project it as a pass.
    activeStageId = "data_need_check";
    reason = "checkpoint";
  } else if (workflow.researchTargetNoveltyCheckRequired) {
    // A revised research target invalidates historical novelty artifacts for
    // navigator purposes until its dedicated recheck has completed.
    activeStageId = "novelty_context_check";
    reason = "checkpoint";
  } else if (completed < STAGES.length - 1) {
    activeStageId = STAGE_IDS.slice(completed + 1).find((stageId) => !skippedStage(session, stageId));
    if (!activeStageId) reason = "complete";
  } else {
    reason = "complete";
  }

  const pivotIndex = activeStageId ? stageIndex(activeStageId) : completed;
  const stages = STAGES.map((stage, index) => {
    let status: ResearchWorkflowNavigatorStageStatus;
    if (failedStageId === stage.id) {
      status = "failed";
    } else if (activeStageId === stage.id) {
      status = "current";
    } else if (skippedStage(session, stage.id)) {
      // A durable upstream decision can make a later stage inapplicable before
      // the active stage reaches it (for example a complete whole-package code
      // strategy skips separate core validation and expansion). Show that fact
      // immediately instead of presenting a known no-op as waiting.
      status = "skipped";
    } else if (index < pivotIndex || (!activeStageId && index <= completed)) {
      status = "done";
    } else {
      status = "upcoming";
    }
    return {
      id: stage.id,
      status,
      statusLabel: labelForStatus(session, stage.id, status, reason),
    };
  });

  const activeLabel = activeStageId
    ? STAGES.find((stage) => stage.id === activeStageId)?.label ?? "Current stage"
    : "Flow complete";
  const badge = workflow.pendingValidationGateDecision
    ? workflow.pendingValidationGateDecision.gateId === "data_intake_validation" && workflow.pendingValidationGateDecision.noEffectiveChange
      ? "Data Intake Validation repair paused / no effective change"
      : workflow.pendingValidationGateDecision.gateId === "derivation_review" && hasDerivationReviewNoEffectiveChangeDecision(session)
        ? "Derivation Review repair paused / no effective change"
      : `${workflow.pendingValidationGateDecision.gateLabel} repair decision`
    : workflow.noveltyContextRouteRetryRequired
      ? "Novelty Context Check route required"
      : workflow.publicationViabilityRouteRetryRequired
        ? "Publication Viability route required"
        : reason === "waiting_for_source"
          ? "Waiting for source"
          : activeLabel;

  const invariantIssues: string[] = [];
  const activeCount = stages.filter((stage) => stage.status === "current" || stage.status === "failed").length;
  if (reason !== "complete" && activeCount !== 1) invariantIssues.push(`expected exactly one active navigator stage, found ${activeCount}`);
  if (reason === "complete" && activeCount !== 0) invariantIssues.push("completed workflow still has an active navigator stage");
  const sourceGapEvidenceStageIds = [
    ...(sourceProgress.missingStageHasNonArtifactEvidence && sourceProgress.missingStageId
      ? [sourceProgress.missingStageId]
      : []),
    ...sourceProgress.laterEvidenceStageIds,
  ];
  if (sourceProgress.missingStageId && sourceGapEvidenceStageIds.length) {
    const missingLabel = STAGES.find((stage) => stage.id === sourceProgress.missingStageId)?.label ?? sourceProgress.missingStageId;
    const evidenceLabels = sourceGapEvidenceStageIds.map(
      (stageId) => STAGES.find((stage) => stage.id === stageId)?.label ?? stageId,
    );
    invariantIssues.push(
      `source prerequisite gap: ${missingLabel} artifact is missing while stage evidence exists for ${evidenceLabels.join(", ")}`,
    );
  }
  if (!sourceAvailable && sourceProgress.laterEvidenceStageIds.length) {
    invariantIssues.push("workflow artifacts exist without a source document");
  }
  invariantIssues.push(...ideaSelectionInvariantIssues(session));

  return {
    schemaVersion: "autophysicist-workflow-navigator-projection-v1",
    revision,
    generatedAt: session.updatedAt,
    runtimeStage: workflow.stage,
    activeStageId,
    nextStageId: activeStageId,
    badge,
    reason,
    stages,
    invariantIssues,
  };
}

export function attachWorkflowNavigatorProjection(
  session: ResearchSession,
  revision = Math.max(0, Number(session.workflowRevision ?? 0) || 0),
): ResearchSession {
  session.workflowRevision = revision;
  session.workflowProjection = projectWorkflowNavigator(session, revision);
  return session;
}
