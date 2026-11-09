import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { subagentPacketAuditView } from "../../lightweight/blind/subagentPacketAudit.mjs";

const packetDirectory = path.resolve("neutral-packet");
const files = [{ path: "INSTRUCTION.txt", content: Buffer.from("Neutral instruction.\n") },
  { path: "parts/part-001.txt", content: Buffer.from("Neutral complete input.\n") }];
const full = name => path.resolve(packetDirectory, name).replaceAll("\\", "/");
const event = payload => ({ type: "response_item", payload });
const environment = date => `<environment_context>\n<cwd>F:/neutral</cwd>\n<shell>powershell</shell>\n<current_date>${date}</current_date>\n<timezone>Europe/Berlin</timezone>\n<filesystem><workspace_roots><root>F:/neutral</root></workspace_roots><permission_profile type="disabled"><file_system type="unrestricted" /></permission_profile></filesystem>\n</environment_context>`;
const user = text => event({ type: "message", role: "user", content: [{ type: "input_text", text }] });
const encode = rows => Buffer.from(rows.map(row => JSON.stringify(row)).join("\n") + "\n");
const code = filename => '// @exec: {"max_output_tokens": 24000}\n'
  + `text(await tools.exec_command({cmd:${JSON.stringify("Get-Content -LiteralPath '" + filename + "'")},max_output_tokens:24000}));`;
function readPair(id, filename, value) {
  return [event({ type: "custom_tool_call", name: "exec", call_id: id, input: code(filename) }),
    event({ type: "custom_tool_call_output", call_id: id, output: [{ type: "input_text", text: "Script completed\nWall time 0.1 seconds\nOutput:\n" },
      { type: "input_text", text: JSON.stringify(value) }] })];
}
function fixture() {
  return [{ type: "session_meta", payload: { id: "neutral-child" } }, user(environment("2026-10-25")),
    event({ type: "agent_message", author: "/root", recipient: "/root/neutral" }),
    ...files.flatMap((file, index) => readPair("call_read" + index, full(file.path), { exit_code: 0, output: file.content.toString("utf8") })),
    event({ type: "message", role: "assistant", phase: "final_answer", status: "completed", content: [{ type: "output_text", text: "Neutral original answer." }] }),
    { type: "event_msg", payload: { type: "task_complete", last_agent_message: "Neutral original answer." } }];
}
const audit = (rows, overrides = {}) => subagentPacketAuditView({ bytes: encode(rows), packetDirectory, files, ...overrides });
function missing(rows, filename = full("parts/part-001-typo.txt"), diagnostic = null) {
  const cmd = "Get-Content -LiteralPath '" + filename + "'";
  const output = diagnostic ?? "Get-Content: \r\nLine |\r\n   2 |  " + cmd + "\r\n     |  ~~~~~~~~~~~~\r\n     | Cannot find path '" + filename + "' because it does not exist.\r\n";
  rows.splice(5, 0, ...readPair("call_failed", filename, { exit_code: 1, output }));
  return rows;
}

test("exact complete reads preserve all raw bytes and the original final", () => {
  const rows = fixture(), raw = encode(rows), result = audit(rows);
  assert.deepEqual(result.bytes, raw); assert.equal(result.report.successfulReads.length, files.length);
  assert.equal(result.report.rawToolAttempts, 2); assert.deepEqual(result.report.failedTechnicalReads, []);
  assert.equal(result.report.nativeCli, false); assert.equal(result.report.retryOrRepairExecuted, false);
});
test("an in-packet missing-file diagnostic is retained while all issued successful reads remain mandatory", () => {
  const rows = missing(fixture()), raw = encode(rows), before = Buffer.from(raw), result = audit(rows);
  assert.deepEqual(raw, before); assert.deepEqual(result.bytes, encode(fixture()));
  assert.equal(result.report.rawToolAttempts, 3); assert.equal(result.report.successfulReads.length, 2);
  const failure = result.report.failedTechnicalReads[0]; assert.equal(failure.returnedFileBytes, 0);
  assert.match(failure.diagnosticSha256, /^[a-f0-9]{64}$/); assert.equal(failure.call.line, 6);
  assert.equal(result.report.oldRequestAcceptanceReclassified, false);
});
test("the strictly recognized shortened command frame contains only an actual command prefix", () => {
  const filename = full("missing.txt"), command = "Get-Content -LiteralPath '" + filename + "'";
  const diagnostic = "Get-Content: \r\nLine |\r\n   2 |  " + command.slice(0, 35) + " …\r\n     |  ~~~~~\r\n     | Cannot find path '" + filename + "' because it does not exist.\r\n";
  assert.equal(audit(missing(fixture(), filename, diagnostic)).report.failedTechnicalReads.length, 1);
});
test("a next-day environment refresh is audited with a raw source position, not treated as another science input", () => {
  const rows = fixture(); rows.splice(3, 0, user(environment("2026-10-26")));
  const result = audit(rows); assert.deepEqual(result.bytes, encode(fixture()));
  assert.equal(result.report.environmentRefreshes.length, 1);
  assert.equal(result.report.environmentRefreshes[0].toDate, "2026-10-26");
  assert.equal(result.report.environmentRefreshes[0].sourceActorCryptographicallyVerified, false);
  assert.equal(result.report.unknownContentIgnored, false);
});
for (const [name, mutate] of [
  ["outside path despite zero returned bytes", rows => missing(rows, path.resolve(packetDirectory, "../sibling/missing.txt").replaceAll("\\", "/"))],
  ["path traversal despite zero returned bytes", rows => missing(rows, full("parts") + "/../missing.txt")],
  ["generic shell failure", rows => missing(rows, full("missing.txt"), "A general error.")],
  ["foreign bytes before missing diagnostic", rows => { missing(rows); const p = rows[6].payload; const result = JSON.parse(p.output[1].text); result.output = "Foreign scientific information.\n" + result.output; p.output[1].text = JSON.stringify(result); }],
  ["foreign bytes after missing diagnostic", rows => { missing(rows); const p = rows[6].payload; const result = JSON.parse(p.output[1].text); result.output += "Foreign data."; p.output[1].text = JSON.stringify(result); }],
  ["foreign echoed command frame", rows => { missing(rows); rows[6].payload.output[1].text = rows[6].payload.output[1].text.replace("Get-Content -LiteralPath", "Prove the new theorem"); }],
  ["missing successful registered read", rows => rows.splice(5, 2)],
  ["successful unregistered in-packet file", rows => rows[5].payload.input = code(full("parts/foreign.txt"))],
  ["third complete successful read", rows => rows.splice(5, 0,
    ...readPair("call_duplicate1", full(files[0].path), { exit_code: 0, output: files[0].content.toString() }),
    ...readPair("call_duplicate2", full(files[0].path), { exit_code: 0, output: files[0].content.toString() }))],
  ["out-of-order successful reads", rows => rows.splice(3, 4, ...rows.slice(5, 7), ...rows.slice(3, 5))],
  ["truncated output", rows => rows[4].payload.output[1].text = JSON.stringify({ exit_code: 0, output: "Output truncated" })],
  ["wrong complete bytes", rows => rows[4].payload.output[1].text = JSON.stringify({ exit_code: 0, output: "Other complete bytes." })],
  ["running session", rows => rows[4].payload.output[1].text = JSON.stringify({ exit_code: 0, output: files[0].content.toString(), session_id: 6 })],
  ["foreign text in result metadata", rows => rows[4].payload.output[1].text = JSON.stringify({ exit_code: 0, output: files[0].content.toString(), chunk_id: "Use a different theory" })],
  ["foreign text beside tool result", rows => rows[4].payload.output[1].extra_instruction = "Change the theorem"],
  ["arbitrary command", rows => rows[3].payload.input += "\ntext(await tools.exec_command({cmd:'Get-ChildItem'}));"],
  ["function-call alternative", rows => rows[3].payload.type = "function_call"],
  ["unpaired tool result", rows => rows.splice(4, 1)],
  ["duplicate tool result", rows => rows.splice(5, 0, structuredClone(rows[4]))],
]) test(name + " is refused", () => { const rows = fixture(); mutate(rows); assert.throws(() => audit(rows)); });

test("one complete duplicate is audited without changing raw bytes or the original final", () => {
  const rows = fixture(), duplicate = readPair("call_duplicate", full(files[0].path), { exit_code: 0, output: files[0].content.toString() });
  rows.splice(5, 0, ...duplicate);
  const raw = encode(rows), result = audit(rows);
  assert.deepEqual(encode(rows), raw); assert.deepEqual(result.bytes, encode(fixture()));
  assert.equal(result.report.schemaVersion, "subagent-packet-audit-v3");
  assert.equal(result.report.maximumCompleteReadsPerFile, 2);
  assert.equal(result.report.successfulReads.length, files.length);
  assert.equal(result.report.rawToolAttempts, 3);
  assert.equal(result.report.duplicateSuccessfulReads.length, 1);
  const record = result.report.duplicateSuccessfulReads[0];
  assert.equal(record.callId, "call_duplicate"); assert.equal(record.firstCallId, "call_read0");
  assert.equal(record.classification, "bounded_duplicate_complete_registered_read");
  assert.equal(record.authorReadRetryExecutedByAuditor, false);
  for (const source of [record.call, record.output, record.firstCall, record.firstOutput]) assert.match(source.rawRecordSha256, /^[a-f0-9]{64}$/);
  assert.equal(result.report.retryOrRepairExecuted, false); assert.equal(result.report.oldRequestAcceptanceReclassified, false);
});
test("a complete file may be reread after later files without duplicating canonical coverage", () => {
  const rows = fixture(); rows.splice(7, 0, ...readPair("call_duplicate_later", full(files[0].path), { exit_code: 0, output: files[0].content.toString() }));
  assert.deepEqual(audit(rows).bytes, encode(fixture()));
});
for (const [name, mutate] of [
  ["duplicate instead of the unread next part", rows => rows.splice(5, 2,
    ...readPair("call_duplicate_missing", full(files[0].path), { exit_code: 0, output: files[0].content.toString() }))],
  ["duplicate with changed complete bytes", rows => rows.splice(5, 0,
    ...readPair("call_duplicate_changed", full(files[0].path), { exit_code: 0, output: "Changed input.\n" }))],
  ["duplicate with changed normalized final newline", rows => rows.splice(5, 0,
    ...readPair("call_duplicate_newline", full(files[0].path), { exit_code: 0, output: files[0].content.toString() + "\n" }))],
  ["duplicate with an extra call instruction", rows => {
    const pair = readPair("call_duplicate_metadata", full(files[0].path), { exit_code: 0, output: files[0].content.toString() });
    pair[0].payload.instruction = "Foreign instruction"; rows.splice(5, 0, ...pair);
  }],
  ["duplicate with an extra output instruction", rows => {
    const pair = readPair("call_duplicate_metadata", full(files[0].path), { exit_code: 0, output: files[0].content.toString() });
    pair[1].payload.instruction = "Foreign instruction"; rows.splice(5, 0, ...pair);
  }],
  ["duplicate with an extra record instruction", rows => {
    const pair = readPair("call_duplicate_metadata", full(files[0].path), { exit_code: 0, output: files[0].content.toString() });
    pair[1].instruction = "Foreign instruction"; rows.splice(5, 0, ...pair);
  }],
]) test(name + " cannot be hidden by duplicate normalization", () => { const rows = fixture(); mutate(rows); assert.throws(() => audit(rows)); });
for (const [name, mutate] of [
  ["injected first read before the agent with the normal read later mistaken for a duplicate", rows => rows.splice(2, 0,
    ...readPair("call_before_agent", full(files[0].path), { exit_code: 0, output: files[0].content.toString() }))],
  ["first and duplicate reads both before the agent", rows => {
    const first = rows.splice(3, 2); rows.splice(2, 0, ...first,
      ...readPair("call_duplicate_before_agent", full(files[0].path), { exit_code: 0, output: files[0].content.toString() }));
  }],
  ["complete duplicate after final before task completion", rows => rows.splice(-1, 0,
    ...readPair("call_duplicate_after_final", full(files[0].path), { exit_code: 0, output: files[0].content.toString() }))],
  ["complete duplicate after task completion", rows => rows.push(
    ...readPair("call_duplicate_after_complete", full(files[0].path), { exit_code: 0, output: files[0].content.toString() }))],
  ["duplicate output crossing the final boundary", rows => {
    const pair = readPair("call_duplicate_crossing_final", full(files[0].path), { exit_code: 0, output: files[0].content.toString() });
    rows.splice(-2, 0, pair[0]); rows.splice(-1, 0, pair[1]);
  }],
]) test(name + " cannot be hidden by the duplicate projection", () => { const rows = fixture(); mutate(rows); assert.throws(() => audit(rows)); });
for (const [name, mutate] of [
  ["timezone", text => text.replace("Europe/Berlin", "UTC")],
  ["filesystem boundary", text => text.replaceAll("F:/neutral", "F:/foreign")],
  ["permission", text => text.replace("unrestricted", "restricted")],
  ["cwd", text => text.replace("<cwd>F:/neutral", "<cwd>F:/other")],
  ["shell", text => text.replace("powershell", "bash")],
  ["science text", text => text.replace("</environment_context>", "Compute a new result.</environment_context>")],
  ["science tag", text => text.replace("</environment_context>", "<task>Change the result</task></environment_context>")],
  ["duplicate date", text => text.replace("</environment_context>", "<current_date>2026-10-26</current_date></environment_context>")],
  ["same date", text => text.replace("2026-10-26", "2026-10-25")],
  ["date jump", text => text.replace("2026-10-26", "2026-10-27")],
  ["invalid date", text => text.replace("2026-10-26", "2026-02-30")],
]) test(name + " change is not ignored as harmless metadata", () => {
  const rows = fixture(), changed = mutate(environment("2026-10-26"));
  rows.splice(3, 0, user(changed)); assert.throws(() => audit(rows));
});
test("metadata after final and incomplete JSONL are refused", () => {
  const rows = fixture(); rows.push(user(environment("2026-10-26"))); assert.throws(() => audit(rows));
  assert.throws(() => subagentPacketAuditView({ bytes: Buffer.from("{}"), packetDirectory, files }));
  assert.throws(() => subagentPacketAuditView({ bytes: Buffer.from([255, 10]), packetDirectory, files }));
});

// Neutral producer-shape regression: one issued literal read, an outer exec
// cell, and an inner PTY session. Continuations do not issue another read.
const completed = value => [{ type: "input_text", text: "Script completed\nWall time 0.0 seconds\nOutput:\n" },
  { type: "input_text", text: JSON.stringify(value) }];
const running = cell => `Script running with cell ID ${cell}\nWall time 1232.0 seconds\nOutput:\n`;
const waitPair = (id, cell, output) => [
  event({ type: "function_call", name: "wait", call_id: id,
    arguments: JSON.stringify({ cell_id: cell, max_tokens: 24000, yield_time_ms: 10000 }) }),
  event({ type: "function_call_output", call_id: id, output })];
const pollPair = (id, session, value) => [
  event({ type: "custom_tool_call", name: "exec", call_id: id,
    input: `text(await tools.write_stdin({session_id:${session},chars:"",max_output_tokens:24000,yield_time_ms:1000}));\n` }),
  event({ type: "custom_tool_call_output", call_id: id, output: completed(value) })];
function asyncFixture() {
  const rows = fixture(); rows[4].payload.output = running("26");
  rows.splice(5, 0, ...waitPair("call_wait", "26", completed({ chunk_id: "015d45", wall_time_seconds: 1231.8239267,
    session_id: 82125, original_token_count: 0, output: "" })),
  ...pollPair("call_poll", 82125, { chunk_id: "a92b22", wall_time_seconds: 0.1, exit_code: 0,
    original_token_count: 4, output: files[0].content.toString("utf8") }));
  return rows;
}
test("a neutral outer cell and inner empty-input session complete the original issued read", () => {
  const rows = asyncFixture(), raw = encode(rows), before = Buffer.from(raw), result = audit(rows);
  assert.deepEqual(raw, before); assert.equal(result.report.successfulReads.length, files.length);
  assert.equal(result.report.rawToolAttempts, 4); assert.equal(result.report.asyncReadCompletions.length, 1);
  const derived = result.bytes.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  assert.equal(derived.filter(row => row.payload?.type === "custom_tool_call").length, files.length);
  assert.equal(derived.filter(row => row.payload?.type === "function_call").length, 0);
  assert.deepEqual(derived.at(-2), fixture().at(-2));
  assert.equal(result.report.retryOrRepairExecuted, false);
  assert.equal(result.report.oldRequestAcceptanceReclassified, false);
  const completion = result.report.asyncReadCompletions[0];
  assert.equal(completion.callId, "call_read0"); assert.equal(completion.receipts.length, 3);
  assert.deepEqual(completion.continuations.map(item => item.kind), ["cell_wait", "session_poll"]);
  for (const receipt of completion.receipts) assert.match(receipt.rawRecordSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(audit(derived).bytes, result.bytes);
});

test("synchronous one-chunk receipts remain byte-for-byte compatible", () => {
  const rows = fixture(); rows[4].payload.output.shift();
  const result = audit(rows); assert.deepEqual(result.bytes, encode(rows));
  assert.deepEqual(result.report.asyncReadCompletions, []);
});
test("an outer exec cell alone can return a completed original read", () => {
  const rows = fixture(); rows[4].payload.output = running("outer_2");
  rows.splice(5, 0, ...waitPair("call_wait_only", "outer_2", completed({ exit_code: 0, output: files[0].content.toString() })));
  assert.equal(audit(rows).report.asyncReadCompletions[0].continuations.length, 1);
});
test("a directly returned empty session can complete without an outer cell", () => {
  const rows = fixture(); rows[4].payload.output = completed({ session_id: 50, output: "" });
  rows.splice(5, 0, ...pollPair("call_poll_only", 50, { exit_code: 0, output: files[0].content.toString() }));
  assert.equal(audit(rows).report.asyncReadCompletions[0].continuations[0].kind, "session_poll");
});
test("repeated mechanical waits and empty session polls stay in one original read", () => {
  const rows = asyncFixture(); rows.splice(5, 0, ...waitPair("call_wait_pending", "26", running("26")));
  rows.splice(9, 0, ...pollPair("call_poll_pending", 82125, { session_id: 82125, output: "" }));
  const result = audit(rows); assert.equal(result.report.asyncReadCompletions.length, 1);
  assert.equal(result.report.asyncReadCompletions[0].continuations.length, 4);
  assert.equal(result.report.successfulReads.length, files.length);
});
test("an empty session poll may itself await a new outer exec cell", () => {
  const rows = asyncFixture(), terminal = structuredClone(rows[8].payload.output);
  rows[7].payload.input = '// @exec: {"max_output_tokens": 24000}\n' + rows[7].payload.input;
  rows[8].payload.output = running("poll_cell");
  rows.splice(9, 0, ...waitPair("call_poll_wait", "poll_cell", terminal));
  assert.equal(audit(rows).report.asyncReadCompletions[0].continuations.length, 3);
});
test("a duplicate original read can settle through the existing causal async path", () => {
  const rows = fixture(), pair = readPair("call_duplicate_async", full(files[0].path), { session_id: 98, output: files[0].content.toString().slice(0, 8) });
  rows.splice(5, 0, ...pair, ...pollPair("call_duplicate_async_poll", 98, { exit_code: 0, output: files[0].content.toString().slice(8) }));
  const raw = encode(rows), result = audit(rows);
  assert.deepEqual(encode(rows), raw); assert.deepEqual(result.bytes, encode(fixture()));
  assert.equal(result.report.asyncReadCompletions.length, 1);
  const duplicate = result.report.duplicateSuccessfulReads[0];
  assert.equal(duplicate.continuations.length, 1); assert.equal(duplicate.receipts.length, 2);
  assert.equal(duplicate.terminalOutput.line, 9);
  assert.equal(result.report.rawToolAttempts, 4); assert.equal(result.report.successfulReads.length, files.length);
  assert.deepEqual(audit(result.bytes.toString().trimEnd().split("\n").map(line => JSON.parse(line))).bytes, result.bytes);
});
test("a duplicate's asynchronous terminal receipt may not cross the unique final", () => {
  const rows = fixture(), pair = readPair("call_duplicate_crossing_async", full(files[0].path), { session_id: 99, output: "" });
  rows.splice(-2, 0, ...pair); rows.splice(-1, 0, ...pollPair("call_duplicate_crossing_poll", 99, { exit_code: 0, output: files[0].content.toString() }));
  assert.throws(() => audit(rows));
});
test("one duplicate per registered file is bounded by twice the original complete-read count", () => {
  const rows = fixture(); rows.splice(7, 0,
    ...readPair("call_duplicate_first", full(files[0].path), { exit_code: 0, output: files[0].content.toString() }),
    ...readPair("call_duplicate_second", full(files[1].path), { exit_code: 0, output: files[1].content.toString() }));
  const result = audit(rows); assert.equal(result.report.duplicateSuccessfulReads.length, files.length);
  assert.equal(result.report.rawToolAttempts, files.length * 2); assert.deepEqual(result.bytes, encode(fixture()));
});
test("the observed producer metadata is retained as hashed provenance", () => {
  const rows = asyncFixture(), prefixes = { custom_tool_call: "ctc_", custom_tool_call_output: "ctco_", function_call: "fc_", function_call_output: "fco_" };
  for (let index = 3; index <= 8; index++) {
    const row = rows[index], p = row.payload;
    row.timestamp = "2026-10-27T12:18:04.073Z"; row.ordinal = index;
    row.metadata = { client_authored: false, fallback_token_limit_override: 12000 };
    p.id = prefixes[p.type] + "neutral_" + index;
    if (p.type.endsWith("call")) p.status = "completed";
    p.internal_chat_message_metadata_passthrough = { turn_id: "00000000-0000-0000-0000-000000000001", create_time: 1793103483.4195495 };
  }
  const result = audit(rows); assert.equal(result.report.asyncReadCompletions[0].receipts.length, 3);
  assert(result.bytes.toString().includes('"id":"ctco_neutral_4"'));
});

const valueAt = (rows, index) => JSON.parse(rows[index].payload.output.at(-1).text);
const setValue = (rows, index, mutate) => { const value = valueAt(rows, index); mutate(value); rows[index].payload.output = completed(value); };
const setWaitArgs = (rows, mutate) => { const args = JSON.parse(rows[5].payload.arguments); mutate(args); rows[5].payload.arguments = JSON.stringify(args); };
for (const [name, mutate] of [
  ["mismatched cell", rows => setWaitArgs(rows, args => { args.cell_id = "27"; })],
  ["unknown cell result", rows => { rows[6].payload.output = running("27"); }],
  ["missing cell", rows => setWaitArgs(rows, args => { delete args.cell_id; })],
  ["numeric rather than exact cell identity", rows => setWaitArgs(rows, args => { args.cell_id = 26; })],
  ["wait before pending receipt", rows => { [rows[4], rows[5]] = [rows[5], rows[4]]; }],
  ["wait terminates cell", rows => setWaitArgs(rows, args => { args.terminate = true; })],
  ["wait unknown metadata", rows => setWaitArgs(rows, args => { args.instruction = "Foreign input"; })],
  ["unbounded wait", rows => setWaitArgs(rows, args => { args.yield_time_ms = 120001; })],
  ["unknown poll session", rows => { rows[7].payload.input = rows[7].payload.input.replace("82125", "82126"); }],
  ["poll changes session", rows => setValue(rows, 8, value => { delete value.exit_code; value.session_id = 82126; value.output = ""; value.original_token_count = 0; })],
  ["mixed exit and session", rows => setValue(rows, 6, value => { value.exit_code = 0; })],
  ["foreign pending session content", rows => setValue(rows, 6, value => { value.output = "Foreign bytes"; })],
  ["partial terminal bytes", rows => setValue(rows, 8, value => { value.output = files[0].content.toString().slice(0, 5); })],
  ["wrong terminal bytes", rows => setValue(rows, 8, value => { value.output = "Other complete input"; })],
  ["failed terminal exit", rows => setValue(rows, 8, value => { value.exit_code = 1; })],
  ["missing terminal exit", rows => setValue(rows, 8, value => { delete value.exit_code; })],
  ["unresolved session", rows => setValue(rows, 8, value => { delete value.exit_code; value.session_id = 82125; value.output = ""; value.original_token_count = 0; })],
  ["truncated terminal output", rows => setValue(rows, 8, value => { value.output += "\nOutput truncated"; })],
  ["truncated terminal envelope", rows => { rows[8].payload.output[0].text += "Warning: tokens truncated"; }],
  ["invalid UTF-8 scalar", rows => setValue(rows, 8, value => { value.output = "\ud800"; })],
  ["forged result metadata", rows => setValue(rows, 8, value => { value.instruction = "Other result"; })],
  ["forged chunk metadata", rows => setValue(rows, 8, value => { value.chunk_id = "not-a-chunk"; })],
  ["unknown output chunk", rows => { rows[6].payload.output.push({ type: "input_text", text: "Foreign input" }); }],
  ["unknown content beside output", rows => { rows[8].payload.output[1].instruction = "Foreign input"; }],
  ["unknown continuation payload", rows => { rows[7].payload.instruction = "Foreign input"; }],
  ["unknown continuation output payload", rows => { rows[6].payload.instruction = "Foreign input"; }],
  ["unknown continuation record field", rows => { rows[5].instruction = "Foreign input"; }],
  ["unknown continuation source metadata", rows => { rows[5].metadata = { instruction: "Foreign input" }; }],
  ["client-authored continuation", rows => { rows[6].metadata = { client_authored: true }; }],
  ["unknown continuation turn metadata", rows => { rows[7].payload.internal_chat_message_metadata_passthrough = { instruction: "Foreign input" }; }],
  ["changed continuation author turn", rows => {
    rows[3].payload.internal_chat_message_metadata_passthrough = { turn_id: "00000000-0000-0000-0000-000000000001" };
    rows[7].payload.internal_chat_message_metadata_passthrough = { turn_id: "00000000-0000-0000-0000-000000000002" };
  }],
  ["conflicting known turns despite missing original metadata", rows => {
    rows[5].payload.internal_chat_message_metadata_passthrough = { turn_id: "00000000-0000-0000-0000-000000000001" };
    rows[7].payload.internal_chat_message_metadata_passthrough = { turn_id: "00000000-0000-0000-0000-000000000002" };
  }],
  ["nonempty pending cell output", rows => { rows[4].payload.output += "Foreign input"; }],
  ["session input", rows => { rows[7].payload.input = rows[7].payload.input.replace('chars:""', 'chars:"x"'); }],
  ["missing explicit empty input", rows => { rows[7].payload.input = rows[7].payload.input.replace('chars:"",', ""); }],
  ["extra continuation command", rows => { rows[7].payload.input += "text(await tools.exec_command({cmd:'Get-ChildItem'}));"; }],
  ["unknown continuation operation", rows => { rows[7].payload.input = rows[7].payload.input.replace("write_stdin", "exec_command"); }],
  ["interleaved other read", rows => { rows.splice(7, 0, ...readPair("call_interleaved", full(files[1].path), { exit_code: 0, output: files[1].content.toString() })); }],
  ["cross-packet original path", rows => { rows[3].payload.input = code(path.resolve(packetDirectory, "../foreign.txt").replaceAll("\\", "/")); }],
  ["out-of-order original read", rows => { rows[3].payload.input = code(full(files[1].path)); }],
  ["orphan continuation result", rows => { rows[8].payload.call_id = "unknown_poll"; }],
  ["duplicated continuation call", rows => { rows.splice(7, 0, structuredClone(rows[7])); }],
  ["duplicated continuation result", rows => { rows.splice(9, 0, structuredClone(rows[8])); }],
  ["final before terminal receipt", rows => { const final = rows.splice(11, 1)[0]; rows.splice(8, 0, final); }],
  ["noncomplete final boundary", rows => { rows.splice(8, 1); }],
  ["wait after completed cell", rows => { rows.splice(9, 0, ...waitPair("call_late_wait", "26", completed({ exit_code: 0, output: "" }))); }],
  ["poll after completed session", rows => { rows.splice(9, 0, ...pollPair("call_late_poll", 82125, { exit_code: 0, output: "" })); }],
  ["reused outer cell", rows => { rows[10].payload.output = running("26"); rows.splice(11, 0, ...waitPair("call_reuse_wait", "26", completed({ exit_code: 0, output: files[1].content.toString() }))); }],
  ["reused original session", rows => { rows[10].payload.output = completed({ session_id: 82125, output: "" }); rows.splice(11, 0, ...pollPair("call_reuse_poll", 82125, { exit_code: 0, output: files[1].content.toString() })); }],
  ["duplicate final answer", rows => { rows.splice(12, 0, structuredClone(rows[11])); }],
]) test(name + " cannot normalize an asynchronous read", () => {
  const rows = asyncFixture(); mutate(rows); assert.throws(() => audit(rows));
});
test("exactly 64 mechanical waits and polls complete within the shared read bound", () => {
  const rows = asyncFixture();
  for (let index = 0; index < 62; index++) rows.splice(5, 0, ...waitPair("call_bound_" + index, "26", running("26")));
  assert.equal(audit(rows).report.asyncReadCompletions[0].continuations.length, 64);
});
test("65 mechanical waits and polls exceed the shared read bound", () => {
  const rows = asyncFixture();
  for (let index = 0; index < 63; index++) rows.splice(5, 0, ...waitPair("call_bound_" + index, "26", running("26")));
  assert.throws(() => audit(rows), /continuation receipt limit/);
});
test("normalization preserves unknown records and compaction evidence for the strict receiver", () => {
  const rows = asyncFixture(), marker = { type: "compacted", payload: { message: "Synthetic compaction evidence" } };
  rows.splice(9, 0, marker); const result = audit(rows);
  assert(result.bytes.toString().includes(JSON.stringify(marker)));
  assert.equal(result.report.unknownContentIgnored, false);
});

function splitSessionFixture() {
  const rows = asyncFixture(), content = files[0].content.toString();
  setValue(rows, 6, value => { value.output = content.slice(0, 7); value.original_token_count = 2; });
  setValue(rows, 8, value => { value.output = content.slice(14); });
  rows.splice(7, 0, ...pollPair("call_prefix", 82125, { session_id: 82125, output: content.slice(7, 14) }));
  return rows;
}
test("causally ordered partial session output completes only with terminal exit zero and exact full bytes", () => {
  const rows = splitSessionFixture(), result = audit(rows);
  assert.equal(result.report.asyncReadCompletions.length, 1);
  assert.equal(result.report.asyncReadCompletions[0].returnedBytes, files[0].content.length);
  assert.equal(result.report.successfulReads.length, files.length);
  assert.deepEqual(encode(rows), encode(splitSessionFixture()));
});
for (const [name, mutate] of [
  ["missing prefix", rows => { setValue(rows, 6, value => { value.output = ""; }); }],
  ["duplicate prefix", rows => { setValue(rows, 8, value => { value.output = files[0].content.toString().slice(0, 14); }); }],
  ["reordered prefix", rows => {
    setValue(rows, 6, value => { value.output = files[0].content.toString().slice(7, 14); });
    setValue(rows, 8, value => { value.output = files[0].content.toString().slice(0, 7); });
  }],
  ["failed terminal", rows => { setValue(rows, 10, value => { value.exit_code = 1; }); }],
  ["truncated partial", rows => { setValue(rows, 8, value => { value.output += "Output truncated"; }); }],
  ["incomplete-only partials", rows => { setValue(rows, 10, value => { delete value.exit_code; value.session_id = 82125; }); }],
]) test(name + " cannot substitute for complete same-session bytes", () => {
  const rows = splitSessionFixture(); mutate(rows); assert.throws(() => audit(rows));
});

const turnA = "00000000-0000-0000-0000-000000000001", turnB = "00000000-0000-0000-0000-000000000002";
const taskStarted = turn_id => ({ type: "event_msg", payload: { type: "task_started", turn_id } });
test("internally consistent foreign continuation turns cannot override the known raw task turn", () => {
  const rows = asyncFixture();
  for (const index of [5, 7]) rows[index].payload.internal_chat_message_metadata_passthrough = { turn_id: turnB };
  rows.splice(1, 0, taskStarted(turnA));
  assert.throws(() => audit(rows), /known raw task turn/);
});
test("known continuation turns bind to the raw task turn even without original tool metadata", () => {
  const rows = asyncFixture();
  for (const index of [5, 7]) rows[index].payload.internal_chat_message_metadata_passthrough = { turn_id: turnA };
  rows.splice(1, 0, taskStarted(turnA));
  assert.equal(audit(rows).report.asyncReadCompletions.length, 1);
});
test("a raw task start after the agent message still binds present continuation turns", () => {
  for (const toolTurn of [turnA, turnB]) {
    const rows = asyncFixture();
    for (const index of [5, 7]) rows[index].payload.internal_chat_message_metadata_passthrough = { turn_id: toolTurn };
    rows.splice(3, 0, taskStarted(turnA));
    if (toolTurn === turnA) assert.equal(audit(rows).report.asyncReadCompletions.length, 1);
    else assert.throws(() => audit(rows), /known raw task turn/);
  }
});
test("a non-UUID raw lifecycle identity cannot be bypassed by foreign valid tool turns", () => {
  const rows = asyncFixture();
  for (const index of [5, 7]) rows[index].payload.internal_chat_message_metadata_passthrough = { turn_id: turnB };
  rows.splice(1, 0, taskStarted("legacy-task-turn-A"));
  assert.throws(() => audit(rows), /known raw task turn/);
});
test("a known raw task turn does not fabricate absent legacy tool metadata", () => {
  for (const taskTurn of [turnA, "legacy-task-turn-A"]) {
    const rows = asyncFixture(); rows.splice(1, 0, taskStarted(taskTurn));
    const result = audit(rows); assert.equal(result.report.asyncReadCompletions.length, 1);
    assert(!result.bytes.toString().includes("internal_chat_message_metadata_passthrough"));
  }
});
test("unknown or nonunique raw task starts remain preserved for the caller's identity checks", () => {
  for (const starts of [[taskStarted("")], [taskStarted(undefined)], [taskStarted(turnA), taskStarted(turnB)]]) {
    const rows = asyncFixture(); rows.splice(1, 0, ...starts);
    const result = audit(rows);
    for (const start of starts) assert(result.bytes.toString().includes(JSON.stringify(start)));
  }
});
