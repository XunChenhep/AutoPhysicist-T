// Neutral presentation regressions only: no task/science inputs, compiler,
// renderer queue, model, service, API or frozen instance is invoked.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { safeManuscriptMathPreview } from "../../src/services/sourceAuthorityLatexRenderer.js";
import { renderMarkdownBody } from "../../src/lightweight/render/markdown.js";
import { LIGHTWEIGHT_DIFFERENCES, markdownManuscriptTex, manuscriptArticleTex, NO_DIFFERENCES } from "../../src/lightweight/render/manuscript/article.js";
import { recoverMarkdownSplitTex } from "../../src/lightweight/render/readingMath.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";

const measurement = String.raw`\sbox{\APManuscriptEquationBox}{\let\tag\APManuscriptMeasurementTag$\displaystyle #2$}`;
const article = (body: string) => markdownManuscriptTex(`# Neutral title\n\n## Neutral section\n\n${body}`);
const section = (tex: string) => tex.slice(tex.indexOf("\\section{Neutral section}"));

for (const tag of [String.raw`\tag{1}`, String.raw`\tag*{A}`])
  test(`tagged display keeps exact authored equation/tag but neutralizes its tag only inside the width-measurement hbox: ${tag}`, () => {
    const source = String.raw`\[x=y` + tag + String.raw`\]`, original = source;
    const body = `x=y${tag}`, tex = article(source);
    assert.equal(safeManuscriptMathPreview(body), body, "the closed grammar already accepts this valid display");
    assert.ok(tex.includes(measurement), "measurement must not execute amsmath tag in inline math");
    assert.ok(tex.includes(String.raw`\newcommand{\APManuscriptMeasurementTag}{\@ifstar\@gobble\@gobble}`));
    assert.ok(tex.includes(String.raw`\begin{equation*}\if\relax\detokenize{#1}\relax\else\tag{#1}\fi #2\end{equation*}`),
      "actual display retains the real amsmath tag command");
    assert.ok(section(tex).includes(`\\APManuscriptEquation{}{${body}}{}{`));
    assert.equal(source, original);
    assert.ok(renderMarkdownBody(source).includes(`\\begin{equation*}\n${body}\n\\end{equation*}`),
      "reading path already handles tagged display without inline measurement");
  });

test("multiline dollar display keeps blank lines in raw source, complete operands/tag, and subsequent inline/display notation", () => {
  const body = String.raw`x=\frac{a+b}{c}` + "\n\n" + String.raw`\tag{2}`;
  const source = `$$\n${body}\n$$\nAfter $z_i$ and \\(r_j\\).\n\\[v=w\\]`, original = source, tex = article(source);
  assert.ok(tex.includes(measurement));
  assert.ok(section(tex).includes(`\\APManuscriptEquation{}{${safeManuscriptMathPreview(body)}}{}{`),
    "existing safe preview may normalize whitespace, never mathematical tokens");
  assert.ok(section(tex).includes("\\newline{}\n\\newline{}"), "raw fallback retains the original blank line");
  assert.ok(section(tex).includes("After \\APManuscriptInlineMath{z_i}{"));
  assert.ok(section(tex).includes(" and \\APManuscriptInlineMath{r_j}{"));
  assert.ok(section(tex).includes("\\APManuscriptEquation{}{v=w}{}{"));
  assert.equal((section(tex).match(/\\tag\{2\}/g) ?? []).length, 1, "executable authored tag remains exactly once");
  assert.ok(!section(tex).includes("\\let\\tag"), "measurement override never leaks into actual or subsequent authored equations");
  assert.equal(source, original);
});

test("an adjacent prose (E1) label cannot inject a second amsmath tag into an already tagged display", () => {
  const tex = section(article(String.raw`(E1) \[x=y\tag{1}\] [Neutral explanation.]`));
  assert.ok(tex.includes("(E1) "), "the original prose label remains visible, not rewritten as equation metadata");
  assert.ok(tex.includes(String.raw`\APManuscriptEquation{}{x=y\tag{1}}{[Neutral explanation.]}`));
  assert.ok(!tex.includes(String.raw`\APManuscriptEquation{E1}`));
});

test("validated outer split fits the measurement box with original rows, alignment, tag and raw fallback", () => {
  const rows = String.raw`a&=b+c,\\ d&=e-f.`;
  const body = `\\begin{split}\n${rows}\n\\end{split}\\tag*{A}`;
  const source = `\\[\n${body}\n\\]`;
  assert.equal(safeManuscriptMathPreview(body), body);
  const tex = section(article(source));
  assert.ok(tex.includes(`\\APManuscriptEquation{}{\\begin{aligned}\n${rows}\n\\end{aligned}\\tag*{A}}{}{`));
  assert.ok(tex.replaceAll("\\allowbreak{}", "").includes(String.raw`\textbackslash{}begin\{split\}`), "the raw fallback still names the authored environment");
  const value = manuscriptFromMarkdown(`# Neutral title\n\n## Neutral section\n\n${source}`);
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value, [], []));
});

test("the local split adapter repairs executable pairs without modifying code, escapes or comments", () => {
  const split = String.raw`\begin{split}a&=b,\\c&=d\end{split}`;
  const prefixed = String.raw`\displaystyle` + split + String.raw`\tag{2}`;
  const tex = article(`\\[${prefixed}\\]\n\n\`\`\`tex\n${split}\n\`\`\``);
  assert.ok(tex.includes(`{${prefixed}}`), "the prefixed split can reach compile recovery");
  const expected = tex.replace(prefixed, prefixed.replaceAll("{split}", "{aligned}"));
  assert.equal(recoverMarkdownSplitTex(tex), expected);
  assert.equal(recoverMarkdownSplitTex(expected), undefined);
  for (const literal of [String.raw`\\begin{split}\\end{split}`, `% ${split}`, String.raw`\begin{split}x=y`]) {
    assert.equal(recoverMarkdownSplitTex(literal), undefined);
  }
});

test("single-column tagged display retains the exact original plus one bounded layout at an explicit top-level separator", () => {
  const first = String.raw`P(x)=a_1x+a_2x^2+a_3x^3+a_4x^4,\qquad`;
  const second = String.raw`Q(x)=b_1x+b_2x^2+b_3x^3+b_4x^4.`;
  const tag = String.raw`\tag*{N}`;
  const body = `${first} ${second}${tag}`;
  const source = `\\[${body}\\]`;
  const tex = section(article(source));
  assert.ok(tex.includes(`\\APManuscriptWrappedEquation{${body}}{\\begin{gathered}`));
  assert.ok(tex.includes(`${first} \\\\\n${second}\n\\end{gathered}${tag}`));
  const twoColumn = manuscriptArticleTex(manuscriptFromMarkdown(`# Neutral title\n\n## Neutral section\n\n${source}`),
    [], [], { ...LIGHTWEIGHT_DIFFERENCES, singleColumn: false });
  assert.ok(section(twoColumn).includes(`\\APManuscriptEquation{}{${body}}`));
  assert.ok(!twoColumn.includes("APManuscriptWrappedEquation"));
  for (const expression of [
    String.raw`F(x)=\left(${first} ${second}\right)${tag}`,
    String.raw`F(x)=\left\{${first} ${second}\right\}${tag}`,
    `${first} ${second}${tag}\\tag{2}`,
  ]) {
    const rendered = section(article(`\\[${expression}\\]`));
    assert.ok(rendered.includes(`\\APManuscriptEquation{}{${expression}}`), "ambiguous or nested notation keeps its original placement");
    assert.ok(!rendered.includes("APManuscriptWrappedEquation"));
  }
});

test("tagged compound display wraps around a complete cases block and leaves its alignment and operands untouched", () => {
  const first = "P(x)=a_1x+a_2x^2+a_3x^3+a_4x^4,\\qquad";
  const cases = "Q(x)=\\begin{cases}\n\\frac{a_1+a_2+a_3}{1-x^2},\\quad a_1>0, & |x|<1,\\\\\n0, & |x|\\geq1,\n\\end{cases}";
  const last = "R(x)=b_1x+b_2x^2+b_3x^3+b_4x^4.";
  const tag = "\\tag{24}";
  const body = first + "\n" + cases + "\n\\qquad " + last + tag;
  assert.equal(safeManuscriptMathPreview(body), body);
  const tex = section(article("\\[" + body + "\\]"));
  assert.ok(tex.includes("\\APManuscriptWrappedEquation{" + body + "}{\\begin{gathered}\n"));
  assert.ok(tex.includes(first + " \\\\\n" + cases + "\n\\qquad \\\\\n" + last + "\n\\end{gathered}" + tag));

  const ambiguous = first + "\n" + cases.replace("|x|\\geq1,", "|x|\\geq1") + "\n\\qquad " + last + tag;
  const ambiguousTex = section(article("\\[" + ambiguous + "\\]"));
  assert.ok(ambiguousTex.includes("\\end{cases}\n\\qquad " + last + "\n\\end{gathered}" + tag),
    "a case with no final punctuation does not create a new split at a bare spacing command");
});

test("fenced code and unsupported/escaped tags stay inert; invalid authored LaTeX is not repaired by deleting commands", () => {
  const code = section(article("```tex\n\\[x=y\\tag{1}\\]\n```\n\nThen $u$"));
  assert.ok(!code.includes(String.raw`\APManuscriptEquation{}{x=y`));
  assert.ok(code.replaceAll("\\allowbreak{}", "").includes(String.raw`\textbackslash{}tag\{1\}`));
  assert.ok(code.includes(String.raw`\APManuscriptInlineMath{u}`));
  const prose = article(String.raw`Literal \tag{1} outside mathematics; inline $x\tag{2}$ stays literal.`);
  assert.ok(!prose.includes("APManuscriptMeasurementTag"), "non-display tag text cannot activate mathematical measurement behavior");
  for (const body of [String.raw`x\tag`, String.raw`x\tag{`, String.raw`x\tag{\input{secret}}`, String.raw`x\\tag{1}`]) {
    const tex = section(article(`\\[${body}\\]`));
    assert.ok(!tex.includes(`\\APManuscriptEquation{}{${body}}`), body);
    assert.ok(tex.includes("\\textbackslash{}"), "full rejected source remains escaped literal text");
    assert.ok(!tex.includes(String.raw`\input{secret}`));
  }
  const duplicate = String.raw`x\tag{1}\tag{2}`;
  assert.ok(section(article(`\\[${duplicate}\\]`)).includes(`{${duplicate}}`),
    "safe-token admission is not a LaTeX-validity claim; authored duplicate tags are not rewritten");
});

test("measurement fix is future bounded-layout only; frozen every-off article output remains byte-identical", () => {
  const value = { title: "Neutral title", abstract: "", sections: [{ heading: "Neutral section", text: String.raw`\[x=y\tag{1}\]` }], bibliography: [] };
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value, [], []));
  assert.ok(!manuscriptArticleTex(value, [], [], { ...LIGHTWEIGHT_DIFFERENCES, boundedMath: false }).includes("APManuscriptMeasurementTag"));
});

test("no-tag math and fenced tag examples retain their exact pre-fix article bytes", () => {
  for (const [body, expectedSha256] of [
    [String.raw`Plain $x$ and \(y\).`, "01c927a25081f786b596717b6e3cc74ab2cd1b4f9504f5a3ef050f848ad8c73c"],
    ["```tex\n\\[x=y\\tag{1}\\]\n```\n\nThen $u$", "871de8f73c920b2974840ea3277ff4b6492bc0c484adeb434f7ea59b52c021d7"],
  ]) {
    // Preserve the pre-fenced-code presentation byte snapshot and its original
    // hashes; new code and v4 in-flow/cell/link typography have independent
    // opt-ins and regressions, and are off for this historical byte snapshot.
    const tex = manuscriptArticleTex(manuscriptFromMarkdown(`# Neutral title\n\n## Neutral section\n\n${body}`), [], [], {
      ...LIGHTWEIGHT_DIFFERENCES, fencedCode: false, inFlowWideMath: false, wrappedCellMath: false, markdownLinks: false,
      controlWhitespace: false, mathFallbackDiagnostics: false, softLineBreaks: false,
      adjacentTableCaptions: false, scholarlyFrontmatter: false, singleColumn: false,
    });
    assert.equal(createHash("sha256").update(tex).digest("hex"), expectedSha256);
    assert.ok(!tex.includes("APManuscriptMeasurementTag"));
  }
});
