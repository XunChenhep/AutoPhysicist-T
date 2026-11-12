import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { jsonrepair } from "jsonrepair";
import ts from "typescript";
import {
  buildAnchoredLiteratureFallbackQueries,
  buildLiteratureSurveyQueryPrompt,
  buildNoveltyRetrievalGapVerdictPrompt,
  buildCanonicalNoveltyMetadataAnchorRegistry,
  buildNoveltySelectionEvidenceAuthority,
  buildResearchIdeaSemanticSignature,
  collectNoveltyZeroResultQueryBranches,
  collectNoveltyCitationSeedAuthorityIdentifiers,
  classifyNoveltyRetrievalGaps,
  compilePortableArxivSearchQuery,
  computeArxivRetryDelayMs,
  detectNoveltyCitationChainDirections,
  detectNoveltyOmittedRecordRequeryRequirement,
  fetchSemanticScholarCitationDirectionWithDiagnostics,
  isRetryableArxivHttpStatus,
  parseArxivSearchHtmlPage,
  parseLiteratureRetryAfterMs,
  analyzeLiteratureQueryRedundancy,
  formatWorkflowFailureReasonForOperator,
  mergeNoveltyMetadataReferences,
  planLiteratureSurveyQueries,
  retainNoveltyMetadataReferencesStratified,
  resolveNoveltyOmittedRecordRequeryDeclaration,
  resolveNoveltyOmittedRecordRequeryFulfillmentStatus,
  validateApiAuthoredNoveltyCitationSeedIdentifiers,
  validateNoveltyContextArtifactJson,
  IDEA_REPORT_MESSAGES,
  NOVELTY_CONTEXT_MESSAGES,
} from "../src/services/orchestrator.js";
import type { ResearchIdea } from "../src/types.js";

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
      physicalSystem: `Physical system for ${title}`,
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
    references: [],
    aiScores: [],
    aggregateScore: { novelty: 0, feasibility: 0, researchValue: 0, total: 0 },
  } as ResearchIdea;
}

function assessment(candidate: ResearchIdea, recommendation: "advance" | "reserve" | "reject") {
  return {
    ideaId: candidate.id,
    ideaTitle: candidate.title,
    noveltyStatus: recommendation === "advance" ? "provisionally_novel" : "incremental",
    deltaOverSource: "A concrete source-relative physical delta.",
    closestLiteratureAnchors: [{
      title: "A concrete related paper",
      identifier: "arXiv:2501.00001",
      url: "https://arxiv.org/abs/2501.00001",
      source: "fresh arXiv search",
      overlapDimension: "The observable overlaps, while the proposed regime differs.",
      evidenceStatus: "abstract_screened",
      riskLevel: "medium",
    }],
    overlapRisk: "The nearest work studies a related but non-identical question.",
    articlePotential: "A regular journal article if the minimum result package is completed.",
    recommendation,
    minimumResultPackage: ["One central calculation and its validation."],
  };
}

function noveltyArtifact(
  candidate: ResearchIdea,
  options: {
    status?: "complete" | "needs_human_review";
    noveltyStatus?: "provisionally_novel" | "incremental" | "too_close" | "needs_human_review";
    recommendation?: "advance" | "reserve" | "reject";
    noveltyEvidenceLevel?: "abstract_metadata_review_complete" | "abstract_metadata_review_partial";
  } = {},
) {
  const recommendation = options.recommendation ?? "advance";
  const candidateAssessment = assessment(candidate, recommendation);
  candidateAssessment.noveltyStatus = options.noveltyStatus ?? "provisionally_novel";
  return {
    status: options.status ?? "complete",
    ideaAssessments: [candidateAssessment],
    recommendedIdeaId: recommendation === "advance" ? candidate.id : "",
    recommendedIdeaTitle: recommendation === "advance" ? candidate.title : "",
    recommendationRationale: "A bounded evidence-grounded recommendation.",
    repairRoute: recommendation === "advance" ? "" : "Idea Generation",
    unresolvedSearchGaps: [],
    noveltyEvidenceLevel: options.noveltyEvidenceLevel ?? "abstract_metadata_review_complete",
    abstractReview: {
      authority: "title_abstract_structured_metadata_only",
      screenedCandidateCount: 1,
      riskFlaggedIdentifiers: [],
      nonExhaustiveBoundary: "No paper body was read; this is a bounded title/abstract/metadata screen.",
    },
    riskAdvisories: [],
    obligationDisposition: [],
    obligationClosure: [],
    searchReliability: {
      retrievalManifestStatus: "complete",
      providerFailureCount: 0,
      providerTruncationCount: 0,
      consequenceForNoveltyClaim: "No provider failure was recorded.",
    },
    coverage: {
      ideaIdsReviewed: [candidate.id],
      ideaTitlesReviewed: [candidate.title],
    },
  };
}

function abstractOnlyNoveltyArtifact(
  candidate: ResearchIdea,
  options: {
    evidenceLevel?: "abstract_metadata_review_complete" | "abstract_metadata_review_partial";
    providerFailureCount?: number;
    unresolvedSearchGaps?: string[];
  } = {},
) {
  const providerFailureCount = options.providerFailureCount ?? 0;
  return {
    status: "complete",
    ideaAssessments: [{
      ideaId: candidate.id,
      ideaTitle: candidate.title,
      noveltyStatus: "provisionally_novel",
      deltaOverSource: "The proposed observable is not reported in the screened title/abstract record.",
      closestLiteratureAnchors: [{
        title: "A strong neighboring result",
        identifier: "arXiv:2501.00001",
        url: "https://arxiv.org/abs/2501.00001",
        source: "fresh arXiv search",
        overlapDimension: "The abstract reports the same system and a neighboring observable.",
        evidenceStatus: "abstract_screened",
        riskLevel: "high",
      }],
      overlapRisk: "The strong neighbor may overlap more closely than its abstract reveals.",
      articlePotential: "The idea can advance as a provisional journal candidate with this risk disclosed.",
      recommendation: "advance",
      minimumResultPackage: ["One central calculation and an independent validation."],
    }],
    recommendedIdeaId: candidate.id,
    recommendedIdeaTitle: candidate.title,
    recommendationRationale: "The abstract-level screen supports a bounded advance, not an exhaustive novelty claim.",
    repairRoute: "",
    unresolvedSearchGaps: options.unresolvedSearchGaps ?? [],
    noveltyEvidenceLevel: options.evidenceLevel ?? "abstract_metadata_review_complete",
    abstractReview: {
      authority: "title_abstract_structured_metadata_only",
      screenedCandidateCount: 1,
      riskFlaggedIdentifiers: ["arXiv:2501.00001"],
      nonExhaustiveBoundary: "No paper body was read; the result is a non-exhaustive title/abstract/metadata screen.",
    },
    riskAdvisories: [{
      identifier: "arXiv:2501.00001",
      title: "A strong neighboring result",
      riskLevel: "high",
      reason: "The abstract is close enough that unobserved full-text details could narrow the claimed delta.",
      humanVerificationRecommendation: "Before submission, a human author should inspect this paper and narrow the claim if needed.",
    }],
    obligationDisposition: [],
    obligationClosure: [],
    searchReliability: {
      retrievalManifestStatus: providerFailureCount > 0 ? "partial_failure" : "complete",
      providerFailureCount,
      providerTruncationCount: 0,
      consequenceForNoveltyClaim: providerFailureCount > 0
        ? "The provisional novelty boundary is narrower because one metadata provider failed."
        : "The result remains provisional because this stage intentionally reads titles, abstracts, and metadata only.",
    },
    coverage: {
      ideaIdsReviewed: [candidate.id],
      ideaTitlesReviewed: [candidate.title],
    },
  };
}

// The shared abstract-only fixture keeps its strong neighbor at riskLevel "high" so the
// high-risk advisory rules stay exercised where they are the subject of the test. Tests that
// are about something else take this honestly downgraded instance instead: the anchor and its
// matching advisory row both move to "medium", while riskFlaggedIdentifiers stays intact so the
// advisory/flag reconciliation is still validated.
function mediumRiskAbstractOnlyNoveltyArtifact(
  ...args: Parameters<typeof abstractOnlyNoveltyArtifact>
) {
  const artifact = abstractOnlyNoveltyArtifact(...args);
  artifact.ideaAssessments[0].closestLiteratureAnchors[0].riskLevel = "medium";
  artifact.riskAdvisories[0].riskLevel = "medium";
  return artifact;
}

test("portable arXiv queries preserve every lexical unit with explicit conjunction", () => {
  assert.equal(
    compilePortableArxivSearchQuery(
      "holographic QCD complex chemical potential thermodynamic pressure integrability",
    ),
    'all:"holographic" AND all:"QCD" AND all:"complex" AND all:"chemical" AND all:"potential" AND all:"thermodynamic" AND all:"pressure" AND all:"integrability"',
  );
  assert.equal(
    compilePortableArxivSearchQuery('Lee Yang "complex chemical potential"'),
    'all:"Lee" AND all:"Yang" AND all:"complex chemical potential"',
  );
  assert.equal(
    compilePortableArxivSearchQuery("raw:ti:holographic AND abs:singularity"),
    "ti:holographic AND abs:singularity",
  );
});

test("literature query planning trusts a complete API plan without adding positional token chunks", () => {
  const apiQueries = Array.from({ length: 12 }, (_, index) =>
    `holographic QCD baryon thermodynamics facet-${index + 1}`,
  );
  const planned = planLiteratureSurveyQueries(
    apiQueries,
    ["Data-Driven Refinement of an Analytical Holographic Model for the QCD Phase Transition"],
    [
      "The model uses gradient descent, validates the equation of state against lattice results, " +
        "and predicts a phase boundary terminating at a critical endpoint.",
    ],
  );

  assert.deepEqual(planned.map((entry) => entry.query), apiQueries);
  assert.ok(planned.every((entry) => entry.origin === "api_authored"));
});

test("literature fallback queries retain a source signature instead of emitting generic four-token chunks", () => {
  const queries = buildAnchoredLiteratureFallbackQueries(
    ["Data-Driven Refinement of an Analytical Holographic Model for the QCD Phase Transition"],
    [
      "The Einstein-Maxwell-Dilaton model uses gradient descent, validates the resulting equation " +
        "of state against lattice results, and predicts a boundary terminating at a critical endpoint.",
    ],
    12,
  );

  assert.ok(queries.length >= 3);
  assert.ok(queries.every((query) => /\bQCD\b/.test(query) && /\bholographic\b/i.test(query)));
  for (const unsafeQuery of [
    "gradient descent validates resulting",
    "state against lattice results",
    "boundary terminating critical endpoint",
    "model phase transition",
  ]) {
    assert.equal(queries.some((query) => query.toLowerCase() === unsafeQuery), false);
  }
});

test("literature query guidance discloses lexical AND and requests alternatives without clipping API science", () => {
  const prompt = buildLiteratureSurveyQueryPrompt("Source synopsis", "Source identity", [], "article", []);
  assert.match(prompt, /lexical AND/);
  assert.match(prompt, /every whitespace-separated word or quoted phrase is required together/);
  assert.match(prompt, /alternatives as separate entries in this same queries array/);
  assert.match(prompt, /does not shorten, rank, or discard their scientific words/);
  assert.match(prompt, /at least 4 distinct non-empty queries/);
  const longAuthoredQuery = `Keep these author-selected lexical units ${"intermediate-constraint ".repeat(40)}TAIL_AUTHOR_TERM`;
  const apiQueries = [longAuthoredQuery, "SU-3 finite-density", "Fe-56 transition", "arxiv-2601.12345.tex author-intended identifier"];
  const planned = planLiteratureSurveyQueries(apiQueries, ["Source input"], ["Unused fallback"]);
  assert.deepEqual(planned.map((entry) => entry.query), apiQueries, "no first-N, word-ranking or metadata cleanup touches API queries");
});

test("literature fallback plan completeness counts unique normalized API strings", () => {
  const repeated = ["oscillator spectroscopy", " oscillator  spectroscopy ", "oscillator spectroscopy", "oscillator spectroscopy"];
  const planned = planLiteratureSurveyQueries(repeated, ["Precision oscillator spectroscopy"], ["calibration uncertainty response measurement"]);
  assert.deepEqual(planned.filter((entry) => entry.origin === "api_authored").map((entry) => entry.query), ["oscillator spectroscopy"]);
  assert.ok(planned.some((entry) => entry.origin === "anchored_fallback"), "four copies are not a complete four-query plan");
});

test("fallback query inputs discard file and locator metadata without discarding meaningful hyphenated terms", () => {
  const cleanSignature = ["SU-3 finite-density spectroscopy"];
  const cleanFacets = ["finite-density spectroscopy calibration uncertainty response"];
  const dirtySignature = ["SU-3 finite-density spectroscopy | arxiv-2601.12345.tex | https://arxiv.org/abs/2601.12345v2 | arXiv:2601.12345v2"];
  const dirtyFacets = ["finite-density spectroscopy calibration uncertainty response | source-notes.json | uploaded://document/fixture | https://example.invalid/download/arxiv-2601.12345.pdf"];
  const clean = buildAnchoredLiteratureFallbackQueries(cleanSignature, cleanFacets);
  const dirty = buildAnchoredLiteratureFallbackQueries(dirtySignature, dirtyFacets);
  assert.ok(clean.length > 0);
  assert.deepEqual(dirty, clean, "only mechanical transport tokens differ between these inputs");
  assert.ok(dirty.every((query) => query.includes("SU-3") && query.includes("finite-density")));
  assert.deepEqual(buildAnchoredLiteratureFallbackQueries(
    ["arxiv-2601.12345.tex | https://arxiv.org/abs/2601.12345v2"],
    ["source-notes.json | uploaded://document/fixture"],
  ), [], "a file identity alone is not a scientific fallback anchor");
});

test("arXiv public-search fallback preserves result identity, title, abstract, and totals", () => {
  const parsed = parseArxivSearchHtmlPage(`
    <h1>Showing 1&ndash;1 of 1 results</h1>
    <ol>
      <li class="arxiv-result">
        <p class="list-title"><a href="https://arxiv.org/abs/2501.01234">arXiv:2501.01234</a></p>
        <p class="title is-5 mathjax">A <span class="search-hit">Complex</span> QCD Result</p>
        <p class="authors">Authors: <a>Ada Example</a>, <a>Ben Example</a></p>
        <p class="is-size-7">Submitted 5 January, 2025</p>
        <p class="abstract mathjax">
          <span class="abstract-full mathjax">A thermodynamic &amp; branch analysis.
            <a class="is-size-7">Less</a>
          </span>
        </p>
      </li>
    </ol>
  `);

  assert.equal(parsed.recognized, true);
  assert.equal(parsed.pageItemCount, 1);
  assert.equal(parsed.totalAvailable, 1);
  assert.equal(parsed.references.length, 1);
  assert.deepEqual(
    {
      title: parsed.references[0].title,
      url: parsed.references[0].url,
      source: parsed.references[0].source,
      note: parsed.references[0].note,
      authors: parsed.references[0].authors,
      year: parsed.references[0].year,
    },
    {
      title: "A Complex QCD Result",
      url: "https://arxiv.org/abs/2501.01234",
      source: "arXiv",
      note: "A thermodynamic & branch analysis.",
      authors: "Ada Example and Ben Example",
      year: "2025",
    },
  );
});

test("citation seeds are API-authored from current-target authority, not historical advisories", () => {
  const contract = JSON.stringify({
    artifactJson: {
      projectTitle: "Current integrability target rooted in arXiv:2512.01836v2.",
      minimumPublishableDependencyGraph: {
        nodes: [{
          authorityOrEvidenceRoute:
            "Run backward-citation and forward-citation searches from method anchor arXiv:2405.02394.",
        }],
      },
      successCriteria: ["Compare against DOI 10.5555/current.7."],
      noveltyRiskAdvisories: [{
        identifier: "arXiv:1610.06124",
        note: "Immutable historical neighbor, not a current-target seed.",
      }],
      unresolvedNoveltyObligations: [
        "Immutable historical obligation mentioning DOI 10.5555/historical.9.",
      ],
      novelty_risk_advisories: [{ identifier: "DOI 10.5555/historical-snake.10" }],
    },
  });
  assert.deepEqual(detectNoveltyCitationChainDirections(contract), ["backward", "forward"]);
  const authorityIdentifiers = collectNoveltyCitationSeedAuthorityIdentifiers(contract, [{
    title: "Source authority alias",
    url: "https://arxiv.org/abs/2507.09113",
    source: "source bibliography",
    doi: "10.5555/source.8",
  }]);
  assert.deepEqual(authorityIdentifiers, [
    "arxiv:2512.01836",
    "arxiv:2405.02394",
    "doi:10.5555/current.7",
    "arxiv:2507.09113",
    "doi:10.5555/source.8",
  ]);
  assert.ok(!authorityIdentifiers.includes("arxiv:1610.06124"));
  assert.ok(!authorityIdentifiers.includes("doi:10.5555/historical.9"));
  assert.ok(!authorityIdentifiers.includes("doi:10.5555/historical-snake.10"));

  assert.deepEqual(
    validateApiAuthoredNoveltyCitationSeedIdentifiers(
      ["arXiv:2512.01836v2", "DOI:10.5555/current.7"],
      authorityIdentifiers,
      true,
    ),
    {
      identifiers: ["arxiv:2512.01836", "doi:10.5555/current.7"],
      issues: [],
      selectionStatus: "selected",
    },
  );
  assert.match(
    validateApiAuthoredNoveltyCitationSeedIdentifiers(
      ["arXiv:1610.06124"],
      authorityIdentifiers,
      true,
    ).issues.join(" "),
    /not registered in current-target contract\/source authority/,
  );
  assert.match(
    validateApiAuthoredNoveltyCitationSeedIdentifiers(
      authorityIdentifiers.slice(0, 4),
      authorityIdentifiers,
      true,
    ).issues.join(" "),
    /exceeds the maximum of 3/,
  );
  assert.deepEqual(
    validateApiAuthoredNoveltyCitationSeedIdentifiers(undefined, authorityIdentifiers, true),
    { identifiers: [], issues: [], selectionStatus: "omitted" },
  );
});

test("Semantic Scholar citation traversal preserves graph direction and canonical metadata", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = "";
  globalThis.fetch = (async (input) => {
    requestedUrl = String(input);
    return new Response(JSON.stringify({
      offset: 0,
      next: 20,
      data: [{
        citedPaper: {
          paperId: "0123456789abcdef0123456789abcdef01234567",
          title: "A Method Ancestor",
          abstract: "This abstract establishes the neighboring integrability method.",
          year: 2024,
          authors: [{ name: "Ada Example" }, { name: "Ben Example" }],
          externalIds: { ArXiv: "2405.02394v2", DOI: "10.5555/EXAMPLE.7" },
          venue: "Physical Review D",
        },
      }],
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const result = await fetchSemanticScholarCitationDirectionWithDiagnostics(
      "arXiv:2512.01836v2",
      "backward",
      20,
    );
    assert.match(requestedUrl, /\/paper\/ARXIV%3A2512\.01836\/references\?/);
    assert.match(requestedUrl, /limit=20/);
    assert.deepEqual(result.references[0], {
      title: "A Method Ancestor",
      url: "https://arxiv.org/abs/2405.02394",
      source: "Semantic Scholar backward citation search",
      abstract: "This abstract establishes the neighboring integrability method.",
      note: "Backward citation of arxiv:2512.01836. Physical Review D 2024",
      authors: "Ada Example and Ben Example",
      year: "2024",
      journal: "Physical Review D",
      doi: "10.5555/EXAMPLE.7",
    });
    assert.equal(result.execution.provider, "semantic_scholar");
    assert.equal(result.execution.status, "success");
    assert.equal(result.execution.retrievalComplete, false);
    assert.equal(result.execution.terminationReason, "configured_single_page");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("citation-graph relational seed notes never become child-paper identity aliases", () => {
  const childReferences = [
    {
      title: "First graph child",
      url: "https://arxiv.org/abs/2401.00001",
      doi: "10.5555/child.1",
      source: "Semantic Scholar backward citation search",
      note: "Backward citation of arxiv:2512.01836. Journal One 2024",
    },
    {
      title: "Second graph child",
      url: "https://arxiv.org/abs/2401.00002",
      doi: "10.5555/child.2",
      source: "Semantic Scholar backward citation search",
      note: "Backward citation of arxiv:2512.01836. Journal Two 2024",
    },
  ];
  const authorities = childReferences.map((reference) =>
    buildNoveltySelectionEvidenceAuthority(reference, "fresh citation-chain search"));
  assert.deepEqual(
    authorities.map((authority) => authority.identityAliases),
    [
      ["arxiv:2401.00001", "doi:10.5555/child.1"],
      ["arxiv:2401.00002", "doi:10.5555/child.2"],
    ],
    "the shared citation seed is provenance, never an alias of either graph child",
  );

  const registry = buildCanonicalNoveltyMetadataAnchorRegistry(authorities);
  assert.deepEqual(
    registry.map((entry) => entry.canonicalIdentifier),
    ["arxiv:2401.00001", "arxiv:2401.00002"],
    "two graph children that cite the same seed must remain two canonical papers",
  );
  assert.ok(
    registry.every((entry) => !entry.identityAliases.includes("arxiv:2512.01836")),
  );
});

test("Novelty retention gives keyword query/provider strata coverage before filling from citation graph", () => {
  const graphReferences = Array.from({ length: 50 }, (_, index) => ({
    title: `Citation graph neighbor ${index + 1}`,
    url: `https://arxiv.org/abs/24${String(index).padStart(2, "0")}.10001`,
    source: "Semantic Scholar backward citation search",
    note: "Backward citation of arxiv:2512.01836.",
  }));
  const keywordReferences = [
    {
      title: "Exact operator keyword neighbor",
      url: "https://arxiv.org/abs/2601.00001",
      source: "arXiv literature search",
    },
    {
      title: "Constructive repair keyword neighbor",
      url: "https://doi.org/10.5555/repair.2",
      doi: "10.5555/repair.2",
      source: "INSPIRE literature search",
    },
    {
      title: "First law keyword neighbor",
      url: "https://arxiv.org/abs/2601.00003",
      source: "arXiv literature search",
    },
  ];
  const result = retainNoveltyMetadataReferencesStratified(
    [
      {
        bucketId: "keyword:q1:arxiv",
        channel: "keyword",
        query: "integrability operator",
        provider: "arxiv",
        references: [keywordReferences[0]],
      },
      {
        bucketId: "keyword:q1:inspire",
        channel: "keyword",
        query: "integrability operator",
        provider: "inspire",
        references: [keywordReferences[1]],
      },
      {
        bucketId: "keyword:q2:arxiv",
        channel: "keyword",
        query: "first law exact differential",
        provider: "arxiv",
        references: [keywordReferences[2]],
      },
      {
        bucketId: "citation_graph:q1:semantic_scholar",
        channel: "citation_graph",
        query: "citation-chain:backward:arxiv:2512.01836",
        provider: "semantic_scholar",
        references: graphReferences,
      },
    ],
    40,
  );

  assert.equal(result.references.length, 40);
  assert.deepEqual(
    keywordReferences.map((reference) => reference.title).filter((title) =>
      result.references.some((reference) => reference.title === title)),
    keywordReferences.map((reference) => reference.title),
    "citation graph volume must not evict every API-authored keyword branch",
  );
  const keywordCoverage = result.audit.channelCoverage.find(
    (entry) => entry.channel === "keyword",
  );
  const graphCoverage = result.audit.channelCoverage.find(
    (entry) => entry.channel === "citation_graph",
  );
  assert.equal(keywordCoverage?.representedBucketCount, 3);
  assert.equal(keywordCoverage?.retainedCandidateCount, 3);
  assert.equal(graphCoverage?.retainedCandidateCount, 37);
  assert.equal(result.audit.retentionCapBound, true);
  assert.equal(result.audit.retentionCapDiscarded, 13);
  assert.deepEqual(result.audit.omittedRecordAudit.affectedBucketIds, [
    "citation_graph:q1:semantic_scholar",
  ]);
});

test("Novelty branch repair distinguishes confirmed zero results from provider failures", () => {
  const provider = (
    query: string,
    providerName: "arxiv" | "inspire",
    status: "success" | "zero_results" | "network_error",
  ) => ({
    provider: providerName,
    query,
    status,
    resultCount: status === "success" ? 1 : 0,
    elapsedMs: 1,
  });
  const branches = collectNoveltyZeroResultQueryBranches([
    {
      query: "successful sibling",
      references: [{ title: "Found", url: "https://arxiv.org/abs/2601.00001" }],
      providers: [provider("successful sibling", "arxiv", "success")],
    },
    {
      query: "confirmed empty axis",
      references: [],
      providers: [
        provider("confirmed empty axis", "arxiv", "zero_results"),
        provider("confirmed empty axis", "inspire", "zero_results"),
      ],
    },
    {
      query: "transport gap",
      references: [],
      providers: [
        provider("transport gap", "arxiv", "network_error"),
        provider("transport gap", "inspire", "zero_results"),
      ],
    },
  ]);
  assert.deepEqual(branches, ["confirmed empty axis"]);
});

test("explicit omitted-tail requery language is detected without treating generic search prose as a contract", () => {
  assert.equal(
    detectNoveltyOmittedRecordRequeryRequirement(
      "Requery the omitted provider tail and cap-discarded records through narrower branches.",
    ),
    true,
  );
  assert.equal(
    detectNoveltyOmittedRecordRequeryRequirement(
      "Run bounded searches and disclose any configured retention cap.",
    ),
    false,
  );
  assert.equal(
    detectNoveltyOmittedRecordRequeryRequirement(JSON.stringify({
      artifactJson: {
        unresolvedNoveltyObligations: [{
          limitation: "One provider execution was truncated before provider exhaustion.",
          requiredAction: "Re-run the truncated provider execution with narrower terms and screen the recovered tail.",
          validationStage: "Novelty Context Check",
        }],
      },
    })),
    true,
    "A legacy JSON contract remains detectable when one NVC obligation explicitly requires the requery.",
  );
  assert.equal(
    detectNoveltyOmittedRecordRequeryRequirement(JSON.stringify({
      noveltyRecheckRationale: "The consolidated target requires a dedicated bounded recheck.",
      unresolvedNoveltyObligations: [{
        limitation: "Prior candidates reached a retention cap and lower-ranked records were omitted.",
        requiredAction: "Execute target-specific bounded queries and record retained and omitted provider results.",
        validationStage: "Novelty Context Check",
      }],
      retargetTrigger: "If the geometry relation is trivial, rerun Idea Selection.",
    })),
    false,
    "Words from unrelated contract fields must not synthesize an omitted-tail requery obligation.",
  );
  assert.equal(
    detectNoveltyOmittedRecordRequeryRequirement(
      "Rerun Idea Selection later. Record retained and omitted provider results.",
    ),
    false,
    "The legacy fallback must not combine separate sentences into one requirement.",
  );
  assert.equal(
    detectNoveltyOmittedRecordRequeryRequirement(
      "Do not requery the omitted provider tail; run a new target-specific screen instead.",
    ),
    false,
  );
  assert.equal(
    detectNoveltyOmittedRecordRequeryRequirement(
      "Rerun the endpoint solver because the source uses a truncated series.",
    ),
    false,
  );
});

test("omitted-record requery intent prefers the structured boolean and preserves legacy text responses", () => {
  assert.deepEqual(
    resolveNoveltyOmittedRecordRequeryDeclaration(
      true,
      "A bounded target search with no required magic wording.",
    ),
    {
      declared: true,
      source: "structured_boolean",
    },
  );
  assert.deepEqual(
    resolveNoveltyOmittedRecordRequeryDeclaration(
      false,
      "Requery the omitted provider tail and cap-discarded records through narrower branches.",
    ),
    {
      declared: false,
      source: "structured_boolean",
    },
    "An explicit structured false must not be overridden by legacy prose.",
  );
  assert.deepEqual(
    resolveNoveltyOmittedRecordRequeryDeclaration(
      undefined,
      "Requery the omitted provider tail and cap-discarded records through narrower branches.",
    ),
    {
      declared: true,
      source: "legacy_text_fallback",
    },
    "Plans created before the structured field existed must remain valid.",
  );
  assert.deepEqual(
    resolveNoveltyOmittedRecordRequeryDeclaration(
      undefined,
      "Run bounded searches and disclose any configured retention cap.",
    ),
    {
      declared: false,
      source: "none",
    },
  );
  assert.deepEqual(
    resolveNoveltyOmittedRecordRequeryDeclaration(
      undefined,
      "This bounded revised-target recheck uses four complementary keyword branches. Broader seeds are deliberately omitted because their capped citation tails were already disclosed and are not needed for the current exact-target neighborhood.",
    ),
    {
      declared: false,
      source: "none",
    },
    "The historical smoke response did not claim to recover or requery omitted tails.",
  );
  assert.deepEqual(
    resolveNoveltyOmittedRecordRequeryDeclaration(
      "true",
      "Requery omitted records.",
    ),
    {
      declared: false,
      source: "invalid",
      validationIssue: "omittedRecordRequery must be a boolean when supplied.",
    },
  );
});

test("omitted-record requery fulfillment distinguishes required, executed, and non-required plans", () => {
  assert.equal(
    resolveNoveltyOmittedRecordRequeryFulfillmentStatus({
      requiredByContract: true,
      apiPlanDeclared: true,
      allPlannedQueriesExecuted: true,
    }),
    "executed_as_api_authored_plan",
  );
  assert.equal(
    resolveNoveltyOmittedRecordRequeryFulfillmentStatus({
      requiredByContract: true,
      apiPlanDeclared: false,
      allPlannedQueriesExecuted: true,
    }),
    "unfulfilled_requery_required",
  );
  assert.equal(
    resolveNoveltyOmittedRecordRequeryFulfillmentStatus({
      requiredByContract: true,
      apiPlanDeclared: true,
      allPlannedQueriesExecuted: false,
    }),
    "unfulfilled_requery_required",
  );
  assert.equal(
    resolveNoveltyOmittedRecordRequeryFulfillmentStatus({
      requiredByContract: false,
      apiPlanDeclared: true,
      allPlannedQueriesExecuted: true,
    }),
    "not_required",
  );
});

test("Novelty validation requires the exact engine-bound gap for an unfulfilled omitted-record requery", () => {
  const candidate = idea("idea-1", "Idea One");
  const artifact = mediumRiskAbstractOnlyNoveltyArtifact(candidate);
  artifact.noveltyEvidenceLevel = "abstract_metadata_review_partial";
  const requiredGap =
    "[omitted-record-requery:idea-1] Contract-required narrower requery remains unfulfilled: 7 retained-cap unique record(s) were omitted and 1 truncated provider execution(s) remain outside the screened evidence set.";

  const missing = validateNoveltyContextArtifactJson(artifact, [candidate], {
    targetNoveltyRecheck: false,
    retrievalFailureCount: 0,
    requiredUnresolvedSearchGaps: [requiredGap],
  });
  assert.ok(
    missing.includes(
      NOVELTY_CONTEXT_MESSAGES.unresolvedSearchGapsMustIncludeRequiredGap(requiredGap),
    ),
    missing.join("\n"),
  );

  artifact.unresolvedSearchGaps = [requiredGap];
  assert.deepEqual(
    validateNoveltyContextArtifactJson(artifact, [candidate], {
      targetNoveltyRecheck: false,
      retrievalFailureCount: 0,
      requiredUnresolvedSearchGaps: [requiredGap],
    }),
    [],
  );
});

test("target novelty recheck cannot advance while an engine-bound provider failure remains", () => {
  const candidate = idea("target-1", "Current Target");
  const artifact = mediumRiskAbstractOnlyNoveltyArtifact(candidate, {
    evidenceLevel: "abstract_metadata_review_partial",
    providerFailureCount: 1,
  });
  const requiredGap =
    "[provider-failure:target-1] 1 provider execution(s) failed; the failed branch cannot support absence claims.";
  artifact.unresolvedSearchGaps = [requiredGap];

  const advanceIssues = validateNoveltyContextArtifactJson(artifact, [candidate], {
    targetNoveltyRecheck: true,
    retrievalFailureCount: 1,
    requiredUnresolvedSearchGaps: [requiredGap],
  });
  assert.ok(
    advanceIssues.includes(NOVELTY_CONTEXT_MESSAGES.targetCannotAdvanceWithRetrievalGaps),
    advanceIssues.join("\n"),
  );

  artifact.ideaAssessments[0].recommendation = "reserve";
  artifact.repairRoute = "Research Contract";
  assert.deepEqual(
    validateNoveltyContextArtifactJson(artifact, [candidate], {
      targetNoveltyRecheck: true,
      retrievalFailureCount: 1,
      requiredUnresolvedSearchGaps: [requiredGap],
    }),
    [],
  );
});

// Exact routing-relevant receipt snapshot from req-1788771179299. It is deliberately
// frozen here rather than read from the live session, which continues after this test.
const realBoundedTargetRequeryReceipt = {
  ideaId: "36d12602-cb9f-41db-99d0-a1f358caed60",
  ideaTitle: "Identifiability of dense-matter continuations from baryon fluctuations",
  status: "complete",
  metadataCandidateCount: 40,
  providerFailureCount: 0,
  providerTruncationCount: 4,
  contractualCoverageComplete: true,
  coverageComplete: false,
  retentionCapBound: true,
  retentionCapDiscarded: 54,
  citationChain: { required: false, directions: [] },
  omittedRecordRequery: {
    requiredByContract: true,
    fulfillmentStatus: "executed_as_api_authored_plan",
    unfulfilledIdeaCount: 0,
    apiPlanDeclaredOmittedRecordRequery: true,
    apiPlanDeclarationSource: "structured_boolean",
    apiPlannedQueryCount: 4,
    apiPlannedQueryExecutionCount: 4,
    requiredUnresolvedSearchGap: "",
  },
  requiredUnresolvedSearchGaps: [
    "[provider-truncation:36d12602-cb9f-41db-99d0-a1f358caed60] 4 provider execution(s) stopped before provider exhaustion; their unscreened tails remain outside the novelty evidence set.",
  ],
  truncatedProviders: [
    { provider: "inspire", query: "holographic susceptibilities higher", status: "success", pageItemCount: 15, totalAvailable: 20, retrievalComplete: false, terminationReason: "configured_single_page" },
    { provider: "inspire", query: "QCD cumulants precision", status: "success", pageItemCount: 15, totalAvailable: 29, retrievalComplete: false, terminationReason: "configured_single_page" },
    { provider: "arxiv", query: "QCD Taylor convergence", status: "success", pageItemCount: 25, totalAvailable: 53, retrievalComplete: false, terminationReason: "configured_single_page" },
    { provider: "inspire", query: "QCD Taylor convergence", status: "success", pageItemCount: 15, totalAvailable: 99, retrievalComplete: false, terminationReason: "configured_single_page" },
  ],
};

function realBoundedTargetRequeryFixture() {
  const receipt = structuredClone(realBoundedTargetRequeryReceipt);
  const candidate = idea(receipt.ideaId, receipt.ideaTitle);
  // The scientific verdict here is a synthetic validator input, not an assertion
  // that the live target or its high-risk neighbors have passed scientific review.
  const artifact = mediumRiskAbstractOnlyNoveltyArtifact(candidate, {
    evidenceLevel: "abstract_metadata_review_partial",
    unresolvedSearchGaps: [...receipt.requiredUnresolvedSearchGaps],
  });
  artifact.abstractReview.screenedCandidateCount = receipt.metadataCandidateCount;
  artifact.searchReliability.providerTruncationCount = receipt.providerTruncationCount;
  artifact.searchReliability.consequenceForNoveltyClaim =
    "The four API-planned bounded queries executed successfully. Forty retained identities were screened; fifty-four cap-discarded identities and the provider tails were not screened, so no exhaustive absence claim is authorized.";
  const options = {
    targetNoveltyRecheck: true,
    retrievalFailureCount: receipt.providerFailureCount,
    retrievalTruncationCount: receipt.providerTruncationCount,
    metadataCandidateCount: receipt.metadataCandidateCount,
    requiredUnresolvedSearchGaps: [...receipt.requiredUnresolvedSearchGaps],
  };
  return { receipt, candidate, artifact, options };
}

test("real 9299 fulfilled bounded requery keeps every warning without mechanically forcing target reserve", () => {
  const { receipt, candidate, artifact, options } = realBoundedTargetRequeryFixture();
  const before = JSON.stringify({ receipt, artifact, options });
  assert.equal(receipt.omittedRecordRequery.apiPlannedQueryExecutionCount, receipt.omittedRecordRequery.apiPlannedQueryCount);
  assert.ok(receipt.truncatedProviders.every(provider => provider.status === "success" && provider.terminationReason === "configured_single_page"));
  assert.equal(receipt.contractualCoverageComplete, true);
  assert.equal(receipt.coverageComplete, false);
  assert.deepEqual(classifyNoveltyRetrievalGaps(options), {
    boundedCoverageWarnings: receipt.requiredUnresolvedSearchGaps,
    blockingRetrievalGaps: [],
    preventsTargetAdvance: false,
  });
  assert.deepEqual(validateNoveltyContextArtifactJson(artifact, [candidate], options), []);
  const prompt = buildNoveltyRetrievalGapVerdictPrompt(options);
  assert.match(prompt, /warnings alone do not force reserve/);
  assert.match(prompt, /partial, non-exhaustive/);
  assert.match(prompt, /do not claim the omitted tails were screened/);
  assert.doesNotMatch(prompt, /cannot receive recommendation=advance/);
  assert.equal(JSON.stringify({ receipt, artifact, options }), before, "Classification cannot rewrite a receipt, scientific verdict or mandatory warning.");
});

test("bounded target coverage still requires exact warning disclosure, counts and partial evidence", () => {
  const { candidate, artifact, options } = realBoundedTargetRequeryFixture();
  artifact.unresolvedSearchGaps = [];
  assert.ok(validateNoveltyContextArtifactJson(artifact, [candidate], options).includes(
    NOVELTY_CONTEXT_MESSAGES.unresolvedSearchGapsMustIncludeRequiredGap(options.requiredUnresolvedSearchGaps[0]),
  ));
  artifact.unresolvedSearchGaps = [...options.requiredUnresolvedSearchGaps];
  artifact.noveltyEvidenceLevel = "abstract_metadata_review_complete";
  assert.ok(validateNoveltyContextArtifactJson(artifact, [candidate], options).some(issue => issue.includes("noveltyEvidenceLevel")));
  artifact.noveltyEvidenceLevel = "abstract_metadata_review_partial";
  artifact.searchReliability.providerTruncationCount = 0;
  assert.ok(validateNoveltyContextArtifactJson(artifact, [candidate], options).some(issue => issue.includes("providerTruncationCount")));
});

test("mixed bounded coverage cannot hide provider failure, unmet requery or required citation work", () => {
  for (const [gap, failureCount] of [
    ["[provider-failure:target-1] 1 provider execution(s) failed.", 1],
    ["[omitted-record-requery:target-1] Contract-required narrower requery remains unfulfilled.", 0],
    ["[citation-seed-gap:target-1] Required citation-graph request lacks a traversable current-target seed.", 1],
    ["[keyword-branch-requery:target-1] Replacement query was not executed.", 0],
    ["[unknown-contract-gap:target-1] A newly introduced engine-bound obligation remains incomplete.", 0],
  ] as const) {
    const { candidate, artifact, options } = realBoundedTargetRequeryFixture();
    options.requiredUnresolvedSearchGaps.push(gap);
    options.retrievalFailureCount = failureCount;
    artifact.searchReliability.providerFailureCount = failureCount;
    artifact.searchReliability.retrievalManifestStatus = failureCount ? "partial_failure" : "complete";
    // Even omitting the hard marker from model-authored prose cannot hide the
    // trusted option/manifest authority from either the prompt or the validator.
    assert.deepEqual(classifyNoveltyRetrievalGaps(options).blockingRetrievalGaps, [gap]);
    assert.ok(validateNoveltyContextArtifactJson(artifact, [candidate], options).includes(NOVELTY_CONTEXT_MESSAGES.targetCannotAdvanceWithRetrievalGaps));
    assert.match(buildNoveltyRetrievalGapVerdictPrompt(options), /cannot receive recommendation=advance/);
    artifact.unresolvedSearchGaps.push(gap);
    artifact.ideaAssessments[0].recommendation = "reserve";
    artifact.repairRoute = "Research Contract";
    assert.deepEqual(validateNoveltyContextArtifactJson(artifact, [candidate], options), [], gap);
  }
});

test("unknown or count-unsupported truncation-like text cannot relabel a hard receipt gap", () => {
  const { options } = realBoundedTargetRequeryFixture();
  const genuineWarning = options.requiredUnresolvedSearchGaps[0];
  for (const alteredGap of [
    `${genuineWarning} A required citation query failed.`,
    genuineWarning.replace("4 provider", "5 provider"),
    genuineWarning.replace("provider-truncation", "provider-failure"),
  ]) {
    const altered = { ...options, requiredUnresolvedSearchGaps: [alteredGap] };
    assert.deepEqual(classifyNoveltyRetrievalGaps(altered).boundedCoverageWarnings, []);
    assert.equal(classifyNoveltyRetrievalGaps(altered).preventsTargetAdvance, true);
    assert.match(buildNoveltyRetrievalGapVerdictPrompt(altered), /cannot receive recommendation=advance/);
  }
  assert.equal(classifyNoveltyRetrievalGaps({ ...options, retrievalTruncationCount: 0 }).preventsTargetAdvance, true);
  assert.equal(classifyNoveltyRetrievalGaps({ ...options, requiredUnresolvedSearchGaps: [], retrievalFailureCount: 1 }).preventsTargetAdvance, true);
});

test("bounded coverage exception neither approves a live reserve nor weakens high-risk neighbor ownership", () => {
  const { candidate, artifact, options } = realBoundedTargetRequeryFixture();
  artifact.ideaAssessments[0].recommendation = "reserve";
  artifact.repairRoute = "Research Contract";
  assert.deepEqual(validateNoveltyContextArtifactJson(artifact, [candidate], options), []);
  assert.equal(artifact.ideaAssessments[0].recommendation, "reserve");
  artifact.ideaAssessments[0].recommendation = "advance";
  artifact.repairRoute = "";
  artifact.ideaAssessments[0].closestLiteratureAnchors[0].riskLevel = "high";
  artifact.riskAdvisories[0].riskLevel = "high";
  const issues = validateNoveltyContextArtifactJson(artifact, [candidate], options);
  assert.ok(issues.some(issue => issue.includes("High-risk anchor")), issues.join("\n"));
  assert.ok(!issues.includes(NOVELTY_CONTEXT_MESSAGES.targetCannotAdvanceWithRetrievalGaps));
});

test("Novelty Context Check accepts a complete mechanically consistent idea board", () => {
  const ideas = [idea("idea-1", "Idea One"), idea("idea-2", "Idea Two")];
  const artifact = {
    status: "complete",
    ideaAssessments: [
      assessment(ideas[0], "advance"),
      assessment(ideas[1], "reserve"),
    ],
    recommendedIdeaId: ideas[0].id,
    recommendedIdeaTitle: ideas[0].title,
    recommendationRationale: "Idea One has the strongest source-relative contribution.",
    repairRoute: "",
    unresolvedSearchGaps: [],
    noveltyEvidenceLevel: "abstract_metadata_review_complete",
    abstractReview: {
      authority: "title_abstract_structured_metadata_only",
      screenedCandidateCount: 1,
      riskFlaggedIdentifiers: [],
      nonExhaustiveBoundary: "No paper body was read; this is a bounded title/abstract/metadata screen.",
    },
    riskAdvisories: [],
    obligationDisposition: [],
    obligationClosure: [],
    searchReliability: {
      retrievalManifestStatus: "complete",
      providerFailureCount: 0,
      providerTruncationCount: 0,
      consequenceForNoveltyClaim: "The assessment remains provisional rather than exhaustive.",
    },
    coverage: {
      ideaIdsReviewed: ideas.map((entry) => entry.id),
      ideaTitlesReviewed: ideas.map((entry) => entry.title),
    },
  };

  assert.deepEqual(
    validateNoveltyContextArtifactJson(artifact, ideas, {
      targetNoveltyRecheck: false,
      retrievalFailureCount: 0,
    }),
    [],
  );
});

test("canonical novelty metadata registry normalizes aliases without losing the exact title/source row", () => {
  const registry = buildCanonicalNoveltyMetadataAnchorRegistry([
    {
      title: "A concrete related paper",
      source: "fresh arXiv search",
      identityAliases: ["https://doi.org/10.1234/example.1"],
      abstractAvailable: true,
    },
    {
      title: "A concrete related paper",
      source: "fresh arXiv search",
      identityAliases: ["arXiv:2501.00001", "doi:10.1234/example.1"],
      abstractAvailable: true,
    },
  ]);

  assert.deepEqual(registry, [{
    canonicalIdentifier: "arxiv:2501.00001",
    title: "A concrete related paper",
    source: "fresh arXiv search",
    identityAliases: ["arxiv:2501.00001", "doi:10.1234/example.1"],
    abstractAvailable: true,
  }]);
});

test("a DOI suffix that resembles an arXiv ID remains a distinct canonical paper", () => {
  const registry = buildCanonicalNoveltyMetadataAnchorRegistry([
    {
      title: "Paper identified by DOI",
      source: "fresh INSPIRE search",
      identityAliases: [
        "https://doi.org/10.4321/2501.12345",
        "doi:10.4321/2501.12345",
      ],
      abstractAvailable: true,
    },
    {
      title: "Different paper identified by arXiv",
      source: "fresh arXiv search",
      identityAliases: [
        "arXiv:2501.12345",
        "https://arxiv.org/abs/2501.12345v2",
      ],
      abstractAvailable: true,
    },
  ]);

  const doiPaper = registry.find((entry) => entry.title === "Paper identified by DOI");
  const arxivPaper = registry.find(
    (entry) => entry.title === "Different paper identified by arXiv",
  );
  assert.equal(doiPaper?.canonicalIdentifier, "doi:10.4321/2501.12345");
  assert.deepEqual(doiPaper?.identityAliases, ["doi:10.4321/2501.12345"]);
  assert.equal(arxivPaper?.canonicalIdentifier, "arxiv:2501.12345");
  assert.deepEqual(arxivPaper?.identityAliases, ["arxiv:2501.12345"]);
});

test("the production novelty authority builder never promotes arXiv-shaped DOI or prose suffixes to aliases", () => {
  const doiAuthority = buildNoveltySelectionEvidenceAuthority(
    {
      title: "DOI paper whose title repeats 2501.12345",
      url: "https://doi.org/10.4321/2501.12345",
      doi: "10.4321/2501.12345",
      note: "Provider note repeats DOI 10.4321/2501.12345 and bare suffix 2501.12345.",
    },
    "fresh INSPIRE search",
  );
  assert.deepEqual(doiAuthority.identityAliases, ["doi:10.4321/2501.12345"]);

  const proseOnlyAuthority = buildNoveltySelectionEvidenceAuthority(
    {
      title: "Provider title containing DOI 10.9876/2501.12345",
      url: "https://inspirehep.net/literature/12345",
      note: "Unscoped provider number 2501.12345 is not an arXiv declaration.",
    },
    "fresh INSPIRE search",
  );
  assert.deepEqual(proseOnlyAuthority.identityAliases, [
    "https://inspirehep.net/literature/12345",
  ]);

  const arxivUrlAuthority = buildNoveltySelectionEvidenceAuthority(
    {
      title: "Real arXiv URL",
      url: "https://arxiv.org/pdf/2501.12345v4.pdf",
    },
    "fresh arXiv search",
  );
  assert.deepEqual(arxivUrlAuthority.identityAliases, ["arxiv:2501.12345"]);
  assert.deepEqual(
    buildCanonicalNoveltyMetadataAnchorRegistry([doiAuthority, arxivUrlAuthority])
      .map((entry) => entry.canonicalIdentifier),
    ["arxiv:2501.12345", "doi:10.4321/2501.12345"],
    "builder output must keep the DOI paper and the real arXiv paper in separate union components",
  );

  const arxivPrefixAuthority = buildNoveltySelectionEvidenceAuthority(
    {
      title: "Provider-hosted record for arXiv:2501.12345v3",
      url: "https://inspirehep.net/literature/67890",
      note: "Explicit preprint identity arXiv:2501.12345v3.",
    },
    "fresh INSPIRE search",
  );
  assert.deepEqual(arxivPrefixAuthority.identityAliases, [
    "https://inspirehep.net/literature/67890",
    "arxiv:2501.12345",
  ]);
});

test("production Novelty retention preserves DOI and arXiv lookalikes and records two canonical manifest candidates", () => {
  const retained = mergeNoveltyMetadataReferences(
    [],
    [
      {
        title: "DOI paper whose title repeats 2501.12345",
        url: "https://doi.org/10.4321/2501.12345",
        doi: "10.4321/2501.12345",
        note: "The DOI suffix and provider note both contain 2501.12345.",
        source: "INSPIRE literature search",
        abstract: "An abstract for the DOI-identified paper.",
      },
      {
        title: "Distinct arXiv paper",
        url: "https://arxiv.org/abs/2501.12345v2",
        source: "arXiv literature search",
        abstract: "An abstract for the explicitly identified arXiv paper.",
      },
      {
        title: "Distinct arXiv paper duplicate provider version",
        url: "https://arxiv.org/pdf/2501.12345v4.pdf",
        source: "arXiv literature search",
      },
    ],
    40,
  );
  assert.deepEqual(
    retained.map((reference) => reference.title),
    ["DOI paper whose title repeats 2501.12345", "Distinct arXiv paper"],
    "pre-registry retention must keep the DOI and arXiv papers while deduplicating arXiv versions",
  );

  const registry = buildCanonicalNoveltyMetadataAnchorRegistry(
    retained.map((reference) => buildNoveltySelectionEvidenceAuthority(
      reference,
      reference.source?.toLowerCase().includes("inspire")
        ? "fresh INSPIRE search"
        : "fresh arXiv search",
    )),
  );
  const manifestCanonicalCandidateCount = new Set(
    registry.map((entry) => entry.canonicalIdentifier),
  ).size;
  assert.equal(manifestCanonicalCandidateCount, 2);
  assert.deepEqual(
    registry.map((entry) => entry.canonicalIdentifier),
    ["arxiv:2501.12345", "doi:10.4321/2501.12345"],
  );
});

test("canonical novelty identity parsing accepts common explicit DOI and arXiv aliases", () => {
  const registry = buildCanonicalNoveltyMetadataAnchorRegistry([
    {
      title: "Modern arXiv paper",
      source: "fresh arXiv search",
      identityAliases: [
        "arXiv:2501.12345v3",
        "https://arxiv.org/abs/2501.12345v2",
        "https://arxiv.org/pdf/2501.12345v4.pdf",
      ],
      abstractAvailable: true,
    },
    {
      title: "Old-style arXiv paper",
      source: "source bibliography",
      identityAliases: [
        "arXiv:hep-th/9901001v2",
        "https://arxiv.org/pdf/hep-th/9901001.pdf",
      ],
      abstractAvailable: false,
    },
    {
      title: "DOI paper",
      source: "fresh INSPIRE search",
      identityAliases: [
        "doi:10.5555/ABC.7",
        "https://dx.doi.org/10.5555/abc.7",
      ],
      abstractAvailable: true,
    },
  ]);

  assert.deepEqual(
    registry.map((entry) => [entry.title, entry.canonicalIdentifier, entry.identityAliases]),
    [
      ["Modern arXiv paper", "arxiv:2501.12345", ["arxiv:2501.12345"]],
      ["Old-style arXiv paper", "arxiv:hep-th/9901001", ["arxiv:hep-th/9901001"]],
      ["DOI paper", "doi:10.5555/abc.7", ["doi:10.5555/abc.7"]],
    ],
  );
});

test("Novelty Context Check binds a canonical identifier and a secondary URL alias to the same registry row", () => {
  const candidate = idea("idea-1", "Idea One");
  const artifact = mediumRiskAbstractOnlyNoveltyArtifact(candidate);
  const anchor = artifact.ideaAssessments[0].closestLiteratureAnchors[0];
  anchor.identifier = "arXiv:2501.00001";
  anchor.url = "https://doi.org/10.1234/example.1";
  artifact.riskAdvisories[0].identifier = "arXiv:2501.00001";
  artifact.abstractReview.riskFlaggedIdentifiers = ["arXiv:2501.00001"];
  const metadataEvidenceAuthorities = [{
    title: anchor.title,
    source: anchor.source,
    identityAliases: ["https://arxiv.org/abs/2501.00001v3", "doi:10.1234/example.1"],
    abstractAvailable: true,
  }];

  assert.deepEqual(
    validateNoveltyContextArtifactJson(artifact, [candidate], {
      targetNoveltyRecheck: false,
      retrievalFailureCount: 0,
      metadataCandidateCount: 1,
      metadataEvidenceAuthorities,
    }),
    [],
  );

  const wrongUrl = structuredClone(artifact);
  wrongUrl.ideaAssessments[0].closestLiteratureAnchors[0].url =
    "https://arxiv.org/abs/2501.99999";
  assert.ok(
    validateNoveltyContextArtifactJson(wrongUrl, [candidate], {
      targetNoveltyRecheck: false,
      retrievalFailureCount: 0,
      metadataCandidateCount: 1,
      metadataEvidenceAuthorities,
    }).includes(NOVELTY_CONTEXT_MESSAGES.anchorUrlNotIdentityAlias("idea-1", 1)),
  );

  const aliasAsIdentifier = structuredClone(artifact);
  aliasAsIdentifier.ideaAssessments[0].closestLiteratureAnchors[0].identifier =
    "doi:10.1234/example.1";
  assert.ok(
    validateNoveltyContextArtifactJson(aliasAsIdentifier, [candidate], {
      targetNoveltyRecheck: false,
      retrievalFailureCount: 0,
      metadataCandidateCount: 1,
      metadataEvidenceAuthorities,
    }).includes(
      NOVELTY_CONTEXT_MESSAGES.anchorIdentifierMustEqualCanonical("idea-1", 1, "arxiv:2501.00001"),
    ),
  );
});

test("one canonical novelty advisory uses the highest risk across repeated anchor occurrences", () => {
  const ideas = [idea("idea-1", "Idea One"), idea("idea-2", "Idea Two")];
  const artifact = mediumRiskAbstractOnlyNoveltyArtifact(ideas[0]);
  artifact.ideaAssessments[0].recommendation = "reserve";
  artifact.ideaAssessments[0].noveltyStatus = "incremental";
  artifact.ideaAssessments[0].closestLiteratureAnchors[0].riskLevel = "high";
  artifact.riskAdvisories[0].riskLevel = "high";
  const secondAssessment = assessment(ideas[1], "advance");
  secondAssessment.closestLiteratureAnchors[0] = {
    ...secondAssessment.closestLiteratureAnchors[0],
    title: artifact.ideaAssessments[0].closestLiteratureAnchors[0].title,
    identifier: "arXiv:2501.00001",
    url: "https://arxiv.org/abs/2501.00001",
    riskLevel: "medium",
  };
  artifact.ideaAssessments.push(secondAssessment);
  artifact.recommendedIdeaId = ideas[1].id;
  artifact.recommendedIdeaTitle = ideas[1].title;
  artifact.coverage.ideaIdsReviewed.push(ideas[1].id);
  artifact.coverage.ideaTitlesReviewed.push(ideas[1].title);

  assert.deepEqual(
    validateNoveltyContextArtifactJson(artifact, ideas, {
      targetNoveltyRecheck: false,
      retrievalFailureCount: 0,
      metadataEvidenceAuthorities: [{
        title: artifact.ideaAssessments[0].closestLiteratureAnchors[0].title,
        source: "fresh arXiv search",
        identityAliases: ["arXiv:2501.00001"],
        abstractAvailable: true,
      }],
    }),
    [],
  );

  artifact.riskAdvisories[0].riskLevel = "medium";
  assert.ok(
    validateNoveltyContextArtifactJson(artifact, ideas, {
      targetNoveltyRecheck: false,
      retrievalFailureCount: 0,
      metadataEvidenceAuthorities: [{
        title: artifact.ideaAssessments[0].closestLiteratureAnchors[0].title,
        source: "fresh arXiv search",
        identityAliases: ["arXiv:2501.00001"],
        abstractAvailable: true,
      }],
    }).includes(NOVELTY_CONTEXT_MESSAGES.advisoryRiskLevelMustBeHighestOccurrence(0)),
  );
});

test("Novelty Context Check reports a missing mandatory control tail and truncation count", () => {
  const candidate = idea("idea-1", "Idea One");
  const artifact = mediumRiskAbstractOnlyNoveltyArtifact(candidate) as Record<string, unknown>;
  delete artifact.obligationDisposition;
  delete artifact.obligationClosure;
  delete artifact.coverage;
  const reliability = artifact.searchReliability as Record<string, unknown>;
  delete reliability.providerTruncationCount;
  const advisories = artifact.riskAdvisories as Array<Record<string, unknown>>;
  advisories[0].humanVerificationRecommendation = "";

  const issues = validateNoveltyContextArtifactJson(artifact, [candidate], {
    targetNoveltyRecheck: false,
    retrievalFailureCount: 0,
  });
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.mustBeArray("obligationDisposition")));
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.mustBeArray("obligationClosure")));
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.mustBeObject("coverage")));
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.providerTruncationCountMustEqual(0)));
  assert.ok(
    issues.includes(
      NOVELTY_CONTEXT_MESSAGES.mustBeNonEmpty("riskAdvisories[0].humanVerificationRecommendation"),
    ),
  );
});

test("Novelty Context Check treats reserves as selection-eligible when no idea advances", () => {
  const ideas = [1, 2, 3, 4, 5].map((index) => idea(`idea-${index}`, `Idea ${index}`));
  const artifact = {
    status: "complete",
    ideaAssessments: ideas.map((entry, index) =>
      assessment(entry, index < 2 ? "reserve" : "reject")),
    recommendedIdeaId: ideas[0].id,
    recommendedIdeaTitle: ideas[0].title,
    recommendationRationale: "The first reserve is the strongest complementary selection input.",
    repairRoute: "",
    unresolvedSearchGaps: [],
    noveltyEvidenceLevel: "abstract_metadata_review_complete",
    abstractReview: {
      authority: "title_abstract_structured_metadata_only",
      screenedCandidateCount: 1,
      riskFlaggedIdentifiers: [],
      nonExhaustiveBoundary: "No paper body was read; this is a bounded title/abstract/metadata screen.",
    },
    riskAdvisories: [],
    obligationDisposition: [],
    obligationClosure: [],
    searchReliability: {
      retrievalManifestStatus: "complete",
      providerFailureCount: 0,
      providerTruncationCount: 0,
      consequenceForNoveltyClaim: "The assessment remains provisional rather than exhaustive.",
    },
    coverage: {
      ideaIdsReviewed: ideas.map((entry) => entry.id),
      ideaTitlesReviewed: ideas.map((entry) => entry.title),
    },
  };

  assert.deepEqual(
    validateNoveltyContextArtifactJson(artifact, ideas, {
      targetNoveltyRecheck: false,
      retrievalFailureCount: 0,
    }),
    [],
  );
});

test("new idea boards require exact semantic signatures and independent standalone/synthesis axes", () => {
  const ideas = [idea("idea-1", "Idea One"), idea("idea-2", "Idea Two")];
  const assessments = [
    {
      ...assessment(ideas[0], "advance"),
      ideaSemanticSignature: buildResearchIdeaSemanticSignature(ideas[0]),
      standaloneRecommendation: "advance",
      synthesisEligibility: "constituent_eligible",
      prohibitedOverclaims: [],
      unresolvedObligations: [],
    },
    {
      ...assessment(ideas[1], "reserve"),
      ideaSemanticSignature: buildResearchIdeaSemanticSignature(ideas[1]),
      standaloneRecommendation: "standalone_insufficient",
      synthesisEligibility: "companion_only",
      prohibitedOverclaims: ["Do not present the companion as the central claim."],
      unresolvedObligations: ["Retain its bounded overlap risk."],
    },
  ];
  const artifact = {
    status: "complete",
    ideaAssessments: assessments,
    recommendedIdeaId: ideas[0].id,
    recommendedIdeaTitle: ideas[0].title,
    recommendationRationale: "Idea One is the strongest central constituent.",
    repairRoute: "",
    unresolvedSearchGaps: [],
    noveltyEvidenceLevel: "abstract_metadata_review_complete",
    abstractReview: {
      authority: "title_abstract_structured_metadata_only",
      screenedCandidateCount: 1,
      riskFlaggedIdentifiers: [],
      nonExhaustiveBoundary: "No paper body was read; this is a bounded title/abstract/metadata screen.",
    },
    riskAdvisories: [],
    obligationDisposition: [],
    obligationClosure: [],
    searchReliability: {
      retrievalManifestStatus: "complete",
      providerFailureCount: 0,
      providerTruncationCount: 0,
      consequenceForNoveltyClaim: "The assessment remains provisional rather than exhaustive.",
    },
    coverage: {
      ideaIdsReviewed: ideas.map((entry) => entry.id),
      ideaTitlesReviewed: ideas.map((entry) => entry.title),
    },
  };
  const validate = (candidateArtifact: Record<string, unknown>) =>
    validateNoveltyContextArtifactJson(candidateArtifact, ideas, {
      targetNoveltyRecheck: false,
      retrievalFailureCount: 0,
      requireDualAxisAuthority: true,
    });

  assert.deepEqual(validate(artifact), []);

  const signatureDrift = structuredClone(artifact);
  signatureDrift.ideaAssessments[1].ideaSemanticSignature =
    "ideaSemanticIdentityProjection_v1:drift";
  assert.ok(
    validate(signatureDrift).includes(
      NOVELTY_CONTEXT_MESSAGES.assessmentSemanticSignatureMustEqual(
        "idea-2",
        buildResearchIdeaSemanticSignature(ideas[1]),
      ),
    ),
  );

  const missingAxis = structuredClone(artifact);
  delete (missingAxis.ideaAssessments[1] as Record<string, unknown>).synthesisEligibility;
  assert.ok(
    validate(missingAxis).includes(
      NOVELTY_CONTEXT_MESSAGES.hasInvalid("ideaAssessments entry idea-2", "synthesisEligibility"),
    ),
  );

  const invalidExclusion = structuredClone(artifact);
  invalidExclusion.ideaAssessments[1].standaloneRecommendation = "reserve";
  invalidExclusion.ideaAssessments[1].synthesisEligibility = "hard_exclusion";
  assert.ok(
    validate(invalidExclusion).includes(
      NOVELTY_CONTEXT_MESSAGES.hardExclusionRequiresStandaloneInsufficient("idea-2"),
    ),
  );
});

test("Novelty Context Check reports mechanical identity, route, and retrieval inconsistencies", () => {
  const ideas = [idea("idea-1", "Idea One"), idea("idea-2", "Idea Two")];
  const duplicate = assessment(ideas[0], "reserve");
  duplicate.ideaTitle = "Changed title";
  const artifact = {
    status: "complete",
    ideaAssessments: [duplicate, duplicate],
    recommendedIdeaId: ideas[0].id,
    recommendedIdeaTitle: ideas[0].title,
    repairRoute: "",
    unresolvedSearchGaps: [],
    searchReliability: {
      retrievalManifestStatus: "complete",
      providerFailureCount: 0,
      providerTruncationCount: 0,
      consequenceForNoveltyClaim: "",
    },
    coverage: {
      ideaIdsReviewed: [ideas[0].id],
      ideaTitlesReviewed: [ideas[0].title],
    },
  };

  const issues = validateNoveltyContextArtifactJson(artifact, ideas, {
    targetNoveltyRecheck: false,
    retrievalFailureCount: 1,
  });

  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.assessmentMustPreserveSuppliedIdeaTitle("idea-1")));
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.assessmentDuplicateIdeaId("idea-1")));
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.assessmentOmittedIdeaId("idea-2")));
  assert.ok(!issues.includes(NOVELTY_CONTEXT_MESSAGES.recommendationMustBeEmptyWhenAllRejected));
  assert.ok(!issues.includes(NOVELTY_CONTEXT_MESSAGES.repairRouteMustBeExactlyWhenAllRejected("Idea Generation")));
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.coverageIdeaIdsMustMatchExactlyOnce));
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.retrievalManifestStatusMustBe("partial_failure")));
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.providerFailureCountMustEqual(1)));
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.searchReliabilityMustStateConsequence));
});

test("Novelty Context Check rejects an advance verdict that conflicts with novelty or artifact status", () => {
  const candidate = idea("idea-1", "Idea One");
  const tooCloseIssues = validateNoveltyContextArtifactJson(
    noveltyArtifact(candidate, { noveltyStatus: "too_close" }),
    [candidate],
    { targetNoveltyRecheck: false, retrievalFailureCount: 0 },
  );
  assert.ok(
    tooCloseIssues.includes(NOVELTY_CONTEXT_MESSAGES.advanceRequiresProvisionallyNovel("idea-1")),
  );

  const humanReviewIssues = validateNoveltyContextArtifactJson(
    noveltyArtifact(candidate, { status: "needs_human_review" }),
    [candidate],
    { targetNoveltyRecheck: false, retrievalFailureCount: 0 },
  );
  assert.ok(
    humanReviewIssues.includes(
      NOVELTY_CONTEXT_MESSAGES.advanceForbiddenDuringNeedsHumanReview("idea-1"),
    ),
  );

});

test("Novelty Context Check rejects coercible non-string and non-number payload values", () => {
  const candidate = idea("idea-1", "Idea One");
  const artifact = noveltyArtifact(candidate) as Record<string, unknown>;
  delete artifact.recommendationRationale;
  artifact.unresolvedSearchGaps = [null];
  const reliability = artifact.searchReliability as Record<string, unknown>;
  reliability.providerFailureCount = false;
  reliability.consequenceForNoveltyClaim = {};
  const assessmentRecord = (artifact.ideaAssessments as Array<Record<string, unknown>>)[0];
  assessmentRecord.minimumResultPackage = [null];

  const issues = validateNoveltyContextArtifactJson(artifact, [candidate], {
    targetNoveltyRecheck: false,
    retrievalFailureCount: 0,
  });
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.mustBeNonEmptyString("recommendationRationale")));
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.mustBeNonEmptyString("unresolvedSearchGaps[0]")));
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.providerFailureCountMustEqual(0)));
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.searchReliabilityMustStateConsequence));
  assert.ok(
    issues.includes(
      NOVELTY_CONTEXT_MESSAGES.mustBeNonEmptyString(
        "ideaAssessments entry idea-1 minimumResultPackage[0]",
      ),
    ),
  );
});

test("a strong-neighbor advisory stays non-blocking at medium risk but every high-risk assessment must be reserve or reject", () => {
  const candidate = idea("idea-1", "Idea One");

  // What survives: an honestly graded strong neighbor is still carried by an advisory alone.
  // No obligation owner, no full-text task, no downgrade of the advance verdict.
  assert.deepEqual(
    validateNoveltyContextArtifactJson(
      mediumRiskAbstractOnlyNoveltyArtifact(candidate),
      [candidate],
      { targetNoveltyRecheck: false, retrievalFailureCount: 0 },
    ),
    [],
  );

  // riskLevel "high" may not be absorbed by prose under any advance verdict on the initial
  // board, where current_target obligation ownership is intentionally impossible.
  const highRisk = abstractOnlyNoveltyArtifact(candidate);
  assert.equal(highRisk.ideaAssessments[0].closestLiteratureAnchors[0].riskLevel, "high");
  assert.equal(highRisk.ideaAssessments[0].recommendation, "advance");
  assert.equal(highRisk.recommendedIdeaId, candidate.id);
  assert.ok(
    validateNoveltyContextArtifactJson(highRisk, [candidate], {
      targetNoveltyRecheck: false,
      retrievalFailureCount: 0,
    }).includes(
      NOVELTY_CONTEXT_MESSAGES.advanceHighRiskAnchorNeedsCurrentTargetOwner(
        "arxiv:2501.00001",
        ["idea-1"],
      ),
    ),
  );

  // Recommending another idea does not hide an invalid advance verdict on a different board row.
  const companion = idea("idea-2", "Idea Two");
  const composite = structuredClone(highRisk);
  const companionAssessment = assessment(companion, "advance");
  companionAssessment.closestLiteratureAnchors[0].title = "A more distant neighbor";
  companionAssessment.closestLiteratureAnchors[0].identifier = "arXiv:2501.00002";
  companionAssessment.closestLiteratureAnchors[0].url = "https://arxiv.org/abs/2501.00002";
  composite.ideaAssessments.push(companionAssessment);
  composite.recommendedIdeaId = companion.id;
  composite.recommendedIdeaTitle = companion.title;
  composite.coverage.ideaIdsReviewed.push(companion.id);
  composite.coverage.ideaTitlesReviewed.push(companion.title);

  assert.equal(composite.ideaAssessments[0].recommendation, "advance");
  assert.ok(
    validateNoveltyContextArtifactJson(composite, [candidate, companion], {
      targetNoveltyRecheck: false,
      retrievalFailureCount: 0,
    }).includes(
      NOVELTY_CONTEXT_MESSAGES.advanceHighRiskAnchorNeedsCurrentTargetOwner(
        "arxiv:2501.00001",
        ["idea-1"],
      ),
    ),
  );

  // Reserve remains selection-eligible, so the high-risk row can still contribute to a later
  // complementary synthesis without being mislabeled as journal-ready on its own.
  composite.ideaAssessments[0].recommendation = "reserve";
  composite.ideaAssessments[0].noveltyStatus = "incremental";
  assert.deepEqual(
    validateNoveltyContextArtifactJson(composite, [candidate, companion], {
      targetNoveltyRecheck: false,
      retrievalFailureCount: 0,
    }),
    [],
  );
});

test("dual-axis standalone advance cannot bypass the high-risk owner gate through a legacy reserve mirror", () => {
  const candidate = idea("idea-1", "Idea One");
  const artifact = abstractOnlyNoveltyArtifact(candidate);
  const assessmentRecord = artifact.ideaAssessments[0] as Record<string, unknown>;
  assessmentRecord.recommendation = "reserve";
  assessmentRecord.standaloneRecommendation = "advance";
  assessmentRecord.synthesisEligibility = "constituent_eligible";
  assessmentRecord.ideaSemanticSignature = buildResearchIdeaSemanticSignature(candidate);
  assessmentRecord.prohibitedOverclaims = [];
  assessmentRecord.unresolvedObligations = [];

  const issues = validateNoveltyContextArtifactJson(artifact, [candidate], {
    targetNoveltyRecheck: false,
    retrievalFailureCount: 0,
    requireDualAxisAuthority: true,
  });
  assert.ok(
    issues.includes(
      NOVELTY_CONTEXT_MESSAGES.advanceHighRiskAnchorNeedsCurrentTargetOwner(
        "arxiv:2501.00001",
        ["idea-1"],
      ),
    ),
    issues.join("\n"),
  );
});

test("Novelty Context Check keeps metadata-provider failure advisory instead of converting it into a full-text gate", () => {
  const candidate = idea("idea-1", "Idea One");
  const artifact = mediumRiskAbstractOnlyNoveltyArtifact(candidate, {
    evidenceLevel: "abstract_metadata_review_partial",
    providerFailureCount: 1,
    unresolvedSearchGaps: ["INSPIRE metadata retrieval failed; the provisional claim is correspondingly narrower."],
  });

  assert.deepEqual(
    validateNoveltyContextArtifactJson(
      artifact,
      [candidate],
      { targetNoveltyRecheck: false, retrievalFailureCount: 1 },
    ),
    [],
  );
  assert.equal(artifact.ideaAssessments[0].recommendation, "advance");
});

test("target novelty recheck classifies every obligation without making abstract-only closure a blocking full-text task", () => {
  const candidate = idea("idea-1", "Idea One");
  const artifact = abstractOnlyNoveltyArtifact(candidate);
  (artifact as Record<string, unknown>).obligationDisposition = [{
    obligationId: "novelty-obligation-1",
    disposition: "current_target",
    rationale: "The obligation concerns the active target and is evaluated at the title/abstract boundary.",
  }];
  (artifact as Record<string, unknown>).obligationClosure = [{
    obligationId: "novelty-obligation-1",
    status: "abstract_screened",
    evidenceAnchors: ["arXiv:2501.00001"],
    consequence: "The target may advance provisionally with the strong-neighbor warning retained.",
  }];

  assert.deepEqual(
    validateNoveltyContextArtifactJson(
      artifact,
      [candidate],
      {
        targetNoveltyRecheck: true,
        retrievalFailureCount: 0,
        requiredNoveltyObligationIds: ["novelty-obligation-1"],
      },
    ),
    [],
  );
});

test("target novelty recheck refuses an advancing high-risk anchor that no current_target obligation owns", () => {
  const candidate = idea("idea-1", "Idea One");
  const unowned = abstractOnlyNoveltyArtifact(candidate);

  // The recheck path is where obligations are legal, so here the high-risk anchor must be
  // handed to a live obligation rather than carried forward as wording alone.
  assert.equal(unowned.ideaAssessments[0].closestLiteratureAnchors[0].riskLevel, "high");
  assert.equal(unowned.ideaAssessments[0].recommendation, "advance");
  assert.ok(
    validateNoveltyContextArtifactJson(unowned, [candidate], {
      targetNoveltyRecheck: true,
      retrievalFailureCount: 0,
    }).includes(
      NOVELTY_CONTEXT_MESSAGES.advanceHighRiskAnchorNeedsCurrentTargetOwner(
        "arxiv:2501.00001",
        ["idea-1"],
      ),
    ),
  );
});

test("target novelty recheck uses an explicit advance-reserve-reject routing matrix", () => {
  const candidate = idea("idea-1", "Revised target");
  const advance = mediumRiskAbstractOnlyNoveltyArtifact(candidate);
  assert.deepEqual(
    validateNoveltyContextArtifactJson(advance, [candidate], {
      targetNoveltyRecheck: true,
      retrievalFailureCount: 0,
    }),
    [],
  );

  const reserve = structuredClone(advance);
  reserve.ideaAssessments[0].recommendation = "reserve";
  reserve.ideaAssessments[0].noveltyStatus = "incremental";
  reserve.repairRoute = "Research Contract";
  assert.deepEqual(
    validateNoveltyContextArtifactJson(reserve, [candidate], {
      targetNoveltyRecheck: true,
      retrievalFailureCount: 0,
    }),
    [],
  );

  const reject = structuredClone(reserve);
  reject.ideaAssessments[0].recommendation = "reject";
  reject.ideaAssessments[0].noveltyStatus = "too_close";
  reject.recommendedIdeaId = "";
  reject.recommendedIdeaTitle = "";
  assert.deepEqual(
    validateNoveltyContextArtifactJson(reject, [candidate], {
      targetNoveltyRecheck: true,
      retrievalFailureCount: 0,
    }),
    [],
  );
});

test("Novelty Context Check requires every high-risk abstract neighbor to appear in the report advisory", () => {
  const candidate = idea("idea-1", "Idea One");
  const artifact = abstractOnlyNoveltyArtifact(candidate);
  artifact.riskAdvisories = [];

  const issues = validateNoveltyContextArtifactJson(
    artifact,
    [candidate],
    { targetNoveltyRecheck: false, retrievalFailureCount: 0 },
  );
  assert.ok(
    issues.includes(
      NOVELTY_CONTEXT_MESSAGES.highRiskAnchorMustAppearIn("arxiv:2501.00001", "riskAdvisories"),
    ),
    issues.join("\n"),
  );
});

test("Novelty Context Check rejects full-text claims and paper-body locators in the abstract-only stage", () => {
  const candidate = idea("idea-1", "Idea One");
  const artifact = abstractOnlyNoveltyArtifact(candidate);
  const anchor = artifact.ideaAssessments[0].closestLiteratureAnchors[0] as Record<string, unknown>;
  anchor.evidenceStatus = "full_text_verified";
  anchor.exactLocators = ["Section 3, Eq. (7)"];

  const issues = validateNoveltyContextArtifactJson(
    artifact,
    [candidate],
    { targetNoveltyRecheck: false, retrievalFailureCount: 0 },
  );
  assert.ok(issues.includes(NOVELTY_CONTEXT_MESSAGES.anchorFullTextVerifiedForbidden("idea-1", 1)));
  assert.ok(
    issues.includes(
      NOVELTY_CONTEXT_MESSAGES.areForbiddenInAbstractOnlyStage(
        "ideaAssessments entry idea-1 anchor 1 exactLocators",
      ),
    ),
  );
});

test("Novelty Context Check rejects narrative full-text novelty decisions but permits later implementation evidence", () => {
  const candidate = idea("idea-1", "Idea One");
  const forbidden = mediumRiskAbstractOnlyNoveltyArtifact(candidate);
  forbidden.ideaAssessments[0].overlapRisk =
    "Reject this idea if reading the full text shows the same comparison was already done.";

  assert.ok(
    validateNoveltyContextArtifactJson(
      forbidden,
      [candidate],
      { targetNoveltyRecheck: false, retrievalFailureCount: 0 },
    ).includes(
      IDEA_REPORT_MESSAGES.noveltyEvidenceBoundary(
        "Novelty Context Check",
        "ideaAssessments[0].overlapRisk",
      ),
    ),
  );

  const allowed = mediumRiskAbstractOnlyNoveltyArtifact(candidate);
  allowed.ideaAssessments[0].minimumResultPackage.push(
    "After selection, acquire the full text only to extract an exact equation, numerical datum, citation, or implementation detail.",
  );
  allowed.ideaAssessments[0].overlapRisk =
    "Novelty uses titles, abstracts, stable identifiers, and metadata only; full text is not used for novelty or overlap.";
  assert.deepEqual(
    validateNoveltyContextArtifactJson(
      allowed,
      [candidate],
      { targetNoveltyRecheck: false, retrievalFailureCount: 0 },
    ),
    [],
  );
});

test("arXiv retrieval retry policy respects Retry-After and transient statuses", () => {
  assert.equal(parseLiteratureRetryAfterMs("7", 0), 7_000);
  assert.equal(
    parseLiteratureRetryAfterMs("Thu, 01 Jan 2026 00:00:10 GMT", Date.UTC(2026, 0, 1, 0, 0, 0)),
    10_000,
  );
  assert.equal(parseLiteratureRetryAfterMs("not-a-date", 0), undefined);

  for (const status of [408, 425, 429, 500, 502, 503, 504, 599]) {
    assert.equal(isRetryableArxivHttpStatus(status), true, String(status));
  }
  for (const status of [400, 401, 403, 404, 600]) {
    assert.equal(isRetryableArxivHttpStatus(status), false, String(status));
  }

  assert.equal(computeArxivRetryDelayMs(1), 3_100);
  assert.equal(computeArxivRetryDelayMs(2), 6_200);
  assert.equal(computeArxivRetryDelayMs(1, 12_000), 12_000);
});

// The projection helpers live in orchestrator.ts plus the pure-helper modules
// split out of it; declaration lookup walks every file so a mechanical move
// between them stays invisible to this regression.
const projectionSourceFiles = [
  "src/services/orchestrator.ts",
  "src/services/workflow/text.ts",
  "src/services/workflow/json.ts",
].map((relativePath) =>
  ts.createSourceFile(
    path.resolve(relativePath),
    fs.readFileSync(path.resolve(relativePath), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  ),
);

// buildNoveltyLiteratureSurveyProjection and the shared source-context predicate are
// module-private, so this regression compiles their real declaration text (plus the helpers they
// close over) out of orchestrator.ts and executes it. Nothing here restates the implementation:
// if a refactor changes the projection, this test sees the change.
const NOVELTY_PROJECTION_DECLARATIONS = [
  "compactWhitespace",
  "asJsonRecord",
  "extractJsonCandidate",
  "repairInvalidJsonBackslashEscapes",
  "WORKFLOW_ENVELOPE_PAYLOAD_KEYS",
  "WORKFLOW_ENVELOPE_COMPANION_KEYS",
  "unwrapWorkflowArtifactEnvelope",
  "parseJsonPayload",
  "parseWorkflowJsonRecord",
  "isPreservedSourceContextReferenceRow",
  "buildNoveltyLiteratureSurveyProjection",
];

function orchestratorDeclarationText(name: string): string {
  for (const sourceFile of projectionSourceFiles) {
    for (const statement of sourceFile.statements) {
      let text: string | undefined;
      if (
        ts.isFunctionDeclaration(statement) &&
        statement.name?.getText(sourceFile) === name
      ) {
        text = statement.getText(sourceFile);
      } else if (
        ts.isVariableStatement(statement) &&
        statement.declarationList.declarations.some(
          (declaration) => declaration.name.getText(sourceFile) === name,
        )
      ) {
        text = statement.getText(sourceFile);
      }
      if (text !== undefined) {
        // The extracted declarations run through new Function, which accepts
        // neither import nor export syntax; strip the module-boundary keyword.
        return text.replace(/^export\s+/, "");
      }
    }
  }
  assert.fail(`the workflow engine sources must still declare ${name} at module scope`);
}

const buildNoveltyLiteratureSurveyProjection = (() => {
  const compiled = ts.transpileModule(
    NOVELTY_PROJECTION_DECLARATIONS.map(orchestratorDeclarationText).join("\n\n"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } },
  ).outputText;
  return new Function(
    "jsonrepair",
    `${compiled}\nreturn buildNoveltyLiteratureSurveyProjection;`,
  )(jsonrepair) as (content: string) => Record<string, unknown> | undefined;
})();

function projectNoveltyLiteratureSurvey(content: string): Record<string, unknown> | undefined {
  try {
    return buildNoveltyLiteratureSurveyProjection(content);
  } catch (error) {
    if (error instanceof ReferenceError) {
      assert.fail(
        `the extracted novelty projection is missing an orchestrator dependency (${error.message}); add it to NOVELTY_PROJECTION_DECLARATIONS`,
      );
    }
    throw error;
  }
}

// Candidate 1 is API-carried, 2 and 3 are preserved source context under the two spellings the
// shared predicate accepts, and 4 is a screened-out row the survey declined to carry.
function noveltyLiteratureSurveyFixture(carryForwardCandidateNumbers: number[]): string {
  return JSON.stringify({
    schemaVersion: "autophysicist-literature-survey-v1",
    status: "complete",
    summary: "An API-authored survey summary.",
    carryForwardCandidateNumbers,
    referenceInventory: [
      { candidateNumber: 1, title: "API carried candidate", identifier: "arXiv:2501.00001" },
      {
        candidateNumber: 2,
        title: "Preserved source-context prior art",
        classification: "preserved_source_context",
        identifier: "arXiv:2401.00002",
      },
      {
        candidateNumber: 3,
        title: "Source-context flagged prior art",
        sourceContext: true,
        identifier: "arXiv:2301.00003",
      },
      { candidateNumber: 4, title: "Screened out candidate", identifier: "arXiv:2201.00004" },
    ],
    referenceAssessments: [
      { candidateNumber: 1, judgement: "Directly related to the source observable." },
      { candidateNumber: 2, judgement: "Prior art the source article itself builds on." },
      { candidateNumber: 4, judgement: "Screened out as unrelated to the source question." },
    ],
    researchFronts: [{ front: "A named research front." }],
    opportunityMap: [{ gap: "Gap G1" }],
    citationPlan: [{ bucket: "directly_related", candidateNumbers: [1] }],
  });
}

function candidateNumbersOf(value: unknown): unknown[] {
  return (Array.isArray(value) ? value : []).map(
    (entry) => (entry as Record<string, unknown>).candidateNumber,
  );
}

test("the novelty literature projection keeps carried and preserved source-context rows and their assessments", () => {
  const projection = projectNoveltyLiteratureSurvey(noveltyLiteratureSurveyFixture([1]));
  assert.ok(projection);
  assert.equal(projection.schemaVersion, "autophysicist-novelty-literature-projection-v2");
  assert.equal(projection.projectionMode, "api_carry_forward_with_source_context");
  assert.deepEqual(candidateNumbersOf(projection.referenceInventory), [1, 2, 3]);
  assert.deepEqual(candidateNumbersOf(projection.referenceAssessments), [1, 2]);
  assert.deepEqual(
    projection.carryForwardCandidateNumbers,
    [1],
    "the API-authored carry-forward list stays verbatim; source context is added, never merged into it",
  );
  assert.equal(projection.referenceCount, 3);
  assert.match(String(projection.projectionAuthority), /preserved source-context inventory row/);
});

test("the novelty literature projection preserves the complete API set when no carry-forward list exists", () => {
  const projection = projectNoveltyLiteratureSurvey(noveltyLiteratureSurveyFixture([]));
  assert.ok(projection);
  assert.equal(projection.projectionMode, "complete_api_authored_reference_set");
  assert.deepEqual(candidateNumbersOf(projection.referenceInventory), [1, 2, 3, 4]);
  assert.deepEqual(candidateNumbersOf(projection.referenceAssessments), [1, 2, 4]);
});

test("the novelty literature projection stays silent rather than inventing a projection for unreadable survey text", () => {
  assert.equal(projectNoveltyLiteratureSurvey("not a survey artifact"), undefined);
  assert.equal(projectNoveltyLiteratureSurvey(""), undefined);
});

test("a truncated provider page is a coverage limit, not a provider failure", () => {
  // Real defect: providers that answered successfully but stopped at their configured page
  // were counted as provider failures. That count is load bearing -- it drove the manifest
  // status, the novelty evidence level, and through them the Research Contract's viability
  // field -- so a purely paginated search silently reported failures that never happened.
  const candidate = idea("11111111-1111-4111-8111-111111111111", "A bounded novelty target");
  const artifact = noveltyArtifact(candidate);
  artifact.noveltyEvidenceLevel = "abstract_metadata_review_partial";
  artifact.searchReliability = {
    retrievalManifestStatus: "complete",
    providerFailureCount: 0,
    providerTruncationCount: 6,
    consequenceForNoveltyClaim: "Six provider pages were truncated at their configured page; no provider failed.",
  };

  const issues = validateNoveltyContextArtifactJson(artifact as never, [candidate], {
    targetNoveltyRecheck: false,
    retrievalFailureCount: 0,
    retrievalTruncationCount: 6,
  });

  assert.ok(
    !issues.some((issue) => issue.includes("retrievalManifestStatus")),
    `truncation alone must not force a partial_failure status: ${issues.join(" | ")}`,
  );
  assert.ok(
    !issues.some((issue) => issue.includes("providerFailureCount")),
    `truncation alone must not be counted as a provider failure: ${issues.join(" | ")}`,
  );
  assert.ok(
    !issues.some((issue) => issue.includes("noveltyEvidenceLevel")),
    `truncation must still permit the partial evidence level: ${issues.join(" | ")}`,
  );
});

test("a truncated provider page still keeps the novelty evidence level partial", () => {
  // The other half of the same rule: truncation is not a failure, but coverage really was
  // incomplete, so claiming a complete abstract-metadata review remains wrong.
  const candidate = idea("22222222-2222-4222-8222-222222222222", "A bounded novelty target");
  const artifact = noveltyArtifact(candidate);
  artifact.noveltyEvidenceLevel = "abstract_metadata_review_complete";

  const issues = validateNoveltyContextArtifactJson(artifact as never, [candidate], {
    targetNoveltyRecheck: false,
    retrievalFailureCount: 0,
    retrievalTruncationCount: 3,
  });

  assert.ok(
    issues.some((issue) => issue.includes("noveltyEvidenceLevel")),
    `a truncated screen must not be reported as a complete review: ${issues.join(" | ")}`,
  );
});

test("a genuine provider failure still forces the partial_failure retrieval status", () => {
  // Negative control: the fix must not have disarmed the real failure path.
  const candidate = idea("33333333-3333-4333-8333-333333333333", "A bounded novelty target");
  const artifact = noveltyArtifact(candidate);
  artifact.noveltyEvidenceLevel = "abstract_metadata_review_partial";
  artifact.searchReliability = {
    retrievalManifestStatus: "complete",
    providerFailureCount: 0,
    providerTruncationCount: 0,
    consequenceForNoveltyClaim: "Understated: a provider actually failed.",
  };

  const issues = validateNoveltyContextArtifactJson(artifact as never, [candidate], {
    targetNoveltyRecheck: false,
    retrievalFailureCount: 2,
    retrievalTruncationCount: 0,
  });

  assert.ok(
    issues.some((issue) => issue.includes("retrievalManifestStatus")),
    `a real provider failure must still force partial_failure: ${issues.join(" | ")}`,
  );
  assert.ok(
    issues.some((issue) => issue.includes("providerFailureCount")),
    `a real provider failure must still be counted: ${issues.join(" | ")}`,
  );
});

test("a clean retrieval with no failure and no truncation stays complete", () => {
  // Second negative control: the fix must not make every screen partial.
  const candidate = idea("44444444-4444-4444-8444-444444444444", "A bounded novelty target");
  const issues = validateNoveltyContextArtifactJson(
    noveltyArtifact(candidate) as never,
    [candidate],
    { targetNoveltyRecheck: false, retrievalFailureCount: 0, retrievalTruncationCount: 0 },
  );
  assert.ok(
    !issues.some((issue) => issue.includes("noveltyEvidenceLevel") || issue.includes("retrievalManifestStatus")),
    `a clean retrieval must stay complete: ${issues.join(" | ")}`,
  );
});

test("near-duplicate literature queries are reported as a single axis", () => {
  // Measured on the plan an actual run produced: eighteen queries of which three state the
  // same axis in different word order. A reference-count target hides that; the survey has
  // to be told, because an axis that was never queried cannot be reported as empty.
  const executed = [
    "holographic QCD phase transition critical endpoint",
    "Einstein-Maxwell-dilaton holographic QCD equation of state",
    "bottom-up holographic QCD finite baryon chemical potential",
    "holographic QCD baryon number fluctuations susceptibilities",
    "improved holographic QCD thermodynamics and equation of state",
    "lattice QCD 2+1 flavor equation of state",
    "lattice QCD conserved charge fluctuations at finite baryon chemical potential",
    "QCD critical endpoint from holography",
    "holographic QCD phase diagram and critical point",
    "Einstein-Maxwell-dilaton black hole thermodynamics",
    "holographic renormalization Einstein-Maxwell-dilaton QCD",
    "data-driven calibration holographic QCD model",
    "Bayesian parameter estimation holographic QCD equation of state",
    "gauge-gravity duality QCD equation of state and fluctuations",
    "lattice QCD equation of state at nonzero baryon density",
    "QCD critical endpoint search lattice QCD susceptibilities",
    "non-conformal holographic QCD thermodynamics finite density",
    "quark-gluon plasma equation of state from holography",
  ];

  const report = analyzeLiteratureQueryRedundancy(executed);
  assert.equal(report.executedQueryCount, executed.length);
  assert.ok(
    report.nearDuplicateQueryCount >= 1,
    `the repeated endpoint axis must be detected: ${JSON.stringify(report)}`,
  );
  assert.ok(
    report.distinctAxisCount < executed.length,
    "distinct axes must be fewer than executed queries when duplicates exist",
  );
  assert.ok(
    report.clusters.some((cluster) => cluster.length > 1),
    "the duplicate cluster must be reported so the survey can name the affected axis",
  );
  assert.equal(
    report.executedQueryCount - report.distinctAxisCount,
    report.nearDuplicateQueryCount,
    "the counts must be mutually consistent",
  );
});

test("a plan of genuinely distinct queries reports no redundancy", () => {
  // Negative control: the detector must not collapse different axes merely because they
  // share a domain word, or every plan would look redundant.
  const report = analyzeLiteratureQueryRedundancy([
    "confinement criterion string frame holography",
    "null energy condition holographic QCD",
    "lattice QCD equation of state 2+1 flavors",
    "critical exponents holographic endpoint",
    "spinodal metastable holographic transition",
  ]);
  assert.equal(report.nearDuplicateQueryCount, 0, `no cluster expected: ${JSON.stringify(report.clusters)}`);
  assert.equal(report.distinctAxisCount, 5);
  assert.deepEqual(report.clusters, []);
});

test("query redundancy analysis tolerates an empty or blank plan", () => {
  const empty = analyzeLiteratureQueryRedundancy([]);
  assert.equal(empty.executedQueryCount, 0);
  assert.equal(empty.distinctAxisCount, 0);
  assert.equal(empty.nearDuplicateQueryCount, 0);
  const blank = analyzeLiteratureQueryRedundancy(["   ", ""]);
  assert.equal(blank.executedQueryCount, 0);
});

test("an operator failure message carries the whole recorded cause chain", () => {
  // Taken from a real failure: the assertion that threw was three layers below the cause,
  // and the per-attempt diagnostic naming the actual defect sat in the middle of the
  // chain. Selecting any single entry surfaced the least useful one.
  const reason = "Literature Survey must include at least one API-authored citation-plan bucket.";
  const diagnostics = [
    reason,
    "Artifact attempt 1/1: the model returned a LaTeX artifact that remained mechanically unfaithful after one API repair; two open questions used unparseable candidate-number syntax.",
    "No Literature Survey PDF was generated because all API-authored artifact attempts failed.",
  ];

  const text = formatWorkflowFailureReasonForOperator(reason, diagnostics);
  assert.ok(text.startsWith(reason), "the thrown reason must stay first so existing matching is unaffected");
  assert.ok(
    text.includes("remained mechanically unfaithful"),
    `the specific per-attempt cause must reach the operator: ${text}`,
  );
  assert.ok(
    text.includes("No Literature Survey PDF was generated"),
    "the roll-up line must survive too; the chain is reported, not guessed",
  );
  assert.equal(
    (text.match(/Literature Survey must include at least one API-authored citation-plan bucket\./g) || []).length,
    1,
    "the reason must not be repeated when it also appears among the diagnostics",
  );
});

test("a failure with no attached diagnostics reports the reason unchanged", () => {
  const reason = "The provider returned no content.";
  assert.equal(formatWorkflowFailureReasonForOperator(reason, []), reason);
  assert.equal(formatWorkflowFailureReasonForOperator(reason, [reason]), reason);
  assert.equal(formatWorkflowFailureReasonForOperator(reason, ["   "]), reason);
});
