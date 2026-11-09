/** Synthetic prompt tests only; no scientific task, service, provider call or local research read. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { reviewRecordGuidance, REVIEW_RECORD_STAGES } from "../src/v4/reviewRecordGuidance.js";
import { researchAuthoringGuidance } from "../src/v4/researchAuthoringGuidance.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { researchStageSchema } from "../src/v4/scientificSchemas.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { researchRecord as rec } from "../src/v4/scientificScope.js";
import { EVIDENCE_INTEGRITY_BINDING } from "../src/v4/evidenceIntegrityPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";

const binding = { stageId: "derivation_review", sessionId: "synthetic-session", attemptId: "synthetic-review",
  kind: "author" as const, modelId: "test-model", inputFingerprint: "a".repeat(64) };
const external = (id: string, admission: string, record: Record<string, unknown>) =>
  researchFixtureArtifact("external_evidence", { admission, record }, "novelty_context_check", id);
function guide(artifacts: V4Artifact[], readArtifactIds = artifacts.map(artifact => artifact.id)) {
  return reviewRecordGuidance({ ...binding, artifacts, readArtifactIds })!;
}

test("exact new request binding changes without claiming context independence", () => {
  const original = guide([]);
  assert.deepEqual(original.requestBinding, { sessionId: binding.sessionId, attemptId: binding.attemptId,
    stageId: binding.stageId, callKind: binding.kind, modelId: binding.modelId, inputFingerprint: binding.inputFingerprint });
  for (const field of ["sessionId", "attemptId", "stageId", "kind", "modelId", "inputFingerprint"] as const) {
    const changed = { ...binding, [field]: field === "stageId" ? "computation_review" : field === "kind" ? "scientific_repair" as const : "changed" };
    const result = reviewRecordGuidance({ ...changed, artifacts: [], readArtifactIds: [] });
    assert.notDeepEqual(result!.requestBinding, original.requestBinding, field);
  }
  assert.match(String(original.bindingMeaning), /not evidence of a fresh model context/);
  assert.equal(original.instructionOnlyNotAnswerFields, true);
  assert.equal(original.reviewMode, undefined);
  assert.equal(original.reviewerIdentity, undefined);
  for (const field of ["status", "checks", "candidateAssessment", "scopeChanges"]) assert.equal(original[field], undefined);
});

test("source provenance is copied literally without promoting operator, cache, test or unread material", () => {
  const sources = [
    external("external:operator", "operator_supplied", { accessLevel: "full_text", acquisition: "operator_reported_not_program_observed", liveRetrievalByApplication: false, text: "UNTRUSTED_BODY" }),
    external("external:cache", "engine_observed", { accessLevel: "full_text", acquisition: "program_cached", liveRetrievalByApplication: false, readingStatus: "available_not_read" }),
    external("external:test", "engine_observed", { accessLevel: "abstract", acquisition: "injected_test_not_live", liveRetrievalByApplication: false }),
    external("external:live", "engine_observed", { accessLevel: "full_text", acquisition: "program_observed", liveRetrievalByApplication: true }),
  ];
  const before = JSON.stringify(sources), result = guide(sources), directory = rec(result.provenance);
  assert.deepEqual((directory.rows as unknown[][]).map(row => row.slice(3)), [
    ["operator_supplied", "full_text", "operator_reported_not_program_observed", false, null],
    ["engine_observed", "full_text", "program_cached", false, "available_not_read"],
    ["engine_observed", "abstract", "injected_test_not_live", false, null],
    ["engine_observed", "full_text", "program_observed", true, null],
  ]);
  assert.equal(JSON.stringify(sources), before);
  assert(!JSON.stringify(result).includes("UNTRUSTED_BODY"));
  assert.match(String(directory.rule), /Admission is not acquisition or reading/);
});

test("Data Intake and scope snapshots retain their exact source pointers, statuses and conflicts", () => {
  const intake = researchFixtureArtifact("data_intake_validation", { status: "usable", validations: [{ dataNeedId: "D2", status: "usable", reason: "NOT_A_DIRECTORY_FIELD" }],
    scopeChanges: [{ kind: "dependency", id: "D-DATA", status: "supported" }] });
  const review = researchFixtureArtifact("derivation_review", { status: "inconclusive", scopeChanges: [{ kind: "dependency", id: "D-DER", status: "unresolved" }] });
  const contract = researchFixtureArtifact("research_contract_bundle", { claimEvidenceContract: { dependencies: [{ id: "D-DATA", kind: "data", status: "unresolved" }] } });
  const artifacts = [intake, review, contract], before = JSON.stringify(artifacts);
  const result = guide(artifacts), states = result.recordedStates as Array<Record<string, unknown>>;
  assert.deepEqual(states[0], { artifactId: intake.id, sha256: intake.sha256, kind: intake.kind, values: [
    { pointer: "", status: "usable" }, { pointer: "/validations/0", dataNeedId: "D2", status: "usable" },
    { pointer: "/scopeChanges/0", id: "D-DATA", kind: "dependency", status: "supported" },
  ] });
  assert.deepEqual(states[1].values, [{ pointer: "", status: "inconclusive" }, { pointer: "/scopeChanges/0", id: "D-DER", kind: "dependency", status: "unresolved" }]);
  assert.deepEqual(states[2].values, [{ pointer: "/claimEvidenceContract/dependencies/0", id: "D-DATA", kind: "data", status: "unresolved" }]);
  assert.equal(JSON.stringify(artifacts), before);
  assert(!JSON.stringify(result).includes("NOT_A_DIRECTORY_FIELD"));
  assert.match(String(result.stateRule), /not recomputed current scope or a new verdict/);
});

test("oversized directory scalar values become pointer-only omissions without clipping source evidence or statuses", () => {
  const long = "OVERSIZED_LITERAL_".repeat(20_000), exact = "值".repeat(42);
  const source = external("external:long-record", "engine_observed", {
    category: "literature_document", accessLevel: long, acquisition: long, readingStatus: long, liveRetrievalByApplication: false,
  });
  const intake = researchFixtureArtifact("data_intake_validation", { status: exact, validations: [{ dataNeedId: long, status: "unresolved" }] });
  const artifacts = [source, intake], before = JSON.stringify(artifacts), result = guide(artifacts);
  const row = (rec(result.provenance).rows as unknown[][])[0];
  for (const [index, key] of [[4, "accessLevel"], [5, "acquisition"], [7, "readingStatus"]] as const)
    assert.deepEqual(row[index], { omitted: true, contentPointer: `/record/${key}`, utf8Bytes: Buffer.byteLength(long) });
  const states = result.recordedStates as Array<{ values: unknown[] }>;
  assert.deepEqual(states[0].values, [{ pointer: "", status: exact }, { pointer: "/validations/0",
    dataNeedId: { omitted: true, contentPointer: "/validations/0/dataNeedId", utf8Bytes: Buffer.byteLength(long) }, status: "unresolved" }]);
  assert(!JSON.stringify(result).includes("OVERSIZED_LITERAL"));
  assert(Buffer.byteLength(JSON.stringify(result)) < 4_000);
  assert.equal(JSON.stringify(artifacts), before);
});

test("operational records are counted separately so their input order cannot crowd out document provenance", () => {
  const operations = Array.from({ length: 30 }, (_, i) => external(`operation:${i}`, "engine_observed", {
    category: "supporting_document", accessLevel: "supporting_material", text: "ORIGINAL_OPERATION_TEXT",
  }));
  const receipt = external("execution:receipt", "engine_observed", { schemaVersion: "v4-execution-receipt-v1" });
  const paper = external("external:operator-original", "operator_supplied", { category: "literature_document", accessLevel: "full_text" });
  const artifacts = [...operations, receipt, paper], before = JSON.stringify(artifacts), result = guide(artifacts);
  const directory = rec(result.provenance);
  assert.deepEqual((directory.rows as unknown[][]).map(row => row[0]), [paper.id]);
  assert.equal(directory.omittedDirectoryRows, 0);
  assert.equal(directory.unlistedOperationalOrNonSourceRecords, 31);
  assert(!JSON.stringify(result).includes("operation:0"));
  assert(!JSON.stringify(result).includes("ORIGINAL_OPERATION_TEXT"));
  assert.equal(JSON.stringify(artifacts), before);
});

test("unprovided, ambiguous and unadmitted artifact identities never enter the directory", () => {
  const shown = external("external:shown", "operator_supplied", { accessLevel: "full_text" });
  const hidden = researchFixtureArtifact("data_intake_validation", { status: "blocked", validations: [{ dataNeedId: "SECRET_D2", status: "missing" }] }, "data_intake_validation", "HIDDEN_INTAKE");
  const duplicate = external("AMBIGUOUS_ID", "engine_observed", { accessLevel: "full_text" });
  const unadmitted = external("UNADMITTED_ID", "not_admitted", { accessLevel: "full_text" });
  const result = JSON.stringify(guide([shown, hidden, duplicate, { ...duplicate }, unadmitted], [shown.id, duplicate.id, unadmitted.id]));
  assert(result.includes(shown.id));
  for (const marker of [hidden.id, "SECRET_D2", duplicate.id, unadmitted.id]) assert(!result.includes(marker));
});

test("directories are bounded in input order with explicit omission counts and unchanged authorities", () => {
  const sources = Array.from({ length: 30 }, (_, i) => external(`external:source-${i}`, "operator_supplied", { accessLevel: "full_text" }));
  const states = Array.from({ length: 18 }, (_, i) => researchFixtureArtifact("data_intake_validation", {
    status: "partial", validations: Array.from({ length: 8 }, (_, j) => ({ dataNeedId: `D-${i}-${j}`, status: "unresolved" })),
  }, "data_intake_validation", `intake:${i}`));
  const artifacts = [...sources, ...states], before = JSON.stringify(artifacts), result = guide(artifacts);
  assert.equal((rec(result.provenance).rows as unknown[]).length, 24);
  assert.equal(rec(result.provenance).omittedDirectoryRows, 6);
  assert.deepEqual(result.omittedDirectoryRows, { authorities: 2, stateRows: 80 });
  assert.equal((result.recordedStates as Array<{ values: unknown[] }>).reduce((n, row) => n + row.values.length, 0), 64);
  assert(!JSON.stringify(result).includes("external:source-24"));
  assert(!JSON.stringify(result).includes("intake:16"));
  assert(Buffer.byteLength(JSON.stringify(result)) < 20_000);
  assert.equal(JSON.stringify(artifacts), before);
});

for (const stageId of REVIEW_RECORD_STAGES) {
  test(`${stageId}: normal prepared request adds only template-side metadata and leaves the science schema/answer empty`, () => {
    const descriptor = researchStageSchema(stageId, false, true), originalSchema = JSON.stringify(descriptor.content);
    const artifacts = descriptor.requiredInputKinds.map(kind => researchFixtureArtifact(kind, kind === "data_intake_validation"
      ? { status: "usable", validations: [{ dataNeedId: "D2", status: "usable" }] }
      : kind === "evidence_synthesis" ? { contributionStatus: "insufficient", claimAssessments: [{ claimId: "C1", status: "insufficient" }],
        dependencyAssessments: [{ dependencyId: "D1", status: "unresolved" }] } : { syntheticPromptOnly: true }));
    const request: V4ProviderRequest = { ...binding, stageId, artifacts, stageProtocolId: manualResearchProtocol.id,
      subject: { kind: "source_scope", artifactId: artifacts[0].id }, requiredArtifactKinds: [descriptor.artifactKind],
      repairIssues: [], signal: new AbortController().signal, manualProvider: fixedManualProvider(binding.modelId),
      forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING, evidenceIntegrityPolicy: EVIDENCE_INTEGRITY_BINDING };
    const before = JSON.stringify(request), prepared = manualResearchProtocol.prepare(request);
    const template = readResearchPromptSection(prepared.prompt, "RESPONSE_STRUCTURE") as Record<string, unknown>;
    assert.deepEqual(template.reviewRecordGuidance, reviewRecordGuidance({ ...request, readArtifactIds: prepared.readArtifactIds }));
    assert.equal(Object.hasOwn(rec(template.envelope), "reviewRecordGuidance"), false);
    assert.deepEqual(rec(template.envelope).artifacts, [{ kind: descriptor.artifactKind, content: {} }]);
    assert.equal(JSON.stringify(template.contentSchema), originalSchema);
    assert.equal(JSON.stringify(request), before);
    assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
    assert.match(prepared.prompt, /must not prefill review verdicts/);
    assert.match(prepared.prompt, /spot checks cannot be called exhaustive reproduction/);
    if (["manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"].includes(stageId))
      assert.match(prepared.prompt, /Internal artifact\/ledger pointers.*do not replace that exposition/);
    const legacy = { ...request }; delete legacy.evidenceIntegrityPolicy;
    assert.equal(manualResearchProtocol.prepare(legacy).responseTemplate.reviewRecordGuidance, undefined);
  });
}

test("unrelated stages gain no directory or review/publication authoring instructions", () => {
  assert.equal(reviewRecordGuidance({ ...binding, stageId: "idea_generation", artifacts: [], readArtifactIds: [] }), null);
  const text = researchAuthoringGuidance("data_contract", true, false, false, true).join("\n");
  assert(!text.includes("CURRENT REVIEW RECORD"));
  assert(!text.includes("SELF-CONTAINED SCIENTIFIC DELIVERY"));
});
