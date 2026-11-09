import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

/** Creation-only capability: historical absence and prepared requests stay immutable. */
export const RESPONSE_RECOVERY_POLICY = Object.freeze(WORKFLOW_DEFINITION.responseRecoveryPolicy);
export const RESPONSE_RECOVERY_BINDING = Object.freeze({ version: RESPONSE_RECOVERY_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(RESPONSE_RECOVERY_POLICY)).digest("hex") });
export function validResponseRecoveryPolicy(value: unknown): boolean {
  return value === undefined || isDeepStrictEqual(value, RESPONSE_RECOVERY_BINDING);
}
export function hasResponseRecoveryPolicy(value: { responseRecoveryPolicy?: unknown }): boolean {
  if (!validResponseRecoveryPolicy(value.responseRecoveryPolicy)) throw new TypeError("Unknown response recovery policy; no implicit migration.");
  return value.responseRecoveryPolicy !== undefined;
}
