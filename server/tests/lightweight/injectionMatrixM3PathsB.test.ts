// Crash and write-failure injection matrix, engine core M3 part three, second half: scenarios 4 to 6
// of six (see injectionMatrixM3PathsA.test.ts and helpers/m3WriteScenarios.ts; review of M3).
import assert from "node:assert/strict";
import test from "node:test";
import { isAnswerSave, M2_PATH, probeWrites, runWriteCell, WRITE_SCENARIOS } from "./helpers/m3WriteScenarios.js";

for (const scenario of WRITE_SCENARIOS.slice(3, 6)) {
  test(`injection matrix (M3 code, M2 paths): ${scenario.name}`, async t => {
    const { template, writes } = await probeWrites(t, scenario);
    const cells = writes.filter((write, index) => write.calls >= scenario.m3From && M2_PATH.test(write.label) && !isAnswerSave(writes, index));
    assert.ok(cells.length > 0, `${scenario.name}: M3 code writes M2 paths (${writes.map(write => write.label).join(", ")})`);
    for (const cell of cells) for (const mode of ["fail", "crash"] as const)
      await t.test(`${mode} before write #${cell.index + 1} (${cell.label})`, async sub => { await runWriteCell(sub, scenario, template, cell.index, mode, cell.label); });
  });
}
