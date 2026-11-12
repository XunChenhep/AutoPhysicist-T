/** Fast TEST ONLY boundary probes: actual runtime methods, in-memory controller snapshots and no dispatched retrieval. */
import assert from "node:assert/strict";
import test from "node:test";
import { fingerprintForSession } from "../src/v4/contract.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import type { LiveFullTextInput } from "../src/v4/liveFullText.js";
import type { LiveLiteratureInput, LiveLiteratureQuery } from "../src/v4/liveLiterature.js";
import type { V4PendingWorkspaceTool, V4Session } from "../src/v4/types.js";

const scope = "c".repeat(64);
const dispatchBoundary = new Error("TEST_ONLY_CONNECTOR_BOUNDARY_NO_HTTP");
type RuntimeBoundary = {
  boundedFullText(session: V4Session, sourceScopeSha256: string, pending: V4PendingWorkspaceTool, signal: AbortSignal): Promise<unknown>;
  boundedSearch(session: V4Session, sourceScopeSha256: string, queries: LiveLiteratureQuery[], signal: AbortSignal): Promise<unknown>;
};
type Tool = "arxiv_full_text" | "literature_search";
function fixture(tool: Tool, requestRemainingMs: number | null, options: {
  stageRemainingMs?: number; taskRemainingMs?: number; latestRevision?: number; fingerprint?: string;
  changedPending?: boolean; preflightFailure?: Error; backwardsClock?: boolean;
} = {}) {
  const now = Date.now();
  const queries = [{ id: "synthetic-exact", provider: "arxiv" as const, query: tool === "arxiv_full_text" ? "2501.00001v1" : "all:synthetic", ...(tool === "literature_search" ? { maxResults: 1 } : {}) }];
  const stageId = tool === "arxiv_full_text" ? "data_auto_acquisition" : "literature_survey";
  // This complete runtime boundary only reads the fields below; it never creates a scientific session.
  const session = { id: "synthetic-deadline-only", revision: 4, terminal: null, stageId,
    definitionSha256: "a".repeat(64), workflowVersion: "synthetic", artifactProtocolVersion: "synthetic",
    deadlineAt: now + (options.taskRemainingMs ?? 86_400_000), lastObservedAt: now + (options.backwardsClock ? 60_000 : -1000),
    limits: { stageMs: 3_600_000 },
    stages: { [stageId]: { startedAt: now - 3_600_000 + (options.stageRemainingMs ?? 1_800_000) } },
    artifacts: [{ id: "seed", stageId: "reference_intake", kind: "source_seed", author: "user_seed", sha256: "b".repeat(64) }],
  } as unknown as V4Session;
  const pending: V4PendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", tool, queries,
    stageId, attemptId: "synthetic-original-request", inputFingerprint: fingerprintForSession(session), responseSha256: "d".repeat(64),
    policyArtifactId: "synthetic-policy", policySha256: "e".repeat(64) };
  if (requestRemainingMs !== null) session.pendingWorkspaceTool = pending;
  const latest = { ...session, revision: options.latestRevision ?? session.revision };
  let preflightCalls = 0;
  const connectorCalls: Array<{ input: LiveFullTextInput | LiveLiteratureInput; signal?: AbortSignal }> = [];
  const runtime = new V4OriginalWorkspaceRuntime({
    controller: {
      read: async (id: string) => { assert.equal(id, session.id); return structuredClone(latest); },
      preflightWorkspaceTool: async (id: string) => {
        assert.equal(id, session.id); preflightCalls++;
        assert.notEqual(requestRemainingMs, null, "Idle operator search must not invent a pending request.");
        if (options.preflightFailure) throw options.preflightFailure;
        return { pending: { ...pending, ...(options.changedPending ? { attemptId: "different-original-request" } : {}) },
          currentFingerprint: options.fingerprint ?? fingerprintForSession(latest), remainingMs: requestRemainingMs };
      },
    },
    retrieveFullText: async (input: LiveFullTextInput, dependencies: { signal?: AbortSignal }) => {
      connectorCalls.push({ input, signal: dependencies.signal }); throw dispatchBoundary;
    },
    retrieve: async (input: LiveLiteratureInput, dependencies: { signal?: AbortSignal }) => {
      connectorCalls.push({ input, signal: dependencies.signal }); throw dispatchBoundary;
    },
  } as unknown as ConstructorParameters<typeof V4OriginalWorkspaceRuntime>[0]);
  const boundary = runtime as unknown as RuntimeBoundary;
  const invoke = (signal = new AbortController().signal) => tool === "arxiv_full_text"
    ? boundary.boundedFullText(session, scope, pending, signal) : boundary.boundedSearch(session, scope, queries, signal);
  return { session, pending, invoke, connectorCalls, preflightCalls: () => preflightCalls };
}

for (const tool of ["arxiv_full_text", "literature_search"] as const) {
  test(`${tool}: pending original-request remaining time, not the much larger stage budget, bounds both HTTP clocks`, async () => {
    for (const requestRemaining of [0.5, 37.9, 7_999.8, 45_000, 200_000]) {
      const f = fixture(tool, requestRemaining), before = structuredClone(f.session), signal = new AbortController().signal;
      if (requestRemaining < 1) {
        await assert.rejects(f.invoke(signal), /clock expired/); assert.equal(f.connectorCalls.length, 0);
      } else {
        await assert.rejects(f.invoke(signal), error => error === dispatchBoundary);
        assert.equal(f.connectorCalls.length, 1);
        const call = f.connectorCalls[0];
        assert.equal(call.input.limits!.requestMs, Math.min(30_000, Math.floor(requestRemaining)));
        assert.equal(call.input.limits!.totalMs, Math.min(120_000, Math.floor(requestRemaining)));
        assert.equal(call.input.sourceScopeSha256, scope); assert.deepEqual(call.input.queries, f.pending.queries);
        assert.equal(call.signal, signal);
      }
      assert.equal(f.preflightCalls(), 1); assert.deepEqual(f.session, before, "No original deadline, counter or budget is renewed.");
    }
  });

  test(`${tool}: an expired original request is refused even when stage and task still have ample time`, async () => {
    for (const remaining of [0, -1, -60_000]) {
      const f = fixture(tool, remaining);
      await assert.rejects(f.invoke(), /clock expired/);
      assert.equal(f.preflightCalls(), 1); assert.equal(f.connectorCalls.length, 0);
    }
    const denied = fixture(tool, 7_000, { preflightFailure: new Error("Original request deadline exhausted before workspace tool continuation.") });
    await assert.rejects(denied.invoke(), /Original request deadline/); assert.equal(denied.connectorCalls.length, 0);
  });

  test(`${tool}: task and stage clocks can further tighten, never enlarge, the pending request remainder`, async () => {
    for (const options of [{ stageRemainingMs: 9_000 }, { taskRemainingMs: 8_000 }]) {
      const f = fixture(tool, 90_000, options);
      await assert.rejects(f.invoke(), error => error === dispatchBoundary);
      const maximum = options.stageRemainingMs ?? options.taskRemainingMs!;
      const limits = f.connectorCalls[0].input.limits!;
      assert.ok(limits.totalMs! > 0 && limits.totalMs! <= maximum); assert.equal(limits.requestMs, limits.totalMs);
    }
  });

  test(`${tool}: stale checkpoints, changed fingerprints, backwards clocks and aborts dispatch nothing`, async () => {
    for (const options of [{ latestRevision: 5 }, { fingerprint: "f".repeat(64) }, { backwardsClock: true }]) {
      const f = fixture(tool, 8_000, options);
      await assert.rejects(f.invoke(), /checkpoint changed|binding changed|clock moved backwards/);
      assert.equal(f.connectorCalls.length, 0);
    }
    const f = fixture(tool, 8_000), cancelled = new AbortController(); cancelled.abort(new Error("Synthetic user pause"));
    await assert.rejects(f.invoke(cancelled.signal), /Synthetic user pause/);
    assert.equal(f.preflightCalls(), 0); assert.equal(f.connectorCalls.length, 0);
  });
}

test("full-text exact pending binding is rechecked at the connector boundary", async () => {
  const f = fixture("arxiv_full_text", 8_000, { changedPending: true });
  await assert.rejects(f.invoke(), /request binding changed/); assert.equal(f.connectorCalls.length, 0);
});

test("explicit idle operator search retains its own task/stage clock without fabricating a pending author request", async () => {
  const f = fixture("literature_search", null, { stageRemainingMs: 9_000 });
  await assert.rejects(f.invoke(), error => error === dispatchBoundary);
  assert.equal(f.preflightCalls(), 0); assert.equal(f.connectorCalls.length, 1);
  const limits = f.connectorCalls[0].input.limits!;
  assert.ok(limits.totalMs! > 0 && limits.totalMs! <= 9_000); assert.equal(limits.requestMs, limits.totalMs);
});
