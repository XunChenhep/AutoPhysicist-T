/** Synthetic supplied records and injected transports only; no live task, service or scientific verdict. */
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { bindDataAssessmentContent, dataAssessmentDirectory } from "../src/v4/dataAssessmentBindings.js";
import { prepareExternalEvidence } from "../src/v4/externalEvidence.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";
import { retrieveLiveFullText } from "../src/v4/liveFullText.js";
import { workspaceFullTextPolicyRecord, workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import type { V4Artifact, V4PendingWorkspaceTool } from "../src/v4/types.js";

function fixture() {
  const record = prepareExternalEvidence({ category: "literature_document", title: "Synthetic comparison", sourceUrl: "https://arxiv.org/abs/2501.00001v2",
    observedAt: "2026-09-20T12:00:00.000Z", accessLevel: "full_text", query: "2501.00001", provider: "arxiv", fileName: "comparison.txt",
    mediaType: "text/plain", contentBase64: Buffer.from("Synthetic original text; no scientific claim.").toString("base64") });
  const document = { ...researchFixtureArtifact("external_evidence", { schemaVersion: "v4-external-evidence-v1", admission: "operator_supplied",
    sourceInputFingerprint: "a".repeat(64), record }, "data_auto_acquisition", "external:operator-document"), author: "local_mechanical" as const };
  const contract = researchFixtureArtifact("data_contract", { requirements: [{ dataNeedId: "N1", sourceIdentity: "arXiv:2501.00001", requiredAccess: "full_text" }] });
  const artifacts = [document, contract], reads = artifacts.map(item => item.id);
  return { artifacts, reads, document, contract };
}
const directoryFor = (f: ReturnType<typeof fixture>) => dataAssessmentDirectory(f.artifacts, f.reads);
const rehash = (artifact: V4Artifact) => { artifact.sha256 = researchFixtureArtifact(artifact.kind, artifact.content).sha256; };

test("new directory exposes the current frozen-contract to intact-operator arXiv identity relation", () => {
  const f = fixture(), before = structuredClone(f.artifacts);
  const directory = dataAssessmentDirectory(f.artifacts, f.reads);
  assert.deepEqual(rec(directory).contractIdentityMatches, [{ dataNeedId: "N1", sourceIdentity: "arXiv:2501.00001", artifactId: f.document.id,
    matchKind: "intact_operator_full_text", identityField: null, sourceUrl: "https://arxiv.org/abs/2501.00001v2", recordedArxivVersion: "v2",
    admission: "operator_supplied", recordedAcquisition: "operator_reported_not_program_observed", liveRetrievalByApplication: false }]);
  assert.deepEqual(f.artifacts, before);
});

test("frozen v1 keeps its pre-change exact serialized hash and every S/V choice", () => {
  const f = fixture(), frozen = dataAssessmentDirectory(f.artifacts, f.reads, "frozen"), current = directoryFor(f);
  assert.equal(createHash("sha256").update(JSON.stringify(frozen)).digest("hex"), "2ae6fc056f36e2ab2bd2387ee06e700130d560e5f7fd09e95395d1b58b3e6a47");
  assert.equal(frozen.version, "data-assessment-bindings-v1"); assert.equal(current.version, "data-assessment-bindings-v2");
  assert.ok(!Object.hasOwn(frozen, "contractIdentityMatches")); assert.ok(!Object.hasOwn(frozen.omittedRows, "contractIdentityMatches"));
  assert.deepEqual(current.sourceRows, frozen.sourceRows); assert.deepEqual(current.selectorRows, frozen.selectorRows);
  assert.deepEqual(current.requirementRows, frozen.requirementRows); assert.deepEqual(current.conflicts, frozen.conflicts);
  assert.deepEqual(current.guidance.slice(0, frozen.guidance.length), frozen.guidance);
});

test("identity observations do not choose evidence/status/access, replace sourceRef choices or alter frozen spelling", () => {
  const f = fixture(), directory = directoryFor(f);
  const incomplete = { acquisitions: [{ dataNeedId: "N1" }] };
  assert.deepEqual(bindDataAssessmentContent("data_auto_acquisition", incomplete, directory), {
    content: { acquisitions: [{ dataNeedId: "N1", sourceIdentity: "arXiv:2501.00001" }] }, issues: [],
  });
  const declared = { acquisitions: [{ dataNeedId: "N1", status: "unavailable", accessLevel: "none", evidenceArtifactIds: [], reason: "Unresolved author judgment." }] };
  assert.deepEqual(bindDataAssessmentContent("data_auto_acquisition", declared, directory).content,
    { acquisitions: [{ ...declared.acquisitions[0], sourceIdentity: "arXiv:2501.00001" }] });
  const selected = directory.sourceRows.find(row => row.identityField === "sourceUrl")!;
  assert.deepEqual(bindDataAssessmentContent("data_contract", { requirements: [{ dataNeedId: "N1", sourceRef: selected.ref }] }, directory).content,
    { requirements: [{ dataNeedId: "N1", sourceIdentity: "https://arxiv.org/abs/2501.00001v2" }] });
  const conflicting = { acquisitions: [{ dataNeedId: "N1", sourceIdentity: "2501.00001" }] };
  assert.deepEqual(bindDataAssessmentContent("data_auto_acquisition", conflicting, directory).content, conflicting);
  assert.match(bindDataAssessmentContent("data_auto_acquisition", conflicting, directory).issues.join(" "), /conflicts/);
});

test("same-artifact cache keeps separate unversioned/pinned/wrong-version/wrong-paper requirement checks", () => {
  const f = fixture(); f.contract.content.requirements = [
    ["wrong-first", "arXiv:2501.00001v1"], ["N1", "arXiv:2501.00001"], ["pinned", "2501.00001v2"],
    ["wrong-after", "2501.00001v3"], ["other-paper", "2501.00002"],
  ].map(([dataNeedId, sourceIdentity]) => ({ dataNeedId, sourceIdentity, requiredAccess: "full_text" }));
  assert.deepEqual(directoryFor(f).contractIdentityMatches?.map(row => [row.dataNeedId, row.sourceIdentity]), [["N1", "arXiv:2501.00001"], ["pinned", "2501.00001v2"]]);
});

test("operator URL identity does not depend on optional provider/query text", () => {
  for (const provider of [undefined, "operator-declared archive"]) {
    const f = fixture(), record = rec(f.document.content.record);
    if (provider === undefined) delete record.provider; else record.provider = provider;
    record.query = "An unrelated bibliographic query, not an identity field."; rehash(f.document);
    assert.equal(directoryFor(f).contractIdentityMatches?.[0].matchKind, "intact_operator_full_text");
  }
});

for (const [name, mutate] of [
  ["unread record", (f: ReturnType<typeof fixture>) => { f.reads = [f.contract.id]; }],
  ["unread contract", (f: ReturnType<typeof fixture>) => { f.reads = [f.document.id]; }],
  ["duplicate evidence identity", (f: ReturnType<typeof fixture>) => { f.artifacts.push(structuredClone(f.document)); }],
  ["wrong paper", (f: ReturnType<typeof fixture>) => { rec(f.document.content.record).sourceUrl = "https://arxiv.org/abs/2501.00002v2"; rehash(f.document); }],
  ["unversioned recorded URL", (f: ReturnType<typeof fixture>) => { rec(f.document.content.record).sourceUrl = "https://arxiv.org/abs/2501.00001"; rehash(f.document); }],
  ["sourceUrl with query suffix", (f: ReturnType<typeof fixture>) => { rec(f.document.content.record).sourceUrl = "https://arxiv.org/abs/2501.00001v2?guess=1"; rehash(f.document); }],
  ["altered original text", (f: ReturnType<typeof fixture>) => { rec(f.document.content.record).text = "Changed text"; rehash(f.document); }],
  ["altered artifact hash", (f: ReturnType<typeof fixture>) => { f.document.sha256 = "f".repeat(64); }],
  ["abstract-only record", (f: ReturnType<typeof fixture>) => { rec(f.document.content.record).accessLevel = "abstract"; rehash(f.document); }],
  ["forged engine admission", (f: ReturnType<typeof fixture>) => { f.document.content.admission = "engine_observed"; rehash(f.document); }],
  ["grafted engine receipt", (f: ReturnType<typeof fixture>) => { rec(f.document.content.record).receiptBinding = { requestedId: "2501.00001", resolvedId: "2501.00001v2" }; rehash(f.document); }],
] as const) test(`identity directory does not alias ${name}`, () => {
  const f = fixture(); mutate(f); assert.deepEqual(directoryFor(f).contractIdentityMatches, []);
});

test("titles, filenames, queries and body contents cannot supply a missing source URL", () => {
  const f = fixture(), record = rec(f.document.content.record);
  delete record.sourceUrl; record.title = "arXiv:2501.00001v2"; record.query = "2501.00001v2"; record.fileName = "2501.00001v2.txt"; rehash(f.document);
  assert.deepEqual(directoryFor(f).contractIdentityMatches, []);
});

test("duplicate raw contracted input IDs never yield authoritative matches, even when a duplicate lacks identity fields", () => {
  for (const second of [{ dataNeedId: "N1" }, { dataNeedId: "N1", sourceIdentity: "arXiv:2501.00001v2", requiredAccess: "full_text" }]) {
    const f = fixture();
    (f.contract.content.requirements as unknown[]).push(second);
    const directory = directoryFor(f); assert.ok(directory.conflicts.length); assert.deepEqual(directory.contractIdentityMatches, []);
  }
  const f = fixture(); f.artifacts.push(researchFixtureArtifact("data_contract", { requirements: [] }, "data_contract", "contract:second")); f.reads.push("contract:second");
  assert.equal(directoryFor(f).contractArtifactId, null); assert.deepEqual(directoryFor(f).contractIdentityMatches, []);
});

test("literal field equality remains a separate observation without strict-upload or engine-receipt claims", () => {
  const f = fixture(); f.document.content.record = { sourceIdentity: "dataset-v2", sourceUrl: "https://example.invalid/data", rawSha256: "b".repeat(64), accessLevel: "metadata" };
  f.document.sha256 = "unverified";
  for (const [identityField, sourceIdentity] of [["artifactId", f.document.id], ["sourceIdentity", "dataset-v2"], ["rawSha256", "b".repeat(64)], ["sourceUrl", "https://example.invalid/data"]]) {
    rows(f.contract.content.requirements)[0].sourceIdentity = sourceIdentity;
    const match = directoryFor(f).contractIdentityMatches![0];
    assert.equal(match.matchKind, "literal"); assert.equal(match.identityField, identityField);
    assert.equal(match.recordedArxivVersion, null); assert.equal(match.recordedAcquisition, null);
  }
});

test("resource descriptors keep separate gates even when a literal sourceIdentity matches", () => {
  const f = fixture(); f.document.content.record = { schemaVersion: "v4-full-text-resource-v1", category: "literature_document", accessLevel: "full_text",
    readingStatus: "available_not_read", sourceIdentity: "arXiv:2501.00001" };
  const directory = directoryFor(f); assert.ok(directory.sourceRows.length); assert.deepEqual(directory.contractIdentityMatches, []);
  assert.match(directory.guidance.join(" "), /excludes resource descriptors/);
});

test("match rows are bounded metadata with explicit omissions, never embedded text or a negative verdict", () => {
  const f = fixture(); f.artifacts = [...Array.from({ length: 160 }, (_, i) => ({ ...f.document, id: `external:copy-${i}` })), f.contract];
  f.reads = f.artifacts.map(artifact => artifact.id);
  const directory = directoryFor(f);
  assert.equal(directory.contractIdentityMatches?.length, 128); assert.equal(directory.omittedRows.contractIdentityMatches, 32);
  assert.ok(!JSON.stringify(directory.contractIdentityMatches).includes("Synthetic original text"));
  assert.ok(!JSON.stringify(directory.contractIdentityMatches).includes("contentBase64"));
  assert.match(directory.guidance.join(" "), /absent row is not a mismatch verdict/);
  assert.match(directory.guidance.join(" "), /Historical rejection diagnostics are retained history/);
  assert.match(directory.guidance.join(" "), /No row proves actual reading, required access, scientific usability, support or a full stage-validation pass/);
  assert.match(directory.guidance.join(" "), /never engine-observed retrieval or latest-version authority/);
});

test("verified engine aliases use the existing receipt gate, preserve injected provenance, and reject missing/unread/forged roots", async () => {
  const f = fixture(), scope = "a".repeat(64), plan = [{ id: "paper", provider: "arxiv" as const, query: "2501.00001v2" }];
  const engine = (id: string, record: Record<string, unknown>) => ({ ...researchFixtureArtifact("external_evidence",
    { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", sourceInputFingerprint: "b".repeat(64), record }, "data_auto_acquisition", id), author: "local_mechanical" as const });
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: plan }, { transport: { mode: "injected_test",
    send: async () => new Response(String.raw`\documentclass{article}\begin{document}Synthetic text.\end{document}`) } });
  const policy = engine("policy:full-text", workspaceFullTextPolicyRecord(true));
  const pending: V4PendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", stageId: "data_auto_acquisition", tool: "arxiv_full_text", attemptId: "test-only",
    inputFingerprint: "b".repeat(64), responseSha256: "c".repeat(64), policyArtifactId: policy.id, policySha256: policy.sha256, queries: plan };
  const binding = workspaceToolReceiptBinding(pending, "completed");
  const root = engine("retrieval:root", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding: binding, retrievalResult: result });
  const document = engine("retrieval:document", { ...result.evidenceRecords[0], workspaceToolBinding: binding });
  const artifacts = [researchFixtureArtifact("source_seed", { sourceScopeSha256: scope }, "reference_intake", "source-scope"), policy, root, document, f.contract];
  const reads = artifacts.map(a => a.id), directory = dataAssessmentDirectory(artifacts, reads);
  assert.equal(directory.contractIdentityMatches?.[0].matchKind, "verified_engine_full_text");
  assert.equal(directory.contractIdentityMatches?.[0].recordedAcquisition, "injected_test_not_live");
  assert.equal(directory.contractIdentityMatches?.[0].liveRetrievalByApplication, false);
  assert.deepEqual(dataAssessmentDirectory(artifacts.filter(a => a !== root), reads).contractIdentityMatches, []);
  assert.deepEqual(dataAssessmentDirectory(artifacts, reads.filter(id => id !== root.id)).contractIdentityMatches, []);
  root.content.admission = "operator_supplied"; rehash(root);
  assert.deepEqual(dataAssessmentDirectory(artifacts, reads).contractIdentityMatches, []);
});
