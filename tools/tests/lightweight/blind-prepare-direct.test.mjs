// Neutral temporary fixtures only: no service, socket, model, interpreter,
// research request/answer, deployment, build, control or Git mutation.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { blindPorts, preparedBlindPorts, PORTS, blindModels, blindEnvironment, prepareInstance,
  verifyInstance, declareLimit, deployedCodexInstructionOf, codexStageSelftestPacket, verifyCodexStageSelftest } from "../../lightweight/blind/prepare-run.mjs";
import { auditCodexChannel, codexArguments, codexPromptForManifest, loadCodexInstruction, CODEX_INSTRUCTION } from "../../lightweight/blind/codexChannel.mjs";
import { DIRECT_INPUT_PROTOCOL as DIRECT, LEGACY_READ_PROTOCOL, TEXT_READ_PROTOCOL } from "../../lightweight/blind/codexReadTransport.mjs";
import { DIRECT_INSTRUCTION_VERSION, DIRECT_INSTRUCTION_SHA, directInputObservation } from "../../lightweight/blind/codexDirectInput.mjs";
import { loadCodexProfile } from "../../lightweight/blind/codexAuthor.mjs";
import { writePacket } from "../../lightweight/blind/packet.mjs";
import { sha256 } from "../../lightweight/blind/common.mjs";

const blindRoot = fileURLToPath(new URL("../../lightweight/blind/", import.meta.url));
const alternate = { frontend: 5178, backend: 8792, relay: 9807 };
const overrides = { "frontend-port": "5178", "backend-port": "8792", "relay-port": "9807" };
const jsonl = rows => Buffer.from(rows.map(row => `${JSON.stringify(row)}\n`).join(""));
async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-neutral-prepare-direct-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const bytes = Buffer.from(`${JSON.stringify(value)}\n`);
  await fs.writeFile(file, bytes);
  return { file, sha256: sha256(bytes) };
}
const message = (role, text, phase = null) => ({ type: "response_item", payload: {
  type: "message", role, ...(phase ? { phase } : {}), content: [{ type: role === "assistant" ? "output_text" : "input_text", text }],
} });
const environment = cwd => `<environment_context>\n  <cwd>${cwd}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-10</current_date>\n  <timezone>Europe/Berlin</timezone>\n  <filesystem><workspace_roots><root>${cwd}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;

/** Mechanically replayable SYNTHETIC native-shaped evidence, never a real qualification or launch. */
async function qualification(root, number, request = Buffer.from("Neutral exact request.\r\n多字节 🙂.\n")) {
  const instruction = await loadCodexInstruction(); // Old packet instruction deliberately remains unchanged.
  const manifest = await writePacket({ packetDir: path.join(root, `packet-${number}`), requestBytes: request, instruction });
  const manifestFile = path.join(root, `manifest-${number}.json`);
  await writeJson(manifestFile, manifest);
  const prompt = await codexPromptForManifest(manifest, DIRECT), env = environment(manifest.packetDir);
  const thread = `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
  const answer = "Neutral synthetic response, never submitted.\n";
  const native = jsonl([
    { type: "session_meta", payload: { id: thread, source: "exec", cwd: manifest.packetDir, cli_version: "neutral-build", base_instructions: { text: "Generic neutral fixture instructions." } } },
    { type: "turn_context", payload: { turn_id: "neutral-turn", approval_policy: "never", sandbox_policy: { type: "read-only" }, model: "neutral-model" } },
    { type: "event_msg", payload: { type: "task_started", turn_id: "neutral-turn", model_context_window: 123456 } },
    message("developer", "Generic neutral fixture catalogue."), message("user", env),
    { type: "world_state", payload: { full: true, state: { agents_md: {}, managed_developer_instructions: {}, persistent_mode: {}, apps_instructions: false,
      plugins_instructions: false, context_window_guidance: "", model: "neutral-model", environments: { environments: { local: { cwd: manifest.packetDir, status: "available", shell: "powershell" } },
        current_date: "2026-10-10", timezone: "Europe/Berlin", filesystem: /<filesystem>.*<\/filesystem>/.exec(env)[0] } } } },
    message("user", prompt), message("assistant", answer, "final_answer"),
    { type: "event_msg", payload: { type: "task_complete", turn_id: "neutral-turn", last_agent_message: answer } },
  ]);
  const stdout = jsonl([{ type: "thread.started", thread_id: thread }, { type: "item.completed", item: { id: "neutral-final", type: "agent_message", text: answer } },
    { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }]), stderr = Buffer.alloc(0);
  const audit = await auditCodexChannel({ transcriptBytes: native, stdoutBytes: stdout, exitCode: 0, manifest, expectedPrompt: prompt, readerTransport: DIRECT, requireAllParts: true });
  assert.equal(audit.passed, true, JSON.stringify(audit.findings));
  const sessionsRoot = path.join(root, "sessions"), nativeFile = path.join(sessionsRoot, `rollout-neutral-${thread}.jsonl`);
  await fs.mkdir(sessionsRoot, { recursive: true }); await fs.writeFile(nativeFile, native);
  const executable = path.join(root, "neutral-executable.txt");
  await fs.writeFile(executable, "Neutral executable placeholder, never launched.\n");
  const recordDir = path.join(root, `qualification-${number}`); await fs.mkdir(recordDir);
  await fs.writeFile(path.join(recordDir, "stdout.jsonl"), stdout); await fs.writeFile(path.join(recordDir, "stderr.txt"), stderr);
  const observation = directInputObservation(manifest, prompt), inputRef = await writeJson(path.join(recordDir, "direct-input.json"), observation);
  const modelSelection = { policy:"codex-explicit-model-selection-v1", model:audit.context.model };
  const launch = { schemaVersion: "lightweight-codex-launch-v1", startedAt: "2026-10-10T00:00:00.000Z", executable, executableSha256: sha256(await fs.readFile(executable)),
    modelSelection, args: codexArguments({ packetDir: manifest.packetDir, manifestFile, readerTransport: DIRECT, modelSelection }), cwd: manifest.packetDir, manifestFile, manifestSha256: sha256(await fs.readFile(manifestFile)),
    readerTransport: DIRECT, promptSha256: sha256(prompt), promptBytes: Buffer.byteLength(prompt), input: observation.input, directInputSha256: inputRef.sha256,
    timeoutMs: 1000, cleanupGraceMs: 1000, maxOutputBytes: 32 * 1024 * 1024, requireAllParts: true };
  const launchRef = await writeJson(path.join(recordDir, "launch.json"), launch);
  const completion = { schemaVersion: "lightweight-codex-process-v1", passed: true, pid: 777, exitCode: 0, signal: null, startupError: null, timedOut: false, interrupted: null,
    outputLimitExceeded: false, stopReasons: [], closeConfirmed: true, cleanupConfirmed: true, logsComplete: true, cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [],
    rootIdentity: { pid: 777, parentPid: 1, creationTime: "123456" }, timeoutMs: 1000, cleanupGraceMs: 1000, elapsedMs: 1, maxOutputBytes: 32 * 1024 * 1024,
    observedBytes: { stdout: stdout.length, stderr: 0 }, capturedBytes: { stdout: stdout.length, stderr: 0 }, observedSha256: { stdout: sha256(stdout), stderr: sha256(stderr) },
    stdoutSha256: sha256(stdout), stderrSha256: sha256(stderr), launchSha256: launchRef.sha256 };
  await writeJson(path.join(recordDir, "completion.json"), completion);
  const evidence = await writeJson(path.join(recordDir, "audit.json"), { ...audit, nativeTranscript: nativeFile, launchSha256: launchRef.sha256, completion });
  const sourceFile = path.join(root, `source-${number}.txt`); await fs.writeFile(sourceFile, request);
  return { evidence: { record: evidence.file, sha256: evidence.sha256 }, manifest, manifestFile, sourceFile, request, audit, executable, sessionsRoot, nativeFile, recordDir, launch, completion,
    profile: { readerTransport: DIRECT, contextPin: audit.context, observedContextWindow: audit.observedContextWindow }, binding: { request: { bytes: request.length, sha256: sha256(request) } } };
}

test("prepare ports preserve defaults and independently accept explicit new isolated ports", () => {
  assert.deepEqual(blindPorts(), PORTS);
  assert.deepEqual(blindPorts(overrides), alternate);
  assert.deepEqual(blindPorts({ "frontend-port": 5178 }), { ...PORTS, frontend: 5178 });
  assert.deepEqual(preparedBlindPorts({ ports: PORTS }), PORTS);
  assert.deepEqual(preparedBlindPorts({ ports: alternate }), alternate);
});
for (const value of [0, -1, 65536, 1.5, "5178x", " 5178", "05178", "5e3", true, null, undefined, 5174, 8788, 9803]) {
  test(`invalid prepare port ${String(value)} fails before profile read or export`, async t => {
    const root = await temporary(t), target = path.join(root, "output/lightweight-validation/new"), options = { target, commit: "HEAD", "blind-run": path.join(root, "blind"),
      "frontend-port": value, "author-channel": "lightweight-codex-exec-channel-v1", "codex-profile": path.join(root, "never-read.json") };
    let exports = 0;
    await assert.rejects(prepareInstance(options, { repository: root, exportInstance: async () => { exports++; } }), { code: "INVALID_OPTION" });
    assert.equal(exports, 0); await assert.rejects(fs.stat(target), { code: "ENOENT" });
  });
}
test("duplicated and incomplete recorded ports refuse rather than silently using old defaults", () => {
  assert.throws(() => blindPorts({ "frontend-port": 8791 }), { code: "INVALID_OPTION" });
  for (const ports of [undefined, null, {}, { frontend: 5178 }, { ...alternate, relay: "9807" }, { ...alternate, other: 1 }, { ...alternate, relay: 8792 }]) {
    assert.throws(() => preparedBlindPorts({ ports }));
  }
  assert.throws(() => preparedBlindPorts({}), { code: "NOT_PREPARED" });
});
test("prepare forwards the exact isolated ports to its export transaction without deploying", async t => {
  const root = await temporary(t), options = { target: path.join(root, "output/lightweight-validation/new"), commit: "HEAD", "blind-run": path.join(root, "blind"),
    "packets-root": path.join(root, "packets"), ...overrides };
  let observed;
  await assert.rejects(prepareInstance(options, { repository: root, exportInstance: async (_target, _commit, ports) => { observed = ports; return { status: 1, stderr: "Neutral export refusal, no deployment." }; } }), { code: "DEPLOY_FAILED" });
  assert.deepEqual(observed, alternate); await assert.rejects(fs.stat(options.target), { code: "ENOENT" });
});
test("a misspelled port option is rejected rather than deploying on historical defaults", async t => {
  const root = await temporary(t), target = path.join(root, "output/lightweight-validation/new");
  let exports = 0;
  await assert.rejects(prepareInstance({ target, commit: "HEAD", "blind-run": path.join(root, "blind"), "frontend-prt": "5178" },
    { repository: root, exportInstance: async () => { exports++; } }), { code: "INVALID_OPTION" });
  assert.equal(exports, 0); await assert.rejects(fs.stat(target), { code: "ENOENT" });
});
test("an unqualified DIRECT profile is refused before any export", async t => {
  const root = await temporary(t), file = path.join(root, "unqualified-profile.json"), target = path.join(root, "output/lightweight-validation/new");
  await writeJson(file, { schemaVersion: "lightweight-codex-profile-v1", readerTransport: DIRECT });
  let exports = 0;
  await assert.rejects(prepareInstance({ target, commit: "HEAD", "blind-run": path.join(root, "blind"), "author-channel": "lightweight-codex-exec-channel-v1", "codex-profile": file,
    ...overrides }, { repository: root, exportInstance: async () => { exports++; } }), { code: "CODEX_PROFILE_INVALID" });
  assert.equal(exports, 0); await assert.rejects(fs.stat(target), { code: "ENOENT" });
});

async function deployedCopy(t) {
  const root = await temporary(t), destination = path.join(root, "tools/lightweight/blind");
  await fs.mkdir(destination, { recursive: true });
  for (const name of await fs.readdir(blindRoot)) if (/\.(mjs|txt)$/.test(name)) await fs.copyFile(path.join(blindRoot, name), path.join(destination, name));
  return { root, destination };
}
test("DIRECT deployed instruction binds the new version, exact source modules and metadata-only prefix", async t => {
  const f = await deployedCopy(t), result = await deployedCodexInstructionOf(f.root, "neutral-snapshot", DIRECT);
  assert.equal(result.version, DIRECT_INSTRUCTION_VERSION); assert.equal(result.instruction.sha256, DIRECT_INSTRUCTION_SHA);
  assert.equal(result.instruction.file, "tools/lightweight/blind/instruction-codex-direct-v1.txt");
  assert.equal(result.readerTransport, DIRECT); assert.equal(result.spawnPrompt.metadataOnly, true); assert.equal(result.modules.length, 3);
});
test("legacy and TEXT deployed instruction retain their exact old version and fields", async t => {
  const f = await deployedCopy(t);
  for (const protocol of [LEGACY_READ_PROTOCOL, TEXT_READ_PROTOCOL]) {
    const result = await deployedCodexInstructionOf(f.root, "neutral-snapshot", protocol);
    assert.equal(result.version, CODEX_INSTRUCTION); assert.equal(result.instruction.file, "tools/lightweight/blind/instruction-codex-v1.txt");
    assert.equal("modules" in result, false); assert.equal("metadataOnly" in result.spawnPrompt, false);
  }
});
for (const name of ["instruction-codex-direct-v1.txt", "codexDirectInput.mjs", "codexReadTransport.mjs", "codexChannel.mjs"]) {
  test(`DIRECT deployed ${name} substitution refuses before replay`, async t => {
    const f = await deployedCopy(t); await fs.appendFile(path.join(f.destination, name), "\nNeutral alteration.\n");
    await assert.rejects(deployedCodexInstructionOf(f.root, "neutral-snapshot", DIRECT), { code: "INSTRUCTION_NOT_DEPLOYED" });
  });
}
test("DIRECT stage packet replays the complete exact initial input without fabricated tool reading", async t => {
  const root = await temporary(t), f = await qualification(root, 1), before = await fs.readFile(f.manifestFile);
  const result = await codexStageSelftestPacket(f);
  assert.equal(result.stagePacket, true); assert.equal(result.replay.wholeInitialInputObserved, true);
  assert.deepEqual(result.replay.reads, { files: [], calls: 0, allParts: false });
  assert.ok(result.request.equals(f.request)); assert.ok((await fs.readFile(f.manifestFile)).equals(before));
  assert.equal(f.manifest.instruction.version, CODEX_INSTRUCTION, "old packet instruction is not rewritten to DIRECT");
});
test("three distinct synthetic DIRECT qualifications replay; transport mismatches cannot reuse them", async t => {
  const root = await temporary(t), fixtures = [];
  for (let i = 1; i <= 3; i++) fixtures.push(await qualification(root, i));
  const f = fixtures[0], file = path.join(root, "profile.json"), value = { schemaVersion: "lightweight-codex-profile-v1", readerTransport: DIRECT,
    executable: f.executable, sessionsRoot: f.sessionsRoot, authorModel: "neutral-model", contextPin: f.audit.context, observedContextWindow: 123456,
    planningInputTokens: 123000, planningReserve: 456, qualification: fixtures.map(item => item.evidence) };
  const reference = await writeJson(file, value); assert.equal((await loadCodexProfile(reference)).readerTransport, DIRECT);
  await assert.rejects(codexStageSelftestPacket({ ...f, profile: { ...f.profile, readerTransport: TEXT_READ_PROTOCOL } }), { code: "CODEX_STAGE_SELFTEST_INVALID" });
  const wrong = await writeJson(path.join(root, "wrong-profile.json"), { ...value, readerTransport: TEXT_READ_PROTOCOL });
  await assert.rejects(loadCodexProfile(wrong), { code: "CODEX_PROFILE_INVALID" });
});
test("DIRECT stage source or capture identity replacement is refused", async t => {
  const root = await temporary(t), f = await qualification(root, 1);
  await assert.rejects(codexStageSelftestPacket({ ...f, binding: { request: { ...f.binding.request, sha256: "0".repeat(64) } } }), { code: "CODEX_STAGE_SELFTEST_INVALID" });
  await fs.appendFile(f.sourceFile, "Neutral source replacement.");
  await assert.rejects(codexStageSelftestPacket(f), { code: "CODEX_STAGE_SELFTEST_INVALID" });
});
test("stored DIRECT passed flags cannot replace full native input or cleanup", async t => {
  const root = await temporary(t), f = await qualification(root, 1);
  const value = JSON.parse(await fs.readFile(f.evidence.record, "utf8"));
  await fs.writeFile(f.nativeFile, (await fs.readFile(f.nativeFile, "utf8")).replace("Neutral exact request.", "Neutral other request."));
  // Re-pinning selected hashes still cannot authorize an initial prompt that differs from the unchanged manifest.
  value.transcript.sha256 = sha256(await fs.readFile(f.nativeFile));
  const changed = await writeJson(f.evidence.record, value);
  await assert.rejects(codexStageSelftestPacket({ ...f, evidence: { record: changed.file, sha256: changed.sha256 } }), { code: "CODEX_QUALIFICATION_INVALID" });
});
test("DIRECT stage qualification requires actual cleanup receipts, not a forged passed flag", async t => {
  const root = await temporary(t), f = await qualification(root, 1), value = JSON.parse(await fs.readFile(f.evidence.record, "utf8"));
  value.completion.cleanupConfirmed = false;
  await writeJson(path.join(f.recordDir, "completion.json"), value.completion);
  const changed = await writeJson(f.evidence.record, value);
  await assert.rejects(codexStageSelftestPacket({ ...f, evidence: { record: changed.file, sha256: changed.sha256 } }), { code: "CODEX_QUALIFICATION_INVALID" });
});
test("actual-stage public verification still requires independent capture binding, not just a passing probe", async t => {
  const root = await temporary(t), f = await qualification(root, 1), target = path.join(root, "instance"), blindRun = path.join(root, "blind");
  await writeJson(path.join(target, ".lightweight-instance/blind-prepare-record.json"), { target, blindRun, ports: alternate,
    run: { config: { authorChannel: "lightweight-codex-exec-channel-v1", codexStageBinding: "codex-first-request-capture-v2",
      codexModelSelectionPolicy:"codex-explicit-model-selection-v1" } } });
  await assert.rejects(verifyCodexStageSelftest({ target, evidence: f.evidence.record, stage: "reference_intake", "request-source": f.sourceFile,
    "capture-proof": path.join(root, "absent-capture.json") }), { code: "ENOENT" });
  await assert.rejects(fs.stat(path.join(blindRun, "deployment")), { code: "ENOENT" });
});

test("live instance verification reads only the prepared alternate origins (mock fetch, no sockets)", async t => {
  const root = await temporary(t), target = path.join(root, "instance"), blindRun = path.join(root, "blind"), fingerprint = "a".repeat(64), model = "blind-relay/neutral-codex-exec";
  const models = blindModels({ contextTokens: 123456, maxOutputTokens: 1000 }, alternate.relay, model), modelRef = await writeJson(path.join(target, "data/models.json"), models);
  const runtime = path.join(target, "app-data/live-api/blind-relay");
  await writeJson(path.join(blindRun, "run.json"), { relayFinishReasonSidecar: true });
  await writeJson(path.join(target, ".lightweight-instance/blind-prepare-record.json"), { target, blindRun, ports: alternate, fingerprint: { current: fingerprint },
    run: { config: { relayModel: model } }, modelsOverride: { sha256: modelRef.sha256 }, serviceConfig: { environment: blindEnvironment(), relay: { runtime } } });
  const timeout = { workflowStepMs: 5400000, requestMs: 5700000, liveRelayWaitMs: 6000000 }, seen = [], original = globalThis.fetch;
  globalThis.fetch = async given => {
    const url = new URL(given); seen.push(url.origin);
    const body = url.pathname === "/api/health" ? { status: "ready", projectRoot: target, releaseContract: { fingerprint } }
      : url.pathname === "/__autophysicist" ? { status: "ready", releaseContract: { fingerprint } }
        : url.pathname === "/__status" ? { model, runtimeRoot: runtime, pending: [], orphaned: [], retention: { enabled: false }, timeouts: timeout, finishReasonSidecar: { enabled: true } }
          : { timeoutPolicy: timeout, lightweightFlow: true, models };
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const result = await verifyInstance({ target }); assert.equal(result.passed, true, JSON.stringify(result.checks));
    assert.deepEqual([...new Set(seen)].sort(), Object.values(alternate).map(port => `http://127.0.0.1:${port}`).sort());
  } finally { globalThis.fetch = original; }
});
test("declare-limit defaults to the frozen alternate backend; wrong identity causes zero PUT", async t => {
  const root = await temporary(t), target = path.join(root, "instance"), blindRun = path.join(root, "blind"), task = "lw-00000000-0000-4000-8000-000000000001";
  await writeJson(path.join(target, ".lightweight-instance/blind-prepare-record.json"), { target, blindRun, ports: alternate, fingerprint: { current: "a".repeat(64) } });
  await writeJson(path.join(blindRun, "deployment/verify-instance-001.json"), { passed: true });
  await fs.mkdir(path.join(target, "app-data/lightweight/tasks", task), { recursive: true });
  const seen = [];
  await assert.rejects(declareLimit({ target, task, "input-tokens": "123000" }, { fetchImpl: async (given, init) => {
    seen.push([String(given), init?.method ?? "GET"]);
    return new Response(JSON.stringify({ status: "ready", projectRoot: root, releaseContract: { fingerprint: "a".repeat(64) } }), { status: 200 });
  } }), { code: "BACKEND_NOT_TARGET" });
  assert.deepEqual(seen, [["http://127.0.0.1:8792/api/health", "GET"]]);
});
