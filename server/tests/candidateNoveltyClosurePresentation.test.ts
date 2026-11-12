import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  candidateNoveltyClosureStage,
  candidateNoveltyControlHint,
  candidateNoveltyMechanicalControl,
  candidateNoveltyArtifactIsCurrent,
} from "../../shared/candidate-novelty-presentation.mjs";
import { projectWorkflowNavigator } from "../src/services/workflowNavigatorProjection.js";
import { normalizeWorkflow } from "../src/services/storage.js";
import type { ResearchSession } from "../src/types.js";

function closedSession(): ResearchSession {
  return {
    id: "offline-no-target-presentation",
    updatedAt: "2026-09-07T00:00:00.000Z",
    workflowRevision: 8,
    documents: [{ fileType: "source", name: "paper.tex" }],
    workflow: normalizeWorkflow({
      stage: "final_report",
      sourceDigestJsonPath: "source/digest.json",
      sourceDigestMarkdownPath: "source/digest.tex",
      sourceDigestPdfPath: "source/digest.pdf",
      sourceFormulaLedgerJsonPath: "ledger/ledger.json",
      sourceFormulaLedgerMarkdownPath: "ledger/ledger.tex",
      sourceFormulaLedgerPath: "ledger/ledger.pdf",
      literatureSurveyJsonPath: "literature/survey.json",
      literatureSurveyMarkdownPath: "literature/survey.tex",
      literatureSurveyPdfPath: "literature/survey.pdf",
      ideas: [],
    } as ResearchSession["workflow"]),
  } as ResearchSession;
}

function closure() {
  return {
    schemaVersion: "candidate-novelty-closure-v1" as const,
    closureId: "offline-closure",
    status: "closed" as const,
    createdAt: "2026-09-07T00:00:00.000Z",
    outcome: "no_publishable_target_selected" as const,
    terminalClass: "internal_report_closure" as const,
    artifactPath: "closures/no-target.json",
    artifactSha256: "a".repeat(64),
    sourceStage: "idea_generation_confirmation" as const,
    sourceDecision: {
      decisionId: "offline-decision", gateId: "novelty_context_check" as const,
      gateLabel: "Novelty Context Check", recommendedRoute: "Idea Generation",
      continueStage: "idea_selected" as const, automaticRepairRounds: 1, maxAutomaticRepairRounds: 1,
      summary: "The API excluded the board.", issues: ["No eligible central candidate."],
      createdAt: "2026-09-07T00:00:00.000Z",
    },
  };
}

test("closed no-target projection cannot mark stale downstream authority as completed", () => {
  const session = closedSession();
  session.workflow.candidateNoveltyClosure = closure();
  Object.assign(session.workflow, {
    selectedIdeaId: "stale-target", researchTargetContractPath: "old/target.pdf",
    claimEvidenceContractPath: "old/cec.pdf", dataNeedCheckPath: "old/data.pdf",
    manuscriptDraftPath: "old/manuscript.pdf", journalFitReviewPath: "old/fit.pdf",
    journalFitReview: { allowedJournalSubmission: true, allowedArxivExport: true },
    finalReportPath: "old/final.pdf", finalReport: { achievedLevel: "journal_ready" },
    generationRun: { status: "running", kind: "manuscript_draft" },
  });
  const projected = projectWorkflowNavigator(session);
  assert.equal(projected.reason, "complete");
  assert.equal(projected.nextStageId, undefined);
  assert.equal(projected.activeStageId, undefined);
  assert.match(projected.badge, /Internally closed \/ no publishable target/);
  const noveltyIndex = projected.stages.findIndex(stage => stage.id === "novelty_context_check");
  for (const stage of projected.stages.slice(noveltyIndex + 1, -1)) {
    assert.equal(stage.status, "skipped", stage.id);
    assert.equal(stage.statusLabel, "not run / internally closed", stage.id);
  }
  assert.equal(projected.stages.at(-1)?.statusLabel, "internal closure / no manuscript");
  assert.equal(projected.stages[noveltyIndex].statusLabel, "reviewed / no selectable target");
  for (const stage of projected.stages) {
    assert.deepEqual(candidateNoveltyClosureStage(session.workflow, stage.id, true),
      { status: stage.status, statusLabel: stage.statusLabel }, "Backend and client fallback use the same presentation rule.");
  }
});

test("missing source artifacts are not manufactured as complete by the closure display", () => {
  const session = closedSession();
  session.workflow.candidateNoveltyClosure = closure();
  session.workflow.sourceFormulaLedgerJsonPath = undefined;
  assert.deepEqual(candidateNoveltyClosureStage(session.workflow, "source_formula_ledger", true),
    { status: "skipped", statusLabel: "not run / internally closed" });
});

test("candidate exhausted controls disclose pause and explicit closure, not unconditional continuation", () => {
  const workflow = { pendingValidationGateDecision: closure().sourceDecision };
  const hint = candidateNoveltyControlHint(workflow);
  assert.match(hint!, /without one, this checkpoint stays paused/);
  assert.match(hint!, /close for an internal no-target closure/);
  assert.match(hint!, /Neither action resets the automatic repair budget/);
  assert.equal(candidateNoveltyControlHint({ pendingValidationGateDecision: { ...workflow.pendingValidationGateDecision,
    automaticRepairRounds: 0 } }), null);
  assert.equal(candidateNoveltyControlHint({ pendingValidationGateDecision: { ...workflow.pendingValidationGateDecision,
    continueStage: "claim_evidence_contract" } }), null);
});

test("closed controls override stale pending decisions while an explicit reopened receipt restores ordinary presentation", () => {
  const workflow = { candidateNoveltyClosure: closure(), pendingValidationGateDecision: closure().sourceDecision };
  assert.match(candidateNoveltyControlHint(workflow)!, /^Internally closed/);
  assert.match(candidateNoveltyControlHint(workflow)!, /Continue keeps this record closed/);
  const reopened = { candidateNoveltyClosure: { ...closure(), status: "reopened" } };
  assert.equal(candidateNoveltyControlHint(reopened), null);
  assert.equal(candidateNoveltyClosureStage(reopened, "data_need_check", true), null);
  assert.equal(candidateNoveltyControlHint(), null);
});

test("closed current-results cards exclude historical journal-ready files without deleting source history", () => {
  const workflow = { candidateNoveltyClosure: closure() };
  for (const kind of ["research_target_contract_pdf", "claim_evidence_contract_json", "data_contract_csv",
    "manuscript_draft_pdf", "journal_fit_review_pdf", "final_report_pdf", "final_report_json", "figures", "repair_receipt_json"]) {
    assert.equal(candidateNoveltyArtifactIsCurrent(workflow, kind), false, kind);
  }
  for (const kind of ["source_file", "source_digest_pdf", "source_formula_ledger_pdf", "literature_pdf",
    "idea_report_pdf", "novelty_context_check_pdf", "source_manifest_json"]) {
    assert.equal(candidateNoveltyArtifactIsCurrent(workflow, kind), true, kind);
  }
  assert.equal(candidateNoveltyArtifactIsCurrent({ candidateNoveltyClosure: { status: "reopened" } }, "final_report_pdf"), true);
  const app = fs.readFileSync(new URL("../../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /files: item\.files\.filter\(\(file\) => candidateNoveltyArtifactIsCurrent/);
  assert.match(app, /visiblePrimaryArtifactItems = currentArtifactItems\(primaryArtifactActionItems\)/);
  assert.match(app, /visibleSupportingArtifactItems = currentArtifactItems\(supportingArtifactActionItems\)/);
});

test("only explicit mechanical candidate controls bypass model selection in both client and HTTP transport", () => {
  const pending = { pendingValidationGateDecision: closure().sourceDecision };
  const closed = { candidateNoveltyClosure: closure() };
  for (const content of ["close", "internal closure", "内部结案", "结案"]) {
    assert.equal(candidateNoveltyMechanicalControl(pending, content), true);
    assert.equal(candidateNoveltyMechanicalControl(closed, content), true);
    assert.equal(candidateNoveltyMechanicalControl({}, content), false);
  }
  for (const content of ["rerun", "2", "generate manuscript", "close then rerun"]) {
    assert.equal(candidateNoveltyMechanicalControl(pending, content), false);
    assert.equal(candidateNoveltyMechanicalControl(closed, content), false);
  }
  assert.equal(candidateNoveltyMechanicalControl(pending, "1"), false);
  assert.equal(candidateNoveltyMechanicalControl(closed, "1"), true);
  const server = fs.readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
  const turn = server.slice(server.indexOf('app.post("/api/sessions/:id/workflow/turn"'));
  assert.match(turn, /candidateNoveltyMechanicalControl\(session\.workflow, content\)/);
  assert.match(turn, /if \(!selectedModels\.length && !mechanicalCandidateControl\)/);
  const app = fs.readFileSync(new URL("../../src/App.tsx", import.meta.url), "utf8");
  assert.equal(app.match(/!selectedModelId && !candidateNoveltyMechanicalControl\(activeSession\.workflow, draft\)/g)?.length, 2);
});
