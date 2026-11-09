// Crash and write-failure injection matrix of M7 (standing rule: every new persistent write joins the
// matrix): a tool round of the real source tools (acquire and extract, search, write_file over an existing
// file, read_file) followed by a delivery. Each write M7 added is injected twice, as a failed write and as
// a crash (that write and every later one fail, as if the process had died): the original, the extracted
// text, the search results, the HTTP receipts and archive inventory, the kept previous version, the
// working file, the registry lines of run/files.jsonl, the reading record, and the saved tool outputs. The
// task is then reopened as after a restart and driven to delivery. Nothing registered lacks its bytes, no
// external request is sent twice, no operation runs twice, the round is counted once, and the run pauses
// only for the engine's own writes (storage_io, charter 7.1); a failure inside a tool is that tool's result,
// which says what happened (M7 review): a task file that could not be written ends the operation with its
// name and what was kept, and a registration or a reading record that could not be written is stated in an
// otherwise unchanged result and tried again before the task's next tool operation (never the generic "The
// tool raised an error"). Replacing a registered path, each registry append failed and crashed, never leaves
// the path without its current registration (M7 review). The shared cache: a failed or interrupted save
// leaves no entry, and the next identical request is sent again. Offline: deny-network shim, injected bytes.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { callPaths } from "../../src/lightweight/calls.js";
import { discardTaskRuntime } from "../../src/lightweight/control.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { readReadingRecords } from "../../src/lightweight/provenance.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import type { StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { SourceCache } from "../../src/lightweight/tools/cache.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { RequestSpacing } from "../../src/lightweight/tools/spacing.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { readFileRegistry } from "../../src/lightweight/userFiles.js";
import { armedInjector } from "./helpers/armedInjector.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { atomFeed, FIXTURE, FixtureTransport, sourceArchive, tar, toolsFixture, VirtualClock, type Answer } from "./helpers/sourceFixtures.js";
import { assertInvariants, CRASHED_PID, newTask, readJson, readText, restart, restartedStore, tempDirectory } from "./helpers/taskFixture.js";

const FIRST: StageId = "reference_intake";
const M7_WRITE = (relative: string) => /^(?:sources|tool-receipts|history)\//.test(relative) || /^run\/(?:files|reading)\.jsonl$/.test(relative)
  || /\/ops\/\d+\.output\.txt$/.test(relative) || relative === "working/a.txt";
const ENTRIES = [{ tool: "acquire", url: "2512.01836" }, { tool: "search", query: "all:synthetic" }, { tool: "write_file", path: "working/a.txt", content: "second version\n" }, { tool: "read_file", path: "working/a.txt" }];
const DELIVERY = structuredAnswer({ body: `${FIXTURE}\nDelivered after the tool round.\n`, note: "Note.\n" });
const script = (url: string): Answer => (url.includes("export.arxiv.org") ? { body: atomFeed([{ id: "2401.00001", title: "Synthetic", summary: "abstract" }]) } : { body: sourceArchive() });

function sourceTools(store?: object, cacheRoot: string | null = null, cacheBeforeWrite?: (relative: string) => void) {
  const clock = new VirtualClock();
  const transport = new FixtureTransport(clock, script);
  return { transport, tools: new SourceTools({ cacheRoot, fetch: transport.fetch, clock, arxivSpacing: new RequestSpacing(3000, clock), ...(store ? { store } : {}), ...(cacheBeforeWrite ? { cacheBeforeWrite } : {}) }) };
}
const author = () => new ScriptedProvider((request: ProviderRequest) => ({ text: request.requestText.includes("## Tool rounds of this stage") ? DELIVERY : toolBlock(ENTRIES), finishReason: "stop" }));

async function freshTask(t: TestContext): Promise<string> {
  const { root } = await newTask(t);
  await new FileRunStore(root).writeText("working/a.txt", "first version\n");
  return root;
}

async function driveToDelivery(engine: LightweightEngine, root: string): Promise<void> {
  for (let step = 0; step < 12; step++) {
    if ((JSON.parse(await readText(root, "run/state.json")) as { position: { delivered: string[] } }).position.delivered.includes(FIRST)) return;
    const view = await engine.getState();
    if (view.machine.kind === "technical_pause") {
      if (view.machine.cause === "storage_io") assert.equal((await engine.executeExit("retry")).rejection, undefined);
      else if (view.machine.cause === "call_outcome_unknown") {
        const callId = view.openCall!.callId;
        const requestText = await readText(root, callPaths(callId).request);
        const text = requestText.includes("## Tool rounds of this stage") ? DELIVERY : toolBlock(ENTRIES);
        assert.equal((await engine.executeExit("import_manual_answer", { callId, text, declaredAuthorKind: "test-recovery" })).rejection, undefined);
      } else assert.fail(`unexpected pause ${view.machine.cause}: ${view.machine.detail}`);
    } else assert.equal((await engine.advance()).rejection, undefined);
  }
  assert.fail("the stage was not delivered");
}

/** The M7 writes of the scenario, in order (a dry run with an injector that never fires). */
async function m7Writes(t: TestContext): Promise<string[]> {
  const root = await freshTask(t);
  const inject = armedInjector((relative, mutation) => mutation !== "unlock" && M7_WRITE(relative));
  inject.arm(Number.MAX_SAFE_INTEGER, "fail");
  const { tools } = sourceTools({ beforeWrite: inject.hook });
  await new LightweightEngine(root, { provider: author(), tools, store: { beforeWrite: inject.hook } }).advance();
  return inject.state.writes.map(write => write.replace(/call-[0-9a-f-]{36}/g, "<call>").replace(/-[0-9a-f]{8}(?=\/)/g, "-<tag>").replace(/\/\d{8}T\d+Z-/, "/<stamp>-"));
}

test("M7 injection matrix: every new write, failed and crashed; restart and delivery keep the registry, the round and the external requests consistent", async t => {
  const labels = await m7Writes(t);
  assert.ok(labels.length >= 15, `${labels.length} M7 writes: ${labels.join(", ")}`);
  for (const kind of ["sources/acquire-", "sources/search-", "tool-receipts/", "history/working/", "run/files.jsonl", "run/reading.jsonl", ".output.txt"])
    assert.ok(labels.some(label => label.includes(kind)), `the matrix covers ${kind}`);
  const failures: string[] = [];
  for (const mode of ["fail", "crash"] as const) {
    for (const [index, label] of labels.entries()) {
      const cell = `${mode} at write ${index} (${label})`;
      try { await runCell(t, index, mode); }
      catch (error) { failures.push(`${cell}: ${error instanceof Error ? error.message : String(error)}`); }
    }
  }
  assert.deepEqual(failures, []);
});

async function runCell(t: TestContext, index: number, mode: "fail" | "crash"): Promise<void> {
  const root = await freshTask(t);
  const inject = armedInjector((relative, mutation) => mutation !== "unlock" && M7_WRITE(relative));
  inject.arm(index, mode);
  const store = { beforeWrite: inject.hook, lockOwnerPid: CRASHED_PID, isProcessAlive: (pid: number) => pid !== CRASHED_PID };
  const provider = author();
  const first = sourceTools(store);
  await new LightweightEngine(root, { provider, tools: first.tools, store }).advance().catch(() => undefined);
  assert.ok(inject.state.fired, "the injected write was reached");
  const injectedWrite = inject.state.writes.at(-1) ?? "";
  inject.disarm();
  const second = sourceTools();
  const engine = await restart(root, { provider, tools: second.tools, store: restartedStore() });
  await driveToDelivery(engine, root);
  await assertInvariants(root);
  // Nothing registered lacks its bytes; every registered file is on disk as registered.
  const task = new FileRunStore(root);
  for (const file of await readFileRegistry(task)) {
    const bytes = await task.readBytes(file.path);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256, `${file.path} is on disk as registered`);
  }
  // Post-M8 fix M7-15: a text file of an extraction that could not be written leaves the ones written before it registered.
  const extraction = /^write:(sources\/[^/]+\/text)\/\d{4}-/.exec(injectedWrite);
  if (mode === "fail" && extraction) {
    const inUse = new Set((await readFileRegistry(task)).filter(file => file.status === "in_use").map(file => file.path));
    const onDisk = (await fs.readdir(path.join(root, extraction[1]))).map(name => `${extraction[1]}/${name}`);
    assert.deepEqual(onDisk.filter(file => !inUse.has(file)), [], "every text file written before the one that failed is registered");
  }
  // One round; every operation settled once; no external request sent twice.
  const rounds = (await readJson<RoundsFile>(root, "run/rounds.json")).byStage[FIRST]?.answers ?? [];
  assert.equal(rounds.length, 1, "the round is counted once");
  const round = rounds[0].callId;
  for (const position of [1, 2, 3, 4]) {
    const op = await readJson<ToolOpRecord>(root, toolRoundPaths(round).op(position));
    assert.equal(op.status, "result_saved");
    // A tool's own write failures are stated in its result, never as the generic error of the engine (M7 review).
    assert.doesNotMatch(op.result?.summary ?? "", /The tool raised an error/, `operation ${position}: ${op.result?.summary}`);
  }
  const urls = [...first.transport.calls, ...second.transport.calls].map(call => call.url);
  assert.equal(urls.length, new Set(urls).size, `no external request twice: ${urls.join(", ")}`);
  // An operation that had started before the restart is never run again (it is interrupted or its held result saved);
  // only operations that had not started run after it.
  const started = new Set(first.transport.calls.map(call => call.url));
  assert.ok(second.transport.calls.every(call => !started.has(call.url)), "no request of an operation that had started is sent again");
  // The kept previous version is never lost once the working file was replaced.
  const current = await task.readText("working/a.txt");
  if (current !== "first version\n") {
    const history = await fs.readdir(path.join(root, "history", "working")).catch(() => [] as string[]);
    assert.ok(history.length >= 1, "the replaced content is kept");
  }
}

test("M7 cache writes: a failed save or a crash while saving (search and acquire, at the file and before the rename) leaves no usable entry and no false reuse; the result itself says the save failed, and the next identical request is sent again", async t => {
  const failures: string[] = [];
  for (const tool of ["search", "acquire"] as const) {
    for (const [target, mode] of [[0, "fail"], [0, "crash"], [1, "fail"], [1, "crash"]] as const) {
      const cell = `${tool}: ${mode} at cache write ${target}`;
      try {
        // A versioned identifier: an acquire without a version also sends the version lookup, which is never cached (M11a, 0.6.0).
        const cacheRoot = path.join(await tempDirectory(t), "cache");
        let seen = 0, dead = false;
        const hook = (relative: string) => {
          if (dead) throw new Error(`simulated crash while saving ${relative}`);
          if (seen++ === target) { if (mode === "crash") dead = true; throw new Error(`injected ${mode} while saving ${relative}`); }
        };
        const root = await freshTask(t);
        const failing = sourceTools(undefined, cacheRoot, hook);
        const op = (id: string) => ({ opId: `call-00000000-0000-4000-8000-00000000000${id}-op-01`, callId: `call-00000000-0000-4000-8000-00000000000${id}`, stageId: FIRST, position: 1,
          tool, params: tool === "search" ? { query: "all:synthetic" } : { url: "2512.01836v1" }, taskRoot: root, signal: new AbortController().signal });
        const result = await failing.tools.execute(op("1"));
        assert.equal(result.outcome, "completed", result.summary);
        assert.match(result.summary, /Note: the result could not be saved to the shared cache \(.*injected .*\); a later identical request will be sent again\./);
        const entries = await fs.readdir(path.join(cacheRoot, tool)).catch(() => [] as string[]);
        // In this process the failed save removes its staging directory (a real crash leaves it: see the test below).
        assert.deepEqual(entries, [], `nothing remains of the failed save: ${entries.join(", ")}`);
        const healthy = sourceTools(undefined, cacheRoot);
        const again = await healthy.tools.execute(op("2"));
        assert.equal(healthy.transport.count, 1, "the identical request is sent again");
        assert.doesNotMatch(again.summary, /Reused saved result/);
        const third = sourceTools(undefined, cacheRoot);
        assert.match((await third.tools.execute(op("3"))).summary, /Reused saved result/);
        assert.equal(third.transport.count, 0, "saved this time, reused the next time");
        // A saved entry changed on disk is set aside, never served.
        const [key] = (await fs.readdir(path.join(cacheRoot, tool))).filter(name => !name.startsWith(".") && !name.includes(".unusable-"));
        await fs.writeFile(path.join(cacheRoot, tool, key, "001.bin"), "changed on disk");
        const fourth = sourceTools(undefined, cacheRoot);
        assert.doesNotMatch((await fourth.tools.execute(op("4"))).summary, /Reused saved result/);
        assert.equal(fourth.transport.count, 1);
      } catch (error) { failures.push(`${cell}: ${error instanceof Error ? error.message : String(error)}`); }
    }
  }
  assert.deepEqual(failures, []);
});

test("M7 review, shared cache: another operation that saved the same key while this one was saving keeps its entry and this save is no failure; what a crash left (a staging directory) answers nothing and is removed after a day; entries set aside are removed after a week; a file busy for the moment is a miss that leaves the entry in place", async t => {
  const cacheRoot = path.join(await tempDirectory(t), "cache");
  const entry = { kind: "search" as const, key: SourceCache.key("search", { provider: "arxiv", query: "q", maxResults: 10, transport: "injected_test" }), request: { provider: "arxiv", query: "q" },
    obtainedAt: "2026-09-26T00:00:00.000Z", taskId: "lw-00000000-0000-4000-8000-000000000001", opId: "call-x-op-01", transport: "injected_test" as const, response: { url: "https://export.arxiv.org/api/query", httpStatus: 200 } };
  const files = [{ role: "response", bytes: Buffer.from("<feed/>") }];
  // (1) Same key saved by another operation just before this one renames its staging directory into place.
  const other = new SourceCache(cacheRoot);
  const racing = new SourceCache(cacheRoot, { beforeWrite: async relative => { if (relative === `search/${entry.key}`) assert.equal(await other.write({ ...entry, opId: "call-other-op-01" }, files), null); } });
  assert.equal(await racing.write(entry, files), null, "the other operation's entry is kept; this save is not reported as failed");
  const hit = await new SourceCache(cacheRoot).read("search", entry.key, ["response"]);
  assert.equal(hit?.entry.opId, "call-other-op-01");
  assert.deepEqual(await fs.readdir(path.join(cacheRoot, "search")), [entry.key], "no staging directory remains");
  // (2) Leftovers: a staging directory a crash left (with a partial file), young and old, and entries set aside long ago and just now.
  const kindDirectory = path.join(cacheRoot, "search");
  const dayAgo = new Date(Date.now() - 25 * 3_600_000);
  for (const name of [".staging-young", ".staging-old"]) {
    await fs.mkdir(path.join(kindDirectory, name));
    await fs.writeFile(path.join(kindDirectory, name, "001.bin"), "partial");
    if (name === ".staging-old") { await fs.utimes(path.join(kindDirectory, name, "001.bin"), dayAgo, dayAgo); await fs.utimes(path.join(kindDirectory, name), dayAgo, dayAgo); }
  }
  const weekAgo = `${entry.key}.unusable-${Date.now() - 8 * 24 * 3_600_000}`, recent = `${entry.key}.unusable-${Date.now() - 3_600_000}`;
  for (const name of [weekAgo, recent]) await fs.mkdir(path.join(kindDirectory, name));
  const otherKey = SourceCache.key("search", { provider: "arxiv", query: "other", maxResults: 10, transport: "injected_test" });
  assert.equal(await new SourceCache(cacheRoot).read("search", otherKey, ["response"]), null, "a staging directory answers nothing");
  assert.equal(await new SourceCache(cacheRoot).write({ ...entry, key: otherKey }, files), null);
  assert.deepEqual((await fs.readdir(kindDirectory)).sort(), [entry.key, otherKey, ".staging-young", recent].sort(), "the old staging directory and the entry set aside a week ago are removed");
  // (3) A file busy for the moment (another program holds it open): a miss; the entry stays and answers the next read.
  for (const busy of ["entry.json", "001.bin"]) {
    const readFile = fs.readFile;
    const mock = t.mock.method(fs, "readFile", async (...args: Parameters<typeof fs.readFile>) => {
      if (String(args[0]).endsWith(`${path.sep}${busy}`)) throw Object.assign(new Error(`EBUSY: resource busy or locked, open '${String(args[0])}'`), { code: "EBUSY" });
      return readFile(...args);
    });
    assert.equal(await new SourceCache(cacheRoot).read("search", entry.key, ["response"]), null, `${busy} busy: a miss`);
    mock.mock.restore();
    assert.ok((await fs.readdir(kindDirectory)).includes(entry.key), `${busy} busy: the entry is not set aside`);
    assert.equal((await new SourceCache(cacheRoot).read("search", entry.key, ["response"]))?.entry.opId, "call-other-op-01", `${busy} busy: the next read is a hit`);
  }
});

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

test("M7 injection matrix, replacing a registered path (M7 review): write_file over a model-written file with each registry append of the replacement failed and crashed; the path always keeps exactly one registration in use, and a registration that was not written is written before the next tool operation", async t => {
  const failures: string[] = [];
  for (const mode of ["fail", "crash"] as const) {
    for (const target of [0, 1]) {
      const cell = `${mode} at registry append ${target} of the replacement`;
      try {
        const { root } = await newTask(t);
        const inject = armedInjector((relative, mutation) => relative === "run/files.jsonl" && mutation === "append");
        const f = await toolsFixture(t, () => ({ body: "" }), { store: { beforeWrite: inject.hook } });
        assert.equal((await f.run(root, "write_file", { path: "working/a.txt", content: "first version\n" })).outcome, "completed");
        inject.arm(target, mode);
        const second = await f.run(root, "write_file", { path: "working/a.txt", content: "second version\n" })
          .catch((error: unknown) => ({ outcome: "threw", summary: String(error), files: [] as string[] }));
        assert.ok(inject.state.fired, "the injected append was reached");
        inject.disarm();
        // A crash forgets what the process held (as a restart does).
        if (mode === "crash") discardTaskRuntime(root);
        const task = new FileRunStore(root);
        const disk = sha(await task.readBytes("working/a.txt"));
        const inUse = (await readFileRegistry(task)).filter(file => file.path === "working/a.txt" && file.status === "in_use");
        assert.equal(inUse.length, 1, `exactly one registration in use (found ${inUse.length})`);
        if (inUse[0].sha256 !== disk) {
          // Only when the new registration line itself was not written: the one in use describes the previous
          // content, which write_file kept under history/ before replacing it; the result says so.
          assert.equal(target, 0, "the new registration was written, so it is the one in use");
          const kept = (second.files ?? []).find(file => file.startsWith("history/"))!;
          assert.equal(sha(await task.readBytes(kept)), inUse[0].sha256, "the registered bytes are kept under history/");
          assert.match(second.summary, /The registration of working\/a\.txt in run\/files\.jsonl could not be written/);
        }
        // The next tool operation writes a registration still held (never after a crash, which forgot it).
        await f.run(root, "list_files", { path: "working" });
        const after = (await readFileRegistry(task)).filter(file => file.path === "working/a.txt" && file.status === "in_use");
        assert.equal(after.length, 1);
        if (mode === "fail") assert.equal(after[0].sha256, disk, "after a failed write, the next operation registers the bytes on disk");
      } catch (error) { failures.push(`${cell}: ${error instanceof Error ? error.message : String(error)}`); }
    }
  }
  assert.deepEqual(failures, []);
});

test("a registration or a reading record that cannot be written (M7 review): the result says which files are kept without their registration, or that the reading was not recorded, instead of a generic tool error; the lines are written before the task's next tool operation, and nothing pauses", async t => {
  // (1) The registry cannot be appended during a whole acquire (a lock held by another program, a full disk).
  {
    const { root } = await newTask(t);
    let locked = true;
    const hook = (relative: string, mutation: string) => {
      if (locked && relative === "run/files.jsonl" && mutation === "append") throw Object.assign(new Error("injected EBUSY: the registry is locked"), { code: "EBUSY" });
    };
    const f = await toolsFixture(t, () => ({ body: sourceArchive() }), { store: { beforeWrite: hook } });
    const task = new FileRunStore(root);
    const acquired = await f.run(root, "acquire", { url: "2512.01836" });
    assert.equal(acquired.outcome, "completed", acquired.summary);
    const original = acquired.files!.find(file => file.endsWith("/source.tar.gz"))!;
    assert.ok(await task.exists(original), "the original is on disk");
    assert.match(acquired.summary, /The original is kept at sources\/acquire-2512\.01836-[0-9a-f]{8}\/source\.tar\.gz/);
    assert.match(acquired.summary, /The registration of sources\/acquire-2512\.01836-[0-9a-f]{8}\/source\.tar\.gz, sources\/acquire-[^ ]+\/text\/0001-main\.tex, .* in run\/files\.jsonl could not be written \(.*injected EBUSY: the registry is locked\)\. The files are kept as named and read_file reads them; until the registration is written \(it is tried again before this task's next tool operation\), list_files shows no origin for them and later requests do not list them among the task's files\./);
    assert.doesNotMatch(acquired.summary, /raised an error|not obtained/i);
    assert.deepEqual(await readFileRegistry(task), [], "nothing registered yet");
    locked = false;
    const listing = await f.run(root, "list_files", { path: original.slice(0, original.lastIndexOf("/")) });
    assert.match(listing.output!, /source\.tar\.gz \(file, [\d,]+ bytes; retrieved at the model's request from https:\/\/arxiv\.org\/src\/2512\.01836/);
    const registry = await readFileRegistry(task);
    assert.ok(registry.some(file => file.path === original && file.origin === "retrieved"), "the next tool operation wrote the held registrations");
    assert.ok(registry.filter(file => file.origin === "extracted_from_source").length >= 2);
    for (const file of registry) assert.equal(sha(await task.readBytes(file.path)), file.sha256, `${file.path} is on disk as registered`);
  }
  // (2) One failed append: the original's registration is written with the extracted text of the same operation, and the result names nothing.
  {
    const { root } = await newTask(t);
    const inject = armedInjector((relative, mutation) => relative === "run/files.jsonl" && mutation === "append");
    inject.arm(0, "fail");
    const f = await toolsFixture(t, () => ({ body: sourceArchive() }), { store: { beforeWrite: inject.hook } });
    const acquired = await f.run(root, "acquire", { url: "2512.01836" });
    assert.ok(inject.state.fired);
    assert.equal(acquired.outcome, "completed");
    assert.doesNotMatch(acquired.summary, /could not be written|raised an error/);
    const original = acquired.files!.find(file => file.endsWith("/source.tar.gz"))!;
    assert.ok((await readFileRegistry(new FileRunStore(root))).some(file => file.path === original && file.status === "in_use"));
  }
  // (3) The reading record cannot be written: the content is supplied all the same and the record follows with the next operation.
  {
    const { root } = await newTask(t);
    const task = new FileRunStore(root);
    await task.writeText("working/notes.txt", "line one\nline two\n");
    const inject = armedInjector((relative, mutation) => relative === "run/reading.jsonl" && mutation === "append");
    inject.arm(0, "fail");
    const f = await toolsFixture(t, () => ({ body: "" }), { store: { beforeWrite: inject.hook } });
    const read = await f.run(root, "read_file", { path: "working/notes.txt" });
    assert.equal(read.outcome, "completed");
    assert.match(read.output!, /1\| line one\n2\| line two\n/);
    assert.match(read.summary, /The record of this reading in run\/reading\.jsonl could not be written \(.*injected fail.*\); the content was supplied all the same, and the record is tried again before this task's next tool operation\./);
    assert.deepEqual(await readReadingRecords(task), []);
    await f.run(root, "list_files", { path: "working" });
    assert.deepEqual((await readReadingRecords(task)).map(record => [record.path, record.startLine, record.endLine]), [["working/notes.txt", 1, 2]]);
  }
  // (4) Through the engine: the next request tells the model the operation completed and what is not registered; the run does not pause.
  {
    const { root } = await newTask(t);
    let locked = true;
    const hook = (relative: string, mutation: string) => {
      if (locked && relative === "run/files.jsonl" && mutation === "append") throw Object.assign(new Error("injected EIO"), { code: "EIO" });
    };
    const f = await toolsFixture(t, () => ({ body: sourceArchive() }), { store: { beforeWrite: hook } });
    const provider = new ScriptedProvider((request: ProviderRequest) => {
      if (!request.requestText.includes("## Tool rounds of this stage")) return { text: toolBlock([{ tool: "acquire", url: "2512.01836" }]), finishReason: "stop" };
      locked = false;
      return { text: DELIVERY, finishReason: "stop" };
    });
    const engine = new LightweightEngine(root, { provider, tools: f.tools });
    for (let step = 0; step < 4 && !(await engine.getState()).position?.delivered.includes(FIRST); step++) {
      const result = await engine.advance();
      assert.notEqual(result.view.machine.kind, "technical_pause", JSON.stringify(result.view.machine));
    }
    const next = provider.requests[1].requestText;
    assert.match(next, /Entry 1 \(acquire\): completed\. Obtained arXiv 2512\.01836/);
    assert.match(next, /The registration of sources\/acquire-2512\.01836-[0-9a-f]{8}\/source\.tar\.gz, .* in run\/files\.jsonl could not be written \(.*injected EIO\)/);
    assert.doesNotMatch(next, /The tool raised an error/);
    assert.ok((await engine.getState()).position?.delivered.includes(FIRST), "the stage was delivered without a pause");
  }
});

/** The upload of the M7-15 tests: a TeX archive of four files, so an extraction writes four text files one after another. */
const FOUR_FILES = gzipSync(tar(["main", "a", "b", "c"].map(name => ({ name: `${name}.tex`, content: `\\section{${name.toUpperCase()}}\n${FIXTURE} ${name}\n` }))));
const FOUR_FILES_UPLOAD = "uploads/file-00000000-0000-4000-8000-0000000000a1/source.tar.gz";

// Post-M8 sweep review: the title said "a crash there … leaves them stated or registered the same way"; its second case is
// only the in-process part of a crash (every later write fails, and the catch around the loop still runs). A process that
// really dies between two text files leaves the text written before without a registration: the next test pins that limit.
test("post-M8 fix M7-15: a text file of an extraction that cannot be written ends the operation, and the text files written before it are registered (run/files.jsonl and the disk agree); the extraction counts as cut short, so the same bytes are extracted again; when every later write fails as well (the in-process part of a crash), or on a stop between two files, they are stated or registered the same way", async t => {
  const fourFiles = FOUR_FILES;
  const upload = FOUR_FILES_UPLOAD;
  const extractedText = (relative: string, mutation: string) => mutation === "write" && /^sources\/extract-[^/]+\/\d{4}-/.test(relative);
  /** The extracted text files on disk and the in-use registrations of extracted text, each sorted. */
  const agreement = async (root: string) => {
    const task = new FileRunStore(root);
    const registered = (await readFileRegistry(task)).filter(file => file.status === "in_use" && file.origin === "extracted_from_source");
    const onDisk: string[] = [];
    for (const directory of (await fs.readdir(path.join(root, "sources")).catch(() => [] as string[])).filter(name => name.startsWith("extract-")))
      for (const name of await fs.readdir(path.join(root, "sources", directory))) onDisk.push(`sources/${directory}/${name}`);
    for (const file of registered) assert.equal(sha(await task.readBytes(file.path)), file.sha256, `${file.path} is on disk as registered`);
    return { registered: registered.map(file => file.path).sort(), onDisk: onDisk.sort(), files: registered };
  };
  const taskWithUpload = async (t: TestContext) => {
    const { root } = await newTask(t);
    await new FileRunStore(root).writeText(upload, fourFiles);
    return root;
  };
  await t.test("the second text file cannot be written: the first is registered, with the four files the extraction produced", async t => {
    const root = await taskWithUpload(t);
    const inject = armedInjector(extractedText);
    const f = await toolsFixture(t, () => ({ body: "" }), { store: { beforeWrite: inject.hook } });
    inject.arm(1, "fail");
    const failed = await f.run(root, "extract_source", { path: upload });
    assert.ok(inject.state.fired, "the second text file's write was reached");
    assert.equal(failed.outcome, "failed");
    assert.match(failed.summary, /^A task file could not be written \([^)]*0002-a\.tex[^)]*\), so the operation stopped there\. Kept before that: sources\/extract-source\.tar\.gz-[0-9a-f]{8}\/0001-main\.tex\./);
    // M9 (the wording the post-M8 sweep review left): extract_source sends no request; what it keeps is its archive inventory.
    assert.match(failed.summary, / Its archive inventory is kept in tool-receipts\/call-[0-9a-f-]+-op-01\/\./);
    assert.doesNotMatch(failed.summary, /HTTP receipts/);
    assert.doesNotMatch(failed.summary, /The registration of .* could not be written/, "the file kept is registered, so nothing is said to be unregistered");
    const { registered, onDisk, files } = await agreement(root);
    assert.equal(onDisk.length, 1, onDisk.join(", "));
    assert.deepEqual(registered, onDisk, "every extracted text file on disk is registered");
    assert.deepEqual([files[0].extraction?.fileCount, files[0].extraction?.from], [4, upload], "the registration records the four files the extraction produced");
    // The same bytes again: the earlier extraction is not whole, so it is extracted again and the result says why.
    const again = await f.run(root, "extract_source", { path: upload });
    assert.equal(again.outcome, "completed", again.summary);
    assert.match(again.summary, /An earlier extraction of the same bytes in this task \(operation call-[0-9a-f-]+-op-01\) is not whole in the file registry \(1 of its 4 text files registered, in use and unchanged\), so the text was extracted again\./);
    const after = await agreement(root);
    assert.equal(after.onDisk.length, 5);
    assert.deepEqual(after.registered, after.onDisk);
  });
  // The injector's "crash" mode fails this write and every later one while the process lives on, so the catch around the loop
  // still runs and holds the registration. A real crash never gets there: the process is gone before the catch, nothing is
  // held, and the text written before stays without a registration (the next test). A restart forgets a held line as well
  // (M7's known limit R1).
  await t.test("every later write fails as well (the in-process part of a crash): the registration of the file written before cannot be written either; the result says so, and the held line is written before the task's next tool operation in the same process", async t => {
    const root = await taskWithUpload(t);
    const inject = armedInjector(extractedText);
    const f = await toolsFixture(t, () => ({ body: "" }), { store: { beforeWrite: inject.hook } });
    inject.arm(1, "crash");
    const failed = await f.run(root, "extract_source", { path: upload });
    assert.ok(inject.state.fired);
    inject.disarm();
    assert.equal(failed.outcome, "failed");
    assert.match(failed.summary, /Kept before that: (sources\/extract-[^ ]+\/0001-main\.tex)\..* The registration of \1 in run\/files\.jsonl could not be written \(.*simulated crash.*\)\. The file is kept as named and read_file reads it; until the registration is written \(it is tried again before this task's next tool operation\), list_files shows no origin for it/);
    assert.deepEqual((await agreement(root)).registered, [], "nothing registered yet");
    await f.run(root, "list_files", { path: "sources" });
    const { registered, onDisk } = await agreement(root);
    assert.equal(onDisk.length, 1);
    assert.deepEqual(registered, onDisk, "the next tool operation wrote the held registration");
  });
  await t.test("a stop between two text files: the operation is interrupted, and the file written before the stop is registered", async t => {
    const root = await taskWithUpload(t);
    const controller = new AbortController();
    const hook = (relative: string, mutation: string) => { if (extractedText(relative, mutation) && /\/0001-/.test(relative)) controller.abort(new Error("The user stopped the run.")); };
    const f = await toolsFixture(t, () => ({ body: "" }), { store: { beforeWrite: hook } });
    await assert.rejects(f.run(root, "extract_source", { path: upload }, { signal: controller.signal }), /The user stopped the run/);
    const { registered, onDisk } = await agreement(root);
    assert.equal(onDisk.length, 1);
    assert.deepEqual(registered, onDisk, "the file written before the stop is registered");
  });
});

// Post-M8 sweep review (M7-15): what the catch of M7-15 cannot close. A process that dies between two extracted text files (a
// crash, a shutdown, a killed process) never reaches the catch: the text written before stays on disk without a registration,
// nothing holds one or writes it later, and the next extraction of the same bytes goes to a directory of its own, since only
// registrations make an earlier extraction known (M7's known limit R1: a registration only ever follows the bytes).
test("post-M8 sweep review (M7-15): a process that dies between two extracted text files leaves the text written before on disk without a registration, and nothing writes one later; the same bytes are extracted again into a directory of their own (known limit, M7 R1)", async t => {
  const { root } = await newTask(t);
  await new FileRunStore(root).writeText(FOUR_FILES_UPLOAD, FOUR_FILES);
  const marker = path.join(await tempDirectory(t), "exited-at.txt");
  const opId = "call-00000000-0000-4000-8000-0000000000e1-op-01";
  const module = (relative: string) => JSON.stringify(new URL(relative, import.meta.url).href);
  // The child process runs the real source tools and exits (exit code 137) in the store's hook before the second text file.
  const code = `import ${module("../offline-audit/deny-network.mjs")};
    import { writeFileSync } from "node:fs";
    import { SourceTools } from ${module("../../src/lightweight/tools/sources.ts")};
    const exitAt = (relative, mutation) => {
      if (mutation === "write" && /^sources\\/extract-[^/]+\\/0002-/.test(relative)) { writeFileSync(${JSON.stringify(marker)}, relative); process.exit(137); }
    };
    const tools = new SourceTools({ cacheRoot: null, fetch: async () => { throw new Error("no request is expected"); }, store: { beforeWrite: exitAt } });
    await tools.execute({ opId: ${JSON.stringify(opId)}, callId: ${JSON.stringify(opId.replace(/-op-\d+$/, ""))}, stageId: "reference_intake", position: 1,
      tool: "extract_source", params: { path: ${JSON.stringify(FOUR_FILES_UPLOAD)} }, taskRoot: ${JSON.stringify(root)}, signal: new AbortController().signal, requestedBy: "model" });
    writeFileSync(${JSON.stringify(marker)}, "the extraction ended and the process did not exit");`;
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { cwd: fileURLToPath(new URL("../..", import.meta.url)), stdio: "pipe", windowsHide: true, env });
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += String(chunk); });
  const guard = setTimeout(() => child.kill(), 60_000);
  const [exitCode] = await once(child, "close") as [number | null];
  clearTimeout(guard);
  assert.equal(exitCode, 137, stderr);
  const exitedAt = await fs.readFile(marker, "utf8");
  assert.match(exitedAt, /^sources\/extract-source\.tar\.gz-[0-9a-f]{8}\/0002-a\.tex$/);
  const directory = path.posix.dirname(exitedAt);
  const textOnDisk = async (relative: string) => (await fs.readdir(path.join(root, relative))).filter(name => !name.startsWith(".")).map(name => `${relative}/${name}`).sort();
  const extracted = async () => (await readFileRegistry(new FileRunStore(root))).filter(file => file.origin === "extracted_from_source").map(file => file.path).sort();
  assert.deepEqual(await textOnDisk(directory), [`${directory}/0001-main.tex`], "the text written before the exit is on disk");
  assert.deepEqual(await extracted(), [], "and it has no registration: the process was gone before the catch that registers it");
  // The next tool operation (in another process, which never held a line) writes none, and list_files shows no origin for it.
  const f = await toolsFixture(t, () => ({ body: "" }));
  const listing = await f.run(root, "list_files", { path: directory });
  assert.equal(listing.outcome, "completed", listing.summary);
  assert.match(listing.output!.split("\n").find(line => line.includes("0001-main.tex")) ?? "", /^- \S+\/0001-main\.tex \(file, \d+ bytes\)$/, listing.output);
  assert.doesNotMatch(listing.output!, /\.tmp\b/, "the temporary file the exit left is not listed");
  assert.deepEqual(await extracted(), []);
  // The same bytes again: no registration names the earlier extraction, so it is extracted again, whole, into a directory of its own.
  const again = await f.run(root, "extract_source", { path: FOUR_FILES_UPLOAD });
  assert.equal(again.outcome, "completed", again.summary);
  assert.match(again.summary, /^4 text files extracted from /);
  assert.doesNotMatch(again.summary, /An earlier extraction of the same bytes/);
  const registered = await extracted();
  assert.equal(registered.length, 4, registered.join(", "));
  assert.ok(registered.every(file => !file.startsWith(`${directory}/`)), "the new extraction is in a directory of its own");
  assert.deepEqual(await textOnDisk(directory), [`${directory}/0001-main.tex`], "the text of the process that died stays, without a registration");
});

// Post-M8 sweep review (M7-15): "Kept before that" lists what an operation had already kept, and the registry has only the files
// an operation produced. The kept previous version of a working file is never registered on its own: the registration of the
// file that replaces it names it (previousVersion), and a failed write_file never wrote that registration (sources.ts, header).
test("post-M8 sweep review (M7-15): a failed write_file lists the kept previous version of the working file, which no registration names; a write that succeeds names its own kept version only as the previousVersion of the new file's registration", async t => {
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  await store.writeText("working/notes.md", "old notes\n");
  const inject = armedInjector((relative, mutation) => mutation === "write" && relative === "working/notes.md");
  const f = await toolsFixture(t, () => ({ body: "" }), { store: { beforeWrite: inject.hook } });
  inject.arm(0, "fail");
  const failed = await f.run(root, "write_file", { path: "working/notes.md", content: "new notes\n" });
  assert.ok(inject.state.fired, "the write of the working file was reached");
  assert.equal(failed.outcome, "failed");
  const kept = /^A task file could not be written \([^)]*working\/notes\.md[^)]*\), so the operation stopped there\. Kept before that: (history\/working\/[^ ,]+\/notes\.md)\./.exec(failed.summary)?.[1];
  assert.ok(kept, failed.summary);
  assert.deepEqual(failed.files, [kept]);
  assert.equal(await fs.readFile(path.join(root, ...kept.split("/")), "utf8"), "old notes\n", "the kept version is on disk");
  assert.equal(await fs.readFile(path.join(root, "working", "notes.md"), "utf8"), "old notes\n", "the working file is unchanged");
  const naming = async (relative: string) => (await readFileRegistry(store)).filter(file => file.path === relative || file.previousVersion === relative);
  assert.deepEqual(await naming(kept), [], "no registration names the kept version");
  const done = await f.run(root, "write_file", { path: "working/notes.md", content: "new notes\n" });
  assert.equal(done.outcome, "completed", done.summary);
  const registry = await readFileRegistry(store);
  assert.deepEqual(registry.map(file => [file.path, file.origin]), [["working/notes.md", "model_written"]], "only the working file is registered");
  assert.match(registry[0].previousVersion ?? "", /^history\/working\/[^/]+\/notes\.md$/);
  assert.notEqual(registry[0].previousVersion, kept, "the successful write kept a version of its own");
  assert.deepEqual(await naming(kept), [], "the version the failed write kept stays unnamed");
});
