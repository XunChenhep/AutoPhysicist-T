import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildArtifactJsonMaterializationDiffRecord,
  buildResearchIdeaSemanticSignature,
  collectArtifactJsonMaterializationDiff,
  materializeIdeaReportArtifactJson,
  materializeNoveltyContextArtifactJson,
  materializeResearchTargetContractArtifactJson,
  NOVELTY_CONTEXT_MESSAGES,
  RESEARCH_CONTRACT_FEASIBILITY_MESSAGES,
  validateNoveltyContextArtifactJson,
  validateResearchContractLoadBearingFeasibility,
} from "../src/services/orchestrator.js";
import type { ResearchIdea } from "../src/types.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function idea(id: string, title: string): ResearchIdea {
  const loadBearingFeasibility: NonNullable<ResearchIdea["loadBearingFeasibility"]> = {
    centralDeliverable: `Deliverable for ${title}`,
    dependencies: [{
      id: `LB-${id}`,
      description: `Dependency for ${title}`,
      role: "load-bearing authority",
      authorityStatus: "available_in_source",
      evidenceRoute: "Source Formula Ledger",
      failureConsequence: "The central claim cannot be made.",
    }],
    verdict: "plausible",
    rationale: `Feasibility rationale for ${title}`,
    journalLevelFallback: `Fallback for ${title}`,
    retargetTrigger: `Retarget trigger for ${title}`,
  };
  return {
    id,
    title,
    proposerModelId: "test",
    proposerLabel: "Test",
    summary: `Summary for ${title}`,
    motivation: `Motivation for ${title}`,
    firstStep: `First step for ${title}`,
    risks: `Risk for ${title}`,
    scientificTargetIdentityProjection: {
      schemaVersion: "scientificTargetIdentityProjection_v1",
      physicalSystem: `System for ${title}`,
      regime: `Regime for ${title}`,
      researchQuestion: `Research question for ${title}`,
      primaryObservableOrEstimand: `Observable for ${title}`,
      noveltyDeltaOverSource: `Delta for ${title}`,
      allowedClaims: [`Allowed claim for ${title}`],
      forbiddenClaims: [],
      centralDeliverable: loadBearingFeasibility.centralDeliverable,
      minimalPublishableProject: `Minimum project for ${title}`,
      journalTargetClass: "specialized_article",
      loadBearingScientificInterpretation: {
        feasibilityVerdict: loadBearingFeasibility.verdict,
        rationale: loadBearingFeasibility.rationale,
        criticalDependencies: loadBearingFeasibility.dependencies.map((dependency) => ({
          description: dependency.description,
          authorityStatus: dependency.authorityStatus,
          evidenceRoute: dependency.evidenceRoute,
          failureConsequence: dependency.failureConsequence,
        })),
      },
    },
    loadBearingFeasibility,
    aiScores: [],
    aggregateScore: { innovation: 0, researchValue: 0, feasibility: 0, total: 0 },
    rank: 1,
  } as unknown as ResearchIdea;
}

test("Novelty materialization injects the engine-held counts, status, signatures, and gap markers", () => {
  const ideas = [idea("idea-1", "Candidate one"), idea("idea-2", "Candidate two")];
  const apiAuthored: Record<string, unknown> = {
    abstractReview: { screenedCandidateCount: 101, riskFlaggedIdentifiers: [] },
    searchReliability: {
      retrievalManifestStatus: "partial_failure",
      providerFailureCount: 3,
      providerTruncationCount: 2,
      consequenceForNoveltyClaim: "authored consequence",
    },
    ideaAssessments: [
      { ideaId: "idea-1", ideaSemanticSignature: "stale-digest", standaloneRecommendation: "advance" },
      { ideaId: "unknown-idea", ideaSemanticSignature: "kept-as-authored" },
      "not-a-record",
    ],
    unresolvedSearchGaps: [
      "  [marker:a]   already   present ",
      "an API-authored gap",
      42,
    ],
  };
  const frozen = structuredClone(apiAuthored);
  const materialized = materializeNoveltyContextArtifactJson(apiAuthored, ideas, {
    targetNoveltyRecheck: false,
    retrievalFailureCount: 0,
    retrievalTruncationCount: 4,
    metadataCandidateCount: 71,
    requiredUnresolvedSearchGaps: ["[marker:a] already present", "[marker:b] new marker"],
    requireDualAxisAuthority: true,
  });
  assert.deepEqual(materialized.issues, []);
  assert.deepEqual(apiAuthored, frozen, "the API-authored artifact is never mutated");
  const accepted = materialized.artifactJson;
  assert.equal((accepted.abstractReview as Record<string, unknown>).screenedCandidateCount, 71);
  assert.deepEqual(accepted.searchReliability, {
    retrievalManifestStatus: "complete",
    providerFailureCount: 0,
    providerTruncationCount: 4,
    consequenceForNoveltyClaim: "authored consequence",
  });
  const assessments = accepted.ideaAssessments as Array<Record<string, unknown> | string>;
  assert.equal(
    (assessments[0] as Record<string, unknown>).ideaSemanticSignature,
    buildResearchIdeaSemanticSignature(ideas[0]),
  );
  assert.equal((assessments[0] as Record<string, unknown>).standaloneRecommendation, "advance");
  assert.equal((assessments[1] as Record<string, unknown>).ideaSemanticSignature, "kept-as-authored");
  assert.equal(assessments[2], "not-a-record");
  assert.deepEqual(accepted.unresolvedSearchGaps, [
    "  [marker:a]   already   present ",
    "an API-authored gap",
    42,
    "[marker:b] new marker",
  ]);
});

test("Novelty materialization leaves absent parents, unknown counts, and recheck signatures as authored", () => {
  const ideas = [idea("idea-1", "Candidate one")];
  const apiAuthored: Record<string, unknown> = {
    ideaAssessments: [{ ideaId: "idea-1", ideaSemanticSignature: "authored" }],
    abstractReview: { screenedCandidateCount: 5 },
  };
  const noCount = materializeNoveltyContextArtifactJson(apiAuthored, ideas, {
    targetNoveltyRecheck: true,
    retrievalFailureCount: 2,
  });
  assert.deepEqual(noCount.issues, []);
  assert.equal((noCount.artifactJson.abstractReview as Record<string, unknown>).screenedCandidateCount, 5);
  assert.equal(noCount.artifactJson.searchReliability, undefined);
  assert.equal(noCount.artifactJson.unresolvedSearchGaps, undefined);
  assert.equal(
    (noCount.artifactJson.ideaAssessments as Array<Record<string, unknown>>)[0].ideaSemanticSignature,
    "authored",
  );
  const legacyBoard = materializeNoveltyContextArtifactJson(
    { ideaAssessments: [{ ideaId: "idea-1", recommendation: "advance" }] },
    ideas,
    { targetNoveltyRecheck: false, retrievalFailureCount: 0 },
  );
  assert.equal(
    (legacyBoard.artifactJson.ideaAssessments as Array<Record<string, unknown>>)[0].ideaSemanticSignature,
    undefined,
    "a legacy single-axis board without the field never receives an injected signature",
  );
});

test("Novelty materialization on the recorded live repair request leaves only anchor-class defects", (t) => {
  const requestPath = path.join(
    repoRoot,
    "app-data",
    "live-api",
    "claude",
    "done",
    "req-1787774247761.json",
  );
  if (!fs.existsSync(requestPath)) {
    t.skip("recorded live request is not present in this checkout");
    return;
  }
  const request = JSON.parse(fs.readFileSync(requestPath, "utf8")) as { prompt: string };
  const prompt = request.prompt;
  const previousMarker = "Previous API-authored artifactJson:";
  const previousIndex = prompt.indexOf(previousMarker);
  const defectsMarker = "Mechanical defects to repair:";
  const defectsIndex = prompt.indexOf(defectsMarker);
  assert.ok(previousIndex > 0 && defectsIndex > 0 && defectsIndex < previousIndex);
  const apiAuthored = JSON.parse(
    prompt.slice(previousIndex + previousMarker.length),
  ) as Record<string, unknown>;
  const recordsMarker = "Complete current idea records:";
  const recordsStart = prompt.indexOf(recordsMarker);
  const recordsEnd = prompt.indexOf("The repeated sourcePaperSummary fields", recordsStart);
  assert.ok(recordsStart > 0 && recordsEnd > recordsStart);
  const ideaRecords = JSON.parse(
    prompt.slice(recordsStart + recordsMarker.length, recordsEnd),
  ) as Array<Record<string, unknown>>;
  const ideas = ideaRecords as unknown as ResearchIdea[];
  for (const record of ideaRecords) {
    assert.equal(
      buildResearchIdeaSemanticSignature(record as unknown as ResearchIdea),
      record.ideaSemanticSignature,
      "the recorded supplied signature is reproducible from the recorded projection",
    );
  }
  const defectLines = prompt
    .slice(defectsIndex + defectsMarker.length, previousIndex)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2));
  const readTrailingInteger = (pattern: RegExp): number | undefined => {
    const match = defectLines.map((line) => line.match(pattern)).find(Boolean);
    return match ? Number(match[1]) : undefined;
  };
  const metadataCandidateCount = readTrailingInteger(
    /^abstractReview\.screenedCandidateCount must equal the recorded metadata candidate count (\d+)\.$/,
  );
  const retrievalTruncationCount = readTrailingInteger(
    /^searchReliability\.providerTruncationCount must equal the recorded provider truncation count (\d+)\.$/,
  );
  const retrievalFailureCount = readTrailingInteger(
    /^searchReliability\.providerFailureCount must equal the recorded provider failure count (\d+)\.$/,
  ) ?? Number((apiAuthored.searchReliability as Record<string, unknown>).providerFailureCount);
  const gapPrefix = "unresolvedSearchGaps must include the exact mechanically required retrieval gap: ";
  const requiredUnresolvedSearchGaps = defectLines
    .filter((line) => line.startsWith(gapPrefix))
    .map((line) => line.slice(gapPrefix.length));
  assert.ok(metadataCandidateCount !== undefined && retrievalTruncationCount !== undefined);
  assert.ok(requiredUnresolvedSearchGaps.length > 0);
  const options = {
    targetNoveltyRecheck: false,
    retrievalFailureCount,
    retrievalTruncationCount,
    metadataCandidateCount,
    metadataEvidenceAuthorities: [],
    requiredUnresolvedSearchGaps,
    requireDualAxisAuthority: true,
  };
  const echoDefectPattern =
    /screenedCandidateCount|providerFailureCount|providerTruncationCount|retrievalManifestStatus|unresolvedSearchGaps|ideaSemanticSignature/;
  const before = validateNoveltyContextArtifactJson(apiAuthored, ideas, options);
  assert.ok(
    before.includes(NOVELTY_CONTEXT_MESSAGES.screenedCandidateCountMustEqualRecorded(metadataCandidateCount)),
  );
  assert.ok(before.some((issue) => issue.includes("providerTruncationCount")));
  for (const gap of requiredUnresolvedSearchGaps) {
    assert.ok(before.includes(NOVELTY_CONTEXT_MESSAGES.unresolvedSearchGapsMustIncludeRequiredGap(gap)));
  }
  const materialized = materializeNoveltyContextArtifactJson(apiAuthored, ideas, options);
  assert.deepEqual(materialized.issues, []);
  const after = validateNoveltyContextArtifactJson(materialized.artifactJson, ideas, options);
  assert.ok(after.length > 0, "anchor defects are scientific and must still reach the API");
  assert.deepEqual(
    after.filter((issue) => echoDefectPattern.test(issue)),
    [],
    "no engine-held echo field remains a defect after materialization",
  );
  assert.ok(
    after.every((issue) => /anchor|riskAdvisories|riskFlaggedIdentifiers/i.test(issue)),
    `only anchor-class defects remain: ${after.join(" | ")}`,
  );
  // The API-authored gaps are preserved verbatim and the engine markers are unioned in.
  const acceptedGaps = materialized.artifactJson.unresolvedSearchGaps as string[];
  for (const gap of apiAuthored.unresolvedSearchGaps as string[]) {
    assert.ok(acceptedGaps.includes(gap));
  }
  for (const gap of requiredUnresolvedSearchGaps) {
    assert.ok(acceptedGaps.includes(gap));
  }
  const diff = collectArtifactJsonMaterializationDiff(apiAuthored, materialized.artifactJson);
  assert.ok(diff.some((entry) => entry.path === "artifactJson.abstractReview.screenedCandidateCount"));
  assert.ok(diff.every((entry) => echoDefectPattern.test(entry.path)));
});

test("Target materialization copies the accepted advisories unless a high advisory was omitted", () => {
  const expectedAdvisories = [
    {
      identifier: "arxiv:2401.00001",
      title: "Neighboring work one",
      riskLevel: "high",
      reason: "The neighbor may absorb the delta.",
      humanVerificationRecommendation: "Inspect before submission.",
    },
    {
      identifier: "arxiv:2401.00002",
      title: "Neighboring work two",
      riskLevel: "medium",
      reason: "Bounded overlap.",
      humanVerificationRecommendation: "Optional inspection.",
    },
  ];
  const expectedIdentity = {
    noveltyAuthority: {
      upstreamEvidenceLevel: "abstract_metadata_review_complete",
      requiresProvisionalBoundary: true,
      unresolvedEvidenceItems: [],
      riskAdvisories: expectedAdvisories,
    },
  };
  const transcribed: Record<string, unknown> = {
    noveltyRiskAdvisories: [
      { identifier: " arxiv:2401.00001 ", title: "Neighboring  work one", riskLevel: "high", reason: "shortened", humanVerificationRecommendation: "x" },
    ],
    allowedClaims: ["authored claim"],
  };
  const frozen = structuredClone(transcribed);
  assert.ok(
    validateResearchContractLoadBearingFeasibility(transcribed, expectedIdentity)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.riskAdvisoriesMustPreserveAcceptedCheck),
  );
  const materialized = materializeResearchTargetContractArtifactJson(transcribed, expectedIdentity);
  assert.deepEqual(materialized.issues, []);
  assert.deepEqual(transcribed, frozen);
  assert.deepEqual(materialized.artifactJson.noveltyRiskAdvisories, expectedAdvisories);
  assert.deepEqual(materialized.artifactJson.allowedClaims, ["authored claim"]);
  assert.ok(
    !validateResearchContractLoadBearingFeasibility(materialized.artifactJson, expectedIdentity)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.riskAdvisoriesMustPreserveAcceptedCheck),
  );

  // A high advisory listed under a case or prefix variant of the accepted identifier is
  // still listed: identity is canonical, and the injected list is the accepted one verbatim.
  for (const variant of ["arXiv:2401.00001", "ARXIV: 2401.00001", "https://arxiv.org/abs/2401.00001v2"]) {
    const variantRecord: Record<string, unknown> = {
      noveltyRiskAdvisories: [{ ...expectedAdvisories[0], identifier: variant }],
    };
    const injected = materializeResearchTargetContractArtifactJson(variantRecord, expectedIdentity);
    assert.deepEqual(injected.artifactJson.noveltyRiskAdvisories, expectedAdvisories, variant);
    assert.ok(
      !validateResearchContractLoadBearingFeasibility(injected.artifactJson, expectedIdentity)
        .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.riskAdvisoriesMustPreserveAcceptedCheck),
      variant,
    );
  }

  const omitsHigh: Record<string, unknown> = {
    noveltyRiskAdvisories: [expectedAdvisories[1]],
  };
  const untouched = materializeResearchTargetContractArtifactJson(omitsHigh, expectedIdentity);
  assert.equal(untouched.artifactJson, omitsHigh, "a missing high advisory is a repair, not an injection");
  assert.ok(
    validateResearchContractLoadBearingFeasibility(untouched.artifactJson, expectedIdentity)
      .includes(RESEARCH_CONTRACT_FEASIBILITY_MESSAGES.riskAdvisoriesMustPreserveAcceptedCheck),
  );

  const noHighExpected = {
    noveltyAuthority: { ...expectedIdentity.noveltyAuthority, riskAdvisories: [expectedAdvisories[1]] },
  };
  const omittedField = materializeResearchTargetContractArtifactJson({}, noHighExpected);
  assert.deepEqual(omittedField.artifactJson.noveltyRiskAdvisories, [expectedAdvisories[1]]);

  const noAuthority = materializeResearchTargetContractArtifactJson(omitsHigh, {
    noveltyAuthority: { ...expectedIdentity.noveltyAuthority, riskAdvisories: undefined },
  });
  assert.equal(noAuthority.artifactJson, omitsHigh);
  assert.equal(materializeResearchTargetContractArtifactJson(omitsHigh, undefined).artifactJson, omitsHigh);
});

test("Idea Report materialization projects constituent and companion advisories from the accepted check", () => {
  const advisory = (identifier: string) => ({
    identifier,
    title: `Neighboring work ${identifier}`,
    riskLevel: "medium",
    reason: `Reason ${identifier}`,
    humanVerificationRecommendation: `Recommendation ${identifier}`,
  });
  const noveltyArtifactJson = {
    ideaAssessments: [
      {
        ideaId: "idea-1",
        closestLiteratureAnchors: [{ identifier: "arXiv:2401.00001" }, { url: "https://arxiv.org/abs/2401.00003" }],
      },
      { ideaId: "idea-2", closestLiteratureAnchors: [{ identifier: "arxiv:2401.00002" }] },
    ],
    riskAdvisories: [
      advisory("arxiv:2401.00001"),
      advisory("arxiv:2401.00002"),
      advisory("arxiv:2401.00003"),
      advisory("arxiv:2401.00004"),
    ],
  };
  const report: Record<string, unknown> = {
    ideaSelectionContract: {
      schemaVersion: "autophysicist-idea-selection-v2",
      constituents: [
        { ideaId: "idea-1", riskAdvisories: [], contribution: "authored" },
        { ideaId: "idea-missing", riskAdvisories: ["kept"] },
        "not-a-record",
      ],
      companionSections: [
        { ideaId: "idea-2", riskAdvisories: [advisory("arxiv:2401.00004")], sectionScope: "authored" },
      ],
    },
  };
  const frozen = structuredClone(report);
  const materialized = materializeIdeaReportArtifactJson(report, {
    expectedStage: "post_novelty_context",
    noveltyArtifactJson,
  });
  assert.deepEqual(materialized.issues, []);
  assert.deepEqual(report, frozen);
  const contract = materialized.artifactJson.ideaSelectionContract as Record<string, unknown>;
  const constituents = contract.constituents as Array<Record<string, unknown> | string>;
  assert.deepEqual(
    (constituents[0] as Record<string, unknown>).riskAdvisories,
    [advisory("arxiv:2401.00001"), advisory("arxiv:2401.00003")],
  );
  assert.equal((constituents[0] as Record<string, unknown>).contribution, "authored");
  assert.deepEqual((constituents[1] as Record<string, unknown>).riskAdvisories, ["kept"]);
  assert.equal(constituents[2], "not-a-record");
  const companions = contract.companionSections as Array<Record<string, unknown>>;
  assert.deepEqual(companions[0].riskAdvisories, [advisory("arxiv:2401.00002")]);
  assert.equal(companions[0].sectionScope, "authored");

  const v1 = structuredClone(report);
  (v1.ideaSelectionContract as Record<string, unknown>).schemaVersion = "autophysicist-idea-selection-v1";
  assert.equal(
    materializeIdeaReportArtifactJson(v1, { expectedStage: "post_novelty_context", noveltyArtifactJson }).artifactJson,
    v1,
  );
  assert.equal(
    materializeIdeaReportArtifactJson(report, { expectedStage: "idea_generation", noveltyArtifactJson }).artifactJson,
    report,
  );
  assert.equal(
    materializeIdeaReportArtifactJson(report, { expectedStage: "post_novelty_context" }).artifactJson,
    report,
  );
});

test("materialization diff lists only leaf paths whose accepted value differs", () => {
  assert.deepEqual(collectArtifactJsonMaterializationDiff({ a: 1, b: [1, 2] }, { a: 1, b: [1, 2] }), []);
  assert.deepEqual(
    collectArtifactJsonMaterializationDiff(
      { a: { count: 1 }, gaps: ["x"], kept: "same", removed: "value" },
      { a: { count: 2 }, gaps: ["x", "y"], kept: "same", added: true },
    ),
    [
      { path: "artifactJson.a.count", apiAuthored: 1, accepted: 2 },
      { path: "artifactJson.added", apiAuthored: undefined, accepted: true },
      { path: "artifactJson.gaps[1]", apiAuthored: undefined, accepted: "y" },
      { path: "artifactJson.removed", apiAuthored: "value", accepted: undefined },
    ],
  );
  assert.deepEqual(
    collectArtifactJsonMaterializationDiff({ a: [1] }, { a: { 0: 1 } }),
    [{ path: "artifactJson.a", apiAuthored: [1], accepted: { 0: 1 } }],
  );
});

test("materialization diff sidecar record is absent when nothing changed and digests long string leaves", () => {
  assert.equal(
    buildArtifactJsonMaterializationDiffRecord("Stage", { a: 1, b: ["x"] }, { a: 1, b: ["x"] }),
    undefined,
    "an identical accepted artifact yields no sidecar record",
  );
  const longText = "source text ".repeat(60);
  const record = buildArtifactJsonMaterializationDiffRecord(
    "Stage",
    { count: 1, entries: [{ exact: "short authored" }] },
    { count: 2, entries: [{ exact: longText }] },
    "2026-01-01T00:00:00.000Z",
  );
  assert.ok(record);
  assert.equal(record.schemaVersion, "autophysicist-artifact-materialization-diff-v1");
  assert.equal(record.stage, "Stage");
  assert.equal(record.recordedAt, "2026-01-01T00:00:00.000Z");
  assert.equal(record.entryCount, 2);
  assert.deepEqual(record.entries[0], { path: "artifactJson.count", apiAuthored: 1, accepted: 2 });
  assert.equal(record.entries[1]!.path, "artifactJson.entries[0].exact");
  assert.equal(record.entries[1]!.apiAuthored, "short authored", "short leaves are recorded verbatim");
  const digest = record.entries[1]!.accepted as Record<string, unknown>;
  assert.equal(digest.kind, "string_digest");
  assert.equal(digest.length, longText.length);
  assert.equal(digest.sha256, createHash("sha256").update(longText, "utf8").digest("hex"));
  assert.equal(digest.head, longText.slice(0, 120));
  assert.ok(!JSON.stringify(record).includes(longText), "the full long leaf is not copied into the sidecar");
});
