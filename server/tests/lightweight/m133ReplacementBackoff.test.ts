// SYNTHETIC / NOT RESEARCH. Full production store module in isolated VMs, real temporary files,
// real path/identity checks and native rename on success; only timers and controlled rename errors differ.
// The periodic model demonstrates one phase-lock mechanism, not the cause of a real Windows failure,
// unconditional recovery, a 950 ms elapsed-time deadline or a whole-suite performance improvement.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import fsCallbacks, { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { validateRunState } from "../../src/lightweight/state.js";
import type { StoreOptions } from "../../src/lightweight/store.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const OLD = [10, 20, 40, 80, 160, 320, 320] as const;
const PHASE_DIVERSE = [11, 23, 47, 83, 157, 313, 316] as const;
const SHARED_NAME = "WINDOWS_RENAME_RETRY_DELAYS_MS";
const ATOMIC_NAME = "WINDOWS_ATOMIC_REPLACEMENT_RETRY_DELAYS_MS";
const OLD_BYTES = Buffer.from("SYNTHETIC STORE FIXTURE - NOT RESEARCH\noriginal complete bytes\n");
const NEW_BYTES = Buffer.from("SYNTHETIC STORE FIXTURE - NOT RESEARCH\nnew complete bytes\n");
const WINDOWS = { skip: process.platform !== "win32" && "Exercises the actual store's Windows-only sharing retry policy", concurrency: false };
const storeFile = fileURLToPath(new URL("../../src/lightweight/store.ts", import.meta.url));
const source = await fs.readFile(storeFile, "utf8");
const ast = ts.createSourceFile(storeFile, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const require = createRequire(import.meta.url);

function declaration(name: string): ts.VariableDeclaration | undefined {
  for (const statement of ast.statements) if (ts.isVariableStatement(statement))
    for (const item of statement.declarationList.declarations)
      if (ts.isIdentifier(item.name) && item.name.text === name) return item;
  return undefined;
}
function numbers(item: ts.VariableDeclaration): number[] {
  let value = item.initializer;
  while (value && (ts.isAsExpression(value) || ts.isParenthesizedExpression(value))) value = value.expression;
  assert.ok(value && ts.isArrayLiteralExpression(value));
  return value.elements.map(element => { assert.ok(ts.isNumericLiteral(element)); return Number(element.text); });
}
function identifiers(name: string): ts.Identifier[] {
  const result: ts.Identifier[] = [];
  const visit = (node: ts.Node) => { if (ts.isIdentifier(node) && node.text === name) result.push(node); ts.forEachChild(node, visit); };
  visit(ast); return result;
}
const atomic = declaration(ATOMIC_NAME);
// The negative control changes only the optional atomic-table initializer in a private source string.
// It does not edit a file, alter a production retry loop or replace any filesystem/path-check implementation.
const oldControlSource = atomic?.initializer
  ? source.slice(0, atomic.initializer.getStart(ast)) + `[${OLD.join(", ")}] as const` + source.slice(atomic.initializer.end)
  : source;
function compile(text: string): string {
  const result = ts.transpileModule(text, { fileName: storeFile, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
  assert.deepEqual((result.diagnostics ?? []).filter(item => item.category === ts.DiagnosticCategory.Error), []);
  return result.outputText;
}
// Code-only compilation is once per immutable source string in this process, not once per case.
const productionCode = compile(source), oldControlCode = oldControlSource === source ? productionCode : compile(oldControlSource);

interface Attempt { at: number; from: string; to: string; error: Error | null; freshChecks: string[] }
interface StoreLike { writeText(relative: string, content: Uint8Array): Promise<void> }
type Fault = (at: number, number: number) => string | null;
function components(filename: string): string[] {
  const filesystemRoot = path.parse(filename).root, result = [filesystemRoot];
  for (const name of path.relative(filesystemRoot, filename).split(path.sep).filter(Boolean)) result.push(path.join(result[result.length - 1], name));
  return result;
}
async function fixture(t: TestContext, fault: Fault, code = productionCode,
  afterWait?: (attempts: readonly Attempt[]) => Promise<void>) {
  const root = await tempDirectory(t), target = path.join(root, "meta.json");
  await fs.writeFile(target, OLD_BYTES);
  const originalIdentity = await fs.lstat(target, { bigint: true });
  const attempts: Attempt[] = [], delays: number[] = [], unlinks: string[] = [], checks: string[] = [], timerErrors: unknown[] = [];
  let clock = 0, writes = 0;
  const promiseFs = { ...fs,
    rename: async (from: string, to: string) => {
      if (to !== target) return fs.rename(from, to);
      const errorCode = fault(clock, attempts.length + 1);
      const error = errorCode === null ? null : Object.assign(new Error(`SYNTHETIC sharing model: ${errorCode}`),
        { code: errorCode, syscall: "rename", path: from, dest: to });
      attempts.push({ at: clock, from, to, error, freshChecks: checks.splice(0) });
      if (error) throw error;
      await fs.rename(from, to); // Never fabricate successful publication.
    },
    unlink: async (filename: string) => { unlinks.push(filename); return fs.unlink(filename); },
  };
  const callbackFs = { ...fsCallbacks, promises: promiseFs, lstat: (...args: unknown[]) => {
    if ((args[1] as { bigint?: unknown } | undefined)?.bigint === true) checks.push(String(args[0]));
    return Reflect.apply(fsCallbacks.lstat, fsCallbacks, args);
  } };
  const output: Record<string, unknown> = {};
  runInNewContext(code, { exports: output, module: { exports: output },
    require: (name: string) => name === "node:fs" ? callbackFs : name === "./state.js" ? { validateRunState } : require(name),
    process, Buffer, Error, Uint8Array,
    setTimeout: (callback: (...args: unknown[]) => void, ms: number, ...args: unknown[]) => {
      delays.push(ms);
      return setImmediate(() => {
        clock += ms; // Virtual wait only: native IO and inspect cost deliberately do not advance this model.
        Promise.resolve().then(() => afterWait?.(attempts)).then(() => callback(...args), error => {
          timerErrors.push(error); callback(...args); // Do not turn a failed test hook into a hanging store write.
        });
      });
    }, clearTimeout: (handle: NodeJS.Immediate) => clearImmediate(handle),
  }, { timeout: 5_000, filename: storeFile });
  const Store = output.FileRunStore as new (directory: string, options?: StoreOptions) => StoreLike;
  const store = new Store(root, { beforeWrite(relative, mutation) { if (relative === "meta.json" && mutation === "write") writes++; } });
  return { root, target, store, attempts, delays, unlinks, originalIdentity, timerErrors, writes: () => writes };
}

function assertAttempts(f: Awaited<ReturnType<typeof fixture>>): void {
  assert.ok(f.attempts.length >= 1 && f.attempts.length <= 8);
  const firstSource = f.attempts[0].from;
  for (const [index, event] of f.attempts.entries()) {
    assert.equal(event.from, firstSource, "all retries keep the same already-written temporary source");
    assert.equal(event.to, f.target);
    assert.equal(path.dirname(event.from), path.dirname(event.to));
    const expected = [...new Set([...components(event.from), ...components(event.to)])];
    assert.deepEqual(event.freshChecks.slice(-expected.length), expected, "each attempt follows a newly dispatched complete path check");
    if (index > 0) assert.deepEqual(event.freshChecks, expected, "a retry does not reuse path facts");
  }
  assert.equal(f.writes(), 1, "internal rename retries remain one whole producer write");
  assert.equal(f.unlinks.includes(f.target), false, "never unlink the destination to force success");
  assert.deepEqual(f.timerErrors, []);
}
async function assertRetained(f: Awaited<ReturnType<typeof fixture>>): Promise<void> {
  assert.deepEqual(await fs.readFile(f.target), OLD_BYTES);
  const actual = await fs.lstat(f.target, { bigint: true });
  assert.deepEqual([actual.dev, actual.ino], [f.originalIdentity.dev, f.originalIdentity.ino]);
}
async function rejected(f: Awaited<ReturnType<typeof fixture>>, errorCode: string): Promise<void> {
  await assert.rejects(f.store.writeText("meta.json", NEW_BYTES), error => {
    const failure = error as Error & { code?: string; cause?: unknown };
    assert.equal(failure.name, "StorageIoError"); assert.equal(failure.code, errorCode);
    assert.equal(failure.cause, f.attempts.at(-1)!.error, "terminal injected native-seam rejection remains the original cause");
    return true;
  });
  assertAttempts(f); await assertRetained(f);
  assert.deepEqual(f.unlinks, [f.attempts[0].from], "only the failed write's own temporary path is cleaned up");
  assert.deepEqual(await fs.readdir(f.root), ["meta.json"]);
}

test("atomic replacement escapes the declared periodic sharing model; original schedule is its negative control (SYNTHETIC)", WINDOWS, async t => {
  const periodic: Fault = at => at % 5 < 2 ? "EPERM" : null;
  const control = await fixture(t, periodic, oldControlCode);
  await rejected(control, "EPERM");
  assert.deepEqual(control.attempts.map(event => event.at), [0, 10, 30, 70, 150, 310, 630, 950]);
  assert.deepEqual(control.delays, OLD);
  const actual = await fixture(t, periodic);
  await actual.store.writeText("meta.json", NEW_BYTES); // This assertion fails on unchanged old production source.
  assertAttempts(actual);
  assert.deepEqual(actual.attempts.map(event => [event.at, event.error === null]), [[0, false], [11, false], [34, true]]);
  assert.deepEqual(actual.delays, [11, 23]);
  assert.deepEqual(await fs.readFile(actual.target), NEW_BYTES);
  assert.deepEqual(actual.unlinks, []);
  assert.deepEqual(await fs.readdir(actual.root), ["meta.json"]);
});

for (const errorCode of ["EPERM", "EACCES", "EBUSY"] as const)
  test(`persistent ${errorCode}: exactly eight attempts, 950 ms nominal waits, old destination retained`, WINDOWS, async t => {
    const f = await fixture(t, () => errorCode);
    await rejected(f, errorCode);
    assert.equal(f.attempts.length, 8); assert.equal(f.delays.length, 7);
    assert.equal(f.delays.reduce((sum, value) => sum + value, 0), 950);
  });

for (const errorCode of ["EIO", "ENOENT"] as const)
  test(`non-sharing ${errorCode}: one attempt, no wait or retry`, WINDOWS, async t => {
    const f = await fixture(t, () => errorCode);
    await rejected(f, errorCode);
    assert.equal(f.attempts.length, 1); assert.deepEqual(f.delays, []);
  });

test("replacement retry rechecks a substituted temporary inode before any second publication attempt", WINDOWS, async t => {
  let replaced = false, backup = "";
  const f = await fixture(t, () => "EPERM", productionCode, async attempts => {
    assert.equal(replaced, false, "the identity guard should reject before another wait");
    const temporary = attempts[0].from, before = await fs.lstat(temporary, { bigint: true });
    backup = `${temporary}.kept`;
    await fs.rename(temporary, backup);
    await fs.writeFile(temporary, "SYNTHETIC substituted temporary bytes", { flag: "wx" });
    const after = await fs.lstat(temporary, { bigint: true });
    assert.ok(before.dev !== after.dev || before.ino !== after.ino, "replacement really has a different file identity");
    replaced = true;
  });
  await assert.rejects(f.store.writeText("meta.json", NEW_BYTES), /temporary file changed after it was written/i);
  assert.equal(replaced, true); assert.equal(f.attempts.length, 1); assert.equal(f.delays.length, 1);
  assertAttempts(f); await assertRetained(f);
  assert.deepEqual(await fs.readFile(backup), NEW_BYTES, "the original written file remains separate from the rejected substitute");
  assert.deepEqual(f.unlinks, [f.attempts[0].from]);
  assert.deepEqual((await fs.readdir(f.root)).sort(), ["meta.json", path.basename(backup)].sort());
});

test("only the atomic-replacement table may change; shared retry consumers retain their original schedule", () => {
  const shared = declaration(SHARED_NAME); assert.ok(shared);
  assert.deepEqual(numbers(shared), OLD);
  const storeClass = ast.statements.find((node): node is ts.ClassDeclaration => ts.isClassDeclaration(node) && node.name?.text === "FileRunStore");
  assert.ok(storeClass);
  const method = storeClass.members.find(node => ts.isMethodDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "replaceAtomically");
  assert.ok(method);
  const inside = (node: ts.Node) => node.pos >= method.pos && node.end <= method.end;
  assert.equal(identifiers(SHARED_NAME).filter(node => node !== shared.name && !inside(node)).length, 10,
    "open, moveAside, move, publishInherited and unlock keep their two original shared-table references");
  if (!atomic) {
    // The immutable old-source negative control remains valid: only the periodic-success test must fail.
    assert.equal(identifiers(SHARED_NAME).filter(inside).length, 2);
    return;
  }
  assert.deepEqual(numbers(atomic), PHASE_DIVERSE);
  assert.equal(numbers(atomic).length + 1, 8); assert.equal(numbers(atomic).reduce((sum, value) => sum + value, 0), 950);
  const references = identifiers(ATOMIC_NAME).filter(node => node !== atomic.name);
  assert.equal(references.length, 2); assert.ok(references.every(inside), "no other store operation acquires the new schedule");
  assert.equal(identifiers(SHARED_NAME).filter(inside).length, 0);
});
