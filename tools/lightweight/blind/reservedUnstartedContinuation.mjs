// A reserved claim is never an unclaimed request. This retrospective proof retains the
// claim, original failure, request charges and audit. It is not an author capability.
import { promises as fs } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { ensure, readRegular, samePath, sha256, within } from "./common.mjs";
import { CODEX_CHANNEL, CODEX_SPAWN } from "./codexChannel.mjs";
import { taskEventLines } from "./operatorEvents.mjs";
import { controlProof, retrySuccessorEvidence } from "./safeQueuedCancellation.mjs";
import { proofReadWindow } from './proofReadWindow.mjs';
import { plainPathWindow } from './plainPathWindow.mjs';
import { plainPathBatch } from './plainPathBatch.mjs';
import { readRegularBound } from './readRegularBound.mjs';
import { withOpaqueRefScope, observeOpaqueScopeJob, opaqueRefDigest, sameOpaqueRefFace, markOpaqueScopeFailed } from './opaqueRefScope.mjs';

export const RESERVED_UNSTARTED_SCHEMA = "lightweight-codex-reserved-unstarted-continuation-v1";
export const AUTHORIZATION_SCHEMA = "lightweight-codex-reserved-unstarted-time-authorization-v1";
export const CLEANUP_SCHEMA = "lightweight-reserved-unstarted-cleanup-v1";
export const ACTION = "codex_reserved_unstarted_continuation";
export const RECORD_NAME = "reserved-unstarted-continuation.json";
export const META_NOW_NAME = "reserved-unstarted-continuation.meta-now.json";
export const CLASSIFICATION = "reserved_author_never_started_user_cancellation";
// Exact engine.ts sendApi/onStop bookkeeping, never a provider response or scientific body.
export const STANDARD_STOP_OUTCOME_DETAIL = "The user stopped the run while this call was in flight. Cancellation could not be confirmed; any later answer is saved as received.";
const CODE = "RESERVED_UNSTARTED_CONTINUATION_INVALID";
const need = (value, why) => ensure(value, CODE, why);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const exact = (value, keys) => object(value) && equal(Object.keys(value).sort(), [...keys].sort());
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const iso = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const time = value => iso(value) ? Date.parse(value) : NaN;
const json = raw => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw).replace(/^\uFEFF/, ""));
const refValid = ref => exact(ref, ["file", "bytes", "sha256"]) && path.isAbsolute(ref.file ?? "") && Number.isSafeInteger(ref.bytes) && ref.bytes > 0 && digest(ref.sha256);
const key = (label, name) => `state/${label}/${name}`;
const canonical = (run, label, name) => path.join(run.dir, "state", label, name);
const RECORD_KEYS = ["schemaVersion", "label", "preparedAt", "run", "identity", "intake", "dispatch", "reservation", "originalClose", "historyPrefix", "authorizationRef", "evidenceRefs", "metaSnapshot", "proof", "budget", "accounting", "passedUnattended", "authorMutationAuthorized", "providerOutcomeUnknown"];
const EVIDENCE_KEYS = ["supervisorResultRef", "supervisorCaptureRef", "supervisorStartRef", "cleanupRef", "workerBeforeRef", "reservationProfileRef", "beforeStop", "historicalFailureRefs"];

async function plainPath(file) {
  await plainPathBatch(file, { need, samePath, message: "Evidence path redirects through a link." });
}
function reader() {
  const seen = new Map();
  let paths = plainPathWindow({ need, samePath });
  async function read(file, pin = null) {
    need(path.isAbsolute(file), "Absolute evidence path required."); await paths.check(file);
    const before = await fs.lstat(file, { bigint: true });
    need(before.isFile() && before.nlink === 1n, "Evidence must be a single-link regular file.");
    const raw = await readRegular(file), after = await fs.lstat(file, { bigint: true });
    need(before.dev === after.dev && before.ino === after.ino && before.size === after.size && before.mtimeNs === after.mtimeNs && raw.length === Number(after.size), "Evidence changed during reading.");
    const ref = { file: path.resolve(file), bytes: raw.length, sha256: sha256(raw) };
    if (pin) need(refValid(pin) && samePath(pin.file, file) && equal(ref, { ...pin, file: path.resolve(pin.file) }), "Pinned original evidence changed.");
    const fact = { ...ref, dev: after.dev, ino: after.ino }, old = seen.get(ref.file);
    need(!old || old.file === fact.file && old.bytes === fact.bytes && old.sha256 === fact.sha256 && old.dev === fact.dev && old.ino === fact.ino, "Evidence changed in this proof window."); seen.set(ref.file, fact);
    return { raw, ref, value: () => json(raw) };
  }
  // Only explicit hash-only references enter this operation-local digest scope.
  // A hit still samples this pathname; every seen ref is reread by original end.
  const readOpaque = (file, pin = null) => observeOpaqueScopeJob(async () => {
    need(path.isAbsolute(file), 'Absolute evidence required.'); await paths.check(file);
    const before = await fs.lstat(file, { bigint: true });
    need(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n, 'Single-link regular evidence required.');
    const material = await opaqueRefDigest(file, before, async () => {
      const raw = await readRegularBound(file, before), after = await fs.lstat(file, { bigint: true });
      return { bytes: raw.length, sha256: sha256(raw), after };
    });
    const after = material.after ?? await fs.lstat(file, { bigint: true });
    need(after.isFile() && !after.isSymbolicLink() && after.nlink === 1n && sameOpaqueRefFace(before, after)
      && material.bytes === Number(after.size), 'Evidence changed while read.');
    const ref = { file: path.resolve(file), bytes: material.bytes, sha256: material.sha256 };
    if (pin) need(refValid(pin) && samePath(pin.file, file) && equal(ref, { ...pin, file: path.resolve(pin.file) }), "Pinned original evidence changed.");
    const fact = { ...ref, dev: after.dev, ino: after.ino }, old = seen.get(ref.file);
    need(!old || old.file === fact.file && old.bytes === fact.bytes && old.sha256 === fact.sha256 && old.dev === fact.dev && old.ino === fact.ino, "Evidence changed in this proof window."); seen.set(ref.file, fact);
    return { ref }; // No raw bytes, JSON parser, permission or scientific verdict.
  });
  return { read, readOpaque, async end() {
    try {
      await proofReadWindow([...seen.values()], fact => read(fact.file, { file: fact.file, bytes: fact.bytes, sha256: fact.sha256 }));
      await paths.end();
      paths = plainPathWindow({ need, samePath });
    } catch (error) { markOpaqueScopeFailed(error); throw error; }
  } };
}
async function names(dir) {
  await plainPath(dir); const list = await fs.readdir(dir, { withFileTypes: true });
  need(list.every(row => row.isFile()), "Unknown directories, launches, links or nonregular artifacts are forbidden.");
  return list.map(row => row.name).sort();
}
async function packetNames(dir, prefix = "") {
  await plainPath(dir); const out = [];
  for (const row of await fs.readdir(dir, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${row.name}` : row.name;
    if (row.isDirectory() && relative === "parts") out.push(...await packetNames(path.join(dir, row.name), relative));
    else { need(row.isFile(), "Unknown packet directory or link."); out.push(relative); }
  }
  return out.sort();
}
async function chainBound(run, r) {
  const original = await r.read(path.join(run.dir, "run.json"));
  need(original.ref.sha256 === run.runSha256 && equal(original.value(), run.config) && run.config.chainHeads === true, "Exact anchored original run required.");
  const chain = await names(path.join(run.dir, "chain")), heads = await names(path.join(run.dir, "heads"));
  need(equal(chain, heads) && chain.length === run.chain.length, "Whole current chain/head inventory required, including hidden files.");
  need(chain.every((name, index) => name === `${String(index + 1).padStart(6, '0')}.json`), 'Contiguous chain files required before bounded reads.');
  const observed = await proofReadWindow(chain, async file => ({ row: await r.read(path.join(run.dir, 'chain', file)), head: await r.read(path.join(run.dir, 'heads', file)) }));
  let previous = original.ref.sha256; const requests = new Map(); let epochs = 0;
  for (const [index, supplied] of run.chain.entries()) {
    const file = `${String(index + 1).padStart(6, "0")}.json`;
    need(chain[index] === file && supplied.file === file, "Contiguous actual chain required.");
    const row = observed[index].row, value = row.value();
    need(value.seq === index + 1 && value.previousSha256 === previous && equal({ ...value, file, sha256: row.ref.sha256 }, supplied), "Caller chain differs from disk.");
    const head = observed[index].head.value();
    need(head.schemaVersion === "lightweight-blind-chain-head-v1" && head.seq === value.seq && head.sha256 === row.ref.sha256, "Actual chain head differs.");
    if (value.kind === "transition") {
      const old = requests.get(value.req) ?? { state: null, claims: 0 }; need(old.state === value.from, "Transition history differs.");
      old.state = value.to; if (value.to === "dispatched") old.claims++; requests.set(value.req, old);
    } else if (value.kind === "epoch") epochs++;
    else if (value.action === "redispatch" && requests.has(value.req)) requests.get(value.req).claims++;
    previous = row.ref.sha256;
  }
  need(previous === run.lastSha256 && requests.size === run.requests.size && epochs === run.epochs.length, "Preserved request/epoch counts differ.");
  for (const [label, value] of requests) need(run.requests.get(label)?.state === value.state && run.requests.get(label)?.claims === value.claims, "Caller request accounting differs.");
  return original.ref;
}
async function authorizationOf(run, label, engine, authorizationRef, evidenceRefs, r, historical) {
  need(refValid(authorizationRef) && ![run.dir, run.config.tasksRoot, run.config.relayRuntime, run.config.packetsRoot].filter(Boolean).some(root => within(root, authorizationRef.file)), "Direct human authorization belongs outside author/task/relay roots.");
  const a = (await r.read(authorizationRef.file, authorizationRef)).value();
  need(exact(a, ["schemaVersion", "source", "authorized", "intent", "run", "label", "taskId", "callId", "originalConfigRef", "originalOriginRef", "evidenceRefs", "originalDeadlineAt", "authorizedAt", "verbatimUserReply", "disclosedAuditGap", "additionalDurationMs", "newDeadlineAt", "resetRequestEpochLimits", "providerOutcomeUnknown", "passedUnattended"])
    && a.schemaVersion === AUTHORIZATION_SCHEMA && a.source === "direct-user" && a.authorized === true && a.intent === "extend_time_and_continue_same_task"
    && a.label === label && a.taskId === engine.taskId && a.callId === engine.callId && equal(a.evidenceRefs, evidenceRefs)
    && typeof a.verbatimUserReply === "string" && a.verbatimUserReply.trim().length > 0 && a.verbatimUserReply.length <= 4096
    && a.disclosedAuditGap === true && a.resetRequestEpochLimits === false && a.providerOutcomeUnknown === true && a.passedUnattended === false
    && iso(a.authorizedAt) && time(a.authorizedAt) <= Date.now() && Number.isSafeInteger(a.additionalDurationMs) && a.additionalDurationMs > 0 && a.additionalDurationMs <= 86400000,
  "Exact direct-user same-task additional-time authorization required.");
  await r.read(path.join(run.dir, "run.json"), a.run);
  need(refValid(a.originalConfigRef) && refValid(a.originalOriginRef) && path.basename(a.originalConfigRef.file) === "native-execution-config.json"
    && samePath(a.originalOriginRef.file, path.join(path.dirname(a.originalConfigRef.file), "whole-operator-origin.json")), "Original config/origin scope required.");
  const config = (await r.read(a.originalConfigRef.file, a.originalConfigRef)).value(), origin = (await r.read(a.originalOriginRef.file, a.originalOriginRef)).value();
  need(["native-whole-operator-origin-v1", "native-continuation-operator-origin-v1"].includes(origin.schemaVersion)
    && origin.configSha256 === a.originalConfigRef.sha256 && origin.nativeRunId === config.nativeRunId && origin.taskId === engine.taskId && config.taskId === engine.taskId
    && config.limits?.nativeRunId === config.nativeRunId && config.limits.taskId === engine.taskId && config.limits.maxDurationMs === origin.maxDurationMs
    && Number.isSafeInteger(origin.maxDurationMs) && origin.maxDurationMs > 0 && origin.maxDurationMs <= 86400000
    && samePath(config.metadata?.runDir ?? "", run.dir) && samePath(config.metadata?.taskRoot ?? "", path.join(run.config.tasksRoot, engine.taskId))
    && Number.isSafeInteger(config.limits.maxRequests) && config.limits.maxRequests >= run.requests.size
    && Number.isSafeInteger(config.limits.maxEpochs) && config.limits.maxEpochs >= run.epochs.length
    && iso(origin.startedAt) && iso(origin.deadlineAt) && time(origin.deadlineAt) - time(origin.startedAt) === origin.maxDurationMs
    && a.originalDeadlineAt === origin.deadlineAt && iso(a.newDeadlineAt)
    && time(a.newDeadlineAt) === Math.max(time(a.authorizedAt), time(origin.deadlineAt)) + a.additionalDurationMs
    && (historical || time(a.newDeadlineAt) > Date.now()), "Original clock and request/epoch caps must remain pinned; added time requires an explicit fresh deadline.");
  if (origin.schemaVersion === "native-continuation-operator-origin-v1") {
    need(refValid(origin.baseConfigRef) && refValid(origin.baseOriginRef) && origin.newConfigSha256 === a.originalConfigRef.sha256 && origin.passedUnattended === false, "Original continuation lineage required.");
    const base = (await r.read(origin.baseConfigRef.file, origin.baseConfigRef)).value(), before = (await r.read(origin.baseOriginRef.file, origin.baseOriginRef)).value();
    need(before.configSha256 === origin.baseConfigRef.sha256 && before.nativeRunId === origin.nativeRunId && before.taskId === engine.taskId
      && ["startedAt", "deadlineAt", "maxDurationMs"].every(name => before[name] === origin[name])
      && base.limits.maxRequests === config.limits.maxRequests && base.limits.maxEpochs === config.limits.maxEpochs, "Original base budget lineage changed.");
  }
  return { a, config, origin, budget: { nativeRunId: config.nativeRunId, taskId: engine.taskId, startedAt: origin.startedAt,
    originalDeadlineAt: origin.deadlineAt, originalMaxDurationMs: origin.maxDurationMs, additionalDurationMs: a.additionalDurationMs,
    authorizedAt: a.authorizedAt, deadlineAt: a.newDeadlineAt, maxRequests: config.limits.maxRequests, maxEpochs: config.limits.maxEpochs } };
}
async function engineeringProof(run, label, engine, claim, reservation, evidenceRefs, auth, stop, r) {
  need(exact(evidenceRefs, EVIDENCE_KEYS) && exact(evidenceRefs.beforeStop, ["metaRef", "stateRef", "controlRef"])
    && Object.entries(evidenceRefs).filter(([name]) => !["beforeStop", "historicalFailureRefs"].includes(name)).every(([, ref]) => refValid(ref))
    && Object.values(evidenceRefs.beforeStop).every(refValid) && Array.isArray(evidenceRefs.historicalFailureRefs) && evidenceRefs.historicalFailureRefs.length > 0
    && evidenceRefs.historicalFailureRefs.every(refValid), "Complete pinned engineering evidence required.");
  const result = (await r.read(evidenceRefs.supervisorResultRef.file, evidenceRefs.supervisorResultRef)).value();
  const capture = (await r.read(evidenceRefs.supervisorCaptureRef.file, evidenceRefs.supervisorCaptureRef)).value();
  const started = (await r.read(evidenceRefs.supervisorStartRef.file, evidenceRefs.supervisorStartRef)).value();
  const transport = result.lastWorkerTransport, failed = transport?.workerFailure;
  need(result.schemaVersion === "native-continuation-supervisor-result-v1" && result.passed === false && result.passedUnattended === false
    && result.originalFinalAuditPassed === false && result.countsComplete === false && result.stopLatched === true && result.automaticRetry === false && result.automaticResume === false
    && result.nativeReady === false && transport?.closed === true && transport.code === 1 && transport.signal === null && transport.stopWhy === null && transport.unconfirmedPid === null
    && transport.resultSeen === true && transport.resultIdentityBound === true && transport.resultAction === "pause"
    && failed?.schemaVersion === "native-execution-worker-result-v1" && equal(failed, result.workerFailure) && failed.identityBound === true
    && failed.failed === true && failed.stopLatched === true && failed.originalOperationStillUnconfirmed === false && failed.action === "pause"
    && failed.code === "EXECUTION_FULL_CURRENT_RUNTIME_INSPECTION_REQUIRED" && failed.taskId === engine.taskId && failed.epoch === reservation.epoch
    && failed.configSha256 === auth.a.originalConfigRef.sha256 && failed.nativeRunId === auth.config.nativeRunId
    && Number.isSafeInteger(failed.authorEntries) && failed.authorEntries >= 0 && failed.authorEntries === transport.authorEntries,
  "Frozen failed worker transport must bind actual counts, task, config and epoch; supervisor summary counts cannot substitute.");
  need(capture.schema === "m19-live-capture-result-v1" && capture.captureComplete === true && capture.spawned === true && capture.spawnError === null
    && capture.exitCode === 1 && capture.wrapperExitCode === 1 && capture.signal === null && capture.failures?.length === 0
    && capture.pid === started.pid && capture.started === started.started && equal(capture.args, started.args) && capture.command === started.command
    && started.schema === "m19-live-capture-start-v1" && started.spawned === true && started.spawnError === null
    && iso(capture.started) && iso(capture.completed) && time(capture.completed) >= time(reservation.reservedAt)
    && samePath(path.dirname(evidenceRefs.supervisorResultRef.file), capture.directory)
    && samePath(started.args?.[2] ?? "", auth.a.originalConfigRef.file) && started.args?.[3] === auth.a.originalConfigRef.sha256
    && Number(started.args?.[4]) === auth.a.originalConfigRef.bytes && capture.stdoutBytes === evidenceRefs.supervisorResultRef.bytes && capture.logCompletion?.length === 2
    && capture.logCompletion.every(row => ["stdout", "stderr"].includes(row.kind) && row.opened === true && row.finished === true && row.failed === false), "Exact completed supervisor capture/start/config binding required.");
  const cleanup = (await r.read(evidenceRefs.cleanupRef.file, evidenceRefs.cleanupRef)).value();
  need(exact(cleanup, ["schemaVersion", "run", "configRef", "supervisorResultRef", "supervisorCaptureRef", "supervisorStartRef", "worker", "coordinator", "observedAt", "closed", "cleanupConfirmed", "remainingOwned", "unverifiedPids", "automaticRetry", "automaticResume"])
    && cleanup.schemaVersion === CLEANUP_SCHEMA && equal(cleanup.run, auth.a.run) && equal(cleanup.configRef, auth.a.originalConfigRef)
    && equal(cleanup.supervisorResultRef, evidenceRefs.supervisorResultRef) && equal(cleanup.supervisorCaptureRef, evidenceRefs.supervisorCaptureRef)
    && equal(cleanup.supervisorStartRef, evidenceRefs.supervisorStartRef)
    && equal(cleanup.worker, { pid: transport.pid, bornAt: transport.bornAt, absent: true })
    && equal(cleanup.coordinator, { pid: capture.pid, startedAt: capture.started, absent: true })
    && Number.isSafeInteger(transport.pid) && transport.pid > 0 && iso(transport.bornAt) && claim.pid === transport.pid
    && Number.isSafeInteger(capture.pid) && capture.pid > 0 && capture.pid !== transport.pid
    && iso(cleanup.observedAt) && time(cleanup.observedAt) >= time(capture.completed) && time(cleanup.observedAt) <= time(auth.a.authorizedAt)
    && cleanup.closed === true && cleanup.cleanupConfirmed === true && cleanup.remainingOwned?.length === 0 && cleanup.unverifiedPids?.length === 0
    && cleanup.automaticRetry === false && cleanup.automaticResume === false && time(stop.requestedAt) >= time(capture.completed), "Independent exact-identity coordinator/worker cleanup must precede the fresh accepted Stop and authorization.");
  const root = path.dirname(evidenceRefs.workerBeforeRef.file), workerNames = await names(root), beforeName = path.basename(evidenceRefs.workerBeforeRef.file);
  need(samePath(root, path.join(path.dirname(auth.a.originalConfigRef.file), `worker-${String(reservation.epoch).padStart(4, "0")}`))
    && /^\d{6}-before\.json$/.test(beforeName) && workerNames.includes(beforeName), "Original worker before-entry scope required.");
  const lastOrdinal = Number(beforeName.slice(0, 6)); const ledger = [], entered = []; let mutationCount = 0;
  need(workerNames.every(name => Number(name.slice(0, 6)) >= 1 && Number(name.slice(0, 6)) <= lastOrdinal
    && (/^\d{6}-(?:before|after)\.json$/.test(name) || /^\d{6}-observe-\d{2}-(?:original-false|independent-supplement)\.json$/.test(name))), "Unknown/hidden/unowned worker artifacts cannot prove a never-started author.");
  ledger.push(...await proofReadWindow(workerNames, async name => (await r.readOpaque(path.join(root, name), name === beforeName ? evidenceRefs.workerBeforeRef : null)).ref));
  for (let ordinal = 1; ordinal <= lastOrdinal; ordinal++) {
    const id = String(ordinal).padStart(6, "0"), before = (await r.read(path.join(root, `${id}-before.json`))).value();
    const decision = before.decision, firstBegin = ordinal === 1 && decision?.action === "begin" && before.snapshot?.epoch === reservation.epoch - 1;
    need(before.epoch === reservation.epoch && (firstBegin || decision?.action !== "begin" && before.snapshot?.epoch === reservation.epoch) && before.snapshot.workerEpoch === reservation.epoch
      && before.originalGuardNotOverridden === true && before.nativeReady === false, "Worker ledger epoch/guard identity changed.");
    const afterExists = workerNames.includes(`${id}-after.json`);
    if (firstBegin) {
      need(afterExists, "First worker begin must have its original completed after-entry.");
      const after = (await r.read(path.join(root, `${id}-after.json`))).value(); // begin result is engineering metadata only
      need(after.action === "begin" && (after.req ?? null) === null && after.originalMethod === "beginEpoch"
        && after.originalResult?.epoch === reservation.epoch && after.originalResult.takeover === false
        && Array.isArray(after.originalResult.inFlight) && after.originalResult.inFlight.length === 0
        && after.automaticRetry === false && after.nativeReady === false,
      "First previous-epoch snapshot requires the original beginEpoch after-result for this worker epoch.");
    }
    if (ordinal === lastOrdinal) need(decision?.action === "native_author" && decision.req === label && !afterExists
      && before.snapshot.bound === true && before.snapshot.reservationBound === true && before.snapshot.requests?.find(row => row.label === label)?.state === "dispatched"
      && before.snapshot.permit?.req === label && before.snapshot.permit.claimToken === claim.token && samePath(before.snapshot.permit.recordDir ?? "", reservation.recordDir), "Last ledger row must be this reservation's prepare-only attempt without after-entry.");
    else {
      need(afterExists, "Earlier worker operation is unsettled.");
      if (decision?.action === "native_author") { need(decision.req !== label && typeof decision.req === "string", "Cancelled request entered an author earlier."); entered.push(decision.req); }
      else mutationCount++;
    }
  }
  need(workerNames.filter(name => /-before\.json$/.test(name)).length === lastOrdinal
    && workerNames.filter(name => /-after\.json$/.test(name)).length === lastOrdinal - 1
    && entered.length === failed.authorEntries && new Set(entered).size === entered.length
    && mutationCount === failed.originalMutationCalls && mutationCount === transport.originalMutationCalls, "Actual author-entry count must cover only completed earlier ledger rows, never the final prepare.");
  const completions = [];
  for (const earlier of entered) {
    const row = await r.read(canonical(run, earlier, "codex-launch/completion.json")), completion = row.value();
    need(completion.closeConfirmed === true && completion.cleanupConfirmed === true && completion.logsComplete === true
      && completion.remainingOwned?.length === 0 && completion.unverifiedDescendantPids?.length === 0 && completion.cleanupErrors?.length === 0,
    "Every actual earlier author must have exact confirmed completion and descendant cleanup."); completions.push(row.ref);
  }
  const profile = await r.read(evidenceRefs.reservationProfileRef.file, evidenceRefs.reservationProfileRef);
  need(profile.ref.sha256 === reservation.profileSha256, "Original reservation profile changed.");
  const idle = result.idleSleepGuard;
  need(idle?.requestAccepted === true && idle.clearConfirmed === true && idle.closed === true && idle.code === 0 && idle.exitSignal === null
    && idle.parentPid === capture.pid && idle.flags === 0x80000001 && idle.clearFlags === 0x80000000
    && idle.displayRequired === false && idle.awayModeRequired === false, "Owned idle guard must have cleared and closed.");
  await proofReadWindow(evidenceRefs.historicalFailureRefs, async ref => { await r.readOpaque(ref.file, ref); }); // opaque bytes only
  const beforeMeta = (await r.read(evidenceRefs.beforeStop.metaRef.file, evidenceRefs.beforeStop.metaRef)).value();
  const state = (await r.read(evidenceRefs.beforeStop.stateRef.file, evidenceRefs.beforeStop.stateRef)).value();
  const control = (await r.read(evidenceRefs.beforeStop.controlRef.file, evidenceRefs.beforeStop.controlRef)).value();
  need(beforeMeta.callId === engine.callId && beforeMeta.stageId === engine.stageId && beforeMeta.status === "sent" && !beforeMeta.receipt && !beforeMeta.resolution
    && beforeMeta.history?.length === 2 && equal(beforeMeta.history.map(row => row.status), ["prepared", "sent"])
    && state.openCall?.callId === engine.callId && state.openCall.stageId === engine.stageId && state.position?.stageId === engine.stageId
    && state.machine?.kind === "executing" && state.machine.activity === "model_call" && control.modelId === run.config.relayModel
    && [null, "pause"].includes(control.request ?? null) && control.auto === true && control.requestLimit === auth.budget.maxRequests,
  "Original before-Stop call/state/control snapshots must bind this still-open sent call.");
  return { enteredLabels: entered, actualAuthorEntries: entered.length, originalMutationCalls: mutationCount, ledger, completions,
    workerIdentity: cleanup.worker, coordinatorIdentity: cleanup.coordinator, cleanupRef: evidenceRefs.cleanupRef,
    preparedOnly: true, noTakeEntryOrAuthorLaunch: true, ephemeralPermitReusable: false, beforeMeta, workerNames, workerRoot: root };
}
async function capture(...args) {
  // Ends before any registration/write; nested read-only captures borrow this owner.
  return withOpaqueRefScope(() => captureProof(...args));
}
async function captureProof(run, label, authorizationRef, evidenceRefs, { candidate = null, recovery = null } = {}) {
  need(/^req-\d{4,}$/.test(label) && run.config.authorChannel === CODEX_CHANNEL, "Exact Codex request required.");
  const r = reader(), runRef = await chainBound(run, r), request = run.requests.get(label);
  need(["dispatched", "closed"].includes(request?.state) && request.claims === 1 && request.abandoned?.length === 0, "Exactly one retained reserved claim, without abandonment or redispatch, required.");
  const records = run.chain.filter(row => row.req === label), transitions = records.filter(row => row.kind === "transition"), [intake, dispatch] = transitions;
  need(transitions.length >= 2 && transitions.length <= 3 && intake?.from === null && intake.to === "queued" && dispatch.from === "queued" && dispatch.to === "dispatched"
    && records.every(row => row.kind === "transition" || row.kind === "recovery" && ["codex_launch_reserved", ACTION].includes(row.action)), "No unclassified recovery or authored lifecycle is permitted.");
  const reservedRows = records.filter(row => row.action === "codex_launch_reserved"); need(reservedRows.length === 1, "Exactly one original chained launch reservation required.");
  const folder = path.join(run.dir, "state", label), stateNames = await names(folder), base = ["identity.json", "packet-manifest.json", "request.txt", "dispatch.claim.json", "codex.launch.claim.json"];
  need(base.every(name => stateNames.includes(name)) && stateNames.every(name => base.includes(name) || name === META_NOW_NAME || candidate && name === RECORD_NAME || name === "closed.json"), "Launch/stdout/native/partial/answer/unknown state artifact forbids recovery.");
  const identityRow = await r.read(path.join(folder, "identity.json")), identity = identityRow.value(), engine = { ...identity.engine, label };
  need(identity.label === label && /^lw-[a-f0-9-]{36}$/.test(engine.taskId ?? "") && /^call-[a-f0-9-]{36}$/.test(engine.callId ?? "")
    && engine.modelId === run.config.relayModel && identity.modelIdentity?.truthful === true && digest(identity.prompt?.sha256)
    && intake.evidence?.[key(label, "identity.json")] === identityRow.ref.sha256, "Exact original task/call/model identity required.");
  const requestRow = await r.read(path.join(folder, "request.txt")); need(requestRow.ref.sha256 === identity.prompt.sha256 && intake.evidence?.[key(label, "request.txt")] === requestRow.ref.sha256, "Original request changed.");
  const manifestRow = await r.read(path.join(folder, "packet-manifest.json")), manifest = manifestRow.value(), packetRoot = path.join(run.config.packetsRoot ?? path.join(run.dir, "packets"), label);
  need(manifestRow.ref.sha256 === intake.evidence?.[key(label, "packet-manifest.json")] && object(manifest.files) && samePath(manifest.packetDir, packetRoot)
    && equal(await packetNames(packetRoot), Object.keys(manifest.files).sort()), "Original packet inventory changed.");
  await proofReadWindow(Object.entries(manifest.files), async ([name, pin]) => {
    need(!name.includes("\\") && name.split("/").every(part => part && part !== "." && part !== ".."), "Unsafe packet entry.");
    const file = path.join(packetRoot, ...name.split("/")); need(within(packetRoot, file), "Packet escapes root.");
    const row = await r.readOpaque(file); need(row.ref.sha256 === pin.sha256 && (pin.bytes === undefined || pin.bytes === row.ref.bytes), "Original opaque packet bytes changed.");
  });
  const claimRow = await r.read(path.join(folder, "dispatch.claim.json")), claim = claimRow.value(), reservationRow = await r.read(path.join(folder, "codex.launch.claim.json")), reservation = reservationRow.value();
  need(claim.schemaVersion === "lightweight-blind-claim-v1" && claim.label === label && claim.authorChannel === CODEX_CHANNEL && claim.epoch === dispatch.epoch
    && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(claim.token ?? "")
    && claim.prompt === CODEX_SPAWN && claim.promptSha256 === sha256(CODEX_SPAWN) && samePath(claim.packetDir, packetRoot)
    && samePath(claim.manifestFile, path.join(folder, "packet-manifest.json")) && claim.packetAtClaim?.intact === true && claim.packetAtClaim.files === Object.keys(manifest.files).length
    && iso(claim.claimedAt) && dispatch.evidence?.[key(label, "dispatch.claim.json")] === claimRow.ref.sha256
    && reservation.schemaVersion === "lightweight-codex-launch-claim-v1" && reservation.req === label && reservation.claimToken === claim.token
    && reservation.epoch === claim.epoch && samePath(reservation.recordDir, path.join(folder, "codex-launch")) && reservation.promptSha256 === claim.promptSha256
    && digest(reservation.profileSha256) && iso(reservation.reservedAt) && time(reservation.reservedAt) >= time(claim.claimedAt)
    && reservedRows[0].seq > dispatch.seq && reservedRows[0].epoch === reservation.epoch
    && reservedRows[0].evidence?.[key(label, "codex.launch.claim.json")] === reservationRow.ref.sha256, "Claim/reservation token, profile, packet, chain and epoch must remain exact.");
  const callRoot = path.join(run.config.tasksRoot, engine.taskId, "calls", engine.callId), callNames = await names(callRoot);
  need(equal(callNames, ["inputs.json", "meta.json", "request.md"]), "Original engine call has answer/partial/stdout/unknown evidence.");
  need((await r.read(path.join(callRoot, "request.md"))).ref.sha256 === identity.prompt.sha256, "Original engine request changed."); await r.read(path.join(callRoot, "inputs.json"));
  const metaRow = await r.read(path.join(callRoot, "meta.json")), current = metaRow.value(); let snapshot = current, metaBytes = metaRow.raw;
  if (candidate) { const row = await r.read(canonical(run, label, META_NOW_NAME), candidate.metaSnapshot); snapshot = row.value(); metaBytes = row.raw; }
  else if (stateNames.includes(META_NOW_NAME)) need((await r.read(canonical(run, label, META_NOW_NAME))).raw.equals(metaBytes), "Pending snapshot changed.");
  need(snapshot.callId === engine.callId && snapshot.stageId === engine.stageId && (snapshot.taskId === undefined || snapshot.taskId === engine.taskId)
    && snapshot.status === "sent_after_stop" && snapshot.model?.id === run.config.relayModel && snapshot.channel === (engine.channel ?? "api")
    && !snapshot.receipt && !snapshot.resolution && !["answer", "response", "partial", "published"].some(name => Object.hasOwn(snapshot, name))
    && snapshot.history?.length === 3 && equal(snapshot.history.map(row => row.status), ["prepared", "sent", "sent_after_stop"])
    && snapshot.history.every(row => iso(row.at)) && time(snapshot.preparedAt) === time(snapshot.history[0].at), "Exact unanswered Stop metadata sequence required.");
  await r.read(path.join(run.config.tasksRoot, engine.taskId, "run/events.jsonl"));
  const lines = await taskEventLines(run.config.tasksRoot, engine.taskId), stops = [];
  for (const row of run.chain.filter(row => row.seq > reservedRows[0].seq && (!candidate || row.seq <= candidate.historyPrefix.count))) {
    const proof = await controlProof(run, row, engine, "stop", lines);
    if (proof && time(snapshot.history[2].at) >= time(proof.requestedAt) && time(snapshot.history[2].at) <= time(proof.respondedAt)) stops.push(proof);
  }
  need(stops.length === 1, "One fresh accepted chained Stop must cancel this exact reserved call.");
  need(iso(snapshot.endedAt) && time(snapshot.endedAt) >= time(stops[0].requestedAt) && time(snapshot.endedAt) <= time(snapshot.history[2].at), "Original Stop endedAt must be bounded by the accepted Stop and its appended history item.");
  await r.read(path.join(run.dir, ...stops[0].intent.split("/")));
  const auth = await authorizationOf(run, label, engine, authorizationRef, evidenceRefs, r, recovery !== null);
  need(auth.config.metadata.releaseFingerprint === snapshot.releaseFingerprint && time(auth.a.authorizedAt) >= time(stops[0].respondedAt), "Authorization/release must bind this fresh cancellation.");
  const engineering = await engineeringProof(run, label, engine, claim, reservation, evidenceRefs, auth, stops[0], r);
  const stripped = { ...snapshot }; delete stripped.endedAt; stripped.status = "sent"; stripped.history = stripped.history.slice(0, 2);
  if (!Object.hasOwn(engineering.beforeMeta, "outcomeDetail") && Object.hasOwn(snapshot, "outcomeDetail")) {
    need(snapshot.outcomeDetail === STANDARD_STOP_OUTCOME_DETAIL, "Only the engine's exact standard in-flight user-Stop outcome detail may be added.");
    delete stripped.outcomeDetail;
  }
  need(equal(stripped, engineering.beforeMeta) && time(snapshot.history[0].at) <= time(snapshot.history[1].at) && time(snapshot.history[1].at) <= time(snapshot.history[2].at), "Current Stop must be the sole change from the pinned original call metadata.");
  let resolution = null;
  if (!recovery) {
    const taskRoot = path.join(run.config.tasksRoot, engine.taskId), state = (await r.read(path.join(taskRoot, "run/state.json"))).value(), control = (await r.read(path.join(taskRoot, "control.json"))).value();
    need(control.request === "stop" && control.auto === false && control.modelId === run.config.relayModel && control.requestLimit === auth.budget.maxRequests
      && state.machine?.kind === "waiting_user" && state.machine.reason === "user_stopped"
      && state.openCall?.callId === engine.callId && state.openCall.stageId === engine.stageId, "Current original engine must still be explicitly stopped on the cancelled call.");
  }
  if (!metaRow.raw.equals(metaBytes)) {
    const unchanged = { ...current }; delete unchanged.resolution;
    need(equal(unchanged, snapshot) && exact(current.resolution, ["exit", "at"]) && current.resolution.exit === "retry_after_check" && recovery, "Only one later explicit retry resolution may advance the old metadata.");
    const matches = [];
    for (const row of run.chain.filter(row => row.seq > recovery.seq && row.control?.action === "exit")) {
      const exit = await controlProof(run, row, engine, "exit", lines);
      if (exit && time(exit.event.at) <= time(current.resolution.at) && time(current.resolution.at) <= time(exit.respondedAt) && time(current.resolution.at) >= time(recovery.at)) {
        const successor = await retrySuccessorEvidence(run, engine, snapshot, current, exit);
        need(successor && time(successor.preparedAt) >= time(recovery.at), "A unique fresh successor must be created after dedicated registration.");
        await r.read(path.join(run.dir, ...exit.intent.split("/"))); matches.push({ ...exit, exit: "retry_after_check", at: current.resolution.at, successor });
      }
    }
    need(matches.length === 1, "Exactly one post-registration retry successor required."); resolution = matches[0];
    const calls = await fs.readdir(path.join(run.config.tasksRoot, engine.taskId, "calls"), { withFileTypes: true }); let competing = 0;
    for (const call of calls) {
      need(call.isDirectory() && /^call-[a-f0-9-]{36}$/.test(call.name), "Unknown call inventory prevents successor uniqueness proof.");
      if (call.name === engine.callId) continue;
      const meta = (await r.read(path.join(run.config.tasksRoot, engine.taskId, "calls", call.name, "meta.json"))).value();
      if (meta.stageId === engine.stageId && time(meta.preparedAt) >= time(recovery.at) && time(meta.preparedAt) <= time(resolution.successor.preparedAt)) competing++;
    }
    need(competing === 1, "Ambiguous fresh same-stage successor.");
  }
  const relayId = String(identity.relay?.id ?? ""); need(/^\d+$/.test(relayId), "Exact original relay identity required.");
  const relayClean = async () => { for (const name of ["done", "outbox"]) need(!(await fs.readdir(path.join(run.config.relayRuntime, name))).some(file => new RegExp(`(?:^|[.-])resp-${relayId}(?:[.-]|$)`).test(file)), "Relay final/partial/hidden publication exists."); };
  await relayClean();
  const prefixCount = candidate?.historyPrefix.count ?? run.chain.length, prefixHash = prefixCount ? run.chain[prefixCount - 1]?.sha256 : runRef.sha256;
  need(Number.isSafeInteger(prefixCount) && prefixCount >= stops[0].seq && prefixHash === (candidate?.historyPrefix.lastSha256 ?? run.lastSha256), "Original whole history prefix changed.");
  const prefix = run.chain.slice(0, prefixCount), accounting = { intakenRequests: new Set(prefix.filter(row => row.kind === "transition").map(row => row.req)).size,
    originalEpochs: prefix.filter(row => row.kind === "epoch").length, originalRequestRemainsUnansweredAndCharged: true, retainedClaims: 1, resetsRequestEpochLimits: false };
  const proof = { classification: CLASSIFICATION, from: "dispatched", noAuthorLaunchAnswerPublication: true, requestSha256: identity.prompt.sha256,
    originalClaimRetained: true, reservationConsumedForRetry: false, ephemeralPermitReusable: false,
    engineCall: { taskId: engine.taskId, callId: engine.callId, stageId: engine.stageId, status: snapshot.status, metaSha256: sha256(metaBytes) },
    operator: { stop: stops[0] }, engineering: { enteredLabels: engineering.enteredLabels, actualAuthorEntries: engineering.actualAuthorEntries,
      originalMutationCalls: engineering.originalMutationCalls, ledger: engineering.ledger, completions: engineering.completions, workerIdentity: engineering.workerIdentity,
      coordinatorIdentity: engineering.coordinatorIdentity, cleanupRef: engineering.cleanupRef, preparedOnly: true, noTakeEntryOrAuthorLaunch: true } };
  let originalClose = null;
  if (request.state === "closed" && (!recovery || transitions[2]?.seq < recovery.seq)) {
    const row = await r.read(canonical(run, label, "closed.json"));
    originalClose = { seq: transitions[2].seq, chainSha256: transitions[2].sha256, reference: row.ref, acceptanceLost: row.value().acceptanceLost };
  }
  const record = { schemaVersion: RESERVED_UNSTARTED_SCHEMA, label, preparedAt: candidate?.preparedAt ?? new Date().toISOString(), run: runRef, identity: identityRow.ref,
    intake: { seq: intake.seq, chainSha256: intake.sha256 }, dispatch: { seq: dispatch.seq, chainSha256: dispatch.sha256, reference: claimRow.ref },
    reservation: { seq: reservedRows[0].seq, chainSha256: reservedRows[0].sha256, reference: reservationRow.ref }, originalClose,
    historyPrefix: { count: prefixCount, lastSha256: prefixHash }, authorizationRef, evidenceRefs,
    metaSnapshot: { file: canonical(run, label, META_NOW_NAME), bytes: metaBytes.length, sha256: sha256(metaBytes) }, proof, budget: auth.budget, accounting,
    passedUnattended: false, authorMutationAuthorized: false, providerOutcomeUnknown: true };
  need(iso(record.preparedAt) && time(record.preparedAt) >= time(auth.a.authorizedAt) && time(record.preparedAt) <= Date.now() && time(record.preparedAt) < time(auth.budget.deadlineAt), "Registration time is outside explicit added time.");
  if (candidate) need(exact(candidate, RECORD_KEYS) && equal(candidate, record), "Candidate changed proof, failure, evidence, budget or accounting.");
  if (stateNames.includes(RECORD_NAME)) need(equal((await r.read(canonical(run, label, RECORD_NAME))).value(), record), "Canonical immutable recovery record changed.");
  let originalAcceptanceLost = null;
  if (request.state === "closed") {
    const closedRow = transitions[2], closedRead = await r.read(canonical(run, label, "closed.json")), close = closedRead.value();
    need(closedRow?.from === "dispatched" && closedRow.to === "closed" && close.label === label && close.from === "dispatched" && close.authorCopies?.length === 0
      && close.acceptanceLost?.lost === true && close.acceptanceLost.reasons?.length > 0 && close.acceptanceLost.reasons.some(row => row.code === "codex_closed_unsupported")
      && closedRow.evidence?.[key(label, "closed.json")] === closedRead.ref.sha256 && iso(close.closedAt) && time(close.closedAt) >= time(stops[0].respondedAt), "Original failed close must remain charged and failed.");
    if (recovery && closedRow.seq > recovery.seq) need(close.reservedUnstartedContinuation?.file === key(label, RECORD_NAME)
      && close.reservedUnstartedContinuation.sha256 === recovery.continuation.sha256 && time(close.closedAt) >= time(recovery.at), "Later failed close must bind dedicated registration.");
    originalAcceptanceLost = close.acceptanceLost;
  } else {
    need(transitions.length === 2, "Dispatched original must have no close transition.");
    if (stateNames.includes("closed.json")) {
      const close = (await r.read(canonical(run, label, "closed.json"))).value();
      need(close.label === label && close.from === "dispatched" && close.authorCopies?.length === 0 && close.acceptanceLost?.lost === true
        && Array.isArray(close.acceptanceLost.reasons) && close.acceptanceLost.reasons.some(row => row.code === "codex_closed_unsupported")
        && iso(close.closedAt) && time(close.closedAt) >= time(stops[0].respondedAt) && typeof close.reason === "string" && close.reason.trim().length > 0,
      "Unchained partial close must retain the exact unsupported failure; it is not a completed close.");
    }
  }
  await r.end(); await relayClean();
  need(equal(await names(folder), stateNames) && equal(await names(callRoot), callNames) && equal(await names(engineering.workerRoot), engineering.workerNames)
    && equal(await packetNames(packetRoot), Object.keys(manifest.files).sort())
    && equal(await names(path.join(run.dir, "chain")), run.chain.map(row => row.file).sort()) && equal(await names(path.join(run.dir, "heads")), run.chain.map(row => row.file).sort()), "Evidence inventories changed during replay.");
  need(recovery || time(auth.budget.deadlineAt) > Date.now(), "Explicit additional-time deadline expired during preparation.");
  return { eligibleContinuationOnly: true, label, classification: CLASSIFICATION, passedUnattended: false, authorMutationAuthorized: false, providerOutcomeUnknown: true,
    originalAcceptanceLost, originalDeadlineExpired: time(auth.budget.originalDeadlineAt) <= Date.now(), continuationDeadlineExpired: time(auth.budget.deadlineAt) <= Date.now(),
    budget: auth.budget, proof, resumedContinuation: { resumed: resolution !== null, resolution }, record, metaBytes, authorizationRef };
}

/** Prepare only; the host owns its exclusive lock, immutable writes and appended chain. */
export async function prepareReservedUnstartedContinuation(run, { label, authorizationRef, evidenceRefs } = {}) {
  need(!run.chain.some(row => row.req === label && row.action === ACTION), "Registered recovery must replay, never prepare again.");
  let pending = null;
  try { pending = json(await readRegular(canonical(run, label, RECORD_NAME))); } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (pending) { need(equal(pending.authorizationRef, authorizationRef) && equal(pending.evidenceRefs, evidenceRefs), "Pending immutable authorization/evidence changed."); return validateReservedUnstartedContinuationCandidate(run, pending); }
  return capture(run, label, authorizationRef, evidenceRefs);
}
export async function validateReservedUnstartedContinuationCandidate(run, record, { metaBytes = null } = {}) {
  need(exact(record, RECORD_KEYS) && record.historyPrefix?.count === run.chain.length && record.historyPrefix.lastSha256 === run.lastSha256
    && !run.chain.some(row => row.req === record.label && row.action === ACTION), "Candidate must bind exact current pre-registration prefix.");
  const current = await readRegular(path.join(run.config.tasksRoot, record.proof?.engineCall?.taskId ?? "", "calls", record.proof?.engineCall?.callId ?? "", "meta.json"));
  need(sha256(current) === record.metaSnapshot?.sha256 && current.length === record.metaSnapshot.bytes && (metaBytes === null || Buffer.isBuffer(metaBytes) && metaBytes.equals(current)), "Pending metadata advanced or bytes differ.");
  const snapshotExists = await fs.lstat(canonical(run, record.label, META_NOW_NAME)).then(() => true, error => { if (error.code === "ENOENT") return false; throw error; });
  const result = await capture(run, record.label, record.authorizationRef, record.evidenceRefs, snapshotExists ? { candidate: record } : {});
  need(equal({ ...result.record, preparedAt: record.preparedAt }, record) && iso(record.preparedAt)
    && time(record.preparedAt) >= time(result.budget.authorizedAt) && time(record.preparedAt) <= Date.now()
    && time(record.preparedAt) < time(result.budget.deadlineAt), "Candidate differs from fresh original evidence."); return { ...result, record };
}
/** Immutable bytes and append specification only. This does not write or authorize an author. */
export function reservedUnstartedRegistrationOf(prepared) {
  need(prepared?.eligibleContinuationOnly === true && exact(prepared.record, RECORD_KEYS) && Buffer.isBuffer(prepared.metaBytes)
    && sha256(prepared.metaBytes) === prepared.record.metaSnapshot.sha256 && prepared.metaBytes.length === prepared.record.metaSnapshot.bytes, "Validated preparation with exact snapshot required.");
  const label = prepared.record.label, recordBytes = Buffer.from(JSON.stringify(prepared.record, null, 2) + "\n"), recordKey = key(label, RECORD_NAME), metaKey = key(label, META_NOW_NAME);
  return { recordBytes, metaBytes: prepared.metaBytes, recovery: { kind: "recovery", action: ACTION, req: label,
    continuation: { file: recordKey, sha256: sha256(recordBytes) }, evidence: { [recordKey]: sha256(recordBytes), [metaKey]: prepared.record.metaSnapshot.sha256 } }, authorMutationAuthorized: false };
}
export async function replayReservedUnstartedContinuation(run, label) {
  try {
    const rows = run.chain.filter(row => row.req === label && row.action === ACTION); need(rows.length === 1, "Exactly one dedicated appended recovery required.");
    const recovery = rows[0], recordKey = key(label, RECORD_NAME), metaKey = key(label, META_NOW_NAME), raw = await readRegular(canonical(run, label, RECORD_NAME)), record = json(raw);
    need(recovery.kind === "recovery" && recovery.continuation?.file === recordKey && recovery.continuation.sha256 === sha256(raw)
      && recovery.evidence?.[recordKey] === sha256(raw) && recovery.evidence?.[metaKey] === record.metaSnapshot?.sha256 && exact(record, RECORD_KEYS)
      && record.label === label && record.historyPrefix.count + 1 === recovery.seq && record.historyPrefix.lastSha256 === recovery.previousSha256
      && iso(recovery.at) && time(recovery.at) >= time(record.preparedAt) && time(recovery.at) < time(record.budget?.deadlineAt), "Dedicated record is not pinned to its exact original chain prefix and authorized registration deadline.");
    const result = await capture(run, label, record.authorizationRef, record.evidenceRefs, { candidate: record, recovery });
    const output = { ...result }; delete output.metaBytes;
    return { ...output, problems: [], recordRef: { file: canonical(run, label, RECORD_NAME), bytes: raw.length, sha256: sha256(raw) } };
  } catch (error) { return { eligibleContinuationOnly: false, label, passedUnattended: false, authorMutationAuthorized: false, problems: [`${error.code ?? error.name}: ${error.message}`] }; }
}
