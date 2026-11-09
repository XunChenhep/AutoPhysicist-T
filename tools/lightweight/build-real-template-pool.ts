// Preparation is a node:test case so the original helper after-hooks run only after publication.
// Calls the unmodified real builders; a ScriptedProvider and RecordingCompiler are fixtures, not science.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { callPaths, validateCallMeta } from "../../server/src/lightweight/calls.js";
import type { DeliveryRecord } from "../../server/src/lightweight/commit.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../server/src/lightweight/stages.js";
import { atManuscriptReview, afterManuscriptReview, manuscriptAnswer } from "../../server/tests/lightweight/helpers/manuscriptMatrix.js";
import { afterFinalReport } from "../../server/tests/lightweight/helpers/manuscriptPdf.js";
import { serviceBase, indexOf } from "../../server/tests/lightweight/helpers/localConclusion.js";
import { assertInvariants, readState } from "../../server/tests/lightweight/helpers/taskFixture.js";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const runtime = await import(new URL("./quick-layer-real-templates.mjs", import.meta.url).href);
const [pool, token, expectedSourceSha256] = process.argv.slice(2);
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

async function actualBuildProof(root: string, count: number, service: boolean) {
  const state = await readState(root);
  assert.deepEqual(state.position.delivered, LIGHTWEIGHT_STAGES.slice(0, count).map(stage => stage.id));
  if (count === 25) assert.equal(state.machine.kind, "flow_complete");
  const calls = [];
  for (const [index, stage] of LIGHTWEIGHT_STAGES.slice(0, count).entries()) {
    // Each stage record is read freshly once; its original assertions and proof
    // digest consume the SAME raw bytes, without cross-stage/file proof caching.
    const deliveryBytes = await fs.readFile(path.join(root, `${stageDirectory(stage.id)}/delivery.json`));
    const delivery = JSON.parse(deliveryBytes.toString("utf8")) as DeliveryRecord;
    assert.equal(delivery.stageId, stage.id);
    assert.equal(delivery.stageNumber, index + 1);
    assert.equal(delivery.callIds.length, 1);
    const callId = delivery.callIds[0];
    const paths = callPaths(callId);
    const metaBytes = await fs.readFile(path.join(root, paths.meta));
    const meta: unknown = JSON.parse(metaBytes.toString("utf8"));
    validateCallMeta(meta, callId);
    assert.equal(meta.status, "received");
    assert.equal(meta.channel, "api");
    assert.deepEqual(meta.history.map(line => line.status), ["prepared", "sent", "received"]);
    assert.equal(meta.stageId, stage.id);
    const requestBytes = await fs.readFile(path.join(root, paths.request));
    assert.ok(requestBytes.toString("utf8").length > 0);
    const inputsBytes = await fs.readFile(path.join(root, paths.inputs));
    const inputs = JSON.parse(inputsBytes.toString("utf8")) as { callId: string; stageId: string };
    assert.equal(inputs.callId, callId);
    assert.equal(inputs.stageId, stage.id);
    const answerBytes = await fs.readFile(path.join(root, paths.answer));
    assert.equal(answerBytes.toString("utf8"), manuscriptAnswer({ stageId: stage.id, callId }).text);
    assert.deepEqual(delivery.rawAnswerPaths, [paths.answer]);
    for (const [relative, hash] of Object.entries(delivery.fileSha256)) assert.equal(sha256(await fs.readFile(path.join(root, ...relative.split("/")))), hash);
    calls.push({ stageId: stage.id, stageNumber: index + 1, callId, deliverySha256: sha256(deliveryBytes),
      metaSha256: sha256(metaBytes), requestSha256: sha256(requestBytes), inputsSha256: sha256(inputsBytes), answerSha256: sha256(answerBytes) });
  }
  if (service) assert.equal((await indexOf(root)).length, 1);
  return { engineBuilt: true, provider: "ScriptedProvider/manuscriptAnswer (offline synthetic engineering fixture)",
    compiler: service ? "RecordingCompiler (synthetic PDF fixture, not TeX)" : null, taskId: path.basename(root), stageCount: count,
    stateSha256: sha256(await fs.readFile(path.join(root, "run/state.json"))), calls, localVersions: service ? 1 : 0 };
}

test("prepare four real engine-built profiles with all actual 25-stage calls and byte proofs (offline engineering only)", async () => {
  // Prevent recursion or inheritance of a parent quick run's pool in direct/focused checks.
  assert.equal(process.env.AP_LW_REAL_TEMPLATE_POOL, undefined);
  assert.equal(process.env.AP_LW_REAL_TEMPLATE_TOKEN, undefined);
  assert.equal(process.env.AP_LW_REAL_TEMPLATE_MANIFEST_SHA256, undefined);
  assert.equal(await runtime.realTemplateSourceSha256(repository), expectedSourceSha256);
  const profiles = [];
  for (const [name, build, count] of [["at-manuscript-review", atManuscriptReview, 22], ["after-manuscript-review", afterManuscriptReview, 23],
    ["after-final-report", afterFinalReport, 25]] as const) {
    const root = await build();
    if (count === 25) await assertInvariants(root);
    profiles.push(await runtime.publishRealTemplateProfile(pool, name, root, await actualBuildProof(root, count, false)));
  }
  const service = await serviceBase();
  const serviceRoot = path.join(service.appData, "lightweight", "tasks", service.taskId);
  await assertInvariants(serviceRoot);
  profiles.push(await runtime.publishRealTemplateProfile(pool, "service-base", service.appData, await actualBuildProof(serviceRoot, 25, true)));
  const sourceSha256 = await runtime.realTemplateSourceSha256(repository);
  assert.equal(sourceSha256, expectedSourceSha256, "source did not change during real construction");
  const manifestSha256 = await runtime.sealRealTemplatePool(pool, token, sourceSha256, profiles);
  console.log(`real template preparation: ${JSON.stringify({ schema: "lightweight-real-template-preparation-v1", sourceSha256, manifestSha256,
    profiles: profiles.map(profile => ({ name: profile.name, stageCount: profile.proof.stageCount, calls: profile.proof.calls.length, treeSha256: profile.treeSha256 })) })}`);
});
