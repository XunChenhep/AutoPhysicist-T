// SYNTHETIC ONLY. Execute the exact CURRENT production snapshot/wait closures
// with deterministic phase observations and a test-local clock. No provider,
// frontend, HTTP, Native, task mutation or scientific program is present.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import test from 'node:test';
import { ensure } from '../../lightweight/blind/common.mjs';
import { resamplePreparationBoundary } from '../../lightweight/blind/boundaryPreparation.mjs';

const source = await fs.readFile(new URL('../../lightweight/blind/auto-codex.mjs', import.meta.url), 'utf8');
const extract = (text, start, end) => {
  assert.equal(text.split(start).length, 2, 'one exact production start marker');
  const at = text.indexOf(start), until = text.indexOf(end, at + start.length);
  assert.ok(until > at, 'exact production end marker');
  return text.slice(at, until);
};
const observe = extract(source, '  const cheapWaitKey = async () => {', '  const requestFacts = async req => {');
const waitMethod = extract(source, '    async wait(signal, { deadlineAtMs = null } = {}) {', '\n    },\n  };\n}');
assert.ok(observe.indexOf('waitKey = await cheapWaitKey();') < observe.indexOf('const facts = await taskFacts("all", initialAdmission)'),
  'the observation baseline precedes the full snapshot decision facts');
const decide = extract(source, 'export function decideAuto(snapshot,', '\n/** Recheck the original intake decision');
const gates = [
  extract(source, 'const need = ', '\nconst absent = '),
  extract(source, 'const callId = ', '\nconst reqId = '),
  extract(source, 'const object = ', '\nconst canonicalTime = '),
  extract(source, 'const exactKeys = ', '\nconst pinnedReference = '),
].join('\n');
const hash = value => createHash('sha256').update(value).digest('hex');

function fixture({ boundaryChange = null, pauseChange = null, cheapChange = null } = {}) {
  let phase = 'prepared', controlRequest = 'none', clock = 0, nextTimer = 0;
  let fullReads = 0, currentReads = 0, boundaryReads = 0;
  const pauses = [], canceled = new Set();
  const transition = (next, request = 'none') => { phase = next; controlRequest = request; };
  const facts = async scope => {
    if (scope === 'all') fullReads++; else currentReads++;
    if (scope === 'current' && cheapChange) cheapChange({ transition, currentReads });
    const meta = { callId: 'call-neutral', status: phase };
    return {
      state: { machine: { kind: 'executing', activity: 'model_call' }, openCall: { callId: 'call-neutral' },
        position: { delivered: [], stageId: 'neutral_stage' } },
      ctl: { auto: true, request: controlRequest }, calls: [meta], current: meta,
      currentTimer: phase === 'sent' ? { callId: 'call-neutral', timeoutMs: 5400000 } : null,
      source: { kind: 'fresh', inheritedPrefix: [] },
    };
  };
  const inspectBoundary = async () => {
    boundaryReads++;
    if (boundaryChange) boundaryChange({ transition, boundaryReads });
    return { head: { records: 2, sha256: 'neutral-head' }, status: { requests: [], epoch: 1, dispatchedInEpoch: 0,
      lock: false, controlIntentsLeft: [], stopGates: { stopped: false } }, next: { actions: [] } };
  };
  const setTimeout = (callback, milliseconds) => {
    const timer = ++nextTimer;
    pauses.push(milliseconds);
    queueMicrotask(() => {
      if (canceled.has(timer)) return;
      clock += milliseconds;
      if (pauseChange) pauseChange({ transition, pauses: pauses.length, clock });
      if (!canceled.has(timer)) callback();
    });
    return timer;
  };
  const context = {
    verificationWork: { fullSnapshots: 0, cheapWaitReads: 0 },
    readProgress: async () => ({ lastRecordSha256: 'neutral-head', counts: { chainRecords: 2, headEntries: 2 } }),
    taskFacts: facts, inspectBoundary, config: { run: 'SYNTHETIC' }, prepared: { run: { config: { relayRuntime: 'SYNTHETIC' } } },
    resamplePreparationBoundary, readBoundaryPreparationWitness: () => null, externalSignal: null, taskRoot: 'SYNTHETIC',
    fs: { readdir: async () => [] }, path, sha256: hash, ensure, isDeepStrictEqual,
    supervision: async () => ({ permit: null }), replaySupervision: async () => { throw new Error('SYNTHETIC unexpected supervision'); },
    loadRun: async () => { throw new Error('SYNTHETIC unexpected author/run load'); },
    validateSupervisedRetrySet: () => { throw new Error('SYNTHETIC unexpected permit'); }, absent: async () => true,
    reconnectAutoHistoricalClosedEligible: () => false, supervisedBusyHistoryEligible: () => false,
    budgetOf: ctl => ({ ...ctl }), stages: ['neutral_stage'], initialReason: () => false,
    Date: { now: () => clock }, setTimeout, clearTimeout: timer => canceled.add(timer), ROTATION: 5,
  };
  // Only these exact production closures are evaluated; dependencies are local
  // neutral observations. This is not production injection or an admission pass.
  const build = new Function('context', `const { ${Object.keys(context).join(',')} } = context; let waitKey;\n`
    + gates + '\n' + observe + '\nconst api = { ' + waitMethod + '\n}\n};\n' + decide.replace('export function', 'function')
    + '\nreturn { snapshot:snap, wait:api.wait, decide:decideAuto };');
  const api = build(context);
  return { ...api, transition, pauses, counters: () => ({ fullReads, currentReads, boundaryReads, clock,
    ...context.verificationWork }) };
}

test('phase handoff: prepared-to-sent between full facts and wait-key must not wait a heartbeat', async () => {
  const f = fixture({ boundaryChange: ({ transition, boundaryReads }) => { if (boundaryReads === 1) transition('sent'); } });
  const older = await f.snapshot();
  assert.equal(older.currentStatus, 'prepared', 'the decision still receives the earlier stable full facts');
  await f.wait();
  assert.deepEqual(f.pauses, [], 'the newer sent observation must wake, not become the stale decision baseline');
  assert.equal(f.counters().clock, 0);
  assert.equal((await f.snapshot()).currentStatus, 'sent', 'wake requires a NEW full snapshot, not a permit from the observer');
  assert.equal(f.counters().fullReads, 2);
});

test('quiet prepared phase retains 3-second cheap polling and exact 30-second heartbeat', async () => {
  const f = fixture(); await f.snapshot(); await f.wait();
  assert.deepEqual(f.pauses, Array(10).fill(3000));
  assert.equal(f.counters().clock, 30000); assert.equal(f.counters().fullReads, 1);
  assert.equal(f.counters().cheapWaitReads, 11, 'one snapshot baseline plus ten polls; the exhausted heartbeat admits no additional read');
});

test('sent transition before baseline/full facts is already visible without any sleep', async () => {
  const f = fixture({ cheapChange: ({ transition, currentReads }) => { if (currentReads === 1) transition('sent'); } });
  const current = await f.snapshot(); assert.equal(current.currentStatus, 'sent'); assert.deepEqual(f.pauses, []);
});

test('sent transition after snapshot wakes on the next cheap read without full replay', async () => {
  const f = fixture(); await f.snapshot(); f.transition('sent'); await f.wait();
  assert.deepEqual(f.pauses, []); assert.equal(f.counters().fullReads, 1);
});

test('quiet phase transition during polling wakes at the original 3-second cadence', async () => {
  const f = fixture({ pauseChange: ({ transition, pauses }) => { if (pauses === 1) transition('sent'); } });
  await f.snapshot(); await f.wait(); assert.deepEqual(f.pauses, [3000]);
  assert.equal(f.counters().clock, 3000); assert.equal(f.counters().fullReads, 1);
});

test('pause handoff wakes but the subsequent full snapshot remains a stop, never author admission', async () => {
  const f = fixture({ boundaryChange: ({ transition, boundaryReads }) => { if (boundaryReads === 1) transition('prepared', 'pause'); } });
  await f.snapshot(); await f.wait(); assert.deepEqual(f.pauses, []);
  assert.deepEqual(f.decide(await f.snapshot()), { action: 'stop', code: 'STOP_OR_PAUSE' });
});

test('aborted pending wait preserves the original refusal without a heartbeat', async () => {
  const controller = new AbortController(), f = fixture(); await f.snapshot(); controller.abort();
  await assert.rejects(f.wait(controller.signal), { code: 'AUTO_CODEX_INTERRUPTED' });
  assert.deepEqual(f.pauses, []);
});

test('the original absolute idle deadline clamps the final cheap-poll pause without extending a heartbeat', async () => {
  const f = fixture(); await f.snapshot(); await f.wait(undefined, { deadlineAtMs: 7500 });
  assert.deepEqual(f.pauses, [3000, 3000, 1500]);
  assert.equal(f.counters().clock, 7500); assert.equal(f.counters().fullReads, 1);
  const reads = f.counters().cheapWaitReads;
  await f.wait(undefined, { deadlineAtMs: 7500 });
  assert.equal(f.counters().cheapWaitReads, reads, 'an exhausted absolute idle budget admits no fresh read or pause');
  assert.deepEqual(f.pauses, [3000, 3000, 1500]);
});

test('a later idle deadline retains the original thirty-second heartbeat rather than extending it', async () => {
  const f = fixture(); await f.snapshot(); await f.wait(undefined, { deadlineAtMs: 90_000 });
  assert.deepEqual(f.pauses, Array(10).fill(3000)); assert.equal(f.counters().clock, 30_000);
  assert.equal(f.counters().fullReads, 1); assert.equal(f.counters().cheapWaitReads, 11);
});

test('invalid absolute wait deadlines preserve the production coded refusal before any poll or pause', async () => {
  const f = fixture(); await f.snapshot(); const reads = f.counters().cheapWaitReads;
  for (const deadlineAtMs of ['7500', 7500.5, NaN, Infinity, {}, []])
    await assert.rejects(f.wait(undefined, { deadlineAtMs }), { code: 'AUTO_CODEX_WAIT_OPTIONS' });
  assert.equal(f.counters().cheapWaitReads, reads); assert.deepEqual(f.pauses, []);
});

