import assert from "node:assert/strict";
import test from "node:test";
import { bindDataAssessmentContent, dataAssessmentDirectory } from "../src/v4/dataAssessmentBindings.js";
import type { V4Artifact } from "../src/v4/types.js";
import { researchStageSchema } from "../src/v4/scientificSchemas.js";
import { validateResearchValue } from "../src/v4/scientificValidation.js";

function artifact(id: string, kind: string, content: Record<string, unknown>): V4Artifact {
  return { id, kind, stageId: kind, content, sha256: "a".repeat(64), author: "externally_supplied" };
}
function external(id: string, record: Record<string, unknown>): V4Artifact {
  return artifact(id, "external_evidence", { admission: "operator_supplied", record });
}
function fixture() {
  const data = external("external:data", { sourceIdentity: "dataset-v2", sourceUrl: "https://example.invalid/data/v2", rawSha256: "b".repeat(64),
    accessLevel: "numeric_payload", payload: { fit: [{ x: 1, y: 2 }], holdout: [{ x: 3, y: 4 }], "a/b~c": [5] } });
  const contract = artifact("data_contract:data_contract", "data_contract", { requirements: [
    { dataNeedId: "DATA-A", sourceIdentity: "dataset-v2", requiredAccess: "numeric_payload" },
    { dataNeedId: "DATA-B", sourceIdentity: "https://arxiv.org/abs/2002.02821v1", requiredAccess: "full_text" },
  ] });
  const artifacts = [data, contract];
  return { artifacts, data, contract, directory: dataAssessmentDirectory(artifacts, artifacts.map(item => item.id)) };
}

test("Data directory is current-read-only, unique, source-bound and does not mutate input", () => {
  const x = fixture(), before = structuredClone(x.artifacts);
  x.artifacts.push(external("unread", { sourceIdentity: "unseen", accessLevel: "numeric_payload", payload: [99] }));
  const directory = dataAssessmentDirectory(x.artifacts, before.map(item => item.id));
  assert.deepEqual(x.artifacts.slice(0, 2), before);
  assert.deepEqual(directory.requirementRows.map(row => row.dataNeedId), ["DATA-A", "DATA-B"]);
  assert.ok(directory.sourceRows.some(row => row.artifactId === x.data.id && row.identityField === "sourceIdentity" && row.sourceIdentity === "dataset-v2"));
  assert.ok(!JSON.stringify(directory).includes("unseen"));
  assert.ok(directory.selectorRows.some(row => row.selector === "/payload/fit"));
  assert.ok(!JSON.stringify(directory).includes('"x":1'));
});

test("duplicate read artifacts never receive selectable aliases or an arbitrary contract choice", () => {
  const x = fixture(); x.artifacts.push(structuredClone(x.data), structuredClone(x.contract));
  const directory = dataAssessmentDirectory(x.artifacts, x.artifacts.map(item => item.id));
  assert.deepEqual(directory.sourceRows, []); assert.deepEqual(directory.selectorRows, []);
  assert.equal(directory.contractArtifactId, null); assert.equal(directory.conflicts.length, 2);
  assert.ok(bindDataAssessmentContent("data_contract", {}, directory).issues.length > 0);
});

test("receipt, index and unadmitted external records are not scientific source choices", () => {
  const artifacts = [
    external("receipt", { accessLevel: "supporting_material", sourceIdentity: "not-a-scientific-source", text: "incidental envelope" }),
    external("index", { accessLevel: "full_text", schemaVersion: "v4-full-text-resource-index-v1" }),
    external("support", { accessLevel: "full_text", category: "supporting_document" }),
    artifact("unadmitted", "external_evidence", { record: { sourceIdentity: "no-admission", accessLevel: "full_text", text: "unknown" } }),
  ];
  const directory = dataAssessmentDirectory(artifacts, artifacts.map(item => item.id));
  assert.deepEqual(directory.sourceRows, []); assert.deepEqual(directory.selectorRows, []);
});

test("source aliases avoid existing short identities and never reinterpret literal sourceIdentity", () => {
  const data = external("S1", { sourceIdentity: "S2", sourceUrl: "S3", accessLevel: "numeric_payload", payload: [1] });
  const directory = dataAssessmentDirectory([data], [data.id]);
  assert.ok(directory.sourceRows.every(row => !["S1", "S2", "S3"].includes(row.ref)));
  const answer = { requirements: [{ dataNeedId: "DATA-A", sourceIdentity: "S2" }] };
  assert.deepEqual(bindDataAssessmentContent("data_contract", answer, directory), { content: answer, issues: [] });
});

test("Data Contract resolves only an explicitly selected sourceRef and preserves all scientific choices", () => {
  const x = fixture(), source = x.directory.sourceRows.find(row => row.identityField === "sourceUrl")!;
  const answer = { requirements: [{ dataNeedId: "DATA-A", sourceRef: source.ref, requiredAccess: "full_text", quantities: ["author choice"],
    independenceRequirement: "unresolved", fallbackBoundary: "retain insufficient evidence" }], scopeChanges: [] };
  const before = structuredClone(answer), result = bindDataAssessmentContent("data_contract", answer, x.directory);
  assert.deepEqual(answer, before); assert.deepEqual(result.issues, []);
  assert.deepEqual(result.content, { requirements: [{ dataNeedId: "DATA-A", sourceIdentity: source.sourceIdentity, requiredAccess: "full_text", quantities: ["author choice"],
    independenceRequirement: "unresolved", fallbackBoundary: "retain insufficient evidence" }], scopeChanges: [] });
});

test("source selection is never defaulted and neither arbitrary refs nor conflicts are accepted", () => {
  const x = fixture(), source = x.directory.sourceRows[0];
  const omitted = { requirements: [{ dataNeedId: "DATA-A" }] };
  assert.deepEqual(bindDataAssessmentContent("data_contract", omitted, x.directory).content, omitted);
  const unknown = bindDataAssessmentContent("data_contract", { requirements: [{ dataNeedId: "DATA-A", sourceRef: "S999999" }] }, x.directory);
  assert.match(unknown.issues.join(" "), /does not select one/);
  const conflict = bindDataAssessmentContent("data_contract", { requirements: [{ dataNeedId: "DATA-A", sourceRef: source.ref, sourceIdentity: "different" }] }, x.directory);
  assert.match(conflict.issues.join(" "), /conflicts/);
  assert.equal((conflict.content.requirements as Record<string, unknown>[])[0].sourceIdentity, "different");
});

test("a matching explicit sourceRef and sourceIdentity consumes only the mechanical alias", () => {
  const x = fixture(), source = x.directory.sourceRows[0];
  const result = bindDataAssessmentContent("data_contract", { requirements: [{ sourceRef: source.ref, sourceIdentity: source.sourceIdentity }] }, x.directory);
  assert.deepEqual(result, { content: { requirements: [{ sourceIdentity: source.sourceIdentity }] }, issues: [] });
});

test("acquisition copies only the frozen same-input source identity, never access, status or evidence", () => {
  const x = fixture(), answer = { acquisitions: [{ dataNeedId: "DATA-B", status: "unavailable", accessLevel: "none", evidenceArtifactIds: [], reason: "HTTP 429" }], scopeChanges: [] };
  const before = structuredClone(answer), result = bindDataAssessmentContent("data_auto_acquisition", answer, x.directory);
  assert.deepEqual(answer, before); assert.deepEqual(result.issues, []);
  assert.deepEqual(result.content, { acquisitions: [{ ...answer.acquisitions[0], sourceIdentity: "https://arxiv.org/abs/2002.02821v1" }], scopeChanges: [] });
  const missingScience = bindDataAssessmentContent("data_auto_acquisition", { acquisitions: [{ dataNeedId: "DATA-A" }] }, x.directory);
  assert.deepEqual(missingScience.content, { acquisitions: [{ dataNeedId: "DATA-A", sourceIdentity: "dataset-v2" }] });
});

test("acquisition does not repair explicitly conflicting, null, empty or unknown source identities", () => {
  const x = fixture();
  for (const sourceIdentity of ["other", "", null]) {
    const result = bindDataAssessmentContent("data_auto_acquisition", { acquisitions: [{ dataNeedId: "DATA-A", sourceIdentity }] }, x.directory);
    assert.match(result.issues.join(" "), /conflicts/); assert.equal((result.content.acquisitions as Record<string, unknown>[])[0].sourceIdentity, sourceIdentity);
  }
  const unknown = bindDataAssessmentContent("data_auto_acquisition", { acquisitions: [{ dataNeedId: "UNKNOWN" }] }, x.directory);
  assert.match(unknown.issues.join(" "), /no unique frozen/);
  assert.ok(!Object.hasOwn((unknown.content.acquisitions as Record<string, unknown>[])[0], "sourceIdentity"));
});

test("duplicate frozen requirements and multiple Data Contracts never choose a first source", () => {
  const x = fixture();
  (x.contract.content.requirements as Record<string, unknown>[]).push({ dataNeedId: "DATA-A", sourceIdentity: "other", requiredAccess: "numeric_payload" });
  let directory = dataAssessmentDirectory(x.artifacts, x.artifacts.map(item => item.id));
  let result = bindDataAssessmentContent("data_auto_acquisition", { acquisitions: [{ dataNeedId: "DATA-A" }] }, directory);
  assert.match(result.issues.join(" "), /repeats input/);
  assert.ok(!Object.hasOwn((result.content.acquisitions as Record<string, unknown>[])[0], "sourceIdentity"));
  x.artifacts.push(artifact("another-contract", "data_contract", { requirements: [] }));
  directory = dataAssessmentDirectory(x.artifacts, x.artifacts.map(item => item.id));
  result = bindDataAssessmentContent("data_auto_acquisition", { acquisitions: [{ dataNeedId: "DATA-A" }] }, directory);
  assert.match(result.issues.join(" "), /Multiple current Data Contract/); assert.equal(directory.contractArtifactId, null);
});

test("Intake selector references resolve escaped record-relative pointers only for explicitly cited evidence", () => {
  const x = fixture(), selector = x.directory.selectorRows.find(row => row.selector === "/payload/a~1b~0c")!;
  const answer = { status: "blocked", validations: [{ dataNeedId: "DATA-A", status: "unresolved", evidenceArtifactIds: [x.data.id],
    usableSelectors: [selector.ref, "/payload/fit"], independenceStatus: "unresolved", checks: [{ status: "failed", finding: "real defect" }] }],
  scopeChanges: [{ kind: "dependency", id: "D-DATA-1", status: "unresolved", reason: "real gap", evidenceIds: [] }] };
  const before = structuredClone(answer), result = bindDataAssessmentContent("data_intake_validation", answer, x.directory);
  assert.deepEqual(answer, before); assert.deepEqual(result.issues, []);
  before.validations[0].usableSelectors = [selector.selector, "/payload/fit"];
  assert.deepEqual(result.content, before);
});

test("Intake selector aliases cannot add evidence or hide an unknown pointer reference", () => {
  const x = fixture(), selector = x.directory.selectorRows.find(row => row.selector === "/payload/fit")!;
  const answer = { validations: [{ dataNeedId: "DATA-A", evidenceArtifactIds: [], usableSelectors: [selector.ref, "V999999"] }] };
  const result = bindDataAssessmentContent("data_intake_validation", answer, x.directory);
  assert.match(result.issues.join(" "), /explicitly cited artifact/); assert.match(result.issues.join(" "), /does not select one/);
  assert.deepEqual(result.content, answer);
});

test("raw literal selectors and scientific fields are not guessed, trimmed or semantically normalized", () => {
  const x = fixture(), answer = { status: "partial", validations: [{ dataNeedId: "DATA-A", usableSelectors: ["/nonexistent", "out/data.csv", "v1"],
    status: "usable", checks: [{ status: "failed" }], independenceStatus: "violated" }] };
  assert.deepEqual(bindDataAssessmentContent("data_intake_validation", answer, x.directory), { content: answer, issues: [] });
});

test("descriptor and sparse-ledger directory labels never grant reading or numeric access", () => {
  const descriptor = external("resource", { sourceIdentity: "arXiv:2002.02821v1", accessLevel: "full_text", schemaVersion: "v4-full-text-resource-v1", readingStatus: "available_not_read" });
  const ledger = artifact("ledger", "source_formula_ledger", { schemaVersion: "v4-source-assessment-v1", accessLevel: "numeric_payload", entries: [] });
  const note = artifact("reading-note", "full_text_reading_note", { notes: [{ resourceArtifactId: "resource", status: "unusable", comparison: "Explicit unusable note" }] });
  const directory = dataAssessmentDirectory([descriptor, ledger, note], [descriptor.id, ledger.id, note.id]);
  assert.match(directory.sourceRows.find(row => row.artifactId === "resource")!.representation, /descriptor only/);
  assert.equal(directory.sourceRows.find(row => row.artifactId === "ledger")!.accessLevel, "none");
  assert.match(directory.sourceRows.find(row => row.artifactId === "ledger")!.representation, /no numeric_payload/);
  assert.ok(directory.selectorRows.some(row => row.artifactId === "reading-note" && row.selector === "/notes"));
  assert.ok(!directory.selectorRows.some(row => row.artifactId === "resource" && row.selector === "/text"));
  assert.match(directory.guidance.join(" "), /complete validated reading note/);
});

test("no-data four-stage answers are preserved without invented inputs, checks, source or support events", () => {
  const directory = dataAssessmentDirectory([], []);
  for (const [stageId, content] of [
    ["data_need_check", { status: "no_external_data_required", inputs: [], obligationCoverage: [{ obligationId: "R1", disposition: "future_computation", inputIds: [], evidenceIds: [], reason: "later" }] }],
    ["data_contract", { requirements: [] }], ["data_auto_acquisition", { acquisitions: [] }], ["data_intake_validation", { status: "usable", validations: [] }],
  ] as const) assert.deepEqual(bindDataAssessmentContent(stageId, content, directory), { content, issues: [] });
  assert.match(directory.guidance.join(" "), /existing four-stage path/);
  assert.match(directory.guidance.join(" "), /usable input does not automatically mean supported dependency/);
});

test("directory omissions are explicit, bounded and do not forbid an author's exact supplied identity", () => {
  const artifacts = Array.from({ length: 160 }, (_, i) => external(`external:${i}`, { accessLevel: "numeric_payload", sourceIdentity: `data-${i}`, payload: [i] }));
  const directory = dataAssessmentDirectory(artifacts, artifacts.map(item => item.id));
  assert.equal(directory.sourceRows.length, 128); assert.equal(directory.selectorRows.length, 128);
  assert.ok(directory.omittedRows.sources > 0 && directory.omittedRows.selectors > 0);
  const content = { requirements: [{ sourceIdentity: "data-159" }] };
  assert.deepEqual(bindDataAssessmentContent("data_contract", content, directory), { content, issues: [] });
});

test("Data bindings are stage-scoped and do not introduce defaults or alter non-Data content", () => {
  const x = fixture(), content = { requirements: [{ sourceRef: "S1" }], acquisitions: [{ dataNeedId: "DATA-A" }], validations: [{ usableSelectors: ["V1"] }], scopeChanges: [] };
  const result = bindDataAssessmentContent("derivation_plan", content, x.directory);
  assert.deepEqual(result, { content, issues: [] }); assert.notEqual(result.content, content);
  const dataNeed = { inputs: [{ purpose: "theory", availability: "future_computed" }] };
  assert.deepEqual(bindDataAssessmentContent("data_need_check", dataNeed, x.directory).content, dataNeed);
});

test("mechanical source completion does not fill omitted scientific schema fields", () => {
  const x = fixture(), bound = bindDataAssessmentContent("data_auto_acquisition", { acquisitions: [{ dataNeedId: "DATA-A" }] }, x.directory);
  assert.deepEqual(bound.issues, []);
  const issues = validateResearchValue(bound.content, researchStageSchema("data_auto_acquisition").content);
  assert.match(issues.join(" "), /status is required/); assert.match(issues.join(" "), /accessLevel is required/);
  assert.match(issues.join(" "), /reason is required/); assert.match(issues.join(" "), /evidenceArtifactIds is required/);
});
