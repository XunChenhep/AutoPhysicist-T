// A distinct Codex execution channel. It never emits Claude transcripts, Plan identities
// or an old audit-final pass. This preflight is not yet the M13b publication/carry audit.
import path from "node:path";
import { promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { ensure, readRegular, samePath, sha256 } from "./common.mjs";
import { packetContents } from "./packet.mjs";
import { CODEX_READ_TOOL, packetReader } from "./codexPacketRead.mjs";
import { LEGACY_READ_PROTOCOL, TEXT_READ_PROTOCOL, DIRECT_INPUT_PROTOCOL, TEXT_SPAWN, codexReadProtocol,
  codexTransportReadInvocation, codexTransportReadOutput } from "./codexReadTransport.mjs";
import { DIRECT_INPUT_PREFIX, DIRECT_INSTRUCTION_VERSION, loadCodexDirectInstruction, readCodexDirectInput } from "./codexDirectInput.mjs";
import { isCodexStdoutReconnectPolicy, codexStdoutReconnectAuditRules, inspectCodexStdoutReconnect } from "./codexStdoutReconnect.mjs";
import { validateCodexModelSelection } from "./codexModelSelection.mjs";

export const CODEX_CHANNEL = "lightweight-codex-exec-channel-v1";
// Audit semantics are versioned independently of the unchanged transport/instruction.
// v2 recognizes one exact native midnight delta; it never replaces a v1 audit.
export const CODEX_CHANNEL_AUDIT_RULES = "codex-channel-v2";
// New native builds may carry a catalog identity, never catalog text/instructions.
// Keep this metadata policy separate from the transport and reconnect audit rules.
export const CODEX_MODEL_CATALOG_WORLD_POLICY = "codex-model-catalog-world-v1";
export const CODEX_EXACT_BASE_INSTRUCTIONS_POLICY = "codex-exact-qualified-base-instructions-v1";
export const CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY = "codex-qualified-base-terminal-empty-lines-v1";

/** Pin the exact previously qualified base, never an allowlist for changed context. */
export async function readCodexBaseInstructions(reference, pin) {
  if (reference === null) return null;
  ensure(reference !== null && typeof reference === "object" && !Array.isArray(reference)
    && Object.keys(reference).sort().join(",") === "bytes,file,policy,sha256"
    && [CODEX_EXACT_BASE_INSTRUCTIONS_POLICY, CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY].includes(reference.policy) && typeof reference.file === "string"
    && path.isAbsolute(reference.file) && !/[\r\n\0]/.test(reference.file)
    && Number.isSafeInteger(reference.bytes) && reference.bytes > 0 && reference.bytes <= 256 * 1024
    && /^[a-f0-9]{64}$/.test(reference.sha256 ?? "")
    && reference.bytes === pin?.base?.bytes && reference.sha256 === pin?.base?.sha256,
  "CODEX_BASE_INSTRUCTIONS_INVALID", "The optional base must exactly match the qualified context pin.");
  const before = await fs.lstat(reference.file, { bigint: true });
  ensure(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n
    && samePath(await fs.realpath(reference.file), reference.file),
  "CODEX_BASE_INSTRUCTIONS_REDIRECTED", "Base instructions require one canonical single-link regular file.");
  ensure(before.size === BigInt(reference.bytes), "CODEX_BASE_INSTRUCTIONS_CHANGED", "Base instruction byte length changed.");
  const handle = await fs.open(reference.file, "r"), buffer = Buffer.alloc(reference.bytes + 1);
  let total = 0, opened, finished;
  try {
    opened = await handle.stat({ bigint: true });
    ensure(["dev", "ino", "nlink", "size", "mtimeNs", "ctimeNs"].every(key => before[key] === opened[key]),
      "CODEX_BASE_INSTRUCTIONS_CHANGED", "Base instruction identity changed before opening.");
    while (total < buffer.length) {
      const { bytesRead } = await handle.read(buffer, total, buffer.length - total, null);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    finished = await handle.stat({ bigint: true });
  } finally { await handle.close(); }
  const bytes = buffer.subarray(0, total), after = await fs.lstat(reference.file, { bigint: true });
  ensure(["dev", "ino", "nlink", "size", "mtimeNs", "ctimeNs"].every(key => before[key] === finished[key] && before[key] === after[key])
    && samePath(await fs.realpath(reference.file), reference.file)
    && bytes.length === reference.bytes && sha256(bytes) === reference.sha256
    && Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes),
  "CODEX_BASE_INSTRUCTIONS_CHANGED", "Base instruction bytes, identity or UTF-8 changed.");
  return { reference: { ...reference }, bytes };
}

/** Reconstruct only this launch's owned copy and exact source; historical absence is explicit. */
export async function validateCodexLaunchBaseInstructions({ launch, recordDir, pin, expected = null, allowHistoricalUnpinned = false }) {
  ensure(typeof allowHistoricalUnpinned === "boolean", "CODEX_BASE_INSTRUCTIONS_INVALID", "Invalid historical base replay option.");
  if (!Object.hasOwn(launch, "baseInstructions")) {
    if (expected !== null) await readCodexBaseInstructions(expected, pin);
    ensure(expected === null || allowHistoricalUnpinned, "CODEX_BASE_INSTRUCTIONS_MISSING", "A new pinned-base launch must record its owned base copy.");
    return null;
  }
  const value = launch.baseInstructions;
  ensure(expected !== null && value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join(",") === "bytes,file,policy,sha256,source"
    && isDeepStrictEqual(value.source, expected) && value.policy === expected.policy && typeof recordDir === "string" && path.isAbsolute(recordDir)
    && typeof value.file === "string" && samePath(value.file, path.join(recordDir, "base-instructions.txt")),
  "CODEX_BASE_INSTRUCTIONS_INVALID", "The launch base copy must belong to this record and exact profile source.");
  const original = await readCodexBaseInstructions(expected, pin);
  const local = { policy: value.policy, file: value.file, bytes: value.bytes, sha256: value.sha256 };
  const copy = await readCodexBaseInstructions(local, pin);
  ensure(original.bytes.equals(copy.bytes), "CODEX_BASE_INSTRUCTIONS_CHANGED", "The launch base differs from the qualified source.");
  return local.file;
}
export const CODEX_INSTRUCTION = "lightweight-codex-instruction-v1";
// Pinned after creating this new instruction, not by changing a Claude instruction.
export const CODEX_INSTRUCTION_SHA = "b412dc35ac4f4cb9c11926ca9f71cfbb62f72e64359076eadaab754a4e67eaf1";
export const CODEX_SPAWN = 'Your task is in this registered packet directory. Start by reading INSTRUCTION.txt through the packet-reader call text(await tools.mcp__ap_packet__read_packet({file_name:"INSTRUCTION.txt"}));. Then read INDEX.txt and the listed parts, rather than request.txt or request.wrapped.txt, which can exceed the tool-output capacity. For each file use only that direct read_packet call with its registered file_name; do not discover tools or run other code.';
export const CODEX_TEXT_SPAWN = TEXT_SPAWN;
export function codexSpawnForTransport(protocol = LEGACY_READ_PROTOCOL) {
  codexReadProtocol(protocol);
  return protocol === DIRECT_INPUT_PROTOCOL ? DIRECT_INPUT_PREFIX : protocol === TEXT_READ_PROTOCOL ? CODEX_TEXT_SPAWN : CODEX_SPAWN;
}

/** Direct metadata is only a prefix; the actual native input is always constructed
 * from the checked complete manifest before launch, claim and audit. */
export async function codexPromptForManifest(manifest, protocol = LEGACY_READ_PROTOCOL) {
  codexReadProtocol(protocol);
  return protocol === DIRECT_INPUT_PROTOCOL ? (await readCodexDirectInput(manifest)).prompt : codexSpawnForTransport(protocol);
}

export async function loadCodexInstruction(protocol = LEGACY_READ_PROTOCOL) {
  codexReadProtocol(protocol);
  if (protocol === DIRECT_INPUT_PROTOCOL) return loadCodexDirectInstruction();
  const text = await readRegular(fileURLToPath(new URL("instruction-codex-v1.txt", import.meta.url)));
  ensure(sha256(text) === CODEX_INSTRUCTION_SHA, "CODEX_INSTRUCTION_CHANGED", "The Codex instruction changed without a new version.");
  return { version: CODEX_INSTRUCTION, sha256: CODEX_INSTRUCTION_SHA, text };
}

export const CODEX_COLLABORATION_MODE_OFF_OBSERVATION = "codex-collaboration-mode-off-observation-v1";
export function codexCollaborationModeInstructions(value = null) {
  ensure(value === null || value === false, "CODEX_COLLABORATION_MODE_OPTION_INVALID", "Only the unchanged historical mode or explicitly disabled collaboration instructions are supported.");
  return value;
}

export function codexArguments({ packetDir, manifestFile, readerFile, node = process.execPath, readerTransport = LEGACY_READ_PROTOCOL, modelSelection = null,
  includeCollaborationModeInstructions = null, baseInstructionsFile = null }) {
  codexCollaborationModeInstructions(includeCollaborationModeInstructions);
  codexReadProtocol(readerTransport);
  // Explicit pinned model for live launches; no default-model fallback. No
  // resume/fork, ephemeral transcript, config write or application API.
  const toml = value => JSON.stringify(value.replace(/\\/g, "/"));
  const args = ["exec", "--ignore-user-config", "--ignore-rules", "--sandbox", "read-only", "--skip-git-repo-check", "-C", path.resolve(packetDir), "--json"];
  // Null only reconstructs historical argv. Every live producer requires selection.
  if (modelSelection !== null) args.push("--model", validateCodexModelSelection(modelSelection).model);
  for (const name of ["memories", "multi_agent", "plugins", "apps", "hooks", "shell_tool", "unified_exec", "workspace_dependencies", "shell_snapshot", "view_image", "browser_use", "computer_use", "image_generation"]) args.push("--disable", name);
  args.push("--enable", "skip_host_skill_discovery", "-c", 'web_search="disabled"', "-c", 'approval_policy="never"');
  if (includeCollaborationModeInstructions === false) args.push("-c", "include_collaboration_mode_instructions=false");
  if (baseInstructionsFile !== null) {
    ensure(typeof baseInstructionsFile === "string" && path.isAbsolute(baseInstructionsFile) && !/[\r\n\0]/.test(baseInstructionsFile),
      "CODEX_BASE_INSTRUCTIONS_INVALID", "The base instruction override requires one absolute file.");
    args.push("-c", `model_instructions_file=${toml(baseInstructionsFile)}`);
  }
  if (readerTransport !== DIRECT_INPUT_PROTOCOL)
    args.push("-c", `mcp_servers.ap_packet.command=${toml(node)}`, "-c", `mcp_servers.ap_packet.args=[${toml(readerFile)},${toml(manifestFile)}]`);
  args.push("-");
  return args;
}

const contentText = item => (item?.content ?? []).filter(block => typeof block?.text === "string").map(block => block.text).join("\n");
const textIdentity = text => ({ bytes: Buffer.byteLength(text), sha256: sha256(text) });

/** Keep raw identities; only the explicitly bound base policy permits terminal empty lines. */
async function compareCodexContext(context, pin, base, baseInstructions) {
  ensure(baseInstructions === null || [CODEX_EXACT_BASE_INSTRUCTIONS_POLICY, CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY].includes(baseInstructions?.policy),
    "CODEX_BASE_INSTRUCTIONS_INVALID", "Unknown base context comparison policy.");
  if (baseInstructions?.policy !== CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY)
    return { matches: pin === null || JSON.stringify(context) === JSON.stringify(pin), proof: null };
  const original = await readCodexBaseInstructions(baseInstructions, pin);
  const canonical = text => text.replace(/(?:\r?\n)+$/, "");
  const { base: expectedRawBase, ...expectedOther } = pin;
  const { base: observedRawBase, ...observedOther } = context;
  const expectedCanonicalBase = textIdentity(canonical(original.bytes.toString("utf8")));
  const observedCanonicalBase = typeof base === "string" ? textIdentity(canonical(base)) : null;
  const nonBaseExact = isDeepStrictEqual(expectedOther, observedOther);
  const compatible = nonBaseExact && isDeepStrictEqual(expectedCanonicalBase, observedCanonicalBase);
  return { matches: compatible, proof: { policy: CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY,
    expectedRawBase, observedRawBase, expectedCanonicalBase, observedCanonicalBase, nonBaseExact, compatible } };
}
const exactKeys = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const environmentPattern = /^<environment_context>\n {2}<cwd>[^<>\r\n]+<\/cwd>\n {2}<shell>powershell<\/shell>\n {2}<current_date>\d{4}-\d{2}-\d{2}<\/current_date>\n {2}<timezone>[^<>\r\n]+<\/timezone>\n {2}<filesystem><workspace_roots><root>[^<>\r\n]+<\/root><\/workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root<\/special><\/entry><\/file_system><\/permission_profile><\/filesystem>\n<\/environment_context>$/;

function nativeTimestamp(record) {
  if (typeof record?.timestamp !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(record.timestamp)) return null;
  const at = Date.parse(record.timestamp);
  return Number.isFinite(at) ? at : null;
}

function localDate(record, timezone) {
  const at = nativeTimestamp(record);
  if (at === null) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
    const value = type => parts.find(part => part.type === type)?.value;
    return `${value("year")}-${value("month")}-${value("day")}`;
  } catch { return null; }
}

function followingDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const at = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== date) return null;
  return new Date(at + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** The native host can refresh the date during the one (at most 90 minute) turn.
 * Accept no general environment patch: precisely the observed plaintext/date-only
 * world pair, timestamped after midnight in the original zone and before delivery. */
function midnightEnvironmentDelta(records, environmentRecords, worldRecords) {
  if (environmentRecords.length !== 2 || worldRecords.length !== 2) return false;
  const [initial, update] = environmentRecords, [initialWorld, delta] = worldRecords;
  const text = contentText(initial.payload), worldEnvironment = initialWorld.payload?.state?.environments;
  if (!environmentPattern.test(text) || !worldEnvironment) return false;
  const initialDate = /<current_date>([^<]+)<\/current_date>/.exec(text)?.[1];
  const timezone = /<timezone>([^<]+)<\/timezone>/.exec(text)?.[1];
  const filesystem = /<filesystem>.*<\/filesystem>/.exec(text)?.[0];
  const nextDate = followingDate(initialDate);
  const exactUpdate = `<environment_context>\n  <current_date>${nextDate}</current_date>\n  <timezone>${timezone}</timezone>\n  ${filesystem}\n</environment_context>`;
  const updateAt = records.indexOf(update), worldAt = records.indexOf(delta);
  const initialAt = records.indexOf(initial), initialWorldAt = records.indexOf(initialWorld);
  const deliveryAt = records.findIndex(record => record.type === "response_item" && record.payload?.type === "message"
    && record.payload.role === "assistant" && record.payload.phase === "final_answer");
  const completedAt = records.findIndex(record => record.type === "event_msg" && record.payload?.type === "task_complete");
  const initialTimestamp = nativeTimestamp(initial), initialWorldTimestamp = nativeTimestamp(initialWorld), updateTimestamp = nativeTimestamp(update), deltaTimestamp = nativeTimestamp(delta);
  const deliveredTimestamp = nativeTimestamp(records[deliveryAt]), completedTimestamp = nativeTimestamp(records[completedAt]);
  return nextDate !== null && contentText(update.payload) === exactUpdate
    && exactKeys(delta.payload, ["full", "state"]) && delta.payload.full === false && exactKeys(delta.payload.state, ["environments"])
    && exactKeys(delta.payload.state.environments, ["current_date"]) && delta.payload.state.environments.current_date === nextDate
    && worldEnvironment.current_date === initialDate && worldEnvironment.timezone === timezone && worldEnvironment.filesystem === filesystem
    && worldAt === updateAt + 1 && updateAt > initialAt && updateAt > initialWorldAt
    && deliveryAt > worldAt && completedAt > worldAt
    // Two adjacent native records are serialized separately (the measured pair differs by 5 ms).
    && Number.isFinite(initialTimestamp) && Number.isFinite(initialWorldTimestamp) && Number.isFinite(updateTimestamp) && Number.isFinite(deltaTimestamp)
    && deltaTimestamp >= updateTimestamp && deltaTimestamp - updateTimestamp <= 1000
    && Number.isFinite(deliveredTimestamp) && Number.isFinite(completedTimestamp) && deliveredTimestamp >= deltaTimestamp && completedTimestamp >= deliveredTimestamp
    && updateTimestamp > initialTimestamp && updateTimestamp > initialWorldTimestamp
    && deltaTimestamp - Math.min(initialTimestamp, initialWorldTimestamp) <= 90 * 60 * 1000
    && localDate(initial, timezone) === initialDate && localDate(initialWorld, timezone) === initialDate
    && localDate(update, timezone) === nextDate && localDate(delta, timezone) === nextDate;
}

/** A transport bridge, not general JavaScript permission: precisely one packet read,
 * a literal filename, and unmodified forwarding of its result. Never evaluate code. */
export function codexReadInvocation(call, protocol = LEGACY_READ_PROTOCOL) {
  if (protocol === DIRECT_INPUT_PROTOCOL) return null;
  if (protocol === TEXT_READ_PROTOCOL) return codexTransportReadInvocation(call, protocol);
  codexReadProtocol(protocol);
  if (call?.type === "function_call" && call.name === CODEX_READ_TOOL) {
    try { return JSON.parse(call.arguments); } catch { return null; }
  }
  if (call?.type !== "custom_tool_call" || call.name !== "exec" || call.status !== "completed" || typeof call.input !== "string") return null;
  const match = /^\s*text\(\s*await\s+tools\.mcp__ap_packet__read_packet\(\s*(\{\s*(?:"file_name"|file_name)\s*:\s*"(?:[^"\\]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})*"\s*\})\s*\)\s*\)\s*;?\s*$/.exec(call.input);
  if (!match) return null;
  try { return JSON.parse(match[1].replace(/^\{\s*file_name\s*:/, '{"file_name":')); } catch { return null; }
}

function codexReadOutput(result) {
  if (result?.type === "function_call_output" && typeof result.output === "string") return JSON.parse(result.output);
  if (result?.type !== "custom_tool_call_output" || !Array.isArray(result.output) || result.output.length !== 2) return null;
  const [header, body] = result.output;
  if (![header, body].every(block => exactKeys(block, ["type", "text"]) && block.type === "input_text" && typeof block.text === "string")) return null;
  if (!/^Script completed\nWall time \d+(?:\.\d+)? seconds\nOutput:\n$/.test(header.text)) return null;
  return JSON.parse(body.text);
}

export function parseCodexTranscript(bytes, { includeLines = false } = {}) {
  const text = bytes.toString("utf8"), records = [], recordLines = [], errors = [];
  if (!Buffer.from(text, "utf8").equals(bytes)) errors.push("transcript_not_utf8");
  if (!text.endsWith("\n")) errors.push("transcript_unsettled");
  for (const [index, line] of text.split("\n").entries()) {
    if (!line.trim()) continue;
    try { records.push(JSON.parse(line)); recordLines.push(index + 1); } catch { errors.push(`malformed_line_${index + 1}`); }
  }
  return { records, errors, sha256: sha256(bytes), ...(includeLines ? { recordLines } : {}) };
}

/** Native structural signals only, never summary/replacement text or a permission.
 * Identical turn metadata after a compaction cannot witness the retained context,
 * and no event alone establishes why the native host triggered the compaction. */
function nativeContextCompactions({ records, recordLines }) {
  const turnContexts = records.flatMap((record, index) => record.type === "turn_context" ? [{ record, index }] : []);
  const turnId = record => typeof record?.payload?.turn_id === "string" ? record.payload.turn_id
    : typeof record?.payload?.internal_chat_message_metadata_passthrough?.turn_id === "string" ? record.payload.internal_chat_message_metadata_passthrough.turn_id : null;
  const turnMetadata = entry => entry ? { line: recordLines[entry.index], timestamp: nativeTimestamp(entry.record) === null ? null : entry.record.timestamp,
    turnId: turnId(entry.record) } : null;
  return records.flatMap((record, index) => {
    const eventType = record.type === "event_msg" && typeof record.payload?.type === "string" ? record.payload.type : null;
    const itemType = record.type === "response_item" ? record.payload?.type : null;
    if (!["compacted", "context_compacted"].includes(record.type) && !["compacted", "context_compacted"].includes(itemType)
      && !(eventType && /compact/i.test(eventType))) return [];
    const preceding = turnContexts.filter(entry => entry.index < index).at(-1), following = turnContexts.find(entry => entry.index > index);
    const before = turnMetadata(preceding), after = turnMetadata(following), signalTurnId = turnId(record);
    return [{ line: recordLines[index], recordType: record.type, eventType, itemType: typeof itemType === "string" ? itemType : null,
      timestamp: nativeTimestamp(record) === null ? null : record.timestamp, turnId: signalTurnId,
      signalTurnIdentityMatches: signalTurnId !== null && before?.turnId !== null && before?.turnId !== undefined ? signalTurnId === before.turnId : null,
      precedingTurnContext: before, followingTurnContext: after,
      turnIdentityEqual: before?.turnId !== null && before?.turnId !== undefined && after?.turnId !== null && after?.turnId !== undefined ? before.turnId === after.turnId : null,
      turnContextIdentityEqual: preceding && following ? isDeepStrictEqual(preceding.record.payload, following.record.payload) : null,
      contextFidelityEstablished: false, compactionTriggerCauseEstablished: false }];
  });
}

/** Only mechanical channel facts. No scientific quality/status judgement or answer repair. */
export async function auditCodexChannel({ transcriptBytes, stdoutBytes, exitCode, manifest, expectedPrompt = CODEX_SPAWN, pin = null, requireAllParts = true, readerTransport = null,
  stdoutReconnectPolicy = null, stderrBytes = null, includeCollaborationModeInstructions = null, baseInstructions = null }) {
  codexCollaborationModeInstructions(includeCollaborationModeInstructions);
  readerTransport = codexReadProtocol(readerTransport ?? (expectedPrompt === CODEX_TEXT_SPAWN ? TEXT_READ_PROTOCOL : LEGACY_READ_PROTOCOL));
  const directInput = readerTransport === DIRECT_INPUT_PROTOCOL ? await readCodexDirectInput(manifest) : null;
  ensure(expectedPrompt === (directInput?.prompt ?? codexSpawnForTransport(readerTransport)), "CODEX_PROMPT", "Only the exact versioned neutral input for the checked manifest is accepted.");
  const parsed = parseCodexTranscript(transcriptBytes, { includeLines: true }), findings = [...parsed.errors];
  const add = (ok, code) => { if (!ok) findings.push(code); };
  const records = parsed.records, items = records.filter(r => r.type === "response_item").map(r => r.payload);
  const contextCompactions = nativeContextCompactions(parsed);
  const metas = records.filter(r => r.type === "session_meta").map(r => r.payload);
  const meta = metas[0] ?? {};
  add(metas.length === 1 && meta.source === "exec" && !meta.parent_thread_id, "not_fresh_codex_exec");
  add(samePath(meta.cwd ?? "", manifest.packetDir), "author_cwd_not_packet");
  const turns = records.filter(r => r.type === "turn_context").map(r => r.payload);
  add(turns.length === 1 && turns[0]?.approval_policy === "never" && turns[0]?.sandbox_policy?.type === "read-only", "context_not_read_only_single_turn");
  add(records.every(r => !r.payload?.internal_chat_message_metadata_passthrough?.turn_id || r.payload.internal_chat_message_metadata_passthrough.turn_id === turns[0]?.turn_id), "foreign_turn_record");
  const base = meta.base_instructions?.text;
  const developers = items.filter(p => p.type === "message" && p.role === "developer").map(contentText);
  add(items.filter(p => p.type === "message").every(p => Array.isArray(p.content) && p.content.length > 0 && p.content.every(block => exactKeys(block, ["type", "text"]) && ["input_text", "output_text"].includes(block.type) && typeof block.text === "string")), "unknown_message_content");
  const context = { cliVersion: meta.cli_version ?? null, model: turns[0]?.model ?? null, base: typeof base === "string" ? textIdentity(base) : null, developers: developers.map(textIdentity) };
  add(context.cliVersion !== null && context.model !== null && context.base !== null && developers.length > 0, "context_unwitnessed");
  // Even fork_turns:none desktop children carry project memory and encrypted NEW_TASK bodies.
  add(![base ?? "", ...developers].some(t => /MEMORY_SUMMARY|memory_summary\.md|autophysicistv4|run-10|M13a|<summary>|<user_instructions>/i.test(t)), "injected_project_context");
  const worldRecords = records.filter(r => r.type === "world_state"), worlds = worldRecords.map(r => r.payload);
  const userRecords = records.filter(r => r.type === "response_item" && r.payload?.type === "message" && r.payload.role === "user");
  const environmentRecords = userRecords.filter(r => contentText(r.payload).startsWith("<environment_context>"));
  const midnightDelta = midnightEnvironmentDelta(records, environmentRecords, worldRecords);
  const hasModelCatalog = Object.hasOwn(worlds[0]?.state ?? {}, "model_catalog");
  if (worlds.length) {
    const world = worlds[0], state = world.state ?? {};
    const allowedKeys = ["agents_md", "apps_instructions", "collaboration_mode", "context_window_guidance", "environments", "environments_instructions", "git_attribution", "host_skills", "managed_developer_instructions", "model", "model_catalog", "multi_agent_mode", "multi_agent_usage_hint", "permissions", "persistent_mode", "plugins_instructions", "realtime", "skills"];
    const catalogIdentity = !hasModelCatalog || (typeof state.model_catalog === "string" && state.model_catalog.length === 40 && /^[0-9a-f]{40}$/.test(state.model_catalog));
    add((worlds.length === 1 || midnightDelta) && world.full === true && Object.keys(world).every(k => ["full", "state"].includes(k)) && Object.keys(state).every(k => allowedKeys.includes(k)) && catalogIdentity, "unknown_world_context");
    add(JSON.stringify(state.agents_md) === "{}" && JSON.stringify(state.managed_developer_instructions) === "{}" && JSON.stringify(state.persistent_mode) === "{}" && state.apps_instructions === false && state.plugins_instructions === false && state.context_window_guidance === "", "injected_world_context");
    const environments = state.environments?.environments;
    add(exactKeys(state.environments, ["environments", "current_date", "timezone", "filesystem"]) && exactKeys(environments, ["local"]) && exactKeys(environments.local, ["cwd", "status", "shell"]) && environments.local.status === "available" && environments.local.shell === "powershell" && samePath(environments.local.cwd, manifest.packetDir) && state.model === context.model, "unexpected_world_environment");
    // Environment bytes vary by date and packet directory; their shape is separately checked.
    // The optional catalog identity stays in this digest and must match the enrolled pin.
    const stable = { ...state }; delete stable.environments;
    context.world = textIdentity(JSON.stringify(stable));
  }
  const contextComparison = await compareCodexContext(context, pin, base, baseInstructions);
  if (pin) add(contextComparison.matches, "untested_codex_context");
  const collaborationModeInstructionsOff = includeCollaborationModeInstructions === false ? {
    schemaVersion: CODEX_COLLABORATION_MODE_OFF_OBSERVATION,
    worldSectionAbsent: worlds.length > 0 && worlds.every(world => !Object.hasOwn(world.state ?? {}, "collaboration_mode")),
    developerBlockAbsent: developers.every(text => !/<\/?collaboration_mode>/.test(text)),
  } : null;
  if (collaborationModeInstructionsOff) add(collaborationModeInstructionsOff.worldSectionAbsent
    && collaborationModeInstructionsOff.developerBlockAbsent, "collaboration_mode_instructions_not_disabled");
  const users = items.filter(p => p.type === "message" && p.role === "user").map(contentText);
  const env = users.filter(t => t.startsWith("<environment_context>"));
  // The environment is recorded separately, never counted as the scientific request.
  add((env.length === 1 || midnightDelta) && environmentPattern.test(env[0]) && samePath(/<cwd>([^<]+)<\/cwd>/.exec(env[0])?.[1] ?? "", manifest.packetDir) && samePath(/<root>([^<]+)<\/root>/.exec(env[0])?.[1] ?? "", manifest.packetDir), "unexpected_environment_context");
  if (worlds.length) {
    const worldEnvironment = worlds[0].state?.environments;
    add(worldEnvironment && /^\d{4}-\d{2}-\d{2}$/.test(worldEnvironment.current_date) && /^[-A-Za-z0-9_+/]+$/.test(worldEnvironment.timezone) && env[0]?.includes(`<current_date>${worldEnvironment.current_date}</current_date>`) && env[0]?.includes(`<timezone>${worldEnvironment.timezone}</timezone>`) && /<filesystem>.*<\/filesystem>/.exec(env[0] ?? "")?.[0] === worldEnvironment.filesystem, "world_environment_content_mismatch");
  }
  add(users.length === (midnightDelta ? 3 : 2) && users.filter(t => !t.startsWith("<environment_context>")).length === 1 && users.includes(expectedPrompt), "operator_input_or_spawn_difference");
  const initialInputRecords = userRecords.filter(record => !contentText(record.payload).startsWith("<environment_context>"));
  const initialBlocks = initialInputRecords[0]?.payload?.content;
  const initialInputAt = records.indexOf(initialInputRecords[0]);
  // A later replay of the input does not establish what the answerer received
  // initially. task_started may precede input, but no author output may do so.
  const inputBeforeAuthorOutput = initialInputAt >= 0 && records.every((record, index) => {
    const payload = record.payload;
    const authorOutput = record.type === "response_item" && (payload?.type === "reasoning"
      || (payload?.type === "message" && payload.role === "assistant"));
    const completion = record.type === "event_msg" && payload?.type === "task_complete";
    return !(authorOutput || completion) || index > initialInputAt;
  });
  const wholeInitialInputObserved = readerTransport === DIRECT_INPUT_PROTOCOL && initialInputRecords.length === 1
    && Array.isArray(initialBlocks) && initialBlocks.length === 1 && exactKeys(initialBlocks[0], ["type", "text"])
    && initialBlocks[0].type === "input_text" && typeof initialBlocks[0].text === "string"
    && Buffer.from(initialBlocks[0].text, "utf8").equals(Buffer.from(expectedPrompt, "utf8"))
    && inputBeforeAuthorOutput;
  if (readerTransport === DIRECT_INPUT_PROTOCOL) add(wholeInitialInputObserved, "direct_initial_input_not_exact_single_block");
  add(!items.some(p => p.type === "agent_message" || (p.content ?? []).some(c => c.type === "encrypted_content")), "unverifiable_agent_dispatch");
  const knownRecords = new Set(["session_meta", "response_item", "event_msg", "turn_context", "token_usage_record", "world_state"]);
  add(records.every(r => knownRecords.has(r.type)), "unknown_transcript_record");
  const knownItems = new Set(["message", "reasoning", "function_call", "function_call_output", "custom_tool_call", "custom_tool_call_output"]);
  add(items.every(p => knownItems.has(p.type)), "unknown_response_item");
  if (readerTransport === DIRECT_INPUT_PROTOCOL)
    add(items.every(p => ["message", "reasoning"].includes(p.type)), "direct_author_used_tool");
  const messages = items.filter(p => p.type === "message");
  add(messages.every(p => ["user", "developer", "assistant"].includes(p.role)), "unknown_message_role");
  const starts = records.filter(r => r.type === "event_msg" && r.payload?.type === "task_started");
  const completes = records.filter(r => r.type === "event_msg" && r.payload?.type === "task_complete");
  const finals = messages.filter(p => p.role === "assistant" && p.phase === "final_answer");
  const answer = finals.length === 1 ? contentText(finals[0]) : null;
  add(starts.length === 1 && completes.length === 1 && starts[0]?.payload?.turn_id === completes[0]?.payload?.turn_id && turns[0]?.turn_id === starts[0]?.payload?.turn_id, "completion_unsettled_or_multiple_turns");
  add(answer !== null && answer.length > 0 && completes[0]?.payload?.last_agent_message === answer, "final_delivery_mismatch");
  const interruption = /interrupt|abort|error|fail|compact/i;
  add(!records.some(r => r.type === "event_msg" && interruption.test(r.payload?.type ?? "")), "interruption_error_or_compaction");
  const knownEvents = new Set(["task_started", "task_complete", "item_completed", "token_count", "mcp_tool_call_begin", "mcp_tool_call_end"]);
  add(records.every(r => r.type !== "event_msg" || knownEvents.has(r.payload?.type)), "unknown_context_event");
  if (readerTransport === DIRECT_INPUT_PROTOCOL)
    add(!records.some(record => record.type === "event_msg" && (/tool|mcp|shell|search|function_call/i.test(record.payload?.type ?? "")
      || /tool|mcp|shell|search|function_call/i.test(record.payload?.item?.type ?? ""))), "direct_author_used_tool");
  const finalAt = records.findIndex(r => r.type === "response_item" && r.payload === finals[0]);
  const completeAt = records.findIndex(r => r === completes[0]);
  add(finalAt >= 0 && completeAt > finalAt && records.every((r, i) => r.type !== "response_item" || !["function_call", "function_call_output", "custom_tool_call", "custom_tool_call_output"].includes(r.payload?.type) || i < finalAt), "tool_read_after_final_delivery");
  let stdout;
  try { stdout = stdoutBytes.toString("utf8").trim().split("\n").map(JSON.parse); } catch { stdout = []; findings.push("stdout_unreadable"); }
  add(exitCode === 0 && stdout.filter(r => r.type === "thread.started").length === 1 && stdout.find(r => r.type === "thread.started")?.thread_id === meta.id && stdout.filter(r => r.type === "turn.completed").length === 1 && !stdout.some(r => r.type === "turn.failed"), "cli_completion_not_confirmed");
  add(stdout.filter(r => r.type === "item.completed" && r.item?.type === "agent_message").at(-1)?.item?.text === answer, "stdout_final_mismatch");
  const knownStdout = new Set(["thread.started", "turn.started", "turn.completed", "item.started", "item.updated", "item.completed"]);
  const reconnect = stdoutReconnectPolicy === null ? null : inspectCodexStdoutReconnect({ stdoutBytes, stderrBytes,
    expectedThreadId: meta.id, expectedTurnId: turns[0]?.turn_id, policy: stdoutReconnectPolicy });
  if (reconnect) add(isCodexStdoutReconnectPolicy(stdoutReconnectPolicy) && reconnect.findings.length === 0, "stdout_reconnect_policy_invalid");
  const diagnosticLines = new Set(reconnect?.eligibleDiagnosticOnly ? reconnect.diagnosticLineNumbers : []);
  add(stdout.every((r, index) => knownStdout.has(r.type) || diagnosticLines.has(index + 1)), "unknown_stdout_record");
  if (readerTransport === DIRECT_INPUT_PROTOCOL) {
    const itemRecords = stdout.filter(record => ["item.started", "item.updated", "item.completed"].includes(record.type));
    add(itemRecords.every(record => ["reasoning", "agent_message", "error"].includes(record.item?.type)), "direct_stdout_tool_or_unknown_item");
  }
  add(!stdout.some((r, index) => r.type === "item.completed" && r.item?.type === "error"
    && !/^Under-development features enabled: skip_host_skill_discovery\./.test(r.item.message ?? "") && !diagnosticLines.has(index + 1)), "cli_item_error");
  const instruction = await loadCodexInstruction(readerTransport);
  // A transitioned old run retains its original packet instruction and hashes.
  const packetInstruction = readerTransport === DIRECT_INPUT_PROTOCOL && manifest.instruction?.version !== DIRECT_INSTRUCTION_VERSION
    ? await loadCodexInstruction() : instruction;
  const requestBytes = await readRegular(path.join(manifest.packetDir, "request.txt"));
  const rebuilt = packetContents({ requestBytes, instruction: packetInstruction });
  add(manifest.instruction?.version === packetInstruction.version && manifest.instruction?.sha256 === packetInstruction.sha256 && sha256(requestBytes) === manifest.request?.sha256, "packet_identity_changed");
  const expectedFiles = Object.fromEntries([...rebuilt.files].map(([name, bytes]) => [name, { bytes: bytes.length, sha256: sha256(bytes) }]));
  add(Object.keys(manifest.files ?? {}).length === Object.keys(expectedFiles).length && Object.entries(expectedFiles).every(([name, value]) => manifest.files?.[name]?.bytes === value.bytes && manifest.files?.[name]?.sha256 === value.sha256), "packet_manifest_changed");
  add(Array.isArray(manifest.parts) && manifest.parts.length === rebuilt.parts.length && rebuilt.parts.every((p, i) => manifest.parts[i]?.file === p.file && manifest.parts[i]?.bytes === p.bytes && manifest.parts[i]?.sha256 === sha256(rebuilt.files.get(p.file))), "packet_parts_changed");
  try { await packetReader(manifest); } catch { findings.push("packet_path_or_bytes_unsafe"); }
  for (const [name, bytes] of rebuilt.files) add((await readRegular(path.join(manifest.packetDir, ...name.split("/"))).catch(() => Buffer.alloc(0))).equals(bytes), `packet_file_changed:${name}`);
  const calls = items.filter(p => ["function_call", "custom_tool_call"].includes(p.type)), results = items.filter(p => ["function_call_output", "custom_tool_call_output"].includes(p.type));
  const reads = [], wholeReadEvidence = [], used = new Set();
  for (const call of calls) {
    const input = codexReadInvocation(call, readerTransport);
    add(input !== null, "author_called_other_tool");
    add(input && Object.keys(input).length === 1 && typeof input.file_name === "string" && rebuilt.files.has(input.file_name), "read_outside_registered_packet");
    const matching = results.filter(r => r.call_id === call.call_id);
    add(typeof call.call_id === "string" && !used.has(call.call_id) && matching.length === 1, "tool_result_missing_or_duplicate");
    used.add(call.call_id);
    let shown = null;
    try {
      if (readerTransport === TEXT_READ_PROTOCOL) shown = codexTransportReadOutput(matching[0], readerTransport);
      else {
        const output = codexReadOutput(matching[0]);
        const outerExact = exactKeys(output, ["content"]) || (exactKeys(output, ["content", "isError"]) && output.isError === false);
        if (outerExact && output.content?.length === 1 && exactKeys(output.content[0], ["type", "text"]) && output.content[0].type === "text") shown = JSON.parse(output.content[0].text);
      }
    } catch { /* A missing, cut or unfamiliar result is not a successful read. */ }
    const expected = rebuilt.files.get(input?.file_name);
    const whole = expected && exactKeys(shown, ["file_name", "sha256", "bytes", "text"]) && shown.file_name === input.file_name && shown.sha256 === sha256(expected) && shown.bytes === expected.length && shown.text === expected.toString("utf8");
    add(whole, "read_result_not_registered_whole_file");
    if (whole) {
      reads.push(input.file_name);
      if (contextCompactions.length) wholeReadEvidence.push({ file: input.file_name,
        callLine: parsed.recordLines[records.findIndex(record => record.type === "response_item" && record.payload === call)],
        resultLine: parsed.recordLines[records.findIndex(record => record.type === "response_item" && record.payload === matching[0])] });
    }
  }
  add(results.length === calls.length && results.every(r => used.has(r.call_id)), "unpaired_tool_result");
  const readSet = new Set(reads), allParts = readerTransport === DIRECT_INPUT_PROTOCOL ? false : rebuilt.parts.every(p => readSet.has(p.file));
  if (readerTransport === DIRECT_INPUT_PROTOCOL) add(calls.length === 0 && results.length === 0, "direct_author_used_tool");
  else {
    add(readSet.has("INSTRUCTION.txt") && (readSet.has("INDEX.txt") || readSet.has("request.txt") || (rebuilt.wrapped && readSet.has("request.wrapped.txt"))), "instruction_or_index_not_read");
    if (requireAllParts) add(allParts || readSet.has("request.txt") || (rebuilt.wrapped && readSet.has("request.wrapped.txt")), "request_not_read_whole");
  }
  // Add diagnosis without licensing any compaction or replacing existing v2 findings.
  add(contextCompactions.length === 0, "author_context_compacted");
  return { schemaVersion: CODEX_CHANNEL, auditRulesVersion: isCodexStdoutReconnectPolicy(stdoutReconnectPolicy) ? codexStdoutReconnectAuditRules(stdoutReconnectPolicy)
    : readerTransport === DIRECT_INPUT_PROTOCOL ? "codex-channel-v4" : readerTransport === TEXT_READ_PROTOCOL ? "codex-channel-v3" : CODEX_CHANNEL_AUDIT_RULES,
    ...(reconnect ? { stdoutReconnect: reconnect } : {}),
    ...(collaborationModeInstructionsOff ? { collaborationModeInstructionsOff } : {}),
    ...(hasModelCatalog ? { worldMetadataPolicy: CODEX_MODEL_CATALOG_WORLD_POLICY } : {}),
    ...(contextComparison.proof ? { contextCompatibility: contextComparison.proof } : {}),
    ...(readerTransport !== LEGACY_READ_PROTOCOL ? { readerTransport } : {}), passed: findings.length === 0, findings: [...new Set(findings)], context, contextPinned: pin !== null,
    environmentUpdates: midnightDelta ? [{ kind: "native_midnight_date", from: worlds[0].state.environments.current_date,
      to: worlds[1].state.environments.current_date, timestamp: worldRecords[1].timestamp, plaintextTimestamp: environmentRecords[1].timestamp,
      nativeWriteDeltaMs: Date.parse(worldRecords[1].timestamp) - Date.parse(environmentRecords[1].timestamp), timezone: worlds[0].state.environments.timezone }] : [],
    observedContextWindow: starts[0]?.payload?.model_context_window ?? null,
    transcript: { sha256: parsed.sha256, bytes: transcriptBytes.length, threadId: meta.id ?? null }, stdout: { sha256: sha256(stdoutBytes), exitCode },
    prompt: textIdentity(expectedPrompt), instruction: { version: instruction.version, sha256: instruction.sha256 },
    answer: answer === null ? null : { ...textIdentity(answer), channel: "codex_final_answer_plus_cli_completion", text: answer }, reads: { files: [...readSet], calls: calls.length, allParts },
    ...(readerTransport === DIRECT_INPUT_PROTOCOL ? { wholeInitialInputObserved,
      inputCoverage: { wholeInitialInputObserved, source: "native_single_initial_input_text", input: { bytes: directInput.promptBytes, sha256: directInput.promptSha256 },
        request: directInput.request, instruction: directInput.instruction, originalPacketInstruction: directInput.originalPacketInstruction,
        registeredToolCount: 0, activeContextAfterCompactionEstablished: false } } : {}),
    ...(contextCompactions.length ? { contextCompactions, readCoverage: {
      registeredWholeFileReads: wholeReadEvidence,
      requestWholeReadObserved: allParts || readSet.has("request.txt") || Boolean(rebuilt.wrapped && readSet.has("request.wrapped.txt")),
      priorWholeFileReadsProveActiveContextWhole: false, activeContextWholeRequestEstablished: false,
      contextFidelityEstablished: false, compactionTriggerCauseEstablished: false,
      limitation: "Whole-file tool deliveries are historical reading evidence; after native compaction they do not establish that the active author context still holds the whole request." } } : {}),
    channelDifferences: calls.some(c => c.type === "custom_tool_call") ? [{ kind: "codex_inert_read_bridge", detail: "The tool host requires a fixed one-call forwarding expression; arbitrary code, lookup and data transformation are refused." }] : [],
    limitations: ["Distinct execution channel, not a Claude Plan/handback audit.", "Generic Codex system and skill-catalog instructions remain visible and are hashed.", "This preflight alone does not authorize publication, carry, or a scientific pass."] };
}
