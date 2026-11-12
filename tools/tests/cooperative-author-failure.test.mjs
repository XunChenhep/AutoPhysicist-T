// Owned neutral files only. No author, Native, provider, historical task or model call.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import test from "node:test";
import {COOPERATIVE_CAPACITY_MESSAGE, COOPERATIVE_RESPONSE_CONTRACT, claimCooperativeAuthorAnswer,
  publishCooperativeAuthorFailure, readRelayFailure, relayFailureError, relayFailureName} from "../lightweight/blind/relayFailure.mjs";
import {waitForLiveRelayResponseFile} from "../live-relay-wait.mjs";

const sha=b=>createHash("sha256").update(b).digest("hex"), json=v=>JSON.stringify(v,null,2)+"\n";
function fixture(t) {
  const tmp=fs.realpathSync(os.tmpdir()), root=fs.realpathSync(fs.mkdtempSync(path.join(tmp,"ap-cooperative-failure-")));
  t.after(()=>{assert.equal(path.dirname(root),tmp);assert(path.basename(root).startsWith("ap-cooperative-failure-"));fs.rmSync(root,{recursive:true,force:true});});
  const receiverRoot=path.join(root,"controller"),tasksRoot=path.join(root,"tasks"),relayRuntime=path.join(root,"relay"),label="p0001",modelId="synthetic-live";
  const taskId="lw-00000000-0000-4000-8000-000000000001",callId="call-00000000-0000-4000-8000-000000000002",stageId="idea_generation",workerId="/root/synthetic_worker";
  const packetDir=path.join(receiverRoot,"packets",label),taskRoot=path.join(tasksRoot,taskId),call=path.join(taskRoot,"calls",callId),receiver=path.join(receiverRoot,"receiver");
  for(const dir of [packetDir,receiver,call,path.join(taskRoot,"run"),path.join(taskRoot,"service","timers"),...['inbox','outbox','done'].map(x=>path.join(relayRuntime,x))])fs.mkdirSync(dir,{recursive:true});
  const request=Buffer.from("SYNTHETIC cooperative request; no research.\n"),relayId="12345";
  const wire=Buffer.from(json({id:relayId,relayModel:modelId,requestedModel:modelId,request:{model:modelId,messages:[{role:"user",content:request.toString("utf8")}]}}));
  const packet={label,model:modelId,taskId,taskRoot,callId,stageId,packet:packetDir,requestSha256:sha(request),requestBytes:request.length,relayRuntime,relayId,relayFile:`req-${relayId}.json`,relaySha256:sha(wire),
    answerFile:path.join(packetDir,"answer.raw.txt"),ackFile:path.join(packetDir,"read-ack.json"),parts:[{file:"part-001.txt",bytes:request.length,sha256:sha(request)}]};
  const dispatch={label,taskId,callId,requestSha256:sha(request),agentId:workerId,forkTurns:"none",responseContract:COOPERATIVE_RESPONSE_CONTRACT,sharedTerminalGate:"publish.claim.json"};
  const event={agents:[{agent_name:workerId,agent_status:{errored:COOPERATIVE_CAPACITY_MESSAGE}}]};
  const meta={schemaVersion:1,callId,stageId,status:"sent",channel:"api",model:{id:modelId}},state={openCall:{callId},position:{stageId},machine:{kind:"executing",activity:"model_call"}},
    control={auto:false,request:"none",modelId},timer={callId,ended:null,endedAt:null,deadlineAt:new Date(Date.now()+60_000).toISOString()};
  const put=(file,value)=>fs.writeFileSync(file,json(value));
  fs.writeFileSync(path.join(relayRuntime,"inbox",packet.relayFile),wire);fs.writeFileSync(path.join(packetDir,"request.md"),request);
  fs.writeFileSync(path.join(packetDir,"part-001.txt"),request);fs.writeFileSync(path.join(call,"request.md"),request);
  put(path.join(packetDir,"packet.json"),packet);put(path.join(receiver,`${label}.dispatch.json`),dispatch);
  const eventFile=path.join(receiver,`${label}.failure-event.json`),claimFile=path.join(packetDir,"publish.claim.json"),sidecar=path.join(relayRuntime,"outbox",relayFailureName(relayId));
  const save=()=>{put(path.join(taskRoot,"task.json"),{flowId:"autophysicist-lightweight",taskId});put(path.join(call,"meta.json"),meta);put(path.join(taskRoot,"run/state.json"),state);put(path.join(taskRoot,"control.json"),control);put(path.join(taskRoot,`service/timers/${callId}.json`),timer);};save();
  const options={receiverRoot,label,tasksRoot,relayRuntime,modelId};
  const read=(outbox="outbox",done="done")=>readRelayFailure({outbox:path.join(relayRuntime,outbox),done:path.join(relayRuntime,done),id:relayId,model:modelId,requestSha256:sha(wire)});
  const answer=()=>{fs.writeFileSync(packet.answerFile,"Original synthetic answer.\n");put(packet.ackFile,{requestSha256:packet.requestSha256,requestBytes:packet.requestBytes,partsRead:["part-001.txt"],joinedBytesVerified:true,joinedHashVerified:true});};
  return{root,options,receiver,packetDir,taskRoot,call,relayRuntime,packet,dispatch,event,eventFile,claimFile,sidecar,meta,state,control,timer,put,save,read,answer};
}

test("producer binds an actual explicit terminal event, preserves it, and failure publication is idempotent before and after relay archive",t=>{
  const f=fixture(t);f.put(f.eventFile,f.event);const raw=fs.readFileSync(f.eventFile);
  const result=publishCooperativeAuthorFailure(f.options);assert.equal(result.notified,true);assert.equal(result.alreadyNotified,false);
  assert.deepEqual(fs.readFileSync(path.join(f.packetDir,"failure.event.json")),raw);
  const claim=fs.readFileSync(f.claimFile),sidecar=fs.readFileSync(f.sidecar),read=f.read();assert.equal(read.conflict,false);assert.deepEqual(read.cooperativeNoAnswer,result.evidence);
  const body=relayFailureError(false,"cooperative_no_answer",read.cooperativeNoAnswer);assert.equal(body.error.type,"live_relay_cooperative_author_no_answer");assert.equal(body.error.evidence.failureSha256,sha(raw));assert.equal(Object.hasOwn(body,"choices"),false);
  assert.equal(publishCooperativeAuthorFailure(f.options).alreadyNotified,true);
  fs.renameSync(f.sidecar,path.join(f.relayRuntime,"done",path.basename(f.sidecar)));
  fs.renameSync(path.join(f.relayRuntime,"inbox",f.packet.relayFile),path.join(f.relayRuntime,"done",`req-${f.packet.relayId}-author_failed.json`));
  f.meta.status="no_response_confirmed";f.save();assert.equal(publishCooperativeAuthorFailure(f.options).alreadyNotified,true);
  assert.deepEqual(fs.readFileSync(f.claimFile),claim);assert.deepEqual(fs.readFileSync(path.join(f.relayRuntime,"done",path.basename(f.sidecar))),sidecar);
});

test("actual relay file wait consumes the producer notification without turning it into assistant content",async t=>{
  const f=fixture(t);f.put(f.eventFile,f.event);publishCooperativeAuthorFailure(f.options);
  const result=await waitForLiveRelayResponseFile({responsePath:path.join(f.relayRuntime,"outbox",`resp-${f.packet.relayId}.txt`),deadlineAtMs:Date.now()+1000,pollMs:10,signal:new AbortController().signal,readFailure:()=>f.read()});
  assert.equal(result.status,"author_failed");assert.equal(result.failure.cooperativeNoAnswer.callId,f.packet.callId);
});

for(const fault of ["no-event","alive","other-worker","generic-error","event-extra","oversize","old-contract","foreign-call","foreign-model","invalid-stage","oversized-model","changed-request","changed-part","stopped","expired","already-received","raw-answer","ack","partial","task-answer","published","outbox-answer","done-answer","finish-sidecar"]){
  test(`failure producer refuses ${fault} before claiming or publishing`,t=>{
    const f=fixture(t);f.put(f.eventFile,f.event);
    if(fault==="no-event")fs.unlinkSync(f.eventFile);
    else if(fault==="alive"){f.event.agents[0].agent_status="running";f.put(f.eventFile,f.event);}
    else if(fault==="other-worker"){f.event.agents[0].agent_name="/root/other";f.put(f.eventFile,f.event);}
    else if(fault==="generic-error"){f.event.agents[0].agent_status.errored="network disconnected";f.put(f.eventFile,f.event);}
    else if(fault==="event-extra"){f.event.extra="untrusted";f.put(f.eventFile,f.event);}
    else if(fault==="oversize")fs.writeFileSync(f.eventFile,"x".repeat(16385));
    else if(fault==="old-contract"){delete f.dispatch.responseContract;f.put(path.join(f.receiver,"p0001.dispatch.json"),f.dispatch);}
    else if(fault==="foreign-call")f.state.openCall.callId="call-00000000-0000-4000-8000-000000000009";
    else if(fault==="foreign-model")f.meta.model.id="other-live";
    else if(fault==="invalid-stage"){
      f.packet.stageId="9invalid";f.meta.stageId="9invalid";f.state.position.stageId="9invalid";f.put(path.join(f.packetDir,"packet.json"),f.packet);
    }
    else if(fault==="oversized-model"){
      const long="x".repeat(200)+"-live";f.options.modelId=long;f.packet.model=long;f.meta.model.id=long;f.control.modelId=long;
      const file=path.join(f.relayRuntime,"inbox",f.packet.relayFile),wire=JSON.parse(fs.readFileSync(file,"utf8"));
      wire.relayModel=long;wire.requestedModel=long;wire.request.model=long;f.put(file,wire);f.packet.relaySha256=sha(fs.readFileSync(file));f.put(path.join(f.packetDir,"packet.json"),f.packet);
    }
    else if(fault==="changed-request")fs.appendFileSync(path.join(f.call,"request.md"),"changed");
    else if(fault==="changed-part")fs.appendFileSync(path.join(f.packetDir,"part-001.txt"),"changed");
    else if(fault==="stopped")f.control.request="stop";
    else if(fault==="expired")f.timer.deadlineAt="2000-01-01T00:00:00Z";
    else if(fault==="already-received")f.meta.status="received";
    else if(fault==="raw-answer")fs.writeFileSync(f.packet.answerFile,"possible answer");
    else if(fault==="ack")f.put(f.packet.ackFile,{});
    else if(fault==="partial")fs.writeFileSync(path.join(f.call,"partial-answer.txt"),"partial");
    else if(fault==="task-answer")fs.writeFileSync(path.join(f.call,"answer.txt"),"answer");
    else if(fault==="published")f.put(path.join(f.receiver,"p0001.published.json"),{});
    else if(fault==="outbox-answer"||fault==="done-answer")fs.writeFileSync(path.join(f.relayRuntime,fault==="done-answer"?"done":"outbox",`resp-${f.packet.relayId}.txt`),"answer");
    else if(fault==="finish-sidecar")f.put(path.join(f.relayRuntime,"outbox",`resp-${f.packet.relayId}.finish.json`),{});
    f.save();assert.throws(()=>publishCooperativeAuthorFailure(f.options));assert.equal(fs.existsSync(f.claimFile),false);assert.equal(fs.existsSync(f.sidecar),false);
  });
}

test("answer and failure share one exclusive claim; duplicate answer claim is read-only and a changed answer cannot reclaim",t=>{
  const f=fixture(t);f.answer();const claim=claimCooperativeAuthorAnswer(f.options);assert.equal(claim.publicationAuthorized,true);
  const original=fs.readFileSync(f.claimFile);const repeated=claimCooperativeAuthorAnswer(f.options);assert.equal(repeated.alreadyClaimed,true);assert.equal(repeated.publicationAuthorized,false);
  f.put(f.eventFile,f.event);assert.throws(()=>publishCooperativeAuthorFailure(f.options));assert.deepEqual(fs.readFileSync(f.claimFile),original);assert.equal(fs.existsSync(f.sidecar),false);
  fs.unlinkSync(f.eventFile);fs.appendFileSync(f.packet.answerFile,"changed");assert.throws(()=>claimCooperativeAuthorAnswer(f.options));
});

function auxiliaryFixture(t, activity="tools") {
  const f=fixture(t),blockedCallId="call-00000000-0000-4000-8000-000000000003",source=path.join(f.taskRoot,"calls",blockedCallId);
  fs.mkdirSync(source);f.put(path.join(source,"meta.json"),{callId:blockedCallId,stageId:f.packet.stageId,status:"received",receipt:{receivedAt:new Date().toISOString()}});
  f.meta.technicalRescue={attempt:1,blockedCallId};f.state.openCall.callId=blockedCallId;f.state.machine.activity=activity;
  f.packet.role="technical_rescue";f.packet.technicalRescue=f.meta.technicalRescue;f.put(path.join(f.packetDir,"packet.json"),f.packet);
  const journalFile=path.join(f.taskRoot,"run","technical-rescue",f.packet.stageId,"01.json"),startedAt=new Date().toISOString();
  fs.mkdirSync(path.dirname(journalFile),{recursive:true});
  const journal={schemaVersion:2,taskId:f.packet.taskId,stageId:f.packet.stageId,attempt:1,callId:f.packet.callId,blockedCallId,
    answerSha256:"a".repeat(64),sourceBinding:"b".repeat(64),startedAt,outcome:"started",detail:"Synthetic derived record damage",
    derivedFiles:[{kind:"round",sha256:null,repair:true},{kind:"outside",sha256:"c".repeat(64),repair:false}],
    history:[{outcome:"started",at:startedAt,detail:"Synthetic derived record damage"}]};
  f.put(journalFile,journal);f.save();f.answer();return{...f,source,journalFile,journal};
}

for(const activity of ["tools","model_call"]){
  test(`the existing exact auxiliary repair answer retains its shared claim during ${activity}`,t=>{
    const f=auxiliaryFixture(t,activity);assert.equal(claimCooperativeAuthorAnswer(f.options).publicationAuthorized,true);
    assert.equal(claimCooperativeAuthorAnswer(f.options).publicationAuthorized,false);
  });
}
for(const auxiliary of [false,true]){
  test(`pause preserves the already dispatched ${auxiliary?"auxiliary":"ordinary"} answer and the science-only failure boundary`,t=>{
    const f=auxiliary?auxiliaryFixture(t):fixture(t);if(!auxiliary)f.answer();f.control.request="pause";f.save();
    assert.equal(claimCooperativeAuthorAnswer(f.options).publicationAuthorized,true);
    const paused=auxiliary?auxiliaryFixture(t):fixture(t);if(auxiliary){fs.unlinkSync(paused.packet.answerFile);fs.unlinkSync(paused.packet.ackFile);}
    paused.control.request="pause";paused.save();paused.put(paused.eventFile,paused.event);
    if(auxiliary){assert.throws(()=>publishCooperativeAuthorFailure(paused.options));assert.equal(fs.existsSync(paused.claimFile),false);}
    else {
      assert.equal(publishCooperativeAuthorFailure(paused.options).notified,true);assert.equal(paused.read().conflict,false);
      assert.equal(fs.existsSync(path.join(paused.receiver,"p0001.published.json")),false);assert.equal(fs.existsSync(path.join(paused.relayRuntime,"outbox",`resp-${paused.packet.relayId}.txt`)),false);
      assert.equal(JSON.parse(fs.readFileSync(path.join(paused.taskRoot,"control.json"),"utf8")).request,"pause");
    }
  });
  test(`a pause between both ${auxiliary?"auxiliary":"ordinary"} success checks does not leave a false blocked claim`,t=>{
    const f=auxiliary?auxiliaryFixture(t):fixture(t);if(!auxiliary)f.answer();const write=fs.writeFileSync;let injected=false;
    fs.writeFileSync=function(file,...args){
      const result=write.call(this,file,...args);
      if(file===f.claimFile){injected=true;f.control.request="pause";f.save();}
      return result;
    };
    try{assert.equal(claimCooperativeAuthorAnswer(f.options).publicationAuthorized,true);assert.equal(injected,true);}
    finally{fs.writeFileSync=write;}
    assert.equal(JSON.parse(fs.readFileSync(f.claimFile,"utf8")).kind,"answer");
  });
  test(`stop still withholds a fresh ${auxiliary?"auxiliary":"ordinary"} answer publication`,t=>{
    const f=auxiliary?auxiliaryFixture(t):fixture(t);if(!auxiliary)f.answer();f.control.request="stop";f.save();
    assert.throws(()=>claimCooperativeAuthorAnswer(f.options));assert.equal(fs.existsSync(f.claimFile),false);
  });
}
test("a pause between both science failure checks still preserves the bound terminal event without publishing an answer",t=>{
  const f=fixture(t);f.put(f.eventFile,f.event);const write=fs.writeFileSync;let injected=false;
  fs.writeFileSync=function(file,...args){
    const result=write.call(this,file,...args);if(file===f.claimFile){injected=true;f.control.request="pause";f.save();}return result;
  };
  try{assert.equal(publishCooperativeAuthorFailure(f.options).notified,true);assert.equal(injected,true);}
  finally{fs.writeFileSync=write;}
  assert.equal(f.read().conflict,false);assert.equal(JSON.parse(fs.readFileSync(f.claimFile,"utf8")).kind,"technical_no_answer");
  assert.equal(fs.existsSync(path.join(f.receiver,"p0001.published.json")),false);
  assert.equal(fs.existsSync(path.join(f.relayRuntime,"outbox",`resp-${f.packet.relayId}.txt`)),false);
});
for(const fault of ["blocked","source-status","source-stage","source-receipt","journal-call","journal-task","journal-attempt","journal-ended","journal-kind","packet-role","state","failure"]){
  test(`auxiliary answer compatibility refuses ${fault} without authorizing publication`,t=>{
    const f=auxiliaryFixture(t);
    if(fault==="blocked")f.state.openCall.callId=f.packet.callId;
    else if(fault.startsWith("source-")){
      const file=path.join(f.source,"meta.json"),v=JSON.parse(fs.readFileSync(file,"utf8"));
      if(fault==="source-status")v.status="unknown";else if(fault==="source-stage")v.stageId="novelty_check";else delete v.receipt;f.put(file,v);
    }
    else if(fault==="journal-call")f.journal.callId="call-00000000-0000-4000-8000-000000000009";
    else if(fault==="journal-task")f.journal.taskId="lw-00000000-0000-4000-8000-000000000009";
    else if(fault==="journal-attempt")f.journal.attempt=2;
    else if(fault==="journal-ended")f.journal.endedAt=new Date().toISOString();
    else if(fault==="journal-kind")f.journal.schemaVersion=3;
    else if(fault==="packet-role"){f.packet.role="science";f.put(path.join(f.packetDir,"packet.json"),f.packet);}
    else if(fault==="state")f.state.machine.activity="committing";
    f.put(f.journalFile,f.journal);f.save();
    if(fault==="failure"){
      fs.unlinkSync(f.packet.answerFile);fs.unlinkSync(f.packet.ackFile);f.put(f.eventFile,f.event);assert.throws(()=>publishCooperativeAuthorFailure(f.options));
    } else assert.throws(()=>claimCooperativeAuthorAnswer(f.options));
    assert.equal(fs.existsSync(f.claimFile),false);
  });
}

test("late answer after a failure is a retained terminal conflict, never a new success or retry authority",t=>{
  const f=fixture(t);f.put(f.eventFile,f.event);publishCooperativeAuthorFailure(f.options);f.answer();
  assert.throws(()=>claimCooperativeAuthorAnswer(f.options));assert.equal(f.read().conflict,true);
  assert.equal(relayFailureError(true).error.code,"LIVE_RELAY_TERMINAL_CONFLICT");
});

for(const late of ["partial","accepted-answer","publication","outbox-finish","done-finish","meta-receipt","meta-partial"]){
  test(`a late ${late} fences the already published failure as a terminal conflict`,t=>{
    const f=fixture(t);f.put(f.eventFile,f.event);publishCooperativeAuthorFailure(f.options);
    if(late==="partial")fs.writeFileSync(path.join(f.call,"partial-answer.txt"),"partial");
    else if(late==="accepted-answer")fs.writeFileSync(path.join(f.call,"answer.txt"),"answer");
    else if(late==="publication")f.put(path.join(f.receiver,"p0001.published.json"),{});
    else if(late==="meta-receipt"){f.meta.receipt={receivedAt:new Date().toISOString()};f.save();}
    else if(late==="meta-partial"){f.meta.partialAnswerPath="calls/partial-answer.txt";f.save();}
    else f.put(path.join(f.relayRuntime,late==="done-finish"?"done":"outbox",`resp-${f.packet.relayId}.finish.json`),{});
    const read=f.read();assert.equal(read.conflict,true);assert.equal(read.cooperativeNoAnswer.callId,f.packet.callId);
    assert.throws(()=>publishCooperativeAuthorFailure(f.options));
  });
}

test("a packet-path rewrite after failure publication cannot redirect the late-answer fence",t=>{
  const f=fixture(t);f.put(f.eventFile,f.event);publishCooperativeAuthorFailure(f.options);
  const before=fs.readFileSync(path.join(f.packetDir,"packet.json"));f.packet.taskRoot=path.join(f.root,"foreign",f.packet.taskId);
  f.put(path.join(f.packetDir,"packet.json"),f.packet);assert.equal(f.read(),null);
  fs.writeFileSync(path.join(f.packetDir,"packet.json"),before);assert.equal(f.read().conflict,false);
});

test("a retained nonterminal observation is not failure authority and does not block the actual answer",t=>{
  const f=fixture(t);f.event.agents[0].agent_status="running";f.put(f.eventFile,f.event);assert.throws(()=>publishCooperativeAuthorFailure(f.options));
  f.answer();assert.equal(claimCooperativeAuthorAnswer(f.options).publicationAuthorized,true);
});

test("the actual in-flight model binding survives a future ChairAI selection or an engine default",t=>{
  for(const selected of [null,"different-future-live"]){
    const f=fixture(t);f.control.modelId=selected;f.save();f.put(f.eventFile,f.event);
    assert.equal(publishCooperativeAuthorFailure(f.options).evidence.modelId,f.packet.model);
  }
});

test("a changed dispatch/event/claim is never consumed as a valid capacity marker",t=>{
  for(const target of ["dispatch","event","claim"]){
    const f=fixture(t);f.put(f.eventFile,f.event);publishCooperativeAuthorFailure(f.options);
    const file=target==="dispatch"?path.join(f.receiver,"p0001.dispatch.json"):target==="event"?f.eventFile:f.claimFile;
    fs.appendFileSync(file," ");assert.equal(f.read(),null);
  }
});

// An explicitly declared future terminal contract. These are synthetic host
// fixtures, never attestations retrofitted to historical or scientific records.
function diagnosticFixture(t) {
  const f=fixture(t);
  f.dispatch.terminalDiagnosticContract="terminal_incomplete_packet_no_answer_v1";
  f.put(path.join(f.receiver,"p0001.dispatch.json"),f.dispatch);
  const ack={requestSha256:f.packet.requestSha256,requestBytes:f.packet.requestBytes,partsRead:[],joinedBytesVerified:false,joinedHashVerified:false};
  f.put(f.packet.ackFile,ack);
  const completion={schemaVersion:"cooperative-author-terminal-diagnostic-v1",outcome:"no_deliverable_answer",taskId:f.packet.taskId,
    callId:f.packet.callId,stageId:f.packet.stageId,requestSha256:f.packet.requestSha256,acknowledgementSha256:sha(fs.readFileSync(f.packet.ackFile))};
  const event={agents:[{agent_name:f.dispatch.agentId,agent_status:{completed:JSON.stringify(completion)}}]};
  f.put(f.eventFile,event);return{...f,ack,completion,event};
}

test("confirmed terminal diagnostic preserves incomplete ACK and recovers only through the existing exclusive failure claim",t=>{
  const f=diagnosticFixture(t),originalAck=fs.readFileSync(f.packet.ackFile),rawEvent=fs.readFileSync(f.eventFile);
  const result=publishCooperativeAuthorFailure(f.options);
  assert.equal(result.evidence.code,"TERMINAL_PACKET_INCOMPLETE");assert.equal(result.alreadyNotified,false);
  assert.deepEqual(fs.readFileSync(f.packet.ackFile),originalAck);assert.deepEqual(fs.readFileSync(path.join(f.packetDir,"failure.event.json")),rawEvent);
  assert.equal(f.read().conflict,false);assert.equal(f.read().cooperativeNoAnswer.code,"TERMINAL_PACKET_INCOMPLETE");
  assert.equal(publishCooperativeAuthorFailure(f.options).alreadyNotified,true);
});

for(const fault of ["no-contract","ack-only","running","paths-only","extra-final-text","foreign-worker","foreign-task","foreign-call","foreign-stage","foreign-request","ack-hash","ack-extra","ack-complete","ack-order","ack-unknown-part","raw-answer","partial","expired","stopped"]){
  test(`completed diagnostic refuses ${fault} without claiming a terminal publication`,t=>{
    const f=diagnosticFixture(t);
    if(fault==="no-contract"){delete f.dispatch.terminalDiagnosticContract;f.put(path.join(f.receiver,"p0001.dispatch.json"),f.dispatch);}
    else if(fault==="ack-only")fs.unlinkSync(f.eventFile);
    else if(fault==="running")f.event.agents[0].agent_status="running";
    else if(fault==="paths-only")f.event.agents[0].agent_status.completed=f.packet.answerFile+"\n"+f.packet.ackFile;
    else if(fault==="extra-final-text")f.event.agents[0].agent_status.completed+="\nA possible scientific answer.";
    else if(fault==="foreign-worker")f.event.agents[0].agent_name="/root/foreign";
    else if(fault==="foreign-task")f.completion.taskId="lw-00000000-0000-4000-8000-000000000009";
    else if(fault==="foreign-call")f.completion.callId="call-00000000-0000-4000-8000-000000000009";
    else if(fault==="foreign-stage")f.completion.stageId="reference_intake";
    else if(fault==="foreign-request")f.completion.requestSha256="a".repeat(64);
    else if(fault==="ack-hash")fs.appendFileSync(f.packet.ackFile," ");
    else if(fault.startsWith("ack-")){
      if(fault==="ack-extra")f.ack.answer="Possible answer";
      if(fault==="ack-complete"){f.ack.partsRead=["part-001.txt"];f.ack.joinedBytesVerified=true;f.ack.joinedHashVerified=true;}
      if(fault==="ack-order")f.ack.partsRead=["part-002.txt"];
      if(fault==="ack-unknown-part")f.ack.partsRead=["foreign.txt"];
      f.put(f.packet.ackFile,f.ack);f.completion.acknowledgementSha256=sha(fs.readFileSync(f.packet.ackFile));
    }
    else if(fault==="raw-answer")fs.writeFileSync(f.packet.answerFile,"Potential answer.");
    else if(fault==="partial")fs.writeFileSync(path.join(f.call,"partial-answer.txt"),"Potential partial.");
    else if(fault==="expired")f.timer.deadlineAt="2000-01-01T00:00:00Z";
    else if(fault==="stopped")f.control.request="stop";
    if(fault.startsWith("foreign-")&&fault!=="foreign-worker"||fault.startsWith("ack-")&&fault!=="ack-hash"&&fault!=="ack-only")
      f.event.agents[0].agent_status.completed=JSON.stringify(f.completion);
    if(fault!=="ack-only")f.put(f.eventFile,f.event);
    f.save();assert.throws(()=>publishCooperativeAuthorFailure(f.options));assert.equal(fs.existsSync(f.claimFile),false);assert.equal(fs.existsSync(f.sidecar),false);
  });
}

test("diagnostic evidence pins ACK bytes after publication and fences late answers and claims",t=>{
  for(const fault of ["ack-change","late-answer","answer-claimed-first"]){
    const f=diagnosticFixture(t);
    if(fault==="answer-claimed-first"){
      const event=fs.readFileSync(f.eventFile);fs.unlinkSync(f.eventFile);
      f.answer();claimCooperativeAuthorAnswer(f.options);const claim=fs.readFileSync(f.claimFile);fs.writeFileSync(f.eventFile,event);
      assert.throws(()=>publishCooperativeAuthorFailure(f.options));assert.deepEqual(fs.readFileSync(f.claimFile),claim);continue;
    }
    publishCooperativeAuthorFailure(f.options);
    if(fault==="ack-change"){fs.appendFileSync(f.packet.ackFile," ");assert.equal(f.read(),null);}
    else {fs.writeFileSync(f.packet.answerFile,"Potential late answer");assert.equal(f.read().conflict,true);assert.throws(()=>claimCooperativeAuthorAnswer(f.options));}
    assert.throws(()=>publishCooperativeAuthorFailure(f.options));
  }
});

test("an observed matching terminal diagnostic vetoes a later answer even after its ACK is replaced",t=>{
  const f=diagnosticFixture(t),eventBytes=fs.readFileSync(f.eventFile);
  f.answer();
  assert.throws(()=>claimCooperativeAuthorAnswer(f.options),"An immutable terminal no-deliverable statement cannot be displaced by a new ACK.");
  assert.throws(()=>publishCooperativeAuthorFailure(f.options),"The changed ACK cannot authorize retry either.");
  assert.deepEqual(fs.readFileSync(f.eventFile),eventBytes);assert.equal(fs.existsSync(f.claimFile),false);assert.equal(fs.existsSync(f.sidecar),false);
});

test("matching diagnostic still vetoes with missing ACK, while unrelated malformed or unbound events allow the valid answer",t=>{
  const missing=diagnosticFixture(t);fs.unlinkSync(missing.packet.ackFile);fs.writeFileSync(missing.packet.answerFile,"Late raw answer");
  assert.throws(()=>claimCooperativeAuthorAnswer(missing.options),/terminal failure event/);assert.equal(fs.existsSync(missing.claimFile),false);
  for(const kind of ["malformed","foreign-worker","foreign-call"]){
    const f=diagnosticFixture(t);f.answer();
    if(kind==="malformed")f.event.agents[0].agent_status.completed="Unrelated malformed metadata";
    if(kind==="foreign-worker")f.event.agents[0].agent_name="/root/unrelated";
    if(kind==="foreign-call"){f.completion.callId="call-00000000-0000-4000-8000-000000000009";f.event.agents[0].agent_status.completed=JSON.stringify(f.completion);}
    f.put(f.eventFile,f.event);assert.equal(claimCooperativeAuthorAnswer(f.options).publicationAuthorized,true);
  }
});

test("a diagnostic observed during the answer claim prevents authorization even when its ACK has changed",t=>{
  const f=diagnosticFixture(t),event=fs.readFileSync(f.eventFile);fs.unlinkSync(f.eventFile);f.answer();
  const write=fs.writeFileSync;let injected=false;
  fs.writeFileSync=function(file,...args){const result=write.call(this,file,...args);if(file===f.claimFile){injected=true;write(f.eventFile,event,{flag:"wx"});}return result;};
  try{assert.throws(()=>claimCooperativeAuthorAnswer(f.options),/terminal failure event/);assert.equal(injected,true);}
  finally{fs.writeFileSync=write;}
  assert.equal(fs.existsSync(f.sidecar),false);assert.throws(()=>publishCooperativeAuthorFailure(f.options));
});
