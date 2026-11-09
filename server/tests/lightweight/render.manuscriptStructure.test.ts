// Neutral presentation fixtures only. No scientific task or model.
import assert from "node:assert/strict";
import test from "node:test";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { LIGHTWEIGHT_DIFFERENCES, manuscriptArticleTex, markdownManuscriptTex, NO_DIFFERENCES, parseManuscriptBlocks } from "../../src/lightweight/render/manuscript/article.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";

test("authored parent headings with only children survive, including several consecutive empty headings", () => {
  const input = "# Neutral title\n\n## Abstract\n\n## Parent\n\n### First child\n\nText.\n\n## Second parent\n\n### Second child\n\nText.\n\n## Empty authored heading\n";
  const parsed = manuscriptFromMarkdown(input);
  assert.deepEqual(parsed.sections.map(item => [item.heading, item.level]), [
    ["Parent", 1], ["First child", 2], ["Second parent", 1], ["Second child", 2], ["Empty authored heading", 1],
  ]);
  assert.equal(parsed.abstract, "");
  const tex = markdownManuscriptTex(input);
  assert.ok(tex.indexOf("\\section{Parent}") < tex.indexOf("\\subsection{First child}"));
  assert.ok(tex.indexOf("\\section{Second parent}") < tex.indexOf("\\subsection{Second child}"));
  assert.equal(input.includes("## Parent"), true, "input is not edited");
});

test("qualified bibliography headings require explicit entries and preserve access notes as authored prose", () => {
  for (const heading of ["References and access qualifications", "Bibliography with access notes", "References: access notes", "参考文献：访问说明", "References (access notes)"]) {
    const source = `# Neutral title\n\n## ${heading}\n\nAcquisition is not scientific support.\n\n[1] Neutral first reference.\n[2] Neutral second reference.\n\nAfterword is not a third reference.\n\n## Appendix\n\nUnrelated prose.`;
    const parsed = manuscriptFromMarkdown(source);
    assert.deepEqual(parsed.bibliography, [{ id: "1", citation: "Neutral first reference." }, { id: "2", citation: "Neutral second reference." }], heading);
    assert.deepEqual(parsed.sections, [{ heading, text: "Acquisition is not scientific support.\n\nAfterword is not a third reference.", level: 1, referenceNotes: true }, { heading: "Appendix", text: "Unrelated prose.", level: 1 }]);
    const tex = markdownManuscriptTex(source);
    assert.equal(tex.match(/\\bibitem\{/g)?.length, 2);
    assert.ok(tex.includes("Acquisition is not scientific support.") && tex.includes("Afterword is not a third reference."));
    assert.ok(!tex.includes("\\bibitem{reference-3}"));
  }
});

test("qualified bibliography does not mine fenced labels, unrelated headings or unlabelled prose", () => {
  for (const source of [
    "## Reference implementation\n\n[1] Example.",
    "## References implementation\n\n[1] Example.",
    "## References and methods\n\nNo labelled list; arXiv:2101.00001 is prose.",
    "## References (notes)\n\n- An unlabelled note.",
    "## References and notes\n\n~~~example\n[1] Literal example.\n~~\n[2] Still literal.\n~~~",
    "## References and notes\n\n````example\n[1] Literal example.\n```\n[2] Still literal.\n````",
    "## References and notes\n",
  ]) {
    const parsed = manuscriptFromMarkdown(`# Neutral title\n\n${source}`);
    assert.deepEqual(parsed.bibliography, [], source);
    assert.equal(parsed.sections.length, 1, "unrecognized or empty qualified heading stays authored");
  }
  const mixed = manuscriptFromMarkdown("# T\n\n## References and notes\n\n~~~example\n[1] Literal note.\n~~~\n\n[actual] Actual reference.\n\n### Further notes\n[2] Not part of the reference block.");
  assert.deepEqual(mixed.bibliography, [{ id: "actual", citation: "Actual reference." }]);
  assert.ok(mixed.sections[0].text.includes("[1] Literal note.") && mixed.sections[1].text.includes("[2] Not part"));
  const adjacent = manuscriptFromMarkdown("# T\n\n## References and notes\n\n[1] Actual reference.\n~~~example\n[2] Literal example.\n~~~\nUnlabelled access note.");
  assert.deepEqual(adjacent.bibliography, [{ id: "1", citation: "Actual reference." }]);
  assert.equal(adjacent.sections[0].text, "~~~example\n[2] Literal example.\n~~~\nUnlabelled access note.");
});

test("qualified bibliography preserves wrapped text; exact numbered headings keep explanatory prose outside the bibliography", () => {
  const parsed = manuscriptFromMarkdown("# T\n\n## Bibliography: notes\n\n1. First reference\n   continued on the next line.\n2) Second reference.\n\nUnlabelled postscript.");
  assert.deepEqual(parsed.bibliography, [{ id: "reference-1", citation: "First reference\n   continued on the next line." }, { id: "reference-2", citation: "Second reference." }]);
  assert.equal(parsed.sections[0].text, "Unlabelled postscript.");
  const exact = manuscriptFromMarkdown("# T\n\n## References\n\nUnlabelled introductory note.\n\n[2] Labelled reference.");
  assert.deepEqual(exact.bibliography, [{ id: "2", citation: "Labelled reference.", displayLabel: "2" }]);
  assert.deepEqual(exact.sections, [{ heading: "References", text: "Unlabelled introductory note.", level: 1, referenceNotes: true }]);
});

const table = String.raw`| Panels | $\Delta q$ | Output |
|---:|---:|---|
| 64 | $0.12345678901234567$ | working/neutral_64.json |
| 128 | $0.12345678901234569$ | working/neutral_128.json |`;

test("bounded cell renderer measures precision math instead of demoting a valid table by a character estimate", () => {
  assert.equal(parseManuscriptBlocks(table, true, true)[0].kind, "literal", "existing non-bounded mode stays unchanged");
  const block = parseManuscriptBlocks(table, true, true, true)[0];
  assert.equal(block.kind, "table");
  assert.equal(block.text, table);
  const value = { title: "Neutral title", abstract: "", sections: [{ heading: "Table", text: table }], bibliography: [] };
  const tex = manuscriptArticleTex(value, [], [], LIGHTWEIGHT_DIFFERENCES);
  assert.match(tex, /\\begin\{table\}/);
  assert.match(tex, /\\APManuscriptCellMath\{0\.12345678901234567\}/);
  assert.match(tex, /0\.95\\linewidth/, "real width is measured within the p column without creating another float");
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value, [], []));
});

test("bounded tables still reject malformed structure and display cells, and cannot execute arbitrary cell commands", () => {
  for (const text of ["| a | b |\n| -- | --- |\n| x | y |", "| a | b |\n| --- | --- |\n| x | y | z |", String.raw`| a | b |
| --- | --- |
| x | $$x=y$$ |`]) assert.equal(parseManuscriptBlocks(text, true, true, true)[0].kind, "literal");
  const source = String.raw`| a | b |
| --- | --- |
| x | $\input{secret}$ |`;
  const tex = markdownManuscriptTex(`# Neutral title\n\n## Cells\n\n${source}`);
  assert.ok(!tex.includes("\\input{secret}"));
  assert.ok(tex.includes("\\textbackslash{}"));
});

test("complete explicit inline mathematics keeps unescaped pipes inside its table cell", () => {
  const source = [
    "| Quantity | Threshold |",
    "|---|---:|",
    "| \\(|a_{\\mathrm{UV}}-1|\\) | $10^{-3}$ |",
    "| \\(\\|b|\\) | 2 |",
  ].join("\n");
  const repaired = parseManuscriptBlocks(source, true, true, true, true, true, true)[0];
  assert.equal(repaired.kind, "table");
  assert.equal(repaired.text, source);
  assert.deepEqual(repaired.rows, [["\\(|a_{\\mathrm{UV}}-1|\\)", "$10^{-3}$"], ["\\(|b|\\)", "2"]]);

  const escaped = source.replace("|a_{\\mathrm{UV}}-1|", "\\|a_{\\mathrm{UV}}-1\\|").replace("\\|b|", "\\|b\\|");
  const historical = parseManuscriptBlocks(escaped, true, true, true, true, true)[0];
  assert.equal(historical.kind, "table");
  assert.deepEqual(repaired.rows, historical.rows);
  assert.equal(parseManuscriptBlocks(source, true, true, true, true, true)[0].kind, "literal");

  const render = (grid: string) => markdownManuscriptTex("# Neutral article\n\n## Controls\n\n" + grid);
  const tex = render(source);
  assert.match(tex, /\\begin\{table\}/);
  assert.match(tex, /\\APManuscriptCellMath\{\|a_\{\\mathrm\{UV\}\}-1\|\}/);
  assert.equal(tex, render(escaped));

  const article = { title: "Neutral article", abstract: "", bibliography: [],
    sections: [{ heading: "Controls", text: "Table [bounds]: Neutral bounds\n" + source }],
    figureTableReferences: [{ id: "bounds", caption: "Neutral bounds" }] };
  const bound = manuscriptArticleTex(article);
  assert.match(bound, /\\caption\{Neutral bounds\}/);
  assert.doesNotMatch(bound, /Referenced material not embedded/);
});

test("math-pipe recovery preserves existing grid boundaries and leaves ambiguous or malformed rows literal", () => {
  const parse = (row: string, optIn = true) => parseManuscriptBlocks("| Quantity | Value |\n|---|---|\n" + row, true, true, true, true, true, optIn)[0];
  const alreadyTwoCells = "| \\(left | right\\) |";
  assert.deepEqual(parse(alreadyTwoCells), parse(alreadyTwoCells, false));
  const escapedDollarMath = "| $\\|x\\|$ | threshold |";
  assert.equal(parse(escapedDollarMath).kind, "table");
  assert.deepEqual(parse(escapedDollarMath), parse(escapedDollarMath, false));

  for (const row of [
    "| \\(|x| | threshold |",
    "| \\(\\(|x|\\)\\) | threshold |",
    "| \\[|x|\\] | threshold |",
    "| $$|x|$$ | threshold |",
    "| $|x|$ | threshold |",
    "| $1 | $2 | threshold |",
    "|$5|$|threshold|",
    "|$5|$ per hour|threshold|",
    "| \\(|x|\\) | threshold | extra |",
    "| `\\(|x|\\)` | threshold |",
    "| \\\\(|x|\\\\) | threshold |",
  ]) {
    const block = parse(row);
    assert.equal(block.kind, "literal", row);
    assert.ok(block.text.endsWith(row), row);
  }

  const paddedRow = "| " + " ".repeat(4_000) + "\\(|x|\\) | threshold |";
  const padded = parse(paddedRow);
  assert.equal(padded.kind, "literal");
  assert.ok(padded.text.endsWith(paddedRow));
});
