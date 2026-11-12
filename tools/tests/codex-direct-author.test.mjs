// Entirely neutral local fixtures. No model/API/process launch, task control,
// scientific payload, public response, or existing qualification is touched.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { launchCodex } from "../lightweight/blind/codexLaunch.mjs";
import { loadCodexProfile, CODEX_AUDIT_RULES, CODEX_DIRECT_AUDIT_RULES, CODEX_RECONNECT_DIRECT_AUDIT_RULES, CODEX_LEGACY_DIRECT_AUDIT_RULES, isCodexAuditRules } from "../lightweight/blind/codexAuthor.mjs";
import { CODEX_STDOUT_RECONNECT_POLICY } from "../lightweight/blind/codexStdoutReconnect.mjs";
import { auditCodexChannel, codexArguments, codexPromptForManifest, loadCodexInstruction } from "../lightweight/blind/codexChannel.mjs";
import { DIRECT_INPUT_PROTOCOL as DIRECT } from "../lightweight/blind/codexReadTransport.mjs";
import { directInputObservation } from "../lightweight/blind/codexDirectInput.mjs";
import { writePacket } from "../lightweight/blind/packet.mjs";
import { sha256 } from "../lightweight/blind/common.mjs";

const jsonl = rows => Buffer.from(rows.map(row => `${JSON.stringify(row)}\n`).join(""));
const modelSelection = { policy: "codex-explicit-model-selection-v1", model: "neutral-model" };
const liveModel = { authorModel: modelSelection.model, pin: { model: modelSelection.model } };
const message = (role, text, phase = null) => ({ type: "response_item", payload: {
  type: "message", role, ...(phase ? { phase } : {}), content: [{ type: role === "assistant" ? "output_text" : "input_text", text }],
} });
const writeJson = async (file, value) => {
  const bytes = Buffer.from(`${JSON.stringify(value)}\n`);
  await fs.writeFile(file, bytes);
  return { file, sha256: sha256(bytes) };
};
async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-neutral-direct-author-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
async function packet(root, name = "packet", request = "Neutral complete request.\r\nQuotes: \"one\"; slash: \\; 多字节 🙂.\n") {
  // Existing old instruction stays unchanged when DIRECT delivers request.txt.
  const instruction = await loadCodexInstruction();
  const manifest = await writePacket({ packetDir: path.join(root, name),
    requestBytes: Buffer.from(request), instruction });
  const manifestFile = path.join(root, `${name}-manifest.json`);
  await writeJson(manifestFile, manifest);
  return { manifest, manifestFile, prompt: await codexPromptForManifest(manifest, DIRECT) };
}
const environment = cwd => `<environment_context>\n  <cwd>${cwd}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-10</current_date>\n  <timezone>Europe/Berlin</timezone>\n  <filesystem><workspace_roots><root>${cwd}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;
async function qualification(root, executable, number, { includeCollaborationModeInstructions = null, request } = {}) {
  const f = await packet(root, `packet-${number}`, request), thread = `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
  const answer = "Neutral synthetic answer, not research.\n", env = environment(f.manifest.packetDir);
  const records = [
    { type: "session_meta", payload: { id: thread, source: "exec", cwd: f.manifest.packetDir, cli_version: "neutral-build",
      base_instructions: { text: "Generic offline neutral instructions." } } },
    { type: "turn_context", payload: { turn_id: "neutral-turn", approval_policy: "never", sandbox_policy: { type: "read-only" }, model: "neutral-model" } },
    { type: "event_msg", payload: { type: "task_started", turn_id: "neutral-turn", model_context_window: 123456 } },
    message("developer", "Generic offline fixture catalogue."), message("user", env),
    { type: "world_state", payload: { full: true, state: { agents_md: {}, managed_developer_instructions: {}, persistent_mode: {},
      apps_instructions: false, plugins_instructions: false, context_window_guidance: "", model: "neutral-model", environments: {
        environments: { local: { cwd: f.manifest.packetDir, status: "available", shell: "powershell" } }, current_date: "2026-10-10",
        timezone: "Europe/Berlin", filesystem: /<filesystem>.*<\/filesystem>/.exec(env)[0],
      } } } },
    message("user", f.prompt), message("assistant", answer, "final_answer"),
    { type: "event_msg", payload: { type: "task_complete", turn_id: "neutral-turn", last_agent_message: answer } },
  ];
  const native = jsonl(records), stdout = jsonl([{ type: "thread.started", thread_id: thread },
    { type: "item.completed", item: { id: "neutral-final", type: "agent_message", text: answer } },
    { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }]), stderr = Buffer.alloc(0);
  const audit = await auditCodexChannel({ transcriptBytes: native, stdoutBytes: stdout, exitCode: 0, manifest: f.manifest,
    expectedPrompt: f.prompt, readerTransport: DIRECT, requireAllParts: true, includeCollaborationModeInstructions });
  assert.equal(audit.passed, true, JSON.stringify(audit.findings));
  const sessionsRoot = path.join(root, "sessions"), nativeDir = path.join(sessionsRoot, "2026", "10", "10");
  await fs.mkdir(nativeDir, { recursive: true });
  const nativeFile = path.join(nativeDir, `rollout-neutral-${thread}.jsonl`); await fs.writeFile(nativeFile, native);
  const recordDir = path.join(root, `qualification-${number}`); await fs.mkdir(recordDir);
  await fs.writeFile(path.join(recordDir, "stdout.jsonl"), stdout); await fs.writeFile(path.join(recordDir, "stderr.txt"), stderr);
  const input = directInputObservation(f.manifest, f.prompt), inputRef = await writeJson(path.join(recordDir, "direct-input.json"), input);
  const launch = { schemaVersion: "lightweight-codex-launch-v1", startedAt: "2026-10-10T00:00:00.000Z", executable,
    executableSha256: sha256(await fs.readFile(executable)), modelSelection,
    ...(includeCollaborationModeInstructions === false ? { includeCollaborationModeInstructions } : {}), args: codexArguments({ packetDir: f.manifest.packetDir,
      manifestFile: f.manifestFile, readerTransport: DIRECT, modelSelection, includeCollaborationModeInstructions }), cwd: f.manifest.packetDir, manifestFile: f.manifestFile,
    manifestSha256: sha256(await fs.readFile(f.manifestFile)), readerTransport: DIRECT, promptSha256: sha256(f.prompt),
    promptBytes: Buffer.byteLength(f.prompt), input: input.input, directInputSha256: inputRef.sha256,
    timeoutMs: 1000, cleanupGraceMs: 1000, maxOutputBytes: 32 * 1024 * 1024, requireAllParts: true };
  const launchRef = await writeJson(path.join(recordDir, "launch.json"), launch);
  const completion = { schemaVersion: "lightweight-codex-process-v1", passed: true, pid: 777, exitCode: 0, signal: null,
    startupError: null, timedOut: false, interrupted: null, outputLimitExceeded: false, stopReasons: [], closeConfirmed: true,
    cleanupConfirmed: true, logsComplete: true, cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [],
    rootIdentity: { pid: 777, parentPid: 1, creationTime: "123456" }, timeoutMs: 1000, cleanupGraceMs: 1000, elapsedMs: 1,
    maxOutputBytes: 32 * 1024 * 1024, observedBytes: { stdout: stdout.length, stderr: 0 }, capturedBytes: { stdout: stdout.length, stderr: 0 },
    observedSha256: { stdout: sha256(stdout), stderr: sha256(stderr) }, stdoutSha256: sha256(stdout), stderrSha256: sha256(stderr),
    launchSha256: launchRef.sha256 };
  await writeJson(path.join(recordDir, "completion.json"), completion);
  const auditRef = await writeJson(path.join(recordDir, "audit.json"), { ...audit, nativeTranscript: nativeFile,
    launchSha256: launchRef.sha256, completion });
  return { reference: { record: auditRef.file, sha256: auditRef.sha256 }, audit, sessionsRoot };
}

test("DIRECT launch rejects changed/partial expected stdin before output or process creation", async t => {
  const root = await temporary(t), f = await packet(root), recordDir = path.join(root, "never-created");
  for (const extra of [{ expectedPrompt: f.prompt.slice(0, -1) }, { requireAllParts: false }, { expectedPrompt: "metadata prefix only" }]) {
    await assert.rejects(launchCodex({ ...liveModel, executable: path.join(root, "never-existing-executable"), manifestFile: f.manifestFile,
      recordDir, sessionsRoot: path.join(root, "sessions"), readerTransport: DIRECT, ...extra }), error => error.code === "CODEX_PROMPT");
    await assert.rejects(fs.stat(recordDir), error => error.code === "ENOENT");
  }
});

test("DIRECT unreadable executable preserves full-input declaration but cannot qualify or fabricate packet reads", async t => {
  const root = await temporary(t), f = await packet(root), recordDir = path.join(root, "failed-launch");
  const result = await launchCodex({ ...liveModel, executable: path.join(root, "never-existing-executable"), manifestFile: f.manifestFile,
    recordDir, sessionsRoot: path.join(root, "sessions"), readerTransport: DIRECT, expectedPrompt: f.prompt, timeoutMs: 1000 });
  assert.equal(result.passed, false); assert.equal(result.nativeTranscript, null);
  const launch = JSON.parse(await fs.readFile(path.join(recordDir, "launch.json"), "utf8"));
  const observation = JSON.parse(await fs.readFile(path.join(recordDir, "direct-input.json"), "utf8"));
  assert.equal(launch.manifestFile, f.manifestFile); assert.equal(launch.promptBytes, Buffer.byteLength(f.prompt));
  assert.equal(launch.promptSha256, sha256(f.prompt)); assert.deepEqual(launch.input, observation.input);
  assert.equal(launch.directInputSha256, sha256(await fs.readFile(path.join(recordDir, "direct-input.json"))));
  assert.equal(launch.args.some(value => value.startsWith("mcp_servers.")), false);
  assert.equal(observation.qualified, false); assert.equal(observation.wholeInitialInputObserved, false);
  assert.equal(observation.modelTokens, null); assert.equal(observation.registeredToolCount, 0);
  await assert.rejects(fs.stat(path.join(recordDir, "capacity.json")), error => error.code === "ENOENT");
});

test("DIRECT strict profile replays three different full-input native threads on one exact executable/context", async t => {
  const root = await temporary(t), executable = path.join(root, "neutral-placeholder-not-launched.bin");
  await fs.writeFile(executable, "Neutral placeholder, never executed.\n");
  const quals = [];
  for (let n = 1; n <= 3; n++) quals.push(await qualification(root, executable, n));
  const profile = { schemaVersion: "lightweight-codex-profile-v1", executable, sessionsRoot: quals[0].sessionsRoot,
    authorModel: "neutral-model", contextPin: quals[0].audit.context, observedContextWindow: 123456,
    planningInputTokens: 100000, planningReserve: 23456, readerTransport: DIRECT, qualification: quals.map(q => q.reference) };
  const reference = await writeJson(path.join(root, "profile.json"), profile);
  const loaded = await loadCodexProfile(reference);
  assert.equal(loaded.readerTransport, DIRECT); assert.equal(loaded.qualificationThreadIds.length, 3);
  assert.equal(new Set(loaded.qualificationThreadIds).size, 3); assert.equal(loaded.executableSha256, sha256(await fs.readFile(executable)));
  for (const q of quals) { assert.equal(q.audit.wholeInitialInputObserved, true); assert.equal(q.audit.reads.allParts, false); }
  const duplicate = await writeJson(path.join(root, "profile-duplicate.json"), { ...profile, qualification: [quals[0].reference, quals[0].reference, quals[2].reference] });
  await assert.rejects(loadCodexProfile(duplicate), error => error.code === "CODEX_PROFILE_INVALID");
  const borrowed = await writeJson(path.join(root, "profile-borrowed-protocol.json"), { ...profile, readerTransport: "codex-packet-text-v1" });
  await assert.rejects(loadCodexProfile(borrowed), error => error.code === "CODEX_PROFILE_INVALID");
  await fs.writeFile(executable, "Different neutral placeholder bytes.\n");
  await assert.rejects(loadCodexProfile(reference), error => error.code === "CODEX_EXECUTABLE_CHANGED");
});

test("qualified profiles cannot mix historical and fixed Native collaboration modes or downgrade by deleting the declaration", async t => {
  const root = await temporary(t), executable = path.join(root, "neutral-runtime-not-executed.bin");
  await fs.writeFile(executable, "Neutral placeholder, never executed.\n");
  const historical = [], fixed = [];
  for (let n = 1; n <= 3; n++) {
    historical.push(await qualification(root, executable, n, { request: `Neutral graph ${n}: preserve the supplied edge list.\n` }));
    fixed.push(await qualification(root, executable, n + 3, { includeCollaborationModeInstructions: false, request: `Neutral warehouse ${n}: preserve the supplied item ledger.\n` }));
  }
  const base = { schemaVersion: "lightweight-codex-profile-v1", executable, sessionsRoot: fixed[0].sessionsRoot,
    authorModel: "neutral-model", contextPin: fixed[0].audit.context, observedContextWindow: 123456,
    planningInputTokens: 100000, planningReserve: 23456, readerTransport: DIRECT };
  const fixedProfile = { ...base, includeCollaborationModeInstructions: false, qualification: fixed.map(q => q.reference) };
  const historicalProfile = { ...base, qualification: historical.map(q => q.reference) };
  assert.equal((await loadCodexProfile(await writeJson(path.join(root, "fixed.json"), fixedProfile))).includeCollaborationModeInstructions, false);
  assert.equal(Object.hasOwn(await loadCodexProfile(await writeJson(path.join(root, "historical.json"), historicalProfile)), "includeCollaborationModeInstructions"), false);
  for (const [name, profile] of [
    ["removed-declaration", { ...base, qualification: fixedProfile.qualification }],
    ["borrowed-old", { ...fixedProfile, qualification: historicalProfile.qualification }],
    ["mixed", { ...fixedProfile, qualification: [fixed[0].reference, fixed[1].reference, historical[2].reference] }],
    ["invalid-true", { ...fixedProfile, includeCollaborationModeInstructions: true }],
  ]) await assert.rejects(loadCodexProfile(await writeJson(path.join(root, `${name}.json`), profile)),
    error => ["CODEX_COLLABORATION_MODE_OPTION_UNBOUND", "CODEX_COLLABORATION_MODE_OPTION_INVALID"].includes(error.code));
});

test("formal DIRECT v4 and explicit reconnect v5 retain historical recognition and reject unknown versions", () => {
  assert.equal(CODEX_AUDIT_RULES, "codex-formal-v2"); assert.equal(CODEX_DIRECT_AUDIT_RULES, "codex-formal-v4");
  assert.equal(CODEX_LEGACY_DIRECT_AUDIT_RULES, "codex-formal-v3");
  for (const version of ["codex-formal-v1", CODEX_AUDIT_RULES, CODEX_LEGACY_DIRECT_AUDIT_RULES, CODEX_DIRECT_AUDIT_RULES]) assert.equal(isCodexAuditRules(version), true);
  assert.equal(CODEX_RECONNECT_DIRECT_AUDIT_RULES, "codex-formal-v5");
  assert.equal(isCodexAuditRules(CODEX_RECONNECT_DIRECT_AUDIT_RULES), true);
  assert.equal(isCodexAuditRules("codex-formal-v6"), true);
  assert.equal(isCodexAuditRules("codex-formal-v7"), true);
  assert.equal(isCodexAuditRules("codex-formal-v8"), true);
  for (const version of ["codex-formal-v9", "codex-formal-v0", "unknown", true, null]) assert.equal(isCodexAuditRules(version), false);
});

test("unknown stdout policy is refused before a launch directory or process exists", async t => {
  const root = await temporary(t), f = await packet(root), recordDir = path.join(root, "policy-never-created");
  for (const stdoutReconnectPolicy of ["unknown", true, ""]) {
    await assert.rejects(launchCodex({ ...liveModel, executable: path.join(root, "not-executable"), manifestFile: f.manifestFile,
      recordDir, sessionsRoot: path.join(root, "sessions"), readerTransport: DIRECT, stdoutReconnectPolicy }),
    error => error.code === "CODEX_STDOUT_DIAGNOSTIC_POLICY_INVALID");
    await assert.rejects(fs.stat(recordDir), error => error.code === "ENOENT");
  }
});

test("explicit policy is SHA-bound in a failed neutral envelope without changing input, args or source location", async t => {
  const root = await temporary(t), f = await packet(root), recordDir = path.join(root, "policy-failed-launch");
  const result = await launchCodex({ ...liveModel, executable: path.join(root, "not-executable"), manifestFile: f.manifestFile,
    recordDir, sessionsRoot: path.join(root, "sessions"), readerTransport: DIRECT, stdoutReconnectPolicy: CODEX_STDOUT_RECONNECT_POLICY,
    expectedPrompt: f.prompt, timeoutMs: 1000 });
  assert.equal(result.passed, false); assert.equal(result.nativeTranscript, null);
  const bytes = await fs.readFile(path.join(recordDir, "launch.json")), launch = JSON.parse(bytes);
  const completion = JSON.parse(await fs.readFile(path.join(recordDir, "completion.json")));
  const observation = JSON.parse(await fs.readFile(path.join(recordDir, "direct-input.json")));
  assert.equal(launch.stdoutReconnectPolicy, CODEX_STDOUT_RECONNECT_POLICY);
  assert.equal(completion.launchSha256, sha256(bytes));
  assert.deepEqual(launch.modelSelection, modelSelection);
  assert.deepEqual(launch.args, codexArguments({ packetDir: f.manifest.packetDir, manifestFile: f.manifestFile, readerTransport: DIRECT, modelSelection }));
  assert.equal(launch.promptSha256, sha256(f.prompt)); assert.deepEqual(launch.input, observation.input);
  assert.deepEqual(observation, directInputObservation(f.manifest, f.prompt));
  assert.equal(observation.qualified, false); assert.equal(observation.wholeInitialInputObserved, false);
});
