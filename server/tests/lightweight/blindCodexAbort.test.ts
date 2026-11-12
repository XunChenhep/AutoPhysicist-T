// Actual owned Node processes and filesystem packets only. No Codex/provider, account, API or research.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter, getEventListeners } from "node:events";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tempDirectory } from "./helpers/taskFixture.js";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const processes = await import(pathToFileURL(path.join(blindRoot, "codexProcess.mjs")).href);
const launch = await import(pathToFileURL(path.join(blindRoot, "codexLaunch.mjs")).href);
const channel = await import(pathToFileURL(path.join(blindRoot, "codexChannel.mjs")).href);
const packets = await import(pathToFileURL(path.join(blindRoot, "packet.mjs")).href);
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const liveModel = { authorModel: "neutral-model", pin: { model: "neutral-model" } };
const fake = (script: string, extra = {}) => processes.runCodexProcess({ executable: process.execPath,
  args: ["--input-type=module", "-e", script], cwd: process.cwd(), timeoutMs: 10_000, cleanupGraceMs: 15_000, ...extra });

// Fixture scheduling only: markers locate this synthetic child, never prove its
// identity. Both wrappers still return the complete, fresh, real OS inventory.
interface InventoryIdentity { pid: number; parentPid: number; creationTime: string }
interface SnapshotContext { deadlineAt: number; signal: AbortSignal; phase: string }
const fixtureWindowOpen = (context: SnapshotContext) => ["initial", "periodic"].includes(context.phase)
  && Number.isFinite(context.deadlineAt) && !context.signal.aborted && performance.now() < context.deadlineAt;
function fixtureOwnedRoot(rows: InventoryIdentity[], pid: number, startedAt: number): InventoryIdentity | null {
  if (!Array.isArray(rows) || !rows.every(row => row && Number.isSafeInteger(row.pid) && row.pid > 0
    && Number.isSafeInteger(row.parentPid) && row.parentPid >= 0 && typeof row.creationTime === "string" && /^\d+$/.test(row.creationTime))
    || new Set(rows.map(row => row.pid)).size !== rows.length) return null;
  const candidate = rows.find(row => row.pid === pid && row.parentPid === process.pid);
  const earliest = BigInt(startedAt + 11644473600000) * 10000n;
  return candidate && (process.platform !== "win32" || BigInt(candidate.creationTime) >= earliest) ? candidate : null;
}

async function logFixtureReceipt(label: string, receipt: unknown, marker: string): Promise<void> {
  let summary: Record<string, unknown>;
  try {
    const value = JSON.parse(await fs.readFile(marker, "utf8"));
    summary = { available: true, ...Object.fromEntries(["pid", "parent", "child"].filter(key => Number.isSafeInteger(value?.[key]) && value[key] > 0).map(key => [key, value[key]])) };
  } catch (error) { summary = { available: false, reason: (error as NodeJS.ErrnoException).code ?? "unreadable_marker" }; }
  // Parent-test stderr only: never change the fixture's stdout/stderr or receipt.
  console.error("neutral process fixture receipt: " + JSON.stringify({ label, receipt, marker: summary }));
}

test("Codex abort: already-aborted signal starts zero processes and preserves exact empty failure receipt/listeners", async t => {
  const root = await tempDirectory(t), marker = path.join(root, "must-not-exist.txt"), controller = new AbortController();
  const signals = new EventEmitter(), previous = () => {}, previousAbort = () => {};
  signals.on("SIGINT", previous); controller.signal.addEventListener("abort", previousAbort);
  const reason = new Error("original stop identity"); controller.abort(reason);
  const result = await fake(`import fs from 'node:fs';fs.writeFileSync(${JSON.stringify(marker)},'must-not-run');`, {
    signal: controller.signal, signalTarget: signals,
    snapshot: () => { throw new Error("no owned process exists: must not scan"); },
    terminate: () => { throw new Error("no owned process exists: must not terminate"); },
  });
  assert.equal(controller.signal.reason, reason); assert.equal(result.receipt.pid, null); assert.equal(result.receipt.rootIdentity, null);
  assert.equal(result.receipt.passed, false); assert.equal(result.receipt.interrupted, "aborted"); assert.equal(result.receipt.timedOut, false);
  assert.equal(result.receipt.startupError, null); assert.deepEqual(result.receipt.stopReasons, ["aborted"]);
  assert.equal(result.receipt.closeConfirmed, true); assert.equal(result.receipt.cleanupConfirmed, true); assert.equal(result.receipt.logsComplete, true);
  assert.equal(result.stdoutBytes.length, 0); assert.equal(result.stderrBytes.length, 0);
  assert.deepEqual(result.receipt.observedSha256, { stdout: digest(Buffer.alloc(0)), stderr: digest(Buffer.alloc(0)) });
  assert.deepEqual(result.receipt.capturedBytes, { stdout: 0, stderr: 0 }); assert.deepEqual(result.receipt.observedBytes, { stdout: 0, stderr: 0 });
  assert.deepEqual(result.receipt.remainingOwned, []); assert.deepEqual(result.receipt.unverifiedDescendantPids, []);
  assert.deepEqual(result.receipt.cleanupErrors, []); assert.equal(signals.listenerCount("SIGINT"), 1); assert.equal(signals.listenerCount("SIGTERM"), 0);
  assert.deepEqual(getEventListeners(controller.signal, "abort"), [previousAbort]);
  await assert.rejects(fs.stat(marker), { code: "ENOENT" });
});

test("Codex abort: launch cancelled during asynchronous packet preparation retains original claim-bound failure files, never a publication", async t => {
  const root = await tempDirectory(t), instruction = await channel.loadCodexInstruction();
  const manifest = await packets.writePacket({ packetDir: path.join(root, "packet"), requestBytes: Buffer.from("Synthetic abort packet only.\n"), instruction });
  const manifestFile = path.join(root, "manifest.json"), recordDir = path.join(root, "records"), controller = new AbortController();
  await fs.writeFile(manifestFile, JSON.stringify(manifest));
  const pending = launch.launchCodex({ ...liveModel, executable: process.execPath, manifestFile, recordDir, sessionsRoot: path.join(root, "unused-sessions"),
    claimToken: "synthetic-abort-claim", signal: controller.signal });
  // launchCodex is suspended at its real initial file read, not at a fake model/process hook.
  controller.abort(new Error("stop during real asynchronous launcher preparation"));
  const result = await pending, envelopeBytes = await fs.readFile(path.join(recordDir, "launch.json"));
  const completion = JSON.parse(await fs.readFile(path.join(recordDir, "completion.json"), "utf8"));
  const stdoutBytes = await fs.readFile(path.join(recordDir, "stdout.jsonl")), stderrBytes = await fs.readFile(path.join(recordDir, "stderr.txt"));
  assert.equal(JSON.parse(envelopeBytes.toString("utf8")).cleanupGraceMs, 15_000, "launcher preserves the approved cleanup default in the original launch envelope");
  assert.equal(completion.cleanupGraceMs, 15_000, "launcher and runtime agree without changing completion validation");
  assert.equal(result.passed, false); assert.equal(result.nativeTranscript, null);
  assert.equal(completion.pid, null); assert.equal(completion.rootIdentity, null); assert.equal(completion.passed, false);
  assert.equal(completion.interrupted, "aborted"); assert.deepEqual(completion.stopReasons, ["aborted"]); assert.equal(completion.timedOut, false);
  assert.equal(completion.claimToken, "synthetic-abort-claim"); assert.equal(completion.launchSha256, digest(envelopeBytes));
  assert.equal(stdoutBytes.length, 0); assert.equal(stderrBytes.length, 0);
  assert.equal(completion.stdoutSha256, digest(stdoutBytes)); assert.equal(completion.stderrSha256, digest(stderrBytes));
  assert.ok(processes.codexCompletionFindings(completion, { launchSha256: digest(envelopeBytes), claimToken: completion.claimToken,
    stdoutBytes, stderrBytes }).includes("completion_not_normal"));
  assert.ok(processes.codexCompletionFindings({ ...completion, passed: true }, { launchSha256: digest(envelopeBytes), claimToken: completion.claimToken,
    stdoutBytes, stderrBytes }).includes("completion_not_normal"), "an edited passed summary cannot erase the actual aborted completion");
  const audit = JSON.parse(await fs.readFile(path.join(recordDir, "audit.json"), "utf8"));
  assert.equal(audit.schemaVersion, "lightweight-codex-launch-failed-v1"); assert.equal(audit.passed, false);
  assert.equal(audit.nativeTranscript, null); assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("Codex abort: signal before launcher entry cannot start even a readable owned Node executable", async t => {
  const root = await tempDirectory(t), instruction = await channel.loadCodexInstruction();
  const manifest = await packets.writePacket({ packetDir: path.join(root, "packet"), requestBytes: Buffer.from("Synthetic pre-abort packet.\n"), instruction });
  const manifestFile = path.join(root, "manifest.json"), recordDir = path.join(root, "records"), controller = new AbortController();
  await fs.writeFile(manifestFile, JSON.stringify(manifest)); controller.abort();
  const result = await launch.launchCodex({ ...liveModel, executable: process.execPath, manifestFile, recordDir,
    sessionsRoot: path.join(root, "never-read-sessions"), signal: controller.signal });
  assert.equal(result.passed, false); assert.equal(result.completion.pid, null); assert.equal(result.completion.interrupted, "aborted");
  assert.equal(result.completion.startupError, null); assert.deepEqual(result.completion.stopReasons, ["aborted"]);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("Codex abort: after actual owned Node parent/child identity is witnessed, cancellation uses original bounded cleanup", async t => {
  const root = await tempDirectory(t), marker = path.join(root, "actual-owned-pids.json"), controller = new AbortController(), signals = new EventEmitter();
  let observed = false, abortImmediate: ReturnType<typeof setImmediate> | undefined;
  // Independent 35s fixture failsafes exceed the approved 10s+15s window. They
  // prevent infinite synthetic leftovers, never prove bounded cleanup success.
  const script = `import {spawn} from 'node:child_process';import fs from 'node:fs';const c=spawn(process.execPath,['-e','setInterval(()=>{},1000);setTimeout(()=>process.exit(0),35000)'],{stdio:'inherit'});fs.writeFileSync(${JSON.stringify(marker)},JSON.stringify({parent:process.pid,child:c.pid}));setInterval(()=>{},1000);setTimeout(()=>process.exit(0),35000);`;
  const startedAt = Date.now();
  try {
    const result = await fake(script, { signal: controller.signal, signalTarget: signals,
      // This wrapper observes the unchanged real OS inventory. Explicitly keep
      // the production combined cleanup helper; arbitrary injected snapshots
      // otherwise retain full control and never opt in to physical cleanup.
      combinedScan: processes.scanAndTerminateVerifiedProcesses,
      snapshot: async (timeoutMs: number, context: SnapshotContext) => {
        const rows = await processes.processSnapshot(timeoutMs, context);
        let ids: { parent: number; child: number } | null = null;
        try { ids = JSON.parse(await fs.readFile(marker, "utf8")); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
        const candidate = ids ? fixtureOwnedRoot(rows, ids.parent, startedAt) : null;
        const owned: InventoryIdentity[] = candidate ? processes.ownedProcessTree(candidate, rows).owned : [];
        if (!observed && !abortImmediate && ids && candidate && fixtureWindowOpen(context)
          && owned.some(row => row.pid === candidate.pid && row.creationTime === candidate.creationTime && row.parentPid === process.pid)
          && owned.some(row => row.pid === ids!.child && row.parentPid === candidate.pid && BigInt(row.creationTime) >= BigInt(candidate.creationTime))) {
          // Let scan's await continuation validate/admit the returned real rows
          // first. A delayed check-phase callback never bypasses its deadline.
          abortImmediate = setImmediate(() => {
            abortImmediate = undefined;
            if (!fixtureWindowOpen(context)) return;
            observed = true; controller.abort(new Error("stop after actual owned identity"));
          });
        }
        return rows;
      },
    });
    await logFixtureReceipt("actual-abort", result.receipt, marker);
    const ids = JSON.parse(await fs.readFile(marker, "utf8"));
    assert.equal(observed, true); assert.equal(result.receipt.pid, ids.parent); assert.equal(result.receipt.rootIdentity.pid, ids.parent);
    assert.equal(result.receipt.passed, false); assert.equal(result.receipt.interrupted, "aborted"); assert.equal(result.receipt.timedOut, false);
    assert.deepEqual(result.receipt.stopReasons, ["aborted"]); assert.equal(result.receipt.cleanupConfirmed, true, JSON.stringify(result.receipt));
    assert.equal(result.receipt.closeConfirmed, true); assert.equal(result.receipt.logsComplete, true);
    assert.deepEqual(result.receipt.remainingOwned, []); assert.deepEqual(result.receipt.unverifiedDescendantPids, []); assert.deepEqual(result.receipt.cleanupErrors, []);
    const current = await processes.processSnapshot();
    assert.ok(!current.some((entry: { pid: number }) => entry.pid === ids.parent || entry.pid === ids.child), "both owned processes ended");
    assert.equal(signals.listenerCount("SIGINT"), 0); assert.equal(signals.listenerCount("SIGTERM"), 0);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  } finally { clearImmediate(abortImmediate); }
});

test("Codex abort: an unused optional signal does not change exact output, ordinary pass, or preexisting listeners", async t => {
  const root = await tempDirectory(t), ready = path.join(root, "normal-owned-pid.json"), release = path.join(root, "release-after-real-snapshot");
  const controller = new AbortController(), existing = () => {}; controller.signal.addEventListener("abort", existing);
  let releaseImmediate: ReturnType<typeof setImmediate> | undefined, releaseWrite: Promise<void> | undefined, releaseError: unknown;
  // Only this synthetic child waits for its own fixture marker. The marker is
  // published after a real in-window root observation, never used as identity.
  // The independent 35s self-exit exceeds the approved 10s+15s window and cannot prove cleanup.
  const script = `import fs from 'node:fs';const ready=${JSON.stringify(ready)};fs.writeFileSync(ready+'.tmp',JSON.stringify({pid:process.pid}),{flag:'wx'});fs.renameSync(ready+'.tmp',ready);process.stdout.write("unchanged stdout\\n");process.stderr.write("unchanged stderr\\n");let done=false;const finish=()=>{if(done)return;done=true;process.exit(0);};const check=()=>{if(fs.existsSync(${JSON.stringify(release)}))finish();else setTimeout(check,10);};check();setTimeout(finish,35000);`;
  const startedAt = Date.now();
  try {
    const result = await fake(script, { signal: controller.signal,
      snapshot: async (timeoutMs: number, context: SnapshotContext) => {
        const rows = await processes.processSnapshot(timeoutMs, context);
        let ids: { pid: number } | null = null;
        try { ids = JSON.parse(await fs.readFile(ready, "utf8")); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
        const candidate = ids ? fixtureOwnedRoot(rows, ids.pid, startedAt) : null;
        if (!releaseImmediate && !releaseWrite && candidate && fixtureWindowOpen(context)) {
          releaseImmediate = setImmediate(() => {
            releaseImmediate = undefined;
            if (!fixtureWindowOpen(context)) return;
            releaseWrite = fs.writeFile(release, "SYNTHETIC RELEASE ONLY\n", { flag: "wx" }).catch(error => { releaseError = error; });
          });
        }
        return rows;
      },
    });
    await logFixtureReceipt("unused-signal", result.receipt, ready);
    await releaseWrite;
    if (!releaseWrite) throw new Error("The synthetic normal child must receive this fixture's real in-window release, not merely self-exit at its failsafe.");
    if (releaseError) throw releaseError;
    assert.equal(result.receipt.passed, true, JSON.stringify(result.receipt)); assert.equal(result.receipt.interrupted, null);
    assert.deepEqual(result.receipt.stopReasons, []); assert.equal(result.stdoutBytes.toString(), "unchanged stdout\n");
    assert.equal(result.stderrBytes.toString(), "unchanged stderr\n"); assert.deepEqual(getEventListeners(controller.signal, "abort"), [existing]);
    const receiptSnapshot = JSON.stringify(result.receipt), stdoutSnapshot = Buffer.from(result.stdoutBytes), stderrSnapshot = Buffer.from(result.stderrBytes);
    controller.abort(new Error("late stop after settled receipt"));
    assert.equal(JSON.stringify(result.receipt), receiptSnapshot); assert.ok(result.stdoutBytes.equals(stdoutSnapshot)); assert.ok(result.stderrBytes.equals(stderrSnapshot));
    assert.deepEqual(getEventListeners(controller.signal, "abort"), [existing]);
  } finally { clearImmediate(releaseImmediate); await releaseWrite; }
});

test("Codex abort: invalid optional signal is refused without model startup or fake success", async () => {
  await assert.rejects(fake("throw new Error('must not run')", { signal: {} }), /Invalid Codex abort signal/);
  await assert.rejects(launch.launchCodex({ signal: {} }), /Invalid Codex abort signal/);
});
