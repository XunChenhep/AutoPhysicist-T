// Neutral presentation and technical-record regressions. No scientific task,
// model, provider, network, Python or actual TeX process.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { compileWithXelatex, manuscriptMathFallbackWarnings } from "../../src/lightweight/render/compile.js";
import { LIGHTWEIGHT_DIFFERENCES, MANUSCRIPT_RENDERER, manuscriptArticleTex, markdownManuscriptPresentation, NO_DIFFERENCES } from "../../src/lightweight/render/manuscript/article.js";
import { prepareManuscript } from "../../src/lightweight/render/manuscript/prepare.js";
import { PdfQueue, readManuscriptPdfStatus } from "../../src/lightweight/render/queue.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { safeManuscriptMathPreview } from "../../src/services/sourceAuthorityLatexRenderer.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";
import { constructedManuscriptTask, RecordingCompiler } from "./helpers/manuscriptPdf.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const slash = "\\";
const source = (body: string) => `# Neutral mathematics fixture\n\n## Neutral section\n\n${body}\n`;
const renderedBody = (tex: string) => tex.slice(tex.indexOf("\\begin{document}"));
const historical = { ...LIGHTWEIGHT_DIFFERENCES, controlWhitespace: false, mathFallbackDiagnostics: false };
const article = (text: string, differences = LIGHTWEIGHT_DIFFERENCES) => manuscriptArticleTex({ title: "Neutral", abstract: "",
  sections: [{ heading: "Neutral", text }], bibliography: [] }, [], [], differences);

test("v5 only normalizes TeX control-space; historical opt-ins and all-off parity stay exact", () => {
  assert.equal(MANUSCRIPT_RENDERER, "lightweight-manuscript-v23");
  const body = "(a,b)," + slash + "\n(c,d)", display = slash + "[" + body + slash + "]";
  const original = display;
  assert.equal(safeManuscriptMathPreview(body), undefined, "protected shared grammar is unchanged");
  assert.ok(renderedBody(article(display, historical)).includes("\\APManuscriptRawMath{"));
  assert.ok(!article(display, historical).includes("AP-MANUSCRIPT-MATH-FALLBACK-V1:"));
  assert.ok(renderedBody(article(display)).includes("(a,b),\\ (c,d)"));
  assert.ok(!renderedBody(article(display)).includes("\\APManuscriptRawMath{"));
  assert.deepEqual(markdownManuscriptPresentation(source(display)).warnings, []);
  assert.equal(display, original, "the source is never rewritten");
  const value = { title: "Neutral", abstract: "", sections: [{ heading: "Neutral", text: display }], bibliography: [] };
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value, [], []));
  assert.deepEqual([NO_DIFFERENCES.controlWhitespace, NO_DIFFERENCES.mathFallbackDiagnostics], [false, false]);
});

for (const [label, whitespace] of [["LF", "\n"], ["CRLF", "\r\n"], ["tab", "\t"]]) {
  test(`single escaped ${label} is inert control-space, including grouped wrappers`, () => {
    const body = String.raw`\boxed{\boldsymbol{x}+\overline{y}},` + slash + whitespace + "z=1";
    const result = markdownManuscriptPresentation(source(slash + "[" + body + slash + "]"));
    assert.ok(renderedBody(result.tex).includes(String.raw`\boxed{\boldsymbol{x}+\overline{y}},\ z=1`));
    assert.deepEqual(result.warnings, []);
  });
}

test("row-break pairs, aligned/cases structures and escaped delimiters keep their ownership", () => {
  const body = String.raw`\begin{aligned}a&=b\\` + "\n" + String.raw`c&=d\end{aligned}`;
  const cases = String.raw`\begin{cases}x,&x>0\\-x,&x<0\end{cases}`;
  for (const math of [body, cases]) {
    const result = markdownManuscriptPresentation(source(slash + "[" + math + slash + "]"));
    assert.ok(result.tex.includes(math));
    assert.deepEqual(result.warnings, []);
  }
  const escaped = slash.repeat(2) + "[not mathematics" + slash.repeat(2) + "]";
  const result = markdownManuscriptPresentation(source(escaped));
  assert.deepEqual(result.warnings, []);
  assert.ok(!renderedBody(result.tex).includes("\\APManuscriptEquation{"));
  const invalid = markdownManuscriptPresentation(source(slash + "[x" + slash.repeat(2) + "\ny" + slash + "]"));
  assert.ok(invalid.warnings.some(warning => /closed presentation grammar/.test(warning)));
});

for (const body of [String.raw`\input{outside}`, String.raw`\write18{outside}`, String.raw`\unknown{a}`,
  String.raw`\frac{x}{`, String.raw`x{`, String.raw`\begin{aligned}a\end{cases}`, "x%hidden", "x#1", "x^^41"]) {
  test(`invalid or unsupported mathematics remains complete inert source with a warning: ${body}`, () => {
    const raw = slash + "[" + body + "," + slash + "\nq=1" + slash + "]";
    const result = markdownManuscriptPresentation(source(raw));
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /complete literal source.*closed presentation grammar/);
    assert.ok(renderedBody(result.tex).includes("\\APManuscriptRawMath{"));
    assert.ok(!renderedBody(result.tex).includes("\\input{outside}") && !renderedBody(result.tex).includes("\\write18{outside}"));
    assert.ok(renderedBody(result.tex).includes("q=1"), "the tail is not discarded");
  });
}

test("source limits, unclosed delimiters and forbidden inline environments are reported without inferred repairs", () => {
  for (const body of ["x".repeat(20_001), (slash + "\n").repeat(10_001) + "x"]) {
    const result = markdownManuscriptPresentation(source(slash + "[" + body + slash + "]"));
    assert.ok(result.warnings.some(warning => /closed presentation grammar/.test(warning)));
  }
  const unclosed = markdownManuscriptPresentation(source(String.raw`\[x+y`));
  assert.ok(unclosed.warnings.some(warning => /unclosed.*delimiter/.test(warning)));
  const inline = markdownManuscriptPresentation(source(String.raw`$\begin{aligned}x&=1\end{aligned}$`));
  assert.ok(inline.warnings.some(warning => /inline context/.test(warning)));
});

test("a grammar-validated terminal control-space stays a complete token after preview trimming", () => {
  for (const body of ["x," + slash + "\n", String.raw`\boxed{x},` + slash + "\r\n", slash + "\n", "x" + slash + "\t"]) {
    const result = markdownManuscriptPresentation(source(slash + "[" + body + slash + "]"));
    assert.deepEqual(result.warnings, []);
    assert.ok(renderedBody(result.tex).includes("\\ }{}"), "the space remains before the generated closing group");
  }
});

for (const whitespace of ["\n", "\r\n", "\t"]) {
  test(`odd/even slash runs cannot become newly executable row breaks at ${JSON.stringify(whitespace)}`, () => {
    for (let count = 1; count <= 8; count++) {
      const result = markdownManuscriptPresentation(source(slash + "[x," + slash.repeat(count) + whitespace + "y" + slash + "]"));
      if (count === 1) assert.deepEqual(result.warnings, []);
      else {
        assert.ok(result.warnings.some(warning => /closed presentation grammar/.test(warning)));
        assert.ok(renderedBody(result.tex).includes("\\APManuscriptRawMath{"));
      }
    }
    const bare = markdownManuscriptPresentation(source(slash + "[x" + slash + slash + "]"));
    assert.ok(bare.warnings.length, "an unvalidated dangling slash is never inferred to be a control-space");
  });
}

test("fenced and inline literal code do not masquerade as math or emit math warnings", () => {
  const literal = String.raw`\[\input{outside}\]`;
  const result = markdownManuscriptPresentation(source("```text\n" + literal + "\n```\n\n`" + literal + "`"));
  assert.deepEqual(result.warnings, []);
  assert.ok(!renderedBody(result.tex).includes("\\APManuscriptEquation{"));
  assert.ok(!renderedBody(result.tex).includes("\\input{outside}"));
});

test("production preparation and the actual queue persist syntactic warnings without changing delivery or source bytes", async t => {
  const original = source(String.raw`\[\unsupported{x}\]`);
  const { root, delivery } = await constructedManuscriptTask(t, { stageId: "manuscript_review", files: [{ givenName: "manuscript.md", content: original }] });
  const store = new FileRunStore(root), deliveryBytes = await store.readBytes("stages/23-manuscript_review/delivery.json");
  const prepared = await prepareManuscript(store, "manuscript_review", delivery);
  assert.ok(prepared?.compile);
  assert.ok(prepared.warnings.some(warning => /closed presentation grammar/.test(warning)));
  const compiler = new RecordingCompiler(), queue = new PdfQueue({ compiler: compiler.compile });
  try {
    queue.enqueue(root, "manuscript_review", "delivery", "manuscript");
    await queue.idle();
    const status = await readManuscriptPdfStatus(store, "manuscript_review");
    assert.ok(status);
    assert.equal(status.status, "available", "the warning is not a scientific or delivery gate");
    assert.equal(status.attempts[0].renderer, "lightweight-manuscript-v23");
    assert.ok(status.attempts[0].warnings?.some(warning => /fidelity is not established/.test(warning)));
    assert.equal(compiler.inputs.length, 1);
    assert.deepEqual(await store.readBytes("stages/23-manuscript_review/delivery.json"), deliveryBytes);
    assert.equal(await store.readText("stages/23-manuscript_review/files/manuscript.md"), original);
  } finally { await queue.dispose(); }
});

test("width warnings recognize executed fixed technical markers only", () => {
  assert.deepEqual(manuscriptMathFallbackWarnings("Nothing happened.\n"), []);
  assert.deepEqual(manuscriptMathFallbackWarnings("literal AP-MANUSCRIPT-MATH-FALLBACK-V1:display-width text\n"), []);
  const warnings = manuscriptMathFallbackWarnings("AP-MANUSCRIPT-MATH-FALLBACK-V1:display-width\r\nAP-MANUSCRIPT-MATH-FALLBACK-V1:cell-width\nAP-MANUSCRIPT-MATH-FALLBACK-V1:display-width\n");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /2 display fallback\(s\), 1 cell or inline-context fallback\(s\)/);
  const fitting = renderedBody(article(String.raw`\[x=y\]`));
  assert.ok(!fitting.includes("AP-MANUSCRIPT-MATH-FALLBACK-V1:"), "a marker in a defined macro is not a fallback execution");
  const tex = article(String.raw`\[x=y\tag{A}\]`);
  assert.ok(tex.includes("AP-MANUSCRIPT-MATH-FALLBACK-V1:display-width"));
  assert.ok(tex.includes("\\APManuscriptMeasurementTag"), "tag neutralization still precedes width diagnostics");
});

test("the actual compile wrapper exposes only final-pass width fallback events, without failing the PDF", async t => {
  for (const [index, outputs] of [["prior", ["AP-MANUSCRIPT-MATH-FALLBACK-V1:display-width\n", "ordinary final pass\n"]],
    ["final", ["ordinary prior pass\n", "AP-MANUSCRIPT-MATH-FALLBACK-V1:cell-width\n"]]] as const) {
    const scratchRoot = await tempDirectory(t);
    let pass = 0;
    const result = await compileWithXelatex({ tex: "neutral", main: "manuscript.tex", bibtex: "never", scratchRoot, signal: new AbortController().signal,
      runPass: async (_command, _args, directory) => {
        await fs.writeFile(path.join(directory, "manuscript.pdf"), "%PDF-1.4\n% neutral test stub\n%%EOF\n");
        const output = outputs[pass++] ?? "";
        await fs.writeFile(path.join(directory, "manuscript.log"), output);
        return { code: 0, output, lingering: false };
      } });
    assert.ok(result.pdf);
    assert.equal(result.failure, null);
    assert.equal(pass, 2);
    if (index === "prior") assert.deepEqual(result.warnings ?? [], []);
    else assert.ok(result.warnings?.some(warning => /1 cell or inline-context fallback/.test(warning)));
  }
});
