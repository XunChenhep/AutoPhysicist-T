// Technical transport only. These records are never assistant content or proof
// that an upstream request was not processed. Importing this module has no effects.
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";

export const RELAY_FAILURE_SCHEMA = "live-relay-author-failure-v1";
export const FAILURE_CLAIM_SCHEMA = "lightweight-blind-failure-publish-claim-v1";
export const RELAY_FAILURE_CODE = "BLIND_AUTHOR_TERMINAL_FAILED";
export const RELAY_UNKNOWN_SCHEMA = "live-relay-author-unknown-v1";
export const UNKNOWN_CLAIM_SCHEMA = "lightweight-blind-unknown-publish-claim-v1";
export const RELAY_UNKNOWN_CODE = "BLIND_AUTHOR_OUTCOME_UNKNOWN";
export const RELAY_FAILURE_MAX_BYTES = 16 * 1024;
export const COOPERATIVE_FAILURE_SCHEMA = "live-relay-cooperative-author-no-answer-v1";
export const COOPERATIVE_CLAIM_SCHEMA = "cooperative-author-terminal-publish-claim-v1";
export const COOPERATIVE_FAILURE_CODE = "COOPERATIVE_AUTHOR_NO_ANSWER";
export const COOPERATIVE_FAILURE_TYPE = "live_relay_cooperative_author_no_answer";
export const COOPERATIVE_CAPACITY_MESSAGE = "Selected model is at capacity. Please try a different model.";
export const COOPERATIVE_RESPONSE_CONTRACT = "packet_only_text_no_side_effects_v1";
// Optional, prospective dispatcher declaration. A worker that cannot complete
// the packet may save only the strict incomplete read ACK and return exactly the
// JSON diagnostic below as its final text. The dispatcher must forward the real
// host completed result verbatim; neither ACK files nor host status alone prove
// termination. The normal answer/two-path completion contract stays unchanged.
export const COOPERATIVE_DIAGNOSTIC_CONTRACT = "terminal_incomplete_packet_no_answer_v1";
export const COOPERATIVE_FAILURE_MESSAGE = "The bound cooperative author is terminal and has no deliverable answer. This does not prove zero model processing, tools, tokens or cost.";
export const relayFailureName = id => `resp-${id}.failure.json`;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const idOf = value => typeof value === "string" && /^\d+$/.test(value);
const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const uuidOf = value => typeof value === "string" && new RegExp(`^${uuid}$`).test(value);
const exactKeys = (value, keys) => value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).sort().join("|") === [...keys].sort().join("|");

function regularBytes(file, limit = RELAY_FAILURE_MAX_BYTES) {
  const info = fs.lstatSync(file, { bigint: true });
  const real = () => {
    const value = path.resolve(fs.realpathSync(file)), expected = path.resolve(file);
    return process.platform === "win32" ? value.toLowerCase() === expected.toLowerCase() : value === expected;
  };
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1n || info.size > BigInt(limit)
    || !real()) throw new Error("Unsafe technical failure record");
  const handle = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fs.fstatSync(handle, { bigint: true }), bytes = fs.readFileSync(handle);
    const afterOpen = fs.fstatSync(handle, { bigint: true }), after = fs.lstatSync(file, { bigint: true });
    if (BigInt(bytes.length) !== info.size || ![opened, afterOpen, after].every(value => value.isFile() && !value.isSymbolicLink()
      && ["dev", "ino", "nlink", "size", "mtimeNs", "ctimeNs"].every(key => value[key] === info[key])) || !real())
      throw new Error("Changed technical failure record");
    return bytes;
  } finally { fs.closeSync(handle); }
}

export function validFailureBinding(value) {
  return exactKeys(value, ["requestId", "requestSha256", "model", "identityKey", "taskId", "callId", "stageId", "epoch", "label", "dispatchToken", "launchSha256", "completionSha256"])
    && idOf(value.requestId) && digest(value.requestSha256) && typeof value.model === "string" && value.model.length > 0 && value.model.length <= 200
    && typeof value.taskId === "string" && new RegExp(`^lw-${uuid}$`).test(value.taskId)
    && typeof value.callId === "string" && new RegExp(`^call-${uuid}$`).test(value.callId)
    && /^[a-z0-9_]+$/.test(value.stageId) && /^req-\d{4,}$/.test(value.label)
    && Number.isSafeInteger(value.epoch) && value.epoch > 0 && uuidOf(value.dispatchToken) && digest(value.launchSha256) && digest(value.completionSha256)
    && typeof value.identityKey === "string" && value.identityKey === `${value.taskId}:${value.callId}:${value.identityKey.split(":").at(-1)}`
    && digest(value.identityKey.split(":").at(-1));
}

export function validFailureClaim(value) {
  return exactKeys(value, ["schemaVersion", "kind", "token", "pid", "claimedAt", "binding"])
    && value.schemaVersion === FAILURE_CLAIM_SCHEMA && value.kind === "technical_failure"
    && uuidOf(value.token)
    && Number.isSafeInteger(value.pid) && value.pid > 0 && typeof value.claimedAt === "string"
    && Number.isFinite(Date.parse(value.claimedAt)) && validFailureBinding(value.binding);
}

export function validUnknownBinding(value) {
  const { rejectionSha256, ...original } = value ?? {};
  return digest(rejectionSha256) && validFailureBinding(original);
}

export function validUnknownClaim(value) {
  return exactKeys(value, ["schemaVersion", "kind", "token", "pid", "claimedAt", "binding"])
    && value.schemaVersion === UNKNOWN_CLAIM_SCHEMA && value.kind === "technical_unknown" && uuidOf(value.token)
    && Number.isSafeInteger(value.pid) && value.pid > 0 && typeof value.claimedAt === "string"
    && Number.isFinite(Date.parse(value.claimedAt)) && validUnknownBinding(value.binding);
}

/** No path, exception text, stdout or scientific content reaches the HTTP error. */
export function relayFailureError(conflict = false, kind = "terminal_failed", evidence) {
  if (!conflict && kind === "cooperative_no_answer" && validCooperativeEvidence(evidence))
    return { error: { type: COOPERATIVE_FAILURE_TYPE, code: COOPERATIVE_FAILURE_CODE, message: COOPERATIVE_FAILURE_MESSAGE, evidence } };
  if (!conflict && kind === "outcome_unknown") return { error: { type: "live_relay_author_outcome_unknown", code: RELAY_UNKNOWN_CODE,
    message: "The bound local author attempt was rejected by its audit; no answer was accepted. The request outcome is unknown; no automatic resend is authorized. This notification does not certify process completion or cleanup." } };
  return { error: { type: conflict ? "live_relay_terminal_conflict" : "live_relay_author_failed",
    code: conflict ? "LIVE_RELAY_TERMINAL_CONFLICT" : RELAY_FAILURE_CODE,
    message: conflict ? "Conflicting local terminal artifacts were retained. The request outcome is unknown; no automatic resend is authorized."
      : "The bound local author terminated unsuccessfully. The request outcome is unknown; no automatic resend is authorized." } };
}

/**
 * A separate bounded sidecar is accepted only for this active relay artifact and
 * its actual exclusive terminal-publication claim. Invalid/stale files stay as
 * evidence and do not settle a request. Conflicting terminal files settle neither.
 */
export function readRelayFailure({ outbox, done, id, model, requestSha256 }) {
  if (!idOf(id) || !digest(requestSha256)) return null;
  const responseName = `resp-${id}.txt`;
  const file = path.join(outbox, relayFailureName(id));
  try {
    const bytes = regularBytes(file), value = JSON.parse(bytes.toString("utf8"));
    if (value?.schemaVersion === COOPERATIVE_FAILURE_SCHEMA)
      return readCooperativeFailure({ file, bytes, value, outbox, done, id, model, requestSha256 });
    const unknown = value?.schemaVersion === RELAY_UNKNOWN_SCHEMA && value?.code === RELAY_UNKNOWN_CODE;
    const validBinding = unknown ? validUnknownBinding : validFailureBinding;
    const validClaim = unknown ? validUnknownClaim : validFailureClaim;
    if (!exactKeys(value, ["schemaVersion", "code", "claimFile", "claimSha256", "claimToken", "binding"])
      || !unknown && (value.schemaVersion !== RELAY_FAILURE_SCHEMA || value.code !== RELAY_FAILURE_CODE) || !digest(value.claimSha256)
      || !validBinding(value.binding) || value.binding.requestId !== id || value.binding.requestSha256 !== requestSha256
      || value.binding.model !== model || typeof value.claimFile !== "string" || !path.isAbsolute(value.claimFile)
      || path.basename(value.claimFile) !== "publish.claim.json" || path.basename(path.dirname(value.claimFile)) !== value.binding.label
      || path.basename(path.dirname(path.dirname(value.claimFile))) !== "state") return null;
    const claimBytes = regularBytes(value.claimFile), claim = JSON.parse(claimBytes.toString("utf8"));
    if (hash(claimBytes) !== value.claimSha256 || !validClaim(claim) || claim.token !== value.claimToken
      || JSON.stringify(claim.binding) !== JSON.stringify(value.binding)) return null;
    return { file, sha256: hash(bytes), code: value.code,
      conflict: fs.existsSync(path.join(outbox, responseName)) || fs.existsSync(path.join(done, responseName)), ...(unknown ? { outcomeUnknown: true } : {}) };
  } catch { return null; }
}

// The event is a faithfully forwarded host-tool terminal observation, not a
// filesystem-silence detector or a Native/process audit. The caller must obtain
// that observation from its actual dispatcher. No host listener is installed by
// this module. Pure-text/cooperative isolation is a declared contract, not an OS sandbox.
const samePath = (a, b) => typeof a === "string" && typeof b === "string" &&
  (process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));
const validWorker = v => typeof v === "string" && v.length > 0 && v.length <= 200
  && Array.from(v).every(char => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127);
const validTask = v => typeof v === "string" && new RegExp(`^lw-${uuid}$`).test(v);
const validCall = v => typeof v === "string" && new RegExp(`^call-${uuid}$`).test(v);
const COOPERATIVE_MESSAGE_KEYS = ["schemaVersion", "code", "taskId", "callId", "stageId", "modelId", "requestSha256", "failureSha256", "claimSha256", "workerId"];
export function validCooperativeEvidence(v) {
  return exactKeys(v, COOPERATIVE_MESSAGE_KEYS) && v.schemaVersion === "cooperative-author-no-answer-v1"
    && ["SELECTED_MODEL_AT_CAPACITY", "TERMINAL_PACKET_INCOMPLETE"].includes(v.code)
    && validTask(v.taskId) && validCall(v.callId) && /^[a-z][a-z0-9_]*$/.test(v.stageId) && typeof v.modelId === "string" && v.modelId.length <= 200
    && v.modelId.length > 0 && [v.requestSha256, v.failureSha256, v.claimSha256].every(digest) && validWorker(v.workerId);
}
function cooperativeNeed(ok, detail) {
  if (!ok) throw Object.assign(new Error(`Cooperative terminal publication refused: ${detail}`), { code: "COOPERATIVE_TERMINAL_REFUSED" });
}
function directory(dir) {
  cooperativeNeed(path.isAbsolute(dir), "an absolute owned directory is required");
  const stat = fs.lstatSync(dir);
  cooperativeNeed(stat.isDirectory() && !stat.isSymbolicLink() && samePath(fs.realpathSync(dir), dir), "directory identity changed or is linked");
  return path.resolve(dir);
}
const parseBytes = bytes => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
function missing(file) {
  try { fs.lstatSync(file); return false; } catch (error) { if (error.code === "ENOENT") return true; throw error; }
}
function validCooperativeBinding(v) {
  return exactKeys(v, ["requestId", "relayRequestSha256", "model", "taskId", "callId", "stageId", "requestSha256", "workerId", "packetSha256", "dispatchSha256", "failureSha256"])
    && idOf(v.requestId) && digest(v.relayRequestSha256) && typeof v.model === "string" && v.model.length > 0 && v.model.length <= 200
    && validTask(v.taskId) && validCall(v.callId) && /^[a-z][a-z0-9_]*$/.test(v.stageId) && validWorker(v.workerId)
    && [v.requestSha256, v.packetSha256, v.dispatchSha256, v.failureSha256].every(digest);
}
function validCooperativeClaim(v) {
  return exactKeys(v, ["schemaVersion", "kind", "token", "pid", "claimedAt", "label", "binding"])
    && v.schemaVersion === COOPERATIVE_CLAIM_SCHEMA && ["answer", "technical_no_answer"].includes(v.kind) && uuidOf(v.token)
    && Number.isSafeInteger(v.pid) && v.pid > 0 && typeof v.claimedAt === "string" && Number.isFinite(Date.parse(v.claimedAt))
    && /^p\d{4,}$/.test(v.label) && validCooperativeBinding(v.binding);
}
function cooperativePaths({ receiverRoot, label, tasksRoot, relayRuntime, modelId, now = Date.now() }) {
  cooperativeNeed(/^p\d{4,}$/.test(label) && typeof modelId === "string" && modelId.length > 0 && modelId.length <= 200 && /(?:^|[-_])live$/i.test(modelId)
    && Number.isSafeInteger(now), "invalid cooperative selector");
  const receiver = directory(receiverRoot), tasks = directory(tasksRoot), relay = directory(relayRuntime);
  const packetDir = directory(path.join(receiver, "packets", label)), receiverDir = directory(path.join(receiver, "receiver"));
  const packetFile = path.join(packetDir, "packet.json"), dispatchFile = path.join(receiverDir, `${label}.dispatch.json`);
  const packetBytes = regularBytes(packetFile, 1024 * 1024), packet = parseBytes(packetBytes), dispatchBytes = regularBytes(dispatchFile), dispatch = parseBytes(dispatchBytes);
  cooperativeNeed(packet.label === label && packet.model === modelId && validTask(packet.taskId) && validCall(packet.callId)
    && /^[a-z][a-z0-9_]*$/.test(packet.stageId) && digest(packet.requestSha256) && Number.isSafeInteger(packet.requestBytes) && packet.requestBytes > 0
    && packet.requestBytes <= 64 * 1024 * 1024 && idOf(packet.relayId) && packet.relayFile === `req-${packet.relayId}.json`
    && samePath(packet.packet, packetDir) && samePath(packet.taskRoot, path.join(tasks, packet.taskId))
    && samePath(packet.relayRuntime, relay) && samePath(packet.answerFile, path.join(packetDir, "answer.raw.txt"))
    && samePath(packet.ackFile, path.join(packetDir, "read-ack.json")), "packet identity is not canonical");
  cooperativeNeed(dispatch.label === label && dispatch.taskId === packet.taskId && dispatch.callId === packet.callId
    && dispatch.requestSha256 === packet.requestSha256 && validWorker(dispatch.agentId) && dispatch.forkTurns === "none"
    && dispatch.responseContract === COOPERATIVE_RESPONSE_CONTRACT && dispatch.sharedTerminalGate === "publish.claim.json",
  "the dispatcher did not predeclare the pure-text shared-publication contract");
  const task = directory(path.join(tasks, packet.taskId)), call = directory(path.join(task, "calls", packet.callId));
  const request = regularBytes(path.join(packetDir, "request.md"), 64 * 1024 * 1024);
  cooperativeNeed(request.length === packet.requestBytes && hash(request) === packet.requestSha256
    && regularBytes(path.join(call, "request.md"), 64 * 1024 * 1024).equals(request), "original request bytes changed");
  cooperativeNeed(Array.isArray(packet.parts) && packet.parts.length > 0 && packet.parts.length <= 10_000, "packet parts are missing or unbounded");
  const joined = createHash("sha256"); let joinedBytes = 0;
  for (const [i, part] of packet.parts.entries()) {
    cooperativeNeed(part?.file === `part-${String(i + 1).padStart(3, "0")}.txt` && Number.isSafeInteger(part.bytes) && part.bytes > 0
      && part.bytes <= 12_000 && digest(part.sha256), "packet part identity changed");
    const bytes = regularBytes(path.join(packetDir, part.file), 12_000);
    cooperativeNeed(bytes.length === part.bytes && hash(bytes) === part.sha256, "packet part bytes changed");
    joined.update(bytes); joinedBytes += bytes.length;
  }
  cooperativeNeed(joinedBytes === request.length && joined.digest("hex") === packet.requestSha256, "packet parts do not form the original request");
  directory(path.join(relay, "inbox")); directory(path.join(relay, "outbox")); directory(path.join(relay, "done"));
  const inboxFile = path.join(relay, "inbox", packet.relayFile), live = !missing(inboxFile);
  const retained = live ? [inboxFile] : [path.join(relay, "done", `req-${packet.relayId}-author_failed.json`), path.join(relay, "done", packet.relayFile)].filter(f => !missing(f));
  cooperativeNeed(retained.length === 1, "original relay artifact is absent or ambiguous");
  const relayBytes = regularBytes(retained[0], 64 * 1024 * 1024), wire = parseBytes(relayBytes);
  cooperativeNeed(hash(relayBytes) === packet.relaySha256 && String(wire.id) === packet.relayId && wire.relayModel === modelId && wire.requestedModel === modelId
    && wire.request?.model === modelId && Array.isArray(wire.request.messages) && wire.request.messages.length === 1
    && wire.request.messages[0]?.role === "user" && typeof wire.request.messages[0]?.content === "string"
    && Buffer.from(wire.request.messages[0].content, "utf8").equals(request), "original relay request changed");
  return { receiver, packetDir, packet, dispatch, dispatchBytes, task, call, relay, now, label, modelId,
    claimFile: path.join(packetDir, "publish.claim.json"), eventFile: path.join(receiverDir, `${label}.failure-event.json`),
    retainedEvent: path.join(packetDir, "failure.event.json"), publishedFile: path.join(receiverDir, `${label}.published.json`),
    sidecar: path.join(relay, "outbox", relayFailureName(packet.relayId)), relayBytes, live, packetSha256: hash(packetBytes) };
}
function activeCooperative(p, { answerPublication = false } = {}) {
  const meta = parseBytes(regularBytes(path.join(p.call, "meta.json"), 1024 * 1024));
  const state = parseBytes(regularBytes(path.join(p.task, "run", "state.json"), 1024 * 1024));
  const control = parseBytes(regularBytes(path.join(p.task, "control.json"), 1024 * 1024));
  const timer = parseBytes(regularBytes(path.join(p.task, "service", "timers", `${p.packet.callId}.json`), 1024 * 1024));
  const identity = parseBytes(regularBytes(path.join(p.task, "task.json"), 1024 * 1024));
  let sourceId = meta.callId;
  const auxiliary = answerPublication && meta.technicalRescue !== undefined;
  if (auxiliary) {
    const reservation = meta.technicalRescue;
    cooperativeNeed(exactKeys(reservation, ["attempt", "blockedCallId"]) && Number.isInteger(reservation.attempt)
      && reservation.attempt >= 1 && reservation.attempt <= 3 && validCall(reservation.blockedCallId)
      && reservation.blockedCallId !== meta.callId && !meta.transportRecovery && p.packet.role === "technical_rescue"
      && JSON.stringify(p.packet.technicalRescue) === JSON.stringify(reservation), "auxiliary reservation identity is invalid");
    sourceId = reservation.blockedCallId;
    const sourceDir = directory(path.join(p.task, "calls", sourceId));
    const source = parseBytes(regularBytes(path.join(sourceDir, "meta.json"), 1024 * 1024));
    const journal = parseBytes(regularBytes(path.join(p.task, "run", "technical-rescue", meta.stageId, `${String(reservation.attempt).padStart(2, "0")}.json`), 1024 * 1024));
    cooperativeNeed(source.callId === sourceId && source.stageId === meta.stageId && source.status === "received" && !!source.receipt
      && !source.technicalRescue && [1, 2].includes(journal.schemaVersion) && journal.taskId === p.packet.taskId
      && journal.stageId === meta.stageId && journal.attempt === reservation.attempt && journal.callId === meta.callId
      && journal.blockedCallId === sourceId && journal.kind === undefined && digest(journal.answerSha256) && digest(journal.sourceBinding)
      && journal.outcome === "started" && journal.endedAt === undefined && Array.isArray(journal.history) && journal.history.length === 1
      && exactKeys(journal.history[0], ["outcome", "at", "detail"]) && journal.history[0].outcome === "started"
      && journal.history[0].at === journal.startedAt && Number.isFinite(Date.parse(journal.startedAt))
      && journal.history[0].detail === journal.detail && typeof journal.detail === "string",
    "auxiliary answer is not bound to the active derived-record rescue reservation");
  }
  cooperativeNeed(p.live && identity.flowId === "autophysicist-lightweight" && identity.taskId === p.packet.taskId
    && meta.callId === p.packet.callId && meta.stageId === p.packet.stageId && meta.status === "sent" && meta.channel === "api"
    && meta.model?.id === p.modelId && (auxiliary || !meta.technicalRescue) && !meta.notSent && !meta.confirmedFailure && !meta.receipt && !meta.resolution && !meta.endedAt && !meta.partialAnswerPath
    && state.openCall?.callId === sourceId && state.position?.stageId === meta.stageId && state.machine?.kind === "executing"
    && (state.machine.activity === "model_call" || (auxiliary && state.machine.activity === "tools"))
    // Pause lets this already dispatched call settle. The engine checks control
    // again before reserving any retry; publishing a terminal event is not a resend.
    && (control.request === "none" || control.request === "pause")
    && timer.callId === meta.callId && timer.ended === null && timer.endedAt === null && Date.parse(timer.deadlineAt) > p.now,
  "the original application call is not actively awaiting this answer");
}
function noCooperativePublication(p, { answer = false, ownSidecar = false, diagnostic = false } = {}) {
  const files = [p.publishedFile, path.join(p.call, "answer.txt"), path.join(p.call, "partial-answer.txt"),
    ...["outbox", "done"].flatMap(folder => [path.join(p.relay, folder, `resp-${p.packet.relayId}.txt`), path.join(p.relay, folder, `resp-${p.packet.relayId}.finish.json`)]),
    ...(ownSidecar ? [] : [p.sidecar, path.join(p.relay, "done", relayFailureName(p.packet.relayId))]),
    ...(answer ? [] : [p.packet.answerFile, ...(diagnostic ? [] : [p.packet.ackFile])])];
  cooperativeNeed(files.every(missing), "answer, partial answer or publication evidence already exists");
}
function claimFor(p, kind, failureSha256) {
  return { schemaVersion: COOPERATIVE_CLAIM_SCHEMA, kind, token: randomUUID(), pid: process.pid, claimedAt: new Date(p.now).toISOString(), label: p.label,
    binding: { requestId: p.packet.relayId, relayRequestSha256: hash(p.relayBytes), model: p.modelId, taskId: p.packet.taskId,
      callId: p.packet.callId, stageId: p.packet.stageId, requestSha256: p.packet.requestSha256, workerId: p.dispatch.agentId,
      packetSha256: p.packetSha256, dispatchSha256: hash(p.dispatchBytes), failureSha256 } };
}
const jsonBytes = v => Buffer.from(JSON.stringify(v, null, 2) + "\n", "utf8");
const capacityEvent = (v, worker) => exactKeys(v, ["agents"]) && Array.isArray(v.agents) && v.agents.length === 1
  && exactKeys(v.agents[0], ["agent_name", "agent_status"]) && v.agents[0].agent_name === worker
  && exactKeys(v.agents[0].agent_status, ["errored"]) && v.agents[0].agent_status.errored === COOPERATIVE_CAPACITY_MESSAGE;

/** The immutable host statement is distinct from the mutable ACK. Once observed,
 * it vetoes a later answer even if the ACK is missing or replaced. It does not by
 * itself authorize a failure notification or a retry. */
function terminalDiagnosticEnvelope(event, worker, packet, dispatch) {
  if (dispatch.terminalDiagnosticContract !== COOPERATIVE_DIAGNOSTIC_CONTRACT
    || !exactKeys(event, ["agents"]) || !Array.isArray(event.agents) || event.agents.length !== 1
    || !exactKeys(event.agents[0], ["agent_name", "agent_status"]) || event.agents[0].agent_name !== worker
    || !exactKeys(event.agents[0].agent_status, ["completed"]) || typeof event.agents[0].agent_status.completed !== "string") return null;
  let value;
  try { value = JSON.parse(event.agents[0].agent_status.completed); } catch { return null; }
  if (!exactKeys(value, ["schemaVersion", "outcome", "taskId", "callId", "stageId", "requestSha256", "acknowledgementSha256"])
    || value.schemaVersion !== "cooperative-author-terminal-diagnostic-v1" || value.outcome !== "no_deliverable_answer"
    || value.taskId !== packet.taskId || value.callId !== packet.callId || value.stageId !== packet.stageId
    || value.requestSha256 !== packet.requestSha256 || !digest(value.acknowledgementSha256)) return null;
  return value;
}

/** Classify only full, predeclared terminal facts with the original ACK. Never
 * interpret prose, paths, an ACK alone, or silence as retry proof. No recursive reads. */
function terminalNoAnswer(event, worker, packet, dispatch) {
  if (capacityEvent(event, worker)) return "SELECTED_MODEL_AT_CAPACITY";
  const value = terminalDiagnosticEnvelope(event, worker, packet, dispatch);
  if (!value) return null;
  const bytes = regularBytes(packet.ackFile, 1024 * 1024), ack = parseBytes(bytes);
  if (hash(bytes) !== value.acknowledgementSha256
    || !exactKeys(ack, ["requestSha256", "requestBytes", "partsRead", "joinedBytesVerified", "joinedHashVerified"])
    || ack.requestSha256 !== packet.requestSha256 || ack.requestBytes !== packet.requestBytes
    || !Array.isArray(ack.partsRead) || !Array.isArray(packet.parts) || ack.partsRead.length >= packet.parts.length
    || JSON.stringify(ack.partsRead) !== JSON.stringify(packet.parts.slice(0, ack.partsRead.length).map(part => part.file))
    || ack.joinedBytesVerified !== false || ack.joinedHashVerified !== false) return null;
  return "TERMINAL_PACKET_INCOMPLETE";
}

function noTerminalAnswerDisplacement(p) {
  let terminalEvent = false;
  if (!missing(p.eventFile)) {
    try {
      const event = parseBytes(regularBytes(p.eventFile));
      terminalEvent = Boolean(capacityEvent(event, p.dispatch.agentId)
        || terminalDiagnosticEnvelope(event, p.dispatch.agentId, p.packet, p.dispatch));
    } catch { /* An invalid unclaimed event is retained, not authority over a real answer. */ }
  }
  cooperativeNeed(!terminalEvent && missing(p.retainedEvent), "a terminal failure event cannot be displaced by an answer");
}

/** Claim only; the existing answer publisher must stage and atomically link its
 * original bytes after this returns, then save its normal receipt. Never copy a
 * response before claiming. A retained incomplete claim fails closed. */
export function claimCooperativeAuthorAnswer(options) {
  const p = cooperativePaths(options);
  noTerminalAnswerDisplacement(p);
  const answer = regularBytes(p.packet.answerFile, 8 * 1024 * 1024), ack = parseBytes(regularBytes(p.packet.ackFile, 1024 * 1024));
  cooperativeNeed(answer.length > 0 && ack.requestSha256 === p.packet.requestSha256 && ack.requestBytes === p.packet.requestBytes
    && Array.isArray(ack.partsRead) && Array.isArray(p.packet.parts) && ack.joinedBytesVerified === true && ack.joinedHashVerified === true
    && JSON.stringify([...ack.partsRead].sort()) === JSON.stringify(p.packet.parts.map(x => x.file).sort()), "answer acknowledgement is not bound to the complete request");
  new TextDecoder("utf8", { fatal: true }).decode(answer);
  const claim = claimFor(p, "answer", hash(answer));
  if (!missing(p.claimFile)) {
    const oldBytes = regularBytes(p.claimFile), old = parseBytes(oldBytes);
    cooperativeNeed(validCooperativeClaim(old) && old.kind === "answer" && old.label === p.label
      && JSON.stringify(old.binding) === JSON.stringify(claim.binding), "terminal claim is different or incomplete");
    return { claimFile: p.claimFile, claimSha256: hash(oldBytes), claimToken: old.token,
      responsePath: path.join(p.relay, "outbox", `resp-${p.packet.relayId}.txt`), answerBytes: answer.length, answerSha256: hash(answer),
      alreadyClaimed: true, publicationAuthorized: false };
  }
  activeCooperative(p, { answerPublication: true }); noCooperativePublication(p, { answer: true });
  fs.writeFileSync(p.claimFile, jsonBytes(claim), { flag: "wx" });
  activeCooperative(p, { answerPublication: true }); noCooperativePublication(p, { answer: true });
  noTerminalAnswerDisplacement(p);
  return { claimFile: p.claimFile, claimSha256: hash(regularBytes(p.claimFile)), claimToken: claim.token,
    responsePath: path.join(p.relay, "outbox", `resp-${p.packet.relayId}.txt`), answerBytes: answer.length, answerSha256: hash(answer),
    alreadyClaimed: false, publicationAuthorized: true };
}

/** Publishes only a technical terminal event, never an answer or a retry. Both
 * publishers share publish.claim.json. Missing event/answer files alone prove
 * nothing. Original and copied host events remain byte-for-byte available. */
export function publishCooperativeAuthorFailure(options) {
  const p = cooperativePaths(options), eventBytes = regularBytes(p.eventFile), event = parseBytes(eventBytes);
  const code = terminalNoAnswer(event, p.dispatch.agentId, p.packet, p.dispatch);
  cooperativeNeed(code, "only an exact supported terminal no-answer observation is accepted");
  const diagnostic = code === "TERMINAL_PACKET_INCOMPLETE";
  const claim = claimFor(p, "technical_no_answer", hash(eventBytes));
  if (!missing(p.claimFile)) {
    const found = readRelayFailure({ outbox: path.join(p.relay, "outbox"), done: path.join(p.relay, "done"), id: p.packet.relayId,
      model: p.modelId, requestSha256: hash(p.relayBytes) }) ?? readRelayFailure({ outbox: path.join(p.relay, "done"), done: path.join(p.relay, "outbox"),
      id: p.packet.relayId, model: p.modelId, requestSha256: hash(p.relayBytes) });
    cooperativeNeed(found?.cooperativeNoAnswer && !found.conflict && found.cooperativeNoAnswer.failureSha256 === hash(eventBytes), "terminal publication already claimed or incomplete");
    return { notified: true, alreadyNotified: true, evidence: found.cooperativeNoAnswer };
  }
  activeCooperative(p); noCooperativePublication(p, { diagnostic });
  fs.writeFileSync(p.retainedEvent, eventBytes, { flag: "wx" });
  cooperativeNeed(regularBytes(p.retainedEvent).equals(eventBytes) && regularBytes(p.eventFile).equals(eventBytes), "terminal event changed");
  fs.writeFileSync(p.claimFile, jsonBytes(claim), { flag: "wx" });
  activeCooperative(p); noCooperativePublication(p, { diagnostic });
  cooperativeNeed(regularBytes(p.eventFile).equals(eventBytes)
    && terminalNoAnswer(event, p.dispatch.agentId, p.packet, p.dispatch) === code, "terminal diagnostic or acknowledgement changed");
  const claimSha256 = hash(regularBytes(p.claimFile));
  const evidence = { schemaVersion: "cooperative-author-no-answer-v1", code, taskId: p.packet.taskId,
    callId: p.packet.callId, stageId: p.packet.stageId, modelId: p.modelId, requestSha256: p.packet.requestSha256,
    failureSha256: hash(eventBytes), claimSha256, workerId: p.dispatch.agentId };
  const notification = { schemaVersion: COOPERATIVE_FAILURE_SCHEMA, code: COOPERATIVE_FAILURE_CODE, claimFile: p.claimFile,
    claimSha256, claimToken: claim.token, binding: claim.binding, evidence };
  fs.writeFileSync(p.sidecar, jsonBytes(notification), { flag: "wx" });
  return { notified: true, alreadyNotified: false, evidence };
}
function readCooperativeFailure({ file, bytes, value, outbox, done, id, model, requestSha256 }) {
  if (!exactKeys(value, ["schemaVersion", "code", "claimFile", "claimSha256", "claimToken", "binding", "evidence"])
    || value.code !== COOPERATIVE_FAILURE_CODE || !digest(value.claimSha256) || !validCooperativeBinding(value.binding)
    || !validCooperativeEvidence(value.evidence) || value.binding.requestId !== id || value.binding.relayRequestSha256 !== requestSha256
    || value.binding.model !== model || !path.isAbsolute(value.claimFile) || path.basename(value.claimFile) !== "publish.claim.json") return null;
  const claimBytes = regularBytes(value.claimFile), claim = parseBytes(claimBytes), e = value.evidence, b = value.binding;
  if (!validCooperativeClaim(claim) || claim.kind !== "technical_no_answer" || hash(claimBytes) !== value.claimSha256 || claim.token !== value.claimToken
    || JSON.stringify(claim.binding) !== JSON.stringify(b) || path.basename(path.dirname(value.claimFile)) !== claim.label
    || path.basename(path.dirname(path.dirname(value.claimFile))) !== "packets" || e.claimSha256 !== value.claimSha256
    || e.taskId !== b.taskId || e.callId !== b.callId || e.stageId !== b.stageId || e.modelId !== b.model || e.requestSha256 !== b.requestSha256
    || e.workerId !== b.workerId || e.failureSha256 !== b.failureSha256) return null;
  const packetDir = path.dirname(value.claimFile), receiver = path.dirname(path.dirname(packetDir));
  const packetBytes = regularBytes(path.join(packetDir, "packet.json"), 1024 * 1024), packet = parseBytes(packetBytes);
  if (hash(packetBytes) !== b.packetSha256 || packet.label !== claim.label || packet.taskId !== b.taskId || packet.callId !== b.callId
    || packet.stageId !== b.stageId || packet.model !== b.model || packet.requestSha256 !== b.requestSha256
    || !samePath(packet.packet, packetDir) || !samePath(packet.answerFile, path.join(packetDir, "answer.raw.txt"))
    || !samePath(packet.ackFile, path.join(packetDir, "read-ack.json")) || !path.isAbsolute(packet.taskRoot)
    || path.basename(packet.taskRoot) !== b.taskId) return null;
  const task = directory(packet.taskRoot), call = directory(path.join(task, "calls", b.callId));
  const meta = parseBytes(regularBytes(path.join(call, "meta.json"), 1024 * 1024));
  if (meta.callId !== b.callId || meta.stageId !== b.stageId || meta.model?.id !== b.model
    || hash(regularBytes(path.join(call, "request.md"), 64 * 1024 * 1024)) !== b.requestSha256
    || hash(regularBytes(path.join(packetDir, "request.md"), 64 * 1024 * 1024)) !== b.requestSha256) return null;
  const eventBytes = regularBytes(path.join(packetDir, "failure.event.json"));
  const originalEvent = regularBytes(path.join(receiver, "receiver", `${claim.label}.failure-event.json`));
  const dispatchBytes = regularBytes(path.join(receiver, "receiver", `${claim.label}.dispatch.json`)), dispatch = parseBytes(dispatchBytes);
  const terminalCode = terminalNoAnswer(parseBytes(eventBytes), b.workerId, packet, dispatch);
  if (hash(eventBytes) !== b.failureSha256 || !eventBytes.equals(originalEvent) || !terminalCode || terminalCode !== e.code
    || hash(dispatchBytes) !== b.dispatchSha256 || dispatch.agentId !== b.workerId || dispatch.taskId !== b.taskId || dispatch.callId !== b.callId
    || dispatch.responseContract !== COOPERATIVE_RESPONSE_CONTRACT || dispatch.sharedTerminalGate !== "publish.claim.json") return null;
  return { file, sha256: hash(bytes), code: value.code, cooperativeNoAnswer: e,
    conflict: Boolean(meta.receipt || meta.partialAnswerPath || meta.status === "received") ||
      [path.join(packetDir, "answer.raw.txt"), ...(terminalCode === "TERMINAL_PACKET_INCOMPLETE" ? [] : [path.join(packetDir, "read-ack.json")]), path.join(receiver, "receiver", `${claim.label}.published.json`),
        path.join(call, "answer.txt"), path.join(call, "partial-answer.txt"),
        ...[outbox, done].flatMap(folder => [path.join(folder, `resp-${id}.txt`), path.join(folder, `resp-${id}.finish.json`)])].some(f => !missing(f)) };
}
