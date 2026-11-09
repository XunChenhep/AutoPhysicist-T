/** Development-only test runner. Not a provider caller, research quota, or security sandbox. */
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = fileURLToPath(new URL("../../..", import.meta.url));
const loader = pathToFileURL(path.join(projectRoot, "server/node_modules/tsx/dist/loader.mjs")).href;
const describe = error => error instanceof Error ? error.message : String(error);
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`);
};

export function parseTapTotals(text) {
  const names = ["tests", "pass", "fail", "cancelled", "skipped", "todo"];
  const values = Object.fromEntries(names.map(name => {
    const matches = [...text.matchAll(new RegExp(`^# ${name} (\\d+)\\r?$`, "gm"))];
    return [name, matches.length === 1 ? Number(matches[0][1]) : null];
  }));
  return names.every(name => values[name] !== null) ? values : null;
}

async function hashFile(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/** Only terminates the still-running process tree created by this call. */
function stopOwnedTree(child) {
  if (!Number.isSafeInteger(child.pid) || child.pid <= 0 || child.exitCode !== null || child.signalCode !== null)
    return Promise.resolve(null);
  if (process.platform !== "win32") {
    try { process.kill(-child.pid, "SIGKILL"); return Promise.resolve(null); }
    catch (error) { return Promise.resolve(error.code === "ESRCH" ? null : describe(error)); }
  }
  return new Promise(resolve => {
    const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"],
      { windowsHide: true, shell: false, stdio: "ignore", timeout: 2000, killSignal: "SIGKILL" });
    killer.once("error", error => resolve(describe(error)));
    killer.once("close", code => resolve(code === 0 || child.exitCode !== null || child.signalCode !== null
      ? null : `Owned test-tree termination returned ${code}.`));
  });
}

export async function runBoundedTests({ testFiles, outputDir, timeoutMs = 120_000,
  testNamePattern, testRoot = path.join(projectRoot, "server/tests"),
  cleanupGraceMs = 5000, stopTree = stopOwnedTree }) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 1_800_000)
    throw new TypeError("An explicit test deadline between 100 and 1800000 milliseconds is required.");
  if (!Array.isArray(testFiles) || !testFiles.length) throw new TypeError("At least one explicit test file is required.");
  if (!Number.isSafeInteger(cleanupGraceMs) || cleanupGraceMs < 50 || cleanupGraceMs > 10_000 || typeof stopTree !== "function")
    throw new TypeError("A bounded cleanup grace and trusted process-stopper are required.");
  if (testNamePattern !== undefined && (typeof testNamePattern !== "string" || !testNamePattern.length))
    throw new TypeError("A nonempty test-name pattern is required when specified.");
  const root = await fs.realpath(testRoot);
  const files = [];
  for (const name of testFiles) {
    const absolute = path.resolve(projectRoot, name);
    const actual = await fs.realpath(absolute);
    if (!inside(root, actual) || !/\.test\.(?:ts|mts|mjs)$/.test(actual) || !(await fs.stat(actual)).isFile())
      throw new TypeError("Test selection must name regular .test.ts/.test.mts/.test.mjs files inside the explicit test root.");
    files.push(actual);
  }
  if (new Set(files).size !== files.length) throw new TypeError("Duplicate test file selection.");
  const destination = path.resolve(outputDir);
  await fs.mkdir(destination); // Exclusive: no recursive creation, reuse, cleanup, or overwrites.
  const logFile = path.join(destination, "tests.tap");
  const log = await fs.open(logFile, "wx");
  const args = ["--import", loader, "--test", "--test-concurrency=1", "--test-reporter=tap",
    ...(testNamePattern ? [`--test-name-pattern=${testNamePattern}`] : []), ...files];
  const startedAt = new Date().toISOString();
  const start = performance.now();
  let timedOut = false, interrupted = null, terminationError = null, launchError = null;
  let child;
  // An explicitly launched runner is not a worker in its caller's node:test run.
  // Inheriting this marker can suppress discovery and produce a zero-test exit 0.
  const childEnvironment = { ...process.env };
  delete childEnvironment.NODE_TEST_CONTEXT;
  const result = await new Promise(resolve => {
    let settled = false, stopping = false, timer, cleanupTimer;
    const finish = (code, signal, exitConfirmed) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer); clearTimeout(cleanupTimer);
      process.removeListener("SIGINT", onInterrupt); process.removeListener("SIGTERM", onTerminate);
      if (!exitConfirmed) child?.unref();
      resolve({ code, signal, exitConfirmed });
    };
    const requestStop = signal => {
      if (settled || stopping) return;
      stopping = true;
      if (signal) interrupted = signal; else timedOut = true;
      cleanupTimer = setTimeout(() => {
        terminationError ??= "Owned test-process exit could not be confirmed within cleanup grace; inspect remainingOwnedPid.";
        finish(null, null, false);
      }, cleanupGraceMs);
      // A failed or hung termination operation must not turn the deadline into
      // an unlimited wait for child.close. Do not claim cleanup if it failed.
      Promise.resolve().then(() => stopTree(child)).then(error => { terminationError = error; }, error => { terminationError = describe(error); });
    };
    const onInterrupt = () => requestStop("SIGINT");
    const onTerminate = () => requestStop("SIGTERM");
    try { child = spawn(process.execPath, args, { cwd: projectRoot, windowsHide: true, shell: false,
      detached: process.platform !== "win32", env: childEnvironment, stdio: ["ignore", log.fd, log.fd] }); }
    catch (error) { launchError = describe(error); finish(null, null, true); return; }
    process.once("SIGINT", onInterrupt); process.once("SIGTERM", onTerminate);
    timer = setTimeout(() => requestStop(null), timeoutMs);
    child.once("error", error => { launchError = describe(error); });
    child.once("close", (code, signal) => finish(code, signal, true));
  });
  await log.close();
  const tap = await fs.readFile(logFile, "utf8");
  const summary = parseTapTotals(tap);
  // Node may report a file itself as a passed test after its name filter matched
  // no cases. Preserve the zero-case plan instead of calling that validation.
  const emptyTestPlan = /^1\.\.0(?:\s+#.*)?\r?$/m.test(tap);
  const normalizeName = name => {
    const normalized = name.trim().replaceAll("\\\\", "\\").replaceAll("\\", "/");
    return process.platform === "win32" ? normalized.toLowerCase() : normalized;
  };
  const fileLabels = new Set(files.map(normalizeName));
  const registeredCaseCount = [...tap.matchAll(/^\s*# Subtest: (.+)\r?$/gm)]
    .filter(match => !fileLabels.has(normalizeName(match[1]))).length;
  const outcome = launchError ? "launch_failed" : interrupted ? "interrupted" : timedOut ? "timed_out"
    : result.code !== 0 ? "test_failed" : emptyTestPlan || !registeredCaseCount || !summary || summary.tests === 0 || summary.pass === 0 ? "incomplete_results"
      : summary.fail || summary.cancelled || summary.todo ? "test_failed" : "passed";
  const report = { schemaVersion: "autophysicist-bounded-test-run-v1", outcome, passed: outcome === "passed",
    startedAt, completedAt: new Date().toISOString(), elapsedMs: Math.round(performance.now() - start), timeoutMs,
    processId: child?.pid ?? null, exitCode: result.code, signal: result.signal, timedOut, interrupted, launchError, terminationError,
    cleanupGraceMs, childExitConfirmed: result.exitConfirmed, remainingOwnedPid: result.exitConfirmed ? null : child?.pid ?? null,
    testFiles: files, testNamePattern: testNamePattern ?? null, concurrency: 1, totals: summary, emptyTestPlan, registeredCaseCount,
    logFile, logComplete: result.exitConfirmed, logSha256: result.exitConfirmed ? await hashFile(logFile) : null,
    scope: "Selected registered node:test cases only; empty/assertion-only files are not accepted. Not a full-suite, provider, research, or scientific acceptance claim. Test code must supply its own network/provider mocks; this runner is not a sandbox. If process termination is refused, remainingOwnedPid and incomplete logs require operator attention." };
  await fs.writeFile(path.join(destination, "result.json"), JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  return report;
}

async function main() {
  const args = process.argv.slice(2), options = { testFiles: [] };
  const used = new Set();
  while (args.length && args[0] !== "--") {
    const key = args.shift(), value = args.shift();
    if (!["--output-dir", "--timeout-ms", "--test-name-pattern"].includes(key) || !value || used.has(key))
      throw new Error("Usage: bounded-test-runner.mjs --output-dir NEW-directory [--timeout-ms N] [--test-name-pattern pattern] -- server/tests/name.test.ts ...");
    used.add(key);
    if (key === "--output-dir") options.outputDir = value;
    else if (key === "--timeout-ms") options.timeoutMs = Number(value);
    else options.testNamePattern = value;
  }
  if (!options.outputDir || args.shift() !== "--") throw new Error("Explicit new output directory and -- test file list are required.");
  options.testFiles = args;
  const report = await runBoundedTests(options);
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  process.exitCode = report.passed ? 0 : 1;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => { process.stderr.write(`${describe(error)}\n`); process.exitCode = 1; });
}
