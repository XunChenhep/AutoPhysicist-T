/** Synthetic engineering fixtures only. No HTTP, model dispatch, scientific replay or runtime admission. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { DATA_SOURCE_DISCOVERY_BINDING, workspaceDataDiscoveryPolicyRecord } from "../src/v4/dataSourceDiscoveryPolicy.js";
import { dataContractSourceIdentityIssues, validDataSourceDiscoveryBinding } from "../src/v4/dataSourceDiscovery.js";
import { prepareDataDerivationAssessment, validateDataDerivationAssessment } from "../src/v4/dataDerivationAssessmentProtocol.js";
import { parseWorkspaceToolRequest, workspaceToolResponseGuide, workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import { prepareExternalEvidence } from "../src/v4/externalEvidence.js";
import { retrieveLiveLiterature, assertTrustedLiveLiteratureResult } from "../src/v4/liveLiterature.js";
import { admittedLiveLiteratureReceipts } from "../src/v4/liveLiteratureEvidence.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { dataAssessmentDirectory } from "../src/v4/dataAssessmentBindings.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";

const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}`
    : JSON.stringify(value) ?? "null";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
function artifact(id: string, kind: string, content: Record<string, unknown>, author: V4Artifact["author"] = "externally_supplied", stageId = "data_contract"): V4Artifact {
  return { id, kind, stageId, content, author, sha256: sha(canonical(content)) };
}
function external(id: string, record: Record<string, unknown>, admission = "engine_observed") {
  return artifact(id, "external_evidence", { schemaVersion: "v4-external-evidence-v1", admission, sourceInputFingerprint: "a".repeat(64), record }, "local_mechanical");
}
function fixture(): V4ProviderRequest {
  const artifacts = [
    artifact("seed", "source_seed", { sourceScopeSha256: "a".repeat(64) }, "user_seed", "reference_intake"),
    artifact("need", "data_need_check", { status: "data_required", inputs: [{ id: "N4", purpose: "comparison", availability: "unresolved", description: "Synthetic unknown comparison source" }] }, "externally_supplied", "data_need_check"),
    artifact("contract", "research_contract_bundle", { claims: [], dependencies: [], obligations: [] }, "externally_supplied", "research_target_contract"),
    external("permission", workspaceDataDiscoveryPolicyRecord(true)),
  ];
  const request: V4ProviderRequest = { sessionId: "synthetic", attemptId: "discovery-attempt", stageProtocolId: "manual-research-v1", stageId: "data_contract", kind: "author",
    modelId: "synthetic", inputFingerprint: "b".repeat(64), subject: { kind: "research_target", contractArtifactId: "contract" }, artifacts,
    requiredArtifactKinds: ["data_contract"], repairIssues: [], signal: new AbortController().signal,
    dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING }, dataSourceDiscoveryPolicy: { ...DATA_SOURCE_DISCOVERY_BINDING },
    remainingReadingBudget: { requests: 3, artifactAccess: 2 }, workspaceRetrievalBudget: { limit: 4, used: 4, remaining: 0 },
    manualProvider: { modelId: "synthetic", contextTokens: 1_000_000, maxOutputTokens: 100_000, safetyTokens: 32_000 } };
  const prepared = prepareDataDerivationAssessment(request, artifacts, {});
  request.preparedInput = { protocolId: "manual-research-v1", protocolSha256: "c".repeat(64), ...prepared, promptSha256: sha(prepared.prompt),
    inputBytes: Buffer.byteLength(prepared.prompt), inputTokenUpperBound: Buffer.byteLength(prepared.prompt), ...request.manualProvider!,
    estimateKind: "utf8_byte_upper_bound", readArtifactIds: artifacts.map(a => a.id), sourceReceipts: [] };
  return request;
}
const intent = () => ({ discover: { dataNeedId: "N4", scientificObject: "Synthetic independent finite-domain comparison", sourceRequirements: "Synthetic full-text comparison with explicit domain",
  queries: [{ provider: "inspire", query: '  ti:"Synthetic comparison only"  ', maxResults: 2 }] } });
const parse = (value: unknown, request = fixture()) => parseWorkspaceToolRequest(JSON.stringify(value), request);

test("native discovery remains expressible at original 4/4 and binds frozen scientific scope without mutating it", () => {
  const request = fixture(), before = JSON.stringify(request), pending = parse(intent(), request); assert(pending);
  assert.equal(pending.tool, "literature_search"); assert.equal(pending.dataDiscovery?.dataNeedId, "N4");
  assert.equal(pending.dataDiscovery?.dataNeedArtifactSha256, request.artifacts[1].sha256);
  assert.equal(pending.dataDiscovery?.researchContractArtifactSha256, request.artifacts[2].sha256);
  assert.equal(pending.queries[0].query, intent().discover.queries[0].query);
  assert(validDataSourceDiscoveryBinding(pending.dataDiscovery));
  assert.deepEqual(workspaceToolReceiptBinding(pending, "completed").dataDiscovery, pending.dataDiscovery);
  assert.equal(JSON.stringify(request), before);
  assert(request.preparedInput!.responseTemplate.alternativeDiscovery);
  assert.equal(request.preparedInput!.responseTemplate.alternativeAcquisition, undefined);
  assert.match(request.preparedInput!.prompt, /pauses awaiting an explicitly recorded increment/);
});

test("discovery requires exact opt-in, engine policy, immutable upstream authorities and a final assessment slot", () => {
  for (const mutate of [
    (r: V4ProviderRequest) => { delete r.dataSourceDiscoveryPolicy; },
    (r: V4ProviderRequest) => { delete r.dataDerivationAssessmentPolicy; },
    (r: V4ProviderRequest) => { r.artifacts[3].content.admission = "operator_supplied"; },
    (r: V4ProviderRequest) => { r.artifacts[1].content.inputs = [{ id: "N5" }]; },
    (r: V4ProviderRequest) => { r.preparedInput!.readArtifactIds = r.preparedInput!.readArtifactIds.filter(id => id !== "need"); },
    (r: V4ProviderRequest) => { r.remainingReadingBudget = { requests: 1, artifactAccess: 0 }; },
    (r: V4ProviderRequest) => { r.artifacts.push(artifact("accepted", "data_contract", { requirements: [] })); },
    (r: V4ProviderRequest) => { r.preparedInput!.responseTemplate.dataSourceDiscoveryPolicy = { version: "invented" }; },
  ]) {
    const request = fixture(); mutate(request); assert.throws(() => parse(intent(), request));
  }
  const old = fixture(); delete old.dataSourceDiscoveryPolicy;
  assert.equal(workspaceToolResponseGuide(old, old.preparedInput!.readArtifactIds), null);
});

test("unknown inputs, mixed science, implicit providers and invented discovery fields fail closed", () => {
  const good = intent();
  for (const value of [
    { ...good, action: "advance" }, { ...good, requirements: [] },
    { discover: { ...good.discover, dataNeedId: "N99" } },
    { discover: { ...good.discover, sourceIdentity: "need a suitable paper" } },
    { discover: { ...good.discover, queries: ["implicit provider"] } },
    { discover: { ...good.discover, queries: [{ query: "missing provider" }] } },
    { discover: { ...good.discover, queries: Array.from({ length: 3 }, () => good.discover.queries[0]) } },
    { discover: { ...good.discover, queries: [{ ...good.discover.queries[0], maxResults: 11 }] } },
  ]) assert.throws(() => parse(value));
  const req = fixture(), guide = workspaceToolResponseGuide(req, req.preparedInput!.readArtifactIds)!;
  assert.throws(() => parse({ ...guide.requestStructure, queries: [{ id: "Q1", ...good.discover.queries[0] }] }, req), /separate native discover/);
});

test("stripping a prepared discovery binding cannot silently disable source validation", () => {
  const request = fixture(); delete request.preparedInput!.responseTemplate.dataSourceDiscoveryPolicy;
  assert.match(validateDataDerivationAssessment({ artifacts: [] } as unknown as V4StageResult, request).join(" "), /binding changed/);
});

test("intact seed package and authored Source Ledger remain available identities with their explicit versions", async () => {
  const seed = await buildSourcePackage({ claimedIdentity: { arxivId: "0812.0792", version: "v2" }, files: [{ fileName: "synthetic.tex", mediaType: "application/x-tex",
    contentBase64: Buffer.from("Synthetic original source, not real science.").toString("base64"), provenance: { sourceUrl: "https://arxiv.org/abs/0812.0792v2" } }] });
  const source = artifact("seed", "source_seed", seed, "user_seed"), ledger = artifact("source_formula_ledger:source_formula_ledger", "source_formula_ledger", { equations: [] });
  for (const id of ["seed", seed.files[0].rawSha256, "0812.0792v2", ledger.id]) assert.deepEqual(issues(id, [source, ledger]), []);
  assert.equal(issues("0812.0792v3", [source, ledger]).length, 1);
});

function operatorPaper() {
  return external("paper", prepareExternalEvidence({ category: "literature_document", title: "Synthetic uploaded paper", sourceUrl: "https://arxiv.org/abs/0812.0792v2",
    observedAt: "2026-09-23T00:00:00.000Z", accessLevel: "full_text", fileName: "synthetic.tex", mediaType: "application/x-tex", contentBase64: Buffer.from("Synthetic text, not real literature.").toString("base64") }), "operator_supplied");
}
const issues = (identity: string, artifacts: V4Artifact[]) => dataContractSourceIdentityIssues([{ dataNeedId: "N4", sourceIdentity: identity }], artifacts);

test("known uploaded artifact/hash/arXiv identity and observed version resolve without declaring any reading", () => {
  const paper = operatorPaper(), record = paper.content.record as Record<string, unknown>, before = JSON.stringify(paper);
  for (const id of [paper.id, record.rawSha256 as string, record.sourceUrl as string, "0812.0792", "0812.0792v2", "arXiv:0812.0792v2"])
    assert.deepEqual(issues(id, [paper]), [], id);
  for (const id of ["0812.0792v1", "0812.0792v3", "Independent finite-domain paper needed", "https://inspirehep.net/api/literature?q=some-query"])
    assert.equal(issues(id, [paper]).length, 1, id);
  assert.equal(JSON.stringify(paper), before);
});

test("forged engine admission, modified bytes, raw search identity and duplicate source records are refused", () => {
  const paper = operatorPaper();
  const forged = structuredClone(paper); forged.content.admission = "engine_observed"; forged.sha256 = sha(canonical(forged.content));
  assert.equal(issues("0812.0792v2", [forged]).length, 1);
  const changed = structuredClone(paper); (changed.content.record as Record<string, unknown>).sourceUrl = "https://arxiv.org/abs/0812.0792v3";
  assert.equal(issues("0812.0792v3", [changed]).length, 1);
  assert.equal(issues(paper.id, [paper, structuredClone(paper)]).length, 1);
  const search = external("search", prepareExternalEvidence({ category: "literature_search", title: "Synthetic reported search", query: "synthetic", provider: "arxiv",
    sourceUrl: "https://export.arxiv.org/api/query?search_query=synthetic", observedAt: "2026-09-23T00:00:00.000Z", accessLevel: "metadata",
    fileName: "search.txt", mediaType: "text/plain", contentBase64: Buffer.from("Synthetic response.").toString("base64") }), "operator_supplied");
  assert.equal(issues(search.id, [search]).length, 1);
  assert.equal(issues((search.content.record as Record<string, unknown>).sourceUrl as string, [search]).length, 1);
  const forgedKnownUrl = structuredClone(paper); forgedKnownUrl.id = "forged-but-known-url"; forgedKnownUrl.content.admission = "engine_observed";
  forgedKnownUrl.sha256 = sha(canonical(forgedKnownUrl.content));
  const artifacts = [paper, search, forgedKnownUrl], reads = artifacts.map(a => a.id);
  const legacy = dataAssessmentDirectory(artifacts, reads), current = dataAssessmentDirectory(artifacts, reads, "current", true);
  assert.equal(legacy.version, "data-assessment-bindings-v2"); assert.equal(current.version, "data-assessment-bindings-v3");
  assert(legacy.sourceRows.some(row => row.artifactId === search.id));
  assert(legacy.sourceRows.some(row => row.artifactId === forgedKnownUrl.id));
  assert(current.sourceRows.length > 0); assert(current.sourceRows.every(row => row.artifactId === paper.id));
  assert.deepEqual(dataAssessmentDirectory(artifacts, reads), legacy, "legacy row identities and aliases stay unchanged");
  const request = fixture(); request.artifacts.push(...artifacts);
  const prepared = prepareDataDerivationAssessment(request, request.artifacts, {});
  const nativeDirectory = (prepared.responseTemplate.directory as { data: ReturnType<typeof dataAssessmentDirectory> }).data;
  assert.equal(nativeDirectory.version, "data-assessment-bindings-v3");
  assert(nativeDirectory.sourceRows.every(row => row.artifactId === paper.id));
});

test("real literature parser/receipt chain exposes returned arXiv/DOI candidates; incomplete or fabricated metadata has no source authority", async () => {
  const request = fixture(), pending = parse(intent(), request)!;
  const result = structuredClone(await retrieveLiveLiterature({ sourceScopeSha256: "a".repeat(64), queries: pending.queries }, {
    transport: { mode: "injected_test", send: async () => new Response(JSON.stringify({ hits: { total: 1, hits: [{ id: "123", metadata: {
      control_number: 123, titles: [{ title: "Synthetic comparator" }], abstracts: [{ value: "Synthetic complete abstract." }],
      arxiv_eprints: [{ value: "0812.0792" }], dois: [{ value: "10.1234/synthetic" }],
    } }] } })) },
  }));
  // Fabricated live shape for validator coverage ONLY; never eligible for runtime engine admission.
  result.receipt.http.transportMode = "live"; result.receipt.http.liveRetrievalPerformed = true;
  result.evidenceRecords.forEach(r => { r.acquisition = "program_observed"; r.liveRetrievalByApplication = true; });
  assert.throws(() => assertTrustedLiveLiteratureResult(result));
  const binding = workspaceToolReceiptBinding(pending, "completed");
  const root = external("root", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", workspaceToolBinding: binding, retrievalResult: result });
  const evidence = result.evidenceRecords.map((r, i) => external(`returned-${i}`, { ...r, workspaceToolBinding: binding }));
  const artifacts = [...request.artifacts, root, ...evidence];
  assert.equal(admittedLiveLiteratureReceipts(artifacts).length, 1);
  for (const id of ["0812.0792", "10.1234/synthetic", "https://inspirehep.net/literature/123"]) assert.deepEqual(issues(id, artifacts), []);
  assert.equal(issues("0812.0792v2", artifacts).length, 1, "a versionless returned identity cannot authorize an invented v2");
  assert.equal(issues("0812.0792", artifacts.filter(a => a !== root)).length, 1);
  assert.equal(issues("10.1234/never-returned", artifacts).length, 1);
});
