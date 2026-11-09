import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { tempDirectory } from "./helpers/taskFixture.js";

const prepare = await import(pathToFileURL(path.resolve(import.meta.dirname, "../../../tools/lightweight/blind/prepare-run.mjs")).href);

test("Codex preparation keeps the historical registry default and records a truthful opt-in model", () => {
  const capacity = { contextTokens: 1_000_000, maxOutputTokens: 384_000 };
  const historical = prepare.blindModels(capacity);
  assert.equal(historical[0].id, prepare.BLIND_MODEL_ID);
  const codex = prepare.blindModels(capacity, 9806, prepare.CODEX_BLIND_MODEL_ID);
  assert.equal(codex[0].id, "blind-relay/gpt-6.1-sol-codex-exec");
  assert.equal(codex[0].model, codex[0].id);
  assert.equal(codex[0].contextWindowTokens, 1_000_000, "registry standard remains unchanged; measured planning is separate");
  assert.equal(codex[0].maxOutputTokens, 384_000);
  assert.equal(codex[0].baseUrl, "http://127.0.0.1:9806/v1");
  assert.equal(prepare.codexBlindModelId("gpt-6.1-sol"), prepare.CODEX_BLIND_MODEL_ID);
  assert.equal(prepare.codexBlindModelId("qualified-other-model"), "blind-relay/qualified-other-model-codex-exec");
  assert.throws(() => prepare.codexBlindModelId("../incorrect"), { code: "INVALID_OPTION" });
});

for (const options of [
  { "author-channel": "unrecognized" },
  { "codex-profile": "relative.json" },
  { "author-channel": "lightweight-codex-exec-channel-v1" },
  { "author-channel": "lightweight-codex-exec-channel-v1", "codex-profile": "relative.json" },
]) {
  test(`invalid Codex profile refused before export: ${JSON.stringify(options)}`, async t => {
    const root = await tempDirectory(t), target = path.join(root, "output/lightweight-validation/new-instance");
    let exports = 0;
    await assert.rejects(prepare.prepareInstance({ target, commit: "HEAD", "blind-run": path.join(root, "new-blind"), ...options }, {
      repository: root, exportInstance: async () => { exports += 1; return { status: 0 }; },
    }), { code: "INVALID_OPTION" });
    assert.equal(exports, 0);
    assert.equal(await fs.stat(target).then(() => true, () => false), false);
  });
}

test("missing Codex qualification evidence is not replaced by old verification probes", async t => {
  const root = await tempDirectory(t);
  await assert.rejects(prepare.verifyCodexQualification({ target: root }));
  await assert.rejects(prepare.verifyCodexStageSelftest({ target: root, evidence: path.join(root, "absent.json"), stage: "manuscript_draft" }), { code: "INVALID_OPTION" });
});
