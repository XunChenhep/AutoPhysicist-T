import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
// @ts-expect-error The standalone development runner is plain JavaScript with runtime validation.
import { parseTapTotals, runBoundedTests } from "./offline-audit/bounded-test-runner.mjs";

async function fixture(t: TestContext, source: string) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-bounded-test-"));
  const file = path.join(root, "fixture.test.mjs");
  await fs.writeFile(file, source);
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^ap-bounded-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return { root, file, options: { testFiles: [file], testRoot: root, outputDir: path.join(root, "result"), timeoutMs: 10_000 } };
}

test("bounded test runner requires one unambiguous complete TAP summary", () => {
  const summary = "# tests 1\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n";
  assert.equal(parseTapTotals("1..0\n"), null);
  assert.equal(parseTapTotals(summary + summary), null);
  assert.deepEqual(parseTapTotals(summary), { tests: 1, pass: 1, fail: 0, cancelled: 0, skipped: 0, todo: 0 });
});

test("bounded test runner preserves actual passing and failing exit outcomes", async t => {
  for (const succeeds of [true, false]) {
    const f = await fixture(t, `import test from 'node:test'; import assert from 'node:assert/strict'; test('selected',()=>assert.equal(1,${succeeds ? 1 : 2}));`);
    const report = await runBoundedTests(f.options);
    assert.equal(report.outcome, succeeds ? "passed" : "test_failed");
    assert.equal(report.passed, succeeds);
    assert.equal(report.exitCode, succeeds ? 0 : 1);
    assert.equal(report.totals.tests, 1);
    assert.equal(report.timedOut, false);
    assert.match(report.logSha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.options.outputDir, "result.json"), "utf8")), report);
  }
});

test("a zero-exit test process with no selected assertions is not accepted", async t => {
  const f = await fixture(t, "import test from 'node:test'; test('present',()=>{});");
  const report = await runBoundedTests({ ...f.options, testNamePattern: "absent-name" });
  assert.equal(report.exitCode, 0);
  assert.equal(report.outcome, "incomplete_results", await fs.readFile(report.logFile, "utf8"));
  assert.equal(report.passed, false);
});

test("empty or assertion-only file fallback does not impersonate a registered test case", async t => {
  for (const source of ["", "import assert from 'node:assert/strict'; assert.equal(1,1);"]) {
    const f = await fixture(t, source);
    const report = await runBoundedTests(f.options);
    assert.equal(report.exitCode, 0);
    assert.equal(report.outcome, "incomplete_results");
    assert.equal(report.registeredCaseCount, 0);
  }
});

test("external deadline terminates its own CPU-bound test tree and records incomplete work", async t => {
  const f = await fixture(t, "import test from 'node:test'; test('cpu loop',()=>{ for (;;) {} });");
  const report = await runBoundedTests({ ...f.options, timeoutMs: 800 });
  assert.equal(report.outcome, "timed_out");
  assert.equal(report.passed, false);
  assert.equal(report.timedOut, true);
  assert.equal(report.terminationError, null);
  assert.equal(report.childExitConfirmed, true);
  assert.equal(report.remainingOwnedPid, null);
  assert(report.elapsedMs < 15_000);
});

test("failed termination has a second deadline and never falsely reports stable logs or cleanup", async t => {
  const f = await fixture(t, "import test from 'node:test'; test('finite wait', async()=>{ await new Promise(r=>setTimeout(r,1000)); });");
  let owned: import("node:child_process").ChildProcess | undefined;
  const report = await runBoundedTests({ ...f.options, timeoutMs: 150, cleanupGraceMs: 100,
    stopTree: (child: import("node:child_process").ChildProcess) => { owned = child; return Promise.resolve("Synthetic termination refusal"); } });
  assert.equal(report.outcome, "timed_out");
  assert.equal(report.childExitConfirmed, false);
  assert.equal(report.remainingOwnedPid, owned?.pid);
  assert.equal(report.terminationError, "Synthetic termination refusal");
  assert.equal(report.logComplete, false); assert.equal(report.logSha256, null);
  assert(report.elapsedMs < 950);
  // This controlled child is finite: let it exit before its temporary fixture is
  // removed. No unrelated process is touched and no worker is left behind.
  assert(owned);
  if (owned.exitCode === null && owned.signalCode === null) await new Promise<void>(resolve => owned!.once("close", () => resolve()));
});

test("explicit selection and new output directory prevent accidental overwrite or out-of-root execution", async t => {
  const f = await fixture(t, "import test from 'node:test'; test('ok',()=>{});");
  await fs.mkdir(f.options.outputDir);
  await fs.writeFile(path.join(f.options.outputDir, "original.txt"), "retained");
  await assert.rejects(runBoundedTests(f.options), /EEXIST/);
  assert.equal(await fs.readFile(path.join(f.options.outputDir, "original.txt"), "utf8"), "retained");
  await assert.rejects(runBoundedTests({ ...f.options, testFiles: [] }), /explicit test file/);
  await assert.rejects(runBoundedTests({ ...f.options, timeoutMs: 0 }), /deadline/);
  await assert.rejects(runBoundedTests({ ...f.options, testRoot: f.options.outputDir }), /inside the explicit test root/);
});
