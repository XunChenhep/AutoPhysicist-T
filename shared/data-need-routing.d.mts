export interface DataNeedCheckRoutingInput {
  overallStatus: string;
  recommendedNextStage?: string;
  inputs?: unknown[];
}
export type DataNeedCheckContinuation =
  | { kind: "forward"; stage: "data_contract" | "plan" }
  | { kind: "upstream_hold"; recommendedNextStage: "Research Contract" | "Idea Generation" }
  | { kind: "invalid"; issue: string };
export interface DataNeedCheckRoutingWorkflow {
  stage: string;
  dataNeedCheck?: DataNeedCheckRoutingInput | null;
  generationRun?: { status: string };
  validationGateRepairRounds?: Partial<Record<string, number>>;
  pendingValidationGateDecision?: { gateId: string };
  continuedValidationGateIds?: string[];
}
export const DATA_NEED_REPAIR_GATE: Readonly<{
  gateId: "data_need_check";
  label: "Data-Need Check";
  budgetKey: "data_need_check";
  maxAutomaticRepairRounds: 1;
  returnStage: "data_need_check";
  allowedUpstreamRoutes: readonly ["Research Contract", "Idea Generation"];
}>;
export const DATA_NEED_ROUTING_MESSAGES: Readonly<{
  noDataHandoffRequiresEmptyInputs: string;
  emptyInputsRequireNoDataHandoff: string;
  noDataHandoffMustRecommendDerivationPlan: string;
  derivationPlanRequiresNoDataHandoff: string;
}>;
export function resolveDataNeedCheckContinuation(artifact: DataNeedCheckRoutingInput | null | undefined): DataNeedCheckContinuation;
export function dataNeedCheckRoutingHold(workflow: DataNeedCheckRoutingWorkflow | undefined): Exclude<DataNeedCheckContinuation, { kind: "forward" }> | null;
export function dataNeedCheckRoutingControlHint(workflow: DataNeedCheckRoutingWorkflow | undefined): string | null;
