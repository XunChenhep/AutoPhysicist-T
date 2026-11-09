/** Pure synthetic documentary fixtures: no provider, network, source reading or scientific acceptance. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { FORKED_CHECKPOINT_SCHEMA, FORKED_CHECKPOINT_KIND, FORKED_CHECKPOINT_ORIGIN_ID } from "../src/v4/forkedCheckpoint.js";
import { scientificReferences } from "../src/v4/researchContext.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { DATA_SUPPLY_BINDING } from "../src/v4/dataSupplyPolicy.js";
import { buildSupplementHistoryArtifacts, supplementHistoryDirectory, validateSupplementHistoryArtifacts, validateSupplementHistoryStructure,
  SUPPLEMENT_HISTORY_RECORD_KIND, SUPPLEMENT_HISTORY_MANIFEST_KIND, SUPPLEMENT_HISTORY_MAX_BYTES, type SupplementHistoryInput } from "../src/v4/supplementHistory.js";
import type { V4Artifact, V4Session } from "../src/v4/types.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}`
    : JSON.stringify(value) ?? "null";
function artifact(id: string, kind: string, content: Record<string, unknown>, stageId = "final_report"): V4Artifact {
  return { id, kind, stageId, author: "externally_supplied", content, sha256: sha(canonical(content)) };
}
/** Only structural fork fields are exercised here; lifecycle tests supply complete controller-created sessions. */
function fixture(extra: V4Artifact[] = [], stageId = "data_need_check") {
  const prefix = artifact("research_target_contract:research_contract_bundle", "research_contract_bundle", { target: "synthetic unchanged target" }, "research_target_contract");
  const facts = artifact("final_report:retrieval_operational_facts", "retrieval_operational_facts", {
    facts: { operations: [{ queries: [{ requestedId: "9999.00001", resolvedId: "9999.00001v7", sourceUrl: "https://example.test/original" }] }] },
    untouchedText: "Exact unicode 原件\r\n ", evidenceIds: ["unimported-parent-reference"] });
  const reading = artifact("reading:synthetic", "full_text_reading_note", { readingBinding: { resourceId: "parent-resource" },
    notes: [{ sourceIdentity: "different-source-v3", completion: "complete", readingStatus: "read_with_limitations", findings: "Synthetic unchanged historical authored finding." }] });
  const parent = { id: "v4-synthetic-parent", revision: 51, status: "terminal", terminal: { kind: "evidence_insufficient" }, totalRequests: 9,
    attempts: [], artifacts: [prefix, facts, reading, ...extra] } as unknown as V4Session;
  const sourceSnapshotSha256 = sha(JSON.stringify(parent));
  const lineage: NonNullable<V4Session["forkedFrom"]> = { schemaVersion: FORKED_CHECKPOINT_SCHEMA, sourceSessionId: parent.id, sourceRevision: parent.revision,
    sourceSnapshotSha256, sourceStatus: parent.status, sourceTerminalKind: parent.terminal!.kind, checkpointStageId: "research_target_contract", startStageId: stageId,
    requestIdSha256: sha("synthetic-fork"), createdAt: 1, inheritedArtifacts: [{ id: prefix.id, sha256: prefix.sha256 }], sourceTotalRequests: 9,
    sourceAttemptCount: 0, budgetReset: true, notice: "Synthetic fixture lineage." };
  const origin = artifact(FORKED_CHECKPOINT_ORIGIN_ID, FORKED_CHECKPOINT_KIND, structuredClone(lineage) as unknown as Record<string, unknown>, stageId);
  origin.author = "local_mechanical";
  const child = { id: "v4-synthetic-child", revision: 0, forkedFrom: lineage, status: "paused", forwardOperatorPaused: true, stageId,
    dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING }, dataSupplyPolicy: { ...DATA_SUPPLY_BINDING },
    terminal: null, totalRequests: 0, attempts: [], commands: [], activeAttemptId: null, activeCommandKey: null, artifacts: [structuredClone(prefix), origin] } as unknown as V4Session;
  const input: SupplementHistoryInput = { expectedRevision: 0, requestId: "history-import", sourceSessionId: parent.id, sourceRevision: parent.revision,
    sourceSnapshotSha256, artifactIds: [facts.id, reading.id, ...extra.map(a => a.id)] };
  return { parent, child, input, facts, reading };
}
function admitted(f = fixture()) {
  const added = buildSupplementHistoryArtifacts(f.child, f.input, [f.parent]);
  return { ...f, added, saved: { ...f.child, revision: 1, artifacts: [...f.child.artifacts, ...added] } };
}
function rehash(a: V4Artifact) { a.sha256 = sha(canonical(a.content)); }

test("history admission preserves exact complete parent objects without native authority, reference closure or mutations", () => {
  const f = fixture(), before = JSON.stringify(f), added = buildSupplementHistoryArtifacts(f.child, f.input, [f.parent]);
  assert.equal(JSON.stringify(f), before);
  assert.equal(added.length, 3);
  assert.equal(added.at(-1)!.kind, SUPPLEMENT_HISTORY_MANIFEST_KIND);
  for (const [i, a] of added.slice(0, -1).entries()) {
    const original = f.parent.artifacts.find(p => p.id === f.input.artifactIds[i])!;
    assert.equal(a.kind, SUPPLEMENT_HISTORY_RECORD_KIND); assert.equal(a.author, "local_mechanical");
    assert.equal(a.content.originalArtifactJson, JSON.stringify(original));
    assert.deepEqual(JSON.parse(String(a.content.originalArtifactJson)), original);
    assert.equal(a.content.originalArtifactJsonSha256, sha(JSON.stringify(original)));
    assert.notEqual(a.id, original.id); assert.equal(a.content.requiredResponse, true);
    const references: string[] = []; scientificReferences(a.content, id => references.push(id));
    assert.deepEqual(references, [], "nested historical evidence IDs remain inside an opaque complete string");
  }
  assert.doesNotThrow(() => validateSupplementHistoryArtifacts({ ...f.child, artifacts: [...f.child.artifacts, ...added] }, [f.parent]));
});

test("directory locates exact arbitrary source/version and historical reading fields without awarding access or science", () => {
  const f = admitted(), directory = supplementHistoryDirectory(f.saved.artifacts)!;
  assert.equal(directory.items.length, 2); assert.equal(directory.manifests.length, 1);
  const first = directory.items[0], second = directory.items[1];
  assert.deepEqual(first.knownFacts.find(v => v.field === "resolvedId"), { field: "resolvedId", value: "9999.00001v7", jsonPointer: "/content/facts/operations/0/queries/0/resolvedId" });
  assert(second.knownFacts.some(v => v.field === "completion" && v.value === "complete"));
  for (const item of directory.items) {
    assert.equal(item.currentReadingGranted, false); assert.equal(item.currentPrimaryResourceAdmissionGranted, false);
    const original = JSON.parse(String(f.saved.artifacts.find(a => a.id === item.artifactId)!.content.originalArtifactJson));
    for (const fact of item.knownFacts) assert.equal(fact.jsonPointer.slice(1).split("/").reduce((node, k) => node[k.replaceAll("~1", "/").replaceAll("~0", "~")], original), fact.value);
    assert(!item.knownFacts.some(v => ["findings", "untouchedText"].includes(v.field)));
  }
});

test("ordinary uploaded JSON never activates history, while orphan or externally authored history wrappers fail", () => {
  const f = admitted(), upload = artifact("external:operator", "external_evidence", { admission: "operator_supplied", record: { text: JSON.stringify(f.added) } });
  assert.equal(supplementHistoryDirectory([upload]), null);
  assert.doesNotThrow(() => validateSupplementHistoryStructure([upload]));
  assert.throws(() => supplementHistoryDirectory([f.added[0]]), /one history admission manifest/);
  const changed = structuredClone(f.saved.artifacts); changed.at(-1)!.author = "externally_supplied";
  assert.throws(() => supplementHistoryDirectory(changed), /non-mechanical/);
});

test("admission is exactly idempotent after revision or stage progress, and cannot be extended by another request", () => {
  const f = admitted();
  assert.deepEqual(buildSupplementHistoryArtifacts(f.saved, f.input, [f.parent]), []);
  const progressed = { ...f.saved, revision: 5, totalRequests: 1, stageId: "data_auto_acquisition", status: "ready" as const };
  assert.deepEqual(buildSupplementHistoryArtifacts(progressed, f.input, [f.parent]), []);
  assert.doesNotThrow(() => validateSupplementHistoryArtifacts(progressed, [f.parent]));
  assert.throws(() => buildSupplementHistoryArtifacts(f.saved, { ...f.input, artifactIds: [f.facts.id] }, [f.parent]), /different immutable content/);
  assert.throws(() => buildSupplementHistoryArtifacts(f.saved, { ...f.input, expectedRevision: 1 }, [f.parent]), /different immutable content/);
  assert.throws(() => buildSupplementHistoryArtifacts(f.saved, { ...f.input, requestId: "new-request", expectedRevision: 1 }, [f.parent]), /single immutable history admission/);
});

test("new admission enforces pristine paused data-stage state, exact child revision and no command or tool activity", () => {
  const f = fixture();
  for (const mutation of [
    (s: V4Session) => { s.status = "ready"; }, (s: V4Session) => { s.forwardOperatorPaused = false; },
    (s: V4Session) => { s.totalRequests = 1; }, (s: V4Session) => { s.attempts = [{} as never]; },
    (s: V4Session) => { s.activeAttemptId = "active"; }, (s: V4Session) => { s.activeCommandKey = "active"; },
    (s: V4Session) => { s.pendingWorkspaceTool = {} as never; }, (s: V4Session) => { s.commands = [{ status: "running" } as never]; },
    (s: V4Session) => { s.terminal = { kind: "evidence_insufficient" } as never; },
  ]) {
    const s = structuredClone(f.child); mutation(s);
    assert.throws(() => buildSupplementHistoryArtifacts(s, f.input, [f.parent]), /unused, explicitly paused/);
  }
  assert.throws(() => buildSupplementHistoryArtifacts(f.child, { ...f.input, expectedRevision: 2 }, [f.parent]), /exact current child revision/);
  const later = fixture([], "data_intake_validation");
  assert.throws(() => buildSupplementHistoryArtifacts(later.child, later.input, [later.parent]), /Data Need Check or Data Contract/);
  const contract = fixture([], "data_contract");
  assert.equal(buildSupplementHistoryArtifacts(contract.child, contract.input, [contract.parent]).length, 3);
});

test("parent provenance requires exact direct-parent snapshot and rejects unavailable, mutated or unrelated sources", () => {
  const f = fixture(), changed = structuredClone(f.parent); changed.revision++;
  assert.throws(() => buildSupplementHistoryArtifacts(f.child, f.input, []), /every exact frozen source/);
  assert.throws(() => buildSupplementHistoryArtifacts(f.child, f.input, [changed]), /source snapshot/);
  assert.throws(() => buildSupplementHistoryArtifacts(f.child, f.input, [f.parent, f.parent]), /unrelated source snapshot/);
  assert.throws(() => buildSupplementHistoryArtifacts(f.child, { ...f.input, sourceSessionId: "other-parent" }, [f.parent]), /exact direct fork parent/);
  const noFork = structuredClone(f.child); delete noFork.forkedFrom; noFork.artifacts.pop();
  assert.throws(() => buildSupplementHistoryArtifacts(noFork, f.input, []), /exact direct fork parent/);
});

test("input rejects paths, supplied content, extra keys, duplicate/missing IDs and record/count overflow", () => {
  const f = fixture();
  for (const key of ["path", "url", "body", "originalArtifactJson", "extra"]) assert.throws(() =>
    buildSupplementHistoryArtifacts(f.child, { ...f.input, [key]: "ignored-input-is-not-allowed" } as SupplementHistoryInput, [f.parent]), /no paths, URLs or supplied bodies/);
  for (const artifactIds of [[], [f.facts.id, f.facts.id], Array.from({ length: 65 }, (_, i) => `entry:${i}`)])
    assert.throws(() => buildSupplementHistoryArtifacts(f.child, { ...f.input, artifactIds }, [f.parent]), /1-64 unique artifact IDs/);
  assert.throws(() => buildSupplementHistoryArtifacts(f.child, { ...f.input, artifactIds: ["not-in-parent"] }, [f.parent]), /exactly one direct-parent artifact/);
  const duplicate = fixture([artifact("reading:synthetic", "anything", { content: "synthetic duplicate identity" })]);
  duplicate.input.artifactIds = ["reading:synthetic"];
  assert.throws(() => buildSupplementHistoryArtifacts(duplicate.child, duplicate.input, [duplicate.parent]), /exactly one direct-parent artifact/);
  const large = fixture([artifact("large:synthetic", "supporting", { text: "x".repeat(SUPPLEMENT_HISTORY_MAX_BYTES) })]);
  assert.throws(() => buildSupplementHistoryArtifacts(large.child, large.input, [large.parent]), /oversized/);
});

test("stored hash, selection, original bytes, parent authority and identity collisions cannot be repaired by changing wrapper hashes", () => {
  const f = admitted();
  const broken = structuredClone(f.saved); broken.artifacts.at(-3)!.content.originalArtifactJson += " ";
  assert.throws(() => validateSupplementHistoryStructure(broken.artifacts), /changed/);
  rehash(broken.artifacts.at(-3)!);
  assert.throws(() => validateSupplementHistoryStructure(broken.artifacts), /bytes or original identity changed/);
  const wrongOriginal = fixture(); wrongOriginal.parent.artifacts.at(-1)!.sha256 = "0".repeat(64);
  wrongOriginal.child.forkedFrom!.sourceSnapshotSha256 = sha(JSON.stringify(wrongOriginal.parent));
  wrongOriginal.input.sourceSnapshotSha256 = wrongOriginal.child.forkedFrom!.sourceSnapshotSha256;
  wrongOriginal.child.artifacts.at(-1)!.content = structuredClone(wrongOriginal.child.forkedFrom) as unknown as Record<string, unknown>;
  rehash(wrongOriginal.child.artifacts.at(-1)!);
  assert.throws(() => buildSupplementHistoryArtifacts(wrongOriginal.child, wrongOriginal.input, [wrongOriginal.parent]), /complete content hash/);
  const collision = fixture(); collision.child.artifacts.push(artifact(f.added[0].id, "unrelated_record", { untouched: true }, "data_need_check"));
  assert.throws(() => buildSupplementHistoryArtifacts(collision.child, collision.input, [collision.parent]), /identity already belongs/);
  const duplicate = structuredClone(f.saved); duplicate.artifacts.push(structuredClone(duplicate.artifacts.at(-1)!));
  assert.throws(() => validateSupplementHistoryStructure(duplicate.artifacts), /duplicated/);
});

test("self-consistent forged history still fails trusted-parent readback", () => {
  const f = admitted(), record = f.saved.artifacts.find(a => a.kind === SUPPLEMENT_HISTORY_RECORD_KIND)!;
  const original = JSON.parse(String(record.content.originalArtifactJson));
  original.content.facts.operations[0].queries[0].resolvedId = "9999.00001v99";
  original.sha256 = sha(canonical(original.content));
  const json = JSON.stringify(original);
  Object.assign(record.content, { originalArtifactJson: json, originalArtifactJsonSha256: sha(json), originalArtifactBytes: Buffer.byteLength(json), parentArtifactSha256: original.sha256 });
  rehash(record);
  const manifest = f.saved.artifacts.at(-1)!;
  Object.assign((manifest.content.selected as Record<string, unknown>[])[0], { artifactSha256: record.sha256, parentArtifactSha256: original.sha256 });
  rehash(manifest);
  assert.doesNotThrow(() => validateSupplementHistoryStructure(f.saved.artifacts));
  assert.throws(() => validateSupplementHistoryArtifacts(f.saved, [f.parent]), /complete artifact in the validated parent snapshot/);
});

test("critical historical records cannot be hidden by a selective import", () => {
  const review = artifact("review:synthetic", "independent_review", { status: "failed", findings: ["Synthetic adverse recorded finding."] });
  const downgrade = artifact("downgrade:synthetic", "workflow_downgrade", { kind: "evidence_insufficient" });
  const final = artifact("final:synthetic", "final_report", { summary: "Synthetic recorded final insufficiency." });
  const f = fixture([review, downgrade, final]);
  assert.equal(buildSupplementHistoryArtifacts(f.child, f.input, [f.parent]).length, 6);
  for (const omitted of f.input.artifactIds) {
    assert.throws(() => buildSupplementHistoryArtifacts(f.child, { ...f.input, artifactIds: f.input.artifactIds.filter(id => id !== omitted) }, [f.parent]),
      error => error instanceof Error && error.message.includes("critical parent records") && error.message.includes(JSON.stringify(omitted)));
  }
});

test("directory exposes only exact known parent reference targets missing from the import", () => {
  const dependency = artifact("parent:dependency", "external_evidence", { sourceIdentity: "source-original" });
  const referencing = artifact("review:dependencies", "derivation_review", { evidenceArtifactIds: [dependency.id, "unknown-no-such-parent"], prose: dependency.id,
    nested: { evidenceIds: [dependency.id] }, unrecognizedId: "unselected-other" });
  const f = fixture([dependency, referencing]); f.input.artifactIds = f.input.artifactIds.filter(id => id !== dependency.id);
  const directory = supplementHistoryDirectory(buildSupplementHistoryArtifacts(f.child, f.input, [f.parent]))!;
  const item = directory.items.find(i => i.parentArtifactId === referencing.id)!;
  assert.deepEqual(item.parentReferenceIds, [dependency.id]); assert.deepEqual(item.referenced_not_in_import, [dependency.id]);
  assert.equal(item.requiredResponse, true);
});

test("legacy session policy absence never silently enables the new history response contract", () => {
  for (const key of ["dataDerivationAssessmentPolicy", "dataSupplyPolicy"] as const) {
    const f = fixture(); delete f.child[key];
    assert.throws(() => buildSupplementHistoryArtifacts(f.child, f.input, [f.parent]), /legacy sessions are not upgraded/);
  }
});

test("the total original-byte ceiling applies across otherwise individually admissible records", () => {
  const chunk = "x".repeat(Math.floor(SUPPLEMENT_HISTORY_MAX_BYTES / 2));
  const f = fixture([artifact("large:first", "supporting", { text: chunk }), artifact("large:second", "supporting", { text: chunk })]);
  assert.throws(() => buildSupplementHistoryArtifacts(f.child, f.input, [f.parent]), /cumulative 64-record\/8-MiB history limit/);
  assert.equal(f.child.artifacts.length, 2, "pure builder leaves the child unchanged when the complete batch cannot be admitted");
});

test("exactly 64 complete records are admitted as one manifest without dropping content", () => {
  const f = fixture(Array.from({ length: 62 }, (_, i) => artifact(`small:${i}`, "supporting", { text: `Exact synthetic record ${i}.` })));
  const added = buildSupplementHistoryArtifacts(f.child, f.input, [f.parent]);
  assert.equal(added.length, 65); assert.equal(supplementHistoryDirectory(added)!.items.length, 64);
});

test("reading-chain resource and exact predecessor bindings remain visible without interpreting other strings as links", () => {
  const resource = artifact("resource:historical", "external_evidence", { sourceIdentity: "historical-original" });
  const unrelated = artifact("resource:unrelated", "external_evidence", { sourceIdentity: "unrelated-original" });
  const predecessor = artifact("reading:predecessor", "full_text_reading_note", { notes: [{ resourceArtifactId: resource.id, completion: "incomplete" }] });
  const reading = artifact("reading:continuation", "full_text_reading_note", {
    readingBinding: { resources: [{ resourceArtifactId: resource.id, resourceSha256: resource.sha256, files: [] }], prose: unrelated.id },
    notes: [{ resourceArtifactId: resource.id, completion: "complete", comparison: unrelated.id,
      supersedes: { artifactId: predecessor.id, artifactSha256: predecessor.sha256, resourceArtifactId: resource.id },
      arbitrary: { artifactId: unrelated.id, resourceArtifactId: unrelated.id } }],
    supersedes: { artifactId: unrelated.id, artifactSha256: unrelated.sha256, resourceArtifactId: unrelated.id },
    resourceArtifactId: unrelated.id,
  });
  const f = fixture([resource, unrelated, predecessor, reading]);
  f.input.artifactIds = f.input.artifactIds.filter(id => ![resource.id, unrelated.id].includes(id));
  const item = supplementHistoryDirectory(buildSupplementHistoryArtifacts(f.child, f.input, [f.parent]))!.items.find(i => i.parentArtifactId === reading.id)!;
  assert.deepEqual(item.parentReferenceIds, [predecessor.id, resource.id].sort());
  assert.deepEqual(item.referenced_not_in_import, [resource.id]);
});
