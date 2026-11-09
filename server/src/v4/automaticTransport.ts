import { createHash } from "node:crypto";
import { validInputAdmission } from "./contextAdmissionPolicy.js";
import type { ModelConfig } from "../types.js";
import type { V4PreparedInput } from "./stageProtocol.js";
import { MODEL_CAPACITY_POLICY, MODEL_CAPACITY_HTTP_JSON_BYTES, MODEL_CAPACITY_REQUEST_BYTES } from "../../../shared/model-capacity.mjs";
import { RELAY_ORIGIN } from "../../../shared/local-runtime.mjs";

/** Public binding deliberately excludes every credential and registry display-only field. */
export interface V4AutomaticModel {
  id: string;
  provider: ModelConfig["provider"];
  model: string;
  baseUrl: string;
  temperature: number | null;
  capacityPolicyId: typeof MODEL_CAPACITY_POLICY.id;
  contextTokens: number;
  maxOutputTokens: number;
  safetyTokens: number;
}
export interface V4AutomaticWireResponse {
  httpStatus: number | null;
  responseText: string;
  complete: boolean;
  failure: "network_error" | "aborted" | "oversized_response" | "invalid_utf8" | null;
  providerRequestId: string | null;
  /** Preserve exact bytes when the wire is not valid UTF-8; replacement characters are never the only receipt. */
  invalidUtf8BytesBase64?: string;
}
export interface V4AutomaticUsage {
  status: "provider_reported" | "unknown";
  inputTokens: number | null;
  outputTokens: number | null;
  cost: null;
}
export interface V4AutomaticDecodedResponse {
  response: string;
  usage: V4AutomaticUsage;
  finishReason: string | null;
}
export function automaticDigest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
/** Explicit built-in registry identity and exact local endpoint, not arbitrary external or loopback APIs. */
export function isBundledHumanRelay(model: V4AutomaticModel): boolean {
  return model.provider === "openai-compatible" && model.id === "codex-live" && model.model === "codex-live" && model.baseUrl === `${RELAY_ORIGIN}/v1`;
}
/** Official documented adapter mapping, not a capability guessed from a registry/model name.
 * https://api-docs.deepseek.com/guides/json_mode/ requires the JSON word and an example;
 * v4 prepared JSON protocols already carry their full response template. Do not alter that prompt,
 * enable this on proxies/other endpoints, or treat JSON mode as scientific/schema validation.
 */
export function supportsOfficialDeepSeekJsonOutput(model: V4AutomaticModel, prompt: string): boolean {
  if (model.provider !== "openai-compatible" || !/\bjson\b/i.test(prompt)) return false;
  try {
    const url = new URL(model.baseUrl);
    return url.origin === "https://api.deepseek.com" && !url.username && !url.password && !url.search && !url.hash
      && ["/", "/v1", "/v1/"].includes(url.pathname);
  } catch { return false; }
}
export function automaticModelBinding(model: ModelConfig): V4AutomaticModel {
  if (!model || !["openai-compatible", "ollama"].includes(model.provider)
    || typeof model.id !== "string" || !model.id.trim() || model.id.length > 160
    || typeof model.model !== "string" || !model.model.trim() || model.model.length > 500)
    throw new Error("Select a valid registered OpenAI-compatible or Ollama model.");
  const url = new URL(model.baseUrl);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error("The provider base URL must be HTTP(S), without embedded credentials, query parameters or fragments.");
  const temperature = model.temperatureOverride ?? null;
  if (temperature !== null && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2))
    throw new Error("The registered temperature must be between zero and two.");
  return { id: model.id, provider: model.provider, model: model.model, baseUrl: url.href.replace(/\/+$/, ""), temperature,
    capacityPolicyId: MODEL_CAPACITY_POLICY.id, contextTokens: MODEL_CAPACITY_POLICY.contextTokens,
    maxOutputTokens: MODEL_CAPACITY_POLICY.maxOutputTokens, safetyTokens: MODEL_CAPACITY_POLICY.safetyTokens };
}
export function verifyAutomaticInput(input: V4PreparedInput): void {
  if (!input || typeof input.prompt !== "string" || input.promptSha256 !== createHash("sha256").update(input.prompt).digest("hex")
    || input.inputBytes !== Buffer.byteLength(input.prompt, "utf8") || input.inputTokenUpperBound !== input.inputBytes
    || input.contextTokens !== MODEL_CAPACITY_POLICY.contextTokens || input.maxOutputTokens !== MODEL_CAPACITY_POLICY.maxOutputTokens
    || input.safetyTokens !== MODEL_CAPACITY_POLICY.safetyTokens
    || !validInputAdmission(input))
    throw new Error("The complete reserved input must match the fixed model-capacity policy; no truncation or fallback is permitted.");
}
export interface V4AutomaticDispatchInput {
  model: ModelConfig; binding: V4AutomaticModel; preparedInput: V4PreparedInput; signal: AbortSignal;
  fetch?: typeof fetch;
  relayWaitCeilingAt?: number;
}
/** Pure local preflight. Capture the exact wire request before recording any possible HTTP dispatch. */
export function prepareAutomaticDispatch(input: V4AutomaticDispatchInput): () => Promise<V4AutomaticWireResponse> {
  verifyAutomaticInput(input.preparedInput);
  if (automaticDigest(automaticModelBinding(input.model)) !== automaticDigest(input.binding))
    throw new Error("The selected registry model changed after binding. Explicitly rebind at an idle checkpoint before dispatch.");
  const model = input.binding;
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (input.relayWaitCeilingAt !== undefined) {
    if (!isBundledHumanRelay(input.binding) || !Number.isSafeInteger(input.relayWaitCeilingAt) || input.relayWaitCeilingAt <= 0)
      throw new Error("A bounded human-relay wait ceiling requires the exact bundled local relay identity.");
    headers["x-autophysicist-relay-wait-policy"] = "bounded-user-extension-v1";
    headers["x-autophysicist-relay-wait-ceiling-ms"] = String(input.relayWaitCeilingAt);
  }
  if (input.model.apiKey) headers.Authorization = `Bearer ${input.model.apiKey}`;
  const messages = [{ role: "user", content: input.preparedInput.prompt }];
  // Preserve the original registry's explicit OpenAI parameter mapping without inheriting its retries.
  const newOpenAIParameter = new URL(model.baseUrl).hostname.toLowerCase() === "api.openai.com" && /^(?:gpt-5|o[134])/.test(model.model.toLowerCase());
  const body = model.provider === "ollama"
    ? { model: model.model, messages, stream: false, options: { num_ctx: model.contextTokens, num_predict: model.maxOutputTokens,
      ...(model.temperature === null ? {} : { temperature: model.temperature }) } }
    : { model: model.model, messages, stream: false,
      ...(newOpenAIParameter ? { max_completion_tokens: model.maxOutputTokens } : { max_tokens: model.maxOutputTokens }),
      ...(supportsOfficialDeepSeekJsonOutput(model, input.preparedInput.prompt) ? { response_format: { type: "json_object" } } : {}),
      ...(model.temperature === null || newOpenAIParameter ? {} : { temperature: model.temperature }) };
  const endpoint = model.provider === "ollama"
    ? `${model.baseUrl.replace(/\/api$/, "")}/api/chat` : `${model.baseUrl}/chat/completions`;
  const serializedBody = JSON.stringify(body);
  if (Buffer.byteLength(serializedBody, "utf8") > MODEL_CAPACITY_REQUEST_BYTES)
    throw new Error(`Serialized provider request exceeds the ${MODEL_CAPACITY_REQUEST_BYTES}-byte transport limit; no network request was sent.`);
  const signal = input.signal, send = input.fetch ?? globalThis.fetch;
  let used = false;
  return async () => {
    if (used) throw new Error("The prepared automatic transport request has already been used; no duplicate request was sent.");
    used = true;
    let httpStatus: number | null = null;
    let providerRequestId: string | null = null;
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    const result = (complete: boolean, failure: V4AutomaticWireResponse["failure"]): V4AutomaticWireResponse => ({
      httpStatus, responseText: Buffer.concat(chunks).toString("utf8"), complete, failure, providerRequestId,
    });
    try {
      if (signal.aborted) return result(false, "aborted");
      const response = await send(endpoint, {
        method: "POST", headers, body: serializedBody, signal, redirect: "error", credentials: "omit",
      });
      httpStatus = response.status;
      // Do not persist arbitrary header values or credentials in a public receipt.
      const requestId = response.headers.get("x-request-id") ?? response.headers.get("request-id");
      providerRequestId = requestId && /^[A-Za-z0-9_.:/-]{1,256}$/.test(requestId) ? requestId : null;
      const reader = response.body?.getReader();
      if (reader) {
        try {
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            if (bytes + chunk.value.byteLength > MODEL_CAPACITY_HTTP_JSON_BYTES) {
              const remaining = MODEL_CAPACITY_HTTP_JSON_BYTES - bytes;
              if (remaining > 0) chunks.push(chunk.value.slice(0, remaining));
              await reader.cancel().catch(() => undefined);
              return result(false, "oversized_response");
            }
            chunks.push(chunk.value); bytes += chunk.value.byteLength;
          }
        } finally { reader.releaseLock(); }
      }
      try { new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)); }
      catch { return { ...result(false, "invalid_utf8"), invalidUtf8BytesBase64: Buffer.concat(chunks).toString("base64") }; }
      return result(true, null);
    } catch { return result(false, signal.aborted ? "aborted" : "network_error"); }
  };
}
/** Exactly one fetch, no SDK retries, redirects, streaming continuation, model fallback or format-repair call. */
export async function dispatchAutomaticOnce(input: V4AutomaticDispatchInput): Promise<V4AutomaticWireResponse> {
  return prepareAutomaticDispatch(input)();
}
function count(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : null;
}
/** Extract declared usage even if the provider's answer later fails its scientific or envelope gate. */
export function automaticReportedUsage(wire: V4AutomaticWireResponse, provider: V4AutomaticModel["provider"]): V4AutomaticUsage {
  const unknown: V4AutomaticUsage = { status: "unknown", inputTokens: null, outputTokens: null, cost: null };
  if (!wire.complete) return unknown;
  try {
    const value = JSON.parse(wire.responseText) as Record<string, unknown>;
    if (!value || typeof value !== "object" || Array.isArray(value)) return unknown;
    const usage = value.usage as Record<string, unknown> | undefined;
    const inputTokens = count(provider === "ollama" ? value.prompt_eval_count : usage?.prompt_tokens ?? usage?.input_tokens);
    const outputTokens = count(provider === "ollama" ? value.eval_count : usage?.completion_tokens ?? usage?.output_tokens);
    return { status: inputTokens === null && outputTokens === null ? "unknown" : "provider_reported", inputTokens, outputTokens, cost: null };
  } catch { return unknown; }
}
/** This parser runs only after the entire raw HTTP receipt has been durably stored. */
export function decodeAutomaticResponse(wire: V4AutomaticWireResponse, provider: V4AutomaticModel["provider"]): V4AutomaticDecodedResponse {
  if (!wire.complete || wire.failure || wire.httpStatus === null || wire.httpStatus < 200 || wire.httpStatus >= 300)
    throw new Error("The provider did not return a complete successful response; its raw transport receipt is preserved.");
  const value = JSON.parse(wire.responseText) as Record<string, unknown>;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The provider response is not a JSON object.");
  let response: unknown;
  let inputTokens: number | null;
  let outputTokens: number | null;
  let finishReason: string | null;
  if (provider === "ollama") {
    const message = value.message as Record<string, unknown> | undefined;
    response = message?.content;
    if (value.done !== true) throw new Error("The Ollama reply is incomplete; no continuation or scientific result was inferred.");
    inputTokens = count(value.prompt_eval_count); outputTokens = count(value.eval_count);
    finishReason = typeof value.done_reason === "string" ? value.done_reason : null;
  } else {
    const choices = value.choices;
    if (!Array.isArray(choices) || choices.length !== 1 || !choices[0] || typeof choices[0] !== "object")
      throw new Error("Exactly one text response choice is required; no candidate was locally selected.");
    const choice = choices[0] as { message?: { content?: unknown }; finish_reason?: unknown };
    response = choice.message?.content;
    finishReason = typeof choice.finish_reason === "string" ? choice.finish_reason : null;
    const usage = value.usage as Record<string, unknown> | undefined;
    inputTokens = count(usage?.prompt_tokens ?? usage?.input_tokens);
    outputTokens = count(usage?.completion_tokens ?? usage?.output_tokens);
  }
  if (typeof response !== "string" || !response.trim()) throw new Error("The complete provider response contains no text answer.");
  // A truncated model answer is retained but not repaired or presented as complete science.
  if (finishReason && /^(?:length|max_tokens?|max_completion_tokens?|max_output_tokens?|output_limit|token_limit|content_length|incomplete)$/i.test(finishReason))
    throw new Error("The provider reached its output limit; no implicit continuation is allowed.");
  return { response, finishReason, usage: { status: inputTokens === null && outputTokens === null ? "unknown" : "provider_reported",
    inputTokens, outputTokens, cost: null } };
}
