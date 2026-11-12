// Same-task engineering continuation only. No I/O on import, writes, controls,
// retries or launches. Only fresh internal stock replay may mint the witness.
import path from "node:path";
import { promises as fs } from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
import { ensure, samePath, sha256 } from "./common.mjs";
import { loadRun } from "./run.mjs";
import { ACTION, CLASSIFICATION, SCHEMA, RECORD_NAME, replayRejectedReconnectContinuation } from "./rejectedReconnectContinuation.mjs";
import { CODEX_STDOUT_RECONNECT_POLICY } from "./codexStdoutReconnect.mjs";
import { plainPathBatch } from "./plainPathBatch.mjs";
import { readRegularBound } from "./readRegularBound.mjs";

export const RECONNECT_AUTO_SUPERVISION_SCHEMA = "lightweight-auto-codex-reconnect-supervision-v1";
const owned = new WeakMap(), MAX_BYTES = 16 * 1024 * 1024;
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const exact = (v, keys) => object(v) && equal(Object.keys(v).sort(), [...keys].sort());
const digest = v => /^[a-f0-9]{64}$/.test(v ?? "");
const task = v => /^lw-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v ?? "");
const call = v => /^call-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v ?? "");
const req = v => /^req-\d{4,}$/.test(v ?? "");
const ref = v => exact(v, ["file", "sha256"]) && path.isAbsolute(v.file ?? "") && digest(v.sha256);
const sameRef = (a,b) => ref(a) && ref(b) && samePath(a.file,b.file) && a.sha256===b.sha256;
const adapter = v => exact(v,["fingerprint","driverSha256","nodeSha256"]) && Object.values(v).every(digest);
const head = v => exact(v,["records","sha256","runSha256"]) && Number.isSafeInteger(v.records) && v.records>0 && digest(v.sha256) && digest(v.runSha256);
const need = (v,code) => ensure(v,"CODEX_RECONNECT_AUTO_"+code,"The typed reconnect Auto boundary was refused. Preserve all original failures; never retry automatically.");
const parse = b => JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));
const budget = ctl => Object.fromEntries(Object.entries(ctl).filter(([k])=>!["auto","request","updatedAt"].includes(k)).sort(([a],[b])=>a<b?-1:a>b?1:0));
const actualHead = r => ({records:r.chain.length,sha256:r.lastSha256,runSha256:r.runSha256});
const marker = seq => ({action:"auto-on",seq,accepted:true});
const pins = (old,p) => ({...old,adapterFingerprint:p.currentAdapter.fingerprint,driverSha256:p.currentAdapter.driverSha256,nodeSha256:p.currentAdapter.nodeSha256});
const configPins = c => ({adapterFingerprint:c.adapterFingerprint,driverSha256:c.driverSha256,nodeSha256:c.nodeSha256,runSha256:c.runSha256,
  prepare:c.prepare,profile:c.profile,releaseFingerprint:c.releaseFingerprint,commit:c.commit});
const prefix = (a,b) => Array.isArray(a)&&Array.isArray(b)&&a.every((v,i)=>b[i]===v);
const oldAnswerAbsent = async (taskRoot,callId) => {
  try { await fs.lstat(path.join(taskRoot,"calls",callId,"answer.txt")); need(false,"OLD_ENGINE_ANSWER_PRESENT"); }
  catch(error) { if(error.code!=="ENOENT")throw error; }
};

export function validateCodexReconnectAutoPermit(v) {
  need(exact(v,["schemaVersion","kind","run","task","epoch","predecessor","previousAdapter","currentAdapter","head","source","budget","recovery","successor","autoOn","newAutoOn"])
    && v.schemaVersion===RECONNECT_AUTO_SUPERVISION_SCHEMA && v.kind==="rejected-reconnect-continuation" && path.isAbsolute(v.run??"") && task(v.task)
    && Number.isSafeInteger(v.epoch)&&v.epoch>1&&ref(v.predecessor)&&adapter(v.previousAdapter)&&adapter(v.currentAdapter)&&head(v.head)
    && exact(v.source,["kind","inheritedPrefix","identitySha256"])&&v.source.kind==="fresh"&&equal(v.source.inheritedPrefix,[])&&digest(v.source.identitySha256)
    && object(v.budget)&&!Object.keys(v.budget).some(k=>["auto","request","updatedAt"].includes(k))
    && exact(v.recovery,["req","proof"])&&req(v.recovery.req)&&ref(v.recovery.proof)
    && samePath(v.recovery.proof.file,path.join(v.run,"state",v.recovery.req,RECORD_NAME))
    && exact(v.successor,["req","callId"])&&req(v.successor.req)&&v.successor.req!==v.recovery.req&&call(v.successor.callId)
    && [v.autoOn,v.newAutoOn].every(x=>exact(x,["seq"])&&Number.isSafeInteger(x.seq)&&x.seq>0)
    && v.autoOn.seq<v.newAutoOn.seq&&v.head.records===v.newAutoOn.seq,"PERMIT_SHAPE");
  return v;
}

function reader() {
  const rows=[];
  const read=async(file,pin=null)=>{
    need(path.isAbsolute(file??""),"FILE_PATH");await plainPathBatch(file,{need:(v)=>need(v,"PATH_REDIRECTED"),samePath,message:"Pinned metadata must not redirect."});
    const before=await fs.lstat(file,{bigint:true});need(before.isFile()&&!before.isSymbolicLink()&&before.nlink===1n&&before.size>0n&&before.size<=BigInt(MAX_BYTES),"FILE_BOUND");
    const raw=await readRegularBound(file,before),after=await fs.lstat(file,{bigint:true});
    need(raw.length===Number(before.size)&&before.dev===after.dev&&before.ino===after.ino&&before.size===after.size&&before.mtimeNs===after.mtimeNs&&before.ctimeNs===after.ctimeNs
      && (!pin||sha256(raw)===pin.sha256&&(!Object.hasOwn(pin,"bytes")||raw.length===pin.bytes)),"FILE_PIN");
    rows.push({file,raw});return raw;
  };
  const fence=async()=>{for(const row of [...rows])need((await read(row.file)).equals(row.raw),"FILE_CHANGED");};
  return {read,fence};
}
export async function readCodexReconnectAutoPermitReference(reference) {
  need(ref(reference),"PERMIT_REFERENCE");const r=reader(),raw=await r.read(reference.file,reference);await r.fence();return validateCodexReconnectAutoPermit(parse(raw));
}

function derive({reference,permitRaw,previousRaw,replay,chain,oldMeta,oldTimer,successorIdentity,baselineControl,liveControl,taskIdentity,state,stageOrder,observedHead}) {
  need(ref(reference)&&Buffer.isBuffer(permitRaw)&&sha256(permitRaw)===reference.sha256&&Buffer.isBuffer(previousRaw),"DOCUMENT_PIN");
  const p=validateCodexReconnectAutoPermit(parse(permitRaw)),previous=parse(previousRaw),proof=replay?.proof,record=replay?.record;
  need(sha256(previousRaw)===p.predecessor.sha256&&Array.isArray(chain)&&head(observedHead)&&observedHead.runSha256===p.head.runSha256,"PREDECESSOR_PIN");
  need(replay?.qualified===true&&replay.eligibleContinuationOnly===true&&replay.passedUnattended===false&&replay.authorMutationAuthorized===false&&replay.strictAcceptance===false
    && replay.classification===CLASSIFICATION&&replay.label===p.recovery.req&&replay.recordRef?.sha256===p.recovery.proof.sha256
    && samePath(replay.recordRef?.file??"",p.recovery.proof.file)&&record?.schemaVersion===SCHEMA&&record.label===p.recovery.req
    && record.passedUnattended===false&&record.authorMutationAuthorized===false&&record.strictAcceptance===false
    && proof?.classification===CLASSIFICATION&&proof.originalStrictPassed===false&&proof.completedRejectedAuthor===true
    && proof.reconnectDiagnosticsOnly===true&&proof.stdoutReconnectPolicy===CODEX_STDOUT_RECONNECT_POLICY&&proof.fullPacketMechanics===true&&proof.normalExitCleanupConfirmed===true
    && proof.oldAuthorNeverRepublishedOrReused===true&&proof.noOldAnswerExtractionOrPublication===true,"REGISTERED_PROOF");
  const cont=proof.continuation;
  need(cont?.eligible===true&&cont.pending===null&&cont.resume&&cont.exit&&cont.successor&&cont.intake&&cont.autoOn
    && cont.successor.callId===p.successor.callId&&cont.intake.label===p.successor.req&&cont.autoOn.seq===p.newAutoOn.seq
    && proof.engineCall?.taskId===p.task&&call(proof.engineCall.callId)&&proof.engineCall.callId!==p.successor.callId
    && proof.engineCall.status==="sent_after_stop"&&proof.profileRef?.sha256===previous.pins?.profile?.sha256
    && samePath(proof.profileRef?.file??"",previous.pins?.profile?.file??""),"PROOF_SCOPE");
  const rowAt=seq=>{const a=chain.filter(x=>x.seq===seq);need(a.length===1&&digest(a[0].sha256),"CHAIN_ROW");return a[0];};
  const original=rowAt(p.autoOn.seq),on=rowAt(p.newAutoOn.seq),registered=chain.filter(x=>x.req===p.recovery.req&&x.action===ACTION);
  need(registered.length===1&&registered[0].kind==="recovery"&&equal(replay.registered,{seq:registered[0].seq,chainSha256:registered[0].sha256})&&registered[0].continuation?.sha256===p.recovery.proof.sha256
    && registered[0].continuation.file===`state/${p.recovery.req}/${RECORD_NAME}`&&registered[0].evidence?.[registered[0].continuation.file]===p.recovery.proof.sha256
    && registered[0].seq===record.historyPrefix?.count+1&&registered[0].previousSha256===record.historyPrefix?.lastSha256,"PROOF_REGISTRATION");
  const close=rowAt(replay.originalClose?.seq),stop=rowAt(proof.stop?.seq);
  need(stop.sha256===proof.stop.chainSha256&&close.sha256===replay.originalClose.chainSha256&&close.req===p.recovery.req&&close.to==="closed"
    && stop.seq<registered[0].seq&&registered[0].seq<close.seq&&close.seq<cont.resume.seq&&cont.resume.seq<cont.exit.seq
    && cont.exit.seq<cont.intake.seq&&cont.intake.seq<on.seq,"CONTROL_SEQUENCE");
  for(const a of [original,on])need(a.kind==="operator_input"&&a.inputKind==="auto_on"&&a.control?.action==="auto-on"&&a.control.task===p.task&&a.control.accepted===true
    && a.control.method==="POST"&&a.control.path===`/api/v4/lightweight/tasks/${p.task}/auto`&&a.control.status>=200&&a.control.status<300
    && equal(a.control.body,{enabled:true})&&equal(a.control.operatorEvents,[])&&!a.control.operatorEventMissing&&a.control.releaseHeader===previous.pins?.releaseFingerprint
    && /^control-intents\/intent-[A-Za-z0-9_.-]+\.json$/.test(a.control.intent??"")&&digest(a.evidence?.[a.control.intent]),"PUBLIC_AUTO_ON");
  need(on.sha256===p.head.sha256&&on.sha256===cont.autoOn.chainSha256&&observedHead.records>=on.seq&&chain.at(-1)?.seq===observedHead.records
    && chain.at(-1)?.sha256===observedHead.sha256&&chain.every(x=>x.seq<=on.seq||x.kind!=="operator_input"),"BIRTH_HEAD_OR_LATER_CONTROL");
  need(previous.schemaVersion==="lightweight-auto-codex-v1"&&previous.kind==="stopped"&&previous.errorCode==="AUTO_CODEX_AUTHOR_FAILED_OR_INTERRUPTED"
    && previous.task===p.task&&previous.epoch===p.epoch-1&&previous.passedUnattended===false&&previous.supervision===undefined&&previous.operationalContinuation!==true
    && samePath(p.predecessor.file,path.join(p.run,"auto-codex",`${previous.operationId}.json`))&&p.previousAdapter.nodeSha256===p.currentAdapter.nodeSha256
    && previous.checkpointAutoControl===undefined&&previous.savedBoundaryAutoControl===undefined&&previous.reconnectAutoControl===undefined
    && equal(previous.autoControl,marker(p.autoOn.seq))&&equal(p.previousAdapter,{fingerprint:previous.pins?.adapterFingerprint,driverSha256:previous.pins?.driverSha256,nodeSha256:previous.pins?.nodeSha256})
    && previous.pins.runSha256===p.head.runSha256&&previous.finalBoundary?.openCallId===proof.engineCall.callId
    && equal(previous.finalBoundary.source,p.source)&&equal(previous.finalBoundary.budget,p.budget)
    && previous.finalBoundary.head?.runSha256===p.head.runSha256&&previous.finalBoundary.head.records<stop.seq
    && rowAt(previous.finalBoundary.head.records).sha256===previous.finalBoundary.head.sha256
    && previous.finalBoundary.requests?.some(x=>x.label===p.recovery.req&&x.state==="dispatched"&&x.claims===1),"ORIGINAL_STOPPED_REPORT");
  need(equal(budget(baselineControl),p.budget)&&equal(budget(liveControl),p.budget)&&liveControl.auto===true&&liveControl.request==="none"
    && p.budget.requestLimit===80&&p.budget.roundCap===8&&p.budget.stopAfterStageId===null
    && taskIdentity.taskId===p.task&&!taskIdentity.linkedFrom
    && taskIdentity.createdReleaseFingerprint===previous.pins.releaseFingerprint&&proof.taskIdentityRef?.sha256===p.source.identitySha256
    && state.requestShape==="full"&&state.identityUnverifiedAccepted===false&&equal(state.position?.inherited??[],[])
    && Array.isArray(stageOrder)&&stageOrder.length===25&&new Set(stageOrder).size===25&&prefix(state.position?.delivered,stageOrder)
    && prefix(proof.deliveredPrefix?.stages,state.position.delivered)&&equal(previous.finalBoundary.deliveredPrefix,proof.deliveredPrefix.stages),"SOURCE_BUDGET_PREFIX");
  need(oldMeta.callId===proof.engineCall.callId&&oldMeta.stageId===proof.engineCall.stageId&&oldMeta.status==="sent_after_stop"
    && oldMeta.resolution?.exit==="retry_after_check"&&!oldMeta.receipt&&!oldMeta.notSent&&!oldMeta.partialAnswerPath
    && oldTimer?.schemaVersion===1&&oldTimer.callId===oldMeta.callId&&oldTimer.timeoutMs===90*60_000&&equal(oldTimer.extensions,[])
    && typeof oldTimer.ended==="string"&&oldTimer.ended!=="answered"&&typeof oldTimer.endedAt==="string"
    && successorIdentity.label===p.successor.req&&successorIdentity.engine?.taskId===p.task&&successorIdentity.engine.callId===p.successor.callId
    && successorIdentity.engine.stageId===proof.engineCall.stageId&&successorIdentity.engine.modelId===proof.engineCall.modelId,"CALL_SCOPE");
  return {reference,permit:p,previous,oldMeta,oldTimer,taskRoot:null,observedHead,expectedPins:pins(previous.pins,p),originalMarker:marker(p.autoOn.seq),newMarker:marker(p.newAutoOn.seq)};
}

/** Untrusted consistency only. Externally supplied qualified DTOs cannot mint
 * a production witness or exempt history in decideAuto/launch admission. */
export function inspectCodexReconnectAutoContinuationDto(options) {
  need(exact(options,["reference","permitRaw","previousRaw","replay","chain","oldMeta","oldTimer","successorIdentity","baselineControl","liveControl","taskIdentity","state","stageOrder","observedHead"]),"DTO_OPTIONS");
  const b=derive(options);return {...b,evidenceScope:"untrusted-reconnect-consistency-only",qualified:false,freshReplayEstablished:false,launchAuthorized:false,passedUnattended:false};
}

export async function loadCodexReconnectAutoContinuation(options) {
  need(exact(options,["run","reference"])&&path.isAbsolute(options.run??"")&&ref(options.reference),"LOAD_OPTIONS");
  const r=reader(),permitRaw=await r.read(options.reference.file,options.reference),p=validateCodexReconnectAutoPermit(parse(permitRaw));
  need(samePath(p.run,options.run),"RUN_SCOPE");const actual=await loadRun(options.run),observedHead=actualHead(actual);
  const replay=await replayRejectedReconnectContinuation(actual,p.recovery.req,{requireRegistration:true});
  need(replay?.qualified===true&&replay.recordRef&&samePath(replay.recordRef.file,p.recovery.proof.file),"REGISTERED_PROOF");
  await r.read(p.recovery.proof.file,p.recovery.proof);const previousRaw=await r.read(p.predecessor.file,p.predecessor);
  const taskRoot=path.join(actual.config.tasksRoot,p.task),record=replay.record;
  const baselineControl=parse(await r.read(record.evidenceRefs.postStop.controlRef.file,record.evidenceRefs.postStop.controlRef));
  const taskRaw=await r.read(path.join(taskRoot,"task.json"),{sha256:p.source.identitySha256});
  const oldMeta=parse(await r.read(path.join(taskRoot,"calls",replay.proof.engineCall.callId,"meta.json")));
  const oldTimer=parse(await r.read(path.join(taskRoot,"service/timers",`${replay.proof.engineCall.callId}.json`),replay.proof.timerRef));
  await oldAnswerAbsent(taskRoot,replay.proof.engineCall.callId);
  const successorIdentity=parse(await r.read(path.join(p.run,"state",p.successor.req,"identity.json"),replay.proof.continuation.intake.identityRef));
  const liveControl=parse(await r.read(path.join(taskRoot,"control.json"))),state=parse(await r.read(path.join(taskRoot,"run/state.json")));
  const definition=parse(await r.read(path.resolve(actual.config.tasksRoot,"../../..","shared/lightweight-flow/definition.json")));
  const binding=derive({reference:options.reference,permitRaw,previousRaw,replay,chain:actual.chain,oldMeta,oldTimer,successorIdentity,baselineControl,liveControl,
    taskIdentity:parse(taskRaw),state,stageOrder:definition.stages,observedHead});binding.taskRoot=taskRoot;
  need(actual.requests.get(p.recovery.req)?.state==="closed"&&actual.requests.get(p.recovery.req)?.claims===1,"HISTORICAL_REQUEST_NOT_CLOSED");
  await r.fence();await oldAnswerAbsent(taskRoot,replay.proof.engineCall.callId);need(equal(actualHead(await loadRun(options.run)),observedHead),"CHAIN_CHANGED");
  const continuation=Object.freeze({kind:"internal-reconnect-auto-continuation",launchAuthorized:false,passedUnattended:false});
  owned.set(continuation,structuredClone(binding));return {permit:p,continuation};
}

function witness(continuation,currentHead){const b=continuation&&owned.get(continuation);need(b&&equal(currentHead,b.observedHead),"WITNESS_OR_HEAD");return b;}
export function reconnectAutoHistoricalClosedEligible(continuation,item,currentHead) {
  const b=continuation&&owned.get(continuation);return Boolean(b&&equal(currentHead,b.observedHead)&&item?.label===b.permit.recovery.req
    && item.state==="closed"&&item.claims===1&&!item.abandonedAttempts&&(!Array.isArray(item.abandoned)||item.abandoned.length===0));
}
export function reconnectAutoHistoricalMetaEligible(continuation,{taskRoot,task:taskId,releaseFingerprint,modelId,meta}) {
  const b=continuation&&owned.get(continuation);return Boolean(b&&samePath(taskRoot,b.taskRoot)&&taskId===b.permit.task&&releaseFingerprint===b.expectedPins.releaseFingerprint
    && modelId===b.oldMeta.model?.id&&equal(meta,b.oldMeta));
}
export function reconnectAutoHistoricalTimerEligible(continuation,{taskRoot,callId,timer}) {
  const b=continuation&&owned.get(continuation);return Boolean(b&&samePath(taskRoot,b.taskRoot)&&callId===b.oldMeta.callId&&equal(timer,b.oldTimer));
}
export function assertCodexReconnectAutoBoundary({continuation,phase,previous,config,current}) {
  const b=witness(continuation,current?.head),p=b.permit;
  need(["startup","rotation"].includes(phase)&&config.mode===(phase==="startup"?"supervised":"rotation")&&samePath(config.run,p.run)&&config.task===p.task
    && sameRef(config.supervision,b.reference)&&equal(configPins(config),b.expectedPins)&&equal(current.source,p.source)&&equal(current.budget,p.budget)
    && current.auto===true&&current.controlRequest==="none"&&!current.stop&&!current.stopped&&!current.lock&&!current.intents&&!current.historyFailure
    && current.requests.every(x=>["audited","queued"].includes(x.state)||reconnectAutoHistoricalClosedEligible(continuation,x,current.head)),"CURRENT_BOUNDARY");
  need(equal(previous.autoControl,b.originalMarker)&&previous.checkpointAutoControl===undefined&&previous.savedBoundaryAutoControl===undefined,"OLD_MARKERS");
  if(phase==="startup")need(equal(previous,b.previous)&&sameRef(config.predecessor,p.predecessor)&&config.epoch===p.epoch&&current.epoch===p.epoch-1
    && equal(current.head,p.head)&&previous.reconnectAutoControl===undefined
    && current.requests.find(x=>x.label===p.successor.req)?.state==="queued"&&current.openCallId===p.successor.callId,"STARTUP_BOUNDARY");
  else need(previous.kind==="rotation"&&previous.epoch===config.epoch-1&&config.epoch>p.epoch&&previous.task===p.task&&sameRef(previous.supervision,b.reference)
    && previous.operationalContinuation===true&&previous.passedUnattended===false&&equal(previous.reconnectAutoControl,b.newMarker)
    && equal(previous.finalBoundary?.head,current.head)&&equal(previous.pins,b.expectedPins)&&previous.requests?.length===5
    && previous.requests.every(x=>x.clean===true&&x.published===true&&x.engineUptake===true),"ROTATION_BOUNDARY");
  return {originalMarker:b.originalMarker,newMarker:b.newMarker};
}

export function assertCodexReconnectAutoMarkers({continuation,phase,previous,config,currentHead}) {
  const b=witness(continuation,currentHead),p=b.permit;
  need(phase==="rotation"&&config.mode==="rotation"&&samePath(config.run,p.run)&&config.task===p.task&&config.epoch>p.epoch
    && equal(configPins(config),b.expectedPins)&&sameRef(config.supervision,b.reference)&&previous.kind==="rotation"
    && previous.epoch===config.epoch-1&&previous.operationalContinuation===true&&previous.passedUnattended===false
    && sameRef(previous.supervision,b.reference)&&equal(previous.autoControl,b.originalMarker)&&equal(previous.reconnectAutoControl,b.newMarker)
    && previous.checkpointAutoControl===undefined&&previous.savedBoundaryAutoControl===undefined,"ROTATION_MARKERS");
  return previous;
}
