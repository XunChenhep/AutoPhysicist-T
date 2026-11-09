// Synthetic technical regression sources only. No real model/API/session is used.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CODEX_MODEL_SELECTION_POLICY as POLICY, codexLiveModelSelection, codexReplayModelSelection,
  validateCodexModelSelection, validateCodexModelSelectionPolicy } from '../lightweight/blind/codexModelSelection.mjs';
import { codexArguments, loadCodexInstruction, codexCollaborationModeInstructions } from '../lightweight/blind/codexChannel.mjs';
import { DIRECT_INPUT_PROTOCOL, TEXT_READ_PROTOCOL, LEGACY_READ_PROTOCOL } from '../lightweight/blind/codexReadTransport.mjs';
import { launchCodex } from '../lightweight/blind/codexLaunch.mjs';
import { writePacket } from '../lightweight/blind/packet.mjs';
import { sha256 } from '../lightweight/blind/common.mjs';
import { codexTechnicalContextIdentity, codexTechnicalFailureSummary, createCodexTechnicalFailureObserver,
  notifyCodexTechnicalFailure, CODEX_TECHNICAL_DIAGNOSTIC_POLICY as DIAGNOSTIC_POLICY } from '../lightweight/blind/codexTechnicalDiagnostic.mjs';
const SHA='a'.repeat(64), MODEL='synthetic-model', pin=()=>({cliVersion:'0.1.0-test',model:MODEL,
  base:{bytes:1,sha256:SHA},developers:[{bytes:1,sha256:SHA}]});
const seed=()=>({phase:'channel_audit',transport:'direct',launchSha256:SHA,completionSha256:SHA,
  findingCodes:['untested_codex_context'],expected:codexTechnicalContextIdentity(pin()),observed:codexTechnicalContextIdentity(pin()),wholeInitialInputObserved:true});
async function temporary(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'ap-model-diagnostic-neutral-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));return root;}
test('all transports add exactly one explicit model pair and preserve every other historical argument',()=>{
  const modelSelection=codexLiveModelSelection(MODEL,pin());
  for(const readerTransport of [DIRECT_INPUT_PROTOCOL,TEXT_READ_PROTOCOL,LEGACY_READ_PROTOCOL]){
    const options={packetDir:path.resolve('neutral-packet'),manifestFile:path.resolve('neutral-manifest.json'),readerFile:path.resolve('neutral-reader.mjs'),readerTransport};
    const old=codexArguments(options),now=codexArguments({...options,modelSelection}),at=now.indexOf('--model');
    assert.equal(now.filter(v=>v==='--model'||v==='-m').length,1);assert.equal(now[at+1],MODEL);
    const without=[...now];without.splice(at,2);assert.deepEqual(without,old);
  }
});
test('optional collaboration instructions preserve exact historical argv and only explicit false adds one native config pair',()=>{
  for(const readerTransport of [DIRECT_INPUT_PROTOCOL,TEXT_READ_PROTOCOL,LEGACY_READ_PROTOCOL]){
    const options={packetDir:path.resolve('neutral-packet'),manifestFile:path.resolve('neutral-manifest.json'),readerFile:path.resolve('neutral-reader.mjs'),readerTransport};
    const toml=value=>JSON.stringify(value.replace(/\\/g,'/'));
    const historical=['exec','--ignore-user-config','--ignore-rules','--sandbox','read-only','--skip-git-repo-check','-C',options.packetDir,'--json'];
    for(const name of ['memories','multi_agent','plugins','apps','hooks','shell_tool','unified_exec','workspace_dependencies','shell_snapshot','view_image','browser_use','computer_use','image_generation'])historical.push('--disable',name);
    historical.push('--enable','skip_host_skill_discovery','-c','web_search="disabled"','-c','approval_policy="never"');
    if(readerTransport!==DIRECT_INPUT_PROTOCOL)historical.push('-c',`mcp_servers.ap_packet.command=${toml(process.execPath)}`,'-c',`mcp_servers.ap_packet.args=[${toml(options.readerFile)},${toml(options.manifestFile)}]`);
    historical.push('-');
    assert.deepEqual(codexArguments(options),historical);
    for(const value of [undefined,null])assert.deepEqual(codexArguments({...options,includeCollaborationModeInstructions:value}),historical);
    const fixed=codexArguments({...options,includeCollaborationModeInstructions:false}),at=fixed.indexOf('include_collaboration_mode_instructions=false');
    assert.equal(fixed.filter(v=>v==='include_collaboration_mode_instructions=false').length,1);assert.equal(fixed[at-1],'-c');
    const without=[...fixed];without.splice(at-1,2);assert.deepEqual(without,historical);
  }
  assert.equal(codexCollaborationModeInstructions(),null);assert.equal(codexCollaborationModeInstructions(null),null);assert.equal(codexCollaborationModeInstructions(false),false);
  for(const value of [true,'false',0,{},[]])assert.throws(()=>codexArguments({includeCollaborationModeInstructions:value}),{code:'CODEX_COLLABORATION_MODE_OPTION_INVALID'});
});
test('invalid collaboration options reject before filesystem effects and explicit false is SHA-bound without spawning',async t=>{
  for(const includeCollaborationModeInstructions of [true,'false',0,{},[]])
    await assert.rejects(launchCodex({authorModel:MODEL,pin:pin(),includeCollaborationModeInstructions,manifestFile:path.resolve('MUST-NOT-READ-manifest.json')}),{code:'CODEX_COLLABORATION_MODE_OPTION_INVALID'});
  const root=await temporary(t),manifestFile=path.join(root,'manifest.json'),recordDir=path.join(root,'fixed-attempt');
  const manifest=await writePacket({packetDir:path.join(root,'packet'),requestBytes:Buffer.from('Neutral warehouse record transport.\n'),instruction:await loadCodexInstruction()});
  await fs.writeFile(manifestFile,JSON.stringify(manifest)+'\n');
  const result=await launchCodex({executable:path.join(root,'absent-NO-PROCESS.exe'),manifestFile,recordDir,sessionsRoot:path.join(root,'unused-sessions'),
    authorModel:MODEL,pin:pin(),readerTransport:DIRECT_INPUT_PROTOCOL,includeCollaborationModeInstructions:false,timeoutMs:1000});
  assert.equal(result.passed,false);assert.equal(result.nativeTranscript,null);
  const bytes=await fs.readFile(path.join(recordDir,'launch.json')),launch=JSON.parse(bytes),completion=JSON.parse(await fs.readFile(path.join(recordDir,'completion.json')));
  assert.equal(launch.includeCollaborationModeInstructions,false);assert.equal(completion.launchSha256,sha256(bytes));
  assert.deepEqual(launch.args,codexArguments({packetDir:manifest.packetDir,manifestFile,readerTransport:DIRECT_INPUT_PROTOCOL,modelSelection:launch.modelSelection,includeCollaborationModeInstructions:false}));
});
test('missing, injected or mismatched live model refuses before touching nonexistent manifest or process',async()=>{
  for(const authorModel of [undefined,null,'','other-model','--model=other','model\nreply','provider/model'])
    await assert.rejects(launchCodex({authorModel,pin:pin(),manifestFile:path.resolve('MUST-NOT-READ-manifest.json')}),{code:'CODEX_MODEL_SELECTION_REQUIRED'});
  await assert.rejects(launchCodex({authorModel:MODEL,pin:null}),{code:'CODEX_MODEL_SELECTION_REQUIRED'});
});
test('selection rejects unknown versions, extra keys, getters, symbols and prototype injection',()=>{
  for(const value of [{policy:'unknown',model:MODEL},{policy:POLICY,model:MODEL,extra:true},{policy:POLICY,model:'bad model'},null])
    assert.throws(()=>validateCodexModelSelection(value));
  const getter={policy:POLICY};Object.defineProperty(getter,'model',{enumerable:true,get(){throw new Error('Getter must not execute');}});
  assert.throws(()=>validateCodexModelSelection(getter),{code:'CODEX_MODEL_SELECTION_INVALID'});
  const symbol={policy:POLICY,model:MODEL};symbol[Symbol('unknown')]=true;assert.throws(()=>validateCodexModelSelection(symbol));
  assert.throws(()=>validateCodexModelSelection(Object.assign(Object.create({unknown:true}),{policy:POLICY,model:MODEL})));
});
test('legacy absence requires explicit historical replay and cannot mask malformed new selection',()=>{
  assert.throws(()=>codexReplayModelSelection({}),{code:'CODEX_MODEL_SELECTION_REQUIRED'});
  assert.equal(codexReplayModelSelection({},{historicalReplay:true}),null);
  for(const modelSelection of [null,{policy:'unknown',model:MODEL},{policy:POLICY,model:'other'}])
    assert.throws(()=>codexReplayModelSelection({modelSelection},{historicalReplay:true,expectedModel:MODEL}));
  assert.throws(()=>validateCodexModelSelectionPolicy(undefined));
  assert.equal(validateCodexModelSelectionPolicy(undefined,{allowHistorical:true}),undefined);
  assert.equal(validateCodexModelSelectionPolicy(POLICY),POLICY);
});
test('safe projection rejects raw fields, unknown enums, malformed fingerprints and false whole-input guesses',()=>{
  const out=codexTechnicalFailureSummary(seed());assert.equal(out.qualifiesOrAuthorizesRetry,false);assert.equal(out.wholeInitialInputObserved,true);
  for(const key of ['answer','preview','audit','stdout','transcript','nativeTranscript','path','tokens','fees','message'])
    assert.throws(()=>codexTechnicalFailureSummary({...seed(),[key]:'PRIVATE_SENTINEL'}));
  assert.throws(()=>codexTechnicalFailureSummary({...seed(),findingCodes:['unknown_finding']}));
  assert.throws(()=>codexTechnicalFailureSummary({...seed(),transport:'legacy'}));
  assert.throws(()=>codexTechnicalContextIdentity({...pin(),base:{bytes:1,sha256:[SHA]}}));
  assert.throws(()=>codexTechnicalContextIdentity({...pin(),base:{bytes:1,sha256:SHA,text:'PRIVATE_SENTINEL'}}));
  assert.throws(()=>codexTechnicalContextIdentity({...pin(),model:'C:/Users/private/session.jsonl'}));
  assert.equal(codexTechnicalFailureSummary({...seed(),wholeInitialInputObserved:null}).wholeInitialInputObserved,null);
});
test('unknown observers and callbacks for another launch cannot emit; callback failure never masks primary rejection',async()=>{
  let calls=0;const observer=createCodexTechnicalFailureObserver(SHA,async()=>{calls++;throw new Error('PRIVATE_SENTINEL');});
  await notifyCodexTechnicalFailure({},()=>seed(),SHA);await notifyCodexTechnicalFailure(observer,()=>seed(),'b'.repeat(64));assert.equal(calls,0);
  await notifyCodexTechnicalFailure(observer,()=>seed(),SHA);assert.equal(calls,1);
});
test('real launch producer writes exclusive redacted process-failure summary and exact versioned args without spawning',async t=>{
  const root=await temporary(t),manifestFile=path.join(root,'manifest.json'),recordDir=path.join(root,'new-attempt');
  const manifest=await writePacket({packetDir:path.join(root,'packet'),requestBytes:Buffer.from('Synthetic request only.\n'),instruction:await loadCodexInstruction()});
  await fs.writeFile(manifestFile,JSON.stringify(manifest)+'\n');
  const result=await launchCodex({executable:path.join(root,'absent-NO-PROCESS.exe'),manifestFile,recordDir,sessionsRoot:path.join(root,'unused-sessions'),
    authorModel:MODEL,pin:pin(),readerTransport:DIRECT_INPUT_PROTOCOL,technicalDiagnosticPolicy:DIAGNOSTIC_POLICY,timeoutMs:1000});
  assert.equal(result.passed,false);assert.equal(result.nativeTranscript,null);
  const launch=JSON.parse(await fs.readFile(path.join(recordDir,'launch.json'))),raw=await fs.readFile(path.join(recordDir,'failure-technical-summary.json'));
  const summary=JSON.parse(raw);assert.deepEqual(launch.modelSelection,{policy:POLICY,model:MODEL});
  assert.equal(launch.technicalDiagnosticPolicy,DIAGNOSTIC_POLICY);
  assert.equal(Object.hasOwn(result,'technicalFailureObserver'),true);
  assert.equal(Object.prototype.propertyIsEnumerable.call(result,'technicalFailureObserver'),false);
  assert.equal(JSON.stringify(result).includes('technicalFailureObserver'),false);
  assert.deepEqual(summary.findingCodes,['codex_launch_not_normally_completed']);assert.equal(summary.phase,'process_completion');
  assert.equal(summary.launchSha256,sha256(await fs.readFile(path.join(recordDir,'launch.json'))));
  assert.equal(summary.completionSha256,sha256(await fs.readFile(path.join(recordDir,'completion.json'))));
  assert.equal(summary.wholeInitialInputObserved,null);assert.equal(summary.expected.model,MODEL);assert.equal(summary.observed,null);
  assert.equal(raw.includes(Buffer.from(root)),false);assert.equal(Object.hasOwn(summary,'answer'),false);
});
test('unknown technical context yields fixed redacted diagnostic, preserving original failed verdict',async t=>{
  const root=await temporary(t),manifestFile=path.join(root,'manifest.json'),recordDir=path.join(root,'new-attempt');
  const manifest=await writePacket({packetDir:path.join(root,'packet'),requestBytes:Buffer.from('Synthetic request only.\n'),instruction:await loadCodexInstruction()});
  await fs.writeFile(manifestFile,JSON.stringify(manifest)+'\n');
  const result=await launchCodex({executable:path.join(root,'absent-NO-PROCESS.exe'),manifestFile,recordDir,sessionsRoot:path.join(root,'unused-sessions'),
    authorModel:MODEL,pin:{...pin(),cliVersion:'PRIVATE_SENTINEL'},readerTransport:DIRECT_INPUT_PROTOCOL,technicalDiagnosticPolicy:DIAGNOSTIC_POLICY,timeoutMs:1000});
  assert.equal(result.passed,false);const raw=await fs.readFile(path.join(recordDir,'failure-technical-summary.json'));
  const summary=JSON.parse(raw);assert.deepEqual(summary.findingCodes,['diagnostic_unknown_input_rejected']);
  assert.equal(summary.expected,null);assert.equal(summary.observed,null);assert.equal(raw.includes(Buffer.from('PRIVATE_SENTINEL')),false);
});
test('default and explicit-null failed launches retain the exact old file set and expose no observer',async t=>{
  const root=await temporary(t);
  for(const technicalDiagnosticPolicy of [undefined,null])for(const readerTransport of [LEGACY_READ_PROTOCOL,TEXT_READ_PROTOCOL,DIRECT_INPUT_PROTOCOL]){
    const id=`${technicalDiagnosticPolicy===null?'null':'default'}-${readerTransport}`,manifestFile=path.join(root,`${id}.json`),recordDir=path.join(root,`${id}-attempt`);
    const manifest=await writePacket({packetDir:path.join(root,`${id}-packet`),requestBytes:Buffer.from('Synthetic request only.\n'),instruction:await loadCodexInstruction(readerTransport)});
    await fs.writeFile(manifestFile,JSON.stringify(manifest)+'\n');
    const result=await launchCodex({executable:path.join(root,'absent-NO-PROCESS.exe'),manifestFile,recordDir,sessionsRoot:path.join(root,'unused-sessions'),
      authorModel:MODEL,pin:pin(),readerTransport,technicalDiagnosticPolicy,timeoutMs:1000});
    assert.equal(result.passed,false);assert.equal(Object.hasOwn(result,'technicalFailureObserver'),false);
    assert.deepEqual((await fs.readdir(recordDir)).sort(),['audit.json','completion.json','launch.json','stderr.txt','stdout.jsonl',
      ...(readerTransport===TEXT_READ_PROTOCOL?['capacity.json']:readerTransport===DIRECT_INPUT_PROTOCOL?['direct-input.json']:[])].sort());
    const launch=JSON.parse(await fs.readFile(path.join(recordDir,'launch.json')));
    assert.equal(Object.hasOwn(launch,'technicalDiagnosticPolicy'),false);assert.deepEqual(launch.modelSelection,{policy:POLICY,model:MODEL});
  }
});
test('unknown diagnostic opt-ins reject before the first filesystem read or write',async t=>{
  const lstat=t.mock.method(fs,'lstat',()=>{throw new Error('NO_FILESYSTEM_EFFECT_ALLOWED');});
  try{
    for(const technicalDiagnosticPolicy of ['unknown-policy',true,0,{},[]])
      await assert.rejects(launchCodex({authorModel:MODEL,pin:pin(),technicalDiagnosticPolicy,manifestFile:path.resolve('MUST-NOT-READ-manifest.json')}),
        {code:'CODEX_TECHNICAL_DIAGNOSTIC_INVALID'});
    assert.equal(lstat.mock.callCount(),0);
  }finally{lstat.mock.restore();}
});
