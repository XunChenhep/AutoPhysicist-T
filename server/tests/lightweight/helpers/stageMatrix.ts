// The whole-stage crash and write-failure injection matrix (implementation plan M2 acceptance; standing
// rule for later milestones: every new persistent write joins the matrix). Every write of a stage is
// injected twice: once as a failed write, once as a crash of the process; the engine instance is then
// discarded and the task is reopened as after a restart. Each cell checks that the injected write is the
// one its label names. The three stage matrices (API channel first and final stage, manual channel first
// stage) run in three test files, so the quick layer runs them in parallel (M4 review).
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { callPaths } from "../../../src/lightweight/calls.js";
import { LightweightEngine, type EngineOptions } from "../../../src/lightweight/engine.js";
import { LIGHTWEIGHT_STAGES, type StageId } from "../../../src/lightweight/stages.js";
import { ScriptedProvider, syntheticText } from "./scriptedProvider.js";
import {
  assertInvariants, assertRequestRecords, callIdsOnDisk, copyTask, crashingStore, exists, injector, isPause, normalizeWrite, readDelivery, readMeta, readState,
  readText, restart, restartedStore,
} from "./taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const LAST = LIGHTWEIGHT_STAGES[LIGHTWEIGHT_STAGES.length - 1].id;
const MANUAL_TEXT = "Manual author answer for the injection matrix.\n";

type Channel = "api" | "manual";

/** Drives the restarted engine until the stage is delivered, using only exits the pause offers. */
async function driveUntilDelivered(engine: LightweightEngine, root: string, stageId: StageId, expectedText: (callId: string) => string): Promise<void> {
  for (let step = 0; step < 12; step++) {
    const state = await readState(root);
    if (state.position.delivered.includes(stageId)) return;
    const view = await engine.getState();
    if (view.machine.kind === "technical_pause") {
      const { cause } = view.machine;
      if (cause === "call_outcome_unknown") {
        const callId = view.openCall!.callId;
        const result = await engine.executeExit("import_manual_answer", { callId, text: expectedText(callId), declaredAuthorKind: "test-recovery" });
        assert.equal(result.rejection, undefined);
      } else if (cause === "storage_io") {
        assert.equal((await engine.executeExit("retry")).rejection, undefined);
      } else assert.fail(`unexpected technical pause ${cause}: ${view.machine.detail}`);
    } else if (view.machine.kind === "executing" && view.machine.activity === "awaiting_manual") {
      const callId = view.openCall!.callId;
      assert.equal((await engine.importManualAnswer({ callId, text: expectedText(callId), declaredAuthorKind: "manual" })).rejection, undefined);
    } else {
      assert.equal((await engine.advance()).rejection, undefined);
    }
  }
  assert.fail(`stage ${stageId} was not delivered after restart`);
}

async function startStage(engine: LightweightEngine, channel: Channel): Promise<void> {
  const first = await engine.advance();
  if (channel === "manual" && first.view.machine.kind === "executing" && first.view.machine.activity === "awaiting_manual")
    await engine.importManualAnswer({ callId: first.view.openCall!.callId, text: MANUAL_TEXT, declaredAuthorKind: "manual" });
}

const taskAt = copyTask;

async function recordWrites(t: TestContext, channel: Channel, template: { root: string } | null): Promise<string[]> {
  const root = await taskAt(t, template);
  const record = injector();
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { ...(channel === "api" ? { provider } : {}), store: { beforeWrite: record.hook } });
  await startStage(engine, channel);
  return record.writes;
}

async function runCell(t: TestContext, channel: Channel, template: { root: string } | null, stageId: StageId, index: number, mode: "fail" | "crash", label: string): Promise<void> {
  const root = await taskAt(t, template);
  const deliveredBefore = (await readState(root)).position.delivered.length;
  const provider = new ScriptedProvider();
  const inject = injector({ index, mode });
  const options: EngineOptions = { ...(channel === "api" ? { provider } : {}), store: crashingStore(inject) };
  const crashing = new LightweightEngine(root, options);
  await startStage(crashing, channel).catch(() => undefined);
  assert.equal(normalizeWrite(inject.writes[index] ?? "(no such write)"), label, "the injected write is the one the cell names");
  const callsBeforeRestart = provider.count;
  const deliveryBeforeRestart = await exists(root, `${LightweightEngine.stageDirectory(stageId)}/delivery.json`);

  const engine = await restart(root, { ...(channel === "api" ? { provider } : {}), store: restartedStore() });
  await assertInvariants(root);
  const afterRestart = await engine.getState();
  assert.equal(afterRestart.control.auto, false);
  assert.ok(!(afterRestart.machine.kind === "technical_pause" && ["local_exception", "identity_mismatch"].includes(afterRestart.machine.cause)),
    `restart produced ${JSON.stringify(afterRestart.machine)}`);

  const metasAfterRestart = [];
  for (const callId of await callIdsOnDisk(root)) {
    if (!await exists(root, callPaths(callId).meta)) continue;
    const meta = await readMeta(root, callId);
    if (meta.stageId === stageId) metasAfterRestart.push(meta);
  }
  if (channel === "api" && callsBeforeRestart === 0)
    assert.ok(metasAfterRestart.every(meta => meta.status === "prepared"), "a call that never reached the provider is still prepared after restart");
  if (channel === "api" && callsBeforeRestart === 1 && !(await Promise.all(metasAfterRestart.map(meta => exists(root, callPaths(meta.callId).answer)))).some(Boolean))
    assert.ok(isPause(afterRestart, "call_outcome_unknown"), "a sent call without a saved answer is unknown after restart and is not resent");
  if (channel === "manual") assert.ok(!isPause(afterRestart, "call_outcome_unknown"), "waiting for a manual answer never turns into an unknown outcome");

  const expected = (callId: string) => (channel === "api" ? syntheticText(stageId, callId) : MANUAL_TEXT);
  await driveUntilDelivered(engine, root, stageId, expected);
  await assertInvariants(root);

  const state = await readState(root);
  assert.equal(state.position.delivered.length, deliveredBefore + 1);
  assert.equal(state.position.delivered.at(-1), stageId);
  if (stageId === LAST) assert.equal(state.machine.kind, "flow_complete");
  const stageCalls: string[] = [];
  for (const callId of await callIdsOnDisk(root)) if ((await readText(root, callPaths(callId).meta)).includes(`"stageId": "${stageId}"`)) stageCalls.push(callId);
  assert.equal(stageCalls.length, 1, "exactly one call of the stage exists: a prepared call is reused, never duplicated");
  const record = await readDelivery(root, stageId);
  assert.deepEqual(record.callIds, stageCalls);
  assert.equal(await readText(root, record.bodyPath), expected(stageCalls[0]));
  if (channel === "api") {
    assert.equal(provider.count, 1, "the stage call reached the provider exactly once (sent calls are never resent)");
    assert.deepEqual(provider.callIds, stageCalls);
    if (deliveryBeforeRestart) assert.equal(provider.count, callsBeforeRestart, "re-applying a saved delivery does not call the model");
    await assertRequestRecords(root, provider.requests);
  }
}

/** One stage matrix; part splits its cells among test files (write indexes part.index, part.index + part.of, ...) so they run in parallel. */
export async function matrix(t: TestContext, channel: Channel, stage: "first" | "last", part: { index: number; of: number } = { index: 0, of: 1 }): Promise<void> {
  let template: { root: string } | null = null;
  if (stage === "last") {
    const root = await copyTask(t, null);
    const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider() });
    for (let index = 0; index < LIGHTWEIGHT_STAGES.length - 1; index++) assert.equal((await engine.advance()).rejection, undefined);
    assert.equal((await readState(root)).position.stageId, LAST);
    template = { root };
  }
  const stageId = stage === "first" ? FIRST : LAST;
  const writes = await recordWrites(t, channel, template);
  const labels = writes.map(normalizeWrite);
  // The plan's named write points must all be in the recorded sequence.
  for (const point of ["request.md", "meta.json", "answer.txt", "body.md", "research-note.md", "delivery.json", "run/current-research.md", "run/state.json"])
    assert.ok(labels.some(label => label.endsWith(point)), `write point ${point} was not observed`);
  for (const [index, label] of labels.entries()) {
    if (index % part.of !== part.index) continue;
    for (const mode of ["fail", "crash"] as const)
      await t.test(`${channel} ${stage} stage: ${mode} before write #${index + 1} (${label})`, async sub => { await runCell(sub, channel, template, stageId, index, mode, label); });
  }
}
