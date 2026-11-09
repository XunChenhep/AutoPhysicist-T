// A retrospective zero-author interruption is continuation evidence only.
// No historical snapshot, acceptance verdict, author capability, or clock is repaired here.
import { promises as fs } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ensure, readRegular, samePath, sha256, within } from "./common.mjs";
import { CODEX_CHANNEL } from "./codexChannel.mjs";
import { taskEventLines } from "./operatorEvents.mjs";
import { controlProof, retrySuccessorEvidence, unclaimedProfileRecovery } from "./safeQueuedCancellation.mjs";
import { proofReadWindow } from './proofReadWindow.mjs';

export const INTERRUPTION_SCHEMA = "lightweight-codex-interrupted-continuation-v1";
export const AUTHORIZATION_SCHEMA = "lightweight-codex-interrupted-continuation-authorization-v1";
export const ACTION = "codex_interrupted_continuation";
export const RECORD_NAME = "interrupted-continuation.json";
export const META_NOW_NAME = "interrupted-continuation.meta-now.json";
export const CLASSIFICATION = "retrospective_unclaimed_user_interruption";
const CODE = "INTERRUPTED_CONTINUATION_INVALID";
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const exact = (value, keys) => object(value) && isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort());
const iso = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const time = value => iso(value) ? Date.parse(value) : NaN;
const need = (value, message) => ensure(value, CODE, message);
const json = raw => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw).replace(/^\uFEFF/, ""));
const refValid = ref => exact(ref, ["file", "bytes", "sha256"]) && path.isAbsolute(ref.file ?? "") && Number.isSafeInteger(ref.bytes) && ref.bytes > 0 && hash(ref.sha256);
const keyOf = (label, name) => `state/${label}/${name}`;
const canonical = (run, label, name) => path.join(run.dir, "state", label, name);
const keys = ["schemaVersion", "label", "preparedAt", "run", "identity", "originalIntake", "originalClose", "authorizationRef", "originalConfigRef", "originalOriginRef",
  "budget", "historyPrefix", "metaSnapshot", "proof", "accounting", "closeTimeMetadataUnknown", "providerOutcomeUnknown", "passedUnattended"];

function reader() {
  const seen = new Map();
  async function read(file, expected = null) {
    need(path.isAbsolute(file), "Absolute evidence paths required.");
    const before = await fs.lstat(file, { bigint: true });
    need(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n, "Evidence is not a single-link regular file.");
    const raw = await readRegular(file), after = await fs.lstat(file, { bigint: true });
    need(before.dev === after.dev && before.ino === after.ino && before.size === after.size && raw.length === Number(after.size), "Evidence identity changed during read.");
    const ref = { file: path.resolve(file), bytes: raw.length, sha256: sha256(raw) }, fact = { ...ref, dev: String(after.dev), ino: String(after.ino) };
    if (expected) need(refValid(expected) && samePath(expected.file, file) && expected.bytes === ref.bytes && expected.sha256 === ref.sha256, "Exact evidence bytes changed.");
    const old = seen.get(ref.file); need(!old || isDeepStrictEqual(old, fact), "Evidence changed within this proof window."); seen.set(ref.file, fact);
    return { raw, ref, value: () => json(raw) };
  }
  return { read, async end() { await proofReadWindow([...seen], async ([file, expected]) => { const row = await read(file, { file, bytes: expected.bytes, sha256: expected.sha256 }); need(row.ref.sha256 === expected.sha256, "Final evidence re-read changed."); }); } };
}
async function names(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  need(entries.every(row => row.isFile()), "Unknown/nonregular files or subdirectories cannot be classified as zero-author.");
  return entries.map(row => row.name).sort();
}
async function packetNames(dir, prefix = "") {
  const entries = await fs.readdir(dir, { withFileTypes: true }), out = [];
  for (const row of entries) {
    const relative = prefix ? `${prefix}/${row.name}` : row.name;
    if (row.isDirectory() && relative === "parts") out.push(...await packetNames(path.join(dir, row.name), relative));
    else { need(row.isFile(), "Unexpected packet directory/link."); out.push(relative); }
  }
  return out.sort();
}
async function chainBound(run, r) {
  const runRead = await r.read(path.join(run.dir, "run.json"));
  need(run.runSha256 === runRead.ref.sha256 && isDeepStrictEqual(runRead.value(), run.config) && run.config.chainHeads === true, "Exact original anchored run required.");
  const chainNames = (await fs.readdir(path.join(run.dir, "chain"))).filter(name => !name.startsWith(".")).sort();
  const headNames = (await fs.readdir(path.join(run.dir, "heads"))).filter(name => !name.startsWith(".")).sort();
  need(chainNames.length === run.chain.length && isDeepStrictEqual(chainNames, headNames), "Whole current chain and every head must be present.");
  need(chainNames.every((name, index) => name === `${String(index + 1).padStart(6, '0')}.json`), 'Contiguous chain files required before bounded reads.');
  const observed = await proofReadWindow(chainNames, async file => ({ row: await r.read(path.join(run.dir, 'chain', file)), head: await r.read(path.join(run.dir, 'heads', file)) }));
  let previous = runRead.ref.sha256;
  const requests = new Map(), epochs = [];
  for (const [index, supplied] of run.chain.entries()) {
    const name = `${String(index + 1).padStart(6, "0")}.json`;
    need(chainNames[index] === name && supplied.file === name && hash(supplied.sha256), "Contiguous actual chain rows required.");
    const row = observed[index].row, value = row.value();
    need(value.seq === index + 1 && value.previousSha256 === previous && row.ref.sha256 === supplied.sha256
      && isDeepStrictEqual({ ...value, file: name, sha256: row.ref.sha256 }, supplied), "Caller chain is not the exact original disk chain.");
    const head = observed[index].head.value();
    need(head.schemaVersion === "lightweight-blind-chain-head-v1" && head.seq === value.seq && head.sha256 === row.ref.sha256, "Actual chain head differs.");
    if (value.kind === "transition") {
      const old = requests.get(value.req) ?? { state: null, claims: 0 };
      need(value.from === old.state, "Request transition history is inconsistent.");
      old.state = value.to; if (value.to === "dispatched") old.claims++; requests.set(value.req, old);
    } else if (value.kind === "epoch") epochs.push(value.epoch);
    else if (value.kind === "recovery" && value.action === "redispatch" && requests.has(value.req)) requests.get(value.req).claims++;
    previous = row.ref.sha256;
  }
  need(run.lastSha256 === previous && run.requests.size === requests.size && run.epochs.length === epochs.length, "Request/epoch accounting differs from the preserved whole chain.");
  for (const [label, row] of requests) need(run.requests.get(label)?.state === row.state && run.requests.get(label)?.claims === row.claims, "Caller request accounting differs.");
  return runRead.ref;
}
async function budgetAuthorization(run, label, identity, close, authorizationRef, r, meta, historical) {
  need(refValid(authorizationRef) && ![run.dir, run.config.tasksRoot, run.config.relayRuntime, run.config.packetsRoot ?? path.join(run.dir, "packets")]
    .some(root => root && within(root, authorizationRef.file)), "Explicit authorization must be outside author/task/relay evidence roots.");
  const a = (await r.read(authorizationRef.file, authorizationRef)).value();
  need(exact(a, ["schemaVersion", "source", "authorized", "intent", "run", "label", "taskId", "callId", "closed", "originalConfigRef", "originalOriginRef",
    "originalDeadlineAt", "authorizedAt", "verbatimUserReply", "disclosedAuditGap", "resetLimits", "providerOutcomeUnknown", "passedUnattended"])
    && a.schemaVersion === AUTHORIZATION_SCHEMA && a.source === "direct-user" && a.authorized === true && a.intent === "repair_and_continue_same_task"
    && a.label === label && a.taskId === identity.engine.taskId && a.callId === identity.engine.callId
    && typeof a.verbatimUserReply === "string" && a.verbatimUserReply.trim().length > 0 && a.verbatimUserReply.length <= 4096
    && a.disclosedAuditGap === true && a.resetLimits === false && a.providerOutcomeUnknown === true && a.passedUnattended === false
    && iso(a.authorizedAt) && time(a.authorizedAt) >= time(close.closedAt) && time(a.authorizedAt) <= Date.now(), "Direct same-task repair/continue authorization with disclosed audit gap required.");
  await r.read(path.join(run.dir, "run.json"), a.run); await r.read(canonical(run, label, "closed.json"), a.closed);
  need(refValid(a.originalConfigRef) && path.basename(a.originalConfigRef.file) === "native-execution-config.json" && refValid(a.originalOriginRef)
    && samePath(a.originalOriginRef.file, path.join(path.dirname(a.originalConfigRef.file), "whole-operator-origin.json")), "Exact original config/origin references required.");
  const c = (await r.read(a.originalConfigRef.file, a.originalConfigRef)).value(), origin = (await r.read(a.originalOriginRef.file, a.originalOriginRef)).value();
  need(exact(origin, ["schemaVersion", "configSha256", "nativeRunId", "taskId", "maxDurationMs", "startedAt", "deadlineAt"])
    && origin.schemaVersion === "native-whole-operator-origin-v1" && origin.configSha256 === a.originalConfigRef.sha256
    && c.nativeRunId === origin.nativeRunId && c.taskId === origin.taskId && c.taskId === identity.engine.taskId
    && c.limits?.nativeRunId === c.nativeRunId && c.limits.taskId === c.taskId
    && samePath(c.metadata?.runDir ?? "", run.dir) && samePath(c.metadata?.taskRoot ?? "", path.join(run.config.tasksRoot, identity.engine.taskId))
    && c.metadata.releaseFingerprint === meta.releaseFingerprint
    && c.limits.maxDurationMs === origin.maxDurationMs && Number.isSafeInteger(origin.maxDurationMs) && origin.maxDurationMs > 0 && origin.maxDurationMs <= 86400000
    && Number.isSafeInteger(c.limits.maxRequests) && c.limits.maxRequests >= run.requests.size && Number.isSafeInteger(c.limits.maxEpochs) && c.limits.maxEpochs >= run.epochs.length
    && iso(c.createdAt) && iso(origin.startedAt) && iso(origin.deadlineAt) && time(origin.startedAt) >= time(c.createdAt) && time(origin.startedAt) <= Date.now()
    && time(origin.deadlineAt) - time(origin.startedAt) === origin.maxDurationMs && a.originalDeadlineAt === origin.deadlineAt
    && (historical || time(origin.deadlineAt) > Date.now()), "Original task/clock/deadline/request/epoch limits must be retained, not reset or extended.");
  return { authorization: a, budget: { nativeRunId: c.nativeRunId, taskId: c.taskId, startedAt: origin.startedAt, deadlineAt: origin.deadlineAt,
    maxDurationMs: origin.maxDurationMs, maxRequests: c.limits.maxRequests, maxEpochs: c.limits.maxEpochs } };
}
async function resolutionOf(run, engine, baseline, current, lines, stopSeq, r) {
  if (!current.resolution) return null;
  need(exact(current.resolution, ["exit", "at"]) && current.resolution.exit === "retry_after_check" && iso(current.resolution.at)
    && time(current.resolution.at) >= time(current.history[2].at), "Only the exact later retry_after_check resolution is permitted.");
  const matches = [];
  for (const row of run.chain.filter(row => row.seq > stopSeq && row.control?.action === "exit" && row.control?.body?.exitId === "retry_after_check")) {
    const exit = await controlProof(run, row, engine, "exit", lines);
    if (exit && time(current.resolution.at) >= time(exit.event.at) && time(current.resolution.at) <= time(exit.respondedAt) && time(current.resolution.at) <= time(row.at)) {
      const successor = await retrySuccessorEvidence(run, engine, baseline, current, exit);
      await r.read(path.join(run.dir, ...exit.intent.split("/")));
      if (successor) { const row = await r.read(path.join(run.config.tasksRoot, engine.taskId, "calls", successor.callId, "meta.json")); need(row.ref.sha256 === successor.metaSha256, "Successor metadata changed during replay."); }
      matches.push({ ...exit, exit: "retry_after_check", at: current.resolution.at, ...(successor ? { successor } : {}) });
    }
  }
  need(matches.length === 1, "Resolution requires one original accepted chained exit with exact successor metadata binding."); return matches[0];
}
async function capture(run, label, authorizationRef, { candidate = null, recovery = null } = {}) {
  need(/^req-\d{4,}$/.test(label) && run.config.authorChannel === CODEX_CHANNEL, "Exact Codex request label required.");
  const r = reader(), runRef = await chainBound(run, r), request = run.requests.get(label);
  need(request?.state === "closed" && request.claims === 0 && request.abandoned?.length === 0, "Only an immutable closed request with zero claims/attempts is eligible.");
  const records = run.chain.filter(row => row.req === label), originalRecords = records.filter(row => row !== recovery);
  const transitions = originalRecords.filter(row => row.kind === "transition");
  need(transitions.length === 2 && transitions[0].from === null && transitions[0].to === "queued" && transitions[1].from === "queued" && transitions[1].to === "closed", "Exactly one original intake and queued close required; no authored transition.");
  const [intake, closeRow] = transitions;
  need(await unclaimedProfileRecovery(run, label, originalRecords, intake, closeRow), "Unsupported recovery or unverified profile transition.");
  const folder = path.join(run.dir, "state", label), stateNames = await names(folder), baseNames = ["closed.json", "identity.json", "packet-manifest.json", "request.txt"];
  need(stateNames.every(name => baseNames.includes(name) || name === META_NOW_NAME || candidate && name === RECORD_NAME)
    && baseNames.every(name => stateNames.includes(name)), "Claim/reservation/author/answer/partial/unknown state evidence is forbidden.");
  if (candidate && stateNames.includes(RECORD_NAME)) {
    const stored = await r.read(canonical(run, label, RECORD_NAME));
    need(isDeepStrictEqual(stored.value(), candidate) && (!recovery || stored.ref.sha256 === recovery.continuation.sha256), "Canonical registration bytes differ from the exact candidate/recovery.");
  }
  const closedRead = await r.read(path.join(folder, "closed.json")), close = closedRead.value();
  need(close.label === label && close.from === "queued" && iso(close.closedAt) && close.authorCopies?.length === 0 && !close.queuedCancellation
    && close.acceptanceLost?.lost === true && close.acceptanceLost.reasons?.length === 1 && close.acceptanceLost.reasons[0].code === "codex_closed_unsupported"
    && closeRow.evidence?.[keyOf(label, "closed.json")] === closedRead.ref.sha256 && time(close.closedAt) <= time(closeRow.at), "Original unsupported close and failed acceptance must remain intact.");
  const identityRead = await r.read(path.join(folder, "identity.json")), identity = identityRead.value();
  const manifestRead = await r.read(path.join(folder, "packet-manifest.json")), manifest = manifestRead.value();
  need(identity.label === label && /^lw-[a-f0-9-]{36}$/.test(identity.engine?.taskId ?? "") && /^call-[a-f0-9-]{36}$/.test(identity.engine?.callId ?? "")
    && hash(identity.prompt?.sha256) && identity.modelIdentity?.truthful === true && identity.engine.modelId === run.config.relayModel
    && intake.evidence?.[keyOf(label, "identity.json")] === identityRead.ref.sha256 && intake.evidence?.[keyOf(label, "packet-manifest.json")] === manifestRead.ref.sha256,
    "Exact truthful original intake identity/manifest required.");
  const requestRead = await r.read(path.join(folder, "request.txt"));
  need(requestRead.ref.sha256 === identity.prompt.sha256 && requestRead.ref.sha256 === intake.evidence?.[keyOf(label, "request.txt")], "Original request bytes changed.");
  const packetRoot = path.join(run.config.packetsRoot ?? path.join(run.dir, "packets"), label);
  need(object(manifest.files) && samePath(manifest.packetDir, packetRoot) && isDeepStrictEqual(await packetNames(packetRoot), Object.keys(manifest.files).sort()), "Exact original packet inventory required.");
  for (const [name, pin] of Object.entries(manifest.files)) {
    const file = path.join(packetRoot, ...name.split("/")); need(!name.includes("\\") && name.split("/").every(part => part && part !== "." && part !== "..") && within(packetRoot, file), "Unsafe packet entry.");
    const row = await r.read(file); need(row.ref.sha256 === pin.sha256 && (pin.bytes === undefined || row.ref.bytes === pin.bytes), "Original packet bytes changed.");
  }
  const engine = { ...identity.engine, label }, callRoot = path.join(run.config.tasksRoot, engine.taskId, "calls", engine.callId), callNames = await names(callRoot);
  need(isDeepStrictEqual(callNames, ["inputs.json", "meta.json", "request.md"]), "Engine answer/partial/ops/final/unknown evidence is forbidden.");
  need((await r.read(path.join(callRoot, "request.md"))).ref.sha256 === identity.prompt.sha256, "Exact original engine request required.");
  await r.read(path.join(callRoot, "inputs.json"));
  const metaRead = await r.read(path.join(callRoot, "meta.json")), current = metaRead.value();
  let snapshot = current, metaBytes = metaRead.raw;
  if (candidate) {
    need(refValid(candidate.metaSnapshot) && samePath(candidate.metaSnapshot.file, canonical(run, label, META_NOW_NAME)), "Only the named registration-time snapshot is permitted.");
    const row = await r.read(candidate.metaSnapshot.file, candidate.metaSnapshot); snapshot = row.value(); metaBytes = row.raw;
    if (!metaRead.raw.equals(metaBytes)) { const stripped = { ...current }; delete stripped.resolution;
      need(!snapshot.resolution && isDeepStrictEqual(stripped, snapshot), "Current metadata changed outside one later explicit resolution."); }
  } else if (stateNames.includes(META_NOW_NAME)) {
    const row = await r.read(canonical(run, label, META_NOW_NAME)); need(row.raw.equals(metaRead.raw), "Pending metadata snapshot cannot be overwritten or advanced.");
  }
  const validateMeta = meta => {
    need(meta.callId === engine.callId && meta.stageId === engine.stageId && (!Object.hasOwn(meta, "taskId") || meta.taskId === engine.taskId)
      && meta.status === "sent_after_stop" && meta.model?.id === run.config.relayModel && meta.channel === (engine.channel ?? "api") && !meta.receipt
      && !["answer", "final", "response", "partial", "published"].some(name => Object.hasOwn(meta, name))
      && Array.isArray(meta.history) && meta.history.length === 3 && isDeepStrictEqual(meta.history.map(row => row.status), ["prepared", "sent", "sent_after_stop"])
      && meta.history.every(row => iso(row.at)) && time(meta.preparedAt) === time(meta.history[0].at) && time(meta.history[0].at) <= time(meta.history[1].at)
      && time(meta.history[1].at) <= time(meta.history[2].at) && time(meta.history[2].at) <= Date.now(), "Current metadata is not an unanswered prepared/sent/Stop sequence.");
  };
  validateMeta(snapshot); validateMeta(current);
  const eventsFile = path.join(run.config.tasksRoot, engine.taskId, "run", "events.jsonl"); await r.read(eventsFile);
  const lines = await taskEventLines(run.config.tasksRoot, engine.taskId), stops = [], pauses = [];
  for (const row of run.chain.filter(row => row.seq > intake.seq && row.seq < closeRow.seq)) {
    const proof = await controlProof(run, row, engine, "stop", lines);
    if (proof && time(snapshot.history[2].at) >= time(proof.requestedAt) && time(snapshot.history[2].at) <= time(proof.respondedAt)) stops.push(proof);
  }
  need(stops.length === 1, "One original accepted Stop intent/response/event must bind this exact queued call before close.");
  need(time(snapshot.history[2].at) <= time(close.closedAt), "Stop must precede the original close.");
  await r.read(path.join(run.dir, ...stops[0].intent.split("/")));
  for (const row of run.chain.filter(row => row.seq > intake.seq && row.seq < stops[0].seq)) {
    const proof = await controlProof(run, row, engine, "pause", lines);
    need(!(row.control?.action === "pause" && row.control.task === engine.taskId) || proof, "Original Pause proof cannot be replayed."); if (proof) { pauses.push(proof); await r.read(path.join(run.dir, ...proof.intent.split("/"))); }
  }
  const resumed = [];
  for (const row of run.chain.filter(row => row.seq > stops[0].seq)) { const proof = await controlProof(run, row, engine, "resume", lines); if (proof) { resumed.push(proof); await r.read(path.join(run.dir, ...proof.intent.split("/"))); } }
  const recordedResolutionRaw = await resolutionOf(run, engine, snapshot, snapshot, lines, stops[0].seq, r), resolution = await resolutionOf(run, engine, snapshot, current, lines, stops[0].seq, r);
  // Successor lifecycle bytes may legitimately advance after registration; its original
  // identity/preparedAt remain bound and its CURRENT SHA is reported in resolution, not frozen as a historical verdict.
  const recordedResolution = recordedResolutionRaw ? { ...recordedResolutionRaw,
    ...(recordedResolutionRaw.successor ? { successor: Object.fromEntries(Object.entries(recordedResolutionRaw.successor).filter(([key]) => key !== "metaSha256")) } : {}) } : null;
  if (recordedResolution) need(recordedResolution.seq <= (candidate?.historyPrefix.count ?? run.chain.length), "Registration snapshot resolution is not in its actual recorded prefix.");
  const relayId = String(identity.relay?.id ?? ""); need(/^\d+$/.test(relayId), "Relay identity required.");
  for (const dir of ["done", "outbox"]) { const list = await fs.readdir(path.join(run.config.relayRuntime, dir));
    need(!list.some(name => new RegExp(`^resp-${relayId}(?:[.-]|$)`).test(name)), "Relay publication/partial/final evidence forbids continuation."); }
  const { authorization, budget } = await budgetAuthorization(run, label, identity, close, authorizationRef, r, snapshot, recovery !== null);
  const prefixCount = candidate?.historyPrefix.count ?? run.chain.length, prefixHash = prefixCount ? run.chain[prefixCount - 1]?.sha256 : runRef.sha256;
  need(Number.isSafeInteger(prefixCount) && prefixCount >= closeRow.seq && prefixHash === (candidate?.historyPrefix.lastSha256 ?? run.lastSha256), "Whole original history prefix is not retained.");
  const proof = { schemaVersion: INTERRUPTION_SCHEMA, classification: CLASSIFICATION, label, from: "queued", noClaimReservationAuthorAnswerPublication: true,
    requestSha256: identity.prompt.sha256, engineCall: { taskId: engine.taskId, callId: engine.callId, stageId: snapshot.stageId, status: snapshot.status,
      requestSha256: identity.prompt.sha256, metaSha256: sha256(metaBytes), snapshotKind: "registration_time_only", closeTimeMetadataUnknown: true, providerOutcomeUnknown: true },
    operator: { pauses, stop: stops[0] }, recordedResolution };
  const originalCounts = candidate?.accounting ?? { intakenRequests: run.requests.size, originalEpochs: run.epochs.length, originalRequestRemainsUnansweredAndCharged: true, resetsRequestEpochOrDeadlineLimits: false };
  if (candidate) {
    const prefixRequests = new Set(run.chain.slice(0, prefixCount).filter(row => row.kind === "transition").map(row => row.req));
    const prefixEpochs = run.chain.slice(0, prefixCount).filter(row => row.kind === "epoch").length;
    need(exact(originalCounts, ["intakenRequests", "originalEpochs", "originalRequestRemainsUnansweredAndCharged", "resetsRequestEpochOrDeadlineLimits"])
      && originalCounts.intakenRequests === prefixRequests.size && originalCounts.originalEpochs === prefixEpochs
      && originalCounts.originalRequestRemainsUnansweredAndCharged === true && originalCounts.resetsRequestEpochOrDeadlineLimits === false, "Old request/epoch counts were not retained.");
  }
  const record = { schemaVersion: INTERRUPTION_SCHEMA, label, preparedAt: candidate?.preparedAt ?? new Date().toISOString(), run: runRef,
    identity: identityRead.ref, originalIntake: { seq: intake.seq, chainSha256: intake.sha256 },
    originalClose: { seq: closeRow.seq, chainSha256: closeRow.sha256, reference: closedRead.ref, acceptanceLost: close.acceptanceLost },
    authorizationRef, originalConfigRef: authorization.originalConfigRef, originalOriginRef: authorization.originalOriginRef, budget,
    historyPrefix: { count: prefixCount, lastSha256: prefixHash }, metaSnapshot: { file: canonical(run, label, META_NOW_NAME), bytes: metaBytes.length, sha256: sha256(metaBytes) },
    proof, accounting: originalCounts, closeTimeMetadataUnknown: true, providerOutcomeUnknown: true, passedUnattended: false };
  need(iso(record.preparedAt) && time(record.preparedAt) >= time(authorization.authorizedAt) && time(record.preparedAt) <= Date.now() && time(record.preparedAt) < time(budget.deadlineAt), "Registration time is not within the original authorized deadline.");
  if (candidate) need(exact(candidate, keys) && isDeepStrictEqual(candidate, record), "Candidate changes proof, original failure, authorization, scope, clock or accounting.");
  await r.end(); need(recovery !== null || time(budget.deadlineAt) > Date.now(), "Original deadline expired while verifying.");
  const expectedChain = run.chain.map(row => row.file).sort();
  need(isDeepStrictEqual((await fs.readdir(path.join(run.dir, "chain"))).filter(name => !name.startsWith(".")).sort(), expectedChain)
    && isDeepStrictEqual((await fs.readdir(path.join(run.dir, "heads"))).filter(name => !name.startsWith(".")).sort(), expectedChain), "Original chain/head inventory grew during proof.");
  need(isDeepStrictEqual(await names(folder), stateNames) && isDeepStrictEqual(await names(callRoot), callNames)
    && isDeepStrictEqual(await packetNames(packetRoot), Object.keys(manifest.files).sort()), "Author/packet/call inventory grew during proof.");
  for (const dir of ["done", "outbox"]) need(!(await fs.readdir(path.join(run.config.relayRuntime, dir))).some(name => new RegExp(`^resp-${relayId}(?:[.-]|$)`).test(name)), "Relay final/partial evidence appeared during proof.");
  return { eligibleContinuationOnly: true, label, classification: CLASSIFICATION, closeTimeMetadataUnknown: true, passedUnattended: false, providerOutcomeUnknown: true,
    originalAcceptanceLost: close.acceptanceLost, proof, budget, authorMutationAuthorized: false,
    originalDeadlineExpired: time(budget.deadlineAt) <= Date.now(), currentEngineCall: { status: current.status, metaSha256: metaRead.ref.sha256, resolution: current.resolution ?? null, providerOutcomeUnknown: true },
    resumedContinuation: { resumed: resumed.length > 0 || resolution !== null, controls: resumed, resolution,
      accounting: "The original failed close remains unanswered and charged; this is continuation evidence only, never a retrospective snapshot or unattended pass." },
    record, metaBytes, authorizationRef };
}

/** Prepare only. The caller owns exclusive writes and the append-only recovery transaction. */
export async function prepareInterruptedContinuation(run, { label, authorizationRef } = {}) {
  need(!run.chain.some(row => row.req === label && row.action === ACTION), "A registered recovery must be replayed, never prepared again.");
  let earlier = null;
  try { earlier = json(await readRegular(canonical(run, label, RECORD_NAME))); } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (earlier) {
    need(isDeepStrictEqual(earlier.authorizationRef, authorizationRef), "Pending registration has another immutable authorization.");
    return validateInterruptedContinuationCandidate(run, earlier);
  }
  return capture(run, label, authorizationRef);
}

/** Fresh pre-append/pending-crash validation; never replaces bytes or invents a new timestamp. */
export async function validateInterruptedContinuationCandidate(run, record, { metaBytes = null } = {}) {
  need(exact(record, keys) && !run.chain.some(row => row.req === record.label && row.action === ACTION)
    && record.historyPrefix?.count === run.chain.length && record.historyPrefix.lastSha256 === run.lastSha256, "Candidate must bind the exact current pre-registration prefix.");
  const current = await readRegular(path.join(run.config.tasksRoot, record.proof?.engineCall?.taskId ?? "", "calls", record.proof?.engineCall?.callId ?? "", "meta.json"));
  need(sha256(current) === record.metaSnapshot?.sha256 && current.length === record.metaSnapshot.bytes
    && (metaBytes === null || Buffer.isBuffer(metaBytes) && metaBytes.equals(current)), "Pending registration requires unchanged exact current metadata.");
  const snapshotFile = canonical(run, record.label, META_NOW_NAME);
  let exists = false; try { await fs.lstat(snapshotFile); exists = true; } catch (error) { if (error.code !== "ENOENT") throw error; }
  // External candidates are validated without writing their not-yet-created snapshot.
  // The actual original bytes still come from the exact current engine file.
  if (!exists) {
    const result = await capture(run, record.label, record.authorizationRef);
    need(isDeepStrictEqual({ ...result.record, preparedAt: record.preparedAt }, record) && iso(record.preparedAt)
      && time(record.preparedAt) >= time((json(await readRegular(record.authorizationRef.file))).authorizedAt) && time(record.preparedAt) <= Date.now(), "External candidate differs from fresh preparation.");
    return { ...result, record };
  }
  const result = await capture(run, record.label, record.authorizationRef, { candidate: record });
  try { const stored = json(await readRegular(canonical(run, record.label, RECORD_NAME))); need(isDeepStrictEqual(stored, record), "Pending canonical record changed."); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  return result;
}

/** Only an exact appended recovery can supply the separate operational allowance. */
export async function replayInterruptedContinuation(run, label) {
  try {
    const rows = run.chain.filter(row => row.req === label && row.action === ACTION);
    need(rows.length === 1, "Exactly one dedicated appended continuation recovery required.");
    const recovery = rows[0], relative = keyOf(label, RECORD_NAME), metaKey = keyOf(label, META_NOW_NAME);
    need(recovery.kind === "recovery" && recovery.continuation?.file === relative && hash(recovery.continuation.sha256)
      && recovery.evidence?.[relative] === recovery.continuation.sha256 && hash(recovery.evidence?.[metaKey]), "Recovery must chain the exact canonical record and NOW metadata snapshot.");
    const raw = await readRegular(canonical(run, label, RECORD_NAME)), record = json(raw);
    need(sha256(raw) === recovery.continuation.sha256 && exact(record, keys) && record.label === label && iso(recovery.at)
      && record.historyPrefix?.count + 1 === recovery.seq && record.historyPrefix.lastSha256 === recovery.previousSha256
      && recovery.evidence[metaKey] === record.metaSnapshot?.sha256 && time(record.preparedAt) <= time(recovery.at), "Registered proof does not bind its exact original prefix/row/snapshot.");
    const result = await capture(run, label, record.authorizationRef, { candidate: record, recovery });
    const clean = { ...result }; delete clean.metaBytes;
    return { ...clean, problems: [], recordRef: { file: canonical(run, label, RECORD_NAME), bytes: raw.length, sha256: sha256(raw) } };
  } catch (error) { return { eligibleContinuationOnly: false, label, passedUnattended: false, closeTimeMetadataUnknown: true, problems: [`${error.code ?? error.name}: ${error.message}`] }; }
}
