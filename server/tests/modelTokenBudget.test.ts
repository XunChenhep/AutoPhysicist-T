import assert from "node:assert/strict";
import test from "node:test";
import {
  applyRegistryStandardTokenCapabilities,
  DEFAULT_MODEL_CONTEXT_WINDOW_TOKENS,
  DEFAULT_MODEL_MAX_OUTPUT_TOKENS,
  readDeclaredTokenCapability,
  REGISTRY_STANDARD_CONTEXT_WINDOW_TOKENS,
  REGISTRY_STANDARD_MAX_OUTPUT_TOKENS,
  REGISTRY_STANDARD_MODEL_NAME,
  resolveDefaultContextWindowTokens,
  resolveDefaultMaxOutputTokens,
  resolveModelTokenCapabilities,
  resolveOutputRetryCeilingTokens,
  resolveSafetyReserveTokens,
} from "../src/services/modelTokenBudget.js";
import type { ModelConfig } from "../src/types.js";
import { MODEL_CAPACITY_INPUT_TOKENS, MODEL_CAPACITY_POLICY, fixedManualProvider } from "../../shared/model-capacity.mjs";

function model(overrides: Partial<ModelConfig> = {}): ModelConfig {
  return {
    id: "declared-model",
    label: "Declared Model",
    provider: "openai-compatible",
    model: "provider-model",
    baseUrl: "https://provider.example/v1",
    ...overrides,
  };
}

test("all models use the shared context and output defaults without registry declarations", () => {
  assert.deepEqual(resolveModelTokenCapabilities(model()), {
    contextWindowTokens: 1_000_000,
    maxOutputTokens: 384_000,
  });
  assert.equal(DEFAULT_MODEL_CONTEXT_WINDOW_TOKENS, 1_000_000);
  assert.equal(DEFAULT_MODEL_MAX_OUTPUT_TOKENS, 384_000);
  assert.equal(resolveDefaultContextWindowTokens(model()), 1_000_000);
  assert.equal(resolveDefaultMaxOutputTokens(model()), 384_000);
});

test("all provider kinds and stale registry declarations resolve to the fixed application policy", () => {
  for (const provider of ["openai-compatible", "ollama"] as const) {
    for (const declaration of [
      { contextWindowTokens: 128_000, maxOutputTokens: 8_000 },
      { contextWindowTokens: 5_000_000, maxOutputTokens: 500_000 },
      { contextWindowTokens: -1, maxOutputTokens: Number.NaN },
      { contextWindowTokens: 10, maxOutputTokens: 10 },
      { contextWindowTokens: 32_000 },
      { maxOutputTokens: 1_000 },
    ]) {
      assert.deepEqual(resolveModelTokenCapabilities(model({ provider, ...declaration })),
        { contextWindowTokens: 1_000_000, maxOutputTokens: 384_000 });
    }
  }
});

test("the output retry ceiling cannot be changed by a per-model declaration", () => {
  assert.equal(resolveOutputRetryCeilingTokens(model()), 384_000);
  assert.equal(resolveOutputRetryCeilingTokens(model({ maxOutputTokens: 8_000 })), 384_000);
  assert.equal(resolveOutputRetryCeilingTokens(model({ maxOutputTokens: 900_000 })), 384_000);
});

test("the shared policy reserves output and safety inside total context, not in addition to it", () => {
  const caps = resolveModelTokenCapabilities(model({ contextWindowTokens: 32_000 }));
  assert.equal(caps.contextWindowTokens, 1_000_000);
  assert.equal(resolveSafetyReserveTokens(model(), caps.contextWindowTokens), 32_000);
  assert.equal(MODEL_CAPACITY_INPUT_TOKENS, 584_000);
  assert.equal(MODEL_CAPACITY_INPUT_TOKENS + caps.maxOutputTokens + MODEL_CAPACITY_POLICY.safetyTokens, caps.contextWindowTokens);
  assert.equal(Object.isFrozen(MODEL_CAPACITY_POLICY), true);
  const manual = fixedManualProvider("fixture-model");
  assert.deepEqual(manual, { modelId: "fixture-model", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 });
  manual.contextTokens = 10;
  assert.equal(fixedManualProvider("fixture-model").contextTokens, 1_000_000);
});

test("every model registry projection uses the same fixed capability, without override fallbacks", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const storageText = fs.readFileSync(path.resolve("src/services/storage.ts"), "utf8");
  const serverTypesText = fs.readFileSync(path.resolve("src/types.ts"), "utf8");
  const clientTypesText = fs.readFileSync(path.resolve("../src/types.ts"), "utf8");
  // Stored, client and runtime projections must agree, including editors without fields.
  const storedBase = storageText.slice(storageText.indexOf("function toStoredModelBase("), storageText.indexOf("function toClientModel("));
  assert.match(storedBase, /contextWindowTokens: REGISTRY_STANDARD_CONTEXT_WINDOW_TOKENS,/);
  assert.match(storedBase, /maxOutputTokens: REGISTRY_STANDARD_MAX_OUTPUT_TOKENS,/);
  const clientModel = storageText.slice(storageText.indexOf("function toClientModel("), storageText.indexOf("function resolveRuntimeModelApiKey("));
  assert.match(clientModel, /contextWindowTokens: REGISTRY_STANDARD_CONTEXT_WINDOW_TOKENS,/);
  assert.match(clientModel, /maxOutputTokens: REGISTRY_STANDARD_MAX_OUTPUT_TOKENS,/);
  assert.match(storageText, /\.\.\.toClientModel\(model\),\s*apiKey: resolveRuntimeModelApiKey\(model, key\),/);
  assert.doesNotMatch(storageText, /readDeclaredTokenCapability\(/);
  assert.match(storageText, /if \(storedModelNeedsFixedTokenPolicy\(model\)\) \{\s*migrated = true;/);
  // Only a positive finite number is a declaration.
  assert.equal(readDeclaredTokenCapability(200_000.7), 200_000);
  assert.equal(readDeclaredTokenCapability(0), undefined);
  assert.equal(readDeclaredTokenCapability("200000"), undefined);
  // Both ModelConfig mirrors declare the fields.
  for (const text of [serverTypesText, clientTypesText]) {
    assert.match(text, /contextWindowTokens\?: number;/);
    assert.match(text, /maxOutputTokens\?: number;/);
  }
});

test("registry defaults and legacy explicit values are pinned to the same fixed policy", () => {
  assert.equal(REGISTRY_STANDARD_MODEL_NAME, "deepseek-v4-pro");
  assert.equal(REGISTRY_STANDARD_CONTEXT_WINDOW_TOKENS, 1_000_000);
  assert.equal(REGISTRY_STANDARD_MAX_OUTPUT_TOKENS, 384_000);
  const base = { id: "m", label: "M", provider: "openai-compatible" as const, model: "m", baseUrl: "http://127.0.0.1:1" };
  const pinned = applyRegistryStandardTokenCapabilities(base);
  assert.equal(pinned.contextWindowTokens, REGISTRY_STANDARD_CONTEXT_WINDOW_TOKENS);
  assert.equal(pinned.maxOutputTokens, REGISTRY_STANDARD_MAX_OUTPUT_TOKENS);
  const explicit = applyRegistryStandardTokenCapabilities({ ...base, contextWindowTokens: 200_000, maxOutputTokens: 32_000 });
  assert.equal(explicit.contextWindowTokens, 1_000_000);
  assert.equal(explicit.maxOutputTokens, 384_000);
  const half = applyRegistryStandardTokenCapabilities({ ...base, contextWindowTokens: 131_072 });
  assert.equal(half.contextWindowTokens, 1_000_000);
  assert.equal(half.maxOutputTokens, REGISTRY_STANDARD_MAX_OUTPUT_TOKENS);
  // Registry display and budget arithmetic must no longer disagree.
  const resolved = resolveModelTokenCapabilities(pinned);
  assert.equal(resolved.contextWindowTokens, DEFAULT_MODEL_CONTEXT_WINDOW_TOKENS);
  assert.equal(resolved.maxOutputTokens, DEFAULT_MODEL_MAX_OUTPUT_TOKENS);
});
