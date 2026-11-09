// Presentation only: never selects a candidate or authorizes a workflow route.
export function candidateNoveltyControlHint(workflow) {
  if (workflow?.candidateNoveltyClosure?.status === "closed") {
    return "Internally closed: no publishable target was selected; no manuscript or submission is authorized. Reply rerun or 2 only to explicitly reopen the registered Idea Generation repair. Continue keeps this record closed.";
  }
  const decision = workflow?.pendingValidationGateDecision;
  if (decision?.gateId === "novelty_context_check" &&
      ["idea_selected", "idea_confirm_selection"].includes(decision.continueStage) &&
      ["idea generation", "idea_generation", "idea_generation_confirmation"].includes(String(decision.recommendedRoute ?? "").trim().toLowerCase()) &&
      decision.maxAutomaticRepairRounds > 0 &&
      decision.automaticRepairRounds >= decision.maxAutomaticRepairRounds) {
    return "Reply continue or 1 to use an eligible candidate board; without one, this checkpoint stays paused. Reply close for an internal no-target closure, or rerun / 2 for the API-recommended repair. Neither action resets the automatic repair budget or grants journal readiness.";
  }
  return null;
}

export function candidateNoveltyClosureStage(workflow, stageId, sourceAvailable) {
  if (workflow?.candidateNoveltyClosure?.status !== "closed") return null;
  if (stageId === "final_report") return { status: "done", statusLabel: "internal closure / no manuscript" };
  if (stageId === "novelty_context_check") return { status: "done", statusLabel: "reviewed / no selectable target" };
  const prefixEvidence = {
    reference_intake: sourceAvailable,
    source_resolution_digest: workflow.sourceDigestJsonPath && workflow.sourceDigestMarkdownPath && workflow.sourceDigestPdfPath,
    source_formula_ledger: workflow.sourceFormulaLedgerJsonPath && workflow.sourceFormulaLedgerMarkdownPath && workflow.sourceFormulaLedgerPath,
    literature_survey: workflow.literatureSurveyJsonPath && workflow.literatureSurveyMarkdownPath && workflow.literatureSurveyPdfPath,
    idea_generation: workflow.ideas?.length,
  };
  if (Object.hasOwn(prefixEvidence, stageId) && prefixEvidence[stageId]) {
    return { status: "done", statusLabel: "completed" };
  }
  return { status: "skipped", statusLabel: "not run / internally closed" };
}

export function candidateNoveltyMechanicalControl(workflow, content) {
  const command = String(content ?? "").trim().toLowerCase();
  const close = ["close", "internal closure", "内部结案", "结案"].includes(command);
  if (workflow?.candidateNoveltyClosure?.status === "closed") {
    return close || ["continue", "1"].includes(command);
  }
  return close && candidateNoveltyControlHint(workflow) !== null;
}

export function candidateNoveltyArtifactIsCurrent(workflow, kind) {
  if (workflow?.candidateNoveltyClosure?.status !== "closed") return true;
  return new Set([
    "source_file", "source_digest_pdf", "source_formula_ledger_pdf", "literature_pdf",
    "idea_report_pdf", "novelty_context_check_pdf", "source_manifest_json",
    "source_bibliography_bib", "source_citation_keys_json",
  ]).has(kind);
}
