// M5 file routes over HTTP: an upload is kept byte for byte and registered as user-provided, and the next
// request offers it (M7: in full at level two in stages 01-03, a task source file; M5 listed it at level three by
// path); deleting marks it no longer used and keeps the original; files open
// with their exact bytes; Copy Path gives a verified path inside the task directory.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import type { InputInventory } from "../../src/lightweight/calls.js";
import { LW, startHarness, type Harness } from "./helpers/lightweightHttp.js";
import { shortNameOf } from "./helpers/shortNames.js";
import { readJson, readJsonLines, snapshotChanges, snapshotTask } from "./helpers/taskFixture.js";

const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);
const upload = (name: string, text: string) => ({ fileName: name, mediaType: "text/plain", contentBase64: Buffer.from(text).toString("base64") });

async function waitingCall(h: Harness, taskId: string): Promise<string> {
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.deepEqual(view.engine.machine, { kind: "executing", activity: "awaiting_manual" });
  return view.manualWait.callId as string;
}

test("FP-S01 an upload is registered as user-provided and offered with the next request (M7: in full at level two in the Source stages 01-03, a task source file)", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const added = await h.call("POST", `${LW}/tasks/${taskId}/files`, upload("data notes.txt", "user supplied notes\n"));
  assert.equal(added.status, 201, JSON.stringify(added.body));
  const file = added.body.file;
  assert.deepEqual([file.origin, file.requestedBy, file.status, file.originalName], ["user_provided", "user", "in_use", "data notes.txt"]);
  assert.match(file.path, /^uploads\/file-[0-9a-f-]{36}\/data notes\.txt$/);
  const root = taskRoot(h, taskId);
  assert.equal(await fs.readFile(path.join(root, file.path), "utf8"), "user supplied notes\n");
  const callId = await waitingCall(h, taskId);
  const inventory = await readJson<InputInventory>(root, callPaths(callId).inputs);
  const entry = inventory.entries.find(item => item.path === file.path);
  assert.ok(entry, "the upload is in the request's input inventory");
  // M7 (M4 decision 2): Reference Intake names the task source files at level two, so the upload goes complete.
  assert.deepEqual([entry!.role, entry!.level, entry!.delivery, entry!.bytes], ["user_file", 2, "provided", 20]);
  const request = await fs.readFile(path.join(root, callPaths(callId).request), "utf8");
  assert.ok(request.includes(file.path), "the request names the file's path");
  assert.match(request, /User-provided file "data notes\.txt"/);
  assert.ok(request.includes("user supplied notes\n"), "and carries its text");
  assert.equal(h.fetch.count, 0);
});

test("FP-S04 delete marks a file no longer used, keeps its bytes, and the next request no longer lists it", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const kept = (await h.call("POST", `${LW}/tasks/${taskId}/files`, upload("kept.txt", "kept\n"))).body.file;
  const dropped = (await h.call("POST", `${LW}/tasks/${taskId}/files`, upload("dropped.txt", "dropped\n"))).body.file;
  const root = taskRoot(h, taskId);
  const first = await waitingCall(h, taskId);
  const firstInputs = (await readJson<InputInventory>(root, callPaths(first).inputs)).entries.map(item => item.path);
  assert.ok(firstInputs.includes(kept.path) && firstInputs.includes(dropped.path));
  const removed = await h.call("DELETE", `${LW}/tasks/${taskId}/files/${dropped.fileId}`);
  assert.equal(removed.status, 200);
  assert.deepEqual([removed.body.file.status, typeof removed.body.file.unusedAt], ["unused", "string"]);
  assert.equal(await fs.readFile(path.join(root, dropped.path), "utf8"), "dropped\n", "the original stays");
  assert.equal((await h.call("DELETE", `${LW}/tasks/${taskId}/files/file-00000000-0000-4000-8000-000000000000`)).status, 404);
  await h.call("POST", `${LW}/tasks/${taskId}/manual-response`, { callId: first, text: "# Reference Intake\n\nManual delivery.\n" });
  await h.service.idle(taskId);
  const second = await waitingCall(h, taskId);
  assert.notEqual(second, first);
  const secondInputs = (await readJson<InputInventory>(root, callPaths(second).inputs)).entries.map(item => item.path);
  assert.ok(secondInputs.includes(kept.path), "a file in use is still listed");
  assert.ok(!secondInputs.includes(dropped.path), "a file no longer used is not listed");
  const registry = await readJsonLines<{ event: string; fileId: string }>(root, "run/files.jsonl");
  assert.deepEqual(registry.map(line => [line.event, line.fileId]), [["registered", kept.fileId], ["registered", dropped.fileId], ["unused", dropped.fileId]]);
});

test("FP-S03 a listed file opens with its exact bytes; Copy Path returns a verified path inside the task; paths outside are not served", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff, 0x10, 0x0a]);
  const file = (await h.call("POST", `${LW}/tasks/${taskId}/files`, { fileName: "paper.pdf", mediaType: "application/pdf", contentBase64: bytes.toString("base64") })).body.file;
  const opened = await h.call("GET", `${LW}/tasks/${taskId}/files/content?path=${encodeURIComponent(file.path)}`);
  assert.equal(opened.status, 200);
  assert.deepEqual(opened.raw, bytes);
  assert.equal(opened.headers.get("content-type"), "application/pdf");
  const location = (await h.call("GET", `${LW}/tasks/${taskId}/files/location?path=${encodeURIComponent(file.path)}`)).body;
  assert.equal(location.absolutePath, path.join(taskRoot(h, taskId), ...file.path.split("/")));
  for (const outside of ["../../model-limits.json", "..%2Ftask.json", "C:/Windows/win.ini", ".engine-lock", "uploads"])
    assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/files/content?path=${outside}`)).status, 404, outside);
  const listing = (await h.call("GET", `${LW}/tasks/${taskId}/files`)).body;
  assert.deepEqual(listing.userFiles.map((item: { fileId: string }) => item.fileId), [file.fileId]);
});

test("FP-S03 lock and temporary files of the store are never served or located, whatever the case of their names; a task file whose name only looks like one is served, as the tools read it (M7 review)", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const root = taskRoot(h, taskId);
  // What the store leaves while it works (file-handoff.md section 1): the task lock, its temporary file and recovery claim at the task
  // root, and an atomic write's temporary file (.<name>.<uuid>.tmp) in any directory.
  const uuid = "0f1e2d3c-4b5a-4968-8778-a6b5c4d3e2f1";
  await fs.writeFile(path.join(root, ".engine-lock"), "{\"pid\":4242,\"nonce\":\"lock-nonce\"}");
  await fs.writeFile(path.join(root, `.engine-lock.${uuid}.tmp`), "{\"pid\":4242,\"nonce\":\"lock-nonce\"}");
  await fs.writeFile(path.join(root, ".engine-lock-recover-x"), "{\"pid\":4242,\"nonce\":\"lock-nonce\"}");
  await fs.writeFile(path.join(root, `run/.state.json.${uuid}.tmp`), "partial temporary bytes");
  for (const name of [".engine-lock", ".ENGINE-LOCK", ".Engine-Lock", `.engine-lock.${uuid}.tmp`, ".engine-lock-recover-x", `run/.state.json.${uuid}.tmp`, `run/.state.json.${uuid.toUpperCase()}.TMP`, `RUN/.STATE.JSON.${uuid}.Tmp`]) {
    for (const route of ["content", "location"]) {
      const answer = await h.call("GET", `${LW}/tasks/${taskId}/files/${route}?path=${encodeURIComponent(name)}`);
      assert.equal(answer.status, 404, `${route} ${name}`);
      const text = answer.raw.toString("utf8");
      assert.ok(!text.includes("lock-nonce") && !text.includes("partial temporary"), `${route} ${name} serves nothing of it`);
    }
  }
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/files/content?path=run%2Fuser-goal.md`)).status, 200, "an ordinary file is still served");
  // Uploads named like engine files (M7 review): registered, listed and read by the tools, so opened in the page as well.
  for (const fileName of [".engine-lock-notes.txt", "draft.tmp", `.notes.${uuid}.tmp`]) {
    const file = (await h.call("POST", `${LW}/tasks/${taskId}/files`, { fileName, mediaType: "text/plain", contentBase64: Buffer.from(`user bytes of ${fileName}`).toString("base64") })).body.file;
    const opened = await h.call("GET", `${LW}/tasks/${taskId}/files/content?path=${encodeURIComponent(file.path)}`);
    assert.equal(opened.status, 200, `${fileName} stored as ${file.path} is served`);
    assert.equal(opened.raw.toString("utf8"), `user bytes of ${fileName}`);
    assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/files/location?path=${encodeURIComponent(file.path)}`)).status, 200, `${file.path} is located`);
  }
});

// Post-M8 sweep review (M7-14): taskFileLocation compares the real, long names on disk (realpath.native), so a short 8.3 name of
// the lock or of a temporary file, which the name check cannot tell from any other name, is neither served nor located. Skipped
// where the volume of the temporary directory gives these files no short names (there is then no such alias).
test("FP-S03 post-M8 sweep review (M7-14): the short 8.3 names of the lock and of a temporary file are neither served nor located (skipped where the volume gives none)", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const root = taskRoot(h, taskId);
  const temporaryName = ".state.json.0f1e2d3c-4b5a-4968-8778-a6b5c4d3e2f1.tmp";
  await fs.writeFile(path.join(root, ".engine-lock-recover-x"), "{\"pid\":4242,\"nonce\":\"lock-nonce\"}");
  await fs.writeFile(path.join(root, "run", temporaryName), "partial temporary bytes");
  const lock = shortNameOf(root, ".engine-lock-recover-x");
  const temporary = shortNameOf(path.join(root, "run"), temporaryName);
  if (!lock || !temporary) { t.skip(`the volume of the temporary directory gives these files no short 8.3 names (lock: ${lock}, temporary: ${temporary})`); return; }
  for (const alias of [lock, lock.toLowerCase(), `run/${temporary}`, `RUN/${temporary.toLowerCase()}`]) {
    for (const route of ["content", "location"]) {
      const answer = await h.call("GET", `${LW}/tasks/${taskId}/files/${route}?path=${encodeURIComponent(alias)}`);
      assert.equal(answer.status, 404, `${route} ${alias}`);
      const text = answer.raw.toString("utf8");
      assert.ok(!text.includes("lock-nonce") && !text.includes("partial temporary") && !text.includes(root), `${route} ${alias} serves and locates nothing of it`);
    }
    assert.equal(await h.service.tasks.taskFileLocation(taskId, alias), null, `taskFileLocation ${alias}`);
  }
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/files/content?path=run%2Fuser-goal.md`)).status, 200, "an ordinary file is still served");
});

test("FP-S03 a task file is streamed with its length and never read whole into memory; an empty file is served empty", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const root = taskRoot(h, taskId);
  const bytes = Buffer.alloc(3 * 1024 * 1024 + 17);
  for (let index = 0; index < bytes.length; index++) bytes[index] = (index * 7919 + (index >> 13)) & 0xff;
  await fs.mkdir(path.join(root, "working"), { recursive: true });
  await fs.writeFile(path.join(root, "working/program-output.bin"), bytes);
  await fs.writeFile(path.join(root, "working/empty.txt"), "");
  // Every whole-file read of the process during the requests is seen (the store reads through fs.promises.readFile).
  const whole: string[] = [];
  const readFile = fs.readFile;
  fs.readFile = (async (...args: Parameters<typeof fs.readFile>) => { whole.push(String(args[0])); return readFile(...args); }) as typeof fs.readFile;
  let answer, empty;
  try {
    answer = await h.call("GET", `${LW}/tasks/${taskId}/files/content?path=working%2Fprogram-output.bin`);
    empty = await h.call("GET", `${LW}/tasks/${taskId}/files/content?path=working%2Fempty.txt`);
  } finally { fs.readFile = readFile; }
  assert.equal(answer.status, 200);
  assert.ok(answer.raw.equals(bytes), "the exact bytes");
  assert.equal(answer.headers.get("content-length"), String(bytes.length));
  assert.equal(answer.headers.get("content-type"), "application/octet-stream");
  assert.deepEqual(whole.filter(file => /program-output\.bin$/.test(file)), [], "the file was streamed, not read whole");
  assert.equal(empty.status, 200);
  assert.equal(empty.raw.length, 0);
  assert.equal(empty.headers.get("content-length"), "0");
});

test("an upload that cannot be used is rejected through the registry and writes no file", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const root = taskRoot(h, taskId);
  const before = await snapshotTask(root);
  for (const body of [{ fileName: "", contentBase64: "YQ==" }, { fileName: "x.txt", contentBase64: "" }, { fileName: "x.txt", contentBase64: "@@@@" }, { fileName: "x.txt" }]) {
    const answer = await h.call("POST", `${LW}/tasks/${taskId}/files`, body);
    assert.equal(answer.status, 409, JSON.stringify(body));
    assert.equal(answer.body.rejection.checkId, "operation-input-invalid");
  }
  assert.deepEqual(snapshotChanges(before, await snapshotTask(root)), ["run/events.jsonl"], "only the rejections were recorded");
});
