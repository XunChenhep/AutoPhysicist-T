import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  buildResearchIdeaSemanticSignature,
  buildResearchTargetNoveltySignature,
  buildResearchTargetScientificIdentityHash,
  OrchestratorService,
} from "../src/services/orchestrator.js";
import { PaperRunRuntimeRegistry } from "../src/services/paperRunRuntime.js";
import { ProgramRunRuntimeRegistry } from "../src/services/programRunRuntime.js";
import type { StorageService } from "../src/services/storage.js";
import { WorkflowGenerationRunRuntimeRegistry } from "../src/services/workflowGenerationRunRuntime.js";
import type {
  ActivityEvent,
  ModelConfig,
  ResearchIdea,
  ResearchSession,
  ResearchWorkflowStage,
  SessionMessage,
  WorkflowGenerationKind,
} from "../src/types.js";

class FakeStorage {
  constructor(public session: ResearchSession) {}

  async loadSettings(): Promise<{ workspacePath: string }> {
    return { workspacePath: this.session.workspacePath };
  }

  async listSessions(): Promise<ResearchSession[]> {
    return [this.session];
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
      createdAt: "2026-01-01T00:00:00.000Z",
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
      createdAt: "2026-01-01T00:00:00.000Z",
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

function buildSession(stage: ResearchWorkflowStage): ResearchSession {
  const now = "2026-01-01T00:00:00.000Z";
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id: `operator-rerun-${stage}`,
    title: "Operator rerun dispatcher",
    createdAt: now,
    updatedAt: now,
    workspacePath: process.cwd(),
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage,
      ideas: [{ id: "idea-1", title: "Idea", summary: "Idea summary", rank: 1 }],
      ideaLedger: [],
      topIdeaIds: ["idea-1"],
      rejectedIdeaIds: [],
      selectedIdeaId: "idea-1",
      plans: [{ id: "plan-1", title: "Plan", summary: "Plan summary", rank: 1 }],
      topPlanIds: ["plan-1"],
      selectedPlanId: "plan-1",
      derivations: [{ id: "derivation-1", title: "Derivation", rank: 1 }],
      topDerivationId: "derivation-1",
      derivationFeedbackState: "undecided",
      derivationUserFeedbackNotes: [],
      programPlans: [{ id: "program-plan-1", title: "Program Plan", rank: 1 }],
      topProgramPlanId: "program-plan-1",
      programPlanFeedbackState: "undecided",
      programPlanUserFeedbackNotes: [],
      programs: [{ id: "program-1", title: "Program", rank: 1 }],
      topProgramId: "program-1",
      rejectedProgramIds: [],
      programFeedbackState: "undecided",
      programScoringState: "undecided",
      programUserFeedbackNotes: ["old feedback"],
      programDataPreparationPath: "program-data-preparation.pdf",
      programDataPreparationMarkdownPath: "program-data-preparation.tex",
      programDataPreparationJsonPath: "program-data-preparation.json",
      programDataBindingManifestPath: "data-binding-manifest.json",
      dataArtifacts: [],
      papers: [],
      messages: [],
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

interface RerunHarnessResult {
  trace: string[];
  generationTargets: Array<string | undefined>;
  session: ResearchSession;
}

async function runRerun(
  stage: ResearchWorkflowStage,
  control: string,
  mutate?: (session: ResearchSession) => void,
  transport: "chat" | "control" = "chat",
): Promise<RerunHarnessResult> {
  const session = buildSession(stage);
  mutate?.(session);
  const storage = new FakeStorage(session);
  const service = new OrchestratorService(
    storage as unknown as StorageService,
    new ProgramRunRuntimeRegistry(),
    new PaperRunRuntimeRegistry(),
    new WorkflowGenerationRunRuntimeRegistry(),
  );
  const trace: string[] = [];
  const generationTargets: Array<string | undefined> = [];
  const internal = service as unknown as {
    recoverKnownWorkflowArtifactPaths(currentSession: ResearchSession): Promise<boolean>;
    startBackgroundWorkflowGenerationRun(
      currentSession: ResearchSession,
      models: ModelConfig[],
      kind: WorkflowGenerationKind,
      chairAiModelId?: string,
      selectedIdeaId?: string,
    ): Promise<ResearchSession>;
    transitionToPlanWorkflow(currentSession: ResearchSession): Promise<ResearchSession>;
    transitionToDerivationWorkflow(
      currentSession: ResearchSession,
      models: ModelConfig[],
      idea: unknown,
      plan: unknown,
      chairAiModelId?: string,
      options?: { forceFreshCheckpoints?: boolean },
    ): Promise<ResearchSession>;
    transitionToProgramPlanWorkflow(currentSession: ResearchSession): Promise<ResearchSession>;
    applyProgramDataPreparation(currentSession: ResearchSession): Promise<ResearchSession>;
    transitionToProgramWorkflow(currentSession: ResearchSession): Promise<ResearchSession>;
  };
  internal.recoverKnownWorkflowArtifactPaths = async () => false;
  internal.startBackgroundWorkflowGenerationRun = async (
    currentSession,
    _models,
    kind,
    _chairAiModelId,
    selectedIdeaId,
  ) => {
    trace.push(`generation:${kind}`);
    generationTargets.push(selectedIdeaId);
    return storage.saveSession(currentSession);
  };
  internal.transitionToPlanWorkflow = async (currentSession) => {
    trace.push("plan");
    return storage.saveSession(currentSession);
  };
  internal.transitionToDerivationWorkflow = async (
    currentSession,
    _models,
    _idea,
    _plan,
    _chairAiModelId,
    options,
  ) => {
    trace.push(`derivation:fresh=${String(options?.forceFreshCheckpoints === true)}`);
    return storage.saveSession(currentSession);
  };
  internal.transitionToProgramPlanWorkflow = async (currentSession) => {
    trace.push("program-plan");
    return storage.saveSession(currentSession);
  };
  internal.applyProgramDataPreparation = async (currentSession) => {
    trace.push("program-data-preparation");
    return storage.saveSession(currentSession);
  };
  internal.transitionToProgramWorkflow = async (currentSession) => {
    trace.push("program");
    return storage.saveSession(currentSession);
  };

  const result = transport === "control"
    ? await service.rerunWorkflowStageForOperator(
        session,
        [chairModel],
        chairModel.id,
      )
    : await service.advanceResearchWorkflow(
        session,
        [chairModel],
        control,
        chairModel.id,
      );
  return { trace, generationTargets, session: result };
}

function attachCommittedSingleTarget(session: ResearchSession): ResearchIdea {
  const selected: ResearchIdea = {
    ...session.workflow.ideas[0],
    proposerModelId: "chair",
    proposerLabel: "Chair",
    proposerType: "ai",
    motivation: "A journal-level motivation.",
    firstStep: "Run the contracted theorem check.",
    risks: "The theorem may require a bounded scope.",
    requiredSourceData: "The accepted source authority.",
    optionalData: "No optional data are required.",
    dataSufficiency: "conditional_source_theory",
    scientificTargetIdentityProjection: {
      schemaVersion: "scientificTargetIdentityProjection_v1",
      physicalSystem: "A fixed physical system",
      regime: "A fixed target regime",
      researchQuestion: "Does the contracted integrability condition hold?",
      primaryObservableOrEstimand: "The integrability residual",
      noveltyDeltaOverSource: "A necessary-and-sufficient functional criterion",
      allowedClaims: ["A bounded functional criterion"],
      forbiddenClaims: ["Universal phenomenological validity"],
      centralDeliverable: "A checked functional theorem",
      minimalPublishableProject: "The theorem and one certified case study",
      journalTargetClass: "specialized_article",
      loadBearingScientificInterpretation: {
        feasibilityVerdict: "plausible",
        rationale: "All theorem inputs are present in the accepted source authority.",
        criticalDependencies: [{
          description: "The accepted source equations",
          authorityStatus: "available_in_source",
          evidenceRoute: "Source Formula Ledger",
          failureConsequence: "The theorem cannot be certified.",
        }],
      },
    },
    loadBearingFeasibility: {
      centralDeliverable: "A checked functional theorem",
      dependencies: [{
        id: "LB-1",
        description: "The accepted source equations",
        role: "load-bearing theory input",
        authorityStatus: "available_in_source",
        evidenceRoute: "Source Formula Ledger",
        failureConsequence: "The theorem cannot be certified.",
      }],
      verdict: "plausible",
      rationale: "All theorem inputs are present in the accepted source authority.",
      journalLevelFallback: "Publish the bounded criterion without broader claims.",
      retargetTrigger: "Retarget only if the source equations fail authority validation.",
    },
    references: [],
    aiScores: [],
    aggregateScore: { novelty: 0, feasibility: 0, researchValue: 0, total: 0 },
  };
  session.workflow.ideas = [selected];
  session.workflow.topIdeaIds = [selected.id];
  session.workflow.rejectedIdeaIds = [];
  session.workflow.selectedIdeaId = selected.id;
  session.workflow.ideaLedger = [{
    id: "ledger-idea-1",
    ideaId: selected.id,
    title: selected.title,
    explanation: "Bounded novelty screening passed.",
    status: "prior_art_passed",
    createdAt: "2026-01-01T00:00:00.000Z",
  }];
  session.workflow.ideaSelectionContract = {
    schemaVersion: "autophysicist-idea-selection-v2",
    selectionMode: "single",
    selectedIdeaId: selected.id,
    selectedIdeaTitle: selected.title,
    constituentIdeaIds: [selected.id],
    constituents: [{
      ideaId: selected.id,
      ideaTitle: selected.title,
      ideaSemanticSignature: buildResearchIdeaSemanticSignature(selected),
      contribution: "The complete central theorem target.",
      noveltyStatus: "provisionally_novel",
      standaloneRecommendation: "advance",
      synthesisEligibility: "constituent_eligible",
      evidenceAnchorIdentifiers: ["arxiv:2512.01836"],
      riskAdvisories: [],
      prohibitedOverclaims: [],
      unresolvedObligations: [],
      remainingRisk: "Full-text overlap remains a downstream limitation.",
    }],
    synergyIncrement: "No synthesis increment is needed for a single target.",
    loadBearingIntegrationMechanism: "",
    minimalSufficiencyRationale: "One target is sufficient.",
    antiBundlingRationale: "No unrelated idea is bundled.",
    journalLevelPotential: "journal_candidate",
    consolidatedNoveltyBoundary: "The bounded theorem claim only.",
    requiresConsolidatedNoveltyRecheck: false,
    selectionRationale: "The target independently meets the journal-candidate threshold.",
  };
  return selected;
}

function attachAcceptedTargetCheckpoint(session: ResearchSession): ResearchIdea {
  const selected = attachCommittedSingleTarget(session);
  session.workflow.researchTargetContractPath = "research-target-contract.pdf";
  session.workflow.researchTargetContractMarkdownPath = "research-target-contract.tex";
  session.workflow.researchTargetContractJsonPath = "research-target-contract.json";
  session.workflow.activeResearchTargetTitle = "Accepted theorem target";
  session.workflow.activeResearchTargetSummary = "The exact accepted Research Contract target.";
  session.workflow.activeResearchTargetSignature = `researchTargetSignature_v1:${"a".repeat(64)}`;
  session.workflow.researchTargetAcceptanceId = "target-acceptance-1";
  return selected;
}

const stageCases: Array<{
  name: string;
  stage: ResearchWorkflowStage;
  expectedTrace: string[];
  verify?: (session: ResearchSession) => void;
}> = [
  {
    name: "legacy selected-idea pointer without accepted Target authority",
    stage: "idea_selected",
    expectedTrace: ["generation:idea_generation"],
    verify: (session) => {
      assert.equal(session.workflow.selectedIdeaId, undefined);
      assert.deepEqual(session.workflow.ideas, []);
      assert.deepEqual(session.workflow.plans, []);
    },
  },
  {
    name: "Data Contract",
    stage: "data_contract",
    expectedTrace: ["generation:data_contract"],
  },
  {
    name: "Data Auto Acquisition",
    stage: "data_auto_acquisition",
    expectedTrace: ["generation:data_auto_acquisition"],
  },
  {
    name: "selected Derivation Plan",
    stage: "plan_selected",
    expectedTrace: ["derivation:fresh=true"],
  },
  {
    name: "Derivation feedback",
    stage: "derivation_feedback_choice",
    expectedTrace: ["derivation:fresh=true"],
    verify: (session) => assert.equal(session.workflow.derivationFeedbackState, "included"),
  },
  {
    name: "Programming Plan feedback",
    stage: "program_plan_feedback_choice",
    expectedTrace: ["program-plan"],
    verify: (session) => {
      assert.deepEqual(session.workflow.programPlans, []);
      assert.deepEqual(session.workflow.programs, []);
    },
  },
  {
    name: "Program Data Preparation",
    stage: "program_data_preparation",
    expectedTrace: ["program-data-preparation"],
  },
  {
    name: "Code Generation feedback/scoring",
    stage: "program_scoring_choice",
    expectedTrace: ["program"],
    verify: (session) => {
      assert.equal(session.workflow.programDataPreparationJsonPath, "program-data-preparation.json");
      assert.match(session.workflow.programUserFeedbackNotes[0] ?? "", /Explicit full Code Generation rerun/);
    },
  },
];

for (const stageCase of stageCases) {
  test(`${stageCase.name}: every rerun alias uses the same operator-stage route`, async () => {
    for (const control of ["2", "rerun", "run again", "重跑"] as const) {
      const result = await runRerun(stageCase.stage, control);
      assert.deepEqual(result.trace, stageCase.expectedTrace, control);
      stageCase.verify?.(result.session);
    }
  });
}

test("plan-selected rerun preserves Derivation Review recovery for every alias", async () => {
  for (const control of ["2", "rerun", "run again", "重跑"] as const) {
    const result = await runRerun("plan_selected", control, (session) => {
      session.workflow.derivationReviewJsonPath = "derivation-review.json";
    });
    assert.deepEqual(result.trace, ["generation:derivation_review"]);
  }
});

test("chat rerun aliases after a stopped target Novelty Context Check preserve the committed target", async () => {
  const targetPaths = {
    pdf: "research-target-contract.pdf",
    tex: "research-target-contract.tex",
    json: "research-target-contract.json",
  };
  for (const control of ["rerun", "2"] as const) {
    const result = await runRerun("idea_selected", control, (session) => {
      const selected = attachAcceptedTargetCheckpoint(session);
      session.workflow.activeResearchTargetTitle = "Refined theorem target";
      session.workflow.activeResearchTargetSummary = "The immutable Research Contract target definition.";
      session.workflow.researchTargetContractPath = targetPaths.pdf;
      session.workflow.researchTargetContractMarkdownPath = targetPaths.tex;
      session.workflow.researchTargetContractJsonPath = targetPaths.json;
      session.workflow.researchTargetNoveltyCheckRequired = true;
      session.workflow.researchTargetNoveltyRepairRequired = true;
      session.workflow.researchTargetNoveltyCheckedSignature = "stale-incomplete-signature";
      session.workflow.generationRun = {
        id: `stopped-target-novelty-run-${control}`,
        kind: "idea_check",
        status: "stopped",
        participantModelIds: ["chair"],
        chairAiModelId: "chair",
        startedAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:01:00.000Z",
        finishedAt: "2026-01-01T00:01:00.000Z",
      };
      assert.equal(session.workflow.selectedIdeaId, selected.id);
    });

    assert.deepEqual(result.trace, ["generation:idea_check"], control);
    assert.deepEqual(result.generationTargets, ["idea-1"], control);
    assert.equal(result.session.workflow.selectedIdeaId, "idea-1", control);
    assert.equal(result.session.workflow.ideas.length, 1, control);
    assert.equal(result.session.workflow.ideaSelectionContract?.selectedIdeaId, "idea-1", control);
    assert.equal(result.session.workflow.activeResearchTargetTitle, "Refined theorem target", control);
    assert.equal(result.session.workflow.activeResearchTargetSummary, "The immutable Research Contract target definition.", control);
    assert.equal(result.session.workflow.researchTargetContractPath, targetPaths.pdf, control);
    assert.equal(result.session.workflow.researchTargetContractMarkdownPath, targetPaths.tex, control);
    assert.equal(result.session.workflow.researchTargetContractJsonPath, targetPaths.json, control);
    assert.equal(result.session.workflow.researchTargetNoveltyCheckRequired, true, control);
    assert.equal(result.session.workflow.researchTargetNoveltyRepairRequired, false, control);
    assert.equal(result.session.workflow.researchTargetNoveltyCheckedSignature, undefined, control);
  }
});

test("workflow control retry_stage uses the operator dispatcher for a failed target recheck", async () => {
  const result = await runRerun("idea_selected", "retry_stage", (session) => {
    attachAcceptedTargetCheckpoint(session);
    session.workflow.researchTargetContractPath = "research-target-contract.pdf";
    session.workflow.researchTargetContractMarkdownPath = "research-target-contract.tex";
    session.workflow.researchTargetContractJsonPath = "research-target-contract.json";
    session.workflow.researchTargetNoveltyCheckRequired = true;
    session.workflow.generationRun = {
      id: "failed-target-novelty-run-control",
      kind: "idea_check",
      status: "failed",
      participantModelIds: ["chair"],
      chairAiModelId: "chair",
      startedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:01:00.000Z",
      finishedAt: "2026-01-01T00:01:00.000Z",
    };
  }, "control");

  assert.deepEqual(result.trace, ["generation:idea_check"]);
  assert.deepEqual(result.generationTargets, ["idea-1"]);
  assert.equal(result.session.workflow.selectedIdeaId, "idea-1");
  assert.equal(result.session.workflow.researchTargetContractJsonPath, "research-target-contract.json");

  const indexSource = fs.readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
  // Preserve the inherited dispatcher unit contract, but it is not a v4 HTTP capability.
  assert.doesNotMatch(indexSource, /app\.post\("\/api\/sessions\/:id\/workflow\/control"/);
  assert.doesNotMatch(indexSource, /if \(action === "retry_stage"\)/);
  assert.match(indexSource, /app\.use\("\/api", enforceV4RuntimeApiSurface\)/);
});

test("plain rerun at an accepted Target rebuilds Target Definition and preserves the candidate board", async () => {
  const cases = [
    { control: "rerun", transport: "chat" as const },
    { control: "2", transport: "chat" as const },
    { control: "run again", transport: "chat" as const },
    { control: "重跑", transport: "chat" as const },
    { control: "retry_stage", transport: "control" as const },
  ];
  for (const noveltyPending of [false, true]) {
    for (const { control, transport } of cases) {
      const result = await runRerun(
        "idea_selected",
        control,
        (session) => {
          attachAcceptedTargetCheckpoint(session);
          session.workflow.researchTargetNoveltyCheckRequired = noveltyPending;
          session.workflow.generationRun = undefined;
        },
        transport,
      );

      assert.deepEqual(result.trace, ["generation:research_target_contract"], `${control}/${noveltyPending}`);
      assert.deepEqual(result.generationTargets, ["idea-1"], `${control}/${noveltyPending}`);
      assert.equal(result.session.workflow.selectedIdeaId, "idea-1", control);
      assert.equal(result.session.workflow.ideas.length, 1, control);
      assert.equal(result.session.workflow.ideaSelectionContract?.selectedIdeaId, "idea-1", control);
      assert.equal(result.session.workflow.researchTargetAcceptanceId, "target-acceptance-1", control);
      assert.equal(result.session.workflow.researchTargetContractJsonPath, "research-target-contract.json", control);
    }
  }
});

test("explicit novelty rerun at an accepted Target rechecks Novelty without rebuilding Target", async () => {
  for (const control of ["rerun novelty context check", "重新查新"] as const) {
    const result = await runRerun("idea_selected", control, (session) => {
      attachAcceptedTargetCheckpoint(session);
      // The command itself, not a pre-existing pending bit, must opt into NVC.
      session.workflow.researchTargetNoveltyCheckRequired = false;
      session.workflow.generationRun = undefined;
    });
    assert.deepEqual(result.trace, ["generation:idea_check"], control);
    assert.deepEqual(result.generationTargets, ["idea-1"], control);
    assert.equal(result.session.workflow.selectedIdeaId, "idea-1", control);
    assert.equal(result.session.workflow.researchTargetAcceptanceId, "target-acceptance-1", control);
    assert.equal(result.session.workflow.researchTargetContractJsonPath, "research-target-contract.json", control);
    assert.equal(result.session.workflow.researchTargetNoveltyCheckRequired, true, control);
  }
});

test("a requested target-novelty repair rebuilds Target Definition without clearing selection", async () => {
  const result = await runRerun("idea_selected", "rerun", (session) => {
    attachAcceptedTargetCheckpoint(session);
    session.workflow.researchTargetNoveltyRepairRequired = true;
    session.workflow.generationRun = undefined;
  });
  assert.deepEqual(result.trace, ["generation:research_target_contract"]);
  assert.deepEqual(result.generationTargets, ["idea-1"]);
  assert.equal(result.session.workflow.selectedIdeaId, "idea-1");
  assert.equal(result.session.workflow.ideas.length, 1);
});

test("target-Novelty recovery rejects the old candidate-board artifact and keeps the checkpoint inert", async () => {
  const workspacePath = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "target-novelty-recovery-fence-"),
  );
  try {
    const session = buildSession("idea_selected");
    session.workspacePath = workspacePath;
    const selected = attachCommittedSingleTarget(session);
    const outputRoot = path.join(
      workspacePath,
      "autophysicist-output",
      session.id,
    );
    const targetDirectory = path.join(outputRoot, "research-target-contract");
    const noveltyDirectory = path.join(outputRoot, "novelty-context-check");
    const searchDirectory = path.join(outputRoot, "idea-novelty-search");
    await Promise.all([
      fs.promises.mkdir(targetDirectory, { recursive: true }),
      fs.promises.mkdir(noveltyDirectory, { recursive: true }),
      fs.promises.mkdir(searchDirectory, { recursive: true }),
    ]);
    const selectedProjection = selected.scientificTargetIdentityProjection!;
    const targetRecord: Record<string, unknown> = {
      selectedIdeaId: selected.id,
      selectedIdeaTitle: selected.title,
      projectTitle: "Refined theorem target",
      physicalSystem: selectedProjection.physicalSystem,
      regime: selectedProjection.regime,
      researchQuestion: selectedProjection.researchQuestion,
      primaryObservableOrEstimand: selectedProjection.primaryObservableOrEstimand,
      noveltyDeltaOverSource: selectedProjection.noveltyDeltaOverSource,
      allowedClaims: selectedProjection.allowedClaims,
      forbiddenClaims: selectedProjection.forbiddenClaims,
      mainDeliverable: selectedProjection.centralDeliverable,
      minimalPublishableProject: selectedProjection.minimalPublishableProject,
      journalTargetClass: selectedProjection.journalTargetClass,
      loadBearingFeasibilityVerdict:
        selectedProjection.loadBearingScientificInterpretation.feasibilityVerdict,
      loadBearingFeasibilityRationale:
        selectedProjection.loadBearingScientificInterpretation.rationale,
      minimumPublishableDependencyGraph: {
        nodes: [
          {
            id: "LB1",
            kind: "source_authority",
            description:
              selectedProjection.loadBearingScientificInterpretation.criticalDependencies[0].description,
            currentStatus: "available",
            authorityStatus:
              selectedProjection.loadBearingScientificInterpretation.criticalDependencies[0].authorityStatus,
            authorityOrEvidenceRoute:
              selectedProjection.loadBearingScientificInterpretation.criticalDependencies[0].evidenceRoute,
            failureConsequence:
              selectedProjection.loadBearingScientificInterpretation.criticalDependencies[0].failureConsequence,
          },
          {
            id: "D1",
            kind: "deliverable",
            description: selectedProjection.centralDeliverable,
            currentStatus: "planned",
            authorityStatus: "requires_new_derivation",
            authorityOrEvidenceRoute: "Complete the contracted theorem check.",
            failureConsequence: "The target is not complete.",
          },
        ],
        edges: [{ from: "LB1", to: "D1", relation: "required_for" }],
        criticalPath: ["LB1", "D1"],
        unresolvedCriticalNodes: [],
      },
    };
    const targetScientificIdentityHash =
      buildResearchTargetScientificIdentityHash(targetRecord);
    targetRecord.scientificTargetIdentityHash = targetScientificIdentityHash;
    const targetSignature = buildResearchTargetNoveltySignature(
      targetRecord,
      session.workflow.ideaSelectionContract,
    );
    targetRecord.researchTargetSignature = targetSignature;
    const targetJsonPath = path.join(targetDirectory, "research_target_contract.json");
    const targetTexPath = path.join(targetDirectory, "research_target_contract.tex");
    const targetPdfPath = path.join(targetDirectory, "research-target-contract.pdf");
    await Promise.all([
      fs.promises.writeFile(targetJsonPath, JSON.stringify(targetRecord), "utf8"),
      fs.promises.writeFile(targetTexPath, "\\section*{Research Target}", "utf8"),
      fs.promises.writeFile(targetPdfPath, "target-pdf", "utf8"),
      fs.promises.writeFile(
        path.join(noveltyDirectory, "novelty_context_check.json"),
        JSON.stringify({
          status: "complete",
          coverage: {
            ideaIdsReviewed: [selected.id],
            ideaTitlesReviewed: [selected.title],
          },
          ideaAssessments: [{
            ideaId: selected.id,
            ideaTitle: selected.title,
            standaloneRecommendation: "advance",
            synthesisEligibility: "constituent_eligible",
            recommendation: "advance",
          }],
          recommendedIdeaId: selected.id,
          recommendedIdeaTitle: selected.title,
          repairRoute: "Idea Generation",
        }),
        "utf8",
      ),
      fs.promises.writeFile(
        path.join(noveltyDirectory, "novelty_context_check.tex"),
        "\\section*{Candidate Novelty Context Check}",
        "utf8",
      ),
      fs.promises.writeFile(
        path.join(noveltyDirectory, "novelty_context_check.pdf"),
        "candidate-novelty-pdf",
        "utf8",
      ),
      fs.promises.writeFile(
        path.join(searchDirectory, "search-plan.json"),
        JSON.stringify({ noveltyAuthorityKind: "idea_generation_board" }),
        "utf8",
      ),
      fs.promises.writeFile(
        path.join(searchDirectory, "retrieval-manifest.json"),
        JSON.stringify({ noveltyAuthorityKind: "idea_generation_board" }),
        "utf8",
      ),
    ]);
    session.workflow.researchTargetContractJsonPath = path.relative(workspacePath, targetJsonPath);
    session.workflow.researchTargetContractMarkdownPath = path.relative(workspacePath, targetTexPath);
    session.workflow.researchTargetContractPath = path.relative(workspacePath, targetPdfPath);
    session.workflow.activeResearchTargetTitle = "Refined theorem target";
    session.workflow.activeResearchTargetSummary = "The exact committed target identity.";
    session.workflow.activeResearchTargetScientificIdentityHash = targetScientificIdentityHash;
    session.workflow.activeResearchTargetSignature = targetSignature;
    session.workflow.researchTargetAcceptanceId =
      "researchTargetAcceptance_v1:target-novelty-recovery-fixture";
    session.workflow.validationGateTargetSignature = createHash("sha256")
      .update(`${selected.id}\n${JSON.stringify(targetRecord)}`)
      .digest("hex");
    session.workflow.researchTargetNoveltyCheckRequired = true;
    session.workflow.researchTargetNoveltyRepairRequired = false;
    session.workflow.topicPrompt = "";
    session.workflow.topicNotes = [];
    session.workflow.topicSummary = "Accepted source topic";
    session.workflow.documentSummary = "Accepted source summary";
    session.workflow.noveltyContextCheckJsonPath = undefined;
    session.workflow.noveltyContextCheckMarkdownPath = undefined;
    session.workflow.noveltyContextCheckPath = undefined;
    session.workflow.ideaReportPath = "accepted-idea-report.pdf";
    session.documents = [{
      id: "source-document",
      name: "source.tex",
      mimeType: "text/x-tex",
      fileType: "source",
      uploadedAt: "2026-01-01T00:00:00.000Z",
      pageCount: 1,
      charCount: 1,
      pdfPath: "source.pdf",
      textPath: "source.txt",
      excerpt: "source",
    }];

    const storage = new FakeStorage(session);
    const service = new OrchestratorService(
      storage as unknown as StorageService,
      new ProgramRunRuntimeRegistry(),
      new PaperRunRuntimeRegistry(),
      new WorkflowGenerationRunRuntimeRegistry(),
    );
    const internal = service as unknown as {
      recoverKnownWorkflowArtifactPaths(currentSession: ResearchSession): Promise<boolean>;
      startBackgroundWorkflowGenerationRun(
        currentSession: ResearchSession,
        models: ModelConfig[],
        kind: WorkflowGenerationKind,
        chairAiModelId?: string,
        selectedIdeaId?: string,
      ): Promise<ResearchSession>;
    };
    let startedKind: WorkflowGenerationKind | undefined;
    let generationTarget: string | undefined;
    internal.startBackgroundWorkflowGenerationRun = async (
      currentSession,
      _models,
      kind,
      _chairAiModelId,
      selectedIdeaId,
    ) => {
      startedKind = kind;
      generationTarget = selectedIdeaId;
      return storage.saveSession(currentSession);
    };

    await internal.recoverKnownWorkflowArtifactPaths(session);
    assert.equal(session.workflow.noveltyContextCheckJsonPath, undefined);
    assert.equal(session.workflow.noveltyContextCheckMarkdownPath, undefined);
    assert.equal(session.workflow.noveltyContextCheckPath, undefined);

    await service.advanceResearchWorkflow(
      session,
      [chairModel],
      "please move somehow",
      chairModel.id,
    );
    assert.equal(startedKind, undefined);
    assert.equal(session.workflow.stage, "idea_selected");
    const checkpointMessage = [...session.messages]
      .reverse()
      .find((message) => message.role === "assistant")?.content ?? "";
    assert.match(checkpointMessage, /Input Not Recognized At This Checkpoint/);
    assert.doesNotMatch(checkpointMessage, /Research Contract Scope Drafted/);

    await service.advanceResearchWorkflow(
      session,
      [chairModel],
      "continue",
      chairModel.id,
    );
    assert.equal(startedKind, "idea_check");
    assert.equal(generationTarget, selected.id);
    assert.equal(session.workflow.noveltyContextCheckJsonPath, undefined);
    assert.equal(session.workflow.noveltyContextCheckMarkdownPath, undefined);
    assert.equal(session.workflow.noveltyContextCheckPath, undefined);

    session.workflow.stage = "idea_check_confirmation";
    session.workflow.researchTargetNoveltyCheckRequired = false;
    await internal.recoverKnownWorkflowArtifactPaths(session);
    assert.match(session.workflow.noveltyContextCheckJsonPath ?? "", /novelty_context_check\.json$/);
    assert.match(session.workflow.noveltyContextCheckMarkdownPath ?? "", /novelty_context_check\.tex$/);
    assert.match(session.workflow.noveltyContextCheckPath ?? "", /novelty_context_check\.pdf$/);

    session.workflow.stage = "idea_selected";
    session.workflow.researchTargetNoveltyCheckRequired = true;
    session.workflow.noveltyContextCheckJsonPath = undefined;
    session.workflow.noveltyContextCheckMarkdownPath = undefined;
    session.workflow.noveltyContextCheckPath = undefined;
    await Promise.all([
      fs.promises.writeFile(
        path.join(noveltyDirectory, "novelty_context_check.json"),
        JSON.stringify({
          status: "complete",
          coverage: {
            ideaIdsReviewed: [selected.id],
            ideaTitlesReviewed: ["Refined theorem target"],
          },
          ideaAssessments: [{
            ideaId: selected.id,
            ideaTitle: "Refined theorem target",
            recommendation: "advance",
          }],
          recommendedIdeaId: selected.id,
          recommendedIdeaTitle: "Refined theorem target",
          repairRoute: "",
        }),
        "utf8",
      ),
      fs.promises.writeFile(
        path.join(searchDirectory, "search-plan.json"),
        JSON.stringify({
          noveltyAuthorityKind: "research_target_recheck",
          researchTargetSignature: targetSignature,
          ideaSearchPlans: [{
            ideaId: selected.id,
            ideaTitle: "Refined theorem target",
          }],
        }),
        "utf8",
      ),
      fs.promises.writeFile(
        path.join(searchDirectory, "retrieval-manifest.json"),
        JSON.stringify({
          noveltyAuthorityKind: "research_target_recheck",
          researchTargetSignature: targetSignature,
          ideas: [{
            ideaId: selected.id,
            ideaTitle: "Refined theorem target",
          }],
        }),
        "utf8",
      ),
    ]);
    assert.match(
      session.workflow.researchTargetContractJsonPath ?? "",
      /research_target_contract\.json$/,
      `Target authority disappeared before exact target-Novelty recovery: ${JSON.stringify({
        acceptanceId: session.workflow.researchTargetAcceptanceId,
        activeSignature: session.workflow.activeResearchTargetSignature,
        activeScientificHash: session.workflow.activeResearchTargetScientificIdentityHash,
        validationGateTargetSignature: session.workflow.validationGateTargetSignature,
      })}`,
    );
    await internal.recoverKnownWorkflowArtifactPaths(session);
    assert.match(
      session.workflow.researchTargetContractJsonPath ?? "",
      /research_target_contract\.json$/,
      `Target authority failed its exact recovery gate: ${JSON.stringify({
        acceptanceId: session.workflow.researchTargetAcceptanceId,
        activeSignature: session.workflow.activeResearchTargetSignature,
        activeScientificHash: session.workflow.activeResearchTargetScientificIdentityHash,
        validationGateTargetSignature: session.workflow.validationGateTargetSignature,
      })}`,
    );
    assert.match(session.workflow.noveltyContextCheckJsonPath ?? "", /novelty_context_check\.json$/);
    assert.match(session.workflow.noveltyContextCheckMarkdownPath ?? "", /novelty_context_check\.tex$/);
    assert.match(session.workflow.noveltyContextCheckPath ?? "", /novelty_context_check\.pdf$/);
  } finally {
    await fs.promises.rm(workspacePath, { recursive: true, force: true });
  }
});

test("a genuinely new Idea Generation board clears every target-specific novelty recovery state", () => {
  const session = buildSession("idea_selected");
  attachCommittedSingleTarget(session);
  const workflow = session.workflow;
  workflow.researchTargetNoveltyCheckRequired = true;
  workflow.researchTargetNoveltyRepairRequired = true;
  workflow.noveltyContextRouteRetryRequired = true;
  workflow.publicationViabilityRouteRetryRequired = true;
  workflow.validationGateTargetSignature = "superseded-target";
  workflow.researchTargetNoveltyCheckedSignature = "superseded-target-signature";
  workflow.targetNoveltyClosureRetries = 2;
  workflow.researchTargetRepairContext = "superseded target repair";
  workflow.scientificRepairContext = "superseded scientific repair";
  workflow.validationGateRepairRounds = { novelty_context_check: 1 };
  workflow.continuedValidationGateIds = ["novelty_context_check"];
  workflow.pendingValidationGateDecision = {
    gateId: "novelty_context_check",
    gateLabel: "Novelty Context Check",
    recommendedRoute: "Research Contract",
    continueStage: "claim_evidence_contract",
    summary: "Superseded decision",
    issues: ["Superseded issue"],
    automaticRepairRounds: 1,
    maxAutomaticRepairRounds: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  workflow.activeRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "superseded-repair",
    sourceGateId: "novelty_context_check",
    sourceGateLabel: "Novelty Context Check",
    targetRoute: "Research Contract",
    targetStage: "idea_selected",
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: "Superseded repair",
    issues: [],
    verdictArtifacts: [],
    packetSha256: "superseded",
    status: "active",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  workflow.activeRepairPacketPath = "superseded-repair-packet.json";

  const service = new OrchestratorService(
    new FakeStorage(session) as unknown as StorageService,
    new ProgramRunRuntimeRegistry(),
    new PaperRunRuntimeRegistry(),
    new WorkflowGenerationRunRuntimeRegistry(),
  );
  (
    service as unknown as {
      clearWorkflowArtifactsAfterIdeaBoardChange(currentWorkflow: ResearchSession["workflow"]): void;
    }
  ).clearWorkflowArtifactsAfterIdeaBoardChange(workflow);

  assert.equal(workflow.selectedIdeaId, undefined);
  assert.equal(workflow.ideaSelectionContract, undefined);
  assert.equal(workflow.researchTargetNoveltyCheckRequired, false);
  assert.equal(workflow.researchTargetNoveltyRepairRequired, false);
  assert.equal(workflow.noveltyContextRouteRetryRequired, false);
  assert.equal(workflow.publicationViabilityRouteRetryRequired, false);
  assert.match(workflow.validationGateTargetSignature ?? "", /^target-pending-/);
  assert.notEqual(workflow.validationGateTargetSignature, "superseded-target");
  assert.equal(workflow.researchTargetNoveltyCheckedSignature, undefined);
  assert.equal(workflow.targetNoveltyClosureRetries, 0);
  assert.equal(workflow.researchTargetRepairContext, undefined);
  assert.equal(workflow.scientificRepairContext, undefined);
  assert.deepEqual(workflow.validationGateRepairRounds, {});
  assert.deepEqual(workflow.continuedValidationGateIds, []);
  assert.equal(workflow.pendingValidationGateDecision, undefined);
  assert.equal(workflow.activeRepairPacket, undefined);
  assert.equal(workflow.activeRepairPacketPath, undefined);
  assert.equal(workflow.researchTargetContractPath, undefined);
  assert.equal(workflow.noveltyContextCheckPath, undefined);
});

test("an exhausted validation budget still lets the operator continue explicitly", async () => {
  const session = buildSession("data_contract");
  session.workflow.validationGateRepairRounds = { data_contract: 1 };
  session.workflow.pendingValidationGateDecision = {
    gateId: "data_contract",
    gateLabel: "Data Contract",
    recommendedRoute: "Data-Need Check",
    continueStage: "data_auto_acquisition",
    summary: "The Data Contract remains blocked after its automatic repair.",
    issues: ["One authority binding remains unresolved."],
    automaticRepairRounds: 1,
    maxAutomaticRepairRounds: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const storage = new FakeStorage(session);
  const service = new OrchestratorService(
    storage as unknown as StorageService,
    new ProgramRunRuntimeRegistry(),
    new PaperRunRuntimeRegistry(),
    new WorkflowGenerationRunRuntimeRegistry(),
  );
  let retriedStage: ResearchWorkflowStage | undefined;
  const internal = service as unknown as {
    recoverKnownWorkflowArtifactPaths(currentSession: ResearchSession): Promise<boolean>;
    retryWorkflowStage(currentSession: ResearchSession): Promise<ResearchSession>;
  };
  internal.recoverKnownWorkflowArtifactPaths = async () => false;
  internal.retryWorkflowStage = async (currentSession) => {
    retriedStage = currentSession.workflow.stage;
    return storage.saveSession(currentSession);
  };

  const result = await service.advanceResearchWorkflow(
    session,
    [chairModel],
    "1",
    chairModel.id,
  );

  assert.equal(retriedStage, "data_auto_acquisition");
  assert.equal(result.workflow.pendingValidationGateDecision, undefined);
  assert.equal(result.workflow.validationGateRepairRounds?.data_contract, 1);
  assert.ok(result.workflow.continuedValidationGateIds?.includes("data_contract"));
});
