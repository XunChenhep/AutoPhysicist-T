// Model transport of the lightweight flow (implementation plan M3 item 11). Ported from the v5
// provider (server/src/v5/provider.ts:150-269: OpenAI-compatible chat completions and Ollama chat,
// JSON, SSE and NDJSON bodies, finish reasons, usage) and rewritten for the charter:
// - the output token parameter is sent only when configured (runtime default: not sent);
// - credentials come from the runtime model registry (storage.loadModelsForRuntime); its uniformly
//   rewritten capacity fields (contextWindowTokens, maxOutputTokens) are ignored;
// - failures are classified (rationale in docs/lightweight/runtime-defaults.md, never in the check
//   registry, never a new pause cause):
//   (1) confirmed not delivered or not processed: no connection, 429, 503/529 whose error says the
//       service is overloaded or rate-limited (a provider error object: overloaded_error,
//       rate_limit..., RESOURCE_EXHAUSTED, "overloaded", "capacity") -> ProviderFailure not_sent (the
//       engine retries boundedly, then provider_unavailable); a 503 from a gateway (for example
//       {"message": "upstream request timeout"}) says nothing of the kind and is an unknown outcome;
//   (2) 401/403/404/405/415/422 and an unrecognized 400 -> model_unavailable (provider_unavailable);
//   (3) 400 recognized as a context-length rejection, and 413 -> context_rejected (shrink ladder);
//   (4) timeout, broken stream, 500/502/504 and anything else -> outcome unknown, never resent; the
//       text received before the outcome became unknown travels with the error (OutcomeUnknownError);
// - a request refused locally before any network request (configuration, transport guard, an
//   unreadable model registry, a header value fetch cannot send) is marked localRefusal: never sent;
// - transport guard: a request body over the request or HTTP JSON byte limit is not sent and is
//   reported as a context-length rejection (the shrink ladder; context_rejected only after it); a
//   response over the response byte limit keeps the bytes received and is returned as truncated,
//   so it follows the truncation chain;
// - the configured credentials of the model are removed from every failure message before it leaves the
//   transport (a provider or gateway may echo the key in its error body), so no call record, pause
//   detail or later request carries them (charter 9.3).
import { MODEL_CAPACITY_HTTP_JSON_BYTES, MODEL_CAPACITY_REQUEST_BYTES, MODEL_CAPACITY_RESPONSE_BYTES } from "../../../shared/model-capacity.mjs";
import { isModelCredentialPlaceholder } from "../services/modelCredentialOrigin.js";
import { createHash } from "node:crypto";
import type { ModelConfig } from "../types.js";
import { RUNTIME_DEFAULTS } from "./runtimeDefaults.js";
import { isAuthorNoAnswerEvidence, OutcomeUnknownError, ProviderFailure, type LightweightProvider, type ProviderAnswer, type ProviderRequest, type ProviderUsage } from "./types.js";

/** The runtime model registry; the service passes the storage service (storage.ts loadModelsForRuntime). */
export interface RuntimeModelSource { loadModelsForRuntime(): Promise<ModelConfig[]> }

export interface TransportOptions {
  models: RuntimeModelSource | readonly ModelConfig[];
  fetch?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  /** Sent only when a positive integer is configured here; null or absent leaves the provider default. */
  maxOutputTokens?: number | null;
  /** Streaming only for endpoints that support it. */
  stream?: boolean;
  callTimeoutMs?: number;
  /** Transport byte guards (tests use small values). */
  limits?: { requestBytes?: number; httpJsonBytes?: number; responseBytes?: number };
}

const CONNECTION_NOT_ESTABLISHED = new Set([
  "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "EADDRNOTAVAIL", "UND_ERR_CONNECT_TIMEOUT",
  "CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID",
]);
const CONTEXT_LENGTH = /context[\s_-]*(?:length|window)|maximum context|context_length_exceeded|too many tokens|prompt is too long|input is too long|request (?:is )?too large|reduce the length|token limit|string_above_max_length|max(?:imum)?[\s_-]*(?:input|prompt)?[\s_-]*tokens?[^.]{0,40}(?:exceed|limit)|exceeds? the (?:model'?s )?(?:maximum|max)/i;
const MODEL_UNAVAILABLE_STATUSES = new Set([401, 403, 404, 405, 415, 422]);
const ERROR_BODY_LIMIT = 64 * 1024;

const describe = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : String(error));
/** A failure known locally before any network request: the request never left this engine. */
const refused = (message: string) => new ProviderFailure("model_unavailable", message, undefined, { localRefusal: true });
const record = (value: unknown): Record<string, unknown> | undefined => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined);
const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : undefined);

/** The messages along an error's cause chain (a cause may also be plain text). */
function causeMessages(error: unknown): string[] {
  const messages: string[] = [];
  for (let current: unknown = error, depth = 0; current && depth < 6; depth++) {
    if (typeof current === "string") { messages.push(current); break; }
    const message = (current as { message?: unknown }).message;
    if (typeof message === "string") messages.push(message);
    current = (current as { cause?: unknown }).cause;
  }
  return messages;
}

function errorCodes(error: unknown): string[] {
  const codes: string[] = [];
  for (let current: unknown = error, depth = 0; current && depth < 6; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") codes.push(code);
    current = (current as { cause?: unknown }).cause;
  }
  return codes;
}

/** Normalizes a provider finish reason onto the engine's words (stop, length); other values are kept as received. */
export function normalizeFinishReason(reason: unknown): string | undefined {
  if (typeof reason !== "string" || !reason.trim()) return undefined;
  const normalized = reason.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["stop", "end_turn", "eos", "stop_sequence", "complete", "completed"].includes(normalized)) return "stop";
  if (/^(?:length|max_tokens?|max_completion_tokens?|max_output_tokens?|output_limit|token_limit|model_length|incomplete|truncated)$/.test(normalized)) return "length";
  return reason;
}

export type FailureClass =
  | { class: 1; failure: ProviderFailure }
  | { class: 2; failure: ProviderFailure }
  | { class: 3; failure: ProviderFailure }
  | { class: 4; error: Error };

/** Words of a provider error that says the service did not take the request (overloaded, rate-limited, out of capacity). */
const NOT_PROCESSED_CODE = /overload|rate[\s_-]*limit|resource[\s_-]*exhausted|too[\s_-]*many[\s_-]*requests|capacity/i;
const NOT_PROCESSED_MESSAGE = /overload|at capacity|over capacity|rate[\s_-]*limit/i;

/**
 * A 503/529 body in a provider's error format that says the request was not processed: an error
 * object (the body itself or its "error" member) whose type, code or status names overload, rate
 * limiting, exhausted resources or capacity, or whose message says overloaded or rate-limited. Formats
 * relied on: Anthropic {"type":"error","error":{"type":"overloaded_error",...}}, OpenAI-compatible
 * {"error":{"message":"The engine is currently overloaded...","type":"server_error"}}, Google
 * {"error":{"code":503,"message":"The model is overloaded...","status":"UNAVAILABLE"}}. Any other body,
 * such as a gateway's {"message":"upstream request timeout"}, does not show that the request was not
 * processed (runtime-defaults.md section 2).
 */
export function saysNotProcessed(body: string): boolean {
  let parsed: Record<string, unknown> | undefined;
  try { parsed = record(JSON.parse(body)); } catch { return false; }
  if (!parsed) return false;
  const inner = record(parsed.error);
  for (const candidate of [inner, parsed]) {
    if (!candidate) continue;
    for (const field of ["type", "code", "status"]) if (typeof candidate[field] === "string" && NOT_PROCESSED_CODE.test(candidate[field] as string)) return true;
    if (typeof candidate.message === "string" && NOT_PROCESSED_MESSAGE.test(candidate.message)) return true;
  }
  return typeof parsed.error === "string" && NOT_PROCESSED_MESSAGE.test(parsed.error);
}

/** Classifies a non-success HTTP response (the table in docs/lightweight/runtime-defaults.md). */
export function classifyHttpFailure(status: number, body: string): FailureClass {
  const excerpt = body.replace(/\s+/g, " ").trim().slice(0, 300);
  const said = excerpt ? `: ${excerpt}` : "";
  if (status === 429) return { class: 1, failure: new ProviderFailure("not_sent", `The provider refused the request for now (HTTP 429)${said}`, status) };
  if ((status === 503 || status === 529) && saysNotProcessed(body)) return { class: 1, failure: new ProviderFailure("not_sent", `The provider reported it did not process the request (HTTP ${status})${said}`, status) };
  if (MODEL_UNAVAILABLE_STATUSES.has(status)) return { class: 2, failure: new ProviderFailure("model_unavailable", `The selected model cannot be used (HTTP ${status})${said}`, status) };
  if (status === 413 || (status === 400 && CONTEXT_LENGTH.test(body))) return { class: 3, failure: new ProviderFailure("context_rejected", `The provider rejected the request for its length (HTTP ${status})${said}`, status) };
  if (status === 400) return { class: 2, failure: new ProviderFailure("model_unavailable", `The provider rejected the request (HTTP 400, not recognized as a length rejection)${said}`, status) };
  return { class: 4, error: new Error(`The provider answered HTTP ${status}${said}; the outcome of the call is unknown and it is not sent again.`) };
}

async function readLimitedText(response: Response, limit: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
      if (total >= limit) break;
    }
  } catch { /* the error body is informative only */ }
  finally { await reader.cancel().catch(() => undefined); }
  return Buffer.concat(chunks).subarray(0, limit).toString("utf8");
}

/** What stands in the place of a configured credential in any text the transport reports. */
export const REDACTED_CREDENTIAL = "[credential removed]";

/**
 * Removes the configured credentials from a text (charter 9.3: keys never enter request materials or
 * the task directory). A provider or gateway may echo the key in an error body; every failure message
 * of the transport passes through here before it leaves the transport, so meta.json, pause details and
 * later requests never carry it.
 */
export function redactCredentials(text: string, secrets: readonly string[]): string {
  let result = text;
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) if (secret) result = result.split(secret).join(REDACTED_CREDENTIAL);
  return result;
}

/** Decodes the text of the first "content" string in a JSON prefix cut at the byte guard (the rest never arrived). */
export function partialContent(prefix: string): string | null {
  const start = /"content"\s*:\s*"/.exec(prefix);
  if (!start) return null;
  let text = "";
  for (let index = start.index + start[0].length; index < prefix.length; index++) {
    const char = prefix[index];
    if (char === "\"") return text;
    if (char !== "\\") { text += char; continue; }
    const next = prefix[index + 1];
    if (next === undefined) break;
    if (next === "u") {
      const hex = prefix.slice(index + 2, index + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
      text += String.fromCharCode(Number.parseInt(hex, 16));
      index += 5;
      continue;
    }
    text += ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" } as Record<string, string>)[next] ?? next;
    index++;
  }
  return text;
}

function textContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(part => (typeof part === "string" ? part : typeof record(part)?.text === "string" ? record(part)!.text as string : "")).join("");
  return "";
}

export class LightweightTransport implements LightweightProvider {
  constructor(private readonly options: TransportOptions) {}

  private async model(id: string): Promise<ModelConfig> {
    let models: readonly ModelConfig[];
    try { models = Array.isArray(this.options.models) ? this.options.models as readonly ModelConfig[] : await (this.options.models as RuntimeModelSource).loadModelsForRuntime(); }
    catch (error) { throw refused(`The model registry could not be read (${describe(error)}); the request was not sent.`); }
    const found = models.find(model => model?.id === id);
    if (!found) throw refused(`The model ${id} is not in the model registry; the request was not sent.`);
    return found;
  }

  async send(request: ProviderRequest): Promise<ProviderAnswer> {
    const model = await this.model(request.model.id);
    let base: URL;
    try { base = new URL(model.baseUrl); } catch { throw refused("The model endpoint is not a valid URL; the request was not sent."); }
    if (!["http:", "https:"].includes(base.protocol) || base.username || base.password) throw refused("The model endpoint must use HTTP(S) without credentials in the URL; the request was not sent.");
    if (!model.model?.trim()) throw refused("The registry entry names no model; the request was not sent.");
    const ollama = model.provider === "ollama";
    const suppliedKey = !isModelCredentialPlaceholder(model.apiKey) ? model.apiKey?.trim() : undefined;
    const env = this.options.env ?? process.env;
    // The local relay rule is kept: a loopback endpoint whose model id ends in -live needs no key; any other id needs a key or an explicit apiKeyEnv.
    const localRelay = ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname.toLowerCase()) && /(?:^|[-_])live$/i.test(model.id || model.model);
    const environmentKey = model.apiKeyEnv ? env[model.apiKeyEnv]?.trim() : undefined;
    const apiKey = suppliedKey || environmentKey || (localRelay ? "local-human-relay" : undefined);
    if (!ollama && !apiKey) throw refused("The selected model needs a configured API key or API-key environment variable; the request was not sent.");
    // Every configured credential of this model, removed from whatever this call reports.
    const secrets = [suppliedKey, environmentKey, model.apiKey?.trim()].filter((value): value is string => typeof value === "string" && value.length > 0 && !isModelCredentialPlaceholder(value));
    try { return await this.dispatch(request, model, base, ollama, apiKey); }
    catch (error) {
      if (error instanceof Error && secrets.length) error.message = redactCredentials(error.message, secrets);
      throw error;
    }
  }

  private async dispatch(request: ProviderRequest, model: ModelConfig, base: URL, ollama: boolean, apiKey: string | undefined): Promise<ProviderAnswer> {
    const body: Record<string, unknown> = { model: model.model, messages: [{ role: "user", content: request.requestText }], stream: this.options.stream ?? false };
    const maxOutputTokens = this.options.maxOutputTokens === undefined ? RUNTIME_DEFAULTS.maxOutputTokens : this.options.maxOutputTokens;
    const newOpenAi = base.hostname === "api.openai.com" && /^(?:gpt-[5-9]|o[134])/.test(model.model);
    if (maxOutputTokens !== null) {
      if (ollama) body.options = { num_predict: maxOutputTokens };
      else body[newOpenAi ? "max_completion_tokens" : "max_tokens"] = maxOutputTokens;
    }
    if (typeof model.temperatureOverride === "number" && Number.isFinite(model.temperatureOverride)) {
      const temperature = Math.min(2, Math.max(0, model.temperatureOverride));
      if (ollama) body.options = { ...record(body.options), temperature };
      else if (!newOpenAi) body.temperature = temperature;
    }
    const json = JSON.stringify(body);
    const jsonBytes = Buffer.byteLength(json, "utf8");
    const requestLimit = Math.min(this.options.limits?.requestBytes ?? MODEL_CAPACITY_REQUEST_BYTES, this.options.limits?.httpJsonBytes ?? MODEL_CAPACITY_HTTP_JSON_BYTES);
    if (jsonBytes > requestLimit)
      throw new ProviderFailure("context_rejected", `Transport guard: the request body has ${jsonBytes} bytes, more than the ${requestLimit} bytes this transport sends; it was not sent.`, undefined, { transportGuard: true, localRefusal: true });
    const headers: Record<string, string> = { "Content-Type": "application/json", ...(apiKey && !ollama ? { Authorization: `Bearer ${apiKey}` } : {}) };
    // fetch refuses header values it cannot send (for example a key with a zero-width space) before
    // any connection; they are checked here with the same rules, so such a call is known not to have left.
    try { new Headers(headers); } catch (error) { throw refused(`A request header cannot be sent (${describe(error)}); check the API key of the model. The request was not sent.`); }

    const timeoutMs = this.options.callTimeoutMs ?? RUNTIME_DEFAULTS.callTimeoutMs;
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = AbortSignal.any([request.signal, timeout]);
    const endpoint = `${model.baseUrl.replace(/\/+$/, "")}${ollama ? "/api/chat" : "/chat/completions"}`;
    let response: Response;
    try {
      response = await (this.options.fetch ?? fetch)(endpoint, { method: "POST", headers, signal, body: json });
    } catch (error) {
      if (request.signal.aborted) throw error;
      if (timeout.aborted) throw new Error(`The call timed out after ${timeoutMs} ms; its outcome is unknown and it is not sent again.`, { cause: error });
      const codes = errorCodes(error);
      const code = codes.find(item => CONNECTION_NOT_ESTABLISHED.has(item));
      if (code) throw new ProviderFailure("not_sent", `The connection to the provider could not be established (${code}).`);
      // fetch refuses some ports before connecting ("bad port"): the request never left this process.
      if (causeMessages(error).some(message => /^bad port$/i.test(message))) throw refused(`The model endpoint uses a port that fetch refuses (${base.port || "default"}); the request was not sent.`);
      throw new Error(`The call failed after it may have reached the provider (${describe(error)}${codes.length ? `; ${codes.join(", ")}` : ""}); its outcome is unknown.`, { cause: error });
    }
    if (!response.ok) {
      const classified = classifyHttpFailure(response.status, await readLimitedText(response, ERROR_BODY_LIMIT));
      throw classified.class === 4 ? classified.error : classified.failure;
    }
    const cooperativeRelay = !ollama && ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname.toLowerCase())
      && /(?:^|[-_])live$/i.test(model.id);
    try { return await this.readAnswer(response, ollama, timeout, timeoutMs, request.signal, request, cooperativeRelay); }
    catch (error) {
      if (request.signal.aborted || error instanceof ProviderFailure || error instanceof OutcomeUnknownError) throw error;
      if (timeout.aborted) throw new Error(`The call timed out after ${timeoutMs} ms while its answer was arriving; its outcome is unknown.`, { cause: error });
      throw error instanceof Error ? error : new Error(String(error), { cause: error });
    }
  }

  private async readAnswer(response: Response, ollama: boolean, timeout: AbortSignal, timeoutMs: number, userSignal: AbortSignal,
    request: ProviderRequest, cooperativeRelay: boolean): Promise<ProviderAnswer> {
    const limit = this.options.limits?.responseBytes ?? MODEL_CAPACITY_RESPONSE_BYTES;
    let text = "";
    let finish: string | undefined;
    let reported: string | undefined;
    let usage: ProviderUsage | undefined;
    let overflow = false;
    let done = false;
    const consume = (value: unknown, streaming: boolean) => {
      const data = record(value);
      if (!data) throw new Error("The provider returned a response that is not a JSON object; the outcome of the call is unknown.");
      if (data.error !== undefined) {
        const error = record(data.error), exact = (v: Record<string, unknown>, fields: string[]) =>
          Object.keys(v).sort().join("|") === [...fields].sort().join("|");
        const evidence = error?.evidence;
        // A queued local relay has already sent HTTP200 heartbeat whitespace.
        // Its tightly bound terminal notification is not a generic success-body
        // error, nor proof that the model did no work. Any content/usage/extra
        // fields or ordinary provider error remains an unknown outcome.
        if (cooperativeRelay && !streaming && response.status === 200 && !text && !usage && !finish && !done
          && exact(data, ["error"]) && error && exact(error, ["type", "code", "message", "evidence"])
          && error.type === "live_relay_cooperative_author_no_answer" && error.code === "COOPERATIVE_AUTHOR_NO_ANSWER"
          && error.message === "The bound cooperative author is terminal and has no deliverable answer. This does not prove zero model processing, tools, tokens or cost."
          && isAuthorNoAnswerEvidence(evidence) && evidence.callId === request.callId && evidence.stageId === request.stageId
          && evidence.modelId === request.model.id && evidence.requestSha256 === createHash("sha256").update(request.requestText, "utf8").digest("hex"))
          throw new ProviderFailure("author_no_answer", "The bound cooperative author ended without a deliverable answer; its original attempt and unknown usage are preserved.", 200, { authorNoAnswer: evidence });
        throw new Error("The provider returned an error payload with its answer; the outcome of the call is unknown.");
      }
      const choice = Array.isArray(data.choices) ? record(data.choices[0]) : undefined;
      const message = record(ollama ? data.message : streaming ? choice?.delta : choice?.message);
      text += textContent(message?.content);
      const raw = ollama ? data.done_reason : choice?.finish_reason ?? choice?.finishReason ?? choice?.stop_reason;
      if (typeof raw === "string" && raw.trim()) reported = raw;
      finish = normalizeFinishReason(raw) ?? finish;
      if (ollama && data.done === true) { done = true; finish ??= "stop"; }
      const counted = record(data.usage);
      const input = count(ollama ? data.prompt_eval_count : counted?.prompt_tokens ?? counted?.input_tokens);
      const output = count(ollama ? data.eval_count : counted?.completion_tokens ?? counted?.output_tokens);
      if (input !== undefined || output !== undefined) usage = { ...(input !== undefined ? { inputTokens: input } : {}), ...(output !== undefined ? { outputTokens: output } : {}) };
    };
    const contentType = response.headers.get("content-type") ?? "";
    const streaming = /text\/event-stream|application\/(?:x-)?ndjson/i.test(contentType);
    if (!response.body) throw new Error("The provider returned no body; the outcome of the call is unknown.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let received = 0;
    let buffer = "";
    let raw = "";
    const sse = /text\/event-stream/i.test(contentType);
    let event: string[] = [];
    const flushEvent = () => {
      const data = event.join("\n").trim();
      event = [];
      if (!data) return;
      if (data === "[DONE]") { done = true; return; }
      consume(JSON.parse(data), true);
    };
    const line = (value: string) => {
      if (sse) { if (!value) flushEvent(); else if (value.startsWith("data:")) event.push(value.slice(5).trimStart()); }
      else if (value.trim()) consume(JSON.parse(value), true);
    };
    const completeLines = () => {
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) { line(buffer.slice(0, newline).replace(/\r$/, "")); buffer = buffer.slice(newline + 1); }
    };
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.value) {
          received += chunk.value.length;
          if (received > limit) {
            const keep = chunk.value.length - (received - limit);
            const piece = decoder.decode(chunk.value.subarray(0, Math.max(0, keep)), { stream: true });
            // The complete lines of the last chunk count too; only an event cut at the guard is lost.
            if (streaming) { buffer += piece; completeLines(); } else raw += piece;
            overflow = true;
            break;
          }
          const piece = decoder.decode(chunk.value, { stream: !chunk.done });
          if (streaming) buffer += piece; else raw += piece;
        }
        if (streaming) completeLines();
        if (chunk.done) break;
      }
      if (streaming && !overflow) { if (buffer) line(buffer.replace(/\r$/, "")); if (sse) flushEvent(); }
    } catch (error) {
      // The text received so far travels with the error, so the engine can keep it beside the call.
      const partial = streaming ? text : partialContent(raw) ?? "";
      if (userSignal.aborted) throw new OutcomeUnknownError("The user stopped the call while its answer was arriving.", partial, { cause: error });
      if (timeout.aborted) throw new OutcomeUnknownError(`The call timed out after ${timeoutMs} ms while its answer was arriving; its outcome is unknown.`, partial, { cause: error });
      throw new OutcomeUnknownError(`The answer stream broke (${describe(error)}); the outcome of the call is unknown and it is not sent again.`, partial, { cause: error });
    } finally { await reader.cancel().catch(() => undefined); }

    const providerFinish = () => (reported !== undefined && reported !== finish ? { providerFinishReason: reported } : {});
    if (overflow) {
      const note = streaming
        ? `The response exceeded the ${limit}-byte response guard; every complete event among the ${limit} bytes received was kept (an event cut at the guard is not) and the answer is treated as truncated.`
        : `The response exceeded the ${limit}-byte response guard; the answer text among the ${limit} bytes received was kept and the answer is treated as truncated.`;
      if (!streaming) text = partialContent(raw) ?? raw;
      return { text, finishReason: "length", ...(usage ? { usage } : {}), transportNote: note, ...providerFinish() };
    }
    if (!streaming) {
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { throw new Error("The provider returned a body that is not JSON; the outcome of the call is unknown."); }
      consume(parsed, false);
      return { text, finishReason: finish ?? "unreported", ...(usage ? { usage } : {}), ...providerFinish() };
    }
    if (!finish && !done) throw new OutcomeUnknownError("The answer stream ended without a finish reason or an end marker; the outcome of the call is unknown and it is not sent again.", text);
    return { text, finishReason: finish ?? "unreported", ...(usage ? { usage } : {}), ...providerFinish() };
  }
}
