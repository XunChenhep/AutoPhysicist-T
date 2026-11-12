import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { dataNeedCheckRoutingControlHint, dataNeedCheckRoutingHold } from "../../shared/data-need-routing.mjs";
import {
  DATA_NEED_CHECK_MESSAGES,
  resolveDataNeedCheckContinuation,
  validateDataNeedCheckArtifactJson,
} from "../src/services/dataNeedCheck.js";
import {
  buildWorkflowDataNeedCheckMessage,
  OrchestratorService,
} from "../src/services/orchestrator.js";
import { normalizeWorkflow } from "../src/services/storage.js";
import { projectWorkflowNavigator } from "../src/services/workflowNavigatorProjection.js";
import type {
  ModelConfig,
  ResearchClaimEvidenceContract,
  ResearchDataNeedCheckArtifact,
  ResearchSession,
  ResearchWorkflowGenerationKind,
} from "../src/types.js";

function artifact(recommendedNextStage = "Data Contract"): ResearchDataNeedCheckArtifact {
  return {
    id: "data-need-exact",
    createdAt: "2026-09-07T00:00:00.000Z",
    selectedIdeaId: "idea-exact",
    selectedIdeaTitle: "Accepted quantitative question",
    summary: "The API keeps the exact contracted input and chooses the route.",
    overallStatus: "ready_for_derivation_plan",
    inputs: [{
      id: "D1", label: "Source coefficients", purpose: "Bound the quantitative claim.",
      requiredForClaimIds: ["C1"], requiredEvidenceIds: ["E1"],
      role: "load_bearing", inputKind: "numerical_data", provenanceClass: "source_explicit",
      expectedFields: ["coefficient", "unit", "sourceLocator"], sourceCandidates: ["source.json"],
      status: "available", extractionRoute: "Copy the exact declared source values.",
      validationCheck: "Retain coefficient identity and units.", fallbackIfMissing: "Return to the API.",
    }],
    availableEvidenceIds: [], downstreamGeneratedEvidenceIds: [], blockers: [], userDataTemplate: [],
    recommendedNextStage,
    repairRoutes: [{
      target: "Research Contract", trigger: "The API requires a scope revision.",
      action: "Reconsider the scope without replacing its scientific findings locally.",
    }],
  };
}

function contract(): ResearchClaimEvidenceContract {
  return {
    id: "cec-exact", selectedIdeaId: "idea-exact", selectedIdeaTitle: "Accepted quantitative question",
    allowedClaims: [{ id: "C1", evidenceIds: ["E1"] }],
    evidenceRequirements: [{
      id: "E1", claimIds: ["C1"], kind: "data", role: "load_bearing", status: "required",
    }],
  } as ResearchClaimEvidenceContract;
}

test("Data-Need routing distinguishes both upstream recommendations from forward routes without scientific substitution", () => {
  for (const recommendedNextStage of ["Research Contract", "Idea Generation"] as const) {
    const value = artifact(recommendedNextStage);
    const before = structuredClone(value);
    assert.deepEqual(resolveDataNeedCheckContinuation(value), { kind: "upstream_hold", recommendedNextStage });
    assert.deepEqual(validateDataNeedCheckArtifactJson(value as unknown as Record<string, unknown>, contract(), "idea-exact"), []);
    assert.deepEqual(value, before);
  }
  assert.deepEqual(resolveDataNeedCheckContinuation(artifact()), { kind: "forward", stage: "data_contract" });
});

test("non-empty available inputs cannot bypass their Data Contract and intake handoff", () => {
  const value = artifact("Derivation Plan");
  assert.deepEqual(resolveDataNeedCheckContinuation(value), {
    kind: "invalid", issue: DATA_NEED_CHECK_MESSAGES.derivationPlanRequiresNoDataHandoff,
  });
  assert.deepEqual(
    validateDataNeedCheckArtifactJson(value as unknown as Record<string, unknown>, contract(), "idea-exact"),
    [DATA_NEED_CHECK_MESSAGES.derivationPlanRequiresNoDataHandoff],
  );
  value.overallStatus = "ready_for_derivation_plan_no_data_handoff";
  assert.equal(resolveDataNeedCheckContinuation(value).kind, "invalid");
  value.inputs = [];
  assert.deepEqual(resolveDataNeedCheckContinuation(value), { kind: "forward", stage: "plan" });
});

test("only legacy missing recommendations retain the old empty-input ready-status fallback", () => {
  const value = artifact("");
  assert.deepEqual(resolveDataNeedCheckContinuation(value), { kind: "forward", stage: "data_contract" });
  value.inputs = [];
  assert.deepEqual(resolveDataNeedCheckContinuation(value), { kind: "forward", stage: "plan" });
  value.recommendedNextStage = "Derivation Plan";
  assert.equal(resolveDataNeedCheckContinuation(value).kind, "invalid");
  value.recommendedNextStage = "";
  assert.ok(validateDataNeedCheckArtifactJson(value as unknown as Record<string, unknown>, contract(), "idea-exact")
    .includes(DATA_NEED_CHECK_MESSAGES.hasUnsupportedValue("recommendedNextStage", "")));
  assert.equal(resolveDataNeedCheckContinuation(undefined).kind, "invalid");
  assert.equal(resolveDataNeedCheckContinuation(artifact("Invented route")).kind, "invalid");
});

interface RoutingInternals {
  handleApiValidationGateFailure(session: ResearchSession, models: ModelConfig[], modelId: string,
    input: { gateId: string; routeTarget: string; continueStage: string }): Promise<ResearchSession>;
  recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
  reconcileWorkflowRuntime(session: ResearchSession): Promise<ResearchSession>;
  getSelectedWorkflowIdea(session: ResearchSession): { id: string };
  startBackgroundWorkflowGenerationRun(
    session: ResearchSession, models: ModelConfig[], kind: ResearchWorkflowGenerationKind,
    modelId?: string, ideaId?: string,
  ): Promise<ResearchSession>;
  applyDataAutoAcquisitionTargetDowngrade(session: ResearchSession): Promise<ResearchSession>;
  continueAutoResearchAfterGenerationRun(
    sessionId: string, runId: string, kind: ResearchWorkflowGenerationKind,
    models: ModelConfig[], modelId?: string,
  ): Promise<void>;
}

function fixture(value: ResearchDataNeedCheckArtifact, automatic: boolean) {
  const session = {
    id: "offline-data-need-routing", workspacePath: "Z:/offline-routing-not-used",
    autoResearchEnabled: automatic, externalDataAcquisitionEnabled: false,
    messages: [], activity: [], documents: [], authors: [],
    workflow: normalizeWorkflow({
      stage: "data_need_check", ideas: [{ id: "idea-exact", title: value.selectedIdeaTitle }],
      selectedIdeaId: "idea-exact", activeResearchTargetSignature: "target-exact",
      researchTargetContractJsonPath: "research-target-contract/accepted.json",
      claimEvidenceContractPath: "claim-evidence-contract/accepted.pdf",
      claimEvidenceContractJsonPath: "claim-evidence-contract/accepted.json",
      claimEvidenceContract: contract(), dataNeedCheck: value,
      dataNeedCheckJsonPath: "data-need-check/accepted.json",
      validationGateRepairRounds: { novelty_context_check: 1, data_contract: 1 },
      continuedValidationGateIds: ["data_contract"],
      carriedCaveats: ["Exact historical API caveat must survive."],
      dataAutoAcquisitionDowngradeCount: 1,
      activeRepairPacket: {
        schemaVersion: "autophysicist-repair-packet-v1", repairId: "closed-historical-packet",
        sourceGateId: "data_contract", sourceGateLabel: "Data Contract", targetRoute: "Data-Need Check",
        targetStage: "data_need_check", mode: "automatic", attempt: 1, maxAttempts: 1,
        summary: "Historical repair already rechecked.", issues: [], verdictArtifacts: [],
        packetSha256: "a".repeat(64), status: "closed",
        createdAt: value.createdAt, updatedAt: value.createdAt,
      },
      generationRun: {
        id: "completed-data-need-run", kind: "data_need_check", status: "completed",
        participantModelIds: ["offline-model"], chairAiModelId: "offline-model",
        startedAt: value.createdAt, updatedAt: value.createdAt, finishedAt: value.createdAt,
        summary: "Accepted API Data-Need Check.", issues: [],
      },
    } as ResearchSession["workflow"]),
  } as unknown as ResearchSession;
  const calls: string[] = [];
  const service = new OrchestratorService({
    getSession: async () => session,
    saveSession: async (saved: ResearchSession) => saved,
    appendMessage: (saved: ResearchSession, message: ResearchSession["messages"][number]) => {
      saved.messages.push({ ...message, id: `message-${saved.messages.length}` });
    },
    appendActivity: (saved: ResearchSession, activity: ResearchSession["activity"][number]) => {
      saved.activity.unshift(activity);
    },
    logMessageActivity: () => undefined,
  } as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as RoutingInternals;
  internal.recoverKnownWorkflowArtifactPaths = async () => false;
  internal.reconcileWorkflowRuntime = async (saved) => saved;
  internal.getSelectedWorkflowIdea = () => ({ id: "idea-exact" });
  internal.startBackgroundWorkflowGenerationRun = async (saved, _models, kind) => {
    calls.push(kind);
    saved.workflow.generationRun!.status = "running";
    return saved;
  };
  internal.applyDataAutoAcquisitionTargetDowngrade = async (saved) => {
    calls.push("legacy-source-only-downgrade");
    return saved;
  };
  internal.handleApiValidationGateFailure = async (saved, _models, _model, input) => {
    assert.equal(input.gateId, "data_need_check");
    assert.equal(input.continueStage, "data_contract");
    calls.push(`bounded-repair:${input.routeTarget}`);
    return saved;
  };
  const models = [{ id: "offline-model" } as ModelConfig];
  const advance = async () => automatic
    ? service.resumeWorkflowAutomation(session, models, "offline-model")
    : service.advanceResearchWorkflow(session, models, "continue", "offline-model", undefined, { skipUserMessage: true });
  return { session, service, internal, calls, models, advance };
}

for (const automatic of [false, true]) {
  for (const recommendation of ["Research Contract", "Idea Generation"] as const) {
    test(`${automatic ? "Auto" : "Manual"} Data-Need dispatches ${recommendation} through its own gate without borrowing a spent gate budget`, async () => {
      const value = artifact(recommendation);
      // The prior source-only shortcut would have started a different scope repair.
      value.overallStatus = "blocked_needs_api_acquisition";
      value.inputs[0].status = "missing";
      const { session, calls, advance } = fixture(value, automatic);
      const workflowBefore = structuredClone(session.workflow);
      await advance();
      assert.deepEqual(calls, [`bounded-repair:${recommendation}`]);
      assert.equal(session.autoResearchEnabled, automatic);
      assert.deepEqual(session.workflow, workflowBefore);
    });
  }

  for (const noHandoff of [false, true]) {
    test(`${automatic ? "Auto" : "Manual"} Data-Need follows the valid ${noHandoff ? "no-handoff Derivation Plan" : "source-input Data Contract"} route`, async () => {
      const value = artifact(noHandoff ? "Derivation Plan" : "Data Contract");
      if (noHandoff) {
        value.inputs = [];
        value.overallStatus = "ready_for_derivation_plan_no_data_handoff";
      }
      const { calls, advance } = fixture(value, automatic);
      await advance();
      assert.deepEqual(calls, [noHandoff ? "plan" : "data_contract"]);
    });
  }

  test(`${automatic ? "Auto" : "Manual"} Data-Need holds a mechanically contradictory stored Derivation Plan route`, async () => {
    const { calls, session, advance } = fixture(artifact("Derivation Plan"), automatic);
    const before = structuredClone(session.workflow);
    await advance();
    assert.deepEqual(calls, []);
    assert.deepEqual(session.workflow, before);
    assert.equal(session.autoResearchEnabled, false);
    assert.match(session.messages.at(-1)?.content ?? "", /non-empty inputs must retain Data Contract/);
  });
}

test("post-generation Auto continuation dispatches the same independent repair gate", async () => {
  const { session, internal, calls, models } = fixture(artifact("Research Contract"), true);
  const before = structuredClone(session.workflow);
  await internal.continueAutoResearchAfterGenerationRun(session.id, "completed-data-need-run", "data_need_check", models, "offline-model");
  assert.deepEqual(calls, ["bounded-repair:Research Contract"]);
  assert.deepEqual(session.workflow, before);
  assert.equal(session.autoResearchEnabled, true);
});

test("Data-Need completion messages follow the same explicit route authority", () => {
  assert.match(buildWorkflowDataNeedCheckMessage(artifact()), /to build the Data Contract/);
  assert.match(buildWorkflowDataNeedCheckMessage(artifact("Research Contract")), /API recommends Research Contract/);
  assert.match(buildWorkflowDataNeedCheckMessage(artifact("Idea Generation")), /API recommends Idea Generation/);
  const spent = fixture(artifact("Research Contract"), false).session.workflow;
  spent.validationGateRepairRounds = { data_need_check: 1 };
  const spentMessage = buildWorkflowDataNeedCheckMessage(spent.dataNeedCheck!, undefined, undefined, false, spent);
  assert.match(spentMessage, /repair budget 1\/1/);
  assert.doesNotMatch(spentMessage, /0\/1/);
  assert.match(buildWorkflowDataNeedCheckMessage(artifact("Derivation Plan")), /Safe hold:/);
  const value = artifact("Derivation Plan");
  value.inputs = [];
  value.overallStatus = "ready_for_derivation_plan_no_data_handoff";
  assert.match(buildWorkflowDataNeedCheckMessage(value), /to enter Derivation Plan/);
});

for (const recommendation of ["Research Contract", "Idea Generation", "Derivation Plan"]) {
  test(`completed Data-Need ${recommendation} hold is not presented as an active Data Contract or scientific gate`, () => {
    const { session } = fixture(artifact(recommendation), false);
    session.documents = [{ id: "source", name: "paper.tex", fileType: "source" } as ResearchSession["documents"][number]];
    Object.assign(session.workflow, {
      sourceDigestJsonPath: "source/digest.json", sourceDigestMarkdownPath: "source/digest.tex", sourceDigestPdfPath: "source/digest.pdf",
      sourceFormulaLedgerJsonPath: "source/ledger.json", sourceFormulaLedgerMarkdownPath: "source/ledger.tex", sourceFormulaLedgerPath: "source/ledger.pdf",
      literatureSurveyJsonPath: "literature/survey.json", literatureSurveyMarkdownPath: "literature/survey.tex", literatureSurveyPdfPath: "literature/survey.pdf",
    });
    const before = structuredClone(session.workflow);
    const projection = projectWorkflowNavigator(session);
    assert.equal(projection.activeStageId, "data_need_check");
    assert.equal(projection.nextStageId, "data_need_check");
    assert.equal(projection.reason, "checkpoint");
    assert.equal(projection.stages.find(stage => stage.id === "data_contract")?.status, "upcoming");
    assert.match(projection.stages.find(stage => stage.id === "data_need_check")?.statusLabel ?? "", recommendation === "Derivation Plan" ? /^held \/ / : /repair ready/);
    assert.match(dataNeedCheckRoutingControlHint(session.workflow) ?? "", recommendation === "Derivation Plan" ? /^Paused:/ : /repair budget 0\/1/);
    assert.doesNotMatch(dataNeedCheckRoutingControlHint(session.workflow) ?? "", /Reply continue or 1 to run Data Contract/);
    assert.deepEqual(session.workflow, before, "projection must not rewrite scientific authority");
    session.workflow.generationRun!.status = "running";
    assert.equal(dataNeedCheckRoutingHold(session.workflow), null);
    assert.equal(dataNeedCheckRoutingControlHint(session.workflow), null);
    assert.equal(projectWorkflowNavigator(session).reason, "running");
  });
}

test("the composer consumes the shared hold before its generic next-stage prompt and leaves forward stages unchanged", () => {
  const source = fs.readFileSync(new URL("../../src/App.tsx", import.meta.url), "utf8");
  const composer = source.slice(source.indexOf("function getSkeletonComposerPlaceholder("), source.indexOf("function looksLikeChairAiControlCommand("));
  assert.match(source, /import \{[^\n]*dataNeedCheckRoutingControlHint[^\n]*\} from "\.\.\/shared\/data-need-routing\.mjs"/);
  assert.match(composer, /if \(dataNeedRoutingHint\) return dataNeedRoutingHint;/);
  assert.ok(composer.indexOf("if (dataNeedRoutingHint)") < composer.indexOf("const nextStageLabel"));
  const { session } = fixture(artifact(), false);
  assert.equal(dataNeedCheckRoutingHold(session.workflow), null);
  assert.equal(dataNeedCheckRoutingControlHint(session.workflow), null);
  session.workflow.dataNeedCheck = artifact("Research Contract");
  session.workflow.stage = "data_contract";
  assert.equal(dataNeedCheckRoutingControlHint(session.workflow), null);
});
