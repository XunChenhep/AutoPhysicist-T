import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  OrchestratorService,
  buildStageRerunOperatorDecisionMessage,
  collectStageRerunFailureDefects,
  recordStageRerunFailure,
  resetStageRerunFuseForCommittedKind,
  resolveSpentStageRerunOperatorDecisionKind,
  resolveStageRerunCheckpointKind,
  resolveStageRerunDegradeRoute,
  stageRerunDegradedArtifactDirectiveArmed,
} from "../src/services/orchestrator.js";
import {
  CARRIED_CAVEAT_RECORD_ORIGIN_SITE_NOTE,
  PROGRAM_DATA_PREPARATION_STAGE_RERUN_KIND,
  STAGE_RERUN_OPERATOR_DECISION_KINDS,
  appendCarriedCaveatWithRecord,
  appendDegradedArtifactRunProvenanceToLabel,
  buildCarriedCaveatPromptRecords,
  collectDegradedArtifactRunRecordsByArtifactPath,
  extractStageFailureIssueLines,
  normalizeCarriedCaveatRecords,
  stageRerunFailureLabelsAdmitStage,
  syncCarriedCaveatRecords,
} from "../src/services/workflow/stageRerunFuse.js";
import { buildFinalReportWorkflowStatusSnapshot } from "../src/services/finalReport.js";
import { WorkflowArtifactContractError, workflowArtifactContractError } from "../src/services/manualReviewContract.js";
import { buildManuscriptCitationFacts, type ManuscriptCitationFacts } from "../src/services/manuscriptReviewEvidence.js";
import { MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS } from "../src/services/manuscriptReviewRouting.js";
import {
  compareWorkflowProgressForPersistence,
  mergeMonotonicWorkflowCounters,
  mergeProtectedWorkflowForPersistence,
  normalizeWorkflow,
  resolveAutoResearchEnabledForPersistence,
} from "../src/services/storage.js";
import type {
  ModelConfig,
  ResearchCitationPlanEntry,
  ResearchSession,
  ResearchWorkflowDegradedArtifactRunRecord,
  ResearchWorkflowNavigatorProjection,
  ResearchWorkflowState,
} from "../src/types.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const relayArchive = path.join(repoRoot, "app-data", "live-api", "claude", "done");
const orchestratorPath = path.resolve("src/services/orchestrator.ts");
const orchestratorText = fs.readFileSync(orchestratorPath, "utf8");
const storageText = fs.readFileSync(path.resolve("src/services/storage.ts"), "utf8");
const serverTypesPath = path.resolve("src/types.ts");
const clientTypesPath = path.join(repoRoot, "src/types.ts");
const serverTypesText = fs.readFileSync(serverTypesPath, "utf8");
const clientTypesText = fs.readFileSync(clientTypesPath, "utf8");
const charterText = fs.readFileSync(path.join(repoRoot, "docs/archive/autophysicist-design-charter-v3-2.0.md"), "utf8");
const promptCatalogText = fs.readFileSync(path.join(repoRoot, "docs/autophysicist_workflow_prompts.txt"), "utf8");
const sourceFile = ts.createSourceFile(orchestratorPath, orchestratorText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

function methodText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    for (const member of statement.members) {
      if (ts.isMethodDeclaration(member) && member.name.getText(sourceFile) === name) {
        return member.getText(sourceFile);
      }
    }
  }
  assert.fail(`Method ${name} was not found.`);
}

function functionText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.getText(sourceFile) === name) {
      return statement.getText(sourceFile);
    }
  }
  assert.fail(`Function ${name} was not found.`);
}

const NOW = "2026-09-03T00:00:00.000Z";

function baseWorkflow(overrides: Partial<ResearchWorkflowState> = {}): ResearchWorkflowState {
  return {
    stage: "program_plan_feedback_choice",
    topicPrompt: "",
    topicNotes: [],
    topicSummary: "",
    potentialDirections: [],
    documentSummary: "",
    literatureSurveyNotes: [],
    ideas: [],
    ideaLedger: [],
    plans: [],
    derivations: [],
    dataArtifacts: [],
    programPlans: [],
    programs: [],
    papers: [],
    literatureReferences: [],
    literatureCitationPlan: [],
    literatureSurveyRound: 0,
    activeResearchTargetSignature: "researchTargetSignature_v1:fixture-target",
    ...overrides,
  } as unknown as ResearchWorkflowState;
}

function baseSession(workflow: ResearchWorkflowState, overrides: Partial<ResearchSession> = {}): ResearchSession {
  return {
    id: "stage-rerun-fuse-session",
    title: "Stage rerun fuse accounting",
    createdAt: NOW,
    updatedAt: NOW,
    workspacePath: "C:\\temporary-workspace",
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow,
    authors: [],
    documents: [],
    messages: [],
    activity: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
    ...overrides,
  } as unknown as ResearchSession;
}

/** In-memory storage stub: messages and activity are recorded the way the real store records them. */
function stubStorage(root: string, persisted: { session: ResearchSession }) {
  return {
    loadSettings: async () => ({ workspacePath: root }),
    appendMessage: (session: ResearchSession, payload: Record<string, unknown>) => {
      const message = { id: randomUUID(), createdAt: new Date().toISOString(), ...payload };
      session.messages.push(message as never);
      return message;
    },
    logMessageActivity: () => undefined,
    appendActivity: (session: ResearchSession, payload: Record<string, unknown>) => {
      const activity = { id: randomUUID(), createdAt: new Date().toISOString(), ...payload };
      session.activity.unshift(activity as never);
      return activity;
    },
    retitleFromFirstUserMessage: () => undefined,
    saveSession: async (session: ResearchSession) => {
      persisted.session = session;
      return session;
    },
    getSession: async () => persisted.session,
    readSessionAuthorityRecord: async () => structuredClone(persisted.session),
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
  };
}

// ---------------------------------------------------------------------------------------
// Operator-decision kinds, degrade routes, and the label-refined arming predicate
// ---------------------------------------------------------------------------------------

test("operator-decision kinds neither degrade forward nor arm the degraded-artifact directive", () => {
  assert.deepEqual(
    [...STAGE_RERUN_OPERATOR_DECISION_KINDS].sort(),
    [
      "claim_reconciliation",
      "evidence_ledger",
      "final_report",
      "journal_fit_review",
      "manuscript_draft",
      "manuscript_review",
      "program_data_preparation",
    ],
  );
  // The route table keeps its review entries (other tests pin them); the resolver overrides them.
  const tableStart = orchestratorText.indexOf("const STAGE_RERUN_DEGRADE_ROUTES");
  const table = orchestratorText.slice(tableStart, orchestratorText.indexOf("\n};", tableStart));
  assert.match(table, /^ {2}manuscript_review: \{/m);
  assert.match(table, /^ {2}journal_fit_review: \{/m);
  assert.equal(resolveStageRerunDegradeRoute("manuscript_review"), undefined);
  assert.equal(resolveStageRerunDegradeRoute("journal_fit_review"), undefined);
  assert.equal(resolveStageRerunDegradeRoute("evidence_ledger"), undefined);
  assert.equal(resolveStageRerunDegradeRoute("claim_reconciliation"), undefined);
  assert.equal(resolveStageRerunDegradeRoute("computation_review")?.continueStage, "evidence_ledger");
  assert.equal(resolveStageRerunDegradeRoute("research_target_contract")?.continueStage, "claim_evidence_contract");
  for (const kind of ["manuscript_draft", "manuscript_review", "journal_fit_review", "final_report", "evidence_ledger", "claim_reconciliation"] as const) {
    assert.equal(stageRerunDegradedArtifactDirectiveArmed(kind, 3), false, `${kind} is never armed`);
  }
  assert.equal(stageRerunDegradedArtifactDirectiveArmed("program", 2), true);
  assert.equal(stageRerunDegradedArtifactDirectiveArmed("program_plan", 3), true);
  assert.equal(stageRerunDegradedArtifactDirectiveArmed("program_plan", 1), false);
  // The background failure site takes the route through the resolver and marks the decision.
  const failureSite = orchestratorText.slice(orchestratorText.indexOf("let stageRerunFuseTripped = false;"));
  const routeAt = failureSite.indexOf("const degradeRoute = stageRerunFuseTripped ? resolveStageRerunDegradeRoute(kind) : undefined;");
  assert.ok(routeAt >= 0, "the spent route is resolved through the operator-decision override");
  assert.match(failureSite.slice(routeAt, routeAt + 1500), /originSite: "stage_rerun_fuse",/);
  assert.match(failureSite.slice(routeAt), /const operatorDecisionMessageBase = stageRerunOperatorDecision\s*\? buildStageRerunOperatorDecisionMessage\(/);
  assert.match(failureSite.slice(routeAt), /!stageRerunOperatorDecision &&\s*degradedAttemptExhausted && latestSession\.autoResearchEnabled/);
});

test("program_plan=3 with labels ['Program Planning Handoff'] arms only the handoff call, never the Programming Plan call", () => {
  const labels = ["Program Planning Handoff"];
  assert.equal(stageRerunFailureLabelsAdmitStage(labels, "Programming Plan"), false);
  assert.equal(stageRerunFailureLabelsAdmitStage(labels, "Program Planning Handoff"), true);
  assert.equal(stageRerunFailureLabelsAdmitStage(labels, "Program Planning Handoff [JSON phase]"), true, "call-phase suffixes do not change the call");
  assert.equal(stageRerunFailureLabelsAdmitStage([], "Programming Plan"), true, "no labels keeps the kind-level behaviour");
  assert.equal(stageRerunFailureLabelsAdmitStage(undefined, "Programming Plan"), true);
  assert.equal(stageRerunFailureLabelsAdmitStage(labels, undefined), true, "an unlabelled call is judged at kind level");
  assert.equal(
    stageRerunDegradedArtifactDirectiveArmed("program_plan", 3, { stageLabel: "Programming Plan", failedStageLabels: labels }),
    false,
  );
  assert.equal(
    stageRerunDegradedArtifactDirectiveArmed("program_plan", 3, { stageLabel: "Program Planning Handoff", failedStageLabels: labels }),
    true,
  );
});

test("the audit options arm the directive by kind, budget, route, operator decision, and the failed call label (4bfdf3e4 shape)", async () => {
  const buildService = (workflow: ResearchWorkflowState) => {
    const persisted = { session: baseSession(workflow) };
    const service = new OrchestratorService(stubStorage("C:\\temporary-workspace", persisted) as never, {} as never, {} as never, {} as never);
    Object.assign(service as unknown as Record<string, unknown>, {
      recoverValidationRepairLineageForStage: async () => undefined,
      createCanonicalRepairOperationScope: () => "scope-fixture",
      buildCanonicalRepairPrompt: async () => undefined,
    });
    const internal = service as unknown as {
      getWorkflowCompletionAuditOptions(
        session: ResearchSession,
        stageLabel: string,
      ): Promise<{ degradedArtifactDirective?: string; degradedArtifactDirectiveContext?: { generationKind: string; failedRounds: number } }>;
    };
    return { session: persisted.session, internal };
  };
  const failedRun = {
    id: "run-program-plan-4",
    kind: "program_plan",
    status: "failed",
    participantModelIds: ["chair"],
    chairAiModelId: "chair",
    startedAt: NOW,
    updatedAt: NOW,
    finishedAt: NOW,
    lastProgressAt: NOW,
  };
  // The live shape: three Program Planning Handoff failures counted under program_plan.
  const labelled = buildService(baseWorkflow({
    generationRun: structuredClone(failedRun) as never,
    stageRerunFailures: { program_plan: 3 },
    stageRerunFailureStageLabels: { program_plan: ["Program Planning Handoff"] },
  }));
  const planOptions = await labelled.internal.getWorkflowCompletionAuditOptions(labelled.session, "Programming Plan");
  assert.equal(planOptions.degradedArtifactDirective, undefined, "the Programming Plan call is not wrapped in the directive");
  assert.equal(planOptions.degradedArtifactDirectiveContext, undefined);
  const handoffOptions = await labelled.internal.getWorkflowCompletionAuditOptions(labelled.session, "Program Planning Handoff");
  assert.match(handoffOptions.degradedArtifactDirective ?? "", /DEGRADED-ARTIFACT DIRECTIVE/);
  assert.deepEqual(handoffOptions.degradedArtifactDirectiveContext, { generationKind: "program_plan", failedRounds: 3 });
  // Legacy sessions without labels keep the kind-level arming.
  const unlabelled = buildService(baseWorkflow({
    generationRun: structuredClone(failedRun) as never,
    stageRerunFailures: { program_plan: 3 },
  }));
  const legacyOptions = await unlabelled.internal.getWorkflowCompletionAuditOptions(unlabelled.session, "Programming Plan");
  assert.match(legacyOptions.degradedArtifactDirective ?? "", /DEGRADED-ARTIFACT DIRECTIVE/);
  // An operator-decision kind past its budget is never armed.
  const reviewKind = buildService(baseWorkflow({
    generationRun: { ...structuredClone(failedRun), kind: "manuscript_review" } as never,
    stageRerunFailures: { manuscript_review: 3 },
  }));
  const reviewOptions = await reviewKind.internal.getWorkflowCompletionAuditOptions(reviewKind.session, "Manuscript Review");
  assert.equal(reviewOptions.degradedArtifactDirective, undefined);
});

// ---------------------------------------------------------------------------------------
// Counting: apply-time contract failures, labels on the error, exclusions
// ---------------------------------------------------------------------------------------

test("recordStageRerunFailure counts genuine failures with the error's typed stage label and skips transient or stop errors", () => {
  const workflow = baseWorkflow();
  const first = recordStageRerunFailure(workflow, "program_plan", {
    error: workflowArtifactContractError("Program Planning Handoff remained mechanically incomplete after one API repair: x", undefined, "Program Planning Handoff"),
  });
  assert.deepEqual(first, { counted: true, rounds: 1, tripped: false });
  assert.deepEqual(workflow.stageRerunFailureStageLabels, { program_plan: ["Program Planning Handoff"] });
  const second = recordStageRerunFailure(workflow, "program_plan", {
    error: new WorkflowArtifactContractError("Programming Plan remained mechanically incomplete after one API repair: y", { stageLabel: "Programming Plan [JSON phase]" }),
    stageLabel: "ignored when the error carries a label",
  });
  assert.deepEqual(second, { counted: true, rounds: 2, tripped: true });
  assert.deepEqual(workflow.stageRerunFailureStageLabels, { program_plan: ["Program Planning Handoff", "Programming Plan"] });
  const transient = recordStageRerunFailure(workflow, "program_plan", { error: new Error("fetch failed: socket hang up") });
  assert.deepEqual(transient, { counted: false, rounds: 2, tripped: true });
  const stopped = recordStageRerunFailure(workflow, "program_plan", { error: new Error("The request was stopped by the user") });
  assert.equal(stopped.counted, false);
  assert.equal(workflow.stageRerunFailures?.program_plan, 2);
  // A site label is used when the error carries none; the stage label is never parsed from text.
  recordStageRerunFailure(workflow, "manuscript_review", { error: new Error("Manuscript Review evidence schema is incomplete"), stageLabel: "Manuscript Review" });
  assert.deepEqual(workflow.stageRerunFailureStageLabels?.manuscript_review, ["Manuscript Review"]);
  const error = workflowArtifactContractError("message", undefined, "  Manuscript Review ");
  assert.equal(error.stageLabel, "Manuscript Review");
  assert.equal(workflowArtifactContractError("message").stageLabel, undefined);
  // The generic transport throw site sets the label as a typed field.
  assert.match(
    orchestratorText,
    /throw workflowArtifactContractError\(\s*`\$\{stageLabel\} remained mechanically incomplete after one API repair: \$\{artifactJsonIssues\.join\("; "\)\}`,\s*undefined,\s*stageLabel,\s*\);/,
  );
});

test("every listed apply-time contract site counts into the fuse and the manual review sites carry their labels", () => {
  const persist = methodText("persistManualReviewContractFailure");
  assert.match(persist, /this\.recordApplyTimeStageRerunFailure\(session, options\.kind, \{\s*error: options\.error,\s*stageLabel: options\.stageLabel,\s*\}\)/);
  assert.match(persist, /const message = fuse\.decisionMessage \?\? \[/);
  assert.match(methodText("applyManualManuscriptReview"), /stageLabel: MANUSCRIPT_REVIEW_STAGE_LABEL,/);
  assert.match(methodText("applyManualJournalFitReview"), /stageLabel: "Journal-Fit Review",/);
  assert.match(methodText("applyManualFinalReport"), /stageLabel: "Final Report",/);
  assert.match(methodText("applyManualEvidenceLedgerWithoutRepairScopeCleanup"), /this\.recordApplyTimeStageRerunFailure\(session, "evidence_ledger", \{/);
  assert.match(methodText("applyManualClaimReconciliationWithoutRepairScopeCleanup"), /this\.recordApplyTimeStageRerunFailure\(session, "claim_reconciliation", \{/);
  assert.match(methodText("applyManualComputationReviewWithoutRepairScopeCleanup"), /this\.recordApplyTimeStageRerunFailure\(session, "computation_review", \{/);
  assert.match(methodText("applyManualManuscriptDraftWithoutRepairRollback"), /this\.recordApplyTimeStageRerunFailure\(session, "manuscript_draft", \{/);
  assert.match(methodText("applyProgramDataPreparationWithoutRepairRollback"), /this\.recordApplyTimeStageRerunFailure\(session, PROGRAM_DATA_PREPARATION_STAGE_RERUN_KIND, \{/);
  assert.match(methodText("applyProgramDataPreparationWithoutRepairRollback"), /resetStageRerunFuseForCommittedKind\(session, PROGRAM_DATA_PREPARATION_STAGE_RERUN_KIND\)/);
  assert.match(methodText("resumeWorkflowAutomationInner"), /this\.recordApplyTimeStageRerunFailure\(currentSession, failedKind, \{/);
  // The counting helper applies the same exclusions the background site applies.
  const counter = functionText("recordStageRerunFailure");
  assert.match(counter, /isTransientWorkflowProviderError\(input\.error\) \|\| isStopLikeWorkflowError\(input\.error\)/);
});

// ---------------------------------------------------------------------------------------
// Reset: single helper, degraded record first, labels cleared, epoch last, messages pruned
// ---------------------------------------------------------------------------------------

test("a manual Program Planning commit resets the spent program_plan fuse and writes degradedArtifactRuns", async () => {
  const persisted = { session: baseSession(baseWorkflow({
    generationRun: {
      id: "run-failed",
      kind: "program_plan",
      status: "failed",
      participantModelIds: ["chair"],
      chairAiModelId: "chair",
      startedAt: NOW,
      updatedAt: NOW,
      finishedAt: NOW,
      lastProgressAt: NOW,
    } as never,
    stageRerunFailures: { literature: 1, program_plan: 3 },
    stageRerunFailureStageLabels: { program_plan: ["Program Planning Handoff"], literature: ["Literature Survey"] },
    stageRerunFuseResetEpochs: { idea_generation: 1 },
  })) };
  persisted.session.messages.push(
    { id: "m1", role: "assistant", createdAt: NOW, modelId: "chair", content: "\\subsubsection*{Programming Plan Needs Retry}\nChairAI could not finish.\\par\n\n\\noindent \\textbf{Issue:} Program Planning Handoff remained mechanically incomplete after one API repair: coverageManifest does not classify current-call artifact a\\par" } as never,
    { id: "m2", role: "assistant", createdAt: NOW, modelId: "chair", content: "\\subsubsection*{program planning Degraded Artifact Also Failed}\n\\noindent \\textbf{Last issue:} Program Planning Handoff remained mechanically incomplete after one API repair: inputFileRoles hash mismatch\\par" } as never,
    { id: "m3", role: "assistant", createdAt: NOW, modelId: "chair", content: "### Literature Survey Needs Retry\nIssue: unrelated kind\n" } as never,
  );
  const service = new OrchestratorService(stubStorage("C:\\temporary-workspace", persisted) as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    finishManualStageArtifact(session: ResearchSession, options: Record<string, unknown>): Promise<ResearchSession>;
  };
  const saved = await internal.finishManualStageArtifact(persisted.session, {
    modelId: "chair",
    run: { kind: "program_plan", modelId: "chair", nowIso: NOW, summary: "API-authored Programming Plan completed." },
    message: "### Programming Plan Completed",
  });
  const workflow = saved.workflow;
  assert.equal(workflow.generationRun?.status, "completed");
  assert.deepEqual(workflow.stageRerunFailures, { literature: 1 }, "the committed kind's count is erased; other kinds keep theirs");
  assert.deepEqual(workflow.stageRerunFailureStageLabels, { literature: ["Literature Survey"] }, "the committed kind's labels go with the count");
  assert.deepEqual(workflow.stageRerunFuseResetEpochs, { idea_generation: 1, program_plan: 1 }, "the reset epoch advances");
  assert.equal(workflow.degradedArtifactRuns?.length, 1);
  assert.equal(workflow.degradedArtifactRuns?.[0]?.generationKind, "program_plan");
  assert.equal(workflow.degradedArtifactRuns?.[0]?.runId, workflow.generationRun?.id);
  assert.equal(workflow.degradedArtifactRuns?.[0]?.failedRounds, 3);
  assert.equal(workflow.degradedArtifactRuns?.[0]?.directive, "degraded_artifact");
  assert.match(workflow.degradedArtifactRuns?.[0]?.committedAt ?? "", /^\d{4}-\d{2}-\d{2}T/);
  // The kind's failure checkpoints resolve with the commit; other kinds' messages stay.
  const headings = saved.messages.map((message) => message.content.split("\n")[0]);
  assert.ok(!headings.some((heading) => /Programming Plan Needs Retry/.test(heading)));
  assert.ok(headings.some((heading) => /Literature Survey Needs Retry/.test(heading)));
  // Idempotent: a second commit of the kind with no count writes nothing more.
  const before = structuredClone(saved.workflow);
  resetStageRerunFuseForCommittedKind(saved, "program_plan", "run-2");
  assert.deepEqual(saved.workflow.degradedArtifactRuns, before.degradedArtifactRuns);
  assert.deepEqual(saved.workflow.stageRerunFuseResetEpochs, before.stageRerunFuseResetEpochs);
});

test("the Program Data Preparation pseudo-kind is counted, never armed, and reset by an accepted preparation", () => {
  const session = baseSession(baseWorkflow({ stage: "program_data_preparation" }));
  session.messages.push({
    id: "m1", role: "assistant", createdAt: NOW, modelId: "chair",
    content: "\\subsubsection*{Program Data Preparation Needs Retry}\nThe API did not return a usable artifact.\\par\nIssue: dataBindingManifest.program\\_plan\\_id must match the active Programming Plan ID\\par",
  } as never);
  const first = recordStageRerunFailure(session.workflow, PROGRAM_DATA_PREPARATION_STAGE_RERUN_KIND, {
    error: new Error("dataBindingManifest.program_plan_id must match the active Programming Plan ID"),
    stageLabel: "Program Data Preparation",
  });
  assert.deepEqual(first, { counted: true, rounds: 1, tripped: false });
  assert.deepEqual(collectStageRerunFailureDefects(session, PROGRAM_DATA_PREPARATION_STAGE_RERUN_KIND), [
    "dataBindingManifest.program\\_plan\\_id must match the active Programming Plan ID",
  ]);
  const record = resetStageRerunFuseForCommittedKind(session, PROGRAM_DATA_PREPARATION_STAGE_RERUN_KIND);
  assert.equal(record, undefined, "an operator-decision kind never records a degraded run");
  assert.deepEqual(session.workflow.stageRerunFailures, {});
  assert.deepEqual(session.workflow.stageRerunFuseResetEpochs, { [PROGRAM_DATA_PREPARATION_STAGE_RERUN_KIND]: 1 });
  assert.equal(session.messages.length, 0, "the pseudo-kind's failure checkpoint is pruned on acceptance");
});

// ---------------------------------------------------------------------------------------
// 4bfdf3e4 regression: the commit-time reset was swallowed by stale-session protection
// ---------------------------------------------------------------------------------------

function persistedProgramPlanShape(): ResearchWorkflowState {
  // Exact persisted shape of session 4bfdf3e4 after "Program Plan Ready": the count of the
  // committed kind is still armed, no reset epoch exists for it, and no degraded run was
  // recorded, although the run had committed through the background finalize.
  return baseWorkflow({
    stage: "program_plan_feedback_choice",
    generationRun: {
      id: "run-program-plan-committed",
      kind: "program_plan",
      status: "completed",
      participantModelIds: ["claude-live"],
      chairAiModelId: "claude-live",
      startedAt: NOW,
      updatedAt: NOW,
      finishedAt: NOW,
      lastProgressAt: NOW,
    } as never,
    stageRerunFailures: { literature: 1, program_plan: 3 },
    stageRerunFuseResetEpochs: { claim_evidence_contract: 1, research_target_contract: 1, idea_confirm: 1, idea_generation: 1 },
    degradedArtifactRuns: undefined,
  });
}

test("regression 4bfdf3e4: a reset saved through the protected merge was discarded together with its degraded record, and the overlay now carries both", () => {
  const latestOnDisk = persistedProgramPlanShape();
  const incoming = structuredClone(latestOnDisk);
  const session = baseSession(incoming);
  const record = resetStageRerunFuseForCommittedKind(session, "program_plan", "run-program-plan-committed");
  assert.equal(record?.failedRounds, 3);
  assert.deepEqual(incoming.stageRerunFailures, { literature: 1 });
  assert.equal(incoming.stageRerunFuseResetEpochs?.program_plan, 1);
  // Reproduction of the swallow: stale-session protection prefers the fresher snapshot for
  // every ordinary field, so the protected workflow no longer carries the reset or the record,
  // and the monotonic merge that follows sees the armed count on both sides.
  const protectedWorkflow = mergeProtectedWorkflowForPersistence(latestOnDisk, incoming);
  const swallowed = mergeMonotonicWorkflowCounters(latestOnDisk, protectedWorkflow);
  assert.equal(swallowed.stageRerunFailures?.program_plan, 3, "the reset is lost without the overlay");
  assert.equal(swallowed.stageRerunFuseResetEpochs?.program_plan, undefined);
  assert.equal(swallowed.degradedArtifactRuns, undefined, "the degraded record is lost with it");
  // The fix: the caller's fuse fields and degraded records ride an overlay into the merge, so
  // the epoch decides the count and the record is appended.
  const overlay = {
    stageRerunFailures: incoming.stageRerunFailures,
    stageRerunFuseResetEpochs: incoming.stageRerunFuseResetEpochs,
    stageRerunFailureStageLabels: incoming.stageRerunFailureStageLabels,
    degradedArtifactRuns: incoming.degradedArtifactRuns,
  };
  const carried = mergeMonotonicWorkflowCounters(latestOnDisk, { ...protectedWorkflow, ...overlay });
  assert.equal(carried.stageRerunFailures?.program_plan, undefined, "the reset wins by epoch");
  assert.equal(carried.stageRerunFailures?.literature, 1);
  assert.equal(carried.stageRerunFuseResetEpochs?.program_plan, 1);
  assert.equal(carried.degradedArtifactRuns?.length, 1);
  assert.equal(carried.degradedArtifactRuns?.[0]?.runId, "run-program-plan-committed");
  const saveSite = storageText.slice(storageText.indexOf("const incomingCanonicalRepairState = {"), storageText.indexOf("let sessionToPersist = session;"));
  for (const field of ["stageRerunFailures", "stageRerunFuseResetEpochs", "stageRerunFailureStageLabels", "degradedArtifactRuns"]) {
    assert.match(saveSite, new RegExp(`${field}: session\\.workflow\\.${field},`), `${field} rides the overlay into the monotonic merge`);
  }
});

test("regression 4bfdf3e4 (real store): a fuse reset saved from a stale snapshot survives a concurrent revision bump", async (t) => {
  const originalWorkingDirectory = process.cwd();
  const isolatedRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-fuse-reset-persistence-"));
  const isolatedServerDirectory = path.join(isolatedRoot, "server");
  await fs.promises.mkdir(isolatedServerDirectory, { recursive: true });
  process.chdir(isolatedServerDirectory);
  t.after(async () => {
    process.chdir(originalWorkingDirectory);
    await fs.promises.rm(isolatedRoot, { recursive: true, force: true }).catch(() => undefined);
  });
  const { StorageService } = await import(`../src/services/storage.js?fuse-reset-persistence=${Date.now()}-${Math.random()}`);
  const storage = new StorageService();
  const sessionId = "fuse-reset-persistence";
  const initial = baseSession(persistedProgramPlanShape(), { id: sessionId, workspacePath: path.join(isolatedRoot, "workspace") });
  await fs.promises.mkdir(initial.workspacePath, { recursive: true });
  await storage.saveSession(initial as never);
  // The continuation's read happens here ...
  const staleSnapshot = await storage.readSession(sessionId);
  // ... and a concurrent writer advances the workflow (a newer revision with more progress,
  // which is exactly what stale-session protection prefers) before the reset is saved.
  await new Promise((resolve) => setTimeout(resolve, 10));
  const concurrent = await storage.readSession(sessionId);
  concurrent.workflow.stage = "program_data_preparation";
  concurrent.workflow.topicNotes = ["concurrent writer"];
  await storage.saveSession(concurrent as never);
  const bumped = await storage.readSession(sessionId);
  assert.ok((bumped.workflowRevision ?? 0) > (staleSnapshot.workflowRevision ?? 0), "the concurrent save is newer");
  assert.ok(compareWorkflowProgressForPersistence(bumped.workflow, staleSnapshot.workflow) > 0, "the concurrent save carries more progress");
  // The stale snapshot carries the commit-time reset and its degraded record.
  resetStageRerunFuseForCommittedKind(staleSnapshot, "program_plan", "run-program-plan-committed");
  await storage.saveSession(staleSnapshot as never);
  const reloaded = await storage.readSession(sessionId);
  assert.equal(reloaded.workflow.stage, "program_data_preparation", "the protected merge kept the fresher snapshot's ordinary fields");
  assert.deepEqual(reloaded.workflow.topicNotes, ["concurrent writer"]);
  assert.equal(reloaded.workflow.stageRerunFailures?.program_plan, undefined, "the reset persisted through the protected merge");
  assert.equal(reloaded.workflow.stageRerunFailures?.literature, 1);
  assert.equal(reloaded.workflow.stageRerunFuseResetEpochs?.program_plan, 1);
  assert.equal(reloaded.workflow.degradedArtifactRuns?.length, 1);
  assert.equal(reloaded.workflow.degradedArtifactRuns?.[0]?.failedRounds, 3);
});

test("the settle step at the next run start of a committed kind is wired and the reset helper repairs the persisted shape", () => {
  const start = methodText("startBackgroundWorkflowGenerationRun");
  assert.match(
    start,
    /session\.workflow\.generationRun\?\.kind === effectiveKind &&\s*session\.workflow\.generationRun\.status === "completed" &&\s*\(session\.workflow\.stageRerunFailures\?\.\[effectiveKind\] \?\? 0\) > 0/,
  );
  const session = baseSession(persistedProgramPlanShape());
  const record = resetStageRerunFuseForCommittedKind(session, "program_plan", session.workflow.generationRun?.id);
  assert.equal(record?.generationKind, "program_plan");
  assert.equal(record?.runId, "run-program-plan-committed");
  assert.deepEqual(session.workflow.stageRerunFailures, { literature: 1 });
  assert.equal(session.workflow.stageRerunFuseResetEpochs?.program_plan, 1);
  assert.equal(session.workflow.stageRerunFuseResetEpochs?.idea_generation, 1, "other epochs are untouched");
});

// ---------------------------------------------------------------------------------------
// The relay Manuscript Review loop: two apply-time conflicts, a refused bare continue, a rerun
// ---------------------------------------------------------------------------------------

function citationPlan(entries: Array<{ label: string; minimum: number; keys: string[] }>): ResearchCitationPlanEntry[] {
  return entries.map((entry) => ({
    bucket: "core_method" as ResearchCitationPlanEntry["bucket"],
    label: entry.label,
    rationale: "Fixture rationale.",
    targetSections: ["Introduction"],
    minimumCitationCount: entry.minimum,
    references: entry.keys.map((key) => ({ title: `Title ${key}`, url: `https://example.org/${key}`, bibtexKey: key })),
  }));
}

function bibText(keys: string[]): string {
  return keys.map((key) => `@article{${key},\n  title = {Title ${key}},\n  year = {2024}\n}`).join("\n\n");
}

function texText(keys: string[]): string {
  return [
    "\\documentclass{article}",
    "\\begin{document}",
    ...keys.map((key) => `Cited work~\\cite{${key}}.`),
    "\\bibliographystyle{plain}",
    "\\bibliography{references}",
    "\\end{document}",
  ].join("\n");
}

const REVIEW_PDF_LATEX = "\\documentclass{article}\\begin{document}Manuscript Review.\\end{document}";
const routeTarget = MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS.includes("Manuscript Draft")
  ? "Manuscript Draft"
  : MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS[0]!;

function honestReviewArtifact(): Record<string, unknown> {
  return {
    status: "needs_revision",
    summary: "Referee summary of the fixture manuscript.",
    manuscriptReadiness: "arxiv_ready",
    journalLevelStatus: "needs_repair",
    contractAlignmentStatus: "aligned",
    scientificContributionReadiness: "arxiv_only",
    implementationValidityStatus: "validated",
    centralClaimStatus: "preserved",
    minimumPublishableProjectStatus: "met",
    citationCoverageStatus: "incomplete",
    passedChecks: ["Structure check passed."],
    failedChecks: ["Citation coverage check failed."],
    issues: ["One assigned reference bucket is below its declared minimum."],
    refereeFindings: [],
    requiredActions: ["Cite the assigned references of the short bucket."],
    journalLevelIssues: ["Citation coverage is incomplete."],
    requiredJournalActions: ["Complete the citation plan coverage."],
    journalLevelChecks: ["Citation-plan coverage audited against the staged bibliography."],
    primaryRepairRoute: {
      target: routeTarget,
      reason: "The manuscript does not meet the API-authored citation plan.",
      action: "Cite the uncited assigned keys the staged bibliography resolves.",
    },
    allowedToProceed: false,
    nextStageRecommendation: routeTarget,
  };
}

function readArchivedReviewArtifact(t: TestContext, id: string): Record<string, unknown> | undefined {
  const responsePath = path.join(relayArchive, `resp-${id}.txt`);
  if (!fs.existsSync(responsePath)) {
    t.skip("recorded live relay pair is not present in this checkout");
    return undefined;
  }
  const response = JSON.parse(fs.readFileSync(responsePath, "utf8")) as { artifactJson?: unknown };
  const artifactJson = response.artifactJson;
  assert.ok(artifactJson && typeof artifactJson === "object" && !Array.isArray(artifactJson));
  return artifactJson as Record<string, unknown>;
}

async function withReviewLoopWorkspace<T>(
  t: TestContext,
  run: (input: {
    root: string;
    persisted: { session: ResearchSession };
    service: OrchestratorService;
    facts: ManuscriptCitationFacts;
    generatedPayloads: Array<Record<string, unknown>>;
    reviewModel: ModelConfig;
    otherModel: ModelConfig;
  }) => Promise<T>,
): Promise<T> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-stage-rerun-review-loop-"));
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  const sessionId = "stage-rerun-review-loop";
  const draftDirectory = path.join(root, "autophysicist-output", sessionId, "manuscript-draft");
  await fs.promises.mkdir(draftDirectory, { recursive: true });
  const texPath = path.join(draftDirectory, "manuscript-draft.tex");
  const bib = bibText(["key-a", "key-b", "key-c"]);
  await fs.promises.writeFile(texPath, texText(["key-a"]), "utf8");
  await fs.promises.writeFile(path.join(draftDirectory, "references.bib"), bib, "utf8");
  const plan = citationPlan([{ label: "Core method", minimum: 2, keys: ["key-a", "key-b", "key-c"] }]);
  const facts = buildManuscriptCitationFacts({ manuscriptLatex: texText(["key-a"]), stagedBibText: bib, citationPlan: plan });
  const persisted = {
    session: baseSession(
      baseWorkflow({
        stage: "manuscript_draft",
        ideas: [{ id: "idea-1", title: "Fixture idea", summary: "Fixture summary." }] as never,
        selectedIdeaId: "idea-1",
        literatureCitationPlan: plan,
        manuscriptDraftTexPath: texPath,
      }),
      { id: sessionId, workspacePath: root, autoResearchEnabled: true },
    ),
  };
  const service = new OrchestratorService(stubStorage(root, persisted) as never, {} as never, {} as never, {} as never);
  const generatedPayloads: Array<Record<string, unknown>> = [];
  const reviewModel: ModelConfig = { id: "fixture-model", label: "Fixture", provider: "openai-compatible", model: "fixture", baseUrl: "http://127.0.0.1:9/v1" } as ModelConfig;
  const otherModel: ModelConfig = { ...reviewModel, id: "other-model", label: "Other" };
  Object.assign(service as unknown as Record<string, unknown>, {
    // The on-disk authority-chain proof is orthogonal to the fuse guard; the fixture holds
    // only the manuscript draft files the review gate reads.
    recoverKnownWorkflowArtifactPaths: async () => false,
    // The honest review generated on the accepted decision (rerun / model change).
    generateApiManuscriptReviewPayload: async (_session: ResearchSession, model: ModelConfig) => {
      const payload = {
        modelId: model.id,
        artifactJson: honestReviewArtifact(),
        pdfLatex: REVIEW_PDF_LATEX,
        frozenCitationFacts: facts,
      };
      generatedPayloads.push(payload);
      return payload;
    },
    writeWorkflowPdfFallback: async (pdfPath: string) => {
      await fs.promises.mkdir(path.dirname(pdfPath), { recursive: true });
      await fs.promises.writeFile(pdfPath, "%PDF-1.4\nreview\n", "utf8");
      return true;
    },
  });
  return run({ root, persisted, service, facts, generatedPayloads, reviewModel, otherModel });
}

test("relay replay: two Manuscript Review citation-audit conflicts spend the budget; the third bare continue is refused and rerun passes", async (t) => {
  const firstArchived = readArchivedReviewArtifact(t, "1787774248057");
  const secondArchived = readArchivedReviewArtifact(t, "1787774248058");
  if (!firstArchived || !secondArchived) return;
  await withReviewLoopWorkspace(t, async ({ persisted, service, facts, generatedPayloads, reviewModel }) => {
    // Round 1 and round 2: the archived verdicts claim citation coverage the fixture's
    // engine-measured facts contradict -> apply-time contract failures, counted with the label.
    // Between the rounds the auto-drive restore had flipped Auto Research back on (the
    // observed loop), so each attempt starts with the flag on.
    for (const [index, archived] of [firstArchived, secondArchived].entries()) {
      persisted.session.autoResearchEnabled = true;
      persisted.session = await service.applyManualManuscriptReview(persisted.session, {
        modelId: reviewModel.id,
        artifactJson: structuredClone(archived),
        pdfLatex: REVIEW_PDF_LATEX,
        frozenCitationFacts: facts,
      } as never);
      const workflow = persisted.session.workflow;
      assert.equal(workflow.generationRun?.status, "failed", `round ${index + 1} was rejected at apply time`);
      assert.equal(workflow.generationRun?.kind, "manuscript_review");
      assert.match(workflow.generationRun?.issues?.[0] ?? "", /citation coverage/i, `round ${index + 1}: the citation audit conflict`);
      assert.equal(workflow.stageRerunFailures?.manuscript_review, index + 1, "each apply-time conflict counts once");
      assert.deepEqual(workflow.stageRerunFailureStageLabels?.manuscript_review, ["Manuscript Review"]);
      assert.equal(workflow.manuscriptReview, undefined);
      assert.equal(workflow.stage, "manuscript_draft");
      assert.equal(persisted.session.autoResearchEnabled, false, "every apply-time failure flips the manual-mode flag");
      if (index === 0) {
        assert.ok(
          !persisted.session.activity.some((entry) => /^Auto research disabled\./.test(entry.summary ?? "")),
          "within budget the flip carries no intent: the auto-drive may restore it for the bounded retry",
        );
      }
    }
    const spent = persisted.session;
    const spentMessage = spent.messages.at(-1)?.content ?? "";
    assert.match(spentMessage, /Manuscript Review Retry Budget Spent/, "the second failure is the spent-budget decision, not another 'Needs Retry'");
    assert.match(spentMessage, /Recorded defects \(cumulative\)/);
    assert.doesNotMatch(spentMessage, /Degraded-Artifact|degraded/i, "no degraded wording for an operator-decision kind");
    assert.match(spentMessage, /reply \\texttt\{rerun\} or \\texttt\{2\}/);
    assert.match(spentMessage, /select a different model and reply \\texttt\{continue\}/);
    assert.equal(spent.autoResearchEnabled, false);
    assert.match(spent.activity[0]?.summary ?? "", /^Auto research disabled\./, "the halt is a recorded intent, not a bare flag flip");
    // Both conflicts are recorded as checkpoints; the two archived rounds fail with the
    // identical engine-measured reason, so the cumulative list carries that text once.
    assert.equal(spent.messages.filter((message) => /Manuscript Review (?:Needs Retry|Retry Budget Spent)/.test(message.content)).length, 2);
    const defects = collectStageRerunFailureDefects(spent, "manuscript_review");
    assert.equal(defects.length, 1, "identical defect text is listed once");
    assert.match(defects[0] ?? "", /declares citation coverage complete/);
    // The 60 s loop root cause: a bare flag flip was undone by the persistence resolver when a
    // fresher snapshot (auto still on) existed. The recorded intent now wins that resolution.
    const fresher = structuredClone(spent);
    fresher.autoResearchEnabled = true;
    fresher.activity = [];
    fresher.updatedAt = new Date(Date.now() + 5_000).toISOString();
    assert.equal(resolveAutoResearchEnabledForPersistence(fresher, spent, NOW), false);
    const bareFlagFlip = structuredClone(spent);
    bareFlagFlip.activity = [];
    assert.equal(resolveAutoResearchEnabledForPersistence(fresher, bareFlagFlip, NOW), true, "reproduction: without the intent the flip is overridden");
    // Round 3: a bare `continue` with the same model is refused at the checkpoint; nothing is generated.
    const refused = await service.advanceResearchWorkflow(structuredClone(spent), [reviewModel], "continue", reviewModel.id);
    assert.equal(generatedPayloads.length, 0, "no Manuscript Review call is spent on the refused continue");
    assert.match(refused.messages.at(-1)?.content ?? "", /Manuscript Review Retry Budget Spent/);
    assert.equal(refused.workflow.stageRerunFailures?.manuscript_review, 2, "refusing is not a failure");
    assert.equal(refused.workflow.generationRun?.status, "failed");
    // The synthetic continue of the auto-drive is the same call with skipUserMessage.
    const autoRefused = await service.advanceResearchWorkflow(
      { ...structuredClone(spent), autoResearchEnabled: true },
      [reviewModel],
      "continue",
      reviewModel.id,
      undefined,
      { skipUserMessage: true },
    );
    assert.equal(generatedPayloads.length, 0);
    assert.equal(autoRefused.autoResearchEnabled, false);
    assert.match(autoRefused.activity[0]?.summary ?? "", /^Auto research disabled\./);
    // Round 3 decided: `rerun` arms the repair markers and regenerates the review, which passes.
    const rerun = await service.advanceResearchWorkflow(structuredClone(spent), [reviewModel], "rerun", reviewModel.id);
    assert.equal(generatedPayloads.length, 1, "the explicit rerun generates exactly one review");
    assert.equal(rerun.workflow.generationRun?.kind, "manuscript_review");
    assert.equal(rerun.workflow.generationRun?.status, "completed");
    assert.equal(rerun.workflow.manuscriptReview?.status, "needs_revision");
    assert.equal(rerun.workflow.stageRerunFailures?.manuscript_review, undefined, "the committed kind re-arms its fuse");
    assert.equal(rerun.workflow.stageRerunFailureStageLabels?.manuscript_review, undefined);
    assert.equal(rerun.workflow.stageRerunFuseResetEpochs?.manuscript_review, 1);
    assert.equal(rerun.workflow.degradedArtifactRuns, undefined, "an operator-decision kind never records a degraded run");
    assert.ok(
      !rerun.messages.some((message) => /Manuscript Review (?:Needs Retry|Retry Budget Spent)/.test(message.content)),
      "the review's failure checkpoints resolve with the commit",
    );
  });
});

test("a model change is the other accepted decision: continue with a different chair regenerates the review", async (t) => {
  const firstArchived = readArchivedReviewArtifact(t, "1787774248057");
  const secondArchived = readArchivedReviewArtifact(t, "1787774248058");
  if (!firstArchived || !secondArchived) return;
  await withReviewLoopWorkspace(t, async ({ persisted, service, facts, generatedPayloads, reviewModel, otherModel }) => {
    for (const archived of [firstArchived, secondArchived]) {
      persisted.session.autoResearchEnabled = true;
      persisted.session = await service.applyManualManuscriptReview(persisted.session, {
        modelId: reviewModel.id,
        artifactJson: structuredClone(archived),
        pdfLatex: REVIEW_PDF_LATEX,
        frozenCitationFacts: facts,
      } as never);
    }
    assert.equal(persisted.session.workflow.stageRerunFailures?.manuscript_review, 2);
    const changed = await service.advanceResearchWorkflow(structuredClone(persisted.session), [reviewModel, otherModel], "continue", otherModel.id);
    assert.equal(generatedPayloads.length, 1, "the model change is accepted and generates one review");
    assert.equal(generatedPayloads[0]?.modelId, otherModel.id);
    assert.equal(changed.workflow.generationRun?.status, "completed");
    assert.equal(changed.workflow.stageRerunFailures?.manuscript_review, undefined);
  });
});

// ---------------------------------------------------------------------------------------
// `rerun` at a spent checkpoint regenerates the FAILED kind's artifact, never the accepted
// artifact of the stage the failure is parked at (an apply-time failure parks at the previous
// accepted stage: the inventory at computation_review, the claim decisions at evidence_ledger,
// the draft at claim_reconciliation)
// ---------------------------------------------------------------------------------------

function failedRunOf(kind: string, chairAiModelId: string): Record<string, unknown> {
  return {
    id: `run-${kind}-failed`,
    kind,
    status: "failed",
    participantModelIds: [chairAiModelId],
    chairAiModelId,
    startedAt: NOW,
    updatedAt: NOW,
    finishedAt: NOW,
    lastProgressAt: NOW,
    summary: "fixture apply-time failure",
    issues: [`${kind} fixture defect`],
  };
}

/**
 * Service whose payload generators and appliers are recorded stubs (fake payloads): each test
 * asserts which kind's artifact the operator `rerun` regenerates and that nothing else runs.
 */
function parkedRerunFixture(workflow: ResearchWorkflowState) {
  const persisted = { session: baseSession(workflow) };
  const service = new OrchestratorService(stubStorage("C:\\temporary-workspace", persisted) as never, {} as never, {} as never, {} as never);
  const model: ModelConfig = { id: "fixture-model", label: "Fixture", provider: "openai-compatible", model: "fixture", baseUrl: "http://127.0.0.1:9/v1" } as ModelConfig;
  const calls: string[] = [];
  const generator = (name: string) => async (_session: ResearchSession, chair: ModelConfig) => {
    calls.push(`generate:${name}:${chair.id}`);
    return { modelId: chair.id, artifactJson: { fixture: name } };
  };
  const applier = (name: string) => async (session: ResearchSession) => {
    calls.push(`apply:${name}`);
    return session;
  };
  Object.assign(service as unknown as Record<string, unknown>, {
    recoverKnownWorkflowArtifactPaths: async () => false,
    armWorkflowStageRetryRepairContexts: async () => {
      calls.push("arm");
    },
    generateApiComputationReviewPayload: generator("computation_review"),
    applyManualComputationReview: applier("computation_review"),
    startBackgroundProgramCheck: async () => {
      calls.push("program_check");
      return persisted.session;
    },
    generateApiEvidenceLedgerPayload: generator("evidence_ledger"),
    applyManualEvidenceLedger: applier("evidence_ledger"),
    generateApiClaimReconciliationPayload: generator("claim_reconciliation"),
    applyManualClaimReconciliation: applier("claim_reconciliation"),
    generateApiManuscriptDraftPayload: generator("manuscript_draft"),
    applyManualManuscriptDraft: applier("manuscript_draft"),
  });
  const rerun = () => service.advanceResearchWorkflow(structuredClone(persisted.session), [model], "rerun", model.id);
  return { session: persisted.session, calls, rerun };
}

test("the checkpoint kind mapping is shared by the bare-continue guard and the rerun redirect; only a spent budget arms the redirect", () => {
  const chair = "fixture-model";
  assert.equal(resolveStageRerunCheckpointKind(baseWorkflow({ stage: "program_data_preparation" })), PROGRAM_DATA_PREPARATION_STAGE_RERUN_KIND);
  assert.equal(resolveStageRerunCheckpointKind(baseWorkflow({ stage: "computation_review", generationRun: failedRunOf("evidence_ledger", chair) as never })), "evidence_ledger");
  assert.equal(resolveStageRerunCheckpointKind(baseWorkflow({ stage: "evidence_ledger", generationRun: failedRunOf("claim_reconciliation", chair) as never })), "claim_reconciliation");
  assert.equal(resolveStageRerunCheckpointKind(baseWorkflow({ stage: "manuscript_draft", generationRun: failedRunOf("manuscript_review", chair) as never })), "manuscript_review");
  assert.equal(resolveStageRerunCheckpointKind(baseWorkflow({ stage: "claim_reconciliation" })), "manuscript_draft", "the Manuscript Draft missing-artifact checkpoint keeps no run");
  assert.equal(resolveStageRerunCheckpointKind(baseWorkflow({ stage: "computation_review", generationRun: failedRunOf("program", chair) as never })), undefined, "a background kind is not an operator-decision checkpoint");
  assert.equal(resolveStageRerunCheckpointKind(baseWorkflow({ stage: "computation_review", generationRun: { ...failedRunOf("evidence_ledger", chair), status: "completed" } as never })), undefined);
  assert.equal(resolveStageRerunCheckpointKind(baseWorkflow({ stage: "evidence_ledger" })), undefined);
  const parked = (rounds: number) => baseWorkflow({
    stage: "evidence_ledger",
    generationRun: failedRunOf("claim_reconciliation", chair) as never,
    stageRerunFailures: { claim_reconciliation: rounds },
  });
  assert.equal(resolveSpentStageRerunOperatorDecisionKind(parked(2)), "claim_reconciliation");
  assert.equal(resolveSpentStageRerunOperatorDecisionKind(parked(1)), undefined, "within budget the stage keeps its documented retry meaning");
  assert.equal(
    resolveSpentStageRerunOperatorDecisionKind(baseWorkflow({ stage: "evidence_ledger", generationRun: failedRunOf("claim_reconciliation", chair) as never, stageRerunFailures: { evidence_ledger: 5 } })),
    undefined,
    "another kind's count does not arm the redirect",
  );
  assert.equal(resolveSpentStageRerunOperatorDecisionKind(baseWorkflow({ stage: "claim_reconciliation", stageRerunFailures: { manuscript_draft: 2 } })), "manuscript_draft");
  assert.equal(
    resolveSpentStageRerunOperatorDecisionKind(baseWorkflow({ stage: "program_data_preparation", stageRerunFailures: { [PROGRAM_DATA_PREPARATION_STAGE_RERUN_KIND]: 2 } })),
    PROGRAM_DATA_PREPARATION_STAGE_RERUN_KIND,
  );
});

test("rerun at a spent Evidence Synthesis inventory checkpoint (parked at computation_review) regenerates the inventory, not the accepted Computation Review", async () => {
  const computationReview = { id: "cr-accepted", status: "passed", summary: "Accepted review." };
  const spent = parkedRerunFixture(baseWorkflow({
    stage: "computation_review",
    computationReview: structuredClone(computationReview) as never,
    generationRun: failedRunOf("evidence_ledger", "fixture-model") as never,
    stageRerunFailures: { evidence_ledger: 2 },
    stageRerunFailureStageLabels: { evidence_ledger: ["Evidence Synthesis Inventory"] },
  }));
  const rerun = await spent.rerun();
  assert.deepEqual(spent.calls, ["arm", "generate:evidence_ledger:fixture-model", "apply:evidence_ledger"], "exactly one inventory call, repair markers armed first");
  assert.deepEqual(rerun.workflow.computationReview, computationReview, "the accepted review is untouched");
  assert.equal(rerun.workflow.stageRerunFailures?.evidence_ledger, 2, "the redirect itself is not a failure");
  // Within budget the checkpoint keeps its established meaning (the accepted review is re-authored).
  const withinBudget = parkedRerunFixture(baseWorkflow({
    stage: "computation_review",
    computationReview: structuredClone(computationReview) as never,
    generationRun: failedRunOf("evidence_ledger", "fixture-model") as never,
    stageRerunFailures: { evidence_ledger: 1 },
  }));
  await withinBudget.rerun();
  assert.deepEqual(withinBudget.calls, ["generate:computation_review:fixture-model", "apply:computation_review"]);
});

test("rerun at a spent Evidence Synthesis claim-decision checkpoint (parked at evidence_ledger) regenerates the claim decisions, not the accepted inventory", async () => {
  const evidenceLedger = { id: "inventory-accepted", status: "ready_for_claim_reconciliation", summary: "Accepted inventory." };
  const spent = parkedRerunFixture(baseWorkflow({
    stage: "evidence_ledger",
    evidenceLedger: structuredClone(evidenceLedger) as never,
    generationRun: failedRunOf("claim_reconciliation", "fixture-model") as never,
    stageRerunFailures: { claim_reconciliation: 2 },
  }));
  const rerun = await spent.rerun();
  assert.deepEqual(spent.calls, ["arm", "generate:claim_reconciliation:fixture-model", "apply:claim_reconciliation"]);
  assert.deepEqual(rerun.workflow.evidenceLedger, evidenceLedger, "the accepted inventory is untouched");
  const withinBudget = parkedRerunFixture(baseWorkflow({
    stage: "evidence_ledger",
    evidenceLedger: structuredClone(evidenceLedger) as never,
    generationRun: failedRunOf("claim_reconciliation", "fixture-model") as never,
    stageRerunFailures: { claim_reconciliation: 1 },
  }));
  await withinBudget.rerun();
  assert.deepEqual(
    withinBudget.calls,
    ["arm", "generate:evidence_ledger:fixture-model", "apply:evidence_ledger"],
    "within budget `rerun` keeps its documented meaning: rebuild the inventory first",
  );
});

test("rerun at a spent Manuscript Draft missing-artifact checkpoint (parked at claim_reconciliation) regenerates the draft, not the accepted claim decisions", async () => {
  const claimReconciliation = {
    id: "decisions-accepted",
    status: "ready_for_manuscript_draft",
    minimumPublishableProjectStatus: "met",
    centralClaimOutcome: "supported",
    summary: "Accepted decisions.",
  };
  const spent = parkedRerunFixture(baseWorkflow({
    stage: "claim_reconciliation",
    claimReconciliation: structuredClone(claimReconciliation) as never,
    manuscriptDraftLastIssues: ["Missing mechanical fields: title."],
    stageRerunFailures: { manuscript_draft: 2 },
  }));
  const rerun = await spent.rerun();
  assert.deepEqual(spent.calls, ["arm", "generate:manuscript_draft:fixture-model", "apply:manuscript_draft"]);
  assert.deepEqual(rerun.workflow.claimReconciliation, claimReconciliation, "the accepted claim decisions are untouched");
  const withinBudget = parkedRerunFixture(baseWorkflow({
    stage: "claim_reconciliation",
    claimReconciliation: structuredClone(claimReconciliation) as never,
    manuscriptDraftLastIssues: ["Missing mechanical fields: title."],
    stageRerunFailures: { manuscript_draft: 1 },
  }));
  await withinBudget.rerun();
  assert.deepEqual(
    withinBudget.calls,
    ["arm", "generate:claim_reconciliation:fixture-model", "apply:claim_reconciliation"],
    "within budget `rerun` keeps its documented meaning: rerun Evidence Synthesis",
  );
});

test("a label-only cleanup advances the reset epoch so an equal-epoch stale writer cannot union the labels back", () => {
  const target = { activeResearchTargetSignature: "researchTargetSignature_v1:same" };
  const session = baseSession(baseWorkflow({ ...target, stageRerunFailureStageLabels: { program_plan: ["Program Planning Handoff"] } }));
  assert.equal(resetStageRerunFuseForCommittedKind(session, "program_plan"), undefined, "no count: no degraded record");
  assert.deepEqual(session.workflow.stageRerunFailureStageLabels, {});
  assert.equal(session.workflow.stageRerunFuseResetEpochs?.program_plan, 1);
  const merged = mergeMonotonicWorkflowCounters(
    baseWorkflow({ ...target, stageRerunFailureStageLabels: { program_plan: ["Program Planning Handoff"] } }),
    session.workflow,
  );
  assert.deepEqual(merged.stageRerunFailureStageLabels, {}, "the cleanup's epoch wins over the stale labels");
  resetStageRerunFuseForCommittedKind(session, "program_plan");
  assert.equal(session.workflow.stageRerunFuseResetEpochs?.program_plan, 1, "neither count nor labels: no epoch churn on repeated commits");
});

// ---------------------------------------------------------------------------------------
// Cumulative defect list and the decision message wording
// ---------------------------------------------------------------------------------------

test("the decision message lists every recorded defect verbatim and carries no degraded or discount wording", () => {
  const message = buildStageRerunOperatorDecisionMessage({
    kind: "manuscript_review",
    failedRounds: 2,
    defects: ["first defect", "second_defect with % and _ characters"],
    latestIssue: "second_defect with % and _ characters",
    autoResearchStopped: true,
  });
  assert.match(message, /^\\subsubsection\*\{Manuscript Review Retry Budget Spent\}/);
  assert.match(message, /failed 2 times in this session, past its 1-retry budget/);
  assert.match(message, /\\item first defect/);
  assert.match(message, /\\item second\\_defect with \\% and \\_ characters/);
  assert.match(message, /Auto Research has been stopped at this checkpoint/);
  assert.doesNotMatch(message, /degraded/i);
  assert.match(
    buildStageRerunOperatorDecisionMessage({ kind: PROGRAM_DATA_PREPARATION_STAGE_RERUN_KIND, failedRounds: 2, defects: [], autoResearchStopped: false }),
    /Program Data Preparation Retry Budget Spent[\s\S]*\[no defect text was recorded\]/,
  );
  assert.deepEqual(
    extractStageFailureIssueLines("\\subsubsection*{X Needs Retry}\n\\noindent\\textbf{Issue:} alpha\\par\nIssue: beta\nMissing mechanical fields: gamma | delta.\nIssues: Chair: epsilon"),
    ["alpha", "beta", "gamma | delta.", "Chair: epsilon"],
  );
});

test("the bare-continue guard sits after the pending-decision handler and before every stage branch", () => {
  const advance = methodText("advanceResearchWorkflow");
  const guardAt = advance.indexOf("const refused = await this.refuseStageRerunBareContinue(session, guardedKind, chairAi.id);");
  const pendingAt = advance.indexOf("if (pendingValidationDecision) {");
  const resumeAt = advance.indexOf('if (controlCommand === "resume_auto") {');
  assert.ok(pendingAt >= 0 && guardAt > pendingAt && resumeAt > guardAt);
  // The guarded kind comes from the one checkpoint mapping the rerun redirect reads too.
  assert.match(advance, /const guardedKind = resolveStageRerunCheckpointKind\(workflow\);/);
  const checkpointKind = functionText("resolveStageRerunCheckpointKind");
  assert.match(checkpointKind, /workflow\.stage === "program_data_preparation"\s*\? PROGRAM_DATA_PREPARATION_STAGE_RERUN_KIND/);
  assert.match(checkpointKind, /workflow\.stage === "claim_reconciliation"\s*\? "manuscript_draft"/);
  assert.match(
    functionText("resolveSpentStageRerunOperatorDecisionKind"),
    /resolveStageRerunCheckpointKind\(workflow\)[\s\S]*?> STAGE_RERUN_FAILURE_LIMIT \? kind : undefined/,
  );
  // `rerun` at the Manuscript Draft checkpoint (routed through retryWorkflowStage, which arms
  // the repair markers first) retries a failed review instead of re-authoring the draft.
  const retry = methodText("retryWorkflowStage");
  assert.ok(retry.indexOf("await this.armWorkflowStageRetryRepairContexts(session);") < retry.indexOf('if (stage === "manuscript_draft") {'));
  const manuscriptDraftBranch = retry.slice(retry.indexOf('if (stage === "manuscript_draft") {'));
  assert.match(
    manuscriptDraftBranch.slice(0, 1400),
    /workflowGenerationNeedsRetry\(session\.workflow\.generationRun, "manuscript_review"\)[\s\S]*?generateApiManuscriptReviewPayload\(session, chairModel\)[\s\S]*?applyManualManuscriptReview\(session, manuscriptReviewPayload\)/,
  );
  // The three failures parked at an upstream accepted stage: a spent-budget `rerun`
  // regenerates the failed kind (every chat rerun reaches these sites through the operator
  // dispatcher: computation_review -> retryComputationReviewCheckpoint, else retryWorkflowStage).
  assert.match(
    methodText("dispatchOperatorWorkflowRerun"),
    /if \(stage === "computation_review"\) \{\s*return this\.retryComputationReviewCheckpoint\(session, models, chairAiModelId, signal\);/,
  );
  assert.match(
    methodText("retryComputationReviewCheckpoint"),
    /resolveSpentStageRerunOperatorDecisionKind\(workflow\) === "evidence_ledger"[\s\S]*?armWorkflowStageRetryRepairContexts\(session\)[\s\S]*?generateApiEvidenceLedgerPayload\(session, chairAi, signal\)[\s\S]*?applyManualEvidenceLedger\(session, evidenceLedgerPayload\)[\s\S]*?resolveComputationReviewRerunTarget\(workflow\.computationReview\)/,
  );
  const evidenceLedgerBranch = retry.slice(retry.indexOf('if (stage === "evidence_ledger") {'), retry.indexOf('if (stage === "claim_reconciliation") {'));
  assert.match(
    evidenceLedgerBranch,
    /resolveSpentStageRerunOperatorDecisionKind\(session\.workflow\) === "claim_reconciliation"[\s\S]*?generateApiClaimReconciliationPayload\(session, chairModel\)[\s\S]*?applyManualClaimReconciliation\(session, claimReconciliationPayload\)[\s\S]*?generateApiEvidenceLedgerPayload\(session, chairModel\)/,
  );
  const claimReconciliationBranch = retry.slice(retry.indexOf('if (stage === "claim_reconciliation") {'), retry.indexOf('if (stage === "manuscript_draft") {'));
  assert.match(
    claimReconciliationBranch,
    /resolveSpentStageRerunOperatorDecisionKind\(session\.workflow\) === "manuscript_draft"[\s\S]*?generateApiManuscriptDraftPayload\(session, chairModel\)[\s\S]*?applyManualManuscriptDraft\(session, manuscriptDraftPayload[\s\S]*?generateApiClaimReconciliationPayload\(session, chairModel\)/,
  );
  const refuse = methodText("refuseStageRerunBareContinue");
  assert.match(refuse, /if \(failedModelId && failedModelId !== chairAiModelId\) \{\s*\/\/ A model change is one of the two accepted decisions\.\s*return undefined;/);
  assert.match(refuse, /this\.stopAutoResearchForStageRerunDecision\(session\)/);
  const halt = methodText("stopAutoResearchForStageRerunDecision");
  assert.match(halt, /summary: "Auto research disabled\. The chairperson will pause at major checkpoints for user input\.",/);
});

// ---------------------------------------------------------------------------------------
// Carried caveat records (provenance twins) and the prompt form
// ---------------------------------------------------------------------------------------

test("carried caveat records are byte-identical twins tagged by the recording path, and the two RTC caveats of 4bfdf3e4 travel once each", (t) => {
  const sessionPath = path.join(repoRoot, "app-data", "sessions", "4bfdf3e4-479e-47b1-92be-eb758a6ba8e3.json");
  if (!fs.existsSync(sessionPath)) {
    t.skip("the live session state is not present in this checkout");
    return;
  }
  const live = JSON.parse(fs.readFileSync(sessionPath, "utf8")) as { workflow: ResearchWorkflowState };
  const rtcCaveats = (live.workflow.carriedCaveats ?? []).filter((caveat) => caveat.startsWith("Research Contract Target Definition did not pass"));
  assert.equal(rtcCaveats.length, 2, "the live session carries two target-definition caveats");
  const advisories = (live.workflow.carriedCaveats ?? []).filter((caveat) => caveat.startsWith("Manuscript Review advisory "));
  const workflow = baseWorkflow({ carriedCaveats: [...(live.workflow.carriedCaveats ?? [])] });
  // Records are attached by the recording path; the legacy advisory strings keep no record.
  for (const caveat of rtcCaveats) {
    appendCarriedCaveatWithRecord(workflow, caveat, { gateId: "publication_viability", originSite: "stage_rerun_fuse", validationId: "validationGateDecision_v1:fixture" });
  }
  assert.deepEqual(workflow.carriedCaveats, live.workflow.carriedCaveats, "the string list is byte-identical to the live one");
  const records = buildCarriedCaveatPromptRecords(workflow);
  assert.equal(records.length, (live.workflow.carriedCaveats ?? []).length, "one prompt record per carried string");
  assert.deepEqual(records.map((record) => record.text), live.workflow.carriedCaveats);
  for (const caveat of rtcCaveats) {
    const matching = records.filter((record) => record.text === caveat);
    assert.equal(matching.length, 1, "each RTC caveat reaches the prompt exactly once, in full");
    assert.equal(matching[0]?.originSite, "stage_rerun_fuse");
    assert.equal(matching[0]?.gateId, "publication_viability");
  }
  for (const advisory of advisories) {
    assert.deepEqual(records.find((record) => record.text === advisory), { text: advisory }, "a legacy string without a record travels as text only");
  }
  const serialized = JSON.stringify({ originSiteNote: CARRIED_CAVEAT_RECORD_ORIGIN_SITE_NOTE, caveats: records }, null, 2);
  for (const caveat of rtcCaveats) {
    assert.equal(serialized.split(JSON.stringify(caveat).slice(1, -1)).length - 1, 1, "the full text appears once in the attachment");
  }
  // The legend states the code path and nothing about weight.
  assert.doesNotMatch(CARRIED_CAVEAT_RECORD_ORIGIN_SITE_NOTE, /discount|lower weight|less (?:important|severe)|ignore|disregard|mechanical caveat|not scientific/i);
  assert.match(CARRIED_CAVEAT_RECORD_ORIGIN_SITE_NOTE, /engine code path/);
  // Every manuscript-facing generator attaches the records (never the bare string list).
  for (const method of [
    "generateApiManuscriptDraftPayload",
    "generateApiManuscriptReviewPayload",
    "generateApiJournalFitReviewPayload",
    "generateApiFinalReportPayload",
    "generateApiEvidenceLedgerPayload",
    "generateApiClaimReconciliationPayload",
    "generateApiCalculationNeedCheckPayload",
    "checkPaperReadiness",
  ]) {
    const text = methodText(method);
    assert.match(text, /buildCarriedCaveatPromptRecords\((?:session\.)?workflow\)/, `${method} attaches the records`);
    assert.match(text, /CARRIED_CAVEAT_RECORD_ORIGIN_SITE_NOTE/, `${method} states what originSite is`);
    assert.doesNotMatch(text, /JSON\.stringify\(workflow\.carriedCaveats \?\? \[\], null, 2\)|JSON\.stringify\(\{ caveats: workflow\.carriedCaveats \}, null, 2\)|carriedCaveats: (?:session\.)?workflow\.carriedCaveats \?\? \[\]/, `${method} no longer attaches the bare string list`);
  }
});

test("caveat records follow the string list through filters, resets, and normalization", () => {
  const workflow = baseWorkflow();
  appendCarriedCaveatWithRecord(workflow, "gate caveat", { gateId: "data_contract", originSite: "validation_gate", validationId: "v1" });
  appendCarriedCaveatWithRecord(workflow, "gate caveat", { gateId: "data_contract", originSite: "validation_gate" });
  appendCarriedCaveatWithRecord(workflow, "advisory line", { gateId: "manuscript_review", originSite: "review_advisory" });
  assert.deepEqual(workflow.carriedCaveats, ["gate caveat", "advisory line"]);
  assert.equal(workflow.carriedCaveatRecords?.length, 2, "idempotent on the exact string");
  assert.equal(workflow.carriedCaveatRecords?.[0]?.validationId, "v1");
  workflow.carriedCaveats = ["advisory line"];
  syncCarriedCaveatRecords(workflow);
  assert.deepEqual(workflow.carriedCaveatRecords?.map((record) => record.text), ["advisory line"]);
  workflow.carriedCaveats = [];
  syncCarriedCaveatRecords(workflow);
  assert.equal(workflow.carriedCaveatRecords, undefined);
  // normalizeWorkflow drops orphan or malformed records and keeps well-formed ones byte-identically.
  const normalized = normalizeWorkflow(baseWorkflow({
    carriedCaveats: ["kept"],
    carriedCaveatRecords: [
      { originSite: "stage_rerun_fuse", text: "kept", createdAt: NOW },
      { originSite: "stage_rerun_fuse", text: "orphan", createdAt: NOW },
      { originSite: "not-a-site", text: "kept", createdAt: NOW } as never,
      "junk" as never,
    ],
  }));
  assert.deepEqual(normalized.carriedCaveatRecords, [{ originSite: "stage_rerun_fuse", text: "kept", createdAt: NOW }]);
  assert.deepEqual(normalizeWorkflow(normalized).carriedCaveatRecords, normalized.carriedCaveatRecords, "a second rebuild loses nothing");
  assert.equal(normalizeWorkflow(baseWorkflow({ carriedCaveats: ["legacy"] })).carriedCaveatRecords, undefined, "legacy sessions carry only the strings");
  assert.equal(normalizeCarriedCaveatRecords(undefined, ["x"]), undefined);
  // The gate-decision caveat writer and every engine caveat writer go through the record helper.
  const gateCaveat = functionText("carryValidationGateCaveat");
  assert.match(gateCaveat, /appendCarriedCaveatWithRecord\(workflow, caveat, \{\s*gateId: decision\.gateId,\s*originSite: decision\.originSite === "stage_rerun_fuse"\s*\? "stage_rerun_fuse"\s*: isTargetNoveltyDiagnosticContinuationDecision\(decision\)\s*\? "operator_diagnostic_continuation"\s*: "validation_gate",\s*validationId: resolveValidationGateDecisionId\(decision\),/);
  assert.equal((orchestratorText.match(/appendCarriedCaveatWithRecord\(/g) ?? []).length >= 6, true, "literature fuse caveats and review advisories are recorded too");
  assert.doesNotMatch(orchestratorText, /workflow\.carriedCaveats\.push\(/, "no caveat is pushed without its record");
  assert.match(methodText("applyManualManuscriptReviewInner"), /originSite: "review_advisory",/);
});

// ---------------------------------------------------------------------------------------
// degradedArtifactRuns provenance: attachment labels and the Final Report snapshot
// ---------------------------------------------------------------------------------------

test("degradedArtifactRuns ride the label of the recorded kind's attachments and the Final Report snapshot", () => {
  const record: ResearchWorkflowDegradedArtifactRunRecord = {
    generationKind: "program_plan",
    runId: "run-program-plan-committed",
    failedRounds: 3,
    directive: "degraded_artifact",
    committedAt: NOW,
  };
  const workflow = baseWorkflow({
    degradedArtifactRuns: [record],
    programPlanningHandoffJsonPath: "autophysicist-output/s/program-planning-handoff/program-planning-handoff.json",
    programPlanJsonPath: "C:\\ws\\autophysicist-output\\s\\programming-plan\\programming-plan.json",
    claimEvidenceContractJsonPath: "autophysicist-output/s/research-contract/claim-evidence.json",
  });
  const byPath = collectDegradedArtifactRunRecordsByArtifactPath(workflow);
  const suffix = `[degradedArtifactRuns: generationKind=program_plan; runId=run-program-plan-committed; failedRounds=3; committedAt=${NOW}]`;
  assert.equal(
    appendDegradedArtifactRunProvenanceToLabel("Program Planning Handoff JSON", "autophysicist-output/s/program-planning-handoff/program-planning-handoff.json", byPath),
    `Program Planning Handoff JSON ${suffix}`,
  );
  assert.equal(
    appendDegradedArtifactRunProvenanceToLabel("Programming Plan JSON", "C:/ws/autophysicist-output/s/programming-plan/programming-plan.json", byPath),
    `Programming Plan JSON ${suffix}`,
    "absolute and workspace-relative forms of the same path match",
  );
  assert.equal(
    appendDegradedArtifactRunProvenanceToLabel("Research Contract Claim-Evidence Map JSON", workflow.claimEvidenceContractJsonPath, byPath),
    "Research Contract Claim-Evidence Map JSON",
    "an unrecorded kind's attachment is untouched",
  );
  assert.equal(appendDegradedArtifactRunProvenanceToLabel(`Programming Plan JSON ${suffix}`, workflow.programPlanJsonPath, byPath), `Programming Plan JSON ${suffix}`, "idempotent");
  assert.equal(collectDegradedArtifactRunRecordsByArtifactPath(baseWorkflow()).size, 0);
  const bundle = methodText("buildCriticalWorkflowArtifactBundleForPrompt");
  assert.match(bundle, /collectDegradedArtifactRunRecordsByArtifactPath\(session\.workflow\)/);
  assert.match(bundle, /const label = appendDegradedArtifactRunProvenanceToLabel\(\s*artifact\.label,\s*artifact\.path \?\? sourcePath,\s*degradedRunRecordsByPath,\s*\);/);
  // Both transport forms of an entry (head window or complete body) carry that label.
  assert.match(bundle, /label: headWindowed\.label,/);
  assert.match(bundle, /staged\.push\(\{\s*artifact,\s*text,\s*label,\s*displaySourcePath,\s*required,\s*mode,/);
  // Final Report: the snapshot lists the records under a fixed key and warnings exist while any is recorded.
  const projection: ResearchWorkflowNavigatorProjection = {
    schemaVersion: "autophysicist-workflow-navigator-projection-v1",
    revision: 1,
    generatedAt: NOW,
    runtimeStage: "journal_fit_review",
    badge: "Journal-Fit Review",
    reason: "checkpoint",
    stages: [{ id: "reference_intake", status: "done", statusLabel: "received" }],
    invariantIssues: [],
  } as ResearchWorkflowNavigatorProjection;
  assert.deepEqual(buildFinalReportWorkflowStatusSnapshot(projection, true).degradedArtifactRuns, [], "the key is fixed even when none is recorded");
  assert.deepEqual(buildFinalReportWorkflowStatusSnapshot(projection, true, [record]).degradedArtifactRuns, [record]);
  assert.match(methodText("generateApiFinalReportPayload"), /buildFinalReportWorkflowStatusSnapshot\(\s*workflowProjection,\s*hasJournalFitAuthority,\s*workflow\.degradedArtifactRuns \?\? \[\],\s*\)/);
  assert.match(methodText("generateApiFinalReportPayload"), /\(workflow\.degradedArtifactRuns \?\? \[\]\)\.length \|\|/);
  assert.match(methodText("applyManualFinalReportInner"), /canonicalWarningsExist: remainingWarnings\.length > 0 \|\|\s*\(workflow\.degradedArtifactRuns \?\? \[\]\)\.length > 0/);
});

// ---------------------------------------------------------------------------------------
// Persistence: labels and records survive the rebuild; the merge is epoch-aware and target-scoped
// ---------------------------------------------------------------------------------------

test("stageRerunFailureStageLabels survive normalizeWorkflow and merge by epoch within a target", () => {
  const normalized = normalizeWorkflow(baseWorkflow({
    stageRerunFailureStageLabels: {
      program_plan: ["Program Planning Handoff [JSON phase]", " Program Planning Handoff ", "Programming Plan", 7 as never],
      "": ["dropped"],
      literature: [],
    },
  }));
  assert.deepEqual(normalized.stageRerunFailureStageLabels, { program_plan: ["Program Planning Handoff", "Programming Plan"] });
  assert.deepEqual(normalizeWorkflow(normalized).stageRerunFailureStageLabels, normalized.stageRerunFailureStageLabels);
  assert.deepEqual(normalizeWorkflow(baseWorkflow()).stageRerunFailureStageLabels, {}, "legacy sessions start empty");
  const target = { activeResearchTargetSignature: "researchTargetSignature_v1:same" };
  const union = mergeMonotonicWorkflowCounters(
    baseWorkflow({ ...target, stageRerunFailures: { program_plan: 2 }, stageRerunFailureStageLabels: { program_plan: ["Program Planning Handoff"] } }),
    baseWorkflow({ ...target, stageRerunFailures: { program_plan: 1 }, stageRerunFailureStageLabels: { program_plan: ["Programming Plan"] } }),
  );
  assert.deepEqual(union.stageRerunFailureStageLabels, { program_plan: ["Program Planning Handoff", "Programming Plan"] }, "equal epochs keep the union");
  assert.equal(union.stageRerunFailures?.program_plan, 2);
  const reset = mergeMonotonicWorkflowCounters(
    baseWorkflow({ ...target, stageRerunFailures: { program_plan: 3 }, stageRerunFailureStageLabels: { program_plan: ["Program Planning Handoff"] } }),
    baseWorkflow({ ...target, stageRerunFailures: {}, stageRerunFuseResetEpochs: { program_plan: 1 } }),
  );
  assert.deepEqual(reset.stageRerunFailureStageLabels, {}, "the higher epoch owns the labels: a reset clears them");
  assert.equal(reset.stageRerunFailures?.program_plan, undefined);
  const stale = mergeMonotonicWorkflowCounters(
    baseWorkflow({ ...target, stageRerunFailures: {}, stageRerunFuseResetEpochs: { program_plan: 2 } }),
    baseWorkflow({ ...target, stageRerunFailures: { program_plan: 3 }, stageRerunFuseResetEpochs: { program_plan: 1 }, stageRerunFailureStageLabels: { program_plan: ["Program Planning Handoff"] } }),
  );
  assert.deepEqual(stale.stageRerunFailureStageLabels, {}, "a stale writer with an older epoch cannot revive the labels");
  const newTarget = mergeMonotonicWorkflowCounters(
    baseWorkflow({ activeResearchTargetSignature: "researchTargetSignature_v1:old", stageRerunFailureStageLabels: { program_plan: ["Program Planning Handoff"] }, degradedArtifactRuns: [{ generationKind: "program_plan", runId: "r-old", failedRounds: 2, directive: "degraded_artifact", committedAt: NOW }] }),
    baseWorkflow({ activeResearchTargetSignature: "researchTargetSignature_v1:new", stageRerunFailureStageLabels: { topic: ["Source Digest"] } }),
  );
  assert.deepEqual(newTarget.stageRerunFailureStageLabels, { topic: ["Source Digest"] }, "a new target takes the incoming labels");
  assert.equal(newTarget.degradedArtifactRuns, undefined, "a new target takes the incoming records");
  const appended = mergeMonotonicWorkflowCounters(
    baseWorkflow({ ...target, degradedArtifactRuns: [{ generationKind: "program", runId: "r-1", failedRounds: 2, directive: "degraded_artifact", committedAt: NOW }] }),
    baseWorkflow({ ...target, degradedArtifactRuns: [{ generationKind: "program", runId: "r-1", failedRounds: 9, directive: "degraded_artifact", committedAt: NOW }, { generationKind: "program_plan", runId: "r-2", failedRounds: 3, directive: "degraded_artifact", committedAt: NOW }] }),
  );
  assert.deepEqual(appended.degradedArtifactRuns?.map((entry) => [entry.runId, entry.failedRounds]), [["r-1", 9], ["r-2", 3]], "same target: union by run id, incoming record wins");
  // Reset sites clear the labels together with the count.
  assert.match(orchestratorText, /workflow\.stageRerunFuseResetEpochs = \{\};\s*workflow\.stageRerunFailureStageLabels = \{\};/);
  assert.match(orchestratorText, /workflow\.stageRerunFailureStageLabels = Object\.fromEntries\(\s*Object\.entries\(workflow\.stageRerunFailureStageLabels \?\? \{\}\)\.filter\(\(\[kind\]\) =>\s*\["topic", "literature", "idea_generation"\]\.includes\(kind\)\),\s*\);/);
});

// ---------------------------------------------------------------------------------------
// Type mirrors: AST text sync between server/src/types.ts and src/types.ts
// ---------------------------------------------------------------------------------------

function interfaceMembers(filePath: string, text: string, interfaceName: string): Map<string, string> {
  const file = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  for (const statement of file.statements) {
    if (ts.isInterfaceDeclaration(statement) && statement.name.text === interfaceName) {
      const members = new Map<string, string>();
      for (const member of statement.members) {
        if (ts.isPropertySignature(member) && member.type) {
          members.set(
            `${member.name.getText(file)}${member.questionToken ? "?" : ""}`,
            member.type.getText(file).replace(/\s+/g, " "),
          );
        }
      }
      return members;
    }
  }
  assert.fail(`${interfaceName} was not found in ${filePath}`);
}

test("every listed persisted workflow field has a byte-equal type mirror in src/types.ts (AST)", () => {
  const server = interfaceMembers(serverTypesPath, serverTypesText, "ResearchWorkflowState");
  const client = interfaceMembers(clientTypesPath, clientTypesText, "ResearchWorkflowState");
  for (const field of [
    "stageRerunFailures?",
    "stageRerunFuseResetEpochs?",
    "stageRerunFailureStageLabels?",
    "carriedCaveats?",
    "carriedCaveatRecords?",
    "degradedArtifactRuns?",
    "programExecutionAttemptsTotal?",
    "computationReviewRepairRounds?",
    "claimEvidenceContractAttempts?",
    "manuscriptDraftBestEffortRounds?",
    "manuscriptReviewBestEffortRounds?",
    "repairRouterBestEffortRounds?",
    "journalFitReviewBestEffortRounds?",
    "evidenceLedgerBestEffortRounds?",
    "literatureSurveyAbortCount?",
    "targetNoveltyClosureRetries?",
    "manuscriptDraftLastIssues?",
    "transportFailureStreak?",
    "transportFailureStage?",
  ]) {
    assert.ok(server.has(field), `server types declare ${field}`);
    assert.ok(client.has(field), `client types mirror ${field}`);
    assert.equal(client.get(field), server.get(field), `${field} has the same type on both sides`);
  }
  for (const interfaceName of ["ResearchWorkflowCarriedCaveatRecord", "ResearchWorkflowDegradedArtifactRunRecord"]) {
    assert.deepEqual(
      [...interfaceMembers(clientTypesPath, clientTypesText, interfaceName)],
      [...interfaceMembers(serverTypesPath, serverTypesText, interfaceName)],
      `${interfaceName} is mirrored member for member`,
    );
  }
  const serverDecision = interfaceMembers(serverTypesPath, serverTypesText, "ResearchValidationGateDecision");
  const clientDecision = interfaceMembers(clientTypesPath, clientTypesText, "ResearchValidationGateDecision");
  assert.equal(clientDecision.get("originSite?"), serverDecision.get("originSite?"));
  assert.equal(serverDecision.get("originSite?"), '"stage_rerun_fuse"');
});

test("inherited v3 compatibility: the five *BestEffortRounds counters are documented as deprecated and appear in no prompt", () => {
  for (const field of [
    "manuscriptDraftBestEffortRounds",
    "manuscriptReviewBestEffortRounds",
    "repairRouterBestEffortRounds",
    "journalFitReviewBestEffortRounds",
    "evidenceLedgerBestEffortRounds",
  ]) {
    for (const [label, text] of [["server", serverTypesText], ["client", clientTypesText]] as const) {
      const declaration = new RegExp(`(?:\\/\\/[^\\n]*@deprecated[^\\n]*\\n(?:\\s*\\/\\/[^\\n]*\\n)*|\\/\\*\\*[^*]*@deprecated[^*]*\\*\\/\\n)\\s*${field}\\?: number;`);
      assert.match(text, declaration, `${label} types mark ${field} @deprecated`);
    }
    assert.equal(promptCatalogText.includes(field), false, `${field} is read by no prompt`);
  }
  assert.match(charterText, /\*BestEffortRounds/);
});

test("inherited v3 compatibility: the charter documents the operator-decision kinds, the failed-call labels, the provenance, and the reset sites", () => {
  assert.match(charterText, /STAGE_RERUN_OPERATOR_DECISION_KINDS/);
  assert.match(charterText, /stageRerunFailureStageLabels/);
  assert.match(charterText, /carriedCaveatRecords/);
  assert.match(charterText, /originSite/);
  assert.match(charterText, /resetStageRerunFuseForCommittedKind/);
});
