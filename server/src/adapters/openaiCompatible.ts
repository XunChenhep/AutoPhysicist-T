import type { ChatModelAdapter } from "./base.js";
import type { ModelConfig, NormalizedModelMessage } from "../types.js";
import {
  ModelTokenCapabilityError,
  resolveDefaultMaxOutputTokens,
  resolveModelTokenCapabilities,
  resolveOutputRetryCeilingTokens,
} from "../services/modelTokenBudget.js";

const OUTPUT_LIMIT_RETRY_MIN_TOKENS = 32_000;

class ProviderHttpError extends Error {
  constructor(readonly status: number, detail: string) {
    super(`HTTP ${status}: ${detail || "The provider rejected the completion request."}`);
    this.name = "ProviderHttpError";
  }
}

function allowsTransientTransportRetry(error: unknown): boolean {
  if (error instanceof ProviderHttpError) {
    return error.status === 408 || error.status === 425 || error.status === 429 ||
      (error.status >= 500 && error.status < 600);
  }
  if (error instanceof ModelTokenCapabilityError || error instanceof SyntaxError) return false;
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /fetch failed|failed to fetch|network|socket|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|timed?\s*out/i.test(message);
}

function joinUrl(baseUrl: string, suffix: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${suffix}`;
}

function resolveTemperature(model: ModelConfig): number {
  if (typeof model.temperatureOverride === "number" && Number.isFinite(model.temperatureOverride)) {
    return Math.min(2, Math.max(0, model.temperatureOverride));
  }

  const baseUrl = model.baseUrl.toLowerCase();
  const modelName = model.model.toLowerCase();
  const modelId = model.id.toLowerCase();

  if (baseUrl.includes("moonshot.cn") || modelName.includes("kimi") || modelId.includes("kimi")) {
    return 1;
  }

  return 0.2;
}

function extractContent(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }
        if (part && typeof part === "object" && "text" in part && typeof part.text === "string") {
          return part.text;
        }
        return "";
      })
      .join("\n");
  }

  return "";
}

function isArkCompatibleModel(model: ModelConfig): boolean {
  return model.baseUrl.toLowerCase().includes("ark.cn-beijing.volces.com");
}

function isZaiCompatibleModel(model: ModelConfig): boolean {
  const baseUrl = model.baseUrl.toLowerCase();
  return baseUrl.includes("api.z.ai") || baseUrl.includes("open.bigmodel.cn");
}

function isOpenAIHostedModel(model: ModelConfig): boolean {
  return model.baseUrl.toLowerCase().includes("api.openai.com");
}

function isLoopbackHumanRelay(model: ModelConfig): boolean {
  try {
    const url = new URL(model.baseUrl);
    const loopback = ["127.0.0.1", "localhost", "[::1]", "::1"].includes(url.hostname.toLowerCase());
    return loopback && /(?:^|[-_])live$/i.test(model.id || model.model);
  } catch {
    return false;
  }
}

export function supportsOpenAICompatibleVisionInput(model: ModelConfig): boolean {
  void model;
  return false;
}

function usesOpenAINewTokenParameter(model: ModelConfig): boolean {
  if (!isOpenAIHostedModel(model)) {
    return false;
  }
  const modelName = model.model.toLowerCase();
  return /^(?:gpt-5|o[134]|o4)/.test(modelName);
}

function supportsTemperatureParameter(model: ModelConfig): boolean {
  if (!isOpenAIHostedModel(model)) {
    return true;
  }
  const modelName = model.model.toLowerCase();
  return !/^(?:gpt-5|o[134]|o4)/.test(modelName);
}

type OpenAICompatibleCompletionChoice = {
  message?: { content?: unknown; reasoning_content?: unknown };
  finish_reason?: unknown;
  finishReason?: unknown;
  stop_reason?: unknown;
  stopReason?: unknown;
};

type OpenAICompatibleCompletionResponse = {
  error?: { code?: string; message?: string; type?: string };
  choices?: OpenAICompatibleCompletionChoice[];
};

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function stringifyFinishReason(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (isObjectRecord(value)) {
    const nestedReason =
      value.reason ??
      value.type ??
      value.code ??
      value.finish_reason ??
      value.finishReason ??
      value.stop_reason ??
      value.stopReason;
    const nested = stringifyFinishReason(nestedReason);
    if (nested) {
      return nested;
    }
  }
  return "";
}

function getChoiceFinishReason(choice: OpenAICompatibleCompletionChoice): string {
  return (
    stringifyFinishReason(choice.finish_reason) ||
    stringifyFinishReason(choice.finishReason) ||
    stringifyFinishReason(choice.stop_reason) ||
    stringifyFinishReason(choice.stopReason)
  );
}

function isOutputLimitFinishReason(reason: string): boolean {
  const normalized = reason.toLowerCase().replace(/[\s-]+/g, "_");
  return /^(?:length|max_tokens?|max_completion_tokens?|max_output_tokens?|output_limit|token_limit|content_length|incomplete)$/.test(
    normalized,
  );
}

function buildOutputLimitError(model: ModelConfig, finishReason: string, partialContent: string): Error {
  const partialLength = partialContent.length;
  const detail = partialLength ? ` A partial ${partialLength}-character response was discarded.` : "";
  return new Error(
    `Model ${model.id} stopped because the API reported finish_reason=${JSON.stringify(
      finishReason,
    )}, which indicates the output length/token limit was reached.${detail}`,
  );
}

function getInitialMaxOutputTokens(model: ModelConfig): number {
  return resolveDefaultMaxOutputTokens(model);
}

function getRetryMaxOutputTokens(model: ModelConfig, initialMaxTokens: number): number {
  return Math.min(
    resolveOutputRetryCeilingTokens(model),
    Math.max(OUTPUT_LIMIT_RETRY_MIN_TOKENS, Math.round(initialMaxTokens * 2)),
  );
}

function providerMessageErrorAllowsUserPromptRetry(error: unknown): boolean {
  if (error instanceof ProviderHttpError && ![400, 422].includes(error.status)) {
    return false;
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /messages?\s+parameter\s+is\s+illegal|invalid\s+messages?|unsupported\s+message\s+role|role.*(?:illegal|invalid)/i.test(
    message,
  );
}

function buildUserPromptFallbackMessages(messages: NormalizedModelMessage[]): NormalizedModelMessage[] {
  const prompt = messages
    .map((message) => message.content?.trim())
    .filter(Boolean)
    .join("\n\n");
  return prompt ? [{ role: "user", content: prompt }] : messages;
}

export function toOpenAICompatibleMessages(
  messages: NormalizedModelMessage[],
): Array<Record<string, unknown>> {
  return messages.map((message) => ({ role: message.role, content: message.content }));
}

async function requestCompletion(
  model: ModelConfig,
  apiKey: string,
  messages: NormalizedModelMessage[],
  signal?: AbortSignal,
  maxOutputTokens?: number,
): Promise<OpenAICompatibleCompletionResponse> {
  const runtimeMaxOutputTokens = resolveDefaultMaxOutputTokens(model);
  const maxTokens = Math.max(1, Math.round(maxOutputTokens ?? runtimeMaxOutputTokens));
  if (maxTokens > runtimeMaxOutputTokens) {
    throw new ModelTokenCapabilityError(
      `Model ${JSON.stringify(model.id || model.model)} request attempted ${maxTokens.toLocaleString("en-US")} output tokens, exceeding the shared ` +
        `runtime maxOutputTokens=${runtimeMaxOutputTokens.toLocaleString("en-US")}. The request was blocked before contacting the provider.`,
    );
  }
  const body: Record<string, unknown> = {
    model: model.model,
    stream: false,
    messages: toOpenAICompatibleMessages(messages),
  };
  if (supportsTemperatureParameter(model)) {
    body.temperature = resolveTemperature(model);
  }
  if (usesOpenAINewTokenParameter(model)) {
    body.max_completion_tokens = maxTokens;
  } else {
    body.max_tokens = maxTokens;
  }

  const response = await fetch(joinUrl(model.baseUrl, "/chat/completions"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    signal,
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    throw new ProviderHttpError(response.status, await response.text());
  }

  const data = (await response.json()) as unknown;
  if (!isObjectRecord(data)) {
    throw new Error(`Model ${model.id} returned an invalid JSON response instead of a completion object.`);
  }

  return data as OpenAICompatibleCompletionResponse;
}

export class OpenAICompatibleAdapter implements ChatModelAdapter {
  async complete(model: ModelConfig, messages: NormalizedModelMessage[], signal?: AbortSignal): Promise<string> {
    resolveModelTokenCapabilities(model);
    const apiKey =
      model.apiKey?.trim() ||
      (model.apiKeyEnv ? process.env[model.apiKeyEnv] : undefined) ||
      (isLoopbackHumanRelay(model) ? "local-human-relay" : undefined);
    if (!apiKey) {
      throw new Error(
        `Model ${model.id} needs an apiKey in the GUI config or environment variable ${model.apiKeyEnv ?? "API key"}.`,
      );
    }

    // One additional request for this logical completion, shared by transient recovery,
    // provider role compatibility, empty-response compatibility, and output-limit retry.
    // Nested fallback branches must not each create their own retry budget.
    let additionalRequestUsed = false;

    const readResponse = async (payload: NormalizedModelMessage[], allowArkFallback: boolean): Promise<string> => {
      const canRetryAsUserPrompt =
        allowArkFallback &&
        (
          (
            isArkCompatibleModel(model) &&
            payload.length === 1 &&
            payload[0]?.role === "system" &&
            typeof payload[0]?.content === "string" &&
            payload[0].content.trim().length > 0
          ) ||
          (
            isZaiCompatibleModel(model) &&
            payload.some((message) => message.content?.trim()) &&
            !payload.some((message) => message.role === "user")
          )
        );
      const userPromptFallbackPayload = canRetryAsUserPrompt
        ? buildUserPromptFallbackMessages(payload)
        : payload;

      const readOnce = async (maxOutputTokens: number): Promise<{
        content: string;
        reasoningContent: string;
        outputText: string;
        finishReason: string;
      }> => {
        let data: Awaited<ReturnType<typeof requestCompletion>>;
        try {
          data = await requestCompletion(model, apiKey, payload, signal, maxOutputTokens);
        } catch (firstError) {
          if (signal?.aborted) {
            throw firstError;
          }
          const roleCorrection = canRetryAsUserPrompt && providerMessageErrorAllowsUserPromptRetry(firstError);
          if (additionalRequestUsed || (!roleCorrection && !allowsTransientTransportRetry(firstError))) {
            throw firstError;
          }
          additionalRequestUsed = true;
          // Brief jittered pause before the single transport-level retry. The engine
          // stacks several retry layers on top of this call; with zero delay a failing
          // provider gets hammered with hundreds of back-to-back requests per stage.
          await new Promise((resolve) => setTimeout(resolve, 750 + Math.floor(Math.random() * 750)));
          if (signal?.aborted) {
            throw firstError;
          }
          if (roleCorrection) {
            data = await requestCompletion(model, apiKey, userPromptFallbackPayload, signal, maxOutputTokens);
          } else {
            data = await requestCompletion(model, apiKey, payload, signal, maxOutputTokens);
          }
        }

        if (data.error) {
          const details = [data.error.code, data.error.message, data.error.type].filter(Boolean).join(" | ");
          throw new Error(details || `Model ${model.id} returned an error payload.`);
        }

        const choice = data.choices?.[0];
        const finishReason = choice ? getChoiceFinishReason(choice) : "";
        const content = extractContent(choice?.message?.content).trim();
        const reasoningContent = extractContent(choice?.message?.reasoning_content).trim();
        const outputText = content || reasoningContent;
        return { content, reasoningContent, outputText, finishReason };
      };

      let result: Awaited<ReturnType<typeof readOnce>>;
      try {
        const initialMaxTokens = getInitialMaxOutputTokens(model);
        result = await readOnce(initialMaxTokens);
        if (result.finishReason && isOutputLimitFinishReason(result.finishReason)) {
          const retryMaxTokens = getRetryMaxOutputTokens(model, initialMaxTokens);
          if (retryMaxTokens > initialMaxTokens && !additionalRequestUsed) {
            additionalRequestUsed = true;
            result = await readOnce(retryMaxTokens);
          }
        }
      } catch (error) {
        // Some compatible providers return role errors inside an HTTP 200 error object.
        // Preserve that correction without turning arbitrary provider failures into a
        // second transport-retry tree.
        if (canRetryAsUserPrompt && !additionalRequestUsed && providerMessageErrorAllowsUserPromptRetry(error)) {
          additionalRequestUsed = true;
          return readResponse(userPromptFallbackPayload, false);
        }
        throw error;
      }

      if (result.finishReason && isOutputLimitFinishReason(result.finishReason)) {
        throw buildOutputLimitError(model, result.finishReason, result.outputText);
      }

      if (result.content) {
        return result.content;
      }

      if (result.reasoningContent) {
        return result.reasoningContent;
      }

      if (canRetryAsUserPrompt && !additionalRequestUsed) {
        additionalRequestUsed = true;
        return readResponse(userPromptFallbackPayload, false);
      }

      throw new Error(`Model ${model.id} returned an empty response body.`);
    };

    return readResponse(messages, true);
  }
}
