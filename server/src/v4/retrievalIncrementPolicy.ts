import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

export const RETRIEVAL_INCREMENT_POLICY = Object.freeze(WORKFLOW_DEFINITION.retrievalIncrementPolicy);
export const RETRIEVAL_INCREMENT_BINDING = Object.freeze({ version: RETRIEVAL_INCREMENT_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(RETRIEVAL_INCREMENT_POLICY)).digest("hex") });
export const validRetrievalIncrementPolicy = (value: unknown): boolean => value === undefined || isDeepStrictEqual(value, RETRIEVAL_INCREMENT_BINDING);
export function hasRetrievalIncrementPolicy(value: { retrievalIncrementPolicy?: unknown }): boolean {
  if (!validRetrievalIncrementPolicy(value.retrievalIncrementPolicy)) throw new TypeError("Unknown retrieval increment policy; no implicit migration.");
  return value.retrievalIncrementPolicy !== undefined;
}
