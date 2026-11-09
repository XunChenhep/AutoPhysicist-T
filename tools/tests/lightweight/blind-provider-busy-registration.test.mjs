// Production run-lock/registration integration over owned synthetic files only.
// No Native/process inventory, network, services, API or scientific fixtures.
import assert from "node:assert/strict";
import test from "node:test";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import * as harness from "../../lightweight/blind/run.mjs";
import * as channel from "../../lightweight/blind/codexChannel.mjs";
import { writePacket } from "../../lightweight/blind/packet.mjs";
import { directInputObservation } from "../../lightweight/blind/codexDirectInput.mjs";
import { DIRECT_INPUT_PROTOCOL as DIRECT } from "../../lightweight/blind/codexReadTransport.mjs";
import { CODEX_PROVIDER_BUSY_CAPACITY_MESSAGE as CAPACITY, CODEX_PROVIDER_BUSY_RETRY_DIRECTORY } from "../../lightweight/blind/codexProviderBusyRetry.mjs";

const TASK = "lw-11111111-1111-4111-8111-111111111111", CALL = "call-22222222-2222-4222-8222-222222222222";
const TURN = "33333333-3333-4333-8333-333333333333", RELEASE = "b".repeat(64), MODEL = "synthetic-provider-model", RELAY = "blind-relay/synthetic-provider-model";
const raw = value => Buffer.from(JSON.stringify(value) + "\n"), hash = value => createHash("sha256").update(value).digest("hex");
const read = async file => JSON.parse(await fs.readFile(file, "utf8"));
const write = async (file, value) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, Buffer.isBuffer(value) ? value : raw(value)); };
const jsonl = value => Buffer.from(value.map(row => JSON.stringify(row)).join("\n") + "\n");
const absent = file => fs.lstat(file).then(() => false, e => { if (e.code === "ENOENT") return true; throw e; });

async function registrationHarness(root) {
  // Exactly one test-only dependency seam in an owned temporary module. This
  // suite does NOT verify deployment/qualification/admission. Actual production
  // checks are unchanged; formal profile replay and every registration effect
  // remain the unmodified source. No patched module can escape this fixture.
  const sourceFile = fileURLToPath(new URL("../../lightweight/blind/run.mjs", import.meta.url));
  const source = await fs.readFile(sourceFile, "utf8"), imports = [];
  const relocated = source.replace(/(\bfrom\s*)(["'])(\.[^"']+)\2/g, (old, prefix, quote, spec) => {
    const replacement = prefix + JSON.stringify(pathToFileURL(path.resolve(path.dirname(sourceFile), spec)).href);
    imports.push({ old, replacement }); return replacement;
  });
  let restored = relocated;
  for (const item of imports.toReversed()) restored = restored.replace(item.replacement, item.old);
  assert.equal(restored, source, "only relative import relocation is permitted");
  assert.equal(relocated.split("codexDeploymentChecks,").length, 2, "exactly one named dependency is replaced");
  const replaced = relocated.replace("codexDeploymentChecks,", "codexDeploymentChecks as syntheticUnusedDeploymentChecks,");
  assert.equal(replaced.replace("codexDeploymentChecks as syntheticUnusedDeploymentChecks,", "codexDeploymentChecks,"), relocated);
  const seam = 'const codexDeploymentChecks = async () => Object.fromEntries(["instance","first-call","codex-qualification","codex-stage-selftest"].map(key => [key,{passed:true,syntheticTestOnly:true}]));\n';
  const file = path.join(root, "test-only-run.mjs"); await write(file, Buffer.from(seam + replaced));
  assert.equal(hash(await fs.readFile(sourceFile)), hash(source), "production source bytes are not modified");
  return import(pathToFileURL(file).href);
}

async function evidence(root, executable, recordDir, manifestFile, number, claimToken, busy = false) {
  const manifest = await read(manifestFile), prompt = await channel.codexPromptForManifest(manifest, DIRECT);
  const thread = "00000000-0000-4000-8000-" + String(number).padStart(12, "0"), at = new Date().toISOString();
  const filesystem = '<filesystem><workspace_roots><root>' + manifest.packetDir + '</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>';
  const env = "<environment_context>\n  <cwd>" + manifest.packetDir + "</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-01-01</current_date>\n  <timezone>UTC</timezone>\n  " + filesystem + "\n</environment_context>";
  const message = (role, text, phase) => ({ timestamp: at, type: "response_item", payload: { type: "message", role,
    ...(phase ? { phase } : {}), content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] } });
  const records = [{ timestamp: at, type: "session_meta", payload: { id: thread, source: "exec", cwd: manifest.packetDir,
    cli_version: "synthetic-provider-cli", base_instructions: { text: "Generic synthetic fixture base, never executed." } } },
  { timestamp: at, type: "event_msg", payload: { type: "task_started", turn_id: TURN, model_context_window: 258400 } },
  message("developer", "Generic synthetic fixture catalogue."), message("user", env),
  { timestamp: at, type: "world_state", payload: { full: true, state: { agents_md: {}, managed_developer_instructions: {}, persistent_mode: {},
    apps_instructions: false, plugins_instructions: false, context_window_guidance: "", model: MODEL, environments: { environments: {
      local: { cwd: manifest.packetDir, status: "available", shell: "powershell" } }, current_date: "2026-01-01", timezone: "UTC", filesystem } } } },
  { timestamp: at, type: "turn_context", payload: { turn_id: TURN, model: MODEL, cwd: manifest.packetDir,
    approval_policy: "never", sandbox_policy: { type: "read-only" }, summary: "none" } }, message("user", prompt)];
  const answer = "Synthetic qualification response only; not research.\n";
  if (busy) records.push({ timestamp: at, type: "event_msg", payload: { type: "token_count", info: null } },
    { timestamp: at, type: "event_msg", payload: { type: "task_complete", turn_id: TURN, last_agent_message: null,
      error: { message: CAPACITY, codex_error_info: "server_overloaded" } } });
  else records.push(message("assistant", answer, "final_answer"), { timestamp: at, type: "event_msg", payload: { type: "task_complete", turn_id: TURN, last_agent_message: answer } });
  const native = jsonl(records), stdout = jsonl(busy ? [{ type: "thread.started", thread_id: thread }, { type: "turn.started" },
    { type: "error", message: CAPACITY }, { type: "turn.failed", error: { message: CAPACITY } }]
    : [{ type: "thread.started", thread_id: thread }, { type: "item.completed", item: { id: "synthetic-final", type: "agent_message", text: answer } },
      { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }]);
  const stderr = Buffer.alloc(0), nativeFile = path.join(root, "sessions", "synthetic-" + thread + ".jsonl");
  await write(nativeFile, native); await fs.mkdir(recordDir, { recursive: true });
  const direct = directInputObservation(manifest, prompt); await write(path.join(recordDir, "direct-input.json"), direct);
  const modelSelection = { policy:"codex-explicit-model-selection-v1", model:MODEL };
  const launch = { schemaVersion: "lightweight-codex-launch-v1", startedAt: at, executable, executableSha256: hash(await fs.readFile(executable)), executableReadError: null, modelSelection,
    args: channel.codexArguments({ packetDir: manifest.packetDir, manifestFile, readerTransport: DIRECT, modelSelection }), cwd: manifest.packetDir,
    manifestFile, manifestSha256: hash(await fs.readFile(manifestFile)), promptSha256: hash(prompt), promptBytes: Buffer.byteLength(prompt), input: direct.input,
    directInputSha256: hash(await fs.readFile(path.join(recordDir, "direct-input.json"))), readerTransport: DIRECT, requireAllParts: true,
    timeoutMs: 1000, cleanupGraceMs: 1000, maxOutputBytes: 32 * 1024 * 1024, ...(claimToken ? { claimToken } : {}) };
  await write(path.join(recordDir, "launch.json"), launch);
  const completion = { schemaVersion: "lightweight-codex-process-v1", passed: !busy, pid: 100, rootIdentity: { pid: 100, parentPid: 99, creationTime: "134000000000000001" },
    exitCode: busy ? 1 : 0, signal: null, startupError: null, timedOut: false, interrupted: null, outputLimitExceeded: false, stopReasons: [],
    closeConfirmed: true, cleanupConfirmed: true, logsComplete: true, remainingOwned: [], unverifiedDescendantPids: [], cleanupErrors: [],
    startedAt: at, completedAt: at, elapsedMs: 0, timeoutMs: launch.timeoutMs, cleanupGraceMs: launch.cleanupGraceMs, maxOutputBytes: launch.maxOutputBytes,
    launchSha256: hash(await fs.readFile(path.join(recordDir, "launch.json"))), stdoutSha256: hash(stdout), stderrSha256: hash(stderr),
    capturedBytes: { stdout: stdout.length, stderr: 0 }, observedBytes: { stdout: stdout.length, stderr: 0 }, observedSha256: { stdout: hash(stdout), stderr: hash(stderr) },
    ...(claimToken ? { claimToken } : {}) };
  await write(path.join(recordDir, "stdout.jsonl"), stdout); await write(path.join(recordDir, "stderr.txt"), stderr); await write(path.join(recordDir, "completion.json"), completion);
  const audit = busy ? { schemaVersion: "lightweight-codex-launch-failed-v1", passed: false, findings: ["codex_launch_not_normally_completed"], completion,
    launchSha256: completion.launchSha256, nativeTranscript: null, stdout: { sha256: hash(stdout), exitCode: 1 }, recordDir }
    : { ...await channel.auditCodexChannel({ transcriptBytes: native, stdoutBytes: stdout, exitCode: 0, manifest, expectedPrompt: prompt, readerTransport: DIRECT }),
      nativeTranscript: nativeFile, launchSha256: completion.launchSha256, completion };
  assert.equal(audit.passed, !busy, JSON.stringify(audit.findings)); await write(path.join(recordDir, "audit.json"), audit);
  return { nativeFile, audit, reference: { record: path.join(recordDir, "audit.json"), sha256: hash(await fs.readFile(path.join(recordDir, "audit.json"))) } };
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "blind-provider-busy-registration-"));
  t.after(async () => { assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.equal(await fs.realpath(root), root); await fs.rm(root, { recursive: true }); });
  const executable = path.join(root, "synthetic-never-executed.txt"); await write(executable, Buffer.from("Synthetic placeholder only.\n"));
  const instruction = await channel.loadCodexInstruction(DIRECT), qualification = []; let pin;
  for (let n = 1; n <= 3; n++) {
    const manifest = await writePacket({ packetDir: path.join(root, "qualification-packet-" + n), requestBytes: Buffer.from("Synthetic qualification input.\n"), instruction });
    const file = path.join(root, "qualification-manifest-" + n + ".json"); await write(file, manifest);
    const q = await evidence(root, executable, path.join(root, "qualification-" + n), file, n); pin = q.audit.context; qualification.push(q.reference);
  }
  const profileFile = path.join(root, "profile.json"); await write(profileFile, { schemaVersion: "lightweight-codex-profile-v1", executable,
    sessionsRoot: path.join(root, "sessions"), authorModel: MODEL, readerTransport: DIRECT, contextPin: pin, observedContextWindow: 258400,
    planningInputTokens: 210000, planningReserve: 48400, qualification });
  const profileRef = { file: profileFile, sha256: hash(await fs.readFile(profileFile)) }, runtime = path.join(root, "relay"), tasksRoot = path.join(root, "tasks");
  const taskRoot = path.join(tasksRoot, TASK), callRoot = path.join(taskRoot, "calls", CALL), request = Buffer.from("Pure synthetic API request.\n");
  const at = new Date().toISOString();
  await write(path.join(callRoot, "request.md"), request);
  await write(path.join(callRoot, "meta.json"), { schemaVersion: 1, callId: CALL, stageId: "programming_plan", status: "sent", preparedAt: at,
    channel: "api", model: { id: RELAY }, releaseFingerprint: RELEASE, sentWith: { at, releaseFingerprint: RELEASE }, receipt: null });
  await write(path.join(taskRoot, "service", "timers", CALL + ".json"), { schemaVersion: 1, callId: CALL, startedAt: at,
    deadlineAt: new Date(Date.parse(at) + 5400000).toISOString(), timeoutMs: 5400000, endedAt: null, ended: null, extensions: [] });
  await write(path.join(taskRoot, "run", "state.json"), { openCall: { callId: CALL, stageId: "programming_plan" }, machine: { kind: "executing", activity: "model_call" } });
  await write(path.join(taskRoot, "control.json"), { auto: true, request: "none", modelId: RELAY, requestLimit: 24 });
  await write(path.join(runtime, "inbox", "req-1.json"), { id: "1", receivedAt: at, relayModel: RELAY, requestedModel: RELAY,
    request: { messages: [{ role: "user", content: request.toString() }] } });
  const runDir = path.join(root, "run");
  await harness.initRun(runDir, { relayRuntime: runtime, relayModel: RELAY, tasksRoot, authorChannel: channel.CODEX_CHANNEL,
    codexProfile: profileRef, stopGates: harness.STOP_GATES, requireDeploymentChecks: false });
  await harness.beginEpoch(runDir, { label: "Synthetic original coordinator" }); await harness.intake(runDir, { epoch: 1 });
  const claimed = await harness.claim(runDir, { epoch: 1, req: "req-0001" }), folder = path.join(runDir, "state", "req-0001"), recordDir = path.join(folder, "codex-launch");
  await harness.recordCodexLaunch(runDir, { epoch: 1, req: "req-0001", claimToken: claimed.spawn.claimToken, recordDir });
  const failure = await evidence(root, executable, recordDir, claimed.spawn.manifestFile, 4, claimed.spawn.claimToken, true);
  await assert.rejects(harness.publish(runDir, { epoch: 1, req: "req-0001", codexRecordDir: recordDir }), { code: "CODEX_LAUNCH_NOT_COMPLETED" });
  const authorityFile = path.join(root, "authority.json"); await write(authorityFile, { schemaVersion: "lightweight-codex-provider-busy-authority-v1", taskId: TASK,
    callId: CALL, label: "req-0001", maxRetries: 1, authorMutationAuthorized: false, passedUnattended: false, userInstruction: "Synthetic owner repair-and-continue authority." });
  const options = { epoch: 1, req: "req-0001", nativeFile: failure.nativeFile, authorityFile, authoritySha256: hash(await fs.readFile(authorityFile)) };
  const originalFiles = ["dispatch.claim.json", "codex.launch.claim.json", "codex.failure.json", "request.txt", "packet-manifest.json",
    ...["launch.json", "completion.json", "stdout.jsonl", "stderr.txt", "audit.json", "direct-input.json"].map(name => "codex-launch/" + name)];
  const original = Object.fromEntries(await Promise.all(originalFiles.map(async name => [name, hash(await fs.readFile(path.join(folder, name)))])));
  return { root, runDir, folder, options, original, taskRoot, callRoot, registrationHarness: await registrationHarness(root) };
}
async function preserved(f) {
  for (const [name, expected] of Object.entries(f.original)) assert.equal(hash(await fs.readFile(path.join(f.folder, name))), expected, name);
}

test("one production reservation preserves failure and replays without another launch grant", async t => {
  const f = await fixture(t), before = await harness.loadRun(f.runDir), result = await f.registrationHarness.recordCodexProviderBusyRetry(f.runDir, f.options);
  assert.equal(result.startAllowed, true); assert.equal(result.alreadyReserved, false); assert.notEqual(result.claimToken, (await read(path.join(f.folder, "dispatch.claim.json"))).token);
  assert.equal(result.proof.originalLaunchPassed, false); assert.equal(result.proof.accounting.providerCost, null);
  assert.equal(result.proof.accounting.retryPhysicalLaunchesReserved, 0, "the pure proof precedes actual registration");
  assert.equal(await absent(result.recordDir), true, "registration does not launch or create Native evidence");
  const run = await harness.loadRun(f.runDir); assert.equal(run.chain.length, before.chain.length + 1); assert.equal(run.requests.get("req-0001").claims, 1);
  const replay = await f.registrationHarness.replayCodexProviderBusyRetry(run, "req-0001"); assert.equal(replay.qualified, true); assert.equal(replay.passedUnattended, false);
  const repeated = await f.registrationHarness.recordCodexProviderBusyRetry(f.runDir, f.options); assert.equal(repeated.startAllowed, false); assert.equal(repeated.alreadyReserved, true);
  assert.equal((await harness.loadRun(f.runDir)).chain.length, run.chain.length); await preserved(f);
});
test("held production run lock refuses reservation without changing old evidence", async t => {
  const f = await fixture(t); await write(path.join(f.runDir, "lock"), { schemaVersion: "lightweight-blind-lock-v1", token: "synthetic-held", pid: process.pid, command: "synthetic", acquiredAt: new Date().toISOString() });
  await assert.rejects(f.registrationHarness.recordCodexProviderBusyRetry(f.runDir, f.options), { code: "RUN_LOCKED" });
  assert.equal(await absent(path.join(f.folder, "codex.provider-busy.retry.json")), true); await preserved(f);
});
test("orphan retry directory or reservation grants no replacement permit", async t => {
  for (const what of ["directory", "reservation"]) await t.test(what, async t => {
    const f = await fixture(t);
    if (what === "directory") await fs.mkdir(path.join(f.folder, CODEX_PROVIDER_BUSY_RETRY_DIRECTORY));
    else await write(path.join(f.folder, "codex.provider-busy.launch.claim.json"), { syntheticOrphan: true });
    await assert.rejects(f.registrationHarness.recordCodexProviderBusyRetry(f.runDir, f.options), { code: "CODEX_PROVIDER_BUSY_REGISTRATION_INVALID" });
    assert.equal(await absent(path.join(f.folder, "codex.provider-busy.retry.json")), true); await preserved(f);
  });
});
test("unchained registration cannot replay or manufacture a grant", async t => {
  const f = await fixture(t), result = await f.registrationHarness.recordCodexProviderBusyRetry(f.runDir, f.options), run = await harness.loadRun(f.runDir);
  const withoutProof = { ...run, chain: run.chain.filter(row => row.action !== "codex_provider_busy_retry_reserved") };
  await assert.rejects(f.registrationHarness.replayCodexProviderBusyRetry(withoutProof, "req-0001"), { code: "CODEX_PROVIDER_BUSY_REGISTRATION_INVALID" });
  assert.equal(await absent(result.recordDir), true); await preserved(f);
});
test("modified snapshots or original files invalidate replay; original completion remains failed", async t => {
  for (const what of ["snapshot", "original"]) await t.test(what, async t => {
    const f = await fixture(t); await f.registrationHarness.recordCodexProviderBusyRetry(f.runDir, f.options);
    const beforeChange = await harness.loadRun(f.runDir);
    const file = path.join(f.folder, what === "snapshot" ? "provider-busy-proof-0001/stdout.raw" : "codex-launch/stdout.jsonl");
    await fs.appendFile(file, " ");
    // The real reader refuses the changed chain evidence even before replay.
    await assert.rejects(harness.loadRun(f.runDir), { code: "CHAIN_INVALID" });
    // A caller retaining an earlier parsed run cannot bypass the replay fence.
    await assert.rejects(f.registrationHarness.replayCodexProviderBusyRetry(beforeChange, "req-0001"));
    assert.equal((await read(path.join(f.folder, "codex-launch/completion.json"))).passed, false);
  });
});
test("failed or partial retry cannot grant another reservation or revive the old author", async t => {
  const f = await fixture(t), result = await f.registrationHarness.recordCodexProviderBusyRetry(f.runDir, f.options);
  await write(path.join(result.recordDir, "completion.json"), { passed: false, timedOut: true });
  const replay = await f.registrationHarness.replayCodexProviderBusyRetry(await harness.loadRun(f.runDir), "req-0001"); assert.equal(replay.eligibleContinuationOnly, false);
  const repeated = await f.registrationHarness.recordCodexProviderBusyRetry(f.runDir, f.options); assert.equal(repeated.startAllowed, false);
  await assert.rejects(harness.publish(f.runDir, { epoch: 1, req: "req-0001", codexRecordDir: result.recordDir }));
  assert.equal(await absent(path.join(f.folder, "publish.receipt.json")), true); await preserved(f);
});
