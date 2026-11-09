// Neutral presentation syntax only. No saved task, compiler, API or scientific program.
import assert from "node:assert/strict";
import test from "node:test";
import { renderMarkdownBody } from "../../src/lightweight/render/markdown.js";
import { safeReadingMathPreview } from "../../src/lightweight/render/readingMath.js";
import { readingVersionTex, READING_VERSION_RENDERER } from "../../src/lightweight/render/readingVersion.js";
import { safeManuscriptMathPreview } from "../../src/services/sourceAuthorityLatexRenderer.js";

const delivery = { incomplete: false, deliveredAt: "2026-10-12T00:00:00.000Z", definitionVersion: "synthetic", files: [], manuscriptFiles: [],
  issuesAndRevisions: { givenSeparately: false, path: null } };
const reading = (body: string, issues: string | null = null) => readingVersionTex({ stageId: "source_formula_ledger", delivery, body, issues });
const flat = (tex: string) => tex.replaceAll("\\allowbreak{}", "");

for (const [open, close] of [["\\[", "\\]"], ["$$", "$$"], ["\\(", "\\)"], ["$", "$"]]) {
  test(`reading opts into complete single-token boldsymbol in ${open} while preserving original text`, () => {
    const math = String.raw`\boldsymbol A+\boldsymbol\varepsilon+\dot{\boldsymbol z}`;
    const source = `Before ${open}${math}${close}. After.`;
    const original = source;
    const tex = reading(source);
    assert.ok(tex.includes(`{${math}}`), "the exact original commands and operands become safe mathematical typography");
    assert.ok(!flat(tex).includes("\\textbackslash{}boldsymbol"));
    assert.ok(tex.includes("Before ") && tex.includes(". After."));
    assert.equal(source, original);
  });
}

test("reading supports grouped wrappers and nested complete groups without rewriting existing overline", () => {
  const math = String.raw`\overline{x}+\boldsymbol{\alpha+\beta}+\dot{\boldsymbol{z}}+\overline{\boldsymbol y}`;
  assert.ok(reading(`\\[\n${math}\n\\]`).includes(`{${math}}`));
});

test("versioned reading default does not widen historical shared or ordinary Markdown defaults", () => {
  assert.equal(READING_VERSION_RENDERER, "lightweight-reading-v19");
  const math = String.raw`\boldsymbol A+\boldsymbol{z}`;
  assert.equal(safeManuscriptMathPreview(math), undefined, "protected shared grammar remains unchanged");
  assert.ok(flat(renderMarkdownBody(`\\[${math}\\]`)).includes("\\textbackslash{}boldsymbol"), "unrequested rendering remains historical");
});

test("existing scalar math retains exact old typography and complete source", () => {
  for (const math of [String.raw`\mathcal D=\dot\psi`, String.raw`\frac12x^2+\dot z`, String.raw`\begin{aligned}x&=y\\z&=w\end{aligned}`]) {
    const body = `Before\n\n\\[${math}\\]\n\nAfter.`;
    assert.ok(reading(body).includes(renderMarkdownBody(body)), math);
    assert.equal(safeManuscriptMathPreview(math), math);
  }
});

for (const whitespace of ["\n", "\r\n", "\t"]) {
  test(`reading v7 alone typesets complete escaped control whitespace ${JSON.stringify(whitespace)}`, () => {
    const first = String.raw`u^q,\ e^u-1,\ \cosh u-1,`;
    const math = first + "\\" + whitespace + String.raw`\mathcal F(x)=x^2`;
    const source = `\\[\n${math}\n\\]`;
    const original = source;
    const tex = reading(source);
    assert.ok(tex.includes(`{${first}\\ ${String.raw`\mathcal F(x)=x^2`}}`));
    assert.ok(!flat(tex).includes("\\textbackslash{}mathcal"));
    assert.ok(flat(renderMarkdownBody(source)).includes("\\textbackslash{}mathcal"));
    assert.equal(safeManuscriptMathPreview(math), undefined);
    assert.equal(source, original);
  });
}

test("escaped whitespace never makes an unknown command executable in a reading version", () => {
  const math = String.raw`x=1,` + "\\\n" + String.raw`\input{outside}`;
  const tex = reading(`\\[\n${math}\n\\]`);
  assert.ok(flat(tex).includes("\\textbackslash{}input"));
  assert.ok(!tex.includes(String.raw`\input{outside}`));
});

test("opt-in reaches heading, table, list, prose and issue sections without treating labels as TeX", () => {
  const source = String.raw`## Heading \(\boldsymbol x\)

| Symbol | Value |
| --- | --- |
| \(\boldsymbol\alpha\) | one |

- Entry \(\boldsymbol y\)

Prose \(\boldsymbol z\).`;
  const tex = reading(source, String.raw`Issue \(\boldsymbol w\).`);
  for (const value of [String.raw`\boldsymbol x`, String.raw`\boldsymbol\alpha`, String.raw`\boldsymbol y`, String.raw`\boldsymbol z`, String.raw`\boldsymbol w`])
    assert.ok(tex.includes(`{${value}}`), value);
});

for (const body of [String.raw`\boldsymbol`, String.raw`\boldsymbol^2`, String.raw`\boldsymbol_2`, String.raw`\boldsymbol\ `,
  String.raw`\boldsymbol\,`, String.raw`\boldsymbol\dot\psi`, String.raw`\boldsymbol\frac{1}{2}`, String.raw`\boldsymbol{\hat}`,
  String.raw`\boldsymbol{`, String.raw`\boldsymbol{x}}`, String.raw`\boldsymbol\left(x`, String.raw`\boldsymbol{\left(x}`,
  "\\boldsymbol\\", String.raw`\boldsymbolx`, String.raw`\boldsymbol{x% hidden}`, String.raw`\boldsymbol{x#1}`,
  String.raw`\boldsymbol{x^^41}`, String.raw`\boldsymbol{$x$}`]) {
  test(`malformed or out-of-grammar reading wrapper stays inert: ${body}`, () => {
    const tex = reading(`\\[${body}\\]`);
    assert.ok(flat(tex).includes("\\textbackslash{}boldsymbol"), "the complete unsupported source remains visible");
    assert.ok(!tex.includes(`{${body}}`), "it is never passed as a math argument");
  });
}

for (const payload of [String.raw`\input{secret}`, String.raw`\include{secret}`, String.raw`\write18{owned}`, String.raw`\csname input\endcsname`,
  String.raw`\def\owned{x}`, String.raw`\newcommand{\owned}{x}`, String.raw`\catcode1=2`, String.raw`\usepackage{owned}`,
  String.raw`\end{document}`, String.raw`\unknownmacro{x}`]) {
  test(`unsafe authored command remains literal inside an enabled wrapper: ${payload}`, () => {
    const body = `\\boldsymbol{${payload}}`;
    const tex = reading(`\\[${body}\\]`);
    assert.ok(flat(tex).includes("\\textbackslash{}boldsymbol"));
    assert.ok(!tex.includes(`{${body}}`));
    const beforeFixedDocumentClose = tex.slice(0, tex.lastIndexOf("\\end{document}"));
    assert.ok(!beforeFixedDocumentClose.includes(payload), "an authored unsafe command never reaches executable TeX");
  });
}

test("fences, escaped wrappers and unclosed spans remain literal, not new executable notation", () => {
  const source = "```tex\n\\[\\boldsymbol x\\]\n```\n\n\\\\[\\boldsymbol y\\\\]\n\n$\\boldsymbol z";
  const tex = reading(source);
  assert.ok(flat(tex).includes("\\textbackslash{}boldsymbol"));
  for (const value of [String.raw`\boldsymbol x`, String.raw`\boldsymbol y`, String.raw`\boldsymbol z`]) assert.ok(!tex.includes(`{${value}}`));
});

test("original-input size bound cannot be evaded by shrinking many wrapper names into surrogates", () => {
  const math = String.raw`\boldsymbol{x}+`.repeat(1600) + "x";
  assert.ok(math.length > 20_000);
  const tex = reading(`\\[${math}\\]`);
  assert.ok(flat(tex).includes("\\textbackslash{}boldsymbol"));
  assert.ok(!tex.includes(`{${math}}`));
});

// v8: inert zero-argument relations, never a new source/manuscript grammar.
for (const [open, close] of [["\\[", "\\]"], ["$$", "$$"], ["\\(", "\\)"], ["$", "$"]]) {
  test("reading v8 typesets complete neutral relations exactly in " + open, () => {
    const math = String.raw`P(A\mid B)=q,\quad\mathbf u\perp\mathbf v,\quad\|\mathbf u\|=1`;
    const original = "Before " + open + math + close + ". After.";
    const rendered = reading(original);
    assert.ok(rendered.includes("{" + math + "}"));
    assert.ok(!flat(rendered).includes("\\textbackslash{}mid"));
    assert.ok(!flat(rendered).includes("\\textbackslash{}perp"));
    assert.equal(safeManuscriptMathPreview(math), undefined);
    assert.ok(flat(renderMarkdownBody(original)).includes("\\textbackslash{}mid"));
  });
}
test("reading relation aliases restore existing and added controls in exact order", () => {
  const math = String.raw`a\leq b,\quad P(A\mid B),\quad x\geq y,\quad\mathbf u\perp\mathbf v,\quad\overline{z}+\boldsymbol w`;
  assert.ok(reading("\\[" + math + "\\]").includes("{" + math + "}"));
});
for (const math of [
  String.raw`\left\mid x\right|`,
  String.raw`\left\perp x\right|`,
  String.raw`\big\mid x`,
  String.raw`\mid\input{outside}`,
  String.raw`\perp\write18{outside}`,
  String.raw`\mid\unknownmacro{x}`,
  String.raw`\mid\frac{x}`,
  String.raw`\perp\mathbf`,
  String.raw`\perpendicular{x}`,
  String.raw`\midpoint{x}`,
  String.raw`\perp@hidden{x}`,
]) {
  test("reading relations do not admit malformed, unsafe or prefix syntax: " + math, () => {
    const tex = reading("\\[" + math + "\\]");
    assert.ok(!tex.includes("{" + math + "}"));
    assert.ok(flat(tex).includes("\\textbackslash{}"));
  });
}
test("relation aliases cannot evade the original input-size bound or execute fenced text", () => {
  const large = String.raw`x\perp y+`.repeat(2600) + "z";
  assert.ok(large.length > 20_000);
  assert.ok(flat(reading("\\[" + large + "\\]")).includes("\\textbackslash{}perp"));
  const fenced = "~~~tex\n\\[P(A\\mid B)\\]\n~~~";
  assert.ok(flat(reading(fenced)).includes("\\textbackslash{}mid"));
});

// v9: two inert typography controls and a reading-only table layout choice.
// These graph/warehouse examples are not research results or saved task text.
for (const [open, close] of [["\\[", "\\]"], ["$$", "$$"], ["\\(", "\\)"], ["$", "$"]]) {
  test("reading v9 typesets neutral probability and boxed expressions exactly in " + open, () => {
    for (const math of [String.raw`\Pr(u\leftrightarrow v)=p`, String.raw`\boxed{q=x+y}`]) {
      const source = "Before " + open + math + close + ". After.";
      const original = source;
      const tex = reading(source);
      assert.ok(tex.includes("{" + math + "}"), math);
      assert.ok(!flat(tex).includes("\\textbackslash{}Pr"));
      assert.ok(!flat(tex).includes("\\textbackslash{}boxed"));
      assert.ok(tex.includes("Before ") && tex.includes(". After."));
      assert.equal(source, original);
    }
  });
}

test("probability and box opt-in preserves shared, ordinary Markdown and historical reading defaults", () => {
  for (const math of [String.raw`\Pr(E)=p`, String.raw`\boxed{q=x+y}`]) {
    assert.equal(safeManuscriptMathPreview(math), undefined);
    assert.equal(safeReadingMathPreview(math), undefined);
    assert.equal(safeReadingMathPreview(math, { boldsymbol: true, relationSymbols: true }), undefined);
    assert.equal(safeReadingMathPreview(math, { probabilityAndBoxes: true }), math);
    const source = "\\[" + math + "\\]";
    assert.ok(flat(renderMarkdownBody(source)).includes("\\textbackslash{}"));
    assert.ok(renderMarkdownBody(source, { probabilityAndBoxes: true }).includes("{" + math + "}"));
  }
  assert.equal(safeManuscriptMathPreview(String.raw`u\leftrightarrow v`), String.raw`u\leftrightarrow v`, "the relation was already supported");
});

test("all enabled aliases restore mixed original and existing target controls in order", () => {
  const math = String.raw`\det A+\Pr(E)+\overline{x}+\boxed{\overline y}+\boldsymbol{\boxed z},\quad a\leq b,\quad u\mid v,\quad p\perp q`;
  assert.equal(safeReadingMathPreview(math, { probabilityAndBoxes: true, boldsymbol: true, relationSymbols: true }), math);
  assert.ok(reading("\\[" + math + "\\]").includes("{" + math + "}"));
});

test("v9 typography reaches heading, table, list, prose and issues without altering the body", () => {
  const body = String.raw`## Graph \(\Pr(E)=p\)

| Item | Value |
| --- | --- |
| Warehouse | \(\boxed{q=x+y}\) |

- Graph \(\Pr(u\leftrightarrow v)\)

Prose \(\boxed{r=a+b}\).`;
  const original = body;
  const tex = reading(body, String.raw`Issue \(\Pr(F)=q\).`);
  for (const math of [String.raw`\Pr(E)=p`, String.raw`\boxed{q=x+y}`, String.raw`\Pr(u\leftrightarrow v)`, String.raw`\boxed{r=a+b}`, String.raw`\Pr(F)=q`])
    assert.ok(tex.includes("{" + math + "}"), math);
  assert.equal(body, original);
});

for (const math of [String.raw`\boxed`, String.raw`\boxed^2`, String.raw`\boxed_2`, String.raw`\boxed\ `,
  String.raw`\boxed\,`, String.raw`\boxed\frac{a}{b}`, String.raw`\boxed{\hat}`, String.raw`\boxed{`, String.raw`\boxed{x}}`,
  String.raw`\boxed{\left(x}`, String.raw`\left\Pr(E)\right)`, String.raw`\left\boxed{x}\right)`,
  String.raw`\Primal{x}`, String.raw`\boxedness{x}`, String.raw`\Pr@hidden{x}`, String.raw`\boxed{x^^41}`, String.raw`\boxed{x#1}`]) {
  test("v9 rejects missing operands, invalid delimiters and prefix syntax: " + math, () => {
    assert.equal(safeReadingMathPreview(math, { probabilityAndBoxes: true }), undefined);
    const tex = reading("\\[" + math + "\\]");
    assert.ok(!tex.includes("{" + math + "}"));
    assert.ok(flat(tex).includes("\\textbackslash{}"), "unsupported notation remains visible in full literal fallback");
  });
}

for (const payload of [String.raw`\input{secret}`, String.raw`\include{secret}`, String.raw`\write18{owned}`, String.raw`\csname input\endcsname`,
  String.raw`\def\owned{x}`, String.raw`\newcommand{\owned}{x}`, String.raw`\catcode1=2`, String.raw`\usepackage{owned}`,
  String.raw`\end{document}`, String.raw`\unknownmacro{x}`]) {
  test("v9 never executes unsafe or unknown commands nested in an enabled box: " + payload, () => {
    const math = String.raw`\Pr(E)+\boxed{` + payload + "}";
    assert.equal(safeReadingMathPreview(math, { probabilityAndBoxes: true }), undefined);
    const tex = reading("\\[" + math + "\\]");
    assert.ok(flat(tex).includes("\\textbackslash{}boxed"));
    assert.ok(!tex.includes("{" + math + "}"));
    assert.ok(!tex.slice(0, tex.lastIndexOf("\\end{document}")).includes(payload));
  });
}

test("v9 retains the original character bound and does not interpret fences, escapes or unclosed spans", () => {
  for (const large of [String.raw`\boxed{x}+`.repeat(2300) + "x", String.raw`\Pr(E)+`.repeat(3000) + "p"]) {
    assert.ok(large.length > 20_000);
    assert.equal(safeReadingMathPreview(large, { probabilityAndBoxes: true }), undefined);
    assert.ok(!reading("\\[" + large + "\\]").includes("{" + large + "}"));
  }
  for (const source of ["```tex\n\\[\\boxed{x}\\]\n```", "~~~tex\n\\[\\Pr(E)\\]\n~~~",
    String.raw`\\[\boxed{x}\\]`, String.raw`$\Pr(E)`]) {
    const tex = reading(source);
    assert.ok(flat(tex).includes("\\textbackslash{}"));
    assert.ok(!tex.includes(String.raw`{\boxed{x}}`));
    assert.ok(!tex.includes(String.raw`{\Pr(E)}`));
  }
});

test("reading v9 lays out long parenthesized graph and warehouse parameter lists as complete ordered row details", () => {
  const graph = Array.from({ length: 16 }, (_, i) => `p_{${i + 1}}`).join(",");
  const warehouse = Array.from({ length: 16 }, (_, i) => `w_{${i + 1}}`).join(",");
  assert.ok(graph.length >= 80 && warehouse.length >= 80);
  const body = `| Domain | Parameters | Result |\n| --- | --- | --- |\n| Graph | \\(${graph}\\) | graph-end |\n| Warehouse | \\(${warehouse}\\) | warehouse-end |`;
  assert.ok(body.split("\n").every(line => line.length < 450), "only the new math-length criterion can choose row details");
  const original = body;
  const tex = reading(body);
  assert.ok(tex.includes("Table rendered as row details"));
  assert.ok(!renderMarkdownBody(body).includes("Table rendered as row details"), "the ordinary historical layout is unchanged");
  for (const math of [graph, warehouse]) assert.ok(tex.includes("{" + math + "}"), "no parameter is omitted or regrouped");
  const ordered = ["\\subsection*{Row 1}", "Graph", "{" + graph + "}", "graph-end", "\\subsection*{Row 2}", "Warehouse", "{" + warehouse + "}", "warehouse-end"];
  let position = -1;
  for (const piece of ordered) { position = tex.indexOf(piece, position + 1); assert.ok(position >= 0, piece); }
  assert.equal(body, original);
});

test("two-column parenthesized math uses its narrower layout while the dollar rule retains its 80-character boundary", () => {
  const tableBody = (cell: string) => `| Item | Values |\n| --- | --- |\n| Warehouse | ${cell} |`;
  for (const length of [79, 80]) {
    const math = "q=" + "a".repeat(length - 2);
    assert.equal(math.length, length);
    const body = tableBody("\\(" + math + "\\)");
    const historical = renderMarkdownBody(body);
    assert.equal(renderMarkdownBody(body, { parenthesizedTableMath: false }), historical);
    assert.equal(reading(body).includes("Table rendered as row details"), length >= 45);
    assert.equal(renderMarkdownBody(body, { parenthesizedTableMath: true }).includes("Table rendered as row details"), length >= 45);
    const dollarBody = tableBody("$" + math + "$");
    assert.equal(renderMarkdownBody(dollarBody, { parenthesizedTableMath: true }), renderMarkdownBody(dollarBody), "the original dollar-layout bytes remain unchanged");
    assert.equal(renderMarkdownBody(dollarBody).includes("Table rendered as row details"), length >= 80);
  }
});

for (const [columns, threshold] of [[2, 45], [3, 30]]) {
  test(`reading parenthesized table math uses the exact ${threshold}-character boundary for ${columns} columns`, () => {
    for (const length of [threshold - 1, threshold]) {
      const math = (columns === 2 ? "p=" : "w=") + "x,".repeat(Math.floor((length - 3) / 2)) + (length % 2 ? "x" : "xy");
      const otherMath = math.replaceAll("x", "y");
      assert.equal(math.length, length);
      assert.ok(length < 80, "these shorter expressions exercise the column-aware rule, not the former 80-character guard");
      const headers = ["Domain", "Parameters", ...(columns === 3 ? ["Status"] : [])];
      const first = ["Graph", "\\(" + math + "\\)", ...(columns === 3 ? ["graph-end"] : [])];
      const second = ["Warehouse", "\\(" + otherMath + "\\)", ...(columns === 3 ? ["warehouse-end"] : [])];
      const body = [headers, headers.map(() => "---"), first, second].map(row => "| " + row.join(" | ") + " |").join("\n");
      assert.ok(body.split("\n").every(line => line.length < 450));
      const original = body, historical = renderMarkdownBody(body), tex = reading(body);
      assert.equal(renderMarkdownBody(body, { parenthesizedTableMath: false }), historical);
      assert.ok(!historical.includes("Table rendered as row details"));
      assert.equal(tex.includes("Table rendered as row details"), length >= threshold);
      assert.equal(renderMarkdownBody(body, { parenthesizedTableMath: true }).includes("Table rendered as row details"), length >= threshold);
      assert.equal(tex.includes("\\begin{longtable}"), length < threshold);
      const ordered = ["Graph", "{" + math + "}", ...(columns === 3 ? ["graph-end"] : []),
        "Warehouse", "{" + otherMath + "}", ...(columns === 3 ? ["warehouse-end"] : [])];
      let position = -1;
      for (const piece of ordered) { position = tex.indexOf(piece, position + 1); assert.ok(position >= 0, piece); }
      assert.equal(body, original, "every source cell remains unchanged and in order");
    }
  });
}

test("table layout does not mistake code, links, escaped delimiters or unclosed notation for a long math span", () => {
  const math = "q=" + "a".repeat(90);
  const tableBody = (cell: string) => `| Item | Values |\n| --- | --- |\n| Graph | ${cell} |`;
  for (const cell of ["`\\(" + math + "\\)`", "[Manual](https://example.invalid/\\(" + math + "\\))",
    "\\\\(" + math + "\\\\)", "\\(" + math]) {
    const body = tableBody(cell);
    const historical = renderMarkdownBody(body);
    assert.ok(!historical.includes("Table rendered as row details"));
    assert.equal(renderMarkdownBody(body, { parenthesizedTableMath: true }), historical);
  }
  const unsafe = String.raw`\input{outside}+` + "a".repeat(90);
  const tex = reading(tableBody("\\(" + unsafe + "\\)"));
  assert.ok(tex.includes("Table rendered as row details"));
  assert.ok(flat(tex).includes("\\textbackslash{}input"));
  assert.ok(!tex.includes("{" + unsafe + "}"), "a readability choice cannot authorize unsafe TeX");
});

test("a header-only table retains its complete neutral headings and 50-character math under the reading opt-in", () => {
  const math = "p=" + "x,".repeat(23) + "xy";
  assert.equal(math.length, 50);
  const body = `| Graph \\(${math}\\) | Warehouse heading |\n| --- | --- |`;
  const original = body, historical = renderMarkdownBody(body);
  assert.ok(historical.includes("\\begin{longtable}"));
  assert.ok(historical.includes("{" + math + "}") && historical.includes("Warehouse heading"));
  assert.equal(renderMarkdownBody(body, { parenthesizedTableMath: true }), historical, "an empty data section must not discard the only recorded cells");
  assert.equal(renderMarkdownBody(body, { parenthesizedTableMath: false }), historical);
  const tex = reading(body);
  assert.ok(tex.includes(historical), "the complete historical table remains in the reading document");
  assert.ok(!tex.includes("Table rendered as row details"));
  assert.equal(body, original);
});

test("adding one neutral data row still permits column-aware details with every header and value retained", () => {
  const math = "p=" + "x,".repeat(23) + "xy";
  const body = `| Graph \\(${math}\\) | Warehouse heading |\n| --- | --- |\n| graph-data | warehouse-data |`;
  const original = body, historical = renderMarkdownBody(body);
  assert.ok(!historical.includes("Table rendered as row details"));
  const tex = renderMarkdownBody(body, { parenthesizedTableMath: true });
  assert.ok(tex.includes("Table rendered as row details"));
  let position = -1;
  for (const piece of ["Graph ", "{" + math + "}", "graph-data", "Warehouse heading", "warehouse-data"]) {
    position = tex.indexOf(piece, position + 1);
    assert.ok(position >= 0, piece);
  }
  assert.ok(reading(body).includes(tex));
  assert.equal(body, original);
});
