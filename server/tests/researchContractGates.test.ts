import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildResearchTargetNoveltyCompletionSummary,
  buildNoveltyRecheckObligationsProjection,
  bindResearchTargetIdentityAuthority,
  buildResearchClaimEvidenceAuthorityValidationId,
  buildResearchIdeaSemanticSignature,
  buildResearchTargetNoveltySignature,
  buildResearchTargetContinuityPromptPolicy,
  buildResearchTargetScientificIdentityHash,
  buildResearchTargetScientificIdentityProjection,
  applyResearchTargetPublicationViabilityGateVerdict,
  buildCanonicalNoveltyMetadataAnchorRegistry,
  buildNoveltyCanonicalIdentityResolver,
  buildNoveltySelectionEvidenceAuthority,
  buildNoveltyUniqueRecordGroups,
  classifyResearchTargetPublicationViability,
  materializeResearchClaimEvidenceContractArtifactJson,
  omitDerivedNoveltyReferenceNote,
  resolveFreshNoveltyMetadataAuthoritySource,
  restoreOmittedNoveltyReferenceNote,
  OrchestratorService,
  RESEARCH_CLAIM_EVIDENCE_MESSAGES,
  RESEARCH_CONTRACT_FEASIBILITY_MESSAGES,
  validateResearchClaimEvidenceContractArtifactJson,
  validateResearchContractLoadBearingFeasibility,
} from "../src/services/orchestrator.js";
import { normalizeWorkflow } from "../src/services/storage.js";
import type {
  ResearchIdea,
  ResearchIdeaSelectionContract,
  ResearchSession,
} from "../src/types.js";

function validNoveltyRiskAdvisories(): Array<Record<string, unknown>> {
  return [{
    identifier: "arXiv:2501.00001",
    title: "A strong neighboring result",
    riskLevel: "medium",
    reason: "Its abstract reports the same system and a neighboring observable.",
    humanVerificationRecommendation: "A human author should inspect the paper before submission.",
  }];
}

test("post-Target composite rebuild prompt policy preserves creation-time continuity markers", () => {
  const compositeRebuild = buildResearchTargetContinuityPromptPolicy(true, true);
  assert.equal(compositeRebuild.targetContinuitySchemaExample, "materially_revised_target");
  assert.equal(compositeRebuild.noveltyRecheckRequiredSchemaExample, true);
  assert.match(compositeRebuild.noveltyRecheckRationaleSchemaExample, /creation-time novelty provenance/);
  assert.match(compositeRebuild.continuityInstruction, /same-signature mechanical rebuild/);
  assert.match(
    compositeRebuild.continuityInstruction,
    /Preserve its creation-time targetContinuity=materially_revised_target and noveltyRecheckRequired=true/,
  );
  assert.match(compositeRebuild.continuityInstruction, /do not mean that another Target-specific novelty pass remains outstanding/);
  assert.match(compositeRebuild.continuityInstruction, /Do not replace them with same_scientific_target\/false/);

  const singleTarget = buildResearchTargetContinuityPromptPolicy(false, true);
  assert.equal(singleTarget.targetContinuitySchemaExample, "same_scientific_target | materially_revised_target");
  assert.equal(singleTarget.noveltyRecheckRequiredSchemaExample, false);
  assert.doesNotMatch(singleTarget.continuityInstruction, /composite Target/);
});

function shapedNoveltyRiskAdvisories(
  count: number,
  prefix: string,
): Array<Record<string, unknown>> {
  return Array.from({ length: count }, (_, index) => ({
    identifier: `arXiv:${prefix}.${String(index + 1).padStart(5, "0")}`,
    title: `${prefix} neighboring work ${index + 1}`,
    riskLevel: "medium",
    reason: `${prefix} bounded abstract-level risk ${index + 1}.`,
    humanVerificationRecommendation: `${prefix} human verification recommendation ${index + 1}.`,
  }));
}

function shapedNoveltyGaps(count: number, prefix: string): string[] {
  return Array.from(
    { length: count },
    (_, index) => `${prefix} ${index + 1}.`,
  );
}

function validTarget(): Record<string, unknown> {
  const target: Record<string, unknown> = {
    projectTitle: "Effective target title",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Original idea title",
    physicalSystem: "Registered physical system",
    regime: "Registered perturbative regime",
    researchQuestion: "Does the predicted observable change under the registered perturbation?",
    primaryObservableOrEstimand: "Registered dimensionless observable",
    journalTargetClass: "specialized_article",
    journalTargetClassRationale: "Completion-class article: the contracted deliverable extends a published structure with quantified sensitivity rather than a new headline number.",
    noveltyDeltaOverSource: "A new falsifiable observable not fixed by the source.",
    targetContinuity: "same_scientific_target",
    noveltyRecheckRequired: false,
    noveltyRecheckRationale: "The contract only makes the already screened target precise.",
    noveltyEvidenceStatus: "abstract_metadata_reviewed_provisional_boundary",
    unresolvedNoveltyObligations: [],
    noveltyRiskAdvisories: validNoveltyRiskAdvisories(),
    mainDeliverable: "A validated prediction figure.",
    minimalPublishableProject: "Derive and independently validate the prediction.",
    physicalSystemAndObservables: ["Registered system and dimensionless observable."],
    allowedClaims: ["The conditional prediction after all named gates pass."],
    forbiddenClaims: [],
    evidenceDependencies: [{
      id: "T-E1",
      role: "load-bearing",
      description: "The source equation and its stated parameter convention.",
      provenance: "Source Formula Ledger entry F1.",
      validationStage: "Derivation Review",
    }],
    minimumPublishableDependencyGraph: {
      nodes: [{
        id: "LB1",
        kind: "source_authority",
        description: "Accepted source equation authority.",
        currentStatus: "available",
        authorityStatus: "available_in_source",
        authorityOrEvidenceRoute: "Source Formula Ledger F1.",
        failureConsequence: "The central prediction cannot be derived.",
      }, {
        id: "LB2",
        kind: "deliverable",
        description: "Validated prediction figure.",
        currentStatus: "planned",
        authorityOrEvidenceRoute: "Derivation and computation review.",
        failureConsequence: "The minimum publishable project is not met.",
      }],
      edges: [{ from: "LB1", to: "LB2", relation: "required_for" }],
      criticalPath: ["LB1", "LB2"],
      unresolvedCriticalNodes: [],
    },
    loadBearingFeasibilityVerdict: "plausible",
    loadBearingFeasibilityRationale: "Every critical node has a concrete authority or execution route.",
    journalLevelFallback: "A bounded negative result remains publishable after the same validation gates.",
    retargetTrigger: "Return to Research Contract if F1 cannot be reproduced.",
    dataNeedPreview: {
      externalDataAcquisition: "off",
      requiredInputs: ["Source-explicit parameters from F1."],
      optionalInputs: [],
      unresolvedInputs: [],
    },
    derivationNeeds: ["Derive the registered observable."],
    computationNeeds: ["Evaluate and plot the registered observable."],
    successCriteria: ["Independent recomputation agrees within the declared tolerance."],
    stopConditions: ["Stop if the source equation cannot be reproduced."],
    repairRoutes: [],
    viability: "journal_candidate_if_verified",
    nextStage: "claim_evidence_contract",
    publicationViabilityRepairRoute: "",
  };
  target.scientificTargetIdentityProjection = buildResearchTargetScientificIdentityProjection(target);
  return target;
}

function validClaimEvidence(): Record<string, unknown> {
  return {
    id: "claim-evidence-idea-1",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Effective target title",
    claimBoundarySummary: "Only the validated conditional prediction may enter the manuscript.",
    noveltyEvidenceStatus: "abstract_metadata_reviewed_provisional_boundary",
    activeNoveltyObligations: [],
    archivalNoveltyObligations: [],
    noveltyRiskAdvisories: validNoveltyRiskAdvisories(),
    allowedClaims: [{
      id: "C1",
      statement: "The registered calculation predicts the bounded observable after validation.",
      evidenceIds: ["E1"],
      validationGate: "Derivation and computation reviews both pass.",
      manuscriptUse: "allowed_after_validation",
    }],
    forbiddenClaims: [],
    evidenceRequirements: [{
      id: "E1",
      claimIds: ["C1"],
      kind: "source",
      role: "load_bearing",
      description: "Source equation authority.",
      status: "available",
      provenance: "Source Formula Ledger F1.",
      validationGate: "F1 is reproduced exactly.",
      nextStage: "Derivation Plan",
    }],
    dataNeedPreview: ["Use source-explicit parameters only."],
    derivationNeedPreview: ["Derive the registered observable."],
    programNeedPreview: ["Produce the prediction and validation figure."],
    journalEvidencePackage: ["Prediction, validation, and claim-boundary evidence."],
    manuscriptRules: ["State the claim conditionally until both gates pass."],
    stopConditions: ["Stop if F1 cannot be reproduced."],
    repairRoutes: [],
    nextStageHandoff: ["Run Data-Need Check against E1."],
  };
}

const expectedClaimAuthority = {
  selectedIdeaId: "idea-1",
  selectedIdeaTitle: "Effective target title",
  noveltyEvidenceStatus: "abstract_metadata_reviewed_provisional_boundary",
  unresolvedNoveltyObligations: [],
  noveltyRiskAdvisories: validNoveltyRiskAdvisories(),
};

test("post-Target Novelty authority can supersede Target advisory counts without rewriting the Target", () => {
  const advisories = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => ({
    identifier: `arXiv:${prefix}.${String(index + 1).padStart(5, "0")}`,
    title: `${prefix} neighboring work ${index + 1}`,
    riskLevel: "medium",
    reason: `${prefix} bounded abstract-level risk ${index + 1}.`,
    humanVerificationRecommendation: `${prefix} human verification recommendation ${index + 1}.`,
  }));
  const targetAdvisories = advisories(10, "2401");
  const targetGaps = Array.from(
    { length: 5 },
    (_, index) => `Initial constituent-board limitation ${index + 1}.`,
  );
  const target = validTarget();
  target.targetContinuity = "materially_revised_target";
  target.noveltyRecheckRequired = true;
  target.noveltyEvidenceStatus = "provisional_pending_metadata_search";
  target.unresolvedNoveltyObligations = targetGaps.map((gap, index) => ({
    obligationId: `INITIAL-${index + 1}`,
    limitation: gap,
    requiredAction: `Run bounded target metadata search ${index + 1}.`,
    validationStage: "Novelty Context Check",
    claimConstraint: `Keep initial claim boundary ${index + 1} provisional.`,
  }));
  target.noveltyRiskAdvisories = targetAdvisories;
  const targetIssues = validateResearchContractLoadBearingFeasibility(target, {
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Original idea title",
    noveltyAuthority: {
      upstreamEvidenceLevel: "abstract_metadata_review_complete",
      requiresProvisionalBoundary: true,
      unresolvedEvidenceItems: targetGaps,
      riskAdvisories: targetAdvisories,
      forceTargetNoveltyRecheck: true,
    },
  });
  assert.deepEqual(targetIssues, []);
  const tamperedTarget = structuredClone(target);
  (tamperedTarget.noveltyRiskAdvisories as Array<Record<string, unknown>>)[0].reason =
    "The persisted Target was changed after its creation-time authority was accepted.";
  assert.ok(
    validateResearchContractLoadBearingFeasibility(tamperedTarget, {
      selectedIdeaId: "idea-1",
      selectedIdeaTitle: "Original idea title",
      noveltyAuthority: {
        upstreamEvidenceLevel: "abstract_metadata_review_complete",
        requiresProvisionalBoundary: true,
        unresolvedEvidenceItems: targetGaps,
        riskAdvisories: targetAdvisories,
        forceTargetNoveltyRecheck: true,
      },
    }).includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.riskAdvisoriesMustPreserveAcceptedCheck),
  );

  const latestAdvisories = advisories(17, "2601");
  const postTargetNoveltyAuthority = {
    authorityKind: "research_target_recheck" as const,
    researchTargetSignature: "effective target title\ndoes the predicted observable change under the registered perturbation?",
    metadataIdentityScheme: "canonical_primary_identity_v1",
    metadataCandidateCount: 77,
    noveltyEvidenceLevel: "abstract_metadata_review_partial" as const,
    retrievalManifestStatus: "partial_failure" as const,
    providerFailureCount: 1,
    providerTruncationCount: 3,
    recommendedIdeaId: "idea-1",
    recommendedIdeaTitle: "Effective target title",
    targetRecommendation: "advance" as const,
    unresolvedSearchGaps: Array.from(
      { length: 6 },
      (_, index) => `Latest bounded-search gap ${index + 1}.`,
    ),
    riskAdvisories: latestAdvisories,
    obligationDisposition: [1, 2, 3, 4, 5].map((index) => ({
      obligationId: `N-${index}`,
      disposition: index === 5 ? "archival_only" as const : "current_target" as const,
      rationale: `Exact disposition rationale ${index}.`,
    })),
    obligationClosure: [1, 2, 3, 4].map((index) => ({
      obligationId: `N-${index}`,
      status: index % 2 ? "abstract_screened" as const : "metadata_only" as const,
      evidenceAnchors: [`arXiv:2601.${String(index).padStart(5, "0")}`],
      consequence: `Exact bounded closure consequence ${index}.`,
    })),
  };
  const cec = {
    ...validClaimEvidence(),
    noveltyEvidenceStatus: "provisional_pending_metadata_search",
    noveltyRiskAdvisories: latestAdvisories,
    postTargetNoveltyAuthority,
  };
  const cecExpected = {
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Effective target title",
    noveltyEvidenceStatus: "provisional_pending_metadata_search",
    unresolvedNoveltyObligations: [],
    noveltyRiskAdvisories: latestAdvisories,
    postTargetNoveltyAuthority,
  };
  const validationId = buildResearchClaimEvidenceAuthorityValidationId({
    selectedIdeaId: "idea-1",
    noveltyEvidenceStatus: "provisional_pending_metadata_search",
    unresolvedNoveltyObligations: [],
    postTargetNoveltyAuthority,
  });
  assert.deepEqual(validateResearchClaimEvidenceContractArtifactJson(cec, cecExpected), []);
  assert.equal(
    (cec.postTargetNoveltyAuthority as typeof postTargetNoveltyAuthority).riskAdvisories.length,
    17,
  );
  assert.equal(
    (cec.postTargetNoveltyAuthority as typeof postTargetNoveltyAuthority).obligationClosure.length,
    4,
  );
  assert.equal(
    (cec.postTargetNoveltyAuthority as typeof postTargetNoveltyAuthority).providerTruncationCount,
    3,
  );

  const drifted = structuredClone(cec);
  (drifted.postTargetNoveltyAuthority as Record<string, unknown>).unresolvedSearchGaps = [
    "The CEC silently dropped five post-Target gaps.",
  ];
  assert.ok(
    validateResearchClaimEvidenceContractArtifactJson(drifted, cecExpected)
      .includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.postTargetAuthorityMustPreserveLatest),
  );

  for (const [field, value] of [
    ["noveltyEvidenceLevel", "abstract_metadata_review_complete"],
    ["retrievalManifestStatus", "complete"],
    ["providerTruncationCount", 2],
  ] as const) {
    const authorityDrift = structuredClone(cec);
    (authorityDrift.postTargetNoveltyAuthority as Record<string, unknown>)[field] = value;
    assert.ok(
      validateResearchClaimEvidenceContractArtifactJson(authorityDrift, cecExpected)
        .includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.postTargetAuthorityMustPreserveLatest),
      `${field} drift must invalidate the exact-copy post-target authority`,
    );
    assert.notEqual(
      buildResearchClaimEvidenceAuthorityValidationId({
        selectedIdeaId: "idea-1",
        noveltyEvidenceStatus: "provisional_pending_metadata_search",
        unresolvedNoveltyObligations: [],
        postTargetNoveltyAuthority:
          authorityDrift.postTargetNoveltyAuthority as typeof postTargetNoveltyAuthority,
      }),
      validationId,
      `${field} drift must change the claim-evidence authority validation hash`,
    );
  }
});

test("Research Target Contract validates its complete schema and selected identity", () => {
  assert.deepEqual(validateResearchContractLoadBearingFeasibility(validTarget(), {
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Original idea title",
  }), []);

  const invalid = structuredClone(validTarget());
  const graph = invalid.minimumPublishableDependencyGraph as Record<string, unknown>;
  const nodes = graph.nodes as Array<Record<string, unknown>>;
  nodes[0].currentStatus = "unresolved";
  graph.unresolvedCriticalNodes = ["LB1"];
  invalid.selectedIdeaId = "wrong-idea";
  const issues = validateResearchContractLoadBearingFeasibility(invalid, {
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Original idea title",
  });
  assert.ok(issues.includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.selectedIdeaIdMustMatch));
  assert.ok(issues.includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.blockedWorkRequiresRepairViability));
});

test("Research Target Contract requires one legal detailed route when repair is required", () => {
  const target = validTarget();
  const graph = target.minimumPublishableDependencyGraph as Record<string, unknown>;
  const nodes = graph.nodes as Array<Record<string, unknown>>;
  nodes[0].currentStatus = "blocked";
  graph.unresolvedCriticalNodes = ["LB1"];
  target.loadBearingFeasibilityVerdict = "blocked";
  target.viability = "repair_required";
  target.nextStage = "repair_required";
  target.publicationViabilityRepairRoute = "Research Contract";
  target.repairRoutes = [{
    target: "Research Contract",
    trigger: "The source authority cannot be reproduced.",
    action: "Revise the target around a verified authority route.",
  }];
  assert.deepEqual(validateResearchContractLoadBearingFeasibility(target, {
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Original idea title",
  }), []);

  target.publicationViabilityRepairRoute = "Data-Need Check";
  assert.ok(
    validateResearchContractLoadBearingFeasibility(target)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.repairViabilityRequiresLegalRepairRoute),
  );
});

test("manual and automatic Target acceptance share return_to_idea_generation classification", () => {
  const target = validTarget();
  target.viability = "return_to_idea_generation";
  target.nextStage = "idea_generation";
  target.publicationViabilityRepairRoute = "Idea Generation";
  target.repairRoutes = [{
    routeId: "PV-R1",
    trigger: "The minimum publishable project cannot be supported.",
    action: "Generate a new five-candidate idea board.",
  }];

  const classification = classifyResearchTargetPublicationViability(target);
  assert.equal(classification.failed, true);
  assert.equal(classification.repairRouteRecognized, true);
  assert.equal(classification.repairStage, "idea_generation_confirmation");
  assert.deepEqual(classification.issues, [
    "Generate a new five-candidate idea board.",
    "Stop if the source equation cannot be reproduced.",
  ]);

  const firstWorkflow = sessionFixture(os.tmpdir()).workflow;
  const firstTransition = applyResearchTargetPublicationViabilityGateVerdict(
    firstWorkflow,
    classification,
    ["research-target.json"],
  );
  assert.equal(firstTransition.outcome, "automatic_repair");
  assert.equal(firstTransition.repairAttempt, 1);
  assert.equal(firstWorkflow.stage, "idea_generation_confirmation");

  const exhaustedWorkflow = sessionFixture(os.tmpdir()).workflow;
  exhaustedWorkflow.validationGateRepairRounds = { publication_viability: 1 };
  const exhaustedTransition = applyResearchTargetPublicationViabilityGateVerdict(
    exhaustedWorkflow,
    classification,
    ["research-target.json"],
  );
  assert.equal(exhaustedTransition.outcome, "exhausted");
  assert.equal(exhaustedWorkflow.stage, "idea_selected");
  assert.equal(exhaustedWorkflow.pendingValidationGateDecision?.continueStage, "claim_evidence_contract");
});

test("Research Target Contract distinguishes unresolved supporting work from the critical path", () => {
  const supportingUnresolved = validTarget();
  const supportingGraph = supportingUnresolved.minimumPublishableDependencyGraph as Record<string, unknown>;
  (supportingGraph.nodes as Array<Record<string, unknown>>).push({
    id: "LB-OPTIONAL",
    kind: "validation",
    description: "An optional robustness extension.",
    currentStatus: "unresolved",
    authorityOrEvidenceRoute: "Attempt only after the minimum result package passes.",
    failureConsequence: "The optional extension is omitted without weakening the registered claim.",
  });
  assert.deepEqual(validateResearchContractLoadBearingFeasibility(supportingUnresolved, {
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Original idea title",
  }), []);

  const criticalUnresolved = validTarget();
  const criticalGraph = criticalUnresolved.minimumPublishableDependencyGraph as Record<string, unknown>;
  (criticalGraph.nodes as Array<Record<string, unknown>>)[0].currentStatus = "unresolved";
  criticalGraph.unresolvedCriticalNodes = ["LB1"];
  assert.ok(
    validateResearchContractLoadBearingFeasibility(criticalUnresolved)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.blockedWorkRequiresRepairViability),
  );

  const falseCritical = validTarget();
  const falseCriticalGraph = falseCritical.minimumPublishableDependencyGraph as Record<string, unknown>;
  (falseCriticalGraph.nodes as Array<Record<string, unknown>>).push({
    id: "LB-OPTIONAL",
    kind: "validation",
    description: "An optional robustness extension.",
    currentStatus: "unresolved",
    authorityOrEvidenceRoute: "Attempt only after the minimum result package passes.",
    failureConsequence: "The optional extension is omitted without weakening the registered claim.",
  });
  falseCriticalGraph.unresolvedCriticalNodes = ["LB-OPTIONAL"];
  assert.ok(
    validateResearchContractLoadBearingFeasibility(falseCritical)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.unresolvedCriticalNodesMayContainOnlyUnsecured),
  );
});

// The accepted idea's dependency audit travels into the target contract as a read-only
// projection, so these fixtures name node authorityStatus values and the audited list separately.
function targetWithNodeAuthorityStatuses(
  nodeAuthorityStatuses: Array<string | undefined>,
): Record<string, unknown> {
  const target = validTarget();
  const graph = target.minimumPublishableDependencyGraph as Record<string, unknown>;
  (graph.nodes as Array<Record<string, unknown>>).forEach((node, index) => {
    const authorityStatus = nodeAuthorityStatuses[index];
    if (authorityStatus !== undefined) {
      node.authorityStatus = authorityStatus;
    }
  });
  return target;
}

function auditedIdeaIdentity(
  ideaDependencyAuthorityStatuses: Array<{ id: string; authorityStatus: string }>,
) {
  return {
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Original idea title",
    ideaDependencyAuthorityStatuses,
  };
}

test("Research Target Contract rejects a graph node that reuses an audited idea dependency ID under a different authorityStatus", () => {
  const contradicting = targetWithNodeAuthorityStatuses(["requires_external_data"]);
  assert.ok(
    validateResearchContractLoadBearingFeasibility(
      contradicting,
      auditedIdeaIdentity([{ id: "LB1", authorityStatus: "available_in_source" }]),
    ).includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.nodeAuthorityStatusContradictsAudit(
      0,
      "requires_external_data",
      "LB1",
      "available_in_source",
    )),
  );

  const preserved = targetWithNodeAuthorityStatuses(["available_in_source"]);
  assert.deepEqual(
    validateResearchContractLoadBearingFeasibility(
      preserved,
      auditedIdeaIdentity([{ id: "LB1", authorityStatus: "available_in_source" }]),
    ),
    [],
  );
});

test("Research Target Contract rejects a graph node that reuses an audited idea dependency ID and omits authorityStatus", () => {
  const target = validTarget();
  delete ((target.minimumPublishableDependencyGraph as Record<string, unknown>)
    .nodes as Array<Record<string, unknown>>)[0].authorityStatus;
  assert.ok(
    validateResearchContractLoadBearingFeasibility(
      target,
      auditedIdeaIdentity([{ id: "LB1", authorityStatus: "requires_new_derivation" }]),
    ).includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.nodeMustDeclareAuditedAuthorityStatus(
      0,
      "LB1",
      "requires_new_derivation",
    )),
  );
});

test("Research Target Contract still accepts a graph node the idea audit never named without an authorityStatus", () => {
  // LB2 has no audited counterpart, so omitting the optional field there must stay legal; that
  // is what keeps a target accepted before this check from becoming unreadable afterwards.
  assert.deepEqual(
    validateResearchContractLoadBearingFeasibility(
      targetWithNodeAuthorityStatuses(["available_in_source"]),
      auditedIdeaIdentity([{ id: "LB1", authorityStatus: "available_in_source" }]),
    ),
    [],
  );
  assert.deepEqual(
    validateResearchContractLoadBearingFeasibility(
      validTarget(),
      auditedIdeaIdentity([{ id: "LB-IDEA-ONLY", authorityStatus: "requires_external_data" }]),
    ),
    [],
  );
  assert.deepEqual(
    validateResearchContractLoadBearingFeasibility(validTarget(), {
      selectedIdeaId: "idea-1",
      selectedIdeaTitle: "Original idea title",
    }),
    [],
  );
});

test("Research Target Contract rejects an out-of-enum graph node authorityStatus", () => {
  assert.ok(
    validateResearchContractLoadBearingFeasibility(
      targetWithNodeAuthorityStatuses(["secured"]),
      auditedIdeaIdentity([{ id: "LB1", authorityStatus: "available_in_source" }]),
    ).includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.isInvalid(
      "minimumPublishableDependencyGraph.nodes[0].authorityStatus",
    )),
  );

  assert.ok(
    validateResearchContractLoadBearingFeasibility(
      targetWithNodeAuthorityStatuses([undefined, "available_everywhere"]),
      auditedIdeaIdentity([{ id: "LB1", authorityStatus: "available_in_source" }]),
    ).includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.isInvalid(
      "minimumPublishableDependencyGraph.nodes[1].authorityStatus",
    )),
  );
});

test("Research Target Contract preserves unresolved novelty obligations in its viability boundary", () => {
  const obligation = {
    limitation: "One metadata provider failed before its title/abstract record was screened.",
    requiredAction: "Retry the missing metadata search before promoting the novelty claim.",
    claimConstraint: "Keep the novelty claim provisional until the metadata search closes.",
    validationStage: "Novelty Context Check",
  };
  const pending = validTarget();
  pending.noveltyEvidenceStatus = "provisional_pending_metadata_search";
  pending.unresolvedNoveltyObligations = [obligation];
  assert.deepEqual(validateResearchContractLoadBearingFeasibility(pending), []);

  const vacuousPending = validTarget();
  vacuousPending.noveltyEvidenceStatus = "provisional_pending_metadata_search";
  assert.ok(
    validateResearchContractLoadBearingFeasibility(vacuousPending)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.noveltyEvidenceStatusRequiresObligation(
        "provisional_pending_metadata_search",
      )),
  );

  const falseReady = validTarget();
  falseReady.noveltyEvidenceStatus = "submission_ready";
  falseReady.unresolvedNoveltyObligations = [obligation];
  falseReady.viability = "journal_candidate";
  const falseReadyIssues = validateResearchContractLoadBearingFeasibility(falseReady);
  assert.ok(falseReadyIssues.includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.submissionReadyCannotRetainObligations));
  assert.ok(falseReadyIssues.includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.obligationsForbidJournalCandidate));

  const vacuousRepair = validTarget();
  vacuousRepair.noveltyEvidenceStatus = "repair_required";
  assert.ok(
    validateResearchContractLoadBearingFeasibility(vacuousRepair)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.noveltyEvidenceStatusRequiresObligation(
        "repair_required",
      )),
  );
});

test("Research Target completion messaging projects current post-Target obligations instead of historical Target rows", () => {
  const target = validTarget();
  target.noveltyEvidenceStatus = "provisional_pending_metadata_search";
  target.unresolvedNoveltyObligations = [{
    obligationId: "N1",
    limitation: "A historical target-specific metadata query was pending at Target creation.",
  }, {
    obligationId: "N2",
    limitation: "A second historical target-specific metadata query was pending at Target creation.",
  }];

  const closedSummary = buildResearchTargetNoveltyCompletionSummary(target, {
    targetNoveltyRecheck: true,
    activeTargetNoveltyObligationIds: [],
  });
  assert.match(closedSummary, /0 unresolved current-target novelty-evidence obligations remaining active/);
  assert.match(closedSummary, /immutable Target noveltyEvidenceStatus remains provisional/);
  assert.doesNotMatch(closedSummary, /2 unresolved novelty-evidence obligation/);

  const activeSummary = buildResearchTargetNoveltyCompletionSummary(target, {
    targetNoveltyRecheck: true,
    activeTargetNoveltyObligationIds: ["N2"],
  });
  assert.match(activeSummary, /1 unresolved current-target novelty-evidence obligation\(s\) that remain active/);

  const preRecheckSummary = buildResearchTargetNoveltyCompletionSummary(target, {
    targetNoveltyRecheck: false,
    activeTargetNoveltyObligationIds: [],
  });
  assert.match(preRecheckSummary, /2 unresolved novelty-evidence obligation\(s\) remain active/);
});

test("Research Target treats completed abstract screening as a provisional boundary, not a full-text workflow obligation", () => {
  const target = validTarget();
  target.noveltyEvidenceStatus = "abstract_metadata_reviewed_provisional_boundary";
  target.unresolvedNoveltyObligations = [];
  assert.deepEqual(validateResearchContractLoadBearingFeasibility(target), []);

  const illicitFullTextGate = validTarget();
  illicitFullTextGate.noveltyEvidenceStatus = "provisional_pending_metadata_search";
  illicitFullTextGate.unresolvedNoveltyObligations = [{
    limitation: "A strong abstract-level neighbor was found.",
    requiredAction: "Download and read the complete paper before any workflow stage may continue.",
    claimConstraint: "Keep the novelty language explicitly provisional.",
    validationStage: "Novelty Context Check",
  }];
  assert.ok(
    validateResearchContractLoadBearingFeasibility(illicitFullTextGate)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.obligationMustNotImposeFullTextWork(0)),
  );
});

test("Research Target rejects narrative full-text retargeting while allowing later equation and implementation evidence", () => {
  const forbidden = validTarget();
  forbidden.retargetTrigger =
    "Retarget the project if full-text review shows that the same calculation was already done.";
  assert.match(
    validateResearchContractLoadBearingFeasibility(forbidden).join(" "),
    /Research Target Contract.*retargetTrigger.*must not bind novelty/i,
  );

  const allowed = validTarget();
  allowed.retargetTrigger =
    "Novelty and target retention use title, abstract, identifier, and metadata evidence only; full text is not used for novelty or overlap.";
  (allowed.evidenceDependencies as Array<Record<string, unknown>>)[0].description =
    "After final selection, acquire the full text only to verify the exact equation, numerical datum, citation, and implementation detail.";
  assert.deepEqual(validateResearchContractLoadBearingFeasibility(allowed), []);
});

test("Research Target preserves structured novelty risk advisories without requiring a repair obligation", () => {
  const target = validTarget();
  assert.deepEqual(validateResearchContractLoadBearingFeasibility(target), []);

  const malformed = validTarget();
  (malformed.noveltyRiskAdvisories as Array<Record<string, unknown>>)[0].identifier = {};
  assert.match(
    validateResearchContractLoadBearingFeasibility(malformed).join(" "),
    /noveltyRiskAdvisories\[0\]\.identifier.*non-empty string/i,
  );
});

test("Research Target Contract requires a load-bearing graph route and exact acquisition mode", () => {
  const optionalOnly = validTarget();
  (optionalOnly.evidenceDependencies as Array<Record<string, unknown>>)[0].role = "optional";
  assert.ok(
    validateResearchContractLoadBearingFeasibility(optionalOnly)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.evidenceDependenciesRequireLoadBearing),
  );

  const noDeliverable = validTarget();
  const noDeliverableGraph = noDeliverable.minimumPublishableDependencyGraph as Record<string, unknown>;
  (noDeliverableGraph.nodes as Array<Record<string, unknown>>)[1].kind = "computation";
  const noDeliverableIssues = validateResearchContractLoadBearingFeasibility(noDeliverable);
  assert.ok(noDeliverableIssues.includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.graphNodesRequireDeliverable));
  assert.ok(noDeliverableIssues.includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.criticalPathMustContainDeliverable));

  const disconnectedCriticalPath = validTarget();
  const disconnectedGraph = disconnectedCriticalPath.minimumPublishableDependencyGraph as Record<string, unknown>;
  disconnectedGraph.edges = [];
  assert.ok(
    validateResearchContractLoadBearingFeasibility(disconnectedCriticalPath)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.criticalPathRequiresDirectedEdge("LB1", "LB2")),
  );

  assert.ok(
    validateResearchContractLoadBearingFeasibility(validTarget(), {
      selectedIdeaId: "idea-1",
      selectedIdeaTitle: "Original idea title",
      externalDataAcquisition: "on",
    }).includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.externalDataAcquisitionMustMatchSessionMode("on")),
  );
});

test("Research Target Contract preserves durable Novelty authority and rechecks revised targets", () => {
  const upstreamGap = "INSPIRE metadata retrieval remains incomplete";
  const pending = validTarget();
  pending.noveltyEvidenceStatus = "provisional_pending_metadata_search";
  pending.unresolvedNoveltyObligations = [{
    limitation: upstreamGap,
    requiredAction: `Retry and screen the missing title/abstract metadata because ${upstreamGap}.`,
    claimConstraint: `Do not promote novelty while ${upstreamGap}.`,
    validationStage: "Novelty Context Check",
  }];
  assert.deepEqual(validateResearchContractLoadBearingFeasibility(pending, {
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Original idea title",
    noveltyAuthority: {
      upstreamEvidenceLevel: "abstract_metadata_review_partial",
      requiresProvisionalBoundary: true,
      unresolvedEvidenceItems: [upstreamGap],
    },
  }), []);

  const uplifted = structuredClone(pending);
  uplifted.noveltyEvidenceStatus = "abstract_metadata_reviewed_provisional_boundary";
  assert.ok(
    validateResearchContractLoadBearingFeasibility(uplifted, {
      selectedIdeaId: "idea-1",
      selectedIdeaTitle: "Original idea title",
      noveltyAuthority: {
        upstreamEvidenceLevel: "abstract_metadata_review_partial",
        requiresProvisionalBoundary: true,
        unresolvedEvidenceItems: [upstreamGap],
      },
    }).includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.unfinishedMetadataSearchMustStayProvisional),
  );

  const revisedWithoutRecheck = validTarget();
  revisedWithoutRecheck.targetContinuity = "materially_revised_target";
  revisedWithoutRecheck.noveltyRecheckRequired = true;
  const revisedIssues = validateResearchContractLoadBearingFeasibility(
    revisedWithoutRecheck,
  );
  assert.ok(revisedIssues.includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.recheckRequiresProvisionalStatus));
  assert.ok(revisedIssues.includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.recheckRequiresConcreteObligation));

  const revisedPending = structuredClone(pending);
  revisedPending.targetContinuity = "materially_revised_target";
  revisedPending.noveltyRecheckRequired = true;
  assert.deepEqual(validateResearchContractLoadBearingFeasibility(revisedPending), []);
});

test("Claim-evidence contract fails closed on empty arrays, duplicate IDs, and one-way links", () => {
  assert.deepEqual(
    validateResearchClaimEvidenceContractArtifactJson(validClaimEvidence(), expectedClaimAuthority),
    [],
  );

  const empty = { ...validClaimEvidence(), allowedClaims: [], evidenceRequirements: [] };
  const emptyIssues = validateResearchClaimEvidenceContractArtifactJson(
    empty,
    expectedClaimAuthority,
  );
  assert.ok(emptyIssues.includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.mustBeNonEmpty("allowedClaims")));
  assert.ok(emptyIssues.includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.mustBeNonEmpty("evidenceRequirements")));

  const inconsistent = validClaimEvidence();
  inconsistent.selectedIdeaId = "wrong";
  inconsistent.allowedClaims = [
    ...(inconsistent.allowedClaims as unknown[]),
    { ...(inconsistent.allowedClaims as Array<Record<string, unknown>>)[0] },
  ];
  (inconsistent.evidenceRequirements as Array<Record<string, unknown>>)[0].claimIds = ["unknown-claim"];
  const inconsistentIssues = validateResearchClaimEvidenceContractArtifactJson(
    inconsistent,
    expectedClaimAuthority,
  );
  assert.ok(inconsistentIssues.includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.selectedIdeaIdMustMatchTarget));
  assert.ok(inconsistentIssues.includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.allowedClaimsContainDuplicateId("C1")));
  assert.ok(inconsistentIssues.includes(
    RESEARCH_CLAIM_EVIDENCE_MESSAGES.evidenceReferencesUnknownClaim("E1", "unknown-claim"),
  ));
  assert.ok(inconsistentIssues.includes(
    RESEARCH_CLAIM_EVIDENCE_MESSAGES.claimMissingReciprocalEvidenceLink("C1", "E1"),
  ));
});

test("Claim-evidence contract binds every explicit supporting Target dependency exactly once", () => {
  const targetEvidenceDependencies = [
    { id: "T-LB", role: "load-bearing" as const },
    { id: "T-CALIBRATION", role: "supporting" as const },
    { id: "T-ROBUSTNESS", role: "supporting" as const },
    { id: "T-PROPAGATION", role: "supporting" as const },
    { id: "T-OPTIONAL", role: "optional" as const },
  ];
  const expected = {
    ...expectedClaimAuthority,
    targetEvidenceDependencies,
  };
  const bound = validClaimEvidence();
  const boundClaim = (bound.allowedClaims as Array<Record<string, unknown>>)[0];
  const boundRequirements = bound.evidenceRequirements as Array<Record<string, unknown>>;
  for (const [index, dependencyId] of [
    "T-CALIBRATION",
    "T-ROBUSTNESS",
    "T-PROPAGATION",
  ].entries()) {
    const evidenceId = `E-SUPPORT-${index + 1}`;
    (boundClaim.evidenceIds as string[]).push(evidenceId);
    boundRequirements.push({
      id: evidenceId,
      claimIds: ["C1"],
      sourceDependencyId: dependencyId,
      kind: "program",
      role: "supporting",
      description: `Exact supporting evidence for ${dependencyId}.`,
      status: "required",
      provenance: "Research Target evidence dependency binding.",
      validationGate: "The named supporting output is reproduced.",
      nextStage: "Computation Review",
    });
  }
  assert.deepEqual(
    validateResearchClaimEvidenceContractArtifactJson(bound, expected),
    [],
  );

  const missing = structuredClone(bound);
  (missing.evidenceRequirements as Array<Record<string, unknown>>).splice(2, 1);
  (missing.allowedClaims as Array<Record<string, unknown>>)[0].evidenceIds =
    ((missing.allowedClaims as Array<Record<string, unknown>>)[0].evidenceIds as string[])
      .filter((id) => id !== "E-SUPPORT-2");
  assert.ok(
    validateResearchClaimEvidenceContractArtifactJson(missing, expected).includes(
      RESEARCH_CLAIM_EVIDENCE_MESSAGES.supportingSourceDependencyMustBeBoundExactlyOnce(
        "T-ROBUSTNESS",
        0,
      ),
    ),
  );

  const duplicate = structuredClone(bound);
  (duplicate.allowedClaims as Array<Record<string, unknown>>)[0].evidenceIds = [
    ...((duplicate.allowedClaims as Array<Record<string, unknown>>)[0].evidenceIds as string[]),
    "E-SUPPORT-DUPLICATE",
  ];
  (duplicate.evidenceRequirements as Array<Record<string, unknown>>).push({
    id: "E-SUPPORT-DUPLICATE",
    claimIds: ["C1"],
    sourceDependencyId: "T-ROBUSTNESS",
    kind: "review",
    role: "supporting",
    description: "A duplicate binding to the same Target dependency.",
    status: "required",
    provenance: "Duplicate structural binding fixture.",
    validationGate: "The duplicate is reviewed.",
    nextStage: "Computation Review",
  });
  assert.ok(
    validateResearchClaimEvidenceContractArtifactJson(duplicate, expected).includes(
      RESEARCH_CLAIM_EVIDENCE_MESSAGES.supportingSourceDependencyMustBeBoundExactlyOnce(
        "T-ROBUSTNESS",
        2,
      ),
    ),
  );

  const promoted = structuredClone(bound);
  (promoted.evidenceRequirements as Array<Record<string, unknown>>)[1].role = "load_bearing";
  assert.ok(
    validateResearchClaimEvidenceContractArtifactJson(promoted, expected).includes(
      RESEARCH_CLAIM_EVIDENCE_MESSAGES.supportingSourceDependencyMustRemainSupporting(
        1,
        "T-CALIBRATION",
      ),
    ),
  );

  const unknown = structuredClone(bound);
  (unknown.evidenceRequirements as Array<Record<string, unknown>>)[1].sourceDependencyId =
    "T-INVENTED";
  assert.ok(
    validateResearchClaimEvidenceContractArtifactJson(unknown, expected).includes(
      RESEARCH_CLAIM_EVIDENCE_MESSAGES.sourceDependencyIdMustNameKnownTargetDependency(
        1,
        "T-INVENTED",
      ),
    ),
  );

  const validationId = buildResearchClaimEvidenceAuthorityValidationId({
    selectedIdeaId: expected.selectedIdeaId,
    noveltyEvidenceStatus: expected.noveltyEvidenceStatus,
    unresolvedNoveltyObligations: expected.unresolvedNoveltyObligations,
    targetEvidenceDependencies,
  });
  assert.notEqual(
    validationId,
    buildResearchClaimEvidenceAuthorityValidationId({
      selectedIdeaId: expected.selectedIdeaId,
      noveltyEvidenceStatus: expected.noveltyEvidenceStatus,
      unresolvedNoveltyObligations: expected.unresolvedNoveltyObligations,
      targetEvidenceDependencies: targetEvidenceDependencies.filter(
        (dependency) => dependency.id !== "T-PROPAGATION",
      ),
    }),
  );
});

test("Claim-evidence contract carries Target novelty advisories exactly without manufacturing active full-text work", () => {
  assert.deepEqual(
    validateResearchClaimEvidenceContractArtifactJson(validClaimEvidence(), expectedClaimAuthority),
    [],
  );

  const drifted = validClaimEvidence();
  (drifted.noveltyRiskAdvisories as Array<Record<string, unknown>>)[0].reason =
    "The CEC silently rewrote the upstream scientific risk.";
  assert.ok(
    validateResearchClaimEvidenceContractArtifactJson(drifted, expectedClaimAuthority)
      .includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.riskAdvisoriesMustPreserveLatestAuthority),
  );

  const promoted = validClaimEvidence();
  promoted.activeNoveltyObligations = [{
    sourceObligationIndex: 1,
    id: "N-ADVISORY-1",
    limitation: "A strong abstract-level neighbor exists.",
    requiredAction: "Download and read the full text before the workflow may continue.",
    validationStage: "Novelty Context Check",
    claimConstraint: "Keep novelty language provisional.",
    evidenceIds: ["E1"],
  }];
  (promoted.evidenceRequirements as Array<Record<string, unknown>>)[0].kind = "literature";
  assert.ok(
    validateResearchClaimEvidenceContractArtifactJson(promoted, expectedClaimAuthority)
      .includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.advisoryCannotBecomeActiveObligation),
  );
});

test("Claim-evidence contract rejects operational shells, duplicate links, and archived current obligations", () => {
  const emptyOperations = validClaimEvidence();
  for (const field of [
    "dataNeedPreview",
    "derivationNeedPreview",
    "programNeedPreview",
    "journalEvidencePackage",
    "manuscriptRules",
    "stopConditions",
    "nextStageHandoff",
  ]) {
    emptyOperations[field] = [];
  }
  const emptyIssues = validateResearchClaimEvidenceContractArtifactJson(
    emptyOperations,
    expectedClaimAuthority,
  );
  assert.ok(emptyIssues.includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.mustBeNonEmpty("dataNeedPreview")));
  assert.ok(emptyIssues.includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.mustBeNonEmpty("nextStageHandoff")));

  const duplicateLinks = validClaimEvidence();
  (duplicateLinks.allowedClaims as Array<Record<string, unknown>>)[0].evidenceIds = ["E1", "E1"];
  (duplicateLinks.evidenceRequirements as Array<Record<string, unknown>>)[0].claimIds = ["C1", "C1"];
  const duplicateIssues = validateResearchClaimEvidenceContractArtifactJson(
    duplicateLinks,
    expectedClaimAuthority,
  );
  assert.ok(duplicateIssues.includes(
    RESEARCH_CLAIM_EVIDENCE_MESSAGES.mustNotContainDuplicateIds("allowedClaims[0].evidenceIds"),
  ));
  assert.ok(duplicateIssues.includes(
    RESEARCH_CLAIM_EVIDENCE_MESSAGES.mustNotContainDuplicateIds("evidenceRequirements[0].claimIds"),
  ));

  const obligation = {
    limitation: "A provider metadata search remains incomplete.",
    requiredAction: "Retry the missing title/abstract metadata search.",
    validationStage: "Novelty Context Check",
    claimConstraint: "Keep the novelty claim provisional.",
  };
  const expectedWithObligation = {
    ...expectedClaimAuthority,
    noveltyEvidenceStatus: "provisional_pending_metadata_search",
    unresolvedNoveltyObligations: [obligation],
  };
  const archived = validClaimEvidence();
  archived.noveltyEvidenceStatus = "provisional_pending_metadata_search";
  (archived.evidenceRequirements as Array<Record<string, unknown>>)[0].kind = "literature";
  archived.archivalNoveltyObligations = [{
    sourceObligationIndex: 1,
    id: "N1",
    ...obligation,
    evidenceIds: ["E1"],
  }];
  assert.ok(
    validateResearchClaimEvidenceContractArtifactJson(
      archived,
      expectedWithObligation,
    ).includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.everyObligationMustRemainActive),
  );

  const stringIndex = structuredClone(archived);
  const archivedObligation = (stringIndex.archivalNoveltyObligations as Array<Record<string, unknown>>)[0];
  archivedObligation.sourceObligationIndex = "1";
  assert.ok(
    validateResearchClaimEvidenceContractArtifactJson(
      stringIndex,
      expectedWithObligation,
    ).includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.obligationHasInvalidSourceIndex(1)),
  );
});

function ideaFixture(): ResearchIdea {
  const target = validTarget();
  return {
    id: "idea-1",
    proposerModelId: "manual",
    proposerLabel: "Manual",
    title: "Original idea title",
    summary: "A falsifiable idea.",
    motivation: "A new physical prediction.",
    firstStep: "Derive the observable.",
    risks: "The source identity may fail.",
    requiredSourceData: "Source Formula Ledger F1.",
    optionalData: "No optional data are required.",
    dataSufficiency: "The source authority is sufficient for the first derivation.",
    scientificTargetIdentityProjection: buildResearchTargetScientificIdentityProjection(target),
    loadBearingFeasibility: {
      centralDeliverable: String(target.mainDeliverable),
      dependencies: [{
        id: "LB1",
        description: "Accepted source equation authority.",
        role: "load-bearing source authority",
        authorityStatus: "available_in_source",
        evidenceRoute: "Source Formula Ledger F1.",
        failureConsequence: "The central prediction cannot be derived.",
      }],
      verdict: "plausible",
      rationale: String(target.loadBearingFeasibilityRationale),
      journalLevelFallback: String(target.journalLevelFallback),
      retargetTrigger: String(target.retargetTrigger),
    },
    references: [],
    aiScores: [],
    aggregateScore: {
      novelty: 5,
      feasibility: 5,
      scientificValue: 5,
      sourceGrounding: 5,
      clarity: 5,
    },
    rank: 1,
  } as ResearchIdea;
}

function sessionFixture(workspacePath: string): ResearchSession {
  const now = "2026-08-16T00:00:00.000Z";
  const artifact = path.join(workspacePath, "artifact.json");
  return {
    id: "research-contract-gate-session",
    title: "Research Contract gate",
    createdAt: now,
    updatedAt: now,
    workspacePath,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "idea_check_confirmation",
      artifactPolicy: {
        schemaVersion: "autophysicist-artifact-policy-v1",
        readiness: "internal_draft",
        generatedAt: now,
      },
      topicPrompt: "source",
      topicSummary: "source",
      topicNotes: [],
      documentSummary: "source digest",
      potentialDirections: [],
      literatureReferences: [{ id: "source", title: "Source", authors: [], year: 2025 }],
      literatureCitationPlan: [],
      literatureSurveyNotes: [],
      literatureSurveyRound: 1,
      literatureBibPath: artifact,
      literatureSelectedReferencesPath: artifact,
      literatureSurveyJsonPath: artifact,
      literatureSurveyMarkdownPath: artifact,
      literatureSurveyPdfPath: artifact,
      userScoringState: "skipped",
      ideas: [ideaFixture()],
      ideaLedger: [{
        id: "ledger-generated",
        ideaId: "idea-1",
        title: "Original idea title",
        explanation: "generated",
        status: "generated",
        createdAt: now,
      }],
      topIdeaIds: ["idea-1"],
      rejectedIdeaIds: [],
      ideaReportJsonPath: artifact,
      ideaReportPath: artifact,
      noveltyContextCheckJsonPath: artifact,
      noveltyContextCheckMarkdownPath: artifact,
      noveltyContextCheckPath: artifact,
      papers: [],
    },
    authors: [],
    documents: [],
    messages: [],
    activity: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
  } as ResearchSession;
}

function attachCommittedSingleSelection(session: ResearchSession): void {
  const selectedIdea = session.workflow.ideas[0];
  session.workflow.selectedIdeaId = selectedIdea.id;
  session.workflow.ideaSelectionContract = {
    schemaVersion: "autophysicist-idea-selection-v2",
    selectionMode: "single",
    selectedIdeaId: selectedIdea.id,
    selectedIdeaTitle: selectedIdea.title,
    constituentIdeaIds: [selectedIdea.id],
    constituents: [{
      ideaId: selectedIdea.id,
      ideaTitle: selectedIdea.title,
      ideaSemanticSignature: buildResearchIdeaSemanticSignature(selectedIdea),
      contribution: "The independently sufficient journal contribution.",
      noveltyStatus: "provisionally_novel",
      standaloneRecommendation: "advance",
      synthesisEligibility: "constituent_eligible",
      evidenceAnchorIdentifiers: [],
      riskAdvisories: [],
      prohibitedOverclaims: [],
      unresolvedObligations: [],
      remainingRisk: "The bounded abstract-only novelty risk remains explicit.",
    }],
    synergyIncrement: "No combination is needed for this independently sufficient target.",
    minimalSufficiencyRationale: "The sole constituent reaches the journal-level threshold.",
    antiBundlingRationale: "No unrelated result is bundled into the target.",
    journalLevelPotential: "journal_candidate",
    consolidatedNoveltyBoundary: "The abstract-only novelty boundary remains provisional.",
    requiresConsolidatedNoveltyRecheck: false,
    selectionRationale: "The API selected the independently sufficient target.",
  };
  if (!session.workflow.ideaLedger.some(
    (entry) => entry.ideaId === selectedIdea.id && entry.status === "prior_art_passed")) {
    session.workflow.ideaLedger.push({
      id: "ledger-passed-selection",
      ideaId: selectedIdea.id,
      title: selectedIdea.title,
      explanation: "passed",
      status: "prior_art_passed",
      createdAt: "2026-08-16T00:00:00.000Z",
    });
  }
}

function attachCommittedCompositeSelection(session: ResearchSession): ResearchIdea {
  const template = session.workflow.ideas[0];
  const constituentA = { ...template, id: "constituent-a", title: "Constituent A" };
  const constituentB = { ...template, id: "constituent-b", title: "Constituent B" };
  const composite = {
    ...template,
    id: "idea-1",
    title: "Original idea title",
    summary: "A single integrated composite target summary.",
  };
  session.workflow.ideas = [composite, constituentA, constituentB];
  session.workflow.selectedIdeaId = composite.id;
  session.workflow.ideaSelectionContract = {
    schemaVersion: "autophysicist-idea-selection-v2",
    selectionMode: "composite",
    selectedIdeaId: composite.id,
    selectedIdeaTitle: composite.title,
    constituentIdeaIds: [constituentA.id, constituentB.id],
    constituents: [{
      ideaId: constituentA.id,
      ideaTitle: constituentA.title,
      ideaSemanticSignature: buildResearchIdeaSemanticSignature(constituentA),
      contribution: "The first indispensable part of one integrated result.",
      noveltyStatus: "provisionally_novel",
      standaloneRecommendation: "advance",
      synthesisEligibility: "constituent_eligible",
      evidenceAnchorIdentifiers: [],
      riskAdvisories: [],
      prohibitedOverclaims: [],
      unresolvedObligations: [],
      remainingRisk: "The bounded abstract-only risk remains explicit.",
    }, {
      ideaId: constituentB.id,
      ideaTitle: constituentB.title,
      ideaSemanticSignature: buildResearchIdeaSemanticSignature(constituentB),
      contribution: "The complementary indispensable part of the same integrated result.",
      noveltyStatus: "incremental",
      standaloneRecommendation: "reserve",
      synthesisEligibility: "constituent_eligible",
      evidenceAnchorIdentifiers: [],
      riskAdvisories: [],
      prohibitedOverclaims: [],
      unresolvedObligations: [],
      remainingRisk: "The bounded abstract-only risk remains explicit.",
    }],
    synergyIncrement: "The two constituents close complementary links in one result chain.",
    loadBearingIntegrationMechanism: "The two constituents supply complementary indispensable links in the same causal result chain.",
    minimalSufficiencyRationale: "Removing either constituent breaks the central deliverable.",
    antiBundlingRationale: "Both constituents feed one physical question and result figure.",
    journalLevelPotential: "journal_candidate",
    consolidatedNoveltyBoundary: "Only bounded title-and-abstract authority is claimed.",
    requiresConsolidatedNoveltyRecheck: true,
    selectionRationale: "The smallest coherent synthesis reaches the journal bar.",
    consolidatedIdea: {
      id: composite.id,
      title: composite.title,
      summary: composite.summary,
      motivation: composite.motivation,
      firstStep: composite.firstStep,
      risks: composite.risks,
      requiredSourceData: composite.requiredSourceData,
      optionalData: composite.optionalData,
      dataSufficiency: composite.dataSufficiency,
      loadBearingFeasibility: composite.loadBearingFeasibility,
      references: composite.references,
    },
  };
  session.workflow.ideaLedger = [{
    id: "ledger-composite",
    ideaId: composite.id,
    title: composite.title,
    explanation: "Composite target passed its target-specific novelty recheck.",
    status: "prior_art_passed",
    createdAt: "2026-08-16T00:00:00.000Z",
  }, {
    id: "ledger-a",
    ideaId: constituentA.id,
    title: constituentA.title,
    explanation: "Advanced constituent.",
    status: "prior_art_passed",
    createdAt: "2026-08-16T00:00:00.000Z",
  }, {
    id: "ledger-b",
    ideaId: constituentB.id,
    title: constituentB.title,
    explanation: "Reserved constituent.",
    status: "prior_art_provisional",
    createdAt: "2026-08-16T00:00:00.000Z",
  }];
  return composite;
}

async function writeAutomaticNoveltyAuthorityFixture(
  session: ResearchSession,
  options: {
    targetRecheck?: boolean;
    recommendation?: "advance" | "reserve";
    obligationClosureStatus?: "abstract_screened" | "unresolved";
    liveAuthorityShape?: boolean;
    researchTargetSignature?: string;
    /**
     * "v4" persists the candidate file in the note-omitted transport form together with
     * the retrieval-audit sidecar, the unique-record table, and the hit list, and adds two
     * non-anchor records whose identity union is only visible once the omitted note is
     * restored. Default (legacy v3) keeps the complete note on every record.
     */
    candidateFileVersion?: "v3" | "v4";
  } = {},
): Promise<Record<string, unknown>> {
  const title = options.targetRecheck ? "Materially revised target" : "Original idea title";
  const recommendation = options.recommendation ?? "advance";
  const searchDirectory = path.join(
    session.workspacePath,
    "autophysicist-output",
    session.id,
    "idea-novelty-search",
  );
  const noveltyDirectory = path.join(
    session.workspacePath,
    "autophysicist-output",
    session.id,
    "novelty-context-check",
  );
  await fs.promises.mkdir(searchDirectory, { recursive: true });
  await fs.promises.mkdir(noveltyDirectory, { recursive: true });
  const noveltyAuthorityKind = options.targetRecheck
    ? "research_target_recheck"
    : "idea_generation_board";
  const canonicalLegacyTargetText = (value: string): string =>
    value.normalize("NFKC").replace(/\s+/gu, " ").trim().toLocaleLowerCase();
  const researchTargetSignature = options.targetRecheck
    ? options.researchTargetSignature ??
      session.workflow.activeResearchTargetSemanticSignature ??
      `legacy_title_summary_v0:${createHash("sha256")
        .update(
          [title, session.workflow.ideas[0].summary]
            .map(canonicalLegacyTargetText)
            .join("\n"),
          "utf8",
        )
        .digest("hex")}`
    : undefined;
  const resultPath = path.join(searchDirectory, "idea-1.json");
  const currentRiskAdvisories = options.liveAuthorityShape
    ? shapedNoveltyRiskAdvisories(17, "2601")
    : [{
        identifier: "arXiv:2501.00001",
        title: "A concrete related paper",
        riskLevel: "medium",
        reason: "The abstract is close enough that unobserved details may narrow the delta.",
        humanVerificationRecommendation: "A human author should inspect this work before submission.",
      }];
  const anchors = currentRiskAdvisories.map((advisory) => ({
    title: String(advisory.title),
    identifier: String(advisory.identifier),
    url: `https://arxiv.org/abs/${String(advisory.identifier).replace(/^arXiv:/, "")}`,
    source: "fresh arXiv search",
    overlapDimension: "The observable overlaps while the regime differs.",
    evidenceStatus: "abstract_screened",
    riskLevel: String(advisory.riskLevel),
  }));
  await fs.promises.writeFile(path.join(searchDirectory, "search-plan.json"), JSON.stringify({
    noveltyAuthorityKind,
    ideaDispositionAuthorityScheme: options.targetRecheck
      ? undefined
      : "standalone_synthesis_dual_axis_v1",
    researchTargetSignature,
    ideaSearchPlans: [{ ideaId: "idea-1", ideaTitle: title, queries: ["query"] }],
  }), "utf8");
  const candidateFileVersion = options.candidateFileVersion ?? "v3";
  const anchorReferences = anchors.map((anchor, index) => ({
    id: `arxiv_fixture_${index + 1}`,
    title: anchor.title,
    authors: "Example Author",
    year: "2025",
    url: anchor.url,
    source: "arXiv",
    abstract: "The abstract reports the same system and a neighboring observable.",
    note: "The abstract reports the same system and a neighboring observable.",
  }));
  // Two extra non-anchor records whose alias union depends on the omitted note: the
  // first record's note (identical to its abstract) names the second record's
  // identifier, so they count as one canonical paper only after restoration.
  const unionSensitiveReferences = candidateFileVersion === "v4"
    ? [
        {
          id: "arxiv_fixture_union_a",
          title: "A record whose note names a companion identifier",
          authors: "Example Author",
          year: "2025",
          url: "https://arxiv.org/abs/2501.00009",
          source: "arXiv",
          abstract: "This abstract cites arXiv:2501.00010 as its companion record.",
          note: "This abstract cites arXiv:2501.00010 as its companion record.",
        },
        {
          id: "inspire_fixture_union_b",
          title: "The companion record",
          authors: "Example Author",
          year: "2025",
          journal: "Journal",
          url: "https://arxiv.org/abs/2501.00010",
          source: "INSPIRE literature search",
          abstract: "The companion abstract.",
          note: "Journal 2025 The companion abstract.",
        },
      ]
    : [];
  const completeReferences = [...anchorReferences, ...unionSensitiveReferences];
  const metadataCandidateCount = anchors.length + (candidateFileVersion === "v4" ? 1 : 0);
  if (candidateFileVersion === "v4") {
    const freshAuthorities = completeReferences.flatMap((record) => {
      const source = resolveFreshNoveltyMetadataAuthoritySource(record.source);
      return source ? [buildNoveltySelectionEvidenceAuthority(record, source)] : [];
    });
    const resolveIdentity = buildNoveltyCanonicalIdentityResolver(
      freshAuthorities.map((authority) => authority.identityAliases),
    );
    const uniqueRecords = buildNoveltyUniqueRecordGroups(
      [{ ideaId: "idea-1", references: completeReferences }],
      resolveIdentity,
    );
    const retrievalAuditPath = path.join(searchDirectory, "idea-1-retrieval-audit.json");
    const hitListPath = path.join(searchDirectory, "idea-1-hits.json");
    const uniqueRecordsPath = path.join(searchDirectory, "novelty-unique-records.json");
    const summary = {
      ideaId: "idea-1",
      ideaTitle: title,
      queries: [{ query: "query", purpose: "purpose" }],
      requiredUnresolvedSearchGaps: [],
      counts: { freshMetadataReferences: completeReferences.length },
      retrievalComplete: true,
      retrievalAuditPath,
    };
    await fs.promises.writeFile(resultPath, JSON.stringify({
      schemaVersion: "autophysicist-idea-novelty-candidates-v4",
      ...summary,
      references: completeReferences.map((record) => omitDerivedNoveltyReferenceNote(record)),
    }), "utf8");
    await fs.promises.writeFile(retrievalAuditPath, JSON.stringify({
      schemaVersion: "autophysicist-idea-novelty-retrieval-audit-v1",
      ideaId: "idea-1",
      retrievalCoverage: { exhaustive: false },
      retrievalDiagnostics: [],
    }), "utf8");
    await fs.promises.writeFile(uniqueRecordsPath, JSON.stringify({
      schemaVersion: "autophysicist-novelty-unique-records-v1",
      uniqueRecordGroupCount: uniqueRecords.groups.length,
      metadataCandidateCount,
      groups: uniqueRecords.groups,
    }), "utf8");
    await fs.promises.writeFile(hitListPath, JSON.stringify({
      schemaVersion: "autophysicist-idea-novelty-hits-v1",
      ...summary,
      uniqueRecordsPath,
      hits: uniqueRecords.hitsByIdeaId.get("idea-1") ?? [],
    }), "utf8");
  } else {
    await fs.promises.writeFile(resultPath, JSON.stringify({
      references: completeReferences,
    }), "utf8");
  }
  await fs.promises.writeFile(path.join(searchDirectory, "retrieval-manifest.json"), JSON.stringify({
    status: "complete",
    providerFailureCount: 0,
    providerTruncationCount: 0,
    noveltyAuthorityKind,
    ideaDispositionAuthorityScheme: options.targetRecheck
      ? undefined
      : "standalone_synthesis_dual_axis_v1",
    researchTargetSignature,
    metadataIdentityScheme: "canonical_primary_identity_v1",
    metadataCandidateCount,
    ideas: [{ ideaId: "idea-1", ideaTitle: title, resultPath }],
  }), "utf8");
  if (options.targetRecheck) {
    const baselineAssessments = session.workflow.ideaSelectionContract?.selectionMode === "composite"
      ? session.workflow.ideaSelectionContract.constituents.map((constituent) => ({
          ideaId: constituent.ideaId,
          ideaTitle: constituent.ideaTitle,
          recommendation: constituent.recommendation,
          ideaSemanticSignature: constituent.ideaSemanticSignature,
          standaloneRecommendation: constituent.standaloneRecommendation,
          synthesisEligibility: constituent.synthesisEligibility,
        }))
      : [{
          ideaId: "idea-1",
          ideaTitle: "Original idea title",
          recommendation: "advance",
          ideaSemanticSignature: session.workflow.ideaSelectionContract?.constituents[0]
            ?.ideaSemanticSignature,
          standaloneRecommendation: "advance",
          synthesisEligibility: "constituent_eligible",
        }];
    const completePreviousNovelty = {
      status: "complete",
      ideaAssessments: baselineAssessments,
      unresolvedSearchGaps: options.liveAuthorityShape
        ? shapedNoveltyGaps(5, "Initial constituent-board limitation")
        : [],
      noveltyEvidenceLevel: "abstract_metadata_review_complete",
      riskAdvisories: options.liveAuthorityShape
        ? shapedNoveltyRiskAdvisories(10, "2401")
        : validNoveltyRiskAdvisories(),
    };
    await fs.promises.writeFile(
      path.join(searchDirectory, "previous-novelty-context-check.json"),
      JSON.stringify(completePreviousNovelty),
      "utf8",
    );
    await fs.promises.writeFile(
      path.join(searchDirectory, "previous-novelty-context-projection.json"),
      JSON.stringify({
        schemaVersion: "autophysicist-previous-novelty-projection-v1",
        projectionAuthority:
          "Mechanical field projection of the complete previous API-authored Novelty Context Check. Bibliographic title/source fields receive transport-only encoding normalization; no scientific text or decision was rewritten.",
        ...completePreviousNovelty,
        ideaAssessments: baselineAssessments.map((assessment) => ({
          ...assessment,
          closestLiteratureAnchors: [],
        })),
        obligationDisposition: [],
        obligationClosure: [],
      }),
      "utf8",
    );
    session.workflow.activeResearchTargetTitle = title;
  }
  const obligationIds = options.liveAuthorityShape
    ? [1, 2, 3, 4, 5].map((index) => `N-TARGET-${index}`)
    : ["N-TARGET-1"];
  if (options.targetRecheck && options.obligationClosureStatus) {
    await fs.promises.writeFile(
      path.join(searchDirectory, "novelty-recheck-obligations.json"),
      JSON.stringify({
        currentContractObligations: obligationIds.map((obligationId) => ({ obligationId })),
        historicalWorkflowObligations: [],
      }),
      "utf8",
    );
  }
  const noveltyArtifact = {
    status: "complete",
    ideaAssessments: [{
      ideaId: "idea-1",
      ideaTitle: title,
      ...(!options.targetRecheck ? {
        ideaSemanticSignature: buildResearchIdeaSemanticSignature(session.workflow.ideas[0]),
        standaloneRecommendation: recommendation,
        synthesisEligibility: "constituent_eligible",
        prohibitedOverclaims: [],
        unresolvedObligations: [],
      } : {}),
      noveltyStatus: recommendation === "advance" ? "provisionally_novel" : "incremental",
      deltaOverSource: "A concrete source-relative physical delta.",
      closestLiteratureAnchors: anchors,
      overlapRisk: "The closest work is related but not identical.",
      articlePotential: "A journal result if the remaining comparison closes.",
      recommendation,
      minimumResultPackage: ["One central calculation and validation."],
    }],
    recommendedIdeaId: "idea-1",
    recommendedIdeaTitle: title,
    recommendationRationale: "A bounded evidence-grounded recommendation.",
    repairRoute: recommendation === "advance" ? "" : "Research Contract",
    unresolvedSearchGaps: options.liveAuthorityShape
      ? shapedNoveltyGaps(6, "Latest bounded-search gap")
      : [],
    noveltyEvidenceLevel: "abstract_metadata_review_complete",
    abstractReview: {
      authority: "title_abstract_structured_metadata_only",
      screenedCandidateCount: metadataCandidateCount,
      riskFlaggedIdentifiers: anchors.map((anchor) => anchor.identifier),
      nonExhaustiveBoundary: "No paper body was read; this is a non-exhaustive title/abstract/metadata screen.",
    },
    riskAdvisories: currentRiskAdvisories,
    obligationDisposition: options.obligationClosureStatus
      ? obligationIds.map((obligationId, index) => ({
          obligationId,
          disposition: options.liveAuthorityShape && index === obligationIds.length - 1
            ? "archival_only"
            : "current_target",
          rationale: options.liveAuthorityShape && index === obligationIds.length - 1
            ? "This historical obligation is preserved for audit only."
            : "This obligation belongs to the active target.",
        }))
      : [],
    obligationClosure: options.obligationClosureStatus
      ? obligationIds
          .slice(0, options.liveAuthorityShape ? 4 : 1)
          .map((obligationId, index) => ({
          obligationId,
          status: options.obligationClosureStatus,
          evidenceAnchors: [anchors[index % anchors.length].identifier],
          consequence: options.obligationClosureStatus === "unresolved"
            ? "Keep the claim provisional."
            : "The bounded abstract screen is complete.",
        }))
      : [],
    searchReliability: {
      retrievalManifestStatus: "complete",
      providerFailureCount: 0,
      providerTruncationCount: 0,
      consequenceForNoveltyClaim: "No provider failure was recorded.",
    },
    coverage: { ideaIdsReviewed: ["idea-1"], ideaTitlesReviewed: [title] },
  };
  const jsonPath = path.join(noveltyDirectory, "novelty_context_check.json");
  const texPath = path.join(noveltyDirectory, "novelty_context_check.tex");
  const pdfPath = path.join(noveltyDirectory, "novelty_context_check.pdf");
  await fs.promises.writeFile(jsonPath, JSON.stringify(noveltyArtifact), "utf8");
  await fs.promises.writeFile(texPath, "\\section*{Novelty Context Check}", "utf8");
  await fs.promises.writeFile(pdfPath, "non-empty-pdf-fixture", "utf8");
  session.workflow.noveltyContextCheckJsonPath = jsonPath;
  session.workflow.noveltyContextCheckMarkdownPath = texPath;
  session.workflow.noveltyContextCheckPath = pdfPath;
  return noveltyArtifact;
}

function trackedServiceWithReadPrerequisitesBypassed(): {
  service: OrchestratorService;
  getSaveCalls(): number;
} {
  let saveCalls = 0;
  const storage = {
    async saveSession(session: ResearchSession) {
      saveCalls += 1;
      return session;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const mutable = service as unknown as {
    assertSourceReadyForLiterature(session: ResearchSession): Promise<void>;
    workflowArtifactFileExists(filePath: string | undefined, session: ResearchSession): Promise<boolean>;
    workflowArtifactFileIsNonEmptyAndReadable(
      filePath: string | undefined,
      session: ResearchSession,
    ): Promise<boolean>;
    loadValidatedNoveltyAuthorityForResearchTarget(): Promise<{
      upstreamEvidenceLevel: string;
      requiresProvisionalBoundary: boolean;
      unresolvedEvidenceItems: string[];
    }>;
  };
  mutable.assertSourceReadyForLiterature = async () => undefined;
  mutable.workflowArtifactFileExists = async () => true;
  mutable.workflowArtifactFileIsNonEmptyAndReadable = async () => true;
  mutable.loadValidatedNoveltyAuthorityForResearchTarget = async () => ({
    upstreamEvidenceLevel: "abstract_metadata_review_complete",
    requiresProvisionalBoundary: true,
    unresolvedEvidenceItems: [],
    candidateBoardAuthorityVersion: "candidateBoardAuthority_v1:test",
    noveltyAuthorityVersion: "noveltyContextAuthority_v1:test",
  });
  return { service, getSaveCalls: () => saveCalls };
}

test("manual Idea Generation rejects a missing dual artifact before mutating or saving", async () => {
  const { service, getSaveCalls } = trackedServiceWithReadPrerequisitesBypassed();
  const session = sessionFixture(os.tmpdir());
  session.workflow.stage = "literature_confirmation";
  const before = structuredClone(session);
  await assert.rejects(
    service.applyManualIdeaGeneration(session, {
      ideas: [{
        title: "Candidate",
        summary: "A falsifiable candidate.",
        motivation: "A new result.",
        firstStep: "Derive it.",
        risks: "It may fail.",
      }],
    }),
    /requires API-authored artifactJson and PDF LaTeX\/TeX/,
  );
  assert.deepEqual(session, before);
  assert.equal(getSaveCalls(), 0);
});

test("manual Idea Generation rejects a reordered Idea Report before mutating or saving", async () => {
  const { service, getSaveCalls } = trackedServiceWithReadPrerequisitesBypassed();
  const session = sessionFixture(os.tmpdir());
  session.workflow.stage = "literature_confirmation";
  const ideas = [{
    id: "idea-1",
    title: "First candidate",
    summary: "First falsifiable candidate.",
    motivation: "A substantive result.",
    firstStep: "Derive the first result.",
    risks: "The first route may fail.",
    scores: { novelty: 9, feasibility: 8, researchValue: 9 },
  }, {
    id: "idea-2",
    title: "Second candidate",
    summary: "Second falsifiable candidate.",
    motivation: "A substantive alternative.",
    firstStep: "Derive the second result.",
    risks: "The second route may fail.",
    scores: { novelty: 6, feasibility: 6, researchValue: 6 },
  }, {
    id: "idea-3",
    title: "Third candidate",
    summary: "Third falsifiable candidate.",
    motivation: "A substantive third direction.",
    firstStep: "Derive the third result.",
    risks: "The third route may fail.",
    scores: { novelty: 5, feasibility: 6, researchValue: 7 },
  }, {
    id: "idea-4",
    title: "Fourth candidate",
    summary: "Fourth falsifiable candidate.",
    motivation: "A substantive fourth direction.",
    firstStep: "Derive the fourth result.",
    risks: "The fourth route may fail.",
    scores: { novelty: 5, feasibility: 5, researchValue: 6 },
  }, {
    id: "idea-5",
    title: "Fifth candidate",
    summary: "Fifth falsifiable candidate.",
    motivation: "A substantive fifth direction.",
    firstStep: "Derive the fifth result.",
    risks: "The fifth route may fail.",
    scores: { novelty: 4, feasibility: 5, researchValue: 6 },
  }].map((entry) => {
    const template = ideaFixture();
    return {
      ...entry,
      scientificTargetIdentityProjection: structuredClone(template.scientificTargetIdentityProjection),
      loadBearingFeasibility: structuredClone(template.loadBearingFeasibility),
    };
  });
  const reportEntry = (idea: (typeof ideas)[number]) => ({
    ideaId: idea.id,
    title: idea.title,
    comparativeAssessment: "Complete comparative assessment.",
    sourceDataRoute: "Source-grounded authority route.",
    externalDataRoute: "Concrete public-data route.",
    loadBearingFeasibility: "Dependencies, failure consequence, fallback, and retarget trigger.",
    keyRisk: "Main risk.",
    nextGate: "Next evidence gate.",
  });
  const artifactJson = {
    stage: "idea_generation",
    recommendationStatus: "provisional",
    selectedOrProvisionalIdeaId: "idea-1",
    selectedOrProvisionalIdeaTitle: "First candidate",
    rankedIdeas: [
      reportEntry(ideas[1]),
      reportEntry(ideas[0]),
      reportEntry(ideas[2]),
      reportEntry(ideas[3]),
      reportEntry(ideas[4]),
    ],
    selectionRationale: "The first candidate is provisionally strongest.",
    unresolvedIssues: [],
  };
  const before = structuredClone(session);

  await assert.rejects(
    service.applyManualIdeaGeneration(session, {
      ideas,
      artifactJson,
      pdfLatex: "\\section*{Idea Report}",
    }),
    /rankedIdeas\[0\]\.ideaId must preserve current rank order/,
  );
  assert.deepEqual(session, before);
  assert.equal(getSaveCalls(), 0);
});

test("manual Novelty Context Check cannot reuse stale ideas from an illegal stage", async () => {
  const { service, getSaveCalls } = trackedServiceWithReadPrerequisitesBypassed();
  const session = sessionFixture(os.tmpdir());
  session.workflow.stage = "source_confirmation";
  const before = structuredClone(session);
  await assert.rejects(
    service.applyManualIdeaNoveltyCheck(session, {
      checks: [],
      artifactJson: {},
      pdfLatex: "\\section*{Novelty Context Check}",
    }),
    /is not legal from workflow stage source_confirmation/,
  );
  assert.deepEqual(session, before);
  assert.equal(getSaveCalls(), 0);
});

test("manual Novelty Context Check requires the accepted Literature and Idea Report authority", async () => {
  const { service, getSaveCalls } = trackedServiceWithReadPrerequisitesBypassed();
  const session = sessionFixture(os.tmpdir());
  session.workflow.stage = "idea_generation_confirmation";
  session.workflow.ideas = Array.from({ length: 5 }, (_, index) => ({
    ...ideaFixture(),
    id: `idea-${index + 1}`,
    title: `Generated idea ${index + 1}`,
    rank: index + 1,
  }));
  session.workflow.topIdeaIds = session.workflow.ideas.map((idea) => idea.id);
  session.workflow.ideaReportJsonPath = "missing-idea-report.json";
  const mutable = service as unknown as {
    workflowArtifactFileExists(filePath: string | undefined, session: ResearchSession): Promise<boolean>;
  };
  mutable.workflowArtifactFileExists = async (filePath) => filePath !== "missing-idea-report.json";
  const before = structuredClone(session);
  await assert.rejects(
    service.applyManualIdeaNoveltyCheck(session, {
      checks: [],
      artifactJson: {},
      pdfLatex: "\\section*{Novelty Context Check}",
    }),
    /missing: Idea Report JSON/,
  );
  assert.deepEqual(session, before);
  assert.equal(getSaveCalls(), 0);
});

test("manual Research Contract cannot select an idea without a novelty pass", async () => {
  const { service, getSaveCalls } = trackedServiceWithReadPrerequisitesBypassed();
  const session = sessionFixture(os.tmpdir());
  const before = structuredClone(session);
  await assert.rejects(
    service.applyManualResearchTargetContract(session, {
      ideaId: "idea-1",
      artifactJson: validTarget(),
      pdfLatex: "\\section*{Research Contract}",
    }),
    /not legal from workflow stage idea_check_confirmation|complete API Idea Selection first/,
  );
  assert.deepEqual(session, before);
  assert.equal(getSaveCalls(), 0);
});

test("manual Research Contract rejects a zero-byte required artifact without mutation or save", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "manual-target-empty-authority-"));
  let saveCalls = 0;
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
    async saveSession(session: ResearchSession) {
      saveCalls += 1;
      return session;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const session = sessionFixture(root);
  session.workflow.stage = "idea_confirm_selection";
  attachCommittedSingleSelection(session);
  const sharedArtifact = path.join(root, "authority.json");
  const ideaJsonPath = path.join(root, "idea_report.json");
  const ideaTexPath = path.join(root, "idea_report.tex");
  const emptyIdeaPdfPath = path.join(root, "idea_report.pdf");
  await fs.promises.writeFile(sharedArtifact, "{}", "utf8");
  await fs.promises.writeFile(ideaJsonPath, "{}", "utf8");
  await fs.promises.writeFile(ideaTexPath, "\\section*{Idea Report}", "utf8");
  await fs.promises.writeFile(emptyIdeaPdfPath, "", "utf8");
  session.workflow.literatureSurveyJsonPath = sharedArtifact;
  session.workflow.literatureSurveyMarkdownPath = sharedArtifact;
  session.workflow.literatureSurveyPdfPath = sharedArtifact;
  session.workflow.ideaReportJsonPath = ideaJsonPath;
  session.workflow.ideaReportPath = emptyIdeaPdfPath;
  session.workflow.noveltyContextCheckJsonPath = sharedArtifact;
  session.workflow.noveltyContextCheckMarkdownPath = sharedArtifact;
  session.workflow.noveltyContextCheckPath = sharedArtifact;
  const before = structuredClone(session);
  try {
    await assert.rejects(
      service.applyManualResearchTargetContract(session, {
        ideaId: "idea-1",
        artifactJson: validTarget(),
        pdfLatex: "\\section*{Research Contract}",
      }),
      /missing: Idea Report PDF/,
    );
    assert.deepEqual(session, before);
    assert.equal(saveCalls, 0);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("manual Research Contract treats a persisted v1 selection as provenance, not executable authority", async () => {
  const { service, getSaveCalls } = trackedServiceWithReadPrerequisitesBypassed();
  const session = sessionFixture(os.tmpdir());
  session.workflow.stage = "idea_confirm_selection";
  attachCommittedSingleSelection(session);
  const legacyContract = structuredClone(session.workflow.ideaSelectionContract!);
  legacyContract.schemaVersion = "autophysicist-idea-selection-v1";
  legacyContract.constituents[0].recommendation = "advance";
  delete legacyContract.constituents[0].ideaSemanticSignature;
  delete legacyContract.constituents[0].standaloneRecommendation;
  delete legacyContract.constituents[0].synthesisEligibility;
  session.workflow.ideaSelectionContract = legacyContract;
  const before = structuredClone(session);

  await assert.rejects(
    service.applyManualResearchTargetContract(session, {
      ideaId: "idea-1",
      artifactJson: validTarget(),
      pdfLatex: "\\section*{Research Contract}",
    }),
    /v1 contract remains readable as immutable historical provenance.*cannot authorize Target or CEC execution/,
  );
  assert.deepEqual(session, before);
  assert.equal(getSaveCalls(), 0);
});

test("manual Research Contract rejects an invalid strict target before mutating or saving", async () => {
  const { service, getSaveCalls } = trackedServiceWithReadPrerequisitesBypassed();
  const session = sessionFixture(os.tmpdir());
  session.workflow.stage = "idea_confirm_selection";
  attachCommittedSingleSelection(session);
  session.workflow.ideaLedger.push({
    id: "ledger-passed",
    ideaId: "idea-1",
    title: "Original idea title",
    explanation: "passed",
    status: "prior_art_passed",
    createdAt: "2026-08-16T00:00:00.000Z",
  });
  const before = structuredClone(session);
  const target = validTarget();
  target.selectedIdeaId = "wrong";
  await assert.rejects(
    service.applyManualResearchTargetContract(session, {
      ideaId: "idea-1",
      artifactJson: target,
      pdfLatex: "\\section*{Research Contract}",
    }),
    (error: unknown) => String((error as Error).message)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.selectedIdeaIdMustMatch),
  );
  assert.deepEqual(session, before);
  assert.equal(getSaveCalls(), 0);
});

test("manual Research Contract cannot replace an already committed Idea Selection contract", async () => {
  const { service, getSaveCalls } = trackedServiceWithReadPrerequisitesBypassed();
  const session = sessionFixture(os.tmpdir());
  session.workflow.stage = "idea_confirm_selection";
  attachCommittedSingleSelection(session);
  const conflictingContract = structuredClone(session.workflow.ideaSelectionContract!);
  conflictingContract.selectionRationale = "A different final-selection decision.";
  const before = structuredClone(session);

  await assert.rejects(
    service.applyManualResearchTargetContract(session, {
      ideaId: "idea-1",
      ideaSelectionContract: conflictingContract,
      artifactJson: validTarget(),
      pdfLatex: "\\section*{Research Contract}",
    }),
    /cannot replace the committed Idea Selection contract/,
  );
  assert.deepEqual(session, before);
  assert.equal(getSaveCalls(), 0);
});

test("manual claim-evidence path applies the same empty-claims fail-closed gate", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "research-contract-gate-"));
  const targetPath = path.join(root, "target.json");
  const targetTexPath = path.join(root, "target.tex");
  const targetPdfPath = path.join(root, "target.pdf");
  const { service, getSaveCalls } = trackedServiceWithReadPrerequisitesBypassed();
  const session = sessionFixture(root);
  session.workflow.stage = "idea_selected";
  attachCommittedSingleSelection(session);
  const boundTarget = bindResearchTargetIdentityAuthority(validTarget(), {
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Original idea title",
    selectionContract: session.workflow.ideaSelectionContract,
    selectedIdea: session.workflow.ideas[0],
    noveltyAuthority: {
      upstreamEvidenceLevel: "abstract_metadata_review_complete",
      requiresProvisionalBoundary: true,
      unresolvedEvidenceItems: [],
      candidateBoardAuthorityVersion: "candidateBoardAuthority_v1:test",
      noveltyAuthorityVersion: "noveltyContextAuthority_v1:test",
    },
  });
  (
    service as unknown as {
      applyResearchTargetContractArtifactState(
        session: ResearchSession,
        selectedIdea: ResearchIdea,
        targetRecord: Record<string, unknown>,
      ): void;
    }
  ).applyResearchTargetContractArtifactState(
    session,
    session.workflow.ideas[0],
    boundTarget,
  );
  session.workflow.stage = "idea_selected";
  await Promise.all([
    fs.promises.writeFile(targetPath, JSON.stringify(boundTarget), "utf8"),
    fs.promises.writeFile(targetTexPath, "\\section*{Research Target}", "utf8"),
    fs.promises.writeFile(targetPdfPath, "non-empty-target-pdf", "utf8"),
  ]);
  session.workflow.ideaLedger.push({
    id: "ledger-passed",
    ideaId: "idea-1",
    title: "Original idea title",
    explanation: "passed",
    status: "prior_art_passed",
    createdAt: "2026-08-16T00:00:00.000Z",
  });
  session.workflow.researchTargetContractJsonPath = targetPath;
  session.workflow.researchTargetContractMarkdownPath = targetTexPath;
  session.workflow.researchTargetContractPath = targetPdfPath;
  const before = structuredClone(session);
  try {
    await assert.rejects(
      service.applyManualClaimEvidenceContract(session, {
        contract: { ...validClaimEvidence(), allowedClaims: [], evidenceRequirements: [] },
        pdfLatex: "\\section*{Research Contract}",
      }),
      (error: unknown) => {
        const message = String((error as Error).message);
        return message.includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.mustBeNonEmpty("allowedClaims")) &&
          message.includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.mustBeNonEmpty("evidenceRequirements"));
      },
    );
    assert.deepEqual(session, before);
    assert.equal(getSaveCalls(), 0);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("Research Target novelty authority rejects self-authored output drift and permits target repair", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "research-novelty-authority-"));
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const loadAuthority = (
    service as unknown as {
      loadValidatedNoveltyAuthorityForResearchTarget(
        session: ResearchSession,
        idea: ResearchIdea,
      ): Promise<{
        upstreamEvidenceLevel: string;
        requiresProvisionalBoundary: boolean;
        unresolvedEvidenceItems: string[];
      }>;
    }
  ).loadValidatedNoveltyAuthorityForResearchTarget.bind(service);
  try {
    const initialSession = sessionFixture(root);
    attachCommittedSingleSelection(initialSession);
    await writeAutomaticNoveltyAuthorityFixture(initialSession);
    const initialAuthority = await loadAuthority(initialSession, initialSession.workflow.ideas[0]);
    assert.equal(initialAuthority.requiresProvisionalBoundary, true);

    const noveltyPath = initialSession.workflow.noveltyContextCheckJsonPath!;
    const fabricated = JSON.parse(await fs.promises.readFile(noveltyPath, "utf8")) as Record<string, unknown>;
    const fabricatedAssessment = (fabricated.ideaAssessments as Array<Record<string, unknown>>)[0];
    fabricatedAssessment.ideaId = "invented-idea";
    (fabricated.coverage as Record<string, unknown>).ideaIdsReviewed = ["invented-idea"];
    fabricated.recommendedIdeaId = "invented-idea";
    await fs.promises.writeFile(noveltyPath, JSON.stringify(fabricated), "utf8");
    await assert.rejects(
      loadAuthority(initialSession, initialSession.workflow.ideas[0]),
      /ideaAssessments.*exact|durable Novelty search authority|unknown ideaId/,
    );

    const repairSession = sessionFixture(root);
    repairSession.id = "research-target-recheck-session";
    repairSession.workflow.researchTargetNoveltyRepairRequired = true;
    attachCommittedSingleSelection(repairSession);
    await writeAutomaticNoveltyAuthorityFixture(repairSession, {
      targetRecheck: true,
      recommendation: "reserve",
    });
    const repairAuthority = await loadAuthority(repairSession, repairSession.workflow.ideas[0]);
    assert.equal(repairAuthority.requiresProvisionalBoundary, true);
    assert.equal(repairAuthority.upstreamEvidenceLevel, "abstract_metadata_review_complete");
    assert.equal((repairAuthority as { targetNoveltyRecheck?: boolean }).targetNoveltyRecheck, true);

    const repairManifestPath = path.join(
      root,
      "autophysicist-output",
      repairSession.id,
      "idea-novelty-search",
      "retrieval-manifest.json",
    );
    const mismatchedManifest = JSON.parse(
      await fs.promises.readFile(repairManifestPath, "utf8"),
    ) as Record<string, unknown>;
    mismatchedManifest.researchTargetSignature = "different target\ndifferent summary";
    await fs.promises.writeFile(repairManifestPath, JSON.stringify(mismatchedManifest), "utf8");
    await assert.rejects(
      loadAuthority(repairSession, repairSession.workflow.ideas[0]),
      /must bind the exact current Research Target signature/,
    );
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("fresh board novelty authority ignores a stale target-only obligation sidecar", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "fresh-board-stale-obligation-"));
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const loadAuthority = (
    service as unknown as {
      loadValidatedNoveltyAuthorityForResearchTarget(
        session: ResearchSession,
        idea: ResearchIdea,
      ): Promise<{
        forceTargetNoveltyRecheck?: boolean;
        targetNoveltyRecheck?: boolean;
      }>;
    }
  ).loadValidatedNoveltyAuthorityForResearchTarget.bind(service);
  const session = sessionFixture(root);
  try {
    attachCommittedSingleSelection(session);
    await writeAutomaticNoveltyAuthorityFixture(session);
    const searchDirectory = path.join(
      root,
      "autophysicist-output",
      session.id,
      "idea-novelty-search",
    );
    await fs.promises.writeFile(
      path.join(searchDirectory, "novelty-recheck-obligations.json"),
      JSON.stringify({
        currentContractObligations: [{ obligationId: "N-RETIRED-TARGET-1" }],
        historicalWorkflowObligations: [],
      }),
      "utf8",
    );

    const authority = await loadAuthority(session, session.workflow.ideas[0]);
    assert.equal(authority.targetNoveltyRecheck, false);
    assert.equal(authority.forceTargetNoveltyRecheck, false);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("Novelty metadata authority counts canonical papers once instead of URL DOI and arXiv aliases", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "canonical-novelty-count-"));
  let saveCalls = 0;
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
    async saveSession(session: ResearchSession) {
      saveCalls += 1;
      return session;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const loadAuthority = (
    service as unknown as {
      loadValidatedNoveltyAuthorityForResearchTarget(
        session: ResearchSession,
        idea: ResearchIdea,
      ): Promise<unknown>;
    }
  ).loadValidatedNoveltyAuthorityForResearchTarget.bind(service);
  const session = sessionFixture(root);
  try {
    attachCommittedSingleSelection(session);
    await writeAutomaticNoveltyAuthorityFixture(session);
    const before = structuredClone(session);
    await loadAuthority(session, session.workflow.ideas[0]);

    const searchDirectory = path.join(
      root,
      "autophysicist-output",
      session.id,
      "idea-novelty-search",
    );
    const manifestPath = path.join(searchDirectory, "retrieval-manifest.json");
    const noveltyPath = session.workflow.noveltyContextCheckJsonPath!;
    const manifest = JSON.parse(await fs.promises.readFile(manifestPath, "utf8")) as Record<string, unknown>;
    const novelty = JSON.parse(await fs.promises.readFile(noveltyPath, "utf8")) as Record<string, unknown>;
    manifest.metadataCandidateCount = 2;
    (novelty.abstractReview as Record<string, unknown>).screenedCandidateCount = 2;
    await fs.promises.writeFile(manifestPath, JSON.stringify(manifest), "utf8");
    await fs.promises.writeFile(noveltyPath, JSON.stringify(novelty), "utf8");
    await assert.rejects(
      loadAuthority(session, session.workflow.ideas[0]),
      /metadataCandidateCount 2 does not match the 1 canonical paper identities/,
    );

    manifest.metadataCandidateCount = 1;
    await fs.promises.writeFile(manifestPath, JSON.stringify(manifest), "utf8");
    await assert.rejects(
      loadAuthority(session, session.workflow.ideas[0]),
      /screenedCandidateCount must equal the recorded metadata candidate count 1/,
    );
    assert.deepEqual(session, before);
    assert.equal(saveCalls, 0);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("Target-only novelty obligations survive projection before any Data Contract exists", () => {
  const projection = buildNoveltyRecheckObligationsProjection(
    JSON.stringify({
      selectedIdeaId: "target-1",
      projectTitle: "Current target",
      targetContinuity: "materially_revised_target",
      unresolvedNoveltyObligations: [{
        limitation: "A bounded metadata overlap remains unresolved.",
        requiredAction: "Screen the named overlap at title and abstract level.",
        validationStage: "Novelty Context Check",
        claimConstraint: "Keep the novelty claim provisional.",
      }],
    }),
    "",
    "",
  );
  assert.ok(projection);
  assert.equal(
    (projection.currentContractObligations as Array<Record<string, unknown>>).length,
    1,
  );
  assert.match(
    String((projection.currentContractObligations as Array<Record<string, unknown>>)[0].obligationId),
    /^research-contract-novelty-[0-9a-f]{12}$/,
  );
  assert.deepEqual(projection.historicalWorkflowObligations, []);
});

test("target-specific novelty closure blocks claim-evidence until every current-target obligation is resolved", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "target-novelty-closure-"));
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const loadAuthority = (
    service as unknown as {
      loadValidatedNoveltyAuthorityForResearchTarget(
        session: ResearchSession,
        idea: ResearchIdea,
        options?: { requireTargetNoveltyRecheck?: boolean },
      ): Promise<{ activeTargetNoveltyObligationIds?: string[] }>;
    }
  ).loadValidatedNoveltyAuthorityForResearchTarget.bind(service);
  const session = sessionFixture(root);
  try {
    attachCommittedSingleSelection(session);
    await writeAutomaticNoveltyAuthorityFixture(session, {
      targetRecheck: true,
      recommendation: "advance",
      obligationClosureStatus: "unresolved",
    });
    await assert.rejects(
      loadAuthority(session, session.workflow.ideas[0], {
        requireTargetNoveltyRecheck: true,
      }),
      /current_target Novelty closure remains unresolved: N-TARGET-1/,
    );

    const noveltyPath = session.workflow.noveltyContextCheckJsonPath!;
    const novelty = JSON.parse(await fs.promises.readFile(noveltyPath, "utf8")) as Record<string, unknown>;
    const closure = (novelty.obligationClosure as Array<Record<string, unknown>>)[0];
    closure.status = "abstract_screened";
    closure.consequence = "The bounded abstract screen is complete.";
    await fs.promises.writeFile(noveltyPath, JSON.stringify(novelty), "utf8");
    const closed = await loadAuthority(session, session.workflow.ideas[0], {
      requireTargetNoveltyRecheck: true,
    });
    assert.deepEqual(closed.activeTargetNoveltyObligationIds, []);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("Claim-evidence preflight rejects an initial board even when session target signature state is forged", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "claim-evidence-target-binding-"));
  let saveCalls = 0;
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
    async saveSession(session: ResearchSession) {
      saveCalls += 1;
      return session;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const assertAuthority = (
    service as unknown as {
      assertResearchTargetAuthorityReadyForClaimEvidence(
        session: ResearchSession,
        idea: ResearchIdea,
      ): Promise<unknown>;
    }
  ).assertResearchTargetAuthorityReadyForClaimEvidence.bind(service);
  const session = sessionFixture(root);
  attachCommittedSingleSelection(session);
  const target = validTarget();
  target.targetContinuity = "materially_revised_target";
  target.noveltyRecheckRequired = true;
  target.noveltyEvidenceStatus = "provisional_pending_metadata_search";
  target.unresolvedNoveltyObligations = [{
    obligationId: "N-TARGET-1",
    limitation: "The consolidated target has not yet received its own metadata screen.",
    requiredAction: "Run the target-specific title and abstract search.",
    validationStage: "Novelty Context Check",
    claimConstraint: "Do not claim consolidated novelty before that screen.",
  }];
  const targetDirectory = path.join(root, "target-binding");
  await fs.promises.mkdir(targetDirectory, { recursive: true });
  const targetJsonPath = path.join(targetDirectory, "target.json");
  const targetTexPath = path.join(targetDirectory, "target.tex");
  const targetPdfPath = path.join(targetDirectory, "target.pdf");
  await fs.promises.writeFile(targetJsonPath, JSON.stringify(target), "utf8");
  await fs.promises.writeFile(targetTexPath, "\\section*{Research Contract}", "utf8");
  await fs.promises.writeFile(targetPdfPath, "non-empty-pdf", "utf8");
  session.workflow.researchTargetContractJsonPath = targetJsonPath;
  session.workflow.researchTargetContractMarkdownPath = targetTexPath;
  session.workflow.researchTargetContractPath = targetPdfPath;
  session.workflow.activeResearchTargetTitle = "Effective target title";
  session.workflow.activeResearchTargetSummary = String(target.researchQuestion);
  session.workflow.researchTargetNoveltyCheckRequired = false;
  session.workflow.researchTargetNoveltyRepairRequired = false;
  session.workflow.researchTargetNoveltyCheckedSignature =
    `${session.workflow.activeResearchTargetTitle.toLocaleLowerCase()}\n` +
    session.workflow.activeResearchTargetSummary.toLocaleLowerCase();
  await writeAutomaticNoveltyAuthorityFixture(session);
  const before = structuredClone(session);
  try {
    await assert.rejects(
      assertAuthority(session, session.workflow.ideas[0]),
      /requires target-specific Novelty Context Check authority; an initial constituent-board screen is not sufficient/,
    );
    assert.deepEqual(session, before);
    assert.equal(saveCalls, 0);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("an exhausted failed composite target novelty gate can enter Claim-Evidence only with its caveat", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "claim-evidence-novelty-caveat-"));
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
    async saveSession(session: ResearchSession) {
      return session;
    },
    appendMessage(session: ResearchSession, message: { role: "user" | "assistant"; content: string }) {
      session.messages.push({
        id: `message-${session.messages.length + 1}`,
        createdAt: "2026-08-16T00:00:00.000Z",
        ...message,
      });
    },
    logMessageActivity() {},
    retitleFromFirstUserMessage() {},
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
    startBackgroundWorkflowGenerationRun(
      session: ResearchSession,
      models: unknown[],
      kind: string,
    ): Promise<ResearchSession>;
    assertResearchTargetAuthorityReadyForClaimEvidence(
      session: ResearchSession,
      idea: ResearchIdea,
      options?: {
        allowMissingCheckedSignature?: boolean;
        allowCaveatedFailedTargetNovelty?: boolean;
      },
    ): Promise<{
      targetNoveltyRecheck?: boolean;
      postTargetNoveltyAuthority?: unknown;
      riskAdvisories?: unknown[];
    }>;
    buildCriticalWorkflowArtifactBundleForPrompt(): Promise<string>;
    generateApiBackHalfArtifactPayload(
      model: unknown,
      stageLabel: string,
      prompt: string,
    ): Promise<never>;
    generateApiClaimEvidenceContract(
      session: ResearchSession,
      idea: ResearchIdea,
      model: unknown,
      noveltyAuthority: unknown,
    ): Promise<unknown>;
    generateApiManuscriptDraftPayload(
      session: ResearchSession,
      model: unknown,
    ): Promise<unknown>;
    generateApiFinalReportPayload(
      session: ResearchSession,
      model: unknown,
    ): Promise<unknown>;
    applyManualFinalReport(
      session: ResearchSession,
      payload: unknown,
    ): Promise<ResearchSession>;
  };
  internal.recoverKnownWorkflowArtifactPaths = async () => false;
  const startedKinds: string[] = [];
  internal.startBackgroundWorkflowGenerationRun = async (session, _models, kind) => {
    startedKinds.push(kind);
    return session;
  };

  const session = sessionFixture(root);
  const composite = attachCommittedCompositeSelection(session);
  session.workflow.stage = "idea_selected";
  try {
    const target = validTarget();
    target.projectTitle = "Materially revised target";
    target.researchQuestion = composite.summary;
    target.targetContinuity = "materially_revised_target";
    target.noveltyRecheckRequired = true;
    target.noveltyEvidenceStatus = "provisional_pending_metadata_search";
    const dependencyGraph = target.minimumPublishableDependencyGraph as Record<string, unknown>;
    const dependencyNodes = dependencyGraph.nodes as Array<Record<string, unknown>>;
    dependencyNodes[0].currentStatus = "blocked";
    dependencyGraph.unresolvedCriticalNodes = ["LB1"];
    target.loadBearingFeasibilityVerdict = "blocked";
    target.loadBearingFeasibilityRationale =
      "The source authority failed its registered closure test and requires a repaired Research Contract.";
    target.viability = "repair_required";
    target.nextStage = "repair_required";
    target.publicationViabilityRepairRoute = "Research Contract";
    target.repairRoutes = [{
      target: "Research Contract",
      trigger: "The registered source authority fails the closure test.",
      action: "Repair the contract around an independently verified authority route.",
    }];
    target.unresolvedNoveltyObligations = [{
      obligationId: "N-TARGET-1",
      limitation: "The target-specific screen did not establish an advancing novelty verdict.",
      requiredAction: "Keep the overlap limitation explicit.",
      validationStage: "Novelty Context Check",
      claimConstraint: "Do not claim unconditional novelty.",
    }];
    target.scientificTargetIdentityProjection = buildResearchTargetScientificIdentityProjection(target);
    const boundTarget = bindResearchTargetIdentityAuthority(target, {
      selectedIdeaId: composite.id,
      selectedIdeaTitle: composite.title,
      selectionContract: session.workflow.ideaSelectionContract,
      selectedIdea: composite,
      noveltyAuthority: {
        upstreamEvidenceLevel: "abstract_metadata_review_complete",
        requiresProvisionalBoundary: true,
        unresolvedEvidenceItems: ["The target-specific screen remains non-advancing."],
        candidateBoardAuthorityVersion: "candidateBoardAuthority_v1:caveat",
        noveltyAuthorityVersion: "noveltyContextAuthority_v1:caveat",
      },
    });
    const targetSignature = buildResearchTargetNoveltySignature(
      boundTarget,
      session.workflow.ideaSelectionContract,
    );
    const targetDirectory = path.join(
      root,
      "autophysicist-output",
      session.id,
      "research-target-contract",
    );
    await fs.promises.mkdir(targetDirectory, { recursive: true });
    const targetJsonPath = path.join(targetDirectory, "research_target_contract.json");
    const targetTexPath = path.join(targetDirectory, "research_target_contract.tex");
    const targetPdfPath = path.join(targetDirectory, "research-target-contract.pdf");
    await fs.promises.writeFile(targetJsonPath, JSON.stringify(boundTarget), "utf8");
    await fs.promises.writeFile(targetTexPath, "\\section*{Research Target}", "utf8");
    await fs.promises.writeFile(targetPdfPath, "non-empty-pdf", "utf8");
    session.workflow.researchTargetContractJsonPath = targetJsonPath;
    session.workflow.researchTargetContractMarkdownPath = targetTexPath;
    session.workflow.researchTargetContractPath = targetPdfPath;
    session.workflow.activeResearchTargetTitle = "Materially revised target";
    session.workflow.activeResearchTargetSummary = composite.summary;
    session.workflow.activeResearchTargetSemanticProjection =
      buildResearchTargetScientificIdentityProjection(boundTarget);
    session.workflow.activeResearchTargetScientificIdentityHash =
      buildResearchTargetScientificIdentityHash(boundTarget);
    session.workflow.activeResearchTargetSignature = targetSignature;
    session.workflow.validationGateTargetSignature = createHash("sha256")
      .update(`${composite.id}\n${JSON.stringify(boundTarget)}`)
      .digest("hex");
    session.workflow.researchTargetAcceptanceId =
      "researchTargetAcceptance_v1:claim-evidence-safe-rebind";
    await writeAutomaticNoveltyAuthorityFixture(session, {
      targetRecheck: true,
      recommendation: "reserve",
      obligationClosureStatus: "unresolved",
      researchTargetSignature: targetSignature,
    });
    session.workflow.researchTargetNoveltyCheckRequired = false;
    session.workflow.researchTargetNoveltyRepairRequired = true;
    session.workflow.researchTargetNoveltyCheckedSignature = undefined;
    session.workflow.researchTargetRepairContext =
      "The exhausted target-specific novelty verdict recommends Research Contract repair.";
    session.workflow.validationGateRepairRounds = { novelty_context_check: 1 };
    session.workflow.pendingValidationGateDecision = {
      gateId: "novelty_context_check",
      gateLabel: "Novelty Context Check",
      recommendedRoute: "Research Contract",
      continueStage: "claim_evidence_contract",
      summary: "The revised composite target remains reserve after its bounded recheck.",
      issues: ["The closest-work overlap remains load-bearing."],
      artifactPaths: [session.workflow.noveltyContextCheckJsonPath!],
      automaticRepairRounds: 1,
      maxAutomaticRepairRounds: 1,
      createdAt: "2026-08-16T00:05:00.000Z",
    };

    await assert.rejects(
      internal.assertResearchTargetAuthorityReadyForClaimEvidence(session, composite, {
        allowMissingCheckedSignature: true,
      }),
      /requires recommendation=advance/,
    );

    const automaticSession = structuredClone(session);
    automaticSession.autoResearchEnabled = true;
    await service.advanceResearchWorkflow(
      automaticSession,
      [{ id: "chair", label: "Chair" } as never],
      "continue",
      "chair",
      undefined,
      { skipUserMessage: true },
    );
    assert.ok(automaticSession.workflow.pendingValidationGateDecision);
    assert.equal(automaticSession.autoResearchEnabled, false);
    assert.deepEqual(startedKinds, []);

    await service.advanceResearchWorkflow(
      session,
      [{ id: "chair", label: "Chair" } as never],
      "continue",
      "chair",
    );
    assert.deepEqual(startedKinds, ["claim_evidence_contract"]);
    assert.equal(session.workflow.stage, "claim_evidence_contract");
    assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 1);
    assert.equal(session.workflow.researchTargetNoveltyCheckRequired, false);
    assert.equal(session.workflow.researchTargetNoveltyRepairRequired, false);
    assert.equal(session.workflow.researchTargetNoveltyCheckedSignature, undefined);
    assert.equal(session.workflow.researchTargetRepairContext, undefined);
    assert.equal(session.workflow.researchTargetContractJsonPath, targetJsonPath);
    assert.equal(session.workflow.researchTargetContractMarkdownPath, targetTexPath);
    assert.equal(session.workflow.researchTargetContractPath, targetPdfPath);
    assert.ok(session.workflow.continuedValidationGateIds?.includes("novelty_context_check"));
    const caveat = session.workflow.carriedCaveats?.find((entry) =>
      entry.includes("Novelty Context Check did not pass"),
    );
    assert.ok(caveat);
    assert.match(caveat, /operator_forced_diagnostic_continuation: diagnostic_only/);
    assert.match(caveat, /operator_forced_diagnostic_continuation receipt/);
    assert.match(caveat, /targetSignature=researchTargetSignature_v1:/);
    assert.match(caveat, /verdictCreatedAt=2026-08-16T00:05:00\.000Z/);
    assert.match(caveat, /failedVerdictArtifact=/);

    const caveatedAuthority = await internal.assertResearchTargetAuthorityReadyForClaimEvidence(
      session,
      composite,
      {
        allowMissingCheckedSignature: true,
        allowCaveatedFailedTargetNovelty: true,
      },
    );
    assert.equal(caveatedAuthority.targetNoveltyRecheck, true);
    assert.equal(caveatedAuthority.postTargetNoveltyAuthority, undefined);
    assert.equal(session.workflow.researchTargetNoveltyCheckedSignature, undefined);
    const persistedTarget = JSON.parse(await fs.promises.readFile(targetJsonPath, "utf8"));
    assert.equal(persistedTarget.viability, "repair_required");
    assert.equal(persistedTarget.nextStage, "repair_required");
    assert.equal(persistedTarget.publicationViabilityRepairRoute, "Research Contract");

    let capturedPrompt = "";
    internal.buildCriticalWorkflowArtifactBundleForPrompt = async () => "artifact bundle";
    internal.generateApiBackHalfArtifactPayload = async (_model, _stageLabel, prompt) => {
      capturedPrompt = prompt;
      throw new Error("captured-claim-evidence-prompt");
    };
    await assert.rejects(
      internal.generateApiClaimEvidenceContract(
        session,
        composite,
        { id: "chair", label: "Chair" },
        caveatedAuthority,
      ),
      /captured-claim-evidence-prompt/,
    );
    assert.match(capturedPrompt, /did not advance the target after its repair budget was exhausted/);
    assert.match(capturedPrompt, /Novelty Context Check did not pass/);
    assert.match(capturedPrompt, /never describe this as a successful novelty recheck/);
    assert.match(capturedPrompt, /diagnostic_only/);
    assert.match(capturedPrompt, /cannot activate a journal or submission bundle/);
    assert.match(capturedPrompt, /never allowed_after_validation/);
    assert.match(capturedPrompt, /operator_forced_diagnostic_continuation/);
    assert.doesNotMatch(capturedPrompt, /Omit postTargetNoveltyAuthority because this Target did not require/);

    await assert.rejects(
      internal.generateApiManuscriptDraftPayload(
        session,
        { id: "chair", label: "Chair" },
      ),
      /diagnostic continuation cannot activate a submission Manuscript Draft/,
    );

    let finalReportCalls = 0;
    internal.generateApiFinalReportPayload = async () => {
      finalReportCalls += 1;
      return { artifactJson: {}, pdfLatex: "diagnostic final" };
    };
    internal.applyManualFinalReport = async (currentSession) => {
      currentSession.workflow.stage = "final_report";
      return currentSession;
    };
    session.workflow.stage = "claim_reconciliation";
    session.workflow.claimReconciliation = {
      id: "diagnostic-claim-reconciliation",
      createdAt: "2026-08-16T00:06:00.000Z",
      status: "ready_for_manuscript_draft",
      summary: "Diagnostic evidence traversal is complete.",
      centralClaim: "No submission claim is authorized.",
      centralClaimStatus: "supported",
      centralClaimOutcome: "supported",
      minimumPublishableProjectStatus: "met",
      implementationValidityStatus: "validated",
      claimDecisions: [],
      unresolvedGaps: [],
      requiredLimitations: [],
      keyNumbersToReport: [],
      figureClaimMap: [],
    } as never;
    await service.advanceResearchWorkflow(
      session,
      [{ id: "chair", label: "Chair" } as never],
      "continue",
      "chair",
    );
    assert.equal(finalReportCalls, 1);
    assert.equal(session.workflow.stage, "final_report");
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("failed CEC state safely rebinds an exact canonical Target and resolved target-specific recheck", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "claim-evidence-safe-rebind-"));
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
    async saveSession(session: ResearchSession) {
      return session;
    },
    appendMessage() {},
    logMessageActivity() {},
    retitleFromFirstUserMessage() {},
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  let startedKind = "";
  (
    service as unknown as {
      startBackgroundWorkflowGenerationRun(
        session: ResearchSession,
        models: unknown[],
        kind: string,
      ): Promise<ResearchSession>;
    }
  ).startBackgroundWorkflowGenerationRun = async (session, _models, kind) => {
    startedKind = kind;
    return session;
  };
  const recover = (
    service as unknown as {
      recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
    }
  ).recoverKnownWorkflowArtifactPaths.bind(service);
  const assertAuthority = (
    service as unknown as {
      assertResearchTargetAuthorityReadyForClaimEvidence(
        session: ResearchSession,
        selectedIdea: ResearchIdea,
      ): Promise<{
        riskAdvisories: unknown[];
        targetDefinitionAuthority?: { riskAdvisories: unknown[] };
        postTargetNoveltyAuthority?: {
          noveltyEvidenceLevel: string;
          retrievalManifestStatus: string;
          providerTruncationCount: number;
          riskAdvisories: unknown[];
          unresolvedSearchGaps: unknown[];
          obligationDisposition: unknown[];
          obligationClosure: unknown[];
        };
      }>;
    }
  ).assertResearchTargetAuthorityReadyForClaimEvidence.bind(service);
  const session = sessionFixture(root);
  const composite = attachCommittedCompositeSelection(session);
  session.workflow.stage = "idea_selected";
  session.workflow.generationRun = {
    id: "failed-cec-run",
    kind: "claim_evidence_contract",
    status: "failed",
    participantModelIds: ["chair"],
    chairAiModelId: "chair",
    startedAt: "2026-08-16T00:00:00.000Z",
    updatedAt: "2026-08-16T00:00:01.000Z",
    finishedAt: "2026-08-16T00:00:01.000Z",
    summary: "Old preflight cleared the pointers.",
    issues: [],
  };
  try {
    const target = validTarget();
    target.projectTitle = "Materially revised target";
    target.researchQuestion = composite.summary;
    target.targetContinuity = "materially_revised_target";
    target.noveltyRecheckRequired = true;
    target.noveltyEvidenceStatus = "provisional_pending_metadata_search";
    const initialTargetGaps = shapedNoveltyGaps(5, "Initial constituent-board limitation");
    target.unresolvedNoveltyObligations = initialTargetGaps.map((limitation, index) => ({
      obligationId: `INITIAL-${index + 1}`,
      limitation,
      requiredAction: `Run bounded target metadata search ${index + 1}.`,
      validationStage: "Novelty Context Check",
      claimConstraint: `Keep initial claim boundary ${index + 1} provisional.`,
    }));
    target.noveltyRiskAdvisories = shapedNoveltyRiskAdvisories(10, "2401");
    target.scientificTargetIdentityProjection = buildResearchTargetScientificIdentityProjection(target);
    const boundTarget = bindResearchTargetIdentityAuthority(target, {
      selectedIdeaId: composite.id,
      selectedIdeaTitle: composite.title,
      selectionContract: session.workflow.ideaSelectionContract,
      selectedIdea: composite,
      noveltyAuthority: {
        upstreamEvidenceLevel: "abstract_metadata_review_complete",
        requiresProvisionalBoundary: true,
        unresolvedEvidenceItems: initialTargetGaps,
        candidateBoardAuthorityVersion: "candidateBoardAuthority_v1:composite",
        noveltyAuthorityVersion: "noveltyContextAuthority_v1:composite",
      },
    });
    const semanticTargetSignature = buildResearchTargetNoveltySignature(
      boundTarget,
      session.workflow.ideaSelectionContract,
    );
    await writeAutomaticNoveltyAuthorityFixture(session, {
      targetRecheck: true,
      recommendation: "advance",
      obligationClosureStatus: "abstract_screened",
      liveAuthorityShape: true,
      researchTargetSignature: semanticTargetSignature,
    });
    const targetDirectory = path.join(
      root,
      "autophysicist-output",
      session.id,
      "research-target-contract",
    );
    await fs.promises.mkdir(targetDirectory, { recursive: true });
    const targetJsonPath = path.join(targetDirectory, "research_target_contract.json");
    await fs.promises.writeFile(targetJsonPath, JSON.stringify(boundTarget), "utf8");
    await fs.promises.writeFile(
      path.join(targetDirectory, "research_target_contract.tex"),
      "\\section*{Research Target}",
      "utf8",
    );
    await fs.promises.writeFile(
      path.join(targetDirectory, "research-target-contract.pdf"),
      "non-empty-pdf",
      "utf8",
    );
    session.workflow.validationGateTargetSignature = createHash("sha256")
      .update(`${composite.id}\n${JSON.stringify(boundTarget)}`)
      .digest("hex");
    session.workflow.researchTargetContractJsonPath = undefined;
    session.workflow.researchTargetContractMarkdownPath = undefined;
    session.workflow.researchTargetContractPath = undefined;
    session.workflow.activeResearchTargetTitle = undefined;
    session.workflow.activeResearchTargetSummary = undefined;
    session.workflow.researchTargetNoveltyCheckedSignature = undefined;

    await service.advanceResearchWorkflow(
      session,
      [{ id: "chair" } as never],
      "continue",
      "chair",
    );
    assert.equal(startedKind, "claim_evidence_contract");
    assert.equal(session.workflow.activeResearchTargetTitle, "Materially revised target");
    assert.equal(session.workflow.activeResearchTargetSummary, composite.summary);
    assert.equal(
      session.workflow.researchTargetNoveltyCheckedSignature,
      semanticTargetSignature,
    );
    assert.equal(session.workflow.researchTargetNoveltyCheckRequired, false);
    assert.ok(session.workflow.researchTargetContractJsonPath);
    assert.ok(session.workflow.researchTargetContractMarkdownPath);
    assert.ok(session.workflow.researchTargetContractPath);
    const recoveredAuthority = await assertAuthority(session, composite);
    assert.equal(recoveredAuthority.targetDefinitionAuthority?.riskAdvisories.length, 10);
    assert.equal(recoveredAuthority.riskAdvisories.length, 17);
    assert.equal(recoveredAuthority.postTargetNoveltyAuthority?.riskAdvisories.length, 17);
    assert.equal(recoveredAuthority.postTargetNoveltyAuthority?.unresolvedSearchGaps.length, 6);
    assert.equal(recoveredAuthority.postTargetNoveltyAuthority?.obligationDisposition.length, 5);
    assert.equal(recoveredAuthority.postTargetNoveltyAuthority?.obligationClosure.length, 4);
    assert.equal(
      recoveredAuthority.postTargetNoveltyAuthority?.noveltyEvidenceLevel,
      "abstract_metadata_review_complete",
    );
    assert.equal(
      recoveredAuthority.postTargetNoveltyAuthority?.retrievalManifestStatus,
      "complete",
    );
    assert.equal(recoveredAuthority.postTargetNoveltyAuthority?.providerTruncationCount, 0);

    // The old projection-path bug could make the first failed CEC recovery set
    // both retry flags, after which Continue launched a read-only Target preflight
    // that failed and replaced the generation marker. The last accepted Target
    // must still be recoverable from that contaminated marker without regenerating
    // or rewriting either authority bundle.
    session.workflow.generationRun = {
      id: "failed-misrouted-target-run",
      kind: "research_target_contract",
      status: "failed",
      participantModelIds: ["chair"],
      chairAiModelId: "chair",
      startedAt: "2026-08-16T00:00:02.000Z",
      updatedAt: "2026-08-16T00:00:03.000Z",
      finishedAt: "2026-08-16T00:00:03.000Z",
      summary: "The read-only Target preflight followed a stale retry flag.",
      issues: [],
    };
    session.workflow.researchTargetContractJsonPath = undefined;
    session.workflow.researchTargetContractMarkdownPath = undefined;
    session.workflow.researchTargetContractPath = undefined;
    session.workflow.activeResearchTargetTitle = undefined;
    session.workflow.activeResearchTargetSummary = undefined;
    session.workflow.activeResearchTargetSemanticProjection = undefined;
    session.workflow.activeResearchTargetSemanticSignature = undefined;
    session.workflow.researchTargetNoveltyCheckedSignature = undefined;
    session.workflow.researchTargetNoveltyCheckRequired = true;
    session.workflow.publicationViabilityRouteRetryRequired = true;
    const contaminatedFailedTargetRun = structuredClone(session.workflow.generationRun);
    startedKind = "";
    await service.advanceResearchWorkflow(
      session,
      [{ id: "chair" } as never],
      "continue",
      "chair",
    );
    assert.equal(startedKind, "claim_evidence_contract");
    assert.equal(
      session.workflow.researchTargetNoveltyCheckedSignature,
      semanticTargetSignature,
    );
    assert.equal(session.workflow.researchTargetNoveltyCheckRequired, false);
    assert.equal(session.workflow.publicationViabilityRouteRetryRequired, false);

    // The live contaminated shape can survive one persistence race with CEC
    // still current: stage and CEC pointers are already downstream, but the
    // stale read-only Target preflight replaced generationRun and cleared the
    // active identity. The next ordinary advance must self-heal this state.
    const preservedCecPaths = {
      pdf: "autophysicist-output/research-contract-gate-session/research-contract/research-contract.pdf",
      tex: "autophysicist-output/research-contract-gate-session/research-contract/research-contract.tex",
      json: "autophysicist-output/research-contract-gate-session/research-contract/research-contract.json",
    };
    const currentAcceptanceId =
      "researchTargetAcceptance_v1:claim-evidence-current-target";
    session.workflow.researchTargetAcceptanceId = currentAcceptanceId;
    const boundCec = {
      ...validClaimEvidence(),
      id: "claim-evidence-current-target",
      createdAt: "2026-08-16T00:00:01.500Z",
      selectedIdeaId: composite.id,
      selectedIdeaTitle: "Materially revised target",
      noveltyEvidenceStatus: target.noveltyEvidenceStatus,
      activeNoveltyObligations: [],
      archivalNoveltyObligations: [],
      noveltyRiskAdvisories: structuredClone(recoveredAuthority.riskAdvisories),
      postTargetNoveltyAuthority: structuredClone(
        recoveredAuthority.postTargetNoveltyAuthority,
      ),
      researchTargetSignature: semanticTargetSignature,
      researchTargetAcceptanceId: currentAcceptanceId,
      researchTargetArtifactSignature: session.workflow.validationGateTargetSignature,
    };
    const cecDirectory = path.join(
      root,
      "autophysicist-output",
      session.id,
      "research-contract",
    );
    await fs.promises.mkdir(cecDirectory, { recursive: true });
    await Promise.all([
      fs.promises.writeFile(
        path.join(cecDirectory, "research-contract.json"),
        JSON.stringify(boundCec),
        "utf8",
      ),
      fs.promises.writeFile(
        path.join(cecDirectory, "research-contract.tex"),
        "\\section*{Current Claim-Evidence Contract}",
        "utf8",
      ),
      fs.promises.writeFile(
        path.join(cecDirectory, "research-contract.pdf"),
        "current-claim-evidence-pdf",
        "utf8",
      ),
    ]);
    session.workflow.stage = "claim_evidence_contract";
    session.workflow.claimEvidenceContract = boundCec as never;
    session.workflow.claimEvidenceContractPath = preservedCecPaths.pdf;
    session.workflow.claimEvidenceContractMarkdownPath = preservedCecPaths.tex;
    session.workflow.claimEvidenceContractJsonPath = preservedCecPaths.json;
    session.workflow.generationRun = structuredClone(contaminatedFailedTargetRun);
    session.workflow.activeResearchTargetTitle = undefined;
    session.workflow.activeResearchTargetSummary = undefined;
    session.workflow.activeResearchTargetSemanticProjection = undefined;
    session.workflow.activeResearchTargetScientificIdentityHash = undefined;
    session.workflow.activeResearchTargetSignature = undefined;
    session.workflow.activeCandidateNoveltyReuseReceipt = undefined;
    session.workflow.researchTargetNoveltyCheckedSignature = undefined;
    session.workflow.researchTargetNoveltyCheckRequired = false;
    // The failed read-only preflight may already have cleared this routing flag.
    // Recovery is identified by the failed Target run plus the exact accepted
    // Target hash, not by a transient routing presentation bit.
    session.workflow.publicationViabilityRouteRetryRequired = false;
    await recover(session);
    const claimEvidenceReady = await (
      service as unknown as {
        claimEvidenceAuthorityIsReadyForDataNeed(session: ResearchSession): Promise<boolean>;
      }
    ).claimEvidenceAuthorityIsReadyForDataNeed(session);
    assert.equal(claimEvidenceReady, true);
    startedKind = "";
    await service.advanceResearchWorkflow(
      session,
      [{ id: "chair" } as never],
      "continue",
      "chair",
    );
    assert.equal(startedKind, "data_need_check");
    assert.equal(session.workflow.stage, "claim_evidence_contract");
    assert.equal(session.workflow.activeResearchTargetSignature, semanticTargetSignature);
    assert.equal(session.workflow.researchTargetNoveltyCheckedSignature, semanticTargetSignature);
    assert.equal(session.workflow.generationRun, undefined);
    assert.equal(session.workflow.claimEvidenceContractPath, preservedCecPaths.pdf);
    assert.equal(session.workflow.claimEvidenceContractJsonPath, preservedCecPaths.json);

    // Artifact-byte drift must take the fail-closed route: do not rebind the
    // old signature and do not continue into Data-Need merely because CEC paths
    // are still present.
    await fs.promises.writeFile(
      targetJsonPath,
      JSON.stringify({ ...boundTarget, researchQuestion: "Hash-drifted Target question." }),
      "utf8",
    );
    session.workflow.stage = "claim_evidence_contract";
    session.workflow.generationRun = structuredClone(contaminatedFailedTargetRun);
    session.workflow.activeResearchTargetTitle = undefined;
    session.workflow.activeResearchTargetSummary = undefined;
    session.workflow.activeResearchTargetSemanticProjection = undefined;
    session.workflow.activeResearchTargetScientificIdentityHash = undefined;
    session.workflow.activeResearchTargetSignature = undefined;
    session.workflow.activeCandidateNoveltyReuseReceipt = undefined;
    session.workflow.researchTargetNoveltyCheckedSignature = undefined;
    session.workflow.researchTargetNoveltyCheckRequired = false;
    session.workflow.publicationViabilityRouteRetryRequired = false;
    session.workflow.researchTargetAcceptanceId =
      "researchTargetAcceptance_v1:hash-drifted-acceptance";
    startedKind = "";
    await service.advanceResearchWorkflow(
      session,
      [{ id: "chair" } as never],
      "continue",
      "chair",
    );
    assert.equal(startedKind, "research_target_contract");
    assert.equal(session.workflow.stage, "idea_selected");
    assert.equal(session.workflow.activeResearchTargetSignature, undefined);
    assert.equal(session.workflow.researchTargetAcceptanceId, undefined);
    assert.equal(session.workflow.researchTargetContractJsonPath, undefined);
    assert.ok(session.workflow.generationRun, "hash drift must not clear the failed-run evidence");
    await fs.promises.writeFile(targetJsonPath, JSON.stringify(boundTarget), "utf8");
    session.workflow.claimEvidenceContractPath = undefined;
    session.workflow.claimEvidenceContractMarkdownPath = undefined;
    session.workflow.claimEvidenceContractJsonPath = undefined;

    const previousProjectionPath = path.join(
      root,
      "autophysicist-output",
      session.id,
      "idea-novelty-search",
      "previous-novelty-context-projection.json",
    );
    const validPreviousProjection = await fs.promises.readFile(previousProjectionPath, "utf8");
    await fs.promises.writeFile(previousProjectionPath, JSON.stringify({ schemaVersion: "corrupt" }), "utf8");
    session.workflow.generationRun = structuredClone(contaminatedFailedTargetRun);
    session.workflow.researchTargetNoveltyCheckedSignature = undefined;
    session.workflow.researchTargetNoveltyCheckRequired = true;
    session.workflow.publicationViabilityRouteRetryRequired = true;
    assert.equal(await recover(session), true);
    assert.equal(session.workflow.researchTargetNoveltyCheckedSignature, undefined);
    assert.equal(session.workflow.researchTargetNoveltyCheckRequired, true);
    assert.equal(session.workflow.publicationViabilityRouteRetryRequired, false);
    assert.ok(session.workflow.researchTargetContractJsonPath);

    await fs.promises.writeFile(previousProjectionPath, validPreviousProjection, "utf8");
    session.workflow.publicationViabilityRouteRetryRequired = true;
    assert.equal(await recover(session), true);
    assert.ok(session.workflow.researchTargetNoveltyCheckedSignature);
    assert.equal(session.workflow.researchTargetNoveltyCheckRequired, false);
    assert.equal(session.workflow.publicationViabilityRouteRetryRequired, false);

    await fs.promises.unlink(previousProjectionPath);
    session.workflow.generationRun = structuredClone(contaminatedFailedTargetRun);
    session.workflow.researchTargetNoveltyCheckedSignature = undefined;
    session.workflow.researchTargetNoveltyCheckRequired = true;
    session.workflow.publicationViabilityRouteRetryRequired = true;
    assert.equal(await recover(session), true);
    assert.ok(session.workflow.researchTargetNoveltyCheckedSignature);
    assert.equal(session.workflow.researchTargetNoveltyCheckRequired, false);
    assert.equal(session.workflow.publicationViabilityRouteRetryRequired, false);
    await fs.promises.writeFile(previousProjectionPath, validPreviousProjection, "utf8");

    // A previously hash-bound Target can become mechanically stale after an
    // authority/schema upgrade without changing its scientific identity.  The
    // repair route must retain that identity so its already completed
    // target-specific Novelty search remains usable while Target is rebuilt.
    const mechanicallyStaleTarget = { ...boundTarget, nextStage: "data_need_check" };
    await fs.promises.writeFile(targetJsonPath, JSON.stringify(mechanicallyStaleTarget), "utf8");
    session.workflow.validationGateTargetSignature = createHash("sha256")
      .update(`${composite.id}\n${JSON.stringify(mechanicallyStaleTarget)}`)
      .digest("hex");
    session.workflow.generationRun = structuredClone(contaminatedFailedTargetRun);
    session.workflow.researchTargetContractJsonPath = undefined;
    session.workflow.researchTargetContractMarkdownPath = undefined;
    session.workflow.researchTargetContractPath = undefined;
    session.workflow.activeResearchTargetTitle = undefined;
    session.workflow.activeResearchTargetSummary = undefined;
    session.workflow.activeResearchTargetSemanticProjection = undefined;
    session.workflow.activeResearchTargetScientificIdentityHash = undefined;
    session.workflow.activeResearchTargetSignature = undefined;
    session.workflow.researchTargetNoveltyCheckedSignature = undefined;
    // A failed Target preflight can clear this flag even though the last
    // hash-bound Target identity is still needed to rebuild the bundle.
    session.workflow.researchTargetNoveltyCheckRequired = false;
    session.workflow.publicationViabilityRouteRetryRequired = true;
    assert.equal(await recover(session), true);
    assert.equal(session.workflow.activeResearchTargetTitle, "Materially revised target");
    assert.equal(session.workflow.activeResearchTargetSummary, composite.summary);
    assert.equal(session.workflow.activeResearchTargetSignature, semanticTargetSignature);
    assert.equal(session.workflow.researchTargetNoveltyCheckedSignature, undefined);
    assert.equal(session.workflow.publicationViabilityRouteRetryRequired, true);
    assert.equal(session.workflow.researchTargetContractJsonPath, undefined);
    session.workflow.stage = "claim_evidence_contract";
    startedKind = "";
    await service.retryWorkflowStage(session, [{ id: "chair" } as never], "chair");
    assert.equal(startedKind, "research_target_contract");
    assert.equal(session.workflow.stage, "idea_selected");

    await fs.promises.writeFile(targetJsonPath, JSON.stringify(boundTarget), "utf8");
    session.workflow.validationGateTargetSignature = createHash("sha256")
      .update(`${composite.id}\n${JSON.stringify(boundTarget)}`)
      .digest("hex");

    const tamperedTarget = { ...target, researchQuestion: "A tampered target question." };
    await fs.promises.writeFile(targetJsonPath, JSON.stringify(tamperedTarget), "utf8");
    session.workflow.generationRun = structuredClone(contaminatedFailedTargetRun);
    session.workflow.researchTargetContractJsonPath = undefined;
    session.workflow.researchTargetContractMarkdownPath = undefined;
    session.workflow.researchTargetContractPath = undefined;
    session.workflow.activeResearchTargetTitle = undefined;
    session.workflow.activeResearchTargetSummary = undefined;
    session.workflow.researchTargetNoveltyCheckedSignature = undefined;
    session.workflow.researchTargetNoveltyCheckRequired = true;
    session.workflow.publicationViabilityRouteRetryRequired = true;
    assert.equal(await recover(session), true);
    assert.equal(session.workflow.researchTargetNoveltyCheckedSignature, undefined);
    assert.equal(session.workflow.activeResearchTargetTitle, undefined);
    assert.equal(session.workflow.publicationViabilityRouteRetryRequired, true);
    assert.equal(session.workflow.researchTargetContractJsonPath, undefined);
    assert.equal(session.workflow.researchTargetContractMarkdownPath, undefined);
    assert.equal(session.workflow.researchTargetContractPath, undefined);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("failed CEC with preserved canonical pointers retries CEC on both continue and rerun", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "failed-cec-preserved-pointers-"));
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async saveSession(session: ResearchSession) {
      return session;
    },
    appendMessage() {},
    logMessageActivity() {},
    retitleFromFirstUserMessage() {},
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  (
    service as unknown as {
      recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
    }
  ).recoverKnownWorkflowArtifactPaths = async () => false;
  const startedKinds: string[] = [];
  (
    service as unknown as {
      startBackgroundWorkflowGenerationRun(
        session: ResearchSession,
        models: unknown[],
        kind: string,
      ): Promise<ResearchSession>;
    }
  ).startBackgroundWorkflowGenerationRun = async (session, _models, kind) => {
    startedKinds.push(kind);
    return session;
  };

  try {
    for (const control of ["continue", "rerun"] as const) {
      const session = sessionFixture(root);
      attachCommittedSingleSelection(session);
      session.workflow.stage = "idea_selected";
      session.workflow.claimEvidenceContractPath = "accepted/research-contract.pdf";
      session.workflow.claimEvidenceContractMarkdownPath = "accepted/research-contract.tex";
      session.workflow.claimEvidenceContractJsonPath = "accepted/research-contract.json";
      session.workflow.researchTargetContractPath = "accepted/research-target-contract.pdf";
      session.workflow.generationRun = {
        id: `failed-cec-${control}`,
        kind: "claim_evidence_contract",
        status: "failed",
        participantModelIds: ["chair"],
        chairAiModelId: "chair",
        startedAt: "2026-08-16T00:00:00.000Z",
        updatedAt: "2026-08-16T00:00:01.000Z",
        finishedAt: "2026-08-16T00:00:01.000Z",
        summary: "The candidate bundle lost commit authority.",
        issues: ["The run-scoped claim-evidence-contract bundle was not committed."],
      };

      await service.advanceResearchWorkflow(
        session,
        [{ id: "chair" } as never],
        control,
        "chair",
      );
      assert.equal(startedKinds.at(-1), "claim_evidence_contract");
    }
    assert.deepEqual(startedKinds, ["claim_evidence_contract", "claim_evidence_contract"]);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("a durable target-novelty checkpoint takes precedence over a stale failed CEC marker", async () => {
  const storage = {
    async saveSession(session: ResearchSession) {
      return session;
    },
    appendMessage() {},
    logMessageActivity() {},
    retitleFromFirstUserMessage() {},
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  (
    service as unknown as {
      recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
    }
  ).recoverKnownWorkflowArtifactPaths = async () => false;
  const startedKinds: string[] = [];
  (
    service as unknown as {
      startBackgroundWorkflowGenerationRun(
        session: ResearchSession,
        models: unknown[],
        kind: string,
      ): Promise<ResearchSession>;
    }
  ).startBackgroundWorkflowGenerationRun = async (session, _models, kind) => {
    startedKinds.push(kind);
    return session;
  };

  for (const control of ["continue", "rerun"] as const) {
    const session = sessionFixture(os.tmpdir());
    attachCommittedSingleSelection(session);
    session.workflow.stage = "idea_selected";
    session.workflow.researchTargetNoveltyCheckRequired = true;
    session.workflow.validationGateRepairRounds = { novelty_context_check: 1 };
    session.workflow.generationRun = {
      id: `stale-failed-cec-${control}`,
      kind: "claim_evidence_contract",
      status: "failed",
      participantModelIds: ["chair"],
      chairAiModelId: "chair",
      startedAt: "2026-08-24T00:00:00.000Z",
      updatedAt: "2026-08-24T00:00:01.000Z",
      finishedAt: "2026-08-24T00:00:01.000Z",
      summary: "CEC preflight found the still-unresolved upstream novelty checkpoint.",
      issues: [],
    };

    await service.advanceResearchWorkflow(
      session,
      [{ id: "chair" } as never],
      control,
      "chair",
    );
    assert.equal(startedKinds.at(-1), "idea_check");
  }
  assert.deepEqual(startedKinds, ["idea_check", "idea_check"]);
});

test("Claim-evidence preflight rejects empty Target TeX/PDF authority before save or model work", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "empty-target-authority-"));
  let saveCalls = 0;
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
    async saveSession(session: ResearchSession) {
      saveCalls += 1;
      return session;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const assertAuthority = (
    service as unknown as {
      assertResearchTargetAuthorityReadyForClaimEvidence(
        session: ResearchSession,
        idea: ResearchIdea,
      ): Promise<void>;
    }
  ).assertResearchTargetAuthorityReadyForClaimEvidence.bind(service);
  const session = sessionFixture(root);
  attachCommittedSingleSelection(session);
  const targetDirectory = path.join(root, "target-authority");
  await fs.promises.mkdir(targetDirectory, { recursive: true });
  const jsonPath = path.join(targetDirectory, "research_target_contract.json");
  const texPath = path.join(targetDirectory, "research_target_contract.tex");
  const pdfPath = path.join(targetDirectory, "research_target_contract.pdf");
  await fs.promises.writeFile(jsonPath, JSON.stringify(validTarget()), "utf8");
  await fs.promises.writeFile(texPath, "", "utf8");
  await fs.promises.writeFile(pdfPath, "", "utf8");
  session.workflow.researchTargetContractJsonPath = jsonPath;
  session.workflow.researchTargetContractMarkdownPath = texPath;
  session.workflow.researchTargetContractPath = pdfPath;
  const before = structuredClone(session);
  let modelCalls = 0;
  try {
    await assert.rejects(
      async () => {
        await assertAuthority(session, session.workflow.ideas[0]);
        modelCalls += 1;
      },
      /requires a readable, non-empty target JSON\/TeX\/PDF authority bundle before any model call/,
    );
    assert.deepEqual(session, before);
    assert.equal(saveCalls, 0);
    assert.equal(modelCalls, 0);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("automatic claim-evidence generation is wired to the shared fail-closed validator", () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, "../src/services/orchestrator.ts"),
    "utf8",
  );
  const start = source.indexOf("private async generateApiClaimEvidenceContract");
  const end = source.indexOf("private async generateApiDataNeedCheckArtifact", start);
  assert.ok(start >= 0 && end > start);
  const automaticClaimGeneration = source.slice(start, end);
  assert.match(
    automaticClaimGeneration,
    /validateResearchClaimEvidenceContractArtifactJson\(\s*artifactJson,\s*expectedClaimEvidenceAuthority/,
  );
  assert.match(
    automaticClaimGeneration,
    /targetEvidenceDependencies\s*=\s*projectResearchTargetEvidenceDependencyAuthority/,
  );
  assert.match(
    automaticClaimGeneration,
    /sourceDependencyId, when supplied, must equal one exact evidenceDependencies\[\]\.id/,
  );
  // The validation id is built once (before the retry marker is resolved against it) and
  // must still close on the exact target evidence dependencies.
  assert.match(
    automaticClaimGeneration,
    /buildResearchClaimEvidenceAuthorityValidationId\(\{[\s\S]*?targetEvidenceDependencies,\s*\}\)[,;]/,
  );
});

test("a novelty obligation may forbid full-text work without being rejected for it", () => {
  // The rule stops an abstract-level gap from being turned into full-paper work. Stating
  // that prohibition necessarily names the thing prohibited, so a bare substring match
  // rejected the very sentences that enforce the rule and left no compliant wording. A
  // real run failed here on two obligations at once.
  const compliant = [
    "No novelty statement may rest on full-text evidence, since none was acquired.",
    "This obligation must not be closed by full-text reading; only a further bounded metadata screen closes it.",
    "The manuscript may not present any full-text-derived claim as part of this screen.",
  ];
  for (const constraint of compliant) {
    const target = validTarget();
    target.noveltyEvidenceStatus = "provisional_pending_metadata_search";
    target.unresolvedNoveltyObligations = [
      {
        obligationId: "OBL-1",
        limitation: "One provider query timed out, leaving a coverage gap rather than evidence of absence.",
        requiredAction: "Re-run the timed-out bounded metadata query and record every retained identifier.",
        validationStage: "Manuscript Review",
        claimConstraint: constraint,
      },
    ];
    const issues = validateResearchContractLoadBearingFeasibility(target, {
      selectedIdeaId: "idea-1",
      selectedIdeaTitle: "Original idea title",
    });
    assert.ok(
      !issues.includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.obligationMustNotImposeFullTextWork(0)),
      `a prohibition must stay writable: ${constraint} -> ${issues.join(" | ")}`,
    );
  }
});

test("a novelty obligation that actually imposes full-text work is still rejected", () => {
  for (const action of [
    "Acquire the full text of the truncated records and re-assess overlap.",
    "Close this gap by downloading and reading the complete paper for each retained hit.",
    "The paper body must be reviewed before this obligation can be closed.",
  ]) {
    const target = validTarget();
    target.noveltyEvidenceStatus = "provisional_pending_metadata_search";
    target.unresolvedNoveltyObligations = [
      {
        obligationId: "OBL-1",
        limitation: "Four provider pages were truncated at the configured single page.",
        requiredAction: action,
        validationStage: "Manuscript Review",
        claimConstraint: "Keep the novelty wording bounded to what the screen establishes.",
      },
    ];
    const issues = validateResearchContractLoadBearingFeasibility(target, {
      selectedIdeaId: "idea-1",
      selectedIdeaTitle: "Original idea title",
    });
    assert.ok(
      issues.includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.obligationMustNotImposeFullTextWork(0)),
      `imposing full-text work must still be rejected: ${action}`,
    );
  }
});

test("the target-novelty closure retry is bounded and then degrades forward", () => {
  // A real run reached a state where the claim-evidence preflight blocked on two
  // unresolved current-target obligations, re-armed the novelty recheck, and the recheck
  // returned advance while still leaving those obligations unresolved. Neither side
  // counted: the claim-evidence fuse deliberately excludes this route, and the novelty
  // repair counter only advances when novelty is NOT accepted. The pair could therefore
  // re-arm each other without bound. The project rule is one repair, then degrade
  // forward, so the route needs its own counter and a pass once it is spent.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );

  assert.match(
    source,
    /const TARGET_NOVELTY_CLOSURE_RETRY_LIMIT = 1;/,
    "the closure route must carry its own bounded limit",
  );

  // Re-arming the recheck must spend a retry.
  const rearm = source.slice(
    source.indexOf('if (researchTargetAuthorityError!.repairRoute === "target_novelty_recheck")'),
  ).slice(0, 700);
  assert.match(
    rearm,
    /targetNoveltyClosureRetries\s*=\s*\(latestSession\.workflow\.targetNoveltyClosureRetries \?\? 0\) \+ 1/,
    "each re-arm of the recheck must spend one bounded retry",
  );

  // Once spent, the gate must stop blocking rather than block again.
  const gate = source.slice(source.indexOf("claim-evidence generation is blocked while current_target"));
  assert.ok(
    source.includes("allowDegradedTargetNoveltyClosure"),
    "the gate must accept a degraded pass once the retry budget is spent",
  );
  assert.match(
    source.slice(source.indexOf("if (!options.allowDegradedTargetNoveltyClosure) {")).slice(0, 400),
    /claim-evidence generation is blocked while current_target/,
    "the blocking issue must be raised only while the budget remains",
  );
  assert.ok(gate.length > 0, "the closure gate must still exist");

  // Both call sites must consult the counter, or one path stays unbounded.
  const passes = source.split("allowDegradedTargetNoveltyClosure:").length - 1;
  assert.ok(passes >= 2, `every authority call site must pass the degraded flag; found ${passes}`);
});

test("the closure retry counter survives persistence", () => {
  // The workflow state is rebuilt field by field on save, so an unlisted counter is
  // dropped and the bound silently disappears.
  const storage = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "storage.ts"),
    "utf8",
  );
  for (const marker of [
    "targetNoveltyClosureRetries: Math.max(",
    "targetNoveltyClosureRetries: 0,",
    "targetNoveltyClosureRetries: Math.max(0, Number(next.targetNoveltyClosureRetries ?? 0) || 0),",
  ]) {
    assert.ok(storage.includes(marker), `persistence must carry the counter: ${marker}`);
  }
  const types = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "types.ts"), "utf8");
  assert.ok(types.includes("targetNoveltyClosureRetries?: number;"), "the counter must exist on the workflow state");
});

test("every stage carries the cross-rerun budget, not just claim-evidence", () => {
  // The codebase already documented this failure mode for one stage: "each user retry
  // would otherwise spin up another bounded-but-fresh attempt forever". Only
  // claim-evidence had a counter, so any other stage that failed its artifact contract
  // the same way each run could bounce back to the same checkpoint indefinitely, with
  // nothing accumulating. The project rule is one retry per bounce, then a decision.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );

  assert.match(source, /const STAGE_RERUN_FAILURE_LIMIT = 1;/, "the generic budget must exist");
  assert.match(
    source,
    /stageRerunFailures = rounds/,
    "genuine stage failures must be counted per kind across reruns",
  );
  assert.match(
    source,
    /stageRerunFuseTripped = nextRound > STAGE_RERUN_FAILURE_LIMIT/,
    "the fuse must trip once the budget is exceeded",
  );

  // Transient provider errors and upstream-authority gaps must not burn the budget:
  // the first can succeed on a plain retry, the second has its own bounded route.
  const counter = source.slice(source.indexOf("let stageRerunFuseTripped")).slice(0, 700);
  assert.match(counter, /!transientProviderIssue/, "a transient provider error must not spend the budget");
  assert.match(counter, /!missingResearchTargetAuthority/, "an upstream-authority gap has its own fuse");
  assert.match(counter, /!isStopLikeWorkflowError\(failureError\)/, "an operator stop must not spend the budget");

  // At the bound the operator-facing text must stop inviting the identical retry.
  assert.match(source, /Degraded-Artifact Mode Activated/, "the exhausted wording must announce degraded mode");
  assert.match(
    source,
    /operatorFailureMessage/,
    "the guarded message must be what reaches the operator",
  );
  const consumers = source.split("content: operatorFailureMessage,").length - 1;
  assert.ok(consumers >= 1, "the appended message must use the guarded value");
});

test("the per-stage rerun counter survives persistence", () => {
  const storage = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "storage.ts"),
    "utf8",
  );
  assert.match(storage, /function mergeStageRerunFailures/, "a merge helper must exist");
  assert.match(
    storage,
    /if \(count > \(merged\[key\] \?\? 0\)\) merged\[key\] = count;/,
    "merging must keep the larger count so a spent retry is never handed back",
  );
  assert.match(storage, /stageRerunFailures: \{\},/, "a fresh workflow must start with an empty map");
  assert.match(
    storage,
    /stageRerunFailures: mergeStageRerunFailures\(next\.stageRerunFailures, undefined\)/,
    "loading must normalise the map",
  );

  const types = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "types.ts"), "utf8");
  assert.match(types, /stageRerunFailures\?: Record<string, number>;/, "the map must exist on the workflow state");
});

test("a spent stage budget degrades forward instead of halting at the checkpoint", () => {
  // The project rule is one repair and then degraded forward progress. Counting the
  // failures and rewording the prompt was not enough: it left the operator at a
  // checkpoint whose only button re-ran the same failing stage. The engine already owns
  // the forward path, which closes the blocking repair packet, records the gate as
  // continued with the verdict still failed, and advances the stage.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );

  assert.match(source, /const STAGE_RERUN_DEGRADE_ROUTES/, "spent stages must have a forward route table");
  const table = source.slice(source.indexOf("const STAGE_RERUN_DEGRADE_ROUTES")).slice(0, 2400);
  assert.match(table, /research_target_contract: \{/, "the contract stage must have a forward route");
  assert.match(table, /continueStage: "claim_evidence_contract"/, "it must advance rather than stall");

  const bound = source.slice(source.indexOf("const degradeRoute = stageRerunFuseTripped")).slice(0, 1200);
  assert.match(
    bound,
    /queueExhaustedValidationGateDecision\(latestSession\.workflow, \{/,
    "the bound must raise the engine's own continue-with-caveat decision",
  );
  assert.match(bound, /issues: \[reason\]/, "the unresolved reason must travel with the decision");

  // The halt wording must now be the fallback only, for stages with no forward route.
  assert.match(
    source,
    /stageRerunFuseTripped && !degradeRoute && kind !== "claim_evidence_contract"/,
    "the operator-decision wording must apply only when no forward route exists",
  );
});

test("the forward decision carries the failed verdict downstream", () => {
  // Degrading forward must not launder the failure: the engine's continue path records
  // the gate as continued and states that the failed verdict stays failed.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const continueBlock = source.slice(source.indexOf("session.workflow.stage = decision.continueStage;")).slice(0, 900);
  assert.match(
    continueBlock,
    /remains failed and is carried into every downstream API handoff/,
    "continuing must keep the failure attached to downstream handoffs",
  );
  assert.match(
    source,
    /continuedValidationGateIds/,
    "the continued gate must be recorded so the caveat is auditable",
  );
});

test("every degrade route advances the workflow rather than sending it back", () => {
  // A forward route that points at an earlier stage would recreate the loop the budget
  // exists to end, so each continueStage must sit later in the canonical order than the
  // stage whose failure triggers it.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const generated = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "generated", "workflowDefinition.generated.ts"),
    "utf8",
  );
  const orderStart = generated.indexOf("runtimeStageOrder");
  const order = (generated.slice(orderStart, generated.indexOf("]", orderStart)).match(/"[a-z_]+"/g) || [])
    .map((entry) => entry.replace(/"/g, ""));
  assert.ok(order.length > 20, "the canonical stage order must be readable");

  const tableStart = source.indexOf("const STAGE_RERUN_DEGRADE_ROUTES");
  assert.ok(tableStart >= 0, "the degrade route table must exist");
  const table = source.slice(tableStart, source.indexOf("\n};", tableStart));
  const entries = [...table.matchAll(/^ {2}(\w+): \{[^}]*?continueStage: "(\w+)"/gms)];
  assert.ok(entries.length >= 9, `the table must cover the review stages that can degrade; found ${entries.length}`);

  const validGates = new Set([
    "novelty_context_check", "publication_viability", "data_intake_validation",
    "derivation_review", "computation_review", "evidence_ledger",
    "claim_reconciliation", "manuscript_review", "journal_fit_review",
  ]);
  const gateEntries = [...table.matchAll(/gateId: "(\w+)"/g)].map((m) => m[1]);
  for (const gate of gateEntries) {
    assert.ok(validGates.has(gate), `gate id must be a real validation gate: ${gate}`);
  }

  for (const [, kind, continueStage] of entries) {
    assert.ok(order.includes(continueStage), `${kind} continues to an unknown stage: ${continueStage}`);
  }

  // The two routes whose ordering can be checked directly against the stage list.
  const idx = (stage) => order.indexOf(stage);
  const byKind = Object.fromEntries(entries.map(([, kind, stage]) => [kind, stage]));
  assert.ok(
    idx(byKind.research_target_contract) > idx("idea_selected"),
    "the contract stage must continue forward of idea selection",
  );
  assert.ok(
    idx(byKind.derivation_review) > idx("derivation_review"),
    "derivation review must continue past itself",
  );
  assert.ok(
    idx(byKind.computation_review) > idx("computation_review"),
    "computation review must continue past itself",
  );
});

test("stages whose product is the sole downstream input are deliberately absent", () => {
  // Continuing without a source digest, a literature pool, or an idea board would hand
  // later stages nothing to work from, so halting is the honest behaviour there and the
  // omission must stay documented rather than look like an oversight.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const tableStart = source.indexOf("const STAGE_RERUN_DEGRADE_ROUTES");
  const table = source.slice(tableStart, source.indexOf("\n};", tableStart));
  for (const kind of [
    "topic", "literature", "idea_generation", "manuscript_draft", "export", "final_report",
    "claim_evidence_contract", "data_need_check", "data_contract",
    "data_auto_acquisition", "data_intake_validation", "calculation_need_check",
  ]) {
    assert.ok(
      !new RegExp(`^ {2}${kind}: \\{`, "m").test(table),
      `${kind} must not degrade forward; its product is what the next stage consumes`,
    );
  }
  assert.match(table, /Deliberately absent/, "the omissions must be documented in place");
});

test("a concise contract project title does not void the committed selection", () => {
  // The contract schema asks for a concise project title, and the CEC path hands the
  // preflight an idea whose title has been replaced by that projectTitle. Comparing
  // titles literally therefore rejected every schema-compliant contract with the
  // misleading message that no committed selection exists. Identity is the id; title
  // consistency against the ORIGINAL idea is enforced inside
  // getCommittedFinalSelectionIdea.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const gate = source.slice(
    source.indexOf("const committedSelection = getCommittedFinalSelectionIdea(session.workflow);"),
  ).slice(0, 900);
  assert.match(
    gate,
    /!committedSelection \|\| committedSelection\.id !== selectedIdea\.id/,
    "the gate must compare identity by id",
  );
  assert.ok(
    !/committedSelection\.title !== selectedIdea\.title/.test(gate),
    "the gate must not compare the possibly-overridden title literally",
  );
});


test("a spent authority stage gets the degraded-artifact directive, not a blind retry", () => {
  // Charter 6.3: an authority-producing stage whose artifact is the next stage's
  // required input cannot be skipped and cannot loop. Past its retry budget, every
  // model call for that kind carries the degraded-artifact directive so the API
  // returns a schema-valid blocked/limited minimal artifact through the stage's own
  // contract, and the workflow moves forward carrying the problem visibly.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );

  assert.match(
    source,
    /const STAGE_RERUN_DEGRADED_ARTIFACT_ATTEMPT_LIMIT = 1;/,
    "exactly one degraded attempt is budgeted",
  );
  assert.match(
    source,
    /function buildDegradedArtifactDirective\(/,
    "the degraded-artifact directive builder must exist",
  );
  assert.match(
    source,
    /do not fabricate data, evidence, results, or passing verdicts/,
    "the directive must forbid fabrication",
  );

  // Wiring: the single audit-options construction point arms the directive only for
  // a kind past its budget with no caveated-forward route, and only from a run that
  // is still burning its budget (a completed run's kind is a stale marker).
  const wiring = source.slice(source.indexOf('const activeRunKind = session.workflow.generationRun?.status !== "completed"')).slice(0, 2200);
  assert.match(
    wiring,
    /spentStageRerunRounds > STAGE_RERUN_FAILURE_LIMIT/,
    "the directive arms only past the retry budget",
  );
  assert.match(
    wiring,
    /!STAGE_RERUN_DEGRADE_ROUTES\[activeRunKind\]/,
    "review kinds with a caveated-forward route must not get the directive",
  );
  // Two refinements (M10): a kind whose spent budget is an operator decision is never
  // armed, and only the labelled call that actually failed is armed when labels exist.
  assert.match(
    wiring,
    /!STAGE_RERUN_OPERATOR_DECISION_KINDS\.has\(activeRunKind\)/,
    "operator-decision kinds must not get the directive",
  );
  assert.match(
    wiring,
    /stageRerunFailureLabelsAdmitStage\(spentStageRerunStageLabels, stageLabel\)/,
    "the directive arms only the labelled call that failed",
  );
  assert.match(
    wiring,
    /baseOptions\.degradedArtifactDirective = buildDegradedArtifactDirective\(/,
    "the directive must be attached to the audit options",
  );

  // Transport: completeWithTimeout prepends the directive like the canonical repair prompt.
  const transport = source.slice(source.indexOf("auditOptions?.degradedArtifactDirective) {")).slice(0, 500);
  assert.match(
    transport,
    /content: auditOptions\.degradedArtifactDirective/,
    "the directive must be prepended as a system message",
  );
});

test("a failed degraded attempt is reported as an API-capability limit and stops auto", () => {
  // Charter 6.3 terminal fuse: when the API fails the full-strength output AND the
  // single degraded-artifact attempt, looping is pointless. The failure is reported
  // as an API-capability limit and Auto Research stops at the gate.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const branch = source.slice(source.indexOf("const degradedAttemptExhausted =")).slice(0, 2600);
  assert.match(
    branch,
    /spentRerunRounds > STAGE_RERUN_FAILURE_LIMIT \+ STAGE_RERUN_DEGRADED_ARTIFACT_ATTEMPT_LIMIT/,
    "the terminal fuse must include the degraded attempt in its bound",
  );
  assert.match(
    branch,
    /latestSession\.autoResearchEnabled = false;/,
    "auto research must stop when even the degraded artifact failed",
  );
  assert.match(
    branch,
    /Degraded Artifact Also Failed/,
    "the terminal wording must name the degraded failure",
  );
  assert.match(
    branch,
    /Degraded-Artifact Mode Activated/,
    "the first-tier wording must announce degraded mode instead of inviting a blind retry",
  );
});


test("the idea parser accepts the standard artifactJson envelope", () => {
  // Every stage schema commands the API to put the payload inside a top-level
  // artifactJson key, so the idea array extractor must unwrap that envelope.
  // Found live: a schema-compliant board parsed to zero ideas and looped through
  // serialization repair and compact recovery until it was delivered unwrapped.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const nested = source.slice(source.indexOf("const nestedKeys = [")).slice(0, 200);
  assert.match(
    nested,
    /"artifactJson"/,
    "the nested-key list must unwrap the standard workflow envelope",
  );
});


test("each confirmed zero-hit novelty branch gets one bounded API requery", () => {
  // A successful sibling query cannot hide a planned overlap axis that returned zero
  // records from every enabled provider. The API gets exactly one chance to replace
  // only those branches; transport failures remain failures rather than zero hits.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const block = source.slice(source.indexOf("const zeroResultKeywordBranches")).slice(0, 6500);
  assert.match(
    block,
    /collectNoveltyZeroResultQueryBranches\(\s*searchExecution\.queries/,
    "the requery trigger is computed per API-authored keyword branch",
  );
  assert.match(
    block,
    /zeroResultKeywordBranches\.length > 0 && !signal\?\.aborted/,
    "one confirmed empty branch must arm repair even when sibling branches returned records",
  );
  assert.match(block, /Novelty Search Requery/, "the requery is a labelled API call");
  assert.match(block, /parseWidenedNoveltyQueries/, "widened queries are parsed, never locally invented");
  assert.match(block, /catch \{/, "a failed requery must not fail the stage");
  assert.match(source, /noveltyRequery: noveltyRequeryRecord/, "the requery outcome is persisted in the per-idea artifact");
});

test("automatic Novelty retrieval binds every mechanically known coverage gap into validation", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const gapBlock = source.slice(source.indexOf("const mechanicallyRequiredGapsForIdea")).slice(0, 5000);
  for (const marker of [
    "[provider-failure:",
    "[provider-truncation:",
    "[citation-seed-gap:",
    "[keyword-branch-requery:",
  ]) {
    assert.match(gapBlock, new RegExp(marker.replace("[", "\\[")));
  }
  assert.match(source, /\[omitted-record-requery:/);
  assert.match(gapBlock, /requiredUnresolvedSearchGaps\.push\(\.\.\.mechanicallyRequiredGapsForIdea\)/);
  assert.match(
    source,
    /requiredUnresolvedSearchGaps:\s*preparedSearch\?\.requiredUnresolvedSearchGaps \?\? \[\]/,
    "the exact engine markers must reach the automatic artifact validator",
  );
  assert.match(
    source,
    /target-specific recommendation cannot advance while mechanically required blocking retrieval gaps remain/,
    "a failed or unfulfilled target-specific retrieval obligation must close the advance route",
  );
  assert.match(source, /classifyNoveltyRetrievalGaps\(options\)\.preventsTargetAdvance/,
    "the validator must classify trusted engine gaps rather than block every coverage warning");
  assert.match(source, /const classification = classifyNoveltyRetrievalGaps\(input\)/,
    "the prompt must use the same classification authority as the validator");
  assert.match(source, /buildNoveltyRetrievalGapVerdictPrompt\(\{\s*targetNoveltyRecheck/,
    "the shared classification prompt must be wired into the actual Novelty call");
});

test("idea prompts price expected outcomes and demand a rejection argument", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  assert.match(
    source,
    /risks field must END with an explicit expected-outcome appraisal/,
    "idea generation must demand the expected-outcome appraisal",
  );
  assert.match(
    source,
    /Price expected outcomes into researchValue/,
    "scoring must price confirmatory outcomes lower",
  );
  assert.match(
    source,
    /strongestRejectionArgument/,
    "the Idea Report must carry a referee-grade rejection argument per ranked entry",
  );
});

test("the selection contract limits companion sections to one removal-safe lossless section", () => {
  // A companion is a non-central section only when deletion leaves the complete target
  // unchanged and its own novelty risk/obligation authority survives byte-for-byte.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  assert.match(source, /companionSections may contain at most one/, "the prompt must state the one-companion ceiling");
  assert.match(source, /must pass every removal-test dimension/, "all removal-test dimensions are mechanical gates");
  assert.match(source, /must preserve riskAdvisories exactly/, "companion novelty risks must remain lossless");
  assert.match(source, /cannot reuse a central constituent/, "a companion cannot also be central");
});

test("prose-math tripwire flags escaped-prose mathematics and spares correct typesetting", async () => {
  const { collectProseMathLatexPresentationIssues, stripLatexNonProseContexts } = await import(
    "../src/services/orchestrator.js"
  );
  const escaped = String.raw`\documentclass{article}\begin{document}
The relation T(r\_h; mu) and derivatives dT/dr\_h and d2T/dr\_h2 with a = 0.2219 GeV\textasciicircum{}2.
\end{document}`;
  const issues = collectProseMathLatexPresentationIssues(escaped);
  assert.equal(issues.length, 1, "escaped-prose math above threshold must be flagged");
  assert.match(issues[0], /escaped prose instead of math mode/, "issue names the defect");
  assert.match(issues[0], /math mode/, "issue instructs the repair direction");

  const correct = String.raw`\documentclass{article}\begin{document}
The relation \(T(z_h;\mu)\) with \(dT/dz_h = 0\) and inline $z_h^3 e^{-3A}$ and
\begin{equation} \phi'(z)^2 = 6(A'^2 - A'' - 2A'/z) \ge 0 \end{equation}
File \nolinkurl{source_formula_ledger.json} and field \texttt{load_bearing_status} stay literal.
One incidental token data\_prep sits below threshold.
\end{document}`;
  assert.deepEqual(
    collectProseMathLatexPresentationIssues(correct),
    [],
    "correct math mode, verbatim identifiers, and sub-threshold residue must pass",
  );

  const stripped = stripLatexNonProseContexts(correct);
  assert.ok(!stripped.includes("source_formula_ledger"), "nolinkurl content is exempt");
  assert.ok(!stripped.includes("z_h^3"), "dollar math is exempt");
});

test("prose-math tripwire is wired into the shared LaTeX fidelity gate and the LaTeX-only rule warns against escape residue", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const gate = source.slice(source.indexOf("const collectLatexFidelityIssues")).slice(0, 1200);
  assert.match(
    gate,
    /collectProseMathLatexPresentationIssues\(candidateLatex\)/,
    "the shared fidelity gate must run the prose-math tripwire on every Phase-2 LaTeX artifact",
  );
  assert.match(
    source,
    /never as escaped prose such as/,
    "the LaTeX-only artifact rule must warn Phase-2 authors against escape-residue math up front",
  );
});

test("explicit-mathematical-output rule is enforced symmetrically in Derivation Execution and Derivation Review prompts", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const occurrences = source.split("EXPLICIT MATHEMATICAL OUTPUT PER STEP").length - 1;
  assert.equal(occurrences, 2, "the rule must appear in both the execution prompt and the review prompt");
  const reviewIdx = source.indexOf("- EXPLICIT MATHEMATICAL OUTPUT PER STEP: every plan step that declares a mathematical output must exhibit");
  assert.ok(reviewIdx > 0, "review-side rule present");
  const reviewSlice = source.slice(reviewIdx, reviewIdx + 1200);
  assert.match(reviewSlice, /asserted_unproven/, "review rule binds to the loadBearingStepAudit vocabulary");
  assert.match(reviewSlice, /repairRoute=derivation_execution/, "review rule routes to the owning stage");
  assert.match(reviewSlice, /Source-published equations adopted as premises are exempt/, "source premises stay exempt");
  const execIdx = source.indexOf("- EXPLICIT MATHEMATICAL OUTPUT PER STEP: every plan step that declares a mathematical output must write");
  assert.ok(execIdx > 0, "execution-side rule present");
});

test("source-delta verification rule guards completion/extension claims in both contract prompts", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const defIdx = source.indexOf("SOURCE-DELTA VERIFICATION AGAINST THE FULL SOURCE");
  assert.ok(defIdx > 0, "target-definition prompt carries the verification rule");
  const defSlice = source.slice(defIdx, defIdx + 1100);
  assert.match(defSlice, /complete original source package/, "verification is against the full source, not digest/ledger");
  assert.match(defSlice, /independent reproduction, quantification, or extension/, "published source results force honest repositioning");
  assert.match(defSlice, /materially false contract premise/, "misrepresenting source content is a blocking defect");
  assert.match(
    source,
    /Do not contract a completion\/extension claim whose premise about the source's content has not been verified/,
    "completion prompt anchors the same obligation at claim-graph time",
  );
});

test("LaTeX-phase local fallback renders compliant LaTeX and replaces both hard-stop throws", async () => {
  const { renderWorkflowLatexLocalFallback, collectProseMathLatexPresentationIssues } = await import(
    "../src/services/orchestrator.js"
  );
  const artifact = {
    status: "passed",
    summary: "Endpoint at (T_CEP, mu_CEP) with dT/dz_h = 0 and phi'^2 >= 0; parameters a = 0.2219 GeV^2.",
    checks: [{ id: "CHK-1", label: "reduction gate", evidence: "residual 0 in reduction_check.json" }],
    entries: ["spinodal_table.csv carries E3", "half_ulp box for claim C3"],
  };
  const tex = renderWorkflowLatexLocalFallback(artifact, "Computation Review");
  assert.ok(tex.includes("\\section*{Computation Review}"), "stage title present");
  assert.ok(tex.includes("local transport fallback"), "fallback provenance notice present");
  assert.ok(tex.includes("\\begin{document}") && tex.includes("\\end{document}"), "complete document");
  assert.deepEqual(
    collectProseMathLatexPresentationIssues(tex),
    [],
    "the fallback renderer must satisfy the same prose-math tripwire as API documents",
  );

  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  assert.ok(
    !source.includes("did not return a usable LaTeX artifact for"),
    "the no-usable-LaTeX hard stop must be replaced by the local fallback",
  );
  assert.ok(
    !source.includes("that remained mechanically unfaithful after one API repair:"),
    "the unfaithful-after-repair hard stop must be replaced by the local fallback",
  );
  const fallbackCalls = source.split("renderWorkflowLatexLocalFallback(artifactJson, stageLabel)").length - 1;
  assert.ok(fallbackCalls >= 2, "both failure branches route to the local fallback");
  assert.match(source, /latexRenderedByLocalFallback/, "fallback provenance recorded in the binding record");
});

test("mechanical validation errors carry self-healing detail (legal values, shapes, expected sha)", () => {
  const prep = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "programDataPreparation.ts"),
    "utf8",
  );
  assert.match(prep, /expected \$\{expectedSha256\}/, "sha mismatch reports the expected value");
  assert.match(prep, /not one from an earlier run/, "unknown artifactId points at the current catalog");
  assert.match(prep, /exact shape \{"obligation"/, "obligation entries show the expected shape");
  const orch = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  assert.match(orch, /expected shape \{"criterionId"/, "contractCriteriaAudit error shows the expected shape");
});

test("charter-10 hard fork: manuscript drafting requires a confirmed Evidence Synthesis verdict", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const entry = source.slice(source.indexOf("private async generateApiManuscriptDraftPayload")).slice(0, 3000);
  assert.match(entry, /ready_for_manuscript_draft/, "precondition checks the claim-decision status");
  assert.match(entry, /minimumPublishableProjectStatus/, "precondition checks the minimum publishable verdict");
  assert.match(entry, /internal Final Report route/, "failure message names the honest closing route");
});

test("three-value review verdict: passed_with_advisories is legal, structured, and carried to Final Report", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  assert.ok(
    (source.match(/passed_with_advisories/g) ?? []).length >= 4,
    "the new status appears in pre-validation, normalization, prompt schema, and cross-field checks",
  );
  const crossField = source.slice(source.indexOf("function collectManuscriptReviewCrossFieldIssues")).slice(0, 4200);
  assert.match(crossField, /passed_clean or passed_with_advisories/, "allowedToProceed accepts both passing statuses");
  assert.match(crossField, /requires a non-empty advisories array/, "advisories are mandatory for the middle verdict");
  assert.match(crossField, /exact shape \{"id": "ADV-/, "advisory shape error is self-healing");
  assert.match(source, /Manuscript Review advisory \$\{advisory\.id\}/, "accepted advisories enter the carried-caveat channel");
});

test("repair receipt mechanical echo fields are engine-injected, not API-transcribed", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const normalize = source.slice(source.indexOf("function normalizeCanonicalRepairReceipt")).slice(0, 8200);
  assert.match(normalize, /repairId: packet\.repairId/, "repair ID comes from the packet authority");
  assert.match(normalize, /reviewedPacketSha256: packet\.packetSha256/, "packet hash comes from the packet authority");
  assert.match(normalize, /packet\.verdictArtifacts\s*\n?\s*\.map/, "verdict hashes come from the packet authority");
  assert.ok(!normalize.includes("Repair Receipt repairId mismatch"), "the transcription-mismatch throw is gone");
  assert.ok(!normalize.includes("omitted") || !normalize.includes("verdict artifact hash"), "the omitted-hash throw is gone");
  assert.match(normalize, /beforeSha256: ""/, "API hashes remain informational until engine acceptance");
  assert.match(source, /evidence\.beforeSha256 = before\.payloadSha256/, "engine computes the declared pre-repair payload hash");
  assert.match(source, /evidence\.afterSha256 = after\.payloadSha256/, "engine hashes actual accepted payloads, never the response or receipt");
});

test("schema single-source pattern: the Manuscript Review status enum has exactly one definition", async () => {
  const { MANUSCRIPT_REVIEW_STATUS_VALUES } = await import("../src/services/orchestrator.js");
  assert.deepEqual(
    [...MANUSCRIPT_REVIEW_STATUS_VALUES],
    ["passed_clean", "passed_with_advisories", "passed_with_minor_issues", "needs_revision"],
  );
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const literalRepeats = source.match(/"passed_clean", "passed_with_advisories", "passed_with_minor_issues", "needs_revision"/g) ?? [];
  assert.equal(literalRepeats.length, 0, "orchestrator carries no enum literal; the constant lives in types.ts");
  const types = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "types.ts"), "utf8");
  const typeRepeats = types.match(/"passed_clean", "passed_with_advisories", "passed_with_minor_issues", "needs_revision"/g) ?? [];
  assert.equal(typeRepeats.length, 1, "types.ts holds the single enum literal and derives the type from it");
  assert.ok(
    (source.match(/MANUSCRIPT_REVIEW_STATUS_VALUES/g) ?? []).length >= 4,
    "pre-validator, normalizer, and prompt schema all reference the constant",
  );
});

test("direction-neutral outcome: centralClaimOutcome is validated and persisted", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  assert.match(source, /supported \| validated_negative \| inconclusive/, "prompt schema declares the trichotomy");
  assert.match(source, /DIRECTION-NEUTRAL VERDICTS/, "the direction-neutral rule is in the synthesis prompt");
  assert.match(source, /centralClaimOutcome has unsupported value/, "invalid values fail with a self-healing message");
  const types = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "types.ts"), "utf8");
  assert.match(types, /centralClaimOutcome\?: "supported" \| "validated_negative" \| "inconclusive"/, "artifact type carries the field");
});

test("local-first report LaTeX switch renders locally and skips the API phase", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const idx = source.indexOf('process.env.AP_LOCAL_REPORT_LATEX === "1"');
  assert.ok(idx > 0, "switch exists");
  // Window widened for the table-default branch (pre-check, renderer choice) that now
  // precedes the local-first binding; the return itself is pinned against the API phase below.
  const block = source.slice(idx, idx + 6000);
  // The local-first branch renders with the route-aware provenance banner ("local_first");
  // the API-fallback branches keep the two-argument call and its legacy banner.
  assert.match(block, /renderWorkflowLatexLocalFallback\(artifactJson, stageLabel(?:, "local_first")?\)/, "uses the deterministic renderer");
  assert.match(block, /latexLocalFirst: true/, "binding records local-first provenance");
  // The local-first return is pinned against the API phase start rather than a fixed
  // window, so the binding record may gain provenance fields (evidence hash, accepted-artifact
  // reuse) without the return drifting past a byte budget.
  const localReturnIndex = source.indexOf("return JSON.stringify({ artifactJson, pdfLatex: localPdfLatex })", idx);
  const apiPhaseIndex = source.indexOf('let latexCompletion = "";', idx);
  assert.ok(localReturnIndex > idx && apiPhaseIndex > localReturnIndex, "returns before any API LaTeX call");
});

test("intrinsically visual results carry an explicit figure obligation in planning prompts", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  assert.match(source, /MANUSCRIPT-FACING FIGURES: when a contracted result is intrinsically visual/, "programming-plan prompt carries the rule");
  assert.match(source, /coverage gap, not a style choice/, "tabular-only without justification is named a gap");
  assert.match(source, /the preview names the manuscript-facing figure obligation explicitly/, "contract programNeedPreview anchors the obligation early");
});

test("mechanical receipt rejections are fed back to the API once before failing the route", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const idx = source.indexOf("private async ensureCanonicalRepairReceipt(");
  assert.ok(idx > 0, "receipt helper exists");
  const block = source.slice(idx, idx + 6000);
  assert.match(block, /lastReceiptRejection/, "rejection reason is captured");
  assert.match(block, /Previous Repair Receipt attempt was rejected mechanically:/, "rejection text reaches the retry prompt");
  assert.match(block, /for \(let receiptAttempt = 1; !receipt; receiptAttempt\+\+\)/, "retry loop is bounded by attempts");
  assert.match(block, /receiptAttempt >= 2/, "second failure still fails the route instead of looping");
});

test("journal target class is a single-source enum enforced at contract validation", () => {
  const typesSource = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "types.ts"), "utf8");
  assert.match(typesSource, /RESEARCH_JOURNAL_TARGET_CLASS_VALUES = \["flagship_article", "specialized_article", "note_comment"\] as const/, "enum single source lives in types.ts");
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"), "utf8");
  assert.match(source, /requireEnum\("journalTargetClass", RESEARCH_JOURNAL_TARGET_CLASS_VALUES\)/, "contract validator enforces membership");
  assert.match(source, /requireText\("journalTargetClassRationale"\)/, "rationale is required");
  assert.match(source, /TARGET-CLASS DECLARATION \(mechanical enum, audited downstream\)/, "contract prompt states the class consequences");
  assert.match(source, /TARGET-CLASS AUDIT: when the Research Contract declares journalTargetClass/, "Manuscript Review audits the declared class");
  assert.match(source, /Venue-routing reality check \(terminal honesty/, "Journal-Fit states the routing reality");
});

test("ideation builds capability-question intersections under a board quota", () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"), "utf8");
  assert.match(source, /CAPABILITY-QUESTION INTERSECTION \(structure the board this way\)/, "three-step ideation structure present");
  assert.match(source, /BOARD COMPOSITION QUOTA \(mechanical, per board\)/, "board quota present");
  assert.match(source, /COUNTABLE significance anchors \(state the counts in each comment\)/, "countable researchValue anchors present");
  assert.match(source, /SYNTHESIS PREFERENCE: when the board contains both an audit\/verification-class candidate/, "selection synthesis preference present");
});

test("routed external-data dependencies do not trip the blocked fuse when acquisition is On", () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"), "utf8");
  const idx = source.indexOf("function deriveIdeaLoadBearingVerdictFloor(");
  assert.ok(idx > 0, "floor function exists");
  const block = source.slice(idx, idx + 2600);
  assert.match(block, /options\.externalDataAcquisitionEnabled === true/, "switch-aware routing check");
  assert.match(block, /dependency\.authorityStatus === "requires_external_data"/, "only external-data status is exempted");
  assert.match(block, /compactWhitespace\(dependency\.evidenceRoute \?\? ""\)/, "a concrete evidence route is required to count as routed");
  assert.match(source, /externalDataAcquisitionEnabled: session\.externalDataAcquisitionEnabled === true/, "engine callers pass the session switch");
});

test("ideation capability descriptor carries the mechanical python inventory", () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"), "utf8");
  assert.match(source, /resolveIdeationPythonPackagesLine/, "inventory resolver exists");
  assert.match(source, /Installed Python distributions available to generated code \(mechanical inventory/, "descriptor line is mechanical");
  assert.match(source, /pythonPackagesLine \? \[pythonPackagesLine\] : \[\]/, "descriptor inserts the line only when available");
  assert.match(source, /ideationPythonPackagesLine,/, "ideation callers pass the resolved line");
});

test("supplemental round runs the claim-escalation scan in manual and auto modes", () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"), "utf8");
  assert.match(source, /CLAIM-ESCALATION scan \(PASS only, same bounded list\)/, "review prompt asks the escalation question");
  const idx = source.indexOf("Manual and auto runs both get the one-shot supplemental round");
  assert.ok(idx > 0, "auto-only gate removed with recorded reason");
  const block = source.slice(idx, idx + 700);
  assert.match(block, /supplementalComputations\.length &&/, "loop still keyed to review-listed additions");
  assert.doesNotMatch(block, /autoResearchEnabled &&/, "no auto-only precondition remains");
});

test("an unrecognized reply at the idea board checkpoint holds instead of discarding the board", async () => {
  // A single stray marker submitted by an IME used to reach the block's unguarded fallback,
  // which regenerated the whole board: it discarded an accepted five-idea board and its
  // already-written report, reset the rejection list, and spent a fresh generation run,
  // while retaining nothing about what the operator typed. Unrecognized input must be inert.
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "checkpoint-input-hold-"));
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
    async saveSession(session: ResearchSession) {
      return session;
    },
    appendMessage() {},
    logMessageActivity() {},
    retitleFromFirstUserMessage() {},
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  let startedKind = "";
  (
    service as unknown as {
      startBackgroundWorkflowGenerationRun(
        session: ResearchSession,
        models: unknown[],
        kind: string,
      ): Promise<ResearchSession>;
    }
  ).startBackgroundWorkflowGenerationRun = async (session, _models, kind) => {
    startedKind = kind;
    return session;
  };
  try {
    const session = sessionFixture(root);
    session.workflow.stage = "idea_generation_confirmation";
    // A rejection recorded by the operator; the old fallback cleared this on its way out.
    session.workflow.rejectedIdeaIds = ["idea-rejected-earlier"];
    const ideaIdsBefore = session.workflow.ideas.map((idea) => idea.id);

    // U+00B7 MIDDLE DOT: content-free, and outside the existing stray-marker rescue list.
    await service.advanceResearchWorkflow(session, [{ id: "chair" } as never], "\u00B7", "chair");
    assert.equal(startedKind, "");
    assert.equal(session.workflow.stage, "idea_generation_confirmation");
    assert.deepEqual(session.workflow.ideas.map((idea) => idea.id), ideaIdsBefore);
    assert.deepEqual(session.workflow.rejectedIdeaIds, ["idea-rejected-earlier"]);

    // Substantive text that matches no control input holds on the same terms.
    await service.advanceResearchWorkflow(
      session,
      [{ id: "chair" } as never],
      "these all look too similar to each other",
      "chair",
    );
    assert.equal(startedKind, "");
    assert.equal(session.workflow.stage, "idea_generation_confirmation");
    assert.deepEqual(session.workflow.ideas.map((idea) => idea.id), ideaIdsBefore);
    assert.deepEqual(session.workflow.rejectedIdeaIds, ["idea-rejected-earlier"]);

    // The recognized control still advances: the hold must not cost the checkpoint its job.
    await service.advanceResearchWorkflow(session, [{ id: "chair" } as never], "continue", "chair");
    assert.equal(startedKind, "idea_check");
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("a document travelling in the machine phase is reported, including when it is truncated", async () => {
  // The split transport says the machine artifact and the rendered document travel in
  // separate calls, and the phase-1 instruction names the presentation keys that must not
  // appear. A phase-1 response carrying both was accepted and rendered normally, which
  // trains a caller to keep a shape that a stricter stage will later reject. This reports.
  const { collectMachinePhaseDocumentTransportIssues } = await import(
    "../src/services/orchestrator.js"
  );

  const clean = collectMachinePhaseDocumentTransportIssues(
    JSON.stringify({ artifactJson: { status: "ok", summary: "no document here" } }),
    { status: "ok", summary: "no document here" },
  );
  assert.deepEqual(clean, []);

  // A complete document in one value.
  const complete = collectMachinePhaseDocumentTransportIssues(
    "irrelevant",
    { status: "ok", pdfLatex: "\\documentclass{article}\\begin{document}body\\end{document}" },
  );
  assert.equal(complete.length, 1);
  assert.match(complete[0], /complete document opening in 1 field/);
  assert.match(complete[0], /pdfLatex/);

  // The case the fix exists for: the response spent its budget authoring a document and was
  // cut off, so there is no terminal anchor to key on. Requiring one would miss exactly the
  // run that motivated this check.
  const truncated = collectMachinePhaseDocumentTransportIssues(
    "irrelevant",
    { status: "ok", pdfLatex: "\\documentclass{article}\\begin{document}body that ran on and" },
  );
  assert.equal(truncated.length, 1);
  assert.match(truncated[0], /complete document opening in 1 field/);

  // A nested value is reported with its path: the top-level presentation filter does not
  // reach these, so a nested document really does travel through to the next phase.
  const nested = collectMachinePhaseDocumentTransportIssues(
    "irrelevant",
    { sections: [{ reportLatex: "\\documentclass{article}\\begin{document}x\\end{document}" }] },
  );
  assert.equal(nested.length, 1);
  assert.match(nested[0], /sections\[0\]\.reportLatex/);

  // Anchors split across fields are a transport-level observation, not a field defect, and
  // must not be reported as the same fact: each field here legitimately quotes one anchor.
  const spanned = collectMachinePhaseDocumentTransportIssues(
    JSON.stringify({
      artifactJson: {
        note: "the source preamble uses \\documentclass{article}",
        excerpt: "\\begin{document} quoted opening",
      },
    }),
    {
      note: "the source preamble uses \\documentclass{article}",
      excerpt: "\\begin{document} quoted opening",
    },
  );
  assert.equal(spanned.length, 1);
  assert.match(spanned[0], /no single artifact value holds/);

  // An exhausted walk must never read as a clean one.
  const wide: Record<string, unknown> = {};
  for (let index = 0; index < 5000; index += 1) {
    wide[`field${index}`] = `value ${index}`;
  }
  const exhausted = collectMachinePhaseDocumentTransportIssues("irrelevant", wide);
  assert.ok(exhausted.some((issue) => /was not fully inspected/.test(issue)));
});

test("a planner that cannot emit an access envelope is handed back, not asked twelve times", async () => {
  // A completeness-repair call inherited forced artifact access, so it entered the planner
  // round loop while the instruction in front of the model asked for a corrected artifact.
  // Every unparsable answer rebuilt the prompt and continued without throwing, so the same
  // request went out repeatedly, the progress heartbeat was refreshed each round, and the
  // run ended in a wall-clock timeout instead of a counted stage failure the fuse could act
  // on. Two things are pinned here: the repair call no longer forces planning, and the
  // planner loop stops after a bounded run of consecutive protocol failures.
  const source = await fs.promises.readFile(
    new URL("../src/services/orchestrator.ts", import.meta.url),
    "utf8",
  );

  // The end anchor also appears earlier as a function declaration, so the search for it
  // starts from the repair block rather than from the top of the file.
  const repairStart = source.indexOf("OUTPUT PHASE 1 API ARTIFACT COMPLETENESS REPAIR.");
  const repairCall = source.slice(
    repairStart,
    source.indexOf("collectMachinePhaseDocumentTransportIssues(", repairStart),
  );
  assert.ok(repairCall.length > 0, "the completeness repair call was not found");
  assert.match(
    repairCall,
    /forceArtifactAccess:\s*false/,
    "the completeness repair must not force a planning conversation",
  );

  assert.match(source, /const MAX_ARTIFACT_ACCESS_PROTOCOL_FAILURES = \d+;/);
  const loopStart = source.indexOf("let round = firstRound;");
  assert.ok(loopStart > 0, "the planner round loop was not found");
  const loopBody = source.slice(loopStart, loopStart + 5000);
  const failureIncrement = loopBody.indexOf("consecutiveProtocolFailures += 1;");
  const failureLimitCheck = loopBody.indexOf(
    "if (consecutiveProtocolFailures >= MAX_ARTIFACT_ACCESS_PROTOCOL_FAILURES)",
    failureIncrement,
  );
  const failureBreak = loopBody.indexOf("break;", failureLimitCheck);
  assert.ok(failureIncrement >= 0, "an unusable planner answer must consume one failure");
  assert.ok(
    failureLimitCheck > failureIncrement,
    "the protocol-failure limit must be checked after persisting the consumed failure",
  );
  assert.ok(failureBreak > failureLimitCheck, "consecutive unusable planner answers must break the loop");
  assert.match(
    loopBody,
    /consecutiveProtocolFailures = 0;/,
    "the bound must be strictly consecutive, so one usable envelope resets it",
  );
  // The counter has to be declared outside the loop or it resets every round and never trips.
  const prepareStart = source.indexOf("export async function prepareArtifactAccessContext(");
  const beforeLoop = source.slice(prepareStart, loopStart);
  assert.match(beforeLoop, /let consecutiveProtocolFailures = 0;/);
});

test("canonical Research Target identity covers scientific scope beyond unchanged title and summary", () => {
  const selectionContract = {
    schemaVersion: "autophysicist-idea-selection-v2",
    selectionMode: "composite",
    constituentIdeaIds: ["idea-a", "idea-b"],
    synergyIncrement: "The joint estimand closes the same physical mechanism.",
    loadBearingIntegrationMechanism: "The joint estimand requires both constituent observables on one causal critical path.",
    antiBundlingRationale: "Both observables test one causal hypothesis.",
    consolidatedNoveltyBoundary: "Separate screens do not establish joint-claim novelty.",
  } as ResearchIdeaSelectionContract;
  const original = validTarget();
  const originalSignature = buildResearchTargetNoveltySignature(original, selectionContract);
  const projection = buildResearchTargetScientificIdentityProjection(original, selectionContract);
  assert.equal(projection.schemaVersion, "scientificTargetIdentityProjection_v1");
  assert.equal("constituentIdeaIds" in projection, false);
  const originalScientificHash = buildResearchTargetScientificIdentityHash(original);
  const titleOnly = structuredClone(original);
  titleOnly.projectTitle = "A presentation-only title rewrite";
  assert.equal(buildResearchTargetScientificIdentityHash(titleOnly), originalScientificHash);
  const idOnly = structuredClone(original);
  idOnly.selectedIdeaId = "different-target-binding-id";
  assert.equal(buildResearchTargetScientificIdentityHash(idOnly), originalScientificHash);
  assert.notEqual(
    buildResearchTargetNoveltySignature(idOnly),
    buildResearchTargetNoveltySignature(original),
    "candidate/Target IDs stay outside scientific identity but remain in the Target binding",
  );

  const targetMutations: Array<[string, (record: Record<string, unknown>) => void]> = [
    ["physical system", (record) => { record.physicalSystem = "A different physical system."; }],
    ["regime", (record) => { record.regime = "A different physical regime."; }],
    ["research question", (record) => { record.researchQuestion = "A different falsifiable question."; }],
    ["observable/estimand", (record) => { record.primaryObservableOrEstimand = "A different estimand."; }],
    ["claim boundary", (record) => { record.allowedClaims = ["A materially broader claim."]; }],
    ["deliverable", (record) => { record.mainDeliverable = "A different headline constraint."; }],
    ["minimum publishable scope", (record) => { record.minimalPublishableProject = "A different minimum project."; }],
    ["load-bearing interpretation", (record) => {
      record.loadBearingFeasibilityRationale = "A different indispensable authority route.";
    }],
  ];
  for (const [label, mutate] of targetMutations) {
    const changed = structuredClone(original);
    mutate(changed);
    assert.notEqual(
      buildResearchTargetNoveltySignature(changed, selectionContract),
      originalSignature,
      `${label} must alter the canonical Target signature`,
    );
  }

  for (const [label, mutateContract] of [
    ["constituent set", (contract: ResearchIdeaSelectionContract) => {
      contract.constituentIdeaIds = ["idea-a", "idea-c"];
    }],
    ["integration interpretation", (contract: ResearchIdeaSelectionContract) => {
      contract.loadBearingIntegrationMechanism = "A different load-bearing integration mechanism.";
    }],
  ] as const) {
    const changedContract = structuredClone(selectionContract);
    mutateContract(changedContract);
    assert.notEqual(
      buildResearchTargetNoveltySignature(original, changedContract),
      originalSignature,
      `${label} must alter the canonical Target signature`,
    );
  }

  const sameTitleAndSummaryButChangedClaim = structuredClone(original);
  sameTitleAndSummaryButChangedClaim.allowedClaims = [
    "A new claim boundary while projectTitle and researchQuestion remain byte-identical.",
  ];
  const continuityIssues = validateResearchContractLoadBearingFeasibility(
    sameTitleAndSummaryButChangedClaim,
    {
      selectedIdeaId: "idea-1",
      selectedIdeaTitle: "Original idea title",
      selectionContract,
      priorScientificTargetSignature: originalSignature,
    },
  );
  assert.ok(
    continuityIssues.includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.projectionChangeRequiresRecheck),
  );

  sameTitleAndSummaryButChangedClaim.targetContinuity = "materially_revised_target";
  sameTitleAndSummaryButChangedClaim.noveltyRecheckRequired = true;
  sameTitleAndSummaryButChangedClaim.noveltyEvidenceStatus = "provisional_pending_metadata_search";
  sameTitleAndSummaryButChangedClaim.unresolvedNoveltyObligations = [{
    limitation: "The changed claim boundary has not been screened.",
    requiredAction: "Run a bounded title-and-abstract recheck.",
    validationStage: "Novelty Context Check",
    claimConstraint: "Do not assert the changed boundary before that recheck.",
  }];
  assert.ok(
    !validateResearchContractLoadBearingFeasibility(
      sameTitleAndSummaryButChangedClaim,
      {
        selectedIdeaId: "idea-1",
        selectedIdeaTitle: "Original idea title",
        selectionContract,
        priorScientificTargetSignature: originalSignature,
      },
    ).includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.projectionChangeRequiresRecheck),
  );
});

function strictSingleTargetAuthorityFixture() {
  const session = sessionFixture("unused-workspace");
  attachCommittedSingleSelection(session);
  const selectedIdea = session.workflow.ideas[0];
  const selectionContract = session.workflow.ideaSelectionContract!;
  const noveltyAuthority = {
    upstreamEvidenceLevel: "abstract_metadata_review_complete",
    requiresProvisionalBoundary: true,
    unresolvedEvidenceItems: [] as string[],
    candidateBoardAuthorityVersion: "candidateBoardAuthority_v1:strict-fixture",
    noveltyAuthorityVersion: "noveltyContextAuthority_v1:strict-fixture",
    searchReliability: {
      retrievalManifestStatus: "complete" as const,
      providerFailureCount: 0,
      providerTruncationCount: 0,
      consequenceForNoveltyClaim: "The complete bounded board search has no recorded provider gap.",
    },
    unresolvedSearchGaps: [] as string[],
  };
  const expected = {
    selectedIdeaId: selectedIdea.id,
    selectedIdeaTitle: selectedIdea.title,
    selectionContract,
    selectedIdea,
    noveltyAuthority,
    requireEngineIdentityBinding: true,
  };
  const target = bindResearchTargetIdentityAuthority(validTarget(), expected);
  return { target, expected, selectedIdea, selectionContract, noveltyAuthority };
}

test("v2 single novelty reuse requires exact shared projection equality and an engine receipt", () => {
  const fixture = strictSingleTargetAuthorityFixture();
  assert.deepEqual(
    validateResearchContractLoadBearingFeasibility(fixture.target, fixture.expected),
    [],
  );
  const receipt = fixture.target.candidateNoveltyReuseReceipt as Record<string, unknown>;
  assert.equal(receipt.exactEquality, true);
  assert.equal(
    receipt.candidateIdeaSemanticSignature,
    receipt.targetScientificTargetIdentityHash,
  );

  const titleOnly = { ...validTarget(), projectTitle: "A presentation-only rewritten title" };
  const titleOnlyBound = bindResearchTargetIdentityAuthority(titleOnly, fixture.expected);
  assert.equal(
    titleOnlyBound.scientificTargetIdentityHash,
    fixture.target.scientificTargetIdentityHash,
  );
  assert.deepEqual(
    validateResearchContractLoadBearingFeasibility(titleOnlyBound, fixture.expected),
    [],
  );

  const renamedCandidate = {
    ...fixture.selectedIdea,
    id: "idea-renamed",
    title: "Presentation-only candidate title rewrite",
  };
  assert.equal(
    buildResearchIdeaSemanticSignature(renamedCandidate),
    buildResearchIdeaSemanticSignature(fixture.selectedIdea),
  );

  const scientificMutations: Array<[string, (target: Record<string, unknown>) => void]> = [
    ["physical system", (target) => { target.physicalSystem = "Changed physical system"; }],
    ["regime", (target) => { target.regime = "Changed regime"; }],
    ["research question", (target) => { target.researchQuestion = "Changed question?"; }],
    ["observable", (target) => { target.primaryObservableOrEstimand = "Changed observable"; }],
    ["claim boundary", (target) => { target.allowedClaims = ["Changed central claim"]; }],
    ["deliverable", (target) => { target.mainDeliverable = "Changed central deliverable"; }],
    ["minimum scope", (target) => { target.minimalPublishableProject = "Changed minimum project"; }],
    ["load-bearing interpretation", (target) => {
      target.loadBearingFeasibilityRationale = "Changed load-bearing interpretation";
    }],
  ];
  for (const [label, mutate] of scientificMutations) {
    const changed = validTarget();
    mutate(changed);
    changed.scientificTargetIdentityProjection = buildResearchTargetScientificIdentityProjection(changed);
    const bound = bindResearchTargetIdentityAuthority(changed, fixture.expected);
    const issues = validateResearchContractLoadBearingFeasibility(bound, fixture.expected);
    assert.ok(
      issues.includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.singleTargetNoveltyReuseRequiresExactEquality) ||
        issues.includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.singleTargetProjectionDriftRequiresRecheck),
      `${label} must force target-specific novelty recheck`,
    );
    assert.equal(bound.candidateNoveltyReuseReceipt, undefined);
  }

  const receiptMissing = structuredClone(fixture.target);
  delete receiptMissing.candidateNoveltyReuseReceipt;
  assert.ok(
    validateResearchContractLoadBearingFeasibility(receiptMissing, fixture.expected)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.sameTargetReuseRequiresEngineReceipt),
  );

  const compositeSelection = {
    ...structuredClone(fixture.selectionContract),
    selectionMode: "composite" as const,
    constituentIdeaIds: [fixture.selectedIdea.id, "idea-2"],
    loadBearingIntegrationMechanism: "Both constituents are indispensable to one causal claim.",
  };
  const compositeExpected = {
    ...fixture.expected,
    selectionContract: compositeSelection,
  };
  const compositeTarget = bindResearchTargetIdentityAuthority(validTarget(), compositeExpected);
  assert.equal(compositeTarget.candidateNoveltyReuseReceipt, undefined);
  assert.ok(
    validateResearchContractLoadBearingFeasibility(compositeTarget, compositeExpected)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.compositeTargetRequiresRevisedRecheck),
  );
});

test("single companion survives Target and CEC as non-central supporting authority", () => {
  const fixture = strictSingleTargetAuthorityFixture();
  const companion = {
    ideaId: "companion-1",
    ideaTitle: "Bounded companion section",
    ideaSemanticSignature: "scientificTargetIdentityProjection_v1:companion",
    standaloneRecommendation: "standalone_insufficient" as const,
    synthesisEligibility: "companion_only" as const,
    sectionScope: "One bounded robustness appendix section.",
    scientificPurpose: "Strengthen interpretation without changing the central result.",
    incrementalCost: "One deterministic supporting calculation.",
    costJustification: "The calculation reuses the central pipeline.",
    evidenceAnchorIdentifiers: ["arxiv:2601.00001"],
    riskAdvisories: [],
    prohibitedOverclaims: ["Do not promote the companion to a central claim."],
    unresolvedObligations: [],
    removalTest: {
      centralQuestionUnchanged: true as const,
      primaryObservableUnchanged: true as const,
      centralClaimUnchanged: true as const,
      minimumEvidencePackageUnchanged: true as const,
      journalTargetClassUnchanged: true as const,
      rationale: "Deleting the section leaves every central scientific field unchanged.",
    },
  };
  const selectionWithCompanion: ResearchIdeaSelectionContract = {
    ...structuredClone(fixture.selectionContract),
    companionSections: [companion],
  };
  const companionExpected = {
    ...fixture.expected,
    selectionContract: selectionWithCompanion,
  };
  const targetWithCompanion = bindResearchTargetIdentityAuthority(
    validTarget(),
    companionExpected,
  );
  assert.equal(
    targetWithCompanion.scientificTargetIdentityHash,
    fixture.target.scientificTargetIdentityHash,
    "a removable companion stays outside central scientific identity",
  );
  assert.equal(
    targetWithCompanion.researchTargetSignature,
    fixture.target.researchTargetSignature,
    "a removable companion stays outside the central Target binding",
  );
  assert.deepEqual(
    validateResearchContractLoadBearingFeasibility(targetWithCompanion, companionExpected),
    [],
  );

  const companionBindings = targetWithCompanion.companionSectionBindings as Array<Record<string, unknown>>;
  assert.equal(
    companionBindings[0].researchTargetSignature,
    targetWithCompanion.researchTargetSignature,
  );
  const coverageFidelity = companionBindings[0].coverageFidelity as Record<string, unknown>;
  assert.equal(
    coverageFidelity.noveltyAuthorityVersion,
    fixture.noveltyAuthority.noveltyAuthorityVersion,
  );
  assert.deepEqual(coverageFidelity.searchReliability, fixture.noveltyAuthority.searchReliability);
  assert.deepEqual(coverageFidelity.unresolvedSearchGaps, []);
  assert.deepEqual(coverageFidelity.candidateConstraints, companion);
  const cec = validClaimEvidence();
  cec.candidateNoveltyReuseReceipt = structuredClone(
    targetWithCompanion.candidateNoveltyReuseReceipt,
  );
  cec.companionSectionBindings = structuredClone(companionBindings);
  cec.companionEvidenceBindings = [{
    ideaId: companion.ideaId,
    evidenceRequirementIds: ["E-COMP"],
  }];
  (cec.allowedClaims as Array<Record<string, unknown>>).forEach((claim) => {
    claim.originCompanionIdeaIds = [];
  });
  (cec.evidenceRequirements as Array<Record<string, unknown>>).forEach((evidence) => {
    evidence.originCompanionIdeaIds = [];
  });
  (cec.evidenceRequirements as Array<Record<string, unknown>>).push({
    id: "E-COMP",
    claimIds: [],
    originCompanionIdeaIds: [companion.ideaId],
    kind: "program",
    role: "supporting",
    description: "Bounded companion robustness calculation.",
    status: "required",
    provenance: "Exact companion section binding.",
    validationGate: "The supporting calculation is independently reproduced.",
    nextStage: "Calculation-Need Check",
  });
  const cecExpected = {
    ...expectedClaimAuthority,
    candidateNoveltyReuseReceipt: targetWithCompanion.candidateNoveltyReuseReceipt as never,
    companionSectionBindings: companionBindings as never,
  };
  assert.deepEqual(
    validateResearchClaimEvidenceContractArtifactJson(cec, cecExpected),
    [],
  );

  // Engine-injected echo fields: a receipt whose API transcription lost one space
  // (a pure transcription slip on an engine-held value) is a validator defect as
  // written, and passes once the engine copies the exact authority back in.
  const dropFirstSpace = (value: unknown): boolean => {
    if (typeof value !== "object" || value === null) return false;
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (typeof entry === "string" && entry.includes(" ")) {
        (value as Record<string, unknown>)[key] = entry.replace(" ", "");
        return true;
      }
      if (dropFirstSpace(entry)) return true;
    }
    return false;
  };
  const transcribedReceipt = structuredClone(cec);
  assert.ok(dropFirstSpace(transcribedReceipt.candidateNoveltyReuseReceipt));
  assert.ok(
    validateResearchClaimEvidenceContractArtifactJson(transcribedReceipt, cecExpected)
      .includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.reuseReceiptMustPreserveTargetAuthority),
  );
  const transcribedBindings = structuredClone(cec);
  assert.ok(dropFirstSpace(transcribedBindings.companionSectionBindings));
  assert.ok(
    validateResearchClaimEvidenceContractArtifactJson(transcribedBindings, cecExpected)
      .includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.companionBindingsMustPreserveTargetAuthority),
  );
  for (const transcribed of [transcribedReceipt, transcribedBindings]) {
    const materialized = materializeResearchClaimEvidenceContractArtifactJson(
      transcribed,
      cecExpected,
    );
    assert.deepEqual(materialized.issues, []);
    assert.deepEqual(
      validateResearchClaimEvidenceContractArtifactJson(materialized.artifactJson, cecExpected),
      [],
    );
    assert.deepEqual(
      materialized.artifactJson.candidateNoveltyReuseReceipt,
      cecExpected.candidateNoveltyReuseReceipt,
    );
    assert.deepEqual(
      materialized.artifactJson.companionSectionBindings,
      cecExpected.companionSectionBindings,
    );
    // The API-authored judgment fields are untouched.
    assert.deepEqual(materialized.artifactJson.companionEvidenceBindings, cec.companionEvidenceBindings);
    assert.deepEqual(materialized.artifactJson.allowedClaims, cec.allowedClaims);
    assert.deepEqual(materialized.artifactJson.evidenceRequirements, cec.evidenceRequirements);
  }

  const hiddenCompanionEvidence = structuredClone(cec);
  (hiddenCompanionEvidence.allowedClaims as Array<Record<string, unknown>>)[0]
    .evidenceIds = ["E1", "E-HIDDEN-COMP"];
  (hiddenCompanionEvidence.evidenceRequirements as Array<Record<string, unknown>>).push({
    id: "E-HIDDEN-COMP",
    claimIds: ["C1"],
    originCompanionIdeaIds: [],
    kind: "program",
    role: "load_bearing",
    description: `Hidden load-bearing result from ${companion.ideaId}.`,
    status: "required",
    provenance: `Exact authority ${companion.ideaSemanticSignature}.`,
    validationGate: "The hidden calculation passes.",
    nextStage: "Calculation-Need Check",
  });
  const hiddenIssues = validateResearchClaimEvidenceContractArtifactJson(
    hiddenCompanionEvidence,
    cecExpected,
  );
  assert.ok(
    hiddenIssues.includes(
      RESEARCH_CLAIM_EVIDENCE_MESSAGES.evidenceNamesCompanionWithoutOrigin(2, "companion-1"),
    ),
  );

  const unboundStructuredOrigin = structuredClone(cec);
  (unboundStructuredOrigin.evidenceRequirements as Array<Record<string, unknown>>).push({
    id: "E-UNBOUND-COMP",
    claimIds: [],
    originCompanionIdeaIds: [companion.ideaId],
    kind: "review",
    role: "optional",
    description: "A separately declared bounded appendix check.",
    status: "deferred",
    provenance: "To be produced by independent review.",
    validationGate: "The optional check is reproducible.",
    nextStage: "Evidence Synthesis",
  });
  assert.ok(
    validateResearchClaimEvidenceContractArtifactJson(
      unboundStructuredOrigin,
      cecExpected,
    ).includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.bindingsMustEqualExhaustiveOriginSet("companion-1")),
  );

  const promotedEvidence = structuredClone(cec);
  const supporting = (promotedEvidence.evidenceRequirements as Array<Record<string, unknown>>)
    .find((entry) => entry.id === "E-COMP")!;
  supporting.role = "load_bearing";
  assert.ok(
    validateResearchClaimEvidenceContractArtifactJson(promotedEvidence, cecExpected)
      .includes(RESEARCH_CLAIM_EVIDENCE_MESSAGES.companionEvidenceRoleMustBeSupportingOrOptional("E-COMP")),
  );

  const centralisedTarget = validTarget();
  const graph = centralisedTarget.minimumPublishableDependencyGraph as Record<string, unknown>;
  (graph.nodes as Array<Record<string, unknown>>)[0].description += ` ${companion.ideaId}`;
  centralisedTarget.scientificTargetIdentityProjection =
    buildResearchTargetScientificIdentityProjection(centralisedTarget);
  const centralisedBound = bindResearchTargetIdentityAuthority(
    centralisedTarget,
    companionExpected,
  );
  assert.equal(
    centralisedBound.companionSectionBindings,
    undefined,
    "selection-time companion authority is archived when the central Target identity changes",
  );
  assert.ok(
    validateResearchContractLoadBearingFeasibility(centralisedBound, companionExpected)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.singleTargetProjectionDriftRequiresRecheck),
  );
});

test("every real Artifact-Access provider response refreshes generation progress before local processing", async () => {
  // Session 91798b06-ae60-4f6a-af51-c79ad9c1c5c6 produced several large planner
  // responses while its persisted generation run still looked idle. A pre-request status
  // is not enough: the returned response itself is the durable progress event, and it must
  // reach both the call-local no-progress timer and the owning generation-run heartbeat
  // before checkpoint writes or envelope parsing can consume more wall time.
  const source = await fs.promises.readFile(
    new URL("../src/services/orchestrator.ts", import.meta.url),
    "utf8",
  );
  const loopStart = source.indexOf("let round = firstRound;");
  assert.ok(loopStart > 0, "the Artifact-Access planner loop was not found");
  const loopBody = source.slice(loopStart, loopStart + 4200);
  const responseIndex = loopBody.indexOf(
    "const response = await options.adapter.complete(planningModel, planningMessages, options.signal);",
  );
  const returnedProgressIndex = loopBody.indexOf(
    "API returned the Artifact Store planning response",
  );
  const checkpointIndex = loopBody.indexOf("await writeArtifactAccessCheckpoint", responseIndex);
  const parseIndex = loopBody.indexOf("const parsedEnvelope = parseArtifactAccessEnvelope", responseIndex);
  assert.ok(responseIndex >= 0, "the real planner provider response was not found");
  assert.ok(
    returnedProgressIndex > responseIndex,
    "the returned planner response must refresh progress",
  );
  assert.ok(
    returnedProgressIndex < checkpointIndex && returnedProgressIndex < parseIndex,
    "response progress must be published before checkpoint I/O and envelope parsing",
  );

  // RuntimeAwareNoProgressTimer is the outer-owner lease boundary: durable provider progress
  // renews either an inline request or a generation run before the callback persists the
  // timestamp and expanded total budget. Activity-only text still cannot renew the lease.
  const auditOptionsStart = source.indexOf("private async getWorkflowCompletionAuditOptions(");
  const auditOptionsBody = source.slice(auditOptionsStart, auditOptionsStart + 3200);
  assert.match(
    auditOptionsBody,
    /onProviderProgress:\s*async \(summary, event\)[\s\S]*?isDurableWorkflowProviderProgress\(event\)[\s\S]*?activeRuntime\.touchProgress\(\)[\s\S]*?generationRun\.lastProgressAt = new Date\(runtimeSnapshot\.lastProgressAt\)\.toISOString\(\)[\s\S]*?generationRun\.timeoutSeconds/,
  );
  const timeoutWrapperStart = source.indexOf(
    "const progressAwareAuditOptions: WorkflowCompletionAuditOptions | undefined",
  );
  const timeoutWrapperBody = source.slice(timeoutWrapperStart, timeoutWrapperStart + 1200);
  assert.match(
    timeoutWrapperBody,
    /if \(isDurableWorkflowProviderProgress\(event\)\) \{[\s\S]*?noProgressTimer\.touchProgress\(\);\s*\}/,
    "activity and heartbeat summaries must not reset the provider no-progress timer",
  );
});

test("each direct workflow provider response has an immediate progress publication", async () => {
  const source = await fs.promises.readFile(
    new URL("../src/services/orchestrator.ts", import.meta.url),
    "utf8",
  );
  const directResponseAnchors = [
    "const response = await options.adapter.complete(planningModel, planningMessages, options.signal);",
    "response = await adapter.complete(\n        handoffModel,\n        buildApiContextChunkHandoffPrompt(",
    "response = await adapter.complete(\n          handoffModel,\n          mergePrompt,",
    "response = await adapter.complete(\n          handoffModel,\n          appendWorkflowOutputPhaseInstruction(",
    // Direct call inside the try block (first attempt) and the single planning retry:
    // both are followed by the same immediate progress publication.
    "response = await adapter.complete(model, preparedMessages, controller.signal);\n      }\n",
  ];
  for (const anchor of directResponseAnchors) {
    const responseIndex = source.indexOf(anchor);
    assert.ok(responseIndex >= 0, `provider response anchor was not found: ${anchor}`);
    const followingSource = source.slice(responseIndex + anchor.length, responseIndex + anchor.length + 1400);
    assert.match(
      followingSource,
      /onProviderProgress\?\.\(/,
      `provider response did not publish progress immediately: ${anchor}`,
    );
    assert.match(
      followingSource,
      /kind:\s*"provider_response"/,
      `provider response was not classified as lease-renewing progress: ${anchor}`,
    );
  }
});

test("a same-signature Target rebuild reuses validated target-specific novelty authority without a recheck loop", () => {
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  const applyTargetState = (
    service as unknown as {
      applyResearchTargetContractArtifactState(
        session: ResearchSession,
        selectedIdea: ResearchIdea,
        contractRecord: Record<string, unknown>,
        noveltyAuthority?: {
          targetNoveltyRecheck?: boolean;
          researchTargetSignature?: string;
          postTargetNoveltyAuthority?: {
            targetRecommendation?: string;
            researchTargetSignature?: string;
          };
        },
      ): void;
    }
  ).applyResearchTargetContractArtifactState.bind(service);
  const session = sessionFixture(os.tmpdir());
  const composite = attachCommittedCompositeSelection(session);
  const target = validTarget();
  target.projectTitle = "Materially revised target";
  target.researchQuestion = composite.summary;
  target.targetContinuity = "materially_revised_target";
  target.noveltyRecheckRequired = true;
  const targetSignature = buildResearchTargetNoveltySignature(
    target,
    session.workflow.ideaSelectionContract,
  );
  target.researchTargetSignature = targetSignature;

  applyTargetState(session, composite, target, {
    targetNoveltyRecheck: true,
    researchTargetSignature: targetSignature,
    postTargetNoveltyAuthority: {
      targetRecommendation: "advance",
      researchTargetSignature: targetSignature,
    },
  });
  assert.equal(session.workflow.activeResearchTargetSignature, targetSignature);
  assert.equal(session.workflow.researchTargetNoveltyCheckRequired, false);
  const firstAcceptedArtifactSignature = session.workflow.validationGateTargetSignature;

  target.successCriteria = [
    ...target.successCriteria,
    "A same-target repair adds one stricter error-certified acceptance margin.",
  ];
  applyTargetState(session, composite, target, {
    targetNoveltyRecheck: true,
    researchTargetSignature: targetSignature,
    postTargetNoveltyAuthority: {
      targetRecommendation: "advance",
      researchTargetSignature: targetSignature,
    },
  });
  assert.equal(session.workflow.activeResearchTargetSignature, targetSignature);
  assert.notEqual(
    session.workflow.validationGateTargetSignature,
    firstAcceptedArtifactSignature,
    "the exact artifact checksum must follow an accepted same-scientific-target repair",
  );
  assert.equal(
    session.workflow.validationGateTargetSignature,
    createHash("sha256")
      .update(`${composite.id}\n${JSON.stringify(target)}`)
      .digest("hex"),
  );

  session.workflow.validationGateRepairRounds = { novelty_context_check: 1 };
  const sameTargetNoveltyCaveat =
    "Novelty Context Check did not pass after 1/1 automatic repair round.";
  session.workflow.carriedCaveats = [sameTargetNoveltyCaveat];
  session.workflow.continuedValidationGateIds = ["novelty_context_check"];
  session.workflow.pendingValidationGateDecision = {
    gateId: "novelty_context_check",
    gateLabel: "Novelty Context Check",
    recommendedRoute: "Research Contract",
    continueStage: "claim_evidence_contract",
    summary: "The same Target remains reserve.",
    issues: ["One exact overlap remains."],
    automaticRepairRounds: 1,
    maxAutomaticRepairRounds: 1,
    createdAt: "2026-08-24T00:00:00.000Z",
  };

  applyTargetState(session, composite, target, {
    targetNoveltyRecheck: true,
    researchTargetSignature: targetSignature,
  });
  assert.equal(
    session.workflow.researchTargetNoveltyCheckRequired,
    true,
    "an exact-signature reserve verdict is not reusable passing authority",
  );
  assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 1);
  assert.deepEqual(session.workflow.carriedCaveats, [sameTargetNoveltyCaveat]);
  assert.deepEqual(session.workflow.continuedValidationGateIds, ["novelty_context_check"]);
  assert.ok(session.workflow.pendingValidationGateDecision);

  applyTargetState(session, composite, target, {
    targetNoveltyRecheck: true,
    researchTargetSignature: targetSignature,
    postTargetNoveltyAuthority: {
      targetRecommendation: "advance",
      researchTargetSignature: targetSignature,
    },
  });
  assert.equal(session.workflow.researchTargetNoveltyCheckRequired, false);
  assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 1);

  applyTargetState(session, composite, target, {
    targetNoveltyRecheck: true,
    researchTargetSignature: "researchTargetSignature_v1:different-target",
  });
  assert.equal(
    session.workflow.researchTargetNoveltyCheckRequired,
    true,
    "signature drift must fail closed and schedule a new target-specific recheck",
  );

  const changedTarget = structuredClone(target);
  changedTarget.researchQuestion = "Does a genuinely different observable survive?";
  changedTarget.scientificTargetIdentityProjection =
    buildResearchTargetScientificIdentityProjection(changedTarget);
  changedTarget.researchTargetSignature = buildResearchTargetNoveltySignature(
    changedTarget,
    session.workflow.ideaSelectionContract,
  );
  applyTargetState(session, composite, changedTarget);
  assert.deepEqual(session.workflow.validationGateRepairRounds, {});
  assert.deepEqual(session.workflow.carriedCaveats, []);
  assert.deepEqual(session.workflow.continuedValidationGateIds, []);
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
});

test("a stale same-target checksum self-heals only from an exact accepted dual-artifact binding", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-target-binding-"));
  try {
    const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
    const matchesAcceptedBinding = (
      service as unknown as {
        researchTargetMatchesAcceptedDualArtifactBinding(
          session: ResearchSession,
          targetRecord: Record<string, unknown>,
          expectedIdentity: Record<string, unknown>,
        ): Promise<boolean>;
      }
    ).researchTargetMatchesAcceptedDualArtifactBinding.bind(service);
    const session = sessionFixture(root);
    session.workspacePath = root;
    const composite = attachCommittedCompositeSelection(session);
    const authoredTarget = validTarget();
    authoredTarget.projectTitle = "Materially revised target";
    authoredTarget.selectedIdeaId = composite.id;
    authoredTarget.selectedIdeaTitle = composite.title;
    authoredTarget.researchQuestion = composite.summary;
    authoredTarget.targetContinuity = "materially_revised_target";
    authoredTarget.noveltyRecheckRequired = true;
    authoredTarget.scientificTargetIdentityProjection =
      buildResearchTargetScientificIdentityProjection(authoredTarget);
    const expectedIdentity = {
      selectedIdeaId: composite.id,
      selectedIdeaTitle: composite.title,
      externalDataAcquisition: "off",
      selectionContract: session.workflow.ideaSelectionContract,
      selectedIdea: composite,
    };
    const boundTarget = bindResearchTargetIdentityAuthority(
      authoredTarget,
      expectedIdentity,
    );
    const artifactJsonText = JSON.stringify(authoredTarget, null, 2);
    const artifactJsonSha256 = createHash("sha256")
      .update(artifactJsonText, "utf8")
      .digest("hex");
    const bindingDirectory = path.join(
      root,
      "autophysicist-output",
      session.id,
      "call-inputs",
      "2026-08-31T00-00-00-000Z-research-contract-target-definition-dual-artifact-binding-test",
    );
    await fs.promises.mkdir(bindingDirectory, { recursive: true });
    await fs.promises.writeFile(
      path.join(bindingDirectory, "accepted-artifact-json.json"),
      JSON.stringify({
        schemaVersion: "autophysicist-accepted-artifact-json-v1",
        stage: "Research Contract Target Definition",
        artifactJsonSha256,
        artifactJson: authoredTarget,
      }, null, 2),
      "utf8",
    );
    await fs.promises.writeFile(
      path.join(bindingDirectory, "dual-artifact-binding.json"),
      JSON.stringify({
        schemaVersion: "autophysicist-dual-artifact-binding-v1",
        stage: "Research Contract Target Definition",
        artifactJsonSha256,
      }, null, 2),
      "utf8",
    );

    assert.equal(
      await matchesAcceptedBinding(session, boundTarget, expectedIdentity),
      true,
    );
    const tamperedTarget = structuredClone(boundTarget);
    tamperedTarget.successCriteria = [
      ...(tamperedTarget.successCriteria as string[]),
      "An unbound post-acceptance edit must remain rejected.",
    ];
    assert.equal(
      await matchesAcceptedBinding(session, tamperedTarget, expectedIdentity),
      false,
    );
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("Target acceptance atomically invalidates every CEC-to-Final authority without erasing provenance", () => {
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  const applyTargetState = (
    service as unknown as {
      applyResearchTargetContractArtifactState(
        session: ResearchSession,
        selectedIdea: ResearchIdea,
        contractRecord: Record<string, unknown>,
      ): void;
    }
  ).applyResearchTargetContractArtifactState.bind(service);
  const session = sessionFixture(os.tmpdir());
  attachCommittedSingleSelection(session);
  const selectedIdea = session.workflow.ideas[0];
  const initialTarget = bindResearchTargetIdentityAuthority(validTarget(), {
    selectedIdeaId: selectedIdea.id,
    selectedIdeaTitle: selectedIdea.title,
    selectionContract: session.workflow.ideaSelectionContract,
    selectedIdea,
  });
  applyTargetState(session, selectedIdea, initialTarget);
  const initialSignature = session.workflow.activeResearchTargetSignature;
  const initialAcceptanceId = session.workflow.researchTargetAcceptanceId;
  assert.ok(initialSignature);
  assert.match(initialAcceptanceId ?? "", /^researchTargetAcceptance_v1:/);

  const staleAuthority = {
    downscopeDecisions: [{ id: "stale-downscope" }],
    programPlanStepValidation: [{ stepId: "stale-step" }],
    manuscriptDraftCompileFailedRecoverable: true,
    manuscriptDraftRepairPending: true,
    manuscriptDraftRepairCompleted: true,
    researchTargetRepairContext: "stale target repair context",
    scientificRepairContext: "stale scientific repair context",
    claimEvidenceContract: { id: "stale-cec" },
    claimEvidenceContractPath: "stale-cec.pdf",
    claimEvidenceContractMarkdownPath: "stale-cec.tex",
    claimEvidenceContractJsonPath: "stale-cec.json",
    dataNeedCheck: { id: "stale-data-need" },
    dataNeedCheckPath: "stale-data-need.pdf",
    dataNeedCheckMarkdownPath: "stale-data-need.tex",
    dataNeedCheckJsonPath: "stale-data-need.json",
    dataContractPath: "stale-data-contract.pdf",
    dataContractMarkdownPath: "stale-data-contract.tex",
    dataContractJsonPath: "stale-data-contract.json",
    dataContractCsvPath: "stale-data-contract.csv",
    dataAutoAcquisition: { id: "stale-acquisition" },
    dataAutoAcquisitionPath: "stale-acquisition.pdf",
    dataAutoAcquisitionMarkdownPath: "stale-acquisition.tex",
    dataAutoAcquisitionJsonPath: "stale-acquisition.json",
    dataAutoAcquisitionCsvPaths: ["stale-acquisition.csv"],
    dataAutoAcquisitionRawPaths: ["stale-acquisition.raw"],
    dataAutoAcquisitionFetchManifest: { id: "stale-fetch-manifest" },
    dataAutoAcquisitionFetchManifestPath: "stale-fetch-manifest.json",
    dataAutoAcquisitionAttemptCount: 7,
    dataAutoAcquisitionDowngradeRequired: true,
    dataAutoAcquisitionDowngradeNote: "stale downgrade",
    dataIntakeValidation: { id: "stale-intake" },
    dataIntakeValidationPath: "stale-intake.pdf",
    dataIntakeValidationMarkdownPath: "stale-intake.tex",
    dataIntakeValidationJsonPath: "stale-intake.json",
    dataUploadManifest: { id: "stale-upload" },
    dataUploadManifestPath: "stale-upload.json",
    calculationNeedCheck: { id: "stale-calculation" },
    calculationNeedCheckPath: "stale-calculation.pdf",
    calculationNeedCheckMarkdownPath: "stale-calculation.tex",
    calculationNeedCheckJsonPath: "stale-calculation.json",
    derivationReviewPath: "stale-derivation-review.pdf",
    derivationReviewMarkdownPath: "stale-derivation-review.tex",
    derivationReviewJsonPath: "stale-derivation-review.json",
    derivationAddendumPath: "stale-addendum.pdf",
    derivationAddendumMarkdownPath: "stale-addendum.tex",
    derivationAddendumJsonPath: "stale-addendum.json",
    manuscriptClaimSchema: { id: "stale-claim-schema" },
    paperEvidence: { id: "stale-paper-evidence" },
    plans: [{ id: "stale-plan" }],
    topPlanIds: ["stale-plan"],
    selectedPlanId: "stale-plan",
    planRevisionCount: 9,
    planFeedbackState: "accepted",
    pendingCustomPlan: { id: "stale-custom-plan" },
    pendingCustomPlanText: "stale custom plan",
    planUserFeedbackNotes: ["stale plan note"],
    derivations: [{ id: "stale-derivation" }],
    topDerivationId: "stale-derivation",
    derivationUserFeedbackNotes: ["stale derivation note"],
    derivationRevisionCount: 9,
    derivationRevisionFeedbackCount: 9,
    derivationFeedbackState: "accepted",
    derivationReviewRepairRounds: 9,
    derivationPlanRepairPending: true,
    dataArtifacts: [{ id: "stale-data" }],
    topDataId: "stale-data",
    dataUserFeedbackNotes: ["stale data note"],
    dataRevisionCount: 9,
    dataRevisionFeedbackCount: 9,
    dataFeedbackState: "accepted",
    programPlans: [{ id: "stale-program-plan" }],
    topProgramPlanId: "stale-program-plan",
    programPlanningHandoffPath: "stale-handoff.pdf",
    programPlanningHandoffMarkdownPath: "stale-handoff.tex",
    programPlanningHandoffJsonPath: "stale-handoff.json",
    programPlanPath: "stale-program-plan.pdf",
    programPlanMarkdownPath: "stale-program-plan.tex",
    programPlanJsonPath: "stale-program-plan.json",
    programDataPreparationPath: "stale-preparation.pdf",
    programDataPreparationMarkdownPath: "stale-preparation.tex",
    programDataPreparationJsonPath: "stale-preparation.json",
    programDataBindingManifestPath: "stale-binding.json",
    programGenerationUpstreamRepairRoute: "Data Contract",
    programGenerationUpstreamRepairArtifact: { status: "repair_required" },
    programPlanUserFeedbackNotes: ["stale program-plan note"],
    programPlanRevisionCount: 9,
    programPlanRevisionFeedbackCount: 9,
    programPlanFeedbackState: "accepted",
    programs: [{ id: "stale-program" }],
    programExecutionApprovalRequest: {
      schemaVersion: "autophysicist-program-execution-approval-request-v1",
      status: "awaiting_approval",
      programId: "stale-program",
      packageSha256: "a".repeat(64),
      requestedAt: "2026-08-24T00:00:00.000Z",
    },
    rejectedProgramIds: ["stale-program"],
    topProgramId: "stale-program",
    programUserFeedbackNotes: ["stale program note"],
    programRevisionCount: 9,
    programRevisionFeedbackCount: 9,
    programFeedbackState: "accepted",
    programScoringState: "accepted",
    programExecutionAttemptsTotal: 9,
    programExecutionPlanId: "stale-program-plan",
    papers: [{ id: "stale-paper" }],
    topPaperId: "stale-paper",
    paperUserFeedbackNotes: ["stale paper note"],
    paperRevisionCount: 9,
    paperRevisionFeedbackCount: 9,
    paperFeedbackState: "accepted",
    paperScoringState: "accepted",
    programRun: { id: "stale-program-run" },
    programCheck: { id: "stale-program-check" },
    computationReview: { id: "stale-computation-review" },
    computationReviewPath: "stale-computation-review.pdf",
    computationReviewMarkdownPath: "stale-computation-review.tex",
    computationReviewJsonPath: "stale-computation-review.json",
    evidenceLedger: { id: "stale-ledger" },
    evidenceLedgerPath: "stale-ledger.pdf",
    evidenceLedgerMarkdownPath: "stale-ledger.tex",
    evidenceLedgerJsonPath: "stale-ledger.json",
    claimReconciliation: { id: "stale-reconciliation" },
    claimReconciliationPath: "stale-reconciliation.pdf",
    claimReconciliationMarkdownPath: "stale-reconciliation.tex",
    claimReconciliationJsonPath: "stale-reconciliation.json",
    manuscriptDraftPath: "stale-manuscript.pdf",
    manuscriptDraftMarkdownPath: "stale-manuscript.md",
    manuscriptDraftTexPath: "stale-manuscript.tex",
    manuscriptDraftJsonPath: "stale-manuscript.json",
    manuscriptFigurePaths: ["stale-figure.png"],
    manuscriptFigureDisposition: [{ path: "stale-figure.png" }],
    manuscriptReview: { id: "stale-manuscript-review" },
    manuscriptReviewPath: "stale-manuscript-review.pdf",
    manuscriptReviewMarkdownPath: "stale-manuscript-review.tex",
    manuscriptReviewJsonPath: "stale-manuscript-review.json",
    repairRouter: { id: "stale-router" },
    repairRouterPath: "stale-router.pdf",
    repairRouterMarkdownPath: "stale-router.tex",
    repairRouterJsonPath: "stale-router.json",
    journalFitReview: { id: "stale-journal-fit" },
    journalFitReviewPath: "stale-journal-fit.pdf",
    journalFitReviewMarkdownPath: "stale-journal-fit.tex",
    journalFitReviewJsonPath: "stale-journal-fit.json",
    finalReport: { id: "stale-final" },
    finalReportPath: "stale-final.pdf",
    finalReportMarkdownPath: "stale-final.tex",
    finalReportJsonPath: "stale-final.json",
    paperRun: { id: "stale-paper-run" },
    paperCheck: { id: "stale-paper-check" },
    paperCheckAttemptCount: 9,
    exportGate: { id: "stale-export-gate" },
    exportArtifact: { id: "stale-export" },
  };
  const emptyArrayKeys = [
    "downscopeDecisions",
    "dataAutoAcquisitionCsvPaths",
    "dataAutoAcquisitionRawPaths",
    "plans",
    "topPlanIds",
    "planUserFeedbackNotes",
    "derivations",
    "derivationUserFeedbackNotes",
    "dataArtifacts",
    "dataUserFeedbackNotes",
    "programPlans",
    "programPlanUserFeedbackNotes",
    "programs",
    "programUserFeedbackNotes",
    "papers",
    "paperUserFeedbackNotes",
  ];
  const undecidedKeys = [
    "planFeedbackState",
    "derivationFeedbackState",
    "dataFeedbackState",
    "programPlanFeedbackState",
    "programFeedbackState",
    "programScoringState",
    "paperFeedbackState",
    "paperScoringState",
  ];
  const zeroKeys = [
    "dataAutoAcquisitionAttemptCount",
    "derivationReviewRepairRounds",
    "programExecutionAttemptsTotal",
  ];
  const falseKeys = ["dataAutoAcquisitionDowngradeRequired"];
  const emptyStringKeys = ["pendingCustomPlanText"];
  const undefinedKeys = Object.keys(staleAuthority).filter(
    (key) =>
      !emptyArrayKeys.includes(key) &&
      !undecidedKeys.includes(key) &&
      !zeroKeys.includes(key) &&
      !falseKeys.includes(key) &&
      !emptyStringKeys.includes(key),
  );
  const assertDownstreamAuthorityInvalidated = () => {
    const workflowRecord = session.workflow as unknown as Record<string, unknown>;
    assert.equal(
      session.workflow.artifactPolicy?.manuscriptReadiness,
      "internal_draft",
      "Target acceptance retained stale manuscript readiness",
    );
    for (const key of emptyArrayKeys) {
      assert.deepEqual(workflowRecord[key], [], `${key} retained stale Target authority`);
    }
    for (const key of undecidedKeys) {
      assert.equal(workflowRecord[key], "undecided", `${key} retained stale Target authority`);
    }
    for (const key of zeroKeys) {
      assert.equal(workflowRecord[key], 0, `${key} retained stale Target authority`);
    }
    for (const key of falseKeys) {
      assert.equal(workflowRecord[key], false, `${key} retained stale Target authority`);
    }
    for (const key of emptyStringKeys) {
      assert.equal(workflowRecord[key], "", `${key} retained stale Target authority`);
    }
    for (const key of undefinedKeys) {
      assert.equal(workflowRecord[key], undefined, `${key} retained stale Target authority`);
    }
  };

  const targetGenerationRun = {
    id: "target-run",
    kind: "research_target_contract",
    status: "running",
    participantModelIds: ["chair"],
    startedAt: "2026-08-24T00:00:00.000Z",
    updatedAt: "2026-08-24T00:01:00.000Z",
  };
  const activeRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "repair-target",
    sourceGateId: "novelty_context_check",
    sourceGateLabel: "Novelty Context Check",
    targetRoute: "Research Contract",
    targetStage: "idea_selected",
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: "Repair the exact target.",
    issues: [],
    verdictArtifacts: [],
    packetSha256: "c".repeat(64),
    status: "receipt_recorded",
    createdAt: "2026-08-24T00:00:00.000Z",
    updatedAt: "2026-08-24T00:01:00.000Z",
  };
  const activeRepairReceipt = {
    schemaVersion: "autophysicist-repair-receipt-v1" as const,
    repairId: "repair-target",
    reviewedPacketSha256: activeRepairPacket.packetSha256,
    reviewedVerdictHashes: [],
    addressedIssueIds: [],
    unresolvedIssueIds: [],
    revisedArtifactIds: ["research-target-contract"],
    effectiveChangeStatus: "changed" as const,
    revisionEvidence: [],
    stageLabel: "Research Contract Target Definition",
    createdAt: "2026-08-24T00:01:00.000Z",
  };
  const repairHistory = [{
    repairId: "repair-target",
    sourceGateId: "novelty_context_check",
    sourceGateLabel: "Novelty Context Check",
    targetRoute: "Research Contract",
    targetStage: "idea_selected",
    packetPath: "repair-packet.json",
    receiptPath: "repair-receipt.json",
    status: "receipt_recorded",
    createdAt: "2026-08-24T00:00:00.000Z",
    updatedAt: "2026-08-24T00:01:00.000Z",
  }];
  const approvalReceipts = [{ programId: "historic-program", packageSha256: "b".repeat(64) }];
  const seedDownstreamAuthority = () => {
    Object.assign(
      session.workflow as unknown as Record<string, unknown>,
      structuredClone(staleAuthority),
      {
        artifactPolicy: {
          policyVersion: "legacy-ready-policy",
          programLanguage: "python",
          figureFormat: ".pdf",
          manuscriptReadiness: "journal_ready",
          generatedAt: "2026-08-24T00:00:00.000Z",
          note: "stale journal-ready authority",
        },
        generationRun: structuredClone(targetGenerationRun),
        activeRepairPacket,
        activeRepairPacketPath: "repair-packet.json",
        activeRepairReceipt,
        activeRepairReceiptPath: "repair-receipt.json",
        repairHistory,
        programExecutionApprovalReceipts: approvalReceipts,
        researchTargetContractPath: "current-target.pdf",
        researchTargetContractMarkdownPath: "current-target.tex",
        researchTargetContractJsonPath: "current-target.json",
      },
    );
  };

  seedDownstreamAuthority();
  session.workflow.validationGateRepairRounds = {
    novelty_context_check: 1,
    computation_review: 1,
  };
  session.workflow.pendingValidationGateDecision = {
    decisionId: "validationGateDecision_v1:novelty",
    gateId: "novelty_context_check",
    gateLabel: "Novelty Context Check",
    recommendedRoute: "Research Contract",
    continueStage: "claim_evidence_contract",
    summary: "Same-target novelty remains unresolved.",
    issues: ["Exact overlap remains."],
    automaticRepairRounds: 1,
    maxAutomaticRepairRounds: 1,
    createdAt: "2026-08-24T00:02:00.000Z",
  };
  session.workflow.activeManualValidationGateRoute = "novelty_context_check";
  session.workflow.continuedValidationGateIds = [
    "novelty_context_check",
    "computation_review",
  ];
  const noveltyCaveat = "Novelty Context Check did not pass after 1/1 automatic repair round.";
  session.workflow.carriedCaveats = [
    noveltyCaveat,
    "Computation Review did not pass after 1/1 automatic repair round.",
  ];
  session.workflow.resolvedValidationGateDecisionIds = ["validationGateDecision_v1:historic"];
  session.workflow.researchTargetExternalOffRegenerationCount = 2;
  session.workflow.claimEvidenceContractAttempts = 3;
  session.workflow.targetNoveltyClosureRetries = 4;
  session.workflow.dataAutoAcquisitionDowngradeCount = 5;
  session.workflow.dataIntakeReacquisitionRounds = 6;
  session.workflow.stageRerunFailures = { research_target_contract: 7 };
  session.workflow.stageRerunFuseResetEpochs = { research_target_contract: 8 };
  const epochBeforeSameTarget = session.workflow.programExecutionEpoch ?? 0;

  applyTargetState(session, selectedIdea, initialTarget);
  assert.equal(session.workflow.activeResearchTargetSignature, initialSignature);
  assert.match(session.workflow.researchTargetAcceptanceId ?? "", /^researchTargetAcceptance_v1:/);
  assert.notEqual(
    session.workflow.researchTargetAcceptanceId,
    initialAcceptanceId,
    "re-accepting the same scientific Target must start a new authority transaction",
  );
  assertDownstreamAuthorityInvalidated();
  assert.deepEqual(session.workflow.generationRun, targetGenerationRun);
  assert.equal(session.workflow.activeRepairPacket, activeRepairPacket);
  assert.equal(session.workflow.activeRepairReceipt, activeRepairReceipt);
  assert.deepEqual(session.workflow.repairHistory, repairHistory);
  assert.equal(session.workflow.programExecutionApprovalReceipts, approvalReceipts);
  assert.equal(session.workflow.researchTargetContractPath, "current-target.pdf");
  assert.deepEqual(session.workflow.validationGateRepairRounds, {
    novelty_context_check: 1,
    computation_review: 1,
  });
  assert.equal(
    session.workflow.pendingValidationGateDecision?.decisionId,
    "validationGateDecision_v1:novelty",
  );
  assert.equal(session.workflow.activeManualValidationGateRoute, "novelty_context_check");
  assert.deepEqual(session.workflow.continuedValidationGateIds, ["novelty_context_check"]);
  assert.deepEqual(session.workflow.carriedCaveats, [noveltyCaveat]);
  assert.deepEqual(
    session.workflow.resolvedValidationGateDecisionIds,
    ["validationGateDecision_v1:historic"],
  );
  assert.equal(session.workflow.researchTargetExternalOffRegenerationCount, 2);
  assert.equal(session.workflow.claimEvidenceContractAttempts, 3);
  assert.equal(session.workflow.targetNoveltyClosureRetries, 4);
  assert.equal(session.workflow.dataAutoAcquisitionDowngradeCount, 5);
  assert.equal(session.workflow.dataIntakeReacquisitionRounds, 6);
  assert.deepEqual(session.workflow.stageRerunFailures, { research_target_contract: 7 });
  assert.deepEqual(session.workflow.stageRerunFuseResetEpochs, { research_target_contract: 8 });
  assert.equal(session.workflow.programExecutionEpoch, epochBeforeSameTarget + 1);

  session.workflow.pendingValidationGateDecision = {
    decisionId: "validationGateDecision_v1:computation",
    gateId: "computation_review",
    gateLabel: "Computation Review",
    recommendedRoute: "Programming Plan",
    continueStage: "evidence_ledger",
    summary: "The old computation is not authoritative for the accepted Target.",
    issues: ["Stale result."],
    automaticRepairRounds: 1,
    maxAutomaticRepairRounds: 1,
    createdAt: "2026-08-24T00:03:00.000Z",
  };
  session.workflow.activeManualValidationGateRoute = "computation_review";
  session.workflow.carriedCaveats = [
    noveltyCaveat,
    "Computation Review did not pass after 1/1 automatic repair round.",
  ];
  applyTargetState(session, selectedIdea, initialTarget);
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
  assert.equal(session.workflow.activeManualValidationGateRoute, undefined);
  assert.deepEqual(session.workflow.carriedCaveats, [noveltyCaveat]);
  assert.ok(
    session.workflow.resolvedValidationGateDecisionIds?.includes(
      "validationGateDecision_v1:computation",
    ),
  );

  seedDownstreamAuthority();
  session.workflow.activeRepairReceipt = {
    ...activeRepairReceipt,
    reviewedPacketSha256: "f".repeat(64),
  };
  session.workflow.validationGateRepairRounds = { novelty_context_check: 1 };
  session.workflow.pendingValidationGateDecision = {
    decisionId: "validationGateDecision_v1:old-target",
    gateId: "novelty_context_check",
    gateLabel: "Novelty Context Check",
    recommendedRoute: "Research Contract",
    continueStage: "claim_evidence_contract",
    summary: "Old target.",
    issues: ["Old issue."],
    automaticRepairRounds: 1,
    maxAutomaticRepairRounds: 1,
    createdAt: "2026-08-24T00:04:00.000Z",
  };
  session.workflow.activeManualValidationGateRoute = "novelty_context_check";
  session.workflow.continuedValidationGateIds = ["novelty_context_check"];
  session.workflow.carriedCaveats = [noveltyCaveat];
  session.workflow.resolvedValidationGateDecisionIds = ["validationGateDecision_v1:old-resolved"];
  session.workflow.researchTargetExternalOffRegenerationCount = 2;
  session.workflow.claimEvidenceContractAttempts = 3;
  session.workflow.targetNoveltyClosureRetries = 4;
  session.workflow.dataAutoAcquisitionDowngradeCount = 5;
  session.workflow.dataIntakeReacquisitionRounds = 6;
  session.workflow.stageRerunFailures = { research_target_contract: 7 };
  session.workflow.stageRerunFuseResetEpochs = { research_target_contract: 8 };
  session.workflow.noveltyContextCheckPath = "stale-target-novelty.pdf";
  session.workflow.noveltyContextCheckMarkdownPath = "stale-target-novelty.tex";
  session.workflow.noveltyContextCheckJsonPath = "stale-target-novelty.json";
  session.workflow.researchTargetNoveltyCheckedSignature = initialSignature;
  const changedTarget = validTarget();
  changedTarget.researchQuestion = "Does a genuinely different physical observable survive?";
  changedTarget.noveltyRecheckRequired = true;
  changedTarget.scientificTargetIdentityProjection =
    buildResearchTargetScientificIdentityProjection(changedTarget);
  const boundChangedTarget = bindResearchTargetIdentityAuthority(changedTarget, {
    selectedIdeaId: selectedIdea.id,
    selectedIdeaTitle: selectedIdea.title,
    selectionContract: session.workflow.ideaSelectionContract,
    selectedIdea,
    priorScientificTargetSignature: initialSignature,
  });

  const acceptanceBeforeChangedTarget = session.workflow.researchTargetAcceptanceId;
  applyTargetState(session, selectedIdea, boundChangedTarget);
  assert.notEqual(session.workflow.activeResearchTargetSignature, initialSignature);
  assert.notEqual(session.workflow.researchTargetAcceptanceId, acceptanceBeforeChangedTarget);
  assertDownstreamAuthorityInvalidated();
  assert.deepEqual(session.workflow.generationRun, targetGenerationRun);
  assert.equal(session.workflow.activeRepairPacket, undefined);
  assert.equal(session.workflow.activeRepairPacketPath, undefined);
  assert.equal(session.workflow.activeRepairReceipt, undefined);
  assert.equal(session.workflow.activeRepairReceiptPath, undefined);
  assert.equal(session.workflow.repairHistory?.length, 1);
  assert.equal(session.workflow.repairHistory?.[0]?.repairId, "repair-target");
  assert.equal(session.workflow.repairHistory?.[0]?.status, "superseded");
  assert.ok(session.workflow.repairHistory?.[0]?.closedAt);
  assert.equal(session.workflow.programExecutionApprovalReceipts, approvalReceipts);
  assert.deepEqual(session.workflow.validationGateRepairRounds, {});
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
  assert.equal(session.workflow.activeManualValidationGateRoute, undefined);
  assert.deepEqual(session.workflow.continuedValidationGateIds, []);
  assert.deepEqual(session.workflow.carriedCaveats, []);
  assert.deepEqual(session.workflow.resolvedValidationGateDecisionIds, []);
  assert.equal(session.workflow.researchTargetExternalOffRegenerationCount, 0);
  assert.equal(session.workflow.claimEvidenceContractAttempts, 0);
  assert.equal(session.workflow.targetNoveltyClosureRetries, 0);
  assert.equal(session.workflow.dataAutoAcquisitionDowngradeCount, 0);
  assert.equal(session.workflow.dataIntakeReacquisitionRounds, 0);
  assert.deepEqual(session.workflow.stageRerunFailures, {});
  assert.deepEqual(session.workflow.stageRerunFuseResetEpochs, {});
  assert.equal(session.workflow.noveltyContextCheckPath, undefined);
  assert.equal(session.workflow.noveltyContextCheckMarkdownPath, undefined);
  assert.equal(session.workflow.noveltyContextCheckJsonPath, undefined);
  assert.equal(session.workflow.researchTargetNoveltyCheckedSignature, undefined);
});

test("same-signature Target acceptance supersedes non-exact or non-Target repair lineage", () => {
  const cases = [
    {
      label: "mismatched receipt",
      targetRoute: "Research Contract",
      targetStage: "idea_selected",
      receiptHash: "e".repeat(64),
    },
    {
      label: "different repair target",
      targetRoute: "Programming Plan",
      targetStage: "program_plan_feedback_choice",
      receiptHash: "d".repeat(64),
    },
  ] as const;

  for (const testCase of cases) {
    const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
    const applyTargetState = (
      service as unknown as {
        applyResearchTargetContractArtifactState(
          session: ResearchSession,
          selectedIdea: ResearchIdea,
          contractRecord: Record<string, unknown>,
        ): void;
      }
    ).applyResearchTargetContractArtifactState.bind(service);
    const session = sessionFixture(os.tmpdir());
    attachCommittedSingleSelection(session);
    const selectedIdea = session.workflow.ideas[0];
    const target = bindResearchTargetIdentityAuthority(validTarget(), {
      selectedIdeaId: selectedIdea.id,
      selectedIdeaTitle: selectedIdea.title,
      selectionContract: session.workflow.ideaSelectionContract,
      selectedIdea,
    });
    applyTargetState(session, selectedIdea, target);
    const acceptedSignature = session.workflow.activeResearchTargetSignature;
    const priorAcceptanceId = session.workflow.researchTargetAcceptanceId;
    const packetSha256 = "d".repeat(64);
    const repairId = `stale-${testCase.label.replace(/\s+/g, "-")}`;
    const packet = {
      schemaVersion: "autophysicist-repair-packet-v1" as const,
      repairId,
      sourceGateId: "novelty_context_check",
      sourceGateLabel: "Novelty Context Check",
      targetRoute: testCase.targetRoute,
      targetStage: testCase.targetStage,
      mode: "automatic" as const,
      attempt: 1,
      maxAttempts: 1 as const,
      summary: "Stale repair lineage from the preceding Target acceptance.",
      issues: [],
      verdictArtifacts: [],
      packetSha256,
      status: "receipt_recorded" as const,
      createdAt: "2026-08-24T00:00:00.000Z",
      updatedAt: "2026-08-24T00:01:00.000Z",
    };
    session.workflow.activeRepairPacket = packet;
    session.workflow.activeRepairPacketPath = `${repairId}-packet.json`;
    session.workflow.activeRepairReceipt = {
      schemaVersion: "autophysicist-repair-receipt-v1",
      repairId,
      reviewedPacketSha256: testCase.receiptHash,
      reviewedVerdictHashes: [],
      addressedIssueIds: [],
      unresolvedIssueIds: [],
      revisedArtifactIds: ["stale-artifact"],
      effectiveChangeStatus: "changed",
      revisionEvidence: [],
      stageLabel: testCase.targetRoute,
      createdAt: "2026-08-24T00:01:00.000Z",
    };
    session.workflow.activeRepairReceiptPath = `${repairId}-receipt.json`;
    session.workflow.repairHistory = [{
      repairId,
      sourceGateId: packet.sourceGateId,
      sourceGateLabel: packet.sourceGateLabel,
      targetRoute: packet.targetRoute,
      targetStage: packet.targetStage,
      packetPath: session.workflow.activeRepairPacketPath,
      receiptPath: session.workflow.activeRepairReceiptPath,
      status: "receipt_recorded",
      createdAt: packet.createdAt,
      updatedAt: packet.updatedAt,
    }];

    applyTargetState(session, selectedIdea, target);

    assert.equal(
      session.workflow.activeResearchTargetSignature,
      acceptedSignature,
      testCase.label,
    );
    assert.notEqual(
      session.workflow.researchTargetAcceptanceId,
      priorAcceptanceId,
      testCase.label,
    );
    assert.equal(session.workflow.activeRepairPacket, undefined, testCase.label);
    assert.equal(session.workflow.activeRepairPacketPath, undefined, testCase.label);
    assert.equal(session.workflow.activeRepairReceipt, undefined, testCase.label);
    assert.equal(session.workflow.activeRepairReceiptPath, undefined, testCase.label);
    assert.equal(session.workflow.repairHistory?.[0]?.repairId, repairId, testCase.label);
    assert.equal(session.workflow.repairHistory?.[0]?.status, "superseded", testCase.label);
    assert.ok(session.workflow.repairHistory?.[0]?.closedAt, testCase.label);
  }
});

test("a changed Target preserves the exact completed Research Contract repair lineage for source-gate revalidation", () => {
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  const applyTargetState = (
    service as unknown as {
      applyResearchTargetContractArtifactState(
        session: ResearchSession,
        selectedIdea: ResearchIdea,
        contractRecord: Record<string, unknown>,
      ): void;
    }
  ).applyResearchTargetContractArtifactState.bind(service);
  const session = sessionFixture(os.tmpdir());
  attachCommittedSingleSelection(session);
  const selectedIdea = session.workflow.ideas[0];
  const initialTarget = bindResearchTargetIdentityAuthority(validTarget(), {
    selectedIdeaId: selectedIdea.id,
    selectedIdeaTitle: selectedIdea.title,
    selectionContract: session.workflow.ideaSelectionContract,
    selectedIdea,
  });
  applyTargetState(session, selectedIdea, initialTarget);
  const initialSignature = session.workflow.activeResearchTargetSignature;
  assert.ok(initialSignature);

  const packetSha256 = "d".repeat(64);
  const completedPacket = {
    schemaVersion: "autophysicist-repair-packet-v1" as const,
    repairId: "completed-target-repair",
    sourceGateId: "novelty_context_check",
    sourceGateLabel: "Novelty Context Check",
    targetRoute: "Research Contract",
    targetStage: "idea_selected" as const,
    mode: "automatic" as const,
    attempt: 1,
    maxAttempts: 1 as const,
    summary: "Repair the exact Research Target.",
    issues: [],
    verdictArtifacts: [],
    packetSha256,
    status: "receipt_recorded" as const,
    createdAt: "2026-08-24T00:00:00.000Z",
    updatedAt: "2026-08-24T00:01:00.000Z",
  };
  const exactReceipt = {
    schemaVersion: "autophysicist-repair-receipt-v1" as const,
    repairId: completedPacket.repairId,
    reviewedPacketSha256: packetSha256,
    reviewedVerdictHashes: [],
    addressedIssueIds: [],
    unresolvedIssueIds: [],
    revisedArtifactIds: ["research-target-contract"],
    effectiveChangeStatus: "changed" as const,
    revisionEvidence: [],
    stageLabel: "Research Contract Target Definition",
    createdAt: "2026-08-24T00:01:00.000Z",
  };
  session.workflow.activeRepairPacket = completedPacket;
  session.workflow.activeRepairPacketPath = "completed-target-repair-packet.json";
  session.workflow.activeRepairReceipt = exactReceipt;
  session.workflow.activeRepairReceiptPath = "completed-target-repair-receipt.json";
  session.workflow.repairHistory = [{
    repairId: completedPacket.repairId,
    sourceGateId: completedPacket.sourceGateId,
    sourceGateLabel: completedPacket.sourceGateLabel,
    targetRoute: completedPacket.targetRoute,
    targetStage: completedPacket.targetStage,
    packetPath: session.workflow.activeRepairPacketPath,
    receiptPath: session.workflow.activeRepairReceiptPath,
    status: "receipt_recorded",
    createdAt: completedPacket.createdAt,
    updatedAt: completedPacket.updatedAt,
  }];
  session.workflow.validationGateRepairRounds = { novelty_context_check: 0 };
  session.workflow.pendingValidationGateDecision = {
    decisionId: "validationGateDecision_v1:pre-repair",
    gateId: "novelty_context_check",
    gateLabel: "Novelty Context Check",
    recommendedRoute: "Research Contract",
    continueStage: "claim_evidence_contract",
    summary: "The pre-repair Target failed.",
    issues: ["Repair it."],
    automaticRepairRounds: 1,
    maxAutomaticRepairRounds: 1,
    createdAt: "2026-08-24T00:00:30.000Z",
  };

  const changedTarget = validTarget();
  changedTarget.researchQuestion = "Does the repaired, scientifically changed target now survive?";
  changedTarget.scientificTargetIdentityProjection =
    buildResearchTargetScientificIdentityProjection(changedTarget);
  const boundChangedTarget = bindResearchTargetIdentityAuthority(changedTarget, {
    selectedIdeaId: selectedIdea.id,
    selectedIdeaTitle: selectedIdea.title,
    selectionContract: session.workflow.ideaSelectionContract,
    selectedIdea,
    priorScientificTargetSignature: initialSignature,
  });

  applyTargetState(session, selectedIdea, boundChangedTarget);
  assert.notEqual(session.workflow.activeResearchTargetSignature, initialSignature);
  assert.equal(session.workflow.activeRepairPacket, completedPacket);
  assert.equal(session.workflow.activeRepairPacketPath, "completed-target-repair-packet.json");
  assert.equal(session.workflow.activeRepairReceipt, exactReceipt);
  assert.equal(session.workflow.activeRepairReceiptPath, "completed-target-repair-receipt.json");
  assert.equal(session.workflow.repairHistory?.[0]?.status, "receipt_recorded");
  assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 1);
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
  assert.deepEqual(session.workflow.resolvedValidationGateDecisionIds, []);
});

test("normalization recovers a completed validation repair attempt from its durable receipt", () => {
  const session = sessionFixture(os.tmpdir());
  session.workflow.validationGateRepairRounds = { novelty_context_check: 0 };
  session.workflow.activeRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "repair-live-target-novelty",
    sourceGateId: "novelty_context_check",
    sourceGateLabel: "Novelty Context Check",
    targetRoute: "Research Contract",
    targetStage: "idea_selected",
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: "Repair the exact Research Target.",
    issues: [{ id: "novelty-overlap-1", text: "The exact target remains reserve." }],
    verdictArtifacts: [],
    packetSha256: "a".repeat(64),
    status: "receipt_recorded",
    createdAt: "2026-08-24T00:00:00.000Z",
    updatedAt: "2026-08-24T00:01:00.000Z",
  };
  session.workflow.activeRepairReceipt = {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: "repair-live-target-novelty",
    reviewedPacketSha256: "a".repeat(64),
    revisedArtifactIds: ["research-target-contract"],
    addressedIssueIds: ["novelty-overlap-1"],
    unresolvedIssueIds: [],
    effectiveChangeStatus: "changed",
    revisionEvidence: [],
    apiModelId: "chair",
    apiModelLabel: "Chair",
    stageLabel: "Research Contract Target Definition",
    createdAt: "2026-08-24T00:01:00.000Z",
  };
  session.workflow.literatureReferences = [];

  const normalized = normalizeWorkflow(session.workflow);
  assert.equal(normalized.validationGateRepairRounds?.novelty_context_check, 1);
  assert.equal(normalized.activeRepairPacket?.status, "receipt_recorded");
  assert.equal(normalized.activeRepairReceipt?.repairId, "repair-live-target-novelty");
});

test("same-selection Research Contract backjump keeps its bound Target identity across restart and exhausted continue", async () => {
  const storage = {
    async saveSession(session: ResearchSession) {
      return session;
    },
    appendMessage() {},
    logMessageActivity() {},
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  let retryCalls = 0;
  (
    service as unknown as {
      retryWorkflowStage(session: ResearchSession): Promise<ResearchSession>;
    }
  ).retryWorkflowStage = async (session) => {
    retryCalls += 1;
    return session;
  };
  const applyTargetState = (
    service as unknown as {
      applyResearchTargetContractArtifactState(
        session: ResearchSession,
        selectedIdea: ResearchIdea,
        contractRecord: Record<string, unknown>,
      ): void;
    }
  ).applyResearchTargetContractArtifactState.bind(service);
  const executeRepairRoute = (
    service as unknown as {
      executeStructuredValidationRepairRoute(
        session: ResearchSession,
        models: unknown[],
        chairAiModelId: string,
        routeTarget: string,
        repairContext: string,
      ): Promise<ResearchSession>;
    }
  ).executeStructuredValidationRepairRoute.bind(service);
  const handlePendingDecision = (
    service as unknown as {
      handlePendingValidationGateDecision(
        session: ResearchSession,
        models: unknown[],
        chairAiModelId: string,
        userContent: string,
      ): Promise<ResearchSession | null>;
    }
  ).handlePendingValidationGateDecision.bind(service);

  const session = sessionFixture(os.tmpdir());
  attachCommittedSingleSelection(session);
  const selectedIdea = session.workflow.ideas[0];
  const boundTarget = bindResearchTargetIdentityAuthority(validTarget(), {
    selectedIdeaId: selectedIdea.id,
    selectedIdeaTitle: selectedIdea.title,
    selectionContract: session.workflow.ideaSelectionContract,
    selectedIdea,
  });
  applyTargetState(session, selectedIdea, boundTarget);
  session.workflow.researchTargetContractPath = "old-target.pdf";
  session.workflow.researchTargetContractMarkdownPath = "old-target.tex";
  session.workflow.researchTargetContractJsonPath = "old-target.json";
  session.workflow.stage = "computation_review";
  const originalSignature = session.workflow.activeResearchTargetSignature;
  assert.ok(originalSignature?.startsWith("researchTargetSignature_v1:"));

  await executeRepairRoute(
    session,
    [{ id: "chair" } as never],
    "chair",
    "Research Contract",
    "The downstream gate requested a same-selection contract repair.",
  );
  assert.equal(retryCalls, 1);
  assert.equal(session.workflow.stage, "idea_selected");
  assert.equal(session.workflow.researchTargetContractJsonPath, undefined);
  assert.equal(session.workflow.activeResearchTargetSignature, originalSignature);
  assert.ok(session.workflow.activeResearchTargetSemanticProjection);

  // normalizeWorkflow is the storage/restart boundary. The preserved identity must
  // remain available before the replacement contract has been authored.
  session.workflow.literatureReferences = [];
  session.workflow = normalizeWorkflow(session.workflow);
  assert.equal(session.workflow.activeResearchTargetSignature, originalSignature);
  assert.ok(session.workflow.activeResearchTargetSemanticProjection);

  session.workflow.pendingValidationGateDecision = {
    gateId: "publication_viability",
    gateLabel: "Research Contract Target Definition",
    recommendedRoute: "Research Contract",
    continueStage: "claim_evidence_contract",
    summary: "The single automatic repair is exhausted.",
    issues: ["The unresolved contract limitation remains authoritative."],
    automaticRepairRounds: 1,
    maxAutomaticRepairRounds: 1,
    createdAt: "2026-08-24T00:00:00.000Z",
  };
  const continued = await handlePendingDecision(
    session,
    [{ id: "chair" } as never],
    "chair",
    "continue",
  );
  assert.ok(continued);
  assert.equal(continued.workflow.stage, "claim_evidence_contract");
  assert.equal(continued.workflow.activeResearchTargetSignature, originalSignature);
  assert.ok(continued.workflow.continuedValidationGateIds?.includes("publication_viability"));

  // Once a genuinely revised contract commits, its identity atomically replaces
  // (rather than coexisting with) the temporary prior binding.
  const revisedTarget = validTarget();
  revisedTarget.researchQuestion = "Does a materially revised observable survive the registered perturbation?";
  revisedTarget.targetContinuity = "materially_revised_target";
  const boundRevision = bindResearchTargetIdentityAuthority(revisedTarget, {
    selectedIdeaId: selectedIdea.id,
    selectedIdeaTitle: selectedIdea.title,
    selectionContract: continued.workflow.ideaSelectionContract,
    selectedIdea,
    priorScientificTargetSignature: originalSignature,
  });
  applyTargetState(continued, selectedIdea, boundRevision);
  assert.notEqual(continued.workflow.activeResearchTargetSignature, originalSignature);
  assert.equal(
    continued.workflow.activeResearchTargetSignature,
    boundRevision.researchTargetSignature,
  );
});

test("new-Idea routes and semantic drift cannot retain a stale Research Target binding", async () => {
  const buildService = () => {
    const storage = {
      async saveSession(session: ResearchSession) {
        return session;
      },
      appendMessage() {},
      logMessageActivity() {},
    };
    const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
    (
      service as unknown as {
        retryWorkflowStage(session: ResearchSession): Promise<ResearchSession>;
      }
    ).retryWorkflowStage = async (session) => session;
    return service;
  };
  const seedBoundTarget = (service: OrchestratorService) => {
    const session = sessionFixture(os.tmpdir());
    attachCommittedSingleSelection(session);
    const selectedIdea = session.workflow.ideas[0];
    const boundTarget = bindResearchTargetIdentityAuthority(validTarget(), {
      selectedIdeaId: selectedIdea.id,
      selectedIdeaTitle: selectedIdea.title,
      selectionContract: session.workflow.ideaSelectionContract,
      selectedIdea,
    });
    (
      service as unknown as {
        applyResearchTargetContractArtifactState(
          session: ResearchSession,
          selectedIdea: ResearchIdea,
          contractRecord: Record<string, unknown>,
        ): void;
      }
    ).applyResearchTargetContractArtifactState(session, selectedIdea, boundTarget);
    return session;
  };
  const executeRepairRoute = async (
    service: OrchestratorService,
    session: ResearchSession,
    routeTarget: string,
  ) => (
    service as unknown as {
      executeStructuredValidationRepairRoute(
        session: ResearchSession,
        models: unknown[],
        chairAiModelId: string,
        routeTarget: string,
        repairContext: string,
      ): Promise<ResearchSession>;
    }
  ).executeStructuredValidationRepairRoute(
    session,
    [{ id: "chair" } as never],
    "chair",
    routeTarget,
    "Exact API-authored repair context.",
  );

  const newIdeaService = buildService();
  const newIdeaSession = seedBoundTarget(newIdeaService);
  await executeRepairRoute(newIdeaService, newIdeaSession, "Idea Generation");
  assert.equal(newIdeaSession.workflow.selectedIdeaId, undefined);
  assert.equal(newIdeaSession.workflow.activeResearchTargetSignature, undefined);
  assert.equal(newIdeaSession.workflow.activeResearchTargetSemanticProjection, undefined);

  const ideaDriftService = buildService();
  const ideaDriftSession = seedBoundTarget(ideaDriftService);
  const originalIdeaProjection = ideaDriftSession.workflow.ideas[0].scientificTargetIdentityProjection!;
  ideaDriftSession.workflow.ideas[0].scientificTargetIdentityProjection = {
    ...originalIdeaProjection,
    researchQuestion: "A silently changed candidate-level scientific question.",
  };
  await executeRepairRoute(ideaDriftService, ideaDriftSession, "Research Contract");
  assert.equal(ideaDriftSession.workflow.activeResearchTargetSignature, undefined);
  assert.equal(ideaDriftSession.workflow.activeResearchTargetSemanticProjection, undefined);

  const targetDriftService = buildService();
  const targetDriftSession = seedBoundTarget(targetDriftService);
  targetDriftSession.workflow.activeResearchTargetSemanticProjection = {
    ...targetDriftSession.workflow.activeResearchTargetSemanticProjection!,
    researchQuestion: "A silently changed active Target question.",
  };
  await executeRepairRoute(targetDriftService, targetDriftSession, "Research Contract");
  assert.equal(targetDriftSession.workflow.activeResearchTargetSignature, undefined);
  assert.equal(targetDriftSession.workflow.activeResearchTargetScientificIdentityHash, undefined);
});

test("generic validation and Computation Review Research-Contract routers both request bound identity preservation", async () => {
  const source = await fs.promises.readFile(
    new URL("../src/services/orchestrator.ts", import.meta.url),
    "utf8",
  );
  const genericRouteStart = source.indexOf(
    '} else if (routeStage === "idea_selected") {',
  );
  assert.ok(genericRouteStart >= 0);
  assert.match(
    source.slice(genericRouteStart, genericRouteStart + 500),
    /preserveBoundTargetIdentityForSelectedIdeaId:\s*workflow\.selectedIdeaId/,
  );
  const computationRouteStart = source.indexOf(
    'const apiRequestsResearchTargetRepair = primaryRepairRoute === "research_target_contract";',
  );
  assert.ok(computationRouteStart >= 0);
  assert.match(
    source.slice(computationRouteStart, computationRouteStart + 2200),
    /preserveBoundTargetIdentityForSelectedIdeaId:\s*selectedIdea\.id/,
  );
});

test("new composite selection recovery does not reattach a retired canonical Research Target", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "composite-retired-target-recovery-"));
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const recover = (
    service as unknown as {
      recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
    }
  ).recoverKnownWorkflowArtifactPaths.bind(service);
  const session = sessionFixture(root);
  const composite = attachCommittedCompositeSelection(session);
  session.workflow.stage = "idea_selected";
  session.workflow.activeResearchTargetSignature = undefined;
  session.workflow.activeResearchTargetScientificIdentityHash = undefined;
  session.workflow.researchTargetAcceptanceId = undefined;
  session.workflow.validationGateTargetSignature = "target-pending-fresh-composite";
  session.workflow.researchTargetContractJsonPath = undefined;
  session.workflow.researchTargetContractMarkdownPath = undefined;
  session.workflow.researchTargetContractPath = undefined;
  session.workflow.generationRun = {
    id: "fresh-composite-target-run",
    kind: "research_target_contract",
    status: "running",
    participantModelIds: ["chair"],
    chairAiModelId: "chair",
    startedAt: "2026-08-24T00:00:00.000Z",
    updatedAt: "2026-08-24T00:00:00.000Z",
    issues: [],
  };

  try {
    const retiredTargetDirectory = path.join(
      root,
      "autophysicist-output",
      session.id,
      "research-target-contract",
    );
    await fs.promises.mkdir(retiredTargetDirectory, { recursive: true });
    const retiredTarget = validTarget();
    retiredTarget.selectedIdeaId = "retired-idea-id";
    retiredTarget.selectedIdeaTitle = "Retired idea title";
    retiredTarget.projectTitle = "Retired Research Target";
    assert.notEqual(retiredTarget.selectedIdeaId, composite.id);
    await fs.promises.writeFile(
      path.join(retiredTargetDirectory, "research_target_contract.json"),
      JSON.stringify(retiredTarget),
      "utf8",
    );
    await fs.promises.writeFile(
      path.join(retiredTargetDirectory, "research_target_contract.tex"),
      "\\section*{Retired Research Target}",
      "utf8",
    );
    await fs.promises.writeFile(
      path.join(retiredTargetDirectory, "research-target-contract.pdf"),
      "non-empty-retired-pdf",
      "utf8",
    );

    await recover(session);

    assert.equal(session.workflow.activeResearchTargetSignature, undefined);
    assert.equal(session.workflow.researchTargetAcceptanceId, undefined);
    assert.equal(session.workflow.researchTargetContractJsonPath, undefined);
    assert.equal(session.workflow.researchTargetContractMarkdownPath, undefined);
    assert.equal(session.workflow.researchTargetContractPath, undefined);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("stable accepted Target recovery restores only its exact current three-file bundle", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "accepted-target-recovery-"));
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const recover = (
    service as unknown as {
      recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
    }
  ).recoverKnownWorkflowArtifactPaths.bind(service);
  const applyTargetState = (
    service as unknown as {
      applyResearchTargetContractArtifactState(
        session: ResearchSession,
        selectedIdea: ResearchIdea,
        contractRecord: Record<string, unknown>,
      ): void;
    }
  ).applyResearchTargetContractArtifactState.bind(service);
  const session = sessionFixture(root);
  attachCommittedSingleSelection(session);
  const selectedIdea = session.workflow.ideas[0];
  const boundTarget = bindResearchTargetIdentityAuthority(validTarget(), {
    selectedIdeaId: selectedIdea.id,
    selectedIdeaTitle: selectedIdea.title,
    selectionContract: session.workflow.ideaSelectionContract,
    selectedIdea,
  });
  applyTargetState(session, selectedIdea, boundTarget);
  session.workflow.stage = "idea_selected";
  const acceptedSignature = session.workflow.activeResearchTargetSignature;
  const acceptedAcceptanceId = session.workflow.researchTargetAcceptanceId;

  try {
    const targetDirectory = path.join(
      root,
      "autophysicist-output",
      session.id,
      "research-target-contract",
    );
    await fs.promises.mkdir(targetDirectory, { recursive: true });
    await Promise.all([
      fs.promises.writeFile(
        path.join(targetDirectory, "research_target_contract.json"),
        JSON.stringify(boundTarget),
        "utf8",
      ),
      fs.promises.writeFile(
        path.join(targetDirectory, "research_target_contract.tex"),
        "\\section*{Accepted Research Target}",
        "utf8",
      ),
      fs.promises.writeFile(
        path.join(targetDirectory, "research-target-contract.pdf"),
        "accepted-target-pdf",
        "utf8",
      ),
    ]);
    session.workflow.researchTargetContractJsonPath = undefined;
    session.workflow.researchTargetContractMarkdownPath = undefined;
    session.workflow.researchTargetContractPath = undefined;

    await recover(session);

    assert.match(session.workflow.researchTargetContractJsonPath ?? "", /research_target_contract\.json$/);
    assert.match(session.workflow.researchTargetContractMarkdownPath ?? "", /research_target_contract\.tex$/);
    assert.match(session.workflow.researchTargetContractPath ?? "", /research-target-contract\.pdf$/);
    assert.equal(session.workflow.activeResearchTargetSignature, acceptedSignature);
    assert.equal(session.workflow.researchTargetAcceptanceId, acceptedAcceptanceId);

    const staleClaimEvidenceDirectory = path.join(
      root,
      "autophysicist-output",
      session.id,
      "research-contract",
    );
    const staleClaimEvidence = {
      ...validClaimEvidence(),
      id: "claim-evidence-retired-target",
      createdAt: "2026-08-23T00:00:00.000Z",
      selectedIdeaId: "retired-target-id",
      selectedIdeaTitle: "Retired Research Target",
    };
    await fs.promises.mkdir(staleClaimEvidenceDirectory, { recursive: true });
    await Promise.all([
      fs.promises.writeFile(
        path.join(staleClaimEvidenceDirectory, "research-contract.json"),
        JSON.stringify(staleClaimEvidence),
        "utf8",
      ),
      fs.promises.writeFile(
        path.join(staleClaimEvidenceDirectory, "research-contract.tex"),
        "\\section*{Retired Claim-Evidence Contract}",
        "utf8",
      ),
      fs.promises.writeFile(
        path.join(staleClaimEvidenceDirectory, "research-contract.pdf"),
        "retired-claim-evidence-pdf",
        "utf8",
      ),
    ]);
    session.workflow.stage = "claim_evidence_contract";
    session.workflow.claimEvidenceContract = staleClaimEvidence as never;
    session.workflow.claimEvidenceContractJsonPath =
      `autophysicist-output/${session.id}/research-contract/research-contract.json`;
    session.workflow.claimEvidenceContractMarkdownPath =
      `autophysicist-output/${session.id}/research-contract/research-contract.tex`;
    session.workflow.claimEvidenceContractPath =
      `autophysicist-output/${session.id}/research-contract/research-contract.pdf`;

    await recover(session);

    assert.equal(session.workflow.stage, "claim_evidence_contract");
    assert.equal(session.workflow.claimEvidenceContract, undefined);
    assert.equal(session.workflow.claimEvidenceContractJsonPath, undefined);
    assert.equal(session.workflow.claimEvidenceContractMarkdownPath, undefined);
    assert.equal(session.workflow.claimEvidenceContractPath, undefined);
    assert.ok(await fs.promises.stat(
      path.join(staleClaimEvidenceDirectory, "research-contract.json"),
    ));
    assert.match(session.workflow.researchTargetContractJsonPath ?? "", /research_target_contract\.json$/);
    assert.equal(session.workflow.activeResearchTargetSignature, acceptedSignature);
    assert.equal(session.workflow.researchTargetAcceptanceId, acceptedAcceptanceId);

    session.workflow.researchTargetContractJsonPath = undefined;
    session.workflow.researchTargetContractMarkdownPath = undefined;
    session.workflow.researchTargetContractPath = undefined;
    session.workflow.stage = "claim_evidence_contract";
    session.workflow.researchTargetNoveltyCheckedSignature = undefined;
    session.workflow.continuedValidationGateIds = ["novelty_context_check"];
    session.workflow.carriedCaveats = [
      `operator_forced_diagnostic_continuation: diagnostic_only; the failed target-specific Novelty Context Check cannot authorize novelty, publication readiness, public-preprint export, or journal submission unless a later check advances this exact target.; operator_forced_diagnostic_continuation receipt; targetSignature=${acceptedSignature}`,
    ];
    session.workflow.researchTargetRepairContext =
      "Stale exhausted novelty route recommends Research Contract repair.";

    await recover(session);

    assert.match(session.workflow.researchTargetContractJsonPath ?? "", /research_target_contract\.json$/);
    assert.match(session.workflow.researchTargetContractMarkdownPath ?? "", /research_target_contract\.tex$/);
    assert.match(session.workflow.researchTargetContractPath ?? "", /research-target-contract\.pdf$/);
    assert.equal(session.workflow.researchTargetRepairContext, undefined);
    assert.equal(session.workflow.activeResearchTargetSignature, acceptedSignature);
    assert.equal(session.workflow.researchTargetAcceptanceId, acceptedAcceptanceId);

    session.workflow.researchTargetContractJsonPath = undefined;
    session.workflow.researchTargetContractMarkdownPath = undefined;
    session.workflow.researchTargetContractPath = undefined;
    session.workflow.researchTargetRepairContext = "Revise this same accepted Target.";
    session.workflow.generationRun = {
      id: "same-selection-target-replacement",
      kind: "research_target_contract",
      status: "running",
      participantModelIds: ["chair"],
      chairAiModelId: "chair",
      startedAt: "2026-08-24T00:00:00.000Z",
      updatedAt: "2026-08-24T00:00:00.000Z",
      issues: [],
    };

    await recover(session);

    assert.equal(session.workflow.researchTargetContractJsonPath, undefined);
    assert.equal(session.workflow.researchTargetContractMarkdownPath, undefined);
    assert.equal(session.workflow.researchTargetContractPath, undefined);
    assert.equal(session.workflow.activeResearchTargetSignature, acceptedSignature);
    assert.equal(session.workflow.researchTargetAcceptanceId, acceptedAcceptanceId);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("fresh composite Target prompt excludes retired Target and orphan CEC baselines", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "fresh-composite-baseline-fence-"));
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const session = sessionFixture(root);
  const composite = attachCommittedCompositeSelection(session);
  session.workflow.stage = "idea_selected";
  session.workflow.validationGateTargetSignature = "target-pending-fresh-composite";
  session.workflow.researchTargetAcceptanceId = undefined;
  session.workflow.activeResearchTargetScientificIdentityHash = undefined;
  session.workflow.activeResearchTargetSignature = undefined;
  session.workflow.researchTargetContractJsonPath = undefined;
  session.workflow.researchTargetContractMarkdownPath = undefined;
  session.workflow.researchTargetContractPath = undefined;
  session.workflow.generationRun = {
    id: "fresh-composite-prompt-run",
    kind: "research_target_contract",
    status: "running",
    participantModelIds: ["chair"],
    chairAiModelId: "chair",
    startedAt: "2026-08-24T00:00:00.000Z",
    updatedAt: "2026-08-24T00:00:00.000Z",
    issues: [],
  };

  let capturedPrompt = "";
  const internal = service as unknown as {
    buildCriticalWorkflowArtifactBundleForPrompt(): Promise<string>;
    generateApiBackHalfArtifactPayload(
      model: unknown,
      stage: string,
      prompt: string,
    ): Promise<never>;
    generateApiResearchTargetContractMarkdown(
      currentSession: ResearchSession,
      selectedIdea: ResearchIdea,
      model: unknown,
      noveltyAuthority: unknown,
    ): Promise<unknown>;
  };
  internal.buildCriticalWorkflowArtifactBundleForPrompt = async () => "bounded upstream authority";
  internal.generateApiBackHalfArtifactPayload = async (_model, _stage, prompt) => {
    capturedPrompt = prompt;
    throw new Error("prompt captured");
  };

  try {
    const retiredTargetDirectory = path.join(
      root,
      "autophysicist-output",
      session.id,
      "research-target-contract",
    );
    const retiredCecDirectory = path.join(
      root,
      "autophysicist-output",
      session.id,
      "research-contract",
    );
    await Promise.all([
      fs.promises.mkdir(retiredTargetDirectory, { recursive: true }),
      fs.promises.mkdir(retiredCecDirectory, { recursive: true }),
    ]);
    await Promise.all([
      fs.promises.writeFile(
        path.join(retiredTargetDirectory, "research_target_contract.json"),
        JSON.stringify({
          selectedIdeaId: "retired-target-id",
          selectedIdeaTitle: "Retired Target Title",
          projectTitle: "Retired Target Title",
        }),
        "utf8",
      ),
      fs.promises.writeFile(
        path.join(retiredCecDirectory, "research-contract.json"),
        JSON.stringify({
          selectedIdeaId: "retired-target-id",
          selectedIdeaTitle: "Retired Target Title",
          allowedClaims: ["retired claim"],
        }),
        "utf8",
      ),
    ]);

    await assert.rejects(
      internal.generateApiResearchTargetContractMarkdown(
        session,
        composite,
        { id: "chair", label: "Chair" },
        {
          upstreamEvidenceLevel: "abstract_metadata_review_complete",
          requiresProvisionalBoundary: true,
          unresolvedEvidenceItems: [],
          riskAdvisories: [],
          constituentIdeaIds: session.workflow.ideaSelectionContract?.constituentIdeaIds ?? [],
          forceTargetNoveltyRecheck: true,
          candidateBoardAuthorityVersion: "candidateBoardAuthority_v1:fresh-composite",
          noveltyAuthorityVersion: "noveltyContextAuthority_v1:fresh-composite",
        },
      ),
      /prompt captured/,
    );

    assert.ok(capturedPrompt);
    assert.doesNotMatch(capturedPrompt, /previous-research-target-contract-revision-baseline/);
    assert.doesNotMatch(capturedPrompt, /previous-claim-evidence-contract-revision-baseline/);
    assert.doesNotMatch(capturedPrompt, /retired-target-id/);
    assert.doesNotMatch(capturedPrompt, /Retired Target Title/);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("an unusable idea draft names its defects, and the repair is not forced into planning", async () => {
  // A live board was rejected for a semantic-consistency defect while the repair model was
  // told only to produce strict JSON: isUsableIdeaDraft returned a bare boolean, so the
  // reasons existing at the moment of rejection were discarded, and the repair call also
  // inherited forced artifact access, re-showing a frozen prompt to a caller being asked
  // for a corrected board. Both halves are pinned here.
  const { collectUsableIdeaDraftIssues, isUsableIdeaDraft, normalizeIdeaDraftFromUnknown } =
    await import("../src/services/orchestrator.js");

  const draft = normalizeIdeaDraftFromUnknown({
    title: "A minimal draft",
    summary: "s", summaryLatex: "s", motivation: "m", motivationLatex: "m",
    firstStep: "f", firstStepLatex: "f", risks: "r", risksLatex: "r",
    requiredSourceData: "d", requiredSourceDataLatex: "d",
    optionalData: "o", optionalDataLatex: "o",
    dataSufficiency: "ds", dataSufficiencyLatex: "ds",
    loadBearingFeasibility: {
      centralDeliverable: "the deliverable", verdict: "plausible", rationale: "why",
      journalLevelFallback: "fallback", retargetTrigger: "trigger",
      dependencies: [{ id: "LB1", description: "dep", role: "role", authorityStatus: "available_in_source", evidenceRoute: "route", failureConsequence: "consequence" }],
    },
    scientificTargetIdentityProjection: {
      schemaVersion: "scientificTargetIdentityProjection_v1",
      physicalSystem: "sys", regime: "reg", researchQuestion: "q",
      primaryObservableOrEstimand: "obs", noveltyDeltaOverSource: "delta",
      allowedClaims: ["a"], forbiddenClaims: ["f"],
      // Deliberately NOT equal to loadBearingFeasibility.centralDeliverable.
      centralDeliverable: "a different paraphrase",
      minimalPublishableProject: "min", journalTargetClass: "note_comment",
      loadBearingScientificInterpretation: {
        feasibilityVerdict: "plausible", rationale: "why",
        criticalDependencies: [{ description: "dep", authorityStatus: "available_in_source", evidenceRoute: "route", failureConsequence: "consequence" }],
      },
    },
  });
  assert.ok(draft, "the draft must normalize");
  const issues = collectUsableIdeaDraftIssues(draft!);
  assert.ok(issues.length > 0, "a mismatched projection must produce findings");
  assert.ok(
    issues.some((issue: string) => /centralDeliverable/.test(issue)),
    `the findings must name the mismatched field; got: ${issues.join(" | ")}`,
  );
  assert.equal(isUsableIdeaDraft(draft!), false, "the shell must agree with the collector");

  // The repair call must not force a planning conversation, and must carry the findings.
  const source = await fs.promises.readFile(
    new URL("../src/services/orchestrator.ts", import.meta.url),
    "utf8",
  );
  const repairStart = source.indexOf("private async repairIdeaResponseWithModelFallback(");
  const repairBody = source.slice(repairStart, repairStart + 5000);
  assert.match(repairBody, /forceArtifactAccess:\s*false/, "the idea repair must not force planning");
  assert.match(repairBody, /collectUsableIdeaDraftIssues/, "the repair must collect the draft findings");
  assert.match(repairBody, /buildIdeaRepairPrompt\(rawContent, originalScientificEvidence, draftIssues\)/, "the repair prompt must carry the findings");
});

async function createExactBoundCecFixture(label: string): Promise<{
  root: string;
  service: OrchestratorService;
  session: ResearchSession;
  targetRecord: Record<string, unknown>;
  cecRecord: Record<string, unknown>;
  cecDirectory: string;
}> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), `${label}-`));
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const session = sessionFixture(root);
  attachCommittedSingleSelection(session);
  const selectedIdea = session.workflow.ideas[0];
  const targetRecord = bindResearchTargetIdentityAuthority(validTarget(), {
    selectedIdeaId: selectedIdea.id,
    selectedIdeaTitle: selectedIdea.title,
    selectionContract: session.workflow.ideaSelectionContract,
    selectedIdea,
  });
  (
    service as unknown as {
      applyResearchTargetContractArtifactState(
        session: ResearchSession,
        selectedIdea: ResearchIdea,
        targetRecord: Record<string, unknown>,
      ): void;
    }
  ).applyResearchTargetContractArtifactState(session, selectedIdea, targetRecord);
  session.workflow.stage = "claim_evidence_contract";

  const targetDirectory = path.join(
    root,
    "autophysicist-output",
    session.id,
    "research-target-contract",
  );
  await fs.promises.mkdir(targetDirectory, { recursive: true });
  const targetPaths = {
    json: path.join(targetDirectory, "research_target_contract.json"),
    tex: path.join(targetDirectory, "research_target_contract.tex"),
    pdf: path.join(targetDirectory, "research-target-contract.pdf"),
  };
  await Promise.all([
    fs.promises.writeFile(targetPaths.json, JSON.stringify(targetRecord), "utf8"),
    fs.promises.writeFile(targetPaths.tex, "\\section*{Exact Research Target}", "utf8"),
    fs.promises.writeFile(targetPaths.pdf, "exact-target-pdf", "utf8"),
  ]);
  session.workflow.researchTargetContractJsonPath = targetPaths.json;
  session.workflow.researchTargetContractMarkdownPath = targetPaths.tex;
  session.workflow.researchTargetContractPath = targetPaths.pdf;

  const cecRecord = {
    ...validClaimEvidence(),
    createdAt: "2026-08-31T00:00:00.000Z",
    researchTargetSignature: session.workflow.activeResearchTargetSignature,
    researchTargetAcceptanceId: session.workflow.researchTargetAcceptanceId,
    researchTargetArtifactSignature: session.workflow.validationGateTargetSignature,
  };
  const cecDirectory = path.join(
    root,
    "autophysicist-output",
    session.id,
    "research-contract",
  );
  await fs.promises.mkdir(cecDirectory, { recursive: true });
  const cecPaths = {
    json: path.join(cecDirectory, "research-contract.json"),
    tex: path.join(cecDirectory, "research-contract.tex"),
    pdf: path.join(cecDirectory, "research-contract.pdf"),
  };
  await Promise.all([
    fs.promises.writeFile(cecPaths.json, JSON.stringify(cecRecord), "utf8"),
    fs.promises.writeFile(cecPaths.tex, "\\section*{Exact Claim-Evidence Contract}", "utf8"),
    fs.promises.writeFile(cecPaths.pdf, "exact-cec-pdf", "utf8"),
  ]);
  session.workflow.claimEvidenceContract = structuredClone(cecRecord) as never;
  session.workflow.claimEvidenceContractJsonPath = cecPaths.json;
  session.workflow.claimEvidenceContractMarkdownPath = cecPaths.tex;
  session.workflow.claimEvidenceContractPath = cecPaths.pdf;
  return { root, service, session, targetRecord, cecRecord, cecDirectory };
}

test("automatic CEC rejects a stale Target artifact before any model call", async () => {
  const fixture = await createExactBoundCecFixture("automatic-cec-stale-target");
  try {
    const staleTarget = Object.fromEntries(
      Object.entries(structuredClone(fixture.targetRecord)).reverse(),
    );
    await fs.promises.writeFile(
      fixture.session.workflow.researchTargetContractJsonPath!,
      JSON.stringify(staleTarget),
      "utf8",
    );
    let modelCalls = 0;
    const internal = fixture.service as unknown as {
      generateApiBackHalfArtifactPayload(...args: unknown[]): Promise<never>;
      generateApiClaimEvidenceContract(
        session: ResearchSession,
        selectedIdea: ResearchIdea,
        model: unknown,
        noveltyAuthority: unknown,
      ): Promise<unknown>;
    };
    internal.generateApiBackHalfArtifactPayload = async () => {
      modelCalls += 1;
      throw new Error("unexpected model call");
    };
    await assert.rejects(
      internal.generateApiClaimEvidenceContract(
        fixture.session,
        fixture.session.workflow.ideas[0],
        { id: "chair", label: "Chair" },
        {},
      ),
      /exact accepted Research Target artifact signature and acceptance epoch before any model call/,
    );
    assert.equal(modelCalls, 0);
  } finally {
    await fs.promises.rm(fixture.root, { recursive: true, force: true });
  }
});

test("recovery preserves a running Target replacement when a stale downstream stage races", async () => {
  const fixture = await createExactBoundCecFixture("running-target-replacement-recovery");
  try {
    fixture.session.workflow.stage = "data_need_check";
    const runningTargetReplacement = {
      id: "running-target-replacement",
      kind: "research_target_contract",
      status: "running",
      participantModelIds: ["chair"],
      chairAiModelId: "chair",
      startedAt: "2026-08-31T00:00:00.000Z",
      updatedAt: "2026-08-31T00:00:01.000Z",
      lastProgressAt: "2026-08-31T00:00:01.000Z",
      timeoutSeconds: 1_800,
      summary: "Replacing the accepted Research Target.",
      issues: [],
    } as const;
    fixture.session.workflow.generationRun = structuredClone(
      runningTargetReplacement,
    ) as never;

    await (
      fixture.service as unknown as {
        recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
      }
    ).recoverKnownWorkflowArtifactPaths(fixture.session);

    assert.equal(fixture.session.workflow.stage, "idea_selected");
    assert.deepEqual(
      fixture.session.workflow.generationRun,
      runningTargetReplacement,
      "recovery must not cancel the legitimate upstream replacement run",
    );
    assert.equal(fixture.session.workflow.claimEvidenceContract, undefined);
    assert.equal(fixture.session.workflow.claimEvidenceContractJsonPath, undefined);
  } finally {
    await fs.promises.rm(fixture.root, { recursive: true, force: true });
  }
});

test("Target and CEC authority triples must resolve to six distinct files", async () => {
  const outcomes: boolean[] = [];
  for (const duplicateScope of ["target", "cec"] as const) {
    const fixture = await createExactBoundCecFixture(`duplicate-${duplicateScope}-paths`);
    try {
      if (duplicateScope === "target") {
        const targetJsonPath = fixture.session.workflow.researchTargetContractJsonPath;
        fixture.session.workflow.researchTargetContractMarkdownPath = targetJsonPath;
        fixture.session.workflow.researchTargetContractPath = targetJsonPath;
      } else {
        const cecJsonPath = fixture.session.workflow.claimEvidenceContractJsonPath;
        fixture.session.workflow.claimEvidenceContractMarkdownPath = cecJsonPath;
        fixture.session.workflow.claimEvidenceContractPath = cecJsonPath;
      }
      outcomes.push(await (
        fixture.service as unknown as {
          claimEvidenceAuthorityIsReadyForDataNeed(session: ResearchSession): Promise<boolean>;
        }
      ).claimEvidenceAuthorityIsReadyForDataNeed(fixture.session));
    } finally {
      await fs.promises.rm(fixture.root, { recursive: true, force: true });
    }
  }
  assert.deepEqual(outcomes, [false, false]);
});

test("exact-bound malformed and novelty-stale CEC artifacts are not ready for Data-Need", async () => {
  const outcomes: boolean[] = [];
  for (const variant of ["malformed", "novelty-stale"] as const) {
    const fixture = await createExactBoundCecFixture(`cec-${variant}-fence`);
    try {
      const invalidCec = structuredClone(fixture.cecRecord);
      if (variant === "malformed") {
        delete invalidCec.allowedClaims;
      } else {
        invalidCec.noveltyRiskAdvisories = [];
      }
      await fs.promises.writeFile(
        path.join(fixture.cecDirectory, "research-contract.json"),
        JSON.stringify(invalidCec),
        "utf8",
      );
      fixture.session.workflow.claimEvidenceContract = structuredClone(invalidCec) as never;
      outcomes.push(await (
        fixture.service as unknown as {
          claimEvidenceAuthorityIsReadyForDataNeed(session: ResearchSession): Promise<boolean>;
        }
      ).claimEvidenceAuthorityIsReadyForDataNeed(fixture.session));
    } finally {
      await fs.promises.rm(fixture.root, { recursive: true, force: true });
    }
  }
  assert.deepEqual(
    outcomes,
    [false, false],
    "Target binding alone must not authorize malformed or latest-Novelty-stale CEC content",
  );
});

test("disk and in-memory CEC content split fails closed even with the same id and Target binding", async () => {
  const fixture = await createExactBoundCecFixture("cec-split-authority");
  try {
    const divergentMemoryCec = structuredClone(fixture.cecRecord);
    const claims = divergentMemoryCec.allowedClaims as Array<Record<string, unknown>>;
    claims[0].statement = "A divergent in-memory claim that is absent from the canonical JSON.";
    fixture.session.workflow.claimEvidenceContract = divergentMemoryCec as never;
    const ready = await (
      fixture.service as unknown as {
        claimEvidenceAuthorityIsReadyForDataNeed(session: ResearchSession): Promise<boolean>;
      }
    ).claimEvidenceAuthorityIsReadyForDataNeed(fixture.session);
    assert.equal(ready, false, "Data-Need must consume one exact CEC authority, not split disk and memory records");
  } finally {
    await fs.promises.rm(fixture.root, { recursive: true, force: true });
  }
});

test("downstream recovery without any mounted recoverable CEC returns to CEC and does not revive Data-Need", async () => {
  const outcomes: Array<{ stage: string; dataNeedMounted: boolean }> = [];
  for (const fixedCecState of ["missing", "stale"] as const) {
    const fixture = await createExactBoundCecFixture(`cec-unmounted-${fixedCecState}`);
    try {
      fixture.session.workflow.stage = "data_need_check";
      fixture.session.workflow.claimEvidenceContract = undefined;
      fixture.session.workflow.claimEvidenceContractJsonPath = undefined;
      fixture.session.workflow.claimEvidenceContractMarkdownPath = undefined;
      fixture.session.workflow.claimEvidenceContractPath = undefined;
      if (fixedCecState === "missing") {
        await fs.promises.rm(fixture.cecDirectory, { recursive: true, force: true });
      } else {
        const staleCec = {
          ...validClaimEvidence(),
          id: "retired-unbound-cec",
          selectedIdeaId: "retired-idea",
          selectedIdeaTitle: "Retired Target",
        };
        await fs.promises.writeFile(
          path.join(fixture.cecDirectory, "research-contract.json"),
          JSON.stringify(staleCec),
          "utf8",
        );
      }
      const dataNeedDirectory = path.join(
        fixture.root,
        "autophysicist-output",
        fixture.session.id,
        "data-need-check",
      );
      await fs.promises.mkdir(dataNeedDirectory, { recursive: true });
      await Promise.all([
        fs.promises.writeFile(path.join(dataNeedDirectory, "data-need-check.json"), "{}", "utf8"),
        fs.promises.writeFile(path.join(dataNeedDirectory, "data-need-check.tex"), "\\section*{Stale Data Need}", "utf8"),
        fs.promises.writeFile(path.join(dataNeedDirectory, "data-need-check.pdf"), "stale-data-need-pdf", "utf8"),
      ]);
      await (
        fixture.service as unknown as {
          recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
        }
      ).recoverKnownWorkflowArtifactPaths(fixture.session);
      outcomes.push({
        stage: fixture.session.workflow.stage,
        dataNeedMounted: Boolean(
          fixture.session.workflow.dataNeedCheckJsonPath ||
          fixture.session.workflow.dataNeedCheckMarkdownPath ||
          fixture.session.workflow.dataNeedCheckPath
        ),
      });
    } finally {
      await fs.promises.rm(fixture.root, { recursive: true, force: true });
    }
  }
  assert.deepEqual(outcomes, [
    { stage: "claim_evidence_contract", dataNeedMounted: false },
    { stage: "claim_evidence_contract", dataNeedMounted: false },
  ]);
});

test("manual Data-Need rejects an unbound CEC before writing any artifact", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "manual-data-need-cec-fence-"));
  const { service } = trackedServiceWithReadPrerequisitesBypassed();
  const session = sessionFixture(root);
  attachCommittedSingleSelection(session);
  session.workflow.stage = "claim_evidence_contract";
  session.workflow.claimEvidenceContract = validClaimEvidence() as never;
  const artifact = {
    id: "data-need-unbound-cec",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Effective target title",
    overallStatus: "ready_for_derivation_plan_no_data_handoff",
    summary: "No post-source data handoff is required.",
    inputs: [],
    availableEvidenceIds: ["E1"],
    downstreamGeneratedEvidenceIds: [],
    blockers: [],
    userDataTemplate: [],
    recommendedNextStage: "Derivation Plan",
    repairRoutes: [],
  };
  let rejectedWithAuthorityFence = false;
  let rejectionMessage = "";
  try {
    await (
      service as unknown as {
        applyManualDataNeedCheckWithoutRepairRollback(
          session: ResearchSession,
          payload: { artifact: unknown; pdfLatex: string },
        ): Promise<ResearchSession>;
      }
    ).applyManualDataNeedCheckWithoutRepairRollback(session, {
        artifact,
        pdfLatex: "\\section*{Data-Need Check}",
      });
  } catch (error) {
    rejectionMessage = String((error as Error).message);
    rejectedWithAuthorityFence = /bound to the exact current Research Target|Claim-Evidence Contract/i
      .test(rejectionMessage);
  }
  const dataNeedJsonPath = path.join(
    root,
    "autophysicist-output",
    session.id,
    "data-need-check",
    "data-need-check.json",
  );
  const wroteArtifact = await fs.promises.stat(dataNeedJsonPath).then(() => true, () => false);
  try {
    assert.deepEqual(
      { rejectedWithAuthorityFence, wroteArtifact, rejectionMessage },
      {
        rejectedWithAuthorityFence: true,
        wroteArtifact: false,
        rejectionMessage: "Data-Need Check requires a readable JSON/TeX/PDF Claim-Evidence Contract bound to the exact current Research Target signature, acceptance ID, and artifact signature; regenerate Claim-Evidence before any model call.",
      },
    );
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("manual CEC rejects a stale Target artifact instead of stamping it with current Target binding", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "manual-cec-stale-target-"));
  const { service } = trackedServiceWithReadPrerequisitesBypassed();
  const session = sessionFixture(root);
  attachCommittedSingleSelection(session);
  const selectedIdea = session.workflow.ideas[0];
  const currentTarget = bindResearchTargetIdentityAuthority(validTarget(), {
    selectedIdeaId: selectedIdea.id,
    selectedIdeaTitle: selectedIdea.title,
    selectionContract: session.workflow.ideaSelectionContract,
    selectedIdea,
    noveltyAuthority: {
      upstreamEvidenceLevel: "abstract_metadata_review_complete",
      requiresProvisionalBoundary: true,
      unresolvedEvidenceItems: [],
      candidateBoardAuthorityVersion: "candidateBoardAuthority_v1:test",
      noveltyAuthorityVersion: "noveltyContextAuthority_v1:test",
    },
  });
  (
    service as unknown as {
      applyResearchTargetContractArtifactState(
        session: ResearchSession,
        selectedIdea: ResearchIdea,
        targetRecord: Record<string, unknown>,
      ): void;
      commitWorkflowIdeaArtifactBundle(...args: unknown[]): Promise<ResearchSession | undefined>;
    }
  ).applyResearchTargetContractArtifactState(session, selectedIdea, currentTarget);
  session.workflow.stage = "idea_selected";
  // Preserve every scientific/schema value while changing the exact serialized
  // Target artifact checksum. The engine acceptance hash is intentionally
  // byte/order sensitive, so a manual CEC must compare the mounted JSON against
  // validationGateTargetSignature instead of merely re-validating its science.
  const staleTarget = Object.fromEntries(
    Object.entries(structuredClone(currentTarget)).reverse(),
  );
  const staleTargetPath = path.join(root, "stale-target.json");
  const staleTargetTexPath = path.join(root, "stale-target.tex");
  const staleTargetPdfPath = path.join(root, "stale-target.pdf");
  await Promise.all([
    fs.promises.writeFile(staleTargetPath, JSON.stringify(staleTarget), "utf8"),
    fs.promises.writeFile(staleTargetTexPath, "\\section*{Stale Target}", "utf8"),
    fs.promises.writeFile(staleTargetPdfPath, "stale-target-pdf", "utf8"),
  ]);
  session.workflow.researchTargetContractJsonPath = staleTargetPath;
  session.workflow.researchTargetContractMarkdownPath = staleTargetTexPath;
  session.workflow.researchTargetContractPath = staleTargetPdfPath;
  let commitAttempted = false;
  (
    service as unknown as {
      commitWorkflowIdeaArtifactBundle(...args: unknown[]): Promise<ResearchSession | undefined>;
    }
  ).commitWorkflowIdeaArtifactBundle = async () => {
    commitAttempted = true;
    return session;
  };
  let rejectedByExactTargetFence = false;
  let rejectionMessage = "";
  try {
    await service.applyManualClaimEvidenceContract(session, {
      contract: validClaimEvidence(),
      pdfLatex: "\\section*{Claim-Evidence Contract}",
    });
  } catch (error) {
    rejectionMessage = String((error as Error).message);
    rejectedByExactTargetFence = /exact accepted Research Target|artifact signature|Target authority/i
      .test(rejectionMessage);
  }
  try {
    assert.equal(rejectedByExactTargetFence, true, rejectionMessage);
    assert.equal(commitAttempted, false);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("v4 note-omitted candidate files rebuild the same canonical registry and count as the complete records", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "novelty-candidates-v4-"));
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
    async saveSession(session: ResearchSession) {
      return session;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const loadAuthority = (
    service as unknown as {
      loadValidatedNoveltyAuthorityForResearchTarget(
        session: ResearchSession,
        idea: ResearchIdea,
      ): Promise<unknown>;
    }
  ).loadValidatedNoveltyAuthorityForResearchTarget.bind(service);
  const session = sessionFixture(root);
  try {
    attachCommittedSingleSelection(session);
    await writeAutomaticNoveltyAuthorityFixture(session, { candidateFileVersion: "v4" });
    const searchDirectory = path.join(
      root,
      "autophysicist-output",
      session.id,
      "idea-novelty-search",
    );
    const candidatePath = path.join(searchDirectory, "idea-1.json");
    const manifestPath = path.join(searchDirectory, "retrieval-manifest.json");
    const candidateFile = JSON.parse(
      await fs.promises.readFile(candidatePath, "utf8"),
    ) as { schemaVersion: string; references: Array<Record<string, unknown>> };
    const manifest = JSON.parse(await fs.promises.readFile(manifestPath, "utf8")) as {
      metadataCandidateCount: number;
    };
    const uniqueRecords = JSON.parse(
      await fs.promises.readFile(path.join(searchDirectory, "novelty-unique-records.json"), "utf8"),
    ) as { uniqueRecordGroupCount: number; groups: Array<{ records: unknown[] }> };
    assert.equal(candidateFile.schemaVersion, "autophysicist-idea-novelty-candidates-v4");
    assert.equal(candidateFile.references.length, 3);
    assert.ok(
      candidateFile.references.every((record) => !("note" in record) && typeof record.noteOmitted === "string"),
      "every fixture note is a derived twin and is persisted as an omission marker",
    );
    assert.equal(manifest.metadataCandidateCount, 2, "two anchors-plus-union records collapse to two papers");
    assert.equal(uniqueRecords.uniqueRecordGroupCount, manifest.metadataCandidateCount);
    assert.equal(
      uniqueRecords.groups.reduce((sum, group) => sum + group.records.length, 0),
      3,
      "every provider record is kept inside its group",
    );

    // The loader accepts the transport form: the registry it recomputes from the
    // restored records counts the same canonical papers the manifest recorded.
    await loadAuthority(session, session.workflow.ideas[0]);

    const restoredAuthorities = candidateFile.references.flatMap((record) => {
      const restored = restoreOmittedNoveltyReferenceNote(record) as unknown as {
        source?: string;
        title: string;
        url: string;
        note?: string;
      };
      const source = resolveFreshNoveltyMetadataAuthoritySource(restored.source);
      return source ? [buildNoveltySelectionEvidenceAuthority(restored, source)] : [];
    });
    const completeAuthorities = [
      {
        title: "A concrete related paper",
        url: "https://arxiv.org/abs/2501.00001",
        source: "arXiv",
        note: "The abstract reports the same system and a neighboring observable.",
        abstract: "The abstract reports the same system and a neighboring observable.",
      },
      {
        title: "A record whose note names a companion identifier",
        url: "https://arxiv.org/abs/2501.00009",
        source: "arXiv",
        abstract: "This abstract cites arXiv:2501.00010 as its companion record.",
        note: "This abstract cites arXiv:2501.00010 as its companion record.",
      },
      {
        title: "The companion record",
        url: "https://arxiv.org/abs/2501.00010",
        source: "INSPIRE literature search",
        journal: "Journal",
        year: "2025",
        abstract: "The companion abstract.",
        note: "Journal 2025 The companion abstract.",
      },
    ].map((record) => buildNoveltySelectionEvidenceAuthority(
      record,
      resolveFreshNoveltyMetadataAuthoritySource(record.source)!,
    ));
    assert.deepEqual(
      buildCanonicalNoveltyMetadataAnchorRegistry(restoredAuthorities),
      buildCanonicalNoveltyMetadataAnchorRegistry(completeAuthorities),
      "the registry rebuilt from the transport form is deep-equal to the complete-record registry",
    );

    // Without the omission markers the note cannot be restored, the alias union is lost,
    // and the recomputed count no longer matches the manifest: the loader must reject.
    const strippedReferences = candidateFile.references.map((record) => {
      const rest = { ...record };
      delete rest.noteOmitted;
      return rest;
    });
    await fs.promises.writeFile(
      candidatePath,
      JSON.stringify({ ...candidateFile, references: strippedReferences }),
      "utf8",
    );
    await assert.rejects(
      loadAuthority(session, session.workflow.ideas[0]),
      /metadataCandidateCount 2 does not match the 3 canonical paper identities/,
    );
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("legacy v3 candidate files with complete notes still validate unchanged", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "novelty-candidates-v3-"));
  const storage = {
    async loadSettings() {
      return { workspacePath: root };
    },
    async listSessions() {
      return [];
    },
    async saveSession(session: ResearchSession) {
      return session;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const loadAuthority = (
    service as unknown as {
      loadValidatedNoveltyAuthorityForResearchTarget(
        session: ResearchSession,
        idea: ResearchIdea,
      ): Promise<unknown>;
    }
  ).loadValidatedNoveltyAuthorityForResearchTarget.bind(service);
  const session = sessionFixture(root);
  try {
    attachCommittedSingleSelection(session);
    await writeAutomaticNoveltyAuthorityFixture(session, { candidateFileVersion: "v3" });
    const candidatePath = path.join(
      root,
      "autophysicist-output",
      session.id,
      "idea-novelty-search",
      "idea-1.json",
    );
    const candidateFile = JSON.parse(
      await fs.promises.readFile(candidatePath, "utf8"),
    ) as { schemaVersion?: string; references: Array<Record<string, unknown>> };
    assert.equal(candidateFile.schemaVersion, undefined);
    assert.ok(candidateFile.references.every((record) => typeof record.note === "string"));
    await loadAuthority(session, session.workflow.ideas[0]);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});
