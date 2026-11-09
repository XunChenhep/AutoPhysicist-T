import workflowDefinition from "../workflow-definition.json" with { type: "json" };

// Pure control-plane routing, shared by the engine and UI. No scientific verdicts.
export const DATA_NEED_REPAIR_GATE = Object.freeze(workflowDefinition.scientificGateRegistry.data_need_check);
export const DATA_NEED_ROUTING_MESSAGES = Object.freeze({
  noDataHandoffRequiresEmptyInputs:
    "ready_for_derivation_plan_no_data_handoff requires an empty inputs array.",
  emptyInputsRequireNoDataHandoff:
    "An empty inputs array must use ready_for_derivation_plan_no_data_handoff so routing is explicit.",
  noDataHandoffMustRecommendDerivationPlan:
    "A no-data-handoff artifact must recommend Derivation Plan.",
  derivationPlanRequiresNoDataHandoff:
    "Derivation Plan requires an empty inputs array and ready_for_derivation_plan_no_data_handoff; non-empty inputs must retain Data Contract and Data Intake Validation even when already available.",
});

export function resolveDataNeedCheckContinuation(artifact) {
  if (!artifact) {
    return { kind: "invalid", issue: "An accepted Data-Need Check is required before continuation." };
  }
  const recommendation = artifact.recommendedNextStage?.trim() ?? "";
  const inputsCount = artifact.inputs?.length ?? 0;
  const noDataHandoff = artifact.overallStatus === "ready_for_derivation_plan_no_data_handoff";
  if (noDataHandoff && inputsCount !== 0) {
    return { kind: "invalid", issue: DATA_NEED_ROUTING_MESSAGES.noDataHandoffRequiresEmptyInputs };
  }
  // Only historical accepted artifacts may omit the recommendation. The current
  // API validator still requires it, so this does not widen new-artifact acceptance.
  if (!recommendation) {
    return {
      kind: "forward",
      stage: inputsCount === 0 && (noDataHandoff || artifact.overallStatus === "ready_for_derivation_plan")
        ? "plan"
        : "data_contract",
    };
  }
  if (noDataHandoff && recommendation !== "Derivation Plan") {
    return { kind: "invalid", issue: DATA_NEED_ROUTING_MESSAGES.noDataHandoffMustRecommendDerivationPlan };
  }
  if (DATA_NEED_REPAIR_GATE.allowedUpstreamRoutes.includes(recommendation)) {
    if (inputsCount === 0) {
      return { kind: "invalid", issue: DATA_NEED_ROUTING_MESSAGES.emptyInputsRequireNoDataHandoff };
    }
    // Public discriminant retained for UI compatibility; the engine owns the
    // registered independent return budget, not an unconfigured routing hold.
    return { kind: "upstream_hold", recommendedNextStage: recommendation };
  }
  if (recommendation === "Derivation Plan") {
    return inputsCount === 0 && noDataHandoff
      ? { kind: "forward", stage: "plan" }
      : { kind: "invalid", issue: DATA_NEED_ROUTING_MESSAGES.derivationPlanRequiresNoDataHandoff };
  }
  if (recommendation === "Data Contract") {
    return { kind: "forward", stage: "data_contract" };
  }
  return { kind: "invalid", issue: `recommendedNextStage has unsupported value ${recommendation}.` };
}

export function dataNeedCheckRoutingHold(workflow) {
  if (workflow?.stage !== "data_need_check" || !workflow.dataNeedCheck ||
      workflow.generationRun?.status === "running" ||
      (workflow.pendingValidationGateDecision && workflow.pendingValidationGateDecision.gateId !== DATA_NEED_REPAIR_GATE.gateId) ||
      workflow.continuedValidationGateIds?.includes(DATA_NEED_REPAIR_GATE.gateId)) return null;
  const route = resolveDataNeedCheckContinuation(workflow.dataNeedCheck);
  return route.kind === "forward" ? null : route;
}

export function dataNeedCheckRoutingControlHint(workflow) {
  const route = dataNeedCheckRoutingHold(workflow);
  if (!route) return null;
  return route.kind === "upstream_hold"
    ? (workflow.validationGateRepairRounds?.data_need_check ?? 0) >= DATA_NEED_REPAIR_GATE.maxAutomaticRepairRounds
      ? `Data-Need Check repair budget 1/1 used. Reply continue or 1 to carry the API's unresolved findings and complete input inventory into Data Contract; reply rerun or 2 to explicitly authorize an extra ${route.recommendedNextStage} repair. The failed recommendation remains unchanged.`
      : `Data-Need Check repair budget 0/1 used. The API recommends ${route.recommendedNextStage}. Reply continue or 1 to run its one automatic upstream repair, then return to Data-Need Check after required authority checks. Only an accepted material revision with a bound Repair Receipt spends the round.`
    : `Paused: ${route.issue} Reply rerun or 2 only to ask the API to regenerate Data-Need Check; continue does not bypass this routing conflict.`;
}
