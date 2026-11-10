// Neutral presentation regressions only: no saved task, model, compiler or science input.
import assert from "node:assert/strict";
import test from "node:test";
import { renderMarkdownBody } from "../../src/lightweight/render/markdown.js";
import { safeReadingMathPreview, READING_MATH_MAX_CHARS, type ReadingMathOptions } from "../../src/lightweight/render/readingMath.js";
import { readingVersionTex, READING_VERSION_RENDERER } from "../../src/lightweight/render/readingVersion.js";
import { markdownManuscriptTex, MANUSCRIPT_RENDERER } from "../../src/lightweight/render/manuscript/article.js";
import { safeManuscriptMathPreview } from "../../src/services/sourceAuthorityLatexRenderer.js";

const enabled: ReadingMathOptions = { textPunctuation: true };
const delivery = { incomplete: false, deliveredAt: "2026-10-25T00:00:00.000Z", definitionVersion: "synthetic", files: [], manuscriptFiles: [],
  issuesAndRevisions: { givenSeparately: false, path: null } };
const reading = (body: string, issues: string | null = null) => readingVersionTex({ stageId: "literature_survey", delivery, body, issues });
const flat = (tex: string) => tex.replaceAll("\\allowbreak{}", "");
const preview = (math: string) => safeReadingMathPreview(math, enabled);

for (const [open, close] of [["\\[", "\\]"], ["$$", "$$"], ["\\(", "\\)"], ["$", "$"]]) {
  test(`reading text punctuation renders a neutral complete range in ${open} without changing source bytes`, () => {
    const math = String.raw`x=\text{3–7}`, compatible = String.raw`x=\text{3{--}7}`;
    const source = { body: `Before ${open}${math}${close}. After.`, issues: null, delivery };
    const original = Buffer.from(JSON.stringify(source), "utf8");
    const tex = reading(source.body);
    assert.equal(preview(math), compatible);
    assert.ok(tex.includes(`{${compatible}}`), "only the inert grouped punctuation surrogate reaches mathematical typography");
    assert.ok(!flat(tex).includes(String.raw`\textbackslash{}text`));
    assert.ok(tex.includes("Before ") && tex.includes(". After."));
    assert.deepEqual(Buffer.from(JSON.stringify(source), "utf8"), original, "the original body, JSON transport representation and delivery remain byte-identical");
  });
}

test("only the exact text punctuation opt-in changes historical reading and shared defaults", () => {
  assert.equal(READING_VERSION_RENDERER, "lightweight-reading-v19");
  assert.equal(MANUSCRIPT_RENDERER, "lightweight-manuscript-v22");
  const math = String.raw`x=\text{low–high}`, source = `\\(${math}\\)`;
  assert.equal(safeManuscriptMathPreview(math), undefined);
  assert.equal(safeReadingMathPreview(math), undefined);
  assert.equal(safeReadingMathPreview(math, { boldsymbol: true, relationSymbols: true, probabilityAndBoxes: true, negatedRelations: true }), undefined);
  for (const value of [false, undefined, null, "true", 1, 0, {}, []]) {
    assert.equal(safeReadingMathPreview(math, { textPunctuation: value as boolean }), undefined,
      "false, absent and truthy non-boolean values never enable normalization");
    assert.equal(renderMarkdownBody(source, { textPunctuation: value as boolean }), renderMarkdownBody(source));
  }
  assert.ok(flat(renderMarkdownBody(source)).includes(String.raw`\textbackslash{}text`));
  assert.ok(renderMarkdownBody(source, enabled).includes(String.raw`{x=\text{low{--}high}}`));
  const manuscript = markdownManuscriptTex(`# Neutral title\n\n## Section\n\n${source}`, []);
  assert.ok(flat(manuscript).includes(String.raw`\textbackslash{}text`));
  assert.ok(!manuscript.includes(String.raw`\text{low{--}high}`), "reading-only compatibility cannot leak into the manuscript grammar");
});

test("ASCII text, existing punctuation, and ordinary Unicode prose retain historical bytes", () => {
  for (const math of [String.raw`x=\text{3-7}`, String.raw`x=\text{3--7}`, String.raw`x=\text{3---7}`,
    String.raw`x=\text{alpha beta: A, B. (C) [D]}+y^2`, String.raw`x=\text{already {--} grouped}`]) {
    assert.equal(preview(math), safeManuscriptMathPreview(math), math);
    assert.equal(preview(math), math, "no absent Unicode punctuation is normalized");
  }
  const prose = "Low–high remains ordinary prose; low-high and low--high stay as recorded.";
  assert.ok(reading(prose).includes(renderMarkdownBody(prose)), "the existing ordinary-text dash renderer is unchanged");
  assert.equal(renderMarkdownBody(prose, enabled), renderMarkdownBody(prose));
});

test("each converted en dash is grouped so neighboring hyphens cannot create a different TeX ligature", () => {
  for (const [math, expected] of [
    [String.raw`x=\text{–}`, String.raw`x=\text{{--}}`],
    [String.raw`x=\text{A–B–C}`, String.raw`x=\text{A{--}B{--}C}`],
    [String.raw`x=\text{-–-}`, String.raw`x=\text{-{--}-}`],
    [String.raw`x=\text{--–---}`, String.raw`x=\text{--{--}---}`],
    [String.raw`x=\text{––}`, String.raw`x=\text{{--}{--}}`],
    [String.raw`\text{A–B}+\text{C-D}+\text{E--F}+\text{G–H}`, String.raw`\text{A{--}B}+\text{C-D}+\text{E--F}+\text{G{--}H}`],
  ]) assert.equal(preview(math), expected, math);
});

test("complete text control words preserve the existing protected grammar's whitespace policy", () => {
  for (const gap of ["", " ", "\t", "\n", " \t\n "]) {
    const math = `x=\\text${gap}{A–B}`, expected = `x=\\text${gap}{A{--}B}`;
    const historical = safeManuscriptMathPreview(expected);
    assert.ok(historical, "this exact gap is independently accepted by the unchanged protected grammar");
    assert.equal(preview(math), historical, JSON.stringify(gap));
  }
});

test("a separate converted literal does not rewrite an existing ASCII grouped text argument", () => {
  const math = String.raw`\text{already {--} grouped}+\text{A–B}`;
  assert.equal(preview(math), String.raw`\text{already {--} grouped}+\text{A{--}B}`);
});

test("the new punctuation opt-in composes with existing aliases and complete safe groups", () => {
  const math = String.raw`\boxed{\boldsymbol x}+\overline y+\Pr(E\mid F),\quad a\not= b,\quad u\iff v,\quad z\longmapsto w+\text{A–B}`;
  const expected = String.raw`\boxed{\boldsymbol x}+\overline y+\Pr(E\mid F),\quad a\not= b,\quad u\iff v,\quad z\longmapsto w+\text{A{--}B}`;
  const options = { textPunctuation: true, probabilityAndBoxes: true, boldsymbol: true, relationSymbols: true, negatedRelations: true };
  assert.equal(safeReadingMathPreview(math, options), expected);
  assert.ok(reading(`\\[${math}\\]`).includes(`{${expected}}`));
  assert.equal(preview(String.raw`\frac{\text{A–B}}{2}+\sqrt{\text{C–D}}`), String.raw`\frac{\text{A{--}B}}{2}+\sqrt{\text{C{--}D}}`);
});

test("punctuation reaches headings, table cells, lists, prose and separate issues without changing JSON", () => {
  const body = String.raw`## Heading \(\text{A–B}\)

| Domain | Value |
| --- | --- |
| Graph | \(\text{C–D}\) |

- Entry \(\text{E–F}\)

Prose \(\text{G–H}\).`;
  const issues = String.raw`Issue \(\text{I–J}\).`;
  const original = Buffer.from(JSON.stringify({ body, issues }), "utf8"), tex = reading(body, issues);
  for (const value of ["A{--}B", "C{--}D", "E{--}F", "G{--}H", "I{--}J"])
    assert.ok(tex.includes(`{\\text{${value}}}`), value);
  assert.deepEqual(Buffer.from(JSON.stringify({ body, issues }), "utf8"), original);
});

for (const math of [
  String.raw`x=\textual{A–B}`, String.raw`x=\text@hidden{A–B}`, String.raw`x=\Text{A–B}`,
  String.raw`x=\\text{A–B}`, String.raw`x=\text A–B`, String.raw`x=\text[option]{A–B}`,
  String.raw`x=\text{A–B`, String.raw`x=\text{A–B}}`, String.raw`x=\text{{A–B}}`,
  String.raw`x=\text{A{–}B}`, String.raw`x=\text{A–{B}}`, String.raw`x=\text{A\-–B}`,
  String.raw`x=\text{A\,–B}`, String.raw`x=\text{A\alpha–B}`, String.raw`x=\text{A–B% hidden}`,
  String.raw`x=\text{A–B#1}`, String.raw`x=\text{A–B^^41}`, String.raw`x=\text{A–B$C$}`,
  String.raw`x=\text{A–B^2}`, String.raw`x=\text{A–B_2}`, String.raw`x=\text{A–B&C}`, String.raw`x=\text{A–B~C}`,
  String.raw`x=\left[\text{A–B}`, String.raw`x=\frac{\text{A–B}}`,
  "x=\\text{A–\nB}", "x=\\text{A–\r\nB}", "x=\\text{A–\tB}",
]) {
  test("converted text must remain a complete flat literal argument: " + JSON.stringify(math), () => {
    assert.equal(preview(math), undefined);
    const tex = reading(`\\[${math}\\]`);
    assert.ok(flat(tex).includes(String.raw`\textbackslash{}`), "the entire unsupported formula remains literal");
    assert.ok(!tex.includes(`{${math.replaceAll("–", "{--}")}}`));
  });
}

for (const payload of [String.raw`\input{outside}`, String.raw`\include{outside}`, String.raw`\write18{owned}`,
  String.raw`\csname input\endcsname`, String.raw`\def\owned{x}`, String.raw`\newcommand{\owned}{x}`,
  String.raw`\catcode1=2`, String.raw`\usepackage{owned}`, String.raw`\end{document}`, String.raw`\unknownmacro{x}`]) {
  test("converting inert text never authorizes an unsafe or unknown command: " + payload, () => {
    for (const math of [String.raw`\text{A–B}+` + payload, String.raw`\text{A–` + payload + "B}"])
      assert.equal(preview(math), undefined, "complete shared validation owns every part of the expression");
    const tex = reading(`\\[\\text{A–B}+${payload}\\]`);
    assert.ok(flat(tex).includes(String.raw`\textbackslash{}text`));
    assert.ok(!tex.slice(0, tex.lastIndexOf("\\end{document}")).includes(payload));
  });
}

for (const math of [String.raw`x=1–2`, String.raw`x=\text{A–B}+1–2`, String.raw`x=\text{A—B}`,
  String.raw`x=\text{A−B}`, "x=\\text{A\u00a0–B}", "x=\\text{A\u202e–B}", "x=\\text{A\u200b–B}",
  "x=\\text{A–B}\u2066", "x=\\text{A–B}\u0000", "x=\\text{A–B}\u001f"])
  test("the punctuation extension is not a general Unicode or control-character admission: " + JSON.stringify(math), () => {
    assert.equal(preview(math), undefined);
    assert.equal(safeManuscriptMathPreview(math), undefined);
    assert.ok(!reading(`\\[${math}\\]`).includes(`{${math.replaceAll("–", "{--}")}}`));
  });

test("fenced, escaped, inline-code and unclosed mathematical spans remain literal", () => {
  const math = String.raw`\text{A–B}`, compatible = String.raw`\text{A{--}B}`;
  for (const source of ["```tex\n\\[" + math + "\\]\n```", "~~~tex\n\\(" + math + "\\)\n~~~",
    "`\\(" + math + "\\)`", "\\\\[" + math + "\\\\]", "\\\\(" + math + "\\\\)", "$" + math, "\\(" + math]) {
    const tex = reading(source);
    assert.ok(flat(tex).includes(String.raw`\textbackslash{}text`));
    assert.ok(!tex.includes(`{${compatible}}`), "no inert source example becomes executable mathematics");
  }
});

test("the strict character cap is charged before and after punctuation expansion", () => {
  assert.equal(READING_MATH_MAX_CHARS, 20_000);
  const suffix = String.raw`\text{–}`;
  const expansionOnly = "x".repeat(READING_MATH_MAX_CHARS - suffix.length) + suffix;
  assert.equal(expansionOnly.length, READING_MATH_MAX_CHARS);
  assert.equal(preview(expansionOnly), undefined, "20,000 original characters cannot expand beyond the unchanged cap");
  const exactLimit = "x".repeat(READING_MATH_MAX_CHARS - suffix.length - 3) + suffix;
  const expected = exactLimit.replace("–", "{--}");
  assert.equal(expected.length, READING_MATH_MAX_CHARS);
  assert.equal(preview(exactLimit), expected, "an exactly capped safe transformed expression remains admissible");
  const tooLarge = "x".repeat(READING_MATH_MAX_CHARS + 1 - suffix.length) + suffix;
  assert.equal(tooLarge.length, READING_MATH_MAX_CHARS + 1);
  assert.equal(preview(tooLarge), undefined, "the original bound cannot be evaded");
  assert.equal(preview("x".repeat(READING_MATH_MAX_CHARS + 1)), undefined);
});
