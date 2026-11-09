// Historical qualification evidence only. Supplied bytes/validated chain DTO only; no I/O.
// Production caller must supply loadRun's actual validated chain, not an author
// boolean. The historical replay itself still recomputes every original input,
// producer/runtime/settings/source/model/tool and earliest-call check.
import assert from 'node:assert/strict';
import path from 'node:path';
import { createHash } from 'node:crypto';
const sha = b => createHash('sha256').update(b).digest('hex');
const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const exact = (v, keys) => obj(v) && Object.keys(v).sort().join(',') === [...keys].sort().join(',');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && (process.platform === 'win32'
  ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));
const time = v => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const need = (ok, code) => assert.ok(ok, `HISTORICAL_FIRST_BINDING_${code}`);
export const HISTORICAL_FIRST_ANCHOR_ACTION = 'codex_historical_first_binding_anchor';

export function validateHistoricalFirstCallProof({ prepared, taskId, firstCall, stageVerification = null, historicalBinding } = {}) {
  need(exact(historicalBinding, ['raw', 'reference', 'chain']) && Buffer.isBuffer(historicalBinding.raw)
    && historicalBinding.raw.length <= 16 * 1024 * 1024 && exact(historicalBinding.reference, ['file', 'sha256'])
    && digest(historicalBinding.reference.sha256) && Array.isArray(historicalBinding.chain), 'PROOF');
  const { raw, reference, chain } = historicalBinding;
  const name = path.basename(reference.file ?? '');
  need(typeof reference.file === 'string' && path.isAbsolute(reference.file)
    && /^verify-first-call-[A-Za-z0-9_.-]+\.json$/.test(name)
    && same(reference.file, path.join(prepared.blindRun, 'deployment', name)) && sha(raw) === reference.sha256, 'RAW_REFERENCE');
  const key = `deployment/${name}`;
  const anchor = chain.find(row => row?.kind === 'recovery' && row.action === HISTORICAL_FIRST_ANCHOR_ACTION
    && Number.isSafeInteger(row.seq) && row.seq > 0 && digest(row.sha256) && row.evidence?.[key] === reference.sha256);
  need(anchor, 'CHAIN_ANCHOR');
  const record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  need(record.schemaVersion === 'lightweight-blind-verification-v1' && record.kind === 'first-call'
    && record.passed === true && record.task === taskId && same(record.target, prepared.target) && time(record.verifiedAt)
    && ['modelId', 'channel', 'sent', 'deadline', 'noProviderUnavailable', 'everyCallBlindModel', 'executionInterpreterInInstance', 'codexFirstRequestBound']
      .every(key => record.checks?.[key] === true), 'PASSED_FIRST_RECORD');
  const first = record.first, binding = record.codexStageBinding;
  need(first?.callId === firstCall?.callId && first.stageId === firstCall?.stageId && first.timeoutMs === firstCall?.timeoutMs
    && first.modelId === prepared.run.config.relayModel && first.channel === 'api' && ['sent', 'received'].includes(first.status)
    && time(first.preparedAt) && Date.parse(first.preparedAt) <= Date.parse(record.verifiedAt)
    && (firstCall.preparedAt === undefined || firstCall.preparedAt === first.preparedAt)
    && binding?.schemaVersion === 'lightweight-codex-stage-binding-v2' && binding.passed === true && binding.stageId === first.stageId
    && binding.source?.taskId === taskId && binding.actual?.taskId === taskId && binding.actual.callId === first.callId
    && binding.actual.stageId === first.stageId && digest(binding.actual.actual?.sha256)
    && Number.isSafeInteger(binding.actual.actual.bytes) && binding.actual.actual.bytes > 0
    && digest(binding.request?.sha256) && Number.isSafeInteger(binding.request.bytes) && binding.request.bytes > 0
    && exact(binding.stageVerification, ['file', 'sha256']) && digest(binding.stageVerification.sha256), 'FIRST_TUPLE');
  if (stageVerification) need(same(stageVerification.file, binding.stageVerification.file) && stageVerification.sha256 === binding.stageVerification.sha256, 'STAGE_VERIFICATION');
  return { record, reference: { ...reference }, anchor: { seq: anchor.seq, sha256: anchor.sha256 }, first: { ...first } };
}
