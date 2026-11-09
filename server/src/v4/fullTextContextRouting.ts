import { isDeepStrictEqual } from "node:util";
import { MODEL_CAPACITY_POLICY } from "../../../shared/model-capacity.mjs";
import { CONTEXT_ADMISSION_BINDING, CONTEXT_ADMISSION_POLICY } from "./contextAdmissionPolicy.js";

export const FULL_TEXT_READING_ROUTE = "bounded_full_text_reading_for_context_economy";
const allowance = MODEL_CAPACITY_POLICY.contextTokens - MODEL_CAPACITY_POLICY.maxOutputTokens - MODEL_CAPACITY_POLICY.safetyTokens;

/** A transport-cost choice, not a smaller model capacity or a new execution stop.
 * Leave room for later proofs, programs and outputs instead of admitting a large
 * paper repeatedly merely because today's acquisition follow-up happens to fit.
 * Original files remain complete; only an actual counted API read can author notes. */
export function fullTextContextRouting(inputBytes: number, primaryTextBytes: number, sourceCount: number, admissionPolicy?: unknown) {
  const riskBand = inputBytes > allowance && isDeepStrictEqual(admissionPolicy, CONTEXT_ADMISSION_BINDING);
  const routingLimit = riskBand ? CONTEXT_ADMISSION_POLICY.splitInputBytes : allowance;
  if (![inputBytes, primaryTextBytes, sourceCount].every(Number.isSafeInteger)
    || inputBytes <= Math.floor(allowance * 0.6) || inputBytes > routingLimit
    || sourceCount < 1 || sourceCount > 6 || primaryTextBytes < sourceCount * 36_000) return null;
  return { schemaVersion: riskBand ? "v4-full-text-context-routing-v2" : "v4-full-text-context-routing-v1", strategy: FULL_TEXT_READING_ROUTE,
    ...(riskBand ? { contextAdmissionPolicy: { ...CONTEXT_ADMISSION_BINDING }, splitInputBytes: routingLimit } : {}),
    inputBytes, inputAllowance: allowance, directEmbeddingThreshold: Math.floor(allowance * 0.6), primaryTextBytes, sourceCount,
    notice: "Acquisition succeeded. Complete texts are retained for the existing counted bounded-reading substep, not repeatedly embedded in ordinary context. This is neither a download failure nor a scientific reading or acceptance verdict. All original call budgets and complete-reading preflights still apply." };
}

/** Validate only the engine's explicit routing declaration, never grant external evidence authority. */
export function validFullTextContextRouting(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  const expected = fullTextContextRouting(Number(row.inputBytes), Number(row.primaryTextBytes), Number(row.sourceCount), row.contextAdmissionPolicy);
  return expected !== null && isDeepStrictEqual(value, expected);
}
