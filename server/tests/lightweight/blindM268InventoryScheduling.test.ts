// SYNTHETIC scheduling/receipt DTOs, plus one actual owned Node/Windows inventory
// fixture. No Native CLI/provider/research input. DTO traces are not OS proof.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const blindRoot = fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const processes = await import(pathToFileURL(path.join(blindRoot, "codexProcess.mjs")).href);
const V1 = "lightweight-codex-inventory-verification-v1", V2 = "lightweight-codex-inventory-verification-v2";
const POLICY = "windows-default-full-helper-window-v2", REASON = "native_remaining_below_full_helper_window";
const LEGACY_REASON = "native_remaining_below_helper_close_reserve";
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const empty = Buffer.alloc(0), emptySha = digest(empty), launchSha256 = "a".repeat(64), claimToken = "M268 SYNTHETIC DTO ONLY";
// Deliberately mutable JSON for adversarial field deletion; none is an actual receipt.
type IdentityDto = { pid: number; parentPid: number; creationTime: string };
type QueryDto = {
  startedElapsedMs: number; finishedElapsedMs: number;
  queryStartedElapsedMs?: number; queryBudgetMs?: number; queryDeadlineElapsedMs?: number;
  budgetDeadlineElapsedMs?: number; finishedMonotonicElapsedMs?: number;
};
type EventDto = QueryDto & {
  sequence: number; phase: string; reason: string; liveAtStart: boolean; liveAtFinish: boolean;
  recoverable: boolean; rootIdentity: IdentityDto | null;
  recoveredBy: (QueryDto & { sequence: number; liveAtFinish: boolean; rootIdentity: IdentityDto }) | null;
};
type InventoryDto = {
  schemaVersion?: string; periodicPolicy?: string | null; failureLimit: number;
  helperTimeoutMs?: number; cleanupDeadlineElapsedMs?: number; periodicMinimumRemainingMs?: number;
  latePeriodicSkips?: { count: number; limit: number; truncated: boolean; reason: string; successfulInventoryOrRecovery: boolean };
  attempts: number; failures: number; eventsTruncated: boolean; events: EventDto[]; closeElapsedMs: number;
  finalScan: QueryDto & { sequence: number; phase: string; closedAtStart: boolean };
};
type Dto = {
  schemaVersion: string; passed: boolean; pid: number; rootIdentity: IdentityDto | null;
  exitCode: number | null; signal: string | null; startupError: string | null; timedOut: boolean;
  interrupted: string | null; outputLimitExceeded: boolean; stopReasons: string[];
  closeConfirmed: boolean; cleanupConfirmed: boolean; logsComplete: boolean; cleanupErrors: string[];
  remainingOwned: IdentityDto[]; unverifiedDescendantPids: number[];
  timeoutMs: number; cleanupGraceMs: number; elapsedMs: number; maxOutputBytes: number;
  inventoryHelperTimeoutMs?: number; inventoryPeriodicPolicy?: string | null;
  launchSha256: string; claimToken: string; capturedBytes: { stdout: number; stderr: number };
  observedBytes: { stdout: number; stderr: number }; observedSha256: { stdout: string; stderr: string };
  stdoutSha256: string; stderrSha256: string; inventoryVerification?: InventoryDto;
};
const clone = <T>(value: T): T => structuredClone(value);
const options = { launchSha256, claimToken, stdoutBytes: empty, stderrBytes: empty };
const findings = (value: Dto) => processes.codexCompletionFindings(value, options) as string[];

function legacyReceipt(): Dto {
  // Exact legacy helper5000/min1000 inventory literal from the unchanged
  // absolute-cleanup-deadline regression. It must keep its original meaning.
  const inventory = { schemaVersion: V1, failureLimit: 3,
    helperTimeoutMs: 5000, cleanupDeadlineElapsedMs: 100, periodicMinimumRemainingMs: 1000,
    latePeriodicSkips: { count: 0, limit: 1000, truncated: false, reason: LEGACY_REASON, successfulInventoryOrRecovery: false },
    attempts: 1, failures: 0, eventsTruncated: false, events: [], closeElapsedMs: 50,
    finalScan: { sequence: 1, phase: "cleanup", startedElapsedMs: 55, finishedElapsedMs: 60, finishedMonotonicElapsedMs: 60,
      queryStartedElapsedMs: 55, queryBudgetMs: 45, queryDeadlineElapsedMs: 100, budgetDeadlineElapsedMs: 100, closedAtStart: true } };
  return { schemaVersion: "lightweight-codex-process-v1", passed: true, pid: 7, rootIdentity: { pid: 7, parentPid: 1, creationTime: "100" },
    exitCode: 0, signal: null, startupError: null, timedOut: false, interrupted: null, outputLimitExceeded: false, stopReasons: [],
    closeConfirmed: true, cleanupConfirmed: true, logsComplete: true, cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [],
    timeoutMs: 80, cleanupGraceMs: 50, elapsedMs: 100, maxOutputBytes: 1024, inventoryHelperTimeoutMs: 5000,
    launchSha256, claimToken, capturedBytes: { stdout: 0, stderr: 0 }, observedBytes: { stdout: 0, stderr: 0 },
    observedSha256: { stdout: emptySha, stderr: emptySha }, stdoutSha256: emptySha, stderrSha256: emptySha,
    inventoryVerification: inventory };
}

function v2Receipt(): Dto {
  const value = legacyReceipt(), inventory = value.inventoryVerification!;
  value.inventoryPeriodicPolicy = POLICY; inventory.schemaVersion = V2; inventory.periodicPolicy = POLICY;
  inventory.periodicMinimumRemainingMs = 5000; inventory.latePeriodicSkips!.reason = REASON;
  return value;
}

function recoveryReceipt(): Dto {
  const value = v2Receipt(), inventory = value.inventoryVerification!;
  value.timeoutMs = 30_000; value.cleanupGraceMs = 1000; value.elapsedMs = 7200;
  inventory.cleanupDeadlineElapsedMs = 8000; inventory.closeElapsedMs = 7000; inventory.attempts = 3; inventory.failures = 1;
  inventory.finalScan = { sequence: 3, phase: "cleanup", startedElapsedMs: 7000, finishedElapsedMs: 7100, finishedMonotonicElapsedMs: 7100,
    queryStartedElapsedMs: 7000, queryBudgetMs: 1000, queryDeadlineElapsedMs: 8000, budgetDeadlineElapsedMs: 8000, closedAtStart: true };
  inventory.events = [{ sequence: 1, phase: "periodic", reason: "process_helper_timeout", startedElapsedMs: 10, finishedElapsedMs: 5010,
    finishedMonotonicElapsedMs: 5010, queryStartedElapsedMs: 10, queryBudgetMs: 5000, queryDeadlineElapsedMs: 5010,
    budgetDeadlineElapsedMs: 30_000, liveAtStart: true, liveAtFinish: true, recoverable: true, rootIdentity: clone(value.rootIdentity),
    recoveredBy: { sequence: 2, startedElapsedMs: 5500, finishedElapsedMs: 6000, finishedMonotonicElapsedMs: 6000,
      queryStartedElapsedMs: 5500, queryBudgetMs: 5000, queryDeadlineElapsedMs: 10_500, budgetDeadlineElapsedMs: 30_000,
      liveAtFinish: true, rootIdentity: clone(value.rootIdentity!) } }];
  return value;
}

test("M268 receipt DTO: exact legacy absence and old helper5000/min1000 remain supported", () => {
  const value = legacyReceipt(); assert.deepEqual(findings(value), []);
  delete value.inventoryVerification; delete value.inventoryHelperTimeoutMs;
  assert.deepEqual(findings(value), [], "historical no-inventory compatibility is unchanged");
});

test("M268 receipt DTO: explicit v2 requires both tags and full periodic/recovery budgets", async t => {
  assert.deepEqual(findings(v2Receipt()), []); assert.deepEqual(findings(recoveryReceipt()), []);
  const variants: [string, (value: Dto) => void][] = [
    ["missing outer", value => { delete value.inventoryPeriodicPolicy; }],
    ["missing inner", value => { delete value.inventoryVerification!.periodicPolicy; }],
    ["unknown outer", value => { value.inventoryPeriodicPolicy = "unknown"; }],
    ["null outer", value => { value.inventoryPeriodicPolicy = null; }],
    ["unknown inner", value => { value.inventoryVerification!.periodicPolicy = "unknown"; }],
    ["null inner", value => { value.inventoryVerification!.periodicPolicy = null; }],
    ["mixed v1", value => { value.inventoryVerification!.schemaVersion = V1; }],
    ["missing schema", value => { delete value.inventoryVerification!.schemaVersion; }],
    ["unknown schema", value => { value.inventoryVerification!.schemaVersion = "unknown"; }],
    ["outer tag survives inventory removal", value => { delete value.inventoryVerification; }],
    ["schema survives both tag removals", value => { delete value.inventoryPeriodicPolicy; delete value.inventoryVerification!.periodicPolicy; }],
    ["legacy threshold under v2", value => { value.inventoryVerification!.periodicMinimumRemainingMs = 1000; }],
    ["legacy reason under v2", value => { value.inventoryVerification!.latePeriodicSkips!.reason = LEGACY_REASON; }],
    ["skip cannot be recovery", value => { value.inventoryVerification!.latePeriodicSkips!.successfulInventoryOrRecovery = true; }],
    ["skip count remains bounded", value => { value.inventoryVerification!.latePeriodicSkips!.count = 1001; }],
    ["fresh post-close scan required", value => { value.inventoryVerification!.finalScan.closedAtStart = false; }],
    ["original total deadline", value => { value.inventoryVerification!.cleanupDeadlineElapsedMs = 131; }],
    ["all budgeting fields stripped with tags retained", value => {
      delete value.inventoryHelperTimeoutMs;
      for (const key of ["helperTimeoutMs", "cleanupDeadlineElapsedMs", "periodicMinimumRemainingMs", "latePeriodicSkips"] as const) delete value.inventoryVerification![key];
      for (const key of ["queryStartedElapsedMs", "queryBudgetMs", "queryDeadlineElapsedMs", "budgetDeadlineElapsedMs", "finishedMonotonicElapsedMs"] as const)
        delete value.inventoryVerification!.finalScan[key];
    }],
  ];
  for (const [name, mutate] of variants) await t.test(name, () => {
    const value = v2Receipt(); mutate(value);
    assert.ok(findings(value).length > 0, name);
  });
  for (const field of ["periodic", "recovery"] as const) await t.test(`short ${field} allocation cannot claim v2`, () => {
    const value = recoveryReceipt(), event = value.inventoryVerification!.events[0], query = field === "periodic" ? event : event.recoveredBy!;
    query.queryBudgetMs = 4999; query.queryDeadlineElapsedMs = query.queryStartedElapsedMs! + query.queryBudgetMs;
    assert.ok(findings(value).includes("completion_inventory_budget_invalid"));
    // The same supported old receipt has the old <=helper rule, not retroactive v2 semantics.
    delete value.inventoryPeriodicPolicy; delete value.inventoryVerification!.periodicPolicy;
    value.inventoryVerification!.schemaVersion = V1; value.inventoryVerification!.periodicMinimumRemainingMs = 1000;
    value.inventoryVerification!.latePeriodicSkips!.reason = LEGACY_REASON;
    assert.deepEqual(findings(value), []);
  });
});

test("M268 receipt DTO: total policy/inventory erasure is legacy indistinguishability, not v2 certification", () => {
  const value = v2Receipt(); delete value.inventoryPeriodicPolicy; delete value.inventoryVerification;
  assert.deepEqual(findings(value), [], "all discriminators erased is the existing old-process-v1 shape; external original-file pins remain necessary");
  assert.equal(value.inventoryPeriodicPolicy, undefined); assert.equal(value.inventoryVerification, undefined);
  const failed = legacyReceipt(); failed.passed = false; failed.cleanupConfirmed = false;
  failed.cleanupErrors = ["process_helper_close_unconfirmed", "owned_process_exit_unconfirmed"];
  assert.ok(findings(failed).length > 0, "existing failed completion facts are never promoted by legacy compatibility");
});

function dtoChild(pid: number) {
  const stream = () => Object.assign(new EventEmitter(), { destroy() {} });
  return Object.assign(new EventEmitter(), { pid, exitCode: null as number | null, signalCode: null,
    stdin: { end() {}, on() {}, destroy() {} }, stdout: stream(), stderr: stream(), unref() {} });
}

type Mode = "tail" | "ample" | "prior-failure" | "unclosed" | "missing-root" | "unknown-child" | "known-child";
async function defaultRouteDto(t: TestContext, mode: Mode) {
  // No injected snapshot/terminate/combinedScan. The REAL default Windows helper
  // routing runs, but every spawn is an explicit EventEmitter DTO, not OS proof.
  const child = dtoChild(900001), root = { pid: child.pid, parentPid: process.pid,
    creationTime: (BigInt(Date.now() + 11644473600000) * 10000n + 1000000000n).toString() };
  const descendant = { pid: 900002, parentPid: root.pid, creationTime: (BigInt(root.creationTime) + 1n).toString() };
  const timeoutMs = mode === "ample" ? 30_000 : mode === "prior-failure" ? 400 : 500;
  const helper = mode === "ample" ? 10_000 : mode === "prior-failure" ? 200 : 1000;
  const cleanupGraceMs = mode === "unclosed" ? 3000 : 1500;
  const trace: { kind: string; closedAtStart: boolean }[] = [], terminations: unknown[] = [];
  let ownSpawns = 0, startedAt = 0, closeTimer: ReturnType<typeof setTimeout> | undefined, childAlive = true, cleanupReads = 0;
  const closeOwn = (code = 0) => { if (child.exitCode !== null) return; child.exitCode = code; child.emit("exit", code, null); child.emit("close", code, null); };
  const mock = t.mock.method(childProcess, "spawn", ((executable: string, args: string[]) => {
    if (executable === `M268_SYNTHETIC_DEFAULT_ROUTE_${mode}`) { ownSpawns++; startedAt = performance.now(); return child; }
    assert.equal(executable, "powershell.exe", "no real process or unrelated executable is allowed in this DTO group");
    assert.deepEqual(args.slice(0, 4), ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"]);
    const script = args[4], kind = script.includes("$seeds =") ? "combined" : script.includes("$targets =") ? "terminate" : "snapshot";
    const number = trace.length + 1, closedAtStart = child.exitCode !== null;
    trace.push({ kind, closedAtStart });
    let helperClosed = false;
    const closeHelper = (code: number) => { if (!helperClosed) { helperClosed = true; ps.emit("close", code); } };
    const ps = Object.assign(new EventEmitter(), { stdout: Object.assign(new EventEmitter(), { destroy() {} }), unref() {},
      kill() { if (mode !== "unclosed") queueMicrotask(() => closeHelper(1)); return true; } });
    if (mode === "unclosed" && kind === "combined") return ps;
    queueMicrotask(() => {
      if (mode === "prior-failure" && number === 2) {
        closeHelper(1); // Actual DTO close precedes the controlled parent delay.
        const until = startedAt + timeoutMs - 100;
        while (performance.now() < until) { /* Test-owned delay, no clock/timer change. */ }
        return;
      }
      let payload: unknown;
      if (kind === "terminate") {
        const match = /\$targets = \[System.Text.Encoding\]::UTF8.GetString\(\[Convert\]::FromBase64String\('([^']+)'\)\)/.exec(script)!;
        assert.ok(match); const targets = JSON.parse(Buffer.from(match[1], "base64").toString("utf8"));
        assert.deepEqual(targets, [{ pid: descendant.pid, creationTime: descendant.creationTime }]);
        terminations.push(...targets); childAlive = false; payload = [{ pid: descendant.pid, status: "terminated" }];
      } else if (kind === "combined") {
        payload = { rows: [root], results: [{ pid: root.pid, status: "terminated" }] }; closeOwn(1);
      } else if (number === 1) payload = mode === "missing-root" ? [] : mode === "known-child" ? [root, descendant] : [root];
      else if (!closedAtStart) payload = [root];
      else {
        cleanupReads++;
        payload = mode === "unknown-child" && cleanupReads === 1 || mode === "known-child" && childAlive ? [descendant] : [];
      }
      ps.stdout.emit("data", Buffer.from(JSON.stringify(payload))); closeHelper(0);
      if (number === 1 && ["missing-root", "unknown-child", "known-child"].includes(mode)) closeTimer = setTimeout(() => closeOwn(), 100);
      if (mode === "ample" && number === 2) setImmediate(() => closeOwn());
    });
    return ps;
  }) as unknown as typeof childProcess.spawn);
  syncBuiltinESMExports();
  try {
    const result = await processes.runCodexProcess({ executable: `M268_SYNTHETIC_DEFAULT_ROUTE_${mode}`, args: [], cwd: process.cwd(),
      timeoutMs, cleanupGraceMs, inventoryHelperTimeoutMs: helper, pollMs: 10, signalTarget: new EventEmitter() });
    assert.equal(ownSpawns, 1); assert.equal(result.receipt.inventoryPeriodicPolicy, POLICY);
    assert.equal(result.receipt.inventoryVerification.schemaVersion, V2);
    assert.equal(result.receipt.inventoryVerification.periodicPolicy, POLICY);
    assert.equal(result.receipt.inventoryVerification.periodicMinimumRemainingMs, helper);
    assert.equal(result.receipt.inventoryVerification.latePeriodicSkips.reason, REASON);
    assert.equal(result.receipt.inventoryVerification.latePeriodicSkips.successfulInventoryOrRecovery, false);
    assert.equal(result.receipt.inventoryVerification.attempts, trace.filter(row => row.kind !== "terminate").length);
    assert.equal(result.receipt.timeoutMs, timeoutMs); assert.equal(result.receipt.cleanupGraceMs, cleanupGraceMs);
    assert.ok(result.receipt.elapsedMs <= timeoutMs + cleanupGraceMs);
    return { result, trace, terminations, helper, closeOwn };
  } finally { clearTimeout(closeTimer); mock.mock.restore(); syncBuiltinESMExports(); }
}

test("M268 default Windows route DTO: tail skips are no query, attempt or recovery; fresh final remains mandatory", async t => {
  if (process.platform !== "win32") { t.skip("Windows default-helper routing only"); return; }
  const { result, trace } = await defaultRouteDto(t, "tail"), r = result.receipt, v = r.inventoryVerification;
  assert.deepEqual(trace, [{ kind: "snapshot", closedAtStart: false }, { kind: "combined", closedAtStart: false }, { kind: "snapshot", closedAtStart: true }]);
  assert.equal(v.attempts, 3); assert.equal(v.failures, 0); assert.deepEqual(v.events, []); assert.ok(v.latePeriodicSkips.count > 0);
  assert.equal(r.timedOut, true); assert.equal(r.passed, false); assert.equal(r.cleanupConfirmed, true);
  assert.equal(v.finalScan.sequence, v.attempts); assert.equal(v.finalScan.closedAtStart, true);
  assert.ok(v.finalScan.startedElapsedMs >= v.closeElapsedMs); assert.ok(v.cleanupDeadlineElapsedMs <= r.timeoutMs + r.cleanupGraceMs);
  assert.deepEqual(processes.inventoryVerificationFindings(v, r), []);
});

test("M268 default Windows route DTO: an adequate full window still runs a periodic helper", async t => {
  if (process.platform !== "win32") { t.skip("Windows default-helper routing only"); return; }
  const { result, trace } = await defaultRouteDto(t, "ample"), r = result.receipt, v = r.inventoryVerification;
  assert.deepEqual(trace, [{ kind: "snapshot", closedAtStart: false }, { kind: "snapshot", closedAtStart: false }, { kind: "snapshot", closedAtStart: true }]);
  assert.equal(v.attempts, 3); assert.equal(v.latePeriodicSkips.count, 0); assert.equal(v.failures, 0);
  assert.equal(r.closeConfirmed, true); assert.equal(r.cleanupConfirmed, true); assert.equal(r.timedOut, false);
  assert.deepEqual(processes.inventoryVerificationFindings(v, r), []);
});

test("M268 default Windows route DTO: deferred recovery cannot erase a prior observed failure", async t => {
  if (process.platform !== "win32") { t.skip("Windows default-helper routing only"); return; }
  const { result, trace, helper } = await defaultRouteDto(t, "prior-failure"), r = result.receipt, v = r.inventoryVerification;
  assert.equal(trace.length, 4); assert.equal(v.attempts, 4); assert.equal(v.failures, 1); assert.ok(v.latePeriodicSkips.count > 0);
  assert.equal(v.events[0].phase, "periodic"); assert.equal(v.events[0].queryBudgetMs, helper);
  assert.equal(v.events[0].recoverable, true); assert.equal(v.events[0].recoveredBy, null);
  assert.ok(r.cleanupErrors.includes("process_inventory_failed")); assert.equal(r.cleanupConfirmed, true); assert.equal(r.passed, false);
  assert.equal(v.finalScan.closedAtStart, true);
});

test("M268 default Windows route DTO: an unclosed helper stays fatal after tail deferral", async t => {
  if (process.platform !== "win32") { t.skip("Windows default-helper routing only"); return; }
  const { result, trace, closeOwn } = await defaultRouteDto(t, "unclosed"), r = result.receipt, v = r.inventoryVerification;
  assert.equal(trace.length, 2); assert.ok(v.latePeriodicSkips.count > 0); assert.equal(r.passed, false); assert.equal(r.cleanupConfirmed, false);
  assert.ok(r.cleanupErrors.includes("process_helper_close_unconfirmed")); assert.equal(v.finalScan, null);
  const saved = JSON.stringify(r); closeOwn(); await new Promise<void>(resolve => setImmediate(resolve)); assert.equal(JSON.stringify(r), saved);
});

test("M268 default Windows route DTO: normal exit with no initial identity cannot become a pass", async t => {
  if (process.platform !== "win32") { t.skip("Windows default-helper routing only"); return; }
  const { result, terminations } = await defaultRouteDto(t, "missing-root"), r = result.receipt;
  assert.equal(r.exitCode, 0); assert.equal(r.timedOut, false); assert.equal(r.cleanupConfirmed, true); assert.equal(r.rootIdentity, null); assert.equal(r.passed, false);
  assert.deepEqual(terminations, []); assert.ok(r.inventoryVerification.latePeriodicSkips.count > 0);
  assert.ok(processes.codexCompletionFindings(r, { stdoutBytes: result.stdoutBytes, stderrBytes: result.stderrBytes }).includes("completion_identity_unwitnessed"));
});

test("M268 default Windows route DTO: observed unknown direct child is not guessed away by a later empty scan", async t => {
  if (process.platform !== "win32") { t.skip("Windows default-helper routing only"); return; }
  const { result, terminations } = await defaultRouteDto(t, "unknown-child"), r = result.receipt;
  assert.equal(r.exitCode, 0); assert.equal(r.timedOut, false); assert.equal(r.passed, false); assert.deepEqual(terminations, []);
  assert.ok(r.inventoryVerification.latePeriodicSkips.count > 0); assert.ok(r.cleanupErrors.includes("unverified_descendant_not_terminated"));
});

test("M268 default Windows route DTO: remembered exact child still requires termination and a fresh final scan", async t => {
  if (process.platform !== "win32") { t.skip("Windows default-helper routing only"); return; }
  const { result, trace, terminations } = await defaultRouteDto(t, "known-child"), r = result.receipt;
  assert.equal(terminations.length, 1); assert.ok(trace.some(row => row.kind === "terminate"));
  assert.equal(trace.at(-1)?.kind, "snapshot"); assert.equal(trace.at(-1)?.closedAtStart, true);
  assert.equal(r.cleanupConfirmed, true); assert.deepEqual(r.cleanupErrors, []); assert.deepEqual(r.remainingOwned, []);
  assert.ok(r.inventoryVerification.latePeriodicSkips.count > 0); assert.deepEqual(processes.inventoryVerificationFindings(r.inventoryVerification, r), []);
});

test("M268 supplied callbacks including a physical wrapper retain the exact legacy scheduling contract", async () => {
  for (const snapshot of [async () => [], (...args: [number?, Record<string, unknown>?]) => processes.processSnapshot(...args)]) {
    const controller = new AbortController(); controller.abort();
    const result = await processes.runCodexProcess({ executable: "M268_PREABORT_NO_PROCESS", args: [], cwd: process.cwd(),
      signal: controller.signal, snapshot, signalTarget: new EventEmitter() });
    assert.equal(result.receipt.pid, null); assert.equal(result.receipt.inventoryPeriodicPolicy, undefined);
    assert.equal(result.receipt.inventoryVerification.schemaVersion, V1); assert.equal(result.receipt.inventoryVerification.periodicPolicy, undefined);
    assert.equal(result.receipt.inventoryVerification.periodicMinimumRemainingMs, 1000);
    assert.equal(result.receipt.inventoryVerification.latePeriodicSkips.reason, LEGACY_REASON);
    assert.equal(result.receipt.passed, false);
  }
});

test("M268 default selection is platform-bound even before any process starts", async () => {
  const controller = new AbortController(); controller.abort();
  const result = await processes.runCodexProcess({ executable: "M268_PREABORT_NO_PROCESS", args: [], cwd: process.cwd(),
    signal: controller.signal, signalTarget: new EventEmitter() });
  assert.equal(result.receipt.pid, null); assert.equal(result.receipt.passed, false);
  assert.equal(result.receipt.inventoryVerification.schemaVersion, process.platform === "win32" ? V2 : V1);
  assert.equal(result.receipt.inventoryPeriodicPolicy, process.platform === "win32" ? POLICY : undefined);
});

test("M268 actual owned Node: default Windows inventory defers the tail and freshly confirms bounded timeout cleanup", async t => {
  if (process.platform !== "win32") { t.skip("Actual default Windows helper only"); return; }
  // This ONE physical fixture runs amid the ordinary blind collection. Its15s
  // execution window avoids adding an early cold-start3.5s fixture; the unchanged
  // original3.5s regression remains mandatory. A40s self-exit cannot prove30s cleanup.
  const script = 'process.stdout.write("M268 OWNED NODE ONLY\\n");setTimeout(()=>process.exit(91),40000);setInterval(()=>{},1000);';
  const result = await processes.runCodexProcess({ executable: process.execPath, args: ["--input-type=module", "-e", script],
    cwd: process.cwd(), timeoutMs: 15_000, cleanupGraceMs: 15_000, signalTarget: new EventEmitter() });
  const r = result.receipt, v = r.inventoryVerification;
  assert.equal(r.inventoryPeriodicPolicy, POLICY); assert.equal(v.schemaVersion, V2); assert.equal(v.periodicPolicy, POLICY);
  assert.equal(r.inventoryHelperTimeoutMs, 10_000); assert.equal(v.periodicMinimumRemainingMs, 10_000);
  assert.equal(v.latePeriodicSkips.reason, REASON); assert.equal(v.latePeriodicSkips.successfulInventoryOrRecovery, false);
  assert.ok(v.latePeriodicSkips.count > 0); assert.equal(v.failures, 0); assert.deepEqual(v.events, []);
  assert.ok(r.rootIdentity && r.rootIdentity.pid === r.pid); assert.equal(r.timedOut, true); assert.equal(r.passed, false);
  assert.equal(r.closeConfirmed, true); assert.equal(r.cleanupConfirmed, true, JSON.stringify(r)); assert.equal(r.logsComplete, true);
  assert.deepEqual(r.cleanupErrors, []); assert.deepEqual(r.remainingOwned, []); assert.deepEqual(r.unverifiedDescendantPids, []);
  assert.equal(v.finalScan.closedAtStart, true); assert.equal(v.finalScan.sequence, v.attempts); assert.ok(v.finalScan.startedElapsedMs >= v.closeElapsedMs);
  assert.ok(v.finalScan.queryDeadlineElapsedMs <= v.cleanupDeadlineElapsedMs); assert.ok(v.cleanupDeadlineElapsedMs <= 30_000); assert.ok(r.elapsedMs <= 30_000);
  assert.deepEqual(processes.inventoryVerificationFindings(v, r), []);
  t.diagnostic(JSON.stringify({ actualOwnedNodeOnly: true, nativeOrProvider: false, policy: r.inventoryPeriodicPolicy,
    timeoutMs: r.timeoutMs, cleanupGraceMs: r.cleanupGraceMs, helperTimeoutMs: r.inventoryHelperTimeoutMs,
    attempts: v.attempts, failures: v.failures, deferred: v.latePeriodicSkips.count, finalScan: v.finalScan,
    rootIdentity: r.rootIdentity, cleanupConfirmed: r.cleanupConfirmed, passed: r.passed }));
});
