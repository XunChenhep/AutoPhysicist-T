/** One explicitly selected human-relay response; no authoring, polling loop or workflow advancement. */
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { BACKEND_ORIGIN, RELAY_ORIGIN } from "../shared/local-runtime.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const VERSION = "v4-manual-driver-guard-v1";
const MAX_BYTES = 64 * 1024 * 1024;
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;
const TOKEN = /^[a-f0-9-]{36}$/;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const object = value => value && typeof value === "object" && !Array.isArray(value);
const samePath = (a, b) => process.platform === "win32"
  ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);

export class ManualDriverGuardError extends Error {
  constructor(code, message) { super(message); this.name = "ManualDriverGuardError"; this.code = code; }
}
function requireGuard(condition, code, message) {
  if (!condition) throw new ManualDriverGuardError(code, message);
}
function json(bytes) { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "")); }
function requireIdentity(value) {
  requireGuard(object(value) && typeof value.sessionId === "string" && /^v4-[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(value.sessionId)
    && value.sessionId.length <= 160 && typeof value.attemptId === "string" && ID.test(value.attemptId)
    && typeof value.inputFingerprint === "string" && HASH.test(value.inputFingerprint),
  "INVALID_IDENTITY", "An explicit sessionId, attemptId and full inputFingerprint are required.");
  return { sessionId: value.sessionId, attemptId: value.attemptId, inputFingerprint: value.inputFingerprint };
}

/** Inspect only declared metadata and the exact binding line, never scientific/lossless payload shape. */
export function parseRequestIdentity(record, exportedRequest, expected) {
  requireIdentity(expected);
  requireGuard(object(record) && object(exportedRequest), "INVALID_REQUEST", "Complete structured request metadata is required.");
  const messages = record.request?.messages;
  const prompt = record.preparedInput?.prompt ?? (Array.isArray(messages) && messages.length === 1 && messages[0]?.role === "user"
    && typeof messages[0].content === "string" ? messages[0].content : undefined);
  requireGuard(typeof prompt === "string", "INVALID_REQUEST", "Expected a saved manual request or one complete human-relay user message.");
  const lines = prompt.split(/\r?\n/).filter(line => line.startsWith("REQUEST_BINDING "));
  requireGuard(lines.length === 1, "INVALID_BINDING", "Exactly one REQUEST_BINDING line is required; no stage guessing is allowed.");
  let binding;
  try { binding = JSON.parse(lines[0].slice("REQUEST_BINDING ".length)); }
  catch { throw new ManualDriverGuardError("INVALID_BINDING", "REQUEST_BINDING is not complete JSON."); }
  requireGuard(object(binding), "INVALID_BINDING", "REQUEST_BINDING must be an object.");
  // Structured meta takes precedence in selection; every supplied identity must nevertheless agree.
  const metadata = [record.meta, record.metadata, record.request?.metadata,
    record.preparedInput ? record : undefined, exportedRequest.meta, exportedRequest].filter(object);
  const selectedStage = metadata.find(item => item.stageId !== undefined)?.stageId;
  requireGuard(typeof selectedStage === "string" && /^[a-z][a-z0-9_]*$/.test(selectedStage),
    "INVALID_STAGE", "An explicit structured stageId is required, including for ordinary Source Ledger requests.");
  const identity = { ...requireIdentity(expected), stageId: selectedStage };
  for (const item of [...metadata, binding]) {
    for (const key of ["sessionId", "attemptId", "stageId", "inputFingerprint"]) {
      if (item[key] !== undefined) requireGuard(item[key] === identity[key], "BINDING_CONFLICT", `Conflicting ${key}; do not select a different stage or request.`);
    }
  }
  requireGuard(binding.stageId === identity.stageId && binding.inputFingerprint === identity.inputFingerprint,
    "BINDING_CONFLICT", "The prompt must explicitly bind the exact stage and input fingerprint.");
  requireGuard(exportedRequest.sessionId === identity.sessionId && exportedRequest.attemptId === identity.attemptId
    && exportedRequest.inputFingerprint === identity.inputFingerprint && exportedRequest.stageId === identity.stageId,
  "STALE_REQUEST", "The application's current saved request differs from the explicitly selected request.");
  const promptSha256 = digest(prompt);
  requireGuard(exportedRequest.preparedInput?.prompt === prompt && exportedRequest.promptSha256 === promptSha256
    && exportedRequest.preparedInput?.promptSha256 === promptSha256,
  "PROMPT_CHANGED", "The complete prompt is not identical to the application's currently reserved prompt.");
  for (const item of metadata) if (item.promptSha256 !== undefined) {
    requireGuard(item.promptSha256 === promptSha256, "PROMPT_CHANGED", "Structured prompt fingerprint disagrees with its complete text.");
  }
  return { ...identity, promptSha256 };
}

async function checkedDirectory(directory, create = false) {
  const resolved = path.resolve(directory), root = path.parse(resolved).root;
  let current = root;
  for (const segment of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    if (create) { try { await fs.mkdir(current); } catch (error) { if (error.code !== "EEXIST") throw error; } }
    const info = await fs.lstat(current);
    requireGuard(info.isDirectory() && !info.isSymbolicLink() && samePath(await fs.realpath(current), current),
      "UNSAFE_PATH", "Driver paths must use real directories without links or junctions.");
  }
  return resolved;
}
async function readBytes(filename) {
  const resolved = path.resolve(filename);
  await checkedDirectory(path.dirname(resolved));
  const before = await fs.lstat(resolved);
  requireGuard(before.isFile() && !before.isSymbolicLink() && before.size <= MAX_BYTES,
    "UNSAFE_FILE", "Expected a bounded regular file, not a link or directory.");
  const handle = await fs.open(resolved, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    requireGuard(opened.dev === before.dev && opened.ino === before.ino && opened.size === before.size,
      "FILE_CHANGED", "The input changed while opening.");
    const bytes = await handle.readFile(), after = await handle.stat();
    requireGuard(bytes.length === before.size && after.size === before.size && after.mtimeMs === opened.mtimeMs,
      "FILE_CHANGED", "The input changed while reading.");
    return bytes;
  } finally { await handle.close(); }
}
async function exclusiveJson(filename, value) {
  const handle = await fs.open(filename, "wx", 0o600);
  try { await handle.writeFile(JSON.stringify(value, null, 2) + "\n"); await handle.sync(); }
  finally { await handle.close(); }
}
function localOrigin(value) {
  const url = new URL(value);
  requireGuard(url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
    && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/",
  "INVALID_ORIGIN", "Only an explicit local HTTP origin without credentials or paths is accepted.");
  return url.origin;
}
async function getJson(url) {
  const response = await fetch(url, { method: "GET", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(10_000) });
  requireGuard(response.ok, "LIVE_READ_FAILED", `Read-only current-state request failed with HTTP ${response.status}.`);
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    requireGuard(size <= MAX_BYTES, "LIVE_READ_FAILED", "Current-state response exceeded the bounded read envelope.");
    chunks.push(chunk);
  }
  return json(Buffer.concat(chunks));
}

/** All requests are passive GETs. No prepare, resume, auto, execution or extension endpoint is used. */
export async function readLiveSnapshot({ backendOrigin, relayOrigin, expected }) {
  const base = `${localOrigin(backendOrigin)}/api/v4/sessions/${encodeURIComponent(requireIdentity(expected).sessionId)}`;
  const [session, request, health, relay] = await Promise.all([
    getJson(base), getJson(`${base}/manual-request`), getJson(`${localOrigin(backendOrigin)}/api/health`), getJson(`${localOrigin(relayOrigin)}/__status`),
  ]);
  return { session, request, health, relay };
}
function assertLive(snapshot, ticket, record, now) {
  const { session, request, health, relay } = snapshot;
  const identity = parseRequestIdentity(record, request, ticket.expected);
  const attempt = session?.attempts?.find(item => item.id === ticket.expected.attemptId);
  requireGuard(session?.id === identity.sessionId && session.activeAttemptId === identity.attemptId
    && session.stageId === identity.stageId && !session.terminal && !session.forwardOperatorPaused
    && !session.stageStopBoundary?.paused && attempt?.status === "waiting_manual"
    && attempt.stageId === identity.stageId && attempt.inputFingerprint === identity.inputFingerprint,
  "INACTIVE_REQUEST", "The exact request is no longer active, or the user paused/cancelled it.");
  requireGuard([request.requestDeadlineAt, request.sessionDeadlineAt, record.waitPolicy?.finalDeadlineAtMs]
    .every(deadline => Number.isSafeInteger(deadline) && now < deadline),
  "EXPIRED_REQUEST", "A fixed application/relay request deadline expired; the guard cannot renew it.");
  requireGuard(health?.ok === true && health.role === "backend" && health.service === "autophysicist"
    && typeof health.projectRoot === "string" && samePath(health.projectRoot, ticket.projectRoot)
    && HASH.test(health.releaseContract?.fingerprint ?? "") && HASH.test(health.releaseContract?.sourceFingerprint ?? ""),
  "SOURCE_CHANGED", "The running backend must belong to this project and expose its exact release/source fingerprints.");
  if (ticket.backendRelease) requireGuard(health.releaseContract.fingerprint === ticket.backendRelease.fingerprint
    && health.releaseContract.sourceFingerprint === ticket.backendRelease.sourceFingerprint,
  "SOURCE_CHANGED", "The running source/release version changed after driver preparation.");
  requireGuard(relay?.mode === "human_in_the_loop" && typeof relay.runtimeRoot === "string"
    && samePath(relay.runtimeRoot, ticket.runtimeRoot) && Array.isArray(relay.pending)
    && relay.pending.filter(name => name === ticket.requestName).length === 1
    && !relay.orphaned?.includes(ticket.requestName),
  "INACTIVE_RELAY", "The explicitly selected request is not an active wait in this exact relay; retained inbox files are not live requests.");
  requireGuard(relay.model === record.relayModel, "SOURCE_CHANGED", "The relay model identity changed.");
  return identity;
}
function guardRoot(projectRoot) { return path.join(projectRoot, ".runtime", "manual-driver-guard"); }
function leasePath(ticket) { return path.join(guardRoot(ticket.projectRoot), `session-${digest(ticket.expected.sessionId)}.lease.json`); }
function ticketPath(ticket) { return path.join(guardRoot(ticket.projectRoot), `${ticket.token}.ticket.json`); }
function claimPath(ticket) { return path.join(guardRoot(ticket.projectRoot), `${ticket.token}.submission.json`); }
async function noPreviousResponse(ticket) {
  for (const directory of ["outbox", "done"]) {
    const filename = path.join(ticket.runtimeRoot, directory, `resp-${ticket.relayId}.txt`);
    try { await fs.lstat(filename); throw new ManualDriverGuardError("ALREADY_ANSWERED", "This relay identity already has a response; no overwrite or second answer is allowed."); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
}
async function fingerprints(paths) {
  return Promise.all([...new Set(paths.map(filename => path.resolve(filename)))].map(async filename => ({ path: filename, sha256: digest(await readBytes(filename)) })));
}
async function checkSources(ticket) {
  for (const expected of ticket.sources) {
    requireGuard(digest(await readBytes(expected.path)) === expected.sha256, "SOURCE_CHANGED",
      `A frozen builder/source file changed: ${expected.path}. Stop, retain the draft and prepare explicitly after review.`);
  }
}
async function readTicket(filename) {
  const ticket = json(await readBytes(filename));
  requireGuard(ticket.schemaVersion === VERSION && TOKEN.test(ticket.token ?? "") && path.isAbsolute(ticket.projectRoot ?? "")
    && samePath(filename, ticketPath(ticket)), "INVALID_TICKET", "Use the unchanged ticket in this project's fixed guard directory.");
  requireIdentity(ticket.expected);
  const lease = json(await readBytes(leasePath(ticket)));
  requireGuard(lease.token === ticket.token && lease.ticketSha256 === digest(await readBytes(filename)),
    "LEASE_CONFLICT", "This ticket no longer owns the session lease, or its contents changed.");
  return ticket;
}

/** Freeze the caller-selected builder and dependencies before generating the answer. Does not run the builder. */
export async function prepareManualDriver(options, dependencies = {}) {
  const now = dependencies.now ?? Date.now, live = dependencies.readLive ?? readLiveSnapshot;
  const projectRoot = path.resolve(options.projectRoot ?? ROOT), requestPath = path.resolve(options.requestPath);
  const expected = requireIdentity(options.expected);
  requireGuard(typeof options.builderPath === "string" && options.builderPath.trim()
    && typeof options.sourceVersion === "string" && options.sourceVersion.trim() && options.sourceVersion.length <= 160,
  "INVALID_SOURCE", "Choose an explicit builder file and a human-readable source version before authoring.");
  const requestBytes = await readBytes(requestPath), record = json(requestBytes);
  requireGuard(typeof record.id === "string" && /^\d{1,20}$/.test(record.id), "INVALID_REQUEST", "Select one explicit relay request file; scanning or newest-file selection is not supported.");
  const runtimeRoot = path.dirname(path.dirname(requestPath));
  requireGuard(path.basename(requestPath) === `req-${record.id}.json` && path.basename(path.dirname(requestPath)) === "inbox",
    "INVALID_REQUEST", "Only the exact relay inbox request can be prepared.");
  const responsePath = path.join(runtimeRoot, "outbox", `resp-${record.id}.txt`);
  requireGuard(typeof record.responseInstructions?.path === "string" && samePath(record.responseInstructions.path, responsePath),
    "INVALID_REQUEST", "The saved response path disagrees with the selected relay identity.");
  const ticket = { schemaVersion: VERSION, token: randomUUID(), createdAt: now(), projectRoot, runtimeRoot,
    sourceVersion: options.sourceVersion, requestPath, requestName: path.basename(requestPath), relayId: record.id,
    requestSha256: digest(requestBytes), expected, backendOrigin: localOrigin(options.backendOrigin ?? BACKEND_ORIGIN),
    relayOrigin: localOrigin(options.relayOrigin ?? RELAY_ORIGIN), builderPath: path.resolve(options.builderPath),
    sources: await fingerprints([options.builderPath, fileURLToPath(import.meta.url), path.join(projectRoot, "workflow-definition.json"), ...(options.sourcePaths ?? [])]) };
  const snapshot = await live(ticket);
  ticket.identity = assertLive(snapshot, ticket, record, now());
  ticket.backendRelease = { fingerprint: snapshot.health.releaseContract.fingerprint, sourceFingerprint: snapshot.health.releaseContract.sourceFingerprint };
  await noPreviousResponse(ticket);
  await checkSources(ticket);
  await checkedDirectory(guardRoot(projectRoot), true);
  const encoded = Buffer.from(JSON.stringify(ticket, null, 2) + "\n");
  // Persist the complete ticket before claiming the lease. A crash may leave an unowned ticket,
  // but never a successfully written lease with no ticket through which to inspect/release it.
  await exclusiveJson(ticketPath(ticket), ticket);
  try { await exclusiveJson(leasePath(ticket), { schemaVersion: VERSION, token: ticket.token, sessionId: expected.sessionId,
    createdAt: ticket.createdAt, ownerPid: process.pid, ticketSha256: digest(encoded) }); }
  catch (error) { if (error.code === "EEXIST") throw new ManualDriverGuardError("LEASE_CONFLICT", "Another driver owns this session lease. No automatic takeover or parallel consumer is allowed."); throw error; }
  return { ticketPath: ticketPath(ticket), token: ticket.token, ...ticket.identity, sourceVersion: ticket.sourceVersion,
    builderSha256: ticket.sources.find(item => samePath(item.path, ticket.builderPath)).sha256, researchAdvanced: false };
}

/** One atomic no-overwrite outbox publication of already authored bytes. Backend remains scientific/attempt authority. */
export async function submitManualDriver(options, dependencies = {}) {
  const now = dependencies.now ?? Date.now, live = dependencies.readLive ?? readLiveSnapshot;
  const ticket = await readTicket(path.resolve(options.ticketPath));
  await checkSources(ticket);
  const responseBytes = await readBytes(options.responsePath);
  const response = json(responseBytes);
  requireGuard(object(response), "INVALID_RESPONSE", "The complete authored v4 response must be a JSON object. The guard does not repair it.");
  for (const key of ["stageId", "sessionId", "attemptId", "inputFingerprint"]) if (response[key] !== undefined) {
    requireGuard(response[key] === ticket.identity[key], "BINDING_CONFLICT", `The authored response has a different ${key}; its scientific content was not changed.`);
  }
  let requestBytes = await readBytes(ticket.requestPath);
  requireGuard(digest(requestBytes) === ticket.requestSha256, "STALE_REQUEST", "The saved relay request changed after preparation.");
  assertLive(await live(ticket), ticket, json(requestBytes), now());
  await noPreviousResponse(ticket);
  const claim = { schemaVersion: VERSION, token: ticket.token, ...ticket.identity, sourceVersion: ticket.sourceVersion,
    purpose: "publish_authored_response", responseSha256: digest(responseBytes), responseBytes: responseBytes.length, claimedAt: now(), ownerPid: process.pid,
    notice: "Single publication claim; an interrupted or unknown result must not be automatically retried." };
  try { await exclusiveJson(claimPath(ticket), claim); }
  catch (error) { if (error.code === "EEXIST") throw new ManualDriverGuardError("CONCURRENT_SUBMIT", "This ticket already has a submission claim; no parallel or repeated publication is allowed."); throw error; }
  let pending;
  try {
    const outbox = await checkedDirectory(path.join(ticket.runtimeRoot, "outbox"));
    pending = path.join(outbox, `.guard-${ticket.token}.pending`);
    const target = path.join(outbox, `resp-${ticket.relayId}.txt`);
    const handle = await fs.open(pending, "wx", 0o600);
    try { await handle.writeFile(responseBytes); await handle.sync(); } finally { await handle.close(); }
    // Recheck after staging and immediately before publication; no builder is rerun or draft text rewritten.
    await readTicket(options.ticketPath);
    await checkSources(ticket);
    requestBytes = await readBytes(ticket.requestPath);
    requireGuard(digest(requestBytes) === ticket.requestSha256, "STALE_REQUEST", "The relay request changed before publication.");
    assertLive(await live(ticket), ticket, json(requestBytes), now());
    await checkSources(ticket);
    await noPreviousResponse(ticket);
    requireGuard(digest(await readBytes(pending)) === claim.responseSha256, "FILE_CHANGED", "The staged response bytes changed.");
    // Hard-link publication is atomic and fails if target exists, on Windows as well as POSIX.
    await fs.link(pending, target);
    const receipt = { ...claim, publishedAt: now(), responsePath: target, deliveredToRelay: true,
      scientificAcceptance: false, limitation: "Relay publication is not controller acceptance; final application rejection remains authoritative." };
    await exclusiveJson(path.join(guardRoot(ticket.projectRoot), `${ticket.token}.published.json`), receipt);
    return receipt;
  } finally {
    if (pending) await fs.unlink(pending).catch(() => undefined);
    // Release must not unlock an in-flight publisher. A missing completion marker plus a live
    // owner is conservatively treated as active, including a same-process module consumer.
    await exclusiveJson(path.join(guardRoot(ticket.projectRoot), `${ticket.token}.consumer-stopped.json`), {
      schemaVersion: VERSION, token: ticket.token, ownerPid: process.pid, stoppedAt: now(),
      notice: "This publisher has stopped; publication/acceptance may still be unknown. Never infer permission to repeat its claim.",
    }).catch(() => undefined);
  }
}

function processAlive(pid) {
  requireGuard(Number.isSafeInteger(pid) && pid > 0, "LEASE_CONFLICT", "Submission owner identity is missing; do not infer it has stopped.");
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === "ESRCH") return false; return true; }
}

/** Explicit local relinquishment; no clock-based takeover, deletion of research files or workflow continuation. */
export async function releaseManualDriver({ ticketPath: filename, reason }) {
  requireGuard(typeof reason === "string" && reason.trim() && reason.length <= 1000,
    "RELEASE_REASON_REQUIRED", "Explicit release requires the reason; confirm the old consumer has stopped before releasing.");
  const ticket = await readTicket(path.resolve(filename));
  let claim;
  // Compete on the same no-overwrite gate as submit: release cannot race a submitter
  // which was still doing passive checks when the operator asked to relinquish.
  try { await exclusiveJson(claimPath(ticket), { schemaVersion: VERSION, token: ticket.token, ownerPid: process.pid,
    purpose: "release_without_publication", claimedAt: Date.now(), publicationAttempted: false }); }
  catch (error) { if (error.code !== "EEXIST") throw error; claim = json(await readBytes(claimPath(ticket))); }
  if (claim?.purpose !== "release_without_publication" && claim) {
    let stopped;
    try { stopped = json(await readBytes(path.join(guardRoot(ticket.projectRoot), `${ticket.token}.consumer-stopped.json`))); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    requireGuard(stopped?.token === ticket.token && stopped.ownerPid === claim.ownerPid || !processAlive(claim.ownerPid),
      "CONSUMER_ACTIVE", "The submission consumer may still be active. Stop it before releasing this lease; no parallel replacement was created.");
  }
  await exclusiveJson(path.join(guardRoot(ticket.projectRoot), `${ticket.token}.released.json`), {
    schemaVersion: VERSION, token: ticket.token, sessionId: ticket.expected.sessionId, releasedAt: Date.now(), reason,
    notice: "Only the driver lease was released. Existing claims, drafts, requests and scientific records remain unchanged.",
  });
  await fs.unlink(leasePath(ticket));
  return { released: true, sessionId: ticket.expected.sessionId, researchAdvanced: false };
}

export async function runManualDriverGuard(argv, dependencies = {}) {
  const [command, ...rest] = argv;
  if (command === "--help" || command === "help") return { usage: [
    "prepare --request PATH --session ID --attempt ID --fingerprint SHA256 --builder PATH --source-version LABEL [--source PATH] [--backend-origin URL] [--relay-origin URL]",
    "submit --ticket PATH --response PATH", "release --ticket PATH --reason TEXT",
  ], notice: "No command starts, resumes, retries or advances research. Prepare does not execute the builder. Freeze every builder dependency with --source." };
  requireGuard(["prepare", "submit", "release"].includes(command), "INVALID_COMMAND", "Choose prepare, submit, release or --help; there is no consume loop.");
  const supported = new Set(command === "prepare" ? ["request", "session", "attempt", "fingerprint", "builder", "source-version", "source", "backend-origin", "relay-origin"]
    : command === "submit" ? ["ticket", "response"] : ["ticket", "reason"]);
  const values = {}, sources = [];
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i]?.startsWith("--") ? rest[i].slice(2) : "", value = rest[i + 1];
    requireGuard(supported.has(key) && typeof value === "string" && value.trim() && !value.startsWith("--")
      && (key === "source" || values[key] === undefined), "INVALID_OPTION", "Unknown, duplicate or missing option; pass explicit separate PowerShell arguments.");
    if (key === "source") sources.push(value); else values[key] = value;
  }
  const required = command === "prepare" ? ["request", "session", "attempt", "fingerprint", "builder", "source-version"]
    : command === "submit" ? ["ticket", "response"] : ["ticket", "reason"];
  requireGuard(required.every(key => values[key]), "INVALID_OPTION", `Required options: ${required.join(", ")}.`);
  if (command === "prepare") return prepareManualDriver({ requestPath: values.request,
    expected: { sessionId: values.session, attemptId: values.attempt, inputFingerprint: values.fingerprint },
    builderPath: values.builder, sourceVersion: values["source-version"], sourcePaths: sources,
    backendOrigin: values["backend-origin"], relayOrigin: values["relay-origin"] }, dependencies);
  if (command === "submit") return submitManualDriver({ ticketPath: values.ticket, responsePath: values.response }, dependencies);
  return releaseManualDriver({ ticketPath: values.ticket, reason: values.reason });
}
if (process.argv[1] && samePath(process.argv[1], fileURLToPath(import.meta.url))) {
  runManualDriverGuard(process.argv.slice(2)).then(result => process.stdout.write(JSON.stringify(result, null, 2) + "\n"))
    .catch(error => { process.stderr.write(JSON.stringify({ stopped: true, code: error.code ?? "GUARD_FAILED", error: error.message }) + "\n"); process.exitCode = 1; });
}
