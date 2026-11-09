// FileRunStore port (from v5 server/src/v5/store.ts) with the lightweight state validation.
import assert from "node:assert/strict";
import fsCallbacks, { promises as fs, type BigIntStats } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { readRunRecords } from "../../src/lightweight/events.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError, TaskBusyError } from "../../src/lightweight/store.js";
import type { RunState } from "../../src/lightweight/types.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const ids = LIGHTWEIGHT_STAGES.map(stage => stage.id);

async function fixture(t: TestContext) {
  const directory = await tempDirectory(t);
  const root = path.join(directory, "lw-task");
  return { directory, root, store: new FileRunStore(root) };
}

test("every file operation rejects absolute paths, traversal, ambiguous Windows names and link or junction escapes", async t => {
  const { directory, root, store } = await fixture(t);
  await store.writeText("run/current-research.md", "note");
  for (const invalid of ["../outside", "stages/../../outside", "C:\\outside", "C:outside", "/outside", "\\\\host\\share\\x", "run.json:stream", ".. /outside", "stages//body.md", "NUL", "file. ", ""]) {
    await assert.rejects(store.writeText(invalid, "bad"), /path|Path/);
    await assert.rejects(store.readText(invalid), /path|Path/);
    await assert.rejects(store.exists(invalid), /path|Path/);
    await assert.rejects(store.appendLine(invalid || "x/../y", "bad"), /path|Path/);
  }
  const outside = path.join(directory, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "secret.txt"), "Outside original");
  await fs.symlink(outside, path.join(root, "linked"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(store.readText("linked/secret.txt"), /Symbolic links and junctions/);
  await assert.rejects(store.writeText("linked/secret.txt", "changed"), /Symbolic links and junctions/);
  await assert.rejects(store.appendLine("linked/secret.txt", "changed"), /Symbolic links and junctions/);
  await assert.rejects(store.list("linked"), /Symbolic links and junctions/);
  assert.equal(await fs.readFile(path.join(outside, "secret.txt"), "utf8"), "Outside original");
  await assert.rejects(store.writeText(".engine-lock", "bad"), /reserved/);
});

test("the path check reports the first offending component in order: a file used as a directory before the error beneath it, a junction before what lies behind it; missing components are allowed", async t => {
  const { directory, root, store } = await fixture(t);
  await store.writeText("run/current-research.md", "note");
  await store.writeText("plain.txt", "a file");
  // A file used as a directory: the component itself is reported, not the error of the path beneath it.
  await assert.rejects(store.readText("plain.txt/child.md"), (error: unknown) => error instanceof StorageIoError && /A task path parent is not a directory/.test(error.message));
  await assert.rejects(store.writeText("plain.txt/child.md", "x"), /A task path parent is not a directory/);
  await assert.rejects(store.exists("plain.txt/child.md"), /A task path parent is not a directory/);
  // A junction whose target holds a file used as a directory: the junction is reported (it comes first).
  const outside = path.join(directory, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "file.txt"), "outside");
  await fs.symlink(outside, path.join(root, "linked"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(store.readText("linked/file.txt/child.md"), /Symbolic links and junctions/);
  await assert.rejects(store.exists("linked/missing/deeper.md"), /Symbolic links and junctions/);
  // Missing components below real directories are allowed (a file still to be created).
  assert.equal(await store.exists("run/missing/deeper.md"), false);
  await store.writeText("run/missing/deeper.md", "created");
  assert.equal(await store.readText("run/missing/deeper.md"), "created");
  // A root whose own directory is still missing: every operation that creates it works; a root that is a file is refused.
  const fresh = new FileRunStore(path.join(directory, "not-yet", "lw-task"));
  assert.equal(await fresh.exists("run/state.json"), false);
  await fresh.writeText("run/state.json", "{}");
  await fs.writeFile(path.join(directory, "root-file"), "a file");
  await assert.rejects(new FileRunStore(path.join(directory, "root-file")).exists("run/state.json"), /A task path parent is not a directory/);
  assert.equal(await fs.readFile(path.join(outside, "file.txt"), "utf8"), "outside");
});

test("an optional read is one read: a missing file or parent is null; a directory, broken JSON or a path through a junction is a storage error; exists and the atomic replacement keep their checks", async t => {
  const { directory, root, store } = await fixture(t);
  await store.writeText("run/current-research.md", "note");
  assert.equal(await store.readOptionalJson("run/missing.json"), null);
  assert.equal(await store.readOptionalJson("missing-directory/missing.json"), null);
  await store.writeJson("run/present.json", { value: 1 });
  assert.deepEqual(await store.readOptionalJson("run/present.json"), { value: 1 });
  await store.writeText("run/broken.json", "{");
  await assert.rejects(store.readOptionalJson("run/broken.json"), StorageIoError);
  await fs.mkdir(path.join(root, "run", "a-directory.json"));
  await assert.rejects(store.readOptionalJson("run/a-directory.json"), StorageIoError);
  assert.equal(await store.exists("run/a-directory.json"), true);
  assert.equal(await store.exists("run/missing.json"), false);
  const outside = path.join(directory, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "outside.json"), "{}");
  await fs.symlink(outside, path.join(root, "linked"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(store.readOptionalJson("linked/outside.json"), /Symbolic links and junctions/);
  await assert.rejects(store.exists("linked/outside.json"), /Symbolic links and junctions/);
  // The atomic replacement refuses a target that is not a regular file, keeps it, and removes its temporary file.
  await assert.rejects(store.writeText("run/a-directory.json", "replacement"), /Atomic replacement target is not a regular file/);
  assert.ok((await fs.stat(path.join(root, "run", "a-directory.json"))).isDirectory());
  assert.deepEqual((await fs.readdir(path.join(root, "run"))).filter(name => name.endsWith(".tmp")), []);
});

test("a task root beneath an ancestor junction is rejected before any file or lock is created", async t => {
  const { directory } = await fixture(t);
  const outside = path.join(directory, "outside"), linked = path.join(directory, "linked");
  await fs.mkdir(outside);
  await fs.symlink(outside, linked, process.platform === "win32" ? "junction" : "dir");
  const nested = new FileRunStore(path.join(linked, "nested", "lw-task"));
  await assert.rejects(nested.writeText("run/state.json", "{}"), /Symbolic links and junctions/);
  await assert.rejects(nested.withLock(async () => "must not run"), /Symbolic links and junctions/);
  assert.deepEqual(await fs.readdir(outside), []);
});

test("a failed atomic replacement keeps the original bytes and reports a storage error", async t => {
  const { root, store } = await fixture(t);
  await store.writeText("stages/01-reference_intake/body.md", "Original complete body");
  const failing = new FileRunStore(root, { beforeWrite: () => { throw Object.assign(new Error("injected replacement failure"), { code: "EIO" }); } });
  await assert.rejects(failing.writeText("stages/01-reference_intake/body.md", "Replacement"), (error: unknown) => error instanceof StorageIoError && /injected replacement failure/.test(error.message));
  assert.equal(await store.readText("stages/01-reference_intake/body.md"), "Original complete body");
  assert.deepEqual(await store.list("stages/01-reference_intake"), ["body.md"], "the temporary file was removed");
  await assert.rejects(store.readJson("missing.json"), StorageIoError);
  await store.writeText("broken.json", "{");
  await assert.rejects(store.readJson("broken.json"), StorageIoError);
});

test("Windows transient sharing failures retry only the rename, boundedly, and keep the old destination on persistent failure", { skip: process.platform !== "win32" }, async t => {
  const { root, store } = await fixture(t);
  await store.writeText("body.md", "Old complete body");
  const originalRename = fs.rename.bind(fs);
  let attempts = 0, hooks = 0;
  const transient = t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    attempts++;
    if (attempts <= 3) throw Object.assign(new Error("Injected reader sharing violation"), { code: ["EPERM", "EACCES", "EBUSY"][attempts - 1] });
    return originalRename(...args);
  });
  await new FileRunStore(root, { beforeWrite: () => { hooks++; } }).writeText("body.md", "New complete body");
  assert.equal(attempts, 4);
  assert.equal(hooks, 1);
  assert.equal(await store.readText("body.md"), "New complete body");
  transient.mock.restore();
  attempts = 0;
  t.mock.method(fs, "rename", async () => { attempts++; throw Object.assign(new Error("Persistent sharing violation"), { code: "EPERM" }); });
  await assert.rejects(store.writeText("body.md", "Uncommitted"), /Persistent sharing violation/);
  assert.equal(attempts, 8);
  assert.equal(await store.readText("body.md"), "New complete body");
});

test("run state validation accepts the four states and rejects skipped, repeated or false positions", async t => {
  const { store } = await fixture(t);
  const initial = initialRunState("2026-09-24T00:00:00.000Z");
  await store.writeState(initial);
  const valid: RunState[] = [
    { ...initial, machine: { kind: "executing", activity: "model_call" }, openCall: { callId: "call-00000000-0000-4000-8000-000000000001", stageId: ids[0] } },
    { ...initial, machine: { kind: "executing", activity: "awaiting_manual" }, openCall: { callId: "call-00000000-0000-4000-8000-000000000001", stageId: ids[0] } },
    { ...initial, machine: { kind: "waiting_user", reason: "between_stages" }, position: { stageId: ids[1], delivered: [ids[0]] } },
    { ...initial, machine: { kind: "technical_pause", cause: "hard_budget", detail: "limit", saved: ["run/state.json"], exits: ["adjust_budget"] } },
    { ...initial, machine: { kind: "flow_complete" }, position: { stageId: null, delivered: [...ids] } },
  ];
  for (const state of valid) { await store.writeState(state); assert.deepEqual(await store.readState(), state); }
  await store.writeState(initial);
  const invalid: unknown[] = [
    { ...initial, position: { stageId: ids[2], delivered: [ids[1]] } },
    { ...initial, position: { stageId: ids[2], delivered: [ids[0], ids[0]] } },
    { ...initial, position: { stageId: ids[0], delivered: [ids[0]] } },
    { ...initial, machine: { kind: "flow_complete" } },
    { ...initial, machine: { kind: "waiting_user", reason: "between_stages" }, position: { stageId: null, delivered: [...ids] } },
    { ...initial, machine: { kind: "executing", activity: "awaiting_manual" } },
    { ...initial, openCall: { callId: "call-00000000-0000-4000-8000-000000000001", stageId: ids[1] } },
    { ...initial, openCall: { callId: "../escape", stageId: ids[0] } },
    { ...initial, machine: { kind: "technical_pause", cause: "hard_budget", detail: "d", saved: ["../outside"], exits: ["adjust_budget"] } },
    { ...initial, requestShape: "summary" },
    { ...initial, machine: { kind: "paused" } },
  ];
  for (const state of invalid) {
    await assert.rejects(store.writeState(state as RunState), /Invalid run state/);
    assert.deepEqual(await store.readState(), initial);
  }
  await store.writeJson("run/state.json", invalid[0]);
  await assert.rejects(store.readState(), StorageIoError);
});

test("the task lock is exclusive between instances; a fresh unreadable lock is not stolen, a stale one is recovered with a note", async t => {
  const { root, store } = await fixture(t);
  const other = new FileRunStore(root);
  const inner = await store.withLock(async () => other.tryWithLock(async () => "must not run"));
  assert.deepEqual(inner, { acquired: false });
  await fs.mkdir(root, { recursive: true });
  const lock = path.join(root, ".engine-lock");
  for (const content of ["", "{ half written"]) {
    await fs.writeFile(lock, content);
    await assert.rejects(store.withLock(async () => "must not run"), TaskBusyError, "a lock that may still be in creation is not stolen");
    assert.equal(await fs.readFile(lock, "utf8"), content);
    const old = new Date(Date.now() - 120_000);
    await fs.utimes(lock, old, old);
    const recovered = await store.tryWithLock(async () => "recovered a stale unreadable lock");
    assert.equal(recovered.acquired && recovered.value, "recovered a stale unreadable lock");
    assert.ok(recovered.acquired && recovered.lockNotes.some(note => /no readable owner record/.test(note)), "the recovery is reported");
    assert.equal(await store.exists(".engine-lock"), false);
  }
  await fs.writeFile(path.join(root, ".engine-lock"), JSON.stringify({ pid: 424242, nonce: "00000000-0000-4000-8000-000000000000" }));
  const recovering = new FileRunStore(root, { isProcessAlive: pid => pid !== 424242 });
  assert.equal(await recovering.withLock(async () => "recovered a dead owner"), "recovered a dead owner");
  assert.equal(await store.exists(".engine-lock"), false);
});

test("the lock file appears with its owner record complete; a failed owner write leaves no lock and is a storage error", async t => {
  const { root, store } = await fixture(t);
  await fs.mkdir(root, { recursive: true });
  const inside = await store.withLock(async () => JSON.parse(await fs.readFile(path.join(root, ".engine-lock"), "utf8")) as { pid: number; nonce: string });
  assert.equal(inside.pid, process.pid);
  assert.match(inside.nonce, /^[0-9a-f-]{36}$/);
  const originalOpen = fs.open.bind(fs);
  const mocked = t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    const handle = await originalOpen(...args);
    if (/\.engine-lock\..+\.tmp$/.test(String(args[0]))) handle.writeFile = async () => { throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" }); };
    return handle;
  });
  await assert.rejects(store.withLock(async () => "must not run"), (error: unknown) => error instanceof StorageIoError && /no space left/.test(error.message));
  mocked.mock.restore();
  assert.deepEqual((await fs.readdir(root)).filter(name => name.startsWith(".engine-lock")), [], "no lock and no temporary file is left");
  assert.equal(await store.withLock(async () => "the next operation runs"), "the next operation runs");
  const link = t.mock.method(fs, "link", async () => { throw Object.assign(new Error("hard links are not supported"), { code: "ENOTSUP" }); });
  assert.equal(await store.withLock(async () => JSON.parse(await fs.readFile(path.join(root, ".engine-lock"), "utf8")).pid), process.pid, "file systems without hard links use an exclusive create");
  link.mock.restore();
  assert.deepEqual((await fs.readdir(root)).filter(name => name.startsWith(".engine-lock")), []);
});

test("a lock that cannot be removed after the action never replaces the action's result; this process recovers it at its next acquisition", async t => {
  const { root } = await fixture(t);
  await fs.mkdir(root, { recursive: true });
  let failures = 1;
  const failing = new FileRunStore(root, { beforeWrite: (relative, mutation) => {
    if (mutation === "unlock" && relative === ".engine-lock" && failures > 0) { failures--; throw Object.assign(new Error("i/o error on unlink"), { code: "EIO" }); }
  } });
  const result = await failing.tryWithLock(async () => "the action's value");
  assert.equal(result.acquired && result.value, "the action's value");
  assert.ok(result.acquired && result.lockNotes.some(note => /could not be removed/.test(note)));
  const left = JSON.parse(await fs.readFile(path.join(root, ".engine-lock"), "utf8")) as { pid: number };
  assert.equal(left.pid, process.pid, "the lock is left naming this process");
  const otherProcess = new FileRunStore(root, { lockOwnerPid: 999_999, isProcessAlive: () => true });
  assert.deepEqual(await otherProcess.tryWithLock(async () => "must not run"), { acquired: false }, "another process waits while this one is alive");
  const next = await new FileRunStore(root).tryWithLock(async () => "continued");
  assert.equal(next.acquired && next.value, "continued");
  assert.ok(next.acquired && next.lockNotes.some(note => /earlier operation of this process/.test(note)));
  assert.equal(await fs.stat(path.join(root, ".engine-lock")).then(() => true, () => false), false);
});

test("Windows sharing violations while removing the lock are retried boundedly", { skip: process.platform !== "win32" }, async t => {
  const { root } = await fixture(t);
  await fs.mkdir(root, { recursive: true });
  let failures = 2;
  const store = new FileRunStore(root, { beforeWrite: (relative, mutation) => {
    if (mutation === "unlock" && relative === ".engine-lock" && failures > 0) { failures--; throw Object.assign(new Error("resource busy or locked"), { code: "EBUSY" }); }
  } });
  const result = await store.tryWithLock(async () => "value");
  assert.deepEqual(result, { acquired: true, value: "value", lockNotes: [] });
  assert.equal(failures, 0);
  assert.equal(await store.exists(".engine-lock"), false);
});

test("an appended record never continues a torn last line; the tolerant reader skips an unreadable line", async t => {
  const { root, store } = await fixture(t);
  await fs.mkdir(path.join(root, "run"), { recursive: true });
  await fs.writeFile(path.join(root, "run/events.jsonl"), '{"a":1}\n{"at":"2026-09-24T00:00:00.000Z","kind":"tech');
  await store.appendLine("run/events.jsonl", JSON.stringify({ b: 2 }));
  await store.appendLine("run/events.jsonl", JSON.stringify({ c: 3 }));
  assert.deepEqual((await fs.readFile(path.join(root, "run/events.jsonl"), "utf8")).split("\n"),
    ['{"a":1}', '{"at":"2026-09-24T00:00:00.000Z","kind":"tech', '{"b":2}', '{"c":3}', ""]);
  assert.deepEqual(await readRunRecords(store, "run/events.jsonl"), { records: [{ a: 1 }, { b: 2 }, { c: 3 }], unreadableLines: 1 });
  await fs.writeFile(path.join(root, "run/activity.jsonl"), Buffer.from([0x7b, 0x00, 0x00]));
  await store.appendLine("run/activity.jsonl", JSON.stringify({ d: 4 }));
  assert.deepEqual(await readRunRecords(store, "run/activity.jsonl"), { records: [{ d: 4 }], unreadableLines: 1 });
});

test("moveAside keeps the bytes of an engine file under a new name in the same directory", async t => {
  const { store } = await fixture(t);
  await store.writeText("stages/01-reference_intake/delivery.json", "{ damaged");
  const moved = await store.moveAside("stages/01-reference_intake/delivery.json", "2026-09-24T01:02:03.004Z");
  assert.equal(moved, "stages/01-reference_intake/delivery.unreadable-2026-09-24T01-02-03-004Z.json");
  assert.equal(await store.readText(moved), "{ damaged");
  assert.equal(await store.exists("stages/01-reference_intake/delivery.json"), false);
});

test("M7 (the window registered in M5): a directory replaced by a junction between the last hook and the append fails the append; nothing is written outside the task", async t => {
  const { directory, root } = await fixture(t);
  const outside = path.join(directory, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "events.jsonl"), "outside line\n");
  for (const method of ["appendLine", "appendText"] as const) {
    let swapped = false;
    const store = new FileRunStore(root, { beforeWrite: async (_relative, mutation) => {
      if (mutation !== "append" || swapped) return;
      swapped = true;
      // The run directory is swapped for a junction to a directory outside the task after the path was checked.
      await fs.rename(path.join(root, "run"), path.join(root, `run-kept-${method}`));
      await fs.symlink(outside, path.join(root, "run"), "junction");
    } });
    await new FileRunStore(root).appendLine("run/events.jsonl", "{\"inside\":true}");
    await assert.rejects(method === "appendLine" ? store.appendLine("run/events.jsonl", "{\"escaped\":true}") : store.appendText("run/events.jsonl", "escaped\n"), StorageIoError);
    assert.equal(await fs.readFile(path.join(outside, "events.jsonl"), "utf8"), "outside line\n", `${method}: nothing appended outside`);
    assert.deepEqual((await fs.readdir(outside)).sort(), ["events.jsonl"]);
    await fs.rm(path.join(root, "run"), { recursive: false, force: true }).catch(async () => fs.unlink(path.join(root, "run")));
  }
});

// M7 review: the two guards of openForAppend, each on its own. The test above is caught by either guard
// (removing one of them alone passes it); these fail when one particular guard is removed.
const removeJunction = (link: string) => fs.rm(link, { recursive: false, force: true }).catch(async () => fs.unlink(link));

test("M7 review, the check after the last hook: a junction the hook swapped in fails the append before the file is opened, so nothing is created where the junction points", async t => {
  const { directory, root } = await fixture(t);
  const outside = path.join(directory, "outside-empty");
  await fs.mkdir(outside);
  for (const method of ["appendLine", "appendText"] as const) {
    await new FileRunStore(root).appendLine("run/events.jsonl", "{\"inside\":true}");
    let swapped = false;
    const store = new FileRunStore(root, { beforeWrite: async (_relative, mutation) => {
      if (mutation !== "append" || swapped) return;
      swapped = true;
      await fs.rename(path.join(root, "run"), path.join(root, `run-kept-${method}`));
      await fs.symlink(outside, path.join(root, "run"), "junction");
    } });
    await assert.rejects(method === "appendLine" ? store.appendLine("run/events.jsonl", "{\"escaped\":true}") : store.appendText("run/events.jsonl", "escaped\n"),
      (error: unknown) => error instanceof StorageIoError && /links and junctions/.test(error.message));
    assert.deepEqual(await fs.readdir(outside), [], `${method}: the file was not opened (an open through the junction would have created it there)`);
    await removeJunction(path.join(root, "run"));
    await fs.rename(path.join(root, `run-kept-${method}`), path.join(root, "run"));
    assert.equal(await fs.readFile(path.join(root, "run/events.jsonl"), "utf8"), "{\"inside\":true}\n".repeat(method === "appendLine" ? 1 : 2), `${method}: nothing appended inside either`);
  }
});

test("M7 review, the identity check after opening: a junction present only while the file is opened fails the append; nothing is appended outside or inside", async t => {
  const { directory, root } = await fixture(t);
  const outside = path.join(directory, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "events.jsonl"), "outside line\n");
  const target = path.join(root, "run", "events.jsonl");
  for (const method of ["appendLine", "appendText"] as const) {
    await new FileRunStore(root).appendLine("run/events.jsonl", "{\"inside\":true}");
    const before = await fs.readFile(target, "utf8");
    const originalOpen = fs.open.bind(fs);
    let swapped = false;
    // Between the check after the hook and the open, run/ becomes a junction to a directory outside the task;
    // right after the open it is a real directory again, so the paths look clean when they are checked again.
    const mocked = t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      if (swapped || path.resolve(String(args[0])) !== target) return originalOpen(...args);
      swapped = true;
      await fs.rename(path.join(root, "run"), path.join(root, "run-kept"));
      await fs.symlink(outside, path.join(root, "run"), "junction");
      try { return await originalOpen(...args); }
      finally { await removeJunction(path.join(root, "run")); await fs.rename(path.join(root, "run-kept"), path.join(root, "run")); }
    });
    const store = new FileRunStore(root);
    await assert.rejects(method === "appendLine" ? store.appendLine("run/events.jsonl", "{\"escaped\":true}") : store.appendText("run/events.jsonl", "escaped\n"),
      (error: unknown) => error instanceof StorageIoError && /changed while it was opened; nothing was appended/.test(error.message));
    mocked.mock.restore();
    assert.ok(swapped, `${method}: the open went through the junction`);
    assert.equal(await fs.readFile(path.join(outside, "events.jsonl"), "utf8"), "outside line\n", `${method}: nothing appended outside`);
    assert.equal(await fs.readFile(target, "utf8"), before, `${method}: nothing appended inside`);
  }
});

test("M7 review, the path check after opening: a junction swapped in just before the open and left in place fails the append (the opened file and the path agree through the junction, so only this check sees it)", async t => {
  const { directory, root } = await fixture(t);
  const outside = path.join(directory, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "events.jsonl"), "outside line\n");
  const target = path.join(root, "run", "events.jsonl");
  for (const method of ["appendLine", "appendText"] as const) {
    await new FileRunStore(root).appendLine("run/events.jsonl", "{\"inside\":true}");
    const originalOpen = fs.open.bind(fs);
    let swapped = false;
    const mocked = t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      if (!swapped && path.resolve(String(args[0])) === target) {
        swapped = true;
        await fs.rename(path.join(root, "run"), path.join(root, `run-kept-${method}`));
        await fs.symlink(outside, path.join(root, "run"), "junction");
      }
      return originalOpen(...args);
    });
    await assert.rejects(method === "appendLine" ? new FileRunStore(root).appendLine("run/events.jsonl", "{\"escaped\":true}") : new FileRunStore(root).appendText("run/events.jsonl", "escaped\n"),
      (error: unknown) => error instanceof StorageIoError && /links and junctions/.test(error.message));
    mocked.mock.restore();
    assert.ok(swapped, method);
    assert.equal(await fs.readFile(path.join(outside, "events.jsonl"), "utf8"), "outside line\n", `${method}: nothing appended outside`);
    await removeJunction(path.join(root, "run"));
    await fs.rename(path.join(root, `run-kept-${method}`), path.join(root, "run"));
  }
});

test("M7 review, the identity check after opening: a file swapped in under the same name after the open fails the append; neither file changes", async t => {
  const { root } = await fixture(t);
  const target = path.join(root, "run", "events.jsonl");
  for (const method of ["appendLine", "appendText"] as const) {
    await fs.rm(path.join(root, "run"), { recursive: true, force: true });
    await new FileRunStore(root).appendLine("run/events.jsonl", "{\"opened\":true}");
    const originalOpen = fs.open.bind(fs);
    let swapped = false;
    const mocked = t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      const handle = await originalOpen(...args);
      if (!swapped && path.resolve(String(args[0])) === target) {
        swapped = true;
        await fs.rename(target, path.join(root, "run", "events-moved.jsonl"));
        await fs.writeFile(target, "{\"replacement\":true}\n");
      }
      return handle;
    });
    await assert.rejects(method === "appendLine" ? new FileRunStore(root).appendLine("run/events.jsonl", "{\"appended\":true}") : new FileRunStore(root).appendText("run/events.jsonl", "appended\n"),
      (error: unknown) => error instanceof StorageIoError && /changed while it was opened; nothing was appended/.test(error.message));
    mocked.mock.restore();
    assert.ok(swapped, method);
    assert.equal(await fs.readFile(target, "utf8"), "{\"replacement\":true}\n", `${method}: the file now at the name is unchanged`);
    assert.equal(await fs.readFile(path.join(root, "run", "events-moved.jsonl"), "utf8"), "{\"opened\":true}\n", `${method}: the file that was opened is unchanged`);
  }
});

// Sweep of 2026-09-27 (M2-M4-4, the check found by it): the temporary file of writeText is checked after it is
// opened, as openForAppend checks an appended file, so a junction swapped in at the open never receives the
// content. Each test below fails when one of the two checks is removed.
const isTemporaryOf = (root: string, name: string) => (opened: unknown) => {
  const resolved = path.resolve(String(opened));
  return path.dirname(resolved) === path.join(root, "run") && path.basename(resolved).startsWith(`.${name}.`) && resolved.endsWith(".tmp");
};
async function filesWithContent(directory: string): Promise<string[]> {
  const names: string[] = [];
  for (const name of await fs.readdir(directory)) if ((await fs.stat(path.join(directory, name))).size > 0) names.push(name);
  return names;
}

test("writeText, the identity check after opening the temporary file (sweep 2026-09-27): a junction present only while the temporary file is opened fails the write before any byte is written; at most an empty file is left where the junction pointed", async t => {
  const { directory, root } = await fixture(t);
  const outside = path.join(directory, "outside");
  await fs.mkdir(outside);
  await new FileRunStore(root).writeText("run/state-like.json", "inside original\n");
  const isTemporary = isTemporaryOf(root, "state-like.json");
  const originalOpen = fs.open.bind(fs);
  let swapped = false;
  // Between the check before the open and the open, run/ becomes a junction to a directory outside the task;
  // right after the open it is a real directory again, so the paths look clean when they are checked again.
  const mocked = t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    if (swapped || !isTemporary(args[0])) return originalOpen(...args);
    swapped = true;
    await fs.rename(path.join(root, "run"), path.join(root, "run-kept"));
    await fs.symlink(outside, path.join(root, "run"), "junction");
    try { return await originalOpen(...args); }
    finally { await removeJunction(path.join(root, "run")); await fs.rename(path.join(root, "run-kept"), path.join(root, "run")); }
  });
  const seenOutside: string[] = [];
  const store = new FileRunStore(root, { beforeWrite: async () => { seenOutside.push(...await filesWithContent(outside)); } });
  const error = await store.writeText("run/state-like.json", "SECRET-CONTENT\n").then(() => null, (failure: unknown) => failure);
  mocked.mock.restore();
  assert.ok(swapped, "the open went through the junction");
  assert.deepEqual(seenOutside, [], "no content outside the task when the write reached its last hook");
  assert.deepEqual(await filesWithContent(outside), [], "nothing with content is left outside the task");
  assert.ok(error instanceof StorageIoError && /changed while it was opened; nothing was written/.test(error.message), String(error));
  assert.equal(await fs.readFile(path.join(root, "run/state-like.json"), "utf8"), "inside original\n", "the target is unchanged");
});

test("writeText, the path check after opening the temporary file (sweep 2026-09-27): a junction swapped in just before the open and left in place fails the write before any byte is written (the opened file and the path agree through the junction, so only this check sees it)", async t => {
  const { directory, root } = await fixture(t);
  const outside = path.join(directory, "outside");
  await fs.mkdir(outside);
  await new FileRunStore(root).writeText("run/state-like.json", "inside original\n");
  const isTemporary = isTemporaryOf(root, "state-like.json");
  const originalOpen = fs.open.bind(fs);
  let swapped = false;
  const mocked = t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    if (!swapped && isTemporary(args[0])) {
      swapped = true;
      await fs.rename(path.join(root, "run"), path.join(root, "run-kept"));
      await fs.symlink(outside, path.join(root, "run"), "junction");
    }
    return originalOpen(...args);
  });
  const seenOutside: string[] = [];
  const store = new FileRunStore(root, { beforeWrite: async () => { seenOutside.push(...await filesWithContent(outside)); } });
  const error = await store.writeText("run/state-like.json", "SECRET-CONTENT\n").then(() => null, (failure: unknown) => failure);
  mocked.mock.restore();
  assert.ok(swapped, "the open went through the junction");
  assert.deepEqual(seenOutside, [], "no content outside the task when the write reached its last hook");
  assert.deepEqual(await filesWithContent(outside), [], "nothing with content is left outside the task");
  assert.ok(error instanceof StorageIoError && /links and junctions/.test(error.message), String(error));
  await removeJunction(path.join(root, "run"));
  await fs.rename(path.join(root, "run-kept"), path.join(root, "run"));
  assert.equal(await fs.readFile(path.join(root, "run/state-like.json"), "utf8"), "inside original\n", "the target is unchanged");
});

// Post-M8 review, second block: swaps timed around the checks of an opened file. run/ of the task becomes a junction to
// `outside` (swapIn) and a real directory again (swapBack). The fs.lstat and fs.open mocks let each swap happen exactly
// between two file-system calls of the store; a real attacker has to hit the same instants.
function junctionSwaps(root: string, outside: string) {
  const run = path.join(root, "run"), kept = path.join(root, "run-kept");
  const state = { inPlace: false };
  return {
    state,
    swapIn: async () => { await fs.rename(run, kept); await fs.symlink(outside, run, "junction"); state.inPlace = true; },
    swapBack: async () => { await removeJunction(run); await fs.rename(kept, run); state.inPlace = false; },
  };
}
type AnyAsync = (...args: unknown[]) => Promise<unknown>;
type LstatCallback = (error: unknown, value?: unknown) => void;
/** Native lstat kept as a Promise inside these two existing swap choreographies only. */
function callbackLstatAsPromise(native: typeof fsCallbacks.lstat): AnyAsync {
  const invoke = native as unknown as (...args: unknown[]) => void;
  return (...args) => new Promise((resolve, reject) => {
    invoke(...args, (error: unknown, value: unknown) => { if (error) reject(error); else resolve(value); });
  });
}
async function writeFixture(t: TestContext, method: "writeText" | "appendLine") {
  const { directory, root } = await fixture(t);
  const outside = path.join(directory, "outside");
  await fs.mkdir(outside);
  const setup = new FileRunStore(root);
  if (method === "writeText") {
    await setup.writeText("run/state-like.json", "inside original\n");
    return { root, outside, isTarget: isTemporaryOf(root, "state-like.json"), inside: path.join(root, "run/state-like.json"), insideBefore: "inside original\n" };
  }
  await setup.appendLine("run/events.jsonl", "{\"inside\":true}");
  await fs.writeFile(path.join(outside, "events.jsonl"), "VICTIM\n");
  const target = path.join(root, "run", "events.jsonl");
  return { root, outside, isTarget: (opened: unknown) => path.resolve(String(opened)) === target, inside: target, insideBefore: "{\"inside\":true}\n" };
}

test("post-M8 review, second block: a junction at the open, a real directory for the path check after it and the junction again right after that check passes neither writeText nor appendLine (the identity is compared with the lstat of that check, no later lstat by path); nothing is written outside the task", async t => {
  for (const method of ["writeText", "appendLine"] as const) await t.test(method, async t => {
    const { root, outside, isTarget, inside, insideBefore } = await writeFixture(t, method);
    const swaps = junctionSwaps(root, outside);
    const originalOpen = fs.open.bind(fs), originalCallbackLstat = fsCallbacks.lstat.bind(fsCallbacks), originalLstat = callbackLstatAsPromise(originalCallbackLstat);
    let opened = false, leafLstats = 0, attackBigint: unknown = null;
    const openMock = t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      if (opened || !isTarget(args[0])) return originalOpen(...args);
      opened = true;
      await swaps.swapIn();
      try { return await originalOpen(...args); } finally { await swaps.swapBack(); }
    });
    // After the open, the first lstat of the file's path settles with run/ a real directory; then the junction comes back.
    // A second lstat of that path (the separate identity lstat before this fix) settles through it, and run/ is real again.
    const inFlight = new Set<Promise<unknown>>();
    const lstatMock = t.mock.method(fsCallbacks, "lstat", (...callArgs: unknown[]) => {
      // Only inspect's bigint calls belonged to the former promises.lstat seam.
      // fs.rm's internal callback lstat must not trigger the test's swap choreography.
      if ((callArgs[1] as { bigint?: unknown } | undefined)?.bigint !== true) {
        (originalCallbackLstat as unknown as (...args: unknown[]) => void)(...callArgs);
        return;
      }
      const callback = callArgs[callArgs.length - 1] as LstatCallback;
      const args = callArgs.slice(0, -1);
      void (async () => {
        const leaf = opened && isTarget(args[0]);
        const call = originalLstat(...args);
        inFlight.add(call);
        const [settled] = await Promise.allSettled([call]);
        inFlight.delete(call);
        // The swap waits for the other lstat calls of the same check (run/ among them), so that they all saw a real directory.
        if (leaf) await Promise.allSettled([...inFlight]);
        if (leaf && ++leafLstats === 1) { attackBigint = (args[1] as { bigint?: unknown }).bigint; await swaps.swapIn(); }
        else if (leaf && leafLstats === 2) await swaps.swapBack();
        if (settled.status === "rejected") throw settled.reason;
        return settled.value;
      })().then(value => callback(null, value), error => callback(error));
    });
    const seenOutside: string[] = [];
    const store = new FileRunStore(root, { beforeWrite: async () => { seenOutside.push(...await filesWithContent(outside)); } });
    const error = await (method === "writeText" ? store.writeText("run/state-like.json", "SECRET-CONTENT\n") : store.appendLine("run/events.jsonl", "{\"ENGINE-LINE\":true}"))
      .then(() => null, (failure: unknown) => failure);
    openMock.mock.restore();
    lstatMock.mock.restore();
    if (swaps.state.inPlace) await swaps.swapBack();
    assert.ok(opened && leafLstats >= 1, `${method}: the open went through the junction and the check after it was reached`);
    assert.equal(attackBigint, true, `${method}: the attack used inspect's post-open bigint observation, not cleanup`);
    if (method === "writeText") {
      assert.deepEqual(seenOutside, [], "no content outside the task when the write reached its last hook");
      assert.deepEqual(await filesWithContent(outside), [], "nothing with content is left outside the task");
    } else assert.equal(await fs.readFile(path.join(outside, "events.jsonl"), "utf8"), "VICTIM\n", "nothing appended to the file outside");
    assert.ok(error instanceof StorageIoError && /changed while it was opened; nothing was (written|appended)/.test(error.message), `${method}: ${String(error)}`);
    assert.equal(await fs.readFile(inside, "utf8"), insideBefore, `${method}: the task file is unchanged`);
  });
});

test("post-M8 review, second block: a junction that passes the check after the open by a swap within that check's own batch of lstat calls (the window that remains, openForAppend) is caught by the check after the write: writeText truncates its temporary file and replaces nothing; appendLine is reported failed instead of done", async t => {
  for (const method of ["writeText", "appendLine"] as const) await t.test(method, async t => {
    const { root, outside, isTarget, inside, insideBefore } = await writeFixture(t, method);
    const swaps = junctionSwaps(root, outside);
    const run = path.join(root, "run");
    const originalOpen = fs.open.bind(fs), originalCallbackLstat = fsCallbacks.lstat.bind(fsCallbacks), originalLstat = callbackLstatAsPromise(originalCallbackLstat), originalUnlink = fs.unlink.bind(fs);
    let opened = false, raced = false, attackBigint: unknown = null;
    let swappedWithinBatch!: () => void;
    const junctionBack = new Promise<void>(resolve => { swappedWithinBatch = resolve; });
    const openMock = t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      if (opened || !isTarget(args[0])) return originalOpen(...args);
      opened = true;
      await swaps.swapIn();
      try { return await originalOpen(...args); } finally { await swaps.swapBack(); }
    });
    // In the first check after the open, run/ is seen as a real directory; the junction is back before the lstat of the file's own path.
    const lstatMock = t.mock.method(fsCallbacks, "lstat", (...callArgs: unknown[]) => {
      // Keep fs.rm's own callback checks outside the original promises.lstat seam.
      if ((callArgs[1] as { bigint?: unknown } | undefined)?.bigint !== true) {
        (originalCallbackLstat as unknown as (...args: unknown[]) => void)(...callArgs);
        return;
      }
      const callback = callArgs[callArgs.length - 1] as LstatCallback;
      const args = callArgs.slice(0, -1);
      void (async () => {
        if (opened && !raced && path.resolve(String(args[0])) === run) {
          raced = true;
          attackBigint = (args[1] as { bigint?: unknown }).bigint;
          const result = await originalLstat(...args);
          await swaps.swapIn();
          swappedWithinBatch();
          return result;
        }
        if (opened && isTarget(args[0])) await junctionBack;
        return originalLstat(...args);
      })().then(value => callback(null, value), error => callback(error));
    });
    const atUnlink: string[][] = [];
    const unlinkMock = t.mock.method(fs, "unlink", async (...args: Parameters<typeof fs.unlink>) => { atUnlink.push(await filesWithContent(outside)); return originalUnlink(...args); });
    const seenOutside: string[] = [];
    const store = new FileRunStore(root, { beforeWrite: async () => { seenOutside.push(...await filesWithContent(outside)); } });
    const error = await (method === "writeText" ? store.writeText("run/state-like.json", "SECRET-CONTENT\n") : store.appendLine("run/events.jsonl", "{\"ENGINE-LINE\":true}"))
      .then(() => null, (failure: unknown) => failure);
    openMock.mock.restore();
    lstatMock.mock.restore();
    unlinkMock.mock.restore();
    if (swaps.state.inPlace) await swaps.swapBack();
    assert.ok(opened && raced, `${method}: the open went through the junction and the check after it was raced`);
    assert.equal(attackBigint, true, `${method}: the attack used inspect's post-open bigint observation, not cleanup`);
    assert.ok(error instanceof StorageIoError && /links and junctions/.test(error.message), `${method}: the check after the write fails it (${String(error)})`);
    if (method === "writeText") {
      assert.deepEqual(seenOutside, [], "the write never reached its last hook");
      assert.ok(atUnlink.length > 0 && atUnlink.every(names => names.length === 0), `${method}: the temporary file outside was already truncated when it was removed: ${JSON.stringify(atUnlink)}`);
      assert.deepEqual(await filesWithContent(outside), [], "nothing with content is left outside the task");
    } else {
      // Known limit: an append-only handle cannot be truncated on Windows, so the line stays in the file outside; the append is reported failed (RunLog holds the line).
      assert.equal(await fs.readFile(path.join(outside, "events.jsonl"), "utf8"), "VICTIM\n{\"ENGINE-LINE\":true}\n");
    }
    assert.equal(await fs.readFile(inside, "utf8"), insideBefore, `${method}: the task file is unchanged`);
  });
});

test("appendLine and appendText retry a Windows sharing violation at the open of the record, boundedly, before any byte is written; other open failures are not retried (sweep 2026-09-27, M2-M4-5)", { skip: process.platform !== "win32" && "Windows sharing violations only" }, async t => {
  const { root } = await fixture(t);
  const target = path.join(root, "run", "events.jsonl");
  const store = new FileRunStore(root);
  await store.appendLine("run/events.jsonl", "{\"first\":true}");
  const originalOpen = fs.open.bind(fs);
  const refusing = (refusals: number, code = "EBUSY") => {
    const counts = { opens: 0 };
    const mocked = t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      if (path.resolve(String(args[0])) === target && counts.opens++ < refusals) throw Object.assign(new Error(`${code}: injected, open`), { code });
      return originalOpen(...args);
    });
    return { counts, restore: () => mocked.mock.restore() };
  };
  for (const method of ["appendLine", "appendText"] as const) {
    const refused = refusing(2);
    await (method === "appendLine" ? store.appendLine("run/events.jsonl", `{"${method}":true}`) : store.appendText("run/events.jsonl", `{"${method}":true}\n`));
    refused.restore();
    assert.equal(refused.counts.opens, 3, `${method}: two refusals, then the open succeeded`);
  }
  assert.equal(await fs.readFile(target, "utf8"), "{\"first\":true}\n{\"appendLine\":true}\n{\"appendText\":true}\n", "each line once");
  const lasting = refusing(Infinity);
  await assert.rejects(store.appendLine("run/events.jsonl", "{\"refused\":true}"), (error: unknown) => error instanceof StorageIoError && error.code === "EBUSY");
  lasting.restore();
  assert.ok(lasting.counts.opens > 1 && lasting.counts.opens <= 8, `a bounded number of attempts (${lasting.counts.opens})`);
  const other = refusing(1, "EIO");
  await assert.rejects(store.appendLine("run/events.jsonl", "{\"io\":true}"), (error: unknown) => error instanceof StorageIoError && error.code === "EIO");
  other.restore();
  assert.equal(other.counts.opens, 1, "an I/O error that is not a sharing violation is not retried");
  assert.equal(await fs.readFile(target, "utf8"), "{\"first\":true}\n{\"appendLine\":true}\n{\"appendText\":true}\n", "nothing written by the failed appends");
});

test("post-M8 review, second block: after each wait of the sharing-violation retry the path is checked again before the next open, so a junction swapped in while the store waits fails the append before any open goes through it (nothing is created where it points)", { skip: process.platform !== "win32" && "Windows sharing violations only" }, async t => {
  const { directory, root } = await fixture(t);
  const outside = path.join(directory, "outside");
  await fs.mkdir(outside);
  const swaps = junctionSwaps(root, outside);
  const target = path.join(root, "run", "events.jsonl");
  const originalOpen = fs.open.bind(fs);
  for (const method of ["appendLine", "appendText"] as const) await t.test(method, async t => {
    for (const name of await fs.readdir(outside)) await fs.rm(path.join(outside, name));
    await new FileRunStore(root).appendLine("run/events.jsonl", `{"before":"${method}"}`);
    const before = await fs.readFile(target, "utf8");
    let refusals = 0;
    const mocked = t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      if (path.resolve(String(args[0])) !== target || refusals >= 2) return originalOpen(...args);
      // Another program holds the record twice; at the second refusal run/ becomes a junction, and the store waits to retry.
      if (++refusals === 2) await swaps.swapIn();
      throw Object.assign(new Error("EBUSY: injected, open"), { code: "EBUSY" });
    });
    const store = new FileRunStore(root);
    const error = await (method === "appendLine" ? store.appendLine("run/events.jsonl", "{\"escaped\":true}") : store.appendText("run/events.jsonl", "escaped\n"))
      .then(() => null, (failure: unknown) => failure);
    mocked.mock.restore();
    if (swaps.state.inPlace) await swaps.swapBack();
    assert.equal(refusals, 2, method);
    assert.ok(error instanceof StorageIoError && /links and junctions/.test(error.message), `${method}: ${String(error)}`);
    assert.deepEqual(await fs.readdir(outside), [], `${method}: no open went through the junction (it would have created the file there)`);
    assert.equal(await fs.readFile(target, "utf8"), before, `${method}: nothing appended inside`);
  });
});

// Post-M8 fix M7-13: the rename of writeText's temporary file (the window registered in M7). Node has no rename by handle
// (no renameat, no SetFileInformationByHandle), so the paths are still checked right before the rename (since M2) and the
// temporary file is now compared there with the file that was written; after the rename the target must name that file
// (device and file id), through real directories, or hold exactly its bytes (a file system that gives a renamed file a new
// id). A rename that went through a junction swapped in for its instant is thereby reported failed instead of done; the
// bytes it moved stay where the junction pointed (what remains). Each test below fails without one of these checks.
function movedRunSwap(root: string, directory: string) {
  const run = path.join(root, "run"), moved = path.join(directory, "moved-run");
  return {
    run, moved,
    // The task's run/ directory, with the temporary file in it, is moved outside the task and a junction to it put in its place.
    swapIn: async (rename: (from: string, to: string) => Promise<void>) => { await rename(run, moved); await fs.symlink(moved, run, "junction"); },
  };
}

test("post-M8 fix M7-13: a rename that went through a junction swapped in for its instant (run/ moved outside with the temporary file, a real run/ with the old content back right after) is reported failed, not done; the task file keeps its old content", async t => {
  const { directory, root } = await fixture(t);
  await new FileRunStore(root).writeText("run/state-like.json", "inside original\n");
  const swap = movedRunSwap(root, directory);
  const originalRename = fs.rename.bind(fs);
  let raced = false;
  const mocked = t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    if (raced || !isTemporaryOf(root, "state-like.json")(args[0])) return originalRename(...args);
    raced = true;
    await swap.swapIn(originalRename);
    try { return await originalRename(...args); }
    finally { await removeJunction(swap.run); await fs.mkdir(swap.run); await fs.writeFile(path.join(swap.run, "state-like.json"), "inside original\n"); }
  });
  const error = await new FileRunStore(root).writeText("run/state-like.json", "NEW-CONTENT\n").then(() => null, (failure: unknown) => failure);
  mocked.mock.restore();
  assert.ok(raced, "the rename went through the junction");
  assert.ok(error instanceof StorageIoError && /names another file than the one written/.test(error.message), String(error));
  assert.equal(await fs.readFile(path.join(root, "run/state-like.json"), "utf8"), "inside original\n", "the task file keeps its old content");
  // What remains (no rename by handle): the bytes the rename moved lie where the junction pointed.
  assert.equal(await fs.readFile(path.join(swap.moved, "state-like.json"), "utf8"), "NEW-CONTENT\n");
});

test("post-M8 fix M7-13: a junction left in place by a swap at the rename (run/ moved outside with the temporary file) fails the write after the rename; nothing more is done through the junction, and the new content lies where it points (what remains)", async t => {
  const { directory, root } = await fixture(t);
  await new FileRunStore(root).writeText("run/state-like.json", "inside original\n");
  const swap = movedRunSwap(root, directory);
  const originalRename = fs.rename.bind(fs);
  let raced = false;
  const mocked = t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    if (!raced && isTemporaryOf(root, "state-like.json")(args[0])) { raced = true; await swap.swapIn(originalRename); }
    return originalRename(...args);
  });
  const error = await new FileRunStore(root).writeText("run/state-like.json", "NEW-CONTENT\n").then(() => null, (failure: unknown) => failure);
  mocked.mock.restore();
  assert.ok(raced, "the rename went through the junction");
  assert.ok(error instanceof StorageIoError && /could not be confirmed after the replacement \(Symbolic links and junctions are not allowed/.test(error.message), String(error));
  assert.deepEqual(await fs.readdir(swap.moved), ["state-like.json"], "nothing else was done where the junction points (no temporary file, nothing moved aside)");
  assert.equal(await fs.readFile(path.join(swap.moved, "state-like.json"), "utf8"), "NEW-CONTENT\n");
  await removeJunction(swap.run);
  await fs.rename(swap.moved, swap.run);
});

test("post-M8 fix M7-13 (kept as it was): a junction to an unrelated directory put in place of run/ at the rename finds no temporary file there, so the rename fails and nothing is written outside the task", async t => {
  const { directory, root } = await fixture(t);
  await new FileRunStore(root).writeText("run/state-like.json", "inside original\n");
  const outside = path.join(directory, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "state-like.json"), "VICTIM\n");
  const run = path.join(root, "run"), kept = path.join(root, "run-kept");
  const originalRename = fs.rename.bind(fs);
  let raced = false;
  const mocked = t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    if (!raced && isTemporaryOf(root, "state-like.json")(args[0])) { raced = true; await originalRename(run, kept); await fs.symlink(outside, run, "junction"); }
    return originalRename(...args);
  });
  const error = await new FileRunStore(root).writeText("run/state-like.json", "NEW-CONTENT\n").then(() => null, (failure: unknown) => failure);
  mocked.mock.restore();
  assert.ok(raced);
  assert.ok(error instanceof StorageIoError && error.code === "ENOENT", String(error));
  assert.deepEqual(await fs.readdir(outside), ["state-like.json"]);
  assert.equal(await fs.readFile(path.join(outside, "state-like.json"), "utf8"), "VICTIM\n", "the file outside is unchanged");
  await removeJunction(run);
  await fs.rename(kept, run);
  assert.equal(await fs.readFile(path.join(run, "state-like.json"), "utf8"), "inside original\n");
});

test("post-M8 fix M7-13: a temporary file replaced after it was written and checked (in the last hook before the rename) is not renamed into place; the task file is unchanged", async t => {
  const { root } = await fixture(t);
  await new FileRunStore(root).writeText("run/state-like.json", "inside original\n");
  let swapped: { filename: string; before: BigIntStats } | null = null;
  let reusedId = false;
  const originalLstat = fsCallbacks.lstat.bind(fsCallbacks);
  const lstat = t.mock.method(fsCallbacks, "lstat", (...args: unknown[]) => {
    const replacement = swapped;
    if (!replacement || args[0] !== replacement.filename || (args[1] as { bigint?: boolean })?.bigint !== true) {
      (originalLstat as unknown as (...args: unknown[]) => void)(...args);
      return;
    }
    const callback = args[2] as LstatCallback;
    originalLstat(replacement.filename, { bigint: true }, (error, info) => {
      if (!error) {
        // A filesystem may immediately reuse the unlinked file's inode.
        info.dev = replacement.before.dev; info.ino = replacement.before.ino;
        reusedId = true;
      }
      callback(error, info);
    });
  });
  const store = new FileRunStore(root, { beforeWrite: async (relative, mutation) => {
    if (relative !== "run/state-like.json" || mutation !== "write") return;
    const [temporary] = (await fs.readdir(path.join(root, "run"))).filter(name => name.startsWith(".state-like.json.") && name.endsWith(".tmp"));
    const filename = path.join(root, "run", temporary), before = await fs.lstat(filename, { bigint: true });
    await fs.rm(filename);
    await fs.writeFile(filename, "FOREIGN\n");
    swapped = { filename, before };
  } });
  const error = await store.writeText("run/state-like.json", "NEW-CONTENT\n").then(() => null, (failure: unknown) => failure);
  lstat.mock.restore();
  assert.ok(swapped && reusedId, "the replacement appeared under the same device and inode");
  assert.ok(error instanceof StorageIoError && /temporary file changed after it was written; nothing was replaced/.test(error.message), String(error));
  assert.equal(await fs.readFile(path.join(root, "run/state-like.json"), "utf8"), "inside original\n", "the foreign bytes were not put in place");
  assert.deepEqual(await fs.readdir(path.join(root, "run")), ["state-like.json"], "the temporary name is removed");
});

test("post-M8 fix M7-13: a replacement that leaves exactly the written bytes at the target under a new file id (as FAT and exFAT volumes give a renamed file) stands; one whose bytes differ as well is reported failed", async t => {
  const { root } = await fixture(t);
  const store = new FileRunStore(root);
  await store.writeText("run/state-like.json", "inside original\n");
  // The rename is carried out as a copy and a removal: the target is a new file (a new id) with the bytes written.
  const copying = t.mock.method(fs, "rename", async (source: string, target: string) => { await fs.copyFile(source, target); await fs.unlink(source); });
  await store.writeText("run/state-like.json", "NEW-CONTENT\n");
  copying.mock.restore();
  assert.equal(await fs.readFile(path.join(root, "run/state-like.json"), "utf8"), "NEW-CONTENT\n");
  // The same with other bytes at the target (the file at the path is not the one written).
  const altering = t.mock.method(fs, "rename", async (source: string, target: string) => { await fs.copyFile(source, target); await fs.unlink(source); await fs.appendFile(target, "ALTERED\n"); });
  const error = await store.writeText("run/state-like.json", "NEWER-CONTENT\n").then(() => null, (failure: unknown) => failure);
  altering.mock.restore();
  assert.ok(error instanceof StorageIoError && /names another file than the one written/.test(error.message), String(error));
  assert.deepEqual(await fs.readdir(path.join(root, "run")), ["state-like.json"], "no temporary file is left");
});

// Post-M8 sweep review (M7-13): what the check after the rename means for two writes of one path in one process. When the
// later write's rename lands between the earlier write's rename and its check, the path names the later write's file: the
// earlier write is reported failed (unless the bytes are the same) and undoes nothing, so the later write's file stands.
// The bytes fallback holds on any file system, not only where a rename gives a new id: here on the volume of the temporary
// directory (NTFS on the development machine). Callers that write one path from two places at once serialize their writes
// (updateControl; the call timer records, handoff.ts writeTimer).
test("post-M8 sweep review (M7-13): two writes of one path whose rename and check interleave: the later write's file stands and the earlier write is reported failed; with the same bytes both stand", async t => {
  const { root } = await fixture(t);
  const store = new FileRunStore(root);
  const relative = "service/timers/call-record.json";
  await store.writeText(relative, "initial\n");
  const interleave = async (earlier: string, later: string) => {
    const originalRename = fs.rename.bind(fs);
    let laterWrite: Promise<unknown> | null = null;
    const mocked = t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
      await originalRename(...args);
      // The earlier write's rename is done and its check has not run: the later write runs whole now (its own rename passes through).
      if (laterWrite) return;
      laterWrite = store.writeText(relative, later).then(() => "done", (error: unknown) => error);
      await laterWrite;
    });
    const first = await store.writeText(relative, earlier).then(() => "done", (error: unknown) => error);
    mocked.mock.restore();
    return { first, later: await laterWrite, onDisk: await fs.readFile(path.join(root, relative), "utf8"), left: await fs.readdir(path.join(root, "service", "timers")) };
  };
  const differing = await interleave("EARLIER-EXTENSION\n", "LATER-END\n");
  assert.equal(differing.later, "done");
  assert.ok(differing.first instanceof StorageIoError && /names another file than the one written/.test(differing.first.message), String(differing.first));
  assert.equal(differing.onDisk, "LATER-END\n", "the later write's file stands; the failed write undid nothing");
  assert.deepEqual(differing.left, ["call-record.json"], "no temporary file is left");
  const same = await interleave("SAME-BYTES\n", "SAME-BYTES\n");
  assert.deepEqual([same.first, same.later, same.onDisk], ["done", "done", "SAME-BYTES\n"], "another file with exactly the bytes written stands, on this volume as on FAT");
});

test("M13a part D review fix: removeFile removes one regular task file, through the write hook; a missing path is left (false); a directory, a path through a junction and a path under inherited/ are refused", async t => {
  const { directory, root } = await fixture(t);
  const hooked: string[] = [];
  const store = new FileRunStore(root, { beforeWrite: (relative, mutation) => { hooked.push(`${mutation}:${relative}`); } });
  await store.writeText("final/local-conclusion-2.md", "x");
  hooked.length = 0;
  assert.equal(await store.removeFile("final/local-conclusion-2.md"), true);
  assert.deepEqual(hooked, ["write:final/local-conclusion-2.md"], "the removal passes the write hook first");
  assert.equal(await store.exists("final/local-conclusion-2.md"), false);
  assert.equal(await store.removeFile("final/local-conclusion-2.md"), false, "a missing path is left");
  await assert.rejects(store.removeFile("final"), /Only a regular file is removed/);
  assert.ok((await fs.stat(path.join(root, "final"))).isDirectory());
  await assert.rejects(store.removeFile("inherited/run/state.json"), /inherited/);
  const outside = path.join(directory, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "kept.md"), "outside");
  await fs.symlink(outside, path.join(root, "linked"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(store.removeFile("linked/kept.md"), /Symbolic links and junctions/);
  assert.equal(await fs.readFile(path.join(outside, "kept.md"), "utf8"), "outside");
  // A hook that fails (an injected failure or crash) leaves the file.
  await store.writeText("final/local-conclusion-3.md", "y");
  const failing = new FileRunStore(root, { beforeWrite: () => { throw Object.assign(new Error("injected failure"), { code: "EIO" }); } });
  await assert.rejects(failing.removeFile("final/local-conclusion-3.md"), /injected failure/);
  assert.equal(await store.readText("final/local-conclusion-3.md"), "y");
});
