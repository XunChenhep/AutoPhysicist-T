import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  buildIdeaRepairPrompt,
  canonicalizeResearchScientificTargetIdentityProjection,
  collectIdeaResponseDraftIssues,
  OrchestratorService,
  parseIdeaResponse,
  validateIdeaGenerationCandidateCount,
  validateIdeaGenerationNoveltyEvidenceBoundary,
} from "../src/services/orchestrator.js";
import type { ModelConfig, ResearchIdea, ResearchSession } from "../src/types.js";

function ideaDraft(index: number) {
  const dependency = {
    description: `Accepted equation ${index}`,
    authorityStatus: "available_in_source" as const,
    evidenceRoute: `Accepted source anchor ${index}`,
    failureConsequence: "The conditional prediction cannot be supported.",
  };
  const centralDeliverable = `A validated prediction for observable ${index}.`;
  const rationale = "The accepted equation supplies a concrete conditional route.";
  const prose = {
    summary: centralDeliverable,
    motivation: `A physically distinct research question ${index}.`,
    firstStep: `Derive and independently check observable ${index}.`,
    risks: "The physical claim remains conditional on evidence validation.",
    requiredSourceData: dependency.evidenceRoute,
    optionalData: "No optional numerical data.",
    dataSufficiency: "conditional_source_theory",
  };
  return {
    title: `Distinct candidate ${index}`,
    ...prose,
    summaryLatex: prose.summary,
    motivationLatex: prose.motivation,
    firstStepLatex: prose.firstStep,
    risksLatex: prose.risks,
    requiredSourceDataLatex: prose.requiredSourceData,
    optionalDataLatex: prose.optionalData,
    dataSufficiencyLatex: prose.dataSufficiency,
    references: [],
    scientificTargetIdentityProjection: {
      schemaVersion: "scientificTargetIdentityProjection_v1" as const,
      physicalSystem: `Physical system ${index}`,
      regime: `Regime ${index}`,
      researchQuestion: `Does observable ${index} change under a specified perturbation?`,
      primaryObservableOrEstimand: `Observable ${index}`,
      noveltyDeltaOverSource: `A new conditional prediction ${index}`,
      allowedClaims: [centralDeliverable],
      forbiddenClaims: ["No unconditional universality claim."],
      centralDeliverable,
      minimalPublishableProject: `Derive and test prediction ${index}.`,
      journalTargetClass: "specialized_article" as const,
      loadBearingScientificInterpretation: {
        feasibilityVerdict: "plausible" as const,
        rationale,
        criticalDependencies: [dependency],
      },
    },
    loadBearingFeasibility: {
      centralDeliverable,
      dependencies: [{ id: `LB-${index}`, role: "load-bearing", ...dependency }],
      verdict: "plausible" as const,
      rationale,
      journalLevelFallback: "A bounded negative physical result after the same checks.",
      retargetTrigger: "Return to Idea Generation if the evidence route fails.",
    },
  };
}

const noClosureRequired = "A close precedent leaves a bounded metadata-level overlap risk; no full-text novelty closure is required.";
const separateEquationAuthority = "The companion papers are later exact-equation authorities only if used, not a reason to demand full-text novelty review.";

function lawfulBoard() {
  const board = [1, 2, 3, 4, 5].map(ideaDraft);
  board[3].risks = noClosureRequired;
  board[3].risksLatex = noClosureRequired;
  board[4].requiredSourceData = separateEquationAuthority;
  board[4].requiredSourceDataLatex = separateEquationAuthority;
  return board;
}

test("explicitly negated full-text novelty obligations do not trigger response repair", () => {
  const board = lawfulBoard();
  const snapshot = structuredClone(board);
  assert.deepEqual(validateIdeaGenerationNoveltyEvidenceBoundary(board), []);
  assert.deepEqual(validateIdeaGenerationCandidateCount(board, "board", { requireCanonicalScientificProjection: true }), []);
  assert.deepEqual(board, snapshot, "validation must not rewrite any scientific or display field");
});

test("standard artifactJson envelope retains exactly five complete candidates with lawful negations", () => {
  const board = lawfulBoard();
  const raw = JSON.stringify({ artifactJson: { ideas: board } });
  const parsed = parseIdeaResponse(raw);
  assert.equal(parsed.ideas.length, 5);
  assert.deepEqual(parsed.ideas, board.map((draft) => ({
    ...draft,
    // The established identity projection has a canonical case/whitespace
    // representation; all other authored science and display fields stay exact.
    scientificTargetIdentityProjection: canonicalizeResearchScientificTargetIdentityProjection(
      draft.scientificTargetIdentityProjection,
    ),
  })));
  assert.deepEqual(collectIdeaResponseDraftIssues(raw), []);
  assert.deepEqual(validateIdeaGenerationCandidateCount(parsed.ideas), []);
});

test("a disavowal cannot hide a positive novelty dependency in another clause", () => {
  const positive = "Novelty cannot be settled until the full text is read";
  for (const text of [
    positive,
    "Select this candidate only if full text supports the decision",
    "Novelty screening and full-text acquisition are mandatory",
    `${noClosureRequired}; ${positive}`,
    `${noClosureRequired}, but ${positive}`,
    `${separateEquationAuthority}; however ${positive}`,
    "Full text is not used for novelty; eligibility depends on reading the paper body",
  ]) {
    assert.ok(validateIdeaGenerationNoveltyEvidenceBoundary({ risks: text }).length > 0, text);
  }
});

test("Idea Report nextGate recognizes coordinated negation without rewriting the original receipt", () => {
  const nextGate = "Novelty Context Check must screen this exact question and delta using bounded titles, abstracts, identifiers and metadata, preserving provider failures and omitted tails as risk advisories. It must not claim numerical validation or require paper-body reading to decide novelty.";
  const originalReport = { artifactJson: { rankedIdeas: [1, 2, 3, 4, 5].map((rank) => ({ rank, nextGate })) } };
  const bytes = JSON.stringify(originalReport);
  assert.deepEqual(validateIdeaGenerationNoveltyEvidenceBoundary(originalReport), []);
  assert.equal(JSON.stringify(originalReport), bytes);
  for (const clause of [
    "It should not promise numerical validation nor require full-text reading to decide prior-art overlap.",
    "Do not manufacture empirical support or consult the paper body to decide novelty.",
  ]) {
    assert.deepEqual(validateIdeaGenerationNoveltyEvidenceBoundary({ nextGate: clause }), [], clause);
  }
});

test("coordinated negation does not erase positive full-text prerequisites", () => {
  for (const clause of [
    "It must not claim novelty until full text has been read.",
    "It must not claim novelty until full text has been read or require paper-body reading to decide novelty.",
    "It must not claim numerical validation or require paper-body reading to decide novelty, but candidate eligibility depends on reading the full text.",
    "It must not claim numerical validation; require paper-body reading to decide novelty.",
  ]) {
    assert.ok(validateIdeaGenerationNoveltyEvidenceBoundary({ nextGate: clause }).length > 0, clause);
  }
});

test("repair instructions include exact board-boundary findings instead of declaring valid JSON malformed", () => {
  const board = lawfulBoard();
  board[1].risks = "Novelty cannot be settled until the full text is read.";
  const raw = JSON.stringify({ artifactJson: { ideas: board } });
  const parsed = parseIdeaResponse(raw);
  const issues = validateIdeaGenerationCandidateCount(parsed.ideas, "Idea Generation response", {
    requireCanonicalScientificProjection: true,
  });
  assert.match(issues.join("\n"), /\[1\]\.risks must not bind novelty/);
  const prompt = buildIdeaRepairPrompt(raw, "EXACT_SCIENTIFIC_EVIDENCE_ONCE", issues);
  for (const issue of issues) assert.ok(prompt.includes(issue));
  assert.match(prompt, /response may already be valid JSON/);
  assert.doesNotMatch(prompt, /so that it becomes strict JSON/);
  assert.equal(prompt.split("EXACT_SCIENTIFIC_EVIDENCE_ONCE").length - 1, 1);
  assert.equal(prompt.split(raw).length - 1, 1);
});

test("repair diagnostics retain identity defects from candidates filtered out by the parser", () => {
  const board = lawfulBoard();
  board[2].scientificTargetIdentityProjection.centralDeliverable = "A conflicting scientific deliverable.";
  const raw = JSON.stringify({ artifactJson: { ideas: board } });
  assert.equal(parseIdeaResponse(raw).ideas.length, 4);
  const issues = collectIdeaResponseDraftIssues(raw);
  assert.ok(issues.some((issue) => /ideas\[2\].*centralDeliverable/.test(issue)), issues.join("\n"));
  assert.equal(board[2].scientificTargetIdentityProjection.centralDeliverable, "A conflicting scientific deliverable.");
});

test("production response repair collects original draft defects and the board-level trigger", () => {
  const source = fs.readFileSync(new URL("../src/services/orchestrator.ts", import.meta.url), "utf8");
  const start = source.indexOf("private async repairIdeaResponseWithModelFallback(");
  const end = source.indexOf("private recordIdeaRepairFallback(", start);
  const repair = source.slice(start, end);
  assert.match(repair, /collectIdeaResponseDraftIssues\(rawContent\)/);
  assert.match(repair, /validateIdeaGenerationCandidateCount\(bestParsed\.ideas/);
  assert.match(repair, /buildIdeaRepairPrompt\(rawContent, originalScientificEvidence, draftIssues\)/);
  assert.match(repair, /response validation repair/);
  assert.match(repair, /forceArtifactAccess: false/);
});

test("real Idea Generation accepts the lawful envelope without serialization or compact recovery calls", async () => {
  const drafts = lawfulBoard();
  const service = new OrchestratorService({
    async getRuntimeInfo() { return { python: { executable: "missing-inventory-test-python" } }; },
  } as never, {} as never, {} as never, {} as never);
  const model = { id: "test", label: "Test", provider: "openai-compatible", model: "test" } as ModelConfig;
  let seedCalls = 0;
  let repairCalls = 0;
  let compactCalls = 0;
  const internal = service as unknown as {
    getWorkflowCompletionAuditOptions(): Promise<object>;
    getIdeaWorkflowModelPools(): object;
    buildIdeaGenerationPromptContext(): Promise<object>;
    completeWorkflowStageWithChairFailover(): Promise<object>;
    repairIdeaResponseWithModelFallback(): Promise<never>;
    completeIdeaGenerationCompactRecovery(): Promise<never>;
    buildWorkflowResearchIdeas(session: ResearchSession, ideas: typeof drafts): Promise<ResearchIdea[]>;
    applyWorkflowIdeaCandidateGates(session: ResearchSession, ideas: ResearchIdea[]): ResearchIdea[];
    appendWorkflowAssistantMessage(): void;
    rankArtifactsExplicitly(ideas: ResearchIdea[]): ResearchIdea[];
    generateIdeaCandidates(session: ResearchSession, models: ModelConfig[], chairId: string): Promise<ResearchIdea[]>;
  };
  internal.getWorkflowCompletionAuditOptions = async () => ({});
  internal.getIdeaWorkflowModelPools = () => ({ chair: model, repairSeedModels: [] });
  internal.buildIdeaGenerationPromptContext = async () => ({
    sourceScientificState: "source", sourceFormulaLedgerState: "ledger", literatureScientificState: "literature", exactArtifactPack: "exact evidence",
  });
  internal.completeWorkflowStageWithChairFailover = async () => {
    seedCalls += 1;
    return { chair: model, completion: JSON.stringify({ artifactJson: { ideas: drafts } }) };
  };
  internal.repairIdeaResponseWithModelFallback = async () => {
    repairCalls += 1;
    throw new Error("lawful response must not call repair");
  };
  internal.completeIdeaGenerationCompactRecovery = async () => {
    compactCalls += 1;
    throw new Error("lawful response must not call compact recovery");
  };
  internal.buildWorkflowResearchIdeas = async (_session, ideas) => ideas.map((draft, index) => ({ ...draft, id: `idea-${index}` } as ResearchIdea));
  internal.applyWorkflowIdeaCandidateGates = (_session, ideas) => ideas;
  internal.appendWorkflowAssistantMessage = () => {};
  internal.rankArtifactsExplicitly = (ideas) => ideas;
  const session = {
    id: "lawful-negation", externalDataAcquisitionEnabled: true,
    workflow: { stage: "literature_confirmation", paperStyle: "article", scientificRepairContext: "" },
  } as ResearchSession;
  const ideas = await internal.generateIdeaCandidates(session, [model], model.id);
  assert.equal(ideas.length, 5);
  assert.deepEqual({ seedCalls, repairCalls, compactCalls }, { seedCalls: 1, repairCalls: 0, compactCalls: 0 });
  assert.equal(ideas[3].risks, noClosureRequired);
  assert.equal(ideas[4].requiredSourceData, separateEquationAuthority);
});
