// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts"). The full
// injection matrix of the M3 write scenarios: every write of each operation, whatever its path, is
// failed once and crashed once; then the stage is driven to delivery and the records are checked
// (helpers/m3WriteScenarios.ts). The quick layer injects the M2-path writes of the M3 code only.
import assert from "node:assert/strict";
import test from "node:test";
import { probeWrites, runWriteCell, WRITE_SCENARIOS } from "../helpers/m3WriteScenarios.js";

for (const scenario of WRITE_SCENARIOS) {
  test(`full injection matrix (V2): ${scenario.name}`, async t => {
    const { template, writes } = await probeWrites(t, scenario);
    assert.ok(writes.length > 0);
    for (const cell of writes) for (const mode of ["fail", "crash"] as const)
      await t.test(`${mode} before write #${cell.index + 1} (${cell.label})`, async sub => { await runWriteCell(sub, scenario, template, cell.index, mode, cell.label); });
  });
}
