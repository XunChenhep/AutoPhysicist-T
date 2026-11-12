// Neutral scheduling fixtures only. The child is our own fixed, self-exiting
// Node, never Native/PowerShell. The injected inventory/birth is SYNTHETIC, not
// an OS ownership witness. Only this child's actual close event is observed.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runCodexProcess, inventoryVerificationFindings, codexCompletionFindings } from '../lightweight/blind/codexProcess.mjs';

const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const ownNodeSource = `
  const fs = require('node:fs');
  const ready = process.env.AP_CADENCE_FIXTURE_READY;
  const release = process.env.AP_CADENCE_FIXTURE_RELEASE;
  // A bounded natural exit also covers a failed parent assertion; no kill is
  // needed, even when the tested cleanup loop cannot establish a clean result.
  const failsafe = setTimeout(() => process.exit(91), 3000);
  fs.writeFileSync(ready, String(process.pid), { flag: 'wx' });
  const poll = setInterval(() => {
    if (fs.existsSync(release)) {
      clearInterval(poll); clearTimeout(failsafe); process.exit(0);
    }
  }, 5);
`;

async function cadenceFixture(t, waitForActualClose, startupDelayMs = 0) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ap-postclose-cadence-'));
  const readyPath = path.join(directory, 'ready'), releasePath = path.join(directory, 'release');
  const args = ['-e', `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${startupDelayMs});\n${ownNodeSource}`];
  const signals = new EventEmitter();
  const trace = [], timers = [];
  let ownChild = null, actualClose = null, actualClosed = false, actualCloseValue = null;
  let syntheticRoot = null, releasePromise = null, terminateCalls = 0, stopScheduled = false;
  const originalSpawn = childProcess.spawn, originalSetTimeout = globalThis.setTimeout;
  let spawnMock, timerMock, result;
  try {
    spawnMock = t.mock.method(childProcess, 'spawn', function (...spawnArgs) {
      // Delegate options, argv and event behavior unchanged. Capture no other
      // process: only this exact private fixture command is relevant here.
      const child = Reflect.apply(originalSpawn, this, spawnArgs);
      if (spawnArgs[0] === process.execPath && Array.isArray(spawnArgs[1])
        && spawnArgs[1].length === args.length && spawnArgs[1].every((value, index) => value === args[index])) {
        assert.equal(ownChild, null, 'one real fixture child only');
        ownChild = child;
        actualClose = new Promise(resolve => child.once('close', (code, signal) => {
          actualClosed = true; actualCloseValue = { code, signal };
          trace.push({ kind: 'actual-close' }); resolve(actualCloseValue);
        }));
      }
      return child;
    });
    syncBuiltinESMExports();
    timerMock = t.mock.method(globalThis, 'setTimeout', function (callback, delay, ...timerArgs) {
      // Observe and delegate the actual production timer, without changing its
      // delay, callback, clock, handle, or ordering.
      timers.push({ delay: Number(delay), traceIndex: trace.length });
      return Reflect.apply(originalSetTimeout, this, [callback, delay, ...timerArgs]);
    });
    result = await runCodexProcess({ executable: process.execPath, args,
      cwd: directory, env: { ...process.env, AP_CADENCE_FIXTURE_READY: readyPath, AP_CADENCE_FIXTURE_RELEASE: releasePath },
      timeoutMs: 10000, cleanupGraceMs: 2000, pollMs: 5000, signalTarget: signals,
      snapshot: async (_queryBudget, context) => {
        assert.ok(ownChild, 'the real spawn hook must have captured our child');
        if (!syntheticRoot) {
          // Child startup is outside the cleanup cadence under test. Await its
          // readiness within the original inventory query's bounded deadline.
          const readyDeadline = context.deadlineAt;
          let readyPid = null;
          while (readyPid === null && performance.now() < readyDeadline) {
            try { readyPid = Number(await fs.readFile(readyPath, 'utf8')); }
            catch (error) { if (error.code !== 'ENOENT') throw error; }
            if (readyPid === null) await nextTurn();
          }
          assert.equal(readyPid, ownChild.pid, 'only our child has entered its private release-wait loop');
          assert.equal(actualClosed, false);
          // This marker satisfies DTO shape only. It is deliberately not an
          // OS birth lookup and must never become scientific/Native evidence.
          syntheticRoot = { pid: ownChild.pid, parentPid: process.pid,
            creationTime: (BigInt(Date.now() + 11644473600000) * 10000n).toString() };
        }
        // A wrongly unconditional continue must not starve the real child's
        // close event or the original deadline by looping only in microtasks.
        if (context.phase === 'cleanup') await nextTurn();
        trace.push({ kind: 'snapshot', phase: context.phase, closedAtStart: actualClosed });
        if (!stopScheduled) {
          stopScheduled = true;
          setImmediate(() => signals.emit('SIGTERM'));
        }
        return actualClosed ? [] : [{ ...syntheticRoot }];
      },
      terminate: async targets => {
        terminateCalls++;
        assert.deepEqual(targets, [syntheticRoot], 'synthetic targets are restricted to the exact own child DTO');
        if (waitForActualClose) {
          assert.equal(releasePromise, null, 'one release, not a termination retry');
          releasePromise = fs.writeFile(releasePath, 'release', { flag: 'wx' });
          await releasePromise;
          await actualClose; // This is the real child event, never a fake close.
          assert.equal(actualClosed, true);
        } else if (!releasePromise) {
          assert.equal(actualClosed, false, 'the first return is before actual close');
          assert.equal(ownChild.exitCode, null);
          assert.equal(ownChild.signalCode, null);
          // The passive child cannot see this release until a later real turn.
          // Return now, so the still-live branch must retain its 100ms cadence.
          releasePromise = nextTurn().then(() => fs.writeFile(releasePath, 'release', { flag: 'wx' }));
          releasePromise.catch(() => {}); // Re-thrown by the awaited fixture cleanup below.
        }
        trace.push({ kind: 'terminate-return', actualClosed });
      },
    });
  } finally {
    timerMock?.mock.restore(); spawnMock?.mock.restore(); syncBuiltinESMExports();
    // Neither a failed assertion nor an unknown producer receipt permits a
    // kill. The private child has its own short natural-exit failsafe instead.
    try { if (releasePromise) await releasePromise; if (actualClose) await actualClose; }
    finally {
      assert.equal(path.dirname(path.resolve(directory)).toLowerCase(), path.resolve(os.tmpdir()).toLowerCase());
      assert.ok(path.basename(directory).startsWith('ap-postclose-cadence-'));
      const ownDirectory = await fs.lstat(directory);
      assert.ok(ownDirectory.isDirectory() && !ownDirectory.isSymbolicLink());
      assert.equal((await fs.realpath(directory)).toLowerCase(), path.resolve(directory).toLowerCase());
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
  assert.equal(terminateCalls > 0, true, 'the tested owned branch must actually run');
  assert.deepEqual(actualCloseValue, { code: 0, signal: null });
  const receipt = result.receipt;
  assert.equal(receipt.closeConfirmed, true);
  assert.equal(receipt.cleanupConfirmed, true, 'a NEW post-close inventory is still mandatory');
  assert.deepEqual(receipt.cleanupErrors, []);
  assert.deepEqual(receipt.remainingOwned, []);
  assert.deepEqual(receipt.unverifiedDescendantPids, []);
  assert.deepEqual(inventoryVerificationFindings(receipt.inventoryVerification, receipt), [], 'the unchanged technical validator remains in force');
  assert.equal(receipt.inventoryVerification.finalScan.sequence, receipt.inventoryVerification.attempts);
  assert.equal(receipt.inventoryVerification.finalScan.closedAtStart, true);
  assert.equal(receipt.passed, false, 'synthetic ownership and an interrupted run are not a passing Native/scientific receipt');
  assert.equal(receipt.interrupted, 'SIGTERM');
  assert.deepEqual(receipt.stopReasons, ['SIGTERM']);
  const findings = codexCompletionFindings(receipt, { stdoutBytes: result.stdoutBytes, stderrBytes: result.stderrBytes });
  assert.ok(findings.includes('completion_not_bounded_codex_process'));
  assert.ok(findings.includes('completion_not_normal'));
  return { trace, timers };
}

test('Codex cleanup cadence: successful termination await with real close goes directly to a NEW post-close scan', async t => {
  const { trace, timers } = await cadenceFixture(t, true);
  const returnedIndex = trace.findIndex(row => row.kind === 'terminate-return');
  assert.equal(trace[returnedIndex].actualClosed, true);
  const postcloseIndex = trace.findIndex((row, index) => index > returnedIndex
    && row.kind === 'snapshot' && row.phase === 'cleanup' && row.closedAtStart);
  assert.ok(postcloseIndex > returnedIndex, 'the post-close snapshot is a new call after terminate returned');
  assert.equal(timers.filter(row => row.delay === 100 && row.traceIndex > returnedIndex && row.traceIndex <= postcloseIndex).length, 0,
    'do not spend the bottom-of-loop 100ms backoff after actual close');
});

test('Codex cleanup cadence: termination return while the own child is still live retains the 100ms backoff', async t => {
  // Reproduce a child starting after the former two-second readiness cutoff.
  // The original run/query deadline and cleanup cadence remain unchanged.
  const { trace, timers } = await cadenceFixture(t, false, 2200);
  const returnedIndex = trace.findIndex(row => row.kind === 'terminate-return');
  assert.equal(trace[returnedIndex].actualClosed, false);
  const nextSnapshotIndex = trace.findIndex((row, index) => index > returnedIndex && row.kind === 'snapshot');
  assert.ok(nextSnapshotIndex > returnedIndex);
  assert.ok(timers.some(row => row.delay === 100 && row.traceIndex > returnedIndex && row.traceIndex <= nextSnapshotIndex),
    'a still-live child must not take an unconditional busy-loop continue');
});

test('Codex cleanup cadence DTO logic only: close wakes an armed wait once, but post-close residual descendants retain their timer', async t => {
  // This third group is intentionally ONLY an event/DTO scheduling model.
  // Unlike the two groups above it does not spawn a process or provide any
  // actual close, OS identity, Native, termination or scientific evidence.
  // All timers are nevertheless real: no clock, delay or deadline is changed.
  const signals = new EventEmitter(), child = new EventEmitter();
  const root = { pid: 900001, parentPid: process.pid,
    creationTime: (BigInt(Date.now() + 11644473600000) * 10000n + 1000000000n).toString() };
  const descendant = { pid: 900002, parentPid: root.pid, creationTime: (BigInt(root.creationTime) + 1n).toString() };
  child.pid = root.pid; child.exitCode = null; child.signalCode = null;
  child.stdout = Object.assign(new EventEmitter(), { destroy() {} });
  child.stderr = Object.assign(new EventEmitter(), { destroy() {} });
  child.stdin = Object.assign(new EventEmitter(), { end() {}, destroy() {} });
  child.unref = () => {};
  const trace = [], backoffs = [];
  let simulatedClosed = false, cleanupCalls = 0, spawnCalls = 0, stopScheduled = false;
  let spawnMock, timerMock, clearMock, result;
  const originalSpawn = childProcess.spawn;
  const originalSetTimeout = globalThis.setTimeout, originalClearTimeout = globalThis.clearTimeout;
  try {
    spawnMock = t.mock.method(childProcess, 'spawn', function (executable, args, ...rest) {
      if (executable === 'SYNTHETIC_CADENCE_DTO_ONLY' && args.length === 0) {
        spawnCalls++; return child;
      }
      return Reflect.apply(originalSpawn, this, [executable, args, ...rest]);
    });
    syncBuiltinESMExports();
    clearMock = t.mock.method(globalThis, 'clearTimeout', function (handle) {
      const row = backoffs.find(entry => entry.handle === handle);
      if (row) { row.cleared = true; row.clearedBeforeFired = !row.fired; trace.push('backoff-cleared'); }
      return Reflect.apply(originalClearTimeout, this, [handle]);
    });
    timerMock = t.mock.method(globalThis, 'setTimeout', function (callback, delay, ...args) {
      if (Number(delay) !== 100) return Reflect.apply(originalSetTimeout, this, [callback, delay, ...args]);
      const row = { handle: null, fired: false, cleared: false, clearedBeforeFired: false };
      // Merely observe invocation on the real timer's original due turn, then
      // invoke the original callback with the same arguments and this value.
      row.handle = Reflect.apply(originalSetTimeout, this, [function (...callbackArgs) {
        row.fired = true; trace.push('backoff-fired');
        return Reflect.apply(callback, this, callbackArgs);
      }, delay, ...args]);
      backoffs.push(row); trace.push('backoff-armed');
      if (backoffs.length === 1) queueMicrotask(() => {
        // This explicitly synthetic close arrives only AFTER a real wait was
        // armed, and before its callback can run. No wall-time threshold is used.
        simulatedClosed = true; child.exitCode = 0;
        trace.push('DTO-close'); child.emit('exit', 0, null); child.emit('close', 0, null);
      });
      return row.handle;
    });
    result = await runCodexProcess({ executable: 'SYNTHETIC_CADENCE_DTO_ONLY', args: [], cwd: process.cwd(),
      timeoutMs: 10000, cleanupGraceMs: 2000, pollMs: 5000, signalTarget: signals,
      snapshot: async (_queryBudget, context) => {
        if (context.phase !== 'cleanup') {
          if (!stopScheduled) { stopScheduled = true; setImmediate(() => signals.emit('SIGTERM')); }
          return [{ ...root }, { ...descendant }];
        }
        cleanupCalls++; trace.push(`cleanup-${cleanupCalls}`);
        if (cleanupCalls === 1) return [{ ...root }, { ...descendant }];
        assert.equal(simulatedClosed, true);
        assert.equal(backoffs[0].clearedBeforeFired, true, 'the close event must cancel, not await, the first real timer');
        if (cleanupCalls === 2) {
          assert.equal(backoffs[0].fired, false);
          return [{ ...descendant }]; // A remembered exact synthetic member, not an actual PID lookup.
        }
        assert.equal(cleanupCalls, 3, 'one NEW post-close query, then one residual-member cadence');
        assert.equal(backoffs.length, 2);
        assert.equal(backoffs[1].fired, true, 'already-closed residual descendants must retain the real 100ms callback');
        assert.equal(backoffs[1].clearedBeforeFired, false);
        return [];
      },
      terminate: async targets => {
        assert.deepEqual(targets, cleanupCalls === 1 ? [descendant, root] : [descendant]);
        // DTO-only observation: do not terminate or inspect any real process.
      },
    });
  } finally {
    timerMock?.mock.restore(); clearMock?.mock.restore(); spawnMock?.mock.restore(); syncBuiltinESMExports();
  }
  assert.equal(spawnCalls, 1);
  assert.equal(cleanupCalls, 3);
  assert.equal(backoffs.length, 2);
  assert.ok(trace.indexOf('DTO-close') < trace.indexOf('cleanup-2'));
  assert.ok(trace.indexOf('backoff-fired') < trace.indexOf('cleanup-3'));
  assert.deepEqual(inventoryVerificationFindings(result.receipt.inventoryVerification, result.receipt), []);
  assert.equal(result.receipt.closeConfirmed, true, 'DTO event bookkeeping only, not a physical-close claim');
  assert.equal(result.receipt.cleanupConfirmed, true, 'DTO tree bookkeeping only, not an OS-cleanup claim');
  assert.equal(result.receipt.passed, false);
  assert.deepEqual(result.receipt.stopReasons, ['SIGTERM']);
  const findings = codexCompletionFindings(result.receipt, { stdoutBytes: result.stdoutBytes, stderrBytes: result.stderrBytes });
  assert.ok(findings.includes('completion_not_bounded_codex_process'));
  assert.ok(findings.includes('completion_not_normal'));
});
