// Neutral presentation regressions. These never read or rewrite scientific tasks.
import assert from "node:assert/strict";
import test from "node:test";
import { literalText, renderMarkdownBody, renderMarkdownDocument } from "../../src/lightweight/render/markdown.js";
import { type ReadingMathOptions, safeReadingMathPreview } from "../../src/lightweight/render/readingMath.js";
import { readingVersionTex, READING_VERSION_RENDERER } from "../../src/lightweight/render/readingVersion.js";
import { markdownManuscriptTex } from "../../src/lightweight/render/manuscript/article.js";
import { safeManuscriptMathPreview } from "../../src/services/sourceAuthorityLatexRenderer.js";

const keep: ReadingMathOptions = { standaloneBoldKeepWithNext: true };
const fit: ReadingMathOptions = { boundedTaggedDisplayFit: true };
const guard = String.raw`\needspace{5\baselineskip}`;
const measure = String.raw`\sbox{\APSourceMathBox}`;
const heading = "**Coverage of neutral work and next steps**";
const prose = String.raw`Ordinary prose retains the complete relation \(q=\frac{a}{b}\) and its meaning.`;
const tagged = String.raw`q=\frac{a_1}{b^{2}}+\alpha\tag{N7}`;
const display = (value: string) => `\\[${value}\\]`;
const delivery = { incomplete: false, deliveredAt: "2026-01-02T00:00:00.000Z", definitionVersion: "synthetic", files: [], manuscriptFiles: [],
  issuesAndRevisions: { givenSeparately: false, path: null } };

test("untagged split displays use boxed aligned rows without changing tagged or literal split", () => {
  const split = String.raw`\begin{split}
 x&=\frac{a+b}{c},\\
 y&=d-e .
\end{split}`;
  const fitted = split.replaceAll("{split}", "{aligned}");
  for (const [open, close] of [["\\[", "\\]"], ["$$", "$$"]]) {
    const body = open + "\n" + split + "\n" + close;
    const tex = renderMarkdownBody(body);
    assert.ok(tex.includes(`\\APSourceFitMath{\\displaystyle}{${fitted}}`), tex);
    assert.doesNotMatch(tex, /\\(?:begin|end)\{split\}/);
    assert.equal(safeReadingMathPreview(split), split, "protected math validation keeps the original bytes");
  }
  const tag = String.raw`\tag{N7}`;
  assert.ok(renderMarkdownBody(display(split + tag), fit).includes(`\\begin{equation*}\n${split}${tag}\n\\end{equation*}`));
  for (const body of ["~~~tex\n" + display(split) + "\n~~~", String.raw`\(\begin{split}x&=y\end{split}\)`,
    display(String.raw`\begin{split}\input{neutral}&=y\end{split}`)]) {
    const tex = renderMarkdownBody(body);
    assert.doesNotMatch(tex, /\\(?:begin|end)\{aligned\}/, "the fix does not execute code, inline environments or rejected controls");
  }
});

test("a bounded complete bold label adds local typography only, preserving inline output and bytes", () => {
  for (const separator of ["\n\n", "\r\n\r\n", "\n\n\n"]) {
    for (const prefix of ["", "Earlier ordinary prose.\n\n"]) {
      const body = `${prefix}${heading}${separator}${prose}`, before = Buffer.from(body);
      const old = renderMarkdownBody(body), next = renderMarkdownBody(body, keep);
      assert.equal(next, old.replace(String.raw`\textbf{Coverage of neutral work and next steps}\par`,
        `${guard}\n\\begingroup\\interlinepenalty10000\n\\textbf{Coverage of neutral work and next steps}\\par\\endgroup\\nopagebreak[4]`));
      assert.ok(next.includes(String.raw`\APSourceFitMath{\textstyle}{q=\frac{a}{b}}`));
      assert.deepEqual(Buffer.from(body), before);
      assert.ok(!/samepage|minipage|parbox/.test(next));
    }
  }
});

test("both new layout flags require strict true and preserve exact ordinary defaults otherwise", () => {
  const body = `${heading}\n\n${prose}\n\n${display(tagged)}`;
  for (const value of [undefined, false, null, "true", "false", 1, 0, {}, []]) {
    assert.equal(renderMarkdownBody(body, { standaloneBoldKeepWithNext: value as boolean, boundedTaggedDisplayFit: value as boolean }), renderMarkdownBody(body));
  }
  assert.equal(renderMarkdownBody(`${heading}\n\nA neutral body.`), String.raw`\textbf{Coverage of neutral work and next steps}\par` + "\nA neutral body.\\par");
  assert.equal(renderMarkdownBody(display(tagged)), `\n\\begin{equation*}\n${tagged}\n\\end{equation*}\n\\par`);
});

test("whole-bold eligibility excludes markup, mixed spans, indentation, hard breaks and long labels", () => {
  const labels = ["Mixed **label** prose", "**one****two**", "**one** **two**", "**nested *label***", "**nested _label_**", "****", "** **",
    "**unfinished", String.raw`\**escaped**`, String.raw`**escaped\**`, " **indented**", "\t**indented**", "    **code-like**", "**hard break**  ",
    "**two\nlines**", "**" + "word ".repeat(25) + "**", "**" + "x".repeat(41) + "**", "**[link](neutral.md)**", "**![image](neutral.png)**",
    "**<span>label</span>**", "**`code`**", String.raw`**\(q\)**`, "**$q$**", "**a|b**", "**[label]**", "- **list label**",
    "| **label** | b |\n| --- | --- |\n| c | d |", "```\n**code label**\n```", String.raw`\[\text{label}\]`];
  for (const label of labels) {
    const body = `${label}\n\n${prose}`;
    assert.equal(renderMarkdownBody(body, keep), renderMarkdownBody(body), label);
  }
});

test("bold typography attaches only to a local ordinary prose successor", () => {
  for (const successor of ["", "**Another label**", "**A second\nneutral label**", "**A second\nneutral label**\n\nOrdinary following prose.",
    "# Heading", "- List", "1. List", "| a | b |\n| --- | --- |\n| c | d |",
    display(tagged), "$$q=1$$", "```\ncode\n```", "~~~\ncode\n~~~", "---", "***", "___", "    Code-like text"]) {
    const body = `${heading}\n\n${successor}`;
    assert.equal(renderMarkdownBody(body, keep), renderMarkdownBody(body), successor);
  }
  const separated = renderMarkdownDocument({ title: "Neutral", notices: [], body: heading,
    sections: [{ heading: "Issues", markdown: prose }, { heading: "Entries", blocks: [{ markdown: heading, keepTogether: false }, { markdown: prose, keepTogether: false }] },
      { heading: "Record", compact: true, lines: ["Ordinary metadata."] }] }, keep);
  assert.ok(!separated.includes(String.raw`\nopagebreak`), "no state crosses separate body, issue, appendix block or metadata inputs");
});

test("label eligibility uses finite code-point and unbroken-run boundaries without truncation", () => {
  const atCap = "word ".repeat(23) + "abcde";
  assert.equal([...atCap].length, 120);
  for (const label of [atCap, "x".repeat(40), "中".repeat(40)]) {
    const source = `**${label}**\n\nOrdinary following prose.`;
    assert.ok(renderMarkdownBody(source, keep).includes(String.raw`\nopagebreak[4]`));
  }
  for (const label of [atCap + "f", "x".repeat(41), "中".repeat(41)]) {
    const source = `**${label}**\n\nOrdinary following prose.`;
    assert.equal(renderMarkdownBody(source, keep), renderMarkdownBody(source));
  }
  const chain = renderMarkdownBody(`${heading}\n\n**Second neutral label**\n\nOrdinary prose.`, keep);
  assert.equal((chain.match(/\\nopagebreak\[4\]/g) ?? []).length, 1, "only the second label has an ordinary successor");
  assert.ok(chain.startsWith(String.raw`\textbf{Coverage of neutral work and next steps}\par`));
});

test("validated terminal top-level tags keep exact tags outside a bounded runtime measure", () => {
  for (const [open, close] of [["\\[", "\\]"], ["$$", "$$"]]) {
    for (const suffix of [String.raw`\tag{N7}`, String.raw`\tag*{plain label}`, "\\tag \t* {N-7.2}  "]) {
      const prefix = String.raw`q=\frac{a_1}{b^{2}}+\alpha`, value = prefix + suffix, body = open + value + close;
      const before = Buffer.from(JSON.stringify({ body, delivery })), tex = renderMarkdownBody(body, fit);
      assert.equal(safeReadingMathPreview(value, fit), safeManuscriptMathPreview(value), "layout does not alter validation");
      assert.ok(tex.includes(`${measure}{$\\displaystyle ${prefix}$}`));
      assert.ok(tex.includes(String.raw`\ifdim\wd\APSourceMathBox>\linewidth\ifdim\wd\APSourceMathBox>\dimexpr\linewidth*11/10\relax`));
      const safe = safeReadingMathPreview(value)!;
      assert.ok(tex.includes(`\\APSourceFitMath{\\displaystyle}{${prefix}}${safe.slice(prefix.length)}\n\\end{equation*}`));
      assert.equal((tex.match(/\\tag\b/g) ?? []).length, 3, "the three mutually exclusive branches retain one exact tag each");
      assert.ok(!tex.includes(`${measure}{$\\displaystyle ${value}`));
      assert.ok(!/aligned|samepage|resizebox/.test(tex), "reuse the existing fitter only inside its real dimension guard");
      assert.deepEqual(Buffer.from(JSON.stringify({ body, delivery })), before);
    }
  }
});

test("ambiguous, nested, multiple, styled, multirow and rejected tags preserve complete historical behavior", () => {
  for (const value of [String.raw`q=1\tag{A}+r`, String.raw`q=1\tag{A}\tag{B}`, String.raw`q={1\tag{A}}`, String.raw`q=\frac{1\tag{A}}{2}`,
    String.raw`q=1\tag{{A}}`, String.raw`q=1\tag{\text{A}}`, String.raw`q=1\tag{}`, `q=1\\tag{${"A".repeat(81)}}`,
    String.raw`q=1\tag{A_B}`, String.raw`q=1\tag{A^B}`, String.raw`q=1\tag`, String.raw`q=1\tagged{A}`, String.raw`q=1\tag@hidden{A}`,
    String.raw`q=1\\tag{A}`, String.raw`q=1\\\tag{A}`, String.raw`q=1\notag\tag{A}`, String.raw`q=1\nonumber\tag{A}`,
    String.raw`\begin{aligned}q&=1\end{aligned}\tag{A}`, String.raw`\begin{matrix}q\end{matrix}\tag{A}`, String.raw`q=1\\r=2\tag{A}`,
    ...["scriptstyle", "scriptscriptstyle", "textstyle", "displaystyle"].map(style => `\\${style} q=1\\tag{A}`),
    String.raw`q=\unknown{1}\tag{A}`, String.raw`q=\input{neutral}\tag{A}`, String.raw`q=1\tag{A`, String.raw`q=\frac{1}\tag{A}`]) {
    assert.equal(renderMarkdownBody(display(value), fit), renderMarkdownBody(display(value)), value);
  }
});

test("tagged fitting stays out of code, tables, inline math and untagged displays", () => {
  for (const body of [String.raw`\(q=1\tag{A}\)`, "$q=1\\tag{A}$", "`" + display(tagged) + "`", "```tex\n" + display(tagged) + "\n```",
    `| Header | Value |\n| --- | --- |\n| Formula | ${display(tagged)} |`, display(String.raw`q=\frac{1}{2}`), String.raw`\[q=1`, String.raw`\\[q=1\tag{A}\]`]) {
    assert.equal(renderMarkdownBody(body, fit), renderMarkdownBody(body), body);
  }
  const value = display(tagged), manuscript = markdownManuscriptTex(`# Neutral title\n\n## Section\n\n${heading}\n\n${value}`, []);
  assert.ok(!manuscript.includes(measure));
  assert.ok(!manuscript.includes(String.raw`\nopagebreak[4]`));
  assert.ok(literalText(`${heading}\n${value}`).includes(String.raw`\textbackslash{}`), "literal encoding remains inert");
});

test("production reading enables both layout choices locally without changing delivery data or metadata", () => {
  assert.equal(READING_VERSION_RENDERER, "lightweight-reading-v19");
  const input = { stageId: "literature_survey" as const, delivery, body: `${heading}\n\n${prose}\n\n${display(tagged)}`, issues: `${heading}\n\n${prose}` };
  const before = Buffer.from(JSON.stringify(input)), tex = readingVersionTex(input);
  assert.equal((tex.match(/\\nopagebreak\[4\]/g) ?? []).length, 2);
  assert.ok(tex.includes(measure));
  const metadata = tex.slice(tex.indexOf(String.raw`\noindent\textbf{Delivery record}`));
  assert.ok(!metadata.includes(String.raw`\nopagebreak`));
  assert.ok(!metadata.includes(String.raw`\needspace{5\baselineskip}`));
  assert.deepEqual(Buffer.from(JSON.stringify(input)), before);
});
