// SYNTHETIC / NOT RESEARCH. Offline package/CLI checks, real executor records with
// FakePrograms only, and Node clean extraction. No author program, model or network.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { executionPaths } from "../../src/lightweight/executionRecords.js";
import { appendRegistryLines, registrationOf } from "../../src/lightweight/provenance.js";
import { reproductionBundle, type ReproductionBundle } from "../../src/lightweight/reproductionBundle.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import type { ExecutionRecord } from "../../src/lightweight/tools/python.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { constructedFlow } from "./helpers/localConclusion.js";
import { callIdsOnDisk, readJson, snapshotChanges, snapshotTree, tempDirectory } from "./helpers/taskFixture.js";

const LABEL = "SYNTHETIC M138 REPRODUCTION PACKAGE - NOT RESEARCH";
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const run = promisify(execFile);
const cli = fileURLToPath(new URL("../../../tools/lightweight/export-reproduction.mts", import.meta.url));
const SERVER = fileURLToPath(new URL("../../", import.meta.url));

function unpack(bytes: Buffer): Map<string, Buffer> {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])); assert.ok(end >= 0);
  const files = new Map<string, Buffer>(); let at = bytes.readUInt32LE(end + 16);
  for (let index = 0; index < bytes.readUInt16LE(end + 10); index++) {
    assert.equal(bytes.readUInt32LE(at), 0x02014b50); const size = bytes.readUInt32LE(at + 20), length = bytes.readUInt16LE(at + 28), local = bytes.readUInt32LE(at + 42);
    const name = bytes.subarray(at + 46, at + 46 + length).toString("utf8");
    assert.ok(!name.includes("..") && !name.includes(":")); assert.equal(bytes.readUInt32LE(local), 0x04034b50);
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    assert.equal(files.has(name.toLowerCase()), false); files.set(name, Buffer.from(bytes.subarray(start, start + size)));
    at += 46 + length + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return files;
}

async function registered(store: FileRunStore, relative: string, content: string) {
  await store.writeText(relative, content);
  await appendRegistryLines(store, [registrationOf({ path: relative, origin: "model_written", requestedBy: "model", bytes: Buffer.from(content) }, "2026-10-16T00:00:00.000Z")]);
}
async function fixture(t: TestContext) {
  const root = await constructedFlow(t, { files: {
    manuscript_draft: [{ name: "draft.md", content: `${LABEL}\nOld draft.\n`, manuscript: true }],
    manuscript_review: [{ name: "current.md", content: `${LABEL}\nCurrent reviewed draft.\n`, manuscript: true }],
  }, revisionRecord: `${LABEL}\nOriginal criterion and unresolved work retained.\n` });
  const store = new FileRunStore(root);
  await registered(store, "working/input.txt", "2\n");
  await registered(store, "working/requirements.txt", "# SYNTHETIC standard-library only; not an installation instruction\n");
  await registered(store, "working/neutral.py", "# SYNTHETIC neutral fixture\nprint(2)\n");
  const source = `${LABEL}\nA constructed retrieved source, never fetched from a network.\n`;
  await store.writeText("sources/comparator.txt", source);
  await appendRegistryLines(store, [registrationOf({ path: "sources/comparator.txt", origin: "retrieved", requestedBy: "model", bytes: Buffer.from(source),
    retrieval: { mode: "injected_test", url: "https://example.invalid/comparator", obtainedAt: "2026-10-16T00:00:00.000Z", representation: "tex" } }, "2026-10-16T00:00:00.000Z")]);
  const excerpt = `${LABEL}\nConstructed source range only.\n`; await store.writeText("sources/excerpt.txt", excerpt);
  await appendRegistryLines(store, [registrationOf({ path: "sources/excerpt.txt", origin: "extracted_from_source", requestedBy: "model", bytes: Buffer.from(excerpt),
    extraction: { from: "sources/comparator.txt", fromSha256: sha(source), representation: "plain_text", location: "synthetic section B lines2-3", extractor: "neutral-test", status: "partial", fileCount: 1 } }, "2026-10-16T00:00:00.000Z")]);
  const programs = new FakePrograms(); programs.script = () => ({ stdout: `${LABEL}\nvalue=2\n`, files: { "result.txt": "2\n" }, exit: 0 });
  const opId = "call-00000000-0000-4000-8000-000000000138-op-01";
  const result = await programs.tools().execute({ opId, callId: opId.slice(0, -6), stageId: "program_execution", position: 1, tool: "python",
    params: { entrypoint: "working/neutral.py" }, taskRoot: root, requestedBy: "model", signal: new AbortController().signal });
  assert.equal(result.outcome, "completed"); assert.equal(programs.spawnCount, 1);
  const execution = await readJson<ExecutionRecord>(root, executionPaths(opId).record);
  await registered(store, "working/neutral.py", "# SYNTHETIC current revision, never executed\nprint(3)\n");
  return { root, store, programs, execution, opId };
}
function bundleOf(value: ReproductionBundle | { problem: string }): asserts value is ReproductionBundle {
  assert.ok(!("problem" in value), "problem" in value ? value.problem : "");
}

test("M138 reproduction package is deterministic and read-only, preserves current manuscript and old executed versions, cleanly extracts (SYNTHETIC)", async t => {
  const { root, store, execution, programs } = await fixture(t), before = await snapshotTree(root), calls = await callIdsOnDisk(root);
  const first = await reproductionBundle(store, { taskId: path.basename(root) }); bundleOf(first);
  const second = await reproductionBundle(store, { taskId: path.basename(root) }); bundleOf(second);
  assert.deepEqual(first.bytes, second.bytes); assert.equal(first.sha256, sha(first.bytes));
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []); assert.deepEqual(await callIdsOnDisk(root), calls);
  assert.equal(programs.spawnCount, 1, "export neither executes the current revision nor reruns historical code");
  const entries = unpack(first.bytes); assert.equal(entries.size, first.files);
  assert.ok(first.manifest.currentManuscript.kind === "determined");
  assert.equal(first.manifest.currentManuscript.stageId, "manuscript_review");
  assert.ok(first.manifest.files.find(file => file.path.endsWith("/current.md"))?.versionRoles.includes("current_authoritative_manuscript"));
  assert.ok(entries.get(`task/${execution.entrypointCopy!.path}`)!.toString().includes("print(2)"));
  assert.ok(entries.get("task/working/neutral.py")!.toString().includes("print(3)"));
  assert.ok(first.manifest.issues.some(issue => issue.path === "working/neutral.py" && /differ from recorded/.test(issue.reason)));
  assert.ok(first.manifest.files.find(file => file.path === `task/${execution.entrypointCopy!.path}`)?.versionRoles.includes("executed_source_version"));
  assert.ok(entries.has(`task/${execution.produced[0].keptAt}`)); assert.ok(entries.has(`task/${execution.receipt}`));
  assert.ok(entries.has(`task/${execution.stdout.path}`)); assert.ok(entries.has(`task/${execution.stderr.path}`));
  assert.ok(![...entries.keys()].some(relative => /(?:^|\/)(?:calls|service|qualifications?|Native)(?:\/|$)/i.test(relative)));
  assert.match(entries.get("README.txt")!.toString(), /not an executed reproduction/);
  assert.match(entries.get("verify_package.py")!.toString(), /does not run research code/);
  assert.ok(entries.get("verify_package.py")!.toString().includes('allowed_root = item["path"] in ("README.txt", "verify_package.py")'));
  assert.equal(first.manifest.files.length, entries.size - 1, "all packaged payload and verifier/readme files, except the self-referential manifest, have hashes");
  assert.deepEqual(first.manifest.environment.taskLocalSpecificationPaths, ["task/working/requirements.txt"]);
  assert.match(first.manifest.environment.explanation, /absence does not establish.*unlocked/);
  assert.deepEqual(first.manifest.selectedRegistrations.find(item => item.includedAs === "task/sources/comparator.txt")?.registration.retrieval,
    { mode: "injected_test", url: "https://example.invalid/comparator", obtainedAt: "2026-10-16T00:00:00.000Z", representation: "tex" });
  assert.equal(first.manifest.selectedRegistrations.find(item => item.includedAs === "task/sources/excerpt.txt")?.registration.extraction?.location, "synthetic section B lines2-3");
  const extracted = await tempDirectory(t);
  for (const [relative, bytes] of entries) { const target = path.join(extracted, relative); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, bytes, { flag: "wx" }); }
  for (const file of first.manifest.files) { const bytes = await fs.readFile(path.join(extracted, file.path)); assert.equal(bytes.length, file.bytes); assert.equal(sha(bytes), file.sha256); }
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []);
});

test("M138 missing data and original source copies remain explicit omissions, hash discrepancies remain issues, absent task lock is unknown (SYNTHETIC)", async t => {
  const { root, store, execution } = await fixture(t);
  await fs.unlink(path.join(root, "working/input.txt")); await fs.unlink(path.join(root, execution.entrypointCopy!.path));
  await fs.unlink(path.join(root, "working/requirements.txt"));
  const before = await snapshotTree(root), result = await reproductionBundle(store, { taskId: path.basename(root) }); bundleOf(result);
  assert.ok(result.manifest.omitted.some(item => item.path === "working/input.txt"));
  assert.ok(result.manifest.omitted.some(item => item.path === execution.entrypointCopy!.path));
  assert.ok(result.manifest.issues.some(item => item.path === "working/neutral.py"));
  assert.equal(result.manifest.environment.dependencyLockState, "unknown");
  assert.match(result.manifest.environment.explanation, /absence does not establish.*unlocked/);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []);
});

test("M138 explicit registry or delivery paths cannot pull model answers, service credentials, traversal, ADS or junctions into the package (SYNTHETIC)", async t => {
  const { root, store } = await fixture(t), outside = await tempDirectory(t);
  await fs.writeFile(path.join(outside, "forbidden.txt"), "SYNTHETIC outside file, not scientific evidence\n");
  const forbidden = ["../outside.txt", "calls/synthetic/answer.txt", "service/config.json", "working/stream.txt:secret", "working/.env", "working/alias/forbidden.txt",
    "working/qualifications-r2/answer.txt", "working/first-stage-qualification-r1/stdout.txt", "working/native-r1/answer.txt"];
  for (const relative of forbidden) {
    const entry = registrationOf({ path: relative, origin: "model_written", requestedBy: "model", bytes: Buffer.from("synthetic missing bytes") }, "2026-10-16T00:00:00.000Z");
    await appendRegistryLines(store, [entry]);
  }
  await fs.symlink(outside, path.join(root, "working/alias"), process.platform === "win32" ? "junction" : "dir");
  await registered(store, "working/native_methods.py", "# SYNTHETIC scientific filename; not a Native technical directory\n");
  const deliveryPath = "stages/23-manuscript_review/delivery.json", delivery = await store.readJson<Record<string, unknown>>(deliveryPath);
  await store.writeJson(deliveryPath, { ...delivery, researchNote: { givenSeparately: true, path: "calls/synthetic/answer.txt" } });
  class Guard extends FileRunStore { async pathKind(relative: string) { assert.ok(!/^(?:calls|service|qualifications?)\//i.test(relative), "forbidden paths are never even queried"); return super.pathKind(relative); } }
  const result = await reproductionBundle(new Guard(root), { taskId: path.basename(root) }); bundleOf(result);
  for (const relative of forbidden)
    assert.ok(result.manifest.omitted.some(item => item.path === relative), relative);
  assert.ok(![...unpack(result.bytes).keys()].some(relative => relative.includes("alias/forbidden")));
  assert.ok(unpack(result.bytes).has("task/working/native_methods.py"), "a scientific filename containing native is not a technical tree");
  await fs.unlink(path.join(root, "working/alias"));
});

test("M138 a single registered hard-link alias to an external file is refused before its bytes are read (SYNTHETIC)", async t => {
  const { root, store } = await fixture(t), outside = await tempDirectory(t), external = path.join(outside, "not-task-input.txt");
  await fs.writeFile(external, "SYNTHETIC external technical bytes must not be exported\n");
  const destination = "working/linked-input.txt"; await fs.link(external, path.join(root, destination));
  await appendRegistryLines(store, [registrationOf({ path: destination, origin: "model_written", requestedBy: "model", bytes: Buffer.from("known synthetic registration only") }, "2026-10-16T00:00:00.000Z")]);
  class Guard extends FileRunStore { async fileSize(relative: string) { assert.notEqual(relative, destination, "hard-linked payload is refused during preflight before a bounded read starts"); return super.fileSize(relative); } }
  const result = await reproductionBundle(new Guard(root), { taskId: path.basename(root) });
  assert.ok("problem" in result); assert.match(result.problem, /hard-linked.*before reading/i);
});

test("M138 missing latest-edit hash and unreadable edit history never promote old delivered manuscript hashes to current facts (SYNTHETIC)", async t => {
  const { root, store } = await fixture(t), delivery = await store.readJson<{ deliveredAt: string }>("stages/23-manuscript_review/delivery.json");
  const manuscriptPath = "stages/23-manuscript_review/files/current.md";
  await store.appendLine("run/edits.jsonl", JSON.stringify({ schemaVersion: 1, editId: "edit-00000000-0000-4000-8000-000000000138", kind: "external_edit", path: manuscriptPath,
    scope: `manuscript_review@${delivery.deliveredAt}`, stageId: "manuscript_review", version: 2, versionPath: null, sha256: null, bytes: null, editor: "external", at: "2026-10-16T00:00:00.000Z", previousSha256: null }));
  const latestMissing = await reproductionBundle(store, { taskId: path.basename(root) }); bundleOf(latestMissing);
  const current = latestMissing.manifest.files.find(file => file.path === `task/${manuscriptPath}`)!;
  assert.equal(current.recorded.find(item => item.origin.startsWith("current_manuscript:"))?.sha256, null);
  assert.ok(latestMissing.manifest.issues.some(item => item.path === manuscriptPath && /latest edit.*no registered content hash/.test(item.reason)));
  class Unreadable extends FileRunStore { async fileSize(relative: string) { if (relative === "run/edits.jsonl") throw new StorageIoError("read", relative, Object.assign(new Error("synthetic unavailable edit metadata"), { code: "EACCES" })); return super.fileSize(relative); } }
  const unread = await reproductionBundle(new Unreadable(root), { taskId: path.basename(root) }); bundleOf(unread);
  assert.ok(unread.manifest.currentManuscript.kind === "determined" && unread.manifest.currentManuscript.editsUnreadable);
  assert.equal(unread.manifest.files.find(file => file.path === `task/${manuscriptPath}`)?.recorded.find(item => item.origin.startsWith("current_manuscript:"))?.sha256, null);
  assert.ok(unread.manifest.issues.some(item => item.path === "run/edits.jsonl" && /hash is unknown/.test(item.reason)));
});

test("M138 alias conflicts and bounded sizes refuse an export instead of returning a truncated or ambiguous ZIP (SYNTHETIC)", async t => {
  const { root, store } = await fixture(t);
  const limited = await reproductionBundle(store, { taskId: path.basename(root), limits: { entries: 4 } });
  assert.ok("problem" in limited); assert.match(limited.problem, /limit|bound/i);
  await appendRegistryLines(store, [registrationOf({ path: "working/INPUT.txt", origin: "model_written", requestedBy: "model", bytes: Buffer.from("2\n") }, "2026-10-16T00:00:00.000Z")]);
  const alias = await reproductionBundle(store, { taskId: path.basename(root) }); assert.ok("problem" in alias); assert.match(alias.problem, /aliases/i);
});

test("M138 a changing metadata snapshot refuses export without writing or advancing the task (SYNTHETIC injection)", async t => {
  const { root, store } = await fixture(t), beforeCalls = await callIdsOnDisk(root); let checks = 0;
  class Changing extends FileRunStore {
    async pathKind(relative: string) {
      if (relative === "run/state.json" && ++checks === 3) {
        const state = await store.readState(); await store.writeState({ ...state, updatedAt: "2026-10-16T00:00:01.000Z" });
      }
      return super.pathKind(relative);
    }
  }
  const result = await reproductionBundle(new Changing(root), { taskId: path.basename(root) });
  assert.ok("problem" in result); assert.match(result.problem, /changed|snapshot/i);
  assert.deepEqual(await callIdsOnDisk(root), beforeCalls, "the only mutation was the explicitly injected test state change, not an engine action");
});

test("M138 a changed Auto/stop control snapshot is refused and raw control configuration is not packaged (SYNTHETIC injection)", async t => {
  const { root, store } = await fixture(t); let checks = 0;
  const stable = await reproductionBundle(store, { taskId: path.basename(root) }); bundleOf(stable);
  assert.ok(stable.manifest.snapshot.paths.some(item => item.path === "control.json"));
  assert.ok(!unpack(stable.bytes).has("task/control.json"));
  class Changing extends FileRunStore {
    async pathKind(relative: string) {
      // One explicit existence check, then bounded read's two path checks precede verification.
      if (relative === "control.json" && ++checks === 4) {
        const control = await store.readJson<Record<string, unknown>>(relative); await store.writeJson(relative, { ...control, auto: control.auto !== true });
      }
      return super.pathKind(relative);
    }
  }
  const result = await reproductionBundle(new Changing(root), { taskId: path.basename(root) });
  assert.ok("problem" in result); assert.match(result.problem, /control\.json|snapshot/i);
});

test("M138 CLI writes only one new external archive, never overwrites it or permits an in-task target (SYNTHETIC)", async t => {
  const { root } = await fixture(t), target = path.join(await tempDirectory(t), "portable.zip"), before = await snapshotTree(root);
  const args = ["--import", "tsx", cli, "--task", root, "--out", target];
  const result = await run(process.execPath, args, { cwd: SERVER, windowsHide: true, timeout: 30_000 });
  const report = JSON.parse(result.stdout) as { scientificRerunPerformed: boolean; sha256: string };
  assert.equal(report.scientificRerunPerformed, false); const bytes = await fs.readFile(target); assert.equal(report.sha256, sha(bytes));
  await assert.rejects(run(process.execPath, args, { cwd: SERVER, windowsHide: true, timeout: 30_000 }), /EEXIST/);
  await assert.rejects(run(process.execPath, ["--import", "tsx", cli, "--task", root, "--out", path.join(root, "inside.zip")], { cwd: SERVER, windowsHide: true, timeout: 30_000 }), /outside the task/);
  for (const name of ["NUL.zip", "CON.zip", "COM1.zip", "LPT².zip"])
    await assert.rejects(run(process.execPath, ["--import", "tsx", cli, "--task", root, "--out", path.join(path.dirname(target), name)], { cwd: SERVER, windowsHide: true, timeout: 30_000 }), /reserved Windows device|Invalid task-relative path/);
  assert.deepEqual(bytes, await fs.readFile(target)); assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []);
});
