// Synthetic offline transport/channel fixtures only. No process/model/API is
// launched, and no saved real qualification or scientific result is opened.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CODEX_STDOUT_RECONNECT_POLICY as V1,
  CODEX_STDOUT_RECOVERED_TRANSPORT_POLICY as V2,
  CODEX_STDOUT_RECOVERED_NETWORK_POLICY as V3,
  isCodexStdoutReconnectPolicy, codexStdoutReconnectAuditRules,
  inspectCodexStdoutReconnect } from "../lightweight/blind/codexStdoutReconnect.mjs";
import { auditCodexChannel, codexArguments, codexPromptForManifest,
  loadCodexInstruction } from "../lightweight/blind/codexChannel.mjs";
import { replayCodexQualification } from "../lightweight/blind/codexAuthor.mjs";
import { codexPublicationAuditRules } from "../lightweight/blind/run.mjs";
import { DIRECT_INPUT_PROTOCOL as DIRECT } from "../lightweight/blind/codexReadTransport.mjs";
import { directInputObservation } from "../lightweight/blind/codexDirectInput.mjs";
import { writePacket } from "../lightweight/blind/packet.mjs";
import { sha256 } from "../lightweight/blind/common.mjs";
import { CODEX_STDOUT_RECOVERED_HTTP_POLICY as V4,
  CODEX_STDOUT_RECOVERED_HTTP_AUDIT_RULES } from "../lightweight/blind/codexStdoutReconnect.mjs";
import { CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES, isCodexAuditRules,
  codexPermanentAuditFindings } from "../lightweight/blind/codexAuthor.mjs";

const jsonl = (rows, eol = "\n") => Buffer.from(rows.map(JSON.stringify).join(eol) + eol);
const clone = value => structuredClone(value);
const message = (role, text, phase = null) => ({ type: "response_item", payload: {
  type: "message", role, ...(phase ? { phase } : {}),
  content: [{ type: role === "assistant" ? "output_text" : "input_text", text }],
} });
const modelSelection = { policy: "codex-explicit-model-selection-v1", model: "neutral-recovered-model" };
const inputs = [
  { name: "directed-graph", request: "Neutral directed graph fixture. Preserve vertices A, B and the literal edge label \"one\".\r\nNo research claim.\n" },
  { name: "warehouse", request: "Neutral warehouse fixture: bay-7, two sealed boxes, path C:\\neutral; 多字节 🙂.\nNo research claim.\n" },
];
const environment = cwd => `<environment_context>\n  <cwd>${cwd}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-19</current_date>\n  <timezone>Europe/Berlin</timezone>\n  <filesystem><workspace_roots><root>${cwd}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-neutral-recovered-"));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("ap-neutral-recovered-"));
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}
async function writeJson(file, value) {
  const bytes = Buffer.from(`${JSON.stringify(value)}\n`);
  await fs.writeFile(file, bytes, { flag: "wx" });
  return { file, sha256: sha256(bytes) };
}

async function channelFixture(t, input = inputs[0], ordinal = 1) {
  const root = await temporary(t), instruction = await loadCodexInstruction(DIRECT);
  const manifest = await writePacket({ packetDir: path.join(root, input.name),
    requestBytes: Buffer.from(input.request), instruction });
  const manifestFile = path.join(root, "manifest.json"); await writeJson(manifestFile, manifest);
  const prompt = await codexPromptForManifest(manifest, DIRECT), env = environment(manifest.packetDir);
  const thread = `00000000-0000-4000-8000-${String(100000 + ordinal).padStart(12, "0")}`;
  const turn = `00000000-0000-4000-8000-${String(200000 + ordinal).padStart(12, "0")}`;
  const answer = `Neutral ${input.name} fixture answer only.\n`;
  const records = [
    { type: "session_meta", payload: { id: thread, source: "exec", cwd: manifest.packetDir,
      cli_version: "neutral-recovered-build", base_instructions: { text: "Generic offline neutral system instructions." } } },
    { type: "turn_context", payload: { turn_id: turn, approval_policy: "never",
      sandbox_policy: { type: "read-only" }, model: modelSelection.model } },
    { type: "event_msg", payload: { type: "task_started", turn_id: turn, model_context_window: 475000 } },
    message("developer", "Generic offline neutral catalogue; no project instructions."),
    message("user", env),
    { type: "world_state", payload: { full: true, state: {
      agents_md: {}, managed_developer_instructions: {}, persistent_mode: {},
      apps_instructions: false, plugins_instructions: false, context_window_guidance: "",
      model: modelSelection.model, model_catalog: "0123456789abcdef0123456789abcdef01234567",
      environments: { environments: { local: { cwd: manifest.packetDir, status: "available", shell: "powershell" } },
        current_date: "2026-10-19", timezone: "Europe/Berlin", filesystem: /<filesystem>.*<\/filesystem>/.exec(env)[0] },
    } } },
    message("user", prompt), message("assistant", answer, "final_answer"),
    { type: "event_msg", payload: { type: "task_complete", turn_id: turn, last_agent_message: answer } },
  ];
  const rows = [{ type: "thread.started", thread_id: thread }, { type: "turn.started" },
    { type: "item.completed", item: { id: "neutral-final", type: "agent_message", text: answer } },
    { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }];
  return { root, manifest, manifestFile, prompt, thread, turn, answer, records, rows, stderr: "" };
}
const channelAudit = (f, extra = {}) => auditCodexChannel({ transcriptBytes: jsonl(f.records), stdoutBytes: jsonl(f.rows),
  stderrBytes: Buffer.from(f.stderr), exitCode: 0, manifest: f.manifest, expectedPrompt: f.prompt,
  readerTransport: DIRECT, requireAllParts: true, ...extra });
const inspect = (f, extra = {}) => inspectCodexStdoutReconnect({ stdoutBytes: jsonl(f.rows), stderrBytes: Buffer.from(f.stderr),
  expectedThreadId: f.thread, expectedTurnId: f.turn, policy: V2, ...extra });

const SOCKET = "No such host is known. (os error 11001)";
const RESET = "A neutral peer closed the connection. (os error 10054)";
const NETWORK_WAIT = "Reconnecting... waiting for network (Connection failed: error sending request)";
const stamp = i => `2026-10-19T00:00:${String(i).padStart(2, "0")}.123456Z`;
const log = (i, level, module, text) => `${stamp(i)}  ${level} ${module}: ${text}`;

function recovered(f, { websocket = true, waits = 2, firstReset = false } = {}) {
  const diagnostics = websocket ? [
    ...[2, 3, 4, 5].map(n => ({ type: "error", message: `Reconnecting... ${n}/5 (stream disconnected before completion: ${SOCKET})` })),
    { type: "item.completed", item: { id: "neutral-fallback", type: "error",
      message: `Falling back from WebSockets to HTTPS transport. stream disconnected before completion: ${SOCKET}` } },
  ] : [];
  diagnostics.push(...Array.from({ length: waits }, () => ({ type: "error", message: NETWORK_WAIT })));
  const stderr = [];
  if (websocket) {
    for (let n = 1; n <= 5; n++) {
      stderr.push(log(2 * n - 1, "WARN", "codex_core::responses_retry",
        `stream disconnected - retrying sampling request (${n}/5 in 100ms)... turn_id=${f.turn} retries=${n} max_retries=5 sampling_error=stream disconnected before completion: ${firstReset && n === 1 ? RESET : SOCKET}`));
      stderr.push(log(2 * n, "ERROR", "codex_api::endpoint::responses_websocket",
        `failed to connect to websocket: IO error: ${SOCKET}, url: wss://chatgpt.com/backend-api/codex/responses`));
    }
    stderr.push(log(11, "WARN", "codex_core::client", "falling back to HTTP"));
  }
  for (let n = 0; n < waits; n++) stderr.push(log(12 + n, "WARN", "codex_core::responses_retry",
    `stream connection failed; waiting to retry turn_id=${f.turn} error=Connection failed: error sending request retry_delay=5s`));
  return { ...f, rows: [f.rows[0],
    { type: "item.completed", item: { id: "neutral-startup", type: "error", message: "Under-development features enabled: skip_host_skill_discovery." } },
    f.rows[1], ...diagnostics, ...f.rows.slice(2)], stderr: stderr.join("\n") + "\n" };
}

// Records a local synthetic qualification for the real read-only consumer. The
// placeholder executable and PID are fixture bytes, never actually executed.
async function qualification(f, { directory = "qualification", alterRecorded = value => value,
  alterLaunch = value => value, alterCompletion = value => value, alterTranscript = value => value } = {}) {
  const recordDir = path.join(f.root, directory); await fs.mkdir(recordDir);
  const executable = path.join(recordDir, "never-executed-neutral.bin");
  await fs.writeFile(executable, "Neutral placeholder; not an executable launch.\n", { flag: "wx" });
  const stdout = jsonl(f.rows), stderr = Buffer.from(f.stderr), transcript = jsonl(alterTranscript(clone(f.records)));
  const nativeFile = path.join(recordDir, "neutral-native.jsonl");
  await fs.writeFile(nativeFile, transcript, { flag: "wx" });
  await fs.writeFile(path.join(recordDir, "stdout.jsonl"), stdout, { flag: "wx" });
  await fs.writeFile(path.join(recordDir, "stderr.txt"), stderr, { flag: "wx" });
  const audit = await channelAudit(f, { stdoutReconnectPolicy: V2 });
  assert.equal(audit.passed, true, JSON.stringify(audit.findings));
  const input = directInputObservation(f.manifest, f.prompt);
  const inputRef = await writeJson(path.join(recordDir, "direct-input.json"), input);
  const launch = alterLaunch({ schemaVersion: "lightweight-codex-launch-v1", startedAt: "2026-10-19T00:00:00.000Z",
    executable, executableSha256: sha256(await fs.readFile(executable)), modelSelection,
    args: codexArguments({ packetDir: f.manifest.packetDir, manifestFile: f.manifestFile, readerTransport: DIRECT, modelSelection }),
    cwd: f.manifest.packetDir, manifestFile: f.manifestFile, manifestSha256: sha256(await fs.readFile(f.manifestFile)),
    readerTransport: DIRECT, stdoutReconnectPolicy: V2, promptSha256: sha256(f.prompt), promptBytes: Buffer.byteLength(f.prompt),
    input: input.input, directInputSha256: inputRef.sha256, timeoutMs: 1000, cleanupGraceMs: 1000,
    maxOutputBytes: 32 * 1024 * 1024, requireAllParts: true });
  const launchRef = await writeJson(path.join(recordDir, "launch.json"), launch);
  const completion = alterCompletion({ schemaVersion: "lightweight-codex-process-v1", passed: true, pid: 777,
    exitCode: 0, signal: null, startupError: null, timedOut: false, interrupted: null,
    outputLimitExceeded: false, stopReasons: [], closeConfirmed: true, cleanupConfirmed: true,
    logsComplete: true, cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [],
    rootIdentity: { pid: 777, parentPid: 1, creationTime: "123456" }, timeoutMs: 1000, cleanupGraceMs: 1000,
    elapsedMs: 1, maxOutputBytes: 32 * 1024 * 1024,
    observedBytes: { stdout: stdout.length, stderr: stderr.length }, capturedBytes: { stdout: stdout.length, stderr: stderr.length },
    observedSha256: { stdout: sha256(stdout), stderr: sha256(stderr) },
    stdoutSha256: sha256(stdout), stderrSha256: sha256(stderr), launchSha256: launchRef.sha256 });
  await writeJson(path.join(recordDir, "completion.json"), completion);
  const recorded = alterRecorded({ ...audit, nativeTranscript: nativeFile, launchSha256: launchRef.sha256,
    transcript: { ...audit.transcript, sha256: sha256(transcript), bytes: transcript.length }, completion });
  const auditRef = await writeJson(path.join(recordDir, "audit.json"), recorded);
  return { reference: { record: auditRef.file, sha256: auditRef.sha256 }, pin: audit.context,
    window: audit.observedContextWindow, recordDir };
}

test("diagnostic version dispatch keeps null strict and v1/v2 fixed with explicit v3 recognition", () => {
  assert.equal(V1, "codex-stdout-reconnect-503-v1");
  assert.equal(V2, "codex-stdout-recovered-transport-v2");
  assert.equal(codexStdoutReconnectAuditRules(null), null);
  assert.equal(codexStdoutReconnectAuditRules(V1), "codex-channel-v5");
  assert.equal(codexStdoutReconnectAuditRules(V2), "codex-channel-v6");
  assert.equal(V3, "codex-stdout-recovered-network-v3");
  assert.equal(codexStdoutReconnectAuditRules(V3), "codex-channel-v7");
  for (const value of [V1, V2, V3]) assert.equal(isCodexStdoutReconnectPolicy(value), true);
  for (const value of [null, undefined, "", true, {}, "unknown", "codex-stdout-recovered-transport-v3", "codex-stdout-recovered-network-v4"]) {
    assert.equal(isCodexStdoutReconnectPolicy(value), false);
    if (value !== null) assert.throws(() => codexStdoutReconnectAuditRules(value));
  }
});

test("publication version is launch-bound and cannot upgrade an immutable old extraction", () => {
  assert.equal(codexPublicationAuditRules({ readerTransport: DIRECT }), "codex-formal-v4");
  assert.equal(codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: V1 }), "codex-formal-v5");
  assert.equal(codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: V2 }), "codex-formal-v6");
  for (const [policy, version] of [[V1, "codex-formal-v5"], [V2, "codex-formal-v6"]]) {
    const previousExtraction = { auditRulesVersion: version, stdoutReconnectPolicy: policy, stdoutReconnect: {} };
    assert.equal(codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: policy, previousExtraction }), version);
    assert.throws(() => codexPublicationAuditRules({ readerTransport: DIRECT, previousExtraction }));
    assert.throws(() => codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: policy,
      previousExtraction: { ...previousExtraction, stdoutReconnectPolicy: policy === V1 ? V2 : V1 } }));
    assert.throws(() => codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: policy,
      previousExtraction: { auditRulesVersion: version, stdoutReconnectPolicy: policy } }));
  }
  for (const auditRulesVersion of ["codex-formal-v3", "codex-formal-v4", "codex-formal-v5"]) {
    assert.throws(() => codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: V2,
      previousExtraction: { auditRulesVersion } }));
  }
  assert.equal(codexPublicationAuditRules({ readerTransport: DIRECT, previousExtraction: {} }), "codex-formal-v3");
  assert.equal(codexPublicationAuditRules({ readerTransport: DIRECT,
    previousExtraction: { auditRulesVersion: "codex-formal-v4" } }), "codex-formal-v4");
  for (const stdoutReconnectPolicy of ["unknown", true, ""]) assert.throws(() => codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy }));
  for (const readerTransport of ["codex-packet-read-v1", "codex-packet-text-v1", null]) {
    assert.throws(() => codexPublicationAuditRules({ readerTransport, stdoutReconnectPolicy: V2 }));
  }
});

test("clean neutral inputs preserve the exact default channel result and do not invent recovery authority", async t => {
  for (const [index, input] of inputs.entries()) await t.test(input.name, async () => {
    const f = await channelFixture(t, input, index + 1), strict = await channelAudit(f);
    assert.equal(strict.passed, true, JSON.stringify(strict.findings));
    assert.equal(strict.auditRulesVersion, "codex-channel-v4");
    assert.deepEqual(await channelAudit(f, { stdoutReconnectPolicy: null, stderrBytes: null }), strict);
    assert.equal(Object.hasOwn(strict, "stdoutReconnect"), false);
    const selected = await channelAudit(f, { stdoutReconnectPolicy: V2, pin: strict.context });
    assert.equal(selected.passed, true, JSON.stringify(selected.findings));
    assert.equal(selected.auditRulesVersion, "codex-channel-v6");
    assert.equal(selected.stdoutReconnect.eligibleDiagnosticOnly, false);
    assert.deepEqual(selected.stdoutReconnect.diagnosticLineNumbers, []);
    assert.equal(selected.wholeInitialInputObserved, true);
    assert.deepEqual(selected.context, strict.context);
    assert.equal(selected.stdoutReconnect.authorMutationAuthorized, false);
    assert.equal(selected.stdoutReconnect.passedUnattended, false);
    assert.equal(Object.hasOwn(selected.stdoutReconnect, "answer"), false);
  });
});

const channelFailures = [
  ["native tool", f => f.records.splice(-2, 0, { type: "response_item", payload: { type: "function_call", name: "shell", call_id: "neutral-forbidden", arguments: "{}" } }), "direct_author_used_tool"],
  ["native error", f => f.records.splice(-2, 0, { type: "event_msg", payload: { type: "error" } }), "interruption_error_or_compaction"],
  ["native compaction", f => f.records.splice(-2, 0, { type: "compacted", payload: {} }), "author_context_compacted"],
  ["extra user", f => f.records.splice(-2, 0, message("user", "Neutral unapproved extra input.")), "operator_input_or_spawn_difference"],
  ["partial initial input", f => { f.records.find(r => r.payload?.role === "user" && r.payload.content[0].text === f.prompt).payload.content[0].text = f.prompt.slice(0, -1); }, "direct_initial_input_not_exact_single_block"],
  ["split initial input is not a whole single block", f => { const p = f.records.find(r => r.payload?.role === "user" && r.payload.content[0].text === f.prompt).payload; p.content = [{ type: "input_text", text: f.prompt.slice(0, 5) }, { type: "input_text", text: f.prompt.slice(5) }]; }, "direct_initial_input_not_exact_single_block"],
  ["base context drift", f => { f.records[0].payload.base_instructions.text += " Changed neutral instruction."; }, "untested_codex_context"],
  ["developer context drift", f => { f.records.find(r => r.payload?.role === "developer").payload.content[0].text += " Changed neutral catalogue."; }, "untested_codex_context"],
  ["CLI context drift", f => { f.records[0].payload.cli_version = "different-neutral-build"; }, "untested_codex_context"],
  ["model context drift", f => { f.records.find(r => r.type === "turn_context").payload.model = "different-neutral-model"; }, "untested_codex_context"],
  ["world catalog drift", f => { f.records.find(r => r.type === "world_state").payload.state.model_catalog = "abcdef0123456789abcdef0123456789abcdef01"; }, "untested_codex_context"],
  ["world context drift", f => { f.records.find(r => r.type === "world_state").payload.state.skills = "different neutral catalogue"; }, "untested_codex_context"],
  ["stdout final differs from Native", f => { f.rows.find(r => r.item?.type === "agent_message").item.text = "Different neutral answer.\n"; }, "stdout_final_mismatch"],
  ["Native task complete differs from final", f => { f.records.at(-1).payload.last_agent_message = "Different neutral answer.\n"; }, "final_delivery_mismatch"],
  ["Native final is missing", f => { f.records.splice(f.records.findIndex(r => r.payload?.phase === "final_answer"), 1); }, "final_delivery_mismatch"],
  ["terminal turn failure", f => { f.rows.at(-1).type = "turn.failed"; }, "cli_completion_not_confirmed"],
  ["failed process", () => {}, "cli_completion_not_confirmed", { exitCode: 1 }],
];

async function assertChannelFailures(t, fixture, policy = V2) {
  const clean = await channelAudit(fixture, { stdoutReconnectPolicy: policy });
  assert.equal(clean.passed, true, JSON.stringify(clean.findings));
  for (const [name, mutate, finding, extra] of channelFailures) await t.test(name, async () => {
    const f = { ...fixture, records: clone(fixture.records), rows: clone(fixture.rows) }; mutate(f);
    const result = await channelAudit(f, { stdoutReconnectPolicy: policy, pin: clean.context, ...extra });
    assert.equal(result.passed, false, name);
    assert.ok(result.findings.includes(finding), `${name}: ${JSON.stringify(result.findings)}`);
  });
}

function recoveredNetwork(f, { catalog = true, firstIdle = true } = {}) {
  const result = recovered(f, { waits: 1, firstReset: true });
  if (firstIdle) result.stderr = result.stderr.replace(`stream disconnected before completion: ${RESET}`,
    "stream disconnected before completion: idle timeout waiting for websocket");
  if (catalog) result.stderr = log(0, "ERROR", "codex_models_manager::manager",
    "failed to refresh available models: Connection failed: error sending request") + "\n" + result.stderr;
  return result;
}

test("v3 admits only fully recovered same-turn network diagnostics for two neutral inputs", async t => {
  for (const [index, input] of inputs.entries()) await t.test(input.name, async () => {
    const clean = await channelFixture(t, input, index + 31), pin = (await channelAudit(clean)).context;
    for (const options of [{ catalog: true, firstIdle: true }, { catalog: false, firstIdle: true },
      { catalog: true, firstIdle: false }]) {
      const f = recoveredNetwork(clean, options), originals = clone(f);
      const old = inspect(f), selected = inspect(f, { policy: V3 });
      assert.equal(old.eligibleDiagnosticOnly, false);
      assert.equal(selected.eligibleDiagnosticOnly, true, JSON.stringify(selected.findings));
      assert.equal(selected.stderrCorrelation.matched, true);
      assert.deepEqual(selected.diagnosticLineNumbers, [4, 5, 6, 7, 8, 9]);
      const result = await channelAudit(f, { pin, stdoutReconnectPolicy: V3 });
      assert.equal(result.passed, true, JSON.stringify(result.findings));
      assert.equal(result.auditRulesVersion, "codex-channel-v7");
      assert.equal(result.wholeInitialInputObserved, true);
      assert.equal(result.answer.text, f.answer);
      assert.deepEqual(result.context, pin);
      assert.deepEqual(f, originals);
      assert.equal(selected.authorMutationAuthorized, false);
      assert.equal(selected.passedUnattended, false);
      for (const privateText of [f.answer.trim(), input.request.trim(), SOCKET])
        assert.equal(JSON.stringify(selected).includes(privateText), false);
    }
  });
});

test("v3 recovered diagnostics never waive full Native input, context or unique final safety", async t => {
  await assertChannelFailures(t, recoveredNetwork(await channelFixture(t)), V3);
});

test("v3 keeps catalog diagnostics and first-idle recovery tightly bounded and correlated", async t => {
  const base = recoveredNetwork(await channelFixture(t));
  const mutations = [
    ["unknown catalog message", f => { f.stderr = f.stderr.replace("failed to refresh available models: Connection failed: error sending request", "failed to refresh available models: authorization denied"); }],
    ["catalog wrong module", f => { f.stderr = f.stderr.replace("codex_models_manager::manager", "neutral_unknown::manager"); }],
    ["catalog wrong level", f => { f.stderr = f.stderr.replace("Z  ERROR codex_models_manager", "Z  WARN codex_models_manager"); }],
    ["catalog diagnostic duplicated", f => { f.stderr = f.stderr.split("\n")[0] + "\n" + f.stderr; }],
    ["catalog diagnostic after recovery", f => { const lines = f.stderr.trim().split("\n"); const first = lines.shift(); f.stderr = lines.join("\n") + "\n" + first + "\n"; }],
    ["unknown idle wording", f => { f.stderr = f.stderr.replace("idle timeout waiting for websocket", "idle timeout waiting for a different endpoint"); }],
    ["idle in retry two", f => { f.stderr = f.stderr.replace(`retries=2 max_retries=5 sampling_error=stream disconnected before completion: ${SOCKET}`, "retries=2 max_retries=5 sampling_error=stream disconnected before completion: idle timeout waiting for websocket"); }],
    ["wrong retry turn", f => { f.stderr = f.stderr.replaceAll(f.turn, "00000000-0000-4000-8000-999999999999"); }],
    ["wrong retry ordinal", f => { f.stderr = f.stderr.replace("(1/5 in", "(2/5 in"); }],
    ["oversized retry delay", f => { f.stderr = f.stderr.replace("(1/5 in 100ms)", "(1/5 in 30001ms)"); }],
    ["wrong websocket endpoint", f => { f.stderr = f.stderr.replaceAll("wss://chatgpt.com/backend-api/codex/responses", "wss://invalid.example/responses"); }],
    ["unknown socket OS error", f => { f.stderr = f.stderr.replaceAll("os error 11001", "os error 99999"); }],
    ["missing fallback", f => { f.rows = f.rows.filter(r => r.item?.id !== "neutral-fallback"); }],
    ["missing completed turn", f => { f.rows.pop(); }],
    ["duplicate final", f => { f.rows.splice(-1, 0, clone(f.rows.at(-2))); }],
    ["terminal failure", f => { f.rows.at(-1).type = "turn.failed"; }],
    ["unexplained stderr", f => { f.stderr += log(20, "WARN", "neutral_unknown", "unrelated diagnostic") + "\n"; }],
  ];
  for (const [name, mutate] of mutations) await t.test(name, () => {
    const f = clone(base); mutate(f);
    const result = inspect(f, { policy: V3 });
    assert.equal(result.eligibleDiagnosticOnly, false, name);
    assert.ok(result.findings.length > 0, name);
    assert.equal(result.authorMutationAuthorized, false);
  });
});

test("v3 preserves old recovered and clean DTOs apart from explicit launch-policy label", async t => {
  const base = await channelFixture(t);
  for (const f of [base, recovered(base), recovered(base, { websocket: false, waits: 2 })]) {
    assert.deepEqual(inspect(f, { policy: V3 }), { ...inspect(f), policy: V3 });
  }
});

test("selecting v2 never waives full-input, exact context, tools, compaction or normal final delivery", async t => {
  await assertChannelFailures(t, await channelFixture(t));
});

test("v2 parser failures remain bounded and never expose marker text as diagnostic metadata", () => {
  const marker = "NEUTRAL_PRIVATE_TEXT_MUST_NOT_ESCAPE", bytes = Buffer.from(`{"type":"error","message":"${marker}",broken}\n`);
  for (const stdoutBytes of [bytes, Buffer.from(`${marker} is not JSON`), Buffer.from([0xff, 0xfe]),
    Buffer.from('{"type":"error","type":"turn.completed"}\n'), Buffer.from('['.repeat(65) + '0' + ']'.repeat(65))]) {
    const result = inspectCodexStdoutReconnect({ stdoutBytes, stderrBytes: Buffer.alloc(0), policy: V2 });
    assert.equal(result.eligibleDiagnosticOnly, false);
    assert.ok(result.findings.length > 0);
    assert.equal(JSON.stringify(result).includes(marker), false);
    assert.equal(result.authorMutationAuthorized, false); assert.equal(result.passedUnattended, false);
  }
  const oversized = Buffer.alloc(32 * 1024 * 1024 + 1);
  const result = inspectCodexStdoutReconnect({ stdoutBytes: oversized, stderrBytes: Buffer.alloc(0), policy: V2 });
  assert.equal(result.eligibleDiagnosticOnly, false); assert.equal(result.stdoutSha256, null);
  assert.ok(result.findings.length > 0);
});

test("two neutral requests recover only correlated transport diagnostics, never answer or qualification authority", async t => {
  for (const [index, input] of inputs.entries()) await t.test(input.name, async () => {
    const clean = await channelFixture(t, input, index + 1);
    const f = recovered(clean, { websocket: index === 0, firstReset: true });
    const originals = { rows: clone(f.rows), stderr: f.stderr, records: clone(f.records) };
    const result = inspect(f), expectedLines = index === 0 ? [4, 5, 6, 7, 8, 9, 10] : [4, 5];
    assert.equal(result.eligibleDiagnosticOnly, true, JSON.stringify(result.findings));
    assert.deepEqual(result.findings, []); assert.deepEqual(result.diagnosticLineNumbers, expectedLines);
    assert.equal(result.diagnosticCount, expectedLines.length);
    assert.equal(result.stdoutSha256, sha256(jsonl(f.rows))); assert.equal(result.stderrSha256, sha256(Buffer.from(f.stderr)));
    assert.equal(result.stderrCorrelation.matched, true); assert.equal(result.stderrCorrelation.turnId, f.turn);
    assert.deepEqual(result.attempts, index === 0 ? [2, 3, 4, 5] : []);
    assert.equal(result.authorMutationAuthorized, false); assert.equal(result.passedUnattended, false);
    for (const privateText of [f.answer.trim(), input.request.trim(), SOCKET, RESET]) assert.equal(JSON.stringify(result).includes(privateText), false);
    assert.equal(inspect(f, { policy: V1 }).eligibleDiagnosticOnly, false);
    const strict = await channelAudit(f), legacy = await channelAudit(f, { stdoutReconnectPolicy: V1 });
    assert.equal(strict.passed, false); assert.equal(strict.auditRulesVersion, "codex-channel-v4");
    assert.equal(legacy.passed, false); assert.equal(legacy.auditRulesVersion, "codex-channel-v5");
    assert.ok(strict.findings.includes("unknown_stdout_record"));
    if (index === 0) assert.ok(strict.findings.includes("cli_item_error"));
    const pin = (await channelAudit(clean)).context;
    const admitted = await channelAudit(f, { stdoutReconnectPolicy: V2, pin });
    assert.equal(admitted.passed, true, JSON.stringify(admitted.findings));
    assert.equal(admitted.auditRulesVersion, "codex-channel-v6"); assert.equal(admitted.wholeInitialInputObserved, true);
    assert.deepEqual(admitted.context, pin); assert.equal(admitted.answer.text, f.answer);
    assert.deepEqual(f.rows, originals.rows); assert.equal(f.stderr, originals.stderr); assert.deepEqual(f.records, originals.records);
  });
});

test("v2 permits bounded neutral WS/HTTP variants with exact raw-byte identities", async t => {
  const base = await channelFixture(t);
  for (const options of [{ websocket: true, waits: 0 }, { websocket: true, waits: 4, firstReset: true },
    { websocket: false, waits: 1 }, { websocket: false, waits: 4 }]) {
    const f = recovered(base, options), result = inspect(f);
    assert.equal(result.eligibleDiagnosticOnly, true, `${JSON.stringify(options)} ${JSON.stringify(result.findings)}`);
  }
  const f = recovered(base), stdoutBytes = jsonl(f.rows, "\r\n");
  const stderrBytes = Buffer.from(f.stderr.replaceAll("\n", "\r\n").replaceAll("Z  ", "Z ").replaceAll("100ms", "0.1s"));
  const result = inspect(f, { stdoutBytes, stderrBytes });
  assert.equal(result.eligibleDiagnosticOnly, true, JSON.stringify(result.findings));
  assert.equal(result.stdoutSha256, sha256(stdoutBytes)); assert.equal(result.stderrSha256, sha256(stderrBytes));
  assert.notEqual(result.stdoutSha256, sha256(jsonl(f.rows)));
  const localized = recovered(base); localized.rows = JSON.parse(JSON.stringify(localized.rows).replaceAll(SOCKET, "找不到此中性主机。 (os error 11001)"));
  localized.stderr = localized.stderr.replaceAll(SOCKET, "找不到此中性主机。 (os error 11001)");
  assert.equal(inspect(localized).eligibleDiagnosticOnly, true);
});

test("v1 503 evidence has unchanged result bytes apart from an explicitly selected v2 policy label", async t => {
  const f = await channelFixture(t), service = "unexpected status 503 Service Unavailable: An error occurred while processing your request. You can retry your request, or contact us through our help center at help.openai.com if the error persists.";
  const rows = [f.rows[0], { type: "item.completed", item: { id: "neutral-startup", type: "error", message: "Under-development features enabled: skip_host_skill_discovery." } },
    f.rows[1], ...[2, 3, 4, 5].map(n => ({ type: "error", message: `Reconnecting... ${n}/5 (${service})` })), ...f.rows.slice(2)];
  const stderr = [1, 2, 3, 4, 5].map(n => log(n, "WARN", "codex_core::responses_retry",
    `stream disconnected - retrying sampling request (${n}/5 in 100ms)... turn_id=${f.turn} retries=${n} max_retries=5 sampling_error=${service}`)).join("\n") + "\n";
  const legacyFixture = { ...f, rows, stderr }, old = inspect(legacyFixture, { policy: V1 }), explicit = inspect(legacyFixture);
  assert.equal(old.eligibleDiagnosticOnly, true, JSON.stringify(old.findings));
  assert.deepEqual(explicit, { ...old, policy: V2 });
  assert.equal((await channelAudit(legacyFixture, { stdoutReconnectPolicy: V1 })).auditRulesVersion, "codex-channel-v5");
  const selected = await channelAudit(legacyFixture, { stdoutReconnectPolicy: V2 });
  assert.equal(selected.passed, true, JSON.stringify(selected.findings)); assert.equal(selected.auditRulesVersion, "codex-channel-v6");
});

test("even an authenticated recovered bundle does not waive Native input/context/output safety", async t => {
  await assertChannelFailures(t, recovered(await channelFixture(t), { firstReset: true }));
});

test("recovery needs the exact nonterminal stdout sequence and every correlated stderr event", async t => {
  const base = recovered(await channelFixture(t), { firstReset: true });
  const mutations = [
    ["unknown HTTP status", f => { f.rows[3].message = "Reconnecting... 2/5 (unexpected status 429 Too Many Requests)"; }],
    ["unknown socket code", f => { f.rows[3].message = f.rows[3].message.replace("11001", "10060"); }],
    ["socket reason differs from correlated stderr", f => { f.rows[3].message = f.rows[3].message.replace("No such host", "Another neutral host"); }],
    ["attempt missing", f => { f.rows.splice(4, 1); }],
    ["attempt duplicated", f => { f.rows[4] = clone(f.rows[3]); }],
    ["attempt reversed", f => { [f.rows[3], f.rows[4]] = [f.rows[4], f.rows[3]]; }],
    ["fallback missing", f => { f.rows.splice(7, 1); }],
    ["unrecognized fallback punctuation", f => { f.rows[7].item.message = f.rows[7].item.message.replace("transport.", "transport:"); }],
    ["fallback reason differs", f => { f.rows[7].item.message = f.rows[7].item.message.replace("11001", "10054"); }],
    ["fallback duplicated", f => { f.rows.splice(8, 0, clone(f.rows[7])); }],
    ["fallback is not an item error", f => { f.rows[7] = { type: "error", message: f.rows[7].item.message }; }],
    ["wait before fallback", f => { [f.rows[7], f.rows[8]] = [f.rows[8], f.rows[7]]; }],
    ["wait count exceeds four", f => { f.rows.splice(-2, 0, ...Array.from({ length: 3 }, () => ({ type: "error", message: NETWORK_WAIT }))); }],
    ["unknown wait suffix", f => { f.rows[8].message += " neutral extra text"; }],
    ["terminal turn failure", f => { f.rows.at(-1).type = "turn.failed"; }],
    ["unknown terminal error", f => { f.rows.splice(-1, 0, { type: "error", message: "Request retries exhausted." }); }],
    ["second thread", f => { f.rows.splice(1, 0, clone(f.rows[0])); }],
    ["second turn", f => { f.rows.splice(3, 0, { type: "turn.started" }); }],
    ["duplicate final item", f => { f.rows.splice(-1, 0, clone(f.rows.at(-2))); }],
    ["stdout tool capability", f => { f.rows.splice(-2, 0, { type: "item.completed", item: { id: "neutral-tool", type: "command_execution", command: "neutral-no-execution" } }); }],
    ["diagnostic after final", f => { f.rows.splice(-1, 0, f.rows.splice(8, 1)[0]); }],
    ["stdout error arbitrary property", f => { f.rows[3].extra = true; }],
    ["stderr absent", f => { f.stderr = ""; }],
    ["stderr wrong turn", f => { f.stderr = f.stderr.replace(f.turn, "00000000-0000-4000-8000-000000999999"); }],
    ["stderr wrong retry counter", f => { f.stderr = f.stderr.replace("retries=1", "retries=2"); }],
    ["stderr missing correlated retry", f => { f.stderr = f.stderr.split("\n").slice(1).join("\n"); }],
    ["stderr wrong endpoint", f => { f.stderr = f.stderr.replace("chatgpt.com", "example.invalid"); }],
    ["stderr endpoint query", f => { f.stderr = f.stderr.replace("/codex/responses", "/codex/responses?neutral=1"); }],
    ["stderr endpoint credentials", f => { f.stderr = f.stderr.replace("wss://chatgpt.com", "wss://neutral@chatgpt.com"); }],
    ["stderr unknown module", f => { f.stderr = f.stderr.replace("codex_api::endpoint::responses_websocket", "neutral::unknown"); }],
    ["stderr unknown error", f => { f.stderr += log(30, "ERROR", "neutral::unknown", "NEUTRAL_PRIVATE_MARKER") + "\n"; }],
    ["stderr unknown startup error", f => { f.stderr = log(0, "ERROR", "neutral::unknown", "failed to refresh available models: request timed out") + "\n" + f.stderr; }],
    ["stderr duplicate fallback", f => { f.stderr = f.stderr.replace("falling back to HTTP\n", "falling back to HTTP\n" + log(11, "WARN", "codex_core::client", "falling back to HTTP") + "\n"); }],
    ["stderr time reversal", f => { f.stderr = f.stderr.replace(stamp(2), stamp(0)); }],
    ["stderr impossible calendar", f => { f.stderr = f.stderr.replace("2026-10-19", "2026-02-31"); }],
    ["stderr zero retry delay", f => { f.stderr = f.stderr.replace("100ms", "0ms"); }],
    ["stderr excessive retry delay", f => { f.stderr = f.stderr.replace("100ms", "31s"); }],
    ["stderr excessive HTTP delay", f => { f.stderr = f.stderr.replace("retry_delay=5s", "retry_delay=31s"); }],
    ["stderr missing HTTP wait", f => { const lines = f.stderr.trimEnd().split("\n"); lines.pop(); f.stderr = lines.join("\n") + "\n"; }],
  ];
  for (const [name, mutate] of mutations) await t.test(name, () => {
    const f = { ...base, rows: clone(base.rows), records: clone(base.records) }; mutate(f);
    const result = inspect(f);
    assert.equal(result.eligibleDiagnosticOnly, false, name);
    assert.ok(result.findings.length > 0, name);
    assert.equal(result.authorMutationAuthorized, false); assert.equal(result.passedUnattended, false);
    assert.equal(JSON.stringify(result).includes("NEUTRAL_PRIVATE_MARKER"), false);
  });
  for (const extra of [{ expectedThreadId: null }, { expectedTurnId: null },
    { expectedThreadId: "00000000-0000-4000-8000-000000999999" }, { policy: null }, { policy: "other" }]) {
    assert.equal(inspect(base, extra).eligibleDiagnosticOnly, false);
  }
});

test("an exact optional startup timeout is not a new context qualification or an unknown-error exemption", async t => {
  const f = recovered(await channelFixture(t));
  const startup = log(0, "ERROR", "codex_models_manager::manager", "failed to refresh available models: request timed out");
  const one = { ...f, stderr: startup + "\n" + f.stderr };
  assert.equal(inspect(one).eligibleDiagnosticOnly, true, JSON.stringify(inspect(one).findings));
  assert.equal(inspect({ ...one, stderr: startup + "\n" + one.stderr }).eligibleDiagnosticOnly, false);
  assert.equal(inspect({ ...f, stderr: f.stderr + startup + "\n" }).eligibleDiagnosticOnly, false);
  assert.equal(inspect({ ...one, stderr: one.stderr.replace("request timed out", "unknown failure") }).eligibleDiagnosticOnly, false);
  const oldPin = (await channelAudit(f, { stdoutReconnectPolicy: V2 })).context;
  const shifted = { ...one, records: clone(one.records) };
  shifted.records.find(r => r.payload?.role === "developer").payload.content[0].text += " New neutral context.";
  const rejected = await channelAudit(shifted, { stdoutReconnectPolicy: V2, pin: oldPin });
  assert.equal(rejected.passed, false); assert.ok(rejected.findings.includes("untested_codex_context"));
});

test("real read-only qualification replay requires the original v2 launch, proof, input, window and normal closure", async t => {
  const f = recovered(await channelFixture(t), { firstReset: true }), q = await qualification(f);
  const replay = await replayCodexQualification(q.reference, q.pin, q.window);
  assert.equal(replay.passed, true); assert.equal(replay.auditRulesVersion, "codex-channel-v6");
  assert.equal(replay.wholeInitialInputObserved, true); assert.equal(replay.launch.stdoutReconnectPolicy, V2);
  assert.deepEqual(replay.context, q.pin); assert.equal(replay.observedContextWindow, 475000);
  await assert.rejects(replayCodexQualification(q.reference, q.pin, 258400), error => error.code === "CODEX_QUALIFICATION_INVALID");
  const drift = clone(q.pin); drift.developers[0].sha256 = "0".repeat(64);
  await assert.rejects(replayCodexQualification(q.reference, drift, q.window), error => error.code === "CODEX_QUALIFICATION_INVALID");
  const variants = [
    ["null policy cannot upgrade a v6 audit", { alterLaunch: l => { delete l.stdoutReconnectPolicy; return l; } }, "CODEX_STDOUT_DIAGNOSTIC_POLICY_UNBOUND"],
    ["v1 policy cannot borrow a v6 audit", { alterLaunch: l => ({ ...l, stdoutReconnectPolicy: V1 }) }, "CODEX_STDOUT_DIAGNOSTIC_POLICY_UNBOUND"],
    ["unknown policy", { alterLaunch: l => ({ ...l, stdoutReconnectPolicy: "unknown" }) }, "CODEX_STDOUT_DIAGNOSTIC_POLICY_INVALID"],
    ["old failed audit remains failed", { alterRecorded: a => ({ ...a, passed: false }) }, "CODEX_QUALIFICATION_INVALID"],
    ["proof cannot be replaced", { alterRecorded: a => ({ ...a, stdoutReconnect: { ...a.stdoutReconnect, diagnosticLineNumbers: [999] } }) }, "CODEX_STDOUT_DIAGNOSTIC_POLICY_CHANGED"],
    ["closed stdout is insufficient without cleanup", { alterCompletion: c => ({ ...c, cleanupConfirmed: false }) }, "CODEX_QUALIFICATION_INVALID"],
    ["logs must be complete", { alterCompletion: c => ({ ...c, logsComplete: false }) }, "CODEX_QUALIFICATION_INVALID"],
    ["whole initial input is not a prefix", { alterTranscript: records => { records.find(r => r.payload?.role === "user" && r.payload.content[0].text === f.prompt).payload.content[0].text = f.prompt.slice(0, -1); return records; } }, "CODEX_QUALIFICATION_INVALID"],
  ];
  for (const [index, [name, options, code]] of variants.entries()) await t.test(name, async () => {
    const bad = await qualification(f, { directory: `negative-${index}`, ...options });
    await assert.rejects(replayCodexQualification(bad.reference, bad.pin, bad.window), error => error.code === code);
  });
  // Completion and channel audit must consume the same pinned stderr bytes,
  // rather than accepting a replaced but individually recognizable retry log.
  const stderrFile = path.join(q.recordDir, "stderr.txt"), original = await fs.readFile(stderrFile);
  await fs.writeFile(stderrFile, original.toString("utf8").replace("100ms", "200ms"));
  await assert.rejects(replayCodexQualification(q.reference, q.pin, q.window), error => error.code === "CODEX_QUALIFICATION_INVALID");
});

test("recovered HTTP v4 maps to new channel and formal versions without changing earlier policies", () => {
  assert.equal(V4, "codex-stdout-recovered-http-v4");
  assert.equal(CODEX_STDOUT_RECOVERED_HTTP_AUDIT_RULES, "codex-channel-v8");
  assert.equal(CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES, "codex-formal-v8");
  const versions = [
    [V1, "codex-channel-v5", "codex-formal-v5"],
    [V2, "codex-channel-v6", "codex-formal-v6"],
    [V3, "codex-channel-v7", "codex-formal-v7"],
    [V4, "codex-channel-v8", "codex-formal-v8"],
  ];
  for (const [policy, channelVersion, formalVersion] of versions) {
    assert.equal(isCodexStdoutReconnectPolicy(policy), true);
    assert.equal(codexStdoutReconnectAuditRules(policy), channelVersion);
    assert.equal(codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: policy }), formalVersion);
    assert.equal(isCodexAuditRules(formalVersion), true);
    const previousExtraction = Object.freeze({ auditRulesVersion: formalVersion,
      stdoutReconnectPolicy: policy, stdoutReconnect: Object.freeze({ retained: true }) });
    const before = JSON.stringify(previousExtraction);
    assert.equal(codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: policy, previousExtraction }), formalVersion);
    assert.equal(JSON.stringify(previousExtraction), before);
  }
  assert.equal(codexPublicationAuditRules({ readerTransport: DIRECT }), "codex-formal-v4");
  assert.equal(codexPublicationAuditRules({ readerTransport: DIRECT, previousExtraction: {} }), "codex-formal-v3");
  assert.equal(isCodexAuditRules("codex-formal-v9"), false);
  assert.deepEqual(codexPermanentAuditFindings({ auditRulesVersion: "codex-formal-v8",
    findingCodes: ["unknown_stdout_record", "unknown_stdout_record", "relay_record_missing"] }), ["unknown_stdout_record"]);
});

test("recovered HTTP publication requires its original explicit policy and cannot upgrade historical extractions", () => {
  for (const auditRulesVersion of Array.from({ length: 7 }, (_, index) => `codex-formal-v${index + 1}`)) {
    const previousExtraction = Object.freeze({ auditRulesVersion, stdoutReconnectPolicy: V4,
      stdoutReconnect: Object.freeze({ retained: true }) });
    const before = JSON.stringify(previousExtraction);
    assert.throws(() => codexPublicationAuditRules({ readerTransport: DIRECT,
      stdoutReconnectPolicy: V4, previousExtraction }), error => error.code === "CODEX_STDOUT_DIAGNOSTIC_POLICY_UNBOUND");
    assert.equal(JSON.stringify(previousExtraction), before);
  }
  const previousExtraction = { auditRulesVersion: "codex-formal-v8", stdoutReconnectPolicy: V4, stdoutReconnect: {} };
  for (const stdoutReconnectPolicy of [null, V1, V2, V3]) {
    assert.throws(() => codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy, previousExtraction }),
      error => error.code === "CODEX_STDOUT_DIAGNOSTIC_POLICY_UNBOUND");
  }
  for (const readerTransport of ["codex-packet-read-v1", "codex-packet-text-v1", null]) {
    assert.throws(() => codexPublicationAuditRules({ readerTransport, stdoutReconnectPolicy: V4 }),
      error => error.code === "CODEX_STDOUT_DIAGNOSTIC_POLICY_INVALID");
  }
  for (const stale of [
    { auditRulesVersion: "codex-formal-v8", stdoutReconnectPolicy: V4 },
    { auditRulesVersion: "codex-formal-v8", stdoutReconnectPolicy: V3, stdoutReconnect: {} },
  ]) {
    assert.throws(() => codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: V4, previousExtraction: stale }),
      error => error.code === "CODEX_STDOUT_DIAGNOSTIC_POLICY_CHANGED");
  }
});
