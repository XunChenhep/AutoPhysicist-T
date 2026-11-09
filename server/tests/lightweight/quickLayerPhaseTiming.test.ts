// Pure passive-diagnostic checks only. Tiny filesystem inventories are not engine-built
// profiles, validated manifests, scientific results, golden archives or timing baselines.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const repository = fileURLToPath(new URL("../../../", import.meta.url));
const moduleUrl = new URL("../../../tools/lightweight/quick-layer-real-templates.mjs", import.meta.url).href;
const runtime = await import(moduleUrl);
const execute = promisify(execFile);
interface PhaseRow {
  token: string; file: string; phase: string; profile: string | null; aggregate: boolean;
  status: "complete" | "failed"; files: number | null; bytes: number | null;
  startEpochMs: number; endEpochMs: number; durationMs: number;
}
function rows(stdout: string): PhaseRow[] {
  return stdout.split("\n").filter(line => line.startsWith(runtime.REAL_TEMPLATE_PHASE_PREFIX))
    .map(line => JSON.parse(line.slice(runtime.REAL_TEMPLATE_PHASE_PREFIX.length)) as PhaseRow);
}
async function temporary(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-lightweight-phase-pure-"));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("ap-lightweight-phase-pure-"));
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}
async function child(script: string, enabled: boolean) {
  const token = randomUUID();
  const env = runtime.realTemplatePhaseTimingEnvironment(process.env, enabled, token, repository);
  delete env.NODE_TEST_CONTEXT;
  const result = await execute(process.execPath, ["--input-type=module", "--eval", `import * as runtime from ${JSON.stringify(moduleUrl)};\n${script}`],
    { env, windowsHide: true, timeout: 10_000, maxBuffer: 1_048_576 });
  return { ...result, token, rows: rows(result.stdout) };
}

test("nested npm checks can explicitly opt in only the quick layer without changing the absent-env default", () => {
  const configured = { AP_LW_TEST_SHARED_REAL_TEMPLATES: "1", UNRELATED: "kept" };
  assert.equal(runtime.realTemplatesOption([], "quick", null), false);
  assert.equal(runtime.realTemplatesOption([], "quick", repository, configured), true);
  assert.equal(runtime.realTemplatesOption(["--shared-real-templates"], "quick", repository, configured), true);
  assert.throws(() => runtime.realTemplatesOption([], "quick", null, configured), /requiring/);
  for (const value of ["", "0", "true", "2"]) {
    assert.throws(() => runtime.realTemplatesOption([], "quick", repository, { AP_LW_TEST_SHARED_REAL_TEMPLATES: value }), /exactly 1/);
    assert.equal(runtime.realTemplatesOption([], "blind", repository, { AP_LW_TEST_SHARED_REAL_TEMPLATES: value }), false);
  }
  assert.equal(runtime.realTemplatesOption([], "blind", null, configured), false);
  assert.throws(() => runtime.realTemplatesOption(["--shared-real-templates=true"], "quick", repository, configured));
  assert.throws(() => runtime.realTemplatesOption(["--shared-real-templates", "--shared-real-templates"], "quick", repository, configured));
  assert.throws(() => runtime.realTemplatesOption(["--shared-real-templates"], "blind", repository, configured));
  assert.deepEqual(configured, { AP_LW_TEST_SHARED_REAL_TEMPLATES: "1", UNRELATED: "kept" });
});

test("phase timing is one explicit flag; absent/valued/duplicate forms cannot silently enable it", () => {
  assert.equal(runtime.realTemplatePhaseTimingOption([]), false);
  assert.equal(runtime.realTemplatePhaseTimingOption(["--list", "--phase-timing"]), true);
  for (const args of [["--phase-timing=true"], ["--phase-timing", "--phase-timing"], ["--phase-timing", "--phase-timing=false"]])
    assert.throws(() => runtime.realTemplatePhaseTimingOption(args), /single flag/);
});

test("new invocation environment removes inherited diagnostic bindings and uses only its fresh token", () => {
  const inherited = { KEEP: "value", AP_LW_PHASE_TIMING_TOKEN: randomUUID(), AP_LW_PHASE_TIMING_ROOT: repository };
  const token = randomUUID();
  assert.deepEqual(runtime.realTemplatePhaseTimingEnvironment(inherited, false, token, repository), { KEEP: "value" });
  const enabled = runtime.realTemplatePhaseTimingEnvironment(inherited, true, token, repository);
  assert.equal(enabled.AP_LW_PHASE_TIMING_TOKEN, token);
  assert.equal(enabled.AP_LW_PHASE_TIMING_ROOT, repository);
  assert.notEqual(inherited.AP_LW_PHASE_TIMING_TOKEN, token, "caller environment was not changed");
  for (const [badToken, badRoot] of [["old", repository], [token, "relative"]])
    assert.throws(() => runtime.realTemplatePhaseTimingEnvironment({}, true, badToken, badRoot), /binding/);
});

test("successful passive timer returns the exact value once, with wall-only counts and no fabricated CPU", async () => {
  const token = randomUUID(), output: string[] = [], value = { unchanged: true };
  const timer = runtime.createRealTemplatePhaseTimer({ token, root: repository, file: fileURLToPath(import.meta.url) }, (line: string) => output.push(line));
  let calls = 0;
  assert.equal(await timer("source_profile_inventory", () => { calls++; return value; }, { counts: () => ({ files: 2, bytes: 7 }) }), value);
  assert.equal(calls, 1);
  const row = runtime.realTemplatePhaseTimingRow(output[0], token) as PhaseRow;
  assert.ok(row);
  assert.deepEqual([row.status, row.files, row.bytes, row.aggregate], ["complete", 2, 7, false]);
  assert.ok(row.durationMs >= 0 && row.endEpochMs >= row.startEpochMs);
  assert.equal(row.file, "server/tests/lightweight/quickLayerPhaseTiming.test.ts");
  assert.equal(Object.hasOwn(row, "selfCpuMicroseconds"), false);
});

test("finally records synchronous/asynchronous original failures without reading or replacing the error", async () => {
  for (const asynchronous of [false, true]) {
    const output: string[] = [], token = randomUUID();
    const timer = runtime.createRealTemplatePhaseTimer({ token, root: repository }, (line: string) => output.push(line));
    const original = Object.defineProperty({ code: "EIO" }, "message", { get() { throw new Error("error contents must not be inspected"); } });
    const operation = asynchronous ? () => Promise.reject(original) : () => { throw original; };
    await assert.rejects(timer("ordinary_copy", operation), error => error === original);
    const row = runtime.realTemplatePhaseTimingRow(output[0], token) as PhaseRow;
    assert.deepEqual([row.status, row.files, row.bytes], ["failed", null, null]);
    assert.equal(output.length, 1);
    assert.equal(output[0].includes("EIO"), false, "only failed status, not original error payload, is logged");
  }
});

test("failing diagnostic sink/statistics cannot change operation results or original exceptions", async () => {
  const token = randomUUID(), original = new Error("original operation"), value = {};
  const broken = runtime.createRealTemplatePhaseTimer({ token, root: repository }, () => { throw new Error("sink failed"); });
  const details = { counts: () => { throw new Error("statistics failed"); } };
  assert.equal(await broken("inventory", () => value, details), value);
  await assert.rejects(broken("inventory", () => Promise.reject(original), details), error => error === original);
  const output: string[] = [];
  const timer = runtime.createRealTemplatePhaseTimer({ token, root: repository }, (line: string) => output.push(line));
  await timer("inventory", () => value, details);
  const row = runtime.realTemplatePhaseTimingRow(output[0], token) as PhaseRow;
  assert.deepEqual([row.status, row.files, row.bytes], ["complete", null, null], "unavailable counts remain unknown, not zero");
});

test("nested phases are labelled aggregate and preserve invocation binding, not additive CPU attribution", async () => {
  const token = randomUUID(), output: string[] = [];
  const timer = runtime.createRealTemplatePhaseTimer({ token, root: repository }, (line: string) => output.push(line));
  await timer("profile_publish", () => timer("ordinary_copy", () => "result", { profile: "tiny" }), { aggregate: true, profile: "tiny" });
  const parsed = output.map(line => runtime.realTemplatePhaseTimingRow(line, token) as PhaseRow);
  assert.deepEqual(parsed.map(row => [row.phase, row.aggregate, row.profile]), [["ordinary_copy", false, "tiny"], ["profile_publish", true, "tiny"]]);
  assert.ok(parsed[1].startEpochMs <= parsed[0].startEpochMs && parsed[1].endEpochMs >= parsed[0].endEpochMs);
});

test("only well-formed current-token phase rows are consumed; foreign/malformed stdout stays ordinary", async () => {
  const token = randomUUID(), output: string[] = [];
  await runtime.createRealTemplatePhaseTimer({ token, root: repository }, (line: string) => output.push(line))("inventory", () => null);
  assert.ok(runtime.realTemplatePhaseTimingRow(output[0], token));
  assert.equal(runtime.realTemplatePhaseTimingRow(output[0], randomUUID()), null);
  assert.equal(runtime.realTemplatePhaseTimingRow("ordinary stdout\n", token), null);
  assert.equal(runtime.realTemplatePhaseTimingRow(`${runtime.REAL_TEMPLATE_PHASE_PREFIX}{broken`, token), null);
  const original = JSON.parse(output[0].slice(runtime.REAL_TEMPLATE_PHASE_PREFIX.length));
  for (const changed of [{ ...original, files: -1 }, { ...original, durationMs: -1 }, { ...original, selfCpuMicroseconds: 0 }, { ...original, extra: true }])
    assert.equal(runtime.realTemplatePhaseTimingRow(`${runtime.REAL_TEMPLATE_PHASE_PREFIX}${JSON.stringify(changed)}\n`, token), null);
});

test("tiny actual whole-source fingerprints stay fresh and identical with timing off/on; default emits no phase rows", async t => {
  const root = await temporary(t);
  const files = ["server/src/toy.ts", "server/tests/lightweight/helpers/toy.ts", "shared/toy.ts", "package.json", "server/package.json",
    "tools/lightweight/quick-layer-real-templates.mjs", "tools/lightweight/build-real-template-pool.ts", "server/package-lock.json"];
  for (const file of files) {
    const absolute = path.join(root, ...file.split("/"));
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, "synthetic passive unit input\n");
  }
  const script = `console.log('hash: ' + await runtime.realTemplateSourceSha256(${JSON.stringify(root)}));`;
  const off = await child(script, false), on = await child(script, true);
  assert.deepEqual(off.rows, []);
  assert.equal(off.stdout.trim(), on.stdout.split("\n").find(line => line.startsWith("hash: ")));
  const whole = on.rows.find(row => row.phase === "source_whole_fingerprint")!;
  assert.deepEqual([whole.status, whole.files, whole.bytes, whole.aggregate], ["complete", 8, null, true]);
  assert.equal(on.rows.filter(row => row.phase === "source_whole_inventory").length, 3);
  assert.ok(on.rows.every(row => row.token === on.token));
  await fs.writeFile(path.join(root, "server/src/toy.ts"), "changed source must be read\n");
  const changed = await child(script, true);
  assert.notEqual(changed.stdout.split("\n").find(line => line.startsWith("hash: ")), off.stdout.trim());
});

test("tiny profile publication still inventories and makes an independent ordinary copy, with passive nested rows", async t => {
  const root = await temporary(t), source = path.join(root, "tiny-root"), pool = path.join(root, "pool");
  await fs.mkdir(source); await fs.mkdir(pool);
  await fs.writeFile(path.join(source, "plain.txt"), "plain synthetic bytes\n");
  const script = `const result = await runtime.publishRealTemplateProfile(${JSON.stringify(pool)}, 'at-manuscript-review', ${JSON.stringify(source)}, {taskId:'tiny-unit'});
console.log('mechanical-only: ' + result.tree.length);`;
  const observed = await child(script, true);
  assert.deepEqual(observed.rows.map(row => [row.phase, row.status]), [["source_profile_inventory", "complete"], ["ordinary_copy", "complete"],
    ["destination_inventory", "complete"], ["profile_publish", "complete"]]);
  assert.ok(observed.rows.every(row => row.files === 1 && row.bytes === 22));
  const copied = path.join(pool, "at-manuscript-review", "tiny-root", "plain.txt");
  assert.equal((await fs.stat(copied)).nlink, 1);
  assert.deepEqual(await fs.readFile(copied), await fs.readFile(path.join(source, "plain.txt")));
  await fs.writeFile(copied, "independent copy edit\n");
  assert.equal(await fs.readFile(path.join(source, "plain.txt"), "utf8"), "plain synthetic bytes\n");
  assert.equal(await fs.stat(path.join(pool, "at-manuscript-review")).then(() => true), true);
  assert.equal(await fs.readdir(pool).then(names => names.includes("manifest.json")), false, "this toy publication is not a valid engine-built sealed pool");
});

test("manifest-byte and invalid-token failures keep original messages and fail before source/copy, with timing off/on", async t => {
  const root = await temporary(t), pool = path.join(root, "pool");
  await fs.mkdir(pool); await fs.writeFile(path.join(pool, "manifest.json"), "{}\n");
  const script = `try { await runtime.copyRealTemplate(${JSON.stringify(pool)}, 'after-final-report', ${JSON.stringify(root)}, 'not-a-valid-token', '0'.repeat(64), ${JSON.stringify(root)}); }
catch (error) { console.log('original: ' + error.message); }`;
  const off = await child(script, false), on = await child(script, true);
  assert.equal(off.stdout.trim(), "original: shared template manifest bytes changed");
  assert.equal(on.stdout.split("\n").find(line => line.startsWith("original: ")), off.stdout.trim());
  assert.deepEqual(on.rows.map(row => [row.phase, row.status, row.files, row.bytes]), [["manifest_read", "failed", null, null], ["profile_acquisition", "failed", null, null]]);
  assert.deepEqual(await fs.readdir(pool), ["manifest.json"]);
  const invalidToken = `try { await runtime.readRealTemplateManifest(${JSON.stringify(pool)}, 'not-a-valid-token', (await import('node:crypto')).createHash('sha256').update('{}\\n').digest('hex'), ${JSON.stringify(root)}); }
catch (error) { console.log('original: ' + error.message); }`;
  const rejected = await child(invalidToken, true);
  assert.ok(rejected.stdout.includes("original: invalid real template manifest"));
  assert.deepEqual(rejected.rows.map(row => [row.phase, row.status]), [["manifest_read", "failed"]]);
});

test("--list with/without phase opt-in keeps exactly the file set/order and creates no TEMP/pool or rows", async t => {
  const root = await temporary(t), runner = path.join(repository, "tools/lightweight/run-quick-layer.mjs");
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  env.AP_LW_PHASE_TIMING_TOKEN = randomUUID(); env.AP_LW_PHASE_TIMING_ROOT = repository;
  const args = [runner, "--list", "--temp-parent", root, "--shared-real-templates"];
  const off = await execute(process.execPath, args, { env, windowsHide: true, timeout: 10_000 });
  const on = await execute(process.execPath, [...args, "--phase-timing"], { env, windowsHide: true, timeout: 10_000 });
  assert.equal(off.stdout, on.stdout);
  assert.equal(off.stderr, ""); assert.equal(on.stderr, "");
  assert.deepEqual(rows(on.stdout), []); assert.deepEqual(await fs.readdir(root), []);
  assert.ok(on.stdout.includes("tests/lightweight/quickLayerPhaseTiming.test.ts"));
});

test("inventory link rejection and untouched external bytes remain unchanged with timing off/on", async t => {
  const root = await temporary(t), tree = path.join(root, "tree"), outside = path.join(root, "outside");
  await fs.mkdir(tree); await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "sentinel.txt"), "outside synthetic bytes\n");
  await fs.symlink(outside, path.join(tree, "redirect"), process.platform === "win32" ? "junction" : "dir");
  const script = `try { await runtime.realTemplateInventory(${JSON.stringify(tree)}); } catch (error) { console.log('original: ' + error.message); }`;
  const off = await child(script, false), on = await child(script, true);
  assert.equal(off.stdout.trim(), "original: template links are forbidden");
  assert.equal(on.stdout.split("\n").find(line => line.startsWith("original: ")), off.stdout.trim());
  assert.deepEqual(on.rows.map(row => [row.phase, row.status, row.files, row.bytes]), [["inventory", "failed", null, null]]);
  assert.equal(await fs.readFile(path.join(outside, "sentinel.txt"), "utf8"), "outside synthetic bytes\n");
});
