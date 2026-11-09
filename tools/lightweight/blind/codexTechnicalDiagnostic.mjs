// Pure, closed technical projection. Never pass complete audits, bodies, paths or Error objects.
import { createHash } from 'node:crypto';
export const CODEX_TECHNICAL_DIAGNOSTIC_SCHEMA = 'lightweight-codex-safe-technical-failure-v1';
export const CODEX_TECHNICAL_DIAGNOSTIC_POLICY = 'codex-safe-technical-failure-summary-v1';
const PHASES = ['process_completion','native_thread_identity','native_transcript_locator','channel_audit',
  'replay_artifact_binding','replay_native_completion','replay_channel_audit','replay_window_context','replay_whole_initial_input','technical_projection'];
const FINDINGS = new Set(['transcript_not_utf8','transcript_unsettled','transcript_malformed_line','not_fresh_codex_exec','author_cwd_not_packet',
  'context_not_read_only_single_turn','foreign_turn_record','unknown_message_content','context_unwitnessed','injected_project_context',
  'unknown_world_context','injected_world_context','unexpected_world_environment','untested_codex_context','unexpected_environment_context',
  'collaboration_mode_instructions_not_disabled',
  'world_environment_content_mismatch','operator_input_or_spawn_difference','direct_initial_input_not_exact_single_block',
  'unverifiable_agent_dispatch','unknown_transcript_record','unknown_response_item','direct_author_used_tool','unknown_message_role',
  'completion_unsettled_or_multiple_turns','final_delivery_mismatch','interruption_error_or_compaction','unknown_context_event',
  'tool_read_after_final_delivery','stdout_unreadable','cli_completion_not_confirmed','stdout_final_mismatch','stdout_reconnect_policy_invalid',
  'unknown_stdout_record','direct_stdout_tool_or_unknown_item','cli_item_error','packet_identity_changed','packet_manifest_changed',
  'packet_parts_changed','packet_path_or_bytes_unsafe','packet_file_changed','author_called_other_tool','read_outside_registered_packet',
  'tool_result_missing_or_duplicate','read_result_not_registered_whole_file','unpaired_tool_result','instruction_or_index_not_read',
  'request_not_read_whole','author_context_compacted','codex_launch_not_normally_completed','native_thread_identity_rejected',
  'native_transcript_unavailable','channel_audit_unavailable','replay_artifact_binding_rejected','replay_native_completion_rejected',
  'replay_fresh_audit_rejected','replay_window_mismatch','replay_context_pin_mismatch','replay_whole_initial_input_rejected',
  'diagnostic_unknown_input_rejected']);
const SHA = /^[a-f0-9]{64}$/;
const need = ok => { if (!ok) throw Object.assign(new Error('Technical diagnostic input refused.'), { code:'CODEX_TECHNICAL_DIAGNOSTIC_INVALID' }); };
const sha = value => createHash('sha256').update(value).digest('hex');
export function validateCodexTechnicalDiagnosticPolicy(value) {
  need(value === null || value === CODEX_TECHNICAL_DIAGNOSTIC_POLICY);
  return value;
}
function record(value, keys) {
  need(value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype,null].includes(Object.getPrototypeOf(value)));
  const descriptors = Object.getOwnPropertyDescriptors(value), actual = Reflect.ownKeys(descriptors);
  need(actual.length === keys.length && actual.every(k => typeof k === 'string' && keys.includes(k)));
  const out = {}; for (const k of keys) { const d=descriptors[k]; need(d && Object.hasOwn(d,'value') && d.enumerable); out[k]=d.value; } return out;
}
function list(value, max) {
  need(Array.isArray(value)); const d=Object.getOwnPropertyDescriptors(value), n=d.length?.value;
  need(Number.isSafeInteger(n) && n>=0 && n<=max && Reflect.ownKeys(d).length===n+1);
  const out=[];for(let i=0;i<n;i++){need(d[i]&&Object.hasOwn(d[i],'value'));out.push(d[i].value);}return out;
}
const digest = v => typeof v === 'string' && SHA.test(v);
const nullableDigest = v => v === null || digest(v);
const cli = v => v === null || typeof v === 'string' && /^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}(?:-[A-Za-z0-9][A-Za-z0-9.-]{0,47})?$/.test(v);
const model = v => v === null || typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);
function fingerprint(v) { const r=record(v,['bytes','sha256']);need(Number.isSafeInteger(r.bytes)&&r.bytes>=0&&digest(r.sha256));return r; }
export function codexTechnicalContextIdentity(value) {
  if(value===null)return null;
  need(value!==undefined&&typeof value==='object');
  const withWorld=Object.hasOwn(Object.getOwnPropertyDescriptors(value),'world');
  const r=record(value,['cliVersion','model','base','developers',...(withWorld?['world']:[])]);
  need(cli(r.cliVersion)&&model(r.model));
  const base=r.base===null?null:fingerprint(r.base),developers=list(r.developers,64).map(fingerprint),world=withWorld?fingerprint(r.world):null;
  return {cliVersion:r.cliVersion,model:r.model,sha256:sha(JSON.stringify(value)),baseSha256:base?.sha256??null,
    developerSha256s:developers.map(v=>v.sha256),worldSha256:world?.sha256??null};
}
function identity(value) {
  if(value===null)return null;
  const r=record(value,['cliVersion','model','sha256','baseSha256','developerSha256s','worldSha256']);
  need(cli(r.cliVersion)&&model(r.model)&&digest(r.sha256)&&nullableDigest(r.baseSha256)&&nullableDigest(r.worldSha256));
  const developers=list(r.developerSha256s,64);need(developers.every(digest));return {...r,developerSha256s:developers};
}
export function codexTechnicalFindingCodes(value) {
  return [...new Set(list(value,128).map(code=>{
    need(typeof code==='string');
    if(/^malformed_line_[1-9][0-9]{0,9}$/.test(code))return 'transcript_malformed_line';
    if(/^packet_file_changed:[A-Za-z0-9][A-Za-z0-9._/-]{0,159}$/.test(code)
      &&!code.slice(20).split('/').some(p=>p===''||p==='.'||p==='..'))return 'packet_file_changed';
    need(FINDINGS.has(code));return code;
  }))].sort();
}
export function codexTechnicalFailureSummary(value) {
  const r=record(value,['phase','transport','launchSha256','completionSha256','findingCodes','expected','observed','wholeInitialInputObserved']);
  need(PHASES.includes(r.phase)&&['direct','text','legacy'].includes(r.transport)&&nullableDigest(r.launchSha256)&&nullableDigest(r.completionSha256));
  const findingCodes=codexTechnicalFindingCodes(r.findingCodes);need(findingCodes.length>0);
  need(r.wholeInitialInputObserved===null||typeof r.wholeInitialInputObserved==='boolean');
  need(r.transport==='direct'||r.wholeInitialInputObserved===null);
  return {schemaVersion:CODEX_TECHNICAL_DIAGNOSTIC_SCHEMA,diagnosticOnly:true,phase:r.phase,transport:r.transport,
    launchSha256:r.launchSha256,completionSha256:r.completionSha256,findingCodes,expected:identity(r.expected),observed:identity(r.observed),
    wholeInitialInputObserved:r.wholeInitialInputObserved,semanticReadingEstablished:null,scientificAdequacyEstablished:false,qualifiesOrAuthorizesRetry:false};
}
// An observer is an in-memory capability created by the NEW launch producer. Historical
// replay defaults to null and cannot mint directory writes by passing a DTO or callback.
const OBSERVERS = new WeakMap();
export function createCodexTechnicalFailureObserver(launchSha256, notify) {
  need(digest(launchSha256)&&typeof notify==='function');const token=Object.freeze({});OBSERVERS.set(token,{launchSha256,notify});return token;
}
export async function notifyCodexTechnicalFailure(observer, seedFactory, launchSha256) {
  if(observer===null)return;
  // All caller factories are live technical fields only. Writer/projection failures may
  // not mask a primary rejection, turn passed to true, or authorize a replacement.
  try {
    const owned=OBSERVERS.get(observer);need(owned&&owned.launchSha256===launchSha256&&typeof seedFactory==='function');
    await owned.notify(seedFactory);
  } catch { /* Original verdict remains authoritative; an unknown observer cannot write. */ }
}
