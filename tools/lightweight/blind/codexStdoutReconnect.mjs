// Pure, versioned transport diagnosis only. It neither reads evidence nor returns
// an answer/projected transcript, and never grants launch/publication authority.
import { sha256 } from "./common.mjs";

export const CODEX_STDOUT_RECONNECT_POLICY = "codex-stdout-reconnect-503-v1";
export const CODEX_STDOUT_RECONNECT_SCHEMA = "lightweight-codex-stdout-reconnect-diagnostic-v1";
export const CODEX_STDOUT_RECONNECT_AUDIT_RULES = "codex-channel-v5";
export const CODEX_STDOUT_RECOVERED_TRANSPORT_POLICY = "codex-stdout-recovered-transport-v2";
export const CODEX_STDOUT_RECOVERED_TRANSPORT_AUDIT_RULES = "codex-channel-v6";
export const CODEX_STDOUT_RECOVERED_NETWORK_POLICY = "codex-stdout-recovered-network-v3";
export const CODEX_STDOUT_RECOVERED_NETWORK_AUDIT_RULES = "codex-channel-v7";
export const CODEX_STDOUT_RECOVERED_HTTP_POLICY = "codex-stdout-recovered-http-v4";
export const CODEX_STDOUT_RECOVERED_HTTP_AUDIT_RULES = "codex-channel-v8";
export const isCodexStdoutReconnectPolicy = value => value === CODEX_STDOUT_RECONNECT_POLICY
  || value === CODEX_STDOUT_RECOVERED_TRANSPORT_POLICY || value === CODEX_STDOUT_RECOVERED_NETWORK_POLICY
  || value === CODEX_STDOUT_RECOVERED_HTTP_POLICY;
export function codexStdoutReconnectAuditRules(policy) {
  if (policy === null) return null;
  if (policy === CODEX_STDOUT_RECONNECT_POLICY) return CODEX_STDOUT_RECONNECT_AUDIT_RULES;
  if (policy === CODEX_STDOUT_RECOVERED_TRANSPORT_POLICY) return CODEX_STDOUT_RECOVERED_TRANSPORT_AUDIT_RULES;
  if (policy === CODEX_STDOUT_RECOVERED_NETWORK_POLICY) return CODEX_STDOUT_RECOVERED_NETWORK_AUDIT_RULES;
  if (policy === CODEX_STDOUT_RECOVERED_HTTP_POLICY) return CODEX_STDOUT_RECOVERED_HTTP_AUDIT_RULES;
  throw new ReconnectFinding("reconnect_policy_not_selected_or_unknown");
}
const MAX_BYTES = 32 * 1024 * 1024, MAX_ROWS = 10_000;
const SERVICE_ERROR = "unexpected status 503 Service Unavailable: An error occurred while processing your request. You can retry your request, or contact us through our help center at help.openai.com if the error persists.";
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const keys = (value, required, optional = []) => object(value) && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const count = value => Number.isSafeInteger(value) && value >= 0;
class ReconnectFinding extends Error {
  constructor(code) { super("Reconnect diagnostic rejected."); this.code = code; }
}

// JSON.parse alone silently discards duplicate keys. Scan already-valid JSON
// tokens without interpreting string contents as code; bound nesting separately.
function strictJson(line) {
  const parsed = JSON.parse(line), frames = [];
  for (const token of line.match(/"(?:\\.|[^"\\])*"|[{}\x5b\x5d:,]|[^{}\x5b\x5d:,\s]+/g) ?? []) {
    const frame = frames.at(-1);
    if (token === "{" || token === "[") {
      if (frames.length >= 64) throw new ReconnectFinding("json_depth");
      frames.push({ object: token === "{", keyExpected: token === "{", seen: new Set() });
    } else if (token === "}" || token === "]") frames.pop();
    else if (token === "," && frame?.object) frame.keyExpected = true;
    else if (token.startsWith('"') && frame?.object && frame.keyExpected) {
      const key = JSON.parse(token);
      if (frame.seen.has(key)) throw new ReconnectFinding("duplicate_json_key");
      frame.seen.add(key); frame.keyExpected = false;
    }
  }
  return parsed;
}

/** Recognize only nonterminal 503 retry diagnostics in a completed one-turn CLI
 * stream. Native identity/input/tools/context/final agreement are still checked
 * by auditCodexChannel, never established by this DTO. No old verdict is changed. */
export function inspectCodexStdoutReconnect({ stdoutBytes, stderrBytes = null, expectedThreadId = null,
  expectedTurnId = null, policy = null } = {}) {
  if (policy === CODEX_STDOUT_RECOVERED_HTTP_POLICY) {
    const http = inspectRecoveredHttp403({ stdoutBytes, stderrBytes, expectedThreadId, expectedTurnId, policy });
    if (http !== null) return http;
  }
  if (policy === CODEX_STDOUT_RECOVERED_TRANSPORT_POLICY || policy === CODEX_STDOUT_RECOVERED_NETWORK_POLICY
    || policy === CODEX_STDOUT_RECOVERED_HTTP_POLICY)
    return inspectRecoveredTransport({ stdoutBytes, stderrBytes, expectedThreadId, expectedTurnId, policy });
  const result = { schemaVersion: CODEX_STDOUT_RECONNECT_SCHEMA, policy, eligibleDiagnosticOnly: false,
    diagnosticLineNumbers: [], attempts: [], diagnosticCount: 0, maxAttempts: 5,
    stdoutSha256: Buffer.isBuffer(stdoutBytes) && stdoutBytes.length <= MAX_BYTES ? sha256(stdoutBytes) : null,
    stderrSha256: Buffer.isBuffer(stderrBytes) && stderrBytes.length <= MAX_BYTES ? sha256(stderrBytes) : null,
    stderrCorrelation: { provided: stderrBytes !== null, matched: false, attempts: [], turnId: null },
    findings: [], authorMutationAuthorized: false, passedUnattended: false };
  const need = (condition, finding) => { if (!condition) throw new ReconnectFinding(finding); };
  try {
    need(policy === CODEX_STDOUT_RECONNECT_POLICY, "reconnect_policy_not_selected_or_unknown");
    need(Buffer.isBuffer(stdoutBytes) && stdoutBytes.length > 0 && stdoutBytes.length <= MAX_BYTES, "stdout_size_or_type");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(stdoutBytes);
    const lines = text.trim().split(/\r?\n/);
    need(lines.length <= MAX_ROWS, "stdout_record_limit");
    const rows = lines.map(strictJson), diagnostics = rows.flatMap((row, index) => row?.type === "error" ? [{ row, index }] : []);
    result.diagnosticCount = diagnostics.length;
    result.diagnosticLineNumbers = diagnostics.map(({ index }) => index + 1);
    if (diagnostics.length === 0) return result; // Opt-in clean streams retain their existing audit semantics.
    need(diagnostics.length <= 4, "reconnect_count_overflow");
    need(uuid(expectedThreadId) && uuid(expectedTurnId), "reconnect_identity_required");
    const threadIndexes = rows.flatMap((row, index) => row?.type === "thread.started" ? [index] : []);
    const turnIndexes = rows.flatMap((row, index) => row?.type === "turn.started" ? [index] : []);
    const completeIndexes = rows.flatMap((row, index) => row?.type === "turn.completed" ? [index] : []);
    need(threadIndexes.length === 1 && threadIndexes[0] === 0 && turnIndexes.length === 1
      && completeIndexes.length === 1 && completeIndexes[0] === rows.length - 1, "reconnect_single_completed_turn_required");
    const turnAt = turnIndexes[0], completeAt = completeIndexes[0];
    need(turnAt > 0 && rows[0].thread_id === expectedThreadId, "reconnect_thread_or_turn_order");
    const agents = rows.flatMap((row, index) => row?.item?.type === "agent_message" ? [{ row, index }] : []);
    const completedAgents = agents.filter(({ row }) => row.type === "item.completed");
    need(agents.length > 0 && completedAgents.length === 1 && completedAgents[0].index === completeAt - 1,
      "reconnect_single_final_required");
    const firstAgentAt = agents[0].index, finalId = completedAgents[0].row.item.id;
    need(agents.every(({ row }) => row.item.id === finalId), "reconnect_duplicate_agent");
    const itemTypes = new Map(), completedItems = new Set();
    for (const [index, row] of rows.entries()) {
      need(object(row) && typeof row.type === "string", "stdout_record_shape");
      if (row.type === "thread.started") need(keys(row, ["type", "thread_id"]) && uuid(row.thread_id), "stdout_thread_shape");
      else if (row.type === "turn.started") need(keys(row, ["type"]), "stdout_turn_shape");
      else if (row.type === "turn.completed") {
        need(keys(row, ["type", "usage"]) && keys(row.usage, ["input_tokens", "output_tokens"],
          ["cached_input_tokens", "cache_write_input_tokens", "reasoning_output_tokens"])
          && Object.values(row.usage).every(count), "stdout_usage_shape");
      } else if (row.type === "error") {
        need(keys(row, ["type", "message"]) && typeof row.message === "string", "reconnect_error_shape");
      } else {
        need(["item.started", "item.updated", "item.completed"].includes(row.type) && keys(row, ["type", "item"]), "stdout_unknown_record");
        const item = row.item;
        need(object(item) && typeof item.id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(item.id)
          && ["reasoning", "agent_message", "error"].includes(item.type), "stdout_item_shape_or_capability");
        if (item.type === "error") need(row.type === "item.completed" && index < turnAt && keys(item, ["id", "type", "message"])
          && typeof item.message === "string" && /^Under-development features enabled: skip_host_skill_discovery\./.test(item.message), "stdout_item_error");
        else need(index > turnAt && index < completeAt && keys(item, ["id", "type", "text"]) && typeof item.text === "string"
          && (item.type !== "agent_message" || item.text.length > 0), "stdout_author_item_shape");
        need(!itemTypes.has(item.id) || itemTypes.get(item.id) === item.type, "stdout_item_identity_changed");
        need(!completedItems.has(item.id), "stdout_duplicate_or_postcompleted_item");
        itemTypes.set(item.id, item.type);
        if (row.type === "item.completed") completedItems.add(item.id);
      }
    }
    for (const [position, { row, index }] of diagnostics.entries()) {
      const expectedAttempt = position + 2;
      need(index > turnAt && index < firstAgentAt && (position === 0 || index === diagnostics[position - 1].index + 1), "reconnect_event_order");
      need(row.message === `Reconnecting... ${expectedAttempt}/5 (${SERVICE_ERROR})`, "reconnect_message_or_count");
      result.attempts.push(expectedAttempt);
    }
    need(Buffer.isBuffer(stderrBytes) && stderrBytes.length > 0 && stderrBytes.length <= MAX_BYTES, "reconnect_stderr_required");
    const stderr = new TextDecoder("utf-8", { fatal: true }).decode(stderrBytes).trim().split(/\r?\n/);
    const lastAttempt = result.attempts.at(-1);
    // The terminal retry warning can precede success without another CLI error:
    // the observed 2..5 stdout bundle is paired with stderr warnings 1..5.
    need(stderr.length === lastAttempt - 1 || stderr.length === lastAttempt, "reconnect_stderr_count");
    let previousTime = -Infinity;
    for (const [index, line] of stderr.entries()) {
      const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{1,9}Z) {2}WARN codex_core::responses_retry: stream disconnected - retrying sampling request \(([1-5])\/5 in (\d+(?:\.\d{1,3})?)(ms|s)\)\.\.\. turn_id=([a-f0-9-]+) retries=([1-5]) max_retries=5 sampling_error=(.*)$/.exec(line);
      need(match !== null && Number(match[2]) === index + 1 && match[2] === match[6]
        && match[5] === expectedTurnId && match[7] === SERVICE_ERROR, "reconnect_stderr_shape_or_identity");
      const at = Date.parse(match[1]), delayMs = Number(match[3]) * (match[4] === "s" ? 1000 : 1);
      need(Number.isFinite(at) && new Date(at).toISOString().slice(0, 19) === match[1].slice(0, 19)
        && at >= previousTime && Number.isSafeInteger(delayMs) && delayMs > 0 && delayMs <= 30_000, "reconnect_stderr_time_or_delay");
      previousTime = at; result.stderrCorrelation.attempts.push(index + 1);
    }
    result.stderrCorrelation.matched = true; result.stderrCorrelation.turnId = expectedTurnId;
    result.eligibleDiagnosticOnly = true;
  // Built-in JSON/UTF-8 exceptions may quote malformed payload text. Export only
  // our fixed diagnostic codes; never expose arbitrary exception messages.
  } catch (error) { result.findings.push(error instanceof ReconnectFinding ? error.code : "reconnect_unreadable"); }
  return result;
}

// Prospective, opt-in transport grammar only. A completed CLI is insufficient:
// the full native transcript/input/context/final checks in codexChannel still apply.
// v1 is intentionally unchanged, and old immutable rejected records stay rejected.
const NETWORK_WAIT = "Reconnecting... waiting for network (Connection failed: error sending request)";
const FALLBACK_PREFIX = "Falling back from WebSockets to HTTPS transport. stream disconnected before completion: ";
const WS_ENDPOINT = "wss://chatgpt.com/backend-api/codex/responses";
function socketReason(value) {
  if (typeof value !== "string") return null;
  const bare = value.replace(/^WebSocket error: /, "").replace(/^(?:IO error: |I\/O error: )/, "");
  const m = /^([\p{L}\p{M}\p{N} .,'’\u3000\u3001\u3002\uff0c\uff1a-]{1,256}) \(os error (10054|11001)\)$/u.exec(bare);
  return m ? { text: bare, code: Number(m[2]) } : null;
}

// A separately selected grammar for the CLI's recovered HTTP403 diagnostic.
// This recognises a completed turn, never permission to retry, skip a guard,
// mutate the answer, or reinterpret a saved v1/v2/v3 audit. Volatile edge ids
// are correlated by attempt rather than ignored or pinned to one old run.
function inspectRecoveredHttp403({ stdoutBytes, stderrBytes, expectedThreadId, expectedTurnId, policy }) {
  let rows;
  try {
    if (!Buffer.isBuffer(stdoutBytes) || stdoutBytes.length === 0 || stdoutBytes.length > MAX_BYTES) return null;
    const lines = new TextDecoder("utf-8", { fatal: true }).decode(stdoutBytes).trim().split(/\r?\n/);
    if (lines.length > MAX_ROWS) return null;
    rows = lines.map(strictJson);
    if (!rows.some(row => row?.type === "error" && typeof row.message === "string" && row.message.includes("403 Forbidden"))) return null;
  } catch { return null; } // Existing strict parser reports malformed streams.
  const result = { schemaVersion: CODEX_STDOUT_RECONNECT_SCHEMA, policy, eligibleDiagnosticOnly: false,
    diagnosticLineNumbers: [], attempts: [], diagnosticCount: 0, maxAttempts: 5,
    stdoutSha256: sha256(stdoutBytes),
    stderrSha256: Buffer.isBuffer(stderrBytes) && stderrBytes.length <= MAX_BYTES ? sha256(stderrBytes) : null,
    stderrCorrelation: { provided: stderrBytes !== null, matched: false, attempts: [], turnId: null },
    findings: [], authorMutationAuthorized: false, passedUnattended: false };
  const need = (ok, code) => { if (!ok) throw new ReconnectFinding(code); };
  const reason = text => {
    const match = /^unexpected status 403 Forbidden: Unknown error, url: (\S+), cf-ray: ([a-f0-9]{16}-[A-Z]{3})$/.exec(text);
    return match && match[1] === WS_ENDPOINT ? match[2] : null;
  };
  try {
    need(uuid(expectedThreadId) && uuid(expectedTurnId), "http403_identity_required");
    const indexes = type => rows.flatMap((row, i) => row?.type === type ? [i] : []);
    const threads = indexes("thread.started"), turns = indexes("turn.started"), complete = indexes("turn.completed");
    need(threads.length === 1 && threads[0] === 0 && rows[0].thread_id === expectedThreadId
      && turns.length === 1 && turns[0] > 0 && complete.length === 1 && complete[0] === rows.length - 1,
    "http403_single_completed_turn_required");
    const turnAt = turns[0], completeAt = complete[0];
    const agents = rows.flatMap((row, i) => row?.item?.type === "agent_message" ? [{ row, i }] : []);
    const finals = agents.filter(({ row }) => row.type === "item.completed");
    need(finals.length === 1 && finals[0].i === completeAt - 1
      && agents.every(({ row }) => row.item.id === finals[0].row.item.id), "http403_single_final_required");
    const firstAuthor = rows.findIndex((row, i) => i > turnAt && ["reasoning", "agent_message"].includes(row?.item?.type));
    need(firstAuthor === turnAt + 5, "http403_diagnostic_order");
    const errors = [], itemTypes = new Map(), completedItems = new Set();
    for (const [i, row] of rows.entries()) {
      need(object(row) && typeof row.type === "string", "stdout_record_shape");
      if (row.type === "thread.started") need(keys(row, ["type", "thread_id"]) && uuid(row.thread_id), "stdout_thread_shape");
      else if (row.type === "turn.started") need(keys(row, ["type"]), "stdout_turn_shape");
      else if (row.type === "turn.completed") need(keys(row, ["type", "usage"])
        && keys(row.usage, ["input_tokens", "output_tokens"], ["cached_input_tokens", "cache_write_input_tokens", "reasoning_output_tokens"])
        && Object.values(row.usage).every(count), "stdout_usage_shape");
      else if (row.type === "error") {
        need(keys(row, ["type", "message"]) && typeof row.message === "string" && i > turnAt && i < firstAuthor,
          "http403_error_shape_or_order");
        const match = /^Reconnecting\.\.\. ([2-5])\/5 \((.*)\)$/.exec(row.message);
        const ray = match ? reason(match[2]) : null;
        need(ray !== null, "http403_unknown_error");
        errors.push({ index: i, attempt: Number(match[1]), ray });
      } else {
        need(["item.started", "item.updated", "item.completed"].includes(row.type) && keys(row, ["type", "item"]), "stdout_unknown_record");
        const item = row.item;
        need(object(item) && typeof item.id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(item.id)
          && ["reasoning", "agent_message", "error"].includes(item.type), "stdout_item_shape_or_capability");
        if (item.type === "error") need(i < turnAt && row.type === "item.completed" && keys(item, ["id", "type", "message"])
          && typeof item.message === "string" && /^Under-development features enabled: skip_host_skill_discovery\./.test(item.message), "stdout_item_error");
        else need(i > firstAuthor - 1 && i < completeAt && keys(item, ["id", "type", "text"])
          && typeof item.text === "string" && (item.type !== "agent_message" || item.text.length > 0), "stdout_author_item_shape");
        need(!itemTypes.has(item.id) || itemTypes.get(item.id) === item.type, "stdout_item_identity_changed");
        need(!completedItems.has(item.id), "stdout_duplicate_or_postcompleted_item");
        itemTypes.set(item.id, item.type); if (row.type === "item.completed") completedItems.add(item.id);
      }
    }
    need(errors.length === 4 && errors.every((e, i) => e.attempt === i + 2 && e.index === turnAt + i + 1), "http403_retry_sequence");
    need(Buffer.isBuffer(stderrBytes) && stderrBytes.length > 0 && stderrBytes.length <= MAX_BYTES, "http403_stderr_required");
    const stderr = new TextDecoder("utf-8", { fatal: true }).decode(stderrBytes).trim().split(/\r?\n/);
    need(stderr.length <= 32, "http403_stderr_limit");
    let previousTime = -Infinity;
    const events = stderr.map(line => {
      const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{1,9}Z) {1,2}(WARN|ERROR) ([A-Za-z0-9_:]+): (.*)$/.exec(line);
      need(match !== null, "http403_stderr_shape");
      const at = Date.parse(match[1]);
      need(Number.isFinite(at) && new Date(at).toISOString().slice(0, 19) === match[1].slice(0, 19)
        && at >= previousTime, "http403_stderr_time"); previousTime = at;
      const [, , level, module, body] = match;
      if (level === "ERROR" && module === "codex_api::endpoint::responses_websocket"
        && body === `failed to connect to websocket: HTTP error: 403 Forbidden, url: ${WS_ENDPOINT}`) return { kind: "ws_error" };
      if (level === "WARN" && module === "codex_core::session::startup_prewarm") {
        const prefix = "startup websocket prewarm setup failed: ";
        need(body.startsWith(prefix) && reason(body.slice(prefix.length)) !== null, "http403_prewarm_shape");
        return { kind: "prewarm" };
      }
      if (level === "WARN" && module === "codex_core::responses_retry") {
        const retry = /^stream disconnected - retrying sampling request \(([1-5])\/5 in (\d+(?:\.\d{1,3})?)(ms|s)\)\.\.\. turn_id=([a-f0-9-]+) retries=([1-5]) max_retries=5 sampling_error=(.*)$/.exec(body);
        const ray = retry ? reason(retry[6]) : null;
        const delay = retry ? Number(retry[2]) * (retry[3] === "s" ? 1000 : 1) : NaN;
        need(retry && ray !== null && retry[4] === expectedTurnId && retry[1] === retry[5]
          && Number.isSafeInteger(delay) && delay > 0 && delay <= 30000, "http403_retry_identity_or_delay");
        return { kind: "retry", attempt: Number(retry[1]), ray };
      }
      throw new ReconnectFinding("http403_unknown_stderr");
    });
    if (events.length === 12) need(events.shift().kind === "ws_error" && events.shift().kind === "prewarm", "http403_prewarm_order");
    need(events.length === 10 && events.every((event, i) => event.kind === (i % 2 ? "retry" : "ws_error")), "http403_stderr_sequence");
    for (let i = 0; i < 5; i++) {
      const retry = events[i * 2 + 1];
      need(retry.attempt === i + 1 && (i === 0 || retry.ray === errors[i - 1].ray), "http403_attempt_correlation");
      result.stderrCorrelation.attempts.push(i + 1);
    }
    result.diagnosticLineNumbers = errors.map(e => e.index + 1);
    result.diagnosticCount = errors.length; result.attempts = errors.map(e => e.attempt);
    result.stderrCorrelation.matched = true; result.stderrCorrelation.turnId = expectedTurnId;
    result.eligibleDiagnosticOnly = true;
  } catch (error) { result.findings.push(error instanceof ReconnectFinding ? error.code : "http403_unreadable"); }
  return result;
}
function inspectRecoveredTransport({ stdoutBytes, stderrBytes, expectedThreadId, expectedTurnId, policy }) {
  // Preserve the already-reviewed 503 grammar without broadening it or rewriting bytes.
  const legacy = inspectCodexStdoutReconnect({ stdoutBytes, stderrBytes, expectedThreadId, expectedTurnId,
    policy: CODEX_STDOUT_RECONNECT_POLICY });
  if (legacy.eligibleDiagnosticOnly) return { ...legacy, policy };
  const recoveredNetwork = policy === CODEX_STDOUT_RECOVERED_NETWORK_POLICY || policy === CODEX_STDOUT_RECOVERED_HTTP_POLICY;
  const result = { schemaVersion: CODEX_STDOUT_RECONNECT_SCHEMA, policy,
    eligibleDiagnosticOnly: false, diagnosticLineNumbers: [], attempts: [], diagnosticCount: 0, maxAttempts: 5,
    stdoutSha256: Buffer.isBuffer(stdoutBytes) && stdoutBytes.length <= MAX_BYTES ? sha256(stdoutBytes) : null,
    stderrSha256: Buffer.isBuffer(stderrBytes) && stderrBytes.length <= MAX_BYTES ? sha256(stderrBytes) : null,
    stderrCorrelation: { provided: stderrBytes !== null, matched: false, attempts: [], turnId: null },
    findings: [], authorMutationAuthorized: false, passedUnattended: false };
  const need = (condition, code) => { if (!condition) throw new ReconnectFinding(code); };
  try {
    need(Buffer.isBuffer(stdoutBytes) && stdoutBytes.length > 0 && stdoutBytes.length <= MAX_BYTES, "stdout_size_or_type");
    const lines = new TextDecoder("utf-8", { fatal: true }).decode(stdoutBytes).trim().split(/\r?\n/);
    need(lines.length <= MAX_ROWS, "stdout_record_limit");
    const rows = lines.map(strictJson);
    const topErrors = rows.flatMap((row, index) => row?.type === "error" ? [index] : []);
    const postStartErrors = rows.some((row, index) => row?.item?.type === "error" && index > rows.findIndex(r => r.type === "turn.started"));
    if (topErrors.length === 0 && !postStartErrors) return result; // Clean streams get no exemption.
    need(uuid(expectedThreadId) && uuid(expectedTurnId), "recovered_identity_required");
    const thread = rows.flatMap((r, i) => r?.type === "thread.started" ? [i] : []);
    const turns = rows.flatMap((r, i) => r?.type === "turn.started" ? [i] : []);
    const complete = rows.flatMap((r, i) => r?.type === "turn.completed" ? [i] : []);
    need(thread.length === 1 && thread[0] === 0 && rows[0].thread_id === expectedThreadId && turns.length === 1
      && turns[0] > 0 && complete.length === 1 && complete[0] === rows.length - 1, "recovered_single_completed_turn_required");
    const turnAt = turns[0], completeAt = complete[0];
    const agents = rows.flatMap((r, i) => r?.item?.type === "agent_message" ? [{ row: r, index: i }] : []);
    const finals = agents.filter(r => r.row.type === "item.completed");
    need(agents.length > 0 && finals.length === 1 && finals[0].index === completeAt - 1
      && agents.every(r => r.row.item.id === finals[0].row.item.id), "recovered_single_final_required");
    const firstAuthor = rows.findIndex((r, i) => i > turnAt && ["reasoning", "agent_message"].includes(r?.item?.type));
    need(firstAuthor > turnAt + 1, "recovered_diagnostic_order");
    const diagnostics = rows.slice(turnAt + 1, firstAuthor);
    const ws = [], waits = [], fallbacks = [], itemTypes = new Map(), completedItems = new Set();
    for (const [i, row] of rows.entries()) {
      need(object(row) && typeof row.type === "string", "stdout_record_shape");
      if (row.type === "thread.started") need(keys(row, ["type", "thread_id"]) && uuid(row.thread_id), "stdout_thread_shape");
      else if (row.type === "turn.started") need(keys(row, ["type"]), "stdout_turn_shape");
      else if (row.type === "turn.completed") need(keys(row, ["type", "usage"])
        && keys(row.usage, ["input_tokens", "output_tokens"], ["cached_input_tokens", "cache_write_input_tokens", "reasoning_output_tokens"])
        && Object.values(row.usage).every(count), "stdout_usage_shape");
      else if (row.type === "error") {
        need(keys(row, ["type", "message"]) && typeof row.message === "string" && i > turnAt && i < firstAuthor, "recovered_error_shape_or_order");
        const m = /^Reconnecting\.\.\. ([2-5])\/5 \(stream disconnected before completion: (.*)\)$/.exec(row.message);
        if (m) { const reason = socketReason(m[2]); need(reason?.code === 11001, "recovered_socket_reason"); ws.push({ index: i, attempt: Number(m[1]), reason: reason.text }); }
        else { need(row.message === NETWORK_WAIT, "recovered_unknown_error"); waits.push(i); }
      } else {
        need(["item.started", "item.updated", "item.completed"].includes(row.type) && keys(row, ["type", "item"]), "stdout_unknown_record");
        const item = row.item;
        need(object(item) && typeof item.id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(item.id)
          && ["reasoning", "agent_message", "error"].includes(item.type), "stdout_item_shape_or_capability");
        if (item.type === "error") {
          need(row.type === "item.completed" && keys(item, ["id", "type", "message"]) && typeof item.message === "string", "stdout_item_error");
          if (i < turnAt) need(/^Under-development features enabled: skip_host_skill_discovery\./.test(item.message), "stdout_item_error");
          else { need(i < firstAuthor && item.message.startsWith(FALLBACK_PREFIX), "recovered_fallback_shape_or_order");
            const reason = socketReason(item.message.slice(FALLBACK_PREFIX.length)); need(reason?.code === 11001, "recovered_fallback_reason");
            fallbacks.push({ index: i, reason: reason.text }); }
        } else need(i > turnAt && i < completeAt && keys(item, ["id", "type", "text"]) && typeof item.text === "string"
          && (item.type !== "agent_message" || item.text.length > 0), "stdout_author_item_shape");
        need(!itemTypes.has(item.id) || itemTypes.get(item.id) === item.type, "stdout_item_identity_changed");
        need(!completedItems.has(item.id), "stdout_duplicate_or_postcompleted_item");
        itemTypes.set(item.id, item.type); if (row.type === "item.completed") completedItems.add(item.id);
      }
    }
    need(waits.length <= 4, "recovered_network_wait_overflow");
    if (ws.length) {
      need(ws.length === 4 && fallbacks.length === 1 && ws.every((r, i) => r.attempt === i + 2 && r.index === turnAt + i + 1
        && r.reason === fallbacks[0].reason) && fallbacks[0].index === turnAt + 5
        && waits.every((index, i) => index === turnAt + 6 + i), "recovered_fallback_sequence");
    } else need(fallbacks.length === 0 && waits.length >= 1 && waits.every((index, i) => index === turnAt + 1 + i), "recovered_network_wait_sequence");
    need(diagnostics.length === ws.length + fallbacks.length + waits.length && diagnostics.length <= 9, "recovered_diagnostic_count");
    result.diagnosticLineNumbers = diagnostics.map((_, i) => turnAt + i + 2);
    result.diagnosticCount = diagnostics.length; result.attempts = ws.map(r => r.attempt);
    need(Buffer.isBuffer(stderrBytes) && stderrBytes.length > 0 && stderrBytes.length <= MAX_BYTES, "recovered_stderr_required");
    const stderr = new TextDecoder("utf-8", { fatal: true }).decode(stderrBytes).trim().split(/\r?\n/);
    need(stderr.length <= 32, "recovered_stderr_limit");
    let previousTime = -Infinity;
    const events = stderr.map(line => {
      const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{1,9}Z) {1,2}(WARN|ERROR) ([A-Za-z0-9_:]+): (.*)$/.exec(line);
      need(m !== null, "recovered_stderr_shape"); const at = Date.parse(m[1]);
      need(Number.isFinite(at) && new Date(at).toISOString().slice(0, 19) === m[1].slice(0, 19) && at >= previousTime, "recovered_stderr_time"); previousTime = at;
      const [, , level, module, body] = m;
      if (level === "ERROR" && module === "codex_models_manager::manager"
        && (body === "failed to refresh available models: request timed out"
          || recoveredNetwork && body === "failed to refresh available models: Connection failed: error sending request"))
        return { kind: "catalog_timeout" };
      if (level === "WARN" && module === "codex_core::responses_retry") {
        const retry = /^stream disconnected - retrying sampling request \(([1-5])\/5 in (\d+(?:\.\d{1,3})?)(ms|s)\)\.\.\. turn_id=([a-f0-9-]+) retries=([1-5]) max_retries=5 sampling_error=stream disconnected before completion: (.*)$/.exec(body);
        if (retry) {
          const reason = socketReason(retry[6]), delay = Number(retry[2]) * (retry[3] === "s" ? 1000 : 1);
          // A pre-sampling socket idle may be the first event of the same
          // fully recovered DNS/fallback turn. It is not a generic error exemption.
          const idle = recoveredNetwork && retry[1] === "1" && retry[6] === "idle timeout waiting for websocket";
          need(retry[4] === expectedTurnId && retry[1] === retry[5] && (reason || idle)
            && Number.isSafeInteger(delay) && delay > 0 && delay <= 30000, "recovered_retry_identity_or_delay");
          return { kind: "ws_retry", attempt: Number(retry[1]),
            reason: reason ?? { text: retry[6], code: null } };
        }
        const wait = /^stream connection failed; waiting to retry turn_id=([a-f0-9-]+) error=Connection failed: error sending request retry_delay=(\d+(?:\.\d{1,9})?)(ms|s)$/.exec(body);
        if (wait) {
          const delay = Number(wait[2]) * (wait[3] === "s" ? 1000 : 1);
          need(wait[1] === expectedTurnId && Number.isFinite(delay) && delay > 0 && delay <= 30000, "recovered_wait_identity_or_delay");
          return { kind: "network_wait" };
        }
      }
      if (level === "ERROR" && module === "codex_api::endpoint::responses_websocket") {
        const error = /^failed to connect to websocket: (.*), url: (.*)$/.exec(body), reason = error ? socketReason(error[1]) : null;
        need(error && reason?.code === 11001 && error[2] === WS_ENDPOINT, "recovered_websocket_endpoint_or_reason");
        return { kind: "ws_error", reason };
      }
      if (level === "WARN" && module === "codex_core::client" && body === "falling back to HTTP") return { kind: "fallback" };
      throw new ReconnectFinding("recovered_unknown_stderr");
    });
    // A single, exact model-catalog network diagnostic may precede transport events; it
    // neither proves a window-change cause nor exempts the full context pin.
    if (events[0]?.kind === "catalog_timeout") events.shift();
    const expected = ws.length ? [...Array.from({ length: 5 }, () => ["ws_retry", "ws_error"]).flat(), "fallback",
      ...Array(waits.length).fill("network_wait")] : Array(waits.length).fill("network_wait");
    need(events.length === expected.length && events.every((e, i) => e.kind === expected[i]), "recovered_stderr_sequence");
    if (ws.length) {
      for (let i = 0; i < 5; i++) {
        const retry = events[i * 2], error = events[i * 2 + 1];
        need(retry.attempt === i + 1 && (i === 0 ? [10054, 11001].includes(retry.reason.code)
          || recoveredNetwork && retry.reason.code === null && retry.reason.text === "idle timeout waiting for websocket"
          : retry.reason.text === fallbacks[0].reason)
          && error.reason.text === fallbacks[0].reason, "recovered_stderr_socket_correlation");
        result.stderrCorrelation.attempts.push(i + 1);
      }
    }
    result.stderrCorrelation.matched = true; result.stderrCorrelation.turnId = expectedTurnId;
    result.eligibleDiagnosticOnly = true;
  } catch (error) { result.findings.push(error instanceof ReconnectFinding ? error.code : "recovered_unreadable"); }
  return result;
}
