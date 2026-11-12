import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { V4MockProvider, V4_MOCK_SCENARIOS, mockStageSuccess, type V4MockScenario } from "../src/v4/mockProvider.js";
import { V4_STAGE_IDS, forwardTransition } from "../src/v4/contract.js";
import type { V4Provider, V4ProviderRequest, V4Session } from "../src/v4/types.js";

async function fixture(t: { after(fn: () => Promise<void>): void }, provider: V4Provider) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-v4-whole-flow-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  const controller = new V4Controller({ store, provider });
  t.after(async () => {
    controller.dispose();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^autophysicist-v4-whole-flow-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 30 });
  });
  return { root, store, controller };
}

async function auto(controller: V4Controller, scenario: V4MockScenario) {
  const initial = await controller.create({ seed: { scenario, simulation: true }, limits: { retryBackoffMs: 0 } });
  return controller.command(initial.id, { requestId: "auto-whole-flow", action: "auto" });
}

test("unknown budget fields, including inherited object property names, never create a session", async t => {
  const provider = new V4MockProvider();
  const { controller, store } = await fixture(t, provider);
  for (const key of ["otherBudget", "constructor", "toString", "__proto__"]) {
    await assert.rejects(controller.create({ seed: { simulation: true }, limits: { [key]: 1 } }), /Invalid budget value/);
  }
  assert.equal(provider.calls.length, 0);
  await assert.rejects(fs.access(store.rootPath), { code: "ENOENT" });
});

test("all 25 scientific stage identities advance through one offline controller; the candidate remains simulation-only", async t => {
  const provider = new V4MockProvider();
  const { controller, store } = await fixture(t, provider);
  const result = await auto(controller, "success");
  assert.equal(result.terminal?.kind, "manuscript_candidate");
  assert.equal(result.terminal?.simulation, true);
  assert.equal(result.terminal?.publicationReady, false);
  assert.match(result.terminal!.reportText, /SIMULATION ONLY/);
  assert.equal(result.totalRequests, 25);
  assert.deepEqual(provider.calls.map(call => call.stageId), V4_STAGE_IDS);
  assert.equal(Object.values(result.stages).filter(stage => stage.status === "accepted").length, 25);
  assert.equal(result.artifacts.length, 26);
  assert.equal(result.commands[0].status, "completed");
  assert.equal(result.terminal?.subject.kind, "research_target");
  assert.equal(result.usage.cost, null);
  assert.deepEqual(await new V4SessionStore(store.rootPath).read(result.id), result);
});

test("the registered no-calculation branch skips exactly four program stages without manufacturing program evidence", async t => {
  const provider = new V4MockProvider();
  const { controller } = await fixture(t, provider);
  const result = await auto(controller, "no_calculation");
  const transition = forwardTransition("calculation_need_check", "no_calculation_required");
  assert.equal(transition.nextStageId, "evidence_synthesis");
  assert.deepEqual(transition.skippedStageIds, ["programming_plan", "program_data_preparation", "program_execution", "computation_review"]);
  assert.equal(result.totalRequests, 21);
  assert.equal(result.terminal?.kind, "manuscript_candidate");
  for (const id of transition.skippedStageIds) {
    assert.equal(result.stages[id].status, "skipped");
    assert.equal(result.artifacts.some(artifact => artifact.stageId === id), false);
    assert.equal(provider.calls.some(call => call.stageId === id), false);
  }
  assert.throws(() => forwardTransition("derivation_execution", "no_calculation_required"));
  assert.throws(() => forwardTransition("calculation_need_check", "return_to_derivation"));
});

for (const [scenario, outcome, stageId] of [
  ["missing_evidence", "evidence_insufficient", "data_need_check"],
  ["invalid_premise", "invalid_premise", "calculation_need_check"],
] as const) {
  test(`${scenario}: a bound simulated scientific closure ends before dependent work, without a final provider call`, async t => {
    const provider = new V4MockProvider();
    const { controller, store } = await fixture(t, provider);
    const result = await auto(controller, scenario);
    assert.equal(result.terminal?.kind, outcome);
    assert.equal(result.stageId, stageId);
    assert.equal(result.stages[stageId].status, "failed");
    assert.equal(result.stages.final_report.status, "not_executed");
    assert.equal(result.stages.program_execution.status, "not_executed");
    assert.ok(result.terminal?.decisionAttemptId);
    assert.equal(result.attempts.find(attempt => attempt.id === result.terminal?.decisionAttemptId)?.status, "accepted");
    const saved = await store.read(result.id);
    const calls = provider.calls.length;
    for (const action of ["continue", "auto", "pause", "recover", "stop"] as const) {
      assert.deepEqual(await controller.command(result.id, { requestId: `terminal-${action}`, action }), result);
    }
    assert.equal(provider.calls.length, calls);
    assert.deepEqual(await store.read(result.id), saved);
  });
}

for (const scenario of ["format_once", "repair_once"] as const) {
  test(`${scenario}: local correction changes only the unaccepted stage, consumes its own budget and then advances`, async t => {
    const provider = new V4MockProvider();
    const { controller } = await fixture(t, provider);
    const result = await auto(controller, scenario);
    assert.equal(result.terminal?.kind, "manuscript_candidate");
    assert.equal(result.totalRequests, 26);
    const stage = scenario === "format_once" ? "source_formula_ledger" : "derivation_execution";
    const kind = scenario === "format_once" ? "format_repair" : "scientific_repair";
    const attempts = result.attempts.filter(attempt => attempt.stageId === stage);
    assert.equal(attempts.length, 2);
    assert.deepEqual(attempts.map(attempt => attempt.kind), ["author", kind]);
    assert.equal(attempts[0].inputFingerprint, attempts[1].inputFingerprint);
    assert.equal(result.stages[stage].calls[kind], 1);
    assert.equal(result.artifacts.filter(artifact => artifact.stageId === stage).length, 1);
    const positions = provider.calls.map(call => V4_STAGE_IDS.indexOf(call.stageId));
    assert.ok(positions.every((position, index) => index === 0 || position >= positions[index - 1]));
  });
}

test("scientific correction exhaustion applies the already-authored fallback rather than rerunning upstream or inventing a verdict", async t => {
  const provider = new V4MockProvider();
  const { controller } = await fixture(t, provider);
  const result = await auto(controller, "repair_exhausted");
  assert.equal(result.terminal?.kind, "evidence_insufficient");
  assert.equal(result.stageId, "derivation_execution");
  assert.equal(result.stages.derivation_execution.requests, 2);
  assert.equal(result.stages.derivation_execution.calls.scientific_repair, 1);
  assert.ok(result.terminal?.decisionAttemptId);
  assert.equal(result.stages.derivation_review.status, "not_executed");
  assert.match(result.terminal!.reason, /Authored fallback/);
});

for (const [scenario, ledgerRequests] of [["format_failure", 2], ["network_failure", 3], ["permanent_failure", 1]] as const) {
  test(`${scenario}: bounded technical termination preserves accepted Source Digest without another scientific or final-report call`, async t => {
    const provider = new V4MockProvider();
    const { controller } = await fixture(t, provider);
    const result = await auto(controller, scenario);
    assert.equal(result.terminal?.kind, "technical_stop");
    assert.equal(result.terminal?.decisionAttemptId, null);
    assert.equal(result.stages.source_formula_ledger.requests, ledgerRequests);
    assert.equal(result.stages.source_resolution_digest.requests, 1);
    assert.equal(result.artifacts.filter(item => item.stageId === "source_resolution_digest").length, 1);
    assert.equal(result.stages.literature_survey.status, "not_executed");
    assert.equal(result.stages.final_report.status, "not_executed");
    assert.match(result.terminal!.reportText, /No accepted scientific conclusion/);
    assert.equal(provider.calls.length, result.totalRequests);
  });
}

test("invalid upstream routes and cross-stage artifact overwrites consume only the bounded format repair and never mutate accepted inputs", async t => {
  const calls: V4ProviderRequest[] = [];
  const provider: V4Provider = { mode: "simulation", complete: async request => {
    calls.push(request);
    const result = mockStageSuccess(request);
    if (request.stageId === "source_formula_ledger") {
      return JSON.stringify({ ...result, disposition: "return_to_source_digest", artifacts: [{ kind: "source_resolution_digest", content: { replaced: true } }] });
    }
    return JSON.stringify(result);
  } };
  const { controller } = await fixture(t, provider);
  const initial = await controller.create({ seed: { simulation: true } });
  await controller.command(initial.id, { requestId: "step-1", action: "continue" });
  const afterDigest = await controller.command(initial.id, { requestId: "step-2", action: "continue" });
  const baseline = structuredClone(afterDigest.artifacts);
  const terminal = await controller.command(initial.id, { requestId: "bad-route", action: "auto" });
  assert.equal(terminal.terminal?.kind, "technical_stop");
  assert.deepEqual(terminal.artifacts, baseline);
  assert.equal(calls.filter(call => call.stageId === "source_formula_ledger").length, 2);
});

test("malformed scientific closure cannot masquerade as missing evidence or premise failure", async t => {
  const provider: V4Provider = { mode: "simulation", complete: async request => {
    const result = mockStageSuccess(request);
    result.disposition = "close_invalid_premise";
    result.decision.reviewStatus = "unreviewed";
    result.decision.evidenceIds = ["nonexistent-evidence"];
    return JSON.stringify(result);
  } };
  const { controller } = await fixture(t, provider);
  const result = await auto(controller, "success");
  assert.equal(result.terminal?.kind, "technical_stop");
  assert.equal(result.terminal?.decisionAttemptId, null);
  assert.equal(result.artifacts.length, 1);
});

test("a stopped or genuinely exhausted simulation never gains a new budget through model changes", async t => {
  const provider = new V4MockProvider();
  const { controller } = await fixture(t, provider);
  const initial = await controller.create({ seed: { simulation: true }, limits: { taskRequests: 1 } });
  const first = await controller.command(initial.id, { requestId: "one", action: "continue", modelId: "mock-A" });
  assert.equal(first.totalRequests, 1);
  const exhausted = await controller.command(initial.id, { requestId: "two", action: "continue", modelId: "mock-B" });
  assert.equal(exhausted.terminal?.kind, "technical_stop");
  assert.equal(exhausted.totalRequests, 1);
  assert.equal(provider.calls.length, 1);
  assert.equal(exhausted.limits.taskRequests, 1);
});

test("all advertised mock scenarios are explicit and no real adapter is accepted", async t => {
  assert.equal(V4_MOCK_SCENARIOS.length, 10);
  const provider = new V4MockProvider();
  const { store } = await fixture(t, provider);
  assert.throws(() => new V4Controller({ store, provider: { mode: "real", complete: async () => "" } as never }), /simulation-only/);
});

test("stage and task total caps apply to combined technical and scientific attempts", async t => {
  let calls = 0;
  const provider: V4Provider = { mode: "simulation", complete: async request => {
    calls++;
    if (request.kind === "author") throw new Error("synthetic transient");
    if (request.kind === "transport_retry") return "invalid";
    const result = mockStageSuccess(request);
    result.disposition = "retry_current";
    result.artifacts = [];
    result.onExhaustion = "evidence_insufficient";
    result.decision.blockingIssues = ["still requires current-stage correction"];
    return JSON.stringify(result);
  } };
  const { controller } = await fixture(t, provider);
  const initial = await controller.create({ seed: { simulation: true }, limits: { stageRequests: 3, taskRequests: 3, retryBackoffMs: 0 } });
  const terminal: V4Session = await controller.command(initial.id, { requestId: "mixed", action: "auto" });
  assert.equal(calls, 3);
  assert.equal(terminal.totalRequests, 3);
  assert.equal(terminal.terminal?.kind, "evidence_insufficient");
  assert.deepEqual(terminal.attempts.map(attempt => attempt.kind), ["author", "transport_retry", "format_repair"]);
});
