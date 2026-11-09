// Crash and write-failure injection of the current manuscript's write points (M13a part A; implementation plan M13a acceptance
// "注入矩阵扩展到稿件登记"; standing rule: every new persistent write joins the matrix). Each write point of helpers/manuscriptMatrix.ts
// (a Manuscript Review delivery with two manuscript files: both files, delivery.json, run/registry.json and the commit's run/state.json;
// a user edit of a file of the current manuscript: its version file, its line of run/edits.jsonl, the file itself, run/edits-applied.jsonl)
// is failed and crashed once (decision D32: two cells per new write point in the quick layer; every write of the three scenarios is in
// the V2 layer, v2/injectionMatrixManuscript2.v2.ts). Each cell checks that the current manuscript is all old or all new, the invariants
// (assertInvariants with assertManuscriptRecords), and that the next request carries the manuscript the rule then names.
// M13a B3 (design V6, the manuscript PDF's write points; decision D32): the writes of a manuscript PDF job (helpers/manuscriptPdf.ts:
// a Markdown draft with a figure and the author snapshot, REVTeX source with its .bib and a task figure, a manuscript whose main file
// cannot be told): its start (the pending status), its attempt directory (a source file, figures.json), its end (the PDF, the final
// status) and its failure (the failed attempt's status), each failed and crashed once; every write of the three jobs is in the V2 layer.
// Each cell checks that the delivery and the run state are untouched and that a retry or a restart ends the PDF as without injection.
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { manuscriptCell, QUICK_WRITE_POINTS, SCENARIOS, scenarioWrites, type ManuscriptScenario } from "./helpers/manuscriptMatrix.js";
import { PDF_SCENARIOS, pdfCell, pdfScenarioWrites, QUICK_PDF_WRITE_POINTS, type PdfScenario } from "./helpers/manuscriptPdf.js";

/** The writes of each scenario, recorded once in this process. */
const recorded = new Map<ManuscriptScenario, Promise<string[]>>();
const writesOf = (t: TestContext, scenario: ManuscriptScenario) => {
  if (!recorded.has(scenario)) recorded.set(scenario, scenarioWrites(t, scenario));
  return recorded.get(scenario)!;
};

for (const point of QUICK_WRITE_POINTS) {
  const scenario = SCENARIOS[point.scenario];
  test(`manuscript injection: ${scenario.name}, ${point.label}, failed and crashed`, async t => {
    const labels = await writesOf(t, scenario);
    const positions = labels.flatMap((label, index) => (label === point.label ? [index] : []));
    const index = point.occurrence === "last" ? positions.at(-1) : positions[point.occurrence - 1];
    assert.ok(index !== undefined, `${point.label} is among the writes: ${labels.join(", ")}`);
    for (const mode of ["fail", "crash"] as const)
      await t.test(`${mode} before write #${index + 1} (${point.label})`, sub => manuscriptCell(sub, scenario, index, mode, point.label));
  });
}

/** The writes of each manuscript PDF job, recorded once in this process. */
const recordedPdf = new Map<PdfScenario, Promise<string[]>>();
const pdfWritesOf = (t: TestContext, scenario: PdfScenario) => {
  if (!recordedPdf.has(scenario)) recordedPdf.set(scenario, pdfScenarioWrites(t, scenario));
  return recordedPdf.get(scenario)!;
};

for (const point of QUICK_PDF_WRITE_POINTS) {
  const scenario = PDF_SCENARIOS[point.scenario];
  test(`manuscript PDF injection: ${scenario.name}, ${point.label}, failed and crashed`, async t => {
    const labels = await pdfWritesOf(t, scenario);
    const positions = labels.flatMap((label, index) => (label === point.label ? [index] : []));
    const index = point.occurrence === "last" ? positions.at(-1) : positions[point.occurrence - 1];
    assert.ok(index !== undefined, `${point.label} is among the writes: ${labels.join(", ")}`);
    for (const mode of ["fail", "crash"] as const)
      await t.test(`${mode} before write #${index + 1} (${point.label})`, sub => pdfCell(sub, scenario, index, mode, point.label));
  });
}
