import type { ChatModelAdapter } from "./base.js";
import type { ModelConfig, NormalizedModelMessage } from "../types.js";
import { resolveModelTokenCapabilities } from "../services/modelTokenBudget.js";

function joinUrl(baseUrl: string, suffix: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${suffix}`;
}

export class OllamaAdapter implements ChatModelAdapter {
  async complete(model: ModelConfig, messages: NormalizedModelMessage[], signal?: AbortSignal): Promise<string> {
    const capabilities = resolveModelTokenCapabilities(model);
    const response = await fetch(joinUrl(model.baseUrl, "/api/chat"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      signal,
      body: JSON.stringify({
        model: model.model,
        stream: false,
        messages: messages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        options: {
          num_ctx: capabilities.contextWindowTokens,
          num_predict: capabilities.maxOutputTokens,
        },
      })
    });

    if (!response.ok) {
      throw new Error(await response.text());
    }

    const data = (await response.json()) as {
      message?: { content?: string };
    };

    return (data.message?.content ?? "").trim();
  }
}
