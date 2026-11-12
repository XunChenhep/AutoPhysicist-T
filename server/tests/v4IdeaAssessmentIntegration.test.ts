/** Real controller paths with synthetic author answers and temporary journals; no live provider or research files. */
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { prepareExternalEvidence } from "../src/v4/externalEvidence.js";
import { fingerprintForSession, stageContract } from "../src/v4/contract.js";
import { LITERATURE_ASSESSMENT_BINDING } from "../src/v4/literatureAssessmentPolicy.js";
import { IDEA_ASSESSMENT_BINDING, IDEA_ASSESSMENT_POLICY } from "../src/v4/ideaAssessmentPolicy.js";
import { IDEA_ASSESSMENT_TEMPLATE_KIND } from "../src/v4/ideaAssessmentProtocol.js";
import { providedSourceTestResult, PROVIDED_SOURCE_TEST_TEXT } from "./helpers/v4ProvidedSourceFixture.js";
import { providedResearchTestResult } from "./helpers/v4ResearchFixture.js";
import { researchRecord as rec, researchRows as rows, projectResearchScope } from "../src/v4/scientificScope.js";
import { workspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";
import { workspaceToolPolicyRecord, workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import { retrieveLiveLiterature } from "../src/v4/liveLiterature.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";

type Json = Record<string, unknown>;
const stages = IDEA_ASSESSMENT_POLICY.stageIds;
function attemptFor(state: V4Session) {
  const attempt = state.attempts.find(item => item.id === state.activeAttemptId);
  assert(attempt?.preparedInput, `${state.stageId}: ${state.repairIssues.join("; ")}`);
  return attempt;
}
function requestFor(state: V4Session): V4ProviderRequest {
  const attempt = attemptFor(state);
  return { stageProtocolId: state.stageProtocolId, sessionId: state.id, attemptId: attempt.id, stageId: state.stageId,
    kind: attempt.kind, modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject,
    artifacts: state.artifacts, requiredArtifactKinds: stageContract(state.stageId).requiredArtifactKinds,
    repairIssues: state.repairIssues, signal: new AbortController().signal, preparedInput: attempt.preparedInput,
    manualProvider: state.manualProvider, sourceAssessmentPolicy: state.sourceAssessmentPolicy,
    literatureAssessmentPolicy: state.literatureAssessmentPolicy, ideaAssessmentPolicy: state.ideaAssessmentPolicy,
    responseRecoveryPolicy: state.responseRecoveryPolicy, evidenceIntegrityPolicy: state.evidenceIntegrityPolicy };
}
function answer(state: V4Session): Json {
  const request = requestFor(state), content = structuredClone(providedResearchTestResult(request).artifacts[0].content);
  if (request.stageId === "idea_generation") for (const candidate of rows(content.candidates)) delete candidate.id;
  if (["novelty_context_check", "idea_confirmation"].includes(request.stageId)) delete content.boardArtifactId;
  if (request.stageId === "novelty_context_check") delete content.searchCoverage;
  if (request.stageId === "research_target_contract") {
    for (const key of ["selectionArtifactId", "selectedCandidateIds", "question"]) delete rec(content.target)[key];
    delete rec(content.targetNovelty).assessedTarget; delete rec(content.claimEvidenceContract).targetQuestion;
  }
  const directory = rec(request.preparedInput!.responseTemplate.directory), docs = rows(directory.documents);
  const compactWorks = (works: unknown) => { for (const work of rows(works)) {
    if (typeof work.ref === "string") continue; // The synthetic helper reuses one comparison object across five rows.
    const doc = docs.find(item => item.evidenceArtifactId === work.evidenceArtifactId);
    assert(doc, `${state.stageId}: synthetic comparator ${String(work.evidenceArtifactId)} absent from ${JSON.stringify(docs)}; evidence=${JSON.stringify(state.artifacts.filter(item => item.kind === "external_evidence").map(item => ({id:item.id,admission:item.content.admission,level:rec(item.content.record).accessLevel})))}`);
    delete work.evidenceArtifactId; delete work.locator; delete work.accessLevel; work.ref = doc.ref;
  } };
  for (const assessment of rows(content.assessments)) compactWorks(assessment.closestWorks);
  compactWorks(rec(content.targetNovelty).workComparisons);
  return { action: "advance", read: "all", reason: "Synthetic offline stage assessment only; no real novelty or publication certification.", ...content };
}
async function fixture(t: TestContext, native = true) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "v4-native-idea-integration-"));
  const store = new V4SessionStore(path.join(temporary, "sessions"));
  let providerCalls = 0, commands = 0;
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: {
    mode: "simulation", complete: async () => { providerCalls++; throw new Error("No provider dispatch is permitted in this offline fixture."); },
  } });
  t.after(async () => {
    controller.dispose(); assert.equal(providerCalls, 0);
    assert.equal(path.dirname(temporary), path.resolve(os.tmpdir())); assert.match(path.basename(temporary), /^v4-native-idea-integration-/);
    await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const created = await controller.create({ seed: await buildSourcePackage({ files: [{ fileName: "test.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(PROVIDED_SOURCE_TEST_TEXT).toString("base64") }] }),
    stageProtocolId: manualResearchProtocol.id, manualProvider: { modelId: "offline-native-idea", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 },
    literatureAssessmentPolicy: { ...LITERATURE_ASSESSMENT_BINDING }, ...(native ? { ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING } } : {}) });
  const step = (state: V4Session, retrievals = 0) => controller.command(state.id, { requestId: `step-${++commands}`, action: "continue" }, { workspaceRetrievalBudget: workspaceRetrievalBudget(retrievals) });
  const submit = (state: V4Session, body: unknown) => {
    const attempt = attemptFor(state);
    return controller.submitManual(state.id, { requestId: `reply-${++commands}`, attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
      promptSha256: attempt.preparedInput!.promptSha256, response: typeof body === "string" ? body : JSON.stringify(body) });
  };
  let state = await step(created);
  for (const stageId of ["source_resolution_digest", "source_formula_ledger"]) {
    state = await step(state); const request = requestFor(state);
    state = await submit(state, providedSourceTestResult(request, manualSourceContext(request)));
    assert.equal(state.stages[stageId].status, "accepted", state.repairIssues.join("; "));
  }
  state = await controller.appendEvidence(state.id, { requestId: "synthetic-uploaded-comparator", inputFingerprint: fingerprintForSession(state),
    content: prepareExternalEvidence({ category: "literature_document", title: "Synthetic method comparison, not a real paper", observedAt: "2026-01-01T00:00:00Z",
      fileName: "synthetic-comparator.txt", mediaType: "text/plain", accessLevel: "full_text", contentBase64: Buffer.from("Synthetic comparison only. Exact source algebra, no empirical or journal claims.").toString("base64") }) });
  state = await step(state);
  state = await submit(state, { summary: "Synthetic uploaded comparator; no live search or novelty certification.", read: "all" });
  assert.equal(state.stages.literature_survey.status, "accepted", state.repairIssues.join("; "));
  assert.equal(state.stageId, "idea_generation"); assert.equal(state.totalRequests, 3);
  return { controller, state, created, step, submit };
}

test("four native Idea stages advance through actual controller acceptance into Data Need without changing frozen upstream or claim support", async t => {
  const f = await fixture(t), upstream = structuredClone(f.state.artifacts);
  let state = f.state;
  for (const stageId of stages) {
    state = await f.step(state);
    assert.equal(state.stageId, stageId);
    const attempt = attemptFor(state), prepared = attempt.preparedInput!;
    assert.equal(prepared.responseTemplate.templateKind, IDEA_ASSESSMENT_TEMPLATE_KIND);
    assert.deepEqual(prepared.responseTemplate.ideaAssessmentPolicy, IDEA_ASSESSMENT_BINDING);
    assert(prepared.prompt.includes(`RESPONSE_STRUCTURE ${JSON.stringify(prepared.responseTemplate)}`));
    const authority = prepared.prompt.split("\n").find(line => line.startsWith("AUTHORITIES "))!;
    assert.equal(JSON.parse(authority.slice("AUTHORITIES ".length)).mode, "plain");
    const raw = JSON.stringify(answer(state));
    state = await f.submit(state, raw);
    assert.equal(state.stages[stageId].status, "accepted", state.repairIssues.join("; "));
    assert.equal(state.attempts.find(item => item.id === attempt.id)!.response, raw);
    const output = state.artifacts.find(item => item.stageId === stageId && item.id === state.stages[stageId].acceptedArtifactIds[0])!;
    assert.equal(rec(output.content.ideaAssessment).rawResponse, raw);
    assert.equal(state.stages[stageId].requests, 1); assert.equal(state.stages[stageId].calls.format_repair, 0);
  }
  assert.equal(state.stageId, "data_need_check"); assert.equal(state.totalRequests, 7); assert.equal(state.terminal, null);
  assert.deepEqual(state.artifacts.slice(0, upstream.length), upstream);
  const scope = projectResearchScope(state.artifacts);
  assert.equal(scope.dependencyStatuses.A1, "unresolved"); assert.equal(scope.dependencyStatuses.X1, "unresolved");
  state = await f.step(state);
  assert.equal(state.stageId, "data_need_check"); assert(attemptFor(state).preparedInput!.readArtifactIds.includes("research_target_contract:research_contract_bundle"));
  assert(!state.artifacts.some(item => item.kind === "derivation_review" || item.kind === "computation_review"));
});

test("native Idea format patch fills missing read at the same checkpoint with exactly one correction", async t => {
  const f = await fixture(t); let state = await f.step(f.state);
  const old = answer(state); delete old.read;
  const raw = JSON.stringify(old); state = await f.submit(state, raw);
  assert.equal(state.nextCallKind, "format_repair"); assert.equal(state.stageId, "idea_generation"); assert.equal(state.terminal, null);
  assert(!state.artifacts.some(item => item.kind === "idea_board"));
  state = await f.step(state); assert.equal(attemptFor(state).kind, "format_repair");
  state = await f.submit(state, { patch: { read: "all" } });
  assert.equal(state.stages.idea_generation.status, "accepted", state.repairIssues.join("; "));
  assert.equal(state.stageId, "novelty_context_check"); assert.equal(state.stages.idea_generation.calls.format_repair, 1);
  assert.equal(state.stages.idea_generation.requests, 2); assert.equal(state.totalRequests, 5);
  assert.equal(state.attempts.find(item => item.stageId === "idea_generation")!.response, raw);
  assert.deepEqual(rows(state.artifacts.find(item => item.kind === "idea_board")!.content.candidates).map(row => row.question), rows(old.candidates).map(row => row.question));
});

test("unusable Idea answers exhaust the existing bounded format allowance and proceed honestly without a fabricated board", async t => {
  const f = await fixture(t); let state = await f.step(f.state);
  state = await f.submit(state, '{"candidates":'); state = await f.step(state); state = await f.submit(state, '{"candidates":');
  assert.equal(state.stages.idea_generation.status, "failed"); assert.equal(state.stages.idea_generation.requests, 2);
  assert.equal(state.stages.idea_generation.calls.author, 1); assert.equal(state.stages.idea_generation.calls.format_repair, 1);
  assert.equal(state.terminal, null); assert(state.forwardCompletion);
  assert(!state.artifacts.some(item => item.kind === "idea_board"));
  state = await f.step(state);
  assert.notEqual(state.stageId, "idea_generation"); assert.equal(state.stages.source_formula_ledger.status, "accepted");
  assert(!state.artifacts.some(item => item.kind === "idea_board"));
});

test("no viable Idea diagnostic is retained as honest evidence insufficiency, not an invented accepted stage", async t => {
  const f = await fixture(t); let state = await f.step(f.state);
  const request = requestFor(state), directory = rec(request.preparedInput!.responseTemplate.directory);
  const raw = JSON.stringify({ action: "close_evidence_insufficient", read: "all", reason: "The synthetic evidence does not support authoring a viable five-candidate board.",
    boundaryComplete: true, evidence: [rows(directory.artifacts)[0].ref], issues: ["No scientifically viable candidate was established in this synthetic boundary assessment."] });
  state = await f.submit(state, raw);
  assert.notEqual(state.stages.idea_generation.status, "accepted"); assert.equal(state.terminal, null); assert(state.forwardCompletion);
  assert.equal(state.attempts.at(-1)!.response, raw);
  assert(!state.artifacts.some(item => item.kind === "idea_board"));
  assert.equal(state.stages.idea_generation.calls.format_repair, 0);
  const next = await f.step(state); assert.notEqual(next.stageId, "idea_generation");
});

test("unbound historical Idea checkpoints still use and accept the original author envelope", async t => {
  const f = await fixture(t, false); let state = await f.step(f.state);
  assert.equal(state.ideaAssessmentPolicy, undefined); assert.equal(attemptFor(state).preparedInput!.responseTemplate.templateKind, "descriptive_schema_not_a_scientific_answer");
  const raw = JSON.stringify(providedResearchTestResult(requestFor(state))); state = await f.submit(state, raw);
  assert.equal(state.stages.idea_generation.status, "accepted", state.repairIssues.join("; "));
  assert.equal(state.stageId, "novelty_context_check"); assert.equal(state.stageProtocolSha256, f.created.stageProtocolSha256);
  assert.equal(state.artifacts.find(item => item.kind === "idea_board")!.content.ideaAssessment, undefined);
});

test("native NCC rate-limited search retains failure facts and permits one actual scientific follow-up within the same allowance", async t => {
  const f = await fixture(t); let state = await f.step(f.state); state = await f.submit(state, answer(state));
  assert.equal(state.stageId, "novelty_context_check");
  state = await f.controller.appendEvidence(state.id, { requestId: "ncc-enabled-search", inputFingerprint: fingerprintForSession(state), content: workspaceToolPolicyRecord(true) }, true);
  state = await f.step(state);
  const prepared = attemptFor(state).preparedInput!;
  assert(prepared.responseTemplate.alternativeSearch);
  state = await f.submit(state, { search: [{ provider: "arxiv", query: 'ti:"Synthetic offline protocol"', maxResults: 1 }] });
  const pending = state.pendingWorkspaceTool; assert(pending, state.repairIssues.join("; "));
  assert.equal(state.stages.novelty_context_check.acceptedArtifactIds.length, 0);
  const beforeRetrieval = state.totalRequests;
  const result = await retrieveLiveLiterature({ sourceScopeSha256: String(state.artifacts.find(item => item.kind === "source_seed")!.content.sourceScopeSha256), queries: pending.queries }, {
    transport: { mode: "injected_test", send: async () => new Response("Synthetic HTTP 429; no external call.", { status: 429 }) },
  });
  assert.equal(result.receipt.observations[0].status, "request_failed");
  const binding = workspaceToolReceiptBinding(pending, "completed");
  const records = [{ schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", workspaceToolBinding: binding, retrievalResult: result },
    ...result.evidenceRecords.map(record => ({ ...record, workspaceToolBinding: binding }))];
  const receiptArtifactIds: string[] = [];
  for (const [index, record] of records.entries()) {
    const before = new Set(state.artifacts.map(item => item.id));
    state = await f.controller.appendEvidence(state.id, { requestId: `ncc-offline-tool-${index}`, inputFingerprint: fingerprintForSession(state), content: record }, true);
    receiptArtifactIds.push(state.artifacts.find(item => !before.has(item.id))!.id);
  }
  const completion = { attemptId: pending.attemptId, responseSha256: pending.responseSha256, inputFingerprint: fingerprintForSession(state), receiptArtifactIds, outcome: "completed" as const };
  state = await f.controller.completeWorkspaceTool(state.id, completion);
  assert.equal(state.totalRequests, beforeRetrieval); assert.equal(state.activeAttemptId, null); assert.equal(state.pendingWorkspaceTool, undefined);
  assert.deepEqual(await f.controller.completeWorkspaceTool(state.id, completion), state);
  state = await f.step(state, 1);
  const followup = attemptFor(state);
  assert.equal(followup.kind, "artifact_access"); assert.equal(followup.preparedInput!.responseTemplate.templateKind, IDEA_ASSESSMENT_TEMPLATE_KIND);
  assert.deepEqual(followup.workspaceRetrievalBudget, workspaceRetrievalBudget(1));
  assert(receiptArtifactIds.every(id => followup.preparedInput!.readArtifactIds.includes(id)));
  const scientific = answer(state); scientific.limitations = ["The injected live-search attempt failed with HTTP 429; only the uploaded synthetic comparator was assessed."];
  state = await f.submit(state, scientific);
  assert.equal(state.stages.novelty_context_check.status, "accepted", state.repairIssues.join("; "));
  assert.equal(state.stageId, "idea_confirmation"); assert.equal(state.stages.novelty_context_check.requests, 2);
  assert.equal(state.stages.novelty_context_check.calls.format_repair, 0); assert.equal(state.stages.novelty_context_check.calls.artifact_access, 1);
  const ncc = state.artifacts.find(item => item.kind === "novelty_context_check")!;
  assert.equal(ncc.content.searchCoverage, "supplied_only", "an injected failed search must not gain verified live-coverage status");
  assert.match(JSON.stringify(ncc.content.limitations), /failed with HTTP 429/);
  assert.equal(state.terminal, null);
});
