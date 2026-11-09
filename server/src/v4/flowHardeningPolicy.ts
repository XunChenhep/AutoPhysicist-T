import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

export const FLOW_HARDENING_POLICY = Object.freeze(WORKFLOW_DEFINITION.flowHardeningPolicy);
export const FLOW_HARDENING_BINDING = Object.freeze({ version: FLOW_HARDENING_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(FLOW_HARDENING_POLICY)).digest("hex") });
export function validFlowHardeningPolicy(value: unknown): boolean {
  return value === undefined || isDeepStrictEqual(value, FLOW_HARDENING_BINDING);
}
export function hasFlowHardeningPolicy(value: { flowHardeningPolicy?: unknown }): boolean {
  if (!validFlowHardeningPolicy(value.flowHardeningPolicy)) throw new TypeError("Unknown flow hardening policy; no implicit migration.");
  return value.flowHardeningPolicy !== undefined;
}
