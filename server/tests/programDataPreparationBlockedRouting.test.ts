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
  ResearchDerivationNote,
  ResearchIdea,
  ResearchPlan,
  ResearchRepairPacket,
  ResearchSession,
  SessionMessage,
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
      id: `message-${session.messages.length + 1}`,
      createdAt: "2026-08-24T00:00:00.000Z",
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
      createdAt: "2026-08-24T00:00:00.000Z",
      ...activity,
    } as ActivityEvent;
    session.activity.unshift(stored);
    return stored;
  }

  logMessageActivity(): void {}
  retitleFromFirstUserMessage(): void {}
}

const chairModel = {
  id: "chair",
  label: "Chair",
  provider: "openai-compatible",
  model: "chair",
  baseUrl: "http://127.0.0.1:9/v1",
} as ModelConfig;

function blockedArtifact(route: string): Record<string, unknown> {
  return {
    title: "Program Data Preparation",
    summary: "One load-bearing materialization remains blocked.",
    status: "blocked_needs_upstream_repair",
    blockers: [{ id: "PDP-B1", issue: "Revalidate the exact payload reader." }],
    dataBindingManifest: { materialization_bindings: [{ data_need_id: "D1", status: "blocked" }] },
    codeGenerationHandoff: { upstream_repair_route: route },
  };
}

function buildSession(workspacePath: string): ResearchSession {
  const now = "2026-08-24T00:00:00.000Z";
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id: "pdp-blocked-routing",
    title: "PDP blocked routing",
    createdAt: now,
    updatedAt: now,
    workspacePath,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "program_data_preparation",
      documentSummary: "",
      topicSummary: "",
      topicNotes: [],
      ideas: [{ id: "idea-1", title: "Idea", summary: "Idea summary", rank: 1 }],
      selectedIdeaId: "idea-1",
      plans: [{ id: "plan-1", title: "Plan", summary: "Plan summary", rank: 1 }],
      selectedPlanId: "plan-1",
      derivations: [{ id: "derivation-1", title: "Derivation", rank: 1 }],
      topDerivationId: "derivation-1",
      dataArtifacts: [],
      programPlans: [{ id: "program-plan-1", title: "Program Plan", rank: 1 }],
      topProgramPlanId: "program-plan-1",
      programPlanFeedbackState: "undecided",
      programPlanUserFeedbackNotes: [],
      programs: [],
      programFeedbackState: "undecided",
      programScoringState: "undecided",
      programUserFeedbackNotes: [],
      papers: [],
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

function makeService(session: ResearchSession): {
  service: OrchestratorService;
  storage: FakeStorage;
} {
  const storage = new FakeStorage(session);
  return {
    storage,
    service: new OrchestratorService(
      storage as unknown as StorageService,
      new ProgramRunRuntimeRegistry(),
      new PaperRunRuntimeRegistry(),
      new WorkflowGenerationRunRuntimeRegistry(),
    ),
  };
}

test("blocked Program Data Preparation continue executes its declared upstream route", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-pdp-route-"));
  try {
    const session = buildSession(workspacePath);
    const artifact = blockedArtifact("Data Intake Validation");
    session.workflow.programGenerationUpstreamRepairRoute = "Data Intake Validation";
    session.workflow.programGenerationUpstreamRepairArtifact = artifact;
    const { service, storage } = makeService(session);
    const trace: string[] = [];
    const internal = service as unknown as {
      recoverKnownWorkflowArtifactPaths(currentSession: ResearchSession): Promise<boolean>;
      activateCanonicalRepairPacket(
        currentSession: ResearchSession,
        input: { sourceGateId: string; targetRoute: string },
      ): Promise<ResearchRepairPacket>;
      executeStructuredValidationRepairRoute(
        currentSession: ResearchSession,
        models: ModelConfig[],
        chairId: string,
        routeTarget: string,
        repairContext: string,
      ): Promise<ResearchSession>;
      transitionToProgramWorkflow(currentSession: ResearchSession): Promise<ResearchSession>;
    };
    internal.recoverKnownWorkflowArtifactPaths = async () => false;
    internal.activateCanonicalRepairPacket = async (_currentSession, input) => {
      trace.push(`packet:${input.sourceGateId}->${input.targetRoute}`);
      return {} as ResearchRepairPacket;
    };
    internal.executeStructuredValidationRepairRoute = async (
      currentSession,
      _models,
      _chairId,
      routeTarget,
      repairContext,
    ) => {
      trace.push(`structured:${routeTarget}`);
      assert.match(repairContext, /Complete blocked Program Data Preparation artifactJson/);
      return storage.saveSession(currentSession);
    };
    internal.transitionToProgramWorkflow = async (currentSession) => {
      trace.push("program");
      return storage.saveSession(currentSession);
    };

    await service.advanceResearchWorkflow(session, [chairModel], "1", chairModel.id);

    assert.deepEqual(trace, [
      "packet:program_data_preparation->Data Intake Validation",
      "structured:Data Intake Validation",
    ]);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("a same-stage blocked route reruns Program Data Preparation and never starts code", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-pdp-self-route-"));
  try {
    const session = buildSession(workspacePath);
    session.workflow.programGenerationUpstreamRepairRoute = "Program Data Preparation";
    session.workflow.programGenerationUpstreamRepairArtifact = blockedArtifact("Program Data Preparation");
    const { service, storage } = makeService(session);
    const trace: string[] = [];
    const internal = service as unknown as {
      recoverKnownWorkflowArtifactPaths(currentSession: ResearchSession): Promise<boolean>;
      applyProgramDataPreparation(currentSession: ResearchSession): Promise<ResearchSession>;
      executeStructuredValidationRepairRoute(currentSession: ResearchSession): Promise<ResearchSession>;
      transitionToProgramWorkflow(currentSession: ResearchSession): Promise<ResearchSession>;
    };
    internal.recoverKnownWorkflowArtifactPaths = async () => false;
    internal.applyProgramDataPreparation = async (currentSession) => {
      trace.push("program-data-preparation");
      return storage.saveSession(currentSession);
    };
    internal.executeStructuredValidationRepairRoute = async (currentSession) => {
      trace.push("structured");
      return storage.saveSession(currentSession);
    };
    internal.transitionToProgramWorkflow = async (currentSession) => {
      trace.push("program");
      return storage.saveSession(currentSession);
    };

    await service.advanceResearchWorkflow(session, [chairModel], "continue", chairModel.id);

    assert.deepEqual(trace, ["program-data-preparation"]);
    assert.equal(session.workflow.programGenerationUpstreamRepairRoute, "Program Data Preparation");
    assert.match(session.workflow.scientificRepairContext ?? "", /blocked Code Generation/);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("Code Generation transition re-reads a blocked preparation and clears stale downstream state", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-pdp-transition-"));
  try {
    const session = buildSession(workspacePath);
    const artifactPath = path.join(workspacePath, "program-data-preparation.json");
    await fs.writeFile(
      artifactPath,
      `${JSON.stringify(blockedArtifact("Data Intake Validation"), null, 2)}\n`,
      "utf8",
    );
    session.workflow.programDataPreparationJsonPath = artifactPath;
    session.workflow.programDataPreparationMarkdownPath = path.join(workspacePath, "program-data-preparation.tex");
    session.workflow.programDataBindingManifestPath = path.join(workspacePath, "data-binding-manifest.json");
    session.workflow.programs = [{ id: "stale-program", title: "Stale program", rank: 1 }];
    session.workflow.topProgramId = "stale-program";
    session.workflow.programRun = { programId: "stale-program", status: "completed" } as ResearchSession["workflow"]["programRun"];
    session.workflow.finalReportJsonPath = path.join(workspacePath, "stale-final-report.json");

    const { service } = makeService(session);
    const internal = service as unknown as {
      transitionToProgramWorkflow(
        currentSession: ResearchSession,
        models: ModelConfig[],
        idea: ResearchIdea,
        plan: ResearchPlan,
        derivation: ResearchDerivationNote,
        chairId: string,
      ): Promise<ResearchSession>;
    };
    const result = await internal.transitionToProgramWorkflow(
      session,
      [chairModel],
      session.workflow.ideas[0] as ResearchIdea,
      session.workflow.plans[0] as ResearchPlan,
      session.workflow.derivations[0] as ResearchDerivationNote,
      chairModel.id,
    );

    assert.equal(result.workflow.stage, "program_data_preparation");
    assert.equal(result.workflow.programGenerationUpstreamRepairRoute, "Data Intake Validation");
    assert.equal(result.workflow.programDataPreparationJsonPath, artifactPath);
    assert.deepEqual(result.workflow.programs, []);
    assert.equal(result.workflow.programRun, undefined);
    assert.equal(result.workflow.finalReportJsonPath, undefined);
    assert.match(result.messages.at(-1)?.content ?? "", /Program Data Preparation Blocked/);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});
