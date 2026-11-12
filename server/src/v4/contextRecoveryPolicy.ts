import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

export const CONTEXT_RECOVERY_POLICY = Object.freeze(WORKFLOW_DEFINITION.contextRecoveryPolicy);
export const CONTEXT_RECOVERY_BINDING = Object.freeze({ version: CONTEXT_RECOVERY_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(CONTEXT_RECOVERY_POLICY)).digest("hex") });
export function validContextRecoveryPolicy(value: unknown): boolean {
  return value === undefined || isDeepStrictEqual(value, CONTEXT_RECOVERY_BINDING);
}
export function hasContextRecoveryPolicy(request: { contextRecoveryPolicy?: unknown }): boolean {
  if (!validContextRecoveryPolicy(request.contextRecoveryPolicy)) throw new TypeError("Unknown context recovery policy; no implicit migration.");
  return request.contextRecoveryPolicy !== undefined;
}
