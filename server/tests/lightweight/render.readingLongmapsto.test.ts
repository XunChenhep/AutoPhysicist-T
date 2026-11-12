// Neutral reading typography only: no saved task, provider or science program.
import assert from "node:assert/strict";
import test from "node:test";
import { renderMarkdownBody } from "../../src/lightweight/render/markdown.js";
import { safeReadingMathPreview } from "../../src/lightweight/render/readingMath.js";
import { readingVersionTex, READING_VERSION_RENDERER } from "../../src/lightweight/render/readingVersion.js";
import { safeManuscriptMathPreview } from "../../src/services/sourceAuthorityLatexRenderer.js";

const delivery = { incomplete: false, deliveredAt: "2026-10-21T00:00:00.000Z", definitionVersion: "synthetic", files: [], manuscriptFiles: [],
  issuesAndRevisions: { givenSeparately: false, path: null } };
const reading = (body: string, issues: string | null = null) => readingVersionTex({ stageId: "source_formula_ledger", delivery, body, issues });
const flat = (tex: string) => tex.replaceAll("\\allowbreak{}", "");
const enabled = { relationSymbols: true, boldsymbol: true, probabilityAndBoxes: true, negatedRelations: true };

for (const [open, close] of [["\\[", "\\]"], ["$$", "$$"], ["\\(", "\\)"], ["$", "$"]]) {
  test("reading v11 preserves neutral mapping tokens in " + open, () => {
    for (const math of [String.raw`v\longmapsto f(v)`, String.raw`(w,q)\longmapsto(w+q,q)`]) {
      const body = "Before " + open + math + close + ". After.", original = body;
      const tex = reading(body);
      assert.equal(safeReadingMathPreview(math, { relationSymbols: true }), math);
      assert.ok(tex.includes("{" + math + "}"));
      assert.ok(!flat(tex).includes("\\textbackslash{}longmapsto"));
      assert.ok(tex.includes("Before ") && tex.includes(". After."));
      assert.equal(body, original);
    }
  });
}

test("mapping typography is opt-in and does not widen shared or ordinary Markdown defaults", () => {
  assert.equal(READING_VERSION_RENDERER, "lightweight-reading-v19");
  const math = String.raw`v\longmapsto f(v)`;
  assert.equal(safeManuscriptMathPreview(math), undefined);
  assert.equal(safeReadingMathPreview(math), undefined);
  assert.equal(safeReadingMathPreview(math, { relationSymbols: false, boldsymbol: true, probabilityAndBoxes: true, negatedRelations: true }), undefined);
  assert.ok(flat(renderMarkdownBody("\\[" + math + "\\]")).includes("\\textbackslash{}longmapsto"));
  const historical = String.raw`v\mapsto f(v)`;
  assert.equal(safeManuscriptMathPreview(historical), historical);
  assert.equal(safeReadingMathPreview(historical, { relationSymbols: true }), historical);
});

test("interleaved existing mapping controls and reading aliases restore in exact original order", () => {
  const math = String.raw`a\mapsto b,\quad\boxed{c\longmapsto d},\quad\boldsymbol v\longmapsto\overline w,\quad e\mapsto f,\quad u\mid v,\quad p\perp q,\quad r\not= s`;
  assert.equal(safeReadingMathPreview(math, enabled), math);
  assert.ok(reading("\\[" + math + "\\]").includes("{" + math + "}"));
  const singleToken = String.raw`\overline\longmapsto`;
  assert.equal(safeReadingMathPreview(singleToken, { relationSymbols: true }), singleToken,
    "the mapping remains one inert TeX token, not a replacement expression");
});

test("mapping typography reaches headings, tables, lists, prose and issues without changing their source", () => {
  const body = String.raw`## Graph \(u\longmapsto v\)

| Domain | Mapping |
| --- | --- |
| Warehouse | \(w\longmapsto w+q\) |

- Graph \(a\longmapsto b\)

Prose \(x\longmapsto x^2\).`;
  const original = body, tex = reading(body, String.raw`Issue \(q\longmapsto q+1\).`);
  for (const math of [String.raw`u\longmapsto v`, String.raw`w\longmapsto w+q`, String.raw`a\longmapsto b`, String.raw`x\longmapsto x^2`, String.raw`q\longmapsto q+1`])
    assert.ok(tex.includes("{" + math + "}"), math);
  assert.equal(body, original);
});

for (const math of [String.raw`a\longmapstow b`, String.raw`a\longmapsto@hidden b`,
  String.raw`\left\longmapsto x\right)`, String.raw`\big\longmapsto x`,
  String.raw`\boxed{a\longmapsto b`, String.raw`a\longmapsto b}`, String.raw`a\longmapsto\frac{x}`,
  String.raw`a\longmapsto\mathbf`, String.raw`a\longmapsto{x^^41}`, String.raw`a\longmapsto{x#1}`]) {
  test("unsupported or malformed mapping syntax remains wholly literal: " + math, () => {
    assert.equal(safeReadingMathPreview(math, enabled), undefined);
    const tex = reading("\\[" + math + "\\]");
    assert.ok(!tex.includes("{" + math + "}"));
    assert.ok(flat(tex).includes("\\textbackslash{}"));
  });
}

for (const unsafe of [String.raw`\input{outside}`, String.raw`\include{outside}`, String.raw`\write18{owned}`, String.raw`\csname input\endcsname`,
  String.raw`\def\owned{x}`, String.raw`\newcommand{\owned}{x}`, String.raw`\catcode1=2`, String.raw`\usepackage{owned}`,
  String.raw`\end{document}`, String.raw`\unknownmacro{x}`]) {
  test("mapping support does not enable unsafe or unknown nested commands: " + unsafe, () => {
    const math = String.raw`\boxed{a\longmapsto ` + unsafe + "}";
    assert.equal(safeReadingMathPreview(math, enabled), undefined);
    const tex = reading("\\[" + math + "\\]");
    assert.ok(flat(tex).includes("\\textbackslash{}longmapsto"));
    assert.ok(!tex.includes("{" + math + "}"));
    assert.ok(!tex.slice(0, tex.lastIndexOf("\\end{document}")).includes(unsafe));
  });
}

test("mapping aliases retain the original input-size limit rather than their shorter surrogate length", () => {
  const command = String.raw`\longmapsto`;
  const boundary = "x".repeat(20_000 - command.length) + command;
  assert.equal(boundary.length, 20_000);
  assert.equal(safeReadingMathPreview(boundary, { relationSymbols: true }), boundary);
  assert.equal(safeReadingMathPreview(boundary + "x", { relationSymbols: true }), undefined);
  const large = String.raw`x\longmapsto y,`.repeat(1600) + "z";
  assert.ok(large.length > 20_000);
  assert.equal(safeReadingMathPreview(large, enabled), undefined);
  assert.ok(!reading("\\[" + large + "\\]").includes("{" + large + "}"));
});

test("fenced, escaped and unclosed mapping spans remain literal", () => {
  const math = String.raw`a\longmapsto b`;
  for (const body of ["```tex\n\\[" + math + "\\]\n```", "~~~tex\n\\(" + math + "\\)\n~~~", "\\\\[" + math + "\\\\]", "$" + math]) {
    const tex = reading(body);
    assert.ok(flat(tex).includes("\\textbackslash{}longmapsto"));
    assert.ok(!tex.includes("{" + math + "}"));
  }
});

for (const [open, close] of [["\\[", "\\]"], ["$$", "$$"], ["\\(", "\\)"], ["$", "$"]]) {
  test("reading v13 preserves neutral iff tokens in " + open, () => {
    for (const math of [String.raw`p\iff q`, String.raw`\boxed{\text{Eligible}\iff\left(0<r<1,\quad\boxed{s\in S}\right)}`]) {
      const body = "Before " + open + math + close + ". After.", original = body;
      const tex = reading(body);
      assert.equal(safeReadingMathPreview(math, enabled), math);
      assert.ok(tex.includes("{" + math + "}"));
      assert.ok(!flat(tex).includes("\\textbackslash{}iff"));
      assert.ok(tex.includes("Before ") && tex.includes(". After."));
      assert.equal(body, original);
    }
  });
}

test("iff typography is opt-in and does not widen shared or ordinary Markdown defaults", () => {
  const math = String.raw`p\iff q`;
  assert.equal(safeReadingMathPreview(math, { relationSymbols: true }), math);
  assert.equal(safeManuscriptMathPreview(math), undefined);
  assert.equal(safeReadingMathPreview(math), undefined);
  assert.equal(safeReadingMathPreview(math, { relationSymbols: false, boldsymbol: true, probabilityAndBoxes: true, negatedRelations: true }), undefined);
  assert.ok(flat(renderMarkdownBody("\\[" + math + "\\]")).includes("\\textbackslash{}iff"));
  const historical = String.raw`p\leftrightarrow q`;
  assert.equal(safeManuscriptMathPreview(historical), historical);
  assert.equal(safeReadingMathPreview(historical, { relationSymbols: true }), historical);
});

test("interleaved mid, leq and iff controls restore their exact original order", () => {
  const math = String.raw`u\mid v,\quad a\leq b,\quad\boxed{p\iff q},\quad r\mid s,\quad c\iff d,\quad e\leq f,\quad\boldsymbol w\iff\overline z`;
  assert.equal(safeReadingMathPreview(math, enabled), math);
  assert.ok(reading("\\[" + math + "\\]").includes("{" + math + "}"));
  const singleToken = String.raw`\overline\iff`;
  assert.equal(safeReadingMathPreview(singleToken, { relationSymbols: true }), singleToken,
    "iff remains one inert TeX token rather than an expanded expression");
});

for (const math of [String.raw`p\ifff q`, String.raw`p\iff@hidden q`,
  String.raw`\left\iff x\right)`, String.raw`\big\iff x`,
  String.raw`\boxed{p\iff q`, String.raw`p\iff q}`, String.raw`p\iff\frac{x}`,
  String.raw`p\iff\mathbf`, String.raw`p\iff{x^^41}`, String.raw`p\iff{x#1}`,
  String.raw`p\iff q%hidden`, "p\\iff q%hidden\nr"]) {
  test("unsupported, malformed or commented iff syntax remains wholly literal: " + JSON.stringify(math), () => {
    assert.equal(safeReadingMathPreview(math, enabled), undefined);
    const tex = reading("\\[" + math + "\\]");
    assert.ok(!tex.includes("{" + math + "}"));
    assert.ok(flat(tex).includes("\\textbackslash{}"));
  });
}

for (const unsafe of [String.raw`\input{outside}`, String.raw`\include{outside}`, String.raw`\write18{owned}`, String.raw`\csname input\endcsname`,
  String.raw`\def\owned{x}`, String.raw`\newcommand{\owned}{x}`, String.raw`\catcode1=2`, String.raw`\usepackage{owned}`,
  String.raw`\end{document}`, String.raw`\unknownmacro{x}`]) {
  test("iff support does not enable unsafe or unknown nested commands: " + unsafe, () => {
    const math = String.raw`\boxed{p\iff ` + unsafe + "}";
    assert.equal(safeReadingMathPreview(math, enabled), undefined);
    const tex = reading("\\[" + math + "\\]");
    assert.ok(flat(tex).includes("\\textbackslash{}iff"));
    assert.ok(!tex.includes("{" + math + "}"));
    assert.ok(!tex.slice(0, tex.lastIndexOf("\\end{document}")).includes(unsafe));
  });
}

test("iff aliases retain the full 20000-character boundary and reject 20001 characters", () => {
  const command = String.raw`\iff`;
  const boundary = "x".repeat(20_000 - command.length) + command;
  assert.equal(boundary.length, 20_000);
  assert.equal(safeReadingMathPreview(boundary, { relationSymbols: true }), boundary);
  assert.equal(safeReadingMathPreview(boundary + "x", { relationSymbols: true }), undefined);
  assert.ok(reading("\\[" + boundary + "\\]").includes("{" + boundary + "}"));
  assert.ok(!reading("\\[" + boundary + "x\\]").includes("{" + boundary + "x}"));
});

test("fenced, escaped, mismatched and unclosed iff spans remain literal", () => {
  const math = String.raw`p\iff q`;
  for (const body of ["```tex\n\\[" + math + "\\]\n```", "~~~tex\n\\(" + math + "\\)\n~~~", "\\\\[" + math + "\\\\]",
    "\\[" + math + "\\)", "\\(" + math + "\\]", "\\[" + math, "$" + math]) {
    const tex = reading(body);
    assert.ok(flat(tex).includes("\\textbackslash{}iff"));
    assert.ok(!tex.includes("{" + math + "}"));
  }
});
