// Reading-version defect 1 of the second real run (M12b, run-10; output/lightweight-impl/M12b/m12b-report.md, section 4; M13a
// B0, decisions D14 and D15):
//   1a  a table's data row whose first cell started with "[" (stage 19: "[lo, hi]") followed a \tabularnewline, which read the
//       bracket as its optional argument ("Missing number, treated as zero"): the stage had no PDF; a first cell starting with
//       "*" was read as its star and the * was lost without an error. Every data cell now starts with {} (header cells start
//       with \textbf and are not affected);
//   1b  a <br> in a table cell (stage 17) was printed as the text "<br>". In a table cell, outside code and mathematics, it is
//       now a line break (\newline{}; \linebreak{} in a centred or right-aligned column), in the table and in its row details;
//       a <br> at the start or end of a cell, or several in a row, make no empty line; elsewhere a <br> stays text. A cell of
//       several lines takes the width of its widest line. Part B review fix: a <br> inside a closed **strong**, *emphasised* or
//       [link](url) span stays text, as in code and mathematics (it cut the span in two, and both lines printed its markers).
// The reading renderer is lightweight-reading-v4. TeX level here; the real XeLaTeX pages are in v2/render.m12bReading.v2.ts.
// The bodies are constructed in the shapes of run-10's stages 17 and 19, not copied from them.
import assert from "node:assert/strict";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { renderMarkdownBody, tableCellLineBreak, tableCellLines } from "../../src/lightweight/render/markdown.js";
import { readingVersionTex, READING_VERSION_RENDERER } from "../../src/lightweight/render/readingVersion.js";
import { sourceAppendices } from "../../src/lightweight/render/sourceAppendix.js";
import { DIGEST_BODY } from "./helpers/sourceBodies.js";

const delivery = { incomplete: false, deliveredAt: "2026-10-03T00:00:00.000Z", definitionVersion: LIGHTWEIGHT_FLOW.version, files: [], manuscriptFiles: [],
  issuesAndRevisions: { givenSeparately: false } } as never;
/** The rows of the (single) longtable of a TeX text, after \endlastfoot, one per \tabularnewline. */
function dataRows(tex: string): string[] {
  const body = tex.slice(tex.indexOf("\\endlastfoot") + "\\endlastfoot".length, tex.indexOf("\\end{longtable}"));
  return body.split("\\tabularnewline").map(row => row.trim()).filter(Boolean);
}
/** The share (in thousandths) of each column of the first longtable. */
const shares = (tex: string) => [...tex.matchAll(/p\{\\dimexpr\(\\linewidth-\d+\\tabcolsep\)\*(\d+)\/1000\\relax\}/g)].map(match => Number(match[1]));

test("M12b defect 1a: every data cell starts with {}, so a first cell starting with [ or * is not read by the \\tabularnewline before it; header cells are unchanged", () => {
  const tex = renderMarkdownBody([
    "| Quantity | Fit A | Fit B |", "|---|---|---|", "| fit points | 9 / 8 | 21 / 11 |", "| [lo, hi] | [0.25, 0.75] | [0.5, 0.875] |",
    "| * = significant | *a* | plain |", "| [x] | | **bold** |", ""].join("\n"));
  const rows = dataRows(tex);
  assert.deepEqual(rows, ["{}fit points & {}9 / 8 & {}21 / 11", "{}[lo, hi] & {}[0.25, 0.75] & {}[0.5, 0.875]", "{}* = significant & {}\\emph{a} & {}plain",
    "{}[x] & {} & {}\\textbf{bold}"]);
  for (const row of rows) for (const cell of row.split(" & ")) assert.ok(cell.startsWith("{}"), `${cell} starts with {}`);
  // No row of the TeX starts with a bracket or a star right after the previous row's end.
  assert.doesNotMatch(tex, /\\tabularnewline\s*[[*]/);
  // The header rows (first head and repeated head) are bold, as before.
  assert.equal(tex.match(/\\textbf\{Quantity\} & \\textbf\{Fit A\} & \\textbf\{Fit B\} \\tabularnewline/g)?.length, 2);
  const bracketHeader = renderMarkdownBody("| [h] | * |\n| --- | --- |\n| 1 | 2 |\n");
  assert.ok(bracketHeader.includes("\\textbf{[h]} & \\textbf{*} \\tabularnewline"), bracketHeader);
});

test("M12b defect 1b: <br> in a table cell outside code and mathematics is a line break; at the start or end of a cell and in a row it makes no empty line; in code, mathematics and outside tables it stays text", () => {
  assert.deepEqual(tableCellLines("a<br>b<br/>c<BR />d<br />e<Br>f"), ["a", "b", "c", "d", "e", "f"]);
  assert.deepEqual(tableCellLines("<br>a <br><br> <BR/>b<br>"), ["a", "b"]);
  assert.deepEqual(tableCellLines("<br><br/>"), []);
  assert.deepEqual(tableCellLines("plain cell"), ["plain cell"]);
  assert.deepEqual(tableCellLines("`x<br>y` and $a<br>b$ and \\(c<br>d\\)<br>next"), ["`x<br>y` and $a<br>b$ and \\(c<br>d\\)", "next"]);
  // A span counts only when it is closed (as the inline renderer reads it); an escaped < is text.
  assert.deepEqual(tableCellLines("price $5<br>more"), ["price $5", "more"]);
  assert.deepEqual(tableCellLines("a\\<br>b"), ["a\\<br>b"]);
  const tex = renderMarkdownBody([
    "| Check | Input | Expected |", "| --- | --- | --- |",
    "| S1 | Three points:<br>• $d=(0.5,1.1)$<br>• the third changed | • lo = 0.475, hi = 0.4875<br>• fails<br>(by hand) |",
    "| S2 | <br>leading and trailing<br> | a<br><br>b |", "| S3 | `code<br>kept` | $x<br>y$ |", ""].join("\n"));
  const rows = dataRows(tex);
  // (A line that ends with an inline formula keeps the break the inline renderer allows after it.)
  assert.equal(rows[0], "{}S1 & {}Three points:\\newline{}• \\APSourceFitMath{\\textstyle}{d=(0.5,1.1)}\\allowbreak{}\\newline{}• the third changed & {}• lo = 0.475, hi = 0.4875\\newline{}• fails\\newline{}(by hand)");
  assert.equal(rows[1], "{}S2 & {}leading and trailing & {}a\\newline{}b");
  assert.ok(!`${rows[0]}${rows[1]}`.includes("<br>"), "no <br> is left outside code and mathematics");
  assert.ok(rows[2].startsWith("{}S3 & {}\\texttt{code<br>kept} & {}"), rows[2]);
  assert.equal(rows[2].match(/<br>/g)?.length, 2, `the <br> in code and in mathematics stay: ${rows[2]}`);
  // A header cell's lines are bold with the break inside.
  const header = renderMarkdownBody("| Value<br>(unit) | b |\n| --- | --- |\n| 1 | 2 |\n");
  assert.ok(header.includes("\\textbf{Value\\newline{}(unit)} & \\textbf{b} \\tabularnewline"), header);
  // In a centred or right-aligned column the break is \linebreak{}: \newline ends its line with \hfil, which pulled the line
  // off the column's alignment (measured; J2 of the part B handoff). {} after either keeps a next line's [ as written.
  assert.deepEqual((["left", "center", "right"] as const).map(tableCellLineBreak), ["\\newline{}", "\\linebreak{}", "\\linebreak{}"]);
  const aligned = renderMarkdownBody("| L | C | R |\n| :--- | :---: | ---: |\n| a<br>b | c<br>d | 1.5<br>[x] |\n");
  assert.equal(dataRows(aligned)[0], "{}a\\newline{}b & {}c\\linebreak{}d & {}1.5\\linebreak{}[x]");
  assert.ok(renderMarkdownBody("| C<br>(n) | R<br>(u) |\n| :---: | ---: |\n| 1 | 2 |\n").includes("\\textbf{C\\linebreak{}(n)} & \\textbf{R\\linebreak{}(u)} \\tabularnewline"));
  // Outside a table a <br> is text as written (decision D14: only table cells).
  const paragraph = renderMarkdownBody("A line<br>with a break written in HTML.\n\n- an item<br>too\n");
  assert.ok(paragraph.includes("A line<br>with a break written in HTML."), paragraph);
  assert.ok(paragraph.includes("an item<br>too"), paragraph);
  assert.ok(!paragraph.includes("\\newline"));
});

test("M12b defect 1b (part B review fix): a <br> inside a closed **strong**, *emphasised* or [link](url) span stays text, as in code and mathematics, so the span is not cut in two and no marker is printed; an unclosed marker, a * before a space and brackets that are not a link do not keep it", () => {
  assert.deepEqual(tableCellLines("**bold<br>still bold** then<br>next"), ["**bold<br>still bold** then", "next"]);
  assert.deepEqual(tableCellLines("*em<br>em* and [a<br>link](https://example.org/x)<br>after"), ["*em<br>em* and [a<br>link](https://example.org/x)", "after"]);
  assert.deepEqual(tableCellLines("a*b<br>c*d"), ["a*b<br>c*d"], "an emphasis the inline renderer sets: a*b<br>c*d is a\\emph{b<br>c}d");
  // As the inline renderer reads them: these are text, so the <br> after them cuts.
  assert.deepEqual(tableCellLines("**open<br>b"), ["**open", "b"]);
  assert.deepEqual(tableCellLines("2 * 3<br>4"), ["2 * 3", "4"]);
  assert.deepEqual(tableCellLines("\\*x<br>y*"), ["\\*x", "y*"], "an escaped * opens nothing");
  assert.deepEqual(tableCellLines("[not a link]<br>(x)"), ["[not a link]", "(x)"]);
  assert.deepEqual(tableCellLines("[ftp](ftp://x)<br>y"), ["[ftp](ftp://x)", "y"], "only an http or https address makes a link");
  // In the table: the spans are set whole (no ** or * printed), and the <br> between them is the line break.
  const tex = renderMarkdownBody("| A | B |\n| --- | --- |\n| **x<br>y** | [go<br>there](https://example.org/p)<br>*e<br>f* |\n");
  assert.equal(dataRows(tex)[0], "{}\\textbf{x<br>y} & {}go<br>there (\\texttt{https:\\allowbreak{}/\\allowbreak{}/\\allowbreak{}example.\\allowbreak{}org/\\allowbreak{}p})\\newline{}\\emph{e<br>f}");
  assert.ok(!dataRows(tex)[0].includes("*"), "no marker is printed");
});

test("M12b defect 1b: a cell of several lines is as wide as its widest line, not as all of them together", () => {
  const line = "w".repeat(24);
  const broken = renderMarkdownBody(`| a | b | c |\n| --- | --- | --- |\n| x | ${line}<br>${line}<br>${line} | ${"word ".repeat(6).trim()} |\n`);
  const single = renderMarkdownBody(`| a | b | c |\n| --- | --- | --- |\n| x | ${line} | ${"word ".repeat(6).trim()} |\n`);
  assert.deepEqual(shares(broken), shares(single), "three lines of 24 characters take the width of one");
  const joined = renderMarkdownBody(`| a | b | c |\n| --- | --- | --- |\n| x | ${line} ${line} ${line} | ${"word ".repeat(6).trim()} |\n`);
  assert.ok(shares(joined)[1] > shares(broken)[1], `the same text on one line is wider: ${shares(joined)} against ${shares(broken)}`);
});

test("M12b defect 1b: the row details of a verbose table break a cell's lines too, with no \\newline after a display formula (vertical mode)", () => {
  const tex = renderMarkdownBody([
    "| Item | Detail |", "| --- | --- |", `| [first]<br>second | ${"long text ".repeat(50).trim()}<br>more |`,
    "| * star | \\[ x = 1 \\]<br>after the display |", ""].join("\n"));
  assert.ok(tex.includes("Table rendered as row details"), "a verbose table is set as row details");
  assert.ok(tex.includes("\\textbf{Item}: [first]\\ifhmode\\newline\\fi{}second\\par"), tex);
  assert.ok(tex.includes(`\\textbf{Detail}: ${"long text ".repeat(50).trim()}\\ifhmode\\newline\\fi{}more\\par`));
  assert.ok(tex.includes("\\textbf{Item}: * star\\par"));
  assert.match(tex, /\\textbf\{Detail\}: \n\\par\\noindent\\APSourceFitMath\{\\displaystyle\}\{x = 1\}\\par\n\\ifhmode\\newline\\fi\{\}after the display\\par/);
  assert.ok(!tex.includes("<br>"));
});

test("M12b defect 1: the tables of a Source Digest body in the recommended structure (with its appendices) are set the same way; the renderer is lightweight-reading-v4", () => {
  const body = DIGEST_BODY.replace("## Claims made by the source", "## Claims made by the source\n\n| Item | Value |\n| --- | --- |\n| [lo, hi] | [1, 2]<br>(both ends) |\n| * = noted | yes |\n");
  assert.ok(sourceAppendices("source_resolution_digest", body), "the body keeps the recommended structure");
  const tex = readingVersionTex({ stageId: "source_resolution_digest", delivery, body, issues: null });
  assert.ok(tex.includes("{}[lo, hi] & {}[1, 2]\\newline{}(both ends) \\tabularnewline"), "the added table");
  assert.ok(tex.includes("{}* = noted & {}yes \\tabularnewline"));
  assert.ok(tex.includes("Appendix A: Source locations named in the body"), "the appendices are still made");
  assert.doesNotMatch(tex, /\\tabularnewline\s*[[*]/);
  assert.equal(READING_VERSION_RENDERER, "lightweight-reading-v19");
});
