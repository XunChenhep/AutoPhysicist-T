// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts", TeX Live first on
// PATH). The reading-version defects of the first real run (M9, batch other-flow; m9-defects.md F1 and
// m9-pdf-check.md R1-R9) with the real XeLaTeX: a constructed body written the way the M9 bodies were (units with
// Unicode exponents, ≈ and ≤ in running text, a subscript, a prime, a Latin letter the text font lacks, a nine-column
// table of numbers, a table with long paths and a query, a list item starting with a bracket, straight quotes)
// compiles with no character missing from the fonts, keeps the exponents and signs in the PDF text, and no long path or
// query runs into the next column (no overfull line wider than 20 pt). With LW_M9_EVIDENCE=<directory> the PDF,
// its TeX and the compile log are copied there. Results are "constructed".
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { PDFParse } from "pdf-parse";
import { compileWithXelatex } from "../../../src/lightweight/render/compile.js";
import { LW, startHarness } from "../helpers/lightweightHttp.js";

const BODY = `## At a glance

Constructed engineering fixture (M9 batch other-flow): a fictitious source, not research.

## Parameters and quantities

The fit gives b = 0.0330 GeV⁴, n = −0.0010 GeV⁶ and h = 0.0039 GeV⁴; the horizon sits at z_h ≈4.1 GeV⁻¹ and the ratio is ≈0.15.
A subscript x₂, a bound T ≤ T′, a derivative ∂P/∂T, letters ǫ and ɛ from the extracted text, and "straight quotes" as typed.

| z | I1 | I2 | I3 | I4 | I5 | I6 | I7 | I8 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0.1 | 0.26438 | 0.26511 | 0.26602 | 0.26711 | 0.26838 | 0.26983 | 0.27146 | 0.27327 |
| 0.2 | 0.28438 | 0.28511 | 0.28602 | 0.28711 | 0.28838 | 0.28983 | 0.29146 | 0.29327 |

| File | Representation | Reader | Location |
| --- | --- | --- | --- |
| \`sources/acquire-2512.01836-2e0c1f3a/text/0001-main.tex\` | TeX source | \`arxiv-source-text-extraction-v1\` | \`https://arxiv.org/src/2512.01836\` |
| \`sources/search-inspire-cf9cfc8c/results.md\` | search results | \`inspire\` | \`https://inspirehep.net/api/literature?q=refersto%3Arecid%3A3088146&size=25&fields=control_number,titles\` |

- [39, 41] = two entries of the bibliography.
- The value $x=1$. Then $y=2$, and so on.
`;

test("real XeLaTeX: M9's text characters, wide and path-heavy tables, bracketed list items and quotes (V2, constructed)", async t => {
  const h = await startHarness(t, { texCompiler: compileWithXelatex });
  h.fetch.script = () => ({ content: `${BODY}=== AP:ISSUES-AND-REVISIONS ===\nNone.\n` });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle();
  const status = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status;
  assert.equal(status.status, "available", JSON.stringify(status.attempts.at(-1)));
  const attempt = status.attempts.at(-1);
  const root = path.join(h.appData, "lightweight", "tasks", taskId);
  const log = await fs.readFile(path.join(root, attempt.logPath), "utf8");
  const lastPass = log.slice(log.lastIndexOf("--- XeLaTeX pass"));
  assert.deepEqual(lastPass.match(/Missing character: [^\n]*/g) ?? [], [], "no character is missing from the fonts");
  assert.equal(attempt.missingCharacters, undefined);
  const overfull = [...lastPass.matchAll(/Overfull \\hbox \(([\d.]+)pt too wide\)/g)].map(match => Number(match[1]));
  assert.ok(overfull.every(width => width <= 20), `no line runs more than 20 pt over: ${overfull}`);
  const pdf = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake/${attempt.attemptId}/pdf`)).raw;
  const parser = new PDFParse({ data: pdf });
  let text: string;
  try { text = (await parser.getText()).text; } finally { await parser.destroy(); }
  const flat = text.replace(/\s+/g, "");
  for (const piece of ["GeV4", "GeV6", "GeV−1", "≈4.1", "≈0.15", "x2", "≤", "T′", "∂P/∂T", "ǫ", "ɛ", "\"straightquotes\"", "[39,41]", "0.27327"])
    assert.ok(flat.includes(piece), `${piece} in the PDF text`);
  assert.ok(!/Row1/.test(flat), "the nine-column table is a table, not row details");
  const directory = process.env.LW_M9_EVIDENCE;
  if (directory) {
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, "reading.pdf"), pdf);
    await fs.writeFile(path.join(directory, "reading.tex"), await fs.readFile(path.join(root, attempt.texPath)));
    await fs.writeFile(path.join(directory, "compile.log"), log);
  }
});
