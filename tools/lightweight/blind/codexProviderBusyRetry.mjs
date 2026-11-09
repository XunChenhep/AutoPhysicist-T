// Pure proof only. No disk reads, process launch, publication, task mutation or retry loop.
// A failed Native attempt stays failed; a separately reserved attempt still needs
// the normal full author audit. The caller must enforce the one-use reservation
// under its run lock and fence every supplied byte before any effect.
import path from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import { CODEX_CHANNEL, codexArguments, codexCollaborationModeInstructions } from "./codexChannel.mjs";
import { composeCodexDirectInput, directInputObservation } from "./codexDirectInput.mjs";
import { DIRECT_INPUT_PROTOCOL } from "./codexReadTransport.mjs";
import { codexWindowCompatibility, codexWindowPolicyForProfile } from "./codexWindowCompatibility.mjs";
import { codexReplayModelSelection } from "./codexModelSelection.mjs";

export const CODEX_PROVIDER_BUSY_RETRY_SCHEMA = "lightweight-codex-provider-busy-retry-proof-v1";
export const CODEX_PROVIDER_BUSY_RETRY_ACTION = "codex_provider_busy_retry_reserved";
export const CODEX_PROVIDER_BUSY_RETRY_DIRECTORY = "codex-provider-busy-retry-0001";
export const CODEX_PROVIDER_BUSY_CAPACITY_MESSAGE = "Selected model is at capacity. Please try a different model.";
const CAP_MS = 90 * 60_000, SAFETY_MS = 120_000, MAX_BYTES = 16 * 1024 * 1024;
const digest = v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const uuid = v => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const empty = v => Array.isArray(v) && v.length === 0;
const sha = v => createHash("sha256").update(v).digest("hex");
const ref = v => ({ bytes: v.length, sha256: sha(v) });
const samePath = (a, b) => typeof a === "string" && typeof b === "string"
  && (process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));
const keys = (v, names) => object(v) && equal(Object.keys(v).sort(), [...names].sort());
function need(ok, reason) {
  if (!ok) throw Object.assign(new Error("The explicit zero-response provider-capacity proof was refused; original evidence is unchanged."),
    { code: `CODEX_PROVIDER_BUSY_RETRY_${reason}` });
}
function text(raw) {
  need(Buffer.isBuffer(raw) && raw.length <= MAX_BYTES, "BYTES");
  try { return new TextDecoder("utf-8", { fatal: true }).decode(raw); } catch { need(false, "UTF8"); }
}
function json(raw) {
  try { const value = JSON.parse(text(raw)); need(object(value), "JSON"); return value; }
  catch (error) { if (error.code?.startsWith("CODEX_PROVIDER_BUSY_RETRY_")) throw error; need(false, "JSON"); }
}
function jsonl(raw) {
  const value = text(raw); need(value.length > 0 && value.endsWith("\n"), "INCOMPLETE_LOG");
  return value.slice(0, -1).split("\n").map(line => json(Buffer.from(line.replace(/\r$/, ""), "utf8")));
}
const time = v => typeof v === "string" && Number.isFinite(Date.parse(v)) ? Date.parse(v) : NaN;
const body = item => item.content.map(block => block.text).join("\n");
const identity = value => ref(Buffer.from(value, "utf8"));
const environmentPattern = /^<environment_context>\n {2}<cwd>[^<>\r\n]+<\/cwd>\n {2}<shell>powershell<\/shell>\n {2}<current_date>\d{4}-\d{2}-\d{2}<\/current_date>\n {2}<timezone>[^<>\r\n]+<\/timezone>\n {2}<filesystem><workspace_roots><root>[^<>\r\n]+<\/root><\/workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root<\/special><\/entry><\/file_system><\/permission_profile><\/filesystem>\n<\/environment_context>$/;

function zeroResponseNative(raw, stdout, profile, manifest, prompt, launch, completion) {
  const rows = jsonl(raw), known = new Set(["session_meta", "response_item", "world_state", "turn_context", "event_msg"]);
  need(rows.every(row => Object.keys(row).every(key => ["timestamp", "type", "payload", "ordinal", "metadata"].includes(key)) && known.has(row.type)
    && object(row.payload) && Number.isFinite(time(row.timestamp))), "NATIVE_RECORD");
  if (rows.some(row => Object.hasOwn(row, "ordinal"))) need(rows.every((row, index) => row.ordinal === index), "NATIVE_RECORD");
  need(rows.every((row, i) => i === 0 || time(row.timestamp) >= time(rows[i - 1].timestamp)), "NATIVE_ORDER");
  const select = type => rows.filter(row => row.type === type).map(row => row.payload);
  const metas = select("session_meta"), turns = select("turn_context"), worlds = select("world_state"), items = select("response_item"), events = select("event_msg");
  need(metas.length === 1 && turns.length === 1 && worlds.length === 1, "NATIVE_CONTEXT");
  const meta = metas[0], turn = turns[0], world = worlds[0];
  for (const row of rows.filter(v => Object.hasOwn(v, "metadata"))) {
    const metadata = row.metadata;
    need(row.type === "response_item" && row.payload.type === "message" && ["developer", "user"].includes(row.payload.role)
      && object(metadata) && Object.keys(metadata).every(key => ["client_authored", "mcp_attribution", "user_input_order", "retained_source"].includes(key))
      && metadata.client_authored === false && keys(metadata.mcp_attribution, ["status"]) && metadata.mcp_attribution.status === "none"
      && (!Object.hasOwn(metadata, "user_input_order") || row.payload.role === "user" && metadata.user_input_order === 0), "NATIVE_RECORD");
    if (Object.hasOwn(metadata, "retained_source")) {
      const retained = metadata.retained_source;
      need(row.payload.role === "user" && keys(retained, ["id", "revision", "complete"])
        && keys(retained.id, ["message_id", "turn_id", "role"]) && /^msg_[A-Za-z0-9_-]{1,100}$/.test(retained.id.message_id ?? "")
        && retained.id.turn_id === turn.turn_id && retained.id.role === "user"
        && /^retained_[a-f0-9-]{36}$/.test(retained.revision ?? "") && retained.complete === false, "NATIVE_RECORD");
      // complete:false is preserved metadata, not a claim about resident retention.
      // Whole initial input is proved independently from the exact payload bytes.
    }
  }
  const nativeKeys = {
    session_meta: ["creator_user_id", "creator_account_id", "session_id", "id", "timestamp", "cwd", "runtime_workspace_roots", "originator", "cli_version", "source", "thread_source", "model_provider", "base_instructions", "history_mode", "context_window", "parent_thread_id"],
    turn_context: ["turn_id", "root_turn_id", "disabled_plugin_ids", "cwd", "workspace_roots", "current_date", "timezone", "approval_policy", "approvals_reviewer", "sandbox_policy", "permission_profile", "model", "comp_hash", "collaboration_mode", "multi_agent_version", "realtime_active", "summary"],
    response_item: ["type", "id", "role", "content", "internal_chat_message_metadata_passthrough"] };
  need(rows.every(row => !nativeKeys[row.type] || Object.keys(row.payload).every(key => nativeKeys[row.type].includes(key)))
    // Native turn_context.summary is the reasoning-summary setting, not an
    // authored compaction body. The witnessed disabled setting is literal none.
    && (turn.summary === null || turn.summary === undefined || turn.summary === "none"), "NATIVE_RECORD");
  need(uuid(meta.id) && meta.source === "exec" && !meta.parent_thread_id && samePath(meta.cwd, manifest.packetDir)
    && stdout[0].thread_id === meta.id && !profile.qualificationThreadIds.includes(meta.id), "FRESH_CONTEXT");
  need(turn.approval_policy === "never" && turn.sandbox_policy?.type === "read-only" && samePath(turn.cwd, manifest.packetDir)
    && uuid(turn.turn_id) && rows.every(row => !row.payload.internal_chat_message_metadata_passthrough?.turn_id
      || row.payload.internal_chat_message_metadata_passthrough.turn_id === turn.turn_id), "NATIVE_TURN");
  // Even reasoning without a final answer is model-authored output and disqualifies retry.
  need(items.every(item => item.type === "message" && ["developer", "user"].includes(item.role)
    && Array.isArray(item.content) && item.content.length > 0
    && item.content.every(block => keys(block, ["type", "text"]) && block.type === "input_text" && typeof block.text === "string")), "MODEL_OUTPUT");
  const developers = items.filter(item => item.role === "developer").map(body), users = items.filter(item => item.role === "user");
  need(typeof meta.base_instructions?.text === "string" && developers.length > 0 && users.length === 2, "NATIVE_CONTEXT");
  const context = { cliVersion: meta.cli_version, model: turn.model, base: identity(meta.base_instructions.text), developers: developers.map(identity) };
  const state = world.state, allowed = ["agents_md", "apps_instructions", "collaboration_mode", "context_window_guidance", "environments", "environments_instructions", "git_attribution", "host_skills", "managed_developer_instructions", "model", "multi_agent_mode", "multi_agent_usage_hint", "permissions", "persistent_mode", "plugins_instructions", "realtime", "skills"];
  need(keys(world, ["full", "state"]) && world.full === true && object(state) && Object.keys(state).every(key => allowed.includes(key))
    && equal(state.agents_md, {}) && equal(state.managed_developer_instructions, {}) && equal(state.persistent_mode, {})
    && state.apps_instructions === false && state.plugins_instructions === false && state.context_window_guidance === "", "NATIVE_WORLD");
  const stable = { ...state }; delete stable.environments; context.world = identity(JSON.stringify(stable));
  need(equal(context, profile.contextPin) && context.model === profile.authorModel, "PROFILE_CONTEXT");
  const env = body(users[0]), initial = users[1].content;
  need(environmentPattern.test(env) && samePath(/<cwd>([^<]+)<\/cwd>/.exec(env)?.[1], manifest.packetDir)
    && samePath(/<root>([^<]+)<\/root>/.exec(env)?.[1], manifest.packetDir)
    && keys(state.environments, ["environments", "current_date", "timezone", "filesystem"])
    && keys(state.environments.environments, ["local"]) && keys(state.environments.environments.local, ["cwd", "status", "shell"])
    && samePath(state.environments.environments.local.cwd, manifest.packetDir) && state.environments.environments.local.status === "available"
    && state.environments.environments.local.shell === "powershell" && state.model === context.model
    && env.includes(`<current_date>${state.environments.current_date}</current_date>`)
    && env.includes(`<timezone>${state.environments.timezone}</timezone>`)
    && /<filesystem>.*<\/filesystem>/.exec(env)?.[0] === state.environments.filesystem
    && initial.length === 1 && initial[0].text === prompt, "FULL_INITIAL_INPUT");
  const allowedEvents = new Set(["task_started", "task_complete", "token_count", "item_completed"]);
  const eventKeys = {
    task_started: ["type", "turn_id", "root_turn_id", "started_at", "model_context_window", "collaboration_mode_kind"],
    task_complete: ["type", "turn_id", "last_agent_message", "error", "started_at", "completed_at", "duration_ms"],
    token_count: ["type", "info", "rate_limits"],
    item_completed: ["type", "thread_id", "turn_id", "item", "started_at_ms", "completed_at_ms"] };
  need(events.every(event => allowedEvents.has(event.type) && Object.keys(event).every(key => eventKeys[event.type].includes(key))
    && (!Object.hasOwn(event, "turn_id") || event.turn_id === turn.turn_id)
    && (!Object.hasOwn(event, "thread_id") || event.thread_id === meta.id)), "NATIVE_EVENT");
  const starts = events.filter(v => v.type === "task_started"), ends = events.filter(v => v.type === "task_complete");
  need(starts.length === 1 && ends.length === 1 && starts[0].turn_id === turn.turn_id && ends[0].turn_id === turn.turn_id
    && ends[0].last_agent_message === null && keys(ends[0].error, ["message", "codex_error_info"])
    && ends[0].error.message === CODEX_PROVIDER_BUSY_CAPACITY_MESSAGE && ends[0].error.codex_error_info === "server_overloaded"
    && rows.at(-1).type === "event_msg" && rows.at(-1).payload === ends[0], "NATIVE_CAPACITY_FAILURE");
  for (const event of events) {
    if (event.type === "token_count") need(event.info === null, "MODEL_USAGE");
    if (event.type === "item_completed") need(keys(event.item, ["type", "id", "content"]) && event.item.type === "UserMessage"
      && Array.isArray(event.item.content) && event.item.content.length === 1
      && keys(event.item.content[0], ["type", "text", "text_elements"]) && event.item.content[0].type === "text"
      && event.item.content[0].text === prompt && empty(event.item.content[0].text_elements), "MODEL_OUTPUT");
  }
  const initialAt = rows.findIndex(row => row.type === "response_item" && row.payload === users[1]);
  need(initialAt >= 0 && rows.findIndex(row => row.payload === ends[0]) > initialAt
    && time(rows[0].timestamp) >= time(launch.startedAt) && time(rows.at(-1).timestamp) <= time(completion.completedAt), "NATIVE_LIFETIME");
  const windowCompatibility = codexWindowCompatibility({ qualifiedWindow: profile.observedContextWindow,
    actualWindow: starts[0].model_context_window, planningInputTokens: profile.planningInputTokens,
    planningReserve: profile.planningReserve, workingContextFloor: profile.workingContextFloor, policy: codexWindowPolicyForProfile(profile) });
  need(windowCompatibility.compatible, "WINDOW");
  return { threadId: meta.id, context, windowCompatibility, records: rows.length, wholeInitialInputObserved: true,
    assistantItems: 0, reasoningItems: 0, toolItems: 0, modelUsageEstablished: false };
}

/**
 * All fields in bytes are original immutable Buffers, not summaries. qualifiedProfile
 * must be the formal loadRunCodexProfile result. This function does not replay its
 * qualifications or validate filesystem ownership; normal caller gates still do so.
 * Current meta/timer must be reread and this proof rerun immediately before launch.
 */
export function validateCodexProviderBusyRetry({ bytes, qualifiedProfile, manifestFile, originalRecordDir,
  retryRecordDir, retryClaimToken, retryCount, now = Date.now(), historicalReplay = false } = {}) {
  const names = ["launch", "completion", "stdout", "stderr", "audit", "native", "directInput", "manifest", "request", "instruction", "profile", "claim", "reservation", "meta", "timer", "failure", "identity"];
  need(keys(bytes, names) && names.every(name => Buffer.isBuffer(bytes[name]) && bytes[name].length <= MAX_BYTES), "BYTES");
  need(retryCount === 0 && uuid(retryClaimToken) && Number.isSafeInteger(now), "ONCE");
  need([manifestFile, originalRecordDir, retryRecordDir].every(file => typeof file === "string" && path.isAbsolute(file))
    && path.basename(originalRecordDir) === "codex-launch" && samePath(manifestFile, path.join(path.dirname(originalRecordDir), "packet-manifest.json"))
    && samePath(retryRecordDir, path.join(path.dirname(originalRecordDir), CODEX_PROVIDER_BUSY_RETRY_DIRECTORY)), "PATH");
  const parsed = Object.fromEntries(names.filter(name => !["stdout", "stderr", "native", "request", "instruction"].includes(name)).map(name => [name, json(bytes[name])]));
  const { launch, completion, audit, directInput, manifest, profile, claim, reservation, meta, timer, failure, identity: requestIdentity } = parsed;
  // The existing pure 17-buffer proof has no source/local base-file fence.
  // Preserve the failed attempt instead of authorizing an unproved new-mode retry.
  need(!Object.hasOwn(launch, "baseInstructions") && !Object.hasOwn(profile, "baseInstructions")
    && !Object.hasOwn(qualifiedProfile ?? {}, "baseInstructions"), "BASE_INSTRUCTIONS_UNSUPPORTED");
  const p = qualifiedProfile;
  const modelSelection = codexReplayModelSelection(launch, { expectedModel:p?.authorModel ?? p?.contextPin?.model ?? null, historicalReplay });
  const includeCollaborationModeInstructions = codexCollaborationModeInstructions(launch.includeCollaborationModeInstructions);
  let profilePolicy, qualifiedProfilePolicy;
  try { profilePolicy = codexWindowPolicyForProfile(profile); qualifiedProfilePolicy = codexWindowPolicyForProfile(p); }
  catch { need(false, "PROFILE"); }
  need(object(p) && p.profileTransition === null && p.reference?.sha256 === sha(bytes.profile) && digest(p.executableSha256)
    && Array.isArray(p.qualificationThreadIds) && p.qualificationThreadIds.length >= 3 && p.qualificationThreadIds.every(uuid)
    && new Set(p.qualificationThreadIds).size === p.qualificationThreadIds.length
    && ["lightweight-codex-profile-v1", "lightweight-codex-profile-v2"].includes(profile.schemaVersion) && p.schemaVersion === profile.schemaVersion
    && profile.readerTransport === DIRECT_INPUT_PROTOCOL && p.readerTransport === DIRECT_INPUT_PROTOCOL
    && includeCollaborationModeInstructions === codexCollaborationModeInstructions(p.includeCollaborationModeInstructions)
    && includeCollaborationModeInstructions === codexCollaborationModeInstructions(profile.includeCollaborationModeInstructions)
    && ["authorModel", "observedContextWindow", "planningInputTokens", "planningReserve"].every(key => p[key] === profile[key])
    && qualifiedProfilePolicy === profilePolicy
    && (profile.schemaVersion !== "lightweight-codex-profile-v2"
      || p.windowPolicy === profile.windowPolicy && p.workingContextFloor === profile.workingContextFloor)
    && equal(p.contextPin, profile.contextPin) && samePath(p.executable, profile.executable) && samePath(p.sessionsRoot, profile.sessionsRoot), "PROFILE");
  const prompt = composeCodexDirectInput({ requestBytes: bytes.request, instructionBytes: bytes.instruction }), input = identity(prompt);
  need(manifest.schemaVersion === "lightweight-blind-packet-v1" && path.isAbsolute(manifest.packetDir ?? "")
    && manifest.request?.bytes === bytes.request.length && manifest.request.sha256 === sha(bytes.request)
    && manifest.files?.["request.txt"]?.bytes === bytes.request.length && manifest.files["request.txt"].sha256 === sha(bytes.request)
    && equal(directInput, directInputObservation(manifest, prompt)), "INPUT");
  need(claim.schemaVersion === "lightweight-blind-claim-v1" && claim.authorChannel === CODEX_CHANNEL && /^req-\d{4,}$/.test(claim.label ?? "")
    && uuid(claim.token) && claim.token !== retryClaimToken && claim.prompt === prompt && claim.promptSha256 === input.sha256
    && samePath(claim.packetDir, manifest.packetDir) && samePath(claim.manifestFile, manifestFile)
    && claim.packetAtClaim?.intact === true && claim.packetAtClaim.files === Object.keys(manifest.files).length
    && Number.isSafeInteger(claim.epoch) && claim.epoch > 0 && Number.isFinite(time(claim.claimedAt)), "CLAIM");
  need(reservation.schemaVersion === "lightweight-codex-launch-claim-v1" && reservation.req === claim.label && reservation.claimToken === claim.token
    && reservation.epoch === claim.epoch && samePath(reservation.recordDir, originalRecordDir) && reservation.promptSha256 === input.sha256
    && reservation.profileSha256 === sha(bytes.profile) && time(reservation.reservedAt) >= time(claim.claimedAt), "RESERVATION");
  need(launch.schemaVersion === "lightweight-codex-launch-v1" && launch.claimToken === claim.token
    && samePath(launch.executable, p.executable) && launch.executableSha256 === p.executableSha256 && launch.executableReadError === null
    && equal(launch.args, codexArguments({ packetDir: manifest.packetDir, manifestFile, readerTransport: DIRECT_INPUT_PROTOCOL, modelSelection, includeCollaborationModeInstructions }))
    && samePath(launch.cwd, manifest.packetDir) && launch.manifestSha256 === sha(bytes.manifest) && samePath(launch.manifestFile, manifestFile)
    && launch.readerTransport === DIRECT_INPUT_PROTOCOL && launch.requireAllParts === true && launch.promptSha256 === input.sha256
    && launch.promptBytes === input.bytes && equal(launch.input, input) && launch.directInputSha256 === sha(bytes.directInput)
    && time(launch.startedAt) >= time(reservation.reservedAt), "LAUNCH");
  const c = completion;
  need(c.schemaVersion === "lightweight-codex-process-v1" && c.passed === false && c.exitCode === 1 && c.signal === null && c.startupError === null
    && c.timedOut === false && c.interrupted === null && c.outputLimitExceeded === false && empty(c.stopReasons)
    && c.closeConfirmed === true && c.cleanupConfirmed === true && c.logsComplete === true && empty(c.cleanupErrors)
    && empty(c.remainingOwned) && empty(c.unverifiedDescendantPids) && Number.isSafeInteger(c.pid) && c.pid > 0
    && c.rootIdentity?.pid === c.pid && Number.isSafeInteger(c.rootIdentity.parentPid) && c.rootIdentity.parentPid >= 0
    && /^[1-9]\d*$/.test(c.rootIdentity.creationTime ?? "") && c.claimToken === claim.token && c.launchSha256 === sha(bytes.launch)
    && c.timeoutMs === launch.timeoutMs && c.cleanupGraceMs === launch.cleanupGraceMs && c.maxOutputBytes === launch.maxOutputBytes
    && Number.isSafeInteger(c.timeoutMs) && c.timeoutMs > 0 && c.timeoutMs <= CAP_MS
    && Number.isSafeInteger(c.cleanupGraceMs) && c.cleanupGraceMs > 0 && c.cleanupGraceMs <= 15_000
    && Number.isSafeInteger(c.elapsedMs) && c.elapsedMs >= 0 && c.elapsedMs <= c.timeoutMs
    && Number.isSafeInteger(c.maxOutputBytes) && c.maxOutputBytes > 0 && c.maxOutputBytes <= 256 * 1024 * 1024
    && time(c.startedAt) >= time(launch.startedAt) && time(c.completedAt) >= time(c.startedAt) && time(c.completedAt) <= now, "COMPLETION");
  need(bytes.stdout.length + bytes.stderr.length <= c.maxOutputBytes
    && equal(c.capturedBytes, { stdout: bytes.stdout.length, stderr: bytes.stderr.length }) && equal(c.observedBytes, c.capturedBytes)
    && c.stdoutSha256 === sha(bytes.stdout) && c.stderrSha256 === sha(bytes.stderr)
    && equal(c.observedSha256, { stdout: sha(bytes.stdout), stderr: sha(bytes.stderr) }), "LOG_HASH");
  text(bytes.stderr);
  need(keys(audit, ["schemaVersion", "passed", "findings", "completion", "launchSha256", "nativeTranscript", "stdout", "recordDir"])
    && audit.schemaVersion === "lightweight-codex-launch-failed-v1" && audit.passed === false
    && equal(audit.findings, ["codex_launch_not_normally_completed"]) && equal(audit.completion, c)
    && audit.launchSha256 === sha(bytes.launch) && audit.nativeTranscript === null
    && equal(audit.stdout, { sha256: sha(bytes.stdout), exitCode: 1 }) && samePath(audit.recordDir, originalRecordDir)
    && failure.schemaVersion === "lightweight-codex-author-audit-v1" && failure.auditRulesVersion === "codex-formal-v4" && failure.label === claim.label
    && equal(failure.findingCodes, ["CODEX_LAUNCH_NOT_COMPLETED"]) && keys(failure.verdict, ["contaminated"])
    && failure.verdict.contaminated === false, "FAILED_RECEIPT");
  const stdout = jsonl(bytes.stdout), capacity = CODEX_PROVIDER_BUSY_CAPACITY_MESSAGE;
  const startedAt = stdout.findIndex(v => v.type === "turn.started"), errorAt = stdout.findIndex(v => v.type === "error");
  need(stdout[0]?.type === "thread.started" && uuid(stdout[0].thread_id) && stdout.filter(v => v.type === "thread.started").length === 1
    && stdout.filter(v => v.type === "turn.started").length === 1 && stdout.filter(v => v.type === "error").length === 1
    && stdout.filter(v => v.type === "turn.failed").length === 1 && stdout.at(-1).type === "turn.failed" && startedAt > 0 && errorAt > startedAt
    && stdout.every(v => v.type === "thread.started" ? keys(v, ["type", "thread_id"])
      : v.type === "turn.started" ? keys(v, ["type"])
      : v.type === "error" ? keys(v, ["type", "message"]) && v.message === capacity
      : v.type === "turn.failed" ? keys(v, ["type", "error"]) && keys(v.error, ["message"]) && v.error.message === capacity
      : v.type === "item.completed" && stdout.indexOf(v) < startedAt && keys(v, ["type", "item"]) && keys(v.item, ["id", "type", "message"])
        && v.item.type === "error" && /^Under-development features enabled: skip_host_skill_discovery\.[^\r\n]*$/.test(v.item.message)), "CAPACITY_STDOUT");
  const native = zeroResponseNative(bytes.native, stdout, p, manifest, prompt, launch, c);
  const engine = requestIdentity.engine;
  need(requestIdentity.label === claim.label && requestIdentity.modelIdentity?.truthful === true
    && /^lw-[a-f0-9-]{36}$/.test(engine?.taskId ?? "") && /^call-[a-f0-9-]{36}$/.test(engine.callId ?? "")
    && engine.callId === meta.callId && engine.stageId === meta.stageId && engine.modelId === meta.model?.id
    && requestIdentity.prompt?.bytes === bytes.request.length && requestIdentity.prompt.sha256 === sha(bytes.request)
    && meta.schemaVersion === 1 && meta.status === "sent" && meta.channel === "api" && !meta.notSent && !meta.receipt && !meta.resolution
    && !meta.plan?.resendOf && !meta.endedAt && digest(meta.releaseFingerprint) && meta.sentWith?.releaseFingerprint === meta.releaseFingerprint, "APP_CALL");
  const sent = time(meta.sentWith.at), start = time(timer.startedAt), deadline = time(timer.deadlineAt);
  need(timer.schemaVersion === 1 && timer.callId === meta.callId && timer.timeoutMs === CAP_MS && timer.endedAt === null && timer.ended === null
    && empty(timer.extensions) && sent <= start && start <= time(launch.startedAt) && deadline === start + CAP_MS, "APP_DEADLINE");
  const deadlineAtMs = Math.min(deadline, sent + CAP_MS), remainingMs = deadlineAtMs - now;
  need(remainingMs > SAFETY_MS, "DEADLINE_EXHAUSTED");
  return { schemaVersion: CODEX_PROVIDER_BUSY_RETRY_SCHEMA, eligibleRetryProof: true,
    classification: "reserved_launched_provider_capacity_zero_response", maxRetries: 1, retryAttempt: 1,
    originalLaunchPassed: false, originalFailureRetained: true, authorMutationAuthorized: false, passedUnattended: false,
    taskId: engine.taskId, callId: engine.callId, stageId: engine.stageId, label: claim.label,
    originalThreadId: native.threadId, originalClaimToken: claim.token, retryClaimToken, originalRecordDir: path.resolve(originalRecordDir),
    retryRecordDir: path.resolve(retryRecordDir), releaseFingerprint: meta.releaseFingerprint,
    profileSha256: sha(bytes.profile), executableSha256: p.executableSha256, request: ref(bytes.request), input,
    context: native.context, windowCompatibility: native.windowCompatibility, wholeInitialInputObserved: true,
    zeroResponse: { assistantItems: 0, reasoningItems: 0, toolItems: 0, modelUsageEstablished: false },
    deadlineAt: new Date(deadlineAtMs).toISOString(), deadlineAtMs, launchTimeoutMs: remainingMs - SAFETY_MS,
    remainingMs, safetyMs: SAFETY_MS, deadlineExtended: false,
    evidence: Object.fromEntries(names.map(name => [name, ref(bytes[name])])),
    accounting: { originalPhysicalLaunches: 1, retryPhysicalLaunchesReserved: 0, retryPhysicalLaunchesToReserve: 1, physicalLaunchesIfRetryStarts: 2,
      originalModelAuthoredResponses: 0, providerUsage: null, providerCost: null, failedLaunchConsumptionRetained: true },
    limitations: ["Proof is not a launch permit; locked one-use registration, byte/path fences and original admission gates remain mandatory.",
      "The new distinct Native context and full normal author audit are mandatory; the original failed attempt never passes."] };
}
