import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { executionPaths, programReproductionLines, withoutAbsoluteArgumentPaths, withoutAbsolutePaths, type ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import { generateRecordsSummary, REPRODUCTION_SUMMARY_RUNS } from "../../src/lightweight/recordsSummary.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { executionReceipt, type ExecutionRecord } from "../../src/lightweight/tools/python.js";
import { newTask } from "./helpers/taskFixture.js";

function record(index = 1): ExecutionRecord {
  const execId = `synthetic-run-${String(index).padStart(3, "0")}`, paths = executionPaths(execId);
  return {
    schemaVersion: 1, execId, tool: "python", requestedBy: "model", operation: { opId: execId, stageId: "program_execution" },
    entrypoint: "working/check.py", args: ["--synthetic", "retained argument"], interpreter: { path: "C:/fixture/python.exe", source: "configured" },
    workingDirectory: "working", command: { flags: ["-I", "-B", "-X", "utf8"], wrapper: "runpy", wrapperSha256: "a".repeat(64), shell: false },
    environment: { inherited: ["SYSTEMROOT", "WINDIR"], set: ["PYTHONIOENCODING"], blanked: ["APPDATA"], localDirectories: paths.env },
    limits: { timeoutMs: 1800000, requestedTimeoutMs: null, configuredTimeoutMs: 1800000, outputBytes: 1048576 },
    status: "completed", registeredAt: `2026-10-11T10:00:${String(index).padStart(2, "0")}.000Z`,
    launchedAt: "2026-10-11T10:01:00.000Z", endedAt: "2026-10-11T10:01:01.000Z", deadlineAt: null,
    extensions: [{ at: "2026-10-11T10:00:00.000Z", additionalSeconds: 30 }], pid: null, exitCode: 0, exitSignal: null, exitMarker: null,
    stdout: { path: paths.stdout, bytes: 0 }, stderr: { path: paths.stderr, bytes: 0 }, inventoryPath: paths.inventory, produced: [],
    summary: "Synthetic completed process; correctness is not assessed.", notes: [], receipt: paths.receipt,
  };
}

test("M85 launch facts preserve the complete argument order, flags and extensions without claiming literal argv", () => {
  const run = record(), before = JSON.stringify(run), args = ["--one", "value with spaces", "--one", "µ"];
  run.args = args;
  const text = programReproductionLines(run, value => value).join("\n");
  assert.ok(text.includes(JSON.stringify(args)) && text.includes(JSON.stringify(run.command.flags)));
  assert.ok(text.includes(run.command.wrapperSha256) && text.includes(JSON.stringify(run.extensions)));
  assert.match(text, /not literal spawn argv/);
  assert.match(text, /environment variable names only/);
  assert.match(text, /not a scientific validation or a complete environment lockfile/);
  assert.equal(JSON.stringify(run), JSON.stringify({ ...JSON.parse(before), args }));
});

test("M85 old execution records explicitly leave missing settings unknown instead of importing live configuration", () => {
  const old: ProgramRunRecord = record();
  delete old.command; delete old.environment; delete old.limits; delete old.extensions; delete old.workingDirectory;
  const text = programReproductionLines(old, value => value).join("\n");
  assert.match(text, /working directory: not recorded/);
  assert.match(text, /launch components: not recorded/);
  assert.match(text, /environment variable names: not recorded/);
  assert.match(text, /execution time settings: not recorded/);
  assert.ok(!text.includes(process.version) && !text.includes("-I"));
});

test("M85 saved metadata cannot leak arbitrary environment values or reconstruct package versions", () => {
  const run = { ...record(), environment: { ...record().environment, values: { API_KEY: "do-not-display" } }, packageVersion: "invented-current-package" };
  const text = programReproductionLines(run, value => value).join("\n");
  assert.ok(!text.includes("do-not-display") && !text.includes("invented-current-package"));
  assert.match(text, /interpreter version and package versions are not recorded here/);
});

test("M85 host paths are masked while task-relative recorded paths remain discoverable", () => {
  const run = record();
  run.args = ["C:/fixture/task/working/input.json", "C:/private/other.json"];
  const text = programReproductionLines(run, value => withoutAbsolutePaths(value, ["C:/fixture/task"], run.interpreter!.path)).join("\n");
  assert.ok(text.includes("working/input.json") && text.includes("<a path outside the task>"));
  assert.ok(!text.includes("C:/private") && !text.includes(run.interpreter!.path));
  assert.ok(text.includes(executionPaths(run.execId).env));
});

test("M85 Windows argument paths are masked before JSON escaping, preserving their task-relative pointer", () => {
  const run = record();
  run.args = ["C:\\fixture\\task\\working\\input.json", "C:\\private\\other.json"];
  const mask = (value: string) => withoutAbsolutePaths(value, ["C:\\fixture\\task"], "C:\\fixture\\python.exe");
  const maskArgument = (value: string) => withoutAbsoluteArgumentPaths(value, ["C:\\fixture\\task"], "C:\\fixture\\python.exe");
  const text = programReproductionLines(run, mask, maskArgument).join("\n"), receipt = executionReceipt(run, mask, maskArgument);
  assert.ok(text.includes('["working/input.json","<a path outside the task>"]'));
  assert.ok(receipt.includes('with the arguments ["working/input.json","<a path outside the task>"]'));
  assert.ok(receipt.includes('Recorded entrypoint and argument list: working/check.py; ["working/input.json","<a path outside the task>"]'));
  assert.ok(!text.includes("private") && !receipt.includes("private"));
});

test("M85 a whole argv path keeps its spaces and literal quotes inside the task, and masks every outside-path character", () => {
  const windowsRoot = "C:\\fixture\\task", posixRoot = "/fixture/task", interpreter = "C:\\Program Files\\Python312\\python.exe";
  const cases: [string, string][] = [
    ["C:\\private folder\\input.json", "<a path outside the task>"],
    ['C:\\private folder\\say "hello"\\input.json', "<a path outside the task>"],
    ['C:\\fixture\\task\\working\\data set\\say "hello".json', 'working/data set/say "hello".json'],
    ["C:/fixture/task/working/data set/input.json", "working/data set/input.json"],
    ["\\\\private server\\share folder\\input.json", "<a path outside the task>"],
    [interpreter, "<the interpreter>"],
    [windowsRoot, "<the task directory>"],
    ["C:\\fixture\\task-old\\input.json", "<a path outside the task>"],
    ['/srv/private dir/a"b.json', "<a path outside the task>"],
    ['/fixture/task/working/a"b.json', 'working/a"b.json'],
    ["/fixture/task/working/a\\b\\c.json", "working/a\\b\\c.json"],
    ['"C:\\private folder\\input.json"', '"<a path outside the task>"'],
    ["'/fixture/task/working/data set/input.json'", "'working/data set/input.json'"],
    ["--input=C:\\private folder\\input.json", "--input=<a path outside the task>"],
    ["--input=/fixture/task/working/data set/input.json", "--input=working/data set/input.json"],
  ];
  for (const [argument, expected] of cases)
    assert.equal(withoutAbsoluteArgumentPaths(argument, [windowsRoot, posixRoot], interpreter), expected, argument);
  for (const argument of ["--one", "--x=1", "value with spaces", 'literal "quotes"', "µ", "1 / 2", "https://example.org/a", "C:input.json", "working/input.json", "working\\data\\input.json"])
    assert.equal(withoutAbsoluteArgumentPaths(argument, [windowsRoot, posixRoot], interpreter), argument, argument);
});

test("M85 argument masking is applied once before JSON on both receipt lines and never edits the saved record", () => {
  const roots = ["C:\\fixture\\task", "/fixture/task"], run = record();
  run.args = ['C:\\fixture\\task\\working\\data set\\a"b.json', "C:\\private folder\\tail.json", "/srv/private dir/tail.json",
    "/fixture/task/working/a\\b\\c.json", "working\\data\\input.json", 'plain "quotes"', "--one", "--one"];
  const before = JSON.stringify(run), expected = JSON.stringify(['working/data set/a"b.json', "<a path outside the task>", "<a path outside the task>",
    "working/a\\b\\c.json", "working\\data\\input.json", 'plain "quotes"', "--one", "--one"]);
  const mask = (value: string) => withoutAbsolutePaths(value, roots, run.interpreter!.path);
  const maskArgument = (value: string) => withoutAbsoluteArgumentPaths(value, roots, run.interpreter!.path);
  for (let repeat = 0; repeat < 2; repeat++) {
    const lines = programReproductionLines(run, mask, maskArgument), receipt = executionReceipt(run, mask, maskArgument);
    assert.equal(lines[0], `- Recorded entrypoint and argument list: working/check.py; ${expected}`);
    assert.ok(receipt.includes(`- Program: working/check.py with the arguments ${expected}`));
    assert.ok(receipt.includes(lines[0]));
    assert.ok(!receipt.includes("private folder") && !receipt.includes("tail.json"));
    assert.equal(JSON.stringify(run), before);
  }
});

test("M85 whole argv paths that lexically escape a task root are outside, while internal parent components stay verbatim", () => {
  const roots = ["C:\\fixture\\task", "/fixture/task"];
  const cases: [string, string][] = [
    ["C:\\fixture\\task\\..\\private\\input.json", "<a path outside the task>"],
    ["C:/fixture/task/working/../../private/input.json", "<a path outside the task>"],
    ["/fixture/task/../private/input.json", "<a path outside the task>"],
    ['"/fixture/task/working/../../private dir/input.json"', '"<a path outside the task>"'],
    ["--input=C:\\fixture\\task\\..\\private dir\\input.json", "--input=<a path outside the task>"],
    ["C:\\fixture\\task\\working\\..\\input.json", "working/../input.json"],
    ["/fixture/task/working/../input.json", "working/../input.json"],
    ["/fixture/task/./working//nested/../../input.json", "./working//nested/../../input.json"],
  ];
  for (const [argument, expected] of cases)
    assert.equal(withoutAbsoluteArgumentPaths(argument, roots, null), expected, argument);
  const run = record();
  run.args = cases.map(([argument]) => argument);
  const before = JSON.stringify(run), expected = JSON.stringify(cases.map(([, result]) => result));
  const mask = (value: string) => withoutAbsolutePaths(value, roots, null);
  const maskArgument = (value: string) => withoutAbsoluteArgumentPaths(value, roots, null);
  assert.ok(programReproductionLines(run, mask, maskArgument)[0].endsWith(expected));
  assert.ok(executionReceipt(run, mask, maskArgument).includes(`with the arguments ${expected}`));
  assert.equal(JSON.stringify(run), before);
});

test("M85 new receipts include saved launch components; successful exit never becomes scientific validation", () => {
  const run = record(), receipt = executionReceipt(run, value => value);
  assert.ok(receipt.includes("- Status: completed, exit code 0;") && receipt.includes("Recorded launch components"));
  assert.ok(receipt.includes("does not say that a result is correct") && !receipt.includes("scientifically passed"));
  assert.match(receipt, /Arbitrary environment values, interpreter version and package versions are not recorded here/);
});

test("M85 a request's accounted records summary expands recent complete settings and names earlier omissions", async t => {
  const { root } = await newTask(t), store = new FileRunStore(root);
  for (let index = 1; index <= REPRODUCTION_SUMMARY_RUNS + 1; index++) {
    const run = record(index);
    run.args = [`synthetic-argument-${index}`, "x".repeat(350)];
    await store.writeJson(executionPaths(run.execId).record, run);
  }
  const text = await generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcd", stageId: "final_report", now: "2026-10-11T12:00:00.000Z" });
  assert.match(text, /### Recorded launch settings/);
  assert.match(text, /1 earlier launched runs are not expanded here/);
  assert.ok(!text.includes("#### synthetic-run-001") && text.includes("#### synthetic-run-013"));
  assert.ok(text.includes('"synthetic-argument-13","' + "x".repeat(350) + '"'));
  assert.match(text, /cut here; the full text is in run\/executions\/synthetic-run-013\/record.json/);
  assert.ok(!text.includes("C:/fixture/python.exe"));
  assert.match(text, /An exit code of 0 does not show that a result is correct/);
});

test("M85 the program table masks host paths as well as the expanded settings, with raw record pointers retained", async t => {
  const { root } = await newTask(t), store = new FileRunStore(root), run = record();
  run.args = [`${root.replaceAll("/", "\\")}\\working\\input.json`, "C:\\private\\outside.json"];
  await store.writeJson(executionPaths(run.execId).record, run);
  const text = await generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcd", stageId: "final_report", now: "2026-10-11T12:00:00.000Z" });
  assert.ok(text.includes('["working/input.json","<a path outside the task>"]'));
  assert.ok(!text.includes("C:\\\\private") && !text.includes("outside.json") && !text.includes(root));
  assert.ok(text.includes(executionPaths(run.execId).record));
});

test("M85 both summary surfaces use whole argv boundaries for space and quote paths without rewriting the record", async t => {
  const { root } = await newTask(t), store = new FileRunStore(root), run = record();
  run.args = [path.join(root, "working", "data set", 'a"b.json'), "C:\\private folder\\tail.json", "/srv/private dir/tail.json", 'plain "quotes"'];
  const recordPath = executionPaths(run.execId).record;
  await store.writeJson(recordPath, run);
  const before = await store.readText(recordPath);
  const text = await generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcd", stageId: "final_report", now: "2026-10-11T12:00:00.000Z" });
  const expected = JSON.stringify(['working/data set/a"b.json', "<a path outside the task>", "<a path outside the task>", 'plain "quotes"']);
  assert.ok(text.split("\n").find(line => line.startsWith("| ") && line.includes(run.execId))?.includes(expected), "Program table has the complete masked arguments");
  assert.ok(text.includes(`- Recorded entrypoint and argument list: working/check.py; ${expected}`));
  assert.ok(!text.includes("private folder") && !text.includes("private dir") && !text.includes("tail.json"));
  assert.equal(await store.readText(recordPath), before);
});
