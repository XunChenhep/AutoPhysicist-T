import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { LIGHTWEIGHT_FLOW, LIGHTWEIGHT_FLOW_CONTENT_SHA256 } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { checkTaskIdentity, currentBuildIdentity, type BuildIdentity, type TaskIdentity } from "../../src/lightweight/identity.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { technicalPause } from "../../src/lightweight/state.js";
import { BACKEND_RELEASE_CONTRACT } from "../../src/services/releaseContract.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import {
  assertRequestRecords, exists, isPause, newTask, readBytes, readDelivery, readJson, readJsonLines, readMeta, readState, readText, restart, snapshotChanges, snapshotTask,
} from "./helpers/taskFixture.js";

const [FIRST, SECOND, THIRD] = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const buildA: BuildIdentity = { ...currentBuildIdentity(), definitionVersion: "0.0.1", definitionContentSha256: "a".repeat(64), releaseFingerprint: "1".repeat(64) };
const buildB: BuildIdentity = { ...currentBuildIdentity(), definitionVersion: "0.0.2", definitionContentSha256: "b".repeat(64), releaseFingerprint: "2".repeat(64) };

test("task.json records the immutable flow identity and is never rewritten", async t => {
  const { root } = await newTask(t, { build: buildA });
  const identity = await readJson<TaskIdentity>(root, "task.json");
  assert.equal(identity.flowId, "autophysicist-lightweight");
  assert.equal(identity.taskId, path.basename(root));
  assert.match(identity.taskId, /^lw-[0-9a-f-]{36}$/);
  assert.equal(identity.createdDefinitionVersion, "0.0.1");
  assert.equal(identity.createdReleaseFingerprint, "1".repeat(64));
  const before = await readBytes(root, "task.json");
  const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(), build: buildB });
  for (let index = 0; index < 3; index++) assert.equal((await engine.advance()).rejection, undefined);
  assert.deepEqual(await readBytes(root, "task.json"), before);
  await assert.rejects(LightweightEngine.createTask(path.dirname(root), { taskId: path.basename(root) }), /refusing to overwrite/);
  assert.deepEqual(await readBytes(root, "task.json"), before);
});

test("identity compares flowId only: a different flowId is identity_mismatch; the task state is not rewritten and nothing is sent", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const stateBefore = await readBytes(root, "run/state.json");
  const other = await LightweightEngine.open(root, { provider, build: { ...currentBuildIdentity(), flowId: "autophysicist-other-flow" } });
  const result = await other.advance();
  assert.ok(isPause(result.view, "identity_mismatch"));
  assert.equal(result.rejection, undefined);
  assert.equal(provider.count, 0);
  assert.deepEqual(await readBytes(root, "run/state.json"), stateBefore);
  assert.ok(isPause(await other.getState(), "identity_mismatch"));
  const events = await readJsonLines<RunEvent & { at: string }>(root, "run/events.jsonl");
  assert.ok(events.some(event => event.kind === "technical_pause" && event.cause === "identity_mismatch" && event.class === "technical_condition"));
  // A flowId mismatch offers only the restart exit: refreshing the page cannot change the flow of a task.
  assert.deepEqual(result.view.machine.kind === "technical_pause" && result.view.machine.exits, ["restart_with_matching_build_and_retry"]);
  const again = await other.executeExit("restart_with_matching_build_and_retry");
  assert.equal(again.rejection, undefined);
  assert.ok(isPause(again.view, "identity_mismatch"), "executable on the mismatched engine; it pauses again because the build still differs");
  const refresh = await other.executeExit("refresh_frontend");
  assert.equal(refresh.rejection?.checkId, "exit-not-offered");
  assert.deepEqual(await readBytes(root, "run/state.json"), stateBefore);
  // The pause is derived from task.json and never written into the task, so after a restart with a
  // matching build the retry is an ordinary Continue.
  const matching = await restart(root, { provider });
  assert.equal((await matching.getState()).machine.kind, "waiting_user");
  const continued = await matching.advance();
  assert.equal(continued.rejection, undefined);
  assert.deepEqual(continued.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 1);
});

test("a foreign flowId in task.json pauses this engine as identity_mismatch", async t => {
  const { root } = await newTask(t);
  const identity = await readJson<TaskIdentity>(root, "task.json");
  await fs.writeFile(path.join(root, "task.json"), JSON.stringify({ ...identity, flowId: "autophysicist-v4-forward" }));
  const provider = new ScriptedProvider();
  const engine = await restart(root, { provider });
  assert.ok(isPause((await engine.advance()).view, "identity_mismatch"));
  assert.equal(provider.count, 0);
  assert.deepEqual(checkTaskIdentity({ ...identity, taskId: "anything", createdDefinitionVersion: "9.9.9", createdReleaseFingerprint: "f".repeat(64) }, identity.flowId),
    { kind: "match", recordedTaskId: "anything" }, "version, fingerprint and taskId never take part in the comparison");
});

/** Only run/events.jsonl may change, and only by appended identity_mismatch pauses or exit-not-offered rejections. */
async function assertOnlyIdentityEventsAppended(root: string, before: Record<string, string>, label: string): Promise<void> {
  const after = await snapshotTask(root);
  assert.deepEqual(snapshotChanges(before, after).filter(file => file !== "run/events.jsonl"), [], `${label}: no file other than run/events.jsonl changes`);
  const previous = before["run/events.jsonl"] ? Buffer.from(before["run/events.jsonl"], "base64").toString("utf8") : "";
  const current = await readText(root, "run/events.jsonl");
  assert.ok(current.startsWith(previous), `${label}: run/events.jsonl is only appended to`);
  for (const line of current.slice(previous.length).split("\n").filter(Boolean)) {
    const event = JSON.parse(line) as RunEvent;
    assert.ok((event.kind === "technical_pause" && event.cause === "identity_mismatch") || (event.kind === "rejection" && event.checkId === "exit-not-offered"),
      `${label}: unexpected event ${line}`);
  }
}

test("restart recovery of a task whose flowId differs changes no file in it except one appended pause event (no Auto change, no call re-marking, no lock)", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setAuto(true);
  const identity = await readJson<TaskIdentity>(root, "task.json");
  await fs.writeFile(path.join(root, "task.json"), JSON.stringify({ ...identity, flowId: "autophysicist-lightweight-next" }));
  const before = await snapshotTask(root);
  const reopened = await restart(root, { provider });
  await assertOnlyIdentityEventsAppended(root, before, "restart");
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 1);
  assert.equal(await exists(root, "run/activity.jsonl"), false, "no activity record is written into a task of another flow");
  assert.ok(isPause(await reopened.getState(), "identity_mismatch"));
});

test("every entry point of a foreign-flow engine leaves the task untouched: no state, control, call, activity or lock file changes", async t => {
  const { root } = await newTask(t);
  const owner = await LightweightEngine.open(root); // manual channel: the task waits for an answer
  const waiting = await owner.advance();
  assert.deepEqual(waiting.view.machine, { kind: "executing", activity: "awaiting_manual" });
  const callId = waiting.view.openCall!.callId;
  const provider = new ScriptedProvider();
  const foreign = await restart(root, { provider, build: { ...currentBuildIdentity(), flowId: "autophysicist-other-flow" } });
  const operations: [string, () => Promise<{ machine: unknown; rejection?: { checkId: string } }>][] = [
    ["advance", async () => { const result = await foreign.advance(); return { machine: result.view.machine, rejection: result.rejection }; }],
    ["importManualAnswer", async () => { const result = await foreign.importManualAnswer({ callId, text: "FOREIGN-FLOW ANSWER" }); return { machine: result.view.machine, rejection: result.rejection }; }],
    ["exit import_manual_answer", async () => { const result = await foreign.executeExit("import_manual_answer", { callId, text: "FOREIGN-FLOW ANSWER" }); return { machine: result.view.machine, rejection: result.rejection }; }],
    ["exit restart_with_matching_build_and_retry", async () => { const result = await foreign.executeExit("restart_with_matching_build_and_retry"); return { machine: result.view.machine, rejection: result.rejection }; }],
    ["pause", async () => ({ machine: (await foreign.pause()).machine })],
    ["stop", async () => ({ machine: (await foreign.stop()).machine })],
    ["resume", async () => { const result = await foreign.resume(); return { machine: result.view.machine, rejection: result.rejection }; }],
    ["setAuto", async () => { const result = await foreign.setAuto(true); return { machine: result.view.machine, rejection: result.rejection }; }],
    ["setRequestLimit", async () => { const result = await foreign.setRequestLimit(3); return { machine: result.view.machine, rejection: result.rejection }; }],
    ["getState", async () => ({ machine: (await foreign.getState()).machine })],
  ];
  for (const [label, operation] of operations) {
    const before = await snapshotTask(root);
    const outcome = await operation();
    await assertOnlyIdentityEventsAppended(root, before, label);
    assert.equal((outcome.machine as { cause?: string }).cause, "identity_mismatch", `${label} shows the identity pause`);
    if (label === "exit import_manual_answer") assert.equal(outcome.rejection?.checkId, "exit-not-offered");
    else assert.equal(outcome.rejection, undefined, label);
  }
  assert.equal(await exists(root, callPaths(callId).answer), false);
  assert.equal(await exists(root, "run/activity.jsonl"), false);
  assert.equal(provider.count, 0);
  // The owner flow still waits for its own answer and delivers it, not anything the foreign engine was given.
  const owned = await restart(root);
  assert.deepEqual((await owned.getState()).machine, { kind: "executing", activity: "awaiting_manual" });
  const control = await readJson<{ request: string; auto: boolean; requestLimit: number | null }>(root, "control.json");
  assert.deepEqual([control.request, control.auto, control.requestLimit], ["none", false, null]);
  const delivered = await owned.importManualAnswer({ callId, text: "Owner answer.\n" });
  assert.equal(delivered.rejection, undefined);
  assert.equal(await readText(root, (await readDelivery(root, FIRST)).bodyPath), "Owner answer.\n");
});

test("identity_mismatch offers refresh_frontend only for a frontend incompatibility, never for a flowId mismatch", () => {
  assert.deepEqual(technicalPause("identity_mismatch", "flow", ["task.json"], { identityScope: "flow" }).exits, ["restart_with_matching_build_and_retry"]);
  assert.deepEqual(technicalPause("identity_mismatch", "flow", ["task.json"]).exits, ["restart_with_matching_build_and_retry"]);
  assert.deepEqual(technicalPause("identity_mismatch", "frontend", [], { identityScope: "frontend" }).exits, ["restart_with_matching_build_and_retry", "refresh_frontend"]);
});

test("a definition bump 0.0.1 -> 0.0.2 with a new release fingerprint keeps an existing task advancing; each record keeps its actual version", async t => {
  const { root } = await newTask(t, { build: buildA });
  const provider = new ScriptedProvider();
  const first = await LightweightEngine.open(root, { provider, build: buildA });
  assert.equal((await first.advance()).rejection, undefined);
  assert.equal(provider.count, 1);

  const second = await restart(root, { provider, build: buildB });
  const result = await second.advance();
  assert.equal(result.rejection, undefined);
  assert.equal(result.view.machine.kind, "waiting_user");
  assert.deepEqual(result.view.position?.delivered, [FIRST, SECOND]);
  assert.equal(provider.count, 2);

  const [call1, call2] = [(await readDelivery(root, FIRST)).callIds[0], (await readDelivery(root, SECOND)).callIds[0]];
  const meta1 = await readMeta(root, call1), meta2 = await readMeta(root, call2);
  assert.deepEqual([meta1.definitionVersion, meta1.definitionContentSha256, meta1.releaseFingerprint], ["0.0.1", "a".repeat(64), "1".repeat(64)]);
  assert.deepEqual([meta2.definitionVersion, meta2.definitionContentSha256, meta2.releaseFingerprint], ["0.0.2", "b".repeat(64), "2".repeat(64)]);
  const delivery1 = await readDelivery(root, FIRST), delivery2 = await readDelivery(root, SECOND);
  assert.deepEqual([delivery1.definitionVersion, delivery1.definitionContentSha256, delivery1.releaseFingerprint], ["0.0.1", "a".repeat(64), "1".repeat(64)]);
  assert.deepEqual([delivery2.definitionVersion, delivery2.definitionContentSha256, delivery2.releaseFingerprint], ["0.0.2", "b".repeat(64), "2".repeat(64)]);
  assert.equal((await readJson<TaskIdentity>(root, "task.json")).createdDefinitionVersion, "0.0.1");
});

test("a call prepared by one build and sent by a newer build records both", async t => {
  const { root } = await newTask(t, { build: buildA });
  const provider = new ScriptedProvider();
  const first = await LightweightEngine.open(root, { provider, build: buildA, store: { beforeWrite: async relative => {
    if (relative.endsWith("meta.json") && !(await fs.readFile(path.join(root, relative), "utf8").catch(() => ""))) await first.pause();
  } } });
  const paused = await first.advance();
  assert.equal(paused.view.machine.kind, "waiting_user");
  assert.equal(provider.count, 0);
  const callId = paused.view.openCall!.callId;
  assert.equal((await readMeta(root, callId)).status, "prepared");

  const requestBefore = await readBytes(root, callPaths(callId).request);
  const second = await restart(root, { provider, build: buildB });
  assert.equal((await second.resume()).rejection, undefined);
  const meta = await readMeta(root, callId);
  assert.equal(meta.definitionVersion, "0.0.1", "the request text was composed by the preparing build");
  assert.equal(meta.sentWith?.definitionVersion, "0.0.2");
  assert.equal(meta.sentWith?.releaseFingerprint, "2".repeat(64));
  assert.equal(provider.count, 1);
  assert.deepEqual(provider.callIds, [callId]);
  assert.deepEqual(await readBytes(root, callPaths(callId).request), requestBefore, "the newer build sends the saved request, not a recomposed one");
  assert.match(provider.requests[0].requestText, /lightweight flow 0\.0\.1:/);
  await assertRequestRecords(root, provider.requests);
});

test("without an injected build, meta and delivery record the compiled flow version, content sha and BACKEND_RELEASE_CONTRACT.fingerprint", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  assert.equal((await engine.advance()).rejection, undefined);
  const expected = [LIGHTWEIGHT_FLOW.version, LIGHTWEIGHT_FLOW_CONTENT_SHA256, BACKEND_RELEASE_CONTRACT.fingerprint];
  const delivery = await readDelivery(root, FIRST);
  const meta = await readMeta(root, delivery.callIds[0]);
  assert.deepEqual([meta.definitionVersion, meta.definitionContentSha256, meta.releaseFingerprint], expected);
  assert.deepEqual([meta.sentWith?.definitionVersion, meta.sentWith?.definitionContentSha256, meta.sentWith?.releaseFingerprint], expected);
  assert.deepEqual([delivery.definitionVersion, delivery.definitionContentSha256, delivery.releaseFingerprint], expected);
  const task = await readJson<TaskIdentity>(root, "task.json");
  assert.deepEqual([task.createdDefinitionVersion, task.createdReleaseFingerprint], [LIGHTWEIGHT_FLOW.version, BACKEND_RELEASE_CONTRACT.fingerprint]);
});

for (const direction of ["api-to-manual", "manual-to-api"] as const) {
  test(`a prepared call is sent through the channel of the engine that sends it (${direction}); it is never marked sent without a hand-over`, async t => {
    const { root } = await newTask(t);
    const provider = new ScriptedProvider();
    const holder: { engine?: LightweightEngine } = {};
    const pauseAtPrepared = { beforeWrite: async (relative: string) => {
      if (relative.endsWith("meta.json") && !(await fs.readFile(path.join(root, relative), "utf8").catch(() => ""))) await holder.engine!.pause();
    } };
    holder.engine = await LightweightEngine.open(root, { ...(direction === "api-to-manual" ? { provider } : {}), store: pauseAtPrepared });
    const paused = await holder.engine.advance();
    const callId = paused.view.openCall!.callId;
    assert.equal((await readMeta(root, callId)).status, "prepared");
    assert.equal((await readMeta(root, callId)).channel, direction === "api-to-manual" ? "api" : "manual");
    const second = await restart(root, direction === "api-to-manual" ? {} : { provider });
    const resumed = await second.resume();
    assert.equal(resumed.rejection, undefined);
    const meta = await readMeta(root, callId);
    assert.equal(meta.channelChange?.from, direction === "api-to-manual" ? "api" : "manual");
    assert.equal(meta.channelChange?.to, direction === "api-to-manual" ? "manual" : "api");
    if (direction === "api-to-manual") {
      assert.deepEqual(resumed.view.machine, { kind: "executing", activity: "awaiting_manual" });
      assert.equal(meta.status, "sent");
      assert.equal(meta.author, null);
      assert.ok(!(await readJsonLines<RunEvent>(root, "run/events.jsonl")).some(event => event.kind === "technical_pause"), "no unknown outcome for a call that was never sent");
      assert.equal((await second.importManualAnswer({ callId, text: "Manual answer after the key was removed.\n" })).rejection, undefined);
    } else {
      assert.deepEqual(meta.author, { kind: "api", declared: false });
      assert.deepEqual(provider.callIds, [callId]);
    }
    assert.deepEqual((await readState(root)).position.delivered, [FIRST]);
    assert.equal(provider.count, direction === "api-to-manual" ? 0 : 1);
  });
}

test("taskId different from the directory is a local defect: recorded, noted in the next delivery, no pause", async t => {
  const { root } = await newTask(t);
  const identity = await readJson<TaskIdentity>(root, "task.json");
  await fs.writeFile(path.join(root, "task.json"), JSON.stringify({ ...identity, taskId: "lw-00000000-0000-4000-8000-000000000000" }));
  const provider = new ScriptedProvider();
  const engine = await restart(root, { provider });
  const result = await engine.advance();
  assert.equal(result.rejection, undefined);
  assert.equal(result.view.machine.kind, "waiting_user");
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  const defects = events.filter(event => event.kind === "local_defect");
  assert.equal(defects.length, 1);
  assert.equal(defects[0].class, "local_defect");
  assert.equal((defects[0] as { checkId: string }).checkId, "task-id-directory-mismatch");
  assert.ok(!events.some(event => event.kind === "technical_pause"));
  const notes = (await readDelivery(root, FIRST)).localNotes;
  assert.ok(notes.some(note => note.checkId === "task-id-directory-mismatch" && note.text.includes("lw-00000000-0000-4000-8000-000000000000")));
  assert.equal((await engine.advance()).view.position?.delivered.length, 2);
  assert.ok(!(await readDelivery(root, SECOND)).localNotes.some(note => note.checkId === "task-id-directory-mismatch"), "the note goes to the next delivery once");
  assert.equal(provider.count, 2);
  void THIRD;
});

test("an unreadable task.json is storage_io; continue_with_limitation proceeds with a recorded limitation", async t => {
  const { root } = await newTask(t);
  await fs.writeFile(path.join(root, "task.json"), "{ not json");
  const provider = new ScriptedProvider();
  const engine = await restart(root, { provider });
  const paused = await engine.advance();
  assert.ok(isPause(paused.view, "storage_io"));
  assert.match((paused.view.machine as { detail: string }).detail, /task\.json/);
  assert.equal(provider.count, 0);
  const retried = await engine.executeExit("retry");
  assert.ok(isPause(retried.view, "storage_io"), "retry is executable; the file is still unreadable");
  const continued = await engine.executeExit("continue_with_limitation");
  assert.equal(continued.rejection, undefined);
  assert.deepEqual(continued.view.position?.delivered, [FIRST]);
  assert.equal((await readState(root)).identityUnverifiedAccepted, true);
  assert.ok((await readDelivery(root, FIRST)).localNotes.some(note => note.kind === "limitation" && note.text.includes("task.json")));
  assert.equal(await fs.readFile(path.join(root, "task.json"), "utf8"), "{ not json", "task.json is never rewritten");
  assert.ok(await fs.stat(path.join(root, callPaths((await readDelivery(root, FIRST)).callIds[0]).request)));
});
