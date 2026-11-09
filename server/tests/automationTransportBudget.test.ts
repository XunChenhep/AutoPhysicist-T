import assert from "node:assert/strict";
import test from "node:test";
import { OrchestratorService } from "../src/services/orchestrator.js";
import { normalizeWorkflow } from "../src/services/storage.js";
import type { ResearchSession } from "../src/types.js";

test("three persisted failed automation passes pause without spending scientific repair budget", async () => {
  const session = {
    id: "offline-transport-budget", messages: [], activity: [], autoResearchEnabled: true,
    workflow: normalizeWorkflow({ stage: "literature_confirmation", validationGateRepairRounds: { derivation_review: 0 } } as never),
  } as unknown as ResearchSession;
  let saves = 0;
  const storage = {
    getSession: async () => session,
    saveSession: async (value: ResearchSession) => { saves += 1; return value; },
    appendActivity: (value: ResearchSession, entry: ResearchSession["activity"][number]) => { value.activity.push(entry); },
    appendMessage: (value: ResearchSession, entry: ResearchSession["messages"][number]) => { value.messages.push(entry); },
    logMessageActivity: () => undefined,
  };
  // Recreate the service between failures: the budget is durable workflow state,
  // not an in-memory counter that resets when a request or owner goes away.
  for (let failure = 1; failure <= 3; failure += 1) {
    const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never) as unknown as {
      recordResumeTransportFailure(sessionId: string): Promise<void>;
    };
    await service.recordResumeTransportFailure(session.id);
    assert.equal(session.autoResearchEnabled, failure < 3);
    assert.equal(session.workflow.validationGateRepairRounds?.derivation_review, 0);
  }
  assert.equal(saves, 3);
  assert.match(session.messages.at(-1)?.content ?? "", /3 consecutive automation passes/);
  assert.match(session.activity.at(-1)?.summary ?? "", /Auto research disabled/);
  assert.equal(session.workflow.stage, "literature_confirmation");
});
