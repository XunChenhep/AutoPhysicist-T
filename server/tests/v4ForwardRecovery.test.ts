import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller, V4CommandConflictError } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import type { V4BudgetLimits, V4Provider, V4ProviderRequest, V4Session, V4StageResult } from "../src/v4/types.js";

// Black-box controller probes. Only the provider and selected persistence fault
// boundaries are injected; all ordinary state writes use the actual disk store.
// Nothing imports the HTTP entry point, old adapters, or a production workspace.
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function accepted(request: V4ProviderRequest): string {
  const inputs = request.artifacts.map(artifact => artifact.id);
  const result: V4StageResult = {
    schemaVersion: "autophysicist-v4-stage-result-v1",
    stageId: request.stageId,
    disposition: "advance",
    artifacts: request.requiredArtifactKinds.map(kind => ({
      kind, content: { summary: `Isolated accepted ${kind}`, sourceEvidenceIds: inputs },
    })),
    decision: {
      summary: "Isolated Source-stage decision, not scientific research.",
      evidenceIds: inputs, readArtifactIds: inputs,
      unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required",
      remainingClaims: "supported", remainingContribution: "supported",
    },
    subject: request.subject,
    inputFingerprint: request.inputFingerprint,
  };
  return JSON.stringify(result);
}

async function fixture(
  t: TestContext,
  complete: V4Provider["complete"] = async request => accepted(request),
  limits: Partial<V4BudgetLimits> = {},
  now?: () => number,
) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-forward-recovery-"));
  const controllers: V4Controller[] = [];
  const provider: V4Provider = { mode: "simulation", complete };
  const store = new V4SessionStore(root);
  function controller(nextStore = new V4SessionStore(root), nextProvider = provider) {
    const instance = new V4Controller({ store: nextStore, provider: nextProvider, ...(now ? { now } : {}) });
    controllers.push(instance);
    return instance;
  }
  const engine = controller(store);
  t.after(async () => {
    for (const instance of controllers) instance.dispose();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert(path.basename(root).startsWith("ap-v4-forward-recovery-"));
    await fs.rm(root, { recursive: true, force: true });
  });
  const session = await engine.create({ seed: { source: "offline:source-fixture", summary: "No provider or scientific execution." },
    limits: { retryBackoffMs: 0, ...limits } });
  return { root, store, engine, session, provider, controller };
}

async function persisted(store: V4SessionStore, id: string): Promise<V4Session> {
  const current = await store.read(id);
  assert(current, "the real session journal remains readable");
  return current;
}

function acceptedAttempts(session: V4Session) {
  return session.attempts.filter(attempt => attempt.status === "accepted");
}

async function waitForDispatch(entered: Promise<V4ProviderRequest>, running: Promise<unknown>) {
  return Promise.race([entered, running.then(() => {
    throw new Error("The command settled before reaching the expected provider barrier.");
  })]);
}

test("v4 forward recovery: read and reconstruction are passive and retain the exact journal state", async t => {
  let sends = 0;
  const f = await fixture(t, async request => { sends++; return accepted(request); });
  const before = await persisted(f.store, f.session.id);
  f.engine.dispose();
  const restarted = f.controller();
  for (let i = 0; i < 3; i++) assert.deepEqual(await restarted.read(f.session.id), before);
  assert.equal(sends, 0);
  assert.deepEqual(await persisted(new V4SessionStore(f.root), f.session.id), before);
});

test("v4 forward recovery: failed durable dispatch reservation sends nothing", async t => {
  let sends = 0;
  const f = await fixture(t, async request => { sends++; return accepted(request); });
  const commit = f.store.commit.bind(f.store);
  let injected = false;
  t.mock.method(f.store, "commit", async (id: string, revision: number, next: V4Session) => {
    if (!injected && next.attempts.some(attempt => attempt.status === "dispatching")) {
      injected = true;
      throw new Error("injected reservation write failure");
    }
    await commit(id, revision, next);
  });
  await f.engine.command(f.session.id, { requestId: "reservation-write-fails", action: "continue" }).catch(() => undefined);
  assert(injected, "the injected boundary must actually execute");
  assert.equal(sends, 0);
  const state = await persisted(new V4SessionStore(f.root), f.session.id);
  assert.equal(state.totalRequests, 0);
  assert.equal(acceptedAttempts(state).length, 0);
  assert.deepEqual(state.artifacts, f.session.artifacts);
});

test("v4 forward recovery: two independent controllers cannot spend the last task slot concurrently", { timeout: 10_000 }, async t => {
  const entered = deferred<V4ProviderRequest>();
  const release = deferred<void>();
  let sends = 0;
  const f = await fixture(t, async request => { sends++; entered.resolve(request); await release.promise; return accepted(request); }, { taskRequests: 1 });
  const second = f.controller();
  const first = f.engine.command(f.session.id, { requestId: "parallel-left", action: "continue" });
  // Attach a rejection handler immediately: fault scenarios must not leak an
  // unhandled provider/owner rejection while another assertion is running.
  const firstSettled = first.then(value => ({ value }), error => ({ error }));
  try {
    await waitForDispatch(entered.promise, firstSettled);
    await assert.rejects(second.command(f.session.id, { requestId: "parallel-right", action: "continue" }), V4CommandConflictError);
    assert.equal(sends, 1);
    assert.equal((await persisted(f.store, f.session.id)).totalRequests, 1);
  } finally {
    release.resolve();
    await firstSettled;
  }
  const state = await persisted(new V4SessionStore(f.root), f.session.id);
  assert.equal(sends, 1);
  assert.equal(state.totalRequests, 1);
  assert.equal(acceptedAttempts(state).length, 1);
});

test("v4 forward recovery: simultaneous same-revision command publications admit only one dispatch", { timeout: 10_000 }, async t => {
  const bothAtCommit = deferred<void>();
  const entered = deferred<V4ProviderRequest>();
  const release = deferred<void>();
  let sends = 0;
  const f = await fixture(t, async request => { sends++; entered.resolve(request); await release.promise; return accepted(request); }, { taskRequests: 1 });
  const secondStore = new V4SessionStore(f.root);
  const second = f.controller(secondStore);
  let revisionZeroPublications = 0;
  for (const store of [f.store, secondStore]) {
    const commit = store.commit.bind(store);
    t.mock.method(store, "commit", async (id: string, revision: number, next: V4Session) => {
      if (revision === 0) {
        revisionZeroPublications++;
        if (revisionZeroPublications === 2) bothAtCommit.resolve();
        await bothAtCommit.promise;
      }
      await commit(id, revision, next);
    });
  }
  const runs = [f.engine, second].map((controller, index) => controller.command(f.session.id, {
    requestId: `same-revision-${index}`, action: "continue",
  }));
  const settled = Promise.allSettled(runs);
  try {
    await waitForDispatch(entered.promise, settled);
    assert.equal(revisionZeroPublications, 2, "both commands genuinely raced to publish the same revision");
    assert.equal(sends, 1);
    assert.equal((await persisted(new V4SessionStore(f.root), f.session.id)).totalRequests, 1);
  } finally { bothAtCommit.resolve(); release.resolve(); await settled; }
  const outcomes = await settled;
  assert.equal(outcomes.filter(outcome => outcome.status === "fulfilled").length, 1);
  const loser = outcomes.find(outcome => outcome.status === "rejected");
  assert(loser?.status === "rejected" && loser.reason instanceof V4CommandConflictError);
  const state = await persisted(new V4SessionStore(f.root), f.session.id);
  assert.equal(sends, 1);
  assert.equal(state.totalRequests, 1);
  assert.equal(acceptedAttempts(state).length, 1);
});

test("v4 forward recovery: completed command replays after restart and rejects a changed payload", async t => {
  let sends = 0;
  const f = await fixture(t, async request => { sends++; return accepted(request); });
  const command = { requestId: "durable-click", action: "continue" as const, modelId: "simulation-a" };
  const first = await f.engine.command(f.session.id, command);
  assert.equal(sends, 1);
  assert.equal(acceptedAttempts(first).length, 1);
  f.engine.dispose();
  const restarted = f.controller();
  assert.deepEqual(await restarted.command(f.session.id, command), first);
  await assert.rejects(restarted.command(f.session.id, { ...command, modelId: "simulation-b" }), V4CommandConflictError);
  await assert.rejects(restarted.command(f.session.id, { ...command, action: "auto" }), V4CommandConflictError);
  assert.equal(sends, 1);
  assert.deepEqual(await persisted(f.store, f.session.id), first);
});

test("v4 forward recovery: raw response survives failed acceptance commit and is recovered without resend", async t => {
  let sends = 0;
  const f = await fixture(t, async request => { sends++; return accepted(request); });
  const commit = f.store.commit.bind(f.store);
  let injected = false;
  t.mock.method(f.store, "commit", async (id: string, revision: number, next: V4Session) => {
    if (!injected && acceptedAttempts(next).length > 0) {
      const old = await persisted(f.store, id);
      assert(old.attempts.some(attempt => attempt.status === "response_recorded" && typeof attempt.response === "string"));
      injected = true;
      throw new Error("injected scientific acceptance commit failure");
    }
    await commit(id, revision, next);
  });
  await f.engine.command(f.session.id, { requestId: "raw-before-accept", action: "continue" }).catch(() => undefined);
  assert(injected, "the final acceptance boundary was actually interrupted");
  const before = await persisted(new V4SessionStore(f.root), f.session.id);
  assert.equal(sends, 1);
  assert.equal(before.totalRequests, 1);
  assert.equal(acceptedAttempts(before).length, 0);
  assert.deepEqual(before.artifacts, f.session.artifacts);
  const raw = before.attempts.find(attempt => attempt.status === "response_recorded");
  assert(raw?.response && raw.responseSha256);
  f.engine.dispose();
  const recovered = await f.controller().command(f.session.id, { requestId: "recover-saved-response", action: "recover" });
  assert.equal(sends, 1);
  assert.equal(recovered.totalRequests, 1);
  assert.equal(acceptedAttempts(recovered).length, 1);
  assert.equal(acceptedAttempts(recovered)[0].id, raw.id);
  assert.equal(acceptedAttempts(recovered)[0].response, raw.response);
  assert.equal(acceptedAttempts(recovered)[0].responseSha256, raw.responseSha256);
  assert.notEqual(recovered.stageId, f.session.stageId);
});

test("v4 forward recovery: dispose and late success cannot install science after owner recovery", { timeout: 10_000 }, async t => {
  const entered = deferred<V4ProviderRequest>();
  const release = deferred<void>();
  let sends = 0;
  const f = await fixture(t, async request => { sends++; entered.resolve(request); await release.promise; return accepted(request); });
  const running = f.engine.command(f.session.id, { requestId: "old-owner", action: "continue" }).catch(() => undefined);
  try {
    await waitForDispatch(entered.promise, running);
    f.engine.dispose();
    const restarted = f.controller();
    const recovered = await restarted.command(f.session.id, { requestId: "recover-owner", action: "recover" });
    assert.equal(sends, 1);
    assert.equal(recovered.status, "paused");
    assert.equal(recovered.totalRequests, 1);
    assert.equal(recovered.activeAttemptId, null);
    assert(recovered.attempts.some(attempt => attempt.status === "outcome_unknown"));
    release.resolve();
    await running;
    const after = await persisted(new V4SessionStore(f.root), f.session.id);
    assert.deepEqual(after.artifacts, f.session.artifacts);
    assert.deepEqual(after.stages, recovered.stages);
    assert.equal(after.totalRequests, 1);
    assert.equal(acceptedAttempts(after).length, 0);
    assert.equal(after.status, "paused");
  } finally { release.resolve(); await running; }
});

test("v4 forward recovery: explicit stop is terminal and a late provider result cannot rewrite it", { timeout: 10_000 }, async t => {
  const entered = deferred<V4ProviderRequest>();
  const release = deferred<void>();
  let sends = 0;
  const f = await fixture(t, async request => { sends++; entered.resolve(request); await release.promise; return accepted(request); });
  const running = f.engine.command(f.session.id, { requestId: "will-stop", action: "continue" }).catch(() => undefined);
  try {
    await waitForDispatch(entered.promise, running);
    const stopped = await f.engine.command(f.session.id, { requestId: "stop-now", action: "stop" });
    assert.equal(stopped.status, "terminal");
    assert.equal(stopped.terminal?.kind, "cancelled");
    assert.equal(stopped.terminal?.decisionAttemptId, null);
    release.resolve();
    await running;
    assert.deepEqual(await persisted(new V4SessionStore(f.root), f.session.id), stopped);
    f.engine.dispose();
    const restarted = f.controller();
    for (const action of ["continue", "auto", "recover", "pause", "stop"] as const) {
      assert.deepEqual(await restarted.command(f.session.id, { requestId: `terminal-${action}`, action }), stopped);
    }
    assert.equal(sends, 1);
    assert.deepEqual(await persisted(f.store, f.session.id), stopped);
  } finally { release.resolve(); await running; }
});

test("v4 forward recovery: unknown dispatch is never replayed by recover and explicit retry keeps the budget", { timeout: 10_000 }, async t => {
  const entered = deferred<V4ProviderRequest>();
  const release = deferred<void>();
  const requests: V4ProviderRequest[] = [];
  const f = await fixture(t, async request => {
    requests.push(request);
    if (requests.length === 1) { entered.resolve(request); await release.promise; throw new Error("late unknown transport outcome"); }
    return accepted(request);
  }, { stageRequests: 2, taskRequests: 2, transportRetries: 1 });
  const running = f.engine.command(f.session.id, { requestId: "unknown-send", action: "continue", modelId: "before-restart" }).catch(() => undefined);
  try {
    await waitForDispatch(entered.promise, running);
    f.engine.dispose();
    const restarted = f.controller();
    await restarted.command(f.session.id, { requestId: "recover-unknown", action: "recover" });
    release.resolve();
    await running;
    const once = await persisted(f.store, f.session.id);
    await restarted.command(f.session.id, { requestId: "recover-unknown-again", action: "recover" });
    assert.equal(requests.length, 1);
    assert.equal((await persisted(f.store, f.session.id)).totalRequests, 1);
    const retried = await restarted.command(f.session.id, { requestId: "explicit-transport-retry", action: "continue", modelId: "after-restart" });
    assert.equal(requests.length, 2);
    assert.equal(requests[1].kind, "transport_retry");
    assert.notEqual(requests[1].attemptId, requests[0].attemptId);
    assert.equal(requests[1].stageId, requests[0].stageId);
    assert.equal(retried.totalRequests, 2);
    assert.equal(retried.stages[once.stageId].requests, 2);
    assert.equal(retried.stages[once.stageId].calls.scientific_repair, 0);
    assert.equal(retried.stages[once.stageId].calls.transport_retry, 1);
  } finally { release.resolve(); await running; }
});

test("v4 forward recovery: exhausted request budget produces a technical record without another successful API", async t => {
  let sends = 0;
  const f = await fixture(t, async () => { sends++; return "not valid scientific JSON"; }, { taskRequests: 1, stageRequests: 1 });
  let state = await f.engine.command(f.session.id, { requestId: "bad-json", action: "continue" });
  if (!state.terminal) state = await f.engine.command(f.session.id, { requestId: "budget-exhausted", action: "continue" });
  assert.equal(sends, 1);
  assert.equal(state.totalRequests, 1);
  assert.equal(state.status, "terminal");
  assert.equal(state.terminal?.kind, "technical_stop");
  assert.equal(state.terminal?.decisionAttemptId, null);
  assert(state.terminal);
  assert(state.terminal.reportText.length > 0);
  assert.equal(state.terminal.publicationReady, false);
  assert.equal(state.usage.cost, null);
  assert.equal(acceptedAttempts(state).length, 0);
  assert.deepEqual(state.artifacts, f.session.artifacts);
  assert(state.attempts.some(attempt => attempt.response === "not valid scientific JSON"));
  f.engine.dispose();
  assert.deepEqual(await f.controller().command(f.session.id, { requestId: "terminal-without-model", action: "continue" }), state);
  assert.equal(sends, 1);
});

test("v4 forward recovery: permanent provider failure stops within its bounded transport allowance", async t => {
  let sends = 0;
  const f = await fixture(t, async () => { sends++; throw new Error("isolated provider unavailable"); }, { transportRetries: 1, taskRequests: 3, stageRequests: 3 });
  let state = f.session;
  for (let i = 0; i < 4 && !state.terminal; i++) {
    state = await f.engine.command(f.session.id, { requestId: `outage-${i}`, action: "continue" });
  }
  assert.equal(state.terminal?.kind, "technical_stop");
  assert.equal(state.terminal?.decisionAttemptId, null);
  assert(state.terminal);
  assert.equal(sends, 2, "one original dispatch and at most one configured transport retry");
  assert.equal(state.totalRequests, sends);
  assert(state.terminal.reportText.length > 0);
  assert.deepEqual(state.artifacts, f.session.artifacts);
  assert.equal(acceptedAttempts(state).length, 0);
});

test("v4 forward recovery: persisted incompatible budget or workflow binding is rejected before dispatch", async t => {
  for (const field of ["budgetVersion", "definitionSha256"] as const) {
    await t.test(field, async subtest => {
      let sends = 0;
      const f = await fixture(subtest, async request => { sends++; return accepted(request); });
      // A future-version fixture is created under a separate test identity.
      // Existing session identities remain immutable even in this test.
      const changed = structuredClone(f.session);
      changed.id += "-future";
      changed[field] = field === "definitionSha256" ? "f".repeat(64) : "unknown-future-budget";
      await f.store.create(changed);
      f.engine.dispose();
      const restarted = f.controller();
      await assert.rejects(restarted.command(changed.id, { requestId: "unknown-version", action: "continue" }), /version|definition|binding|incompatible|unsupported/i);
      assert.equal(sends, 0);
      assert.equal((await persisted(f.store, changed.id)).totalRequests, 0);
      assert.deepEqual((await persisted(f.store, changed.id)).artifacts, f.session.artifacts);
    });
  }
});

test("v4 forward recovery: task deadline survives passive reload and expires without provider dispatch", async t => {
  let currentTime = 1_000_000;
  let sends = 0;
  const f = await fixture(t, async request => { sends++; return accepted(request); }, { taskMs: 100, stageMs: 100, requestMs: 50 }, () => currentTime);
  const deadlineAt = f.session.deadlineAt;
  f.engine.dispose();
  currentTime += 1_000;
  const restarted = f.controller();
  const before = await restarted.read(f.session.id);
  assert.equal(before?.deadlineAt, deadlineAt);
  assert.equal(before?.status, "ready", "a passive read does not silently run a timeout transition");
  const ended = await restarted.command(f.session.id, { requestId: "expired-task", action: "continue" });
  assert.equal(sends, 0);
  assert.equal(ended.totalRequests, 0);
  assert.equal(ended.deadlineAt, deadlineAt);
  assert.equal(ended.terminal?.kind, "technical_stop");
  assert.equal(ended.terminal?.decisionAttemptId, null);
});

test("v4 forward recovery: a valid raw response after its fixed request deadline remains non-scientific", async t => {
  let currentTime = 1_000_000;
  let sends = 0;
  let raw = "";
  const f = await fixture(t, async request => {
    sends++;
    raw = accepted(request);
    currentTime += 101;
    return raw;
  }, { taskMs: 10_000, stageMs: 1_000, requestMs: 100 }, () => currentTime);
  const state = await f.engine.command(f.session.id, { requestId: "late-valid-response", action: "continue" });
  assert.equal(sends, 1);
  assert.equal(state.totalRequests, 1);
  assert.equal(state.terminal?.kind, "technical_stop");
  assert.equal(state.terminal?.decisionAttemptId, null);
  assert.equal(acceptedAttempts(state).length, 0);
  assert.deepEqual(state.artifacts, f.session.artifacts);
  assert.equal(state.attempts[0].response, raw, "late bytes remain an audit record, never accepted authority");
  assert.equal(state.attempts[0].deadlineAt, f.session.createdAt + 100);
  f.engine.dispose();
  const recovered = await f.controller().command(f.session.id, { requestId: "recover-late-raw", action: "recover" });
  assert.deepEqual(recovered, state);
  assert.equal(sends, 1);
});
