// Synthetic offline fixtures only: no executable, API, service or scientific task is used.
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
const harness = await moduleOf("run.mjs"), adapter = await moduleOf("codexAuthor.mjs"), migration = await moduleOf("codexProfileTransition.mjs");
const protocol = await moduleOf("safeQueuedCancellation.mjs"), channel = await moduleOf("codexChannel.mjs"), packet = await moduleOf("packet.mjs"), reader = await moduleOf("codexPacketRead.mjs");
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- intentionally varied synthetic protocol records
type Json = Record<string, any>;
const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex"), instant = () => new Date().toISOString();
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const writeJson = (file: string, value: unknown) => fs.writeFile(file, bytes(value));
const readJson = async (file: string): Promise<Json> => JSON.parse(await fs.readFile(file, "utf8"));
const reference = async (file: string, sized = false) => { const value = await fs.readFile(file); return { file, ...(sized ? { bytes: value.length } : {}), sha256: hash(value) }; };
const model = "synthetic-model-1", window = 258400, relayModel = "blind-relay/synthetic-codex-exec";
const taskId = "lw-00000000-0000-4000-8000-000000000001", callId = "call-00000000-0000-4000-8000-000000000001";
const successorCallId = "call-00000000-0000-4000-8000-000000000002", stageId = "data_intake_validation", label = "req-0001", release = "d".repeat(64);
const message = (role: string, text: string, phase?: string): Json => ({ type: "response_item", payload: { type: "message", role, ...(phase ? { phase } : {}),
  content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] } });
const environment = (cwd: string) => `<environment_context>\n  <cwd>${cwd}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-04</current_date>\n  <timezone>UTC</timezone>\n  <filesystem><workspace_roots><root>${cwd}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;

// Uses the full native-channel validator, not a mocked qualified boolean.
async function qualification(root: string, executable: string, name: string, number: number, request: Buffer) {
  const instruction = await channel.loadCodexInstruction(), manifest = await packet.writePacket({ packetDir: path.join(root, `${name}-packet`), requestBytes: request, instruction });
  const manifestFile = path.join(root, `${name}-manifest.json`); await writeJson(manifestFile, manifest);
  const read = await reader.packetReader(manifest), now = instant(), answer = "Synthetic qualification completion.\n", thread = `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
  const records: Json[] = [
    { timestamp: now, type: "session_meta", payload: { id: thread, source: "exec", cwd: manifest.packetDir, cli_version: "synthetic-cli-1", base_instructions: { text: "Generic synthetic instruction." } } },
    { type: "turn_context", payload: { turn_id: "synthetic-turn", approval_policy: "never", sandbox_policy: { type: "read-only" }, model } },
    { type: "event_msg", payload: { type: "task_started", turn_id: "synthetic-turn", model_context_window: window } },
    message("developer", "Generic synthetic catalogue; no project instructions."), message("user", environment(manifest.packetDir)), message("user", channel.CODEX_SPAWN),
  ];
  for (const [index, file_name] of ["INSTRUCTION.txt", "INDEX.txt", ...manifest.parts.map((part: Json) => part.file)].entries()) {
    const call_id = `synthetic-read-${index}`;
    records.push({ type: "response_item", payload: { type: "function_call", name: reader.CODEX_READ_TOOL, call_id, arguments: JSON.stringify({ file_name }) } },
      { type: "response_item", payload: { type: "function_call_output", call_id, output: JSON.stringify({ content: [{ type: "text", text: JSON.stringify(await read({ file_name })) }] }) } });
  }
  records.push(message("assistant", answer, "final_answer"), { type: "event_msg", payload: { type: "task_complete", turn_id: "synthetic-turn", last_agent_message: answer } });
  const jsonl = (value: Json[]) => Buffer.from(value.map(item => JSON.stringify(item) + "\n").join("")), native = jsonl(records), stderr = Buffer.alloc(0);
  const stdout = jsonl([{ type: "thread.started", thread_id: thread }, { type: "item.completed", item: { id: "synthetic-final", type: "agent_message", text: answer } }, { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }]);
  const folder = path.join(root, name), sessions = path.join(root, "synthetic-sessions", "2026", "10", "04"); await fs.mkdir(folder); await fs.mkdir(sessions, { recursive: true });
  const nativeFile = path.join(sessions, `rollout-synthetic-${thread}.jsonl`); await fs.writeFile(nativeFile, native);
  const modelSelection = { policy:"codex-explicit-model-selection-v1", model };
  const launch = { schemaVersion: "lightweight-codex-launch-v1", startedAt: now, executable, executableSha256: hash(await fs.readFile(executable)),
    modelSelection, args: channel.codexArguments({ packetDir: manifest.packetDir, manifestFile, readerFile: path.join(blindRoot, "codexPacketRead.mjs"), modelSelection }), cwd: manifest.packetDir,
    manifestSha256: hash(await fs.readFile(manifestFile)), promptSha256: hash(channel.CODEX_SPAWN), timeoutMs: 1000 };
  await writeJson(path.join(folder, "launch.json"), launch); const launchSha256 = hash(await fs.readFile(path.join(folder, "launch.json")));
  const completion = { schemaVersion: "lightweight-codex-process-v1", passed: true, exitCode: 0, signal: null, startupError: null, timedOut: false,
    interrupted: null, outputLimitExceeded: false, stopReasons: [], closeConfirmed: true, cleanupConfirmed: true, logsComplete: true, cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [],
    pid: 777, rootIdentity: { pid: 777, parentPid: 1, creationTime: "123456" }, timeoutMs: 1000, cleanupGraceMs: 1000, elapsedMs: 1, maxOutputBytes: 32 * 1024 * 1024,
    observedBytes: { stdout: stdout.length, stderr: 0 }, capturedBytes: { stdout: stdout.length, stderr: 0 }, observedSha256: { stdout: hash(stdout), stderr: hash(stderr) },
    completedAt: now, launchSha256, stdoutSha256: hash(stdout), stderrSha256: hash(stderr) };
  await writeJson(path.join(folder, "completion.json"), completion); await fs.writeFile(path.join(folder, "stdout.jsonl"), stdout); await fs.writeFile(path.join(folder, "stderr.txt"), stderr);
  const audit = await channel.auditCodexChannel({ transcriptBytes: native, stdoutBytes: stdout, exitCode: 0, manifest, requireAllParts: true }); assert.equal(audit.passed, true, JSON.stringify(audit.findings));
  const auditFile = path.join(folder, "audit.json"); await writeJson(auditFile, { ...audit, nativeTranscript: nativeFile, launchSha256, completion });
  return { reference: { record: auditFile, sha256: hash(await fs.readFile(auditFile)) }, context: audit.context };
}
async function profile(root: string, name: string, base: number) {
  const executable = path.join(root, `${name}-never-launched.exe`); await fs.writeFile(executable, `${name}: synthetic placeholder only.\n`); const qualifications = [];
  for (let index = 1; index <= 3; index++) qualifications.push(await qualification(root, executable, `${name}-${index}`, base + index, Buffer.from("Synthetic generic qualification only.\n")));
  const file = path.join(root, `${name}-profile.json`), value = { schemaVersion: "lightweight-codex-profile-v1", executable, sessionsRoot: path.join(root, "synthetic-sessions"), authorModel: model,
    contextPin: qualifications[0].context, observedContextWindow: window, planningInputTokens: 210000, planningReserve: 48400, qualification: qualifications.map(item => item.reference) };
  await writeJson(file, value); return { value, executable, reference: await reference(file) };
}
async function appendSynthetic(runDir: string, record: Json) {
  const run = await harness.loadRun(runDir), seq = run.chain.length + 1, name = `${String(seq).padStart(6, "0")}.json`;
  const written = bytes({ schemaVersion: harness.CHAIN_SCHEMA, seq, at: instant(), previousSha256: run.lastSha256, ...record }); await fs.writeFile(path.join(runDir, "chain", name), written);
  await writeJson(path.join(runDir, "heads", name), { schemaVersion: "lightweight-blind-chain-head-v1", seq, sha256: hash(written) });
}
async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-cancel-profile-")); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const old = await profile(root, "old", 10), fresh = await profile(root, "new", 20), instance = path.join(root, "instance"), runtime = path.join(root, "relay"), runDir = path.join(root, "run");
  const tasksRoot = path.join(instance, "app-data", "lightweight", "tasks"), state = path.join(runDir, "state", label), engineCall = path.join(tasksRoot, taskId, "calls", callId), events = path.join(tasksRoot, taskId, "run", "events.jsonl");
  for (const dir of [state, engineCall, path.dirname(events), path.join(instance, ".lightweight-instance"), ...["chain", "heads", "coordinators"].map(name => path.join(runDir, name)), ...["inbox", "done", "outbox"].map(name => path.join(runtime, name))]) await fs.mkdir(dir, { recursive: true });
  await writeJson(path.join(instance, ".lightweight-instance", "deploy-record.json"), { release: { built: { fingerprint: release } } });
  const instruction = await channel.loadCodexInstruction(), request = Buffer.from("Synthetic exact current-stage engine request.\n");
  const config = { schemaVersion: harness.RUN_SCHEMA, harnessVersion: "synthetic-harness", createdAt: instant(), authorChannel: channel.CODEX_CHANNEL, authorModel: model, codexProfile: old.reference,
    mode: "offline", relayRuntime: runtime, relayOrigin: null, relayModel, tasksRoot, rotation: 5, chainHeads: true, stopGates: harness.STOP_GATES, transcriptRoots: [], deploymentChecksRequired: false,
    instruction: { version: instruction.version, sha256: instruction.sha256, spawnSha256: hash(channel.CODEX_SPAWN) } };
  await writeJson(path.join(runDir, "run.json"), config); await harness.beginEpoch(runDir, { label: "synthetic-original-coordinator" });
  const preparedAt = instant(), meta = { schemaVersion: "synthetic-call", callId, stageId, status: "sent", preparedAt, channel: "api", model: { id: relayModel }, releaseFingerprint: release,
    modelRole: "author", requestShape: "full", history: [{ status: "prepared", at: preparedAt }, { status: "sent", at: instant() }] };
  await writeJson(path.join(engineCall, "meta.json"), meta); await fs.writeFile(path.join(engineCall, "request.md"), request); await writeJson(path.join(engineCall, "inputs.json"), { synthetic: true });
  const manifest = await packet.writePacket({ packetDir: path.join(runDir, "packets", label), requestBytes: request, instruction }), relayRecord = { id: "1", receivedAt: instant(), relayModel, requestedModel: relayModel, request: { messages: [{ role: "user", content: request.toString() }] } };
  const relayFile = path.join(runtime, "inbox", "req-1.json"); await writeJson(relayFile, relayRecord);
  const identity = { label, queuedAt: instant(), prompt: { sha256: hash(request), bytes: request.length }, engine: { taskId, callId, stageId, requestMdSha256: hash(request), modelId: relayModel, statusAtIntake: "sent", channel: "api" },
    relay: { id: "1", requestName: "req-1.json", inboxFile: relayFile, inboxSha256: hash(await fs.readFile(relayFile)), receivedAt: relayRecord.receivedAt }, modelIdentity: { truthful: true }, identityKey: `${taskId}:${callId}:${hash(request)}` };
  await writeJson(path.join(state, "identity.json"), identity); await writeJson(path.join(state, "packet-manifest.json"), manifest); await fs.writeFile(path.join(state, "request.txt"), request);
  const evidence = Object.fromEntries(await Promise.all(["identity.json", "packet-manifest.json", "request.txt"].map(async name => [`state/${label}/${name}`, hash(await fs.readFile(path.join(state, name)))])));
  await appendSynthetic(runDir, { kind: "transition", req: label, from: null, to: "queued", epoch: 1, evidence });
  const stage = await qualification(root, fresh.executable, "actual-stage", 28, request), snapshot = path.join(root, "meta.snapshot.json"); await writeJson(snapshot, meta);
  const authorization = path.join(root, "authorization.json"); await writeJson(authorization, { schemaVersion: migration.CODEX_PROFILE_TRANSITION_AUTHORIZATION_SCHEMA, source: "direct-user", authorized: true, taskId, authorModel: model, oldProfile: old.reference, newProfile: fresh.reference });
  const run = await harness.loadRun(runDir), record = { schemaVersion: migration.CODEX_PROFILE_TRANSITION_SCHEMA, recordedAt: instant(), oldRun: await reference(path.join(runDir, "run.json")), oldProfile: old.reference, newProfile: fresh.reference,
    historyPrefix: migration.codexProfileHistoryPrefix(run), authorization: await reference(authorization), boundary: { label, taskId, callId, stageId, relayModel, releaseFingerprint: release,
      request: await reference(path.join(engineCall, "request.md"), true), inputs: await reference(path.join(engineCall, "inputs.json"), true), metaSnapshot: await reference(snapshot, true), engineMetaFile: path.join(engineCall, "meta.json") }, stageQualification: stage.reference };
  const candidate = path.join(root, "transition-candidate.json"); await writeJson(candidate, record);
  assert.equal((await harness.recordCodexProfileTransition(runDir, { epoch: 1, recordFile: candidate, recordSha256: hash(await fs.readFile(candidate)) })).registered, true);
  return { root, old, fresh, runDir, tasksRoot, runtime, state, engineCall, events, meta, record, prefix: run.chain, stage };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

async function control(f: Fixture, action: "pause" | "stop" | "resume" | "exit") {
  return harness.recordOperatorControl(f.runDir, { kind: action, note: `Synthetic original ${action} input`, perform: async (_run: Json, { intend }: Json) => {
    const before = (await fs.readFile(f.events, "utf8").catch(() => "")).split("\n").filter(Boolean).length, described = { action, task: taskId, req: label, method: "POST", path: `/api/v4/lightweight/tasks/${taskId}/${action}`,
      requestedAt: instant(), engineEventLinesBefore: before, ...(action === "exit" ? { body: { exitId: "retry_after_check" } } : {}) }; await intend(described);
    if (action === "stop") { const meta = await readJson(path.join(f.engineCall, "meta.json")), at = instant(); await writeJson(path.join(f.engineCall, "meta.json"), { ...meta, status: "sent_after_stop", history: [...meta.history, { status: "sent_after_stop", at }], endedAt: at, outcomeDetail: "Synthetic Stop; provider cancellation not confirmed." }); }
    const event = { at: instant(), kind: action === "exit" ? "exit" : "user_control", class: "user_action", stageId, ...(action === "exit" ? { exitId: "retry_after_check" } : { control: action }) }, line = JSON.stringify(event); await fs.appendFile(f.events, line + "\n");
    if (action === "exit") { const meta = await readJson(path.join(f.engineCall, "meta.json")); await writeJson(path.join(f.engineCall, "meta.json"), { ...meta, resolution: { exit: "retry_after_check", at: instant() } });
      const folder = path.join(f.tasksRoot, taskId, "calls", successorCallId), preparedAt = instant(); await fs.mkdir(folder); await writeJson(path.join(folder, "meta.json"), { ...f.meta, callId: successorCallId, status: "prepared", preparedAt, history: [{ status: "prepared", at: preparedAt }] }); }
    const openCall = { callId: action === "exit" ? successorCallId : callId, stageId }, answer = bytes({ engine: { openCall }, runConfig: { auto: action !== "stop" } });
    return { control: { ...described, respondedAt: instant(), status: 200, accepted: true, answer: { bytes: answer.length, sha256: hash(answer), openCall, auto: action !== "stop" }, operatorEvents: [{ ref: `${taskId}#${before + 1}`, task: taskId, line: before + 1, kind: event.kind, at: event.at, stageId, ...(action === "exit" ? { exitId: "retry_after_check" } : { control: action }), lineSha256: hash(line) }] } };
  } });
}
const replay = async (f: Fixture) => protocol.queuedCancellationEvidence(await harness.loadRun(f.runDir), label);

// Synthetic forgery before subsequent entries: the original evidence prefix stays unchanged.
async function forgeRegistration(f: Fixture, change: (record: Json, row: Json) => void) {
  const run = await harness.loadRun(f.runDir), row = structuredClone(run.chain.at(-1)), file = path.join(f.runDir, "state", "author-transition-000001.json"), record = await readJson(file);
  change(record, row); await writeJson(file, record); row.transition.sha256 = hash(await fs.readFile(file)); row.evidence[row.transition.file] = row.transition.sha256;
  const name = row.file; delete row.file; delete row.sha256; const written = bytes(row); await fs.writeFile(path.join(f.runDir, "chain", name), written);
  await writeJson(path.join(f.runDir, "heads", name), { schemaVersion: "lightweight-blind-chain-head-v1", seq: row.seq, sha256: hash(written) });
}

test("Queued cancellation profile transition: real registration, Pause, restart-read, close and Resume/retry retain all boundaries", async t => {
  const f = await fixture(t), originalRun = await fs.readFile(path.join(f.runDir, "run.json")), registered = await harness.loadRun(f.runDir);
  assert.equal((await adapter.replayRunCodexProfileTransition(registered)).stageQualified, true); await control(f, "pause"); await control(f, "stop");
  // Reload represents an interrupted/restarted process, without starting any service or author.
  assert.equal((await replay(f)).eligible, true); const originalMeta = await fs.readFile(path.join(f.engineCall, "meta.json"));
  const closed = await harness.closeRequest(f.runDir, { epoch: 1, req: label, reason: "Synthetic interruption after qualified non-author recovery" }); assert.equal(closed.interrupted, true); assert.equal(closed.acceptanceLost.lost, false);
  assert.deepEqual(await fs.readFile(path.join(f.state, protocol.QUEUED_CANCELLATION_META_COPY)), originalMeta); assert.equal((await replay(f)).eligible, true);
  const checkpoint = await harness.auditFinal(f.runDir, { write: false }); assert.equal(checkpoint.passed, false); assert.equal(checkpoint.conditions.noClosed, false);
  assert.equal(checkpoint.interruptedContinuationEligibility.eligible, true, JSON.stringify(checkpoint)); assert.equal(checkpoint.interruptedContinuationEligibility.passedUnattended, false);
  assert.equal(checkpoint.interruptedContinuationEligibility.requestAccounting.intakenRequests, 1); assert.equal(checkpoint.interruptedContinuationEligibility.requestAccounting.resetsRequestEpochOrDeadlineLimits, false);
  await control(f, "resume"); await control(f, "exit"); const continued = await replay(f); assert.equal(continued.eligible, true, JSON.stringify(continued));
  assert.equal(continued.resumedContinuation.resolution.successor.callId, successorCallId); assert.equal(continued.resumedContinuation.resolution.successor.originalRequestAnswered, false); assert.equal(continued.proof.engineCall.metaSha256, hash(originalMeta));
  assert.deepEqual((await harness.loadRun(f.runDir)).chain.slice(0, registered.chain.length), registered.chain); assert.deepEqual(await fs.readFile(path.join(f.runDir, "run.json")), originalRun);
  const final = await harness.auditFinal(f.runDir, { write: false }); assert.equal(final.passed, false); assert.equal(final.conditions.noClosed, false);
  // The successor is fresh but not yet intaken: its unmatched accounting must still stop the whole-run gate.
  assert.equal(final.conditions.engineCalls, false); assert.equal(final.interruptedContinuationEligibility.eligible, false); assert.equal(final.interruptedContinuationEligibility.passedUnattended, false);
  assert.equal(final.interruptedContinuationEligibility.requestAccounting.intakenRequests, 1); assert.equal(final.interruptedContinuationEligibility.requestAccounting.resetsRequestEpochOrDeadlineLimits, false);
});

test("Queued cancellation profile transition rejects forged, unqualified, wrong-bound, changed-profile and extra recovery evidence", async t => {
  for (const variant of ["unqualifiedStage", "genericStage", "incompleteNativeStage", "changedProfile", "changedExecutable", "wrongBoundary", "wrongPrefix", "unauthorized", "missingRegisteredFile", "wrongRegisteredHash", "wrongEvidence", "genericRecovery", "extraBogus", "dispatch", "reservation"] as const) await t.test(variant, async t => {
    const f = await fixture(t);
    if (variant === "wrongBoundary") await forgeRegistration(f, record => { record.boundary.label = "req-0002"; });
    if (variant === "wrongPrefix") await forgeRegistration(f, record => { record.historyPrefix.sha256 = "0".repeat(64); });
    if (variant === "genericStage") await forgeRegistration(f, record => { record.stageQualification = f.fresh.value.qualification[0]; });
    if (variant === "incompleteNativeStage") { const stage = await readJson(f.stage.reference.record), original = await fs.readFile(stage.nativeTranscript, "utf8");
      await fs.writeFile(stage.nativeTranscript, original.split("\n").filter(line => !line || JSON.parse(line).payload?.type !== "function_call").join("\n")); }
    if (variant === "unauthorized") await fs.appendFile(f.record.authorization.file, " ");
    if (variant === "unqualifiedStage") await fs.appendFile(f.stage.reference.record, " ");
    if (variant === "changedProfile") await fs.appendFile(f.fresh.reference.file, " ");
    if (variant === "changedExecutable") await fs.appendFile(f.fresh.executable, "changed synthetic executable\n");
    if (variant === "extraBogus" || variant === "genericRecovery") await appendSynthetic(f.runDir, { kind: "recovery", req: label, action: variant === "genericRecovery" ? "redispatch" : "bogus", epoch: 1 });
    if (variant === "dispatch") await appendSynthetic(f.runDir, { kind: "transition", req: label, from: "queued", to: "dispatched", epoch: 1 });
    if (variant === "reservation") await writeJson(path.join(f.state, "codex.launch.claim.json"), { synthetic: "reservation" });
    await control(f, "stop");
    if (variant === "missingRegisteredFile" || variant === "wrongRegisteredHash") { const run = await harness.loadRun(f.runDir);
      if (variant === "missingRegisteredFile") await fs.unlink(path.join(f.runDir, "state", "author-transition-000001.json"));
      else await fs.appendFile(path.join(f.runDir, "state", "author-transition-000001.json"), " ");
      assert.equal((await protocol.queuedCancellationEvidence(run, label)).eligible, false); await assert.rejects(harness.loadRun(f.runDir), { code: "CHAIN_INVALID" }); }
    else if (variant === "wrongEvidence") { const run = await harness.loadRun(f.runDir), changed = { ...run, chain: run.chain.map((row: Json) => row.action === "codex_profile_transition" ? { ...row, evidence: { ...row.evidence, "state/author-transition-000001.json": "0".repeat(64) } } : row) }; assert.equal((await protocol.queuedCancellationEvidence(changed, label)).eligible, false); }
    else assert.equal((await replay(f)).eligible, false, variant);
  });
});

test("Queued cancellation profile transition binds its actual disk row and intake/close order, not a caller assertion", async t => {
  const f = await fixture(t); await control(f, "stop"); await harness.closeRequest(f.runDir, { epoch: 1, req: label, reason: "Synthetic qualified close" });
  const run = await harness.loadRun(f.runDir), intake = run.chain.find((row: Json) => row.req === label && row.from === null), close = run.chain.find((row: Json) => row.req === label && row.to === "closed");
  for (const change of [{ reason: "forged assertion naming real chain hash" }, { seq: intake.seq }, { seq: close.seq }, { action: "bogus" }, { transition: { file: "state/other.json", sha256: "0".repeat(64) } }]) {
    const changed = { ...run, chain: run.chain.map((row: Json) => row.action === "codex_profile_transition" ? { ...row, ...change } : row) }; assert.equal((await protocol.queuedCancellationEvidence(changed, label)).eligible, false);
  }
});

test("Queued cancellation profile transition never repairs a historical unsupported close lacking immutable Stop snapshot", async t => {
  const f = await fixture(t); await control(f, "stop"); const lost = { lost: true, reasons: [{ code: "codex_closed_unsupported", detail: "Synthetic original failure retained." }] };
  await writeJson(path.join(f.state, "closed.json"), { label, from: "queued", reason: "Synthetic original unsupported close", authorCopies: [], acceptanceLost: lost });
  await appendSynthetic(f.runDir, { kind: "transition", req: label, from: "queued", to: "closed", epoch: 1, evidence: { [`state/${label}/closed.json`]: hash(await fs.readFile(path.join(f.state, "closed.json"))) } });
  const original = await fs.readFile(path.join(f.state, "closed.json")), proof = await replay(f); assert.equal(proof.eligible, false); assert.ok(proof.problems.includes("close has no immutable queued cancellation proof"));
  assert.deepEqual(await fs.readFile(path.join(f.state, "closed.json")), original); assert.equal((await harness.status(f.runDir)).stopGates.acceptanceLost.stopped, true);
});

test("Queued cancellation profile transition completes crash-left Stop snapshot without replacing it or erasing false final findings", async t => {
  const f = await fixture(t); await control(f, "stop"); const original = await fs.readFile(path.join(f.engineCall, "meta.json")); await fs.writeFile(path.join(f.state, protocol.QUEUED_CANCELLATION_META_COPY), original);
  const closed = await harness.closeRequest(f.runDir, { epoch: 1, req: label, reason: "Complete synthetic snapshot-before-close interruption" }); assert.equal(closed.interrupted, true); assert.equal((await replay(f)).eligible, true);
  assert.deepEqual(await fs.readFile(path.join(f.state, protocol.QUEUED_CANCELLATION_META_COPY)), original); assert.equal((await harness.auditFinal(f.runDir, { write: false })).passed, false);
});
