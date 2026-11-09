import assert from "node:assert/strict";
import { execFileSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4ExecutionService, V4ExecutionConflictError, V4ExecutionInputError, type V4ExecutionSource, type V4ExecutionLimits } from "../src/v4/execution.js";
import { V4ExecutionStore, type V4ExecutionJournal, type V4ExecutionScope } from "../src/v4/executionStore.js";
import { executionCanonical, executionHash, executionRelativePath, validateExecutionSource, V4_EXECUTION_DEFAULT_LIMITS } from "../src/v4/programPackage.js";
import { DEFAULT_OPERATION_TIMEOUT_MS } from "../../shared/workflow-timeouts.mjs";

// Only fixed trusted fixtures below are executed. No API code, installation, network or project workspace is used.
const python = process.env.AP_V4_TEST_PYTHON ?? execFileSync(process.platform === "win32" ? "python" : "python3",
  ["-I", "-c", "import os, sys; print(os.path.realpath(sys.executable))"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim();
const id = "v4-execution-fixture";
const hash = (value: string) => executionHash(value);
const baseSource = (code = "print('trusted fixture')\n"): V4ExecutionSource => ({
  sessionId: id, stageId: "program_execution", inputFingerprint: hash("accepted-inputs"), packageArtifactId: "pdp-accepted",
  packageArtifactSha256: hash("accepted-pdp"), inputs: [], programPackage: {
    files: [{ path: "main.py", content: code }], entryPoint: "main.py", arguments: [], requirements: [], inputBindings: [], outputContracts: [], smokeChecks: [],
  },
});
const approval = (scopeSha256: string, requestId = "execute-once") => ({ requestId, approved: true as const, scopeSha256, riskAcknowledgement: "host_execution_not_sandboxed" as const });
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 10));
async function until(condition: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 8000;
  while (!await condition()) { if (Date.now() >= deadline) throw new Error("Fixture condition timed out."); await tick(); }
}
function latch() { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; }

async function fixture(t: TestContext, source = baseSource(), limits?: Partial<V4ExecutionLimits>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-execution-"));
  const storeRoot = path.join(root, "journal");
  let current = structuredClone(source);
  const options = { rootPath: storeRoot, pythonExecutable: python, limits: { timeoutMs: 5000, ...limits }, resolveSource: async () => structuredClone(current) };
  const service = new V4ExecutionService(options);
  const services = [service];
  t.after(async () => {
    for (const instance of services) instance.dispose();
    const relative = path.relative(os.tmpdir(), root);
    assert.ok(path.isAbsolute(root) && relative && !relative.startsWith("..") && !path.isAbsolute(relative) && path.basename(root).startsWith("ap-v4-execution-"));
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await fs.rm(root, { recursive: true, force: true, maxRetries: 0 }); return; }
      catch (error) {
        if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        if (attempt === 2) { t.diagnostic(`Temporary execution fixture retained after bounded locked-file cleanup: ${root}`); return; }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
  });
  return { root, storeRoot, service, source: () => current, change: (next: V4ExecutionSource) => { current = structuredClone(next); },
    second: () => { const instance = new V4ExecutionService(options); services.push(instance); return instance; } };
}

test("execution constructor, passive read and approval preview never initialize state or run code", async t => {
  const f = await fixture(t);
  assert.equal(await f.service.read(id), null);
  const scope = await f.service.prepare(id);
  assert.equal(scope.stageId, "program_execution");
  assert.equal(scope.isolation, "host_execution_not_sandboxed");
  assert.equal(scope.enforcement.network, "not_authorized_not_os_enforced");
  assert.equal(scope.enforcement.memory, "not_enforced");
  assert.equal(scope.enforcement.outputMonitoring, "periodic_not_filesystem_quota");
  assert.equal(scope.workspace.sessionRoot, path.join(f.storeRoot, id));
  assert.deepEqual(scope.command.argv.slice(0, 5), ["-I", "-B", "-X", "utf8", "-c"]);
  assert.equal(scope.environment.installDependencies, false);
  assert.equal(scope.interpreter.executable, python);
  assert.deepEqual(await fs.readdir(f.root), []);
});

test("missing approval, wrong risk acknowledgement, changed scope and unknown fields reserve zero attempts", async t => {
  const f = await fixture(t); const scope = await f.service.prepare(id);
  for (const input of [{ ...approval(scope.scopeSha256), approved: false }, { ...approval(scope.scopeSha256), riskAcknowledgement: "sandboxed" },
    { ...approval(scope.scopeSha256), automatic: true }, { ...approval(scope.scopeSha256), scopeSha256: hash("different") }]) {
    await assert.rejects(f.service.execute(id, input as never), /approval|scope|changed/);
  }
  assert.equal(await f.service.read(id), null);
  assert.deepEqual(await fs.readdir(f.root), []);
});

test("scope binds exact code, input bytes, argument vector and fixed environment/limits", async t => {
  const f = await fixture(t); const original = await f.service.prepare(id);
  for (const mutate of [
    (source: V4ExecutionSource) => { source.programPackage.files[0].content += "# byte change\n"; },
    (source: V4ExecutionSource) => { source.programPackage.arguments = [""]; },
    (source: V4ExecutionSource) => { source.inputFingerprint = hash("new accepted context"); },
  ]) {
    const next = baseSource(); mutate(next); f.change(next);
    assert.notEqual((await f.service.prepare(id)).scopeSha256, original.scopeSha256);
    await assert.rejects(f.service.execute(id, approval(original.scopeSha256)), V4ExecutionConflictError);
  }
  assert.equal(await f.service.read(id), null);
  assert.equal(original.environment.values.MPLBACKEND, "Agg");
  assert.equal(original.environment.values.PYTHONIOENCODING, "utf-8");
});

test("trusted multi-file execution preserves exact inputs, argv, logs and observed output hashes without scientific pass", async t => {
  const source = baseSource("from helper import twice\nimport pathlib,sys,os\nx=int(pathlib.Path('data/input.txt').read_text())\npathlib.Path('results/value.txt').write_text(str(twice(x))+sys.argv[1],encoding='utf8')\nprint('completed '+str(x))\nprint('secret inherited='+str('AP_V4_FIXTURE_SECRET' in os.environ))\nprint('diagnostic',file=sys.stderr)\n");
  source.programPackage.files.push({ path: "helper.py", content: "def twice(x):\n    return x*2\n" });
  source.programPackage.arguments = ["-suffix"];
  source.programPackage.requirements = ["declaration-only-do-not-install==1"];
  source.programPackage.inputBindings = [{ dataNeedId: "D1", evidenceArtifactId: "data-1", selector: "bytes", relativePath: "data/input.txt" }];
  source.inputs = [{ evidenceArtifactId: "data-1", selector: "bytes", relativePath: "data/input.txt", contentBase64: Buffer.from("21").toString("base64"), sha256: hash("21") }];
  source.programPackage.outputContracts = [{ id: "value", relativePath: "results/value.txt", kind: "text", claimIds: ["C1"] }];
  source.programPackage.smokeChecks = [{ id: "shape", description: "Inspect scalar text", successCriterion: "Complete value exists" }];
  const f = await fixture(t, source);
  const old = process.env.AP_V4_FIXTURE_SECRET; process.env.AP_V4_FIXTURE_SECRET = "fixture-only-not-real-secret";
  t.after(() => { if (old === undefined) delete process.env.AP_V4_FIXTURE_SECRET; else process.env.AP_V4_FIXTURE_SECRET = old; });
  const scope = await f.service.prepare(id);
  const before = executionCanonical(source);
  const result = await f.service.execute(id, approval(scope.scopeSha256));
  assert.equal(result.status, "completed"); assert.equal(result.receipt?.exitCode, 0);
  assert.equal(result.receipt?.processStarted, true); assert.equal(result.receipt?.processExitConfirmed, true);
  assert.equal(result.receipt?.provenance, "engine_observed_host_execution");
  assert.equal(result.receipt?.scientificValidation, "not_performed");
  assert.equal(result.receipt?.outputs[0].outputId, "value");
  assert.equal(result.receipt?.outputs[0].text, "42-suffix");
  assert.equal(result.receipt?.outputs[0].contentBase64, Buffer.from("42-suffix").toString("base64"));
  assert.equal((await f.service.readReceiptFile(id, result.runId, "outputs/results/value.txt")).toString(), "42-suffix");
  assert.match((await f.service.readReceiptFile(id, result.runId, "logs/stdout.bin")).toString(), /secret inherited=False/);
  assert.match((await f.service.readReceiptFile(id, result.runId, "logs/stderr.bin")).toString(), /diagnostic/);
  assert.equal(executionCanonical(source), before);
  assert.equal(await fs.readFile(path.join(f.storeRoot, id, result.runId, "work", "helper.py"), "utf8"), source.programPackage.files[1].content);
  const replay = await f.second().execute(id, approval(scope.scopeSha256));
  assert.deepEqual(replay, result); assert.equal((await f.service.read(id))?.attempts.length, 1);
  await assert.rejects(f.service.execute(id, approval(hash("other"))), V4ExecutionConflictError);
});

test("nonzero exit and missing declared output never become scientific or output success", async t => {
  const source = baseSource("import sys\nprint('known failure')\nsys.exit(7)\n");
  source.programPackage.outputContracts = [{ id: "missing", relativePath: "result.txt", kind: "text", claimIds: [] }];
  const f = await fixture(t, source);
  const result = await f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  assert.equal(result.status, "failed"); assert.equal(result.receipt?.exitCode, 7);
  assert.deepEqual(result.receipt?.missingOutputIds, ["missing"]);
});

test("binary execution output stays exact base64 without an invented text interpretation", async t => {
  const f = await fixture(t, baseSource("import pathlib\npathlib.Path('value.bin').write_bytes(bytes([0,255,1,128]))\n"));
  const result = await f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  assert.equal(result.status, "completed");
  const output = result.receipt!.outputs[0];
  assert.equal(output.contentBase64, Buffer.from([0, 255, 1, 128]).toString("base64"));
  assert.equal(output.text, undefined);
  const { receiptSha256, ...body } = result.receipt!;
  assert.equal(receiptSha256, executionHash(executionCanonical(body)));
  const altered = structuredClone(body); altered.outputs[0].contentBase64 = "AA==";
  assert.notEqual(receiptSha256, executionHash(executionCanonical(altered)));
});

test("rehashing a journal cannot conceal a receipt's inconsistent embedded output bytes", async t => {
  const f = await fixture(t); await f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  const state = (await f.service.read(id))!;
  const filename = path.join(f.storeRoot, id, `revision-${state.revision}.json`);
  const envelope = JSON.parse(await fs.readFile(filename, "utf8"));
  const receipt = envelope.journal.attempts[0].receipt;
  receipt.stdout.contentBase64 = Buffer.from("different").toString("base64");
  const { receiptSha256: ignored, ...body } = receipt; assert.ok(ignored);
  receipt.receiptSha256 = executionHash(executionCanonical(body));
  envelope.payloadSha256 = executionHash(executionCanonical(envelope.journal));
  await fs.writeFile(filename, JSON.stringify(envelope));
  await assert.rejects(f.service.read(id), /bytes\/hash\/text/);
});

test("two independent stores competing for the last execution attempt publish only one launch", async t => {
  const f = await fixture(t, baseSource(), { attempts: 1 }); const other = f.second();
  const sha = (await f.service.prepare(id)).scopeSha256;
  const results = await Promise.allSettled([f.service.execute(id, approval(sha, "one")), other.execute(id, approval(sha, "two"))]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.filter(result => result.status === "rejected").length, 1);
  assert.equal((await f.service.read(id))?.attempts.length, 1);
  await assert.rejects(other.execute(id, approval(sha, "third")), /budget exhausted/);
});

test("concurrent identical execution request IDs reserve and launch only once", async t => {
  const f = await fixture(t); const sha = (await f.service.prepare(id)).scopeSha256;
  const results = await Promise.all([f.service.execute(id, approval(sha)), f.second().execute(id, approval(sha))]);
  assert.equal(results[0].runId, "run-1"); assert.equal(results[1].runId, "run-1");
  const state = (await f.service.read(id))!;
  assert.equal(state.attempts.length, 1); assert.equal(state.attempts[0].status, "completed");
  assert.deepEqual((await fs.readdir(path.join(f.storeRoot, id))).filter(name => name.startsWith("run-")), ["run-1"]);
});

test("a failed reservation publish launches nothing and cannot consume an uncommitted attempt", async t => {
  const f = await fixture(t); const sha = (await f.service.prepare(id)).scopeSha256;
  t.mock.method(f.service.store, "commit", async () => { throw new Error("synthetic pre-dispatch storage fault"); });
  await assert.rejects(f.service.execute(id, approval(sha)), /pre-dispatch storage fault/);
  assert.equal(await f.service.read(id), null); assert.deepEqual(await fs.readdir(f.root), []);
});

for (const stream of ["stdout", "stderr"] as const) test(`bounded ${stream} preserves only explicit truncated prefix`, async t => {
  const f = await fixture(t, baseSource(`import sys,time\nsys.${stream}.write('x'*10000)\nsys.${stream}.flush()\ntime.sleep(2)\n`), { [`${stream}Bytes`]: 128 });
  const result = await f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  assert.equal(result.status, "output_limit"); assert.equal(result.receipt?.[stream].bytes, 128);
  assert.equal(result.receipt?.[stream].truncated, true); assert.ok(result.receipt![stream].observedBytes >= 128);
  assert.equal(result.receipt?.processTreeTermination, "best_effort_requested");
});

test("fixed time cap terminates only its owned trusted fixture and persists timeout", async t => {
  const f = await fixture(t, baseSource("import time\nprint('sleep fixture',flush=True)\ntime.sleep(10)\n"), { timeoutMs: 300 });
  const start = Date.now(); const result = await f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  assert.equal(result.status, "timed_out"); assert.ok(Date.now() - start < 6000);
  assert.equal(result.receipt?.scientificValidation, "not_performed");
});

test("workspace output byte cap cannot silently accept oversized output", async t => {
  const f = await fixture(t, baseSource("import pathlib,time\npathlib.Path('too-big.txt').write_text('x'*2000)\ntime.sleep(1)\n"), { outputBytes: 100 });
  const result = await f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  assert.equal(result.status, "output_limit"); assert.deepEqual(result.receipt?.outputs, []);
  assert.ok(result.receipt?.issues.some(issue => /limit/.test(issue)));
});

test("workspace output file-count cap rejects excess files even when their byte total is small", async t => {
  const f = await fixture(t, baseSource("import pathlib\npathlib.Path('one.txt').write_text('1')\npathlib.Path('two.txt').write_text('2')\n"), { outputFiles: 1 });
  const result = await f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  assert.equal(result.status, "output_limit"); assert.deepEqual(result.receipt?.outputs, []);
});

test("live output monitoring tolerates a regular checkpoint atomically published after the directory snapshot", async t => {
  const source = baseSource("import pathlib,time\np=pathlib.Path('results/checkpoint.tmp')\np.write_text('checkpoint',encoding='utf8')\ndeadline=time.monotonic()+3\nwhile p.exists() and time.monotonic()<deadline:\n    time.sleep(0.01)\nif p.exists():\n    raise RuntimeError('fixture monitor never inspected checkpoint')\npathlib.Path('results/done.txt').write_text('done',encoding='utf8')\n");
  source.programPackage.outputContracts = [{ id: "checkpoint", relativePath: "results/checkpoint.json", kind: "text", claimIds: [] },
    { id: "done", relativePath: "results/done.txt", kind: "text", claimIds: [] }];
  const f = await fixture(t, source);
  const directory = path.join(f.storeRoot, id, "run-1", "work", "results");
  const readdir = fs.readdir.bind(fs); let published = false;
  t.mock.method(fs, "readdir", async (...args: Parameters<typeof fs.readdir>) => {
    const entries = await readdir(...args);
    if (!published && String(args[0]) === directory && entries.some(entry => entry.name === "checkpoint.tmp")) {
      published = true;
      // Deterministically recreate the writer's atomic rename after readdir,
      // before inventory can lstat the old temporary filename.
      await fs.rename(path.join(directory, "checkpoint.tmp"), path.join(directory, "checkpoint.json"));
    }
    return entries;
  });
  const result = await f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  assert.equal(published, true);
  assert.equal(result.status, "completed"); assert.equal(result.receipt?.exitCode, 0);
  assert.deepEqual(result.receipt?.missingOutputIds, []);
  assert.equal(result.receipt?.processTreeTermination, "not_requested");
  assert.deepEqual(result.receipt?.issues, []);
  assert.deepEqual(result.receipt?.outputs.map(output => [output.outputId, output.text]), [["checkpoint", "checkpoint"], ["done", "done"]]);
});

// Direct inventory calls isolate final-capture and trust-boundary behavior
// without launching any program or relying on watchdog timing.
type InventoryInspection = { inventory(work: string, scope: V4ExecutionScope, liveMonitor?: boolean): Promise<unknown> };
for (const kind of ["final-output", "accepted-code", "accepted-input"] as const)
  test(`${kind} disappearance remains an error after the directory snapshot`, async t => {
    const source = baseSource();
    source.programPackage.inputBindings = [{ dataNeedId: "D", evidenceArtifactId: "input", selector: "bytes", relativePath: "input.txt" }];
    source.inputs = [{ evidenceArtifactId: "input", selector: "bytes", relativePath: "input.txt", contentBase64: Buffer.from("input").toString("base64"), sha256: hash("input") }];
    const f = await fixture(t, source), scope = await f.service.prepare(id);
    const work = path.join(f.root, "inventory"); await fs.mkdir(work);
    const name = kind === "accepted-code" ? "main.py" : kind === "accepted-input" ? "input.txt" : "checkpoint.tmp";
    await fs.writeFile(path.join(work, name), kind === "accepted-code" ? source.programPackage.files[0].content : "input");
    const readdir = fs.readdir.bind(fs); let moved = false;
    t.mock.method(fs, "readdir", async (...args: Parameters<typeof fs.readdir>) => {
      const entries = await readdir(...args);
      if (!moved && String(args[0]) === work) {
        moved = true; await fs.rename(path.join(work, name), path.join(work, "published.txt"));
      }
      return entries;
    });
    await assert.rejects((f.service as unknown as InventoryInspection).inventory(work, scope, kind !== "final-output"), { code: "ENOENT" });
    assert.equal(moved, true); assert.equal(await f.service.read(id), null);
  });

test("live output inventory does not suppress non-ENOENT filesystem errors", async t => {
  const f = await fixture(t), scope = await f.service.prepare(id);
  const work = path.join(f.root, "inventory"); await fs.mkdir(work);
  const filename = path.join(work, "checkpoint.tmp"); await fs.writeFile(filename, "checkpoint");
  const lstat = fs.lstat.bind(fs);
  t.mock.method(fs, "lstat", async (...args: Parameters<typeof fs.lstat>) => {
    if (String(args[0]) === filename) throw Object.assign(new Error("synthetic access denial"), { code: "EACCES" });
    return lstat(...args);
  });
  await assert.rejects((f.service as unknown as InventoryInspection).inventory(work, scope, true), { code: "EACCES" });
});

for (const kind of ["symbolic-link", "hard-link"] as const)
  test(`live output inventory still rejects ${kind} entries`, async t => {
    const f = await fixture(t), scope = await f.service.prepare(id);
    const work = path.join(f.root, "inventory"); await fs.mkdir(work);
    const target = path.join(f.root, "target"), output = path.join(work, "linked-output");
    if (kind === "symbolic-link") {
      await fs.mkdir(target); await fs.symlink(target, output, process.platform === "win32" ? "junction" : "dir");
    } else {
      await fs.writeFile(target, "data"); await fs.link(target, output);
    }
    await assert.rejects((f.service as unknown as InventoryInspection).inventory(work, scope, true), /Linked output|hard-linked/);
  });

test("dispose during reserved staging leaves an unknown recoverable attempt, never an automatic retry/refund", async t => {
  const f = await fixture(t); const barrier = latch(); const reached = latch(); let calls = 0;
  const source = f.source();
  const service = new V4ExecutionService({ rootPath: f.storeRoot, pythonExecutable: python, limits: { timeoutMs: 5000 }, resolveSource: async () => {
    if (++calls === 3) { reached.release(); await barrier.promise; } return structuredClone(source);
  } });
  t.after(() => service.dispose());
  const sha = (await service.prepare(id)).scopeSha256;
  const executing = service.execute(id, approval(sha)); await reached.promise;
  assert.equal((await service.read(id))?.attempts[0].status, "reserved");
  service.dispose(); barrier.release(); await executing;
  const restarted = f.second();
  await assert.rejects(restarted.execute(id, approval(sha, "premature")), /active or interrupted/);
  const recovered = await restarted.recover(id, { requestId: "recover-explicit" });
  assert.equal(recovered.status, "interrupted_unknown"); assert.equal(recovered.receipt, null);
  assert.equal((await restarted.read(id))?.attempts.length, 1);
  const replay = await restarted.execute(id, approval(sha)); assert.equal(replay.status, "interrupted_unknown");
  const second = await restarted.execute(id, approval(sha, "explicit-new-attempt"));
  assert.equal(second.status, "completed"); assert.equal((await restarted.read(id))?.attempts.length, 2);
  assert.deepEqual(await restarted.recover(id, { requestId: "recover-explicit" }), recovered);
  await assert.rejects(restarted.cancel(id, { requestId: "recover-explicit", runId: "run-2" }), /different execution/);
  await assert.rejects(restarted.execute(id, approval(sha, "third")), /budget exhausted/);
});

test("durable explicit cancel fences late process output without rewriting the cancelled attempt", async t => {
  const f = await fixture(t, baseSource("import time\nprint('started',flush=True)\ntime.sleep(10)\nprint('late')\n"));
  const sha = (await f.service.prepare(id)).scopeSha256;
  const running = f.service.execute(id, approval(sha));
  await until(async () => (await f.service.read(id))?.attempts[0].status === "running");
  const stopped = await f.second().cancel(id, { requestId: "stop-explicit", runId: "run-1" });
  assert.equal(stopped.status, "cancelled"); assert.equal(stopped.receipt, null);
  const finished = await running; assert.deepEqual(finished, stopped);
  assert.deepEqual((await f.service.read(id))?.attempts[0], stopped);
  assert.deepEqual(await f.service.execute(id, approval(sha)), stopped);
});

test("failed pre-spawn authority recheck consumes only its reservation and records that no process started", async t => {
  const f = await fixture(t); let calls = 0;
  const source = f.source();
  const service = new V4ExecutionService({ rootPath: f.storeRoot, pythonExecutable: python, resolveSource: async () => {
    const result = structuredClone(source); if (++calls >= 3) result.inputFingerprint = hash("changed"); return result;
  } }); t.after(() => service.dispose());
  const result = await service.execute(id, approval((await service.prepare(id)).scopeSha256));
  assert.equal(result.status, "failed"); assert.equal(result.receipt?.processStarted, false);
  assert.equal(result.receipt?.processExitConfirmed, false); assert.equal(result.receipt?.exitCode, null);
  assert.equal((await service.read(id))?.attempts.length, 1);
});

test("post-spawn persistence fault is explicitly unknown, never a success or a hidden second spawn", async t => {
  const f = await fixture(t, baseSource("import time\nprint('only one process',flush=True)\ntime.sleep(2)\n"));
  const original = f.service.store.commit.bind(f.service.store); let failed = false;
  t.mock.method(f.service.store, "commit", async (sessionId: string, revision: number, next: V4ExecutionJournal) => {
    if (!failed && next.attempts[0].status === "running") { failed = true; throw new Error("synthetic durable update fault"); }
    return original(sessionId, revision, next);
  });
  const result = await f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  assert.equal(result.status, "interrupted_unknown"); assert.equal(result.receipt?.processStarted, true);
  assert.equal((await f.service.read(id))?.attempts.length, 1);
});

test("receipt files are rehashed and arbitrary caller paths cannot become evidence", async t => {
  const f = await fixture(t); const result = await f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  await assert.rejects(f.service.readReceiptFile(id, result.runId, "../../outside"), /not bound/);
  const filename = path.join(f.storeRoot, id, result.runId, "logs", "stdout.bin");
  const old = await fs.readFile(filename); await fs.writeFile(filename, Buffer.alloc(old.length, "z"));
  await assert.rejects(f.service.readReceiptFile(id, result.runId, "logs/stdout.bin"), /hash changed/);
});

test("immutable journal rejects alteration, unsupported versions and budget resurrection", async t => {
  const f = await fixture(t); await f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  const accepted = (await f.service.read(id))!;
  const next = structuredClone(accepted); next.revision++; next.attemptLimit++;
  await assert.rejects(f.service.store.commit(id, accepted.revision, next), /budget/);
  const edited = structuredClone(accepted); edited.revision++; edited.attempts[0].status = "reserved"; edited.attempts[0].receipt = null;
  await assert.rejects(f.service.store.commit(id, accepted.revision, edited), /cannot be rewritten/);
  const filename = path.join(f.storeRoot, id, "revision-0.json");
  const raw = JSON.parse(await fs.readFile(filename, "utf8")); raw.schemaVersion = "future"; await fs.writeFile(filename, JSON.stringify(raw));
  await assert.rejects(new V4ExecutionStore(f.storeRoot).read(id), /hash chain/);
});

test("program validation rejects unsafe paths, collisions and unbound/binary-corrupt inputs before filesystem activity", () => {
  for (const name of ["../secret", "C:/file", "a\\b", "NUL.txt", "one/../two", ".engine/private", "/absolute", "a.", "a:b"])
    assert.throws(() => executionRelativePath(name), V4ExecutionInputError);
  const source = baseSource(); source.programPackage.files.push({ path: "MAIN.py", content: "pass\n" });
  assert.throws(() => validateExecutionSource(source), /colliding/);
  const input = baseSource(); input.programPackage.inputBindings = [{ dataNeedId: "D", evidenceArtifactId: "e", selector: "bytes", relativePath: "data.txt" }];
  input.inputs = [{ evidenceArtifactId: "e", selector: "bytes", relativePath: "data.txt", sha256: hash("abc"), contentBase64: "broken" }];
  assert.throws(() => validateExecutionSource(input), /hash|base64/);
});

test("linked execution store roots cannot escape the caller's intended journal", async t => {
  const f = await fixture(t); const outside = path.join(f.root, "outside"); await fs.mkdir(outside);
  const linked = path.join(f.root, "linked"); await fs.symlink(outside, linked, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(new V4ExecutionStore(linked).read(id), /non-linked/);
  assert.deepEqual(await fs.readdir(outside), []);
});

test("task Start/Continue intent binds exact scope without inventing a human approval and defaults to thirty minutes", async t => {
  assert.equal(V4_EXECUTION_DEFAULT_LIMITS.timeoutMs, DEFAULT_OPERATION_TIMEOUT_MS);
  assert.equal(DEFAULT_OPERATION_TIMEOUT_MS, 1800000);
  const f = await fixture(t), scope = await f.service.prepare(id);
  const intent = { requestId: "task-continue", scopeSha256: scope.scopeSha256, executionIntent: "task_start_or_continue" as const };
  const result = await f.service.execute(id, intent);
  assert.equal(result.status, "completed"); assert.equal(result.approvedAt, undefined);
  assert.equal(result.initiation, "task_start_or_continue"); assert.equal(result.deadlineAt, result.initiatedAt! + 5000);
  assert.deepEqual(await f.second().execute(id, intent), result);
  assert.ok(!result.receipt!.outputs.some(output => /runtime-policy/.test(output.relativePath)));
  for (const invalid of [{ ...intent, approved: true }, { ...intent, executionIntent: "read" }, { ...intent, scopeSha256: hash("stale") }])
    await assert.rejects(f.service.execute(id, invalid as never), /approval|intent|scope|changed/);
});

test("durable explicit extensions update the running watchdog and runtime file, preserve scope and replay exactly", async t => {
  const f = await fixture(t, baseSource("import time,os,json,pathlib\ntime.sleep(1.5)\np=json.loads(pathlib.Path(os.environ['AUTOPHYSICIST_EXECUTION_POLICY_PATH']).read_text())\nprint(p['deadlineAt'])\n"), { timeoutMs: 800 });
  const scope = await f.service.prepare(id);
  const running = f.service.execute(id, { requestId: "extend-task", scopeSha256: scope.scopeSha256, executionIntent: "task_start_or_continue" });
  await until(async () => (await f.service.read(id))?.attempts[0].status === "running");
  const initial = (await f.service.read(id))!;
  const input = { requestId: "explicit-add-time", runId: "run-1", additionalMs: 1800000 as const,
    expectedExecutionRevision: initial.revision, expectedDeadlineAt: initial.attempts[0].deadlineAt };
  const extended = await f.second().extend(id, input);
  assert.equal(extended.deadlineAt, initial.attempts[0].deadlineAt + 1800000);
  assert.deepEqual(extended.scope, scope); assert.equal(extended.deadlineExtensions?.length, 1);
  const sidecar = JSON.parse(await fs.readFile(path.join(f.storeRoot, id, "run-1", "work", ".engine", "runtime-policy.json"), "utf8"));
  assert.equal(sidecar.deadlineAt, extended.deadlineAt);
  assert.deepEqual(await f.second().extend(id, input), extended);
  await assert.rejects(f.service.extend(id, { ...input, additionalMs: 3600000 }), /identity/);
  await assert.rejects(f.service.extend(id, { ...input, requestId: "stale-revision" }), /timing changed/);
  const result = await running;
  assert.equal(result.status, "completed"); assert.ok(result.receipt!.finishedAt > initial.attempts[0].deadlineAt);
  assert.equal(result.receipt!.stdout.text!.trim(), String(extended.deadlineAt));
  assert.deepEqual((await f.second().read(id))?.attempts[0], result);
  await assert.rejects(f.service.extend(id, { requestId: "late-time", runId: "run-1", additionalMs: 1800000 }), /live unexpired/);
  assert.deepEqual(await f.second().extend(id, input), result);
  const rewritten = structuredClone((await f.service.read(id))!); rewritten.revision++; rewritten.attempts[0].deadlineAt += 1800000;
  await assert.rejects(f.service.store.commit(id, rewritten.revision - 1, rewritten), /deadline/);
});

test("failed extension persistence grants no time and expiry never receives an automatic renewal", async t => {
  const f = await fixture(t, baseSource("import time\ntime.sleep(5)\n"), { timeoutMs: 600 });
  const running = f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  await until(async () => (await f.service.read(id))?.attempts[0].status === "running");
  const original = f.service.store.commit.bind(f.service.store);
  t.mock.method(f.service.store, "commit", async (sessionId: string, revision: number, next: V4ExecutionJournal) => {
    if (next.attempts[0].deadlineExtensions?.length) throw new Error("synthetic extension commit fault");
    return original(sessionId, revision, next);
  });
  await assert.rejects(f.service.extend(id, { requestId: "failed-time", runId: "run-1", additionalMs: 1800000 }), /commit fault/);
  const result = await running;
  assert.equal(result.status, "timed_out"); assert.equal(result.deadlineExtensions, undefined);
  await assert.rejects(f.second().extend(id, { requestId: "after-timeout", runId: "run-1", additionalMs: 1800000 }), /live unexpired/);
});

test("execution default and explicit extensions respect the unchanged outer task/stage ceiling", async t => {
  const source = baseSource("import time\ntime.sleep(4)\n");
  source.hardDeadlineAt = Date.now() + 700;
  const f = await fixture(t, source, { timeoutMs: 5000 });
  const scope = await f.service.prepare(id);
  const running = f.service.execute(id, approval(scope.scopeSha256));
  await until(async () => (await f.service.read(id))?.attempts[0].status === "running");
  const before = (await f.service.read(id))!;
  assert.equal(before.attempts[0].deadlineAt, source.hardDeadlineAt);
  await assert.rejects(f.service.extend(id, { requestId: "beyond-task", runId: "run-1", additionalMs: 1800000 }), /task\/stage ceiling/);
  assert.deepEqual(await f.service.read(id), before);
  const result = await running;
  assert.equal(result.status, "timed_out"); assert.equal(result.deadlineAt, source.hardDeadlineAt);
  assert.equal(result.receipt?.executionTiming?.initialDeadlineAt, source.hardDeadlineAt);
  assert.equal(result.receipt?.executionTiming?.effectiveDeadlineAt, source.hardDeadlineAt);
});

async function verifyExtensionExpiry(t: TestContext, phase: "before_commit_guard" | "during_publication"): Promise<void> {
  const f = await fixture(t, baseSource("import time\ntime.sleep(30)\n"));
  const realNow = Date.now.bind(Date); let now = realNow();
  const clock = t.mock.method(Date, "now", () => now);
  // Freeze only the deadline clock: the real watchdog, process and disk I/O still run.
  // Bound fixture waits with the unmocked clock so a missing gate fails rather than hangs.
  const untilRealTime = async (condition: () => Promise<boolean>) => {
    const deadline = realNow() + 15000;
    while (!await condition()) { if (realNow() >= deadline) throw new Error("Extension fixture condition timed out."); await tick(); }
  };
  const gate = latch(); let gateReached = false;
  const control = f.service as unknown as { terminate(child: ChildProcessWithoutNullStreams): void };
  const termination = t.mock.method(control, "terminate");
  const running = f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  const drained: Promise<unknown>[] = [Promise.allSettled([running])];
  try {
    await untilRealTime(async () => (await f.service.read(id))?.attempts[0].status === "running");
    const before = (await f.service.read(id))!;
    if (phase === "before_commit_guard") {
      const read = f.service.store.read.bind(f.service.store); let extensionReads = 0;
      t.mock.method(f.service.store, "read", async (sessionId: string) => {
        const journal = await read(sessionId);
        // extend reads once for replay/live checks, then mutate reads before its commit guard.
        if (++extensionReads === 2) { gateReached = true; await gate.promise; }
        return journal;
      });
    } else {
      const commit = f.service.store.commit.bind(f.service.store);
      t.mock.method(f.service.store, "commit", async (sessionId: string, revision: number, next: V4ExecutionJournal) => {
        if (next.attempts[0].deadlineExtensions?.length && !next.attempts[0].deadlineDeliveries?.length) {
          gateReached = true; await gate.promise;
        }
        return commit(sessionId, revision, next);
      });
    }
    const extending = f.service.extend(id, { requestId: "slow-grant", runId: "run-1", additionalMs: 1800000 });
    drained.push(Promise.allSettled([extending]));
    await untilRealTime(async () => gateReached);
    assert.equal(termination.mock.callCount(), 0);
    now = before.attempts[0].deadlineAt;
    await untilRealTime(async () => termination.mock.callCount() > 0);
    // The existing watchdog must stop the process while publication is still blocked.
    assert.equal((await f.service.read(id))?.attempts[0].deadlineExtensions, undefined);
    gate.release();
    await assert.rejects(extending, phase === "before_commit_guard" ? /changed or expired before the extension was committed/ : /not applied/);
    const result = await running;
    assert.equal(result.status, "timed_out");
    assert.equal(result.receipt?.executionTiming?.effectiveDeadlineAt, before.attempts[0].deadlineAt);
    if (phase === "before_commit_guard") {
      assert.equal(result.deadlineExtensions, undefined); assert.equal(result.deadlineDeliveries, undefined);
      await assert.rejects(f.second().extend(id, { requestId: "slow-grant", runId: "run-1", additionalMs: 1800000 }), /live unexpired/);
    } else {
      assert.equal(result.deadlineExtensions?.length, 1);
      assert.equal(result.deadlineDeliveries?.[0].status, "not_applied");
      assert.ok(result.receipt?.issues.some(issue => /extra time was not applied/.test(issue)));
      await assert.rejects(f.second().extend(id, { requestId: "slow-grant", runId: "run-1", additionalMs: 1800000 }), /not confirmed applied/);
    }
  } finally {
    gate.release();
    f.service.dispose();
    await Promise.all(drained);
    clock.mock.restore();
  }
}

test("extension expiry before commit validation records no grant and preserves the old watchdog",
  t => verifyExtensionExpiry(t, "before_commit_guard"));

test("slow extension publication cannot suspend the old deadline and late grants are explicitly not applied",
  t => verifyExtensionExpiry(t, "during_publication"));

test("explicit cancellation during extension publication cannot resurrect the stopped run", async t => {
  const f = await fixture(t, baseSource("import time\ntime.sleep(5)\n"));
  const running = f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  await until(async () => (await f.service.read(id))?.attempts[0].status === "running");
  const gate = latch(), reached = latch(), commit = f.service.store.commit.bind(f.service.store);
  t.mock.method(f.service.store, "commit", async (sessionId: string, revision: number, next: V4ExecutionJournal) => {
    if (next.attempts[0].deadlineExtensions?.length) { reached.release(); await gate.promise; }
    return commit(sessionId, revision, next);
  });
  const extending = f.service.extend(id, { requestId: "concurrent-time", runId: "run-1", additionalMs: 1800000 });
  const rejected = assert.rejects(extending, /changed|expired|stopped/);
  await reached.promise;
  const stopped = await f.second().cancel(id, { requestId: "stop-during-time", runId: "run-1" });
  gate.release(); await rejected;
  assert.deepEqual(await running, stopped);
  assert.equal(stopped.status, "cancelled"); assert.equal(stopped.deadlineExtensions, undefined);
});

test("a cancellation journal failure still interrupts only the exact owned process", async t => {
  const f = await fixture(t, baseSource("import time\ntime.sleep(5)\n"));
  const running = f.service.execute(id, approval((await f.service.prepare(id)).scopeSha256));
  await until(async () => (await f.service.read(id))?.attempts[0].status === "running");
  const other = f.second(), write = t.mock.method(other.store, "commit", async () => { throw new Error("synthetic stop journal failure"); });
  const started = Date.now();
  await assert.rejects(other.cancel(id, { requestId: "stop-with-storage-fault", runId: "run-1" }), /stop journal failure/);
  write.mock.restore();
  const result = await running;
  assert.equal(result.status, "cancelled"); assert.ok(Date.now() - started < 3500);
  assert.equal(result.receipt?.processTreeTermination, "best_effort_requested");
});
