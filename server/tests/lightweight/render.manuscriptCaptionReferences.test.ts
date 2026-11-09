// Generic presentation/data preservation only. No scientific execution or external task fixture.
import assert from "node:assert/strict";
import test from "node:test";
import { manuscriptArticleTex, markdownManuscriptPresentation, parseManuscriptBlocks, LIGHTWEIGHT_DIFFERENCES, NO_DIFFERENCES } from "../../src/lightweight/render/manuscript/article.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";

const grid = "| Quantity | Value |\n|---|---:|\n| retained | 0.1234 |";
const blocks = (text: string) => parseManuscriptBlocks(text, true, true, true, true, true);
for (const length of [301, 385, 4000]) test(`bounded ${length}-character caption retains its complete grid in existing longtable`, () => {
  const caption = "C".repeat(length), source = `Table 7. ${caption}\n\n${grid}`, parsed = blocks(source);
  assert.equal(parsed.length, 1);const block = parsed[0];assert.equal(block.kind, "table");
  if (block.kind !== "table") return;
  assert.equal(block.caption, caption);assert.equal(block.captionLabel, "7");assert.equal(block.long, true);
  assert.deepEqual(block.headers, ["Quantity", "Value"]);assert.deepEqual(block.rows, [["retained", "0.1234"]]);
  const value = manuscriptFromMarkdown(`# T\n\n## Results\n\n${source}`),tex = manuscriptArticleTex(value);
  assert.ok(tex.includes("\\begin{longtable}") && tex.replaceAll("\\allowbreak{}", "").includes(caption));assert.equal((tex.match(/0\.1234/g) ?? []).length, 1);
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value, [], []));
  assert.equal(parseManuscriptBlocks(`Table: ${caption}\n${grid}`, false)[0].kind, "literal", "historical 300-character limit unchanged");
});
test("long-caption mode retains hard bounds, width/cell and malformed-grid guards", () => {
  for (const source of [`Table 1. ${"C".repeat(4001)}\n\n${grid}`,
    `Table 1. ${"C".repeat(301)}\n\n| A | B |\n|---|---|\n| ${"x".repeat(181)} | y |`,
    `Table 1. ${"C".repeat(301)}\n\n| A | B |\n|--|---|\n| x | y |`,
    `Table 1. ${"C".repeat(301)}\n\n| A | B |\n|---|---|\n| x | $$y$$ |`,
    `Table 1. ${"C".repeat(301)}\n\n| A | B |\n|---|---|\n| x | y | z |`]) {
    assert.ok(blocks(source).some(block => block.kind === "literal"));
    const tex = manuscriptArticleTex(manuscriptFromMarkdown(`# T\n\n## Results\n\n${source}`));assert.ok(!tex.includes("\\begin{longtable}"));
  }
});
test("caption ambiguity remains complete prose without guessing an attachment", () => {
  const source = `Table 1. First.\n\n${grid}\n\nTable 2. Second.`, parsed = blocks(source);
  assert.ok(!parsed.some(block => block.kind === "table" && block.caption));
  assert.ok(parsed.map(block => block.text).join("\n").includes("Table 1. First.") && parsed.map(block => block.text).join("\n").includes("Table 2. Second."));
});
test("single-column manuscripts compact up to eight columns and report a larger grid without losing its text", () => {
  const source = (count: number) => {
    const row = (cells: string[]) => "| " + cells.join(" | ") + " |";
    return ["# T", "", "## Results", "", "Table 2. A bounded grid.", "",
      row(Array.from({ length: count }, (_, index) => "Column " + (index + 1))),
      row(Array<string>(count).fill("---")),
      row(Array.from({ length: count }, (_, index) => "Value " + (index + 1)))].join("\n");
  };
  const bounded = markdownManuscriptPresentation(source(8));
  assert.match(bounded.tex, /\\begin\{tabular\}/);
  assert.match(bounded.tex, /Value 8/);
  assert.deepEqual(bounded.warnings, []);
  const beyond = markdownManuscriptPresentation(source(9));
  assert.doesNotMatch(beyond.tex, /\\begin\{tabular\}/);
  assert.match(beyond.tex, /Value 9/);
  assert.ok(beyond.warnings.some(warning => warning.includes("supported column count")));
});
test("embedded figures suppress only the caption ordinal already printed by REVTeX", () => {
  const value = manuscriptFromMarkdown("# T\n\n## Results\n\nThe recorded comparison.");
  const figures = ["Figure 9. Unembedded.", "Figure 1. First curve.", "Fig. 2: Second curve.",
    "Figure 8. Retained authored ordinal.", "Figure 4.5 remains literal."].map((caption, index) => ({
    referenceId: "figure-" + index, caption, status: index ? "embedded" : "not_embedded",
    fileName: index ? "figure-" + String(index).repeat(64) + ".png" : null,
  }));
  const saved = JSON.stringify(figures);
  const tex = manuscriptArticleTex(value, [], figures);
  assert.deepEqual(tex.split("\n").filter(line => line.startsWith("\\caption{")), [
    "\\caption{First curve.}", "\\caption{Second curve.}",
    "\\caption{Figure 8. Retained authored ordinal.}", "\\caption{Figure 4.5 remains literal.}",
  ]);
  assert.equal(JSON.stringify(figures), saved);
  assert.ok(manuscriptArticleTex(value, [], figures, NO_DIFFERENCES).includes("\\caption{Figure 1. First curve.}"));
});
test("single authored References heading and complete intro remain beside all entries before appendices", () => {
  const intro = "These entries retain their original evidence qualifications.",source = `# T\n\n## Body\nMain.\n\n## References\n\n${intro}\n\n[1] First retained reference.\n\n[2] Second retained reference.\n\n## Appendix A. Detail\nAppendix text.`;
  const value = manuscriptFromMarkdown(source),tex = manuscriptArticleTex(value);
  assert.deepEqual(value.bibliographyPlacement, { sectionIndex: 1, heading: "References" });assert.equal(value.bibliography.length, 2);
  const heading = tex.indexOf("\\section*{References}"),note = tex.indexOf(intro),first = tex.indexOf("\\bibitem{reference-1}"),last = tex.indexOf("\\bibitem{reference-2}"),appendix = tex.indexOf("\\section*{Appendix A. Detail}");
  assert.ok(heading < note && note < first && first < last && last < appendix);
  assert.equal((tex.match(/\\section\*\{References\}/g) ?? []).length, 1);assert.equal((tex.match(/\\begin\{thebibliography\}/g) ?? []).length, 1);
  assert.ok(tex.includes("\\let\\bibsection\\relax"));assert.equal((tex.match(/These entries retain/g) ?? []).length, 1);
  const historical = manuscriptArticleTex(value, [], [], NO_DIFFERENCES);assert.equal(historical, renderManuscriptArticle(value, [], []));
  assert.ok(historical.indexOf("\\bibitem{reference-1}") > historical.indexOf("Appendix A. Detail"), "all-off placement unchanged");
});
test("a reference block without intro retains its authored position and one normal bibliography heading", () => {
  const value = manuscriptFromMarkdown("# T\n\n## Body\nMain.\n\n## Bibliography\n\n[1] First.\n\n## Appendix A. Tail\nTail."),tex = manuscriptArticleTex(value);
  assert.ok(tex.indexOf("\\bibitem{reference-1}") < tex.indexOf("\\section*{Appendix A. Tail}"));
  assert.ok(tex.includes("\\renewcommand{\\refname}{Bibliography}"));assert.ok(!tex.includes("\\section*{Bibliography}"));
  assert.ok(tex.includes("\\renewcommand{\\bibsection}{\\section*{\\refname}}"));
});
test("multiple reference blocks keep every entry and note without choosing one authored position", () => {
  const value = manuscriptFromMarkdown("# T\n\n## References\nFirst note.\n\n[1] First.\n\n## Appendix A. Mid\nMid.\n\n## Bibliography\nSecond note.\n\n[2] Second."),diagnostics = { literalFallbacks: 0, inlineLayoutFallbacks: 0, unclosedDelimiters: 0 };
  assert.equal(value.bibliographyPlacement, undefined);assert.equal(value.bibliography.length, 2);
  const tex = manuscriptArticleTex(value, [], [], LIGHTWEIGHT_DIFFERENCES, diagnostics);
  assert.ok(tex.includes("First note.") && tex.includes("Second note.") && tex.includes("First.") && tex.includes("Second."));
  assert.equal((tex.match(/\\bibitem/g) ?? []).length, 2);
  assert.ok(tex.includes("\\renewcommand{\\refname}{References}"));
  assert.ok(tex.includes("\\renewcommand{\\bibsection}{\\section*{\\refname}}"));
  assert.ok("presentationWarnings" in diagnostics && String(diagnostics.presentationWarnings).includes("Ambiguous authored reference position"));
});
test("invalid or mismatched reference placement is a bounded diagnostic, never executable TeX or text loss", () => {
  const value = manuscriptFromMarkdown("# T\n\n## References\nKeep this note.\n\n[1] Keep this entry.\n\n## Appendix A. Tail\nKeep tail.");
  for (const supplied of [{ sectionIndex: 999, heading: "References" }, { sectionIndex: 1, heading: "References" }, { sectionIndex: 0, heading: "References\\input{secret}" }]) {
    const diagnostics = { literalFallbacks: 0, inlineLayoutFallbacks: 0, unclosedDelimiters: 0 },tex = manuscriptArticleTex({ ...value, bibliographyPlacement: supplied }, [], [], LIGHTWEIGHT_DIFFERENCES, diagnostics);
    assert.ok(tex.includes("Keep this note.") && tex.includes("Keep this entry.") && tex.includes("Keep tail."));assert.ok(!tex.includes("\\input{secret}"));
    assert.ok("presentationWarnings" in diagnostics);
  }
});
test("an authored qualified reference heading is escaped in its local bibliography title", () => {
  const value = manuscriptFromMarkdown("# T\n\n## References: \\input{secret}\n\n[1] Authored entry.\n\n## Appendix A. Tail\nTail."),tex = manuscriptArticleTex(value);
  assert.ok(tex.includes("\\textbackslash{}input\\{secret\\}") && !tex.includes("\\input{secret}"));
  assert.ok(tex.indexOf("\\bibitem{reference-1}") < tex.indexOf("\\section*{Appendix A. Tail}"));
});
