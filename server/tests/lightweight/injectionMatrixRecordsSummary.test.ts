// Crash and write-failure injection of the records summary (implementation plan §3 standing rule: every new persistent write
// joins the injection matrix; M11a review finding). A request of the stages that carry the summary is prepared by writing
// calls/<callId>/records-summary.md first (engine.ts recordsFor), then the request, its inputs and its meta. Each of these
// preparation writes of the first such request (Derivation Review) is injected twice, as a failed write and as a crash (that
// write and every later one fail, as if the process had died), with the engine given the service's summary generator (the
// whole-stage matrices, helpers/stageMatrix.ts, open the engine without it). Nothing is sent before the preparation is complete;
// a failed write of the summary is a storage_io pause (never a request sent without the summary); after the retry, or after a
// restart, the stage is delivered with exactly one call that reached the model once, its inventory names the summary as
// provided at level two with the sha256 of the file on disk, the request carries that file whole, and the only pauses are
// storage_io pauses.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import {
  assertInvariants, assertRequestRecords, callIdsOnDisk, copyTask, crashingStore, exists, injector, newTask, normalizeWrite, readBytes, readJson, readJsonLines, readMeta,
  readState, restart, restartedStore,
} from "./helpers/taskFixture.js";

const STAGE: StageId = "derivation_review";
const SUMMARY = "write:calls/<call>/records-summary.md";

/** A task at the start of Derivation Review (every earlier stage delivered; none of them carries the summary). */
async function template(t: TestContext): Promise<{ root: string }> {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider() });
  for (let step = 0; step < stageIndex(STAGE); step++) assert.equal((await engine.advance()).rejection, undefined);
  assert.equal((await readState(root)).position.stageId, STAGE);
  return { root };
}

/** Drives the engine until the stage is delivered, using only the retry exit of a storage_io pause. */
async function driveToDelivery(engine: LightweightEngine, root: string): Promise<void> {
  for (let step = 0; step < 12; step++) {
    if ((await readState(root)).position.delivered.includes(STAGE)) return;
    const view = await engine.getState();
    if (view.machine.kind === "technical_pause") {
      assert.equal(view.machine.cause, "storage_io", `only a storage_io pause: ${view.machine.cause} ${view.machine.detail}`);
      assert.equal((await engine.executeExit("retry")).rejection, undefined);
    } else assert.equal((await engine.advance()).rejection, undefined);
  }
  assert.fail(`${STAGE} was not delivered`);
}

test("records summary injection (M11a review): each preparation write of a summary-carrying request, from records-summary.md to meta.json, failed and crashed; nothing is sent before it, a failed summary write pauses as storage_io, and the delivered request carries the summary on disk", async t => {
  const base = await template(t);
  // The writes of the stage, recorded once with an injector that never fires.
  const dry = await copyTask(t, base);
  const recorder = injector();
  const provider = new ScriptedProvider();
  await (await LightweightEngine.open(dry, { provider, recordsSummary: generateRecordsSummary, store: { beforeWrite: recorder.hook } })).advance();
  assert.deepEqual((await readState(dry)).position.delivered.at(-1), STAGE);
  const labels = recorder.writes.map(normalizeWrite);
  const first = labels.indexOf(SUMMARY);
  assert.ok(first >= 0, `the summary is written while the request is prepared: ${labels.join(", ")}`);
  const last = labels.indexOf("write:calls/<call>/meta.json", first);
  assert.ok(last > first, "the call's meta follows the summary");
  const preparation = labels.slice(first, last + 1);
  for (const point of ["write:calls/<call>/request.md", "write:calls/<call>/inputs.json"]) assert.ok(preparation.includes(point), `${point} is written after the summary: ${preparation.join(", ")}`);
  t.diagnostic(`preparation writes, each failed and crashed: ${preparation.join(", ")}`);

  const failures: string[] = [];
  for (const mode of ["fail", "crash"] as const) {
    for (let index = first; index <= last; index++) {
      try { await runCell(t, base, index, mode, labels[index]); }
      catch (error) { failures.push(`${mode} at ${labels[index]} (#${index + 1}): ${error instanceof Error ? error.message : String(error)}`); }
    }
  }
  assert.deepEqual(failures, []);
});

async function runCell(t: TestContext, base: { root: string }, index: number, mode: "fail" | "crash", label: string): Promise<void> {
  const root = await copyTask(t, base);
  const provider = new ScriptedProvider();
  const inject = injector({ index, mode });
  const crashing = new LightweightEngine(root, { provider, recordsSummary: generateRecordsSummary, store: crashingStore(inject) });
  const first = await crashing.advance().catch(() => null);
  assert.equal(normalizeWrite(inject.writes[index] ?? "(no such write)"), label, "the injected write is the one the cell names");
  assert.equal(provider.count, 0, "nothing is sent before the request is prepared");
  if (mode === "fail") {
    assert.ok(first && first.view.machine.kind === "technical_pause" && first.view.machine.cause === "storage_io",
      `a failed preparation write is a storage_io pause: ${JSON.stringify(first?.view.machine)}`);
    if (label === SUMMARY) assert.match((first!.view.machine as { detail: string }).detail, /records-summary\.md/, "the pause names the summary");
  }
  const engine = mode === "fail" ? crashing : await restart(root, { provider, recordsSummary: generateRecordsSummary, store: restartedStore() });
  await driveToDelivery(engine, root);
  await assertInvariants(root);

  assert.equal(provider.count, 1, "the stage call reached the model exactly once");
  const [request] = provider.requests;
  assert.equal(request.stageId, STAGE);
  const calls: string[] = [];
  for (const callId of await callIdsOnDisk(root)) {
    assert.ok(await exists(root, callPaths(callId).meta), `call directory ${callId} has its meta (no call directory is left holding only a summary)`);
    if ((await readMeta(root, callId)).stageId === STAGE) calls.push(callId);
  }
  assert.deepEqual(calls, [request.callId], "exactly one call of the stage: the prepared call is reused, never duplicated");
  const summaryPath = `${callPaths(request.callId).dir}/records-summary.md`;
  const bytes = await readBytes(root, summaryPath);
  const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
  assert.deepEqual(inventory.entries.filter(entry => entry.role === "records_summary").map(entry => [entry.path, entry.delivery, entry.level, entry.sha256]),
    [[summaryPath, "provided", 2, createHash("sha256").update(bytes).digest("hex")]], "the request's inventory names the summary on disk, provided");
  assert.ok(request.requestText.includes(bytes.toString("utf8").trim()), "the request carries the summary on disk whole");
  assert.match(bytes.toString("utf8"), new RegExp(`^# Records summary of this task\\n\\nGenerated locally by the application for call ${request.callId}`));
  await assertRequestRecords(root, provider.requests);
  const pauses = (await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").map(event => (event as { cause?: string }).cause);
  assert.ok(pauses.every(cause => cause === "storage_io"), `only storage_io pauses: ${pauses.join(", ")}`);
  if (mode === "fail") assert.ok(pauses.length >= 1, "the failed write paused the run");
}
