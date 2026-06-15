import type { ModelConfig, NormalizedModelMessage } from "../types.js";

export interface ChatModelAdapter {
  complete(model: ModelConfig, messages: NormalizedModelMessage[], signal?: AbortSignal): Promise<string>;
}
