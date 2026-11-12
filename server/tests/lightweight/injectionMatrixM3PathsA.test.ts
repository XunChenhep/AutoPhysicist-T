// Crash and write-failure injection matrix, engine core M3 part three (standing rule: every new
// persistent write joins the matrix; review of M3). The M3 code writes engine core M2 paths too: the
// state after a tool round, a continuation, a technical retry, a shrink resend, a wrap-up and the
// retry_wrapup exit, and the files of the call it opens. Those writes are injected here, each as a
// failed write and as a crash; after a restart the stage is driven to delivery and the records are
// checked (helpers/m3WriteScenarios.ts). Scenarios 1 to 3 of six (the file is split in two so the
// quick layer runs the halves in parallel).
import assert from "node:assert/strict";
import test from "node:test";
import { isAnswerSave, M2_PATH, probeWrites, runWriteCell, WRITE_SCENARIOS } from "./helpers/m3WriteScenarios.js";

for (const scenario of WRITE_SCENARIOS.slice(0, 3)) {
  test(`injection matrix (M3 code, M2 paths): ${scenario.name}`, async t => {
    const { template, writes } = await probeWrites(t, scenario);
    const cells = writes.filter((write, index) => write.calls >= scenario.m3From && M2_PATH.test(write.label) && !isAnswerSave(writes, index));
    assert.ok(cells.length > 0, `${scenario.name}: M3 code writes M2 paths (${writes.map(write => write.label).join(", ")})`);
    for (const cell of cells) for (const mode of ["fail", "crash"] as const)
      await t.test(`${mode} before write #${cell.index + 1} (${cell.label})`, async sub => { await runWriteCell(sub, scenario, template, cell.index, mode, cell.label); });
  });
}
