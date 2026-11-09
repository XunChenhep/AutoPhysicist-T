// Entirely synthetic filesystem/chain evidence; no author, service, API, CIM or scientific body.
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
const harness = await moduleOf("run.mjs"), protocol = await moduleOf("reservedUnstartedContinuation.mjs");
const ordinary = await moduleOf("safeQueuedCancellation.mjs"), channel = await moduleOf("codexChannel.mjs"), packet = await moduleOf("packet.mjs");
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- adversarial synthetic protocol records
type Json = Record<string, any>;
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const write = (file: string, value: unknown) => fs.writeFile(file, bytes(value));
const read = async (file: string): Promise<Json> => JSON.parse(await fs.readFile(file, "utf8"));
const ref = async (file: string) => { const raw = await fs.readFile(file); return { file, bytes: raw.length, sha256: hash(raw) }; };
const now = () => new Date().toISOString();
const label = "req-0032", earlier = ["req-0030", "req-0031"], epoch = 1, stageId = "derivation_plan", release = "d".repeat(64);
const taskId = "lw-00000000-0000-4000-8000-000000000001", callId = "call-00000000-0000-4000-8000-000000000001";
const successor = "call-00000000-0000-4000-8000-000000000002", model = "blind-relay/synthetic-codex-exec", workerPid = 7001, coordinatorPid = 7002;
async function append(runDir: string, row: Json) {
  const run = await harness.loadRun(runDir), seq = run.chain.length + 1, file = `${String(seq).padStart(6, "0")}.json`;
  const raw = bytes({ schemaVersion: harness.CHAIN_SCHEMA, seq, at: now(), previousSha256: run.lastSha256, ...row });
  await fs.writeFile(path.join(runDir, "chain", file), raw);
  await write(path.join(runDir, "heads", file), { schemaVersion: "lightweight-blind-chain-head-v1", seq, sha256: hash(raw) });
}
async function fixture(t: test.TestContext, withPreviousEpochBegin = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-reserved-unstarted-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const runDir = path.join(root, "run"), runtime = path.join(root, "relay"), tasksRoot = path.join(root, "tasks"), taskRoot = path.join(tasksRoot, taskId);
  const state = path.join(runDir, "state", label), callRoot = path.join(taskRoot, "calls", callId), events = path.join(taskRoot, "run", "events.jsonl");
  const operatorRoot = path.join(root, "operator"), workerRoot = path.join(operatorRoot, "worker-0001"), captureRoot = path.join(root, "capture");
  for (const dir of [state, callRoot, path.dirname(events), workerRoot, captureRoot, ...["chain", "heads", "coordinators"].map(name => path.join(runDir, name)),
    ...["inbox", "done", "outbox"].map(name => path.join(runtime, name))]) await fs.mkdir(dir, { recursive: true });
  const instruction = await channel.loadCodexInstruction(), request = Buffer.from("Synthetic reserved request bytes only.\n");
  const config = { schemaVersion: harness.RUN_SCHEMA, harnessVersion: "synthetic", createdAt: now(), authorChannel: channel.CODEX_CHANNEL,
    authorModel: "synthetic-model", mode: "offline", relayRuntime: runtime, relayOrigin: null, relayModel: model, tasksRoot,
    rotation: 5, chainHeads: true, stopGates: harness.STOP_GATES, transcriptRoots: [], deploymentChecksRequired: false,
    instruction: { version: instruction.version, sha256: instruction.sha256, spawnSha256: hash(channel.CODEX_SPAWN) } };
  await write(path.join(runDir, "run.json"), config); await harness.beginEpoch(runDir, { label: "Synthetic original operator" });
  for (const previous of earlier) {
    await append(runDir, { kind: "transition", req: previous, from: null, to: "queued", epoch });
    await append(runDir, { kind: "transition", req: previous, from: "queued", to: "dispatched", epoch });
    await append(runDir, { kind: "transition", req: previous, from: "dispatched", to: "published", epoch });
    await append(runDir, { kind: "transition", req: previous, from: "published", to: "audited", epoch });
    const dir = path.join(runDir, "state", previous, "codex-launch"); await fs.mkdir(dir, { recursive: true });
    await write(path.join(dir, "completion.json"), { closeConfirmed: true, cleanupConfirmed: true, logsComplete: true, cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [] });
  }
  const preparedAt = now(), meta = { schemaVersion: 1, callId, stageId, status: "sent", preparedAt, channel: "api", model: { id: model }, modelRole: "author",
    requestShape: "full", releaseFingerprint: release, history: [{ status: "prepared", at: preparedAt }, { status: "sent", at: now() }] };
  await write(path.join(callRoot, "meta.json"), meta); await fs.writeFile(path.join(callRoot, "request.md"), request); await write(path.join(callRoot, "inputs.json"), { synthetic: true });
  await fs.writeFile(events, "");
  const manifest = await packet.writePacket({ packetDir: path.join(runDir, "packets", label), requestBytes: request, instruction });
  const identity = { label, queuedAt: now(), prompt: { sha256: hash(request), bytes: request.length }, engine: { taskId, callId, stageId, modelId: model, channel: "api" },
    relay: { id: "32" }, modelIdentity: { truthful: true } };
  await write(path.join(state, "identity.json"), identity); await write(path.join(state, "packet-manifest.json"), manifest); await fs.writeFile(path.join(state, "request.txt"), request);
  const evidence = Object.fromEntries(await Promise.all(["identity.json", "packet-manifest.json", "request.txt"].map(async name => [`state/${label}/${name}`, hash(await fs.readFile(path.join(state, name)))])));
  await append(runDir, { kind: "transition", req: label, from: null, to: "queued", epoch, evidence });
  const claim = { schemaVersion: "lightweight-blind-claim-v1", label, epoch, token: "00000000-0000-4000-8000-000000000099", claimedAt: now(), pid: workerPid,
    authorChannel: channel.CODEX_CHANNEL, manifestFile: path.join(state, "packet-manifest.json"), prompt: channel.CODEX_SPAWN, promptSha256: hash(channel.CODEX_SPAWN),
    packetDir: manifest.packetDir, packetAtClaim: { intact: true, files: Object.keys(manifest.files).length } };
  await write(path.join(state, "dispatch.claim.json"), claim);
  await append(runDir, { kind: "transition", req: label, from: "queued", to: "dispatched", epoch, evidence: { [`state/${label}/dispatch.claim.json`]: (await ref(path.join(state, "dispatch.claim.json"))).sha256 } });
  const profileFile = path.join(root, "reservation-profile.json"); await write(profileFile, { syntheticMeasuredProfile: true });
  const reservation = { schemaVersion: "lightweight-codex-launch-claim-v1", req: label, claimToken: claim.token, recordDir: path.join(state, "codex-launch"), reservedAt: now(), epoch,
    promptSha256: claim.promptSha256, profileSha256: (await ref(profileFile)).sha256 };
  await write(path.join(state, "codex.launch.claim.json"), reservation);
  await append(runDir, { kind: "recovery", action: "codex_launch_reserved", req: label, epoch, evidence: { [`state/${label}/codex.launch.claim.json`]: (await ref(path.join(state, "codex.launch.claim.json"))).sha256 } });
  const workerSteps = [...(withPreviousEpochBegin ? [{ action: "begin", req: null }] : []), ...[...earlier, label].map(req => ({ action: "native_author", req }))];
  for (const [index, decision] of workerSteps.entries()) {
    const req = decision.req;
    const ordinal = String(index + 1).padStart(6, "0");
    await write(path.join(workerRoot, `${ordinal}-before.json`), { epoch, decision, nativeReady: false, originalGuardNotOverridden: true,
      snapshot: { epoch: decision.action === "begin" ? epoch - 1 : epoch, workerEpoch: epoch, bound: true, reservationBound: true, requests: [{ label: req, state: "dispatched" }],
        permit: { req, claimToken: claim.token, recordDir: reservation.recordDir } } });
    if (decision.action === "begin") await write(path.join(workerRoot, `${ordinal}-after.json`), { action: "begin", req: null, originalMethod: "beginEpoch",
      originalResult: { epoch, takeover: false, inFlight: [] }, automaticRetry: false, nativeReady: false });
    else if (req !== label) await write(path.join(workerRoot, `${ordinal}-after.json`), { action: "native_author", req, originalLauncher: true, syntheticOpaqueResult: true });
  }
  const nativeRunId = "native-00000000-0000-4000-8000-000000000001", startedAt = new Date(Date.now() - 120_000).toISOString(), duration = 60_000;
  const originalConfig = path.join(operatorRoot, "native-execution-config.json"), originalOrigin = path.join(operatorRoot, "whole-operator-origin.json");
  await write(originalConfig, { nativeRunId, taskId, metadata: { runDir, taskRoot, releaseFingerprint: release }, limits: { nativeRunId, taskId, maxDurationMs: duration, maxRequests: 80, maxEpochs: 16 } });
  const configRef = await ref(originalConfig), origin = { schemaVersion: "native-whole-operator-origin-v1", configSha256: configRef.sha256, nativeRunId, taskId,
    maxDurationMs: duration, startedAt, deadlineAt: new Date(Date.parse(startedAt) + duration).toISOString() };
  await write(originalOrigin, origin);
  const bornAt = now(), supervisorStarted = now(), completed = now();
  const workerFailure = { schemaVersion: "native-execution-worker-result-v1", action: "pause", failed: true, stopLatched: true, originalOperationStillUnconfirmed: false,
    code: "EXECUTION_FULL_CURRENT_RUNTIME_INSPECTION_REQUIRED", identityBound: true, taskId, epoch, configSha256: configRef.sha256, nativeRunId, authorEntries: 2, originalMutationCalls: withPreviousEpochBegin ? 1 : 0 };
  const result = { schemaVersion: "native-continuation-supervisor-result-v1", passed: false, passedUnattended: false, originalFinalAuditPassed: false, countsComplete: false,
    stopLatched: true, automaticRetry: false, automaticResume: false, nativeReady: false, authorEntries: 0, workerFailure,
    lastWorkerTransport: { pid: workerPid, bornAt, closed: true, code: 1, signal: null, stopWhy: null, unconfirmedPid: null, cleanupConfirmed: null,
      resultSeen: true, resultIdentityBound: true, resultAction: "pause", workerFailure, authorEntries: 2, originalMutationCalls: withPreviousEpochBegin ? 1 : 0 },
    idleSleepGuard: { parentPid: coordinatorPid, requestAccepted: true, clearConfirmed: true, closed: true, code: 0, exitSignal: null,
      flags: 0x80000001, clearFlags: 0x80000000, displayRequired: false, awayModeRequired: false } };
  const resultFile = path.join(captureRoot, "stdout.log"), startFile = path.join(captureRoot, "started.json"), captureFile = path.join(captureRoot, "result.json");
  await write(resultFile, result); const args = [path.join(root, "synthetic-supervisor.mjs"), "--execute", originalConfig, configRef.sha256, String(configRef.bytes)];
  const start = { schema: "m19-live-capture-start-v1", pid: coordinatorPid, started: supervisorStarted, command: "synthetic-node", args, spawned: true, spawnError: null };
  await write(startFile, start); await write(captureFile, { ...start, schema: "m19-live-capture-result-v1", completed, directory: captureRoot,
    captureComplete: true, exitCode: 1, wrapperExitCode: 1, signal: null, failures: [], stdoutBytes: (await ref(resultFile)).bytes,
    logCompletion: ["stdout", "stderr"].map(kind => ({ kind, opened: true, finished: true, failed: false })) });
  const metaBefore = path.join(root, "call-meta-before-stop.json"), stateBefore = path.join(root, "state-before-stop.json"), controlBefore = path.join(root, "control-before-stop.json");
  const oldState = { machine: { kind: "executing", activity: "model_call" }, position: { stageId }, openCall: { callId, stageId } };
  const oldControl = { modelId: model, request: "pause", auto: true, requestLimit: 80 };
  await write(metaBefore, meta); await write(stateBefore, oldState); await write(controlBefore, oldControl);
  await write(path.join(taskRoot, "run/state.json"), oldState); await write(path.join(taskRoot, "control.json"), oldControl);
  const cleanupFile = path.join(root, "cleanup.json"), auditFile = path.join(root, "historical-failed-audit.json"); await write(auditFile, { passed: false, passedUnattended: false });
  const cleanup = { schemaVersion: protocol.CLEANUP_SCHEMA, run: await ref(path.join(runDir, "run.json")), configRef,
    supervisorResultRef: await ref(resultFile), supervisorCaptureRef: await ref(captureFile), supervisorStartRef: await ref(startFile),
    worker: { pid: workerPid, bornAt, absent: true }, coordinator: { pid: coordinatorPid, startedAt: supervisorStarted, absent: true }, observedAt: now(),
    closed: true, cleanupConfirmed: true, remainingOwned: [], unverifiedPids: [], automaticRetry: false, automaticResume: false };
  await write(cleanupFile, cleanup);
  const evidenceRefs = { supervisorResultRef: await ref(resultFile), supervisorCaptureRef: await ref(captureFile), supervisorStartRef: await ref(startFile), cleanupRef: await ref(cleanupFile),
    workerBeforeRef: await ref(path.join(workerRoot, `${String(workerSteps.length).padStart(6, "0")}-before.json`)), reservationProfileRef: await ref(profileFile),
    beforeStop: { metaRef: await ref(metaBefore), stateRef: await ref(stateBefore), controlRef: await ref(controlBefore) }, historicalFailureRefs: [await ref(auditFile)] };
  return { root, runDir, runtime, tasksRoot, taskRoot, state, callRoot, events, workerRoot, meta, claim, reservation, originalConfig, originalOrigin, origin, configRef,
    evidenceRefs, resultFile, captureFile, startFile, cleanupFile, auditFile, profileFile };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function control(f: Fixture, action: "stop" | "exit") {
  await harness.recordOperatorControl(f.runDir, { kind: action, note: `Synthetic current ${action}`, perform: async (_run: Json, { intend }: Json) => {
    const before = (await fs.readFile(f.events, "utf8")).split("\n").filter(Boolean).length;
    const described = { action, task: taskId, req: label, method: "POST", path: `/api/v4/lightweight/tasks/${taskId}/${action}`, requestedAt: now(), engineEventLinesBefore: before,
      ...(action === "exit" ? { body: { exitId: "retry_after_check" } } : {}) }; await intend(described);
    if (action === "stop") {
      const at = now(); await write(path.join(f.callRoot, "meta.json"), { ...f.meta, status: "sent_after_stop", endedAt: at, history: [...f.meta.history, { status: "sent_after_stop", at }] });
      await write(path.join(f.taskRoot, "control.json"), { modelId: model, request: "stop", auto: false, requestLimit: 80 });
      await write(path.join(f.taskRoot, "run/state.json"), { machine: { kind: "waiting_user", reason: "user_stopped" }, openCall: { callId, stageId } });
    }
    const event = { at: now(), class: "user_action", kind: action === "stop" ? "user_control" : "exit", stageId,
      ...(action === "stop" ? { control: "stop" } : { exitId: "retry_after_check" }) }, line = JSON.stringify(event);
    await fs.appendFile(f.events, line + "\n");
    if (action === "exit") {
      const m = await read(path.join(f.callRoot, "meta.json")), at = now(); await write(path.join(f.callRoot, "meta.json"), { ...m, resolution: { exit: "retry_after_check", at } });
      const next = path.join(f.taskRoot, "calls", successor); await fs.mkdir(next); const preparedAt = now();
      await write(path.join(next, "meta.json"), { ...f.meta, callId: successor, status: "prepared", preparedAt, history: [{ status: "prepared", at: preparedAt }] });
    }
    const response = bytes({ accepted: action });
    return { control: { ...described, respondedAt: now(), status: 200, accepted: true,
      answer: { bytes: response.length, sha256: hash(response), openCall: { callId: action === "exit" ? successor : callId, stageId }, auto: action !== "stop" },
      operatorEvents: [{ ref: `${taskId}#${before + 1}`, task: taskId, line: before + 1, kind: event.kind, at: event.at, stageId,
        ...(action === "stop" ? { control: "stop" } : { exitId: "retry_after_check" }), lineSha256: hash(line) }] } };
  } });
}
async function authorization(f: Fixture, change?: (value: Json) => void) {
  const authorizedAt = now(), additionalDurationMs = 3600_000;
  const value: Json = { schemaVersion: protocol.AUTHORIZATION_SCHEMA, source: "direct-user", authorized: true, intent: "extend_time_and_continue_same_task",
    run: await ref(path.join(f.runDir, "run.json")), label, taskId, callId, originalConfigRef: f.configRef, originalOriginRef: await ref(f.originalOrigin),
    evidenceRefs: f.evidenceRefs, originalDeadlineAt: f.origin.deadlineAt, authorizedAt, verbatimUserReply: "Append time and finish this same task without asking again.",
    disclosedAuditGap: true, additionalDurationMs, newDeadlineAt: new Date(Math.max(Date.parse(authorizedAt), Date.parse(f.origin.deadlineAt)) + additionalDurationMs).toISOString(),
    resetRequestEpochLimits: false, providerOutcomeUnknown: true, passedUnattended: false };
  change?.(value); const file = path.join(f.root, "direct-human-authorization.json"); await write(file, value); return ref(file);
}
const prepare = async (f: Fixture, authorizationRef: Json) => protocol.prepareReservedUnstartedContinuation(await harness.loadRun(f.runDir), { label, authorizationRef, evidenceRefs: f.evidenceRefs });
const replay = async (f: Fixture) => {
  try { return await protocol.replayReservedUnstartedContinuation(await harness.loadRun(f.runDir), label); }
  catch (error) { return { eligibleContinuationOnly: false, problems: [String(error)] }; }
};
async function close(f: Fixture) {
  const value = { label, from: "dispatched", closedAt: now(), authorCopies: [], reason: "Synthetic infrastructure prepare failed; current Stop cancelled this unstarted reservation.",
    acceptanceLost: { lost: true, reasons: [{ code: "codex_closed_unsupported", detail: "Historical failure remains failed." }] } };
  const file = path.join(f.state, "closed.json"); await write(file, value);
  await append(f.runDir, { kind: "transition", req: label, from: "dispatched", to: "closed", epoch, evidence: { [`state/${label}/closed.json`]: (await ref(file)).sha256 } });
}
async function register(f: Fixture, a: Json, pending: "none" | "meta" | "record" = "none") {
  const p = await prepare(f, a), spec = protocol.reservedUnstartedRegistrationOf(p);
  if (pending !== "none") await fs.writeFile(path.join(f.state, protocol.META_NOW_NAME), spec.metaBytes);
  if (pending === "record") await fs.writeFile(path.join(f.state, protocol.RECORD_NAME), spec.recordBytes);
  await protocol.validateReservedUnstartedContinuationCandidate(await harness.loadRun(f.runDir), p.record, { metaBytes: spec.metaBytes });
  if (pending === "none") await fs.writeFile(path.join(f.state, protocol.META_NOW_NAME), spec.metaBytes);
  if (pending !== "record") await fs.writeFile(path.join(f.state, protocol.RECORD_NAME), spec.recordBytes);
  await append(f.runDir, { ...spec.recovery, epoch }); return p;
}

test("Reserved-unstarted proof retains claims and actual two earlier entries, never repairing failure or granting author", async t => {
  const f = await fixture(t); await control(f, "stop"); const a = await authorization(f), before = await prepare(f, a);
  assert.equal(before.record.originalClose, null); assert.deepEqual(before.proof.engineering.enteredLabels, earlier); assert.equal(before.proof.engineering.actualAuthorEntries, 2);
  assert.equal(before.proof.ephemeralPermitReusable, false); assert.equal(before.record.budget.originalDeadlineAt, f.origin.deadlineAt);
  await close(f); const originalClose = await fs.readFile(path.join(f.state, "closed.json")), originalClaim = await fs.readFile(path.join(f.state, "dispatch.claim.json"));
  const originalReservation = await fs.readFile(path.join(f.state, "codex.launch.claim.json")), oldAudit = await fs.readFile(f.auditFile), oldOrigin = await fs.readFile(f.originalOrigin);
  const prepared = await register(f, a); assert.equal(prepared.record.originalClose.acceptanceLost.lost, true);
  const result = await replay(f); assert.equal(result.eligibleContinuationOnly, true, result.problems?.join("; "));
  assert.equal(result.passedUnattended, false); assert.equal(result.authorMutationAuthorized, false); assert.equal(result.originalAcceptanceLost.lost, true);
  assert.equal(result.record.accounting.intakenRequests, 3); assert.equal(result.record.accounting.retainedClaims, 1); assert.equal(result.budget.maxRequests, 80);
  assert.equal((await ordinary.queuedCancellationEvidence(await harness.loadRun(f.runDir), label)).eligible, false);
  assert.deepEqual(await fs.readFile(path.join(f.state, "closed.json")), originalClose); assert.deepEqual(await fs.readFile(path.join(f.state, "dispatch.claim.json")), originalClaim);
  assert.deepEqual(await fs.readFile(path.join(f.state, "codex.launch.claim.json")), originalReservation); assert.deepEqual(await fs.readFile(f.auditFile), oldAudit); assert.deepEqual(await fs.readFile(f.originalOrigin), oldOrigin);
  await assert.rejects(fs.access(path.join(f.state, "codex-launch")), { code: "ENOENT" }); assert.equal((await harness.loadRun(f.runDir)).requests.get(label).claims, 1);
  await assert.rejects(prepare(f, a));
});
for (const pending of ["meta", "record"] as const) test(`Exact ${pending} pending registration survives without overwrite`, async t => {
  const f = await fixture(t); await control(f, "stop"); const a = await authorization(f); await close(f);
  await register(f, a, pending); assert.equal((await replay(f)).eligibleContinuationOnly, true);
});
test("Only a later accepted unique retry successor can advance old cancelled metadata", async t => {
  const f = await fixture(t); await control(f, "stop"); const a = await authorization(f); await close(f); await register(f, a);
  await control(f, "exit"); const result = await replay(f); assert.equal(result.eligibleContinuationOnly, true, result.problems?.join("; "));
  assert.equal(result.resumedContinuation.resolution.successor.callId, successor); assert.equal(result.authorMutationAuthorized, false);
  const next = path.join(f.taskRoot, "calls", successor, "meta.json"), meta = await read(next); await write(next, { ...meta, status: "sent" });
  assert.equal((await replay(f)).eligibleContinuationOnly, true); await write(next, { ...meta, stageId: "wrong" }); assert.equal((await replay(f)).eligibleContinuationOnly, false);
});
test("Expired added time retains historical record but cannot itself admit an author or new preparation", async t => {
  const f = await fixture(t); await control(f, "stop"); const a = await authorization(f); await close(f); const p = await register(f, a), originalNow = Date.now;
  Date.now = () => Date.parse(p.budget.deadlineAt) + 1;
  try { const result = await replay(f); assert.equal(result.eligibleContinuationOnly, true); assert.equal(result.continuationDeadlineExpired, true); assert.equal(result.authorMutationAuthorized, false); }
  finally { Date.now = originalNow; }
});
test("Expired added time refuses unregistered recovery preparation", async t => {
  const f = await fixture(t); await control(f, "stop"); const a = await authorization(f), value = await read(a.file), originalNow = Date.now;
  Date.now = () => Date.parse(value.newDeadlineAt) + 1; try { await assert.rejects(prepare(f, a)); } finally { Date.now = originalNow; }
});
for (const variant of ["hidden_state", "unknown_state", "launch_directory", "stdout", "partial", "native", "answer", "relay_partial", "hidden_relay", "packet_tamper", "claim_tamper", "reservation_tamper", "wrong_identity", "meta_growth", "before_meta_tamper", "ledger_after", "ledger_unknown", "ledger_hidden", "supervisor_tamper", "cleanup_tamper", "failure_tamper", "profile_tamper", "stop_intent_tamper", "stop_event_tamper", "missing_meta_snapshot", "record_tamper", "duplicate_recovery", "hidden_chain"] as const) {
  test(`Reserved recovery rejects ${variant} and preserves the original failed close`, async t => {
    const f = await fixture(t); await control(f, "stop"); const a = await authorization(f); await close(f); await register(f, a);
    const original = await fs.readFile(path.join(f.state, "closed.json"));
    if (["hidden_state", "unknown_state", "stdout", "partial", "native"].includes(variant)) await fs.writeFile(path.join(f.state, ({ hidden_state: ".hidden", unknown_state: "unknown.json", stdout: "stdout.jsonl", partial: "answer.partial", native: "author.jsonl" } as Json)[variant]), "synthetic forbidden bytes");
    if (variant === "launch_directory") await fs.mkdir(path.join(f.state, "codex-launch"));
    if (variant === "answer") await fs.writeFile(path.join(f.callRoot, "answer.txt"), "synthetic forbidden answer");
    if (["relay_partial", "hidden_relay"].includes(variant)) await fs.writeFile(path.join(f.runtime, "outbox", variant === "hidden_relay" ? ".resp-32.staging" : "resp-32.partial.txt"), "synthetic forbidden publication");
    if (variant === "packet_tamper") await fs.appendFile(path.join(f.runDir, "packets", label, "request.txt"), "tamper");
    if (variant === "claim_tamper") await write(path.join(f.state, "dispatch.claim.json"), { ...f.claim, token: "forged" });
    if (variant === "reservation_tamper") await write(path.join(f.state, "codex.launch.claim.json"), { ...f.reservation, claimToken: "forged" });
    if (["wrong_identity", "meta_growth"].includes(variant)) { const file = path.join(f.callRoot, "meta.json"), m = await read(file); await write(file, { ...m, ...(variant === "wrong_identity" ? { callId: successor } : { receipt: { forbidden: true } }) }); }
    if (variant === "before_meta_tamper") await fs.appendFile(f.evidenceRefs.beforeStop.metaRef.file, " ");
    if (variant === "ledger_after") await write(path.join(f.workerRoot, "000003-after.json"), { action: "native_author", req: label });
    if (["ledger_unknown", "ledger_hidden"].includes(variant)) await write(path.join(f.workerRoot, variant === "ledger_hidden" ? ".unknown" : "unknown.json"), { synthetic: true });
    if (variant === "supervisor_tamper") await fs.appendFile(f.resultFile, " ");
    if (variant === "cleanup_tamper") await fs.appendFile(f.cleanupFile, " ");
    if (variant === "failure_tamper") await write(f.auditFile, { passed: true });
    if (variant === "profile_tamper") await fs.appendFile(f.profileFile, " ");
    if (variant === "stop_intent_tamper") { const run = await harness.loadRun(f.runDir), stop = run.chain.find((row: Json) => row.control?.action === "stop"); await write(path.join(f.runDir, stop.control.intent), { synthetic: true }); }
    if (variant === "stop_event_tamper") await fs.writeFile(f.events, "\n");
    if (variant === "missing_meta_snapshot") await fs.unlink(path.join(f.state, protocol.META_NOW_NAME));
    if (variant === "record_tamper") { const file = path.join(f.state, protocol.RECORD_NAME), record = await read(file); await write(file, { ...record, passedUnattended: true }); }
    if (variant === "duplicate_recovery") { const run = await harness.loadRun(f.runDir), row = run.chain.find((r: Json) => r.action === protocol.ACTION); await append(f.runDir, { kind: "recovery", req: label, action: protocol.ACTION, continuation: row.continuation, evidence: row.evidence }); }
    if (variant === "hidden_chain") await write(path.join(f.runDir, "chain", ".hidden.json"), { synthetic: true });
    assert.equal((await replay(f)).eligibleContinuationOnly, false); assert.deepEqual(await fs.readFile(path.join(f.state, "closed.json")), original);
  });
}
for (const variant of ["not_authorized", "wrong_task", "wrong_call", "reset", "deadline_forged", "wrong_scope", "cleanup_unknown", "coordinator_reuse", "worker_reuse", "wrong_worker_config", "wrong_entry_count", "idle_uncleared", "earlier_author_unclean", "old_stop", "not_current_stop", "old_successor"] as const) {
  test(`Fresh proof refuses well-formed but inadmissible ${variant}`, async t => {
    const f = await fixture(t); await control(f, "stop");
    if (["cleanup_unknown", "coordinator_reuse", "worker_reuse"].includes(variant)) {
      const value = await read(f.cleanupFile); if (variant === "cleanup_unknown") value.cleanupConfirmed = null;
      if (variant === "coordinator_reuse") value.coordinator.absent = false; if (variant === "worker_reuse") value.worker.bornAt = new Date(Date.now() - 2000).toISOString();
      await write(f.cleanupFile, value); f.evidenceRefs.cleanupRef = await ref(f.cleanupFile);
    }
    if (["wrong_worker_config", "wrong_entry_count", "idle_uncleared"].includes(variant)) {
      const value = await read(f.resultFile); if (variant === "wrong_worker_config") value.workerFailure.configSha256 = "e".repeat(64);
      if (variant === "wrong_entry_count") value.workerFailure.authorEntries = value.lastWorkerTransport.authorEntries = 3;
      if (variant === "idle_uncleared") value.idleSleepGuard.clearConfirmed = false;
      await write(f.resultFile, value); f.evidenceRefs.supervisorResultRef = await ref(f.resultFile);
    }
    if (variant === "earlier_author_unclean") await write(path.join(f.runDir, "state", earlier[0], "codex-launch/completion.json"), { closeConfirmed: true, cleanupConfirmed: null });
    if (variant === "old_stop") { const value = await read(f.captureFile); value.completed = new Date(Date.now() + 1000).toISOString(); await write(f.captureFile, value); f.evidenceRefs.supervisorCaptureRef = await ref(f.captureFile); }
    if (variant === "not_current_stop") await write(path.join(f.taskRoot, "control.json"), { request: "resume", auto: true, modelId: model, requestLimit: 80 });
    if (variant === "old_successor") await control(f, "exit");
    const a = await authorization(f, value => {
      if (variant === "not_authorized") value.authorized = false; if (variant === "wrong_task") value.taskId += "x"; if (variant === "wrong_call") value.callId = successor;
      if (variant === "reset") value.resetRequestEpochLimits = true; if (variant === "deadline_forged") value.newDeadlineAt = new Date(Date.parse(value.newDeadlineAt) + 1).toISOString();
      if (variant === "wrong_scope") value.run.sha256 = "e".repeat(64);
    });
    await assert.rejects(prepare(f, a)); assert.equal((await replay(f)).eligibleContinuationOnly, false);
  });
}
test("Pending registration rejects changed author flags, charge counts, original failure and metadata bytes", async t => {
  const f = await fixture(t); await control(f, "stop"); const a = await authorization(f); await close(f); const p = await prepare(f, a);
  for (const mutate of [(r: Json) => { r.authorMutationAuthorized = true; }, (r: Json) => { r.accounting.intakenRequests = 0; }, (r: Json) => { r.originalClose.acceptanceLost.lost = false; }]) {
    const candidate = structuredClone(p.record); mutate(candidate); await assert.rejects(protocol.validateReservedUnstartedContinuationCandidate(await harness.loadRun(f.runDir), candidate, { metaBytes: p.metaBytes }));
  }
  await assert.rejects(protocol.validateReservedUnstartedContinuationCandidate(await harness.loadRun(f.runDir), p.record, { metaBytes: Buffer.from("wrong snapshot") }));
});

test("Host locked registry prechecks, appends a real failed close, registers once and replays its third category", async t => {
  const f = await fixture(t); await control(f, "stop"); const a = await authorization(f), originalClaim = await fs.readFile(path.join(f.state, "dispatch.claim.json")), oldAudit = await fs.readFile(f.auditFile);
  const result = await harness.recordReservedUnstartedContinuation(f.runDir, { epoch, req: label, authorizationRef: a, evidenceRefs: f.evidenceRefs });
  assert.equal(result.registered, true); assert.equal(result.passedUnattended, false); assert.equal(result.scientificRecordChanged, false);
  const run = await harness.loadRun(f.runDir), transitions = run.chain.filter((row: Json) => row.req === label && row.kind === "transition"), registrations = run.chain.filter((row: Json) => row.req === label && row.action === protocol.ACTION);
  assert.equal(transitions.length, 3); assert.equal(transitions[2].from, "dispatched"); assert.equal(transitions[2].to, "closed"); assert.equal(registrations.length, 1);
  assert.equal(transitions[2].seq + 1, registrations[0].seq); assert.equal(run.requests.get(label).claims, 1);
  const interruption = await harness.requestInterruptionEvidence(run, label); assert.equal(interruption.eligible, false);
  assert.equal(interruption.reservedUnstartedContinuation.passedUnattended, false); assert.equal(interruption.reservedUnstartedContinuation.eligibleContinuationOnly, true);
  const originalClose = await fs.readFile(path.join(f.state, "closed.json")), originalRecord = await fs.readFile(path.join(f.state, protocol.RECORD_NAME));
  const repeated = await harness.recordReservedUnstartedContinuation(f.runDir, { epoch, req: label, authorizationRef: a, evidenceRefs: f.evidenceRefs });
  assert.equal(repeated.alreadyRegistered, true); assert.equal((await harness.loadRun(f.runDir)).chain.length, run.chain.length);
  assert.deepEqual(await fs.readFile(path.join(f.state, "closed.json")), originalClose); assert.deepEqual(await fs.readFile(path.join(f.state, protocol.RECORD_NAME)), originalRecord);
  assert.deepEqual(await fs.readFile(path.join(f.state, "dispatch.claim.json")), originalClaim); assert.deepEqual(await fs.readFile(f.auditFile), oldAudit);
  await assert.rejects(fs.access(path.join(f.state, "codex-launch")), { code: "ENOENT" });
});
for (const pending of ["failed_close_only", "meta_only", "meta_and_record"] as const) test(`Host registry completes exact ${pending} crash residue without replacement`, async t => {
  const f = await fixture(t); await control(f, "stop"); const a = await authorization(f);
  if (pending === "failed_close_only") {
    await write(path.join(f.state, "closed.json"), { label, from: "dispatched", closedAt: now(), reason: "Synthetic truthful failed partial close", authorCopies: [],
      acceptanceLost: { lost: true, reasons: [{ code: "codex_closed_unsupported", detail: "Synthetic unchanged failure." }] } });
  } else {
    await close(f); const p = await prepare(f, a), spec = protocol.reservedUnstartedRegistrationOf(p);
    await fs.writeFile(path.join(f.state, protocol.META_NOW_NAME), spec.metaBytes);
    if (pending === "meta_and_record") await fs.writeFile(path.join(f.state, protocol.RECORD_NAME), spec.recordBytes);
  }
  const oldClose = await fs.readFile(path.join(f.state, "closed.json"));
  const result = await harness.recordReservedUnstartedContinuation(f.runDir, { epoch, req: label, authorizationRef: a, evidenceRefs: f.evidenceRefs });
  assert.equal(result.registered, true); assert.equal((await replay(f)).eligibleContinuationOnly, true);
  assert.deepEqual(await fs.readFile(path.join(f.state, "closed.json")), oldClose);
});
for (const variant of ["launch", "unknown", "wrong_authorization", "cleanup_unknown"] as const) test(`Host registry ${variant} precheck refuses without writing any close, proof or recovery`, async t => {
  const f = await fixture(t); await control(f, "stop");
  if (variant === "launch") await fs.mkdir(path.join(f.state, "codex-launch"));
  if (variant === "unknown") await write(path.join(f.state, ".unknown.json"), { synthetic: true });
  if (variant === "cleanup_unknown") { const c = await read(f.cleanupFile); c.cleanupConfirmed = null; await write(f.cleanupFile, c); f.evidenceRefs.cleanupRef = await ref(f.cleanupFile); }
  const a = await authorization(f, value => { if (variant === "wrong_authorization") value.callId = successor; }), run = await harness.loadRun(f.runDir);
  await assert.rejects(harness.recordReservedUnstartedContinuation(f.runDir, { epoch, req: label, authorizationRef: a, evidenceRefs: f.evidenceRefs }));
  assert.equal((await harness.loadRun(f.runDir)).chain.length, run.chain.length); assert.equal((await harness.loadRun(f.runDir)).requests.get(label).state, "dispatched");
  for (const file of ["closed.json", protocol.RECORD_NAME, protocol.META_NOW_NAME]) await assert.rejects(fs.access(path.join(f.state, file)), { code: "ENOENT" });
});
test("Host idempotent registry rejects a different authorization or evidence without mutation", async t => {
  const f = await fixture(t); await control(f, "stop"); const a = await authorization(f);
  await harness.recordReservedUnstartedContinuation(f.runDir, { epoch, req: label, authorizationRef: a, evidenceRefs: f.evidenceRefs });
  const run = await harness.loadRun(f.runDir), oldClose = await fs.readFile(path.join(f.state, "closed.json"));
  const other = path.join(f.root, "other-authority.json"); await fs.copyFile(a.file, other);
  await assert.rejects(harness.recordReservedUnstartedContinuation(f.runDir, { epoch, req: label, authorizationRef: await ref(other), evidenceRefs: f.evidenceRefs }));
  await assert.rejects(harness.recordReservedUnstartedContinuation(f.runDir, { epoch, req: label, authorizationRef: a, evidenceRefs: { ...f.evidenceRefs, workerBeforeRef: { ...f.evidenceRefs.workerBeforeRef, sha256: "e".repeat(64) } } }));
  assert.equal((await harness.loadRun(f.runDir)).chain.length, run.chain.length); assert.deepEqual(await fs.readFile(path.join(f.state, "closed.json")), oldClose);
});
test("Exact first begin witnesses the previous harness epoch and original completed worker-epoch entry", async t => {
  const f = await fixture(t, true); await control(f, "stop"); const a = await authorization(f);
  const preview = await prepare(f, a); assert.equal(preview.proof.engineering.originalMutationCalls, 1); assert.equal(preview.proof.engineering.actualAuthorEntries, 2);
  await harness.recordReservedUnstartedContinuation(f.runDir, { epoch, req: label, authorizationRef: a, evidenceRefs: f.evidenceRefs });
  assert.equal((await replay(f)).eligibleContinuationOnly, true);
});
for (const variant of ["begin_wrong_epoch", "begin_not_first", "begin_after_wrong_epoch", "begin_after_wrong_method", "begin_after_missing", "begin_takeover", "begin_inflight"] as const) {
  test(`First-begin exception refuses ${variant} before writing a close`, async t => {
    const f = await fixture(t, true); await control(f, "stop");
    const before = path.join(f.workerRoot, "000001-before.json"), after = path.join(f.workerRoot, "000001-after.json"), b = await read(before), aRow = await read(after);
    if (variant === "begin_wrong_epoch") { b.snapshot.epoch = epoch; await write(before, b); }
    if (variant === "begin_not_first") { const file = path.join(f.workerRoot, "000002-before.json"), value = await read(file); value.decision = { action: "begin", req: null }; value.snapshot.epoch = epoch - 1; await write(file, value); }
    if (variant === "begin_after_wrong_epoch") { aRow.originalResult.epoch = epoch + 1; await write(after, aRow); }
    if (variant === "begin_after_wrong_method") { aRow.originalMethod = "claim"; await write(after, aRow); }
    if (variant === "begin_after_missing") await fs.unlink(after);
    if (variant === "begin_takeover") { aRow.originalResult.takeover = true; await write(after, aRow); }
    if (variant === "begin_inflight") { aRow.originalResult.inFlight = [{ label: "unconfirmed" }]; await write(after, aRow); }
    const a = await authorization(f); await assert.rejects(harness.recordReservedUnstartedContinuation(f.runDir, { epoch, req: label, authorizationRef: a, evidenceRefs: f.evidenceRefs }));
    await assert.rejects(fs.access(path.join(f.state, "closed.json")), { code: "ENOENT" });
  });
}
test("Continuation admission consumes the exact replayed reserved record only after a fresh registered successor", async t => {
  const collectorFile = fileURLToPath(new URL("../../../output/lightweight-impl/M19-20261006/native-continuation-runtime-05/collector.mjs", import.meta.url));
  try { await fs.access(collectorFile); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") { t.skip("Current engineering collector is outside the source bundle"); return; } throw error; }
  const collector = await import(pathToFileURL(collectorFile).href), f = await fixture(t, true); await control(f, "stop"); const a = await authorization(f);
  await harness.recordReservedUnstartedContinuation(f.runDir, { epoch, req: label, authorizationRef: a, evidenceRefs: f.evidenceRefs });
  const identity = await read(path.join(f.state, "identity.json")), request = { label, state: "closed", taskId, callId, requestSha256: identity.prompt.sha256 };
  const before = await harness.requestInterruptionEvidence(await harness.loadRun(f.runDir), label);
  assert.equal(before.reservedUnstartedContinuation.eligibleContinuationOnly, true); assert.equal(collector.reservedUnstartedMayLeaveAdmission(request, before), false);
  await control(f, "exit");
  const actualReplay = await harness.requestInterruptionEvidence(await harness.loadRun(f.runDir), label);
  assert.equal(actualReplay.reservedUnstartedContinuation.eligibleContinuationOnly, true); assert.equal(collector.reservedUnstartedMayLeaveAdmission(request, actualReplay), true);
  const projected = collector.projectContinuationRequests([...earlier.map(label => ({ label, state: "audited" })), request], [actualReplay]);
  assert.equal(projected.rawRequestCount, 3); assert.equal(projected.admissionRequestCount, 2); assert.equal(projected.cancelledRequestCount, 1);
  assert.equal(projected.cancelledRequests[0].originalRequestCharged, true); assert.equal(projected.passedUnattended, false);
  for (const change of [(value: Json) => { value.reservedUnstartedContinuation.authorMutationAuthorized = true; },
    (value: Json) => { value.reservedUnstartedContinuation.classification = "retrospective_unclaimed_user_interruption"; },
    (value: Json) => { value.reservedUnstartedContinuation.proof.engineering.noTakeEntryOrAuthorLaunch = false; },
    (value: Json) => { value.reservedUnstartedContinuation.resumedContinuation.resolution.successor.stageId = "wrong-stage"; }]) {
    const modified = structuredClone(actualReplay); change(modified); assert.equal(collector.reservedUnstartedMayLeaveAdmission(request, modified), false);
  }
});
test("Exact engine in-flight Stop outcome bookkeeping is accepted without changing the original sent snapshot", async t => {
  const f = await fixture(t, true); await control(f, "stop");
  const file = path.join(f.callRoot, "meta.json"), meta = await read(file);
  await write(file, { ...meta, outcomeDetail: protocol.STANDARD_STOP_OUTCOME_DETAIL }); const a = await authorization(f);
  const original = await fs.readFile(f.evidenceRefs.beforeStop.metaRef.file);
  await harness.recordReservedUnstartedContinuation(f.runDir, { epoch, req: label, authorizationRef: a, evidenceRefs: f.evidenceRefs });
  assert.equal((await replay(f)).eligibleContinuationOnly, true); assert.deepEqual(await fs.readFile(f.evidenceRefs.beforeStop.metaRef.file), original);
});
for (const variant of ["arbitrary_stop_detail", "altered_standard_stop_detail", "unbounded_stop_ended_at", "extra_stop_field"] as const) test(`Standard engine Stop addition never permits ${variant}`, async t => {
  const f = await fixture(t, true); await control(f, "stop"); const file = path.join(f.callRoot, "meta.json"), meta = await read(file);
  if (variant === "arbitrary_stop_detail") meta.outcomeDetail = "Synthetic arbitrary outcome text";
  if (variant === "altered_standard_stop_detail") meta.outcomeDetail = protocol.STANDARD_STOP_OUTCOME_DETAIL + "tampered";
  if (variant === "unbounded_stop_ended_at") meta.endedAt = "2000-01-01T00:00:00.000Z";
  if (variant === "extra_stop_field") meta.extraStoppedEvidence = true;
  await write(file, meta); const a = await authorization(f);
  await assert.rejects(harness.recordReservedUnstartedContinuation(f.runDir, { epoch, req: label, authorizationRef: a, evidenceRefs: f.evidenceRefs }));
  await assert.rejects(fs.access(path.join(f.state, "closed.json")), { code: "ENOENT" });
});
test("A known observation filename without an owning before-entry remains an unknown worker artifact", async t => {
  const f = await fixture(t, true); await control(f, "stop");
  await write(path.join(f.workerRoot, "000005-observe-01-original-false.json"), { synthetic: true }); const a = await authorization(f);
  await assert.rejects(prepare(f, a), /unowned worker artifacts/);
  await assert.rejects(fs.access(path.join(f.state, "closed.json")), { code: "ENOENT" });
});
