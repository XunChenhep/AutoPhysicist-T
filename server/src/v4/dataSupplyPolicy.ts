import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { MANUAL_RESEARCH_PROTOCOL_ID } from "./manualResearchPolicy.js";
import type { V4Session } from "./types.js";

/** Supply identity and scientific reading are independent, creation-bound responsibilities. */
export const DATA_SUPPLY_POLICY = Object.freeze(WORKFLOW_DEFINITION.dataSupplyPolicy);
export const DATA_SUPPLY_BINDING = Object.freeze({ version: DATA_SUPPLY_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(DATA_SUPPLY_POLICY)).digest("hex") });
/** Exact historical creation binding; old sessions/prepared prompts retain v1 semantics. */
export const LEGACY_DATA_SUPPLY_BINDING = Object.freeze({ version: "4.2.21-data-supply-v1",
  sha256: "0082682a6439cf069a8c3a1c638e61f1794e6f622d04c84196ce0cddb13ade1d" });
export function validDataSupplyPolicy(value: unknown): boolean {
  return value === undefined || isDeepStrictEqual(value, DATA_SUPPLY_BINDING) || isDeepStrictEqual(value, LEGACY_DATA_SUPPLY_BINDING);
}
export function hasDataSupplyPolicy(value: { dataSupplyPolicy?: unknown }): boolean {
  if (!validDataSupplyPolicy(value.dataSupplyPolicy)) throw new TypeError("Unknown data supply policy; no implicit migration.");
  return value.dataSupplyPolicy !== undefined;
}
export function dataReadingCompletionEnabled(value: { dataSupplyPolicy?: unknown; stageId: string }): boolean {
  hasDataSupplyPolicy(value);
  return value.stageId === "data_intake_validation" && isDeepStrictEqual(value.dataSupplyPolicy, DATA_SUPPLY_BINDING);
}
export function validDataSupplySession(session: V4Session): boolean {
  if (!validDataSupplyPolicy(session.dataSupplyPolicy) || session.dataSupplyPolicy !== undefined
    && (session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID || !session.manualProvider)) return false;
  const hold = session.dataStageHold;
  return hold === undefined || !!session.dataSupplyPolicy && !!hold && typeof hold === "object"
    && Object.keys(hold).sort().join() === "at,reason,recovery,schemaVersion,stageId"
    && hold.schemaVersion === "v4-data-stage-hold-v1" && DATA_SUPPLY_STAGES.includes(hold.stageId)
    && hold.stageId === session.stageId && typeof hold.reason === "string" && !!hold.reason.trim()
    && ["retry_preparation", "inspect_technical_failure", "await_retrieval_increment"].includes(hold.recovery)
    && (hold.recovery !== "await_retrieval_increment" || !!session.retrievalIncrementPolicy && !!session.pendingWorkspaceTool)
    && Number.isSafeInteger(hold.at) && hold.at >= session.createdAt && hold.at <= session.lastObservedAt
    && session.status === "paused" && session.forwardOperatorPaused === true && !session.terminal
    && session.activeAttemptId === null && session.activeCommandKey === null;
}
export const DATA_SUPPLY_STAGES: readonly string[] = ["data_need_check", "data_contract", "data_auto_acquisition", "data_intake_validation"];
export function dataSupplyStage(value: { dataSupplyPolicy?: unknown; stageId: string }): boolean {
  return hasDataSupplyPolicy(value) && DATA_SUPPLY_STAGES.includes(value.stageId);
}
export function dataSupplyPolicyForAttempt(session: V4Session): V4Session["dataSupplyPolicy"] {
  if (!validDataSupplySession(session)) throw new TypeError("Invalid data supply policy binding.");
  return session.dataSupplyPolicy ? { ...session.dataSupplyPolicy } : undefined;
}
