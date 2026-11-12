// M5 extension of the crash and write-failure injection matrix (implementation plan section 3, "injection
// matrix extension"): upload registration, the legacy overlay append, the PDF status records and the
// Auto flag (turning it on; turning it off and the other service writes are in
// injectionMatrixM5Service.test.ts). Each write point fails once ("fail") or kills the process ("crash":
// that write and every later mutation fail); afterwards the invariants hold and a retry or a restart
// completes the work.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LegacyOverlay } from "../../src/lightweight/legacy/overlay.js";
import { PdfQueue, pdfStatusPath, type PdfStageStatus } from "../../src/lightweight/render/queue.js";
import { readFileRegistry } from "../../src/lightweight/userFiles.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { armedInjector } from "./helpers/armedInjector.js";
import { FakeCompiler, LW, startHarness, type Harness } from "./helpers/lightweightHttp.js";
import { readJson, readState, snapshotTask, tempDirectory } from "./helpers/taskFixture.js";

const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);
const upload = (text: string) => ({ fileName: "notes.txt", mediaType: "text/plain", contentBase64: Buffer.from(text).toString("base64") });

for (const mode of ["fail", "crash"] as const) {
  for (const point of [0, 1]) {
    test(`upload registration: ${mode} at write ${point} (0: the bytes, 1: the registry line) never registers a file without its bytes; a retry registers it once`, async t => {
      const inject = armedInjector(relative => relative.startsWith("uploads/") || relative === "run/files.jsonl");
      const h = await startHarness(t, { store: { beforeWrite: inject.hook } });
      const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
      const root = taskRoot(h, taskId);
      inject.arm(point, mode);
      const failed = await h.call("POST", `${LW}/tasks/${taskId}/files`, upload("first\n"));
      assert.equal(failed.status, 500, JSON.stringify(failed.body));
      assert.equal(failed.body.cause, "storage_io");
      const store = new FileRunStore(root);
      for (const file of await readFileRegistry(store)) assert.ok(await store.exists(file.path), `registered ${file.path} has its bytes`);
      assert.equal((await readFileRegistry(store)).length, 0, "nothing was registered");
      inject.disarm();
      const retried = await h.call("POST", `${LW}/tasks/${taskId}/files`, upload("second\n"));
      assert.equal(retried.status, 201);
      const registered = await readFileRegistry(store);
      assert.equal(registered.length, 1);
      assert.equal(await store.readText(registered[0].path), "second\n");
      await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
      await h.service.idle(taskId);
      const callId = (await h.call("GET", `${LW}/tasks/${taskId}`)).body.manualWait.callId as string;
      const listed = (await readJson<InputInventory>(root, callPaths(callId).inputs)).entries.filter(entry => entry.role === "user_file");
      assert.deepEqual(listed.map(entry => entry.path), [registered[0].path], "the next request lists exactly the registered file");
    });
  }
}

test("upload registration: a registry line torn by a crash is skipped, and the next registration starts on its own line", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const root = taskRoot(h, taskId);
  await fs.mkdir(path.join(root, "run"), { recursive: true });
  await fs.writeFile(path.join(root, "run/files.jsonl"), "{\"schemaVersion\":1,\"event\":\"registered\",\"fileId\":\"file-torn");
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/files`, upload("after a torn line\n"))).status, 201);
  const registered = await readFileRegistry(new FileRunStore(root));
  assert.equal(registered.length, 1);
  assert.equal(registered[0].originalName, "notes.txt");
});

for (const mode of ["fail", "crash"] as const) {
  test(`legacy overlay append: ${mode} leaves the overlay without a partial entry; the next append is read whole`, async t => {
    const root = await tempDirectory(t);
    const inject = armedInjector();
    const overlay = new LegacyOverlay(root, { store: { beforeWrite: inject.hook }, clock: () => 1 });
    await overlay.append({ schemaVersion: 1, at: 1, action: "edit", sessionIds: ["v4-aaaa"], title: "first" });
    inject.arm(0, mode);
    await assert.rejects(overlay.append({ schemaVersion: 1, at: 2, action: "archive", sessionIds: ["v4-aaaa"] }), /injected/);
    const entries = await new LegacyOverlay(root).entries();
    assert.deepEqual(entries.map(entry => entry.action), ["edit"], "the failed append left nothing behind");
    // A torn tail (a crash inside the append) is skipped and closed before the next entry.
    await fs.appendFile(path.join(root, "overlay.jsonl"), "{\"schemaVersion\":1,\"at\":3,\"action\":\"arch");
    const restarted = new LegacyOverlay(root);
    await restarted.append({ schemaVersion: 1, at: 4, action: "restore", sessionIds: ["v4-aaaa"] });
    assert.deepEqual((await restarted.entries()).map(entry => entry.action), ["edit", "restore"]);
  });
}

/** The writes of one PDF job: status (pending), reading.tex, compile.log, reading.pdf, status (final). */
const PDF_WRITES = 5;
for (const mode of ["fail", "crash"] as const) {
  for (let point = 0; point < PDF_WRITES; point++) {
    test(`PDF status: ${mode} at PDF write ${point} never touches the delivery; the stage's PDF is available after a retry or a restart`, async t => {
      const h = await startHarness(t);
      const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
      await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
      await h.service.idle(taskId);
      const root = taskRoot(h, taskId);
      const deliveryBefore = await fs.readFile(path.join(root, "stages/01-reference_intake/delivery.json"));
      const stateBefore = await readState(root);
      // A queue of its own with the injected store: regenerate the stage's PDF.
      const inject = armedInjector(relative => relative.startsWith("presentations/"));
      const queue = new PdfQueue({ compiler: new FakeCompiler().compile, store: { beforeWrite: inject.hook } });
      inject.arm(point, mode);
      queue.enqueue(root, "reference_intake", "regenerate");
      await queue.idle();
      assert.equal(queue.errors.length, 1, "the job reports its failure");
      assert.deepEqual(await fs.readFile(path.join(root, "stages/01-reference_intake/delivery.json")), deliveryBefore, "the delivery record is untouched");
      assert.deepEqual(await readState(root), stateBefore, "the run state is untouched");
      const status = await new FileRunStore(root).readJson<PdfStageStatus>(pdfStatusPath("reference_intake"));
      assert.ok(["pending", "failed", "available"].includes(status.status));
      // Retry (after a failure) or restart (after a crash): a clean queue compiles the stage again.
      const clean = new PdfQueue({ compiler: new FakeCompiler().compile });
      if (status.status === "pending") await clean.enqueueDelivered(root); else clean.enqueue(root, "reference_intake", "retry");
      await clean.idle();
      const after = await new FileRunStore(root).readJson<PdfStageStatus>(pdfStatusPath("reference_intake"));
      assert.equal(after.status, "available", JSON.stringify(after.attempts.map(attempt => [attempt.reason, attempt.status])));
      assert.ok(!after.attempts.some(attempt => attempt.status === "pending"), "no attempt is left pending");
      assert.equal(await fs.readFile(path.join(root, after.current!.pdfPath), "latin1").then(text => text.startsWith("%PDF-")), true);
      assert.equal(h.fetch.count, 1, "no model call");
    });
  }
}

for (const mode of ["fail", "crash"] as const) {
  test(`Auto flag: ${mode} while writing control.json leaves Auto off and sends nothing; after a restart Auto is off`, async t => {
    const inject = armedInjector(relative => relative === "control.json");
    const first = await startHarness(t, { engine: { store: { beforeWrite: inject.hook }, runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50 } });
    const taskId = (await first.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
    const root = taskRoot(first, taskId);
    const before = await snapshotTask(root);
    inject.arm(0, mode);
    const answer = await first.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true });
    assert.equal(answer.status, 500, JSON.stringify(answer.body));
    await first.service.idle();
    assert.equal((await readJson<{ auto: boolean }>(root, "control.json")).auto, false);
    assert.equal(first.fetch.count, 0, "nothing was scheduled or sent");
    assert.deepEqual(Object.keys(await snapshotTask(root)).sort(), Object.keys(before).sort(), "no new file");
    inject.disarm();
    await first.close();
    await first.service.forgetRuntime();
    const second = await startHarness(t, { appData: first.appData });
    assert.equal((await second.call("GET", `${LW}/tasks/${taskId}`)).body.engine.control.auto, false);
    // Turning Auto on works once the write succeeds.
    await second.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "reference_intake" });
    assert.equal((await second.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true })).status, 200);
    await second.service.idle();
    assert.equal(second.fetch.count, 1);
  });
}
