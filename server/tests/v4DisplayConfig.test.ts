import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("v4 configuration reads do not create keys, migrate models, expose secrets or hide corruption", async () => {
  const originalCwd = process.cwd();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-v4-display-"));
  await fs.mkdir(path.join(root, "server")); await fs.mkdir(path.join(root, "data"));
  const registry = path.join(root, "data", "models.json");
  const example = path.join(root, "data", "models.example.json");
  const bytes = JSON.stringify([{ id: "fixture", label: "Fixture", provider: "openai-compatible", model: "fixture",
    baseUrl: "https://example.invalid/v1", apiKey: "synthetic-secret-not-a-credential",
    contextWindowTokens: 32_000, maxOutputTokens: 8_000 }]);
  try {
    process.chdir(path.join(root, "server"));
    const { StorageService } = await import("../src/services/storage.js");
    const storage = new StorageService();
    await fs.writeFile(example, "[]\n");
    assert.deepEqual(await storage.readModelsForDisplay(), []);
    assert.deepEqual(await fs.readdir(path.join(root, "data")), ["models.example.json"]);
    await fs.writeFile(example, bytes);
    const absent = await storage.readModelsForDisplay();
    assert.equal(absent.length, 1); assert.equal(absent[0].hasStoredApiKey, true);
    assert.equal(absent[0].contextWindowTokens, 1_000_000); assert.equal(absent[0].maxOutputTokens, 384_000);
    assert.equal(absent[0].apiKey, undefined); assert.equal(absent[0].encryptedApiKey, undefined);
    assert.deepEqual(await fs.readdir(path.join(root, "data")), ["models.example.json"]);
    await fs.writeFile(registry, bytes);
    await fs.writeFile(example, "[]\n");
    assert.deepEqual(await storage.readModelsForDisplay(), absent);
    assert.equal(await fs.readFile(registry, "utf8"), bytes);
    assert.deepEqual((await fs.readdir(path.join(root, "data"))).sort(), ["models.example.json", "models.json"]);
    await fs.writeFile(registry, "not json");
    await assert.rejects(storage.readModelsForDisplay());
    assert.equal(await fs.readFile(registry, "utf8"), "not json");
    await fs.writeFile(registry, "{}"); await assert.rejects(storage.readModelsForDisplay(), /registry is invalid/);
  } finally {
    process.chdir(originalCwd);
    assert.ok(root.startsWith(path.join(os.tmpdir(), "autophysicist-v4-display-")));
    await fs.rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
});
