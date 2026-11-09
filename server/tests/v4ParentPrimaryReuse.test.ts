/** Exact synthetic bytes only: no model/network calls or scientific acceptance. */
import assert from "node:assert/strict";
import test from "node:test";
import { acquisitionHash } from "../src/v4/acquisitionHttp.js";
import { buildParentPrimaryReuseArtifacts, createParentPrimaryBindingRecords, parentPrimaryReuseClaimIds,
  validatedParentPrimaryResources, validateParentPrimaryReuseStructure, PARENT_PRIMARY_REUSE_MANIFEST_KIND } from "../src/v4/parentPrimaryReuse.js";
import { resourceMatchesDataRequirement, validatedFullTextResources, readResourceFiles } from "../src/v4/fullTextResources.js";
import { validatedReadingNotes, isFullTextLibrary, prepareFullTextReading } from "../src/v4/fullTextReading.js";
import { dataAssessmentDirectory } from "../src/v4/dataAssessmentBindings.js";
import { scientificReferences, selectResearchContext } from "../src/v4/researchContext.js";
import { parentPrimaryFixture, rehashPrimaryArtifact as rehash } from "./helpers/v4ParentPrimaryReuseFixture.js";
import { engine, rec } from "./helpers/v4FullTextResourceFixture.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";

async function admitted() {
  const f = await parentPrimaryFixture(), additions = buildParentPrimaryReuseArtifacts(f.child, f.input, [f.parent], f.receipts);
  f.child.artifacts.push(...additions); f.child.revision++;
  return { ...f, additions };
}
function setContract(f: Awaited<ReturnType<typeof admitted>>, identities = ["arXiv:2501.00001v3", "https://arxiv.org/pdf/2501.00002v1.pdf"]) {
  const contract = structuredClone(f.contract);
  contract.content.requirements = identities.map((sourceIdentity, i) => ({ dataNeedId: `NEW${i + 1}`, sourceIdentity, requiredAccess: "full_text" })); rehash(contract);
  f.child.artifacts.push(contract); f.child.stageId = "data_auto_acquisition";
  f.child.stages.data_contract = { ...f.child.stages.data_contract, status: "accepted", acceptedArtifactIds: [contract.id] };
  return contract;
}
function appendBindings(f: Awaited<ReturnType<typeof admitted>>) {
  const records = createParentPrimaryBindingRecords(f.child);
  for (const item of records) f.child.artifacts.push(engine(item.artifactId, item.record));
  return records;
}

test("direct parent primary admission is immutable, bounded, stable, precontract and idempotent", async () => {
  const f = await parentPrimaryFixture(), before = structuredClone(f), additions = buildParentPrimaryReuseArtifacts(f.child, f.input, [f.parent], f.receipts);
  assert.deepEqual(f, before); assert.equal(additions.length, 4); assert.equal(additions[0].kind, PARENT_PRIMARY_REUSE_MANIFEST_KIND);
  assert.deepEqual(parentPrimaryReuseClaimIds(f.parent, f.input.sourceArtifactIds), [f.claim.id]);
  f.child.artifacts.push(...additions); f.child.revision++;
  assert.deepEqual(buildParentPrimaryReuseArtifacts(f.child, f.input, [f.parent], f.receipts), []);
  assert.doesNotThrow(() => validateParentPrimaryReuseStructure(f.child));
  const resources = validatedFullTextResources(f.child.artifacts); assert.equal(resources.length, 2);
  assert.equal(f.child.artifacts.filter(isFullTextLibrary).length, 1);
  assert.equal(validatedReadingNotes(f.child.artifacts).length, 0);
  assert(!f.child.artifacts.some(a => a.kind === "data_contract" || a.kind === "full_text_reading_note"));
  for (const [index, resource] of resources.entries()) {
    assert.equal(resource.record.readingStatus, "available_not_read"); assert.equal(resource.record.resourceBinding.contractArtifactId, "");
    assert.equal(resource.currentDataSupplyBinding, undefined); assert.deepEqual(resource.record.resourceBinding.dataNeedIds, []);
    assert.deepEqual(readResourceFiles(resource), JSON.parse(String(rec(f.originals[index].content.record).text)).files);
    const references: string[] = []; scientificReferences(resource.libraryArtifact.content, id => references.push(id)); assert.deepEqual(references, []);
  }
  const directory = dataAssessmentDirectory(f.child.artifacts, f.child.artifacts.map(a => a.id));
  assert(directory.sourceRows.some(r => r.sourceIdentity === "2501.00001v3"));
  const request = { stageId: "data_need_check", artifacts: f.child.artifacts, dataSupplyPolicy: f.child.dataSupplyPolicy,
    subject: { kind: "research_target", artifactId: "research_target_contract:research_contract_bundle" } } as V4ProviderRequest;
  assert.equal(prepareFullTextReading(request, 1000), null);
  const selected = selectResearchContext({ ...request, sessionId: f.child.id });
  assert(!selected.artifacts.some(isFullTextLibrary));
});

test("current contract gets an adapter without changing descriptors or granting reading", async () => {
  const f = await admitted(), originalDescriptors = structuredClone(f.additions), resourcesBefore = validatedFullTextResources(f.child.artifacts);
  const contract = setContract(f), before = structuredClone(f.child), first = createParentPrimaryBindingRecords(f.child);
  assert.deepEqual(f.child, before); assert.equal(first.length, 1);
  assert.deepEqual(appendBindings(f), first); assert.deepEqual(createParentPrimaryBindingRecords(f.child), first);
  assert.deepEqual(f.child.artifacts.filter(a => a.id.startsWith("parent-primary:")), originalDescriptors);
  const resources = validatedFullTextResources(f.child.artifacts); assert.equal(resources.length, resourcesBefore.length);
  for (const [i, resource] of resources.entries()) {
    assert.equal(resource.artifact.id, resourcesBefore[i].artifact.id);
    assert.equal(resource.currentDataSupplyBinding?.contractArtifactSha256, contract.sha256);
    assert(resourceMatchesDataRequirement(resource, `NEW${i + 1}`, (contract.content.requirements as Record<string, unknown>[])[i], contract));
    assert(!resourceMatchesDataRequirement(resource, `NEW${i + 1}`, (contract.content.requirements as Record<string, unknown>[])[i], { ...contract, sha256: "0".repeat(64) }));
  }
  assert.equal(validatedReadingNotes(f.child.artifacts).length, 0);
  assert.equal(f.child.totalRequests, 0); assert.deepEqual(f.child.attempts, []);
});

test("adapter matches explicit child source ID and raw hash, while a different version grants no binding", async () => {
  const f = await admitted(), resources = validatedFullTextResources(f.child.artifacts);
  setContract(f, [resources[0].artifact.id, String(rec(f.originals[1].content.record).rawSha256)]);
  assert.equal(appendBindings(f).length, 1);
  assert(validatedFullTextResources(f.child.artifacts).every(r => r.currentDataSupplyBinding?.dataNeedIds.length === 1));
  const other = await admitted(); setContract(other, ["2501.00001v999", "2501.00002v999"]);
  assert.deepEqual(createParentPrimaryBindingRecords(other.child), []);
  assert(validatedFullTextResources(other.child.artifacts).every(r => !r.currentDataSupplyBinding));
});

for (const changed of ["outcome-bytes", "claim", "pending", "original-bytes", "old-contract", "old-descriptor", "wrong-parent", "duplicate-input", "used-child", "held-child"] as const)
  test(`trusted admission rejects ${changed}`, async () => {
    const f = await parentPrimaryFixture();
    if (changed === "outcome-bytes") f.receipts[0].outcomeJson += " ";
    if (changed === "claim") f.receipts[0].claim.checkpointFingerprint = "0".repeat(64);
    if (changed === "pending") {
      const stored = JSON.parse(f.receipts[0].outcomeJson); stored.pending.queries[0].query = "2501.00001v999";
      f.receipts[0].outcomeJson = JSON.stringify(stored); f.receipts[0].claim.receipt!.sha256 = acquisitionHash(f.receipts[0].outcomeJson); f.receipts[0].claim.receipt!.byteLength = Buffer.byteLength(f.receipts[0].outcomeJson);
    }
    if (changed === "original-bytes") { rec(f.originals[0].content.record).text = "altered"; rehash(f.originals[0]); }
    if (changed === "old-contract") { (f.contract.content.requirements as Record<string, unknown>[])[0].sourceIdentity = "2501.00001v999"; rehash(f.contract); }
    if (changed === "old-descriptor") { rec(rec(f.descriptors[1].content.record).resourceBinding).contractArtifactSha256 = "0".repeat(64); rehash(f.descriptors[1]); }
    if (["original-bytes", "old-contract", "old-descriptor"].includes(changed)) {
      // Authenticate this deliberately damaged parent snapshot; original receipt/descriptor integrity must still reject it.
      const snapshot = acquisitionHash(JSON.stringify(f.parent)); f.child.forkedFrom!.sourceSnapshotSha256 = snapshot; f.input.sourceSnapshotSha256 = snapshot;
      const origin = f.child.artifacts.find(a => a.kind === "forked_checkpoint_record")!; origin.content = structuredClone(f.child.forkedFrom!) as unknown as Record<string, unknown>; rehash(origin);
    }
    if (changed === "wrong-parent") f.input.sourceRevision++;
    if (changed === "duplicate-input") f.input.sourceArtifactIds.push(f.input.sourceArtifactIds[0]);
    if (changed === "used-child") f.child.totalRequests = 1;
    if (changed === "held-child") f.child.dataStageHold = { schemaVersion: "v4-data-stage-hold-v1", stageId: f.child.stageId, at: f.child.createdAt, reason: "Synthetic hold", recovery: "retry_preparation" };
    assert.throws(() => buildParentPrimaryReuseArtifacts(f.child, f.input, [f.parent], f.receipts));
  });

for (const changed of ["missing-library", "missing-resource", "closure", "operator", "descriptor-version", "manifest", "current-contract", "current-adapter"] as const)
  test(`persisted resources fail closed for ${changed}`, async () => {
    const f = await admitted();
    if (changed === "current-contract" || changed === "current-adapter") {
      const contract = setContract(f); appendBindings(f);
      if (changed === "current-contract") { contract.content.changed = true; rehash(contract); }
      else { const adapter = f.child.artifacts.at(-1)!; rec(adapter.content.record).contractArtifactSha256 = "0".repeat(64); rehash(adapter); }
    }
    const library = f.child.artifacts.find(isFullTextLibrary)!, resource = f.child.artifacts.find(a => a.id.startsWith("parent-primary:resource:"))!;
    if (changed === "missing-library") f.child.artifacts = f.child.artifacts.filter(a => a !== library);
    if (changed === "missing-resource") f.child.artifacts = f.child.artifacts.filter(a => a !== resource);
    if (changed === "closure") { rec(library.content.record).originalClosureJson = "{}"; rehash(library); }
    if (changed === "operator") { resource.content.admission = "operator_supplied"; rehash(resource); }
    if (changed === "descriptor-version") { rec(rec(resource.content.record).resourceBinding).resolvedId = "2501.00001v999"; rehash(resource); }
    if (changed === "manifest") { f.additions[0].content.sessionId = "v4-other-child"; rehash(f.additions[0]); }
    assert.throws(() => validateParentPrimaryReuseStructure(f.child)); assert.deepEqual(validatedParentPrimaryResources(f.child.artifacts), []);
  });

test("historical reading identities and later child ownership cannot acquire current authority", async () => {
  const f = await admitted(), historical: V4Artifact = { id: "reading:parent-old", stageId: "data_intake_validation", kind: "full_text_reading_note", author: "externally_supplied",
    sha256: "", content: { schemaVersion: "v4-full-text-reading-result-v2", notes: [{ resourceArtifactId: f.descriptors[1].id, completion: "complete" }], readingBinding: { attemptId: "parent-old" } } };
  rehash(historical); f.child.artifacts.push(historical);
  assert.equal(validatedReadingNotes(f.child.artifacts).length, 0);
  assert.throws(() => validateParentPrimaryReuseStructure({ ...f.child, id: "v4-another-child" }));
});

test("an existing complete child source conflicts across URL/version spellings, but metadata is not acquired full text", async () => {
  const f = await parentPrimaryFixture();
  const duplicate = engine("external:other-id", { schemaVersion: "v4-program-evidence-record-v1", category: "literature_document", accessLevel: "full_text",
    provider: "arxiv", sourceUrl: "https://arxiv.org/pdf/2501.00001v99.pdf" }, "data_need_check");
  f.child.artifacts.push(duplicate);
  assert.throws(() => buildParentPrimaryReuseArtifacts(f.child, f.input, [f.parent], f.receipts), /conflicts/);
  rec(duplicate.content.record).accessLevel = "metadata"; rehash(duplicate);
  assert.equal(buildParentPrimaryReuseArtifacts(f.child, f.input, [f.parent], f.receipts).length, 4);
});

test("full-session validation requires the adapter's current contract to remain accepted", async () => {
  const f = await admitted(); setContract(f); appendBindings(f); f.child.stages.data_contract.status = "failed";
  assert.throws(() => validateParentPrimaryReuseStructure(f.child), /accepted current Data Contract/);
});
