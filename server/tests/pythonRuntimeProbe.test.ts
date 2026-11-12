// Neutral interpreter-protocol fixtures: no Python, model, provider or scientific job is started.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import fileSystem, { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test, { type TestContext } from "node:test";
import { StorageService } from "../src/services/storage.js";

type Reply = { stdout?: string; stderr?: string; code?: number; error?: boolean; hang?: boolean };
type ProbeChild = EventEmitter & { stdout: PassThrough; stderr: PassThrough; killed: boolean; kill(): boolean };
async function fixture(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), "ap-python-runtime-probe-"));
  assert.equal(path.dirname(root), path.resolve(tmpdir()));
  t.after(async () => { assert.equal(path.dirname(root), path.resolve(tmpdir())); await rm(root, { recursive: true, force: true }); });
  // Keep these tests independent of a developer's Python/Conda configuration.
  for (const key of ["PYTHON_EXECUTABLE", "PYTHON_PATH", "CONDA_PREFIX", "USERPROFILE", "LOCALAPPDATA"]) {
    const previous = process.env[key];
    delete process.env[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const expected = path.join(root, "venv space 中文", "Scripts", "python.exe");
  await mkdir(path.dirname(expected), { recursive: true });
  await writeFile(expected, "Synthetic interpreter-identity file, never executed.\n");
  // These fixtures start at the bare-launcher candidate. The production
  // application venv has priority, and CI installs it before this suite.
  const appRoot = path.resolve(process.cwd(), "..");
  const applicationCandidates = new Set([
    path.join(appRoot, ".venv", "Scripts", "python.exe"),
    path.join(appRoot, ".venv", "bin", "python"),
  ]);
  const realStat = fileSystem.stat;
  const mock = t.mock.method(fileSystem, "stat", ((...args: Parameters<typeof realStat>) => {
    if (typeof args[0] === "string" && applicationCandidates.has(args[0])) {
      return Promise.reject(Object.assign(new Error("Application venv excluded from this launcher-only fixture"), { code: "ENOENT" }));
    }
    return realStat(...args);
  }) as typeof realStat);
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  return { root, expected, storage: new StorageService() };
}
function mockProbes(t: TestContext, respond: (executable: string) => Reply) {
  const calls: Array<{ executable: string; args: readonly string[]; child: ProbeChild }> = [];
  let firstSpawn!: () => void;
  const spawned = new Promise<void>(resolve => { firstSpawn = resolve; });
  const mocked = t.mock.method(childProcess, "spawn", ((executable: string, args: readonly string[]) => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), killed: false,
      kill() { child.killed = true; queueMicrotask(() => child.emit("close", null)); return true; } });
    calls.push({ executable, args, child });
    firstSpawn();
    queueMicrotask(() => {
      const reply = respond(executable);
      if (reply.hang) return;
      if (reply.error) child.emit("error", new Error("Synthetic spawn failure"));
      child.stdout.end(reply.stdout ?? ""); child.stderr.end(reply.stderr ?? "");
      child.emit("close", reply.code ?? 0);
    });
    return child as unknown as ReturnType<typeof childProcess.spawn>;
  }) as typeof childProcess.spawn);
  syncBuiltinESMExports();
  t.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
  return { calls, spawned };
}
const payload = (executable: string) => JSON.stringify({ executable, version: "Python 3.14.5" });

test("a bare launcher returns its actual absolute interpreter path, preserving spaces, Unicode and venv spelling", async t => {
  const f = await fixture(t);
  const probes = mockProbes(t, () => ({ stdout: `\n ${payload(f.expected)} \n`, stderr: "Neutral startup warning\n" }));
  const runtime = await f.storage.getRuntimeInfo(true, f.root);
  assert.equal(runtime.python.detected, true);
  assert.equal(runtime.python.executable, f.expected);
  assert.equal(runtime.python.source, "python launcher");
  assert.equal(runtime.python.version, "Python 3.14.5");
  assert.equal(path.isAbsolute(runtime.python.executable!), true, "the unchanged lightweight consumer can accept this identity");
  assert.deepEqual(probes.calls.map(call => call.executable), ["py"]);
  assert.deepEqual(probes.calls[0].args.slice(0, 3), ["-I", "-S", "-c"]);
  assert.match(probes.calls[0].args[3], /sys\.executable/);
  assert.equal(await f.storage.getRuntimeInfo(false, f.root), runtime, "capability/execution lookups retain the cached resolved interpreter");
  assert.equal(probes.calls.length, 1);
  const refreshed = await f.storage.getRuntimeInfo(true, f.root);
  assert.equal(refreshed.python.executable, f.expected);
  assert.equal(probes.calls.length, 2, "Rescan still bypasses the cached result");
});

test("malformed, missing, relative and nonfile identities fall through to the next candidate", async t => {
  const f = await fixture(t);
  const cases: Array<[string, unknown]> = [
    ["version text only", "Python 3.14.5"], ["invalid JSON", "{"], ["null", "null"], ["array", "[]"],
    ["no executable", JSON.stringify({ version: "Python 3.14.5" })],
    ["relative path", payload("python.exe")], ["missing file", payload(path.join(f.root, "missing.exe"))],
    ["directory", payload(f.root)], ["control character", payload(f.expected + "\n")],
    ["missing version", JSON.stringify({ executable: f.expected })],
    ["not Python metadata", JSON.stringify({ executable: f.expected, version: "Other 1.0" })],
    ["two JSON documents", payload(f.expected) + "\n" + payload(f.expected)],
  ];
  for (const [name, stdout] of cases) await t.test(name, async sub => {
    const probes = mockProbes(sub, executable => ({ stdout: executable === "py" ? String(stdout) : payload(f.expected) }));
    const runtime = await f.storage.getRuntimeInfo(true, f.root);
    assert.equal(runtime.python.executable, f.expected);
    assert.equal(runtime.python.source, "PATH");
    assert.deepEqual(probes.calls.map(call => call.executable), ["py", "python"]);
  });
});

test("spawn errors and unsuccessful exits cannot turn a version-looking response into success", async t => {
  const f = await fixture(t);
  const probes = mockProbes(t, executable => executable === "py" ? { error: true } : executable === "python"
    ? { stdout: payload(f.expected), code: 1 } : { stdout: payload(f.expected) });
  const runtime = await f.storage.getRuntimeInfo(true, f.root);
  assert.equal(runtime.python.executable, f.expected);
  assert.equal(runtime.python.source, "PATH");
  assert.deepEqual(probes.calls.map(call => call.executable), ["py", "python", "python3"]);
});

test("the existing eight-second probe deadline kills a stalled candidate and proceeds without accepting late output", { timeout: 10_000 }, async t => {
  const f = await fixture(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const probes = mockProbes(t, executable => executable === "py" ? { hang: true } : { stdout: payload(f.expected) });
  const pending = f.storage.getRuntimeInfo(true, f.root);
  await probes.spawned;
  assert.equal(probes.calls[0].executable, "py", "tick the deadline only after the stalled launcher is in flight");
  t.mock.timers.tick(7_999);
  assert.equal(probes.calls[0].child.killed, false);
  t.mock.timers.tick(1);
  assert.equal(probes.calls[0].child.killed, true);
  const runtime = await pending;
  assert.equal(runtime.python.executable, f.expected);
  assert.equal(runtime.python.source, "PATH");
  assert.deepEqual(probes.calls.map(call => call.executable), ["py", "python"]);
  probes.calls[0].child.stdout.end(payload(f.expected));
  probes.calls[0].child.emit("close", 0);
  assert.equal(await f.storage.getRuntimeInfo(false, f.root), runtime);
});

test("no usable identity remains an honest detected:false result and is cached until explicit rescan", async t => {
  const f = await fixture(t);
  const probes = mockProbes(t, () => ({ stdout: "Python 3.14.5" }));
  const runtime = await f.storage.getRuntimeInfo(true, f.root);
  assert.equal(runtime.python.detected, false);
  assert.equal(runtime.python.executable, undefined);
  assert.match(runtime.python.error!, /No usable Python interpreter/);
  const sent = probes.calls.length;
  assert.equal(await f.storage.getRuntimeInfo(false, f.root), runtime);
  assert.equal(probes.calls.length, sent);
  assert.equal((await f.storage.getRuntimeInfo(true, f.root)).python.detected, false);
  assert.equal(probes.calls.length, sent * 2);
});
