/** Synthetic prompt/parser fixtures only: no controller, store, HTTP, provider dispatch or scientific conclusion.
 * Covers the creation-bound Novelty Context Check full-text cap (contextEconomyPolicy.noveltyFullTextMaxQueries = 2):
 * bound sessions offer/parse at most two identities at NCC, unbound (historical) sessions keep six everywhere,
 * Data Auto Acquisition keeps six under the binding, and the shared fullTextQueries default stays six for historical receipts. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { CONTEXT_ECONOMY_BINDING, CONTEXT_ECONOMY_POLICY } from "../src/v4/contextEconomyPolicy.js";
import { contributionEvidencePolicyRecord } from "../src/v4/contributionEvidencePolicy.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import { prepareIdeaAssessment } from "../src/v4/ideaAssessmentProtocol.js";
import { retrieveLiveFullText } from "../src/v4/liveFullText.js";
import { fullTextQueries, parseWorkspaceToolRequest, validateWorkspaceToolReceipts, workspaceFullTextPolicyRecord,
  workspaceToolCapability, workspaceToolReceiptBinding, workspaceToolResponseGuide } from "../src/v4/workspaceToolRequests.js";
import { workspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";
import type { V4Artifact, V4CallKind, V4ProviderRequest } from "../src/v4/types.js";

type Capability = { tool?: unknown; maxQueries?: unknown };
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const arxivIds = (count: number) => Array.from({ length: count }, (_, index) => `2501.${String(index + 1).padStart(5, "0")}v1`);
const planFor = (ids: readonly string[]) => ids.map((query, index) => ({ id: `paper-${index + 1}`, provider: "arxiv" as const, query }));
const fullTextOf = (guide: { capabilities?: Capability[]; capability: Capability } | null) =>
  guide?.capabilities?.find(item => item.tool === "arxiv_full_text") ?? (guide?.capability.tool === "arxiv_full_text" ? guide.capability : undefined);
const binding = (bound: boolean) => bound ? { contextEconomyPolicy: { ...CONTEXT_ECONOMY_BINDING } } : {};

/** Fixture copied from v4ReadingBudgetGuidance.test.ts: NCC request whose read contribution policy offers arxiv_full_text. */
function guidanceRequest(bound: boolean, stageId = "novelty_context_check", kind: V4CallKind = "author", requests = 8, artifactAccess = 2): V4ProviderRequest {
  const authority: V4Artifact = { id: "synthetic-authority", kind: stageId === "evidence_synthesis" ? "research_contract_bundle" : "idea_board",
    stageId: stageId === "evidence_synthesis" ? "research_target_contract" : "idea_generation", author: "externally_supplied",
    content: { syntheticOnly: true, description: "Prompt fixture, not an authored scientific authority." }, sha256: "a".repeat(64) };
  const policy: V4Artifact = { id: "synthetic-policy", kind: "external_evidence", stageId, author: "local_mechanical", sha256: "b".repeat(64),
    content: { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed",
      record: stageId === "data_auto_acquisition" ? workspaceFullTextPolicyRecord(true) : contributionEvidencePolicyRecord(true) } };
  return { sessionId: "v4-synthetic-context-economy-full-text", attemptId: "synthetic-attempt", stageId, kind, modelId: "synthetic-only", inputFingerprint: "c".repeat(64),
    subject: { kind: "research_target", artifactId: authority.id }, artifacts: [authority, policy], requiredArtifactKinds: [], repairIssues: [],
    signal: new AbortController().signal, remainingReadingBudget: { requests, artifactAccess }, workspaceRetrievalBudget: workspaceRetrievalBudget(0),
    flowHardeningPolicy: FLOW_HARDENING_BINDING, manualProvider: fixedManualProvider("synthetic-only"), ...binding(bound) };
}
const reads = (req: V4ProviderRequest) => req.artifacts.map(item => item.id);

/** Fixture copied from v4IdeaAssessmentTools.test.ts: compact Idea NCC request with a frozen tool bridge. */
function compactNcc(bound: boolean, legacy = false): V4ProviderRequest {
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
    manualProvider: { modelId: "synthetic", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 }, ...binding(bound) };
  const guide = workspaceToolResponseGuide(request, artifacts.map(item => item.id)); assert(guide);
  request.preparedInput = { protocolId: "manual-research-v1", protocolSha256: "d".repeat(64), prompt: "Synthetic frozen request.", promptSha256: "e".repeat(64),
    inputBytes: 25, inputTokenUpperBound: 25, ...request.manualProvider!, estimateKind: "utf8_byte_upper_bound", sourceReceipts: [],
    readArtifactIds: artifacts.map(item => item.id), responseTemplate: {
      templateKind: "idea_assessment_slots_v1", ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING },
      workspaceToolCapability: guide.capability, workspaceToolCapabilities: guide.capabilities,
      alternativeSearch: { search: [{ provider: "inspire", query: "exact query" }] }, alternativeAcquisition: { acquire: [arxivIds(1)[0]] },
    } };
  return request;
}
const parse = (body: unknown, request: V4ProviderRequest) => parseWorkspaceToolRequest(typeof body === "string" ? body : JSON.stringify(body), request);

/** Fixture copied from v4FullTextToolRequests.test.ts: Data Auto Acquisition with an engine-observed full-text policy and a contract naming `count` papers. */
function daaArtifact(id: string, kind: string, content: Record<string, unknown>): V4Artifact {
  return { id, kind, content, stageId: "data_auto_acquisition", author: "local_mechanical", sha256: sha(JSON.stringify(content)) } as V4Artifact;
}
function daaFixture(bound: boolean, count = 6) {
  const ids = arxivIds(count);
  const policy = daaArtifact("policy", "external_evidence", { admission: "engine_observed", record: workspaceFullTextPolicyRecord(true) });
  const contract = daaArtifact("data_contract:data_contract", "data_contract", { requirements: ids.map((id, index) =>
    ({ dataNeedId: `need-${index + 1}`, requiredAccess: "full_text", sourceIdentity: `https://arxiv.org/abs/${id}` })) });
  const seed = daaArtifact("seed", "source_seed", { sourceScopeSha256: "a".repeat(64) });
  const request = { stageId: "data_auto_acquisition", attemptId: "synthetic-attempt", inputFingerprint: "b".repeat(64), artifacts: [seed, contract, policy], ...binding(bound) } as V4ProviderRequest;
  const readIds = request.artifacts.map(item => item.id), guide = workspaceToolResponseGuide(request, readIds)!;
  request.preparedInput = { readArtifactIds: readIds, responseTemplate: { workspaceToolCapability: guide.capability } } as unknown as V4ProviderRequest["preparedInput"];
  const envelope = { ...guide.requestStructure, queries: planFor(ids) };
  return { request, envelope, guide, ids, readIds };
}

test("the frozen context economy policy caps Novelty Context Check full text at two identities", () => {
  assert.equal(CONTEXT_ECONOMY_POLICY.noveltyFullTextMaxQueries, 2);
  assert.equal(CONTEXT_ECONOMY_BINDING.version, CONTEXT_ECONOMY_POLICY.version);
  assert.equal(CONTEXT_ECONOMY_BINDING.sha256, sha(JSON.stringify(CONTEXT_ECONOMY_POLICY)));
});

test("bound NCC guide offers arxiv_full_text with maxQueries 2 and two-identity wording; the request is not mutated", () => {
  const req = guidanceRequest(true), before = JSON.stringify(req);
  const guide = workspaceToolResponseGuide(req, reads(req)); assert(guide);
  const fullText = fullTextOf(guide); assert(fullText, "The read contribution policy must still offer arxiv_full_text at NCC under the binding.");
  assert.equal(fullText.maxQueries, 2);
  assert.match(guide.instructions, /one through two exact distinct permitted source identities/);
  assert.match(guide.instructions, /The two-identity maximum is an acquisition-envelope limit/);
  assert.doesNotMatch(guide.instructions, /six-identity/);
  assert.doesNotMatch(guide.instructions, /one through six/);
  assert.doesNotMatch(guide.instructions, /maximum six total identities/);
  // Unrelated limits are untouched: the literature_search sibling keeps two queries and the reading arithmetic wording survives.
  assert.equal(guide.capabilities.find(item => item.tool === "literature_search")!.maxQueries, 2);
  assert.match(guide.instructions, /at most 1 additional complete-reading batch/);
  assert.equal(JSON.stringify(req), before);
});

test("historical (unbound) NCC guide keeps maxQueries 6 and the six-identity wording byte for byte", () => {
  const req = guidanceRequest(false), before = JSON.stringify(req);
  const guide = workspaceToolResponseGuide(req, reads(req)); assert(guide);
  assert.equal(fullTextOf(guide)!.maxQueries, 6);
  assert.match(guide.instructions, /one through six exact distinct permitted source identities/);
  assert.match(guide.instructions, /six-identity maximum is an acquisition-envelope limit, not a guarantee of complete reading capacity/);
  assert.doesNotMatch(guide.instructions, /one through two/);
  assert.doesNotMatch(guide.instructions, /two-identity/);
  assert.equal(JSON.stringify(req), before);
  // The v2 DOI sentence is bound to the same cap word in both worlds.
  const bound = workspaceToolResponseGuide(guidanceRequest(true), reads(req))!;
  assert.match(bound.instructions, /maximum two total identities and one retrieval operation/);
  assert.match(guide.instructions, /maximum six total identities and one retrieval operation/);
});

test("workspaceToolCapability applies the explicit Novelty cap only at novelty_context_check and defaults to six", () => {
  const ncc = guidanceRequest(false), ids = reads(ncc);
  assert.equal((workspaceToolCapability("novelty_context_check", ncc.artifacts, ids, "arxiv_full_text", false, 2) as Capability).maxQueries, 2);
  assert.equal((workspaceToolCapability("novelty_context_check", ncc.artifacts, ids, "arxiv_full_text", false) as Capability).maxQueries, 6);
  assert.equal((workspaceToolCapability("novelty_context_check", ncc.artifacts, ids, "arxiv_full_text", false, 6) as Capability).maxQueries, 6);
  // The literature_search sibling ignores the sixth parameter entirely.
  assert.equal((workspaceToolCapability("novelty_context_check", ncc.artifacts, ids, undefined, false, 2) as Capability).maxQueries, 2);
  const daa = daaFixture(false);
  assert.equal((workspaceToolCapability("data_auto_acquisition", daa.request.artifacts, daa.readIds, "arxiv_full_text", false, 2) as Capability).maxQueries, 6);
  // Evidence Synthesis contribution full text is not a Novelty stage; the explicit cap parameter leaves it at six.
  const synthesis = guidanceRequest(false, "evidence_synthesis");
  assert.equal((workspaceToolCapability("evidence_synthesis", synthesis.artifacts, reads(synthesis), "arxiv_full_text", false, 2) as Capability).maxQueries, 6);
});

test("the prepared compact Idea template freezes the bound two-identity capability and guide wording", () => {
  const bound = compactNcc(true), prepared = prepareIdeaAssessment(bound, bound.artifacts);
  const template = prepared.responseTemplate as unknown as { workspaceToolCapabilities?: Capability[]; workspaceToolCapability?: Capability;
    workspaceToolGuide?: { instructions: string }; alternativeAcquisition?: unknown };
  assert(template.alternativeAcquisition, "A bound NCC still offers the compact {acquire:[...]} alternative.");
  assert.equal(template.workspaceToolCapabilities!.find(item => item.tool === "arxiv_full_text")!.maxQueries, 2);
  assert.match(template.workspaceToolGuide!.instructions, /one through two/);
  assert.doesNotMatch(template.workspaceToolGuide!.instructions, /six-identity/);
  assert.match(prepared.prompt, /one through two/);
  assert.doesNotMatch(prepared.prompt, /six-identity/);
  const unbound = compactNcc(false), historical = prepareIdeaAssessment(unbound, unbound.artifacts);
  const historicalTemplate = historical.responseTemplate as unknown as typeof template;
  assert.equal(historicalTemplate.workspaceToolCapabilities!.find(item => item.tool === "arxiv_full_text")!.maxQueries, 6);
  assert.match(historicalTemplate.workspaceToolGuide!.instructions, /one through six/);
  assert.doesNotMatch(historicalTemplate.workspaceToolGuide!.instructions, /one through two/);
});

test("compact {acquire:[...]} at a bound NCC rejects three identities with the two-identity message while two parse", () => {
  const request = compactNcc(true), before = JSON.stringify(request), [one, two, three] = arxivIds(3);
  assert.throws(() => parse({ acquire: [one, two, three] }, request), /one through two exact identities/);
  const pending = parse({ acquire: [one, two] }, request); assert(pending);
  assert.equal(pending.tool, "arxiv_full_text"); assert.equal(pending.stageId, "novelty_context_check");
  assert.deepEqual(pending.queries, [{ id: "A1", provider: "arxiv", query: one }, { id: "A2", provider: "arxiv", query: two }]);
  assert.deepEqual(parse({ acquire: [one] }, request)!.queries, [{ id: "A1", provider: "arxiv", query: one }]);
  assert.throws(() => parse({ acquire: [] }, request), /one through two exact identities/);
  // Duplicate base papers and the search sibling are unchanged by the cap.
  assert.throws(() => parse({ acquire: [one, one.replace("v1", "v2")] }, request));
  assert.equal(parse({ search: ["exact synthetic query"] }, request)!.tool, "literature_search");
  assert.equal(JSON.stringify(request), before);
});

test("compact {acquire:[...]} at a historical NCC still accepts up to six identities and names six in its rejection", () => {
  const request = compactNcc(false), ids = arxivIds(7);
  assert.equal(parse({ acquire: ids.slice(0, 3) }, request)!.queries.length, 3);
  assert.equal(parse({ acquire: ids.slice(0, 6) }, request)!.queries.length, 6);
  assert.throws(() => parse({ acquire: ids }, request), /one through six exact identities/);
  assert.throws(() => parse({ acquire: ids }, request), error => !/one through two/.test(String(error)));
});

test("the cap is derived from the same request on both sides: a binding attached or removed after freezing breaks the capability match", () => {
  const [one, two] = arxivIds(2);
  const frozenUnbound = compactNcc(false); Object.assign(frozenUnbound, binding(true));
  assert.throws(() => parse({ acquire: [one, two] }, frozenUnbound), /no matching enabled engine-admitted workspace tool capability/);
  const frozenBound = compactNcc(true); delete frozenBound.contextEconomyPolicy;
  assert.throws(() => parse({ acquire: [one, two] }, frozenBound), /no matching enabled engine-admitted workspace tool capability/);
  // The frozen envelope path is subject to the same recomputation.
  const tampered = compactNcc(true);
  const offered = (tampered.preparedInput!.responseTemplate.workspaceToolCapabilities as Capability[]).find(item => item.tool === "arxiv_full_text")!;
  offered.maxQueries = 6;
  assert.throws(() => parse({ acquire: [one, two] }, tampered), /no matching enabled engine-admitted workspace tool capability/);
});

test("Data Auto Acquisition keeps six contracted identities under the binding", () => {
  const { request, envelope, guide, ids } = daaFixture(true);
  assert.equal(guide.capability.maxQueries, 6);
  assert.match(guide.instructions, /one through six exact distinct permitted source identities/);
  assert.match(guide.instructions, /six-identity maximum is an acquisition-envelope limit/);
  assert.doesNotMatch(guide.instructions, /one through two/);
  const pending = parse(envelope, request); assert(pending);
  assert.equal(pending.tool, "arxiv_full_text"); assert.deepEqual(pending.queries, planFor(ids));
  assert.throws(() => parse({ ...envelope, queries: planFor(arxivIds(7)) }, request), /one through six/);
  // Historical DAA capability is byte-identical with or without the binding.
  assert.deepEqual(daaFixture(false).guide.capability, guide.capability);
});

test("fullTextQueries keeps the six default for historical receipts and honours an explicit two cap", () => {
  const six = planFor(arxivIds(6)), seven = planFor(arxivIds(7));
  assert.deepEqual(fullTextQueries(six), six);
  assert.deepEqual(fullTextQueries(six, false), six);
  assert.deepEqual(fullTextQueries(six, false, 6), six);
  assert.throws(() => fullTextQueries(seven), /one through six exact permitted source identities/);
  assert.throws(() => fullTextQueries(six, false, 2), /one through two exact permitted source identities/);
  assert.throws(() => fullTextQueries(six.slice(0, 3), false, 2), /one through two/);
  assert.deepEqual(fullTextQueries(six.slice(0, 2), false, 2), six.slice(0, 2));
  assert.deepEqual(fullTextQueries(six.slice(0, 1), false, 2), six.slice(0, 1));
  assert.throws(() => fullTextQueries([], false, 2), /one through two/);
  assert.throws(() => fullTextQueries([], false), /one through six/);
  // The returned plan is a structured copy, never the caller's array.
  const copy = fullTextQueries(six); assert.notEqual(copy, six); assert.notEqual(copy[0], six[0]);
});

test("a historical six-paper NCC receipt inventory still validates after the session gains no retroactive cap", async () => {
  const request = compactNcc(false), ids = arxivIds(6), raw = JSON.stringify({ acquire: ids });
  const pending = parse(raw, request)!; assert.equal(pending.queries.length, 6);
  let calls = 0;
  const result = await retrieveLiveFullText({ sourceScopeSha256: "a".repeat(64), queries: pending.queries }, { transport: { mode: "injected_test", send: async () =>
    new Response(String.raw`\documentclass{article}\begin{document}Synthetic complete text ${sha(`paper:${calls++}`)}. \(q=r\).\end{document}`) } });
  assert(result.evidenceRecords.length >= 1);
  const bindingRecord = workspaceToolReceiptBinding(pending, "completed");
  const receipts = [{ schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", workspaceToolBinding: bindingRecord, retrievalResult: result },
    ...result.evidenceRecords.map(record => ({ ...record, workspaceToolBinding: bindingRecord }))].map((record, index) =>
      ({ id: `receipt:${index}`, kind: "external_evidence", stageId: "novelty_context_check", author: "local_mechanical",
        content: { admission: "engine_observed", record }, sha256: sha(JSON.stringify(record)) } as V4Artifact));
  // The validator binds the receipt's source scope to the session's source_seed; the compact fixture seed carries none, so bind it here.
  const seed = request.artifacts.find(item => item.kind === "source_seed")!;
  const scopedSeed: V4Artifact = { ...seed, content: { ...seed.content, sourceScopeSha256: "a".repeat(64) } };
  const artifacts = [scopedSeed, ...request.artifacts.filter(item => item !== seed), ...receipts], receiptIds = receipts.map(item => item.id);
  assert.equal(result.evidenceRecords.length, 6, "Six distinct synthetic papers must each yield one admitted record.");
  validateWorkspaceToolReceipts(pending, "completed", artifacts, receiptIds);
  // Receipt validation is request-independent; the same inventory is accepted regardless of the current session binding.
  validateWorkspaceToolReceipts(structuredClone(pending), "completed", structuredClone(artifacts), receiptIds);
  assert.throws(() => validateWorkspaceToolReceipts(pending, "completed", artifacts, receiptIds.slice(0, 1)), /inventory/);
});
