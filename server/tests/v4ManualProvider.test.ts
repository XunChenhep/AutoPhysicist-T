import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { fingerprintForSession, forwardTransition, manualProviderHash, V4_STAGE_IDS } from "../src/v4/contract.js";
import { V4OperatorActionRequired } from "../src/v4/manualResearchPolicy.js";
import { mockStageSuccess } from "../src/v4/mockProvider.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import type { V4PreparedInput, V4StageProtocol } from "../src/v4/stageProtocol.js";
import type { V4ManualProviderConfig, V4ManualSubmission, V4ProviderRequest, V4Session } from "../src/v4/types.js";

const ID = "isolated-manual-four-v1";
const SHA = "e".repeat(64);
const config: V4ManualProviderConfig = { modelId: "operator-declared-model", contextTokens: 100_000, maxOutputTokens: 1000, safetyTokens: 100 };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

function prepared(request: V4ProviderRequest): V4PreparedInput {
  const prompt = JSON.stringify({ stageId: request.stageId, inputFingerprint: request.inputFingerprint,
    manualProvider: request.manualProvider, artifacts: request.artifacts, repairIssues: request.repairIssues });
  const inputBytes = Buffer.byteLength(prompt);
  return { protocolId: ID, protocolSha256: SHA, prompt, promptSha256: hash(prompt), inputBytes,
    inputTokenUpperBound: inputBytes, ...request.manualProvider!, estimateKind: "utf8_byte_upper_bound",
    readArtifactIds: request.artifacts.map(item => item.id), sourceReceipts: [{ source: "isolated synthetic fixture", acquired: false }],
    responseTemplate: mockStageSuccess(request) as unknown as Record<string, unknown> };
}

function protocol(overrides: Partial<V4StageProtocol> = {}): V4StageProtocol {
  return { id: ID, definitionSha256: SHA, stageIds: V4_STAGE_IDS.slice(0, 4), prepare: prepared, validate: () => [],
    localIntake(request) {
      const result = mockStageSuccess(request);
      result.decision.reviewStatus = "not_required";
      result.decision.remainingClaims = "unassessed";
      result.decision.remainingContribution = "unassessed";
      return result;
    }, ...overrides };
}

async function fixture(t: TestContext, bound = protocol()) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-v4-manual-"));
  const store = new V4SessionStore(root);
  let calls = 0;
  let at = 1_000_000;
  const instances: V4Controller[] = [];
  const provider = { mode: "simulation" as const, async complete() { calls++; throw new Error("Manual mode must never invoke a provider."); } };
  const controller = (selected = bound, selectedStore = store) => {
    const engine = new V4Controller({ store: selectedStore, provider, stageProtocols: [selected], now: () => at });
    instances.push(engine); return engine;
  };
  const engine = controller();
  const initial = await engine.create({ seed: { source: "complete isolated fixture, not a real paper" }, stageProtocolId: ID,
    manualProvider: structuredClone(config), limits: { retryBackoffMs: 0 } });
  t.after(async () => {
    instances.forEach(item => item.dispose());
    const resolved = path.resolve(root);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert.match(path.basename(resolved), /^autophysicist-v4-manual-/);
    for (let count = 0; count < 3; count++) {
      try { await fs.rm(resolved, { recursive: true, force: true, maxRetries: 0 }); return; }
      catch (error) {
        if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        if (count === 2) { t.diagnostic(`Locked temporary fixture retained: ${resolved}`); return; }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
  });
  return { root, store, engine, initial, controller, calls: () => calls, setTime: (value: number) => { at = value; } };
}

function submission(session: V4Session, requestId = "manual-answer"): V4ManualSubmission {
  const attempt = session.attempts.find(item => item.id === session.activeAttemptId)!;
  return { requestId, attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
    promptSha256: attempt.preparedInput!.promptSha256, response: JSON.stringify(attempt.preparedInput!.responseTemplate) };
}

test("manual identity and capacities are immutable and input-bound, with no hidden network configuration", async t => {
  const f = await fixture(t);
  assert.equal(f.initial.manualProviderSha256, manualProviderHash(config));
  assert.equal(f.initial.usage.status, "manual_external_usage_unknown");
  for (const wrong of [null, {}, { ...config, contextTokens: 0 }, { ...config, contextTokens: null }, { ...config, safetyTokens: -1 },
    { ...config, maxOutputTokens: config.contextTokens }, { ...config, apiKey: "not-accepted" }, { ...config, modelId: " model " }])
    await assert.rejects(f.engine.create({ seed: { x: 1 }, stageProtocolId: ID, manualProvider: wrong as never }), /Manual handoff/);
  await assert.rejects(f.engine.create({ seed: { x: 1 }, manualProvider: config }), /Manual handoff/);
  for (const changed of [{ ...config, modelId: "another" }, { ...config, contextTokens: 99_000 }]) {
    const next = { ...f.initial, revision: 1, manualProvider: changed, manualProviderSha256: manualProviderHash(changed) };
    assert.notEqual(fingerprintForSession(next), fingerprintForSession(f.initial));
    await assert.rejects(f.store.commit(f.initial.id, 0, next), /cannot change manualProviderSha256/);
  }
  const stripped = structuredClone(f.initial);
  delete stripped.manualProvider; delete stripped.manualProviderSha256; stripped.revision++;
  await assert.rejects(f.store.commit(f.initial.id, 0, stripped), /cannot change manualProviderSha256/);
  await assert.rejects(f.engine.command(f.initial.id, { action: "auto", requestId: "wrong-model", modelId: "another" }), /cannot change/);
  assert.deepEqual(await f.engine.read(f.initial.id), f.initial);
  assert.equal(f.calls(), 0);
});

test("mechanical intake costs no request; manual wait persists once and every passive/repeated/restarted control is unchanged", async t => {
  const f = await fixture(t);
  const intake = await f.engine.command(f.initial.id, { action: "continue", requestId: "intake" });
  assert.equal(intake.totalRequests, 0);
  assert.equal(intake.artifacts[1].author, "local_mechanical");
  const waiting = await f.engine.command(intake.id, { action: "auto", requestId: "prepare" });
  assert.equal(waiting.status, "paused");
  assert.equal(waiting.totalRequests, 1);
  assert.equal(waiting.attempts[0].status, "waiting_manual");
  assert.equal(waiting.attempts[0].modelId, config.modelId);
  assert.equal(waiting.activeCommandKey, null);
  assert.deepEqual(waiting.attempts[0].preparedInput!.contextTokens, config.contextTokens);
  const restarted = f.controller(protocol(), new V4SessionStore(f.root));
  for (const action of ["continue", "auto", "recover", "pause"] as const)
    assert.deepEqual(await restarted.command(waiting.id, { action, requestId: `waiting-${action}` }), waiting);
  assert.deepEqual(await restarted.read(waiting.id), waiting);
  assert.equal(f.calls(), 0);
});

test("preflight reason survives blocked recovery and clears only after successful manual reservation", async t => {
  const reason = "Synthetic full prompt exceeds the pinned input allowance.";
  let blocked = true;
  const f = await fixture(t, protocol({ prepare(request) {
    if (blocked) throw new V4OperatorActionRequired(reason);
    return prepared(request);
  } }));
  const paused = await f.engine.command(f.initial.id, { action: "auto", requestId: "blocked" });
  assert.equal(paused.status, "paused");
  assert.equal(paused.stages.source_resolution_digest.reason, reason);
  assert.equal(paused.totalRequests, 0);
  assert.equal(paused.activeAttemptId, null);
  const revisionPath = path.join(f.root, paused.id, `revision-${paused.revision}.json`);
  const oldRevision = await fs.readFile(revisionPath);
  const stillBlocked = await f.engine.command(paused.id, { action: "continue", requestId: "still-blocked" });
  assert.equal(stillBlocked.stages.source_resolution_digest.reason, reason);
  assert.equal(stillBlocked.totalRequests, 0);
  assert.equal(stillBlocked.attempts.length, 0);
  blocked = false;
  const waiting = await f.engine.command(paused.id, { action: "continue", requestId: "resolved" });
  assert.equal(waiting.attempts[0].status, "waiting_manual");
  assert.equal(waiting.stages.source_resolution_digest.status, "active");
  assert.equal(waiting.stages.source_resolution_digest.reason, null);
  assert.equal(waiting.totalRequests, 1);
  assert.deepEqual(waiting.artifacts, paused.artifacts);
  assert.deepEqual(await fs.readFile(revisionPath), oldRevision, "the blocked journal revision remains exact evidence");
  assert.equal(f.calls(), 0);
});

test("accepting an already reserved legacy manual request clears its stale reason without rewriting history", async t => {
  const f = await fixture(t);
  const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
  // Model an old runtime's persisted waiting request; only this isolated fixture is changed.
  const legacy = structuredClone(waiting);
  legacy.revision++;
  legacy.stages[legacy.stageId].reason = "Resolved preflight capacity error retained by an older runtime.";
  await f.store.commit(legacy.id, waiting.revision, legacy);
  const revisionPath = path.join(f.root, legacy.id, `revision-${legacy.revision}.json`);
  const oldRevision = await fs.readFile(revisionPath);
  const answer = submission(legacy);
  const accepted = await f.engine.submitManual(legacy.id, answer);
  assert.equal(accepted.stages[legacy.stageId].status, "accepted");
  assert.equal(accepted.stages[legacy.stageId].reason, null);
  assert.equal(accepted.totalRequests, legacy.totalRequests);
  assert.equal(accepted.attempts[0].response, answer.response);
  assert.deepEqual(accepted.artifacts.slice(0, legacy.artifacts.length), legacy.artifacts);
  assert.deepEqual(await fs.readFile(revisionPath), oldRevision);
  assert.equal(f.calls(), 0);
});

for (const disposition of ["close_evidence_insufficient", "close_invalid_premise"] as const) {
  test(`acceptance retains the current terminal reason for ${disposition}`, async t => {
    const f = await fixture(t);
    const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
    const answer = submission(waiting);
    const result = JSON.parse(answer.response);
    result.disposition = disposition;
    result.artifacts = [];
    result.decision.summary = `Synthetic bounded terminal decision: ${disposition}.`;
    const ended = await f.engine.submitManual(waiting.id, { ...answer, response: JSON.stringify(result) });
    assert.equal(ended.stages[waiting.stageId].status, "failed");
    assert.equal(ended.stages[waiting.stageId].reason, result.decision.summary);
    assert.equal(ended.terminal?.reason, result.decision.summary);
    assert.deepEqual(await f.engine.command(ended.id, { action: "continue", requestId: "terminal-replay" }), ended);
    assert.equal(f.calls(), 0);
  });
}

test("successful later acceptance and manuscript terminal preserve skipped stage reasons", async t => {
  const f = await fixture(t, protocol({ stageIds: V4_STAGE_IDS }));
  const reason = "Synthetic fixture requires no numerical calculation.";
  const skippedIds = forwardTransition("calculation_need_check", "no_calculation_required").skippedStageIds;
  let state = f.initial;
  let count = 0;
  while (!state.terminal && count < V4_STAGE_IDS.length) {
    const waiting = await f.engine.command(state.id, { action: "auto", requestId: `prepare-${count}` });
    const answer = submission(waiting, `answer-${count++}`);
    const result = JSON.parse(answer.response);
    if (waiting.stageId === "calculation_need_check") {
      result.disposition = "no_calculation_required";
      result.decision.summary = reason;
    }
    state = await f.engine.submitManual(waiting.id, { ...answer, response: JSON.stringify(result) });
    if (state.stages.calculation_need_check.status === "accepted") for (const id of skippedIds) {
      assert.equal(state.stages[id].status, "skipped");
      assert.equal(state.stages[id].reason, reason);
    }
  }
  assert.equal(state.terminal?.kind, "manuscript_candidate");
  assert.equal(state.stages.final_report.reason, null);
  assert.ok(state.terminal?.reason);
  assert.equal(state.totalRequests, count);
  assert.equal(f.calls(), 0);
});

test("three external answers advance through the actual common acceptance path then freeze before stage five", async t => {
  const f = await fixture(t);
  let state = f.initial;
  for (let index = 0; index < 3; index++) {
    const wait = await f.engine.command(state.id, { action: "auto", requestId: `prepare-${index}` });
    assert.equal(wait.totalRequests, index + 1);
    const answer = submission(wait, `answer-${index}`);
    state = await f.engine.submitManual(state.id, answer);
    assert.equal(state.totalRequests, index + 1);
    assert.equal(state.attempts[index].response, answer.response);
    assert.equal(state.attempts[index].responseSha256, hash(answer.response));
    assert.equal(state.attempts[index].status, "accepted");
    assert.equal(state.artifacts.at(-1)!.author, "externally_supplied");
    assert.equal(state.attempts[index].manualSubmission!.usage.status, "unknown");
  }
  assert.equal(state.stageId, "idea_generation");
  assert.equal(state.status, "paused");
  assert.equal(state.stages.idea_generation.requests, 0);
  for (const action of ["continue", "auto", "recover", "pause"] as const)
    assert.deepEqual(await f.engine.command(state.id, { action, requestId: `barrier-${action}` }), state);
  assert.equal(f.calls(), 0);
});

test("identical answer replays are idempotent; changed answer/usage, crossed attempt and wrong hashes are rejected", async t => {
  const f = await fixture(t);
  const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
  const answer = submission(waiting);
  for (const field of ["attemptId", "inputFingerprint", "promptSha256"] as const) {
    await assert.rejects(f.engine.submitManual(waiting.id, { ...answer, [field]: "a".repeat(64) }), /exact reserved/);
    assert.deepEqual(await f.engine.read(waiting.id), waiting);
  }
  const accepted = await f.engine.submitManual(waiting.id, answer);
  assert.deepEqual(await f.engine.submitManual(waiting.id, answer), accepted);
  assert.deepEqual(await f.engine.submitManual(waiting.id, { ...answer, requestId: "same-answer-new-click" }), accepted);
  await assert.rejects(f.engine.submitManual(waiting.id, { ...answer, response: answer.response + " " }), /different immutable/);
  await assert.rejects(f.engine.submitManual(waiting.id, { ...answer, usage: { inputTokens: 1, outputTokens: null } }), /different immutable/);
  const next = await f.engine.command(waiting.id, { action: "continue", requestId: "next" });
  await assert.rejects(f.engine.submitManual(waiting.id, submission(next, answer.requestId)), /different attempt/);
  assert.equal(next.totalRequests, 2);
  const aliasWasNeverReserved = await f.engine.submitManual(waiting.id, submission(next, "same-answer-new-click"));
  assert.equal(aliasWasNeverReserved.attempts[1].status, "accepted", "a passive duplicate's new key is not a durable reservation or alias");
  assert.equal(f.calls(), 0);
});

test("manual usage is optional and explicitly operator-reported, never a measured total or inferred zero cost", async t => {
  const f = await fixture(t);
  const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
  const answer = { ...submission(waiting), usage: { inputTokens: 0, outputTokens: null } };
  const accepted = await f.engine.submitManual(waiting.id, answer);
  assert.deepEqual(accepted.attempts[0].manualSubmission!.usage, { status: "operator_reported", inputTokens: 0, outputTokens: null, cost: null });
  assert.deepEqual(accepted.usage, { status: "manual_external_usage_unknown", inputTokens: null, outputTokens: null, cost: null });
});

test("invalid manual JSON is retained and only explicit next command reserves the bounded format repair", async t => {
  const f = await fixture(t);
  const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
  const failed = await f.engine.submitManual(waiting.id, { ...submission(waiting), response: "{broken" });
  assert.equal(failed.totalRequests, 1);
  assert.equal(failed.attempts[0].response, "{broken");
  assert.equal(failed.attempts[0].status, "rejected");
  assert.equal(failed.nextCallKind, "format_repair");
  assert.equal(failed.activeAttemptId, null);
  const repairedWait = await f.engine.command(waiting.id, { action: "auto", requestId: "repair" });
  assert.equal(repairedWait.totalRequests, 2);
  assert.equal(repairedWait.attempts[1].kind, "format_repair");
  const stopped = await f.engine.submitManual(waiting.id, { ...submission(repairedWait, "repair-answer"), response: "{still broken" });
  assert.equal(stopped.terminal?.kind, "technical_stop");
  assert.equal(stopped.terminal?.publicationReady, false);
  assert.equal(stopped.totalRequests, 2);
  assert.equal(stopped.stages.source_resolution_digest.calls.scientific_repair, 0);
  assert.match(stopped.terminal!.reportText, /Reserved external-response requests: 2; consult separate automatic-provider receipts/);
  assert.doesNotMatch(stopped.terminal!.reportText, /application HTTP dispatches: 0/);
  assert.equal(f.calls(), 0);
});

test("scientific retry remains distinct from format repair and never waives cumulative request counts", async t => {
  const f = await fixture(t);
  const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
  const answer = submission(waiting);
  const raw = JSON.parse(answer.response);
  raw.disposition = "retry_current";
  raw.artifacts = [];
  raw.decision.blockingIssues = ["External author reports an unresolved premise."];
  raw.decision.remainingClaims = "insufficient";
  const rejected = await f.engine.submitManual(waiting.id, { ...answer, response: JSON.stringify(raw) });
  assert.equal(rejected.nextCallKind, "scientific_repair");
  const retry = await f.engine.command(waiting.id, { action: "continue", requestId: "scientific-retry" });
  assert.equal(retry.attempts[1].kind, "scientific_repair");
  assert.equal(retry.totalRequests, 2);
  assert.equal(retry.stages.source_resolution_digest.calls.format_repair, 0);
  assert.equal(f.calls(), 0);
});

for (const action of ["submit", "continue", "recover"] as const) {
  test(`fixed manual deadline rejects ${action} without a fresh reservation or renewed wait`, async t => {
    const f = await fixture(t);
    const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
    f.setTime(waiting.attempts[0].deadlineAt);
    assert.deepEqual(await f.engine.read(waiting.id), waiting, "read is passive even after expiry");
    if (action === "submit") await assert.rejects(f.engine.submitManual(waiting.id, submission(waiting)), /fixed deadline/);
    else await f.engine.command(waiting.id, { action, requestId: "expired" });
    const stopped = (await f.engine.read(waiting.id))!;
    assert.equal(stopped.terminal?.kind, "technical_stop");
    assert.equal(stopped.totalRequests, 1);
    assert.equal(stopped.attempts[0].response, null);
    assert.equal(stopped.attempts[0].deadlineAt, waiting.attempts[0].deadlineAt);
    assert.equal(f.calls(), 0);
  });
}

test("stop durably fences the waiting response across restart without refunding the handoff", async t => {
  const f = await fixture(t);
  const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
  const answer = submission(waiting);
  const stopped = await f.engine.command(waiting.id, { action: "stop", requestId: "stop" });
  assert.equal(stopped.terminal?.kind, "cancelled");
  assert.equal(stopped.attempts[0].status, "outcome_unknown");
  const restarted = f.controller(protocol(), new V4SessionStore(f.root));
  await assert.rejects(restarted.submitManual(waiting.id, answer), /stopped, superseded/);
  assert.deepEqual(await restarted.command(waiting.id, { action: "auto", requestId: "after-stop" }), stopped);
  assert.equal(stopped.totalRequests, 1);
  assert.equal(f.calls(), 0);
});

test("failure before raw publication leaves exact waiting state; retry does not request another answer", async t => {
  const f = await fixture(t);
  const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
  const answer = submission(waiting);
  const commit = f.store.commit.bind(f.store);
  let fail = true;
  t.mock.method(f.store, "commit", async (id: string, revision: number, next: V4Session) => {
    if (fail && next.attempts[0]?.status === "response_recorded") { fail = false; throw new Error("isolated raw publication failure"); }
    return commit(id, revision, next);
  });
  await assert.rejects(f.engine.submitManual(waiting.id, answer), /raw publication failure/);
  assert.deepEqual(await f.engine.read(waiting.id), waiting);
  const accepted = await f.engine.submitManual(waiting.id, answer);
  assert.equal(accepted.attempts[0].status, "accepted");
  assert.equal(accepted.totalRequests, 1);
});

for (const recoverBy of ["submit", "recover"] as const) {
  test(`raw-first acceptance failure survives fresh store/controller and ${recoverBy} without prepare or provider`, async t => {
    const f = await fixture(t);
    const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
    const answer = submission(waiting);
    const commit = f.store.commit.bind(f.store);
    t.mock.method(f.store, "commit", async (id: string, revision: number, next: V4Session) => {
      if (next.stages.source_resolution_digest.status === "accepted") throw new Error("isolated final acceptance failure");
      return commit(id, revision, next);
    });
    await assert.rejects(f.engine.submitManual(waiting.id, answer), /final acceptance failure/);
    const recorded = (await f.store.read(waiting.id))!;
    assert.equal(recorded.attempts[0].status, "response_recorded");
    assert.equal(recorded.attempts[0].response, answer.response);
    f.engine.dispose();
    const fresh = f.controller(protocol({ prepare() { throw new Error("must not prepare again"); } }), new V4SessionStore(f.root));
    const accepted = recoverBy === "submit" ? await fresh.submitManual(waiting.id, answer)
      : await fresh.command(waiting.id, { action: "recover", requestId: "recover-recorded" });
    assert.equal(accepted.attempts[0].status, "accepted");
    assert.deepEqual(accepted.attempts[0].preparedInput, recorded.attempts[0].preparedInput);
    assert.equal(accepted.attempts[0].responseSha256, recorded.attempts[0].responseSha256);
    assert.equal(accepted.totalRequests, 1);
    assert.equal(f.calls(), 0);
  });
}

test("two independent stores race to submit different answers: only one immutable response is accepted", async t => {
  const f = await fixture(t);
  const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
  const other = f.controller(protocol(), new V4SessionStore(f.root));
  const first = submission(waiting);
  const results = await Promise.allSettled([f.engine.submitManual(waiting.id, first),
    other.submitManual(waiting.id, { ...first, requestId: "different", response: first.response + "\n" })]);
  assert.equal(results.filter(item => item.status === "fulfilled").length, 1);
  const current = (await f.engine.read(waiting.id))!;
  assert.equal(current.attempts[0].status, "accepted");
  assert.equal(current.totalRequests, 1);
  assert.equal(current.artifacts.filter(item => item.kind === "source_resolution_digest").length, 1);
});

test("two independent controllers cannot reserve duplicate waiting requests for the same stage", async t => {
  const f = await fixture(t);
  const ready = await f.engine.command(f.initial.id, { action: "continue", requestId: "intake" });
  const other = f.controller(protocol(), new V4SessionStore(f.root));
  await Promise.allSettled([f.engine.command(ready.id, { action: "auto", requestId: "first-click" }),
    other.command(ready.id, { action: "auto", requestId: "second-click" })]);
  const current = (await f.engine.read(ready.id))!;
  assert.equal(current.totalRequests, 1);
  assert.equal(current.attempts.length, 1);
  assert.equal(current.attempts[0].status, "waiting_manual");
  assert.equal(f.calls(), 0);
});

test("a paused recorded answer cannot be accepted by an implicit resubmit; explicit recovery retains the same raw bytes", async t => {
  const f = await fixture(t);
  const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
  const answer = submission(waiting);
  const commit = f.store.commit.bind(f.store);
  t.mock.method(f.store, "commit", async (id: string, revision: number, next: V4Session) => {
    if (next.stages.source_resolution_digest.status === "accepted") throw new Error("isolated final acceptance failure");
    return commit(id, revision, next);
  });
  await assert.rejects(f.engine.submitManual(waiting.id, answer), /final acceptance failure/);
  const fresh = f.controller(protocol(), new V4SessionStore(f.root));
  const paused = await fresh.command(waiting.id, { action: "pause", requestId: "pause-recorded" });
  assert.equal(paused.attempts[0].status, "response_recorded");
  assert.deepEqual(await fresh.submitManual(waiting.id, answer), paused);
  const accepted = await fresh.command(waiting.id, { action: "recover", requestId: "explicit-recover" });
  assert.equal(accepted.attempts[0].status, "accepted");
  assert.equal(accepted.attempts[0].response, answer.response);
  assert.equal(accepted.totalRequests, 1);
  assert.equal(f.calls(), 0);
});

test("unknown/inflated prepared capacities fail locally without any manual reservation", async t => {
  const f = await fixture(t, protocol({ prepare(request) { return { ...prepared(request), contextTokens: config.contextTokens + 1 }; } }));
  const result = await f.engine.command(f.initial.id, { action: "auto", requestId: "bad-capacity" });
  assert.equal(result.terminal?.kind, "technical_stop");
  assert.match(result.terminal!.reason, /exactly match/);
  assert.equal(result.totalRequests, 0);
  assert.equal(result.attempts.length, 0);
  assert.equal(f.calls(), 0);
});

test("strict input/usage/response bounds reject rather than truncate or invent defaults", async t => {
  const f = await fixture(t);
  const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
  const answer = submission(waiting);
  for (const wrong of [{ ...answer, response: "x".repeat(128 * 1024 + 1) }, { ...answer, extra: true },
    { ...answer, usage: {} }, { ...answer, usage: { inputTokens: -1, outputTokens: null } },
    { ...answer, usage: { inputTokens: 1, outputTokens: 1, cost: 0 } },
    { ...answer, usage: { inputTokens: Number.POSITIVE_INFINITY, outputTokens: null } }])
    await assert.rejects(f.engine.submitManual(waiting.id, wrong as never));
  assert.deepEqual(await f.engine.read(waiting.id), waiting);
  assert.equal(f.calls(), 0);
});

test("current accepted input drift cannot be hidden by echoing an old request fingerprint", async t => {
  const f = await fixture(t);
  const waiting = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare" });
  const changed = structuredClone(waiting);
  changed.artifacts[0].sha256 = "a".repeat(64); changed.revision++;
  await f.store.commit(waiting.id, waiting.revision, changed); // isolated corruption probe, not a production route
  await assert.rejects(f.engine.submitManual(waiting.id, submission(waiting)), /no longer bound/);
  assert.deepEqual(await f.engine.read(waiting.id), changed);
  assert.equal(f.calls(), 0);
});
