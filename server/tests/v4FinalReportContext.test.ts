/** Mechanical final-report projection only: no model, network or scientific judgment. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { prepareLimitedFinalReport, validateLimitedFinalReport } from "../src/v4/forwardCompletion.js";
import { selectResearchContext } from "../src/v4/researchContext.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { evidenceTextRepresentation } from "../src/v4/evidenceTextRepresentation.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import { workspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";

const sha=(s: string|Buffer)=>createHash("sha256").update(s).digest("hex");
const artifact=(id: string,kind: string,content: Record<string,unknown>): V4Artifact=>({id,kind,stageId:kind==="source_seed"?"reference_intake":"data_auto_acquisition",author:kind==="source_seed"?"user_seed":"local_mechanical",content,sha256:sha(JSON.stringify(content))});
const protocol={id:"manual-research-v1",definitionSha256:"d".repeat(64)} as V4StageProtocol;
function request(artifacts: V4Artifact[]): V4ProviderRequest {
  return {stageProtocolId:protocol.id,sessionId:"v4-final-projection-test",attemptId:"test-only",stageId:"final_report",kind:"author",modelId:"test-only",inputFingerprint:"a".repeat(64),
    subject:{kind:"source_scope",artifactId:artifacts[0].id},artifacts,requiredArtifactKinds:["final_report"],repairIssues:[],signal:new AbortController().signal,
    manualProvider:fixedManualProvider("test-only"),forwardRuntimePolicy:FORWARD_RUNTIME_POLICY_BINDING,
    forwardCompletion:{outcome:"technical_stop",issues:[{stageId:"data_intake_validation",kind:"technical_stop",reason:"Synthetic recorded intake failure, not a scientific result.",decisionAttemptId:null}]}};
}

test("limited report retains all text and adverse records while avoiding duplicate base64 input overflow", () => {
  const text=Array.from({length:5000},(_,i)=>sha(`synthetic unique line ${i}`)).join("");
  const evidence=artifact("external:complete","external_evidence",{record:{text,contentBase64:Buffer.from(text).toString("base64"),sourceIdentity:"synthetic-not-literature",failedChecks:["retain this adverse finding"]}});
  const req=request([evidence]),before=JSON.stringify(req);
  const prepared=prepareLimitedFinalReport(req,protocol);
  assert.ok(prepared.inputBytes<584000);
  assert.equal(prepared.contextTokens,1_000_000);assert.equal(prepared.maxOutputTokens,384_000);
  const actual=readResearchPromptSection(prepared.prompt,"AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
  assert.deepEqual(actual,[evidenceTextRepresentation(evidence,true)]);
  assert.equal((actual[0].content.record as Record<string,unknown>).text,text);
  assert.deepEqual(prepared.readArtifactIds,[evidence.id]);assert.equal(JSON.stringify(req),before);
});

test("limited report carries frozen retrieval facts without adding scientific response fields", () => {
  const req = request([artifact("seed", "source_seed", { summary: "Synthetic source only." })]);
  req.workspaceRetrievalBudget = workspaceRetrievalBudget(4);
  req.remainingReadingBudget = { requests: 1, artifactAccess: 0 };
  const prepared = prepareLimitedFinalReport(req, protocol);
  assert.deepEqual(prepared.workspaceRetrievalBudget, workspaceRetrievalBudget(4));
  assert.match(prepared.prompt, /TASK RETRIEVAL BUDGET: \{"limit":4,"used":4,"remaining":0\}/);
  assert.match(prepared.prompt, /REMAINING READING BUDGET: \{"requests":1,"artifactAccess":0\}/);
  assert.equal(prepared.responseTemplate.workspaceRetrievalBudget, undefined);
  assert.equal(prepared.responseTemplate.workspaceToolCapability, undefined);
  assert.equal(prepared.promptSha256, sha(prepared.prompt));
  assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
});

test("limited report shares the ordinary evidence projection and explicitly preserves seed text and binary identity", () => {
  const seedText="Original source: \\(q=2r\\).\n不可截断。\n", binary=Buffer.from([0,255,128,0,1,2,3]);
  const seed=artifact("seed","source_seed",{files:[{text:seedText,contentBase64:Buffer.from(seedText).toString("base64")}],claimedIdentity:"synthetic source"});
  const external=artifact("external:binary","external_evidence",{record:{text:"Extracted text is not byte-equivalent to this binary fixture.",contentBase64:binary.toString("base64"),nested:[{text:"full nested text",contentBase64:Buffer.from("full nested text").toString("base64")}],failedChecks:["unresolved"]}});
  const adverse=artifact("derivation_review:derivation_review","derivation_review",{status:"failed",finding:"Complete adverse artifact must be retained.",evidenceIds:[seed.id]});
  const req=request([seed,external,adverse]),before=JSON.stringify(req),prepared=prepareLimitedFinalReport(req,protocol);
  const actual=readResearchPromptSection(prepared.prompt,"AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
  assert.deepEqual(actual,[evidenceTextRepresentation(seed,true),evidenceTextRepresentation(external),adverse]);
  const record=actual[1].content.record as Record<string,unknown>, raw=record.rawRepresentation as Record<string,unknown>;
  assert.equal(record.contentBase64,undefined);assert.equal(raw.sha256,sha(binary));assert.equal(raw.bytes,binary.length);assert.equal(raw.suppliedAs,"raw_binary_omitted_not_read");
  assert.match(prepared.prompt,/complete text|Complete text/);assert.match(prepared.prompt,/not visual inspection|not visually read/);
  assert.deepEqual(evidenceTextRepresentation(seed),seed,"Ordinary source-stage behavior does not change.");
  assert.equal(JSON.stringify(req),before);
});

test("limited selection retains the factual inventory without claiming to read every inventoried artifact", () => {
  const seed=artifact("seed","source_seed",{text:"Original bytes are preserved but not scientifically cited."});
  const old=artifact("old:uncited","old_scientific_authority",{text:"Not in this final report's scientific closure."});
  const decisive=artifact("evidence:decisive","support",{text:"Complete decisive evidence."});
  const contract=artifact("research_target_contract:research_contract_bundle","research_contract_bundle",{target:"Synthetic frozen target."});
  const adverse={...artifact("derivation_execution:workflow_downgrade:1","workflow_downgrade",{evidenceIds:[decisive.id],authoredResponse:"Complete original adverse response."}),stageId:"derivation_execution"};
  const inventory={...artifact("final_report:workflow_completion_record","workflow_completion_record",{schemaVersion:"v4-limited-final-report-v1",deliveryMode:"local_factual_fallback",scientificAcceptance:false,publicationReady:false,evidenceIds:[seed.id,old.id,decisive.id,adverse.id],stageLedger:[{stageId:"derivation_execution",status:"failed"}]}),stageId:"final_report"};
  const req={...request([seed,old,contract,decisive,adverse,inventory]),subject:{kind:"research_target" as const,artifactId:contract.id}},before=JSON.stringify(req),prepared=prepareLimitedFinalReport(req,protocol);
  assert.deepEqual(prepared.readArtifactIds,[contract.id,decisive.id,adverse.id,inventory.id]);
  const decoded=readResearchPromptSection(prepared.prompt,"AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS");
  assert.deepEqual(decoded,[contract,decisive,adverse,inventory]);
  const omitted=readResearchPromptSection(prepared.prompt,"OMITTED_IDENTITIES_NOT_READ") as Array<{id:string;reason:string;immutableArtifactPath:string}>;
  assert.deepEqual(omitted.map(x=>x.id),[seed.id,old.id]);
  assert(omitted.every(x=>x.reason.includes("not_read_in_this_request")&&x.immutableArtifactPath.endsWith(encodeURIComponent(x.id))));
  assert.equal(JSON.stringify(req),before);
  assert.throws(()=>selectResearchContext({...req,forwardCompletion:undefined}),/Complete accepted evidence_synthesis is required/);
  const answer=structuredClone(prepared.responseTemplate) as unknown as V4StageResult;
  const sections=answer.artifacts[0].content.sections as Record<string,string>;
  Object.keys(sections).forEach(key=>{sections[key]="Synthetic mechanical test, not science.";});
  answer.decision.summary="Synthetic complete limited report.";
  assert.doesNotThrow(()=>validateLimitedFinalReport(JSON.stringify(answer),{...req,preparedInput:prepared}));
  (answer.artifacts[0].content.evidenceIds as string[]).push(old.id);
  assert.throws(()=>validateLimitedFinalReport(JSON.stringify(answer),{...req,preparedInput:prepared}),/cite only/);
});

test("only the exact local factual completion inventory is exempt from scientific citation traversal", () => {
  const old=artifact("old:decisive","support",{text:"Must be supplied for an actual citation."});
  const inventory={...artifact("final_report:workflow_completion_record","workflow_completion_record",{schemaVersion:"v4-limited-final-report-v1",deliveryMode:"local_factual_fallback",scientificAcceptance:false,publicationReady:false,evidenceIds:[old.id]}),stageId:"final_report"};
  for(const change of [{id:"other:record"},{author:"externally_supplied"},{stageId:"other"},{kind:"other_record"},{content:{...inventory.content,scientificAcceptance:true}}]){
    const altered={...inventory,...change} as V4Artifact;
    const review=artifact("computation_review:computation_review","computation_review",{status:"failed",evidenceIds:[altered.id]});
    const prepared=prepareLimitedFinalReport(request([old,altered,review]),protocol);
    assert(prepared.readArtifactIds.includes(old.id));
  }
});

test("limited report still rejects genuinely oversized complete text without truncating or raising capacity", () => {
  const text=Array.from({length:10500},(_,i)=>sha(`unique oversized synthetic ${i}`)).join("");
  const req=request([artifact("external:large","external_evidence",{record:{text,contentBase64:Buffer.from(text).toString("base64")}})]),before=JSON.stringify(req);
  assert.throws(()=>prepareLimitedFinalReport(req,protocol),/exceeds the pinned input capacity/);
  assert.equal(JSON.stringify(req),before);
});
