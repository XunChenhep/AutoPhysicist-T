/** Prompt-only synthetic inputs: no provider, controller, process or research-store mutation. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { MANUAL_LITERATURE_SCHEMA } from "../src/v4/manualLiteratureStage.js";
import { RESEARCH_STAGE_SCHEMAS, researchStageSchema } from "../src/v4/scientificSchemas.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import type { V4ProviderRequest } from "../src/v4/types.js";
import { researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";

const binding = { version: "synthetic-charter-4.0.3", sha256: "b".repeat(64) };
const historicalProtocolHash = "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755";
const stages = ["literature_survey", ...Object.keys(RESEARCH_STAGE_SCHEMAS).filter(stage => stage !== "program_execution")];
const complexStages = ["research_target_contract", "derivation_plan", "derivation_execution", "programming_plan",
  "program_data_preparation", "evidence_synthesis", "manuscript_draft"];

function requestFor(stageId: string, bound = true): V4ProviderRequest {
  const schema = stageId === "literature_survey" ? undefined : researchStageSchema(stageId);
  const inputKinds = schema?.requiredInputKinds ?? ["source_resolution_digest", "source_formula_ledger", "reference_intake"];
  const artifacts = inputKinds.map(kind => researchFixtureArtifact(kind, { syntheticPromptFixtureOnly: true }));
  return { stageProtocolId: manualResearchProtocol.id, sessionId: "v4-synthetic-403-prompt", attemptId: `attempt:${stageId}`,
    stageId, kind: "author", modelId: "test-only-author", inputFingerprint: "a".repeat(64),
    subject: { kind: "source_scope", artifactId: artifacts[0].id }, artifacts,
    requiredArtifactKinds: [schema?.artifactKind ?? "literature_survey"], repairIssues: [], signal: new AbortController().signal,
    manualProvider: fixedManualProvider("test-only-author"), ...(bound ? { forwardRuntimePolicy: { ...binding } } : {}) };
}

test("4.0.3 forward delivery is explicit in every applicable research prompt and absent from unbound legacy quotas", () => {
  for (const stage of stages) {
    const request = requestFor(stage), before = JSON.stringify(request);
    const prepared = manualResearchProtocol.prepare(request);
    assert.match(prepared.prompt, /BOUND FORWARD RUNTIME POLICY/, stage);
    assert.ok(prepared.prompt.includes(JSON.stringify(binding)), stage);
    assert.match(prepared.prompt, /Final Report is mandatory before normal task completion/, stage);
    assert.match(prepared.prompt, /continue applicable downstream work, and route forward to Final Report/, stage);
    assert.match(prepared.prompt, /Never jump upstream, replace the frozen central question, lower evidence thresholds/, stage);
    assert.match(prepared.prompt, /User pause\/stop takes precedence/, stage);
    assert.match(prepared.prompt, /local factual report.*without inventing scientific judgments/, stage);
    assert.doesNotMatch(prepared.prompt, /An invalid central premise closes invalid_premise/, stage);
    assert.equal(JSON.stringify(request), before, `${stage}: prompt preparation must not mutate accepted inputs`);
    const legacy = manualResearchProtocol.prepare(requestFor(stage, false));
    assert.doesNotMatch(legacy.prompt, /BOUND FORWARD RUNTIME POLICY|request ceilings are maxima|non-Final-Report stages together may use at most 99/, stage);
    assert.equal(prepared.protocolSha256, historicalProtocolHash, stage);
    assert.equal(legacy.protocolSha256, historicalProtocolHash, stage);
  }
});

test("the correction guidance grants exactly seven complex stages an optional ceiling within shared category and task budgets", () => {
  const prompt = manualResearchProtocol.prepare(requestFor("programming_plan")).prompt;
  assert.match(prompt, /ceilings are maxima, never a required number of rounds/);
  assert.match(prompt, /at most one initial scientific generation or review, then at most one ordinary scientific correction/);
  const namedStages = prompt.match(/Only ([^.]+) allow at most two scientific corrections instead of one, never one plus two\./)?.[1];
  assert.ok(namedStages);
  assert.deepEqual(namedStages.replace(/ and /g, ", ").split(", "), complexStages);
  assert.match(prompt, /locally repairable defect.*advance immediately when sufficient/);
  assert.match(prompt, /valid adverse verdict does not justify repeated review/);
  assert.match(prompt, /at most 8 provider requests per stage and 100 per task/);
  for (const category of ["API format repair (at most 1)", "safe transient transport retry (at most 2)",
    "material access (within the declared remainingReadingBudget.artifactAccess)", "continuation (at most 1)"]) assert.ok(prompt.includes(category), category);
  assert.match(prompt, /sublimits are not additive pools/);
  assert.match(prompt, /new request IDs, restarts and model changes never renew quotas or refund sends/);
});

test("material guidance states effective remaining stage allowances without imposing a stale two-access ceiling", () => {
  for (const artifactAccess of [0, 2, 4]) {
    const request = requestFor("evidence_synthesis");
    request.flowHardeningPolicy = FLOW_HARDENING_BINDING;
    request.remainingReadingBudget = { requests: 5, artifactAccess };
    const prompt = manualResearchProtocol.prepare(request).prompt;
    assert.ok(prompt.includes(`SYNTHESIS JOINT BUDGET: ${JSON.stringify(request.remainingReadingBudget)}.`));
    assert.doesNotMatch(prompt, /REMAINING READING BUDGET:/, "The existing joint Synthesis fact must not be duplicated.");
    assert.doesNotMatch(prompt, /material access \(at most 2\)|both remaining material accesses/);
    assert.match(prompt, /material access \(within the declared remainingReadingBudget.artifactAccess\)/);
  }
});

test("ordinary non-Synthesis prompts disclose exact remaining reading facts without scientific schema fields", () => {
  for (const stage of ["literature_survey", "novelty_context_check", "journal_fit_review", "evidence_synthesis"]) {
    const request = requestFor(stage); request.remainingReadingBudget = { requests: 3, artifactAccess: 1, scientificRepairs: 0 };
    const prepared = manualResearchProtocol.prepare(request);
    assert.equal(prepared.prompt.split('REMAINING READING BUDGET: {"requests":3,"artifactAccess":1}.').length - 1, 1);
    assert.equal(prepared.responseTemplate.remainingReadingBudget, undefined);
    assert.match(prepared.prompt, /before this request's reservation, not additional pools or the separate task retrieval allowance/);
  }
});

test("Final Report owns one of the existing 100 requests without becoming a compulsory final or single-call attempt", () => {
  const prompt = manualResearchProtocol.prepare(requestFor("final_report")).prompt;
  assert.match(prompt, /Reserve one of the 100 task requests exclusively for the first Final Report generation/);
  assert.match(prompt, /non-Final-Report stages together may use at most 99/);
  assert.match(prompt, /not restricted to one total call or delayed until request 100/);
  assert.match(prompt, /consumes it even if failed or unknown; never reserve it again or send request 101/);
  assert.match(prompt, /Save an already sufficient report without an unnecessary call/);
  assert.match(prompt, /local factual Final Report fallback when needed/);
});

test("new program guidance shares an extendable engine deadline and prohibits global work-count stops while preserving local science and safety", () => {
  for (const stage of ["programming_plan", "program_data_preparation"]) {
    const request = requestFor(stage), original = JSON.stringify(request.artifacts);
    const prompt = manualResearchProtocol.prepare(request).prompt;
    assert.match(prompt, /AUTOPHYSICIST_EXECUTION_POLICY_PATH=\.engine\/runtime-policy\.json/, stage);
    assert.match(prompt, /Periodically reread and honor its current deadline/, stage);
    assert.match(prompt, /defaults to 30 minutes; all its child processes, nested calculations and chunks share that same effective deadline/, stage);
    assert.match(prompt, /Do not impose any additional global resource hard stop based on cumulative function evaluations/, stage);
    assert.match(prompt, /Work counters may be observational logs only and must not terminate the whole computation/, stage);
    assert.match(prompt, /Preserve predeclared scientific sampling ranges, precision\/convergence criteria, necessary local algorithm failure detection, and path, permission and output safety constraints/, stage);
    assert.match(prompt, /not API quotas, rerun allowance, scientific obligations or execution identity/, stage);
    assert.match(prompt, /Historical accepted packages remain immutable/, stage);
    assert.doesNotMatch(prompt, /Preserve all declared non-time work, error, output, convergence and scientific bounds/, stage);
    assert.equal(JSON.stringify(request.artifacts), original, stage);
  }
  assert.doesNotMatch(manualResearchProtocol.prepare(requestFor("computation_review")).prompt, /AUTOPHYSICIST_EXECUTION_POLICY_PATH=/);
});

test("new policy changes prompt instructions without changing stage content schemas or legal disposition fields", () => {
  for (const stage of stages) {
    const prepared = manualResearchProtocol.prepare(requestFor(stage));
    const template = prepared.responseTemplate;
    assert.deepEqual(template.contentSchema, stage === "literature_survey" ? MANUAL_LITERATURE_SCHEMA : researchStageSchema(stage).content, stage);
    assert.deepEqual(readResearchPromptSection(prepared.prompt, "RESPONSE_STRUCTURE"), template, stage);
    assert.deepEqual((template.envelope as { disposition: string[] }).disposition,
      ["advance", "retry_current", "no_calculation_required", "close_evidence_insufficient", "close_invalid_premise", "finish_manuscript_candidate"], stage);
  }
});

test("Source prompts receive forward policy only when bound while preserving original source and response templates", async () => {
  const seed = await buildSourcePackage({ files: [{ fileName: "synthetic-403-source.tex", mediaType: "application/x-tex",
    contentBase64: Buffer.from("\\documentclass{article}\n\\begin{document}\nSynthetic prompt fixture. \\[q=2r\\]\n\\end{document}\n").toString("base64") }] });
  const request: V4ProviderRequest = { ...requestFor("idea_generation"), stageId: "source_resolution_digest",
    remainingReadingBudget: { requests: 7, artifactAccess: 2 },
    subject: { kind: "source_scope", artifactId: "seed:test" }, requiredArtifactKinds: ["source_resolution_digest"],
    artifacts: [{ ...researchFixtureArtifact("source_seed", seed, "reference_intake", "seed:test"), author: "user_seed" }] };
  const intake = manualResearchProtocol.localIntake!({ ...request, stageId: "reference_intake", requiredArtifactKinds: ["reference_intake"] })!;
  request.artifacts.push(researchFixtureArtifact("reference_intake", intake.artifacts[0].content));
  const original = JSON.stringify(request), bound = manualResearchProtocol.prepare(request);
  const unbound = manualResearchProtocol.prepare({ ...request, forwardRuntimePolicy: undefined });
  assert.match(bound.prompt, /Final Report is mandatory before normal task completion/);
  assert.match(bound.prompt, /at most 8 provider requests per stage and 100 per task/);
  assert.match(bound.prompt, /REMAINING READING BUDGET: \{"requests":7,"artifactAccess":2\}/);
  assert.match(unbound.prompt, /REMAINING READING BUDGET: \{"requests":7,"artifactAccess":2\}/);
  assert.doesNotMatch(unbound.prompt, /BOUND FORWARD RUNTIME POLICY/);
  assert.deepEqual(bound.responseTemplate, unbound.responseTemplate);
  assert.deepEqual(bound.sourceReceipts, unbound.sourceReceipts);
  assert.equal(bound.protocolSha256, historicalProtocolHash);
  assert.equal(JSON.stringify(request), original);
});
