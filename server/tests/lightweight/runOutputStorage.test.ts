// Neutral storage-layout regression: no provider, Native CLI, external acquisition or research.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs, realpathSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import { LightweightService } from "../../src/lightweight/service/service.js";
import { lightweightPaths, TaskLocationConflict, TaskNotFound } from "../../src/lightweight/service/paths.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { flowFor, legacyFixture } from "./helpers/legacyApp.js";
import { FakeCompiler, LW, startHarness } from "./helpers/lightweightHttp.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { snapshotChanges, snapshotTree, tempDirectory } from "./helpers/taskFixture.js";

test("the real index→mount→service wiring supplies the trusted application root without changing standalone callers", async t => {
  const index = await fs.readFile(new URL("../../src/index.ts", import.meta.url), "utf8");
  assert.match(index, /createLightweightFlow\(\{\s*appDataRoot: path\.join\(APP_ROOT, "app-data"\), applicationRoot: APP_ROOT,/);
  const application = await tempDirectory(t);
  const legacy = await legacyFixture(t);
  const flow = flowFor(legacy, { applicationRoot: application, service: { compileScratchSweep: undefined } });
  t.after(() => flow.dispose());
  await flow.service.start();
  const created = await flow.service.tasks.create({ source: { reference: "Neutral mount fixture" } });
  assert.ok("taskId" in created);
  assert.equal(flow.service.tasks.root(created.taskId), path.join(application, "output", "runs", created.taskId));
  assert.equal(lightweightPaths(legacy.appData).tasks, path.join(legacy.appData, "lightweight", "tasks"), "standalone historical API remains explicit");
});

test("new production task keeps uploads, calls, deliveries, derived PDF and working files only in APP_ROOT/output/runs/id", async t => {
  const application = await tempDirectory(t);
  const appData = path.join(application, "app-data");
  const h = await startHarness(t, { applicationRoot: application, appData });
  const created = await h.call("POST", `${LW}/tasks`, { modelId: "route-model", source: {
    reference: "Neutral storage-layout input", files: [{ fileName: "neutral.txt", mediaType: "text/plain", contentBase64: Buffer.from("Neutral upload\n").toString("base64") }],
  } });
  assert.equal(created.status, 201, created.raw.toString());
  const id = created.body.task.taskId as string;
  const root = path.join(application, "output", "runs", id);
  assert.equal(h.service.tasks.root(id), root);
  assert.equal(await fs.stat(root).then(info => info.isDirectory()), true);
  assert.equal(await fs.stat(path.join(appData, "lightweight", "tasks", id)).catch(() => null), null);
  const advanced = await h.call("POST", `${LW}/tasks/${id}/advance`, {});
  assert.ok([200, 202].includes(advanced.status), advanced.raw.toString());
  await h.service.idle();
  const view = (await h.call("GET", `${LW}/tasks/${id}`)).body;
  assert.deepEqual(view.engine.position.delivered, ["reference_intake"]);
  assert.equal(view.runConfig.auto, false);
  assert.equal(h.fetch.count, 1, "the existing Auto-off one-stage rule is unchanged; injected fetch only");
  await h.service.tasks.store(id).writeText("working/neutral-result.csv", "x,y\n1,2\n");
  for (const directory of ["uploads", "calls", "stages", "presentations", "working", "run", "service"])
    assert.equal((await fs.stat(path.join(root, directory))).isDirectory(), true, directory);
  const download = await h.call("GET", `${LW}/tasks/${id}/files/content?path=working%2Fneutral-result.csv`);
  assert.equal(download.raw.toString(), "x,y\n1,2\n");
  const location = await h.service.fileLocation(id, "working/neutral-result.csv");
  assert.equal(location?.absolutePath, path.join(root, "working", "neutral-result.csv"));
  const attempt = view.deliveries[0].pdf.current.attemptId as string;
  assert.match((await h.service.pdfFile(id, "reference_intake", attempt, "pdf"))!.bytes.toString(), /^%PDF/);
  assert.equal((await h.service.exportArchive(id, undefined)).ok, true);
  assert.equal(await fs.stat(path.join(appData, "lightweight", "tasks", id)).catch(() => null), null, "no hidden old-root duplicate");
});

test("mixed new/old list, old file/PDF/export and startup leave old task and old staging byte-for-byte unchanged", async t => {
  const application = await tempDirectory(t);
  const appData = path.join(application, "app-data");
  const old = await startHarness(t, { appData });
  const id = (await old.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await old.call("POST", `${LW}/tasks/${id}/advance`, {});
  await old.service.idle();
  const oldView = await old.service.view(id);
  const attempt = oldView.deliveries[0].pdf!.current!.attemptId;
  const originalPdf = (await old.service.pdfFile(id, "reference_intake", attempt, "pdf"))!.bytes;
  await old.close();
  const roots = lightweightPaths(appData, application);
  const stagingName = `.lw-${randomUUID()}.linking-${randomUUID()}`;
  await fs.mkdir(path.join(roots.legacyTasks, stagingName, "run"), { recursive: true });
  await fs.writeFile(path.join(roots.legacyTasks, stagingName, "run", "link-intent.json"), JSON.stringify({ status: "pending" }));
  const newStaging = path.join(roots.tasks, `.lw-${randomUUID()}.linking-${randomUUID()}`);
  await fs.mkdir(path.join(newStaging, "run"), { recursive: true });
  await fs.writeFile(path.join(newStaging, "run", "link-intent.json"), JSON.stringify({ status: "pending" }));
  // If the new service accidentally reopens the old engine, recovery would change these real records.
  const store = new FileRunStore(path.join(roots.legacyTasks, id));
  const control = await store.readJson<Record<string, unknown>>("control.json");
  await store.writeJson("control.json", { ...control, auto: true });
  const before = await snapshotTree(roots.legacyTasks);
  const h = await startHarness(t, { applicationRoot: application, appData });
  assert.equal(await fs.stat(newStaging).catch(() => null), null, "startup still recovers incomplete staging in the new root only");
  const fresh = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const listing = await h.service.list();
  assert.deepEqual(new Set(listing.map(item => item.taskId)), new Set([id, fresh]));
  assert.equal((await h.service.view(id)).runConfig.auto, true, "read does not silently rewrite a historical Auto setting");
  assert.match((await h.service.fileForDownload(id, "run/user-goal.md"))!.absolutePath, new RegExp(id));
  assert.deepEqual((await h.service.pdfFile(id, "reference_intake", attempt, "pdf"))!.bytes, originalPdf);
  assert.equal((await h.service.exportArchive(id, undefined)).ok, true);
  await h.service.idle();
  assert.equal(h.fetch.count, 0);
  assert.equal(h.compiler.inputs.length, 0, "old PDFs are read, never automatically recompiled");
  assert.deepEqual(snapshotChanges(before, await snapshotTree(roots.legacyTasks)), []);
});

test("linked old→new children retain old/new reservations, immutable origin and new-root inherited bytes", async t => {
  const application = await tempDirectory(t);
  const appData = path.join(application, "app-data");
  const roots = lightweightPaths(appData, application);
  const origin = await LightweightEngine.createTask(roots.legacyTasks, { researchNote: "Neutral linked fixture" });
  const engine = await LightweightEngine.open(origin, { provider: new ScriptedProvider(constructedAnswer) });
  await engine.setRequestLimit(30);
  await engine.advance();
  const previous = await createLinkedRun(origin, { boundaryStageId: "reference_intake", requestLimit: 4, writingReserveRequests: 0 }, { tasksRoot: roots.legacyTasks });
  assert.ok(!("problems" in previous), JSON.stringify(previous));
  const before = await snapshotTree(roots.legacyTasks);
  const service = new LightweightService({ applicationRoot: application, appDataRoot: appData });
  t.after(() => service.dispose());
  await service.start();
  const preview = await service.linkPreview(path.basename(origin), "reference_intake");
  assert.equal(preview.ok, true);
  const first = (preview as { ok: true; value: { preview: { newRun: { requestLimit: number }; consumption: { linkedRuns: unknown[] } } } }).value.preview;
  assert.equal(first.newRun.requestLimit, 25, "30 minus the actual origin request and 4 held by the old child");
  const linked = await service.createLinked(path.basename(origin), { boundaryStageId: "reference_intake" });
  assert.equal(linked.ok, true);
  const childId = (linked as { ok: true; value: { task: { taskId: string } } }).value.task.taskId;
  const childRoot = path.join(roots.tasks, childId);
  assert.equal(service.tasks.root(childId), childRoot);
  assert.ok(await fs.stat(path.join(childRoot, "inherited")).then(info => info.isDirectory()));
  const second = await service.linkPreview(path.basename(origin), "reference_intake");
  assert.equal((second as { ok: true; value: { preview: { newRun: { requestLimit: number } } } }).value.preview.newRun.requestLimit, 0,
    "the new-root child's reservation is counted on the next preview");
  assert.deepEqual(snapshotChanges(before, await snapshotTree(roots.legacyTasks)), []);
  await fs.mkdir(path.join(roots.legacyTasks, childId));
  await assert.rejects(service.linkPreview(path.basename(origin), "reference_intake"), /exists in more than one task root; linked-run accounting was not guessed/,
    "a conflicting descendant cannot be ignored to conceal unknown spend or free a reservation");
});

test("duplicate ids refuse targeted reads/writes but startup and listing isolate the conflict and a healthy task still completes one stage", async t => {
  const application = await tempDirectory(t);
  const appData = path.join(application, "app-data");
  const roots = lightweightPaths(appData, application);
  const old = await LightweightEngine.createTask(roots.legacyTasks);
  const id = path.basename(old);
  await fs.mkdir(path.join(roots.tasks, id), { recursive: true });
  const duplicateNew = path.join(roots.tasks, id);
  const beforeOld = await snapshotTree(old), beforeNew = await snapshotTree(duplicateNew);
  const healthy = await LightweightEngine.createTask(roots.tasks, { modelId: "route-model" });
  const healthyId = path.basename(healthy);
  const h = await startHarness(t, { applicationRoot: application, appData, serviceLog: () => undefined, skipStart: true });
  const service = h.service;
  const startup = await service.start();
  assert.ok(!startup.applied.includes(id), "a conflicted task is never claimed as applied or completed");
  assert.deepEqual(new Set(await service.tasks.ids()), new Set([id, healthyId]), "discovery selects neither conflicting copy");
  assert.equal(service.serviceErrors.forTask(id).length, 1, "the conflicting id is reported once, not once per root");
  assert.equal(service.serviceErrors.forTask(id)[0].recorded, false, "no attempt to write an activity record to either conflicting copy");
  assert.deepEqual((await service.list()).map(item => item.taskId), [healthyId]);
  await assert.rejects(service.view(id), TaskLocationConflict);
  await assert.rejects(service.setRunConfig(id, { requestLimit: 100 }), TaskLocationConflict);
  await assert.rejects(service.linkPreview(id, "reference_intake"), TaskLocationConflict);
  assert.throws(() => service.tasks.root(id), TaskLocationConflict);
  assert.throws(() => service.tasks.store(id).writeText("working/forbidden.txt", "not written"), TaskLocationConflict);
  await h.call("POST", `${LW}/tasks/${healthyId}/advance`, {});
  await service.idle();
  assert.deepEqual((await service.view(healthyId)).engine.position?.delivered, ["reference_intake"]);
  assert.equal(h.fetch.count, 1, "only the healthy task used the injected offline provider");
  assert.deepEqual(snapshotChanges(beforeOld, await snapshotTree(old)), []);
  assert.deepEqual(snapshotChanges(beforeNew, await snapshotTree(duplicateNew)), []);
  await fs.rename(old, `${old}.preserved-fixture`);
  await assert.rejects(service.view(id), TaskNotFound, "the incomplete new entry is not guessed to be another task");
});

test("a new-root PDF compile failure preserves delivered body and permits the next existing one-stage operation", async t => {
  const application = await tempDirectory(t);
  const compiler = new FakeCompiler(); compiler.fail = true;
  const h = await startHarness(t, { applicationRoot: application, appData: path.join(application, "app-data"), compiler, serviceLog: () => undefined });
  const id = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${id}/advance`, {});
  await h.service.idle();
  const first = await h.service.view(id);
  assert.deepEqual(first.engine.position?.delivered, ["reference_intake"]);
  assert.notEqual(first.engine.machine.kind, "technical_pause");
  assert.equal(first.deliveries[0].pdf.current, null);
  assert.ok(first.deliveries[0].pdf.latestError, "the missing derived PDF remains explicitly reported");
  const bodyPath = first.deliveries[0].bodyPath!;
  const originalBody = await h.service.tasks.store(id).readBytes(bodyPath);
  compiler.fail = false;
  await h.call("POST", `${LW}/tasks/${id}/advance`, {});
  await h.service.idle();
  assert.deepEqual((await h.service.view(id)).engine.position?.delivered, ["reference_intake", "source_resolution_digest"]);
  assert.equal(h.fetch.count, 2);
  assert.deepEqual(await h.service.tasks.store(id).readBytes(bodyPath), originalBody, "derivation repair never rewrites generated text");
});

test("a damaged individual task entry is isolated at startup while healthy new tasks recover normally", async t => {
  const application = await tempDirectory(t);
  const appData = path.join(application, "app-data");
  const roots = lightweightPaths(appData, application);
  const healthy = await LightweightEngine.createTask(roots.tasks);
  const healthyId = path.basename(healthy);
  const healthyStore = new FileRunStore(healthy);
  await healthyStore.writeJson("control.json", { ...await healthyStore.readJson<Record<string, unknown>>("control.json"), auto: true });
  const badId = `lw-${randomUUID()}`;
  await fs.writeFile(path.join(roots.tasks, badId), "Not a task directory");
  const service = new LightweightService({ applicationRoot: application, appDataRoot: appData, serviceLog: () => undefined });
  t.after(() => service.dispose());
  await service.start();
  assert.equal((await service.view(healthyId)).runConfig.auto, false, "the healthy task receives the existing restart recovery");
  assert.equal(await fs.readFile(path.join(roots.tasks, badId), "utf8"), "Not a task directory");
  assert.equal(service.serviceErrors.forTask(badId).length, 1);
  assert.equal(service.serviceErrors.forTask(badId)[0].recorded, false, "no attempted write through the invalid entry");
  assert.throws(() => service.tasks.root(badId), /ordinary directory/, "explicit access still refuses the invalid task boundary");
});

test("an authorized application junction is canonicalized, but output/run/task and task-file escapes are refused", async t => {
  const parent = await tempDirectory(t);
  const physical = path.join(parent, "physical");
  const alias = path.join(parent, "alias");
  const outside = path.join(parent, "outside");
  await fs.mkdir(physical); await fs.mkdir(outside);
  try { await fs.symlink(physical, alias, process.platform === "win32" ? "junction" : "dir"); }
  catch (error) { if (["EPERM", "ENOTSUP", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) { t.skip("Directory-link creation unavailable on this host"); return; } throw error; }
  const legacy = await legacyFixture(t);
  const flow = flowFor({ ...legacy, appData: path.join(alias, "app-data") }, { applicationRoot: alias, service: { compileScratchSweep: undefined } });
  t.after(() => flow.dispose());
  await flow.service.start();
  assert.equal(flow.overlay.root, path.join(realpathSync.native(physical), "app-data", "lightweight", "legacy"), "mount shared stores use the authorized real application root too");
  const mounted = await flow.service.tasks.create({});
  assert.ok("taskId" in mounted);
  assert.equal((await flow.service.setRunConfig(mounted.taskId, { modelLimits: { "neutral-model": { inputTokens: 1000 } } })).ok, true);
  assert.deepEqual((await flow.service.readModelLimits() as { models: unknown }).models, { "neutral-model": { inputTokens: 1000 } }, "actual shared-settings write/read through the mapped mount");
  assert.equal((await fs.stat(path.join(physical, "app-data", "lightweight", "model-limits.json"))).isFile(), true);
  const service = new LightweightService({ applicationRoot: alias, appDataRoot: path.join(alias, "app-data") });
  t.after(() => service.dispose());
  assert.equal(service.paths.tasks, path.join(realpathSync.native(physical), "output", "runs"));
  await service.start();
  const created = await service.tasks.create({});
  assert.ok("taskId" in created);
  await fs.symlink(outside, path.join(service.paths.tasks, `lw-${randomUUID()}`), process.platform === "win32" ? "junction" : "dir");
  const linkedId = (await fs.readdir(service.paths.tasks)).find(name => name !== created.taskId && name !== mounted.taskId)!;
  assert.throws(() => service.tasks.root(linkedId), /ordinary directory/);
  await assert.rejects(service.tasks.store(created.taskId).readText("../outside"), /relative|Invalid task-relative/);
  const escapedFile = path.join(outside, "outside.txt");
  await fs.writeFile(escapedFile, "Do not expose");
  try {
    await fs.symlink(escapedFile, path.join(service.tasks.root(created.taskId), "linked.txt"), "file");
    await assert.rejects(service.tasks.store(created.taskId).readText("linked.txt"), /links|junctions/i);
  } catch (error) {
    if (!["EPERM", "ENOTSUP", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    t.diagnostic("File-symlink creation unavailable; existing directory-junction escape checks were executed.");
  }
  const redirected = path.join(parent, "redirected");
  await fs.mkdir(redirected);
  await fs.symlink(outside, path.join(redirected, "output"), process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => lightweightPaths(path.join(redirected, "app-data"), redirected), /ordinary directory/);
  const redirectedRuns = path.join(parent, "redirected-runs");
  await fs.mkdir(path.join(redirectedRuns, "output"), { recursive: true });
  await fs.symlink(outside, path.join(redirectedRuns, "output", "runs"), process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => lightweightPaths(path.join(redirectedRuns, "app-data"), redirectedRuns), /ordinary directory/);
  const blocked = path.join(parent, "blocked-root");
  await fs.mkdir(path.join(blocked, "output"), { recursive: true });
  await fs.writeFile(path.join(blocked, "output", "runs"), "A file is not a task root");
  assert.throws(() => lightweightPaths(path.join(blocked, "app-data"), blocked), /ordinary directory/,
    "an unusable primary root cannot silently fall back to historical storage");
  assert.deepEqual(await fs.readdir(outside), ["outside.txt"], "no task was created in the redirected output");
});
