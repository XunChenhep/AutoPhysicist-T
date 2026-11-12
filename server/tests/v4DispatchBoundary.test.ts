import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller, V4CommandConflictError } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import type { V4Provider, V4ProviderRequest, V4Session } from "../src/v4/types.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}

function response(request: V4ProviderRequest): string {
  return JSON.stringify({
    schemaVersion: "autophysicist-v4-stage-result-v1", stageId: request.stageId, disposition: "advance",
    artifacts: request.requiredArtifactKinds.map(kind => ({ kind, content: { summary: "Isolated simulated source result" } })),
    decision: { summary: "Offline fixture only", evidenceIds: ["seed"], readArtifactIds: ["seed"],
      unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required", remainingClaims: "supported", remainingContribution: "supported" },
    subject: request.subject, inputFingerprint: request.inputFingerprint,
  });
}

async function fixture(t: TestContext, provider: V4Provider, now?: () => number) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-v4-dispatch-"));
  const store = new V4SessionStore(root);
  const controllers: V4Controller[] = [];
  const controller = (withStore = store) => {
    const instance = new V4Controller({ store: withStore, provider, ...(now ? { now } : {}) });
    controllers.push(instance);
    return instance;
  };
  t.after(async () => {
    controllers.forEach(instance => instance.dispose());
    const resolved = path.resolve(root);
    const relative = path.relative(path.resolve(os.tmpdir()), resolved);
    assert.ok(relative && !relative.startsWith("..") && !path.isAbsolute(relative));
    assert.equal(path.dirname(relative), ".");
    assert.ok(path.basename(resolved).startsWith("autophysicist-v4-dispatch-"));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try { await fs.rm(resolved, { recursive: true, force: true, maxRetries: 0 }); return; }
      catch (error) {
        if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        if (attempt === 2) { t.diagnostic(`Locked temporary fixture retained: ${resolved}`); return; }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
  });
  return { root, store, controller };
}

test("v4 does not dispatch when publishing its reservation already crossed the fixed request deadline", async t => {
  let at = 1000;
  let sends = 0;
  const f = await fixture(t, { mode: "simulation", async complete(request) { sends++; return response(request); } }, () => at);
  const engine = f.controller();
  const session = await engine.create({ seed: { reference: "offline deadline fixture" }, limits: { requestMs: 100, stageMs: 1000, taskMs: 10_000 } });
  const commit = f.store.commit.bind(f.store);
  t.mock.method(f.store, "commit", async (id: string, revision: number, next: V4Session) => {
    await commit(id, revision, next);
    if (next.attempts.some(attempt => attempt.status === "dispatching")) at = 1200;
  });
  await engine.command(session.id, { requestId: "slow-reservation", action: "continue" });
  const after = (await new V4SessionStore(f.root).read(session.id))!;
  assert.equal(sends, 0);
  assert.equal(after.attempts[0].deadlineAt, 1100);
  assert.equal(after.totalRequests, 1, "the existing reservation is not refunded or silently reset");
  assert.equal(after.attempts.filter(attempt => attempt.status === "accepted").length, 0);
  assert.deepEqual(after.artifacts, session.artifacts);
});

test("v4 rechecks the fixed deadline inside the actual provider microtask", async t => {
  let at = 1000;
  let crossAfterPreflight = false;
  let sends = 0;
  const now = () => {
    if (crossAfterPreflight) {
      crossAfterPreflight = false;
      queueMicrotask(() => { at = 1200; });
    }
    return at;
  };
  const f = await fixture(t, { mode: "simulation", async complete(request) { sends++; return response(request); } }, now);
  const engine = f.controller();
  const session = await engine.create({ seed: { reference: "offline microtask deadline fixture" }, limits: { requestMs: 100, stageMs: 1000, taskMs: 10_000 } });
  const commit = f.store.commit.bind(f.store);
  t.mock.method(f.store, "commit", async (id: string, revision: number, next: V4Session) => {
    await commit(id, revision, next);
    if (next.attempts.some(attempt => attempt.status === "dispatching")) crossAfterPreflight = true;
  });
  await engine.command(session.id, { requestId: "microtask-expiry", action: "continue" });
  const after = (await new V4SessionStore(f.root).read(session.id))!;
  assert.equal(at, 1200, "the deadline crossing was actually exercised");
  assert.equal(sends, 0);
  assert.equal(after.totalRequests, 1);
  assert.equal(after.attempts[0].deadlineAt, 1100);
  assert.deepEqual(after.artifacts, session.artifacts);
});

test("dispose while acceptance awaits read prevents a new acceptance decision; explicit recovery reuses saved raw", { timeout: 10_000 }, async t => {
  let sends = 0;
  const f = await fixture(t, { mode: "simulation", async complete(request) { sends++; return response(request); } });
  const engine = f.controller();
  const session = await engine.create({ seed: { reference: "offline dispose fixture" } });
  const entered = deferred<void>();
  const release = deferred<void>();
  const read = f.store.read.bind(f.store);
  let held = false;
  t.mock.method(f.store, "read", async (id: string) => {
    const state = await read(id);
    if (!held && state?.attempts.some(attempt => attempt.status === "response_recorded")) {
      held = true; entered.resolve(); await release.promise;
    }
    return state;
  });
  const running = engine.command(session.id, { requestId: "dispose-before-decision", action: "continue" });
  const settled = running.then(value => ({ value }), error => ({ error }));
  try {
    await Promise.race([entered.promise, settled.then(() => { throw new Error("Acceptance read barrier was not reached"); })]);
    const recorded = (await new V4SessionStore(f.root).read(session.id))!;
    assert.equal(recorded.attempts[0].status, "response_recorded");
    engine.dispose();
    release.resolve();
    await settled;
    const paused = (await new V4SessionStore(f.root).read(session.id))!;
    assert.deepEqual(paused, recorded, "dispose cannot begin a fresh acceptance after its awaited read");
    const recovered = await f.controller(new V4SessionStore(f.root)).command(session.id, { requestId: "recover-recorded", action: "recover" });
    assert.equal(sends, 1);
    assert.equal(recovered.totalRequests, 1);
    assert.equal(recovered.attempts[0].status, "accepted");
    assert.equal(recovered.attempts[0].response, recorded.attempts[0].response);
    assert.equal(recovered.attempts[0].responseSha256, recorded.attempts[0].responseSha256);
  } finally { release.resolve(); await settled; }
});

for (const boundary of ["reservation", "provider_microtask"] as const) {
  for (const invalidClock of [900, Number.NaN]) {
    test(`invalid/backwards clock at ${boundary} (${String(invalidClock)}) cannot extend the timer or send`, async t => {
      let at = 1000;
      let changeInMicrotask = false;
      let sends = 0;
      const now = () => {
        if (changeInMicrotask) { changeInMicrotask = false; queueMicrotask(() => { at = invalidClock; }); }
        return at;
      };
      const f = await fixture(t, { mode: "simulation", async complete(request) { sends++; return response(request); } }, now);
      const engine = f.controller();
      const session = await engine.create({ seed: { reference: "offline invalid clock fixture" } });
      const commit = f.store.commit.bind(f.store);
      t.mock.method(f.store, "commit", async (id: string, revision: number, next: V4Session) => {
        await commit(id, revision, next);
        if (next.attempts.some(attempt => attempt.status === "dispatching")) {
          if (boundary === "reservation") at = invalidClock;
          else changeInMicrotask = true;
        }
      });
      const after = await engine.command(session.id, { requestId: "invalid-clock", action: "continue" });
      assert.equal(sends, 0);
      assert.equal(after.totalRequests, 1);
      assert.equal(after.terminal?.kind, "technical_stop");
      assert.deepEqual(after.artifacts, session.artifacts);
      assert.deepEqual(await new V4SessionStore(f.root).read(session.id), after);
    });
  }
}

test("sync dispose does not roll back an already-started atomic acceptance commit", { timeout: 10_000 }, async t => {
  const f = await fixture(t, { mode: "simulation", async complete(request) { return response(request); } });
  const engine = f.controller();
  const session = await engine.create({ seed: { reference: "offline commit linearization fixture" } });
  const entered = deferred<void>();
  const release = deferred<void>();
  const commit = f.store.commit.bind(f.store);
  let held = false;
  t.mock.method(f.store, "commit", async (id: string, revision: number, next: V4Session) => {
    if (!held && next.attempts.some(attempt => attempt.status === "accepted")) {
      held = true; entered.resolve(); await release.promise;
    }
    await commit(id, revision, next);
  });
  const running = engine.command(session.id, { requestId: "started-acceptance", action: "continue" });
  const settled = running.then(value => ({ value }), error => ({ error }));
  try {
    await Promise.race([entered.promise, settled.then(() => { throw new Error("Acceptance commit barrier was not reached"); })]);
    engine.dispose();
    release.resolve();
    await settled;
    const after = (await new V4SessionStore(f.root).read(session.id))!;
    assert.equal(after.attempts[0].status, "accepted");
    assert.equal(after.totalRequests, 1);
    assert.equal(after.stageId, "source_resolution_digest");
    // This is intentionally not the durable stop command. A valid commit already
    // started before dispose may linearize; it is never deleted or reversed.
  } finally { release.resolve(); await settled; }
});

test("Windows case aliases of one real store cannot steal a live request owner", { timeout: 10_000, skip: process.platform !== "win32" }, async t => {
  const entered = deferred<void>();
  const release = deferred<void>();
  let sends = 0;
  const f = await fixture(t, { mode: "simulation", async complete(request) {
    sends++; entered.resolve(); await release.promise; return response(request);
  } });
  const engine = f.controller();
  const session = await engine.create({ seed: { reference: "offline root identity fixture" } });
  const equivalent = new V4SessionStore(f.root.toUpperCase());
  assert.notEqual(equivalent.rootPath, f.store.rootPath);
  assert.deepEqual(await equivalent.read(session.id), session, "both path spellings point to the same real journal");
  const other = f.controller(equivalent);
  const running = engine.command(session.id, { requestId: "live-case-owner", action: "continue" });
  const settled = running.then(value => ({ value }), error => ({ error }));
  try {
    await Promise.race([entered.promise, settled.then(() => { throw new Error("Provider barrier was not reached"); })]);
    const before = await equivalent.read(session.id);
    await assert.rejects(other.command(session.id, { requestId: "case-alias-recover", action: "recover" }), V4CommandConflictError);
    assert.equal(sends, 1);
    assert.deepEqual(await equivalent.read(session.id), before);
  } finally { release.resolve(); await settled; }
});
