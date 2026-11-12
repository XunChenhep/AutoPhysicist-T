export const MODEL_CAPACITY_POLICY: Readonly<{
  id: "autophysicist-deepseek-v4-fixed-v1";
  contextTokens: number;
  maxOutputTokens: number;
  safetyTokens: number;
}>;
export const MODEL_CAPACITY_INPUT_TOKENS: number;
export const MODEL_CAPACITY_RESPONSE_BYTES: number;
export const MODEL_CAPACITY_HTTP_JSON_BYTES: number;
export const MODEL_CAPACITY_REQUEST_BYTES: number;
export function fixedManualProvider(modelId: string): {
  modelId: string;
  contextTokens: number;
  maxOutputTokens: number;
  safetyTokens: number;
};
