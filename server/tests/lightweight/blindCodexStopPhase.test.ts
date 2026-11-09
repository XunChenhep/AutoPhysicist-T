// SYNTHETIC / NOT RESEARCH: real self-exiting owned Node children, with synthetic
// inventories and a no-op termination seam. No OS scans, PID kills, Native/model,
// service, historical task or scientific calculation. Synthetic identities are
// never qualification evidence. Production timeouts and cleanup bounds are unchanged.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { beforeRemoval, tempDirectory } from "./helpers/taskFixture.js";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const processes = await import(pathToFileURL(path.join(blindRoot, "codexProcess.mjs")).href);
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
interface Identity { pid: number; parentPid: number; creationTime: string }
interface Options {
  childDelayMs: number;
  timeoutMs: number;
  cleanupGraceMs?: number;
  cleanupDelayMs?: number;
  delayedSnapshotPhase?: "cleanup" | "periodic";
  deadlineDeliveryDelayMs?: number;
  snapshotNeverSettles?: boolean;
}
const pause = (milliseconds: number) => new Promise<void>(resolve => setTimeout(resolve, milliseconds));

async function fixture(t: TestContext, { childDelayMs, timeoutMs, cleanupGraceMs = 8000, cleanupDelayMs = 0,
  delayedSnapshotPhase = "cleanup", deadlineDeliveryDelayMs = 0, snapshotNeverSettles = false }: Options) {
  const root = await tempDirectory(t), ready = path.join(root, "ready.json"), ended = path.join(root, "ended.json");
  const controller = new AbortController();
  let marker: Identity | null = null, delayed = false, liveInventoryProvided = false;
  const terminations: number[][] = [];
  const snapshotDelayPhases: string[] = [];
  // These byte-only fixture markers are written by precisely the Node we spawn.
  // The creation time is synthetic, not a claimed observation from a kernel inventory.
  // The child exits itself; no process with a guessed/synthetic identity is ever killed.
  const script = `const fs=require('node:fs');const identity={pid:process.pid,parentPid:process.ppid,creationTime:(BigInt(Date.now()+11644473600000)*10000n).toString(),synthetic:true};fs.writeFileSync(${JSON.stringify(ready)},JSON.stringify(identity),{flag:'wx'});${snapshotNeverSettles ? "" : "process.stdout.write('SYNTHETIC SELF EXIT ONLY\\n');"}setTimeout(()=>{fs.writeFileSync(${JSON.stringify(ended)},JSON.stringify({pid:process.pid,selfExited:true}),{flag:'wx'});process.exit(0);},${childDelayMs});`;
  const waitForEnd = async () => {
    const end = performance.now() + 12_000;
    while (!(await fs.stat(ended).then(() => true, error => { if (error.code === "ENOENT") return false; throw error; }))) {
      assert.ok(performance.now() < end, "The actual fixture child must self-exit within this bounded engineering wait");
      await pause(20);
    }
    await pause(100); // Let the actual Node close event drain; no process inventory is queried.
  };
  const originalSetTimeout = globalThis.setTimeout;
  let delayedDeadline = false;
  // Synchronous, worker-local deadline-delivery seam. Only the execution timer
  // installed by this run is delayed; its monotonic clock, cleanup and child timer
  // are not. Restore immediately, before yielding. Tests in this file are serial.
  if (deadlineDeliveryDelayMs) globalThis.setTimeout = ((callback: (...args: unknown[]) => void, milliseconds?: number, ...args: unknown[]) => {
    if (milliseconds === timeoutMs && callback.toString().includes('requestStop("timeout")')) {
      delayedDeadline = true; return originalSetTimeout(callback, milliseconds + deadlineDeliveryDelayMs, ...args);
    }
    return originalSetTimeout(callback, milliseconds, ...args);
  }) as typeof globalThis.setTimeout;
  const start = performance.now();
  let pending;
  try {
    pending = processes.runCodexProcess({ executable: process.execPath, args: ["-e", script], cwd: process.cwd(),
      timeoutMs, cleanupGraceMs, pollMs: 20, signal: controller.signal,
      snapshot: async (_timeoutMs: number, context: { phase: string }) => {
        if (snapshotNeverSettles) return new Promise(() => {});
        try { marker = JSON.parse(await fs.readFile(ready, "utf8")); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
        let selfEnded = false;
        try {
          const value = JSON.parse(await fs.readFile(ended, "utf8"));
          assert.equal(value.pid, marker?.pid); selfEnded = value.selfExited === true;
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
        // A marker can appear while a pre-close periodic query is in flight.
        // Delay only the explicitly requested query phase, not a guessed phase
        // inferred from that marker. The periodic option is a negative-only seam.
        if (cleanupDelayMs && !delayed && context.phase === delayedSnapshotPhase
          && (selfEnded || delayedSnapshotPhase === "periodic" && marker && liveInventoryProvided)) {
          delayed = true; snapshotDelayPhases.push(context.phase); await pause(cleanupDelayMs);
        }
        if (marker && !selfEnded) liveInventoryProvided = true;
        return marker && !selfEnded ? [{ pid: marker.pid, parentPid: marker.parentPid, creationTime: marker.creationTime }] : [];
      },
      terminate: async (targets: Identity[]) => {
        assert.ok(marker);
        for (const target of targets) { assert.equal(target.pid, marker.pid); assert.equal(target.creationTime, marker.creationTime); }
        terminations.push(targets.map(value => value.pid));
        // No-op: the actual owned Node self-exits. No OS termination helper is invoked.
      },
    });
  } finally { globalThis.setTimeout = originalSetTimeout; }
  if (deadlineDeliveryDelayMs) assert.equal(delayedDeadline, true, "Only this execution deadline was held back");
  beforeRemoval(root, async () => {
    const result = await pending;
    await waitForEnd();
    const actualReady = JSON.parse(await fs.readFile(ready, "utf8")), actualEnd = JSON.parse(await fs.readFile(ended, "utf8"));
    assert.equal(actualReady.pid, result.receipt.pid); assert.equal(actualEnd.pid, result.receipt.pid);
    assert.equal(actualEnd.selfExited, true, "The fixture cannot leave a running scientific or Node job");
    if (!snapshotNeverSettles) {
      assert.equal(result.receipt.exitCode, 0); assert.equal(result.receipt.closeConfirmed, true);
      assert.equal(result.stdoutBytes.toString(), "SYNTHETIC SELF EXIT ONLY\n"); assert.equal(result.stderrBytes.length, 0);
      assert.deepEqual(result.receipt.observedSha256, { stdout: digest(result.stdoutBytes), stderr: digest(result.stderrBytes) });
      assert.equal(result.receipt.rootIdentity.pid, result.receipt.pid, "Only this synthetic fixture identity was witnessed");
    }
  });
  return { controller, pending, start, timeoutMs, cleanupGraceMs, waitForEnd, terminations, snapshotDelayPhases };
}

function strictFindings(result: Awaited<ReturnType<typeof processes.runCodexProcess>>, override = {}) {
  const launchSha256 = "a".repeat(64), claimToken = "synthetic-never-a-native-claim";
  return processes.codexCompletionFindings({ ...result.receipt, launchSha256, claimToken,
    stdoutSha256: digest(result.stdoutBytes), stderrSha256: digest(result.stderrBytes), ...override },
  { launchSha256, claimToken, stdoutBytes: result.stdoutBytes, stderrBytes: result.stderrBytes });
}

test("Codex stop phase: pre-deadline abort and post-deadline close inside cleanup grace do not fabricate execution timeout", async t => {
  // Multi-second startup headroom remains well below the unchanged maximum limits.
  const f = await fixture(t, { childDelayMs: 2500, timeoutMs: 2000 });
  const abortedAt = performance.now() - f.start;
  assert.ok(abortedAt < f.timeoutMs, `Abort must demonstrably precede deadline: ${abortedAt}ms`);
  f.controller.abort(new Error("SYNTHETIC early stop"));
  const result = await f.pending, receipt = result.receipt;
  assert.ok(receipt.elapsedMs > f.timeoutMs); assert.ok(receipt.elapsedMs < f.timeoutMs + f.cleanupGraceMs);
  assert.equal(receipt.closeConfirmed, true); assert.equal(receipt.cleanupConfirmed, true); assert.equal(receipt.exitCode, 0);
  assert.equal(receipt.interrupted, "aborted"); assert.equal(receipt.passed, false); assert.deepEqual(receipt.cleanupErrors, []);
  assert.ok(strictFindings(result, { passed: true }).includes("completion_not_normal"), "An edited pass summary cannot erase an abort");
  assert.equal(receipt.timedOut, false, JSON.stringify({ abortedAt, receipt }));
  assert.deepEqual(receipt.stopReasons, ["aborted"]);
});

test("Codex stop phase: a real deadline strictly rejects a naturally zero-exiting child after the deadline", async t => {
  const f = await fixture(t, { childDelayMs: 2500, timeoutMs: 2000 });
  const result = await f.pending, receipt = result.receipt;
  assert.equal(receipt.timedOut, true); assert.deepEqual(receipt.stopReasons, ["timeout"]);
  assert.equal(receipt.exitCode, 0); assert.equal(receipt.interrupted, null); assert.equal(receipt.passed, false);
  assert.equal(receipt.closeConfirmed, true); assert.equal(receipt.cleanupConfirmed, true);
  assert.ok(strictFindings(result, { passed: true }).includes("completion_not_normal"));
  assert.ok(f.terminations.length > 0, "The actual deadline initiated the synthetic owned cleanup, not a relaxed natural pass");
});

test("Codex stop phase: a late abort before delayed deadline delivery retains both abort and genuine timeout", async t => {
  const f = await fixture(t, { childDelayMs: 3500, timeoutMs: 2000, deadlineDeliveryDelayMs: 6000 });
  await pause(f.timeoutMs + 100); // Hold only timer delivery, without CPU starvation or changing the clock.
  assert.ok(performance.now() - f.start > f.timeoutMs);
  f.controller.abort(new Error("SYNTHETIC first stop already beyond execution deadline"));
  const result = await f.pending, receipt = result.receipt;
  assert.equal(receipt.interrupted, "aborted"); assert.equal(receipt.timedOut, true);
  assert.deepEqual(new Set(receipt.stopReasons), new Set(["aborted", "timeout"]));
  assert.equal(receipt.passed, false); assert.equal(receipt.closeConfirmed, true); assert.equal(receipt.cleanupConfirmed, true);
  assert.ok(strictFindings(result, { passed: true }).includes("completion_not_normal"));
});

test("Codex stop phase: normal pre-deadline close can finish bounded cleanup later without a timeout", async t => {
  const f = await fixture(t, { childDelayMs: 200, timeoutMs: 4000, cleanupDelayMs: 4500 });
  const result = await f.pending, receipt = result.receipt;
  assert.ok(receipt.elapsedMs > f.timeoutMs); assert.ok(receipt.elapsedMs < f.timeoutMs + f.cleanupGraceMs);
  assert.equal(receipt.exitCode, 0); assert.equal(receipt.closeConfirmed, true); assert.equal(receipt.cleanupConfirmed, true);
  assert.equal(receipt.timedOut, false); assert.equal(receipt.interrupted, null); assert.deepEqual(receipt.stopReasons, []);
  assert.deepEqual(f.snapshotDelayPhases, ["cleanup"], "The original 4500ms delay must actually run in cleanup, not in a periodic query");
  assert.equal(receipt.passed, true, JSON.stringify(receipt)); assert.deepEqual(strictFindings(result), []);
});

test("Codex stop phase: an artificial periodic query crossing close and its original deadline remains failed", async t => {
  const f = await fixture(t, { childDelayMs: 200, timeoutMs: 4000, cleanupDelayMs: 4500, delayedSnapshotPhase: "periodic" });
  const result = await f.pending, receipt = result.receipt, inventory = receipt.inventoryVerification;
  assert.deepEqual(f.snapshotDelayPhases, ["periodic"], "The artificial cross-close delay must actually run in the intended periodic query");
  assert.equal(receipt.exitCode, 0); assert.equal(receipt.closeConfirmed, true); assert.equal(receipt.cleanupConfirmed, true);
  assert.equal(receipt.timedOut, false); assert.deepEqual(receipt.stopReasons, []);
  assert.equal(receipt.passed, false); assert.ok(receipt.cleanupErrors.includes("process_inventory_failed"));
  assert.equal(inventory.failures, 1); assert.equal(inventory.events[0].phase, "periodic");
  assert.equal(inventory.events[0].reason, "process_helper_timeout");
  assert.ok(inventory.events[0].startedElapsedMs < inventory.closeElapsedMs);
  assert.ok(inventory.events[0].finishedElapsedMs > receipt.timeoutMs);
  assert.equal(inventory.events[0].liveAtFinish, false); assert.equal(inventory.events[0].recoverable, false);
  assert.equal(inventory.events[0].recoveredBy, null);
  assert.ok(inventory.finalScan.startedElapsedMs >= inventory.closeElapsedMs);
  assert.ok(strictFindings(result, { passed: true }).length > 0, "A fresh clean post-close scan cannot erase the expired periodic query");
});

test("Codex stop phase: normal late close before delayed deadline delivery still rejects the expired window", async t => {
  const f = await fixture(t, { childDelayMs: 2500, timeoutMs: 2000, deadlineDeliveryDelayMs: 6000 });
  const result = await f.pending, receipt = result.receipt;
  assert.ok(receipt.elapsedMs > f.timeoutMs); assert.ok(receipt.elapsedMs < f.timeoutMs + 6000);
  assert.equal(receipt.exitCode, 0); assert.equal(receipt.timedOut, true); assert.equal(receipt.interrupted, null);
  assert.deepEqual(receipt.stopReasons, ["timeout"]); assert.equal(receipt.passed, false);
  assert.equal(receipt.closeConfirmed, true); assert.equal(receipt.cleanupConfirmed, true);
  assert.ok(strictFindings(result, { passed: true }).includes("completion_not_normal"));
});

test("Codex stop phase: settled unconfirmed receipt remains unchanged after actual late close", async t => {
  const f = await fixture(t, { childDelayMs: 2500, timeoutMs: 2000, cleanupGraceMs: 50, snapshotNeverSettles: true });
  assert.ok(performance.now() - f.start < f.timeoutMs);
  f.controller.abort(new Error("SYNTHETIC early stop with a hung inventory seam"));
  const result = await f.pending, receipt = result.receipt;
  assert.equal(receipt.cleanupConfirmed, false); assert.equal(receipt.closeConfirmed, false);
  assert.equal(receipt.interrupted, "aborted"); assert.equal(receipt.timedOut, false); assert.equal(receipt.passed, false);
  assert.ok(receipt.cleanupErrors.includes("owned_process_exit_unconfirmed"));
  const returned = JSON.stringify(receipt), stdout = Buffer.from(result.stdoutBytes), stderr = Buffer.from(result.stderrBytes);
  await f.waitForEnd();
  assert.ok(strictFindings(result, { passed: true }).includes("completion_not_normal"));
  assert.ok(result.stdoutBytes.equals(stdout)); assert.ok(result.stderrBytes.equals(stderr));
  assert.equal(JSON.stringify(receipt), returned, JSON.stringify({ returned: JSON.parse(returned), receipt }));
});
