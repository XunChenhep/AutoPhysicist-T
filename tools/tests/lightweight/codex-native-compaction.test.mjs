// Neutral local JSONL and packet fixtures only. No author process, model, API,
// native rollout, service, scientific request, failure record or qualification.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { auditCodexChannel, CODEX_CHANNEL_AUDIT_RULES, CODEX_SPAWN, loadCodexInstruction, parseCodexTranscript } from "../../lightweight/blind/codexChannel.mjs";
import { packetReader, CODEX_READ_TOOL } from "../../lightweight/blind/codexPacketRead.mjs";
import { writePacket } from "../../lightweight/blind/packet.mjs";

const jsonl = records => Buffer.from(records.map(record => `${JSON.stringify(record)}\n`).join(""));
const response = payload => ({ type: "response_item", payload });
const message = (role, text, phase = null) => response({ type: "message", role, ...(phase ? { phase } : {}),
  content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] });
const environment = cwd => `<environment_context>\n  <cwd>${cwd}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-04</current_date>\n  <timezone>Europe/Berlin</timezone>\n  <filesystem><workspace_roots><root>${cwd}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;
const initialAt = "2026-10-04T21:59:29.858Z";
const compactionAt = "2026-10-04T21:59:40.000Z";

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-neutral-native-compaction-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const requestBytes = Buffer.from(Array.from({ length: 100 }, (_, i) => `Neutral fixture line ${i}: ${"synthetic data; ".repeat(18)}\n`).join(""));
  const manifest = await writePacket({ packetDir: path.join(root, "packet"), requestBytes, instruction: await loadCodexInstruction() });
  const read = await packetReader(manifest), answer = "Neutral fixture final answer.\n";
  const env = message("user", environment(manifest.packetDir));
  const records = [
    { type: "session_meta", payload: { id: "neutral-thread", source: "exec", cwd: manifest.packetDir, cli_version: "neutral-build",
      base_instructions: { text: "Generic offline fixture instructions." } } },
    { type: "turn_context", payload: { turn_id: "neutral-turn", approval_policy: "never", sandbox_policy: { type: "read-only" }, model: "neutral-model" } },
    { type: "event_msg", payload: { type: "task_started", turn_id: "neutral-turn", model_context_window: 123456 } },
    message("developer", "Generic catalogue for this offline fixture."), env,
    { type: "world_state", payload: { full: true, state: {
      agents_md: {}, managed_developer_instructions: {}, persistent_mode: {}, apps_instructions: false, plugins_instructions: false,
      context_window_guidance: "", model: "neutral-model", environments: {
        environments: { local: { cwd: manifest.packetDir, status: "available", shell: "powershell" } },
        current_date: "2026-10-04", timezone: "Europe/Berlin", filesystem: /<filesystem>.*<\/filesystem>/.exec(env.payload.content[0].text)[0],
      },
    } } },
    message("user", CODEX_SPAWN),
  ];
  for (const [i, file_name] of ["INSTRUCTION.txt", "INDEX.txt", ...manifest.parts.map(part => part.file)].entries()) {
    const call_id = `neutral-read-${i}`;
    records.push(response({ type: "function_call", name: CODEX_READ_TOOL, call_id, arguments: JSON.stringify({ file_name }) }),
      response({ type: "function_call_output", call_id, output: JSON.stringify({ content: [{ type: "text", text: JSON.stringify(await read({ file_name })) }] }) }));
  }
  records.push(message("assistant", answer, "final_answer"),
    { type: "event_msg", payload: { type: "task_complete", turn_id: "neutral-turn", last_agent_message: answer } });
  for (const record of records) record.timestamp = initialAt;
  const stdout = [{ type: "thread.started", thread_id: "neutral-thread" },
    { type: "item.completed", item: { id: "neutral-final", type: "agent_message", text: answer } },
    { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }];
  return { records, stdout, manifest, answer };
}

const audit = (f, extra = {}) => auditCodexChannel({ transcriptBytes: jsonl(f.records), stdoutBytes: jsonl(f.stdout), exitCode: 0, manifest: f.manifest, ...extra });
const finalIndex = f => f.records.findIndex(record => record.payload?.phase === "final_answer");
const contextRecord = f => f.records.find(record => record.type === "turn_context");
const worldRecord = f => f.records.find(record => record.type === "world_state");
function addCompaction(f, record = { type: "compacted", payload: { message: "NEUTRAL_SUMMARY_MUST_NOT_LEAK", replacement_history: ["NEUTRAL_REPLACEMENT_MUST_NOT_LEAK"] } }, repeated = true) {
  record.timestamp = compactionAt;
  const following = repeated ? [structuredClone(contextRecord(f)), structuredClone(worldRecord(f))] : [];
  for (const item of following) item.timestamp = compactionAt;
  f.records.splice(finalIndex(f), 0, record, ...following);
  return record;
}

function assertCompacted(result, codes = []) {
  assert.equal(result.passed, false);
  for (const code of ["author_context_compacted", ...codes]) assert.ok(result.findings.includes(code), `${code}: ${JSON.stringify(result.findings)}`);
  assert.equal(result.auditRulesVersion, "codex-channel-v2");
  assert.equal(CODEX_CHANNEL_AUDIT_RULES, "codex-channel-v2");
  assert.equal(result.reads.allParts, true, "historical whole-file deliveries remain observable");
  assert.equal(result.readCoverage.requestWholeReadObserved, true);
  for (const field of ["priorWholeFileReadsProveActiveContextWhole", "activeContextWholeRequestEstablished", "contextFidelityEstablished", "compactionTriggerCauseEstablished"]) {
    assert.equal(result.readCoverage[field], false, field);
  }
  for (const evidence of result.contextCompactions) {
    assert.equal(evidence.contextFidelityEstablished, false);
    assert.equal(evidence.compactionTriggerCauseEstablished, false);
  }
  const metadata = JSON.stringify({ contextCompactions: result.contextCompactions, readCoverage: result.readCoverage });
  for (const text of ["NEUTRAL_SUMMARY_MUST_NOT_LEAK", "NEUTRAL_REPLACEMENT_MUST_NOT_LEAK", "Neutral fixture line", "Neutral fixture final answer"]) assert.ok(!metadata.includes(text));
}

test("clean v2 audit retains its output shape, pass and pinned context", async t => {
  const f = await fixture(t), result = await audit(f);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.deepEqual(result.findings, []);
  assert.equal(result.auditRulesVersion, "codex-channel-v2");
  assert.equal(Object.hasOwn(result, "contextCompactions"), false);
  assert.equal(Object.hasOwn(result, "readCoverage"), false);
  const pinned = await audit(f, { pin: result.context });
  assert.equal(pinned.passed, true);
  assert.deepEqual(pinned.context, result.context);
  assert.deepEqual(pinned.reads, result.reads);
  assert.deepEqual(pinned.answer, result.answer);
});

test("the exact v2 native midnight date pair still passes", async t => {
  const f = await fixture(t), pin = (await audit(f)).context;
  const filesystem = worldRecord(f).payload.state.environments.filesystem;
  const update = message("user", `<environment_context>\n  <current_date>2026-10-05</current_date>\n  <timezone>Europe/Berlin</timezone>\n  ${filesystem}\n</environment_context>`);
  update.timestamp = "2026-10-04T22:00:01.043Z";
  const delta = { type: "world_state", timestamp: "2026-10-04T22:00:01.048Z", payload: { full: false, state: { environments: { current_date: "2026-10-05" } } } };
  f.records.splice(f.records.findIndex(record => record.payload?.type === "function_call"), 0, update, delta);
  for (const record of f.records) if (record.payload?.phase === "final_answer" || record.payload?.type === "task_complete") record.timestamp = delta.timestamp;
  const result = await audit(f, { pin });
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.environmentUpdates.length, 1);
  assert.equal(result.environmentUpdates[0].kind, "native_midnight_date");
  assert.deepEqual(result.context, pin);
  assert.equal(Object.hasOwn(result, "contextCompactions"), false);
});

test("top-level compacted preserves old findings and diagnoses repeated identical turn metadata", async t => {
  const f = await fixture(t), clean = await audit(f), signal = addCompaction(f), result = await audit(f, { pin: clean.context });
  assertCompacted(result, ["unknown_transcript_record", "context_not_read_only_single_turn", "unknown_world_context"]);
  const evidence = result.contextCompactions[0];
  assert.equal(evidence.line, f.records.indexOf(signal) + 1);
  assert.equal(evidence.recordType, "compacted");
  assert.equal(evidence.timestamp, compactionAt);
  assert.equal(evidence.turnIdentityEqual, true);
  assert.equal(evidence.turnContextIdentityEqual, true);
  assert.equal(evidence.turnId, null);
  assert.equal(evidence.signalTurnIdentityMatches, null);
  assert.ok(result.readCoverage.registeredWholeFileReads.every(read => read.resultLine < evidence.line));
  assert.deepEqual(result.reads, clean.reads);
  assert.deepEqual(result.answer, clean.answer);
  assert.deepEqual(result.context, clean.context);
});

test("context_compacted event preserves interruption and unknown-event failure", async t => {
  const f = await fixture(t);
  addCompaction(f, { type: "event_msg", payload: { type: "context_compacted", turn_id: "neutral-turn", summary: "NEUTRAL_SUMMARY_MUST_NOT_LEAK" } }, false);
  const result = await audit(f);
  assertCompacted(result, ["interruption_error_or_compaction", "unknown_context_event"]);
  assert.equal(result.contextCompactions[0].eventType, "context_compacted");
  assert.equal(result.contextCompactions[0].signalTurnIdentityMatches, true);
  assert.equal(result.contextCompactions[0].followingTurnContext, null);
  assert.equal(result.contextCompactions[0].turnContextIdentityEqual, null);
});

test("an unfamiliar native compaction event stays failed and cause remains unknown", async t => {
  const f = await fixture(t);
  addCompaction(f, { type: "event_msg", payload: { type: "auto_compaction_started", cause: "NEUTRAL_SUMMARY_MUST_NOT_LEAK" } }, false);
  const result = await audit(f);
  assertCompacted(result, ["interruption_error_or_compaction", "unknown_context_event"]);
  assert.equal(result.contextCompactions[0].eventType, "auto_compaction_started");
});

test("top-level context_compacted remains an unknown native record", async t => {
  const f = await fixture(t);
  addCompaction(f, { type: "context_compacted", payload: { summary: "NEUTRAL_SUMMARY_MUST_NOT_LEAK" } }, false);
  assertCompacted(await audit(f), ["unknown_transcript_record"]);
});

test("a compacted response item is diagnosed while remaining an unknown item", async t => {
  const f = await fixture(t);
  addCompaction(f, response({ type: "compacted", summary: "NEUTRAL_SUMMARY_MUST_NOT_LEAK" }), false);
  const result = await audit(f);
  assertCompacted(result, ["unknown_response_item"]);
  assert.equal(result.contextCompactions[0].itemType, "compacted");
});

test("identical repeated turns without a native compaction signal still fail", async t => {
  const f = await fixture(t);
  f.records.splice(finalIndex(f), 0, structuredClone(contextRecord(f)));
  const result = await audit(f);
  assert.equal(result.passed, false);
  assert.ok(result.findings.includes("context_not_read_only_single_turn"));
  assert.ok(!result.findings.includes("author_context_compacted"));
  assert.equal(Object.hasOwn(result, "contextCompactions"), false);
});

test("repeated world snapshots without a native compaction signal still fail", async t => {
  const f = await fixture(t);
  f.records.splice(finalIndex(f), 0, structuredClone(worldRecord(f)));
  const result = await audit(f);
  assert.equal(result.passed, false);
  assert.ok(result.findings.includes("unknown_world_context"));
  assert.ok(!result.findings.includes("author_context_compacted"));
});

test("foreign turn metadata remains rejected after compaction", async t => {
  const f = await fixture(t), signal = addCompaction(f);
  const after = f.records[f.records.indexOf(signal) + 1];
  after.payload.turn_id = "neutral-foreign-turn";
  f.records[finalIndex(f)].payload.internal_chat_message_metadata_passthrough = { turn_id: "neutral-foreign-turn" };
  const result = await audit(f);
  assertCompacted(result, ["context_not_read_only_single_turn", "foreign_turn_record"]);
  assert.equal(result.contextCompactions[0].turnIdentityEqual, false);
  assert.equal(result.contextCompactions[0].turnContextIdentityEqual, false);
});

test("a foreign compaction-event turn identity is disclosed without admitting it", async t => {
  const f = await fixture(t);
  addCompaction(f, { type: "event_msg", payload: { type: "context_compacted", turn_id: "neutral-foreign-turn" } }, false);
  const result = await audit(f);
  assertCompacted(result, ["interruption_error_or_compaction", "unknown_context_event"]);
  assert.equal(result.contextCompactions[0].signalTurnIdentityMatches, false);
});

test("project and world injections remain failures alongside compaction", async t => {
  const f = await fixture(t);
  f.records.find(record => record.payload?.role === "developer").payload.content[0].text += " MEMORY_SUMMARY";
  worldRecord(f).payload.state.agents_md = { neutral: "Synthetic injected project instruction." };
  addCompaction(f);
  assertCompacted(await audit(f), ["injected_project_context", "injected_world_context"]);
});

test("ordinary text mentioning compaction creates no structural signal or new finding", async t => {
  const f = await fixture(t);
  f.records.find(record => record.payload?.role === "developer").payload.content[0].text += " This neutral fixture mentions compacted and context_compacted in text.";
  const result = await audit(f);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(Object.hasOwn(result, "contextCompactions"), false);
});

test("compaction evidence lines retain actual JSONL offsets around blank or malformed lines", async t => {
  const f = await fixture(t), signal = addCompaction(f, { type: "compacted", payload: { message: "NEUTRAL_SUMMARY_MUST_NOT_LEAK" } }, false);
  const ordinary = jsonl(f.records), prefix = Buffer.from("\nnot-json\n\n"), transcriptBytes = Buffer.concat([prefix, ordinary]);
  const result = await audit(f, { transcriptBytes });
  assertCompacted(result, ["malformed_line_2", "unknown_transcript_record"]);
  assert.equal(result.contextCompactions[0].line, f.records.indexOf(signal) + 4);
  assert.equal(result.contextCompactions[0].precedingTurnContext.line, f.records.indexOf(contextRecord(f)) + 4);
  const legacyParsed = parseCodexTranscript(ordinary);
  assert.equal(Object.hasOwn(legacyParsed, "recordLines"), false, "the default parser output remains unchanged");
});
