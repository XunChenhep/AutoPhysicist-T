import type { ChatModelAdapter } from "./base.js";
import type { ModelConfig, NormalizedModelMessage } from "../types.js";

const DEFAULT_MAX_OUTPUT_TOKENS = 16_000;
const OUTPUT_LIMIT_RETRY_MIN_TOKENS = 32_000;
const OUTPUT_LIMIT_RETRY_MAX_TOKENS = 48_000;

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
  const configured =
    typeof model.maxOutputTokens === "number" && Number.isFinite(model.maxOutputTokens) && model.maxOutputTokens > 0
      ? Math.round(model.maxOutputTokens)
      : 0;
  return Math.max(configured, DEFAULT_MAX_OUTPUT_TOKENS);
}

function getRetryMaxOutputTokens(initialMaxTokens: number): number {
  return Math.min(
    OUTPUT_LIMIT_RETRY_MAX_TOKENS,
    Math.max(OUTPUT_LIMIT_RETRY_MIN_TOKENS, Math.round(initialMaxTokens * 2)),
  );
}

function providerMessageErrorAllowsUserPromptRetry(error: unknown): boolean {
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

async function requestCompletion(
  model: ModelConfig,
  apiKey: string,
  messages: NormalizedModelMessage[],
  signal?: AbortSignal,
  maxOutputTokens?: number,
): Promise<OpenAICompatibleCompletionResponse> {
  const maxTokens = Math.max(1, Math.round(maxOutputTokens ?? getInitialMaxOutputTokens(model)));
  const body: Record<string, unknown> = {
    model: model.model,
    stream: false,
    messages,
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
    throw new Error(await response.text());
  }

  const data = (await response.json()) as unknown;
  if (!isObjectRecord(data)) {
    throw new Error(`Model ${model.id} returned an invalid JSON response instead of a completion object.`);
  }

  return data as OpenAICompatibleCompletionResponse;
}

export class OpenAICompatibleAdapter implements ChatModelAdapter {
  async complete(model: ModelConfig, messages: NormalizedModelMessage[], signal?: AbortSignal): Promise<string> {
    const apiKey = model.apiKey?.trim() || (model.apiKeyEnv ? process.env[model.apiKeyEnv] : undefined);
    if (!apiKey) {
      throw new Error(
        `Model ${model.id} needs an apiKey in the GUI config or environment variable ${model.apiKeyEnv ?? "API key"}.`,
      );
    }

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
          try {
            data = await requestCompletion(model, apiKey, payload, signal, maxOutputTokens);
          } catch (firstError) {
            if (signal?.aborted) {
              throw firstError;
            }
            if (canRetryAsUserPrompt && providerMessageErrorAllowsUserPromptRetry(firstError)) {
              data = await requestCompletion(model, apiKey, userPromptFallbackPayload, signal, maxOutputTokens);
            } else {
            data = await requestCompletion(model, apiKey, payload, signal, maxOutputTokens);
            }
          }
        } catch (error) {
          throw error;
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
          const retryMaxTokens = getRetryMaxOutputTokens(initialMaxTokens);
          if (retryMaxTokens > initialMaxTokens) {
            result = await readOnce(retryMaxTokens);
          }
        }
      } catch (error) {
        if (canRetryAsUserPrompt) {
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

      if (canRetryAsUserPrompt) {
        return readResponse(userPromptFallbackPayload, false);
      }

      throw new Error(`Model ${model.id} returned an empty response body.`);
    };

    return readResponse(messages, true);
  }
}
