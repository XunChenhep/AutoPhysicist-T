// Neutral, pure presentation regressions. No task, provider, compiler or saved result.
import assert from "node:assert/strict";
import test from "node:test";
import { literalText, renderMarkdownBody } from "../../src/lightweight/render/markdown.js";
import { safeReadingMathPreview } from "../../src/lightweight/render/readingMath.js";
import { readingVersionTex, READING_VERSION_RENDERER } from "../../src/lightweight/render/readingVersion.js";
import { MANUSCRIPT_RENDERER, manuscriptArticleTex, markdownManuscriptPresentation,
  NO_DIFFERENCES } from "../../src/lightweight/render/manuscript/article.js";
import { renderSourceDigestJsonAsLatex, renderSourceFormulaLedgerJsonAsLatex,
  safeManuscriptMathPreview } from "../../src/services/sourceAuthorityLatexRenderer.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";

const enabled = { horizontalSpacing: true };
const flat = (tex: string) => tex.replaceAll("\\allowbreak{}", "");
const display = (body: string) => `Before.\n\n\\[${body}\\]\n\nAfter.`;

for (const body of [
  String.raw`\hspace{1em}x=y`, String.raw`x\hspace{.5em}=y`, String.raw`x=y\hspace{-0.25ex}`,
  String.raw`x\hspace*{+1pt}+y`, String.raw`x\hspace{0pt}+y`, String.raw`x\hspace{-0pt}+y`,
  String.raw`x\hspace{ 1.25 em }+y`, String.raw`x\hspace{1.em}+y`,
  String.raw`x\hspace{8em}+y`, String.raw`x\hspace{-8em}+y`,
  String.raw`x\hspace{16ex}+y`, String.raw`x\hspace{-16ex}+y`,
  String.raw`x\hspace{80pt}+y`, String.raw`x\hspace{-80pt}+y`,
  String.raw`x\quad\hspace{1em}+y\hspace*{2pt}\qquad z`,
  String.raw`\frac{x\hspace{1em}+y}{z}`, String.raw`x^{y\hspace{1pt}+z}`,
  String.raw`\begin{aligned}a&=b\\\hspace{1em}c&=d\end{aligned}`,
]) {
  test(`explicit horizontal-spacing opt-in retains the exact authored formula: ${body}`, () => {
    const before = body;
    assert.equal(safeManuscriptMathPreview(body, enabled), body);
    assert.equal(safeReadingMathPreview(body, enabled), body);
    assert.equal(body, before);
    const rendered = renderMarkdownBody(display(body), enabled);
    assert.ok(rendered.includes(`{${body}}`), "all operands and complete layout commands remain unchanged");
    assert.ok(rendered.includes("Before.") && rendered.includes("After."));
  });
}

test("line whitespace between the complete spacing command and its fixed dimension stays exact", () => {
  const body = "x\\hspace*\n{1em}+y";
  assert.equal(safeManuscriptMathPreview(body, enabled), body);
});

test("spacing composes with existing reading wrappers without changing existing overline tokens", () => {
  const body = String.raw`\boldsymbol{x}\hspace{1em}+\overline{y}\hspace*{2pt}`;
  assert.equal(safeReadingMathPreview(body, { ...enabled, boldsymbol: true }), body);
  assert.equal(safeReadingMathPreview(body, { boldsymbol: true }), undefined);
  assert.ok(renderMarkdownBody(display(body), { ...enabled, boldsymbol: true }).includes(`{${body}}`));
});

for (const body of [
  String.raw`x\hspace`, String.raw`x\hspace*`, String.raw`x\hspace1em`, String.raw`x\hspace{}`,
  String.raw`x\hspace**{1em}`, String.raw`x\hspace{1em`, String.raw`x\hspace{{1em}}`,
  String.raw`x\hspace{NaNem}`, String.raw`x\hspace{Infinitypt}`, String.raw`x\hspace{1e2pt}`,
  String.raw`x\hspace{1px}`, String.raw`x\hspace{1mu}`, String.raw`x\hspace{1cm}`,
  String.raw`x\hspace{8.0001em}`, String.raw`x\hspace{-8.0001em}`,
  String.raw`x\hspace{16.0001ex}`, String.raw`x\hspace{-16.0001ex}`,
  String.raw`x\hspace{80.0001pt}`, String.raw`x\hspace{-80.0001pt}`,
  String.raw`x\hspace{\linewidth}`, String.raw`x\hspace{\dimexpr1pt+2pt\relax}`,
  String.raw`x\hspace{1pt plus 2pt}`, String.raw`x\hspace{1pt minus 2pt}`,
  String.raw`x\hspace{1pt\input{outside}}`, String.raw`x\hspace{1pt\write18{outside}}`,
  String.raw`x\hspace{1pt\csname input\endcsname}`, String.raw`x\hspace{1pt\end{document}}`,
  String.raw`x\hspace{1pt% hidden}`, String.raw`x\hspace{1pt#1}`, String.raw`x\hspace{1pt^^41}`,
  String.raw`x\hspacex{1em}`, String.raw`x\hspace{1em}\unknown{x}`,
  String.raw`\frac\hspace{1em}{x}`, String.raw`\hat\hspace{1em}`, String.raw`x^\hspace{1em}`,
  String.raw`x_\hspace*{1em}`, String.raw`\frac{x}\hspace{1em}`, String.raw`\sqrt\hspace{1em}`,
  "x\\hspace{1\u00a0em}", "x\\hspace{1\nem}",
]) {
  test(`malformed, unsafe or out-of-bound spacing remains complete inert source: ${body}`, () => {
    assert.equal(safeManuscriptMathPreview(body, enabled), undefined);
    assert.equal(safeReadingMathPreview(body, enabled), undefined);
    const rendered = renderMarkdownBody(display(body), enabled);
    assert.ok(flat(rendered).includes("\\textbackslash{}"), "the unsupported source stays visible");
    assert.ok(!rendered.includes(`{${body}}`), "the unsupported complete formula is never executable math");
    assert.ok(rendered.includes("After."), "no following source is consumed");
  });
}

test("historical protected, Source and ordinary Markdown paths do not gain the opt-in syntax", () => {
  const body = String.raw`x\hspace{1em}+y`;
  assert.equal(safeManuscriptMathPreview(body), undefined);
  assert.equal(safeReadingMathPreview(body), undefined);
  assert.ok(flat(renderMarkdownBody(display(body))).includes("\\textbackslash{}hspace"));
  const artifact = { equations: [{ id: "neutral", environmentKind: "equation", sourceExactTex: body }] };
  const before = JSON.stringify(artifact);
  const source = renderSourceFormulaLedgerJsonAsLatex(artifact);
  assert.ok(!source.includes("AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN"));
  assert.ok(flat(source).includes("\\char92{}hspace"));
  assert.equal(JSON.stringify(artifact), before);
  assert.ok(flat(renderSourceDigestJsonAsLatex({ conciseSummary: `$${body}$` })).includes("\\textbackslash{}hspace"));
});

test("escaped slash pairs and literal code retain their ownership", () => {
  const body = String.raw`\begin{aligned}a&=b\\hspace{1em}c&=d\end{aligned}`;
  assert.equal(safeManuscriptMathPreview(body, enabled), body, "the pair is a row break, followed by ordinary letters, not an active hspace control");
  const source = "```tex\n" + display(String.raw`x\hspace{1em}+y`) + "\n```\n\n`$x\\hspace{1em}+y$`";
  const rendered = renderMarkdownBody(source, enabled);
  assert.ok(!rendered.includes(String.raw`x\hspace{1em}+y`), "literal code is never promoted to math");
  assert.ok(flat(rendered).includes("\\textbackslash{}hspace"));
});

test("original-input limit cannot be evaded by repeated valid layout commands", () => {
  const body = String.raw`x\hspace{1em}+`.repeat(1600) + "x";
  assert.ok(body.length > 20_000);
  assert.equal(safeManuscriptMathPreview(body, enabled), undefined);
  assert.equal(safeReadingMathPreview(body, enabled), undefined);
  const rendered = renderMarkdownBody(display(body), enabled);
  assert.ok(!rendered.includes(`{${body}}`));
  assert.ok(flat(rendered).includes("\\textbackslash{}hspace"));
});

const delivery = { incomplete: false, deliveredAt: "2026-10-22T00:00:00.000Z", definitionVersion: "synthetic",
  files: [], manuscriptFiles: [], issuesAndRevisions: { givenSeparately: false, path: null } };
const manuscript = (body: string) => `# Neutral presentation fixture\n\n## Neutral calculation\n\n${display(body)}\n`;
const articleBody = (tex: string) => tex.slice(tex.indexOf("\\begin{document}"));

for (const body of [
  String.raw`\begin{aligned}Q(u)&=\int_0^u t^2\,dt\\\hspace{1em}&=\frac{u^3}{3}\end{aligned}`,
  String.raw`\begin{aligned}R(v)&=\int_1^v\frac{ds}{s}\\\hspace{1em}&=\log v\end{aligned}`,
]) {
  test(`actual reading v12 and manuscript v6 defaults typeset a neutral aligned integral: ${body}`, () => {
    assert.equal(READING_VERSION_RENDERER, "lightweight-reading-v19");
    assert.equal(MANUSCRIPT_RENDERER, "lightweight-manuscript-v22");
    const input = { stageId: "evidence_synthesis" as const, delivery: structuredClone(delivery),
      body: manuscript(body), issues: null };
    const before = structuredClone(input);
    const reading = readingVersionTex(input);
    const article = markdownManuscriptPresentation(input.body);
    assert.ok(reading.includes(`{${body}}`), "the production reading entry enables inert layout syntax");
    assert.ok(articleBody(article.tex).includes(`{${body}}`), "the production manuscript entry retains the exact integral and spacing");
    assert.ok(!articleBody(article.tex).includes("\\APManuscriptRawMath{"));
    assert.deepEqual(article.warnings, [], "supported layout syntax no longer emits a literal-math warning");
    assert.deepEqual(input, before, "the complete source, delivery and issues remain unchanged");
  });
}

test("production manuscript boxed and boldsymbol wrappers compose with spacing; reading keeps its supported boldsymbol grammar", () => {
  const body = String.raw`\boxed{\boldsymbol{q}\hspace{1em}+\overline{r}}`;
  const source = manuscript(body), before = source;
  const article = markdownManuscriptPresentation(source);
  assert.ok(articleBody(article.tex).includes(`{${body}}`));
  assert.ok(!articleBody(article.tex).includes("\\APManuscriptRawMath{"));
  assert.deepEqual(article.warnings, []);
  const readingBody = String.raw`\boldsymbol{q}\hspace{1em}+\overline{r}`;
  const readingInput = { stageId: "evidence_synthesis" as const, delivery: structuredClone(delivery), body: display(readingBody), issues: null };
  const beforeReading = structuredClone(readingInput);
  assert.ok(readingVersionTex(readingInput).includes(`{${readingBody}}`));
  assert.deepEqual(readingInput, beforeReading);
  assert.equal(source, before);
});

for (const body of [String.raw`x\hspace{8.01em}+y`, String.raw`x\hspace{\dimexpr1pt+2pt\relax}+y`,
  String.raw`\begin{aligned}a&=b\\\hspace{1pt\input{outside}}c&=d\end{aligned}`]) {
  test(`actual defaults retain full unsupported spacing as inert source, with manuscript warning: ${body}`, () => {
    const source = manuscript(body), before = source;
    const input = { stageId: "evidence_synthesis" as const, delivery: structuredClone(delivery), body: source, issues: null };
    const beforeInput = structuredClone(input);
    const reading = readingVersionTex(input), article = markdownManuscriptPresentation(source);
    const raw = `\\[${body}\\]`;
    assert.ok(flat(reading).includes(flat(literalText(raw))), "the full reading expression remains escaped, including its original delimiters");
    assert.ok(flat(articleBody(article.tex)).includes(flat(literalText(raw))), "the complete original manuscript expression remains visible");
    assert.ok(articleBody(article.tex).includes("\\APManuscriptRawMath{"));
    assert.ok(article.warnings.some(warning => /complete literal source.*closed presentation grammar/.test(warning)));
    assert.ok(!articleBody(article.tex).includes(body), "unsupported or injected controls never enter executable math");
    assert.equal(source, before);
    assert.deepEqual(input, beforeInput);
  });
}

test("NO_DIFFERENCES stays byte-identical to the v4 article on the newly supported layout input", () => {
  const math = String.raw`\begin{aligned}U(r)&=r^2\\\hspace{1em}V(s)&=s^3\end{aligned}`;
  const value = { title: "Neutral legacy fixture", abstract: "Recorded neutral abstract.",
    sections: [{ heading: "Neutral calculation", text: display(math) }], bibliography: [] };
  const before = structuredClone(value);
  const legacy = renderManuscriptArticle(value, [], []);
  const allOff = manuscriptArticleTex(value, [], [], NO_DIFFERENCES);
  assert.equal(allOff, legacy, "the historical article is unchanged byte for byte");
  assert.ok(flat(articleBody(legacy)).includes("\\textbackslash{}hspace"));
  assert.ok(!articleBody(legacy).includes(math), "the new layout grammar is not silently enabled in the historical path");
  assert.equal(safeManuscriptMathPreview(math), undefined);
  assert.equal(safeReadingMathPreview(math), undefined);
  assert.deepEqual(value, before);
});


  // Union regression: preserve deployed reading-only syntax and bounded spacing.
  const completeReading = { boldsymbol: true, relationSymbols: true, probabilityAndBoxes: true, negatedRelations: true, horizontalSpacing: true };
  for (const body of [
    String.raw`P(a\mid b)=\Pr(a)\hspace{1em}+r`,
    String.raw`\boxed{\boldsymbol{x}\hspace{.5em}+\overline{y}},\quad a\perp b`,
    String.raw`u\longmapsto\boxed{f(u)\hspace*{2pt}},\quad a\not= b`,
  ]) {
    test(`deployed reading aliases and new spacing preserve original tokens: ${body}`, () => {
      const source = display(body), before = source, oldDelivery = structuredClone(delivery);
      assert.equal(safeReadingMathPreview(body, completeReading), body);
      assert.ok(readingVersionTex({ stageId: "evidence_synthesis", delivery, body: source, issues: null }).includes(`{${body}}`));
      assert.equal(safeReadingMathPreview(body, { horizontalSpacing: true }), undefined);
      assert.equal(safeManuscriptMathPreview(body, { horizontalSpacing: true }), undefined);
      assert.equal(source, before);
      assert.deepEqual(delivery, oldDelivery);
    });
  }
  for (const body of [String.raw`a\not\hspace{1em}=b`, String.raw`\boxed{x\hspace{\dimexpr1pt+2pt\relax}}`,
    String.raw`\boxed{\input{outside}\hspace{1em}}`, String.raw`\left\longmapsto x\right)\hspace{1em}`]) {
    test(`combined aliases cannot bypass existing argument, dimension or injection guards: ${body}`, () => {
      assert.equal(safeReadingMathPreview(body, completeReading), undefined);
      const source = display(body), before = source;
      const tex = readingVersionTex({ stageId: "evidence_synthesis", delivery, body: source, issues: null });
      assert.ok(!tex.includes(`{${body}}`));
      assert.ok(flat(tex).includes("\\textbackslash{}"));
      assert.equal(source, before);
    });
  }
  test("deployed long-parenthesized table layout retains complete row details with bounded spacing", () => {
    const sum = Array.from({ length: 12 }, (_, i) => `q_{${i}}`).join("+");
    const math = `\\boxed{${sum}\\hspace{1em}=r}`;
    const source = `| Item | Expression |\n| --- | --- |\n| Neutral | \\(${math}\\) |`, before = source;
    const tex = readingVersionTex({ stageId: "evidence_synthesis", delivery, body: source, issues: null });
    assert.ok(tex.includes("Table rendered as row details"));
    assert.ok(tex.includes(`{${math}}`));
    assert.equal(source, before);
  });
  test("the union cannot evade the original bound by jointly shortening aliases and spacing", () => {
    const body = String.raw`x\longmapsto\boxed{y}\hspace{1em}+`.repeat(900) + "z";
    assert.ok(body.length > 20_000);
    assert.equal(safeReadingMathPreview(body, completeReading), undefined);
    const source = display(body), before = source;
    const tex = readingVersionTex({ stageId: "evidence_synthesis", delivery, body: source, issues: null });
    assert.ok(!tex.includes(`{${body}}`));
    assert.ok(flat(tex).includes("\\textbackslash{}longmapsto"));
    assert.equal(source, before);
  });

