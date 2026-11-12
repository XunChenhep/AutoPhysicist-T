// Registered pre-change Saved-capture history only; no writes, control, answer or launch.
// Pure DTOs cannot mint the private I/O witness used by the stage replayer.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { ensure, samePath, sha256, within } from './common.mjs';
import { SAVED_BOUNDARY_CAPTURE_ACTION, SAVED_BOUNDARY_CAPTURE_SCHEMA, SAVED_BOUNDARY_BEFORE_KEYS } from './codexSavedStageBoundary.mjs';
import { isRetainedPythonTerminalStatus } from './pythonExecutionTerminalStatus.mjs';
import { validateCodexModelSelectionPolicy } from './codexModelSelection.mjs';
export const CODEX_SAVED_CAPTURE_FIRST_QUALIFICATION_POLICY='codex-saved-capture-first-qualification-v1';
const OWNED=new WeakMap(),obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,k)=>obj(v)&&equal(Object.keys(v).sort(),[...k].sort()),hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const iso=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const call=v=>typeof v==='string'&&/^call-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const ref=v=>exact(v,['file','sha256'])&&path.isAbsolute(v.file??'')&&hex(v.sha256);
const need=(v,c)=>ensure(v,'CODEX_SAVED_FIRST_'+c,'Registered Saved-capture history was refused; no records or settings were changed.');
const parse=b=>{try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));}catch{need(false,'UNREADABLE');}};
const budget=v=>Object.fromEntries(Object.entries(v).filter(([k])=>!['auto','request','updatedAt'].includes(k)));
const rel=(r,f)=>path.relative(r,f).split(path.sep).join('/');
const relative=v=>typeof v==='string'&&v.length>0&&!path.isAbsolute(v)&&!/[\\:\0]/.test(v)&&v.split('/').every(p=>p&&p!=='.'&&p!=='..');
const firstChecks=['modelId','channel','sent','deadline','noProviderUnavailable','everyCallBlindModel','executionInterpreterInInstance','codexFirstRequestBound'];
/** Missing clear is ordinary strict replay, never a historical permission. */
export function selectSavedCaptureFirstQualification({policy,prepared,captureReference,captureRaw,beforeBytes,chain,currentControl,sourceControl}={}){
 need(policy===CODEX_SAVED_CAPTURE_FIRST_QUALIFICATION_POLICY&&ref(captureReference)&&Buffer.isBuffer(captureRaw)
  &&sha256(captureRaw)===captureReference.sha256&&exact(beforeBytes,SAVED_BOUNDARY_BEFORE_KEYS)&&Array.isArray(chain),'SELECTION');
 const capture=parse(captureRaw),s=capture.scope,rows=chain.filter(r=>r.kind==='recovery'&&r.action===SAVED_BOUNDARY_CAPTURE_ACTION
  &&r.evidence?.[rel(prepared.blindRun,captureReference.file)]===captureReference.sha256);
 need(capture.schemaVersion===SAVED_BOUNDARY_CAPTURE_SCHEMA&&rows.length===1&&s&&samePath(s.run,prepared.blindRun)
  &&samePath(s.instance,prepared.target)&&samePath(s.evidenceDirectory,path.dirname(captureReference.file))
  &&exact(capture.files,SAVED_BOUNDARY_BEFORE_KEYS),'SELECTION');
 const row=rows[0];
 for(const key of SAVED_BOUNDARY_BEFORE_KEYS){const f=capture.files[key];
  need(exact(f,['file','bytes','sha256'])&&relative(f.file)&&f.file.startsWith('checkpoints/')
   &&within(s.evidenceDirectory,path.join(prepared.blindRun,...f.file.split('/')),{allowRoot:false})
   &&Buffer.isBuffer(beforeBytes[key])&&f.bytes===beforeBytes[key].length&&f.sha256===sha256(beforeBytes[key])
   &&row.evidence?.[f.file]===f.sha256,'CAPTURE_FILE');}
 const before=parse(beforeBytes.control);
 need(equal(budget(before),budget(sourceControl)),'ORIGINAL_SETTINGS');
 const off=chain.find(r=>r.seq===row.seq+1),clear=chain.find(r=>r.seq===row.seq+2);
 if(clear)return 'saved-capture-history'; // Full proof must reject malformed/foreign completed tails, never fall back.
 need(chain.every(r=>r.seq<=row.seq+1)&&equal(budget(currentControl),budget(sourceControl)),'UNCOMPLETED_CLEAR');
 if(off){const c=off.control;
  need(off.kind==='operator_input'&&off.inputKind==='auto_off'&&off.previousSha256===row.sha256
   &&c?.action==='auto-off'&&c.task===s.task&&c.accepted===true&&c.status>=200&&c.status<300&&c.method==='POST'
   &&c.path==='/api/v4/lightweight/tasks/'+s.task+'/auto'&&equal(c.body,{enabled:false})
   &&c.releaseHeader===prepared.fingerprint.current&&equal(c.operatorEvents,[])&&!c.operatorEventMissing&&!c.error
   &&/^control-intents\/intent-[A-Za-z0-9_.-]+\.json$/.test(c.intent??'')&&hex(off.evidence?.[c.intent]),'PUBLIC_HOLD');}
 return 'strict-current';
}
/** Pure structure only. qualified DTOs and caller booleans are not I/O authority. */
export function savedCaptureFirstQualificationProof({policy,prepared,firstReference,firstRaw,captureReference,captureRaw,beforeBytes,
 chain,runSha256,currentControl,sourceControl}={}){
 need(policy===CODEX_SAVED_CAPTURE_FIRST_QUALIFICATION_POLICY,'POLICY');
 need(prepared&&path.isAbsolute(prepared.target??'')&&path.isAbsolute(prepared.blindRun??'')&&!prepared.carry&&ref(firstReference)
  &&ref(captureReference)&&Buffer.isBuffer(firstRaw)&&Buffer.isBuffer(captureRaw)&&hex(runSha256),'SCOPE');
 need(samePath(path.dirname(firstReference.file),path.join(prepared.blindRun,'deployment'))
  &&/^verify-first-call-[A-Za-z0-9_.-]+\.json$/.test(path.basename(firstReference.file))
  &&within(path.join(prepared.blindRun,'checkpoints'),captureReference.file,{allowRoot:false})&&path.basename(captureReference.file)==='capture.json'
  &&sha256(firstRaw)===firstReference.sha256&&sha256(captureRaw)===captureReference.sha256,'RAW_REFERENCE');
 need(exact(beforeBytes,SAVED_BOUNDARY_BEFORE_KEYS)&&Object.values(beforeBytes).every(Buffer.isBuffer)&&Array.isArray(chain),'BYTE_SET');
 const first=parse(firstRaw),capture=parse(captureRaw),s=capture.scope;
 need(capture.schemaVersion===SAVED_BOUNDARY_CAPTURE_SCHEMA&&capture.passedUnattended===false&&capture.modelCalled===false&&capture.controlsSent===0
  &&s&&samePath(s.run,prepared.blindRun)&&samePath(s.instance,prepared.target)&&samePath(s.taskRoot,path.join(prepared.run.config.tasksRoot,s.task))
  &&samePath(s.relay,prepared.run.config.relayRuntime)&&samePath(s.evidenceDirectory,path.dirname(captureReference.file))
  &&s.goalAppend===null&&equal(s.observedHead,s.originalReportHead)&&s.observedHead.runSha256===runSha256
  &&Array.isArray(s.stageIds)&&new Set(s.stageIds).size===s.stageIds.length&&exact(capture.files,SAVED_BOUNDARY_BEFORE_KEYS),'CAPTURE_SCOPE');
 const matches=chain.filter(r=>r.kind==='recovery'&&r.action===SAVED_BOUNDARY_CAPTURE_ACTION
  &&r.evidence?.[rel(prepared.blindRun,captureReference.file)]===captureReference.sha256);
 need(matches.length===1,'REGISTRATION');const row=matches[0];
 need(Number.isSafeInteger(row.seq)&&row.seq===s.observedHead.records+1&&row.previousSha256===s.observedHead.sha256&&hex(row.sha256)&&iso(row.at),'ANCHOR');
 for(const key of SAVED_BOUNDARY_BEFORE_KEYS){const f=capture.files[key];
  need(exact(f,['file','bytes','sha256'])&&relative(f.file)&&f.file.startsWith('checkpoints/')
   &&within(s.evidenceDirectory,path.join(prepared.blindRun,...f.file.split('/')),{allowRoot:false})
   &&f.bytes===beforeBytes[key].length&&f.sha256===sha256(beforeBytes[key])&&row.evidence?.[f.file]===f.sha256,'CAPTURE_FILE');}
 const ctl=parse(beforeBytes.control),state=parse(beforeBytes.state),identity=parse(beforeBytes.identity),history=parse(beforeBytes.history);
 const runtime=parse(beforeBytes.runtime),inventory=parse(beforeBytes.inventory),report=parse(beforeBytes.predecessorReport);
 const bm=parse(beforeBytes.boundaryMeta),bt=parse(beforeBytes.boundaryTimer),audit=parse(beforeBytes.boundaryAudit);
 const inherited=state.position?.inherited??[],own=state.position?.delivered,prefix=[...inherited,...(own??[])];
 need(ctl.schemaVersion===1&&ctl.auto===true&&ctl.request==='none'&&iso(ctl.updatedAt)&&typeof ctl.stopAfterStageId==='string'
  &&Array.isArray(own)&&own.length>0&&own.at(-1)===ctl.stopAfterStageId&&equal(prefix,s.stageIds.slice(0,prefix.length))
  &&prefix.length<s.stageIds.length&&state.position.stageId===s.stageIds[prefix.length]&&state.requestShape==='full'
  &&state.identityUnverifiedAccepted===false&&state.openCall===null&&equal(state.machine,{kind:'waiting_user',reason:'stop_boundary'})
  &&identity.taskId===s.task&&identity.createdReleaseFingerprint===prepared.fingerprint.current,'PRECHANGE_BOUNDARY');
 need(sourceControl?.schemaVersion===1&&sourceControl.auto===false&&sourceControl.request==='none'&&iso(sourceControl.updatedAt)
  &&equal(budget(ctl),budget(sourceControl)),'ORIGINAL_SETTINGS');
 need(currentControl?.schemaVersion===1&&typeof currentControl.auto==='boolean'&&['none','pause','stop'].includes(currentControl.request)&&iso(currentControl.updatedAt)
  &&equal(budget(currentControl),{...budget(ctl),stopAfterStageId:null}),'CURRENT_SETTINGS');
 need(ref(s.predecessor)&&sha256(beforeBytes.predecessorReport)===s.predecessor.sha256&&report.kind==='stopped'
  &&report.errorCode==='AUTO_CODEX_WAITING_USER_BOUNDARY'&&report.passedUnattended===false&&report.task===s.task
  &&equal(report.finalBoundary?.head,s.originalReportHead)&&equal(report.finalBoundary?.deliveredPrefix,prefix)
  &&equal(report.finalBoundary?.budget,budget(ctl)),'SAVED_REPORT');
 need(exact(history,['calls','executions','counters'])&&Array.isArray(history.calls)&&history.calls.length>0
  &&new Set(history.calls.map(r=>r.callId)).size===history.calls.length
  &&history.calls.every(r=>call(r.callId)&&r.status==='received'&&exact(r.files,['request','inputs','meta','answer','timer'])&&Object.values(r.files).every(hex))
  &&Array.isArray(history.executions)&&new Set(history.executions.map(r=>r.execId)).size===history.executions.length
  &&history.executions.every(r=>/^[A-Za-z0-9_.-]+$/.test(r.execId??'')&&isRetainedPythonTerminalStatus(r.status)&&hex(r.recordSha256))
  &&history.counters.engineSent===history.calls.length&&history.counters.received===history.calls.length,'HISTORY');
 const oldIds=history.calls.map(r=>r.callId).sort();
 need(runtime.source?.identitySha256===sha256(beforeBytes.identity)&&equal(runtime.source.inheritedPrefix,inherited)
  &&runtime.deployedRelease===prepared.fingerprint.current&&runtime.modelId===ctl.modelId
  &&runtime.profileSha256===prepared.run.config.codexProfile.sha256&&runtime.callTimeoutMs===5400000
  &&['executableSha256','instructionSha256','toolLimitsSha256'].every(k=>hex(runtime[k])),'RUNTIME');
 need(inventory.schemaVersion==='lightweight-saved-boundary-inventory-v1'
  &&['callIds','harnessCallIds','relayCallIds'].every(k=>Array.isArray(inventory[k])&&equal([...inventory[k]].sort(),oldIds))
  &&equal(inventory.activeCallIds,[])&&equal(inventory.activeExecutionIds,[])&&equal(inventory.unprepared,[]),'INVENTORY');
 const boundary=history.calls.find(r=>r.callId===bm.callId);
 need(boundary&&bm.status==='received'&&bm.stageId===ctl.stopAfterStageId&&bm.model?.id===ctl.modelId
  &&bm.receipt?.finishReason==='stop'&&bm.receipt.stoppedWhileInFlight!==true&&bt.callId===bm.callId&&bt.ended==='answered'
  &&equal(bt.extensions,[])&&bt.timeoutMs===5400000
  &&Object.entries({request:'boundaryRequest',inputs:'boundaryInputs',meta:'boundaryMeta',answer:'boundaryAnswer',timer:'boundaryTimer'})
   .every(([k,v])=>boundary.files[k]===sha256(beforeBytes[v]))
  &&audit.verdict?.clean===true&&audit.verdict.contaminated===false&&audit.verdict.exactlyOneAuthor===true&&audit.verdict.delivered===true
  &&equal(audit.findingCodes,[])&&audit.coverage?.wholeInitialInputObserved===true&&audit.delivered?.engineStatus==='received'
  &&audit.delivered.engineByteIdentical===true&&audit.delivered.answerSha256===sha256(beforeBytes.boundaryAnswer),'BOUNDARY_AUDIT');
 const f=first.first,b=first.codexStageBinding,old=history.calls.find(r=>r.callId===f?.callId);
 need(first.schemaVersion==='lightweight-blind-verification-v1'&&first.kind==='first-call'&&first.passed===true&&first.task===s.task
  &&samePath(first.target,prepared.target)&&iso(first.verifiedAt)&&Date.parse(first.verifiedAt)<=Date.parse(row.at)
  &&firstChecks.every(k=>first.checks?.[k]===true)&&old&&call(f.callId)&&f.channel==='api'&&['sent','received'].includes(f.status)
  &&f.modelId===prepared.run.config.relayModel&&f.timeoutMs===5400000&&iso(f.preparedAt)&&Date.parse(f.preparedAt)<=Date.parse(first.verifiedAt)
  &&b?.schemaVersion==='lightweight-codex-stage-binding-v2'&&b.passed===true&&b.source?.taskId===s.task
  &&b.actual?.taskId===s.task&&b.actual.callId===f.callId&&b.stageId===f.stageId&&b.actual.stageId===f.stageId
  &&b.actual.actual?.sha256===old.files.request&&Number.isSafeInteger(b.actual.actual.bytes)&&b.actual.actual.bytes>0
  &&ref(b.stageVerification)&&ref(b.captureProof)&&equal(b.profile,prepared.run.config.codexProfile),'ORIGINAL_FIRST');
 const off=chain.find(r=>r.seq===row.seq+1),clear=chain.find(r=>r.seq===row.seq+2);let prior=row.sha256;
 for(const [r,action,method,suffix,body]of [[off,'auto-off','POST','auto',{enabled:false}],[clear,'boundary','PUT','boundary',{stopAfterStageId:null}]]){
  const c=r?.control;need(r?.kind==='operator_input'&&r.inputKind===(action==='auto-off'?'auto_off':'boundary')&&r.previousSha256===prior&&hex(r.sha256)
   &&c?.action===action&&c.task===s.task&&c.accepted===true&&c.status>=200&&c.status<300&&c.method===method
   &&c.path==='/api/v4/lightweight/tasks/'+s.task+'/'+suffix&&equal(c.body,body)&&c.releaseHeader===runtime.deployedRelease
   &&equal(c.operatorEvents,[])&&!c.operatorEventMissing&&!c.error&&iso(c.requestedAt)&&iso(c.respondedAt)
   &&Date.parse(c.requestedAt)<=Date.parse(c.respondedAt)&&/^control-intents\/intent-[A-Za-z0-9_.-]+\.json$/.test(c.intent??'')
   &&hex(r.evidence?.[c.intent]),'PUBLIC_CLEAR');prior=r.sha256;}
 need(Date.parse(row.at)<=Date.parse(off.control.requestedAt)&&Date.parse(off.control.respondedAt)<=Date.parse(clear.control.requestedAt),'TIME_ORDER');
 return {schemaVersion:'lightweight-codex-saved-capture-first-qualification-v1',policy,captureReference:{...captureReference},
  captureHead:{records:row.seq,sha256:row.sha256,runSha256},clearHead:{records:clear.seq,sha256:clear.sha256,runSha256},
  firstReference:{...firstReference},taskId:s.task,originalControlSha256:sha256(beforeBytes.control),originalFirstRequestSha256:old.files.request,
  currentPublicSettingsQualified:false,qualificationScope:'historical-first-input-only',ioWitnessEstablished:false,authorAdmissionEstablished:false,passedUnattended:false};
}
async function reader(){
 const seen=new Map();
 async function read(file){
  need(typeof file==='string'&&path.isAbsolute(file),'PATH');const resolved=path.resolve(file),ancestors=[];
  for(let p=path.dirname(resolved);;p=path.dirname(p)){ancestors.push(p);if(path.dirname(p)===p)break;}
  for(const dir of ancestors.reverse()){const s=await fs.lstat(dir);need(s.isDirectory()&&!s.isSymbolicLink()&&samePath(await fs.realpath(dir),dir),'REDIRECT');}
  const named=await fs.lstat(resolved,{bigint:true}),face=s=>({dev:s.dev,ino:s.ino,size:s.size,mtimeNs:s.mtimeNs,ctimeNs:s.ctimeNs,nlink:s.nlink});
  need(named.isFile()&&!named.isSymbolicLink()&&named.nlink===1n&&named.size>=0n&&named.size<=16n*1024n*1024n,'FILE');
  const h=await fs.open(resolved,'r');let bytes;try{
   need(equal(face(await h.stat({bigint:true})),face(named)),'CHANGED');const parts=[];let total=0;
   for(;;){const buffer=Buffer.alloc(65536);const {bytesRead}=await h.read(buffer,0,buffer.length,null);if(!bytesRead)break;
    total+=bytesRead;need(total<=Number(named.size)&&total<=16*1024*1024,'CHANGED');parts.push(buffer.subarray(0,bytesRead));}
   bytes=Buffer.concat(parts);need(BigInt(total)===named.size&&equal(face(await h.stat({bigint:true})),face(named)),'CHANGED');
  }finally{await h.close();}
  need(equal(face(await fs.lstat(resolved,{bigint:true})),face(named))&&samePath(await fs.realpath(resolved),resolved),'CHANGED');
  const hash=sha256(bytes);need(!seen.has(resolved)||seen.get(resolved)===hash,'CHANGED');seen.set(resolved,hash);return bytes;
 }
 return {read,end:async()=>{for(const[file,hash]of [...seen])need(sha256(await read(file))===hash,'CHANGED');}};
}
/** A stock loadRun, bound disk bytes and fresh final fences alone mint this opaque witness. */
export async function loadCodexSavedCaptureFirstQualification({runDir,prepared,firstReference,firstRaw,policy}={}){
 need(policy===CODEX_SAVED_CAPTURE_FIRST_QUALIFICATION_POLICY&&path.isAbsolute(runDir??''),'POLICY');
 const {loadRun}=await import('./run.mjs'),run=await loadRun(runDir),rows=run.chain.filter(r=>r.kind==='recovery'&&r.action===SAVED_BOUNDARY_CAPTURE_ACTION);
 if(rows.length===0)return null;
 need(rows.length<=64&&samePath(prepared.blindRun,run.dir),'CHAIN_SCOPE');const r=await reader(),read=r.read;
 need(equal(parse(await read(path.join(prepared.target,'.lightweight-instance/blind-prepare-record.json'))),prepared),'PREPARE_CHANGED');
 need((await read(firstReference.file)).equals(firstRaw),'FIRST_CHANGED');
 const row=rows.at(-1),keys=Object.keys(row.evidence??{}).filter(k=>/^checkpoints\/[^/]+\/capture\.json$/.test(k));need(keys.length===1,'CAPTURE_PATH');
 const captureReference={file:path.join(run.dir,...keys[0].split('/')),sha256:row.evidence[keys[0]]},captureRaw=await read(captureReference.file),capture=parse(captureRaw);
 const beforeBytes={};need(exact(capture.files,SAVED_BOUNDARY_BEFORE_KEYS),'CAPTURE_FILE');
 for(const key of SAVED_BOUNDARY_BEFORE_KEYS){const f=capture.files[key];need(relative(f.file)&&f.file.startsWith('checkpoints/'),'CAPTURE_PATH');
  beforeBytes[key]=await read(path.join(run.dir,...f.file.split('/')));}
 const first=parse(firstRaw),stageRef=first.codexStageBinding?.stageVerification;need(ref(stageRef),'STAGE_REFERENCE');
 const stageRaw=await read(stageRef.file);need(sha256(stageRaw)===stageRef.sha256,'STAGE_CHANGED');const stage=parse(stageRaw);
  validateCodexModelSelectionPolicy(prepared.run.config.codexModelSelectionPolicy,{allowHistorical:true});
  need(stage.modelSelectionPolicy===prepared.run.config.codexModelSelectionPolicy,'STAGE_MODEL_SELECTION');
 need(stage.passed===true&&stage.bindingSchema==='lightweight-codex-stage-binding-v2'&&stage.binding?.schemaVersion===stage.bindingSchema
  &&equal(stage.binding.captureProof,first.codexStageBinding.captureProof)&&equal(stage.profile,prepared.run.config.codexProfile)
  &&stage.checks?.profilePinned===true&&stage.checks.stagePacket===true&&stage.checks.channelReplayed===true&&iso(stage.verifiedAt)
  &&Date.parse(stage.verifiedAt)<=Date.parse(first.first.preparedAt),'STAGE_BEFORE_FIRST');
 const sourceRef=stage.binding.captureProof;need(ref(sourceRef),'SOURCE_REFERENCE');
 const sourceRaw=await read(sourceRef.file);need(sha256(sourceRaw)===sourceRef.sha256,'SOURCE_CHANGED');const source=parse(sourceRaw);
 need(source.schemaVersion==='codex-first-request-capture-v2'&&source.source?.taskId===first.task&&samePath(source.source.instance,prepared.target)
  &&source.source.control?.captureFile==='source-control.json'&&samePath(path.dirname(sourceRef.file),source.snapshot?.directory),'SOURCE_SCOPE');
 const sourceControlRaw=await read(path.join(source.snapshot.directory,'source-control.json'));
 need(sourceControlRaw.length===source.source.control.bytes&&sha256(sourceControlRaw)===source.source.control.sha256,'SOURCE_CONTROL_CHANGED');
 const taskRoot=path.join(run.config.tasksRoot,first.task),currentControlRaw=await read(path.join(taskRoot,'control.json'));
 const mode=selectSavedCaptureFirstQualification({policy,prepared,captureReference,captureRaw,beforeBytes,chain:run.chain,
  currentControl:parse(currentControlRaw),sourceControl:parse(sourceControlRaw)});
 if(mode==='strict-current'){await r.end();return null;}
 const proof=savedCaptureFirstQualificationProof({policy,prepared,firstReference,firstRaw,captureReference,captureRaw,beforeBytes,chain:run.chain,
  runSha256:run.runSha256,currentControl:parse(currentControlRaw),sourceControl:parse(sourceControlRaw)});
 const state=parse(await read(path.join(taskRoot,'run/state.json'))),oldState=parse(beforeBytes.state),identity=await read(path.join(taskRoot,'task.json'));
 need(identity.equals(beforeBytes.identity),'CURRENT_IDENTITY');
 validateSavedCaptureCurrentState({state,beforeState:oldState,stageIds:capture.scope.stageIds});
 const history=parse(beforeBytes.history),metas=[],ids=[];
 for(const q of run.requests.values()){const id=parse(await read(path.join(run.dir,'state',q.label,'identity.json')));ids.push({q,id});}
 for(const item of history.calls){
  for(const[key,name]of [['request','request.md'],['inputs','inputs.json'],['meta','meta.json'],['answer','answer.txt'],['timer',null]]){
   const bytes=await read(key==='timer'?path.join(taskRoot,'service/timers',item.callId+'.json'):path.join(taskRoot,'calls',item.callId,name));
   need(sha256(bytes)===item.files[key],'OLD_CALL_CHANGED');if(key==='meta')metas.push(parse(bytes));}
  const matched=ids.filter(v=>v.id.engine?.callId===item.callId);
  need(matched.length===1&&matched[0].id.engine.taskId===first.task&&matched[0].q.state==='audited'&&matched[0].q.claims===1
   &&Array.isArray(matched[0].q.abandoned)&&matched[0].q.abandoned.length===0,'OLD_HARNESS_CHANGED');
 }
 metas.sort((a,b)=>a.preparedAt.localeCompare(b.preparedAt)||a.callId.localeCompare(b.callId));
 need(metas[0]?.callId===first.first.callId&&metas[0].preparedAt===first.first.preparedAt,'EARLIEST_FIRST');
 for(const item of history.executions)need(sha256(await read(path.join(taskRoot,'run/executions',item.execId,'record.json')))===item.recordSha256,'OLD_EXECUTION_CHANGED');
 const runtime=parse(beforeBytes.runtime);
 if(runtime.source.kind==='linked')for(const[name,key]of [['run/link-intent.json','linkIntentSha256'],['inherited/inheritance.json','inheritanceSha256']])
  need(sha256(await read(path.join(taskRoot,...name.split('/'))))===runtime.source[key],'LINK_CHANGED');
 const head={records:run.chain.length,sha256:run.lastSha256,runSha256:run.runSha256};
 const stable=async()=>{await r.end();const fresh=await loadRun(runDir);need(equal(head,{records:fresh.chain.length,sha256:fresh.lastSha256,runSha256:fresh.runSha256}),'HEAD_CHANGED');};
 await stable();const witness=Object.freeze({});OWNED.set(witness,{proof:structuredClone(proof),prepared:structuredClone(prepared),
  firstReference:structuredClone(firstReference),firstRaw:Buffer.from(firstRaw),first:structuredClone(first),
  originalControl:Buffer.from(beforeBytes.control),stable});return witness;
}
export function consumeCodexSavedCaptureFirstQualification(witness,{prepared,taskId,firstCall,stageVerification,firstRaw}={}){
 const v=OWNED.get(witness);need(v&&equal(v.prepared,prepared)&&v.first.task===taskId&&Buffer.isBuffer(firstRaw)&&v.firstRaw.equals(firstRaw)
  &&v.first.first.callId===firstCall?.callId&&v.first.first.stageId===firstCall?.stageId&&v.first.first.timeoutMs===firstCall?.timeoutMs
  &&(firstCall.preparedAt===undefined||firstCall.preparedAt===v.first.first.preparedAt)
  &&equal(stageVerification,v.first.codexStageBinding.stageVerification),'OWNED_WITNESS');
 return {proof:structuredClone(v.proof),record:structuredClone(v.first),first:structuredClone(v.first.first),
  reference:structuredClone(v.firstReference),originalControl:Buffer.from(v.originalControl),stable:v.stable};
}
/** Monotonic source projection only; does not decide author/Native/tool admission. */
export function validateSavedCaptureCurrentState({state,beforeState,stageIds}={}){
 const inherited=state?.position?.inherited??[],oldInherited=beforeState?.position?.inherited??[],own=state?.position?.delivered;
 need(Array.isArray(inherited)&&Array.isArray(oldInherited)&&equal(inherited,oldInherited)&&Array.isArray(own)
  &&Array.isArray(beforeState?.position?.delivered)&&beforeState.position.delivered.every((id,i)=>own[i]===id)
  &&equal([...inherited,...own],stageIds?.slice(0,inherited.length+own.length))
  &&state.requestShape==='full'&&state.identityUnverifiedAccepted===false,'CURRENT_SOURCE');return true;
}
