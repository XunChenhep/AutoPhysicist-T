// One append-only engineering continuation after a completed launch rejected solely
// for bounded stdout 503 reconnect diagnostics. Never compaction/busy recovery.
// This module has no import-time I/O, writes, HTTP, process launch or author permit.
// In particular, a recovery proof is NEVER a publication or formal acceptance proof.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { ensure, samePath, sha256, within } from './common.mjs';
import { CODEX_CHANNEL, auditCodexChannel, codexPromptForManifest, parseCodexTranscript } from './codexChannel.mjs';
import { DIRECT_INPUT_PROTOCOL } from './codexReadTransport.mjs';
import { CODEX_DIRECT_AUDIT_RULES, isCodexAuditRules, loadRunCodexProfile, readCodexAuthorEvidence } from './codexAuthor.mjs';
import { CODEX_WINDOW_COMPATIBILITY_POLICY } from './codexWindowCompatibility.mjs';
import { CODEX_STDOUT_RECONNECT_POLICY, inspectCodexStdoutReconnect } from './codexStdoutReconnect.mjs';
import { controlProof, retrySuccessorEvidence } from './safeQueuedCancellation.mjs';
import { taskEventLines } from './operatorEvents.mjs';
import { plainPathBatch } from './plainPathBatch.mjs';
import { plainPathWindow } from './plainPathWindow.mjs';
import { readRegularBound } from './readRegularBound.mjs';
import { sameOpaqueRefFace } from './opaqueRefScope.mjs';

export const SCHEMA = 'lightweight-codex-rejected-reconnect-continuation-v1';
export const AUTHORIZATION_SCHEMA = 'lightweight-codex-rejected-reconnect-authorization-v1';
export const CLASSIFICATION = 'completed_rejected_author_reconnect_diagnostics_only';
export const ACTION = 'codex_rejected_reconnect_continuation';
export const RECORD_NAME = 'rejected-reconnect-continuation.json';
export const META_NAME = 'rejected-reconnect-continuation.meta.json';
export const RELAY_SCHEMA = 'lightweight-paused-reserved-transport-relay-v1';
export const AUTHORIZATION_KEYS = Object.freeze(['schemaVersion', 'source', 'authorizationBasis', 'authorized', 'intent', 'verbatimUserReply', 'userInstructionObservedAt', 'operatorBindingRecordedAt', 'runRef', 'label', 'taskId', 'callId', 'evidenceRefs', 'preserveBudgets', 'resetQuotas', 'newScientificTask', 'strictAcceptance', 'oldAnswerNeverPublished', 'reuseRejectedAuthor', 'passedUnattended']);
export const EVIDENCE_KEYS = Object.freeze(['failureRef', 'auditRef', 'nativeRef', 'preStop', 'postStop', 'relayStatusRef']);
export const SNAPSHOT_KEYS = Object.freeze(['metaRef', 'stateRef', 'controlRef', 'timerRef', 'taskRef']);
const RECORD_KEYS = ['schemaVersion', 'label', 'preparedAt', 'runRef', 'identityRef', 'intake', 'dispatch', 'reservation', 'rejection', 'historyPrefix', 'authorizationRef', 'evidenceRefs', 'metaSnapshot', 'proof', 'budget', 'accounting', 'passedUnattended', 'authorMutationAuthorized', 'strictAcceptance'];
const CODE = 'REJECTED_RECONNECT_CONTINUATION_INVALID';
const need = (ok, why) => ensure(ok, CODE, why);
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v, keys) => object(v) && equal(Object.keys(v).sort(), [...keys].sort());
const iso = v => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const time = v => iso(v) ? Date.parse(v) : NaN;
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const refValid = v => exact(v, ['file', 'bytes', 'sha256']) && path.isAbsolute(v.file ?? '') && Number.isSafeInteger(v.bytes) && v.bytes > 0 && digest(v.sha256);
const json = raw => {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw).replace(/^\uFEFF/, '')); }
  catch { need(false, 'Malformed immutable JSON evidence.'); }
};
const bytesOf = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const key = (label, name) => `state/${label}/${name}`;
const canonical = (run, label, name) => path.join(run.dir, 'state', label, name);
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const callId = value => typeof value === 'string' && uuid(value.slice(5)) && value.startsWith('call-');
const taskId = value => typeof value === 'string' && uuid(value.slice(3)) && value.startsWith('lw-');
const safeRelative = value => typeof value === 'string' && !value.includes('\\') && !path.isAbsolute(value) && value.split('/').every(v => v && v !== '.' && v !== '..');
const chainRef = row => ({ seq: row.seq, chainSha256: row.sha256 });
const nonScientific = Object.freeze({ passedUnattended: false, authorMutationAuthorized: false, strictAcceptance: false,
  scientificFidelityEstablished: false, contextFidelityEstablished: false });

async function plain(file) { await plainPathBatch(file, { need, samePath, message: 'Evidence path redirects reads.' }); }
async function absent(file) { try { await fs.lstat(file); return false; } catch (error) { if (error.code === 'ENOENT') return true; throw error; } }
async function names(dir) {
  await plain(dir); const entries = await fs.readdir(dir, { withFileTypes: true });
  need(entries.every(v => v.isFile()), 'Unexpected directory or nonregular evidence.');
  return entries.map(v => v.name).sort();
}
async function packetNames(dir, prefix = '') {
  await plain(dir); const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory() && name === 'parts') out.push(...await packetNames(path.join(dir, entry.name), name));
    else { need(entry.isFile(), 'Unknown packet entry.'); out.push(name); }
  }
  return out.sort();
}
// Each read is tied to its opened file identity. The end fence reopens every file,
// including opaque scientific bytes, without returning those bytes to the caller.
function reader() {
  const seen = new Map(), namespaces = new Map(), paths = plainPathWindow({ need, samePath }); let ended = false;
  const read = async (file, pin = null) => {
    need(!ended && path.isAbsolute(file), 'Open proof window and absolute evidence path required.'); await paths.check(file);
    const before = await fs.lstat(file, { bigint: true });
    need(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n, 'Single-link regular evidence required.');
    const raw = await readRegularBound(file, before), after = await fs.lstat(file, { bigint: true });
    need(sameOpaqueRefFace(before, after) && raw.length === Number(after.size), 'Evidence changed during read.');
    const ref = { file: path.resolve(file), bytes: raw.length, sha256: sha256(raw) };
    if (pin) need(refValid(pin) && equal(ref, { ...pin, file: path.resolve(pin.file) }), 'Immutable reference differs.');
    const prior = seen.get(ref.file);
    need(!prior || equal(prior.ref, ref) && sameOpaqueRefFace(prior.face, after), 'Evidence drift in proof window.');
    seen.set(ref.file, { ref, face: after }); return { raw, ref, value: () => json(raw) };
  };
  return { read, opaque: async (file, pin = null) => ({ ref: (await read(file, pin)).ref }),
    check: async file => { need(!ended, 'Proof window was already fenced.'); await paths.check(file); },
    namespace: async dir => {
      need(!ended, 'Proof window was already fenced.'); await paths.check(dir);
      const before = await fs.lstat(dir, { bigint: true }), entries = await fs.readdir(dir, { withFileTypes: true }), after = await fs.lstat(dir, { bigint: true });
      need(before.isDirectory() && after.isDirectory() && !after.isSymbolicLink() && sameOpaqueRefFace(before, after), 'Evidence namespace changed while enumerated.');
      namespaces.set(path.resolve(dir), after); return entries;
    }, end: async (finalInventories = null) => {
    need(!ended, 'Proof window was already fenced.');
    for (const { ref, face } of [...seen.values()]) {
      const row = await read(ref.file); need(equal(row.ref, ref) && sameOpaqueRefFace(seen.get(ref.file).face, face), 'Evidence changed at proof fence.');
    }
    // Enumerate actual evidence namespaces AFTER leaf rehashing. Their full
    // faces then detect new/removed/changed entry types during the path fence;
    // unrelated ancestor directories retain only their identity checks.
    if (finalInventories) await finalInventories();
    try {
      await paths.end();
      for (const [dir, expected] of namespaces) {
        const before = await fs.lstat(dir, { bigint: true });
        need(before.isDirectory() && !before.isSymbolicLink() && sameOpaqueRefFace(before, expected)
          && samePath(await fs.realpath(dir), dir) && sameOpaqueRefFace(await fs.lstat(dir, { bigint: true }), expected), 'Evidence namespace changed at final fence.');
      }
    } finally { ended = true; }
  } };
}
async function chainBound(run, r) {
  need(run && path.isAbsolute(run.dir ?? '') && run.requests instanceof Map && Array.isArray(run.chain) && Array.isArray(run.epochs), 'Actual loaded run required.');
  const root = await r.read(path.join(run.dir, 'run.json'));
  need(equal(root.value(), run.config) && root.ref.sha256 === run.runSha256 && run.config.chainHeads === true, 'Anchored run configuration differs.');
  const files = await names(path.join(run.dir, 'chain')), heads = await names(path.join(run.dir, 'heads'));
  need(equal(files, heads) && files.length === run.chain.length && files.every((name, i) => name === `${String(i + 1).padStart(6, '0')}.json`), 'Whole contiguous chain/head inventory required.');
  let previous = root.ref.sha256, epochs = 0; const requests = new Map();
  for (const [i, supplied] of run.chain.entries()) {
    const file = files[i], row = await r.read(path.join(run.dir, 'chain', file)), value = row.value();
    const head = (await r.read(path.join(run.dir, 'heads', file))).value();
    need(value.seq === i + 1 && value.previousSha256 === previous && equal({ ...value, file, sha256: row.ref.sha256 }, supplied)
      && head.schemaVersion === 'lightweight-blind-chain-head-v1' && head.seq === value.seq && head.sha256 === row.ref.sha256, 'Actual chain, caller and anchor differ.');
    for (const [name, hash] of Object.entries(value.evidence ?? {})) {
      need(safeRelative(name) && digest(hash), 'Unsafe chain evidence.');
      const packet = name.startsWith('packets/'), base = packet ? run.config.packetsRoot ?? path.join(run.dir, 'packets') : run.dir;
      const target = path.resolve(base, packet ? name.slice(8) : name); need(within(base, target), 'Chain evidence escapes its root.');
      need((await r.opaque(target)).ref.sha256 === hash, 'Original chained evidence changed.');
    }
    if (value.kind === 'transition') {
      const old = requests.get(value.req) ?? { state: null, claims: 0 };
      need(value.from === old.state, 'Request transition prefix differs.'); old.state = value.to;
      if (value.to === 'dispatched') old.claims++; requests.set(value.req, old);
    } else if (value.kind === 'epoch') epochs++;
    else if (value.action === 'redispatch' && requests.has(value.req)) requests.get(value.req).claims++;
    previous = row.ref.sha256;
  }
  need(previous === run.lastSha256 && epochs === run.epochs.length && requests.size === run.requests.size, 'Original request/epoch accounting differs.');
  for (const [label, value] of requests) need(run.requests.get(label)?.state === value.state && run.requests.get(label)?.claims === value.claims, 'Original claim accounting differs.');
  return root.ref;
}
function external(run, ref) {
  const roots = [run.dir, run.config.tasksRoot, run.config.relayRuntime, run.config.packetsRoot].filter(Boolean);
  return refValid(ref) && !roots.some(root => within(root, ref.file));
}
async function authorizationOf(run, label, engine, authorizationRef, runRef, r) {
  need(external(run, authorizationRef), 'External immutable scoped authority required.');
  const a = (await r.read(authorizationRef.file, authorizationRef)).value();
  need(exact(a, AUTHORIZATION_KEYS) && a.schemaVersion === AUTHORIZATION_SCHEMA && a.source === 'direct-user'
    && a.authorizationBasis === 'direct-user-current-task-repair' && a.authorized === true
    && a.intent === 'continue_same_task_after_rejected_reconnect_diagnostics'
    && typeof a.verbatimUserReply === 'string' && a.verbatimUserReply.trim().length > 0 && a.verbatimUserReply.length <= 4096
    && iso(a.userInstructionObservedAt) && iso(a.operatorBindingRecordedAt)
    && time(a.userInstructionObservedAt) <= time(a.operatorBindingRecordedAt) && time(a.operatorBindingRecordedAt) <= Date.now()
    && equal(a.runRef, runRef) && a.label === label && a.taskId === engine.taskId && a.callId === engine.callId
    && a.preserveBudgets === true && a.resetQuotas === false && a.newScientificTask === false && a.strictAcceptance === false
    && a.oldAnswerNeverPublished === true && a.reuseRejectedAuthor === false && a.passedUnattended === false,
  'Exact existing direct-user repair scope and later operator binding required; no invented post-Stop human reply or old-answer permission.');
  const refs = a.evidenceRefs;
  need(exact(refs, EVIDENCE_KEYS) && ['failureRef', 'auditRef', 'nativeRef', 'relayStatusRef'].every(k => refValid(refs[k]))
    && ['preStop', 'postStop'].every(k => exact(refs[k], SNAPSHOT_KEYS) && Object.values(refs[k]).every(ref => external(run, ref)))
    && external(run, refs.relayStatusRef), 'Complete immutable before/after Stop snapshots required.');
  return { a, refs };
}
function budgetProjection(control) {
  return Object.fromEntries(['requestLimit', 'costLimit', 'timeLimitMs', 'writingReserveRequests', 'writingReserveCost', 'writingReserveTimeMs'].map(k => [k, control[k]]));
}
const restore = (current, before, changed) => {
  const normalized = { ...current };
  for (const key of changed) { if (Object.hasOwn(before, key)) normalized[key] = before[key]; else delete normalized[key]; }
  return normalized;
};
const unanswered = meta => !meta.receipt && !meta.resolution && !meta.notSent && !meta.partialAnswerPath
  && !['answer', 'response', 'partial', 'published'].some(k => Object.hasOwn(meta, k));

/** Pure mechanical candidate only, never an author/retry authorization. */
export function validateRejectedReconnectSnapshots({ before, after, engine, stop, completion } = {}) {
  need(exact(before, ['meta', 'state', 'control', 'timer', 'task']) && exact(after, ['meta', 'state', 'control', 'timer', 'task'])
    && Object.values(before).every(object) && Object.values(after).every(object), 'Complete before/after mechanical values required.');
  const { meta, state, control, timer, task } = before, m = after.meta, s = after.state, c = after.control, t = after.timer;
  need(task.taskId === engine?.taskId && equal(task, after.task) && meta.callId === engine.callId && meta.stageId === engine.stageId
    && meta.channel === engine.channel && meta.model?.id === engine.modelId && meta.modelRole === 'author' && meta.requestShape === 'full'
    && meta.status === 'sent' && unanswered(meta) && Array.isArray(meta.history) && meta.history.length === 2
    && equal(meta.history.map(v => v.status), ['prepared', 'sent']) && meta.history.every(v => iso(v.at))
    && meta.preparedAt === meta.history[0].at && time(meta.history[0].at) <= time(meta.history[1].at),
  'Exact unanswered original sent call, identity and history required.');
  need(iso(stop?.requestedAt) && iso(stop.respondedAt) && time(stop.requestedAt) <= time(stop.respondedAt)
    && iso(completion?.completedAt) && time(completion.completedAt) <= time(stop.requestedAt),
  'The one witnessed completed Native launch must predate the real public Stop.');
  need(exact(timer, ['schemaVersion', 'callId', 'startedAt', 'deadlineAt', 'timeoutMs', 'extensions', 'endedAt', 'ended'])
    && timer.schemaVersion === 1 && timer.callId === engine.callId && timer.ended === null && timer.endedAt === null
    && iso(timer.startedAt) && iso(timer.deadlineAt) && Number.isSafeInteger(timer.timeoutMs) && timer.timeoutMs > 0
    && equal(timer.extensions, []) && time(timer.startedAt) >= time(meta.history[1].at)
    && time(timer.deadlineAt) === time(timer.startedAt) + timer.timeoutMs && time(stop.respondedAt) < time(timer.deadlineAt),
  'The original live timer and unchanged future deadline are mandatory; no fabricated timeout.');
  need(m.status === 'sent_after_stop' && unanswered(m) && equal(m.history?.slice(0, 2), meta.history) && m.history.length === 3
    && m.history[2].status === 'sent_after_stop' && iso(m.history[2].at) && m.endedAt === m.history[2].at
    && time(m.endedAt) >= time(stop.requestedAt) && time(m.endedAt) <= time(stop.respondedAt)
    && m.outcomeDetail === 'The user stopped the run while this call was in flight. Cancellation could not be confirmed; any later answer is saved as received.'
    && equal(restore(m, meta, ['status', 'history', 'endedAt', 'outcomeDetail']), meta)
    && t.ended === 'failed' && t.endedAt === m.endedAt && equal(restore(t, timer, ['ended', 'endedAt']), timer),
  'Only the actual Stop transition and failed timer settlement may differ; original outcome remains unknown.');
  need(state.machine?.kind === 'executing' && state.machine.activity === 'model_call'
    && state.position?.stageId === engine.stageId && state.openCall?.callId === engine.callId && state.openCall.stageId === engine.stageId
    && state.requestShape === 'full' && s.machine?.kind === 'waiting_user' && s.machine.reason === 'user_stopped'
    && equal(Object.keys(s.machine).sort(), ['kind', 'reason']) && iso(s.updatedAt)
    && time(s.updatedAt) >= time(m.endedAt) && time(s.updatedAt) <= time(stop.respondedAt)
    && equal(restore(s, state, ['machine', 'updatedAt']), state),
  'Stop must retain the exact current stage, open pointer, notes, shape and delivered prefix.');
  need(control.auto === true && control.request === 'none' && control.modelId === engine.modelId
    && Number.isSafeInteger(control.requestLimit) && control.requestLimit > 0 && Number.isSafeInteger(control.roundCap) && control.roundCap > 0
    && c.auto === false && c.request === 'stop' && iso(c.updatedAt)
    && time(c.updatedAt) >= time(m.endedAt) && time(c.updatedAt) <= time(stop.respondedAt)
    && equal(restore(c, control, ['auto', 'request', 'updatedAt']), control),
  'Real public Stop changes only Auto/request/timestamp; all limits, reserves and model stay exact.');
  return { admissibleAbortOnly: true, providerOutcomeUnknown: true, originalDeadlinePreserved: true,
    oldAnswerNeverPublished: true, ...nonScientific };
}
async function deliveredPrefixOf(taskRoot, state, engine, r, expected = null, stopAt = null, answerPins = new Map()) {
  need(Array.isArray(state.position?.delivered) && (!state.position.inherited || equal(state.position.inherited, []))
    && state.position.delivered.every(v => typeof v === 'string' && /^[a-z][a-z0-9_]*$/.test(v))
    && new Set(state.position.delivered).size === state.position.delivered.length && !state.position.delivered.includes(engine.stageId), 'Intact own delivered prefix required; unsupported inherited lineage fails closed.');
  const stages = state.position.delivered, refs = [], bodyAnchors = [];
  for (const [i, stage] of stages.entries()) {
    const record = await r.read(path.join(taskRoot, 'stages', `${String(i + 1).padStart(2, '0')}-${stage}`, 'delivery.json')), d = record.value();
    need(d.schemaVersion === 1 && d.stageId === stage && d.stageNumber === i + 1 && iso(d.deliveredAt) && Array.isArray(d.callIds)
      && d.callIds.length > 0 && d.callIds.every(callId) && !d.callIds.includes(engine.callId) && Array.isArray(d.rawAnswerPaths) && Array.isArray(d.files)
      && typeof d.bodyPath === 'string' && typeof d.researchNote?.path === 'string'
      && digest(d.fileSha256?.[d.bodyPath]) && (!stopAt || time(d.deliveredAt) < time(stopAt)), 'Actual earlier delivered stage and its persisted body digest required.');
    refs.push(record.ref);
    const files = [d.bodyPath, d.researchNote.path, ...(d.researchNote.versionPath ? [d.researchNote.versionPath] : []),
      ...(d.issuesAndRevisions?.path ? [d.issuesAndRevisions.path] : []), ...d.rawAnswerPaths, ...(d.splicedAnswerPath ? [d.splicedAnswerPath] : []), ...d.files];
    for (const name of [...new Set(files)].sort()) {
      need(safeRelative(name) && within(taskRoot, path.resolve(taskRoot, name)), 'Unsafe accepted delivery path.');
      const ref = (await r.opaque(path.join(taskRoot, ...name.split('/')))).ref;
      if (d.rawAnswerPaths.includes(name)) need(answerPins.get(path.resolve(ref.file)) === ref.sha256, 'Accepted raw answer no longer matches its original chained strict publication.');
      if (Object.hasOwn(d.fileSha256, name)) need(digest(d.fileSha256[name]) && ref.sha256 === d.fileSha256[name], 'Original delivered body/registered file digest differs.');
      if (name === d.bodyPath) bodyAnchors.push({ stageId: stage, deliveredAt: d.deliveredAt, deliveryRef: record.ref, bodyRef: ref, persistedSha256: d.fileSha256[name] });
      refs.push(ref);
    }
  }
  const value = { stages: [...stages], files: [...new Map(refs.map(v => [v.file, v])).values()].sort((a, b) => a.file.localeCompare(b.file)), bodyAnchors,
    preservationScope: 'Persisted earlier delivery digests and original chained author bytes are retained; other accepted artifacts are additionally frozen at proof capture, not claimed as a complete pre-Stop filesystem snapshot.' };
  if (expected) need(equal(value, expected), 'Original accepted stage metadata or scientific bytes changed.');
  return value;
}
async function relayEvidence(run, identity, refs, timer, completion, auth, r) {
  const id = String(identity.relay?.id ?? ''); need(/^\d+$/.test(id) && identity.relay.requestName === `req-${id}.json` && digest(identity.relay.inboxSha256), 'Original relay binding required.');
  const pattern = new RegExp(`(?:^|[.-])(?:req|resp)-${id}(?:[.-]|$)`), wanted = `req-${id}-aborted.json`;
  const inventory = async () => {
    let archive = null;
    for (const section of ['inbox', 'outbox', 'done']) {
      const dir = path.join(run.config.relayRuntime, section);
      for (const entry of await r.namespace(dir)) {
        if (!pattern.test(entry.name)) continue;
        need(section === 'done' && entry.name === wanted && entry.isFile() && !archive, 'Old relay has a live inbox, response, publication, unexpected archive or duplicate.');
        archive = (await r.opaque(path.join(dir, entry.name))).ref;
        need(archive.sha256 === identity.relay.inboxSha256, 'Exact original aborted request bytes required.');
      }
    }
    need(refValid(archive), 'Old HTTP wait has not established the exact aborted request archive.'); return archive;
  };
  const archiveRef = await inventory(), observed = (await r.read(refs.relayStatusRef.file, refs.relayStatusRef)).value(), body = observed.body;
  need(exact(observed, ['schemaVersion', 'source', 'method', 'url', 'status', 'observedAt', 'body']) && observed.schemaVersion === RELAY_SCHEMA
    && observed.source === 'original-loopback-get' && observed.method === 'GET' && observed.url === run.config.relayOrigin.replace(/\/$/, '') + '/__status'
    && observed.status === 200 && iso(observed.observedAt) && time(observed.observedAt) >= Math.max(time(timer.endedAt), time(completion.completedAt))
    && time(observed.observedAt) <= time(auth.operatorBindingRecordedAt) && exact(body, ['model', 'runtimeRoot', 'retention', 'pending', 'orphaned'])
    && body.model === run.config.relayModel && samePath(body.runtimeRoot ?? '', run.config.relayRuntime)
    && exact(body.retention, ['enabled', 'dryRun', 'lastRunAt', 'filesDeleted', 'bytesDeleted', 'errors'])
    && body.retention.enabled === false && body.retention.dryRun === false && body.retention.lastRunAt === null
    && body.retention.filesDeleted === 0 && body.retention.bytesDeleted === 0 && equal(body.retention.errors, [])
    && equal(body.pending, []) && equal(body.orphaned, []), 'Hash-retained neutral relay observation after native cleanup and actual timer settlement required.');
  // This observation is a pinned receipt, not self-authenticating GET authority.
  // Timer termination and real original request/response inventory are mandatory.
  return { value: { archiveRef, statusRef: refs.relayStatusRef, observedAt: observed.observedAt, noOldResponsePublicationOrWait: true }, inventory };
}

async function successorAutoOn(run, engine, baseline, intake, auth, r) {
  if (!intake) return null;
  const rows = run.chain.filter(v => v.seq > intake.seq && v.control?.task === engine.taskId && v.control.action === 'auto-on');
  need(rows.length <= 1, 'At most one separately chained successor Auto-on is allowed.');
  if (!rows.length) return null;
  const row = rows[0], c = row.control;
  need(row.kind === 'operator_input' && row.inputKind === 'auto_on' && c.method === 'POST'
    && c.path === `/api/v4/lightweight/tasks/${engine.taskId}/auto` && equal(c.body, { enabled: true })
    && (c.req === undefined || c.req === intake.label) && c.accepted === true && Number.isInteger(c.status) && c.status >= 200 && c.status < 300
    && !c.error && !c.interrupted && !c.answer?.error && !c.answer?.rejection && c.answer?.auto === true
    && c.releaseHeader === baseline.releaseFingerprint && equal(c.answer.budget, auth.budget.engine)
    && digest(c.answer.sha256) && c.answer.bytes > 0 && equal(c.operatorEvents, [])
    && /^control-intents\/intent-[A-Za-z0-9.-]+\.json$/.test(c.intent ?? '') && digest(row.evidence?.[c.intent])
    && iso(c.requestedAt) && iso(c.respondedAt) && time(c.requestedAt) <= time(c.respondedAt) && time(c.respondedAt) <= time(row.at),
  'One real accepted successor Auto-on must retain its exact task/release/budget/intent response.');
  const intentRow = await r.read(path.join(run.dir, ...c.intent.split('/'))), intent = intentRow.value();
  need(intentRow.ref.sha256 === row.evidence[c.intent] && intent.schemaVersion === 'lightweight-blind-control-intent-v1'
    && intent.kind === 'auto_on' && intent.note === row.note && iso(intent.intendedAt)
    && time(intent.intendedAt) >= time(c.requestedAt) && time(intent.intendedAt) <= time(c.respondedAt)
    && equal(intent.call, { action: c.action, task: c.task, method: c.method, path: c.path, body: c.body, requestedAt: c.requestedAt,
      engineEventLinesBefore: c.engineEventLinesBefore, ...(c.req === undefined ? {} : { req: c.req }),
      ...(c.releaseHeader === undefined ? {} : { releaseHeader: c.releaseHeader }), ...(c.backend === undefined ? {} : { backend: c.backend }) }),
  'The successor Auto-on intent and chained immutable evidence differ.');
  return { ...chainRef(row), requestedAt: c.requestedAt, respondedAt: c.respondedAt, auto: true, intentRef: intentRow.ref,
    response: { bytes: c.answer.bytes, sha256: c.answer.sha256 } };
}

async function continuationOf(run, engine, baseline, current, recovery, close, auth, lines, r) {
  const unchanged = equal(current, baseline);
  if (!recovery) { need(unchanged, 'Unregistered old metadata may not resolve.'); return { pending: 'registration', eligible: false, resume: null, exit: null, successor: null, intake: null }; }
  if (!close) { need(unchanged, 'Registered but unclosed old request may not resolve.'); return { pending: 'closed_failed', eligible: false, resume: null, exit: null, successor: null, intake: null }; }
  const exits = run.chain.filter(v => v.seq > close.seq && v.control?.task === engine.taskId && v.control.action === 'exit' && v.control.req === engine.label);
  need(exits.length <= 1, 'Checked exit may not be resent.');
  let exit = null, successor = null, intake = null, boundary = Infinity;
  if (exits.length) {
    const row = exits[0]; exit = await controlProof(run, row, engine, 'exit', lines);
    need(exit && exact(row.control.body, ['exitId']) && row.control.body.exitId === 'retry_after_check' && row.control.answer.auto === false
      && equal(row.control.answer.budget, auth.budget.engine) && time(exit.requestedAt) >= Math.max(time(close.at), time(auth.operatorBindingRecordedAt)), 'One real accepted post-close checked exit, Auto off and unchanged budget required.');
    need(exact(current.resolution, ['exit', 'at']) && current.resolution.exit === 'retry_after_check' && iso(current.resolution.at)
      && time(current.resolution.at) >= time(exit.event.at) && time(current.resolution.at) <= time(exit.respondedAt), 'Actual old metadata resolution must belong to that checked exit.');
    const withoutResolution = { ...current }; delete withoutResolution.resolution;
    need(equal(withoutResolution, baseline), 'Only the lawful resolution field may change on the rejected original call.');
    if (exit.successorOpenCall) {
      const dir = path.join(run.config.tasksRoot, engine.taskId, 'calls', exit.successorOpenCall.callId), file = path.join(dir, 'meta.json');
      if (await absent(file)) need(await absent(dir), 'Partial successor directory is not clean pending proof.');
      else {
        successor = await retrySuccessorEvidence(run, engine, baseline, current, exit);
        const row = await r.read(file), m = row.value(), plan = { ...(baseline.plan ?? { purpose: 'stage' }) }; delete plan.resendOf;
        need(successor && successor.metaSha256 === row.ref.sha256 && equal(m.plan ?? { purpose: 'stage' }, plan)
          && m.wrapUp === baseline.wrapUp && equal(m.offeredTools, baseline.offeredTools), 'Unique fresh call preserves exact plan, tool offering, model, release and budget.');
        const matches = [];
        for (const row of run.chain.filter(v => v.kind === 'transition' && v.from === null && v.to === 'queued' && v.seq > close.seq)) {
          const file = canonical(run, row.req, 'identity.json'), identity = await r.read(file), value = identity.value();
          if (value.engine?.taskId !== engine.taskId || value.engine.callId !== successor.callId) continue;
          need(row.req !== engine.label && row.seq > exit.seq && value.label === row.req && value.engine.stageId === engine.stageId
            && value.engine.modelId === baseline.model.id && value.engine.channel === baseline.channel && row.evidence?.[key(row.req, 'identity.json')] === identity.ref.sha256
            && time(row.at) >= time(successor.preparedAt) && row.epoch >= recovery.epoch, 'New call has no exact separately charged same-stage intake.');
          matches.push({ ...chainRef(row), label: row.req, identityRef: identity.ref });
        }
        need(matches.length <= 1, 'Successor must have at most one chained intake.'); intake = matches[0] ?? null; boundary = intake?.seq ?? Infinity;
        let competing = 0; const callsRoot = path.join(run.config.tasksRoot, engine.taskId, 'calls'); await plain(callsRoot);
        for (const entry of await fs.readdir(callsRoot, { withFileTypes: true })) {
          need(entry.isDirectory() && callId(entry.name), 'Unknown call inventory.'); if (entry.name === engine.callId) continue;
          const m = (await r.read(path.join(callsRoot, entry.name, 'meta.json'))).value();
          if (m.stageId === engine.stageId && time(m.preparedAt) >= time(recovery.at) && time(m.preparedAt) <= time(successor.preparedAt)) competing++;
        }
        need(competing === 1, 'Exactly one new same-stage candidate exists; no answer selection among retry authors.');
      }
    }
  } else need(unchanged, 'Old metadata changed without its single checked exit.');
  const controls = run.chain.filter(v => v.seq > close.seq && v.seq < boundary && v.control?.task === engine.taskId);
  const resumes = controls.filter(v => v.control.action === 'resume');
  need(resumes.length <= 1 && controls.every(v => v === exits[0] || v === resumes[0]), 'Unsupported/repeated post-close controls cannot authorize recovery.');
  let resume = null;
  if (resumes.length) {
    const row = resumes[0]; resume = await controlProof(run, row, engine, 'resume', lines);
    need(resume && row.control.req === engine.label && row.control.body === undefined && row.control.answer.auto === false
      && equal(row.control.answer.budget, auth.budget.engine) && time(resume.requestedAt) >= Math.max(time(close.at), time(auth.operatorBindingRecordedAt))
      && (!exit || resume.seq < exit.seq) && row.control.answer.openCall?.callId === engine.callId && row.control.answer.openCall.stageId === engine.stageId,
    'One real public Resume of the old stopped call, before checked retry, must preserve Auto off.');
  }
  need(!exit || resume && resume.seq < exit.seq, 'Checked exit requires prior real public Resume; no implicit resume or auto retry.');
  if (intake) need(intake.seq > Math.max(resume.seq, exit.seq), 'Successor intake must follow both accepted public controls.');
  const autoOn = await successorAutoOn(run, engine, baseline, intake, auth, r);
  return { pending: !resume ? 'public_resume' : !exit ? 'checked_exit' : !successor ? 'successor_meta' : !intake ? 'successor_intake' : null,
    eligible: Boolean(resume && exit && successor && intake), resume, exit, successor, intake, autoOn };
}

async function capture(run, label, authorizationRef, { candidate = null, recovery = null } = {}) {
  need(/^req-\d{4,}$/.test(label ?? '') && run?.config?.authorChannel === CODEX_CHANNEL && path.isAbsolute(run.config.tasksRoot ?? '')
    && path.isAbsolute(run.config.relayRuntime ?? '') && typeof run.config.relayOrigin === 'string'
    && equal(run.config.stopGates, { contamination: true, acceptanceLost: true }), 'Explicit Codex run with both strict stop gates, task and original relay required.');
  const r = reader(), runRef = await chainBound(run, r), request = run.requests.get(label), rows = run.chain.filter(v => v.req === label);
  const transitions = rows.filter(v => v.kind === 'transition'), intake = transitions[0], dispatch = transitions[1], closeRow = transitions[2] ?? null;
  need(['dispatched', 'closed'].includes(request?.state) && request.claims === 1 && request.abandoned?.length === 0
    && transitions.length === (request.state === 'closed' ? 3 : 2) && intake?.from === null && intake.to === 'queued' && dispatch?.from === 'queued' && dispatch.to === 'dispatched'
    && rows.every(v => v.kind === 'transition' || v.kind === 'operator_input' || v.kind === 'recovery' && ['codex_launch_reserved', 'codex_launch_rejected', ACTION].includes(v.action)), 'Exactly one original claimed rejected launch and no redispatch/publication required.');
  const folder = canonical(run, label, ''), stateNames = await names(folder).catch(async error => {
    // codex-launch is the one deliberately permitted directory in a state folder.
    if (error.code !== CODE) throw error;
    await plain(folder); const entries = await fs.readdir(folder, { withFileTypes: true });
    need(entries.every(v => v.isFile() || v.isDirectory() && v.name === 'codex-launch'), 'Unknown or redirected state artifact.'); return entries.map(v => v.name).sort();
  });
  const originalNames = ['identity.json', 'packet-manifest.json', 'request.txt', 'dispatch.claim.json', 'codex.launch.claim.json', 'codex.failure.json', 'codex-author.jsonl', 'codex-launch'];
  const allowedNames = [...originalNames, 'closed.json', RECORD_NAME, META_NAME];
  need(originalNames.every(v => stateNames.includes(v)) && stateNames.every(v => allowedNames.includes(v)), 'Unknown, answer, extraction, publish or replacement-author state artifact.');
  const identityRow = await r.read(canonical(run, label, 'identity.json')), identity = identityRow.value(), engine = { ...identity.engine, label };
  need(identity.label === label && taskId(engine.taskId) && callId(engine.callId) && typeof engine.stageId === 'string' && /^[a-z][a-z0-9_]*$/.test(engine.stageId)
    && engine.channel === 'api' && engine.modelId === run.config.relayModel && identity.modelIdentity?.truthful === true
    && identityRow.ref.sha256 === intake.evidence?.[key(label, 'identity.json')] && digest(identity.prompt?.sha256), 'Original truthful task/stage/model/call intake binding differs.');
  const requestRef = (await r.opaque(canonical(run, label, 'request.txt'))).ref;
  need(requestRef.sha256 === identity.prompt.sha256 && requestRef.bytes === identity.prompt.bytes && requestRef.sha256 === intake.evidence?.[key(label, 'request.txt')], 'Original request changed.');
  const manifestRow = await r.read(canonical(run, label, 'packet-manifest.json')), manifest = manifestRow.value(), packetRoot = path.join(run.config.packetsRoot ?? path.join(run.dir, 'packets'), label);
  need(manifestRow.ref.sha256 === intake.evidence?.[key(label, 'packet-manifest.json')] && object(manifest.files) && samePath(manifest.packetDir ?? '', packetRoot)
    && equal(await packetNames(packetRoot), Object.keys(manifest.files).sort()), 'Whole original packet manifest/inventory differs.');
  for (const [name, pin] of Object.entries(manifest.files)) {
    need(safeRelative(name), 'Unsafe packet path.'); const ref = (await r.opaque(path.join(packetRoot, ...name.split('/')))).ref;
    need(ref.sha256 === pin.sha256 && (pin.bytes === undefined || pin.bytes === ref.bytes), 'Original packet bytes changed.');
  }
  const claimRow = await r.read(canonical(run, label, 'dispatch.claim.json')), claim = claimRow.value();
  const reserved = rows.filter(v => v.action === 'codex_launch_reserved'), rejected = rows.filter(v => v.action === 'codex_launch_rejected');
  need(reserved.length === 1 && rejected.length === 1, 'Unique original reservation and chained rejection required.');
  const reservationRow = await r.read(canonical(run, label, 'codex.launch.claim.json')), reservation = reservationRow.value(), profile = await loadRunCodexProfile(run, { label, historical: true });
  await r.opaque(profile.reference.file);
  need(profile.readerTransport === DIRECT_INPUT_PROTOCOL, 'This narrow reconnect protocol requires complete DIRECT initial input, not a legacy reader or compaction transport.');
  need(claim.schemaVersion === 'lightweight-blind-claim-v1' && claim.label === label && claim.epoch === dispatch.epoch && claim.authorChannel === CODEX_CHANNEL && uuid(claim.token)
    && claim.prompt === await codexPromptForManifest(manifest, DIRECT_INPUT_PROTOCOL) && claim.promptSha256 === sha256(claim.prompt)
    && claim.packetAtClaim?.intact === true && claim.packetAtClaim.files === Object.keys(manifest.files).length && iso(claim.claimedAt)
    && samePath(claim.packetDir ?? '', packetRoot) && samePath(claim.manifestFile ?? '', canonical(run, label, 'packet-manifest.json'))
    && claimRow.ref.sha256 === dispatch.evidence?.[key(label, 'dispatch.claim.json')], 'Unique original complete-packet claim binding differs.');
  need(reservation.schemaVersion === 'lightweight-codex-launch-claim-v1' && reservation.req === label && reservation.claimToken === claim.token && reservation.epoch === claim.epoch
    && samePath(reservation.recordDir ?? '', canonical(run, label, 'codex-launch')) && reservation.promptSha256 === claim.promptSha256
    && reservation.profileSha256 === profile.reference.sha256 && iso(reservation.reservedAt) && time(reservation.reservedAt) >= time(claim.claimedAt)
    && reserved[0].kind === 'recovery' && reserved[0].seq > dispatch.seq && reserved[0].evidence?.[key(label, 'codex.launch.claim.json')] === reservationRow.ref.sha256,
  'Unique original single-use launch reservation differs.');
  const auth = await authorizationOf(run, label, engine, authorizationRef, runRef, r), refs = auth.refs;
  need(samePath(refs.failureRef.file, canonical(run, label, 'codex.failure.json')) && samePath(refs.auditRef.file, path.join(reservation.recordDir, 'audit.json'))
    && samePath(refs.nativeRef.file, canonical(run, label, 'codex-author.jsonl')), 'Authority must bind the exact original rejection, audit and native copy.');
  const failureRow = await r.read(refs.failureRef.file, refs.failureRef), failure = failureRow.value(), auditRow = await r.read(refs.auditRef.file, refs.auditRef), recorded = auditRow.value();
  const nativeRow = await r.read(refs.nativeRef.file, refs.nativeRef), launchNames = await names(reservation.recordDir);
  need(equal(launchNames, ['audit.json', 'completion.json', 'launch.json', 'stderr.txt', 'stdout.jsonl', ...(profile.readerTransport === DIRECT_INPUT_PROTOCOL ? ['direct-input.json'] : [])].sort()), 'Exactly one protocol-bound complete launch evidence set required.');
  for (const name of launchNames) await r.read(path.join(reservation.recordDir, name));
  need(failure.auditRulesVersion === CODEX_DIRECT_AUDIT_RULES && failure.windowCompatibility?.policy === CODEX_WINDOW_COMPATIBILITY_POLICY,
    'Only the original immutable formal-v4 window policy may replay this old strict failure.');
  const author = await readCodexAuthorEvidence({ recordDir: reservation.recordDir, manifestFile: claim.manifestFile, profile, claim, reservation,
    nativeBytes: nativeRow.raw, windowPolicy: failure.windowCompatibility.policy, historicalReplay: run.config.codexModelSelectionPolicy === undefined });
  need(author.full === true && author.audit.passed === false && author.audit.windowCompatibility?.compatible === true
    && author.audit.windowCompatibility.planningUnchanged === true && equal(author.audit.windowCompatibility, failure.windowCompatibility)
    && recorded.passed === false && recorded.observedContextWindow === author.audit.observedContextWindow && recorded.contextPinned === true
    && equal(recorded.context, profile.contextPin) && !profile.qualificationThreadIds.includes(author.audit.transcript.threadId) && isCodexAuditRules(failure.auditRulesVersion)
    && failure.schemaVersion === 'lightweight-codex-author-audit-v1' && failure.label === label && failure.verdict?.contaminated === true
    && Array.isArray(failure.findingCodes) && failure.findingCodes.length > 0 && equal(failure.findingCodes, recorded.findings)
    && recorded.transcript?.sha256 === nativeRow.ref.sha256 && recorded.launchSha256 === sha256(author.files.get('launch.json'))
    && equal(recorded.completion, author.completion) && iso(failure.auditedAt) && iso(author.completion.completedAt)
    && time(failure.auditedAt) >= time(author.completion.completedAt), 'Original completed launch and unchanged failed formal audit must remain failed.');
  const rejection = rejected[0];
  need(rejection.kind === 'recovery' && rejection.seq > reserved[0].seq && time(rejection.at) >= time(failure.auditedAt)
    && rejection.evidence?.[key(label, 'codex.failure.json')] === failureRow.ref.sha256 && rejection.evidence?.[key(label, 'codex-author.jsonl')] === nativeRow.ref.sha256
    && launchNames.every(name => rejection.evidence?.[key(label, `codex-launch/${name}`)] === sha256(author.files.get(name))), 'Exact old failure, native copy and every launch file must be retained by chained rejection.');
  need(equal(failure.findingCodes, ['unknown_stdout_record']) && equal(author.audit.findings, ['unknown_stdout_record'])
    && equal(recorded.findings, ['unknown_stdout_record']), 'Only the original strict unknown-stdout rejection is eligible; no compaction, busy, lifecycle or other contamination.');
  const nativeTurns = parseCodexTranscript(nativeRow.raw).records.filter(v => v.type === 'turn_context');
  need(nativeTurns.length === 1 && uuid(nativeTurns[0].payload?.turn_id), 'The retained Native has no unique exact turn binding.');
  const diagnostic = inspectCodexStdoutReconnect({ stdoutBytes: author.files.get('stdout.jsonl'), stderrBytes: author.files.get('stderr.txt'),
    expectedThreadId: author.audit.transcript.threadId, expectedTurnId: nativeTurns[0].payload.turn_id, policy: CODEX_STDOUT_RECONNECT_POLICY });
  need(diagnostic.eligibleDiagnosticOnly === true && equal(diagnostic.attempts, [2, 3, 4, 5]) && diagnostic.diagnosticCount === 4
    && diagnostic.findings.length === 0 && diagnostic.authorMutationAuthorized === false && diagnostic.passedUnattended === false,
  'Exactly four correlated completed 503 reconnect diagnostics are required; a caller DTO cannot grant recovery.');
  const projection = await auditCodexChannel({ transcriptBytes: nativeRow.raw, stdoutBytes: author.files.get('stdout.jsonl'),
    stderrBytes: author.files.get('stderr.txt'), exitCode: author.completion.exitCode, manifest, pin: profile.contextPin,
    expectedPrompt: claim.prompt, readerTransport: DIRECT_INPUT_PROTOCOL, requireAllParts: true,
    stdoutReconnectPolicy: CODEX_STDOUT_RECONNECT_POLICY });
  need(projection.passed === true && projection.findings.length === 0 && projection.wholeInitialInputObserved === true
    && equal(projection.context, author.audit.context) && projection.observedContextWindow === author.audit.observedContextWindow
    && projection.answer?.sha256 === author.audit.answer?.sha256,
  'A fresh stock explicit-policy channel replay must satisfy every original input/context/final/tool/compaction gate; old strict failure remains false.');
  const prefixCount = candidate?.historyPrefix?.count ?? run.chain.length, prefixHash = prefixCount ? run.chain[prefixCount - 1]?.sha256 : runRef.sha256;
  need(Number.isSafeInteger(prefixCount) && prefixCount >= rejection.seq && prefixHash === (candidate?.historyPrefix?.lastSha256 ?? run.lastSha256), 'Original pre-registration history prefix differs.');
  const prefix = run.chain.slice(0, prefixCount), originalStates = new Map();
  for (const row of prefix.filter(v => v.kind === 'transition')) originalStates.set(row.req, row.to);
  need(originalStates.get(label) === 'dispatched' && [...originalStates].every(([other, state]) => other === label || state === 'audited'), 'Every earlier request must be strictly audited; no other closed, rejected or unfinished recovery scope.');
  const acceptedAnswerPins = new Map();
  for (const [other] of originalStates) {
    if (other === label) continue;
    const formal = (await r.read(canonical(run, other, 'audit.json'))).value();
    const priorIdentity = (await r.read(canonical(run, other, 'identity.json'))).value();
    const extraction = (await r.read(canonical(run, other, 'extraction.json'))).value();
    need(formal.verdict?.clean === true && formal.verdict.delivered === true && equal(formal.findingCodes, [])
      && equal(formal.findings, []) && priorIdentity.engine?.taskId === engine.taskId && digest(extraction.answer?.sha256)
      && formal.delivered?.engineByteIdentical === true && formal.delivered.engineAnswerSha256 === extraction.answer.sha256,
    'All earlier strict clean audit and original engine-answer digests must remain chained.');
    acceptedAnswerPins.set(path.resolve(run.config.tasksRoot, engine.taskId, 'calls', priorIdentity.engine.callId, 'answer.txt'), extraction.answer.sha256);
    const file = canonical(run, other, 'codex-launch/audit.json');
    const row = await r.read(file), previous = row.value();
    need(prefix.some(v => v.evidence?.[key(other, 'codex-launch/audit.json')] === row.ref.sha256)
      && previous.transcript?.threadId !== author.audit.transcript.threadId, 'Rejected author native thread was reused or its sibling audit is not anchored.');
  }
  const taskRoot = path.join(run.config.tasksRoot, engine.taskId), callRoot = path.join(taskRoot, 'calls', engine.callId), callNames = await names(callRoot);
  need(['inputs.json', 'meta.json', 'request.md'].every(v => callNames.includes(v)) && callNames.every(v => ['inputs.json', 'meta.json', 'request.md', 'records-summary.md'].includes(v)), 'Old engine has response, answer, extraction, operations, partial or unknown artifacts.');
  for (const name of callNames.filter(v => v !== 'meta.json')) {
    const ref = (await r.opaque(path.join(callRoot, name))).ref; if (name === 'request.md') need(ref.sha256 === identity.prompt.sha256, 'Engine original request differs.');
  }
  const beforeRows = {}, before = {}, afterRows = {}, after = {};
  for (const name of ['meta', 'state', 'control', 'timer', 'task']) {
    beforeRows[name] = await r.read(refs.preStop[name + 'Ref'].file, refs.preStop[name + 'Ref']); before[name] = beforeRows[name].value();
    afterRows[name] = await r.read(refs.postStop[name + 'Ref'].file, refs.postStop[name + 'Ref']); after[name] = afterRows[name].value();
  }
  const baselineRow = afterRows.meta, baseline = after.meta, stateRow = afterRows.state, state = after.state;
  const controlRow = afterRows.control, control = after.control, timerRow = afterRows.timer, timer = after.timer;
  const currentRow = await r.read(path.join(callRoot, 'meta.json')), current = currentRow.value();
  need((await r.read(path.join(taskRoot, 'service', 'timers', engine.callId + '.json'))).raw.equals(timerRow.raw)
    && (await r.read(path.join(taskRoot, 'task.json'))).raw.equals(afterRows.task.raw),
  'Actual stopped timer or task/source identity differs from its immutable snapshot.');
  const eventsFile = path.join(taskRoot, 'run', 'events.jsonl'); await r.read(eventsFile); const lines = await taskEventLines(run.config.tasksRoot, engine.taskId);
  const stopRows = prefix.filter(v => v.control?.task === engine.taskId && v.control.action === 'stop' && v.seq > dispatch.seq), stops = [];
  for (const row of stopRows) {
    const proof = await controlProof(run, row, engine, 'stop', lines);
    need(proof && row.control.body === undefined && row.control.answer.auto === false
      && equal(row.control.answer.budget, budgetProjection(control)) && row.control.releaseHeader === baseline.releaseFingerprint
      && row.control.answer.machine?.kind === 'waiting_user' && row.control.answer.machine.reason === 'user_stopped'
      && row.seq > rejection.seq, 'Exact accepted release-bound Stop intent/event/response after the failed launch required.');
    stops.push(proof);
  }
  need(stops.length === 1 && time(auth.a.operatorBindingRecordedAt) >= time(stops[0].respondedAt)
    && !prefix.some(v => v.seq > stops[0].seq && v.control?.task === engine.taskId),
  'One Stop, then a recorded standing-scope operator binding, with no intervening control required.');
  const abort = validateRejectedReconnectSnapshots({ before, after, engine, stop: stops[0], completion: author.completion });
  const deliveredPrefix = await deliveredPrefixOf(taskRoot, state, engine, r, candidate?.proof?.deliveredPrefix ?? null, stops[0].requestedAt, acceptedAnswerPins);
  const relay = await relayEvidence(run, identity, refs, timer, author.completion, auth.a, r);
  let close = null;
  const metaSnapshot = { file: canonical(run, label, META_NAME), bytes: baselineRow.raw.length, sha256: baselineRow.ref.sha256 };
  const closureProof = { schemaVersion: SCHEMA, classification: CLASSIFICATION, authorizationRef, metaSnapshot: { ...metaSnapshot, file: key(label, META_NAME) },
    failureRef: refs.failureRef, strictAcceptance: false, oldAnswerNeverPublished: true, reuseRejectedAuthor: false };
  if (stateNames.includes('closed.json')) {
    const row = await r.read(canonical(run, label, 'closed.json')), value = row.value();
    need(value.label === label && value.from === 'dispatched' && iso(value.closedAt) && typeof value.reason === 'string' && value.reason.trim().length > 0
      && equal(value.authorCopies, []) && value.acceptanceLost?.lost === true && Array.isArray(value.acceptanceLost.reasons)
      && value.acceptanceLost.reasons.some(v => v.code === 'codex_launch_rejected') && !value.queuedCancellation && equal(value.rejectedReconnectContinuation, closureProof)
      && recovery && time(value.closedAt) >= time(recovery.at), 'Truthful irreversible failed close must reference this registered proof, never discard old rejection.');
    if (closeRow) {
      need(closeRow.from === 'dispatched' && closeRow.to === 'closed' && closeRow.seq > recovery.seq && closeRow.evidence?.[key(label, 'closed.json')] === row.ref.sha256
        && time(closeRow.at) >= time(value.closedAt), 'Failed close must be anchored after registration.'); close = closeRow;
    }
  }
  need(request.state !== 'closed' || close, 'Closed state needs its anchored truthful failed close.');
  if (!recovery) {
    need(currentRow.raw.equals(baselineRow.raw) && (await r.read(path.join(taskRoot, 'run', 'state.json'))).raw.equals(stateRow.raw)
      && (await r.read(path.join(taskRoot, 'control.json'))).raw.equals(controlRow.raw), 'Pre-registration snapshots must exactly equal actual stopped state/control/meta.');
  }
  const accounting = { intakenRequests: new Set(prefix.filter(v => v.kind === 'transition').map(v => v.req)).size, originalEpochs: prefix.filter(v => v.kind === 'epoch').length,
    retainedClaims: 1, retainedReservations: 1, originalUnansweredRequestStillCharged: true, resetQuotas: false };
  const budget = { runRotation: run.config.rotation, engine: budgetProjection(control), originalRequestCount: accounting.intakenRequests,
    originalEpochCount: accounting.originalEpochs, resetQuotas: false, additionalTimeGranted: false };
  need(Number.isSafeInteger(budget.runRotation) && budget.runRotation > 0 && Object.values(budget.engine).every(v => v === null || Number.isFinite(v) && v >= 0), 'Existing anchored rotation and complete persisted engine budget required.');
  const continuation = await continuationOf(run, engine, baseline, current, recovery, close, { ...auth.a, budget }, lines, r);
  // Until the unique successor intake seals the hand-off, only public Resume may
  // clear the saved Stop. Every other budget/model/Auto field must be unchanged.
  const liveControl = (await r.read(path.join(taskRoot, 'control.json'))).value();
  need(liveControl.auto === Boolean(continuation.autoOn) && liveControl.modelId === control.modelId && equal(budgetProjection(liveControl), budget.engine)
    && liveControl.costCurrency === control.costCurrency && liveControl.writingReserveCostCurrency === control.writingReserveCostCurrency,
  'Auto differs from its separately proven successor control, or model/budget/currencies changed across recovery.');
  need(equal(restore(liveControl, control, ['auto', 'request', 'updatedAt']), control)
    && liveControl.request === (continuation.resume ? 'none' : 'stop'), 'No other live control settings may drift across this narrow continuation.');
  const liveState = (await r.read(path.join(taskRoot, 'run', 'state.json'))).value();
  need(Array.isArray(liveState.position?.delivered) && equal(liveState.position.delivered.slice(0, deliveredPrefix.stages.length), deliveredPrefix.stages)
    && new Set(liveState.position.delivered).size === liveState.position.delivered.length
    && equal(liveState.position.inherited ?? [], state.position.inherited ?? []), 'The actual current state lost or reran its original accepted delivered prefix.');
  if (!continuation.intake) {
    const normalized = { ...liveControl, request: 'stop', updatedAt: control.updatedAt };
    need(equal(normalized, control) && liveControl.auto === false && liveControl.request === (continuation.resume ? 'none' : 'stop'), 'Pre-successor control mutation changed Auto, model, budget or the real Stop.');
    need(liveState.position.stageId === engine.stageId && equal(liveState.position.delivered, deliveredPrefix.stages)
      && liveState.openCall?.stageId === engine.stageId && liveState.openCall.callId === (continuation.exit?.successorOpenCall?.callId ?? engine.callId), 'Pre-intake continuation changed the stage, accepted prefix or designated open call.');
    if (!continuation.resume) need((await r.read(path.join(taskRoot, 'run', 'state.json'))).raw.equals(stateRow.raw), 'Unresumed state changed after checkpoint.');
  }
  const proof = { classification: CLASSIFICATION, completedRejectedAuthor: true, originalStrictPassed: false, originalFindingCodes: [...failure.findingCodes],
    freshClassifierSha256: sha256(bytesOf(diagnostic)), reconnectDiagnosticsOnly: true, stdoutReconnectPolicy: CODEX_STDOUT_RECONNECT_POLICY,
    originalWindowCompatibility: author.audit.windowCompatibility, fullPacketMechanics: true, normalExitCleanupConfirmed: true,
    rejectionFailureRef: failureRow.ref, rejectionAuditRef: auditRow.ref, rejectionNativeRef: nativeRow.ref,
    originalClaimRetained: true, originalReservationRetained: true, oldAuthorNeverRepublishedOrReused: true, noOldAnswerExtractionOrPublication: true,
    engineCall: { taskId: engine.taskId, callId: engine.callId, stageId: engine.stageId, modelId: engine.modelId, status: 'sent_after_stop',
      releaseFingerprint: baseline.releaseFingerprint, preparedAt: baseline.preparedAt, endedAt: baseline.endedAt, requestSha256: identity.prompt.sha256, metaSha256: baselineRow.ref.sha256 },
    timerRef: timerRow.ref, timerDeadlineAt: timer.deadlineAt, abort, stop: stops[0], taskIdentityRef: afterRows.task.ref, profileRef: profile.reference, relay: relay.value, deliveredPrefix };
  const record = { schemaVersion: SCHEMA, label, preparedAt: candidate?.preparedAt ?? auth.a.operatorBindingRecordedAt, runRef, identityRef: identityRow.ref,
    intake: chainRef(intake), dispatch: { ...chainRef(dispatch), reference: claimRow.ref }, reservation: { ...chainRef(reserved[0]), reference: reservationRow.ref },
    rejection: chainRef(rejection), historyPrefix: { count: prefixCount, lastSha256: prefixHash }, authorizationRef, evidenceRefs: refs, metaSnapshot,
    proof, budget, accounting, passedUnattended: false, authorMutationAuthorized: false, strictAcceptance: false };
  need(iso(record.preparedAt) && time(record.preparedAt) >= time(auth.a.operatorBindingRecordedAt) && time(record.preparedAt) <= Date.now(), 'Preparation time must follow the truthful standing-scope operator binding.');
  if (candidate) need(exact(candidate, RECORD_KEYS) && equal(candidate, record), 'Immutable original record or replayed proof differs.');
  if (stateNames.includes(META_NAME)) need((await r.read(metaSnapshot.file, metaSnapshot)).raw.equals(baselineRow.raw), 'Canonical old metadata snapshot differs.');
  if (stateNames.includes(RECORD_NAME)) need(equal((await r.read(canonical(run, label, RECORD_NAME))).value(), record), 'Immutable continuation bytes differ.');
  // End is the LAST read operation: retain ancestor identities across the whole
  // capture, rehash every leaf, enumerate namespaces, then fence identities and
  // canonicality. No disposed window is reused by later evidence reads.
  await r.end(async () => {
    need(equal(await relay.inventory(), proof.relay.archiveRef), 'Old relay archive/response inventory changed during proof.');
    const finalEntries = await r.namespace(folder), finalNames = finalEntries.map(v => v.name).sort();
    need(finalEntries.every(v => v.isFile() || v.isDirectory() && v.name === 'codex-launch') && equal(finalNames, stateNames), 'Final state inventory changed names or entry types.');
    for (const [dir, expected] of [[callRoot, callNames], [reservation.recordDir, launchNames],
      [path.join(run.dir, 'chain'), run.chain.map(v => v.file).sort()], [path.join(run.dir, 'heads'), run.chain.map(v => v.file).sort()]]) {
      const entries = await r.namespace(dir);
      need(entries.every(v => v.isFile()) && equal(entries.map(v => v.name).sort(), expected), 'Proof-window namespace names or entry types changed.');
    }
    need(equal(await packetNames(packetRoot), Object.keys(manifest.files).sort()), 'Proof-window packet inventory changed.');
    const packetEntries = await r.namespace(packetRoot);
    need(packetEntries.every(v => v.isFile() || v.name === 'parts' && v.isDirectory()), 'Final packet entry type changed.');
    if (packetEntries.some(v => v.name === 'parts')) need((await r.namespace(path.join(packetRoot, 'parts'))).every(v => v.isFile()), 'Final packet parts entry type changed.');
  });
  return { qualified: true, eligibleContinuationOnly: continuation.eligible, label, classification: CLASSIFICATION, ...nonScientific,
    providerOutcomeUnknown: true, authorizationRef, continuationPending: continuation.pending, pending: continuation.pending,
    record, metaBytes: baselineRow.raw, proof: { ...proof, continuation }, registered: recovery ? chainRef(recovery) : null, originalClose: close ? chainRef(close) : null,
    closeTemplate: { label, from: 'dispatched', authorCopies: [], acceptanceLost: { lost: true, reasons: [{ code: 'codex_launch_rejected', detail: 'The original completed Codex launch was rejected; engineering continuation never changes formal acceptance.' }] }, rejectedReconnectContinuation: closureProof } };
}

/** No files are written. Repeat a partial preparation only with its same bytes. */
export async function prepareRejectedReconnectContinuation(run, { label, authorizationRef } = {}) {
  need(!run.chain.some(v => v.req === label && v.action === ACTION), 'Registered recovery must be replayed, not recaptured.');
  const file = canonical(run, label, RECORD_NAME); let candidate = null;
  if (!await absent(file)) candidate = (await reader().read(file)).value();
  if (candidate) need(exact(candidate, RECORD_KEYS) && equal(candidate.authorizationRef, authorizationRef)
    && candidate.historyPrefix.count === run.chain.length && candidate.historyPrefix.lastSha256 === run.lastSha256, 'Partial registration may only finish the unchanged original preparation.');
  const value = await capture(run, label, authorizationRef, { candidate });
  const recordBytes = bytesOf(value.record), recordKey = key(label, RECORD_NAME), metaKey = key(label, META_NAME);
  return { ...value, registration: { recordBytes, metaBytes: value.metaBytes, recovery: { kind: 'recovery', action: ACTION, req: label,
    continuation: { file: recordKey, sha256: sha256(recordBytes) }, evidence: { [recordKey]: sha256(recordBytes), [metaKey]: sha256(value.metaBytes) } }, authorMutationAuthorized: false } };
}

/** A closed failed old request is eligible only after separately proven public controls and a unique new call/intake. */
export async function replayRejectedReconnectContinuation(run, label) {
  try {
    const matches = run.chain.filter(v => v.req === label && v.action === ACTION); need(matches.length === 1, 'Exactly one dedicated registration required.');
    const recovery = matches[0], row = await reader().read(canonical(run, label, RECORD_NAME)), record = row.value();
    need(exact(record, RECORD_KEYS) && record.schemaVersion === SCHEMA && record.label === label && recovery.kind === 'recovery'
      && recovery.continuation?.file === key(label, RECORD_NAME) && recovery.continuation.sha256 === row.ref.sha256
      && recovery.evidence?.[key(label, RECORD_NAME)] === row.ref.sha256 && recovery.evidence?.[key(label, META_NAME)] === record.metaSnapshot?.sha256
      && record.historyPrefix.count + 1 === recovery.seq && record.historyPrefix.lastSha256 === recovery.previousSha256
      && iso(recovery.at) && time(recovery.at) >= time(record.preparedAt), 'Original registration hash, prefix or time differs.');
    const value = await capture(run, label, record.authorizationRef, { candidate: record, recovery });
    delete value.metaBytes;
    return { ...value, recordRef: row.ref, problems: [] };
  } catch (error) {
    return { qualified: false, eligibleContinuationOnly: false, label, ...nonScientific,
      problems: [error.code === CODE ? `${CODE}: ${error.message}` : 'RECONNECT_EVIDENCE_UNREADABLE: Immutable stock evidence did not replay.'] };
  }
}
