import assert from "node:assert/strict";
import test from "node:test";
import { modelCredentialOriginsMatch, resolveModelCatalogCredentials } from "../src/services/modelCredentialOrigin.js";
import { StorageService } from "../src/services/storage.js";
import type { ModelConfig } from "../src/types.js";

const existingModel = { baseUrl: "https://provider.example/v1", apiKey: "existing-private-key", apiKeyEnv: "OLD_PROVIDER_KEY" };

test("credential reuse compares complete normalized origin, including scheme and port", () => {
  assert.equal(modelCredentialOriginsMatch(existingModel.baseUrl, "https://PROVIDER.EXAMPLE:443/v2/"), true);
  for (const target of ["https://provider.example.other/v1", "https://other.example/v1", "http://provider.example/v1", "https://provider.example:444/v1", "file:///local", "https://user:password@provider.example/v1"]) {
    assert.equal(modelCredentialOriginsMatch(existingModel.baseUrl, target), false, target);
  }
});

test("catalog fetch cannot forward stored or inherited environment credentials to a changed endpoint", () => {
  for (const apiKey of [undefined, "********", "[REDACTED]"]) {
    assert.throws(() => resolveModelCatalogCredentials({ existingModel, baseUrl: "https://other.example/v1", allowStoredApiKey: true, apiKey }), /origin changed/);
  }
  assert.throws(() => resolveModelCatalogCredentials({ existingModel, baseUrl: "https://other.example/v1", allowStoredApiKey: false, apiKeyEnv: "OLD_PROVIDER_KEY" }), /origin changed/);
  assert.deepEqual(resolveModelCatalogCredentials({ existingModel, baseUrl: existingModel.baseUrl, allowStoredApiKey: true }), { apiKey: existingModel.apiKey, apiKeyEnv: existingModel.apiKeyEnv });
  assert.deepEqual(resolveModelCatalogCredentials({ existingModel, baseUrl: "https://other.example/v1", allowStoredApiKey: true, apiKey: "explicit-new-key" }), { apiKey: "explicit-new-key" });
  assert.deepEqual(resolveModelCatalogCredentials({ existingModel, baseUrl: "https://other.example/v1", allowStoredApiKey: true, apiKeyEnv: "NEW_PROVIDER_KEY" }), { apiKeyEnv: "NEW_PROVIDER_KEY" });
});

test("model saves reject an origin change with an inherited secret before writing configuration", async () => {
  const storage = new StorageService();
  // In-memory doubles: rejection must happen before saveModels reaches its disk write.
  const internals = storage as unknown as {
    readStoredModels(): Promise<unknown[]>;
    getModelEncryptionKey(): Promise<Buffer>;
  };
  internals.readStoredModels = async () => [{ ...existingModel, id: "origin-fixture", encryptedApiKey: "existing-encrypted-secret" }];
  internals.getModelEncryptionKey = async () => Buffer.alloc(32, 1);
  for (const apiKey of [undefined, "********", "[REDACTED]"]) {
    await assert.rejects(storage.saveModels([{
      id: "origin-fixture", label: "Fixture", provider: "openai-compatible", model: "fixture",
      baseUrl: "https://other.example/v1", apiKey, apiKeyEnv: "OLD_PROVIDER_KEY",
    } as ModelConfig]), /origin changed/);
  }
});
