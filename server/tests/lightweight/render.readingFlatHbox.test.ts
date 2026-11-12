// Neutral typography/transport regressions; no historical scientific file is modified.
import assert from "node:assert/strict";
import test from "node:test";
import { renderMarkdownBody } from "../../src/lightweight/render/markdown.js";
import { safeReadingMathPreview, READING_MATH_MAX_CHARS, type ReadingMathOptions } from "../../src/lightweight/render/readingMath.js";
import { readingVersionTex, READING_VERSION_RENDERER } from "../../src/lightweight/render/readingVersion.js";
import { markdownManuscriptTex } from "../../src/lightweight/render/manuscript/article.js";
import { safeManuscriptMathPreview } from "../../src/services/sourceAuthorityLatexRenderer.js";

const enabled: ReadingMathOptions = { flatHbox: true };
const delivery = { incomplete: false, deliveredAt: "2026-01-02T00:00:00.000Z", definitionVersion: "synthetic", files: [], manuscriptFiles: [],
  issuesAndRevisions: { givenSeparately: false, path: null } };
const reading = (body: string) => readingVersionTex({ stageId: "literature_survey", delivery, body, issues: null });
const math = String.raw`\left.\frac{\partial^2 q}{\partial t^2}\right|_r=0,\quad\hbox{at a local extremum}\tag{K4}`;

for (const [open, close] of [["\\[", "\\]"], ["$$", "$$"], ["\\(", "\\)"], ["$", "$"]]) {
  test(`flat grouped reading hbox keeps a complete neutral expression in ${open}`, () => {
    const value = open === "\\[" || open === "$$" ? math : String.raw`q=\hbox{bounded response}`;
    const body = `Before ${open}${value}${close}. After.`, original = Buffer.from(JSON.stringify({ body, delivery }));
    assert.equal(safeReadingMathPreview(value, enabled), value);
    const tex = reading(body);
    assert.ok(tex.includes(value), "entire formula, authored wrapper and tag survive");
    assert.ok(!tex.includes(String.raw`\textbackslash{}hbox`));
    assert.deepEqual(Buffer.from(JSON.stringify({ body, delivery })), original);
  });
}

test("the new reading version opts in while shared, ordinary Markdown and manuscript defaults stay closed", () => {
  assert.equal(READING_VERSION_RENDERER, "lightweight-reading-v19");
  const value = String.raw`q=\hbox{bounded response}`, source = `\\(${value}\\)`;
  assert.equal(safeManuscriptMathPreview(value), undefined);
  assert.equal(safeReadingMathPreview(value), undefined);
  const old = renderMarkdownBody(source), manuscript = markdownManuscriptTex(`# Neutral title\n\n## Section\n\n${source}`, []).replaceAll("\\allowbreak{}", "");
  for (const value of [false, undefined, null, "true", 1, 0, {}, []]) {
    assert.equal(safeReadingMathPreview(String.raw`q=\hbox{bounded response}`, { flatHbox: value as boolean }), undefined);
    assert.equal(renderMarkdownBody(source, { flatHbox: value as boolean }), old);
  }
  assert.ok(manuscript.includes(String.raw`\textbackslash{}hbox`));
  assert.ok(!manuscript.includes(value), "the reading-only live wrapper cannot leak into manuscript math");
  assert.ok(old.includes(String.raw`\textbackslash{}hbox`));
});

test("ordered aliases restore multiple original hbox, mbox and text controls exactly", () => {
  const value = String.raw`\mbox{first}+\hbox{second}+\text{third}+\hbox{fourth}+\mbox{fifth}+\boxed{\boldsymbol x},\quad p\not= q,\quad a\iff b+\hspace{2pt}c`;
  const options: ReadingMathOptions = { flatHbox: true, boldsymbol: true, relationSymbols: true, probabilityAndBoxes: true, negatedRelations: true, horizontalSpacing: true };
  assert.equal(safeReadingMathPreview(value, options), value);
  assert.ok(reading(`\\[${value}\\]`).includes(`{${value}}`));
});

test("flat text boxes support the existing complete-control whitespace policy", () => {
  for (const gap of ["", " ", "\t", "\n", " \t\n "]) {
    const value = `q=\\hbox${gap}{two words}`;
    const historical = safeManuscriptMathPreview(value.replace("\\hbox", "\\mbox"));
    assert.ok(historical);
    assert.equal(safeReadingMathPreview(value, enabled), historical.replace("\\mbox", "\\hbox"));
  }
});

for (const value of [
  String.raw`q=\hbox to 2em{x}`, String.raw`q=\hbox spread 1em{x}`, String.raw`q=\hbox x`,
  String.raw`q=\hbox`, String.raw`q=\hbox[option]{x}`, String.raw`q=\hbox{x`, String.raw`q=\hbox{x}}`,
  String.raw`q=\hbox{{x}}`, String.raw`q=\hbox{a{b}}`, String.raw`q=\hbox{\frac{1}{2}}`,
  String.raw`q=\hbox{\input{payload}}`, String.raw`q=\hbox{x}\input{payload}`,
  String.raw`q=\hbox{x% comment}`, String.raw`q=\hbox{x#1}`, String.raw`q=\hbox{$x$}`,
  String.raw`q=\hbox{x^2}`, String.raw`q=\hbox{x_2}`, String.raw`q=\hbox{x&y}`, String.raw`q=\hbox{x~y}`,
  String.raw`q=\hbox{café}`, String.raw`q=\hbox{a–b}`, String.raw`q=\hbox@hidden{x}`,
  String.raw`q=\hboxer{x}`, String.raw`q=\Hbox{x}`, String.raw`\frac{\hbox{x}}`,
  String.raw`\left[\hbox{x}`, String.raw`\left\hbox{x}\right]`,
]) {
  test(`unsupported hbox keeps a complete literal expression: ${value}`, () => {
    assert.equal(safeReadingMathPreview(value, enabled), undefined);
    assert.equal(renderMarkdownBody(`\\[${value}\\]`, enabled), renderMarkdownBody(`\\[${value}\\]`), "no safe prefix is silently extracted");
  });
}

test("escaped controls, code and malformed delimiters never gain a live box", () => {
  for (const body of [String.raw`\\hbox{plain}`, String.raw`\begin{matrix}a\\hbox{plain}\end{matrix}`]) {
    assert.equal(safeReadingMathPreview(body, enabled), safeManuscriptMathPreview(body), "paired control symbols remain exact");
  }
  for (const body of ["`\\hbox{plain}`", "```tex\n\\[q=\\hbox{plain}\\]\n```", String.raw`unfinished \(q=\hbox{plain}`, String.raw`plain (q\) and (widehat\chi_2)`]) {
    assert.equal(renderMarkdownBody(body, enabled), renderMarkdownBody(body), "do not guess missing syntax or reinterpret literal code");
  }
});

test("original input size is charged before any alias or whitespace conversion", () => {
  assert.equal(safeReadingMathPreview(`\\hbox{${"x".repeat(READING_MATH_MAX_CHARS)}}`, enabled), undefined);
});
