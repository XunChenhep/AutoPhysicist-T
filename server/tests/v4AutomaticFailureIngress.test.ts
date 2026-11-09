import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import type { V4Session } from "../src/v4/types.js";

async function fixture(t: TestContext, transportRetries = 1, historical = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-auto-failure-test-"));
  let calls = 0;
  const store = new V4SessionStore(path.join(root, "sessions"));
  if (historical) {
    // Create an unbound historical fixture at revision zero; never migrate an existing record.
    const create = store.create.bind(store);
    store.create = async session => { const original = structuredClone(session); delete original.forwardRuntimePolicy; await create(original); };
  }
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol],
    provider: { mode: "simulation", complete: async () => { calls++; throw new Error("Transport failure ingress must never dispatch."); } } });
  const created = await controller.create({ seed: await buildSourcePackage({ files: [{ fileName: "source.tex", mediaType: "application/x-tex",
    contentBase64: Buffer.from(String.raw`\documentclass{article}\begin{document}Synthetic control test only: \(q=2r\).\end{document}`).toString("base64") }] }),
    stageProtocolId: manualResearchProtocol.id, manualProvider: fixedManualProvider("synthetic-test-model"), limits: { retryBackoffMs: 0, transportRetries } });
  const waiting = await controller.command(created.id, { requestId: "prepare", action: "auto" });
  assert.equal(waiting.attempts.at(-1)!.status, "waiting_manual");
  t.after(async () => { controller.dispose(); assert.equal(calls, 0); assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-auto-failure-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  return { controller, waiting, calls: () => calls };
}
function failure(session: V4Session, retryable = true) {
  const attempt = session.attempts.find(item => item.id === session.activeAttemptId)!;
  return { attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint, error: "Synthetic complete HTTP failure receipt.", retryable, receiptSha256: "f".repeat(64) };
}

test("trusted automatic failure retains reservation and stage counts, pauses, and cannot secretly dispatch a retry", async t => {
  const f = await fixture(t), input = failure(f.waiting);
  const failed = await f.controller.failManualDispatch(f.waiting.id, input);
  assert.equal(failed.status, "paused"); assert.equal(failed.activeAttemptId, null); assert.equal(failed.nextCallKind, "transport_retry");
  assert.equal(failed.totalRequests, f.waiting.totalRequests); assert.deepEqual(failed.stages[f.waiting.stageId].calls, f.waiting.stages[f.waiting.stageId].calls);
  assert.equal(failed.attempts.at(-1)!.status, "outcome_unknown"); assert.deepEqual(failed.artifacts, f.waiting.artifacts);
  assert.deepEqual(failed.limits, f.waiting.limits); assert.equal(failed.deadlineAt, f.waiting.deadlineAt); assert.equal(f.calls(), 0);
  assert.deepEqual(await f.controller.failManualDispatch(f.waiting.id, input), failed, "same immutable failure receipt is idempotent");
  const retry = await f.controller.command(failed.id, { action: "continue", requestId: "explicit-retry" });
  assert.equal(retry.totalRequests, f.waiting.totalRequests + 1); assert.equal(retry.attempts.at(-1)!.kind, "transport_retry");
  assert.equal(retry.stages[f.waiting.stageId].calls.transport_retry, 1); assert.equal(f.calls(), 0);
});

test("transport allowance exhaustion preserves unknown requests and advances toward Final Report without a scientific verdict", async t => {
  const f = await fixture(t);
  const failed = await f.controller.failManualDispatch(f.waiting.id, failure(f.waiting));
  const retry = await f.controller.command(failed.id, { action: "continue", requestId: "last-explicit-retry" });
  const exhausted = await f.controller.failManualDispatch(retry.id, { ...failure(retry), receiptSha256: "e".repeat(64) });
  assert.equal(exhausted.terminal, null); assert.equal(exhausted.status, "ready");
  assert.equal(exhausted.stageId, "source_formula_ledger"); assert.equal(exhausted.activeAttemptId, null);
  assert.equal(exhausted.forwardCompletion!.outcome, "technical_stop");
  assert.deepEqual(exhausted.forwardCompletion!.issues.map(({ stageId, kind, decisionAttemptId }) => ({ stageId, kind, decisionAttemptId })),
    [{ stageId: retry.stageId, kind: "technical_stop", decisionAttemptId: null }]);
  assert.equal(exhausted.totalRequests, 2); assert.equal(exhausted.stages[retry.stageId].calls.transport_retry, 1);
  assert.equal(exhausted.stages[retry.stageId].status, "failed");
  assert.deepEqual(exhausted.artifacts.slice(0, retry.artifacts.length), retry.artifacts);
  assert.equal(exhausted.artifacts.length, retry.artifacts.length + 1);
  const downgrade = exhausted.artifacts.at(-1)!;
  assert.equal(downgrade.kind, "workflow_downgrade"); assert.equal(downgrade.author, "local_mechanical");
  assert.equal(downgrade.content.scientificAcceptance, false); assert.equal(downgrade.content.decisionAttemptId, null);
  assert.deepEqual(exhausted.attempts[0], retry.attempts[0]);
  assert.equal(exhausted.attempts.at(-1)!.status, "outcome_unknown"); assert.equal(exhausted.attempts.at(-1)!.response, null);
  assert.match(exhausted.attempts.at(-1)!.error!, new RegExp("e".repeat(64)));
  assert.deepEqual(exhausted.limits, retry.limits); assert.equal(exhausted.deadlineAt, retry.deadlineAt);
  assert.deepEqual(await f.controller.read(exhausted.id), exhausted); assert.equal(f.calls(), 0);
  const report = await f.controller.command(exhausted.id, { action: "auto", requestId: "continue-to-final-report" });
  assert.equal(report.stageId, "final_report"); assert.equal(report.terminal, null);
  assert.equal(report.attempts.at(-1)!.stageId, "final_report"); assert.equal(report.attempts.at(-1)!.status, "waiting_manual");
  assert.equal(report.totalRequests, exhausted.totalRequests + 1, "only the explicitly requested Final Report opportunity is newly reserved");
  assert.deepEqual(report.attempts.slice(0, exhausted.attempts.length), exhausted.attempts);
  assert.deepEqual(report.stages[retry.stageId], exhausted.stages[retry.stageId]);
  assert.equal(report.artifacts.some(item => item.kind === "final_report"), false, "no API report or completed delivery is fabricated");
  assert.equal(f.calls(), 0);
});

test("nonretryable automatic failure records exactly one mechanical downgrade while preserving scientific history", async t => {
  const f = await fixture(t), input = failure(f.waiting, false);
  const stopped = await f.controller.failManualDispatch(f.waiting.id, input);
  assert.equal(stopped.terminal, null); assert.equal(stopped.totalRequests, 1);
  assert.equal(stopped.status, "ready"); assert.equal(stopped.stageId, "source_formula_ledger");
  assert.equal(stopped.forwardCompletion!.outcome, "technical_stop"); assert.equal(stopped.forwardCompletion!.issues.length, 1);
  assert.equal(stopped.forwardCompletion!.issues[0].decisionAttemptId, null);
  assert.equal(stopped.attempts.at(-1)!.status, "outcome_unknown"); assert.equal(stopped.attempts.at(-1)!.response, null);
  assert.deepEqual(stopped.stages[f.waiting.stageId].calls, f.waiting.stages[f.waiting.stageId].calls);
  assert.deepEqual(stopped.limits, f.waiting.limits); assert.equal(stopped.deadlineAt, f.waiting.deadlineAt);
  assert.deepEqual(await f.controller.failManualDispatch(stopped.id, input), stopped);
  assert.deepEqual(stopped.artifacts.slice(0, f.waiting.artifacts.length), f.waiting.artifacts);
  assert.equal(stopped.artifacts.length, f.waiting.artifacts.length + 1);
  assert.equal(stopped.artifacts.at(-1)!.kind, "workflow_downgrade"); assert.equal(stopped.artifacts.at(-1)!.author, "local_mechanical");
  assert.equal(stopped.artifacts.at(-1)!.content.scientificAcceptance, false); assert.equal(f.calls(), 0);
});

test("historical sessions without a policy binding retain their original technical terminal and cannot renew spent requests", async t => {
  for (const retryable of [true, false]) {
    const f = await fixture(t, 0, true), input = failure(f.waiting, retryable);
    assert.equal(f.waiting.forwardRuntimePolicy, undefined);
    const stopped = await f.controller.failManualDispatch(f.waiting.id, input);
    assert.equal(stopped.terminal!.kind, "technical_stop"); assert.equal(stopped.terminal!.decisionAttemptId, null);
    assert.equal(stopped.forwardRuntimePolicy, undefined); assert.equal(stopped.forwardCompletion, undefined);
    assert.equal(stopped.totalRequests, f.waiting.totalRequests); assert.equal(stopped.attempts.at(-1)!.status, "outcome_unknown");
    assert.deepEqual(stopped.artifacts, f.waiting.artifacts); assert.deepEqual(stopped.limits, f.waiting.limits);
    assert.equal(stopped.deadlineAt, f.waiting.deadlineAt);
    assert.deepEqual(await f.controller.failManualDispatch(stopped.id, input), stopped);
    assert.deepEqual(await f.controller.command(stopped.id, { action: "continue", requestId: "cannot-renew-historical" }), stopped);
    assert.equal(f.calls(), 0);
  }
});

test("forged attempt IDs, fingerprints and receipt identities cannot alter a waiting checkpoint", async t => {
  const f = await fixture(t), input = failure(f.waiting);
  for (const invalid of [{ ...input, attemptId: "wrong-attempt" }, { ...input, inputFingerprint: "a".repeat(64) }, { ...input, receiptSha256: "not-a-hash" }]) {
    await assert.rejects(f.controller.failManualDispatch(f.waiting.id, invalid), /bind|receipt|checkpoint/);
    assert.deepEqual(await f.controller.read(f.waiting.id), f.waiting);
  }
});

test("a repeated receipt must still match the exact fingerprint and retry policy", async t => {
  const f = await fixture(t), input = failure(f.waiting);
  const failed = await f.controller.failManualDispatch(f.waiting.id, input);
  await assert.rejects(f.controller.failManualDispatch(f.waiting.id, { ...input, inputFingerprint: "a".repeat(64) }), /bind|receipt|checkpoint|conflict/i);
  await assert.rejects(f.controller.failManualDispatch(f.waiting.id, { ...input, retryable: false }), /bind|receipt|checkpoint|conflict/i);
  assert.deepEqual(await f.controller.read(f.waiting.id), failed);
});
