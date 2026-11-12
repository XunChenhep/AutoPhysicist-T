// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts", TeX Live first on PATH). The
// single-column manuscript with the real XeLaTeX (implementation plan M13a item 2 and its acceptance V7; decisions D9, D13, D14):
// M13a B2: a constructed Markdown manuscript typeset by the ported article (render/manuscript/article.ts) and compiled by the
// compile wrapper with the manuscript time limit: the default revtex4-2 layout in one column, the title, authors and abstract,
// sections and subsections, a display equation, a table float whose cells hold <br>, and a table of 60 rows set as a longtable*
// across pages with its header repeated; Greek, superscripts and symbols in the text have their glyphs (no character missing
// from the fonts). With LW_M13A_EVIDENCE=<directory> the PDF, its TeX, the compile log, the text of each page and (when
// pdftoppm is on PATH) a PNG of each page are copied to <directory>/manuscript-markdown/. The page-by-page review is part F's
// (V7). M13a B5 (design V7, R10): the manuscript PDF job (render/queue.ts kind "manuscript") with the real XeLaTeX on constructed
// deliveries (helpers/manuscriptPdf.ts): a Markdown manuscript with the task's authors, a program's figure and a 64-row table across
// pages, and REVTeX source with apsrev4-2 and its .bib (saved under another name), a section it inputs, a task figure, the author's
// \clearpage and a 70-row longtable* across pages; every page's text is read (pdf-parse); each attempt's source bundle is unpacked and
// compiled again by its README's commands, giving as many pages. A Markdown manuscript has no way to ask for a page break (its text is
// set as text; part B handoff J27), so its pagination is checked across the long table. With LW_M13A_EVIDENCE=<directory> each job's
// attempt directory, page texts, PNGs, bundle and recompiled PDF go to <directory>/manuscript-markdown-job/ and
// manuscript-revtex-bibtex/. Part B review fix: a lower-case Greek letter in a \section title (which revtex4-2 sets in capitals) stays
// lower case in the PDF's text. Results are "constructed".
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PDFParse } from "pdf-parse";
import { LIGHTWEIGHT_FLOW } from "../../../src/generated/lightweightFlow.generated.js";
import { compileWithXelatex, MANUSCRIPT_COMPILE_TIMEOUT_MS } from "../../../src/lightweight/render/compile.js";
import { markdownManuscriptTex } from "../../../src/lightweight/render/manuscript/article.js";
import { manuscriptFromMarkdown } from "../../../src/lightweight/render/manuscript/fromMarkdown.js";
import { ORCID_ICON_FILE } from "../../../src/lightweight/render/manuscript/orcid.js";
import { manuscriptSourceBundle } from "../../../src/lightweight/render/manuscript/sourceBundle.js";
import { missingCharactersOf, PdfQueue, readManuscriptPdfStatus, type PdfAttempt } from "../../../src/lightweight/render/queue.js";
import type { StageId } from "../../../src/lightweight/stages.js";
import { FileRunStore } from "../../../src/lightweight/store.js";
import { constructedManuscriptTask, readStoreZip, sha256, syntheticPng, unpack } from "../helpers/manuscriptPdf.js";
import { STAGE_22_TYPESETTING } from "../helpers/manuscriptStageTexts.js";
import { snapshotTree, tempDirectory } from "../helpers/taskFixture.js";

const ROWS = Array.from({ length: 60 }, (_, index) => `| ${index + 1} | ${(0.05 * index).toFixed(2)} | entry ${index + 1}<br>second line | σ⁴ ≈ ${index + 1} |`).join("\n");
const MANUSCRIPT = `# Response of a constructed quantity to a scale

## Abstract

A constructed engineering fixture (M13a B2), not research. We report a shift of $T_c$ [@r1]; the text has σ, GeV⁴, ≈ and T′.

## Introduction

The earlier result [@r2] is extended here.

### Setting

The model has a scale $\\Lambda$ and a coupling $g^2 = 4\\pi\\alpha$.

#### Parameters

The parameters are listed below.

| Name | Value<br>(unit) |
| --- | ---: |
| [lo, hi] | [0.25, 0.75] |
| * marked | 1.5<br>(fixed) |

## Results

The energy is

$$E = m c^2$$ [the rest energy]

Table: Sixty constructed rows [@r1]
| # | x | note | symbols |
| --- | ---: | :---: | --- |
${ROWS}

After the long table the text goes on.

## References

[r1] A. Author, A synthetic reference (2020).

[r2] B. Writer, Another synthetic reference (2021).
`;
const AUTHORS = [{ id: "a1", name: "Saved Author", affiliation: "Saved Institute", address: "Saved Address", email: "mail-field-of-the-author", orcid: "0000-0000-0000-000X", fund: "Saved grant support" },
  { id: "a2", name: "Zoë Writer", affiliation: "Second Institute", address: "", email: "", orcid: "", fund: "" }];

async function pages(bytes: Buffer): Promise<string[]> {
  const parser = new PDFParse({ data: bytes });
  try { return (await parser.getText()).pages.map(page => page.text); } finally { await parser.destroy(); }
}

async function bylineLinks(bytes: Buffer): Promise<string[]> {
  const parser = new PDFParse({ data: bytes });
  try {
    const info = await parser.getInfo({ parsePageInfo: true, partial: [1] });
    return info.pages[0].links.map(link => link.url).sort();
  } finally { await parser.destroy(); }
}

test("real XeLaTeX (M13a B2): a Markdown manuscript typeset by the ported article compiles to a single-column revtex4-2 article with subsections, a float with <br> in its cells, a 60-row longtable across pages with its header repeated, and every text character in its fonts (V2, constructed)", async t => {
  const scratchRoot = await tempDirectory(t);
  const tex = markdownManuscriptTex(MANUSCRIPT, AUTHORS);
  const started = Date.now();
  const result = await compileWithXelatex({ tex, main: "manuscript.tex", bibtex: "never", signal: new AbortController().signal, timeoutMs: MANUSCRIPT_COMPILE_TIMEOUT_MS, scratchRoot });
  const seconds = (Date.now() - started) / 1000;
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3000)}`);
  assert.equal(result.warnings, undefined, "no undefined citation or reference");
  assert.deepEqual(missingCharactersOf(result.log), [], "every character of the text has a glyph");
  const texts = await pages(result.pdf!);
  const flat = texts.map(text => text.replace(/\s+/g, " "));
  assert.ok(texts.length >= 2, `${texts.length} pages`);
  for (const piece of ["Response of a constructed quantity to a scale", "Saved Author", "Zoë Writer", "Saved Institute, Saved Address", "INTRODUCTION", "A. Setting", "1. Parameters"])
    assert.ok(flat[0].includes(piece), `page 1 has ${piece}`);
  assert.doesNotMatch(flat[0], /Manuscript draft\. Publication readiness/, "workflow notices stay outside the scholarly manuscript");
  assert.match(flat[0], /σ, GeV ?4 ?, ≈ and T′/, "Greek, a superscript and symbols in the text");
  const all = flat.join(" ");
  assert.ok(all.includes("[lo, hi] [0.25, 0.75]") && all.includes("* marked"), "first cells starting with [ and *");
  assert.match(all, /Value \(unit\)/);
  assert.ok(!/<br/i.test(all), "no <br> is printed");
  assert.match(all, /TABLE I: Sixty constructed rows \[1\]/, "the caption of the long table (the float has none, so no number)");
  for (let row = 1; row <= 60; row++) assert.match(all, new RegExp(`(?:^| )${row} ${(0.05 * (row - 1)).toFixed(2)} entry ${row} second line`), `row ${row} of the long table`);
  const withHeader = texts.filter(text => /#\s+x\s+note\s+symbols/.test(text)).length;
  assert.ok(withHeader >= 2, `the long table's header is on ${withHeader} pages`);
  assert.ok(all.includes("After the long table the text goes on."));
  assert.match(all, /\[1\] A\. Author, A synthetic reference \(2020\)\./);
  const directory = process.env.LW_M13A_EVIDENCE;
  if (directory) {
    const target = path.join(directory, "manuscript-markdown");
    await fs.mkdir(target, { recursive: true });
    await fs.writeFile(path.join(target, "manuscript.pdf"), result.pdf!);
    await fs.writeFile(path.join(target, "manuscript.tex"), tex);
    await fs.writeFile(path.join(target, "manuscript.md"), MANUSCRIPT);
    await fs.writeFile(path.join(target, "compile.log"), result.log);
    await fs.writeFile(path.join(target, "pages.txt"), `${texts.length} pages; compiled in ${seconds} s\n${texts.map((text, index) => `===== page ${index + 1} of ${texts.length} =====\n${text}`).join("\n")}`);
    await promisify(execFile)("pdftoppm", ["-r", "80", "-png", path.join(target, "manuscript.pdf"), path.join(target, "page")]).catch(error => fs.writeFile(path.join(target, "pdftoppm-error.txt"), String(error)));
  }
});

test("real XeLaTeX: deferred figures stay ahead of a continued table (V2, constructed)", async t => {
  const scratchRoot = await tempDirectory(t);
  const fileName = `figure-${"a".repeat(64)}.png`;
  const figures = ["First placement probe", "Second placement probe"].map((caption, index) => ({
    referenceId: `figure-${index + 1}`, caption, status: "embedded", fileName,
  }));
  const tex = markdownManuscriptTex(MANUSCRIPT, [], figures);
  const result = await compileWithXelatex({ tex, main: "manuscript.tex", assets: [{ fileName, bytes: syntheticPng(40, 30) }],
    bibtex: "never", signal: new AbortController().signal, timeoutMs: MANUSCRIPT_COMPILE_TIMEOUT_MS, scratchRoot });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3000)}`);
  const texts = await pages(result.pdf);
  const caption = texts.findIndex(text => /Sixty constructed rows/.test(text));
  const last = texts.findIndex(text => /entry 60/.test(text));
  assert.ok(caption >= 0 && last > caption, "the table spans at least two pages");
  const all = texts.join("\n");
  for (const figure of figures) {
    const position = all.indexOf(figure.caption);
    assert.ok(position >= 0 && position < all.indexOf("Sixty constructed rows"), `${figure.caption} precedes the table caption`);
  }
  assert.ok(all.includes("After the long table the text goes on."));
});

test("real XeLaTeX: a seven-column numerical manuscript table fits as a typeset grid", async t => {
  const caption = "Table 2. Bounded numerical witnesses with complex coordinates and residual checks. "
    + "The coordinates are evaluated at two prescribed temperatures and reported without changing the stored precision. "
    + "The eliminated residual measures the reduced equation. The simultaneous residual measures the separate system. "
    + "A dash indicates that the independent check was not run.";
  const source = [
    "# A wide numerical fixture", "", "## Results", "",
    String.raw`The domain is \(0\le\operatorname{Re}z\le3\) and \(|\operatorname{Im}z|\le1\).`, "",
    caption, "",
    String.raw`| \(T\) (GeV) | \(\operatorname{Re}z\) | \(\operatorname{Im}z\) | \(\operatorname{Re}q\) (GeV) | \(\operatorname{Im}q\) (GeV) | Eliminated residual | Simultaneous max residual |`,
    "|---:|---:|---:|---:|---:|---:|---:|",
    String.raw`| 0.2000 | 1.234567 | 0.123456 | 0.234567 | \(-0.012345\) | \(1.2\times10^{-11}\) | — |`,
    String.raw`| 0.2500 | 1.234568 | 0.123457 | 0.234568 | \(-0.012346\) | \(1.3\times10^{-11}\) | \(2.4\times10^{-16}\) |`,
    "", "Following prose retains the ordinary size.", "",
  ].join("\n");
  const tex = markdownManuscriptTex(source);
  assert.match(tex, /\\small\n\\setlength\{\\tabcolsep\}\{3pt\}/, "compact spacing is local to the wide table");
  assert.match(tex, /\\operatorname\{Re\}/);
  assert.match(tex, /\\operatorname\{Im\}/);
  const result = await compileWithXelatex({ tex, main: "manuscript.tex", bibtex: "never", signal: new AbortController().signal,
    timeoutMs: MANUSCRIPT_COMPILE_TIMEOUT_MS, scratchRoot: await tempDirectory(t) });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3000)}`);
  assert.doesNotMatch(result.log, /Overfull \\hbox/, "the cells fit the text block");
  const rendered = await pages(result.pdf);
  const all = rendered.join(" ").replace(/\s+/g, " ");
  const tablePage = rendered.find(page => /TABLE 2[.:]/.test(page))?.replace(/\s+/g, " ") ?? "";
  assert.match(all, /TABLE 2[.:] Bounded numerical witnesses/);
  assert.match(tablePage, /0\.2000\s+1\.234567\s+0\.123456\s+0\.234567/);
  assert.match(tablePage, /0\.2500\s+1\.234568\s+0\.123457\s+0\.234568/);
  assert.match(all, /Following prose retains the ordinary size/);
  assert.doesNotMatch(all, /\\operatorname|\\times|\|---|\\\(/, "no table or math source leaks into the PDF");
});

test("real XeLaTeX: single-token vectors and signed scientific notation fit different manuscript cell widths", async t => {
  const decimal = String.raw`-3.746238190\times10^{-12}`;
  const source = [
    "# Numeric layout fixture", "", "## Results", "",
    String.raw`Compare \(\boldsymbol\eta\) with \(\boldsymbol v\).`, "",
    String.raw`\[\begin{aligned}\boldsymbol\eta&=\boldsymbol v\\\boldsymbol a&=\boldsymbol{b}\end{aligned}\tag{7}\]`, "",
    "Table 1. Wide cells.", "| Key | Value |", "|---|---:|", "| Control | \\(" + decimal + "\\) GeV |", "",
    "The measurements use six columns below.", "",
    "Table 2. Six-column measurements.", "| A | B | C | D | E | F |", "|---|---:|---:|---:|---:|---:|",
    "| MMMMMMWWW | \\(" + decimal + "\\) | 2 | 3 | 4 | 5 |",
    ...Array.from({ length: 13 }, (_, index) => "| " + index + " | 1 | 2 | 3 | 4 | 5 |"), "",
    "The next grid gives a separate example.", "",
    "Table 3. Eight-column measurements.", "| A | B | C | D | E | F | G | H |", "|---|---:|---:|---:|---:|---:|---:|---:|",
    String.raw`| Key | \(-6.543209876\times10^{-11}\) | \(+4.321098765\times10^{12}\) | 3 | 4 | 5 | 6 | 7 |`, "",
    "The final paragraph is visible.",
  ].join("\n");
  const result = await compileWithXelatex({ tex: markdownManuscriptTex(source), main: "manuscript.tex", bibtex: "never",
    signal: new AbortController().signal, timeoutMs: MANUSCRIPT_COMPILE_TIMEOUT_MS, scratchRoot: await tempDirectory(t) });
  assert.ok(result.pdf, result.failure + "\n" + result.log.slice(-3000));
  assert.deepEqual(missingCharactersOf(result.log), []);
  assert.doesNotMatch(result.log, /Overfull \\hbox|AP-MANUSCRIPT-MATH-FALLBACK-V1/);
  const content = (await pages(result.pdf)).join("\n");
  assert.doesNotMatch(content, /\\boldsymbol|\\times|\\begin/);
  const compact = content.replace(/\s+/g, "");
  for (const piece of ["η", "MMMMMMWWW", "−3.746238190×10−12GeV", "−6.543209876×10−11", "+4.321098765×1012", "(7)",
    "Thefinalparagraphisvisible."]) assert.ok(compact.includes(piece), "rendered text retains " + piece);
});

test("real XeLaTeX (M13a part B review fix): revtex4-2 sets a \\section title in capitals, and a lower-case Greek letter in a heading stays lower case in the PDF (σ is not set as Σ), as do a fallback Latin letter and a Unicode subscript; the heading's plain text is in capitals (V2, constructed)", async t => {
  const scratchRoot = await tempDirectory(t);
  const tex = markdownManuscriptTex("# A constructed heading fixture\n\n## Abstract\n\nA constructed engineering fixture (M13a part B review fix), not research.\n\n## Scaling of σ with μ, ɛ and Tₛ\n\nThe body has σ too.\n");
  const result = await compileWithXelatex({ tex, main: "manuscript.tex", bibtex: "never", signal: new AbortController().signal, timeoutMs: MANUSCRIPT_COMPILE_TIMEOUT_MS, scratchRoot });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3000)}`);
  assert.deepEqual(missingCharactersOf(result.log), [], "every character of the text has a glyph");
  const all = (await pages(result.pdf!)).join(" ").replace(/\s+/g, " ");
  assert.match(all, /I\. SCALING OF σ WITH μ, ɛ AND T ?s/, all);
  assert.doesNotMatch(all, /[ΣΜƐ]/u, "no capital Sigma, Mu or open E");
  assert.ok(all.includes("The body has σ too."));
});

// ---- M13a B5 (design V7, R10): the manuscript PDF job with the real XeLaTeX, both formats, and the source bundle compiled again ----

const execFileAsync = promisify(execFile);

/** Copies an attempt's files, the pages' text and (with pdftoppm) a PNG of each page to <LW_M13A_EVIDENCE>/<name>/. */
async function keepEvidence(name: string, root: string, attempt: PdfAttempt, texts: string[], seconds: number, extra: Record<string, Buffer> = {}): Promise<void> {
  const directory = process.env.LW_M13A_EVIDENCE;
  if (!directory) return;
  const target = path.join(directory, name);
  await fs.rm(target, { recursive: true, force: true });
  await fs.mkdir(target, { recursive: true });
  await fs.writeFile(path.join(target, "attempt.json"), `${JSON.stringify(attempt, null, 2)}\n`);
  if (attempt.sourceDirectory) await fs.cp(path.join(root, path.posix.dirname(attempt.sourceDirectory)), path.join(target, "attempt"), { recursive: true });
  await fs.writeFile(path.join(target, "pages.txt"), `${texts.length} pages; the job took ${seconds} s\n${texts.map((text, index) => `===== page ${index + 1} of ${texts.length} =====\n${text}`).join("\n")}`);
  for (const [file, bytes] of Object.entries(extra)) await fs.writeFile(path.join(target, file), bytes);
  // The copy in the evidence directory: pdftoppm cannot open a path as long as the task's.
  if (attempt.pdfPath) await execFileAsync("pdftoppm", ["-r", "80", "-png", path.join(target, "attempt", "manuscript.pdf"), path.join(target, "page")]).catch(error => fs.writeFile(path.join(target, "pdftoppm-error.txt"), String(error)));
}

/** Runs the manuscript job of a stage of a constructed task with the real XeLaTeX, to its end. */
async function realManuscriptJob(root: string, stageId: StageId): Promise<{ attempt: PdfAttempt; pdf: Buffer; seconds: number }> {
  const queue = new PdfQueue({});
  const started = Date.now();
  queue.enqueue(root, stageId, "delivery", "manuscript");
  await queue.idle();
  const seconds = (Date.now() - started) / 1000;
  const status = (await readManuscriptPdfStatus(new FileRunStore(root), stageId))!;
  const attempt = status.attempts.at(-1)!;
  assert.equal(attempt.status, "available", `${attempt.error}\n${attempt.logPath ? (await fs.readFile(path.join(root, attempt.logPath), "utf8")).slice(-3000) : ""}`);
  return { attempt, pdf: await fs.readFile(path.join(root, attempt.pdfPath!)), seconds };
}

/** The bundle of an attempt unpacked and compiled again by its README's commands; the PDF made. */
async function compileBundleAgain(t: test.TestContext, root: string, stageId: StageId, attempt: PdfAttempt, unpackDirectoryName = ""): Promise<{ zip: Buffer; pdf: Buffer; readme: string }> {
  const bundle = await manuscriptSourceBundle(new FileRunStore(root), { taskId: path.basename(root), stageId, attempt, directory: path.posix.dirname(path.posix.dirname(attempt.sourceDirectory!)) });
  assert.ok(!("problem" in bundle));
  if ("problem" in bundle) throw new Error(String(bundle.problem));
  const temporary = await tempDirectory(t), directory = unpackDirectoryName ? path.join(temporary, unpackDirectoryName) : temporary;
  await fs.mkdir(directory, { recursive: true });
  await unpack(readStoreZip(bundle.bytes), directory);
  const prefix = bundle.name.replace(/\.zip$/, "");
  const readme = await fs.readFile(path.join(directory, prefix, "README.txt"), "utf8");
  const main = attempt.texPath!.slice(attempt.sourceDirectory!.length + 1), mainDirectory = path.posix.dirname(main), mainName = path.posix.basename(main), job = path.posix.parse(main).name;
  const where = /in the directory (source\/[^:]*):/.exec(readme)?.[1];
  assert.equal(where, `source/${mainDirectory === "." ? "" : mainDirectory}`, "the README names the actual main file's directory");
  const xelatex = { command: "xelatex", args: ["-no-shell-escape", "-interaction=nonstopmode", "-halt-on-error", "-file-line-error", mainName] };
  const commands = [xelatex, ...(attempt.bibtex === "auto" ? [{ command: "bibtex", args: [job] }] : []), xelatex,
    ...(attempt.bibtex === "auto" ? [xelatex] : [])];
  const argument = (value: string) => /^[A-Za-z0-9_.-]+$/.test(value) ? value : `'${value.replaceAll("'", "''")}'`;
  const readmeCommands = readme.slice(readme.indexOf(":\n", readme.indexOf("To compile it again")) + 2).split("\n").filter(line => /^ {2}(?:xelatex|bibtex) /.test(line));
  assert.deepEqual(readmeCommands, commands.map(({ command, args }) => command === "xelatex"
    ? `  xelatex ${args.slice(0, -1).join(" ")} ${argument(mainName)}` : `  bibtex ${argument(job)}`),
    "the README preserves every literal argument, including spaces and the main filename's extension case");
  // Only these constructed fixtures' exact commands are accepted; no PowerShell parser, shell or evaluation is used.
  for (const { command, args } of commands)
    await execFileAsync(command, args, { cwd: path.join(directory, prefix, "source", mainDirectory), windowsHide: true, maxBuffer: 16 * 1024 * 1024 }).catch(error => {
      if (command === "bibtex" && (error as { code?: number }).code !== undefined && [1, 2].includes((error as { code: number }).code)) return; // warnings, as the application reads them
      throw new Error(`${command} ${args.join(" ")}: ${(error as { stdout?: string }).stdout?.slice(-2000)}`);
    });
  return { zip: bundle.bytes, pdf: await fs.readFile(path.join(directory, prefix, "source", mainDirectory, `${job}.pdf`)), readme };
}

const LONG_ROWS = Array.from({ length: 64 }, (_, index) => `| ${index + 1} | ${(0.25 * index).toFixed(2)} | constructed entry ${index + 1} |`).join("\n");
const MARKDOWN_JOB = `# A constructed Markdown manuscript through the PDF job

## Abstract

A constructed engineering fixture (M13a B5), not research: a Markdown manuscript registered as a stage's manuscript and compiled by the manuscript PDF job.

## Introduction

${"The constructed introduction repeats a sentence so that the text fills its columns. ".repeat(40)}

## Results

![A constructed plot written by a program](working/plot.png)

Table: Sixty-four constructed rows
| # | x | note |
| --- | ---: | --- |
${LONG_ROWS}

AFTER-THE-LONG-TABLE: the text goes on after the table.

## References

[1] A. Author, A synthetic reference (2020).
`;

test("real XeLaTeX (M13a B5, design V7): the manuscript PDF job of a Markdown manuscript (Manuscript Draft's body) with the task's authors, a program's figure and a 64-row table across pages compiles to a single-column revtex4-2 PDF; every page's text is read; its source bundle compiled again by its README gives the same number of pages (V2, constructed)", async t => {
  const note = "This task used inherited/working/replay-only-29ec.py.\n";
  const orcidUrls = ["https://orcid.org/0000-0002-1694-233X", "https://orcid.org/0000-0002-1825-0097"];
  const authors = [{ ...AUTHORS[0], orcid: "0000-0002-1694-233x" }, { ...AUTHORS[1], orcid: orcidUrls[1] }];
  const { root, delivery } = await constructedManuscriptTask(t, { stageId: "manuscript_draft", body: MARKDOWN_JOB, authors,
    files: [{ givenName: "reproducibility.md", manuscript: false, content: note }], taskFiles: [{ path: "working/plot.png", content: syntheticPng(40, 30) }] });
  const { attempt, pdf, seconds } = await realManuscriptJob(root, "manuscript_draft");
  assert.deepEqual([attempt.format, attempt.authorSnapshot?.version, attempt.figures?.map(figure => figure.status)], ["markdown", 1, ["embedded"]]);
  assert.equal(attempt.missingCharacters, undefined);
  assert.equal(attempt.warnings, undefined);
  const texts = await pages(pdf);
  const flat = texts.map(text => text.replace(/\s+/g, " "));
  assert.ok(texts.length >= 3, `${texts.length} pages`);
  for (const piece of ["A constructed Markdown manuscript through the PDF job", "Saved Author", "Zoë Writer", "INTRODUCTION"]) assert.ok(flat[0].includes(piece), `page 1 has ${piece}`);
  assert.doesNotMatch(flat[0], /\(unauthenticated\)/, "the byline displays the ORCID icons without a text suffix");
  assert.deepEqual(await bylineLinks(pdf), orcidUrls, "the first-page PDF annotations point to both canonical records");
  const all = flat.join(" ");
  assert.match(all, /FIG\. 1\. A constructed plot written by a program|FIG\. 1: A constructed plot written by a program/);
  assert.ok(!all.includes("![") && !all.includes("working/plot.png"), "the figure's reference is not printed");
  assert.equal(await fs.readFile(path.join(root, delivery.files[0]), "utf8"), note, "the ordinary reproducibility file remains available");
  assert.doesNotMatch(await fs.readFile(path.join(root, attempt.texPath!), "utf8"), /29ec/, "ordinary notes are not manuscript source");
  assert.doesNotMatch(all, /29ec/, "ordinary notes are not manuscript prose");
  for (let row = 1; row <= 64; row++) assert.match(all, new RegExp(`(?:^| )${row} ${(0.25 * (row - 1)).toFixed(2)} constructed entry ${row}(?: |$)`), `row ${row}`);
  const tablePages = texts.flatMap((text, index) => (/#\s+x\s+note/.test(text) ? [index] : []));
  assert.ok(tablePages.length >= 2, `the table's header is repeated on ${tablePages.length} pages`);
  const after = flat.findIndex(text => text.includes("AFTER-THE-LONG-TABLE"));
  assert.ok(after > tablePages[0], "the text after the table is on a later page than the table starts");
  const again = await compileBundleAgain(t, root, "manuscript_draft", attempt);
  assert.deepEqual(await bylineLinks(again.pdf), orcidUrls, "both first-page hyperlinks survive the exported source recompile");
  const icon = [...readStoreZip(again.zip)].find(([file]) => file.endsWith(`/source/${ORCID_ICON_FILE}`))?.[1];
  assert.ok(icon, "the source export contains the icon that was compiled");
  assert.deepEqual(icon, await fs.readFile(path.join(root, attempt.sourceDirectory!, ORCID_ICON_FILE)));
  assert.ok(!again.readme.includes("bibtex manuscript"), "a Markdown manuscript is compiled without BibTeX");
  const againTexts = await pages(again.pdf), againAll = againTexts.join(" ").replace(/\s+/g, " ");
  assert.equal(againTexts.length, texts.length, "the bundle compiled again has as many pages");
  assert.doesNotMatch(againTexts[0], /\(unauthenticated\)/, "the exported source recompiles without an ORCID text suffix");
  for (const [label, content] of [["original", all], ["recompiled", againAll]]) {
    for (const piece of ["A constructed Markdown manuscript through the PDF job", "A constructed engineering fixture", "AFTER-THE-LONG-TABLE", "A. Author, A synthetic reference (2020)."])
      assert.ok(content.includes(piece), `${label} PDF has ${piece}`);
    assert.match(content, /FIG\. 1[.:] A constructed plot written by a program/, `${label}: the figure caption remains`);
    assert.match(content, /(?:^| )64 15\.75 constructed entry 64(?: |$)/, `${label}: the final table row remains`);
  }
  await keepEvidence("manuscript-markdown-job", root, attempt, texts, seconds, { "source-bundle.zip": again.zip, "recompiled-from-bundle.pdf": again.pdf,
    "recompiled-pages.txt": Buffer.from(againTexts.map((text, index) => `===== page ${index + 1} of ${againTexts.length} =====\n${text}`).join("\n")) });
});

test("real XeLaTeX embeds the pinned inherited program figure named by a Journal-Fit Review manuscript (V2, constructed)", async t => {
  const originPath = "working/response.png";
  const inheritedPath = "inherited/" + originPath;
  const png = syntheticPng(61, 43);
  const figureSha256 = sha256(png);
  const { root } = await constructedManuscriptTask(t, { stageId: "journal_fit_review", files: [{ givenName: "paper.md",
    content: "# Linked figure fixture\n\n## Results\n\n![A recorded response plot](" + inheritedPath + ")\n" }] });
  const plot = path.join(root, inheritedPath);
  await fs.mkdir(path.dirname(plot), { recursive: true });
  await fs.writeFile(plot, png);
  const manifestPath = path.join(root, "inherited/manifest.json");
  const manifest = JSON.stringify({ schemaVersion: 1, taskId: path.basename(root), originTaskId: "lw-00000000-0000-4000-8000-000000000001",
    files: [{ path: inheritedPath, originPath, bytes: png.length, sha256: figureSha256, kind: "registered", verification: "ok" }] });
  await fs.writeFile(manifestPath, manifest);

  const { attempt, pdf } = await realManuscriptJob(root, "journal_fit_review");
  const placedAs = "figure-" + figureSha256 + ".png";
  assert.deepEqual(attempt.inputs.find(input => input.role === "task_file"),
    { path: inheritedPath, bytes: png.length, sha256: figureSha256, role: "task_file", placedAs });
  assert.deepEqual(attempt.figures?.map(figure => [figure.path, figure.status, figure.sha256]), [[inheritedPath, "embedded", figureSha256]]);
  assert.deepEqual(await fs.readFile(path.join(root, attempt.sourceDirectory!, placedAs)), png);
  assert.match((await pages(pdf)).join(" ").replace(/\s+/g, " "), /FIG\. 1[.:] A recorded response plot/);
  const parser = new PDFParse({ data: pdf });
  try {
    const images = (await parser.getImage({ imageThreshold: 0 })).pages.flatMap(page => page.images);
    assert.deepEqual(images.map(image => [image.width, image.height]), [[61, 43]], "the actual PDF contains the raster figure");
  } finally { await parser.destroy(); }
  assert.deepEqual(await fs.readFile(plot), png);
  assert.equal(await fs.readFile(manifestPath, "utf8"), manifest);
});

const REVTEX_PAPER = String.raw`% A constructed engineering fixture (M13a B5), not research.
\documentclass[aps,prd,reprint,superscriptaddress]{revtex4-2}
\usepackage{graphicx}
\usepackage{longtable}
\begin{document}
\title{A constructed REVTeX manuscript with BibTeX}
\author{Fixture Author}
\affiliation{Fixture Institute}
\begin{abstract}
A constructed engineering fixture, compiled as written with XeLaTeX and BibTeX.
\end{abstract}
\maketitle
\input{sections/intro}
\section{Results}
The relation follows the earlier work \cite{alpha,beta}.
\begin{figure}[h]
\includegraphics[width=\columnwidth]{working/plot}
\caption{A constructed plot written by a program.}
\end{figure}
\clearpage
EXPLICIT-PAGE-BREAK: this paragraph follows a clearpage written by the author.
\begin{longtable*}{lll}
\caption{Seventy constructed rows.}\\
\hline
Row & Value & Note \\
\hline
\endfirsthead
\hline
Row & Value & Note \\
\hline
\endhead
\hline
\endlastfoot
ROWS
\end{longtable*}
AFTER-THE-LONG-TABLE: the text goes on.
\bibliographystyle{apsrev4-2}
\bibliography{refs}
\end{document}
`.replace("ROWS", Array.from({ length: 70 }, (_, index) => String.raw`r${index + 1} & ${(index * 0.5).toFixed(1)} & constructed row ${index + 1} \\`).join("\n"));
const REFS_BIB = `@article{alpha, author = {A. Author}, title = {A synthetic article}, journal = {Synthetic Journal}, volume = {1}, pages = {1}, year = {2020}}
@article{beta, author = {B. Writer}, title = {Another synthetic article}, journal = {Synthetic Letters}, volume = {2}, pages = {3}, year = {2021}}
@misc{gamma, author = {C. Person}, title = {A synthetic note}, year = {2022}}
`;

test("real XeLaTeX (M13a B5, design V7; FP-MS05): the manuscript PDF job of REVTeX source (apsrev4-2 with its .bib saved under another name, a section it inputs, a task figure, an author's \\clearpage and a 70-row longtable* across pages) compiles with XeLaTeX, BibTeX and XeLaTeX twice; every citation resolves; every page's text is read; its source bundle compiled again by its README gives the same number of pages (V2, constructed)", async t => {
  const { root } = await constructedManuscriptTask(t, { stageId: "manuscript_review",
    files: [{ givenName: "paper.tex", content: REVTEX_PAPER }, { givenName: "refs.bib", saved: "refs-2.bib", content: REFS_BIB }, { givenName: "sections/intro.tex", content: "\\section{Introduction}\nThe earlier note \\cite{gamma} is extended here.\n" }],
    taskFiles: [{ path: "working/plot.png", content: syntheticPng(40, 30, [40, 80, 200]) }] });
  const { attempt, pdf, seconds } = await realManuscriptJob(root, "manuscript_review");
  assert.deepEqual([attempt.format, attempt.bibtex, attempt.authorSnapshot], ["revtex", "auto", null]);
  assert.ok(!(attempt.warnings ?? []).some(item => /undefined/.test(item)), `no undefined citation: ${JSON.stringify(attempt.warnings)}`);
  const log = await fs.readFile(path.join(root, attempt.logPath!), "utf8");
  assert.match(log, /--- BibTeX \(bibtex\) exit [01] ---/, "BibTeX ran");
  const texts = await pages(pdf);
  const flat = texts.map(text => text.replace(/\s+/g, " "));
  assert.ok(texts.length >= 3, `${texts.length} pages`);
  assert.ok(flat[0].includes("A constructed REVTeX manuscript with BibTeX") && flat[0].includes("INTRODUCTION"));
  const all = flat.join(" ");
  assert.match(all, /\[1\] C\. Person, A synthetic note \(2022\)\. \[2\] A\. Author, Synthetic Journal 1, 1 \(2020\)\. \[3\] B\. Writer, Synthetic Letters 2, 3 \(2021\)\./,
    "the references are typeset by apsrev4-2 in the order first cited");
  assert.ok(!all.includes("[?]") && !/\?\?/.test(all), "no unresolved citation mark");
  const broken = flat.findIndex(text => text.includes("EXPLICIT-PAGE-BREAK"));
  assert.ok(broken > 0, "the text after the clearpage is on a later page");
  assert.ok(!flat[broken].includes("The relation follows the earlier work") && flat.slice(0, broken).join(" ").includes("The relation follows the earlier work"),
    "the clearpage starts a new page: the text before it is on earlier pages");
  for (let row = 1; row <= 70; row++) assert.match(all, new RegExp(`r${row} ${(0.5 * (row - 1)).toFixed(1)} constructed row ${row}(?: |$)`), `row ${row}`);
  assert.ok(texts.filter(text => /Row\s+Value\s+Note/.test(text)).length >= 2, "the table's header is repeated");
  const again = await compileBundleAgain(t, root, "manuscript_review", attempt);
  assert.ok(again.readme.split("\n").includes("  bibtex paper"), "the README gives an executable BibTeX command without inline prose");
  const againTexts = await pages(again.pdf), againAll = againTexts.join(" ").replace(/\s+/g, " ");
  assert.equal(againTexts.length, texts.length, "the bundle compiled again has as many pages");
  for (const [label, content] of [["original", all], ["recompiled", againAll]]) {
    for (const piece of ["A constructed REVTeX manuscript with BibTeX", "compiled as written with XeLaTeX and BibTeX.", "EXPLICIT-PAGE-BREAK", "AFTER-THE-LONG-TABLE"])
      assert.ok(content.includes(piece), `${label} PDF has ${piece}`);
    assert.match(content, /FIG\. 1[.:] A constructed plot written by a program/, `${label}: the figure caption remains`);
    assert.match(content, /r70 34\.5 constructed row 70(?: |$)/, `${label}: the final table row remains`);
    assert.match(content, /\[1\] C\. Person, A synthetic note \(2022\)\. \[2\] A\. Author, Synthetic Journal 1, 1 \(2020\)\. \[3\] B\. Writer, Synthetic Letters 2, 3 \(2021\)\./,
      `${label}: all three bibliography entries remain`);
    assert.ok(!content.includes("[?]") && !/\?\?/.test(content), `${label}: no unresolved citation or reference mark`);
  }
  await keepEvidence("manuscript-revtex-bibtex", root, attempt, texts, seconds, { "source-bundle.zip": again.zip, "recompiled-from-bundle.pdf": again.pdf,
    "recompiled-pages.txt": Buffer.from(againTexts.map((text, index) => `===== page ${index + 1} of ${againTexts.length} =====\n${text}`).join("\n")) });
});

// The positive path tests literal filenames, not whether every TeX class supports a spaced \jobname.
// A basic article has no REVTeX/APS-generated <jobname>Notes database; the latter is covered separately below.
const SPACED_ARTICLE = String.raw`% A constructed engineering fixture, not research.
\documentclass{article}
\usepackage{graphicx}
\begin{document}
\title{A constructed article source bundle with BibTeX}
\author{Fixture Author}
\date{}
\maketitle
\begin{abstract}
ABSTRACT ARTICLE MARKER. This is a constructed engineering fixture, not research.
\end{abstract}
\section{Introduction}
GAMMA CITE MARKER \cite{gamma}.
\begin{figure}[h]
\includegraphics[width=0.4\columnwidth]{working/plot}
\caption{A constructed plot written by a program.}
\end{figure}
\clearpage
\section{Results}
RESULT ARTICLE MARKER. ALPHA CITE MARKER \cite{alpha}. BETA CITE MARKER \cite{beta}.
\clearpage
\section{Conclusion}
FINAL ARTICLE MARKER. This constructed article ends here.
\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;

test("real XeLaTeX source-bundle round trip of a basic article with BibTeX preserves a spaced paper title.TeX filename and a spaced unpack directory, with exact README commands executed as literal argv (V2, constructed)", async t => {
  const { root } = await constructedManuscriptTask(t, { stageId: "manuscript_review",
    files: [{ givenName: "paper title.TeX", content: SPACED_ARTICLE }, { givenName: "refs.bib", saved: "refs-2.bib", content: REFS_BIB }],
    taskFiles: [{ path: "working/plot.png", content: syntheticPng(40, 30, [40, 80, 200]) }] });
  const { attempt, seconds } = await manuscriptJob(root, "manuscript_review");
  let texts: string[] = [];
  try {
    assert.equal(attempt.status, "available", `${attempt.error}\n${attempt.logPath ? (await fs.readFile(path.join(root, attempt.logPath), "utf8")).slice(-3000) : ""}`);
    assert.equal(attempt.format, "revtex");
    assert.equal(attempt.bibtex, "auto");
    assert.ok(attempt.texPath!.endsWith("/paper title.TeX"), "the real job preserves the main filename, including extension case");
    texts = await pages(await fs.readFile(path.join(root, attempt.pdfPath!)));
    assert.equal(attempt.missingCharacters, undefined);
    assert.ok(!(attempt.warnings ?? []).some(item => /undefined/.test(item)), `the real job has no unresolved reference warning: ${JSON.stringify(attempt.warnings ?? [])}`);
    assert.match(await fs.readFile(path.join(root, attempt.logPath!), "utf8"), /--- BibTeX \(bibtex\) exit 0 ---/, "BibTeX actually ran without an error");
    assert.ok(texts.length >= 3, `${texts.length} pages`);
    const again = await compileBundleAgain(t, root, "manuscript_review", attempt, "unpacked source with spaces");
    assert.ok(again.readme.split("\n").includes("  xelatex -no-shell-escape -interaction=nonstopmode -halt-on-error -file-line-error 'paper title.TeX'"));
    assert.ok(again.readme.split("\n").includes("  bibtex 'paper title'"));
    const againTexts = await pages(again.pdf);
    assert.equal(againTexts.length, texts.length, "the source ZIP recompiled from a spaced directory has as many pages");
    for (const [label, pageTexts] of [["original", texts], ["recompiled", againTexts]] as const) {
      const content = pageTexts.join(" ").replace(/\s+/g, " ");
      for (const piece of ["A constructed article source bundle with BibTeX", "ABSTRACT ARTICLE MARKER", "RESULT ARTICLE MARKER", "FINAL ARTICLE MARKER"])
        assert.ok(content.includes(piece), `${label} PDF has ${piece}`);
      assert.match(content, /Figure 1[.:] A constructed plot written by a program/, `${label}: the figure caption remains`);
      for (const [marker, number] of [["ALPHA", 1], ["BETA", 3], ["GAMMA", 2]] as const)
        assert.ok(content.includes(`${marker} CITE MARKER [${number}]`), `${label}: ${marker}'s citation resolves to its actual bibliography entry`);
      for (const entry of [/\[1\] A\. Author\./, /A synthetic article\./, /\[3\] B\. Writer\./, /Another synthetic article\./, /\[2\] C\. Person\./, /A synthetic note, 2022\./])
        assert.match(content, entry, `${label}: all three toy bibliography entries remain`);
      assert.ok(!content.includes("[?]") && !/\?\?/.test(content), `${label}: no unresolved citation or reference mark`);
    }
    await keepEvidence("manuscript-spaced-main-and-unpack", root, attempt, texts, seconds, { "source-bundle.zip": again.zip, "recompiled-from-bundle.pdf": again.pdf,
      "recompiled-pages.txt": Buffer.from(againTexts.map((text, index) => `===== page ${index + 1} of ${againTexts.length} =====\n${text}`).join("\n")) });
  } catch (error) {
    await keepEvidence("manuscript-spaced-main-and-unpack-failed", root, attempt, texts, seconds).catch(evidenceError => {
      console.error(`The spaced-main fixture's failure evidence could not be saved: ${String(evidenceError)}`);
    });
    throw error;
  }
});

test("real XeLaTeX records the current APS REVTeX spaced-jobname Notes/BibTeX incompatibility: a PDF is available with explicit BibTeX exit-2 and unresolved-reference warnings, not format acceptance (V2, constructed)", async t => {
  const { root } = await constructedManuscriptTask(t, { stageId: "manuscript_review",
    files: [{ givenName: "paper title.TeX", content: REVTEX_PAPER }, { givenName: "refs.bib", saved: "refs-2.bib", content: REFS_BIB },
      { givenName: "sections/intro.tex", content: "\\section{Introduction}\nThe earlier note \\cite{gamma} is extended here.\n" }],
    taskFiles: [{ path: "working/plot.png", content: syntheticPng(40, 30, [40, 80, 200]) }] });
  const { attempt, seconds } = await manuscriptJob(root, "manuscript_review");
  let texts: string[] = [];
  try {
    assert.equal(attempt.status, "available", attempt.error ?? "");
    assert.equal(attempt.format, "revtex");
    assert.equal(attempt.bibtex, "auto");
    assert.ok(attempt.texPath!.endsWith("/paper title.TeX"));
    texts = await pages(await fs.readFile(path.join(root, attempt.pdfPath!)));
    const log = await fs.readFile(path.join(root, attempt.logPath!), "utf8"), warnings = attempt.warnings ?? [];
    assert.match(log, /--- BibTeX \(bibtex\) exit 2 ---/);
    assert.match(log, /White space in argument/);
    assert.match(log, /Notes,refs/, "the class-generated Notes database is the incompatible argument");
    assert.ok(warnings.some(item => /BibTeX ended with exit code 2/.test(item)), JSON.stringify(warnings));
    assert.ok(warnings.some(item => /undefined citations/.test(item) && ["gamma", "alpha", "beta"].every(key => item.includes(key))), JSON.stringify(warnings));
    assert.ok(warnings.some(item => /undefined reference/.test(item) && item.includes("LastBibItem")), JSON.stringify(warnings));
    await keepEvidence("manuscript-revtex-spaced-jobname-compatibility", root, attempt, texts, seconds, {
      "compatibility-boundary.json": Buffer.from(`${JSON.stringify({ constructed: true, formatAccepted: false,
        expectedWarningBehaviourOnly: true, arbitraryTexFilenameCompatibilityEstablished: false, warnings }, null, 2)}\n`) });
  } catch (error) {
    await keepEvidence("manuscript-revtex-spaced-jobname-compatibility-failed", root, attempt, texts, seconds).catch(evidenceError => {
      console.error(`The REVTeX spaced-jobname boundary evidence could not be saved: ${String(evidenceError)}`);
    });
    throw error;
  }
});

// ---- M13a part F (decision D27; design Part F: the typesetting sentence of stage 22 pinned by manuscripts built clause by clause) ----

/** Runs the manuscript job of a stage with the real XeLaTeX and returns its last attempt, whatever its status. */
async function manuscriptJob(root: string, stageId: StageId): Promise<{ attempt: PdfAttempt; seconds: number }> {
  const queue = new PdfQueue({});
  const started = Date.now();
  queue.enqueue(root, stageId, "delivery", "manuscript");
  await queue.idle();
  queue.dispose();
  return { attempt: (await readManuscriptPdfStatus(new FileRunStore(root), stageId))!.attempts.at(-1)!, seconds: (Date.now() - started) / 1000 };
}

const SENTENCE_MARKDOWN = String.raw`# Constructed title from the top-level heading

## Abstract

ABSTRACT-OF-THE-SENTENCE-FIXTURE: a constructed engineering fixture (M13a part F), not research.

## Results

| Quantity | Note |
| --- | --- |
| [lo, hi] | first line<br>second line |

![A constructed plot a program wrote](working/plot.png)

BEFORE-THE-ASKED-BREAK: the line below asks for a page break in TeX words.

\newpage

AFTER-THE-ASKED-BREAK: the text goes on.

## References

[alpha] A. Author, A constructed reference (2020).

[beta] B. Writer, Another constructed reference (2021).
`;
const SENTENCE_PAPER = String.raw`% A constructed engineering fixture (M13a part F), not research.
\documentclass[aps,prd,reprint]{revtex4-2}
\usepackage{graphicx}
\begin{document}
\title{REVTEX-AS-WRITTEN title}
\author{As Written Author}
\affiliation{As Written Institute}
\maketitle
\input{part}
\begin{figure}[h]
\includegraphics[width=\columnwidth]{working/figure.pdf}
\caption{A constructed PDF figure of this task.}
\end{figure}
\bibliographystyle{apsrev4-2}
\bibliography{refs}
\end{document}
`;

test("real XeLaTeX (M13a part F, decision D27): the stage-22 typesetting sentence holds clause by clause: a Markdown body is typeset in one column with its top-level heading as the title, its Abstract and References sections (entries apart at blank lines), the task's authors, a <br> starting a new line in a table cell, no page break asked for in its text and a program's PNG named by its task path; REVTeX source with exactly one .tex that declares \\documentclass is compiled as written with XeLaTeX and BibTeX, without the task's authors, with a PDF figure named by its task path; two such .tex files, or a compile that fails, leave the delivery as it was and are reported (V2, constructed)", async t => {
  assert.ok((LIGHTWEIGHT_FLOW.stageTexts as Record<string, string>).manuscript_draft.includes(STAGE_22_TYPESETTING), "the sentence is the definition's, word for word");
  // "(separate the reference entries with blank lines)": entries with bracketed keys on adjacent lines are one entry, apart at a blank line two.
  assert.equal(manuscriptFromMarkdown("## References\n\n[alpha] One.\n[beta] Two.\n").bibliography.length, 1);
  assert.equal(manuscriptFromMarkdown("## References\n\n[alpha] One.\n\n[beta] Two.\n").bibliography.length, 2);

  // A Markdown manuscript (the stage body): "typeset in a single-column REVTeX layout: its title ..., its abstract and references ..., its authors ...;
  // a <br> in a table cell starts a new line in that cell, and there is no way to ask for a page break. An image of this task that the manuscript
  // names by its path in the task (in Markdown as ![caption](path)), such as a figure a program wrote under working/, is included: PNG or JPEG".
  const markdown = await constructedManuscriptTask(t, { stageId: "manuscript_draft", body: SENTENCE_MARKDOWN, authors: AUTHORS, taskFiles: [{ path: "working/plot.png", content: syntheticPng(40, 30) }] });
  const md = await manuscriptJob(markdown.root, "manuscript_draft");
  assert.equal(md.attempt.status, "available", md.attempt.error ?? "");
  assert.deepEqual([md.attempt.format, md.attempt.authorSnapshot?.version, md.attempt.figures?.map(figure => [figure.locator, figure.status, figure.mediaType])],
    ["markdown", 1, [["working/plot.png", "embedded", "image/png"]]]);
  assert.match(await fs.readFile(path.join(markdown.root, md.attempt.texPath!), "utf8"), /\\documentclass\[[^\]]*onecolumn[^\]]*\]\{revtex4-2\}/, "the single-column revtex4-2 layout");
  const mdTexts = await pages(await fs.readFile(path.join(markdown.root, md.attempt.pdfPath!)));
  const mdFlat = mdTexts.map(text => text.replace(/\s+/g, " "));
  for (const piece of ["Constructed title from the top-level heading", "Saved Author", "Zoë Writer", "ABSTRACT-OF-THE-SENTENCE-FIXTURE"]) assert.ok(mdFlat[0].includes(piece), `page 1 has ${piece}`);
  const mdAll = mdFlat.join(" ");
  assert.ok(!mdAll.includes("# Constructed title") && !mdAll.includes("## Abstract"), "the heading marks are not printed");
  assert.match(mdAll, /\[1\] A\. Author, A constructed reference \(2020\)\. \[2\] B\. Writer, Another constructed reference \(2021\)\./, "two references, apart at the blank line");
  assert.ok(mdAll.includes("[lo, hi] first line second line") && !/<br/i.test(mdAll), "the <br> starts a new line in its cell and is not printed");
  assert.match(mdAll, /FIG\. 1[.:] A constructed plot a program wrote/, "the program's PNG is included as a figure with its caption");
  assert.ok(!mdAll.includes("working/plot.png"), "the image reference is not printed");
  const before = mdFlat.findIndex(text => text.includes("BEFORE-THE-ASKED-BREAK")), after = mdFlat.findIndex(text => text.includes("AFTER-THE-ASKED-BREAK"));
  assert.ok(before >= 0 && before === after && mdAll.includes("\\newpage"), "a page break asked for in TeX words is printed as text and breaks no page");
  await keepEvidence("stage22-sentence-markdown", markdown.root, md.attempt, mdTexts, md.seconds);

  // REVTeX source: "when exactly one of its .tex files declares \documentclass, is compiled as written with XeLaTeX and BibTeX"; "in REVTeX source also PDF".
  const figure = await compileWithXelatex({ tex: "\\documentclass{article}\\pagestyle{empty}\\begin{document}A constructed PDF figure.\\end{document}\n", signal: new AbortController().signal, scratchRoot: await tempDirectory(t) });
  assert.ok(figure.pdf, figure.failure ?? "");
  const files = [{ givenName: "paper.tex", content: SENTENCE_PAPER }, { givenName: "part.tex", content: "\\section{Part}\nThe part cites \\cite{gamma}.\n" },
    { givenName: "refs.bib", content: "@article{gamma, author = {C. Person}, title = {A constructed article}, journal = {Constructed Journal}, volume = {3}, pages = {4}, year = {2022}}\n" }];
  const revtex = await constructedManuscriptTask(t, { stageId: "manuscript_review", files, authors: AUTHORS, taskFiles: [{ path: "working/figure.pdf", content: figure.pdf! }] });
  const rx = await manuscriptJob(revtex.root, "manuscript_review");
  assert.equal(rx.attempt.status, "available", rx.attempt.error ?? "");
  assert.deepEqual([rx.attempt.format, rx.attempt.bibtex, rx.attempt.authorSnapshot, rx.attempt.figures?.map(entry => [entry.status, entry.mediaType])],
    ["revtex", "auto", null, [["embedded", "application/pdf"]]], "REVTeX as written: BibTeX, no author snapshot, the PDF figure");
  assert.match(await fs.readFile(path.join(revtex.root, rx.attempt.logPath!), "utf8"), /--- BibTeX \(bibtex\) exit [01] ---/, "BibTeX ran");
  const rxTexts = await pages(await fs.readFile(path.join(revtex.root, rx.attempt.pdfPath!)));
  const rxAll = rxTexts.join(" ").replace(/\s+/g, " ");
  assert.ok(rxAll.includes("REVTEX-AS-WRITTEN title") && rxAll.includes("As Written Author") && !rxAll.includes("Saved Author"), "the authors as written, not the task's");
  assert.match(rxAll, /\[1\] C\. Person, Constructed Journal 3, 4 \(2022\)\./, "the citation resolved by BibTeX");
  assert.ok(rxAll.includes("A constructed PDF figure."), "the task's PDF figure is in the PDF");
  await keepEvidence("stage22-sentence-revtex", revtex.root, rx.attempt, rxTexts, rx.seconds);

  // "a compilation that fails does not hold up the delivery and is reported": two .tex files that declare \documentclass (the main file is not
  // known, nothing is compiled) and REVTeX that XeLaTeX stops on. The delivery record and the stage's files are as they were.
  const failing: [string, { givenName: string; content: string }[]][] = [
    ["two classes", [...files, { givenName: "other.tex", content: "\\documentclass{article}\n\\begin{document}Other.\\end{document}\n" }]],
    ["a failing compile", [{ givenName: "paper.tex", content: "\\documentclass[aps,prd,reprint]{revtex4-2}\n\\begin{document}\n\\undefinedcontrolsequencehere\n\\end{document}\n" }]]];
  for (const [name, broken] of failing) {
    const task = await constructedManuscriptTask(t, { stageId: "manuscript_review", files: broken });
    const stagesBefore = await snapshotTree(path.join(task.root, "stages"));
    const job = await manuscriptJob(task.root, "manuscript_review");
    assert.equal(job.attempt.status, "failed", name);
    assert.ok(job.attempt.error && job.attempt.error.length > 0, `${name}: reported (${job.attempt.error})`);
    if (name === "two classes") assert.match(job.attempt.error!, /declare \\documentclass/, name);
    else assert.ok(job.attempt.logPath, `${name}: the compile log is kept`);
    assert.deepEqual(await snapshotTree(path.join(task.root, "stages")), stagesBefore, `${name}: the delivery and its files are as they were`);
  }
});
