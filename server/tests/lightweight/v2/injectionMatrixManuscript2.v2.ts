// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts"). M13a part A (implementation plan M13a
// acceptance "注入矩阵扩展到稿件登记"; design Part A, tests; decision D32): every write of the three scenarios of
// helpers/manuscriptMatrix.ts, each failed and crashed: a Manuscript Review delivery with two manuscript files, a Journal-Fit Review
// delivery without manuscript files (Final Report then carries Manuscript Review's manuscript), and a user edit of a file of the current
// manuscript. After each cell the current manuscript is all old or all new, the invariants hold (assertInvariants with
// assertManuscriptRecords), and the next request, after the task is reopened as after a restart (crash) or continued (failure), carries
// exactly the manuscript the rule names. The quick layer has the two cells of each new write point (injectionMatrixManuscript.test.ts).
// No network, no model call.
// M13a B3 (design V6; decision D32): every write of the three manuscript PDF jobs of helpers/manuscriptPdf.ts (a Markdown draft with a
// figure and the author snapshot, REVTeX source with its .bib and a task figure, a manuscript whose main file cannot be told), each failed
// and crashed: the delivery and the run state are untouched, and a retry or a restart ends the PDF as without injection, with no attempt
// left pending and the earlier attempts' files unchanged. The quick layer has the start, attempt directory, end and failure points.
import test from "node:test";
import { manuscriptCell, SCENARIOS, scenarioWrites } from "../helpers/manuscriptMatrix.js";
import { PDF_SCENARIOS, pdfCell, pdfScenarioWrites } from "../helpers/manuscriptPdf.js";

for (const scenario of Object.values(SCENARIOS)) {
  test(`manuscript injection matrix (V2): ${scenario.name}, every write`, async t => {
    const labels = await scenarioWrites(t, scenario);
    for (const [index, label] of labels.entries())
      for (const mode of ["fail", "crash"] as const)
        await t.test(`${mode} before write #${index + 1} (${label})`, sub => manuscriptCell(sub, scenario, index, mode, label));
  });
}

for (const scenario of Object.values(PDF_SCENARIOS)) {
  test(`manuscript PDF injection matrix (V2): ${scenario.name}, every write`, async t => {
    const labels = await pdfScenarioWrites(t, scenario);
    for (const [index, label] of labels.entries())
      for (const mode of ["fail", "crash"] as const)
        await t.test(`${mode} before write #${index + 1} (${label})`, sub => pdfCell(sub, scenario, index, mode, label));
  });
}
