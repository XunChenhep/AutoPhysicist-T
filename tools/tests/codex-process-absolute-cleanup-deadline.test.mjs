// Neutral self-exiting owned Node fixtures and synthetic empty inventories only.
// No PowerShell/CIM, other PID lookup, actual termination, Native, provider,
// task, scientific output or old record is involved. Unknown root is never a pass.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { runCodexProcess, inventoryVerificationFindings, codexCompletionFindings } from '../lightweight/blind/codexProcess.mjs';

const fixtureOptions = extra => ({ executable: process.execPath, args: ['--input-type=module', '-e', 'process.exit(0);'],
  cwd: process.cwd(), pollMs: 5000, signalTarget: new EventEmitter(), ...extra });

test('Codex absolute cleanup: an explicitly exhausted original window grants no new cleanup helper or full-grace timer', async t => {
  const timeoutMs = 1000, cleanupGraceMs = 200, absoluteBound = timeoutMs + cleanupGraceMs;
  const phases = [], timers = [];
  let blockFinishedAt = null, terminateCalls = 0;
  const originalSetTimeout = globalThis.setTimeout;
  // Observe the actual scheduled delay and delegate untouched to the real timer.
  // This is neither a fake clock nor a new production timing API. It avoids
  // requiring a loaded host to dispatch a zero-remaining callback immediately.
  const timerMock = t.mock.method(globalThis, 'setTimeout', function (callback, delay, ...args) {
    timers.push({ delay: Number(delay), observedAt: performance.now() });
    return Reflect.apply(originalSetTimeout, this, [callback, delay, ...args]);
  });
  let result;
  try {
    result = await runCodexProcess(fixtureOptions({ timeoutMs, cleanupGraceMs,
      snapshot: (_queryBudget, context) => {
        phases.push(context.phase);
        assert.equal(phases.length, 1, 'no further physical snapshot may start after the original total window was deliberately consumed');
        // The invocation started before this first query. Blocking for MORE
        // than its whole original timeout+grace deterministically exhausts it,
        // rather than hoping for a timer to happen to arrive slightly late.
        const holdUntil = performance.now() + absoluteBound + 25;
        while (performance.now() < holdUntil) { /* Controlled test-owned event-loop delay only. */ }
        blockFinishedAt = performance.now();
        return [];
      },
      terminate: async () => { terminateCalls++; throw new Error('NO_UNWITNESSED_PROCESS_MAY_BE_TERMINATED'); },
    }));
  } finally { timerMock.mock.restore(); }
  assert.ok(blockFinishedAt !== null, 'the fixture must actually enter its controlled first query');
  const receipt = result.receipt;
  assert.equal(receipt.inventoryVerification.cleanupDeadlineElapsedMs, absoluteBound);
  assert.ok(receipt.inventoryVerification.cleanupDeadlineElapsedMs <= receipt.timeoutMs + receipt.cleanupGraceMs);
  assert.deepEqual(phases, ['initial']);
  assert.equal(terminateCalls, 0);
  assert.equal(receipt.cleanupConfirmed, false);
  assert.equal(receipt.passed, false);
  assert.equal(receipt.rootIdentity, null);
  assert.equal(receipt.inventoryVerification.finalScan, null);
  assert.ok(receipt.cleanupErrors.includes('owned_process_exit_unconfirmed'));
  const cleanupTimers = timers.filter(row => row.observedAt >= blockFinishedAt && row.delay <= cleanupGraceMs);
  assert.ok(cleanupTimers.length > 0, 'the cleanup timeout must be armed from its remaining original window');
  assert.equal(cleanupTimers[0].delay, 0, 'an exhausted absolute deadline cannot receive the full cleanup grace again');
});

test('Codex absolute cleanup: early SIGTERM retains stop-plus-grace and later SIGINT/abort cannot reset its deadline', async () => {
  const signals = new EventEmitter(), controller = new AbortController();
  const timeoutMs = 5000, cleanupGraceMs = 200;
  const cleanupQueryDeadlines = [];
  let initialQueryDeadlineAt = null, firstSignal = null, secondSignal = null, firstQueued = false, secondQueued = false, terminateCalls = 0;
  const result = await runCodexProcess(fixtureOptions({ timeoutMs, cleanupGraceMs, signalTarget: signals, signal: controller.signal,
    snapshot: (_queryBudget, context) => {
      if (context.phase === 'initial' && !firstQueued) {
        firstQueued = true;
        initialQueryDeadlineAt = context.deadlineAt;
        // Never re-enter finishOwned synchronously while scan's pendingScan
        // assignment is still being established. This models an external signal.
        queueMicrotask(() => {
          firstSignal = { before: performance.now(), after: null };
          signals.emit('SIGTERM'); firstSignal.after = performance.now();
        });
        // Retain this synthetic query's own producer metadata so its absolute
        // context deadline and elapsed deadline reconstruct startedPerformance.
        // This is not a real helper timeout or a successful root witness.
        throw new Error('process_helper_timeout');
      }
      if (context.phase === 'cleanup') {
        cleanupQueryDeadlines.push(context.deadlineAt);
        if (!secondQueued) {
          secondQueued = true;
          queueMicrotask(() => {
            const secondNotBefore = performance.now() + 5;
            while (performance.now() < secondNotBefore) { /* Make a wrongly reset deadline observably later, without a fake clock. */ }
            secondSignal = { before: performance.now(), after: null };
            signals.emit('SIGINT'); controller.abort(); secondSignal.after = performance.now();
          });
        }
      }
      return [];
    },
    terminate: async () => { terminateCalls++; throw new Error('NO_UNWITNESSED_PROCESS_MAY_BE_TERMINATED'); },
  }));
  assert.ok(firstSignal && Number.isFinite(firstSignal.after));
  assert.ok(secondSignal && Number.isFinite(secondSignal.after));
  assert.ok(cleanupQueryDeadlines.length > 0);
  const inventory = result.receipt.inventoryVerification;
  const initialEvent = inventory.events.find(event => event.sequence === 1 && event.phase === 'initial');
  assert.ok(initialEvent && initialEvent.reason === 'process_helper_timeout');
  assert.ok(Number.isFinite(initialQueryDeadlineAt) && Number.isFinite(initialEvent.queryDeadlineElapsedMs));
  const startedPerformance = initialQueryDeadlineAt - initialEvent.queryDeadlineElapsedMs;
  const globalCleanupEnd = startedPerformance + inventory.cleanupDeadlineElapsedMs;
  const floatingSlack = Number.EPSILON * Math.max(1, Math.abs(globalCleanupEnd)) * 4;
  // The producer stores floor(elapsed)+grace; allow that one millisecond of
  // integer rounding while bracketing its actual synchronous signal handler.
  assert.ok(globalCleanupEnd >= firstSignal.before + cleanupGraceMs - 1 - floatingSlack);
  assert.ok(globalCleanupEnd <= firstSignal.after + cleanupGraceMs + floatingSlack);
  assert.ok(secondSignal.before >= firstSignal.after + 5);
  // Each query has its own floored remaining budget; its deadline need not
  // equal the fixed global cleanup end, but it must never extend beyond it.
  assert.ok(cleanupQueryDeadlines.every(value => value <= globalCleanupEnd + floatingSlack));
  assert.ok(inventory.cleanupDeadlineElapsedMs < timeoutMs + cleanupGraceMs,
    'early interruption must not receive the much later overall timeout-plus-grace deadline');
  assert.equal(result.receipt.interrupted, 'SIGTERM');
  assert.ok(result.receipt.stopReasons.includes('SIGINT'));
  assert.ok(result.receipt.stopReasons.includes('aborted'));
  assert.equal(terminateCalls, 0);
  assert.equal(result.receipt.rootIdentity, null);
  assert.equal(result.receipt.passed, false, 'synthetic empty inventory cannot certify even a naturally self-exiting child');
  assert.equal(signals.listenerCount('SIGTERM'), 0);
  assert.equal(signals.listenerCount('SIGINT'), 0);
});

test('Codex absolute cleanup: original validators still reject invented extra deadline and over-total-lifetime receipts', () => {
  const stdoutBytes = Buffer.alloc(0), stderrBytes = Buffer.alloc(0);
  const emptySha = createHash('sha256').update(stdoutBytes).digest('hex');
  const launchSha256 = 'a'.repeat(64), claimToken = 'SYNTHETIC-ABSOLUTE-BUDGET-ONLY';
  const inventory = { schemaVersion: 'lightweight-codex-inventory-verification-v1', failureLimit: 3,
    helperTimeoutMs: 5000, cleanupDeadlineElapsedMs: 100, periodicMinimumRemainingMs: 1000,
    latePeriodicSkips: { count: 0, limit: 1000, truncated: false, reason: 'native_remaining_below_helper_close_reserve', successfulInventoryOrRecovery: false },
    attempts: 1, failures: 0, eventsTruncated: false, events: [], closeElapsedMs: 50,
    finalScan: { sequence: 1, phase: 'cleanup', startedElapsedMs: 55, finishedElapsedMs: 60, finishedMonotonicElapsedMs: 60,
      queryStartedElapsedMs: 55, queryBudgetMs: 45, queryDeadlineElapsedMs: 100, budgetDeadlineElapsedMs: 100, closedAtStart: true } };
  const synthetic = { schemaVersion: 'lightweight-codex-process-v1', passed: true, pid: 7, rootIdentity: { pid: 7, parentPid: 1, creationTime: '100' },
    exitCode: 0, signal: null, startupError: null, timedOut: false, interrupted: null, outputLimitExceeded: false, stopReasons: [],
    closeConfirmed: true, cleanupConfirmed: true, logsComplete: true, cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [],
    timeoutMs: 80, cleanupGraceMs: 50, elapsedMs: 100, maxOutputBytes: 1024, inventoryHelperTimeoutMs: 5000,
    launchSha256, claimToken, capturedBytes: { stdout: 0, stderr: 0 }, observedBytes: { stdout: 0, stderr: 0 },
    observedSha256: { stdout: emptySha, stderr: emptySha }, stdoutSha256: emptySha, stderrSha256: emptySha,
    inventoryVerification: inventory };
  const options = { launchSha256, claimToken, stdoutBytes, stderrBytes };
  assert.deepEqual(inventoryVerificationFindings(inventory, synthetic), []);
  assert.deepEqual(codexCompletionFindings(synthetic, options), []);
  const inflated = { ...inventory, cleanupDeadlineElapsedMs: 131,
    finalScan: { ...inventory.finalScan, queryBudgetMs: 76, queryDeadlineElapsedMs: 131, budgetDeadlineElapsedMs: 131 } };
  assert.ok(inventoryVerificationFindings(inflated, synthetic).includes('completion_inventory_budget_invalid'));
  assert.ok(codexCompletionFindings({ ...synthetic, inventoryVerification: inflated }, options).includes('completion_inventory_budget_invalid'));
  assert.ok(codexCompletionFindings({ ...synthetic, elapsedMs: 131 }, options).includes('completion_lifetime_unbounded'));
});
