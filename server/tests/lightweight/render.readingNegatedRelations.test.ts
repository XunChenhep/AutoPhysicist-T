// Neutral reading typography only: no saved task, compiler, provider or science program.
import assert from "node:assert/strict";
import test from "node:test";
import { renderMarkdownBody } from "../../src/lightweight/render/markdown.js";
import { safeReadingMathPreview } from "../../src/lightweight/render/readingMath.js";
import { readingVersionTex, READING_VERSION_RENDERER } from "../../src/lightweight/render/readingVersion.js";
import { safeManuscriptMathPreview } from "../../src/services/sourceAuthorityLatexRenderer.js";

const delivery = { incomplete: false, deliveredAt: "2026-10-20T00:00:00.000Z", definitionVersion: "synthetic", files: [], manuscriptFiles: [],
  issuesAndRevisions: { givenSeparately: false, path: null } };
const reading = (body: string, issues: string | null = null) => readingVersionTex({ stageId: "source_formula_ledger", delivery, body, issues });
const flat = (tex: string) => tex.replaceAll("\\allowbreak{}", "");
const enabled = { negatedRelations: true, probabilityAndBoxes: true, boldsymbol: true, relationSymbols: true };

const relations = ["=", "<", ">", String.raw`\in`, String.raw`\ni`, String.raw`\subset`, String.raw`\subseteq`, String.raw`\supset`, String.raw`\supseteq`,
  String.raw`\equiv`, String.raw`\sim`, String.raw`\approx`, String.raw`\le`, String.raw`\leq`, String.raw`\ge`, String.raw`\geq`, String.raw`\leftrightarrow`];

for (const relation of relations) {
  test("reading negation accepts only the exact inert relation token " + relation, () => {
    for (const gap of ["", " ", "\t", " \t "]) {
      const math = "a\\not" + gap + relation + " b";
      assert.equal(safeReadingMathPreview(math, { negatedRelations: true }), math, "original tokens and same-line whitespace are restored exactly");
      assert.ok(reading("\\(" + math + "\\)").includes("{" + math + "}"));
    }
  });
}

for (const [open, close] of [["\\[", "\\]"], ["$$", "$$"], ["\\(", "\\)"], ["$", "$"]]) {
  test("v10 renders graph and warehouse negated relations without rewriting them in " + open, () => {
    for (const math of [String.raw`\Pr(u\not\leftrightarrow v)=p`, String.raw`\boxed{x\not= y},\quad b\not\in S`]) {
      const body = "Before " + open + math + close + ". After.", original = body;
      const tex = reading(body);
      assert.ok(tex.includes("{" + math + "}"));
      assert.ok(!flat(tex).includes("\\textbackslash{}not"));
      assert.ok(tex.includes("Before ") && tex.includes(". After."));
      assert.equal(body, original);
    }
  });
}

test("v10 leaves historical shared, manuscript and ordinary Markdown math defaults unchanged", () => {
  assert.equal(READING_VERSION_RENDERER, "lightweight-reading-v19");
  const math = String.raw`x\not= y`;
  assert.equal(safeManuscriptMathPreview(math), undefined);
  assert.equal(safeReadingMathPreview(math), undefined);
  assert.equal(safeReadingMathPreview(math, { probabilityAndBoxes: true, relationSymbols: true, boldsymbol: true }), undefined);
  for (const value of [false, undefined, "true", 1])
    assert.equal(safeReadingMathPreview(math, { negatedRelations: value as boolean }), undefined, "only the explicit boolean opt-in enables the alias");
  assert.ok(flat(renderMarkdownBody("\\[" + math + "\\]")).includes("\\textbackslash{}not"));
  for (const historical of [String.raw`a\notin S`, String.raw`\neg A`, String.raw`u\leftrightarrow v`]) {
    assert.equal(safeManuscriptMathPreview(historical), historical);
    assert.equal(safeReadingMathPreview(historical, { negatedRelations: true }), historical);
  }
});

test("mixed negation and existing alias targets restore in order without collapsing a TeX argument", () => {
  const math = String.raw`\neg A,\quad x\not= y,\quad z\notin S,\quad\neg B,\quad\Pr(E)=p,\quad\boxed{q=x+y}+\overline{z}+\boldsymbol w,\quad a\not\in S`;
  assert.equal(safeReadingMathPreview(math, enabled), math);
  assert.ok(reading("\\[" + math + "\\]").includes("{" + math + "}"));
  const unbraced = String.raw`\overline\not= x`;
  assert.equal(safeReadingMathPreview(unbraced, { negatedRelations: true }), unbraced, "not remains a zero-argument token, never a collapsed neq argument");
  assert.equal(safeReadingMathPreview(String.raw`a\not=`, { negatedRelations: true }), String.raw`a\not=`, "typography does not introduce a scientific operand-completeness gate");
});

test("negated relations reach headings, table cells, lists, prose and issues with unchanged content", () => {
  const body = String.raw`## Graph \(u\not\leftrightarrow v\)

| Domain | Relation |
| --- | --- |
| Warehouse | \(b\not\in S\) |

- Graph \(x\not= y\)

Prose \(a\not\subseteq B\).`;
  const original = body, tex = reading(body, String.raw`Issue \(c\not> d\).`);
  for (const math of [String.raw`u\not\leftrightarrow v`, String.raw`b\not\in S`, String.raw`x\not= y`, String.raw`a\not\subseteq B`, String.raw`c\not> d`])
    assert.ok(tex.includes("{" + math + "}"), math);
  assert.equal(body, original);
});

for (const math of [String.raw`\not`, String.raw`a\not b`, String.raw`a\not+ b`, String.raw`a\not{=}b`, String.raw`a\not\quad= b`,
  String.raw`a\not\left( b`, String.raw`a\not\neg B`, String.raw`a\not\frac{1}{2}`, String.raw`a\not\operatorname{in} S`,
  String.raw`a\not\invisible S`, String.raw`a\nothing b`, String.raw`a\not@hidden= b`, String.raw`a\not\in@hidden S`,
  String.raw`a\not\input{outside}`, String.raw`\left\not= x\right)`, String.raw`\boxed{a\not= b`, String.raw`a\not}=b`,
  "a\\not\n= b", "a\\not\r\n\\in S", String.raw`a\not\ = b`]) {
  test("unsupported, cross-line or malformed negation remains wholly literal: " + JSON.stringify(math), () => {
    assert.equal(safeReadingMathPreview(math, enabled), undefined);
    const tex = reading("\\[" + math + "\\]");
    assert.ok(!tex.includes("{" + math + "}"));
    assert.ok(flat(tex).includes("\\textbackslash{}"));
  });
}

for (const unsafe of [String.raw`\input{outside}`, String.raw`\include{outside}`, String.raw`\write18{owned}`, String.raw`\csname input\endcsname`,
  String.raw`\def\owned{x}`, String.raw`\newcommand{\owned}{x}`, String.raw`\catcode1=2`, String.raw`\usepackage{owned}`,
  String.raw`\end{document}`, String.raw`\unknownmacro{x}`]) {
  test("a permitted relation cannot enable a following unsafe command: " + unsafe, () => {
    const math = String.raw`\Pr(E)+\boxed{a\not= ` + unsafe + "}";
    assert.equal(safeReadingMathPreview(math, enabled), undefined);
    const tex = reading("\\[" + math + "\\]");
    assert.ok(flat(tex).includes("\\textbackslash{}not"));
    assert.ok(!tex.includes("{" + math + "}"));
    assert.ok(!tex.slice(0, tex.lastIndexOf("\\end{document}")).includes(unsafe));
  });
}

test("negation preserves original input bounds and cannot make fenced, escaped or unclosed spans executable", () => {
  const large = String.raw`a\not= b,`.repeat(2300) + "x";
  assert.ok(large.length > 20_000);
  assert.equal(safeReadingMathPreview(large, enabled), undefined);
  assert.ok(!reading("\\[" + large + "\\]").includes("{" + large + "}"));
  const math = String.raw`u\not\leftrightarrow v`;
  for (const body of ["```tex\n\\[" + math + "\\]\n```", "~~~tex\n\\(" + math + "\\)\n~~~", "\\\\[" + math + "\\\\]", "$" + math]) {
    const tex = reading(body);
    assert.ok(flat(tex).includes("\\textbackslash{}not"));
    assert.ok(!tex.includes("{" + math + "}"));
  }
});
