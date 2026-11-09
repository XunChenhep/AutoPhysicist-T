// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts", TeX Live first on PATH). The
// reading-version defect 1 of the second real run (M12b, run-10; M13a B0, decisions D14 and D15) with the real XeLaTeX: a body
// constructed in the shapes of run-10's stage 17 (table cells with <br> and bullets) and stage 19 (a data row whose first cell
// is "[lo, hi]"), with a first cell starting with "*", header cells with <br>, <br> in centred and right-aligned columns
// (\linebreak{}, a line starting with [ after it), and a verbose table set as row details whose
// cell has a display formula followed by a <br>, compiles through the service's PDF queue (stage 19's shape had no PDF
// under renderer v3); the PDF text has the "[lo, hi]" row, the star, and no "<br>". With LW_M13A_EVIDENCE=<directory> the PDF,
// its TeX and the compile log are copied to <directory>/reading-m12b/. Results are "constructed".
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { PDFParse } from "pdf-parse";
import { compileWithXelatex } from "../../../src/lightweight/render/compile.js";
import { READING_VERSION_RENDERER } from "../../../src/lightweight/render/readingVersion.js";
import { LW, startHarness } from "../helpers/lightweightHttp.js";

const BODY = `## Checks of the plan

Constructed engineering fixture (M13a B0): the shapes of two tables of a real run, not its text.

| Check | Input | Expected |
| --- | --- | --- |
| S1 | Three points at 0.15, 0.17 and 0.19:<br>• $d=(0.50,1.10,1.80)$<br>• the third changed to 1.70 | • lo = 0.475, hi = 0.4875, not fail<br>• hi = 0.4625, fail<br>(worked by hand; tolerance $10^{-12}$) |
| S4 | Data equal to $0.3\\,r$ with 5% errors:<br>• at the first temperatures<br>• on a wider grid | • "inconclusive" (no coverage)<br>• "pass" |

## Results

| Quantity | Fit A (central) | Fit B (central) |
|---|---|---|
| fit points / window points | 9 / 8 | 21 / 11 |
| $N_{\\chi^2}$ | 0.272166 | 0.326004 |
| [lo, hi] | [0.296056, 0.221662] | [0.328741, 0.268586] |
| * = significant | yes | no |
| verdict | fail | fail |

| Value<br>(unit) | Note | Centre<br>(c) |
| ---: | --- | :---: |
| 1.5<br>(fixed) | <br>first line<br><br>second line<br> | x<br>[y] |

| Item | Detail |
| --- | --- |
| [first]<br>second | ${"A long sentence of the detail column. ".repeat(14).trim()}<br>after the long text |
| * starred | \\[ E = m c^2 \\]<br>after the display |
`;

async function pdfText(bytes: Buffer): Promise<{ text: string; pages: number }> {
  const parser = new PDFParse({ data: bytes });
  try { const result = await parser.getText(); return { text: result.text, pages: result.total }; } finally { await parser.destroy(); }
}

test("real XeLaTeX: tables with a first cell starting with [ or *, and <br> in table cells (run-10 stages 17 and 19 shapes), render with every entry; no <br> is left (V2, constructed)", async t => {
  const h = await startHarness(t, { texCompiler: compileWithXelatex });
  h.fetch.script = () => ({ content: `${BODY}=== AP:ISSUES-AND-REVISIONS ===\n| Open point | State |\n| --- | --- |\n| [a] | open<br>(to check) |\n` });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle();
  const status = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status;
  assert.equal(status.status, "available", JSON.stringify(status.attempts.at(-1)));
  const attempt = status.attempts.at(-1);
  assert.equal(attempt.renderer, READING_VERSION_RENDERER);
  assert.equal(attempt.renderer, "lightweight-reading-v19");
  const root = path.join(h.appData, "lightweight", "tasks", taskId);
  const log = await fs.readFile(path.join(root, attempt.logPath), "utf8");
  const tex = await fs.readFile(path.join(root, attempt.texPath), "utf8");
  const pdf = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake/${attempt.attemptId}/pdf`)).raw;
  const { text, pages } = await pdfText(pdf);
  const flat = text.replace(/\s+/g, "");
  for (const piece of ["[lo,hi][0.296056,0.221662][0.328741,0.268586]", "*=significant", "*starred", "[first]", "second", "Value", "(unit)", "Centre", "(c)", "1.5", "(fixed)", "[y]", "firstline", "secondline",
    "•lo=0.475,hi=0.4875,notfail", "•hi=0.4625,fail", "(workedbyhand;tolerance", "afterthelongtext", "afterthedisplay", "[a]", "open", "(tocheck)"])
    assert.ok(flat.includes(piece), `${piece} in the PDF text`);
  assert.ok(!/<br/i.test(text), "no <br> is printed");
  assert.match(text, /Table rendered as row details/, "the verbose table is set as row details");
  // The three line breaks of S1's input cell put its bullets on lines of their own.
  assert.match(text, /Three points at 0\.15, 0\.17 and 0\.19:\s*\n\s*•/);
  const lastPass = log.slice(log.lastIndexOf("--- XeLaTeX pass"));
  assert.doesNotMatch(lastPass, /Missing number|Misplaced|There's no line here to end/);
  const directory = process.env.LW_M13A_EVIDENCE;
  if (directory) {
    await fs.mkdir(path.join(directory, "reading-m12b"), { recursive: true });
    await fs.writeFile(path.join(directory, "reading-m12b", "reading.pdf"), pdf);
    await fs.writeFile(path.join(directory, "reading-m12b", "reading.tex"), tex);
    await fs.writeFile(path.join(directory, "reading-m12b", "compile.log"), log);
    await fs.writeFile(path.join(directory, "reading-m12b", "text.txt"), `pages: ${pages}\n${text}`);
  }
  assert.equal(h.fetch.count, 1, "rendering makes no model call");
});
