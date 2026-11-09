// Engineering-only paused, claimed+reserved request whose author never started, followed by transport expiry.
// No I/O at import, task/control/model mutation, revived claim, or author permit.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { ensure, readRegular, samePath, sha256, within } from './common.mjs';
import { CODEX_CHANNEL, CODEX_SPAWN } from './codexChannel.mjs';
import { taskEventLines } from './operatorEvents.mjs';
import { controlProof, retrySuccessorEvidence } from './safeQueuedCancellation.mjs';
import { replayNoAuthorTransportContinuation } from './noAuthorTransportContinuation.mjs';
import { replayReservedUnstartedContinuation } from './reservedUnstartedContinuation.mjs';
import { proofReadWindow } from './proofReadWindow.mjs';
import { plainPathWindow } from './plainPathWindow.mjs';
import { plainPathBatch } from './plainPathBatch.mjs';
import { readRegularBound } from './readRegularBound.mjs';
import { withOpaqueRefScope, observeOpaqueScopeJob, opaqueRefDigest, sameOpaqueRefFace, markOpaqueScopeFailed } from './opaqueRefScope.mjs';

export const PAUSED_RESERVED_TRANSPORT_SCHEMA = 'lightweight-codex-paused-reserved-transport-continuation-v1';
export const AUTHORIZATION_SCHEMA = 'lightweight-codex-paused-reserved-transport-authorization-v1';
export const CLEANUP_SCHEMA = 'lightweight-paused-reserved-transport-cleanup-v1';
export const RELAY_SCHEMA = 'lightweight-paused-reserved-transport-relay-v1';
export const CLASSIFICATION = 'paused_reserved_author_never_started_transport_expired';
export const SUBTYPE = 'claimed_reserved_unstarted';
export const ACTION = 'codex_paused_reserved_transport_continuation';
export const RECORD_NAME = 'paused-reserved-transport-continuation.json';
export const META_NOW_NAME = 'paused-reserved-transport-continuation.meta-now.json';
export const EVIDENCE_KEYS = Object.freeze(['supervisorResultRef', 'supervisorCaptureRef', 'supervisorStartRef', 'workerBeforeRef', 'workerLedgerRefs', 'cleanupRef', 'relayStatusRef', 'preRetry', 'authorCompletionRefs', 'historicalFailureRefs', 'reservationProfileRef', 'pauseCheckpointRef', 'pauseSnapshot']);
export const AUTHORIZATION_KEYS = Object.freeze(['schemaVersion', 'source', 'authorized', 'intent', 'verbatimUserReply', 'authorizedAt', 'recordedAt', 'run', 'label', 'taskId', 'callId', 'nativeRunId', 'originalConfigRef', 'originalOriginRef', 'directUserAuthorityRef', 'continuationPermissionRef', 'timeExtensionRef', 'evidenceRefs', 'nonterminalScope', 'resetRequestEpochLimits', 'noStoppedCoordinatorReuse', 'noAdditionalTimeGranted', 'passedUnattended', 'originalAuthorizedAt', 'resumptionAuthorityRef']);
const CODE = 'PAUSED_RESERVED_TRANSPORT_CONTINUATION_INVALID';
const need = (value, why) => ensure(value, CODE, why);
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v, keys) => object(v) && equal(Object.keys(v).sort(), [...keys].sort());
const iso = v => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const time = v => iso(v) ? Date.parse(v) : NaN;
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const refValid = v => exact(v, ['file', 'bytes', 'sha256']) && path.isAbsolute(v.file ?? '') && Number.isSafeInteger(v.bytes) && v.bytes > 0 && digest(v.sha256);
const json = raw => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw).replace(/^\uFEFF/, ''));
const canonical = (run, label, name) => path.join(run.dir, 'state', label, name);
const key = (label, name) => `state/${label}/${name}`;
const recordKeys = ['schemaVersion', 'label', 'preparedAt', 'run', 'identity', 'intake', 'dispatch', 'reservation', 'originalClose', 'historyPrefix', 'authorizationRef', 'evidenceRefs', 'metaSnapshot', 'proof', 'budget', 'accounting', 'passedUnattended', 'authorMutationAuthorized', 'providerOutcomeUnknown'];
async function plain(file) {
  await plainPathBatch(file, { need, samePath, message: 'Redirected evidence path.' });
}
function reader() {
  const seen = new Map();
  let paths = plainPathWindow({ need, samePath });
  const read = async (file, pin = null, internalEmpty = false) => {
    need(path.isAbsolute(file), 'Absolute evidence required.'); await paths.check(file);
    const before = await fs.lstat(file, { bigint: true }); need(before.isFile() && before.nlink === 1n, 'Single-link regular evidence required.');
    const raw = await readRegular(file), after = await fs.lstat(file, { bigint: true });
    need(before.dev === after.dev && before.ino === after.ino && before.size === after.size && before.mtimeNs === after.mtimeNs && raw.length === Number(after.size), 'Evidence changed while read.');
    const ref = { file: path.resolve(file), bytes: raw.length, sha256: sha256(raw) };
    if (pin) need((refValid(pin) || internalEmpty && exact(pin, ['file', 'bytes', 'sha256']) && pin.bytes === 0 && path.isAbsolute(pin.file) && digest(pin.sha256)) && equal(ref, { ...pin, file: path.resolve(pin.file) }), 'Pinned evidence changed.');
    const fact = { ...ref, dev: after.dev, ino: after.ino }, old = seen.get(ref.file);
    need(!old || old.file === fact.file && old.bytes === fact.bytes && old.sha256 === fact.sha256 && old.dev === fact.dev && old.ino === fact.ino, 'Evidence drift in proof window.'); seen.set(ref.file, fact);
    return { raw, ref, value: () => json(raw) };
  };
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
    if (pin) need(refValid(pin) && equal(ref, { ...pin, file: path.resolve(pin.file) }), 'Pinned evidence changed.');
    const fact = { ...ref, dev: after.dev, ino: after.ino }, old = seen.get(ref.file);
    need(!old || old.file === fact.file && old.bytes === fact.bytes && old.sha256 === fact.sha256 && old.dev === fact.dev && old.ino === fact.ino, 'Evidence drift in proof window.'); seen.set(ref.file, fact);
    return { ref }; // No raw bytes, JSON parser, permission or scientific verdict.
  });
  return { read, readOpaque, end: async () => {
    try {
      await proofReadWindow([...seen.values()], v => read(v.file, { file: v.file, bytes: v.bytes, sha256: v.sha256 }, true));
      await paths.end();
      // The historical reader's end is a repeatable fence, not disposal. A later
      // relay read starts with fresh path observations; all byte pins remain.
      paths = plainPathWindow({ need, samePath });
    } catch (error) { markOpaqueScopeFailed(error); throw error; }
  } };
}
async function names(dir) { await plain(dir); const rows = await fs.readdir(dir, { withFileTypes: true }); need(rows.every(v => v.isFile()), 'Unknown directory/nonregular evidence.'); return rows.map(v => v.name).sort(); }
async function packetNames(dir, prefix = '') {
  await plain(dir); const out = [];
  for (const v of await fs.readdir(dir, { withFileTypes: true })) { const name = prefix ? `${prefix}/${v.name}` : v.name; if (v.isDirectory() && name === 'parts') out.push(...await packetNames(path.join(dir, v.name), name)); else { need(v.isFile(), 'Unknown packet directory.'); out.push(name); } } return out.sort();
}
async function absent(file) { try { await fs.lstat(file); return false; } catch (e) { if (e.code === 'ENOENT') return true; throw e; } }
async function chainBound(run, r) {
  const root = await r.read(path.join(run.dir, 'run.json')); need(equal(root.value(), run.config) && run.config.chainHeads === true && root.ref.sha256 === run.runSha256, 'Actual anchored run required.');
  const chain = await names(path.join(run.dir, 'chain')), heads = await names(path.join(run.dir, 'heads')); need(equal(chain, heads) && chain.length === run.chain.length, 'Whole chain/head inventory including hidden files required.');
  need(chain.every((name, index) => name === `${String(index + 1).padStart(6, '0')}.json`), 'Contiguous chain files required before bounded reads.');
  const observed = await proofReadWindow(chain, async file => {
    const row = await r.read(path.join(run.dir, 'chain', file)), head = await r.read(path.join(run.dir, 'heads', file));
    for (const [name, hash] of Object.entries(row.value().evidence ?? {})) {
      need(!name.includes('\\') && name.split('/').every(v => v && v !== '.' && v !== '..'), 'Unsafe chain evidence.');
      const root = name.startsWith('packets/') ? run.config.packetsRoot ?? path.join(run.dir, 'packets') : run.dir;
      const target = path.resolve(root, name.startsWith('packets/') ? name.slice(8) : name); need(within(root, target), 'Unsafe chain evidence.');
      need((await r.readOpaque(target)).ref.sha256 === hash, 'Original chain evidence changed.');
    }
    return { row, head };
  });
  let previous = root.ref.sha256; const requests = new Map(); let epochs = 0;
  for (const [index, supplied] of run.chain.entries()) {
    const file = `${String(index + 1).padStart(6, '0')}.json`, row = observed[index].row, v = row.value();
    need(chain[index] === file && v.seq === index + 1 && v.previousSha256 === previous && equal({ ...v, file, sha256: row.ref.sha256 }, supplied), 'Caller chain differs from actual bytes.');
    const h = observed[index].head.value(); need(h.schemaVersion === 'lightweight-blind-chain-head-v1' && h.seq === v.seq && h.sha256 === row.ref.sha256, 'Actual anchor differs.');
    if (v.kind === 'transition') { const old = requests.get(v.req) ?? { state: null, claims: 0 }; need(v.from === old.state, 'Transition prefix differs.'); old.state = v.to; if (v.to === 'dispatched') old.claims++; requests.set(v.req, old); }
    else if (v.kind === 'epoch') epochs++;
    else if (v.action === 'redispatch' && requests.has(v.req)) requests.get(v.req).claims++;
    previous = row.ref.sha256;
  }
  need(previous === run.lastSha256 && requests.size === run.requests.size && epochs === run.epochs.length, 'Accounting differs.');
  for (const [label, v] of requests) need(run.requests.get(label)?.state === v.state && run.requests.get(label)?.claims === v.claims, 'Request/claim counts differ.'); return root.ref;
}
const extensionKeys = ['schemaVersion', 'source', 'authorized', 'authorizedAt', 'verbatimUserReply', 'scope', 'taskId', 'nativeRunId', 'runRef', 'baseConfigRef', 'baseOriginRef', 'originalDeadlineAt', 'additionalTimeMs', 'newDeadlineAt', 'resetQuotas', 'reuseStoppedCoordinator', 'newScientificTask', 'passedUnattended'];
async function extensionOf(ref, expected, r) {
  const v = (await r.read(ref.file, ref)).value();
  need(exact(v, extensionKeys) && v.schemaVersion === 'native-user-time-extension-v1' && v.source === 'direct-user' && v.authorized === true && v.scope === 'same-task-until-terminal'
    && equal(v.runRef, expected.run) && equal(v.baseConfigRef, expected.baseConfigRef) && equal(v.baseOriginRef, expected.baseOriginRef) && v.taskId === expected.taskId && v.nativeRunId === expected.nativeRunId
    && v.originalDeadlineAt === expected.origin.deadlineAt && typeof v.verbatimUserReply === 'string' && v.verbatimUserReply.trim().length > 0 && v.verbatimUserReply.length <= 4096
    && iso(v.authorizedAt) && time(v.authorizedAt) >= time(expected.origin.startedAt) && time(v.authorizedAt) <= Date.now() && iso(v.newDeadlineAt)
    && Number.isSafeInteger(v.additionalTimeMs) && v.additionalTimeMs > 0 && v.additionalTimeMs <= 86400000
    && time(v.newDeadlineAt) === Math.max(time(v.authorizedAt), time(v.originalDeadlineAt)) + v.additionalTimeMs
    && v.resetQuotas === false && v.reuseStoppedCoordinator === false && v.newScientificTask === false && v.passedUnattended === false, 'Exact additive same-task time authority required.'); return v;
}

async function authorizationOf(run, label, engine, authorizationRef, evidenceRefs, r, historical, candidate = null) {
  const roots = [run.dir, run.config.tasksRoot, run.config.relayRuntime, run.config.packetsRoot].filter(Boolean);
  need(refValid(authorizationRef) && !roots.some(root => within(root, authorizationRef.file)), 'External explicit authority required.');
  const a = candidate ?? (await r.read(authorizationRef.file, authorizationRef)).value();
  if (candidate) { const raw = Buffer.from(JSON.stringify(a, null, 2) + '\n'); need(raw.length === authorizationRef.bytes && sha256(raw) === authorizationRef.sha256, 'Prospective authority bytes differ.'); }
  need(exact(a, AUTHORIZATION_KEYS) && a.schemaVersion === AUTHORIZATION_SCHEMA && a.source === 'direct-user' && a.authorized === true
    && a.intent === 'continue_same_task_after_paused_reserved_transport_expiry' && a.verbatimUserReply === '继续跑到最后'
    && a.nonterminalScope === true && a.resetRequestEpochLimits === false && a.noStoppedCoordinatorReuse === true
    && a.noAdditionalTimeGranted === true && a.passedUnattended === false && a.label === label
    && a.taskId === engine.taskId && a.callId === engine.callId && equal(a.evidenceRefs, evidenceRefs)
    && iso(a.originalAuthorizedAt) && iso(a.authorizedAt) && iso(a.recordedAt) && time(a.authorizedAt) <= time(a.recordedAt) && time(a.recordedAt) <= Date.now()
    && ['run', 'originalConfigRef', 'originalOriginRef', 'directUserAuthorityRef', 'continuationPermissionRef', 'timeExtensionRef', 'resumptionAuthorityRef'].every(k => refValid(a[k])), 'Exact original direct-user authority required.');
  await r.read(path.join(run.dir, 'run.json'), a.run);
  const c = (await r.read(a.originalConfigRef.file, a.originalConfigRef)).value(), origin = (await r.read(a.originalOriginRef.file, a.originalOriginRef)).value();
  need(path.basename(a.originalConfigRef.file) === 'native-execution-config.json' && samePath(a.originalOriginRef.file, path.join(path.dirname(a.originalConfigRef.file), 'whole-operator-origin.json'))
    && origin.configSha256 === a.originalConfigRef.sha256 && c.nativeRunId === a.nativeRunId && origin.nativeRunId === a.nativeRunId && origin.taskId === engine.taskId && c.taskId === engine.taskId
    && samePath(c.operatorRoot ?? path.dirname(a.originalConfigRef.file), path.dirname(a.originalConfigRef.file))
    && samePath(c.metadata?.runDir ?? '', run.dir) && samePath(c.metadata?.taskRoot ?? '', path.join(run.config.tasksRoot, engine.taskId))
    && equal(c.continuation?.timeExtensionRef, a.timeExtensionRef) && equal(c.continuation?.authorizationRef, a.continuationPermissionRef)
    && refValid(c.continuation?.baseConfigRef) && refValid(c.continuation?.baseOriginRef), 'Original qualified config/origin/permission scope differs.');
  const base = (await r.read(c.continuation.baseConfigRef.file, c.continuation.baseConfigRef)).value(), baseOrigin = (await r.read(c.continuation.baseOriginRef.file, c.continuation.baseOriginRef)).value();
  need(baseOrigin.configSha256 === c.continuation.baseConfigRef.sha256 && baseOrigin.taskId === engine.taskId && baseOrigin.nativeRunId === a.nativeRunId
    && base.taskId === engine.taskId && base.nativeRunId === a.nativeRunId && equal(base.limits, c.limits) && c.limits.taskId === engine.taskId && c.limits.nativeRunId === a.nativeRunId
    && ['maxRequests', 'maxEpochs', 'maxDurationMs'].every(k => Number.isSafeInteger(c.limits[k]) && c.limits[k] > 0)
    && run.requests.size <= c.limits.maxRequests && run.epochs.length <= c.limits.maxEpochs && iso(baseOrigin.startedAt) && iso(baseOrigin.deadlineAt), 'Pinned original finite caps and M30 lineage required.');
  const expected = { run: a.run, baseConfigRef: c.continuation.baseConfigRef, baseOriginRef: c.continuation.baseOriginRef, origin: baseOrigin, taskId: engine.taskId, nativeRunId: a.nativeRunId };
  const extension = await extensionOf(a.timeExtensionRef, expected, r), permission = (await r.read(a.continuationPermissionRef.file, a.continuationPermissionRef)).value();
  const direct = (await r.read(a.directUserAuthorityRef.file, a.directUserAuthorityRef)).value();
  need(extension.authorizedAt === a.originalAuthorizedAt && extension.verbatimUserReply === '继续推进'
    && permission.schemaVersion === 'native-user-continuation-authorization-v1' && permission.authorized === true
    && permission.taskId === engine.taskId && permission.nativeRunId === a.nativeRunId && permission.authorizedAt === a.originalAuthorizedAt && permission.humanReply === extension.verbatimUserReply
    && equal(permission.timeExtensionRef, a.timeExtensionRef) && equal(permission.authorityRef, a.directUserAuthorityRef)
    && equal(permission.baseConfigRef, c.continuation.baseConfigRef) && equal(permission.baseOriginRef, c.continuation.baseOriginRef)
    && equal(permission.originalLimits, c.limits) && samePath(permission.segmentRoot ?? '', path.dirname(a.originalConfigRef.file))
    && permission.resetDeadline === false && permission.resetQuotas === false && permission.reuseStoppedCoordinator === false && permission.newScientificTask === false && permission.passedUnattended === false
    && direct.schemaVersion === 'm36-direct-user-authority-v1' && direct.originalAuthorizedAt === a.originalAuthorizedAt && direct.latestVerbatimUserReply === extension.verbatimUserReply
    && direct.sameTask === true && direct.conversationEventTimeClaimed === false && direct.resetQuotas === false && direct.reuseStoppedCoordinator === false && direct.passedUnattended === false,
    'Existing direct-user permission and exact same time authority must be retained, never recreated or extended.');
  const fresh = (await r.read(a.resumptionAuthorityRef.file, a.resumptionAuthorityRef)).value();
  const freshKeys = ['schemaVersion', 'source', 'authorized', 'intent', 'latestVerbatimUserReply', 'authorizedAt', 'observedAt', 'conversationEventTimeClaimed', 'taskId', 'nativeRunId', 'runRef', 'pauseCheckpointRef', 'pauseAcceptedAt', 'timeExtensionRef', 'originalLimits', 'resetDeadline', 'resetQuotas', 'reuseStoppedCoordinator', 'newScientificTask', 'passedUnattended'];
  need(exact(fresh, freshKeys) && fresh.schemaVersion === 'm38-direct-user-resumption-authority-v1' && fresh.source === 'direct-user' && fresh.authorized === true
    && fresh.intent === 'resume_same_task_until_terminal' && fresh.latestVerbatimUserReply === a.verbatimUserReply
    && fresh.authorizedAt === a.authorizedAt && iso(fresh.observedAt) && time(fresh.observedAt) >= time(fresh.authorizedAt) && time(fresh.observedAt) <= time(a.recordedAt)
    && fresh.conversationEventTimeClaimed === false && fresh.taskId === engine.taskId && fresh.nativeRunId === a.nativeRunId
    && equal(fresh.runRef, a.run) && equal(fresh.pauseCheckpointRef, evidenceRefs.pauseCheckpointRef)
    && iso(fresh.pauseAcceptedAt) && time(fresh.authorizedAt) > time(fresh.pauseAcceptedAt) && equal(fresh.timeExtensionRef, a.timeExtensionRef) && equal(fresh.originalLimits, c.limits)
    && fresh.resetDeadline === false && fresh.resetQuotas === false && fresh.reuseStoppedCoordinator === false && fresh.newScientificTask === false && fresh.passedUnattended === false,
  'Fresh direct Continue must bind the same paused task and unchanged finite window, not retimestamp old permission.');
  need(historical || time(extension.newDeadlineAt) > Date.now(), 'Registration cannot authorize an expired finite segment.');
  return { a, c, origin, fresh, budget: { nativeRunId: a.nativeRunId, taskId: engine.taskId, originalDeadlineAt: baseOrigin.deadlineAt, deadlineAt: extension.newDeadlineAt,
    authorizedAt: a.originalAuthorizedAt, resumptionAuthorizedAt: a.authorizedAt, maxRequests: c.limits.maxRequests, maxEpochs: c.limits.maxEpochs, maxDurationMs: c.limits.maxDurationMs, noAdditionalTimeGranted: true, resetRequestEpochLimits: false, stoppedCoordinatorReusable: false } };
}


const cleanupKeys = ['schemaVersion', 'run', 'configRef', 'supervisorResultRef', 'supervisorCaptureRef', 'supervisorStartRef', 'worker', 'coordinator', 'guard', 'observedAt', 'closed', 'cleanupConfirmed', 'remainingOwned', 'unverifiedPids', 'historicalCleanupRef', 'priorCimRawRef', 'nativeCimRawRef', 'automaticRetry', 'automaticResume'];
function filetimeBirth(v) {
  need(typeof v === 'string' && /^[1-9][0-9]{1,19}$/.test(v), 'Real native FILETIME required.');
  const ms = Number(BigInt(v) / 10000n - 11644473600000n); need(Number.isSafeInteger(ms), 'Invalid native FILETIME.'); return new Date(ms).toISOString();
}
async function historicalBaseline(run, cleanup, r) {
  need(refValid(cleanup.historicalCleanupRef) && refValid(cleanup.priorCimRawRef), 'Pinned original qualified identity absence required.');
  const old = (await r.read(cleanup.historicalCleanupRef.file, cleanup.historicalCleanupRef)).value();
  need(old.schemaVersion === 'lightweight-no-author-transport-cleanup-v1' && equal(old.run, cleanup.run) && old.closed === true && old.cleanupConfirmed === true
    && equal(old.remainingOwned, []) && equal(old.unverifiedPids, []) && iso(old.observedAt) && time(old.observedAt) <= time(cleanup.observedAt)
    && equal(old.nativeCimRawRef, cleanup.priorCimRawRef), 'Old native cleanup and exact original raw CIM must remain unchanged.');
  await r.read(cleanup.priorCimRawRef.file, cleanup.priorCimRawRef);
  const matches = [];
  for (const row of run.chain.filter(v => v.action === 'codex_no_author_transport_continuation')) {
    const file = path.resolve(run.dir, row.continuation?.file ?? ''); need(within(run.dir, file), 'Old continuation path escapes run.');
    const record = (await r.read(file)).value();
    if (equal(record.evidenceRefs?.cleanupRef, cleanup.historicalCleanupRef)) {
      const proof = await replayNoAuthorTransportContinuation(run, row.req);
      need(proof.qualified === true && proof.eligibleContinuationOnly === true && equal(proof.record.evidenceRefs.cleanupRef, cleanup.historicalCleanupRef)
        && Array.isArray(proof.proof?.engineering?.identities) && proof.proof.engineering.identities.length > 0
        && proof.proof.engineering.identities.every(v => Number.isSafeInteger(v.pid) && v.pid > 0 && v.originalOldIdentityAbsent === true
          && iso(v.cutoffAt) && time(v.cutoffAt) <= time(old.observedAt)), 'Original dedicated protocol must replay its actual old-identity absence.');
      matches.push(proof);
    }
  }
  need(matches.length === 1, 'Exactly one registered old native cleanup binding required.');
  const identities = matches[0].proof.engineering.identities;
  need(new Set(identities.map(v => v.pid)).size === identities.length, 'Original replayed identity inventory must be unique.');
  // A later census may already contain a proven reused numeric PID. Preserve the
  // original identity's replayed absence cutoff, never relabel that later census
  // as physical numeric absence.
  return { pids: new Set(identities.map(v => v.pid)), cutoffs: new Map(identities.map(v => [v.pid, time(v.cutoffAt)])) };
}
async function pauseSnapshotOf(run, engine, refs, auth, pause, r) {
  const checkpoint = (await r.read(refs.pauseCheckpointRef.file, refs.pauseCheckpointRef)).value();
  need(checkpoint.schema === 'm37-user-safe-pause-checkpoint-v1' && checkpoint.taskId === engine.taskId && checkpoint.callStatus === 'sent'
    && iso(checkpoint.capturedAt) && iso(checkpoint.completedAt) && time(checkpoint.capturedAt) >= time(pause.respondedAt)
    && time(checkpoint.completedAt) >= time(checkpoint.capturedAt) && time(checkpoint.completedAt) < time(auth.a.authorizedAt)
    && checkpoint.pauseAcceptedAt === pause.respondedAt && checkpoint.checkpoint?.callId === engine.callId
    && checkpoint.checkpoint.currentRequest === engine.label && checkpoint.checkpoint.stageId === engine.stageId
    && checkpoint.apiProjection?.status === 200 && checkpoint.apiProjection.taskId === engine.taskId
    && checkpoint.apiProjection.machine?.kind === 'waiting_user' && checkpoint.apiProjection.machine.reason === 'user_paused'
    && checkpoint.rawMachine?.kind === 'executing' && checkpoint.rawMachine.activity === 'model_call'
    && checkpoint.execution?.supervisorClosed === true && checkpoint.execution.workerClosed === true
    && checkpoint.execution.temporaryAwakeGuardClosedAndReleased === true && checkpoint.execution.req0058AuthorNotLaunched === true
    && checkpoint.execution.originalOperationStillUnconfirmed === true && checkpoint.execution.topAggregateCountsNotUsedAsActualTotals === true
    && checkpoint.preservation?.lastChainSeq === pause.seq && checkpoint.preservation.pauseMutationCount === 1
    && checkpoint.preservation.baseRequestCap === auth.budget.maxRequests && checkpoint.preservation.baseEpochCap === auth.budget.maxEpochs
    && checkpoint.preservation.finiteWindowEndsAt === auth.budget.deadlineAt && checkpoint.preservation.additionalTimeGrantedDuringPause === false
    && checkpoint.preservation.claimsReservationsChargesAndFailuresPreserved === true && checkpoint.preservation.acceptedScienceModified === false
    && checkpoint.preservation.sourceModifiedDuringPause === false && checkpoint.preservation.serviceRestarted === false
    && checkpoint.preservation.automaticRetryOrResume === false && checkpoint.preservation.passedUnattended === false
    && Array.isArray(checkpoint.pins) && checkpoint.pins.length > 0, 'Actual AFTER-Pause checkpoint must not assert a nonexistent before-Pause or cancellation snapshot.');
  const taskRoot = path.join(run.config.tasksRoot, engine.taskId);
  const live = { metaRef: path.join(taskRoot, 'calls', engine.callId, 'meta.json'), stateRef: path.join(taskRoot, 'run/state.json'), controlRef: path.join(taskRoot, 'control.json') };
  const pins = new Map();
  for (const pin of checkpoint.pins) {
    const emptyNativeStderr = pin.bytes === 0 && pin.sha256 === sha256(new Uint8Array())
      && samePath(pin.file ?? '', path.join(path.dirname(refs.supervisorResultRef.file), 'stderr.log'));
    need(exact(pin, ['file', 'copy', 'bytes', 'sha256', 'modifiedAt', 'capturedAt'])
      && (refValid({ file: pin.copy, bytes: pin.bytes, sha256: pin.sha256 }) || emptyNativeStderr && path.isAbsolute(pin.copy ?? ''))
      && path.isAbsolute(pin.file) && !samePath(pin.file, pin.copy) && iso(pin.modifiedAt) && iso(pin.capturedAt) && time(pin.modifiedAt) <= time(pin.capturedAt)
      && time(pin.capturedAt) >= time(checkpoint.capturedAt) && time(pin.capturedAt) <= time(checkpoint.completedAt)
      && !pins.has(path.resolve(pin.file)), 'Checkpoint must retain exact distinct source/copy hashes and honest capture/mtime.');
    await r.read(pin.copy, { file: pin.copy, bytes: pin.bytes, sha256: pin.sha256 }, emptyNativeStderr); pins.set(path.resolve(pin.file), pin);
  }
  for (const name of ['metaRef', 'stateRef', 'controlRef']) {
    const pin = pins.get(path.resolve(live[name]));
    need(pin && equal(refs.pauseSnapshot[name], { file: pin.copy, bytes: pin.bytes, sha256: pin.sha256 })
      && ![run.dir, run.config.tasksRoot, run.config.relayRuntime, run.config.packetsRoot].filter(Boolean).some(root => within(root, pin.copy)), 'Pause snapshots must be exact external copies from the original checkpoint.');
  }
  const meta = (await r.read(refs.pauseSnapshot.metaRef.file, refs.pauseSnapshot.metaRef)).value(), state = (await r.read(refs.pauseSnapshot.stateRef.file, refs.pauseSnapshot.stateRef)).value(), control = (await r.read(refs.pauseSnapshot.controlRef.file, refs.pauseSnapshot.controlRef)).value();
  const source = pins.get(path.resolve(live.metaRef));
  need(meta.callId === engine.callId && meta.stageId === engine.stageId && meta.status === 'sent' && meta.model?.id === run.config.relayModel
    && !meta.receipt && !meta.resolution && !Object.hasOwn(meta, 'endedAt') && !Object.hasOwn(meta, 'outcomeDetail')
    && meta.history?.length === 2 && equal(meta.history.map(v => v.status), ['prepared', 'sent']) && meta.history.every(v => iso(v.at))
    && meta.preparedAt === meta.history[0].at && time(meta.history[0].at) <= time(meta.history[1].at)
    && time(source.modifiedAt) >= time(meta.history[1].at) && time(source.modifiedAt) < time(pause.requestedAt)
    && state.machine?.kind === 'executing' && state.machine.activity === 'model_call' && state.position?.stageId === engine.stageId && state.openCall?.callId === engine.callId
    && control.request === 'pause' && control.auto === true && control.modelId === run.config.relayModel && control.requestLimit === auth.budget.maxRequests,
  'Old-mtime sent snapshot was genuinely captured after Pause; it is neither pre-Pause capture nor Stop cancellation.');
  need(auth.fresh.pauseAcceptedAt === pause.respondedAt, 'Fresh user authority must bind this actual accepted Pause.');
  return { meta, value: { checkpointRef: refs.pauseCheckpointRef, ...refs.pauseSnapshot, capturedAfterPause: true, originalSourceMetaModifiedAt: source.modifiedAt, capturedAt: source.capturedAt } };
}
async function engineeringOf(run, engine, refs, auth, r, prefix, claimRow, dispatch, reservationRow, reservedRow, pause) {
  const result = (await r.read(refs.supervisorResultRef.file, refs.supervisorResultRef)).value(), capture = (await r.read(refs.supervisorCaptureRef.file, refs.supervisorCaptureRef)).value(), start = (await r.read(refs.supervisorStartRef.file, refs.supervisorStartRef)).value();
  const transport = result.lastWorkerTransport, failed = transport?.workerFailure, workerEpoch = prefix.filter(v => v.kind === 'epoch').length, claim = claimRow.value(), reservation = reservationRow.value();
  const qualifiedSupervisor = Object.hasOwn(result, 'nativeRunId') && Object.hasOwn(result, 'taskId') && result.nativeRunId === auth.a.nativeRunId && result.taskId === engine.taskId;
  const omittedSupervisor = !Object.hasOwn(result, 'nativeRunId') && !Object.hasOwn(result, 'taskId');
  need(result.schemaVersion === 'native-continuation-supervisor-result-v1' && result.passed === false && result.passedUnattended === false && result.originalFinalAuditPassed === false
    && result.stopLatched === true && result.countsComplete === false && result.automaticRetry === false && result.automaticResume === false && result.nativeReady === false
    && result.code === 'EXECUTION_STOP_LATCHED' && (qualifiedSupervisor || omittedSupervisor) && result.authorEntries === 0 && result.originalMutationCalls === 0 && equal(result.records, [])
    && transport?.closed === true && transport.code === 1 && transport.signal === null && transport.unconfirmedPid === null
    && transport.stopWhy === 'actual user Stop/Pause observed; no automatic engine control'
    && transport.resultSeen === true && transport.resultIdentityBound === true && transport.resultAction === 'pause' && [null, true].includes(transport.cleanupConfirmed)
    && failed?.schemaVersion === 'native-execution-worker-result-v1' && equal(failed, result.workerFailure) && failed.identityBound === true && failed.diagnosticOnly === true
    && failed.nativeRunId === auth.a.nativeRunId && failed.taskId === engine.taskId && failed.failed === true && failed.action === 'pause' && failed.stopLatched === true
    && failed.originalOperationStillUnconfirmed === true && failed.code === 'KERNEL_STOP' && failed.epoch === workerEpoch && failed.configSha256 === auth.a.originalConfigRef.sha256
    && Number.isSafeInteger(failed.authorEntries) && failed.authorEntries >= 0 && failed.authorEntries === transport.authorEntries
    && Number.isSafeInteger(failed.originalMutationCalls) && failed.originalMutationCalls > 0 && failed.originalMutationCalls === transport.originalMutationCalls,
  'Actual Pause-latched failed worker counts, including unconfirmed preparation, must be preserved; aggregate zero is not a substitute.');
  need(capture.schema === 'm19-live-capture-result-v1' && start.schema === 'm19-live-capture-start-v1' && capture.captureComplete === true && capture.spawned === true && start.spawned === true
    && capture.spawnError === null && start.spawnError === null && capture.exitCode === 1 && capture.wrapperExitCode === 1 && capture.signal === null && equal(capture.failures, [])
    && capture.pid === start.pid && capture.started === start.started && capture.command === start.command && equal(capture.args, start.args)
    && start.args?.length === 5 && path.basename(start.args[0]) === 'supervisor.mjs' && start.args[1] === '--execute' && samePath(start.args[2], auth.a.originalConfigRef.file)
    && start.args[3] === auth.a.originalConfigRef.sha256 && Number(start.args[4]) === auth.a.originalConfigRef.bytes
    && iso(capture.started) && iso(capture.completed) && time(capture.completed) >= time(pause.respondedAt) && time(pause.requestedAt) > time(reservation.reservedAt)
    && samePath(path.dirname(refs.supervisorResultRef.file), capture.directory) && capture.stdoutBytes === refs.supervisorResultRef.bytes && capture.stderrBytes === 0
    && capture.logCompletion?.length === 2 && new Set(capture.logCompletion.map(v => v.kind)).size === 2 && capture.logCompletion.every(v => ['stdout', 'stderr'].includes(v.kind) && v.opened === true && v.finished === true && v.failed === false),
  'Pause must precede complete failed native capture, never a fabricated post-close Stop.');
  need(Number.isSafeInteger(transport.pid) && transport.pid > 0 && Number.isSafeInteger(capture.pid) && capture.pid > 0 && transport.pid !== capture.pid
    && iso(transport.bornAt) && time(transport.bornAt) >= time(capture.started) && time(transport.bornAt) <= time(reservation.reservedAt)
    && claim.pid === transport.pid && claim.epoch === workerEpoch && reservation.epoch === workerEpoch, 'Actual native worker owns this exact claimed reservation.');
  const workerRoot = path.join(path.dirname(auth.a.originalConfigRef.file), 'worker-' + String(workerEpoch).padStart(4, '0')), workerNames = await names(workerRoot), lastName = path.basename(refs.workerBeforeRef.file), finalOrdinal = Number(lastName.slice(0, 6));
  need(/^\d{6}-before\.json$/.test(lastName) && samePath(refs.workerBeforeRef.file, path.join(workerRoot, lastName)) && finalOrdinal > 1
    && refs.workerLedgerRefs.length === workerNames.length && new Set(refs.workerLedgerRefs.map(v => path.resolve(v.file))).size === refs.workerLedgerRefs.length
    && equal(refs.workerLedgerRefs.map(v => path.basename(v.file)).sort(), workerNames) && refs.workerLedgerRefs.every(v => samePath(path.dirname(v.file), workerRoot))
    && workerNames.every(name => Number(name.slice(0, 6)) >= 1 && Number(name.slice(0, 6)) <= finalOrdinal
      && (/^\d{6}-(?:before|after)\.json$/.test(name) || /^\d{6}-observe-\d{2}-(?:original-false|independent-supplement)\.json$/.test(name))), 'Exact entire worker ledger, including incomplete final opaque observation, required.');
  const observed = await proofReadWindow(refs.workerLedgerRefs, async pin => [path.basename(pin.file), await r.read(pin.file, pin)]), ledger = new Map(observed), operations = [], entered = [];
  let mutations = 0;
  for (const name of workerNames.filter(v => v.includes('-observe-'))) {
    const opposite = name.endsWith('-original-false.json') ? name.replace('-original-false.json', '-independent-supplement.json') : name.replace('-independent-supplement.json', '-original-false.json');
    need(ledger.has(opposite) || Number(name.slice(0, 6)) === finalOrdinal && name.endsWith('-original-false.json'), 'Only final stopped original-false observation may lack its supplemental counterpart.');
  }
  const methods = { intake: 'intake', claim: 'claim', reserve: 'recordCodexLaunch', publish: 'publish', audit: 'audit' };
  let lastChainSeq = 0;
  for (let ordinal = 1; ordinal <= finalOrdinal; ordinal++) {
    const id = String(ordinal).padStart(6, '0'), beforeRow = ledger.get(id + '-before.json'), afterRow = ledger.get(id + '-after.json'); need(beforeRow, 'Every ordinal needs original before-entry.');
    const before = beforeRow.value(), d = before.decision, action = d?.action, req = d?.req ?? null;
    need(before.epoch === workerEpoch && before.snapshot?.workerEpoch === workerEpoch && before.snapshot.epoch === workerEpoch
      && before.nativeReady === false && before.originalGuardNotOverridden === true && before.snapshot.bound === true, 'Original worker epoch/guard identity changed.');
    if (ordinal === finalOrdinal) {
      need(action === 'native_author' && req === engine.label && !afterRow && equal(beforeRow.ref, refs.workerBeforeRef)
        && before.snapshot.reservationBound === true && before.snapshot.requests?.find(v => v.label === engine.label)?.state === 'dispatched'
        && exact(before.snapshot.permit, ['req', 'recordDir', 'claimToken']) && before.snapshot.permit.req === engine.label && before.snapshot.permit.claimToken === claim.token
        && samePath(before.snapshot.permit.recordDir, reservation.recordDir), 'Final native-author preparation only, never takeEntry/launch/after.');
      continue;
    }
    need(afterRow && (action === 'native_author' || Object.hasOwn(methods, action)), 'All earlier actions must be original confirmed recognized operations.');
    const after = afterRow.value(); need(after.action === action && (after.req ?? null) === req && after.nativeReady === false, 'Before and after actions/labels differ.');
    let row = null;
    if (action === 'native_author') {
      need(req && req !== engine.label && after.originalLauncher === true && after.originalResult?.passed === true
        && samePath(after.originalResult.recordDir ?? '', canonical(run, req, 'codex-launch')), 'Earlier author must be another exact completed native launch.');
      entered.push(req);
    } else {
      need(after.originalMethod === methods[action] && after.automaticRetry === false, 'Exact original host method required, never inferred mutation.');
      mutations++;
      if (action === 'intake') {
        need(req === null && Array.isArray(after.originalResult?.queued) && after.originalResult.queued.length === 1 && after.originalResult.skipped?.length === 0
          && after.originalResult.alreadyKnown?.length === 0 && after.originalResult.skippedEarlier?.length === 0, 'Intake must confirm exactly its actual single new request.');
        const labels = after.originalResult.queued.map(v => typeof v === 'string' ? v : v.label);
        const rows = prefix.filter(v => v.kind === 'transition' && v.from === null && v.to === 'queued' && labels.includes(v.req)); need(rows.length === 1 && labels[0] === engine.label, 'Original intake must anchor the reserved target.'); row = rows[0];
      } else {
        need(typeof req === 'string' && /^req-\d{4,}$/.test(req), 'Host action needs exact request label.');
        const rows = prefix.filter(v => v.req === req && (action === 'reserve' ? v.action === 'codex_launch_reserved'
          : v.kind === 'transition' && v.from === ({ claim: 'queued', publish: 'dispatched', audit: 'published' })[action] && v.to === ({ claim: 'dispatched', publish: 'published', audit: 'audited' })[action]));
        need(rows.length === 1, 'Every completed original host action needs its unique real chain row.'); row = rows[0];
        if (action === 'claim') {
          const cr = (await r.read(canonical(run, req, 'dispatch.claim.json'))).value();
          need(after.originalResult?.claimed === true && after.originalResult.label === req && after.originalResult.epoch === workerEpoch && cr.pid === transport.pid && cr.epoch === workerEpoch
            && row.evidence?.[key(req, 'dispatch.claim.json')] === sha256(await readRegular(canonical(run, req, 'dispatch.claim.json')))
            && equal(after.originalResult.spawn, { channel: CODEX_CHANNEL, prompt: cr.prompt, packetDir: cr.packetDir, manifestFile: cr.manifestFile, claimToken: cr.token })
            && !after.originalResult.alreadyClaimed && !after.originalResult.completedInterruptedClaim && !row.completesInterruptedClaim, 'Completed claim must retain its actual original token and charged epoch.');
        } else if (action === 'reserve') {
          const rr = (await r.read(canonical(run, req, 'codex.launch.claim.json'))).value();
          need(after.originalResult?.startAllowed === true && after.originalResult.alreadyReserved === false && after.originalResult.claimToken === rr.claimToken
            && samePath(after.originalResult.recordDir ?? '', rr.recordDir) && rr.epoch === workerEpoch && row.evidence?.[key(req, 'codex.launch.claim.json')] === sha256(await readRegular(canonical(run, req, 'codex.launch.claim.json'))), 'Reservation must be original one-time confirmed entry.');
        } else if (action === 'publish') need(after.originalResult?.published === true && after.originalResult.alreadyPublished !== true && after.originalResult.label === req, 'Earlier publication must be confirmed, never resubmitted.');
        else if (action === 'audit') need(after.originalResult?.verdict?.clean === true && after.originalResult.label === req, 'Earlier audit/uptake must really be confirmed.');
      }
      need(row.seq > lastChainSeq && row.seq < pause.seq && row.epoch === workerEpoch, 'Completed host actions must bind their original ordered pre-Pause chain entries.'); lastChainSeq = row.seq;
    }
    operations.push({ ordinal, action, req, originalMethod: action === 'native_author' ? null : methods[action], originalLauncher: action === 'native_author', beforeRef: beforeRow.ref, afterRef: afterRow.ref, chainSeq: row?.seq ?? null, chainSha256: row?.sha256 ?? null });
  }
  need(workerNames.filter(v => /-before\.json$/.test(v)).length === finalOrdinal && workerNames.filter(v => /-after\.json$/.test(v)).length === finalOrdinal - 1
    && operations[0]?.action === 'claim' && entered.length > 0 && entered.length === failed.authorEntries && new Set(entered).size === entered.length && mutations === failed.originalMutationCalls
    && operations.at(-2)?.action === 'claim' && operations.at(-2).req === engine.label && operations.at(-2).chainSeq === dispatch.seq
    && operations.at(-1)?.action === 'reserve' && operations.at(-1).req === engine.label && operations.at(-1).chainSeq === reservedRow.seq, 'Every prior count must be exhausted by confirmed ledger; final target never entered its author.');
  const profile = await r.read(refs.reservationProfileRef.file, refs.reservationProfileRef); need(profile.ref.sha256 === reservation.profileSha256, 'Actual reservation profile must be pinned, not the reservation file itself.');
  const guard = result.idleSleepGuard;
  need(guard?.parentPid === capture.pid && Number.isSafeInteger(guard.childPid) && guard.childPid > 0 && ![capture.pid, transport.pid].includes(guard.childPid)
    && guard.requestAccepted === true && guard.clearConfirmed === true && guard.closed === true && guard.code === 0 && guard.exitSignal === null
    && guard.flags === 0x80000001 && guard.clearFlags === 0x80000000 && guard.displayRequired === false && guard.awayModeRequired === false
    && iso(guard.endedAt) && time(guard.endedAt) <= time(capture.completed), 'Actual native idle guard must clear and close.');
  const cleanup = (await r.read(refs.cleanupRef.file, refs.cleanupRef)).value();
  need(exact(cleanup, cleanupKeys) && cleanup.schemaVersion === CLEANUP_SCHEMA && equal(cleanup.run, auth.a.run) && equal(cleanup.configRef, auth.a.originalConfigRef)
    && ['supervisorResultRef', 'supervisorCaptureRef', 'supervisorStartRef'].every(k => equal(cleanup[k], refs[k]))
    && equal(cleanup.worker, { pid: transport.pid, bornAt: transport.bornAt, nativeHandleOwned: true, historicalWorkerOsBirthAvailable: false })
    && equal(cleanup.coordinator, { pid: capture.pid, startedAt: capture.started, creationDate: filetimeBirth(guard.parentFILETIME) })
    && equal(cleanup.guard, { pid: guard.childPid, creationDate: filetimeBirth(guard.childFILETIME) })
    && iso(cleanup.observedAt) && time(cleanup.observedAt) >= time(capture.completed) && time(cleanup.observedAt) <= time(auth.a.recordedAt)
    && cleanup.closed === true && cleanup.cleanupConfirmed === true && equal(cleanup.remainingOwned, []) && equal(cleanup.unverifiedPids, [])
    && cleanup.automaticRetry === false && cleanup.automaticResume === false && refValid(cleanup.nativeCimRawRef), 'Native handles actually closed plus independent current raw CIM required, not inferred numeric absence.');
  const historic = await historicalBaseline(run, cleanup, r), currentPids = new Set([capture.pid, transport.pid, guard.childPid]), requiredPids = new Set([...historic.pids, ...currentPids]), completions = [];
  const originalLabels = new Set(prefix.filter(v => v.kind === 'transition').map(v => v.req));
  for (const request of run.requests.values()) {
    if (!originalLabels.has(request.label)) continue;
    const launch = canonical(run, request.label, 'codex-launch'); if (await absent(launch)) { need(!entered.includes(request.label), 'Earlier completed author lost its original launch.'); continue; }
    need(request.label !== engine.label, 'Target author launch artifacts are forbidden.'); await plain(launch);
    const entries = await fs.readdir(launch, { withFileTypes: true });
    if (entries.length === 1 && entries[0].name === 'reserved.json' && entries[0].isFile()) {
      const v = await replayReservedUnstartedContinuation(run, request.label); need(v.eligibleContinuationOnly === true && v.proof?.noAuthorLaunchAnswerPublication === true, 'Old reservation-only directory requires its original exact protocol.'); await r.read(path.join(launch, 'reserved.json')); continue;
    }
    const file = path.join(launch, 'completion.json'), pin = refs.authorCompletionRefs.find(v => samePath(v.file, file)); need(pin, 'Every prefix actual author needs an immutable completion pin.');
    const v = (await r.read(file, pin)).value(); need(v.closeConfirmed === true && v.cleanupConfirmed === true && v.logsComplete === true && equal(v.remainingOwned, []) && equal(v.unverifiedDescendantPids, []) && equal(v.cleanupErrors, []), 'All actual prior authors and descendants must have confirmed native completion.');
    for (const pid of [v.pid, v.authorPid, v.rootPid, v.rootIdentity?.pid, v.rootIdentity?.parentPid, ...(v.ownedPids ?? []), ...(v.owned ?? []).map(row => row.pid)]) if (Number.isSafeInteger(pid) && pid > 0) {
      requiredPids.add(pid); if (!historic.pids.has(pid)) currentPids.add(pid);
    }
    completions.push(pin);
  }
  need(completions.length === refs.authorCompletionRefs.length && new Set(refs.authorCompletionRefs.map(v => v.file)).size === refs.authorCompletionRefs.length, 'Completion inventory is exact to immutable registration prefix; future authors cannot rewrite old evidence.');
  const cim = (await r.read(cleanup.nativeCimRawRef.file, cleanup.nativeCimRawRef)).value(); need(cim.observedAt === cleanup.observedAt, 'Current raw census observation differs.');
  const identities = currentIdentityAbsence(cim, requiredPids, historic, currentPids, capture.completed);
  await proofReadWindow(refs.historicalFailureRefs, async pin => { await r.readOpaque(pin.file, pin); });
  const relay = (await r.read(refs.relayStatusRef.file, refs.relayStatusRef)).value(), body = relay.body;
  need(exact(relay, ['schemaVersion', 'source', 'method', 'url', 'status', 'observedAt', 'body']) && relay.schemaVersion === RELAY_SCHEMA && relay.source === 'original-loopback-get'
    && relay.method === 'GET' && relay.url === run.config.relayOrigin.replace(/\/$/, '') + '/__status' && relay.status === 200 && iso(relay.observedAt)
    && time(relay.observedAt) >= time(capture.completed) && time(relay.observedAt) <= time(auth.a.recordedAt)
    && exact(body, ['model', 'runtimeRoot', 'retention', 'pending', 'orphaned']) && body.model === run.config.relayModel && samePath(body.runtimeRoot ?? '', run.config.relayRuntime)
    && equal(body.retention, { enabled: false }) && equal(body.pending, []) && equal(body.orphaned, []), 'Actual neutral relay GET must prove no pending/orphan/retained response.');
  const pauseSnapshot = await pauseSnapshotOf(run, engine, refs, auth, pause, r);
  const admission = { subtype: SUBTYPE, workerEpoch, originalMutationCalls: mutations, earlierAuthorEntries: entered.length, confirmedOperations: operations,
    retainedClaims: 1, reservationRef: reservationRow.ref, finalPrepareOrdinal: finalOrdinal, noAuthorEntry: true, ephemeralPermitReusable: false };
  return { workerRoot, workerNames, workerIdentity: cleanup.worker, coordinatorIdentity: cleanup.coordinator, cleanupRef: refs.cleanupRef,
    ledger: refs.workerLedgerRefs, completions, identities, admission, earlierEnteredLabels: entered, actualAuthorEntries: entered.length, originalMutationCalls: mutations,
    boundary: { epoch: workerEpoch, workerSpawnObservedAt: transport.bornAt, supervisorClosedAt: capture.completed, workerQualificationCompleted: true,
      supervisorQualificationBound: qualifiedSupervisor, failureCode: failed.code, originalOperationStillUnconfirmed: true, unconfirmedScope: 'current-transaction-preparation' },
    noTakeEntryOrAuthorLaunch: true, historicalWorkerOsBirthAvailable: false, nativeHandleClosureBound: true, pauseSnapshot };
}
function currentIdentityAbsence(cim, required, historic, currentPids, completedAt) {
  need(exact(cim, ['observedAt', 'rows']) && iso(cim.observedAt) && time(cim.observedAt) >= time(completedAt)
    && time(cim.observedAt) <= Date.now() && Array.isArray(cim.rows) && cim.rows.length > 0
    && cim.rows.every(v => exact(v, ['ProcessId', 'ParentProcessId', 'CreationDate']) && Number.isSafeInteger(v.ProcessId) && v.ProcessId >= 0
      && Number.isSafeInteger(v.ParentProcessId) && v.ParentProcessId >= 0 && (v.CreationDate === null || iso(v.CreationDate) && time(v.CreationDate) <= time(cim.observedAt)))
    && new Set(cim.rows.map(v => v.ProcessId)).size === cim.rows.length, 'Complete actual current CIM census required.');
  const byPid = new Map(cim.rows.map(v => [v.ProcessId, v])), children = new Map();
  for (const v of cim.rows) { const values = children.get(v.ParentProcessId) ?? []; values.push(v); children.set(v.ParentProcessId, values); }
  const identities = [];
  for (const pid of [...required].sort((a, b) => a - b)) {
    need(Number.isSafeInteger(pid) && pid > 0 && (historic.pids.has(pid) || currentPids.has(pid)), 'Every original author/worker PID requires its actual historical absence or this native closure.');
    const historicalCutoff = historic.cutoffs.get(pid);
    const cutoff = currentPids.has(pid) ? Math.max(time(completedAt), historicalCutoff ?? 0) : historicalCutoff;
    need(Number.isFinite(cutoff), 'Every original identity must retain its replay-qualified cutoff.');
    const qualifies = row => { need(iso(row.CreationDate) && time(row.CreationDate) > cutoff, 'Original identity or unknown-birthday numeric descendant remains.'); return time(row.CreationDate); };
    const visit = (at, parentBirth = null, ancestors = new Set()) => {
      need(!ancestors.has(at), 'Current descendant graph cycle.'); const next = new Set(ancestors); next.add(at);
      for (const child of children.get(at) ?? []) { const born = qualifies(child); need(parentBirth === null || born >= parentBirth, 'Current child predates its present numeric parent.'); visit(child.ProcessId, born, next); }
    };
    const physical = byPid.get(pid), born = physical ? qualifies(physical) : null; visit(pid, born);
    identities.push({ pid, originalOldIdentityAbsent: true, physicalPidPresent: Boolean(physical), reusedPid: Boolean(physical),
      currentCreationDate: physical?.CreationDate ?? null, cutoffAt: new Date(cutoff).toISOString(),
      directDescendants: (children.get(pid) ?? []).map(v => ({ pid: v.ProcessId, creationDate: v.CreationDate })).sort((a, b) => a.pid - b.pid) });
  }
  return identities;
}
/** Post-registration controls are replay facts, never a rewrite of the frozen record. */
async function pausedResumeResolutionOf(run, engine, baseline, current, unchanged, recovery, auth, authorizationRef, lines, r) {
  if (!recovery) return { resolution: null, resume: null, order: null, pending: false, eligible: false };
  const namedExits = run.chain.filter(v => v.seq > recovery.seq && v.control?.req === engine.label && v.control.action === 'exit');
  let intakeBoundary = Infinity;
  if (namedExits.length === 1 && namedExits[0].control.answer?.openCall?.callId) {
    const namedCall = namedExits[0].control.answer.openCall.callId;
    for (const row of run.chain.filter(v => v.seq > recovery.seq && v.kind === 'transition' && v.from === null && v.to === 'queued')) {
      if (!digest(row.evidence?.[key(row.req, 'identity.json')])) continue;
      const identity = (await r.read(canonical(run, row.req, 'identity.json'))).value();
      if (identity.engine?.taskId === engine.taskId && identity.engine.callId === namedCall) intakeBoundary = Math.min(intakeBoundary, row.seq);
    }
  }
  const targeted = run.chain.filter(v => v.seq > recovery.seq && v.control
    && (v.control.req === engine.label || v.seq < intakeBoundary && v.control.task === engine.taskId && v.control.action === 'resume'));
  need(targeted.every(v => ['resume', 'exit'].includes(v.control.action)), 'This original continuation allows only one Resume and one guarded retry, never other controls.');
  const resumes = targeted.filter(v => v.control.action === 'resume'), retries = targeted.filter(v => v.control.action === 'exit');
  need(resumes.length <= 1 && retries.length <= 1, 'A recorded Resume or retry cannot be resent, even while its successor is pending.');
  let resume = null;
  if (resumes.length) {
    const row = resumes[0], proof = await controlProof(run, row, engine, 'resume', lines), answer = row.control.answer;
    need(proof && row.control.req === engine.label && row.control.body === undefined && [200, 202].includes(proof.status) && time(proof.requestedAt) >= time(recovery.at)
      && time(proof.requestedAt) >= time(auth.fresh.authorizedAt) && answer.auto === true && answer.budget?.requestLimit === auth.budget.maxRequests
      && answer.openCall?.stageId === engine.stageId && /^call-[a-f0-9-]{36}$/.test(answer.openCall.callId ?? ''), 'Original explicit Resume must bind this registered paused task and unchanged budget.');
    await r.read(path.join(run.dir, ...proof.intent.split('/')));
    resume = { ...proof, registrationSeq: recovery.seq,
      recordRef: { file: canonical(run, engine.label, RECORD_NAME), bytes: (await r.read(canonical(run, engine.label, RECORD_NAME))).raw.length, sha256: recovery.continuation.sha256 },
      authorizationRef, resumptionAuthorityRef: auth.a.resumptionAuthorityRef };
  }
  let exit = null;
  if (retries.length) {
    const row = retries[0]; exit = await controlProof(run, row, engine, 'exit', lines);
    need(exit && exact(row.control.body, ['exitId']) && time(exit.requestedAt) >= time(recovery.at), 'Only the unique original accepted chained retry_after_check may resolve this call.');
    await r.read(path.join(run.dir, ...exit.intent.split('/')));
  }
  if (unchanged) {
    need(!exit, 'An accepted retry must have its actual old-call resolution; never infer or resend it.');
    if (resume) need(resumes[0].control.answer.openCall.callId === engine.callId, 'Resume before retry must still name the original unknown call.');
  } else {
    const old = { ...current }; delete old.resolution;
    need(exit && equal(old, baseline) && exact(current.resolution, ['exit', 'at']) && current.resolution.exit === 'retry_after_check'
      && time(current.resolution.at) >= time(exit.event.at) && time(current.resolution.at) <= time(exit.respondedAt)
      && time(current.resolution.at) >= time(recovery.at), 'Only exact original retry resolution may advance the unknown metadata.');
  }
  const order = resume && exit ? (resume.seq < exit.seq ? 'resume_then_retry' : 'retry_then_resume') : null;
  if (resume && exit) need(resumes[0].control.answer.openCall.callId === (order === 'resume_then_retry' ? engine.callId : exit.successorOpenCall?.callId), 'Resume must name exactly the old or accepted successor call for its actual ordering.');
  let successor = null, intake = null;
  if (exit) {
    need(exit.successorOpenCall, 'Accepted retry must name its actual same-stage fresh openCall, even before preparation.');
    const nextRoot = path.join(run.config.tasksRoot, engine.taskId, 'calls', exit.successorOpenCall.callId), metaFile = path.join(nextRoot, 'meta.json');
    if (await absent(metaFile)) need(await absent(nextRoot), 'A missing successor meta with partial/unknown call artifacts is not a clean pending preparation.');
    else {
      successor = await retrySuccessorEvidence(run, engine, baseline, current, exit);
      need(successor && resume && time(successor.preparedAt) >= Math.max(time(recovery.at), time(resume.event.at), time(exit.event.at)), 'Fresh successor preparation requires both original explicit controls.');
      await r.read(metaFile);
      let competing = 0;
      for (const v of await fs.readdir(path.join(run.config.tasksRoot, engine.taskId, 'calls'), { withFileTypes: true })) {
        need(v.isDirectory() && /^call-[a-f0-9-]{36}$/.test(v.name), 'Unknown call inventory.'); if (v.name === engine.callId) continue;
        const m = (await r.read(path.join(run.config.tasksRoot, engine.taskId, 'calls', v.name, 'meta.json'))).value();
        if (m.stageId === engine.stageId && time(m.preparedAt) >= time(recovery.at) && time(m.preparedAt) <= time(successor.preparedAt)) competing++;
      }
      need(competing === 1, 'Ambiguous fresh successor.');
      const matches = [];
      for (const row of run.chain.filter(v => v.seq > recovery.seq && v.kind === 'transition' && v.from === null && v.to === 'queued')) {
        const name = key(row.req, 'identity.json'); if (!digest(row.evidence?.[name])) continue;
        const identity = await r.read(canonical(run, row.req, 'identity.json')), value = identity.value();
        if (value.engine?.taskId !== engine.taskId || value.engine.callId !== successor.callId) continue;
        need(row.req !== engine.label && row.seq > Math.max(resume.seq, exit.seq) && identity.ref.sha256 === row.evidence[name]
          && value.label === row.req && value.engine.stageId === engine.stageId && value.engine.modelId === baseline.model.id
          && value.engine.channel === baseline.channel && time(row.at) >= time(successor.preparedAt) && row.epoch >= run.chain[recovery.seq - 1].epoch,
        'Fresh successor intake must be unique, separately charged, same task/stage/model/channel, and after both controls.');
        matches.push({ label: row.req, seq: row.seq, chainSha256: row.sha256, identityRef: identity.ref });
      }
      need(matches.length <= 1, 'Successor intake is ambiguous.'); intake = matches[0] ?? null;
      if (intake) successor = { ...successor, intake };
    }
  }
  // Before a successor intake freezes the boundary, persisted Pause may change
  // only through the actual Resume. Later task controls belong to later calls.
  if (!intake) {
    const live = (await r.read(path.join(run.config.tasksRoot, engine.taskId, 'control.json'))).value(), original = (await r.read(auth.a.evidenceRefs.preRetry.controlRef.file, auth.a.evidenceRefs.preRetry.controlRef)).value();
    const compare = { ...live, request: 'pause' }; if (Object.hasOwn(original, 'updatedAt')) compare.updatedAt = original.updatedAt;
    need(equal(compare, original) && live.request === (resume ? 'none' : 'pause')
      && (!Object.hasOwn(original, 'updatedAt') || !resume || iso(live.updatedAt) && time(live.updatedAt) >= time(resume.requestedAt) && time(live.updatedAt) <= time(resume.respondedAt)), 'Persisted Pause can clear only through the unique original Resume, without resetting any other control or budget field.');
  }
  return { resolution: exit ? { ...exit, exit: 'retry_after_check', at: current.resolution.at, successor } : null, resume, order,
    pending: Boolean(exit && !intake), eligible: Boolean(resume && exit && successor && intake) };
}
async function capture(...args) {
  // Ends before any registration/write; nested read-only captures borrow this owner.
  return withOpaqueRefScope(() => captureProof(...args));
}
async function captureProof(run, label, authorizationRef, refs, { candidate = null, recovery = null, authorizationCandidate = null } = {}) {
  need(/^req-\d{4,}$/.test(label) && run.config.authorChannel === CODEX_CHANNEL, 'Exact Codex request required.');
  need(exact(refs, EVIDENCE_KEYS) && exact(refs.preRetry, ['metaRef', 'stateRef', 'controlRef']) && Object.values(refs.preRetry).every(refValid)
    && exact(refs.pauseSnapshot, ['metaRef', 'stateRef', 'controlRef']) && Object.values(refs.pauseSnapshot).every(refValid)
    && ['supervisorResultRef', 'supervisorCaptureRef', 'supervisorStartRef', 'workerBeforeRef', 'cleanupRef', 'relayStatusRef', 'reservationProfileRef', 'pauseCheckpointRef'].every(k => refValid(refs[k]))
    && Array.isArray(refs.workerLedgerRefs) && refs.workerLedgerRefs.length >= 5 && refs.workerLedgerRefs.every(refValid)
    && ['authorCompletionRefs', 'historicalFailureRefs'].every(k => Array.isArray(refs[k]) && refs[k].length > 0 && refs[k].every(refValid)), 'Complete exact pinned external evidence required.');
  const r = reader(), runRef = await chainBound(run, r), request = run.requests.get(label), records = run.chain.filter(v => v.req === label), transitions = records.filter(v => v.kind === 'transition'), intake = transitions[0], dispatch = transitions[1];
  need(['dispatched', 'closed'].includes(request?.state) && request.claims === 1 && request.abandoned?.length === 0 && transitions.length === (request.state === 'dispatched' ? 2 : 3)
    && intake?.from === null && intake.to === 'queued' && dispatch?.from === 'queued' && dispatch.to === 'dispatched' && records.every(v => v.kind === 'transition' || v.kind === 'recovery' && [ACTION, 'codex_launch_reserved'].includes(v.action)), 'Exactly one retained claimed reservation and no target author/publication required.');
  const folder = canonical(run, label, ''), stateNames = await names(folder), allowed = ['identity.json', 'packet-manifest.json', 'request.txt', 'dispatch.claim.json', 'codex.launch.claim.json', 'closed.json', META_NOW_NAME, ...(candidate ? [RECORD_NAME] : [])];
  need(['identity.json', 'packet-manifest.json', 'request.txt', 'dispatch.claim.json', 'codex.launch.claim.json'].every(v => stateNames.includes(v)) && stateNames.every(v => allowed.includes(v)), 'Hidden/unknown/claim/reservation/launch/answer artifacts forbidden.');
  const identityRow = await r.read(path.join(folder, 'identity.json')), identity = identityRow.value(), engine = { ...identity.engine, label };
  need(identity.label === label && /^lw-[a-f0-9-]{36}$/.test(engine.taskId ?? '') && /^call-[a-f0-9-]{36}$/.test(engine.callId ?? '') && engine.modelId === run.config.relayModel && identity.modelIdentity?.truthful === true
    && digest(identity.prompt?.sha256) && intake.evidence?.[key(label, 'identity.json')] === identityRow.ref.sha256, 'Original intake identity differs.');
  const requestRow = await r.read(path.join(folder, 'request.txt')); need(requestRow.ref.sha256 === identity.prompt.sha256 && requestRow.ref.bytes === identity.prompt.bytes && intake.evidence?.[key(label, 'request.txt')] === requestRow.ref.sha256, 'Opaque original request changed.');
  const manifestRow = await r.read(path.join(folder, 'packet-manifest.json')), manifest = manifestRow.value(), packetRoot = path.join(run.config.packetsRoot ?? path.join(run.dir, 'packets'), label);
  need(manifestRow.ref.sha256 === intake.evidence?.[key(label, 'packet-manifest.json')] && object(manifest.files) && samePath(manifest.packetDir, packetRoot) && equal(await packetNames(packetRoot), Object.keys(manifest.files).sort()), 'Original packet inventory differs.');
  await proofReadWindow(Object.entries(manifest.files), async ([name, pin]) => { need(!name.includes('\\') && name.split('/').every(v => v && v !== '.' && v !== '..'), 'Unsafe packet entry.'); const row = await r.readOpaque(path.join(packetRoot, ...name.split('/'))); need(row.ref.sha256 === pin.sha256 && (pin.bytes === undefined || pin.bytes === row.ref.bytes), 'Original opaque packet changed.'); });
  const claimRow = await r.read(path.join(folder, 'dispatch.claim.json')), claim = claimRow.value();
  need(claim.schemaVersion === 'lightweight-blind-claim-v1' && claim.label === label && claim.authorChannel === CODEX_CHANNEL && claim.epoch === dispatch.epoch
    && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(claim.token ?? '') && claim.prompt === CODEX_SPAWN && claim.promptSha256 === sha256(CODEX_SPAWN)
    && samePath(claim.packetDir ?? '', packetRoot) && samePath(claim.manifestFile ?? '', path.join(folder, 'packet-manifest.json'))
    && claim.packetAtClaim?.intact === true && claim.packetAtClaim.files === Object.keys(manifest.files).length && iso(claim.claimedAt)
    && dispatch.evidence?.[key(label, 'dispatch.claim.json')] === claimRow.ref.sha256, 'Exact anchored original fresh claim must remain intact.');
  const reservedRows = records.filter(v => v.action === 'codex_launch_reserved'); need(reservedRows.length === 1, 'Exactly one retained original chained reservation required.');
  const reservedRow = reservedRows[0], reservationRow = await r.read(canonical(run, label, 'codex.launch.claim.json')), reservation = reservationRow.value();
  need(reservation.schemaVersion === 'lightweight-codex-launch-claim-v1' && reservation.req === label && reservation.claimToken === claim.token
    && reservation.epoch === claim.epoch && samePath(reservation.recordDir ?? '', canonical(run, label, 'codex-launch')) && reservation.promptSha256 === claim.promptSha256
    && digest(reservation.profileSha256) && iso(reservation.reservedAt) && time(reservation.reservedAt) >= time(claim.claimedAt)
    && reservedRow.kind === 'recovery' && reservedRow.seq > dispatch.seq && reservedRow.epoch === reservation.epoch
    && reservedRow.evidence?.[key(label, 'codex.launch.claim.json')] === reservationRow.ref.sha256 && await absent(reservation.recordDir),
  'Original claimed reserved target has never established any launch directory; retain its exact token/profile/chain.');
  const prefixCount = candidate?.historyPrefix.count ?? run.chain.length, prefixHash = prefixCount ? run.chain[prefixCount - 1]?.sha256 : runRef.sha256;
  need(Number.isSafeInteger(prefixCount) && prefixCount >= intake.seq && prefixHash === (candidate?.historyPrefix.lastSha256 ?? run.lastSha256), 'Original prefix changed.');
  const prefix = run.chain.slice(0, prefixCount);
  const auth = await authorizationOf(run, label, engine, authorizationRef, refs, r, !!recovery, authorizationCandidate);
  const taskRootForEvents = path.join(run.config.tasksRoot, engine.taskId); await r.read(path.join(taskRootForEvents, 'run/events.jsonl'));
  const lines = await taskEventLines(run.config.tasksRoot, engine.taskId), pauses = [];
  for (const row of prefix.filter(v => v.seq > reservedRow.seq && v.control?.action === 'pause')) {
    const proof = await controlProof(run, row, engine, 'pause', lines); if (proof) { await r.read(path.join(run.dir, ...proof.intent.split('/'))); pauses.push(proof); }
  }
  need(pauses.length === 1 && pauses[0].event.kind === 'user_control' && pauses[0].event.control === 'pause', 'One actual accepted chained original Pause must bind this reserved call.');
  const pause = pauses[0], engineering = await engineeringOf(run, engine, refs, auth, r, prefix, claimRow, dispatch, reservationRow, reservedRow, pause);
  const taskRoot = path.join(run.config.tasksRoot, engine.taskId), callRoot = path.join(taskRoot, 'calls', engine.callId), callNames = await names(callRoot);
  need(['inputs.json', 'meta.json', 'request.md'].every(v => callNames.includes(v)) && callNames.every(v => ['inputs.json', 'meta.json', 'request.md', 'records-summary.md'].includes(v)), 'Answer/partial/ops/hidden call evidence forbids recovery.');
  await proofReadWindow(callNames.filter(v => v !== 'meta.json'), async name => { const row = await r.readOpaque(path.join(callRoot, name)); if (name === 'request.md') need(row.ref.sha256 === identity.prompt.sha256, 'Engine request differs.'); });
  const metaRow = await r.read(path.join(callRoot, 'meta.json')), current = metaRow.value(), baselineRow = await r.read(refs.preRetry.metaRef.file, refs.preRetry.metaRef), baseline = baselineRow.value();
  need(Object.values(refs.preRetry).every(pin => ![run.dir, run.config.tasksRoot, run.config.relayRuntime, run.config.packetsRoot].filter(Boolean).some(root => within(root, pin.file))), 'External original snapshots required, not live mutable references.');
  const detail = /^The call was sent and its outcome is unknown: OutcomeUnknownError: The call reached its deadline \((\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z), time limit 5400 s\); its outcome is unknown and it is not sent again\.$/.exec(baseline.outcomeDetail ?? '');
  need(detail && iso(detail[1]), 'Only the exact engine deadline outcome detail is a transport expiry; never parse provider or scientific text.');
  const transportDeadlineAt = detail[1], sentMs = time(baseline.history?.[1]?.at), unknownMs = time(baseline.endedAt);
  need(baseline.callId === engine.callId && baseline.stageId === engine.stageId && baseline.channel === (engine.channel ?? 'api') && baseline.model?.id === run.config.relayModel && baseline.status === 'unknown'
    && !baseline.receipt && !baseline.resolution && !['answer', 'response', 'partial', 'published'].some(k => Object.hasOwn(baseline, k)) && baseline.history?.length === 3
    && equal(baseline.history.map(v => v.status), ['prepared', 'sent', 'unknown']) && baseline.history.every(v => iso(v.at)) && baseline.preparedAt === baseline.history[0].at
    && time(baseline.history[0].at) <= sentMs && time(transportDeadlineAt) >= sentMs + 5400000 && time(transportDeadlineAt) <= sentMs + 5410000
    && baseline.endedAt === baseline.history[2].at && unknownMs >= time(transportDeadlineAt) && unknownMs > time(engineering.boundary.supervisorClosedAt)
    && time(pause.respondedAt) < time(transportDeadlineAt) && time(transportDeadlineAt) > time(engineering.boundary.supervisorClosedAt) && unknownMs <= time(auth.a.recordedAt),
  'Actual deadline and possibly late engine settlement after native close must remain truthful, not rewritten to a 90-minute endedAt.');
  const stripped = { ...baseline, status: 'sent', history: baseline.history.slice(0, 2) }; delete stripped.endedAt; delete stripped.outcomeDetail;
  need(equal(stripped, engineering.pauseSnapshot.meta), 'Unknown metadata must be the only standard deadline evolution from the actual AFTER-Pause sent snapshot.');
  const state = (await r.read(refs.preRetry.stateRef.file, refs.preRetry.stateRef)).value(), control = (await r.read(refs.preRetry.controlRef.file, refs.preRetry.controlRef)).value();
  need(state.machine?.kind === 'technical_pause' && state.machine.cause === 'call_outcome_unknown' && state.position?.stageId === engine.stageId && state.openCall?.callId === engine.callId && state.openCall.stageId === engine.stageId
    && control.modelId === run.config.relayModel && control.requestLimit === auth.budget.maxRequests && control.request === 'pause' && typeof control.auto === 'boolean', 'Pinned current unknown pause must retain the actual persisted user Pause, never forge Stop/cancellation.');
  const unchanged = metaRow.raw.equals(baselineRow.raw);
  need(unchanged || recovery, 'Only a registered recovery may resolve original unknown metadata.');
  const continuation = await pausedResumeResolutionOf(run, engine, baseline, current, unchanged, recovery, auth, authorizationRef, lines, r), resolution = continuation.resolution;
  if (unchanged && !recovery) {
    need((await r.read(path.join(taskRoot, 'run/state.json'))).raw.equals((await r.read(refs.preRetry.stateRef.file, refs.preRetry.stateRef)).raw)
      && (await r.read(path.join(taskRoot, 'control.json'))).raw.equals((await r.read(refs.preRetry.controlRef.file, refs.preRetry.controlRef)).raw), 'Current engine state/control drifted before registration.');
  }
  const relayId = String(identity.relay?.id ?? ''); need(/^\d+$/.test(relayId), 'Original relay id required.');
  const timedOutName = `req-${relayId}-timeout.json`, relayPattern = new RegExp(`(?:^|[.-])(?:req|resp)-${relayId}(?:[.-]|$)`);
  const relayClean = async () => {
    let archive = null;
    for (const name of ['inbox', 'done', 'outbox']) {
      const dir = path.join(run.config.relayRuntime, name); await plain(dir);
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        if (!relayPattern.test(entry.name)) continue;
        need(name === 'done' && entry.name === timedOutName && entry.isFile()
          && identity.relay.requestName === `req-${relayId}.json` && digest(identity.relay.inboxSha256), 'Only the exact hash-bound timed-out original relay request may remain.');
        const row = await r.read(path.join(dir, entry.name));
        need(refValid(row.ref) && row.ref.sha256 === identity.relay.inboxSha256, 'Timed-out relay archive differs from anchored original inbox bytes.'); archive = row.ref;
      }
    }
    return archive;
  };
  const timedOutRelayRequestRef = await relayClean(); need(refValid(timedOutRelayRequestRef), 'Actual original timeout archive is required and must remain opaque hash-bound.');
  let originalClose = null;
  if (stateNames.includes('closed.json')) { const row = await r.read(canonical(run, label, 'closed.json')), v = row.value();
    need(v.label === label && v.from === 'dispatched' && iso(v.closedAt) && time(v.closedAt) >= time(auth.a.recordedAt) && v.authorCopies?.length === 0 && v.acceptanceLost?.lost === true
      && v.acceptanceLost.reasons?.some(v => v.code === 'codex_closed_unsupported') && typeof v.reason === 'string' && v.reason.trim().length > 0 && !v.queuedCancellation
      && v.pausedReservedTransportExpiry?.schemaVersion === PAUSED_RESERVED_TRANSPORT_SCHEMA && v.pausedReservedTransportExpiry.classification === CLASSIFICATION && v.pausedReservedTransportExpiry.subtype === SUBTYPE
      && equal(v.pausedReservedTransportExpiry.authorizationRef, authorizationRef)
      && equal(v.pausedReservedTransportExpiry.metaSnapshot, { file: key(label, META_NOW_NAME), bytes: baselineRow.raw.length, sha256: baselineRow.ref.sha256 }), 'Original truthful unsupported failure must remain unchanged.');
    if (request.state === 'closed') { const close = transitions[2]; need(close.from === 'dispatched' && close.to === 'closed' && close.evidence?.[key(label, 'closed.json')] === row.ref.sha256 && close.seq < (recovery?.seq ?? Infinity), 'Original failed close must be anchored before recovery.'); originalClose = { seq: close.seq, chainSha256: close.sha256, reference: row.ref, acceptanceLost: v.acceptanceLost }; }
  }
  need(request.state !== 'closed' || originalClose, 'Closed original needs exact failed close.');
  const accounting = { intakenRequests: new Set(prefix.filter(v => v.kind === 'transition').map(v => v.req)).size, originalEpochs: prefix.filter(v => v.kind === 'epoch').length, retainedClaims: 1, originalRequestRemainsUnansweredAndCharged: true, resetsRequestEpochLimits: false };
  const proof = { classification: CLASSIFICATION, subtype: SUBTYPE, from: 'dispatched', noAuthorLaunchAnswerPublication: true, originalClaimRetained: true,
    reservationPresent: true, reservationConsumedForRetry: false, admission: engineering.admission,
    engineCall: { taskId: engine.taskId, callId: engine.callId, stageId: engine.stageId, status: 'unknown', metaSha256: baselineRow.ref.sha256, requestSha256: identity.prompt.sha256 },
    pause, pauseSnapshot: engineering.pauseSnapshot.value,
    expiry: { preparedAt: baseline.history[0].at, sentAt: baseline.history[1].at, unknownAt: baseline.history[2].at, transportDeadlineAt,
      observedElapsedMs: unknownMs - sentMs, settledAfterDeadlineMs: unknownMs - time(transportDeadlineAt), unknownSettledAfterNativeClose: true,
      pauseSnapshotCapturedAfterPause: true, historicalBeforePauseMetaSnapshotAvailable: false, abortedRelayRequestRef: null, timedOutRelayRequestRef },
    engineering: { ...engineering }, ephemeralPermitReusable: false };
  delete proof.engineering.workerRoot; delete proof.engineering.workerNames; delete proof.engineering.admission; delete proof.engineering.pauseSnapshot;
  const record = { schemaVersion: PAUSED_RESERVED_TRANSPORT_SCHEMA, label, preparedAt: candidate?.preparedAt ?? new Date().toISOString(), run: runRef, identity: identityRow.ref, intake: { seq: intake.seq, chainSha256: intake.sha256 }, dispatch: { seq: dispatch.seq, chainSha256: dispatch.sha256, reference: claimRow.ref },
    reservation: { seq: reservedRow.seq, chainSha256: reservedRow.sha256, reference: reservationRow.ref }, originalClose,
    historyPrefix: { count: prefixCount, lastSha256: prefixHash }, authorizationRef, evidenceRefs: refs, metaSnapshot: { file: canonical(run, label, META_NOW_NAME), bytes: baselineRow.raw.length, sha256: baselineRow.ref.sha256 }, proof, budget: auth.budget, accounting, passedUnattended: false, authorMutationAuthorized: false, providerOutcomeUnknown: true };
  need(iso(record.preparedAt) && time(record.preparedAt) >= time(auth.a.recordedAt) && time(record.preparedAt) <= Date.now() && time(record.preparedAt) < time(auth.budget.deadlineAt), 'Registration time must bind direct authority and finite added time.');
  if (candidate) need(exact(candidate, recordKeys) && equal(candidate, record), 'Candidate changed exact proof/evidence/accounting.');
  if (stateNames.includes(META_NOW_NAME)) need((await r.read(canonical(run, label, META_NOW_NAME), record.metaSnapshot)).raw.equals(baselineRow.raw), 'Canonical original unknown snapshot changed.');
  if (stateNames.includes(RECORD_NAME)) need(equal((await r.read(canonical(run, label, RECORD_NAME))).value(), record), 'Immutable recovery record changed.');
  await r.end(); need(equal(await relayClean(), timedOutRelayRequestRef), 'Timed-out relay archive inventory changed during proof.'); need(equal(await names(engineering.workerRoot), engineering.workerNames) && equal(await names(folder), stateNames) && await absent(reservation.recordDir) && equal(await names(callRoot), callNames) && equal(await packetNames(packetRoot), Object.keys(manifest.files).sort())
    && equal(await names(path.join(run.dir, 'chain')), run.chain.map(v => v.file).sort()) && equal(await names(path.join(run.dir, 'heads')), run.chain.map(v => v.file).sort()), 'Inventories changed in proof window.');
  need(recovery || time(auth.budget.deadlineAt) > Date.now(), 'Time expired while preparing; record cannot release an author.');
  const resumedContinuation = { resumed: continuation.eligible, resolution, controls: continuation.resume ? [continuation.resume] : [] };
  const evidence = { classification: CLASSIFICATION, currentEngineCall: { ...proof.engineCall, resolution: current.resolution ?? null, currentMetaSha256: metaRow.ref.sha256 },
    preRetryRefs: refs.preRetry, pauseSnapshotRefs: refs.pauseSnapshot, pauseCheckpointRef: refs.pauseCheckpointRef, cleanupRef: refs.cleanupRef, relayStatusRef: refs.relayStatusRef, supervisorResultRef: refs.supervisorResultRef, supervisorCaptureRef: refs.supervisorCaptureRef,
    authorCompletionRefs: refs.authorCompletionRefs, originalClose, resumedContinuation };
  return { qualified: true, eligibleContinuationOnly: continuation.eligible, label, classification: CLASSIFICATION, subtype: SUBTYPE, passedUnattended: false, authorMutationAuthorized: false, providerOutcomeUnknown: true, budget: auth.budget, proof: { ...proof, resolution }, evidence,
    resumedContinuation, postRegistrationControls: { resume: continuation.resume, order: continuation.order }, continuationPending: continuation.pending,
    continuationDeadlineExpired: time(auth.budget.deadlineAt) <= Date.now(), originalAcceptanceLost: originalClose?.acceptanceLost ?? null, record, metaBytes: baselineRow.raw, authorizationRef };
}

/** Prospective preflight is not registered eligibility or an author capability. */
export async function preflightPausedReservedTransportContinuation(run, { label, authorization, authorizationRef, evidenceRefs } = {}) {
  const v = await capture(run, label, authorizationRef, evidenceRefs, { authorizationCandidate: authorization });
  return { preflightOnly: true, qualified: true, eligibleContinuationOnly: false, authorMutationAuthorized: false, passedUnattended: false,
    classification: CLASSIFICATION, subtype: SUBTYPE, label, originalState: 'dispatched', originalClaims: 1, originalMutationCalls: v.record.proof.admission.originalMutationCalls, retainedReservation: true,
    nativeHandleClosureBound: true, historicalWorkerOsBirthAvailable: false, continuationDeadlineExpired: v.continuationDeadlineExpired };
}
export async function preparePausedReservedTransportContinuation(run, { label, authorizationRef, evidenceRefs } = {}) {
  need(!run.chain.some(v => v.req === label && v.action === ACTION), 'Registered recovery must replay.');
  let pending = null; try { pending = json(await readRegular(canonical(run, label, RECORD_NAME))); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (pending) { need(equal(pending.authorizationRef, authorizationRef) && equal(pending.evidenceRefs, evidenceRefs), 'Partial registration cannot replace authority/evidence.'); return validatePausedReservedTransportContinuationCandidate(run, pending); }
  return capture(run, label, authorizationRef, evidenceRefs);
}
export async function validatePausedReservedTransportContinuationCandidate(run, record) {
  need(exact(record, recordKeys) && record.historyPrefix?.count === run.chain.length && record.historyPrefix.lastSha256 === run.lastSha256, 'Candidate must bind exact pre-registration prefix.');
  return capture(run, record.label, record.authorizationRef, record.evidenceRefs, { candidate: record });
}
export function pausedReservedTransportRegistrationOf(v) {
  need(v?.qualified === true && v.eligibleContinuationOnly === false && v.record.originalClose !== null && exact(v.record, recordKeys)
    && v.record.proof?.subtype === SUBTYPE && v.record.accounting?.retainedClaims === 1
    && Buffer.isBuffer(v.metaBytes) && sha256(v.metaBytes) === v.record.metaSnapshot.sha256, 'Validated paused-reserved truthful failed-close preparation required.');
  const raw = Buffer.from(JSON.stringify(v.record, null, 2) + '\n'), label = v.record.label;
  return { recordBytes: raw, metaBytes: v.metaBytes, recovery: { kind: 'recovery', action: ACTION, req: label,
    continuation: { file: key(label, RECORD_NAME), sha256: sha256(raw) }, evidence: { [key(label, RECORD_NAME)]: sha256(raw), [key(label, META_NOW_NAME)]: sha256(v.metaBytes) } }, authorMutationAuthorized: false };
}
export async function replayPausedReservedTransportContinuation(run, label) {
  try {
    const rows = run.chain.filter(v => v.req === label && v.action === ACTION); need(rows.length === 1, 'Exactly one dedicated recovery required.');
    const recovery = rows[0], row = await reader().read(canonical(run, label, RECORD_NAME)), record = row.value();
    need(recovery.kind === 'recovery' && recovery.continuation?.file === key(label, RECORD_NAME) && recovery.continuation.sha256 === row.ref.sha256
      && recovery.evidence?.[key(label, RECORD_NAME)] === row.ref.sha256 && recovery.evidence?.[key(label, META_NOW_NAME)] === record.metaSnapshot?.sha256
      && record.historyPrefix?.count + 1 === recovery.seq && record.historyPrefix.lastSha256 === recovery.previousSha256
      && iso(recovery.at) && time(recovery.at) >= time(record.preparedAt) && time(recovery.at) < time(record.budget?.deadlineAt), 'Original registration bytes/prefix/time differ.');
    const v = await capture(run, label, record.authorizationRef, record.evidenceRefs, { candidate: record, recovery });
    delete v.metaBytes; return { ...v, qualified: true, problems: [], recordRef: row.ref };
  } catch (e) { return { qualified: false, eligibleContinuationOnly: false, label, passedUnattended: false, authorMutationAuthorized: false,
    problems: [`${e.code ?? e.name}: ${e.message}`] }; }
}



