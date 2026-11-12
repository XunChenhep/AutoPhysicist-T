// Synthetic offline native-channel evidence only. No executable is launched and no live task is read.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tempDirectory } from "./helpers/taskFixture.js";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const moduleOf = (name: string) => import(pathToFileURL(path.join(blindRoot, name)).href);
const harness = await moduleOf("run.mjs"), adapter = await moduleOf("codexAuthor.mjs"), migration = await moduleOf("codexProfileTransition.mjs");
const channel = await moduleOf("codexChannel.mjs"), packet = await moduleOf("packet.mjs"), reader = await moduleOf("codexPacketRead.mjs");
const transport = await moduleOf("codexReadTransport.mjs"), capacity = await moduleOf("codexCapacity.mjs");
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- deliberately varied synthetic protocol records
type Json = Record<string, any>;
const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const writeJson = (file: string, value: unknown) => fs.writeFile(file, bytes(value));
const readJson = async (file: string): Promise<Json> => JSON.parse(await fs.readFile(file, "utf8"));
const reference = async (file: string, sized = false) => {
  const value = await fs.readFile(file); return { file, ...(sized ? { bytes: value.length } : {}), sha256: hash(value) };
};
const model = "synthetic-model-1", window = 258400, relayModel = "blind-relay/synthetic-codex-exec";
const taskId = "lw-00000000-0000-4000-8000-000000000001", callId = "call-00000000-0000-4000-8000-000000000002";
const stageId = "data_intake_validation", release = "d".repeat(64), label = "req-0002";
const message = (role: string, text: string, phase?: string): Json => ({ type: "response_item", payload: { type: "message", role,
  ...(phase ? { phase } : {}), content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] } });
const environment = (cwd: string) => `<environment_context>\n  <cwd>${cwd}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-04</current_date>\n  <timezone>UTC</timezone>\n  <filesystem><workspace_roots><root>${cwd}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;

async function qualification(root: string, executable: string, name: string, threadNumber: number, request: Buffer,
  readerTransport = transport.LEGACY_READ_PROTOCOL) {
  const instruction = await channel.loadCodexInstruction(), manifest = await packet.writePacket({ packetDir: path.join(root, `${name}-packet`), requestBytes: request, instruction });
  const manifestFile = path.join(root, `${name}-manifest.json`); await writeJson(manifestFile, manifest);
  const read = await reader.packetReader(manifest), now = new Date().toISOString(), answer = "Synthetic qualification completion.\n";
  const prompt = channel.codexSpawnForTransport(readerTransport);
  const thread = `00000000-0000-4000-8000-${String(threadNumber).padStart(12, "0")}`;
  const records: Json[] = [
    { timestamp: now, type: "session_meta", payload: { id: thread, source: "exec", cwd: manifest.packetDir, cli_version: "synthetic-cli-1", base_instructions: { text: "Generic synthetic instruction." } } },
    { type: "turn_context", payload: { turn_id: "synthetic-turn", approval_policy: "never", sandbox_policy: { type: "read-only" }, model } },
    { type: "event_msg", payload: { type: "task_started", turn_id: "synthetic-turn", model_context_window: window } },
    message("developer", "Generic synthetic catalogue; no project instructions."), message("user", environment(manifest.packetDir)), message("user", prompt),
  ];
  for (const [index, file_name] of ["INSTRUCTION.txt", "INDEX.txt", ...manifest.parts.map((part: Json) => part.file)].entries()) {
    const call_id = `synthetic-read-${index}`;
    if (readerTransport === transport.TEXT_READ_PROTOCOL) records.push(
      { type: "response_item", payload: { type: "custom_tool_call", name: "exec", status: "completed", call_id, input: transport.readBridgeCode(file_name, readerTransport) } },
      { type: "response_item", payload: { type: "custom_tool_call_output", call_id, output: [
        { type: "input_text", text: "Script completed\nWall time 0.01 seconds\nOutput:\n" },
        { type: "input_text", text: transport.serializeReadBody(await read({ file_name }), readerTransport) },
      ] } });
    else records.push({ type: "response_item", payload: { type: "function_call", name: reader.CODEX_READ_TOOL, call_id, arguments: JSON.stringify({ file_name }) } },
      { type: "response_item", payload: { type: "function_call_output", call_id, output: JSON.stringify({ content: [{ type: "text", text: JSON.stringify(await read({ file_name })) }] }) } });
  }
  records.push(message("assistant", answer, "final_answer"), { type: "event_msg", payload: { type: "task_complete", turn_id: "synthetic-turn", last_agent_message: answer } });
  const jsonl = (value: Json[]) => Buffer.from(value.map(item => JSON.stringify(item) + "\n").join(""));
  const native = jsonl(records), stdout = jsonl([{ type: "thread.started", thread_id: thread }, { type: "item.completed", item: { id: "synthetic-final", type: "agent_message", text: answer } },
    { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }]), stderr = Buffer.alloc(0);
  const folder = path.join(root, name), sessions = path.join(root, "synthetic-sessions", "2026", "10", "04");
  await fs.mkdir(folder); await fs.mkdir(sessions, { recursive: true });
  const readCost = readerTransport === transport.TEXT_READ_PROTOCOL ? capacity.inspectCodexReadCapacity({ requestBytes: request, instruction, protocol: readerTransport }) : null;
  if (readCost) await writeJson(path.join(folder, "capacity.json"), readCost);
  const nativeFile = path.join(sessions, `rollout-synthetic-${thread}.jsonl`); await fs.writeFile(nativeFile, native);
  const modelSelection = { policy:"codex-explicit-model-selection-v1", model };
  const launch = { schemaVersion: "lightweight-codex-launch-v1", startedAt: now, executable, executableSha256: hash(await fs.readFile(executable)),
    modelSelection, args: channel.codexArguments({ packetDir: manifest.packetDir, manifestFile, readerFile: path.join(blindRoot, "codexPacketRead.mjs"), modelSelection }),
    cwd: manifest.packetDir, manifestSha256: hash(await fs.readFile(manifestFile)), promptSha256: hash(prompt), timeoutMs: 1000,
    ...(readCost ? { readerTransport, capacitySha256: hash(await fs.readFile(path.join(folder, "capacity.json"))) } : {}) };
  await writeJson(path.join(folder, "launch.json"), launch);
  const launchSha256 = hash(await fs.readFile(path.join(folder, "launch.json")));
  const completion = { schemaVersion: "lightweight-codex-process-v1", passed: true, exitCode: 0, signal: null, startupError: null, timedOut: false,
    interrupted: null, outputLimitExceeded: false, stopReasons: [], closeConfirmed: true, cleanupConfirmed: true, logsComplete: true,
    cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [], pid: 777, rootIdentity: { pid: 777, parentPid: 1, creationTime: "123456" },
    timeoutMs: 1000, cleanupGraceMs: 1000, elapsedMs: 1, maxOutputBytes: 32 * 1024 * 1024, observedBytes: { stdout: stdout.length, stderr: 0 },
    capturedBytes: { stdout: stdout.length, stderr: 0 }, observedSha256: { stdout: hash(stdout), stderr: hash(stderr) }, completedAt: now,
    launchSha256, stdoutSha256: hash(stdout), stderrSha256: hash(stderr) };
  await writeJson(path.join(folder, "completion.json"), completion); await fs.writeFile(path.join(folder, "stdout.jsonl"), stdout); await fs.writeFile(path.join(folder, "stderr.txt"), stderr);
  const audit = await channel.auditCodexChannel({ transcriptBytes: native, stdoutBytes: stdout, exitCode: 0, manifest, expectedPrompt: prompt, requireAllParts: true });
  assert.equal(audit.passed, true, JSON.stringify(audit.findings));
  const auditFile = path.join(folder, "audit.json"); await writeJson(auditFile, { ...audit, nativeTranscript: nativeFile, launchSha256, completion });
  return { reference: { record: auditFile, sha256: hash(await fs.readFile(auditFile)) }, context: audit.context };
}

async function profile(root: string, name: string, threadBase: number, readerTransport?: string) {
  const executable = path.join(root, `${name}-never-launched.exe`); await fs.writeFile(executable, `${name}: synthetic placeholder only.\n`);
  const qualifications = [];
  for (let index = 1; index <= 3; index++) qualifications.push(await qualification(root, executable, `${name}-${index}`, threadBase + index,
    Buffer.from("Synthetic generic qualification only.\n"), readerTransport));
  const file = path.join(root, `${name}-profile.json`), value = { schemaVersion: "lightweight-codex-profile-v1", executable, sessionsRoot: path.join(root, "synthetic-sessions"),
    authorModel: model, contextPin: qualifications[0].context, observedContextWindow: window, planningInputTokens: 210000, planningReserve: 48400,
    qualification: qualifications.map(item => item.reference), ...(readerTransport ? { readerTransport } : {}) };
  await writeJson(file, value); return { value, executable, reference: await reference(file) };
}

async function appendSynthetic(runDir: string, record: Json) {
  const run = await harness.loadRun(runDir), seq = run.chain.length + 1, name = `${String(seq).padStart(6, "0")}.json`;
  const written = bytes({ schemaVersion: harness.CHAIN_SCHEMA, seq, at: new Date().toISOString(), previousSha256: run.lastSha256, ...record });
  await fs.writeFile(path.join(runDir, "chain", name), written);
  await writeJson(path.join(runDir, "heads", name), { schemaVersion: "lightweight-blind-chain-head-v1", seq, sha256: hash(written) });
}

async function fixture(t: test.TestContext, options: { readerTransport?: string; stageReaderTransport?: string } = {}) {
  const root = await tempDirectory(t), old = await profile(root, "old", 10), fresh = await profile(root, "new", 20, options.readerTransport);
  const instance = path.join(root, "instance"), tasksRoot = path.join(instance, "app-data", "lightweight", "tasks"), callRoot = path.join(tasksRoot, taskId, "calls", callId);
  const runtime = path.join(root, "relay"); await fs.mkdir(callRoot, { recursive: true }); await fs.mkdir(path.join(runtime, "inbox"), { recursive: true });
  await fs.mkdir(path.join(instance, ".lightweight-instance")); await writeJson(path.join(instance, ".lightweight-instance", "deploy-record.json"), { release: { built: { fingerprint: release } } });
  const request = Buffer.from("Synthetic exact current-stage engine request.\n"), meta = { schemaVersion: 1, callId, stageId, channel: "api", model: { id: relayModel }, status: "sent", releaseFingerprint: release };
  await fs.writeFile(path.join(callRoot, "request.md"), request); await writeJson(path.join(callRoot, "inputs.json"), { synthetic: true }); await writeJson(path.join(callRoot, "meta.json"), meta);
  const runDir = path.join(root, "run");
  await harness.initRun(runDir, { relayRuntime: runtime, relayModel, tasksRoot, authorChannel: channel.CODEX_CHANNEL, codexProfile: old.reference });
  await harness.beginEpoch(runDir, { label: "synthetic-original-epoch" });
  await appendSynthetic(runDir, { kind: "transition", req: "req-0001", from: null, to: "queued", epoch: 1 });
  await appendSynthetic(runDir, { kind: "transition", req: "req-0001", from: "queued", to: "closed", epoch: 1 });
  const state = path.join(runDir, "state", label); await fs.mkdir(state);
  // The opt-in fixture can pass the real claim path; the original legacy fixture
  // remains its existing minimal registration/replay evidence.
  const boundaryManifest = options.readerTransport ? await packet.writePacket({ packetDir: path.join(runDir, "packets", label),
    requestBytes: request, instruction: await channel.loadCodexInstruction() }) : null;
  if (boundaryManifest) await writeJson(path.join(state, "packet-manifest.json"), boundaryManifest);
  await writeJson(path.join(state, "identity.json"), { label, engine: { taskId, callId, stageId, requestMdSha256: hash(request), modelId: relayModel, channel: "api" },
    prompt: { sha256: hash(request), bytes: request.length } });
  await appendSynthetic(runDir, { kind: "transition", req: label, from: null, to: "queued", epoch: 1, evidence: {
    [`state/${label}/identity.json`]: hash(await fs.readFile(path.join(state, "identity.json"))),
    ...(boundaryManifest ? { [`state/${label}/packet-manifest.json`]: hash(await fs.readFile(path.join(state, "packet-manifest.json"))) } : {}),
  } });
  const stage = await qualification(root, fresh.executable, "actual-stage", 28, request, options.stageReaderTransport ?? options.readerTransport),
    snapshot = path.join(root, "meta.snapshot.json"); await writeJson(snapshot, meta);
  const authorization = path.join(root, "authorization.json"); await writeJson(authorization, { schemaVersion: migration.CODEX_PROFILE_TRANSITION_AUTHORIZATION_SCHEMA,
    source: "direct-user", authorized: true, taskId, authorModel: model, oldProfile: old.reference, newProfile: fresh.reference });
  const run = await harness.loadRun(runDir), record = { schemaVersion: migration.CODEX_PROFILE_TRANSITION_SCHEMA, recordedAt: new Date().toISOString(),
    oldRun: await reference(path.join(runDir, "run.json")), oldProfile: old.reference, newProfile: fresh.reference, historyPrefix: migration.codexProfileHistoryPrefix(run),
    authorization: await reference(authorization), boundary: { label, taskId, callId, stageId, relayModel, releaseFingerprint: release,
      request: await reference(path.join(callRoot, "request.md"), true), inputs: await reference(path.join(callRoot, "inputs.json"), true),
      metaSnapshot: await reference(snapshot, true), engineMetaFile: path.join(callRoot, "meta.json") }, stageQualification: stage.reference };
  return { root, old, fresh, runDir, callRoot, run, record, state, snapshot, meta };
}

async function register(f: Awaited<ReturnType<typeof fixture>>) {
  const file = path.join(f.root, "transition-candidate.json"); await writeJson(file, f.record);
  return harness.recordCodexProfileTransition(f.runDir, { epoch: 1, recordFile: file, recordSha256: hash(await fs.readFile(file)) });
}

test("Profile transition: historical flag alone never bypasses the original executable requirement", async t => {
  const f = await fixture(t); await fs.unlink(f.old.executable);
  await assert.rejects(adapter.loadCodexProfile(f.old.reference), { code: "ENOENT" });
  await assert.rejects(adapter.loadRunCodexProfile(f.run, { label: "req-0001", historical: true }), { code: "ENOENT" });
});

test("Profile transition: real registration appends after CLOSED history, preserves run/prefix, and separates old replay from strict future authors", async t => {
  const f = await fixture(t), originalRun = await fs.readFile(path.join(f.runDir, "run.json")), prefix = JSON.stringify(f.run.chain);
  await fs.unlink(f.old.executable);
  const receipt = await register(f); assert.equal(receipt.registered, true);
  const run = await harness.loadRun(f.runDir);
  assert.deepEqual(await fs.readFile(path.join(f.runDir, "run.json")), originalRun);
  assert.equal(JSON.stringify(run.chain.slice(0, f.run.chain.length)), prefix);
  assert.equal(run.chain.at(-1).kind, "recovery"); assert.equal(run.chain.at(-1).action, "codex_profile_transition");
  assert.equal(run.chain.at(-1).evidence["state/author-transition-000001.json"], run.chain.at(-1).transition.sha256);
  const historical = await adapter.loadRunCodexProfile(run, { label: "req-0001", historical: true });
  const future = await adapter.loadRunCodexProfile(run, { label });
  assert.deepEqual(historical.reference, f.old.reference); assert.deepEqual(future.reference, f.fresh.reference);
  assert.equal(historical.executableSha256, hash("old: synthetic placeholder only.\n"));
  assert.equal(future.profileTransition.boundaryLabel, label); assert.deepEqual(future.profileTransition.oldProfile, f.old.reference);
  assert.equal(future.profileTransition.firstCallRequalified, false);
  await assert.rejects(adapter.loadRunCodexProfile(run, { label: "req-0001" }), { code: "CODEX_PROFILE_TRANSITION_OLD_AUTHOR_REFUSED" });
  await assert.rejects(register(f), { code: "CODEX_PROFILE_TRANSITION_UNSAFE_BOUNDARY" });
  await fs.unlink(f.fresh.executable);
  await assert.rejects(adapter.loadRunCodexProfile(run, { label }), { code: "ENOENT" });
});

test("Profile transition: legacy history keeps its protocol while the registered future boundary selects three qualified text threads and a separate text stage", async t => {
  const f = await fixture(t, { readerTransport: transport.TEXT_READ_PROTOCOL });
  const originalRun = await fs.readFile(path.join(f.runDir, "run.json")), prefix = JSON.stringify(f.run.chain);
  const qualificationFiles = [...f.old.value.qualification, ...f.fresh.value.qualification, f.record.stageQualification]
    .map((item: Json) => item.record as string);
  const originalQualifications = await Promise.all(qualificationFiles.map(file => fs.readFile(file)));
  assert.equal(Object.hasOwn(f.old.value, "readerTransport"), false, "absent historical transport stays legacy");
  const qualified = await adapter.loadCodexProfile(f.fresh.reference);
  assert.equal(qualified.readerTransport, transport.TEXT_READ_PROTOCOL);
  assert.equal(qualified.qualificationThreadIds.length, 3);
  assert.equal(new Set(qualified.qualificationThreadIds).size, 3);
  for (const ref of f.fresh.value.qualification) {
    const replay = await adapter.replayCodexQualification(ref, qualified.contextPin, qualified.observedContextWindow);
    assert.equal(replay.readerTransport, transport.TEXT_READ_PROTOCOL);
    assert.equal(replay.auditRulesVersion, "codex-channel-v3");
    assert.equal(replay.launch.promptSha256, hash(channel.CODEX_TEXT_SPAWN));
  }
  const stage = await adapter.replayCodexQualification(f.record.stageQualification, qualified.contextPin, qualified.observedContextWindow);
  assert.equal(stage.readerTransport, transport.TEXT_READ_PROTOCOL);
  assert.equal(qualified.qualificationThreadIds.includes(stage.transcript.threadId), false);
  assert.equal(f.fresh.value.qualification.some((ref: Json) => ref.sha256 === f.record.stageQualification.sha256), false);
  const stageCost = await readJson(path.join(path.dirname(f.record.stageQualification.record), "capacity.json"));
  assert.equal(stageCost.protocol, transport.TEXT_READ_PROTOCOL);
  assert.deepEqual(stageCost.request, { bytes: f.record.boundary.request.bytes, sha256: f.record.boundary.request.sha256, heuristicUnits: null });
  assert.equal(stageCost.heuristic.qualified, false, "the cost observation itself grants no author permission");
  await fs.unlink(f.old.executable);
  assert.equal((await register(f)).registered, true);
  const run = await harness.loadRun(f.runDir);
  assert.ok((await fs.readFile(path.join(f.runDir, "run.json"))).equals(originalRun));
  assert.equal(JSON.stringify(run.chain.slice(0, f.run.chain.length)), prefix);
  assert.equal(run.config.instruction.spawnSha256, hash(channel.CODEX_SPAWN), "the original run instruction is never rewritten");
  const historical = await adapter.loadRunCodexProfile(run, { label: "req-0001", historical: true });
  const future = await adapter.loadRunCodexProfile(run, { label });
  assert.deepEqual(historical.reference, f.old.reference);
  assert.equal(historical.readerTransport, transport.LEGACY_READ_PROTOCOL);
  assert.equal(channel.codexSpawnForTransport(historical.readerTransport), channel.CODEX_SPAWN);
  assert.deepEqual(future.reference, f.fresh.reference);
  assert.equal(future.readerTransport, transport.TEXT_READ_PROTOCOL);
  assert.equal(future.profileTransition.historical, false);
  assert.equal(future.profileTransition.firstCallRequalified, false);
  const claimed = await harness.claim(f.runDir, { epoch: 1, req: label });
  assert.equal(claimed.claimed, true);
  assert.equal(claimed.spawn.prompt, channel.CODEX_TEXT_SPAWN, "the actual future claim uses the selected qualified transport");
  assert.ok((await fs.readFile(path.join(f.runDir, "run.json"))).equals(originalRun));
  for (const [index, file] of qualificationFiles.entries()) assert.ok((await fs.readFile(file)).equals(originalQualifications[index]), file);
});

test("Profile transition: an actual-stage probe using the opposite transport cannot register or change the current author profile", async t => {
  for (const readerTransport of [transport.TEXT_READ_PROTOCOL, transport.LEGACY_READ_PROTOCOL]) await t.test(readerTransport, async t => {
    const stageReaderTransport = readerTransport === transport.TEXT_READ_PROTOCOL ? transport.LEGACY_READ_PROTOCOL : transport.TEXT_READ_PROTOCOL;
    const f = await fixture(t, { readerTransport, stageReaderTransport });
    const originalRun = await fs.readFile(path.join(f.runDir, "run.json")), prefix = JSON.stringify(f.run.chain);
    const qualified = await adapter.loadCodexProfile(f.fresh.reference);
    const stage = await adapter.replayCodexQualification(f.record.stageQualification, qualified.contextPin, qualified.observedContextWindow);
    assert.equal(qualified.readerTransport, readerTransport);
    assert.equal(stage.readerTransport, stageReaderTransport);
    assert.equal(stage.passed, true, "the probe passes on its own protocol; its mismatch with the new profile is the refusal");
    await assert.rejects(register(f), { code: "CODEX_PROFILE_TRANSITION_INVALID" });
    assert.ok((await fs.readFile(path.join(f.runDir, "run.json"))).equals(originalRun));
    const unchanged = await harness.loadRun(f.runDir);
    assert.equal(JSON.stringify(unchanged.chain), prefix);
    assert.equal(await fs.stat(path.join(f.runDir, "state", "author-transition-000001.json")).then(() => true, () => false), false);
    assert.equal(await fs.stat(path.join(f.state, "dispatch.claim.json")).then(() => true, () => false), false);
    const current = await adapter.loadRunCodexProfile(unchanged, { label });
    assert.deepEqual(current.reference, f.old.reference);
    assert.equal(current.readerTransport, transport.LEGACY_READ_PROTOCOL);
    assert.equal(current.profileTransition, null);
  });
});

test("Profile transition: exact stage identity survives received lifecycle but not a changed call, release or raw input", async t => {
  const f = await fixture(t); await writeJson(path.join(f.callRoot, "meta.json"), { ...f.meta, status: "received", receipt: { finishReason: "stop" }, history: [{ status: "received" }] });
  assert.equal((await adapter.validateRunCodexProfileTransition(f.run, f.record)).stageQualified, true);
  for (const change of [{ callId: "call-00000000-0000-4000-8000-000000000003" }, { releaseFingerprint: "e".repeat(64) }, { sentWith: { releaseFingerprint: "e".repeat(64) } }]) {
    await writeJson(path.join(f.callRoot, "meta.json"), { ...f.meta, ...change });
    await assert.rejects(adapter.validateRunCodexProfileTransition(f.run, f.record), { code: "CODEX_PROFILE_TRANSITION_STAGE_CHANGED" });
  }
  await writeJson(path.join(f.callRoot, "meta.json"), f.meta); await fs.appendFile(path.join(f.callRoot, "inputs.json"), " ");
  await assert.rejects(adapter.validateRunCodexProfileTransition(f.run, f.record), { code: "CODEX_PROFILE_TRANSITION_CHANGED" });
});

test("Profile transition: authorization, exact prefix, actual-stage packet and profile changes are independent hard refusals", async t => {
  const f = await fixture(t), unauthorized = path.join(f.root, "unauthorized.json"), originalAuth = await readJson(f.record.authorization.file);
  await writeJson(unauthorized, { ...originalAuth, authorized: false });
  const variants = [
    { ...f.record, authorization: await reference(unauthorized) },
    { ...f.record, historyPrefix: { ...f.record.historyPrefix, sha256: "0".repeat(64) } },
    { ...f.record, oldProfile: f.fresh.reference },
    { ...f.record, newProfile: f.old.reference },
    { ...f.record, stageQualification: f.fresh.value.qualification[0] },
    { ...f.record, boundary: { ...f.record.boundary, request: f.record.boundary.inputs } },
    { ...f.record, boundary: { ...f.record.boundary, metaSnapshot: await reference(f.record.boundary.engineMetaFile, true) } },
  ];
  for (const record of variants) await assert.rejects(adapter.validateRunCodexProfileTransition(f.run, record));
  await fs.appendFile(f.fresh.executable, "Changed synthetic binary bytes.\n");
  await assert.rejects(adapter.validateRunCodexProfileTransition(f.run, f.record), { code: "CODEX_EXECUTABLE_CHANGED" });
});

test("Profile transition: open earlier requests and unchained boundary reservations cannot be migrated", async t => {
  const f = await fixture(t), chain = f.run.chain.map((entry: Json) => entry.req === "req-0001" && entry.to === "closed" ? { ...entry, to: "unknown" } : entry);
  const openRun = { ...f.run, chain }, record = { ...f.record, historyPrefix: migration.codexProfileHistoryPrefix(openRun) };
  await assert.rejects(adapter.validateRunCodexProfileTransition(openRun, record), { code: "CODEX_PROFILE_TRANSITION_INVALID" });
  await writeJson(path.join(f.state, "codex.launch.claim.json"), { synthetic: "unchained reservation" });
  await assert.rejects(adapter.validateRunCodexProfileTransition(f.run, f.record), { code: "CODEX_PROFILE_TRANSITION_INVALID" });
});

test("Profile transition: four original deployment verdicts remain original; migration qualification never erases a false guard", async t => {
  const f = await fixture(t), deployment = path.join(f.runDir, "deployment"); await fs.mkdir(deployment);
  const guards: Json = { instance: { passed: false }, "first-call": { passed: true },
    "codex-qualification": { passed: true, profile: f.old.reference, checks: { profilePinned: true, qualificationReplayed: true } },
    "codex-stage-selftest": { passed: true, profile: f.old.reference, evidence: f.old.value.qualification[0], modelSelectionPolicy: "codex-explicit-model-selection-v1", checks: { profilePinned: true, stagePacket: true, channelReplayed: true } } };
  for (const [kind, record] of Object.entries(guards)) await writeJson(path.join(deployment, `verify-${kind}-0001.json`), record);
  await fs.unlink(f.old.executable); await register(f);
  const checks = await adapter.codexDeploymentChecks(await harness.loadRun(f.runDir));
  assert.deepEqual(Object.keys(checks), adapter.CODEX_DEPLOYMENT_CHECKS);
  assert.equal(checks.instance.passed, false); assert.equal(checks["codex-qualification"].passed, true);
  assert.equal(checks["codex-stage-selftest"].passed, true, "the qualified original stage remains true while the original instance guard remains false");
  for (const value of Object.values(checks) as Json[]) { assert.equal(value.profileTransition.qualified, true); assert.equal(value.profileTransition.stageQualified, true); assert.equal(value.profileTransition.firstCallRequalified, false); }
});
