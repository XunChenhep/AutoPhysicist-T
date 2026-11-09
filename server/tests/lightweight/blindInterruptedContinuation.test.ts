// Synthetic offline filesystem/chain evidence only; no service, API, CIM or native/model launch.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const moduleOf = (name: string) => import(pathToFileURL(path.join(blindRoot, name)).href);
const harness = await moduleOf("run.mjs"), protocol = await moduleOf("interruptedContinuation.mjs");
const ordinary = await moduleOf("safeQueuedCancellation.mjs"), channel = await moduleOf("codexChannel.mjs"), packet = await moduleOf("packet.mjs");
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- intentionally adversarial synthetic records
type Json = Record<string, any>;
const hash = (raw: string | Buffer) => createHash("sha256").update(raw).digest("hex");
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const writeJson = (file: string, value: unknown) => fs.writeFile(file, bytes(value));
const readJson = async (file: string): Promise<Json> => JSON.parse(await fs.readFile(file, "utf8"));
const ref = async (file: string) => { const raw = await fs.readFile(file); return { file, bytes: raw.length, sha256: hash(raw) }; };
const instant = () => new Date().toISOString();
const label = "req-0001", taskId = "lw-00000000-0000-4000-8000-000000000001", callId = "call-00000000-0000-4000-8000-000000000001";
const successor = "call-00000000-0000-4000-8000-000000000002", stageId = "data_intake_validation", model = "blind-relay/synthetic-codex-exec", release = "d".repeat(64);

async function append(runDir: string, record: Json) {
  const run = await harness.loadRun(runDir), seq = run.chain.length + 1, file = `${String(seq).padStart(6, "0")}.json`;
  const value = { schemaVersion: harness.CHAIN_SCHEMA, seq, at: instant(), previousSha256: run.lastSha256, ...record }, raw = bytes(value);
  await fs.writeFile(path.join(runDir, "chain", file), raw);
  await writeJson(path.join(runDir, "heads", file), { schemaVersion: "lightweight-blind-chain-head-v1", seq, sha256: hash(raw) });
}
async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-interrupted-continuation-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const runDir = path.join(root, "run"), runtime = path.join(root, "relay"), tasksRoot = path.join(root, "tasks"), state = path.join(runDir, "state", label);
  const callRoot = path.join(tasksRoot, taskId, "calls", callId), events = path.join(tasksRoot, taskId, "run", "events.jsonl");
  for (const dir of [state, callRoot, path.dirname(events), ...["chain", "heads", "coordinators"].map(name => path.join(runDir, name)),
    ...["inbox", "done", "outbox"].map(name => path.join(runtime, name))]) await fs.mkdir(dir, { recursive: true });
  const instruction = await channel.loadCodexInstruction(), request = Buffer.from("Synthetic interruption fixture only.\n");
  const config = { schemaVersion: harness.RUN_SCHEMA, harnessVersion: "synthetic", createdAt: instant(), authorChannel: channel.CODEX_CHANNEL,
    authorModel: "synthetic-model", mode: "offline", relayRuntime: runtime, relayOrigin: null, relayModel: model, tasksRoot,
    rotation: 5, chainHeads: true, stopGates: harness.STOP_GATES, transcriptRoots: [], deploymentChecksRequired: false,
    instruction: { version: instruction.version, sha256: instruction.sha256, spawnSha256: hash(channel.CODEX_SPAWN) } };
  await writeJson(path.join(runDir, "run.json"), config); await harness.beginEpoch(runDir, { label: "synthetic original coordinator" });
  const preparedAt = instant(), meta = { schemaVersion: 1, callId, stageId, status: "sent", preparedAt, channel: "api", model: { id: model }, modelRole: "author",
    requestShape: "full", releaseFingerprint: release, history: [{ status: "prepared", at: preparedAt }, { status: "sent", at: instant() }] };
  await writeJson(path.join(callRoot, "meta.json"), meta); await fs.writeFile(path.join(callRoot, "request.md"), request); await writeJson(path.join(callRoot, "inputs.json"), { synthetic: true });
  await fs.writeFile(events, "");
  const manifest = await packet.writePacket({ packetDir: path.join(runDir, "packets", label), requestBytes: request, instruction });
  const identity = { label, queuedAt: instant(), prompt: { sha256: hash(request), bytes: request.length },
    engine: { taskId, callId, stageId, modelId: model, channel: "api", requestMdSha256: hash(request) }, relay: { id: "1" }, modelIdentity: { truthful: true } };
  await writeJson(path.join(state, "identity.json"), identity); await writeJson(path.join(state, "packet-manifest.json"), manifest); await fs.writeFile(path.join(state, "request.txt"), request);
  const evidence = Object.fromEntries(await Promise.all(["identity.json", "packet-manifest.json", "request.txt"].map(async name => [`state/${label}/${name}`, hash(await fs.readFile(path.join(state, name)))])));
  await append(runDir, { kind: "transition", req: label, from: null, to: "queued", epoch: 1, evidence });
  const nativeRunId = "native-00000000-0000-4000-8000-000000000001", duration = 12 * 60 * 60_000, started = Date.now() - 60_000;
  const originalConfig = path.join(root, "native-execution-config.json"), originalOrigin = path.join(root, "whole-operator-origin.json");
  const c = { nativeRunId, taskId, createdAt: new Date(started - 1000).toISOString(), metadata: { runDir, taskRoot: path.join(tasksRoot, taskId), releaseFingerprint: release },
    limits: { nativeRunId, taskId, maxDurationMs: duration, maxRequests: 80, maxEpochs: 16 } };
  await writeJson(originalConfig, c);
  const configRef = await ref(originalConfig), origin = { schemaVersion: "native-whole-operator-origin-v1", configSha256: configRef.sha256, nativeRunId, taskId,
    maxDurationMs: duration, startedAt: new Date(started).toISOString(), deadlineAt: new Date(started + duration).toISOString() };
  await writeJson(originalOrigin, origin);
  return { root, runDir, runtime, tasksRoot, state, callRoot, events, meta, config, identity, originalConfig, originalOrigin, origin, c };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function control(f: Fixture, action: "pause" | "stop" | "resume" | "exit") {
  await harness.recordOperatorControl(f.runDir, { kind: action, note: `Synthetic ${action}`, perform: async (_run: Json, { intend }: Json) => {
    const before = (await fs.readFile(f.events, "utf8")).split("\n").filter(Boolean).length;
    const described = { action, task: taskId, req: label, method: "POST", path: `/api/v4/lightweight/tasks/${taskId}/${action}`, requestedAt: instant(), engineEventLinesBefore: before,
      ...(action === "exit" ? { body: { exitId: "retry_after_check" } } : {}) };
    await intend(described);
    if (action === "stop") { const m = await readJson(path.join(f.callRoot, "meta.json")), at = instant();
      await writeJson(path.join(f.callRoot, "meta.json"), { ...m, status: "sent_after_stop", endedAt: at, history: [...m.history, { status: "sent_after_stop", at }] }); }
    const event = { at: instant(), kind: action === "exit" ? "exit" : "user_control", class: "user_action", stageId,
      ...(action === "exit" ? { exitId: "retry_after_check" } : { control: action }) }, line = JSON.stringify(event);
    await fs.appendFile(f.events, line + "\n");
    if (action === "exit") { const m = await readJson(path.join(f.callRoot, "meta.json")); await writeJson(path.join(f.callRoot, "meta.json"), { ...m, resolution: { exit: "retry_after_check", at: instant() } });
      const dir = path.join(f.tasksRoot, taskId, "calls", successor), preparedAt = instant(); await fs.mkdir(dir);
      await writeJson(path.join(dir, "meta.json"), { ...f.meta, callId: successor, status: "prepared", preparedAt, history: [{ status: "prepared", at: preparedAt }] }); }
    const answer = bytes({ accepted: action }), openCall = { callId: action === "exit" ? successor : callId, stageId };
    return { control: { ...described, respondedAt: instant(), status: 200, accepted: true,
      answer: { bytes: answer.length, sha256: hash(answer), openCall, auto: action !== "stop" },
      operatorEvents: [{ ref: `${taskId}#${before + 1}`, task: taskId, line: before + 1, kind: event.kind, at: event.at, stageId,
        ...(action === "exit" ? { exitId: "retry_after_check" } : { control: action }), lineSha256: hash(line) }] } };
  } });
}
async function legacyClose(f: Fixture) {
  await control(f, "pause"); await control(f, "stop");
  const closed = { label, closedAt: instant(), from: "queued", reason: "Synthetic legacy unsupported close", authorCopies: [],
    acceptanceLost: { lost: true, reasons: [{ code: "codex_closed_unsupported", detail: "Synthetic original refusal retained." }] } };
  await writeJson(path.join(f.state, "closed.json"), closed);
  await append(f.runDir, { kind: "transition", req: label, from: "queued", to: "closed", epoch: 1, evidence: { [`state/${label}/closed.json`]: hash(await fs.readFile(path.join(f.state, "closed.json"))) } });
}
async function authorization(f: Fixture, mutate?: (value: Json) => void) {
  const value: Json = { schemaVersion: protocol.AUTHORIZATION_SCHEMA, source: "direct-user", authorized: true, intent: "repair_and_continue_same_task",
    run: await ref(path.join(f.runDir, "run.json")), label, taskId, callId, closed: await ref(path.join(f.state, "closed.json")),
    originalConfigRef: await ref(f.originalConfig), originalOriginRef: await ref(f.originalOrigin), originalDeadlineAt: f.origin.deadlineAt,
    authorizedAt: instant(), verbatimUserReply: "Repair the disclosed infrastructure issue, then continue the same task.", disclosedAuditGap: true,
    resetLimits: false, providerOutcomeUnknown: true, passedUnattended: false };
  mutate?.(value); const file = path.join(f.root, "explicit-authorization.json"); await writeJson(file, value); return ref(file);
}
const prepare = async (f: Fixture, authorizationRef: Json) => protocol.prepareInterruptedContinuation(await harness.loadRun(f.runDir), { label, authorizationRef });
const replay = async (f: Fixture) => protocol.replayInterruptedContinuation(await harness.loadRun(f.runDir), label);

test("Interrupted continuation registers a separate allowance without repairing old close/snapshot/pass", async t => {
  const f = await fixture(t); await legacyClose(f); await control(f, "resume"); await control(f, "exit");
  const oldClose = await fs.readFile(path.join(f.state, "closed.json")), oldRun = await fs.readFile(path.join(f.runDir, "run.json")), a = await authorization(f);
  const prepared = await prepare(f, a); assert.equal(prepared.record.closeTimeMetadataUnknown, true); assert.equal(prepared.record.proof.engineCall.snapshotKind, "registration_time_only");
  assert.equal((await replay(f)).eligibleContinuationOnly, false);
  assert.equal((await protocol.validateInterruptedContinuationCandidate(await harness.loadRun(f.runDir), prepared.record, { metaBytes: prepared.metaBytes })).eligibleContinuationOnly, true);
  const registered = await harness.recordInterruptedContinuation(f.runDir, { epoch: 1, req: label, authorizationRef: a }); assert.equal(registered.registered, true);
  const result = await replay(f); assert.equal(result.eligibleContinuationOnly, true); assert.equal(result.passedUnattended, false); assert.equal(result.authorMutationAuthorized, false);
  assert.equal(result.originalAcceptanceLost.lost, true); assert.equal(result.providerOutcomeUnknown, true); assert.equal(result.resumedContinuation.resolution.exit, "retry_after_check");
  assert.equal((await ordinary.queuedCancellationEvidence(await harness.loadRun(f.runDir), label)).eligible, false);
  assert.deepEqual(await fs.readFile(path.join(f.state, "closed.json")), oldClose); assert.deepEqual(await fs.readFile(path.join(f.runDir, "run.json")), oldRun);
  await assert.rejects(fs.access(path.join(f.state, ordinary.QUEUED_CANCELLATION_META_COPY)), { code: "ENOENT" });
  const next = await harness.next(f.runDir); assert.equal(next.stopGates.historicalAcceptanceLoss.stopped, true); assert.equal(next.stopGates.stopped, false);
  const audit = await harness.auditFinal(f.runDir, { write: false }); assert.equal(audit.passed, false); assert.equal(audit.passedExceptClosed, false);
  assert.equal(audit.closedRequests[0].eligible, false); assert.equal(audit.closedRequests[0].engineeringContinuation.eligibleContinuationOnly, true);
  const before = await harness.loadRun(f.runDir), again = await harness.recordInterruptedContinuation(f.runDir, { epoch: 1, req: label, authorizationRef: a });
  assert.equal(again.alreadyRegistered, true); assert.equal((await harness.loadRun(f.runDir)).chain.length, before.chain.length);
  assert.equal(result.recordRef.bytes > 0, true); assert.deepEqual(result.authorizationRef, a); assert.equal(result.proof.operator.stop.accepted, true);
  assert.deepEqual(result.record.proof, result.proof); assert.equal(result.record.originalClose.acceptanceLost.lost, true);
});
for (const pending of ["meta_only", "meta_and_record"] as const) test(`Interrupted continuation preserves and completes exact ${pending} partial registration`, async t => {
  const f = await fixture(t); await legacyClose(f); const a = await authorization(f), p = await prepare(f, a);
  await fs.writeFile(path.join(f.state, protocol.META_NOW_NAME), p.metaBytes);
  if (pending === "meta_and_record") await writeJson(path.join(f.state, protocol.RECORD_NAME), p.record);
  const oldMeta = await fs.readFile(path.join(f.state, protocol.META_NOW_NAME)), oldRecord = pending === "meta_and_record" ? await fs.readFile(path.join(f.state, protocol.RECORD_NAME)) : null;
  assert.equal((await replay(f)).eligibleContinuationOnly, false);
  await harness.recordInterruptedContinuation(f.runDir, { epoch: 1, req: label, authorizationRef: a });
  assert.equal((await replay(f)).eligibleContinuationOnly, true); assert.deepEqual(await fs.readFile(path.join(f.state, protocol.META_NOW_NAME)), oldMeta);
  if (oldRecord) assert.deepEqual(await fs.readFile(path.join(f.state, protocol.RECORD_NAME)), oldRecord);
});
test("Interrupted continuation retains valid historical proof after deadline but cannot prepare or grant an author", async t => {
  const f = await fixture(t); await legacyClose(f); const a = await authorization(f); await harness.recordInterruptedContinuation(f.runDir, { epoch: 1, req: label, authorizationRef: a });
  const now = Date.now; Date.now = () => Date.parse(f.origin.deadlineAt) + 1;
  try { const result = await replay(f); assert.equal(result.eligibleContinuationOnly, true); assert.equal(result.originalDeadlineExpired, true); assert.equal(result.authorMutationAuthorized, false);
    assert.equal(result.budget.deadlineAt, f.origin.deadlineAt); assert.equal(result.budget.maxRequests, 80); assert.equal(result.budget.maxEpochs, 16); }
  finally { Date.now = now; }
});
test("Interrupted continuation rejects new preparation after the unchanged deadline", async t => {
  const f = await fixture(t); await legacyClose(f); const a = await authorization(f), now = Date.now; Date.now = () => Date.parse(f.origin.deadlineAt) + 1;
  try { await assert.rejects(prepare(f, a)); } finally { Date.now = now; }
});
test("Interrupted continuation permits only later uniquely accepted resolution, not successor metadata verdict caching", async t => {
  const f = await fixture(t); await legacyClose(f); const a = await authorization(f); await harness.recordInterruptedContinuation(f.runDir, { epoch: 1, req: label, authorizationRef: a });
  await control(f, "resume"); await control(f, "exit"); assert.equal((await replay(f)).eligibleContinuationOnly, true);
  const metaFile = path.join(f.tasksRoot, taskId, "calls", successor, "meta.json"), meta = await readJson(metaFile);
  await writeJson(metaFile, { ...meta, status: "sent", history: [...meta.history, { status: "sent", at: instant() }] });
  assert.equal((await replay(f)).eligibleContinuationOnly, true);
  await writeJson(metaFile, { ...meta, stageId: "wrong_stage" }); assert.equal((await replay(f)).eligibleContinuationOnly, false);
});
for (const variant of ["claim", "reservation", "answer", "partial", "late_final", "ops", "relay_partial", "packet_tamper", "meta_growth", "receipt", "wrong_task", "wrong_stage", "wrong_release", "arbitrary_recovery", "bad_profile_recovery", "event_tamper", "intent_tamper", "missing_snapshot", "duplicate_registration"] as const) {
  test(`Interrupted continuation refuses ${variant} without changing original close`, async t => {
    const f = await fixture(t); await legacyClose(f); const a = await authorization(f); await harness.recordInterruptedContinuation(f.runDir, { epoch: 1, req: label, authorizationRef: a });
    const oldClose = await fs.readFile(path.join(f.state, "closed.json")), file = path.join(f.callRoot, "meta.json"), m = await readJson(file);
    if (variant === "claim") await writeJson(path.join(f.state, "dispatch.claim.json"), { synthetic: true });
    if (variant === "reservation") await writeJson(path.join(f.state, "codex.launch.claim.json"), { synthetic: true });
    if (variant === "answer") await fs.writeFile(path.join(f.callRoot, "answer.txt"), "Synthetic forbidden answer.");
    if (variant === "partial") await fs.writeFile(path.join(f.state, "answer.partial"), "Synthetic forbidden partial.");
    if (variant === "late_final") await fs.writeFile(path.join(f.state, "author.jsonl"), "Synthetic forbidden late-final artifact.");
    if (variant === "ops") await fs.mkdir(path.join(f.callRoot, "ops"));
    if (variant === "relay_partial") await fs.writeFile(path.join(f.runtime, "outbox", "resp-1.partial.txt"), "Synthetic forbidden partial.");
    if (variant === "packet_tamper") await fs.writeFile(path.join(f.runDir, "packets", label, "request.txt"), "Tampered synthetic packet.");
    if (variant === "meta_growth") m.unrelated = true;
    if (variant === "receipt") m.receipt = { final: true };
    if (variant === "wrong_task") m.taskId = "lw-00000000-0000-4000-8000-000000000003";
    if (variant === "wrong_stage") m.stageId = "wrong_stage";
    if (variant === "wrong_release") m.releaseFingerprint = "e".repeat(64);
    if (variant === "arbitrary_recovery") await append(f.runDir, { kind: "recovery", action: "invented_recovery", req: label });
    if (variant === "bad_profile_recovery") await append(f.runDir, { kind: "recovery", action: "codex_profile_transition", req: label, transition: { file: "state/fake.json", sha256: "e".repeat(64) } });
    if (variant === "event_tamper") await fs.writeFile(f.events, "\n");
    if (variant === "intent_tamper") { const run = await harness.loadRun(f.runDir), stop = run.chain.find((row: Json) => row.control?.action === "stop"); await writeJson(path.join(f.runDir, stop.control.intent), { fake: true }); }
    if (variant === "missing_snapshot") await fs.unlink(path.join(f.state, protocol.META_NOW_NAME));
    if (variant === "duplicate_registration") { const run = await harness.loadRun(f.runDir), row = run.chain.find((r: Json) => r.action === protocol.ACTION); await append(f.runDir, { kind: "recovery", action: protocol.ACTION, req: label, continuation: row.continuation, evidence: row.evidence }); }
    if (["meta_growth", "receipt", "wrong_task", "wrong_stage", "wrong_release"].includes(variant)) await writeJson(file, m);
    let result; try { result = await replay(f); } catch { result = { eligibleContinuationOnly: false }; }
    assert.equal(result.eligibleContinuationOnly, false); assert.deepEqual(await fs.readFile(path.join(f.state, "closed.json")), oldClose);
  });
}
for (const variant of ["absent", "not_authorized", "wrong_task", "wrong_call", "wrong_run", "undisclosed", "reset", "deadline_extended", "scope_caps_changed", "hash_tamper"] as const) {
  test(`Interrupted continuation requires exact explicit authorization: ${variant}`, async t => {
    const f = await fixture(t); await legacyClose(f);
    const a = await authorization(f, value => {
      if (variant === "not_authorized") value.authorized = false;
      if (variant === "wrong_task") value.taskId += "x";
      if (variant === "wrong_call") value.callId += "x";
      if (variant === "wrong_run") value.run.sha256 = "e".repeat(64);
      if (variant === "undisclosed") value.disclosedAuditGap = false;
      if (variant === "reset") value.resetLimits = true;
      if (variant === "deadline_extended") value.originalDeadlineAt = new Date(Date.parse(value.originalDeadlineAt) + 1).toISOString();
    });
    if (variant === "absent") await fs.unlink(a.file);
    if (variant === "scope_caps_changed") { const c = await readJson(f.originalConfig); c.limits.maxRequests++; await writeJson(f.originalConfig, c); }
    if (variant === "hash_tamper") await fs.appendFile(a.file, " ");
    await assert.rejects(prepare(f, a)); assert.equal((await replay(f)).eligibleContinuationOnly, false);
  });
}
for (const variant of ["original_failure", "counts", "deadline", "prefix", "author_flag", "meta_bytes", "pending_resolution"] as const) {
  test(`Interrupted continuation rejects inconsistent candidate or advanced pending snapshot: ${variant}`, async t => {
    const f = await fixture(t); await legacyClose(f); const a = await authorization(f), p = await prepare(f, a), record = structuredClone(p.record);
    if (variant === "original_failure") record.originalClose.acceptanceLost.lost = false;
    if (variant === "counts") record.accounting.intakenRequests = 0;
    if (variant === "deadline") record.budget.deadlineAt = new Date(Date.parse(record.budget.deadlineAt) + 1).toISOString();
    if (variant === "prefix") record.historyPrefix.lastSha256 = "e".repeat(64);
    if (variant === "author_flag") record.passedUnattended = true;
    if (variant === "pending_resolution") { await fs.writeFile(path.join(f.state, protocol.META_NOW_NAME), p.metaBytes); await writeJson(path.join(f.state, protocol.RECORD_NAME), record); await control(f, "resume"); await control(f, "exit"); }
    await assert.rejects(protocol.validateInterruptedContinuationCandidate(await harness.loadRun(f.runDir), record,
      { metaBytes: variant === "meta_bytes" ? Buffer.from("different synthetic metadata") : p.metaBytes }));
  });
}
