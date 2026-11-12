import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { OrchestratorService, promoteValidatedWorkflowFiles } from "../src/services/orchestrator.js";
import { mergeMonotonicWorkflowCounters, normalizeWorkflow } from "../src/services/storage.js";
import { readBoundCandidateNoveltyClosure } from "../src/services/candidateNoveltyClosure.js";
import type {
  ModelConfig,
  ResearchIdea,
  ResearchIdeaLedgerEntry,
  ResearchRepairPacket,
  ResearchRepairReceipt,
  ResearchSession,
  ResearchWorkflowGenerationKind,
} from "../src/types.js";

interface Internals {
  clearWorkflowArtifactsAfterIdeaBoardChange(workflow: ResearchSession["workflow"]): void;
  buildIdeaPriorArtBoardFromNoveltyArtifact(
    ideas: ResearchIdea[], artifact: Record<string, unknown>,
  ): {
    ideas: ResearchIdea[];
    rejectedIdeas: Array<{ idea: ResearchIdea }>;
    ledgerEntries: ResearchIdeaLedgerEntry[];
  };
  handlePendingValidationGateDecision(
    session: ResearchSession, models: ModelConfig[], modelId: string,
    content: string, explicitOperatorChoice?: boolean,
  ): Promise<ResearchSession | null>;
  recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
  armWorkflowStageRetryRepairContexts(session: ResearchSession): Promise<void>;
  reconcileWorkflowRuntime(session: ResearchSession): Promise<ResearchSession>;
  resumeWorkflowAutomationInner(
    session: ResearchSession, models: ModelConfig[], modelId: string,
  ): Promise<ResearchSession>;
  startBackgroundWorkflowGenerationRun(
    session: ResearchSession, models: ModelConfig[], kind: ResearchWorkflowGenerationKind,
  ): Promise<ResearchSession>;
  activateCanonicalRepairPacket(
    session: ResearchSession, input: Partial<ResearchRepairPacket>,
  ): Promise<ResearchRepairPacket>;
  executeStructuredValidationRepairRoute(
    session: ResearchSession, models: ModelConfig[], modelId: string, route: string,
  ): Promise<ResearchSession>;
  prepareManualCanonicalRepairReceipt(session: ResearchSession, payload: Record<string, unknown>, stage: string, model: string):
    Promise<{ packet: ResearchRepairPacket; receipt: ResearchRepairReceipt }>;
  applyCanonicalRepairReceiptState(session: ResearchSession, packet: ResearchRepairPacket, receipt: ResearchRepairReceipt,
    packetPath: string, receiptPath: string): void;
  prepareCanonicalRepairPromotion(session: ResearchSession, staged: object): Promise<{
    entries: Array<{ sourcePath: string; targetPath: string }>;
    relativePacketPath: string; relativeReceiptPath: string; cleanup(): Promise<void>;
  }>;
}

type BoardKind = "hard_exclusion" | "companion_only" | "legacy_reject" | "reserve" | "standalone_insufficient";

function fixture(kind: BoardKind = "hard_exclusion") {
  const model = { id: "offline-chair", label: "Offline Chair" } as ModelConfig;
  const session = {
    id: `offline-candidate-novelty-${kind}`,
    title: "Offline exhausted-candidate control regression",
    workspacePath: "Z:/offline-candidate-novelty-not-used",
    messages: [], activity: [], documents: [], authors: [], autoResearchEnabled: false,
    workflow: normalizeWorkflow({
      stage: "idea_generation_confirmation",
      validationGateRepairRounds: { novelty_context_check: 1 },
    } as ResearchSession["workflow"]),
  } as unknown as ResearchSession;
  const saved: ResearchSession[] = [];
  const started: ResearchWorkflowGenerationKind[] = [];
  const manualRoutes: string[] = [];
  const service = new OrchestratorService({
    loadSettings: async () => ({ workspacePath: session.workspacePath }),
    getSession: async () => session,
    saveSession: async (value: ResearchSession) => {
      saved.push(structuredClone(value));
      return value;
    },
    appendMessage: (value: ResearchSession, message: ResearchSession["messages"][number]) => {
      value.messages.push(message);
    },
    appendActivity: () => undefined,
    logMessageActivity: () => undefined,
    retitleFromFirstUserMessage: () => undefined,
  } as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as Internals;
  internal.recoverKnownWorkflowArtifactPaths = async () => false;
  internal.armWorkflowStageRetryRepairContexts = async () => undefined;
  internal.reconcileWorkflowRuntime = async (value) => value;
  internal.startBackgroundWorkflowGenerationRun = async (value, _models, generationKind) => {
    started.push(generationKind);
    return value;
  };
  internal.activateCanonicalRepairPacket = async (value, input) => {
    const packet = {
      schemaVersion: "autophysicist-repair-packet-v1",
      repairId: "offline-manual-candidate-repair",
      createdAt: "2026-09-07T00:05:00.000Z", updatedAt: "2026-09-07T00:05:00.000Z",
      packetSha256: "a".repeat(64), status: "active", maxAttempts: 1,
      issues: [], verdictArtifacts: [], ...input,
    } as ResearchRepairPacket;
    value.workflow.activeRepairPacket = packet;
    return packet;
  };
  internal.executeStructuredValidationRepairRoute = async (value, _models, _modelId, route) => {
    manualRoutes.push(route);
    return value;
  };

  const ideas = Array.from({ length: 5 }, (_, index) => ({
    id: `candidate-${index + 1}`, title: `Candidate ${index + 1}`,
    summary: `Unchanged source-grounded candidate record ${index + 1}.`,
    rank: index + 1, aiScores: [], references: [],
    aggregateScore: { novelty: 0, feasibility: 0, significance: 0, total: 0 },
  } as unknown as ResearchIdea));
  const eligible = kind === "reserve" || kind === "standalone_insufficient";
  const artifact = {
    status: "complete",
    repairRoute: eligible ? "" : "Idea Generation",
    ideaAssessments: ideas.map((idea) => ({
      ideaId: idea.id,
      // The legacy reject does not decide the v2 synthesis axis.
      recommendation: kind === "reserve" ? "reserve" : "reject",
      ...(kind === "legacy_reject" ? {} : {
        ideaSemanticSignature: `exact-api-signature-${idea.id}`,
        standaloneRecommendation: kind === "reserve" ? "reserve" : "standalone_insufficient",
        synthesisEligibility: eligible ? "constituent_eligible" : kind,
      }),
      deltaOverSource: `Exact API finding for ${idea.id}.`,
      articlePotential: eligible ? "A bounded complementary contribution remains." : "No central contribution is authorized.",
      overlapRisk: `Unresolved source-bound overlap for ${idea.id}.`,
    })),
  };
  const checked = internal.buildIdeaPriorArtBoardFromNoveltyArtifact(ideas, artifact);
  session.workflow.ideas = ideas;
  session.workflow.ideaLedger = checked.ledgerEntries;
  session.workflow.topIdeaIds = checked.ideas.map((idea) => idea.id);
  session.workflow.rejectedIdeaIds = checked.rejectedIdeas.map(({ idea }) => idea.id);
  session.workflow.pendingValidationGateDecision = {
    decisionId: "offline-exhausted-candidate-novelty",
    gateId: "novelty_context_check", gateLabel: "Novelty Context Check",
    recommendedRoute: "Idea Generation", continueStage: "idea_selected",
    automaticRepairRounds: 1, maxAutomaticRepairRounds: 1,
    summary: "No central-constituent-eligible candidate survived the completed repair.",
    issues: ["Exact failed board finding; no scientific pass was issued."],
    inlineVerdictJson: artifact,
    artifactPaths: ["Z:/offline-candidate-novelty-not-used/novelty_context.json"],
    createdAt: "2026-09-07T00:03:00.000Z",
  };
  return { service, internal, session, model, saved, started, manualRoutes };
}

for (const boardKind of ["hard_exclusion", "companion_only", "legacy_reject"] as const) {
  test(`${boardKind}: repeated actual continue dispatch preserves the failed five-board and exhausted decision`, async () => {
    const { service, session, model, saved, started } = fixture(boardKind);
    const before = structuredClone(session.workflow);
    for (const content of ["continue", "1", "continue"]) {
      await service.advanceResearchWorkflow(session, [model], content, model.id);
      assert.deepEqual(started, [], "A continue must never launch Idea Generation or an unauthorized selection.");
      assert.deepEqual(session.workflow.ideas, before.ideas);
      assert.deepEqual(session.workflow.ideaLedger, before.ideaLedger);
      assert.deepEqual(session.workflow.rejectedIdeaIds, before.rejectedIdeaIds);
      assert.deepEqual(session.workflow.topIdeaIds, []);
      assert.deepEqual(session.workflow.pendingValidationGateDecision, before.pendingValidationGateDecision);
      assert.deepEqual(session.workflow.validationGateRepairRounds, before.validationGateRepairRounds);
      assert.deepEqual(session.workflow.continuedValidationGateIds, before.continuedValidationGateIds);
      assert.deepEqual(session.workflow.carriedCaveats, before.carriedCaveats);
      assert.equal(session.workflow.stage, before.stage);
      assert.equal(session.workflow.selectedIdeaId, undefined);
      assert.equal(session.workflow.ideaSelectionContract, undefined);
      assert.equal(session.autoResearchEnabled, false);
    }
    assert.ok(saved.length > 0);
    assert.match(session.messages.at(-1)!.content, /will not regenerate ideas or select an excluded candidate/);
    assert.match(session.messages.at(-1)!.content, /without resetting the exhausted automatic budget/);
    assert.match(session.messages.at(-1)!.content, /close.*internal closure/);
  });
}

for (const entry of ["retry", "automation", "automatic_continue"] as const) {
  test(`${entry}: persisted legacy fallback cannot bypass the exhausted candidate checkpoint`, async () => {
    const { service, internal, session, model, started } = fixture();
    session.workflow.stage = "idea_selected";
    session.workflow.selectedIdeaId = session.workflow.ideas[0].id;
    session.workflow = normalizeWorkflow(structuredClone(session.workflow));
    const before = structuredClone(session.workflow);
    session.autoResearchEnabled = true;
    if (entry === "retry") {
      await service.retryWorkflowStage(session, [model], model.id);
    } else if (entry === "automation") {
      await internal.resumeWorkflowAutomationInner(session, [model], model.id);
    } else {
      await internal.handlePendingValidationGateDecision(session, [model], model.id, "continue", false);
    }
    assert.deepEqual(started, []);
    assert.equal(session.workflow.selectedIdeaId, undefined, "The old locally invented fallback is not selection authority.");
    assert.equal(session.workflow.ideaSelectionContract, undefined);
    assert.deepEqual(session.workflow.ideas, before.ideas);
    assert.deepEqual(session.workflow.ideaLedger, before.ideaLedger);
    assert.deepEqual(session.workflow.pendingValidationGateDecision, before.pendingValidationGateDecision);
    assert.deepEqual(session.workflow.validationGateRepairRounds, before.validationGateRepairRounds);
    assert.equal(session.autoResearchEnabled, false);
    const restored = normalizeWorkflow(structuredClone(session.workflow));
    assert.equal(restored.validationGateRepairRounds?.novelty_context_check, 1);
    assert.deepEqual(restored.pendingValidationGateDecision, before.pendingValidationGateDecision);
  });
}

for (const standalone of ["reserve", "standalone_insufficient"] as const) {
  test(`${standalone}: central-constituent eligibility still reaches API-authored selection without a local journal pass`, async () => {
    const { internal, session, model, started } = fixture(standalone);
    assert.equal(session.workflow.topIdeaIds.length, 5);
    assert.ok(session.workflow.ideaLedger.every((entry) => entry.status === "prior_art_provisional"));
    await internal.handlePendingValidationGateDecision(session, [model], model.id, "continue", true);
    assert.deepEqual(started, ["idea_confirm"]);
    assert.equal(session.workflow.pendingValidationGateDecision, undefined);
    assert.equal(session.workflow.selectedIdeaId, undefined);
    assert.equal(session.workflow.ideaSelectionContract, undefined);
    assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 1);
    assert.equal(session.workflow.ideas.length, 5);
    assert.ok(session.workflow.ideaLedger.every((entry) => entry.status === "prior_art_provisional"));
  });
}

for (const staleContract of [false, true]) {
  test(`exhausted pause clears complete ${staleContract ? "legacy-contract" : "no-contract"} selection authority but preserves scientific failure inputs`, async () => {
    const { service, session, model, started } = fixture();
    const failedLedger = structuredClone(session.workflow.ideaLedger);
    const generatedLedger = failedLedger.map((entry) => ({
      ...entry, status: "generated" as const, reason: "Exact earlier candidate-generation provenance.",
    }));
    session.workflow.ideaLedger = [
      ...generatedLedger,
      ...failedLedger,
      { ...failedLedger[0], status: "selected", reason: "Stale invalidated selection terminal." },
      { ...failedLedger[1], status: "not_selected", reason: "Stale invalidated non-selection terminal." },
    ];
    session.workflow.selectedIdeaId = session.workflow.ideas[0].id;
    if (staleContract) {
      session.workflow.ideaSelectionContract = {
        schemaVersion: "autophysicist-idea-selection-v1", selectionMode: "single",
        selectedIdeaId: session.workflow.ideas[0].id, selectedIdeaTitle: session.workflow.ideas[0].title,
        journalLevelPotential: "journal_candidate",
      } as NonNullable<ResearchSession["workflow"]["ideaSelectionContract"]>;
    }
    session.workflow.pendingCustomIdea = structuredClone(session.workflow.ideas[0]);
    session.workflow.pendingCustomIdeaText = "Stale user selection preference.";
    session.workflow.stageRetryRepairContexts = [{
      stageLabel: "Research Contract", originalTargetSignature: "stale-selection-signature",
    }] as NonNullable<ResearchSession["workflow"]["stageRetryRepairContexts"]>;
    session.workflow.sourceDigestJsonPath = "Z:/offline/source_digest.json";
    session.workflow.sourceFormulaLedgerJsonPath = "Z:/offline/source_formula_ledger.json";
    session.workflow.noveltyContextCheckJsonPath = "Z:/offline/failed_novelty_context.json";
    session.workflow.validationGateRepairRounds = { novelty_context_check: 1, derivation_review: 1 };
    session.workflow.carriedCaveats = ["An unchanged prior scientific caveat."];
    const before = structuredClone(session.workflow);

    for (const content of ["continue", "1"]) {
      await service.advanceResearchWorkflow(session, [model], content, model.id);
      assert.deepEqual(started, []);
      assert.equal(session.workflow.selectedIdeaId, undefined);
      assert.equal(session.workflow.ideaSelectionContract, undefined);
      assert.equal(session.workflow.pendingCustomIdea, undefined);
      assert.equal(session.workflow.pendingCustomIdeaText, "");
      assert.equal(session.workflow.stageRetryRepairContexts, undefined);
      assert.deepEqual(session.workflow.ideaLedger, [...generatedLedger, ...failedLedger]);
      assert.deepEqual(session.workflow.ideas, before.ideas);
      assert.deepEqual(session.workflow.rejectedIdeaIds, before.rejectedIdeaIds);
      assert.deepEqual(session.workflow.topIdeaIds, before.topIdeaIds);
      assert.deepEqual(session.workflow.pendingValidationGateDecision, before.pendingValidationGateDecision);
      assert.deepEqual(session.workflow.validationGateRepairRounds, before.validationGateRepairRounds);
      assert.deepEqual(session.workflow.carriedCaveats, before.carriedCaveats);
      assert.deepEqual(session.workflow.continuedValidationGateIds, before.continuedValidationGateIds);
      assert.equal(session.workflow.sourceDigestJsonPath, before.sourceDigestJsonPath);
      assert.equal(session.workflow.sourceFormulaLedgerJsonPath, before.sourceFormulaLedgerJsonPath);
      assert.equal(session.workflow.noveltyContextCheckJsonPath, before.noveltyContextCheckJsonPath);
      assert.equal(session.workflow.stage, before.stage);
      assert.equal(session.autoResearchEnabled, false);
    }
  });
}

test("explicit extra Idea Generation repair remains available and never resets the spent automatic budget", async () => {
  const { internal, session, model, started, manualRoutes } = fixture();
  const decision = structuredClone(session.workflow.pendingValidationGateDecision!);
  for (let round = 0; round < 2; round += 1) {
    session.workflow.pendingValidationGateDecision = structuredClone(decision);
    await internal.handlePendingValidationGateDecision(session, [model], model.id, "rerun", true);
    assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 1);
    assert.equal(session.workflow.activeRepairPacket?.mode, "manual");
    assert.equal(session.workflow.activeRepairPacket?.sourceGateId, "novelty_context_check");
    assert.equal(session.workflow.pendingValidationGateDecision, undefined);
    assert.equal(session.workflow.selectedIdeaId, undefined);
    assert.equal(session.workflow.ideas.length, 5, "The dispatch fixture leaves the failed input board available to the authored repair.");
  }
  assert.deepEqual(manualRoutes, ["Idea Generation", "Idea Generation"]);
  assert.deepEqual(started, []);
});

for (const kind of ["hard_exclusion", "companion_only", "legacy_reject"] as const) {
  test(`${kind}: explicit model-free closure is immutable and every inert resume stays closed`, async (t) => {
    const context = fixture(kind);
    const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "ap-candidate-closure-"));
    t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
    let session = context.session;
    session.workspacePath = temporaryRoot;
    const before = structuredClone(session.workflow);
    session = await context.service.advanceResearchWorkflow(session, [], "close");
    const closure = session.workflow.candidateNoveltyClosure!;
    assert.equal(closure.status, "closed");
    assert.equal(closure.outcome, "no_publishable_target_selected");
    assert.deepEqual(closure.sourceDecision, before.pendingValidationGateDecision);
    assert.equal(session.workflow.pendingValidationGateDecision, undefined);
    assert.equal(session.workflow.stage, "final_report");
    assert.equal(session.workflow.finalReport, undefined, "Control closure is not a locally authored scientific Final Report.");
    assert.equal(session.workflow.selectedIdeaId, undefined);
    assert.equal(session.workflow.ideaSelectionContract, undefined);
    assert.deepEqual(session.workflow.ideas, before.ideas);
    assert.deepEqual(session.workflow.ideaLedger, before.ideaLedger);
    assert.deepEqual(session.workflow.validationGateRepairRounds, before.validationGateRepairRounds);
    const bytes = await readFile(closure.artifactPath);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), closure.artifactSha256);
    const record = await readBoundCandidateNoveltyClosure(session);
    assert.equal(record.artifactClass, "control");
    assert.equal(record.scientificAuthority, false);
    assert.deepEqual(record.operatorAuthorization, { actor: "operator", command: "close", explicit: true });
    assert.deepEqual(record.evidenceSnapshot.ideas, before.ideas);
    assert.ok(record.nextActions.some(action => action.command === "rerun / 2"));
    for (const command of ["continue", "1", "close", "unrecognized", "auto on"]) {
      session = await context.service.advanceResearchWorkflow(session, [], command);
      assert.equal(session.workflow.candidateNoveltyClosure?.status, "closed");
      assert.equal(session.autoResearchEnabled, false);
      assert.deepEqual(await readFile(closure.artifactPath), bytes);
    }
    session = await context.service.retryWorkflowStage(session, []);
    session.autoResearchEnabled = true;
    // Fixture getSession returns the original closed snapshot; this simulates reload.
    session = await context.internal.resumeWorkflowAutomationInner(session, [], undefined as unknown as string);
    assert.equal(session.autoResearchEnabled, false);
    assert.equal(session.workflow.candidateNoveltyClosure?.status, "closed");
    assert.equal(normalizeWorkflow(session.workflow).candidateNoveltyClosure?.status, "closed");
    assert.deepEqual(context.started, []);
    assert.deepEqual(context.manualRoutes, []);
  });
}

test("eligible reserve close without a model is an inert refusal, never a fake no-target outcome", async () => {
  const { service, session, started, manualRoutes } = fixture("reserve");
  await service.advanceResearchWorkflow(session, [], "close");
  assert.equal(session.workflow.candidateNoveltyClosure, undefined);
  assert.equal(session.workflow.stage, "idea_generation_confirmation");
  assert.match(session.messages.at(-1)!.content, /still has eligible central constituents/);
  assert.deepEqual(started, []);
  assert.deepEqual(manualRoutes, []);
});

test("closed rerun needs explicit authorization and a model, then dispatches only once with original budget", async (t) => {
  const context = fixture();
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "ap-candidate-reopen-"));
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
  context.session.workspacePath = temporaryRoot;
  let session = await context.service.advanceResearchWorkflow(context.session, [], "internal closure");
  const closureBytes = await readFile(session.workflow.candidateNoveltyClosure!.artifactPath);
  await context.service.advanceResearchWorkflow(session, [context.model], "rerun", context.model.id, undefined, { skipUserMessage: true });
  await context.service.advanceResearchWorkflow(session, [], "rerun");
  assert.equal(context.manualRoutes.length, 0);
  assert.equal(session.workflow.candidateNoveltyClosure?.status, "closed");
  session = await context.service.advanceResearchWorkflow(session, [context.model], "2", context.model.id);
  assert.equal(session.workflow.candidateNoveltyClosure?.status, "reopened");
  assert.equal(session.workflow.candidateNoveltyClosure?.reopenRepairId, session.workflow.activeRepairPacket?.repairId);
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
  assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 1);
  assert.deepEqual(context.manualRoutes, ["Idea Generation"]);
  session = await context.service.advanceResearchWorkflow(session, [context.model], "rerun", context.model.id);
  assert.deepEqual(context.manualRoutes, ["Idea Generation"]);
  assert.deepEqual(await readFile(session.workflow.candidateNoveltyClosure!.artifactPath), closureBytes);
});

test("closure snapshot and every originally readable evidence file are hash-bound on reopen", async (t) => {
  const context = fixture();
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "ap-candidate-closure-integrity-"));
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
  context.session.workspacePath = temporaryRoot;
  const evidencePath = path.join(temporaryRoot, "novelty.json");
  await writeFile(evidencePath, JSON.stringify({ failed: true, exact: "original evidence" }));
  context.session.workflow.pendingValidationGateDecision!.artifactPaths = [evidencePath];
  const session = await context.service.advanceResearchWorkflow(context.session, [], "close");
  const closure = session.workflow.candidateNoveltyClosure!;
  const record = await readBoundCandidateNoveltyClosure(session);
  const evidenceFiles = record.evidenceSnapshot.evidenceFiles as Array<{ path: string; status: string; sha256: string }>;
  assert.equal(evidenceFiles.find(file => file.path === evidencePath)?.status, "readable");
  await writeFile(evidencePath, JSON.stringify({ failed: false, exact: "different evidence at same path" }));
  await context.service.advanceResearchWorkflow(session, [context.model], "rerun", context.model.id);
  assert.equal(session.workflow.candidateNoveltyClosure?.status, "closed");
  assert.match(session.messages.at(-1)!.content, /evidence changed/);
  assert.deepEqual(context.manualRoutes, []);
  await writeFile(closure.artifactPath, "{}");
  await context.service.advanceResearchWorkflow(session, [context.model], "2", context.model.id);
  assert.match(session.messages.at(-1)!.content, /SHA-256 mismatch/);
  assert.deepEqual(context.manualRoutes, []);
});

test("closed guard precedes every manual import, direct scientific control, scoring, export, and background launch", async (t) => {
  const context = fixture();
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "ap-candidate-closure-imports-"));
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
  context.session.workspacePath = temporaryRoot;
  const session = await context.service.advanceResearchWorkflow(context.session, [], "close");
  const prototype = OrchestratorService.prototype as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const names = Object.getOwnPropertyNames(prototype).filter(name =>
    /^(?:applyManual|setWorkflow|submitWorkflow)/.test(name) || [
      "applyProgramDataPreparation", "selectWorkflowIdea", "selectWorkflowPlan", "startBackgroundWorkflowGenerationRun",
      "runPaperCheckAndMaybeExport", "runPaperCheckAndMaybeExportInner", "exportWorkflowPaper", "preparePaperExportBundle",
      "rerunWorkflowCodeGeneration", "rewindWorkflowToCompletedProgramDataPreparation", "reopenWorkflowAtDataIntakeValidation",
      "regenerateWorkflowTopFive", "runIsolatedCoding", "dispatchOperatorWorkflowRerun", "updateExternalDataAcquisitionMode",
    ].includes(name));
  assert.ok(names.length >= 60);
  const before = structuredClone(session.workflow);
  for (const name of names) {
    await assert.rejects(() => prototype[name].call(context.service, session, {}, [], "unused"), /internally closed/, name);
    assert.deepEqual(session.workflow, before, name);
  }
});

test("synthetic exhausted-board rerun cannot authorize another scientific repair", async () => {
  const { internal, session, model, started } = fixture();
  const before = structuredClone(session.workflow);
  session.autoResearchEnabled = true;
  await internal.handlePendingValidationGateDecision(session, [model], model.id, "rerun", false);
  assert.equal(session.autoResearchEnabled, false);
  assert.deepEqual(session.workflow, before);
  assert.deepEqual(started, []);
});

test("legacy chat and direct operator rerun use the same closed control boundary", async (t) => {
  const context = fixture();
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "ap-candidate-closure-chat-"));
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
  context.session.workspacePath = temporaryRoot;
  const closed = await context.service.advanceResearchWorkflow(context.session, [], "close");
  const closureId = closed.workflow.candidateNoveltyClosure!.closureId;
  await context.service.runSingleTurn(closed, context.model, "please draft the paper");
  assert.equal(closed.workflow.candidateNoveltyClosure!.closureId, closureId);
  assert.equal(closed.workflow.candidateNoveltyClosure!.status, "closed");
  assert.deepEqual(context.started, []);
  const reopened = await context.service.rerunWorkflowStageForOperator(closed, [context.model], context.model.id);
  assert.equal(reopened.workflow.candidateNoveltyClosure!.status, "reopened");
  assert.equal(reopened.workflow.validationGateRepairRounds?.novelty_context_check, 1);
  assert.deepEqual(context.manualRoutes, ["Idea Generation"]);
});

test("real candidate repair route and accepted-board invalidation retain exhausted budgets and active repair lineage", async () => {
  const context = fixture();
  context.session.workflow.validationGateRepairRounds = { novelty_context_check: 1, derivation_review: 1 };
  context.session.workflow.validationGateTargetSignature = "pre-target-novelty-lineage";
  context.internal.executeStructuredValidationRepairRoute = (OrchestratorService.prototype as unknown as Internals).executeStructuredValidationRepairRoute;
  context.service.retryWorkflowStage = async (session) => session;
  const repaired = await context.internal.handlePendingValidationGateDecision(context.session, [context.model], context.model.id, "rerun", true);
  assert.ok(repaired);
  assert.equal(repaired.workflow.validationGateRepairRounds?.novelty_context_check, 1);
  assert.equal(repaired.workflow.validationGateRepairRounds?.derivation_review, 1);
  assert.equal(repaired.workflow.activeRepairPacket?.mode, "manual");
  assert.equal(repaired.workflow.validationGateTargetSignature, "pre-target-novelty-lineage");
  const packet = structuredClone(repaired.workflow.activeRepairPacket);
  context.internal.clearWorkflowArtifactsAfterIdeaBoardChange(repaired.workflow);
  assert.deepEqual(repaired.workflow.activeRepairPacket, packet);
  assert.equal(repaired.workflow.validationGateRepairRounds?.novelty_context_check, 1);
  assert.equal(repaired.workflow.validationGateRepairRounds?.derivation_review, 1);
  assert.equal(repaired.workflow.validationGateTargetSignature, "pre-target-novelty-lineage");
});

test("closure persistence merge rejects stale reset and a stale closed writer cannot undo explicit reopen", async (t) => {
  const context = fixture();
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "ap-candidate-closure-merge-"));
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
  context.session.workspacePath = temporaryRoot;
  const stale = structuredClone(context.session.workflow);
  const closed = await context.service.advanceResearchWorkflow(context.session, [], "close");
  stale.stage = "idea_selected";
  stale.validationGateRepairRounds = {};
  stale.ideas = [];
  const protectedWorkflow = mergeMonotonicWorkflowCounters(closed.workflow, stale);
  assert.equal(protectedWorkflow.stage, "final_report");
  assert.deepEqual(protectedWorkflow.ideas, closed.workflow.ideas);
  assert.equal(protectedWorkflow.validationGateRepairRounds?.novelty_context_check, 1);
  assert.equal(protectedWorkflow.pendingValidationGateDecision, undefined);
  const reopened = structuredClone(closed.workflow);
  reopened.candidateNoveltyClosure = { ...reopened.candidateNoveltyClosure!, status: "reopened", reopenedAt: new Date().toISOString() };
  reopened.stage = "idea_generation_confirmation";
  const mergedReopen = mergeMonotonicWorkflowCounters(closed.workflow, reopened);
  assert.equal(mergedReopen.candidateNoveltyClosure?.status, "reopened");
  assert.equal(mergedReopen.stage, "idea_generation_confirmation");
  const lateClosed = mergeMonotonicWorkflowCounters(mergedReopen, closed.workflow);
  assert.equal(lateClosed.candidateNoveltyClosure?.status, "reopened");
  assert.equal(lateClosed.stage, "idea_generation_confirmation");
});

test("explicit reopened board repair accepts a real v2 payload receipt and resumes Novelty with the budget still exhausted", async (t) => {
  const context = fixture();
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "ap-candidate-closure-v2-"));
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
  context.session.workspacePath = temporaryRoot;
  const root = path.join(temporaryRoot, "autophysicist-output", context.session.id);
  const boardPath = path.join(root, "ideas", "idea_report.json");
  await mkdir(path.dirname(boardPath), { recursive: true });
  await writeFile(boardPath, JSON.stringify({ ideas: context.session.workflow.ideas }));
  context.internal.activateCanonicalRepairPacket = (OrchestratorService.prototype as unknown as Internals).activateCanonicalRepairPacket;
  let session = await context.service.advanceResearchWorkflow(context.session, [], "close");
  session = await context.service.advanceResearchWorkflow(session, [context.model], "2", context.model.id);
  const packet = session.workflow.activeRepairPacket!;
  const { receipt } = await context.internal.prepareManualCanonicalRepairReceipt(session, { repairReceipt: {
    addressedIssueIds: [], unresolvedIssueIds: packet.issues.map(issue => issue.id), revisedArtifactIds: ["revised-five-board"],
    effectiveChangeStatus: "changed",
    revisionEvidence: [{ artifactId: "revised-five-board", changeKind: "content_changed", summary: "The API revised all five candidates; the prior failed Novelty finding still needs its source-gate recheck." }],
  } }, "Idea Generation", context.model.id);
  assert.equal(receipt.schemaVersion, "autophysicist-repair-receipt-v2");
  assert.equal(receipt.payloadBinding, undefined, "Pending explanation is not an accepted payload proof.");
  const prepared = await context.internal.prepareCanonicalRepairPromotion(session, {
    sessionId: session.id, scope: "accepted-five-board", repairId: packet.repairId, packetSha256: packet.packetSha256,
    normalizedTargetStage: "idea generation", packet, receipt, receiptNeedsCommit: true,
  });
  const revisedIdeas = session.workflow.ideas.map(idea => ({ ...idea, summary: `${idea.summary} New explicitly authorized bounded comparison.` }));
  const candidatePath = path.join(root, "revised-board-candidate.json");
  await writeFile(candidatePath, JSON.stringify({ ideas: revisedIdeas }));
  const candidate = structuredClone(session);
  try {
    session = await promoteValidatedWorkflowFiles([{ sourcePath: candidatePath, targetPath: boardPath }, ...prepared.entries], {
      commit: async () => {
        context.internal.clearWorkflowArtifactsAfterIdeaBoardChange(candidate.workflow);
        candidate.workflow.ideas = revisedIdeas;
        candidate.workflow.ideaLedger = [];
        candidate.workflow.rejectedIdeaIds = [];
        candidate.workflow.topIdeaIds = revisedIdeas.map(idea => idea.id);
        candidate.workflow.stage = "idea_generation_confirmation";
        context.internal.applyCanonicalRepairReceiptState(candidate, packet, receipt, prepared.relativePacketPath, prepared.relativeReceiptPath);
        return candidate;
      },
    });
  } finally { await prepared.cleanup(); }
  const accepted = session.workflow.activeRepairReceipt!;
  assert.equal(accepted.schemaVersion, "autophysicist-repair-receipt-v2");
  assert.equal(accepted.effectiveChangeStatus, "changed");
  assert.equal(accepted.payloadBinding?.hashDomain, "autophysicist-repair-target-payload-v1");
  assert.equal(accepted.payloadBinding?.sessionId, session.id);
  assert.equal(accepted.payloadBinding?.repairId, packet.repairId);
  assert.equal(accepted.payloadBinding?.packetSha256, packet.packetSha256);
  assert.deepEqual(accepted.payloadBinding?.changedArtifactPaths, ["ideas/idea_report.json"]);
  assert.notEqual(accepted.payloadBinding!.before.payloadSha256, accepted.payloadBinding!.after.payloadSha256);
  assert.equal(accepted.revisionEvidence[0].beforeSha256, accepted.payloadBinding!.before.payloadSha256);
  assert.equal(accepted.revisionEvidence[0].afterSha256, accepted.payloadBinding!.after.payloadSha256);
  assert.equal(session.workflow.activeRepairPacket?.status, "receipt_recorded");
  assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 1);
  const receiptPath = path.join(root, "repairs", packet.repairId, "repair-receipt.json");
  const acceptedBytes = await readFile(receiptPath);
  assert.deepEqual(JSON.parse(acceptedBytes.toString("utf8")), accepted);
  session.autoResearchEnabled = true;
  Object.assign(context.session, session); // The resume reader observes the newly accepted disk checkpoint.
  await context.internal.resumeWorkflowAutomationInner(context.session, [context.model], context.model.id);
  assert.deepEqual(context.started, ["idea_check"]);
  assert.equal(context.session.workflow.candidateNoveltyClosure?.status, "reopened");
  assert.equal(context.session.workflow.validationGateRepairRounds?.novelty_context_check, 1);
  assert.equal(context.session.workflow.activeRepairPacket?.status, "receipt_recorded", "Only fresh source-gate acceptance may close this repair.");
  assert.deepEqual(await readFile(receiptPath), acceptedBytes);
  assert.deepEqual(context.manualRoutes, ["Idea Generation"]);
});

test("actual storage save preserves terminal closure across stale writes and does not swallow malformed latest markers", async (t) => {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "ap-candidate-closure-storage-"));
  const originalDirectory = process.cwd();
  t.after(async () => { process.chdir(originalDirectory); await rm(temporaryRoot, { recursive: true, force: true }); });
  await mkdir(path.join(temporaryRoot, "server"));
  process.chdir(path.join(temporaryRoot, "server"));
  const { StorageService } = await import(`../src/services/storage.js?candidate-closure=${Date.now()}`);
  const storage = new StorageService();
  const context = fixture();
  context.session.workspacePath = path.join(temporaryRoot, "workspace");
  context.session.createdAt = new Date().toISOString();
  context.session.updatedAt = context.session.createdAt;
  const original = await storage.saveSession(context.session);
  const stale = structuredClone(original);
  const closed = await context.service.advanceResearchWorkflow(original, [], "close");
  const accepted = await storage.saveSession(closed);
  stale.autoResearchEnabled = true;
  stale.workflow.stage = "idea_selected";
  stale.workflow.validationGateRepairRounds = {};
  const afterStale = await storage.saveSession(stale);
  assert.equal(afterStale.workflow.candidateNoveltyClosure?.status, "closed");
  assert.equal(afterStale.workflow.stage, "final_report");
  assert.equal(afterStale.autoResearchEnabled, false);
  assert.equal(afterStale.workflow.validationGateRepairRounds?.novelty_context_check, 1);
  const reopened = structuredClone(accepted); // Deliberately older than the inert stale-write save.
  reopened.workflow.candidateNoveltyClosure = {
    ...reopened.workflow.candidateNoveltyClosure!, status: "reopened",
    reopenedAt: new Date().toISOString(), reopenRepairId: "explicit-operator-reopen",
  };
  reopened.workflow.stage = "idea_generation_confirmation";
  const resumed = await storage.saveSession(reopened);
  assert.equal(resumed.workflow.candidateNoveltyClosure?.status, "reopened");
  assert.equal(resumed.workflow.stage, "idea_generation_confirmation", "Explicit reopen survives stale-snapshot protection.");
  const lateClosed = await storage.saveSession(accepted);
  assert.equal(lateClosed.workflow.candidateNoveltyClosure?.status, "reopened");
  assert.equal(lateClosed.workflow.stage, "idea_generation_confirmation");
  const malformed = structuredClone(accepted);
  malformed.workflow.candidateNoveltyClosure!.artifactSha256 = "invalid";
  const persistedPath = path.join(temporaryRoot, "app-data", "sessions", `${original.id}.json`);
  await writeFile(persistedPath, JSON.stringify(malformed));
  const before = await readFile(persistedPath);
  await assert.rejects(() => storage.saveSession(stale), /closure control record is malformed/);
  assert.deepEqual(await readFile(persistedPath), before, "A malformed terminal is not an absent session and may not be overwritten.");
});

test("Auto resume returns a completed candidate repair to Novelty revalidation without generating another board", async () => {
  const { internal, session, model, started } = fixture();
  session.workflow.stage = "idea_selected";
  session.autoResearchEnabled = true;
  const decision = session.workflow.pendingValidationGateDecision!;
  session.workflow.activeRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1", repairId: "exact-candidate-board-repair",
    sourceGateId: "novelty_context_check", sourceGateLabel: "Novelty Context Check",
    targetRoute: "Idea Generation", targetStage: "idea_generation_confirmation",
    mode: "manual", attempt: 1, maxAttempts: 1, summary: decision.summary,
    issues: [{ id: "candidate-issue-1", text: decision.issues[0] }], verdictArtifacts: [],
    packetSha256: "b".repeat(64), status: "receipt_recorded",
    createdAt: "2026-09-07T00:04:00.000Z", updatedAt: "2026-09-07T00:05:00.000Z",
  };
  session.workflow.activeRepairReceipt = {
    schemaVersion: "autophysicist-repair-receipt-v1", repairId: "exact-candidate-board-repair",
    reviewedPacketSha256: "b".repeat(64), reviewedVerdictHashes: [],
    addressedIssueIds: ["candidate-issue-1"], unresolvedIssueIds: [],
    revisedArtifactIds: ["revised-five-candidate-board"], stageLabel: "Idea Generation",
    createdAt: "2026-09-07T00:05:00.000Z",
  };
  const receipt = structuredClone(session.workflow.activeRepairReceipt);
  await internal.resumeWorkflowAutomationInner(session, [model], model.id);
  assert.deepEqual(started, ["idea_check"]);
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
  assert.equal(session.workflow.stage, "idea_check_confirmation");
  assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 1);
  assert.equal(session.workflow.activeRepairPacket?.status, "receipt_recorded");
  assert.deepEqual(session.workflow.activeRepairReceipt, receipt);
  assert.equal(session.workflow.selectedIdeaId, undefined);
  assert.equal(session.workflow.ideaSelectionContract, undefined);
  assert.equal(session.workflow.ideas.length, 5);
});
