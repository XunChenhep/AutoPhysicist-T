import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import type {
  ResearchFinalReportArtifact,
  ResearchFinalReportStageSummaryEntry,
  ResearchJournalFitReviewArtifact,
  ResearchWorkflowDegradedArtifactRunRecord,
  ResearchWorkflowNavigatorProjection,
} from "../types.js";

export interface FinalReportWorkflowStatusSnapshot {
  runtimeStage: string;
  completedStages: string[];
  skippedStages: string[];
  stageSummary: ResearchFinalReportStageSummaryEntry[];
  invariantIssues: string[];
  /**
   * Committed generation runs that ran with the degraded-artifact directive armed, copied
   * verbatim from the workflow state (fixed key: an empty list states that none did).
   * Mechanical provenance only; it is never echoed back by the API.
   */
  degradedArtifactRuns: ResearchWorkflowDegradedArtifactRunRecord[];
}

function normalizeString(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map(normalizeString).filter(Boolean);
}

export function buildFinalReportWorkflowStatusSnapshot(
  projection: ResearchWorkflowNavigatorProjection,
  journalFitCompleted: boolean,
  degradedArtifactRuns: ReadonlyArray<ResearchWorkflowDegradedArtifactRunRecord> = [],
): FinalReportWorkflowStatusSnapshot {
  const projectedById = new Map(projection.stages.map((entry) => [entry.id, entry]));
  const stageSummary: ResearchFinalReportStageSummaryEntry[] = [];

  for (const definition of WORKFLOW_DEFINITION.navigatorStages) {
    const projected = projectedById.get(definition.id);
    if (definition.id === "final_report") {
      stageSummary.push({
        id: definition.id,
        label: definition.label,
        status: "completed",
        statusLabel: "completed",
      });
      continue;
    }
    if (definition.id === "journal_fit_review" && journalFitCompleted) {
      stageSummary.push({
        id: definition.id,
        label: definition.label,
        status: "completed",
        statusLabel: projected?.statusLabel || "reviewed",
      });
      continue;
    }
    if (projected?.status === "done") {
      stageSummary.push({
        id: definition.id,
        label: definition.label,
        status: "completed",
        statusLabel: projected.statusLabel,
      });
      continue;
    }
    if (projected?.status === "skipped") {
      stageSummary.push({
        id: definition.id,
        label: definition.label,
        status: "skipped",
        statusLabel: projected.statusLabel,
      });
    }
  }

  return {
    runtimeStage: "final_report",
    completedStages: stageSummary
      .filter((entry) => entry.status === "completed")
      .map((entry) => entry.label),
    skippedStages: stageSummary
      .filter((entry) => entry.status === "skipped")
      .map((entry) => entry.label),
    stageSummary,
    invariantIssues: [...projection.invariantIssues],
    degradedArtifactRuns: degradedArtifactRuns.map((entry) => ({ ...entry })),
  };
}

export function expectedFinalReportAchievedLevel(
  journalFitReview: ResearchJournalFitReviewArtifact,
): ResearchFinalReportArtifact["achievedLevel"] {
  return journalFitReview.allowedJournalSubmission === true
    ? "journal_ready"
    : journalFitReview.allowedArxivExport === true
      ? "arxiv_ready"
      : "internal_only";
}

export function validateFinalReportAuthorityEcho(
  artifact: Record<string, unknown>,
  journalFitReview: ResearchJournalFitReviewArtifact,
): string[] {
  const issues: string[] = [];
  const expectedLevel = expectedFinalReportAchievedLevel(journalFitReview);
  const expectedContract = journalFitReview.contractAlignmentStatus;
  const expectedImplementation = journalFitReview.implementationValidityStatus;
  const expectedContribution = journalFitReview.scientificContributionReadiness;
  const expectedBlockers = normalizeStringArray(journalFitReview.submissionBlockers);

  if (normalizeString(artifact.achievedLevel).toLowerCase() !== expectedLevel) {
    issues.push(`achievedLevel must copy Journal-Fit Review value ${expectedLevel}.`);
  }
  if (!expectedContract) {
    issues.push("Journal-Fit Review is missing contractAlignmentStatus.");
  } else if (normalizeString(artifact.contractAlignmentStatus).toLowerCase() !== expectedContract) {
    issues.push(`contractAlignmentStatus must copy Journal-Fit Review value ${expectedContract}.`);
  }
  if (!expectedImplementation) {
    issues.push("Journal-Fit Review is missing implementationValidityStatus.");
  } else if (normalizeString(artifact.implementationValidityStatus).toLowerCase() !== expectedImplementation) {
    issues.push(`implementationValidityStatus must copy Journal-Fit Review value ${expectedImplementation}.`);
  }
  if (!expectedContribution) {
    issues.push("Journal-Fit Review is missing scientificContributionReadiness.");
  } else if (normalizeString(artifact.scientificContributionReadiness).toLowerCase() !== expectedContribution) {
    issues.push(
      `scientificContributionReadiness must copy Journal-Fit Review value ${expectedContribution}.`,
    );
  }
  if (JSON.stringify(normalizeStringArray(artifact.submissionBlockers)) !== JSON.stringify(expectedBlockers)) {
    issues.push("submissionBlockers must copy the complete ordered Journal-Fit Review blocker list.");
  }
  return issues;
}

export function validateFinalReportStageEcho(
  artifact: Record<string, unknown>,
  snapshot: FinalReportWorkflowStatusSnapshot,
): string[] {
  const issues: string[] = [];
  if (JSON.stringify(normalizeStringArray(artifact.completedStages)) !== JSON.stringify(snapshot.completedStages)) {
    issues.push("completedStages must copy the canonical workflow status snapshot exactly.");
  }
  if (JSON.stringify(normalizeStringArray(artifact.skippedStages)) !== JSON.stringify(snapshot.skippedStages)) {
    issues.push("skippedStages must copy the canonical workflow status snapshot exactly.");
  }

  const rawSummary = Array.isArray(artifact.workflowStageSummary) ? artifact.workflowStageSummary : [];
  const normalizedSummary = rawSummary.map((entry) => {
    const record = entry && typeof entry === "object" && !Array.isArray(entry)
      ? entry as Record<string, unknown>
      : {};
    return {
      id: normalizeString(record.id),
      label: normalizeString(record.label),
      status: normalizeString(record.status),
      statusLabel: normalizeString(record.statusLabel),
    };
  });
  if (JSON.stringify(normalizedSummary) !== JSON.stringify(snapshot.stageSummary)) {
    issues.push("workflowStageSummary must copy the canonical workflow status snapshot exactly.");
  }
  return issues;
}

export function validateFinalReportCompletionStatus(
  artifact: Record<string, unknown>,
  canonicalWarningsExist: boolean,
): string[] {
  const expectedStatus = canonicalWarningsExist ? "completed_with_warnings" : "completed";
  return normalizeString(artifact.status).toLowerCase() === expectedStatus
    ? []
    : [`status must be ${expectedStatus} for the canonical warning state.`];
}

export interface FinalReportEngineEchoInput {
  // Absent when the run never produced a Journal-Fit Review (or an operator-forced
  // diagnostic traversal voided it): then no artifact establishes a submission level.
  journalFitReview?: ResearchJournalFitReviewArtifact;
  workflowStatusSnapshot: FinalReportWorkflowStatusSnapshot;
  canonicalWarningsExist: boolean;
}

/**
 * The Final Report echo values the engine already holds. One resolver serves the
 * pre-validation materialization hook and the save path, so the two can never disagree on
 * which value a field must carry. The three review judgments and the blocker list are
 * present only when a Journal-Fit Review exists: without it they are API-authored.
 */
export interface FinalReportEngineEchoFields {
  status: ResearchFinalReportArtifact["status"];
  achievedLevel: ResearchFinalReportArtifact["achievedLevel"];
  contractAlignmentStatus?: ResearchFinalReportArtifact["contractAlignmentStatus"];
  implementationValidityStatus?: ResearchFinalReportArtifact["implementationValidityStatus"];
  scientificContributionReadiness?: ResearchFinalReportArtifact["scientificContributionReadiness"];
  submissionBlockers?: string[];
  completedStages: string[];
  skippedStages: string[];
  workflowStageSummary: ResearchFinalReportStageSummaryEntry[];
}

export function resolveFinalReportEngineEchoFields(
  input: FinalReportEngineEchoInput,
): FinalReportEngineEchoFields {
  const { journalFitReview, workflowStatusSnapshot } = input;
  return {
    status: input.canonicalWarningsExist ? "completed_with_warnings" : "completed",
    achievedLevel: journalFitReview ? expectedFinalReportAchievedLevel(journalFitReview) : "internal_only",
    ...(journalFitReview
      ? {
          contractAlignmentStatus: journalFitReview.contractAlignmentStatus,
          implementationValidityStatus: journalFitReview.implementationValidityStatus,
          scientificContributionReadiness: journalFitReview.scientificContributionReadiness,
          submissionBlockers: [...(journalFitReview.submissionBlockers ?? [])],
        }
      : {}),
    completedStages: [...workflowStatusSnapshot.completedStages],
    skippedStages: [...workflowStatusSnapshot.skippedStages],
    workflowStageSummary: workflowStatusSnapshot.stageSummary.map((entry) => ({ ...entry })),
  };
}

const FINAL_REPORT_ECHO_ENUMERATION_FIELDS = [
  "achievedLevel",
  "contractAlignmentStatus",
  "implementationValidityStatus",
  "scientificContributionReadiness",
] as const;

/**
 * Engine-injected echo fields for the Final Report (materializeArtifactJson hook).
 * - status and the three operational lists (completedStages, skippedStages,
 *   workflowStageSummary) are unconditionally set to the engine values; with a Journal-Fit
 *   Review the ordered submissionBlockers list is as well.
 * - the four review enumerations (achievedLevel, contractAlignmentStatus,
 *   implementationValidityStatus, scientificContributionReadiness) are injected ONLY when
 *   the API left them missing or empty; a value the API wrote that differs from the
 *   authority is left as authored so the validator's defect (a disagreement between the
 *   report and the review) is surfaced for repair instead of silently overwritten.
 *   Without a Journal-Fit Review only achievedLevel=internal_only can be echoed.
 * No defect is emitted here.
 */
export function materializeFinalReportArtifactJson(
  artifactJson: Record<string, unknown>,
  echo: FinalReportEngineEchoFields,
): { artifactJson: Record<string, unknown>; issues: string[] } {
  const accepted = structuredClone(artifactJson);
  accepted.status = echo.status;
  accepted.completedStages = [...echo.completedStages];
  accepted.skippedStages = [...echo.skippedStages];
  accepted.workflowStageSummary = echo.workflowStageSummary.map((entry) => ({ ...entry }));
  if (echo.submissionBlockers) {
    accepted.submissionBlockers = [...echo.submissionBlockers];
  }
  for (const field of FINAL_REPORT_ECHO_ENUMERATION_FIELDS) {
    const expected = echo[field];
    if (!expected) continue;
    if (!normalizeString(accepted[field])) {
      accepted[field] = expected;
    }
  }
  return { artifactJson: accepted, issues: [] };
}
