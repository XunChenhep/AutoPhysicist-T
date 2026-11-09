import assert from "node:assert/strict";
import test from "node:test";
import { analyzeManuscriptAuthorFormat, indexManuscriptBibliography, MANUSCRIPT_AUTHOR_FORMAT_GUIDANCE,
  parseManuscriptAuthorBlocks, renderManuscriptAuthorProse } from "../src/v4/manuscriptAuthorFormat.js";
import { escapeManuscriptText, renderManuscriptArticle, V4_MANUSCRIPT_ARTICLE_VERSION } from "../src/v4/manuscriptArticlePresentation.js";

const table = String.raw`Table: Author-selected quantities and units [@source]
| Parameter | Value (m) | Note |
| :--- | ---: | :---: |
| $q$ | 1.2300 +/- 0.0040 | retained |
| $\|x\|$ | -0.00020 | a\|b |`;
function manuscript(text = table) {
  return { title: "Synthetic formatting fixture", abstract: "Synthetic only; relation $q=1$ [@source].",
    sections: [{ heading: "Saved results", text }], bibliography: [{ id: "source", citation: "Example source, literal retained entry (2020)." }],
    figureTableReferences: [{ id: "table-metadata", caption: "Table: a caption does not supply rows", locator: "/data", evidenceArtifactId: "private-source" }], limitations: [] };
}

test("authored pipe tables retain order, exact numeric spelling, units, escaped bars and source bytes", () => {
  const value = manuscript(`Before the table [@source].\n\n${table}\n\nAfter the table.`), before = JSON.stringify(value);
  const blocks = parseManuscriptAuthorBlocks(value.sections[0].text), parsed = blocks.find(block => block.kind === "table");
  assert.ok(parsed?.kind === "table");
  assert.deepEqual(parsed.headers, ["Parameter", "Value (m)", "Note"]);
  assert.deepEqual(parsed.rows, [["$q$", "1.2300 +/- 0.0040", "retained"], ["$|x|$", "-0.00020", "a|b"]]);
  assert.deepEqual(parsed.alignments, ["left", "right", "center"]);
  assert.equal(parsed.startLine, 3); assert.equal(value.sections[0].text.slice(parsed.startOffset, parsed.startOffset + parsed.text.length), parsed.text);
  const tex = renderManuscriptArticle(value).replaceAll("\\allowbreak{}", "");
  for (const text of ["Value (m)", "1.2300 +/- 0.0040", "-0.00020", "a|b", "\\(|x|\\)", "\\caption{Author-selected quantities and units \\cite{reference-1}}"])
    assert.ok(tex.includes(text), text);
  assert.equal(tex.match(/\\begin\{table\*\}/g)?.length, 1);
  assert.ok(tex.indexOf("Before the table") < tex.indexOf("\\begin{table*}"));
  assert.ok(tex.indexOf("\\end{table*}") < tex.indexOf("After the table"));
  assert.ok(!/\\(?:begin\{widetext\}|resizebox|tiny|scriptsize)/.test(tex));
  assert.equal(JSON.stringify(value), before);
  assert.equal(V4_MANUSCRIPT_ARTICLE_VERSION, "manuscript-prd-revtex-v2");
  assert.ok(JSON.stringify(MANUSCRIPT_AUTHOR_FORMAT_GUIDANCE).includes("[@"));
});

test("malformed, excessive and unsafe table blocks remain complete escaped literal text", () => {
  const oversized = ["| A | B |", "| --- | --- |", ...Array.from({ length: 13 }, (_, index) => `| ${index}.000 | retained |`)].join("\n");
  const variants = [
    "| A | B |\n| --- | --- |\n| only one |",
    "| A | B |\n| -- | --- |\n| 1 | 2 |",
    String.raw`| A | B |
| --- | --- |
| $|x|$ | 2 |`,
    oversized,
    `| A | B |\n| --- | --- |\n| ${"x".repeat(181)} | 2 |`,
    `Table: ${"long".repeat(76)}\n| A | B |\n| --- | --- |\n| 1 | 2 |`,
    "| A | B | C | D | E | F | G |\n| --- | --- | --- | --- | --- | --- | --- |\n| 1 | 2 | 3 | 4 | 5 | 6 | 7 |",
    String.raw`| A | B |
| --- | --- |
| $$q=1$$ | 2 |`,
    "| A | B |\n| --- | --- |\n| $WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW$ | 2 |",
    String.raw`| A | B |
| --- | --- |
| \input{secret} [@source] \|preserved\| | missing | extra |`,
  ];
  for (const raw of variants) {
    const value = manuscript(raw), before = JSON.stringify(value), analysis = analyzeManuscriptAuthorFormat(value);
    const tex = renderManuscriptArticle(value);
    assert.equal(analysis.recognizedTableCount, 0, raw); assert.equal(analysis.unsupportedTableBlocks.length, 1, raw);
    assert.ok(tex.includes(escapeManuscriptText(raw)), raw);
    assert.ok(!tex.includes("\\begin{table*}")); assert.ok(!tex.includes("\\input{"));
    assert.equal(JSON.stringify(value), before);
  }
});

test("height bounds preserve large textual tables as literal without tiny typography", () => {
  const raw = ["| A | B |", "| --- | --- |", ...Array.from({ length: 12 }, () => `| ${"word ".repeat(25).trim()} | retained |`)].join("\n");
  const analysis = analyzeManuscriptAuthorFormat(manuscript(raw));
  assert.equal(analysis.recognizedTableCount, 0); assert.match(analysis.unsupportedTableBlocks[0].reason, /height/);
});

test("table metadata, JSON, ordinary bars and fenced examples never supply table bodies", () => {
  for (const text of ["The figure caption provides no authored cells.", '{ "rows": [[1, 2]] }', "ordinary | prose",
    `\`\`\`markdown\n${table}\n\`\`\``, `Before with no blank separator.\n${table}`]) {
    const value = manuscript(text), tex = renderManuscriptArticle(value);
    assert.equal(analyzeManuscriptAuthorFormat(value).recognizedTableCount, 0); assert.ok(!tex.includes("\\begin{table*}"));
    assert.ok(tex.includes("a caption does not supply rows"));
  }
});

test("explicit citations use exact unique bibliography IDs and inert generated labels", () => {
  const attack = String.raw`source}\input{secret}%`, value = manuscript(`Known [@source]. Unknown [@absent]. Duplicate [@twice]. Safe ID [@${attack}].`);
  value.bibliography.push({ id: "twice", citation: "First ambiguous entry." }, { id: "twice", citation: "Second ambiguous entry." },
    { id: attack, citation: String.raw`\write18{inert} source text.` });
  const before = JSON.stringify(value), analysis = analyzeManuscriptAuthorFormat(value), tex = renderManuscriptArticle(value);
  assert.deepEqual(analysis.duplicateBibliographyIds, ["twice"]);
  assert.deepEqual(analysis.unresolvedCitationIds, ["absent", "twice"]);
  assert.ok(tex.includes("Known \\cite{reference-1}")); assert.ok(tex.includes("Safe ID \\cite{reference-4}"));
  assert.ok(tex.includes("Unknown [@absent]")); assert.ok(tex.includes("Duplicate [@twice]"));
  assert.ok(!tex.includes("\\input{")); assert.ok(!tex.includes("\\write18{"));
  assert.equal(tex.match(/\\bibitem\{/g)?.length, 4);
  assert.equal(JSON.stringify(value), before);
  for (const occurrence of analysis.citationOccurrences.filter(item => item.path === "/sections/0/text"))
    assert.equal(value.sections[0].text.slice(occurrence.offset, occurrence.offset + occurrence.id.length + 3), `[@${occurrence.id}]`);
});

test("citation syntax inside math, escaped tokens and literal fallback blocks never becomes a citation", () => {
  const text = String.raw`$[@source]$ \([@source]\) \[@source] [@source]`;
  const bibliography = indexManuscriptBibliography(manuscript().bibliography);
  const rendered = renderManuscriptAuthorProse(text, escapeManuscriptText, bibliography);
  assert.equal(rendered.match(/\\cite\{reference-1\}/g)?.length, 1);
  const value = manuscript("| A | B |\n| --- | --- |\n| [@absent] | 2 | extra |");
  assert.deepEqual(analyzeManuscriptAuthorFormat(value).unresolvedCitationIds, []);
  assert.ok(renderManuscriptArticle(value).includes("[@absent]"));
});

test("unsafe cell TeX is escaped and non-long title/heading/caption arguments flatten newlines", () => {
  const value = manuscript(String.raw`Table: Inert cells
| A | B |
| --- | --- |
| \input{secret} & % _ # | $q=2$ |`);
  value.title = "Saved\ntitle"; value.sections[0].heading = "Saved\r\nheading";
  const tex = renderManuscriptArticle(value).replaceAll("\\allowbreak{}", "");
  assert.ok(tex.includes("\\title{Saved title}")); assert.ok(tex.includes("\\section{Saved heading}"));
  assert.ok(tex.includes("\\textbackslash{}input\\{secret\\} \\& \\% \\_ \\#"));
  assert.ok(tex.includes("\\(q=2\\)")); assert.ok(!tex.includes("\\input{"));
});

test("only an explicit unique table ID binds an existing recorded reference to an authored body", () => {
  const bound = table.replace("Table:", "Table [table-metadata]:"), value = manuscript(bound);
  assert.deepEqual(analyzeManuscriptAuthorFormat(value).renderedTableReferenceIds, ["table-metadata"]);
  assert.ok(!renderManuscriptArticle(value).includes("Referenced material not embedded"));
  for (const text of [table, table.replace("Table:", "Table [missing]:"), `${bound}\n\n${bound}`,
    `${bound}\n\nTable [table-metadata]: malformed duplicate\n| A | B |\n| --- | --- |\n| only one |`]) {
    const variant = manuscript(text), analysis = analyzeManuscriptAuthorFormat(variant);
    assert.deepEqual(analysis.renderedTableReferenceIds, []);
    assert.ok(renderManuscriptArticle(variant).includes("Referenced material not embedded"));
  }
  const duplicateMetadata = manuscript(bound); duplicateMetadata.figureTableReferences.push({ ...duplicateMetadata.figureTableReferences[0] });
  const analysis = analyzeManuscriptAuthorFormat(duplicateMetadata);
  assert.deepEqual(analysis.renderedTableReferenceIds, []);
  assert.deepEqual(analysis.duplicateTableReferenceIds, ["table-metadata"]);
  assert.deepEqual(analysis.unresolvedTableReferenceIds, ["table-metadata"]);
});
