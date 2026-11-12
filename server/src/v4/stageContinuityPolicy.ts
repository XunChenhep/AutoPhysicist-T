import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

export const STAGE_CONTINUITY_POLICY = Object.freeze(WORKFLOW_DEFINITION.stageContinuityPolicy);
export const STAGE_CONTINUITY_BINDING = Object.freeze({ version: STAGE_CONTINUITY_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(STAGE_CONTINUITY_POLICY)).digest("hex") });
export const validStageContinuityPolicy = (value: unknown) => value === undefined || isDeepStrictEqual(value, STAGE_CONTINUITY_BINDING);
export function hasStageContinuityPolicy(value: { stageContinuityPolicy?: unknown }): boolean {
  if (!validStageContinuityPolicy(value.stageContinuityPolicy)) throw new TypeError("Unknown stage continuity policy; no implicit migration.");
  return value.stageContinuityPolicy !== undefined;
}
