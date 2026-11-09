// Engineering eligibility only. This diagnostic never replaces an audit, changes
// native bytes, establishes retained scientific context, or authorizes an author.
import { isDeepStrictEqual } from "node:util";
import { auditCodexChannel, codexReadInvocation, CODEX_SPAWN, parseCodexTranscript } from "./codexChannel.mjs";
import { TEXT_READ_PROTOCOL } from "./codexReadTransport.mjs";
import { sha256 } from "./common.mjs";

export const CODEX_COMPACTION_RECOVERY = "lightweight-codex-compaction-recovery-v1";

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const nonempty = value => typeof value === "string" && value.length > 0;
const count = value => Number.isSafeInteger(value) && value >= 0;
const timestamp = record => typeof record?.timestamp === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(record.timestamp)
  && Number.isFinite(Date.parse(record.timestamp)) ? Date.parse(record.timestamp) : null;
const messageText = item => Array.isArray(item?.content) && item.content.every(block => typeof block?.text === "string")
  ? item.content.map(block => block.text).join("\n") : null;
const messageShape = item => object(item) && item.type === "message" && ["developer", "user", "assistant"].includes(item.role)
  && Array.isArray(item.content) && item.content.length > 0 && item.content.every(block => exactKeys(block, ["type", "text"])
    && ["input_text", "output_text"].includes(block.type) && typeof block.text === "string");

function metadataAudit(audit) {
  if (!audit) return null;
  // Select metadata explicitly. In particular, do not return audit.answer.text.
  const { schemaVersion, auditRulesVersion, readerTransport, passed, findings, context, contextPinned, transcript, stdout, prompt,
    instruction, reads, environmentUpdates, observedContextWindow, contextCompactions, readCoverage } = audit;
  return { schemaVersion, auditRulesVersion, ...(readerTransport ? { readerTransport } : {}), passed, findings: [...findings], context,
    contextPinned, transcript, stdout, prompt, instruction, reads, environmentUpdates, observedContextWindow,
    ...(contextCompactions ? { contextCompactions, readCoverage } : {}) };
}

/** A private projected transcript may pass the *same* strict audit only after
 * removing one mechanically identified native context-replay bundle. Neither the
 * projection nor its pass is a scientific audit or a publishable replacement. */
export async function inspectCompactionRecovery({ transcriptBytes, stdoutBytes, exitCode, manifest, pin = null, expectedPrompt = CODEX_SPAWN }) {
  const findings = [], result = { schemaVersion: CODEX_COMPACTION_RECOVERY, passed: false, recoveryOnly: false,
    authorMutationAuthorized: false, scientificFidelityEstablished: false, contextFidelityEstablished: false,
    compactionTriggerCauseEstablished: false, originalAudit: null, originalFindings: [], classificationFindings: findings,
    diagnosticProjection: { eligibilityOnly: true, channelMechanicsSatisfied: false, removedRecords: [] },
    limitations: ["Eligibility classification only; not an audit, qualification, publication, or author permission.",
      "An unchanged mechanical context replay does not establish the fidelity or cause of native compaction.",
      "The original strict failure and original native bytes remain authoritative and unchanged."] };
  const add = (ok, code) => { if (!ok) findings.push(code); return ok; };
  if (!add(Buffer.isBuffer(transcriptBytes) && Buffer.isBuffer(stdoutBytes), "recovery_input_not_bytes")) return result;
  // Snapshot caller buffers. Projection slices preserve every nonremoved line;
  // there is no rewriting of records, tools, stdout, packet, pin or prompt.
  const nativeBytes = Buffer.from(transcriptBytes), cliBytes = Buffer.from(stdoutBytes);
  let original, parsed;
  try {
    original = await auditCodexChannel({ transcriptBytes: nativeBytes, stdoutBytes: cliBytes, exitCode, manifest, pin, expectedPrompt });
    result.originalAudit = metadataAudit(original);
    result.originalFindings = [...original.findings];
    parsed = parseCodexTranscript(nativeBytes, { includeLines: true });
  } catch {
    findings.push("recovery_original_audit_unavailable");
    return result;
  }
  add(original.passed === false, "recovery_original_not_failed");
  add(pin !== null && original.contextPinned === true, "recovery_context_pin_required");
  add(parsed.errors.length === 0, "recovery_transcript_malformed_or_unsettled");
  add(original.contextCompactions?.length === 1 && original.findings.includes("author_context_compacted"), "recovery_not_one_native_compaction");
  if (findings.length) return result;
  const { records, recordLines } = parsed;
  const compactAt = records.findIndex(record => record.type === "compacted");
  add(compactAt >= 0, "recovery_unsupported_compaction_signal");
  if (findings.length) return result;
  const bundle = records.slice(compactAt, compactAt + 4), [compact, world, turn, settings] = bundle;
  const ordinalMode = Object.hasOwn(compact, "ordinal"), bundleKeys = ordinalMode ? ["timestamp", "ordinal", "type", "payload"] : ["timestamp", "type", "payload"];
  add(bundle.length === 4 && bundle.every(record => exactKeys(record, bundleKeys))
    && world.type === "world_state" && turn.type === "turn_context" && settings.type === "event_msg"
    && settings.payload?.type === "thread_settings_applied", "recovery_bundle_not_exact_native_four_records");
  // Native ordinals need not be gap-free. Require the complete original stream
  // to witness one version and globally increasing, unique safe integer values;
  // never renumber the private projection after removing the bundle.
  add(ordinalMode ? records.every((record, index) => count(record.ordinal) && (index === 0 || record.ordinal > records[index - 1].ordinal))
    : records.every(record => !Object.hasOwn(record, "ordinal")), "recovery_record_ordinals_not_consistent");
  if (findings.length) return result;
  const prior = records.slice(0, compactAt), priorTurns = prior.filter(record => record.type === "turn_context"),
    priorWorlds = prior.filter(record => record.type === "world_state"), priorTurn = priorTurns.at(-1), priorWorld = priorWorlds.at(-1);
  const starts = records.filter(record => record.type === "event_msg" && record.payload?.type === "task_started"),
    completes = records.filter(record => record.type === "event_msg" && record.payload?.type === "task_complete"),
    finals = records.filter(record => record.type === "response_item" && record.payload?.type === "message"
      && record.payload.role === "assistant" && record.payload.phase === "final_answer");
  add(priorTurns.length === 1 && records.filter(record => record.type === "turn_context").length === 2
    && isDeepStrictEqual(turn.payload, priorTurn?.payload), "recovery_turn_replay_not_identical");
  add(exactKeys(world.payload, ["full", "state"]) && world.payload.full === true && priorWorld?.payload?.full === true
    && isDeepStrictEqual(world.payload, priorWorld.payload), "recovery_world_replay_not_identical");
  add(starts.length === 1 && completes.length === 1 && finals.length === 1 && records.indexOf(starts[0]) < compactAt
    && records.indexOf(finals[0]) > compactAt + 3 && records.indexOf(completes[0]) > records.indexOf(finals[0]), "recovery_lifecycle_not_single_before_delivery");
  const times = bundle.map(timestamp), priorTime = timestamp(prior.at(-1));
  add(times.every(value => value !== null) && priorTime !== null && times[0] >= priorTime
    && times.every((value, index) => index === 0 || value >= times[index - 1]) && times[3] - times[0] <= 1000,
    "recovery_bundle_timing_not_native_adjacent");
  // Do not rely on the strict auditor's known-type list for post-delivery content:
  // it accepts some analysis/reasoning and token_count payloads without checking
  // their timing/shape. No post-completion records are removable in this schema.
  add(records.indexOf(completes[0]) === records.length - 1, "recovery_content_after_completion");
  add(threadSettingsMatch(settings.payload, priorTurn?.payload, records.find(record => record.type === "session_meta")?.payload?.id),
    "recovery_thread_settings_not_identical");
  const compaction = inspectCompactionRecordShape({ payload: compact.payload, priorRecords: prior, turn: priorTurn?.payload });
  result.compactionStructure = compaction.checks;
  add(compaction.matched, "recovery_compaction_schema_or_source_unmatched");
  findings.push(...compaction.findings);
  if (findings.length) return result;
  const removedLines = new Set(recordLines.slice(compactAt, compactAt + 4));
  const projectedBytes = Buffer.from(nativeBytes.toString("utf8").split("\n").filter((line, index) => !removedLines.has(index + 1)).join("\n"));
  let projected;
  try {
    projected = await auditCodexChannel({ transcriptBytes: projectedBytes, stdoutBytes: cliBytes, exitCode, manifest, pin, expectedPrompt });
  } catch {
    findings.push("recovery_projection_audit_unavailable");
    return result;
  }
  result.diagnosticProjection = { eligibilityOnly: true, channelMechanicsSatisfied: projected.passed,
    transcript: { sha256: sha256(projectedBytes), bytes: projectedBytes.length }, auditRulesVersion: projected.auditRulesVersion,
    findings: [...projected.findings], removedRecords: bundle.map((record, index) => ({ line: recordLines[compactAt + index],
      recordType: record.type, timestamp: record.timestamp, ...(ordinalMode ? { ordinal: record.ordinal } : {}),
      ...(record.type === "event_msg" ? { eventType: record.payload.type } : {}) })) };
  add(projected.passed && projected.contextCompactions === undefined, "recovery_unexplained_strict_audit_findings");
  result.recoveryOnly = findings.length === 0;
  return result;
}

// No guessed schemas are admissible. These helpers support only the observed
// native four-record envelope; unsupported native versions remain ineligible.
function threadSettingsMatch(settings, turn, threadId) {
  if (!exactKeys(settings, ["type", "thread_id", "thread_settings"]) || settings.type !== "thread_settings_applied" || settings.thread_id !== threadId
    || !exactKeys(settings.thread_settings, ["model", "model_provider_id", "approval_policy", "approvals_reviewer", "permission_profile", "cwd",
      "runtime_workspace_roots", "collaboration_mode", "disabled_plugin_ids"]) || !object(turn)) return false;
  return Object.entries(settings.thread_settings).every(([key, value]) => {
    if (key === "model_provider_id") return value === "openai" && (!Object.hasOwn(turn, key) || turn[key] === value);
    const sourceKey = key === "runtime_workspace_roots" ? "workspace_roots" : key;
    return Object.hasOwn(turn, sourceKey) && isDeepStrictEqual(value, turn[sourceKey]);
  });
}

/** Pure shape/source comparison. Only booleans, counts and fixed diagnostic codes
 * leave this helper: no original/replacement/retained text, ciphertext or IDs. */
export function inspectCompactionRecordShape({ payload, priorRecords = [], turn }) {
  const findings = [], checks = {}, section = (name, value, matched = Object.values(value).every(item => item === true)) => {
    checks[name] = { matched, ...value };
    if (!matched) findings.push(`recovery_compaction_${name}`);
  };
  const prior = Array.isArray(priorRecords) ? priorRecords : [];
  const history = Array.isArray(payload?.replacement_history) ? payload.replacement_history : [],
    metadata = Array.isArray(payload?.replacement_history_metadata) ? payload.replacement_history_metadata : [];
  const sourceRecords = prior.filter(record => record?.type === "response_item" && record.payload?.type === "message"),
    sourceMessages = sourceRecords.map(record => record.payload), contextRecords = sourceRecords.filter(record => record.payload.role !== "assistant"),
    contextMessages = contextRecords.map(record => record.payload), metadataInspection = replacementMetadataInspection(metadata, contextRecords[4], prior, turn);
  section("header", {
    keysExact: exactKeys(payload, ["message", "replacement_history", "replacement_history_metadata", "retained_context", "window_number",
      "first_window_id", "previous_window_id", "window_id", "compaction_response_id", "latest_token_usage_record", "resume_metadata"]),
    messageEmpty: payload?.message === "", windowNumberIsOne: payload?.window_number === 1,
    firstWindowIdPresent: nonempty(payload?.first_window_id), previousWindowIdPresent: nonempty(payload?.previous_window_id),
    windowIdPresent: nonempty(payload?.window_id), responseIdPresent: nonempty(payload?.compaction_response_id),
    historyLengthIsSix: history.length === 6, metadataLengthIsSix: metadata.length === 6,
    metadataNativeOnly: metadataInspection.matched,
  });
  checks.header.metadataVersions = metadataInspection;
  const contextChecks = contextHistoryInspection(history, contextMessages, sourceMessages, turn);
  section("replacement_context", contextChecks, contextMessages.length === 5
    && isDeepStrictEqual(contextMessages.map(item => item.role), ["developer", "developer", "developer", "user", "user"])
    && history.length === 6 && contextHistoryMatch(history, contextMessages, sourceMessages, turn));
  const encrypted = history[5];
  section("encrypted", {
    keysExact: exactKeys(encrypted, ["type", "id", "encrypted_content", "internal_chat_message_metadata_passthrough"]),
    nativeCompactionType: encrypted?.type === "compaction", idPresent: nonempty(encrypted?.id), ciphertextPresent: nonempty(encrypted?.encrypted_content),
    passthroughExact: exactKeys(encrypted?.internal_chat_message_metadata_passthrough, ["turn_id"]),
    turnMatches: nonempty(turn?.turn_id) && encrypted?.internal_chat_message_metadata_passthrough?.turn_id === turn.turn_id,
  });
  section("retained", retainedInspection(payload?.retained_context, sourceRecords, turn),
    retainedMessagesMatch(payload?.retained_context, sourceRecords, turn));
  const resume = payload?.resume_metadata, previous = resume?.previous_turn_settings;
  section("resume", {
    keysExact: exactKeys(resume, ["multi_agent_version", "last_started_turn_id", "previous_turn_settings"]),
    lastTurnMatches: nonempty(turn?.turn_id) && resume?.last_started_turn_id === turn.turn_id,
    versionSourcePresent: Object.hasOwn(turn ?? {}, "multi_agent_version"), versionMatches: isDeepStrictEqual(resume?.multi_agent_version, turn?.multi_agent_version),
    previousSettingsExact: exactKeys(previous, ["model", "comp_hash", "realtime_active"]),
    modelSourcePresent: Object.hasOwn(turn ?? {}, "model"), modelMatches: isDeepStrictEqual(previous?.model, turn?.model),
    hashSourcePresent: Object.hasOwn(turn ?? {}, "comp_hash"), hashMatches: isDeepStrictEqual(previous?.comp_hash, turn?.comp_hash),
    realtimeSourcePresent: Object.hasOwn(turn ?? {}, "realtime_active"), realtimeMatches: isDeepStrictEqual(previous?.realtime_active, turn?.realtime_active),
    realtimeInactive: previous?.realtime_active === false,
  });
  const usage = payload?.latest_token_usage_record, threadId = prior.find(record => record?.type === "session_meta")?.payload?.id;
  section("usage", {
    keysExact: exactKeys(usage, ["thread_id", "turn_id", "session_id", "root_turn_id", "response_id", "usage", "turn_token_usage", "thread_token_usage"]),
    threadMatches: nonempty(threadId) && usage?.thread_id === threadId, sessionMatches: nonempty(threadId) && usage?.session_id === threadId,
    turnMatches: nonempty(turn?.turn_id) && usage?.turn_id === turn.turn_id, rootTurnMatches: nonempty(turn?.turn_id) && usage?.root_turn_id === turn.turn_id,
    responseMatches: nonempty(payload?.compaction_response_id) && usage?.response_id === payload.compaction_response_id,
    usageCountersExact: tokenUsage(usage?.usage), turnCountersExact: tokenUsage(usage?.turn_token_usage), threadCountersExact: tokenUsage(usage?.thread_token_usage),
    turnThreadUsageEqual: isDeepStrictEqual(usage?.turn_token_usage, usage?.thread_token_usage),
  });
  return { matched: findings.length === 0, mechanicalStructureOnly: true, authorMutationAuthorized: false, scientificFidelityEstablished: false, findings, checks };
}

function replacementMetadataInspection(metadata, spawnRecord, prior, turn) {
  const nativeFlag = value => exactKeys(value, ["client_authored"]) && value.client_authored === false,
    sourceRequiresBoundMetadata = Object.hasOwn(spawnRecord?.metadata ?? {}, "mcp_attribution"),
    simpleVersionMatched = !sourceRequiresBoundMetadata && metadata.length === 6 && metadata.every(nativeFlag), firstFourExact = metadata.length === 6 && metadata.slice(0, 4).every(nativeFlag),
    spawn = metadata[4], retained = spawn?.retained_source, compact = metadata[5], attribution = compact?.mcp_attribution,
    sources = Array.isArray(attribution?.sources) ? attribution.sources : [], source = sources[0];
  // Complete versions only: either six original native flags, or four flags +
  // the exactly preserved spawn metadata + one exactly bound compaction record.
  const spawnChecks = {
    keysExact: exactKeys(spawn, ["retained_source", "client_authored", "user_input_order", "mcp_attribution"]),
    originalMetadataExact: isDeepStrictEqual(spawn, spawnRecord?.metadata), nativeClientFlag: spawn?.client_authored === false,
    userOrderIsZero: spawn?.user_input_order === 0,
    retainedKeysExact: exactKeys(retained, ["id", "revision", "complete"]), retainedIdKeysExact: exactKeys(retained?.id, ["message_id", "turn_id", "role"]),
    retainedIdMatches: nonempty(spawnRecord?.payload?.id) && retained?.id?.message_id === spawnRecord.payload.id,
    retainedTurnMatches: nonempty(turn?.turn_id) && retained?.id?.turn_id === turn.turn_id,
    retainedRoleMatches: spawnRecord?.payload?.role === "user" && retained?.id?.role === "user", revisionPresent: nonempty(retained?.revision), completeTrue: retained?.complete === true,
    attributionExact: exactKeys(spawn?.mcp_attribution, ["status"]) && spawn.mcp_attribution.status === "none",
  };
  const compactChecks = {
    keysExact: exactKeys(compact, ["client_authored", "compaction_model_hash", "mcp_attribution"]), nativeClientFlag: compact?.client_authored === false,
    modelHashMatches: nonempty(compact?.compaction_model_hash) && compact.compaction_model_hash === turn?.comp_hash,
    attributionKeysExact: exactKeys(attribution, ["status", "sources"]), attributionComplete: attribution?.status === "complete", sourceCountIsOne: sources.length === 1,
    sourceKeysExact: exactKeys(source, ["server_name", "tool_name", "first_turn_id"]), serverIsPacket: source?.server_name === "ap_packet", toolIsReadPacket: source?.tool_name === "read_packet",
    firstTurnMatches: nonempty(turn?.turn_id) && source?.first_turn_id === turn.turn_id,
    originalPacketReadObserved: prior.some(record => {
      if (record?.type !== "response_item" || !object(record.payload)) return false;
      const input = codexReadInvocation(record.payload) ?? codexReadInvocation(record.payload, TEXT_READ_PROTOCOL);
      return exactKeys(input, ["file_name"]) && typeof input.file_name === "string"
        && /^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/.test(input.file_name) && !input.file_name.split("/").includes("..");
    }),
  };
  const sourceBoundVersionMatched = firstFourExact && Object.values(spawnChecks).every(value => value === true) && Object.values(compactChecks).every(value => value === true);
  return { matched: simpleVersionMatched || sourceBoundVersionMatched, simpleVersionMatched, sourceBoundVersionMatched, sourceRequiresBoundMetadata, firstFourExact,
    spawn: spawnChecks, compact: compactChecks };
}

function contextHistoryInspection(history, contexts, sources, turn) {
  const nativeMessageId = value => typeof value === "string" && /^msg_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value),
    keys = ["type", "id", "role", "content", "internal_chat_message_metadata_passthrough"], sourceIds = new Set(sources.map(item => item.id));
  return { sourceCount: contexts.length, sourceRoleOrderExact: isDeepStrictEqual(contexts.map(item => item.role), ["developer", "developer", "developer", "user", "user"]),
    sourceIdsUnique: new Set(contexts.map(item => item.id)).size === contexts.length, historyIdsUnique: new Set(history.map(item => item?.id)).size === history.length,
    spawnExact: messageShape(history[4]) && isDeepStrictEqual(history[4], contexts[4]), spawnNativeId: nativeMessageId(history[4]?.id),
    messages: Array.from({ length: 5 }, (_, index) => {
      const source = contexts[index], replay = history[index], before = source?.internal_chat_message_metadata_passthrough, after = replay?.internal_chat_message_metadata_passthrough;
      return { index, payloadExact: messageShape(replay) && isDeepStrictEqual(replay, source), sourceKeysExact: exactKeys(source, keys), replayKeysExact: exactKeys(replay, keys),
        sourceMessageShape: messageShape(source), replayMessageShape: messageShape(replay), sourceNativeId: nativeMessageId(source?.id), replayNativeId: nativeMessageId(replay?.id),
        replayIdFresh: nonempty(replay?.id) && !sourceIds.has(replay.id), typeEqual: source?.type === replay?.type, roleEqual: source?.role === replay?.role,
        contentEqual: isDeepStrictEqual(source?.content, replay?.content), sourcePassthroughExact: exactKeys(before, ["turn_id", "create_time", "content_item_kinds"]),
        replayPassthroughExact: exactKeys(after, ["turn_id", "content_item_kinds"]), sourceCreateTimeValid: typeof before?.create_time === "number"
          && Number.isFinite(before.create_time) && before.create_time >= 0, sourceTurnMatches: nonempty(turn?.turn_id) && before?.turn_id === turn.turn_id,
        replayTurnMatches: nonempty(turn?.turn_id) && after?.turn_id === turn.turn_id, contentKindsEqual: isDeepStrictEqual(before?.content_item_kinds, after?.content_item_kinds) };
    }) };
}

function retainedInspection(retained, sources, turn) {
  const users = Array.isArray(retained?.user_messages) ? retained.user_messages : [], assistants = Array.isArray(retained?.assistant_messages) ? retained.assistant_messages : [],
    rows = [...users, ...assistants];
  return { keysExact: exactKeys(retained, ["verified_answers", "incomplete", "user_messages", "user_messages_incomplete", "assistant_messages", "assistant_messages_incomplete", "next_order"]),
    verifiedAnswersEmpty: Array.isArray(retained?.verified_answers) && retained.verified_answers.length === 0,
    incompleteFalse: retained?.incomplete === false, userIncompleteFalse: retained?.user_messages_incomplete === false, assistantIncompleteFalse: retained?.assistant_messages_incomplete === false,
    userCountIsOne: users.length === 1, assistantCountIsThree: assistants.length === 3, nextOrderIsFour: retained?.next_order === 4,
    rowOrdersUnique: new Set(rows.map(row => row?.order)).size === 4, rowIdsUnique: new Set(rows.map(row => row?.message_id)).size === 4,
    rows: rows.slice(0, 4).map((row, index) => {
      const role = index < users.length ? "user" : "assistant", candidates = sources.filter(record => record.payload.role === role && record.payload.id === row?.message_id),
        source = candidates[0]?.payload, retainedSource = candidates[0]?.metadata?.retained_source;
      return { index, keysExact: exactKeys(row, role === "user" ? ["revision", "order", "turn_id", "message_id", "text", "complete"]
        : ["revision", "order", "turn_id", "message_id", "text", "complete", "phase"]),
      orderValid: count(row?.order) && row.order < retained?.next_order, revisionPresent: nonempty(row?.revision), idPresent: nonempty(row?.message_id),
      turnMatches: nonempty(turn?.turn_id) && row?.turn_id === turn.turn_id, completeTrue: row?.complete === true, textString: typeof row?.text === "string",
      sourceCandidateCount: candidates.length, sourceCandidateUnique: candidates.length === 1,
      sourceTurnCandidateCount: candidates.filter(record => record.metadata?.retained_source?.id?.turn_id === row?.turn_id).length,
      sourceRetainedKeysExact: exactKeys(retainedSource, ["id", "revision", "complete"]),
      sourceRetainedIdKeysExact: exactKeys(retainedSource?.id, ["message_id", "turn_id", "role"]), sourceIdMatches: nonempty(row?.message_id) && retainedSource?.id?.message_id === row.message_id,
      sourceTurnMatches: nonempty(row?.turn_id) && retainedSource?.id?.turn_id === row.turn_id, sourceRoleMatches: retainedSource?.id?.role === role,
      sourceRevisionEqual: nonempty(row?.revision) && retainedSource?.revision === row.revision, sourceCompleteTrue: retainedSource?.complete === true,
      sourceTextEqual: object(source) && messageText(source) === row?.text, sourcePhaseEqual: role === "user" || (object(source) && source.phase === row?.phase) };
    }) };
}

function contextHistoryMatch(history, contextMessages, sourceMessages, turn) {
  if (history.slice(0, 5).every((item, index) => messageShape(item) && isDeepStrictEqual(item, contextMessages[index]))) return true;
  // One observed native rewrap, not a general exclusion of IDs or metadata:
  // first three developer + environment user messages get fresh msg_UUID IDs
  // and lose only their original create_time. The spawn stays wholly identical.
  const nativeMessageId = value => typeof value === "string" && /^msg_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
  const keys = ["type", "id", "role", "content", "internal_chat_message_metadata_passthrough"], sourceIds = new Set(sourceMessages.map(item => item.id));
  if (!messageShape(history[4]) || !nativeMessageId(history[4].id) || !isDeepStrictEqual(history[4], contextMessages[4])
    || new Set(contextMessages.map(item => item.id)).size !== contextMessages.length
    || new Set(history.map(item => item?.id)).size !== history.length) return false;
  return history.slice(0, 4).every((item, index) => {
    const source = contextMessages[index], before = source?.internal_chat_message_metadata_passthrough, after = item?.internal_chat_message_metadata_passthrough;
    return exactKeys(source, keys) && exactKeys(item, keys) && messageShape(source) && messageShape(item)
      && nativeMessageId(source.id) && nativeMessageId(item.id) && !sourceIds.has(item.id)
      && source.type === item.type && source.role === item.role && isDeepStrictEqual(source.content, item.content)
      && exactKeys(before, ["turn_id", "create_time", "content_item_kinds"]) && exactKeys(after, ["turn_id", "content_item_kinds"])
      && typeof before.create_time === "number" && Number.isFinite(before.create_time) && before.create_time >= 0
      && before.turn_id === turn?.turn_id && after.turn_id === before.turn_id && isDeepStrictEqual(after.content_item_kinds, before.content_item_kinds);
  });
}

function tokenUsage(value) {
  const keys = ["input_tokens", "cached_input_tokens", "cache_write_input_tokens", "output_tokens", "reasoning_output_tokens", "total_tokens"];
  return exactKeys(value, keys) && keys.every(key => count(value[key]));
}

function retainedMessagesMatch(retained, sources, turn) {
  if (!exactKeys(retained, ["verified_answers", "incomplete", "user_messages", "user_messages_incomplete", "assistant_messages",
    "assistant_messages_incomplete", "next_order"]) || !Array.isArray(retained.verified_answers) || retained.verified_answers.length !== 0
    || retained.incomplete !== false || retained.user_messages_incomplete !== false || retained.assistant_messages_incomplete !== false
    || !Array.isArray(retained.user_messages) || retained.user_messages.length !== 1 || !Array.isArray(retained.assistant_messages)
    || retained.assistant_messages.length !== 3 || retained.next_order !== 4) return false;
  const rows = [...retained.user_messages, ...retained.assistant_messages];
  return rows.every(object) && new Set(rows.map(row => row.order)).size === 4 && new Set(rows.map(row => row.message_id)).size === 4
    && rows.every(row => count(row.order) && row.order < retained.next_order)
    && rows.every((row, index) => {
      if (!exactKeys(row, index === 0 ? ["revision", "order", "turn_id", "message_id", "text", "complete"]
        : ["revision", "order", "turn_id", "message_id", "text", "complete", "phase"])
        || !nonempty(row.revision) || !nonempty(row.message_id) || row.turn_id !== turn?.turn_id || row.complete !== true || typeof row.text !== "string") return false;
      // Establish one source by ID+role *before* inspecting text, revision or
      // turn metadata. Even an identical or foreign-turn alias is ambiguous;
      // never disambiguate by selecting whichever content happens to match.
      const candidates = sources.filter(record => record.payload.role === (index === 0 ? "user" : "assistant") && record.payload.id === row.message_id);
      if (candidates.length !== 1) return false;
      const source = candidates[0].payload, retainedSource = candidates[0].metadata?.retained_source;
      return exactKeys(retainedSource, ["id", "revision", "complete"]) && exactKeys(retainedSource.id, ["message_id", "turn_id", "role"])
        && retainedSource.id.message_id === row.message_id && retainedSource.id.turn_id === row.turn_id && retainedSource.id.role === source.role
        && retainedSource.revision === row.revision && retainedSource.complete === true
        && messageText(source) === row.text && (index === 0 || source.phase === row.phase);
    });
}
