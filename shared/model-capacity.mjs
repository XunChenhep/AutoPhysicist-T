/**
 * AutoPhysicist's fixed request-planning envelope for every API and model.
 * This is application policy, not proof of a provider's advertised capability.
 * Context includes both input and output; it is not a separate input allowance.
 * Keep this shared module free of process state, credentials and side effects.
 */
export const MODEL_CAPACITY_POLICY = Object.freeze({
  id: "autophysicist-deepseek-v4-fixed-v1",
  contextTokens: 1_000_000,
  maxOutputTokens: 384_000,
  safetyTokens: 32_000,
});

export const MODEL_CAPACITY_INPUT_TOKENS =
  MODEL_CAPACITY_POLICY.contextTokens - MODEL_CAPACITY_POLICY.maxOutputTokens - MODEL_CAPACITY_POLICY.safetyTokens;

// Independent transport safeguards, not a claimed conversion between tokens and
// UTF-8 bytes. The JSON wire allowance also covers worst-case string escaping.
export const MODEL_CAPACITY_RESPONSE_BYTES = 8 * 1024 * 1024;
export const MODEL_CAPACITY_HTTP_JSON_BYTES = 64 * 1024 * 1024;
// Outbound JSON, including escaping and envelope, is bounded independently of model context.
export const MODEL_CAPACITY_REQUEST_BYTES = 64 * 1024 * 1024;

/** Build a fresh manual-provider declaration; callers validate the model identity. */
export function fixedManualProvider(modelId) {
  return {
    modelId,
    contextTokens: MODEL_CAPACITY_POLICY.contextTokens,
    maxOutputTokens: MODEL_CAPACITY_POLICY.maxOutputTokens,
    safetyTokens: MODEL_CAPACITY_POLICY.safetyTokens,
  };
}
