import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("fixed capacity survives passive display, runtime migration and model saves without changing credentials or endpoints", async () => {
  const originalCwd = process.cwd();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-fixed-model-policy-"));
  const registryPath = path.join(root, "data", "models.json");
  const fixture = { id: "fixed-policy-fixture", label: "Fixture", provider: "openai-compatible" as const,
    model: "unmodified-provider-model", baseUrl: "https://fixture.invalid/v1", apiKey: "synthetic-policy-test-secret",
    contextWindowTokens: 64_000, maxOutputTokens: 8_000 };
  const originalBytes = JSON.stringify([fixture]);
  try {
    await fs.mkdir(path.join(root, "server"));
    await fs.mkdir(path.join(root, "data"));
    await fs.writeFile(registryPath, originalBytes);
    process.chdir(path.join(root, "server"));
    const { StorageService } = await import("../src/services/storage.js");
    // Storage binds its root at import. Subsequent helpers must not inherit the
    // temporary directory as cwd and keep it locked during parallel Windows QA.
    process.chdir(originalCwd);
    const storage = new StorageService();
    const display = await storage.readModelsForDisplay();
    assert.equal(display[0].contextWindowTokens, 1_000_000);
    assert.equal(display[0].maxOutputTokens, 384_000);
    assert.equal(display[0].apiKey, undefined);
    assert.equal(await fs.readFile(registryPath, "utf8"), originalBytes);
    assert.deepEqual(await fs.readdir(path.join(root, "data")), ["models.json"]);

    const runtime = await storage.loadModelsForRuntime();
    assert.equal(runtime[0].contextWindowTokens, 1_000_000);
    assert.equal(runtime[0].maxOutputTokens, 384_000);
    assert.equal(runtime[0].model, fixture.model);
    assert.equal(runtime[0].baseUrl, fixture.baseUrl);
    assert.equal(runtime[0].apiKey, fixture.apiKey);
    const migrated = JSON.parse(await fs.readFile(registryPath, "utf8"));
    assert.equal(migrated[0].contextWindowTokens, 1_000_000);
    assert.equal(migrated[0].maxOutputTokens, 384_000);
    assert.equal(migrated[0].apiKey, undefined);
    assert.equal(typeof migrated[0].encryptedApiKey, "string");

    for (const declaration of [
      { contextWindowTokens: 16_000, maxOutputTokens: 1_000 },
      { contextWindowTokens: 2_000_000, maxOutputTokens: 999_999 },
      { contextWindowTokens: undefined, maxOutputTokens: undefined },
    ]) {
      const saved = await storage.saveModels([{ ...display[0], ...declaration, label: "Renamed fixture" }]);
      assert.equal(saved[0].contextWindowTokens, 1_000_000);
      assert.equal(saved[0].maxOutputTokens, 384_000);
      assert.equal(saved[0].apiKey, undefined);
      assert.equal(saved[0].label, "Renamed fixture");
      const stored = JSON.parse(await fs.readFile(registryPath, "utf8"));
      assert.equal(stored[0].contextWindowTokens, 1_000_000);
      assert.equal(stored[0].maxOutputTokens, 384_000);
      assert.equal(stored[0].encryptedApiKey, migrated[0].encryptedApiKey);
      const nextRuntime = await storage.loadModelsForRuntime();
      assert.equal(nextRuntime[0].apiKey, fixture.apiKey);
      assert.equal(nextRuntime[0].model, fixture.model);
      assert.equal(nextRuntime[0].baseUrl, fixture.baseUrl);
    }
  } finally {
    process.chdir(originalCwd);
    assert.ok(root.startsWith(path.join(os.tmpdir(), "autophysicist-fixed-model-policy-")));
    await fs.rm(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 });
  }
});
