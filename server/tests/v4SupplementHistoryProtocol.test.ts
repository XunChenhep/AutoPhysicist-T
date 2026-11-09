/** Synthetic, in-memory protocol checks only. No scientific author, provider or network runs. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4_STAGE_IDS } from "../src/v4/contract.js";
import { buildForkedSession } from "../src/v4/forkedCheckpoint.js";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { V4OperatorActionRequired } from "../src/v4/manualResearchPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { buildSupplementHistoryArtifacts, SUPPLEMENT_HISTORY_RECORD_KIND } from "../src/v4/supplementHistory.js";
import { materializeSupplementHistoryHold, supplementHistoryGuide, validateSupplementHistoryResponses,
  type SupplementHistoryResponse } from "../src/v4/supplementHistoryProtocol.js";
import { researchFixtureArtifact as artifact, researchFixtureInitialArtifacts, researchFixtureRequest, providedResearchTestResult } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
async function fixture(stageId = "data_need_check") {
  const controller = new V4Controller({ store: { rootPath: "synthetic-history-protocol", create: async () => {}, read: async () => null, commit: async () => {} },
    stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => { throw new Error("No dispatch permitted."); } } });
  const base = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING, manualProvider: fixedManualProvider("synthetic-history-protocol") });
  controller.dispose();
  const artifacts = researchFixtureInitialArtifacts();
  artifacts.splice(1, 0, artifact("reference_intake", { summary: "Synthetic source intake." }));
  for (const stage of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    artifacts.push(...result.artifacts.map(item => artifact(item.kind, item.content, stage)));
  }
  const originals = [
    artifact("full_text_reading_note", { status: "read_with_limitations", resolvedId: "0812.0792v2", judgment: "Applicability remains insufficient.",
      "a/b~c": "Exact escaped locator.", flags: [false, null, 7] }, "data_intake_validation", "old:reading"),
    artifact("evidence_synthesis", { status: "blocked", reason: "The historical evidence does not establish the retained contribution." }, "evidence_synthesis", "old:adverse"),
  ];
  const source: V4Session = { ...base, revision: 1, stageId: "data_need_check", status: "paused", forwardOperatorPaused: true, artifacts: [...artifacts, ...originals] };
  for (const prior of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf("data_need_check"))) {
    source.stages[prior].status = "accepted";
    source.stages[prior].acceptedArtifactIds = artifacts.filter(item => item.stageId === prior).map(item => item.id);
  }
  const child = buildForkedSession(source, { expectedRevision: source.revision, requestId: "synthetic-fork", fromStageId: "research_target_contract" }, source.lastObservedAt);
  const history = buildSupplementHistoryArtifacts(child, { expectedRevision: child.revision, requestId: "synthetic-history", sourceSessionId: source.id,
    sourceRevision: source.revision, sourceSnapshotSha256: sha(JSON.stringify(source)), artifactIds: originals.map(item => item.id) }, [source]);
  const request: V4ProviderRequest = { ...researchFixtureRequest(stageId, [...child.artifacts, ...history]), sessionId: child.id };
  const ids = request.artifacts.map(item => item.id), guide = supplementHistoryGuide(request, ids)!;
  request.preparedInput = { protocolId: manualResearchProtocol.id, protocolSha256: manualResearchProtocol.definitionSha256,
    prompt: "Synthetic supplied complete artifacts.", promptSha256: sha("Synthetic supplied complete artifacts."), inputBytes: 38,
    inputTokenUpperBound: 38, contextTokens: 100000, maxOutputTokens: 10000, safetyTokens: 1000, estimateKind: "utf8_byte_upper_bound",
    readArtifactIds: ids, sourceReceipts: [], responseTemplate: { supplementHistory: guide } };
  const records = history.filter(item => item.kind === SUPPLEMENT_HISTORY_RECORD_KIND);
  const responses: SupplementHistoryResponse[] = [
    { artifactId: records[0].id, readState: "read", jsonPointer: "/content/resolvedId", quote: "0812.0792v2", assessment: "The exact identity is established; the recorded applicability limitation remains unresolved." },
    { artifactId: records[1].id, readState: "read", jsonPointer: "/content/reason", quote: "does not establish the retained contribution", assessment: "I retain the adverse contribution assessment; locating the record does not reverse it." },
  ];
  const hold = () => ({ action: "hold_history_reading", read: ids.filter(id => id !== records[1].id), reason: "The second critical historical record remains unread.",
    historyResponses: [responses[0], { artifactId: records[1].id, readState: "unread", jsonPointer: "", quote: "", assessment: "I have not yet read this historical assessment." }] });
  return { request, ids, guide, records, responses, hold };
}

test("formal history enables exact responses only at Data Need and Data Contract; adverse science remains authored", async () => {
  for (const stage of ["data_need_check", "data_contract"]) {
    const f = await fixture(stage), before = structuredClone(f.responses);
    assert.deepEqual(validateSupplementHistoryResponses({ action: "close_evidence_insufficient", historyResponses: f.responses }, f.request, f.ids), before);
    assert.deepEqual(f.responses, before);
    assert.equal(f.guide.directory.items[0].currentReadingGranted, false);
    assert.equal(f.guide.directory.items[0].currentPrimaryResourceAdmissionGranted, false);
  }
  const f = await fixture(); delete f.request.preparedInput;
  f.request.stageId = "derivation_plan";
  assert.equal(supplementHistoryGuide(f.request, f.ids), undefined);
});

test("saved prepared inputs without the marker and ordinary attachments never acquire the history capability", async () => {
  const f = await fixture(); delete f.request.preparedInput!.responseTemplate.supplementHistory;
  assert.equal(supplementHistoryGuide(f.request, f.ids), undefined);
  assert.deepEqual(validateSupplementHistoryResponses({ action: "advance" }, f.request, f.ids), []);
  assert.throws(() => validateSupplementHistoryResponses({ action: "advance", historyResponses: f.responses }, f.request, f.ids), /exact prepared request/);
  assert.throws(() => materializeSupplementHistoryHold(JSON.stringify(f.hold()), f.request), /manifest/);
  delete f.request.preparedInput;
  f.request.artifacts = researchFixtureInitialArtifacts();
  assert.equal(supplementHistoryGuide(f.request, f.request.artifacts.map(item => item.id)), undefined);
});

test("binding detects changed directory hashes, selections, original bytes and wrong prepared stages", async () => {
  for (const change of [
    (r: V4ProviderRequest) => { (r.preparedInput!.responseTemplate.supplementHistory as Record<string, unknown>).directorySha256 = "0".repeat(64); },
    (r: V4ProviderRequest) => { (r.preparedInput!.responseTemplate.supplementHistory as Record<string, unknown>).selectedArtifactIds = []; },
    (r: V4ProviderRequest) => { r.artifacts.find(item => item.kind === SUPPLEMENT_HISTORY_RECORD_KIND)!.content.originalArtifactJson += " "; },
    (r: V4ProviderRequest) => { r.stageId = "derivation_plan"; },
  ]) {
    const f = await fixture(); change(f.request);
    assert.throws(() => validateSupplementHistoryResponses({ action: "advance", historyResponses: f.responses }, f.request, f.ids), /Supplement history/);
  }
});

test("preparation cannot hide an omitted critical record by shrinking its selected set", async () => {
  const f = await fixture(); delete f.request.preparedInput;
  assert.throws(() => supplementHistoryGuide(f.request, f.ids.filter(id => id !== f.records[1].id)), V4OperatorActionRequired);
  assert.throws(() => supplementHistoryGuide(f.request, []), V4OperatorActionRequired);
});

test("every selected critical record needs one exact response, not a duplicate, missing, foreign or empty assessment", async () => {
  const f = await fixture();
  for (const responses of [undefined, f.responses.slice(0, 1), [f.responses[0], f.responses[0]],
    [{ ...f.responses[0], artifactId: "foreign" }, f.responses[1]], [{ ...f.responses[0], assessment: " " }, f.responses[1]],
    [{ ...f.responses[0], invented: true }, f.responses[1]]])
    assert.throws(() => validateSupplementHistoryResponses({ action: "advance", historyResponses: responses }, f.request, f.ids), /Supplement history/);
});

test("read citations require real pointers, short exact quotes and current declared reads", async () => {
  const f = await fixture();
  for (const change of [{ jsonPointer: "/content/missing" }, { jsonPointer: "/content" }, { jsonPointer: "/id", quote: "old:reading" },
    { jsonPointer: "/sha256", quote: "a" }, { jsonPointer: "/content/~2" },
    { jsonPointer: "/content/flags/01" }, { quote: "wrong version v3" }, { quote: "" }, { quote: "x".repeat(1025) }])
    assert.throws(() => validateSupplementHistoryResponses({ action: "advance", historyResponses: [{ ...f.responses[0], ...change }, f.responses[1]] }, f.request, f.ids), /Supplement history/);
  assert.throws(() => validateSupplementHistoryResponses({ action: "advance", historyResponses: f.responses }, f.request, f.ids.filter(id => id !== f.responses[0].artifactId)), /declared reads/);
  for (const [jsonPointer, quote] of [["/content/a~1b~0c", "Exact escaped locator."], ["/content/flags/0", "false"], ["/content/flags/1", "null"], ["/content/flags/2", "7"]])
    assert.equal(validateSupplementHistoryResponses({ action: "retry_current", historyResponses: [{ ...f.responses[0], jsonPointer, quote }, f.responses[1]] }, f.request, f.ids).length, 2);
});

test("unread and partial history cannot close, advance or start an ordinary scientific retry", async () => {
  const f = await fixture();
  for (const readState of ["unread", "partial"]) for (const action of ["advance", "retry_current", "close_evidence_insufficient", "close_invalid_premise"]) {
    const body = f.hold(); body.action = action; body.historyResponses[1].readState = readState;
    assert.throws(() => validateSupplementHistoryResponses(body, f.request, body.read), /hold_history_reading/);
  }
  const body = f.hold();
  assert.throws(() => validateSupplementHistoryResponses(body, f.request, f.ids), /complete-read declaration/);
});

test("standalone hold preserves complete raw-response binding and honest reading without a scientific result", async () => {
  const f = await fixture(), body = f.hold();
  const selected = f.request.artifacts.filter(item => body.read.includes(item.id));
  body.read = selected.map(item => `A${f.request.artifacts.findIndex(candidate => candidate.id === item.id) + 1}`);
  const raw = JSON.stringify(body), note = materializeSupplementHistoryHold(raw, f.request)!;
  assert.equal(note.content.rawResponseSha256, sha(raw));
  assert.deepEqual(note.content.readingBinding, { attemptId: f.request.attemptId, inputFingerprint: f.request.inputFingerprint });
  assert.equal(note.content.directorySha256, f.guide.directorySha256);
  assert.deepEqual(note.content.historyResponses, body.historyResponses);
  assert.equal(note.content.scientificAcceptance, false); assert.equal(note.content.fullTextReading, false);
  assert.equal(note.content.artifacts, undefined); assert.equal(note.content.decision, undefined);
  assert.equal(materializeSupplementHistoryHold(JSON.stringify({ action: "advance" }), f.request), null);
});

test("hold rejects foreign fields, forged reads, all-read conflicts, non-hold state and missing subject", async () => {
  const f = await fixture();
  for (const patch of [{ evidence: [] }, { status: "blocked" }, { onExhaustion: "evidence_insufficient" }, { read: "all" }, { read: [] },
    { read: ["foreign"] }, { read: [f.records[0].id] }, { reason: " " }, { historyResponses: f.responses, read: f.ids }])
    assert.throws(() => materializeSupplementHistoryHold(JSON.stringify({ ...f.hold(), ...patch }), f.request));
  const body = f.hold(); body.historyResponses[1].readState = "partial";
  assert(materializeSupplementHistoryHold(JSON.stringify(body), f.request));
  body.historyResponses[1].quote = "I have read this";
  assert.throws(() => materializeSupplementHistoryHold(JSON.stringify(body), f.request), /reading citation/);
});

function actualPreparation(request: V4ProviderRequest): V4ProviderRequest {
  const prepared = { ...request, dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING,
    manualProvider: fixedManualProvider(request.modelId) };
  delete prepared.preparedInput;
  prepared.preparedInput = manualResearchProtocol.prepare(prepared);
  return prepared;
}

test("formal history follows real Data Need and Data Contract preparation, native decoding and scientific validation", async () => {
  const f = await fixture(), originals = structuredClone(f.request.artifacts);
  let request = actualPreparation(f.request);
  for (const stageId of ["data_need_check", "data_contract"]) {
    if (request.stageId !== stageId) request = actualPreparation(researchFixtureRequest(stageId, request.artifacts));
    const science = providedResearchTestResult(request).artifacts[0].content;
    const body = { ...science, action: "advance", read: "all", reason: "Synthetic current assessment preserves all historical adverse limitations.", historyResponses: f.responses };
    const decoded = decodeManualResearchResponse(JSON.stringify(body), request);
    assert.deepEqual(manualResearchProtocol.validate(decoded, request), []);
    assert.deepEqual(decoded.artifacts[0].content.dataDerivationAssessment.historyResponses, f.responses);
    assert.deepEqual(request.artifacts.slice(0, originals.length), originals);
    const frozenGuide = structuredClone(request.preparedInput!.responseTemplate.supplementHistory);
    request.artifacts.push(...decoded.artifacts.map(item => artifact(item.kind, item.content, stageId)));
    assert.deepEqual(supplementHistoryGuide(request, request.preparedInput!.readArtifactIds), frozenGuide,
      "Appending an accepted stage output cannot change the prior prepared history directory.");
  }
});

test("formal history preserves a genuinely adverse native answer after reading and keeps normal scientific checks", async () => {
  const f = await fixture(), request = actualPreparation(f.request), science = providedResearchTestResult(request).artifacts[0].content;
  const body = { ...science, status: "blocked", action: "close_evidence_insufficient", read: "all", boundaryComplete: true,
    evidence: request.preparedInput!.readArtifactIds, reason: "Synthetic completed boundary assessment retains the historical unresolved applicability and insufficient contribution.", historyResponses: f.responses };
  const decoded = decodeManualResearchResponse(JSON.stringify(body), request);
  assert.deepEqual(manualResearchProtocol.validate(decoded, request), []);
  assert.equal(decoded.disposition, "close_evidence_insufficient"); assert.equal(decoded.artifacts[0].content.status, "blocked");
  assert.equal(decoded.decision.summary, body.reason);
  assert.throws(() => decodeManualResearchResponse(JSON.stringify({ ...body, historyResponses: undefined }), request), /historyResponses/);
  const malformed = decodeManualResearchResponse(JSON.stringify({ ...body, action: "advance", boundaryComplete: undefined }), request);
  assert(manualResearchProtocol.validate(malformed, request).some(issue => /Nonpass scientific status/.test(issue)),
    "Historical response coverage must never let a blocked scientific status advance.");
  assert.throws(() => decodeManualResearchResponse(JSON.stringify(providedResearchTestResult(request)), request), /legacy envelope cannot bypass/);
});

test("a history-enabled format patch must explicitly renew current reading and per-record responses", async () => {
  const f = await fixture(), request = actualPreparation(f.request), science = providedResearchTestResult(request).artifacts[0].content;
  const original: Record<string, unknown> = { ...science, action: "advance", read: "all", reason: "Synthetic preserved assessment.", historyResponses: f.responses };
  delete original.summary;
  const raw = JSON.stringify(original);
  assert.throws(() => decodeManualResearchResponse(raw, request), /summary/);
  const correction: V4ProviderRequest = { ...request, kind: "format_repair", attemptId: "synthetic-history-format-correction", repairIssues: ["summary is required"],
    responseCorrection: { sourceAttemptId: request.attemptId, sourcePromptSha256: request.preparedInput!.promptSha256,
      sourceInputBytes: request.preparedInput!.inputBytes, sourceResponse: raw, sourceResponseSha256: sha(raw), inputFingerprint: request.inputFingerprint,
      stageId: request.stageId, modelId: request.modelId, repairIssuesSha256: "a".repeat(64), authoritySha256: "b".repeat(64), providerSha256: "c".repeat(64) } };
  correction.preparedInput = manualResearchProtocol.prepare(correction);
  assert.throws(() => decodeManualResearchResponse(JSON.stringify({ patch: { summary: science.summary } }), correction), /read|history/i);
  assert.throws(() => decodeManualResearchResponse(JSON.stringify({ patch: { read: "all", summary: science.summary } }), correction), /history/i);
  assert.throws(() => decodeManualResearchResponse(JSON.stringify({ patch: { read: "all", summary: science.summary,
    historyResponses: { "0": f.responses[0], "1": f.responses[1] } } }), correction), /history/i);
  const decoded = decodeManualResearchResponse(JSON.stringify({ patch: { read: "all", historyResponses: f.responses, summary: science.summary } }), correction);
  assert.deepEqual(manualResearchProtocol.validate(decoded, correction), []);
});
