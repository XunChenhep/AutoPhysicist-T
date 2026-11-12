// Neutral reading-only presentation regressions. No saved task, compiler,
// renderer queue, provider, API or scientific program is invoked.
import assert from "node:assert/strict";
import test from "node:test";
import { renderMarkdownBody, literalText } from "../../src/lightweight/render/markdown.js";
import { readingVersionTex, READING_VERSION_RENDERER } from "../../src/lightweight/render/readingVersion.js";
import { safeReadingMathPreview, READING_MATH_MAX_CHARS } from "../../src/lightweight/render/readingMath.js";
import { safeManuscriptMathPreview, renderSourceDigestJsonAsLatex } from "../../src/services/sourceAuthorityLatexRenderer.js";
import { renderManuscriptProse } from "../../src/v4/manuscriptMathPresentation.js";

const delivery = { incomplete: false, deliveredAt: "2026-11-02T00:00:00.000Z", definitionVersion: "synthetic", files: [], manuscriptFiles: [],
  issuesAndRevisions: { givenSeparately: false, path: null } };
const reading = (body: string, issues: string | null = null) => readingVersionTex({ stageId: "source_formula_ledger", delivery, body, issues });
const flat = (tex: string) => tex.replaceAll("\\allowbreak{}", "");
const matrix = String.raw`\left(\begin{smallmatrix}1&2\\3&4\end{smallmatrix}\right)`;
const fitted = (math: string) => `\\APSourceFitMath{\\textstyle}{${math}}`;

for (const [open, close] of [["$", "$"], ["\\(", "\\)"]]) {
  test(`reading v15 typesets complete inline smallmatrix without changing operands in ${open}`, () => {
    for (const math of [matrix, String.raw`M=\begin{smallmatrix}a&-b\\c&\frac{d}{2}\end{smallmatrix}`,
      String.raw`\begin {smallmatrix}x\\y\\z\end {smallmatrix}`,
      String.raw`\begin{smallmatrix}\begin{smallmatrix}p\\q\end{smallmatrix}&r\\s&t\end{smallmatrix}`]) {
      const source = `Before ${open}${math}${close}. After.`, original = source, tex = reading(source);
      assert.equal(safeManuscriptMathPreview(math), math, "the existing closed grammar already accepts the exact complete expression");
      assert.ok(tex.includes(fitted(math)), math);
      assert.ok(tex.includes(`${fitted(math)}. After.`), "following punctuation remains attached to the formula");
      assert.ok(!flat(tex).includes("\\textbackslash{}begin\\{smallmatrix\\}"));
      assert.equal(source, original);
    }
  });
}

test("reading enables the inline-only option in prose, headings, lists, tables, links and separate issues", () => {
  assert.equal(READING_VERSION_RENDERER, "lightweight-reading-v19");
  const expression = `\\(${matrix}\\)`;
  const body = `# Neutral ${expression}\n\nBefore ${expression}. After.\n\n- Neutral ${expression}\n\n| Label | Value |\n| --- | --- |\n| matrix | ${expression} |\n\n[Neutral ${expression}](https://example.test/neutral)`;
  const input = { stageId: "source_formula_ledger" as const, delivery, body, issues: `Issue ${expression}.` };
  const original = JSON.stringify(input), tex = readingVersionTex(input);
  assert.equal(tex.split(fitted(matrix)).length - 1, 6, "each reading context keeps the same complete mathematical expression");
  assert.equal(JSON.stringify(input), original);
});

test("inline smallmatrix is opt-in while display, scalar, Source and manuscript defaults retain their bytes", () => {
  const inline = `Before $${matrix}$. After.`;
  assert.equal(safeReadingMathPreview(matrix), matrix, "no shared math vocabulary extension is needed");
  assert.ok(!renderMarkdownBody(inline).includes(fitted(matrix)), "ordinary Markdown retains its historical inline fallback");
  assert.ok(flat(renderMarkdownBody(inline)).includes("\\textbackslash{}begin\\{smallmatrix\\}"));
  assert.ok(flat(renderManuscriptProse(inline, literalText)).includes("\\textbackslash{}begin\\{smallmatrix\\}"), "the historical manuscript inline parser stays unchanged");
  const source = renderSourceDigestJsonAsLatex({ conciseSummary: inline });
  assert.ok(flat(source).includes("\\textbackslash{}begin\\{smallmatrix\\}"), "historical Source inline behavior stays unchanged");
  const enabled = { inlineSmallmatrix: true };
  assert.ok(renderMarkdownBody(inline, enabled).includes(fitted(matrix)));
  for (const body of ["Before $x_i+y$. After.", `\\[${matrix}\\]`, `$$${matrix}$$`, "Before $x\\tag{1}$. After.",
    String.raw`\[\begin{aligned}x&=1\\y&=2\end{aligned}\]`,
    String.raw`\[\begin{matrix}1&2\\3&4\end{matrix}\]`,
    String.raw`\[\begin{pmatrix}1&2\\3&4\end{pmatrix}\]`,
    String.raw`\[\begin{array}{cc}1&2\\3&4\end{array}\]`]) {
    assert.equal(renderMarkdownBody(body, enabled), renderMarkdownBody(body), "unaffected scalar, display and inline-tag bytes stay exact");
  }
});

for (const math of [
  String.raw`\begin{smallmatrix}1&2\\3&4`, String.raw`1&2\\3&4\end{smallmatrix}`,
  String.raw`\begin{smallmatrix}1&2\\3&4\end{matrix}`,
  String.raw`\begin{smallmatrix}{1&2\\3&4\end{smallmatrix}`,
  String.raw`\left(\begin{smallmatrix}1&2\\3&4\end{smallmatrix}`,
  String.raw`\begin{smallmatrix}1&\frac{2}\\3&4\end{smallmatrix}`,
  String.raw`\begin{smallmatrix}1&2\\3&4\end{smallmatrix}\\x`,
  String.raw`x\\\begin{smallmatrix}1&2\\3&4\end{smallmatrix}`,
  String.raw`\begin{smallmatrixx}1&2\\3&4\end{smallmatrixx}`,
  String.raw`\begin{aligned}x&=1\\y&=2\end{aligned}`,
  String.raw`\begin{matrix}1&2\\3&4\end{matrix}`,
  String.raw`\begin{pmatrix}1&2\\3&4\end{pmatrix}`,
  String.raw`\begin{array}{cc}1&2\\3&4\end{array}`,
  String.raw`\begin{smallmatrix}\begin{matrix}1\\2\end{matrix}\end{smallmatrix}`,
  String.raw`\begin{smallmatrix}1&2\\3&4\end{smallmatrix}\tag{1}`,
  String.raw`\begin{smallmatrix}1&2\\3&4\end{smallmatrix}\tag*{A}`,
  String.raw`\begin{smallmatrix}1&2\\3&4\end{smallmatrix}\notag`,
  String.raw`\begin{smallmatrix}1&2\\3&4\end{smallmatrix}\nonumber`,
  String.raw`\begin{smallmatrix}1&2\tag{1}\\3&4\end{smallmatrix}`,
]) {
  test("malformed or unsupported inline structure remains wholly literal: " + JSON.stringify(math), () => {
    for (const delimiter of ["$", "\\("]) {
      const close = delimiter === "$" ? "$" : "\\)", tex = reading(`Before ${delimiter}${math}${close}. After $z$.`);
      assert.ok(!tex.includes(fitted(math)));
      assert.ok(flat(tex).includes(flat(literalText(delimiter + math + close))), "the entire rejected source span is retained without partial rendering");
      assert.ok(flat(tex).includes("\\textbackslash{}"), "the complete rejected expression remains visible as escaped source");
      assert.ok(tex.includes(`${fitted("z")}.`), "a rejected formula never consumes following valid notation");
    }
  });
}

for (const payload of [String.raw`\input{outside}`, String.raw`\include{outside}`, String.raw`\write18{owned}`,
  String.raw`\csname input\endcsname`, String.raw`\def\owned{x}`, String.raw`\newcommand{\owned}{x}`,
  String.raw`\catcode1=2`, String.raw`\usepackage{owned}`, String.raw`\end{document}`, String.raw`\unknownmacro{x}`]) {
  test("a valid inline matrix cannot admit an unsafe or unknown command: " + payload, () => {
    for (const math of [String.raw`\begin{smallmatrix}1&` + payload + String.raw`\\3&4\end{smallmatrix}`, matrix + payload]) {
      assert.equal(safeReadingMathPreview(math), undefined);
      const tex = reading(`Before $${math}$. After.`);
      assert.ok(!tex.includes(fitted(math)));
      assert.ok(flat(tex).includes(flat(literalText(`$${math}$`))), "unsafe syntax leaves the complete authored span literal");
      assert.ok(!tex.slice(0, tex.lastIndexOf("\\end{document}")).includes(payload));
      assert.ok(flat(tex).includes("\\textbackslash{}"));
      assert.ok(tex.includes(". After."));
    }
  });
}

test("escaped controls, literal code and unclosed inline delimiters do not become active matrices", () => {
  for (const body of ["```tex\n$" + matrix + "$\n```", "`$" + matrix + "$`", "$" + matrix,
    "\\\\(" + matrix + "\\\\)", String.raw`$\\begin{smallmatrix}1&2\\3&4\\end{smallmatrix}$`]) {
    const tex = reading(body);
    assert.ok(!tex.includes(fitted(matrix)));
    assert.ok(flat(tex).includes("\\textbackslash{}"));
  }
  const rowLetters = String.raw`\begin{smallmatrix}a\\tag{1}\end{smallmatrix}`;
  assert.equal(safeReadingMathPreview(rowLetters), rowLetters, "a row break followed by letters tag is not a tag control");
  assert.ok(reading(`$${rowLetters}$`).includes(fitted(rowLetters)), "the inline scan consumes complete controls, not command-like substrings");
});

test("inline matrix rendering keeps the existing whole-expression character bound", () => {
  const suffix = String.raw`\begin{smallmatrix}a\\b\end{smallmatrix}`;
  const exact = "x".repeat(READING_MATH_MAX_CHARS - suffix.length) + suffix;
  assert.equal(exact.length, READING_MATH_MAX_CHARS);
  assert.equal(safeReadingMathPreview(exact), exact);
  assert.ok(reading(`$${exact}$`).includes(fitted(exact)));
  const tooLong = "x" + exact;
  assert.equal(safeReadingMathPreview(tooLong), undefined);
  assert.ok(!reading(`$${tooLong}$`).includes(fitted(tooLong)));
});
