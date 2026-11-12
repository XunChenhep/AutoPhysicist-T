import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { OrchestratorService } from "../src/services/orchestrator.js";
import { PaperRunRuntimeRegistry } from "../src/services/paperRunRuntime.js";
import { ProgramRunRuntimeRegistry } from "../src/services/programRunRuntime.js";
import type { StorageService } from "../src/services/storage.js";
import { WorkflowGenerationRunRuntimeRegistry } from "../src/services/workflowGenerationRunRuntime.js";
import type {
  ActivityEvent,
  ModelConfig,
  ResearchSession,
  SessionMessage,
  WorkflowGenerationKind,
} from "../src/types.js";

class FakeStorage {
  constructor(public session: ResearchSession) {}

  async loadSettings(): Promise<{ workspacePath: string }> {
    return { workspacePath: this.session.workspacePath };
  }

  async saveSession(session: ResearchSession): Promise<ResearchSession> {
    this.session = session;
    return session;
  }

  appendMessage(
    session: ResearchSession,
    message: Omit<SessionMessage, "id" | "createdAt">,
  ): SessionMessage {
    const stored = {
      id: "message-" + (session.messages.length + 1),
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
      id: "activity-" + (session.activity.length + 1),
      createdAt: new Date().toISOString(),
      ...activity,
    } as ActivityEvent;
    session.activity.unshift(stored);
    return stored;
  }

  logMessageActivity(): void {}
  retitleFromFirstUserMessage(): void {}
}

function buildSession(workspacePath: string, calculationNeedCheckJsonPath: string): ResearchSession {
  const now = new Date().toISOString();
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id: "program-plan-feedback-rerun-session",
    title: "Program-plan feedback rerun routing",
    createdAt: now,
    updatedAt: now,
    workspacePath,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "program_plan_feedback_choice",
      ideas: [{ id: "idea-1", title: "Idea", summary: "Idea summary" }],
      selectedIdeaId: "idea-1",
      plans: [{ id: "plan-1", title: "Plan" }],
      selectedPlanId: "plan-1",
      derivations: [{ id: "derivation-1", title: "Derivation", rank: 1 }],
      topDerivationId: "derivation-1",
      programPlans: [],
      calculationNeedCheckJsonPath,
      programPlanFeedbackState: "undecided",
      programPlanUserFeedbackNotes: [],
      generationRun: {
        id: "stopped-program-plan-run",
        kind: "program_plan",
        status: "stopped",
        participantModelIds: ["chair"],
        chairAiModelId: "chair",
        startedAt: now,
        updatedAt: now,
        finishedAt: now,
        lastProgressAt: now,
        timeoutSeconds: 1_800,
        summary: "Programming Plan was stopped before an artifact was accepted.",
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

const chairModel = {
  id: "chair",
  label: "Chair",
  provider: "openai-compatible",
  model: "chair",
  baseUrl: "http://127.0.0.1:9/v1",
} as ModelConfig;

for (const control of ["2", "rerun"] as const) {
  test("stopped program-plan feedback " + JSON.stringify(control) + " reruns Calculation-Need when no plan exists", async () => {
    const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-plan-rerun-"));
    const calculationNeedCheckJsonPath = path.join(
      workspacePath,
      "autophysicist-output",
      "program-plan-feedback-rerun-session",
      "calculation-need-check",
      "calculation-need-check.json",
    );
    await fs.mkdir(path.dirname(calculationNeedCheckJsonPath), { recursive: true });
    await fs.writeFile(calculationNeedCheckJsonPath, "{}\n", "utf8");

    try {
      const session = buildSession(workspacePath, calculationNeedCheckJsonPath);
      const storage = new FakeStorage(session);
      const service = new OrchestratorService(
        storage as unknown as StorageService,
        new ProgramRunRuntimeRegistry(),
        new PaperRunRuntimeRegistry(),
        new WorkflowGenerationRunRuntimeRegistry(),
      );
      const startedKinds: WorkflowGenerationKind[] = [];
      const internal = service as unknown as {
        recoverKnownWorkflowArtifactPaths(
          currentSession: ResearchSession,
        ): Promise<boolean>;
        startBackgroundWorkflowGenerationRun(
          currentSession: ResearchSession,
          models: ModelConfig[],
          kind: WorkflowGenerationKind,
        ): Promise<ResearchSession>;
        transitionToProgramPlanWorkflow(
          currentSession: ResearchSession,
          models: ModelConfig[],
        ): Promise<ResearchSession>;
      };
      // This unit test isolates the stopped Programming Plan checkpoint. The
      // intentionally minimal fixture does not carry the complete upstream
      // Target/CEC artifact chain that production recovery now validates.
      internal.recoverKnownWorkflowArtifactPaths = async () => false;
      internal.startBackgroundWorkflowGenerationRun = async (currentSession, _models, kind) => {
        startedKinds.push(kind);
        return storage.saveSession(currentSession);
      };
      internal.transitionToProgramPlanWorkflow = async (currentSession, models) =>
        internal.startBackgroundWorkflowGenerationRun(currentSession, models, "program_plan");

      const result = await service.advanceResearchWorkflow(
        session,
        [chairModel],
        control,
        chairModel.id,
      );

      assert.deepEqual(startedKinds, ["calculation_need_check"]);
      assert.equal(result.workflow.stage, "program_plan_feedback_choice");
      assert.equal(result.workflow.programPlans.length, 0);
      assert.ok(result.workflow.calculationNeedCheckJsonPath);
    } finally {
      await fs.rm(workspacePath, { recursive: true, force: true });
    }
  });
}
