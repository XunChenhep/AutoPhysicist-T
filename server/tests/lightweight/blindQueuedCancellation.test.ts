// Synthetic filesystem/chain fixtures only: no provider, native author, API,
// service, historical scientific task, request body or answer is used.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const harness = await import(pathToFileURL(path.join(blindRoot, "run.mjs")).href);
const protocol = await import(pathToFileURL(path.join(blindRoot, "safeQueuedCancellation.mjs")).href);
const channel = await import(pathToFileURL(path.join(blindRoot, "codexChannel.mjs")).href);
const packet = await import(pathToFileURL(path.join(blindRoot, "packet.mjs")).href);
const adapter = await import(pathToFileURL(path.join(blindRoot, "codexAuthor.mjs")).href);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- deliberately varied synthetic records
type Json = Record<string, any>;
const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const writeJson = (file: string, value: unknown) => fs.writeFile(file, bytes(value));
const readJson = async (file: string): Promise<Json> => JSON.parse(await fs.readFile(file, "utf8"));
const taskId = "lw-00000000-0000-4000-8000-000000000001", callId = "call-00000000-0000-4000-8000-000000000001";
const stageId = "data_intake_validation", label = "req-0001", relayModel = "blind-relay/synthetic-codex-exec";
const successorCallId = "call-00000000-0000-4000-8000-000000000002";
const instant = () => new Date().toISOString();

async function appendSynthetic(runDir: string, record: Json) {
  const run = await harness.loadRun(runDir), seq = run.chain.length + 1, name = `${String(seq).padStart(6, "0")}.json`;
  const value = { schemaVersion: harness.CHAIN_SCHEMA, seq, at: instant(), previousSha256: run.lastSha256, ...record }, written = bytes(value);
  await fs.writeFile(path.join(runDir, "chain", name), written);
  await writeJson(path.join(runDir, "heads", name), { schemaVersion: "lightweight-blind-chain-head-v1", seq, sha256: hash(written) });
}

async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-queued-cancel-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const runDir = path.join(root, "run"), runtime = path.join(root, "relay"), tasksRoot = path.join(root, "tasks");
  const state = path.join(runDir, "state", label), engineCall = path.join(tasksRoot, taskId, "calls", callId), events = path.join(tasksRoot, taskId, "run", "events.jsonl");
  for (const dir of [state, engineCall, path.dirname(events), ...["chain", "heads", "coordinators"].map(name => path.join(runDir, name)),
    ...["inbox", "done", "outbox"].map(name => path.join(runtime, name))]) await fs.mkdir(dir, { recursive: true });
  const instruction = await channel.loadCodexInstruction(), request = Buffer.from("Synthetic unclaimed queue request only.\n");
  const config = { schemaVersion: harness.RUN_SCHEMA, harnessVersion: "synthetic-harness", createdAt: instant(), authorChannel: channel.CODEX_CHANNEL,
    authorModel: "synthetic-model-1", mode: "offline", relayRuntime: runtime, relayOrigin: null, relayModel, tasksRoot,
    rotation: 5, chainHeads: true, stopGates: harness.STOP_GATES, transcriptRoots: [], deploymentChecksRequired: false,
    instruction: { version: instruction.version, sha256: instruction.sha256, spawnSha256: hash(channel.CODEX_SPAWN) } };
  await writeJson(path.join(runDir, "run.json"), config); await harness.beginEpoch(runDir, { label: "synthetic-original-coordinator" });
  const preparedAt = instant();
  const meta = { schemaVersion: "synthetic-call", callId, stageId, status: "sent", preparedAt, channel: "api", model: { id: relayModel },
    releaseFingerprint: "d".repeat(64), modelRole: "author", requestShape: "full",
    history: [{ status: "prepared", at: preparedAt }, { status: "sent", at: instant() }] };
  await writeJson(path.join(engineCall, "meta.json"), meta); await fs.writeFile(path.join(engineCall, "request.md"), request);
  await writeJson(path.join(engineCall, "inputs.json"), { synthetic: true });
  const manifest = await packet.writePacket({ packetDir: path.join(runDir, "packets", label), requestBytes: request, instruction });
  const relayRecord = { id: "1", receivedAt: instant(), relayModel, requestedModel: relayModel, request: { messages: [{ role: "user", content: request.toString() }] } };
  const relayFile = path.join(runtime, "inbox", "req-1.json"); await writeJson(relayFile, relayRecord);
  const identity = { label, queuedAt: instant(), prompt: { sha256: hash(request), bytes: request.length },
    engine: { taskId, callId, stageId, modelId: relayModel, statusAtIntake: "sent", channel: "api" },
    relay: { id: "1", requestName: "req-1.json", inboxFile: relayFile, inboxSha256: hash(await fs.readFile(relayFile)), receivedAt: relayRecord.receivedAt },
    modelIdentity: { truthful: true }, identityKey: `${taskId}:${callId}:${hash(request)}` };
  await writeJson(path.join(state, "identity.json"), identity); await writeJson(path.join(state, "packet-manifest.json"), manifest); await fs.writeFile(path.join(state, "request.txt"), request);
  const evidence = Object.fromEntries(await Promise.all(["identity.json", "packet-manifest.json", "request.txt"].map(async name => [`state/${label}/${name}`, hash(await fs.readFile(path.join(state, name)))])));
  await appendSynthetic(runDir, { kind: "transition", req: label, from: null, to: "queued", epoch: 1, evidence });
  return { root, runDir, runtime, tasksRoot, state, engineCall, events, meta, identity, config };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

async function control(f: Fixture, action: "pause" | "stop" | "resume" | "exit", change?: (control: Json) => void, changeEvent?: (event: Json) => void) {
  return harness.recordOperatorControl(f.runDir, { kind: action, note: `Synthetic original ${action} operator input`, perform: async (_run: Json, { intend }: Json) => {
    const before = (await fs.readFile(f.events, "utf8").catch(() => "")).split("\n").filter(Boolean).length;
    const requestedAt = instant(), described = { action, task: taskId, req: label, method: "POST", path: `/api/v4/lightweight/tasks/${taskId}/${action}`,
      requestedAt, engineEventLinesBefore: before, ...(action === "exit" ? { body: { exitId: "retry_after_check" } } : {}) };
    await intend(described);
    if (action === "stop") {
      const meta = await readJson(path.join(f.engineCall, "meta.json")), at = instant();
      await writeJson(path.join(f.engineCall, "meta.json"), { ...meta, status: "sent_after_stop", history: [...meta.history, { status: "sent_after_stop", at }], endedAt: at,
        outcomeDetail: "Synthetic Stop; provider cancellation not confirmed." });
    }
    const event = { at: instant(), kind: action === "exit" ? "exit" : "user_control", class: "user_action", stageId,
      ...(action === "exit" ? { exitId: "retry_after_check" } : { control: action }) };
    changeEvent?.(event); const line = JSON.stringify(event);
    await fs.appendFile(f.events, line + "\n");
    if (action === "exit") {
      const meta = await readJson(path.join(f.engineCall, "meta.json"));
      await writeJson(path.join(f.engineCall, "meta.json"), { ...meta, resolution: { exit: "retry_after_check", at: instant() } });
      const successorDir = path.join(f.tasksRoot, taskId, "calls", successorCallId), preparedAt = instant();
      await fs.mkdir(successorDir);
      await writeJson(path.join(successorDir, "meta.json"), { ...f.meta, callId: successorCallId, status: "prepared", preparedAt,
        history: [{ status: "prepared", at: preparedAt }] });
    }
    const answer = bytes({ engine: { openCall: { callId: action === "exit" ? successorCallId : callId, stageId }, machine: { kind: "waiting_user", reason: `user_${action}` } }, runConfig: { auto: action !== "stop" } });
    const result = { ...described, respondedAt: instant(), status: 200, accepted: true,
      answer: { bytes: answer.length, sha256: hash(answer), openCall: { callId: action === "exit" ? successorCallId : callId, stageId }, auto: action !== "stop" },
      operatorEvents: [{ ref: `${taskId}#${before + 1}`, task: taskId, line: before + 1, kind: event.kind, at: event.at, stageId,
        ...(action === "exit" ? { exitId: "retry_after_check" } : { control: action }), lineSha256: hash(line) }] };
    change?.(result); return { control: result };
  } });
}
const replay = async (f: Fixture) => protocol.queuedCancellationEvidence(await harness.loadRun(f.runDir), label);

test("Queued Codex user cancellation: original Pause/Stop evidence produces an interrupted checkpoint, never passed unattended", async t => {
  const f = await fixture(t); await control(f, "pause"); await control(f, "stop");
  const originalMeta = await fs.readFile(path.join(f.engineCall, "meta.json")), before = await harness.loadRun(f.runDir), qualified = await replay(f);
  assert.equal(qualified.eligible, true, JSON.stringify(qualified)); assert.equal(qualified.proof.operator.pauses.length, 1);
  assert.equal(qualified.proof.engineCall.status, "sent_after_stop"); assert.equal(qualified.proof.engineCall.providerOutcomeUnknown, true);
  assert.equal(qualified.proof.engineCall.resolution, null); assert.equal(qualified.resumedContinuation.resumed, false);
  await assert.rejects(harness.claim(f.runDir, { epoch: 1, req: label }), { code: "QUEUED_USER_CANCELLED" });
  const next = await harness.next(f.runDir);
  assert.equal(next.actions.some((item: Json) => item.action === "claim"), false); assert.ok(next.actions.some((item: Json) => item.action === "close" && item.interrupted));
  const closed = await harness.closeRequest(f.runDir, { epoch: 1, req: label, reason: "User interruption before any author" });
  assert.equal(closed.interrupted, true); assert.equal(closed.acceptanceLost.lost, false);
  assert.ok(originalMeta.equals(await fs.readFile(path.join(f.state, protocol.QUEUED_CANCELLATION_META_COPY))));
  assert.ok(originalMeta.equals(await fs.readFile(path.join(f.engineCall, "meta.json"))));
  const after = await harness.loadRun(f.runDir);
  assert.deepEqual(after.chain.slice(0, before.chain.length).map((item: Json) => item.sha256), before.chain.map((item: Json) => item.sha256));
  const final = await harness.auditFinal(f.runDir, { write: false });
  assert.equal(final.passed, false); assert.equal(final.passedExceptClosed, false); assert.equal(final.conditions.noClosed, false);
  assert.equal(final.interrupted, true); assert.equal(final.interruptedContinuationEligibility.eligible, true, JSON.stringify(final));
  assert.equal(final.interruptedContinuationEligibility.passedUnattended, false); assert.equal(final.interruptedContinuationEligibility.requestAccounting.intakenRequests, 1);
  assert.equal(final.interruptedContinuationEligibility.requestAccounting.resetsRequestEpochOrDeadlineLimits, false);
  assert.equal((await harness.status(f.runDir)).stopGates.acceptanceLost.stopped, false);
  await control(f, "resume"); await control(f, "exit");
  const resumed = await replay(f); assert.equal(resumed.eligible, true, JSON.stringify(resumed));
  assert.equal(resumed.resumedContinuation.resumed, true); assert.equal(resumed.resumedContinuation.resolution.exit, "retry_after_check");
  assert.equal(resumed.proof.engineCall.metaSha256, hash(originalMeta)); assert.equal(resumed.currentEngineCall.providerOutcomeUnknown, true);
  assert.equal((await harness.auditFinal(f.runDir, { write: false })).passed, false);
});

test("Queued cancellation rejects missing/refused/unknown/altered original Stop controls", async t => {
  for (const variant of ["pauseOnly", "refused", "unknown", "wrongCall", "missingResponseHash", "fakeEventHash", "noIntent", "wrongTask", "autoOn", "invalidEventTime", "invalidLineBefore"] as const)
    await t.test(variant, async t => {
      const f = await fixture(t);
      if (variant === "pauseOnly") await control(f, "pause");
      else await control(f, "stop", value => {
        if (variant === "refused") { value.status = 409; value.accepted = false; }
        if (variant === "unknown") { value.status = null; value.accepted = null; value.interrupted = true; }
        if (variant === "wrongCall") value.answer.openCall.callId = "call-00000000-0000-4000-8000-000000000002";
        if (variant === "missingResponseHash") delete value.answer.sha256;
        if (variant === "fakeEventHash") value.operatorEvents[0].lineSha256 = "0".repeat(64);
        if (variant === "noIntent") value.requestedAt = new Date(0).toISOString();
        if (variant === "wrongTask") value.task = "lw-00000000-0000-4000-8000-000000000002";
        if (variant === "autoOn") value.answer.auto = true;
        if (variant === "invalidLineBefore") value.engineEventLinesBefore = undefined;
      }, variant === "invalidEventTime" ? event => { event.at = "invalid synthetic time"; } : undefined);
      assert.equal((await replay(f)).eligible, false);
      const before = await harness.loadRun(f.runDir);
      await assert.rejects(harness.closeRequest(f.runDir, { epoch: 1, req: label, reason: "Synthetic rejected cancellation" }), { code: "QUEUED_CANCELLATION_INVALID" });
      const after = await harness.loadRun(f.runDir);
      assert.equal(after.requests.get(label).state, "queued");
      assert.deepEqual(after.chain, before.chain);
      await assert.rejects(fs.stat(path.join(f.state, "closed.json")), { code: "ENOENT" });
      assert.equal((await harness.auditFinal(f.runDir, { write: false })).passed, false);
    });
});

test("Queued cancellation rejects claims, reservations, authored/partial/final/publication or ambiguous artifacts even without a chain transition", async t => {
  for (const name of ["dispatch.claim.json", "codex.launch.claim.json", "codex-author.jsonl", "author.jsonl", "partial-answer.txt", "answer.txt", "publish.claim.json", "codex.failure.json", "unknown.json"])
    await t.test(name, async t => {
      const f = await fixture(t); await control(f, "stop"); await fs.writeFile(path.join(f.state, name), "Synthetic incompatible evidence.\n");
      assert.equal((await replay(f)).eligible, false);
    });
  for (const name of ["answer.txt", "partial-answer.txt", "receipt.json", "unknown.json"])
    await t.test(`engine ${name}`, async t => {
      const f = await fixture(t); await control(f, "stop"); await fs.writeFile(path.join(f.engineCall, name), "Synthetic saved bytes.\n");
      assert.equal((await replay(f)).eligible, false);
    });
  for (const name of ["resp-1.txt", "resp-1.finish.json"])
    await t.test(`relay ${name}`, async t => {
      const f = await fixture(t); await control(f, "stop"); await fs.writeFile(path.join(f.runtime, "done", name), "Synthetic publication.\n");
      assert.equal((await replay(f)).eligible, false);
    });
});

test("Queued cancellation rejects authored chain states, saved receipt, altered engine request and already resolved cancellation", async t => {
  for (const variant of ["dispatch", "receipt", "request", "received", "resolved", "wrongHistory", "metadataAfterClose", "answerAfterClose", "resolutionWithoutControl"] as const)
    await t.test(variant, async t => {
      const f = await fixture(t); await control(f, "stop");
      if (variant.endsWith("AfterClose") || variant === "resolutionWithoutControl") await harness.closeRequest(f.runDir, { epoch: 1, req: label, reason: "Synthetic original close" });
      const meta = await readJson(path.join(f.engineCall, "meta.json"));
      if (variant === "dispatch") await appendSynthetic(f.runDir, { kind: "transition", req: label, from: "queued", to: "dispatched", epoch: 1 });
      if (variant === "request") await fs.writeFile(path.join(f.engineCall, "request.md"), "Changed synthetic request.\n");
      if (variant === "receipt") meta.receipt = { finishReason: "stop" };
      if (variant === "received") meta.status = "received";
      if (variant === "resolved") meta.resolution = { exit: "continue_with_limitation_new_call", at: instant() };
      if (variant === "wrongHistory") meta.history[2].status = "unknown";
      if (variant === "metadataAfterClose") meta.modelRole = "Changed incompatible metadata";
      if (variant === "answerAfterClose") await fs.writeFile(path.join(f.engineCall, "answer.txt"), "Synthetic late answer.\n");
      if (variant === "resolutionWithoutControl") meta.resolution = { exit: "retry_after_check", at: instant() };
      await writeJson(path.join(f.engineCall, "meta.json"), meta);
      assert.equal((await replay(f)).eligible, false);
      if (variant.endsWith("AfterClose") || variant === "resolutionWithoutControl") {
        const final = await harness.auditFinal(f.runDir, { write: false });
        assert.equal(final.interruptedContinuationEligibility.eligible, false); assert.equal(final.passed, false);
        assert.equal((await harness.status(f.runDir)).stopGates.acceptanceLost.stopped, true);
      }
    });
});

test("Queued continuation formula never ignores contamination, findings, unrecorded controls, engine/relay mismatches or unsupported closes", () => {
  const eligible = [{ eligible: true }], conditions = { ...Object.fromEntries(Object.keys(adapter.codexFinalConditions({})).map(name => [name, true])), noClosed: false };
  assert.equal(protocol.queuedCancellationContinuationOf(conditions, eligible), true);
  for (const name of Object.keys(conditions).filter(name => name !== "noClosed")) assert.equal(protocol.queuedCancellationContinuationOf({ ...conditions, [name]: false }, eligible), false);
  assert.equal(protocol.queuedCancellationContinuationOf(conditions, []), false);
  assert.equal(protocol.queuedCancellationContinuationOf(conditions, [{ eligible: false }]), false);
  assert.equal(protocol.queuedCancellationContinuationOf({}, eligible), false);
});

test("Queued cancellation replays original Pause strictly and rejects packet growth or duplicate event accounting", async t => {
  for (const variant of ["badPause", "packetChange", "packetGrowth", "duplicateStop"] as const) await t.test(variant, async t => {
    const f = await fixture(t);
    if (variant === "badPause") await control(f, "pause", value => { value.answer.openCall.callId = "synthetic-wrong-call"; });
    const stopped = await control(f, "stop");
    if (variant === "packetChange") await fs.writeFile(path.join(f.runDir, "packets", label, "INSTRUCTION.txt"), "Changed synthetic packet.\n");
    if (variant === "packetGrowth") await fs.writeFile(path.join(f.runDir, "packets", label, "unexpected.txt"), "Added synthetic packet.\n");
    if (variant === "duplicateStop") await appendSynthetic(f.runDir, { kind: "operator_input", inputKind: "repair", note: "Synthetic duplicate", operatorEvents: stopped.control.operatorEvents });
    assert.equal((await replay(f)).eligible, false);
  });
});

test("Queued cancellation completes an interrupted snapshot write without replacing original bytes", async t => {
  const f = await fixture(t); await control(f, "stop"); const original = await fs.readFile(path.join(f.engineCall, "meta.json"));
  await fs.writeFile(path.join(f.state, protocol.QUEUED_CANCELLATION_META_COPY), original);
  const closed = await harness.closeRequest(f.runDir, { epoch: 1, req: label, reason: "Complete interrupted synthetic close" });
  assert.equal(closed.interrupted, true); assert.equal((await replay(f)).eligible, true);
  assert.ok(original.equals(await fs.readFile(path.join(f.state, protocol.QUEUED_CANCELLATION_META_COPY))));
});

test("Queued cancellation rejects a retry exit response explicitly naming another open call", async t => {
  const f = await fixture(t); await control(f, "stop"); await harness.closeRequest(f.runDir, { epoch: 1, req: label, reason: "Synthetic original close" });
  await control(f, "exit", value => { value.answer.openCall.callId = "call-00000000-0000-4000-8000-000000000003"; });
  assert.equal((await replay(f)).eligible, false);
  assert.equal((await harness.auditFinal(f.runDir, { write: false })).interruptedContinuationEligibility.eligible, false);
});

test("Queued cancellation binds an engine-created successor prepared after the asynchronous exit response, without reading successor request or answer", async t => {
  const f = await fixture(t); await control(f, "stop");
  await harness.closeRequest(f.runDir, { epoch: 1, req: label, reason: "Synthetic queued user cancellation" });
  const exit = await control(f, "exit");
  await new Promise(resolve => setTimeout(resolve, 5));
  const metaFile = path.join(f.tasksRoot, taskId, "calls", successorCallId, "meta.json"), meta = await readJson(metaFile), preparedAt = instant();
  await writeJson(metaFile, { ...meta, preparedAt, history: [{ status: "prepared", at: preparedAt }] });
  const proof = await replay(f); assert.equal(proof.eligible, true, JSON.stringify(proof));
  assert.ok(Date.parse(preparedAt) > Date.parse(exit.control.respondedAt));
  assert.equal(proof.resumedContinuation.resolution.successor.callId, successorCallId);
  assert.equal(proof.resumedContinuation.resolution.successor.taskId, taskId);
  assert.equal(proof.resumedContinuation.resolution.successor.originalRequestAnswered, false);
  assert.equal(proof.currentEngineCall.providerOutcomeUnknown, true);
  assert.deepEqual(await fs.readdir(path.dirname(metaFile)), ["meta.json"]);
  assert.equal((await harness.status(f.runDir)).stopGates.acceptanceLost.stopped, false);
});

test("Queued cancellation refuses a reused, missing, misbound, early or future retry successor and invalid resolution timing", async t => {
  for (const variant of ["wrongTask", "wrongStage", "wrongModel", "wrongRelease", "wrongChannel", "wrongRole", "wrongShape",
    "reusedOldCall", "responseReusesOldCall", "beforeResolution", "futurePrepared", "wrongHistory", "missingMeta", "beforeExitEvent", "afterResponse"] as const)
    await t.test(variant, async t => {
      const f = await fixture(t); await control(f, "stop");
      await harness.closeRequest(f.runDir, { epoch: 1, req: label, reason: "Synthetic queued user cancellation" });
      const exit = await control(f, "exit", variant === "responseReusesOldCall" ? value => { value.answer.openCall.callId = callId; } : undefined);
      const metaFile = path.join(f.tasksRoot, taskId, "calls", successorCallId, "meta.json"), meta = await readJson(metaFile), original = await readJson(path.join(f.engineCall, "meta.json"));
      if (variant === "wrongTask") meta.taskId = "lw-00000000-0000-4000-8000-000000000002";
      if (variant === "wrongStage") meta.stageId = "execution";
      if (variant === "wrongModel") meta.model.id = "synthetic-other-model";
      if (variant === "wrongRelease") meta.releaseFingerprint = "e".repeat(64);
      if (variant === "wrongChannel") meta.channel = "manual";
      if (variant === "wrongRole") meta.modelRole = "reviewer";
      if (variant === "wrongShape") meta.requestShape = "reduced";
      if (variant === "reusedOldCall") meta.callId = callId;
      if (variant === "beforeResolution") meta.preparedAt = new Date(Date.parse(original.resolution.at) - 1).toISOString();
      if (variant === "futurePrepared") meta.preparedAt = new Date(Date.now() + 60_000).toISOString();
      if (["beforeResolution", "futurePrepared"].includes(variant)) meta.history[0].at = meta.preparedAt;
      if (variant === "wrongHistory") meta.history[0].status = "sent";
      await writeJson(metaFile, meta);
      if (variant === "missingMeta") await fs.unlink(metaFile);
      if (variant === "beforeExitEvent" || variant === "afterResponse") {
        original.resolution.at = new Date(Date.parse(variant === "beforeExitEvent" ? exit.control.operatorEvents[0].at : exit.control.respondedAt)
          + (variant === "beforeExitEvent" ? -1 : 1)).toISOString();
        await writeJson(path.join(f.engineCall, "meta.json"), original);
      }
      assert.equal((await replay(f)).eligible, false);
      assert.equal((await harness.status(f.runDir)).stopGates.acceptanceLost.stopped, true);
    });
});

test("Queued cancellation refuses to chain an interrupted close whose saved proof changed", async t => {
  const f = await fixture(t); await control(f, "stop"); const qualified = await replay(f);
  await fs.writeFile(path.join(f.state, protocol.QUEUED_CANCELLATION_META_COPY), qualified.metaBytes);
  await writeJson(path.join(f.state, "closed.json"), { label, from: "queued", authorCopies: [], reason: "Synthetic unfinished close",
    queuedCancellation: { ...qualified.proof, requestSha256: "0".repeat(64) }, acceptanceLost: { lost: false, reasons: [] } });
  const before = await harness.loadRun(f.runDir);
  await assert.rejects(harness.closeRequest(f.runDir, { epoch: 1, req: label, reason: "Complete original close" }), { code: "QUEUED_CANCELLATION_INVALID" });
  assert.equal((await harness.loadRun(f.runDir)).chain.length, before.chain.length);
});
