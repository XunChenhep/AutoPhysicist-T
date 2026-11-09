import assert from "node:assert/strict";
import test from "node:test";
import {
  supportsOpenAICompatibleVisionInput,
  toOpenAICompatibleMessages,
} from "../src/adapters/openaiCompatible.js";
import type { ModelConfig } from "../src/types.js";

const baseModel: ModelConfig = {
  id: "fixture",
  label: "Fixture",
  provider: "openai-compatible",
  model: "fixture",
  baseUrl: "https://example.test/v1",
};

test("vision support remains disabled for legacy overrides and vision-like model names", () => {
  assert.equal(
    supportsOpenAICompatibleVisionInput({ ...baseModel, supportsVisionInput: true }),
    false,
  );
  assert.equal(
    supportsOpenAICompatibleVisionInput({
      ...baseModel,
      id: "gpt-5",
      model: "gpt-5",
    }),
    false,
  );
});

test("OpenAI-compatible message conversion strips image attachments", () => {
  const messages = toOpenAICompatibleMessages([
    {
      role: "user",
      content: "Inspect both pages.",
      imageAttachments: [
        {
          mediaType: "image/png",
          dataUrl: "data:image/png;base64,cGFnZTE=",
          sourcePath: "page-1.png",
          sha256: "1".repeat(64),
        },
        {
          mediaType: "image/jpeg",
          dataUrl: "data:image/jpeg;base64,cGFnZTI=",
          sourcePath: "page-2.jpg",
          sha256: "2".repeat(64),
        },
      ],
    },
  ]);

  assert.deepEqual(messages, [{ role: "user", content: "Inspect both pages." }]);
  assert.doesNotMatch(JSON.stringify(messages), /image_url|data:image|base64/i);
});
