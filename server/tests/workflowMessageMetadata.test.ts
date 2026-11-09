import assert from "node:assert/strict";
import test from "node:test";
import { OrchestratorService } from "../src/services/orchestrator.js";
import { StorageService } from "../src/services/storage.js";
import {
  hasWorkflowGenerationMessageEvent,
  sessionMessagesShareIdempotencyScope,
  workflowGenerationMessageMetadata,
  workflowGenerationRunMessageSlice,
} from "../src/services/workflowMessageMetadata.js";
import type {
  ResearchSession,
  SessionArtifactContainer,
  SessionMessage,
} from "../src/types.js";

function message(
  id: string,
  generationRunId: string,
  generationRunEvent: SessionMessage["generationRunEvent"],
): SessionMessage {
  return {
    id,
    role: "assistant",
    content: "Identical lifecycle text",
    createdAt: "2026-08-16T00:00:00.000Z",
    modelId: "test-chair",
    generationRunId,
    generationRunEvent,
  };
}

function container(): SessionArtifactContainer {
  return {
    messages: [],
    activity: [],
    pendingWrites: [],
    pendingCommands: [],
  };
}

test("workflow message metadata requires and normalizes a generation run id", () => {
  assert.deepEqual(workflowGenerationMessageMetadata("  run-b  ", "ready"), {
    generationRunId: "run-b",
    generationRunEvent: "ready",
  });
  assert.throws(
    () => workflowGenerationMessageMetadata("   ", "started"),
    /generation run id is required/i,
  );
});

test("generation lifecycle event lookup never lets an older run suppress a rerun", () => {
  const messages = [message("old-ready", "run-a", "ready")];
  assert.equal(hasWorkflowGenerationMessageEvent(messages, "run-a", "ready"), true);
  assert.equal(hasWorkflowGenerationMessageEvent(messages, "run-b", "ready"), false);
  assert.equal(hasWorkflowGenerationMessageEvent(messages, "run-a", "completed"), false);
});

test("an exact tagged start bounds untagged detailed messages to the current run", () => {
  const messages: SessionMessage[] = [
    message("old-start", "run-a", "started"),
    {
      ...message("old-result", "", undefined),
      content: "Old run detailed result",
    },
    message("new-start", "run-b", "started"),
    {
      ...message("new-result", "", undefined),
      content: "New run detailed result",
    },
  ];
  assert.deepEqual(
    workflowGenerationRunMessageSlice(messages, "run-b").map((entry) => entry.id),
    ["new-start", "new-result"],
  );
  assert.deepEqual(
    workflowGenerationRunMessageSlice(messages, "missing-run").map((entry) => entry.id),
    [],
  );
});

test("message idempotency scope distinguishes both generation run and lifecycle event", () => {
  assert.equal(
    sessionMessagesShareIdempotencyScope(
      message("a", "run-a", "ready"),
      message("b", "run-a", "ready"),
    ),
    true,
  );
  assert.equal(
    sessionMessagesShareIdempotencyScope(
      message("a", "run-a", "ready"),
      message("b", "run-b", "ready"),
    ),
    false,
  );
  assert.equal(
    sessionMessagesShareIdempotencyScope(
      message("a", "run-a", "ready"),
      message("b", "run-a", "completed"),
    ),
    false,
  );
});

test("storage keeps identical lifecycle text across runs but deduplicates it within one run", () => {
  const storage = new StorageService();
  const target = container();
  const content = "### Literature Survey\nChairAI is running the background literature scan.";

  const runA = storage.appendMessage(target, {
    role: "assistant",
    content,
    modelId: "test-chair",
    ...workflowGenerationMessageMetadata("run-a", "started"),
  });
  const runADuplicate = storage.appendMessage(target, {
    role: "assistant",
    content,
    modelId: "test-chair",
    ...workflowGenerationMessageMetadata("run-a", "started"),
  });
  const runB = storage.appendMessage(target, {
    role: "assistant",
    content,
    modelId: "test-chair",
    ...workflowGenerationMessageMetadata("run-b", "started"),
  });

  assert.equal(runADuplicate.id, runA.id);
  assert.notEqual(runB.id, runA.id);
  assert.equal(target.messages.length, 2);
  assert.deepEqual(
    target.messages.map((entry) => entry.generationRunId),
    ["run-a", "run-b"],
  );
});

test("storage persists every identical consecutive user intent as a distinct event", () => {
  const storage = new StorageService();
  const target = container();

  const first = storage.appendMessage(target, {
    role: "user",
    content: "rerun",
  });
  const second = storage.appendMessage(target, {
    role: "user",
    content: "rerun",
  });

  assert.notEqual(second.id, first.id);
  assert.equal(target.messages.length, 2);
  assert.deepEqual(
    target.messages.map((entry) => entry.content),
    ["rerun", "rerun"],
  );
});

test("unscoped identical assistant messages retain their existing idempotency", () => {
  const storage = new StorageService();
  const target = container();

  const first = storage.appendMessage(target, {
    role: "assistant",
    content: "The same durable assistant status.",
    modelId: "test-chair",
  });
  const second = storage.appendMessage(target, {
    role: "assistant",
    content: "The same durable assistant status.",
    modelId: "test-chair",
  });

  assert.equal(second.id, first.id);
  assert.equal(target.messages.length, 1);
});

test("progress-heading replacement cannot overwrite the previous run's lifecycle message", () => {
  const storage = new StorageService();
  const target = container();

  const runA = storage.appendMessage(target, {
    role: "assistant",
    content: "### Literature Survey\nRun A is collecting references.",
    modelId: "test-chair",
    ...workflowGenerationMessageMetadata("run-a", "started"),
  });
  const runB = storage.appendMessage(target, {
    role: "assistant",
    content: "### Literature Survey\nRun B is collecting references.",
    modelId: "test-chair",
    ...workflowGenerationMessageMetadata("run-b", "started"),
  });

  assert.notEqual(runB.id, runA.id);
  assert.equal(target.messages.length, 2);
  assert.match(target.messages[0]?.content ?? "", /Run A/);
  assert.match(target.messages[1]?.content ?? "", /Run B/);
});

test("a prior run's Literature completion cannot suppress the current run checkpoint", async () => {
  const storage = new StorageService();
  const target = {
    id: "message-scope-literature-session",
    title: "Message scope Literature session",
    createdAt: "2026-08-16T00:00:00.000Z",
    updatedAt: "2026-08-16T00:10:00.000Z",
    workspacePath: "C:\\workspace",
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: true,
    workflow: {
      stage: "literature_confirmation",
      generationRun: {
        id: "run-b",
        kind: "literature",
        status: "completed",
        participantModelIds: ["test-chair"],
        chairAiModelId: "test-chair",
        startedAt: "2026-08-16T00:05:00.000Z",
        updatedAt: "2026-08-16T00:10:00.000Z",
        finishedAt: "2026-08-16T00:10:00.000Z",
      },
    },
    authors: [],
    documents: [],
    messages: [
      message("run-a-start", "run-a", "started"),
      {
        ...message("run-a-ready", "run-a", "ready"),
        content:
          "\\subsubsection*{Literature Survey Ready With Advisory Coverage}\nLiterature Survey PDF: old.pdf",
      },
      {
        ...message("run-a-completed", "run-a", "completed"),
        content:
          "\\subsubsection*{Literature Survey Completed}\nCompleted stage: Literature Survey.",
      },
      {
        id: "rerun-control",
        role: "user",
        content: "rerun",
        createdAt: "2026-08-16T00:05:00.000Z",
      },
      message("run-b-start", "run-b", "started"),
      {
        ...message("run-b-ready", "run-b", "ready"),
        content:
          "\\subsubsection*{Literature Survey Ready With Advisory Coverage}\nLiterature Survey PDF: current.pdf",
      },
    ],
    activity: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
  } as unknown as ResearchSession;
  let saveCount = 0;
  const storageDouble = {
    async getSession() {
      return target;
    },
    appendMessage: storage.appendMessage.bind(storage),
    logMessageActivity() {},
    async saveSession(session: ResearchSession) {
      saveCount += 1;
      return session;
    },
  };
  const service = new OrchestratorService(
    storageDouble as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const internal = service as unknown as {
    appendManualCheckpointAfterGenerationRun(
      sessionId: string,
      runId: string,
      kind: "literature",
      chairAiModelId?: string,
    ): Promise<void>;
  };

  await internal.appendManualCheckpointAfterGenerationRun(
    target.id,
    "run-b",
    "literature",
    "test-chair",
  );
  await internal.appendManualCheckpointAfterGenerationRun(
    target.id,
    "run-b",
    "literature",
    "test-chair",
  );

  const runBCompleted = target.messages.filter(
    (entry) =>
      entry.generationRunId === "run-b" &&
      entry.generationRunEvent === "completed",
  );
  assert.equal(runBCompleted.length, 1);
  assert.match(runBCompleted[0]?.content ?? "", /Completed stage: Literature Survey/);
  assert.equal(saveCount, 1);
});

test("a detailed revised-target checkpoint is not contradicted by a generic claim-evidence prompt", async () => {
  const storage = new StorageService();
  const runId = "research-target-run";
  const target = {
    id: "research-target-checkpoint-session",
    title: "Revised target checkpoint session",
    createdAt: "2026-08-16T00:00:00.000Z",
    updatedAt: "2026-08-16T00:10:00.000Z",
    workspacePath: "C:\\workspace",
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: true,
    workflow: {
      stage: "idea_selected",
      researchTargetNoveltyCheckRequired: true,
      researchTargetContractPath: "research-target-contract/research-target-contract.pdf",
      generationRun: {
        id: runId,
        kind: "research_target_contract",
        status: "completed",
        participantModelIds: ["test-chair"],
        chairAiModelId: "test-chair",
        startedAt: "2026-08-16T00:00:00.000Z",
        updatedAt: "2026-08-16T00:10:00.000Z",
        finishedAt: "2026-08-16T00:10:00.000Z",
      },
    },
    authors: [],
    documents: [],
    messages: [
      message("target-start", runId, "started"),
      {
        ...message("target-drafted", "", undefined),
        content: [
          "\\subsubsection*{Research Contract Scope Drafted}",
          "\\paragraph{Next step.} Reply \\texttt{continue} to run an API-authored Novelty Context Check for this revised target.",
        ].join("\n"),
      },
    ],
    activity: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
  } as unknown as ResearchSession;
  let saveCount = 0;
  const storageDouble = {
    async getSession() {
      return target;
    },
    appendMessage: storage.appendMessage.bind(storage),
    logMessageActivity() {},
    async saveSession(session: ResearchSession) {
      saveCount += 1;
      return session;
    },
  };
  const service = new OrchestratorService(
    storageDouble as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const internal = service as unknown as {
    appendManualCheckpointAfterGenerationRun(
      sessionId: string,
      runId: string,
      kind: "research_target_contract",
      chairAiModelId?: string,
    ): Promise<void>;
  };

  await internal.appendManualCheckpointAfterGenerationRun(
    target.id,
    runId,
    "research_target_contract",
    "test-chair",
  );

  assert.equal(saveCount, 0);
  assert.equal(target.messages.length, 2);
  assert.match(target.messages[1]?.content ?? "", /Novelty Context Check/);
  assert.equal(
    target.messages.some((entry) => /complete the Research Contract claim-evidence mapping/.test(entry.content)),
    false,
  );
});

test("a regenerate-required Idea Selection cannot be promoted by the skeleton checkpoint fallback", async () => {
  const storage = new StorageService();
  const target = {
    id: "message-scope-idea-selection-session",
    title: "Regenerate-required Idea Selection session",
    createdAt: "2026-08-16T00:00:00.000Z",
    updatedAt: "2026-08-16T00:10:00.000Z",
    workspacePath: "C:\\workspace",
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: true,
    workflow: {
      stage: "idea_generation_confirmation",
      selectedIdeaId: "stale-local-top",
      ideaReportPath: "idea-report.pdf",
      researchTargetContractPath: "research-target.pdf",
      generationRun: {
        id: "idea-confirm-run",
        kind: "idea_confirm",
        status: "completed",
        participantModelIds: ["test-chair"],
        chairAiModelId: "test-chair",
        startedAt: "2026-08-16T00:05:00.000Z",
        updatedAt: "2026-08-16T00:10:00.000Z",
        finishedAt: "2026-08-16T00:10:00.000Z",
      },
    },
    authors: [],
    documents: [{ id: "source", name: "source.tex", fileType: "tex" }],
    messages: [message("idea-confirm-start", "idea-confirm-run", "started")],
    activity: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
  } as unknown as ResearchSession;
  let saveCount = 0;
  const storageDouble = {
    async getSession() {
      return target;
    },
    appendMessage: storage.appendMessage.bind(storage),
    logMessageActivity() {},
    async saveSession(session: ResearchSession) {
      saveCount += 1;
      return session;
    },
  };
  const service = new OrchestratorService(
    storageDouble as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const internal = service as unknown as {
    appendManualCheckpointAfterGenerationRun(
      sessionId: string,
      runId: string,
      kind: "idea_confirm",
      chairAiModelId?: string,
    ): Promise<void>;
  };

  await internal.appendManualCheckpointAfterGenerationRun(
    target.id,
    "idea-confirm-run",
    "idea_confirm",
    "test-chair",
  );

  assert.equal(target.workflow.stage, "idea_generation_confirmation");
  assert.equal(target.workflow.selectedIdeaId, "stale-local-top");
  assert.equal(saveCount, 1);
  assert.equal(
    target.messages.some((entry) => /Final Idea Ready|Research Target Contract Ready/.test(entry.content)),
    false,
  );
});
