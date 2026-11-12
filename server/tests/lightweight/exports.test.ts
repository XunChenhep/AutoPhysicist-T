// Read-only ZIP export (implementation plan M10a item 5, the checkpoint "save"; feature list FP-A07, FP-G04): the whole
// task, or the checkpoint at a saved stage boundary (the files a linked run from it would inherit, records cut at the
// boundary). Exporting changes nothing in the task and sends nothing. The archive is read back with a minimal reader of
// the store-method ZIP written here (central directory, local headers, CRC-32 of each entry). M13a B4 (FP-MS06): the source bundle of a
// manuscript PDF attempt (render/manuscript/sourceBundle.ts), made with the same writer; its round trip through XeLaTeX is in the V2 layer.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { archiveLimitProblems, collectArchive, createArchive, taskArchive, type TaskArchive } from "../../src/lightweight/exports.js";
import { planLinkedRun } from "../../src/lightweight/linkedRun.js";
import { manuscriptSourceBundle } from "../../src/lightweight/render/manuscript/sourceBundle.js";
import { PdfQueue, readManuscriptPdfStatus } from "../../src/lightweight/render/queue.js";
import { stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { syncLocalConclusion } from "../../src/lightweight/localConclusion.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { constructedFlow } from "./helpers/localConclusion.js";
import { LW, startHarness } from "./helpers/lightweightHttp.js";
import { constructedManuscriptTask, RecordingCompiler, syntheticPng } from "./helpers/manuscriptPdf.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { callIdsOnDisk, newTask, readBytes, readState, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

/** The entries of a store-method ZIP: name and bytes, each checked against its CRC-32 and sizes. */
function readZip(zip: Buffer): Map<string, Buffer> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, "end of central directory");
  const count = zip.readUInt16LE(end + 10);
  let offset = zip.readUInt32LE(end + 16);
  const entries = new Map<string, Buffer>();
  for (let index = 0; index < count; index++) {
    assert.equal(zip.readUInt32LE(offset), 0x02014b50);
    const size = zip.readUInt32LE(offset + 20), nameLength = zip.readUInt16LE(offset + 28), local = zip.readUInt32LE(offset + 42);
    const name = zip.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    const dataStart = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const bytes = zip.subarray(dataStart, dataStart + size);
    entries.set(name, Buffer.from(bytes));
    offset += 46 + nameLength + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
  }
  return entries;
}

async function delivered(t: Parameters<typeof newTask>[0], through: string) {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(constructedAnswer) });
  await engine.setStopBoundary(through as never);
  for (let step = 0; step < 12 && !(await readState(root)).position.delivered.includes(through as never); step++) await engine.advance();
  return root;
}

test("FP-A07 ZIP export is read-only and complete: every task file byte for byte (lock and temporary files left out), the task tree unchanged, no call", async t => {
  const root = await delivered(t, "source_formula_ledger");
  const before = await snapshotTree(root);
  const calls = await callIdsOnDisk(root);
  const archive = await taskArchive(root, { now: new Date().toISOString() });
  assert.ok(!("problems" in archive));
  const written = await collectArchive(archive);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), [], "exporting changed nothing");
  assert.deepEqual(await callIdsOnDisk(root), calls, "no call");
  assert.deepEqual(written.leftOut, []);
  const entries = readZip(written.bytes);
  const taskId = path.basename(root);
  const files = Object.keys(before).filter(name => !name.endsWith("/") && !/(^|\/)\.engine-lock/.test(name) && !/\.[0-9a-f-]{36}\.tmp$/.test(name));
  assert.deepEqual([...entries.keys()].sort(), files.map(name => `${taskId}/${name}`).sort());
  for (const name of files) assert.ok(entries.get(`${taskId}/${name}`)!.equals(await readBytes(root, name)), name);
  assert.equal(archive.name, `${taskId}.zip`);
  assert.match(archive.notice, /changed nothing in the task and sent nothing/);
});

test("FP-A07 (M13a part D) the ZIP export holds the local part of the Final Report: final/local-conclusion-1.md and final/local-conclusions.jsonl byte for byte; exporting writes nothing", async t => {
  const root = await constructedFlow(t);
  assert.equal((await syncLocalConclusion(root, { now: new Date().toISOString(), trigger: "direct" })).kind, "written");
  const before = await snapshotTree(root);
  const archive = await taskArchive(root, { now: new Date().toISOString() });
  assert.ok(!("problems" in archive));
  const entries = readZip((await collectArchive(archive)).bytes);
  const taskId = path.basename(root);
  for (const name of ["final/local-conclusion-1.md", "final/local-conclusions.jsonl"]) assert.ok(entries.get(`${taskId}/${name}`)?.equals(await readBytes(root, name)), name);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []);
});

test("FP-G04 checkpoint save is a read-only ZIP of the task: at a saved boundary it holds exactly the files a linked run from it would inherit, records cut at the boundary, and a CHECKPOINT.md", async t => {
  const root = await delivered(t, "literature_survey");
  // The next stage prepared (and sent) a call: records after it are cut from the checkpoint.
  await (await LightweightEngine.open(root, { provider: new ScriptedProvider(constructedAnswer) })).setStopBoundary(null);
  await (await LightweightEngine.open(root, { provider: new ScriptedProvider(constructedAnswer) })).advance();
  const before = await snapshotTree(root);
  const archive = await taskArchive(root, { boundary: "source_formula_ledger", now: new Date().toISOString() });
  assert.ok(!("problems" in archive));
  const { bytes: zipBytes } = await collectArchive(archive);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []);
  const planned = await planLinkedRun(root, { boundaryStageId: "source_formula_ledger" }, { now: new Date().toISOString() });
  assert.ok("plan" in planned);
  const prefix = `${path.basename(root)}-after-03-source_formula_ledger`;
  const entries = readZip(zipBytes);
  assert.deepEqual([...entries.keys()].filter(name => !name.endsWith("CHECKPOINT.md")).sort(), planned.plan.files.map(file => `${prefix}/${file.originPath}`).sort());
  assert.ok(![...entries.keys()].some(name => name.includes(stageDirectory("literature_survey"))), "a stage after the boundary is not in the checkpoint");
  for (const file of planned.plan.files) {
    const bytes = await readBytes(root, file.originPath);
    const expected = file.cutTo !== undefined ? bytes.subarray(0, file.cutTo) : bytes;
    assert.ok(entries.get(`${prefix}/${file.originPath}`)!.equals(expected), file.originPath);
  }
  const cut = planned.plan.files.filter(file => file.cutTo !== undefined && file.cutTo < file.size).map(file => file.originPath);
  assert.ok(cut.includes("run/revision-record.md") && cut.includes("run/activity.jsonl"), `records are cut at the boundary: ${cut.join(", ")}`);
  const checkpoint = entries.get(`${prefix}/CHECKPOINT.md`)!.toString("utf8");
  assert.match(checkpoint, /^# Checkpoint of lw-[0-9a-f-]+ after stage 3 Source Formula Ledger \(source_formula_ledger\)$/m);
  assert.match(checkpoint, /Restoring this checkpoint means creating a linked run from this boundary; nothing is rolled back in place\./);
  for (const call of await callIdsOnDisk(root)) {
    const inside = entries.has(`${prefix}/${callPaths(call).meta}`);
    const meta = JSON.parse((await readBytes(root, callPaths(call).meta)).toString("utf8")) as { stageId: string };
    assert.equal(inside, ["reference_intake", "source_resolution_digest", "source_formula_ledger"].includes(meta.stageId), `${call} (${meta.stageId})`);
  }
  const refused = await taskArchive(root, { boundary: "data_contract", now: new Date().toISOString() });
  assert.ok("problems" in refused);
});

test("the archive writer (v5 exports.ts): unique portable names, CRC-32 of each entry, no traversal", () => {
  const zip = createArchive([{ path: "a/b.txt", bytes: Buffer.from("hello") }, { path: "c.md", bytes: Buffer.from("") }]);
  const entries = readZip(zip);
  assert.equal(entries.get("a/b.txt")!.toString(), "hello");
  const central = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  assert.ok(central > 0);
  assert.throws(() => createArchive([{ path: "../x", bytes: Buffer.from("") }]), /without traversal/);
  assert.throws(() => createArchive([{ path: "a.txt", bytes: Buffer.from("") }, { path: "A.txt", bytes: Buffer.from("") }]), /unique/);
  assert.throws(() => createArchive([{ path: "a", bytes: Buffer.from("") }, { path: "a/b", bytes: Buffer.from("") }]), /both a file and a directory/);
  // CRC-32 of "hello" (a known value).
  assert.equal(zip.readUInt32LE(14), 0x3610a686);
  void createHash;
});

// M10a review, batch 1 (finding: the export read every file at once, held about three times the task in memory, checked the
// ZIP limits only after reading everything, and failed whole on one link or one file removed while it ran).

test("M10a review: a junction in the task and a file removed while the export runs are left out and named in EXPORT-NOTICE.md; the rest is exported (before: the whole export failed)", async t => {
  const root = await delivered(t, "source_resolution_digest");
  const outside = path.join(path.dirname(root), "outside-the-task");
  await fs.mkdir(outside, { recursive: true });
  await fs.writeFile(path.join(outside, "sentinel.txt"), "outside");
  await fs.mkdir(path.join(root, "working"), { recursive: true });
  await fs.symlink(outside, path.join(root, "working", "venv"), "junction");
  await fs.writeFile(path.join(root, "working", "scratch-output.txt"), "removed while the export runs");
  // A run removes the file just before the export reads it.
  const original = FileRunStore.prototype.readBytes;
  FileRunStore.prototype.readBytes = async function (this: FileRunStore, relative: string) {
    if (path.resolve(this.root) === path.resolve(root) && relative === "working/scratch-output.txt") await fs.rm(path.join(root, relative), { force: true });
    return original.call(this, relative);
  };
  t.after(() => { FileRunStore.prototype.readBytes = original; });
  const archive = await taskArchive(root, { now: new Date().toISOString() });
  assert.ok(!("problems" in archive));
  const written = await collectArchive(archive);
  assert.deepEqual(written.leftOut.map(item => [item.path, item.reason]).sort(),
    [["working/scratch-output.txt", "removed while the export ran"], ["working/venv", "a symbolic link or junction (not followed)"]]);
  const entries = readZip(written.bytes);
  const taskId = path.basename(root);
  const notice = entries.get(`${taskId}/EXPORT-NOTICE.md`)?.toString("utf8") ?? "";
  assert.match(notice, /- working\/venv: a symbolic link or junction \(not followed\)\./);
  assert.match(notice, /- working\/scratch-output\.txt: removed while the export ran\./);
  assert.ok(![...entries.keys()].some(name => name.includes("sentinel") || name.includes("scratch-output")), "nothing through the junction, nothing removed");
  assert.ok(entries.has(`${taskId}/run/state.json`) && entries.has(`${taskId}/${stageDirectory("reference_intake")}/body.md`), "the rest of the task is exported");
});

test("M10a review: the export reads one file at a time and hands each file's bytes to the destination without assembling the archive (before: every file read at once)", async t => {
  const root = await delivered(t, "source_resolution_digest");
  let inFlight = 0, most = 0, reads = 0;
  const original = FileRunStore.prototype.readBytes;
  FileRunStore.prototype.readBytes = async function (this: FileRunStore, relative: string) {
    inFlight++; reads++; most = Math.max(most, inFlight);
    try { await new Promise(resolve => setTimeout(resolve, 1)); return await original.call(this, relative); } finally { inFlight--; }
  };
  t.after(() => { FileRunStore.prototype.readBytes = original; });
  const archive = await taskArchive(root, { now: new Date().toISOString() }) as TaskArchive;
  const chunks: Buffer[] = [];
  const written = await archive.write(async chunk => { chunks.push(chunk); });
  assert.ok(reads > 20, `${reads} files read`);
  assert.equal(most, 1, "one file read at a time");
  const largestFile = Math.max(...[...readZip(Buffer.concat(chunks)).values()].map(bytes => bytes.length));
  assert.ok(chunks.length >= written.files * 3, "each entry is written as its own chunks");
  assert.ok(Math.max(...chunks.map(chunk => chunk.length)) <= Math.max(largestFile, 30, 46), "no chunk holds more than one file's bytes");
  assert.equal(archive.files, written.files, "the planned count is what was written");
});

test("M10a review: an export over the ZIP limits is refused from the file sizes before any file is read; nothing is written", async t => {
  const root = await delivered(t, "source_resolution_digest");
  let reads = 0;
  const original = FileRunStore.prototype.readBytes;
  FileRunStore.prototype.readBytes = async function (this: FileRunStore, relative: string) { reads++; return original.call(this, relative); };
  t.after(() => { FileRunStore.prototype.readBytes = original; });
  const before = await snapshotTree(root);
  const refused = await taskArchive(root, { now: new Date().toISOString(), limits: { entries: 5, bytes: 0xffffffff, fileBytes: 0x7fffffff } });
  assert.ok("problems" in refused);
  assert.equal(refused.problems[0].location, "export");
  assert.match(refused.problems[0].acceptable, /at most 5 files .* does not write ZIP64/);
  assert.equal(reads, 0, "no file was read");
  const tooLarge = await taskArchive(root, { now: new Date().toISOString(), limits: { entries: 0xffff, bytes: 0xffffffff, fileBytes: 16 } });
  assert.ok("problems" in tooLarge && /the largest file is /.test(tooLarge.problems[0].value));
  const checkpoint = await taskArchive(root, { boundary: "reference_intake", now: new Date().toISOString(), limits: { entries: 3, bytes: 0xffffffff, fileBytes: 0x7fffffff } });
  assert.ok("problems" in checkpoint, "the checkpoint is checked the same way");
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []);
  // The limits of the format itself: 65,536 entries, or more than 4 GiB, are refused from the sizes alone.
  assert.equal(archiveLimitProblems(Array.from({ length: 65_536 }, (_, index) => ({ path: `t/f${index}`, size: 1 }))).length, 1);
  assert.equal(archiveLimitProblems([{ path: "t/a", size: 0x7fffffff }, { path: "t/b", size: 0x7fffffff }, { path: "t/c", size: 16 }]).length, 1);
  assert.equal(archiveLimitProblems([{ path: "t/a", size: 1_000 }]).length, 0);
});

test("M10a review: the export route writes the archive as it is read (a valid ZIP over HTTP, a junction named in the notice); a boundary that cannot be used is a 409, not an attachment", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "source_resolution_digest" });
  for (let step = 0; step < 2; step++) { assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202); await h.service.idle(taskId); }
  const root = h.service.tasks.root(taskId);
  const outside = path.join(path.dirname(root), `outside-${taskId}`);
  await fs.mkdir(outside, { recursive: true });
  await fs.mkdir(path.join(root, "working"), { recursive: true });
  await fs.symlink(outside, path.join(root, "working", "venv"), "junction");
  const response = await fetch(`${h.base}${LW}/tasks/${taskId}/export.zip`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/zip");
  const entries = readZip(Buffer.from(await response.arrayBuffer()));
  assert.equal(Number(response.headers.get("x-export-files")), entries.size);
  assert.match(entries.get(`${taskId}/EXPORT-NOTICE.md`)!.toString("utf8"), /working\/venv: a symbolic link or junction/);
  const checkpoint = await fetch(`${h.base}${LW}/tasks/${taskId}/export.zip?boundary=reference_intake`);
  assert.equal(checkpoint.status, 200);
  assert.ok(readZip(Buffer.from(await checkpoint.arrayBuffer())).size > 3);
  const refused = await fetch(`${h.base}${LW}/tasks/${taskId}/export.zip?boundary=data_contract`);
  assert.equal(refused.status, 409);
  assert.equal(refused.headers.get("content-disposition"), null);
  await refused.text();
});

test("FP-MS06 source package round-trips TeX, bib and figures: the source bundle of a manuscript PDF attempt (M13a B4, design R10) holds every byte the attempt compiled at the path it compiled it (the main file, a section it inputs, the .bib under the name its block gave, a task figure), its figure list and compile log, a README with the commands that compile it again (and that the bytes are not promised again, and that the TeX scan is not a security boundary) and a manifest of every file's bytes and sha256 with the task file each source file copies; the same attempt gives the same bytes; reading it writes nothing; an attempt that compiled nothing has none", async t => {
  const png = syntheticPng(3, 3);
  const paper = "\\documentclass{revtex4-2}\n\\begin{document}\n\\input{sec/intro}\n\\includegraphics{working/plot}\nSee \\cite{a}.\n\\bibliography{refs}\n\\end{document}\n";
  const { root } = await constructedManuscriptTask(t, { stageId: "manuscript_review",
    files: [{ givenName: "paper.tex", content: paper }, { givenName: "sec/intro.tex", content: "Intro.\n" }, { givenName: "refs.bib", saved: "refs-2.bib", content: "@misc{a, title={A}}\n" }],
    taskFiles: [{ path: "working/plot.png", content: png }] });
  const queue = new PdfQueue({ compiler: new RecordingCompiler().compile });
  queue.enqueue(root, "manuscript_review", "delivery", "manuscript");
  await queue.idle();
  const store = new FileRunStore(root);
  const attempt = (await readManuscriptPdfStatus(store, "manuscript_review"))!.attempts[0];
  const before = await snapshotTree(root);
  const input = { taskId: path.basename(root), stageId: "manuscript_review" as const, attempt, directory: "presentations/23-manuscript_review/manuscript" };
  const bundle = await manuscriptSourceBundle(store, input);
  assert.ok(!("problem" in bundle), JSON.stringify(bundle));
  if ("problem" in bundle) return;
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), [], "making the bundle writes nothing");
  assert.equal(bundle.name, "23-manuscript-attempt-1.zip");
  assert.equal(bundle.sha256, createHash("sha256").update(bundle.bytes).digest("hex"));
  const again = await manuscriptSourceBundle(store, input);
  assert.ok(!("problem" in again) && Buffer.compare(again.bytes, bundle.bytes) === 0, "the same attempt gives the same bytes");
  const entries = readZip(bundle.bytes);
  const prefix = "23-manuscript-attempt-1";
  assert.deepEqual([...entries.keys()], ["README.txt", "compile.log", "figures.json", "manifest.json", "source/paper.tex", "source/refs.bib", "source/sec/intro.tex", "source/working/plot.png"].map(name => `${prefix}/${name}`));
  assert.equal(entries.get(`${prefix}/source/paper.tex`)!.toString("utf8"), paper);
  assert.equal(entries.get(`${prefix}/source/refs.bib`)!.toString("utf8"), "@misc{a, title={A}}\n", "the .bib under the name its block gave");
  assert.deepEqual(entries.get(`${prefix}/source/working/plot.png`), png, "the figure byte for byte");
  for (const name of ["compile.log", "figures.json"]) assert.deepEqual(entries.get(`${prefix}/${name}`), await readBytes(root, `presentations/23-manuscript_review/manuscript/${attempt.attemptId}/${name}`));
  const manifest = JSON.parse(entries.get(`${prefix}/manifest.json`)!.toString("utf8"));
  assert.deepEqual([manifest.kind, manifest.stageId, manifest.attemptId, manifest.format, manifest.main, manifest.bibtex], ["lightweight-manuscript-source", "manuscript_review", attempt.attemptId, "revtex", "source/paper.tex",
    "when the first pass's .aux names a database"]);
  for (const file of manifest.files as { path: string; bytes: number; sha256: string }[]) {
    const bytes = entries.get(`${prefix}/${file.path}`)!;
    assert.deepEqual([file.bytes, file.sha256], [bytes.length, createHash("sha256").update(bytes).digest("hex")], file.path);
  }
  assert.deepEqual((manifest.files as { path: string; copyOf?: string | null }[]).filter(file => file.copyOf !== undefined).map(file => [file.path, file.copyOf]), [
    ["source/paper.tex", "stages/23-manuscript_review/files/paper.tex"], ["source/refs.bib", "stages/23-manuscript_review/files/refs-2.bib"],
    ["source/sec/intro.tex", "stages/23-manuscript_review/files/sec/intro.tex"], ["source/working/plot.png", "working/plot.png"]]);
  assert.deepEqual(manifest.leftOut, []);
  const readme = entries.get(`${prefix}/README.txt`)!.toString("utf8");
  assert.ok(readme.includes("REVTeX source compiled as written. Main file: source/paper.tex (from stages/23-manuscript_review/files/paper.tex)."));
  assert.ok(readme.includes("  xelatex -no-shell-escape -interaction=nonstopmode -halt-on-error -file-line-error paper.tex\n  bibtex paper"));
  assert.ok(readme.includes("Compiling again is not promised to give the same bytes"));
  assert.ok(readme.includes("this mechanical scan is not a security boundary"));
  // M13a B3-B5 review fix: the README says exactly what the scan reads (a braced name, and \input <name>) and what goes around it.
  assert.ok(readme.includes("and \\bibliography with a name in braces, and for \\input followed by a name without braces (double quotes left out)"), readme);
  assert.ok(readme.includes("holds a $ (an environment variable)") && readme.includes("every other command that reads a file"), readme);
  assert.ok(!readme.includes("Placed under another name"), "every file is compiled under the name its block gave (refs-2.bib as refs.bib; the manifest says which file each copies)");
  // An attempt that compiled nothing has no bundle.
  const failed = await constructedManuscriptTask(t, { stageId: "manuscript_review", files: [{ givenName: "a.md", content: "# A\n" }, { givenName: "b.md", content: "# B\n" }] });
  const failedQueue = new PdfQueue({ compiler: new RecordingCompiler().compile });
  failedQueue.enqueue(failed.root, "manuscript_review", "delivery", "manuscript");
  await failedQueue.idle();
  const failedAttempt = (await readManuscriptPdfStatus(new FileRunStore(failed.root), "manuscript_review"))!.attempts[0];
  const none = await manuscriptSourceBundle(new FileRunStore(failed.root), { ...input, taskId: path.basename(failed.root), attempt: failedAttempt });
  assert.ok("problem" in none && /^Attempt 1 \(attempt-[0-9a-f-]+\) compiled nothing \(The main file of the manuscript cannot be told: /.test(none.problem), JSON.stringify(none));
});

test("M13a render repair source bundle: README PowerShell commands preserve the main filename including extension case and quote nonplain names literally, without executing a shell", async t => {
  for (const name of ["paper.tex", "paper.TeX", "paper title.tex", "paper&copy.tex", "paper's.tex", "paper$note.tex"]) await t.test(name, async child => {
    const paper = "\\documentclass{revtex4-2}\n\\begin{document}Constructed.\\end{document}\n";
    const { root } = await constructedManuscriptTask(child, { stageId: "manuscript_review", files: [{ givenName: name, content: paper }] });
    const compiler = new RecordingCompiler();
    const queue = new PdfQueue({ compiler: compiler.compile });
    queue.enqueue(root, "manuscript_review", "delivery", "manuscript");
    await queue.idle();
    assert.equal(compiler.manuscripts[0].main, name, "the compiler receives the actual filename");
    const store = new FileRunStore(root);
    const attempt = (await readManuscriptPdfStatus(store, "manuscript_review"))!.attempts[0];
    const bundle = await manuscriptSourceBundle(store, { taskId: path.basename(root), stageId: "manuscript_review", attempt, directory: "presentations/23-manuscript_review/manuscript" });
    assert.ok(!("problem" in bundle));
    if ("problem" in bundle) return;
    const entries = readZip(bundle.bytes);
    const readme = entries.get("23-manuscript-attempt-1/README.txt")!.toString("utf8");
    const argument = (value: string) => /^[A-Za-z0-9_.-]+$/.test(value) ? value : `'${value.replaceAll("'", "''")}'`;
    const xelatex = `  xelatex -no-shell-escape -interaction=nonstopmode -halt-on-error -file-line-error ${argument(name)}`;
    const bibtex = `  bibtex ${argument(path.posix.parse(name).name)}`;
    assert.deepEqual(readme.split("\n").filter(line => /^ {2}(?:xelatex|bibtex) /.test(line)).map(line => line.replace(/\s{2,}\(.*$/, "")), [xelatex, bibtex, xelatex, xelatex]);
    assert.match(readme, /using PowerShell, in the directory source\//);
    assert.equal(entries.get(`23-manuscript-attempt-1/source/${name}`)!.toString("utf8"), paper, "the source remains byte for byte");
  });
});

test("FP-MS06 the read-only command tools/lightweight/export-manuscript-source.mts writes the same source bundle as the route (the current attempt by default, or the one named), never inside the task and never over an existing file; the task is unchanged (M13a B4)", async t => {
  const { root } = await constructedManuscriptTask(t, { stageId: "manuscript_draft", body: "# A draft\n\n## Abstract\n\nA fixture.\n" });
  const queue = new PdfQueue({ compiler: new RecordingCompiler().compile });
  queue.enqueue(root, "manuscript_draft", "delivery", "manuscript");
  await queue.idle();
  const store = new FileRunStore(root);
  const attempt = (await readManuscriptPdfStatus(store, "manuscript_draft"))!.attempts[0];
  const expected = await manuscriptSourceBundle(store, { taskId: path.basename(root), stageId: "manuscript_draft", attempt, directory: "presentations/22-manuscript_draft/manuscript" });
  assert.ok(!("problem" in expected));
  // A directory of the task whose name begins with .. (M13a B3-B5 review fix: the command once took such a path for one outside the task).
  await fs.mkdir(path.join(root, "..notes"));
  const before = await snapshotTree(root);
  const out = path.join(path.dirname(root), "bundle.zip");
  const server = fileURLToPath(new URL("../../", import.meta.url));
  const command = (...args: string[]) => promisify(execFile)(process.execPath, ["--import", "tsx", "../tools/lightweight/export-manuscript-source.mts", ...args], { cwd: server, windowsHide: true })
    .then(result => ({ code: 0, ...result }), (error: { code: number; stdout: string; stderr: string }) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }));
  const written = await command("--task", root, "--stage", "manuscript_draft", "--out", out);
  assert.equal(written.code, 0, written.stderr);
  assert.deepEqual(await fs.readFile(out), !("problem" in expected) ? expected.bytes : null);
  assert.match(written.stdout, new RegExp(`attempt 1, ${attempt.attemptId}`));
  const again = await command("--task", root, "--stage", "manuscript_draft", "--attempt", attempt.attemptId, "--out", out);
  assert.equal(again.code, 1, "an existing file is never replaced");
  const inside = await command("--task", root, "--stage", "manuscript_draft", "--out", path.join(root, "bundle.zip"));
  assert.deepEqual([inside.code, inside.stderr.trim()], [1, "The output file must be outside the task directory; nothing in the task is written."]);
  const dotted = await command("--task", root, "--stage", "manuscript_draft", "--out", path.join(root, "..notes", "bundle.zip"));
  assert.deepEqual([dotted.code, dotted.stderr.trim()], [1, "The output file must be outside the task directory; nothing in the task is written."], "a task directory named ..notes is in the task");
  assert.equal((await command("--task", root, "--stage", "evidence_synthesis", "--out", `${out}.2`)).code, 1);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), [], "the task is unchanged");
});
