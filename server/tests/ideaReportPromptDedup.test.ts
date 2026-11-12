import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import {
  IDEA_PROMPT_PRESENTATION_TWIN_KEY_PATTERN,
  IDEA_PROMPT_PROVENANCE_DISPLAY_KEYS,
  OrchestratorService,
  buildIdeaScoringPrompt,
  buildNoveltyContextScoringProjection,
  stripPresentationTwins,
} from "../src/services/orchestrator.js";
import type { ResearchIdea, ResearchSession } from "../src/types.js";

const projectRoot = path.resolve("..");
const orchestratorPath = path.resolve("src/services/orchestrator.ts");
const orchestratorText = fs.readFileSync(orchestratorPath, "utf8");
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
    if (ts.isFunctionDeclaration(statement) && statement.name?.getText(sourceFile) === name) {
      return statement.getText(sourceFile);
    }
  }
  assert.fail(`Function ${name} was not found.`);
}

const PRESENTATION_TWIN_KEYS = [
  "summaryLatex",
  "motivationLatex",
  "firstStepLatex",
  "risksLatex",
  "requiredSourceDataLatex",
  "optionalDataLatex",
  "dataSufficiencyLatex",
];

function boardIdea(id: string, title: string, rank: number): ResearchIdea {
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
    proposerModelId: `model-${id}`,
    proposerLabel: `Proposer ${id}`,
    proposerType: "chair",
    summary: `Summary for ${title}`,
    summaryLatex: `Summary for ${title}`,
    motivation: `Motivation for ${title}`,
    motivationLatex: `Motivation for ${title}`,
    firstStep: `First step for ${title}`,
    firstStepLatex: `First step for ${title}`,
    risks: `Risk for ${title}`,
    risksLatex: `Risk for ${title}`,
    requiredSourceData: `Required source data for ${title}`,
    requiredSourceDataLatex: `Required source data for ${title}`,
    optionalData: "",
    optionalDataLatex: "",
    dataSufficiency: `Data sufficiency for ${title}`,
    dataSufficiencyLatex: `Data sufficiency for ${title}`,
    loadBearingFeasibility,
    revisionNote: "",
    references: [],
    aiScores: [],
    aggregateScore: { innovation: 0, researchValue: 0, feasibility: 0, total: 0 },
    rank,
  } as unknown as ResearchIdea;
}

const NOVELTY_JSON_PATH = "C:/fixture/novelty-context-check/novelty_context_check.json";
const NOVELTY_TEX_PATH = "C:/fixture/novelty-context-check/novelty_context_check.tex";

function sessionFixture(
  boardIdeas: ResearchIdea[],
  options: { noveltyContextAvailable: boolean; selectedIdeaId: string },
): ResearchSession {
  const now = "2026-09-02T00:00:00.000Z";
  return {
    id: "idea-report-prompt-dedup",
    title: "Idea Report prompt dedup",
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
      ideas: boardIdeas,
      ideaLedger: [],
      topIdeaIds: [options.selectedIdeaId],
      selectedIdeaId: options.selectedIdeaId,
      rejectedIdeaIds: [],
      ...(options.noveltyContextAvailable
        ? {
            noveltyContextCheckJsonPath: NOVELTY_JSON_PATH,
            noveltyContextCheckMarkdownPath: NOVELTY_TEX_PATH,
          }
        : {}),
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

async function captureIdeaReportPrompt(
  session: ResearchSession,
  rankedIdeas: ResearchIdea[],
): Promise<string> {
  const storage = {
    async saveSession(candidate: ResearchSession) {
      return candidate;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const noveltyRecord = {
    status: "complete",
    ideaAssessments: session.workflow.ideas.map((idea) => ({
      ideaId: idea.id,
      standaloneRecommendation: "advance",
      synthesisEligibility: "constituent_eligible",
      closestLiteratureAnchors: [],
    })),
    riskAdvisories: [],
    unresolvedSearchGaps: [],
  };
  let capturedPrompt = "";
  const sentinel = new Error("prompt captured; the transport is not exercised here");
  Object.assign(service as unknown as Record<string, unknown>, {
    readWorkflowCriticalArtifactForPrompt: async (filePath?: string) =>
      filePath === NOVELTY_JSON_PATH ? JSON.stringify(noveltyRecord) : "",
    buildCriticalWorkflowArtifactBundleForPrompt: async () => "[upstream bundle omitted by the test]",
    generateApiBackHalfArtifactPayload: async (
      _model: unknown,
      _stageLabel: string,
      prompt: string,
    ) => {
      capturedPrompt = prompt;
      throw sentinel;
    },
  });
  const generate = (
    service as unknown as {
      generateApiIdeaReportArtifact(
        session: ResearchSession,
        ideas: ResearchIdea[],
        model: unknown,
      ): Promise<unknown>;
    }
  ).generateApiIdeaReportArtifact.bind(service);
  await assert.rejects(
    generate(session, rankedIdeas, { id: "test-model", label: "Test model" }),
    (error: unknown) => error === sentinel,
  );
  assert.ok(capturedPrompt, "the Idea Report prompt must reach the transport");
  return capturedPrompt;
}

function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function extractJsonBlockAfter(prompt: string, heading: string): unknown {
  const start = prompt.indexOf(heading);
  assert.ok(start >= 0, `prompt must contain the heading: ${heading}`);
  const afterHeading = prompt.slice(start + heading.length);
  const jsonStart = afterHeading.search(/[[{]/);
  assert.ok(jsonStart >= 0, `a JSON block must follow the heading: ${heading}`);
  const candidate = afterHeading.slice(jsonStart);
  // The block ends at the first blank line that separates prompt segments.
  const blockEnd = candidate.indexOf("\n\n");
  return JSON.parse(blockEnd >= 0 ? candidate.slice(0, blockEnd) : candidate);
}

test("stripPresentationTwins drops presentation twins, proposer display identity, and empty values only", () => {
  const record = {
    id: "idea-1",
    proposerModelId: "model",
    proposerLabel: "Label",
    proposerType: "chair",
    title: "Title",
    summary: "Summary",
    summaryLatex: "Summary",
    motivationLatex: "",
    revisionNote: "",
    userScore: undefined,
    optionalData: "   ",
    references: [],
    aggregateScore: { total: 0 },
    rank: 2,
    nested: { keptLatex: "nested values are not inspected" },
  };
  const frozen = structuredClone(record);
  const stripped = stripPresentationTwins(record);
  assert.deepEqual(record, frozen, "the input record is never mutated");
  assert.deepEqual(stripped, {
    id: "idea-1",
    proposerType: "chair",
    title: "Title",
    summary: "Summary",
    references: [],
    aggregateScore: { total: 0 },
    rank: 2,
    nested: { keptLatex: "nested values are not inspected" },
  });
  for (const key of PRESENTATION_TWIN_KEYS) {
    assert.ok(IDEA_PROMPT_PRESENTATION_TWIN_KEY_PATTERN.test(key), `${key} is a presentation twin`);
  }
  assert.ok(IDEA_PROMPT_PROVENANCE_DISPLAY_KEYS.has("proposerModelId"));
  assert.ok(IDEA_PROMPT_PROVENANCE_DISPLAY_KEYS.has("proposerLabel"));
  assert.ok(!IDEA_PROMPT_PROVENANCE_DISPLAY_KEYS.has("proposerType"));
});

test("pre-novelty Idea Report prompt carries each idea once and points at the selected idea by identity", async () => {
  const board = [
    boardIdea("idea-1", "First candidate", 1),
    boardIdea("idea-2", "Second candidate", 2),
    boardIdea("idea-3", "Third candidate", 3),
  ];
  // The committed selection is NOT the highest-ranked idea, so the pointer must follow the
  // selection rather than rankedIdeas[0].
  const session = sessionFixture(board, { noveltyContextAvailable: false, selectedIdeaId: "idea-2" });
  const prompt = await captureIdeaReportPrompt(session, board);

  for (const idea of board) {
    assert.equal(
      countOccurrences(prompt, `"id": "${idea.id}"`),
      1,
      `${idea.id} must appear as a complete record exactly once`,
    );
  }
  for (const key of PRESENTATION_TWIN_KEYS) {
    assert.doesNotMatch(prompt, new RegExp(`"${key}"`), `${key} must not be sent`);
  }
  assert.doesNotMatch(prompt, /"proposerModelId"|"proposerLabel"/);
  assert.match(prompt, /"proposerType": "chair"/);
  assert.doesNotMatch(prompt, /"revisionNote"|"optionalData"/, "empty values are dropped");

  const pointer = extractJsonBlockAfter(prompt, "Current provisional record (identity reference");
  assert.deepEqual(pointer, { ideaId: "idea-2", title: "Second candidate", rank: 2 });
  assert.match(prompt, /must echo the supplied provisional record's ideaId exactly/);
  assert.doesNotMatch(prompt, /Complete original generated board order/);
  assert.doesNotMatch(prompt, /Remaining board records/);
});

test("post-novelty Idea Report prompt sends the board as an ordered identity table plus non-eligible records only", async () => {
  const board = [
    boardIdea("idea-1", "First candidate", 1),
    boardIdea("idea-2", "Second candidate", 2),
    boardIdea("idea-3", "Third candidate", 3),
    boardIdea("idea-4", "Fourth candidate", 4),
    boardIdea("idea-5", "Fifth candidate", 5),
  ];
  const eligible = [board[1], board[0]];
  const session = sessionFixture(board, { noveltyContextAvailable: true, selectedIdeaId: "idea-2" });
  const prompt = await captureIdeaReportPrompt(session, eligible);

  // The Task line that architecture tests lock is unchanged.
  assert.match(prompt, /- Assess the complete five-idea generated board without omission\./);

  for (const idea of board) {
    assert.equal(
      countOccurrences(prompt, `"id": "${idea.id}"`),
      1,
      `${idea.id} must appear as a complete record exactly once`,
    );
  }
  for (const key of PRESENTATION_TWIN_KEYS) {
    assert.doesNotMatch(prompt, new RegExp(`"${key}"`), `${key} must not be sent`);
  }
  assert.doesNotMatch(prompt, /"proposerModelId"|"proposerLabel"/);

  const pointer = extractJsonBlockAfter(prompt, "Current highest-ranked eligible record (identity reference");
  assert.deepEqual(pointer, { ideaId: "idea-2", title: "Second candidate", rank: 2 });

  const order = extractJsonBlockAfter(prompt, "Complete original generated board order") as Array<
    Record<string, unknown>
  >;
  assert.deepEqual(
    order.map((entry) => [entry.boardPosition, entry.ideaId, entry.recordLocation]),
    [
      [1, "idea-1", "complete_ranked_idea_records"],
      [2, "idea-2", "complete_ranked_idea_records"],
      [3, "idea-3", "remaining_board_records"],
      [4, "idea-4", "remaining_board_records"],
      [5, "idea-5", "remaining_board_records"],
    ],
  );

  const remaining = extractJsonBlockAfter(prompt, "Remaining board records") as Array<Record<string, unknown>>;
  assert.deepEqual(remaining.map((record) => record.id), ["idea-3", "idea-4", "idea-5"]);
  const rankedSegment = prompt.slice(
    prompt.indexOf("Complete ranked idea records:"),
    prompt.indexOf("Current highest-ranked eligible record"),
  );
  assert.ok(rankedSegment.includes('"id": "idea-2"') && rankedSegment.includes('"id": "idea-1"'));
  assert.ok(!rankedSegment.includes('"id": "idea-3"'));
});

test("post-novelty Idea Report prompt states that no board record remains when every idea is eligible", async () => {
  const board = [boardIdea("idea-1", "First candidate", 1), boardIdea("idea-2", "Second candidate", 2)];
  const session = sessionFixture(board, { noveltyContextAvailable: true, selectedIdeaId: "idea-1" });
  const prompt = await captureIdeaReportPrompt(session, board);
  assert.match(prompt, /\[none; every board idea is among the complete ranked idea records above\]/);
  for (const idea of board) {
    assert.equal(countOccurrences(prompt, `"id": "${idea.id}"`), 1);
  }
});

test("Idea Confirmation scoring reads the complete Novelty JSON projection and the survey's open questions", () => {
  const scoring = methodText("scoreWorkflowIdeas");
  assert.match(scoring, /prepareIdeaScoringPromptContext\(session\)/);
  assert.match(scoring, /literatureSurveyOpenQuestions,\s*noveltyContextFormat,\s*\)/, "the context reaches the scoring prompt");

  const context = methodText("prepareIdeaScoringPromptContext");
  assert.match(context, /readWorkflowCriticalArtifactForPrompt\(\s*session\.workflow\.noveltyContextCheckJsonPath/);
  assert.match(context, /buildNoveltyContextScoringProjection\(/);
  assert.match(
    context,
    /readWorkflowMarkdownArtifactForPrompt\(\s*session\.workflow\.noveltyContextCheckMarkdownPath/,
    "the presentation render stays as the legacy fallback",
  );
  assert.match(context, /literatureSurveyJsonPath/);
  assert.match(context, /defensibleOpenQuestions/);

  const projection = functionText("buildNoveltyContextScoringProjection");
  assert.match(projection, /buildPreviousNoveltyContextProjection\(content\)/);
  assert.doesNotMatch(projection, /ideaId|filter\(/, "the scoring projection never filters assessments by id");

  const scoringPrompt = functionText("buildIdeaScoringPrompt");
  assert.match(scoringPrompt, /literatureSurveyOpenQuestions\?: unknown\[\]/);
  assert.match(scoringPrompt, /Novelty Context Check \(complete accepted JSON projection; every board assessment retained\):/);
  assert.match(scoringPrompt, /Novelty Context Check \(accepted presentation render; every board assessment retained\):/);
  assert.match(scoringPrompt, /Literature survey open questions \(defensibleOpenQuestions, verbatim/);
  assert.match(scoringPrompt, /Verify the named gap actually appears in the 'Literature survey open questions' list supplied below/);
  assert.match(scoringPrompt, /treat assessments of board ideas absent from the 'Ideas to score' list as board context only/);
  assert.match(workflowPromptCatalogText, /Literature survey open questions \(defensibleOpenQuestions, verbatim/);
  assert.match(workflowPromptCatalogText, /Novelty Context Check \(accepted presentation render; every board assessment retained\):/);
});

test("buildNoveltyContextScoringProjection keeps every board assessment and every accepted top-level field", () => {
  const accepted = {
    status: "complete",
    ideaAssessments: [
      { ideaId: "idea-1", standaloneRecommendation: "advance", closestLiteratureAnchors: [] },
      { ideaId: "idea-2", standaloneRecommendation: "reserve", closestLiteratureAnchors: [] },
      { ideaId: "idea-5", standaloneRecommendation: "reject", closestLiteratureAnchors: [] },
    ],
    recommendedIdeaId: "idea-1",
    repairRoute: [],
    unlistedTopLevelField: { kept: "as written" },
    riskAdvisories: [{ ideaId: "idea-5", riskLevel: "high", text: "advisory" }],
  };
  const projection = buildNoveltyContextScoringProjection(JSON.stringify(accepted));
  assert.ok(projection);
  assert.equal(projection.schemaVersion, "autophysicist-novelty-scoring-projection-v1");
  assert.deepEqual(
    (projection.ideaAssessments as Array<{ ideaId: string }>).map((entry) => entry.ideaId),
    ["idea-1", "idea-2", "idea-5"],
    "no assessment is filtered out",
  );
  assert.deepEqual(projection.repairRoute, [], "unenumerated top-level keys pass through");
  assert.deepEqual(projection.unlistedTopLevelField, { kept: "as written" });
  assert.deepEqual(projection.riskAdvisories, accepted.riskAdvisories);
  assert.equal(projection.recommendedIdeaId, "idea-1");
  assert.equal(buildNoveltyContextScoringProjection("[]"), undefined, "a non-record payload yields no projection");
  assert.equal(buildNoveltyContextScoringProjection(""), undefined);
});

const SURVEY_JSON_PATH = "C:/fixture/literature-survey/literature_survey.json";
const NOVELTY_TEX_CONTENT = "\\section{Novelty Context Check}\nPresentation render of the accepted screen.";

async function prepareScoringContext(options: {
  noveltyJson?: string;
  surveyJson?: string;
  noveltyJsonPath?: string;
  surveyJsonPath?: string;
}): Promise<{
  noveltyContext: string;
  noveltyContextFormat: "json_projection" | "presentation_render";
  literatureSurveyOpenQuestions?: unknown[];
  readPaths: string[];
}> {
  const board = [boardIdea("idea-1", "First candidate", 1), boardIdea("idea-2", "Second candidate", 2)];
  const session = sessionFixture(board, { noveltyContextAvailable: true, selectedIdeaId: "idea-1" });
  const noveltyJsonPath = "noveltyJsonPath" in options ? options.noveltyJsonPath : NOVELTY_JSON_PATH;
  const surveyJsonPath = "surveyJsonPath" in options ? options.surveyJsonPath : SURVEY_JSON_PATH;
  Object.assign(session.workflow, {
    noveltyContextCheckJsonPath: noveltyJsonPath,
    literatureSurveyJsonPath: surveyJsonPath,
  });
  const service = new OrchestratorService(
    { async saveSession(candidate: ResearchSession) { return candidate; } } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const readPaths: string[] = [];
  Object.assign(service as unknown as Record<string, unknown>, {
    readWorkflowCriticalArtifactForPrompt: async (filePath?: string) => {
      if (!filePath) return "";
      readPaths.push(filePath);
      if (filePath === noveltyJsonPath) return options.noveltyJson ?? "";
      if (filePath === surveyJsonPath) return options.surveyJson ?? "";
      return "";
    },
    readWorkflowMarkdownArtifactForPrompt: async (filePath?: string) => {
      if (!filePath) return "";
      readPaths.push(filePath);
      return filePath === NOVELTY_TEX_PATH ? NOVELTY_TEX_CONTENT : "";
    },
  });
  const prepare = (
    service as unknown as {
      prepareIdeaScoringPromptContext(session: ResearchSession): Promise<{
        noveltyContext: string;
        noveltyContextFormat: "json_projection" | "presentation_render";
        literatureSurveyOpenQuestions?: unknown[];
      }>;
    }
  ).prepareIdeaScoringPromptContext.bind(service);
  return { ...(await prepare(session)), readPaths };
}

function scoringPromptFor(context: {
  noveltyContext: string;
  noveltyContextFormat: "json_projection" | "presentation_render";
  literatureSurveyOpenQuestions?: unknown[];
}): string {
  const ideas = [boardIdea("idea-1", "First candidate", 1), boardIdea("idea-2", "Second candidate", 2)];
  return buildIdeaScoringPrompt(
    "source",
    "article",
    ideas,
    context.noveltyContext,
    false,
    context.literatureSurveyOpenQuestions,
    context.noveltyContextFormat,
  );
}

const ACCEPTED_NOVELTY_JSON = JSON.stringify({
  status: "complete",
  ideaAssessments: ["idea-1", "idea-2", "idea-3", "idea-4", "idea-5"].map((ideaId) => ({
    ideaId,
    standaloneRecommendation: ideaId === "idea-5" ? "reject" : "advance",
    closestLiteratureAnchors: [],
  })),
  repairRoute: [],
  riskAdvisories: [],
  unresolvedSearchGaps: [],
});
const ACCEPTED_SURVEY_JSON = JSON.stringify({
  defensibleOpenQuestions: [
    { id: "G1", text: "Open question one", candidateRefs: ["ref-1"] },
    { id: "G2", text: "Open question two", candidateRefs: [] },
  ],
});

test("scoring context carries the complete Novelty JSON projection (unscored board ideas included) and the survey's open questions", async () => {
  const context = await prepareScoringContext({
    noveltyJson: ACCEPTED_NOVELTY_JSON,
    surveyJson: ACCEPTED_SURVEY_JSON,
  });
  assert.equal(context.noveltyContextFormat, "json_projection");
  assert.ok(!context.readPaths.includes(NOVELTY_TEX_PATH), "the render is not read when the JSON parses");
  assert.match(context.noveltyContext, /"schemaVersion": "autophysicist-novelty-scoring-projection-v1"/);
  assert.match(context.noveltyContext, /"repairRoute": \[\]/);
  assert.deepEqual(context.literatureSurveyOpenQuestions, JSON.parse(ACCEPTED_SURVEY_JSON).defensibleOpenQuestions);

  const prompt = scoringPromptFor(context);
  // idea-5 is on the board but not among the ideas to score; its assessment stays as context.
  assert.equal(countOccurrences(prompt, '"ideaId": "idea-5"'), 1);
  for (const ideaId of ["idea-1", "idea-2", "idea-3", "idea-4"]) {
    assert.ok(prompt.includes(`"ideaId": "${ideaId}"`), `${ideaId} assessment is retained`);
  }
  assert.match(prompt, /Novelty Context Check \(complete accepted JSON projection; every board assessment retained\):/);
  assert.match(prompt, /supplied below as the complete accepted JSON projection/);
  assert.match(prompt, /"id": "G1"/);
  assert.match(prompt, /"text": "Open question two"/);
  assert.doesNotMatch(prompt, /accepted presentation render/);
  assert.doesNotMatch(prompt, /Presentation render of the accepted screen/);
});

test("scoring context falls back to the presentation render and says so when the Novelty JSON is missing or not a record", async () => {
  // An empty read and a non-record payload both leave the projection undefined.
  for (const noveltyJson of [undefined, "[]"]) {
    const context = await prepareScoringContext({
      noveltyJson,
      surveyJson: ACCEPTED_SURVEY_JSON,
    });
    assert.equal(context.noveltyContextFormat, "presentation_render");
    assert.ok(context.readPaths.includes(NOVELTY_TEX_PATH), "the render is read as the legacy fallback");
    assert.equal(context.noveltyContext, NOVELTY_TEX_CONTENT);
    const prompt = scoringPromptFor(context);
    assert.match(prompt, /Novelty Context Check \(accepted presentation render; every board assessment retained\):/);
    assert.match(prompt, /supplied below as the accepted presentation render/);
    assert.match(prompt, /Presentation render of the accepted screen/);
    assert.doesNotMatch(prompt, /complete accepted JSON projection/);
  }
  const legacySession = await prepareScoringContext({
    noveltyJsonPath: undefined,
    surveyJson: ACCEPTED_SURVEY_JSON,
  });
  assert.equal(legacySession.noveltyContextFormat, "presentation_render");
  assert.equal(legacySession.noveltyContext, NOVELTY_TEX_CONTENT);
});

test("scoring prompt states the survey open-question list in all three states", async () => {
  const unavailable = await prepareScoringContext({ noveltyJson: ACCEPTED_NOVELTY_JSON, surveyJsonPath: undefined });
  assert.equal(unavailable.literatureSurveyOpenQuestions, undefined);
  assert.match(
    scoringPromptFor(unavailable),
    /\[none; the accepted Literature Survey JSON is unavailable, so no literature-gap anchoring bonus can be verified\]/,
  );

  const withoutField = await prepareScoringContext({
    noveltyJson: ACCEPTED_NOVELTY_JSON,
    surveyJson: JSON.stringify({ status: "complete" }),
  });
  assert.equal(withoutField.literatureSurveyOpenQuestions, undefined);
  assert.match(scoringPromptFor(withoutField), /the accepted Literature Survey JSON is unavailable/);

  const emptyList = await prepareScoringContext({
    noveltyJson: ACCEPTED_NOVELTY_JSON,
    surveyJson: JSON.stringify({ defensibleOpenQuestions: [] }),
  });
  assert.deepEqual(emptyList.literatureSurveyOpenQuestions, []);
  assert.match(
    scoringPromptFor(emptyList),
    /\[none; the accepted Literature Survey lists no defensible open questions\]/,
  );

  const listed = await prepareScoringContext({ noveltyJson: ACCEPTED_NOVELTY_JSON, surveyJson: ACCEPTED_SURVEY_JSON });
  const listedPrompt = scoringPromptFor(listed);
  assert.match(listedPrompt, /"id": "G2"/);
  assert.doesNotMatch(listedPrompt, /\[none; the accepted Literature Survey/);
});
