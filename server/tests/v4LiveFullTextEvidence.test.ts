/** Synthetic source text and injected transport only: no real API, HTTP, task or process execution. */
import assert from "node:assert/strict";
import test from "node:test";
import { acquisitionHash } from "../src/v4/acquisitionHttp.js";
import { retrieveLiveFullText } from "../src/v4/liveFullText.js";
import { matchesVerifiedFullTextSourceIdentity } from "../src/v4/liveFullTextEvidence.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { validateResearchStageContent } from "../src/v4/scientificValidation.js";
import { workspaceFullTextPolicyRecord, workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import type { V4Artifact, V4PendingWorkspaceTool } from "../src/v4/types.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

// Independent fixture copy of the persisted controller artifact hash, including locale key order.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function rehash(artifact: V4Artifact) { artifact.sha256 = acquisitionHash(canonical(artifact.content)); }
function engineRecord(id: string, record: Record<string, unknown>): V4Artifact {
  const artifact = researchFixtureArtifact("external_evidence", { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", sourceInputFingerprint: "d".repeat(64), record }, "data_auto_acquisition", id);
  artifact.author = "local_mechanical"; rehash(artifact); return artifact;
}
async function fixture(unversioned = false) {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts)).artifacts[0];
    artifacts.push(researchFixtureArtifact(result.kind, result.content, stage));
  }
  const scope = "a".repeat(64);
  artifacts.push(researchFixtureArtifact("source_seed", { sourceScopeSha256: scope }, "reference_intake", "source-scope"));
  const policy = engineRecord("policy:full-text", workspaceFullTextPolicyRecord(true)); artifacts.push(policy);
  const plan = [{ id: "synthetic-document", provider: "arxiv" as const, query: unversioned ? "2501.00001" : "2501.00001v1" }];
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: plan }, { transport: { mode: "injected_test", send: async url => new Response(url.includes("api/query")
    ? '<feed xmlns="http://www.w3.org/2005/Atom"><totalResults>1</totalResults><entry><id>http://arxiv.org/abs/2501.00001v3</id><title>Synthetic paper</title><summary>Abstract only.</summary></entry></feed>'
    : String.raw`\documentclass{article}\begin{document}Synthetic complete text, not real research. \(x=y\).\end{document}`) } });
  const pending: V4PendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", stageId: "data_auto_acquisition", tool: "arxiv_full_text", attemptId: "synthetic-attempt",
    inputFingerprint: "b".repeat(64), responseSha256: "c".repeat(64), policyArtifactId: policy.id, policySha256: policy.sha256, queries: plan };
  const binding = workspaceToolReceiptBinding(pending, "completed");
  const root = engineRecord("retrieval:root", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", workspaceToolBinding: binding, retrievalResult: result });
  const document = engineRecord("retrieval:document", { ...result.evidenceRecords[0], workspaceToolBinding: binding });
  artifacts.push(root, document);
  const common = { summary: "Synthetic full-text data requirement.", limitations: ["No real scientific result."], scopeChanges: [] };
  const contract = researchFixtureArtifact("data_contract", { ...common, requirements: [{ dataNeedId: "D1", sourceIdentity: "2501.00001", requiredAccess: "full_text", quantities: ["Complete original text"],
    unitsAndNormalization: "Read original conventions.", uncertaintyRequirement: "Disclose textual limitations.", domainCoverage: "Exact paper.", independenceRequirement: "Not applicable.", disjointFromDataNeedIds: [], acceptanceChecks: ["Exact paper/version and full-text receipt."], fallbackBoundary: "Missing full text remains unresolved." }] });
  artifacts.push(researchFixtureArtifact("data_need_check", { ...common, status: "data_required", inputs: [{ id: "D1", obligationIds: ["R1"], purpose: "context", description: "Complete prior work.", requirement: "central", availability: "unresolved", evidenceIds: [] }], obligationCoverage: [] }), contract);
  const acquisition = { ...common, acquisitions: [{ dataNeedId: "D1", status: "supplied", evidenceArtifactIds: [document.id], sourceIdentity: "2501.00001", accessLevel: "full_text", reason: "Read complete original text with its acquired version; no scientific approval implied." }] };
  const context = { artifacts, readArtifactIds: artifacts.map(item => item.id) };
  const identity = (value: string) => { rows(contract.content.requirements)[0].sourceIdentity = value; acquisition.acquisitions[0].sourceIdentity = value; };
  return { artifacts, context, root, document, policy, contract, acquisition, result, identity };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
function validate(f: Fixture) { return validateResearchStageContent("data_auto_acquisition", f.acquisition, f.context); }
function matches(f: Fixture, identity = "2501.00001") { return matchesVerifiedFullTextSourceIdentity(identity, f.document, f.context); }

test("complete engine full text supports canonical arXiv aliases without rewriting contract, evidence or version", async () => {
  const f = await fixture();
  for (const identity of ["2501.00001", "2501.00001v1", "arXiv:2501.00001v1", "https://arxiv.org/abs/2501.00001", "http://arxiv.org/abs/2501.00001v1",
    "https://arxiv.org/pdf/2501.00001v1.pdf", "https://export.arxiv.org/pdf/2501.00001"]) {
    f.identity(identity); const snapshot = structuredClone({ artifacts: f.artifacts, acquisition: f.acquisition });
    assert.equal(matches(f, identity), true, identity); assert.deepEqual(validate(f), [], identity);
    assert.deepEqual({ artifacts: f.artifacts, acquisition: f.acquisition }, snapshot);
  }
  assert.equal(rec(f.document.content.record).sourceIdentity, "https://arxiv.org/abs/2501.00001v1");
  assert.equal(rec(f.document.content.record).liveRetrievalByApplication, false, "Injected fixture cannot become a live retrieval claim.");
});

test("unversioned retrieval uses the recorded resolved version and never treats a different version as equivalent", async () => {
  const f = await fixture(true);
  for (const identity of ["2501.00001", "arXiv:2501.00001v3", "https://arxiv.org/pdf/2501.00001v3.pdf"]) {
    f.identity(identity); assert.equal(matches(f, identity), true); assert.deepEqual(validate(f), []);
  }
  f.identity("arXiv:2501.00001v1"); assert.equal(matches(f, "arXiv:2501.00001v1"), false);
  assert.match(validate(f).join(" "), /identity is not confirmed/);
});

test("wrong papers, wrong versions, arbitrary URLs, credentials, query strings and metadata artifact IDs never alias", async () => {
  const f = await fixture();
  for (const identity of ["2501.00002", "2501.00001v2", "arXiv:2501.00002v1", "https://other.invalid/pdf/2501.00001v1",
    "https://user:password@arxiv.org/abs/2501.00001v1", "https://arxiv.org/abs/2501.00001v1?guess=1", "external:metadata"]) {
    f.identity(identity); assert.equal(matches(f, identity), false, identity); assert.match(validate(f).join(" "), /identity is not confirmed/, identity);
  }
  f.identity("2501.00001"); f.acquisition.acquisitions[0].sourceIdentity = "arXiv:2501.00001";
  assert.match(validate(f).join(" "), /must preserve its contracted source identity/, "The author's spelling cannot replace the frozen contract text.");
});

for (const [name, mutate] of [
  ["missing root", (f: Fixture) => { f.context.artifacts = f.artifacts.filter(item => item !== f.root); }],
  ["missing separate document", (f: Fixture) => { f.context.artifacts = f.artifacts.filter(item => item !== f.document); }],
  ["unread root", (f: Fixture) => { f.context.readArtifactIds = f.context.readArtifactIds.filter(id => id !== f.root.id); }],
  ["unread document", (f: Fixture) => { f.context.readArtifactIds = f.context.readArtifactIds.filter(id => id !== f.document.id); }],
  ["duplicate document identity", (f: Fixture) => { f.context.artifacts = [...f.artifacts, structuredClone(f.document)]; }],
  ["operator-uploaded document", (f: Fixture) => { f.document.content.admission = "operator_supplied"; rehash(f.document); }],
  ["operator-uploaded root", (f: Fixture) => { f.root.content.admission = "operator_supplied"; rehash(f.root); }],
  ["author-forged document", (f: Fixture) => { f.document.author = "externally_supplied"; }],
  ["metadata-only record", (f: Fixture) => { rec(f.document.content.record).accessLevel = "abstract"; rehash(f.document); }],
  ["search record", (f: Fixture) => { rec(f.document.content.record).category = "literature_search"; rehash(f.document); }],
  ["wrong-stage record", (f: Fixture) => { f.document.stageId = "literature_survey"; }],
  ["missing policy", (f: Fixture) => { f.context.artifacts = f.artifacts.filter(item => item !== f.policy); }],
  ["forged policy", (f: Fixture) => { f.policy.content.admission = "operator_supplied"; rehash(f.policy); }],
  ["changed root authority hash", (f: Fixture) => { f.root.sha256 = "f".repeat(64); }],
  ["changed separate source text", (f: Fixture) => { rec(f.document.content.record).text = "fabricated result"; rehash(f.document); }],
  ["mismatched workspace receipt binding", (f: Fixture) => { rec(rec(f.document.content.record).workspaceToolBinding).responseSha256 = "f".repeat(64); rehash(f.document); }],
  ["altered acquired raw bytes", (f: Fixture) => { f.result.receipt.observations[0].acquisitionReceipt!.http.observations[0].rawResponse.contentBase64 = "YQ=="; rehash(f.root); }],
  ["altered resolved identity", (f: Fixture) => { rec(rec(f.document.content.record).receiptBinding).resolvedId = "2501.00001v9"; rehash(f.document); }],
] as const) test(`arXiv equivalence rejects ${name}`, async () => {
  const f = await fixture(); mutate(f); assert.equal(matches(f), false); assert.match(validate(f).join(" "), /identity is not confirmed/);
});

test("a newer disabled policy does not rewrite the already completed retrieval's permission provenance", async () => {
  const f = await fixture(); const disabled = engineRecord("policy:disabled-later", workspaceFullTextPolicyRecord(false));
  f.context.artifacts = [...f.artifacts, disabled]; f.context.readArtifactIds.push(disabled.id);
  assert.equal(matches(f), true); assert.deepEqual(validate(f), []);
});

test("ordinary uploaded evidence preserves existing literal matching, but receives no new arXiv alias privilege", async () => {
  const f = await fixture();
  const record = { sourceIdentity: "https://arxiv.org/abs/2501.00001v1", sourceUrl: "https://arxiv.org/abs/2501.00001v1", accessLevel: "full_text", text: "User supplied text remains operator-reported." };
  const uploaded = researchFixtureArtifact("external_evidence", { admission: "operator_supplied", record }, "data_auto_acquisition", "operator:document");
  f.context.artifacts = [...f.artifacts, uploaded]; f.context.readArtifactIds.push(uploaded.id); f.acquisition.acquisitions[0].evidenceArtifactIds = [uploaded.id];
  f.identity(record.sourceIdentity); assert.deepEqual(validate(f), []);
  f.identity("arXiv:2501.00001v1"); assert.match(validate(f).join(" "), /identity is not confirmed/);
  assert.equal(matchesVerifiedFullTextSourceIdentity("2501.00001", uploaded, f.context), false);
});
