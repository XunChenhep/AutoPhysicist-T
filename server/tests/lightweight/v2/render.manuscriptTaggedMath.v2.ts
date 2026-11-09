// Neutral renderer and local PDF queue regressions. No research input or provider.
// The compiler owns its scratch and the queue test uses a temporary fixture task.
import assert from "node:assert/strict";
import test from "node:test";
import { PDFParse } from "pdf-parse";
import { compileWithXelatex } from "../../../src/lightweight/render/compile.js";
import { markdownManuscriptTex } from "../../../src/lightweight/render/manuscript/article.js";
import { PdfQueue, readManuscriptPdfStatus } from "../../../src/lightweight/render/queue.js";
import { FileRunStore } from "../../../src/lightweight/store.js";
import { constructedManuscriptTask } from "../helpers/manuscriptPdf.js";

test("real XeLaTeX: a prefixed split display is compiled by the queue's local rescue after a recorded failure", async t => {
  const stageId = "manuscript_review";
  const body = String.raw`# Neutral local recovery fixture

\[\displaystyle\begin{split}x&=a+b\\y&=c+d\end{split}\tag{7}\]
`;
  const { root } = await constructedManuscriptTask(t, { stageId, files: [{ givenName: "paper.md", content: body }] });
  const store = new FileRunStore(root);
  const queue = new PdfQueue({ manuscriptTimeoutMs: 60_000 });
  queue.enqueue(root, stageId, "delivery", "manuscript");
  await queue.idle();

  const status = (await readManuscriptPdfStatus(store, stageId))!;
  const [failed, recovered] = status.attempts;
  assert.deepEqual(status.attempts.map(attempt => attempt.status), ["failed", "available"]);
  assert.match(await store.readText(failed.logPath!), /Package amsmath Error: \\begin\{split\} won't work here/);
  assert.equal(recovered.technicalRescue?.sourceAttemptId, failed.attemptId);
  assert.equal(status.current?.attemptId, recovered.attemptId);
  const parser = new PDFParse({ data: await store.readBytes(recovered.pdfPath!) });
  try {
    const text = (await parser.getText()).text.replace(/\s+/g, "");
    for (const phrase of ["x=a+b", "y=c+d", "(7)"]) assert.ok(text.includes(phrase), text);
  } finally { await parser.destroy(); }
});

test("real XeLaTeX: bounded tagged Markdown displays compile with original tag and starred tag (V2, neutral)", async () => {
  const source = String.raw`# Neutral tagged-math fixture

## Neutral section

\[x=y\tag{1}\]

$$
u=\frac{a+b}{c}
\tag*{A}
$$

(E1) \[p=q\tag{2}\] [Neutral explanation.]

Afterwards $r_i$ and \[v=w\] remain ordinary mathematics.
`;
  const original = source;
  const tex = markdownManuscriptTex(source);
  const result = await compileWithXelatex({ tex, main: "manuscript.tex", bibtex: "never", signal: new AbortController().signal, timeoutMs: 60_000 });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3_000)}`);
  assert.equal(result.timedOut, false);
  assert.equal(result.aborted, false);
  assert.deepEqual(result.warnings ?? [], []);
  assert.equal(source, original, "renderer input stays unchanged");
  const parser = new PDFParse({ data: result.pdf });
  try {
    const parsed = await parser.getText();
    assert.ok(parsed.total >= 1);
    const text = parsed.text.replace(/\s+/g, " ");
    for (const phrase of ["Neutral tagged-math fixture", "Neutral explanation", "Afterwards", "(1)", "(2)", "E1", "A"])
      assert.ok(text.includes(phrase), `neutral compiled PDF retains ${phrase}`);
  } finally { await parser.destroy(); }
});

test("real XeLaTeX: an authored duplicate tag remains an honest compile failure, never silently repaired (V2, neutral)", async () => {
  const source = String.raw`# Neutral invalid-math fixture

## Neutral section

\[x=y\tag{1}\tag{2}\]
`;
  const tex = markdownManuscriptTex(source);
  assert.ok(tex.includes(String.raw`{x=y\tag{1}\tag{2}}`));
  const result = await compileWithXelatex({ tex, main: "manuscript.tex", bibtex: "never", signal: new AbortController().signal, timeoutMs: 60_000 });
  assert.equal(result.pdf, null);
  assert.equal(result.timedOut, false);
  assert.equal(result.aborted, false);
  assert.match(result.log, /Multiple \\tag/);
});

test("real XeLaTeX: a complete split display compiles with both rows and its original equation number (V2, neutral)", async () => {
  const source = String.raw`# Neutral split fixture

## Neutral section

\[
\begin{split}
a&=0.12345678901234567+b,\\
c&=0.42345678901234567-d.
\end{split}\tag{7}
\]
`;
  const tex = markdownManuscriptTex(source);
  const result = await compileWithXelatex({ tex, main: "manuscript.tex", bibtex: "never", signal: new AbortController().signal, timeoutMs: 60_000 });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3_000)}`);
  assert.ok(!/Overfull \\[hv]box|Missing character:|AP-MANUSCRIPT-MATH-FALLBACK/.test(result.log));
  const parser = new PDFParse({ data: result.pdf });
  try {
    const text = (await parser.getText()).text.replace(/\s+/g, "");
    for (const token of ["0.12345678901234567", "0.42345678901234567", "(7)"])
      assert.equal(text.split(token).length - 1, 1, `the compiled PDF retains ${token} once`);
  } finally { await parser.destroy(); }
});

test("real XeLaTeX: a wide tagged display wraps at an explicit separator without changing its tag or precision (V2, neutral)", async () => {
  const source = String.raw`# Neutral width fixture

## Introduction

BEFORE.

\[
P=0.12345678901234567a_1+0.22345678901234567a_2+0.32345678901234567a_3,\qquad
Q=0.42345678901234567b_1+0.52345678901234567b_2+0.62345678901234567b_3.
\tag*{Fixture}
\]

AFTER.
`;
  const tex = markdownManuscriptTex(source);
  assert.ok(tex.includes("\\APManuscriptWrappedEquation{P="));
  const result = await compileWithXelatex({ tex, main: "manuscript.tex", bibtex: "never", signal: new AbortController().signal, timeoutMs: 60_000 });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3_000)}`);
  assert.ok(!/Overfull \\[hv]box|Missing character:|AP-MANUSCRIPT-MATH-FALLBACK/.test(result.log));
  const parser = new PDFParse({ data: result.pdf });
  try {
    const text = (await parser.getText()).text.replace(/\s+/g, "");
    assert.ok(text.indexOf("BEFORE.") < text.indexOf("0.12345678901234567"));
    assert.ok(text.indexOf("0.62345678901234567") < text.indexOf("AFTER."));
    for (const digit of "123456")
      assert.equal(text.split(`0.${digit}2345678901234567`).length - 1, 1);
    assert.equal(text.split("Fixture").length - 1, 1, "starred tag is typeset once");
    assert.ok(!text.includes("(Fixture)") && !text.includes("\\qquad"));
  } finally { await parser.destroy(); }
});

test("real XeLaTeX: an overwidth tagged compound cases display fits with its complete branches and tag (V2, neutral)", async () => {
  const source = String.raw`# Neutral piecewise fixture

## Introduction

BEFORECASE.

\[
P=0.12345678901234567a_1+0.22345678901234567a_2+0.32345678901234567a_3,\qquad
Q(x)=\begin{cases}
0.42345678901234567x+0.52345678901234567, & |x|<1,\\
0.62345678901234567, & |x|\geq1,
\end{cases}
\qquad R(x)=x/0.72345678901234567.
\tag{24}
\]

AFTERCASE.
`;
  const tex = markdownManuscriptTex(source);
  assert.ok(tex.includes("\\APManuscriptWrappedEquation{P="));
  const result = await compileWithXelatex({ tex, main: "manuscript.tex", bibtex: "never", signal: new AbortController().signal, timeoutMs: 60_000 });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3_000)}`);
  assert.deepEqual(result.warnings ?? [], []);
  assert.ok(!/Overfull \\[hv]box|Missing character:|AP-MANUSCRIPT-MATH-FALLBACK/.test(result.log));
  const parser = new PDFParse({ data: result.pdf });
  try {
    const text = (await parser.getText()).text.replace(/\s+/g, "");
    assert.ok(text.indexOf("BEFORECASE.") < text.indexOf("0.12345678901234567"));
    assert.ok(text.indexOf("0.72345678901234567") < text.indexOf("AFTERCASE."));
    for (const digit of "1234567") assert.equal(text.split("0." + digit + "2345678901234567").length - 1, 1);
    assert.equal(text.split("(24)").length - 1, 1);
    assert.ok(text.includes("|x|<1") && text.includes("|x|≥1"));
    assert.ok(!text.includes("\\begin{cases}"));
  } finally { await parser.destroy(); }
});

test("real XeLaTeX: parent headings and a high-precision inline table survive at readable size (V2, neutral)", async () => {
  const source = String.raw`# Neutral structure fixture

## Parent section

### Child section

Table description.

| Panels | $\Delta q$ | Output |
|---:|---:|---|
| 64 | $0.12345678901234567$ | working/neutral_64.json |
| 128 | $0.12345678901234569$ | working/neutral_128.json |
`;
  const tex = markdownManuscriptTex(source);
  assert.match(tex, /\\begin\{table\}/);
  const result = await compileWithXelatex({ tex, main: "manuscript.tex", bibtex: "never", signal: new AbortController().signal, timeoutMs: 60_000 });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3_000)}`);
  assert.ok(!/Missing character:/.test(result.log));
  assert.ok(!/Overfull \\hbox/.test(result.log));
  const parser = new PDFParse({ data: result.pdf });
  try {
    const text = (await parser.getText()).text.replace(/\s+/g, " ");
    for (const phrase of ["PARENT SECTION", "Child section", "0.12345678901234567", "0.12345678901234569", "Panels", "neutral_128.json"])
      assert.ok(text.includes(phrase), `compiled neutral PDF retains ${phrase}`);
  } finally { await parser.destroy(); }
});

test("real XeLaTeX: oversized safe inline table math retains the complete raw operand without an illegal nested float (V2, neutral)", async () => {
  const operand = "123456789012345678901234".repeat(4);
  const source = `# Neutral oversized-cell fixture\n\n## Cells\n\n| Label | Operand |\n|---|---|\n| Example | $${operand}$ |\n`;
  const tex = markdownManuscriptTex(source);
  const result = await compileWithXelatex({ tex, main: "manuscript.tex", bibtex: "never", signal: new AbortController().signal, timeoutMs: 60_000 });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3_000)}`);
  assert.ok(!/Overfull \\hbox|Missing character:/.test(result.log));
  const parser = new PDFParse({ data: result.pdf });
  try { assert.ok((await parser.getText()).text.replace(/\s+/g, "").includes(operand), "all operand digits survive raw fallback"); }
  finally { await parser.destroy(); }
});

test("real XeLaTeX: multiline wide mathematics near a page boundary keeps the complete domain and following section (V2, neutral)", async () => {
  const paragraphs = Array.from({ length: 28 }, (_, index) => `PRELUDE${String(index + 1).padStart(2, "0")}. This is a constructed typography fixture, not a scientific calculation. Every paragraph stays in its original order. Normal-sized prose provides a neutral page-boundary load, and no content is deleted to make the display fit.`);
  const fractions = Array.from({ length: 12 }, (_, index) => `\\frac{a_{${String(index + 1).padStart(2, "0")}}}{b_{${String(index + 1).padStart(2, "0")}}}`).join("+");
  const expression = `\\begin{aligned}H=&\\left[${fractions}\\right]\\\\& |r|+|s|\\le2.\\end{aligned}`;
  const source = `# Neutral page boundary fixture\n\n## Boundary section\n\n${paragraphs.join("\n\n")}\n\nBEFOREWIDE.\n\n\\[${expression}\\]\n\nAFTERWIDE.\n\n`
    + String.raw`\[K(t)=\begin{cases}\exp\left[-\frac{1}{1-(t-c)^2/w^2}\right],&|t-c|<w,\\0,&\text{otherwise}.\end{cases}\]`
    + "\n\nAFTERCASE.\n\n## Later section\n\nThe later section remains after both displays. ENDNEUTRAL.\n";
  const tex = markdownManuscriptTex(source);
  assert.ok(tex.includes(`{${expression}}`));
  const result = await compileWithXelatex({ tex, main: "manuscript.tex", bibtex: "never", signal: new AbortController().signal, timeoutMs: 60_000 });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3_000)}`);
  assert.equal(result.timedOut, false); assert.equal(result.aborted, false);
  assert.ok(!/Overfull \\[hv]box|Missing character:/.test(result.log));
  const parser = new PDFParse({ data: result.pdf });
  try {
    const parsed = await parser.getText();
    assert.ok(parsed.total >= 2, "the fixture actually crosses a page boundary");
    const text = parsed.text.replace(/-\s+/g, "").replace(/\s+/g, "");
    for (const phrase of ["BEFOREWIDE", "AFTERWIDE", "AFTERCASE", "ENDNEUTRAL", "|r|+|s|≤2"])
      assert.ok(text.includes(phrase), `compiled PDF retains ${phrase}`);
    for (let index = 1; index <= 28; index++) assert.ok(text.includes(`PRELUDE${String(index).padStart(2, "0")}`));
  } finally { await parser.destroy(); }
});

test("real XeLaTeX: repeated narrow and wide displays preserve every transition without new output-box overflow (V2, neutral)", async () => {
  const source = "# Neutral alternating widths fixture\n\n## Repeated transitions\n\n" + Array.from({ length: 9 }, (_, index) => {
    const label = String(index + 1).padStart(2, "0");
    return `BEFORE${label}. Ordinary paragraph before a narrow relation $z=${index + 1}$.\n\n`
      + String.raw`\[\mathbf v=(0.12345678901234567,0.22345678901234567,0.32345678901234567,0.42345678901234567).\]`
      + `\n\nAFTER${label}. A narrow display follows.\n\n\\[x_${index + 1}=y_${index + 1}\\]\n\nTAIL${label}. All expressions and markers remain present.\n`;
  }).join("\n") + "\n## Final section\n\nENDNEUTRAL.\n";
  const result = await compileWithXelatex({ tex: markdownManuscriptTex(source), main: "manuscript.tex", bibtex: "never", signal: new AbortController().signal, timeoutMs: 60_000 });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3_000)}`);
  assert.equal(result.timedOut, false); assert.equal(result.aborted, false);
  assert.ok(!/Overfull \\[hv]box|Missing character:/.test(result.log));
  const parser = new PDFParse({ data: result.pdf });
  try {
    const parsed = await parser.getText();
    assert.ok(parsed.total >= 2);
    const text = parsed.text.replace(/\s+/g, "");
    for (let index = 1; index <= 9; index++) {
      const label = String(index).padStart(2, "0");
      for (const prefix of ["BEFORE", "AFTER", "TAIL"]) assert.ok(text.includes(prefix + label));
    }
    for (const phrase of ["0.12345678901234567", "0.42345678901234567", "ENDNEUTRAL"]) assert.ok(text.includes(phrase));
  } finally { await parser.destroy(); }
});

test("real XeLaTeX: dense displays and their numbered notes stay in a single grid (V2, neutral)", async () => {
  const count = 18;
  const source = "# Neutral dense equation fixture\n\n## Sequence\n\n" + Array.from({ length: count }, (_, index) => {
    const number = index + 1;
    const prose = "Neutral prose repeatedly tests an ordinary single-column page with in-flow equations and exact authored content. ".repeat((number % 5) + 1);
    const formula = String.raw`\[\mathbf v=(0.12345678901234567,0.22345678901234567,0.32345678901234567,0.42345678901234567).\tag{${number}}\]`;
    return `BEFOREWIDE${number}. ${prose}\n\n${formula} [An explanation follows the same wide formula at normal size. ENDNOTE${number}.]\n\nAFTERWIDE${number}.\n`;
  }).join("\n") + "\n## Final section\n\nENDNEUTRAL.\n";
  const result = await compileWithXelatex({ tex: markdownManuscriptTex(source), main: "manuscript.tex", bibtex: "never", signal: new AbortController().signal, timeoutMs: 60_000 });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3_000)}`);
  assert.ok(!/Overfull \\[hv]box|Missing character:/.test(result.log));
  const parser = new PDFParse({ data: result.pdf });
  try {
    const parsed = await parser.getText();
    assert.ok(parsed.total >= 2);
    const text = parsed.text.replace(/\s+/g, "");
    assert.equal(text.split("0.42345678901234567").length - 1, count);
    for (let number = 1; number <= count; number++) {
      const before = text.indexOf(`BEFOREWIDE${number}.`);
      const note = text.indexOf(`ENDNOTE${number}.`);
      const after = text.indexOf(`AFTERWIDE${number}.`);
      assert.ok(before >= 0 && before < note && note < after, `strip ${number} and its note stay in order`);
      assert.ok(text.includes(`(${number})`), `strip ${number} keeps its authored tag`);
    }
    assert.ok(text.includes("ENDNEUTRAL."));
  } finally { await parser.destroy(); }
});
