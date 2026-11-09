// Synthetic offline proof fixtures only: no API, service, model, scientific body or native process.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import test, { after as afterTests } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST) : fileURLToPath(new URL('../../../tools/lightweight/blind/', import.meta.url));
const load = (name: string) => import(pathToFileURL(path.join(blindRoot, name)).href);
const n = await load('noAuthorTransportContinuation.mjs');
const pr = await load('pausedReservedTransportContinuation.mjs');
const h = await load('run.mjs'), p = await load('unclaimedTransportContinuation.mjs'), packet = await load('packet.mjs'), channel = await load('codexChannel.mjs');
const { proofReadWindow: fixtureReadWindow } = await load('proofReadWindow.mjs');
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

const targetLabel = 'req-0003', finalCall = 'call-00000000-0000-4000-8000-000000000003';
async function claimedFixture(t: test.TestContext, reusedHistoricalPid = false) {
  const actualNow = Date.now() - 10800000; t.mock.timers.enable({ apis: ['Date'], now: actualNow - 7200000 });
  const f = await fixture(t, true, true); await h.recordUnclaimedTransportContinuation(f.runDir, f.options); await exit(f);
  const historicalCleanupRef = await ref(f.cleanupFile), historical = await read(f.cleanupFile);
  const priorCim = path.join(f.root, 'prior-cim.json'); await write(priorCim, { observedAt: historical.observedAt, rows: [{ ProcessId: 999, ParentProcessId: 0 }] });
  const nextRoot = path.join(f.taskRoot, 'calls', successor), oldNext = await read(path.join(nextRoot, 'meta.json'));
  const unknownAt = new Date(Date.parse(oldNext.preparedAt) + 5400000).toISOString(), completed = new Date(Date.parse(unknownAt) + 5000).toISOString();
  t.mock.timers.setTime(Date.parse(unknownAt) - 60000);
  const state = path.join(f.runDir, 'state', targetLabel), operatorRoot = path.join(f.root, 'new-operator'), captureRoot = path.join(f.root, 'new-capture'), workerRoot = path.join(operatorRoot, 'worker-0002');
  for (const dir of [state, operatorRoot, captureRoot, workerRoot]) await fs.mkdir(dir, { recursive: true });
  const request = Buffer.from('Synthetic opaque successor only.\n'), relayRequestBytes = Buffer.from('Synthetic opaque successor relay.\n'), runConfig = await read(path.join(f.runDir, 'run.json'));
  const instruction = await channel.loadCodexInstruction(), packetDir = path.join(runConfig.packetsRoot, targetLabel);
  const manifest = await packet.writePacket({ packetDir, requestBytes: request, instruction });
  await write(path.join(state, 'identity.json'), { label: targetLabel, prompt: { sha256: hash(request), bytes: request.length }, engine: { taskId, callId: successor, stageId, channel: 'api', modelId: model }, relay: { id: '3', requestName: 'req-3.json', inboxSha256: hash(relayRequestBytes) }, modelIdentity: { truthful: true } });
  await write(path.join(state, 'packet-manifest.json'), manifest); await fs.writeFile(path.join(state, 'request.txt'), request);
  const evidence = Object.fromEntries(await Promise.all(['identity.json', 'packet-manifest.json', 'request.txt'].map(async name => [`state/${targetLabel}/${name}`, (await ref(path.join(state, name))).sha256])));
  for (const [name, pin] of Object.entries(manifest.files) as [string, Json][]) evidence[`packets/${targetLabel}/${name}`] = pin.sha256;
  await append(f.runDir, { kind: 'transition', req: targetLabel, from: null, to: 'queued', epoch: 1, evidence });
  await fs.writeFile(path.join(nextRoot, 'request.md'), request); await write(path.join(nextRoot, 'inputs.json'), { synthetic: true });
  const begun = await h.beginEpoch(f.runDir, { label: 'Synthetic worker begin' });
  const claim = { schemaVersion: 'lightweight-blind-claim-v1', label: targetLabel, epoch: 2, token: '11111111-1111-4111-8111-111111111111',
    authorChannel: channel.CODEX_CHANNEL, pid: 8001, claimedAt: at(), prompt: channel.CODEX_SPAWN, promptSha256: hash(Buffer.from(channel.CODEX_SPAWN)), packetDir, manifestFile: path.join(state, 'packet-manifest.json'), packetAtClaim: { intact: true, files: Object.keys(manifest.files).length } };
  await write(path.join(state, 'dispatch.claim.json'), claim);
  await append(f.runDir, { kind: 'transition', req: targetLabel, from: 'queued', to: 'dispatched', epoch: 2, evidence: { [`state/${targetLabel}/dispatch.claim.json`]: (await ref(path.join(state, 'dispatch.claim.json'))).sha256 } });
  const snapshot = (epoch: number, currentState: string) => ({ bound: true, epoch, workerEpoch: 2, permit: null, reservationBound: false, requests: [{ label: targetLabel, state: currentState }] });
  for (const ordinal of [1, 2, 3]) {
    const id = String(ordinal).padStart(6, '0'), action = ['begin', 'claim', 'reserve'][ordinal - 1];
    await write(path.join(workerRoot, id + '-before.json'), { epoch: 2, decision: { action, ...(ordinal === 1 ? {} : { req: targetLabel }) }, snapshot: snapshot(ordinal === 1 ? 1 : 2, ordinal === 3 ? 'dispatched' : 'queued'), nativeReady: false, originalGuardNotOverridden: true });
    for (const kind of ['original-false', 'independent-supplement']) await fs.writeFile(path.join(workerRoot, id + '-observe-01-' + kind + '.json'), Buffer.from('Synthetic opaque observation bytes, not JSON.'));
  }
  await write(path.join(workerRoot, '000001-after.json'), { action: 'begin', req: null, originalMethod: 'beginEpoch', originalResult: begun, automaticRetry: false, nativeReady: false });
  await write(path.join(workerRoot, '000002-after.json'), { action: 'claim', req: targetLabel, originalMethod: 'claim', originalResult: { claimed: true, label: targetLabel, epoch: 2, spawn: { channel: channel.CODEX_CHANNEL, prompt: claim.prompt, packetDir, manifestFile: claim.manifestFile, claimToken: claim.token }, dispatchedInEpoch: 1, rotation: runConfig.rotation }, automaticRetry: false, nativeReady: false });
  t.mock.timers.setTime(actualNow);
  const meta: Json = { ...oldNext, callId: successor, status: 'unknown', history: [{ status: 'prepared', at: oldNext.preparedAt }, { status: 'sent', at: oldNext.preparedAt }, { status: 'unknown', at: unknownAt }], endedAt: unknownAt };
  const currentState = { machine: { kind: 'technical_pause', cause: 'call_outcome_unknown' }, position: { stageId }, openCall: { callId: successor, stageId } }, control = { modelId: model, request: 'none', auto: true, requestLimit: 80 };
  await write(path.join(nextRoot, 'meta.json'), meta); await write(path.join(f.taskRoot, 'run/state.json'), currentState); await write(path.join(f.taskRoot, 'control.json'), control);
  const timeExtensionRef = f.authorization.timeExtensionRef, time = await read(timeExtensionRef.file), baseConfigRef = (await read(f.authorization.originalConfigRef.file)).continuation.baseConfigRef, baseOriginRef = (await read(f.authorization.originalConfigRef.file)).continuation.baseOriginRef;
  const limits = (await read(baseConfigRef.file)).limits, directFile = path.join(f.root, 'direct.json'), permissionFile = path.join(f.root, 'permission.json');
  await write(directFile, { schemaVersion: 'm36-direct-user-authority-v1', originalAuthorizedAt: time.authorizedAt, latestVerbatimUserReply: '继续推进', sameTask: true, conversationEventTimeClaimed: false, resetQuotas: false, reuseStoppedCoordinator: false, passedUnattended: false });
  const directUserAuthorityRef = await ref(directFile);
  await write(permissionFile, { schemaVersion: 'native-user-continuation-authorization-v1', authorized: true, taskId, nativeRunId, segmentRoot: operatorRoot, authorizedAt: time.authorizedAt, humanReply: '继续推进', originalLimits: limits,
    baseConfigRef, baseOriginRef, timeExtensionRef, authorityRef: directUserAuthorityRef, resetDeadline: false, resetQuotas: false, reuseStoppedCoordinator: false, newScientificTask: false, passedUnattended: false });
  const continuationPermissionRef = await ref(permissionFile), configFile = path.join(operatorRoot, 'native-execution-config.json');
  await write(configFile, { nativeRunId, taskId, operatorRoot, limits, metadata: { runDir: f.runDir, taskRoot: f.taskRoot }, continuation: { baseConfigRef, baseOriginRef, timeExtensionRef, authorizationRef: continuationPermissionRef } });
  const configRef = await ref(configFile), originFile = path.join(operatorRoot, 'whole-operator-origin.json'); await write(originFile, { nativeRunId, taskId, configSha256: configRef.sha256 });
  const bornAt = new Date(Date.parse(unknownAt) - 120000).toISOString(), started = new Date(Date.parse(bornAt) - 1000).toISOString();
  const failure = { schemaVersion: 'native-execution-worker-result-v1', action: 'pause', failed: true, stopLatched: true, originalOperationStillUnconfirmed: false, code: 'EXECUTION_QUALIFICATION_WITNESS_HARNESS_OR_CONTROL_CHANGED', firstStopReason: { code: 'EXECUTION_QUALIFICATION_WITNESS_HARNESS_OR_CONTROL_CHANGED' }, epoch: 2, nativeRunId, taskId, configSha256: configRef.sha256, identityBound: true, diagnosticOnly: true, authorEntries: 0, originalMutationCalls: 2 };
  const filetime = (when: string) => String((BigInt(Date.parse(when)) + 11644473600000n) * 10000n);
  const result = { schemaVersion: 'native-continuation-supervisor-result-v1', passed: false, passedUnattended: false, originalFinalAuditPassed: false, stopLatched: true, automaticRetry: false, automaticResume: false, nativeReady: false,
    authorEntries: 0, originalMutationCalls: 0, modelCalls: 0, records: [], workerFailure: failure,
    lastWorkerTransport: { pid: 8001, bornAt, closed: true, code: 1, signal: null, stopWhy: null, unconfirmedPid: null, cleanupConfirmed: null, resultSeen: true, resultIdentityBound: true, resultAction: 'pause', authorEntries: 0, originalMutationCalls: 2, workerFailure: failure },
    idleSleepGuard: { parentPid: 8002, childPid: 8003, parentFILETIME: filetime(started), childFILETIME: filetime(started), requestAccepted: true, clearConfirmed: true, closed: true, code: 0, exitSignal: null, flags: 0x80000001, clearFlags: 0x80000000, displayRequired: false, awayModeRequired: false, endedAt: completed } };
  const resultFile = path.join(captureRoot, 'stdout.log'), startFile = path.join(captureRoot, 'started.json'), captureFile = path.join(captureRoot, 'result.json'); await write(resultFile, result);
  const start = { schema: 'm19-live-capture-start-v1', pid: 8002, started, command: 'synthetic-node', args: [path.join(f.root, 'supervisor.mjs'), '--execute', configFile, configRef.sha256, String(configRef.bytes)], spawned: true, spawnError: null }; await write(startFile, start);
  await write(captureFile, { ...start, schema: 'm19-live-capture-result-v1', completed, directory: captureRoot, captureComplete: true, exitCode: 1, wrapperExitCode: 1, signal: null, failures: [], stdoutBytes: (await ref(resultFile)).bytes, stderrBytes: 0, logCompletion: ['stdout', 'stderr'].map(kind => ({ kind, opened: true, finished: true, failed: false })) });
  const observedAt = at(-10000), nativeCim = path.join(f.root, 'current-cim.json'), cimRows: Json[] = [{ ProcessId: 0, ParentProcessId: 0, CreationDate: null }];
  if (reusedHistoricalPid) {
    const reusedBirth = new Date(Date.parse(historical.observedAt) + 60000).toISOString();
    cimRows.push({ ProcessId: 7004, ParentProcessId: 999, CreationDate: reusedBirth }, { ProcessId: 7005, ParentProcessId: 7004, CreationDate: new Date(Date.parse(reusedBirth) + 1000).toISOString() });
  }
  await write(nativeCim, { observedAt, rows: cimRows });
  const cleanupFile = path.join(f.root, 'current-cleanup.json'); await write(cleanupFile, { schemaVersion: n.CLEANUP_SCHEMA, run: f.authorization.run, configRef, supervisorResultRef: await ref(resultFile), supervisorCaptureRef: await ref(captureFile), supervisorStartRef: await ref(startFile),
    worker: { pid: 8001, bornAt, nativeHandleOwned: true, historicalWorkerOsBirthAvailable: false }, coordinator: { pid: 8002, startedAt: started, creationDate: started }, guard: { pid: 8003, creationDate: started },
    observedAt, closed: true, cleanupConfirmed: true, remainingOwned: [], unverifiedPids: [], historicalCleanupRef, priorCimRawRef: await ref(priorCim), nativeCimRawRef: await ref(nativeCim), automaticRetry: false, automaticResume: false });
  const relayFile = path.join(f.root, 'current-relay.json'); await write(relayFile, { schemaVersion: n.RELAY_SCHEMA, source: 'original-loopback-get', method: 'GET', url: runConfig.relayOrigin + '/__status', status: 200, observedAt, body: { model, runtimeRoot: f.runtime, retention: { enabled: false }, pending: [], orphaned: [] } });
  const preRetry: Json = {};
  for (const [key, value] of [['metaRef', meta], ['stateRef', currentState], ['controlRef', control]] as [string, Json][]) { const file = path.join(f.root, 'current-' + key + '.json'); await write(file, value); preRetry[key] = await ref(file); }
  const workerLedgerRefs = await Promise.all((await fs.readdir(workerRoot)).map(name => ref(path.join(workerRoot, name))));
  const evidenceRefs = { supervisorResultRef: await ref(resultFile), supervisorCaptureRef: await ref(captureFile), supervisorStartRef: await ref(startFile), workerBeforeRef: await ref(path.join(workerRoot, '000003-before.json')), workerLedgerRefs, cleanupRef: await ref(cleanupFile), relayStatusRef: await ref(relayFile), preRetry, authorCompletionRefs: f.options.evidenceRefs.authorCompletionRefs, historicalFailureRefs: f.options.evidenceRefs.historicalFailureRefs };
  const authorization = { schemaVersion: n.AUTHORIZATION_SCHEMA, source: 'direct-user', authorized: true, intent: 'continue_same_task_after_no_author_transport_expiry', verbatimUserReply: '继续推进', authorizedAt: time.authorizedAt, recordedAt: at(),
    run: f.authorization.run, label: targetLabel, taskId, callId: successor, nativeRunId, originalConfigRef: configRef, originalOriginRef: await ref(originFile), directUserAuthorityRef, continuationPermissionRef, timeExtensionRef, evidenceRefs,
    nonterminalScope: true, resetRequestEpochLimits: false, noStoppedCoordinatorReuse: true, noAdditionalTimeGranted: true, passedUnattended: false };
  const authorizationFile = path.join(f.root, 'current-authorization.json'); await write(authorizationFile, authorization);
  return { ...f, prior: f, state, operatorRoot, workerRoot, callRoot: nextRoot, meta, resultFile, captureFile, startFile, cleanupFile, relayFile, nativeCim, priorCim, relayRequestBytes, authorization, authorizationFile,
    options: { epoch: 2, req: targetLabel, authorizationRef: await ref(authorizationFile), evidenceRefs } };
}
type Claimed = Awaited<ReturnType<typeof claimedFixture>>;
async function exitClaimed(f: Claimed) {
  await h.recordOperatorControl(f.runDir, { kind: 'exit', note: 'Synthetic current explicitly guarded retry', perform: async (_run: Json, { intend }: Json) => {
    const before = (await fs.readFile(f.events, 'utf8')).split('\n').filter(Boolean).length, requestedAt = at();
    await intend({ action: 'exit', task: taskId, req: targetLabel, method: 'POST', path: `/api/v4/lightweight/tasks/${taskId}/exit`, requestedAt, engineEventLinesBefore: before, body: { exitId: 'retry_after_check' } });
    const when = at(), event = { at: when, class: 'user_action', kind: 'exit', exitId: 'retry_after_check', cause: 'call_outcome_unknown', stageId }, line = JSON.stringify(event);
    await fs.appendFile(f.events, line + '\n'); await write(path.join(f.callRoot, 'meta.json'), { ...f.meta, resolution: { exit: 'retry_after_check', at: when } });
    const nextRoot = path.join(f.taskRoot, 'calls', finalCall); await fs.mkdir(nextRoot); const nextAt = at();
    await write(path.join(nextRoot, 'meta.json'), { ...f.meta, callId: finalCall, status: 'sent', preparedAt: nextAt, history: [{ status: 'prepared', at: nextAt }, { status: 'sent', at: nextAt }], endedAt: undefined });
    return { control: { action: 'exit', task: taskId, req: targetLabel, method: 'POST', path: `/api/v4/lightweight/tasks/${taskId}/exit`, requestedAt, respondedAt: at(), engineEventLinesBefore: before,
      body: { exitId: 'retry_after_check' }, accepted: true, status: 202, answer: { bytes: 5, sha256: 'a'.repeat(64), openCall: { callId: finalCall, stageId } },
      operatorEvents: [{ ref: `${taskId}#${before + 1}`, task: taskId, line: before + 1, kind: 'exit', at: when, stageId, exitId: 'retry_after_check', lineSha256: hash(Buffer.from(line)) }] } };
  } });
}

const completedLabel = 'req-0004', pausedLabel = 'req-0005', pausedCallId = 'call-00000000-0000-4000-8000-000000000004';
async function pausedFixture(t: test.TestContext, reusedHistoricalPid = false) {
  const realNow = Date.now(), atOffset = (mins: number) => new Date(realNow + mins * 60000).toISOString();
  const f = await claimedFixture(t, reusedHistoricalPid); await h.recordNoAuthorTransportContinuation(f.runDir, f.options); await exitClaimed(f);
  const historicalCleanupRef = await ref(f.cleanupFile), priorCimRawRef = await ref(f.nativeCim);
  const operatorRoot = path.join(f.root, 'paused-operator'), workerRoot = path.join(operatorRoot, 'worker-0002'), captureRoot = path.join(f.root, 'paused-capture');
  const state = path.join(f.runDir, 'state', pausedLabel), callRoot = path.join(f.taskRoot, 'calls', pausedCallId), completionRoot = path.join(f.runDir, 'state', completedLabel, 'codex-launch');
  for (const dir of [workerRoot, captureRoot, state, callRoot, completionRoot]) await fs.mkdir(dir, { recursive: true });
  const runConfig = (await h.loadRun(f.runDir)).config, instruction = await channel.loadCodexInstruction(), request = Buffer.from('Synthetic paused reserved opaque request.\n');
  const workerPid = 8101, supervisorPid = 8102, guardPid = 8103, completedAuthorPid = 8104;
  const snapshots: Json[] = [], results: Json[] = [], chains: Json[] = [], claims: Json[] = [], reservations: Json[] = [];
  async function before(ordinal: number, action: string, req: string | null, permit: Json | null = null) {
    const snapshot = { epoch: 2, workerEpoch: 2, bound: true, reservationBound: Boolean(permit), requests: req ? [{ label: req, state: 'dispatched' }] : [], permit };
    const value = { epoch: 2, decision: { action, ...(req ? { req } : {}) }, snapshot, nativeReady: false, originalGuardNotOverridden: true };
    await write(path.join(workerRoot, `${String(ordinal).padStart(6, '0')}-before.json`), value); snapshots.push(value);
  }
  async function after(ordinal: number, action: string, req: string | null, method: string | null, originalResult: Json) {
    const value = { action, req, ...(method ? { originalMethod: method, originalResult } : { originalLauncher: true, originalResult }), nativeReady: false, automaticRetry: false };
    await write(path.join(workerRoot, `${String(ordinal).padStart(6, '0')}-after.json`), value); results.push(value);
  }
  async function intake(req: string, call: string, ordinal: number | null, minute: number) {
    t.mock.timers.setTime(Date.parse(atOffset(minute))); const folder = path.join(f.runDir, 'state', req); await fs.mkdir(folder, { recursive: true });
    const packetDir = path.join(runConfig.packetsRoot, req), manifest = await packet.writePacket({ packetDir, requestBytes: request, instruction });
    const relayBytes = bytes({ id: req === pausedLabel ? '5' : '4', model, synthetic: true });
    const identity = { label: req, queuedAt: at(), prompt: { sha256: hash(request), bytes: request.length }, engine: { taskId, callId: call, stageId, channel: 'api', modelId: model },
      relay: { id: req === pausedLabel ? '5' : '4', requestName: req === pausedLabel ? 'req-5.json' : 'req-4.json', inboxSha256: hash(relayBytes) }, modelIdentity: { truthful: true } };
    await write(path.join(folder, 'identity.json'), identity); await write(path.join(folder, 'packet-manifest.json'), manifest); await fs.writeFile(path.join(folder, 'request.txt'), request);
    const evidence: Json = Object.fromEntries(await Promise.all(['identity.json', 'packet-manifest.json', 'request.txt'].map(async name => [`state/${req}/${name}`, (await ref(path.join(folder, name))).sha256])));
    for (const [name, pin] of Object.entries(manifest.files) as [string, Json][]) evidence[`packets/${req}/${name}`] = pin.sha256;
    if (ordinal) await before(ordinal, 'intake', null); await append(f.runDir, { kind: 'transition', req, from: null, to: 'queued', epoch: 2, evidence });
    const chain = (await h.loadRun(f.runDir)).chain.at(-1); if (ordinal) { await after(ordinal, 'intake', null, 'intake', { queued: [{ label: req }], skipped: [], alreadyKnown: [], skippedEarlier: [] }); chains.push(chain); }
    return { folder, packetDir, manifest, relayBytes };
  }
  async function claim(req: string, ordinal: number, minute: number, packetFact: Awaited<ReturnType<typeof intake>>) {
    t.mock.timers.setTime(Date.parse(atOffset(minute))); await before(ordinal, 'claim', req);
    const value = { schemaVersion: 'lightweight-blind-claim-v1', label: req, epoch: 2, token: req === pausedLabel ? '00000000-0000-4000-8000-000000000005' : '00000000-0000-4000-8000-000000000004',
      claimedAt: at(), pid: workerPid, authorChannel: channel.CODEX_CHANNEL, manifestFile: path.join(packetFact.folder, 'packet-manifest.json'), prompt: channel.CODEX_SPAWN,
      promptSha256: hash(Buffer.from(channel.CODEX_SPAWN)), packetDir: packetFact.packetDir, packetAtClaim: { intact: true, files: Object.keys(packetFact.manifest.files).length } };
    await write(path.join(packetFact.folder, 'dispatch.claim.json'), value);
    await append(f.runDir, { kind: 'transition', req, from: 'queued', to: 'dispatched', epoch: 2, evidence: { [`state/${req}/dispatch.claim.json`]: (await ref(path.join(packetFact.folder, 'dispatch.claim.json'))).sha256 } });
    const chain = (await h.loadRun(f.runDir)).chain.at(-1); chains.push(chain); claims.push(value);
    await after(ordinal, 'claim', req, 'claim', { claimed: true, label: req, epoch: 2, spawn: { channel: channel.CODEX_CHANNEL, prompt: value.prompt, packetDir: value.packetDir, manifestFile: value.manifestFile, claimToken: value.token }, dispatchedInEpoch: req === pausedLabel ? 3 : 2, rotation: 5 });
    return value;
  }
  const profileFile = path.join(f.root, 'paused-profile.json'); await write(profileFile, { syntheticMeasuredProfile: true });
  async function reserve(req: string, ordinal: number, minute: number, claimValue: Json) {
    t.mock.timers.setTime(Date.parse(atOffset(minute))); await before(ordinal, 'reserve', req);
    const reservation = { schemaVersion: 'lightweight-codex-launch-claim-v1', req, claimToken: claimValue.token, recordDir: path.join(f.runDir, 'state', req, 'codex-launch'), reservedAt: at(), epoch: 2,
      promptSha256: claimValue.promptSha256, profileSha256: (await ref(profileFile)).sha256 };
    await write(path.join(f.runDir, 'state', req, 'codex.launch.claim.json'), reservation);
    await append(f.runDir, { kind: 'recovery', action: 'codex_launch_reserved', req, epoch: 2, evidence: { [`state/${req}/codex.launch.claim.json`]: (await ref(path.join(f.runDir, 'state', req, 'codex.launch.claim.json'))).sha256 } });
    const chain = (await h.loadRun(f.runDir)).chain.at(-1); chains.push(chain); reservations.push(reservation);
    await after(ordinal, 'reserve', req, 'recordCodexLaunch', { startAllowed: true, alreadyReserved: false, req, recordDir: reservation.recordDir, claimToken: reservation.claimToken, epoch: 2, reservation }); return reservation;
  }
  const priorCallRoot = path.join(f.taskRoot, 'calls', finalCall), priorMeta = await read(path.join(priorCallRoot, 'meta.json'));
  await fs.writeFile(path.join(priorCallRoot, 'request.md'), request);
  const completedPacket = await intake(completedLabel, finalCall, null, -131), completedClaim = await claim(completedLabel, 1, -130, completedPacket);
  const completedReservation = await reserve(completedLabel, 2, -129, completedClaim);
  t.mock.timers.setTime(Date.parse(atOffset(-128))); await before(3, 'native_author', completedLabel, { req: completedLabel, claimToken: completedClaim.token, recordDir: completedReservation.recordDir });
  const completionFile = path.join(completionRoot, 'completion.json'); await write(completionFile, { pid: completedAuthorPid, rootIdentity: { pid: completedAuthorPid, parentPid: workerPid }, closeConfirmed: true, cleanupConfirmed: true, logsComplete: true, remainingOwned: [], unverifiedDescendantPids: [], cleanupErrors: [] });
  await after(3, 'native_author', completedLabel, null, { completionFile, passed: true, recordDir: completionRoot, closeConfirmed: true });
  t.mock.timers.setTime(Date.parse(atOffset(-120))); await before(4, 'publish', completedLabel); await append(f.runDir, { kind: 'transition', req: completedLabel, from: 'dispatched', to: 'published', epoch: 2 });
  chains.push((await h.loadRun(f.runDir)).chain.at(-1)); await after(4, 'publish', completedLabel, 'publish', { published: true, label: completedLabel });
  t.mock.timers.setTime(Date.parse(atOffset(-119))); await before(5, 'audit', completedLabel); await append(f.runDir, { kind: 'transition', req: completedLabel, from: 'published', to: 'audited', epoch: 2 });
  chains.push((await h.loadRun(f.runDir)).chain.at(-1)); await after(5, 'audit', completedLabel, 'audit', { audited: true, label: completedLabel, verdict: { clean: true } });
  await write(path.join(priorCallRoot, 'meta.json'), { ...priorMeta, status: 'received', history: [...priorMeta.history, { status: 'received', at: at() }], receipt: { bytes: 9, sha256: 'b'.repeat(64) } });
  const preparedAt = atOffset(-115), sentAt = atOffset(-115), pauseAt = atOffset(-106), completed = atOffset(-105), capturedAt = atOffset(-90), unknownAt = atOffset(-2), transportDeadlineAt = atOffset(-25);
  const sentMeta: Json = { ...priorMeta, callId: pausedCallId, preparedAt, status: 'sent', history: [{ status: 'prepared', at: preparedAt }, { status: 'sent', at: sentAt }] };
  delete sentMeta.resolution; delete sentMeta.endedAt;
  await write(path.join(callRoot, 'meta.json'), sentMeta); await fs.writeFile(path.join(callRoot, 'request.md'), request); await write(path.join(callRoot, 'inputs.json'), { synthetic: true });
  const currentPacket = await intake(pausedLabel, pausedCallId, 6, -110), currentClaim = await claim(pausedLabel, 7, -109, currentPacket), currentReservation = await reserve(pausedLabel, 8, -108, currentClaim);
  const timeoutArchive = path.join(f.runtime, 'done', 'req-5-timeout.json'); await fs.writeFile(timeoutArchive, currentPacket.relayBytes);
  t.mock.timers.setTime(Date.parse(atOffset(-107))); await before(9, 'native_author', pausedLabel, { req: pausedLabel, claimToken: currentClaim.token, recordDir: currentReservation.recordDir });
  t.mock.timers.setTime(Date.parse(pauseAt)); const events = f.events;
  const sentState = { machine: { kind: 'executing', activity: 'model_call' }, position: { stageId }, openCall: { callId: pausedCallId, stageId } }, pauseControl = { modelId: model, request: 'pause', auto: true, requestLimit: 80 };
  await h.recordOperatorControl(f.runDir, { kind: 'pause', note: 'Synthetic actual user Pause', perform: async (_run: Json, { intend }: Json) => {
    const linesBefore = (await fs.readFile(events, 'utf8')).split('\n').filter(Boolean).length, requestedAt = at();
    const described = { action: 'pause', task: taskId, req: pausedLabel, method: 'POST', path: `/api/v4/lightweight/tasks/${taskId}/pause`, requestedAt, engineEventLinesBefore: linesBefore }; await intend(described);
    const event = { at: at(), class: 'user_action', kind: 'user_control', control: 'pause', stageId }, line = JSON.stringify(event); await fs.appendFile(events, line + '\n');
    await write(path.join(f.taskRoot, 'control.json'), pauseControl); await write(path.join(f.taskRoot, 'run/state.json'), sentState);
    return { control: { ...described, respondedAt: at(), accepted: true, status: 200, answer: { bytes: 5, sha256: 'a'.repeat(64), auto: true, openCall: { callId: pausedCallId, stageId } },
      operatorEvents: [{ ref: `${taskId}#${linesBefore + 1}`, task: taskId, line: linesBefore + 1, kind: event.kind, at: event.at, stageId, control: 'pause', lineSha256: hash(Buffer.from(line)) }] } };
  } });
  const pause = (await h.loadRun(f.runDir)).chain.at(-1), timeExtensionRef = f.authorization.timeExtensionRef, time = await read(timeExtensionRef.file), oldConfig = await read(f.authorization.originalConfigRef.file);
  const baseConfigRef = oldConfig.continuation.baseConfigRef, baseOriginRef = oldConfig.continuation.baseOriginRef, limits = (await read(baseConfigRef.file)).limits;
  const permissionFile = path.join(f.root, 'paused-old-permission.json'); await write(permissionFile, { schemaVersion: 'native-user-continuation-authorization-v1', authorized: true, taskId, nativeRunId, segmentRoot: operatorRoot,
    authorizedAt: time.authorizedAt, humanReply: time.verbatimUserReply, originalLimits: limits, baseConfigRef, baseOriginRef, timeExtensionRef, authorityRef: f.authorization.directUserAuthorityRef,
    resetDeadline: false, resetQuotas: false, reuseStoppedCoordinator: false, newScientificTask: false, passedUnattended: false });
  const continuationPermissionRef = await ref(permissionFile), originalConfig = path.join(operatorRoot, 'native-execution-config.json');
  await write(originalConfig, { nativeRunId, taskId, operatorRoot, limits, metadata: { runDir: f.runDir, taskRoot: f.taskRoot }, continuation: { baseConfigRef, baseOriginRef, timeExtensionRef, authorizationRef: continuationPermissionRef } });
  const configRef = await ref(originalConfig), originalOrigin = path.join(operatorRoot, 'whole-operator-origin.json'); await write(originalOrigin, { nativeRunId, taskId, configSha256: configRef.sha256 });
  const started = atOffset(-132), bornAt = atOffset(-131.5), filetime = (when: string) => String((BigInt(Date.parse(when)) + 11644473600000n) * 10000n);
  const failure = { schemaVersion: 'native-execution-worker-result-v1', action: 'pause', failed: true, stopLatched: true, originalOperationStillUnconfirmed: true, code: 'KERNEL_STOP', firstStopReason: { code: 'NATIVE_IPC_STOP' },
    epoch: 2, nativeRunId, taskId, configSha256: configRef.sha256, identityBound: true, diagnosticOnly: true, authorEntries: 1, originalMutationCalls: 7 };
  const result = { schemaVersion: 'native-continuation-supervisor-result-v1', code: 'EXECUTION_STOP_LATCHED', countsComplete: false, passed: false, passedUnattended: false, originalFinalAuditPassed: false, stopLatched: true, automaticRetry: false, automaticResume: false, nativeReady: false,
    authorEntries: 0, originalMutationCalls: 0, modelCalls: 0, records: [], workerFailure: failure,
    lastWorkerTransport: { pid: workerPid, bornAt, closed: true, code: 1, signal: null, stopWhy: 'actual user Stop/Pause observed; no automatic engine control', unconfirmedPid: null, cleanupConfirmed: null, resultSeen: true, resultIdentityBound: true,
      resultAction: 'pause', authorEntries: 1, originalMutationCalls: 7, workerFailure: failure }, idleSleepGuard: { parentPid: supervisorPid, childPid: guardPid, parentFILETIME: filetime(started), childFILETIME: filetime(started),
      requestAccepted: true, clearConfirmed: true, closed: true, code: 0, exitSignal: null, flags: 0x80000001, clearFlags: 0x80000000, displayRequired: false, awayModeRequired: false, endedAt: completed, finding: 'IDLE_SLEEP_GUARD_STOPPED' } };
  const resultFile = path.join(captureRoot, 'stdout.log'), startFile = path.join(captureRoot, 'started.json'), captureFile = path.join(captureRoot, 'result.json'); await write(resultFile, result);
  const start = { schema: 'm19-live-capture-start-v1', pid: supervisorPid, started, command: 'synthetic-node', args: [path.join(f.root, 'supervisor.mjs'), '--execute', originalConfig, configRef.sha256, String(configRef.bytes)], spawned: true, spawnError: null }; await write(startFile, start);
  await write(captureFile, { ...start, schema: 'm19-live-capture-result-v1', completed, directory: captureRoot, captureComplete: true, exitCode: 1, wrapperExitCode: 1, signal: null, failures: [], stdoutBytes: (await ref(resultFile)).bytes, stderrBytes: 0,
    logCompletion: ['stdout', 'stderr'].map(kind => ({ kind, opened: true, finished: true, failed: false })) });
  const pauseSnapshot: Json = {}; const snapshotDir = path.join(f.root, 'after-pause'); await fs.mkdir(snapshotDir);
  const snapshotPins: Json[] = [];
  for (const [key, value, source] of [['metaRef', sentMeta, path.join(callRoot, 'meta.json')], ['stateRef', sentState, path.join(f.taskRoot, 'run/state.json')], ['controlRef', pauseControl, path.join(f.taskRoot, 'control.json')]] as [string, Json, string][]) {
    await fs.utimes(source, new Date(sentAt), new Date(sentAt)); const copy = path.join(snapshotDir, key + '.json'); await write(copy, value); pauseSnapshot[key] = await ref(copy);
    snapshotPins.push({ file: source, copy, bytes: pauseSnapshot[key].bytes, sha256: pauseSnapshot[key].sha256, modifiedAt: sentAt, capturedAt });
  }
  const stderrSource = path.join(captureRoot, 'stderr.log'), stderrCopy = path.join(snapshotDir, 'stderr.log');
  await fs.writeFile(stderrSource, Buffer.alloc(0)); await fs.writeFile(stderrCopy, Buffer.alloc(0)); await fs.utimes(stderrSource, new Date(completed), new Date(completed));
  snapshotPins.push({ file: stderrSource, copy: stderrCopy, bytes: 0, sha256: hash(Buffer.alloc(0)), modifiedAt: completed, capturedAt });
  const pauseCheckpointFile = path.join(snapshotDir, 'checkpoint.json'); await write(pauseCheckpointFile, { schema: 'm37-user-safe-pause-checkpoint-v1', capturedAt, completedAt: capturedAt, taskId,
    humanRequest: '找一个安全点，先停吧', pauseAcceptedAt: pause.control.respondedAt, checkpoint: { stageId, deliveredCount: 19, stageCount: 25, finalReportDelivered: false, currentRequest: pausedLabel, callId: pausedCallId },
    apiProjection: { status: 200, taskId, machine: { kind: 'waiting_user', reason: 'user_paused' }, stageId, deliveredCount: 19, requestCount: 5, auto: true }, rawMachine: sentState.machine, callStatus: 'sent',
    execution: { supervisorClosed: true, workerClosed: true, temporaryAwakeGuardClosedAndReleased: true, req0057AuthorCompleted: true, req0058AuthorNotLaunched: true, preservedWorkerConfirmedCounts: { authorEntries: 1, originalMutationCalls: 7 }, originalOperationStillUnconfirmed: true, topAggregateCountsNotUsedAsActualTotals: true },
    preservation: { lastChainSeq: pause.seq, pauseMutationCount: 1, baseRequestCap: 80, baseEpochCap: 16, finiteWindowEndsAt: time.newDeadlineAt, additionalTimeGrantedDuringPause: false, acceptedScienceModified: false,
      claimsReservationsChargesAndFailuresPreserved: true, sourceModifiedDuringPause: false, serviceRestarted: false, automaticRetryOrResume: false, passedUnattended: false }, pins: snapshotPins });
  t.mock.timers.setTime(realNow);
  const meta = { ...sentMeta, status: 'unknown', endedAt: unknownAt, history: [...sentMeta.history, { status: 'unknown', at: unknownAt }], outcomeDetail: `The call was sent and its outcome is unknown: OutcomeUnknownError: The call reached its deadline (${transportDeadlineAt}, time limit 5400 s); its outcome is unknown and it is not sent again.` };
  const currentState = { machine: { kind: 'technical_pause', cause: 'call_outcome_unknown' }, position: { stageId }, openCall: { callId: pausedCallId, stageId } };
  await write(path.join(callRoot, 'meta.json'), meta); await write(path.join(f.taskRoot, 'run/state.json'), currentState); await write(path.join(f.taskRoot, 'control.json'), pauseControl);
  const observedAt = at(-1000), nativeCim = path.join(f.root, 'paused-current-cim.json'); await write(nativeCim, { observedAt, rows: reusedHistoricalPid ? (await read(f.nativeCim)).rows : [{ ProcessId: 0, ParentProcessId: 0, CreationDate: null }] });
  const cleanupFile = path.join(f.root, 'paused-cleanup.json'); await write(cleanupFile, { schemaVersion: pr.CLEANUP_SCHEMA, run: f.authorization.run, configRef,
    supervisorResultRef: await ref(resultFile), supervisorCaptureRef: await ref(captureFile), supervisorStartRef: await ref(startFile), worker: { pid: workerPid, bornAt, nativeHandleOwned: true, historicalWorkerOsBirthAvailable: false },
    coordinator: { pid: supervisorPid, startedAt: started, creationDate: started }, guard: { pid: guardPid, creationDate: started }, observedAt, closed: true, cleanupConfirmed: true, remainingOwned: [], unverifiedPids: [],
    historicalCleanupRef, priorCimRawRef, nativeCimRawRef: await ref(nativeCim), automaticRetry: false, automaticResume: false });
  const relayFile = path.join(f.root, 'paused-relay.json'); await write(relayFile, { schemaVersion: pr.RELAY_SCHEMA, source: 'original-loopback-get', method: 'GET', url: runConfig.relayOrigin + '/__status', status: 200, observedAt,
    body: { model, runtimeRoot: f.runtime, retention: { enabled: false }, pending: [], orphaned: [] } });
  const preRetry: Json = {}; for (const [key, value] of [['metaRef', meta], ['stateRef', currentState], ['controlRef', pauseControl]] as [string, Json][]) { const file = path.join(f.root, 'paused-' + key + '.json'); await write(file, value); preRetry[key] = await ref(file); }
  const pauseCheckpointRef = await ref(pauseCheckpointFile), freshFile = path.join(f.root, 'resumption-authority.json'); await write(freshFile, { schemaVersion: 'm38-direct-user-resumption-authority-v1', source: 'direct-user', authorized: true,
    intent: 'resume_same_task_until_terminal', latestVerbatimUserReply: '继续跑到最后', authorizedAt: at(), observedAt: at(), conversationEventTimeClaimed: false, taskId, nativeRunId, runRef: f.authorization.run,
    pauseCheckpointRef, pauseAcceptedAt: pause.control.respondedAt, timeExtensionRef, originalLimits: limits, resetDeadline: false, resetQuotas: false, reuseStoppedCoordinator: false, newScientificTask: false, passedUnattended: false });
  const evidenceRefs = { supervisorResultRef: await ref(resultFile), supervisorCaptureRef: await ref(captureFile), supervisorStartRef: await ref(startFile), workerBeforeRef: await ref(path.join(workerRoot, '000009-before.json')),
    workerLedgerRefs: await Promise.all((await fs.readdir(workerRoot)).map(name => ref(path.join(workerRoot, name)))), cleanupRef: await ref(cleanupFile), relayStatusRef: await ref(relayFile), preRetry,
    authorCompletionRefs: [await ref(f.completionFile), await ref(completionFile)], historicalFailureRefs: f.options.evidenceRefs.historicalFailureRefs,
    reservationProfileRef: await ref(profileFile), pauseCheckpointRef, pauseSnapshot };
  const authorization = { schemaVersion: pr.AUTHORIZATION_SCHEMA, source: 'direct-user', authorized: true, intent: 'continue_same_task_after_paused_reserved_transport_expiry', verbatimUserReply: '继续跑到最后',
    authorizedAt: at(), originalAuthorizedAt: time.authorizedAt, recordedAt: at(), run: f.authorization.run, label: pausedLabel, taskId, callId: pausedCallId, nativeRunId, originalConfigRef: configRef, originalOriginRef: await ref(originalOrigin),
    directUserAuthorityRef: f.authorization.directUserAuthorityRef, resumptionAuthorityRef: await ref(freshFile), continuationPermissionRef, timeExtensionRef, evidenceRefs,
    nonterminalScope: true, resetRequestEpochLimits: false, noStoppedCoordinatorReuse: true, noAdditionalTimeGranted: true, passedUnattended: false };
  const authorizationFile = path.join(f.root, 'paused-authorization.json'); await write(authorizationFile, authorization);
  return { ...f, prior: f, state, callRoot, operatorRoot, workerRoot, meta, events, resultFile, startFile, captureFile, cleanupFile, relayFile, nativeCim, priorCim: priorCimRawRef.file, completionFile,
    pauseCheckpointFile, freshFile, profileFile, timeoutArchive, reservation: currentReservation, claim: currentClaim, timeExtensionRef, pauseSnapshot, snapshots, results, chains,
    authorization, authorizationFile, options: { epoch: 2, req: pausedLabel, authorizationRef: await ref(authorizationFile), evidenceRefs } };
}
type Paused = Awaited<ReturnType<typeof pausedFixture>>;
// Reuse only construction of immutable synthetic history, never a qualification result.
// Before every case restore every byte, directory, mtime and caller object, then the case
// performs a complete original positive proof before its adversarial mutation.
type FixtureImage = { dirs: string[]; files: Map<string, { raw: Buffer; atime: Date; mtime: Date }> };
const sharedCleanup: (() => unknown | Promise<unknown>)[] = [];
let sharedFixture: { value: Paused; image: FixtureImage } | null = null;
afterTests(async () => { for (const cleanup of sharedCleanup) await cleanup(); });
function cloneFixture<T>(value: T): T {
  if (Buffer.isBuffer(value)) return Buffer.from(value) as T;
  if (Array.isArray(value)) return value.map(v => cloneFixture(v)) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cloneFixture(v)])) as T;
  return value;
}
async function imageFixture(root: string): Promise<FixtureImage> {
  const image: FixtureImage = { dirs: [], files: new Map() };
  const files: { file: string; relative: string }[] = [];
  async function visit(dir: string) {
    // Enumerate the complete synthetic tree first, retaining the original DFS
    // order and checking every entry before descending into a directory.
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name), relative = path.relative(root, file);
      assert.equal(entry.isSymbolicLink(), false); assert.equal(path.isAbsolute(relative) || relative.startsWith('..'), false);
      if (entry.isDirectory()) { image.dirs.push(relative); await visit(file); }
      else { assert.equal(entry.isFile(), true); files.push({ file, relative }); }
    }
  }
  await visit(root);
  // One existing eight-job window avoids underfilled per-directory batches.
  // It still drains failures, reads/stat-checks every file, and returns rows in
  // fixed input order. Neither full-tree restore observation is cached.
  const rows = await fixtureReadWindow(files, async ({ file, relative }: { file: string; relative: string }) => {
    const stat = await fs.stat(file);
    return { relative, saved: { raw: await fs.readFile(file), atime: stat.atime, mtime: stat.mtime } };
  });
  for (const entry of rows) image.files.set(entry.relative, entry.saved);
  return image;
}
async function restoreFixture(root: string, image: FixtureImage) {
  const present = await imageFixture(root), paths = [...present.files.keys(), ...present.dirs].sort((a, b) => b.split(path.sep).length - a.split(path.sep).length);
  for (const relative of paths) if (!image.files.has(relative) && !image.dirs.includes(relative)) {
    const file = path.resolve(root, relative); assert.equal(file.startsWith(root + path.sep), true);
    await fs.rm(file, { recursive: true, force: true });
  }
  for (const relative of image.dirs) if (!present.dirs.includes(relative)) await fs.mkdir(path.join(root, relative), { recursive: true });
  // Existing removal/parent creation remains ordered; only disjoint file writes
  // and each file's own following mtime repair share the bounded work window.
  await fixtureReadWindow([...image.files], async ([relative, saved]: [string, { raw: Buffer; atime: Date; mtime: Date }]) => {
    const file = path.join(root, relative), observed = present.files.get(relative), bytesChanged = !observed || !observed.raw.equals(saved.raw);
    if (bytesChanged) await fs.writeFile(file, saved.raw);
    if (bytesChanged || observed!.mtime.getTime() !== saved.mtime.getTime()) await fs.utimes(file, saved.atime, saved.mtime);
  });
  const restored = await imageFixture(root); assert.deepEqual(restored.dirs.sort(), [...image.dirs].sort()); assert.deepEqual([...restored.files.keys()].sort(), [...image.files.keys()].sort());
  for (const [relative, saved] of image.files) { assert.deepEqual(restored.files.get(relative)!.raw, saved.raw); assert.equal(restored.files.get(relative)!.mtime.toISOString(), saved.mtime.toISOString()); }
}
async function independentPausedFixture(t: test.TestContext): Promise<Paused> {
  if (!sharedFixture) {
    const context = { mock: t.mock, after: (cleanup: () => unknown | Promise<unknown>) => sharedCleanup.push(cleanup) } as unknown as test.TestContext;
    const value = await pausedFixture(context); sharedFixture = { value: cloneFixture(value), image: await imageFixture(value.root) };
  } else await restoreFixture(sharedFixture.value.root, sharedFixture.image);
  return cloneFixture(sharedFixture.value);
}
const preparePaused = async (f: Paused) => pr.preparePausedReservedTransportContinuation(await h.loadRun(f.runDir), { label: pausedLabel, ...f.options });
const pausedSuccessor = 'call-00000000-0000-4000-8000-000000000005';
async function exitPaused(f: Paused, accepted = true) {
  await h.recordOperatorControl(f.runDir, { kind: 'exit', note: 'Synthetic one explicitly guarded retry', perform: async (_run: Json, { intend }: Json) => {
    const before = (await fs.readFile(f.events, 'utf8')).split('\n').filter(Boolean).length, requestedAt = at();
    const described = { action: 'exit', task: taskId, req: pausedLabel, method: 'POST', path: `/api/v4/lightweight/tasks/${taskId}/exit`, requestedAt, engineEventLinesBefore: before, body: { exitId: 'retry_after_check' } }; await intend(described);
    const when = at(), event = { at: when, class: 'user_action', kind: 'exit', exitId: 'retry_after_check', cause: 'call_outcome_unknown', stageId }, line = JSON.stringify(event);
    await fs.appendFile(f.events, line + '\n'); await write(path.join(f.callRoot, 'meta.json'), { ...f.meta, resolution: { exit: 'retry_after_check', at: when } });
    const control = await read(path.join(f.taskRoot, 'control.json'));
    if (control.request === 'none') await preparePausedSuccessor(f);
    await write(path.join(f.taskRoot, 'run/state.json'), { machine: control.request === 'pause' ? { kind: 'waiting_user', reason: 'user_paused' } : { kind: 'executing', activity: 'model_call' }, position: { stageId }, openCall: { callId: pausedSuccessor, stageId } });
    return { control: { ...described, respondedAt: at(), accepted, status: accepted ? 202 : 409, answer: { bytes: 5, sha256: 'a'.repeat(64), openCall: { callId: pausedSuccessor, stageId } },
      operatorEvents: [{ ref: `${taskId}#${before + 1}`, task: taskId, line: before + 1, kind: 'exit', at: when, stageId, exitId: 'retry_after_check', lineSha256: hash(Buffer.from(line)) }] } };
  } });
}
async function preparePausedSuccessor(f: Paused) {
  const nextRoot = path.join(f.taskRoot, 'calls', pausedSuccessor); await fs.mkdir(nextRoot); const nextAt = at();
  await write(path.join(nextRoot, 'meta.json'), { ...f.meta, callId: pausedSuccessor, status: 'sent', preparedAt: nextAt,
    history: [{ status: 'prepared', at: nextAt }, { status: 'sent', at: nextAt }], endedAt: undefined, outcomeDetail: undefined });
}
async function resumePaused(f: Paused, { accepted = true, wrongTask = false, omitReq = false }: { accepted?: boolean; wrongTask?: boolean; omitReq?: boolean } = {}) {
  await h.recordOperatorControl(f.runDir, { kind: 'resume', note: 'Synthetic explicit direct Continue after registered Pause', perform: async (_run: Json, { intend }: Json) => {
    const before = (await fs.readFile(f.events, 'utf8')).split('\n').filter(Boolean).length, requestedAt = at();
    const target = wrongTask ? 'lw-00000000-0000-4000-8000-000000000009' : taskId;
    const described = { action: 'resume', task: target, ...(omitReq ? {} : { req: pausedLabel }), method: 'POST', path: `/api/v4/lightweight/tasks/${target}/resume`, requestedAt, engineEventLinesBefore: before }; await intend(described);
    const when = at(), event = { at: when, class: 'user_action', kind: 'user_control', control: 'resume', stageId }, line = JSON.stringify(event); await fs.appendFile(f.events, line + '\n');
    const control = await read(path.join(f.taskRoot, 'control.json')); control.request = 'none'; if ('updatedAt' in control) control.updatedAt = when; await write(path.join(f.taskRoot, 'control.json'), control);
    const old = await read(path.join(f.callRoot, 'meta.json')), named = old.resolution ? pausedSuccessor : old.callId;
    if (old.resolution && !await fs.stat(path.join(f.taskRoot, 'calls', pausedSuccessor)).then(() => true, () => false)) await preparePausedSuccessor(f);
    return { control: { ...described, respondedAt: at(), accepted, status: accepted ? 202 : 409,
      answer: { bytes: 5, sha256: 'b'.repeat(64), auto: true, budget: { requestLimit: 80 }, openCall: { callId: named, stageId } },
      operatorEvents: [{ ref: `${target}#${before + 1}`, task: target, line: before + 1, kind: 'user_control', control: 'resume', at: when, stageId, lineSha256: hash(Buffer.from(line)) }] } };
  } });
}
async function intakePaused(f: Paused, targetCall = pausedSuccessor, label = 'req-0006') {
  const run = await h.loadRun(f.runDir), state = path.join(f.runDir, 'state', label); await fs.mkdir(state);
  const instruction = await channel.loadCodexInstruction(), request = Buffer.from('Synthetic separately charged opaque retry request.\n');
  const manifest = await packet.writePacket({ packetDir: path.join(run.config.packetsRoot, label), requestBytes: request, instruction });
  await write(path.join(state, 'identity.json'), { label, queuedAt: at(), prompt: { sha256: hash(request), bytes: request.length },
    engine: { taskId, callId: targetCall, stageId, channel: 'api', modelId: model }, modelIdentity: { truthful: true },
    relay: { id: '6', requestName: 'req-6.json', inboxSha256: hash(Buffer.from('Synthetic opaque new relay envelope.')) } });
  await write(path.join(state, 'packet-manifest.json'), manifest); await fs.writeFile(path.join(state, 'request.txt'), request);
  const evidence = Object.fromEntries(await Promise.all(['identity.json', 'packet-manifest.json', 'request.txt'].map(async name => [`state/${label}/${name}`, (await ref(path.join(state, name))).sha256])));
  await append(f.runDir, { kind: 'transition', req: label, from: null, to: 'queued', epoch: 2, evidence });
}
async function refreshPaused(f: Paused) { f.authorization.evidenceRefs = f.options.evidenceRefs; await write(f.authorizationFile, f.authorization); f.options.authorizationRef = await ref(f.authorizationFile); }
async function syncPaused(f: Paused) {
  const capture = await read(f.captureFile); capture.stdoutBytes = (await ref(f.resultFile)).bytes; await write(f.captureFile, capture); const cleanup = await read(f.cleanupFile);
  for (const [key, file] of [['supervisorResultRef', f.resultFile], ['supervisorCaptureRef', f.captureFile], ['supervisorStartRef', f.startFile]] as ['supervisorResultRef' | 'supervisorCaptureRef' | 'supervisorStartRef', string][]) { cleanup[key] = await ref(file); f.options.evidenceRefs[key] = cleanup[key]; }
  cleanup.nativeCimRawRef = await ref(f.nativeCim); await write(f.cleanupFile, cleanup); f.options.evidenceRefs.cleanupRef = await ref(f.cleanupFile); f.options.evidenceRefs.relayStatusRef = await ref(f.relayFile);
  f.options.evidenceRefs.workerLedgerRefs = await Promise.all(f.options.evidenceRefs.workerLedgerRefs.map((pin: Json) => ref(pin.file))); f.options.evidenceRefs.workerBeforeRef = await ref(path.join(f.workerRoot, '000009-before.json'));
  f.options.evidenceRefs.authorCompletionRefs = await Promise.all(f.options.evidenceRefs.authorCompletionRefs.map((pin: Json) => ref(pin.file)));
  for (const key of ['metaRef', 'stateRef', 'controlRef']) f.options.evidenceRefs.preRetry[key] = await ref(f.options.evidenceRefs.preRetry[key].file);
  f.options.evidenceRefs.pauseCheckpointRef = await ref(f.pauseCheckpointFile); f.authorization.resumptionAuthorityRef = await ref(f.freshFile); await refreshPaused(f);
}
test('synthetic real Pause/reservation survives 113-minute late unknown without author or extra time', async t => {
  const f = await independentPausedFixture(t), run = await h.loadRun(f.runDir), prefix = run.lastSha256, unknown = await fs.readFile(path.join(f.callRoot, 'meta.json'));
  const v = await preparePaused(f); assert.equal(v.qualified, true); assert.equal(v.eligibleContinuationOnly, false); assert.equal(v.authorMutationAuthorized, false); assert.equal(v.passedUnattended, false);
  assert.equal(v.record.proof.admission.originalMutationCalls, 7); assert.equal(v.record.proof.admission.earlierAuthorEntries, 1); assert.equal(v.record.proof.admission.finalPrepareOrdinal, 9);
  assert.equal(v.record.proof.expiry.unknownSettledAfterNativeClose, true); assert.equal(v.record.proof.expiry.observedElapsedMs, 6780000);
  assert.equal(v.record.proof.engineCall.status, 'unknown'); assert.equal(v.record.proof.pause.action, 'pause'); assert.equal(v.record.accounting.retainedClaims, 1);
  assert.equal(v.record.accounting.originalEpochs, 2); assert.equal(v.record.proof.reservationConsumedForRetry, false);
  assert.equal(v.record.budget.maxRequests, 80); assert.equal(v.record.budget.maxEpochs, 16); assert.equal(v.record.budget.deadlineAt, (await read(f.timeExtensionRef.file)).newDeadlineAt);
  const checked = await pr.preflightPausedReservedTransportContinuation(run, { label: pausedLabel, authorization: f.authorization, ...f.options });
  assert.equal(checked.qualified, true); assert.equal(checked.eligibleContinuationOnly, false); assert.equal(checked.authorMutationAuthorized, false);
  assert.equal((await h.loadRun(f.runDir)).lastSha256, prefix); assert.deepEqual(await fs.readFile(path.join(f.callRoot, 'meta.json')), unknown); assert.equal(await fs.stat(path.join(f.state, 'closed.json')).then(() => true, () => false), false);
});

const artifacts: [string, (f: Paused) => Promise<unknown>][] = [
  ['current author launch directory', f => fs.mkdir(path.join(f.state, 'codex-launch'))],
  ['current answer', f => fs.writeFile(path.join(f.callRoot, 'answer.md'), 'Synthetic forbidden answer.')],
  ['current partial response', f => fs.writeFile(path.join(f.callRoot, 'partial.json'), '{}')],
  ['current ops', f => fs.mkdir(path.join(f.callRoot, 'ops'))],
  ['current after-entry', f => write(path.join(f.workerRoot, '000009-after.json'), { action: 'native_author', req: pausedLabel, originalLauncher: true, originalResult: { passed: true } })],
  ['unknown worker artifact', f => fs.writeFile(path.join(f.workerRoot, 'admission.json'), '{}')],
  ['hidden state artifact', f => fs.writeFile(path.join(f.state, '.unknown'), 'Synthetic')],
  ['missing timeout archive', f => fs.unlink(f.timeoutArchive)],
  ['wrong timeout archive bytes', f => fs.appendFile(f.timeoutArchive, 'Synthetic altered bytes')],
  ['aborted rather than timeout archive', f => fs.rename(f.timeoutArchive, path.join(f.runtime, 'done', 'req-5-aborted.json'))],
  ['old relay answer', f => fs.writeFile(path.join(f.runtime, 'done', 'resp-5.json'), '{}')],
  ['old relay pending inbox', f => fs.writeFile(path.join(f.runtime, 'inbox', 'req-5.json'), '{}')],
  ['packet provenance bytes changed', f => fs.appendFile(path.join((f.reservation.recordDir as string).replace(/codex-launch$/, 'request.txt')), 'Synthetic drift')],
  ['unknown anchor', f => fs.writeFile(path.join(f.runDir, 'heads', '.unknown'), '{}')],
];
for (const [name, change] of artifacts) test('paused reserved refuses ' + name + ' without registering', async t => {
  const f = await independentPausedFixture(t); assert.equal((await preparePaused(f)).qualified, true); await change(f);
  await assert.rejects(preparePaused(f)); assert.equal(await fs.stat(path.join(f.state, 'closed.json')).then(() => true, () => false), false);
});
type PausedMutation = [string, (f: Paused) => string, (v: Json, f: Paused) => void];
const engineeringChanges: PausedMutation[] = [
  ['aggregate success invented', f => f.resultFile, v => { v.passed = true; }],
  ['aggregate counts substituted', f => f.resultFile, v => { v.authorEntries = 1; }],
  ['worker native close uncertain', f => f.resultFile, v => { v.lastWorkerTransport.closed = false; }],
  ['worker unconfirmed operation erased', f => f.resultFile, v => { v.workerFailure.originalOperationStillUnconfirmed = false; v.lastWorkerTransport.workerFailure.originalOperationStillUnconfirmed = false; }],
  ['worker counts omit prior author', f => f.resultFile, v => { v.workerFailure.authorEntries = 0; v.lastWorkerTransport.workerFailure.authorEntries = 0; v.lastWorkerTransport.authorEntries = 0; }],
  ['worker extra mutation', f => f.resultFile, v => { v.workerFailure.originalMutationCalls = 8; v.lastWorkerTransport.workerFailure.originalMutationCalls = 8; v.lastWorkerTransport.originalMutationCalls = 8; }],
  ['guard uncleared', f => f.resultFile, v => { v.idleSleepGuard.clearConfirmed = false; }],
  ['guard unclosed', f => f.resultFile, v => { v.idleSleepGuard.closed = false; }],
  ['guard false success code', f => f.resultFile, v => { v.idleSleepGuard.code = 1; }],
  ['capture actual close absent', f => f.captureFile, v => { v.captureComplete = false; }],
  ['native close only after original transport deadline', f => f.captureFile, (v, f) => { v.completed = new Date(Date.parse(f.meta.history[1].at) + 5400001).toISOString(); }],
  ['cleanup current uncertainty', f => f.cleanupFile, v => { v.unverifiedPids = [8101]; }],
  ['cleanup automatically resumes', f => f.cleanupFile, v => { v.automaticResume = true; }],
  ['current old native worker remains', f => f.nativeCim, (v, f) => { v.rows.push({ ProcessId: 8101, ParentProcessId: 8102, CreationDate: (f as Json).meta.history[0].at }); }],
  ['current reachable birthday unknown', f => f.nativeCim, v => { v.rows.push({ ProcessId: 9999, ParentProcessId: 8101, CreationDate: null }); }],
  ['relay pending request remains', f => f.relayFile, v => { v.body.pending = ['5']; }],
  ['relay orphan remains', f => f.relayFile, v => { v.body.orphaned = ['5']; }],
  ['relay retention enabled', f => f.relayFile, v => { v.body.retention.enabled = true; }],
  ['prior native author not closed', f => f.completionFile, v => { v.closeConfirmed = false; }],
  ['prior native author incomplete logs', f => f.completionFile, v => { v.logsComplete = false; }],
  ['prior native author descendants remain', f => f.completionFile, v => { v.remainingOwned = [8104]; }],
  ['new worker begin substituted for same-epoch initial claim', f => path.join(f.workerRoot, '000001-before.json'), v => { v.decision = { action: 'begin' }; v.snapshot.epoch = 1; }],
  ['reserved target final permit reused', f => path.join(f.workerRoot, '000009-before.json'), v => { v.snapshot.permit.claimToken = '00000000-0000-4000-8000-000000000004'; }],
  ['final author already entered in before state', f => path.join(f.workerRoot, '000009-before.json'), v => { v.decision.action = 'publish'; }],
  ['reservation completed method changed', f => path.join(f.workerRoot, '000008-after.json'), v => { v.originalMethod = 'claim'; }],
  ['reservation already-reserved result', f => path.join(f.workerRoot, '000008-after.json'), v => { v.originalResult.alreadyReserved = true; }],
  ['prior author result unconfirmed', f => path.join(f.workerRoot, '000003-after.json'), v => { v.originalResult.passed = false; }],
  ['prior audit has no original clean uptake', f => path.join(f.workerRoot, '000005-after.json'), v => { v.originalResult.verdict.clean = false; }],
  ['original intake ambiguously queues two', f => path.join(f.workerRoot, '000006-after.json'), v => { v.originalResult.queued.push('req-0006'); }],
  ['checkpoint fabricated before Pause', f => f.pauseCheckpointFile, v => { v.capturedAt = v.pauseAcceptedAt.slice(0, 11) + '00:00:00.000Z'; }],
  ['checkpoint erases unconfirmed preparation', f => f.pauseCheckpointFile, v => { v.execution.originalOperationStillUnconfirmed = false; }],
  ['checkpoint enlarges finite window', f => f.pauseCheckpointFile, v => { v.preservation.finiteWindowEndsAt = '2099-01-01T00:00:00.000Z'; }],
  ['checkpoint metadata source changed after Pause', f => f.pauseCheckpointFile, v => { v.pins[0].modifiedAt = v.capturedAt; }],
  ['checkpoint source masquerades as its own copy', f => f.pauseCheckpointFile, v => { v.pins[3].copy = v.pins[3].file; }],
  ['fresh Continue inferred instead of direct', f => f.freshFile, v => { v.source = 'supervisor'; }],
  ['fresh Continue old quote reused', f => f.freshFile, v => { v.latestVerbatimUserReply = '继续推进'; }],
  ['fresh Continue cap reset', f => f.freshFile, v => { v.resetQuotas = true; }],
  ['fresh Continue enlarges request cap', f => f.freshFile, v => { v.originalLimits.maxRequests = 81; }],
  ['fresh Continue enlarges epoch cap', f => f.freshFile, v => { v.originalLimits.maxEpochs = 17; }],
  ['fresh Continue time authority replaced', f => f.freshFile, v => { v.timeExtensionRef.sha256 = 'e'.repeat(64); }],
];
for (const [name, file, change] of engineeringChanges) test('paused reserved rejects ' + name + ' even with external repins', async t => {
  const f = await independentPausedFixture(t); assert.equal((await preparePaused(f)).qualified, true); const target = file(f), value = await read(target); change(value, f); await write(target, value); await syncPaused(f);
  await assert.rejects(preparePaused(f)); assert.equal((await h.loadRun(f.runDir)).requests.get(pausedLabel).state, 'dispatched');
  assert.equal(await fs.stat(path.join(f.state, 'closed.json')).then(() => true, () => false), false);
});
test('current unknown cannot masquerade as sent or Stop, even with exact new baseline refs', async t => {
  const f = await independentPausedFixture(t); assert.equal((await preparePaused(f)).qualified, true);
  const altered = { ...f.meta, status: 'sent_after_stop', history: [...f.meta.history.slice(0, 2), { status: 'sent_after_stop', at: f.meta.endedAt }] };
  await write(path.join(f.callRoot, 'meta.json'), altered); await write(f.options.evidenceRefs.preRetry.metaRef.file, altered); await syncPaused(f); await assert.rejects(preparePaused(f));
});
test('host registration retains failed close/claim/reservation and is not eligible until original accepted exit', async t => {
  const f = await independentPausedFixture(t); assert.equal((await preparePaused(f)).qualified, true);
  const oldMeta = await fs.readFile(path.join(f.callRoot, 'meta.json')), claim = await fs.readFile(path.join(f.state, 'dispatch.claim.json')), reservation = await fs.readFile(path.join(f.state, 'codex.launch.claim.json'));
  const before = await h.loadRun(f.runDir), value = await h.recordPausedReservedTransportContinuation(f.runDir, f.options);
  assert.equal(value.registered, true); const registered = await h.loadRun(f.runDir); assert.equal(registered.chain.length, before.chain.length + 2);
  assert.equal(registered.requests.size, before.requests.size); assert.equal(registered.latestEpoch, before.latestEpoch); assert.equal(registered.requests.get(pausedLabel).claims, 1);
  const replay = await pr.replayPausedReservedTransportContinuation(registered, pausedLabel);
  assert.equal(replay.qualified, true, replay.problems?.join('; ')); assert.equal(replay.eligibleContinuationOnly, false); assert.equal(replay.resumedContinuation.resumed, false);
  assert.equal(replay.record.originalClose.acceptanceLost.lost, true); assert.equal(replay.record.proof.reservationConsumedForRetry, false); assert.equal(replay.authorMutationAuthorized, false);
  assert.equal((await h.recordPausedReservedTransportContinuation(f.runDir, f.options)).alreadyRegistered, true); assert.equal((await h.loadRun(f.runDir)).lastSha256, registered.lastSha256);
  assert.deepEqual(await fs.readFile(path.join(f.callRoot, 'meta.json')), oldMeta); assert.deepEqual(await fs.readFile(path.join(f.state, 'dispatch.claim.json')), claim); assert.deepEqual(await fs.readFile(path.join(f.state, 'codex.launch.claim.json')), reservation);
});
test('registered paused reservation admits only unique actual retry successor and keeps historical prefix', async t => {
  const f = await independentPausedFixture(t); assert.equal((await preparePaused(f)).qualified, true); await h.recordPausedReservedTransportContinuation(f.runDir, f.options);
  const original = await h.loadRun(f.runDir), record = await fs.readFile(path.join(f.state, pr.RECORD_NAME)), reservation = await fs.readFile(path.join(f.state, 'codex.launch.claim.json'));
  await exitPaused(f); let replay = await pr.replayPausedReservedTransportContinuation(await h.loadRun(f.runDir), pausedLabel);
  assert.equal(replay.qualified, true, replay.problems?.join('; ')); assert.equal(replay.eligibleContinuationOnly, false); assert.equal(replay.continuationPending, true); assert.equal(replay.proof.resolution.successor, null);
  await resumePaused(f); replay = await pr.replayPausedReservedTransportContinuation(await h.loadRun(f.runDir), pausedLabel);
  assert.equal(replay.qualified, true, replay.problems?.join('; ')); assert.equal(replay.eligibleContinuationOnly, false); assert.equal(replay.continuationPending, true);
  await intakePaused(f); replay = await pr.replayPausedReservedTransportContinuation(await h.loadRun(f.runDir), pausedLabel);
  assert.equal(replay.qualified, true, replay.problems?.join('; ')); assert.equal(replay.eligibleContinuationOnly, true); assert.equal(replay.resumedContinuation.resolution.successor.callId, pausedSuccessor);
  assert.equal(replay.proof.pause.action, 'pause'); assert.equal(replay.proof.resolution.action, 'exit'); assert.equal(replay.proof.engineCall.status, 'unknown');
  assert.equal(replay.proof.resolution.successor.originalRequestAnswered, false); assert.equal(replay.proof.resolution.successor.separatelyAccounted, true);
  const fresh = 'req-0006';
  await h.beginEpoch(f.runDir, { label: 'Synthetic legal separately charged successor epoch' }); await append(f.runDir, { kind: 'transition', req: fresh, from: 'queued', to: 'dispatched', epoch: 3 });
  await fs.mkdir(path.join(f.runDir, 'state', fresh, 'codex-launch')); await write(path.join(f.runDir, 'state', fresh, 'codex-launch', 'completion.json'), { pid: 9001, closeConfirmed: true });
  replay = await pr.replayPausedReservedTransportContinuation(await h.loadRun(f.runDir), pausedLabel);
  assert.equal(replay.qualified, true, replay.problems?.join('; ')); assert.equal(replay.eligibleContinuationOnly, true); assert.equal(replay.record.accounting.originalEpochs, 2);
  assert.equal(replay.record.accounting.intakenRequests, original.requests.size); assert.equal(replay.record.proof.engineering.completions.length, 2); assert.equal(replay.authorMutationAuthorized, false);
  assert.deepEqual(await fs.readFile(path.join(f.state, pr.RECORD_NAME)), record); assert.deepEqual(await fs.readFile(path.join(f.state, 'codex.launch.claim.json')), reservation);
});
test('resolution alone or rejected original retry cannot upgrade registration to eligibility', async t => {
  const f = await independentPausedFixture(t); assert.equal((await preparePaused(f)).qualified, true); await h.recordPausedReservedTransportContinuation(f.runDir, f.options); await exitPaused(f, false);
  const replay = await pr.replayPausedReservedTransportContinuation(await h.loadRun(f.runDir), pausedLabel); assert.equal(replay.qualified, false); assert.equal(replay.eligibleContinuationOnly, false); assert.equal(replay.authorMutationAuthorized, false);
});
test('original Resume before retry clears only Pause and needs its own actual successor intake', async t => {
  const f = await independentPausedFixture(t); await h.recordPausedReservedTransportContinuation(f.runDir, f.options);
  const original = await fs.readFile(path.join(f.state, pr.RECORD_NAME)), oldMeta = await fs.readFile(path.join(f.callRoot, 'meta.json'));
  await resumePaused(f); let value = await pr.replayPausedReservedTransportContinuation(await h.loadRun(f.runDir), pausedLabel);
  assert.equal(value.qualified, true, value.problems?.join('; ')); assert.equal(value.eligibleContinuationOnly, false); assert.equal(value.proof.resolution, null);
  assert.deepEqual(await fs.readFile(path.join(f.callRoot, 'meta.json')), oldMeta); assert.equal(value.resumedContinuation.controls.length, 1);
  await exitPaused(f); value = await pr.replayPausedReservedTransportContinuation(await h.loadRun(f.runDir), pausedLabel);
  assert.equal(value.qualified, true, value.problems?.join('; ')); assert.equal(value.eligibleContinuationOnly, false); assert.equal(value.continuationPending, true);
  await intakePaused(f); value = await pr.replayPausedReservedTransportContinuation(await h.loadRun(f.runDir), pausedLabel);
  assert.equal(value.qualified, true, value.problems?.join('; ')); assert.equal(value.eligibleContinuationOnly, true); assert.equal(value.postRegistrationControls.order, 'resume_then_retry');
  assert.equal(value.proof.resolution.successor.intake.label, 'req-0006'); assert.deepEqual(await fs.readFile(path.join(f.state, pr.RECORD_NAME)), original);
});
test('accepted retry pending is replayable without successor or another retry', async t => {
  const f = await independentPausedFixture(t); await h.recordPausedReservedTransportContinuation(f.runDir, f.options); await exitPaused(f);
  const before = await h.loadRun(f.runDir), old = await fs.readFile(path.join(f.state, pr.RECORD_NAME));
  for (let i = 0; i < 2; i++) {
    const value = await pr.replayPausedReservedTransportContinuation(await h.loadRun(f.runDir), pausedLabel);
    assert.equal(value.qualified, true, value.problems?.join('; ')); assert.equal(value.eligibleContinuationOnly, false); assert.equal(value.continuationPending, true);
    assert.equal(value.resumedContinuation.resumed, false); assert.equal(value.proof.resolution.successor, null); assert.equal(value.postRegistrationControls.resume, null);
  }
  assert.equal((await h.loadRun(f.runDir)).lastSha256, before.lastSha256); assert.deepEqual(await fs.readFile(path.join(f.state, pr.RECORD_NAME)), old);
});
const resumeNegatives: [string, (f: Paused) => Promise<void>][] = [
  ['rejected Resume', f => resumePaused(f, { accepted: false })],
  ['wrong-task Resume', f => resumePaused(f, { wrongTask: true })],
  ['Resume without original request binding', f => resumePaused(f, { omitReq: true })],
  ['repeated Resume', async f => { await resumePaused(f); await resumePaused(f); }],
  ['repeated retry while successor pending', async f => { await exitPaused(f); }],
  ['Pause cleared without original Resume', async f => { const value = await read(path.join(f.taskRoot, 'control.json')); value.request = 'none'; await write(path.join(f.taskRoot, 'control.json'), value); }],
  ['Resume silently resets request cap', async f => { await resumePaused(f); const value = await read(path.join(f.taskRoot, 'control.json')); value.requestLimit = 81; await write(path.join(f.taskRoot, 'control.json'), value); }],
  ['partial pending successor directory', async f => { await fs.mkdir(path.join(f.taskRoot, 'calls', pausedSuccessor)); await fs.writeFile(path.join(f.taskRoot, 'calls', pausedSuccessor, 'partial.txt'), 'Synthetic forbidden partial.'); }],
];
for (const [name, change] of resumeNegatives) test('registered paused continuation rejects ' + name, async t => {
  const f = await independentPausedFixture(t); await h.recordPausedReservedTransportContinuation(f.runDir, f.options); await exitPaused(f); await change(f);
  const value = await pr.replayPausedReservedTransportContinuation(await h.loadRun(f.runDir), pausedLabel);
  assert.equal(value.qualified, false); assert.equal(value.eligibleContinuationOnly, false); assert.equal(value.authorMutationAuthorized, false);
});
test('duplicate successor intake cannot replace a unique separately charged retry', async t => {
  const f = await independentPausedFixture(t); await h.recordPausedReservedTransportContinuation(f.runDir, f.options); await exitPaused(f); await resumePaused(f);
  await intakePaused(f); await intakePaused(f, pausedSuccessor, 'req-0007');
  const value = await pr.replayPausedReservedTransportContinuation(await h.loadRun(f.runDir), pausedLabel); assert.equal(value.qualified, false); assert.equal(value.eligibleContinuationOnly, false);
});
test('Resume before registration cannot create a paused continuation or close', async t => {
  const f = await independentPausedFixture(t); await resumePaused(f);
  await assert.rejects(h.recordPausedReservedTransportContinuation(f.runDir, f.options)); assert.equal(await fs.stat(path.join(f.state, 'closed.json')).then(() => true, () => false), false);
});
test('only actual completed native stderr may be an empty checkpoint pin', async t => {
  const f = await independentPausedFixture(t); assert.equal((await preparePaused(f)).qualified, true);
  const checkpoint = await read(f.pauseCheckpointFile), stderr = checkpoint.pins[3]; assert.equal(stderr.bytes, 0); assert.equal(stderr.sha256, hash(Buffer.alloc(0)));
  const unknown = path.join(f.root, 'unknown-empty.bin'); await fs.writeFile(unknown, Buffer.alloc(0)); stderr.file = unknown; await write(f.pauseCheckpointFile, checkpoint); await syncPaused(f);
  await assert.rejects(preparePaused(f)); assert.equal((await h.loadRun(f.runDir)).requests.get(pausedLabel).state, 'dispatched');
});
test('qualified historical reused PID keeps its immutable per-identity cutoff, never current group cutoff', async t => {
  const f = await pausedFixture(t, true), original = await n.replayNoAuthorTransportContinuation(await h.loadRun(f.runDir), targetLabel);
  assert.equal(original.qualified, true, original.problems?.join('; ')); assert.equal(original.eligibleContinuationOnly, true);
  const before = original.proof.engineering.identities.find((v: Json) => v.pid === 7004), prepared = await preparePaused(f), nowIdentity = prepared.record.proof.engineering.identities.find((v: Json) => v.pid === 7004);
  assert.equal(before.reusedPid, true); assert.equal(nowIdentity.reusedPid, true); assert.equal(nowIdentity.cutoffAt, before.cutoffAt);
  assert.ok(Date.parse(nowIdentity.currentCreationDate) > Date.parse(nowIdentity.cutoffAt)); assert.ok(Date.parse(nowIdentity.currentCreationDate) < Date.parse((await read(f.cleanupFile)).observedAt));
  const oldRecord = path.join(f.runDir, 'state', targetLabel, n.RECORD_NAME), altered = await read(oldRecord); altered.proof.engineering.identities.find((v: Json) => v.pid === 7004).cutoffAt = new Date(Date.parse(before.cutoffAt) - 1).toISOString(); await write(oldRecord, altered);
  await assert.rejects(preparePaused(f)); assert.equal(await fs.stat(path.join(f.state, 'closed.json')).then(() => true, () => false), false);
});

