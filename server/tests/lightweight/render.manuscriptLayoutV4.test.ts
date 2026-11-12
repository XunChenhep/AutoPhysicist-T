// Neutral typography/security fixtures only: no task, scientific calculation, API or compiler.
import assert from "node:assert/strict";
import test from "node:test";
import { safeManuscriptMathPreview } from "../../src/services/sourceAuthorityLatexRenderer.js";
import { LIGHTWEIGHT_DIFFERENCES, MANUSCRIPT_RENDERER, manuscriptArticleTex, markdownManuscriptTex, NO_DIFFERENCES } from "../../src/lightweight/render/manuscript/article.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { manuscriptCellMathRows } from "../../src/lightweight/render/manuscript/cellMathLayout.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";

const article = (body: string) => manuscriptArticleTex({ title: "Neutral layout", abstract: "",
  sections: [{ heading: "Appendix A. Control", text: body }, { heading: "Appendix B. Notes", text: "Later section." }],
  bibliography: [{ id: "r", citation: "A. Author, [entry](https://example.invalid/id)." }] });

test("two-column compatibility retains its page-guarded in-flow strip without decorative rules", () => {
  const body = String.raw`Z(t)=\frac{b}{c^2+d^2}\left[d^2\sin(dt)+cd\cos(dt)-cd e^{-ct}\right].`;
  const tex = manuscriptArticleTex({ title: "Neutral layout", abstract: "", sections: [{ heading: "Appendix A. Control",
    text: `Before equation.\n\\[${body}\\]\nAfter equation.` }, { heading: "Appendix B. Notes", text: "Later section." }],
    bibliography: [{ id: "r", citation: "A. Author." }] }, [], [], { ...LIGHTWEIGHT_DIFFERENCES, singleColumn: false });
  assert.equal(MANUSCRIPT_RENDERER, "lightweight-manuscript-v23");
  assert.ok(tex.includes("\\onecolumngrid\\penalty\\z@\n\\setbox\\APManuscriptWideEquationBox\\vbox{\\hsize\\textwidth\\linewidth\\textwidth"));
  assert.ok(tex.includes("\\ifdim\\dimen@>\\dimexpr\\pagegoal-\\pagetotal-\\pagedepth\\relax\\newpage\\fi"));
  assert.ok(tex.includes("\\ifdim\\dimen@>\\textheight\\unvbox\\APManuscriptWideEquationBox"), "a long explanatory paragraph remains breakable");
  assert.ok(tex.includes("\\prep@math@patch\\APManuscriptEquationBody{#1}{#2}{#3}"));
  assert.ok(tex.includes("\\twocolumngrid\\penalty\\z@\\deadcycles\\z@\\global\\@ignoretrue\\@endpetrue\\endgroup}"));
  assert.ok(!tex.includes("\\maxdeadcycles"), "actual output loops retain TeX's default limit");
  assert.ok(!tex.includes("\\cleaders") && !tex.includes("\\onecolumngrid\\vskip"), "the strip adds no decorative vertical padding");
  assert.ok(!tex.includes("\\begin{widetext}") && !tex.includes("\\hrule"), "no visible wide-display decoration can cross a formula");
  assert.ok(!tex.includes("\\let\\hrule") && !tex.includes("\\def\\hrule") && !tex.includes("\\let\\vrule") && !tex.includes("\\def\\vrule"), "table and mathematical TeX primitives are never globally suppressed");
  assert.ok(!tex.includes("\\begin{figure*}[tbp]"), "math must not enter a deferred float queue");
  assert.ok(tex.indexOf(body) < tex.indexOf("After equation.") && tex.indexOf("After equation.") < tex.indexOf("\\section*{Appendix B."));
  assert.ok(tex.indexOf(body) < tex.indexOf("\\begin{thebibliography}"));
});

test("single-column display math stays in the page grid, with complete notation and ordinary table rules", () => {
  const expression = String.raw`\begin{aligned}Q&=\left[\frac{a}{b}+\frac{c}{d}\right]\\& |u|+|v|\le2\end{aligned}`;
  const tex = article(`Before.\n\\[${expression}\\]\nAfter.\n\n| Input | Output |\n|---|---|\n| Alpha | 17 |`);
  assert.match(tex, /\\documentclass\[aps,prd,onecolumn,10pt,tightenlines,/);
  assert.doesNotMatch(tex, /\\(?:onecolumngrid|twocolumngrid|begin\{(?:figure|table|longtable)\*\})/);
  assert.ok(tex.includes("\\else\\APManuscriptEquationBody{#1}{#2}{#3}\\fi}"));
  assert.ok(tex.includes(`{${expression}}`), "no mathematical operand, relation or row is rewritten by rule removal");
  assert.ok(tex.includes("\\toprule") && tex.includes("\\midrule") && tex.includes("\\bottomrule"), "table rules retain their existing rendering path");
  assert.ok(tex.indexOf(expression) < tex.indexOf("After."));
});

test("safe table sets wrap only at complete top-level separators with a 90 percent readable floor", () => {
  const body = String.raw`u\in\{0.02,0.2\},\ \Theta\in\{0.004,0.04,0.4\}`;
  assert.equal(safeManuscriptMathPreview(body), body);
  const tex = article(`| Setting | Domain |\n| --- | --- |\n| Neutral | $${body}$ |`);
  assert.ok(tex.includes(`\\APManuscriptCellMath{${body}}{\\begin{aligned}`));
  assert.ok(tex.includes(String.raw`& u\in\{0.02,0.2\}, \\`));
  assert.ok(tex.includes(String.raw`& \ \Theta\in\{0.004,0.04,0.4\}`));
  assert.ok(tex.includes("1.05\\linewidth") && tex.includes("\\resizebox{0.95\\linewidth}{!}"));
  assert.ok(!tex.includes("\\tiny") && !tex.includes("\\scriptsize"));
  assert.ok(tex.includes("#3\\else"), "larger-than-floor math retains the complete raw fallback");
});

test("a signed complex numeric cell may wrap at its binary sign without changing either term", () => {
  for (const [body, rows] of [["-0.009173-0.08735i", ["-0.009173", "-0.08735i"]], ["+.00032 + 0.0026i", ["+.00032 ", "+ 0.0026i"]]] as const) {
    assert.deepEqual(manuscriptCellMathRows(body), rows);
    assert.equal(rows.join(""), body);
    const tex = article(`| Key | Value |\n| --- | --- |\n| Neutral | \\(${body}\\) |`);
    assert.ok(tex.includes(`\\APManuscriptCellMath{${body}}{\\begin{aligned}\n& ${rows[0]} \\\\\n& ${rows[1]}`));
  }
  for (const body of ["-0.001", "1e-10+2i", "-1-2i^2", "(1-2i)"])
    assert.deepEqual(manuscriptCellMathRows(body), [body]);
});

test("a measured scientific-notation cell can keep its entire signed mantissa and exponent on two rows", () => {
  for (const [body, rows] of [[String.raw`-3.746238190\times10^{-12}`, ["-3.746238190", String.raw`\times10^{-12}`]],
    [String.raw`+ .1234567890 \times 10^{+14}`, ["+ .1234567890 ", String.raw`\times 10^{+14}`]]] as const) {
    assert.equal(safeManuscriptMathPreview(body), body);
    assert.deepEqual(manuscriptCellMathRows(body), [body], "previous layout policy");
    assert.deepEqual(manuscriptCellMathRows(body, true), rows);
    assert.equal(rows.join(""), body);
    const tex = article("| Key | Value |\n| --- | --- |\n| Neutral | \\(" + body + "\\) GeV |");
    assert.ok(tex.includes("\\APManuscriptCellMath{" + body + "}{\\begin{aligned}\n& " + rows[0] + " \\\\\n& " + rows[1]));
    assert.ok(tex.includes(" GeV"), "surrounding units remain attached to the cell");
  }
  for (const body of [String.raw`-a\times10^{n}`, String.raw`-3.0\times10^{-2}+x`, String.raw`-3.0\times10^{2+1}`])
    assert.deepEqual(manuscriptCellMathRows(body, true), [body], "only complete decimal scientific notation gains a new row");
});

test("scalar cell behavior and unsafe math remain under the unchanged closed grammar", () => {
  const tex = article("| Key | Value |\n| --- | --- |\n| scalar | $x=1$ |\n| unsafe | $\\input{secret}$ |");
  assert.ok(tex.includes("\\APManuscriptCellMath{x=1}{}{"));
  assert.equal(safeManuscriptMathPreview(String.raw`\input{secret}`), undefined);
  assert.ok(!tex.includes("\\input{secret}"));
  assert.ok(tex.replaceAll("\\allowbreak{}", "").includes("\\textbackslash{}input\\{secret\\}"));
});

test("closed HTTP references display the authored label and complete escaped URL without changing citation identity", () => {
  const markdown = "# Neutral\n\n## Body\nSee [entry](https://example.invalid/a_(b)?x=1&y=2).\n\n## References\n1. A. Author, [entry](https://example.invalid/id).";
  const parsed = manuscriptFromMarkdown(markdown), before = structuredClone(parsed);
  const tex = markdownManuscriptTex(markdown);
  assert.deepEqual(parsed, before);
  assert.equal(parsed.bibliography[0].citation, "A. Author, [entry](https://example.invalid/id).");
  assert.ok(!tex.includes("[entry](https"));
  assert.ok(tex.includes("entry ({\\ttfamily\\NoCaseChange{"));
  assert.ok(tex.replaceAll("\\allowbreak{}", "").includes("https://example.invalid/a\\_(b)?x=1\\&y=2"));
  assert.ok(tex.includes("\\bibitem{reference-1} A. Author, entry"));
  assert.ok(!tex.includes("\\href") && !tex.includes("\\input{"));
});

test("unsupported links and code examples stay inert; link labels cannot execute commands", () => {
  const tex = article("[bad](javascript:alert(1)) [local](file.txt) [open](https://example.invalid\n"
    + "`[code](https://example.invalid/id)` and [\\input{secret}](https://example.invalid/id).\n\n```text\n[fence](https://example.invalid/id)\n```");
  assert.ok(tex.includes("[bad](javascript:alert(1))") && tex.includes("[local](file.txt)"));
  assert.ok(tex.replaceAll("\\allowbreak{}", "").includes("[code](https://example.invalid/id)"));
  assert.ok(tex.replaceAll("\\allowbreak{}", "").includes("[fence](https://example.invalid/id)"));
  assert.ok(!tex.includes("\\input{secret}"));
  assert.ok(tex.includes("\\textbackslash{}input\\{secret\\} ({\\ttfamily\\NoCaseChange{"));
});

test("all new typography opt-ins are off on the exact historical article path", () => {
  const value = { title: "Neutral", abstract: "", sections: [{ heading: "Body", text: String.raw`\[x=y\] [entry](https://example.invalid)` }], bibliography: [] };
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value, [], []));
  assert.equal(LIGHTWEIGHT_DIFFERENCES.boundedMath, true);
  assert.deepEqual([NO_DIFFERENCES.inFlowWideMath, NO_DIFFERENCES.wrappedCellMath, NO_DIFFERENCES.markdownLinks], [false, false, false]);
});

for (const body of [String.raw`x\in\{1,2\},\ y\in\{3,4\}`, String.raw`\frac{a,b}{c+d},\ \dot{x}=1`,
  String.raw`\frac{a}{b},\mathcal D=2;z=3`, String.raw`\left[\frac{a,b}{c}\right],x=1`, String.raw`\sqrt[n]{a,b},c=2`])
  test(`cell row boundaries preserve grouped operands and exact token bytes: ${body}`, () => {
    assert.ok(safeManuscriptMathPreview(body));
    const rows = manuscriptCellMathRows(body);
    assert.equal(rows.join(""), body);
    assert.ok(rows.length >= 2);
    assert.ok(rows.every(row => !row.endsWith("\\")), "a control-space or command cannot be cut in half");
    if (body.includes("a,b")) assert.ok(rows.some(row => row.includes("a,b")), "operand commas are not row separators");
  });

for (const body of [String.raw`|x,y|`, String.raw`\{x,y`, String.raw`\frac{x,y}{z}`, String.raw`x,`, String.raw`x=1`])
  test(`ambiguous, grouped or terminal separators do not invent a cell row: ${body}`, () => {
    assert.deepEqual(manuscriptCellMathRows(body), [body]);
  });

for (const command of ["frac", "dfrac", "tfrac", "binom", "dbinom", "tbinom"])
  for (const operands of [", a", "a b", "{a} b", "a {b}"])
    test(`two-operand macro without two explicit groups never gains a row boundary: ${command} ${operands}`, () => {
      const body = `\\${command} ${operands}, b=2`;
      assert.ok(safeManuscriptMathPreview(body), "the existing grammar accepts these complete token arguments");
      assert.deepEqual(manuscriptCellMathRows(body), [body]);
      const tex = article(`| Key | Expression |\n| --- | --- |\n| Neutral | $${body}$ |`);
      assert.ok(tex.includes(`\\APManuscriptCellMath{${body}}{}{`), "full original expression is measured, never cut by aligned rows");
    });

for (const command of ["over", "rm", "cal", "scriptstyle", "scriptscriptstyle", "textstyle", "displaystyle"])
  test(`legacy infix or scope declaration stays whole: ${command}`, () => {
    const body = command === "over" ? String.raw`a\over b,c` : `\\${command} x,y`;
    assert.ok(safeManuscriptMathPreview(body));
    assert.deepEqual(manuscriptCellMathRows(body), [body]);
  });

test("nested ungrouped operand macros and escaped control tokens are never guessed into new rows", () => {
  for (const body of [String.raw`\dot\frac{a}{b},c`, String.raw`\mathcal\binom{a}{b},c`, String.raw`\sqrt\frac{a}{b},c`,
    String.raw`\dot{\frac , a},b=2`, String.raw`\\over x,y`, String.raw`\\\over x,y`])
    assert.deepEqual(manuscriptCellMathRows(body), [body], body);
  for (const command of ["frac", "dfrac", "tfrac", "binom", "dbinom", "tbinom"]) {
    const body = `\\${command}{a,b}{c},d=2`;
    assert.ok(safeManuscriptMathPreview(body));
    assert.deepEqual(manuscriptCellMathRows(body), [`\\${command}{a,b}{c},`, "d=2"]);
  }
});
