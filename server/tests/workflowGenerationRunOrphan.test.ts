import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import express from "express";

import { createWorkflowGenerationRunConflictHandler } from "../src/routes/workflowGenerationRunConflict.js";
import {
  OrchestratorService,
  OrphanedWorkflowGenerationRunError,
  describeWorkflowAuthorityDrift,
  workflowAuthorityCommitToken,
} from "../src/services/orchestrator.js";
import { PaperRunRuntimeRegistry } from "../src/services/paperRunRuntime.js";
import { ProgramRunRuntimeRegistry } from "../src/services/programRunRuntime.js";
import type { StorageService } from "../src/services/storage.js";
import { WorkflowGenerationRunRuntimeRegistry } from "../src/services/workflowGenerationRunRuntime.js";
import type { ActivityEvent, ModelConfig, ResearchSession, SessionMessage } from "../src/types.js";

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";

function orphanSession(options: { autoResearchEnabled?: boolean; startedAt?: string } = {}): ResearchSession {
  const now = new Date().toISOString();
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id: SESSION_ID,
    title: "Workflow generation orphan test",
    createdAt: now,
    updatedAt: now,
    workspacePath: "C:\\temporary-workspace",
    autoResearchEnabled: options.autoResearchEnabled ?? false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "idea_generation_confirmation",
      ideas: [
        {
          id: "sentinel-idea",
          title: "Canonical state must survive",
        },
      ],
      ideaLedger: [],
      ideaReportPath: "canonical/ideas/idea_report.pdf",
      generationRun: {
        id: RUN_ID,
        kind: "idea_generation",
        status: "running",
        participantModelIds: ["codex-live"],
        chairAiModelId: "codex-live",
        startedAt: options.startedAt ?? now,
        updatedAt: now,
        lastProgressAt: now,
        timeoutSeconds: 1_800,
        summary: "Idea Report [LaTeX phase] is running.",
        issues: [],
      },
    },
    authors: [],
    documents: [],
    messages: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
    activity: [],
    workflowRevision: 1,
  } as ResearchSession;
}

class FakeStorage {
  saveCount = 0;
  activityLogCount = 0;

  constructor(public session: ResearchSession) {}

  async runSessionMutation<T>(_sessionId: string, worker: () => Promise<T>): Promise<T> {
    return worker();
  }

  async getSession(sessionId: string): Promise<ResearchSession> {
    assert.equal(sessionId, this.session.id);
    return this.session;
  }

  async readSession(sessionId: string): Promise<ResearchSession> {
    return this.getSession(sessionId);
  }

  async saveSession(session: ResearchSession): Promise<ResearchSession> {
    this.saveCount += 1;
    this.session = session;
    return session;
  }

  async loadSettings(): Promise<{ workspacePath: string }> {
    return { workspacePath: this.session.workspacePath };
  }

  retitleFromFirstUserMessage(): void {}

  appendMessage(
    session: ResearchSession,
    message: Omit<SessionMessage, "id" | "createdAt">,
  ): SessionMessage {
    const stored = {
      id: `message-${session.messages.length + 1}`,
      createdAt: new Date().toISOString(),
      ...message,
    } as SessionMessage;
    session.messages.push(stored);
    return stored;
  }

  appendActivity(
    session: ResearchSession,
    activity: Omit<ActivityEvent, "id" | "createdAt">,
  ): ActivityEvent {
    const stored = {
      id: `activity-${session.activity.length + 1}`,
      createdAt: new Date().toISOString(),
      ...activity,
    } as ActivityEvent;
    session.activity.unshift(stored);
    return stored;
  }

  logMessageActivity(): void {
    this.activityLogCount += 1;
  }
}

function harness(session = orphanSession()): {
  storage: FakeStorage;
  generationRegistry: WorkflowGenerationRunRuntimeRegistry;
  orchestrator: OrchestratorService;
} {
  const storage = new FakeStorage(session);
  const generationRegistry = new WorkflowGenerationRunRuntimeRegistry();
  const orchestrator = new OrchestratorService(
    storage as unknown as StorageService,
    new ProgramRunRuntimeRegistry(),
    new PaperRunRuntimeRegistry(),
    generationRegistry,
  );
  return { storage, generationRegistry, orchestrator };
}

test("startup immediately reconciles a fresh manual-mode orphan without touching canonical state", async () => {
  const freshStartedAt = new Date(Date.now() - 1_000).toISOString();
  const { storage, orchestrator } = harness(orphanSession({
    autoResearchEnabled: false,
    startedAt: freshStartedAt,
  }));

  const result = await orchestrator.reconcileOrphanedWorkflowGenerationRun(SESSION_ID, {
    trigger: "startup",
  });

  assert.equal(result.reconciled, true);
  assert.equal(result.runId, RUN_ID);
  assert.equal(result.session.workflow.generationRun?.status, "failed");
  assert.equal(result.session.workflow.generationRun?.timeoutSeconds, 1_800);
  assert.match(result.session.workflow.generationRun?.summary ?? "", /runtime owner was lost/i);
  assert.equal(result.session.workflow.stage, "literature_confirmation");
  assert.equal(result.session.autoResearchEnabled, false);
  assert.equal(result.session.workflow.ideaReportPath, "canonical/ideas/idea_report.pdf");
  assert.deepEqual(result.session.workflow.ideas.map((idea) => idea.id), ["sentinel-idea"]);
  assert.equal(result.session.messages.length, 1);
  assert.match(result.session.messages[0]?.content ?? "", /Idea generation Needs Retry/i);
  assert.equal(storage.activityLogCount, 0);
  assert.equal(storage.saveCount, 1);
});

test("startup orphan reconciliation is idempotent across repeated boots", async () => {
  const { storage, orchestrator } = harness();

  const first = await orchestrator.reconcileOrphanedWorkflowGenerationRun(SESSION_ID, {
    trigger: "startup",
  });
  const second = await orchestrator.reconcileOrphanedWorkflowGenerationRun(SESSION_ID, {
    trigger: "startup",
  });

  assert.equal(first.reconciled, true);
  assert.equal(second.reconciled, false);
  assert.equal(storage.saveCount, 1);
  assert.equal(storage.session.messages.length, 1);
  assert.equal(storage.session.workflow.generationRun?.status, "failed");
});

test("startup reconciliation never interrupts a generation run owned by the live registry", async () => {
  const { storage, generationRegistry, orchestrator } = harness();
  const runtime = generationRegistry.start(RUN_ID, SESSION_ID, 60_000);

  const result = await orchestrator.reconcileOrphanedWorkflowGenerationRun(SESSION_ID, {
    trigger: "startup",
  });

  assert.equal(result.reconciled, false);
  assert.equal(storage.saveCount, 0);
  assert.equal(storage.session.workflow.generationRun?.status, "running");
  assert.equal(storage.session.messages.length, 0);
  assert.equal(runtime.signal.aborted, false);
  generationRegistry.release(RUN_ID);
});

test("a live generation-run extension changes runtime control state without changing commit authority", async () => {
  const { storage, generationRegistry, orchestrator } = harness();
  generationRegistry.start(RUN_ID, SESSION_ID, 1_800_000);
  const authorityBeforeExtension = workflowAuthorityCommitToken(storage.session);

  const extended = await orchestrator.extendWorkflowGenerationRun(storage.session, 1_800);

  assert.equal(extended.workflow.generationRun?.timeoutSeconds, 3_600);
  assert.equal(workflowAuthorityCommitToken(extended), authorityBeforeExtension);
  assert.equal(extended.workflow.generationRun?.status, "running");
  generationRegistry.release(RUN_ID);
});

test("shutdown drain deliberately interrupts its active owned run through the same helper", async () => {
  const { storage, generationRegistry, orchestrator } = harness();
  const runtime = generationRegistry.start(RUN_ID, SESSION_ID, 60_000);

  const result = await orchestrator.reconcileOrphanedWorkflowGenerationRun(SESSION_ID, {
    trigger: "shutdown",
    forceActiveRuntime: true,
  });

  assert.equal(result.reconciled, true);
  assert.equal(runtime.signal.aborted, true);
  assert.equal(generationRegistry.get(RUN_ID), null);
  assert.equal(storage.session.workflow.generationRun?.status, "failed");
  assert.match(storage.session.workflow.generationRun?.summary ?? "", /server shut down/i);
  assert.equal(storage.session.messages.length, 1);
});

test("orphan extension reconciles atomically, preserves timeout, and returns the structured conflict", async () => {
  const { storage, orchestrator } = harness();

  await assert.rejects(
    orchestrator.extendWorkflowGenerationRun(storage.session, 1_800),
    (error: unknown) => {
      assert.ok(error instanceof OrphanedWorkflowGenerationRunError);
      assert.equal(error.code, "ORPHANED_WORKFLOW_GENERATION_RUN");
      assert.equal(error.runId, RUN_ID);
      assert.equal(error.session.workflow.generationRun?.status, "failed");
      assert.equal(error.session.workflow.generationRun?.timeoutSeconds, 1_800);
      return true;
    },
  );

  assert.equal(storage.saveCount, 1);
  assert.equal(storage.session.workflow.stage, "literature_confirmation");
  assert.equal(storage.session.messages.length, 1);
});

test("stop remains a recoverable boundary when persisted state has no runtime owner", async () => {
  const { storage, orchestrator } = harness();

  const stopped = await orchestrator.stopWorkflowGenerationRun(storage.session);

  assert.equal(stopped.workflow.generationRun?.status, "stopped");
  assert.equal(stopped.workflow.generationRun?.timeoutSeconds, 1_800);
  assert.equal(stopped.workflow.stage, "literature_confirmation");
  assert.equal(stopped.messages.length, 1);
  assert.equal(storage.saveCount, 1);
});

test("Auto Research Off lets the active generation finish and pauses before downstream continuation", async () => {
  const { storage, generationRegistry, orchestrator } = harness(orphanSession({
    autoResearchEnabled: true,
  }));
  const runtime = generationRegistry.start(RUN_ID, SESSION_ID, 60_000);
  const originalStage = storage.session.workflow.stage;
  const originalSummary = storage.session.workflow.generationRun?.summary;

  const paused = await orchestrator.pauseWorkflowAutomation(storage.session, "codex-live");

  assert.equal(paused.autoResearchEnabled, false);
  assert.equal(paused.workflow.stage, originalStage);
  assert.equal(paused.workflow.generationRun?.status, "running");
  assert.equal(paused.workflow.generationRun?.summary, originalSummary);
  assert.equal(paused.workflow.generationRun?.finishedAt, undefined);
  assert.equal(runtime.signal.aborted, false);
  assert.match(paused.activity[0]?.summary ?? "", /^Auto research disabled\..*finish safely/i);
  assert.match(paused.messages.at(-1)?.content ?? "", /finish the current background stage.*stage boundary/is);

  const completedAt = new Date().toISOString();
  paused.workflow.generationRun!.status = "completed";
  paused.workflow.generationRun!.finishedAt = completedAt;
  paused.workflow.generationRun!.updatedAt = completedAt;
  paused.workflow.stage = "idea_generation_confirmation";
  let downstreamStarts = 0;
  const internal = orchestrator as unknown as {
    continueAutoResearchAfterGenerationRun(
      sessionId: string,
      runId: string,
      kind: "idea_generation",
      models: never[],
      chairAiModelId?: string,
    ): Promise<void>;
    startBackgroundWorkflowGenerationRun(session: ResearchSession): Promise<ResearchSession>;
  };
  internal.startBackgroundWorkflowGenerationRun = async (session) => {
    downstreamStarts += 1;
    return session;
  };

  await internal.continueAutoResearchAfterGenerationRun(
    SESSION_ID,
    RUN_ID,
    "idea_generation",
    [],
    "codex-live",
  );

  assert.equal(downstreamStarts, 0);
  assert.equal(storage.session.autoResearchEnabled, false);
  assert.equal(storage.session.workflow.stage, "idea_generation_confirmation");
  assert.equal(storage.session.workflow.generationRun?.status, "completed");
  assert.match(storage.session.messages.at(-1)?.content ?? "", /Idea Generation Completed/i);
  assert.match(
    storage.session.messages.at(-1)?.content ?? "",
    /reply\s+\\texttt\{continue\}\s+or\s+\\texttt\{1\}/i,
  );
  generationRegistry.release(RUN_ID);
});

test("the chat pause command records the same durable boundary intent without aborting", async () => {
  const { storage, generationRegistry, orchestrator } = harness(orphanSession({
    autoResearchEnabled: true,
  }));
  const runtime = generationRegistry.start(RUN_ID, SESSION_ID, 60_000);
  const model: ModelConfig = {
    id: "codex-live",
    label: "Codex Live",
    provider: "openai-compatible",
    model: "codex-live",
    baseUrl: "http://127.0.0.1:9802/v1",
  };

  const paused = await orchestrator.advanceResearchWorkflow(
    storage.session,
    [model],
    "pause auto research",
    model.id,
  );

  assert.equal(paused.autoResearchEnabled, false);
  assert.equal(paused.workflow.generationRun?.status, "running");
  assert.equal(runtime.signal.aborted, false);
  assert.match(paused.activity[0]?.summary ?? "", /^Auto research disabled\..*finish safely/i);
  assert.match(paused.messages.at(-1)?.content ?? "", /finish the current background stage.*stage boundary/is);
  generationRegistry.release(RUN_ID);
});

test("continue retries failed and stopped source runs without replacing accepted input authority", async () => {
  const model: ModelConfig = {
    id: "codex-live",
    label: "Codex Live",
    provider: "openai-compatible",
    model: "codex-live",
    baseUrl: "http://127.0.0.1:9802/v1",
  };
  for (const status of ["failed", "stopped"] as const) {
    const failed = orphanSession();
    failed.workflow.stage = "topic_input";
    failed.workflow.topicPrompt = "arXiv:2512.01836";
    failed.workflow.topicNotes = [];
    failed.workflow.topicSummary = "Last accepted source summary.";
    failed.workflow.documentSummary = "Last accepted source bundle summary.";
    failed.workflow.topicRevisionCount = 1;
    failed.workflow.generationRun = {
      ...failed.workflow.generationRun!,
      kind: "topic",
      status,
      summary: "Resolved TeX display environment was not closed.",
    };
    failed.documents = [];
    const { storage, orchestrator } = harness(failed);
    let restartedKind = "";
    let revisionCountAtRestart = -1;
    const internal = orchestrator as unknown as {
      startBackgroundWorkflowGenerationRun(
        session: ResearchSession,
        models: ModelConfig[],
        kind: string,
        chairAiModelId?: string,
      ): Promise<ResearchSession>;
    };
    internal.startBackgroundWorkflowGenerationRun = async (target, _models, kind) => {
      restartedKind = kind;
      revisionCountAtRestart = target.workflow.topicRevisionCount ?? -1;
      return target;
    };

    const retried = await orchestrator.advanceResearchWorkflow(
      storage.session,
      [model],
      "continue",
      model.id,
    );

    assert.equal(restartedKind, "topic", status);
    assert.equal(revisionCountAtRestart, 0, status);
    assert.equal(retried.workflow.topicPrompt, "arXiv:2512.01836", status);
    assert.equal(retried.workflow.topicSummary, "Last accepted source summary.", status);
    assert.equal(retried.workflow.documentSummary, "Last accepted source bundle summary.", status);
  }
});

test("resume auto research re-arms a stopped source run before starting it", async () => {
  const stopped = orphanSession();
  stopped.workflow.stage = "topic_input";
  stopped.workflow.topicPrompt = "arXiv:2512.01836";
  stopped.workflow.topicNotes = [];
  stopped.workflow.topicSummary = "Last accepted source summary.";
  stopped.workflow.documentSummary = "Last accepted source bundle summary.";
  stopped.workflow.topicRevisionCount = 1;
  stopped.workflow.generationRun = {
    ...stopped.workflow.generationRun!,
    kind: "topic",
    status: "stopped",
  };
  stopped.documents = [];
  const { storage, orchestrator } = harness(stopped);
  const model: ModelConfig = {
    id: "codex-live",
    label: "Codex Live",
    provider: "openai-compatible",
    model: "codex-live",
    baseUrl: "http://127.0.0.1:9802/v1",
  };
  let restartedKind = "";
  let revisionCountAtRestart = -1;
  let autoResearchAtRestart = false;
  const internal = orchestrator as unknown as {
    startBackgroundWorkflowGenerationRun(
      session: ResearchSession,
      models: ModelConfig[],
      kind: string,
      chairAiModelId?: string,
    ): Promise<ResearchSession>;
  };
  internal.startBackgroundWorkflowGenerationRun = async (target, _models, kind) => {
    restartedKind = kind;
    revisionCountAtRestart = target.workflow.topicRevisionCount ?? -1;
    autoResearchAtRestart = target.autoResearchEnabled;
    return target;
  };

  const resumed = await orchestrator.advanceResearchWorkflow(
    storage.session,
    [model],
    "resume auto research",
    model.id,
  );

  assert.equal(restartedKind, "topic");
  assert.equal(revisionCountAtRestart, 0);
  assert.equal(autoResearchAtRestart, true);
  assert.equal(resumed.workflow.topicPrompt, "arXiv:2512.01836");
});

test("the explicit generation Stop API remains the hard-abort control", async () => {
  const { storage, generationRegistry, orchestrator } = harness(orphanSession({
    autoResearchEnabled: true,
  }));
  const runtime = generationRegistry.start(RUN_ID, SESSION_ID, 60_000);

  const stopped = await orchestrator.stopWorkflowGenerationRun(storage.session);

  assert.equal(runtime.signal.aborted, true);
  assert.equal(stopped.workflow.generationRun?.status, "stopped");
  assert.ok(stopped.workflow.generationRun?.finishedAt);
  assert.equal(stopped.workflow.stage, "literature_confirmation");
});

test("expected run id prevents a stale startup or shutdown callback from touching a replacement", async () => {
  const { storage, orchestrator } = harness();
  storage.session.workflow.generationRun!.id = "33333333-3333-4333-8333-333333333333";

  const result = await orchestrator.reconcileOrphanedWorkflowGenerationRun(SESSION_ID, {
    trigger: "startup",
    expectedRunId: RUN_ID,
  });

  assert.equal(result.reconciled, false);
  assert.equal(storage.saveCount, 0);
  assert.equal(storage.session.workflow.generationRun?.status, "running");
  assert.equal(storage.session.messages.length, 0);
});

test("the HTTP error boundary returns a structured 409 with the reconciled orphan state", async () => {
  const session = orphanSession();
  session.workflow.generationRun!.status = "failed";
  session.workflow.stage = "literature_confirmation";
  const app = express();
  app.post("/extend", (_request, _response, next) => {
    next(new OrphanedWorkflowGenerationRunError(session, RUN_ID));
  });
  app.use(createWorkflowGenerationRunConflictHandler((value) => value));
  app.use((error: Error, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    void _request;
    void _next;
    response.status(500).send(error.message);
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/extend`, { method: "POST" });
    assert.equal(response.status, 409);
    const body = await response.json() as {
      code: string;
      runId: string;
      session: ResearchSession;
    };
    assert.equal(body.code, "ORPHANED_WORKFLOW_GENERATION_RUN");
    assert.equal(body.runId, RUN_ID);
    assert.equal(body.session.workflow.generationRun?.status, "failed");
    assert.equal(body.session.workflow.generationRun?.timeoutSeconds, 1_800);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("production wiring reconciles only inside exclusive startup and keeps the stale callback authority fence", () => {
  const serverIndex = fs.readFileSync(path.resolve("src/index.ts"), "utf8");
  const orchestratorSource = fs.readFileSync(path.resolve("src/services/orchestrator.ts"), "utf8");
  const startupCall = serverIndex.indexOf('reconcilePersistedWorkflowGenerationRuns("startup")');
  const startCall = serverIndex.indexOf("await startupServer.start({");
  const storageInit = serverIndex.indexOf("await storage.init();");

  assert.notEqual(startupCall, -1);
  assert.notEqual(startCall, -1);
  assert.notEqual(storageInit, -1);
  assert.ok(startCall < storageInit && storageInit < startupCall);
  assert.match(serverIndex, /createStartupServer\(\{ requestListener: app, projectRoot: APP_ROOT, releaseContract: BACKEND_RELEASE_CONTRACT \}\)/);
  assert.doesNotMatch(serverIndex, /app\.listen\(/);
  assert.match(serverIndex, /\[startup\] Could not start AutoPhysicist[\s\S]{0,120}process\.exit\(1\)/);
  assert.ok(serverIndex.indexOf('process.on("uncaughtException"') > startupCall);
  assert.ok(serverIndex.indexOf('process.on("unhandledRejection"') > startupCall);
  assert.doesNotMatch(serverIndex, /heartbeatTimer|autoResearchHeartbeatInFlight|AUTO_RESEARCH_HEARTBEAT_MS/);
  assert.equal(serverIndex.slice(0, startCall).includes("setInterval("), false);
  assert.match(serverIndex, /process\.once\("SIGTERM"/);
  assert.match(serverIndex, /process\.once\("SIGINT"/);
  assert.match(serverIndex, /createWorkflowGenerationRunConflictHandler\(prepareSessionResponse\)/);
  assert.match(
    orchestratorSource,
    /latestGenerationRun\.id !== runId \|\|[\s\S]{0,160}latestGenerationRun\.status !== "running"/,
  );
});

test("Source transport receipts and JSON repair counts are telemetry: they never change commit authority", () => {
  // The engine persists a per-call receipt before a Source provider call and bumps the
  // repair counter when it issues the single JSON repair. Both happen while the call is
  // in flight, after the flow captured its authority token, so if either field entered
  // the token the accepted bundle would veto its own commit as "authority changed".
  const before = orphanSession();
  const tokenBefore = workflowAuthorityCommitToken(before);

  const after = structuredClone(before);
  after.workflow.sourceAuthorityResponseReceipts = [
    ...(after.workflow.sourceAuthorityResponseReceipts ?? []),
    {
      callId: "call-primary",
      sourceStage: "source_formula_ledger",
      phase: "primary",
      receiptPath: "autophysicist-output/session/call-inputs/primary/response-receipt.json",
      status: "rejected",
      parseStatus: "passed",
      defectCount: 22,
      updatedAt: new Date().toISOString(),
    },
    {
      callId: "call-repair",
      sourceStage: "source_formula_ledger",
      phase: "json_repair",
      receiptPath: "autophysicist-output/session/call-inputs/repair/response-receipt.json",
      status: "accepted",
      parseStatus: "passed",
      defectCount: 0,
      acceptedArtifactSha256: "0".repeat(64),
      updatedAt: new Date().toISOString(),
    },
  ];
  after.workflow.sourceAuthorityJsonRepairRounds = {
    ...(after.workflow.sourceAuthorityJsonRepairRounds ?? {}),
    source_formula_ledger: (after.workflow.sourceAuthorityJsonRepairRounds?.source_formula_ledger ?? 0) + 1,
  };

  assert.equal(workflowAuthorityCommitToken(after), tokenBefore);
  assert.equal(describeWorkflowAuthorityDrift(before, after), "(no field-level difference found)");

  // The diagnostic and the token must keep excluding the same fields: a genuine
  // authority change is still reported by both.
  const changed = structuredClone(after);
  changed.workflow.topicPrompt = `${changed.workflow.topicPrompt ?? ""} (edited)`;
  assert.notEqual(workflowAuthorityCommitToken(changed), tokenBefore);
  assert.match(describeWorkflowAuthorityDrift(before, changed), /workflow\.topicPrompt/);
});
