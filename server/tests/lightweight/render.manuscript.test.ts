// The single-column article of a Markdown manuscript (implementation plan M13a item 2; feature preservation FP-MS01, FP-MS03;
// decisions D9, D14; M13a B2): render/manuscript/fromMarkdown.ts (the v5 rule for title, abstract, sections and references)
// and render/manuscript/article.ts (the v4 article, ported; its parity with the frozen original is
// render.manuscript.parity.test.ts). Each lightweight difference has its own test here, against the same input with that
// difference off: (a) text by the reading renderer's literal, with its fallback fonts; (b) heading levels; (c) long tables as a
// longtable* (too wide ones stay literal); (d) <br> in table cells; (e) the stage's issues are never merged in. TeX level; the
// real XeLaTeX pages are in v2/render.manuscript.v2.ts. M13a B3: the manuscript PDF job with the author snapshot of a task (FP-MS02),
// figures (FP-MS04) and BibTeX (FP-MS05; the access levels of the references are part C's), on constructed deliveries
// (helpers/manuscriptPdf.ts) and a recording compiler.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { TEXT_FALLBACK_FONTS } from "../../src/lightweight/render/markdown.js";
import { LIGHTWEIGHT_DIFFERENCES, MANUSCRIPT_RENDERER, manuscriptArticleTex, markdownManuscriptTex, NO_DIFFERENCES, parseManuscriptBlocks,
  type ManuscriptDifferences } from "../../src/lightweight/render/manuscript/article.js";
import { manuscriptImageInfo } from "../../src/lightweight/render/manuscript/figures.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { AUTHOR_SNAPSHOT_DIRECTORY } from "../../src/lightweight/render/manuscript/prepare.js";
import { PdfQueue, readManuscriptPdfStatus } from "../../src/lightweight/render/queue.js";
import { matchManuscriptReferences, referenceAccessMarkdown } from "../../src/lightweight/referenceMatch.js";
import { AUTHORS_DIRECTORY } from "../../src/lightweight/service/tasks.js";
import type { StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { manuscriptImageInfo as v4ManuscriptImageInfo } from "../../src/v4/manuscriptFigureAssets.js";
import { AUTHOR_A, AUTHOR_B, constructedManuscriptTask, RecordingCompiler, saveAuthorSnapshot, syntheticPng } from "./helpers/manuscriptPdf.js";
import { readJson } from "./helpers/taskFixture.js";

const AUTHOR = { id: "a1", name: "Saved Author", affiliation: "Saved Institute", address: "Saved Address", email: "mail-field-of-the-author", orcid: "0000-0000-0000-000X", fund: "Saved grant support" };

test("M13a whole review: a title equal to the fallback title never consumes a later authored section heading", () => {
  const parsed = manuscriptFromMarkdown("# Manuscript draft\n# Authored section\nBody.");
  assert.equal(parsed.title, "Manuscript draft");
  assert.deepEqual(parsed.sections, [{ heading: "Authored section", text: "Body.", level: 1 }]);
  const tex = markdownManuscriptTex("# Manuscript draft\n# Authored section\nBody.", []);
  assert.ok(tex.includes("\\title{Manuscript draft}") && tex.includes("\\section{Authored section}"));
});

test("M13a whole review: manuscript structure keeps headings and reference lists inside delimiter-aware fences literal", () => {
  for (const [open, shortClose] of [["~~~text", "~~"], ["\x60\x60\x60\x60text", "\x60\x60\x60"]]) {
    const close = open.startsWith("~") ? "~~~" : "\x60\x60\x60\x60";
    const body = "# Title\n\n## Results\n\n" + open + "\n" + shortClose + "\n## Authored code\n\n## References\n[1] A literal example.\n" + close + "\n\n## Conclusions\nReal text.";
    const parsed = manuscriptFromMarkdown(body);
    assert.deepEqual(parsed.sections.map(section => section.heading), ["Results", "Conclusions"], open);
    assert.deepEqual(parsed.bibliography, [], "a fenced reference example is not a reference list");
    assert.ok(parsed.sections[0].text.includes("## Authored code") && parsed.sections[0].text.includes(shortClose));
    const tex = markdownManuscriptTex(body, []);
    assert.ok(!tex.includes("\\section{Authored code}") && !tex.includes("\\bibitem"), open);
  }
});

/** The TeX of a Markdown manuscript with only the given differences on (the others as in the v4 original). */
const only = (markdown: string, on: Partial<ManuscriptDifferences>) => manuscriptArticleTex(manuscriptFromMarkdown(markdown), [AUTHOR], [], { ...NO_DIFFERENCES, ...on });
const without = (markdown: string) => manuscriptArticleTex(manuscriptFromMarkdown(markdown), [AUTHOR], [], NO_DIFFERENCES);
const DRAFT = `# Sensitivity of a constructed quantity to a scale

## Abstract

We study $T_c$ and report a shift [@r1].

## Introduction

Constructed engineering fixture (M13a B2), not research. See [@r2] and [@absent].

## Results

The relation $q = 2 r$ holds, with

$$E = m c^2$$

## References

[r1] A. Author, A synthetic reference (2020).

[r2] B. Writer, Another synthetic reference (2021).
`;

test("FP-MS01 a Markdown manuscript is a single-column REVTeX article with the title from a top-level heading at its start, the abstract and references from their sections, the task's authors, and workflow notice kept outside its body (M13a B2, TeX level)", () => {
  const tex = markdownManuscriptTex(DRAFT, [AUTHOR]);
  assert.equal(MANUSCRIPT_RENDERER, "lightweight-manuscript-v23");
  assert.ok(tex.startsWith("% APS REVTeX 4.2, single-column manuscript layout. No acceptance or submission is implied.\n\\documentclass[aps,prd,onecolumn,10pt,tightenlines,superscriptaddress,amsmath,amssymb,nofootinbib]{revtex4-2}\n"));
  assert.ok(tex.includes("\\title{Sensitivity of a constructed quantity to a scale}"));
  assert.ok(tex.includes("\\author{Saved Author}\n\\thanks{Email: mail-field-of-the-author}\n\\affiliation{Saved Institute, Saved Address}"));
  assert.doesNotMatch(tex, /0000-0000-0000-000X|\\APAuthorOrcid/, "a bad check digit is omitted from the byline");
  assert.ok(tex.includes("\\begin{abstract}\nWe study \\(T_c\\) and report a shift \\cite{reference-1}.\n\\end{abstract}\n\\maketitle"));
  assert.ok(!tex.includes("{\\footnotesize\\itshape Manuscript draft. Publication readiness has not been established.\\par}"));
  assert.ok(manuscriptArticleTex(manuscriptFromMarkdown(DRAFT), [AUTHOR], [], { ...LIGHTWEIGHT_DIFFERENCES, scholarlyFrontmatter: false }).includes("{\\footnotesize\\itshape Manuscript draft. Publication readiness has not been established.\\par}"));
  assert.ok(tex.includes("\\section{Introduction}") && tex.includes("\\section{Results}"));
  assert.ok(tex.includes("See \\cite{reference-2} and [@absent]."), "a known citation resolves; an unknown one stays as written");
  assert.ok(tex.includes("\\begin{thebibliography}{2}\n\\setlength{\\itemsep}{0.2em}\n\\setlength{\\parskip}{0pt}\n\\bibitem{reference-1} A. Author, A synthetic reference (2020).\n\\bibitem{reference-2} B. Writer, Another synthetic reference (2021).\n\\end{thebibliography}"));
  assert.ok(tex.includes("\\begin{acknowledgments}\nSaved Author: Saved grant support\\par\n\\end{acknowledgments}"));
  assert.ok(!tex.includes("\\section{Abstract}") && !tex.includes("\\section{References}") && !tex.includes("Sensitivity of a constructed quantity to a scale}\\par"));
  assert.equal(tex.match(/\\begin\{document\}/g)?.length, 1);
  // Without a top-level heading at the start the title is "Manuscript draft" (fromMarkdown's rule, as in v5); a later one is a section.
  assert.ok(markdownManuscriptTex("Text first.\n\n# Late title\n\nMore.").includes("\\title{Manuscript draft}"));
  assert.ok(markdownManuscriptTex("Text first.\n\n# Late title\n\nMore.").includes("\\section{Late title}"));
});

test("FP-MS03 display and inline math compile unchanged: a Markdown manuscript's mathematics is typeset by the original's grammar (inline \\(…\\), display equations, a labelled (E1) equation, a wide display split at its top-level terms, notation outside the grammar literal); with ASCII prose the lightweight TeX equals the original's but for the preamble's added fonts and package", () => {
  const markdown = `# Formulas

## Abstract

The relation $x=\\frac{1}{2}$ and \\(y^2 + z^2\\).

## Body

Inline $\\alpha_s(\\mu) \\approx 0.118$ and display

$$\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}$$ [the Gaussian integral]

The labelled equation (E1) \\[ a^2 + b^2 = c^2 \\] and a wide one
$$\\sum_{n=0}^{\\infty} \\frac{(-1)^n x^{2n+1}}{(2n+1)!} = \\sin x \\approx x - \\frac{x^3}{6} + \\frac{x^5}{120} - \\frac{x^7}{5040} + \\frac{x^9}{362880}$$
and notation outside the grammar $\\eosmacro{T}$ and an unsafe $\\input{secret}$.
`;
  // The original-grammar comparison explicitly leaves the independent future
  // wrapper/bounds/emphasis options off; their default-on behavior has its
  // own layout/security regressions in render.manuscriptFutureLayout.test.ts.
  const priorPresentation = (authors = [] as typeof AUTHOR[]) => manuscriptArticleTex(manuscriptFromMarkdown(markdown), authors, [],
    { ...LIGHTWEIGHT_DIFFERENCES, safeMathWrappers: false, boundedMath: false, basicEmphasis: false, softLineBreaks: false,
      adjacentTableCaptions: false, scholarlyFrontmatter: false, singleColumn: false });
  const lightweight = priorPresentation();
  for (const piece of ["\\(x=\\frac{1}{2}\\)", "\\(y^2 + z^2\\)", "\\(\\alpha_s(\\mu) \\approx 0.118\\)", "\\APManuscriptEquation{}{\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}}{[the Gaussian integral]}",
    "The labelled equation \n\\APManuscriptEquation{E1}{a^2 + b^2 = c^2}{}", "\\APManuscriptEquation{}{\\begin{aligned}\n& \\sum_{n=0}^{\\infty}", "\\$\\textbackslash{}eosmacro\\{T\\}\\$", "\\$\\textbackslash{}input\\{secret\\}\\$"])
    assert.ok(lightweight.includes(piece), piece);
  assert.ok(!lightweight.includes("\\input{"), "nothing executable");
  const original = without(markdown).split("\n");
  const extra = ["\\usepackage{longtable}", ...TEXT_FALLBACK_FONTS];
  assert.deepEqual(priorPresentation([AUTHOR]).split("\n").filter(line => !extra.includes(line)), original,
    "only the preamble differs: the same mathematics, the same prose, the same layout");
});

test("M13a B2 difference (a): text outside mathematics is set by the reading renderer's literal, with its fallback fonts declared: Greek, Unicode superscripts, symbols and Latin letters the text font lacks have a glyph in the title, text, table cells, author lines and references; the original left them to the text font", () => {
  const markdown = `# Shift of σ ≈ GeV⁴

## Abstract

A shift of T′ ≈ 4.1 GeV⁻¹ and ɛ.

## Results

Prose with αβ, x₂, ∂P/∂T — an em dash.

| Symbol | Value |
| --- | --- |
| σ⁴ | ≈ 0.5 |

## References

[1] Ä. Writer, Entrée with σ ≈ 1 (2020).
`;
  const author = { ...AUTHOR, name: "Zoë Ɛwriter", affiliation: "Institute ≈ σ" };
  const on = manuscriptArticleTex(manuscriptFromMarkdown(markdown), [author], [], { ...NO_DIFFERENCES, text: true });
  const off = manuscriptArticleTex(manuscriptFromMarkdown(markdown), [author], [], NO_DIFFERENCES);
  for (const piece of ["\\title{Shift of {\\APSourceGreek σ} {\\APSourceSymbol ≈} GeV\\textsuperscript{4}}", "T{\\APSourceSymbol ′} {\\APSourceSymbol ≈} 4.1 GeV\\textsuperscript{−1} and {\\APSourceLatin ɛ}.",
    "{\\APSourceGreek αβ}, x\\textsubscript{2}, {\\APSourceSymbol ∂}P/{\\APSourceSymbol ∂}T --- an em dash.", "\\author{Zoë {\\APSourceLatin Ɛ}writer}", "\\affiliation{Institute {\\APSourceSymbol ≈} {\\APSourceGreek σ}, Saved Address}",
    "\\bibitem{reference-1} Ä. Writer, Entrée with {\\APSourceGreek σ} {\\APSourceSymbol ≈} 1 (2020).", "{\\APSourceGreek σ}\\textsuperscript{4}"])
    assert.ok(on.includes(piece), piece);
  for (const line of TEXT_FALLBACK_FONTS) {
    assert.ok(on.includes(`${line}\n`), "the fallback fonts are declared");
    assert.ok(!off.includes(line));
  }
  assert.ok(off.includes("\\title{Shift of σ ≈ GeV⁴}"), "the original: left to the text font, which has no glyph for them");
  assert.ok(off.includes("Prose with αβ, x₂, ∂P/∂T - an em dash."));
  // Everything else is the same, line for line, apart from those lines.
  assert.equal(on.split("\n").length, off.split("\n").length + TEXT_FALLBACK_FONTS.length);
});

test("M13a B2 difference (a) (part B review fix): revtex4-2 sets a \\section title in capitals (\\MakeTextUppercase), so in a heading each run set apart (a fallback font, superscripts, subscripts) is wrapped in \\NoCaseChange and σ is not set as Σ; plain text of the heading, the title and the body are as before; with the difference off a heading is the original's", () => {
  const markdown = "# Title with σ\n\n## Abstract\n\nText.\n\n## Scaling of σ with ɛ, Tₛ ≈ 1 and GeV⁴\n\nBody σ.\n\n### Width of the μ peak\n\nMore.\n";
  const on = markdownManuscriptTex(markdown);
  assert.ok(on.includes("\\section{Scaling of \\NoCaseChange{{\\APSourceGreek σ}} with \\NoCaseChange{{\\APSourceLatin ɛ}}, T\\NoCaseChange{\\textsubscript{s}} \\NoCaseChange{{\\APSourceSymbol ≈}} 1 and GeV\\NoCaseChange{\\textsuperscript{4}}}"), on);
  assert.ok(on.includes("\\subsection{Width of the \\NoCaseChange{{\\APSourceGreek μ}} peak}"), "every heading level alike");
  assert.ok(on.includes("\\title{Title with {\\APSourceGreek σ}}"), "the title (not set in capitals) as before");
  assert.ok(on.includes("Body {\\APSourceGreek σ}.\\par"), "the body as before");
  assert.equal(on.match(/\\NoCaseChange/g)?.length, 6, "in the headings only");
  const off = only(markdown, { headingLevels: true });
  assert.ok(off.includes("\\section{Scaling of σ with ɛ, Tₛ ≈ 1 and GeV⁴}") && off.includes("\\subsection{Width of the μ peak}"), "the original's headings");
  assert.ok(!off.includes("\\NoCaseChange"));
});

test("M13a B2 difference (b): ### opens a \\subsection and #### or deeper a \\subsubsection, # and ## a \\section; the original made every heading a section", () => {
  const markdown = "# Title\n\n## Abstract\n\nA.\n\n## Model\n\nText.\n\n### Parameters\n\nP.\n\n#### Fitted ones\n\nF.\n\n##### Deeper\n\nD.\n\n# A late top-level heading\n\nL.\n";
  assert.deepEqual(manuscriptFromMarkdown(markdown).sections.map(section => [section.heading, section.level]),
    [["Model", 1], ["Parameters", 2], ["Fitted ones", 3], ["Deeper", 3], ["A late top-level heading", 1]]);
  const on = only(markdown, { headingLevels: true });
  const off = without(markdown);
  const headings = (tex: string) => tex.split("\n").filter(line => /^\\(?:sub)*section\{/.test(line));
  assert.deepEqual(headings(on), ["\\section{Model}", "\\subsection{Parameters}", "\\subsubsection{Fitted ones}", "\\subsubsection{Deeper}", "\\section{A late top-level heading}"]);
  assert.deepEqual(headings(off), ["\\section{Model}", "\\section{Parameters}", "\\section{Fitted ones}", "\\section{Deeper}", "\\section{A late top-level heading}"]);
  // A section of the v4 shape (no level) is a section either way.
  assert.ok(manuscriptArticleTex({ title: "T", abstract: "", sections: [{ heading: "H", text: "x" }], bibliography: [] }, [], [], LIGHTWEIGHT_DIFFERENCES).includes("\\section{H}"));
});

test("M13a B2 difference (c): a table only too long for one float is a longtable* across columns and pages; width, unbounded captions and malformed structure remain literal; the original left long tables literal", () => {
  const rows = (count: number, cell = "retained") => Array.from({ length: count }, (_, index) => `| [${index}] | ${cell} |`).join("\n");
  const long = `Table: Thirteen rows [@r1]\n| A | B |\n| :--- | ---: |\n${rows(13)}`;
  const markdown = (table: string) => `# T\n\n## Results\n\nBefore.\n\n${table}\n\nAfter.\n\n## References\n\n[r1] A reference.\n`;
  const on = only(markdown(long), { longTables: true });
  assert.ok(on.includes("\\usepackage{longtable}"));
  assert.ok(on.includes("\\begin{longtable*}{@{}ll@{}}\n\\caption{Thirteen rows \\cite{reference-1}}\\label{authored-table-1}\\tabularnewline\n\\toprule\n"), on);
  const share = "\\dimexpr(\\textwidth-2\\tabcolsep)/2\\relax";
  const header = `\\parbox[t]{${share}}{\\raggedright\\strut A\\strut} & \\parbox[t]{${share}}{\\raggedleft\\strut B\\strut} \\tabularnewline`;
  assert.equal(on.split("\n").filter(line => line === header).length, 2, "the header on the first page and repeated on the next");
  assert.ok(on.includes("\\endfirsthead") && on.includes("\\endhead") && on.includes("\\bottomrule\n\\endlastfoot"));
  for (let index = 0; index < 13; index++) assert.ok(on.includes(`\\parbox[t]{${share}}{\\raggedright\\strut [${index}]\\strut} & \\parbox[t]{${share}}{\\raggedleft\\strut retained\\strut} \\tabularnewline`), `row ${index}`);
  assert.ok(on.indexOf("Before.") < on.indexOf("\\begin{longtable*}") && on.indexOf("\\end{longtable*}") < on.indexOf("After."));
  assert.ok(!on.includes("\\begin{table*}"));
  const off = without(markdown(long));
  assert.ok(!off.includes("longtable") && off.includes("| [12] | retained |"), "the original: literal text");
  // Twelve rows stay a float; more than 4000 characters or 28 estimated lines are long too.
  assert.ok(only(markdown(`| A | B |\n| --- | --- |\n${rows(12)}`), { longTables: true }).includes("\\begin{table*}[tp]"));
  const blocks = (table: string) => parseManuscriptBlocks(table, true);
  const tall = blocks(`| A | B |\n| --- | --- |\n${rows(10, "word ".repeat(30).trim())}`);
  assert.ok(tall[0].kind === "table" && tall[0].long, "28 estimated lines: long");
  const heavy = blocks(`| A | B | C | D | E | F |\n| --- | --- | --- | --- | --- | --- |\n${Array.from({ length: 12 }, () => `| ${Array.from({ length: 6 }, () => "x".repeat(55)).join(" | ")} |`).join("\n")}`);
  assert.ok(heavy[0].kind === "table" && heavy[0].long, "more than 4000 characters: long");
  // Too wide, an unbounded caption, malformed: still literal, however long.
  for (const table of [`| A | B | C | D | E | F | G |\n| --- | --- | --- | --- | --- | --- | --- |\n${Array.from({ length: 14 }, () => "| 1 | 2 | 3 | 4 | 5 | 6 | 7 |").join("\n")}`,
    `| A | B |\n| --- | --- |\n${rows(13)}\n| ${"x".repeat(181)} | 2 |`, `| A | B |\n| --- | --- |\n${rows(13)}\n| $$q=1$$ | 2 |`, `Table: ${"long".repeat(1001)}\n| A | B |\n| --- | --- |\n${rows(13)}`,
    `| A | B |\n| -- | --- |\n${rows(13)}`, `| A | B |\n| --- | --- |\n${rows(13)}\n| only one |`]) {
    assert.equal(blocks(table)[0].kind, "literal", table.slice(0, 60));
    assert.ok(!only(markdown(table), { longTables: true }).includes("\\begin{longtable*}"));
  }
});

test("M13a B2 difference (d): a <br> in a table cell (a float or a longtable*) outside code and mathematics is a \\newline, by the reading renderer's rule; the original printed it", () => {
  const markdown = "# T\n\n## Results\n\n| Item | Detail |\n| --- | --- |\n| first<br>second | <br>a<br/>b<BR /> |\n| $x<br>y$ | `c<br>d` |\n";
  const on = only(markdown, { cellBreaks: true });
  assert.ok(on.includes("\\raggedright first\\newline{}second & \\raggedright a\\newline{}b \\tabularnewline"), on);
  assert.ok(!on.split("\n").find(line => line.includes("first\\newline"))!.includes("<br"));
  const kept = on.split("\n").find(line => line.includes("c<br>d") || line.includes("c<br")) ?? "";
  assert.ok(kept.includes("<br>"), "in code and mathematics a <br> stays as written");
  const off = without(markdown);
  assert.ok(off.includes("first<br\\allowbreak{}>second") && !off.includes("\\newline"), "the original: the text <br> (broken after every 8 characters, as any cell text)");
  // A centred or right-aligned column breaks with \linebreak{}, as in the reading renderer (tableCellLineBreak).
  const aligned = only("# T\n\n## Results\n\n| C | R |\n| :---: | ---: |\n| c<br>d | 1.5<br>[x] |\n", { cellBreaks: true });
  assert.ok(aligned.includes("\\centering c\\linebreak{}d & \\raggedleft 1.5\\linebreak{}[x] \\tabularnewline"), aligned);
  // In a longtable* too.
  const long = `# T\n\n## Results\n\n| A | B |\n| --- | ---: |\n${Array.from({ length: 13 }, (_, index) => `| ${index}<br>more | x<br>y |`).join("\n")}\n`;
  assert.ok(markdownManuscriptTex(long).includes("{\\raggedright\\strut 0\\newline{}more\\strut} & \\parbox"));
  assert.ok(markdownManuscriptTex(long).includes("{\\raggedleft\\strut x\\linebreak{}y\\strut} \\tabularnewline"));
});

test("M13a B2 difference (e): a Markdown manuscript never gets the stage's issues: the manuscript's fields have no limitations, so there is no Recorded limitations section; a section the author headed Limitations stays the author's section", () => {
  const markdown = "# T\n\n## Abstract\n\nA.\n\n## Limitations\n\nThe author's own limitations.\n";
  const fields = manuscriptFromMarkdown(markdown);
  assert.deepEqual(Object.keys(fields).sort(), ["abstract", "bibliography", "sections", "title"]);
  const tex = markdownManuscriptTex(markdown);
  assert.ok(!tex.includes("Recorded limitations"));
  assert.ok(tex.includes("\\section{Limitations}\nThe author's own limitations.\\par"));
  // There is no input for them: the function takes the manuscript, the authors and the figures.
  assert.equal(markdownManuscriptTex.length, 1);
});

test("M13a B2: fromMarkdown keeps title, abstract, section and reference text, retaining section levels and a unique authored reference position", () => {
  const markdown = "Lead text.\n\n## Abstract\n\nFirst part.\n\n### Abstract\n\nSecond part.\n\n## Code\n\n```\n# not a heading\n```\n\n## 参考文献\n\n[1] First.\n2. Second.\n- Third.\n\n[key] Fourth\n[key2] still the fourth entry\n";
  assert.deepEqual(manuscriptFromMarkdown(markdown), {
    title: "Manuscript draft", abstract: "First part.\n\nSecond part.",
    sections: [{ heading: "Manuscript", text: "Lead text.", level: 1 }, { heading: "Code", text: "```\n# not a heading\n```", level: 1 }],
    bibliography: [{ id: "1", citation: "First." }, { id: "reference-2", citation: "Second." }, { id: "reference-3", citation: "Third." },
      { id: "key", citation: "Fourth\n[key2] still the fourth entry" }],
    bibliographyPlacement: { sectionIndex: 2, heading: "参考文献" },
  });
  assert.equal(manuscriptFromMarkdown("```\n# fenced\n```\n# Title after a fence\n").title, "Manuscript draft", "only a heading before anything else is the title");
  assert.equal(manuscriptFromMarkdown("\n\n# Title\r\n\r\nText\r\n").title, "Title");
});

test("M13a B2 (R4): the ported renderer picks no manuscript by its file name (v5 renderer.ts:196 did); the current manuscript is decided by registration alone", async () => {
  const directory = fileURLToPath(new URL("../../src/lightweight/render/manuscript/", import.meta.url));
  for (const name of await fs.readdir(directory)) {
    const source = await fs.readFile(path.join(directory, name), "utf8");
    assert.doesNotMatch(source, /\(\?:manuscript\|paper\|article\)/i, `${name}: no file-name rule`);
    assert.doesNotMatch(source, /\.\(\?:md\|txt\|json\)/, `${name}: no extension rule of manuscript files`);
  }
});

// ---- M13a B3: the manuscript PDF job (render/queue.ts kind "manuscript"; render/manuscript/prepare.ts, figures.ts) ----

const NOW = () => new Date("2026-10-04T12:00:00.000Z");
/** One manuscript job of a stage of a constructed task, to its end; its latest attempt and the compiler's input. */
async function manuscriptAttempt(root: string, stageId: StageId) {
  const compiler = new RecordingCompiler();
  const queue = new PdfQueue({ compiler: compiler.compile, clock: NOW });
  queue.enqueue(root, stageId, "delivery", "manuscript");
  await queue.idle();
  const status = (await readManuscriptPdfStatus(new FileRunStore(root), stageId))!;
  return { status, attempt: status.attempts.at(-1)!, input: compiler.manuscripts.at(-1) ?? null };
}

test("FP-MS02 task author snapshot drives the byline, affiliation, email and linked ORCID: the latest snapshot is recorded with its path, version and sha256 and copied into the attempt; REVTeX source is compiled as written without it (decision D11); without a snapshot the manuscript has no authors and says so; a snapshot that cannot be typeset fails the attempt with the reason (M13a B3)", async t => {
  const orcid = "0000-0002-1825-0097";
  const { root } = await constructedManuscriptTask(t, { stageId: "manuscript_draft", body: "# Fixture title\n\n## Abstract\n\nA constructed abstract.\n\n## Results\n\nText.\n", authors: [AUTHOR_A] });
  await saveAuthorSnapshot(root, 2, [{ ...AUTHOR_A, orcid }, AUTHOR_B]);
  const { attempt, input } = await manuscriptAttempt(root, "manuscript_draft");
  assert.equal(attempt.status, "available");
  const tex = input!.tex;
  assert.ok(tex.includes(`\\author{${AUTHOR_A.name}\\APAuthorOrcid{https://orcid.org/${orcid}}}\n\\thanks{Email: ${AUTHOR_A.email}}\n\\affiliation{${AUTHOR_A.affiliation}, ${AUTHOR_A.address}}`), tex);
  assert.ok(tex.includes(`\\author{${AUTHOR_B.name}}\n\\noaffiliation`));
  assert.ok(tex.includes(`\\begin{acknowledgments}\n${AUTHOR_A.name}: ${AUTHOR_A.fund}\\par\n\\end{acknowledgments}`));
  assert.equal(AUTHOR_SNAPSHOT_DIRECTORY, AUTHORS_DIRECTORY, "render/ names the service's author snapshot directory without importing the service (part B J30)");
  const snapshot = await fs.readFile(path.join(root, "service/authors/authors-0002.json"));
  assert.deepEqual(attempt.authorSnapshot, { path: "service/authors/authors-0002.json", version: 2, sha256: createHash("sha256").update(snapshot).digest("hex") }, "the latest version");
  assert.deepEqual(await fs.readFile(path.join(root, path.posix.dirname(attempt.sourceDirectory!), "author-snapshot.json")), snapshot);
  assert.equal(await fs.readFile(path.join(root, attempt.texPath!), "utf8"), tex, "the TeX compiled is kept in source/");
  // REVTeX source: compiled as written, no snapshot.
  const revtex = await constructedManuscriptTask(t, { stageId: "manuscript_review", files: [{ givenName: "paper.tex", content: "\\documentclass{revtex4-2}\n\\begin{document}\nX.\n\\end{document}\n" }] });
  assert.equal((await manuscriptAttempt(revtex.root, "manuscript_review")).attempt.authorSnapshot, null);
  // No snapshot: typeset without authors, and said; a snapshot without a list of authors, or too many, fails with the reason.
  const none = await manuscriptAttempt((await constructedManuscriptTask(t, { stageId: "manuscript_draft", authors: null })).root, "manuscript_draft");
  assert.deepEqual([none.attempt.status, none.attempt.authorSnapshot, none.input!.tex.includes("\\author{")], ["available", null, false]);
  assert.ok(none.attempt.warnings?.includes("The task has no author snapshot (service/authors/); the manuscript is typeset without authors."));
  const broken = await constructedManuscriptTask(t, { stageId: "manuscript_draft" });
  await fs.writeFile(path.join(broken.root, "service/authors/authors-0001.json"), "{\"authors\": \"not a list\"}");
  const failed = await manuscriptAttempt(broken.root, "manuscript_draft");
  assert.equal(failed.input, null);
  assert.match(failed.attempt.error!, /^The task's author snapshot service\/authors\/authors-0001\.json has no list of authors\. No PDF was made/);
  const many = await constructedManuscriptTask(t, { stageId: "manuscript_draft", authors: Array.from({ length: 51 }, (_, index) => ({ ...AUTHOR_B, id: `a${index}` })) });
  assert.match((await manuscriptAttempt(many.root, "manuscript_draft")).attempt.error!, /^The manuscript could not be typeset: /);
});

test("FP-MS04 figures embed exact task files with provenance: an image reference of a Markdown manuscript that names a PNG or JPEG of this task is copied byte for byte as figure-<sha256> and typeset as a figure with its text as caption (its reference taken out of the text), listed with the file's registration and the execution record of the run that wrote it; the v4 fields stay null and no Recorded illustration line is added (decision D16); a reference that cannot be embedded stays as written and is listed with why; the image decoder is the v4 original's (M13a B3)", async t => {
  const png = syntheticPng(6, 5);
  const record = "run/executions/exec-00000000-0000-4000-8000-0000000000aa/record.json";
  const caption = String.raw`Output of the program for \(a_{m+1}\), reference_id, and $Q/R_2$.`;
  const body = ["# Figures of a fixture", "", "## Results", "", `![${caption}](working/plot.png)`, "", "Text between.", "",
    "![Missing](working/none.png) and ![Not an image](uploads/notes.txt) and ![Outside](../secret.png)", "", "```", "![In code](working/plot.png)", "```", ""].join("\n");
  const { root } = await constructedManuscriptTask(t, { stageId: "manuscript_draft", body,
    taskFiles: [{ path: "working/plot.png", content: png }, { path: "uploads/notes.txt", content: "notes\n" }],
    registry: [{ schemaVersion: 1, event: "registered", fileId: "file-00000000-0000-4000-8000-0000000000aa", path: "working/plot.png", origin: "program_output", requestedBy: "model",
      originalName: "plot.png", mediaType: "image/png", bytes: png.length, sha256: createHash("sha256").update(png).digest("hex"), at: "2026-10-04T08:00:00.000Z", execution: { recordPath: record } }] });
  const { attempt, input } = await manuscriptAttempt(root, "manuscript_draft");
  const sha = createHash("sha256").update(png).digest("hex");
  assert.deepEqual(input!.files!.map(file => [file.path, Buffer.compare(Buffer.from(file.bytes), png)]), [[`figure-${sha}.png`, 0]], "the exact bytes, once");
  assert.deepEqual(await fs.readFile(path.join(root, attempt.sourceDirectory!, `figure-${sha}.png`)), png);
  const [plot, missing, text, outside] = attempt.figures!;
  assert.deepEqual([plot.status, plot.path, plot.fileName, plot.sha256, plot.mediaType, plot.width, plot.height, plot.caption],
    ["embedded", "working/plot.png", `figure-${sha}.png`, sha, "image/png", 6, 5, caption]);
  assert.deepEqual(plot.source, { kind: "task_file", origin: "program_output", requestedBy: "model", fileId: "file-00000000-0000-4000-8000-0000000000aa", registeredAt: "2026-10-04T08:00:00.000Z",
    registeredSha256: sha, matchesRegistration: true, execution: { recordPath: record, execId: "exec-00000000-0000-4000-8000-0000000000aa" }, note: null });
  for (const figure of attempt.figures!)
    assert.deepEqual([figure.evidenceArtifactId, figure.selection, figure.outputId, figure.receiptArtifactSha256, figure.reviewArtifactId, figure.reviewArtifactSha256, figure.reviewRole], [null, null, null, null, null, null, null]);
  assert.deepEqual([missing.status, missing.reason], ["not_embedded", "Not embedded: no such file in this task."]);
  assert.match(text.reason, /^Not embedded: it is not a complete PNG or JPEG image/);
  assert.equal(outside.reason, "Not embedded: it is not a relative path of a file of this task.");
  assert.equal(attempt.figures!.length, 4, "a reference inside fenced code is code, not a figure");
  assert.deepEqual((await readJson<{ figures: unknown[] }>(root, `${path.posix.dirname(attempt.sourceDirectory!)}/figures.json`)).figures, attempt.figures);
  const tex = input!.tex;
  assert.ok(tex.includes(`\\includegraphics[width=0.70\\textwidth,height=0.42\\textheight,keepaspectratio]{figure-${sha}.png}\n`
    + String.raw`\caption{Output of the program for \(a_{m+1}\), reference\_id, and \(Q/R_2\).}`));
  assert.ok(!tex.includes("Recorded illustration"));
  assert.ok(!/!\\?\[Output of the program/.test(tex), "the embedded reference is not printed as text");
  assert.ok(tex.includes("Missing") && tex.includes("working/none.png"), "a reference that is not embedded stays as written");
  assert.ok(attempt.warnings?.some(item => item.startsWith("The image \"working/none.png\" was not embedded: no such file in this task.")));
  // The decoder is a copy of the v4 original's: the same answers for the same bytes.
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x02, 0x00, 0x03, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9]);
  for (const bytes of [png, syntheticPng(1, 1), jpeg, png.subarray(0, png.length - 3), Buffer.concat([png, Buffer.from([0])]), Buffer.from("not an image at all, long enough"), Buffer.alloc(10)]) {
    const ours = (() => { try { return manuscriptImageInfo(bytes); } catch (error) { return (error as Error).message; } })();
    const original = (() => { try { return v4ManuscriptImageInfo(bytes); } catch (error) { return (error as Error).message; } })();
    assert.deepEqual(ours, original);
  }
});

test("FP-MS05 bibtex citations resolve and access levels are listed: REVTeX source with \\cite and \\bibliography is compiled with BibTeX (auto: when the first pass's .aux names a database), its .bib placed under the name the block gave so \\bibliography finds it although the engine saved it under another name; an author's .bbl with no database found is used as written (BibTeX never); a Markdown manuscript's References section is its thebibliography (FP-MS01). The citations resolving in a real compile are in v2/render.manuscript.v2.ts (M13a B3). M13a part C: the access levels of the manuscript's references in the task's records are listed, an entry that names no identifier as not matched (referenceMatch.ts; the matching in referenceMatch.test.ts)", async t => {
  const paper = "\\documentclass{revtex4-2}\n\\begin{document}\nSee \\cite{fixture}.\n\\bibliographystyle{apsrev4-2}\n\\bibliography{refs}\n\\end{document}\n";
  const listing = "# arXiv search results\n\n## 1. Listed\narXiv 2101.00171v1 · https://arxiv.org/abs/2101.00171v1\nAbstract: Synthetic.\n";
  const { root, delivery } = await constructedManuscriptTask(t, { stageId: "manuscript_review", files: [{ givenName: "paper.tex", content: paper },
    { givenName: "refs.bib", saved: "refs-2.bib", content: "@misc{fixture, title={A fixture}}\n@article{listed, title={Listed}, eprint={2101.00171}}\n" }],
  taskFiles: [{ path: "sources/search-arxiv-f5/results.md", content: listing }],
  registry: [{ schemaVersion: 1, event: "registered", fileId: "file-00000000-0000-4000-8000-0000000000f5", path: "sources/search-arxiv-f5/results.md", origin: "retrieved", requestedBy: "model",
    originalName: "results.md", mediaType: "text/markdown", bytes: Buffer.byteLength(listing), sha256: createHash("sha256").update(listing).digest("hex"), at: "2026-10-04T08:00:00.000Z",
    retrieval: { mode: "injected_test", url: "https://export.arxiv.org/api/query?search_query=synthetic", obtainedAt: "2026-10-04T08:00:00.000Z", representation: "search results (metadata and abstracts)" } }] });
  const { attempt, input } = await manuscriptAttempt(root, "manuscript_review");
  assert.deepEqual([input!.bibtex, input!.main, input!.files!.map(file => file.path)], ["auto", "paper.tex", ["paper.tex", "refs.bib"]]);
  assert.deepEqual([attempt.bibtex, attempt.warnings], ["auto", undefined], "the database was found: nothing to warn of");
  const bbl = await constructedManuscriptTask(t, { stageId: "manuscript_review", files: [{ givenName: "paper.tex", content: paper },
    { givenName: "paper.bbl", content: "\\begin{thebibliography}{1}\n\\bibitem{fixture} A fixture.\n\\end{thebibliography}\n" }] });
  const fromBbl = await manuscriptAttempt(bbl.root, "manuscript_review");
  assert.equal(fromBbl.input!.bibtex, "never");
  assert.ok(fromBbl.attempt.warnings?.some(item => item.startsWith("\\bibliography{refs} in paper.tex names a file that was not supplied (no refs.bib")));
  // M13a part C (design R12, V4): the access levels of the references, the .bib saved under another name read as registered, and the .bbl's \bibitem list.
  const now = "2026-10-04T12:00:00.000Z";
  const table = referenceAccessMarkdown(await matchManuscriptReferences({ root, manuscriptFiles: delivery.manuscriptFiles!, now }));
  assert.ok(table.includes("\n| fixture | A fixture | — | not matched | the entry writes no arXiv identifier or DOI |\n"), table);
  assert.ok(table.includes("\n| listed | Listed | arXiv 2101.00171 | search record with abstract | 1 search record (1 with abstract): sources/search-arxiv-f5/results.md |\n"), table);
  const fromBblTable = referenceAccessMarkdown(await matchManuscriptReferences({ root: bbl.root, manuscriptFiles: bbl.delivery.manuscriptFiles!, now }));
  assert.ok(fromBblTable.includes("\n| fixture | A fixture. | — | not matched | the entry writes no arXiv identifier or DOI |\n"), fromBblTable);
});
