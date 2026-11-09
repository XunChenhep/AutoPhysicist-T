// Crash and write-failure injection matrix, M4 part (standing rule: every new persistent write joins the
// matrix; M4 review). M4 writes the local notes about a request's composition (problems of
// model-limits.json, the declared-limit walk, inputs left out) to run/state.json before the call's
// files. Every write of the scenario to engine core M2 paths is injected, as a failed write and as a
// crash; after a restart the stage is driven to delivery and its delivery record must carry each note
// once (helpers/m3WriteScenarios.ts M4_WRITE_SCENARIOS).
import assert from "node:assert/strict";
import test from "node:test";
import { isAnswerSave, M2_PATH, M4_WRITE_SCENARIOS, probeWrites, runWriteCell } from "./helpers/m3WriteScenarios.js";

for (const scenario of M4_WRITE_SCENARIOS) {
  test(`injection matrix (M4 notes, M2 paths): ${scenario.name}`, async t => {
    const { template, writes } = await probeWrites(t, scenario);
    const cells = writes.filter((write, index) => write.calls >= scenario.m3From && M2_PATH.test(write.label) && !isAnswerSave(writes, index));
    const requestAt = writes.findIndex(write => write.label === "write:calls/<call>/request.md");
    assert.ok(requestAt > 0 && writes[requestAt - 1].label === "write:run/state.json", `the notes are written to run/state.json right before the request (${writes.map(write => write.label).join(", ")})`);
    for (const cell of cells) for (const mode of ["fail", "crash"] as const)
      await t.test(`${mode} before write #${cell.index + 1} (${cell.label})`, async sub => { await runWriteCell(sub, scenario, template, cell.index, mode, cell.label); });
  });
}
