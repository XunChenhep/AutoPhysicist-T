import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildCompactExecutionPlanResponseRequirements,
  buildExecutablePlanRequirements,
  buildSingleModelPlanPrompt,
  OrchestratorService,
  parseWorkflowArtifactJsonPhase,
  WORKFLOW_DUAL_ARTIFACT_RULE,
  WORKFLOW_PLAN_DUAL_OUTPUT_SCHEMA,
} from "../src/services/orchestrator.js";
import {
  buildDerivationPlanCoverageIndex,
  DERIVATION_PLAN_STEP_LABEL_PATTERN,
} from "../src/services/derivationExecutionContract.js";
import {
  buildDerivationPlanArtifactJsonValidationId,
  buildDerivationPlanDraftRecord,
  collectDerivationPlanArtifactIssues,
  collectDerivationPlanStepLabelIssues,
  DERIVATION_PLAN_ARTIFACT_JSON_VALIDATION_ID,
  DERIVATION_PLAN_DRAFT_FILE_NAME,
  DERIVATION_PLAN_DRAFT_INCLUDED_KEYS,
  DERIVATION_PLAN_DRAFT_OMITTED_KEYS,
  DERIVATION_PLAN_DRAFT_SCHEMA_VERSION,
  DERIVATION_PLAN_SECTION_FIELD_ALIASES,
  DERIVATION_PLAN_STEP_LABEL_GATE_ENV,
  DERIVATION_PLAN_TWO_PASS_ENV,
  isDerivationPlanStepLabelGateEnabled,
  isDerivationPlanTwoPassForced,
  resolveDerivationPlanPassRoute,
} from "../src/services/workflow/derivationPlanContract.js";
import type { ModelConfig, ResearchIdea, ResearchPlan, ResearchSession } from "../src/types.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const relayArchive = path.join(repoRoot, "app-data", "live-api", "claude", "done");
const serverTypesText = fs.readFileSync(path.resolve("src/types.ts"), "utf8");
const orchestratorText = fs.readFileSync(path.resolve("src/services/orchestrator.ts"), "utf8");
const promptCatalogText = fs.readFileSync(
  path.join(repoRoot, "docs", "autophysicist_workflow_prompts.txt"),
  "utf8",
);
const designCharterText = fs.readFileSync(
  path.join(repoRoot, "docs", "archive", "autophysicist-design-charter-v3-2.0.md"),
  "utf8",
);

const IDEA = { id: "idea-single-pass", title: "Idea" } as unknown as ResearchIdea;

function validPlanArtifact(): Record<string, unknown> {
  return {
    title: "Execution plan",
    summary: "Objective in three sentences.",
    derivationFlow: [
      "Derivation step D-1: action=lock the premises, input=source ledger, output=locked conventions, check=closure list.",
      "Derivation step D-2: action=derive the central quantity, input=D-1, output=closed form, check=limit test.",
    ],
    dataRequirements: ["Input handoff I-1: accepted inputs from Data Intake Validation."],
    computationPlan: ["Calculation obligation C-1: evaluate the central quantity on the validated grid."],
    checks: ["Validation gate V-1: tests D-2 against the source limit."],
  };
}

// ---------------------------------------------------------------------------------------
// Pass route and env switches.
// ---------------------------------------------------------------------------------------

test("pass route: single pass only without a peer model, a repair baseline, or the forcing switch", () => {
  assert.deepEqual(resolveDerivationPlanPassRoute({ peerCount: 0, repairMode: false }), {
    route: "single_pass",
    reason: "single_model",
  });
  assert.deepEqual(resolveDerivationPlanPassRoute({ peerCount: 1, repairMode: false }), {
    route: "two_pass",
    reason: "peer_models",
  });
  assert.deepEqual(resolveDerivationPlanPassRoute({ peerCount: 0, repairMode: true }), {
    route: "two_pass",
    reason: "repair_mode",
  });
  assert.deepEqual(resolveDerivationPlanPassRoute({ peerCount: 0, repairMode: false, twoPassForced: true }), {
    route: "two_pass",
    reason: "two_pass_forced",
  });
  assert.deepEqual(resolveDerivationPlanPassRoute({ peerCount: 2, repairMode: true, twoPassForced: true }), {
    route: "two_pass",
    reason: "two_pass_forced",
  });
  assert.equal(DERIVATION_PLAN_TWO_PASS_ENV, "AP_PLAN_TWO_PASS");
  assert.equal(DERIVATION_PLAN_STEP_LABEL_GATE_ENV, "AP_PLAN_STEP_LABEL_GATE");
  for (const raw of ["1", " 1 "]) {
    assert.equal(isDerivationPlanTwoPassForced(raw), true);
    assert.equal(isDerivationPlanStepLabelGateEnabled(raw), true);
  }
  for (const raw of [undefined, "", "0", "true", "yes"]) {
    assert.equal(isDerivationPlanTwoPassForced(raw), false, `two-pass raw=${String(raw)}`);
    assert.equal(isDerivationPlanStepLabelGateEnabled(raw), false, `gate raw=${String(raw)}`);
  }
});

// ---------------------------------------------------------------------------------------
// Structural gate.
// ---------------------------------------------------------------------------------------

test("structural gate: a complete plan passes; every missing or malformed field is one mechanical defect", () => {
  assert.deepEqual(collectDerivationPlanArtifactIssues(validPlanArtifact()), []);
  assert.deepEqual(collectDerivationPlanArtifactIssues(null), ["Derivation Plan artifactJson must be a JSON object."]);
  assert.deepEqual(collectDerivationPlanArtifactIssues([]), ["Derivation Plan artifactJson must be a JSON object."]);

  const cases: Array<{ name: string; mutate: (artifact: Record<string, unknown>) => void; expected: string }> = [
    {
      name: "title missing",
      mutate: (artifact) => { delete artifact.title; },
      expected: "Derivation Plan artifactJson must contain a non-empty string field title.",
    },
    {
      name: "summary blank",
      mutate: (artifact) => { artifact.summary = "   "; },
      expected: "Derivation Plan artifactJson must contain a non-empty string field summary.",
    },
    {
      name: "derivationFlow missing",
      mutate: (artifact) => { delete artifact.derivationFlow; },
      expected: "Derivation Plan artifactJson must contain a non-empty array field derivationFlow.",
    },
    {
      name: "dataRequirements empty",
      mutate: (artifact) => { artifact.dataRequirements = []; },
      expected: "Derivation Plan artifactJson must contain a non-empty array field dataRequirements.",
    },
    {
      name: "computationPlan not an array",
      mutate: (artifact) => { artifact.computationPlan = "C-1"; },
      expected: "Derivation Plan artifactJson must contain a non-empty array field computationPlan.",
    },
    {
      name: "checks with a blank entry",
      mutate: (artifact) => { artifact.checks = ["Validation gate V-1", ""]; },
      expected: "Derivation Plan artifactJson field checks must contain only non-empty strings.",
    },
    {
      name: "derivationFlow with a non-string entry",
      mutate: (artifact) => { artifact.derivationFlow = [{ step: "D-1" }]; },
      expected: "Derivation Plan artifactJson field derivationFlow must contain only non-empty strings.",
    },
  ];
  for (const testCase of cases) {
    const artifact = validPlanArtifact();
    testCase.mutate(artifact);
    assert.deepEqual(collectDerivationPlanArtifactIssues(artifact), [testCase.expected], testCase.name);
  }

  // Every defect is reported at once (one repair round repairs all of them).
  assert.deepEqual(collectDerivationPlanArtifactIssues({}), [
    "Derivation Plan artifactJson must contain a non-empty string field title.",
    "Derivation Plan artifactJson must contain a non-empty string field summary.",
    "Derivation Plan artifactJson must contain a non-empty array field derivationFlow.",
    "Derivation Plan artifactJson must contain a non-empty array field dataRequirements.",
    "Derivation Plan artifactJson must contain a non-empty array field computationPlan.",
    "Derivation Plan artifactJson must contain a non-empty array field checks.",
  ]);

  // The gate accepts exactly the alias keys the plan parser has always read.
  const aliased = validPlanArtifact();
  aliased.derivationRoadmap = aliased.derivationFlow;
  delete aliased.derivationFlow;
  aliased.validationGates = aliased.checks;
  delete aliased.checks;
  assert.deepEqual(collectDerivationPlanArtifactIssues(aliased), []);
  const parserText = orchestratorText.slice(
    orchestratorText.indexOf("function parsePlanDraft("),
    orchestratorText.indexOf("function parseDerivationDraft("),
  );
  for (const aliases of Object.values(DERIVATION_PLAN_SECTION_FIELD_ALIASES)) {
    for (const alias of aliases) {
      assert.ok(parserText.includes(`"${alias}"`), `parsePlanDraft reads alias ${alias}`);
    }
  }

  assert.equal(DERIVATION_PLAN_ARTIFACT_JSON_VALIDATION_ID, "autophysicist-derivation-plan-v1");
  assert.equal(
    buildDerivationPlanArtifactJsonValidationId({ requireStepLabels: false }),
    DERIVATION_PLAN_ARTIFACT_JSON_VALIDATION_ID,
  );
  assert.equal(
    buildDerivationPlanArtifactJsonValidationId({ requireStepLabels: true }),
    "autophysicist-derivation-plan-v1-step-labels",
  );
});

test("step labels: one shared pattern; observations are defects only under the hard gate", () => {
  const labelled = validPlanArtifact();
  const unlabelled = validPlanArtifact();
  unlabelled.derivationFlow = [
    "Derivation step D-1: lock the premises.",
    "Derive the observable without a label.",
    "Derivation step D-1: duplicated label.",
    "Step D-3: short form is accepted by the same pattern.",
  ];
  const observations = collectDerivationPlanStepLabelIssues(unlabelled.derivationFlow as string[]);
  assert.deepEqual(observations, [
    'Derivation Plan derivationFlow[1] does not start with the literal label "Derivation step <id>:" (its stable step ID); Derivation Execution indexes it by position only.',
    "Derivation Plan derivationFlow[2] repeats step ID D-1 already used by derivationFlow[0]; every step ID must be unique.",
  ]);
  assert.deepEqual(collectDerivationPlanStepLabelIssues(labelled.derivationFlow as string[]), []);
  // Soft mode (default): the structural gate ignores the labels.
  assert.deepEqual(collectDerivationPlanArtifactIssues(unlabelled), []);
  // Hard gate (AP_PLAN_STEP_LABEL_GATE=1): the same observations are the defects.
  assert.deepEqual(collectDerivationPlanArtifactIssues(unlabelled, { requireStepLabels: true }), observations);
  assert.deepEqual(collectDerivationPlanArtifactIssues(labelled, { requireStepLabels: true }), []);
  // Shared pattern: the coverage index reads the same ids the gate observed, with the
  // positional fallback for the unlabelled and the duplicated items.
  assert.equal(DERIVATION_PLAN_STEP_LABEL_PATTERN.exec("Derivation step D-1: lock")?.[1], "D-1");
  assert.equal(DERIVATION_PLAN_STEP_LABEL_PATTERN.exec("step 2.a - short form")?.[1], "2.a");
  assert.equal(DERIVATION_PLAN_STEP_LABEL_PATTERN.exec("Lock the premises (D-1)"), null);
  assert.deepEqual(
    buildDerivationPlanCoverageIndex(unlabelled.derivationFlow as string[]).map((entry) => entry.planStepId),
    ["D-1", "derivation-step-002", "derivation-step-003", "D-3"],
  );
  assert.ok(
    /DERIVATION_PLAN_STEP_LABEL_PATTERN/.test(
      fs.readFileSync(path.resolve("src/services/derivationExecutionContract.ts"), "utf8")
        .split("export function buildDerivationPlanCoverageIndex(")[1] ?? "",
    ),
    "the coverage index parses labels through the exported pattern",
  );
});

// ---------------------------------------------------------------------------------------
// Chair-draft record projection (two-pass route).
// ---------------------------------------------------------------------------------------

test("plan-draft record: a registered field subset of ResearchPlan", () => {
  const interfaceText = serverTypesText.slice(
    serverTypesText.indexOf("export interface ResearchPlan {"),
  );
  const interfaceBody = interfaceText.slice(0, interfaceText.indexOf("\n}\n"));
  const planKeys = [...interfaceBody.matchAll(/^\s{2}([A-Za-z]+)\??:/gm)].map((match) => match[1]!);
  assert.ok(planKeys.includes("derivationFlow") && planKeys.includes("aggregateScore"));
  const included = new Set(DERIVATION_PLAN_DRAFT_INCLUDED_KEYS);
  const omitted = new Set(Object.keys(DERIVATION_PLAN_DRAFT_OMITTED_KEYS));
  for (const key of planKeys) {
    assert.ok(
      included.has(key) !== omitted.has(key),
      `ResearchPlan key ${key} must be registered exactly once (included or omitted with a reason)`,
    );
  }
  for (const key of [...included, ...omitted]) {
    assert.ok(planKeys.includes(key), `registered key ${key} exists on ResearchPlan`);
  }
  for (const reason of Object.values(DERIVATION_PLAN_DRAFT_OMITTED_KEYS)) {
    assert.ok(reason.trim().length > 0);
  }
  const draft: ResearchPlan = {
    id: "plan-1",
    proposerModelId: "m1",
    proposerLabel: "Model 1",
    proposerType: "ai",
    title: "Draft",
    summary: "Draft summary",
    derivationFlow: ["Derivation step D-1: a"],
    dataRequirements: ["I-1"],
    computationPlan: ["C-1"],
    checks: ["V-1"],
    steps: ["Derivation 1: a"],
    checkpoints: ["V-1"],
    risks: "",
    revisionNote: "",
    aiScores: [],
    aggregateScore: { feasibility: 0, rigor: 0, researchValue: 0, total: 0 },
  };
  const record = buildDerivationPlanDraftRecord({
    draft,
    route: { route: "two_pass", reason: "peer_models" },
    draftedAt: "2026-01-01T00:00:00.000Z",
  });
  assert.deepEqual(record, {
    schemaVersion: DERIVATION_PLAN_DRAFT_SCHEMA_VERSION,
    stage: "Plan Generation",
    passRoute: "two_pass",
    passRouteReason: "peer_models",
    draftedAt: "2026-01-01T00:00:00.000Z",
    id: "plan-1",
    proposerModelId: "m1",
    proposerLabel: "Model 1",
    title: "Draft",
    summary: "Draft summary",
    derivationFlow: ["Derivation step D-1: a"],
    dataRequirements: ["I-1"],
    computationPlan: ["C-1"],
    checks: ["V-1"],
  });
  for (const key of Object.keys(DERIVATION_PLAN_DRAFT_OMITTED_KEYS)) {
    assert.equal(key in record, false, `omitted key ${key} is not projected`);
  }
  assert.equal(DERIVATION_PLAN_DRAFT_FILE_NAME, "plan-draft.json");
});

// ---------------------------------------------------------------------------------------
// The single-pass prompt.
// ---------------------------------------------------------------------------------------

test("single-pass prompt: finalization contract plus the draft call's own inputs, minus the revision inputs", () => {
  const prompt = buildSingleModelPlanPrompt(
    "Authoritative planning context fixture.",
    "article",
    IDEA,
    [],
    ["Operator note one.", "Derivation Review finding two."],
  );
  assert.ok(prompt.includes(WORKFLOW_DUAL_ARTIFACT_RULE), "dual-artifact rule");
  assert.ok(prompt.includes(`Schema: ${WORKFLOW_PLAN_DUAL_OUTPUT_SCHEMA}`), "plan dual-output schema");
  assert.ok(prompt.includes("- Return exactly 1 final execution plan."));
  assert.ok(prompt.includes("- pdfLatex must be the complete, compilable human-readable execution-plan document"));
  const requirementBullets = [
    ...buildExecutablePlanRequirements(),
    ...buildCompactExecutionPlanResponseRequirements(),
  ];
  assert.ok(requirementBullets.length > 40);
  for (const bullet of requirementBullets) {
    assert.ok(prompt.includes(bullet), `requirement bullet present: ${bullet.slice(0, 60)}`);
  }
  assert.ok(prompt.includes("Authoritative planning context:\nAuthoritative planning context fixture."));
  assert.ok(prompt.includes("Selected idea:\nideaId=idea-single-pass"));
  assert.ok(prompt.includes("Citation-plan context:"));
  assert.ok(prompt.includes("User feedback notes:\n1. Operator note one.\n2. Derivation Review finding two."));
  assert.ok(prompt.includes("Target paper style:"));
  assert.ok(!prompt.includes("Current collaboratively revised plan:"));
  assert.ok(!prompt.includes("Peer revision summary:"));
  assert.ok(!prompt.includes("compress it into the final JSON"));
  assert.ok(!prompt.includes("API-routed Derivation Plan repair"), "no repair bullet outside repair mode");
  assert.ok(
    buildSingleModelPlanPrompt("ctx", "article", IDEA, [], []).includes("User feedback notes:\nNo user feedback yet."),
  );
  assert.ok(
    buildSingleModelPlanPrompt("ctx", "article", IDEA, [], [], true).includes(
      "- This is an API-routed Derivation Plan repair.",
    ),
  );
  // The step-label bullet is the literal label the coverage index and the gate parse.
  const stepBullet = buildExecutablePlanRequirements().find((bullet) => bullet.includes("Derivation step <id>:"));
  assert.ok(stepBullet, "the requirements ask for the literal Derivation step <id>: label");
  assert.ok(stepBullet.includes("indexed by its position only"));
  assert.ok(/Derivation step D-1:/.test(stepBullet));
  assert.equal(DERIVATION_PLAN_STEP_LABEL_PATTERN.exec("Derivation step D-1: example")?.[1], "D-1");
  // Catalog membership: the builder is exported under the *Prompt naming rule.
  assert.ok(promptCatalogText.includes("buildSingleModelPlanPrompt"), "prompt catalog carries the builder");
  assert.ok(
    /buildSingleModelPlanPrompt\([\s\S]*?\.\.\.buildExecutablePlanRequirements\(\)/.test(promptCatalogText),
    "the catalog copy of the builder spreads the shared plan requirements",
  );
});

test("inherited v3 compatibility: engine wiring: dispatch, label, minted id, structural gate on both finalization routes, charter", () => {
  const generation = orchestratorText.slice(
    orchestratorText.indexOf("  private async generatePlanBoard("),
    orchestratorText.indexOf("  private async transitionToPlanWorkflow("),
  );
  const singlePass = generation.slice(generation.indexOf("  private async generateSinglePassPlanBoard("));
  const twoPass = generation.slice(0, generation.indexOf("  private resolveDerivationPlanPassRouteForSession("));
  assert.match(twoPass, /const passRoute = this\.resolveDerivationPlanPassRouteForSession\(session, models\);/);
  assert.match(twoPass, /if \(passRoute\.route === "single_pass"\) \{\s*return this\.generateSinglePassPlanBoard\(/);
  assert.match(twoPass, /await this\.writeDerivationPlanDraftRecord\(session, chairPlan, passRoute\);/);
  assert.match(singlePass, /const planId = randomUUID\(\);/);
  assert.match(singlePass, /"Plan Finalization",[\s\S]*?buildSingleModelPlanPrompt\(/);
  assert.match(singlePass, /canonicalRepairExpectedRevisedArtifactIds: \[planId\]/);
  assert.match(singlePass, /id: planId,/);
  for (const [name, text] of [["two-pass finalization", twoPass], ["single pass", singlePass]] as const) {
    assert.match(
      text,
      /"Plan Finalization",[\s\S]*?artifactJsonValidationId: buildDerivationPlanArtifactJsonValidationId\(\{ requireStepLabels: stepLabelGate \}\),\s*validateArtifactJson: \(artifactJson\) =>\s*collectDerivationPlanArtifactIssues\(artifactJson, \{ requireStepLabels: stepLabelGate \}\),/,
      `${name} carries the structural gate`,
    );
  }
  assert.match(generation, /resolveDerivationPlanPassRoute\(\{\s*peerCount: Math\.max\(0, distinctModelCount - 1\),/);
  assert.match(generation, /twoPassForced: isDerivationPlanTwoPassForced\(\),/);
  assert.match(designCharterText, /single Plan Finalization call/);
  assert.match(designCharterText, /AP_PLAN_TWO_PASS=1/);
  assert.match(designCharterText, /AP_PLAN_STEP_LABEL_GATE=1/);
  assert.match(designCharterText, /plan\/plan-draft\.json/);
});

// ---------------------------------------------------------------------------------------
// Archived relay replay (skipped when the recorded live pairs are not in this checkout).
// ---------------------------------------------------------------------------------------

function readArchivedRelayPrompt(t: TestContext, id: string): string | undefined {
  const requestPath = path.join(relayArchive, `req-${id}.json`);
  if (!fs.existsSync(requestPath)) {
    t.skip("recorded live relay request is not present in this checkout");
    return undefined;
  }
  const request = JSON.parse(fs.readFileSync(requestPath, "utf8")) as {
    prompt?: string;
    request?: { messages?: Array<{ content: string }> };
  };
  return typeof request.prompt === "string" && request.prompt
    ? request.prompt
    : request.request?.messages?.map((message) => message.content).join("\n") ?? "";
}

test("replay: the accepted Plan Finalization response passes the structural gate and equals the exported plan", (t) => {
  const responsePath = path.join(relayArchive, "resp-1787774247899.txt");
  if (!fs.existsSync(responsePath)) {
    t.skip("recorded live relay response is not present in this checkout");
    return;
  }
  const artifactJson = parseWorkflowArtifactJsonPhase(fs.readFileSync(responsePath, "utf8"));
  assert.deepEqual(collectDerivationPlanArtifactIssues(artifactJson), []);
  // Soft-mode observation on a real accepted plan: not every roadmap item carries the
  // literal label (the live archive is why the label gate is off by default), and the
  // structural gate accepts the plan regardless.
  const labelObservations = collectDerivationPlanStepLabelIssues(artifactJson.derivationFlow as string[]);
  t.diagnostic(`step-label observations on the archived plan: ${labelObservations.length} of ${(artifactJson.derivationFlow as string[]).length} items`);
  assert.deepEqual(collectDerivationPlanArtifactIssues(artifactJson, { requireStepLabels: true }), labelObservations);
  const exportedPath = path.join(
    repoRoot,
    "research-workspace",
    "autophysicist-output",
    "4bfdf3e4-479e-47b1-92be-eb758a6ba8e3",
    "plan",
    "execution-plan.json",
  );
  if (!fs.existsSync(exportedPath)) {
    t.diagnostic("exported execution-plan.json of the recorded session is not present; equality check skipped");
    return;
  }
  assert.deepEqual(artifactJson, JSON.parse(fs.readFileSync(exportedPath, "utf8")));
});

test("replay: the single pass removes the whole second Derivation Plan call (measured char reduction)", (t) => {
  const generationPrompt = readArchivedRelayPrompt(t, "1787774247886");
  if (generationPrompt === undefined) return;
  const finalizationPrompt = readArchivedRelayPrompt(t, "1787774247899");
  if (finalizationPrompt === undefined) return;
  assert.ok(generationPrompt.includes("You are ChairAI drafting the base execution contract"));
  assert.ok(finalizationPrompt.includes("Current collaboratively revised plan:"));
  const contextMarker = "Authoritative planning context:\n";
  const contextStart = generationPrompt.indexOf(contextMarker);
  const contextEnd = generationPrompt.indexOf("\n\nSelected idea:\n", contextStart);
  assert.ok(contextStart > 0 && contextEnd > contextStart, "the recorded draft prompt carries the planning context");
  const planningContext = generationPrompt.slice(contextStart + contextMarker.length, contextEnd);
  const ideaId = generationPrompt.match(/^ideaId=(\S+)$/m)?.[1] ?? IDEA.id;
  const singlePassPrompt = buildSingleModelPlanPrompt(
    planningContext,
    "article",
    { id: ideaId } as ResearchIdea,
    [],
    [],
  );
  const twoPassChars = generationPrompt.length + finalizationPrompt.length;
  const reduction = twoPassChars - singlePassPrompt.length;
  t.diagnostic(
    `two-pass chars=${twoPassChars} (draft ${generationPrompt.length} + finalization ${finalizationPrompt.length}); single-pass chars=${singlePassPrompt.length}; reduction=${reduction} (~${Math.round(reduction / 3 / 1000)}K tokens)`,
  );
  assert.ok(reduction >= 250_000, `the single pass saves at least 250K chars (measured ${reduction})`);
  assert.ok(
    singlePassPrompt.length <= generationPrompt.length + 4_000,
    "the single-pass prompt grows over the draft prompt only by the finalization contract lines",
  );
});

// ---------------------------------------------------------------------------------------
// Engine drive against a mocked provider: call counts per route, draft record, gate repair.
// ---------------------------------------------------------------------------------------

function planModel(id: string): ModelConfig {
  return {
    id,
    label: `Test ${id}`,
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "https://provider.invalid/v1",
    apiKey: "test-only",
    contextWindowTokens: 64_000,
    maxOutputTokens: 8_000,
  };
}

interface PlanProviderTrace {
  single: string[];
  draft: string[];
  revision: string[];
  finalization: string[];
  repairs: string[];
  latex: string[];
}

function installPlanProvider(script: {
  single?: (prompt: string) => Record<string, unknown>;
  draft?: () => Record<string, unknown>;
  revision?: () => Record<string, unknown>;
  finalization?: () => Record<string, unknown>;
  repair?: (prompt: string) => Record<string, unknown>;
}): { trace: PlanProviderTrace; restore: () => void } {
  const trace: PlanProviderTrace = { single: [], draft: [], revision: [], finalization: [], repairs: [], latex: [] };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    assert.ok(url.includes("/chat/completions"), `unexpected provider URL ${url}`);
    const body = JSON.parse(String(init?.body ?? "{}")) as { messages?: Array<{ content?: string }> };
    const prompt = (body.messages ?? []).map((message) => String(message.content ?? "")).join("\n");
    let artifact: Record<string, unknown> | undefined;
    let content: string;
    if (prompt.includes("OUTPUT PHASE 2 OF 2")) {
      trace.latex.push(prompt);
      content = "\\documentclass{article}\\begin{document}\\title{Plan}\\maketitle Plan report.\\end{document}";
    } else if (prompt.includes("OUTPUT PHASE 1 API ARTIFACT COMPLETENESS REPAIR.")) {
      trace.repairs.push(prompt);
      artifact = script.repair?.(prompt) ?? validPlanArtifact();
      content = JSON.stringify({ artifactJson: artifact });
    } else if (prompt.includes("OUTPUT PHASE 1 SERIALIZATION REPAIR.")) {
      assert.fail("no serialization repair is expected");
    } else if (prompt.startsWith("You are ChairAI authoring the definitive execution plan")) {
      trace.single.push(prompt);
      artifact = script.single?.(prompt) ?? validPlanArtifact();
      content = JSON.stringify({ artifactJson: artifact });
    } else if (prompt.startsWith("You are ChairAI drafting the base execution contract")) {
      trace.draft.push(prompt);
      artifact = script.draft?.() ?? { ...validPlanArtifact(), title: "Chair draft" };
      content = JSON.stringify({ artifactJson: artifact });
    } else if (prompt.startsWith("You are a peer AI revising the current execution plan")) {
      trace.revision.push(prompt);
      artifact = script.revision?.() ?? { ...validPlanArtifact(), title: "Peer revision" };
      content = JSON.stringify({ artifactJson: artifact });
    } else if (prompt.startsWith("You are ChairAI finalizing the collaboratively revised execution plan")) {
      trace.finalization.push(prompt);
      artifact = script.finalization?.() ?? { ...validPlanArtifact(), title: "Finalized plan" };
      content = JSON.stringify({ artifactJson: artifact });
    } else {
      assert.fail(`unexpected provider prompt: ${prompt.slice(0, 160)}`);
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  return {
    trace,
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };
}

const ENV_KEYS = ["AP_LOCAL_REPORT_LATEX", "AP_LOCAL_LATEX_COMPILE_PROBE", "AP_PLAN_TWO_PASS", "AP_PLAN_STEP_LABEL_GATE"];

async function withPlanRoot(
  t: TestContext,
  env: Record<string, string | undefined>,
  run: (root: string) => Promise<void>,
): Promise<void> {
  const saved = new Map(ENV_KEYS.map((key) => [key, process.env[key]] as const));
  // Local LaTeX phase (no API serialization call) and no compile probe, so the drive
  // counts exactly the plan-authoring calls.
  process.env.AP_LOCAL_REPORT_LATEX = "1";
  process.env.AP_LOCAL_LATEX_COMPILE_PROBE = "0";
  delete process.env.AP_PLAN_TWO_PASS;
  delete process.env.AP_PLAN_STEP_LABEL_GATE;
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-plan-single-pass-"));
  try {
    await run(root);
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fs.promises.rm(root, { recursive: true, force: true });
    t.diagnostic("plan root removed");
  }
}

interface PlanDriveInternals {
  generatePlanBoard(
    session: ResearchSession,
    models: ModelConfig[],
    selectedIdea: ResearchIdea,
    userFeedbackNotes?: string[],
    signal?: AbortSignal,
  ): Promise<ResearchPlan[]>;
  buildDerivationPlanContextForPrompt(session: ResearchSession): Promise<string>;
}

const PLAN_SESSION_ID = "derivation-plan-single-pass-session";

function planSession(root: string, workflow: Record<string, unknown> = {}): ResearchSession {
  return {
    id: PLAN_SESSION_ID,
    workspacePath: root,
    documents: [],
    messages: [],
    workflow: {
      paperStyle: "article",
      literatureCitationPlan: [],
      planUserFeedbackNotes: [],
      stageRerunFailures: {},
      ...workflow,
    },
  } as unknown as ResearchSession;
}

function planDrive(root: string): PlanDriveInternals {
  const storage = {
    appendMessage(target: ResearchSession, input: { role: string; content: string; modelId?: string }) {
      (target.messages as unknown[]).push({ id: `message-${target.messages.length + 1}`, ...input });
    },
    logMessageActivity() {},
    async loadSettings() {
      return { workspacePath: root };
    },
    async writeFileDirect(_target: ResearchSession, payload: { absolutePath: string; content: string }) {
      await fs.promises.mkdir(path.dirname(payload.absolutePath), { recursive: true });
      await fs.promises.writeFile(payload.absolutePath, payload.content, "utf8");
      return payload;
    },
    async saveSession(target: ResearchSession) {
      return target;
    },
  };
  // No background generation run owns the drive: the provider-progress hook finds no runtime.
  const generationRunRegistry = { getBySession: () => undefined };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, generationRunRegistry as never);
  const internal = service as unknown as PlanDriveInternals;
  internal.buildDerivationPlanContextForPrompt = async () => "Authoritative planning context fixture.";
  return internal;
}

async function callInputDirectories(root: string): Promise<string[]> {
  const callInputs = path.join(root, "autophysicist-output", PLAN_SESSION_ID, "call-inputs");
  return (await fs.promises.readdir(callInputs).catch(() => [] as string[])).sort();
}

function draftRecordPath(root: string): string {
  return path.join(root, "autophysicist-output", PLAN_SESSION_ID, "plan", DERIVATION_PLAN_DRAFT_FILE_NAME);
}

test("drive: one model, no repair - exactly one Plan Finalization call authors the plan", async (t) => {
  await withPlanRoot(t, {}, async (root) => {
    const provider = installPlanProvider({});
    try {
      const session = planSession(root);
      const plans = await planDrive(root).generatePlanBoard(session, [planModel("chair")], IDEA, ["Note A"]);
      assert.deepEqual(
        { single: provider.trace.single.length, draft: provider.trace.draft.length, revision: provider.trace.revision.length, finalization: provider.trace.finalization.length, repairs: provider.trace.repairs.length },
        { single: 1, draft: 0, revision: 0, finalization: 0, repairs: 0 },
      );
      assert.ok(provider.trace.single[0]!.includes("User feedback notes:\n1. Note A"), "feedback notes reach the single call");
      assert.equal(plans.length, 1);
      const [plan] = plans;
      assert.match(plan!.id, /^[0-9a-f-]{36}$/);
      assert.equal(plan!.title, "Execution plan");
      assert.deepEqual(plan!.artifactJson, validPlanArtifact());
      assert.ok(plan!.artifactLatex && plan!.artifactLatex.includes("\\documentclass"), "the local LaTeX phase bound a document");
      assert.deepEqual(plan!.derivationFlow, validPlanArtifact().derivationFlow);
      assert.equal(plan!.proposerModelId, "chair");
      const directories = await callInputDirectories(root);
      assert.equal(directories.filter((name) => name.includes("plan-finalization") && name.includes("json-phase")).length, 1);
      assert.equal(directories.filter((name) => name.includes("plan-finalization-dual-artifact-binding")).length, 1);
      assert.equal(directories.filter((name) => name.includes("plan-generation") || name.includes("plan-revision")).length, 0);
      assert.equal(fs.existsSync(draftRecordPath(root)), false, "the single pass writes no chair draft");
      const finalized = (session.messages as Array<{ content: string }>).filter((message) => message.content.includes("Finalized The Execution Plan"));
      assert.equal(finalized.length, 1);
      assert.equal((session.messages as Array<{ content: string }>).some((message) => message.content.includes("Drafted The Base Execution Plan")), false);
    } finally {
      provider.restore();
    }
  });
});

test("drive: two models keep the two-pass sequence and record the chair draft", async (t) => {
  await withPlanRoot(t, {}, async (root) => {
    const provider = installPlanProvider({});
    try {
      const session = planSession(root);
      const plans = await planDrive(root).generatePlanBoard(session, [planModel("chair"), planModel("peer")], IDEA, []);
      assert.deepEqual(
        { single: provider.trace.single.length, draft: provider.trace.draft.length, revision: provider.trace.revision.length, finalization: provider.trace.finalization.length, repairs: provider.trace.repairs.length },
        { single: 0, draft: 1, revision: 1, finalization: 1, repairs: 0 },
      );
      assert.equal(plans[0]!.title, "Finalized plan");
      const record = JSON.parse(await fs.promises.readFile(draftRecordPath(root), "utf8")) as Record<string, unknown>;
      assert.equal(record.schemaVersion, DERIVATION_PLAN_DRAFT_SCHEMA_VERSION);
      assert.equal(record.passRoute, "two_pass");
      assert.equal(record.passRouteReason, "peer_models");
      assert.equal(record.title, "Chair draft");
      assert.equal(record.proposerModelId, "chair");
      assert.deepEqual(record.derivationFlow, validPlanArtifact().derivationFlow);
      assert.equal(typeof record.draftedAt, "string");
      // The finalized plan keeps the tracked plan identity of the last revision, not the draft's.
      assert.notEqual(plans[0]!.id, record.id);
      const directories = await callInputDirectories(root);
      assert.equal(directories.filter((name) => name.includes("plan-finalization") && name.includes("json-phase")).length, 1);
    } finally {
      provider.restore();
    }
  });
});

test("drive: AP_PLAN_TWO_PASS=1 forces two passes for one model and writes plan-draft.json", async (t) => {
  await withPlanRoot(t, { AP_PLAN_TWO_PASS: "1" }, async (root) => {
    const provider = installPlanProvider({});
    try {
      const session = planSession(root);
      const plans = await planDrive(root).generatePlanBoard(session, [planModel("chair")], IDEA, []);
      assert.deepEqual(
        { single: provider.trace.single.length, draft: provider.trace.draft.length, revision: provider.trace.revision.length, finalization: provider.trace.finalization.length },
        { single: 0, draft: 1, revision: 0, finalization: 1 },
      );
      const record = JSON.parse(await fs.promises.readFile(draftRecordPath(root), "utf8")) as Record<string, unknown>;
      assert.equal(record.passRouteReason, "two_pass_forced");
      // With no peer revision the finalization revises the chair draft itself: same identity.
      assert.equal(plans[0]!.id, record.id);
      assert.equal(plans[0]!.title, "Finalized plan");
    } finally {
      provider.restore();
    }
  });
});

test("drive: an active Derivation Plan repair keeps the two-pass route with one model", async (t) => {
  await withPlanRoot(t, {}, async (root) => {
    const provider = installPlanProvider({});
    try {
      const session = planSession(root, { derivationPlanRepairPending: true });
      await planDrive(root).generatePlanBoard(session, [planModel("chair")], IDEA, []);
      assert.deepEqual(
        { single: provider.trace.single.length, draft: provider.trace.draft.length, finalization: provider.trace.finalization.length },
        { single: 0, draft: 1, finalization: 1 },
      );
      assert.ok(provider.trace.draft[0]!.includes("This is an API-routed Derivation Plan repair."));
      const record = JSON.parse(await fs.promises.readFile(draftRecordPath(root), "utf8")) as Record<string, unknown>;
      assert.equal(record.passRouteReason, "repair_mode");
    } finally {
      provider.restore();
    }
  });
});

test("drive: a structurally incomplete single-pass artifact is repaired exactly once, no fallback plan", async (t) => {
  await withPlanRoot(t, {}, async (root) => {
    const provider = installPlanProvider({
      single: () => {
        const defective = validPlanArtifact();
        delete defective.checks;
        defective.summary = "";
        return defective;
      },
    });
    try {
      const plans = await planDrive(root).generatePlanBoard(planSession(root), [planModel("chair")], IDEA, []);
      assert.equal(provider.trace.single.length, 1);
      assert.equal(provider.trace.repairs.length, 1);
      assert.match(provider.trace.repairs[0]!, /Derivation Plan artifactJson must contain a non-empty string field summary\./);
      assert.match(provider.trace.repairs[0]!, /Derivation Plan artifactJson must contain a non-empty array field checks\./);
      assert.deepEqual(plans[0]!.checks, validPlanArtifact().checks);
      assert.equal(plans[0]!.summary, validPlanArtifact().summary);
    } finally {
      provider.restore();
    }
  });
});

test("drive: AP_PLAN_STEP_LABEL_GATE=1 turns a missing step label into a transport defect; default stays soft", async (t) => {
  const unlabelled = (): Record<string, unknown> => ({
    ...validPlanArtifact(),
    derivationFlow: ["Lock the premises without a label.", "Derivation step D-2: derive the quantity."],
  });
  await withPlanRoot(t, { AP_PLAN_STEP_LABEL_GATE: "1" }, async (root) => {
    const provider = installPlanProvider({ single: unlabelled });
    try {
      const plans = await planDrive(root).generatePlanBoard(planSession(root), [planModel("chair")], IDEA, []);
      assert.equal(provider.trace.repairs.length, 1);
      assert.match(provider.trace.repairs[0]!, /derivationFlow\[0\] does not start with the literal label "Derivation step <id>:"/);
      assert.deepEqual(plans[0]!.derivationFlow, validPlanArtifact().derivationFlow);
      const accepted = (await callInputDirectories(root)).find((name) => name.includes("plan-finalization-dual-artifact-binding"));
      assert.ok(accepted);
      const record = JSON.parse(
        await fs.promises.readFile(
          path.join(root, "autophysicist-output", PLAN_SESSION_ID, "call-inputs", accepted, "accepted-artifact-json.json"),
          "utf8",
        ),
      ) as Record<string, unknown>;
      assert.equal(record.artifactJsonValidationId, "autophysicist-derivation-plan-v1-step-labels");
    } finally {
      provider.restore();
    }
  });
  await withPlanRoot(t, {}, async (root) => {
    const provider = installPlanProvider({ single: unlabelled });
    try {
      const plans = await planDrive(root).generatePlanBoard(planSession(root), [planModel("chair")], IDEA, []);
      assert.equal(provider.trace.repairs.length, 0, "soft mode: no repair for a missing label");
      assert.deepEqual(plans[0]!.derivationFlow, unlabelled().derivationFlow);
      assert.deepEqual(
        buildDerivationPlanCoverageIndex(plans[0]!.derivationFlow).map((entry) => entry.planStepId),
        ["derivation-step-001", "D-2"],
        "the coverage index keeps its positional fallback",
      );
    } finally {
      provider.restore();
    }
  });
});
