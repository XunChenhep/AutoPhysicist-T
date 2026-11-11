// Presentation/security only. No engine, scientific judgment, compiler or API.
import assert from "node:assert/strict";
import test from "node:test";
import { safeManuscriptMathPreview } from "../../src/services/sourceAuthorityLatexRenderer.js";
import { LIGHTWEIGHT_DIFFERENCES, manuscriptArticleTex, markdownManuscriptPresentation, NO_DIFFERENCES } from "../../src/lightweight/render/manuscript/article.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";
import { manuscriptCellMathRows } from "../../src/lightweight/render/manuscript/cellMathLayout.js";

const article = (body: string, options = LIGHTWEIGHT_DIFFERENCES) => manuscriptArticleTex({ title: "Synthetic presentation", abstract: "",
  sections: [{ heading: "Body", text: body }], bibliography: [] }, [], [], options);
const only = (body: string, option: "safeMathWrappers" | "boundedMath" | "basicEmphasis") => article(body, { ...NO_DIFFERENCES, [option]: true });

test("future wrappers validate nested complete operands and restore original boxed/boldsymbol/overline commands", () => {
  const body = String.raw`\boxed{p=\frac{Ts+\mu\rho-C}{4}},\quad \boldsymbol{x}^2+\overline{y}+\boxed{\boldsymbol{z}}`;
  assert.equal(safeManuscriptMathPreview(body), undefined, "protected shared grammar unchanged");
  assert.ok(only(`\\[${body}\\]`, "safeMathWrappers").includes(`\\APManuscriptEquation{}{${body}}{}`));
  assert.ok(article(`\\[${body}\\]`).includes(body));
});

test("manuscript v23 preserves exact unbraced boldsymbol atoms through the closed operand grammar", () => {
  const inline = String.raw`\boldsymbol\eta_2+\overline{b}+\boldsymbol v`;
  const display = String.raw`\begin{aligned}\boldsymbol\eta&=\boldsymbol v\\\boldsymbol{b}&=\overline{b}\end{aligned}\tag{7}`;
  const result = markdownManuscriptPresentation("# Neutral vectors\n\n## Body\n\n"
    + "Before \\(" + inline + "\\), after.\n\n\\[" + display + "\\]");
  assert.deepEqual(result.warnings, []);
  assert.ok(result.tex.includes("\\APManuscriptInlineMath{" + inline + "}{"));
  assert.ok(result.tex.includes("\\APManuscriptEquation{}{" + display + "}{"));
  assert.equal(safeManuscriptMathPreview(inline), undefined, "the protected grammar itself stays unchanged");
  assert.ok(article("\\(" + inline + "\\)", { ...LIGHTWEIGHT_DIFFERENCES, singleTokenBoldsymbol: false })
    .includes("\\APManuscriptRawMath{"), "the preceding presentation policy remains opt-out compatible");
});

test("single-token boldsymbol never consumes a macro operand, control symbol or incomplete token", () => {
  for (const body of [String.raw`\boldsymbol`, String.raw`\boldsymbol^2`, String.raw`\boldsymbol\ `,
    String.raw`\boldsymbol\dot{x}`, String.raw`\boldsymbol\operatorname{Re}`, String.raw`\boldsymbol\left(x\right)`,
    String.raw`\boldsymbol\eta@unsafe`, String.raw`\boxed x`, String.raw`\boldsymbol\input{secret}`,
    String.raw`\boldsymbol v+\write18{run}`, String.raw`\boldsymbol v% hidden`, String.raw`\boldsymbol v^^41`]) {
    const tex = article("\\(" + body + "\\)");
    assert.ok(tex.includes("\\APManuscriptRawMath{"), body);
    assert.ok(!tex.includes(body), "the unvalidated source remains inert: " + body);
  }
});

test("length-promoted inline math keeps one adjacent sentence punctuation mark without changing explicit displays", () => {
  const body = String.raw`F(\boldsymbol\theta)=` + String.raw`\,a_{1234567890}`.repeat(7);
  for (const punctuation of [".", ","]) {
    const source = `Let \\(${body}\\)${punctuation} then continue.`;
    const current = article(source);
    assert.ok(current.includes(`\\APManuscriptEquation{}{${body}${punctuation}}{}`));
    assert.ok(current.includes("then continue."));
    assert.ok(!current.includes(`\n${punctuation} then continue.`));
    assert.ok(article(source, { ...LIGHTWEIGHT_DIFFERENCES, promotedInlinePunctuation: false })
      .includes(`\\APManuscriptEquation{}{${body}}{}`));
  }
  for (const source of [`\\[${body}\\]. Explicit display.`, `\\(${body}\\)... Compound punctuation.`, `\\(${body}\\),12 Remaining digits.`]) {
    assert.ok(article(source).includes(`\\APManuscriptEquation{}{${body}}{}`));
  }
});

test("complex operators preserve their exact tokens, mixed with already accepted operators", () => {
  const expressions = [String.raw`\arg(q_b)\approx-178.7^\circ`, String.raw`\Re(q_b)<0`, String.raw`\Im z+\det A`];
  const result = markdownManuscriptPresentation(`# Neutral\n\n## Body\n\n${expressions.map(body => `\\(${body}\\)`).join(" and ")}`);
  assert.deepEqual(result.warnings, []);
  for (const body of expressions) assert.ok(result.tex.includes(`\\APManuscriptInlineMath{${body}}{`));
  assert.equal(safeManuscriptMathPreview(expressions[0]), undefined, "the protected shared grammar is unchanged");
  for (const unsafe of [String.raw`\Re\input{secret}`, String.raw`\argFoo(z)`, String.raw`\left\Im z\right)`]) {
    const tex = article(`\\(${unsafe}\\)`);
    assert.ok(tex.includes("\\APManuscriptRawMath{"));
    assert.ok(!tex.includes(unsafe));
  }
});

test("script-font typography preserves exact grouped/single operands and mixed existing font/wrapper controls", () => {
  const body = String.raw`\mathscr H+\mathcal K+\boxed{\mathscr{A}+\boldsymbol{x}}+\overline{y}+\mathscr{B_2}`;
  assert.equal(safeManuscriptMathPreview(body), undefined, "protected shared grammar remains unchanged");
  const tex = only(`\\[${body}\\]`, "safeMathWrappers");
  assert.ok(tex.includes(`\\APManuscriptEquation{}{${body}}{}`));
  assert.equal((tex.match(/\\usepackage\{mathrsfs\}/g) ?? []).length, 1);
  assert.ok(tex.indexOf("\\usepackage{mathrsfs}") < tex.indexOf("\\begin{document}"));
  assert.ok(!only(String.raw`\[\mathcal H+\overline{x}\]`, "safeMathWrappers").includes("\\usepackage{mathrsfs}"));
});

test("script font works in inline, aligned tagged and bounded-cell contexts without changing its symbol or tag", () => {
  const inline = article(String.raw`The operator \(\mathscr R\) is specified.`);
  assert.ok(inline.includes(String.raw`\APManuscriptInlineMath{\mathscr R}{`));
  const aligned = String.raw`\begin{aligned}x&=\mathscr P_2\\y&=\mathcal{Q}\end{aligned}\tag{7}`;
  assert.ok(article(`\\[${aligned}\\]`).includes(`\\APManuscriptEquation{}{${aligned}}{}`));
  const row = String.raw`\mathscr{A+B},\mathcal C;\mathscr D`;
  assert.equal(manuscriptCellMathRows(row).join(""), row);
  assert.deepEqual(manuscriptCellMathRows(String.raw`\mathscr\mathcal{H},x`), [String.raw`\mathscr\mathcal{H},x`]);
});

for (const body of [String.raw`\mathscr`, String.raw`\mathscr^2`, String.raw`\mathscr\hat{x}`, String.raw`\mathscr{H`,
  String.raw`\mathscr{\input{secret}}`, String.raw`\mathscr{X\write18{run}}`, String.raw`\mathscrX{H}`,
  String.raw`\mathscr{\csname input\endcsname}`, String.raw`\mathscr{X% hidden}`, String.raw`\mathscr{X^^41}`])
  test(`script-font extension rejects incomplete/unknown executable syntax: ${body}`, () => {
    const tex = article(`\\[${body}\\]`);
    assert.ok(tex.includes("\\APManuscriptRawMath{"));
    assert.ok(tex.includes("\\textbackslash{}"));
    assert.ok(!tex.includes("\\usepackage{mathrsfs}"));
    assert.ok(!tex.includes("\\input{secret}") && !tex.includes("\\write18{run}") && !tex.includes("\\csname input"));
  });

test("script-font dependency is enabled only by complete rendered controls and every-off parity stays exact", () => {
  const escaped = String.raw`\begin{aligned}x&=y\\mathscr{H}\end{aligned}`;
  assert.equal(only(`\\[${escaped}\\]`, "safeMathWrappers"), article(`\\[${escaped}\\]`, NO_DIFFERENCES));
  for (const body of [String.raw`Literal \mathscr H`, "`\\mathscr H`", "```tex\n\\mathscr H\n```"])
    assert.ok(!article(body).includes("\\usepackage{mathrsfs}"));
  const value = { title: "Neutral fonts", abstract: "", sections: [{ heading: "Body", text: String.raw`\[\mathscr H\]` }], bibliography: [] };
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value, [], []));
});

for (const body of [String.raw`\boxed`, String.raw`\boxed x`, String.raw`\boldsymbol^2`, String.raw`\boxed{\input{secret}}`,
  String.raw`\boxed{\boldsymbol{\write18{run}}}`, String.raw`\boxed{\csname input\endcsname}`, String.raw`\boxed{\frac{1}}`,
  String.raw`\boldsymbol{\hat}`, String.raw`\boxed{x% hidden}`, String.raw`\boxed{x#1}`, String.raw`\boxed{x^^41}`, String.raw`\boxed{x`])
  test(`future wrapper fails closed without losing raw source: ${body}`, () => {
    const tex = only(`\\[${body}\\]`, "safeMathWrappers");
    assert.ok(!tex.includes(`{${body}}{}`));
    assert.ok(tex.includes("\\textbackslash{}"));
    assert.ok(!tex.includes("\\input{secret}") && !tex.includes("\\write18{run}") && !tex.includes("\\csname input"));
  });

test("escaped control symbols cannot masquerade as wrappers and wrapper option alone does not change layout", () => {
  const body = String.raw`\begin{aligned}x&=y\\boxed{x}\end{aligned}`;
  assert.equal(only(`\\[${body}\\]`, "safeMathWrappers"), article(`\\[${body}\\]`, NO_DIFFERENCES));
  assert.ok(!only("$x$", "safeMathWrappers").includes("\\APManuscriptInlineMath"));
});

test("bounded math measures every prose inline and displays at normal size, with full-width and full raw fallback", () => {
  const tuple = String.raw`(a,b,d,c,k,G_5)=(0.204,0.013,-0.173,-0.264,-0.824,0.400)`;
  const tex = only(`Before \\(${tuple}\\). After.\n\\[${"W".repeat(180)}\\]`, "boundedMath");
  assert.ok(tex.includes(`\\APManuscriptInlineMath{${tuple}}{`));
  assert.ok(tex.includes("\\hfil\\penalty500\\hfilneg\\usebox"));
  assert.ok(tex.includes("0.90\\columnwidth") && tex.includes("0.95\\textwidth"));
  assert.ok(tex.includes("\\begin{figure*}[tbp]"));
  assert.ok(tex.includes("\\APManuscriptRawMath{\\if") && tex.includes("(#1) \\fi #4}"));
  assert.ok(tex.includes("Before ") && tex.includes(". After."));
  assert.ok(!/\\(?:resizebox|scalebox)|\\tiny/.test(tex));
});

test("unsupported multiline math is one complete inert raw block with glyph-safe breaks; all characters survive", () => {
  const raw = String.raw`\[` + "\n" + String.raw`\unknownmacro{abcdefghijklmnopqrstuvwxyz}\input{secret}` + "\n" + String.raw`\]`;
  const tex = only(raw, "boundedMath");
  assert.ok(tex.includes("\\APManuscriptRawMath{"));
  assert.ok(tex.includes("\\newline{}") && tex.includes("\\allowbreak{}"));
  assert.ok(tex.includes("\\textbackslash{}"));
  assert.ok(!tex.includes("\\input{secret}"));
  const unbroken = tex.replaceAll("\\allowbreak{}", "");
  assert.equal((unbroken.match(/abcdefghijklmnopqrstuvwxyz/g) ?? []).length, 1);
  assert.ok(unbroken.includes("\\textbackslash{}input\\{secret\\}"));
});

test("basic emphasis interprets ordinary prose only, keeps raw code/fences/math and never executes text", () => {
  // The independent original basicEmphasis opt-in keeps its literal-code
  // contract; default M85 inline-code typography is tested separately.
  const tex = article("*Exploratory paper draft.* **31**. `*code* $x$` and $x*y$\n\n```text\n*literal* $z$\n```\n\n*\\input{secret}*.", { ...LIGHTWEIGHT_DIFFERENCES, fencedCode: false, inlineMarkup: false });
  assert.ok(tex.includes("\\emph{Exploratory paper draft.}") && tex.includes("\\textbf{31}"));
  assert.ok(tex.includes("`*code* \\$x\\$`"));
  assert.ok(tex.includes("*literal* \\$z\\$"));
  assert.ok(tex.includes("\\APManuscriptInlineMath{x*y}"));
  assert.ok(tex.includes("\\emph{\\textbackslash{}input\\{secret\\}}") && !tex.includes("\\input{secret}"));
  const off = article("*draft* **31**", NO_DIFFERENCES);
  assert.ok(off.includes("*draft* **31**") && !off.includes("\\emph{draft}"));
});

test("ambiguous/unclosed/escaped/multiline emphasis is literal and the every-off article remains byte-identical", () => {
  const body = "2 * x * 3, ***ambiguous***, *unclosed, \\*escaped*, *two\nlines*, **bad*.";
  const tex = only(body, "basicEmphasis");
  assert.ok(!tex.includes("\\emph{") && !tex.includes("\\textbf{"));
  const value = { title: "*title*", abstract: "", sections: [{ heading: "Body", text: String.raw`\[\boxed{x}\]` + body }], bibliography: [] };
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value, [], []));
  assert.deepEqual([NO_DIFFERENCES.safeMathWrappers, NO_DIFFERENCES.boundedMath, NO_DIFFERENCES.basicEmphasis], [false, false, false]);
});
