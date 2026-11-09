// Narrow success-body technical marker handling; every fetch is injected.
// The separate authorFailureBridge test drives the real producer/HTTP relay/engine path.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import path from "node:path";
import {pathToFileURL} from "node:url";
import test from "node:test";
import {LightweightTransport} from "../../src/lightweight/transport.js";
import {OutcomeUnknownError, ProviderFailure, type AuthorNoAnswerEvidence, type ProviderRequest} from "../../src/lightweight/types.js";
import type {ModelConfig} from "../../src/types.js";

const protocol=await import(pathToFileURL(path.resolve("../tools/lightweight/blind/relayFailure.mjs")).href) as {
  relayFailureError(conflict?:boolean,kind?:string,evidence?:AuthorNoAnswerEvidence):{error:Record<string,unknown>};
};
const model:ModelConfig={id:"synthetic-live",label:"Synthetic",provider:"openai-compatible",model:"synthetic-live",baseUrl:"http://127.0.0.1:1/v1",contextWindowTokens:1_000_000,maxOutputTokens:384_000};
const request:ProviderRequest={callId:"call-00000000-0000-4000-8000-000000000002",stageId:"idea_generation",model:{id:model.id},requestText:"SYNTHETIC exact original request.\n",signal:new AbortController().signal};
const sha=(text:string)=>createHash("sha256").update(text).digest("hex");
const evidence:AuthorNoAnswerEvidence={schemaVersion:"cooperative-author-no-answer-v1",code:"SELECTED_MODEL_AT_CAPACITY",taskId:"lw-00000000-0000-4000-8000-000000000001",callId:request.callId,stageId:request.stageId,modelId:model.id,requestSha256:sha(request.requestText),failureSha256:sha("original host terminal event"),claimSha256:sha("exclusive claim"),workerId:"/root/synthetic_worker"};
const payload=()=>protocol.relayFailureError(false,"cooperative_no_answer",structuredClone(evidence));
function provider(value:unknown,selected:ModelConfig=model){
  return new LightweightTransport({models:[selected],fetch:(async()=>new Response(" \n\t"+JSON.stringify(value),{status:200,headers:{"content-type":"application/json"}})) as typeof fetch});
}
const unknown=(error:unknown)=>error instanceof Error&&!(error instanceof ProviderFailure);

test("exact producer error payload under HTTP200 whitespace becomes author_no_answer, not not_sent, answer, or zero usage",async()=>{
  await assert.rejects(provider(payload()).send(request),(error:unknown)=>{
    assert(error instanceof ProviderFailure);assert.equal(error.kind,"author_no_answer");assert.equal(error.httpStatus,200);
    assert.deepEqual(error.options.authorNoAnswer,evidence);assert.equal(error.options.localRefusal,undefined);
    assert.match(error.message,/unknown usage/);return true;
  });
});

for(const field of ["callId","stageId","modelId","requestSha256","failureSha256","claimSha256","code","schemaVersion","taskId"] as const){
  test(`foreign or malformed ${field} remains unknown`,async()=>{
    const body=payload(),value=body.error.evidence as Record<string,unknown>;
    value[field]=field.endsWith("Sha256")?"invalid":field==="callId"?"call-00000000-0000-4000-8000-000000000009":field==="taskId"?"not-a-task":"different";
    await assert.rejects(provider(body).send(request),unknown);
  });
}

for(const changed of ["top-extra","error-extra","evidence-extra","message","type","error-code","choices","usage","missing-proof"]){
  test(`${changed} cannot grant retry authority`,async()=>{
    const body=payload() as {error:Record<string,unknown>;[key:string]:unknown};
    if(changed==="top-extra")body.extra=true;
    else if(changed==="error-extra")body.error.extra=true;
    else if(changed==="evidence-extra")(body.error.evidence as Record<string,unknown>).extra=true;
    else if(changed==="message")body.error.message="model at capacity";
    else if(changed==="type")body.error.type="error";
    else if(changed==="error-code")body.error.code="capacity";
    else if(changed==="choices")body.choices=[{message:{content:"possible answer"},finish_reason:"stop"}];
    else if(changed==="usage")body.usage={prompt_tokens:1};
    else delete body.error.evidence;
    await assert.rejects(provider(body).send(request),unknown);
  });
}

test("the same marker from an external endpoint or a non-live model is not trusted",async()=>{
  const external={...model,baseUrl:"https://api.example.invalid/v1",apiKey:"synthetic-unused-key"};
  await assert.rejects(provider(payload(),external).send(request),unknown);
  const plain={...model,id:"synthetic",apiKey:"synthetic-unused-key"},body=payload();(body.error.evidence as Record<string,unknown>).modelId=plain.id;
  await assert.rejects(provider(body,plain).send({...request,model:{id:plain.id}}),unknown);
});

test("ordinary Native terminal failure, explicit unknown and conflict markers all retain unknown outcome",async()=>{
  for(const value of [protocol.relayFailureError(),protocol.relayFailureError(false,"outcome_unknown"),protocol.relayFailureError(true)])
    await assert.rejects(provider(value).send(request),unknown);
});

test("a capacity marker after streamed answer text preserves the partial answer and never permits retry",async()=>{
  const parts=[{choices:[{delta:{content:"Real partial text"}}]},payload()];
  const transport=new LightweightTransport({models:[model],fetch:(async()=>new Response(parts.map(p=>"data: "+JSON.stringify(p)+"\n\n").join(""),{headers:{"content-type":"text/event-stream"}})) as typeof fetch});
  await assert.rejects(transport.send(request),(error:unknown)=>{
    assert(error instanceof OutcomeUnknownError);assert.equal(error.receivedText,"Real partial text");return true;
  });
});
