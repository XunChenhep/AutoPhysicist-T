// Synthetic offline proof fixtures only: no API, service, model, scientific body or native process.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST) : fileURLToPath(new URL('../../../tools/lightweight/blind/', import.meta.url));
const load = (name: string) => import(pathToFileURL(path.join(blindRoot, name)).href);
const h = await load('run.mjs'), p = await load('unclaimedTransportContinuation.mjs'), packet = await load('packet.mjs'), channel = await load('codexChannel.mjs');
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- adversarial synthetic protocol records
type Json = Record<string, any>;
const bytes = (v: unknown) => Buffer.from(JSON.stringify(v, null, 2) + '\n');
const hash = (v: Buffer) => createHash('sha256').update(v).digest('hex');
const write = (file: string, v: unknown) => fs.writeFile(file, bytes(v));
const read = async (file: string): Promise<Json> => JSON.parse(await fs.readFile(file, 'utf8'));
const ref = async (file: string) => { const raw = await fs.readFile(file); return { file, bytes: raw.length, sha256: hash(raw) }; };
const at = (offset = 0) => new Date(Date.now() + offset).toISOString();
const taskId = 'lw-00000000-0000-4000-8000-000000000001', callId = 'call-00000000-0000-4000-8000-000000000001', successor = 'call-00000000-0000-4000-8000-000000000002';
const nativeRunId = 'native-00000000-0000-4000-8000-000000000001', label = 'req-0002', previous = 'req-0001', stageId = 'computation_review', model = 'blind-relay/synthetic-codex-exec';
async function append(runDir: string, row: Json) {
  const run = await h.loadRun(runDir), seq = run.chain.length + 1, file = `${String(seq).padStart(6, '0')}.json`, raw = bytes({ schemaVersion: h.CHAIN_SCHEMA, seq, at: at(), previousSha256: run.lastSha256, ...row });
  await fs.writeFile(path.join(runDir, 'chain', file), raw); await write(path.join(runDir, 'heads', file), { schemaVersion: 'lightweight-blind-chain-head-v1', seq, sha256: hash(raw) });
}
async function fixture(t: test.TestContext, externalPackets = false, omittedSupervisorIds = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ap-unclaimed-transport-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const runDir = path.join(root, 'run'), runtime = path.join(root, 'relay'), tasksRoot = path.join(root, 'tasks'), taskRoot = path.join(tasksRoot, taskId), callRoot = path.join(taskRoot, 'calls', callId), state = path.join(runDir, 'state', label), operatorRoot = path.join(root, 'operator'), captureRoot = path.join(root, 'capture');
  for (const dir of [state, callRoot, operatorRoot, captureRoot, path.join(taskRoot, 'run'), ...['chain', 'heads', 'coordinators'].map(v => path.join(runDir, v)), ...['inbox', 'done', 'outbox'].map(v => path.join(runtime, v)), path.join(runDir, 'state', previous, 'codex-launch')]) await fs.mkdir(dir, { recursive: true });
  const instruction = await channel.loadCodexInstruction(), request = Buffer.from('Synthetic opaque transport fixture.\n'), relayRequestBytes = Buffer.from('Synthetic opaque relay envelope, deliberately not JSON.\n'), packetsRoot = externalPackets ? path.join(root, 'external-packets') : path.join(runDir, 'packets');
  await write(path.join(runDir, 'run.json'), { schemaVersion: h.RUN_SCHEMA, harnessVersion: 'synthetic', createdAt: at(-86400000), authorChannel: channel.CODEX_CHANNEL, authorModel: 'synthetic', mode: 'offline', relayRuntime: runtime, relayOrigin: 'http://127.0.0.1:9', relayModel: model, tasksRoot, packetsRoot, rotation: 5, chainHeads: true, stopGates: h.STOP_GATES, transcriptRoots: [], deploymentChecksRequired: false, instruction: { version: instruction.version, sha256: instruction.sha256, spawnSha256: hash(Buffer.from(channel.CODEX_SPAWN)) } });
  await h.beginEpoch(runDir, { label: 'Synthetic old epoch' });
  for (const [from, to] of [[null, 'queued'], ['queued', 'dispatched'], ['dispatched', 'published'], ['published', 'audited']]) await append(runDir, { kind: 'transition', req: previous, from, to, epoch: 1 });
  const completionFile = path.join(runDir, 'state', previous, 'codex-launch', 'completion.json'); await write(completionFile, { pid: 7004, closeConfirmed: true, cleanupConfirmed: true, logsComplete: true, remainingOwned: [], unverifiedDescendantPids: [], cleanupErrors: [] });
  const unknownAt = at(-120000), sentAt = new Date(Date.parse(unknownAt) - 5400013).toISOString(), preparedAt = new Date(Date.parse(sentAt) - 6).toISOString();
  const meta: Json = { schemaVersion: 1, callId, stageId, preparedAt, status: 'unknown', channel: 'api', model: { id: model }, modelRole: 'author', requestShape: 'full', releaseFingerprint: 'd'.repeat(64), history: [{ status: 'prepared', at: preparedAt }, { status: 'sent', at: sentAt }, { status: 'unknown', at: unknownAt }], endedAt: unknownAt };
  const oldState = { machine: { kind: 'technical_pause', cause: 'call_outcome_unknown' }, position: { stageId }, openCall: { callId, stageId } }, oldControl = { modelId: model, request: 'none', auto: true, requestLimit: 80 };
  await write(path.join(callRoot, 'meta.json'), meta); await fs.writeFile(path.join(callRoot, 'request.md'), request); await write(path.join(callRoot, 'inputs.json'), { synthetic: true }); await fs.writeFile(path.join(callRoot, 'records-summary.md'), 'Synthetic opaque bytes only.');
  await write(path.join(taskRoot, 'run', 'state.json'), oldState); await write(path.join(taskRoot, 'control.json'), oldControl); const events = path.join(taskRoot, 'run', 'events.jsonl'); await fs.writeFile(events, '');
  const manifest = await packet.writePacket({ packetDir: path.join(packetsRoot, label), requestBytes: request, instruction });
  await write(path.join(state, 'identity.json'), { label, queuedAt: at(-110000), prompt: { sha256: hash(request), bytes: request.length }, engine: { taskId, callId, stageId, channel: 'api', modelId: model }, relay: { id: '2', requestName: 'req-2.json', inboxSha256: hash(relayRequestBytes) }, modelIdentity: { truthful: true } });
  await write(path.join(state, 'packet-manifest.json'), manifest); await fs.writeFile(path.join(state, 'request.txt'), request);
  const intakeEvidence = Object.fromEntries(await Promise.all(['identity.json', 'packet-manifest.json', 'request.txt'].map(async name => [`state/${label}/${name}`, (await ref(path.join(state, name))).sha256])));
  if (externalPackets) for (const [name, pin] of Object.entries(manifest.files) as [string, Json][]) intakeEvidence[`packets/${label}/${name}`] = pin.sha256;
  await append(runDir, { kind: 'transition', req: label, from: null, to: 'queued', epoch: 1, evidence: intakeEvidence });
  const runRef = await ref(path.join(runDir, 'run.json')), limits = { nativeRunId, taskId, maxRequests: 80, maxEpochs: 16, maxDurationMs: 43200000 }, baseConfig = path.join(root, 'base-config.json'), baseOriginFile = path.join(root, 'base-origin.json');
  await write(baseConfig, { nativeRunId, taskId, limits }); const baseConfigRef = await ref(baseConfig), baseOrigin = { schemaVersion: 'native-whole-operator-origin-v1', nativeRunId, taskId, configSha256: baseConfigRef.sha256, startedAt: at(-86400000), deadlineAt: at(-43200000), maxDurationMs: 43200000 };
  await write(baseOriginFile, baseOrigin); const baseOriginRef = await ref(baseOriginFile);
  const extensionAuthorizedAt = at(-30000);
  const ext = (reply: string, additional: number) => ({ schemaVersion: 'native-user-time-extension-v1', source: 'direct-user', authorized: true, authorizedAt: extensionAuthorizedAt, verbatimUserReply: reply, scope: 'same-task-until-terminal', taskId, nativeRunId, runRef, baseConfigRef, baseOriginRef, originalDeadlineAt: baseOrigin.deadlineAt, additionalTimeMs: additional, newDeadlineAt: new Date(Date.parse(extensionAuthorizedAt) + additional).toISOString(), resetQuotas: false, reuseStoppedCoordinator: false, newScientificTask: false, passedUnattended: false });
  const priorFile = path.join(root, 'prior-time.json'), timeFile = path.join(root, 'new-time.json'); await write(priorFile, ext('Prior explicit finite time', 3600000)); await write(timeFile, ext('继续推进', 43200000));
  const originalConfig = path.join(operatorRoot, 'native-execution-config.json'); await write(originalConfig, { nativeRunId, taskId, metadata: { runDir, taskRoot }, limits, continuation: { baseConfigRef, baseOriginRef, timeExtensionRef: await ref(priorFile) } }); const configRef = await ref(originalConfig);
  const originalOrigin = path.join(operatorRoot, 'whole-operator-origin.json'); await write(originalOrigin, { schemaVersion: 'native-continuation-operator-origin-v1', nativeRunId, taskId, configSha256: configRef.sha256 });
  const bornAt = at(-130000), startedAt = at(-140000), completed = at(-50000), observedAt = at(-10000), coordinatorBirth = at(-140005);
  const failure = { schemaVersion: 'native-execution-worker-result-v1', action: 'pause', failed: true, stopLatched: true, originalOperationStillUnconfirmed: false, code: 'EXECUTION_FULL_RUNTIME_BEFORE_IMPORT_REQUIRED', firstStopReason: { code: 'EXECUTION_FULL_RUNTIME_BEFORE_IMPORT_REQUIRED' }, epoch: 2, taskId: null, nativeRunId: null, configSha256: configRef.sha256, identityBound: false, diagnosticOnly: true, authorEntries: 0, originalMutationCalls: 0 };
  const result = { schemaVersion: 'native-continuation-supervisor-result-v1', ...(omittedSupervisorIds ? {} : { nativeRunId, taskId }), passed: false, passedUnattended: false, originalFinalAuditPassed: false, stopLatched: true, automaticRetry: false, automaticResume: false, nativeReady: false, workerFailure: failure, records: [], lastWorkerTransport: { pid: 7001, bornAt, closed: true, code: 1, signal: null, stopWhy: null, unconfirmedPid: null, cleanupConfirmed: null, resultSeen: true, resultIdentityBound: false, resultAction: 'pause', authorEntries: 0, originalMutationCalls: 0, workerFailure: failure }, idleSleepGuard: { parentPid: 7002, childPid: 7003, parentFILETIME: String((BigInt(Date.parse(coordinatorBirth)) + 11644473600000n) * 10000n), requestAccepted: true, clearConfirmed: true, closed: true, code: 0, exitSignal: null, flags: 0x80000001, clearFlags: 0x80000000, displayRequired: false, awayModeRequired: false, finding: 'STOPPED' } };
  const resultFile = path.join(captureRoot, 'stdout.log'), startFile = path.join(captureRoot, 'started.json'), captureFile = path.join(captureRoot, 'result.json'); await write(resultFile, result);
  const start = { schema: 'm19-live-capture-start-v1', pid: 7002, started: startedAt, command: 'synthetic-node', args: [path.join(root, 'synthetic-supervisor.mjs'), '--execute', originalConfig, configRef.sha256, String(configRef.bytes)], spawned: true, spawnError: null }; await write(startFile, start);
  await write(captureFile, { ...start, schema: 'm19-live-capture-result-v1', completed, directory: captureRoot, captureComplete: true, exitCode: 1, wrapperExitCode: 1, signal: null, failures: [], stdoutBytes: (await ref(resultFile)).bytes, logCompletion: ['stdout', 'stderr'].map(kind => ({ kind, opened: true, finished: true, failed: false })) });
  const metaBefore = path.join(root, 'preRetry-meta.json'), stateBefore = path.join(root, 'preRetry-state.json'), controlBefore = path.join(root, 'preRetry-control.json'); await write(metaBefore, meta); await write(stateBefore, oldState); await write(controlBefore, oldControl);
  const cleanupFile = path.join(root, 'cleanup.json'); await write(cleanupFile, { schemaVersion: p.CLEANUP_SCHEMA, run: runRef, configRef, supervisorResultRef: await ref(resultFile), supervisorCaptureRef: await ref(captureFile), supervisorStartRef: await ref(startFile), worker: { pid: 7001, bornAt, nativeHandleOwned: true, historicalWorkerOsBirthAvailable: false, absent: true, descendantsAbsent: true }, coordinator: { pid: 7002, startedAt, creationDate: coordinatorBirth, absent: true, descendantsAbsent: true }, observedAt, closed: true, cleanupConfirmed: true, remainingOwned: [], unverifiedPids: [], nativeCim: { source: 'native-cim', queriedAt: observedAt, complete: true, owned: [], unverifiedPids: [], trackedPids: [7001, 7002, 7003, 7004].map(pid => ({ pid, absent: true, directDescendants: [] })) }, automaticRetry: false, automaticResume: false });
  const relayFile = path.join(root, 'relay-neutral.json'); await write(relayFile, { schemaVersion: p.RELAY_SCHEMA, source: 'original-loopback-get', method: 'GET', url: 'http://127.0.0.1:9/__status', status: 200, observedAt, body: { model, runtimeRoot: runtime, retention: { enabled: false }, pending: [], orphaned: [] } });
  const oldAudit = path.join(root, 'historical-failed.json'); await write(oldAudit, { passed: false, passedUnattended: false });
  const evidenceRefs = { supervisorResultRef: await ref(resultFile), supervisorCaptureRef: await ref(captureFile), supervisorStartRef: await ref(startFile), cleanupRef: await ref(cleanupFile), relayStatusRef: await ref(relayFile), preRetry: { metaRef: await ref(metaBefore), stateRef: await ref(stateBefore), controlRef: await ref(controlBefore) }, authorCompletionRefs: [await ref(completionFile)], historicalFailureRefs: [await ref(oldAudit)] };
  const authorization = { schemaVersion: p.AUTHORIZATION_SCHEMA, source: 'direct-user', authorized: true, intent: 'continue_same_task_after_unclaimed_transport_expiry', verbatimUserReply: '继续推进', authorizedAt: at(), run: runRef, label, taskId, callId, nativeRunId, originalConfigRef: configRef, originalOriginRef: await ref(originalOrigin), priorTimeExtensionRef: await ref(priorFile), timeExtensionRef: await ref(timeFile), evidenceRefs, nonterminalScope: true, resetRequestEpochLimits: false, noStoppedCoordinatorReuse: true, passedUnattended: false };
  const authorizationFile = path.join(root, 'authorization.json'); await write(authorizationFile, authorization);
  return { root, runDir, runtime, taskRoot, callRoot, state, operatorRoot, meta, events, resultFile, captureFile, startFile, cleanupFile, relayFile, relayRequestBytes, completionFile, oldAudit, metaBefore, stateBefore, controlBefore, authorizationFile, authorization, options: { epoch: 1, req: label, authorizationRef: await ref(authorizationFile), evidenceRefs } };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function prepare(f: Fixture) { return p.prepareUnclaimedTransportContinuation(await h.loadRun(f.runDir), { label, ...f.options }); }
async function refresh(f: Fixture) { f.authorization.evidenceRefs = f.options.evidenceRefs; await write(f.authorizationFile, f.authorization); f.options.authorizationRef = await ref(f.authorizationFile); }
async function exit(f: Fixture) {
  await h.recordOperatorControl(f.runDir, { kind: 'exit', note: 'Synthetic explicit retry', perform: async (_run: Json, { intend }: Json) => {
    const before = (await fs.readFile(f.events, 'utf8')).split('\n').filter(Boolean).length, requestedAt = at();
    await intend({ action: 'exit', task: taskId, req: label, method: 'POST', path: `/api/v4/lightweight/tasks/${taskId}/exit`, requestedAt, engineEventLinesBefore: before, body: { exitId: 'retry_after_check' } });
    const when = at(), event = { at: when, class: 'user_action', kind: 'exit', exitId: 'retry_after_check', cause: 'call_outcome_unknown', stageId }, line = JSON.stringify(event); await fs.appendFile(f.events, line + '\n');
    await write(path.join(f.callRoot, 'meta.json'), { ...f.meta, resolution: { exit: 'retry_after_check', at: when } });
    const nextRoot = path.join(f.taskRoot, 'calls', successor); await fs.mkdir(nextRoot); const nextAt = at(); await write(path.join(nextRoot, 'meta.json'), { ...f.meta, callId: successor, status: 'sent', preparedAt: nextAt, history: [{ status: 'prepared', at: nextAt }, { status: 'sent', at: nextAt }], endedAt: undefined });
    return { control: { action: 'exit', task: taskId, req: label, method: 'POST', path: `/api/v4/lightweight/tasks/${taskId}/exit`, requestedAt, respondedAt: at(), engineEventLinesBefore: before, body: { exitId: 'retry_after_check' }, accepted: true, status: 202, answer: { bytes: 5, sha256: 'a'.repeat(64), openCall: { callId: successor, stageId } }, operatorEvents: [{ ref: `${taskId}#${before + 1}`, task: taskId, line: before + 1, kind: 'exit', at: when, stageId, exitId: 'retry_after_check', lineSha256: hash(Buffer.from(line)) }] } };
  } });
}
test('preflight/locked failed close/register/replay preserve unknown, caps and historical failure', async t => {
  const f = await fixture(t), originalMeta = await fs.readFile(path.join(f.callRoot, 'meta.json')), oldAudit = await fs.readFile(f.oldAudit);
  const initial = await prepare(f); assert.equal(initial.record.originalClose, null); assert.equal(initial.authorMutationAuthorized, false); assert.equal(initial.record.accounting.retainedClaims, 0);
  const preflight = await p.preflightUnclaimedTransportContinuation(await h.loadRun(f.runDir), { label, authorization: f.authorization, ...f.options }); assert.equal(preflight.qualified, true); assert.equal(preflight.eligibleContinuationOnly, false);
  const registered = await h.recordUnclaimedTransportContinuation(f.runDir, f.options); assert.equal(registered.registered, true); const run = await h.loadRun(f.runDir); assert.equal(run.requests.get(label).state, 'closed'); assert.equal(run.requests.get(label).claims, 0); assert.equal(run.requests.size, 2); assert.equal(run.epochs.length, 1);
  const closed = await read(path.join(f.state, 'closed.json')); assert.equal(closed.acceptanceLost.lost, true); assert.equal(closed.from, 'queued'); assert.equal(closed.queuedCancellation, undefined);
  const proof = await h.requestInterruptionEvidence(run, label); assert.equal(proof.eligible, false); assert.equal(proof.unclaimedTransportContinuation.eligibleContinuationOnly, true); assert.equal(proof.unclaimedTransportContinuation.resumedContinuation.resumed, false);
  const before = run.lastSha256; assert.equal((await h.recordUnclaimedTransportContinuation(f.runDir, f.options)).alreadyRegistered, true); assert.equal((await h.loadRun(f.runDir)).lastSha256, before);
  assert.deepEqual(await fs.readFile(path.join(f.callRoot, 'meta.json')), originalMeta); assert.deepEqual(await fs.readFile(f.oldAudit), oldAudit); assert.equal(await fs.stat(path.join(f.state, 'dispatch.claim.json')).then(() => true, () => false), false);
});
test('only actual accepted chained guarded exit and unique fresh successor resolve unknown', async t => {
  const f = await fixture(t); await h.recordUnclaimedTransportContinuation(f.runDir, f.options); await exit(f);
  const v = await p.replayUnclaimedTransportContinuation(await h.loadRun(f.runDir), label); assert.equal(v.eligibleContinuationOnly, true, v.problems?.join('; ')); assert.equal(v.resumedContinuation.resumed, true); assert.equal(v.proof.resolution.event.kind, 'exit'); assert.equal(v.proof.resolution.successor.callId, successor); assert.equal(v.evidence.currentEngineCall.status, 'unknown'); assert.equal(v.authorMutationAuthorized, false);
});
test('external packetsRoot evidence follows the original harness mapping', async t => { const f = await fixture(t, true); assert.equal((await prepare(f)).eligibleContinuationOnly, true); await h.recordUnclaimedTransportContinuation(f.runDir, f.options); assert.equal((await p.replayUnclaimedTransportContinuation(await h.loadRun(f.runDir), label)).eligibleContinuationOnly, true); });
test('pre-import supervisor may omit both root identities without inventing qualification', async t => {
  const f = await fixture(t, false, true), rawResult = await fs.readFile(f.resultFile), result = await read(f.resultFile);
  assert.equal(Object.hasOwn(result, 'nativeRunId'), false); assert.equal(Object.hasOwn(result, 'taskId'), false);
  const initial = await prepare(f); assert.equal(initial.record.proof.engineering.boundary.supervisorQualificationBound, false); assert.equal(initial.record.proof.engineering.boundary.workerQualificationCompleted, false);
  assert.equal(initial.record.proof.engineering.nativeHandleClosureBound, true); assert.equal(initial.authorMutationAuthorized, false);
  await h.recordUnclaimedTransportContinuation(f.runDir, f.options); await exit(f);
  const replay = await p.replayUnclaimedTransportContinuation(await h.loadRun(f.runDir), label);
  assert.equal(replay.eligibleContinuationOnly, true, replay.problems?.join('; ')); assert.equal(replay.resumedContinuation.resumed, true);
  assert.equal(replay.proof.engineering.boundary.supervisorQualificationBound, false); assert.equal(replay.authorMutationAuthorized, false); assert.equal(replay.passedUnattended, false);
  assert.deepEqual(await fs.readFile(f.resultFile), rawResult);
});
test('exact aborted relay request archive is opaque, hash-bound and preserved on registered replay', async t => {
  const f = await fixture(t, false, true), archive = path.join(f.runtime, 'done', 'req-2-aborted.json'); await fs.writeFile(archive, f.relayRequestBytes);
  const initial = await prepare(f); assert.deepEqual(initial.record.proof.expiry.abortedRelayRequestRef, await ref(archive)); assert.equal(initial.authorMutationAuthorized, false);
  await h.recordUnclaimedTransportContinuation(f.runDir, f.options); await exit(f);
  const replay = await p.replayUnclaimedTransportContinuation(await h.loadRun(f.runDir), label); assert.equal(replay.eligibleContinuationOnly, true, replay.problems?.join('; '));
  assert.deepEqual(replay.proof.expiry.abortedRelayRequestRef, await ref(archive)); assert.deepEqual(await fs.readFile(archive), f.relayRequestBytes);
  assert.equal(replay.passedUnattended, false); assert.equal(replay.authorMutationAuthorized, false);
});
test('historical prefix survives genuine later begin/intake/claim and future author completion', async t => {
  const f = await fixture(t); await h.recordUnclaimedTransportContinuation(f.runDir, f.options); await exit(f); await h.beginEpoch(f.runDir, { label: 'Synthetic successor epoch' });
  await append(f.runDir, { kind: 'transition', req: 'req-0003', from: null, to: 'queued', epoch: 2 }); await append(f.runDir, { kind: 'transition', req: 'req-0003', from: 'queued', to: 'dispatched', epoch: 2 });
  await fs.mkdir(path.join(f.runDir, 'state', 'req-0003', 'codex-launch'), { recursive: true }); await write(path.join(f.runDir, 'state', 'req-0003', 'codex-launch', 'completion.json'), { syntheticFutureAuthor: true });
  const v = await p.replayUnclaimedTransportContinuation(await h.loadRun(f.runDir), label); assert.equal(v.eligibleContinuationOnly, true, v.problems?.join('; ')); assert.equal(v.record.accounting.originalEpochs, 1); assert.equal(v.record.accounting.intakenRequests, 2); assert.equal(v.record.proof.engineering.completions.length, 1);
});
const artifactNegatives: [string, (f: Fixture) => Promise<unknown>][] = [
  ['hidden state file', f => fs.writeFile(path.join(f.state, '.secret'), '')], ['unknown state file', f => fs.writeFile(path.join(f.state, 'extra.json'), '{}')],
  ['claim file', f => fs.writeFile(path.join(f.state, 'dispatch.claim.json'), '{}')], ['reservation', f => fs.writeFile(path.join(f.state, 'codex.launch.claim.json'), '{}')],
  ['launch directory', f => fs.mkdir(path.join(f.state, 'codex-launch'))], ['answer', f => fs.writeFile(path.join(f.callRoot, 'answer.md'), 'synthetic')],
  ['partial', f => fs.writeFile(path.join(f.callRoot, 'partial.json'), '{}')], ['ops', f => fs.mkdir(path.join(f.callRoot, 'ops'))],
  ['hidden anchor', f => fs.writeFile(path.join(f.runDir, 'heads', '.unknown'), '{}')], ['bootstrap worker directory', f => fs.mkdir(path.join(f.operatorRoot, 'worker-0002'))],
  ['relay old request', f => fs.writeFile(path.join(f.runtime, 'inbox', 'req-2.json'), '{}')], ['relay hidden partial', f => fs.writeFile(path.join(f.runtime, 'outbox', '.resp-2.partial.json'), '{}')],
  ['aborted relay archive wrong bytes', f => fs.writeFile(path.join(f.runtime, 'done', 'req-2-aborted.json'), 'tampered')],
  ['aborted relay archive wrong name', f => fs.writeFile(path.join(f.runtime, 'done', 'req-2-cancelled.json'), f.relayRequestBytes)],
  ['aborted relay archive wrong directory', f => fs.writeFile(path.join(f.runtime, 'outbox', 'req-2-aborted.json'), f.relayRequestBytes)],
  ['old relay response archive', f => fs.writeFile(path.join(f.runtime, 'done', 'resp-2.json'), '{}')],
  ['aborted relay archive with partial', async f => { await fs.writeFile(path.join(f.runtime, 'done', 'req-2-aborted.json'), f.relayRequestBytes); await fs.writeFile(path.join(f.runtime, 'done', 'req-2-aborted.json.partial'), f.relayRequestBytes); }],
  ['original request changed', f => fs.appendFile(path.join(f.state, 'request.txt'), 'tampered')], ['historical audit changed', f => fs.appendFile(f.oldAudit, 'tampered')],
  ['raw meta drift', async f => write(path.join(f.callRoot, 'meta.json'), { ...f.meta, status: 'sent_after_stop' })],
];
for (const [name, change] of artifactNegatives) test(`reject ${name} without registering or closing`, async t => { const f = await fixture(t); await change(f); await assert.rejects(h.recordUnclaimedTransportContinuation(f.runDir, f.options)); assert.equal(await fs.stat(path.join(f.state, 'closed.json')).then(() => true, () => false), false); });
const metadataNegatives: [string, (v: Json) => void][] = [
  ['worker author entered', v => { v.lastWorkerTransport.authorEntries = 1; v.workerFailure.authorEntries = 1; v.lastWorkerTransport.workerFailure.authorEntries = 1; }],
  ['original mutation happened', v => { v.lastWorkerTransport.originalMutationCalls = 1; v.workerFailure.originalMutationCalls = 1; v.lastWorkerTransport.workerFailure.originalMutationCalls = 1; }],
  ['worker identity falsely upgraded', v => { v.lastWorkerTransport.resultIdentityBound = true; v.workerFailure.identityBound = true; v.lastWorkerTransport.workerFailure.identityBound = true; }],
  ['wrong failure boundary', v => { v.workerFailure.code = 'OTHER_FAILURE'; v.lastWorkerTransport.workerFailure.code = 'OTHER_FAILURE'; }],
  ['unconfirmed close', v => { v.lastWorkerTransport.closed = false; }], ['wrong qualified supervisor task', v => { v.taskId = 'lw-other'; }],
  ['wrong qualified supervisor native run', v => { v.nativeRunId = 'native-other'; }],
  ['supervisor task identity only omitted', v => { delete v.taskId; }], ['supervisor native identity only omitted', v => { delete v.nativeRunId; }],
  ['supervisor identities explicitly null', v => { v.taskId = null; v.nativeRunId = null; }],
  ['supervisor identities blank', v => { v.taskId = ''; v.nativeRunId = ''; }],
  ['uncleared guard', v => { v.idleSleepGuard.clearConfirmed = false; }],
];
for (const [name, change] of metadataNegatives) test(`reject ${name} even if caller repins raw result`, async t => { const f = await fixture(t), v = await read(f.resultFile); change(v); await write(f.resultFile, v); f.options.evidenceRefs.supervisorResultRef = await ref(f.resultFile); const c = await read(f.captureFile); c.stdoutBytes = f.options.evidenceRefs.supervisorResultRef.bytes; await write(f.captureFile, c); f.options.evidenceRefs.supervisorCaptureRef = await ref(f.captureFile); const clean = await read(f.cleanupFile); clean.supervisorResultRef = f.options.evidenceRefs.supervisorResultRef; clean.supervisorCaptureRef = f.options.evidenceRefs.supervisorCaptureRef; await write(f.cleanupFile, clean); f.options.evidenceRefs.cleanupRef = await ref(f.cleanupFile); await refresh(f); await assert.rejects(prepare(f)); });
test('reject pending relay, uncertain CIM, wrong coordinator birthday, omitted author completion', async t => {
  for (const kind of ['relay', 'cim', 'birth', 'completion']) { await t.test(kind, async t => { const f = await fixture(t); if (kind === 'relay') { const v = await read(f.relayFile); v.body.pending = ['2']; await write(f.relayFile, v); f.options.evidenceRefs.relayStatusRef = await ref(f.relayFile); } else if (kind === 'completion') f.options.evidenceRefs.authorCompletionRefs = []; else { const v = await read(f.cleanupFile); if (kind === 'birth') v.coordinator.creationDate = at(-109000); else v.nativeCim.trackedPids[0].directDescendants = [9999]; await write(f.cleanupFile, v); f.options.evidenceRefs.cleanupRef = await ref(f.cleanupFile); } await refresh(f); await assert.rejects(prepare(f)); }); }
});
test('record/old snapshot tamper is not accepted on replay', async t => { const f = await fixture(t); await h.recordUnclaimedTransportContinuation(f.runDir, f.options); await fs.appendFile(path.join(f.state, p.META_NOW_NAME), 'tampered'); await assert.rejects(h.loadRun(f.runDir)); });
test('registered aborted relay archive cannot be replaced or removed', async t => {
  const f = await fixture(t), archive = path.join(f.runtime, 'done', 'req-2-aborted.json'); await fs.writeFile(archive, f.relayRequestBytes); await h.recordUnclaimedTransportContinuation(f.runDir, f.options);
  await fs.writeFile(archive, 'tampered'); assert.equal((await p.replayUnclaimedTransportContinuation(await h.loadRun(f.runDir), label)).eligibleContinuationOnly, false);
  await fs.unlink(archive); assert.equal((await p.replayUnclaimedTransportContinuation(await h.loadRun(f.runDir), label)).eligibleContinuationOnly, false);
});
test('unknown resolution without an accepted chained exit is refused', async t => { const f = await fixture(t); await h.recordUnclaimedTransportContinuation(f.runDir, f.options); await write(path.join(f.callRoot, 'meta.json'), { ...f.meta, resolution: { exit: 'retry_after_check', at: at() } }); assert.equal((await p.replayUnclaimedTransportContinuation(await h.loadRun(f.runDir), label)).eligibleContinuationOnly, false); });
test('expired historical record stays accounting-only and never becomes an author permit', async t => { const f = await fixture(t); await h.recordUnclaimedTransportContinuation(f.runDir, f.options); t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 86400000 }); const v = await p.replayUnclaimedTransportContinuation(await h.loadRun(f.runDir), label); assert.equal(v.eligibleContinuationOnly, true); assert.equal(v.continuationDeadlineExpired, true); assert.equal(v.authorMutationAuthorized, false); assert.equal(v.passedUnattended, false); });
