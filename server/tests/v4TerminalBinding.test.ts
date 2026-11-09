import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { mockStageSuccess } from "../src/v4/mockProvider.js";
import { subjectForSession } from "../src/v4/contract.js";
import { V4StoreConflictError } from "../src/v4/sessionStore.js";
import type { V4Provider, V4Session, V4StageResult, V4Store } from "../src/v4/types.js";

// Transparent owned-copy CAS store: these tests run the actual controller and
// validator, but do not create files or represent scientific model execution.
function memoryStore(): V4Store {
  const records = new Map<string, V4Session>();
  return {
    rootPath: `in-memory-v4-terminal-${randomUUID()}`,
    async create(session) {
      if (records.has(session.id)) throw new V4StoreConflictError();
      records.set(session.id, structuredClone(session));
    },
    async read(id) { return records.has(id) ? structuredClone(records.get(id)!) : null; },
    async commit(id, revision, next) {
      const current = records.get(id);
      if (!current || current.revision !== revision) throw new V4StoreConflictError();
      assert.equal(next.id, id);
      assert.equal(next.revision, revision + 1);
      records.set(id, structuredClone(next));
    },
  };
}

for (const stageId of ["idea_generation", "research_target_contract"] as const) {
  for (const disposition of ["close_evidence_insufficient", "close_invalid_premise"] as const) {
    test(`v4 terminal binding: ${stageId} ${disposition} retains its pre-dispatch subject with new diagnostic authority`, async t => {
      const store = memoryStore();
      let sends = 0;
      let closingResponse: V4StageResult | null = null;
      const provider: V4Provider = {
        mode: "simulation",
        async complete(request) {
          sends++;
          const output = mockStageSuccess(request);
          if (request.stageId === stageId) {
            output.disposition = disposition;
            output.decision.blockingIssues = ["A synthetic evidence or premise obstruction; not a scientific finding."];
            output.decision.remainingClaims = "insufficient";
            output.decision.remainingContribution = "unassessed";
            closingResponse = structuredClone(output);
          }
          return JSON.stringify(output);
        },
      };
      const engine = new V4Controller({ store, provider });
      t.after(() => engine.dispose());
      const initial = await engine.create({ seed: { simulation: true, test: "terminal subject binding" } });
      const ended = await engine.command(initial.id, { requestId: "run-to-scientific-closure", action: "auto" });
      assert.ok(ended.terminal);
      assert.equal(ended.terminal.kind, disposition === "close_invalid_premise" ? "invalid_premise" : "evidence_insufficient");
      assert.equal(ended.terminal.stageId, stageId);
      assert.equal(ended.terminal.publicationReady, false);
      assert.equal(ended.terminal.simulation, true);
      const attempt = ended.attempts.find(item => item.id === ended.terminal!.decisionAttemptId);
      assert.ok(attempt);
      assert.equal(attempt.status, "accepted");
      assert.deepEqual(ended.terminal.subject, attempt.subject);
      const expectedSubject = stageId === "idea_generation"
        ? { kind: "source_scope", artifactId: "seed" }
        : { kind: "candidate_board", artifactId: "idea_generation:idea_board" };
      assert.deepEqual(attempt.subject, expectedSubject);
      // The new artifact is retained honestly; it must not retarget this already
      // bound conclusion to the board/RC that only appeared in its own response.
      assert.equal(ended.artifacts.filter(item => item.stageId === stageId).length, 1);
      assert.notDeepEqual(subjectForSession(ended), ended.terminal.subject);
      const response = JSON.parse(attempt.response!) as V4StageResult;
      assert.deepEqual(response, closingResponse);
      assert.deepEqual(response.subject, expectedSubject);
      assert.deepEqual(ended.artifacts.find(item => item.stageId === stageId)!.content, response.artifacts[0].content);
      assert.equal(ended.stages[stageId].status, "failed");
      assert.equal(ended.stages.final_report.status, "not_executed");
      assert.match(ended.terminal.reportText, /SIMULATION ONLY/);
      assert.equal(ended.totalRequests, sends);
      const callsAtClosure = sends;
      engine.dispose();
      const restarted = new V4Controller({ store, provider });
      t.after(() => restarted.dispose());
      assert.deepEqual(await restarted.read(initial.id), ended);
      for (const action of ["continue", "auto", "pause", "recover", "stop"] as const)
        assert.deepEqual(await restarted.command(initial.id, { requestId: `after-terminal-${action}`, action }), ended);
      assert.equal(sends, callsAtClosure, "terminal recovery never sends or rewrites the conclusion");
    });
  }
}
