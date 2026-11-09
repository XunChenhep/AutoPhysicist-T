// The only module of the lightweight flow that reads the frozen workflow definition.
// It takes the 25 navigator stages (id, label, phase) and the navigator phases (id, label);
// nothing else from that definition is used by the lightweight flow.
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

export type StageId = typeof WORKFLOW_DEFINITION.navigatorStages[number]["id"];
export type PhaseId = typeof WORKFLOW_DEFINITION.navigatorPhases[number]["id"];

export interface LightweightStage { readonly id: StageId; readonly label: string; readonly phase: PhaseId }
export interface LightweightPhase { readonly id: PhaseId; readonly label: string }

export const LIGHTWEIGHT_STAGES: readonly LightweightStage[] = Object.freeze(
  WORKFLOW_DEFINITION.navigatorStages.map(stage => Object.freeze({ id: stage.id, label: stage.label, phase: stage.phase })),
);

export const LIGHTWEIGHT_PHASES: readonly LightweightPhase[] = Object.freeze(
  WORKFLOW_DEFINITION.navigatorPhases.map(phase => Object.freeze({ id: phase.id, label: phase.label })),
);

const STAGE_IDS: readonly string[] = LIGHTWEIGHT_STAGES.map(stage => stage.id);

export function isStageId(value: unknown): value is StageId {
  return typeof value === "string" && STAGE_IDS.includes(value);
}

/** Zero-based navigator position; throws for an unknown id. */
export function stageIndex(stageId: StageId): number {
  const index = STAGE_IDS.indexOf(stageId);
  if (index < 0) throw new Error(`Unknown navigator stage: ${String(stageId)}`);
  return index;
}

export function stageLabel(stageId: StageId): string { return LIGHTWEIGHT_STAGES[stageIndex(stageId)].label; }

/** Task-relative directory of a stage's delivery, e.g. stages/01-reference_intake. */
export function stageDirectory(stageId: StageId): string {
  return `stages/${String(stageIndex(stageId) + 1).padStart(2, "0")}-${stageId}`;
}

/**
 * M11a (charter 7; implementation plan M11a item 3): the stages whose requests carry the records summary: Derivation
 * Review, Computation Review, Evidence Synthesis, the three manuscript stages and Final Report. The requests of every
 * other stage name the local records by path.
 */
export const RECORDS_SUMMARY_STAGES: readonly StageId[] = Object.freeze(["derivation_review", "computation_review", "evidence_synthesis",
  "manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"] satisfies StageId[]);
export const carriesRecordsSummary = (stageId: StageId): boolean => RECORDS_SUMMARY_STAGES.includes(stageId);
