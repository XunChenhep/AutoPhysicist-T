import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import { normalizeWorkflow } from "../src/services/storage.js";
import { projectWorkflowNavigator } from "../src/services/workflowNavigatorProjection.js";
import { dataNeedCheckRoutingControlHint, dataNeedCheckRoutingHold } from "../../shared/data-need-routing.mjs";
import { candidateNoveltyClosureStage, candidateNoveltyControlHint } from "../../shared/candidate-novelty-presentation.mjs";
// M6 (plan item 6): App functions evaluated here may use the lightweight dispatch helpers (isLightweightTaskId,
// isLightweightSession, the projection, the client, and in part B the display helpers and the page-local UI state);
// they are provided like the other imports.
import * as lightweightClient from "../../src/lightweight/client.js";
import * as lightweightProjection from "../../src/lightweight/projection.js";
import * as lightweightDisplay from "../../src/lightweight/display.js";
import * as lightweightUi from "../../src/lightweight/uiState.js";
import type {
  ResearchDataNeedCheckArtifact, ResearchSession, ResearchValidationGateDecision,
  ResearchWorkflowGenerationKind, ResearchWorkflowState,
} from "../src/types.js";

const now = "2026-09-07T18:00:00.000Z";
const issue = "The API requires an independently verifiable input route; no local scientific pass.";
function session(recommendedNextStage: "Research Contract" | "Idea Generation" | "Data Contract" = "Research Contract") {
  return {
    id: "offline-data-need-repair-presentation", updatedAt: now,
    autoResearchEnabled: false, externalDataAcquisitionEnabled: true,
    documents: [{ id: "source", fileType: "source", name: "paper.tex" }],
    workflow: normalizeWorkflow({
      stage: "data_need_check",
      sourceDigestJsonPath: "source/digest.json", sourceDigestMarkdownPath: "source/digest.tex", sourceDigestPdfPath: "source/digest.pdf",
      sourceFormulaLedgerJsonPath: "ledger/ledger.json", sourceFormulaLedgerMarkdownPath: "ledger/ledger.tex", sourceFormulaLedgerPath: "ledger/ledger.pdf",
      literatureSurveyJsonPath: "literature/survey.json", literatureSurveyMarkdownPath: "literature/survey.tex", literatureSurveyPdfPath: "literature/survey.pdf",
      researchTargetContractPath: "target/target.pdf", claimEvidenceContractPath: "cec/cec.pdf",
      dataNeedCheckPath: "data-need/check.pdf", dataNeedCheckJsonPath: "data-need/check.json",
      dataNeedCheck: {
        id: "accepted-data-need", selectedIdeaId: "idea-exact", selectedIdeaTitle: "Exact accepted question",
        overallStatus: "blocked_needs_api_acquisition", recommendedNextStage,
        summary: issue, blockers: [issue], inputs: [{ id: "D1", status: "missing" }],
        availableEvidenceIds: [], downstreamGeneratedEvidenceIds: [], userDataTemplate: [], repairRoutes: [], createdAt: now,
      } as unknown as ResearchDataNeedCheckArtifact,
      validationGateRepairRounds: { novelty_context_check: 1, data_contract: 1, data_need_check: 0 },
      continuedValidationGateIds: [], carriedCaveats: [],
    } as ResearchWorkflowState),
  } as ResearchSession;
}

function pending(recommendedRoute: "Research Contract" | "Idea Generation"): ResearchValidationGateDecision {
  return {
    decisionId: "data-need-exhausted", gateId: "data_need_check", gateLabel: "Data-Need Check",
    recommendedRoute, continueStage: "data_contract", summary: issue, issues: [issue],
    automaticRepairRounds: 1, maxAutomaticRepairRounds: 1, createdAt: now,
  };
}

function packet(recommendedRoute: "Research Contract" | "Idea Generation", status: "active" | "receipt_recorded" = "active") {
  return {
    schemaVersion: "autophysicist-repair-packet-v1" as const,
    repairId: "data-need-repair", sourceGateId: "data_need_check", sourceGateLabel: "Data-Need Check",
    targetRoute: recommendedRoute,
    targetStage: recommendedRoute === "Research Contract" ? "idea_selected" as const : "idea_generation_confirmation" as const,
    status, mode: "automatic" as const, attempt: 1, maxAttempts: 1 as const,
    summary: issue, issues: [{ id: "DNC-I1", text: issue }], verdictArtifacts: [],
    packetSha256: "a".repeat(64), createdAt: now, updatedAt: now,
  };
}

function running(kind: ResearchWorkflowGenerationKind): NonNullable<ResearchWorkflowState["generationRun"]> {
  return { id: "offline-running", kind, status: "running", participantModelIds: ["offline-model"], startedAt: now, updatedAt: now };
}

function stage(projected: ReturnType<typeof projectWorkflowNavigator>, id: string) {
  const value = projected.stages.find((entry) => entry.id === id);
  assert.ok(value, `Missing projected stage ${id}`);
  return value;
}

// Execute the current client functions after erasing TypeScript, without mounting
// React or starting a server. The science and workflow state remain read-only.
const appPath = new URL("../../src/App.tsx", import.meta.url);
const appText = fs.readFileSync(appPath, "utf8");
const appAst = ts.createSourceFile(appPath.pathname, appText, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
const clientFunctions = [
  "getSkeletonComposerPlaceholder", "getSkeletonFlowStageStatusLabel", "getPendingWorkflowRepairStageId",
  "normalizeSkeletonCompletedStageLabel", "hasUploadedResearchSource", "getSkeletonFlowBadge",
  "getSkeletonFlowStageDisplayStatus", "getRunningSkeletonStageId", "getSkeletonStageIndex",
];
const selectedClientNodes = appAst.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name && clientFunctions.includes(node.name.text));
assert.equal(selectedClientNodes.length, clientFunctions.length);
const gateMapNode = appAst.statements.find((node) => ts.isVariableStatement(node) && node.declarationList.declarations.some((declaration) => declaration.name.getText(appAst) === "VALIDATION_GATE_SKELETON_STAGE"));
assert.ok(gateMapNode);
const clientCode = ts.transpileModule([gateMapNode, ...selectedClientNodes].map((node) => node.getText(appAst)).join("\n"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }, reportDiagnostics: true,
});
assert.deepEqual(clientCode.diagnostics?.filter((entry) => entry.category === ts.DiagnosticCategory.Error), []);
const client = vm.runInNewContext(`${clientCode.outputText}\n({ getSkeletonComposerPlaceholder, getSkeletonFlowStageStatusLabel, getSkeletonFlowBadge, getSkeletonFlowStageDisplayStatus });`, {
  candidateNoveltyClosureStage, candidateNoveltyControlHint, dataNeedCheckRoutingControlHint, dataNeedCheckRoutingHold, ...lightweightProjection, ...lightweightClient, ...lightweightDisplay, ...lightweightUi,
  SKELETON_FLOW_STAGES: WORKFLOW_DEFINITION.navigatorStages,
  SKELETON_STAGE_IDS: WORKFLOW_DEFINITION.navigatorStages.map((entry) => entry.id),
  NO_CALCULATION_PROGRAM_STAGE_IDS: new Set(),
  SKELETON_COMPLETED_STAGE_LABELS: { "research contract": "research_target_contract", "idea generation": "idea_generation" },
  SKELETON_STAGE_DONE_LABELS: { data_need_check: "assessed" },
  SKELETON_STAGE_ACTIVE_LABELS: { data_need_check: "assessing" },
  getGenerationRunNavigatorSubactivityLabel: () => null,
  getManualSkeletonCompletedIndex: () => 7,
}, { timeout: 1000 }) as {
  getSkeletonComposerPlaceholder(value: ResearchSession): string;
  getSkeletonFlowStageStatusLabel(value: ResearchSession, stageId: string, status: string): string;
  getSkeletonFlowBadge(value: ResearchSession): string;
  getSkeletonFlowStageDisplayStatus(value: ResearchSession, stageId: string, stageIndex: number): string;
};

for (const targetRoute of ["Research Contract", "Idea Generation"] as const) {
  test(`Data-Need ${targetRoute} return advertises its own 0/1 opportunity and preserves the API finding`, () => {
    const value = session(targetRoute);
    const before = structuredClone(value.workflow);
    const projected = projectWorkflowNavigator(value);
    assert.equal(projected.activeStageId, "data_need_check");
    assert.equal(projected.reason, "checkpoint");
    assert.equal(stage(projected, "data_need_check").statusLabel, "repair ready / automatic 0/1");
    assert.equal(stage(projected, "data_contract").status, "upcoming");
    assert.equal(client.getSkeletonFlowBadge(value), "Data-Need Check");
    for (const id of ["data_need_check", "data_contract"]) {
      assert.equal(client.getSkeletonFlowStageDisplayStatus(value, id, projected.stages.findIndex((entry) => entry.id === id)), stage(projected, id).status);
    }
    assert.equal(client.getSkeletonFlowStageStatusLabel(value, "data_need_check", "current"), stage(projected, "data_need_check").statusLabel);
    const hint = client.getSkeletonComposerPlaceholder(value);
    assert.match(hint, new RegExp(targetRoute));
    assert.match(hint, /0\/1|one|once|1 automatic/i);
    assert.doesNotMatch(hint, /not yet configured|Continue remains paused|scientific pass|already passed/i);
    assert.deepEqual(value.workflow, before);
  });

  test(`Data-Need active ${targetRoute} repair shows its upstream owner, not retained downstream artifacts`, () => {
    const value = session(targetRoute);
    value.workflow.activeRepairPacket = packet(targetRoute);
    value.workflow.stage = value.workflow.activeRepairPacket.targetStage;
    value.workflow.finalReportPath = "history/final.pdf";
    value.workflow.dataContractPath = "history/data-contract.pdf";
    const before = structuredClone(value.workflow);
    const expected = targetRoute === "Research Contract" ? "research_target_contract" : "idea_generation";
    const projected = projectWorkflowNavigator(value);
    assert.equal(projected.activeStageId, expected);
    assert.equal(projected.reason, "repair");
    assert.equal(stage(projected, "data_need_check").status, "upcoming");
    assert.equal(stage(projected, "data_contract").status, "upcoming");
    assert.equal(stage(projected, "final_report").status, "upcoming");
    assert.match(client.getSkeletonComposerPlaceholder(value), new RegExp(`API-directed ${targetRoute} repair`));
    assert.deepEqual(value.workflow, before);
  });

  test(`Data-Need running ${targetRoute} repair keeps the currently executing API owner active`, () => {
    const value = session(targetRoute);
    value.workflow.activeRepairPacket = packet(targetRoute);
    value.workflow.stage = value.workflow.activeRepairPacket.targetStage;
    value.workflow.generationRun = running(targetRoute === "Research Contract" ? "research_target_contract" : "idea_generation");
    const projected = projectWorkflowNavigator(value);
    assert.equal(projected.activeStageId, targetRoute === "Research Contract" ? "research_target_contract" : "idea_generation");
    assert.equal(projected.reason, "running");
    assert.equal(stage(projected, "data_need_check").status, "upcoming");
    assert.match(client.getSkeletonComposerPlaceholder(value), /running the current stage/);
  });

  test(`Data-Need ${targetRoute} exhausted decision exposes 1/1 and explicit extra repair without fabricating a pass`, () => {
    const value = session(targetRoute);
    value.workflow.validationGateRepairRounds!.data_need_check = 1;
    value.workflow.pendingValidationGateDecision = pending(targetRoute);
    value.workflow.finalReportPath = "history/final.pdf";
    const before = structuredClone(value.workflow);
    const projected = projectWorkflowNavigator(value);
    assert.equal(projected.activeStageId, "data_need_check");
    assert.equal(projected.reason, "gate_decision");
    assert.equal(stage(projected, "data_need_check").status, "failed");
    assert.equal(stage(projected, "data_need_check").statusLabel, "needs repair / automatic 1/1 exhausted");
    assert.equal(stage(projected, "data_contract").status, "upcoming");
    assert.equal(client.getSkeletonFlowBadge(value), "Data-Need Check repair decision");
    assert.equal(client.getSkeletonFlowStageDisplayStatus(value, "data_need_check", projected.stages.findIndex((entry) => entry.id === "data_need_check")), "failed");
    assert.equal(projected.stages.filter((entry) => ["current", "failed"].includes(entry.status)).length, 1);
    const hint = client.getSkeletonComposerPlaceholder(value);
    assert.match(hint, /1\/1|exhausted/i);
    assert.match(hint, /caveat|unresolved/i);
    assert.match(hint, /rerun|2/);
    assert.match(hint, /extra|explicit|manual/i);
    assert.doesNotMatch(hint, /not yet configured|Continue remains paused/);
    assert.equal(client.getSkeletonFlowStageStatusLabel(value, "data_need_check", "failed"), stage(projected, "data_need_check").statusLabel);
    assert.deepEqual(value.workflow, before);
  });

  for (const automatic of [false, true]) {
    test(`${automatic ? "Auto" : "Manual"} Data-Need caveated continuation retains the ${targetRoute} verdict beside the forward stage`, () => {
      const value = session(targetRoute);
      value.autoResearchEnabled = automatic;
      value.workflow.validationGateRepairRounds!.data_need_check = 1;
      value.workflow.continuedValidationGateIds = ["data_need_check"];
      value.workflow.carriedCaveats = [issue];
      value.workflow.stage = "data_contract";
      const before = structuredClone(value.workflow);
      const projected = projectWorkflowNavigator(value);
      assert.equal(projected.activeStageId, "data_contract");
      assert.equal(stage(projected, "data_need_check").status, "done");
      assert.equal(stage(projected, "data_need_check").statusLabel, "assessed / unresolved caveat");
      assert.equal(client.getSkeletonFlowStageStatusLabel(value, "data_need_check", "done"), "assessed / unresolved caveat");
      value.workflowProjection = projected;
      assert.match(client.getSkeletonComposerPlaceholder(value), /run Data Contract/);
      assert.deepEqual(value.workflow, before, "status, route, blockers and spent budgets remain unchanged by projection");
    });
  }
}

test("a recorded upstream receipt returns the navigator to the missing Data-Need recheck, not its old upstream target", () => {
  const value = session();
  value.workflow.activeRepairPacket = packet("Research Contract", "receipt_recorded");
  value.workflow.validationGateRepairRounds!.data_need_check = 1;
  value.workflow.stage = "claim_evidence_contract";
  value.workflow.dataNeedCheck = undefined;
  value.workflow.dataNeedCheckPath = undefined;
  value.workflow.dataNeedCheckJsonPath = undefined;
  const projected = projectWorkflowNavigator(value);
  assert.equal(projected.activeStageId, "data_need_check");
  assert.equal(stage(projected, "research_target_contract").status, "done");
  assert.equal(stage(projected, "data_need_check").status, "current");
  assert.equal(stage(projected, "data_contract").status, "upcoming");
  value.workflowProjection = projected;
  assert.match(client.getSkeletonComposerPlaceholder(value), /run Data-Need Check/);
});

test("the originating Data-Need recheck remains active while its receipt stays visible as lineage", () => {
  const value = session();
  value.workflow.activeRepairPacket = packet("Research Contract", "receipt_recorded");
  value.workflow.validationGateRepairRounds!.data_need_check = 1;
  value.workflow.generationRun = running("data_need_check");
  const projected = projectWorkflowNavigator(value);
  assert.equal(projected.activeStageId, "data_need_check");
  assert.equal(projected.reason, "running");
  assert.equal(stage(projected, "data_need_check").statusLabel, "assessing");
  assert.match(client.getSkeletonComposerPlaceholder(value), /running the current stage/);
  assert.equal(value.workflow.dataNeedCheck?.recommendedNextStage, "Research Contract");
});

test("Data-Need hints cannot replace another pending gate's controls", () => {
  const value = session();
  value.workflow.pendingValidationGateDecision = {
    ...pending("Research Contract"), gateId: "data_contract", gateLabel: "Data Contract",
  };
  assert.equal(dataNeedCheckRoutingControlHint(value.workflow), null);
  assert.match(client.getSkeletonComposerPlaceholder(value), /unresolved Data Contract caveat/);
  assert.equal(projectWorkflowNavigator(value).activeStageId, "data_contract");
});

test("ordinary Data Contract routing keeps its assessed label and does not claim a spent Data-Need gate", () => {
  const value = session("Data Contract");
  const projected = projectWorkflowNavigator(value);
  assert.equal(projected.activeStageId, "data_contract");
  assert.equal(stage(projected, "data_need_check").statusLabel, "assessed");
  assert.equal(dataNeedCheckRoutingControlHint(value.workflow), null);
});

test("the composer prioritizes the exact Data-Need controls and active repair UI distinguishes manual extra work from automatic budget", () => {
  const composer = selectedClientNodes.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "getSkeletonComposerPlaceholder")!.getText(appAst);
  assert.ok(composer.indexOf("if (dataNeedRoutingHint)") < composer.indexOf("const pendingDecision"));
  assert.match(appText, /data_need_check: "data_need_check"/);
  assert.match(appText, /Automatic repairs \{activeSession\.workflow\.validationGateRepairRounds\?\.data_need_check \?\? 0\}\/1/);
  assert.match(appText, /user-requested extra repair/);
  assert.match(appText, /return to Data-Need Check for recheck/);
});
