import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import {
  OrchestratorService,
  buildCanonicalNoveltyMetadataAnchorRegistry,
  buildNoveltyCanonicalIdentityResolver,
  buildNoveltySelectionEvidenceAuthority,
  buildNoveltyUniqueRecordGroups,
  omitDerivedNoveltyReferenceNote,
  resolveDeduplicatedNoveltyRetrievalAttachments,
  resolveFreshNoveltyMetadataAuthoritySource,
  restoreOmittedNoveltyReferenceNote,
} from "../src/services/orchestrator.js";
import type { ResearchIdea, ResearchReference, ResearchSession } from "../src/types.js";

const projectRoot = path.resolve("..");
const orchestratorPath = path.resolve("src/services/orchestrator.ts");
const orchestratorText = fs.readFileSync(orchestratorPath, "utf8");
const designCharterText = fs.readFileSync(
  path.join(projectRoot, "docs/archive/autophysicist-design-charter-v3-2.0.md"),
  "utf8",
);
const workflowPromptCatalogText = fs.readFileSync(
  path.join(projectRoot, "docs/autophysicist_workflow_prompts.txt"),
  "utf8",
);
const sourceFile = ts.createSourceFile(
  orchestratorPath,
  orchestratorText,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS,
);

function methodText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    for (const member of statement.members) {
      if (ts.isMethodDeclaration(member) && member.name.getText(sourceFile) === name) {
        return member.getText(sourceFile);
      }
    }
  }
  assert.fail(`Method ${name} was not found.`);
}

function functionText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name?.getText(sourceFile) === name
    ) {
      return statement.getText(sourceFile);
    }
  }
  assert.fail(`Function ${name} was not found.`);
}

function reference(overrides: Partial<ResearchReference> & { title: string; url: string }): ResearchReference {
  return { source: "arXiv", ...overrides };
}

test("a derived note is omitted with its kind recorded and restored byte-for-byte", () => {
  const abstractTwin = reference({
    title: "Record one",
    url: "https://arxiv.org/abs/2501.00001",
    abstract: "The abstract text.",
    note: "The abstract text.",
  });
  const joinedTwin = reference({
    title: "Record two",
    url: "https://arxiv.org/abs/2501.00002",
    source: "INSPIRE literature search",
    journal: "Journal A",
    year: "2025",
    abstract: "The second abstract.",
    note: "Journal A 2025 The second abstract.",
  });
  const relationalNote = reference({
    title: "Record three",
    url: "https://arxiv.org/abs/2501.00003",
    source: "Semantic Scholar forward citation search",
    abstract: "The third abstract.",
    note: "Forward citation of arxiv:2501.00001. 2026",
  });
  const noNote = reference({ title: "Record four", url: "https://arxiv.org/abs/2501.00004" });

  const omittedAbstractTwin = omitDerivedNoveltyReferenceNote(abstractTwin);
  assert.equal(omittedAbstractTwin.noteOmitted, "abstract");
  assert.equal("note" in omittedAbstractTwin, false);
  const omittedJoinedTwin = omitDerivedNoveltyReferenceNote(joinedTwin);
  assert.equal(omittedJoinedTwin.noteOmitted, "journal_year_abstract");
  assert.equal("note" in omittedJoinedTwin, false);
  assert.deepEqual(omitDerivedNoveltyReferenceNote(relationalNote), relationalNote);
  assert.deepEqual(omitDerivedNoveltyReferenceNote(noNote), noNote);
  // Inputs are never mutated.
  assert.equal(abstractTwin.note, "The abstract text.");
  assert.equal(joinedTwin.note, "Journal A 2025 The second abstract.");

  for (const original of [abstractTwin, joinedTwin, relationalNote, noNote]) {
    const persisted = JSON.parse(
      JSON.stringify(omitDerivedNoveltyReferenceNote(original)),
    ) as Record<string, unknown>;
    assert.deepEqual(restoreOmittedNoveltyReferenceNote(persisted), original);
  }
  // A legacy record (no marker) and a record that still carries its note pass through.
  const legacy = { title: "Legacy", url: "https://arxiv.org/abs/2501.00005", note: "kept" };
  assert.deepEqual(restoreOmittedNoveltyReferenceNote(legacy), legacy);
  const markedButPresent = { ...legacy, noteOmitted: "abstract", abstract: "other" };
  assert.deepEqual(restoreOmittedNoveltyReferenceNote(markedButPresent), markedButPresent);
});

test("provider labels map onto fresh-search authority sources mechanically", () => {
  assert.equal(resolveFreshNoveltyMetadataAuthoritySource("arXiv"), "fresh arXiv search");
  assert.equal(
    resolveFreshNoveltyMetadataAuthoritySource("INSPIRE literature search"),
    "fresh INSPIRE search",
  );
  assert.equal(
    resolveFreshNoveltyMetadataAuthoritySource("Semantic Scholar backward citation search"),
    "fresh citation-chain search",
  );
  assert.equal(resolveFreshNoveltyMetadataAuthoritySource("Publisher site"), undefined);
  assert.equal(resolveFreshNoveltyMetadataAuthoritySource(undefined), undefined);
});

test("the canonical identity resolver reproduces the anchor registry's transitive alias union", () => {
  const authorities = [
    {
      title: "Paper A (arXiv record)",
      source: "fresh arXiv search",
      identityAliases: ["https://arxiv.org/abs/2501.00001"],
      abstractAvailable: true,
    },
    {
      title: "Paper A (DOI record)",
      source: "fresh INSPIRE search",
      identityAliases: ["https://doi.org/10.1000/a", "doi:10.1000/a"],
      abstractAvailable: false,
    },
    {
      title: "Paper A (survey record)",
      source: "Literature Survey",
      identityAliases: ["arxiv:2501.00001", "doi:10.1000/a"],
      abstractAvailable: true,
    },
    {
      title: "Paper B",
      source: "fresh arXiv search",
      identityAliases: ["https://arxiv.org/abs/2501.00002"],
      abstractAvailable: true,
    },
  ];
  const registry = buildCanonicalNoveltyMetadataAnchorRegistry(authorities);
  assert.deepEqual(
    registry.map((row) => [row.canonicalIdentifier, row.source, row.title]),
    [
      ["arxiv:2501.00001", "fresh arXiv search", "Paper A (arXiv record)"],
      ["arxiv:2501.00001", "fresh INSPIRE search", "Paper A (DOI record)"],
      ["arxiv:2501.00001", "Literature Survey", "Paper A (survey record)"],
      ["arxiv:2501.00002", "fresh arXiv search", "Paper B"],
    ],
  );
  const resolve = buildNoveltyCanonicalIdentityResolver(
    authorities.map((authority) => authority.identityAliases),
  );
  const doiOnly = resolve(["doi:10.1000/a"]);
  assert.equal(doiOnly.canonicalIdentifier, "arxiv:2501.00001");
  assert.deepEqual(doiOnly.identityAliases, registry[1].identityAliases);
  assert.equal(resolve(["https://arxiv.org/abs/2501.00002"]).canonicalIdentifier, "arxiv:2501.00002");
  // An alias never seen resolves to its own set instead of joining a group.
  assert.equal(resolve(["https://arxiv.org/abs/2501.00099"]).canonicalIdentifier, "arxiv:2501.00099");
  assert.equal(resolve([]).canonicalIdentifier, "");
});

test("unique record groups collapse aliases, providers, and ideas onto one paper and keep every provider record", () => {
  const arxivRecord = reference({
    title: "Paper A",
    url: "https://arxiv.org/abs/2501.00001",
    abstract: "Abstract A.",
    note: "Abstract A.",
  });
  const inspireRecord = reference({
    title: "Paper A",
    url: "https://doi.org/10.1000/a",
    source: "INSPIRE literature search",
    doi: "10.1000/a",
    abstract: "Abstract A from the second provider.",
    note: "Journal 2025 Abstract A from the second provider.",
    journal: "Journal",
    year: "2025",
  });
  const paperB = reference({
    title: "Paper B",
    url: "https://arxiv.org/abs/2501.00002",
    abstract: "Abstract B.",
  });
  const unknownProvider = reference({
    title: "Paper C",
    url: "https://example.org/c",
    source: "Publisher site",
  });
  const perIdea = [
    { ideaId: "idea-1", references: [arxivRecord, inspireRecord, unknownProvider] },
    { ideaId: "idea-2", references: [arxivRecord, paperB] },
  ];
  const authorities = [
    ...perIdea.flatMap((entry) => entry.references.flatMap((record) => {
      const source = resolveFreshNoveltyMetadataAuthoritySource(record.source);
      return source ? [buildNoveltySelectionEvidenceAuthority(record, source)] : [];
    })),
    {
      title: "Paper A (survey)",
      source: "Literature Survey",
      identityAliases: ["arxiv:2501.00001", "doi:10.1000/a"],
      abstractAvailable: true,
    },
  ];
  const registry = buildCanonicalNoveltyMetadataAnchorRegistry(authorities);
  const freshCanonicalCount = new Set(
    registry
      .filter((row) => row.source.startsWith("fresh "))
      .map((row) => row.canonicalIdentifier),
  ).size;
  const resolve = buildNoveltyCanonicalIdentityResolver(
    authorities.map((authority) => authority.identityAliases),
  );
  const result = buildNoveltyUniqueRecordGroups(perIdea, resolve);
  assert.equal(result.groups.length, freshCanonicalCount);
  assert.deepEqual(
    result.groups.map((group) => group.canonicalIdentifier),
    ["arxiv:2501.00001", "arxiv:2501.00002"],
  );
  const groupA = result.groups[0];
  assert.deepEqual(groupA.ideaIds, ["idea-1", "idea-2"]);
  assert.equal(groupA.records.length, 2, "both provider records are kept once each");
  assert.deepEqual(groupA.records[0], omitDerivedNoveltyReferenceNote(arxivRecord));
  assert.deepEqual(groupA.records[1], omitDerivedNoveltyReferenceNote(inspireRecord));
  assert.deepEqual(result.groups[1].ideaIds, ["idea-2"]);
  assert.deepEqual(result.unidentifiedRecords, [
    { ideaId: "idea-1", title: "Paper C", source: "Publisher site", url: "https://example.org/c" },
  ]);
  assert.deepEqual(
    result.hitsByIdeaId.get("idea-1")?.map((hit) => [hit.canonicalIdentifier, hit.source]),
    [["arxiv:2501.00001", "arXiv"], ["arxiv:2501.00001", "INSPIRE literature search"]],
  );
  assert.deepEqual(
    result.hitsByIdeaId.get("idea-2")?.map((hit) => hit.canonicalIdentifier),
    ["arxiv:2501.00001", "arxiv:2501.00002"],
  );
  // Inputs are untouched (the omission happens on copies).
  assert.equal(arxivRecord.note, "Abstract A.");
});

test("deduplicated retrieval attachments resolve only when the table, every hit list, and the recorded count agree", () => {
  const ideas = [{ id: "idea-1", title: "One" }, { id: "idea-2", title: "Two" }];
  assert.equal(resolveDeduplicatedNoveltyRetrievalAttachments(undefined, ideas, 3), undefined);
  assert.equal(
    resolveDeduplicatedNoveltyRetrievalAttachments(
      { uniqueRecordsPath: "x/novelty-unique-records.json", uniqueRecordGroupCount: 3 },
      ideas,
      3,
    ),
    undefined,
  );
  const partial = resolveDeduplicatedNoveltyRetrievalAttachments(
    {
      uniqueRecordsPath: "x/novelty-unique-records.json",
      hitListPaths: ["x/idea-1-hits.json"],
      uniqueRecordGroupCount: 3,
    },
    ideas,
    3,
  );
  assert.equal(partial, undefined, "a missing hit list falls back to the legacy per-idea files");
  const completeHitLists = {
    uniqueRecordsPath: "x/novelty-unique-records.json",
    hitListPaths: ["x/idea-2-hits.json", "x/idea-1-hits.json"],
  };
  assert.equal(
    resolveDeduplicatedNoveltyRetrievalAttachments(completeHitLists, ideas, 3),
    undefined,
    "a table without its recorded group count cannot assert the count equality",
  );
  assert.equal(
    resolveDeduplicatedNoveltyRetrievalAttachments(
      { ...completeHitLists, uniqueRecordGroupCount: 2 },
      ideas,
      3,
    ),
    undefined,
    "a recorded group count that differs from metadataCandidateCount falls back to the legacy files",
  );
  const complete = resolveDeduplicatedNoveltyRetrievalAttachments(
    { ...completeHitLists, uniqueRecordGroupCount: 3 },
    ideas,
    3,
  );
  assert.equal(complete?.uniqueRecordsPath, "x/novelty-unique-records.json");
  assert.equal(complete?.uniqueRecordGroupCount, 3);
  assert.equal(complete?.hitListPathByIdeaId.get("idea-1"), "x/idea-1-hits.json");
  assert.equal(complete?.hitListPathByIdeaId.get("idea-2"), "x/idea-2-hits.json");
});

function boardIdea(id: string, title: string, rank: number): ResearchIdea {
  return {
    id,
    title,
    proposerModelId: `model-${id}`,
    proposerLabel: `Proposer ${id}`,
    proposerType: "chair",
    summary: `Summary for ${title}`,
    motivation: `Motivation for ${title}`,
    firstStep: `First step for ${title}`,
    risks: `Risk for ${title}`,
    requiredSourceData: `Required source data for ${title}`,
    optionalData: "",
    dataSufficiency: `Data sufficiency for ${title}`,
    revisionNote: "",
    references: [],
    aiScores: [],
    aggregateScore: { innovation: 0, researchValue: 0, feasibility: 0, total: 0 },
    rank,
  } as unknown as ResearchIdea;
}

function noveltySessionFixture(ideas: ResearchIdea[]): ResearchSession {
  const now = "2026-09-02T00:00:00.000Z";
  return {
    id: "novelty-retrieval-dedup",
    title: "Novelty retrieval dedup",
    createdAt: now,
    updatedAt: now,
    workspacePath: "C:/fixture",
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "idea_generation",
      topicPrompt: "source",
      topicSummary: "source",
      topicNotes: [],
      documentSummary: "source digest",
      potentialDirections: [],
      literatureReferences: [],
      literatureCitationPlan: [],
      literatureSurveyNotes: [],
      literatureSurveyRound: 1,
      userScoringState: "skipped",
      ideas,
      ideaLedger: [],
      topIdeaIds: ideas.map((idea) => idea.id),
      rejectedIdeaIds: [],
      sourceDigestJsonPath: "C:/fixture/source-digest/source_digest.json",
      papers: [],
    },
    authors: [],
    documents: [],
    messages: [],
    activity: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
  } as unknown as ResearchSession;
}

type CapturedAttachment = { id: string; label: string; path?: string; required?: boolean };

async function captureNoveltyContextCheckAttachments(
  preparedSearch: Record<string, unknown>,
): Promise<CapturedAttachment[]> {
  const ideas = [boardIdea("idea-1", "One", 1), boardIdea("idea-2", "Two", 2)];
  const session = noveltySessionFixture(ideas);
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  const sentinel = new Error("attachments captured; the transport is not exercised here");
  let captured: CapturedAttachment[] | undefined;
  const internal = service as unknown as {
    buildCriticalWorkflowArtifactBundleForPrompt(attachments: CapturedAttachment[]): Promise<string>;
    generateApiNoveltyContextCheckArtifact(
      currentSession: ResearchSession,
      currentIdeas: ResearchIdea[],
      model: unknown,
      signal: undefined,
      prepared: unknown,
    ): Promise<unknown>;
  };
  internal.buildCriticalWorkflowArtifactBundleForPrompt = async (attachments) => {
    captured = attachments;
    throw sentinel;
  };
  await assert.rejects(
    internal.generateApiNoveltyContextCheckArtifact(
      session,
      ideas,
      { id: "chair", label: "Chair" },
      undefined,
      {
        model: { id: "chair", label: "Chair" },
        searchPlanPath: "C:/fixture/idea-novelty-search/search-plan.json",
        sourceBibliographyPath: "C:/fixture/idea-novelty-search/source-bibliography.json",
        retrievalManifestPath: "C:/fixture/idea-novelty-search/retrieval-manifest.json",
        metadataAnchorRegistryPath: "C:/fixture/idea-novelty-search/metadata-anchor-registry.json",
        metadataResultPaths: [
          "C:/fixture/idea-novelty-search/idea-1.json",
          "C:/fixture/idea-novelty-search/idea-2.json",
        ],
        retrievalFailureCount: 0,
        retrievalTruncationCount: 0,
        metadataEvidenceAuthorities: [],
        metadataCandidateCount: 3,
        projectedNoveltyObligationIds: [],
        requiredUnresolvedSearchGaps: [],
        ...preparedSearch,
      },
    ),
    (error: unknown) => error === sentinel,
  );
  assert.ok(captured, "the artifact bundle request was not observed");
  return captured;
}

test("Novelty Context Check registers the unique table and hit lists in place of the per-idea files, and falls back otherwise", async () => {
  const deduplicated = await captureNoveltyContextCheckAttachments({
    uniqueRecordsPath: "C:/fixture/idea-novelty-search/novelty-unique-records.json",
    hitListPaths: [
      "C:/fixture/idea-novelty-search/idea-1-hits.json",
      "C:/fixture/idea-novelty-search/idea-2-hits.json",
    ],
    uniqueRecordGroupCount: 3,
  });
  const deduplicatedIds = deduplicated.map((attachment) => attachment.id);
  assert.ok(deduplicatedIds.includes("novelty-unique-records-json"));
  assert.ok(deduplicatedIds.includes("idea-novelty-search-hits-idea-1"));
  assert.ok(deduplicatedIds.includes("idea-novelty-search-hits-idea-2"));
  assert.equal(deduplicatedIds.some((id) => id.startsWith("idea-novelty-search-results-")), false);
  const table = deduplicated.find((attachment) => attachment.id === "novelty-unique-records-json");
  assert.equal(table?.path, "C:/fixture/idea-novelty-search/novelty-unique-records.json");
  assert.equal(table?.required, true);
  assert.match(table?.label ?? "", /3 group\(s\) = metadataCandidateCount/);
  for (const ideaId of ["idea-1", "idea-2"]) {
    const hitList = deduplicated.find((attachment) => attachment.id === `idea-novelty-search-hits-${ideaId}`);
    assert.equal(hitList?.path, `C:/fixture/idea-novelty-search/${ideaId}-hits.json`);
    assert.equal(hitList?.required, true);
  }
  // The plan, the manifest, and the registry stay registered alongside the table and
  // the hit lists; only the per-idea complete files are replaced.
  assert.ok(deduplicatedIds.includes("idea-novelty-search-plan-json"));
  assert.ok(deduplicatedIds.includes("idea-novelty-retrieval-manifest-json"));
  assert.ok(deduplicatedIds.includes("novelty-metadata-anchor-registry-json"));

  const legacyExpectations: Array<[string, Record<string, unknown>]> = [
    ["a prepared search that predates the table", {}],
    [
      "a missing hit list",
      {
        uniqueRecordsPath: "C:/fixture/idea-novelty-search/novelty-unique-records.json",
        hitListPaths: ["C:/fixture/idea-novelty-search/idea-1-hits.json"],
        uniqueRecordGroupCount: 3,
      },
    ],
    [
      "a recorded group count that differs from metadataCandidateCount",
      {
        uniqueRecordsPath: "C:/fixture/idea-novelty-search/novelty-unique-records.json",
        hitListPaths: [
          "C:/fixture/idea-novelty-search/idea-1-hits.json",
          "C:/fixture/idea-novelty-search/idea-2-hits.json",
        ],
        uniqueRecordGroupCount: 2,
      },
    ],
  ];
  for (const [reason, preparedSearch] of legacyExpectations) {
    const legacy = await captureNoveltyContextCheckAttachments(preparedSearch);
    const legacyIds = legacy.map((attachment) => attachment.id);
    assert.equal(legacyIds.includes("novelty-unique-records-json"), false, reason);
    assert.equal(legacyIds.some((id) => id.startsWith("idea-novelty-search-hits-")), false, reason);
    for (const ideaId of ["idea-1", "idea-2"]) {
      const perIdea = legacy.find((attachment) => attachment.id === `idea-novelty-search-results-${ideaId}`);
      assert.equal(perIdea?.path, `C:/fixture/idea-novelty-search/${ideaId}.json`, reason);
      assert.equal(perIdea?.required, true, reason);
    }
  }
});

test("inherited v3 compatibility: Novelty retrieval persistence writes v4 candidate files, an audit sidecar, the unique table, and hit lists", () => {
  const preparation = methodText("prepareIdeaNoveltySearchArtifacts");
  assert.match(preparation, /autophysicist-idea-novelty-candidates-v4/);
  assert.match(preparation, /-retrieval-audit\.json/);
  assert.match(preparation, /autophysicist-idea-novelty-retrieval-audit-v1/);
  assert.match(preparation, /novelty-unique-records\.json/);
  assert.match(preparation, /autophysicist-novelty-unique-records-v1/);
  assert.match(preparation, /-hits\.json/);
  assert.match(preparation, /autophysicist-idea-novelty-hits-v1/);
  assert.match(preparation, /omitDerivedNoveltyReferenceNote/);
  assert.match(preparation, /buildNoveltyUniqueRecordGroups/);
  assert.match(preparation, /buildNoveltyCanonicalIdentityResolver/);
  assert.match(preparation, /uniqueRecordGroupCount/);
  assert.match(preparation, /countConsistency/);
  // The complete references stay in the durable per-idea file; the audit sidecar owns
  // coverage and diagnostics; nothing is ranked or summarized locally.
  assert.match(preparation, /references: references\.map\(\(reference\) => omitDerivedNoveltyReferenceNote\(reference\)\)/);
  assert.match(preparation, /retrievalCoverage/);
  assert.match(preparation, /retrievalDiagnostics/);

  const loader = methodText("loadValidatedNoveltyAuthorityForResearchTarget");
  assert.match(loader, /restoreOmittedNoveltyReferenceNote/);
  assert.match(loader, /resolveFreshNoveltyMetadataAuthoritySource/);

  const generation = methodText("generateApiNoveltyContextCheckArtifact");
  assert.match(generation, /resolveDeduplicatedNoveltyRetrievalAttachments/);
  assert.match(generation, /novelty-unique-records-json/);
  assert.match(generation, /idea-novelty-search-hits-\$\{idea\.id\}/);
  assert.match(generation, /idea-novelty-search-results-\$\{idea\.id\}/, "legacy per-idea files remain the fallback");
  assert.match(generation, /WORKFLOW_PHASE_BOUND_OUTPUT_RULE/);
  assert.doesNotMatch(generation, /WORKFLOW_LATEX_ONLY_ARTIFACT_RULE/);
  assert.match(generation, /unique canonical paper group\(s\) across every dedicated search \(metadataCandidateCount = /);
  assert.match(workflowPromptCatalogText, /unique canonical paper group\(s\) across every dedicated search/);
  assert.match(workflowPromptCatalogText, /one unique-record table plus one hit list per idea/);

  const uniqueGroups = functionText("buildNoveltyUniqueRecordGroups");
  assert.doesNotMatch(uniqueGroups, /\.sort\(\(left, right\) =>\s*\(right|score|rank/i);
  assert.match(designCharterText, /novelty-unique-records\.json/);
  assert.match(designCharterText, /noteOmitted/);
});
