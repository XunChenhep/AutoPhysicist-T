import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  DATA_AUTO_ACQUISITION_MESSAGES,
  buildDataAutoAcquisitionHandoff,
  buildDataAutoAcquisitionQueryPlan,
  classifyExternalDataTextRepresentation,
  collectUnresolvedLoadBearingDataNeedIds,
  collectDataIntakeAcquisitionPayloadPaths,
  hasDataNeedPayloadCoverage,
  isDirectHttpsScholarlyFullTextUrl,
  preserveApiSelectedDownloadUrl,
  resolveApiSelectedDataSourceDownloadUrl,
  shouldSupplementDirectDataCandidatesWithSearch,
  validateDataAutoAcquisitionArtifactJson,
} from "../src/services/dataAutoAcquisition.js";
import type {
  ResearchClaimEvidenceContract,
  ResearchDataAutoAcquisitionArtifact,
  ResearchDataNeedCheckArtifact,
  ResearchExternalDataManifest,
} from "../src/types.js";

test("the downloader preserves the exact API-selected representation URL", () => {
  const selectedPdf = "https://arxiv.org/pdf/2401.04957v3";
  const selectedSource = "https://export.arxiv.org/e-print/2401.04957v3";
  assert.equal(preserveApiSelectedDownloadUrl(selectedPdf), selectedPdf);
  assert.equal(preserveApiSelectedDownloadUrl(selectedSource), selectedSource);
});

test("selected scholarly payload locators reject discovery landings without requiring a PDF suffix", () => {
  assert.equal(isDirectHttpsScholarlyFullTextUrl("https://export.arxiv.org/e-print/2401.04957v3"), true);
  assert.equal(isDirectHttpsScholarlyFullTextUrl("https://publisher.example/articles/fulltext/123"), true);
  assert.equal(isDirectHttpsScholarlyFullTextUrl("http://publisher.example/fulltext/123"), false);
  assert.equal(isDirectHttpsScholarlyFullTextUrl("https://arxiv.org/abs/2401.04957"), false);
  assert.equal(isDirectHttpsScholarlyFullTextUrl("https://doi.org/10.1000/example"), false);
  assert.equal(isDirectHttpsScholarlyFullTextUrl("https://dx.doi.org/10.1000/example"), false);
  // Provider metadata/search query endpoints return record listings, not document bytes.
  assert.equal(isDirectHttpsScholarlyFullTextUrl("https://provider.example/api/query?search_query=x"), false);
  assert.equal(isDirectHttpsScholarlyFullTextUrl("https://provider.example/records?id_list=1"), false);
  assert.equal(isDirectHttpsScholarlyFullTextUrl("https://provider.example/search"), false);
  assert.equal(isDirectHttpsScholarlyFullTextUrl("https://provider.example/search/"), false);
  assert.equal(isDirectHttpsScholarlyFullTextUrl("https://provider.example/api/query"), false);
  // Ordinary payload paths that merely mention a query-looking word elsewhere stay accepted.
  assert.equal(isDirectHttpsScholarlyFullTextUrl("https://publisher.example/search/results/fulltext/123.pdf"), true);
  assert.equal(isDirectHttpsScholarlyFullTextUrl("https://publisher.example/articles/fulltext/123?download=1"), true);
});

test("PDF identity takes precedence over arXiv source type while e-print archives remain source bundles", () => {
  assert.equal(classifyExternalDataTextRepresentation({
    sourceType: "arxiv",
    bytes: Buffer.from("%PDF-1.7 binary payload", "ascii"),
    resolvedUrl: "https://arxiv.org/pdf/2401.04957v3",
    contentType: "application/octet-stream",
  }), "pdf_text");
  assert.equal(classifyExternalDataTextRepresentation({
    sourceType: "arxiv",
    bytes: Buffer.from([0x1f, 0x8b, 0x08, 0x00]),
    resolvedUrl: "https://export.arxiv.org/e-print/2401.04957v3",
    contentType: "application/octet-stream",
  }), "arxiv_source_bundle");
  assert.equal(classifyExternalDataTextRepresentation({
    sourceType: "arxiv",
    bytes: Buffer.from("<html>abstract</html>", "utf8"),
    resolvedUrl: "https://arxiv.org/abs/2401.04957",
    contentType: "text/html",
  }), undefined);
});

test("the downloader resolves only the material profile belonging to the declared input kind", () => {
  const numericalSource = {
    id: "S-num",
    dataNeedId: "D-num",
    inputKind: "numerical_data",
    title: "Exact numerical payload",
    url: "https://example.org/landing",
    sourceType: "repository",
    status: "selected_for_download",
    materialType: "numeric_payload",
    evidenceLevel: "full_text",
    scholarlyAuthorityProfile: {
      bibliographicIdentifier: "arXiv:2401.00001",
      fullTextUrl: "https://arxiv.org/pdf/2401.00001",
      requiredInspection: "paper body",
      validationOwner: "Data Intake Validation",
    },
    numericalDataProfile: {
      datasetId: "dataset-1",
      version: "v1",
      payloadUrl: "https://example.org/data/table.csv",
      schema: ["value"],
      units: ["MeV"],
      normalization: "published",
      uncertainty: "one sigma",
      license: "CC-BY",
    },
    notes: "Use the exact payload.",
  } as ResearchDataAutoAcquisitionArtifact["candidateSources"][number];

  assert.equal(
    resolveApiSelectedDataSourceDownloadUrl(numericalSource),
    "https://example.org/data/table.csv",
  );
  assert.equal(
    resolveApiSelectedDataSourceDownloadUrl({
      ...numericalSource,
      inputKind: "literature_evidence",
    }),
    "https://arxiv.org/pdf/2401.00001",
  );
});

test("numerical direct paper candidates supplement rather than suppress payload search", () => {
  assert.equal(shouldSupplementDirectDataCandidatesWithSearch("numerical_data", 3), true);
  assert.equal(shouldSupplementDirectDataCandidatesWithSearch("literature_evidence", 3), false);
  assert.equal(shouldSupplementDirectDataCandidatesWithSearch("theory_authority", 0), true);
});

test("Data Intake receives each saved raw payload and complete text representation exactly once", () => {
  const manifest: ResearchExternalDataManifest = {
    id: "manifest-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    files: [
      {
        dataNeedId: "D1",
        sourceTitle: "Shared full text",
        sourceUrl: "https://example.org/source",
        candidateStatus: "selected_for_download",
        status: "saved",
        filePath: "raw/shared.tar.gz",
        textRepresentationPath: "raw/text/shared.txt",
      },
      {
        dataNeedId: "D2",
        sourceTitle: "The same full text bound to another need",
        sourceUrl: "https://example.org/source",
        candidateStatus: "selected_for_download",
        status: "saved",
        filePath: "raw/shared.tar.gz",
        textRepresentationPath: "raw/text/shared.txt",
      },
      {
        dataNeedId: "D3",
        sourceTitle: "Failed candidate",
        sourceUrl: "https://example.org/missing",
        candidateStatus: "selected_for_download",
        status: "failed",
        filePath: "raw/missing.pdf",
        textRepresentationPath: "raw/text/missing.txt",
      },
    ],
  };

  assert.deepEqual(collectDataIntakeAcquisitionPayloadPaths(manifest), {
    rawFilePaths: ["raw/shared.tar.gz"],
    textRepresentationPaths: ["raw/text/shared.txt"],
  });
});

function makeDataNeedCheck(): ResearchDataNeedCheckArtifact {
  return {
    id: "data-need-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Generic journal-level project",
    overallStatus: "needs_extraction_before_derivation",
    summary: "Source material is available, scholarly text must be acquired, and an optional table may be acquired.",
    inputs: [
      {
        id: "D1",
        label: "Exact submitted source",
        purpose: "Fixes source-defined equations and conventions.",
        requiredForClaimIds: ["C1"],
        requiredEvidenceIds: ["E-SOURCE"],
        role: "load_bearing",
        inputKind: "source_material",
        provenanceClass: "source_explicit",
        expectedFields: ["manifest ID", "ledger record ID"],
        sourceCandidates: ["Submitted TeX package."],
        status: "available",
        extractionRoute: "Use Source Manifest and Source Formula Ledger.",
        validationCheck: "Verify exact paths, hashes, and locators.",
        fallbackIfMissing: "Return to Research Contract.",
      },
      {
        id: "D2",
        label: "Selected-route novelty authority",
        purpose: "Closes the contracted novelty boundary.",
        requiredForClaimIds: ["C1"],
        requiredEvidenceIds: ["E-NOVELTY"],
        role: "load_bearing",
        inputKind: "literature_evidence",
        provenanceClass: "external",
        expectedFields: ["query", "stable ID", "full text"],
        sourceCandidates: ["Run obligation N1 through scholarly providers."],
        status: "requires_api_acquisition",
        extractionRoute: "Retrieve the exact public full text.",
        validationCheck: "Verify query coverage and full-text identity.",
        fallbackIfMissing: "Keep novelty provisional.",
      },
      {
        id: "D3",
        label: "Optional comparison table",
        purpose: "Adds an optional quantitative comparison.",
        requiredForClaimIds: ["C1"],
        requiredEvidenceIds: ["E-DATA"],
        role: "optional",
        inputKind: "numerical_data",
        provenanceClass: "external",
        expectedFields: ["value", "unit", "uncertainty"],
        sourceCandidates: ["A stable public repository."],
        status: "requires_api_acquisition",
        extractionRoute: "Retrieve an exact machine-readable payload.",
        validationCheck: "Verify schema, units, and provenance.",
        fallbackIfMissing: "Defer the optional comparison.",
      },
    ],
    availableEvidenceIds: ["E-SOURCE"],
    downstreamGeneratedEvidenceIds: ["E-DERIVATION"],
    blockers: [],
    userDataTemplate: [],
    recommendedNextStage: "Data Contract",
    repairRoutes: [],
  };
}

function makeClaimContract(): ResearchClaimEvidenceContract {
  return {
    id: "contract-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Generic journal-level project",
    claimBoundarySummary: "The claim remains provisional until the contracted search completes.",
    noveltyEvidenceStatus: "provisional",
    activeNoveltyObligations: [{
      sourceObligationIndex: 1,
      id: "N1",
      limitation: "Provider failed for 'generic complex-plane observable branch singularity'.",
      requiredAction: "Repeat the exact query through functioning scholarly providers and inspect close full texts.",
      validationStage: "Novelty Context Check",
      claimConstraint: "No first-use claim is allowed before validation.",
      evidenceIds: ["E-NOVELTY"],
    }],
    archivalNoveltyObligations: [],
    allowedClaims: [{
      id: "C1",
      statement: "A generic quantitative claim.",
      evidenceIds: ["E-SOURCE", "E-NOVELTY", "E-DATA", "E-DERIVATION"],
      validationGate: "Manuscript Review",
      manuscriptUse: "allowed_after_validation",
    }],
    forbiddenClaims: [],
    evidenceRequirements: [
      {
        id: "E-SOURCE",
        claimIds: ["C1"],
        kind: "source",
        role: "load_bearing",
        description: "Exact source authority.",
        status: "available",
        provenance: "Submitted source package.",
        nextStage: "Data Intake Validation",
      },
      {
        id: "E-NOVELTY",
        claimIds: ["C1"],
        kind: "literature",
        role: "load_bearing",
        description: "Contracted novelty search.",
        status: "required",
        provenance: "Public scholarly providers.",
        nextStage: "Research Contract",
      },
      {
        id: "E-DATA",
        claimIds: ["C1"],
        kind: "data",
        role: "optional",
        description: "Optional comparison table.",
        status: "required",
        provenance: "Public repository.",
        nextStage: "Data Intake Validation",
      },
      {
        id: "E-DERIVATION",
        claimIds: ["C1"],
        kind: "derivation",
        role: "load_bearing",
        description: "Future derivation evidence.",
        status: "required",
        provenance: "Derivation stage.",
        nextStage: "Derivation Review",
      },
    ],
    dataNeedPreview: [],
    derivationNeedPreview: [],
    programNeedPreview: [],
    journalEvidencePackage: [],
    manuscriptRules: [],
    stopConditions: [],
    repairRoutes: [],
    nextStageHandoff: [],
  };
}

function makeValidArtifact(): Record<string, unknown> {
  return {
    id: "data-auto-1",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Generic journal-level project",
    status: "needs_api_acquisition",
    summary: "One full text is selected and one optional numerical input remains unresolved.",
    dataNeedResults: [
      {
        dataNeedId: "D1",
        inputKind: "source_material",
        upstreamStatus: "available",
        disposition: "already_available",
        candidateSourceIds: [],
        validationOwner: "Data Intake Validation",
        notes: "Use the supplied source authorities.",
      },
      {
        dataNeedId: "D2",
        inputKind: "literature_evidence",
        upstreamStatus: "requires_api_acquisition",
        disposition: "selected_for_download",
        candidateSourceIds: ["S1"],
        validationOwner: "Novelty Context Check",
        notes: "Download the exact public full text before scientific validation.",
      },
      {
        dataNeedId: "D3",
        inputKind: "numerical_data",
        upstreamStatus: "requires_api_acquisition",
        disposition: "candidates_only",
        candidateSourceIds: ["S2"],
        validationOwner: "Data Intake Validation",
        notes: "Only a metadata record was found.",
      },
    ],
    candidateSources: [
      {
        id: "S1",
        dataNeedId: "D2",
        inputKind: "literature_evidence",
        title: "Generic scholarly record",
        url: "https://arxiv.org/abs/2401.00001",
        sourceType: "arxiv",
        status: "selected_for_download",
        materialType: "scholarly_full_text",
        evidenceLevel: "metadata_only",
        stableIdentifier: "arXiv:2401.00001",
        provenance: "Exact result of contracted query N1.",
        scholarlyAuthorityProfile: {
          bibliographicIdentifier: "arXiv:2401.00001",
          fullTextUrl: "https://arxiv.org/pdf/2401.00001",
          requiredInspection: "Inspect the exact paper body.",
          validationOwner: "Novelty Context Check",
        },
        notes: "Selected for full-text download; not yet scientifically accepted.",
      },
      {
        id: "S2",
        dataNeedId: "D3",
        inputKind: "numerical_data",
        title: "Generic repository landing page",
        url: "https://example.org/record/1",
        sourceType: "repository",
        status: "candidate",
        materialType: "metadata_only",
        evidenceLevel: "metadata_only",
        provenance: "Repository search result.",
        notes: "No exact machine-readable payload was identified.",
      },
    ],
    csvFiles: [],
    unresolvedDataNeeds: ["D3"],
    issues: [],
    nextStageRecommendation: "Data Intake Validation",
  };
}

test("query plan carries exact contracted novelty searches without inventing query text", () => {
  const plan = buildDataAutoAcquisitionQueryPlan(makeDataNeedCheck(), makeClaimContract());
  const literaturePlan = plan.find((entry) => entry.dataNeedId === "D2");
  assert.deepEqual(literaturePlan?.exactQueries, [{
    query: "generic complex-plane observable branch singularity",
    origin: "contracted_novelty_obligation",
    obligationIds: ["N1"],
  }]);
  assert.equal(plan.find((entry) => entry.dataNeedId === "D3")?.exactQueries.length, 0);
});

test("handoff includes only claim-linked context plus complete D-ID identity", () => {
  const handoff = buildDataAutoAcquisitionHandoff({
    dataNeedCheck: makeDataNeedCheck(),
    claimEvidenceContract: makeClaimContract(),
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Generic journal-level project",
    activeTargetTitle: "Active generic target",
    activeTargetSummary: "A bounded target summary.",
    externalDataAcquisition: true,
  });
  assert.equal(handoff.requirementIdentity.length, 3);
  assert.deepEqual(handoff.linkedClaims.map((claim) => claim.id), ["C1"]);
  assert.deepEqual(
    handoff.linkedEvidenceRequirements.map((entry) => entry.id),
    ["E-SOURCE", "E-NOVELTY", "E-DATA"],
  );
});

test("a complete acquisition artifact preserves D-ID continuity without local scientific judgment", () => {
  assert.deepEqual(
    validateDataAutoAcquisitionArtifactJson(
      makeValidArtifact(),
      makeDataNeedCheck(),
      "idea-1",
    ),
    [],
  );
});

test("selected scholarly sources require an exact payload class and cannot pre-claim downloaded evidence", () => {
  const cases: Array<{
    mutate: (source: Record<string, unknown>) => void;
    expected: string;
  }> = [
    {
      mutate: (source) => { source.materialType = "metadata_only"; },
      expected: DATA_AUTO_ACQUISITION_MESSAGES.selectedScholarlySourceRequiresScholarlyFullTextMaterial(
        "candidateSources[0]",
        "literature_evidence",
      ),
    },
    {
      mutate: (source) => {
        (source.scholarlyAuthorityProfile as Record<string, unknown>).fullTextUrl = "https://arxiv.org/abs/2401.00001";
      },
      expected: DATA_AUTO_ACQUISITION_MESSAGES.selectedScholarlySourceRequiresDirectHttpsFullTextUrl("candidateSources[0]"),
    },
    {
      mutate: (source) => {
        (source.scholarlyAuthorityProfile as Record<string, unknown>).fullTextUrl = "https://provider.example/api/query?search_query=x";
      },
      expected: DATA_AUTO_ACQUISITION_MESSAGES.selectedScholarlySourceRequiresDirectHttpsFullTextUrl("candidateSources[0]"),
    },
    {
      mutate: (source) => { source.evidenceLevel = "full_text"; },
      expected: DATA_AUTO_ACQUISITION_MESSAGES.selectedScholarlySourceCannotClaimUninspectedPayloadEvidence(
        "candidateSources[0]",
        "full_text",
      ),
    },
    {
      mutate: (source) => { source.evidenceLevel = "source_exact"; },
      expected: DATA_AUTO_ACQUISITION_MESSAGES.selectedScholarlySourceCannotClaimUninspectedPayloadEvidence(
        "candidateSources[0]",
        "source_exact",
      ),
    },
  ];
  for (const testCase of cases) {
    const artifact = makeValidArtifact();
    testCase.mutate((artifact.candidateSources as Array<Record<string, unknown>>)[0]);
    const issues = validateDataAutoAcquisitionArtifactJson(artifact, makeDataNeedCheck(), "idea-1");
    assert.ok(issues.includes(testCase.expected), testCase.expected);
  }
});

test("validator rejects missing D-IDs, cross-need source links, and unresolved drift", () => {
  const artifact = makeValidArtifact();
  const results = artifact.dataNeedResults as Array<Record<string, unknown>>;
  results.splice(1, 1);
  results[1].candidateSourceIds = ["S1"];
  artifact.unresolvedDataNeeds = [];

  const issues = validateDataAutoAcquisitionArtifactJson(
    artifact,
    makeDataNeedCheck(),
    "idea-1",
  );
  assert.ok(issues.includes(DATA_AUTO_ACQUISITION_MESSAGES.dataNeedResultsMustCoverEveryId));
  assert.ok(issues.includes(
    DATA_AUTO_ACQUISITION_MESSAGES.candidateSourceIdsWrongDataNeed("dataNeedResults[1]", "S1", "D2"),
  ));
  assert.ok(issues.includes(DATA_AUTO_ACQUISITION_MESSAGES.unresolvedMustMatchResults));
});

test("validator rejects cross-kind material profiles and selected-result/source-status drift", () => {
  const artifact = makeValidArtifact();
  const sources = artifact.candidateSources as Array<Record<string, unknown>>;
  sources[1].scholarlyAuthorityProfile = {
    bibliographicIdentifier: "arXiv:2401.00001",
    fullTextUrl: "https://arxiv.org/pdf/2401.00001",
    requiredInspection: "paper body",
    validationOwner: "Data Intake Validation",
  };
  const results = artifact.dataNeedResults as Array<Record<string, unknown>>;
  results[1].disposition = "selected_for_download";
  sources[0].status = "candidate";
  results[2].disposition = "selected_for_download";
  sources[1].status = "selected_for_download";
  artifact.unresolvedDataNeeds = [];

  const issues = validateDataAutoAcquisitionArtifactJson(
    artifact,
    makeDataNeedCheck(),
    "idea-1",
  );
  assert.ok(issues.includes(
    DATA_AUTO_ACQUISITION_MESSAGES.profileNotApplicableToInputKind(
      "candidateSources[1]",
      "scholarlyAuthorityProfile",
      "numerical_data",
    ),
  ));
  assert.ok(issues.includes(
    DATA_AUTO_ACQUISITION_MESSAGES.selectedDispositionRequiresSelectedSource("dataNeedResults[1]"),
  ));
  assert.ok(issues.includes(
    DATA_AUTO_ACQUISITION_MESSAGES.selectedNumericalSourceRequiresPayloadUrl("candidateSources[1]"),
  ));
});

test("derived unresolved coverage cannot be hidden by omitting the explicit unresolved array", () => {
  const dataNeedCheck = makeDataNeedCheck();
  dataNeedCheck.inputs[2].role = "load_bearing";
  const artifact = makeValidArtifact() as unknown as ResearchDataAutoAcquisitionArtifact;
  artifact.unresolvedDataNeeds = [];

  assert.deepEqual(
    collectUnresolvedLoadBearingDataNeedIds(artifact, dataNeedCheck),
    ["D3"],
  );
});

test("a saved literature PDF cannot cover separate unresolved numerical D-IDs", () => {
  const dataNeedCheck = makeDataNeedCheck();
  dataNeedCheck.inputs[1].role = "load_bearing";
  dataNeedCheck.inputs[2].role = "load_bearing";
  dataNeedCheck.inputs.push({
    ...dataNeedCheck.inputs[2],
    id: "D10",
    label: "Second load-bearing numerical payload",
  });
  const artifact = makeValidArtifact() as unknown as ResearchDataAutoAcquisitionArtifact;
  artifact.dataNeedResults.push({
    ...artifact.dataNeedResults[2],
    dataNeedId: "D10",
  });
  artifact.unresolvedDataNeeds = ["D3", "D10"];
  const unresolvedIds = collectUnresolvedLoadBearingDataNeedIds(artifact, dataNeedCheck);
  assert.deepEqual(unresolvedIds, ["D3", "D10"]);

  const literatureOnlyManifest: ResearchExternalDataManifest = {
    id: "manifest-literature-only",
    createdAt: "2026-01-01T00:00:00.000Z",
    files: [{
      dataNeedId: "D2",
      sourceTitle: "Downloaded paper",
      sourceUrl: "https://arxiv.org/pdf/2401.00001",
      candidateStatus: "selected_for_download",
      status: "saved",
      filePath: "raw/D2-paper.pdf",
    }],
  };
  assert.equal(hasDataNeedPayloadCoverage(unresolvedIds, literatureOnlyManifest), false);

  literatureOnlyManifest.files.push({
    dataNeedId: "D3",
    sourceTitle: "Exact numerical table",
    sourceUrl: "https://example.org/data/table.csv",
    candidateStatus: "selected_for_download",
    status: "saved",
    filePath: "raw/D3-table.csv",
  });
  assert.equal(hasDataNeedPayloadCoverage(unresolvedIds, literatureOnlyManifest), false);

  literatureOnlyManifest.files.push({
    dataNeedId: "D10",
    sourceTitle: "Second exact numerical table",
    sourceUrl: "https://example.org/data/second-table.csv",
    candidateStatus: "selected_for_download",
    status: "saved",
    filePath: "raw/D10-table.csv",
  });
  assert.equal(hasDataNeedPayloadCoverage(unresolvedIds, literatureOnlyManifest), true);
});

test("ready_for_data_intake cannot hide an unresolved load-bearing D-ID", () => {
  const dataNeedCheck = makeDataNeedCheck();
  dataNeedCheck.inputs[2].role = "load_bearing";
  const artifact = makeValidArtifact();
  artifact.status = "ready_for_data_intake";

  const issues = validateDataAutoAcquisitionArtifactJson(
    artifact,
    dataNeedCheck,
    "idea-1",
  );
  assert.ok(issues.includes(
    DATA_AUTO_ACQUISITION_MESSAGES.readyCannotRetainUnresolvedLoadBearing(["D3"]),
  ));
});

const orchestratorText = fs.readFileSync(
  path.resolve("src/services/orchestrator.ts"),
  "utf8",
);

test("the acquisition prompt keeps both prior-attempt rotation inputs and the explicit re-acquisition targeting rule", () => {
  assert.match(orchestratorText, /data-auto-acquisition-prior-attempt/);
  assert.match(orchestratorText, /data-auto-acquisition-prior-intake/);
  assert.match(
    orchestratorText,
    /When the supplied latest validation record lists explicit re-acquisition requests, treat exactly those Data-Need IDs as the rotation targets and return every other Data-Need result unchanged from the prior accepted acquisition/,
  );
});

test("the acquisition prompt names the mechanical fullTextUrl and profile-applicability rejections before the validator does", () => {
  assert.match(orchestratorText, /provider metadata or search query endpoint/);
  assert.match(orchestratorText, /whose path ends in query or search, or whose query string carries search_query or id_list/);
  assert.match(orchestratorText, /is rejected as fullTextUrl for selected_for_download/);
  assert.match(
    orchestratorText,
    /A candidate whose inputKind is source_material, numerical_data, or optional_context is rejected when it carries scholarlyAuthorityProfile/,
  );
  assert.match(
    DATA_AUTO_ACQUISITION_MESSAGES.selectedScholarlySourceRequiresDirectHttpsFullTextUrl("candidateSources[0]"),
    /provider metadata\/search query endpoint/,
  );
});

test("numerical direct candidates are retained while kind-aware payload search continues", () => {
  assert.match(orchestratorText, /shouldSupplementDirectDataCandidatesWithSearch\(input\.inputKind, filteredDirectCandidates\.length\)/);
  assert.match(orchestratorText, /const candidates: PublicDataSearchCandidate\[\] = \[\.\.\.filteredDirectCandidates\]/);
});

test("the DAA routing payload gate uses unresolved load-bearing D-ID coverage", () => {
  const gateStart = orchestratorText.indexOf("function workflowHasDataPayloadForIntake");
  const gateEnd = orchestratorText.indexOf("function buildWorkflowDataAutoAcquisitionMessage", gateStart);
  assert.ok(gateStart >= 0 && gateEnd > gateStart);
  const gateText = orchestratorText.slice(gateStart, gateEnd);
  assert.match(gateText, /collectUnresolvedLoadBearingDataNeedIds/);
  assert.match(gateText, /hasDataNeedPayloadCoverage/);
});

test("the bounded re-acquisition return preserves the rotation context the acquisition prompt consumes", () => {
  const routeStart = orchestratorText.indexOf("private async startBoundedDataIntakeReacquisition");
  assert.ok(routeStart >= 0, "startBoundedDataIntakeReacquisition must exist");
  const routeEnd = orchestratorText.indexOf("async applyProgramDataPreparation(", routeStart);
  assert.ok(routeEnd > routeStart, "startBoundedDataIntakeReacquisition must precede applyProgramDataPreparation");
  const routeText = orchestratorText.slice(routeStart, routeEnd);
  assert.match(routeText, /dataIntakeReacquisitionRounds = \(workflow\.dataIntakeReacquisitionRounds \?\? 0\) \+ 1/);
  assert.match(routeText, /workflow\.stage = "data_auto_acquisition"/);
  assert.match(routeText, /"data_auto_acquisition",\s*\n\s*chairAiModelId/);
  assert.doesNotMatch(routeText, /dataAutoAcquisitionJsonPath\s*=/);
  assert.doesNotMatch(routeText, /dataIntakeValidationJsonPath\s*=/);
  assert.doesNotMatch(routeText, /dataAutoAcquisitionAttemptCount\s*=/);
  assert.doesNotMatch(routeText, /resetWorkflowAfter/);
});
