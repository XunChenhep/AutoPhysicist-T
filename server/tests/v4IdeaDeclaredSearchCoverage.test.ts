/** Offline protocol regressions only: synthetic evidence, no network or scientific author calls. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { validateV4Result } from "../src/v4/contract.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import { decodeIdeaAssessment, prepareIdeaAssessment, validateIdeaAssessment } from "../src/v4/ideaAssessmentProtocol.js";
import { assertTrustedLiveLiteratureResult, retrieveLiveLiterature } from "../src/v4/liveLiterature.js";
import { admittedLiveLiteratureReceipts } from "../src/v4/liveLiteratureEvidence.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const sourceScopeSha256 = sha("Synthetic NCC reading coverage fixture only.");
type ReceiptCase = "live_shape" | "injected_test" | "forged_bytes" | "wrong_source" | "operator_supplied";
async function fixture(receiptCase: ReceiptCase = "live_shape", zeroHits = false) {
  const retrieval = structuredClone(await retrieveLiveLiterature({ sourceScopeSha256,
    queries: [{ id: "Q1", provider: "inspire", query: "synthetic test comparison", maxResults: 2 }] }, {
    transport: { mode: "injected_test", send: async () => new Response(JSON.stringify({ hits: { total: zeroHits ? 0 : 1,
      hits: zeroHits ? [] : [{ id: "1", metadata: { titles: [{ title: "Synthetic comparator" }],
        abstracts: [{ value: "Synthetic abstract, not scientific evidence." }] } }] } }), { status: 200 }) },
    clock: { now: () => 1_700_000_000_000, monotonicNow: () => 0, sleep: async () => {} },
  }));
  // Deliberately fabricated validator-unit shapes, never passed to runtime admission. Production admission
  // rejects this detached copy; these tests only exercise immutable receipt validation and compact decoding.
  if (receiptCase !== "injected_test") {
    retrieval.receipt.http.transportMode = "live"; retrieval.receipt.http.liveRetrievalPerformed = true;
    for (const record of retrieval.evidenceRecords) { record.acquisition = "program_observed"; record.liveRetrievalByApplication = true; }
  }
  assert.throws(() => assertTrustedLiveLiteratureResult(retrieval), /fresh unmodified/);
  if (receiptCase === "forged_bytes") retrieval.receipt.http.observations[0].rawResponse.sha256 = "f".repeat(64);
  if (receiptCase === "wrong_source") retrieval.receipt.sourceScopeSha256 = "f".repeat(64);
  const artifacts = researchFixtureInitialArtifacts();
  artifacts[0] = { ...researchFixtureArtifact("source_seed", { sourceScopeSha256, synthetic: true }, "reference_intake", artifacts[0].id), author: "user_seed" };
  rec(artifacts.find(item => item.id === "external:method")!.content.record).category = "literature_document";
  // L1 is supplied but unread; the read comparator must retain L2, and its A alias must retain its gap.
  artifacts.splice(4, 0, researchFixtureArtifact("external_evidence", { admission: "operator_supplied",
    record: { category: "literature_document", accessLevel: "abstract", text: "Unread synthetic abstract." } }, "literature_survey", "external:unread"));
  const board = providedResearchTestResult(researchFixtureRequest("idea_generation", artifacts)).artifacts[0];
  artifacts.push(researchFixtureArtifact(board.kind, board.content, "idea_generation"));
  const external = (id: string, record: Record<string, unknown>): V4Artifact => ({ ...researchFixtureArtifact("external_evidence", {
    schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", sourceInputFingerprint: "a".repeat(64), record,
  }, "literature_survey", id), author: "local_mechanical" });
  const receipt = external("external:receipt", { schemaVersion: "v4-workspace-retrieval-evidence-v1", category: "supporting_document",
    accessLevel: "supporting_material", receipt: retrieval.receipt });
  if (receiptCase === "operator_supplied") receipt.content.admission = "operator_supplied";
  artifacts.push(receipt, ...retrieval.evidenceRecords.map((record, index) => external(`external:retrieved-${index}`, record)));
  const request: V4ProviderRequest = { ...researchFixtureRequest("novelty_context_check", artifacts),
    ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING },
    manualProvider: { modelId: "test-only-author", contextTokens: 1_000_000, maxOutputTokens: 32768, safetyTokens: 2048 } };
  const native = prepareIdeaAssessment(request, artifacts), inputBytes = Buffer.byteLength(native.prompt);
  request.preparedInput = { ...native, protocolId: "manual-research-v1", protocolSha256: manualResearchProtocol.definitionSha256,
    promptSha256: sha(native.prompt), inputBytes, inputTokenUpperBound: inputBytes, ...request.manualProvider!,
    estimateKind: "utf8_byte_upper_bound", readArtifactIds: artifacts.map(item => item.id), sourceReceipts: [] };
  const directory = rec(native.responseTemplate.directory);
  const alias = (id: string) => String(rows(directory.artifacts).find(row => row.artifactId === id)!.ref);
  const canonical = providedResearchTestResult(request);
  const body: Record<string, unknown> = { ...structuredClone(canonical.artifacts[0].content), action: "advance",
    read: [alias(request.subject.artifactId), alias("external:method")], reason: canonical.decision.summary };
  delete body.boardArtifactId; delete body.searchCoverage;
  for (const assessment of rows(body.assessments)) {
    assessment.evidenceIds = [alias("external:method")];
    for (const work of rows(assessment.closestWorks)) {
      for (const key of ["evidenceArtifactId", "accessLevel", "locator"]) delete work[key];
      work.ref = "L2";
    }
  }
  return { request, body, canonical, receipt, directory, alias };
}

function accepted(body: Record<string, unknown>, request: V4ProviderRequest): V4StageResult {
  const result = decodeIdeaAssessment(JSON.stringify(body), request);
  assert.deepEqual(validateV4Result(JSON.stringify(result), request), result);
  assert.deepEqual(validateIdeaAssessment(result, request), []);
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
  return result;
}

test("NCC partial reading omitting a supplied verified receipt is accepted as supplied_only without renumbering A/L aliases", async () => {
  const f = await fixture(), before = JSON.stringify(f.request);
  assert.equal(f.directory.searchCoverage, "live_receipt_verified");
  assert.deepEqual(admittedLiveLiteratureReceipts(f.request.artifacts).map(item => item.id), [f.receipt.id]);
  const result = accepted(f.body, f.request), content = result.artifacts[0].content;
  assert.equal(content.searchCoverage, "supplied_only");
  assert.deepEqual(result.decision.readArtifactIds, [f.request.subject.artifactId, "external:method"]);
  assert.deepEqual(result.decision.evidenceIds, result.decision.readArtifactIds);
  for (const assessment of rows(content.assessments)) {
    assert.deepEqual(assessment.evidenceIds, ["external:method"]);
    assert.equal(rows(assessment.closestWorks)[0].evidenceArtifactId, "external:method");
  }
  assert.equal(JSON.stringify(f.request), before, "No frozen input, directory, receipt or author science is rewritten.");
  assert.throws(() => decodeIdeaAssessment(JSON.stringify({ ...f.body, evidence: [f.alias(f.receipt.id)] }), f.request), /did not declare reading/);
  assert.throws(() => decodeIdeaAssessment(JSON.stringify({ ...f.body, searchCoverage: "live_receipt_verified" }), f.request), /searchCoverage conflicts/);
});

for (const zeroHits of [false, true]) test(`NCC actually declared verified ${zeroHits ? "zero-hit" : "hit"} receipt retains live coverage with partial reading`, async () => {
  const f = await fixture("live_shape", zeroHits);
  (f.body.read as string[]).push(f.alias(f.receipt.id));
  const result = accepted(f.body, f.request);
  assert.equal(result.artifacts[0].content.searchCoverage, "live_receipt_verified");
  assert.equal(result.decision.readArtifactIds.includes("external:unread"), false);
  assert.equal(result.decision.readArtifactIds.includes(f.receipt.id), true);
});

for (const receiptCase of ["injected_test", "forged_bytes", "wrong_source", "operator_supplied"] as const)
  test(`NCC declared ${receiptCase} receipt cannot upgrade supplied-only coverage`, async () => {
    const f = await fixture(receiptCase);
    (f.body.read as string[]).push(f.alias(f.receipt.id));
    assert.deepEqual(admittedLiveLiteratureReceipts(f.request.artifacts), []);
    assert.equal(accepted(f.body, f.request).artifacts[0].content.searchCoverage, "supplied_only");
    assert.throws(() => decodeIdeaAssessment(JSON.stringify({ ...f.body, searchCoverage: "live_receipt_verified" }), f.request), /searchCoverage conflicts/);
  });

for (const receiptCase of ["live_shape", "injected_test"] as const)
  test(`same-subject historical NCC ${receiptCase} accepted output replays unchanged with its original template`, async () => {
    const f = await fixture(receiptCase);
    (f.body.read as string[]).push(f.alias(f.receipt.id));
    const prepared = f.request.preparedInput!, fields = rec(prepared.responseTemplate.fields);
    const historicalGuidance = "Omit boardArtifactId and searchCoverage. The engine copies these exact bound values. An explicitly supplied conflicting value is rejected, not rewritten. Every other field of this stage is your own science.";
    prepared.prompt = prepared.prompt.replace(String(fields.exactCopies), historicalGuidance);
    fields.exactCopies = historicalGuidance;
    prepared.promptSha256 = sha(prepared.prompt);
    prepared.inputTokenUpperBound = prepared.inputBytes = Buffer.byteLength(prepared.prompt);
    const rawResponse = JSON.stringify(f.body), before = JSON.stringify(f.request);
    // This is the exact pre-fix accepted envelope: the supplied directory and actual declaration agree on
    // receipt coverage. Build the historical oracle independently of decodeIdeaAssessment.
    const historical = structuredClone(f.canonical);
    historical.subject = structuredClone(f.request.subject);
    historical.inputFingerprint = f.request.inputFingerprint;
    historical.artifacts[0].content.searchCoverage = f.directory.searchCoverage;
    historical.decision.readArtifactIds = [f.request.subject.artifactId, "external:method", f.receipt.id];
    historical.decision.evidenceIds = [...historical.decision.readArtifactIds];
    historical.artifacts[0].content.ideaAssessment = { schemaVersion: "v4-idea-assessment-v1", policy: IDEA_ASSESSMENT_BINDING,
      directorySha256: prepared.responseTemplate.directorySha256, rawResponse, rawResponseSha256: sha(rawResponse),
      mergedResponseJson: rawResponse, quarantinedRows: [],
      boundary: "mechanical authoring/copy binding only; scientific acceptance and publication candidacy are not inferred" };
    assert.deepEqual(accepted(f.body, f.request), historical);
    assert.deepEqual(validateIdeaAssessment(historical, f.request), []);
    assert.equal(JSON.stringify(f.request), before);
  });
