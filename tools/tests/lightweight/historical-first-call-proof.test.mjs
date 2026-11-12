// Pure neutral DTOs only. No task, service, model, API or process is accessed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import { HISTORICAL_FIRST_ANCHOR_ACTION, validateHistoricalFirstCallProof } from '../../../tools/lightweight/blind/historicalFirstCallProof.mjs';
const h = c => c.repeat(64), sha = b => createHash('sha256').update(b).digest('hex');
const taskId = 'lw-00000000-0000-4000-8000-000000000001';
const callId = 'call-00000000-0000-4000-8000-000000000001';
function fixture() {
  const target = path.resolve('neutral-target'), blindRun = path.resolve('neutral-blind');
  const prepared = { target, blindRun, run: { config: { relayModel: 'neutral' } } };
  const firstCall = { callId, stageId: 'neutral_stage', timeoutMs: 5400000 };
  const record = { schemaVersion: 'lightweight-blind-verification-v1', kind: 'first-call', task: taskId, target,
    passed: true, verifiedAt: '2026-01-01T00:01:00.000Z', checks: Object.fromEntries(['modelId','channel','sent','deadline',
      'noProviderUnavailable','everyCallBlindModel','executionInterpreterInInstance','codexFirstRequestBound'].map(k => [k, true])),
    first: { ...firstCall, modelId: 'neutral', channel: 'api', status: 'sent', preparedAt: '2026-01-01T00:00:30.000Z' },
    codexStageBinding: { schemaVersion: 'lightweight-codex-stage-binding-v2', passed: true, stageId: firstCall.stageId,
      source: { taskId }, actual: { taskId, callId, stageId: firstCall.stageId, actual: { bytes: 17, sha256: h('1') } },
      request: { bytes: 17, sha256: h('2') }, stageVerification: { file: path.join(blindRun, 'deployment/verify-codex-stage-selftest-01.json'), sha256: h('3') } } };
  const f = { prepared, taskId, firstCall, record };
  pin(f); return f;
}
function pin(f) {
  const raw = Buffer.from(JSON.stringify(f.record) + '\n'), file = path.join(f.prepared.blindRun, 'deployment/verify-first-call-01.json');
  f.historicalBinding = { raw, reference: { file, sha256: sha(raw) }, chain: [{ seq: 5, sha256: h('4'), kind: 'recovery',
    action: HISTORICAL_FIRST_ANCHOR_ACTION, evidence: { 'deployment/verify-first-call-01.json': sha(raw) } }] };
}
test('passed original first verification must have a specifically named recovery chain anchor', () => {
  const f = fixture(), proof = validateHistoricalFirstCallProof(f);
  assert.deepEqual(proof.anchor, { seq: 5, sha256: h('4') });
  assert.equal(proof.record.first.callId, callId); assert.equal(proof.reference.sha256, sha(f.historicalBinding.raw));
});
for (const [name, change] of [
  ['boolean waiver', f => { f.historicalBinding = true; }],
  ['missing original raw', f => { delete f.historicalBinding.raw; }],
  ['unvalidated optional field', f => { f.historicalBinding.allow = true; }],
  ['modified raw bytes', f => { f.historicalBinding.raw = Buffer.from('changed'); }],
  ['original ref outside run', f => { f.historicalBinding.reference.file = path.resolve('elsewhere/verify-first-call-01.json'); }],
  ['not a first verification name', f => { f.historicalBinding.reference.file = path.join(f.prepared.blindRun, 'deployment/other.json'); }],
  ['no chain anchor', f => { f.historicalBinding.chain = []; }],
  ['wrong anchor action', f => { f.historicalBinding.chain[0].action = 'other'; }],
  ['unchained raw hash', f => { f.historicalBinding.chain[0].evidence['deployment/verify-first-call-01.json'] = h('8'); }],
  ['not recovery record', f => { f.historicalBinding.chain[0].kind = 'init'; }],
  ['invalid anchor sequence', f => { f.historicalBinding.chain[0].seq = 0; }],
  ['invalid anchor digest', f => { f.historicalBinding.chain[0].sha256 = 'unknown'; }],
  ['a different new call', f => { f.firstCall.callId = 'call-00000000-0000-4000-8000-000000000002'; }],
  ['different stage argument', f => { f.firstCall.stageId = 'another'; }],
  ['changed deadline argument', f => { f.firstCall.timeoutMs = 60000; }],
  ['different prepared time argument', f => { f.firstCall.preparedAt = '2026-01-01T00:00:31.000Z'; }],
  ['changed stage-verification reference', f => { f.stageVerification = { ...f.record.codexStageBinding.stageVerification, sha256: h('5') }; }],
]) test(`historical proof rejects ${name}`, () => { const f = fixture(); change(f); assert.throws(() => validateHistoricalFirstCallProof(f)); });
for (const [name, change] of [
  ['failed original first', v => { v.passed = false; }],
  ['wrong original kind', v => { v.kind = 'instance'; }],
  ['wrong original schema', v => { v.schemaVersion = 'unknown'; }],
  ['different task', v => { v.task = 'other'; }],
  ['different target', v => { v.target = path.resolve('another'); }],
  ['missing original checks', v => { delete v.checks.channel; }],
  ['false original bound check', v => { v.checks.codexFirstRequestBound = false; }],
  ['failed binding', v => { v.codexStageBinding.passed = false; }],
  ['wrong binding schema', v => { v.codexStageBinding.schemaVersion = 'v1'; }],
  ['different model', v => { v.first.modelId = 'other'; }],
  ['prepared-not-sent first', v => { v.first.status = 'prepared'; }],
  ['verification precedes first', v => { v.verifiedAt = '2026-01-01T00:00:00.000Z'; }],
  ['actual task elsewhere', v => { v.codexStageBinding.actual.taskId = 'other'; }],
  ['actual call elsewhere', v => { v.codexStageBinding.actual.callId = 'other'; }],
  ['actual input missing digest', v => { v.codexStageBinding.actual.actual.sha256 = ''; }],
  ['actual input empty bytes', v => { v.codexStageBinding.actual.actual.bytes = 0; }],
]) test(`chaining does not legitimize ${name}`, () => { const f = fixture(); change(f.record); pin(f); assert.throws(() => validateHistoricalFirstCallProof(f)); });
