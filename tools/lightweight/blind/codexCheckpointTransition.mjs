// Typed engineering checkpoint proof. No model, scientific value judgment or execution.
import { promises as fs } from 'node:fs';
import { ensure, readRegular } from './common.mjs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { isRetainedPythonTerminalStatus } from './pythonExecutionTerminalStatus.mjs';
export const HARD_CHECKPOINT_SCHEMA = 'lightweight-hard-budget-checkpoint-v1';
export const HARD_CHECKPOINT_AUTHORITY_SCHEMA = 'lightweight-hard-budget-checkpoint-authority-v1';
export const HARD_BYTE_KEYS = Object.freeze(['beforeControl','afterControl','beforeState','afterState','beforeIdentity','afterIdentity',
  'heldControl','heldState','heldInventory','beforeHistory','afterHistory','beforeRuntime','afterRuntime','beforeInventory','afterInventory','beforeBudget','afterBudget',
  'beforeRunConfig','afterRunConfig','originalControl','firstCaptureProof','firstBinding','firstRequest','firstInputs','firstMeta',
  'checkpointReport','chain','authority','newRequest','newInputs','newMeta','newTimer','newRelay']);
const sha = b => createHash('sha256').update(b).digest('hex'), pin = b => ({ bytes: b.length, sha256: sha(b) });
const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v, keys) => obj(v) && equal(Object.keys(v).sort(), [...keys].sort());
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const taskId = v => typeof v === 'string' && /^lw-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const callId = v => typeof v === 'string' && /^call-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const need = (ok, code) => ensure(ok, `CODEX_CHECKPOINT_${code}`, 'The named engineering checkpoint evidence does not replay. Keep the original boundary; no automatic retry.');
const parse = b => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b));
const time = v => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const samePath = (a,b) => typeof a === 'string' && typeof b === 'string' && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const normalized = v => Object.fromEntries(Object.entries(v).filter(([k]) => !['auto','request','updatedAt'].includes(k)));
const fixed = v => Object.fromEntries(Object.entries(normalized(v)).filter(([k]) => k !== 'requestLimit'));
const position = v => ({ stageId: v.position?.stageId, inherited: v.position?.inherited ?? [], delivered: v.position?.delivered });
const head = v => exact(v, ['records','sha256','runSha256']) && Number.isSafeInteger(v.records) && v.records > 0 && digest(v.sha256) && digest(v.runSha256);
const reference = v => exact(v, ['file','sha256']) && path.isAbsolute(v.file ?? '') && digest(v.sha256);

/** Absent paths are exact named files, not a recursive account/task search.
 * Relay/harness indexes must independently list every identity they contain. */
export function hardCheckpointAbsentFiles(pointer) {
  if (pointer === null) return [];
  const id = pointer.callId;
  need(callId(id), 'POINTER');
  return ['meta.json','request.md','inputs.json','answer.txt','partial-answer.txt','records-summary.md']
    .map(name => ({ scope: 'task', file: `calls/${id}/${name}`, exists: false }))
    .concat({ scope: 'task', file: `service/timers/${id}.json`, exists: false });
}
/** Byte-exact engine.ts local notice, not operator/author prose. */
export function hardDeclaredLimitNote(id,walk) {
  need(callId(id) && exact(walk,['modelId','declaredInputTokens','estimatedTokens','steps','stillOver'])
    && typeof walk.modelId==='string' && Number.isSafeInteger(walk.declaredInputTokens) && walk.declaredInputTokens>0
    && Number.isSafeInteger(walk.estimatedTokens) && walk.estimatedTokens>=0 && Array.isArray(walk.steps)
    && walk.steps.every(step=>typeof step==='string' && step.length>0 && !/[\r\n]/.test(step))
    && typeof walk.stillOver==='boolean' && walk.stillOver===(walk.estimatedTokens>walk.declaredInputTokens),'LIMIT_WALK');
  return `The local estimate of the request of call ${id} was over the input limit declared for model ${walk.modelId} (${walk.declaredInputTokens} tokens): `
    +(walk.steps.length ? `${walk.steps.length} shrink-ladder step${walk.steps.length===1?'':'s'} arranged how materials are provided (${walk.steps.join(', ')}); `:'')
    +(walk.stillOver ? `the estimate (${walk.estimatedTokens} tokens) is still over it, and the request is sent as it is (an estimate never withholds a request).`:`the estimate is now ${walk.estimatedTokens} tokens.`);
}
function history(v) {
  need(exact(v, ['calls','executions','counters']) && Array.isArray(v.calls) && Array.isArray(v.executions) && obj(v.counters)
    && v.calls.every(row => callId(row.callId) && row.status === 'received' && obj(row.files)
      && ['request','inputs','meta','answer','timer'].every(k => digest(row.files[k])))
    && new Set(v.calls.map(row => row.callId)).size === v.calls.length
    && v.executions.every(row => typeof row.execId === 'string' && isRetainedPythonTerminalStatus(row.status) && digest(row.recordSha256))
    && Object.values(v.counters).every(n => Number.isSafeInteger(n) && n >= 0), 'TERMINAL_HISTORY');
}
function inventory(v, { taskRoot, run, relay, calls, pointer, current = null }) {
  need(exact(v, ['schemaVersion','physicalRoots','callIds','harnessCallIds','relayCallIds','reservedCallIds','activeCallIds','activeExecutionIds','unprepared'])
    && v.schemaVersion === 'lightweight-hard-checkpoint-inventory-v1' && exact(v.physicalRoots, ['task','harness','relay']), 'INVENTORY');
  for (const [scope, expected] of [['task',taskRoot],['harness',run],['relay',relay]]) {
    const row = v.physicalRoots[scope];
    need(exact(row, ['path','canonicalPath','plain']) && row.plain === true && samePath(row.path,expected) && samePath(row.canonicalPath,expected), 'PHYSICAL_ROOT');
  }
  const ids = calls.map(row => row.callId).sort(), all = [...ids,...(current ? [current.callId] : [])].sort();
  let files = hardCheckpointAbsentFiles(pointer);
  if (current) files = hardCheckpointAbsentFiles(current).map(row => ({ ...row, exists: row.file.endsWith('/meta.json') || row.file.endsWith('/request.md')
    || row.file.endsWith('/inputs.json') || row.file.startsWith('service/timers/') && current.status === 'sent'
    || row.file.endsWith('/records-summary.md') && v.unprepared?.find(entry => entry.file === row.file)?.exists === true }));
  need(Array.isArray(v.callIds) && equal([...v.callIds].sort(),all)
    && ['harnessCallIds','reservedCallIds'].every(k => Array.isArray(v[k]) && new Set(v[k]).size === v[k].length && v[k].every(id => ids.includes(id)))
    && Array.isArray(v.relayCallIds) && new Set(v.relayCallIds).size === v.relayCallIds.length && v.relayCallIds.every(id => all.includes(id))
    && (!current || v.relayCallIds.includes(current.callId) === (current.status === 'sent'))
    && equal(v.activeCallIds,current ? [current.callId] : []) && equal(v.activeExecutionIds,[]) && equal(v.unprepared,files), 'ZERO_NATIVE_OR_UNBOUND_REQUEST');
}

/** reason is deliberately restricted to known hard *request* capacity. Cost,
 * time, storage/unknown outcome, prepared calls and model changes need their own
 * evidence types; this path never silently repairs them. */
export function hardBudgetCheckpointDraft({ bytes, stageIds, expectedTaskId, instance, run, relay, predecessor, evidenceDirectory,
  beforeHead, afterHead, firstBindingReference, priorSupervision = null } = {}) {
  need(exact(bytes,HARD_BYTE_KEYS) && HARD_BYTE_KEYS.every(k => Buffer.isBuffer(bytes[k]) && bytes[k].length <= 16*1024*1024), 'BYTES');
  need(Array.isArray(stageIds) && stageIds.length === 25 && new Set(stageIds).size === 25 && stageIds.every(id => /^[a-z0-9_]+$/.test(id))
    && taskId(expectedTaskId) && [instance,run,relay,evidenceDirectory].every(v => path.isAbsolute(v ?? '')) && reference(predecessor)
    && sha(bytes.checkpointReport) === predecessor.sha256 && (priorSupervision === null || reference(priorSupervision))
    && head(beforeHead) && head(afterHead) && beforeHead.runSha256 === afterHead.runSha256
    && reference(firstBindingReference) && sha(bytes.firstBinding) === firstBindingReference.sha256
    && /^verify-first-call-[A-Za-z0-9_.-]+\.json$/.test(path.basename(firstBindingReference.file))
    && samePath(path.dirname(firstBindingReference.file),path.join(run,'deployment')), 'SCOPE');
  const taskRoot = path.join(instance,'app-data/lightweight/tasks',expectedTaskId);
  const b = Object.fromEntries(HARD_BYTE_KEYS.filter(k => !['firstRequest','newRequest'].includes(k)).map(k => [k,parse(bytes[k])]));
  const ctl = b.beforeControl, after = b.afterControl, state = b.beforeState, next = b.afterState, previous = b.checkpointReport;
  for (const v of [ctl,after,b.originalControl]) need(obj(v) && v.schemaVersion === 1 && typeof v.auto === 'boolean' && v.request === 'none'
    && time(v.updatedAt) && Number.isSafeInteger(v.requestLimit) && v.requestLimit >= 0 && Number.isSafeInteger(v.roundCap) && v.roundCap >= 0, 'CONTROL');
  need(ctl.auto === true && after.auto === false && after.requestLimit > ctl.requestLimit
    && equal(fixed(ctl),fixed(after)) && equal(fixed(ctl),fixed(b.originalControl)), 'ONLY_REQUEST_BUDGET_CHANGED');
  need(b.heldControl.auto === false && equal(normalized(b.heldControl),normalized(ctl)) && b.heldControl.request === 'none'
    && time(b.heldControl.updatedAt) && bytes.heldState.equals(bytes.beforeState), 'AUTO_OFF_HELD_PAUSE');
  const prefix = [...(state.position?.inherited ?? []),...(state.position?.delivered ?? [])], currentStage = stageIds[prefix.length];
  need(state.schemaVersion === 1 && next.schemaVersion === 1 && time(state.updatedAt) && time(next.updatedAt)
    && equal(prefix,stageIds.slice(0,prefix.length)) && prefix.length < stageIds.length && state.position.stageId === currentStage
    && equal(position(state),position(next)) && state.machine?.kind === 'technical_pause' && state.machine.cause === 'hard_budget'
    && equal(state.machine.exits,['adjust_budget']) && Array.isArray(state.machine.saved) && typeof state.machine.detail === 'string'
    && next.machine?.kind === 'executing' && next.machine.activity === 'model_call', 'ACTUAL_HARD_PAUSE');
  const pointer = state.openCall;
  need(pointer === null || obj(pointer) && Object.keys(pointer).every(k => ['callId','stageId','plan'].includes(k)) && callId(pointer.callId)
    && pointer.stageId === currentStage && (pointer.plan === undefined || obj(pointer.plan) && ['stage','continuation','wrapup'].includes(pointer.plan.purpose)), 'POINTER');
  const remainder = s => Object.fromEntries(Object.entries(s).filter(([k]) => !['machine','updatedAt','openCall','pendingNotes'].includes(k)));
  need(equal(remainder(state),remainder(next)), 'STATE_COUNTERS_AND_POINTER_UNCHANGED');
  need(bytes.beforeIdentity.equals(bytes.afterIdentity) && b.beforeIdentity.taskId === expectedTaskId
    && digest(b.beforeIdentity.createdReleaseFingerprint) && bytes.beforeRuntime.equals(bytes.afterRuntime), 'IDENTITY_RUNTIME_UNCHANGED');
  const runtime = b.beforeRuntime;
  need(runtime.modelId === ctl.modelId && runtime.callTimeoutMs === 5400000 && digest(runtime.deployedRelease)
    && digest(runtime.profileSha256) && digest(runtime.executableSha256) && digest(runtime.instructionSha256) && digest(runtime.toolLimitsSha256)
    && Number.isSafeInteger(runtime.inputLimitTokens) && runtime.inputLimitTokens > 0
    && Number.isSafeInteger(runtime.planningReserveTokens) && runtime.planningReserveTokens > 0
    && runtime.source?.identitySha256 === sha(bytes.beforeIdentity) && equal(runtime.source.inheritedPrefix,state.position.inherited ?? [])
    && ['fresh','linked'].includes(runtime.source.kind), 'FIXED_NATIVE_RUNTIME');
  history(b.beforeHistory);
  const current = b.newMeta;
  need(current.schemaVersion === 1 && callId(current.callId) && current.stageId === currentStage && ['prepared','sent'].includes(current.status)
    && current.channel === 'api' && current.model?.id === ctl.modelId && current.releaseFingerprint === runtime.deployedRelease
    && time(current.preparedAt) && !current.receipt && !current.endedAt && !current.notSent && !current.resolution && !current.plan?.resendOf
    && next.openCall?.callId === current.callId && next.openCall.stageId === currentStage
    && equal(current.plan ?? {purpose:'stage'},next.openCall.plan ?? {purpose:'stage'})
    && (pointer ? equal(pointer,next.openCall) : obj(next.openCall)), 'ONLY_NEW_APP_CALL');
  history({ ...b.afterHistory, calls: b.afterHistory.calls.filter(row => row.callId !== current.callId) });
  const newRow = b.afterHistory.calls.find(row => row.callId === current.callId);
  need(b.afterHistory.calls.length === b.beforeHistory.calls.length+1
    && equal(b.afterHistory.calls.filter(row => row.callId !== current.callId),b.beforeHistory.calls)
    && equal(b.beforeHistory.executions,b.afterHistory.executions) && obj(b.afterHistory.counters)
    && equal(Object.keys(b.beforeHistory.counters).sort(),Object.keys(b.afterHistory.counters).sort())
    && Object.entries(b.beforeHistory.counters).every(([key,n]) => b.afterHistory.counters[key] === n+(key === 'engineSent' && current.status === 'sent' ? 1 : 0))
    && newRow?.status === current.status && newRow.files?.request === sha(bytes.newRequest) && newRow.files.inputs === sha(bytes.newInputs)
    && newRow.files.meta === sha(bytes.newMeta) && newRow.files.answer === null && newRow.files.timer === (current.status === 'sent' ? sha(bytes.newTimer) : null)
    && bytes.beforeRunConfig.equals(bytes.afterRunConfig), 'HISTORY_AND_SERVICE_CONFIG_UNCHANGED');
  for (const [status,control,reached,count] of [[b.beforeBudget,ctl,true,b.beforeHistory.counters.engineSent],[b.afterBudget,after,false,b.afterHistory.counters.engineSent]]) need(status.schemaVersion === 1 && time(status.at)
    && status.stageId === currentStage && status.requests?.limit === control.requestLimit && status.requests.applies === true && status.requests.reason === null
    && status.requests.used === count && status.requests.knownUsed === status.requests.used
    && status.requests.reached === reached && (reached ? status.requests.used >= control.requestLimit : status.requests.used < control.requestLimit), 'REAL_REQUEST_USAGE');
  need(b.beforeHistory.calls.length === b.beforeHistory.counters.engineSent && (!pointer || !b.beforeHistory.calls.some(row => row.callId === pointer.callId)), 'NO_PREPARED_OR_SENT_POINTER');
  inventory(b.beforeInventory,{taskRoot,run,relay,calls:b.beforeHistory.calls,pointer});
  inventory(b.heldInventory,{taskRoot,run,relay,calls:b.beforeHistory.calls,pointer});
  inventory(b.afterInventory,{taskRoot,run,relay,calls:b.beforeHistory.calls,pointer,current});
  need(bytes.beforeInventory.equals(bytes.heldInventory) && equal(b.beforeInventory.harnessCallIds,b.afterInventory.harnessCallIds)
    && equal(b.beforeInventory.reservedCallIds,b.afterInventory.reservedCallIds)
    && equal([...b.beforeInventory.relayCallIds,...(current.status === 'sent' ? [current.callId] : [])].sort(),[...b.afterInventory.relayCallIds].sort()), 'HELD_INVENTORY_UNCHANGED');
  need(previous.schemaVersion === 'lightweight-auto-codex-v1' && previous.kind === 'stopped' && previous.task === expectedTaskId
    && previous.passedUnattended === false && Array.isArray(previous.requests) && previous.requests.every(row => row.clean && row.published && row.engineUptake), 'STOPPED_REPORT');
  if (pointer) need(previous.errorCode === 'AUTO_CODEX_SAMPLE_INTERRUPTED' && samePath(previous.errorPath,path.join(taskRoot,'control.json'))
    && equal(previous.finalBoundary,{unreadable:true}), 'EXACT_UNPREPARED_STOP');
  else need(previous.errorCode === 'AUTO_CODEX_TECHNICAL_PAUSE' && previous.finalBoundary?.machineKind === 'technical_pause'
    && previous.finalBoundary.openCallId === null && previous.finalBoundary.stageId === currentStage && previous.finalBoundary.auto === true
    && previous.finalBoundary.controlRequest === 'none' && equal(previous.finalBoundary.budget,normalized(ctl))
    && equal(previous.finalBoundary.deliveredPrefix,prefix) && equal(previous.finalBoundary.head,beforeHead)
    && previous.finalBoundary.requests?.every(row => row.state === 'audited'), 'EXACT_IDLE_STOP');
  const authority = b.authority;
  need(exact(authority,['schemaVersion','taskId','reason','requestLimitAfter','stopAfterStageIdAfter','maxTransitions','authorMutationAuthorized','deadlineMutationAuthorized','counterResetAuthorized'])
    && authority.schemaVersion === HARD_CHECKPOINT_AUTHORITY_SCHEMA && authority.taskId === expectedTaskId && authority.reason === 'hard-request-budget'
    && authority.requestLimitAfter === after.requestLimit && authority.stopAfterStageIdAfter === ctl.stopAfterStageId && authority.maxTransitions === 1
    && authority.authorMutationAuthorized === false && authority.deadlineMutationAuthorized === false && authority.counterResetAuthorized === false, 'AUTHORITY');
  // The stopped report may be followed by a named pure historical anchor before
  // its public controls. Do not assume the controls occupy consecutive seqs.
  const rows = b.chain;
  need(Array.isArray(rows) && rows.length >= 2 && afterHead.records === beforeHead.records+rows.length, 'CHAIN_LENGTH');
  let last = beforeHead.sha256, actions = [];
  for (let index=0; index<rows.length; index++) {
    const row = rows[index];
    need(row.seq === beforeHead.records+index+1 && row.previousSha256 === last && digest(row.sha256), 'CHAIN_LINK');
    last = row.sha256;
    if (row.kind === 'recovery' && row.action === 'codex_historical_first_binding_anchor') {
      need(actions.length === 0 && row.evidence?.[`deployment/${path.basename(firstBindingReference.file)}`] === sha(bytes.firstBinding), 'HISTORICAL_ANCHOR');
      continue;
    }
    const c = row.control, wanted = actions.length === 0
      ? { kind:'auto_off',action:'auto-off',path:'auto',body:{enabled:false} }
      : { kind:'exit',action:'exit',path:'exit',body:{exitId:'adjust_budget',requestLimit:after.requestLimit} };
    need(actions.length < 2 && row.kind === 'operator_input' && row.inputKind === wanted.kind && c?.action === wanted.action
      && c.task === expectedTaskId && c.method === 'POST' && c.path === `/api/v4/lightweight/tasks/${expectedTaskId}/${wanted.path}`
      && equal(c.body,wanted.body) && c.releaseHeader === runtime.deployedRelease && c.accepted === true && c.status >= 200 && c.status < 300
      && /^control-intents\/intent-[A-Za-z0-9_.-]+\.json$/.test(c.intent ?? '') && digest(row.evidence?.[c.intent])
      && (wanted.kind === 'auto_off' ? equal(c.operatorEvents,[]) : c.operatorEvents?.length === 1
        && c.operatorEvents[0].ref === `${expectedTaskId}#${c.operatorEvents[0].line}` && c.operatorEvents[0].task === expectedTaskId
        && Number.isSafeInteger(c.operatorEvents[0].line) && c.operatorEvents[0].line > 0 && digest(c.operatorEvents[0].lineSha256)
        && c.operatorEvents[0].kind === 'exit' && c.operatorEvents[0].exitId === 'adjust_budget' && c.operatorEvents[0].stageId === currentStage)
      && !c.operatorEventMissing, 'EXACT_PUBLIC_CONTROL');
    actions.push({seq:row.seq,sha256:row.sha256,intent:c.intent,intentSha256:row.evidence[c.intent],engineEvent:c.operatorEvents[0]?.ref ?? null});
  }
  need(actions.length === 2 && afterHead.sha256 === last, 'CHAIN_HEAD');
  const exit = rows.find(row => row.control?.action === 'exit').control, inputs = b.newInputs;
  need(time(exit.requestedAt) && Date.parse(current.preparedAt) >= Date.parse(exit.requestedAt)
    && inputs.schemaVersion === 1 && inputs.callId === current.callId && inputs.stageId === currentStage
    && inputs.budget?.schemaVersion === 1 && time(inputs.budget.at) && Date.parse(inputs.budget.at) <= Date.parse(current.preparedAt)
    && inputs.budget.requests.limit === after.requestLimit && inputs.budget.requests.used === b.beforeHistory.counters.engineSent
    && inputs.budget.requests.knownUsed === inputs.budget.requests.used && inputs.budget.requests.reached === false
    && inputs.budget.requests.applies === true && inputs.budget.requests.reason === null, 'NEW_REQUEST_CURRENT_BUDGET');
  need(Array.isArray(state.pendingNotes) && Array.isArray(next.pendingNotes)
    && equal(next.pendingNotes.slice(0,state.pendingNotes.length),state.pendingNotes),'OLD_NOTES_PRESERVED');
  const added=next.pendingNotes.slice(state.pendingNotes.length),walk=inputs.limitWalk;
  need(added.length<=1 && (added.length===0 || walk && (walk.steps.length>0 || walk.stillOver)
    && walk.modelId===runtime.modelId && walk.declaredInputTokens===runtime.inputLimitTokens
    && exact(added[0],['kind','at','text']) && added[0].kind==='declared_limit' && time(added[0].at)
    && Date.parse(added[0].at)>=Date.parse(exit.requestedAt) && Date.parse(added[0].at)<=Date.parse(next.updatedAt)
    && added[0].text===hardDeclaredLimitNote(current.callId,walk)),'ONLY_TYPED_LIMIT_NOTICE');
  // Whole request bytes are checked mechanically, never read for scientific merit.
  const newText = new TextDecoder('utf-8',{fatal:true}).decode(bytes.newRequest);
  need(newText.length > 0, 'NEW_REQUEST_BYTES');
  if (current.status === 'sent') {
    const timer = b.newTimer, record = b.newRelay;
    need(current.sentWith?.releaseFingerprint === runtime.deployedRelease && time(current.sentWith.at)
      && timer?.schemaVersion === 1 && timer.callId === current.callId && timer.timeoutMs === runtime.callTimeoutMs
      && time(timer.startedAt) && Date.parse(current.sentWith.at) <= Date.parse(timer.startedAt)
      && timer.deadlineAt === new Date(Date.parse(timer.startedAt)+timer.timeoutMs).toISOString()
      && timer.endedAt === null && timer.ended === null && equal(timer.extensions,[]), 'NEW_TIMER_UNEXTENDED');
    need(typeof record?.id === 'string' && record.id.length > 0 && record.relayModel === runtime.modelId && record.requestedModel === runtime.modelId
      && record.request?.messages?.length === 1 && record.request.messages[0].role === 'user'
      && typeof record.request.messages[0].content === 'string' && Buffer.from(record.request.messages[0].content,'utf8').equals(bytes.newRequest), 'RELAY_EXACT_REQUEST');
  } else need(b.newTimer === null && b.newRelay === null && !current.sentWith, 'PREPARED_NOT_DISPATCHED');
  const first = b.firstMeta, binding = b.firstBinding.codexStageBinding, capture = b.firstCaptureProof;
  need(b.firstBinding.passed === true && b.firstBinding.checks?.codexFirstRequestBound === true
    && capture.source?.taskId === expectedTaskId && capture.source.control?.sha256 === sha(bytes.originalControl)
    && capture.source.identity?.sha256 === sha(bytes.beforeIdentity) && binding?.captureProof?.sha256 === sha(bytes.firstCaptureProof)
    && binding.actual?.taskId === expectedTaskId && binding.actual.callId === first.callId && callId(first.callId)
    && binding.actual.actual?.sha256 === sha(bytes.firstRequest) && binding.actual.actual.bytes === bytes.firstRequest.length
    && first.status === 'received' && first.channel === 'api' && first.model?.id === ctl.modelId
    && b.firstInputs.callId === first.callId && b.firstInputs.stageId === first.stageId, 'ORIGINAL_FIRST_BOUND');
  const original = b.beforeHistory.calls.find(row => row.callId === first.callId);
  need(original?.files.request === sha(bytes.firstRequest) && original.files.inputs === sha(bytes.firstInputs)
    && original.files.meta === sha(bytes.firstMeta), 'FIRST_BYTES_PRESERVED');
  return { schemaVersion:HARD_CHECKPOINT_SCHEMA,kind:'hard-request-budget-transition',reason:'hard-request-budget',run,instance,relay,taskId:expectedTaskId,
    predecessor,priorSupervision,beforeHead,afterHead,firstBindingReference,source:runtime.source,
    originalQualifiedBudget:normalized(b.originalControl),beforeBudget:normalized(ctl),afterBudget:normalized(after),
    stageId:currentStage,deliveredPrefix:prefix,unpreparedCall:pointer,currentAppCall:{callId:current.callId,status:current.status,
      request:pin(bytes.newRequest),inputs:pin(bytes.newInputs),meta:pin(bytes.newMeta),timer:pin(bytes.newTimer),relay:pin(bytes.newRelay)},publicControls:actions,
    evidenceDirectory,evidence:Object.fromEntries(HARD_BYTE_KEYS.map(k=>[k,pin(bytes[k])])),
    eligibleProofCandidate:true,registrationEstablished:false,launchAuthorized:false,qualified:false,passedUnattended:false,
    strictHistoricalVerdictsChanged:false,originalNativeQualificationRepeated:false,firstNewAuthorBindingPending:true,
    limitation:'Private candidate only: production must replay named raw files, loadRun chain/evidence, accepted engine events/intents, scoped inventories and historical-first-call before a separately registered checkpoint permit/new Auto-on. No author or stage result is edited.' };
}


import { autoSupervisionRetries, validateAutoSupervisionPermit, validateSupervisedRetrySet, supervisedBusyHistoryEligible } from './auto-codex.mjs';
export const CHECKPOINT_SUPERVISION_SCHEMA = 'lightweight-auto-codex-supervision-v3';
export const CHECKPOINT_REGISTRATION_ACTION = 'codex_checkpoint_budget_transition';
export const CHECKPOINT_CAPTURE_ACTION = 'codex_checkpoint_budget_capture';
const sameRef = (a,b) => reference(a) && reference(b) && samePath(a.file,b.file) && a.sha256===b.sha256;
const pins = v => exact(v,['fingerprint','driverSha256','nodeSha256']) && Object.values(v).every(digest);
const within = (root,file) => {const rel=path.relative(root,file);return rel && !path.isAbsolute(rel) && !rel.startsWith(`..${path.sep}`) && rel!=='..';};
/** v3 keeps the complete prior busy-retry set unchanged. Its new budget comes
 * ONLY from the typed public checkpoint proof, never from rewriting old permits. */
export function validateCheckpointSupervisionPermit(v) {
  need(exact(v,['schemaVersion','kind','run','task','epoch','predecessor','previousAdapter','currentAdapter','head','source','budget',
    'checkpointProof','priorSupervision','retries','autoOn','newAutoOn']) && v.schemaVersion === CHECKPOINT_SUPERVISION_SCHEMA
    && v.kind === 'checkpoint-budget-continuation' && path.isAbsolute(v.run ?? '') && /^lw-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v.task ?? '')
    && Number.isSafeInteger(v.epoch) && v.epoch>1 && reference(v.predecessor) && pins(v.previousAdapter) && pins(v.currentAdapter)
    && reference(v.checkpointProof) && within(path.join(v.run,'checkpoints'),v.checkpointProof.file)
    && (v.priorSupervision === null || reference(v.priorSupervision)) && Array.isArray(v.retries) && v.retries.length<=64
    && v.retries.every(row=>exact(row,['req','proof']) && /^req-\d{4,}$/.test(row.req ?? '') && reference(row.proof)
      && samePath(row.proof.file,path.join(v.run,'state',row.req,'codex.provider-busy.retry.json')))
    && new Set(v.retries.map(row=>row.req)).size===v.retries.length && new Set(v.retries.map(row=>row.proof.sha256)).size===v.retries.length
    && (v.priorSupervision !== null || v.retries.length===0)
    && exact(v.head,['records','sha256','runSha256']) && Number.isSafeInteger(v.head.records) && v.head.records>0 && digest(v.head.sha256) && digest(v.head.runSha256)
    && obj(v.source) && obj(v.budget) && !['auto','request','updatedAt'].some(k=>Object.hasOwn(v.budget,k))
    && [v.autoOn,v.newAutoOn].every(row=>exact(row,['seq']) && Number.isSafeInteger(row.seq) && row.seq>0)
    && v.newAutoOn.seq>v.autoOn.seq,'PERMIT');
  return v;
}

/** Original app request bytes/current timer are rechecked by normal Native
 * admission. This predecessor only authorizes a separately registered mode. */
export const checkpointRetryPermissions = permit => permit.schemaVersion === CHECKPOINT_SUPERVISION_SCHEMA ? permit.retries : autoSupervisionRetries(permit);
function priorRetrySet(priorPermit,requests,replays) {
  if(priorPermit.schemaVersion !== CHECKPOINT_SUPERVISION_SCHEMA) return validateSupervisedRetrySet({permit:priorPermit,requests,replays});
  const permissions=priorPermit.retries;
  need(Array.isArray(replays) && replays.length===permissions.length && new Set(replays.map(row=>row.req)).size===replays.length,'PRIOR_RETRIES');
  // A pure permission-list view, never a rewritten/published v1/v2 permit.
  const view={run:priorPermit.run,task:priorPermit.task,retry:permissions.at(-1),additionalRetries:permissions.slice(0,-1)},calls=[];
  for(const permission of permissions) {
    const row=replays.find(item=>item.req===permission.req);
    need(row && supervisedBusyHistoryEligible(requests.find(item=>item.label===permission.req),row.busyRetry,view,row.strictAudit),'PRIOR_RETRIES');
    calls.push(row.busyRetry.proof.callId);
  }
  need(new Set(calls).size===calls.length,'PRIOR_RETRIES');
}
export function validateCheckpointPredecessor(config,{permit,permitBytes,proof,proofBytes,transitionOptions,previous,current,originalMarker,newMarker,chain,
  priorPermit=null,priorPermitBytes=null,retryReplays=[]}={}) {
  validateCheckpointSupervisionPermit(permit);
  need(config.mode==='checkpoint' && samePath(config.run,permit.run) && config.task===permit.task && config.epoch===permit.epoch
    && sameRef(config.predecessor,permit.predecessor) && reference(config.supervision) && Buffer.isBuffer(permitBytes)
    && config.supervision.sha256===sha(permitBytes) && equal(JSON.parse(permitBytes.toString('utf8')),permit)
    && equal(permit.currentAdapter,{fingerprint:config.adapterFingerprint,driverSha256:config.driverSha256,nodeSha256:config.nodeSha256})
    && Buffer.isBuffer(proofBytes) && sha(proofBytes)===permit.checkpointProof.sha256
    && JSON.parse(proofBytes.toString('utf8')).schemaVersion===CHECKPOINT_RECORD_SCHEMA && equal(JSON.parse(proofBytes.toString('utf8')).proof,proof)
    && proof?.schemaVersion===HARD_CHECKPOINT_SCHEMA && proof.kind==='hard-request-budget-transition' && proof.reason==='hard-request-budget'
    && proof.eligibleProofCandidate===true && proof.registrationEstablished===false && proof.launchAuthorized===false && proof.qualified===false
    && proof.passedUnattended===false && proof.strictHistoricalVerdictsChanged===false && proof.originalNativeQualificationRepeated===false
    && proof.firstNewAuthorBindingPending===true && samePath(proof.run,config.run) && samePath(proof.instance,config.instance) && proof.taskId===config.task
    && sameRef(proof.predecessor,permit.predecessor) && equal(proof.priorSupervision,permit.priorSupervision)
    && equal(proof.source,permit.source) && equal(proof.afterBudget,permit.budget) && proof.afterHead.runSha256===config.runSha256
    && equal(hardBudgetCheckpointDraft(transitionOptions),proof)
    && equal(JSON.parse(transitionOptions.bytes.checkpointReport.toString('utf8')),previous),'TYPED_PROOF');
  need(previous.schemaVersion==='lightweight-auto-codex-v1' && previous.kind==='stopped' && previous.task===config.task
    && previous.epoch===config.epoch-1 && previous.passedUnattended===false
    && previous.errorCode===(proof.unpreparedCall ? 'AUTO_CODEX_SAMPLE_INTERRUPTED':'AUTO_CODEX_TECHNICAL_PAUSE')
    && equal(permit.previousAdapter,{fingerprint:previous.pins?.adapterFingerprint,driverSha256:previous.pins?.driverSha256,nodeSha256:previous.pins?.nodeSha256})
    && equal(previous.pins,{adapterFingerprint:permit.previousAdapter.fingerprint,driverSha256:permit.previousAdapter.driverSha256,nodeSha256:config.nodeSha256,
      runSha256:config.runSha256,prepare:config.prepare,profile:config.profile,releaseFingerprint:config.releaseFingerprint,commit:config.commit})
    && originalMarker.accepted===true && originalMarker.action==='auto-on' && originalMarker.seq===permit.autoOn.seq
    && equal(originalMarker,previous.autoControl),'PREDECESSOR');
  if(priorPermit) {
    if(priorPermit.schemaVersion===CHECKPOINT_SUPERVISION_SCHEMA) validateCheckpointSupervisionPermit(priorPermit);
    else validateAutoSupervisionPermit(priorPermit);
    const priorMarker=priorPermit.autoOn;
    need(sameRef(previous.supervision,permit.priorSupervision) && previous.operationalContinuation===true
      && Buffer.isBuffer(priorPermitBytes) && sha(priorPermitBytes)===permit.priorSupervision.sha256
      && equal(JSON.parse(priorPermitBytes.toString('utf8')),priorPermit)
      && samePath(priorPermit.run,permit.run) && priorPermit.task===permit.task && priorPermit.epoch<permit.epoch
      && equal(priorPermit.currentAdapter,permit.previousAdapter) && equal(priorPermit.source,permit.source)
      && equal(priorPermit.budget,proof.beforeBudget) && equal(priorMarker,permit.autoOn)
      && equal(checkpointRetryPermissions(priorPermit),permit.retries),'PRIOR_HISTORY_NOT_REWRITTEN');
    // Reuse the exact old v1/v2 permission solely for its history checks; do not
    // make that history's budget equal the new public budget.
    priorRetrySet(priorPermit,current.requests,retryReplays);
  } else need(permit.priorSupervision===null && previous.supervision===undefined && previous.operationalContinuation!==true && retryReplays.length===0,'NO_HIDDEN_HISTORY');
  need(Array.isArray(chain),'CHAIN');
  const rel=path.relative(config.run,permit.checkpointProof.file).split(path.sep).join('/');
  const registered=chain.find(row=>row.kind==='recovery' && row.action===CHECKPOINT_REGISTRATION_ACTION && row.evidence?.[rel]===permit.checkpointProof.sha256);
  const auto=chain.find(row=>row.seq===permit.newAutoOn.seq && row.kind==='operator_input' && row.inputKind==='auto_on');
  need(registered && registered.seq===proof.afterHead.records+1 && registered.previousSha256===proof.afterHead.sha256 && digest(registered.sha256)
    && auto && auto.seq===registered.seq+1 && auto.previousSha256===registered.sha256 && digest(auto.sha256)
    && auto.control?.action==='auto-on' && auto.control.task===config.task && auto.control.accepted===true
    && auto.control.status>=200 && auto.control.status<300 && auto.control.method==='POST'
    && auto.control.path===`/api/v4/lightweight/tasks/${config.task}/auto` && equal(auto.control.body,{enabled:true})
    && auto.control.releaseHeader===config.releaseFingerprint && equal(auto.control.operatorEvents,[])
    && /^control-intents\/intent-[A-Za-z0-9_.-]+\.json$/.test(auto.control.intent ?? '') && digest(auto.evidence?.[auto.control.intent])
    && !auto.control.operatorEventMissing && newMarker.accepted===true && newMarker.action==='auto-on' && newMarker.seq===auto.seq
    && equal(permit.head,{records:auto.seq,sha256:auto.sha256,runSha256:config.runSha256}) && equal(current.head,permit.head),'NEW_PUBLIC_AUTO_ON');
  need(current.epoch===config.epoch-1 && equal(current.source,permit.source) && equal(current.budget,permit.budget)
    && equal(current.deliveredPrefix,proof.deliveredPrefix) && current.stageId===proof.stageId && current.openCallId===proof.currentAppCall.callId
    && current.currentStatus==='sent' && proof.currentAppCall.status==='sent' && equal(current.currentAppCall,proof.currentAppCall)
    && current.machineKind==='executing' && current.activity==='model_call' && current.auto===true && current.controlRequest==='none'
    && !current.stop && !current.lock && !current.intents && !current.stopped && !current.historyFailure
    && current.requests.every(row=>row.state==='audited'||row.state==='queued' && row.claims===0)
    && current.requests.filter(row=>row.state==='queued').length<=1,'CURRENT_AUTHOR_BOUNDARY');
  return {previous,passedUnattended:false,operationalContinuation:true,strictHistoricalVerdictsChanged:false,
    originalNativeQualificationRepeated:false,firstNewAuthorAdmissionRequired:true,newAutoControl:newMarker};
}

export const CHECKPOINT_CAPTURE_SCHEMA = 'lightweight-codex-checkpoint-capture-v1';
export const CHECKPOINT_RECORD_SCHEMA = 'lightweight-codex-checkpoint-transition-v1';
export const CHECKPOINT_BEFORE_KEYS = Object.freeze(['beforeControl','beforeState','beforeIdentity','beforeHistory','beforeRuntime','beforeInventory','beforeBudget','beforeRunConfig',
  'originalControl','firstCaptureProof','firstBinding','firstRequest','firstInputs','firstMeta','checkpointReport','authority']);
const relativeKey = (run,file) => path.relative(run,file).split(path.sep).join('/');
const jsonBytes = value => Buffer.from(JSON.stringify(value,null,2)+'\n');
async function plainRoot(root) {
  const info=await fs.lstat(root);need(info.isDirectory() && !info.isSymbolicLink() && samePath(await fs.realpath(root),root),'ROOT_REDIRECTED');
}
async function scopedRegular(root,file) {
  need(within(root,file),'FILE_SCOPE');await plainRoot(root);
  let parent=path.dirname(file);
  while(!samePath(parent,root)){await plainRoot(parent);parent=path.dirname(parent);}
  return readRegular(file);
}
function scopeShape(run,scope) {
  need(exact(scope,['instance','run','relay','taskId','predecessor','evidenceDirectory','beforeHead','firstBindingReference','priorSupervision','stageIds'])
    && samePath(scope.run,run.dir) && samePath(scope.instance,path.resolve(run.config.tasksRoot,'../../..'))
    && samePath(scope.relay,run.config.relayRuntime) && taskId(scope.taskId) && reference(scope.predecessor) && reference(scope.firstBindingReference)
    && within(path.join(run.dir,'checkpoints'),scope.evidenceDirectory) && head(scope.beforeHead) && scope.beforeHead.runSha256===run.runSha256
    && Array.isArray(scope.stageIds) && scope.stageIds.length===25 && new Set(scope.stageIds).size===25
    && (scope.priorSupervision===null || reference(scope.priorSupervision)),'CAPTURE_SCOPE');
}
async function loadFileMap(run,record,keys) {
  need(exact(record.files,keys),'FILES');const bytes={};
  for(const key of keys){const ref=record.files[key];need(exact(ref,['file','bytes','sha256']) && Number.isSafeInteger(ref.bytes) && ref.bytes>=0 && ref.bytes<=16*1024*1024
    && digest(ref.sha256) && typeof ref.file==='string' && !path.isAbsolute(ref.file) && !ref.file.split(/[\\/]/).includes('..'),'FILE_REFERENCE');
    const file=path.join(run.dir,...ref.file.split('/'));
    need(within(record.scope.evidenceDirectory,file),'FILE_REFERENCE');bytes[key]=await scopedRegular(run.dir,file);
    need(bytes[key].length===ref.bytes && sha(bytes[key])===ref.sha256,'FILE_CHANGED');
  }return bytes;
}
async function loadManifest(run,ref,schema) {
  need(reference(ref) && within(path.join(run.dir,'checkpoints'),ref.file),'MANIFEST_SCOPE');
  const raw=await scopedRegular(run.dir,ref.file);need(raw.length<=16*1024*1024 && sha(raw)===ref.sha256,'MANIFEST_CHANGED');
  const record=parse(raw);need(record.schemaVersion===schema,'MANIFEST_SCHEMA');scopeShape(run,record.scope);
  return {raw,record};
}
function evidenceKeys(run,reference,record) {return [relativeKey(run.dir,reference.file),...Object.values(record.files).map(ref=>ref.file)];}
async function firstReplay(run,scope,bytes) {
  const named=await scopedRegular(run.dir,scope.firstBindingReference.file);
  need(named.equals(bytes.firstBinding) && sha(named)===scope.firstBindingReference.sha256,'ORIGINAL_FIRST_FILE');
  need((await readRegular(scope.predecessor.file)).equals(bytes.checkpointReport),'ORIGINAL_STOPPED_FILE');
  const original=parse(named),prepared=parse(await readRegular(path.join(scope.instance,'.lightweight-instance/blind-prepare-record.json')));
  const {replayCodexFirstCallBinding}=await import('./codexStageBinding.mjs');
  const replay=await replayCodexFirstCallBinding({prepared,taskId:scope.taskId,firstCall:original.first,
    stageVerification:original.codexStageBinding?.stageVerification,historicalBinding:{raw:named,reference:scope.firstBindingReference,chain:run.chain}});
  need(replay.passed===true && replay.replayScope==='historical-bound-first-call','HISTORICAL_FIRST');
  return replay;
}
function captureChecks(scope,bytes) {
  const c=parse(bytes.beforeControl),s=parse(bytes.beforeState),hist=parse(bytes.beforeHistory),inv=parse(bytes.beforeInventory),status=parse(bytes.beforeBudget),previous=parse(bytes.checkpointReport);
  need(c.schemaVersion===1 && c.auto===true && c.request==='none' && Number.isSafeInteger(c.requestLimit) && c.requestLimit>=0
    && s.machine?.kind==='technical_pause' && s.machine.cause==='hard_budget' && equal(s.machine.exits,['adjust_budget'])
    && status.requests?.limit===c.requestLimit && status.requests.applies===true && status.requests.reached===true && status.requests.used===hist.counters?.engineSent
    && hist.calls?.length===hist.counters.engineSent && status.requests.knownUsed===status.requests.used,'BEFORE_HARD_BUDGET');
  history(hist);const taskRoot=path.join(scope.instance,'app-data/lightweight/tasks',scope.taskId);
  inventory(inv,{taskRoot,run:scope.run,relay:scope.relay,calls:hist.calls,pointer:s.openCall});
  need(previous.kind==='stopped' && previous.task===scope.taskId && previous.passedUnattended===false
    && sha(bytes.checkpointReport)===scope.predecessor.sha256 && (!s.openCall
      ? previous.errorCode==='AUTO_CODEX_TECHNICAL_PAUSE'
      : previous.errorCode==='AUTO_CODEX_SAMPLE_INTERRUPTED' && equal(previous.finalBoundary,{unreadable:true}) && samePath(previous.errorPath,path.join(taskRoot,'control.json'))),'BEFORE_STOPPED_REPORT');
}
/** Called under the harness lock before any public budget control. It records
 * historical evidence only; no app file or control is written by this replay. */
export async function replayCodexCheckpointCapture({run,reference:ref,requireRegistration=false}) {
  const {record}=await loadManifest(run,ref,CHECKPOINT_CAPTURE_SCHEMA),bytes=await loadFileMap(run,record,CHECKPOINT_BEFORE_KEYS);
  captureChecks(record.scope,bytes);await firstReplay(run,record.scope,bytes);
  const key=relativeKey(run.dir,ref.file),registered=run.chain.find(row=>row.kind==='recovery' && row.action===CHECKPOINT_CAPTURE_ACTION && row.evidence?.[key]===ref.sha256);
  if(requireRegistration) need(registered,'CAPTURE_NOT_REGISTERED');
  else {
    need(run.chain.length===record.scope.beforeHead.records && run.lastSha256===record.scope.beforeHead.sha256,'CAPTURE_HEAD_CHANGED');
    const taskRoot=path.join(record.scope.instance,'app-data/lightweight/tasks',record.scope.taskId);
    for(const [key,file]of[['beforeControl','control.json'],['beforeState','run/state.json'],['beforeIdentity','task.json']])
      need((await scopedRegular(taskRoot,path.join(taskRoot,...file.split('/')))).equals(bytes[key]),'BEFORE_LIVE_CHANGED');
  }
  if(registered) need(registered.seq===record.scope.beforeHead.records+1 && registered.previousSha256===record.scope.beforeHead.sha256,'CAPTURE_CHAIN_CHANGED');
  return {qualified:true,qualificationScope:'engineering-checkpoint-evidence-only',capture:{head:record.scope.beforeHead},reference:ref,record,bytes,registered,
    evidenceKeys:evidenceKeys(run,ref,record),passedUnattended:false,modelCalled:false};
}
/** A complete transition is rederived from exclusive copies, not a stored
 * "passed" boolean. Registration never changes an original strict verdict. */
export async function replayCodexCheckpointTransition({run,reference:ref,requireRegistration=true}) {
  const {raw:recordRaw,record}=await loadManifest(run,ref,CHECKPOINT_RECORD_SCHEMA);
  need(reference(record.capture) && head(record.afterHead),'TRANSITION_RECORD');
  const capture=await replayCodexCheckpointCapture({run,reference:record.capture,requireRegistration:true});
  const bytes=await loadFileMap(run,record,HARD_BYTE_KEYS);
  for(const key of CHECKPOINT_BEFORE_KEYS) need(bytes[key].equals(capture.bytes[key]),'CAPTURE_PREFIX_CHANGED');
  const anchor=capture.registered;
  need(record.scope.beforeHead.records===anchor.seq && record.scope.beforeHead.sha256===anchor.sha256
    && equal(Object.fromEntries(Object.entries(record.scope).filter(([k])=>k!=='beforeHead')),Object.fromEntries(Object.entries(capture.record.scope).filter(([k])=>k!=='beforeHead'))),'CAPTURE_BOUNDARY_CHANGED');
  const options={...record.scope,expectedTaskId:record.scope.taskId,bytes,stageIds:record.scope.stageIds,afterHead:record.afterHead};
  const proof=hardBudgetCheckpointDraft(options);need(equal(record.proof,proof),'PROOF_NOT_REDERIVED');
  const tail=run.chain.filter(row=>row.seq>proof.beforeHead.records && row.seq<=proof.afterHead.records);
  need(equal(tail,parse(bytes.chain)),'PUBLIC_CHAIN_CHANGED');
  const key=relativeKey(run.dir,ref.file),registered=run.chain.find(row=>row.kind==='recovery' && row.action===CHECKPOINT_REGISTRATION_ACTION && row.evidence?.[key]===ref.sha256);
  if(requireRegistration) need(registered,'TRANSITION_NOT_REGISTERED');
  else {
    need(run.chain.length===proof.afterHead.records && run.lastSha256===proof.afterHead.sha256,'TRANSITION_HEAD_CHANGED');
    const taskRoot=path.join(proof.instance,'app-data/lightweight/tasks',proof.taskId);
    for(const [key,file]of[['afterControl','control.json'],['afterState','run/state.json'],['afterIdentity','task.json'],['newRequest',`calls/${proof.currentAppCall.callId}/request.md`],
      ['newInputs',`calls/${proof.currentAppCall.callId}/inputs.json`],['newMeta',`calls/${proof.currentAppCall.callId}/meta.json`],['newTimer',`service/timers/${proof.currentAppCall.callId}.json`]]) {
      if(key==='newTimer' && proof.currentAppCall.status==='prepared') continue;
      need((await scopedRegular(taskRoot,path.join(taskRoot,...file.split('/')))).equals(bytes[key]),'AFTER_LIVE_CHANGED');
    }
  }
  return {qualified:true,qualificationScope:'engineering-checkpoint-evidence-only',reference:ref,record,recordRaw,proof,options,registered,
    evidenceKeys:[...new Set([...evidenceKeys(run,ref,record),...capture.evidenceKeys])],passedUnattended:false,modelCalled:false};
}

async function optionalBytes(root,file) {try{return await scopedRegular(root,file);}catch(error){if(error.code==='ENOENT')return null;throw error;}}
/** Exact named namespace only. This never searches an account/session directory. */
async function collectHistory(run,scope,currentId=null) {
  const root=path.join(scope.instance,'app-data/lightweight/tasks',scope.taskId),calls=[],executions=[];
  await plainRoot(root);
  const names=(await fs.readdir(path.join(root,'calls'))).sort();need(names.every(callId),'CALL_NAMESPACE');
  for(const id of names){const metaRaw=await scopedRegular(root,path.join(root,'calls',id,'meta.json')),meta=parse(metaRaw);
    need(meta.callId===id && ['received',...(id===currentId?['prepared','sent']:[])].includes(meta.status),'CALL_NOT_TERMINAL');
    const files={meta:sha(metaRaw)};
    for(const [k,file]of[['request',`calls/${id}/request.md`],['inputs',`calls/${id}/inputs.json`],['answer',`calls/${id}/answer.txt`],['timer',`service/timers/${id}.json`]]){
      const b=await optionalBytes(root,path.join(root,...file.split('/')));files[k]=b?sha(b):null;
    }calls.push({callId:id,status:meta.status,files});
  }
  const execRoot=path.join(root,'run/executions'),execNames=await fs.readdir(execRoot).catch(e=>{if(e.code==='ENOENT')return[];throw e;});
  for(const id of execNames.sort()){need(/^[A-Za-z0-9_.-]+$/.test(id),'EXEC_NAMESPACE');const raw=await scopedRegular(root,path.join(execRoot,id,'record.json')),record=parse(raw);
    need(record.execId===id && isRetainedPythonTerminalStatus(record.status),'EXECUTION_ACTIVE');
    executions.push({execId:id,status:record.status,recordSha256:sha(raw)});
  }
  // Reservation count is scoped harness evidence, not an account bill/qualification count.
  const reservations=[];let retryReservations=0;
  for(const item of run.requests.values()){
    const id=parse(await scopedRegular(run.dir,path.join(run.dir,'state',item.label,'identity.json'))).engine?.callId;
    need(callId(id),'HARNESS_IDENTITY');
    if(await optionalBytes(run.dir,path.join(run.dir,'state',item.label,'codex.launch.claim.json')))reservations.push(id);
    if(await optionalBytes(run.dir,path.join(run.dir,'state',item.label,'codex.provider-busy.retry.json')))retryReservations++;
  }
  return {calls,executions,counters:{engineSent:calls.filter(row=>row.status==='received'||row.status==='sent').length,
    received:calls.filter(row=>row.status==='received').length,executions:executions.length,nativeAuthorReservations:reservations.length+retryReservations}};
}
async function collectInventory(run,scope,state,history,current=null) {
  const taskRoot=path.join(scope.instance,'app-data/lightweight/tasks',scope.taskId),harness=[],reserved=[],relayCalls=[];
  for(const item of run.requests.values()){
    const identity=parse(await scopedRegular(run.dir,path.join(run.dir,'state',item.label,'identity.json')));harness.push(identity.engine.callId);
    if(await optionalBytes(run.dir,path.join(run.dir,'state',item.label,'codex.launch.claim.json')))reserved.push(identity.engine.callId);
  }
  // Relay public request records only, at explicitly configured runtime roots.
  for(const directory of ['inbox','done']){
    const base=path.join(scope.relay,directory),names=await fs.readdir(base).catch(e=>{if(e.code==='ENOENT')return[];throw e;});
    for(const name of names.filter(n=>/^req-.*\.json$/.test(n))){const record=parse(await scopedRegular(scope.relay,path.join(base,name)));
      const text=record.request?.messages?.[0]?.content;need(typeof text==='string','RELAY_REQUEST');
      const requestSha=sha(Buffer.from(text,'utf8'));
      const found=history.calls.filter(row=>row.files.request===requestSha);need(found.length===1,'RELAY_REQUEST_UNBOUND');relayCalls.push(found[0].callId);
    }
  }
  const pointer=current ?? state.openCall,unprepared=[];
  for(const row of hardCheckpointAbsentFiles(pointer)){const b=await optionalBytes(taskRoot,path.join(taskRoot,...row.file.split('/')));unprepared.push({...row,exists:b!==null});}
  const roots={};for(const [kind,root]of[['task',taskRoot],['harness',run.dir],['relay',scope.relay]]){await plainRoot(root);roots[kind]={path:root,canonicalPath:await fs.realpath(root),plain:true};}
  return {schemaVersion:'lightweight-hard-checkpoint-inventory-v1',physicalRoots:roots,callIds:history.calls.map(row=>row.callId),harnessCallIds:harness.sort(),
    relayCallIds:[...new Set(relayCalls)].sort(),reservedCallIds:reserved.sort(),activeCallIds:current?[current.callId]:[],activeExecutionIds:[],unprepared};
}
async function frozenBudget(scope,control,state) {
  const moduleRoot=path.join(scope.instance,'server/dist/lightweight');
  const [{FileRunStore},{readUsage,budgetStatus,NO_DECLARED_PRICES}]=await Promise.all(['store.js','budget.js'].map(n=>import(pathToFileURL(path.join(moduleRoot,n)).href)));
  const store=new FileRunStore(path.join(scope.instance,'app-data/lightweight/tasks',scope.taskId),{beforeWrite(){need(false,'FROZEN_STORE_MUTATION');}});
  const definition=parse(await readRegular(path.join(scope.instance,'shared/lightweight-flow/definition.json')));
  return budgetStatus({control,usage:await readUsage(store,NO_DECLARED_PRICES),stageId:state.position.stageId,releaseStages:definition.runtimeDefaults.budget.reserveReleaseStages,at:new Date().toISOString()});
}
async function collectRuntime(run,scope,state,identityRaw,captureRaw) {
  const capture=parse(captureRaw),profileRaw=await readRegular(run.config.codexProfile.file),profile=parse(profileRaw);
  need(sha(profileRaw)===run.config.codexProfile.sha256,'PROFILE');
  const taskRoot=path.join(scope.instance,'app-data/lightweight/tasks',scope.taskId);
  const source={kind:state.position.inherited?.length?'linked':'fresh',inheritedPrefix:state.position.inherited ?? [],identitySha256:sha(identityRaw)};
  if(source.kind==='linked'){source.linkIntentSha256=sha(await scopedRegular(taskRoot,path.join(taskRoot,'run/link-intent.json')));
    source.inheritanceSha256=sha(await scopedRegular(taskRoot,path.join(taskRoot,'inherited/inheritance.json')));}
  const {loadCodexDirectInstruction}=await import('./codexDirectInput.mjs'),instruction=await loadCodexDirectInstruction();
  need(instruction.sha256===run.config.instruction.sha256,'INSTRUCTION');
  return {source,deployedRelease:capture.source.release,modelId:run.config.relayModel,profileSha256:sha(profileRaw),
    executableSha256:sha(await readRegular(profile.executable)),instructionSha256:instruction.sha256,toolLimitsSha256:sha(jsonBytes(capture.capture.toolLimits)),
    callTimeoutMs:5400000,inputLimitTokens:profile.planningInputTokens,planningReserveTokens:profile.planningReserve};
}
async function writeMaps(run,scope,bytes,prefix,existing={}) {
  const files={...existing};
  for(const [key,b]of Object.entries(bytes)){const file=path.join(scope.evidenceDirectory,`${prefix}-${key}.${['firstRequest','newRequest'].includes(key)?'txt':'json'}`);
    await fs.writeFile(file,b,{flag:'wx'});files[key]={file:relativeKey(run.dir,file),...pin(b)};
  }return files;
}
/** Explicit operator preparation only. Calling this creates exclusive evidence
 * files under the blind run, never a task, control, call, tool or Native launch. */
export async function collectCodexCheckpointBefore({run,task,predecessor,firstBindingReference,priorSupervision=null,requestLimitAfter,name}) {
  need(taskId(task) && /^[a-z0-9][a-z0-9-]{0,63}$/.test(name ?? '') && reference(predecessor) && reference(firstBindingReference),'COLLECT_OPTIONS');
  const instance=path.resolve(run.config.tasksRoot,'../../..'),taskRoot=path.join(run.config.tasksRoot,task),evidenceDirectory=path.join(run.dir,'checkpoints',name);
  await plainRoot(run.dir);await plainRoot(instance);await plainRoot(taskRoot);
  const definition=parse(await readRegular(path.join(instance,'shared/lightweight-flow/definition.json')));
  const scope={instance,run:run.dir,relay:run.config.relayRuntime,taskId:task,predecessor,evidenceDirectory,
    beforeHead:{records:run.chain.length,sha256:run.lastSha256,runSha256:run.runSha256},firstBindingReference,priorSupervision,stageIds:definition.stages};scopeShape(run,scope);
  const beforeControl=await scopedRegular(taskRoot,path.join(taskRoot,'control.json')),beforeState=await scopedRegular(taskRoot,path.join(taskRoot,'run/state.json')),
    beforeIdentity=await scopedRegular(taskRoot,path.join(taskRoot,'task.json')),ctl=parse(beforeControl),state=parse(beforeState);
  need(Number.isSafeInteger(requestLimitAfter) && requestLimitAfter>ctl.requestLimit,'REQUEST_ALLOWANCE');
  const firstBinding=await scopedRegular(run.dir,firstBindingReference.file),first=parse(firstBinding),proofRef=first.codexStageBinding.captureProof;
  const firstCaptureProof=await readRegular(proofRef.file);need(sha(firstCaptureProof)===proofRef.sha256,'FIRST_CAPTURE');
  const capture=parse(firstCaptureProof),originalControl=await readRegular(path.join(path.dirname(proofRef.file),capture.source.control.captureFile));
  const firstCall=first.first.callId,firstRequest=await scopedRegular(taskRoot,path.join(taskRoot,'calls',firstCall,'request.md')),
    firstInputs=await scopedRegular(taskRoot,path.join(taskRoot,'calls',firstCall,'inputs.json')),firstMeta=await scopedRegular(taskRoot,path.join(taskRoot,'calls',firstCall,'meta.json'));
  const runtime=await collectRuntime(run,scope,state,beforeIdentity,firstCaptureProof);
  const hist=await collectHistory(run,scope),inv=await collectInventory(run,scope,state,hist);
  const bytes={beforeControl,beforeState,beforeIdentity,beforeHistory:jsonBytes(hist),beforeRuntime:jsonBytes(runtime),beforeInventory:jsonBytes(inv),
    beforeBudget:jsonBytes(await frozenBudget(scope,ctl,state)),beforeRunConfig:(await optionalBytes(taskRoot,path.join(taskRoot,'service/run-config.json')))??jsonBytes(null),
    originalControl,firstCaptureProof,firstBinding,firstRequest,firstInputs,firstMeta,checkpointReport:await readRegular(predecessor.file),
    authority:jsonBytes({schemaVersion:HARD_CHECKPOINT_AUTHORITY_SCHEMA,taskId:task,reason:'hard-request-budget',requestLimitAfter,stopAfterStageIdAfter:ctl.stopAfterStageId,
      maxTransitions:1,authorMutationAuthorized:false,deadlineMutationAuthorized:false,counterResetAuthorized:false})};
  captureChecks(scope,bytes);await firstReplay(run,scope,bytes);
  need((await scopedRegular(taskRoot,path.join(taskRoot,'control.json'))).equals(beforeControl) && (await scopedRegular(taskRoot,path.join(taskRoot,'run/state.json'))).equals(beforeState),'COLLECT_CHANGED');
  const parent=path.join(run.dir,'checkpoints');await fs.mkdir(parent,{recursive:true});await plainRoot(parent);await fs.mkdir(evidenceDirectory);
  const files=await writeMaps(run,scope,bytes,'before'),record={schemaVersion:CHECKPOINT_CAPTURE_SCHEMA,scope,files};
  const file=path.join(evidenceDirectory,'capture.json'),raw=jsonBytes(record);await fs.writeFile(file,raw,{flag:'wx'});
  return {reference:{file,sha256:sha(raw)},evidenceDirectory,modelCalled:false,appWritten:false,passedUnattended:false};
}
export async function collectCodexCheckpointHeld({run,captureReference}) {
  const captured=await replayCodexCheckpointCapture({run,reference:captureReference,requireRegistration:true}),scope=captured.record.scope;
  const taskRoot=path.join(scope.instance,'app-data/lightweight/tasks',scope.taskId),state=await scopedRegular(taskRoot,path.join(taskRoot,'run/state.json')),
    control=await scopedRegular(taskRoot,path.join(taskRoot,'control.json')),hist=await collectHistory(run,scope),inv=await collectInventory(run,scope,parse(state),hist);
  need(state.equals(captured.bytes.beforeState) && equal(hist,parse(captured.bytes.beforeHistory)) && equal(inv,parse(captured.bytes.beforeInventory))
    && parse(control).auto===false && equal(normalized(parse(control)),normalized(parse(captured.bytes.beforeControl))),'HELD_NOT_EXACT');
  const files=await writeMaps(run,scope,{heldState:state,heldControl:control,heldInventory:jsonBytes(inv)},'held');
  const file=path.join(scope.evidenceDirectory,'held.json'),raw=jsonBytes({schemaVersion:'lightweight-codex-checkpoint-held-v1',scope,files,capture:captureReference});
  await fs.writeFile(file,raw,{flag:'wx'});return {reference:{file,sha256:sha(raw)},modelCalled:false,appWritten:false};
}
export async function collectCodexCheckpointAfter({run,captureReference,heldReference}) {
  const capture=await replayCodexCheckpointCapture({run,reference:captureReference,requireRegistration:true}),original=capture.record.scope;
  const {record:held}=await loadManifest(run,heldReference,'lightweight-codex-checkpoint-held-v1');need(sameRef(held.capture,captureReference),'HELD_CAPTURE');
  const heldBytes=await loadFileMap(run,held,['heldControl','heldState','heldInventory']);
  const scope={...original,beforeHead:{records:capture.registered.seq,sha256:capture.registered.sha256,runSha256:run.runSha256}};
  const taskRoot=path.join(scope.instance,'app-data/lightweight/tasks',scope.taskId),afterState=await scopedRegular(taskRoot,path.join(taskRoot,'run/state.json')),
    afterControl=await scopedRegular(taskRoot,path.join(taskRoot,'control.json')),state=parse(afterState),control=parse(afterControl),id=state.openCall?.callId;need(callId(id),'NEW_CALL');
  const newMeta=await scopedRegular(taskRoot,path.join(taskRoot,'calls',id,'meta.json')),meta=parse(newMeta),hist=await collectHistory(run,scope,id),inv=await collectInventory(run,scope,state,hist,meta);
  const newRequest=await scopedRegular(taskRoot,path.join(taskRoot,'calls',id,'request.md')),newInputs=await scopedRegular(taskRoot,path.join(taskRoot,'calls',id,'inputs.json'));
  let newRelay=null;
  if(meta.status==='sent')for(const name of await fs.readdir(path.join(scope.relay,'inbox'))){if(!/^req-.*\.json$/.test(name))continue;
    const raw=await scopedRegular(scope.relay,path.join(scope.relay,'inbox',name)),record=parse(raw);
    if(typeof record.request?.messages?.[0]?.content==='string' && Buffer.from(record.request.messages[0].content,'utf8').equals(newRequest)){
      need(newRelay===null,'MULTIPLE_NEW_RELAY');newRelay=raw;
    }}
  const afterHead={records:run.chain.length,sha256:run.lastSha256,runSha256:run.runSha256},tail=run.chain.filter(row=>row.seq>scope.beforeHead.records);
  const afterIdentity=await scopedRegular(taskRoot,path.join(taskRoot,'task.json'));
  const additions={afterControl,afterState,afterIdentity,afterHistory:jsonBytes(hist),
    afterRuntime:jsonBytes(await collectRuntime(run,scope,state,afterIdentity,capture.bytes.firstCaptureProof)),afterInventory:jsonBytes(inv),afterBudget:jsonBytes(await frozenBudget(scope,control,state)),
    afterRunConfig:(await optionalBytes(taskRoot,path.join(taskRoot,'service/run-config.json')))??jsonBytes(null),newRequest,newInputs,newMeta,
    newTimer:(await optionalBytes(taskRoot,path.join(taskRoot,'service/timers',`${id}.json`)))??jsonBytes(null),newRelay:newRelay??jsonBytes(null),chain:jsonBytes(tail)};
  const bytes={...capture.bytes,...heldBytes,...additions},options={...scope,expectedTaskId:scope.taskId,stageIds:scope.stageIds,bytes,afterHead},proof=hardBudgetCheckpointDraft(options);
  const files=await writeMaps(run,scope,additions,'after',{...capture.record.files,...held.files});
  const record={schemaVersion:CHECKPOINT_RECORD_SCHEMA,scope,capture:captureReference,afterHead,files,proof},file=path.join(scope.evidenceDirectory,'proof.json'),raw=jsonBytes(record);
  await fs.writeFile(file,raw,{flag:'wx'});return {reference:{file,sha256:sha(raw)},proof,modelCalled:false,appWritten:false,passedUnattended:false};
}
export async function readCurrentCheckpointAppCall({run,checkpoint}) {
  const proof=checkpoint.proof,id=proof.currentAppCall.callId,root=path.join(proof.instance,'app-data/lightweight/tasks',proof.taskId),values={};
  for(const [key,file]of[['request',`calls/${id}/request.md`],['inputs',`calls/${id}/inputs.json`],['meta',`calls/${id}/meta.json`],['timer',`service/timers/${id}.json`]])
    values[key]=pin(await scopedRegular(root,path.join(root,...file.split('/'))));
  const expected=parse(await readRegular(path.join(run.dir,...checkpoint.record.files.newRelay.file.split('/'))));
  let relayBytes=null;
  for(const name of await fs.readdir(path.join(proof.relay,'inbox'))){if(!/^req-.*\.json$/.test(name))continue;
    const bytes=await scopedRegular(proof.relay,path.join(proof.relay,'inbox',name)),record=parse(bytes);
    if(record.id===expected.id){need(relayBytes===null,'CURRENT_RELAY_DUPLICATE');relayBytes=bytes;}}
  need(relayBytes,'CURRENT_RELAY_ABSENT');
  return {callId:id,status:parse(await scopedRegular(root,path.join(root,'calls',id,'meta.json'))).status,...values,relay:pin(relayBytes)};
}


