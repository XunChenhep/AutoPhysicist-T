// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts", TeX Live first on
// PATH). The Source Digest and Source Formula Ledger reading versions with their source and formula appendices
// (implementation plan M7 item 7 and its acceptance "用真实 XeLaTeX 逐页检查两份公式附录"): constructed bodies in the
// recommended structure are delivered through the service, the PDF queue compiles them with the real XeLaTeX, and
// the text of every page is extracted. With LW_M7_EVIDENCE=<directory> the PDFs, their TeX and the text of each page
// are copied there for the page-by-page review (output/lightweight-impl/M7/reading-pdf/). Results are "constructed".
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { PDFParse } from "pdf-parse";
import { compileWithXelatex } from "../../../src/lightweight/render/compile.js";
import { sourceAppendices } from "../../../src/lightweight/render/sourceAppendix.js";
import { LW, startHarness } from "../helpers/lightweightHttp.js";
import { DIGEST_BODY, LEDGER_BODY } from "../helpers/sourceBodies.js";

async function pages(bytes: Buffer): Promise<string[]> {
  const parser = new PDFParse({ data: bytes });
  try {
    const result = await parser.getText();
    return result.pages.map(page => page.text);
  } finally { await parser.destroy(); }
}

test("real XeLaTeX: Source Digest and Formula Ledger reading versions with their source and formula appendices, page by page (V2, constructed)", async t => {
  const h = await startHarness(t, { texCompiler: compileWithXelatex });
  const intake = "# Reference Intake\n\nConstructed engineering fixture (M7): a fictitious source, not research.\n";
  const answers = [intake, `${DIGEST_BODY}\n=== AP:ISSUES-AND-REVISIONS ===\nEq. (7) is to be compared with the PDF once it is obtained.\n`, LEDGER_BODY];
  h.fetch.script = (_text, number) => ({ content: answers[number - 1] ?? intake });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "source_formula_ledger" });
  await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true });
  await h.service.idle();
  const report: Record<string, unknown> = {};
  for (const [stageId, body] of [["source_resolution_digest", DIGEST_BODY], ["source_formula_ledger", LEDGER_BODY]] as const) {
    const status = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/${stageId}`)).body.status;
    assert.equal(status.status, "available", JSON.stringify(status.attempts.at(-1)));
    const attempt = status.attempts.at(-1);
    assert.equal(attempt.renderer, "lightweight-reading-v19");
    const pdf = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/${stageId}/${attempt.attemptId}/pdf`)).raw;
    const tex = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/${stageId}/${attempt.attemptId}/tex`)).raw;
    const texts = await pages(pdf);
    const flat = texts.join("\n").replace(/\s+/g, " ");
    // The appendices start on their own pages, after the body and the delivery record.
    const first = texts.findIndex(text => text.includes("Appendix A: Source locations named in the body"));
    const second = texts.findIndex(text => text.includes("Appendix B: Formulas by source location"));
    assert.ok(first > 0 && second >= first, `${stageId}: appendix A on page ${first + 1}, appendix B on page ${second + 1}`);
    assert.ok(!texts[first].includes("Delivery record"), "appendix A starts a new page");
    const appendices = sourceAppendices(stageId, body)!;
    // Every entry of appendix B is on its pages, numbered in order, with its locations as the body writes them.
    const appendixText = texts.slice(second).join("\n").replace(/\s+/g, " ");
    for (const [index, formula] of appendices.formulas.entries()) {
      assert.ok(appendixText.includes(`B${index + 1}.`), `${stageId}: entry B${index + 1}`);
      // A file name the body writes in backticks is typeset as code, without the backticks.
      for (const location of formula.locations) assert.ok(appendixText.includes(location.replace(/`/g, "").replace(/\s+/g, " ")), `${stageId}: ${location}`);
    }
    for (const item of appendices.locations) assert.ok(flat.includes(item.location.replace(/`/g, "").replace(/\s+/g, " ")), `${stageId}: location ${item.location}`);
    assert.match(appendixText, /Sentence next to it in the body: Eq\. \(7\) is (?:garbled|uncertain)/);
    assert.doesNotMatch(appendixText, /Extraction problem stated|Original location/, "the labels do not classify the body's sentences (M7 review)");
    if (stageId === "source_formula_ledger") assert.match(appendixText, /Written with it in the body: for T → ∞/, "the limit condition stays with its formula (M7 review)");
    // Greek letters and scripts come out as mathematics, not as TeX source text.
    assert.ok(!/\\(?:mu|chi|beta|frac|partial)\b/.test(appendixText), `${stageId}: no TeX control word leaks into the appendix text`);
    report[stageId] = { pages: texts.length, appendixA: first + 1, appendixB: second + 1, formulas: appendices.formulas.length, locations: appendices.locations.length,
      problemsWithoutFormula: appendices.problems.length, attempt: attempt.attemptId };
    const directory = process.env.LW_M7_EVIDENCE;
    if (directory) {
      await fs.mkdir(path.join(directory, stageId), { recursive: true });
      await fs.writeFile(path.join(directory, stageId, "reading.pdf"), pdf);
      await fs.writeFile(path.join(directory, stageId, "reading.tex"), tex);
      await fs.writeFile(path.join(directory, stageId, "pages.txt"), texts.map((text, index) => `===== page ${index + 1} of ${texts.length} =====\n${text}`).join("\n"));
      await fs.writeFile(path.join(directory, stageId, "status.json"), `${JSON.stringify(status, null, 2)}\n`);
    }
  }
  if (process.env.LW_M7_EVIDENCE) await fs.writeFile(path.join(process.env.LW_M7_EVIDENCE, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  assert.equal(h.fetch.count, 3, "three stages, three calls; rendering makes no model call");
});
