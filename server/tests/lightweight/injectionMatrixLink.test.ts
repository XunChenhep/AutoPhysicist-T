// Injection matrix of the linked-run creation (implementation plan M10a acceptance: "在 redo-intent 与 link-intent 的每一步
// 之前注入崩溃和写失败。重启后要么完成、要么回滚，不留半重做状态，也不留半写成的继承目录"). One constructed origin; for each of the
// ten steps of linkedRun.ts createLinkedRun a failure (the step throws, the process lives on and removes the staging
// directory) and a crash (the step and every later mutation fail, as if the process had died, so the staging directory is
// left for the restart); then store-level failures and crashes at four chosen writes (the intent, a copy into the staging
// directory of inherited/, the rename to inherited/, the run state). After each case, and
// after recoverLinkStaging (the service's startup), either the linked run exists complete or nothing of it exists: no task
// directory without its files, no half-written inherited/, no staging directory. The origin is never changed.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import type { ModelPricesReading } from "../../src/lightweight/budget.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { createLinkedRun, LINK_STAGING_PATTERN, recoverLinkStaging } from "../../src/lightweight/linkedRun.js";
import { INHERITANCE_LIST_PATH, INHERITANCE_RECORD_PATH, LINK_INTENT_PATH, MANIFEST_PATH } from "../../src/lightweight/linkedRunRecords.js";
import type { StoreMutation } from "../../src/lightweight/store.js";
import { stageIndex, type StageId } from "../../src/lightweight/stages.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { exists, readJson, readState, snapshotChanges, snapshotTree, tempDirectory } from "./helpers/taskFixture.js";

const BOUNDARY: StageId = "source_formula_ledger";
/** M12a review fix batch 2 (findings 9 and 12): the prices are declared in JPY, so the cost values of the new run's control.json carry it. */
const JPY: ModelPricesReading = { currency: "JPY", prices: new Map(), problems: [] };

/** A crash: the failing mutation and every later one (the removal of the staging directory included) throw. */
function crashable() {
  const state = { dead: false, writes: 0, failAt: -1, mode: "fail" as "fail" | "crash" };
  const die = (what: string) => { throw Object.assign(new Error(`injected ${state.mode} before ${what}`), { code: "EIO" }); };
  return {
    state,
    beforeWrite: (relative: string, mutation: StoreMutation) => {
      if (mutation === "unlock") return;
      if (state.dead) throw new Error(`simulated crash: the process is gone (${mutation} ${relative})`);
      if (state.writes++ === state.failAt) { if (state.mode === "crash") state.dead = true; die(`${mutation} ${relative}`); }
    },
    beforeStep: (step: number, at: number) => { if (step === at) { if (state.mode === "crash") state.dead = true; die(`step ${step}`); } },
  };
}

async function assertComplete(root: string, originId: string): Promise<void> {
  assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason: "linked_run_created" });
  assert.equal((await readJson<{ status: string }>(root, LINK_INTENT_PATH)).status, "completed");
  const manifest = await readJson<{ files: { path: string; bytes: number }[] }>(root, MANIFEST_PATH);
  for (const file of manifest.files) assert.equal((await fs.stat(path.join(root, file.path))).size, file.bytes, file.path);
  assert.ok(await exists(root, INHERITANCE_LIST_PATH));
  assert.equal((await readJson<{ origin: { taskId: string } }>(root, INHERITANCE_RECORD_PATH)).origin.taskId, originId);
  assert.ok(!(await fs.readdir(root)).some(name => name.startsWith("inherited.staging-")), "no inherited staging directory is left");
  // M11a review (chunk 4): the origin's reviewer model and execution configuration are the new run's.
  assert.equal((await readJson<{ reviewerModelId: string }>(root, "service/run-config.json")).reviewerModelId, "reviewer-model");
  assert.equal((await readJson<{ timeoutMs: number }>(root, "service/execution-config.json")).timeoutMs, 600_000);
  // M12a review fix batch 2: the cost values with their currencies (the origin's cost is not known, so its default cost budget is 0).
  const control = await readJson<Record<string, unknown>>(root, "control.json");
  assert.deepEqual([control.costLimit, control.costCurrency, control.writingReserveCost, control.writingReserveCostCurrency], [0, "JPY", 2, "JPY"]);
}

test("link-intent injection matrix: a failure or a crash before each of the ten steps, and at chosen writes, leaves the linked run complete or absent after the restart; the origin is never changed", async t => {
  const originRoot = await LightweightEngine.createTask(await tempDirectory(t), { researchNote: "", userGoal: { focusOrExclusions: "Injection fixture: no research." } });
  const provider = new ScriptedProvider((request: ProviderRequest) => (stageIndex(request.stageId) === 1 && !request.requestText.includes("## Tool rounds of this stage") && /\n- read_file: /.test(request.requestText)
    ? { text: toolBlock([{ tool: "read_file", path: "run/user-goal.md" }]), finishReason: "stop" } : constructedAnswer(request)));
  const engine = await LightweightEngine.open(originRoot, { provider, tools: new ScriptedTools() });
  await engine.setStopBoundary(BOUNDARY);
  for (let step = 0; step < 8 && !(await readState(originRoot)).position.delivered.includes(BOUNDARY); step++) await engine.advance();
  // M11a review (chunk 4): the run settings the origin keeps in service/, which the creation writes into the new task (step 5).
  await fs.mkdir(path.join(originRoot, "service"), { recursive: true });
  await fs.writeFile(path.join(originRoot, "service", "run-config.json"), JSON.stringify({ schemaVersion: 1, reviewerModelId: "reviewer-model", savedAt: "2026-09-29T00:00:00.000Z" }));
  await fs.writeFile(path.join(originRoot, "service", "execution-config.json"),
    JSON.stringify({ schemaVersion: 1, pythonExecutable: null, workingDirectory: "working", timeoutMs: 600_000, outputBytes: 65_536, savedAt: "2026-09-29T00:00:00.000Z" }));
  // M12a review fix batch 2: the origin's cost values, given while the prices were declared in JPY (control.json, step 5 of the creation).
  assert.equal((await (await LightweightEngine.open(originRoot, { provider, modelPrices: JPY })).setRunSettings({ costLimit: 50, writingReserveCost: 2 })).rejection, undefined);
  const originId = path.basename(originRoot);
  const before = await snapshotTree(originRoot);
  const casesRoot = await tempDirectory(t);
  let cases = 0;
  const run = async (label: string, arm: (hooks: ReturnType<typeof crashable>) => { step?: number; write?: number }, mode: "fail" | "crash") => {
    const tasksRoot = path.join(casesRoot, `case-${++cases}`);
    await fs.mkdir(tasksRoot);
    const hooks = crashable();
    hooks.state.mode = mode;
    const at = arm(hooks);
    if (at.write !== undefined) hooks.state.failAt = at.write;
    await assert.rejects(createLinkedRun(originRoot, { boundaryStageId: BOUNDARY }, { tasksRoot, prices: JPY, store: { beforeWrite: hooks.beforeWrite }, beforeStep: step => hooks.beforeStep(step, at.step ?? -1) }),
      /injected|simulated crash/, label);
    const names = await fs.readdir(tasksRoot);
    if (mode === "fail") assert.deepEqual(names, [], `${label}: a failure removes the staging directory at once`);
    else assert.ok(names.every(name => LINK_STAGING_PATTERN.test(name)), `${label}: only a staging directory can be left (${names.join(", ")})`);
    // The restart (the service's startup scan): completed or rolled back.
    const outcome = await recoverLinkStaging(tasksRoot);
    const left = await fs.readdir(tasksRoot);
    assert.ok(!left.some(name => LINK_STAGING_PATTERN.test(name)), `${label}: no staging directory after the restart`);
    if (outcome.completed.length) {
      assert.deepEqual(left, outcome.completed, label);
      await assertComplete(path.join(tasksRoot, outcome.completed[0]), originId);
      return "completed";
    }
    assert.deepEqual(left, [], `${label}: rolled back, nothing of the linked run exists`);
    return "rolled_back";
  };
  const outcomes: Record<string, string> = {};
  for (let step = 1; step <= 10; step++) for (const mode of ["fail", "crash"] as const) outcomes[`step ${step} ${mode}`] = await run(`step ${step} ${mode}`, () => ({ step }), mode);
  // Every step up to the completed intent rolls back; a crash before the final rename completes at the restart.
  for (let step = 1; step <= 10; step++) {
    assert.equal(outcomes[`step ${step} fail`], "rolled_back", `step ${step} fail`);
    assert.equal(outcomes[`step ${step} crash`], step === 10 ? "completed" : "rolled_back", `step ${step} crash`);
  }
  // Store-level: the intent, a copy into the staging of inherited/, the rename to inherited/ and the state (the steps between
  // them are covered step by step above; four writes keep the quick layer within its budget).
  const probe = crashable();
  const writes: string[] = [];
  const probeRoot = path.join(casesRoot, "probe");
  await fs.mkdir(probeRoot);
  const created = await createLinkedRun(originRoot, { boundaryStageId: BOUNDARY }, { tasksRoot: probeRoot, prices: JPY, store: { beforeWrite: (relative, mutation) => { if (mutation !== "unlock") writes.push(`${mutation}:${relative}`); probe.beforeWrite(relative, mutation); } } });
  assert.ok(!("problems" in created));
  await assertComplete(path.join(probeRoot, created.taskId), originId);
  const index = (predicate: (write: string) => boolean) => { const found = writes.findIndex(predicate); assert.ok(found >= 0); return found; };
  const chosen = {
    intent: index(write => write === `write:${LINK_INTENT_PATH}`),
    copy: index(write => write.includes("inherited.staging-") && write.includes("/stages/")),
    publish: index(write => write === "write:inherited"),
    state: index(write => write === "write:run/state.json"),
    // M11a review (chunk 4): the new writes of step 5, the new run's reviewer model and execution configuration.
    runConfig: index(write => write === "write:service/run-config.json"),
    executionConfig: index(write => write === "write:service/execution-config.json"),
    // M12a review fix batch 2: the new run's controls, with the currency of each cost value.
    control: index(write => write === "write:control.json"),
  };
  for (const [name, write] of Object.entries(chosen)) for (const mode of ["fail", "crash"] as const)
    assert.equal(await run(`write ${name} ${mode}`, () => ({ write }), mode), "rolled_back", `write ${name} ${mode}`);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(originRoot)), [], "the origin is never changed");
});
