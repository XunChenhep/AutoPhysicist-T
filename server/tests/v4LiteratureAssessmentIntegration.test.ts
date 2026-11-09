/** Native authoring integration only: synthetic evidence, temporary journals, no real provider or network. */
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
import { fingerprintForSession, stageContract } from "../src/v4/contract.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { LITERATURE_ASSESSMENT_BINDING } from "../src/v4/literatureAssessmentPolicy.js";
import { LITERATURE_ASSESSMENT_TEMPLATE_KIND } from "../src/v4/literatureAssessmentProtocol.js";
import { retrieveLiveLiterature } from "../src/v4/liveLiterature.js";
import { workspaceToolPolicyRecord, workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import { workspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";
import { providedSourceTestResult } from "./helpers/v4ProvidedSourceFixture.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";
import { attachV4WorkspaceRuntime, projectV4Session } from "../../src/v4OriginalProjection.js";

type Json = Record<string, unknown>;
const source = String.raw`\documentclass{article}\begin{document}Synthetic fixture only: \(q\) and \(r\).
\[q=2r\] No real research finding or external literature is supplied.\end{document}`;
const zeroFeed = '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>0</opensearch:totalResults></feed>';
const compactSource = () => ({ summary: "Synthetic Source reading, not scientific certification.", read: "all", annotations: [], notes: [] });
const compactLiterature = () => ({ summary: "Synthetic supplied-only assessment. External novelty is unresolved.", read: "all" });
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
    literatureAssessmentPolicy: state.literatureAssessmentPolicy, responseRecoveryPolicy: state.responseRecoveryPolicy };
}
async function fixture(t: TestContext, options: { nativeSource?: boolean; nativeLiterature?: boolean } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-native-literature-integration-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  let providerCalls = 0, commands = 0;
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: {
    mode: "simulation", complete: async () => { providerCalls++; throw new Error("No provider dispatch is permitted in this offline fixture."); },
  } });
  t.after(async () => {
    controller.dispose(); assert.equal(providerCalls, 0);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-native-literature-integration-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const nativeSource = options.nativeSource !== false, nativeLiterature = options.nativeLiterature !== false;
  const created = await controller.create({ seed: await buildSourcePackage({ files: [{ fileName: "test.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(source).toString("base64") }] }),
    stageProtocolId: manualResearchProtocol.id, manualProvider: { modelId: "offline-native-literature", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 },
    ...(nativeSource ? { sourceAssessmentPolicy: { ...SOURCE_ASSESSMENT_BINDING } } : {}),
    ...(nativeLiterature ? { literatureAssessmentPolicy: { ...LITERATURE_ASSESSMENT_BINDING } } : {}) });
  const step = (state: V4Session, retrievals = 0) => controller.command(state.id, { requestId: `step-${++commands}`, action: "continue" },
    { workspaceRetrievalBudget: workspaceRetrievalBudget(retrievals) });
  const submit = (state: V4Session, body: unknown) => {
    const attempt = attemptFor(state);
    return controller.submitManual(state.id, { requestId: `reply-${++commands}`, attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
      promptSha256: attempt.preparedInput!.promptSha256, response: typeof body === "string" ? body : JSON.stringify(body) });
  };
  let state = await step(created);
  for (const stageId of ["source_resolution_digest", "source_formula_ledger"]) {
    state = await step(state);
    const request = requestFor(state);
    state = await submit(state, nativeSource ? compactSource() : providedSourceTestResult(request, manualSourceContext(request)));
    assert.equal(state.stages[stageId].status, "accepted", state.repairIssues.join("; "));
  }
  assert.equal(state.stageId, "literature_survey"); assert.equal(state.totalRequests, 2);
  return { controller, store, state, created, step, submit };
}

test("native minimal zero-reference Literature is accepted and really prepares Idea Generation without certifying novelty", async t => {
  const f = await fixture(t), frozenSources = structuredClone(f.state.artifacts);
  let state = await f.step(f.state);
  const prepared = attemptFor(state).preparedInput!;
  assert.equal(prepared.responseTemplate.templateKind, LITERATURE_ASSESSMENT_TEMPLATE_KIND);
  assert.equal(prepared.responseTemplate.workspaceToolCapability, undefined);
  assert.deepEqual((prepared.responseTemplate.directory as Json).documents, []);
  const raw = JSON.stringify(compactLiterature());
  state = await f.submit(state, raw);
  assert.equal(state.stages.literature_survey.status, "accepted", state.repairIssues.join("; "));
  assert.equal(state.stageId, "idea_generation"); assert.equal(state.totalRequests, 3);
  const content = state.artifacts.find(item => item.kind === "literature_survey")!.content;
  assert.deepEqual(content.references, []); assert.deepEqual(content.searchRecords, []);
  assert.equal(content.evidenceScope, "supplied_only");
  assert.match(JSON.stringify(content.limitationsAndUnknowns), /novelty remains unresolved|not verified novelty/);
  assert.equal((content.literatureAssessment as Json).status, "recorded_not_scientifically_certified");
  assert.equal(state.attempts.at(-1)!.response, raw);
  assert.deepEqual(state.artifacts.slice(0, frozenSources.length), frozenSources);
  state = await f.step(state);
  assert.equal(state.stageId, "idea_generation"); assert.equal(state.terminal, null);
  assert(attemptFor(state).preparedInput!.readArtifactIds.includes("literature_survey:literature_survey"));
  assert.equal(state.stages.literature_survey.calls.format_repair, 0);
});

test("native quarantined route and evidence-shaped raw fields remain inert through actual Idea context preparation", async t => {
  const f = await fixture(t);
  let state = await f.step(f.state);
  const response = { ...compactLiterature(), references: [{ ref: "L999", findings: "Unseen synthetic paper must not gain authority." }],
    accidental: { evidenceIds: ["missing-scientific-authority"], upstreamRoute: "source_resolution_digest", nextStageId: "reference_intake" } };
  const raw = JSON.stringify(response);
  state = await f.submit(state, raw);
  assert.equal(state.stages.literature_survey.status, "accepted", state.repairIssues.join("; "));
  const content = state.artifacts.find(item => item.kind === "literature_survey")!.content, audit = content.literatureAssessment as Json;
  assert.deepEqual(content.references, []); assert.equal(audit.rawResponse, raw);
  assert.equal((audit.quarantinedRows as Json[]).length, 2);
  assert((audit.quarantinedRows as Json[]).every(row => row.scientificAcceptance === false && typeof row.rawJson === "string"));
  assert.match(String(audit.mergedResponseJson), /missing-scientific-authority/);
  state = await f.step(state);
  assert.equal(state.stageId, "idea_generation"); assert.equal(state.terminal, null);
  assert(attemptFor(state).preparedInput!.readArtifactIds.includes("literature_survey:literature_survey"));
  assert(!attemptFor(state).preparedInput!.readArtifactIds.includes("missing-scientific-authority"));
  assert.equal(state.stages.literature_survey.calls.format_repair, 0);
  assert.deepEqual((await f.controller.read(state.id))!.artifacts.find(item => item.kind === "literature_survey")!.content, content);
});

for (const outcome of ["http_429", "zero_hits"] as const) test(`native search ${outcome} admits exact receipts and a limited follow-up within the existing request budget`, async t => {
  const f = await fixture(t);
  let state = await f.controller.appendEvidence(f.state.id, { requestId: "enabled-offline-search-policy", inputFingerprint: fingerprintForSession(f.state), content: workspaceToolPolicyRecord(true) }, true);
  state = await f.step(state);
  assert(attemptFor(state).preparedInput!.responseTemplate.alternativeSearch);
  state = await f.submit(state, { search: [{ provider: "arxiv", query: 'ti:"Synthetic offline fixture only"' }] });
  const pending = state.pendingWorkspaceTool; assert(pending, state.repairIssues.join("; "));
  assert.equal(state.stages.literature_survey.acceptedArtifactIds.length, 0);
  assert.equal(state.totalRequests, 3);
  const beforeRetrieval = state.totalRequests;
  let injectedHttpCalls = 0;
  const result = await retrieveLiveLiterature({ sourceScopeSha256: String(state.artifacts.find(item => item.kind === "source_seed")!.content.sourceScopeSha256), queries: pending.queries }, {
    transport: { mode: "injected_test", send: async () => {
      injectedHttpCalls++;
      return outcome === "http_429" ? new Response("Synthetic rate limit; no external request was sent.", { status: 429 }) : new Response(zeroFeed);
    } },
  });
  assert(injectedHttpCalls > 0); assert.equal(result.receipt.observations[0].status, outcome === "http_429" ? "request_failed" : "zero_hits");
  const binding = workspaceToolReceiptBinding(pending, "completed");
  const records = [{ schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", workspaceToolBinding: binding, retrievalResult: result },
    ...result.evidenceRecords.map(record => ({ ...record, workspaceToolBinding: binding }))];
  const receiptArtifactIds: string[] = [];
  for (const [index, record] of records.entries()) {
    const before = new Set(state.artifacts.map(item => item.id));
    state = await f.controller.appendEvidence(state.id, { requestId: `offline-tool-receipt-${index}`, inputFingerprint: fingerprintForSession(state), content: record }, true);
    receiptArtifactIds.push(state.artifacts.find(item => !before.has(item.id))!.id);
  }
  const completion = { attemptId: pending.attemptId, responseSha256: pending.responseSha256, inputFingerprint: fingerprintForSession(state), receiptArtifactIds, outcome: "completed" as const };
  state = await f.controller.completeWorkspaceTool(state.id, completion);
  assert.equal(state.totalRequests, beforeRetrieval); assert.equal(state.pendingWorkspaceTool, undefined);
  const checkpointBeforeDisplay = JSON.stringify(state);
  const display = attachV4WorkspaceRuntime(projectV4Session(state), { busy: false, autoResearchEnabled: false,
    externalDataAcquisitionEnabled: true, selectedModelId: "offline-native-literature", error: null, automatic: null });
  const notice = display.messages.find(message => message.toolName === "v4_followup_guidance");
  assert(notice, "actual completed tool checkpoint tells the manual operator to request the assessment next");
  assert.match(notice.content, /`1` or `Continue`.*not a repeated search.*not been accepted/);
  assert.equal(JSON.stringify(state), checkpointBeforeDisplay, "reading the guidance reserves no call and edits no research");
  assert.deepEqual(await f.controller.completeWorkspaceTool(state.id, completion), state, "Passive same-key completion cannot consume another call.");
  state = await f.step(state, 1);
  const followup = attemptFor(state);
  assert.equal(followup.kind, "artifact_access"); assert.equal(followup.preparedInput!.responseTemplate.templateKind, LITERATURE_ASSESSMENT_TEMPLATE_KIND);
  assert.deepEqual(followup.workspaceRetrievalBudget, workspaceRetrievalBudget(1));
  assert(receiptArtifactIds.every(id => followup.preparedInput!.readArtifactIds.includes(id)));
  state = await f.submit(state, { ...compactLiterature(), limitations: "Injected test receipt only; no actual literature or novelty verification." });
  assert.equal(state.stages.literature_survey.status, "accepted", state.repairIssues.join("; "));
  const content = state.artifacts.find(item => item.kind === "literature_survey")!.content;
  const searches = content.searchRecords as Json[];
  assert(searches.length > 0); assert(searches.every(row => row.status === (outcome === "http_429" ? "failed" : "reported_zero_hits")));
  assert.deepEqual(content.references, []);
  assert.equal(state.totalRequests, 4); assert.equal(state.stages.literature_survey.requests, 2);
  assert.equal(state.stages.literature_survey.calls.author, 1); assert.equal(state.stages.literature_survey.calls.artifact_access, 1);
  assert.equal(state.stages.literature_survey.calls.format_repair, 0); assert.equal(state.terminal, null);
});

test("native same-stage read correction preserves the original summary and adverse observations", async t => {
  const f = await fixture(t);
  let state = await f.step(f.state);
  const original = { summary: "Keep this source-only negative finding unchanged.", limitations: ["No prior-work comparison exists."] };
  state = await f.submit(state, original);
  assert.equal(state.attempts.at(-1)!.status, "rejected"); assert.equal(state.nextCallKind, "format_repair");
  assert.equal(state.stages.literature_survey.acceptedArtifactIds.length, 0);
  const fingerprint = fingerprintForSession(state), rejectedResponse = state.attempts.at(-1)!.response;
  state = await f.step(state);
  assert.equal(attemptFor(state).kind, "format_repair"); assert.equal(fingerprintForSession(state), fingerprint);
  state = await f.submit(state, { patch: { read: "all" } });
  assert.equal(state.stages.literature_survey.status, "accepted", state.repairIssues.join("; "));
  const content = state.artifacts.find(item => item.kind === "literature_survey")!.content;
  assert.equal(content.summary, original.summary); assert((content.limitationsAndUnknowns as string[]).includes(original.limitations[0]));
  assert.equal(state.attempts.find(item => item.stageId === "literature_survey")!.response, rejectedResponse);
  assert.equal(state.stages.literature_survey.calls.format_repair, 1); assert.equal(state.totalRequests, 4);
});

test("a formatting patch cannot replace a valid native scientific summary with a favorable one", async t => {
  const f = await fixture(t);
  let state = await f.step(f.state);
  state = await f.submit(state, { summary: "Synthetic adverse result remains unresolved.", limitations: ["No external support."] });
  state = await f.step(state);
  state = await f.submit(state, { patch: { read: "all", summary: "Fabricated favorable replacement, not authorized." } });
  assert.equal(state.attempts.at(-1)!.status, "rejected");
  assert.match(state.attempts.at(-1)!.error!, /preserve.*summary/);
  assert.equal(state.artifacts.some(item => item.kind === "literature_survey"), false);
  assert.notEqual(state.stages.literature_survey.status, "accepted");
});

test("two malformed Literature replies exhaust only the same-stage format allowance and forward honestly without an invented survey", async t => {
  const f = await fixture(t);
  let state = await f.step(f.state);
  state = await f.submit(state, '{"summary":');
  assert.equal(state.nextCallKind, "format_repair"); assert.equal(state.terminal, null);
  state = await f.step(state);
  state = await f.submit(state, '{"summary":');
  assert.equal(state.stages.literature_survey.status, "failed");
  assert.equal(state.stages.literature_survey.calls.author, 1); assert.equal(state.stages.literature_survey.calls.format_repair, 1);
  assert.equal(state.stages.literature_survey.requests, 2);
  assert.equal(state.artifacts.some(item => item.kind === "literature_survey"), false);
  assert(state.forwardCompletion); assert.equal(state.terminal, null);
  state = await f.step(state);
  assert.notEqual(state.stageId, "literature_survey");
  assert.notEqual(state.stages.literature_survey.status, "accepted");
  assert.equal(state.stages.source_resolution_digest.status, "accepted"); assert.equal(state.stages.source_formula_ledger.status, "accepted");
  assert.equal(state.artifacts.some(item => item.kind === "literature_survey"), false);
});

test("legacy creation without either native policy retains the original Literature envelope and does not acquire a new hash", async t => {
  const f = await fixture(t, { nativeSource: false, nativeLiterature: false });
  const state = await f.step(f.state), prepared = attemptFor(state).preparedInput!;
  assert.equal(state.sourceAssessmentPolicy, undefined); assert.equal(state.literatureAssessmentPolicy, undefined);
  assert.equal(prepared.responseTemplate.templateKind, "descriptive_schema_not_a_scientific_answer");
  assert.equal(prepared.responseTemplate.literatureAssessmentPolicy, undefined);
  assert.equal(state.stageProtocolSha256, f.created.stageProtocolSha256);
  assert.equal(prepared.protocolSha256, state.stageProtocolSha256);
  assert.equal(state.terminal, null); assert.equal(state.totalRequests, 3);
});

test("native Literature policy stays creation-bound independently of the Source policy", async t => {
  const native = await fixture(t), current = (await native.controller.read(native.state.id))!;
  assert.deepEqual(current.sourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING);
  assert.deepEqual(current.literatureAssessmentPolicy, LITERATURE_ASSESSMENT_BINDING);
  const removed = structuredClone(current); removed.revision++; delete removed.literatureAssessmentPolicy;
  await assert.rejects(native.store.commit(current.id, current.revision, removed), /creation-only/);
  const originalLiterature = await fixture(t, { nativeLiterature: false });
  const old = (await originalLiterature.controller.read(originalLiterature.state.id))!, added = structuredClone(old);
  assert.deepEqual(old.sourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING); assert.equal(old.literatureAssessmentPolicy, undefined);
  added.revision++; added.literatureAssessmentPolicy = { ...LITERATURE_ASSESSMENT_BINDING };
  await assert.rejects(originalLiterature.store.commit(old.id, old.revision, added), /creation-only/);
  assert.deepEqual(await native.controller.read(current.id), current);
  assert.deepEqual(await originalLiterature.controller.read(old.id), old);
});
