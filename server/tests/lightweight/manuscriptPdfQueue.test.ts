// The manuscript PDF job (M13a B3; implementation plan M13a item 2; charter 4, 6, 10.1; design R9-R11, R15 (B), V5 (B), V6 (B);
// decisions D6, D10-D12, D16, D17): render/queue.ts kind "manuscript" with render/manuscript/prepare.ts, plan.ts and revtexSource.ts,
// and its service wiring (service.ts, tasks.ts, routes.ts). Constructed deliveries (helpers/manuscriptPdf.ts) give the main-file rule
// (decision D11), the layout under given names, the references of REVTeX source (decisions D16, D17) and the queue's own behaviour
// (failed attempts, onAttemptEnd, resume); the part A fixture driven through the service (helpers/manuscriptMatrix.ts, built once per
// process) gives the triggers (delivery, edit, the delivery scan's edit rule, retry and regenerate, redo, startup resume, and after the
// Final Report the registration of changes made outside the application first, decision D6), the view and the routes. A recording
// compiler stands for XeLaTeX (the real compiles are in v2/render.manuscript.v2.ts). Engineering fixtures only: no model call is made
// by any PDF job.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { readEdits } from "../../src/lightweight/edits.js";
import { MANUSCRIPT_COMPILE_TIMEOUT_MS, PDF_COMPILE_TIMEOUT_MS } from "../../src/lightweight/render/compile.js";
import { NOTHING_COMPILED } from "../../src/lightweight/render/manuscript/prepare.js";
import { manuscriptSourceBundle } from "../../src/lightweight/render/manuscript/sourceBundle.js";
import { manuscriptPdfStatusPath, PdfQueue, pdfInventory, readManuscriptPdfStatus, type PdfAttempt, type PdfAttemptEnd, type PdfKind, type PdfStageStatus } from "../../src/lightweight/render/queue.js";
import { planManuscript } from "../../src/lightweight/render/manuscript/plan.js";
import { stageDirectory, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { deferred } from "./helpers/scriptedProvider.js";
import { LW } from "./helpers/lightweightHttp.js";
import { afterManuscriptReview, atManuscriptReview, draftBodyPath, JFR, MD, MR, NEW_PAPER, PAPER, paperPath, REFS, refsPath } from "./helpers/manuscriptMatrix.js";
import {
  afterFinalReport, AUTHOR_A, AUTHOR_B, constructedManuscriptTask, MANUSCRIPT_PDF_FIXTURE, readStoreZip, RecordingCompiler, saveAuthorSnapshot, serviceWithTask, sha256, syntheticPng,
} from "./helpers/manuscriptPdf.js";
import { readJson, snapshotChanges, snapshotTree, tempDirectory } from "./helpers/taskFixture.js";

const NOW = () => new Date("2026-10-04T12:00:00.000Z");
const status = (root: string, stageId: StageId) => readManuscriptPdfStatus(new FileRunStore(root), stageId);
const REVTEX = (body: string) => `% ${MANUSCRIPT_PDF_FIXTURE}\n\\documentclass[aps,prd,reprint]{revtex4-2}\n\\begin{document}\n${body}\n\\end{document}\n`;

const SPLIT_DISPLAY = String.raw`\[\displaystyle\begin{split} a&=b\\ c&=d\end{split}\tag{7}\]`;
const SPLIT_LOG = String.raw`./manuscript.tex:42: Package amsmath Error: \begin{split} won't work here.`;

test("a known split placement failure gets one recorded local manuscript rescue with independently saved compile inputs", async t => {
  const manuscript = `# Split recovery fixture\n\n${SPLIT_DISPLAY}\n`;
  const { root } = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.md", content: manuscript }] });
  const store = new FileRunStore(root);
  const stages = await snapshotTree(path.join(root, "stages"));
  const state = await store.readState();
  const recorder = new RecordingCompiler();
  const ends: PdfAttemptEnd[] = [];
  const queue = new PdfQueue({ clock: NOW, compiler: async input => {
    if (input.tex.includes(String.raw`\begin{split}`)) {
      await recorder.compile(input);
      return { pdf: null, log: SPLIT_LOG, timedOut: false, aborted: false, failure: "XeLaTeX pass 1 ended with exit code 1." };
    }
    return recorder.compile(input);
  }, onAttemptEnd: (_root, _stage, _kind, end) => { ends.push(end); } });
  queue.enqueue(root, MR, "delivery", "manuscript");
  await queue.idle();

  const result = (await status(root, MR))!;
  const [first, rescued] = result.attempts;
  assert.deepEqual(result.attempts.map(attempt => attempt.status), ["failed", "available"]);
  assert.deepEqual(rescued.technicalRescue, { kind: "amsmath-split-placement", sourceAttemptId: first.attemptId });
  assert.equal(result.current?.attemptId, rescued.attemptId);
  assert.deepEqual(ends, ["available"]);
  assert.equal(recorder.manuscripts.length, 2);
  const [before, after] = recorder.manuscripts;
  assert.equal(after.tex, before.tex.replace(String.raw`\begin{split}`, String.raw`\begin{aligned}`).replace(String.raw`\end{split}`, String.raw`\end{aligned}`));
  assert.equal(await store.readText(first.texPath!), before.tex);
  assert.equal(await store.readText(rescued.texPath!), after.tex);
  assert.ok((await store.readText(first.logPath!)).includes(SPLIT_LOG));
  assert.deepEqual(rescued.inputs, first.inputs);
  assert.deepEqual(rescued.authorSnapshot, first.authorSnapshot);
  const bundle = await manuscriptSourceBundle(store, { taskId: path.basename(root), stageId: MR, attempt: rescued,
    directory: path.posix.dirname(path.posix.dirname(rescued.sourceDirectory!)) });
  assert.ok("bytes" in bundle);
  const files = readStoreZip(bundle.bytes);
  assert.equal(files.get("23-manuscript-attempt-2/source/manuscript.tex")?.toString("utf8"), after.tex);
  const manifest = JSON.parse(files.get("23-manuscript-attempt-2/manifest.json")!.toString("utf8"));
  assert.deepEqual(manifest.technicalRescue, rescued.technicalRescue);
  assert.deepEqual(snapshotChanges(stages, await snapshotTree(path.join(root, "stages"))), []);
  assert.deepEqual(await store.readState(), state);
});

test("an interrupted manuscript PDF rescue retains its original failure and is never repeated on restart", async t => {
  const { root } = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.md", content: `# Split recovery fixture\n\n${SPLIT_DISPLAY}\n` }] });
  const rescueStarted = deferred<void>();
  const queue = new PdfQueue({ clock: NOW, compiler: async input => {
    if (input.tex.includes(String.raw`\begin{split}`))
      return { pdf: null, log: SPLIT_LOG, timedOut: false, aborted: false, failure: "XeLaTeX pass 1 ended with exit code 1." };
    rescueStarted.resolve();
    await new Promise<void>(resolve => input.signal.addEventListener("abort", () => resolve(), { once: true }));
    return { pdf: null, log: "aborted", timedOut: false, aborted: true, failure: "The compile was stopped." };
  } });
  queue.enqueue(root, MR, "delivery", "manuscript");
  await Promise.race([rescueStarted.promise, queue.idle().then(() => assert.fail("the rescue did not start"))]);
  queue.dispose();
  await queue.idle();
  assert.equal((await status(root, MR))?.status, "pending");

  const compiler = new RecordingCompiler();
  let failReconciliation = true;
  const writeFailure = new PdfQueue({ clock: NOW, compiler: compiler.compile, store: { beforeWrite: relative => {
    if (relative !== manuscriptPdfStatusPath(MR) || !failReconciliation) return;
    failReconciliation = false;
    throw new Error("Cannot record interrupted rescue");
  } } });
  await writeFailure.enqueueDelivered(root);
  await writeFailure.idle();
  assert.equal(failReconciliation, false);
  assert.deepEqual((await status(root, MR))?.attempts.map(attempt => attempt.status), ["failed", "pending"]);

  const restarted = new PdfQueue({ clock: NOW, compiler: compiler.compile });
  await restarted.enqueueDelivered(root);
  await restarted.idle();
  const result = (await status(root, MR))!;
  assert.equal(compiler.manuscripts.length, 0);
  assert.equal(result.status, "failed");
  assert.deepEqual(result.attempts.map(attempt => attempt.status), ["failed", "interrupted"]);
  assert.ok((await new FileRunStore(root).readText(result.attempts[0].logPath!)).includes(SPLIT_LOG));
});

test("the local manuscript PDF rescue does not recompile an input that changed during the failed attempt", async t => {
  const { root } = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.md", content: `# Split recovery fixture\n\n${SPLIT_DISPLAY}\n` }] });
  const started = deferred<void>();
  const release = deferred<void>();
  let compiles = 0;
  const queue = new PdfQueue({ clock: NOW, compiler: async () => {
    compiles++;
    started.resolve();
    await release.promise;
    return { pdf: null, log: SPLIT_LOG, timedOut: false, aborted: false, failure: "XeLaTeX pass 1 ended with exit code 1." };
  } });
  queue.enqueue(root, MR, "delivery", "manuscript");
  await Promise.race([started.promise, queue.idle().then(() => assert.fail("the first compile did not start"))]);
  const manuscriptPath = path.join(root, stageDirectory(MR), "files", "paper.md");
  const edited = "# Revised while the first compile was running\n";
  try { await fs.writeFile(manuscriptPath, edited); }
  finally { release.resolve(); }
  await queue.idle();
  assert.equal(compiles, 1);
  assert.deepEqual((await status(root, MR))?.attempts.map(attempt => attempt.status), ["failed"]);
  assert.equal(await fs.readFile(manuscriptPath, "utf8"), edited);
});

test("manuscript PDF rescue stops after one recompile and only accepts a supported generated-TeX failure", async t => {
  const scenarios = [
    { name: "one rescue that also fails", content: SPLIT_DISPLAY, file: "paper.md", log: SPLIT_LOG, timedOut: false, compiles: 2 },
    { name: "another compiler error", content: SPLIT_DISPLAY, file: "paper.md", log: "! Undefined control sequence.", timedOut: false, compiles: 1 },
    { name: "timeout with a partial split diagnostic", content: SPLIT_DISPLAY, file: "paper.md", log: SPLIT_LOG, timedOut: true, compiles: 1 },
    { name: "no executable split", content: "Ordinary prose.", file: "paper.md", log: SPLIT_LOG, timedOut: false, compiles: 1 },
    { name: "authored REVTeX", content: REVTEX(SPLIT_DISPLAY), file: "paper.tex", log: SPLIT_LOG, timedOut: false, compiles: 1 },
  ];
  for (const item of scenarios) await t.test(item.name, async subtest => {
    const { root } = await constructedManuscriptTask(subtest, { stageId: MR, files: [{ givenName: item.file, content: item.content }] });
    let compiles = 0;
    const queue = new PdfQueue({ clock: NOW, compiler: async () => {
      compiles++;
      return { pdf: null, log: item.log, timedOut: item.timedOut, aborted: false, failure: "XeLaTeX pass 1 ended with exit code 1." };
    } });
    queue.enqueue(root, MR, "delivery", "manuscript");
    await queue.idle();
    const result = (await status(root, MR))!;
    assert.equal(compiles, item.compiles);
    assert.equal(result.status, "failed");
    assert.deepEqual(result.attempts.map(attempt => attempt.status), Array(item.compiles).fill("failed"));
    assert.equal(result.current, null);
  });
});

/** One manuscript job of a stage through a queue of its own, to its end. */
async function compileManuscript(root: string, stageId: StageId, compiler = new RecordingCompiler(), reason: "delivery" | "retry" | "regenerate" | "edit" = "delivery") {
  const ends: [StageId, PdfKind, PdfAttemptEnd][] = [];
  const queue = new PdfQueue({ compiler: compiler.compile, clock: NOW, onAttemptEnd: (_root, stage, kind, end) => { ends.push([stage, kind, end]); } });
  queue.enqueue(root, stageId, reason, "manuscript");
  await queue.idle();
  return { queue, ends, status: await status(root, stageId), compiler };
}

test("M13a B3 decision D11: the main file is the one registered .tex that declares \\documentclass (REVTeX), else the one Markdown or text file (or a stage body); otherwise none, recorded as a failed attempt that compiles nothing; a file is never picked by its name (R4)", async t => {
  const cases: { name: string; stageId?: StageId; files?: { givenName: string; content: string; manuscript?: boolean }[]; body?: string;
    expect: { format: string; main?: string; mainFile?: string; error?: RegExp } }[] = [
    { name: "REVTeX with its .bib", files: [{ givenName: "paper.tex", content: REVTEX("Text \\cite{a}.\n\\bibliography{refs}") }, { givenName: "refs.bib", content: "@misc{a, title={A}}\n" }],
      expect: { format: "revtex", main: "paper.tex", mainFile: `${stageDirectory(MR)}/files/paper.tex` } },
    { name: "any name of a manuscript file", files: [{ givenName: "draft-v3.tex", content: REVTEX("Draft.") }], expect: { format: "revtex", main: "draft-v3.tex" } },
    { name: "two .tex files that declare a class", files: [{ givenName: "paper.tex", content: REVTEX("One.") }, { givenName: "other.tex", content: REVTEX("Two.") }],
      expect: { format: "none", error: /2 manuscript files are \.tex files that declare \\documentclass \(paper\.tex, other\.tex\), so the main file is not known \(decision D11\)\. No PDF was made; the delivery and its files are unchanged\./ } },
    { name: "a commented-out class and a Markdown file", files: [{ givenName: "part.tex", content: "% \\documentclass{revtex4-2}\n\\section{Part}\n" }, { givenName: "paper.md", content: "# Title\n\nText.\n" }],
      expect: { format: "markdown", main: "manuscript.tex", mainFile: `${stageDirectory(MR)}/files/paper.md` } },
    { name: "a text file", files: [{ givenName: "paper.txt", content: "# Title\n\nText.\n" }], expect: { format: "markdown", main: "manuscript.tex" } },
    { name: "two Markdown files", files: [{ givenName: "a.md", content: "# A\n" }, { givenName: "b.markdown", content: "# B\n" }],
      expect: { format: "none", error: /no manuscript file is a \.tex file that declares \\documentclass, and 2 are Markdown or text files \(a\.md, b\.markdown\)/ } },
    { name: "only a .bib", files: [{ givenName: "refs.bib", content: "@misc{a}\n" }], expect: { format: "none", error: /or a Markdown or text file \(\.md, \.markdown, \.txt\): refs\.bib/ } },
    { name: "Manuscript Draft's stage body, an ordinary file named like a manuscript beside it", stageId: MD, body: "# The draft\n\nBody.\n",
      files: [{ givenName: "paper.tex", content: REVTEX("An ordinary file."), manuscript: false }], expect: { format: "markdown", main: "manuscript.tex", mainFile: `${stageDirectory(MD)}/body.md` } },
  ];
  for (const item of cases) {
    const stageId = item.stageId ?? MR;
    const { root } = await constructedManuscriptTask(t, { stageId, files: item.files, body: item.body });
    const deliveryBefore = await fs.readFile(path.join(root, stageDirectory(stageId), "delivery.json"));
    const listed = (await pdfInventory(new FileRunStore(root))).filter(entry => entry.kind === "manuscript");
    assert.deepEqual(listed.map(entry => [entry.stageId, entry.status, entry.attempts]), [[stageId, null, 0]], `${item.name}: pdfInventory lists the PDF the delivery registered before any attempt`);
    const { status: result, compiler, ends } = await compileManuscript(root, stageId);
    const attempt = result!.attempts[0];
    assert.equal(attempt.format, item.expect.format, item.name);
    assert.deepEqual(ends, [[stageId, "manuscript", item.expect.format === "none" ? "failed" : "available"]], `${item.name}: onAttemptEnd`);
    if (item.expect.error) {
      assert.equal(result!.status, "failed", item.name);
      assert.match(attempt.error ?? "", item.expect.error, item.name);
      assert.equal(compiler.inputs.length, 0, `${item.name}: nothing is compiled`);
      assert.deepEqual([attempt.texPath, attempt.sourceDirectory, attempt.pdfPath, attempt.logPath], [null, null, null, null], item.name);
      assert.deepEqual(await fs.readdir(path.join(root, "presentations", stageDirectory(stageId).slice("stages/".length), "manuscript")), ["status.json"], `${item.name}: only the status is written`);
    } else {
      assert.equal(result!.status, "available", item.name);
      assert.equal(compiler.inputs[0].main, item.expect.main, item.name);
      if (item.expect.mainFile) assert.equal(attempt.mainFile, item.expect.mainFile, item.name);
    }
    assert.deepEqual(await fs.readFile(path.join(root, stageDirectory(stageId), "delivery.json")), deliveryBefore, `${item.name}: the delivery is unchanged`);
    if (stageId === MD) assert.ok(!attempt.inputs.some(input => input.path.endsWith("paper.tex")), "the ordinary file block is not part of the manuscript (R4)");
  }
  // A Manuscript Review delivery whose only file is an ordinary file block named like a manuscript registers no manuscript: nothing is written.
  const { root } = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.md", content: "# Not a manuscript file\n", manuscript: false }] });
  const { status: none, compiler, ends } = await compileManuscript(root, MR);
  assert.deepEqual([none, compiler.inputs.length, ends], [null, 0, [[MR, "manuscript", "none"]]]);
  // The rule itself: names and the class line only.
  assert.equal(planManuscript([{ path: "a", name: "x.TEX", bytes: Buffer.from("  \\documentclass{article}") }]).format, "revtex");
  assert.equal(planManuscript([{ path: "a", name: "x.tex", bytes: Buffer.from("text % \\documentclass{article}") }]).format, "none");
});

test("M13a B3: REVTeX source is placed under the names its blocks gave (refs.bib saved as refs-2.bib is compiled as refs.bib; a given name that is not a safe path or is taken falls back to the saved name), compiled as written with BibTeX auto, without the task's authors (decision D11); the attempt's source/ holds every byte compiled, and the compile log and inputs say where each file went", async t => {
  const paper = REVTEX("\\input{sections/intro}\nText \\cite{a}.\n\\bibliography{refs}");
  const { root } = await constructedManuscriptTask(t, { stageId: MR, files: [
    { givenName: "paper.tex", content: paper },
    { givenName: "refs.bib", saved: "refs-2.bib", content: "@misc{a, title={Saved as refs-2}}\n" },
    { givenName: "sections\\intro.tex", saved: "sections/intro.tex", content: "Intro.\n" },
    { givenName: "../escape.txt", saved: "escape.txt", content: "a note\n" },
  ] });
  const { status: result, compiler } = await compileManuscript(root, MR);
  const attempt = result!.attempts[0];
  assert.equal(result!.status, "available");
  const input = compiler.manuscripts[0];
  assert.deepEqual([input.tex, input.main, input.bibtex], ["", "paper.tex", "auto"]);
  assert.deepEqual(input.files!.map(file => file.path), ["paper.tex", "refs.bib", "sections/intro.tex", "escape.txt"]);
  assert.equal(attempt.authorSnapshot, null, "REVTeX source is compiled as written: no author snapshot");
  assert.ok(!input.files!.some(file => Buffer.from(file.bytes).toString("utf8").includes(AUTHOR_A.name)));
  const files = `${stageDirectory(MR)}/files`;
  assert.deepEqual(attempt.inputs.map(item => [item.path, item.placedAs, item.givenName, item.version, item.asRegistered]), [
    [`${files}/paper.tex`, "paper.tex", "paper.tex", 1, true], [`${files}/refs-2.bib`, "refs.bib", "refs.bib", 1, true],
    [`${files}/sections/intro.tex`, "sections/intro.tex", "sections\\intro.tex", 1, true], [`${files}/escape.txt`, "escape.txt", "../escape.txt", 1, true]]);
  for (const file of input.files!) assert.deepEqual(await fs.readFile(path.join(root, attempt.sourceDirectory!, file.path)), Buffer.from(file.bytes), `source/${file.path} is the byte copy compiled`);
  assert.equal(attempt.texPath, `${attempt.sourceDirectory}/paper.tex`);
  const log = await fs.readFile(path.join(root, attempt.logPath!), "utf8");
  assert.match(log, /^--- manuscript layout \(lightweight-manuscript-v21; manuscript_review, delivered [^)]+\) ---\nformat: REVTeX source compiled as written; main file paper\.tex/);
  assert.ok(log.includes(`${files}/refs-2.bib -> refs.bib\n`), "the renamed .bib is compiled under its given name");
  assert.ok(log.includes(`${files}/escape.txt -> escape.txt (given as "../escape.txt"; placed as escape.txt (the given name is not a safe relative path))`));
  assert.ok(log.endsWith("recorded compile"), "the compiler's own output follows the layout");
  assert.deepEqual(attempt.manuscriptFiles, [`${files}/paper.tex`, `${files}/refs-2.bib`, `${files}/sections/intro.tex`, `${files}/escape.txt`].map(file => ({ path: file, version: 1 })));
  assert.deepEqual((await readJson<{ figures: unknown[] }>(root, `${path.posix.dirname(attempt.sourceDirectory!)}/figures.json`)).figures, []);
});

test("M13a B3 decisions D16, D17: the targets of \\input, \\includegraphics and \\bibliography are found among the manuscript files first, then in the task (copied at the path TeX looks for, with the file's registration); one found nowhere is not made up but named in a warning; an absolute path or a .. part fails the attempt and nothing is compiled", async t => {
  const png = syntheticPng(5, 4);
  const pdf = Buffer.from("%PDF-1.4\n% inner figure\n%%EOF\n");
  const execution = "run/executions/exec-00000000-0000-4000-8000-000000000001/record.json";
  const paper = REVTEX([
    "\\input{working/table}", "\\includegraphics[width=\\linewidth]{working/plot}", "\\includegraphics{figs/missing}", "% \\input{/commented/out}",
    "\\input{\\sectiondir/x}", "\\bibliography{refs,extra}",
  ].join("\n"));
  const { root } = await constructedManuscriptTask(t, { stageId: MR,
    files: [{ givenName: "paper.tex", content: paper }, { givenName: "refs.bib", content: "@misc{a}\n" }],
    taskFiles: [{ path: "working/plot.png", content: png }, { path: "working/table.tex", content: "\\includegraphics{working/inner.pdf}\nTable.\n" }, { path: "working/inner.pdf", content: pdf }],
    registry: [{ schemaVersion: 1, event: "registered", fileId: "file-00000000-0000-4000-8000-000000000001", path: "working/plot.png", origin: "program_output", requestedBy: "model",
      originalName: "plot.png", mediaType: "image/png", bytes: png.length, sha256: sha256(png), at: "2026-10-04T08:00:00.000Z", execution: { recordPath: execution } }] });
  const recording = new RecordingCompiler();
  recording.warnings = ["A warning the compile itself reported."];
  const { status: result, compiler } = await compileManuscript(root, MR, recording);
  const attempt = result!.attempts[0];
  assert.equal(result!.status, "available");
  assert.equal(attempt.warnings?.at(-1), "A warning the compile itself reported.", "the compile's warnings follow the preparation's");
  assert.deepEqual(compiler.manuscripts[0].files!.map(file => file.path), ["paper.tex", "refs.bib", "working/table.tex", "working/plot.png", "working/inner.pdf"]);
  assert.deepEqual(attempt.inputs.filter(item => item.role === "task_file").map(item => [item.path, item.placedAs, item.sha256]),
    [["working/table.tex", "working/table.tex", sha256("\\includegraphics{working/inner.pdf}\nTable.\n")], ["working/plot.png", "working/plot.png", sha256(png)], ["working/inner.pdf", "working/inner.pdf", sha256(pdf)]]);
  assert.deepEqual(attempt.figures!.map(figure => [figure.locator, figure.status, figure.fileName, figure.mediaType, figure.width]), [
    ["working/plot", "embedded", "working/plot.png", "image/png", 5], ["figs/missing", "not_embedded", null, null, null], ["working/inner.pdf", "embedded", "working/inner.pdf", "application/pdf", null]]);
  const plot = attempt.figures![0];
  assert.deepEqual(plot.source, { kind: "task_file", origin: "program_output", requestedBy: "model", fileId: "file-00000000-0000-4000-8000-000000000001", registeredAt: "2026-10-04T08:00:00.000Z",
    registeredSha256: sha256(png), matchesRegistration: true, execution: { recordPath: execution, execId: "exec-00000000-0000-4000-8000-000000000001" }, note: null });
  assert.deepEqual(attempt.figures![2].source, { kind: "task_file", origin: null, requestedBy: null, fileId: null, registeredAt: null, registeredSha256: null, matchesRegistration: null, execution: null,
    note: "run/files.jsonl lists no registration of this path in use" });
  for (const figure of attempt.figures!) assert.deepEqual([figure.selection, figure.reviewRole, figure.outputId, figure.evidenceArtifactId], [null, null, null, null], "v4 fields stay null (decision D16)");
  const warnings = attempt.warnings ?? [];
  assert.ok(warnings.some(item => /^\\includegraphics\{figs\/missing\} in paper\.tex names a file that was not supplied \(no figs\/missing\.pdf, no figs\/missing\.png, no figs\/missing\.jpg among the manuscript files or in this task\); TeX goes on without it\.$/.test(item)), warnings.join("\n"));
  assert.ok(warnings.some(item => item.startsWith("\\input{\\sectiondir/x} in paper.tex is written with a macro or parameter")));
  assert.ok(warnings.some(item => item.startsWith("\\bibliography{extra} in paper.tex names a file that was not supplied (no extra.bib")));
  assert.ok(!warnings.some(item => item.includes("commented")), "a commented-out command is not read");
  assert.equal(compiler.manuscripts[0].bibtex, "auto");
  // Decision D17: refused, nothing compiled, and the attempt says which command (as written). The review fix adds TeX's \input <name>
  // without braces, a name in double quotes (each form read a file outside the compile directory with real XeLaTeX) and a $ (kpathsea
  // puts an environment variable's value there).
  const refusals: [source: string, shown: string][] = [
    ...["/abs/secret", "..\\up", "sub/../../up", "C:/x/y", "~/home"].map((target): [string, string] => [`\\input{${target}}`, `\\input{${target}}`]),
    ["\\input /abs/secret", "\\input /abs/secret"], ["\\input C:/x/y\\relax", "\\input C:/x/y"], ["\\input{\"/abs path/secret\"}", "\\input{\"/abs path/secret\"}"],
    ["\\input \"C:/x y/z\"", "\\input \"C:/x y/z\""], ["\\includegraphics{\"../up\"}", "\\includegraphics{\"../up\"}"], ["\\input{$VAR/secret}", "\\input{$VAR/secret}"],
  ];
  for (const [source, shown] of refusals) {
    const refused = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.tex", content: REVTEX(source) }] });
    const outcome = await compileManuscript(refused.root, MR);
    assert.equal(outcome.status!.status, "failed", source);
    assert.equal(outcome.compiler.inputs.length, 0, `${source}: nothing compiled`);
    assert.ok(outcome.status!.attempts[0].error!.includes(`names files by an absolute path, a path with $ (an environment variable) or a path with .. (${shown} in paper.tex); such files are not read (decision D17)`),
      `${source}: ${outcome.status!.attempts[0].error}`);
  }
  // A .bbl of the author's with no database found: BibTeX never runs, so the .bbl is used as written.
  const bbl = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.tex", content: REVTEX("\\bibliography{absent}") }, { givenName: "paper.bbl", content: "\\begin{thebibliography}{1}\\end{thebibliography}\n" }] });
  assert.equal((await compileManuscript(bbl.root, MR)).compiler.manuscripts[0].bibtex, "never");
});

test("M13a render repair known figures: an invalid manuscript image fails only the local PDF attempt with no compile, no embedded figure or placed input, and the delivery, files and scientific run state unchanged", async t => {
  const { root } = await constructedManuscriptTask(t, { stageId: MR, files: [
    { givenName: "paper.tex", content: REVTEX("\\includegraphics{valid.png}\n\\includegraphics{bad.png}") },
    { givenName: "valid.png", content: syntheticPng(5, 4) }, { givenName: "bad.png", content: "not a PNG\n" },
  ] });
  const beforeStages = await snapshotTree(path.join(root, "stages"));
  const stateBefore = await fs.readFile(path.join(root, "run/state.json"));
  const outcome = await compileManuscript(root, MR);
  const attempt = outcome.status!.attempts[0];
  assert.equal(outcome.compiler.inputs.length, 0);
  assert.equal(outcome.status!.status, "failed");
  assert.equal(attempt.status, "failed");
  assert.match(attempt.error!, /already-placed image.*bad\.png.*complete PNG or JPEG/);
  assert.equal(attempt.sourceDirectory, null);
  assert.equal(attempt.texPath, null);
  assert.ok(attempt.inputs.every(item => item.placedAs === null));
  assert.deepEqual(attempt.figures!.map(item => [item.status, item.reason, item.fileName]), [
    ["not_embedded", NOTHING_COMPILED, null], ["not_embedded", attempt.figures![1].reason, null],
  ]);
  assert.match(attempt.figures![1].reason, /complete PNG or JPEG/);
  assert.deepEqual(snapshotChanges(beforeStages, await snapshotTree(path.join(root, "stages"))), []);
  assert.deepEqual(await fs.readFile(path.join(root, "run/state.json")), stateBefore, "no scientific/technical pause");
});

test("M13a B3 decision D17 (part B review fix): the scan reads every manuscript file but a .bib or .bbl (a .sty, .cls, .def, .clo or .ltx too, whose own \\input targets are then looked for), and every file an \\input or \\include names whatever its extension (a task file without .tex, a .sty, a .bbl of the manuscript), so a refused path in any of them fails the attempt; a .bib is BibTeX's and is not scanned", async t => {
  const refused: { name: string; files: { givenName: string; content: string }[]; taskFiles?: { path: string; content: string }[]; shown: string }[] = [
    ...[".sty", ".cls", ".def", ".clo", ".ltx"].map(extension => ({ name: `a manuscript ${extension}`, shown: `\\input{../up} in extra${extension}`,
      files: [{ givenName: "paper.tex", content: REVTEX("Text.") }, { givenName: `extra${extension}`, content: "\\ProvidesFile{extra}\n\\input{../up}\n" }] })),
    { name: "a task file \\input names without .tex", shown: "\\input /abs/secret in working/macros", files: [{ givenName: "paper.tex", content: REVTEX("\\input{working/macros}") }],
      taskFiles: [{ path: "working/macros", content: "\\def\\x{1}\n\\input /abs/secret\n" }] },
    { name: "a task .sty \\input names", shown: "\\input{$HOME/secret} in working/style.sty", files: [{ givenName: "paper.tex", content: REVTEX("\\input{working/style.sty}") }],
      taskFiles: [{ path: "working/style.sty", content: "\\input{$HOME/secret}\n" }] },
    { name: "a manuscript .bbl \\input names", shown: "\\input{C:/x/y} in notes.bbl", files: [{ givenName: "paper.tex", content: REVTEX("\\input{notes.bbl}") }, { givenName: "notes.bbl", content: "\\input{C:/x/y}\n" }] },
  ];
  for (const item of refused) {
    const { root } = await constructedManuscriptTask(t, { stageId: MR, files: item.files, taskFiles: item.taskFiles });
    const outcome = await compileManuscript(root, MR);
    assert.equal(outcome.status!.status, "failed", item.name);
    assert.equal(outcome.compiler.inputs.length, 0, `${item.name}: nothing compiled`);
    assert.ok(outcome.status!.attempts[0].error!.includes(`(${item.shown}); such files are not read (decision D17)`), `${item.name}: ${outcome.status!.attempts[0].error}`);
  }
  // A .sty of the manuscript is scanned for its targets as a .tex is: its \input of a task file is found and placed.
  const sty = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.tex", content: REVTEX("\\usepackage{defs}") }, { givenName: "defs.sty", content: "\\input{working/more}\n" }],
    taskFiles: [{ path: "working/more.tex", content: "\\def\\more{1}\n" }] });
  const placed = await compileManuscript(sty.root, MR);
  assert.equal(placed.status!.status, "available");
  assert.deepEqual(placed.compiler.manuscripts[0].files!.map(file => file.path), ["paper.tex", "defs.sty", "working/more.tex"]);
  // A .bib (BibTeX's database) is not scanned: a field that looks like a command is not a refused path.
  const bib = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.tex", content: REVTEX("\\cite{a}\n\\bibliography{refs}") },
    { givenName: "refs.bib", content: "@misc{a, note={see \\input{/abs/elsewhere}}}\n" }] });
  const compiled = await compileManuscript(bib.root, MR);
  assert.equal(compiled.status!.status, "available");
  assert.equal(compiled.compiler.manuscripts.length, 1);
});

test("M13a B3 (part B review fix): an attempt that compiles nothing (a refused path, decision D17; an author snapshot that is not JSON; a manuscript that cannot be typeset) embeds no figure and places no file: a figure ready to embed is not_embedded with the reason that nothing was compiled (its path and source kept; one not embedded keeps its own reason), and every input's placedAs is null", async t => {
  const png = syntheticPng(4, 3);
  const nothing = (attempt: PdfAttempt, name: string) => {
    assert.equal(attempt.status, "failed", name);
    assert.equal(attempt.sourceDirectory, null, name);
    assert.ok(attempt.inputs.length > 0, name);
    assert.deepEqual(attempt.inputs.map(input => input.placedAs), attempt.inputs.map(() => null), `${name}: no input is placed`);
    assert.ok(!attempt.figures!.some(figure => figure.status === "embedded"), `${name}: no figure is embedded`);
  };
  // REVTeX: a task figure that was found and checked, and a refused \input.
  const revtex = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.tex", content: REVTEX("\\includegraphics{working/plot}\n\\input{/abs/secret}") }],
    taskFiles: [{ path: "working/plot.png", content: png }] });
  const refusedAttempt = (await compileManuscript(revtex.root, MR)).status!.attempts[0];
  nothing(refusedAttempt, "refused");
  assert.deepEqual(refusedAttempt.inputs.map(input => [input.path, input.role, input.placedAs]), [[`${stageDirectory(MR)}/files/paper.tex`, "manuscript_file", null], ["working/plot.png", "task_file", null]]);
  assert.deepEqual(refusedAttempt.figures!.map(figure => [figure.locator, figure.status, figure.reason, figure.path, figure.fileName, figure.sha256, figure.source?.kind]),
    [["working/plot", "not_embedded", NOTHING_COMPILED, "working/plot.png", null, null, "task_file"]]);
  assert.equal(NOTHING_COMPILED, "Not embedded: nothing was compiled.");
  // Markdown: a figure of the task and one that is missing, with an author snapshot that is not JSON, and with one that cannot be typeset.
  const markdown = "# A constructed title\n\n## Abstract\n\nA constructed engineering fixture.\n\n## Results\n\n![A plot](working/plot.png)\n\n![Absent](working/absent.png)\n";
  for (const [name, snapshot, error] of [["not JSON", "not json\n", /is not JSON/], ["cannot be typeset", JSON.stringify({ authors: [{ id: "x", name: "Only a name" }] }), /The manuscript could not be typeset: /]] as const) {
    const task = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.md", content: markdown }], taskFiles: [{ path: "working/plot.png", content: png }] });
    await new FileRunStore(task.root).writeText("service/authors/authors-0002.json", snapshot);
    const attempt = (await compileManuscript(task.root, MR)).status!.attempts[0];
    nothing(attempt, name);
    assert.match(attempt.error!, error, name);
    assert.deepEqual(attempt.figures!.map(figure => [figure.locator, figure.status, figure.reason, figure.path, figure.fileName]), [
      ["working/plot.png", "not_embedded", NOTHING_COMPILED, "working/plot.png", null], ["working/absent.png", "not_embedded", "Not embedded: no such file in this task.", null, null]], name);
  }
  // The same Markdown manuscript with a usable snapshot embeds the figure and places its files (the rule is about compiling nothing).
  const fine = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.md", content: markdown }], taskFiles: [{ path: "working/plot.png", content: png }] });
  const available = (await compileManuscript(fine.root, MR)).status!.attempts[0];
  assert.equal(available.status, "available");
  assert.deepEqual(available.figures!.map(figure => figure.status), ["embedded", "not_embedded"]);
  assert.deepEqual(available.inputs.map(input => input.placedAs), ["manuscript.tex", `figure-${sha256(png)}.png`]);
});

test("M13a B3 (part B review fix): a manuscript compile has its own time limit (300 s, or manuscriptTimeoutMs) while a reading version keeps 180 s (or timeoutMs); an edit during a manuscript compile compiles the manuscript once more, at the edited bytes, and a retry meanwhile joins the running job", async t => {
  assert.deepEqual([PDF_COMPILE_TIMEOUT_MS, MANUSCRIPT_COMPILE_TIMEOUT_MS], [180_000, 300_000]);
  const { root } = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.tex", content: REVTEX("First.") }] });
  const limits = async (options: { timeoutMs?: number; manuscriptTimeoutMs?: number }) => {
    const compiler = new RecordingCompiler();
    const queue = new PdfQueue({ compiler: compiler.compile, clock: NOW, ...options });
    queue.enqueue(root, MR, "regenerate");
    queue.enqueue(root, MR, "regenerate", "manuscript");
    await queue.idle();
    return compiler.inputs.map(input => [input.main === undefined ? "reading" : "manuscript", input.timeoutMs]);
  };
  assert.deepEqual(await limits({}), [["reading", 180_000], ["manuscript", 300_000]]);
  assert.deepEqual(await limits({ manuscriptTimeoutMs: 1_234 }), [["reading", 180_000], ["manuscript", 1_234]]);
  assert.deepEqual(await limits({ timeoutMs: 4_321 }), [["reading", 4_321], ["manuscript", 300_000]]);
  // An edit while the manuscript compiles (the service saves the file, then queues an edit job): one more compile after it.
  const edited = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.tex", content: REVTEX("First.") }] });
  const compiler = new RecordingCompiler();
  const hold = deferred<void>();
  const started = deferred<void>();
  compiler.hold = hold.promise;
  const queue = new PdfQueue({ compiler: async input => { started.resolve(); return compiler.compile(input); }, clock: NOW });
  queue.enqueue(edited.root, MR, "delivery", "manuscript");
  await started.promise;
  await fs.writeFile(path.join(edited.root, stageDirectory(MR), "files", "paper.tex"), REVTEX("Edited."));
  assert.deepEqual(queue.enqueue(edited.root, MR, "edit", "manuscript"), { reason: "delivery", state: "compiling", joined: true });
  assert.deepEqual(queue.enqueue(edited.root, MR, "retry", "manuscript"), { reason: "delivery", state: "compiling", joined: true });
  hold.resolve();
  await queue.idle();
  assert.deepEqual((await status(edited.root, MR))!.attempts.map(attempt => [attempt.reason, attempt.status]), [["delivery", "available"], ["edit", "available"]]);
  assert.deepEqual(compiler.manuscripts.map(input => Buffer.from(input.files!.find(file => file.path === "paper.tex")!.bytes).toString("utf8").includes("Edited.")), [false, true]);
  // A retry alone while it compiles (no edit) joins it: nothing is compiled after it.
  const again = deferred<void>();
  compiler.hold = again.promise;
  const restarted = deferred<void>();
  const second = new PdfQueue({ compiler: async input => { restarted.resolve(); return compiler.compile(input); }, clock: NOW });
  second.enqueue(edited.root, MR, "regenerate", "manuscript");
  await restarted.promise;
  second.enqueue(edited.root, MR, "retry", "manuscript");
  again.resolve();
  await second.idle();
  assert.deepEqual((await status(edited.root, MR))!.attempts.map(attempt => attempt.reason), ["delivery", "edit", "regenerate"]);
});

test("M13a B3: a compile that fails leaves the delivery as it was and records the failure with its log and source; retry makes a new attempt that keeps the earlier one; a job for a stage no longer delivered writes nothing; onAttemptEnd follows every job of either kind once it has left the running jobs", async t => {
  const { root } = await constructedManuscriptTask(t, { stageId: MR, files: [{ givenName: "paper.tex", content: REVTEX("Text.") }] });
  const before = await snapshotTree(path.join(root, "stages"));
  const compiler = new RecordingCompiler();
  compiler.failWhen = () => true;
  const ends: string[] = [];
  const queue: PdfQueue = new PdfQueue({ compiler: compiler.compile, clock: NOW,
    onAttemptEnd: (_root, stage, kind, end) => { ends.push(`${stage} ${kind} ${end} ${queue.pending(root, stage, kind) === null ? "not pending" : "pending"}`); } });
  queue.enqueue(root, MR, "delivery", "manuscript");
  await queue.idle();
  const failed = (await status(root, MR))!;
  assert.equal(failed.status, "failed");
  assert.match(failed.attempts[0].error!, /^XeLaTeX pass 1 ended with exit code 1\. The manuscript files and presentations\/23-manuscript_review\/manuscript\/attempt-[0-9a-f-]+\/source are kept; see presentations\/23-manuscript_review\/manuscript\/attempt-[0-9a-f-]+\/compile\.log\.$/);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(path.join(root, "stages"))), [], "the stage's files are unchanged");
  const firstSource = await snapshotTree(path.join(root, failed.attempts[0].sourceDirectory!));
  compiler.failWhen = () => false;
  queue.enqueue(root, MR, "retry", "manuscript");
  await queue.idle();
  const retried = (await status(root, MR))!;
  assert.deepEqual(retried.attempts.map(attempt => [attempt.number, attempt.reason, attempt.status]), [[1, "delivery", "failed"], [2, "retry", "available"]]);
  assert.equal(retried.current?.attemptId, retried.attempts[1].attemptId);
  assert.deepEqual(await snapshotTree(path.join(root, failed.attempts[0].sourceDirectory!)), firstSource, "the earlier attempt is kept as it was");
  // A reading-version job of the same stage ends too (the stage files exist), and a job for a stage not delivered writes nothing.
  queue.enqueue(root, MR, "regenerate");
  queue.enqueue(root, JFR, "delivery", "manuscript");
  await queue.idle();
  assert.equal(await fs.stat(path.join(root, manuscriptPdfStatusPath(JFR))).catch(() => null), null);
  assert.deepEqual(ends, ["manuscript_review manuscript failed not pending", "manuscript_review manuscript available not pending", "manuscript_review reading available not pending",
    "journal_fit_review manuscript none not pending"]);
  assert.equal(queue.enqueue(root, "evidence_synthesis", "delivery", "manuscript"), null, "only a manuscript stage has a manuscript PDF");
});

test("M13a B3: a manuscript attempt a stopped process left pending is marked interrupted and resumed by the delivery scan, and when nothing changed the scan queues nothing; pdfInventory lists every PDF of the task (reading versions, and each manuscript PDF that exists or whose delivery registered one)", async t => {
  const root = await copyTemplate(t, await afterManuscriptReview());
  const compiler = new RecordingCompiler();
  const first = new PdfQueue({ compiler: compiler.compile, clock: NOW });
  await first.enqueueDelivered(root);
  await first.idle();
  assert.deepEqual(compiler.manuscripts.map(input => input.main), ["manuscript.tex", "paper.tex"], "the draft's body (Markdown) and the review's paper.tex (REVTeX)");
  const inventory = await pdfInventory(new FileRunStore(root));
  assert.equal(inventory.filter(entry => entry.kind === "reading").length, 23);
  assert.deepEqual(inventory.filter(entry => entry.kind === "manuscript").map(entry => [entry.stageId, entry.status, entry.latest?.format]), [[MD, "available", "markdown"], [MR, "available", "revtex"]]);
  // A process stopped during a manuscript compile: its attempt stays pending.
  const hold = deferred<void>();
  compiler.hold = hold.promise;
  const stopped = new PdfQueue({ compiler: compiler.compile, clock: NOW });
  const compiled = compiler.inputs.length;
  stopped.enqueue(root, MR, "regenerate", "manuscript");
  // Stopped once its compile runs (its attempt and source are written).
  for (let tries = 0; tries < 400 && compiler.inputs.length === compiled; tries++) await new Promise(resolve => setTimeout(resolve, 5));
  stopped.dispose();
  hold.resolve();
  await stopped.idle();
  compiler.hold = null;
  assert.equal((await status(root, MR))!.status, "pending");
  const restarted = new PdfQueue({ compiler: compiler.compile, clock: NOW });
  await restarted.enqueueDelivered(root);
  await restarted.idle();
  const resumed = (await status(root, MR))!;
  assert.deepEqual(resumed.attempts.slice(-2).map(attempt => [attempt.reason, attempt.status]), [["regenerate", "interrupted"], ["resume", "available"]]);
  assert.match(resumed.attempts.at(-2)!.error!, /The process stopped before this compile finished/);
  // Nothing changed since: the scan queues nothing (no attempt is made again and again).
  const count = compiler.inputs.length;
  await restarted.enqueueDelivered(root);
  await restarted.idle();
  assert.equal(compiler.inputs.length, count);
});

/** A copy of a template task in a temporary directory. */
async function copyTemplate(t: test.TestContext, template: string): Promise<string> {
  const root = path.join(await tempDirectory(t), path.basename(template));
  await fs.cp(template, root, { recursive: true });
  return root;
}

/** Waits for the service's background work (operations and PDF jobs) of a task. */
const settle = async (h: { service: { idle(taskId?: string): Promise<void> } }, taskId: string) => { await h.service.idle(taskId); await h.service.idle(taskId); };
const manuscriptStatus = async (root: string, stageId: StageId): Promise<PdfStageStatus> => (await status(root, stageId))!;
const reasons = (value: PdfStageStatus) => value.attempts.map(attempt => [attempt.reason, attempt.status]);
const sourceOf = (root: string, attempt: PdfAttempt) => snapshotTree(path.join(root, attempt.sourceDirectory!));

test("M13a B3 triggers through the service: the delivery that registered a manuscript queues its PDF (a Markdown draft with the task's author snapshot, REVTeX with BibTeX); an edit of a manuscript file queues it again at the new version and keeps the earlier attempt; a build before the Final Report does not register an outside change (it says the bytes are not the registered version); once the next request registered it, the delivery scan compiles it; an edit of the replaced draft compiles the draft's own PDF; no PDF job calls a model", async t => {
  const { h, taskId, root, compiler } = await serviceWithTask(t, await atManuscriptReview());
  const draft = await manuscriptStatus(root, MD);
  assert.deepEqual(reasons(draft), [["delivery", "available"]], "the startup scan compiled the draft's manuscript PDF");
  const snapshotBytes = await fs.readFile(path.join(root, "service/authors/authors-0001.json"));
  assert.deepEqual([draft.attempts[0].format, draft.attempts[0].mainFile, draft.attempts[0].authorSnapshot], ["markdown", draftBodyPath,
    { path: "service/authors/authors-0001.json", version: 1, sha256: sha256(snapshotBytes) }]);
  assert.deepEqual(await fs.readFile(path.join(root, path.posix.dirname(draft.attempts[0].sourceDirectory!), "author-snapshot.json")), snapshotBytes, "the snapshot is copied byte for byte");
  assert.ok((await fs.readFile(path.join(root, draft.attempts[0].texPath!), "utf8")).includes(`\\author{${AUTHOR_A.name}}`));
  // Manuscript Review delivers paper.tex and refs.bib.
  h.fetch.script = () => ({ content: `${MANUSCRIPT_PDF_FIXTURE}\nReview.\n=== AP:MANUSCRIPT-FILE paper.tex ===\n${PAPER}=== AP:END-FILE ===\n=== AP:MANUSCRIPT-FILE refs.bib ===\n${REFS}=== AP:END-FILE ===\n` });
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, { modelId: "route-model" })).status, 202);
  await settle(h, taskId);
  const review = await manuscriptStatus(root, MR);
  assert.deepEqual(reasons(review), [["delivery", "available"]]);
  assert.deepEqual([review.attempts[0].format, review.attempts[0].bibtex, review.attempts[0].authorSnapshot], ["revtex", "auto", null]);
  // A user edit of paper.tex: the edit answer names the manuscript job; the new attempt reads version 2; the first is kept.
  const firstSource = await sourceOf(root, review.attempts[0]);
  const edited = await h.call("POST", `${LW}/tasks/${taskId}/edits`, { path: paperPath, content: NEW_PAPER });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.deepEqual([edited.body.edit.pdf, edited.body.edit.manuscriptPdf?.reason], [null, "edit"], "a manuscript file has no reading version of its own; its manuscript PDF is queued");
  await settle(h, taskId);
  let now = await manuscriptStatus(root, MR);
  assert.deepEqual(reasons(now), [["delivery", "available"], ["edit", "available"]]);
  assert.deepEqual(now.attempts[1].manuscriptFiles, [{ path: paperPath, version: 2 }, { path: refsPath, version: 1 }]);
  assert.equal(await fs.readFile(path.join(root, now.attempts[1].texPath!), "utf8"), NEW_PAPER);
  assert.deepEqual(await sourceOf(root, review.attempts[0]), firstSource, "the earlier attempt is unchanged");
  // Changed outside the application before the Final Report: a regenerate compiles the bytes it finds and says they are not a registered version.
  const outside = `${NEW_PAPER}% changed in another editor\n`;
  await fs.writeFile(path.join(root, paperPath), outside);
  const editsBefore = (await readEdits(new FileRunStore(root))).length;
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/${MR}/manuscript/regenerate`)).status, 202);
  await settle(h, taskId);
  now = await manuscriptStatus(root, MR);
  assert.deepEqual(now.attempts[2].inputs.find(input => input.path === paperPath)?.asRegistered, false);
  assert.ok(now.attempts[2].warnings?.some(item => item.startsWith(`${paperPath}: the bytes read are not those of its registered version 2`)), JSON.stringify(now.attempts[2].warnings));
  assert.equal((await readEdits(new FileRunStore(root))).length, editsBefore, "before the Final Report a build registers nothing");
  // The next request registers the change; the delivery scan after it compiles version 3.
  h.fetch.script = () => ({ content: `${MANUSCRIPT_PDF_FIXTURE}\nJournal fit without a new manuscript.\n` });
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
  await settle(h, taskId);
  now = await manuscriptStatus(root, MR);
  assert.deepEqual(reasons(now).at(-1), ["edit", "available"]);
  assert.deepEqual(now.attempts.at(-1)!.manuscriptFiles, [{ path: paperPath, version: 3 }, { path: refsPath, version: 1 }]);
  assert.equal(now.attempts.at(-1)!.inputs.find(input => input.path === paperPath)?.asRegistered, true);
  assert.equal(await status(root, JFR), null, "Journal-Fit Review registered no manuscript: it has no manuscript PDF");
  // An edit of the draft's body (registered as the manuscript, replaced since): its reading version and its own manuscript PDF.
  const body = await fs.readFile(path.join(root, draftBodyPath), "utf8");
  const draftEdit = await h.call("POST", `${LW}/tasks/${taskId}/edits`, { path: draftBodyPath, content: `${body}\nA sentence the user added.\n` });
  assert.deepEqual([draftEdit.body.edit.pdf?.reason, draftEdit.body.edit.manuscriptPdf?.reason], ["edit", "edit"]);
  await settle(h, taskId);
  assert.deepEqual(reasons(await manuscriptStatus(root, MD)), [["delivery", "available"], ["edit", "available"]]);
  assert.equal(h.fetch.count, 2, "only the two stage calls; no PDF job calls a model");
  // The view: each manuscript stage's PDF, and the current manuscript's.
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  const of = (stageId: StageId) => view.deliveries.find((item: { stageId: string }) => item.stageId === stageId).manuscriptPdf;
  assert.equal(of(JFR), null);
  assert.equal(of("evidence_synthesis"), null);
  assert.deepEqual([of(MR).status, of(MR).format, of(MR).attempts, of(MR).authorSnapshot], ["available", "revtex", now.attempts.length, { used: null, current: 1, note: null }]);
  assert.equal(of(MR).sourceBundle, `/api/v4/lightweight/tasks/${taskId}/pdf/${MR}/manuscript/${now.attempts.at(-1)!.attemptId}/source.zip`);
  assert.deepEqual(view.researchState.currentManuscriptPdf, of(MR));
  assert.ok(compiler.manuscripts.length >= 5);
});

test("M13a B3 decision D6: after the Final Report a manuscript PDF build first registers a change made outside the application (registerLocalChanges), so the attempt compiles a registered version; the view says which author snapshot a Markdown manuscript was made with and that a newer one is not used until regenerated (decision D12)", async t => {
  const { h, taskId, root } = await serviceWithTask(t, await afterFinalReport());
  assert.equal((await manuscriptStatus(root, MR)).status, "available");
  const outside = `${PAPER}% changed after the Final Report\n`;
  await fs.writeFile(path.join(root, paperPath), outside);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/${MR}/manuscript/regenerate`)).status, 202);
  await settle(h, taskId);
  const latest = (await manuscriptStatus(root, MR)).attempts.at(-1)!;
  const registered = (await readEdits(new FileRunStore(root))).filter(record => record.path === paperPath && record.kind === "external_edit");
  assert.equal(registered.length, 1, "the change was registered before the build");
  assert.deepEqual([latest.manuscriptFiles?.[0], latest.inputs[0].asRegistered, latest.inputs[0].sha256], [{ path: paperPath, version: 2 }, true, sha256(outside)]);
  // Decision D12: a new author snapshot recompiles nothing; the view names the version used and the current one.
  await saveAuthorSnapshot(root, 2, [AUTHOR_B]);
  await settle(h, taskId);
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  const draft = view.deliveries.find((item: { stageId: string }) => item.stageId === MD).manuscriptPdf;
  assert.deepEqual(draft.authorSnapshot, { used: 1, current: 2,
    note: "made with the task's author snapshot version 1; the task's author snapshot is now version 2 (regenerate the manuscript PDF to use it)" });
  assert.deepEqual(reasons(await manuscriptStatus(root, MD)), [["delivery", "available"]], "nothing was compiled again by itself");
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/${MD}/manuscript/regenerate`)).status, 202);
  await settle(h, taskId);
  const again = (await manuscriptStatus(root, MD)).attempts.at(-1)!;
  assert.equal(again.authorSnapshot?.version, 2);
  assert.ok((await fs.readFile(path.join(root, again.texPath!), "utf8")).includes(`\\author{${AUTHOR_B.name}}`));
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}`)).body.deliveries.find((item: { stageId: string }) => item.stageId === MD).manuscriptPdf.authorSnapshot.note, null);
  assert.equal(h.fetch.count, 0);
});

test("M13a B3 routes: the manuscript PDF's status, its attempt files and source bundle, retry and regenerate (a retry of an available PDF refused, a stage that registered no manuscript has none), and a redo refused while the stage's manuscript PDF compiles, then moving it to history/ with the delivery", async t => {
  const compiler = new RecordingCompiler();
  const { h, taskId, root } = await serviceWithTask(t, await afterManuscriptReview(), { compiler });
  const base = `${LW}/tasks/${taskId}/pdf`;
  const shown = (await h.call("GET", `${base}/${MR}/manuscript`)).body;
  assert.deepEqual([shown.kind, shown.inherited, shown.registered, shown.status.status, shown.job, shown.unreadable], ["manuscript", false, true, "available", null, null]);
  const attempt = shown.status.attempts[0] as PdfAttempt;
  for (const [kind, expected] of [["pdf", 200], ["tex", 200], ["log", 200], ["figures", 200], ["author-snapshot", 404], ["nope", 404]] as const)
    assert.equal((await h.call("GET", `${base}/${MR}/manuscript/${attempt.attemptId}/${kind}`)).status, expected, kind);
  assert.equal((await h.call("GET", `${base}/${MR}/manuscript/${attempt.attemptId}/tex`)).raw.toString("utf8"), PAPER);
  const draftAttempt = (await manuscriptStatus(root, MD)).attempts[0];
  assert.equal((await h.call("GET", `${base}/${MD}/manuscript/${draftAttempt.attemptId}/author-snapshot`)).status, 200);
  const zip = await h.call("GET", `${base}/${MR}/manuscript/${attempt.attemptId}/source.zip`);
  assert.equal(zip.status, 200);
  assert.equal(zip.headers.get("content-type"), "application/zip");
  assert.equal(zip.headers.get("x-source-package-sha256"), sha256(zip.raw));
  assert.equal((await h.call("GET", `${base}/${MR}/manuscript/attempt-nope/source.zip`)).status, 404);
  // Retry and regenerate.
  const before = await snapshotTree(root);
  const refused = await h.call("POST", `${base}/${MR}/manuscript/retry`);
  assert.equal(refused.status, 409);
  assert.match(JSON.stringify(refused.body.rejection), /the latest manuscript PDF compile of this stage succeeded/);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)).filter(change => !/^run\/(?:(?:events|activity)\.jsonl)?$/.test(change)), [], "a refused retry writes nothing but its record");
  assert.equal((await h.call("POST", `${base}/evidence_synthesis/manuscript/regenerate`)).status, 404);
  assert.equal((await h.call("GET", `${base}/evidence_synthesis/manuscript`)).body.registered, false);
  // A redo of Manuscript Review is refused while its manuscript PDF compiles (it writes into presentations/23-…, which a redo moves).
  const hold = deferred<void>();
  compiler.hold = hold.promise;
  const queued = await h.call("POST", `${base}/${MR}/manuscript/regenerate`);
  assert.deepEqual([queued.status, queued.body.queued.kind, queued.body.queued.requested], [202, "manuscript", "regenerate"]);
  for (let tries = 0; tries < 400 && h.service.pdf.pending(root, MR, "manuscript")?.state !== "compiling"; tries++) await new Promise(resolve => setTimeout(resolve, 5));
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.deepEqual([view.redo.available, view.redo.reason], [false, "the manuscript PDF of Manuscript Review is compiling now; redo when that compile has ended (no model call)"]);
  const redoRefused = await h.call("POST", `${LW}/tasks/${taskId}/redo`, { stageId: MR });
  assert.equal(redoRefused.status, 409);
  assert.match(JSON.stringify(redoRefused.body.rejection), /its manuscript PDF is compiling now/);
  hold.resolve();
  compiler.hold = null;
  await settle(h, taskId);
  const redone = await h.call("POST", `${LW}/tasks/${taskId}/redo`, { stageId: MR });
  assert.equal(redone.status, 200, JSON.stringify(redone.body));
  const history = redone.body.redo.historyDirectory as string;
  assert.equal(await fs.stat(path.join(root, "presentations/23-manuscript_review")).catch(() => null), null, "the stage's presentations moved");
  assert.deepEqual(reasons(await readJson<PdfStageStatus>(root, `${history}/presentations/23-manuscript_review/manuscript/status.json`)),
    [["delivery", "available"], ["regenerate", "available"]], "the manuscript PDF moved to history/ with the delivery");
  assert.equal(await status(root, MR), null);
});

test("M13a B3, B4 (review fix) a linked run's inherited manuscript stage: its manuscript PDF is the origin's as the origin left it (inherited, every path of it under inherited/), its attempt files and source bundle are served from there (the bundle holds the origin's bytes), the read-only command writes the same bundle, pdfInventory lists it as inherited, and retry and regenerate are refused without compiling or writing in inherited/", async t => {
  const compiler = new RecordingCompiler();
  const { h, taskId: origin, root: originRoot } = await serviceWithTask(t, await afterManuscriptReview(), { compiler });
  const created = await h.call("POST", `${LW}/tasks/${origin}/linked-runs`, { boundaryStageId: MR });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const taskId = created.body.task.taskId as string;
  const root = path.join(path.dirname(originRoot), taskId);
  await settle(h, taskId);
  const compiled = compiler.inputs.length;
  const inheritedBefore = await snapshotTree(path.join(root, "inherited"));
  const base = `${LW}/tasks/${taskId}/pdf`;
  // The status: the origin's attempts, every path mapped into inherited/.
  const shown = (await h.call("GET", `${base}/${MR}/manuscript`)).body;
  assert.deepEqual([shown.kind, shown.inherited, shown.registered, shown.status.status, shown.job, shown.unreadable], ["manuscript", true, true, "available", null, null]);
  const originAttempt = (await manuscriptStatus(originRoot, MR)).attempts.at(-1)!;
  const attempt = shown.status.attempts.at(-1) as PdfAttempt;
  const directory = "inherited/presentations/23-manuscript_review/manuscript";
  assert.equal(attempt.attemptId, originAttempt.attemptId);
  assert.deepEqual([attempt.pdfPath, attempt.texPath, attempt.logPath, attempt.sourceDirectory, shown.status.current.pdfPath],
    [originAttempt.pdfPath, originAttempt.texPath, originAttempt.logPath, originAttempt.sourceDirectory, originAttempt.pdfPath].map(item => `inherited/${item}`));
  assert.ok(attempt.sourceDirectory!.startsWith(`${directory}/${attempt.attemptId}/`), attempt.sourceDirectory!);
  assert.equal(await status(root, MR), null, "the linked run has no manuscript PDF of its own for the stage");
  // The attempt's files and source bundle, from inherited/.
  for (const [kind, expected] of [["pdf", 200], ["tex", 200], ["log", 200], ["figures", 200], ["author-snapshot", 404]] as const)
    assert.equal((await h.call("GET", `${base}/${MR}/manuscript/${attempt.attemptId}/${kind}`)).status, expected, kind);
  assert.equal((await h.call("GET", `${base}/${MR}/manuscript/${attempt.attemptId}/tex`)).raw.toString("utf8"), PAPER);
  assert.deepEqual((await h.call("GET", `${base}/${MR}/manuscript/${attempt.attemptId}/pdf`)).raw, await fs.readFile(path.join(originRoot, originAttempt.pdfPath!)));
  const draft = (await h.call("GET", `${base}/${MD}/manuscript`)).body;
  assert.deepEqual([draft.inherited, draft.status.status], [true, "available"]);
  assert.equal((await h.call("GET", `${base}/${MD}/manuscript/${draft.status.attempts[0].attemptId}/author-snapshot`)).status, 200);
  const zip = await h.call("GET", `${base}/${MR}/manuscript/${attempt.attemptId}/source.zip`);
  assert.equal(zip.status, 200, zip.raw.toString("utf8"));
  const originZip = await h.call("GET", `${LW}/tasks/${origin}/pdf/${MR}/manuscript/${attempt.attemptId}/source.zip`);
  const entries = readStoreZip(zip.raw), originEntries = readStoreZip(originZip.raw);
  assert.deepEqual([...entries.keys()], [...originEntries.keys()]);
  assert.ok([...entries.keys()].some(name => name.endsWith("/source/paper.tex")));
  for (const [name, bytes] of entries) {
    if (!name.endsWith("/manifest.json")) { assert.deepEqual(bytes, originEntries.get(name), name); continue; }
    const manifest = JSON.parse(bytes.toString("utf8")), originManifest = JSON.parse(originEntries.get(name)!.toString("utf8"));
    assert.deepEqual([manifest.taskId, originManifest.taskId], [taskId, origin]);
    assert.deepEqual({ ...manifest, taskId: null }, { ...originManifest, taskId: null }, "the same files, sizes and sha256");
  }
  // The read-only command, with the stage (its current attempt), writes the same bundle.
  const out = path.join(await tempDirectory(t), "inherited-bundle.zip");
  const server = fileURLToPath(new URL("../../", import.meta.url));
  const command = await promisify(execFile)(process.execPath, ["--import", "tsx", "../tools/lightweight/export-manuscript-source.mts", "--task", root, "--stage", MR, "--out", out], { cwd: server, windowsHide: true })
    .then(result => ({ code: 0, ...result }), (error: { code: number; stdout: string; stderr: string }) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }));
  assert.equal(command.code, 0, command.stderr);
  assert.deepEqual(await fs.readFile(out), zip.raw);
  // pdfInventory: the inherited manuscript PDFs, from inherited/ (paths as the origin recorded them, J33).
  assert.deepEqual((await pdfInventory(new FileRunStore(root))).filter(entry => entry.kind === "manuscript").map(entry => [entry.stageId, entry.inherited, entry.statusPath, entry.status, entry.latest?.pdfPath]), [
    [MD, true, "inherited/presentations/22-manuscript_draft/manuscript/status.json", "available", draft.status.attempts.at(-1).pdfPath.slice("inherited/".length)],
    [MR, true, `${directory}/status.json`, "available", originAttempt.pdfPath]]);
  // Retry and regenerate are refused: inherited/ is read-only.
  for (const reason of ["retry", "regenerate"]) {
    const refused = await h.call("POST", `${base}/${MR}/manuscript/${reason}`);
    assert.equal(refused.status, 409, `${reason}: ${JSON.stringify(refused.body)}`);
    assert.match(JSON.stringify(refused.body.rejection), /an inherited stage of this linked run.*keeps the manuscript PDF its origin made \(read-only in inherited\/\)/, reason);
  }
  await settle(h, taskId);
  assert.equal(compiler.inputs.length, compiled, "nothing was compiled for the linked run");
  assert.deepEqual(snapshotChanges(inheritedBefore, await snapshotTree(path.join(root, "inherited"))), [], "inherited/ is unchanged");
});
