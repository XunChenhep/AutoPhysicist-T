// SYNTHETIC ONLY. The copied-module loader seam substitutes exactly two named
// stock dependencies on owned temporary paths. It proves neither real replay,
// qualification, deployment, scientific correctness nor Native admission.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { promises as fs } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { RECONNECT_AUTO_SUPERVISION_SCHEMA, validateCodexReconnectAutoPermit, inspectCodexReconnectAutoContinuationDto,
  reconnectAutoHistoricalClosedEligible, assertCodexReconnectAutoBoundary } from "../../lightweight/blind/codexReconnectAutoContinuation.mjs";
import { ACTION, CLASSIFICATION, SCHEMA, RECORD_NAME } from "../../lightweight/blind/rejectedReconnectContinuation.mjs";
import { CODEX_STDOUT_RECONNECT_POLICY } from "../../lightweight/blind/codexStdoutReconnect.mjs";
import { AUTO_CODEX_SCHEMA, decideAuto, runAutoCodex, readAutoTaskSample } from "../../lightweight/blind/auto-codex.mjs";

const HASH="a".repeat(64),OLD_HASH="b".repeat(64),TASK="lw-11111111-1111-4111-8111-111111111111";
const OLD="call-22222222-2222-4222-8222-222222222222",NEXT="call-33333333-3333-4333-8333-333333333333";
const sourceFile=fileURLToPath(new URL("../../lightweight/blind/codexReconnectAutoContinuation.mjs",import.meta.url));
const SOURCE_SHA="ebee67b2ea52ee0fd2520246d149525a6c9d1d85325e27147dae20ba6a29eb87";
// The immutable pre-timing candidate remains 83fa1e63677da5d064e160af738bf1b4110ba69e47fb681f03b8cbdbae675b36.
// This mechanical seam pins reviewed production Auto, including report-only timing, typed refusal diagnostics and recorded task-root lookup.
// The task-root-only delta was independently reconstructed byte-for-byte from the previous 3f00802ca0fb2b2467f4bcc346f796d6f911ab8f4199078deeb4b3d31e174954 source.
// M330 reviewed delta: select the explicit recovered-HTTP policy and retain
// the profile-bound window policy on failure. The prior production pin was
// 4100b4cbe1696622a8b6fb75cc5de9803baf34edb07c08d6c88bada97adc87e8.
const AUTO_SHA="7d41758f59da6b78656262fb0986192f2917566e30d7664b69a97486b5fbeced";
const sha=b=>createHash("sha256").update(b).digest("hex"),raw=v=>Buffer.from(JSON.stringify(v,null,2)+"\n");
const ref=(file,b)=>({file,sha256:sha(b)}),fullRef=(file,b)=>({...ref(file,b),bytes:b.length});
const marker=seq=>({action:"auto-on",seq,accepted:true});
const budget=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!["auto","request","updatedAt"].includes(k)).sort(([a],[b])=>a<b?-1:a>b?1:0));

function fixture(root=path.join(os.tmpdir(),"reconnect-auto-pure-not-created")) {
  const run=path.join(root,"run"),instance=path.join(root,"instance"),taskRoot=path.join(instance,"app-data/lightweight/tasks",TASK);
  const stageOrder=Array.from({length:25},(_,i)=>"neutral_stage_"+i),delivered=stageOrder.slice(0,11),stage=stageOrder[11];
  const baselineControl={schemaVersion:1,modelId:"neutral-model",reviewerModelId:null,roundCap:8,requestLimit:80,costLimit:null,timeLimitMs:null,
    writingReserveRequests:null,writingReserveCost:null,writingReserveTimeMs:null,stopAfterStageId:null,auto:false,request:"stop",updatedAt:"2026-10-12T00:00:00.000Z"};
  const liveControl={...baselineControl,auto:true,request:"none"};
  const taskIdentity={taskId:TASK,createdReleaseFingerprint:HASH},taskRaw=raw(taskIdentity),source={kind:"fresh",inheritedPrefix:[],identitySha256:sha(taskRaw)};
  const pinSet={adapterFingerprint:OLD_HASH,driverSha256:OLD_HASH,nodeSha256:HASH,runSha256:HASH,
    prepare:{file:path.join(root,"prepare.json"),sha256:HASH},profile:{file:path.join(root,"profile.json"),sha256:HASH},releaseFingerprint:HASH,commit:"c".repeat(40)};
  const previous={schemaVersion:AUTO_CODEX_SCHEMA,operationId:"neutral-e6",task:TASK,epoch:6,mode:"rotation",kind:"stopped",passedUnattended:false,
    errorCode:"AUTO_CODEX_AUTHOR_FAILED_OR_INTERRUPTED",autoControl:marker(1),pins:pinSet,requests:[],finalBoundary:{head:{records:3,sha256:HASH,runSha256:HASH},
      source,budget:budget(liveControl),openCallId:OLD,deliveredPrefix:delivered,requests:[{label:"req-0028",state:"dispatched",claims:1}]}};
  const previousRaw=raw(previous),previousRef=ref(path.join(run,"auto-codex/neutral-e6.json"),previousRaw);
  const oldMeta={schemaVersion:1,callId:OLD,stageId:stage,status:"sent_after_stop",model:{id:"neutral-model"},channel:"api",releaseFingerprint:HASH,
    plan:{purpose:"stage"},resolution:{exit:"retry_after_check",at:"2026-10-12T00:00:01.000Z"}};
  const oldTimer={schemaVersion:1,callId:OLD,timeoutMs:5400000,extensions:[],startedAt:"2026-10-12T00:00:00.000Z",
    deadlineAt:"2026-10-12T01:30:00.000Z",ended:"stopped",endedAt:"2026-10-12T00:00:00.500Z"},timerRaw=raw(oldTimer);
  const successorIdentity={label:"req-0029",engine:{taskId:TASK,callId:NEXT,stageId:stage,modelId:"neutral-model"}},identityRaw=raw(successorIdentity);
  const snapshotFile=path.join(root,"post-stop-control.json"),controlRaw=raw(baselineControl);
  const record={schemaVersion:SCHEMA,label:"req-0028",passedUnattended:false,authorMutationAuthorized:false,strictAcceptance:false,
    historyPrefix:{count:4,lastSha256:HASH},evidenceRefs:{postStop:{controlRef:fullRef(snapshotFile,controlRaw)}}};
  const recordRaw=raw(record),proofRef=ref(path.join(run,"state/req-0028",RECORD_NAME),recordRaw);
  const intent="control-intents/intent-neutral.json";
  const publicOn=seq=>({seq,sha256:HASH,kind:"operator_input",inputKind:"auto_on",evidence:{[intent]:HASH},control:{action:"auto-on",task:TASK,accepted:true,
    method:"POST",path:`/api/v4/lightweight/tasks/${TASK}/auto`,status:200,body:{enabled:true},operatorEvents:[],releaseHeader:HASH,intent}});
  const chain=Array.from({length:10},(_,i)=>({seq:i+1,sha256:HASH,kind:"transition"}));chain[0]=publicOn(1);
  chain[4]={seq:5,sha256:HASH,previousSha256:HASH,kind:"recovery",action:ACTION,req:"req-0028",continuation:{file:`state/req-0028/${RECORD_NAME}`,sha256:proofRef.sha256},
    evidence:{[`state/req-0028/${RECORD_NAME}`]:proofRef.sha256}};
  chain[5]={seq:6,sha256:HASH,kind:"transition",req:"req-0028",to:"closed"};chain[9]=publicOn(10);
  const observedHead={records:10,sha256:HASH,runSha256:HASH};
  const permit={schemaVersion:RECONNECT_AUTO_SUPERVISION_SCHEMA,kind:"rejected-reconnect-continuation",run,task:TASK,epoch:7,predecessor:previousRef,
    previousAdapter:{fingerprint:OLD_HASH,driverSha256:OLD_HASH,nodeSha256:HASH},currentAdapter:{fingerprint:HASH,driverSha256:HASH,nodeSha256:HASH},
    head:observedHead,source,budget:budget(liveControl),recovery:{req:"req-0028",proof:proofRef},successor:{req:"req-0029",callId:NEXT},autoOn:{seq:1},newAutoOn:{seq:10}};
  const permitRaw=raw(permit),reference=ref(path.join(run,"checkpoints/reconnect-supervision.json"),permitRaw);
  const replay={qualified:true,eligibleContinuationOnly:true,pending:null,recordRef:fullRef(proofRef.file,recordRaw),record,label:"req-0028",classification:CLASSIFICATION,
    passedUnattended:false,authorMutationAuthorized:false,strictAcceptance:false,registered:{seq:5,chainSha256:HASH},originalClose:{seq:6,chainSha256:HASH},proof:{
      classification:CLASSIFICATION,originalStrictPassed:false,completedRejectedAuthor:true,reconnectDiagnosticsOnly:true,stdoutReconnectPolicy:CODEX_STDOUT_RECONNECT_POLICY,
      fullPacketMechanics:true,normalExitCleanupConfirmed:true,oldAuthorNeverRepublishedOrReused:true,noOldAnswerExtractionOrPublication:true,
      engineCall:{taskId:TASK,callId:OLD,stageId:stage,modelId:"neutral-model",status:"sent_after_stop"},profileRef:pinSet.profile,taskIdentityRef:{sha256:source.identitySha256},
      timerRef:fullRef(path.join(taskRoot,"service/timers",`${OLD}.json`),timerRaw),
      stop:{seq:4,chainSha256:HASH},deliveredPrefix:{stages:delivered},continuation:{eligible:true,pending:null,resume:{seq:7},exit:{seq:8},
        successor:{callId:NEXT},intake:{seq:9,label:"req-0029",identityRef:fullRef(path.join(run,"state/req-0029/identity.json"),identityRaw)},autoOn:{seq:10,chainSha256:HASH}}}};
  const state={schemaVersion:1,requestShape:"full",identityUnverifiedAccepted:false,position:{stageId:stage,delivered},openCall:{callId:NEXT,stageId:stage},machine:{kind:"executing",activity:"model_call"}};
  const options={reference,permitRaw,previousRaw,replay,chain,oldMeta,oldTimer,successorIdentity,baselineControl,liveControl,taskIdentity,state,stageOrder,observedHead};
  const config={schemaVersion:AUTO_CODEX_SCHEMA,mode:"supervised",run,instance,task:TASK,epoch:7,operationId:"neutral-e7",adapterRoot:root,supervision:reference,predecessor:previousRef,
    ...pinSet,adapterFingerprint:HASH,driverSha256:HASH};
  const current={head:observedHead,epoch:6,source,budget:permit.budget,auto:true,controlRequest:"none",stop:false,stopped:false,lock:false,intents:false,historyFailure:false,
    requests:[{label:"req-0028",state:"closed",claims:1},{label:"req-0029",state:"queued",claims:0}],openCallId:NEXT,
    actions:[{action:"claim",req:"req-0029"}],machineKind:"executing",activity:"model_call",stageCount:25,deliveredCount:11};
  return {options,permit,config,current,previous,run,instance,taskRoot,recordRaw,controlRaw,taskRaw,identityRaw,timerRaw};
}
const repin=f=>{f.options.permitRaw=raw(f.permit);f.options.reference={...f.options.reference,sha256:sha(f.options.permitRaw)};f.config.supervision=f.options.reference;};

test("consistent synthetic proof remains untrusted and cannot authorize closed history or a boundary",()=>{
  const f=fixture(),candidate=inspectCodexReconnectAutoContinuationDto(f.options);
  assert.equal(candidate.qualified,false);assert.equal(candidate.launchAuthorized,false);assert.equal(candidate.freshReplayEstablished,false);
  assert.equal(reconnectAutoHistoricalClosedEligible(candidate,f.current.requests[0],f.current.head),false);
  assert.throws(()=>assertCodexReconnectAutoBoundary({continuation:candidate,phase:"startup",previous:f.previous,config:f.config,current:f.current}),{code:"CODEX_RECONNECT_AUTO_WITNESS_OR_HEAD"});
  assert.equal(decideAuto({...f.current,reconnectContinuation:{qualified:true,oldLabel:"req-0028"}}).action,"stop");
});
for(const [name,change]of [
  ["extra permit field",f=>{f.permit.qualified=true;repin(f);}],
  ["wrong schema",f=>{f.permit.schemaVersion="lightweight-auto-codex-supervision-v1";repin(f);}],
  ["wrong canonical proof path",f=>{f.permit.recovery.proof.file=path.join(f.run,"state/req-0027",RECORD_NAME);repin(f);}],
  ["different task",f=>{f.permit.task="lw-44444444-4444-4444-8444-444444444444";repin(f);}],
  ["changed model budget",f=>{f.permit.budget.modelId="other";repin(f);}],
  ["extra budget field",f=>{f.permit.budget.extra=true;repin(f);}],
  ["changed request cap",f=>{f.permit.budget.requestLimit=81;repin(f);}],
  ["changed source identity",f=>{f.permit.source.identitySha256=OLD_HASH;repin(f);}],
  ["different old adapter",f=>{f.permit.previousAdapter.fingerprint=HASH;repin(f);}],
  ["wrong epoch",f=>{f.permit.epoch=8;repin(f);}],
  ["wrong birth head",f=>{f.permit.head.sha256=OLD_HASH;repin(f);}],
  ["missing registration",f=>{f.options.chain=f.options.chain.filter(x=>x.seq!==5);}],
  ["duplicate registration",f=>{f.options.chain.push({...f.options.chain[4]});}],
  ["unqualified actual replay",f=>{f.options.replay.qualified=false;}],
  ["old answer reusable",f=>{f.options.replay.proof.oldAuthorNeverRepublishedOrReused=false;}],
  ["different successor",f=>{f.permit.successor.callId=OLD;repin(f);}],
  ["old meta received",f=>{f.options.oldMeta.status="received";}],
  ["old failed timer falsely answered",f=>{f.options.oldTimer.ended="answered";}],
  ["old failed timer extended",f=>{f.options.oldTimer.extensions.push({at:"2026-10-12T00:00:01.000Z",timeoutMs:6000000});}],
  ["unknown resolution",f=>{f.options.oldMeta.resolution.exit="continue";}],
  ["wrong public method",f=>{f.options.chain[9].control.method="PATCH";}],
  ["wrong public path",f=>{f.options.chain[9].control.path="/tasks/other/auto";}],
  ["refused public control",f=>{f.options.chain[9].control.accepted=false;}],
  ["unknown public HTTP outcome",f=>{f.options.chain[9].control.status=null;}],
  ["wrong release header",f=>{f.options.chain[9].control.releaseHeader=OLD_HASH;}],
  ["wrong control intent",f=>{f.options.chain[9].control.intent="elsewhere.json";}],
  ["old stopped operation already complete",f=>{f.previous.kind="complete";f.options.previousRaw=raw(f.previous);f.permit.predecessor.sha256=sha(f.options.previousRaw);repin(f);}],
  ["later control not part of authority",f=>{f.options.chain.push({seq:11,sha256:HASH,kind:"operator_input"});f.options.observedHead={records:11,sha256:HASH,runSha256:HASH};}]
])test(`synthetic consistency refuses ${name}`,()=>{const f=fixture();change(f);assert.throws(()=>inspectCodexReconnectAutoContinuationDto(f.options),e=>/^CODEX_RECONNECT_AUTO_/.test(e.code));});

async function ownedCleanup(root) {
  assert.ok(path.basename(root).startsWith("reconnect-auto-neutral-"));
  const walk=async dir=>{for(const entry of await fs.readdir(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);const s=await fs.lstat(file);if(s.isDirectory()&&!s.isSymbolicLink())await walk(file);else await fs.unlink(file);}await fs.rmdir(dir);};
  await walk(root);
}

test("SYNTHETIC copied-module loader mints owned witness; clones, drift, extra failure and marker changes remain refused",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"reconnect-auto-neutral-")),f=fixture(root);
  const put=async(file,b)=>{await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,b,{flag:"wx"});};
  try{
    await put(f.options.reference.file,f.options.permitRaw);await put(f.permit.predecessor.file,f.options.previousRaw);await put(f.permit.recovery.proof.file,f.recordRaw);
    await put(f.options.replay.record.evidenceRefs.postStop.controlRef.file,f.controlRaw);await put(path.join(f.taskRoot,"task.json"),f.taskRaw);
    await put(path.join(f.taskRoot,"calls",OLD,"meta.json"),raw(f.options.oldMeta));await put(f.options.replay.proof.continuation.intake.identityRef.file,f.identityRaw);
    await put(f.options.replay.proof.timerRef.file,f.timerRaw);
    await put(path.join(f.taskRoot,"control.json"),raw(f.options.liveControl));await put(path.join(f.taskRoot,"run/state.json"),raw(f.options.state));
    await put(path.join(f.instance,"shared/lightweight-flow/definition.json"),raw({stages:f.options.stageOrder}));
    const original=await fs.readFile(sourceFile,"utf8");assert.equal(sha(original),SOURCE_SHA,"approved production helper bytes before the mechanical seam");
    const imports=[['import { loadRun } from "./run.mjs";','import { loadRun } from "./synthetic-stock.mjs";'],
      ['import { ACTION, CLASSIFICATION, SCHEMA, RECORD_NAME, replayRejectedReconnectContinuation } from "./rejectedReconnectContinuation.mjs";',
        'import { ACTION, CLASSIFICATION, SCHEMA, RECORD_NAME, replayRejectedReconnectContinuation } from "./synthetic-stock.mjs";']];
    let copy=original;
    for(const [before,after]of imports){assert.equal(copy.split(before).length,2);copy=copy.replace(before,after);}
    const remaining=['common.mjs','codexStdoutReconnect.mjs','plainPathBatch.mjs','readRegularBound.mjs'];
    for(const name of remaining)copy=copy.replace(`from "./${name}"`, `from "${pathToFileURL(path.join(path.dirname(sourceFile),name)).href}"`);
    let restored=copy;for(const name of remaining)restored=restored.replace(`from "${pathToFileURL(path.join(path.dirname(sourceFile),name)).href}"`,`from "./${name}"`);
    for(const [before,after]of imports)restored=restored.replace(after,before);assert.equal(restored,original,"only two named seam imports and necessary unchanged dependency relocation");
    const actual={dir:f.run,chain:f.options.chain,lastSha256:HASH,runSha256:HASH,config:{tasksRoot:path.dirname(f.taskRoot)},
      requests:[['req-0028',{label:'req-0028',state:'closed',claims:1}],['req-0029',{label:'req-0029',state:'queued',claims:0}]]};
    await put(path.join(root,"synthetic-stock.mjs"),`export const ACTION=${JSON.stringify(ACTION)},CLASSIFICATION=${JSON.stringify(CLASSIFICATION)},SCHEMA=${JSON.stringify(SCHEMA)},RECORD_NAME=${JSON.stringify(RECORD_NAME)};\nconst actual=${JSON.stringify(actual)},replay=${JSON.stringify(f.options.replay)};\nexport async function loadRun(run){if(run!==actual.dir)throw Error('SYNTHETIC scope');return {...actual,requests:new Map(actual.requests)};}\nexport async function replayRejectedReconnectContinuation(run,label,options){if(run.dir!==actual.dir||label!=='req-0028'||options.requireRegistration!==true)throw Error('SYNTHETIC replay scope');return replay;}\n`);
    await put(path.join(root,"owned-helper.mjs"),copy);
    const helper=await import(pathToFileURL(path.join(root,"owned-helper.mjs")).href);
    const loaded=await helper.loadCodexReconnectAutoContinuation({run:f.run,reference:f.options.reference}),w=loaded.continuation;
    assert.equal(helper.reconnectAutoHistoricalClosedEligible(w,f.current.requests[0],f.current.head),true);
    assert.equal(helper.reconnectAutoHistoricalClosedEligible(structuredClone(w),f.current.requests[0],f.current.head),false);
    assert.equal(helper.reconnectAutoHistoricalClosedEligible(w,{label:'req-0027',state:'closed',claims:1},f.current.head),false);
    assert.equal(helper.reconnectAutoHistoricalClosedEligible(w,f.current.requests[0],{...f.current.head,records:11}),false);
    assert.deepEqual(helper.assertCodexReconnectAutoBoundary({continuation:w,phase:'startup',previous:f.previous,config:f.config,current:f.current}),{originalMarker:marker(1),newMarker:marker(10)});
    assert.throws(()=>helper.assertCodexReconnectAutoBoundary({continuation:w,phase:'startup',previous:f.previous,config:f.config,current:{...f.current,historyFailure:true}}));
    assert.throws(()=>helper.assertCodexReconnectAutoBoundary({continuation:w,phase:'startup',previous:f.previous,config:f.config,current:{...f.current,requests:[...f.current.requests,{label:'req-0027',state:'closed',claims:1}]}}));
    const rotation={...f.previous,kind:'rotation',epoch:7,pins:{...f.previous.pins,adapterFingerprint:HASH,driverSha256:HASH},supervision:f.options.reference,operationalContinuation:true,
      reconnectAutoControl:marker(10),finalBoundary:{head:f.current.head},requests:Array.from({length:5},()=>({clean:true,published:true,engineUptake:true}))};
    const rotationConfig={...f.config,mode:'rotation',epoch:8};
    helper.assertCodexReconnectAutoBoundary({continuation:w,phase:'rotation',previous:rotation,config:rotationConfig,current:f.current});
    assert.throws(()=>helper.assertCodexReconnectAutoBoundary({continuation:w,phase:'rotation',previous:{...rotation,reconnectAutoControl:marker(9)},config:rotationConfig,current:f.current}));
    assert.throws(()=>helper.assertCodexReconnectAutoBoundary({continuation:structuredClone(w),phase:'startup',previous:f.previous,config:f.config,current:f.current}));
    const oldMetaBefore=await fs.readFile(path.join(f.taskRoot,'calls',OLD,'meta.json'));
    assert.equal(helper.reconnectAutoHistoricalMetaEligible(w,{taskRoot:f.taskRoot,task:TASK,releaseFingerprint:HASH,modelId:'neutral-model',meta:f.options.oldMeta}),true);
    assert.equal(helper.reconnectAutoHistoricalMetaEligible(w,{taskRoot:f.taskRoot,task:TASK,releaseFingerprint:HASH,modelId:'neutral-model',meta:{...f.options.oldMeta,status:'received'}}),false);
    assert.equal(helper.reconnectAutoHistoricalTimerEligible(w,{taskRoot:f.taskRoot,callId:OLD,timer:f.options.oldTimer}),true);
    assert.equal(helper.reconnectAutoHistoricalTimerEligible(w,{taskRoot:f.taskRoot,callId:OLD,timer:{...f.options.oldTimer,ended:'answered'}}),false);
    // Copy Auto with only import relocation and the owned helper import. This is
    // a test-only module identity seam, not production DI or admission evidence.
    const autoFile=fileURLToPath(new URL('../../lightweight/blind/auto-codex.mjs',import.meta.url)),autoOriginal=await fs.readFile(autoFile,'utf8');
    assert.equal(sha(autoOriginal),AUTO_SHA,'production Auto bytes before the mechanical seam');
    const autoRewrites=[];
    const autoCopy=autoOriginal.replace(/from "(\.{1,2}\/[^"\n]+)"/g,(whole,relative)=>{
      const target=relative==='./codexReconnectAutoContinuation.mjs'?path.join(root,'owned-helper.mjs'):path.resolve(path.dirname(autoFile),relative);
      const replacement=`from "${pathToFileURL(target).href}"`;autoRewrites.push([whole,replacement]);return replacement;
    });
    let autoRestored=autoCopy;for(const [before,after]of autoRewrites)autoRestored=autoRestored.replace(after,before);
    assert.equal(autoRestored,autoOriginal,'Auto source has only imports relocated, with one copied owned helper');
    await put(path.join(root,'owned-auto.mjs'),autoCopy);
    const auto=await import(pathToFileURL(path.join(root,'owned-auto.mjs')).href);
    const admitted={...f.current,reconnectContinuation:w};
    assert.deepEqual(auto.decideAuto(admitted),{action:'request',req:'req-0029'});
    assert.equal(auto.decideAuto({...admitted,reconnectContinuation:structuredClone(w)}).action,'stop');
    assert.equal(auto.decideAuto({...admitted,requests:[...admitted.requests,{label:'req-0027',state:'closed',claims:1}]}).action,'stop');
    const at=new Date(Date.now()-1000).toISOString(),nextMeta={schemaVersion:1,callId:NEXT,stageId:f.options.state.position.stageId,status:'sent',model:{id:'neutral-model'},
      channel:'api',releaseFingerprint:HASH,sentWith:{at,releaseFingerprint:HASH},plan:{purpose:'stage'}};
    const nextTimer={schemaVersion:1,callId:NEXT,timeoutMs:5400000,extensions:[],startedAt:at,deadlineAt:new Date(Date.parse(at)+5400000).toISOString(),ended:null,endedAt:null};
    await put(path.join(f.taskRoot,'calls',NEXT,'meta.json'),raw(nextMeta));await put(path.join(f.taskRoot,'service/timers',`${NEXT}.json`),raw(nextTimer));
    const sampleOptions={taskRoot:f.taskRoot,task:TASK,releaseFingerprint:HASH,modelId:'neutral-model',stages:f.options.stageOrder,
      expectedCallIds:[OLD,NEXT],reconnectContinuation:w,pendingWaitMs:0};
    const sample=await auto.readAutoTaskSample(sampleOptions);
    assert.equal(sample.calls.find(c=>c.callId===OLD).status,'sent_after_stop');assert.equal(sample.current.callId,NEXT);
    assert.deepEqual(await fs.readFile(f.options.replay.proof.timerRef.file),f.timerRaw);
    await fs.writeFile(f.options.replay.proof.timerRef.file,raw({...f.options.oldTimer,ended:'answered'}));
    await assert.rejects(auto.readAutoTaskSample(sampleOptions),{code:'AUTO_CODEX_REJECTED_OLD_TIMER_OR_ANSWER_CHANGED'});
    await fs.writeFile(f.options.replay.proof.timerRef.file,f.timerRaw);
    await put(path.join(f.taskRoot,'calls',OLD,'answer.txt'),Buffer.from('synthetic forbidden old answer'));
    await assert.rejects(auto.readAutoTaskSample(sampleOptions),{code:'AUTO_CODEX_REJECTED_OLD_TIMER_OR_ANSWER_CHANGED'});
    await fs.unlink(path.join(f.taskRoot,'calls',OLD,'answer.txt'));
    const terminal={...admitted,requests:[admitted.requests[0],{label:'req-0029',state:'audited',claims:1}],actions:[],machineKind:'flow_complete',openCallId:null,deliveredCount:25};
    const terminalApi={prepare:async()=>{},acquire:async()=>{},snapshot:async()=>terminal,predecessor:async()=>f.previous,reconnectControl:async()=>marker(10),begin:async()=>{},deployment:async()=>{},
      supervisionSchema:async()=>RECONNECT_AUTO_SUPERVISION_SCHEMA,finalAudit:async()=>({passed:false,passedUnattended:false,operationalContinuationComplete:true,rejectedReconnectContinuationComplete:true}),
      checkpoint:async x=>x,finish:async()=>{},release:async()=>{}};
    const complete=await auto.runAutoCodex(f.config,{api:terminalApi});
    assert.equal(complete.kind,'complete');assert.equal(complete.passedUnattended,false);assert.equal(complete.finalAudit.passed,false);
    assert.equal(complete.finalAudit.rejectedReconnectContinuationComplete,true);assert.deepEqual(complete.reconnectAutoControl,marker(10));
    await fs.writeFile(f.options.reference.file,Buffer.from('{}\n'));
    await assert.rejects(helper.loadCodexReconnectAutoContinuation({run:f.run,reference:f.options.reference}),e=>e.code==='CODEX_RECONNECT_AUTO_FILE_PIN');
    assert.deepEqual(await fs.readFile(path.join(f.taskRoot,'calls',OLD,'meta.json')),oldMetaBefore);
  }finally{await ownedCleanup(root);}
});

test("production sampler refuses a forged qualified reconnect DTO for old sent_after_stop history",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"reconnect-auto-neutral-")),f=fixture(root);
  try{for(const [file,value]of [[path.join(f.taskRoot,'task.json'),f.options.taskIdentity],[path.join(f.taskRoot,'run/state.json'),f.options.state],
    [path.join(f.taskRoot,'control.json'),f.options.liveControl],[path.join(f.taskRoot,'calls',OLD,'meta.json'),f.options.oldMeta]]){
      await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,raw(value),{flag:'wx'});}
    await assert.rejects(readAutoTaskSample({taskRoot:f.taskRoot,task:TASK,releaseFingerprint:HASH,modelId:'neutral-model',stages:f.options.stageOrder,
      reconnectContinuation:{qualified:true,oldLabel:'req-0028'},pendingWaitMs:0}),e=>e.code==='AUTO_CODEX_CALL_FAILURE_OR_RETRY');
  }finally{await ownedCleanup(root);}
});

test("generic permit shape remains scoped and source-only; no retry, model or scientific permission fields",()=>{
  const f=fixture();assert.equal(validateCodexReconnectAutoPermit(f.permit),f.permit);
  for(const name of ['launchAuthorized','qualified','retry','newGoal','modelFallback'])assert.throws(()=>validateCodexReconnectAutoPermit({...f.permit,[name]:true}));
});

test("neutral supervised loop refuses an untyped final success flag and never becomes unattended",async()=>{
  const f=fixture();let finalCalls=0,finished;
  const terminal={...f.current,requests:[],machineKind:'flow_complete',openCallId:null,deliveredCount:25};
  const api={prepare:async()=>{},acquire:async()=>{},snapshot:async()=>terminal,predecessor:async()=>f.previous,reconnectControl:async()=>marker(10),begin:async()=>{},deployment:async()=>{},
    supervisionSchema:async()=>RECONNECT_AUTO_SUPERVISION_SCHEMA,finalAudit:async()=>{finalCalls++;return {passed:false,passedUnattended:false,operationalContinuationComplete:true};},
    stoppedCheckpoint:async()=>terminal,finish:async report=>{finished=report;},release:async()=>{}};
  const report=await runAutoCodex(f.config,{api});assert.equal(finalCalls,1);assert.equal(report.kind,'stopped');assert.equal(report.passedUnattended,false);
  assert.equal(finished.errorCode,'AUTO_CODEX_FINAL_AUDIT_FAILED');assert.deepEqual(report.autoControl,marker(1));assert.deepEqual(report.reconnectAutoControl,marker(10));
});
