import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const indexSource = fs.readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");

const manualRepairRoutes = [
  ["source-digest", "applyManualSourceDigest"],
  ["literature-survey", "applyManualLiteratureSurvey"],
  ["ideas", "applyManualIdeaGeneration"],
  ["idea-check", "applyManualIdeaNoveltyCheck"],
  ["research-target-contract", "applyManualResearchTargetContract"],
  ["claim-evidence-contract", "applyManualClaimEvidenceContract"],
  ["data-need-check", "applyManualDataNeedCheck"],
  ["data-contract", "applyManualDataContract"],
  ["data-intake-validation", "applyManualDataIntakeValidation"],
  ["bounded-derivation-plan", "applyManualBoundedDerivationPlan"],
  ["bounded-derivation-execution", "applyManualBoundedDerivationExecution"],
  ["derivation-review", "applyManualDerivationReview"],
  ["calculation-need-check", "applyManualCalculationNeedCheck"],
  ["bounded-programming-plan", "applyManualBoundedProgrammingPlan"],
  ["bounded-code-generation", "applyManualBoundedCodeGeneration"],
  ["bounded-program-execution", "applyManualBoundedProgramExecution"],
  ["computation-review", "applyManualComputationReview"],
  ["evidence-ledger", "applyManualEvidenceLedger"],
  ["claim-reconciliation", "applyManualClaimReconciliation"],
  ["manuscript-draft", "applyManualManuscriptDraft"],
  ["manuscript-review", "applyManualManuscriptReview"],
  ["journal-fit-review", "applyManualJournalFitReview"],
  ["final-report", "applyManualFinalReport"],
] as const;

test("manual workflow routes preserve Canonical Repair transport fields", () => {
  assert.match(
    indexSource,
    /function readManualCanonicalRepairTransport\([\s\S]*?payload\.repairReceipt[\s\S]*?payload\.canonicalRepairOperationScope/,
  );

  for (const [route, method] of manualRepairRoutes) {
    const routeMarker = `app.post("/api/sessions/:id/workflow/manual/${route}"`;
    const routeStart = indexSource.indexOf(routeMarker);
    assert.notEqual(routeStart, -1, `missing manual route ${route}`);
    const nextRouteStart = indexSource.indexOf("app.post(", routeStart + routeMarker.length);
    const routeSource = indexSource.slice(
      routeStart,
      nextRouteStart === -1 ? indexSource.length : nextRouteStart,
    );
    assert.match(routeSource, new RegExp(`orchestrator\\.${method}\\(`));
    assert.match(
      routeSource,
      /\.\.\.readManualCanonicalRepairTransport\(request\.body\)/,
      `${route} must forward the validated top-level repair receipt and operation scope`,
    );
  }
});
