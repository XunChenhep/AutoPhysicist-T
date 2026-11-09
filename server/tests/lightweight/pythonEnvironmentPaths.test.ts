// Synthetic fake processes only: production records, output and path checks are real;
// the interpreter and process termination use FakePrograms. No Python, Native, HTTP or service.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { compactExecutionEnvironmentPath, recordedExecutionEnvironmentPath, executionEnvironmentPathTooLong,
  PythonTools, executionPaths, forgetProgramRuntime, PYTHON_FLAGS, RUNPY_WRAPPER, LOCAL_DIRECTORY_VARIABLES,
  BLANKED_ON_WINDOWS, type ExecutionRecord, type PythonToolsOptions } from "../../src/lightweight/tools/python.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { tempDirectory } from "./helpers/taskFixture.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { type ToolOperation } from "../../src/lightweight/toolRounds.js";

const CALL = 'call-11111111-1111-4111-8111-111111111111';
const op = (root: string, id = CALL + '-op-01', params: Record<string, unknown> = {}): ToolOperation => ({
  opId: id, callId: CALL, stageId: 'program_data_preparation', position: 1, tool: 'python',
  params: { entrypoint: 'working/main.py', ...params }, taskRoot: root, signal: new AbortController().signal, requestedBy: 'model',
});
async function fixture(t: TestContext, options: PythonToolsOptions = {}) {
  const root = await tempDirectory(t), store = new FileRunStore(root), programs = new FakePrograms();
  await store.writeText('working/main.py', "print('SYNTHETIC ONLY')\n");
  const tools = new PythonTools(programs.tools(options).internals.options);
  return { root, store, programs, tools };
}
const saved = (f: { store: FileRunStore }, id: string) => f.store.readJson<ExecutionRecord>(executionPaths(id).record);

test('new start: compact LOCAL variables remain isolated while flags, wrapper, stdio and blanking stay unchanged', async t => {
  const f = await fixture(t), request = op(f.root), beforeScript = await f.store.readBytes('working/main.py');
  const result = await f.tools.execute(request); assert.equal(result.outcome, 'completed', result.summary);
  const record = await saved(f, request.opId), relative = compactExecutionEnvironmentPath(request.opId), absolute = path.join(f.root, ...relative.split('/'));
  assert.equal(record.environment.localDirectories, relative); assert.match(relative, /^run\/env\/[a-f0-9]{16}$/);
  assert.notEqual(relative, executionPaths(request.opId).env);
  assert.deepEqual(f.programs.runs[0].args.slice(0, PYTHON_FLAGS.length), PYTHON_FLAGS);
  assert.equal(f.programs.runs[0].args[PYTHON_FLAGS.length + 1], RUNPY_WRAPPER);
  assert.deepEqual(f.programs.runs[0].stdio, ['ignore', 'pipe', 'pipe']);
  for (const key of LOCAL_DIRECTORY_VARIABLES) assert.equal(f.programs.runs[0].env[key], absolute);
  if (process.platform === 'win32') for (const key of BLANKED_ON_WINDOWS) assert.equal(f.programs.runs[0].env[key], '');
  assert.deepEqual(await f.store.readBytes('working/main.py'), beforeScript);
  assert.equal(await fs.realpath(absolute), absolute); assert.equal(f.programs.spawnCount, 1);
  const second = op(f.root, CALL + '-op-02'); await f.tools.execute(second);
  assert.notEqual((await saved(f, second.opId)).environment.localDirectories, relative);
});

test('pure mappings preserve legacy paths and reject invalid execution ids or arbitrary stored paths', () => {
  const id = CALL + '-op-01', legacy = executionPaths(id).env, compact = compactExecutionEnvironmentPath(id);
  assert.equal(recordedExecutionEnvironmentPath(id, undefined), legacy);
  assert.equal(recordedExecutionEnvironmentPath(id, legacy), legacy); assert.equal(recordedExecutionEnvironmentPath(id, compact), compact);
  for (const invalid of ['../escape', '', 'a/b', 'a\\b', 'a:b', 'x'.repeat(162)]) {
    assert.throws(() => compactExecutionEnvironmentPath(invalid)); assert.equal(recordedExecutionEnvironmentPath(invalid, legacy), null);
  }
  for (const invalid of ['/outside', '../outside', 'run/env/../escape', executionPaths(CALL + '-op-99').env,
    compactExecutionEnvironmentPath(CALL + '-op-99'), null, 1, compact + '/child']) assert.equal(recordedExecutionEnvironmentPath(id, invalid), null);
  assert.equal(compact, 'run/env/' + createHash('sha256').update(id).digest('hex').slice(0, 16));
});

test('exclusive environment collision keeps prior directory contents and refuses without any spawn', async t => {
  const f = await fixture(t), request = op(f.root), relative = compactExecutionEnvironmentPath(request.opId);
  await f.store.writeText(relative + '/sentinel', 'prior owner');
  const result = await f.tools.execute(request); assert.equal(result.outcome, 'failed'); assert.match(result.summary, /^Not started:/);
  assert.equal((await saved(f, request.opId)).status, 'not_started');
  assert.equal(await f.store.readText(relative + '/sentinel'), 'prior owner'); assert.equal(f.programs.spawnCount, 0);
});

test('redirected shared parent and occupied non-directory leaves refuse without following or overwriting', async t => {
  const f = await fixture(t), outside = await tempDirectory(t); await fs.mkdir(path.join(f.root, 'run'));
  await fs.symlink(outside, path.join(f.root, 'run/env'), process.platform === 'win32' ? 'junction' : 'dir');
  const result = await f.tools.execute(op(f.root)); assert.match(result.summary, /^Not started:/); assert.equal(f.programs.spawnCount, 0);
  assert.deepEqual(await fs.readdir(outside), []);
  const g = await fixture(t), request = op(g.root), relative = compactExecutionEnvironmentPath(request.opId);
  await g.store.writeText('sentinel', 'keep'); await fs.mkdir(path.join(g.root, 'run/env'), { recursive: true });
  await fs.link(path.join(g.root, 'sentinel'), path.join(g.root, ...relative.split('/')));
  assert.match((await g.tools.execute(request)).summary, /^Not started:/); assert.equal(g.programs.spawnCount, 0);
  assert.equal(await g.store.readText('sentinel'), 'keep');
});

test('disk accounting counts compact LOCAL files rather than only working files', async t => {
  const f = await fixture(t, { workingLimits: { bytes: 1024, files: 20 } });
  f.programs.script = () => ({ stdout: 'writing local cache\n', exit: 0, act: async (_cwd, env) => {
    await fs.writeFile(path.join(env.TEMP!, 'cache'), 'x'.repeat(2048));
  } });
  const request = op(f.root); await f.tools.execute(request); const record = await saved(f, request.opId);
  assert.equal(record.workingArea?.bytesAdded, 2048); assert.equal(record.workingArea?.filesCreated, 1);
  assert.ok(record.notes.some(note => note.includes('run/env/') && note.includes('1,024 bytes')));
  assert.equal(record.produced.length, 0, 'LOCAL cache is accounted, not scientific working output');
});

test('reconcile legacy and compact records counts their exact saved local directory, never relocates or restarts', async t => {
  for (const legacy of [true, false]) {
    forgetProgramRuntime(); const f = await fixture(t), request = op(f.root), result = await f.tools.execute(request);
    assert.equal(result.outcome, 'completed'); const current = await saved(f, request.opId), compact = current.environment.localDirectories;
    const relative = legacy ? executionPaths(request.opId).env : compact;
    await f.store.writeText(relative + '/cache', legacy ? 'legacy' : 'compact');
    const pending = { ...current, environment: { ...current.environment, localDirectories: relative }, status: 'running' as const,
      endedAt: null, exitCode: null, exitMarker: null, receipt: undefined, workingArea: undefined, notes: [], summary: '' };
    await f.store.writeJson(executionPaths(request.opId).record, pending);
    const before = await f.store.readBytes(relative + '/cache'); forgetProgramRuntime();
    const again = new PythonTools(f.programs.tools().internals.options); const reconciled = await again.reconcile(request);
    assert.equal(reconciled?.outcome, 'completed', reconciled?.summary);
    const after = await saved(f, request.opId); assert.equal(after.environment.localDirectories, relative);
    assert.equal(after.workingArea?.bytesAdded, before.length); assert.equal(after.workingArea?.filesCreated, 1);
    assert.deepEqual(await f.store.readBytes(relative + '/cache'), before); assert.equal(f.programs.spawnCount, 1);
  }
});

test('reconcile arbitrary saved path refuses without mutating the record or outside sentinel', async t => {
  const f = await fixture(t), request = op(f.root); await f.tools.execute(request); const record = await saved(f, request.opId);
  const outside = await tempDirectory(t); await fs.writeFile(path.join(outside, 'sentinel'), 'keep');
  const invalid = { ...record, status: 'running', environment: { ...record.environment, localDirectories: outside } };
  await f.store.writeJson(executionPaths(request.opId).record, invalid); const bytes = await f.store.readBytes(executionPaths(request.opId).record);
  forgetProgramRuntime(); assert.equal((await new PythonTools(f.programs.tools().internals.options).reconcile(request))?.outcome, 'interrupted');
  assert.deepEqual(await f.store.readBytes(executionPaths(request.opId).record), bytes);
  assert.equal(await fs.readFile(path.join(outside, 'sentinel'), 'utf8'), 'keep'); assert.equal(f.programs.spawnCount, 1);
  assert.deepEqual(f.programs.terminatedPids, [], 'unowned saved metadata grants no process cleanup authority');
});

test('Windows length guard is conservative, is not a measured exact threshold, and has no shared-directory fallback', async t => {
  assert.equal(executionEnvironmentPathTooLong('x'.repeat(259), 'win32'), false);
  assert.equal(executionEnvironmentPathTooLong('x'.repeat(260), 'win32'), true);
  assert.equal(executionEnvironmentPathTooLong('x'.repeat(1000), 'linux'), false);
  if (process.platform !== 'win32') return;
  const f = await fixture(t), longRoot = path.join(f.root, 'n'.repeat(220));
  await fs.mkdir(longRoot); const store = new FileRunStore(longRoot); await store.writeText('working/main.py', 'SYNTHETIC');
  const request = op(longRoot); assert.equal(executionEnvironmentPathTooLong(path.join(longRoot, ...compactExecutionEnvironmentPath(request.opId).split('/'))), true);
  const result = await f.tools.execute(request); assert.match(result.summary, /Not started: .*shorter deployment\/task directory/);
  assert.equal(f.programs.spawnCount, 0); assert.equal((await store.readJson<ExecutionRecord>(executionPaths(request.opId).record)).status, 'not_started');
});

test('timeout/output caps and invalid operation ids still fail once without retry or allowance changes', async t => {
  const f = await fixture(t); const invalid = op(f.root, '../escape'); assert.match((await f.tools.execute(invalid)).summary, /^Not started:/);
  assert.equal(f.programs.spawnCount, 0); f.programs.script = () => ({ stdout: 'start\n', exit: 'hang' });
  const request = op(f.root, CALL + '-op-02', { timeoutMs: 40 }); const result = await f.tools.execute(request);
  assert.equal(result.outcome, 'failed'); assert.equal((await saved(f, request.opId)).limits.timeoutMs, 40);
  assert.equal((await saved(f, request.opId)).status, 'timed_out'); assert.equal(f.programs.spawnCount, 1);
  assert.equal(f.programs.terminatedPids.length, 1); assert.deepEqual(f.programs.running, []);
});

test('invalid saved environment cancels a known owned live fake but never touches a foreign saved PID', async t => {
  const f = await fixture(t); f.programs.script = () => ({ stdout: 'owned live\n', exit: 'hang' });
  const request = op(f.root), recordPath = executionPaths(request.opId).record;
  let resolveRecorded!: (record: ExecutionRecord) => void;
  let readinessTimer: ReturnType<typeof setTimeout> | undefined;
  const recorded = new Promise<ExecutionRecord>((resolve, reject) => {
    resolveRecorded = resolve;
    readinessTimer = setTimeout(() => reject(new Error('the fake running record was not published within 15 seconds')), 15_000);
  });
  const writeJson = FileRunStore.prototype.writeJson;
  const publication = t.mock.method(FileRunStore.prototype, 'writeJson', async function(this: FileRunStore, relative: string, value: unknown) {
    await writeJson.call(this, relative, value);
    const record = value as ExecutionRecord;
    if (this.root === f.root && relative === recordPath && record.status === 'running' && record.pid !== null)
      resolveRecorded(structuredClone(record));
  });
  const running = f.tools.execute(request);
  try {
    // A live process entry precedes publication of its running record. Inject only
    // after that real write resolves, so the fixture never races its own producer.
    const record = await Promise.race([recorded, running.then(() => assert.fail('the fake run ended before its running record was published'))]);
    publication.mock.restore();
    const ownPid = f.programs.runs[0].pid, foreignPid = 4999999;
    assert.equal(record.pid, ownPid);
    await f.store.writeJson(recordPath, { ...record, pid: foreignPid,
      environment: { ...record.environment, localDirectories: '/foreign/not-owned' } });
    const recovered = await new PythonTools(f.programs.tools().internals.options).reconcile(request);
    assert.equal(recovered?.outcome, 'interrupted'); assert.deepEqual(f.programs.terminatedPids, [ownPid]);
    await running; assert.deepEqual(f.programs.running, []); assert.equal(f.programs.spawnCount, 1);
  } finally {
    clearTimeout(readinessTimer);
    publication.mock.restore();
    const ownPid = f.programs.runs[0]?.pid;
    if (ownPid !== undefined) await f.programs.terminate(ownPid);
    await running;
  }
});

test('historical record missing environment metadata retains legacy accounting and does not create compact files', async t => {
  const f = await fixture(t), request = op(f.root); await f.tools.execute(request); const current = await saved(f, request.opId);
  const legacy = executionPaths(request.opId).env; await f.store.writeText(legacy + '/legacy.cache', 'legacy-missing-field');
  const historical: Partial<ExecutionRecord> = { ...current, status: 'running', endedAt: null, exitCode: null,
    receipt: undefined, workingArea: undefined, notes: [], summary: '' }; delete historical.environment;
  await f.store.writeJson(executionPaths(request.opId).record, historical); forgetProgramRuntime();
  assert.equal((await new PythonTools(f.programs.tools().internals.options).reconcile(request))?.outcome, 'completed');
  const recovered = await saved(f, request.opId); assert.equal(recovered.environment, undefined);
  assert.equal(recovered.workingArea?.bytesAdded, 'legacy-missing-field'.length);
  assert.equal(await f.store.readText(legacy + '/legacy.cache'), 'legacy-missing-field'); assert.equal(f.programs.spawnCount, 1);
});

test('reconcile does not follow a redirected deterministic local leaf into external cache files', async t => {
  const f = await fixture(t), request = op(f.root); await f.tools.execute(request); const current = await saved(f, request.opId);
  const relative = current.environment.localDirectories, directory = path.join(f.root, ...relative.split('/'));
  assert.deepEqual(await fs.readdir(directory), []); await fs.rmdir(directory); // exact empty owned fixture leaf
  const outside = await tempDirectory(t); await fs.writeFile(path.join(outside, 'sentinel'), 'keep');
  await fs.symlink(outside, directory, process.platform === 'win32' ? 'junction' : 'dir');
  await f.store.writeJson(executionPaths(request.opId).record, { ...current, status: 'running' });
  const before = await f.store.readBytes(executionPaths(request.opId).record); forgetProgramRuntime();
  assert.equal((await new PythonTools(f.programs.tools().internals.options).reconcile(request))?.outcome, 'interrupted');
  assert.deepEqual(await f.store.readBytes(executionPaths(request.opId).record), before);
  assert.equal(await fs.readFile(path.join(outside, 'sentinel'), 'utf8'), 'keep'); assert.equal(f.programs.spawnCount, 1);
});

test('output cap remains one bounded-prefix run with no extra spawn or automatic retry', async t => {
  const f = await fixture(t); await f.store.writeJson('service/execution-config.json', { schemaVersion: 1,
    pythonExecutable: null, workingDirectory: 'working', timeoutMs: 1000, outputBytes: 1024, savedAt: null });
  f.programs.script = () => ({ burstBytes: 8192, exit: 'hang' });
  const request = op(f.root), result = await f.tools.execute(request), record = await saved(f, request.opId);
  assert.equal(result.outcome, 'failed'); assert.equal(record.status, 'output_limit'); assert.equal(record.limits.outputBytes, 1024);
  assert.equal(record.stdout.bytes, 1024); assert.equal(record.stdout.receivedBytes, 8192);
  assert.equal((await f.store.readBytes(record.stdout.path)).length, 1024);
  assert.equal(f.programs.spawnCount, 1); assert.deepEqual(f.programs.running, []);
});


