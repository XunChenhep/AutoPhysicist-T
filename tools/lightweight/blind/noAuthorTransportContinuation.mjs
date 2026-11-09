// Engineering-only claimed-unreserved transport expiry AFTER confirmed begin/claim.
// No I/O at import, task/control/model mutation, revived claim, or author permit.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { ensure, readRegular, samePath, sha256, within } from './common.mjs';
import { CODEX_CHANNEL, CODEX_SPAWN } from './codexChannel.mjs';
import { taskEventLines } from './operatorEvents.mjs';
import { controlProof, retrySuccessorEvidence } from './safeQueuedCancellation.mjs';
import { replayUnclaimedTransportContinuation } from './unclaimedTransportContinuation.mjs';
import { replayReservedUnstartedContinuation } from './reservedUnstartedContinuation.mjs';
import { proofReadWindow } from './proofReadWindow.mjs';
import { plainPathWindow } from './plainPathWindow.mjs';
import { plainPathBatch } from './plainPathBatch.mjs';
import { readRegularBound } from './readRegularBound.mjs';
import { withOpaqueRefScope, observeOpaqueScopeJob, opaqueRefDigest, sameOpaqueRefFace, markOpaqueScopeFailed } from './opaqueRefScope.mjs';

export const NO_AUTHOR_TRANSPORT_SCHEMA = 'lightweight-codex-no-author-transport-continuation-v1';
export const AUTHORIZATION_SCHEMA = 'lightweight-codex-no-author-transport-authorization-v1';
export const CLEANUP_SCHEMA = 'lightweight-no-author-transport-cleanup-v1';
export const RELAY_SCHEMA = 'lightweight-no-author-transport-relay-v1';
export const CLASSIFICATION = 'no_author_transport_expired_after_engineering_admission';
export const SUBTYPE = 'claimed_unreserved';
export const ACTION = 'codex_no_author_transport_continuation';
export const RECORD_NAME = 'no-author-transport-continuation.json';
export const META_NOW_NAME = 'no-author-transport-continuation.meta-now.json';
export const EVIDENCE_KEYS = Object.freeze(['supervisorResultRef', 'supervisorCaptureRef', 'supervisorStartRef', 'workerBeforeRef', 'workerLedgerRefs', 'cleanupRef', 'relayStatusRef', 'preRetry', 'authorCompletionRefs', 'historicalFailureRefs']);
export const AUTHORIZATION_KEYS = Object.freeze(['schemaVersion', 'source', 'authorized', 'intent', 'verbatimUserReply', 'authorizedAt', 'recordedAt', 'run', 'label', 'taskId', 'callId', 'nativeRunId', 'originalConfigRef', 'originalOriginRef', 'directUserAuthorityRef', 'continuationPermissionRef', 'timeExtensionRef', 'evidenceRefs', 'nonterminalScope', 'resetRequestEpochLimits', 'noStoppedCoordinatorReuse', 'noAdditionalTimeGranted', 'passedUnattended']);
const CODE = 'NO_AUTHOR_TRANSPORT_CONTINUATION_INVALID';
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
const recordKeys = ['schemaVersion', 'label', 'preparedAt', 'run', 'identity', 'intake', 'originalClose', 'historyPrefix', 'authorizationRef', 'evidenceRefs', 'metaSnapshot', 'proof', 'budget', 'accounting', 'passedUnattended', 'authorMutationAuthorized', 'providerOutcomeUnknown'];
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
    && a.intent === 'continue_same_task_after_no_author_transport_expiry' && a.verbatimUserReply === '继续推进'
    && a.nonterminalScope === true && a.resetRequestEpochLimits === false && a.noStoppedCoordinatorReuse === true
    && a.noAdditionalTimeGranted === true && a.passedUnattended === false && a.label === label
    && a.taskId === engine.taskId && a.callId === engine.callId && equal(a.evidenceRefs, evidenceRefs)
    && iso(a.authorizedAt) && iso(a.recordedAt) && time(a.authorizedAt) <= time(a.recordedAt) && time(a.recordedAt) <= Date.now()
    && ['run', 'originalConfigRef', 'originalOriginRef', 'directUserAuthorityRef', 'continuationPermissionRef', 'timeExtensionRef'].every(k => refValid(a[k])), 'Exact original direct-user authority required.');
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
  need(extension.authorizedAt === a.authorizedAt && extension.verbatimUserReply === a.verbatimUserReply
    && permission.schemaVersion === 'native-user-continuation-authorization-v1' && permission.authorized === true
    && permission.taskId === engine.taskId && permission.nativeRunId === a.nativeRunId && permission.authorizedAt === a.authorizedAt && permission.humanReply === a.verbatimUserReply
    && equal(permission.timeExtensionRef, a.timeExtensionRef) && equal(permission.authorityRef, a.directUserAuthorityRef)
    && equal(permission.baseConfigRef, c.continuation.baseConfigRef) && equal(permission.baseOriginRef, c.continuation.baseOriginRef)
    && equal(permission.originalLimits, c.limits) && samePath(permission.segmentRoot ?? '', path.dirname(a.originalConfigRef.file))
    && permission.resetDeadline === false && permission.resetQuotas === false && permission.reuseStoppedCoordinator === false && permission.newScientificTask === false && permission.passedUnattended === false
    && direct.schemaVersion === 'm36-direct-user-authority-v1' && direct.originalAuthorizedAt === a.authorizedAt && direct.latestVerbatimUserReply === a.verbatimUserReply
    && direct.sameTask === true && direct.conversationEventTimeClaimed === false && direct.resetQuotas === false && direct.reuseStoppedCoordinator === false && direct.passedUnattended === false,
    'Existing direct-user permission and exact same time authority must be retained, never recreated or extended.');
  need(historical || time(extension.newDeadlineAt) > Date.now(), 'Registration cannot authorize an expired finite segment.');
  return { a, c, origin, budget: { nativeRunId: a.nativeRunId, taskId: engine.taskId, originalDeadlineAt: baseOrigin.deadlineAt, deadlineAt: extension.newDeadlineAt,
    authorizedAt: a.authorizedAt, maxRequests: c.limits.maxRequests, maxEpochs: c.limits.maxEpochs, maxDurationMs: c.limits.maxDurationMs, noAdditionalTimeGranted: true, resetRequestEpochLimits: false, stoppedCoordinatorReusable: false } };
}

const cleanupKeys = ['schemaVersion', 'run', 'configRef', 'supervisorResultRef', 'supervisorCaptureRef', 'supervisorStartRef', 'worker', 'coordinator', 'guard', 'observedAt', 'closed', 'cleanupConfirmed', 'remainingOwned', 'unverifiedPids', 'historicalCleanupRef', 'priorCimRawRef', 'nativeCimRawRef', 'automaticRetry', 'automaticResume'];
function filetimeBirth(v) {
  need(typeof v === 'string' && /^[1-9][0-9]{1,19}$/.test(v), 'Real native FILETIME required.');
  const ms = Number(BigInt(v) / 10000n - 11644473600000n); need(Number.isSafeInteger(ms), 'Invalid native FILETIME.'); return new Date(ms).toISOString();
}
async function historicalBaseline(run, cleanup, r) {
  need(refValid(cleanup.historicalCleanupRef) && refValid(cleanup.priorCimRawRef), 'Pinned historical actual empty CIM required.');
  const old = (await r.read(cleanup.historicalCleanupRef.file, cleanup.historicalCleanupRef)).value(), cim = (await r.read(cleanup.priorCimRawRef.file, cleanup.priorCimRawRef)).value();
  need(old.schemaVersion === 'lightweight-unclaimed-transport-cleanup-v1' && equal(old.run, cleanup.run) && old.closed === true && old.cleanupConfirmed === true
    && old.remainingOwned?.length === 0 && old.unverifiedPids?.length === 0 && old.nativeCim?.source === 'native-cim' && old.nativeCim.complete === true
    && old.nativeCim.owned?.length === 0 && old.nativeCim.unverifiedPids?.length === 0 && old.nativeCim.queriedAt === old.observedAt
    && iso(old.observedAt) && time(old.observedAt) <= time(cleanup.observedAt), 'Original historical cleanup must remain a truthful completed observation.');
  const oldPids = old.nativeCim.trackedPids;
  need(Array.isArray(oldPids) && oldPids.length > 0 && new Set(oldPids.map(v => v.pid)).size === oldPids.length
    && oldPids.every(v => exact(v, ['pid', 'absent', 'directDescendants']) && Number.isSafeInteger(v.pid) && v.pid > 0 && v.absent === true && equal(v.directDescendants, []))
    && exact(cim, ['observedAt', 'rows']) && cim.observedAt === old.observedAt && Array.isArray(cim.rows) && cim.rows.length > 0
    && cim.rows.every(v => exact(v, ['ProcessId', 'ParentProcessId']) && Number.isSafeInteger(v.ProcessId) && v.ProcessId >= 0 && Number.isSafeInteger(v.ParentProcessId) && v.ParentProcessId >= 0)
    && new Set(cim.rows.map(v => v.ProcessId)).size === cim.rows.length
    && oldPids.every(v => cim.rows.every(row => row.ProcessId !== v.pid && row.ParentProcessId !== v.pid)), 'Actual prior raw CIM must prove every historical numeric PID/edge absent.');
  const bindings = [];
  for (const row of run.chain.filter(v => v.action === 'codex_unclaimed_transport_continuation')) {
    const file = path.resolve(run.dir, row.continuation?.file ?? ''); need(within(run.dir, file), 'Old record path escapes run.');
    const record = (await r.read(file)).value();
    if (equal(record.evidenceRefs?.cleanupRef, cleanup.historicalCleanupRef)) {
      const proof = await replayUnclaimedTransportContinuation(run, row.req);
      need(proof.qualified === true && proof.eligibleContinuationOnly === true && equal(proof.record.evidenceRefs.cleanupRef, cleanup.historicalCleanupRef), 'Historical actual absence must replay its complete original registered protocol.');
      bindings.push(row);
    }
  }
  need(bindings.length === 1 && refValid(old.supervisorCaptureRef), 'Exactly one original registered historical cleanup binding required.');
  const captured = (await r.read(old.supervisorCaptureRef.file, old.supervisorCaptureRef)).value();
  need(captured.captureComplete === true && iso(captured.completed) && time(captured.completed) <= time(old.observedAt), 'Original historical capture closure must precede actual empty CIM.');
  return { pids: new Set(oldPids.map(v => v.pid)), cutoff: Math.max(time(captured.completed), time(old.observedAt)) };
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
    const cutoff = currentPids.has(pid) ? Math.max(time(completedAt), historic.pids.has(pid) ? historic.cutoff : 0) : historic.cutoff;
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
async function engineeringOf(run, engine, refs, auth, r, prefix, claimRow, dispatch) {
  const result = (await r.read(refs.supervisorResultRef.file, refs.supervisorResultRef)).value(), capture = (await r.read(refs.supervisorCaptureRef.file, refs.supervisorCaptureRef)).value(), start = (await r.read(refs.supervisorStartRef.file, refs.supervisorStartRef)).value();
  const transport = result.lastWorkerTransport, failed = transport?.workerFailure, workerEpoch = prefix.filter(v => v.kind === 'epoch').length, claim = claimRow.value();
  const supervisorIdentityBound = Object.hasOwn(result, 'nativeRunId') && Object.hasOwn(result, 'taskId') && result.nativeRunId === auth.a.nativeRunId && result.taskId === engine.taskId;
  const supervisorIdentityOmitted = !Object.hasOwn(result, 'nativeRunId') && !Object.hasOwn(result, 'taskId');
  need(result.schemaVersion === 'native-continuation-supervisor-result-v1' && result.passed === false && result.passedUnattended === false && result.originalFinalAuditPassed === false
    && result.stopLatched === true && result.automaticRetry === false && result.automaticResume === false && result.nativeReady === false
    && (supervisorIdentityBound || supervisorIdentityOmitted) && result.authorEntries === 0 && result.modelCalls === 0 && equal(result.records, [])
    && transport?.closed === true && transport.code === 1 && transport.signal === null && transport.unconfirmedPid === null && transport.stopWhy === null
    && transport.resultSeen === true && transport.resultIdentityBound === true && transport.resultAction === 'pause'
    && transport.authorEntries === 0 && transport.originalMutationCalls === 2 && [null, true].includes(transport.cleanupConfirmed)
    && failed?.schemaVersion === 'native-execution-worker-result-v1' && equal(failed, result.workerFailure)
    && failed.identityBound === true && failed.diagnosticOnly === true && failed.nativeRunId === auth.a.nativeRunId && failed.taskId === engine.taskId
    && failed.failed === true && failed.action === 'pause' && failed.stopLatched === true && failed.originalOperationStillUnconfirmed === false
    && failed.authorEntries === 0 && failed.originalMutationCalls === 2 && failed.epoch === workerEpoch
    && failed.code === 'EXECUTION_QUALIFICATION_WITNESS_HARNESS_OR_CONTROL_CHANGED' && failed.firstStopReason?.code === failed.code
    && failed.configSha256 === auth.a.originalConfigRef.sha256, 'Exact qualified begin/claim-only failed owned worker required; null or prior bootstrap evidence is not equivalent.');
  need(capture.schema === 'm19-live-capture-result-v1' && start.schema === 'm19-live-capture-start-v1'
    && capture.captureComplete === true && capture.spawned === true && start.spawned === true && capture.spawnError === null && start.spawnError === null
    && capture.exitCode === 1 && capture.wrapperExitCode === 1 && capture.signal === null && equal(capture.failures, [])
    && capture.pid === start.pid && capture.started === start.started && capture.command === start.command && equal(capture.args, start.args)
    && start.args?.length === 5 && path.basename(start.args[0]) === 'supervisor.mjs' && start.args[1] === '--execute'
    && samePath(start.args[2], auth.a.originalConfigRef.file) && start.args[3] === auth.a.originalConfigRef.sha256 && Number(start.args[4]) === auth.a.originalConfigRef.bytes
    && iso(capture.started) && iso(capture.completed) && time(capture.completed) >= time(capture.started)
    && samePath(path.dirname(refs.supervisorResultRef.file), capture.directory) && capture.stdoutBytes === refs.supervisorResultRef.bytes
    && capture.stderrBytes === 0 && capture.logCompletion?.length === 2 && new Set(capture.logCompletion.map(v => v.kind)).size === 2
    && capture.logCompletion.every(v => ['stdout', 'stderr'].includes(v.kind) && v.opened === true && v.finished === true && v.failed === false), 'Complete original native capture/config/actual failed exit required.');
  need(Number.isSafeInteger(transport.pid) && transport.pid > 0 && Number.isSafeInteger(capture.pid) && capture.pid > 0 && capture.pid !== transport.pid
    && iso(transport.bornAt) && time(transport.bornAt) >= time(capture.started) && time(transport.bornAt) <= time(capture.completed)
    && claim.pid === transport.pid && claim.epoch === workerEpoch && dispatch.epoch === workerEpoch, 'Native worker ownership and original claim epoch/PID differ.');
  const workerRoot = path.join(path.dirname(auth.a.originalConfigRef.file), `worker-${String(workerEpoch).padStart(4, '0')}`), workerNames = await names(workerRoot);
  need(samePath(refs.workerBeforeRef.file, path.join(workerRoot, '000003-before.json'))
    && refs.workerLedgerRefs.length === workerNames.length && new Set(refs.workerLedgerRefs.map(v => path.resolve(v.file))).size === refs.workerLedgerRefs.length
    && equal(refs.workerLedgerRefs.map(v => path.basename(v.file)).sort(), workerNames)
    && refs.workerLedgerRefs.every(v => samePath(path.dirname(v.file), workerRoot)), 'Exact entire original worker ledger inventory required.');
  const observed = await proofReadWindow(refs.workerLedgerRefs, async pin => [path.basename(pin.file), await r.read(pin.file, pin)]);
  const ledger = new Map(observed), requiredNames = ['000001-before.json', '000001-after.json', '000002-before.json', '000002-after.json', '000003-before.json'];
  need(requiredNames.every(v => ledger.has(v)) && workerNames.every(v => requiredNames.includes(v) || /^00000[123]-observe-\d{2}-(?:original-false|independent-supplement)\.json$/.test(v)), 'Only confirmed begin/claim plus prepare-only reserve and their opaque observations allowed.');
  for (const name of workerNames.filter(v => v.includes('-observe-'))) {
    const opposite = name.endsWith('-original-false.json') ? name.replace('-original-false.json', '-independent-supplement.json') : name.replace('-independent-supplement.json', '-original-false.json');
    need(ledger.has(opposite), 'An observation must retain both original false and independent evidence.');
  }
  const before = [1, 2, 3].map(v => ledger.get(`00000${v}-before.json`).value()), after = [1, 2].map(v => ledger.get(`00000${v}-after.json`).value());
  for (const [index, value] of before.entries()) {
    need(value.epoch === workerEpoch && value.snapshot?.workerEpoch === workerEpoch && value.snapshot.epoch === workerEpoch - (index === 0 ? 1 : 0)
      && value.nativeReady === false && value.originalGuardNotOverridden === true && value.snapshot.bound === true
      && value.snapshot.permit === null && value.snapshot.reservationBound === false
      && value.decision?.action === ['begin', 'claim', 'reserve'][index] && (value.decision.req ?? null) === (index === 0 ? null : engine.label)
      && value.snapshot.requests?.find(v => v.label === engine.label)?.state === (index === 2 ? 'dispatched' : 'queued'), 'Worker before-entry epoch/decision/permit identity differs.');
  }
  need(equal(ledger.get('000003-before.json').ref, refs.workerBeforeRef), 'Last prepare-before pin differs.');
  const epochRows = prefix.filter(v => v.kind === 'epoch' && v.epoch === workerEpoch);
  need(epochRows.length === 1 && epochRows[0].takeover === false && epochRows[0].seq > (prefix.find(v => v.kind === 'transition' && v.req === engine.label && v.from === null)?.seq ?? Infinity)
    && epochRows[0].seq < dispatch.seq && !epochRows[0].completesInterruptedBegin
    && time(epochRows[0].at) >= time(transport.bornAt) && time(claim.claimedAt) >= time(epochRows[0].at)
    && time(dispatch.at) >= time(claim.claimedAt) && time(dispatch.at) <= time(capture.completed)
    && after[0].action === 'begin' && (after[0].req ?? null) === null && after[0].originalMethod === 'beginEpoch'
    && after[0].originalResult?.epoch === workerEpoch && after[0].originalResult.takeover === false && equal(after[0].originalResult.inFlight, [])
    && after[0].originalResult.label === epochRows[0].label && !after[0].originalResult.completedInterruptedBegin
    && after[1].action === 'claim' && after[1].req === engine.label && after[1].originalMethod === 'claim'
    && after[1].originalResult?.claimed === true && after[1].originalResult.label === engine.label && after[1].originalResult.epoch === workerEpoch
    && after[1].originalResult.dispatchedInEpoch === 1 && after[1].originalResult.rotation === run.config.rotation
    && !after[1].originalResult.alreadyClaimed && !after[1].originalResult.completedInterruptedClaim && !dispatch.completesInterruptedClaim
    && equal(after[1].originalResult.spawn, { channel: CODEX_CHANNEL, prompt: claim.prompt, packetDir: claim.packetDir, manifestFile: claim.manifestFile, claimToken: claim.token })
    && after.every(v => v.nativeReady === false && v.automaticRetry === false), 'Original confirmed begin/claim after-results must match exact epoch/dispatch/claim evidence.');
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
    && cleanup.automaticRetry === false && cleanup.automaticResume === false && refValid(cleanup.nativeCimRawRef), 'Actual post-close cleanup, not invented numeric absence, required.');
  const historic = await historicalBaseline(run, cleanup, r), currentPids = new Set([capture.pid, transport.pid, guard.childPid]), requiredPids = new Set([...historic.pids, ...currentPids]), completions = [];
  const originalLabels = new Set(prefix.filter(v => v.kind === 'transition').map(v => v.req));
  for (const request of run.requests.values()) {
    if (!originalLabels.has(request.label)) continue;
    const launch = canonical(run, request.label, 'codex-launch'); if (await absent(launch)) continue;
    need(request.label !== engine.label, 'Target has launcher artifacts.'); await plain(launch);
    const entries = await fs.readdir(launch, { withFileTypes: true });
    if (entries.length === 1 && entries[0].name === 'reserved.json' && entries[0].isFile()) {
      const v = await replayReservedUnstartedContinuation(run, request.label);
      need(v.eligibleContinuationOnly === true && v.proof?.noAuthorLaunchAnswerPublication === true, 'Old reservation-only directory requires its own exact complete protocol.');
      await r.read(path.join(launch, 'reserved.json')); continue;
    }
    const file = path.join(launch, 'completion.json'), pin = refs.authorCompletionRefs.find(v => samePath(v.file, file)); need(pin, 'Every prefix author completion requires an immutable pin.');
    const v = (await r.read(file, pin)).value(); need(v.closeConfirmed === true && v.cleanupConfirmed === true && v.logsComplete === true && equal(v.remainingOwned, []) && equal(v.unverifiedDescendantPids, []) && equal(v.cleanupErrors, []), 'Every original author and descendant cleanup must be complete.');
    for (const pid of [v.pid, v.authorPid, v.rootPid, v.rootIdentity?.pid, v.rootIdentity?.parentPid, ...(v.ownedPids ?? []), ...(v.owned ?? []).map(row => row.pid)]) if (Number.isSafeInteger(pid) && pid > 0) requiredPids.add(pid);
    completions.push(pin);
  }
  need(completions.length === refs.authorCompletionRefs.length && new Set(refs.authorCompletionRefs.map(v => v.file)).size === refs.authorCompletionRefs.length, 'Author completion inventory must be exact to registration prefix.');
  const cim = (await r.read(cleanup.nativeCimRawRef.file, cleanup.nativeCimRawRef)).value(); need(cim.observedAt === cleanup.observedAt, 'Current raw CIM observation time differs.');
  const identities = currentIdentityAbsence(cim, requiredPids, historic, currentPids, capture.completed);
  await proofReadWindow(refs.historicalFailureRefs, async pin => { await r.readOpaque(pin.file, pin); });
  const relay = (await r.read(refs.relayStatusRef.file, refs.relayStatusRef)).value(), body = relay.body;
  need(exact(relay, ['schemaVersion', 'source', 'method', 'url', 'status', 'observedAt', 'body']) && relay.schemaVersion === RELAY_SCHEMA && relay.source === 'original-loopback-get' && relay.method === 'GET'
    && run.config.relayOrigin && relay.url === run.config.relayOrigin.replace(/\/$/, '') + '/__status' && relay.status === 200 && iso(relay.observedAt)
    && time(relay.observedAt) >= time(capture.completed) && time(relay.observedAt) <= time(auth.a.recordedAt)
    && exact(body, ['model', 'runtimeRoot', 'retention', 'pending', 'orphaned']) && body.model === run.config.relayModel && samePath(body.runtimeRoot ?? '', run.config.relayRuntime)
    && equal(body.retention, { enabled: false }) && equal(body.pending, []) && equal(body.orphaned, []), 'Actual post-close neutral original relay GET must prove no pending/orphan/retained response.');
  const admission = { subtype: SUBTYPE, workerEpoch, epochBeforeBegin: workerEpoch - 1, epochAfterBegin: workerEpoch, originalMutationCalls: 2,
    confirmedOperations: [{ action: 'begin', originalMethod: 'beginEpoch', beforeRef: ledger.get('000001-before.json').ref, afterRef: ledger.get('000001-after.json').ref, chainSeq: epochRows[0].seq, chainSha256: epochRows[0].sha256 },
      { action: 'claim', originalMethod: 'claim', beforeRef: ledger.get('000002-before.json').ref, afterRef: ledger.get('000002-after.json').ref, chainSeq: dispatch.seq, chainSha256: dispatch.sha256 }],
    retainedClaims: 1, reservationRef: null, noAuthorEntry: true, ephemeralPermitReusable: false };
  return { workerRoot, workerNames, workerIdentity: cleanup.worker, coordinatorIdentity: cleanup.coordinator, cleanupRef: refs.cleanupRef,
    ledger: refs.workerLedgerRefs, completions, identities, admission,
    boundary: { epoch: workerEpoch, workerSpawnObservedAt: transport.bornAt, supervisorClosedAt: capture.completed, workerQualificationCompleted: true, supervisorQualificationBound: supervisorIdentityBound, failureCode: failed.code },
    noTakeEntryOrAuthorLaunch: true, historicalWorkerOsBirthAvailable: false, nativeHandleClosureBound: true };
}
async function capture(...args) {
  // Ends before any registration/write; nested read-only captures borrow this owner.
  return withOpaqueRefScope(() => captureProof(...args));
}
async function captureProof(run, label, authorizationRef, refs, { candidate = null, recovery = null, authorizationCandidate = null } = {}) {
  need(/^req-\d{4,}$/.test(label) && run.config.authorChannel === CODEX_CHANNEL, 'Exact Codex request required.');
  need(exact(refs, EVIDENCE_KEYS) && exact(refs.preRetry, ['metaRef', 'stateRef', 'controlRef']) && Object.values(refs.preRetry).every(refValid)
    && ['supervisorResultRef', 'supervisorCaptureRef', 'supervisorStartRef', 'workerBeforeRef', 'cleanupRef', 'relayStatusRef'].every(k => refValid(refs[k]))
    && Array.isArray(refs.workerLedgerRefs) && refs.workerLedgerRefs.length >= 5 && refs.workerLedgerRefs.every(refValid)
    && ['authorCompletionRefs', 'historicalFailureRefs'].every(k => Array.isArray(refs[k]) && refs[k].length > 0 && refs[k].every(refValid)), 'Complete exact pinned external evidence required.');
  const r = reader(), runRef = await chainBound(run, r), request = run.requests.get(label), records = run.chain.filter(v => v.req === label), transitions = records.filter(v => v.kind === 'transition'), intake = transitions[0], dispatch = transitions[1];
  need(['dispatched', 'closed'].includes(request?.state) && request.claims === 1 && request.abandoned?.length === 0 && transitions.length === (request.state === 'dispatched' ? 2 : 3)
    && intake?.from === null && intake.to === 'queued' && dispatch?.from === 'queued' && dispatch.to === 'dispatched' && records.every(v => v.kind === 'transition' || v.kind === 'recovery' && v.action === ACTION), 'Exactly one retained original claim and no reservation/publication required.');
  const folder = canonical(run, label, ''), stateNames = await names(folder), allowed = ['identity.json', 'packet-manifest.json', 'request.txt', 'dispatch.claim.json', 'closed.json', META_NOW_NAME, ...(candidate ? [RECORD_NAME] : [])];
  need(['identity.json', 'packet-manifest.json', 'request.txt', 'dispatch.claim.json'].every(v => stateNames.includes(v)) && stateNames.every(v => allowed.includes(v)), 'Hidden/unknown/claim/reservation/launch/answer artifacts forbidden.');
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
  const prefixCount = candidate?.historyPrefix.count ?? run.chain.length, prefixHash = prefixCount ? run.chain[prefixCount - 1]?.sha256 : runRef.sha256;
  need(Number.isSafeInteger(prefixCount) && prefixCount >= intake.seq && prefixHash === (candidate?.historyPrefix.lastSha256 ?? run.lastSha256), 'Original prefix changed.');
  const prefix = run.chain.slice(0, prefixCount);
  const auth = await authorizationOf(run, label, engine, authorizationRef, refs, r, !!recovery, authorizationCandidate), engineering = await engineeringOf(run, engine, refs, auth, r, prefix, claimRow, dispatch);
  const taskRoot = path.join(run.config.tasksRoot, engine.taskId), callRoot = path.join(taskRoot, 'calls', engine.callId), callNames = await names(callRoot);
  need(['inputs.json', 'meta.json', 'request.md'].every(v => callNames.includes(v)) && callNames.every(v => ['inputs.json', 'meta.json', 'request.md', 'records-summary.md'].includes(v)), 'Answer/partial/ops/hidden call evidence forbids recovery.');
  await proofReadWindow(callNames.filter(v => v !== 'meta.json'), async name => { const row = await r.readOpaque(path.join(callRoot, name)); if (name === 'request.md') need(row.ref.sha256 === identity.prompt.sha256, 'Engine request differs.'); });
  const metaRow = await r.read(path.join(callRoot, 'meta.json')), current = metaRow.value(), baselineRow = await r.read(refs.preRetry.metaRef.file, refs.preRetry.metaRef), baseline = baselineRow.value();
  need(Object.values(refs.preRetry).every(pin => ![run.dir, run.config.tasksRoot, run.config.relayRuntime, run.config.packetsRoot].filter(Boolean).some(root => within(root, pin.file))), 'External original snapshots required, not live mutable references.');
  need(baseline.callId === engine.callId && baseline.stageId === engine.stageId && baseline.channel === (engine.channel ?? 'api') && baseline.model?.id === run.config.relayModel && baseline.status === 'unknown'
    && !baseline.receipt && !baseline.resolution && !['answer', 'response', 'partial', 'published'].some(k => Object.hasOwn(baseline, k)) && baseline.history?.length === 3
    && equal(baseline.history.map(v => v.status), ['prepared', 'sent', 'unknown']) && baseline.history.every(v => iso(v.at)) && baseline.preparedAt === baseline.history[0].at
    && time(baseline.history[0].at) <= time(baseline.history[1].at) && time(baseline.history[2].at) - time(baseline.history[1].at) >= 5400000 && time(baseline.history[2].at) - time(baseline.history[1].at) <= 5460000
    && baseline.endedAt === baseline.history[2].at && time(baseline.endedAt) >= time(claim.claimedAt) && time(baseline.endedAt) >= time(dispatch.at)
    && time(baseline.endedAt) >= time(engineering.boundary.workerSpawnObservedAt) && time(baseline.endedAt) <= time(engineering.boundary.supervisorClosedAt),
  'Actual prepared/sent/unknown 90-minute transport expiry must occur before the owned worker closes; no fabricated Stop snapshot.');
  const state = (await r.read(refs.preRetry.stateRef.file, refs.preRetry.stateRef)).value(), control = (await r.read(refs.preRetry.controlRef.file, refs.preRetry.controlRef)).value();
  need(state.machine?.kind === 'technical_pause' && state.machine.cause === 'call_outcome_unknown' && state.position?.stageId === engine.stageId && state.openCall?.callId === engine.callId && state.openCall.stageId === engine.stageId
    && control.modelId === run.config.relayModel && control.requestLimit === auth.budget.maxRequests && control.request === 'none' && typeof control.auto === 'boolean', 'Pinned preRetry state/control must be original unknown pause, not user Stop/Pause.');
  let resolution = null; await r.read(path.join(taskRoot, 'run/events.jsonl')); const lines = await taskEventLines(run.config.tasksRoot, engine.taskId);
  if (!metaRow.raw.equals(baselineRow.raw)) {
    const old = { ...current }; delete old.resolution;
    need(recovery && equal(old, baseline) && exact(current.resolution, ['exit', 'at']) && current.resolution.exit === 'retry_after_check', 'Only post-registration exact original retry resolution may advance old unknown metadata.');
    const matches = [];
    for (const row of run.chain.filter(v => v.seq > recovery.seq && v.control?.action === 'exit')) { const exit = await controlProof(run, row, engine, 'exit', lines);
      if (exit && time(current.resolution.at) >= time(exit.event.at) && time(current.resolution.at) <= time(exit.respondedAt) && time(current.resolution.at) >= time(recovery.at)) {
        const successor = await retrySuccessorEvidence(run, engine, baseline, current, exit); need(successor && time(successor.preparedAt) >= time(recovery.at), 'Actual fresh separately accounted same-stage successor required.');
        await r.read(path.join(run.dir, ...exit.intent.split('/'))); await r.read(path.join(run.config.tasksRoot, engine.taskId, 'calls', successor.callId, 'meta.json')); matches.push({ ...exit, exit: 'retry_after_check', at: current.resolution.at, successor });
      }
    }
    need(matches.length === 1, 'Unique accepted chained post-registration guarded exit required.'); resolution = matches[0];
    let competing = 0; for (const v of await fs.readdir(path.join(taskRoot, 'calls'), { withFileTypes: true })) { need(v.isDirectory() && /^call-[a-f0-9-]{36}$/.test(v.name), 'Unknown call inventory.'); if (v.name === engine.callId) continue; const m = (await r.read(path.join(taskRoot, 'calls', v.name, 'meta.json'))).value(); if (m.stageId === engine.stageId && time(m.preparedAt) >= time(recovery.at) && time(m.preparedAt) <= time(resolution.successor.preparedAt)) competing++; }
    need(competing === 1, 'Ambiguous fresh successor.');
  } else if (!recovery) {
    need((await r.read(path.join(taskRoot, 'run/state.json'))).raw.equals((await r.read(refs.preRetry.stateRef.file, refs.preRetry.stateRef)).raw)
      && (await r.read(path.join(taskRoot, 'control.json'))).raw.equals((await r.read(refs.preRetry.controlRef.file, refs.preRetry.controlRef)).raw), 'Current engine state/control drifted before registration.');
  }
  const relayId = String(identity.relay?.id ?? ''); need(/^\d+$/.test(relayId), 'Original relay id required.');
  const abortedName = `req-${relayId}-aborted.json`, relayPattern = new RegExp(`(?:^|[.-])(?:req|resp)-${relayId}(?:[.-]|$)`);
  const relayClean = async () => {
    let archive = null;
    for (const name of ['inbox', 'done', 'outbox']) {
      const dir = path.join(run.config.relayRuntime, name); await plain(dir);
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        if (!relayPattern.test(entry.name)) continue;
        need(name === 'done' && entry.name === abortedName && entry.isFile()
          && identity.relay.requestName === `req-${relayId}.json` && digest(identity.relay.inboxSha256), 'Only the exact hash-bound aborted original relay request may remain.');
        const row = await r.read(path.join(dir, entry.name));
        need(refValid(row.ref) && row.ref.sha256 === identity.relay.inboxSha256, 'Aborted relay archive differs from anchored original inbox bytes.'); archive = row.ref;
      }
    }
    return archive;
  };
  const abortedRelayRequestRef = await relayClean();
  let originalClose = null;
  if (stateNames.includes('closed.json')) { const row = await r.read(canonical(run, label, 'closed.json')), v = row.value();
    need(v.label === label && v.from === 'dispatched' && iso(v.closedAt) && time(v.closedAt) >= time(auth.a.recordedAt) && v.authorCopies?.length === 0 && v.acceptanceLost?.lost === true
      && v.acceptanceLost.reasons?.some(v => v.code === 'codex_closed_unsupported') && typeof v.reason === 'string' && v.reason.trim().length > 0 && !v.queuedCancellation
      && v.noAuthorTransportExpiry?.schemaVersion === NO_AUTHOR_TRANSPORT_SCHEMA && v.noAuthorTransportExpiry.classification === CLASSIFICATION && v.noAuthorTransportExpiry.subtype === SUBTYPE
      && equal(v.noAuthorTransportExpiry.authorizationRef, authorizationRef)
      && equal(v.noAuthorTransportExpiry.metaSnapshot, { file: key(label, META_NOW_NAME), bytes: baselineRow.raw.length, sha256: baselineRow.ref.sha256 }), 'Original truthful unsupported failure must remain unchanged.');
    if (request.state === 'closed') { const close = transitions[2]; need(close.from === 'dispatched' && close.to === 'closed' && close.evidence?.[key(label, 'closed.json')] === row.ref.sha256 && close.seq < (recovery?.seq ?? Infinity), 'Original failed close must be anchored before recovery.'); originalClose = { seq: close.seq, chainSha256: close.sha256, reference: row.ref, acceptanceLost: v.acceptanceLost }; }
  }
  need(request.state !== 'closed' || originalClose, 'Closed original needs exact failed close.');
  const accounting = { intakenRequests: new Set(prefix.filter(v => v.kind === 'transition').map(v => v.req)).size, originalEpochs: prefix.filter(v => v.kind === 'epoch').length, retainedClaims: 1, originalRequestRemainsUnansweredAndCharged: true, resetsRequestEpochLimits: false };
  const proof = { classification: CLASSIFICATION, subtype: SUBTYPE, from: 'dispatched', noAuthorLaunchAnswerPublication: true, originalClaimRetained: true, reservationPresent: false, admission: engineering.admission, engineCall: { taskId: engine.taskId, callId: engine.callId, stageId: engine.stageId, status: 'unknown', metaSha256: baselineRow.ref.sha256, requestSha256: identity.prompt.sha256 },
    expiry: { preparedAt: baseline.history[0].at, sentAt: baseline.history[1].at, unknownAt: baseline.history[2].at, observedElapsedMs: time(baseline.history[2].at) - time(baseline.history[1].at), historicalSentMetaSnapshotAvailable: false, abortedRelayRequestRef }, engineering: { ...engineering, workerRoot: undefined }, ephemeralPermitReusable: false };
  delete proof.engineering.workerRoot; delete proof.engineering.workerNames; delete proof.engineering.admission;
  const record = { schemaVersion: NO_AUTHOR_TRANSPORT_SCHEMA, label, preparedAt: candidate?.preparedAt ?? new Date().toISOString(), run: runRef, identity: identityRow.ref, intake: { seq: intake.seq, chainSha256: intake.sha256 }, originalClose,
    historyPrefix: { count: prefixCount, lastSha256: prefixHash }, authorizationRef, evidenceRefs: refs, metaSnapshot: { file: canonical(run, label, META_NOW_NAME), bytes: baselineRow.raw.length, sha256: baselineRow.ref.sha256 }, proof, budget: auth.budget, accounting, passedUnattended: false, authorMutationAuthorized: false, providerOutcomeUnknown: true };
  need(iso(record.preparedAt) && time(record.preparedAt) >= time(auth.a.recordedAt) && time(record.preparedAt) <= Date.now() && time(record.preparedAt) < time(auth.budget.deadlineAt), 'Registration time must bind direct authority and finite added time.');
  if (candidate) need(exact(candidate, recordKeys) && equal(candidate, record), 'Candidate changed exact proof/evidence/accounting.');
  if (stateNames.includes(META_NOW_NAME)) need((await r.read(canonical(run, label, META_NOW_NAME), record.metaSnapshot)).raw.equals(baselineRow.raw), 'Canonical original unknown snapshot changed.');
  if (stateNames.includes(RECORD_NAME)) need(equal((await r.read(canonical(run, label, RECORD_NAME))).value(), record), 'Immutable recovery record changed.');
  await r.end(); need(equal(await relayClean(), abortedRelayRequestRef), 'Aborted relay archive inventory changed during proof.'); need(equal(await names(engineering.workerRoot), engineering.workerNames) && equal(await names(folder), stateNames) && equal(await names(callRoot), callNames) && equal(await packetNames(packetRoot), Object.keys(manifest.files).sort())
    && equal(await names(path.join(run.dir, 'chain')), run.chain.map(v => v.file).sort()) && equal(await names(path.join(run.dir, 'heads')), run.chain.map(v => v.file).sort()), 'Inventories changed in proof window.');
  need(recovery || time(auth.budget.deadlineAt) > Date.now(), 'Time expired while preparing; record cannot release an author.');
  const resumedContinuation = { resumed: resolution !== null, resolution };
  const evidence = { classification: CLASSIFICATION, currentEngineCall: { ...proof.engineCall, resolution: current.resolution ?? null, currentMetaSha256: metaRow.ref.sha256 },
    preRetryRefs: refs.preRetry, cleanupRef: refs.cleanupRef, relayStatusRef: refs.relayStatusRef, supervisorResultRef: refs.supervisorResultRef, supervisorCaptureRef: refs.supervisorCaptureRef,
    authorCompletionRefs: refs.authorCompletionRefs, originalClose, resumedContinuation };
  return { qualified: true, eligibleContinuationOnly: !!recovery && resolution !== null, label, classification: CLASSIFICATION, subtype: SUBTYPE, passedUnattended: false, authorMutationAuthorized: false, providerOutcomeUnknown: true, budget: auth.budget, proof: { ...proof, resolution }, evidence,
    resumedContinuation: { resumed: resolution !== null, resolution }, continuationDeadlineExpired: time(auth.budget.deadlineAt) <= Date.now(), originalAcceptanceLost: originalClose?.acceptanceLost ?? null, record, metaBytes: baselineRow.raw, authorizationRef };
}

/** Prospective preflight is not registered eligibility or an author capability. */
export async function preflightNoAuthorTransportContinuation(run, { label, authorization, authorizationRef, evidenceRefs } = {}) {
  const v = await capture(run, label, authorizationRef, evidenceRefs, { authorizationCandidate: authorization });
  return { preflightOnly: true, qualified: true, eligibleContinuationOnly: false, authorMutationAuthorized: false, passedUnattended: false,
    classification: CLASSIFICATION, subtype: SUBTYPE, label, originalState: 'dispatched', originalClaims: 1, originalMutationCalls: 2,
    nativeHandleClosureBound: true, historicalWorkerOsBirthAvailable: false, continuationDeadlineExpired: v.continuationDeadlineExpired };
}
export async function prepareNoAuthorTransportContinuation(run, { label, authorizationRef, evidenceRefs } = {}) {
  need(!run.chain.some(v => v.req === label && v.action === ACTION), 'Registered recovery must replay.');
  let pending = null; try { pending = json(await readRegular(canonical(run, label, RECORD_NAME))); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (pending) { need(equal(pending.authorizationRef, authorizationRef) && equal(pending.evidenceRefs, evidenceRefs), 'Partial registration cannot replace authority/evidence.'); return validateNoAuthorTransportContinuationCandidate(run, pending); }
  return capture(run, label, authorizationRef, evidenceRefs);
}
export async function validateNoAuthorTransportContinuationCandidate(run, record) {
  need(exact(record, recordKeys) && record.historyPrefix?.count === run.chain.length && record.historyPrefix.lastSha256 === run.lastSha256, 'Candidate must bind exact pre-registration prefix.');
  return capture(run, record.label, record.authorizationRef, record.evidenceRefs, { candidate: record });
}
export function noAuthorTransportRegistrationOf(v) {
  need(v?.qualified === true && v.eligibleContinuationOnly === false && v.record.originalClose !== null && exact(v.record, recordKeys)
    && v.record.proof?.subtype === SUBTYPE && v.record.accounting?.retainedClaims === 1
    && Buffer.isBuffer(v.metaBytes) && sha256(v.metaBytes) === v.record.metaSnapshot.sha256, 'Validated claimed-unreserved truthful failed-close preparation required.');
  const raw = Buffer.from(JSON.stringify(v.record, null, 2) + '\n'), label = v.record.label;
  return { recordBytes: raw, metaBytes: v.metaBytes, recovery: { kind: 'recovery', action: ACTION, req: label,
    continuation: { file: key(label, RECORD_NAME), sha256: sha256(raw) }, evidence: { [key(label, RECORD_NAME)]: sha256(raw), [key(label, META_NOW_NAME)]: sha256(v.metaBytes) } }, authorMutationAuthorized: false };
}
export async function replayNoAuthorTransportContinuation(run, label) {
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

