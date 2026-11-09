// Synthetic offline end-to-end evidence only. No process, Native/API call,
// saved real qualification, task, scientific request or answer is opened.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CODEX_STDOUT_RECOVERED_TRANSPORT_POLICY as V2,
  CODEX_STDOUT_RECOVERED_NETWORK_POLICY as V3, CODEX_STDOUT_RECOVERED_HTTP_POLICY as V4,
  inspectCodexStdoutReconnect } from "../lightweight/blind/codexStdoutReconnect.mjs";
import { auditCodexChannel, codexArguments, codexPromptForManifest,
  loadCodexInstruction } from "../lightweight/blind/codexChannel.mjs";
import { CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES, isCodexAuditRules,
  replayCodexQualification } from "../lightweight/blind/codexAuthor.mjs";
import { codexPublicationAuditRules } from "../lightweight/blind/run.mjs";
import { DIRECT_INPUT_PROTOCOL as DIRECT } from "../lightweight/blind/codexReadTransport.mjs";
import { directInputObservation } from "../lightweight/blind/codexDirectInput.mjs";
import { writePacket } from "../lightweight/blind/packet.mjs";
import { sha256 } from "../lightweight/blind/common.mjs";

const jsonl = rows => Buffer.from(rows.map(JSON.stringify).join("\n") + "\n");
const clone = value => structuredClone(value);
const message = (role, text, phase = null) => ({ type: "response_item", payload: {
  type: "message", role, ...(phase ? { phase } : {}),
  content: [{ type: role === "assistant" ? "output_text" : "input_text", text }],
} });
const modelSelection = { policy: "codex-explicit-model-selection-v1", model: "neutral-network-model" };
const SOCKET = "No such neutral host is known. (os error 11001)";
const stamp = i => `2026-10-31T00:00:${String(i).padStart(2, "0")}.123456Z`;
const log = (i, level, module, text) => `${stamp(i)}  ${level} ${module}: ${text}`;

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-neutral-network-"));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("ap-neutral-network-"));
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}
async function writeJson(file, value) {
  const bytes = Buffer.from(`${JSON.stringify(value)}\n`);
  await fs.writeFile(file, bytes, { flag: "wx" });
  return { file, sha256: sha256(bytes) };
}
async function fixture(t, ordinal = 1) {
  const root = await temporary(t), instruction = await loadCodexInstruction(DIRECT);
  const request = ordinal === 1 ? 'Neutral graph: A -> B; literal label "one".\r\n'
    : "Neutral inventory: bay-7, two boxes, C:\\neutral; 多字节 🙂.\n";
  const manifest = await writePacket({ packetDir: path.join(root, "packet"), requestBytes: Buffer.from(request), instruction });
  const manifestFile = path.join(root, "manifest.json"); await writeJson(manifestFile, manifest);
  const prompt = await codexPromptForManifest(manifest, DIRECT);
  const thread = `00000000-0000-4000-8000-${String(300000 + ordinal).padStart(12, "0")}`;
  const turn = `00000000-0000-4000-8000-${String(400000 + ordinal).padStart(12, "0")}`;
  const answer = `Neutral fixture ${ordinal} answer only.\n`;
  const env = `<environment_context>\n  <cwd>${manifest.packetDir}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-31</current_date>\n  <timezone>Europe/Berlin</timezone>\n  <filesystem><workspace_roots><root>${manifest.packetDir}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;
  const records = [
    { type: "session_meta", payload: { id: thread, source: "exec", cwd: manifest.packetDir,
      cli_version: "neutral-network-build", base_instructions: { text: "Generic neutral system instructions." } } },
    { type: "turn_context", payload: { turn_id: turn, approval_policy: "never",
      sandbox_policy: { type: "read-only" }, model: modelSelection.model } },
    { type: "event_msg", payload: { type: "task_started", turn_id: turn, model_context_window: 475000 } },
    message("developer", "Generic neutral catalogue; no project instructions."), message("user", env),
    { type: "world_state", payload: { full: true, state: {
      agents_md: {}, managed_developer_instructions: {}, persistent_mode: {}, apps_instructions: false,
      plugins_instructions: false, context_window_guidance: "", model: modelSelection.model,
      model_catalog: "0123456789abcdef0123456789abcdef01234567",
      environments: { environments: { local: { cwd: manifest.packetDir, status: "available", shell: "powershell" } },
        current_date: "2026-10-31", timezone: "Europe/Berlin", filesystem: /<filesystem>.*<\/filesystem>/.exec(env)[0] },
    } } },
    message("user", prompt), message("assistant", answer, "final_answer"),
    { type: "event_msg", payload: { type: "task_complete", turn_id: turn, last_agent_message: answer } },
  ];
  const rows = [{ type: "thread.started", thread_id: thread },
    { type: "item.completed", item: { id: "neutral-startup", type: "error", message: "Under-development features enabled: skip_host_skill_discovery." } },
    { type: "turn.started" },
    ...[2, 3, 4, 5].map(n => ({ type: "error", message: `Reconnecting... ${n}/5 (stream disconnected before completion: ${SOCKET})` })),
    { type: "item.completed", item: { id: "neutral-fallback", type: "error", message: `Falling back from WebSockets to HTTPS transport. stream disconnected before completion: ${SOCKET}` } },
    { type: "error", message: "Reconnecting... waiting for network (Connection failed: error sending request)" },
    { type: "item.completed", item: { id: "neutral-final", type: "agent_message", text: answer } },
    { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }];
  const stderr = [log(0, "ERROR", "codex_models_manager::manager", "failed to refresh available models: Connection failed: error sending request")];
  for (let n = 1; n <= 5; n++) {
    stderr.push(log(2 * n - 1, "WARN", "codex_core::responses_retry",
      `stream disconnected - retrying sampling request (${n}/5 in 100ms)... turn_id=${turn} retries=${n} max_retries=5 sampling_error=stream disconnected before completion: ${n === 1 ? "idle timeout waiting for websocket" : SOCKET}`));
    stderr.push(log(2 * n, "ERROR", "codex_api::endpoint::responses_websocket",
      `failed to connect to websocket: IO error: ${SOCKET}, url: wss://chatgpt.com/backend-api/codex/responses`));
  }
  stderr.push(log(11, "WARN", "codex_core::client", "falling back to HTTP"),
    log(12, "WARN", "codex_core::responses_retry", `stream connection failed; waiting to retry turn_id=${turn} error=Connection failed: error sending request retry_delay=5s`));
  return { root, manifest, manifestFile, prompt, thread, turn, answer, records, rows, stderr: stderr.join("\n") + "\n" };
}
const audit = (f, extra = {}) => auditCodexChannel({ transcriptBytes: jsonl(f.records), stdoutBytes: jsonl(f.rows),
  stderrBytes: Buffer.from(f.stderr), exitCode: 0, manifest: f.manifest, expectedPrompt: f.prompt,
  readerTransport: DIRECT, requireAllParts: true, stdoutReconnectPolicy: V3, ...extra });

// Real replay consumer with synthetic, never-executed launch/completion files.
async function qualification(f, { directory = "qualification", alterLaunch = v => v,
  alterCompletion = v => v, alterRecorded = v => v, policy = V3 } = {}) {
  const recordDir = path.join(f.root, directory); await fs.mkdir(recordDir);
  const executable = path.join(recordDir, "never-executed-neutral.bin");
  await fs.writeFile(executable, "Neutral placeholder, never launched.\n", { flag: "wx" });
  const stdout = jsonl(f.rows), stderr = Buffer.from(f.stderr), transcript = jsonl(f.records);
  const nativeFile = path.join(recordDir, "neutral-native.jsonl");
  await fs.writeFile(nativeFile, transcript, { flag: "wx" });
  await fs.writeFile(path.join(recordDir, "stdout.jsonl"), stdout, { flag: "wx" });
  await fs.writeFile(path.join(recordDir, "stderr.txt"), stderr, { flag: "wx" });
  const channel = await audit(f, { stdoutReconnectPolicy: policy }); assert.equal(channel.passed, true, JSON.stringify(channel.findings));
  const input = directInputObservation(f.manifest, f.prompt);
  const inputRef = await writeJson(path.join(recordDir, "direct-input.json"), input);
  const launch = alterLaunch({ schemaVersion: "lightweight-codex-launch-v1", startedAt: "2026-10-31T00:00:00.000Z",
    executable, executableSha256: sha256(await fs.readFile(executable)), modelSelection,
    args: codexArguments({ packetDir: f.manifest.packetDir, manifestFile: f.manifestFile, readerTransport: DIRECT, modelSelection }),
    cwd: f.manifest.packetDir, manifestFile: f.manifestFile, manifestSha256: sha256(await fs.readFile(f.manifestFile)),
    readerTransport: DIRECT, stdoutReconnectPolicy: policy, promptSha256: sha256(f.prompt), promptBytes: Buffer.byteLength(f.prompt),
    input: input.input, directInputSha256: inputRef.sha256, timeoutMs: 1000, cleanupGraceMs: 1000,
    maxOutputBytes: 32 * 1024 * 1024, requireAllParts: true });
  const launchRef = await writeJson(path.join(recordDir, "launch.json"), launch);
  const completion = alterCompletion({ schemaVersion: "lightweight-codex-process-v1", passed: true, pid: 777,
    exitCode: 0, signal: null, startupError: null, timedOut: false, interrupted: null,
    outputLimitExceeded: false, stopReasons: [], closeConfirmed: true, cleanupConfirmed: true, logsComplete: true,
    cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [], rootIdentity: { pid: 777, parentPid: 1, creationTime: "123456" },
    timeoutMs: 1000, cleanupGraceMs: 1000, elapsedMs: 1, maxOutputBytes: 32 * 1024 * 1024,
    observedBytes: { stdout: stdout.length, stderr: stderr.length }, capturedBytes: { stdout: stdout.length, stderr: stderr.length },
    observedSha256: { stdout: sha256(stdout), stderr: sha256(stderr) }, stdoutSha256: sha256(stdout), stderrSha256: sha256(stderr), launchSha256: launchRef.sha256 });
  await writeJson(path.join(recordDir, "completion.json"), completion);
  const recorded = alterRecorded({ ...channel, nativeTranscript: nativeFile, launchSha256: launchRef.sha256,
    transcript: { ...channel.transcript, sha256: sha256(transcript), bytes: transcript.length }, completion });
  const reference = await writeJson(path.join(recordDir, "audit.json"), recorded);
  return { reference: { record: reference.file, sha256: reference.sha256 }, pin: channel.context, window: channel.observedContextWindow };
}

test("v3 formal publication is explicitly launch-bound and cannot upgrade an old extraction", () => {
  assert.equal(CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES, "codex-formal-v7");
  assert.equal(isCodexAuditRules(CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES), true);
  assert.equal(codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: V2 }), "codex-formal-v6");
  assert.equal(codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: V3 }), "codex-formal-v7");
  const previousExtraction = { auditRulesVersion: "codex-formal-v7", stdoutReconnectPolicy: V3, stdoutReconnect: {} };
  assert.equal(codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: V3, previousExtraction }), "codex-formal-v7");
  for (const change of [{ stdoutReconnectPolicy: null, previousExtraction }, { stdoutReconnectPolicy: V2, previousExtraction },
    { stdoutReconnectPolicy: V3, previousExtraction: { auditRulesVersion: "codex-formal-v6", stdoutReconnectPolicy: V2, stdoutReconnect: {} } },
    { stdoutReconnectPolicy: V3, previousExtraction: { auditRulesVersion: "codex-formal-v7", stdoutReconnectPolicy: V3 } }])
    assert.throws(() => codexPublicationAuditRules({ readerTransport: DIRECT, ...change }));
  assert.throws(() => codexPublicationAuditRules({ readerTransport: "codex-packet-text-v1", stdoutReconnectPolicy: V3 }));
});

test("two whole-input neutral channels recover only within the same completed invocation", async t => {
  for (const ordinal of [1, 2]) await t.test(`neutral-${ordinal}`, async () => {
    const f = await fixture(t, ordinal), originals = { records: clone(f.records), rows: clone(f.rows), stderr: f.stderr };
    const strict = await audit(f, { stdoutReconnectPolicy: null }); assert.equal(strict.passed, false);
    const old = await audit(f, { stdoutReconnectPolicy: V2 }); assert.equal(old.passed, false);
    assert.ok(old.findings.includes("stdout_reconnect_policy_invalid"));
    const result = await audit(f, { pin: old.context });
    assert.equal(result.passed, true, JSON.stringify(result.findings)); assert.equal(result.auditRulesVersion, "codex-channel-v7");
    assert.equal(result.wholeInitialInputObserved, true); assert.deepEqual(result.context, old.context);
    assert.equal(result.answer.text, f.answer); assert.equal(result.stdoutReconnect.stderrCorrelation.matched, true);
    assert.equal(result.stdoutReconnect.stdoutSha256, sha256(jsonl(f.rows)));
    assert.equal(result.stdoutReconnect.stderrSha256, sha256(Buffer.from(f.stderr)));
    assert.equal(result.stdoutReconnect.authorMutationAuthorized, false); assert.equal(result.stdoutReconnect.passedUnattended, false);
    assert.equal(JSON.stringify(result.stdoutReconnect).includes(f.answer.trim()), false);
    assert.deepEqual({ records: f.records, rows: f.rows, stderr: f.stderr }, originals);
  });
});

test("recovered stderr never waives input, non-base context, tools or unique matching final delivery", async t => {
  const base = await fixture(t), pin = (await audit(base)).context;
  const mutations = [
    ["partial whole input", f => { f.records.find(r => r.payload?.role === "user" && r.payload.content[0].text === f.prompt).payload.content[0].text = f.prompt.slice(0, -1); }, "direct_initial_input_not_exact_single_block"],
    ["extra user", f => { f.records.splice(-2, 0, message("user", "Neutral extra input.")); }, "operator_input_or_spawn_difference"],
    ["developer drift", f => { f.records.find(r => r.payload?.role === "developer").payload.content[0].text += " Changed."; }, "untested_codex_context"],
    ["world drift", f => { f.records.find(r => r.type === "world_state").payload.state.model_catalog = "abcdef0123456789abcdef0123456789abcdef01"; }, "untested_codex_context"],
    ["base drift", f => { f.records[0].payload.base_instructions.text += " Changed."; }, "untested_codex_context"],
    ["Native tool", f => { f.records.splice(-2, 0, { type: "response_item", payload: { type: "function_call", name: "shell", call_id: "neutral-tool", arguments: "{}" } }); }, "direct_author_used_tool"],
    ["Native error", f => { f.records.splice(-2, 0, { type: "event_msg", payload: { type: "error" } }); }, "interruption_error_or_compaction"],
    ["compaction", f => { f.records.splice(-2, 0, { type: "compacted", payload: {} }); }, "author_context_compacted"],
    ["missing final", f => { f.records.splice(-2, 1); }, "final_delivery_mismatch"],
    ["duplicate Native final", f => { f.records.splice(-1, 0, clone(f.records.at(-2))); }, "final_delivery_mismatch"],
    ["stdout final differs", f => { f.rows.at(-2).item.text = "Another neutral final."; }, "stdout_final_mismatch"],
    ["duplicate stdout final", f => { f.rows.splice(-1, 0, clone(f.rows.at(-2))); }, "stdout_reconnect_policy_invalid"],
    ["unrecovered terminal failure", f => { f.rows.at(-1).type = "turn.failed"; }, "cli_completion_not_confirmed"],
  ];
  for (const [name, mutate, finding] of mutations) await t.test(name, async () => {
    const f = { ...base, records: clone(base.records), rows: clone(base.rows) }; mutate(f);
    const result = await audit(f, { pin }); assert.equal(result.passed, false, name);
    assert.ok(result.findings.includes(finding), `${name}: ${JSON.stringify(result.findings)}`);
  });
  const failed = await audit(base, { pin, exitCode: 1 }); assert.equal(failed.passed, false);
  assert.ok(failed.findings.includes("cli_completion_not_confirmed"));
});

test("v3 qualification replay retains policy, proof, process time limits, exact window and normal closure", async t => {
  const f = await fixture(t), q = await qualification(f), replay = await replayCodexQualification(q.reference, q.pin, q.window);
  assert.equal(replay.passed, true); assert.equal(replay.auditRulesVersion, "codex-channel-v7");
  assert.equal(replay.launch.stdoutReconnectPolicy, V3); assert.equal(replay.wholeInitialInputObserved, true);
  await assert.rejects(replayCodexQualification(q.reference, q.pin, 258400), e => e.code === "CODEX_QUALIFICATION_INVALID");
  const changedPin = clone(q.pin); changedPin.developers[0].sha256 = "0".repeat(64);
  await assert.rejects(replayCodexQualification(q.reference, changedPin, q.window), e => e.code === "CODEX_QUALIFICATION_INVALID");
  const cases = [
    ["null policy cannot borrow v7", { alterLaunch: v => { delete v.stdoutReconnectPolicy; return v; } }, "CODEX_STDOUT_DIAGNOSTIC_POLICY_UNBOUND"],
    ["v2 policy cannot borrow v7", { alterLaunch: v => ({ ...v, stdoutReconnectPolicy: V2 }) }, "CODEX_STDOUT_DIAGNOSTIC_POLICY_UNBOUND"],
    ["original failed audit stays failed", { alterRecorded: v => ({ ...v, passed: false }) }, "CODEX_QUALIFICATION_INVALID"],
    ["proof is immutable", { alterRecorded: v => ({ ...v, stdoutReconnect: { ...v.stdoutReconnect, diagnosticLineNumbers: [999] } }) }, "CODEX_STDOUT_DIAGNOSTIC_POLICY_CHANGED"],
    ["deadline expired", { alterCompletion: v => ({ ...v, timedOut: true, elapsedMs: 1001, stopReasons: ["timeout"] }) }, "CODEX_QUALIFICATION_INVALID"],
    ["process lifetime exceeds recorded bounds", { alterCompletion: v => ({ ...v, elapsedMs: 2001 }) }, "CODEX_QUALIFICATION_INVALID"],
    ["cleanup missing", { alterCompletion: v => ({ ...v, cleanupConfirmed: false }) }, "CODEX_QUALIFICATION_INVALID"],
    ["logs incomplete", { alterCompletion: v => ({ ...v, logsComplete: false }) }, "CODEX_QUALIFICATION_INVALID"],
  ];
  for (const [index, [name, options, code]] of cases.entries()) await t.test(name, async () => {
    const bad = await qualification(f, { directory: `negative-${index}`, ...options });
    await assert.rejects(replayCodexQualification(bad.reference, bad.pin, bad.window), e => e.code === code);
  });
});

const WS = "wss://chatgpt.com/backend-api/codex/responses";
const httpReason = n => `unexpected status 403 Forbidden: Unknown error, url: ${WS}, cf-ray: ${String(n).padStart(16, "0")}-NTR`;
async function httpFixture(t, ordinal = 1, prewarm = true) {
  const f = await fixture(t, ordinal);
  f.rows = [f.rows[0], f.rows[1], f.rows[2],
    ...[2, 3, 4, 5].map(n => ({ type: "error", message: `Reconnecting... ${n}/5 (${httpReason(n)})` })),
    f.rows.at(-2), f.rows.at(-1)];
  const stderr = [], wsError = "failed to connect to websocket: HTTP error: 403 Forbidden, url: " + WS;
  if (prewarm) stderr.push(log(0, "ERROR", "codex_api::endpoint::responses_websocket", wsError),
    log(1, "WARN", "codex_core::session::startup_prewarm", "startup websocket prewarm setup failed: " + httpReason(0)));
  for (let n = 1; n <= 5; n++) stderr.push(log(2 * n, "ERROR", "codex_api::endpoint::responses_websocket", wsError),
    log(2 * n + 1, "WARN", "codex_core::responses_retry",
      `stream disconnected - retrying sampling request (${n}/5 in 100ms)... turn_id=${f.turn} retries=${n} max_retries=5 sampling_error=${httpReason(n)}`));
  f.stderr = stderr.join("\n") + "\n";
  return f;
}
const httpInspect = (f, extra = {}) => inspectCodexStdoutReconnect({ stdoutBytes: jsonl(f.rows), stderrBytes: Buffer.from(f.stderr),
  expectedThreadId: f.thread, expectedTurnId: f.turn, policy: V4, ...extra });

test("v4 recovered HTTP403 is opt-in, byte-preserving and complete-input bound for two neutral inputs", async t => {
  for (const ordinal of [1, 2]) await t.test(`http-neutral-${ordinal}`, async () => {
    const f = await httpFixture(t, ordinal, ordinal === 1), original = clone(f);
    for (const policy of [null, V2, V3]) assert.equal((await audit(f, { stdoutReconnectPolicy: policy })).passed, false);
    const result = await audit(f, { stdoutReconnectPolicy: V4 });
    assert.equal(result.passed, true, JSON.stringify(result.findings));
    assert.equal(result.auditRulesVersion, "codex-channel-v8");
    assert.equal(result.wholeInitialInputObserved, true); assert.equal(result.answer.text, f.answer);
    assert.deepEqual(result.stdoutReconnect.diagnosticLineNumbers, [4, 5, 6, 7]);
    assert.deepEqual(result.stdoutReconnect.attempts, [2, 3, 4, 5]);
    assert.deepEqual(result.stdoutReconnect.stderrCorrelation.attempts, [1, 2, 3, 4, 5]);
    assert.equal(result.stdoutReconnect.stderrCorrelation.matched, true);
    assert.equal(result.stdoutReconnect.stdoutSha256, sha256(jsonl(f.rows)));
    assert.equal(result.stdoutReconnect.stderrSha256, sha256(Buffer.from(f.stderr)));
    assert.equal(JSON.stringify(result.stdoutReconnect).includes(f.answer.trim()), false);
    assert.equal(result.stdoutReconnect.authorMutationAuthorized, false);
    assert.equal(result.stdoutReconnect.passedUnattended, false); assert.deepEqual(f, original);
  });
  const dns = await fixture(t, 3);
  assert.equal((await audit(dns, { stdoutReconnectPolicy: V4 })).passed, true, "v4 preserves valid v3 input without altering it");
});

test("v4 HTTP403 never exempts identity, input, context, capabilities or matching unique final", async t => {
  const base = await httpFixture(t), context = (await audit(base, { stdoutReconnectPolicy: V4 })).context;
  const mutations = [
    ["partial input", f => { f.records.find(r => r.payload?.role === "user" && r.payload.content[0].text === f.prompt).payload.content[0].text = f.prompt.slice(1); }],
    ["extra user", f => f.records.splice(-2, 0, message("user", "Another input."))],
    ["context drift", f => { f.records[0].payload.base_instructions.text += " Changed."; }],
    ["tool", f => f.records.splice(-2, 0, { type: "response_item", payload: { type: "function_call", name: "shell", call_id: "tool", arguments: "{}" } })],
    ["compaction", f => f.records.splice(-2, 0, { type: "compacted", payload: {} })],
    ["different final", f => { f.rows.at(-2).item.text = "Different answer."; }],
    ["second final", f => f.records.splice(-1, 0, clone(f.records.at(-2)))],
    ["second thread", f => f.rows.unshift(clone(f.rows[0]))],
    ["second turn", f => f.rows.splice(3, 0, { type: "turn.started" })],
    ["turn failed", f => { f.rows.at(-1).type = "turn.failed"; }],
  ];
  for (const [name, mutate] of mutations) await t.test(name, async () => {
    const f = { ...base, rows: clone(base.rows), records: clone(base.records) }; mutate(f);
    assert.equal((await audit(f, { stdoutReconnectPolicy: V4, pin: context })).passed, false, name);
  });
  assert.equal((await audit(base, { stdoutReconnectPolicy: V4, exitCode: 1 })).passed, false);
});

test("v4 HTTP403 strict grammar rejects malformed, unknown, misordered and uncorrelated records", async t => {
  const base = await httpFixture(t);
  const cases = [
    ["other status", f => { f.rows[3].message = f.rows[3].message.replace("403", "401"); }],
    ["unknown body", f => { f.rows[3].message = f.rows[3].message.replace("Unknown error", "untrusted arbitrary text"); }],
    ["extra field", f => { f.rows[3].extra = true; }],
    ["wrong message type", f => { f.rows[3].message = [f.rows[3].message]; }],
    ["wrong endpoint", f => { f.rows[3].message = f.rows[3].message.replace("chatgpt.com", "example.org"); }],
    ["wrong ray shape", f => { f.rows[3].message = f.rows[3].message.replace("-NTR", "-ntr"); }],
    ["wrong retry count", f => { f.rows[3].message = f.rows[3].message.replace("2/5", "1/5"); }],
    ["missing retry", f => f.rows.splice(3, 1)],
    ["duplicate retry", f => f.rows.splice(3, 0, clone(f.rows[3]))],
    ["post-final error", f => { const error = f.rows.splice(3, 1)[0]; f.rows.splice(-1, 0, error); }],
    ["coerced startup message", f => { f.rows[1].item.message = [f.rows[1].item.message]; }],
    ["unknown stderr", f => { f.stderr += log(59, "WARN", "unknown_module", "unknown") + "\n"; }],
    ["wrong stderr endpoint", f => { f.stderr = f.stderr.replace(WS, "wss://example.org"); }],
    ["mismatched turn", f => { f.stderr = f.stderr.replace(f.turn, "00000000-0000-4000-8000-999999999999"); }],
    ["wrong delay", f => { f.stderr = f.stderr.replace("100ms", "31s"); }],
    ["zero delay", f => { f.stderr = f.stderr.replace("100ms", "0ms"); }],
    ["wrong retry max", f => { f.stderr = f.stderr.replace("max_retries=5", "max_retries=6"); }],
    ["wrong level", f => { f.stderr = f.stderr.replace("ERROR", "WARN"); }],
    ["wrong timestamp", f => { f.stderr = f.stderr.replace("2026-10-31", "2026-02-31"); }],
    ["wrong correlation", f => { f.stderr = f.stderr.replace(httpReason(2), httpReason(9)); }],
    ["missing stderr event", f => { f.stderr = f.stderr.split("\n").slice(1).join("\n"); }],
    ["out of order stderr", f => { const lines = f.stderr.trim().split("\n"); [lines[2], lines[3]] = [lines[3], lines[2]]; f.stderr = lines.join("\n"); }],
    ["nonmonotonic stderr", f => { f.stderr = f.stderr.replace(stamp(11), stamp(0)); }],
  ];
  for (const [name, mutate] of cases) await t.test(name, () => {
    const f = { ...base, rows: clone(base.rows) }; mutate(f);
    const out = httpInspect(f); assert.equal(out.eligibleDiagnosticOnly, false, name); assert.ok(out.findings.length > 0, name);
  });
  for (const [name, extra] of [
    ["no stderr", { stderrBytes: null }],
    ["wrong expected thread", { expectedThreadId: "00000000-0000-4000-8000-999999999999" }],
    ["duplicate JSON key", { stdoutBytes: Buffer.from(jsonl(base.rows).toString().replace('"type":"error"', '"type":"error","type":"error"')) }],
    ["invalid utf8", { stdoutBytes: Buffer.concat([jsonl(base.rows), Buffer.from([255])]) }],
  ]) await t.test(name, () => assert.equal(httpInspect(base, extra).eligibleDiagnosticOnly, false));
});

test("v4 HTTP qualification replay pins the new policy, whole input, closure and original proof", async t => {
  const f = await httpFixture(t), q = await qualification(f, { policy: V4 });
  const replay = await replayCodexQualification(q.reference, q.pin, q.window);
  assert.equal(replay.passed, true); assert.equal(replay.auditRulesVersion, "codex-channel-v8");
  assert.equal(replay.launch.stdoutReconnectPolicy, V4);
  assert.equal(replay.wholeInitialInputObserved, true);
  for (const [i, options] of [
    { alterLaunch: value => ({ ...value, stdoutReconnectPolicy: V3 }) },
    { alterRecorded: value => ({ ...value, passed: false }) },
    { alterRecorded: value => ({ ...value, stdoutReconnect: { ...value.stdoutReconnect, diagnosticLineNumbers: [999] } }) },
    { alterCompletion: value => ({ ...value, cleanupConfirmed: false }) },
    { alterCompletion: value => ({ ...value, timedOut: true, elapsedMs: 1001, stopReasons: ["timeout"] }) },
  ].entries()) {
    const bad = await qualification(f, { policy: V4, directory: `http-negative-${i}`, ...options });
    await assert.rejects(replayCodexQualification(bad.reference, bad.pin, bad.window));
  }
});
