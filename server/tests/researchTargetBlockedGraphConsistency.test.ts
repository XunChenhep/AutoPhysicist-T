import assert from "node:assert/strict";
import test from "node:test";
import {
  RESEARCH_CONTRACT_FEASIBILITY_MESSAGES,
  validateResearchContractLoadBearingFeasibility,
  validateResearchTargetBlockedGraphConsistency,
} from "../src/services/orchestrator.js";

function hiddenBlockedNodeTarget(): Record<string, unknown> {
  return {
    viability: "repair_required",
    loadBearingFeasibilityVerdict: "plausible",
    minimumPublishableDependencyGraph: {
      nodes: [
        { id: "D1", currentStatus: "planned" },
        { id: "VOR1", currentStatus: "blocked" },
      ],
      criticalPath: ["D1"],
      unresolvedCriticalNodes: [],
    },
  };
}

test("a blocked Target dependency cannot be hidden behind an empty critical inventory and plausible verdict", () => {
  const target = hiddenBlockedNodeTarget();
  const expected = [
    RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.blockedGraphNodesMustBeCritical(["VOR1"]),
    RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.plausibleVerdictCannotRetainBlockedGraphNodes(["VOR1"]),
  ];

  assert.deepEqual(validateResearchTargetBlockedGraphConsistency(target), expected);

  const productionIssues = validateResearchContractLoadBearingFeasibility(target);
  for (const issue of expected) {
    assert.ok(
      productionIssues.includes(issue),
      `the production Research Target validator must report: ${issue}`,
    );
  }
});

test("a blocked node is consistent when the graph and verdict expose it as critical", () => {
  const target = hiddenBlockedNodeTarget();
  target.loadBearingFeasibilityVerdict = "blocked";
  target.minimumPublishableDependencyGraph = {
    nodes: [
      { id: "VOR1", currentStatus: "blocked" },
      { id: "D1", currentStatus: "planned" },
    ],
    criticalPath: ["VOR1", "D1"],
    unresolvedCriticalNodes: ["VOR1"],
  };

  assert.deepEqual(validateResearchTargetBlockedGraphConsistency(target), []);
});

test("non-critical unresolved work and repair-required novelty remain backward compatible", () => {
  const target = {
    viability: "repair_required",
    loadBearingFeasibilityVerdict: "plausible",
    minimumPublishableDependencyGraph: {
      nodes: [
        { id: "D1", currentStatus: "planned" },
        { id: "OPTIONAL1", currentStatus: "unresolved" },
      ],
      criticalPath: ["D1"],
      unresolvedCriticalNodes: [],
    },
  };

  assert.deepEqual(validateResearchTargetBlockedGraphConsistency(target), []);
});
