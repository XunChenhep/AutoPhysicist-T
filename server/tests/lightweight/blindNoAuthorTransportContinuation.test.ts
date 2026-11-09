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
const n = await load('noAuthorTransportContinuation.mjs');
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
  const actualNow = Date.now(); t.mock.timers.enable({ apis: ['Date'], now: actualNow - 7200000 });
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
async function prepareClaimed(f: Claimed) { return n.prepareNoAuthorTransportContinuation(await h.loadRun(f.runDir), { label: targetLabel, ...f.options }); }
async function refreshClaimed(f: Claimed) { f.authorization.evidenceRefs = f.options.evidenceRefs; await write(f.authorizationFile, f.authorization); f.options.authorizationRef = await ref(f.authorizationFile); }
async function synchronizeEvidence(f: Claimed) {
  const capture = await read(f.captureFile); capture.stdoutBytes = (await ref(f.resultFile)).bytes; await write(f.captureFile, capture);
  const cleanup = await read(f.cleanupFile);
  for (const key of ['supervisorResultRef', 'supervisorCaptureRef', 'supervisorStartRef'] as const) {
    const file = { supervisorResultRef: f.resultFile, supervisorCaptureRef: f.captureFile, supervisorStartRef: f.startFile }[key];
    cleanup[key] = await ref(file); f.options.evidenceRefs[key] = cleanup[key];
  }
  cleanup.nativeCimRawRef = await ref(f.nativeCim); cleanup.priorCimRawRef = await ref(f.priorCim); await write(f.cleanupFile, cleanup);
  f.options.evidenceRefs.cleanupRef = await ref(f.cleanupFile); f.options.evidenceRefs.relayStatusRef = await ref(f.relayFile);
  f.options.evidenceRefs.workerLedgerRefs = await Promise.all(f.options.evidenceRefs.workerLedgerRefs.map((pin: Json) => ref(pin.file)));
  f.options.evidenceRefs.workerBeforeRef = await ref(path.join(f.workerRoot, '000003-before.json'));
  for (const key of ['metaRef', 'stateRef', 'controlRef'] as const) f.options.evidenceRefs.preRetry[key] = await ref(f.options.evidenceRefs.preRetry[key].file);
  await refreshClaimed(f);
}
type Rejection = { name: string; file: (f: Claimed) => string; change: (v: Json, f: Claimed) => void };
async function rejectCases(t: test.TestContext, cases: Rejection[]) {
  const f = await claimedFixture(t), files = new Set([f.resultFile, f.captureFile, f.startFile, f.cleanupFile, f.nativeCim, f.priorCim, f.relayFile, f.authorizationFile, ...cases.map(v => v.file(f))]);
  const originals = new Map(await Promise.all([...files].map(async file => [file, await fs.readFile(file)] as const)));
  const authority = structuredClone(f.authorization), options = structuredClone(f.options);
  for (const c of cases) await t.test(c.name, async () => {
    try {
      const file = c.file(f), value = await read(file); c.change(value, f); await write(file, value); await synchronizeEvidence(f);
      await assert.rejects(prepareClaimed(f), (e: Json) => e.code === 'NO_AUTHOR_TRANSPORT_CONTINUATION_INVALID', c.name);
      assert.equal((await h.loadRun(f.runDir)).requests.get(targetLabel).state, 'dispatched');
      assert.equal(await fs.stat(path.join(f.state, 'closed.json')).then(() => true, () => false), false);
    } finally {
      for (const [file, raw] of originals) await fs.writeFile(file, raw);
      f.authorization = structuredClone(authority); f.options = structuredClone(options);
    }
  });
}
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
test('claimed_unreserved preflight preserves charged epoch/claim and never grants entry', async t => {
  const f = await claimedFixture(t), run = await h.loadRun(f.runDir), before = run.lastSha256;
  const v = await n.preflightNoAuthorTransportContinuation(run, { label: targetLabel, authorization: f.authorization, authorizationRef: f.options.authorizationRef, evidenceRefs: f.options.evidenceRefs });
  assert.equal(v.qualified, true); assert.equal(v.eligibleContinuationOnly, false); assert.equal(v.originalClaims, 1); assert.equal(v.originalMutationCalls, 2);
  const prepared = await prepareClaimed(f); assert.equal(prepared.record.originalClose, null); assert.equal(prepared.record.accounting.originalEpochs, 2); assert.equal(prepared.record.proof.admission.originalMutationCalls, 2);
  assert.equal((await h.loadRun(f.runDir)).lastSha256, before); assert.equal(await fs.stat(path.join(f.state, 'closed.json')).then(() => true, () => false), false);
});
test('host appends truthful failed close and separate qualified record, never successful audit', async t => {
  const f = await claimedFixture(t), claim = await fs.readFile(path.join(f.state, 'dispatch.claim.json')), oldFailure = await fs.readFile(f.oldAudit), meta = await fs.readFile(path.join(f.callRoot, 'meta.json'));
  const v = await h.recordNoAuthorTransportContinuation(f.runDir, f.options); assert.equal(v.registered, true);
  const run = await h.loadRun(f.runDir), replay = await n.replayNoAuthorTransportContinuation(run, targetLabel);
  assert.equal(run.requests.get(targetLabel).claims, 1); assert.equal(run.latestEpoch, 2); assert.equal(replay.qualified, true, replay.problems?.join('; ')); assert.equal(replay.eligibleContinuationOnly, false);
  assert.equal(replay.record.originalClose.acceptanceLost.lost, true); assert.equal(replay.passedUnattended, false); assert.equal(replay.authorMutationAuthorized, false);
  assert.deepEqual(await fs.readFile(path.join(f.state, 'dispatch.claim.json')), claim); assert.deepEqual(await fs.readFile(f.oldAudit), oldFailure); assert.deepEqual(await fs.readFile(path.join(f.callRoot, 'meta.json')), meta);
  assert.equal((await h.recordNoAuthorTransportContinuation(f.runDir, f.options)).alreadyRegistered, true);
});
test('historical PID reuse before latest unrelated capture close is not false absence', async t => {
  const f = await claimedFixture(t, true), v = await prepareClaimed(f), identity = v.record.proof.engineering.identities.find((row: Json) => row.pid === 7004);
  assert.equal(identity.originalOldIdentityAbsent, true); assert.equal(identity.physicalPidPresent, true); assert.equal(identity.reusedPid, true); assert.equal(identity.directDescendants[0].pid, 7005);
});

test('qualified record releases only its actual unique guarded successor and preserves charged history', async t => {
  const f = await claimedFixture(t); await h.recordNoAuthorTransportContinuation(f.runDir, f.options); const prefix = await h.loadRun(f.runDir);
  const record = await fs.readFile(path.join(f.state, n.RECORD_NAME)), claim = await fs.readFile(path.join(f.state, 'dispatch.claim.json'));
  await exitClaimed(f); let replay = await n.replayNoAuthorTransportContinuation(await h.loadRun(f.runDir), targetLabel);
  assert.equal(replay.qualified, true, replay.problems?.join('; ')); assert.equal(replay.eligibleContinuationOnly, true); assert.equal(replay.resumedContinuation.resolution.successor.callId, finalCall);
  assert.equal(replay.evidence.currentEngineCall.metaSha256, f.options.evidenceRefs.preRetry.metaRef.sha256); assert.equal(replay.proof.resolution.event.kind, 'exit');
  assert.equal(replay.proof.engineCall.requestSha256, (await read(path.join(f.state, 'identity.json'))).prompt.sha256);
  const fresh = 'req-0004'; await fs.mkdir(path.join(f.runDir, 'state', fresh)); await append(f.runDir, { kind: 'transition', req: fresh, from: null, to: 'queued', epoch: 2 });
  await h.beginEpoch(f.runDir, { label: 'Synthetic legal successor epoch' }); await append(f.runDir, { kind: 'transition', req: fresh, from: 'queued', to: 'dispatched', epoch: 3 });
  await fs.mkdir(path.join(f.runDir, 'state', fresh, 'codex-launch')); await write(path.join(f.runDir, 'state', fresh, 'codex-launch', 'completion.json'), { pid: 9001, closeConfirmed: true });
  replay = await n.replayNoAuthorTransportContinuation(await h.loadRun(f.runDir), targetLabel);
  assert.equal(replay.qualified, true, replay.problems?.join('; ')); assert.equal(replay.eligibleContinuationOnly, true); assert.equal(replay.record.accounting.originalEpochs, 2); assert.equal(replay.proof.admission.workerEpoch, 2);
  assert.equal(replay.record.accounting.intakenRequests, prefix.requests.size); assert.equal(replay.record.proof.engineering.completions.length, 1);
  t.mock.timers.setTime(Date.parse(replay.record.budget.deadlineAt) + 1);
  replay = await n.replayNoAuthorTransportContinuation(await h.loadRun(f.runDir), targetLabel);
  assert.equal(replay.qualified, true, replay.problems?.join('; ')); assert.equal(replay.eligibleContinuationOnly, true); assert.equal(replay.continuationDeadlineExpired, true); assert.equal(replay.authorMutationAuthorized, false);
  assert.equal(replay.passedUnattended, false); assert.deepEqual(await fs.readFile(path.join(f.state, n.RECORD_NAME)), record); assert.deepEqual(await fs.readFile(path.join(f.state, 'dispatch.claim.json')), claim);
});

test('worker native closure rejects authors, uncertain operations, wrong qualifications and false success', async t => {
  const result = (f: Claimed) => f.resultFile;
  await rejectCases(t, [
    { name: 'author entry is not no-author', file: result, change: v => { v.authorEntries = 1; } },
    { name: 'model call is not no-author', file: result, change: v => { v.modelCalls = 1; } },
    { name: 'one confirmed mutation cannot stand for begin plus claim', file: result, change: v => { v.lastWorkerTransport.originalMutationCalls = 1; } },
    { name: 'reserve mutation cannot be erased by author zero', file: result, change: v => { v.lastWorkerTransport.originalMutationCalls = 3; } },
    { name: 'unconfirmed owned PID refuses', file: result, change: v => { v.lastWorkerTransport.unconfirmedPid = 8001; } },
    { name: 'native child must really close', file: result, change: v => { v.lastWorkerTransport.closed = false; } },
    { name: 'false cleanup refuses', file: result, change: v => { v.lastWorkerTransport.cleanupConfirmed = false; } },
    { name: 'unqualified earlier bootstrap branch refuses', file: result, change: v => { v.lastWorkerTransport.resultIdentityBound = false; } },
    { name: 'successful audit cannot become failure proof', file: result, change: v => { v.originalFinalAuditPassed = true; } },
    { name: 'uncleared idle guard refuses', file: result, change: v => { v.idleSleepGuard.clearConfirmed = false; } },
    { name: 'partially omitted root identity refuses', file: result, change: v => { v.taskId = taskId; } },
    { name: 'wrong root task identity refuses', file: result, change: v => { v.taskId = taskId + '-wrong'; v.nativeRunId = nativeRunId; } },
  ]);
});

test('full ledger binds original confirmed begin/claim and prepare-only reserve', async t => {
  const ledger = (name: string) => (f: Claimed) => path.join(f.workerRoot, name);
  await rejectCases(t, [
    { name: 'begin must expose the preceding epoch', file: ledger('000001-before.json'), change: v => { v.snapshot.epoch = 2; } },
    { name: 'claim cannot carry preceding epoch', file: ledger('000002-before.json'), change: v => { v.snapshot.epoch = 1; } },
    { name: 'last before must reserve exactly original label', file: ledger('000003-before.json'), change: v => { v.decision.req = 'req-9999'; } },
    { name: 'reserve cannot become launch', file: ledger('000003-before.json'), change: v => { v.decision.action = 'native_author'; } },
    { name: 'ephemeral permit cannot be reused', file: ledger('000003-before.json'), change: v => { v.snapshot.permit = { allowed: true }; } },
    { name: 'reservation flag is forbidden', file: ledger('000003-before.json'), change: v => { v.snapshot.reservationBound = true; } },
    { name: 'begin after must confirm same charged epoch', file: ledger('000001-after.json'), change: v => { v.originalResult.epoch = 3; } },
    { name: 'begin takeover cannot be hidden', file: ledger('000001-after.json'), change: v => { v.originalResult.takeover = true; } },
    { name: 'claim after cannot report failure', file: ledger('000002-after.json'), change: v => { v.originalResult.claimed = false; } },
    { name: 'claim spawn token must equal retained claim', file: ledger('000002-after.json'), change: v => { v.originalResult.spawn.claimToken = '22222222-2222-4222-8222-222222222222'; } },
    { name: 'alreadyClaimed is not fresh confirmed admission', file: ledger('000002-after.json'), change: v => { v.originalResult.alreadyClaimed = true; } },
  ]);
});

test('neutral cleanup and relay receipts fail closed on ownership or pending ambiguity', async t => {
  await rejectCases(t, [
    { name: 'uncertain current cleanup refuses', file: f => f.cleanupFile, change: v => { v.unverifiedPids = [8001]; } },
    { name: 'remaining descendant refuses', file: f => f.cleanupFile, change: v => { v.remainingOwned = [8004]; } },
    { name: 'invented OS birthday is not native fork closure', file: f => f.cleanupFile, change: v => { v.worker.historicalWorkerOsBirthAvailable = true; } },
    { name: 'raw current relevant null birth refuses', file: f => f.nativeCim, change: v => { v.rows.push({ ProcessId: 8001, ParentProcessId: 999, CreationDate: null }); } },
    { name: 'actual old numeric identity cannot remain current', file: f => f.nativeCim, change: (v, f) => { v.rows.push({ ProcessId: 8001, ParentProcessId: 999, CreationDate: f.meta.endedAt }); } },
    { name: 'recursive old descendant edge cannot be ignored', file: f => f.nativeCim, change: (v, f) => { v.rows.push({ ProcessId: 8888, ParentProcessId: 8002, CreationDate: f.meta.endedAt }); } },
    { name: 'future reused PID refuses', file: f => f.nativeCim, change: v => { v.rows.push({ ProcessId: 8001, ParentProcessId: 999, CreationDate: at(1000) }); } },
    { name: 'duplicate full census PID refuses', file: f => f.nativeCim, change: v => { v.rows.push({ ...v.rows[0] }); } },
    { name: 'prior actual census may not contain an old PID', file: f => f.priorCim, change: v => { v.rows.push({ ProcessId: 7004, ParentProcessId: 999 }); } },
    { name: 'pending original call refuses', file: f => f.relayFile, change: v => { v.body.pending = ['3']; } },
    { name: 'orphaned original call refuses', file: f => f.relayFile, change: v => { v.body.orphaned = ['3']; } },
    { name: 'retained relay response refuses', file: f => f.relayFile, change: v => { v.body.retention.enabled = true; } },
  ]);
});

test('original transport expiry snapshots cannot be Stop, cancellation, changed state or added time', async t => {
  await rejectCases(t, [
    { name: 'Stop metadata is not transport expiry', file: f => f.options.evidenceRefs.preRetry.metaRef.file, change: v => { v.status = 'sent_after_stop'; v.history[2].status = 'sent_after_stop'; } },
    { name: 'short timeout cannot claim 90-minute expiry', file: f => f.options.evidenceRefs.preRetry.metaRef.file, change: v => { v.history[1].at = new Date(Date.parse(v.endedAt) - 1000).toISOString(); } },
    { name: 'old resolution cannot be reused', file: f => f.options.evidenceRefs.preRetry.metaRef.file, change: v => { v.resolution = { exit: 'retry_after_check', at: at() }; } },
    { name: 'answer receipt refuses', file: f => f.options.evidenceRefs.preRetry.metaRef.file, change: v => { v.receipt = { accepted: true }; } },
    { name: 'technical pause cause must remain unknown', file: f => f.options.evidenceRefs.preRetry.stateRef.file, change: v => { v.machine.cause = 'user_stop'; } },
    { name: 'another task stage refuses', file: f => f.options.evidenceRefs.preRetry.stateRef.file, change: v => { v.position.stageId = 'program_execution'; } },
    { name: 'control none is exact, not null', file: f => f.options.evidenceRefs.preRetry.controlRef.file, change: v => { v.request = null; } },
    { name: 'control Stop is never inferred', file: f => f.options.evidenceRefs.preRetry.controlRef.file, change: v => { v.request = 'stop'; } },
    { name: 'new additional time cannot be granted', file: f => f.authorizationFile, change: (_v, f) => { f.authorization.noAdditionalTimeGranted = false; } },
    { name: 'reset request or epoch quotas refuses', file: f => f.authorizationFile, change: (_v, f) => { f.authorization.resetRequestEpochLimits = true; } },
  ]);
});

test('unknown artifacts, author launch, reservation, partial and claim drift can never be registered', async t => {
  const f = await claimedFixture(t);
  for (const name of ['.hidden', 'codex.launch.claim.json', 'reservation.json', 'answer.md', 'stdout.log', 'partial.json']) await t.test(name, async () => {
    const file = path.join(f.state, name); await fs.writeFile(file, 'Opaque forbidden fixture.');
    try { await assert.rejects(prepareClaimed(f), (e: Json) => e.code === 'NO_AUTHOR_TRANSPORT_CONTINUATION_INVALID'); }
    finally { await fs.unlink(file); }
  });
  for (const name of ['answer.md', 'response.json', 'partial.json', 'ops.json']) await t.test('engine ' + name, async () => {
    const file = path.join(f.callRoot, name); await fs.writeFile(file, 'Opaque forbidden fixture.');
    try { await assert.rejects(prepareClaimed(f), (e: Json) => e.code === 'NO_AUTHOR_TRANSPORT_CONTINUATION_INVALID'); }
    finally { await fs.unlink(file); }
  });
  const launched = path.join(f.state, 'codex-launch'); await fs.mkdir(launched);
  await assert.rejects(prepareClaimed(f), (e: Json) => e.code === 'NO_AUTHOR_TRANSPORT_CONTINUATION_INVALID'); await fs.rmdir(launched);
  const claimFile = path.join(f.state, 'dispatch.claim.json'), old = await fs.readFile(claimFile), changed = JSON.parse(old.toString()); changed.pid = 9009; await write(claimFile, changed);
  await assert.rejects(prepareClaimed(f)); await fs.writeFile(claimFile, old);
  const reserveAfter = path.join(f.workerRoot, '000003-after.json'); await write(reserveAfter, { action: 'reserve', originalResult: { reserved: true } });
  await assert.rejects(prepareClaimed(f)); await fs.unlink(reserveAfter);
  const hiddenHead = path.join(f.runDir, 'heads', '.unknown'); await fs.writeFile(hiddenHead, 'opaque'); await assert.rejects(prepareClaimed(f)); await fs.unlink(hiddenHead);
  const instructionFile = path.join((await read(path.join(f.runDir, 'run.json'))).packetsRoot, targetLabel, 'request.txt'), request = await fs.readFile(instructionFile);
  await fs.appendFile(instructionFile, 'opaque drift'); await assert.rejects(prepareClaimed(f)); await fs.writeFile(instructionFile, request);
  assert.equal((await h.loadRun(f.runDir)).requests.get(targetLabel).claims, 1); assert.equal((await prepareClaimed(f)).eligibleContinuationOnly, false);
});

test('only exact opaque aborted original relay archive may remain; no response or altered hash', async t => {
  const f = await claimedFixture(t), archive = path.join(f.runtime, 'done', 'req-3-aborted.json'); await fs.writeFile(archive, f.relayRequestBytes);
  const good = await prepareClaimed(f); assert.equal(good.record.proof.expiry.abortedRelayRequestRef.sha256, hash(f.relayRequestBytes));
  await fs.appendFile(archive, 'opaque drift'); await assert.rejects(prepareClaimed(f)); await fs.writeFile(archive, f.relayRequestBytes);
  for (const [dir, name] of [['done', 'req-3-other.json'], ['done', 'resp-3.json'], ['outbox', 'resp-3.json'], ['inbox', 'req-3.json']] as const) await t.test(dir + '/' + name, async () => {
    const file = path.join(f.runtime, dir, name); await fs.writeFile(file, f.relayRequestBytes);
    try { await assert.rejects(prepareClaimed(f), (e: Json) => e.code === 'NO_AUTHOR_TRANSPORT_CONTINUATION_INVALID'); }
    finally { await fs.unlink(file); }
  });
});

test('canonical recovery or original evidence cannot be edited after registration', async t => {
  const f = await claimedFixture(t); await h.recordNoAuthorTransportContinuation(f.runDir, f.options); const anchored = await h.loadRun(f.runDir);
  for (const file of [path.join(f.state, n.RECORD_NAME), path.join(f.state, n.META_NOW_NAME), path.join(f.state, 'closed.json'), f.oldAudit, f.completionFile, f.resultFile]) await t.test(path.basename(file), async () => {
    const original = await fs.readFile(file); await fs.appendFile(file, ' ');
    try { const v = await n.replayNoAuthorTransportContinuation(anchored, targetLabel); assert.equal(v.qualified, false); assert.equal(v.eligibleContinuationOnly, false); assert.equal(v.authorMutationAuthorized, false); }
    finally { await fs.writeFile(file, original); }
  });
  const different = { ...f.options, authorizationRef: { ...f.options.authorizationRef, sha256: 'f'.repeat(64) } };
  await assert.rejects(h.recordNoAuthorTransportContinuation(f.runDir, different));
  assert.equal((await n.replayNoAuthorTransportContinuation(await h.loadRun(f.runDir), targetLabel)).qualified, true);
});

test('caller-supplied candidate cannot turn precheck into registration or change accounting', async t => {
  const f = await claimedFixture(t), v = await prepareClaimed(f); assert.throws(() => n.noAuthorTransportRegistrationOf(v));
  for (const change of [(r: Json) => { r.accounting.retainedClaims = 0; }, (r: Json) => { r.proof.admission.originalMutationCalls = 0; }, (r: Json) => { r.historyPrefix.count--; }, (r: Json) => { r.authorMutationAuthorized = true; }]) {
    const candidate = structuredClone(v.record); change(candidate); await assert.rejects(n.validateNoAuthorTransportContinuationCandidate(await h.loadRun(f.runDir), candidate));
  }
  await fs.writeFile(path.join(f.state, n.RECORD_NAME), bytes(v.record));
  const same = await prepareClaimed(f); assert.deepEqual(same.record, v.record);
  const options = { label: targetLabel, ...f.options, authorizationRef: { ...f.options.authorizationRef, sha256: 'f'.repeat(64) } };
  await assert.rejects(n.prepareNoAuthorTransportContinuation(await h.loadRun(f.runDir), options));
});

test('resolution and successor require exact post-registration accepted original control evidence', async t => {
  const f = await claimedFixture(t); await h.recordNoAuthorTransportContinuation(f.runDir, f.options);
  const metaFile = path.join(f.callRoot, 'meta.json'), original = await fs.readFile(metaFile);
  await write(metaFile, { ...f.meta, resolution: { exit: 'retry_after_check', at: at() } });
  let v = await n.replayNoAuthorTransportContinuation(await h.loadRun(f.runDir), targetLabel); assert.equal(v.qualified, false); assert.equal(v.eligibleContinuationOnly, false);
  await fs.writeFile(metaFile, original); await exitClaimed(f);
  const next = path.join(f.taskRoot, 'calls', finalCall, 'meta.json'), nextOriginal = await fs.readFile(next);
  for (const change of [(m: Json) => { m.stageId = 'program_execution'; }, (m: Json) => { m.model.id = 'wrong-model'; }, (m: Json) => { m.channel = 'manual'; }, (m: Json) => { m.releaseFingerprint = 'f'.repeat(64); }, (m: Json) => { m.preparedAt = f.meta.preparedAt; }]) {
    const value = JSON.parse(nextOriginal.toString()); change(value); await write(next, value);
    v = await n.replayNoAuthorTransportContinuation(await h.loadRun(f.runDir), targetLabel); assert.equal(v.qualified, false); assert.equal(v.eligibleContinuationOnly, false); await fs.writeFile(next, nextOriginal);
  }
  const ambiguous = path.join(f.taskRoot, 'calls', 'call-00000000-0000-4000-8000-000000000004'); await fs.mkdir(ambiguous);
  await write(path.join(ambiguous, 'meta.json'), { ...JSON.parse(nextOriginal.toString()), callId: path.basename(ambiguous) });
  v = await n.replayNoAuthorTransportContinuation(await h.loadRun(f.runDir), targetLabel); assert.equal(v.qualified, false);
  await fs.unlink(path.join(ambiguous, 'meta.json')); await fs.rmdir(ambiguous);
  v = await n.replayNoAuthorTransportContinuation(await h.loadRun(f.runDir), targetLabel); assert.equal(v.qualified, true, v.problems?.join('; ')); assert.equal(v.eligibleContinuationOnly, true);
});

