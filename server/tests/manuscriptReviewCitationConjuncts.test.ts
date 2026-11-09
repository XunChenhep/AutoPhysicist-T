import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  MANUSCRIPT_REVIEW_STAGE_LABEL,
  OrchestratorService,
  WORKFLOW_STAGE_RETRY_REPAIR_STAGE_LABELS,
  collectManuscriptReviewTransportConjunctIssues,
  parseManuscriptReadinessValue,
} from "../src/services/orchestrator.js";
import {
  buildManuscriptCitationFacts,
  buildManuscriptCitationInputShas,
  buildManuscriptDraftCitationPrecheckLines,
  buildManuscriptReviewArtifactJsonValidationId,
  buildStagedBibKeyEquivalence,
  buildStagedBibliographyCitationKeyAliases,
  collectManuscriptReviewCitationConjunctIssues,
  type ManuscriptCitationFacts,
} from "../src/services/manuscriptReviewEvidence.js";
import {
  MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS,
  MANUSCRIPT_REVIEW_ROUTE_MESSAGES,
} from "../src/services/manuscriptReviewRouting.js";
import { mergeMonotonicWorkflowCounters, normalizeWorkflow } from "../src/services/storage.js";
import { parseWorkflowArtifactMarkers } from "../src/services/workflowPromptInput.js";
import type { ResearchCitationPlanEntry, ResearchSession, ResearchWorkflowState } from "../src/types.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const relayArchive = path.join(repoRoot, "app-data", "live-api", "claude", "done");

// ---------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------

function plan(entries: Array<{ bucket?: string; label?: string; minimum: number; keys: string[] }>): ResearchCitationPlanEntry[] {
  return entries.map((entry, index) => ({
    bucket: (entry.bucket ?? "core_method") as ResearchCitationPlanEntry["bucket"],
    label: entry.label ?? `Bucket ${index + 1}`,
    rationale: "Fixture rationale.",
    targetSections: ["Introduction"],
    minimumCitationCount: entry.minimum,
    references: entry.keys.map((key) => ({ title: `Title ${key}`, url: `https://example.org/${key}`, bibtexKey: key })),
  }));
}

function bib(entries: Array<{ key: string; eprint?: string }>): string {
  return entries
    .map((entry) =>
      [
        `@article{${entry.key},`,
        `  title = {Title ${entry.key}},`,
        ...(entry.eprint ? [`  eprint = {${entry.eprint}},`] : []),
        "  year = {2024}",
        "}",
      ].join("\n"))
    .join("\n\n");
}

function tex(keys: string[]): string {
  return [
    "\\documentclass{article}",
    "\\begin{document}",
    ...keys.map((key) => `Cited work~\\cite{${key}}.`),
    "\\bibliographystyle{plain}",
    "\\bibliography{references}",
    "\\end{document}",
  ].join("\n");
}

const routeTarget = MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS.includes("Manuscript Draft")
  ? "Manuscript Draft"
  : MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS[0]!;

/** A complete, honest, non-proceeding Manuscript Review artifact that every conjunct accepts. */
function honestArtifact(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    status: "needs_revision",
    summary: "Referee summary of the fixture manuscript.",
    manuscriptReadiness: "arxiv_ready",
    journalLevelStatus: "needs_repair",
    contractAlignmentStatus: "aligned",
    scientificContributionReadiness: "arxiv_only",
    implementationValidityStatus: "validated",
    centralClaimStatus: "preserved",
    minimumPublishableProjectStatus: "met",
    citationCoverageStatus: "incomplete",
    passedChecks: ["Structure check passed."],
    failedChecks: ["Citation coverage check failed."],
    issues: ["One assigned reference bucket is below its declared minimum."],
    refereeFindings: [],
    requiredActions: ["Cite the assigned references of the short bucket."],
    journalLevelIssues: ["Citation coverage is incomplete."],
    requiredJournalActions: ["Complete the citation plan coverage."],
    journalLevelChecks: ["Citation-plan coverage audited against the staged bibliography."],
    primaryRepairRoute: {
      target: routeTarget,
      reason: "The manuscript does not meet the API-authored citation plan.",
      action: "Cite the uncited assigned keys the staged bibliography resolves.",
    },
    allowedToProceed: false,
    nextStageRecommendation: routeTarget,
    ...overrides,
  };
}

function unmetFacts(): ManuscriptCitationFacts {
  return buildManuscriptCitationFacts({
    manuscriptLatex: tex(["key-a"]),
    stagedBibText: bib([{ key: "key-a" }, { key: "key-b" }, { key: "key-c" }]),
    citationPlan: plan([{ label: "Core method", minimum: 2, keys: ["key-a", "key-b", "key-c"] }]),
  });
}

function metFacts(): ManuscriptCitationFacts {
  return buildManuscriptCitationFacts({
    manuscriptLatex: tex(["key-a", "key-b"]),
    stagedBibText: bib([{ key: "key-a" }, { key: "key-b" }, { key: "key-c" }]),
    citationPlan: plan([{ label: "Core method", minimum: 2, keys: ["key-a", "key-b", "key-c"] }]),
  });
}

function noPlanFacts(): ManuscriptCitationFacts {
  return buildManuscriptCitationFacts({
    manuscriptLatex: tex(["key-a"]),
    stagedBibText: bib([{ key: "key-a" }]),
    citationPlan: [],
  });
}

// ---------------------------------------------------------------------------------------
// Archived relay replay (skipped when the recorded live pairs are not in this checkout).
// ---------------------------------------------------------------------------------------

interface ArchivedAudit {
  bibliographyFacts: {
    citationKeysUsedByManuscript: string[];
    compiledBibliographyKeys: string[];
    citationKeysMissingFromCompiledBibliography: string[];
    citationPlanCoverageFacts: {
      planPresent: boolean;
      allApiMinimumsMet: boolean | null;
      bucketFacts: Array<{
        bucket: string;
        label: string;
        targetSections: string[];
        declaredMinimumCitationCount: number;
        assignedCitationKeys: string[];
        citedAssignedKeys: string[];
        minimumMet: boolean;
      }>;
    };
  };
  manuscriptArtifacts: {
    tex: { sha256?: string };
    compiledBibliography: { sha256?: string };
  };
}

function readArchivedManuscriptReviewRound(
  t: TestContext,
  id: string,
):
  | {
      receivedAt: string;
      artifactJson: Record<string, unknown>;
      audit: ArchivedAudit;
      manuscriptLatex: string;
    }
  | undefined {
  const requestPath = path.join(relayArchive, `req-${id}.json`);
  const responsePath = path.join(relayArchive, `resp-${id}.txt`);
  if (!fs.existsSync(requestPath) || !fs.existsSync(responsePath)) {
    t.skip("recorded live relay pair is not present in this checkout");
    return undefined;
  }
  const request = JSON.parse(fs.readFileSync(requestPath, "utf8")) as { prompt?: string; receivedAt?: string };
  const prompt = typeof request.prompt === "string" ? request.prompt : "";
  const markers = parseWorkflowArtifactMarkers(prompt);
  const auditMarker = markers.find((entry) => entry.label === "Manuscript Compile and Render Audit JSON");
  const texMarker = markers.find((entry) => entry.label === "Complete Manuscript Draft TeX");
  assert.ok(auditMarker && texMarker, "the recorded prompt attaches the audit and the manuscript TeX");
  const response = JSON.parse(fs.readFileSync(responsePath, "utf8")) as { artifactJson?: unknown };
  const artifactJson = response.artifactJson;
  assert.ok(artifactJson && typeof artifactJson === "object" && !Array.isArray(artifactJson));
  return {
    receivedAt: request.receivedAt ?? "",
    artifactJson: artifactJson as Record<string, unknown>,
    audit: JSON.parse(auditMarker.content) as ArchivedAudit,
    manuscriptLatex: texMarker.content,
  };
}

/**
 * The citation plan is not attached to Manuscript Review; the audit's bucket facts carry
 * every identity the coverage computation reads (bucket, label, declared minimum, assigned
 * keys), and the staged references.bib is represented by its recorded key set.
 */
function reconstructArchivedInputs(audit: ArchivedAudit): {
  citationPlan: ResearchCitationPlanEntry[];
  stagedBibText: string;
} {
  return {
    citationPlan: audit.bibliographyFacts.citationPlanCoverageFacts.bucketFacts.map((bucket) => ({
      bucket: bucket.bucket as ResearchCitationPlanEntry["bucket"],
      label: bucket.label,
      rationale: "",
      targetSections: bucket.targetSections,
      minimumCitationCount: bucket.declaredMinimumCitationCount,
      references: bucket.assignedCitationKeys.map((key) => ({ title: key, url: "", bibtexKey: key })),
    })),
    stagedBibText: bib(audit.bibliographyFacts.compiledBibliographyKeys.map((key) => ({ key }))),
  };
}

test("replay: the three archived Manuscript Review rounds (03:05, 03:17, 03:30) yield (defect, defect, []) deterministically", (t) => {
  const rounds = [
    { id: "1787774248057", expectDefect: true },
    { id: "1787774248058", expectDefect: true },
    { id: "1787774248059", expectDefect: false },
  ];
  const identities: string[] = [];
  for (const round of rounds) {
    const pair = readArchivedManuscriptReviewRound(t, round.id);
    if (!pair) return;
    const inputs = reconstructArchivedInputs(pair.audit);
    const facts = buildManuscriptCitationFacts({
      manuscriptLatex: pair.manuscriptLatex,
      stagedBibText: inputs.stagedBibText,
      citationPlan: inputs.citationPlan,
    });
    const factsAgain = buildManuscriptCitationFacts({
      manuscriptLatex: pair.manuscriptLatex,
      stagedBibText: inputs.stagedBibText,
      citationPlan: inputs.citationPlan,
    });
    assert.equal(JSON.stringify(facts), JSON.stringify(factsAgain), `${round.id}: the facts are a pure function of their inputs`);
    // The single-source computation reproduces the archived audit's exact-key facts.
    assert.deepEqual(facts.citationKeysUsedByManuscript, pair.audit.bibliographyFacts.citationKeysUsedByManuscript);
    assert.deepEqual(
      facts.citationKeysMissingFromStagedBibliography,
      pair.audit.bibliographyFacts.citationKeysMissingFromCompiledBibliography,
    );
    assert.equal(facts.planPresent, true);
    assert.equal(facts.planSatisfiableWithStagedBibliography, true, `${round.id}: the archived plan was satisfiable`);
    assert.equal(
      facts.allApiMinimumsMetWithStagedAliases,
      pair.audit.bibliographyFacts.citationPlanCoverageFacts.allApiMinimumsMet,
      `${round.id}: alias-aware coverage equals the archived exact coverage (the recorded key set carries no e-print aliases)`,
    );
    assert.equal(pair.artifactJson.citationCoverageStatus, "covered", `${round.id}: the recorded verdict claimed coverage`);
    const issues = collectManuscriptReviewTransportConjunctIssues(pair.artifactJson, facts);
    if (round.expectDefect) {
      assert.equal(issues.length, 1, `${round.id}: exactly the citation conjunct is defective`);
      assert.match(issues[0]!, /citationCoverageStatus=covered contradicts the engine-measured citation-plan coverage/);
      assert.match(issues[0]!, /allApiMinimumsMetWithStagedAliases=false/);
      for (const bucket of facts.bucketShortfalls) {
        assert.ok(issues[0]!.includes(`"${bucket.label}" (${bucket.bucket})`), `${round.id}: bucket ${bucket.bucket} is listed with its shortfall`);
        assert.ok(issues[0]!.includes(`shortfall ${bucket.shortfall}`));
      }
      assert.equal(facts.bucketShortfalls.length, 4, `${round.id}: every bucket was short`);
    } else {
      assert.deepEqual(issues, [], `${round.id}: the accepted round has no conjunct defect`);
      assert.equal(facts.bucketShortfalls.length, 0);
    }
    identities.push(
      buildManuscriptReviewArtifactJsonValidationId({
        tex: pair.audit.manuscriptArtifacts.tex.sha256 ?? "",
        bib: pair.audit.manuscriptArtifacts.compiledBibliography.sha256 ?? "",
        plan: facts.inputShas.plan,
      }),
    );
  }
  // The staged bibliography changed between the rounds (101 -> 114 -> 124 keys), so the
  // contract identity changed with it and no earlier rejected sidecar could be offered back.
  assert.equal(new Set(identities).size, 3, "a changed bibliography or plan changes the validation identity");
  for (const identity of identities) {
    assert.match(identity, /^manuscript-review-static-[0-9a-f]{16}$/);
  }
});

// ---------------------------------------------------------------------------------------
// Validation identity
// ---------------------------------------------------------------------------------------

test("the Manuscript Review validation identity is sha16 of the tex/bib/plan SHA-256s and changes with any of them", () => {
  const base = { tex: "a".repeat(64), bib: "b".repeat(64), plan: "c".repeat(64) };
  const identity = buildManuscriptReviewArtifactJsonValidationId(base);
  assert.match(identity, /^manuscript-review-static-[0-9a-f]{16}$/);
  assert.equal(buildManuscriptReviewArtifactJsonValidationId({ ...base }), identity, "deterministic");
  assert.notEqual(buildManuscriptReviewArtifactJsonValidationId({ ...base, bib: "d".repeat(64) }), identity);
  assert.notEqual(buildManuscriptReviewArtifactJsonValidationId({ ...base, tex: "d".repeat(64) }), identity);
  assert.notEqual(buildManuscriptReviewArtifactJsonValidationId({ ...base, plan: "d".repeat(64) }), identity);
  const shas = buildManuscriptCitationInputShas({ manuscriptLatex: "x", stagedBibText: "y", citationPlan: [] });
  assert.match(shas.tex, /^[0-9a-f]{64}$/);
  assert.match(shas.bib, /^[0-9a-f]{64}$/);
  assert.match(shas.plan, /^[0-9a-f]{64}$/);
  assert.deepEqual(unmetFacts().inputShas, buildManuscriptCitationInputShas({
    manuscriptLatex: tex(["key-a"]),
    stagedBibText: bib([{ key: "key-a" }, { key: "key-b" }, { key: "key-c" }]),
    citationPlan: plan([{ label: "Core method", minimum: 2, keys: ["key-a", "key-b", "key-c"] }]),
  }));
});

test("Manuscript Review joins the operator-retry repair label table after the data stages", () => {
  assert.equal(MANUSCRIPT_REVIEW_STAGE_LABEL, "Manuscript Review");
  assert.equal(WORKFLOW_STAGE_RETRY_REPAIR_STAGE_LABELS.at(-1), MANUSCRIPT_REVIEW_STAGE_LABEL);
  assert.equal(WORKFLOW_STAGE_RETRY_REPAIR_STAGE_LABELS.length, 7);
});

// ---------------------------------------------------------------------------------------
// Alias-aware single-source facts
// ---------------------------------------------------------------------------------------

test("e-print aliases of the staged references.bib match a plan key spelled as the survey-side arxiv_* form", () => {
  const stagedBibText = bib([{ key: "Aoki:2006we", eprint: "hep-lat/0611014" }, { key: "Other:2020", eprint: "2001.01234v2" }]);
  assert.deepEqual(buildStagedBibliographyCitationKeyAliases(stagedBibText), {
    "Aoki:2006we": ["arxiv_hep_lat_0611014"],
    "Other:2020": ["arxiv_2001_01234v2"],
  });
  const equivalence = buildStagedBibKeyEquivalence(stagedBibText);
  assert.ok(equivalence.has("aoki:2006we"));
  assert.ok(equivalence.has("arxiv_hep_lat_0611014"));
  assert.ok(equivalence.has("arxiv_2001_01234"), "the version suffix is stripped for matching");
  const facts = buildManuscriptCitationFacts({
    manuscriptLatex: tex(["Aoki:2006we"]),
    stagedBibText,
    citationPlan: plan([{ label: "Core method", minimum: 1, keys: ["arxiv_hep_lat_0611014"] }]),
  });
  assert.equal(facts.allApiMinimumsMetWithStagedAliases, true);
  assert.equal(facts.planSatisfiableWithStagedBibliography, true);
  assert.deepEqual(facts.bucketShortfalls, []);
  assert.deepEqual(facts.citationKeysMissingFromStagedBibliography, []);
  assert.equal(facts.stagedBibKeyCount, 2);
});

test("an engine-side plan / staged-bibliography contradiction is reported as such and spends no revision", () => {
  const facts = buildManuscriptCitationFacts({
    manuscriptLatex: tex(["key-a"]),
    stagedBibText: bib([{ key: "key-a" }]),
    citationPlan: plan([{ label: "Core method", minimum: 2, keys: ["key-a", "not-staged-1", "not-staged-2"] }]),
  });
  assert.equal(facts.planSatisfiableWithStagedBibliography, false);
  assert.equal(facts.planContradictions.length, 1);
  assert.match(facts.planContradictions[0]!, /declares a minimum of 2 but only 1 of its 3 assigned key\(s\) resolve through the staged references\.bib/);
  const precheck = buildManuscriptDraftCitationPrecheckLines(facts);
  assert.deepEqual(precheck.revisionLines, []);
  assert.deepEqual(precheck.contradictionLines, facts.planContradictions);
});

test("the draft precheck lists each bucket shortfall with the resolvable uncited keys and every unresolvable cited key", () => {
  const facts = buildManuscriptCitationFacts({
    manuscriptLatex: tex(["key-a", "ghost-key"]),
    stagedBibText: bib([{ key: "key-a" }, { key: "key-b" }, { key: "key-c" }]),
    citationPlan: plan([
      { label: "Core method", minimum: 2, keys: ["key-a", "key-b", "key-c"] },
      { bucket: "physics_background", label: "Background", minimum: 1, keys: ["key-c"] },
    ]),
  });
  assert.equal(facts.planSatisfiableWithStagedBibliography, true);
  assert.equal(facts.allApiMinimumsMetWithStagedAliases, false);
  assert.deepEqual(facts.citationKeysMissingFromStagedBibliography, ["ghost-key"]);
  assert.deepEqual(
    facts.bucketShortfalls.map((entry) => [entry.bucket, entry.shortfall, entry.uncitedAssignedKeysInStagedBibliography]),
    [
      ["core_method", 1, ["key-b", "key-c"]],
      ["physics_background", 1, ["key-c"]],
    ],
  );
  const precheck = buildManuscriptDraftCitationPrecheckLines(facts);
  assert.equal(precheck.revisionLines.length, 3);
  assert.match(precheck.revisionLines[0]!, /^Citation plan shortfall \(engine-measured against the staged references\.bib\): "Core method" \(core_method\): declared minimum 2, cited assigned keys 1, shortfall 1; uncited assigned keys available in the staged references\.bib: key-b, key-c\.$/);
  assert.match(precheck.revisionLines[1]!, /"Background" \(physics_background\): declared minimum 1, cited assigned keys 0, shortfall 1/);
  assert.match(precheck.revisionLines[2]!, /^Cited keys absent from the staged references\.bib \(undefined citations at compile time; cite only staged keys\): ghost-key\.$/);
  assert.deepEqual(precheck.contradictionLines, []);
  // Met facts request nothing.
  assert.deepEqual(buildManuscriptDraftCitationPrecheckLines(metFacts()), { revisionLines: [], contradictionLines: [] });
});

// ---------------------------------------------------------------------------------------
// In-transport conjuncts: every defect at once, wording anchored on the routing constant
// ---------------------------------------------------------------------------------------

test("the 60542e04 route forms are in-transport defects: empty reason/action, and a missing route for a non-proceeding verdict", () => {
  const emptyRoute = collectManuscriptReviewTransportConjunctIssues(
    honestArtifact({ primaryRepairRoute: { target: routeTarget, reason: "", action: "" } }),
    unmetFacts(),
  );
  assert.deepEqual(emptyRoute, [
    MANUSCRIPT_REVIEW_ROUTE_MESSAGES.reasonRequired,
    MANUSCRIPT_REVIEW_ROUTE_MESSAGES.actionRequired,
  ]);
  const missingRoute = collectManuscriptReviewTransportConjunctIssues(
    honestArtifact({ primaryRepairRoute: null }),
    unmetFacts(),
  );
  assert.ok(missingRoute.includes(MANUSCRIPT_REVIEW_ROUTE_MESSAGES.requiredForNonJournalReady));
  // Without a route the recommendation cannot be bound, so nothing else is flagged.
  assert.deepEqual(missingRoute, [MANUSCRIPT_REVIEW_ROUTE_MESSAGES.requiredForNonJournalReady]);
});

test("every conjunct defect is emitted together, and an honest artifact passes", () => {
  assert.deepEqual(collectManuscriptReviewTransportConjunctIssues(honestArtifact(), unmetFacts()), []);
  assert.deepEqual(collectManuscriptReviewTransportConjunctIssues(honestArtifact(), undefined), []);
  // A complete route with a non-canonical target still binds the next-stage check (the gate
  // parses target/reason/action before comparing); an incomplete route cannot be bound, so
  // only its own defects are reported (exactly what the gate rejects first).
  const everything = collectManuscriptReviewTransportConjunctIssues(
    honestArtifact({
      primaryRepairRoute: { target: "Not A Stage", reason: "Because.", action: "Do it." },
      manuscriptReadiness: "journal_ready",
      nextStageRecommendation: "Final Report",
      citationCoverageStatus: "not_applicable",
    }),
    unmetFacts(),
  );
  assert.ok(everything.includes(MANUSCRIPT_REVIEW_ROUTE_MESSAGES.targetMustBeCanonical(MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS)));
  assert.ok(everything.some((issue) => /manuscriptReadiness=journal_ready and journalLevelStatus=needs_repair disagree/.test(issue)));
  assert.ok(everything.some((issue) => /nextStageRecommendation must be exactly Not A Stage/.test(issue)));
  assert.ok(everything.some((issue) => /citationCoverageStatus cannot be not_applicable: an API-authored citation plan with 1 bucket\(s\) exists/.test(issue)));
  assert.equal(everything.length, 4);
  const incompleteRoute = collectManuscriptReviewTransportConjunctIssues(
    honestArtifact({
      primaryRepairRoute: { target: "Not A Stage", reason: "", action: "Do it." },
      manuscriptReadiness: "journal_ready",
      nextStageRecommendation: "Final Report",
      citationCoverageStatus: "not_applicable",
    }),
    unmetFacts(),
  );
  assert.ok(incompleteRoute.includes(MANUSCRIPT_REVIEW_ROUTE_MESSAGES.targetMustBeCanonical(MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS)));
  assert.ok(incompleteRoute.includes(MANUSCRIPT_REVIEW_ROUTE_MESSAGES.reasonRequired));
  assert.ok(!incompleteRoute.some((issue) => /nextStageRecommendation must be exactly/.test(issue)));
  assert.equal(incompleteRoute.length, 4);
  // Proceeding verdict: the route must be null and the recommendation Journal-Fit Review.
  const proceeding = collectManuscriptReviewTransportConjunctIssues(
    honestArtifact({
      allowedToProceed: true,
      manuscriptReadiness: "journal_ready",
      journalLevelStatus: "journal_ready",
      citationCoverageStatus: "covered",
      nextStageRecommendation: routeTarget,
    }),
    metFacts(),
  );
  assert.deepEqual(proceeding, [
    MANUSCRIPT_REVIEW_ROUTE_MESSAGES.mustBeNullForJournalReady,
    "nextStageRecommendation must be exactly Journal-Fit Review for this verdict (allowedToProceed=true proceeds to Journal-Fit Review), but the artifact states Manuscript Draft.",
  ]);
  assert.deepEqual(
    collectManuscriptReviewTransportConjunctIssues(
      honestArtifact({
        allowedToProceed: true,
        manuscriptReadiness: "journal_ready",
        journalLevelStatus: "journal_ready",
        citationCoverageStatus: "covered",
        primaryRepairRoute: null,
        nextStageRecommendation: "Journal-Fit Review",
      }),
      metFacts(),
    ),
    [],
  );
  // No plan: not_applicable is the accepted value and covered has nothing to contradict.
  assert.deepEqual(
    collectManuscriptReviewCitationConjunctIssues(honestArtifact({ citationCoverageStatus: "not_applicable" }), noPlanFacts()),
    [],
  );
  // The readiness reader is the gate's own.
  assert.equal(parseManuscriptReadinessValue("Journal-Ready"), "journal_ready");
  assert.equal(parseManuscriptReadinessValue("preprint"), "arxiv_ready");
  assert.equal(parseManuscriptReadinessValue("internal draft"), "internal_draft");
  assert.equal(parseManuscriptReadinessValue(""), undefined);
});

// ---------------------------------------------------------------------------------------
// Subset property: an artifact the transport flags is one the apply gate rejects (real applier)
// ---------------------------------------------------------------------------------------

async function withManuscriptWorkspace<T>(
  t: TestContext,
  run: (root: string, session: ResearchSession) => Promise<T>,
): Promise<T> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-manuscript-review-conjunct-"));
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  const sessionId = "manuscript-review-conjunct-session";
  const draftDirectory = path.join(root, "autophysicist-output", sessionId, "manuscript-draft");
  await fs.promises.mkdir(draftDirectory, { recursive: true });
  const texPath = path.join(draftDirectory, "manuscript-draft.tex");
  await fs.promises.writeFile(texPath, tex(["key-a"]), "utf8");
  await fs.promises.writeFile(
    path.join(draftDirectory, "references.bib"),
    bib([{ key: "key-a" }, { key: "key-b" }, { key: "key-c" }]),
    "utf8",
  );
  const session = {
    id: sessionId,
    workspacePath: root,
    authors: [],
    documents: [],
    messages: [],
    activity: [],
    workflow: {
      stage: "manuscript_draft",
      ideas: [{ id: "idea-1", title: "Fixture idea", summary: "Fixture summary." }],
      selectedIdeaId: "idea-1",
      plans: [],
      derivations: [],
      dataArtifacts: [],
      programPlans: [],
      programs: [],
      papers: [],
      literatureReferences: [],
      literatureCitationPlan: plan([{ label: "Core method", minimum: 2, keys: ["key-a", "key-b", "key-c"] }]),
      literatureSurveyRound: 0,
      manuscriptDraftTexPath: texPath,
    },
  } as unknown as ResearchSession;
  return run(root, session);
}

function reviewService(root: string): OrchestratorService {
  const storage = {
    loadSettings: async () => ({ workspacePath: root }),
    appendMessage: () => undefined,
    logMessageActivity: () => undefined,
    saveSession: async (target: ResearchSession) => target,
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
  };
  return new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
}

const REVIEW_PDF_LATEX = "\\documentclass{article}\\begin{document}Manuscript Review.\\end{document}";

test("subset property: every in-transport conjunct defect is an apply-time rejection of the same artifact over the same facts", async (t) => {
  await withManuscriptWorkspace(t, async (root, session) => {
    const facts = buildManuscriptCitationFacts({
      manuscriptLatex: await fs.promises.readFile(session.workflow.manuscriptDraftTexPath!, "utf8"),
      stagedBibText: await fs.promises.readFile(path.join(path.dirname(session.workflow.manuscriptDraftTexPath!), "references.bib"), "utf8"),
      citationPlan: session.workflow.literatureCitationPlan,
    });
    assert.equal(facts.allApiMinimumsMetWithStagedAliases, false);
    const variants: Array<{ name: string; artifact: Record<string, unknown>; applyReason: RegExp }> = [
      {
        name: "route without reason/action",
        artifact: honestArtifact({ primaryRepairRoute: { target: routeTarget, reason: "", action: "" } }),
        applyReason: /primary repair route is structurally inconsistent/,
      },
      {
        name: "missing route for a non-proceeding verdict",
        artifact: honestArtifact({ primaryRepairRoute: null }),
        applyReason: /primary repair route is structurally inconsistent/,
      },
      {
        name: "readiness disagreement",
        artifact: honestArtifact({ manuscriptReadiness: "journal_ready" }),
        applyReason: /journal-ready fields are structurally inconsistent|disagree about journal readiness/,
      },
      {
        name: "next stage not bound to the route",
        artifact: honestArtifact({ nextStageRecommendation: "Final Report" }),
        applyReason: /nextStageRecommendation must be/,
      },
      {
        name: "not_applicable while a plan exists",
        artifact: honestArtifact({ citationCoverageStatus: "not_applicable" }),
        applyReason: /cannot be not_applicable because an API-authored citation plan exists/,
      },
      {
        name: "covered against unmet engine-measured coverage",
        artifact: honestArtifact({ citationCoverageStatus: "covered" }),
        applyReason: /declares citation coverage complete, but the compiled manuscript does not satisfy/,
      },
    ];
    for (const variant of variants) {
      const transportIssues = collectManuscriptReviewTransportConjunctIssues(variant.artifact, facts);
      assert.ok(transportIssues.length > 0, `${variant.name}: the transport flags the defect`);
      const applied = await reviewService(root).applyManualManuscriptReview(structuredClone(session), {
        modelId: "fixture-model",
        artifactJson: structuredClone(variant.artifact),
        pdfLatex: REVIEW_PDF_LATEX,
        frozenCitationFacts: facts,
      } as never);
      assert.equal(applied.workflow.generationRun?.status, "failed", `${variant.name}: the apply gate rejected it`);
      assert.match(applied.workflow.generationRun?.issues?.[0] ?? "", variant.applyReason, `${variant.name}: same rejection family`);
      assert.equal(applied.workflow.manuscriptReview, undefined, `${variant.name}: nothing was accepted`);
    }
    // The honest artifact passes the transport conjuncts (the gate's remaining checks own it).
    assert.deepEqual(collectManuscriptReviewTransportConjunctIssues(honestArtifact(), facts), []);
  });
});

test("the apply gate reuses the frozen facts only under the identical tex/bib/plan identity and otherwise recomputes", async (t) => {
  await withManuscriptWorkspace(t, async (root, session) => {
    const facts = buildManuscriptCitationFacts({
      manuscriptLatex: await fs.promises.readFile(session.workflow.manuscriptDraftTexPath!, "utf8"),
      stagedBibText: await fs.promises.readFile(path.join(path.dirname(session.workflow.manuscriptDraftTexPath!), "references.bib"), "utf8"),
      citationPlan: session.workflow.literatureCitationPlan,
    });
    // Frozen facts carrying the current identity are applied as-is: a contradiction recorded
    // in them is the gate's verdict (proving the frozen object, not a recomputation, was used).
    const frozenContradiction: ManuscriptCitationFacts = {
      ...facts,
      planSatisfiableWithStagedBibliography: false,
      planContradictions: ["fixture contradiction"],
    };
    const usedFrozen = await reviewService(root).applyManualManuscriptReview(structuredClone(session), {
      modelId: "fixture-model",
      artifactJson: honestArtifact(),
      pdfLatex: REVIEW_PDF_LATEX,
      frozenCitationFacts: frozenContradiction,
    } as never);
    assert.equal(usedFrozen.workflow.generationRun?.status, "failed");
    assert.match(usedFrozen.workflow.generationRun?.issues?.[0] ?? "", /cannot be satisfied by the final staged references\.bib/);
    // The same doctored object under a stale identity is ignored: the gate recomputes from disk,
    // finds the plan satisfiable, and rejects the covered claim on the recomputed facts instead.
    const staleFrozen: ManuscriptCitationFacts = {
      ...frozenContradiction,
      inputShas: { ...facts.inputShas, bib: "0".repeat(64) },
    };
    const recomputed = await reviewService(root).applyManualManuscriptReview(structuredClone(session), {
      modelId: "fixture-model",
      artifactJson: honestArtifact({ citationCoverageStatus: "covered" }),
      pdfLatex: REVIEW_PDF_LATEX,
      frozenCitationFacts: staleFrozen,
    } as never);
    assert.equal(recomputed.workflow.generationRun?.status, "failed");
    assert.match(recomputed.workflow.generationRun?.issues?.[0] ?? "", /declares citation coverage complete/);
    // A legacy payload without frozen facts takes the same recomputation path.
    const legacy = await reviewService(root).applyManualManuscriptReview(structuredClone(session), {
      modelId: "fixture-model",
      artifactJson: honestArtifact({ citationCoverageStatus: "covered" }),
      pdfLatex: REVIEW_PDF_LATEX,
    } as never);
    assert.equal(legacy.workflow.generationRun?.status, "failed");
    assert.match(legacy.workflow.generationRun?.issues?.[0] ?? "", /declares citation coverage complete/);
  });
});

// ---------------------------------------------------------------------------------------
// Persistence: the precheck fuse and shortfall lines survive load; the reset is not swallowed
// ---------------------------------------------------------------------------------------

function workflow(overrides: Partial<ResearchWorkflowState>): ResearchWorkflowState {
  return {
    stage: "manuscript_draft",
    ideas: [],
    plans: [],
    derivations: [],
    dataArtifacts: [],
    programPlans: [],
    programs: [],
    papers: [],
    literatureReferences: [],
    literatureCitationPlan: [],
    literatureSurveyRound: 0,
    ...overrides,
  } as ResearchWorkflowState;
}

test("manuscriptDraftCitationPrecheckRounds and manuscriptDraftCitationShortfall survive normalizeWorkflow with a byte-identical round trip", () => {
  const shortfall = ['Citation plan shortfall (engine-measured against the staged references.bib): "Core method" (core_method): declared minimum 2, cited assigned keys 1, shortfall 1.'];
  const loaded = normalizeWorkflow(workflow({
    manuscriptDraftCitationPrecheckRounds: 1,
    manuscriptDraftCitationShortfall: shortfall,
    manuscriptDraftLastIssues: shortfall,
    manuscriptDraftRepairPending: true,
  }));
  assert.equal(loaded.manuscriptDraftCitationPrecheckRounds, 1);
  assert.deepEqual(loaded.manuscriptDraftCitationShortfall, shortfall);
  assert.deepEqual(loaded.manuscriptDraftLastIssues, shortfall);
  assert.equal(loaded.manuscriptDraftRepairPending, true);
  // Round trip diff = 0: a second normalization is byte-identical.
  assert.equal(JSON.stringify(normalizeWorkflow(loaded)), JSON.stringify(loaded));
  // Legacy session: the fields stay absent (the precheck runs on the next accepted draft).
  const legacy = normalizeWorkflow(workflow({}));
  assert.equal(legacy.manuscriptDraftCitationPrecheckRounds, undefined);
  assert.equal(legacy.manuscriptDraftCitationShortfall, undefined);
});

test("mergeTargetScopedCounter keeps the spent precheck within a target and does not swallow an upstream reset", () => {
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ validationGateTargetSignature: "target-1", manuscriptDraftCitationPrecheckRounds: 1 }),
      workflow({ validationGateTargetSignature: "target-1", manuscriptDraftCitationPrecheckRounds: 0 }),
    ).manuscriptDraftCitationPrecheckRounds,
    1,
    "a stale writer cannot re-arm a second precheck revision for the same target",
  );
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ validationGateTargetSignature: "target-1", manuscriptDraftCitationPrecheckRounds: 0 }),
      workflow({ validationGateTargetSignature: "target-1", manuscriptDraftCitationPrecheckRounds: 1 }),
    ).manuscriptDraftCitationPrecheckRounds,
    1,
  );
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ validationGateTargetSignature: "target-1", manuscriptDraftCitationPrecheckRounds: 1 }),
      workflow({ validationGateTargetSignature: "target-2", manuscriptDraftCitationPrecheckRounds: 0 }),
    ).manuscriptDraftCitationPrecheckRounds,
    0,
    "a new validation target takes the incoming reset instead of the superseded target's spent fuse",
  );
});
