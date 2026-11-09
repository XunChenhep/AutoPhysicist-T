// Owned Node processes and synthetic inventories only. No model, provider, port,
// account metadata, historical instance or scientific input is used here.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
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
const row = (pid: number, parentPid: number, creationTime: string) => ({ pid, parentPid, creationTime });
const fake = (script: string, extra = {}) => processes.runCodexProcess({ executable: process.execPath,
  args: ["--input-type=module", "-e", script], cwd: process.cwd(), timeoutMs: 10_000, cleanupGraceMs: 15_000, ...extra });

test("Codex ownership: current creation-time ancestry only, descendants first, never recycled or preexisting PIDs", () => {
  const root = row(7, 1, "100"), child = row(8, 7, "110"), grandchild = row(9, 8, "120");
  const tree = processes.ownedProcessTree(root, [root, child, grandchild, row(10, 7, "90"), row(11, 55, "130")]);
  assert.deepEqual(tree.owned.map((value: { pid: number }) => value.pid), [9, 8, 7]);
  assert.deepEqual(tree.unverified, []);
  const replacement = processes.ownedProcessTree(root, [row(7, 99, "200"), row(8, 7, "210")]);
  assert.deepEqual(replacement, { owned: [], unverified: [] });
  const orphan = processes.ownedProcessTree(root, [child]);
  assert.deepEqual(orphan.owned, []); assert.deepEqual(orphan.unverified, [child]);
  const remembered = processes.ownedProcessTree(root, [child, grandchild], [child]);
  assert.deepEqual(remembered.owned.map((value: { pid: number }) => value.pid), [9, 8]);
});

test("Codex process: owned Node normal exit preserves exact bytes, hashes, identity and signal listeners", async t => {
  const signals = new EventEmitter(), existing = () => {};
  signals.on("SIGINT", existing);
  const root = await tempDirectory(t), ready = path.join(root, "normal-owned-pid.json"), release = path.join(root, "release-after-real-snapshot");
  let releaseImmediate: ReturnType<typeof setImmediate> | undefined, releaseWrite: Promise<void> | undefined, releaseError: unknown;
  // The marker schedules this synthetic fixture only. Identity still comes from
  // the unchanged real OS inventory. Release in the check phase lets production
  // admit that sample first; a fixed short lifetime is not an identity witness.
  // The independent 35s self-exit exceeds the approved 10s+15s window and cannot prove cleanup.
  const script = `import fs from 'node:fs';const ready=${JSON.stringify(ready)};fs.writeFileSync(ready+'.tmp',JSON.stringify({pid:process.pid}),{flag:'wx'});fs.renameSync(ready+'.tmp',ready);process.stdout.write("owned stdout\\n");process.stderr.write("owned stderr\\n");let done=false;const finish=()=>{if(done)return;done=true;process.exit(0);};const check=()=>{if(fs.existsSync(${JSON.stringify(release)}))finish();else setTimeout(check,10);};check();setTimeout(finish,35000);`;
  const startedAt = Date.now(), earliest = BigInt(startedAt + 11644473600000) * 10000n;
  type Identity = { pid: number; parentPid: number; creationTime: string };
  type Context = { phase: string; deadlineAt: number; signal: AbortSignal };
  const windowOpen = (context: Context) => ["initial", "periodic"].includes(context.phase)
    && Number.isFinite(context.deadlineAt) && !context.signal.aborted && performance.now() < context.deadlineAt;
  try {
    const result = await fake(script, { signalTarget: signals, snapshot: async (timeoutMs: number, context: Context) => {
      const rows: Identity[] = await processes.processSnapshot(timeoutMs, context);
      let ids: { pid: number } | null = null;
      try { ids = JSON.parse(await fs.readFile(ready, "utf8")); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      const valid = Array.isArray(rows) && rows.every(r => r && Number.isSafeInteger(r.pid) && r.pid > 0
        && Number.isSafeInteger(r.parentPid) && r.parentPid >= 0 && typeof r.creationTime === "string" && /^\d+$/.test(r.creationTime))
        && new Set(rows.map(r => r.pid)).size === rows.length;
      const candidate = valid && ids ? rows.find(r => r.pid === ids!.pid && r.parentPid === process.pid
        && (process.platform !== "win32" || BigInt(r.creationTime) >= earliest)) : null;
      if (!releaseImmediate && !releaseWrite && candidate && windowOpen(context)) {
        releaseImmediate = setImmediate(() => {
          releaseImmediate = undefined;
          if (!windowOpen(context)) return;
          releaseWrite = fs.writeFile(release, "SYNTHETIC RELEASE ONLY\n", { flag: "wx" }).catch(error => { releaseError = error; });
        });
      }
      return rows; // Never fabricated, filtered, or substituted identity rows.
    } });
    await releaseWrite;
    assert.ok(releaseWrite, "the synthetic child must be released after a real in-window OS identity sample");
    if (releaseError) throw releaseError;
    assert.equal(result.receipt.passed, true, JSON.stringify(result.receipt));
    assert.equal(result.stdoutBytes.toString(), "owned stdout\n"); assert.equal(result.stderrBytes.toString(), "owned stderr\n");
    assert.deepEqual(result.receipt.observedSha256, { stdout: digest(result.stdoutBytes), stderr: digest(result.stderrBytes) });
    assert.equal(result.receipt.cleanupConfirmed, true); assert.equal(result.receipt.logsComplete, true);
    assert.equal(result.receipt.rootIdentity.pid, result.receipt.pid);
    assert.equal(signals.listenerCount("SIGINT"), 1); assert.equal(signals.listenerCount("SIGTERM"), 0);
  } finally { clearImmediate(releaseImmediate); await releaseWrite; }
});

test("Codex process: timeout cleans only the witnessed owned Node tree and confirms exit within grace", async () => {
  const leaf = 'setTimeout(()=>process.exit(0),35000);setInterval(()=>{},1000);';
  const script = `import {spawn} from 'node:child_process'; const c=spawn(process.execPath,['-e',${JSON.stringify(leaf)}],{stdio:'inherit'});process.stdout.write('owned-child:'+c.pid+'\\n');setTimeout(()=>process.exit(0),35000);setInterval(()=>{},1000);`;
  const start = performance.now(), result = await fake(script, { timeoutMs: 3500 });
  assert.equal(result.receipt.passed, false); assert.equal(result.receipt.timedOut, true);
  assert.equal(result.receipt.cleanupConfirmed, true, JSON.stringify(result.receipt));
  assert.deepEqual(result.receipt.remainingOwned, []); assert.ok(performance.now() - start < 19_500);
  const childPid = Number(/owned-child:(\d+)/.exec(result.stdoutBytes.toString())?.[1]);
  assert.ok(Number.isSafeInteger(childPid));
  const current = await processes.processSnapshot();
  assert.ok(!current.some((value: { pid: number }) => value.pid === childPid), "the owned child is gone, not merely its parent");
});

test("Codex process: SIGINT and SIGTERM always fail and finally restore preexisting signal handlers", async t => {
  for (const name of ["SIGINT", "SIGTERM"]) await t.test(name, async () => {
    const signals = new EventEmitter(), existing = () => {};
    signals.on(name, existing);
    const timer = setTimeout(() => signals.emit(name), 3000);
    try {
      const result = await fake('setTimeout(()=>process.exit(0),35000);setInterval(()=>{},1000);', { signalTarget: signals });
      assert.equal(result.receipt.passed, false); assert.equal(result.receipt.interrupted, name);
      assert.equal(result.receipt.cleanupConfirmed, true, JSON.stringify(result.receipt));
      assert.equal(signals.listenerCount(name), 1);
      assert.equal(signals.listenerCount(name === "SIGINT" ? "SIGTERM" : "SIGINT"), 0);
    } finally { clearTimeout(timer); }
  });
});

test("Codex process: combined output cap keeps a verifiable prefix, observed hash/count, and never claims complete logs", async () => {
  const result = await fake('setTimeout(()=>{process.stdout.write("x".repeat(8192));process.stderr.write("owned stderr");},2500);setTimeout(()=>process.exit(0),35000);setInterval(()=>{},1000);', { maxOutputBytes: 128 });
  assert.equal(result.receipt.passed, false); assert.equal(result.receipt.outputLimitExceeded, true);
  assert.equal(result.receipt.logsComplete, false); assert.equal(result.receipt.cleanupConfirmed, true, JSON.stringify(result.receipt));
  assert.equal(result.stdoutBytes.length + result.stderrBytes.length, 128);
  assert.ok(result.receipt.observedBytes.stdout + result.receipt.observedBytes.stderr > 128);
  assert.deepEqual(result.receipt.capturedBytes, { stdout: result.stdoutBytes.length, stderr: result.stderrBytes.length });
});

test("Codex process: a refused/hung cleanup is bounded and explicitly unconfirmed, never a pass", async () => {
  const start = performance.now(), signals = new EventEmitter();
  const result = await fake('setTimeout(()=>process.exit(0),1000);', { timeoutMs: 50, cleanupGraceMs: 50,
    signalTarget: signals, snapshot: () => new Promise(() => {}), terminate: () => new Promise(() => {}) });
  assert.equal(result.receipt.passed, false); assert.equal(result.receipt.cleanupConfirmed, false);
  assert.ok(result.receipt.cleanupErrors.includes("owned_process_exit_unconfirmed"));
  assert.ok(performance.now() - start < 1000); assert.equal(signals.listenerCount("SIGINT"), 0); assert.equal(signals.listenerCount("SIGTERM"), 0);
});

test("Codex process: normal exit with deterministically unwitnessed root identity is strictly boolean false", async () => {
  let terminations = 0;
  const result = await fake('process.stdout.write("SYNTHETIC UNWITNESSED IDENTITY ONLY\\n");setTimeout(()=>process.exit(0),25);', {
    snapshot: async () => [],
    terminate: async () => { terminations++; },
    signalTarget: new EventEmitter(),
    pollMs: 10,
  });
  assert.equal(result.receipt.exitCode, 0);
  assert.equal(result.receipt.closeConfirmed, true);
  assert.equal(result.receipt.cleanupConfirmed, true);
  assert.equal(result.receipt.logsComplete, true);
  assert.equal(result.receipt.rootIdentity, null);
  assert.equal(typeof result.receipt.passed, "boolean");
  assert.equal(result.receipt.passed, false);
  assert.equal(terminations, 0, "no unobserved or guessed PID may be terminated");
  assert.ok(boundFindings(result).includes("completion_identity_unwitnessed"));
});

test("Codex launch: unreadable startup still stores empty-byte receipts bound to the original claim and launch", async t => {
  const root = await tempDirectory(t), instruction = await channel.loadCodexInstruction();
  const manifest = await packets.writePacket({ packetDir: path.join(root, "packet"), requestBytes: Buffer.from("Synthetic request only.\n"), instruction });
  const manifestFile = path.join(root, "manifest.json"), recordDir = path.join(root, "records");
  await fs.writeFile(manifestFile, JSON.stringify(manifest));
  const result = await launch.launchCodex({ ...liveModel, executable: path.join(root, "absent-owned-executable.exe"), manifestFile, recordDir,
    sessionsRoot: path.join(root, "unused-sessions"), claimToken: "synthetic-claim-1", requireAllParts: false });
  assert.equal(result.passed, false); assert.equal(result.nativeTranscript, null);
  const envelopeBytes = await fs.readFile(path.join(recordDir, "launch.json"));
  const completion = JSON.parse(await fs.readFile(path.join(recordDir, "completion.json"), "utf8"));
  assert.equal(completion.claimToken, "synthetic-claim-1"); assert.equal(completion.launchSha256, digest(envelopeBytes));
  assert.equal(completion.startupError, "ENOENT"); assert.equal(completion.stdoutSha256, digest(Buffer.alloc(0)));
  assert.equal(completion.stderrSha256, digest(Buffer.alloc(0))); assert.equal((await fs.readFile(path.join(recordDir, "stdout.jsonl"))).length, 0);
  assert.ok(processes.codexCompletionFindings(completion, { launchSha256: digest(envelopeBytes), claimToken: "synthetic-claim-1",
    stdoutBytes: Buffer.alloc(0), stderrBytes: Buffer.alloc(0) }).length > 0);
});

test("Codex formal completion validator rejects legacy/synthetic flags, changed claim/hash, incomplete logs, unsafe identities and unbounded limits", () => {
  const stdoutBytes = Buffer.from("synthetic output\n"), stderrBytes = Buffer.alloc(0), launchSha256 = "a".repeat(64);
  const complete = { schemaVersion: "lightweight-codex-process-v1", passed: true, pid: 7, rootIdentity: row(7, 1, "100"),
    exitCode: 0, signal: null, startupError: null, timedOut: false, interrupted: null, outputLimitExceeded: false, stopReasons: [],
    closeConfirmed: true, cleanupConfirmed: true, logsComplete: true, cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [],
    timeoutMs: 90 * 60_000, cleanupGraceMs: 1000, elapsedMs: 500, maxOutputBytes: 1024, launchSha256, claimToken: "synthetic-claim",
    capturedBytes: { stdout: stdoutBytes.length, stderr: 0 }, observedBytes: { stdout: stdoutBytes.length, stderr: 0 },
    observedSha256: { stdout: digest(stdoutBytes), stderr: digest(stderrBytes) }, stdoutSha256: digest(stdoutBytes), stderrSha256: digest(stderrBytes) };
  const check = (value: unknown) => processes.codexCompletionFindings(value, { launchSha256, claimToken: "synthetic-claim", stdoutBytes, stderrBytes });
  assert.deepEqual(check(complete), []);
  for (const changed of [{ ...complete, timedOut: true }, { ...complete, interrupted: "SIGINT" }, { ...complete, outputLimitExceeded: true },
    { ...complete, cleanupConfirmed: false }, { ...complete, logsComplete: false }, { ...complete, rootIdentity: null }, { ...complete, timeoutMs: 90 * 60_000 + 1 },
    { ...complete, elapsedMs: complete.timeoutMs + complete.cleanupGraceMs + 1 }, { ...complete, claimToken: "other" }, { ...complete, launchSha256: "b".repeat(64) },
    { ...complete, observedBytes: { stdout: stdoutBytes.length + 1, stderr: 0 } }, { ...complete, remainingOwned: [row(8, 7, "110")] }, { exitCode: 0 }])
    assert.ok(check(changed).length > 0);
  for (const value of [null, undefined, false, 0, "", Number.NaN]) {
    assert.ok(check({ ...complete, rootIdentity: value }).includes("completion_identity_unwitnessed"), "every falsy identity remains unproved");
    assert.ok(check({ ...complete, passed: value }).includes("completion_not_bounded_codex_process"), "no falsy summary flag may become a pass");
  }
});

// Real self-exiting Node, SYNTHETIC inventories only. These markers are never
// Native qualifications, and no real or guessed PID is killed by this fixture.
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
async function inventoryFixture(t: Parameters<typeof tempDirectory>[0], mode: string) {
  const directory = await tempDirectory(t), ready = path.join(directory, "ready.json"), ended = path.join(directory, "ended.json"), release = path.join(directory, "release");
  let count = 0, marker: { pid: number; parentPid: number; creationTime: string };
  const queryBudgets: number[] = [], queryPhases: string[] = [];
  let released: Promise<void> | undefined;
  // snapshot's resolution/rejection is consumed in the scan's await continuation
  // before this check-phase callback writes release. The child cannot exit first
  // merely because CI/Windows was slow to consume its atomic ready marker.
  const releaseAfterSnapshot = () => {
    released ??= new Promise<void>((resolve, reject) => {
      setImmediate(() => { void fs.writeFile(release, "SYNTHETIC RELEASE ONLY\n", { flag: "wx" }).then(() => resolve(), reject); });
    });
  };
  const waitFor = async (file: string) => {
    const deadline = performance.now() + 5000;
    for (;;) {
      try { return JSON.parse(await fs.readFile(file, "utf8")); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      assert.ok(performance.now() < deadline, "Synthetic owned child must create its marker within the fixture bound");
      await pause(5);
    }
  };
  // Only this synthetic child writes its markers and exits itself. A bounded
  // failsafe prevents a broken test handshake from leaving a child behind; it
  // does not change any receipt assertion or turn uncertainty into success.
  const script = `import fs from 'node:fs';const atomic=(file,text)=>{const temp=file+'.tmp';fs.writeFileSync(temp,text,{flag:'wx'});fs.renameSync(temp,file);};atomic(${JSON.stringify(ready)},JSON.stringify({pid:process.pid,parentPid:process.ppid,creationTime:(BigInt(Date.now()+11644473600000)*10000n).toString()}));process.stdout.write('SYNTHETIC INVENTORY ONLY\\n');let done=false;const finish=()=>{if(done)return;done=true;atomic(${JSON.stringify(ended)},'{}');process.exit(0);};const check=()=>{if(fs.existsSync(${JSON.stringify(release)}))finish();else setTimeout(check,5);};check();setTimeout(finish,4000);`;
  const result = await fake(script, { pollMs: mode === "final" ? 5000 : 15, timeoutMs: mode === "tail-budget" ? 800 : 5000,
    cleanupGraceMs: mode === "unverified" ? 350 : 1000,
    snapshot: async (queryBudgetMs: number, context: { phase: string }) => {
      queryBudgets.push(queryBudgetMs); queryPhases.push(context?.phase);
      count++; marker ??= await waitFor(ready);
      const selfEnded = await fs.stat(ended).then(() => true, error => { if (error.code === "ENOENT") return false; throw error; });
      if (mode === "initial" && count === 1 || mode === "periodic" && count === 2
        || mode === "stale" && count === 2 || mode === "identity" && count === 2 || mode === "parent" && count === 2
        || mode === "budget" && count <= 4 || mode === "final" && count === 2) {
        if (mode === "budget" && count === 4) releaseAfterSnapshot();
        throw new Error("process_helper_timeout");
      }
      if (mode === "unknown" && count === 1) { releaseAfterSnapshot(); throw new Error("secret command / PRIVATE API key must never appear in metadata"); }
      if (mode === "unreadable" && count === 1) { releaseAfterSnapshot(); throw new Error("process_helper_unreadable"); }
      if (mode === "malformed" && count === 1) { releaseAfterSnapshot(); return [null]; }
      if (mode === "stale" && count === 3 || mode === "pending" && count === 2) {
        releaseAfterSnapshot();
        await waitFor(ended); await pause(25); return [marker]; // old pre-close sample delivered after close
      }
      if (mode === "exit" && count === 2) { releaseAfterSnapshot(); await waitFor(ended); await pause(25); throw new Error("process_helper_timeout"); }
      if (mode === "double-close" && count === 2) throw new Error("process_helper_timeout");
      if (mode === "double-close" && count === 3) { releaseAfterSnapshot(); await waitFor(ended); await pause(25); throw new Error("process_helper_timeout"); }
      if (mode === "helper-unclosed" && count === 2) {
        releaseAfterSnapshot(); await waitFor(ended); await pause(25);
        throw Object.assign(new Error("process_helper_close_unconfirmed"), { helperCloseConfirmed: false, helperFailureReason: "process_helper_timeout" });
      }
      if ((mode === "identity" || mode === "parent") && !selfEnded && count >= 3) {
        releaseAfterSnapshot();
        return [{ ...marker, ...(mode === "identity" ? { creationTime: String(BigInt(marker.creationTime) + 1n) } : { parentPid: marker.parentPid + 1 }) }];
      }
      if (mode === "unverified" && selfEnded) return [row(marker.pid + 100000, marker.pid, String(BigInt(marker.creationTime) + 1n))];
      if (mode === "initial" && count === 2 || mode === "periodic" && count === 3
        || (mode === "final" || mode === "unverified") && count === 1 || (mode === "query-budget" || mode === "tail-budget") && count === 2) releaseAfterSnapshot();
      return selfEnded ? [] : [marker];
    }, terminate: async () => { /* synthetic only: actual child exits itself */ },
  });
  await waitFor(ended); await pause(25); // fixture removal never races an actual child
  await released;
  assert.equal(result.receipt.exitCode, 0); assert.equal(result.receipt.closeConfirmed, true);
  return { result, count, queryBudgets, queryPhases };
}

function boundFindings(result: Awaited<ReturnType<typeof processes.runCodexProcess>>, override: object = {}) {
  const launchSha256 = "a".repeat(64), claimToken = "synthetic-inventory-only";
  return processes.codexCompletionFindings({ ...result.receipt, launchSha256, claimToken,
    stdoutSha256: digest(result.stdoutBytes), stderrSha256: digest(result.stderrBytes), ...override },
  { launchSha256, claimToken, stdoutBytes: result.stdoutBytes, stderrBytes: result.stderrBytes });
}

for (const mode of ["initial", "periodic"]) test(`Codex inventory: bounded ${mode} query recovery retains failure facts and proves a fresh post-close scan`, async t => {
  const { result } = await inventoryFixture(t, mode), receipt = result.receipt, audit = receipt.inventoryVerification;
  assert.equal(receipt.passed, true, JSON.stringify(receipt)); assert.deepEqual(receipt.cleanupErrors, []);
  assert.equal(audit.failures, 1); assert.equal(audit.events[0].phase, mode);
  assert.equal(audit.events[0].reason, "process_helper_timeout");
  assert.equal(audit.events[0].recoverable, true); assert.equal(audit.events[0].recoveredBy.liveAtFinish, true);
  assert.ok(audit.events[0].recoveredBy.sequence > audit.events[0].sequence);
  assert.ok(audit.finalScan.sequence > audit.events[0].recoveredBy.sequence);
  assert.equal(audit.finalScan.closedAtStart, true); assert.ok(audit.finalScan.startedElapsedMs >= audit.closeElapsedMs);
  assert.deepEqual(boundFindings(result), []);
  assert.equal(receipt.timeoutMs, 5000); assert.equal(receipt.cleanupGraceMs, 1000);
  assert.equal(result.stdoutBytes.toString(), "SYNTHETIC INVENTORY ONLY\n");
});

for (const mode of ["exit", "stale", "identity", "parent", "budget", "unknown", "unreadable", "malformed", "final", "unverified"])
  test(`Codex inventory: ${mode} uncertainty remains failed; later empty inventories cannot promote it`, async t => {
    const { result } = await inventoryFixture(t, mode), receipt = result.receipt, audit = receipt.inventoryVerification;
    assert.equal(receipt.passed, false, JSON.stringify(receipt)); assert.ok(boundFindings(result).length > 0);
    if (mode !== "unverified") assert.ok(receipt.cleanupErrors.includes("process_inventory_failed"), JSON.stringify(receipt));
    if (mode === "budget") { assert.equal(audit.failures, 4); assert.equal(audit.events[3].recoverable, false); }
    if (mode === "unknown") { assert.equal(audit.events[0].reason, "process_inventory_unknown"); assert.ok(!JSON.stringify(receipt).includes("PRIVATE API key")); }
    if (mode === "final") { assert.equal(audit.events[0].phase, "cleanup"); assert.equal(audit.events[0].recoveredBy, null); }
    if (mode === "identity" || mode === "parent") assert.ok(receipt.cleanupErrors.includes("process_identity_changed"));
    if (mode === "stale") assert.equal(audit.events[0].recoveredBy, null, "post-exit result cannot resolve an earlier failure");
    if (mode === "unverified") { assert.equal(receipt.cleanupConfirmed, false); assert.ok(receipt.unverifiedDescendantPids.length > 0); }
    const saved = JSON.stringify(receipt); await pause(25); assert.equal(JSON.stringify(receipt), saved);
  });

test("Codex inventory: pending pre-close scan is not reused as terminal cleanup, even without query errors", async t => {
  const { result, count } = await inventoryFixture(t, "pending"), receipt = result.receipt;
  assert.equal(receipt.passed, true, JSON.stringify(receipt)); assert.ok(count >= 3, "new physical inventory after pending result is required");
  assert.equal(receipt.inventoryVerification.failures, 0); assert.equal(receipt.inventoryVerification.finalScan.closedAtStart, true);
  assert.equal(receipt.inventoryVerification.finalScan.sequence, receipt.inventoryVerification.attempts);
  assert.deepEqual(boundFindings(result), []);
});

test("Codex inventory formal validator rejects forged/contradictory recovery metadata without throwing", async t => {
  const { result } = await inventoryFixture(t, "initial"), good = result.receipt.inventoryVerification;
  const variants = [null, false, {}, { ...good, events: [null] }, { ...good, events: [false] },
    { ...good, failures: 4 }, { ...good, eventsTruncated: true },
    { ...good, finalScan: { ...good.finalScan, closedAtStart: false } },
    { ...good, finalScan: { ...good.finalScan, sequence: good.attempts - 1 } },
    { ...good, finalScan: { ...good.finalScan, startedElapsedMs: good.closeElapsedMs - 1 } },
    { ...good, events: [{ ...good.events[0], recoveredBy: null }] },
    { ...good, events: [{ ...good.events[0], phase: "cleanup" }] },
    { ...good, events: [{ ...good.events[0], recoverable: false }] },
    { ...good, events: [{ ...good.events[0], recoveredBy: { ...good.events[0].recoveredBy, liveAtFinish: false } }] },
    { ...good, events: [{ ...good.events[0], recoveredBy: { ...good.events[0].recoveredBy, rootIdentity: { ...result.receipt.rootIdentity, parentPid: 1 } } }] }];
  for (const inventoryVerification of variants) assert.ok(boundFindings(result, { inventoryVerification }).length > 0);
  assert.deepEqual(boundFindings(result, { inventoryVerification: undefined }), [], "historical clean receipt compatibility is unchanged");
});

// M140: trusted helper DTOs only; never powershell/CIM, Native, model or service.
function helperFixture({ closeAfterKill = 5, neverClose = false, normalAfter = null as number | null, closeInMicrotask = false } = {}) {
  let spawned = 0, active = 0, maximumActive = 0, kills = 0;
  const spawnHelper = () => {
    spawned++; active++; maximumActive = Math.max(maximumActive, active);
    const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter & { destroy: () => void }; kill: () => boolean; unref: () => void };
    child.stdout = Object.assign(new EventEmitter(), { destroy: () => {} }); child.unref = () => {};
    let closed = false;
    const close = (code: number) => { if (closed) return; closed = true; active--; child.emit("close", code); };
    child.kill = () => { kills++; if (!neverClose) { if (closeAfterKill === 0) close(1); else setTimeout(() => close(1), closeAfterKill); } return true; };
    if (normalAfter !== null) setTimeout(() => { child.stdout.emit("data", Buffer.from("[]")); close(0); }, normalAfter);
    if (closeInMicrotask) queueMicrotask(() => { child.stdout.emit("data", Buffer.from("[]")); close(0); });
    return child;
  };
  return { spawnHelper, stats: () => ({ spawned, active, maximumActive, kills }) };
}

test("M140 helper: query timeout waits for actual close before another physical helper may start", async () => {
  const f = helperFixture({ closeAfterKill: 0 });
  await assert.rejects(processes.trustedPowerShellJson("SYNTHETIC DTO ONLY", 120, { spawnHelper: f.spawnHelper }),
    (error: Error & { helperCloseConfirmed?: boolean }) => error.message === "process_helper_timeout" && error.helperCloseConfirmed === true);
  assert.equal(f.stats().active, 0);
  await assert.rejects(processes.trustedPowerShellJson("SYNTHETIC DTO ONLY", 120, { spawnHelper: f.spawnHelper }));
  assert.equal(f.stats().maximumActive, 1); assert.equal(f.stats().spawned, 2);
});

test("M140 helper: unconfirmed physical close is fatal within the shared helper budget", async () => {
  const f = helperFixture({ neverClose: true }), started = performance.now();
  await assert.rejects(processes.trustedPowerShellJson("SYNTHETIC DTO ONLY", 80, { spawnHelper: f.spawnHelper }),
    (error: Error & { helperCloseConfirmed?: boolean; helperFailureReason?: string }) => error.message === "process_helper_close_unconfirmed"
      && error.helperCloseConfirmed === false && error.helperFailureReason === "process_helper_timeout");
  assert.ok(performance.now() - started < 750); assert.equal(f.stats().spawned, 1);
});

test("M140 helper: slower neutral query fits the explicit budget; absolute original deadline still dominates", async () => {
  const slow = helperFixture({ normalAfter: 35 });
  assert.deepEqual(await processes.trustedPowerShellJson("SYNTHETIC DTO ONLY", 150, { spawnHelper: slow.spawnHelper }), []);
  const late = helperFixture({ neverClose: true }), started = performance.now();
  await assert.rejects(processes.trustedPowerShellJson("SYNTHETIC DTO ONLY", 5000,
    { spawnHelper: late.spawnHelper, deadlineAt: performance.now() + 60 }));
  assert.ok(performance.now() - started < 750); assert.equal(late.stats().spawned, 1);
  const invalid = helperFixture();
  await assert.rejects(processes.trustedPowerShellJson("SYNTHETIC DTO ONLY", 10001, { spawnHelper: invalid.spawnHelper }));
  assert.equal(invalid.stats().spawned, 0);
});

test("M140 inventory: default10s query and independent cleanup are clamped to their original remaining budgets", async t => {
  const { result, queryBudgets } = await inventoryFixture(t, "query-budget"), r = result.receipt, v = r.inventoryVerification;
  assert.equal(r.passed, true, JSON.stringify(r)); assert.equal(r.inventoryHelperTimeoutMs, 10_000);
  assert.ok(queryBudgets[0] > 2500 && queryBudgets[0] <= 5000);
  assert.ok(queryBudgets.at(-1)! <= r.cleanupGraceMs);
  assert.ok(v.finalScan.queryBudgetMs <= r.cleanupGraceMs);
  assert.ok(v.finalScan.startedElapsedMs + v.finalScan.queryBudgetMs <= v.cleanupDeadlineElapsedMs);
  assert.deepEqual(boundFindings(result), []);
  for (const changed of [{ ...v, helperTimeoutMs: 10001 }, { ...v, helperTimeoutMs: 1 },
    { ...v, finalScan: { ...v.finalScan, queryBudgetMs: v.helperTimeoutMs + 1 } },
    { ...v, finalScan: { ...v.finalScan, budgetDeadlineElapsedMs: v.cleanupDeadlineElapsedMs + 1 } }])
    assert.ok(boundFindings(result, { inventoryVerification: changed }).length > 0);
});

test("M140 inventory: exact dual-timeout crossing root close remains failed after a clean post-close scan", async t => {
  const { result } = await inventoryFixture(t, "double-close"), r = result.receipt, v = r.inventoryVerification;
  assert.equal(r.exitCode, 0); assert.equal(r.closeConfirmed, true); assert.equal(r.cleanupConfirmed, true);
  assert.equal(r.passed, false); assert.equal(v.failures, 2);
  assert.ok(v.events.every((e: { reason: string; recoveredBy: unknown }) => e.reason === "process_helper_timeout" && e.recoveredBy === null));
  assert.equal(v.events[0].liveAtFinish, true); assert.equal(v.events[0].recoverable, true);
  assert.equal(v.events[1].liveAtFinish, false); assert.equal(v.events[1].recoverable, false);
  assert.ok(v.events[1].finishedElapsedMs >= v.closeElapsedMs);
  assert.ok(v.finalScan.startedElapsedMs >= v.closeElapsedMs);
  assert.ok(r.cleanupErrors.includes("process_inventory_failed")); assert.ok(boundFindings(result).length > 0);
});

test("M140 inventory: helper close uncertainty forbids all subsequent physical queries and cannot recover", async t => {
  const { result, count } = await inventoryFixture(t, "helper-unclosed"), r = result.receipt;
  assert.equal(count, 2); assert.equal(r.passed, false); assert.equal(r.cleanupConfirmed, false);
  assert.ok(r.cleanupErrors.includes("process_helper_close_unconfirmed"));
  assert.equal(r.inventoryVerification.events[0].recoverable, false);
  assert.equal(r.inventoryVerification.events[0].helperFailureReason, "process_helper_timeout");
  assert.equal(r.inventoryVerification.events[0].recoveredBy, null);
});

test("M140 inventory: helper configuration is bounded before spawning any owned process", async () => {
  for (const inventoryHelperTimeoutMs of [0, -1, 10001, 1.5, Number.NaN])
    await assert.rejects(fake('throw new Error("must not start");', { inventoryHelperTimeoutMs }));
});

test("M140 inventory: insufficient late periodic budget starts no query, preserves Native timeout and requires fresh post-close scan", async t => {
  const { result, queryPhases } = await inventoryFixture(t, "tail-budget"), r = result.receipt, v = r.inventoryVerification;
  assert.equal(r.timeoutMs, 800); assert.equal(r.timedOut, true); assert.equal(r.passed, false);
  assert.equal(r.cleanupConfirmed, true); assert.ok(r.elapsedMs <= r.timeoutMs + r.cleanupGraceMs);
  assert.equal(queryPhases[0], "initial"); assert.ok(queryPhases.slice(1).every(phase => phase === "cleanup"));
  assert.ok(v.latePeriodicSkips.count > 0 && v.latePeriodicSkips.count <= v.latePeriodicSkips.limit);
  assert.equal(v.latePeriodicSkips.successfulInventoryOrRecovery, false);
  assert.equal(v.failures, 0); assert.equal(v.finalScan.closedAtStart, true);
  assert.ok(v.finalScan.startedElapsedMs >= v.closeElapsedMs);
});

test("M140 absolute: delayed close cannot win over an already-expired helper deadline before its timer callback", async () => {
  const f = helperFixture({ closeInMicrotask: true });
  const pending = processes.trustedPowerShellJson("SYNTHETIC DTO ONLY", 30, { spawnHelper: f.spawnHelper });
  const until = performance.now() + 55; while (performance.now() < until) { /* Deterministic event-loop delay, no process. */ }
  await assert.rejects(pending, (error: Error & { helperCloseConfirmed?: boolean }) => error.message === "process_helper_timeout"
    && error.helperCloseConfirmed === true);
  assert.equal(f.stats().active, 0); assert.equal(f.stats().spawned, 1);
});

test("M140 absolute: advertised budgets cannot hide a successful query finishing beyond its real deadline", async t => {
  const { result } = await inventoryFixture(t, "query-budget"), v = result.receipt.inventoryVerification, q = v.finalScan;
  assert.deepEqual(boundFindings(result), []);
  for (const change of [
    { finishedMonotonicElapsedMs: q.budgetDeadlineElapsedMs + 1 },
    { finishedMonotonicElapsedMs: (q.queryDeadlineElapsedMs ?? q.startedElapsedMs + q.queryBudgetMs) + 0.25 },
    { queryDeadlineElapsedMs: (q.queryDeadlineElapsedMs ?? q.startedElapsedMs + q.queryBudgetMs) + 1 },
    { queryBudgetMs: 0 },
  ]) assert.ok(boundFindings(result, { inventoryVerification: { ...v, finalScan: { ...q, ...change } } }).length > 0);
});
