import assert from "node:assert/strict";
import test from "node:test";
import { OllamaAdapter } from "../src/adapters/ollama.js";
import { OpenAICompatibleAdapter } from "../src/adapters/openaiCompatible.js";
import type { ModelConfig } from "../src/types.js";

const imageAttachment = {
  mediaType: "image/png" as const,
  dataUrl: "data:image/png;base64,cGl4ZWxz",
  sourcePath: "preview.png",
  sha256: "a".repeat(64),
};

function openAIModel(overrides: Partial<ModelConfig> = {}): ModelConfig {
  return {
    id: "codex-live",
    label: "Codex Live",
    provider: "openai-compatible",
    model: "codex-live",
    baseUrl: "http://127.0.0.1:9802/v1",
    apiKey: "test-only",
    ...overrides,
  };
}

test("OpenAI-compatible requests use the shared output ceiling and strip image attachments", async () => {
  const originalFetch = globalThis.fetch;
  const requestBodies: Array<Record<string, unknown>> = [];
  globalThis.fetch = async (_input, init) => {
    requestBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "complete" }, finish_reason: "stop" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const result = await new OpenAICompatibleAdapter().complete(
      openAIModel(),
      [{ role: "user", content: "hello", imageAttachments: [imageAttachment] }],
    );
    assert.equal(result, "complete");
    assert.equal(requestBodies.length, 1);
    assert.equal(requestBodies[0]?.max_tokens, 384_000);
    assert.deepEqual(requestBodies[0]?.messages, [{ role: "user", content: "hello" }]);
    assert.doesNotMatch(JSON.stringify(requestBodies[0]), /image_url|data:image/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OpenAI-hosted reasoning models receive the shared max_completion_tokens value", async () => {
  const originalFetch = globalThis.fetch;
  let requestBody: Record<string, unknown> | undefined;
  globalThis.fetch = async (_input, init) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "complete" }, finish_reason: "stop" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const result = await new OpenAICompatibleAdapter().complete(
      openAIModel({
        id: "gpt-5-test",
        model: "gpt-5-test",
        baseUrl: "https://api.openai.com/v1",
      }),
      [{ role: "user", content: "hello" }],
    );
    assert.equal(result, "complete");
    assert.equal(requestBody?.max_completion_tokens, 384_000);
    assert.equal(requestBody?.max_tokens, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("an output-limit response does not retry above the shared ceiling", async () => {
  const originalFetch = globalThis.fetch;
  const requestedLimits: number[] = [];
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { max_tokens?: number };
    requestedLimits.push(body.max_tokens ?? 0);
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "partial" }, finish_reason: "length" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    await assert.rejects(
      () =>
        new OpenAICompatibleAdapter().complete(
          openAIModel(),
          [{ role: "user", content: "hello" }],
        ),
      /output length\/token limit was reached/i,
    );
    assert.deepEqual(requestedLimits, [384_000]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a stale registry token capability cannot lower the fixed OpenAI-compatible request budget", async () => {
  const originalFetch = globalThis.fetch;
  let requestBody: Record<string, unknown> | undefined;
  globalThis.fetch = async (_input, init) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "complete" }, finish_reason: "stop" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const result = await new OpenAICompatibleAdapter().complete(
      openAIModel({ contextWindowTokens: 64_000, maxOutputTokens: 8_000 }),
      [{ role: "user", content: "hello" }],
    );
    assert.equal(result, "complete");
    assert.equal(requestBody?.max_tokens, 384_000);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Ollama receives the shared token options and strips image attachments", async () => {
  const originalFetch = globalThis.fetch;
  let requestBody: Record<string, unknown> | undefined;
  globalThis.fetch = async (_input, init) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(
      JSON.stringify({ message: { content: "local complete" } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const result = await new OllamaAdapter().complete(
      {
        ...openAIModel(),
        id: "ollama-local",
        provider: "ollama",
        model: "local-model",
        baseUrl: "http://127.0.0.1:11434",
        apiKey: undefined,
        contextWindowTokens: 32_000,
        maxOutputTokens: 4_000,
      },
      [{ role: "user", content: "hello", imageAttachments: [imageAttachment] }],
    );
    assert.equal(result, "local complete");
    assert.deepEqual(requestBody?.options, { num_ctx: 1_000_000, num_predict: 384_000 });
    assert.deepEqual(requestBody?.messages, [{ role: "user", content: "hello" }]);
    assert.doesNotMatch(JSON.stringify(requestBody), /imageAttachments|data:image/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
