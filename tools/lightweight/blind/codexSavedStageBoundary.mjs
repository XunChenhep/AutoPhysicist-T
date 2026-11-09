// Mechanical saved-boundary continuity only. No HTTP, model or program launch.
import { promises as fs } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensure } from './common.mjs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { isRetainedPythonTerminalStatus } from './pythonExecutionTerminalStatus.mjs';

export const SAVED_BOUNDARY_CLEAR_SCHEMA = 'lightweight-saved-stage-boundary-clear-v2';
export const SAVED_BOUNDARY_AUTHORITY_SCHEMA = 'lightweight-saved-stage-boundary-clear-authority-v1';
export const SAVED_BOUNDARY_BYTE_KEYS = Object.freeze(['beforeControl','heldControl','afterControl','beforeState','heldState','afterState',
  'beforeIdentity','afterIdentity','beforeHistory','afterHistory','beforeRuntime','afterRuntime','beforeInventory','heldInventory','afterInventory',
  'boundaryRequest','boundaryInputs','boundaryMeta','boundaryAnswer','boundaryTimer','boundaryAudit','predecessorReport','priorSupervision','chain','authority','captureRecord','goalAppendProof','currentGoal']);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pin = bytes => ({ bytes: bytes.length, sha256: sha(bytes) });
const parse = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
const obj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => obj(value) && equal(Object.keys(value).sort(), [...keys].sort());
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const taskId = value => /^lw-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value ?? '');
const callId = value => /^call-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value ?? '');
const reference = value => exact(value, ['file','sha256']) && path.isAbsolute(value.file ?? '') && digest(value.sha256);
const head = value => exact(value, ['records','sha256','runSha256']) && Number.isSafeInteger(value.records) && value.records > 0 && digest(value.sha256) && digest(value.runSha256);
const budget = value => Object.fromEntries(Object.entries(value).filter(([key]) => !['auto','request','updatedAt'].includes(key)));
const fixed = value => Object.fromEntries(Object.entries(budget(value)).filter(([key]) => key !== 'stopAfterStageId'));
const stateRest = value => Object.fromEntries(Object.entries(value).filter(([key]) => !['machine','updatedAt'].includes(key)));
const samePath = (left, right) => typeof left === 'string' && typeof right === 'string' && path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
const need = (condition, code) => ensure(condition, `CODEX_SAVED_BOUNDARY_${code}`, 'The saved-stage boundary was refused. Preserve the original evidence; never retry or repair automatically.');


export const SAVED_BOUNDARY_SUPERVISION_SCHEMA = 'lightweight-auto-codex-supervision-v4';
export const SAVED_BOUNDARY_CAPTURE_SCHEMA = 'lightweight-codex-saved-boundary-capture-v1';
export const SAVED_BOUNDARY_RECORD_SCHEMA = 'lightweight-codex-saved-boundary-transition-v1';
export const SAVED_BOUNDARY_CAPTURE_ACTION = 'codex_saved_stage_boundary_capture';
export const SAVED_BOUNDARY_REGISTRATION_ACTION = 'codex_saved_stage_boundary_transition';
export const SAVED_BOUNDARY_BEFORE_KEYS = Object.freeze(['control','state','identity','history','runtime','inventory','predecessorReport','priorSupervision',
  'boundaryRequest','boundaryInputs','boundaryMeta','boundaryAnswer','boundaryTimer','boundaryAudit','goalAppendProof','currentGoal']);
const SAVED_BOUNDARY_PREFIX_MAP = Object.freeze(Object.fromEntries(SAVED_BOUNDARY_BEFORE_KEYS.map(key=>[key,
  ({control:'beforeControl',state:'beforeState',identity:'beforeIdentity',history:'beforeHistory',runtime:'beforeRuntime',inventory:'beforeInventory'})[key] ?? key])));
const relativeKey = (root,file) => path.relative(root,file).split(path.sep).join('/');
const within = (root,file) => {const r=path.relative(root,file);return r && !path.isAbsolute(r) && r!=='..' && !r.startsWith(`..${path.sep}`);};
const raw = value => Buffer.from(JSON.stringify(value,null,2)+'\n');
const ADAPTER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');

export function savedStageBoundaryClearProof({ bytes, stageIds, expectedTaskId, instance, run, relay,
  predecessor, priorSupervision = null, beforeHead, observedHead, goalAppend = null, goalBinding = null, captureHead, captureReference, afterHead } = {}) {
  need(exact(bytes, SAVED_BOUNDARY_BYTE_KEYS) && Object.values(bytes).every(Buffer.isBuffer), 'BYTE_SET');
  need(taskId(expectedTaskId) && [instance,run,relay].every(value => path.isAbsolute(value ?? ''))
    && !samePath(instance,run) && !samePath(run,relay) && reference(predecessor) && head(beforeHead) && head(afterHead)
    && beforeHead.runSha256 === afterHead.runSha256 && head(captureHead) && captureHead.runSha256 === beforeHead.runSha256
    && head(observedHead) && observedHead.runSha256 === beforeHead.runSha256
    && reference(captureReference) && within(path.join(run,'checkpoints'),captureReference.file), 'SCOPE');
  need(Array.isArray(stageIds) && stageIds.length > 1 && new Set(stageIds).size === stageIds.length
    && stageIds.every(id => typeof id === 'string' && /^[a-z0-9_]+$/.test(id)), 'STAGE_ORDER');
  const b = Object.fromEntries(Object.entries(bytes).filter(([key]) => !['boundaryRequest','boundaryAnswer','currentGoal'].includes(key)).map(([key,value]) => [key,parse(value)]));
  if(goalAppend === null) need(goalBinding === null && b.goalAppendProof === null && equal(observedHead,beforeHead),'NO_UNBOUND_HEAD');
  else need(reference(goalAppend) && sha(bytes.goalAppendProof) === goalAppend.sha256 && goalBinding?.kind === 'user-goal-append'
    && goalBinding.taskId === expectedTaskId && samePath(goalBinding.run,run) && samePath(goalBinding.instance,instance)
    && equal(goalBinding.predecessor,predecessor) && equal(goalBinding.beforeHead,beforeHead) && equal(goalBinding.afterHead,observedHead)
    && goalBinding.goalPath === 'run/user-goal.md' && equal(goalBinding.newGoal,pin(bytes.currentGoal)), 'GOAL_BINDING');
  const before = b.beforeControl, held = b.heldControl, after = b.afterControl, state = b.beforeState, next = b.afterState;
  for (const value of [before,held,after]) need(obj(value) && value.schemaVersion === 1 && typeof value.auto === 'boolean' && value.request === 'none'
    && time(value.updatedAt) && Number.isSafeInteger(value.requestLimit) && value.requestLimit >= 0 && Number.isSafeInteger(value.roundCap) && value.roundCap >= 0, 'CONTROL');
  need(before.auto === true && held.auto === false && after.auto === false && typeof before.stopAfterStageId === 'string'
    && equal(budget(held),budget(before)) && after.stopAfterStageId === null && equal(fixed(before),fixed(after)), 'ONLY_BOUNDARY_CHANGED');
  const inherited = state.position?.inherited ?? [], own = state.position?.delivered, prefix = [...inherited,...(own ?? [])], boundary = before.stopAfterStageId;
  need(Array.isArray(inherited) && Array.isArray(own) && own.length > 0 && equal(prefix,stageIds.slice(0,prefix.length))
    && prefix.length < stageIds.length && own.at(-1) === boundary && state.position.stageId === stageIds[prefix.length], 'SAVED_POSITION');
  need(state.schemaVersion === 1 && next.schemaVersion === 1 && state.requestShape === 'full' && next.requestShape === 'full'
    && state.identityUnverifiedAccepted === false && next.identityUnverifiedAccepted === false && time(state.updatedAt) && time(next.updatedAt)
    && equal(state.machine,{kind:'waiting_user',reason:'stop_boundary'}) && equal(next.machine,{kind:'waiting_user',reason:'between_stages'})
    && state.openCall === null && next.openCall === null && equal(stateRest(state),stateRest(next))
    && bytes.heldState.equals(bytes.beforeState), 'SAVED_BOUNDARY_NOT_RUNNING');
  need(bytes.beforeIdentity.equals(bytes.afterIdentity) && b.beforeIdentity.taskId === expectedTaskId
    && digest(b.beforeIdentity.createdReleaseFingerprint) && bytes.beforeHistory.equals(bytes.afterHistory)
    && bytes.beforeRuntime.equals(bytes.afterRuntime) && bytes.beforeInventory.equals(bytes.heldInventory)
    && bytes.beforeInventory.equals(bytes.afterInventory), 'OLD_BYTES_UNCHANGED');
  const runtime = b.beforeRuntime, history = b.beforeHistory, inventory = b.beforeInventory;
  need(obj(runtime) && runtime.source?.identitySha256 === sha(bytes.beforeIdentity) && equal(runtime.source.inheritedPrefix,inherited)
    && (inherited.length ? exact(runtime.source,['kind','inheritedPrefix','identitySha256','linkIntentSha256','inheritanceSha256'])
      && runtime.source.kind === 'linked' && digest(runtime.source.linkIntentSha256) && digest(runtime.source.inheritanceSha256)
      : exact(runtime.source,['kind','inheritedPrefix','identitySha256']) && runtime.source.kind === 'fresh')
    && runtime.modelId === before.modelId && runtime.deployedRelease === b.beforeIdentity.createdReleaseFingerprint
    && runtime.callTimeoutMs === 5400000 && ['profileSha256','executableSha256','instructionSha256','toolLimitsSha256'].every(key => digest(runtime[key]))
    && Number.isSafeInteger(runtime.inputLimitTokens) && runtime.inputLimitTokens > 0, 'RUNTIME');
  need(exact(history,['calls','executions','counters']) && Array.isArray(history.calls) && history.calls.length > 0
    && new Set(history.calls.map(row => row.callId)).size === history.calls.length
    && history.calls.every(row => callId(row.callId) && row.status === 'received' && obj(row.files)
      && ['request','inputs','meta','answer','timer'].every(key => digest(row.files[key])))
    && Array.isArray(history.executions) && history.executions.every(row => typeof row.execId === 'string'
      && isRetainedPythonTerminalStatus(row.status) && digest(row.recordSha256))
    && obj(history.counters) && Object.values(history.counters).every(value => Number.isSafeInteger(value) && value >= 0)
    && history.counters.engineSent === history.calls.length && history.counters.received === history.calls.length, 'TERMINAL_HISTORY');
  need(exact(inventory,['schemaVersion','physicalRoots','callIds','harnessCallIds','relayCallIds','reservedCallIds','activeCallIds','activeExecutionIds','unprepared'])
    && inventory.schemaVersion === 'lightweight-saved-boundary-inventory-v1' && exact(inventory.physicalRoots,['task','harness','relay'])
    && ['task','harness','relay'].every(scope => exact(inventory.physicalRoots[scope],['path','canonicalPath','plain'])
      && inventory.physicalRoots[scope].plain === true && samePath(inventory.physicalRoots[scope].path,inventory.physicalRoots[scope].canonicalPath))
    && samePath(inventory.physicalRoots.task.path,path.join(instance,'app-data/lightweight/tasks',expectedTaskId))
    && samePath(inventory.physicalRoots.harness.path,run) && samePath(inventory.physicalRoots.relay.path,relay), 'PHYSICAL_ROOTS');
  const calls = history.calls.map(row => row.callId).sort();
  for (const key of ['callIds','harnessCallIds','relayCallIds']) need(Array.isArray(inventory[key]) && equal([...inventory[key]].sort(),calls), 'NO_ORPHAN_CALLS');
  need(Array.isArray(inventory.reservedCallIds) && new Set(inventory.reservedCallIds).size === inventory.reservedCallIds.length
    && inventory.reservedCallIds.every(id => calls.includes(id)) && equal(inventory.activeCallIds,[]) && equal(inventory.activeExecutionIds,[])
    && equal(inventory.unprepared,[]), 'NO_PENDING_WORK');
  const meta = b.boundaryMeta, timer = b.boundaryTimer, inputs = b.boundaryInputs, audit = b.boundaryAudit;
  need(meta.schemaVersion === 1 && callId(meta.callId) && meta.stageId === boundary && meta.status === 'received' && meta.channel === 'api'
    && meta.model?.id === before.modelId && meta.releaseFingerprint === runtime.deployedRelease && meta.sentWith?.releaseFingerprint === runtime.deployedRelease
    && meta.receipt?.finishReason === 'stop' && meta.receipt.stoppedWhileInFlight !== true && !meta.notSent && !meta.resolution && !meta.plan?.resendOf
    && inputs.schemaVersion === 1 && inputs.callId === meta.callId && inputs.stageId === boundary && bytes.boundaryRequest.length > 0 && bytes.boundaryAnswer.length > 0, 'BOUNDARY_RECEIPT');
  const row = history.calls.find(item => item.callId === meta.callId);
  need(row && Object.entries({request:'boundaryRequest',inputs:'boundaryInputs',meta:'boundaryMeta',answer:'boundaryAnswer',timer:'boundaryTimer'})
    .every(([key,name]) => row.files[key] === sha(bytes[name])), 'BOUNDARY_HASHES');
  need(timer.schemaVersion === 1 && timer.callId === meta.callId && timer.timeoutMs === runtime.callTimeoutMs && timer.ended === 'answered'
    && equal(timer.extensions,[]) && [timer.startedAt,timer.deadlineAt,timer.endedAt,meta.sentWith.at].every(time)
    && Date.parse(meta.sentWith.at) <= Date.parse(timer.startedAt) && Date.parse(timer.deadlineAt) === Date.parse(timer.startedAt)+timer.timeoutMs
    && Date.parse(timer.endedAt) >= Date.parse(timer.startedAt) && Date.parse(timer.endedAt) <= Date.parse(timer.deadlineAt), 'BOUNDARY_TIMER');
  need(audit.verdict?.clean === true && audit.verdict.contaminated === false && audit.verdict.exactlyOneAuthor === true && audit.verdict.delivered === true
    && equal(audit.findingCodes,[]) && audit.coverage?.wholeInitialInputObserved === true && audit.coverage.evidenceOfWholeReading === null
    && audit.delivered?.engineStatus === 'received' && audit.delivered.engineByteIdentical === true
    && audit.delivered.answerSha256 === sha(bytes.boundaryAnswer) && audit.delivered.engineAnswerSha256 === sha(bytes.boundaryAnswer), 'BOUNDARY_AUDIT');
  const previous = b.predecessorReport;
  need(sha(bytes.predecessorReport) === predecessor.sha256 && previous.schemaVersion === 'lightweight-auto-codex-v1'
    && previous.kind === 'stopped' && previous.errorCode === 'AUTO_CODEX_WAITING_USER_BOUNDARY' && previous.task === expectedTaskId
    && Number.isSafeInteger(previous.epoch) && previous.epoch > 0 && previous.passedUnattended === false
    && Array.isArray(previous.requests) && previous.requests.length > 0 && previous.requests.length <= 5
    && previous.requests.every(item => item.clean === true && item.published === true && item.engineUptake === true)
    && previous.requests.some(item => item.callId === meta.callId && item.stageId === boundary && item.answerSha256 === sha(bytes.boundaryAnswer))
    && equal(previous.finalBoundary?.head,beforeHead) && equal(previous.finalBoundary.deliveredPrefix,prefix)
    && previous.finalBoundary.machineKind === 'waiting_user' && previous.finalBoundary.machineReason === 'stop_boundary'
    && previous.finalBoundary.openCallId === null && previous.finalBoundary.auto === true && previous.finalBoundary.controlRequest === 'none'
    && equal(previous.finalBoundary.budget,budget(before)), 'ORIGINAL_STOPPED_REPORT');
  if (priorSupervision === null) need(b.priorSupervision === null && previous.supervision === undefined && previous.operationalContinuation !== true, 'PRIOR_SUPERVISION');
  else need(reference(priorSupervision) && sha(bytes.priorSupervision) === priorSupervision.sha256 && equal(previous.supervision,priorSupervision)
    && previous.operationalContinuation === true && b.priorSupervision.task === expectedTaskId && samePath(b.priorSupervision.run,run)
    && equal(b.priorSupervision.budget,budget(before)) && equal(b.priorSupervision.source,runtime.source), 'PRIOR_SUPERVISION');
  const authority = b.authority;
  need(exact(authority,['schemaVersion','taskId','reason','stopAfterStageIdBefore','stopAfterStageIdAfter','requestLimit','roundCap','maxTransitions',
    'authorMutationAuthorized','deadlineMutationAuthorized','counterResetAuthorized']) && authority.schemaVersion === SAVED_BOUNDARY_AUTHORITY_SCHEMA
    && authority.taskId === expectedTaskId && authority.reason === 'saved-stage-boundary-clear' && authority.stopAfterStageIdBefore === boundary
    && authority.stopAfterStageIdAfter === null && authority.requestLimit === before.requestLimit && authority.roundCap === before.roundCap
    && authority.maxTransitions === 1 && authority.authorMutationAuthorized === false && authority.deadlineMutationAuthorized === false
    && authority.counterResetAuthorized === false, 'AUTHORITY');
  need(Array.isArray(b.chain) && b.chain.length === 3, 'CONTROL_CARDINALITY');
  const capture = b.captureRecord, captureRow = b.chain[0], captureKey = relativeKey(run,captureReference.file);
  need(sha(bytes.captureRecord) === captureReference.sha256 && capture?.schemaVersion === SAVED_BOUNDARY_CAPTURE_SCHEMA
    && equal(capture.scope.originalReportHead,beforeHead) && equal(capture.scope.observedHead,observedHead) && equal(capture.scope.goalAppend,goalAppend)
    && samePath(capture.scope.run,run) && samePath(capture.scope.instance,instance)
    && samePath(capture.scope.relay,relay) && capture.scope.task === expectedTaskId && equal(capture.scope.predecessor,predecessor)
    && equal(capture.scope.priorSupervision,priorSupervision) && equal(capture.scope.stageIds,stageIds)
    && exact(capture.files,SAVED_BOUNDARY_BEFORE_KEYS), 'CAPTURE_BINDING');
  for(const [key,original] of Object.entries(SAVED_BOUNDARY_PREFIX_MAP)){
    const ref = capture.files[key];
    need(exact(ref,['file','bytes','sha256']) && ref.bytes === bytes[original].length && ref.sha256 === sha(bytes[original])
      && typeof ref.file === 'string' && ref.file.startsWith('checkpoints/') && !ref.file.split(/[\\\\/]/).includes('..'), 'CAPTURE_PREFIX');
  }
  need(captureRow.kind === 'recovery' && captureRow.action === SAVED_BOUNDARY_CAPTURE_ACTION
    && captureRow.seq === observedHead.records+1 && captureRow.previousSha256 === observedHead.sha256
    && digest(captureRow.sha256) && captureRow.evidence?.[captureKey] === captureReference.sha256
    && equal(captureHead,{records:captureRow.seq,sha256:captureRow.sha256,runSha256:beforeHead.runSha256}), 'CAPTURE_ANCHOR');
  const controls = b.chain.slice(1);
  let last = captureHead.sha256;
  for (const [index, chainRow] of controls.entries()) {
    const c = chainRow.control, off = index === 0, intent = c?.intent;
    need(chainRow.seq === captureHead.records+index+1 && chainRow.previousSha256 === last && digest(chainRow.sha256)
      && chainRow.kind === 'operator_input' && chainRow.inputKind === (off ? 'auto_off' : 'boundary')
      && c?.action === (off ? 'auto-off' : 'boundary') && c.task === expectedTaskId && c.accepted === true && c.status >= 200 && c.status < 300
      && c.method === (off ? 'POST' : 'PUT') && c.path === `/api/v4/lightweight/tasks/${expectedTaskId}/${off ? 'auto' : 'boundary'}`
      && equal(c.body,off ? {enabled:false} : {stopAfterStageId:null}) && c.releaseHeader === runtime.deployedRelease
      && equal(c.operatorEvents,[]) && !c.operatorEventMissing && !c.error && time(c.requestedAt) && time(c.respondedAt)
      && Date.parse(c.requestedAt) <= Date.parse(c.respondedAt) && /^control-intents\/intent-[A-Za-z0-9_.-]+\.json$/.test(intent ?? '')
      && digest(chainRow.evidence?.[intent]), 'PUBLIC_CONTROL');
    last = chainRow.sha256;
  }
  need(afterHead.records === captureHead.records+2 && afterHead.sha256 === last
    && Date.parse(controls[0].control.respondedAt) <= Date.parse(controls[1].control.requestedAt)
    && Date.parse(before.updatedAt) <= Date.parse(controls[0].control.requestedAt)
    && Date.parse(state.updatedAt) <= Date.parse(controls[0].control.requestedAt)
    && Date.parse(held.updatedAt) >= Date.parse(controls[0].control.requestedAt) && Date.parse(held.updatedAt) <= Date.parse(controls[0].control.respondedAt)
    && Date.parse(after.updatedAt) >= Date.parse(controls[1].control.requestedAt) && Date.parse(after.updatedAt) <= Date.parse(controls[1].control.respondedAt)
    && Date.parse(next.updatedAt) >= Date.parse(controls[1].control.requestedAt) && Date.parse(next.updatedAt) <= Date.parse(controls[1].control.respondedAt), 'CONTROL_HEAD');
  return {schemaVersion:SAVED_BOUNDARY_CLEAR_SCHEMA,kind:'saved-stage-boundary-clear',reason:'saved-stage-boundary-clear',
    taskId:expectedTaskId,instance,run,relay,predecessor,priorSupervision,beforeHead,observedHead,goalAppend,captureHead,captureReference,afterHead,source:runtime.source,
    boundaryStageId:boundary,nextStageId:state.position.stageId,deliveredPrefix:prefix,beforeBudget:budget(before),afterBudget:budget(after),
    boundaryCall:{callId:meta.callId,stageId:boundary,status:'received',answerSha256:sha(bytes.boundaryAnswer),answerBytes:bytes.boundaryAnswer.length},
    publicControls:controls.map(row=>({seq:row.seq,sha256:row.sha256,action:row.control.action,intent:row.control.intent,intentSha256:row.evidence[row.control.intent]})),
    rawPins:Object.fromEntries(Object.entries(bytes).map(([key,value])=>[key,pin(value)])),newAppCalls:0,
    eligibleProofCandidate:true,registrationEstablished:false,launchAuthorized:false,qualified:false,passedUnattended:false,
    strictHistoricalVerdictsChanged:false,countersReset:false,deadlinesExtended:false,authorMutation:false,firstNewAuthorAdmissionRequired:true};
}

async function plain(root) {
  const info = await fs.lstat(root);
  need(info.isDirectory() && !info.isSymbolicLink() && samePath(await fs.realpath(root),root),'PLAIN_ROOT');
}
async function read(root,file) {
  need(within(root,file),'FILE_SCOPE'); await plain(root);
  for(let parent=path.dirname(file); !samePath(parent,root); parent=path.dirname(parent)) await plain(parent);
  const info=await fs.lstat(file); need(info.isFile() && !info.isSymbolicLink() && samePath(await fs.realpath(file),file),'PLAIN_FILE');
  need(info.size<=16*1024*1024,'FILE_LIMIT'); return fs.readFile(file);
}
async function referenced(root,ref) {
  need(ref && path.isAbsolute(ref.file ?? '') && digest(ref.sha256),'REFERENCE');
  const bytes=await read(root,ref.file);need(sha(bytes)===ref.sha256,'REFERENCE_CHANGED');return bytes;
}
const optional = async(root,file) => {try{return await read(root,file);}catch(e){if(e.code==='ENOENT')return null;throw e;}};
async function modules(adapterRoot) {
  need(path.isAbsolute(adapterRoot ?? '') && samePath(adapterRoot,ADAPTER_ROOT),'ADAPTER'); await plain(adapterRoot);
  const [harness,author,release,instruction] = await Promise.all([
    'tools/lightweight/blind/run.mjs','tools/lightweight/blind/codexAuthor.mjs','tools/release-contract.mjs','tools/lightweight/blind/codexDirectInput.mjs',
  ].map(name=>import(pathToFileURL(path.join(adapterRoot,...name.split('/'))).href)));
  return {harness,author,release,instruction};
}
async function observe({adapterRoot=ADAPTER_ROOT,runDir,task,predecessor,priorSupervision=null,operatorEvidenceRoot=null,goalAppend=null}) {
  need([adapterRoot,runDir].every(v=>path.isAbsolute(v ?? '')) && taskId(task),'SCOPE');
  const api=await modules(adapterRoot),run=await api.harness.loadRun(runDir);
  const instance=path.resolve(run.config.tasksRoot,'../../..'),relay=run.config.relayRuntime,taskRoot=path.join(run.config.tasksRoot,task);
  for(const root of [instance,runDir,relay,taskRoot]) await plain(root);
  const prepare=parse(await read(instance,path.join(instance,'.lightweight-instance/blind-prepare-record.json')));
  need(samePath(prepare.target,instance) && samePath(prepare.blindRun,runDir) && equal(prepare.run.config,run.config),'PREPARATION');
  const release=await api.release.createReleaseContract(instance);
  need(release.fingerprint===prepare.fingerprint.current && release.fingerprint===prepare.fingerprint.built,'RELEASE');
  need(Object.values(await api.author.codexDeploymentChecks(run,{requireBound:true})).every(row=>row.passed===true),'DEPLOYMENT');
  const profile=await api.author.loadRunCodexProfile(run);
  need(profile.profileTransition===null && profile.reference.sha256===run.config.codexProfile.sha256,'PROFILE');
  const control=await read(taskRoot,path.join(taskRoot,'control.json')),state=await read(taskRoot,path.join(taskRoot,'run/state.json')),
    identity=await read(taskRoot,path.join(taskRoot,'task.json')),s=parse(state),id=parse(identity),ctl=parse(control);
  need(id.taskId===task && id.createdReleaseFingerprint===release.fingerprint,'IDENTITY');
  const definition=parse(await read(instance,path.join(instance,'shared/lightweight-flow/definition.json'))),stageIds=definition.stages;
  const source={kind:s.position.inherited?.length?'linked':'fresh',inheritedPrefix:s.position.inherited ?? [],identitySha256:sha(identity)};
  if(source.kind==='linked'){
    source.linkIntentSha256=sha(await read(taskRoot,path.join(taskRoot,'run/link-intent.json')));
    source.inheritanceSha256=sha(await read(taskRoot,path.join(taskRoot,'inherited/inheritance.json')));
  }
  const tools=await import(pathToFileURL(path.join(instance,'server/dist/lightweight/toolRequests.js')).href),instruction=await api.instruction.loadCodexDirectInstruction();
  need(instruction.sha256===run.config.instruction.sha256 && ctl.modelId===run.config.relayModel,'MODEL_INSTRUCTION');
  const runtime={source,deployedRelease:release.fingerprint,modelId:ctl.modelId,profileSha256:profile.reference.sha256,
    executableSha256:profile.executableSha256,instructionSha256:instruction.sha256,toolLimitsSha256:sha(raw(tools.DEFAULT_TOOL_LIMITS)),
    callTimeoutMs:prepare.engineDeadline.callTimeoutMs,inputLimitTokens:profile.planningInputTokens,planningReserveTokens:profile.planningReserve};
  const calls=[],executions=[],callBytes=new Map();
  for(const name of (await fs.readdir(path.join(taskRoot,'calls'))).sort()){
    need(callId(name),'CALL_NAMESPACE');const values={};
    for(const [key,file]of [['request','request.md'],['inputs','inputs.json'],['meta','meta.json'],['answer','answer.txt']])
      values[key]=await read(taskRoot,path.join(taskRoot,'calls',name,file));
    values.timer=await read(taskRoot,path.join(taskRoot,'service/timers',`${name}.json`));
    const meta=parse(values.meta);need(meta.callId===name && meta.status==='received','CALL_NOT_TERMINAL');
    calls.push({callId:name,status:meta.status,files:Object.fromEntries(Object.entries(values).map(([key,b])=>[key,sha(b)]))});callBytes.set(name,values);
  }
  const execRoot=path.join(taskRoot,'run/executions');
  for(const name of (await fs.readdir(execRoot).catch(e=>{if(e.code==='ENOENT')return[];throw e;})).sort()){
    need(/^[A-Za-z0-9_.-]+$/.test(name),'EXEC_NAMESPACE');const bytes=await read(taskRoot,path.join(execRoot,name,'record.json')),value=parse(bytes);
    need(value.execId===name && isRetainedPythonTerminalStatus(value.status),'EXEC_NOT_TERMINAL');
    executions.push({execId:name,status:value.status,recordSha256:sha(bytes)});
  }
  const harnessCallIds=[],reservedCallIds=[];let retries=0;
  for(const item of run.requests.values()){
    need(item.state==='audited' && item.claims===1 && Array.isArray(item.abandoned) && item.abandoned.length===0,'HARNESS_NOT_TERMINAL');
    const identity=parse(await read(runDir,path.join(runDir,'state',item.label,'identity.json'))),id=identity.engine?.callId;
    need(identity.engine?.taskId===task && callId(id),'HARNESS_IDENTITY');harnessCallIds.push(id);
    if(await optional(runDir,path.join(runDir,'state',item.label,'codex.launch.claim.json')))reservedCallIds.push(id);
    if(await optional(runDir,path.join(runDir,'state',item.label,'codex.provider-busy.retry.json')))retries++;
  }
  const relayCallIds=[];
  for(const dir of ['inbox','done'])for(const name of (await fs.readdir(path.join(relay,dir))).filter(n=>/^req-.*\.json$/.test(n))){
    const value=parse(await read(relay,path.join(relay,dir,name))),text=value.request?.messages?.[0]?.content;need(typeof text==='string','RELAY_REQUEST');
    const matches=calls.filter(row=>row.files.request===sha(Buffer.from(text)));need(matches.length===1,'RELAY_UNBOUND');relayCallIds.push(matches[0].callId);
  }
  const history={calls,executions,counters:{engineSent:calls.length,received:calls.length,executions:executions.length,nativeAuthorReservations:reservedCallIds.length+retries}};
  const roots=Object.fromEntries([['task',taskRoot],['harness',runDir],['relay',relay]].map(([key,p])=>[key,{path:p,canonicalPath:p,plain:true}]));
  const inventory={schemaVersion:'lightweight-saved-boundary-inventory-v1',physicalRoots:roots,callIds:calls.map(row=>row.callId),harnessCallIds:harnessCallIds.sort(),
    relayCallIds:[...new Set(relayCallIds)].sort(),reservedCallIds:reservedCallIds.sort(),activeCallIds:[],activeExecutionIds:[],unprepared:[]};
  need(s.openCall===null && s.machine.kind==='waiting_user','NO_ACTIVE_POINTER');
  // An old permit can be an explicitly pinned private operator artifact outside
  // the blind run. Its separately named root is mandatory; never infer a broad
  // account/home root, normalize the old literal ref, or search for a permit.
  if(priorSupervision && !within(runDir,priorSupervision.file))need(path.isAbsolute(operatorEvidenceRoot ?? ''),'EXTERNAL_PERMIT_ROOT');
  const predecessorReport=await referenced(runDir,predecessor),priorRaw=priorSupervision
    ? await referenced(within(runDir,priorSupervision.file)?runDir:operatorEvidenceRoot,priorSupervision):raw(null);
  const report=parse(predecessorReport),boundaryCall=report.requests?.findLast(row=>row.stageId===parse(control).stopAfterStageId)
    ?? report.requests?.findLast(row=>row.stageId===s.position.delivered.at(-1));
  need(boundaryCall && callBytes.has(boundaryCall.callId),'BOUNDARY_CALL');
  const label=[...run.requests.values()].find(item=>item.label===boundaryCall.req)?.label;need(label,'BOUNDARY_LABEL');
  const audit=await api.harness.auditRequest(run,label),boundary=callBytes.get(boundaryCall.callId);
  // All four are stable fences, not a manufactured atomic snapshot.
  need(control.equals(await read(taskRoot,path.join(taskRoot,'control.json'))) && state.equals(await read(taskRoot,path.join(taskRoot,'run/state.json')))
    && identity.equals(await read(taskRoot,path.join(taskRoot,'task.json'))),'SOURCE_MOVED');
  const runAfter=await api.harness.loadRun(runDir);need(runAfter.lastSha256===run.lastSha256 && runAfter.chain.length===run.chain.length,'HEAD_MOVED');
  const goalAppendProof=goalAppend ? await referenced(runDir,goalAppend):raw(null),currentGoal=await optional(taskRoot,path.join(taskRoot,'run/user-goal.md')) ?? Buffer.alloc(0);
  const goalReplay=goalAppend ? await (await import('./codexGoalAppend.mjs')).replayCodexGoalAppend({run,reference:goalAppend,requireLiveGoal:true}):null;
  if(goalReplay)need(goalReplay.qualified===true && goalReplay.proof.taskId===task && equal(goalReplay.proof.newGoal,pin(currentGoal)),'GOAL_REPLAY');
  return {scope:{adapterRoot,run:runDir,task,instance,relay,taskRoot,predecessor,priorSupervision,operatorEvidenceRoot,stageIds,goalAppend},run,goalReplay,
    head:{records:run.chain.length,sha256:run.lastSha256,runSha256:run.runSha256},
    bytes:{control,state,identity,history:raw(history),runtime:raw(runtime),inventory:raw(inventory),predecessorReport,priorSupervision:priorRaw,
      boundaryRequest:boundary.request,boundaryInputs:boundary.inputs,boundaryMeta:boundary.meta,boundaryAnswer:boundary.answer,boundaryTimer:boundary.timer,boundaryAudit:raw(audit),goalAppendProof,currentGoal},
    observationOnly:true,modelCalled:false,controlsSent:0,qualified:false};
}

async function observeSavedBefore(options) {
  const value=await observe(options),c=parse(value.bytes.control),s=parse(value.bytes.state),report=parse(value.bytes.predecessorReport);
  const prefix=[...(s.position.inherited ?? []),...s.position.delivered],meta=parse(value.bytes.boundaryMeta),timer=parse(value.bytes.boundaryTimer),audit=parse(value.bytes.boundaryAudit);
  need(c.auto===true && c.request==='none' && s.requestShape==='full' && s.identityUnverifiedAccepted===false && s.machine.reason==='stop_boundary'
    && s.openCall===null && s.position.delivered.at(-1)===c.stopAfterStageId && prefix.length<value.scope.stageIds.length
    && equal(prefix,value.scope.stageIds.slice(0,prefix.length)) && s.position.stageId===value.scope.stageIds[prefix.length]
    && report.kind==='stopped' && report.task===value.scope.task && report.passedUnattended===false && report.errorCode==='AUTO_CODEX_WAITING_USER_BOUNDARY'
    && equal(report.finalBoundary.head,value.goalReplay?.proof.beforeHead ?? value.head)
    && (!value.goalReplay || equal(value.goalReplay.proof.afterHead,value.head))
    && report.finalBoundary.machineKind==='waiting_user' && report.finalBoundary.machineReason==='stop_boundary'
    && report.finalBoundary.openCallId===null && report.finalBoundary.auto===true && report.finalBoundary.controlRequest==='none'
    && equal(report.finalBoundary.deliveredPrefix,prefix) && equal(report.finalBoundary.budget,budget(c))
    && Array.isArray(report.requests) && report.requests.length>0 && report.requests.length<=5
    && report.requests.every(row=>row.clean===true && row.published===true && row.engineUptake===true)
    && meta.stageId===c.stopAfterStageId && meta.receipt?.finishReason==='stop' && meta.receipt.stoppedWhileInFlight!==true
    && timer.ended==='answered' && equal(timer.extensions,[]) && audit.verdict?.clean===true && equal(audit.findingCodes,[]),'NATURAL_STOP');return value;
}
async function observeSavedHeld(before) {
  const value=await observe({adapterRoot:before.scope.adapterRoot,runDir:before.scope.run,task:before.scope.task,predecessor:before.scope.predecessor,
    priorSupervision:before.scope.priorSupervision,operatorEvidenceRoot:before.scope.operatorEvidenceRoot,goalAppend:before.scope.goalAppend});
  const ctl=parse(value.bytes.control);
  need(ctl.auto===false && ctl.request==='none' && equal(budget(ctl),budget(parse(before.bytes.control))) && value.bytes.state.equals(before.bytes.state),'AUTO_OFF_HELD');
  for(const key of ['identity','history','runtime','inventory','currentGoal','goalAppendProof'])need(value.bytes[key].equals(before.bytes[key]),'HELD_HISTORY_MOVED');return value;
}

function savedScope(run,scope) {
  need(exact(scope,['adapterRoot','run','task','instance','relay','taskRoot','predecessor','priorSupervision','operatorEvidenceRoot','stageIds','goalAppend',
    'evidenceDirectory','originalReportHead','observedHead']) && samePath(scope.adapterRoot,ADAPTER_ROOT) && samePath(scope.run,run.dir)
    && samePath(scope.instance,path.resolve(run.config.tasksRoot,'../../..')) && samePath(scope.taskRoot,path.join(run.config.tasksRoot,scope.task))
    && samePath(scope.relay,run.config.relayRuntime) && taskId(scope.task) && reference(scope.predecessor)
    && (scope.priorSupervision===null || reference(scope.priorSupervision)) && (scope.goalAppend===null || reference(scope.goalAppend))
    && within(path.join(run.dir,'checkpoints'),scope.evidenceDirectory) && head(scope.originalReportHead) && head(scope.observedHead)
    && scope.originalReportHead.runSha256===run.runSha256 && scope.observedHead.runSha256===run.runSha256,'SCOPE');
}
async function fileMap(run,record,keys) {
  need(exact(record.files,keys),'FILES');const bytes={};
  for(const key of keys){const ref=record.files[key];need(exact(ref,['file','bytes','sha256']) && Number.isSafeInteger(ref.bytes) && ref.bytes>=0
    && ref.bytes<=16*1024*1024 && digest(ref.sha256) && typeof ref.file==='string' && !path.isAbsolute(ref.file) && !ref.file.split(/[\\/]/).includes('..'),'FILE_REF');
    const file=path.join(run.dir,...ref.file.split('/'));need(within(record.scope.evidenceDirectory,file),'FILE_REF');
    bytes[key]=await read(run.dir,file);need(equal(pin(bytes[key]),{bytes:ref.bytes,sha256:ref.sha256}),'FILE_CHANGED');}
  return bytes;
}
async function manifest(run,ref,schema) {
  need(reference(ref) && within(path.join(run.dir,'checkpoints'),ref.file),'MANIFEST_SCOPE');
  const bytes=await referenced(run.dir,ref),record=parse(bytes);need(record.schemaVersion===schema,'MANIFEST_SCHEMA');savedScope(run,record.scope);
  return {record,bytes};
}
async function writeFileMap(scope,bytes,prefix,existing={}) {
  const files={...existing};
  for(const [key,b]of Object.entries(bytes)){
    const file=path.join(scope.evidenceDirectory,`${prefix}-${key}.${['boundaryRequest','boundaryAnswer','currentGoal'].includes(key)?'txt':'json'}`);
    await fs.writeFile(file,b,{flag:'wx'});files[key]={file:relativeKey(scope.run,file),...pin(b)};
  }return files;
}
const evidenceKeys=(run,ref,record)=>[relativeKey(run.dir,ref.file),...Object.values(record.files).map(item=>item.file)];
async function captureObservation(run,record,bytes) {
  const scope=record.scope,api=await modules(ADAPTER_ROOT);
  // Replay immutable first qualification/settings/runtime, even after later
  // public allowance/goal changes. Historical first input remains byte-bound.
  need(Object.values(await api.author.codexDeploymentChecks(run,{requireBound:true})).every(item=>item.passed===true),'DEPLOYMENT');
  need((await referenced(run.dir,scope.predecessor)).equals(bytes.predecessorReport),'ORIGINAL_REPORT');
  if(scope.priorSupervision){const root=within(run.dir,scope.priorSupervision.file)?run.dir:scope.operatorEvidenceRoot;
    need(path.isAbsolute(root ?? '') && (await referenced(root,scope.priorSupervision)).equals(bytes.priorSupervision),'ORIGINAL_PERMIT');}
  const goalReplay=scope.goalAppend ? await (await import('./codexGoalAppend.mjs')).replayCodexGoalAppend({run,reference:scope.goalAppend}):null;
  need(scope.goalAppend===null ? equal(scope.observedHead,scope.originalReportHead) && parse(bytes.goalAppendProof)===null
    : goalReplay?.qualified===true && equal(goalReplay.proof.beforeHead,scope.originalReportHead) && equal(goalReplay.proof.afterHead,scope.observedHead)
      && equal(goalReplay.proof.newGoal,pin(bytes.currentGoal)) && sha(bytes.goalAppendProof)===scope.goalAppend.sha256,'GOAL_CHAIN');
  const report=parse(bytes.predecessorReport),s=parse(bytes.state),c=parse(bytes.control);
  need(report.kind==='stopped' && report.errorCode==='AUTO_CODEX_WAITING_USER_BOUNDARY' && report.passedUnattended===false && report.task===scope.task
    && equal(report.finalBoundary?.head,scope.originalReportHead) && c.auto===true && c.request==='none' && s.openCall===null
    && s.machine?.kind==='waiting_user' && s.machine.reason==='stop_boundary','BEFORE_BOUNDARY');
  return goalReplay;
}
/** Explicit evidence writer only: never changes an app/task/control/call. */
export async function collectCodexSavedBoundaryBefore({run,task,predecessor,priorSupervision=null,operatorEvidenceRoot=null,goalAppend=null,name}) {
  need(/^[a-z0-9][a-z0-9-]{0,63}$/.test(name ?? ''),'NAME');
  const before=await observeSavedBefore({runDir:run.dir,task,predecessor,priorSupervision,operatorEvidenceRoot,goalAppend});
  need(run.lastSha256===before.run.lastSha256 && run.runSha256===before.run.runSha256,'HEAD_CHANGED');
  const parent=path.join(run.dir,'checkpoints');await plain(run.dir);
  try{await fs.mkdir(parent);}catch(e){if(e.code!=='EEXIST')throw e;}await plain(parent);
  const evidenceDirectory=path.join(parent,name);need(within(parent,evidenceDirectory),'DIRECTORY');await fs.mkdir(evidenceDirectory);await plain(evidenceDirectory);
  const originalReportHead=parse(before.bytes.predecessorReport).finalBoundary.head;
  const scope={...before.scope,evidenceDirectory,originalReportHead,observedHead:before.head},files=await writeFileMap(scope,before.bytes,'before');
  const record={schemaVersion:SAVED_BOUNDARY_CAPTURE_SCHEMA,scope,files,passedUnattended:false,modelCalled:false,controlsSent:0};
  const file=path.join(evidenceDirectory,'capture.json'),bytes=raw(record);await fs.writeFile(file,bytes,{flag:'wx'});
  return {reference:{file,sha256:sha(bytes)},record,qualified:false,observationOnly:true};
}
export async function replayCodexSavedBoundaryCapture({run,reference:ref,requireRegistration=false}) {
  const {record}=await manifest(run,ref,SAVED_BOUNDARY_CAPTURE_SCHEMA),bytes=await fileMap(run,record,SAVED_BOUNDARY_BEFORE_KEYS);
  const goalReplay=await captureObservation(run,record,bytes),key=relativeKey(run.dir,ref.file),registered=run.chain.find(row=>row.kind==='recovery'
    && row.action===SAVED_BOUNDARY_CAPTURE_ACTION && row.evidence?.[key]===ref.sha256);
  if(requireRegistration)need(registered,'CAPTURE_NOT_REGISTERED');
  else {
    need(run.chain.length===record.scope.observedHead.records && run.lastSha256===record.scope.observedHead.sha256,'CAPTURE_HEAD_CHANGED');
    const before=await observeSavedBefore({runDir:run.dir,task:record.scope.task,predecessor:record.scope.predecessor,priorSupervision:record.scope.priorSupervision,
      operatorEvidenceRoot:record.scope.operatorEvidenceRoot,goalAppend:record.scope.goalAppend});
    for(const field of SAVED_BOUNDARY_BEFORE_KEYS.filter(key=>key!=='boundaryAudit'))need(before.bytes[field].equals(bytes[field]),'BEFORE_LIVE_CHANGED');
    const freshAudit=parse(before.bytes.boundaryAudit),oldAudit=parse(bytes.boundaryAudit);
    delete freshAudit.auditedAt;delete oldAudit.auditedAt;need(equal(freshAudit,oldAudit),'BEFORE_AUDIT_CHANGED');
  }
  if(registered)need(registered.seq===record.scope.observedHead.records+1 && registered.previousSha256===record.scope.observedHead.sha256,'CAPTURE_ANCHOR');
  return {qualified:true,qualificationScope:'engineering-saved-boundary-evidence-only',capture:{head:record.scope.observedHead,originalReportHead:record.scope.originalReportHead},
    reference:ref,record,bytes,registered,goalReplay,evidenceKeys:[...new Set([...evidenceKeys(run,ref,record),...(goalReplay?.evidenceKeys ?? [])])],passedUnattended:false,modelCalled:false};
}
export async function collectCodexSavedBoundaryHeld({run,captureReference}) {
  const capture=await replayCodexSavedBoundaryCapture({run,reference:captureReference,requireRegistration:true});
  const before={scope:capture.record.scope,bytes:capture.bytes},held=await observeSavedHeld(before);
  need(held.head.records===capture.registered.seq+1,'HELD_HEAD');
  const files=await writeFileMap(before.scope,{heldControl:held.bytes.control,heldState:held.bytes.state,heldInventory:held.bytes.inventory},'held');
  const record={schemaVersion:'lightweight-codex-saved-boundary-held-v1',scope:before.scope,capture:captureReference,head:held.head,files};
  const file=path.join(before.scope.evidenceDirectory,'held.json'),bytes=raw(record);await fs.writeFile(file,bytes,{flag:'wx'});
  return {reference:{file,sha256:sha(bytes)},record,qualified:false,modelCalled:false};
}
export async function collectCodexSavedBoundaryAfter({run,captureReference,heldReference}) {
  const capture=await replayCodexSavedBoundaryCapture({run,reference:captureReference,requireRegistration:true}),scope=capture.record.scope;
  const held=await manifest(run,heldReference,'lightweight-codex-saved-boundary-held-v1');need(equal(held.record.capture,captureReference),'HELD_CAPTURE');
  const heldBytes=await fileMap(run,held.record,['heldControl','heldState','heldInventory']);
  const after=await observe({runDir:run.dir,task:scope.task,predecessor:scope.predecessor,priorSupervision:scope.priorSupervision,
    operatorEvidenceRoot:scope.operatorEvidenceRoot,goalAppend:scope.goalAppend}),c=parse(capture.bytes.control);
  const authority={schemaVersion:SAVED_BOUNDARY_AUTHORITY_SCHEMA,taskId:scope.task,reason:'saved-stage-boundary-clear',stopAfterStageIdBefore:c.stopAfterStageId,
    stopAfterStageIdAfter:null,requestLimit:c.requestLimit,roundCap:c.roundCap,maxTransitions:1,authorMutationAuthorized:false,deadlineMutationAuthorized:false,counterResetAuthorized:false};
  const prefix=Object.fromEntries(Object.entries(SAVED_BOUNDARY_PREFIX_MAP).map(([key,name])=>[name,capture.bytes[key]]));
  const captureRaw=await referenced(run.dir,captureReference),bytes={...prefix,...heldBytes,afterControl:after.bytes.control,afterState:after.bytes.state,
    afterIdentity:after.bytes.identity,afterHistory:after.bytes.history,afterRuntime:after.bytes.runtime,afterInventory:after.bytes.inventory,
    captureRecord:captureRaw,chain:raw(after.run.chain.filter(row=>row.seq>scope.observedHead.records && row.seq<=after.head.records)),authority:raw(authority)};
  need(after.bytes.currentGoal.equals(capture.bytes.currentGoal),'GOAL_CHANGED');
  const captureHead={records:capture.registered.seq,sha256:capture.registered.sha256,runSha256:run.runSha256};
  const options={bytes,stageIds:scope.stageIds,expectedTaskId:scope.task,instance:scope.instance,run:scope.run,relay:scope.relay,predecessor:scope.predecessor,
    priorSupervision:scope.priorSupervision,beforeHead:scope.originalReportHead,observedHead:scope.observedHead,goalAppend:scope.goalAppend,
    goalBinding:capture.goalReplay?.proof ?? null,captureHead,captureReference,afterHead:after.head};
  const proof=savedStageBoundaryClearProof(options),files=await writeFileMap(scope,bytes,'transition');
  const record={schemaVersion:SAVED_BOUNDARY_RECORD_SCHEMA,scope,capture:captureReference,captureHead,held:heldReference,afterHead:after.head,files,proof};
  const file=path.join(scope.evidenceDirectory,'proof.json'),recordRaw=raw(record);await fs.writeFile(file,recordRaw,{flag:'wx'});
  return {reference:{file,sha256:sha(recordRaw)},record,proof,qualified:false,modelCalled:false};
}
export async function replayCodexSavedBoundaryTransition({run,reference:ref,requireRegistration=true}) {
  const {record,bytes:recordRaw}=await manifest(run,ref,SAVED_BOUNDARY_RECORD_SCHEMA),scope=record.scope;
  const capture=await replayCodexSavedBoundaryCapture({run,reference:record.capture,requireRegistration:true}),bytes=await fileMap(run,record,SAVED_BOUNDARY_BYTE_KEYS);
  need(equal(scope,capture.record.scope),'CAPTURE_SCOPE');
  for(const [key,original]of Object.entries(SAVED_BOUNDARY_PREFIX_MAP))need(bytes[original].equals(capture.bytes[key]),'CAPTURE_PREFIX');
  need(bytes.captureRecord.equals(await referenced(run.dir,record.capture)),'CAPTURE_RAW');
  const held=await manifest(run,record.held,'lightweight-codex-saved-boundary-held-v1'),heldBytes=await fileMap(run,held.record,['heldControl','heldState','heldInventory']);
  need(equal(held.record.scope,scope) && equal(held.record.capture,record.capture),'HELD_SCOPE');
  for(const key of Object.keys(heldBytes))need(heldBytes[key].equals(bytes[key]),'HELD_PREFIX');
  const options={bytes,stageIds:scope.stageIds,expectedTaskId:scope.task,instance:scope.instance,run:scope.run,relay:scope.relay,predecessor:scope.predecessor,
    priorSupervision:scope.priorSupervision,beforeHead:scope.originalReportHead,observedHead:scope.observedHead,goalAppend:scope.goalAppend,
    goalBinding:capture.goalReplay?.proof ?? null,captureHead:record.captureHead,captureReference:record.capture,afterHead:record.afterHead};
  const proof=savedStageBoundaryClearProof(options);need(equal(proof,record.proof) && equal(parse(bytes.chain),run.chain.filter(row=>row.seq>scope.observedHead.records && row.seq<=record.afterHead.records)),'PROOF_REDERIVED');
  const key=relativeKey(run.dir,ref.file),registered=run.chain.find(row=>row.kind==='recovery' && row.action===SAVED_BOUNDARY_REGISTRATION_ACTION && row.evidence?.[key]===ref.sha256);
  if(requireRegistration)need(registered,'TRANSITION_NOT_REGISTERED');
  else {
    need(run.chain.length===proof.afterHead.records && run.lastSha256===proof.afterHead.sha256,'AFTER_HEAD_CHANGED');
    const after=await observe({runDir:run.dir,task:scope.task,predecessor:scope.predecessor,priorSupervision:scope.priorSupervision,
      operatorEvidenceRoot:scope.operatorEvidenceRoot,goalAppend:scope.goalAppend});
    for(const key of ['Control','State','Identity','History','Runtime','Inventory'])need(after.bytes[key[0].toLowerCase()+key.slice(1)].equals(bytes[`after${key}`]),'AFTER_LIVE_CHANGED');
    need(after.bytes.currentGoal.equals(bytes.currentGoal),'GOAL_CHANGED');
  }
  if(registered)need(registered.seq===proof.afterHead.records+1 && registered.previousSha256===proof.afterHead.sha256,'TRANSITION_ANCHOR');
  return {qualified:true,qualificationScope:'engineering-saved-boundary-evidence-only',reference:ref,record,recordRaw,proof,options,registered,
    evidenceKeys:[...new Set([...evidenceKeys(run,ref,record),...capture.evidenceKeys,...evidenceKeys(run,record.held,held.record)])],passedUnattended:false,modelCalled:false};
}


const ref=reference;
const sameRef=(a,b)=>reference(a) && reference(b) && samePath(a.file,b.file) && a.sha256===b.sha256;
const pins=v=>exact(v,['fingerprint','driverSha256','nodeSha256']) && Object.values(v).every(digest);
const marker=v=>exact(v,['seq']) && Number.isSafeInteger(v.seq) && v.seq>0;
const retryKeys=p=>p.schemaVersion==='lightweight-auto-codex-supervision-v3' || p.schemaVersion===SAVED_BOUNDARY_SUPERVISION_SCHEMA
  ? p.retries:[...(p.additionalRetries ?? []),p.retry];
function priorShape(p) {
  const version=p?.schemaVersion,common=['schemaVersion','kind','run','task','epoch','predecessor','previousAdapter','currentAdapter','head','source','budget','autoOn'];
  const specific=version==='lightweight-auto-codex-supervision-v3' ? ['checkpointProof','priorSupervision','retries','newAutoOn']
    : version==='lightweight-auto-codex-supervision-v2' ? ['retry','priorSupervision','additionalRetries']:['retry'];
  return ['lightweight-auto-codex-supervision-v1','lightweight-auto-codex-supervision-v2','lightweight-auto-codex-supervision-v3'].includes(version)
    && exact(p,[...common,...specific]) && p.kind===(version==='lightweight-auto-codex-supervision-v3'?'checkpoint-budget-continuation':'provider-busy-retry-continuation')
    && ref(p.predecessor) && pins(p.previousAdapter) && pins(p.currentAdapter) && marker(p.autoOn)
    && exact(p.head,['records','sha256','runSha256']) && Number.isSafeInteger(p.head.records) && p.head.records>0 && digest(p.head.sha256) && digest(p.head.runSha256)
    && (version!=='lightweight-auto-codex-supervision-v3' || ref(p.checkpointProof) && marker(p.newAutoOn));
}
export function validateSavedBoundaryPermit(v) {
  need(exact(v,['schemaVersion','kind','run','task','epoch','predecessor','previousAdapter','currentAdapter','head','source','budget',
    'checkpointProof','priorSupervision','retries','autoOn','priorCheckpointAutoOn','newAutoOn'])
    && v.schemaVersion===SAVED_BOUNDARY_SUPERVISION_SCHEMA && v.kind==='saved-stage-boundary-continuation'
    && path.isAbsolute(v.run ?? '') && /^lw-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v.task ?? '')
    && Number.isSafeInteger(v.epoch) && v.epoch>1 && ref(v.predecessor) && pins(v.previousAdapter) && pins(v.currentAdapter)
    && ref(v.checkpointProof) && within(path.join(v.run,'checkpoints'),v.checkpointProof.file)
    && (v.priorSupervision===null || ref(v.priorSupervision)) && Array.isArray(v.retries) && v.retries.length<=64
    && v.retries.every(r=>exact(r,['req','proof']) && /^req-\d{4,}$/.test(r.req ?? '') && ref(r.proof)
      && samePath(r.proof.file,path.join(v.run,'state',r.req,'codex.provider-busy.retry.json')))
    && new Set(v.retries.map(r=>r.req)).size===v.retries.length && new Set(v.retries.map(r=>r.proof.sha256)).size===v.retries.length
    && (v.priorSupervision!==null || v.retries.length===0) && marker(v.autoOn) && marker(v.newAutoOn)
    && (v.priorCheckpointAutoOn===null || marker(v.priorCheckpointAutoOn)) && v.newAutoOn.seq>v.autoOn.seq
    && (v.priorCheckpointAutoOn===null || v.newAutoOn.seq>v.priorCheckpointAutoOn.seq)
    && exact(v.head,['records','sha256','runSha256']) && Number.isSafeInteger(v.head.records) && v.head.records>0 && digest(v.head.sha256) && digest(v.head.runSha256)
    && obj(v.source) && obj(v.budget) && v.budget.stopAfterStageId===null && !['auto','request','updatedAt'].some(k=>Object.hasOwn(v.budget,k)),'PERMIT');
  return v;
}
function cleanRetry(permission,row,requests,run,task) {
  const item=requests.find(i=>i.label===permission.req),r=row?.busyRetry,p=r?.proof,a=row?.strictAudit;
  return item?.state==='audited' && !item.abandonedAttempts && (!Array.isArray(item.abandoned) || item.abandoned.length===0)
    && r.qualified===true && r.eligibleContinuationOnly===true && r.passedUnattended===false && sameRef(r.reference,permission.proof)
    && samePath(r.recordDir,path.join(run,'state',permission.req,'codex-provider-busy-retry-0001'))
    && p?.schemaVersion==='lightweight-codex-provider-busy-retry-proof-v1' && p.classification==='reserved_launched_provider_capacity_zero_response'
    && p.taskId===task && p.label===permission.req && /^call-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(p.callId ?? '')
    && p.originalLaunchPassed===false && p.originalFailureRetained===true && p.maxRetries===1 && p.retryAttempt===1
    && p.authorMutationAuthorized===false && p.passedUnattended===false && p.deadlineExtended===false
    && p.zeroResponse?.assistantItems===0 && p.zeroResponse.reasoningItems===0 && p.zeroResponse.toolItems===0
    && a?.verdict?.clean===true && a.verdict.contaminated===false && a.verdict.exactlyOneAuthor===true && a.verdict.delivered===true
    && equal(a.findingCodes,[]) && a.coverage?.wholeInitialInputObserved===true && a.coverage.evidenceOfWholeReading===null
    && a.delivered?.engineStatus==='received' && a.delivered.engineByteIdentical===true;
}
export function validateSavedBoundaryPredecessor(config,{permit,permitBytes,proof,proofBytes,transitionOptions,previous,current,originalMarker,
  newMarker,chain,priorPermit=null,priorPermitBytes=null,retryReplays=[]}={}) {
  validateSavedBoundaryPermit(permit);
  need(config.mode==='checkpoint' && samePath(config.run,permit.run) && config.task===permit.task && config.epoch===permit.epoch
    && sameRef(config.predecessor,permit.predecessor) && ref(config.supervision) && Buffer.isBuffer(permitBytes)
    && sha(permitBytes)===config.supervision.sha256 && equal(parse(permitBytes),permit)
    && equal(permit.currentAdapter,{fingerprint:config.adapterFingerprint,driverSha256:config.driverSha256,nodeSha256:config.nodeSha256})
    && Buffer.isBuffer(proofBytes) && sha(proofBytes)===permit.checkpointProof.sha256
    && parse(proofBytes).schemaVersion===SAVED_BOUNDARY_RECORD_SCHEMA && equal(parse(proofBytes).proof,proof)
    && equal(savedStageBoundaryClearProof(transitionOptions),proof) && equal(parse(transitionOptions.bytes.predecessorReport),previous)
    && proof.schemaVersion===SAVED_BOUNDARY_CLEAR_SCHEMA && proof.reason==='saved-stage-boundary-clear' && proof.newAppCalls===0
    && proof.qualified===false && proof.registrationEstablished===false && proof.launchAuthorized===false && proof.passedUnattended===false
    && proof.strictHistoricalVerdictsChanged===false && proof.countersReset===false && proof.deadlinesExtended===false && proof.authorMutation===false
    && proof.firstNewAuthorAdmissionRequired===true && samePath(proof.run,config.run) && samePath(proof.instance,config.instance) && proof.taskId===config.task
    && sameRef(proof.predecessor,permit.predecessor) && equal(proof.priorSupervision,permit.priorSupervision)
    && equal(proof.source,permit.source) && equal(proof.afterBudget,permit.budget) && proof.afterHead.runSha256===config.runSha256,'TYPED_PROOF');
  need(previous.schemaVersion==='lightweight-auto-codex-v1' && previous.kind==='stopped' && previous.errorCode==='AUTO_CODEX_WAITING_USER_BOUNDARY'
    && previous.task===config.task && previous.epoch===config.epoch-1 && previous.passedUnattended===false
    && equal(permit.previousAdapter,{fingerprint:previous.pins?.adapterFingerprint,driverSha256:previous.pins?.driverSha256,nodeSha256:previous.pins?.nodeSha256})
    && equal(previous.pins,{adapterFingerprint:permit.previousAdapter.fingerprint,driverSha256:permit.previousAdapter.driverSha256,nodeSha256:config.nodeSha256,
      runSha256:config.runSha256,prepare:config.prepare,profile:config.profile,releaseFingerprint:config.releaseFingerprint,commit:config.commit})
    && originalMarker?.action==='auto-on' && originalMarker.accepted===true && originalMarker.seq===permit.autoOn.seq && equal(previous.autoControl,originalMarker),'OLD_PREDECESSOR');
  const oldCheckpoint=permit.priorCheckpointAutoOn===null ? undefined:{action:'auto-on',accepted:true,seq:permit.priorCheckpointAutoOn.seq};
  need(equal(previous.checkpointAutoControl,oldCheckpoint) && previous.savedBoundaryAutoControl===undefined,'OLD_MARKERS');
  if(priorPermit){
    need(priorShape(priorPermit)
      && sameRef(previous.supervision,permit.priorSupervision) && previous.operationalContinuation===true && Buffer.isBuffer(priorPermitBytes)
      && sha(priorPermitBytes)===permit.priorSupervision.sha256 && equal(parse(priorPermitBytes),priorPermit)
      && samePath(priorPermit.run,permit.run) && priorPermit.task===permit.task && priorPermit.epoch<permit.epoch
      && equal(priorPermit.currentAdapter,permit.previousAdapter) && equal(priorPermit.source,permit.source) && equal(priorPermit.budget,proof.beforeBudget)
      && equal(priorPermit.autoOn,permit.autoOn) && equal(retryKeys(priorPermit),permit.retries)
      && (priorPermit.schemaVersion==='lightweight-auto-codex-supervision-v3' ? equal(priorPermit.newAutoOn,permit.priorCheckpointAutoOn):permit.priorCheckpointAutoOn===null),'OLD_SUPERVISION');
  } else need(permit.priorSupervision===null && permit.retries.length===0 && permit.priorCheckpointAutoOn===null && previous.supervision===undefined
    && previous.operationalContinuation!==true,'NO_HIDDEN_SUPERVISION');
  need(Array.isArray(retryReplays) && retryReplays.length===permit.retries.length && new Set(retryReplays.map(r=>r.req)).size===retryReplays.length,'RETRY_SET');
  const calls=[];
  for(const permission of permit.retries){const row=retryReplays.find(r=>r.req===permission.req);
    need(cleanRetry(permission,row,current.requests,permit.run,permit.task),'OLD_RETRY_AUDIT');calls.push(row.busyRetry.proof.callId);}
  need(new Set(calls).size===calls.length && Array.isArray(chain),'RETRY_CALLS');
  for(const seq of [permit.autoOn.seq,...(permit.priorCheckpointAutoOn===null?[]:[permit.priorCheckpointAutoOn.seq])]){
    const row=chain.find(r=>r.seq===seq),c=row?.control;
    need(row?.kind==='operator_input' && row.inputKind==='auto_on' && c?.action==='auto-on' && c.task===config.task
      && c.accepted===true && c.method==='POST' && c.path===`/api/v4/lightweight/tasks/${config.task}/auto`
      && equal(c.body,{enabled:true}) && c.releaseHeader===config.releaseFingerprint,'OLD_PUBLIC_MARKERS');
  }
  const key=path.relative(config.run,permit.checkpointProof.file).split(path.sep).join('/'),registered=chain.find(r=>r.kind==='recovery'
    && r.action===SAVED_BOUNDARY_REGISTRATION_ACTION && r.evidence?.[key]===permit.checkpointProof.sha256),on=chain.find(r=>r.seq===permit.newAutoOn.seq);
  need(registered && registered.seq===proof.afterHead.records+1 && registered.previousSha256===proof.afterHead.sha256 && digest(registered.sha256)
    && on?.seq===registered.seq+1 && on.previousSha256===registered.sha256 && digest(on.sha256) && on.kind==='operator_input' && on.inputKind==='auto_on'
    && on.control?.action==='auto-on' && on.control.task===config.task && on.control.accepted===true && on.control.status>=200 && on.control.status<300
    && on.control.method==='POST' && on.control.path===`/api/v4/lightweight/tasks/${config.task}/auto` && equal(on.control.body,{enabled:true})
    && on.control.releaseHeader===config.releaseFingerprint && equal(on.control.operatorEvents,[]) && !on.control.operatorEventMissing
    && /^control-intents\/intent-[A-Za-z0-9_.-]+\.json$/.test(on.control.intent ?? '') && digest(on.evidence?.[on.control.intent])
    && equal(newMarker,{action:'auto-on',accepted:true,seq:on.seq})
    && equal(permit.head,{records:on.seq,sha256:on.sha256,runSha256:config.runSha256}) && equal(current.head,permit.head),'NEW_REGISTERED_AUTO_ON');
  need(current.epoch===config.epoch-1 && equal(current.source,permit.source) && equal(current.budget,permit.budget) && equal(current.deliveredPrefix,proof.deliveredPrefix)
    && current.stageId===proof.nextStageId && current.auto===true && current.controlRequest==='none'
    && !current.stop && !current.lock && !current.intents && !current.stopped && !current.historyFailure
    && current.requests.every(r=>r.state==='audited' || r.state==='queued' && r.claims===0) && current.requests.filter(r=>r.state==='queued').length<=1,'CURRENT_FENCE');
  const idle=current.machineKind==='waiting_user' && current.machineReason==='between_stages' && current.openCallId===null
    && current.currentStatus===null && current.requests.every(r=>r.state==='audited');
  const app=current.currentAppCall;
  const composing=app?.uniqueCurrentCall===true && app.nativeClaimPresent===false
    && app.callId===current.openCallId && app.stageId===proof.nextStageId && app.modelId===permit.budget.modelId
    && app.releaseFingerprint===config.releaseFingerprint && equal(app.budget,permit.budget)
    && ['request','inputs','meta'].every(key=>exact(app[key],['bytes','sha256']) && app[key].bytes>0 && digest(app[key].sha256))
    && (current.currentStatus==='prepared' || app.deadlineQualified===true && exact(app.timer,['bytes','sha256']) && digest(app.timer.sha256)
      && exact(app.relay,['bytes','sha256']) && digest(app.relay.sha256))
    && current.machineKind==='executing' && current.activity==='model_call'
    && /^call-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(current.openCallId ?? '') && ['prepared','sent'].includes(current.currentStatus);
  need(idle || composing,'NEXT_STAGE_BOUNDARY');
  return {previous,passedUnattended:false,operationalContinuation:true,originalAutoControl:originalMarker,
    originalCheckpointAutoControl:oldCheckpoint,savedBoundaryAutoControl:newMarker,strictHistoricalVerdictsChanged:false,
    originalNativeQualificationRepeated:false,firstNewAuthorAdmissionRequired:true};
}

/** Observe only the unique newly composed next app call, never a provider call.
 * Prepared-without-timer is a composition window, not a Native admission. */
export async function readCurrentSavedBoundaryApp({run,checkpoint}) {
  const proof=checkpoint.proof,scope=checkpoint.record.scope,api=await import('./auto-codex.mjs'),taskRoot=scope.taskRoot;
  const oldIds=parse(checkpoint.options.bytes.afterHistory).calls.map(row=>row.callId),knownTimers=[];
  for(const item of run.requests.values()){
    const identity=parse(await read(run.dir,path.join(run.dir,'state',item.label,'identity.json')));
    if(item.claims>0)knownTimers.push(identity.engine.callId);
  }
  const facts=await api.readAutoTaskSample({taskRoot,task:scope.task,releaseFingerprint:parse(checkpoint.options.bytes.afterRuntime).deployedRelease,
    modelId:proof.afterBudget.modelId,stages:scope.stageIds,expectedCallIds:oldIds,expectedTimerCallIds:knownTimers,expectedSource:proof.source});
  need(equal(budget(facts.ctl),proof.afterBudget) && facts.ctl.auto===true && facts.ctl.request==='none'
    && facts.state.position.stageId===proof.nextStageId && equal([...facts.source.inheritedPrefix,...facts.state.position.delivered],proof.deliveredPrefix),'NEXT_STATE');
  if(facts.state.openCall===null){need(facts.state.machine.kind==='waiting_user' && facts.state.machine.reason==='between_stages'
    && facts.calls.every(item=>item.status==='received'),'NEXT_IDLE');return null;}
  const id=facts.state.openCall.callId,meta=facts.current;
  need(!oldIds.includes(id) && meta && ['prepared','sent'].includes(meta.status) && meta.stageId===proof.nextStageId
    && facts.state.machine.kind==='executing' && facts.state.machine.activity==='model_call'
    && facts.calls.filter(item=>item.status!=='received').length===1 && facts.calls.filter(item=>item.status!=='received')[0].callId===id,'UNIQUE_NEXT_CALL');
  const values={};
  for(const [key,file]of[['request',`calls/${id}/request.md`],['inputs',`calls/${id}/inputs.json`],['meta',`calls/${id}/meta.json`]])values[key]=await read(taskRoot,path.join(taskRoot,...file.split('/')));
  const inputs=parse(values.inputs);need(inputs.callId===id && inputs.stageId===proof.nextStageId && inputs.budget?.requests?.limit===proof.afterBudget.requestLimit,'NEXT_INPUT');
  const currentMeta=parse(values.meta);need(equal(currentMeta,meta),'NEXT_META_MOVED');
  const currentHarness=[];
  for(const item of run.requests.values()){
    const identity=parse(await read(run.dir,path.join(run.dir,'state',item.label,'identity.json')));
    if(identity.engine.callId===id){currentHarness.push(item);need(item.state==='queued' && item.claims===0 && Array.isArray(item.abandoned) && item.abandoned.length===0,'NEXT_CLAIM');
      for(const file of ['dispatch.claim.json','codex.launch.claim.json','codex.failure.json'])need(await optional(run.dir,path.join(run.dir,'state',item.label,file))===null,'NEXT_NATIVE_CLAIM');
      try{await fs.lstat(path.join(run.dir,'state',item.label,'codex-launch'));need(false,'NEXT_NATIVE_DIRECTORY');}catch(e){if(e.code!=='ENOENT')throw e;}
    }
  }need(currentHarness.length<=1,'NEXT_HARNESS_DUPLICATE');
  let timer=null,relay=null,deadlineQualified=false;
  if(meta.status==='sent'){
    const timerRaw=await read(taskRoot,path.join(taskRoot,'service/timers',`${id}.json`));api.authorDeadline(meta,parse(timerRaw),{release:meta.releaseFingerprint});
    timer=pin(timerRaw);deadlineQualified=true;const matches=[];
    for(const name of (await fs.readdir(path.join(scope.relay,'inbox'))).filter(n=>/^req-.*\.json$/.test(n))){
      const bytes=await read(scope.relay,path.join(scope.relay,'inbox',name)),value=parse(bytes),text=value.request?.messages?.[0]?.content;
      if(typeof text==='string' && Buffer.from(text).equals(values.request)){need(value.relayModel===proof.afterBudget.modelId && value.request.messages.length===1
        && value.request.messages[0].role==='user','NEXT_RELAY');matches.push(bytes);}
    }need(matches.length===1,'NEXT_RELAY_UNIQUE');relay=pin(matches[0]);
  }
  need((await read(taskRoot,path.join(taskRoot,'calls',id,'meta.json'))).equals(values.meta)
    && equal(parse(await read(taskRoot,path.join(taskRoot,'control.json'))),facts.ctl)
    && equal(parse(await read(taskRoot,path.join(taskRoot,'run/state.json'))),facts.state),'NEXT_FENCE_MOVED');
  return {callId:id,stageId:meta.stageId,modelId:meta.model.id,releaseFingerprint:meta.releaseFingerprint,status:meta.status,
    request:pin(values.request),inputs:pin(values.inputs),meta:pin(values.meta),timer,relay,budget:budget(facts.ctl),
    uniqueCurrentCall:true,nativeClaimPresent:false,deadlineQualified};
}






