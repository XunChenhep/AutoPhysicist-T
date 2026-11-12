/** Pure synthetic archive/transport fixtures only. No real HTTP, model, filesystem or task. */
import assert from "node:assert/strict";
import test from "node:test";
import { descriptor, isFullTextResourceArtifact, readResourceFiles, validatedFullTextResources,
  FULL_TEXT_RESOURCE_SCHEMA, FULL_TEXT_RESOURCE_INDEX_SCHEMA } from "../src/v4/fullTextResources.js";
import { workspaceFullTextPolicyRecord } from "../src/v4/workspaceToolRequests.js";
import { fixture, create, append, admitted, engine, rehash, hash, rec, tex, part, type Fixture } from "./helpers/v4FullTextResourceFixture.js";

test("saved full-text failure becomes a lossless separate library and complete available-not-read descriptors without HTTP or state changes", async () => {
  const f = await fixture(), before = structuredClone({ session: f.session, stored: f.storedOutcome, blob: f.blobRef }), calls = f.calls();
  const records = create(f);
  assert.deepEqual(create(f), records, "Identities and content remain deterministic for safe resume.");
  assert.deepEqual({ session: f.session, stored: f.storedOutcome, blob: f.blobRef }, before); assert.equal(f.calls(), calls);
  assert.equal(records.index.record.schemaVersion, FULL_TEXT_RESOURCE_INDEX_SCHEMA); assert.equal(records.resources.length, 2);
  assert(!JSON.stringify(records).includes("contentBase64")); assert(!JSON.stringify(records).includes("rawResponse"));
  assert(!JSON.stringify(records).includes("SUPPORTING_INVENTORY_ONLY")); assert(!JSON.stringify(records).includes("BINARY_ORIGINAL_NOT_READ"));
  for (const item of [records.index, ...records.resources]) {
    assert(item.requestId.length <= 160); assert.equal(item.artifactId, `external:${hash(item.requestId)}`);
  }
  for (const item of records.resources) {
    assert.equal(item.record.schemaVersion, FULL_TEXT_RESOURCE_SCHEMA); assert.equal(item.record.accessLevel, "full_text");
    assert.equal(item.record.readingStatus, "available_not_read"); assert.equal(item.record.text, undefined); assert.equal(item.record.contentBase64, undefined);
    assert.equal(item.record.liveRetrievalByApplication, false); assert.equal(item.record.acquisition, "injected_test_not_live");
    assert.match(JSON.stringify(item.record.limitations), /not that an API has read/);
  }
  assert.equal(records.resources[0].record.sourceIdentity, "2501.00001"); assert.equal(records.resources[0].record.sourceUrl, "https://arxiv.org/abs/2501.00001v3");
  assert.deepEqual(rec(records.resources[0].record.resourceBinding).dataNeedIds, ["D1"]);
  assert.deepEqual(rec(records.resources[0].record.resourceBinding).storedOutcomeBlob, f.blobRef);
});

test("whole library inventory is required; separately admitted complete descriptors recover all exact source file texts", async () => {
  const f = await fixture(), records = create(f); append(f, records.index);
  assert.deepEqual(validatedFullTextResources(f.session.artifacts), []);
  append(f, records.resources[0]); assert.deepEqual(validatedFullTextResources(f.session.artifacts), []);
  append(f, records.resources[1]); const before = structuredClone(f.session.artifacts), resources = validatedFullTextResources(f.session.artifacts);
  assert.equal(resources.length, 2); assert.deepEqual(f.session.artifacts, before);
  for (const [index, resource] of resources.entries()) {
    assert.equal(isFullTextResourceArtifact(resource.artifact), true);
    assert.deepEqual(descriptor(resource), resource.record); assert.equal(descriptor(resource).text, undefined);
    assert.equal(resource.projectionText, f.storedOutcome.retrievalResult.evidenceRecords[index].text);
    assert.deepEqual(readResourceFiles(resource), JSON.parse(resource.projectionText).files);
    const files = readResourceFiles(resource);
    assert.deepEqual(files.map(file => file.fileName), ["main.tex", "part.tex"]); // ref.bib is an inventory-only supporting member (bibliography data)
    assert.deepEqual(files.map(file => file.text), [tex, part]);
    files[0].text = "mutated caller copy"; descriptor(resource).title = "mutated descriptor copy";
    assert.equal(readResourceFiles(resource)[0].text, tex); assert.equal(descriptor(resource).title, resource.record.title);
    const damaged = structuredClone(resource); damaged.projectionText += " "; assert.throws(() => readResourceFiles(damaged), /projection bytes\/hash changed/);
  }
});

test("partial HTTP acquisition makes resources only for acquired documents and retains every failed observation", async () => {
  const f = await fixture({ unavailableSecond: true }), { records } = admitted(f);
  assert.equal(records.resources.length, 1); assert.equal(validatedFullTextResources(f.session.artifacts).length, 1);
  assert.equal((rec(records.index.record.receiptMetadata).observations as unknown[]).length, 2);
  assert.equal(rec((rec(records.index.record.receiptMetadata).observations as unknown[])[1]).status, "unavailable");
});

test("six-document library preserves each identity without minting per-paper HTTP or API budget allowances", async () => {
  const f = await fixture({ count: 6 }), calls = f.calls(), { records } = admitted(f);
  assert.equal(records.resources.length, 6); assert.equal(validatedFullTextResources(f.session.artifacts).length, 6); assert.equal(f.calls(), calls);
  assert.equal(f.storedOutcome.outcome, "failed"); assert.equal(f.session.attempts[0].workspaceToolCompletion?.outcome, "failed");
});

for (const [name, mutate] of [
  ["raw saved blob hash", (f: Fixture) => { f.blobRef.sha256 = "f".repeat(64); }],
  ["raw saved blob byte length", (f: Fixture) => { f.blobRef.byteLength++; }],
  ["stored source projection", (f: Fixture) => { f.storedOutcome.retrievalResult.evidenceRecords[0].text += "invented"; }],
  ["stored original HTTP bytes", (f: Fixture) => { f.storedOutcome.retrievalResult.receipt.observations[0].acquisitionReceipt!.http.observations[0].rawResponse.contentBase64 = "YQ=="; }],
  ["current session", (f: Fixture) => { f.session.id += "other"; }],
  ["claim identity", (f: Fixture) => { f.claimId += "other"; }],
  ["root content hash", (f: Fixture) => { f.root.sha256 = "f".repeat(64); }],
  ["root result hash", (f: Fixture) => { rec(rec(f.root.content.record).unadmittedRetrieval).resultSha256 = "f".repeat(64); rehash(f.root); }],
  ["root result byte length", (f: Fixture) => { rec(rec(f.root.content.record).unadmittedRetrieval).resultBytes = 1; rehash(f.root); }],
  ["root requested plan", (f: Fixture) => { rec(rec(f.root.content.record).unadmittedRetrieval).queries = [{ id: "paper-1", provider: "arxiv", query: "2501.00009" }]; rehash(f.root); }],
  ["operator supplied root", (f: Fixture) => { f.root.content.admission = "operator_supplied"; rehash(f.root); }],
  ["forged root author", (f: Fixture) => { f.root.author = "externally_supplied"; }],
  ["missing failed tool completion", (f: Fixture) => { delete f.session.attempts[0].workspaceToolCompletion; }],
  ["completed instead of failed tool outcome", (f: Fixture) => { f.session.attempts[0].workspaceToolCompletion!.outcome = "completed"; }],
  ["different completed receipt inventory", (f: Fixture) => { f.session.attempts[0].workspaceToolCompletion!.receiptArtifactIds.push("other"); }],
  ["different original response", (f: Fixture) => { f.session.attempts[0].responseSha256 = "f".repeat(64); }],
  ["unaccepted Data Contract", (f: Fixture) => { f.session.stages.data_contract.status = "not_started"; }],
  ["different accepted contract id", (f: Fixture) => { f.session.stages.data_contract.acceptedArtifactIds = ["other"]; }],
  ["different source scope", (f: Fixture) => { f.source.content.sourceScopeSha256 = "f".repeat(64); rehash(f.source); }],
  ["missing full-text policy", (f: Fixture) => { f.session.artifacts = f.session.artifacts.filter(item => item !== f.policy); }],
  ["disabled original policy", (f: Fixture) => { f.policy.content.record = workspaceFullTextPolicyRecord(false); rehash(f.policy); }],
  ["contracted different arXiv version", (f: Fixture) => { rec((f.contract.content.requirements as unknown[])[0]).sourceIdentity = "arXiv:2501.00001v2"; rehash(f.contract); }],
  ["metadata-only Data Contract", (f: Fixture) => { rec((f.contract.content.requirements as unknown[])[0]).requiredAccess = "metadata"; rehash(f.contract); }],
] as const) test(`resource creation rejects ${name}`, async () => { const f = await fixture(); mutate(f); assert.throws(() => create(f)); });

type Admitted = ReturnType<typeof admitted>;
for (const [name, mutate] of [
  ["operator descriptor", (_f: Fixture, a: Admitted) => { a.resources[0].content.admission = "operator_supplied"; rehash(a.resources[0]); }],
  ["externally supplied descriptor author", (_f: Fixture, a: Admitted) => { a.resources[0].author = "externally_supplied"; }],
  ["operator library", (_f: Fixture, a: Admitted) => { a.library.content.admission = "operator_supplied"; rehash(a.library); }],
  ["changed descriptor hash", (_f: Fixture, a: Admitted) => { a.resources[0].sha256 = "f".repeat(64); }],
  ["changed descriptor source identity", (_f: Fixture, a: Admitted) => { rec(a.resources[0].content.record).sourceIdentity = "2501.00009"; rehash(a.resources[0]); }],
  ["changed linked root hash", (f: Fixture) => { rec(f.root.content.record).error = "changed"; rehash(f.root); }],
  ["missing linked root", (f: Fixture) => { f.session.artifacts = f.session.artifacts.filter(item => item !== f.root); }],
  ["missing linked contract", (f: Fixture) => { f.session.artifacts = f.session.artifacts.filter(item => item !== f.contract); }],
  ["missing library", (f: Fixture, a: Admitted) => { f.session.artifacts = f.session.artifacts.filter(item => item !== a.library); }],
  ["duplicate descriptor id", (f: Fixture, a: Admitted) => { f.session.artifacts.push(structuredClone(a.resources[0])); }],
  ["extra operator lookalike in library", (f: Fixture, a: Admitted) => { const copy = structuredClone(a.resources[0]); copy.id = "operator:injected"; copy.content.admission = "operator_supplied"; rehash(copy); f.session.artifacts.push(copy); }],
  ["truncated complete projection", (_f: Fixture, a: Admitted) => { rec((rec(a.library.content.record).resources as unknown[])[0]).text = "{}"; rehash(a.library); }],
  ["changed projected text hash", (_f: Fixture, a: Admitted) => { rec((rec(a.library.content.record).resources as unknown[])[0]).textSha256 = "f".repeat(64); rehash(a.library); }],
  ["changed resolved observation", (_f: Fixture, a: Admitted) => { rec((rec(rec(a.library.content.record).receiptMetadata).observations as unknown[])[0]).resolvedId = "2501.00001v9"; rehash(a.library); }],
  ["fake live transport upgrade", (_f: Fixture, a: Admitted) => { rec(rec(a.library.content.record).receiptMetadata).transportMode = "live"; rehash(a.library); }],
] as const) test(`resource validation rejects ${name}`, async () => {
  const f = await fixture(), a = admitted(f); mutate(f, a); assert.deepEqual(validatedFullTextResources(f.session.artifacts), []);
});

test("later disabled policy does not rewrite immutable permission provenance of the earlier already-downloaded sources", async () => {
  const f = await fixture(); admitted(f); f.session.artifacts.push(engine("policy:disabled-later", workspaceFullTextPolicyRecord(false)));
  assert.equal(validatedFullTextResources(f.session.artifacts).length, 2);
});

test("successful cost-routed full text stays acquired but unread, with exact complete immutable originals and no invented failure", async () => {
  const f = await fixture({ proactiveRouting: true, textChars: 40000 });
  const before = structuredClone(f.session), { resources } = admitted(f);
  assert.equal(f.storedOutcome.outcome, "completed"); assert.equal(f.storedOutcome.error, undefined);
  assert.equal(rec(f.root.content.record).error, undefined);
  assert.equal(f.session.attempts[0].workspaceToolCompletion!.outcome, "completed");
  const validated = validatedFullTextResources(f.session.artifacts); assert.equal(validated.length, 2);
  validated.forEach((resource, index) => {
    assert.deepEqual(readResourceFiles(resource), JSON.parse(f.storedOutcome.retrievalResult.evidenceRecords[index].text).files);
    assert.equal(rec(resources[index].content.record).readingStatus, "available_not_read");
  });
  assert.deepEqual(f.session.attempts, before.attempts); assert.deepEqual(f.session.stages, before.stages);
});

for (const [name, mutate] of [
  ["capacity waiver", (f: Fixture) => { rec(rec(rec(f.root.content.record).unadmittedRetrieval).routingPolicy).inputAllowance = 1000000; rehash(f.root); }],
  ["false failure", (f: Fixture) => { rec(f.root.content.record).error = "Download failed"; rehash(f.root); }],
  ["missing declared route", (f: Fixture) => { delete rec(rec(f.root.content.record).unadmittedRetrieval).routingPolicy; rehash(f.root); }],
  ["different completion", (f: Fixture) => { f.session.attempts[0].workspaceToolCompletion!.outcome = "failed"; }],
] as const) test(`successful resource routing rejects ${name}`, async () => {
  const f = await fixture({ proactiveRouting: true, textChars: 40000 }); mutate(f); assert.throws(() => create(f));
});
