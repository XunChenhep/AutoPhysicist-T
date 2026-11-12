// Neutral metadata only. No API, Native, program, original task or runtime mutation.
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {decideAuto} from '../../lightweight/blind/auto-codex.mjs';
import {CODEX_SAVED_CAPTURE_FIRST_QUALIFICATION_POLICY as POLICY,savedCaptureFirstQualificationProof as proof,
 consumeCodexSavedCaptureFirstQualification as consume,validateSavedCaptureCurrentState as currentState,
 selectSavedCaptureFirstQualification as select} from '../../lightweight/blind/codexSavedCaptureFirstQualification.mjs';
const raw=v=>Buffer.from(JSON.stringify(v)+'\n'),sha=b=>createHash('sha256').update(b).digest('hex'),h=c=>c.repeat(64);
const root=path.join(os.tmpdir(),'ap-saved-first-neutral-not-created'),task='lw-00000000-0000-4000-a000-000000000001';
const c1='call-00000000-0000-4000-a000-000000000001',c2='call-00000000-0000-4000-a000-000000000002';
const at=n=>'2026-01-01T00:00:'+String(n).padStart(2,'0')+'.000Z';
function fixture(){
 const instance=path.join(root,'instance'),run=path.join(root,'run'),relay=path.join(root,'relay'),dir=path.join(run,'checkpoints/neutral');
 const profile={file:path.join(root,'profile.json'),sha256:h('d')},head={records:10,sha256:h('b'),runSha256:h('c')};
 const ctl={schemaVersion:1,auto:true,request:'none',updatedAt:at(4),modelId:'neutral-relay',requestLimit:27,roundCap:8,stopAfterStageId:'b',writingReserveRequests:null};
 const state={schemaVersion:1,requestShape:'full',identityUnverifiedAccepted:false,position:{inherited:[],delivered:['a','b'],stageId:'c'},
  openCall:null,machine:{kind:'waiting_user',reason:'stop_boundary'},updatedAt:at(4)};
 const identity={taskId:task,createdReleaseFingerprint:h('a')},request=Buffer.from('Neutral first request\n'),answer=Buffer.from('Neutral first answer\n');
 const request2=Buffer.from('Neutral boundary request\n'),answer2=Buffer.from('Neutral boundary answer\n');
 const meta=(id,stage,t)=>({schemaVersion:1,callId:id,stageId:stage,preparedAt:at(t),status:'received',channel:'api',model:{id:ctl.modelId},receipt:{finishReason:'stop'}});
 const timer=id=>({schemaVersion:1,callId:id,timeoutMs:5400000,ended:'answered',extensions:[]});
 const data1={request,inputs:raw({callId:c1,stageId:'a'}),meta:raw(meta(c1,'a',1)),answer,timer:raw(timer(c1))};
 const data2={request:request2,inputs:raw({callId:c2,stageId:'b'}),meta:raw(meta(c2,'b',3)),answer:answer2,timer:raw(timer(c2))};
 const calls=[{callId:c1,status:'received',files:Object.fromEntries(Object.entries(data1).map(([k,v])=>[k,sha(v)]))},
  {callId:c2,status:'received',files:Object.fromEntries(Object.entries(data2).map(([k,v])=>[k,sha(v)]))}];
 const report={kind:'stopped',errorCode:'AUTO_CODEX_WAITING_USER_BOUNDARY',passedUnattended:false,task,finalBoundary:{head,deliveredPrefix:['a','b'],
  budget:Object.fromEntries(Object.entries(ctl).filter(([k])=>!['auto','request','updatedAt'].includes(k)))}};
 const reportRaw=raw(report),pred={file:path.join(run,'auto-codex/neutral.json'),sha256:sha(reportRaw)};
 const beforeBytes={control:raw(ctl),state:raw(state),identity:raw(identity),history:raw({calls,executions:[{execId:'neutral',status:'timed_out',recordSha256:h('e')}],
  counters:{engineSent:2,received:2,executions:1,nativeAuthorReservations:2}}),runtime:raw({source:{kind:'fresh',inheritedPrefix:[],identitySha256:sha(raw(identity))},
   deployedRelease:h('a'),modelId:ctl.modelId,profileSha256:profile.sha256,callTimeoutMs:5400000,executableSha256:h('e'),instructionSha256:h('f'),toolLimitsSha256:h('a')}),
  inventory:raw({schemaVersion:'lightweight-saved-boundary-inventory-v1',callIds:[c1,c2],harnessCallIds:[c1,c2],relayCallIds:[c1,c2],activeCallIds:[],activeExecutionIds:[],unprepared:[]}),
  predecessorReport:reportRaw,priorSupervision:raw(null),boundaryRequest:request2,boundaryInputs:data2.inputs,boundaryMeta:data2.meta,boundaryAnswer:answer2,
  boundaryTimer:data2.timer,boundaryAudit:raw({verdict:{clean:true,contaminated:false,exactlyOneAuthor:true,delivered:true},findingCodes:[],
   coverage:{wholeInitialInputObserved:true},delivered:{engineStatus:'received',engineByteIdentical:true,answerSha256:sha(answer2)}}),
  goalAppendProof:raw(null),currentGoal:Buffer.alloc(0)};
 const capture={schemaVersion:'lightweight-codex-saved-boundary-capture-v1',passedUnattended:false,modelCalled:false,controlsSent:0,
  scope:{run,instance,relay,task,taskRoot:path.join(instance,'app-data/lightweight/tasks',task),evidenceDirectory:dir,goalAppend:null,observedHead:head,originalReportHead:head,
   predecessor:pred,stageIds:['a','b','c','d','e']},files:{}};
 for(const[k,v]of Object.entries(beforeBytes))capture.files[k]={file:'checkpoints/neutral/'+k+'.json',bytes:v.length,sha256:sha(v)};
 const captureReference={file:path.join(dir,'capture.json'),sha256:sha(raw(capture))};
 const record={schemaVersion:'lightweight-blind-verification-v1',kind:'first-call',passed:true,target:instance,task,verifiedAt:at(2),
  checks:Object.fromEntries(['modelId','channel','sent','deadline','noProviderUnavailable','everyCallBlindModel','executionInterpreterInInstance','codexFirstRequestBound'].map(k=>[k,true])),
  first:{callId:c1,stageId:'a',channel:'api',status:'sent',preparedAt:at(1),timeoutMs:5400000,modelId:ctl.modelId},
  codexStageBinding:{schemaVersion:'lightweight-codex-stage-binding-v2',passed:true,stageId:'a',source:{taskId:task},profile,
   actual:{taskId:task,callId:c1,stageId:'a',actual:{sha256:sha(request),bytes:request.length}},stageVerification:{file:path.join(run,'deployment/verify-codex-stage-neutral.json'),sha256:h('e')},
   captureProof:{file:path.join(root,'diagnostic/first-request-source.json'),sha256:h('f')}}};
 const firstRaw=raw(record),firstReference={file:path.join(run,'deployment/verify-first-call-neutral.json'),sha256:sha(firstRaw)};
 const captureRow={kind:'recovery',action:'codex_saved_stage_boundary_capture',seq:11,at:at(5),previousSha256:head.sha256,sha256:h('e'),evidence:{}};
 captureRow.evidence['checkpoints/neutral/capture.json']=captureReference.sha256;
 for(const f of Object.values(capture.files))captureRow.evidence[f.file]=f.sha256;
 const controlRow=(seq,action,prev,t)=>({kind:'operator_input',inputKind:action==='auto-off'?'auto_off':'boundary',seq,sha256:seq===12?h('f'):h('a'),previousSha256:prev,
  control:{action,task,accepted:true,status:200,method:action==='auto-off'?'POST':'PUT',path:'/api/v4/lightweight/tasks/'+task+'/'+(action==='auto-off'?'auto':'boundary'),
   body:action==='auto-off'?{enabled:false}:{stopAfterStageId:null},releaseHeader:h('a'),operatorEvents:[],intent:'control-intents/intent-'+seq+'.json',requestedAt:at(t),respondedAt:at(t)},
  evidence:{['control-intents/intent-'+seq+'.json']:h('d')}});
 const f={policy:POLICY,prepared:{target:instance,blindRun:run,fingerprint:{current:h('a')},run:{config:{tasksRoot:path.join(instance,'app-data/lightweight/tasks'),relayRuntime:relay,relayModel:ctl.modelId,codexProfile:profile}}},
  firstReference,firstRaw,captureReference,captureRaw:raw(capture),beforeBytes,chain:[captureRow,controlRow(12,'auto-off',h('e'),6),controlRow(13,'boundary',h('f'),7)],
  runSha256:head.runSha256,currentControl:{...ctl,auto:false,stopAfterStageId:null,updatedAt:at(7)},sourceControl:{...ctl,auto:false,updatedAt:at(0)}};
 return f;
}
function refresh(f){
 const capture=JSON.parse(f.captureRaw),row=f.chain.find(r=>r.action==='codex_saved_stage_boundary_capture');
 for(const[k,v]of Object.entries(f.beforeBytes)){capture.files[k].bytes=v.length;capture.files[k].sha256=sha(v);if(row)row.evidence[capture.files[k].file]=sha(v);}
 f.captureRaw=raw(capture);f.captureReference.sha256=sha(f.captureRaw);if(row)row.evidence['checkpoints/neutral/capture.json']=f.captureReference.sha256;
 f.firstReference.sha256=sha(f.firstRaw);
}
function mutateBefore(f,key,fn){const v=JSON.parse(f.beforeBytes[key]);fn(v);f.beforeBytes[key]=raw(v);refresh(f);}
test('registered pre-change capture + exact public off/clear yields historical-only pure metadata, not authority',()=>{
 const f=fixture(),before=Buffer.from(f.firstRaw),p=proof(f);assert.equal(p.currentPublicSettingsQualified,false);assert.equal(p.ioWitnessEstablished,false);
 assert.equal(p.authorAdmissionEstablished,false);assert.equal(p.passedUnattended,false);assert.equal(p.clearHead.records,13);assert.deepEqual(f.firstRaw,before);
});
test('future Auto-on is a lifecycle change, not a budget or qualification reset',()=>{const f=fixture();f.currentControl.auto=true;f.currentControl.updatedAt=at(8);assert.equal(proof(f).currentPublicSettingsQualified,false);});
for(const request of ['pause','stop'])test('historical-only qualification survives '+request+' without author admission',()=>{
 const f=fixture();f.currentControl.request=request;const p=proof(f);assert.equal(p.authorAdmissionEstablished,false);
 assert.equal(p.currentPublicSettingsQualified,false);assert.equal(p.passedUnattended,false);
 assert.equal(decideAuto({controlRequest:request}).action,'stop');
});
test('registered capture before clear keeps ordinary strict replay valid',()=>{const f=fixture();f.chain=f.chain.slice(0,1);
 f.currentControl={...f.sourceControl,auto:true,updatedAt:at(5)};assert.equal(select(f),'strict-current');});
test('public Auto-off held before clear keeps ordinary strict replay valid',()=>{const f=fixture();f.chain=f.chain.slice(0,2);
 f.currentControl={...f.sourceControl,auto:false,updatedAt:at(6)};assert.equal(select(f),'strict-current');});
test('completed clear selects history only after its strict proof; malformed clear can never fallback',()=>{const f=fixture();
 assert.equal(select(f),'saved-capture-history');f.chain[2].control.accepted=false;assert.equal(select(f),'saved-capture-history');
 assert.throws(()=>proof(f));});
test('missing clear cannot explain a changed boundary or altered current budget',()=>{const f=fixture();f.chain=f.chain.slice(0,2);
 assert.throws(()=>select(f));f.currentControl={...f.sourceControl,requestLimit:28};assert.throws(()=>select(f));});
test('tampered preclear evidence does not silently fallback to current replay',()=>{const f=fixture();f.chain=f.chain.slice(0,1);
 f.currentControl={...f.sourceControl};f.beforeBytes.control=raw({foreign:true});assert.throws(()=>select(f));});
test('monotonic stage progress and a next prepared app pointer do not require old count to stay fixed',()=>{
 const f=fixture(),old=JSON.parse(f.beforeBytes.state),state=structuredClone(old);state.position.delivered.push('c');state.position.stageId='d';
 state.openCall={callId:'call-00000000-0000-4000-a000-000000000003',stageId:'d'};state.machine={kind:'executing',activity:'model_call'};
 assert.equal(currentState({state,beforeState:old,stageIds:['a','b','c','d','e']}),true);
});
const negatives=[
 ['unknown policy',f=>f.policy='anything'],['missing policy',f=>delete f.policy],['unregistered capture',f=>f.chain=[]],
 ['duplicate registration',f=>f.chain.push(structuredClone(f.chain[0]))],['capture bytes tampered',f=>f.captureRaw=Buffer.from('{"wrong":true}')],
 ['wrong capture raw SHA',f=>f.captureReference.sha256=h('f')],['before file bytes changed',f=>f.beforeBytes.control=raw({wrong:true})],
 ['foreign capture root',f=>f.captureReference.file=path.join(root,'foreign/capture.json')],
 ['wrong first verification hash',f=>f.firstReference.sha256=h('f')],
 ['first verification failed',f=>{const v=JSON.parse(f.firstRaw);v.passed=false;f.firstRaw=raw(v);refresh(f);}],
 ['missing first check',f=>{const v=JSON.parse(f.firstRaw);delete v.checks.deadline;f.firstRaw=raw(v);refresh(f);}],
 ['wrong first actual input',f=>{const v=JSON.parse(f.firstRaw);v.codexStageBinding.actual.actual.sha256=h('f');f.firstRaw=raw(v);refresh(f);}],
 ['first qualification after pre-change registration',f=>{const v=JSON.parse(f.firstRaw);v.verifiedAt=at(9);f.firstRaw=raw(v);refresh(f);}],
 ['first preparation after first qualification',f=>{const v=JSON.parse(f.firstRaw);v.first.preparedAt=at(3);f.firstRaw=raw(v);refresh(f);}],
 ['pre-change stop differs from original source control',f=>f.sourceControl.stopAfterStageId=null],
 ['pre-change unknown setting differs',f=>f.sourceControl.unknown='foreign'],
 ['current budget drift',f=>f.currentControl.requestLimit=28],['current model drift',f=>f.currentControl.modelId='other'],
 ['current unknown undefined field retained',f=>f.currentControl.unknown=undefined],
 ['current stop not actually cleared',f=>f.currentControl.stopAfterStageId='b'],
 ['wrong public clear body',f=>f.chain[2].control.body={stopAfterStageId:'c'}],
 ['unaccepted public off',f=>f.chain[1].control.accepted=false],
 ['missing public intent pin',f=>f.chain[2].evidence={}],
 ['control tail gap/extra action',f=>f.chain[2].seq=14],
 ['public controls reversed',f=>{f.chain[1].control.action='boundary';}],
 ['unknown Native boundary audit',f=>mutateBefore(f,'boundaryAudit',v=>v.verdict.clean=false)],
 ['active Python in pre-change snapshot',f=>mutateBefore(f,'history',v=>v.executions[0].status='running')],
 ['original runtime profile differs',f=>mutateBefore(f,'runtime',v=>v.profileSha256=h('f'))]
];
for(const[name,change]of negatives)test('reject '+name,()=>{const f=fixture();change(f);assert.throws(()=>proof(f));});
test('lone malformed JSON never returns source text in classifier messages',()=>{const f=fixture();f.firstRaw=Buffer.from('SECRET_NEUTRAL_MARKER');refresh(f);
 assert.throws(()=>proof(f),error=>error.code==='CODEX_SAVED_FIRST_UNREADABLE'&&!error.message.includes('SECRET_NEUTRAL_MARKER'));});
test('external pure DTO, booleans and clones cannot mint the private replay witness',()=>{
 const f=fixture(),p=proof(f);for(const v of [p,structuredClone(p),{},Object.freeze({qualified:true})])assert.throws(()=>consume(v,{prepared:f.prepared}));
});
test('monotonic source refuses rewinds, changed inherited lineage and reordered stages',()=>{
 const f=fixture(),beforeState=JSON.parse(f.beforeBytes.state);
 for(const state of [{...beforeState,position:{...beforeState.position,delivered:['a']}},{...beforeState,position:{...beforeState.position,inherited:['foreign']}},
  {...beforeState,position:{...beforeState.position,delivered:['b','a']}}])assert.throws(()=>currentState({state,beforeState,stageIds:['a','b','c','d','e']}));
});
