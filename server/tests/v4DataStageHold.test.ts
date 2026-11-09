/** Synthetic local lifecycle only; no network or scientific author. */
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS, V4OperatorActionRequired } from "../src/v4/manualResearchPolicy.js";
import { DATA_SUPPLY_BINDING, validDataSupplySession } from "../src/v4/dataSupplyPolicy.js";
import { V4_STAGE_IDS, fingerprintForSession } from "../src/v4/contract.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4Session } from "../src/v4/types.js";

async function fixture(t: TestContext, legacy = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-data-stage-hold-"));
  const store = new V4SessionStore(root), controllers: V4Controller[] = [];
  if (legacy) {
    const create = store.create.bind(store);
    store.create = async state => { const old = structuredClone(state); delete old.dataSupplyPolicy; await create(old); };
  }
  let failPreparation = true, prepares = 0;
  const protocol = { ...manualResearchProtocol, prepare: (request: Parameters<typeof manualResearchProtocol.prepare>[0]) => {
    prepares++;
    if (failPreparation) throw new V4OperatorActionRequired("Synthetic complete reading input allowance requires preparation repair; nothing was read.");
    return manualResearchProtocol.prepare(request);
  } };
  const restart = () => {
    const controller = new V4Controller({ store, stageProtocols: [protocol], provider: { mode: "simulation",
      complete: async () => { throw new Error("Synthetic test forbids provider dispatch."); } } });
    controllers.push(controller); return controller;
  };
  t.after(async () => { controllers.forEach(item => item.dispose()); await fs.rm(root, { recursive: true, force: true }); });
  const controller = restart(), created = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    manualProvider: fixedManualProvider("synthetic-data-hold"), limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  if (legacy) delete created.dataSupplyPolicy;
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf("idea_generation"), V4_STAGE_IDS.indexOf("data_contract"))) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    artifacts.push(...result.artifacts.map(item => researchFixtureArtifact(item.kind, item.content, stage)));
  }
  const state: V4Session = { ...created, revision: 1, stageId: "data_contract", status: "ready", artifacts };
  for (const prior of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf(state.stageId))) {
    state.stages[prior].status = "accepted";
    state.stages[prior].acceptedArtifactIds = artifacts.filter(item => item.stageId === prior).map(item => item.id);
  }
  await store.commit(state.id, 0, state);
  return { store, controller, state, restart, allowPreparation: () => { failPreparation = false; }, prepares: () => prepares };
}

test("Data preparation failure remains at its current stage across restart; explicit retry uses original allowance", async t => {
  const f = await fixture(t), original = f.state;
  const held = await f.controller.command(original.id, { requestId: "prepare", action: "continue" });
  assert.equal(held.stageId, original.stageId); assert.equal(held.status, "paused");
  assert.equal(held.dataStageHold?.recovery, "retry_preparation"); assert(validDataSupplySession(held));
  assert.equal(held.totalRequests, 0); assert.equal(held.forwardCompletion, undefined); assert.equal(held.terminal, null);
  assert.deepEqual(held.artifacts, original.artifacts); assert.equal(held.deadlineAt, original.deadlineAt);
  const controller = f.restart(), read = await controller.read(original.id);
  assert.deepEqual(read?.dataStageHold, held.dataStageHold); assert.equal(f.prepares(), 1);
  f.allowPreparation();
  const resumed = await controller.command(original.id, { requestId: "explicit-retry", action: "continue" });
  assert.equal(resumed.stageId, original.stageId); assert.equal(resumed.dataStageHold, undefined);
  assert.equal(resumed.totalRequests, 1); assert.equal(resumed.attempts.at(-1)?.status, "waiting_manual");
  assert.equal(resumed.deadlineAt, original.deadlineAt); assert.equal(resumed.stages.data_contract.startedAt, held.stages.data_contract.startedAt);
  assert.deepEqual(resumed.dataSupplyPolicy, DATA_SUPPLY_BINDING);
});

test("exhausted Data correction holds without skipping or renewing; explicit stop delivers factual control report", async t => {
  const f = await fixture(t), state = structuredClone(f.state);
  state.revision++; state.nextCallKind = "scientific_repair";
  state.stages.data_contract.calls.scientific_repair = state.limits.scientificRepairs;
  await f.store.commit(state.id, f.state.revision, state);
  const held = await f.controller.command(state.id, { requestId: "exhaust", action: "continue" });
  assert.equal(held.stageId, "data_contract"); assert.equal(held.dataStageHold?.recovery, "inspect_technical_failure");
  assert.equal(held.forwardCompletion, undefined); assert.equal(held.stages.data_auto_acquisition.status, "not_started");
  assert.equal(f.prepares(), 0);
  await assert.rejects(f.restart().command(state.id, { requestId: "cannot-renew", action: "continue" }), /No allowance was renewed/);
  assert.deepEqual(await f.controller.read(state.id), held);
  const stopped = await f.controller.command(state.id, { requestId: "explicit-stop", action: "stop" });
  assert(stopped.terminal); assert.equal(stopped.dataStageHold, undefined); assert.equal(stopped.totalRequests, held.totalRequests);
  assert.equal(stopped.terminal.publicationReady, false);
  assert.match(stopped.terminal.reportText, /Preserved Data technical hold/);
  assert(stopped.artifacts.some(item => item.kind === "final_report" && item.author === "local_mechanical"));
  assert.equal(stopped.stages.data_contract.calls.scientific_repair, state.limits.scientificRepairs);
});

test("Data binding is fingerprinted and immutable; historical absence retains downgrade semantics", async t => {
  const f = await fixture(t), removed = structuredClone(f.state); delete removed.dataSupplyPolicy;
  assert.notEqual(fingerprintForSession(f.state), fingerprintForSession(removed));
  removed.revision++;
  await assert.rejects(f.store.commit(f.state.id, f.state.revision, removed), /Data supply policy is creation-only/);
  const old = await fixture(t, true);
  const stopped = await old.controller.command(old.state.id, { requestId: "historical", action: "continue" });
  assert.equal(stopped.dataStageHold, undefined); assert.equal(stopped.forwardCompletion?.outcome, "technical_stop");
});
