// Runner infrastructure only: pure receipts and small owned Node fixtures, no engine/model/service.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../../", import.meta.url));
const runtime = await import(new URL("../../../tools/lightweight/quick-layer-runtime.mjs", import.meta.url).href);
const preload = new URL("../../../tools/lightweight/quick-layer-file-timing.mjs", import.meta.url).href;
const runner = path.join(repository, "tools/lightweight/run-quick-layer.mjs");
const execute = promisify(execFile);

async function scratch(t: TestContext) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ap-lightweight-performance-unit-"));
  t.after(async () => {
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith("ap-lightweight-performance-unit-"));
    await fs.rm(directory, { recursive: true, force: true });
  });
  return directory;
}

test("quick layer TEMP is opt-in, explicit absolute CLI overrides the environment, and malformed options are refused", () => {
  assert.equal(runtime.temporaryParentOption([], {}), null);
  const parent = path.resolve(os.tmpdir());
  assert.equal(runtime.temporaryParentOption([], { AP_LW_TEST_TEMP_PARENT: parent }), parent);
  assert.equal(runtime.temporaryParentOption(["--temp-parent", parent], { AP_LW_TEST_TEMP_PARENT: "relative" }), parent);
  assert.equal(runtime.temporaryParentOption([`--temp-parent=${parent}`], {}), parent);
  for (const args of [["--temp-parent"], ["--temp-parent="], ["--temp-parent", "relative"], ["--temp-parent", parent, `--temp-parent=${parent}`]])
    assert.throws(() => runtime.temporaryParentOption(args, {}));
});

test("owned shallow TEMP changes only the copied child environment and cleanup removes only its empty directory", async t => {
  const parent = await scratch(t);
  const environment = { TEMP: "old-temp", TMP: "old-tmp", TMPDIR: "old-tmpdir", KEEP: "kept" };
  assert.deepEqual(runtime.childTemporaryEnvironment(null, environment), environment);
  const owned = await runtime.createLayerTemporaryDirectory(parent);
  const child = runtime.childTemporaryEnvironment(owned, environment);
  assert.deepEqual([child.TEMP, child.TMP, child.TMPDIR, child.KEEP], [owned.directory, owned.directory, owned.directory, "kept"]);
  assert.deepEqual(environment, { TEMP: "old-temp", TMP: "old-tmp", TMPDIR: "old-tmpdir", KEEP: "kept" });
  assert.equal(path.dirname(owned.directory), parent);
  assert.equal((await runtime.cleanupLayerTemporaryDirectory(owned)).confirmed, true);
  await assert.rejects(fs.lstat(owned.directory), { code: "ENOENT" });
  assert.equal((await runtime.cleanupLayerTemporaryDirectory(owned)).reason, "already_absent");
});

test("nonempty owned TEMP is preserved, including its unknown contents, rather than recursively deleted", async t => {
  const owned = await runtime.createLayerTemporaryDirectory(await scratch(t));
  const sentinel = path.join(owned.directory, "unconfirmed-descendant.txt");
  await fs.writeFile(sentinel, "preserve these bytes\n");
  const result = await runtime.cleanupLayerTemporaryDirectory(owned);
  assert.equal(result.confirmed, false);
  assert.equal(result.removed, false);
  assert.equal(await fs.readFile(sentinel, "utf8"), "preserve these bytes\n");
});

test("cleanup removes only a recognized flat compiler cache in this run's owned TEMP and preserves sibling old caches", async t => {
  const parent = await scratch(t);
  const owned = await runtime.createLayerTemporaryDirectory(parent);
  const cache = path.join(owned.directory, owned.compilerCacheName);
  const siblingOldCache = path.join(parent, owned.compilerCacheName);
  await fs.mkdir(cache);
  await fs.mkdir(siblingOldCache);
  const name = `123-${"a".repeat(40)}`;
  await fs.writeFile(path.join(cache, name), "synthetic owned compiler cache\n");
  await fs.writeFile(path.join(siblingOldCache, name), "old cache is not ours\n");
  const receipt = await runtime.cleanupLayerTemporaryDirectory(owned);
  assert.equal(receipt.confirmed, true);
  assert.equal(receipt.compilerCacheFilesRemoved, 1);
  await assert.rejects(fs.lstat(owned.directory), { code: "ENOENT" });
  assert.equal(await fs.readFile(path.join(siblingOldCache, name), "utf8"), "old cache is not ours\n");
});

test("unrecognized compiler cache contents are preflighted and preserved without deleting even recognized siblings", async t => {
  const owned = await runtime.createLayerTemporaryDirectory(await scratch(t));
  const cache = path.join(owned.directory, owned.compilerCacheName);
  await fs.mkdir(cache);
  const known = path.join(cache, `123-${"b".repeat(40)}`);
  await fs.writeFile(known, "still preserved\n");
  await fs.mkdir(path.join(cache, "unrecognized-directory"));
  assert.equal((await runtime.cleanupLayerTemporaryDirectory(owned)).reason, "compiler_cache_unrecognized");
  assert.equal(await fs.readFile(known, "utf8"), "still preserved\n");
});

test("a compiler cache junction is never followed or cleaned", async t => {
  const parent = await scratch(t);
  const owned = await runtime.createLayerTemporaryDirectory(parent);
  const target = path.join(parent, "outside-cache-target");
  await fs.mkdir(target);
  const sentinel = path.join(target, `123-${"c".repeat(40)}`);
  await fs.writeFile(sentinel, "not in the owned directory\n");
  const link = path.join(owned.directory, owned.compilerCacheName);
  await fs.symlink(target, link, process.platform === "win32" ? "junction" : "dir");
  try {
    assert.equal((await runtime.cleanupLayerTemporaryDirectory(owned)).confirmed, false);
    assert.equal(await fs.readFile(sentinel, "utf8"), "not in the owned directory\n");
  } finally { await fs.unlink(link); }
});

test("a junction or symlink temporary parent or ancestor is refused without creating an owned directory through it", async t => {
  const base = await scratch(t);
  const target = path.join(base, "target");
  const redirected = path.join(base, "redirected");
  await fs.mkdir(target);
  await fs.mkdir(path.join(target, "inner"));
  await fs.symlink(target, redirected, process.platform === "win32" ? "junction" : "dir");
  try {
    await assert.rejects(runtime.createLayerTemporaryDirectory(redirected), /plain directory/);
    await assert.rejects(runtime.createLayerTemporaryDirectory(path.join(redirected, "inner")), /plain directory/);
    assert.deepEqual(await fs.readdir(target), ["inner"]);
  } finally { await fs.unlink(redirected); }
});

test("a replaced owned-directory identity is preserved and cleanup never targets its parent", async t => {
  const parent = await scratch(t);
  const owned = await runtime.createLayerTemporaryDirectory(parent);
  const original = `${owned.directory}-original`;
  await fs.rename(owned.directory, original);
  await fs.mkdir(owned.directory);
  await fs.writeFile(path.join(owned.directory, "new-owner.txt"), "not ours\n");
  assert.equal((await runtime.cleanupLayerTemporaryDirectory(owned)).reason, "identity_changed");
  assert.equal(await fs.readFile(path.join(owned.directory, "new-owner.txt"), "utf8"), "not ours\n");
  assert.equal((await runtime.cleanupLayerTemporaryDirectory({ ...owned, directory: parent })).reason, "ownership_invalid");
  assert.equal((await fs.lstat(original)).isDirectory(), true);
});

test("temporary cleanup has a bounded wait and never reports confirmation when the ownership inspection hangs", async t => {
  const owned = await runtime.createLayerTemporaryDirectory(await scratch(t));
  let removed = false;
  const start = performance.now();
  const receipt = await runtime.cleanupLayerTemporaryDirectory(owned, { timeoutMs: 25, inspect: () => new Promise(() => undefined), removeEmpty: () => { removed = true; } });
  assert.equal(receipt.reason, "cleanup_deadline");
  assert.equal(receipt.confirmed, false);
  assert.equal(removed, false);
  assert.ok(performance.now() - start < 2_000);
});

test("file timing records are complete only with exactly one matching start and end per selected file", () => {
  const collector = runtime.fileTimingCollector(["tests/a.test.ts", "tests/b.test.ts"], "token", 100);
  const line = (record: object) => `${runtime.FILE_TIMING_PREFIX}${JSON.stringify(record)}\n`;
  assert.equal(collector.accept("ordinary test stdout\n"), false);
  assert.equal(collector.accept(line({ token: "other", file: "tests/a.test.ts", event: "start", at: 101 })), false);
  assert.equal(collector.accept(line({ token: "token", file: "unselected.test.ts", event: "start", at: 101 })), false);
  collector.accept(line({ token: "token", file: "tests/a.test.ts", event: "start", at: 101 }));
  collector.accept(line({ token: "token", file: "tests/a.test.ts", event: "end", at: 121, exitCode: 0 }));
  assert.equal(collector.summary().complete, false);
  collector.accept(line({ token: "token", file: "tests/b.test.ts", event: "start", at: 111 }));
  collector.accept(line({ token: "token", file: "tests/b.test.ts", event: "end", at: 125, exitCode: 1 }));
  assert.equal(collector.summary().complete, true);
  assert.deepEqual(collector.summary().files.map((row: { durationMs: number }) => row.durationMs), [20, 14]);
  assert.deepEqual(collector.summary().files.map((row: { selfCpuMicroseconds: unknown }) => row.selfCpuMicroseconds), [null, null], "implicit-v1 events retain unknown CPU, not a zero measurement");
  assert.ok(collector.summary().files.every((row: { eventSchema: string }) => row.eventSchema === "lightweight-test-file-timing-event-v1"));
  collector.accept(line({ token: "token", file: "tests/a.test.ts", event: "end", at: 125, exitCode: 0 }));
  assert.equal(collector.summary().complete, false);
  assert.deepEqual(collector.summary().invalidFiles, ["tests/a.test.ts"]);
  const malformed = runtime.fileTimingCollector(["tests/a.test.ts"], "token", 100);
  malformed.accept(line({ token: "token", file: "tests/a.test.ts", event: "start", at: 101, unexpected: true }));
  assert.equal(malformed.summary().complete, false);
});

test("v2 timing events strictly retain process-self CPU microseconds separately from wall time and legacy unknown CPU", () => {
  const collector = runtime.fileTimingCollector(["tests/current.test.ts", "tests/old.test.ts"], "token", 100);
  const line = (record: object) => `${runtime.FILE_TIMING_PREFIX}${JSON.stringify(record)}\n`;
  const schema = runtime.FILE_TIMING_EVENT_SCHEMA;
  collector.accept(line({ schema, token: "token", file: "tests/current.test.ts", event: "start", at: 105 }));
  collector.accept(line({ schema, token: "token", file: "tests/current.test.ts", event: "end", at: 125, exitCode: 0, selfCpuMicroseconds: { user: 31_000, system: 7_000 } }));
  collector.accept(line({ token: "token", file: "tests/old.test.ts", event: "start", at: 110 }));
  collector.accept(line({ token: "token", file: "tests/old.test.ts", event: "end", at: 140, exitCode: 1 }));
  const result = collector.summary();
  assert.equal(result.schema, "lightweight-test-file-timings-v2");
  assert.equal(result.complete, true);
  assert.deepEqual(result.cpuAccounting, { unit: "microseconds", scope: "selected-test-file-process-self", includesChildStartup: true, includesDescendants: false });
  assert.deepEqual(result.files.map((row: { durationMs: number; exitCode: number; selfCpuMicroseconds: unknown }) => [row.durationMs, row.exitCode, row.selfCpuMicroseconds]),
    [[20, 0, { user: 31_000, system: 7_000 }], [30, 1, null]], "CPU is not fabricated from wall time or overwritten by another file's record");
  const foreign = { schema: "unknown", token: "foreign", file: "tests/current.test.ts", event: "end", at: 150, exitCode: 0 };
  assert.equal(collector.accept(line(foreign)), false);
  assert.equal(collector.summary().complete, true, "ordinary/foreign stdout cannot invalidate a bound pair");
});

test("v2 timing rejects unknown versions, missing/negative/noninteger CPU, extra fields and mixed-version pairs", () => {
  const schema = runtime.FILE_TIMING_EVENT_SCHEMA, file = "tests/a.test.ts";
  const start = { schema, token: "token", file, event: "start", at: 101 };
  const end = { schema, token: "token", file, event: "end", at: 121, exitCode: 0, selfCpuMicroseconds: { user: 100, system: 20 } };
  const line = (record: object) => `${runtime.FILE_TIMING_PREFIX}${JSON.stringify(record)}\n`;
  for (const [name, invalid] of [
    ["unknown schema", { ...end, schema: "lightweight-test-file-timing-event-v3" }],
    ["missing CPU", { schema, token: "token", file, event: "end", at: 121, exitCode: 0 }],
    ["negative user", { ...end, selfCpuMicroseconds: { user: -1, system: 20 } }],
    ["negative system", { ...end, selfCpuMicroseconds: { user: 100, system: -1 } }],
    ["fraction", { ...end, selfCpuMicroseconds: { user: 0.5, system: 20 } }],
    ["unsafe integer", { ...end, selfCpuMicroseconds: { user: Number.MAX_SAFE_INTEGER + 1, system: 20 } }],
    ["nonfinite", { ...end, selfCpuMicroseconds: { user: Infinity, system: 20 } }],
    ["string CPU", { ...end, selfCpuMicroseconds: { user: "100", system: 20 } }],
    ["null CPU", { ...end, selfCpuMicroseconds: null }],
    ["array CPU", { ...end, selfCpuMicroseconds: [100, 20] }],
    ["missing system", { ...end, selfCpuMicroseconds: { user: 100 } }],
    ["CPU extra field", { ...end, selfCpuMicroseconds: { user: 100, system: 20, descendants: 900 } }],
    ["top-level extra field", { ...end, unexpected: true }],
    ["CPU on start", { ...start, selfCpuMicroseconds: { user: 100, system: 20 } }],
    ["v2 start, v1 end", { token: "token", file, event: "end", at: 121, exitCode: 0 }],
  ] as const) {
    const collector = runtime.fileTimingCollector([file], "token", 100);
    collector.accept(line(start));
    assert.equal(collector.accept(line(invalid)), true, name);
    assert.equal(collector.summary().complete, false, name);
    assert.deepEqual(collector.summary().invalidFiles, [file], name);
  }
  for (const invalid of [end, { token: "token", file, event: "end", at: 121, exitCode: 0, selfCpuMicroseconds: { user: 100, system: 20 } }]) {
    const collector = runtime.fileTimingCollector([file], "token", 100);
    collector.accept(line({ token: "token", file, event: "start", at: 101 }));
    collector.accept(line(invalid));
    assert.equal(collector.summary().complete, false, "v1 start cannot claim v2 or undeclared CPU");
    assert.deepEqual(collector.summary().invalidFiles, [file]);
  }
});

test("the preload captures a small actual Node child's startup/end and copied TEMP without a model or service", async t => {
  const base = await scratch(t);
  const owned = await runtime.createLayerTemporaryDirectory(base);
  const fixture = path.join(base, "tiny.test.mjs");
  await fs.writeFile(fixture, 'import os from "node:os"; console.log("child_temp=" + os.tmpdir()); setTimeout(() => {}, 25);\n');
  const started = Date.now();
  const env = { ...runtime.childTemporaryEnvironment(owned), AP_LW_TEST_FILE_TIMING_TOKEN: "fixture-token", AP_LW_TEST_FILE_TIMING_ROOT: base };
  delete env.NODE_TEST_CONTEXT;
  const result = await execute(process.execPath, ["--import", preload, fixture], { env, windowsHide: true, timeout: 5_000 });
  assert.match(result.stdout, new RegExp(`child_temp=${owned.directory.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  const collector = runtime.fileTimingCollector(["tiny.test.mjs"], "fixture-token", started);
  for (const line of result.stdout.split(/(?<=\n)/)) collector.accept(line);
  const report = collector.summary();
  assert.equal(report.complete, true, result.stdout);
  assert.equal(report.files[0].exitCode, 0);
  assert.ok(report.files[0].durationMs >= 25);
  assert.equal(report.files[0].eventSchema, runtime.FILE_TIMING_EVENT_SCHEMA);
  const cpu = report.files[0].selfCpuMicroseconds;
  assert.ok(Number.isSafeInteger(cpu.user) && cpu.user >= 0);
  assert.ok(Number.isSafeInteger(cpu.system) && cpu.system >= 0);
  assert.ok(cpu.user + cpu.system > 0, "actual Node startup produces a measured self-CPU sample");
  assert.equal((await runtime.cleanupLayerTemporaryDirectory(owned)).confirmed, true);
});

test("the preload samples process.cpuUsage on exit, preserves its exact values and emits no fixture-descendant timing", async t => {
  const base = await scratch(t), fixture = path.join(base, "self-cpu.test.mjs"), descendant = path.join(base, "owned-descendant.mjs");
  await fs.writeFile(descendant, 'console.log("ordinary descendant stdout");\n');
  await fs.writeFile(fixture, `import { execFileSync } from "node:child_process";
const output = execFileSync(process.execPath, ["--import", ${JSON.stringify(preload)}, ${JSON.stringify(descendant)}], { env: process.env, windowsHide: true });
process.stdout.write(output);
process.cpuUsage = () => ({ user: 12345, system: 6789 });
process.exitCode = 3;
`);
  const env: NodeJS.ProcessEnv = { ...process.env, AP_LW_TEST_FILE_TIMING_TOKEN: "self-token", AP_LW_TEST_FILE_TIMING_ROOT: base };
  delete env.NODE_TEST_CONTEXT;
  let stdout = "";
  await assert.rejects(execute(process.execPath, ["--import", preload, fixture], { env, windowsHide: true, timeout: 5_000 }), error => {
    const failure = error as Error & { code: number; stdout: string };
    assert.equal(failure.code, 3); stdout = failure.stdout; return true;
  });
  assert.match(stdout, /ordinary descendant stdout/);
  assert.equal(stdout.split(/\r?\n/).filter(line => line.startsWith(runtime.FILE_TIMING_PREFIX)).length, 2, "only the selected test-file process emits a pair");
  const collector = runtime.fileTimingCollector(["self-cpu.test.mjs"], "self-token", 0);
  for (const line of stdout.split(/(?<=\n)/)) collector.accept(line);
  const result = collector.summary();
  assert.equal(result.complete, true);
  assert.equal(result.files[0].exitCode, 3);
  assert.deepEqual(result.files[0].selfCpuMicroseconds, { user: 12345, system: 6789 }, "the controlled self sample is forwarded, not wall time or a descendant sum");
});

test("--list stays pure read-only even with an explicit temporary parent: file sets and parent bytes are unchanged", async t => {
  const parent = await scratch(t);
  await fs.writeFile(path.join(parent, "sentinel.txt"), "not changed\n");
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const before = await fs.readdir(parent);
  const result = await execute(process.execPath, [runner, "--list", "--temp-parent", parent], { env, windowsHide: true, timeout: 5_000 });
  assert.ok(result.stdout.includes("tests/lightweight/quickLayerPerformance.test.ts\n"));
  const files = result.stdout.split(/\r?\n/).filter(Boolean);
  assert.ok(files.indexOf("tests/lightweight/quickLayerRealTemplates.test.ts") > files.indexOf("tests/lightweight/render.pdfQueue.test.ts"));
  assert.ok(files.indexOf("tests/lightweight/quickLayerRealTemplates.test.ts") < files.indexOf("tests/lightweight/frontend/currentManuscript.test.ts"), "the measured template regression is not left in the alphabetic tail");
  assert.ok(!result.stdout.includes("file timings:"));
  assert.deepEqual(await fs.readdir(parent), before);
  assert.equal(await fs.readFile(path.join(parent, "sentinel.txt"), "utf8"), "not changed\n");
});

test("actual node:test file isolation forwards both complete child timing pairs without hiding a failed test or ordinary stdout", async t => {
  const base = await scratch(t);
  const passing = path.join(base, "passing.test.mjs");
  const failing = path.join(base, "failing.test.mjs");
  await fs.writeFile(passing, 'import test from "node:test"; test("small passing fixture", () => { console.log("ordinary stdout kept"); });\n');
  await fs.writeFile(failing, 'import test from "node:test"; test("small intentional failing fixture", () => { throw new Error("intentional fixture failure"); });\n');
  const entry = path.join(base, "run-files.mjs");
  await fs.writeFile(entry, `import { run } from "node:test";
import { fileTimingCollector } from ${JSON.stringify(new URL("../../../tools/lightweight/quick-layer-runtime.mjs", import.meta.url).href)};
const started = Date.now();
const collector = fileTimingCollector(["passing.test.mjs", "failing.test.mjs"], "integration-token", started);
const env = { ...process.env, AP_LW_TEST_FILE_TIMING_TOKEN: "integration-token", AP_LW_TEST_FILE_TIMING_ROOT: ${JSON.stringify(base)} };
delete env.NODE_TEST_CONTEXT;
let passes = 0, failures = 0, kept = "";
for await (const event of run({ files: ${JSON.stringify([passing, failing])}, concurrency: 2, execArgv: ["--import", ${JSON.stringify(preload)}], env })) {
  if (event.type === "test:stdout") kept += event.data.message.split(/(?<=\\n)/).filter(line => !collector.accept(line)).join("");
  if (event.type === "test:pass") passes++;
  if (event.type === "test:fail") failures++;
}
console.log(JSON.stringify({ passes, failures, kept, timing: collector.summary() }));
`);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = await execute(process.execPath, [entry], { env, windowsHide: true, timeout: 5_000 });
  const receipt = JSON.parse(result.stdout.trim());
  assert.deepEqual([receipt.passes, receipt.failures], [1, 1]);
  assert.match(receipt.kept, /ordinary stdout kept/);
  assert.ok(!receipt.kept.includes(runtime.FILE_TIMING_PREFIX));
  assert.equal(receipt.timing.complete, true, result.stdout);
  assert.deepEqual(receipt.timing.files.map((row: { exitCode: number }) => row.exitCode), [0, 1]);
  assert.equal(receipt.timing.cpuAccounting.includesDescendants, false);
  for (const row of receipt.timing.files) {
    assert.equal(row.eventSchema, runtime.FILE_TIMING_EVENT_SCHEMA);
    assert.ok(Number.isSafeInteger(row.selfCpuMicroseconds.user) && row.selfCpuMicroseconds.user >= 0);
    assert.ok(Number.isSafeInteger(row.selfCpuMicroseconds.system) && row.selfCpuMicroseconds.system >= 0);
  }
});
