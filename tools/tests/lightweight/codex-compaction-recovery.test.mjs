// Entirely synthetic local fixtures: no author process, API, native rollout,
// scientific packet, qualification, publication or old failure-record mutation.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { auditCodexChannel, CODEX_SPAWN, CODEX_TEXT_SPAWN, loadCodexInstruction } from "../../lightweight/blind/codexChannel.mjs";
import { inspectCompactionRecovery, inspectCompactionRecordShape } from "../../lightweight/blind/codexCompactionRecovery.mjs";
import { packetReader, CODEX_READ_TOOL } from "../../lightweight/blind/codexPacketRead.mjs";
import { readBridgeCode, serializeReadBody, TEXT_READ_PROTOCOL } from "../../lightweight/blind/codexReadTransport.mjs";
import { writePacket } from "../../lightweight/blind/packet.mjs";
import { sha256 } from "../../lightweight/blind/common.mjs";

const jsonl = records => Buffer.from(records.map(record => `${JSON.stringify(record)}\n`).join(""));
const response = payload => ({ type: "response_item", timestamp: "2026-10-10T12:00:00.000Z", payload });
const message = (role, text, id, phase = null) => response({ type: "message", role, id, ...(phase ? { phase } : {}),
  content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] });
const initialAt = "2026-10-10T12:00:00.000Z", compactAt = "2026-10-10T12:00:10.000Z", replayAt = "2026-10-10T12:00:10.001Z";
const threadId = "00000000-0000-4000-8000-000000000001", turnId = "00000000-0000-4000-8000-000000000002";
const counters = { input_tokens: 20, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 3, reasoning_output_tokens: 2, total_tokens: 23 };
const clone = value => structuredClone(value);
const environment = cwd => `<environment_context>\n  <cwd>${cwd}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-10</current_date>\n  <timezone>Europe/Berlin</timezone>\n  <filesystem><workspace_roots><root>${cwd}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;

async function fixture(t, transport = "legacy") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-neutral-compaction-recovery-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const requestBytes = Buffer.from(`NEUTRAL_REQUEST_MUST_NOT_LEAK\n${"Synthetic fixture row, no scientific material.\n".repeat(600)}`);
  const manifest = await writePacket({ packetDir: path.join(root, "packet"), requestBytes, instruction: await loadCodexInstruction() });
  const reader = await packetReader(manifest), expectedPrompt = transport === "text" ? CODEX_TEXT_SPAWN : CODEX_SPAWN;
  const settings = { model: "neutral-model", model_provider_id: "openai", approval_policy: "never", approvals_reviewer: "user",
    permission_profile: { type: "managed", file_system: { type: "restricted", entries: [{ access: "read", path: ":root" }] } },
    cwd: manifest.packetDir, runtime_workspace_roots: [manifest.packetDir], collaboration_mode: { mode: "default" }, disabled_plugin_ids: [] };
  const turn = { type: "turn_context", timestamp: initialAt, payload: { ...clone(settings), turn_id: turnId, workspace_roots: clone(settings.runtime_workspace_roots), sandbox_policy: { type: "read-only" },
    multi_agent_version: "neutral-multi-agent", comp_hash: "neutral-context-hash", realtime_active: false } };
  delete turn.payload.runtime_workspace_roots;
  delete turn.payload.model_provider_id;
  const env = message("user", environment(manifest.packetDir), "neutral-environment");
  const world = { type: "world_state", timestamp: initialAt, payload: { full: true, state: {
    agents_md: {}, apps_instructions: false, collaboration_mode: clone(settings.collaboration_mode), context_window_guidance: "",
    environments: { environments: { local: { cwd: manifest.packetDir, status: "available", shell: "powershell" } },
      current_date: "2026-10-10", timezone: "Europe/Berlin", filesystem: /<filesystem>.*<\/filesystem>/.exec(env.payload.content[0].text)[0] },
    environments_instructions: false, git_attribution: false, host_skills: [], managed_developer_instructions: {}, model: settings.model,
    multi_agent_mode: "default", multi_agent_usage_hint: false, permissions: clone(settings.permission_profile), persistent_mode: {},
    plugins_instructions: false, realtime: { active: false }, skills: { includeInstructions: true },
  } } };
  const sourceMessages = [message("developer", "Generic offline neutral developer catalogue.", "neutral-developer"), env,
    message("user", expectedPrompt, "neutral-request"),
    message("assistant", "NEUTRAL_RETAINED_ANALYSIS_ONE", "neutral-assistant-1", "analysis"),
    message("assistant", "NEUTRAL_RETAINED_ANALYSIS_TWO", "neutral-assistant-2", "analysis"),
    message("assistant", "NEUTRAL_RETAINED_ANALYSIS_THREE", "neutral-assistant-3", "analysis")];
  for (const item of sourceMessages.slice(2)) item.metadata = { client_authored: false, user_input_order: 0, retained_source: {
    id: { turn_id: turnId, message_id: item.payload.id, role: item.payload.role }, revision: "neutral-revision", complete: true } };
  const extraDevelopers = [message("developer", "Generic offline neutral second developer catalogue.", "neutral-developer-2"),
    message("developer", "Generic offline neutral third developer catalogue.", "neutral-developer-3")];
  const records = [{ type: "session_meta", timestamp: initialAt, payload: { id: threadId, source: "exec", cwd: manifest.packetDir,
    cli_version: "neutral-build", base_instructions: { text: "Generic offline neutral base instructions." } } }, turn,
  { type: "event_msg", timestamp: initialAt, payload: { type: "task_started", turn_id: turnId, model_context_window: 123456 } },
  sourceMessages[0], ...extraDevelopers, env, world, ...sourceMessages.slice(2)];
  for (const [index, file_name] of ["INSTRUCTION.txt", "INDEX.txt", ...manifest.parts.map(part => part.file)].entries()) {
    const call_id = `neutral-read-${index}`, shown = await reader({ file_name });
    if (transport === "text") records.push(response({ type: "custom_tool_call", name: "exec", status: "completed", call_id,
      input: readBridgeCode(file_name, TEXT_READ_PROTOCOL) }), response({ type: "custom_tool_call_output", call_id, output: [
      { type: "input_text", text: "Script completed\nWall time 0.01 seconds\nOutput:\n" },
      { type: "input_text", text: serializeReadBody(shown, TEXT_READ_PROTOCOL) }] }));
    else records.push(response({ type: "function_call", name: CODEX_READ_TOOL, call_id, arguments: JSON.stringify({ file_name }) }),
      response({ type: "function_call_output", call_id, output: JSON.stringify({ content: [{ type: "text", text: JSON.stringify(shown) }] }) }));
  }
  const usage = { thread_id: threadId, turn_id: turnId, session_id: threadId, root_turn_id: turnId,
    response_id: "neutral-compaction-response-without-vendor-prefix", usage: clone(counters), turn_token_usage: clone(counters), thread_token_usage: clone(counters) };
  records.push({ type: "token_usage_record", timestamp: initialAt, payload: clone(usage) });
  const cleanRecords = clone(records), answer = "NEUTRAL_FINAL_ANSWER_MUST_NOT_LEAK\n";
  const retained = (item, order) => ({ revision: "neutral-revision", order, turn_id: turnId, message_id: item.id,
    text: item.content[0].text, complete: true, ...(item.role === "assistant" ? { phase: item.phase } : {}) });
  const compact = { type: "compacted", timestamp: compactAt, payload: { message: "", replacement_history: [sourceMessages[0], ...extraDevelopers, ...sourceMessages.slice(1, 3)].map(item => clone(item.payload))
    .concat({ type: "compaction", id: "neutral-encrypted-item", encrypted_content: "NEUTRAL_ENCRYPTED_COMPACTION_MUST_NOT_LEAK",
      internal_chat_message_metadata_passthrough: { turn_id: turnId } }),
    replacement_history_metadata: Array.from({ length: 6 }, () => ({ client_authored: false })), retained_context: { verified_answers: [], incomplete: false,
      user_messages: [retained(sourceMessages[2].payload, 0)], user_messages_incomplete: false,
      assistant_messages: sourceMessages.slice(3).map((item, index) => retained(item.payload, index + 1)), assistant_messages_incomplete: false, next_order: 4 },
    window_number: 1, first_window_id: "00000000-0000-4000-8000-000000000003", previous_window_id: "00000000-0000-4000-8000-000000000004",
    window_id: "00000000-0000-4000-8000-000000000005", compaction_response_id: "neutral-compaction-response-without-vendor-prefix",
    latest_token_usage_record: usage, resume_metadata: { multi_agent_version: turn.payload.multi_agent_version, last_started_turn_id: turnId,
      previous_turn_settings: { model: turn.payload.model, comp_hash: turn.payload.comp_hash, realtime_active: false } } } };
  const replayWorld = clone(world), replayTurn = clone(turn);
  replayWorld.timestamp = replayAt; replayTurn.timestamp = replayAt;
  const applied = { type: "event_msg", timestamp: replayAt, payload: { type: "thread_settings_applied", thread_id: threadId, thread_settings: settings } };
  records.push(compact, replayWorld, replayTurn, applied);
  const final = message("assistant", answer, "neutral-final", "final_answer"); final.timestamp = "2026-10-10T12:00:20.000Z";
  const complete = { type: "event_msg", timestamp: final.timestamp, payload: { type: "task_complete", turn_id: turnId, last_agent_message: answer } };
  records.push(final, complete); cleanRecords.push(clone(final), clone(complete));
  const stdout = [{ type: "thread.started", thread_id: threadId }, { type: "item.completed", item: { id: "neutral-final", type: "agent_message", text: answer } },
    { type: "turn.completed", usage: { input_tokens: 20, output_tokens: 3 } }];
  const pin = (await auditCodexChannel({ transcriptBytes: jsonl(cleanRecords), stdoutBytes: jsonl(stdout), exitCode: 0, manifest, expectedPrompt })).context;
  return { records, cleanRecords, stdout, manifest, pin, expectedPrompt, compact, replayWorld, replayTurn, applied };
}
const inspect = (f, override = {}) => inspectCompactionRecovery({ transcriptBytes: jsonl(f.records), stdoutBytes: jsonl(f.stdout), exitCode: 0,
  manifest: f.manifest, pin: f.pin, expectedPrompt: f.expectedPrompt, ...override });
const strict = f => auditCodexChannel({ transcriptBytes: jsonl(f.records), stdoutBytes: jsonl(f.stdout), exitCode: 0,
  manifest: f.manifest, pin: f.pin, expectedPrompt: f.expectedPrompt });
function noAuthority(result) {
  for (const key of ["passed", "authorMutationAuthorized", "scientificFidelityEstablished", "contextFidelityEstablished", "compactionTriggerCauseEstablished"])
    assert.equal(result[key], false, key);
  assert.equal(result.diagnosticProjection.eligibilityOnly, true);
  const metadata = JSON.stringify(result);
  for (const text of ["NEUTRAL_REQUEST_MUST_NOT_LEAK", "NEUTRAL_FINAL_ANSWER_MUST_NOT_LEAK", "NEUTRAL_RETAINED_ANALYSIS", "NEUTRAL_ENCRYPTED_COMPACTION_MUST_NOT_LEAK"])
    assert.equal(metadata.includes(text), false, text);
}

for (const transport of ["legacy", "text"]) test(`${transport}: exact native replay is eligibility only and retains original strict failure`, async t => {
  const f = await fixture(t, transport), bytes = jsonl(f.records), snapshot = Buffer.from(bytes), original = await strict(f);
  const result = await inspect(f, { transcriptBytes: bytes });
  assert.equal(original.passed, false);
  assert.equal(result.recoveryOnly, true, JSON.stringify(result.classificationFindings));
  assert.equal(result.diagnosticProjection.channelMechanicsSatisfied, true);
  assert.deepEqual(result.originalFindings, original.findings);
  assert.deepEqual(result.originalAudit.findings, original.findings);
  assert.equal(result.originalAudit.passed, false);
  assert.equal(result.originalAudit.reads.allParts, true);
  assert.equal(result.originalAudit.readCoverage.priorWholeFileReadsProveActiveContextWhole, false);
  assert.equal(result.originalAudit.transcript.sha256, sha256(snapshot));
  assert.equal(result.diagnosticProjection.transcript.sha256, sha256(jsonl(f.cleanRecords)));
  assert.deepEqual(bytes, snapshot);
  assert.deepEqual(result.diagnosticProjection.removedRecords.map(record => record.recordType), ["compacted", "world_state", "turn_context", "event_msg"]);
  noAuthority(result);
});

function withOrdinals(f) {
  // Gaps are legitimate native sequence numbers; no projection renumbering.
  for (const [index, record] of f.records.entries()) record.ordinal = 100 + index * 3;
  const compactIndex = f.records.indexOf(f.compact);
  f.cleanRecords = clone(f.records.filter((record, index) => index < compactIndex || index > compactIndex + 3));
  return f;
}
for (const transport of ["legacy", "text"]) test(`${transport}: exact ordinal native bundle preserves gaps, bytes and strict failure`, async t => {
  const f = withOrdinals(await fixture(t, transport)), transcriptBytes = jsonl(f.records), snapshot = Buffer.from(transcriptBytes), original = await strict(f);
  const result = await inspect(f, { transcriptBytes });
  assert.equal(result.recoveryOnly, true, JSON.stringify(result.classificationFindings));
  assert.deepEqual(result.originalFindings, original.findings);
  assert.equal(result.originalAudit.passed, false);
  assert.equal(result.diagnosticProjection.channelMechanicsSatisfied, true);
  assert.deepEqual(result.diagnosticProjection.removedRecords.map(record => record.ordinal),
    [f.compact, f.replayWorld, f.replayTurn, f.applied].map(record => record.ordinal));
  assert.equal(result.diagnosticProjection.transcript.sha256, sha256(jsonl(f.cleanRecords)));
  assert.equal(result.originalAudit.transcript.sha256, sha256(snapshot));
  assert.deepEqual(transcriptBytes, snapshot);
  noAuthority(result);
});

const ordinalMutations = [
  ["one missing bundle ordinal", f => { delete f.replayTurn.ordinal; }],
  ["one extra ordinal in legacy bundle", f => { for (const record of f.records) delete record.ordinal; f.compact.ordinal = 999; }],
  ["all bundle ordinals missing from native version", f => { for (const record of [f.compact, f.replayWorld, f.replayTurn, f.applied]) delete record.ordinal; }],
  ["unknown extra bundle field", f => { f.replayWorld.unknown = true; }],
  ["metadata extra bundle field", f => { f.applied.metadata = {}; }],
  ["changed duplicate ordinal", f => { f.replayTurn.ordinal = f.replayWorld.ordinal; }],
  ["changed decreasing ordinal", f => { f.replayWorld.ordinal = f.compact.ordinal - 1; }],
  ["changed out-of-order ordinal", f => { f.applied.ordinal += 1000; }],
  ["changed unsafe ordinal", f => { f.compact.ordinal = Number.MAX_SAFE_INTEGER + 1; }],
  ["changed fractional ordinal", f => { f.compact.ordinal += 0.5; }],
  ["changed negative ordinal", f => { f.compact.ordinal = -1; }],
  ["missing preceding ordinal", f => { delete f.records[f.records.indexOf(f.compact) - 1].ordinal; }],
  ["missing following ordinal", f => { delete f.records[f.records.indexOf(f.compact) + 4].ordinal; }],
  ["changed preceding bound", f => { f.records[f.records.indexOf(f.compact) - 1].ordinal = f.compact.ordinal; }],
  ["changed following bound", f => { f.records[f.records.indexOf(f.compact) + 4].ordinal = f.applied.ordinal; }],
  ["duplicate outside bundle", f => { f.records[1].ordinal = f.records[0].ordinal; }],
];
for (const [name, mutate] of ordinalMutations) test(`fail closed ordinal version: ${name}`, async t => {
  const f = withOrdinals(await fixture(t)); mutate(f);
  const result = await inspect(f);
  assert.equal(result.recoveryOnly, false, JSON.stringify(result.classificationFindings));
  assert.ok(result.classificationFindings.some(code => ["recovery_record_ordinals_not_consistent", "recovery_bundle_not_exact_native_four_records"].includes(code)));
  noAuthority(result);
});

function withNativeRewrap(f) {
  const contexts = f.records.filter(record => record.type === "response_item" && record.payload?.type === "message" && record.payload.role !== "assistant");
  for (const [index, record] of contexts.entries()) {
    const previousId = record.payload.id;
    record.payload.id = `msg_00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
    if (record.metadata?.retained_source) {
      record.metadata.retained_source.id.message_id = record.payload.id;
      f.compact.payload.retained_context.user_messages.find(row => row.message_id === previousId).message_id = record.payload.id;
    }
    if (index < 4) record.payload.internal_chat_message_metadata_passthrough = { turn_id: turnId, create_time: 1791633600.125, content_item_kinds: ["text"] };
    const replacement = clone(record.payload);
    if (index < 4) {
      replacement.id = `msg_00000000-0000-4000-8000-${String(index + 11).padStart(12, "0")}`;
      delete replacement.internal_chat_message_metadata_passthrough.create_time;
    }
    f.compact.payload.replacement_history[index] = replacement;
  }
  return withOrdinals(f);
}
for (const transport of ["legacy", "text"]) test(`${transport}: exact native context rewrap permits only new IDs and removed create_time`, async t => {
  const f = withNativeRewrap(await fixture(t, transport)), transcriptBytes = jsonl(f.records), snapshot = Buffer.from(transcriptBytes), original = await strict(f);
  const result = await inspect(f, { transcriptBytes });
  assert.equal(result.recoveryOnly, true, JSON.stringify(result.classificationFindings));
  assert.deepEqual(result.originalFindings, original.findings);
  assert.equal(result.originalAudit.passed, false);
  assert.equal(result.diagnosticProjection.channelMechanicsSatisfied, true);
  assert.equal(result.diagnosticProjection.transcript.sha256, sha256(jsonl(f.cleanRecords)));
  assert.deepEqual(transcriptBytes, snapshot);
  noAuthority(result);
});
const rewrapMutations = [
  ["changed developer content", f => { f.compact.payload.replacement_history[0].content[0].text += " injected text"; }],
  ["changed environment content", f => { f.compact.payload.replacement_history[3].content[0].text += " injected text"; }],
  ["changed content kind", f => { f.compact.payload.replacement_history[0].internal_chat_message_metadata_passthrough.content_item_kinds = ["image"]; }],
  ["changed replay turn", f => { f.compact.payload.replacement_history[0].internal_chat_message_metadata_passthrough.turn_id = "foreign-turn"; }],
  ["unknown replay metadata field", f => { f.compact.payload.replacement_history[0].internal_chat_message_metadata_passthrough.unknown = true; }],
  ["restored create_time", f => { f.compact.payload.replacement_history[0].internal_chat_message_metadata_passthrough.create_time = 1791633600.125; }],
  ["unknown replay payload field", f => { f.compact.payload.replacement_history[0].phase = "analysis"; }],
  ["unknown source metadata field", f => { f.records.find(record => record.payload?.role === "developer").payload.internal_chat_message_metadata_passthrough.unknown = true; }],
  ["missing source create_time", f => { delete f.records.find(record => record.payload?.role === "developer").payload.internal_chat_message_metadata_passthrough.create_time; }],
  ["nonfinite source create_time", f => { f.records.find(record => record.payload?.role === "developer").payload.internal_chat_message_metadata_passthrough.create_time = Infinity; }],
  ["string source create_time", f => { f.records.find(record => record.payload?.role === "developer").payload.internal_chat_message_metadata_passthrough.create_time = "1791633600"; }],
  ["negative source create_time", f => { f.records.find(record => record.payload?.role === "developer").payload.internal_chat_message_metadata_passthrough.create_time = -1; }],
  ["unknown source payload field", f => { f.records.find(record => record.payload?.role === "developer").payload.unknown = true; }],
  ["changed role", f => { f.compact.payload.replacement_history[0].role = "user"; }],
  ["changed order", f => { const history = f.compact.payload.replacement_history; [history[0], history[1]] = [history[1], history[0]]; }],
  ["duplicate reissued IDs", f => { f.compact.payload.replacement_history[1].id = f.compact.payload.replacement_history[0].id; }],
  ["duplicate source context IDs", f => { const source = f.records.filter(record => record.payload?.role === "developer"); source[1].payload.id = source[0].payload.id; }],
  ["reissued ID collides with encrypted compaction", f => { f.compact.payload.replacement_history[5].id = f.compact.payload.replacement_history[0].id; }],
  ["ID reused from original", f => { f.compact.payload.replacement_history[0].id = f.records.find(record => record.payload?.role === "developer").payload.id; }],
  ["reissued ID wrong namespace", f => { f.compact.payload.replacement_history[0].id = "other00000000-0000-4000-8000-000000000011"; }],
  ["source ID wrong namespace", f => { f.records.find(record => record.payload?.role === "developer").payload.id = "other00000000-0000-4000-8000-000000000001"; }],
  ["spawn ID changed", f => { f.compact.payload.replacement_history[4].id = "msg_00000000-0000-4000-8000-000000000099"; }],
  ["spawn metadata changed", f => { f.compact.payload.replacement_history[4].internal_chat_message_metadata_passthrough = { turn_id: turnId }; }],
];
for (const [name, mutate] of rewrapMutations) test(`fail closed native rewrap: ${name}`, async t => {
  const f = withNativeRewrap(await fixture(t)); mutate(f);
  const result = await inspect(f);
  assert.equal(result.recoveryOnly, false, JSON.stringify(result.classificationFindings));
  assert.ok(result.classificationFindings.includes("recovery_compaction_schema_or_source_unmatched"));
  noAuthority(result);
});

function withNativeMetadata(f) {
  withNativeRewrap(f);
  const source = f.records.filter(record => record.type === "response_item" && record.payload?.type === "message" && record.payload.role !== "assistant")[4];
  source.metadata.mcp_attribution = { status: "none" };
  const metadata = f.compact.payload.replacement_history_metadata;
  metadata[4] = clone(source.metadata);
  metadata[5] = { client_authored: false, compaction_model_hash: f.replayTurn.payload.comp_hash,
    mcp_attribution: { status: "complete", sources: [{ server_name: "ap_packet", tool_name: "read_packet", first_turn_id: turnId }] } };
  return withOrdinals(f);
}
for (const transport of ["legacy", "text"]) test(`${transport}: complete native metadata binds original spawn and one original packet-reader attribution`, async t => {
  const f = withNativeMetadata(await fixture(t, transport)), transcriptBytes = jsonl(f.records), snapshot = Buffer.from(transcriptBytes), original = await strict(f);
  const result = await inspect(f, { transcriptBytes });
  assert.equal(result.recoveryOnly, true, JSON.stringify(result.classificationFindings));
  assert.deepEqual(result.originalFindings, original.findings);
  assert.equal(result.originalAudit.passed, false);
  assert.equal(result.compactionStructure.header.metadataNativeOnly, true);
  assert.equal(result.compactionStructure.header.metadataVersions.simpleVersionMatched, false);
  assert.equal(result.compactionStructure.header.metadataVersions.sourceBoundVersionMatched, true);
  assert.equal(result.compactionStructure.header.metadataVersions.compact.originalPacketReadObserved, true);
  assert.equal(result.diagnosticProjection.transcript.sha256, sha256(jsonl(f.cleanRecords)));
  assert.deepEqual(transcriptBytes, snapshot);
  noAuthority(result);
});
const nativeMetadataMutations = [
  ["extra flag key", f => { f.compact.payload.replacement_history_metadata[0].unknown = true; }],
  ["first flag true", f => { f.compact.payload.replacement_history_metadata[0].client_authored = true; }],
  ["source-bound spawn plus simple compaction mix", f => { f.compact.payload.replacement_history_metadata[5] = { client_authored: false }; }],
  ["simple spawn plus source-bound compaction mix", f => { f.compact.payload.replacement_history_metadata[4] = { client_authored: false }; }],
  ["source-bound version downgraded to all flags", f => { f.compact.payload.replacement_history_metadata = Array.from({ length: 6 }, () => ({ client_authored: false })); }],
  ["missing metadata item", f => { f.compact.payload.replacement_history_metadata.pop(); }],
  ["extra metadata item", f => { f.compact.payload.replacement_history_metadata.push({ client_authored: false }); }],
  ["spawn metadata extra key", f => { f.compact.payload.replacement_history_metadata[4].unknown = true; }],
  ["spawn metadata client authored", f => { f.compact.payload.replacement_history_metadata[4].client_authored = true; }],
  ["spawn metadata user order changed", f => { f.compact.payload.replacement_history_metadata[4].user_input_order = 1; }],
  ["spawn metadata retained extra key", f => { f.compact.payload.replacement_history_metadata[4].retained_source.unknown = true; }],
  ["spawn metadata retained ID extra key", f => { f.compact.payload.replacement_history_metadata[4].retained_source.id.unknown = true; }],
  ["spawn metadata retained ID changed", f => { f.compact.payload.replacement_history_metadata[4].retained_source.id.message_id = "foreign-message"; }],
  ["spawn metadata retained turn changed", f => { f.compact.payload.replacement_history_metadata[4].retained_source.id.turn_id = "foreign-turn"; }],
  ["spawn metadata retained role changed", f => { f.compact.payload.replacement_history_metadata[4].retained_source.id.role = "assistant"; }],
  ["spawn metadata retained revision changed", f => { f.compact.payload.replacement_history_metadata[4].retained_source.revision = "foreign-revision"; }],
  ["spawn metadata retained complete false", f => { f.compact.payload.replacement_history_metadata[4].retained_source.complete = false; }],
  ["spawn attribution extra key", f => { f.compact.payload.replacement_history_metadata[4].mcp_attribution.unknown = true; }],
  ["spawn attribution wrong status", f => { f.compact.payload.replacement_history_metadata[4].mcp_attribution.status = "complete"; }],
  ["compaction metadata extra key", f => { f.compact.payload.replacement_history_metadata[5].unknown = true; }],
  ["compaction metadata client authored", f => { f.compact.payload.replacement_history_metadata[5].client_authored = true; }],
  ["compaction metadata model hash changed", f => { f.compact.payload.replacement_history_metadata[5].compaction_model_hash = "foreign-model-hash"; }],
  ["compaction metadata model hash empty", f => { f.compact.payload.replacement_history_metadata[5].compaction_model_hash = ""; }],
  ["compaction attribution extra key", f => { f.compact.payload.replacement_history_metadata[5].mcp_attribution.unknown = true; }],
  ["compaction attribution wrong status", f => { f.compact.payload.replacement_history_metadata[5].mcp_attribution.status = "none"; }],
  ["compaction attribution zero sources", f => { f.compact.payload.replacement_history_metadata[5].mcp_attribution.sources = []; }],
  ["compaction attribution extra source", f => { const sources = f.compact.payload.replacement_history_metadata[5].mcp_attribution.sources; sources.push(clone(sources[0])); }],
  ["compaction attribution null source", f => { f.compact.payload.replacement_history_metadata[5].mcp_attribution.sources[0] = null; }],
  ["compaction source extra key", f => { f.compact.payload.replacement_history_metadata[5].mcp_attribution.sources[0].unknown = true; }],
  ["compaction source wrong server", f => { f.compact.payload.replacement_history_metadata[5].mcp_attribution.sources[0].server_name = "foreign-server"; }],
  ["compaction source wrong tool", f => { f.compact.payload.replacement_history_metadata[5].mcp_attribution.sources[0].tool_name = "foreign-tool"; }],
  ["compaction source wrong first turn", f => { f.compact.payload.replacement_history_metadata[5].mcp_attribution.sources[0].first_turn_id = "foreign-turn"; }],
  ["original spawn metadata changed", f => { const source = f.records.find(record => record.metadata?.mcp_attribution?.status === "none"); source.metadata.user_input_order = 1; }],
  ["original spawn metadata unknown key", f => { const source = f.records.find(record => record.metadata?.mcp_attribution?.status === "none"); source.metadata.unknown = true; }],
  ["source and replay metadata matching unknown key", f => { const source = f.records.find(record => record.metadata?.mcp_attribution?.status === "none");
    source.metadata.unknown = "NEUTRAL_UNKNOWN_METADATA_MUST_NOT_LEAK"; f.compact.payload.replacement_history_metadata[4] = clone(source.metadata); }],
  ["original spawn attribution changed", f => { const source = f.records.find(record => record.metadata?.mcp_attribution?.status === "none"); source.metadata.mcp_attribution.status = "foreign"; }],
  ["original packet read attribution absent", f => { f.records = f.records.filter(record => !["function_call", "function_call_output"].includes(record.payload?.type)); }],
  ["original packet read has nonobject input", f => { for (const record of f.records) if (record.payload?.type === "function_call") record.payload.arguments = "10"; }],
  ["original packet read has extra argument", f => { for (const record of f.records) if (record.payload?.type === "function_call") record.payload.arguments = '{"file_name":"INDEX.txt","extra":true}'; }],
];
for (const [name, mutate] of nativeMetadataMutations) test(`fail closed native metadata: ${name}`, async t => {
  const f = withNativeMetadata(await fixture(t)); mutate(f);
  const result = await inspect(f);
  assert.equal(result.recoveryOnly, false, JSON.stringify(result.classificationFindings));
  assert.ok(result.classificationFindings.includes("recovery_compaction_header"));
  assert.equal(result.compactionStructure.header.metadataNativeOnly, false);
  assert.equal(result.compactionStructure.header.metadataVersions.matched, false);
  assert.equal(JSON.stringify(result).includes("NEUTRAL_UNKNOWN_METADATA_MUST_NOT_LEAK"), false);
  noAuthority(result);
});
test("native-rich helper and full result never expose metadata hashes, revisions or source bodies", async t => {
  const f = withNativeMetadata(await fixture(t)), compactIndex = f.records.indexOf(f.compact), nativeBefore = jsonl(f.records);
  const shape = inspectCompactionRecordShape({ payload: f.compact.payload, priorRecords: f.records.slice(0, compactIndex), turn: f.replayTurn.payload });
  const result = await inspect(f);
  assert.equal(shape.matched, true);
  assert.equal(shape.authorMutationAuthorized, false);
  assert.equal(shape.scientificFidelityEstablished, false);
  assert.deepEqual(result.compactionStructure, shape.checks);
  assert.deepEqual(jsonl(f.records), nativeBefore);
  for (const metadata of [JSON.stringify(shape), JSON.stringify(result)]) {
    for (const text of ["neutral-context-hash", "neutral-revision", "NEUTRAL_RETAINED_ANALYSIS", "NEUTRAL_ENCRYPTED_COMPACTION_MUST_NOT_LEAK", "NEUTRAL_REQUEST_MUST_NOT_LEAK"])
      assert.equal(metadata.includes(text), false, text);
  }
  assert.equal(result.recoveryOnly, true);
  noAuthority(result);
});

for (const metadataVersion of ["simple", "rich"]) for (const transport of ["legacy", "text"])
  for (const aliasVersion of ["identical", "different text", "different revision", "different text and revision", "foreign turn"])
    test(`${metadataVersion}/${transport}: ambiguous retained source rejected before content selection (${aliasVersion})`, async t => {
      const f = metadataVersion === "rich" ? withNativeMetadata(await fixture(t, transport)) : withOrdinals(await fixture(t, transport)), original = await strict(f);
      const sourceIndex = f.records.findIndex(record => record.payload?.id === "neutral-assistant-1"), alias = clone(f.records[sourceIndex]);
      if (aliasVersion.includes("text")) alias.payload.content[0].text = "NEUTRAL_AMBIGUOUS_SOURCE_TEXT_MUST_NOT_LEAK";
      if (aliasVersion.includes("revision")) alias.metadata.retained_source.revision = "NEUTRAL_AMBIGUOUS_REVISION_MUST_NOT_LEAK";
      if (aliasVersion === "foreign turn") alias.metadata.retained_source.id.turn_id = "NEUTRAL_AMBIGUOUS_FOREIGN_TURN_MUST_NOT_LEAK";
      // Put the nonmatching alias first to ensure no source selection can fix
      // ambiguity by choosing the second record's matching text or revision.
      f.records.splice(sourceIndex, 0, alias);
      withOrdinals(f);
      const nativeBytes = jsonl(f.records), snapshot = Buffer.from(nativeBytes), compactIndex = f.records.indexOf(f.compact);
      const shape = inspectCompactionRecordShape({ payload: f.compact.payload, priorRecords: f.records.slice(0, compactIndex), turn: f.replayTurn.payload });
      assert.equal(shape.matched, false);
      assert.deepEqual(shape.findings, ["recovery_compaction_retained"]);
      assert.equal(shape.checks.retained.rows[1].sourceCandidateCount, 2);
      assert.equal(shape.checks.retained.rows[1].sourceCandidateUnique, false);
      assert.equal(shape.checks.retained.rows[1].sourceTurnCandidateCount, aliasVersion === "foreign turn" ? 1 : 2);
      const result = await inspect(f, { transcriptBytes: nativeBytes });
      assert.equal(result.recoveryOnly, false);
      assert.ok(result.classificationFindings.includes("recovery_compaction_retained"));
      assert.deepEqual(result.originalFindings, original.findings, "strict gate and original failure findings remain unchanged");
      assert.deepEqual(result.compactionStructure, shape.checks);
      assert.deepEqual(nativeBytes, snapshot);
      for (const metadata of [JSON.stringify(shape), JSON.stringify(result)]) for (const text of ["NEUTRAL_AMBIGUOUS_SOURCE_TEXT_MUST_NOT_LEAK",
        "NEUTRAL_AMBIGUOUS_REVISION_MUST_NOT_LEAK", "NEUTRAL_AMBIGUOUS_FOREIGN_TURN_MUST_NOT_LEAK"]) assert.equal(metadata.includes(text), false);
      noAuthority(result);
    });

const diagnosticCases = [
  ["header", f => { f.compact.payload.message = "NEUTRAL_DIAGNOSTIC_MESSAGE_MUST_NOT_LEAK"; }, result => result.compactionStructure.header.messageEmpty],
  ["replacement_context", f => { f.compact.payload.replacement_history[0].content[0].text += "NEUTRAL_DIAGNOSTIC_CONTENT_MUST_NOT_LEAK"; },
    result => result.compactionStructure.replacement_context.messages[0].contentEqual],
  ["encrypted", f => { f.compact.payload.replacement_history[5].internal_chat_message_metadata_passthrough.turn_id = "NEUTRAL_FOREIGN_TURN_MUST_NOT_LEAK"; },
    result => result.compactionStructure.encrypted.turnMatches],
  ["retained", f => { f.compact.payload.retained_context.assistant_messages[0].phase = "commentary"; }, result => result.compactionStructure.retained.rows[1].sourcePhaseEqual],
  ["resume", f => { f.compact.payload.resume_metadata.previous_turn_settings.comp_hash = "NEUTRAL_FOREIGN_HASH_MUST_NOT_LEAK"; }, result => result.compactionStructure.resume.hashMatches],
  ["usage", f => { f.compact.payload.latest_token_usage_record.usage.unknown = true; }, result => result.compactionStructure.usage.usageCountersExact],
];
for (const [section, mutate, failedCheck] of diagnosticCases) test(`metadata-only diagnosis distinguishes ${section} mismatch`, async t => {
  const f = withNativeRewrap(await fixture(t)); mutate(f);
  const result = await inspect(f);
  assert.equal(result.recoveryOnly, false);
  assert.ok(result.classificationFindings.includes("recovery_compaction_schema_or_source_unmatched"));
  assert.deepEqual(result.classificationFindings.filter(code => code !== "recovery_compaction_schema_or_source_unmatched"), [`recovery_compaction_${section}`]);
  assert.equal(result.compactionStructure[section].matched, false);
  assert.equal(failedCheck(result), false);
  const metadata = JSON.stringify(result);
  for (const text of ["NEUTRAL_DIAGNOSTIC_MESSAGE_MUST_NOT_LEAK", "NEUTRAL_DIAGNOSTIC_CONTENT_MUST_NOT_LEAK", "NEUTRAL_FOREIGN_TURN_MUST_NOT_LEAK", "NEUTRAL_FOREIGN_HASH_MUST_NOT_LEAK"])
    assert.equal(metadata.includes(text), false);
  noAuthority(result);
});
test("pure shape helper is metadata-only, has no I/O or author/scientific permission", async t => {
  const f = withNativeRewrap(await fixture(t)), compactIndex = f.records.indexOf(f.compact);
  const result = inspectCompactionRecordShape({ payload: f.compact.payload, priorRecords: f.records.slice(0, compactIndex), turn: f.replayTurn.payload });
  assert.equal(result.matched, true);
  assert.deepEqual(result.findings, []);
  assert.equal(result.mechanicalStructureOnly, true);
  assert.equal(result.authorMutationAuthorized, false);
  assert.equal(result.scientificFidelityEstablished, false);
  for (const section of Object.values(result.checks)) assert.equal(section.matched, true);
  const metadata = JSON.stringify(result);
  for (const text of ["NEUTRAL_RETAINED_ANALYSIS", "NEUTRAL_ENCRYPTED_COMPACTION", threadId, turnId, "msg_00000000"])
    assert.equal(metadata.includes(text), false, text);
});
test("pure shape helper handles missing/malformed shape without exposing values", () => {
  const result = inspectCompactionRecordShape({ payload: null, priorRecords: null, turn: null });
  assert.equal(result.matched, false);
  assert.deepEqual(result.findings, ["header", "replacement_context", "encrypted", "retained", "resume", "usage"].map(section => `recovery_compaction_${section}`));
  assert.equal(result.authorMutationAuthorized, false);
  assert.equal(result.scientificFidelityEstablished, false);
});

const mutations = [
  ["repeated turn model", f => { f.replayTurn.payload.model = "foreign-model"; }],
  ["repeated turn permission", f => { f.replayTurn.payload.permission_profile.file_system.type = "unrestricted"; }],
  ["repeated turn identity", f => { f.replayTurn.payload.turn_id = "foreign-turn"; }],
  ["replayed unknown world", f => { f.replayWorld.payload.state.unknown = "injected world"; }],
  ["replayed world permission", f => { f.replayWorld.payload.state.permissions.file_system.type = "unrestricted"; }],
  ["settings model", f => { f.applied.payload.thread_settings.model = "foreign-model"; }],
  ["settings roots", f => { f.applied.payload.thread_settings.runtime_workspace_roots.push("C:/foreign"); }],
  ["settings permission", f => { f.applied.payload.thread_settings.approval_policy = "on-request"; }],
  ["settings unknown field", f => { f.applied.payload.thread_settings.unknown = true; }],
  ["settings wrong thread", f => { f.applied.payload.thread_id = "foreign-thread"; }],
  ["settings provider", f => { f.applied.payload.thread_settings.model_provider_id = "foreign-provider"; }],
  ["compaction unknown field", f => { f.compact.payload.unknown = true; }],
  ["client authored replacement", f => { f.compact.payload.replacement_history_metadata[0].client_authored = true; }],
  ["replacement developer injection", f => { f.compact.payload.replacement_history[0].content[0].text += " inserted external developer input"; }],
  ["replacement user injection", f => { f.compact.payload.replacement_history[4].content[0].text = "inserted external operator input"; }],
  ["compaction item changed to assistant message", f => { f.compact.payload.replacement_history[5] = clone(f.compact.payload.replacement_history[0]); }],
  ["encrypted compaction foreign turn", f => { f.compact.payload.replacement_history[5].internal_chat_message_metadata_passthrough.turn_id = "foreign-turn"; }],
  ["encrypted compaction extra role", f => { f.compact.payload.replacement_history[5].role = "developer"; }],
  ["unmatched retained assistant", f => { f.compact.payload.retained_context.assistant_messages[0].text += " altered"; }],
  ["unmatched retained identity", f => { f.compact.payload.retained_context.user_messages[0].message_id = "foreign-message"; }],
  ["unmatched retained revision", f => { f.compact.payload.retained_context.assistant_messages[0].revision = "foreign-revision"; }],
  ["source retained incomplete", f => { f.records.find(record => record.payload?.id === "neutral-assistant-1").metadata.retained_source.complete = false; }],
  ["source retained foreign role", f => { f.records.find(record => record.payload?.id === "neutral-assistant-1").metadata.retained_source.id.role = "user"; }],
  ["source retained unknown shape", f => { f.records.find(record => record.payload?.id === "neutral-assistant-1").metadata.retained_source.unknown = true; }],
  ["incomplete retained context", f => { f.compact.payload.retained_context.incomplete = true; }],
  ["null retained row", f => { f.compact.payload.retained_context.assistant_messages[0] = null; }],
  ["duplicate retained source", f => { const rows = f.compact.payload.retained_context.assistant_messages; rows[1] = { ...clone(rows[0]), order: rows[1].order }; }],
  ["resume turn", f => { f.compact.payload.resume_metadata.last_started_turn_id = "foreign-turn"; }],
  ["resume model", f => { f.compact.payload.resume_metadata.previous_turn_settings.model = "foreign-model"; }],
  ["unknown token metadata", f => { f.compact.payload.latest_token_usage_record.usage.unknown = true; }],
  ["foreign usage session", f => { f.compact.payload.latest_token_usage_record.session_id = "foreign-session"; }],
  ["foreign usage response", f => { f.compact.payload.latest_token_usage_record.response_id = "foreign-response"; }],
  ["unequal cumulative usage", f => { f.compact.payload.latest_token_usage_record.thread_token_usage.total_tokens += 1; }],
  ["second compaction", f => { f.records.splice(f.records.indexOf(f.compact), 0, clone(f.compact)); }],
  ["nonadjacent replay", f => { f.records.splice(f.records.indexOf(f.compact) + 1, 0, response({ type: "reasoning", summary: [] })); }],
  ["reordered replay", f => { const index = f.records.indexOf(f.compact); [f.records[index + 1], f.records[index + 2]] = [f.records[index + 2], f.records[index + 1]]; }],
  ["unbounded native replay timing", f => { f.applied.timestamp = "2026-10-10T12:00:12.000Z"; }],
  ["external user injection", f => { f.records.splice(f.records.indexOf(f.compact), 0, message("user", "neutral external input", "external-user")); }],
  ["external developer injection", f => { f.records.splice(f.records.indexOf(f.compact), 0, message("developer", "neutral external developer", "external-developer")); }],
  ["extra tool", f => { f.records.splice(f.records.indexOf(f.compact), 0, response({ type: "function_call", name: "unknown_tool", call_id: "unknown", arguments: "{}" })); }],
  ["unknown event", f => { f.records.splice(f.records.indexOf(f.compact), 0, { type: "event_msg", timestamp: initialAt, payload: { type: "unknown_event" } }); }],
  ["unknown record", f => { f.records.splice(f.records.indexOf(f.compact), 0, { type: "unknown_record", timestamp: initialAt, payload: {} }); }],
  ["truncated whole read", f => { f.records.find(record => record.payload?.type === "function_call_output").payload.output = '{"content":'; }],
  ["missing whole part", f => { const index = f.records.findIndex(record => record.payload?.type === "function_call"
    && JSON.parse(record.payload.arguments).file_name === f.manifest.parts.at(-1).file); f.records.splice(index, 2); }],
  ["second author lifecycle", f => { f.records.splice(f.records.indexOf(f.compact), 0, { type: "event_msg", timestamp: initialAt, payload: { type: "task_started", turn_id: turnId } }); }],
  ["assistant content after complete", f => { f.records.push(message("assistant", "late content", "late-assistant", "analysis")); }],
  ["reasoning after complete", f => { f.records.push(response({ type: "reasoning", summary: [] })); }],
  ["tool after complete", f => { f.records.push(response({ type: "function_call", name: CODEX_READ_TOOL, call_id: "late", arguments: '{"file_name":"INDEX.txt"}' })); }],
  ["unknown token_count body after complete", f => { f.records.push({ type: "event_msg", timestamp: initialAt, payload: { type: "token_count", text: "injected late content" } }); }],
];
for (const [name, mutate] of mutations) test(`fail closed: ${name}`, async t => {
  const f = await fixture(t); mutate(f);
  const result = await inspect(f);
  assert.equal(result.recoveryOnly, false, JSON.stringify(result));
  assert.ok(result.classificationFindings.length > 0);
  noAuthority(result);
});

test("clean original is not a recovery candidate", async t => {
  const f = await fixture(t), result = await inspect(f, { transcriptBytes: jsonl(f.cleanRecords) });
  assert.equal(result.originalAudit.passed, true);
  assert.equal(result.recoveryOnly, false);
  assert.ok(result.classificationFindings.includes("recovery_original_not_failed"));
  noAuthority(result);
});
test("unknown native compaction event is never enough", async t => {
  const f = await fixture(t); f.compact.type = "event_msg"; f.compact.payload = { type: "context_compacted", turn_id: turnId };
  const result = await inspect(f);
  assert.equal(result.recoveryOnly, false);
  assert.ok(result.classificationFindings.includes("recovery_unsupported_compaction_signal"));
  noAuthority(result);
});
test("a replay bundle by itself cannot explain missing complete native shape", async t => {
  const f = await fixture(t); f.records.splice(f.records.indexOf(f.compact), 1);
  const result = await inspect(f);
  assert.equal(result.recoveryOnly, false);
  assert.ok(result.originalFindings.includes("context_not_read_only_single_turn"));
  assert.ok(result.classificationFindings.includes("recovery_not_one_native_compaction"));
  noAuthority(result);
});
for (const suffix of ["malformed", "unsettled", "invalid UTF8"]) test(`fail closed: transcript ${suffix}`, async t => {
  const f = await fixture(t), bytes = jsonl(f.records), transcriptBytes = suffix === "malformed" ? Buffer.concat([Buffer.from("not-json\n"), bytes])
    : suffix === "unsettled" ? bytes.subarray(0, bytes.length - 1) : Buffer.concat([Buffer.from([0xff, 0x0a]), bytes]);
  const result = await inspect(f, { transcriptBytes });
  assert.equal(result.recoveryOnly, false);
  assert.ok(result.classificationFindings.includes("recovery_transcript_malformed_or_unsettled"));
  assert.ok(result.originalFindings.some(code => /malformed|unsettled|utf8/.test(code)));
  noAuthority(result);
});
test("a foreign context pin stays failed in the unmodified projection", async t => {
  const f = await fixture(t), result = await inspect(f, { pin: { ...f.pin, model: "foreign-model" } });
  assert.equal(result.recoveryOnly, false);
  assert.ok(result.originalFindings.includes("untested_codex_context"));
  assert.ok(result.diagnosticProjection.findings.includes("untested_codex_context"));
  noAuthority(result);
});
test("an unpinned context cannot classify generic developer input as native-only", async t => {
  const f = await fixture(t), result = await inspect(f, { pin: null });
  assert.equal(result.recoveryOnly, false);
  assert.ok(result.classificationFindings.includes("recovery_context_pin_required"));
  noAuthority(result);
});
test("nonbyte input and unreadable records fail closed without leaking error text", async t => {
  const f = await fixture(t), nonbyte = await inspect(f, { transcriptBytes: "not bytes" }), unreadable = await inspect(f, { transcriptBytes: Buffer.from("null\n") });
  for (const result of [nonbyte, unreadable]) { assert.equal(result.recoveryOnly, false); noAuthority(result); }
  assert.deepEqual(nonbyte.classificationFindings, ["recovery_input_not_bytes"]);
  assert.deepEqual(unreadable.classificationFindings, ["recovery_original_audit_unavailable"]);
});
