// A user interruption of an unclaimed queue item is a continuation checkpoint,
// never an authored answer, a successful unattended run, or a scientific verdict.
// Replays original hashed records; a note or edited summary alone is insufficient.
import { promises as fs } from "node:fs";
import path from "node:path";
import { readRegular, samePath, sha256, within } from "./common.mjs";
import { CODEX_CHANNEL } from "./codexChannel.mjs";
import { codexFinalConditions, replayRunCodexProfileTransition } from "./codexAuthor.mjs";
import { chainAccounts, isOperatorEvent, operatorEventSummary, taskEventLines } from "./operatorEvents.mjs";

export const QUEUED_CANCELLATION_SCHEMA = "lightweight-codex-queued-user-cancellation-v1";
export const QUEUED_CANCELLATION_META_COPY = "queued-cancellation.meta.json";
const digest = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const callIdPattern = /^call-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const time = value => typeof value === "string" ? Date.parse(value) : NaN;
const json = bytes => JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const plainNames = async dir => {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  if (entries.some(entry => !entry.isFile())) throw new Error("non-file evidence in checkpoint directory");
  return entries.map(entry => entry.name).sort();
};
const packetNames = async (dir, prefix = "") => {
  const names = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory() && relative === "parts") names.push(...await packetNames(path.join(dir, entry.name), relative));
    else if (entry.isFile()) names.push(relative);
    else throw new Error("non-regular or unexpected directory in original packet");
  }
  return names.sort();
};

/** Replays one accepted control, including the original intent, response digest and actual event line. */
export async function controlProof(run, record, engine, action, lines) {
  const control = record?.control;
  if (record?.kind !== "operator_input" || record.inputKind !== action || control?.action !== action || control.task !== engine.taskId
    || control.method !== "POST" || control.path !== `/api/v4/lightweight/tasks/${engine.taskId}/${action}`
    || control.accepted !== true || !Number.isInteger(control.status) || control.status < 200 || control.status >= 300
    || control.interrupted === true || control.error || !digest(control.answer?.sha256) || !(control.answer?.bytes > 0)
    || control.answer?.error || control.answer?.rejection || control.operatorEventMissing
    || control.req && control.req !== engine.label || action === "exit" && (control.body?.exitId !== "retry_after_check" || control.req !== engine.label)) return null;
  if (action === "pause" || action === "stop") {
    if (control.answer?.openCall?.callId !== engine.callId || control.answer.openCall.stageId !== engine.stageId) return null;
    if (action === "stop" && control.answer.auto !== false) return null;
  }
  // retry_after_check records the old resolution, then creates a fresh same-stage call.
  // A response naming a different call is not trusted until its exact successor meta is replayed below.
  if (action === "exit" && control.answer.openCall && (!callIdPattern.test(control.answer.openCall.callId)
    || control.answer.openCall.callId === engine.callId || control.answer.openCall.stageId !== engine.stageId)) return null;
  const intent = control.intent;
  if (typeof intent !== "string" || !/^control-intents\/intent-[A-Za-z0-9.-]+\.json$/.test(intent) || !digest(record.evidence?.[intent])) return null;
  const intentBytes = await readRegular(path.join(run.dir, ...intent.split("/")));
  if (sha256(intentBytes) !== record.evidence[intent]) return null;
  const original = json(intentBytes), call = original.call;
  if (original.schemaVersion !== "lightweight-blind-control-intent-v1" || original.kind !== action || original.note !== record.note
    || call?.action !== action || call.task !== engine.taskId || call.method !== control.method || call.path !== control.path
    || call.req !== control.req || !same(call.body, control.body) || call.requestedAt !== control.requestedAt
    || call.engineEventLinesBefore !== control.engineEventLinesBefore) return null;
  const requested = time(control.requestedAt), responded = time(control.respondedAt), intended = time(original.intendedAt);
  if (![requested, responded, intended, time(record.at)].every(Number.isFinite) || intended < requested || responded < intended || time(record.at) < responded) return null;
  const accounts = chainAccounts(run.chain), events = control.operatorEvents;
  if (!Array.isArray(events) || events.length !== 1 || !Number.isSafeInteger(call.engineEventLinesBefore) || call.engineEventLinesBefore < 0) return null;
  const summary = events[0], entry = lines.find(item => `${engine.taskId}#${item.line}` === summary?.ref);
  if (!entry || !isOperatorEvent(entry.value) || (action === "exit" ? entry.value.kind !== "exit" || entry.value.exitId !== "retry_after_check"
    : entry.value.kind !== "user_control" || entry.value.control !== action)
    || entry.value.stageId !== engine.stageId || entry.line <= call.engineEventLinesBefore || entry.lineSha256 !== summary.lineSha256
    || !Number.isFinite(time(entry.value.at)) || time(entry.value.at) < requested || time(entry.value.at) > time(record.at)) return null;
  const by = accounts.get(summary.ref) ?? [];
  if (by.length !== 1 || by[0].seq !== record.seq || by[0].lineSha256 !== entry.lineSha256) return null;
  return { seq: record.seq, chainSha256: record.sha256, action, intent, intentSha256: sha256(intentBytes), requestedAt: control.requestedAt,
    respondedAt: control.respondedAt, status: control.status, accepted: true, response: { bytes: control.answer.bytes, sha256: control.answer.sha256 },
    event: operatorEventSummary(engine.taskId, entry),
    ...(action === "exit" && control.answer.openCall ? { successorOpenCall: {
      callId: control.answer.openCall.callId, stageId: control.answer.openCall.stageId } } : {}) };
}

/** Metadata only: never reads the successor request, answer, inputs or scientific artifacts. */
export async function retrySuccessorEvidence(run, engine, baseline, current, exit) {
  if (!exit.successorOpenCall) return null; // Some accepted asynchronous response summaries omit openCall.
  const named = exit.successorOpenCall;
  const metaFile = path.join(run.config.tasksRoot, engine.taskId, "calls", named.callId, "meta.json");
  const raw = await readRegular(metaFile), meta = json(raw), prepared = time(meta.preparedAt);
  if (named.callId === engine.callId || meta.callId !== named.callId || meta.stageId !== engine.stageId
    || meta.taskId !== undefined && meta.taskId !== engine.taskId || meta.model?.id !== baseline.model.id
    || ["channel", "releaseFingerprint", "modelRole", "requestShape"].some(name => meta[name] !== baseline[name])
    || meta.plan?.purpose !== baseline.plan?.purpose || !Number.isFinite(prepared) || prepared < time(current.resolution.at)
    || prepared < time(exit.event.at) || prepared > Date.now() || meta.history?.[0]?.status !== "prepared"
    || time(meta.history[0].at) !== prepared) throw new Error("retry_after_check successor metadata is not the exact fresh same-task/stage/model/channel/release call");
  // Preparation may occur AFTER the 202 response: the original API queues stage execution.
  return { taskId: engine.taskId, callId: named.callId, stageId: meta.stageId, preparedAt: meta.preparedAt,
    metaSha256: sha256(raw), responseBound: true, originalRequestAnswered: false, separatelyAccounted: true };
}

/** A fully replayed profile change is not an author attempt. Nothing else is exempted. */
export async function unclaimedProfileRecovery(run, label, records, intake, close) {
  const recoveries = records.filter(record => record.kind !== "transition");
  if (!recoveries.length) return true;
  if (recoveries.length !== 1) return false;
  const recovery = recoveries[0], key = "state/author-transition-000001.json";
  if (recovery.kind !== "recovery" || recovery.action !== "codex_profile_transition" || recovery.req !== label
    || !Number.isSafeInteger(recovery.seq) || recovery.seq <= intake.seq || close && recovery.seq >= close.seq
    || !/^[0-9]{6,}\.json$/.test(recovery.file ?? "") || !digest(recovery.sha256)
    || recovery.transition?.file !== key || !digest(recovery.transition.sha256)
    || recovery.evidence?.[key] !== recovery.transition.sha256) return false;
  // Bind the exact actual chain row, not an in-memory/caller assertion naming a legitimate hash.
  const raw = await readRegular(path.join(run.dir, "chain", recovery.file));
  if (sha256(raw) !== recovery.sha256 || !same({ ...json(raw), file: recovery.file, sha256: sha256(raw) }, recovery)) return false;
  const replay = await replayRunCodexProfileTransition(run);
  return replay?.qualified === true && replay.stageQualified === true && replay.record?.boundary?.label === label
    && replay.record.historyPrefix?.count + 1 === recovery.seq && replay.reference?.sha256 === recovery.transition.sha256
    && samePath(replay.reference.file, path.join(run.dir, key));
}

/**
 * Read-only proof for a queued item or a close already carrying this protocol's proof.
 * Every rejection fails closed. Current engine meta may acquire only retry_after_check
 * with its own accepted chained exit; the original bytes stay in the close snapshot.
 */
export async function queuedCancellationEvidence(run, label) {
  const problems = [];
  const refuse = message => { problems.push(message); return { eligible: false, label, problems }; };
  try {
    if (run.config.authorChannel !== CODEX_CHANNEL) return refuse("not the explicit Codex channel");
    const request = run.requests.get(label);
    if (!request || !["queued", "closed"].includes(request.state) || request.claims !== 0 || request.abandoned?.length) return refuse("request has a claim, author attempt or incompatible state");
    const records = run.chain.filter(record => record.req === label), transitions = records.filter(record => record.kind === "transition");
    if (transitions.some(record => record.from !== null && record.from !== "queued"
      || !["queued", "closed"].includes(record.to))) return refuse("request chain contains a dispatch, reservation, author or publication");
    const intake = transitions.find(record => record.from === null && record.to === "queued");
    if (!intake || !digest(intake.sha256)) return refuse("original chained intake missing");
    if (!await unclaimedProfileRecovery(run, label, records, intake, transitions.find(record => record.to === "closed")))
      return refuse("request chain contains an unsupported or unqualified recovery/author attempt");
    const folder = path.join(run.dir, "state", label), stateFiles = await plainNames(folder);
    if (stateFiles.some(name => !["identity.json", "packet-manifest.json", "request.txt", "closed.json", QUEUED_CANCELLATION_META_COPY].includes(name)))
      return refuse("request has an author, claim, reservation, partial, answer, publication or unknown state artifact");
    const identityBytes = await readRegular(path.join(folder, "identity.json")), identity = json(identityBytes);
    const manifestBytes = await readRegular(path.join(folder, "packet-manifest.json")), manifest = json(manifestBytes);
    const expectedPacket = path.join(run.config.packetsRoot ?? path.join(run.dir, "packets"), label);
    if (sha256(manifestBytes) !== intake.evidence?.[`state/${label}/packet-manifest.json`] || !manifest.files || !samePath(manifest.packetDir, expectedPacket))
      return refuse("original packet manifest binding changed");
    const packetFiles = await packetNames(expectedPacket), recordedPacketFiles = Object.keys(manifest.files).sort();
    if (!same(packetFiles, recordedPacketFiles)) return refuse("packet files changed after intake");
    for (const name of recordedPacketFiles) {
      const file = path.join(expectedPacket, ...name.split("/"));
      if (!within(expectedPacket, file) || name.includes("\\") || name.split("/").some(part => !part || part === "." || part === "..")
        || sha256(await readRegular(file)) !== manifest.files[name]?.sha256)
        return refuse("original packet evidence changed after intake");
    }
    const engine = { ...identity.engine, label }, copied = await readRegular(path.join(folder, "request.txt"));
    if (!/^lw-[0-9a-f-]{36}$/.test(engine.taskId ?? "") || !/^call-[0-9a-f-]{36}$/.test(engine.callId ?? "") || !run.config.tasksRoot
      || identity.label !== label || !digest(identity.prompt?.sha256) || sha256(identityBytes) !== intake.evidence?.[`state/${label}/identity.json`]
      || sha256(copied) !== identity.prompt.sha256 || sha256(copied) !== intake.evidence?.[`state/${label}/request.txt`]
      || identity.modelIdentity?.truthful !== true || engine.modelId !== run.config.relayModel) return refuse("original engine/request binding is not intact");
    const directory = path.join(run.config.tasksRoot, engine.taskId, "calls", engine.callId), files = await plainNames(directory);
    if (!files.includes("meta.json") || !files.includes("request.md") || files.some(name => !["meta.json", "request.md", "inputs.json"].includes(name)))
      return refuse("engine call has answer/partial/unknown files or lacks original request/meta");
    const requestBytes = await readRegular(path.join(directory, "request.md")), currentBytes = await readRegular(path.join(directory, "meta.json")), current = json(currentBytes);
    if (sha256(requestBytes) !== identity.prompt.sha256) return refuse("engine request hash differs from intake");
    let stored = null, baselineBytes = currentBytes;
    if (stateFiles.includes("closed.json")) {
      stored = json(await readRegular(path.join(folder, "closed.json")));
      if (stored.queuedCancellation?.schemaVersion !== QUEUED_CANCELLATION_SCHEMA || stored.label !== label || stored.from !== "queued"
        || stored.authorCopies?.length !== 0 || !stateFiles.includes(QUEUED_CANCELLATION_META_COPY)) return refuse("close has no immutable queued cancellation proof");
      baselineBytes = await readRegular(path.join(folder, QUEUED_CANCELLATION_META_COPY));
      if (sha256(baselineBytes) !== stored.queuedCancellation.engineCall?.metaSha256) return refuse("original engine meta snapshot changed");
      const close = transitions.find(record => record.to === "closed");
      if (request.state === "closed" && (!close || close.evidence?.[`state/${label}/${QUEUED_CANCELLATION_META_COPY}`] !== sha256(baselineBytes)))
        return refuse("close does not chain original engine meta snapshot");
    } else if (request.state === "closed") return refuse("close lacks its original cancellation snapshot");
    else if (stateFiles.includes(QUEUED_CANCELLATION_META_COPY)) {
      // Exclusive snapshot written just before closed.json; complete a killed close
      // only while the engine still has exactly those original bytes.
      const left = await readRegular(path.join(folder, QUEUED_CANCELLATION_META_COPY));
      if (!left.equals(currentBytes)) return refuse("interrupted close's original engine snapshot no longer matches");
    }
    const baseline = json(baselineBytes);
    if (baseline.callId && baseline.callId !== engine.callId || baseline.stageId !== engine.stageId || baseline.status !== "sent_after_stop"
      || baseline.model?.id !== run.config.relayModel || baseline.receipt || baseline.resolution || current.receipt
      || !["sent_after_stop", "unknown", "no_response_confirmed"].includes(current.status)) return refuse("engine stop is not an unanswered unresolved user cancellation");
    const history = baseline.history;
    if (!Array.isArray(history) || history.length !== 3 || !same(history.map(item => item.status), ["prepared", "sent", "sent_after_stop"])
      || !history.every(item => Number.isFinite(time(item.at))) || time(history[0].at) > time(history[1].at) || time(history[1].at) > time(history[2].at)
      || time(baseline.preparedAt) !== time(history[0].at)) return refuse("engine history does not show original prepared/sent/user-stop sequence");
    const engineWithStage = { ...engine, stageId: baseline.stageId }, lines = await taskEventLines(run.config.tasksRoot, engine.taskId);
    const stops = [];
    for (const record of run.chain.filter(record => record.seq > intake.seq)) {
      const proof = await controlProof(run, record, engineWithStage, "stop", lines);
      if (proof && time(history[2].at) >= time(proof.requestedAt) && time(history[2].at) <= time(proof.respondedAt)) stops.push(proof);
    }
    if (stops.length !== 1) return refuse("original accepted Stop intent/response/event does not uniquely bind this cancellation");
    const stop = stops[0], pauses = [];
    const close = transitions.find(record => record.to === "closed");
    if (close && close.seq <= stop.seq) return refuse("original Stop does not precede the close");
    for (const record of run.chain.filter(record => record.seq > intake.seq && record.seq < stop.seq)) {
      const proof = await controlProof(run, record, engineWithStage, "pause", lines);
      if (record.control?.action === "pause" && record.control?.task === engine.taskId && !proof)
        return refuse("original Pause intent/response/event cannot be replayed");
      if (proof) pauses.push(proof);
    }
    const relayId = String(identity.relay?.id ?? "");
    if (!/^\d+$/.test(relayId)) return refuse("relay request identity missing");
    for (const name of ["done", "outbox"]) {
      const present = await fs.readdir(path.join(run.config.relayRuntime, name)).catch(error => { if (error.code === "ENOENT") return []; throw error; });
      if (present.some(file => file === `resp-${relayId}.txt` || file === `resp-${relayId}.finish.json`)) return refuse("relay has final/partial publication evidence");
    }
    const proof = { schemaVersion: QUEUED_CANCELLATION_SCHEMA, classification: "user_cancelled_queued", label, from: "queued",
      noClaimReservationAuthorAnswerPublication: true, intake: { seq: intake.seq, chainSha256: intake.sha256 }, requestSha256: identity.prompt.sha256,
      engineCall: { taskId: engine.taskId, callId: engine.callId, stageId: baseline.stageId, status: baseline.status,
        requestSha256: sha256(requestBytes), metaSha256: sha256(baselineBytes), files, resolution: null, providerOutcomeUnknown: true },
      operator: { pauses, stop } };
    if (stored && !same(stored.queuedCancellation, proof)) return refuse("stored cancellation proof differs from original evidence replay");
    const resumed = [];
    for (const record of run.chain.filter(record => record.seq > stop.seq)) {
      const continuation = await controlProof(run, record, engineWithStage, "resume", lines);
      if (continuation) resumed.push(continuation);
    }
    // Resolution is a separate fact, never proof that the cancelled request answered.
    let resolution = null;
    if (!currentBytes.equals(baselineBytes)) {
      const withoutResolution = { ...current }; delete withoutResolution.resolution;
      if (!same(withoutResolution, baseline) || current.resolution?.exit !== "retry_after_check") return refuse("cancelled engine meta changed outside explicit retry_after_check resolution");
      const records = run.chain.filter(record => record.seq > stop.seq && record.control?.action === "exit" && record.control?.body?.exitId === "retry_after_check");
      const matches = [];
      for (const record of records) {
        const exit = await controlProof(run, record, engineWithStage, "exit", lines);
        if (exit && time(current.resolution.at) >= time(exit.event.at) && time(current.resolution.at) <= time(exit.respondedAt)
          && time(current.resolution.at) <= time(record.at)) {
          try {
            const successor = await retrySuccessorEvidence(run, engineWithStage, baseline, current, exit);
            matches.push({ ...exit, exit: "retry_after_check", at: current.resolution.at, ...(successor ? { successor } : {}) });
          } catch { /* Missing, ambiguous or misbound successors cannot relax the old closed-request gate. */ }
        }
      }
      if (matches.length === 1) resolution = matches[0];
      if (!resolution) return refuse("retry_after_check resolution lacks original accepted chained intent/response/event");
    }
    return { eligible: true, label, problems, proof, metaBytes: baselineBytes, currentEngineCall: { status: current.status, metaSha256: sha256(currentBytes),
      resolution: current.resolution ?? null, providerOutcomeUnknown: true }, resumedContinuation: { resumed: resumed.length > 0 || resolution !== null, controls: resumed, resolution,
      accounting: "Original cancelled request remains unanswered and charged; any continuation has its own request/call/claim and audit." } };
  } catch (error) { return refuse(`cannot replay cancellation evidence: ${error.code ?? error.message}`); }
}

/** Separate continuation formula. Never changes passed, noClosed, D7 or authored findings. */
export function queuedCancellationContinuationOf(conditions, closedRequests) {
  return conditions && typeof conditions === "object" && !Array.isArray(conditions)
    && Object.keys(codexFinalConditions({})).every(name => Object.hasOwn(conditions, name))
    && Array.isArray(closedRequests) && closedRequests.length > 0 && closedRequests.every(item => item.eligible === true)
    && Object.entries(conditions).every(([name, holds]) => name === "noClosed" || holds === true);
}
