/** Native Data tool ingress and follow-up. All sources/receipts are synthetic; no HTTP/provider calls. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_TEMPLATE_KIND } from "../src/v4/dataDerivationAssessmentProtocol.js";
import { LITERATURE_ASSESSMENT_BINDING } from "../src/v4/literatureAssessmentPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { STAGE_CONTINUITY_BINDING } from "../src/v4/stageContinuityPolicy.js";
import { parseWorkspaceToolRequest, workspaceFullTextPolicyRecord, workspaceToolReceiptBinding, workspaceToolResponseGuide } from "../src/v4/workspaceToolRequests.js";
import { workspaceRetrievalBudget, toolFollowupReadingBudget } from "../src/v4/workspaceRetrievalBudget.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { fingerprintForSession, stageContract } from "../src/v4/contract.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { prepareExternalEvidence } from "../src/v4/externalEvidence.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { providedSourceTestResult, PROVIDED_SOURCE_TEST_TEXT } from "./helpers/v4ProvidedSourceFixture.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";

const identity = "2501.00001v1", sourceUrl = `https://arxiv.org/abs/${identity}`;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const model = { modelId: "test-only-author", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 };
function requirements() { return [{ dataNeedId: "INPUT-FULL-TEXT", sourceIdentity: sourceUrl, requiredAccess: "full_text", quantities: ["Synthetic exact formula and appendix."],
  unitsAndNormalization: "Synthetic dimensionless variables.", uncertaintyRequirement: "No empirical uncertainty claimed.", domainCoverage: "Complete synthetic text only.",
  independenceRequirement: "No fit or holdout is claimed.", disjointFromDataNeedIds: [], acceptanceChecks: ["Check exact source identity and complete actual text."], fallbackBoundary: "Unavailable text remains unavailable." }]; }
function science(request: V4ProviderRequest) {
  const result = providedResearchTestResult(request), content = result.artifacts[0].content;
  if (request.stageId === "data_need_check") {
    content.status = "data_required";
    content.inputs = [{ id: "INPUT-FULL-TEXT", obligationIds: ["R1"], purpose: "comparison", description: "An explicitly synthetic contracted full text.", requirement: "optional", availability: "to_acquire", evidenceIds: [] }];
    Object.assign(rows(content.obligationCoverage).find(row => row.obligationId === "R1")!, { disposition: "input", inputIds: ["INPUT-FULL-TEXT"], evidenceIds: [], reason: "Complete synthetic comparison text is still to acquire." });
  }
  if (request.stageId === "data_contract") content.requirements = requirements();
  return result;
}
function fixture(overrides: Partial<V4ProviderRequest> = {}) {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stageId of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract", "data_need_check", "data_contract"]) {
    const result = science(researchFixtureRequest(stageId, artifacts));
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stageId));
  }
  const policy = { ...researchFixtureArtifact("external_evidence", { admission: "engine_observed", record: workspaceFullTextPolicyRecord(true) }, "data_auto_acquisition", "external:full-text-policy"), author: "local_mechanical" as const };
  artifacts.push(policy);
  const request: V4ProviderRequest = { ...researchFixtureRequest("data_auto_acquisition", artifacts), manualProvider: model,
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING, forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING, stageContinuityPolicy: STAGE_CONTINUITY_BINDING,
    workspaceRetrievalBudget: workspaceRetrievalBudget(0), remainingReadingBudget: { requests: 8, artifactAccess: 2 }, ...overrides };
  request.preparedInput = manualResearchProtocol.prepare(request);
  return { request, policy };
}
const parse = (request: V4ProviderRequest, value: unknown) => parseWorkspaceToolRequest(typeof value === "string" ? value : JSON.stringify(value), request);
function acquisitionDirectory(request: V4ProviderRequest) {
  return rec(rec(request.preparedInput!.responseTemplate.workspaceToolGuide).contractedAcquisitionDirectory);
}
function replaceSource(request: V4ProviderRequest, sourceIdentity: string, requiredAccess = "full_text") {
  const position = request.artifacts.findIndex(item => item.kind === "data_contract"), current = request.artifacts[position], content = structuredClone(current.content);
  Object.assign(rows(content.requirements)[0], { sourceIdentity, requiredAccess });
  request.artifacts[position] = researchFixtureArtifact(current.kind, content, current.stageId, current.id);
  request.preparedInput = manualResearchProtocol.prepare(request);
}

test("native Data acquisition directory explicitly maps the frozen URL to its only stated version without relaxing response syntax", () => {
  const { request } = fixture(), directory = acquisitionDirectory(request), before = structuredClone(request.artifacts);
  assert.deepEqual(rows(directory.rows), [{ dataNeedId: "INPUT-FULL-TEXT", contractSourceIdentity: sourceUrl, acquireIdentity: identity, explicitVersion: "v1",
    sourceArtifactId: "data_contract:data_contract", sourceField: "/requirements/0/sourceIdentity" }]);
  assert.equal(directory.unresolvedRequirements, 0);
  assert.match(String(directory.rule), /NOT contractSourceIdentity/);
  assert.equal(parse(request, { acquire: [rows(directory.rows)[0].acquireIdentity] })!.queries[0].query, identity);
  assert.throws(() => parse(request, { acquire: [sourceUrl] }), /current-stage acquisition.*no URLs/);
  assert.deepEqual(request.artifacts, before);
});

test("canonical directory uses the existing arXiv parser and never invents a version for an unversioned contract", () => {
  for (const [source, expected, version] of [
    ["https://arxiv.org/abs/2501.00001", "2501.00001", null],
    ["https://export.arxiv.org/pdf/2501.00001v3.pdf", "2501.00001v3", "v3"],
    ["arXiv:hep-th/9901001v2", "hep-th/9901001v2", "v2"],
  ] as const) {
    const { request } = fixture(); replaceSource(request, source);
    const choices = rows(acquisitionDirectory(request).rows);
    assert.equal(choices.length, 1); assert.equal(choices[0].acquireIdentity, expected); assert.equal(choices[0].explicitVersion, version);
    assert.equal(parse(request, { acquire: [expected] })!.queries[0].query, expected);
    if (!version) assert.ok(!JSON.stringify(choices).includes("2501.00001v1"));
  }
});

test("hash or artifact reference directory uses only the exact current supplied source fields", () => {
  for (const useHash of [true, false]) {
    const { request } = fixture(), rawSha256 = "e".repeat(64), referencedId = "external:metadata-source";
    request.artifacts.push(researchFixtureArtifact("external_evidence", { admission: "operator_supplied", record: {
      sourceUrl: "https://arxiv.org/abs/2501.00003v4", sourceIdentity: "arXiv:2501.00003v4", rawSha256, accessLevel: "metadata", title: "Synthetic identity record, not fetched text." } }, "literature_survey", referencedId));
    replaceSource(request, useHash ? rawSha256 : referencedId);
    const choices = rows(acquisitionDirectory(request).rows);
    assert.equal(choices.length, 1); assert.equal(choices[0].contractSourceIdentity, useHash ? rawSha256 : referencedId);
    assert.equal(choices[0].sourceArtifactId, referencedId); assert.equal(choices[0].sourceField, "/record/sourceUrl");
    assert.equal(choices[0].acquireIdentity, "2501.00003v4"); assert.equal(choices[0].explicitVersion, "v4");
    assert.equal(parse(request, { acquire: [choices[0].acquireIdentity] })!.queries[0].query, "2501.00003v4");
    const reads = request.preparedInput!.readArtifactIds.filter(id => id !== referencedId);
    const hiddenGuide = workspaceToolResponseGuide(request, reads)!;
    assert.deepEqual(rec(hiddenGuide.contractedAcquisitionDirectory).rows, []);
    request.preparedInput!.readArtifactIds = reads;
    assert.throws(() => parse(request, { acquire: ["2501.00003v4"] }), /not bound/);
  }
});

test("directory does not convert numeric requirements, unbound hashes, hostile URLs, DOI or ambiguous references into acquisition choices", () => {
  for (const source of ["https://arxiv.org.evil.invalid/abs/2501.00001v1", "https://arxiv.org/abs/2501.00001v1?redirect=1", "https://user@arxiv.org/abs/2501.00001v1", "10.1234/example", "f".repeat(64)]) {
    const { request } = fixture(); replaceSource(request, source);
    assert.deepEqual(acquisitionDirectory(request).rows, []); assert.equal(acquisitionDirectory(request).unresolvedRequirements, 1);
    assert.throws(() => parse(request, { acquire: [identity] }), /not bound/);
  }
  const numeric = fixture(); replaceSource(numeric.request, sourceUrl, "numeric_payload");
  assert.deepEqual(acquisitionDirectory(numeric.request).rows, []);
  const ambiguous = fixture(), hash = "c".repeat(64);
  for (const i of [1, 2]) ambiguous.request.artifacts.push(researchFixtureArtifact("external_evidence", { admission: "operator_supplied", record: {
    rawSha256: hash, accessLevel: "metadata", sourceUrl: `https://arxiv.org/abs/2501.0000${i}v1` } }, "literature_survey", `external:ambiguous-${i}`));
  replaceSource(ambiguous.request, hash);
  assert.deepEqual(acquisitionDirectory(ambiguous.request).rows, []); assert.equal(acquisitionDirectory(ambiguous.request).unresolvedRequirements, 1);
});

test("acquisition directory is instruction-only and is not added to historical Data or non-Data capability", () => {
  const old = fixture(); delete old.request.dataDerivationAssessmentPolicy; old.request.preparedInput = manualResearchProtocol.prepare(old.request);
  assert.equal(workspaceToolResponseGuide(old.request, old.request.preparedInput.readArtifactIds)!.contractedAcquisitionDirectory, undefined);
  const exhausted = fixture({ workspaceRetrievalBudget: workspaceRetrievalBudget(4) });
  assert.equal(exhausted.request.preparedInput!.responseTemplate.workspaceToolGuide, undefined);
  const { request } = fixture(), template = request.preparedInput!.responseTemplate;
  rows(rec(rec(template.workspaceToolGuide).contractedAcquisitionDirectory).rows).push({ acquireIdentity: "2501.00002v1" });
  rec(rec(template.workspaceToolGuide).contractedAcquisitionDirectory).rows = [{ acquireIdentity: "2501.00002v1" }];
  assert.throws(() => parse(request, { acquire: ["2501.00002v1"] }), /not bound/);
});

test("real native Data prepare offers compact acquisition and parser binds only mechanical tool identity", () => {
  const { request, policy } = fixture(), before = structuredClone(request.artifacts), raw = JSON.stringify({ acquire: [identity] });
  const template = request.preparedInput!.responseTemplate;
  assert.equal(template.templateKind, DATA_DERIVATION_ASSESSMENT_TEMPLATE_KIND);
  assert.deepEqual(template.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING);
  assert.ok(template.alternativeAcquisition);
  const pending = parse(request, raw)!;
  assert.equal(pending.tool, "arxiv_full_text"); assert.equal(pending.policyArtifactId, policy.id); assert.equal(pending.policySha256, policy.sha256);
  assert.equal(pending.attemptId, request.attemptId); assert.equal(pending.inputFingerprint, request.inputFingerprint); assert.equal(pending.responseSha256, sha(raw));
  assert.deepEqual(pending.queries, [{ id: "A1", provider: "arxiv", query: identity }]);
  assert.deepEqual(request.artifacts, before); assert.deepEqual(request.workspaceRetrievalBudget, workspaceRetrievalBudget(0));
  assert.equal(parse(request, { action: "advance", read: "all", reason: "Normal scientific response is not a tool." }), null);
});

test("compact acquisition passes the native fence parser without requiring a full envelope", () => {
  const { request } = fixture();
  const raw = `\`\`\`json\n${JSON.stringify({ acquire: [identity] })}\n\`\`\``;
  const pending = parse(request, raw)!;
  assert.equal(pending.responseSha256, sha(raw)); assert.equal(pending.queries[0].query, identity);
});

test("Data compact tools reject science mixing, searches, arbitrary URLs, versions, unknown sources and duplicate papers", () => {
  const { request } = fixture();
  for (const body of [
    { acquire: [identity], action: "advance" }, { acquire: [identity], read: "all" }, { acquire: [identity], sourceIdentity: sourceUrl },
    { search: ["synthetic query"] }, { acquire: [sourceUrl] }, { acquire: ["2501.00001"] }, { acquire: ["2501.00001v2"] },
    { acquire: ["2501.00002v1"] }, { acquire: [identity, identity] }, { acquire: [identity, "2501.00001v2"] },
    { acquire: [{ query: identity }] }, { acquire: ["10.1234/example"] }, { acquire: [] },
    { acquire: Array.from({ length: 7 }, (_, i) => `2501.0000${i + 1}v1`) },
  ]) assert.throws(() => parse(request, body), JSON.stringify(body));
});

test("native acquisition preserves task retrieval and post-tool final-judgment budget boundaries", () => {
  for (const overrides of [
    { workspaceRetrievalBudget: workspaceRetrievalBudget(4) },
    { remainingReadingBudget: { requests: 1, artifactAccess: 2 } },
    { remainingReadingBudget: { requests: 8, artifactAccess: 0 } },
    { kind: "artifact_access" as const, remainingReadingBudget: { requests: 5, artifactAccess: 1 } },
  ]) {
    const { request } = fixture(overrides);
    assert.equal(request.preparedInput!.responseTemplate.alternativeAcquisition, undefined);
    assert.throws(() => parse(request, { acquire: [identity] }), /No matching bounded/);
  }
  const { request } = fixture({ workspaceRetrievalBudget: workspaceRetrievalBudget(3), remainingReadingBudget: { requests: 2, artifactAccess: 1 } });
  assert.equal(toolFollowupReadingBudget(request)!.followupCalls, 1);
  assert.equal(parse(request, { acquire: [identity] })!.queries.length, 1);
  assert.deepEqual(request.workspaceRetrievalBudget, workspaceRetrievalBudget(3));
});

test("stale native policy, omitted capability or disabled current tool cannot be bypassed with compact syntax", () => {
  for (const change of [
    (request: V4ProviderRequest) => { delete request.preparedInput!.responseTemplate.dataDerivationAssessmentPolicy; },
    (request: V4ProviderRequest) => { delete request.preparedInput!.responseTemplate.alternativeAcquisition; },
    (request: V4ProviderRequest) => { delete request.preparedInput!.responseTemplate.workspaceToolCapability; delete request.preparedInput!.responseTemplate.workspaceToolCapabilities; },
    (request: V4ProviderRequest) => { rec(request.artifacts.at(-1)!.content.record).enabled = false; },
    (request: V4ProviderRequest) => { request.artifacts.at(-1)!.content.admission = "operator_supplied"; },
    (request: V4ProviderRequest) => { request.preparedInput!.readArtifactIds = request.preparedInput!.readArtifactIds.filter(id => id !== "data_contract:data_contract"); },
  ]) {
    const { request } = fixture(); change(request); assert.throws(() => parse(request, { acquire: [identity] }));
  }
});

test("only explicitly contracted full-text requirements authorize a Data acquisition, not numeric inputs", () => {
  const { request } = fixture(), contract = request.artifacts.find(item => item.kind === "data_contract")!;
  rows(contract.content.requirements)[0].requiredAccess = "numeric_payload";
  request.preparedInput = manualResearchProtocol.prepare(request);
  assert.throws(() => parse(request, { acquire: [identity] }), /not bound.*full-text Data Contract/);
});

test("compact Data acquisition is not retroactively interpreted by an unbound or wrong-stage request", () => {
  const { request } = fixture(); delete request.dataDerivationAssessmentPolicy;
  assert.equal(parse(request, { acquire: [identity] }), null);
  for (const stageId of ["data_need_check", "data_contract"]) {
    const { request: changed } = fixture({ stageId });
    assert.equal(changed.preparedInput!.responseTemplate.alternativeAcquisition, undefined);
    assert.equal(parse(changed, { acquire: [identity] }), null);
  }
  for (const stageId of ["data_intake_validation", "derivation_execution"]) {
    const { request: changed } = fixture(); changed.stageId = stageId;
    assert.equal(parse(changed, { acquire: [identity] }), null, "A mismatched stage cannot reuse the previous Data Acquisition template's compact tool branch.");
  }
});

function active(state: V4Session) { const attempt = state.attempts.find(item => item.id === state.activeAttemptId); assert(attempt?.preparedInput, state.repairIssues.join("; ")); return attempt; }
function requestFor(state: V4Session): V4ProviderRequest {
  const attempt = active(state);
  return { ...state, sessionId: state.id, attemptId: attempt.id, kind: attempt.kind, modelId: attempt.modelId,
    inputFingerprint: attempt.inputFingerprint, subject: attempt.subject, preparedInput: attempt.preparedInput,
    workspaceRetrievalBudget: attempt.workspaceRetrievalBudget,
    requiredArtifactKinds: stageContract(state.stageId).requiredArtifactKinds, signal: new AbortController().signal };
}

test("real controller compact acquire keeps policy across failed-tool follow-up and consumes the same original allowances", async t => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "v4-native-data-tools-"));
  let providerCalls = 0, counter = 0;
  const controller = new V4Controller({ store: new V4SessionStore(path.join(temporary, "sessions")), stageProtocols: [manualResearchProtocol],
    provider: { mode: "simulation", complete: async () => { providerCalls++; throw new Error("No provider is allowed in this fixture."); } } });
  t.after(async () => { controller.dispose(); assert.equal(providerCalls, 0); assert.equal(path.dirname(temporary), path.resolve(os.tmpdir()));
    assert.match(path.basename(temporary), /^v4-native-data-tools-/); await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  const step = (state: V4Session, used = 0) => controller.command(state.id, { requestId: `step-${++counter}`, action: "continue" }, { workspaceRetrievalBudget: workspaceRetrievalBudget(used) });
  const submit = (state: V4Session, body: unknown) => {
    const attempt = active(state); return controller.submitManual(state.id, { requestId: `answer-${++counter}`, attemptId: attempt.id,
      inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput!.promptSha256, response: JSON.stringify(body) });
  };
  let state = await controller.create({ stageProtocolId: manualResearchProtocol.id, manualProvider: model,
    literatureAssessmentPolicy: LITERATURE_ASSESSMENT_BINDING, dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING,
    seed: await buildSourcePackage({ files: [{ fileName: "synthetic.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(PROVIDED_SOURCE_TEST_TEXT).toString("base64") }] }) });
  state = await step(state);
  for (const stageId of ["source_resolution_digest", "source_formula_ledger"]) {
    state = await step(state); const request = requestFor(state);
    state = await submit(state, providedSourceTestResult(request, manualSourceContext(request)));
    assert.equal(state.stages[stageId].status, "accepted", state.repairIssues.join("; "));
  }
  state = await controller.appendEvidence(state.id, { requestId: "synthetic-method", inputFingerprint: fingerprintForSession(state), content: prepareExternalEvidence({
    category: "literature_document", title: "Synthetic method, not an actual paper", observedAt: "2026-01-01T00:00:00Z", fileName: "method.txt", mediaType: "text/plain",
    accessLevel: "full_text", contentBase64: Buffer.from("Synthetic exact source method, not real novelty evidence.").toString("base64") }) });
  // Current contracts select an explicitly available identity; this synthetic metadata does not supply or read the requested full text.
  state = await controller.appendEvidence(state.id, { requestId: "synthetic-acquisition-identity", inputFingerprint: fingerprintForSession(state), content: prepareExternalEvidence({
    category: "literature_document", title: "Synthetic acquisition identity only", sourceUrl, observedAt: "2026-01-01T00:00:00Z", fileName: "identity.txt", mediaType: "text/plain",
    accessLevel: "metadata", contentBase64: Buffer.from("Synthetic paper identity only; the complete text remains unavailable.").toString("base64") }) });
  state = await step(state); state = await submit(state, { read: "all", summary: "Synthetic supplied-only literature assessment." });
  assert.equal(state.stages.literature_survey.status, "accepted", state.repairIssues.join("; "));
  for (const stageId of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract", "data_need_check", "data_contract"]) {
    state = await step(state); const result = science(requestFor(state));
    state = await submit(state, stageId.startsWith("data_") ? { action: "advance", read: "all", reason: "Synthetic current-stage scientific answer.", ...result.artifacts[0].content } : result);
    assert.equal(state.stages[stageId].status, "accepted", state.repairIssues.join("; "));
  }
  state = await controller.appendEvidence(state.id, { requestId: "synthetic-full-text-permission", inputFingerprint: fingerprintForSession(state), content: workspaceFullTextPolicyRecord(true) }, true);
  const upstream = structuredClone(state.artifacts), beforeRequests = state.totalRequests;
  state = await step(state, 3);
  assert.equal(active(state).preparedInput!.responseTemplate.templateKind, DATA_DERIVATION_ASSESSMENT_TEMPLATE_KIND);
  state = await submit(state, { acquire: [identity] });
  const pending = state.pendingWorkspaceTool; assert(pending, state.repairIssues.join("; "));
  assert.equal(state.stages.data_auto_acquisition.requests, 1); assert.equal(state.stages.data_auto_acquisition.acceptedArtifactIds.length, 0);
  assert.equal(state.totalRequests, beforeRequests + 1); assert.equal(state.activeAttemptId, null);
  const beforeIds = new Set(state.artifacts.map(item => item.id));
  state = await controller.appendEvidence(state.id, { requestId: "synthetic-failed-tool-receipt", inputFingerprint: fingerprintForSession(state), content: {
    schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding: workspaceToolReceiptBinding(pending, "failed"), error: "Injected unavailable-source fixture; no HTTP request was dispatched by this test." } }, true);
  const receiptArtifactIds = state.artifacts.filter(item => !beforeIds.has(item.id)).map(item => item.id);
  const completion = { attemptId: pending.attemptId, responseSha256: pending.responseSha256, inputFingerprint: fingerprintForSession(state), receiptArtifactIds, outcome: "failed" as const };
  state = await controller.completeWorkspaceTool(state.id, completion);
  assert.deepEqual(await controller.completeWorkspaceTool(state.id, completion), state);
  assert.equal(state.totalRequests, beforeRequests + 1); assert.equal(state.nextCallKind, "artifact_access");
  state = await step(state, 4); const followup = active(state), request = requestFor(state);
  assert.equal(followup.kind, "artifact_access"); assert.equal(followup.preparedInput!.responseTemplate.templateKind, DATA_DERIVATION_ASSESSMENT_TEMPLATE_KIND);
  assert.deepEqual(followup.preparedInput!.responseTemplate.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING);
  assert.deepEqual(state.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING);
  assert.deepEqual(followup.workspaceRetrievalBudget, workspaceRetrievalBudget(4));
  assert.equal(followup.preparedInput!.responseTemplate.alternativeAcquisition, undefined);
  assert.ok(receiptArtifactIds.every(id => followup.preparedInput!.readArtifactIds.includes(id)));
  const body = { action: "advance", read: "all", reason: "The explicit synthetic acquisition is unavailable; no source reading or usability is claimed.",
    summary: "Unavailable synthetic external text.", acquisitions: [{ dataNeedId: "INPUT-FULL-TEXT", status: "unavailable", accessLevel: "none", evidenceArtifactIds: [], reason: "Retained failed test receipt; no source was supplied." }],
    limitations: ["Acquisition failure does not disprove a scientific premise."], scopeChanges: [] };
  assert.deepEqual(manualResearchProtocol.validate(decodeManualResearchResponse(JSON.stringify(body), request), request), []);
  state = await submit(state, body);
  assert.equal(state.stages.data_auto_acquisition.status, "accepted", state.repairIssues.join("; "));
  assert.equal(state.stageId, "data_intake_validation"); assert.equal(state.stages.data_auto_acquisition.requests, 2);
  assert.equal(state.stages.data_auto_acquisition.calls.author, 1); assert.equal(state.stages.data_auto_acquisition.calls.artifact_access, 1);
  assert.equal(state.stages.data_auto_acquisition.calls.format_repair, 0); assert.equal(state.totalRequests, beforeRequests + 2);
  assert.deepEqual(state.artifacts.slice(0, upstream.length), upstream); assert.equal(state.terminal, null);
});
