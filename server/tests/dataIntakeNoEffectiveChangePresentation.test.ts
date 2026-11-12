import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { normalizeWorkflow } from "../src/services/storage.js";
import { projectWorkflowNavigator } from "../src/services/workflowNavigatorProjection.js";
import { candidateNoveltyClosureStage, candidateNoveltyControlHint } from "../../shared/candidate-novelty-presentation.mjs";
import { dataNeedCheckRoutingControlHint } from "../../shared/data-need-routing.mjs";
// M6 (plan item 6): App functions evaluated here may use the lightweight dispatch helpers (isLightweightTaskId,
// isLightweightSession, the projection, the client, and in part B the display helpers and the page-local UI state);
// they are provided like the other imports.
import * as lightweightClient from "../../src/lightweight/client.js";
import * as lightweightProjection from "../../src/lightweight/projection.js";
import * as lightweightDisplay from "../../src/lightweight/display.js";
import * as lightweightUi from "../../src/lightweight/uiState.js";
import type { ResearchDataIntakeValidationArtifact, ResearchSession, ResearchWorkflowState } from "../src/types.js";

const now = "2026-09-07T22:00:00.000Z";
const issue = "The input remains unvalidated; retrying produced no effective repair.";

function fixture(rounds = 0, autoResearchEnabled = false): ResearchSession {
  const workflow = normalizeWorkflow({
    stage: "data_contract",
    sourceDigestJsonPath: "source/digest.json", sourceDigestMarkdownPath: "source/digest.tex", sourceDigestPdfPath: "source/digest.pdf",
    sourceFormulaLedgerJsonPath: "ledger/ledger.json", sourceFormulaLedgerMarkdownPath: "ledger/ledger.tex", sourceFormulaLedgerPath: "ledger/ledger.pdf",
    literatureSurveyJsonPath: "literature/survey.json", literatureSurveyMarkdownPath: "literature/survey.tex", literatureSurveyPdfPath: "literature/survey.pdf",
    dataIntakeValidation: {
      id: "original-nonpass", status: "needs_repair", declaredScopeReady: false, summary: issue,
    } as unknown as ResearchDataIntakeValidationArtifact,
    dataIntakeValidationJsonPath: "data-intake/nonpass.json",
    dataIntakeValidationPath: "data-intake/nonpass.pdf",
    finalReportPath: "history/final-report.pdf",
    validationGateRepairRounds: { data_intake_validation: rounds, data_contract: 1, novelty_context_check: 1 },
    carriedCaveats: [issue], continuedValidationGateIds: [],
  } as ResearchWorkflowState);
  workflow.pendingValidationGateDecision = {
    decisionId: "no-change-choice", gateId: "data_intake_validation", gateLabel: "Data Intake Validation",
    recommendedRoute: "Data Contract", continueStage: "plan_selection",
    summary: issue, issues: [issue], automaticRepairRounds: rounds, maxAutomaticRepairRounds: 1, createdAt: now,
    noEffectiveChange: {
      runId: "stopped-repair", repairId: "original-repair", packetSha256: "a".repeat(64), recordedAt: now, reason: issue,
    },
  };
  workflow.activeRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1", repairId: "original-repair",
    sourceGateId: "data_intake_validation", sourceGateLabel: "Data Intake Validation",
    targetRoute: "Data Contract", targetStage: "data_contract", status: "active", mode: "automatic",
    attempt: 1, maxAttempts: 1, summary: issue, issues: [{ id: "DIV-I1", text: issue }],
    verdictArtifacts: [], packetSha256: "a".repeat(64), createdAt: now, updatedAt: now,
  };
  workflow.generationRun = {
    id: "stopped-repair", kind: "data_contract", status: "stopped", participantModelIds: ["offline-model"],
    startedAt: now, updatedAt: now,
  };
  return {
    id: "offline-div-no-change-presentation", updatedAt: now, autoResearchEnabled,
    externalDataAcquisitionEnabled: true, documents: [{ id: "source", fileType: "source", name: "source.tex" }], workflow,
  } as ResearchSession;
}

// Execute the actual client presentation functions without mounting React,
// dispatching controls, or opening any live session or artifact.
const appPath = new URL("../../src/App.tsx", import.meta.url);
const appText = fs.readFileSync(appPath, "utf8");
const ast = ts.createSourceFile(appPath.pathname, appText, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
const names = ["hasDerivationReviewNoEffectiveChangeDecision", "getSkeletonComposerPlaceholder", "getSkeletonFlowStageStatusLabel", "getSkeletonFlowBadge"];
const nodes = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text));
assert.equal(nodes.length, names.length);
const code = ts.transpileModule(nodes.map((node) => node.getText(ast)).join("\n"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }, reportDiagnostics: true,
});
assert.deepEqual(code.diagnostics?.filter((entry) => entry.category === ts.DiagnosticCategory.Error), []);
const client = vm.runInNewContext(`${code.outputText}\n({ ${names.join(", ")} });`, {
  candidateNoveltyClosureStage, candidateNoveltyControlHint, dataNeedCheckRoutingControlHint, ...lightweightProjection, ...lightweightClient, ...lightweightDisplay, ...lightweightUi,
  hasUploadedResearchSource: () => true,
}, { timeout: 1000 }) as {
  getSkeletonComposerPlaceholder(value: ResearchSession): string;
  getSkeletonFlowStageStatusLabel(value: ResearchSession, stageId: string, status: string): string;
  getSkeletonFlowBadge(value: ResearchSession): string;
};

for (const auto of [false, true]) {
  for (const rounds of [0, 1]) {
    test(`DIV no-change pause shows actual ${rounds}/1 usage and explicit controls with Auto ${auto}`, () => {
      const value = fixture(rounds, auto);
      const before = structuredClone(value);
      const projected = projectWorkflowNavigator(value);
      assert.equal(projected.activeStageId, "data_intake_validation");
      assert.equal(projected.reason, "gate_decision");
      assert.equal(projected.badge, "Data Intake Validation repair paused / no effective change");
      const stage = projected.stages.find((entry) => entry.id === "data_intake_validation")!;
      assert.equal(stage.status, "failed");
      assert.equal(stage.statusLabel, `paused / no effective change / budget ${rounds}/1 used`);
      assert.equal(projected.stages.find((entry) => entry.id === "derivation_plan")?.status, "upcoming");
      assert.equal(projected.stages.find((entry) => entry.id === "final_report")?.status, "upcoming");
      assert.equal(client.getSkeletonFlowBadge(value), projected.badge);
      assert.equal(client.getSkeletonFlowStageStatusLabel(value, stage.id, stage.status), stage.statusLabel);
      const hint = client.getSkeletonComposerPlaceholder(value);
      assert.match(hint, new RegExp(`${rounds}/1 budget used`));
      assert.match(hint, /this attempt consumed no round/);
      assert.match(hint, /continue or 1 to abandon this unfinished repair and move to Derivation/);
      assert.match(hint, /original non-passing finding and caveat/);
      assert.match(hint, /rerun or 2 to retry the same repair packet/);
      assert.match(hint, /budget stays unchanged/);
      assert.match(hint, /Auto Research waits for your explicit choice/);
      assert.doesNotMatch(`${hint} ${stage.statusLabel} ${projected.badge}`, /exhausted|extra repair|scientific pass|already passed|reset/i);
      assert.deepEqual(value, before, "read-only presentation cannot change evidence, packet, or counters");

      // A server projection and client fallback expose the same pending state.
      const withProjection = { ...value, workflowProjection: projected };
      assert.equal(client.getSkeletonFlowBadge(withProjection), projected.badge);
      assert.equal(client.getSkeletonFlowStageStatusLabel(withProjection, stage.id, stage.status), stage.statusLabel);
      assert.equal(client.getSkeletonComposerPlaceholder(withProjection), hint);
    });
  }
}

test("ordinary DIV gate decisions keep their existing controls and do not claim no-change", () => {
  const value = fixture(1);
  delete value.workflow.pendingValidationGateDecision!.noEffectiveChange;
  const projected = projectWorkflowNavigator(value);
  assert.equal(projected.activeStageId, "data_intake_validation");
  assert.equal(projected.badge, "Data Intake Validation repair decision");
  assert.equal(client.getSkeletonFlowBadge(value), projected.badge);
  assert.equal(client.getSkeletonFlowStageStatusLabel(value, "data_intake_validation", "failed"), "needs repair");
  assert.equal(client.getSkeletonComposerPlaceholder(value), "Reply 1 to continue with the unresolved Data Intake Validation caveat, or 2 to execute its API-recommended repair route.");
});

test("a marker on another gate cannot advertise DIV abandonment or change its existing stage", () => {
  const value = fixture(1);
  value.workflow.pendingValidationGateDecision!.gateId = "data_contract";
  value.workflow.pendingValidationGateDecision!.gateLabel = "Data Contract";
  const projected = projectWorkflowNavigator(value);
  assert.equal(projected.activeStageId, "data_contract");
  assert.equal(projected.badge, "Data Contract repair decision");
  assert.equal(client.getSkeletonFlowBadge(value), projected.badge);
  assert.equal(client.getSkeletonFlowStageStatusLabel(value, "data_contract", "failed"), "needs repair");
  assert.equal(client.getSkeletonComposerPlaceholder(value), "Reply 1 to continue with the unresolved Data Contract caveat, or 2 to execute its API-recommended repair route.");
});

test("running repair still shows the existing wait instruction, not a concurrent choice", () => {
  const value = fixture();
  value.workflow.generationRun!.status = "running";
  const before = structuredClone(value);
  assert.match(client.getSkeletonComposerPlaceholder(value), /running the current stage\. Please wait/);
  assert.deepEqual(value, before);
});
function derivationFixture(rounds = 0, autoResearchEnabled = false): ResearchSession {
  const value = fixture(rounds, autoResearchEnabled);
  value.workflow.stage = "idea_selected";
  const decision = value.workflow.pendingValidationGateDecision!;
  decision.gateId = "derivation_review";
  decision.gateLabel = "Derivation Review";
  decision.continueStage = "calculation_need_check";
  decision.recommendedRoute = "research_target_contract";
  decision.inlineVerdictJson = { status: "needs_revision", repairRoute: "research_target_contract", summary: issue };
  value.workflow.validationGateRepairRounds!.derivation_review = rounds;
  const packet = value.workflow.activeRepairPacket!;
  packet.sourceGateId = "derivation_review";
  packet.sourceGateLabel = "Derivation Review";
  packet.targetStage = "idea_selected";
  packet.targetRoute = "research_target_contract";
  packet.derivationReviewContinuationSnapshot = {
    path: "workflow-history/derivation-review-original.json",
    byteSize: 1200, sha256: "b".repeat(64), schemaVersion: "derivation-review-repair-continuation-v1",
  };
  value.workflow.generationRun!.kind = "research_target_contract";
  value.workflow.generationRun!.finishedAt = now;
  return value;
}

for (const auto of [false, true]) {
  for (const rounds of [0, 1]) {
    test(`DER no-change pause shows ${rounds}/1 usage, original nonpass and explicit controls with Auto ${auto}`, () => {
      const value = derivationFixture(rounds, auto);
      const before = structuredClone(value);
      const projected = projectWorkflowNavigator(value);
      assert.equal(projected.activeStageId, "derivation_review");
      assert.equal(projected.reason, "gate_decision");
      assert.equal(projected.badge, "Derivation Review repair paused / no effective change");
      const stage = projected.stages.find(entry => entry.id === "derivation_review")!;
      assert.equal(stage.status, "failed");
      assert.equal(stage.statusLabel, `paused / no effective change / budget ${rounds}/1 used`);
      assert.equal(projected.stages.find(entry => entry.id === "calculation_need_check")?.status, "upcoming");
      assert.equal(projected.stages.find(entry => entry.id === "final_report")?.status, "upcoming");
      assert.equal(client.getSkeletonFlowBadge(value), projected.badge);
      assert.equal(client.getSkeletonFlowStageStatusLabel(value, stage.id, stage.status), stage.statusLabel);
      const hint = client.getSkeletonComposerPlaceholder(value);
      assert.match(hint, new RegExp(`${rounds}/1 budget used`));
      assert.match(hint, /this attempt consumed no round/);
      assert.match(hint, /continue or 1 to abandon this unfinished repair and move to Calculation-Need Check/);
      assert.match(hint, /original failed Review and caveat/);
      assert.match(hint, /complete Plan, derivation, Source and Data evidence remain preserved in the bound snapshot/);
      assert.match(hint, /not a scientific pass or permission to use failed load-bearing equations/);
      assert.match(hint, /rerun or 2 to retry the same repair packet/);
      assert.match(hint, /budget stays unchanged/);
      assert.match(hint, /Auto Research waits for your explicit choice/);
      assert.doesNotMatch(`${hint} ${stage.statusLabel} ${projected.badge}`, /exhausted|extra repair|already passed|reset/i);
      const withProjection = { ...value, workflowProjection: projected };
      assert.equal(client.getSkeletonFlowBadge(withProjection), projected.badge);
      assert.equal(client.getSkeletonFlowStageStatusLabel(withProjection, stage.id, stage.status), stage.statusLabel);
      assert.equal(client.getSkeletonComposerPlaceholder(withProjection), hint);
      assert.deepEqual(value, before, "Presentation cannot restore authority, alter the failed Review or consume a round");
    });
  }
}

const invalidDerivationBindings: [string, (value: ResearchSession) => void][] = [
  ["DIV continue stage", value => { value.workflow.pendingValidationGateDecision!.continueStage = "plan_selection"; }],
  ["another packet source gate", value => { value.workflow.activeRepairPacket!.sourceGateId = "data_intake_validation"; }],
  ["another repair target", value => { value.workflow.activeRepairPacket!.targetStage = "derivation_review"; }],
  ["completed packet", value => { value.workflow.activeRepairPacket!.status = "receipt_recorded"; }],
  ["missing original snapshot", value => { delete value.workflow.activeRepairPacket!.derivationReviewContinuationSnapshot; }],
  ["another repair ID", value => { value.workflow.activeRepairPacket!.repairId = "other-repair"; }],
  ["another packet hash", value => { value.workflow.activeRepairPacket!.packetSha256 = "c".repeat(64); }],
  ["another stopped run", value => { value.workflow.generationRun!.id = "other-run"; }],
  ["another run kind", value => { value.workflow.generationRun!.kind = "derivation_review"; }],
  ["another run finish time", value => { value.workflow.generationRun!.finishedAt = "2026-09-07T23:00:00.000Z"; }],
  ["missing finished timestamp", value => { delete value.workflow.generationRun!.finishedAt; }],
  ["completed run instead of typed stopped run", value => { value.workflow.generationRun!.status = "completed"; }],
];

for (const [name, mutate] of invalidDerivationBindings) {
  test(`a DER marker with ${name} cannot advertise bound no-change recovery`, () => {
    const value = derivationFixture();
    mutate(value);
    const before = structuredClone(value);
    const projected = projectWorkflowNavigator(value);
    assert.equal(projected.activeStageId, "derivation_review");
    assert.equal(projected.badge, "Derivation Review repair decision");
    assert.equal(client.getSkeletonFlowBadge(value), projected.badge);
    assert.equal(client.getSkeletonFlowStageStatusLabel(value, "derivation_review", "failed"), "needs repair");
    assert.equal(projected.stages.find(entry => entry.id === "derivation_review")?.statusLabel, "needs repair");
    assert.doesNotMatch(client.getSkeletonComposerPlaceholder(value), /abandon|same repair packet|bound snapshot|no effective change/);
    assert.deepEqual(value, before);
  });
}

test("a bare DER marker copied from DIV does not authorize the specialized continuation presentation", () => {
  const value = fixture();
  value.workflow.pendingValidationGateDecision!.gateId = "derivation_review";
  value.workflow.pendingValidationGateDecision!.gateLabel = "Derivation Review";
  assert.equal(projectWorkflowNavigator(value).badge, "Derivation Review repair decision");
  assert.doesNotMatch(client.getSkeletonComposerPlaceholder(value), /Calculation-Need Check|abandon/);
});

test("a running DER repair retains the wait instruction instead of offering a concurrent decision", () => {
  const value = derivationFixture();
  value.workflow.generationRun!.status = "running";
  const before = structuredClone(value);
  assert.match(client.getSkeletonComposerPlaceholder(value), /running the current stage\. Please wait/);
  assert.deepEqual(value, before);
});

test("after explicit DER continuation the navigator retains the caveat and does not mark Calculation-Need complete", () => {
  const value = derivationFixture();
  delete value.workflow.pendingValidationGateDecision;
  delete value.workflow.activeRepairPacket;
  delete value.workflow.generationRun;
  value.workflow.stage = "calculation_need_check";
  value.workflow.continuedValidationGateIds = ["derivation_review"];
  const before = structuredClone(value);
  const projected = projectWorkflowNavigator(value);
  assert.equal(projected.activeStageId, "calculation_need_check");
  const stage = projected.stages.find(entry => entry.id === "derivation_review")!;
  assert.equal(stage.status, "done");
  assert.equal(stage.statusLabel, "reviewed / continued with caveat");
  assert.equal(client.getSkeletonFlowStageStatusLabel(value, stage.id, stage.status), stage.statusLabel);
  assert.equal(projected.stages.find(entry => entry.id === "calculation_need_check")?.status, "current");
  assert.equal(projected.stages.find(entry => entry.id === "final_report")?.status, "upcoming");
  assert.deepEqual(value, before);
});
