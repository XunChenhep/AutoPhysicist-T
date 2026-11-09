// Neutral local fixtures only. The actual backend creates idle tasks; no provider, Native, scientific answer or listener is started.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { LightweightService } from "../../../server/src/lightweight/service/service.ts";
import { lightweightPaths } from "../../../server/src/lightweight/service/paths.ts";
import { BACKEND_RELEASE_CONTRACT } from "../../../server/src/services/releaseContract.ts";
import { instanceForTasksRoot, preparedTaskRoot, preparedTasksRoot, REPOSITORY, sha256 } from "../../lightweight/blind/common.mjs";
import { deployedTasksRoot, verifyFirstCall, declareLimit } from "../../lightweight/blind/prepare-run.mjs";
import { initRun, beginEpoch, loadRun } from "../../lightweight/blind/run.mjs";
import { control } from "../../lightweight/blind/control.mjs";

const id = "lw-00000000-0000-4000-8000-000000000001";
const oldRelative = "app-data/lightweight/tasks", newRelative = "output/runs";
async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-run-output-consumer-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
async function snapshot(directory) {
  const files = [];
  for (const item of await fs.readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, item.name);
    if (item.isDirectory()) for (const file of await snapshot(absolute)) files.push([`${item.name}/${file[0]}`, file[1]]);
    else files.push([item.name, sha256(await fs.readFile(absolute))]);
  }
  return files.sort((a, b) => a[0].localeCompare(b[0]));
}
async function preparedFixture(t, current) {
  const root = await temporary(t), target = path.join(root, "instance"), appDataRoot = path.join(target, "app-data");
  await fs.mkdir(target);
  const options = { appDataRoot, ...(current ? { applicationRoot: target } : {}), serviceLog: () => {} };
  const service = new LightweightService(options);
  t.after(async () => { await service.idle(); service.dispose(); });
  await service.start();
  const created = await service.create({ title: "Neutral task-root fixture", source: { reference: "neutral local storage record" } });
  assert.equal(created.ok, true);
  const taskId = created.value.task.taskId, run = path.join(root, "blind"), tasksRoot = service.paths.tasks;
  const config = await initRun(run, { relayRuntime: path.join(target, "app-data/live-api/blind-relay"), relayOrigin: null,
    relayModel: "neutral-unused-model", tasksRoot, transcriptRoots: [path.join(root, "transcripts")], rotation: 5 });
  await beginEpoch(run, { label: "neutral-root-consumer" });
  const prepared = { schemaVersion: "lightweight-blind-prepare-v1", target, blindRun: run,
    ports: { frontend: 5177, backend: 8791, relay: 9806 }, fingerprint: { current: BACKEND_RELEASE_CONTRACT.fingerprint },
    run: { dir: run, config } };
  await fs.mkdir(path.join(target, ".lightweight-instance"));
  const file = path.join(target, ".lightweight-instance/blind-prepare-record.json");
  await fs.writeFile(file, JSON.stringify(prepared));
  return { root, target, service, tasksRoot, taskId, run, prepared, preparedFile: file };
}

test("application task producer -> recorded run -> load/control consumer uses both exact layouts without migrating history", async t => {
  for (const current of [false, true]) {
    const f = await preparedFixture(t, current), relative = current ? newRelative : oldRelative;
    assert.equal(f.tasksRoot, path.join(f.target, relative));
    assert.deepEqual(instanceForTasksRoot(f.tasksRoot), { target: f.target, tasksRoot: f.tasksRoot, relative });
    assert.equal(preparedTasksRoot(f.prepared), f.tasksRoot);
    assert.equal(preparedTaskRoot(f.prepared, f.taskId), f.service.tasks.root(f.taskId));
    const originalRun = await fs.readFile(path.join(f.run, "run.json"));
    assert.equal((await loadRun(f.run)).config.tasksRoot, f.tasksRoot);
    // An injected HTTP transport delegates the actual action to the actual backend; it cannot answer an external URL.
    const calls = [];
    const fetchImpl = async (url, options) => {
      const parsed = new URL(url); assert.equal(parsed.origin, "http://127.0.0.1:8791"); calls.push(parsed.pathname);
      if (parsed.pathname === "/api/health") return new Response(JSON.stringify({ status: "ready", projectRoot: f.target,
        releaseContract: { fingerprint: BACKEND_RELEASE_CONTRACT.fingerprint } }));
      assert.equal(parsed.pathname, `/api/v4/lightweight/tasks/${f.taskId}/pause`); assert.equal(options.method, "POST");
      const answer = await f.service.pause(f.taskId);
      return new Response(JSON.stringify(answer.ok ? answer.value : answer.body), { status: answer.ok ? answer.status ?? 200 : answer.status });
    };
    const recorded = await control({ run: f.run, action: "pause", task: f.taskId, note: "neutral producer-consumer fixture" }, { fetchImpl });
    assert.equal(recorded.control.accepted, true);
    assert.equal(recorded.control.operatorEvents.length, 1, "the real backend event was reconciled, not a prepared DTO");
    assert.equal((await f.service.view(f.taskId)).engine.machine.reason, "user_paused");
    assert.equal((await loadRun(f.run)).operatorInputs.length, 1);
    assert.deepEqual(await fs.readFile(path.join(f.run, "run.json")), originalRun, "the original root identity is never rewritten");
    assert.equal(calls.length, 2); assert.equal((await f.service.view(f.taskId)).engine.openCall, null);
    assert.equal(await fs.lstat(path.join(f.target, current ? oldRelative : newRelative, f.taskId)).then(() => true, () => false), false);
  }
});

test("fresh preparation reads the actual exported backend path producer; old producer and unsupported roots remain distinct", async t => {
  const root = await temporary(t);
  for (const current of [false, true]) {
    const target = path.join(root, current ? "current" : "historical"), directory = path.join(target, "server/dist/lightweight/service");
    await fs.mkdir(directory, { recursive: true }); await fs.writeFile(path.join(target, "package.json"), '{"type":"module"}');
    // Current fixture re-exports the actual backend source function under the deployment module's normal name.
    // The older fixture preserves the original single-argument producer contract. Neither duplicates current path logic.
    const source = current ? `export { lightweightPaths } from ${JSON.stringify(pathToFileURL(path.join(REPOSITORY, "server/src/lightweight/service/paths.ts")).href)};\n`
      : 'import path from "node:path"; export const lightweightPaths = appDataRoot => ({ tasks: path.join(appDataRoot, "lightweight", "tasks") });\n';
    await fs.writeFile(path.join(directory, "paths.js"), source);
    const produced = await deployedTasksRoot(target);
    assert.equal(produced, lightweightPaths(path.join(target, "app-data"), current ? target : undefined).tasks);
    assert.equal(preparedTasksRoot({ target, run: { config: { tasksRoot: produced } } }), produced);
  }
  const missing = path.join(root, "missing"); await fs.mkdir(missing);
  await assert.rejects(deployedTasksRoot(missing), { code: "ERR_MODULE_NOT_FOUND" }, "a missing exported producer is not guessed");
});

test("malformed, cross-instance, traversal and conflicting explicit roots never fall back to historical storage", async t => {
  const root = await temporary(t), target = path.join(root, "instance");
  await fs.mkdir(target);
  assert.equal(preparedTasksRoot({ target }), path.join(target, oldRelative), "historical no-config records retain their original layout");
  for (const tasksRoot of [null, "output/runs", path.join(target, "tasks"), path.join(root, "other/output/runs"), path.join(target, "output/other")])
    assert.throws(() => preparedTasksRoot({ target, run: { config: { tasksRoot } } }), { code: "INSTANCE_UNKNOWN" });
  for (const run of [null, [], "malformed", { config: null }, { config: [] }, { config: { tasksRoot: undefined } }])
    assert.throws(() => preparedTasksRoot({ target, run }), { code: "INSTANCE_UNKNOWN" });
  for (const taskId of ["../outside", `${id}/../other`, "lw-not-a-uuid", `lw-${"-".repeat(36)}`, "C:/other"])
    assert.throws(() => preparedTaskRoot({ target }, taskId), { code: "INVALID_OPTION" });
  const f = await preparedFixture(t, true), raw = await fs.readFile(path.join(f.run, "run.json"));
  await fs.writeFile(f.preparedFile, JSON.stringify({ ...f.prepared, run: { config: { ...f.prepared.run.config, tasksRoot: path.join(f.target, oldRelative) } } }));
  let sent = 0;
  await assert.rejects(control({ run: f.run, action: "boundary", task: f.taskId, stage: "reference_intake", note: "mismatched root is not this run" },
    { fetchImpl: async () => { sent++; throw new Error("must not send"); } }), { code: "INSTANCE_UNKNOWN" });
  assert.equal(sent, 0); assert.deepEqual(await fs.readFile(path.join(f.run, "run.json")), raw);
});

test("real directory junctions and duplicate task identities are refused before selecting task bytes", async t => {
  const root = await temporary(t);
  for (const leaf of ["runs", id]) {
    const target = path.join(root, `junction-${leaf === "runs" ? "root" : "task"}`), outside = path.join(root, `outside-${leaf}`);
    const tasksRoot = path.join(target, newRelative), link = leaf === "runs" ? tasksRoot : path.join(tasksRoot, id);
    await fs.mkdir(path.dirname(link), { recursive: true }); await fs.mkdir(outside);
    await fs.writeFile(path.join(outside, "retained.txt"), "Neutral retained evidence.\n");
    await fs.symlink(outside, link, process.platform === "win32" ? "junction" : "dir");
    const before = await snapshot(outside);
    assert.throws(() => preparedTaskRoot({ target, run: { config: { tasksRoot } } }, id), { code: "INSTANCE_UNKNOWN" });
    assert.deepEqual(await snapshot(outside), before, "an alias is not a new storage location and its target is untouched");
  }
  const target = path.join(root, "duplicate"), tasksRoot = path.join(target, newRelative), oldTask = path.join(target, oldRelative, id);
  await fs.mkdir(path.join(tasksRoot, id), { recursive: true }); await fs.mkdir(oldTask, { recursive: true });
  await fs.writeFile(path.join(oldTask, "retained.txt"), "Neutral old task must not be masked.\n");
  const before = await snapshot(oldTask);
  assert.throws(() => preparedTaskRoot({ target, run: { config: { tasksRoot } } }, id), { code: "INSTANCE_UNKNOWN" });
  assert.deepEqual(await snapshot(oldTask), before);
});

test("new-root first-call and configuration consumers locate their actual recorded task, never an old-root copy", async t => {
  const f = await preparedFixture(t, true), baseline = await snapshot(f.service.tasks.root(f.taskId));
  await assert.rejects(verifyFirstCall({ target: f.target, task: f.taskId }), { code: "ENOENT" }, "the fresh actual task has no calls directory, not a missing old task");
  await fs.mkdir(path.join(f.service.tasks.root(f.taskId), "calls"));
  await assert.rejects(verifyFirstCall({ target: f.target, task: f.taskId }), { code: "NO_CALL" });
  await fs.mkdir(path.join(f.run, "deployment"));
  await fs.writeFile(path.join(f.run, "deployment/verify-instance-neutral.json"), JSON.stringify({ passed: true, verifiedAt: new Date().toISOString() }));
  let sends = 0;
  await assert.rejects(declareLimit({ target: f.target, task: f.taskId, "input-tokens": "1000" }, { fetchImpl: async () => { sends++; throw new Error("neutral offline health failure"); } }),
    { code: "BACKEND_UNREACHABLE" }, "the current task passed the on-disk lookup before the refused health read; no config write");
  assert.equal(sends, 1);
  assert.deepEqual(await snapshot(f.service.tasks.root(f.taskId)), baseline, "no source, result or control file changed");
});

test("historical minimal prepare records keep CLI-target old-root reads without rewriting metadata or guessing explicit identities", async t => {
  const f = await preparedFixture(t, false);
  const minimal = Buffer.from(JSON.stringify({ blindRun: f.run }));
  await fs.writeFile(f.preparedFile, minimal);
  await fs.mkdir(path.join(f.service.tasks.root(f.taskId), "calls"));
  await assert.rejects(verifyFirstCall({ target: f.target, task: f.taskId }), { code: "NO_CALL" });
  // declare-limit's complete old-shaped record needs the original ports; it must reach health only after the real old task lookup.
  const legacy = Buffer.from(JSON.stringify({ blindRun: f.run, ports: f.prepared.ports, fingerprint: f.prepared.fingerprint }));
  await fs.writeFile(f.preparedFile, legacy);
  await fs.mkdir(path.join(f.run, "deployment"));
  await fs.writeFile(path.join(f.run, "deployment/verify-instance-neutral.json"), JSON.stringify({ passed: true, verifiedAt: new Date().toISOString() }));
  let sends = 0;
  await assert.rejects(declareLimit({ target: f.target, task: f.taskId, "input-tokens": "1000" }, { fetchImpl: async () => { sends++; throw new Error("neutral offline health failure"); } }),
    { code: "BACKEND_UNREACHABLE" });
  assert.equal(sends, 1); assert.deepEqual(await fs.readFile(f.preparedFile), legacy, "no normalized target was written to the historical record");
  for (const replacement of [
    { ...f.prepared, target: path.join(f.root, "other") },
    { ...f.prepared, target: null },
    { blindRun: f.run, run: { config: { tasksRoot: f.tasksRoot } } },
    { blindRun: f.run, run: null },
    { blindRun: f.run, run: [] },
    { blindRun: f.run, run: { config: {} } },
    { blindRun: f.run, target: f.target, run: { config: null } },
  ]) {
    const before = Buffer.from(JSON.stringify(replacement)); await fs.writeFile(f.preparedFile, before);
    await assert.rejects(verifyFirstCall({ target: f.target, task: f.taskId }), { code: "INSTANCE_UNKNOWN" });
    await assert.rejects(declareLimit({ target: f.target, task: f.taskId, "input-tokens": "1000" }, { fetchImpl: async () => { sends++; throw new Error("must not send"); } }),
      { code: "INSTANCE_UNKNOWN" });
    assert.deepEqual(await fs.readFile(f.preparedFile), before);
  }
  assert.equal(sends, 1, "explicit identity failures never issue even a health request");
});

test("well-formed historical configs without a task-root field keep exact-target legacy reads and their original bytes", async t => {
  const f = await preparedFixture(t, false);
  await fs.mkdir(path.join(f.service.tasks.root(f.taskId), "calls"));
  await fs.mkdir(path.join(f.run, "deployment"));
  await fs.writeFile(path.join(f.run, "deployment/verify-instance-neutral.json"), JSON.stringify({ passed: true, verifiedAt: new Date().toISOString() }));
  const taskBefore = await snapshot(f.service.tasks.root(f.taskId));
  for (const config of [{}, { programToolSelftest: true, stopGates: { contamination: true, acceptanceLost: true } }]) {
    const historical = { target: f.target, blindRun: f.run, ports: f.prepared.ports, fingerprint: f.prepared.fingerprint, run: { dir: f.run, config } };
    const original = Buffer.from(JSON.stringify(historical)); await fs.writeFile(f.preparedFile, original);
    assert.equal(preparedTasksRoot(historical), f.tasksRoot);
    assert.equal(preparedTaskRoot(historical, f.taskId), f.service.tasks.root(f.taskId));
    await assert.rejects(verifyFirstCall({ target: f.target, task: f.taskId }), { code: "NO_CALL" });
    let sends = 0;
    await assert.rejects(declareLimit({ target: f.target, task: f.taskId, "input-tokens": "1000" }, { fetchImpl: async () => { sends++; throw new Error("neutral offline health failure"); } }),
      { code: "BACKEND_UNREACHABLE" });
    assert.equal(sends, 1); assert.deepEqual(await fs.readFile(f.preparedFile), original);
    assert.deepEqual(await snapshot(f.service.tasks.root(f.taskId)), taskBefore);
  }
});
