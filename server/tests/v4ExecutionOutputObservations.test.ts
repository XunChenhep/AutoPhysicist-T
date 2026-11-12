import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4ExecutionService, type V4ExecutionSource, type V4ExecutionLimits } from "../src/v4/execution.js";
import { type V4ExecutionReceipt, type V4ExecutionScope, type V4ExecutionInventoryObservation } from "../src/v4/executionStore.js";
import { executionHash, executionCanonical } from "../src/v4/programPackage.js";

// Fixed trusted fixtures only: no scientific program, network, installation or real run store.
const python = process.env.AP_V4_TEST_PYTHON ?? execFileSync(process.platform === "win32" ? "python" : "python3",
  ["-I", "-c", "import os, sys; print(os.path.realpath(sys.executable))"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim();
const id = "v4-resource-observation-fixture";
type InventoryInspection = { inventory(work: string, scope: V4ExecutionScope, liveMonitor?: boolean,
  observe?: (sample: V4ExecutionInventoryObservation) => void): Promise<unknown> };

async function fixture(t: TestContext, code = "print('fixture')\n", limits?: Partial<V4ExecutionLimits>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-resource-observation-"));
  const source: V4ExecutionSource = { sessionId: id, stageId: "program_execution", inputFingerprint: executionHash("fixture-input"),
    packageArtifactId: "fixture-package", packageArtifactSha256: executionHash("fixture-package"), inputs: [],
    programPackage: { files: [{ path: "main.py", content: code }], entryPoint: "main.py", arguments: [], requirements: [],
      inputBindings: [], outputContracts: [], smokeChecks: [] } };
  const service = new V4ExecutionService({ rootPath: path.join(root, "journal"), pythonExecutable: python,
    resolveSource: async () => structuredClone(source), limits: { timeoutMs: 5000, ...limits } });
  t.after(async () => {
    service.dispose();
    const relative = path.relative(os.tmpdir(), root);
    assert.ok(path.isAbsolute(root) && relative && !relative.startsWith("..") && !path.isAbsolute(relative)
      && path.basename(root).startsWith("ap-v4-resource-observation-"));
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { root, service, work: path.join(root, "journal", id, "run-1", "work"),
    execute: async () => service.execute(id, { requestId: "run-once", executionIntent: "task_start_or_continue",
      scopeSha256: (await service.prepare(id)).scopeSha256 }) };
}

test("transient old plus temporary output is recorded even when its scan settles after process close and final bytes fit", async t => {
  const f = await fixture(t, "import pathlib,time\np=pathlib.Path('checkpoint.json')\np.write_bytes(b'a'*70)\nq=pathlib.Path('checkpoint.json.tmp')\nq.write_bytes(b'b'*70)\ndeadline=time.monotonic()+3\nwhile q.exists() and time.monotonic()<deadline:\n    time.sleep(0.01)\nif q.exists():\n    raise RuntimeError('fixture scan did not publish output')\n", { outputBytes: 100 });
  const original = fs.lstat.bind(fs); let published = false;
  t.mock.method(fs, "lstat", async (...args: Parameters<typeof fs.lstat>) => {
    const result = await original(...args);
    if (!published && String(args[0]) === path.join(f.work, "checkpoint.json.tmp")) {
      published = true;
      await fs.rename(path.join(f.work, "checkpoint.json.tmp"), path.join(f.work, "checkpoint.json"));
      // Preserve the real stat result, but let the child exit before this scan settles.
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    return result;
  });
  const result = await f.execute(), receipt = result.receipt!, observations = receipt.resourceObservations!;
  assert.equal(published, true); assert.equal(result.status, "output_limit");
  assert.equal(receipt.exitCode, 0); assert.equal(receipt.processExitConfirmed, true);
  assert.equal(receipt.processTreeTermination, "not_requested");
  assert.equal(observations.semantics, "non_atomic_samples_not_process_peak");
  assert.equal(observations.firstWorkspaceLimit?.phase, "live_monitor");
  assert.equal(observations.firstWorkspaceLimit?.outcome, "limit_exceeded");
  assert.equal(observations.firstWorkspaceLimit?.outputBytes, 140);
  assert.deepEqual(observations.firstWorkspaceLimit?.files, [{ relativePath: "checkpoint.json", bytes: 70 }, { relativePath: "checkpoint.json.tmp", bytes: 70 }]);
  assert.equal(observations.finalInventory?.outcome, "complete");
  assert.equal(observations.finalInventory?.outputBytes, 70);
  assert.equal(receipt.outputs[0].bytes, 70);
  assert.deepEqual((await f.service.read(id))!.attempts[0].receipt, receipt);
  const { receiptSha256, ...body } = receipt;
  assert.equal(receiptSha256, executionHash(executionCanonical(body)));
});

test("file-count limit includes zero-byte temporary files and records the actual threshold crossing", async t => {
  const f = await fixture(t, "import pathlib\npathlib.Path('one').touch()\npathlib.Path('two.tmp').touch()\n", { outputFiles: 1 });
  const receipt = (await f.execute()).receipt!;
  assert.equal(receipt.status, "output_limit");
  const sample = receipt.resourceObservations!.firstWorkspaceLimit!;
  assert.equal(sample.outputFiles, 2); assert.equal(sample.outputBytes, 0);
  assert.deepEqual(sample.files.map(file => file.relativePath), ["one", "two.tmp"]);
});

for (const stream of ["stdout", "stderr"] as const) test(`${stream} limit keeps observed crossing separate from preserved prefix`, async t => {
  const f = await fixture(t, `import sys,time\nsys.${stream}.write('x'*10000)\nsys.${stream}.flush()\ntime.sleep(1)\n`, { [`${stream}Bytes`]: 128 });
  const receipt = (await f.execute()).receipt!, event = receipt.resourceObservations![`${stream}Limit`]!;
  assert.equal(receipt.status, "output_limit"); assert.equal(event.limitBytes, 128);
  assert.ok(event.observedBytes > 128 && event.observedBytes <= receipt[stream].observedBytes);
  assert.equal(receipt[stream].bytes, 128); assert.equal(receipt[stream].truncated, true);
  assert.deepEqual((await f.service.read(id))!.attempts[0].receipt?.resourceObservations, receipt.resourceObservations);
});

for (const phase of ["live_monitor", "final_capture"] as const) test(`${phase} IO errors remain failed without invented output-limit observations`, async t => {
  const f = await fixture(t, `import pathlib,time\npathlib.Path('blocked').write_text('small')\n${phase === "live_monitor" ? "time.sleep(1)\n" : ""}`);
  if (phase === "final_capture") {
    const original = (f.service as unknown as InventoryInspection).inventory.bind(f.service);
    t.mock.method(f.service as unknown as InventoryInspection, "inventory", async (work, scope, live, observe) => live ? [] : original(work, scope, live, observe));
  }
  const original = fs.lstat.bind(fs);
  t.mock.method(fs, "lstat", async (...args: Parameters<typeof fs.lstat>) => {
    if (String(args[0]) === path.join(f.work, "blocked")) throw Object.assign(new Error("fixture denied access"), { code: "EACCES" });
    return original(...args);
  });
  const receipt = (await f.execute()).receipt!;
  assert.equal(receipt.status, "failed");
  assert.equal(receipt.resourceObservations!.firstWorkspaceLimit, null);
  assert.equal(receipt.resourceObservations!.firstInventoryError?.phase, phase);
  assert.equal(receipt.resourceObservations!.firstInventoryError?.outcome, "scan_error");
  assert.ok(receipt.issues.some(issue => issue.includes("fixture denied access")));
});

test("bounded observation lists retain omitted counts and bytes while .engine user temporary files still count", async t => {
  const f = await fixture(t, undefined, { outputFiles: 200 });
  const scope = await f.service.prepare(id), work = path.join(f.root, "inventory");
  await fs.mkdir(path.join(work, ".engine"), { recursive: true });
  await fs.writeFile(path.join(work, ".engine", "runtime-policy.json"), "control-metadata");
  await fs.writeFile(path.join(work, ".engine", "user-cache.tmp"), "xx");
  for (let i = 0; i < 129; i++) await fs.writeFile(path.join(work, `file-${i}.tmp`), "x");
  let observation: V4ExecutionInventoryObservation | undefined;
  await (f.service as unknown as InventoryInspection).inventory(work, scope, true, sample => { observation = sample; });
  assert.equal(observation?.outcome, "complete"); assert.equal(observation?.outputFiles, 130);
  assert.equal(observation?.outputBytes, 131); assert.equal(observation?.files.length, 128);
  assert.equal(observation?.omittedFiles, 2); assert.equal(observation?.omittedBytes, 2);
  assert.ok(observation?.files.some(file => file.relativePath === ".engine/user-cache.tmp"));
});

test("runtime policy exposes exact engine-owned resource accounting without changing the existing deadline fields", async t => {
  const f = await fixture(t, "import os,pathlib,json\np=json.loads(pathlib.Path(os.environ['AUTOPHYSICIST_EXECUTION_POLICY_PATH']).read_text())\nprint(json.dumps(p))\n", { outputBytes: 321, outputFiles: 7 });
  const result = await f.execute(), policy = JSON.parse(result.receipt!.stdout.text!);
  assert.equal(result.status, "completed"); assert.equal(policy.deadlineAt, result.deadlineAt);
  assert.equal(policy.schemaVersion, "v4-execution-runtime-policy-v1");
  assert.deepEqual(policy.resourceLimits, { outputBytes: 321, outputFiles: 7, stdoutBytes: result.scope.limits.stdoutBytes, stderrBytes: result.scope.limits.stderrBytes });
  assert.deepEqual(policy.outputAccounting, { scope: "work_directory", excluded: ["approved_code", "approved_inputs", "engine_runtime_policy_metadata"],
    temporaryFiles: "included", monitoring: "periodic_not_filesystem_quota" });
  assert.equal(result.receipt!.resourceObservations!.finalInventory!.outputBytes, 0);
});

test("changing engine runtime policy is an integrity failure rather than an invented resource limit", async t => {
  const f = await fixture(t, "import os,pathlib,json\np=pathlib.Path(os.environ['AUTOPHYSICIST_EXECUTION_POLICY_PATH'])\nv=json.loads(p.read_text())\nv['resourceLimits']['outputBytes']=999999\np.write_text(json.dumps(v))\n");
  const receipt = (await f.execute()).receipt!;
  assert.equal(receipt.status, "failed"); assert.equal(receipt.resourceObservations!.firstWorkspaceLimit, null);
  assert.ok(receipt.issues.some(issue => issue.includes("Engine runtime policy changed")));
});

test("observation field forgery is rejected even after receipt and envelope hashes are recomputed; historical absence stays readable", async t => {
  const f = await fixture(t, "import pathlib\npathlib.Path('value').write_text('abc')\n");
  await f.execute();
  const state = (await f.service.read(id))!, filename = path.join(f.root, "journal", id, `revision-${state.revision}.json`);
  const original = JSON.parse(await fs.readFile(filename, "utf8"));
  const rewrite = async (change: (receipt: V4ExecutionReceipt) => void) => {
    const envelope = structuredClone(original), receipt = envelope.journal.attempts[0].receipt as V4ExecutionReceipt;
    change(receipt);
    const { receiptSha256: ignored, ...body } = receipt; assert.ok(ignored);
    receipt.receiptSha256 = executionHash(executionCanonical(body));
    envelope.payloadSha256 = executionHash(executionCanonical(envelope.journal));
    await fs.writeFile(filename, JSON.stringify(envelope));
  };
  for (const change of [
    (receipt: V4ExecutionReceipt) => { receipt.resourceObservations!.finalInventory!.outputBytes++; },
    (receipt: V4ExecutionReceipt) => { receipt.resourceObservations!.firstWorkspaceLimit = structuredClone(receipt.resourceObservations!.finalInventory!); },
    (receipt: V4ExecutionReceipt) => { receipt.resourceObservations!.stdoutLimit = { observedAt: receipt.startedAt, observedBytes: 1, limitBytes: 0 }; },
    (receipt: V4ExecutionReceipt) => { receipt.resourceObservations!.maxObservedBytes = null; },
    (receipt: V4ExecutionReceipt) => { receipt.status = "output_limit"; },
  ]) {
    await rewrite(change);
    await assert.rejects(f.service.read(id), /resource observations|identity\/hash/);
  }
  await rewrite(receipt => { delete receipt.resourceObservations; });
  const historical = (await f.service.read(id))!.attempts[0].receipt!;
  assert.equal(historical.resourceObservations, undefined);
  const raw = await fs.readFile(filename, "utf8");
  await f.service.read(id); assert.equal(await fs.readFile(filename, "utf8"), raw);
});
