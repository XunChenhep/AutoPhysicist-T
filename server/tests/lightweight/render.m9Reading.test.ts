// Reading-version defects found in the first real run (M9, batch other-flow after M9;
// output/lightweight-impl/M9/m9-defects.md F1, F12 and m9-pdf-check.md section 4, R1-R9 and the appendix findings):
//   F1/R1  text outside mathematics written with Unicode superscripts and subscripts (GeV⁴, GeV⁻¹, x₂) and with
//          symbols the text font has no glyph for (≈, ≤, ′, ∂) was dropped silently by XeLaTeX: superscripts and
//          subscripts become \textsuperscript and \textsubscript, symbols are set in a symbol font, letters the text
//          font lacks in a Latin fallback font; a character that still has no glyph is found in the compile output
//          and recorded with the attempt, and the view says so (the PDF stays available);
//   R2     Appendix B missed relations whose relation command is followed by a digit ($x\approx0.15$, $C\to1/3$);
//   R3     Appendix A missed Roman table numbers (Table I), took only the first number of a list (Figs. 1, 3), lost
//          the file of a line written after a file name in backticks, took another stage's section (Stage 2 §5)
//          and a check number after an equation (Eq. (5) and C1) as source locations;
//          a quoted sentence cut inside bold text left a stray ** in the appendix;
//   R4     a list item that starts with [ lost the bracket and its bullet (read as \item's optional label);
//   R5     every table of more than six columns became "Row N" details, even short numeric tables;
//   R6     long code (paths, queries, addresses) could not break and ran over the next column;
//   R7     a line could start with the punctuation that follows an inline formula;
//   R8     straight double quotes were set as two closing quotes;
//   R9     a heading could stay at the foot of a page with its table on the next;
//   F12    delivery.json's pdf field is the status at delivery; it now names the status file that stays current.
// TeX level with the injected compiler; the real XeLaTeX pages are in v2/render.m9Reading.v2.ts.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { renderMarkdownBody, renderMarkdownDocument } from "../../src/lightweight/render/markdown.js";
import { READING_VERSION_RENDERER } from "../../src/lightweight/render/readingVersion.js";
import { sourceAppendices, sourceAppendixMarkdown } from "../../src/lightweight/render/sourceAppendix.js";
import { FakeCompiler, LW, startHarness, type Harness } from "./helpers/lightweightHttp.js";
import { readJson } from "./helpers/taskFixture.js";

const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);
async function deliverFirstStage(h: Harness, content: string): Promise<string> {
  h.fetch.script = () => ({ content: `${content}=== AP:ISSUES-AND-REVISIONS ===\nNo issues.\n` });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  return taskId;
}
/** The TeX without the groups set in the symbol or Latin fallback fonts. */
const outsideFallbacks = (tex: string) => tex.replace(/\{\\APSource(?:Symbol|Latin) [^{}]*\}/g, "");

test("M9 F1: superscripts and subscripts outside mathematics become \\textsuperscript and \\textsubscript; symbols without a glyph in the text font are set in the symbol font; the document defines both fallback fonts", () => {
  const tex = renderMarkdownBody("Parameters: b = 0.0330 GeV⁴, n = −0.0010 GeV⁶ and z_h ≈4.1 GeV⁻¹; a subscript x₂, T ≤ T′, ∂P/∂T and a Latin letter ɛ. GeV³ keeps its own glyph.\n\nCode `u ≈ 1 GeV⁴`.\n");
  for (const expected of ["GeV\\textsuperscript{4}", "GeV\\textsuperscript{6}", "GeV\\textsuperscript{−1}", "x\\textsubscript{2}", "{\\APSourceSymbol ≈}4.1", "{\\APSourceSymbol ≤}",
    "T{\\APSourceSymbol ′}", "{\\APSourceSymbol ∂}P/{\\APSourceSymbol ∂}T", "GeV³", "\\texttt{u {\\APSourceSymbol ≈} 1 GeV\\textsuperscript{4}}"])
    assert.ok(tex.includes(expected), `${expected} in ${tex}`);
  assert.ok(tex.includes("−0.0010"), "the minus sign has a glyph in the text font and stays as written");
  assert.match(tex, /\{\\APSourceLatin ɛ\}/, "a Latin letter the text font lacks goes to the Latin fallback font");
  for (const character of ["⁴", "⁶", "⁻", "₂", "≈", "≤", "′", "∂", "ɛ"]) assert.ok(!outsideFallbacks(tex).includes(character), `${character} is not left to the text font`);
  const document = renderMarkdownDocument({ title: "T ≈ 1", notices: [], body: "x", sections: [] });
  assert.match(document, /\\IfFontExistsTF\{Latin Modern Math\}\{\\newfontfamily\\APSourceSymbol\{Latin Modern Math\}\}/);
  assert.match(document, /\\newfontfamily\\APSourceLatin\{Times New Roman\}/);
  assert.match(document, /\\section\*\{T \{\\APSourceSymbol ≈\} 1\}/, "titles follow the same rule");
});

test("M9 F1: a character that still has no glyph is found in the compile output (the final pass), recorded with the attempt and shown in the view; the PDF stays available", async t => {
  const compiler = new FakeCompiler();
  compiler.log = [
    "--- XeLaTeX pass 1 (xelatex, no shell escape) exit 0 ---", "Missing character: There is no ⁂ (U+2042) in font Latin Modern Roman 10 Regular!",
    "Missing character: There is no ⁂ (U+2042) in font Latin Modern Roman 10 Regular!",
    "--- XeLaTeX pass 2 (xelatex, no shell escape) exit 0 ---", "Missing character: There is no ⁂ (U+2042) in font Latin Modern Roman 10 Regular!",
    "Missing character: There is no ⌘ (U+2318) in font LatinModernMath-Regular/OT:language=dflt;!", "Output written on reading.pdf (1 page).", ""].join("\n");
  const h = await startHarness(t, { compiler });
  const taskId = await deliverFirstStage(h, "# Reference Intake\n\nA body.\n");
  const status = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status;
  assert.equal(status.status, "available");
  assert.deepEqual(status.attempts[0].missingCharacters, [
    { character: "⁂", codePoint: "U+2042", font: "Latin Modern Roman 10 Regular", count: 1 },
    { character: "⌘", codePoint: "U+2318", font: "LatinModernMath-Regular/OT:language=dflt;", count: 1 }]);
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(view.deliveries[0].pdf.status, "available");
  assert.equal(view.deliveries[0].pdf.latestWarning,
    "2 characters of the stage text have no glyph in the fonts of the reading version and are missing from its PDF: ⁂ (U+2042) ×1, ⌘ (U+2318) ×1. The stage files keep them.");
  // A compile without such messages records nothing.
  const clean = await startHarness(t);
  const other = await deliverFirstStage(clean, "# Reference Intake\n\nA body.\n");
  const cleanStatus = (await clean.call("GET", `${LW}/tasks/${other}/pdf/reference_intake`)).body.status;
  assert.equal(cleanStatus.attempts[0].missingCharacters, undefined);
  assert.equal((await clean.call("GET", `${LW}/tasks/${other}`)).body.deliveries[0].pdf.latestWarning, null);
});

test("M9 R4, R7, R8, R9: a list item may start with [; no line starts with the punctuation after an inline formula; straight quotes stay straight; a heading keeps room for what follows", () => {
  const tex = renderMarkdownBody("## Citation map\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n- [39, 41] = Chen: two entries.\n- plain item\n\nThe value $x=1$. Then $y=2$, and $z=3$ remain; $w=4$ holds.\n\nHe wrote \"the same bytes\" and `\"q\"`.\n");
  assert.ok(tex.includes("\\item{} [39, 41] = Chen: two entries."), tex);
  assert.ok(!/\\item \[/.test(tex), "no item reads a bracket as its label");
  assert.ok(tex.includes("\\APSourceFitMath{\\textstyle}{x=1}."), "no break between a formula and the full stop after it");
  assert.ok(tex.includes("\\APSourceFitMath{\\textstyle}{y=2},"), "nor before a comma");
  assert.ok(tex.includes("\\APSourceFitMath{\\textstyle}{w=4}\\allowbreak{} holds"), "a break stays allowed before a space");
  assert.ok(tex.includes("\\textquotedbl{}the same bytes\\textquotedbl{}"), tex);
  assert.ok(!tex.replace(/\\textquotedbl\{\}/g, "").includes("\""), "no bare double quote is left to the font's quote ligature");
  assert.match(tex, /\\needspace\{\d+\\baselineskip\}\n\\section\*\{Citation map\}/);
});

test("M9 R5, R6: a wide table of short entries stays a table (smaller type), columns take widths by their content, and long code can break at its punctuation", () => {
  const header = `| z | ${Array.from({ length: 8 }, (_, index) => `I${index + 1}`).join(" | ")} |`;
  const rule = `| ${Array.from({ length: 9 }, () => "---").join(" | ")} |`;
  const rows = Array.from({ length: 4 }, (_, row) => `| ${(row + 1) / 10} | ${Array.from({ length: 8 }, (_, index) => (0.26438 + row * index / 100).toFixed(5)).join(" | ")} |`);
  const wide = renderMarkdownBody([header, rule, ...rows, ""].join("\n"));
  assert.ok(wide.includes("\\begin{longtable}"), "nine short columns are typeset as a table");
  assert.ok(!wide.includes("\\subsection*{Row 1}"), "no row details");
  assert.ok(wide.includes("\\footnotesize"), "in smaller type");
  // A table whose cells are long prose still goes as row details (rows cannot break across pages).
  const verbose = renderMarkdownBody(`| a | b |\n| --- | --- |\n| ${"word ".repeat(100)} | x |\n`);
  assert.ok(verbose.includes("Table rendered as row details"), "a verbose table keeps every entry readable as details");
  // Widths follow the content: a one-character column is narrower than a column of sentences.
  const narrow = renderMarkdownBody("| # | Claim | Location |\n| --- | --- | --- |\n| 1 | The ratio approaches the resonance-gas value below the crossover | Sec. 4.2 |\n");
  const shares = [...narrow.matchAll(/p\{\\dimexpr\(\\linewidth-\d+\\tabcolsep\)\*(\d+)\/1000\\relax\}/g)].map(match => Number(match[1]));
  assert.equal(shares.length, 3, narrow);
  assert.ok(shares[0] < shares[1] && shares[0] < shares[2], `the # column is the narrowest: ${shares}`);
  assert.ok(shares.reduce((a, b) => a + b, 0) <= 1000);
  // Code and addresses: a break is allowed after /, ., _, -, :, = and similar characters.
  const code = renderMarkdownBody("See `sources/search-inspire-cf9cfc8c/results.md` and [INSPIRE](https://inspirehep.net/api/literature?q=refersto%3Arecid%3A3088146&size=25).\n");
  assert.ok(code.includes("\\texttt{sources/\\allowbreak{}search-\\allowbreak{}inspire-\\allowbreak{}cf9cfc8c/\\allowbreak{}results.\\allowbreak{}md}"), code);
  assert.ok(code.includes("(\\texttt{https:\\allowbreak{}/\\allowbreak{}/\\allowbreak{}inspirehep."), code);
});

test("M9 R2: Appendix B lists a relation whose relation command is followed by a digit", () => {
  const body = "## At a glance\n\nA constructed fixture body, not research.\n\n## Claims made by the source\n\n| Claim | Formula | Location |\n| --- | --- | --- |\n| S3 | $T\\simeq1/(\\pi z_h)$ | Eq. (12) |\n| S4 | $C_s^2\\to1/3$ | Eq. (14) |\n| S5 | $r\\approx0.15$ | Sec. 5 |\n| S6 | $s/T^3\\to\\pi^3$ | Eq. (15) |\n";
  const formulas = sourceAppendices("source_resolution_digest", body)!.formulas.map(formula => formula.math);
  for (const math of ["T\\simeq1/(\\pi z_h)", "C_s^2\\to1/3", "r\\approx0.15", "s/T^3\\to\\pi^3"]) assert.ok(formulas.includes(math), `${math} is listed: ${formulas}`);
});

test("M9 R3: Appendix A takes Roman table numbers, whole lists of figures and lines, the file of a line after a file name in backticks; not another stage's section or a check number; a quoted sentence has no stray bold marker", () => {
  const body = [
    "## At a glance", "", "A constructed fixture body, not research.", "",
    "## Claims made by the source", "",
    "- The parameters are in Table I (main.tex lines 218–231); both panels in Figs. 1, 3 and Tables I and II agree.",
    "- The critical point is quoted at `pdf-text.txt` line 103 and in lines 40/59/175.",
    "- The same bound is restated in Stage 2 §5; see Eq. (5) and C1, and Eqs. (A1) and (A3).", "",
    "## Limitations and unknowns", "",
    "- **L4. The coupling is fitted. The origin of G5 is unclear** (C6).", "",
  ].join("\n");
  const appendices = sourceAppendices("source_resolution_digest", body)!;
  const locations = appendices.locations.map(item => item.location);
  for (const expected of ["Table I", "Figs. 1, 3", "Tables I and II", "main.tex lines 218–231", "`pdf-text.txt` line 103", "lines 40/59/175", "Eq. (5)", "Eqs. (A1) and (A3)"])
    assert.ok(locations.includes(expected), `${expected} in ${JSON.stringify(locations)}`);
  assert.ok(!locations.some(location => location.startsWith("§")), `another stage's section is not a source location: ${JSON.stringify(locations)}`);
  assert.ok(!locations.some(location => /\bC1\b/.test(location)), `a check number is not an equation: ${JSON.stringify(locations)}`);
  assert.ok(locations.indexOf("`pdf-text.txt` line 103") > locations.indexOf("main.tex lines 218–231"), "ordered by file, then line (the backticks are not part of the file name)");
  const markdown = sourceAppendixMarkdown(appendices);
  assert.ok(markdown.formulas.includes("The origin of G5 is unclear (C6)."), markdown.formulas);
  assert.ok(!/unclear\*\*/.test(markdown.formulas), "no stray bold marker");
});

test("M9: the reading renderer is v3 (v4 since M13a B0); F12: the delivery record's pdf field names the status file that stays current", async t => {
  assert.equal(READING_VERSION_RENDERER, "lightweight-reading-v19", "v19 preserves deployed reading typography, including bounded label/display layout; earlier link and layout fixes are retained");
  const h = await startHarness(t);
  const taskId = await deliverFirstStage(h, "# Reference Intake\n\nA body.\n");
  const delivery = await readJson<{ pdf: unknown }>(taskRoot(h, taskId), "stages/01-reference_intake/delivery.json");
  assert.deepEqual(delivery.pdf, { status: "pending", statusPath: "presentations/01-reference_intake/status.json" });
  const status = await readJson<{ status: string; attempts: { renderer: string }[] }>(taskRoot(h, taskId), "presentations/01-reference_intake/status.json");
  assert.equal(status.status, "available");
  assert.equal(status.attempts[0].renderer, "lightweight-reading-v19");
});
