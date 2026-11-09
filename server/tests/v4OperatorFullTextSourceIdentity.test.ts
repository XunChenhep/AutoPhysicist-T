/** Synthetic uploaded text only; no live API, HTTP, task mutation or scientific result. */
import assert from "node:assert/strict";
import test from "node:test";
import { prepareExternalEvidence } from "../src/v4/externalEvidence.js";
import { matchesVerifiedFullTextSourceIdentity } from "../src/v4/liveFullTextEvidence.js";
import { matchesOperatorFullTextSourceIdentity } from "../src/v4/operatorFullTextSourceIdentity.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { validateResearchStageContent } from "../src/v4/scientificValidation.js";
import type { V4Artifact } from "../src/v4/types.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

function upload(sourceUrl = "https://arxiv.org/abs/2501.00001v2"): V4Artifact {
  const record = prepareExternalEvidence({ category: "literature_document", title: "Synthetic complete text; no scientific approval.",
    sourceUrl, observedAt: "2026-09-20T12:00:00.000Z", accessLevel: "full_text", query: "2501.00001", provider: "arxiv",
    fileName: "operator-full-text.json", mediaType: "application/json",
    contentBase64: Buffer.from(JSON.stringify({ files: [{ name: "main.tex", text: "Synthetic original full text." }] })).toString("base64") });
  return { ...researchFixtureArtifact("external_evidence", { schemaVersion: "v4-external-evidence-v1", admission: "operator_supplied",
    sourceInputFingerprint: "a".repeat(64), record }, "data_auto_acquisition", "external:operator-document"), author: "local_mechanical" };
}

function fixture() {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts)).artifacts[0];
    artifacts.push(researchFixtureArtifact(result.kind, result.content, stage));
  }
  const document = upload(); artifacts.push(document);
  const common = { summary: "Synthetic operator full-text acquisition.", limitations: ["Operator-reported retrieval, not scientific usability or approval."], scopeChanges: [] };
  const contract = researchFixtureArtifact("data_contract", { ...common, requirements: [{ dataNeedId: "N1", sourceIdentity: "arXiv:2501.00001", requiredAccess: "full_text",
    quantities: ["Original text"], unitsAndNormalization: "Original conventions.", uncertaintyRequirement: "Disclose representation limits.", domainCoverage: "Exact paper.",
    independenceRequirement: "Not applicable.", disjointFromDataNeedIds: [], acceptanceChecks: ["Identity, provenance, content and applicability."], fallbackBoundary: "Missing text remains unresolved." }] });
  artifacts.push(researchFixtureArtifact("data_need_check", { ...common, status: "data_required", inputs: [{ id: "N1", obligationIds: ["R1"], purpose: "context",
    description: "Original comparison text.", requirement: "central", availability: "unresolved", evidenceIds: [] }], obligationCoverage: [] }), contract);
  const acquisition = { ...common, acquisitions: [{ dataNeedId: "N1", status: "supplied", evidenceArtifactIds: [document.id], sourceIdentity: "arXiv:2501.00001",
    accessLevel: "full_text", reason: "Complete uploaded representation read; retrieval remains operator-reported and scientific usability remains for Intake." }] };
  const context = { artifacts, readArtifactIds: artifacts.map(item => item.id) };
  const identity = (value: string) => { rows(contract.content.requirements)[0].sourceIdentity = value; acquisition.acquisitions[0].sourceIdentity = value; };
  return { artifacts, document, contract, acquisition, context, identity };
}
type Fixture = ReturnType<typeof fixture>;
const validate = (f: Fixture) => validateResearchStageContent("data_auto_acquisition", f.acquisition, f.context);
const matches = (f: Fixture, identity = f.acquisition.acquisitions[0].sourceIdentity) => matchesOperatorFullTextSourceIdentity(identity, f.document, f.context);
const rehash = (f: Fixture) => { f.document.sha256 = researchFixtureArtifact(f.document.kind, f.document.content).sha256; };

test("DAA accepts a frozen unversioned arXiv identity against a complete public-ingress upload's explicit versioned URL", () => {
  const f = fixture(); const before = structuredClone({ artifacts: f.artifacts, acquisition: f.acquisition });
  assert.deepEqual(validate(f), []);
  assert.deepEqual(f.artifacts, before.artifacts);
  assert.deepEqual(f.acquisition, before.acquisition);
  assert.equal(matchesVerifiedFullTextSourceIdentity("arXiv:2501.00001", f.document, f.context), false,
    "An operator upload never becomes engine-verified retrieval.");
});

test("only arXiv spellings matching the explicit paper and version alias; frozen strings and provenance stay unchanged", () => {
  const f = fixture();
  for (const identity of ["2501.00001", "2501.00001v2", "arXiv:2501.00001v2", "https://arxiv.org/abs/2501.00001",
    "https://arxiv.org/pdf/2501.00001v2.pdf", "http://export.arxiv.org/src/2501.00001v2"]) {
    f.identity(identity); const before = structuredClone({ artifacts: f.artifacts, acquisition: f.acquisition });
    assert.equal(matches(f), true, identity); assert.deepEqual(validate(f), [], identity);
    assert.deepEqual({ artifacts: f.artifacts, acquisition: f.acquisition }, before);
    assert.equal(matchesVerifiedFullTextSourceIdentity(identity, f.document, f.context), false);
  }
  f.identity("arXiv:2501.00001"); f.acquisition.acquisitions[0].sourceIdentity = "2501.00001";
  assert.match(validate(f).join(" "), /must preserve its contracted source identity/);
});

test("old-style arXiv identities preserve their explicit version", () => {
  const f = fixture(); const oldStyle = upload("https://arxiv.org/abs/hep-th/9901001v3");
  Object.assign(f.document, oldStyle); f.identity("arXiv:hep-th/9901001");
  assert.equal(matches(f), true); assert.deepEqual(validate(f), []);
  f.identity("hep-th/9901001v2"); assert.equal(matches(f), false);
  assert.match(validate(f).join(" "), /identity is not confirmed/);
});

test("missing, wrong and ambiguous arXiv identifiers never alias", () => {
  const f = fixture();
  for (const identity of ["2501.00002", "2501.00001v1", "arXiv:2501.00001v3", "2501.00001 and 2501.00002", "Paper 2501.00001",
    "https://elsewhere.invalid/abs/2501.00001v2", "https://arxiv.org.evil.invalid/abs/2501.00001v2", "https://arxiv.org/abs/2501.00001v2?x=1",
    "https://arxiv.org/abs/2501.00001v2#part", "https://user:password@arxiv.org/abs/2501.00001v2", "https://arxiv.org:444/abs/2501.00001v2"]) {
    f.identity(identity); assert.equal(matches(f), false, identity); assert.match(validate(f).join(" "), /identity is not confirmed/, identity);
  }
});

test("unversioned upload URL cannot assert a pinned version or infer latest from its query/title/body", () => {
  const f = fixture(); Object.assign(f.document, upload("https://arxiv.org/abs/2501.00001"));
  f.identity("arXiv:2501.00001v2"); assert.equal(matches(f), false); assert.match(validate(f).join(" "), /identity is not confirmed/);
  f.identity("arXiv:2501.00001"); assert.equal(matches(f), false);
});

for (const [name, mutate] of [
  ["unread document", (f: Fixture) => { f.context.readArtifactIds = f.context.readArtifactIds.filter(id => id !== f.document.id); }],
  ["missing current document", (f: Fixture) => { f.context.artifacts = f.artifacts.filter(item => item !== f.document); }],
  ["ambiguous duplicate artifact ID", (f: Fixture) => { f.context.artifacts = [...f.artifacts, structuredClone(f.document)]; }],
  ["different object under the same artifact ID", (f: Fixture) => { f.context.artifacts = f.artifacts.map(item => item === f.document ? { ...item, sha256: "f".repeat(64) } : item); }],
  ["non-evidence artifact", (f: Fixture) => { f.document.kind = "supporting_artifact"; }],
  ["API-authored artifact", (f: Fixture) => { f.document.author = "externally_supplied"; }],
  ["engine-observed impersonation", (f: Fixture) => { f.document.content.admission = "engine_observed"; rehash(f); }],
  ["wrong outer schema", (f: Fixture) => { f.document.content.schemaVersion = "unrecognized"; rehash(f); }],
  ["missing recorded input binding", (f: Fixture) => { delete f.document.content.sourceInputFingerprint; rehash(f); }],
  ["stale outer hash", (f: Fixture) => { f.document.sha256 = "f".repeat(64); }],
  ["engine-record impersonation", (f: Fixture) => { rec(f.document.content.record).schemaVersion = "v4-program-evidence-record-v1"; rehash(f); }],
  ["missing ingress schema", (f: Fixture) => { delete rec(f.document.content.record).schemaVersion; rehash(f); }],
  ["abstract-only access", (f: Fixture) => { rec(f.document.content.record).accessLevel = "abstract"; rehash(f); }],
  ["numeric-payload access", (f: Fixture) => { rec(f.document.content.record).accessLevel = "numeric_payload"; rehash(f); }],
  ["search result category", (f: Fixture) => { rec(f.document.content.record).category = "literature_search"; rehash(f); }],
  ["supporting document category", (f: Fixture) => { rec(f.document.content.record).category = "supporting_document"; rehash(f); }],
  ["missing source URL", (f: Fixture) => { delete rec(f.document.content.record).sourceUrl; rehash(f); }],
  ["wrong paper despite matching query", (f: Fixture) => { rec(f.document.content.record).sourceUrl = "https://arxiv.org/abs/2501.00002v2"; rehash(f); }],
  ["credentials in supplied URL", (f: Fixture) => { rec(f.document.content.record).sourceUrl = "https://user:pass@arxiv.org/abs/2501.00001v2"; rehash(f); }],
  ["supplied URL query string", (f: Fixture) => { rec(f.document.content.record).sourceUrl = "https://arxiv.org/abs/2501.00001v2?q=1"; rehash(f); }],
  ["malformed JSON bytes", (f: Fixture) => { rec(f.document.content.record).contentBase64 = Buffer.from("{broken}").toString("base64"); rehash(f); }],
  ["missing original bytes", (f: Fixture) => { delete rec(f.document.content.record).contentBase64; rehash(f); }],
  ["altered original bytes", (f: Fixture) => { rec(f.document.content.record).contentBase64 = Buffer.from("{}").toString("base64"); rehash(f); }],
  ["altered text", (f: Fixture) => { rec(f.document.content.record).text = "Fabricated text"; rehash(f); }],
  ["wrong raw hash", (f: Fixture) => { rec(f.document.content.record).rawSha256 = "f".repeat(64); rehash(f); }],
  ["wrong text hash", (f: Fixture) => { rec(f.document.content.record).textSha256 = "f".repeat(64); rehash(f); }],
  ["wrong raw count", (f: Fixture) => { rec(f.document.content.record).rawBytes = 1; rehash(f); }],
  ["wrong text count", (f: Fixture) => { rec(f.document.content.record).textBytes = 1; rehash(f); }],
  ["forged live retrieval claim", (f: Fixture) => { rec(f.document.content.record).liveRetrievalByApplication = true; rehash(f); }],
  ["forged acquisition provenance", (f: Fixture) => { rec(f.document.content.record).acquisition = "engine_observed"; rehash(f); }],
  ["removed operator limitations", (f: Fixture) => { rec(f.document.content.record).limitations = []; rehash(f); }],
  ["grafted workspace tool binding", (f: Fixture) => { rec(f.document.content.record).workspaceToolBinding = { stageId: "data_auto_acquisition" }; rehash(f); }],
  ["grafted engine receipt binding", (f: Fixture) => { rec(f.document.content.record).receiptBinding = { resolvedId: "2501.00001v2" }; rehash(f); }],
] as const) test(`operator arXiv equivalence rejects ${name}`, () => {
  const f = fixture(); mutate(f); assert.equal(matches(f), false); assert.match(validate(f).join(" "), /identity is not confirmed/);
});

test("no URL means matching filenames, titles, queries, body identities or forged engine receipts cannot supply identity", () => {
  const f = fixture(); const record = prepareExternalEvidence({ category: "literature_document", title: "arXiv:2501.00001v2",
    observedAt: "2026-09-20T12:00:00.000Z", accessLevel: "full_text", query: "2501.00001", provider: "arxiv",
    fileName: "2501.00001v2.json", mediaType: "application/json", contentBase64: Buffer.from(JSON.stringify({ sourceIdentity: "arXiv:2501.00001",
      schemaVersion: "v4-program-evidence-record-v1", receiptBinding: { resolvedId: "2501.00001v2" }, liveRetrievalByApplication: true })).toString("base64") });
  f.document.content.record = record; rehash(f);
  assert.equal(matches(f), false); assert.match(validate(f).join(" "), /identity is not confirmed/);
  assert.equal(matchesVerifiedFullTextSourceIdentity("arXiv:2501.00001", f.document, f.context), false);
});

test("identity equivalence cannot upgrade operator full text to numeric evidence", () => {
  const f = fixture(); f.acquisition.acquisitions[0].accessLevel = "numeric_payload";
  assert.equal(matches(f), true); assert.match(validate(f).join(" "), /exceeds its supplied evidence access level/);
});
