// Constructed, non-research engineering records only. No Native, qualification,
// account, historical task, actual author answer or external service is accessed.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";
import * as common from "../../lightweight/blind/common.mjs";
import * as protocol from "../../lightweight/blind/relayFailure.mjs";
import * as codexAuthor from "../../lightweight/blind/codexAuthor.mjs";
import { CODEX_AUDIT_SCHEMA, readCodexRejectedTransportEvidence, readCodexFailedAuthorEvidence, readCodexAuthorEvidence } from "../../lightweight/blind/codexAuthor.mjs";
import { DIRECT_INPUT_PROTOCOL } from "../../lightweight/blind/codexReadTransport.mjs";
import { codexArguments, codexPromptForManifest, loadCodexInstruction, auditCodexChannel } from "../../lightweight/blind/codexChannel.mjs";
import { CODEX_MODEL_SELECTION_POLICY } from "../../lightweight/blind/codexModelSelection.mjs";
import { codexWindowPolicyForProfile, CODEX_FROZEN_WORKING_FLOOR_POLICY, CODEX_WINDOW_COMPATIBILITY_POLICY } from "../../lightweight/blind/codexWindowCompatibility.mjs";
import { directInputObservation } from "../../lightweight/blind/codexDirectInput.mjs";
import { writePacket } from "../../lightweight/blind/packet.mjs";
import { codexPublicationAuditRules } from "../../lightweight/blind/run.mjs";

const source = await fs.readFile(new URL("../../lightweight/blind/run.mjs", import.meta.url), "utf8");
const start = source.indexOf("async function notifyCodexFailureCommand("), end = source.indexOf("\nexport const notifyCodexFailure", start);
assert.ok(start >= 0 && end > start);
const command = ports => Function(...Object.keys(ports), `return (${source.slice(start, end)});`)(...Object.values(ports));
const autoSource = await fs.readFile(new URL("../../lightweight/blind/auto-codex.mjs", import.meta.url), "utf8");
const retainStart = autoSource.indexOf("    async retainFailure(req) {"), retainEnd = autoSource.indexOf("\n    // A rejected process audit", retainStart);
const publishStart = source.indexOf("async function publishCodexAuthor("), publishEnd = source.indexOf("\nasync function publishPreparedAnswer(", publishStart);
assert.ok(retainStart >= 0 && retainEnd > retainStart && publishStart >= 0 && publishEnd > publishStart);
const retainCommand = ports => Function(...Object.keys(ports), `return ({${autoSource.slice(retainStart, retainEnd)}}).retainFailure;`)(...Object.values(ports));
const publishCommand = ports => Function(...Object.keys(ports), `return (${source.slice(publishStart, publishEnd)});`)(...Object.values(ports));
const TOKEN = "00000000-0000-4000-8000-000000000009";

/** Uses the real metadata reader and real production command body; only stock
 * admission ports are synthetic. external binds a real neutral engine/relay call
 * without rewriting that call's state, control, timer or request. */
export async function unknownNotificationFixture(t, external = null) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "blind-unknown-neutral-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, "run"), req = "req-0001", folder = path.join(dir, "state", req);
  const relay = external?.relay ?? path.join(root, "relay"), tasks = external?.tasksRoot ?? path.join(root, "tasks");
  const taskId = external?.taskId ?? "lw-00000000-0000-4000-8000-000000000001";
  const callId = external?.callId ?? "call-00000000-0000-4000-8000-000000000001";
  const task = path.join(tasks, taskId), call = path.join(task, "calls", callId), stageId = external?.stageId ?? "synthetic_stage";
  const model = external?.model ?? "fixture-model", relayId = external?.relayId ?? "12345";
  for (const directory of [folder, call, path.join(task, "run"), path.join(task, "service/timers"), ...["inbox", "outbox", "done"].map(name => path.join(relay, name))])
    await fs.mkdir(directory, { recursive: true });
  const put = (file, value) => fs.writeFile(file, common.jsonBytes(value));
  const text = external?.text ?? "SYNTHETIC unknown-transport request, not research.\n";
  const inboxFile = path.join(relay, "inbox", `req-${relayId}.json`);
  if (!external) await put(inboxFile, { id: relayId, relayModel: model, requestedModel: model, request: { messages: [{ role: "user", content: text }] } });
  const artifact = await fs.readFile(inboxFile);
  const identity = { label: req, modelIdentity: { truthful: true }, identityKey: `${taskId}:${callId}:${common.sha256(text)}`,
    prompt: { sha256: common.sha256(text) }, relay: { id: relayId, requestName: `req-${relayId}.json`, inboxFile, inboxSha256: common.sha256(artifact) },
    engine: { taskId, callId, stageId } };
  await put(path.join(folder, "identity.json"), identity); await fs.writeFile(path.join(folder, "request.txt"), text);
  const meta = { callId, stageId, status: "sent", model: { id: model } };
  const state = { openCall: { callId }, position: { stageId }, machine: { kind: "executing", activity: "model_call" } };
  const ctl = { auto: true, request: "none" }, timer = { callId, ended: null, endedAt: null, deadlineAt: new Date(Date.now() + 60_000).toISOString() };
  const saveEngine = async () => { await fs.writeFile(path.join(call, "request.md"), text); await put(path.join(call, "meta.json"), meta);
    await put(path.join(task, "run/state.json"), state); await put(path.join(task, "control.json"), ctl);
    await put(path.join(task, "service/timers", `${callId}.json`), timer); };
  if (!external) await saveEngine();
  const recordDir = path.join(folder, "codex-launch"), manifestFile = path.join(folder, "packet-manifest.json"), packetDir = path.join(root, "packet");
  await fs.mkdir(recordDir); await fs.mkdir(packetDir);
  await put(manifestFile, { packetDir, request: { file: "DO-NOT-READ-scientific-body", sha256: common.sha256(text) } });
  const profile = { reference: { sha256: common.sha256("synthetic profile") }, executable: path.join(root, "never-run.exe"),
    authorModel: "synthetic-author-model", executableSha256: common.sha256("never executed"), readerTransport: DIRECT_INPUT_PROTOCOL, sessionsRoot: path.join(root, "DO-NOT-READ-native") };
  const claim = { token: TOKEN, prompt: "SYNTHETIC exact launch input, not research.\n" };
  const reservation = { schemaVersion: "lightweight-codex-launch-claim-v1", req, epoch: 1, recordDir, claimToken: TOKEN,
    reservedAt: "2026-10-16T00:00:00.000Z", promptSha256: common.sha256(claim.prompt), profileSha256: profile.reference.sha256 };
  const modelSelection = { policy: CODEX_MODEL_SELECTION_POLICY, model: profile.authorModel };
  const launch = { schemaVersion: "lightweight-codex-launch-v1", claimToken: TOKEN, startedAt: "2026-10-16T00:00:00.001Z",
    modelSelection, args: codexArguments({ packetDir, manifestFile, readerTransport: DIRECT_INPUT_PROTOCOL, modelSelection }),
    executable: profile.executable, executableSha256: profile.executableSha256, executableReadError: null,
    readerTransport: DIRECT_INPUT_PROTOCOL, cwd: packetDir, manifestFile, manifestSha256: common.sha256(await fs.readFile(manifestFile)),
    promptSha256: common.sha256(claim.prompt), timeoutMs: 60_000, cleanupGraceMs: 15_000, maxOutputBytes: 1024 * 1024 };
  // The observed M139 failure class, reconstructed neutrally: exit0 and close/
  // cleanup flags do not certify a process whose inventory evidence failed.
  const completion = { schemaVersion: "lightweight-codex-process-v1", passed: false, claimToken: TOKEN,
    pid: 777, rootIdentity: { pid: 777, parentPid: 1, creationTime: "123456" }, exitCode: 0, signal: null, startupError: null,
    startedAt: "2026-10-16T00:00:00.002Z", completedAt: "2026-10-16T00:00:00.030Z", elapsedMs: 28,
    timeoutMs: launch.timeoutMs, cleanupGraceMs: launch.cleanupGraceMs, maxOutputBytes: launch.maxOutputBytes,
    closeConfirmed: true, cleanupConfirmed: true, logsComplete: true, cleanupErrors: ["process_inventory_failed"],
    stopReasons: [], remainingOwned: [], unverifiedDescendantPids: [], timedOut: false, interrupted: null, outputLimitExceeded: false,
    inventoryVerification: { failures: 2, events: [{ reason: "process_helper_timeout", recoveredBy: null }] } };
  const saveProcess = async () => { await put(path.join(recordDir, "launch.json"), launch);
    completion.launchSha256 = common.sha256(await fs.readFile(path.join(recordDir, "launch.json")));
    await put(path.join(recordDir, "completion.json"), completion); };
  await saveProcess(); await put(path.join(folder, "codex.launch.claim.json"), reservation);
  await put(path.join(folder, "dispatch.claim.json"), claim);
  await put(path.join(folder, "codex.failure.json"), { schemaVersion: CODEX_AUDIT_SCHEMA, label: req, findingCodes: ["process_inventory_failed"], answerPublished: false });
  const run = { dir, config: { codexModelSelectionPolicy: CODEX_MODEL_SELECTION_POLICY,
    relayModel: model, relayRuntime: relay, relayOrigin: external?.origin ?? "http://127.0.0.1:1", tasksRoot: tasks }, latestEpoch: 1,
    requests: new Map([[req, { state: "dispatched", claims: 1 }]]), chain: [
      { action: "codex_launch_rejected", req, evidence: { [`state/${req}/codex.failure.json`]: common.sha256(await fs.readFile(path.join(folder, "codex.failure.json"))),
        [`state/${req}/codex-launch/launch.json`]: common.sha256(await fs.readFile(path.join(recordDir, "launch.json"))),
        [`state/${req}/codex-launch/completion.json`]: common.sha256(await fs.readFile(path.join(recordDir, "completion.json"))) } },
      { action: "codex_launch_reserved", evidence: { [`state/${req}/codex.launch.claim.json`]: common.sha256(await fs.readFile(path.join(folder, "codex.launch.claim.json"))) } }] };
  const proofArgs = { recordDir, manifestFile, profile, claim, reservation, retainedRejection: null };
  const refreshRejectionEvidence = async () => {
    const row = run.chain.findLast(record => record.action === "codex_launch_rejected");
    for (const [name, file] of [["codex.failure.json", path.join(folder, "codex.failure.json")], ["codex-launch/launch.json", path.join(recordDir, "launch.json")], ["codex-launch/completion.json", path.join(recordDir, "completion.json")]])
      row.evidence[`state/${req}/${name}`] = common.sha256(await fs.readFile(file));
    proofArgs.retainedRejection = { file: path.join(folder, "codex.failure.json"), label: req, sha256: row.evidence[`state/${req}/codex.failure.json`],
      launchSha256: row.evidence[`state/${req}/codex-launch/launch.json`], completionSha256: row.evidence[`state/${req}/codex-launch/completion.json`] };
  };
  await refreshRejectionEvidence();
  let appendCount = 0;
  const ports = { ...common, ...protocol, fs, path, randomUUID, readCodexRejectedTransportEvidence, readCodexFailedAuthorEvidence,
    loadRun: async () => run, requireEpoch: (_run, epoch) => assert.equal(epoch, 1), requestOf: (_run, label) => run.requests.get(label),
    stateDir: (parent, label) => path.join(parent, "state", label), isCodexRun: () => true,
    claims: async () => [{ value: claim }], loadRunCodexProfile: async () => profile,
    relayTargets: (_config, id) => ({ outbox: path.join(relay, "outbox", `resp-${id}.txt`), done: path.join(relay, "done", `resp-${id}.txt`) }),
    assertLive: async () => true, REQUEST_COPY: "request.txt",
    appendChain: async (_run, value) => { appendCount++; run.chain.push(value); },
    evidence: async (_run, keys) => Object.fromEntries(await Promise.all(keys.map(async key => [key, common.sha256(await fs.readFile(path.join(dir, key)))]))) };
  const notify = (extra = {}) => command(ports)(dir, { epoch: 1, req, outcomeUnknown: true, ...extra });
  return { root, dir, folder, relay, task, call, req, identity, meta, state, ctl, timer, put, saveEngine, ports, run, profile, claim, reservation,
    recordDir, manifestFile, launch, completion, saveProcess, refreshRejectionEvidence, notify, appends: () => appendCount,
    proofArgs, claimFile: path.join(folder, "publish.claim.json"),
    failureFile: path.join(relay, "outbox", protocol.relayFailureName(relayId)) };
}

/** Replay the production retention and publisher bodies against constructed
 * whole-input records. Only profile/run admission is synthetic; the channel,
 * window, identity, raw-file and rejection validators remain the real ones. */
async function closedRejectedChannelFixture(t) {
  const f = await unknownNotificationFixture(t), packetDir = path.join(f.root, "whole-input-packet");
  const manifest = await writePacket({ packetDir, requestBytes: await fs.readFile(path.join(f.folder, "request.txt")),
    instruction: await loadCodexInstruction(DIRECT_INPUT_PROTOCOL) });
  await f.put(f.manifestFile, manifest);
  f.claim.prompt = await codexPromptForManifest(manifest, DIRECT_INPUT_PROTOCOL);
  f.reservation.promptSha256 = common.sha256(f.claim.prompt);
  const thread = "00000000-0000-4000-8000-000000000031", turn = "00000000-0000-4000-8000-000000000032";
  const answer = "Neutral inventory total: five.\n", jsonl = rows => Buffer.from(rows.map(row => JSON.stringify(row)).join("\n") + "\n");
  const message = (role, text, phase = null) => ({ type: "response_item", payload: { type: "message", role,
    ...(phase ? { phase } : {}), content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] } });
  const environment = `<environment_context>\n  <cwd>${packetDir}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-16</current_date>\n  <timezone>Europe/Berlin</timezone>\n  <filesystem><workspace_roots><root>${packetDir}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;
  const native = jsonl([{ type: "session_meta", payload: { id: thread, source: "exec", cwd: packetDir, cli_version: "neutral-retention-build",
    base_instructions: { text: "Generic neutral system instructions." } } },
  { type: "turn_context", payload: { turn_id: turn, approval_policy: "never", sandbox_policy: { type: "read-only" }, model: f.profile.authorModel } },
  { type: "event_msg", payload: { type: "task_started", turn_id: turn, model_context_window: 300000 } },
  message("developer", "Generic neutral catalogue."), message("user", environment), message("user", f.claim.prompt),
  message("assistant", answer, "final_answer"), { type: "event_msg", payload: { type: "task_complete", turn_id: turn, last_agent_message: answer } }]);
  const stdout = jsonl([{ type: "thread.started", thread_id: thread }, { type: "turn.started" },
    { type: "neutral.unknown.record", note: "No capability or recovery exemption." },
    { type: "item.completed", item: { id: "neutral-final", type: "agent_message", text: answer } },
    { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }]), stderr = Buffer.alloc(0);
  const audit = await auditCodexChannel({ transcriptBytes: native, stdoutBytes: stdout, exitCode: 0, manifest,
    expectedPrompt: f.claim.prompt, readerTransport: DIRECT_INPUT_PROTOCOL, requireAllParts: true });
  assert.deepEqual(audit.findings, ["unknown_stdout_record"]);
  Object.assign(f.profile, { schemaVersion: "lightweight-codex-profile-v2", contextPin: audit.context, observedContextWindow: 475000,
    planningInputTokens: 210000, planningReserve: 48400, workingContextFloor: 258400, windowPolicy: CODEX_FROZEN_WORKING_FLOOR_POLICY,
    sessionsRoot: path.join(f.root, "synthetic-sessions") });
  const nativeFile = path.join(f.profile.sessionsRoot, "2026", "10", "16", `rollout-neutral-${thread}.jsonl`);
  await fs.mkdir(path.dirname(nativeFile), { recursive: true }); await fs.writeFile(nativeFile, native);
  await fs.writeFile(path.join(f.recordDir, "stdout.jsonl"), stdout); await fs.writeFile(path.join(f.recordDir, "stderr.txt"), stderr);
  const input = directInputObservation(manifest, f.claim.prompt); await f.put(path.join(f.recordDir, "direct-input.json"), input);
  Object.assign(f.launch, { args: codexArguments({ packetDir, manifestFile: f.manifestFile, readerTransport: DIRECT_INPUT_PROTOCOL, modelSelection: f.launch.modelSelection }),
    cwd: packetDir, manifestSha256: common.sha256(await fs.readFile(f.manifestFile)), promptSha256: common.sha256(f.claim.prompt),
    promptBytes: Buffer.byteLength(f.claim.prompt), input: input.input, directInputSha256: common.sha256(await fs.readFile(path.join(f.recordDir, "direct-input.json"))), requireAllParts: true });
  Object.assign(f.completion, { passed: true, cleanupErrors: [], capturedBytes: { stdout: stdout.length, stderr: 0 }, observedBytes: { stdout: stdout.length, stderr: 0 },
    observedSha256: { stdout: common.sha256(stdout), stderr: common.sha256(stderr) }, stdoutSha256: common.sha256(stdout), stderrSha256: common.sha256(stderr),
    inventoryVerification: { schemaVersion: "lightweight-codex-inventory-verification-v1", failureLimit: 3, attempts: 2, failures: 0,
      eventsTruncated: false, events: [], closeElapsedMs: 20, finalScan: { sequence: 2, phase: "cleanup", startedElapsedMs: 20, finishedElapsedMs: 28, closedAtStart: true } } });
  await f.saveProcess(); await f.put(path.join(f.recordDir, "audit.json"), { ...audit, nativeTranscript: nativeFile, launchSha256: f.completion.launchSha256 });
  await f.put(path.join(f.folder, "dispatch.claim.json"), f.claim); await f.put(path.join(f.folder, "codex.launch.claim.json"), f.reservation);
  f.run.chain = f.run.chain.filter(record => record.action !== "codex_launch_rejected");
  f.run.chain[0].evidence[`state/${f.req}/codex.launch.claim.json`] = common.sha256(await fs.readFile(path.join(f.folder, "codex.launch.claim.json")));
  await fs.unlink(path.join(f.folder, "codex.failure.json"));
  const publisher = publishCommand({ ...codexAuthor, ...f.ports, codexPublicationAuditRules, codexWindowPolicyForProfile,
    replayCodexProviderBusyRetry: async () => null, readOptionalJson: file => common.readJson(file).catch(error => { if (error.code === "ENOENT") return null; throw error; }) });
  const retain = retainCommand({ ...common, path, config: { run: f.dir, epoch: 1 }, loadRun: async () => f.run,
    loadRunCodexProfile: async () => f.profile, codexWindowPolicyForProfile, readCodexAuthorEvidence,
    absent: file => common.exists(file).then(value => !value), stopCode: error => error.code,
    need: (ok, code) => common.ensure(ok, `AUTO_CODEX_${code}`, "Neutral retention refused."),
    publish: (_dir, options) => publisher(f.run, options.req, options) });
  return { ...f, nativeFile, retain, windowPolicy: codexWindowPolicyForProfile(f.profile) };
}

test("unknown witness: exit0 plus failed inventory is negative metadata only, never a cleanup or scientific certificate", async t => {
  const f = await unknownNotificationFixture(t), opened = [];
  const original = fs.open.bind(fs);
  t.mock.method(fs, "open", async (file, ...args) => { opened.push(String(file)); return original(file, ...args); });
  const proof = await readCodexRejectedTransportEvidence(f.proofArgs);
  assert.equal(proof.failureKind, "rejected_author_outcome_unknown"); assert.equal(proof.normalCompletionEstablished, false);
  assert.equal(proof.cleanupEstablished, false); assert.equal(proof.providerNonProcessingEstablished, false); assert.equal(proof.answerMayBePublished, false);
  assert.deepEqual([...proof.files.keys()], ["launch.json", "completion.json"]);
  assert.ok(opened.length > 0); assert.ok(opened.every(file => [f.manifestFile, path.join(f.recordDir, "launch.json"), path.join(f.recordDir, "completion.json"), path.join(f.folder, "codex.failure.json")].includes(file)));
  for (const key of ["answer", "native", "transcript", "audit", "noResponseConfirmed"]) assert.equal(Object.hasOwn(proof, key), false);
  await assert.rejects(readCodexFailedAuthorEvidence(f.proofArgs), "the unchanged strict failed-process proof must not accept this unverified fixture");
});

test("unknown witness: fixed-base metadata binds source/copy without opening native, stdout or answers", async t => {
  for (const change of ["none", "missing-envelope", "copy", "source"]) await t.test(change, async t => {
    const f = await unknownNotificationFixture(t), base = Buffer.from("Neutral fixed base.\n");
    const original = path.join(f.root, "base-source.txt"), local = path.join(f.recordDir, "base-instructions.txt");
    await fs.writeFile(original, base); await fs.writeFile(local, base);
    f.profile.contextPin = { base:{ bytes:base.length, sha256:common.sha256(base) } };
    f.profile.baseInstructions = { policy:"codex-exact-qualified-base-instructions-v1", file:original, ...f.profile.contextPin.base };
    f.launch.baseInstructions = { ...f.profile.baseInstructions, file:local, source:f.profile.baseInstructions };
    f.launch.args = codexArguments({ packetDir:f.launch.cwd, manifestFile:f.manifestFile, readerTransport:DIRECT_INPUT_PROTOCOL,
      modelSelection:f.launch.modelSelection, baseInstructionsFile:local });
    if (change === "missing-envelope") delete f.launch.baseInstructions;
    await f.saveProcess(); await f.refreshRejectionEvidence();
    if (change === "copy") await fs.appendFile(local, "changed");
    if (change === "source") await fs.appendFile(original, "changed");
    if (change !== "none") await assert.rejects(readCodexRejectedTransportEvidence(f.proofArgs), error => /^CODEX_BASE_INSTRUCTIONS_/.test(error.code));
    else {
      const proof = await readCodexRejectedTransportEvidence(f.proofArgs);
      assert.equal(proof.failureKind, "rejected_author_outcome_unknown");
      assert.equal(common.sha256(proof.files.get("base-instructions.txt")), common.sha256(base));
      assert.equal(proof.cleanupEstablished, false);
    }
    for (const file of ["stdout.jsonl", "audit.json", "answer.txt"])
      assert.equal(await fs.stat(path.join(f.recordDir, file)).then(() => true, () => false), false);
  });
});

for (const mode of ["claim", "reservation", "profile", "manifest", "completion-claim", "completion-launch", "passed-not-boolean", "rejection", "request", "other-call", "answer", "relay-answer", "staging", "stop", "elapsed", "negative-drift", "separate-chain-record"]) {
  test(`unknown notification refuses ${mode} before acquiring the shared publication gate`, async t => {
    const f = await unknownNotificationFixture(t);
    if (mode === "claim") f.claim.token = randomUUID();
    else if (mode === "reservation") { f.reservation.claimToken = randomUUID(); await f.put(path.join(f.folder, "codex.launch.claim.json"), f.reservation); }
    else if (mode === "profile") f.profile.reference.sha256 = common.sha256("other profile");
    else if (mode === "manifest") await fs.appendFile(f.manifestFile, " ");
    else if (mode === "completion-claim") { f.completion.claimToken = randomUUID(); await f.saveProcess(); }
    else if (mode === "completion-launch") await f.put(path.join(f.recordDir, "completion.json"), { ...f.completion, launchSha256: common.sha256("foreign launch") });
    else if (mode === "passed-not-boolean") { f.completion.passed = null; await f.saveProcess(); await f.refreshRejectionEvidence(); }
    else if (mode === "rejection") await fs.appendFile(path.join(f.folder, "codex.failure.json"), " ");
    else if (mode === "request") await fs.appendFile(path.join(f.call, "request.md"), "changed source request");
    else if (mode === "other-call") { f.state.openCall.callId = "call-00000000-0000-4000-8000-000000000002"; await f.saveEngine(); }
    else if (mode === "answer") await fs.writeFile(path.join(f.folder, "answer.txt"), "SYNTHETIC potential answer, never read");
    else if (mode === "relay-answer") await fs.writeFile(path.join(f.relay, "outbox", `resp-${f.identity.relay.id}.txt`), "SYNTHETIC competing response");
    else if (mode === "staging") await fs.writeFile(path.join(f.relay, "outbox", ".blind-other.pending"), "SYNTHETIC unfinished publication");
    else if (mode === "elapsed") { f.completion.elapsedMs = f.launch.timeoutMs + f.launch.cleanupGraceMs + 1; await f.saveProcess(); await f.refreshRejectionEvidence(); }
    else if (mode === "negative-drift") { f.completion.cleanupErrors = ["another_negative_result"]; await f.saveProcess(); }
    else if (mode === "separate-chain-record") {
      const key = `state/${f.req}/codex-launch/completion.json`, hash = f.run.chain[0].evidence[key];
      delete f.run.chain[0].evidence[key]; f.run.chain.push({ action: "codex_launch_rejected", req: f.req, evidence: { [key]: hash } });
    }
    else { f.ctl.request = "stop"; await f.saveEngine(); }
    await assert.rejects(f.notify());
    assert.equal(await common.exists(f.claimFile), false); assert.equal(await common.exists(f.failureFile), false);
  });
}

test("unknown notification is an exact idempotent sidecar, not a resend, answer or strict failure certificate", async t => {
  const f = await unknownNotificationFixture(t);
  assert.deepEqual(await f.notify(), { notified: true, code: protocol.RELAY_UNKNOWN_CODE });
  const bytes = await fs.readFile(f.failureFile), claimBytes = await fs.readFile(f.claimFile), sidecar = JSON.parse(bytes);
  assert.equal(sidecar.schemaVersion, protocol.RELAY_UNKNOWN_SCHEMA); assert.equal(sidecar.binding.rejectionSha256, common.sha256(await fs.readFile(path.join(f.folder, "codex.failure.json"))));
  assert.equal(protocol.validFailureClaim(JSON.parse(claimBytes)), false); assert.equal(protocol.validUnknownClaim(JSON.parse(claimBytes)), true);
  assert.deepEqual(await f.notify(), { notified: true, alreadyNotified: true, code: protocol.RELAY_UNKNOWN_CODE });
  assert.deepEqual(await fs.readFile(f.failureFile), bytes); assert.deepEqual(await fs.readFile(f.claimFile), claimBytes); assert.equal(f.appends(), 1);
  const read = protocol.readRelayFailure({ outbox: path.join(f.relay, "outbox"), done: path.join(f.relay, "done"), id: f.identity.relay.id,
    model: f.run.config.relayModel, requestSha256: f.identity.relay.inboxSha256 });
  assert.equal(read.outcomeUnknown, true); assert.equal(read.conflict, false); assert.equal(read.code, protocol.RELAY_UNKNOWN_CODE);
  assert.match(protocol.relayFailureError(false, "outcome_unknown").error.message, /rejected by its audit/);
  assert.doesNotMatch(protocol.relayFailureError(false, "outcome_unknown").error.message, /terminated unsuccessfully/);
  assert.equal(await common.exists(path.join(f.folder, "answer.txt")), false);
  assert.equal(await common.exists(path.join(f.recordDir, "stdout.jsonl")), false, "scientific or partial output was not needed or invented");
});

test("unknown notification can close a channel-rejected attempt whose process record passed without overriding that fact", async t => {
  const f = await unknownNotificationFixture(t);
  f.completion.passed = true; f.completion.cleanupErrors = []; f.completion.inventoryVerification = { failures: 0, events: [] };
  await f.saveProcess(); await f.put(path.join(f.folder, "codex.failure.json"), { schemaVersion: CODEX_AUDIT_SCHEMA, label: f.req,
    findingCodes: ["synthetic_channel_unqualified"], answerPublished: false }); await f.refreshRejectionEvidence();
  const original = await fs.readFile(path.join(f.recordDir, "completion.json")), proof = await readCodexRejectedTransportEvidence(f.proofArgs);
  assert.equal(proof.completion.passed, true); assert.equal(proof.cleanupEstablished, false, "this proof does not certify or erase the process record's own facts");
  assert.deepEqual(await f.notify(), { notified: true, code: protocol.RELAY_UNKNOWN_CODE });
  assert.deepEqual(await fs.readFile(path.join(f.recordDir, "completion.json")), original); assert.equal(await common.exists(path.join(f.folder, "answer.txt")), false);
});

test("Auto retains a normally closed v2 channel rejection with its exact window policy, then notifies once", async t => {
  const f = await closedRejectedChannelFixture(t), files = ["launch.json", "completion.json", "stdout.jsonl", "stderr.txt", "audit.json"];
  const originals = new Map(await Promise.all(files.map(async name => [name, await fs.readFile(path.join(f.recordDir, name))])));
  const evidence = await readCodexAuthorEvidence({ ...f.proofArgs, windowPolicy: f.windowPolicy });
  assert.equal(evidence.completion.passed, true); assert.equal(evidence.audit.passed, false);
  assert.deepEqual(evidence.audit.findings, ["unknown_stdout_record"]);
  assert.equal(evidence.audit.windowCompatibility.compatible, true);
  assert.equal(evidence.audit.windowCompatibility.policy, CODEX_FROZEN_WORKING_FLOOR_POLICY);
  assert.deepEqual(await f.retain(f.req), { code: "CODEX_AUTHOR_UNQUALIFIED" });
  const rejectionFile = path.join(f.folder, "codex.failure.json"), rejection = await fs.readFile(rejectionFile);
  assert.deepEqual(JSON.parse(rejection).findingCodes, ["unknown_stdout_record"]);
  assert.equal(JSON.parse(rejection).windowCompatibility.policy, CODEX_FROZEN_WORKING_FLOOR_POLICY);
  assert.ok(f.run.chain.some(row => row.action === "codex_launch_rejected" && row.evidence[`state/${f.req}/codex.failure.json`] === common.sha256(rejection)));
  await f.refreshRejectionEvidence();
  assert.deepEqual(await f.notify(), { notified: true, code: protocol.RELAY_UNKNOWN_CODE });
  assert.deepEqual(await f.notify(), { notified: true, alreadyNotified: true, code: protocol.RELAY_UNKNOWN_CODE });
  assert.deepEqual(await fs.readFile(rejectionFile), rejection);
  for (const [name, bytes] of originals) assert.deepEqual(await fs.readFile(path.join(f.recordDir, name)), bytes);
  assert.equal(await common.exists(path.join(f.folder, "answer.txt")), false);
  assert.equal(await common.exists(path.join(f.folder, "extraction.json")), false);
});

test("Auto retention does not relax v2 policy, launch identity or native source path validation", async t => {
  const f = await closedRejectedChannelFixture(t);
  for (const windowPolicy of [null, CODEX_WINDOW_COMPATIBILITY_POLICY, "unknown-window-policy"])
    await assert.rejects(readCodexAuthorEvidence({ ...f.proofArgs, windowPolicy }), { code: "CODEX_WINDOW_POLICY_INVALID" });
  await assert.rejects(readCodexAuthorEvidence({ ...f.proofArgs, windowPolicy: f.windowPolicy,
    claim: { ...f.claim, token: randomUUID() } }), { code: "CODEX_LAUNCH_UNBOUND" });
  await assert.rejects(readCodexAuthorEvidence({ ...f.proofArgs, windowPolicy: f.windowPolicy,
    profile: { ...f.profile, sessionsRoot: path.join(f.root, "different-sessions") } }), { code: "CODEX_NATIVE_UNBOUND" });
  await f.put(path.join(f.folder, "dispatch.claim.json"), { ...f.claim, token: randomUUID() });
  await assert.rejects(f.retain(f.req), { code: "CODEX_LAUNCH_UNBOUND" });
  await f.put(path.join(f.folder, "dispatch.claim.json"), f.claim);
  const sessionsRoot = f.profile.sessionsRoot;
  f.profile.sessionsRoot = path.join(f.root, "different-sessions");
  await assert.rejects(f.retain(f.req), { code: "CODEX_NATIVE_UNBOUND" });
  f.profile.sessionsRoot = sessionsRoot;
  f.profile.windowPolicy = "unknown-window-policy";
  await assert.rejects(f.retain(f.req), TypeError);
  assert.equal(await common.exists(path.join(f.folder, "codex.failure.json")), false);
  assert.equal(await common.exists(f.failureFile), false);
});

test("unknown notification concurrent publishers have one wx winner and do not overwrite another request", async t => {
  const f = await unknownNotificationFixture(t), other = path.join(f.relay, "outbox", "resp-99999.txt");
  await fs.writeFile(other, "SYNTHETIC unrelated answer, do not read or change");
  const results = await Promise.allSettled([f.notify(), f.notify()]);
  assert.equal(results.filter(row => row.status === "fulfilled").length, 1); assert.equal(results.filter(row => row.status === "rejected").length, 1);
  assert.equal(f.appends(), 1); assert.equal(await fs.readFile(other, "utf8"), "SYNTHETIC unrelated answer, do not read or change");
});

test("unknown notification does not steal an answer race or overwrite a crash-uncertain gate", async t => {
  const f = await unknownNotificationFixture(t), write = f.ports.writeJsonExclusive;
  f.ports.writeJsonExclusive = async (file, value) => { await write(file, value); if (file === f.claimFile) await fs.writeFile(path.join(f.folder, "answer.txt"), "SYNTHETIC raced answer"); };
  await assert.rejects(f.notify(), error => error.code === "PUBLICATION_OUTCOME_UNKNOWN");
  assert.equal(await common.exists(f.claimFile), true); assert.equal(await common.exists(f.failureFile), false);
  assert.equal(await fs.readFile(path.join(f.folder, "answer.txt"), "utf8"), "SYNTHETIC raced answer");
  await assert.rejects(f.notify(), error => error.code === "TERMINAL_PUBLICATION_CLAIMED");
});

test("unknown notification rechecks exact negative metadata after its publication claim", async t => {
  const f = await unknownNotificationFixture(t), write = f.ports.writeJsonExclusive;
  f.ports.writeJsonExclusive = async (file, value) => { await write(file, value); if (file === f.claimFile) await f.put(path.join(f.recordDir, "completion.json"), { ...f.completion, claimToken: randomUUID() }); };
  await assert.rejects(f.notify()); assert.equal(await common.exists(f.claimFile), true); assert.equal(await common.exists(f.failureFile), false);
});

for (const mode of ["dispatch", "reservation", "same-claim-negative-drift"]) test(`unknown notification refuses post-claim ${mode} drift and retains the original gate`, async t => {
  const f = await unknownNotificationFixture(t), write = f.ports.writeJsonExclusive;
  f.ports.writeJsonExclusive = async (file, value) => {
    await write(file, value);
    if (file !== f.claimFile) return;
    if (mode === "dispatch") await f.put(path.join(f.folder, "dispatch.claim.json"), { ...f.claim, token: randomUUID() });
    else if (mode === "reservation") await f.put(path.join(f.folder, "codex.launch.claim.json"), { ...f.reservation, reservedAt: "2026-10-16T00:00:00.001Z" });
    else { f.completion.cleanupErrors = ["synthetic_changed_negative"]; await f.saveProcess(); }
  };
  await assert.rejects(f.notify()); assert.equal(await common.exists(f.claimFile), true); assert.equal(await common.exists(f.failureFile), false);
});

test("unknown relay sidecar rejects a forged claim or mismatched source and exposes an answer conflict without accepting either", async t => {
  const f = await unknownNotificationFixture(t); await f.notify();
  const options = { outbox: path.join(f.relay, "outbox"), done: path.join(f.relay, "done"), id: f.identity.relay.id,
    model: f.run.config.relayModel, requestSha256: f.identity.relay.inboxSha256 };
  assert.equal(protocol.readRelayFailure({ ...options, requestSha256: common.sha256("other original request") }), null);
  assert.equal(protocol.readRelayFailure({ ...options, id: "99999" }), null);
  assert.equal(protocol.readRelayFailure({ ...options, model: "other-model" }), null);
  const original = await fs.readFile(f.claimFile);
  await f.put(f.claimFile, { ...JSON.parse(original), token: randomUUID() }); assert.equal(protocol.readRelayFailure(options), null);
  await fs.writeFile(f.claimFile, original);
  await fs.writeFile(path.join(f.relay, "outbox", `resp-${f.identity.relay.id}.txt`), "SYNTHETIC competing answer must be preserved");
  assert.equal(protocol.readRelayFailure(options).conflict, true);
  await assert.rejects(f.notify(), error => error.code === "TERMINAL_PUBLICATION_CLAIMED");
  assert.equal(await fs.readFile(path.join(f.relay, "outbox", `resp-${f.identity.relay.id}.txt`), "utf8"), "SYNTHETIC competing answer must be preserved");
});
