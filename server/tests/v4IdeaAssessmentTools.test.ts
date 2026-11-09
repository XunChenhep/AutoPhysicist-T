/** Synthetic parser tests only; no HTTP, provider dispatch, session mutation or scientific conclusions. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import { prepareIdeaAssessment } from "../src/v4/ideaAssessmentProtocol.js";
import { contributionEvidencePolicyRecord } from "../src/v4/contributionEvidencePolicy.js";
import { parseWorkspaceToolRequest, workspaceToolResponseGuide, WORKSPACE_TOOL_REQUEST_SCHEMA } from "../src/v4/workspaceToolRequests.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";

type Json = Record<string, unknown>;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const arxiv = "2512.06044v3", doi = "10.1103/physrevd.104.054005";
function fixture(legacy = false): V4ProviderRequest {
  const permission = contributionEvidencePolicyRecord(true, legacy);
  const artifacts: V4Artifact[] = [
    { id: "source", kind: "source_seed", stageId: "reference_intake", author: "user_seed", sha256: "a".repeat(64), content: { text: "Synthetic source, not research." } },
    { id: "idea_generation:idea_board", kind: "idea_board", stageId: "idea_generation", author: "externally_supplied", sha256: "b".repeat(64),
      content: { candidates: Array.from({ length: 5 }, (_, index) => ({ id: `I${index + 1}`, title: `Synthetic proposal ${index + 1}` })) } },
    { id: "permission", kind: "external_evidence", stageId: "novelty_context_check", author: "local_mechanical", sha256: sha(JSON.stringify(permission)),
      content: { admission: "engine_observed", record: permission } },
  ];
  const request: V4ProviderRequest = { sessionId: "synthetic", attemptId: "attempt-test", stageProtocolId: "manual-research-v1",
    stageId: "novelty_context_check", kind: "author", modelId: "synthetic", ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING },
    inputFingerprint: "c".repeat(64), subject: { kind: "candidate_board", artifactId: "idea_generation:idea_board" }, artifacts,
    requiredArtifactKinds: ["novelty_context_check"], repairIssues: [], remainingReadingBudget: { requests: 8, artifactAccess: 2 },
    workspaceRetrievalBudget: { limit: 4, used: 1, remaining: 3 }, signal: new AbortController().signal,
    manualProvider: { modelId: "synthetic", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 } };
  const guide = workspaceToolResponseGuide(request, artifacts.map(item => item.id)); assert(guide);
  request.preparedInput = { protocolId: "manual-research-v1", protocolSha256: "d".repeat(64), prompt: "Synthetic frozen request.", promptSha256: "e".repeat(64),
    inputBytes: 25, inputTokenUpperBound: 25, ...request.manualProvider!, estimateKind: "utf8_byte_upper_bound", sourceReceipts: [],
    readArtifactIds: artifacts.map(item => item.id), responseTemplate: {
      templateKind: "idea_assessment_slots_v1", ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING },
      workspaceToolCapability: guide.capability, workspaceToolCapabilities: guide.capabilities,
      alternativeSearch: { search: [{ provider: "inspire", query: "exact query" }] }, alternativeAcquisition: { acquire: [arxiv] },
    } };
  return request;
}
function parse(body: unknown, request = fixture()) { return parseWorkspaceToolRequest(typeof body === "string" ? body : JSON.stringify(body), request); }

test("compact NCC search binds exact frozen capability and untouched queries to one operational batch", () => {
  const request = fixture(), before = JSON.stringify(request), raw = JSON.stringify({ search: ["  exact broad query  ", { provider: "arxiv", query: 'ti:"exact title"', maxResults: 2 }] });
  const pending = parse(raw, request); assert(pending);
  assert.equal(pending.tool, "literature_search"); assert.equal(pending.attemptId, request.attemptId);
  assert.equal(pending.inputFingerprint, request.inputFingerprint); assert.equal(pending.policyArtifactId, "permission");
  assert.equal(pending.policySha256, request.artifacts[2].sha256); assert.equal(pending.responseSha256, sha(raw));
  assert.deepEqual(pending.queries, [{ id: "Q1", provider: "inspire", query: "  exact broad query  " }, { id: "Q2", provider: "arxiv", query: 'ti:"exact title"', maxResults: 2 }]);
  assert.equal(JSON.stringify(request), before);
});
test("actual native NCC preparation exposes directly readable alternatives accepted by the same tool parser", () => {
  const request = fixture(), prepared = prepareIdeaAssessment(request, request.artifacts);
  request.preparedInput = { ...request.preparedInput!, ...prepared, inputBytes: Buffer.byteLength(prepared.prompt),
    inputTokenUpperBound: Buffer.byteLength(prepared.prompt), promptSha256: sha(prepared.prompt) };
  assert(prepared.responseTemplate.alternativeSearch); assert(prepared.responseTemplate.alternativeAcquisition);
  assert.equal(parse({ search: [{ provider: "inspire", query: "exact synthetic query" }] }, request)!.tool, "literature_search");
  assert.equal(parse({ acquire: [arxiv, doi] }, request)!.tool, "arxiv_full_text");
  const limited = prepareIdeaAssessment(request, request.artifacts, { status: "limited", reason: "Synthetic unavailable complete reading context." });
  request.preparedInput = { ...request.preparedInput!, ...limited };
  assert.equal(limited.responseTemplate.alternativeAcquisition, undefined);
  assert.throws(() => parse({ acquire: [arxiv] }, request), /No matching bounded current-stage tool/);
});
test("compact NCC acquisition binds known canonical arXiv and permitted DOI without changing either identity", () => {
  const request = fixture(), before = JSON.stringify(request), pending = parse({ acquire: [arxiv, doi] }, request); assert(pending);
  assert.equal(pending.tool, "arxiv_full_text");
  assert.deepEqual(pending.queries, [{ id: "A1", provider: "arxiv", query: arxiv }, { id: "A2", provider: "inspire", query: doi }]);
  assert.equal(JSON.stringify(request), before);
});
test("canonical NCC envelopes remain valid and compact science is not a tool", () => {
  const request = fixture(), capability = request.preparedInput!.responseTemplate.workspaceToolCapability as Json;
  const canonical = { schemaVersion: WORKSPACE_TOOL_REQUEST_SCHEMA, stageId: request.stageId, inputFingerprint: request.inputFingerprint,
    policyArtifactId: capability.policyArtifactId, policySha256: capability.policySha256, tool: "literature_search", queries: [{ id: "kept-id", provider: "inspire", query: "exact search" }] };
  assert.deepEqual(parse(canonical, request)!.queries, canonical.queries);
  assert.equal(parse({ action: "advance", read: "all", reason: "Synthetic limitation only.", assessments: [] }, request), null);
});
test("historical requests and other stages do not acquire a compact NCC tool bridge", () => {
  for (const alter of [
    (r: V4ProviderRequest) => { delete r.ideaAssessmentPolicy; },
    (r: V4ProviderRequest) => { r.stageId = "idea_generation"; },
    (r: V4ProviderRequest) => { r.stageId = "evidence_synthesis"; },
    (r: V4ProviderRequest) => { r.preparedInput!.responseTemplate.templateKind = "legacy"; },
  ]) {
    const request = fixture(); alter(request);
    assert.equal(parse({ search: ["x"] }, request), null); assert.equal(parse({ acquire: [arxiv] }, request), null);
  }
});
test("NCC tools require the exact policy, offered alternative and supplied engine capability", () => {
  const cases: Array<(r: V4ProviderRequest) => void> = [
    r => { r.preparedInput!.responseTemplate.ideaAssessmentPolicy = { version: "wrong", sha256: "a".repeat(64) }; },
    r => { delete r.preparedInput!.responseTemplate.alternativeAcquisition; },
    r => { delete r.preparedInput!.responseTemplate.workspaceToolCapabilities; },
    r => { r.artifacts[2].content.admission = "operator_supplied"; },
    r => { r.artifacts[2].content.record = contributionEvidencePolicyRecord(false); },
    r => { r.artifacts[2].sha256 = "f".repeat(64); },
    r => { r.preparedInput!.readArtifactIds = r.preparedInput!.readArtifactIds.filter(id => id !== "permission"); },
    r => { r.preparedInput!.readArtifactIds = r.preparedInput!.readArtifactIds.filter(id => id !== "idea_generation:idea_board"); },
  ];
  for (const change of cases) { const request = fixture(); change(request); assert.throws(() => parse({ acquire: [arxiv] }, request)); }
  const request = fixture(); delete request.preparedInput!.responseTemplate.alternativeSearch;
  assert.throws(() => parse({ search: ["x"] }, request), /No matching bounded current-stage tool/);
});
test("compact NCC preserves task and post-current reading limits without minting follow-up slots", () => {
  for (const alter of [
    (r: V4ProviderRequest) => { r.workspaceRetrievalBudget = { limit: 4, used: 4, remaining: 0 }; },
    (r: V4ProviderRequest) => { r.remainingReadingBudget = { requests: 1, artifactAccess: 2 }; },
    (r: V4ProviderRequest) => { r.remainingReadingBudget = { requests: 5, artifactAccess: 0 }; },
    (r: V4ProviderRequest) => { r.kind = "artifact_access"; r.remainingReadingBudget = { requests: 5, artifactAccess: 1 }; },
  ]) {
    const request = fixture(); alter(request); const before = JSON.stringify(request);
    assert.throws(() => parse({ search: ["x"] }, request), /No matching bounded current-stage tool/);
    assert.throws(() => parse({ acquire: [arxiv] }, request), /No matching bounded current-stage tool/);
    assert.equal(JSON.stringify(request), before);
  }
});
test("a historical arXiv-only contribution capability is never promoted to DOI permission", () => {
  const request = fixture(true);
  assert.equal(parse({ acquire: [arxiv] }, request)!.queries[0].provider, "arxiv");
  assert.throws(() => parse({ acquire: [doi] }, request));
});
test("compact NCC JSON fences retain exact raw-response identity", () => {
  const raw = `\uFEFF\n\x60\x60\x60json\n${JSON.stringify({ acquire: [arxiv] })}\n\x60\x60\x60`;
  assert.equal(parse(raw)!.responseSha256, sha(raw));
});
for (const body of [
  { search: [] }, { search: ["one", "two", "three"] }, { search: ["x"], acquire: [arxiv] }, { search: ["x"], read: "all" },
  { search: [{ provider: "inspire", query: "x", upstreamRoute: "back" }] }, { search: [{ provider: "other", query: "x" }] },
  { search: [{ provider: "arxiv", query: "x", maxResults: 11 }] }, { search: [{ provider: "arxiv", query: "x".repeat(4097) }] },
  { acquire: [] }, { acquire: Array.from({ length: 7 }, (_, index) => `2501.0000${index}v1`) }, { acquire: [arxiv], action: "advance" },
  { acquire: [{ provider: "arxiv", query: arxiv }] }, { acquire: [arxiv, arxiv.replace("v3", "v2")] }, { acquire: [doi, doi] },
  { acquire: [`https://arxiv.org/abs/${arxiv}`] }, { acquire: [` arxiv:${arxiv} `] }, { acquire: [doi.toUpperCase()] },
  { acquire: ["10.1103/physrevd.104.054005?token=secret"] }, { acquire: ["not a source identity"] },
]) test(`invalid compact NCC tool is rejected as one plan, not partially dispatched: ${JSON.stringify(body).slice(0, 140)}`, () => {
  const request = fixture(), before = JSON.stringify(request);
  assert.throws(() => parse(body, request)); assert.equal(JSON.stringify(request), before);
});
test("duplicate-key or unfinished compact JSON cannot become a tool request", () => {
  for (const raw of ['{"search":["first"],"search":["second"]}', '{"acquire":["2512.06044v3"]', '{"search":[{"provider":"arxiv","provider":"inspire","query":"x"}]}'])
    assert.throws(() => parse(raw));
});
