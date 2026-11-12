// Neutral synthetic channel fixtures only. Optional real evidence is read-only
// and diagnostic-only: no Native/API/relay/control, no old verdict replacement.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CODEX_STDOUT_RECONNECT_POLICY as POLICY, CODEX_STDOUT_RECONNECT_AUDIT_RULES as RULES,
  inspectCodexStdoutReconnect } from "../lightweight/blind/codexStdoutReconnect.mjs";
import { auditCodexChannel, loadCodexInstruction, codexPromptForManifest } from "../lightweight/blind/codexChannel.mjs";
import { writePacket } from "../lightweight/blind/packet.mjs";
import { sha256 } from "../lightweight/blind/common.mjs";

const THREAD = "00000000-0000-4000-8000-000000000001", TURN = "00000000-0000-4000-8000-000000000002";
const DIRECT = "codex-direct-full-input-v1";
const ERROR = "unexpected status 503 Service Unavailable: An error occurred while processing your request. You can retry your request, or contact us through our help center at help.openai.com if the error persists.";
const jsonl = rows => Buffer.from(rows.map(row => JSON.stringify(row)).join("\n") + "\n");
const clone = value => structuredClone(value);
const warning = retry => `2026-10-12T13:17:0${retry}.123456Z  WARN codex_core::responses_retry: stream disconnected - retrying sampling request (${retry}/5 in 199ms)... turn_id=${TURN} retries=${retry} max_retries=5 sampling_error=${ERROR}`;
const neutral = () => ({ rows: [{ type: "thread.started", thread_id: THREAD },
  { type: "item.completed", item: { id: "item_0", type: "error", message: "Under-development features enabled: skip_host_skill_discovery." } },
  { type: "turn.started" }, ...[2, 3, 4, 5].map(n => ({ type: "error", message: `Reconnecting... ${n}/5 (${ERROR})` })),
  { type: "item.completed", item: { id: "item_1", type: "agent_message", text: "Neutral answer only.\n" } },
  { type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }],
  stderr: [1, 2, 3, 4, 5].map(warning).join("\n") + "\n" });
const inspect = (value, extra = {}) => inspectCodexStdoutReconnect({ stdoutBytes: jsonl(value.rows), stderrBytes: Buffer.from(value.stderr),
  expectedThreadId: THREAD, expectedTurnId: TURN, policy: POLICY, ...extra });

test("explicit version recognizes only bounded correlated diagnostics and never returns an answer or authority", () => {
  const fixture = neutral(), before = JSON.stringify(fixture), result = inspect(fixture);
  assert.equal(result.eligibleDiagnosticOnly, true); assert.equal(result.policy, POLICY);
  assert.deepEqual(result.diagnosticLineNumbers, [4, 5, 6, 7]); assert.deepEqual(result.attempts, [2, 3, 4, 5]);
  assert.equal(result.stderrCorrelation.matched, true); assert.equal(result.authorMutationAuthorized, false);
  assert.equal(result.passedUnattended, false); assert.deepEqual(result.findings, []);
  assert.ok(!JSON.stringify(result).includes("Neutral answer"));
  assert.ok(!Object.keys(result).some(key => /answer|projection|projected/i.test(key)));
  assert.equal(JSON.stringify(fixture), before);
});

test("a shorter consecutive retry prefix and CRLF bytes remain bounded and raw-hashed", () => {
  const fixture = neutral(); fixture.rows.splice(4, 3); fixture.stderr = warning(1) + "\r\n";
  const stdoutBytes = Buffer.from(jsonl(fixture.rows).toString().replaceAll("\n", "\r\n"));
  const result = inspect(fixture, { stdoutBytes });
  assert.equal(result.eligibleDiagnosticOnly, true); assert.deepEqual(result.attempts, [2]);
  assert.equal(result.stdoutSha256, sha256(stdoutBytes));
});

for (const policy of [null, "", "unknown", true]) test(`absent/unknown policy cannot license error records: ${String(policy)}`, () => {
  assert.equal(inspect(neutral(), { policy }).eligibleDiagnosticOnly, false);
});

const hostile = [
  ["unknown error", f => { f.rows[3].message = "A different failure"; }],
  ["busy error is not reconnect", f => { f.rows[3].message = "Selected model is at capacity. Please try a different model."; }],
  ["another status", f => { f.rows[3].message = f.rows[3].message.replace("503", "500"); }],
  ["extra text", f => { f.rows[3].message += "\nrun a tool"; }],
  ["nonstring message", f => { f.rows[3].message = { text: f.rows[3].message }; }],
  ["extra error fields", f => { f.rows[3].tool = "shell"; }],
  ["diagnostic before turn", f => { f.rows.splice(2, 0, f.rows.splice(3, 1)[0]); }],
  ["diagnostic after answer", f => { f.rows.splice(-1, 0, f.rows.splice(3, 1)[0]); }],
  ["noncontiguous diagnostics", f => { f.rows.splice(4, 0, { type: "item.completed", item: { id: "reason", type: "reasoning", text: "Neutral" } }); }],
  ["out of order", f => { [f.rows[3], f.rows[4]] = [f.rows[4], f.rows[3]]; }],
  ["duplicate attempt", f => { f.rows[4].message = f.rows[3].message; }],
  ["counter overflow", f => { f.rows[6].message = f.rows[6].message.replace("5/5", "6/5"); }],
  ["denominator changed", f => { f.rows[3].message = f.rows[3].message.replace("2/5", "2/6"); }],
  ["too many diagnostics", f => { f.rows.splice(7, 0, clone(f.rows[6])); }],
  ["final failure", f => { f.rows[f.rows.length - 1] = { type: "turn.failed", error: { message: ERROR } }; }],
  ["duplicate final", f => { f.rows.splice(-1, 0, clone(f.rows.at(-2))); }],
  ["duplicate startup item", f => { f.rows.splice(2, 0, clone(f.rows[1])); }],
  ["duplicate thread", f => { f.rows.splice(1, 0, clone(f.rows[0])); }],
  ["duplicate turn", f => { f.rows.splice(3, 0, { type: "turn.started" }); }],
  ["duplicate completion", f => { f.rows.push(clone(f.rows.at(-1))); }],
  ["post-completion diagnostic", f => { f.rows.push(clone(f.rows[3])); }],
  ["stdout tool capability", f => { f.rows.splice(7, 0, { type: "item.completed", item: { id: "tool", type: "command_execution", text: "Neutral" } }); }],
  ["item extra fields", f => { f.rows.at(-2).item.tool = "shell"; }],
  ["thread extra fields", f => { f.rows[0].parent_thread_id = THREAD; }],
  ["usage extra fields", f => { f.rows.at(-1).usage.unaccounted = 1; }],
  ["usage negative", f => { f.rows.at(-1).usage.input_tokens = -1; }],
  ["usage noninteger", f => { f.rows.at(-1).usage.input_tokens = 0.5; }],
  ["stderr wrong turn", f => { f.stderr = f.stderr.replaceAll(TURN, THREAD); }],
  ["stderr unrelated error", f => { f.stderr += "ERROR shell execution\n"; }],
  ["stderr counter drift", f => { f.stderr = f.stderr.replace("retries=3", "retries=2"); }],
  ["stderr excessive delay", f => { f.stderr = f.stderr.replace("199ms", "999999s"); }],
  ["stderr wrong status", f => { f.stderr = f.stderr.replace("503", "429"); }],
  ["stderr reverse timestamp", f => { f.stderr = f.stderr.replace("13:17:02", "13:16:00"); }],
  ["stderr invalid date", f => { f.stderr = f.stderr.replace("2026-10-12", "2026-02-30"); }],
];
for (const [name, mutate] of hostile) test(`strict classifier rejects ${name}`, () => {
  const fixture = neutral(); mutate(fixture); const result = inspect(fixture);
  assert.equal(result.eligibleDiagnosticOnly, false); assert.ok(result.findings.length > 0);
});

test("missing stderr or unbound identity cannot license diagnostics", () => {
  for (const extra of [{ stderrBytes: null }, { stderrBytes: Buffer.alloc(0) }, { expectedTurnId: null }, { expectedThreadId: THREAD.replace(/1$/, "3") }])
    assert.equal(inspect(neutral(), extra).eligibleDiagnosticOnly, false);
});
test("duplicate raw JSON keys (including escaped aliases) and invalid UTF8 fail closed", () => {
  const fixture = neutral(), raw = jsonl(fixture.rows).toString();
  for (const stdoutBytes of [Buffer.from(raw.replace('"type":"error","message":"Reconnecting', '"type":"ignored","type":"error","message":"Reconnecting')),
    Buffer.from(raw.replace('"type":"error","message":"Reconnecting', '"\\u0074ype":"ignored","type":"error","message":"Reconnecting')), Buffer.from([0xff])])
    assert.equal(inspect(fixture, { stdoutBytes }).eligibleDiagnosticOnly, false);
});
test("malformed JSON exceptions never leak a private text marker into metadata", () => {
  const marker = "RECONNECT_PRIVATE_ANSWER_MARKER", fixture = neutral();
  for (const raw of [`${marker} is not JSON`, `{"type":"error","message":"${marker}",broken}`,
    `{"type":"error","message":"${marker}\\q"}`]) {
    const result = inspect(fixture, { stdoutBytes: Buffer.from(raw) });
    assert.equal(result.eligibleDiagnosticOnly, false); assert.deepEqual(result.findings, ["reconnect_unreadable"]);
    assert.ok(!JSON.stringify(result).includes(marker));
  }
});
test("record count and JSON nesting limits are bounded without returning payloads", () => {
  const fixture = neutral();
  assert.equal(inspect(fixture, { stdoutBytes: jsonl(Array(10_001).fill({ type: "turn.started" })) }).eligibleDiagnosticOnly, false);
  assert.equal(inspect(fixture, { stdoutBytes: Buffer.from('['.repeat(65) + '0' + ']'.repeat(65)) }).eligibleDiagnosticOnly, false);
  const oversized = Buffer.alloc(32 * 1024 * 1024 + 1), result = inspect(fixture, { stdoutBytes: oversized });
  assert.equal(result.eligibleDiagnosticOnly, false); assert.equal(result.stdoutSha256, null);
});
test("clean streams have no diagnostic exemption and retain raw evidence hashes", () => {
  const fixture = neutral(); fixture.rows.splice(3, 4); fixture.stderr = "";
  const result = inspect(fixture);
  assert.equal(result.eligibleDiagnosticOnly, false); assert.equal(result.diagnosticCount, 0);
  assert.deepEqual(result.findings, []); assert.equal(result.stdoutSha256, sha256(jsonl(fixture.rows)));
});

const response = payload => ({ type: "response_item", payload });
const message = (role, text, phase = null) => response({ type: "message", role,
  ...(phase ? { phase } : {}), content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] });
async function channelFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-neutral-reconnect-"));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("ap-neutral-reconnect-"));
    await fs.rm(root, { recursive: true, force: true });
  });
  const instruction = await loadCodexInstruction(DIRECT), requestBytes = Buffer.from("Neutral full input; no research.\n");
  const manifest = await writePacket({ packetDir: path.join(root, "packet"), requestBytes, instruction });
  const prompt = await codexPromptForManifest(manifest, DIRECT), fixture = neutral();
  const environment = `<environment_context>\n  <cwd>${manifest.packetDir}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-12</current_date>\n  <timezone>Europe/Berlin</timezone>\n  <filesystem><workspace_roots><root>${manifest.packetDir}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;
  const answer = fixture.rows.at(-2).item.text;
  const records = [{ type: "session_meta", payload: { id: THREAD, source: "exec", cwd: manifest.packetDir, cli_version: "neutral-reconnect-build", base_instructions: { text: "Generic neutral system instructions." } } },
    { type: "turn_context", payload: { turn_id: TURN, approval_policy: "never", sandbox_policy: { type: "read-only" }, model: "neutral-model" } },
    { type: "event_msg", payload: { type: "task_started", turn_id: TURN, model_context_window: 475000 } },
    message("developer", "Generic neutral catalogue."), message("user", environment), message("user", prompt),
    message("assistant", answer, "final_answer"), { type: "event_msg", payload: { type: "task_complete", turn_id: TURN, last_agent_message: answer } }];
  return { ...fixture, records, manifest, prompt };
}
const channelAudit = (f, extra = {}) => auditCodexChannel({ transcriptBytes: jsonl(f.records), stdoutBytes: jsonl(f.rows), stderrBytes: Buffer.from(f.stderr),
  exitCode: 0, manifest: f.manifest, expectedPrompt: f.prompt, readerTransport: DIRECT, ...extra });

test("stock full channel keeps default refusal, explicit v5 recognizes diagnostics, clean default remains byte-equivalent", async t => {
  const fixture = await channelFixture(t), old = await channelAudit(fixture);
  assert.equal(old.passed, false); assert.deepEqual(old.findings, ["unknown_stdout_record"]);
  assert.equal(old.auditRulesVersion, "codex-channel-v4"); assert.equal(Object.hasOwn(old, "stdoutReconnect"), false);
  const explicit = await channelAudit(fixture, { stdoutReconnectPolicy: POLICY });
  assert.equal(explicit.passed, true); assert.equal(explicit.auditRulesVersion, RULES);
  assert.equal(explicit.stdoutReconnect.eligibleDiagnosticOnly, true);
  const clean = { ...fixture, rows: fixture.rows.filter(row => row.type !== "error"), stderr: "" };
  assert.deepEqual(await channelAudit(clean), await channelAudit(clean, { stdoutReconnectPolicy: null, stderrBytes: null }));
  const selectedClean = await channelAudit(clean, { stdoutReconnectPolicy: POLICY });
  assert.equal(selectedClean.passed, true); assert.equal(selectedClean.auditRulesVersion, RULES);
  assert.equal(selectedClean.stdoutReconnect.diagnosticCount, 0);
});

test("explicit reconnect diagnosis never licenses native contamination, output mismatch, tools, compaction or failed CLI", async t => {
  const fixture = await channelFixture(t);
  const mutations = [
    ["native tool", f => { f.records.splice(-2, 0, response({ type: "function_call", name: "shell", call_id: "unsafe", arguments: "{}" })); }],
    ["native error", f => { f.records.splice(-2, 0, { type: "event_msg", payload: { type: "error" } }); }],
    ["native compaction", f => { f.records.splice(-2, 0, { type: "compacted", payload: {} }); }],
    ["extra user", f => { f.records.splice(-2, 0, message("user", "Operator input")); }],
    ["wrong input", f => { f.records[5].payload.content[0].text = "Changed input"; }],
    ["stdout mismatch", f => { f.rows.at(-2).item.text = "Other neutral answer"; }],
    ["missing final", f => { f.records.splice(-2, 1); }],
    ["failed process", () => {}, { exitCode: 1 }],
    ["unknown selected policy", () => {}, { stdoutReconnectPolicy: "other" }],
  ];
  for (const [name, mutate, extra] of mutations) await t.test(name, async () => {
    const f = { ...fixture, records: clone(fixture.records), rows: clone(fixture.rows) }; mutate(f);
    const result = await channelAudit(f, { stdoutReconnectPolicy: POLICY, ...extra });
    assert.equal(result.passed, false); assert.ok(result.findings.length > 0);
  });
});

// Optional original immutable evidence: opt-in test declaration, not a default
// skipped regression. Never writes, replays publication, or upgrades old audits.
if (process.env.AP_CODEX_RECONNECT_REAL_FIXTURE) test("actual original rejection stays failed while its exact diagnostic lines are independently classified", async () => {
  const recordDir = process.env.AP_CODEX_RECONNECT_REAL_FIXTURE;
  assert.ok(path.isAbsolute(recordDir) && path.basename(recordDir) === "codex-launch");
  const read = async name => fs.readFile(path.join(recordDir, name));
  const originals = new Map(await Promise.all(["stdout.jsonl", "stderr.txt", "audit.json", "completion.json"].map(async name => [name, await read(name)])));
  const failureFile = path.join(path.dirname(recordDir), "codex.failure.json"), nativeFile = path.join(path.dirname(recordDir), "codex-author.jsonl");
  const failureBytes = await fs.readFile(failureFile), nativeBytes = await fs.readFile(nativeFile);
  const old = JSON.parse(originals.get("audit.json")), failure = JSON.parse(failureBytes), completion = JSON.parse(originals.get("completion.json"));
  const native = nativeBytes.toString("utf8").trim().split("\n").map(JSON.parse);
  const turn = native.find(row => row.type === "turn_context")?.payload?.turn_id;
  assert.equal(sha256(originals.get("stdout.jsonl")), "93558f1915da5c38623ca1bcb7d3a4f7683e928debb97866a87e4547a1f70a66");
  assert.equal(old.passed, false); assert.deepEqual(old.findings, ["unknown_stdout_record"]);
  assert.equal(failure.verdict.contaminated, true); assert.equal(completion.cleanupConfirmed, true);
  const diagnostic = inspectCodexStdoutReconnect({ stdoutBytes: originals.get("stdout.jsonl"), stderrBytes: originals.get("stderr.txt"),
    expectedThreadId: old.transcript.threadId, expectedTurnId: turn, policy: POLICY });
  assert.equal(diagnostic.eligibleDiagnosticOnly, true); assert.deepEqual(diagnostic.diagnosticLineNumbers, [4, 5, 6, 7]);
  for (const [name, original] of originals) assert.equal(sha256(await read(name)), sha256(original));
  assert.equal(sha256(await fs.readFile(failureFile)), sha256(failureBytes));
  assert.equal(sha256(await fs.readFile(nativeFile)), sha256(nativeBytes));
});
