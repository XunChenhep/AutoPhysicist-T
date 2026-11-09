/** The one declared-reading rule, at all four native assessment templates.
 *
 * Fix pack 14 replaced the `read === "all"` equality demand at the limited Final Report with the three-conjunct
 * rule in forwardCompletion.ts, and the class survived at the four templates that carry a `read` slot. This file
 * pins the generalisation at every one of them, so it cannot survive in a fifth place or regress in a fourth:
 *
 *   row 1  truly read everything, declares "all"    -> accepted, and byte-identical to the old decoder
 *   row 2  read part of it, declares that honestly  -> accepted (this is the point of the change)
 *   row 4  cites material it never declared reading -> refused, or quarantined where that template already
 *                                                      quarantines an invalid optional row
 *
 * Row 3 (reading part and asserting "all") is deliberately NOT tested: it stays accepted and stays undetectable.
 * The change does not make that lie impossible, it makes it unnecessary.
 *
 * All scientific content below is explicitly synthetic test fixture material, never production authorship.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { buildProvidedSourceContext } from "../src/v4/providedSourceProtocol.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { decodeSourceAssessment, prepareSourceAssessment, validateSourceAssessment } from "../src/v4/sourceAssessmentProtocol.js";
import { prepareLiteratureAssessment, decodeLiteratureAssessment, validateLiteratureAssessment } from "../src/v4/literatureAssessmentProtocol.js";
import { LITERATURE_ASSESSMENT_BINDING } from "../src/v4/literatureAssessmentPolicy.js";
import { prepareIdeaAssessment, decodeIdeaAssessment, validateIdeaAssessment } from "../src/v4/ideaAssessmentProtocol.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { STAGE_CONTINUITY_BINDING } from "../src/v4/stageContinuityPolicy.js";
import { EVIDENCE_INTEGRITY_BINDING } from "../src/v4/evidenceIntegrityPolicy.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { validateV4Result } from "../src/v4/contract.js";
import { researchRecord as rec, researchRows as rows, researchArtifact } from "../src/v4/scientificScope.js";
import { providedSourceTestRequest } from "./helpers/v4ProvidedSourceFixture.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";

type Json = Record<string, unknown>;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const SHAPE_REFUSALS: Array<[unknown, RegExp]> = [[[], /declare no reading/], [["not-supplied"], /did not supply/],
  [false, /declare no reading/], ["some", /declare no reading/]];

// ---------------------------------------------------------------------------------------------------------
// SOURCE. The one template whose citations are sub-artifact: an annotation or note assesses a source CHUNK.
// ---------------------------------------------------------------------------------------------------------
function sourceFixture(stage: string) {
  const request = providedSourceTestRequest(stage);
  request.stageProtocolId = "manual-research-v1";
  request.sourceAssessmentPolicy = { ...SOURCE_ASSESSMENT_BINDING };
  const context = buildProvidedSourceContext(request);
  request.preparedInput = prepareSourceAssessment(request, context);
  return { request, context };
}
const sourceBody = () => ({ summary: "Test-only author observation; scientific verification was not performed.", read: "all",
  questions: [], claims: [], annotations: [], notes: [], limitations: [] });

for (const stage of ["source_resolution_digest", "source_formula_ledger"]) test(`${stage}: read may name part of the supplied material, and the record follows the declaration`, () => {
  const current = sourceFixture(stage);
  const inputs = current.context.inputs.map(item => item.id), chunks = current.context.chunks.map(chunk => chunk.id);
  const subject = current.request.subject.artifactId;
  assert.ok(inputs.includes(subject) && chunks.length > 0, "the fixture must supply the bound subject and at least one chunk");
  const coverage = (read: unknown, extra: Json = {}) => {
    const result = decodeSourceAssessment(JSON.stringify({ ...sourceBody(), read, ...extra }), current.request, current.context);
    // Deterministic replay and the core envelope must both still accept what the decoder emitted.
    assert.deepEqual(validateSourceAssessment(result, current.request, current.context), []);
    assert.deepEqual(validateV4Result(JSON.stringify(result), current.request), result);
    return { content: result.artifacts[0].content, decision: result.decision };
  };
  // Row 1: "all" is unchanged. It still declares every supplied artifact and every supplied chunk.
  const complete = coverage("all");
  assert.equal((complete.content.coverage as Json).readDeclaration, "author_declared_all_supplied_text");
  assert.deepEqual((complete.content.coverage as Json).readArtifactIds, inputs);
  assert.deepEqual((complete.content.coverage as Json).readChunkIds, chunks);
  assert.deepEqual(complete.decision.readArtifactIds, inputs);
  // Row 2a: naming every artifact explicitly is the same declaration, because a chunk is PART of its artifact.
  // Without that containment this honest answer would be refused for "assessing chunks it did not declare read".
  const viaArtifacts = coverage(inputs, { notes: [{ ref: "C1", text: "Synthetic test-only chunk observation." }] });
  assert.deepEqual((viaArtifacts.content.coverage as Json).readChunkIds, chunks);
  assert.equal((viaArtifacts.content.statementsAndConstraints as Json[]).length, 1);
  assert.deepEqual(viaArtifacts.content.quarantinedAssessments, []);
  // Row 2b: a genuinely partial declaration is accepted and recorded as partial.
  const viaSubject = coverage([subject]);
  assert.equal((viaSubject.content.coverage as Json).readDeclaration, "author_declared_partial_supplied_text");
  assert.deepEqual((viaSubject.content.coverage as Json).readArtifactIds, [subject]);
  assert.deepEqual((viaSubject.content.coverage as Json).readChunkIds, chunks);
  // Row 2c: naming only chunks records the fine truth in readChunkIds and the owning artifact at the decision
  // layer, which is the only granularity contract.ts can express. It must not produce an empty decision.
  const viaChunk = coverage([chunks[0]]);
  assert.deepEqual((viaChunk.content.coverage as Json).readChunkIds, [chunks[0]]);
  assert.deepEqual(viaChunk.decision.readArtifactIds, [subject]);
  assert.ok(viaChunk.decision.evidenceIds.length > 0);
  const viaAlias = coverage(["C1"]);
  assert.deepEqual((viaAlias.content.coverage as Json).readChunkIds, [chunks[0]]);
  // Row 4: an observation on a chunk this same answer did not declare reading never enters the record.
  if (chunks.length > 1) {
    const narrowed = coverage([chunks[0]], { notes: chunks.map((_, index) => ({ ref: `C${index + 1}`, text: "Synthetic test-only chunk observation." })) });
    assert.equal((narrowed.content.statementsAndConstraints as Json[]).length, 1);
    assert.match(JSON.stringify(narrowed.content.quarantinedAssessments), /read declaration/);
  }
  // A value that declares no reading at all stays refused, exactly as before.
  for (const [read, expected] of SHAPE_REFUSALS)
    assert.throws(() => decodeSourceAssessment(JSON.stringify({ ...sourceBody(), read }), current.request, current.context), expected);
  const withoutSubject = inputs.filter(id => id !== subject);
  if (withoutSubject.length)
    assert.throws(() => decodeSourceAssessment(JSON.stringify({ ...sourceBody(), read: withoutSubject }), current.request, current.context), /bound subject/);
});

test("a format repair can neither widen nor narrow an already valid array declaration", () => {
  // The existing guard protected a valid read:"all" from being rewritten in a formatting round. A valid array
  // declaration must get the same protection, or a partial declaration would be weaker than a complete one.
  const current = sourceFixture("source_formula_ledger"), subject = current.request.subject.artifactId;
  const inputs = current.context.inputs.map(item => item.id);
  const original = JSON.stringify({ read: [subject], questions: [], claims: [], annotations: [], notes: [], limitations: [] });
  const next: V4ProviderRequest = { ...current.request, kind: "format_repair", attemptId: "isolated-source-correction",
    repairIssues: ["Test-only missing summary slot."], responseCorrection: {
      sourceAttemptId: current.request.attemptId, sourcePromptSha256: current.request.preparedInput!.promptSha256,
      sourceInputBytes: current.request.preparedInput!.inputBytes, sourceResponseSha256: sha(original), sourceResponse: original,
      inputFingerprint: current.request.inputFingerprint, stageId: current.request.stageId, modelId: current.request.modelId,
      repairIssuesSha256: sha("test feedback"), authoritySha256: sha("test authorities"), providerSha256: sha("test provider") } };
  const repaired = decodeSourceAssessment(JSON.stringify({ patch: { summary: "Test-only repaired summary." } }), next, current.context);
  assert.deepEqual(validateSourceAssessment(repaired, next, current.context), []);
  assert.deepEqual(validateV4Result(JSON.stringify(repaired), next), repaired);
  assert.deepEqual(repaired.decision.readArtifactIds, [subject]);
  for (const read of ["all", inputs, [subject, ...inputs.filter(id => id !== subject)]])
    assert.throws(() => decodeSourceAssessment(JSON.stringify({ patch: { summary: "Test-only repaired summary.", read } }), next, current.context),
      /cannot change the already valid read slot/);
});

// ---------------------------------------------------------------------------------------------------------
// LITERATURE. Citations are artifact-level, through the frozen L/S directory.
// ---------------------------------------------------------------------------------------------------------
function literatureExternal(id: string, accessLevel: string, category = "literature_document"): V4Artifact {
  return { ...researchFixtureArtifact("external_evidence", { admission: "operator_supplied",
    record: { category, accessLevel, text: "Synthetic supplied text, not scientific research.", title: id } }, "literature_survey", id), author: "local_mechanical" };
}
function literatureFixture(): V4ProviderRequest {
  const artifacts = [
    { ...researchFixtureArtifact("source_seed", { text: "Synthetic source only." }, "reference_intake", "seed"), author: "user_seed" as const },
    researchFixtureArtifact("source_resolution_digest", { summary: "Synthetic source." }),
    researchFixtureArtifact("source_formula_ledger", { equations: [] }),
    literatureExternal("abstract:one", "abstract"), literatureExternal("uploaded:two", "full_text"),
  ];
  const request: V4ProviderRequest = { stageProtocolId: "manual-research-v1", sessionId: "synthetic", attemptId: "synthetic-attempt",
    stageId: "literature_survey", kind: "author", modelId: "synthetic",
    manualProvider: { modelId: "synthetic", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 },
    literatureAssessmentPolicy: { ...LITERATURE_ASSESSMENT_BINDING }, inputFingerprint: "a".repeat(64),
    subject: { kind: "source_scope", artifactId: "seed" }, artifacts, requiredArtifactKinds: ["literature_survey"],
    repairIssues: [], signal: new AbortController().signal,
    workspaceRetrievalBudget: { limit: 4, used: 0, remaining: 4 }, remainingReadingBudget: { requests: 8, artifactAccess: 2 } };
  const native = prepareLiteratureAssessment(request, request.artifacts), bytes = Buffer.byteLength(native.prompt);
  request.preparedInput = { ...native, protocolId: "manual-research-v1", protocolSha256: "b".repeat(64), promptSha256: sha(native.prompt),
    inputBytes: bytes, inputTokenUpperBound: bytes, ...request.manualProvider!, estimateKind: "utf8_byte_upper_bound",
    readArtifactIds: request.artifacts.map(item => item.id), sourceReceipts: [] };
  return request;
}
const literatureAnswer = () => ({ summary: "Synthetic fixture only: bounded supplied survey, no novelty clearance.", read: "all" });

test("literature_survey: a partial declaration is recorded, and a reference outside it is not", () => {
  const request = literatureFixture(), reads = request.preparedInput!.readArtifactIds;
  const run = (body: Json) => {
    const result = decodeLiteratureAssessment(JSON.stringify(body), request);
    assert.deepEqual(validateV4Result(JSON.stringify(result), request), result);
    assert.deepEqual(validateLiteratureAssessment(result, request), []);
    return result;
  };
  // Row 1.
  const complete = run(literatureAnswer());
  assert.deepEqual(complete.decision.readArtifactIds, reads);
  assert.equal((complete.artifacts[0].content.literatureAssessment as Json).readDeclaration, "author_declared_all_supplied_text");
  // Row 2 and row 4 in one honest answer: the abstract is declared and interpreted; the full text is neither.
  const partial = reads.filter(id => id !== "uploaded:two");
  const result = run({ ...literatureAnswer(), read: partial,
    references: [{ ref: "L1", findings: "Only the abstract this answer declared reading." },
      { ref: "L2", findings: "Full text this answer did not declare reading." }] });
  const content = result.artifacts[0].content, audit = content.literatureAssessment as Json;
  assert.deepEqual(result.decision.readArtifactIds, partial);
  assert.deepEqual(result.decision.evidenceIds, partial);
  assert.equal(audit.readDeclaration, "author_declared_partial_supplied_text");
  assert.equal((content.references as Json[]).length, 1);
  assert.equal((content.references as Json[])[0].evidenceArtifactId, "abstract:one");
  assert.match(JSON.stringify(audit.quarantinedRows), /read declaration/);
  for (const [read, expected] of SHAPE_REFUSALS)
    assert.throws(() => decodeLiteratureAssessment(JSON.stringify({ ...literatureAnswer(), read }), request), expected);
  assert.throws(() => decodeLiteratureAssessment(JSON.stringify({ ...literatureAnswer(), read: ["abstract:one"] }), request), /bound subject/);
});

// ---------------------------------------------------------------------------------------------------------
// IDEA. Every artifact citation funnels through the evidence() helper and the evidenceArtifactId bind.
// ---------------------------------------------------------------------------------------------------------
const IDEA_STAGES = ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"] as const;
function ideaFixture(stageId: typeof IDEA_STAGES[number]): V4ProviderRequest {
  const artifacts = researchFixtureInitialArtifacts();
  rows(researchArtifact(artifacts, "source_formula_ledger")!.content.equations)[0].id = "SOURCE-EQUATION-17";
  for (const kind of ["source_resolution_digest", "source_formula_ledger"]) researchArtifact(artifacts, kind)!.content.sourceReceipt = {
    inputArtifactId: artifacts[0].id, inputArtifactSha256: artifacts[0].sha256, notice: "Synthetic fixture identity only; not original text rereading." };
  rec(artifacts.find(item => item.id === "external:method")!.content.record).category = "literature_document";
  for (const stage of IDEA_STAGES) {
    if (stage === stageId) break;
    const output = providedResearchTestResult(researchFixtureRequest(stage, artifacts)).artifacts[0];
    artifacts.push(researchFixtureArtifact(output.kind, output.content, stage));
  }
  const request: V4ProviderRequest = { ...researchFixtureRequest(stageId, artifacts), ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING },
    manualProvider: { modelId: "test-only-author", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 },
    remainingReadingBudget: { requests: 8, artifactAccess: 2 }, workspaceRetrievalBudget: { limit: 4, used: 0, remaining: 4 } };
  const native = prepareIdeaAssessment(request, request.artifacts), bytes = Buffer.byteLength(native.prompt);
  request.preparedInput = { ...native, protocolId: "manual-research-v1", protocolSha256: "b".repeat(64), promptSha256: sha(native.prompt),
    inputBytes: bytes, inputTokenUpperBound: bytes, ...request.manualProvider!, estimateKind: "utf8_byte_upper_bound",
    readArtifactIds: request.artifacts.map(item => item.id), sourceReceipts: [] };
  return request;
}
function ideaAnswer(request: V4ProviderRequest): Json {
  const content = structuredClone(providedResearchTestResult(request).artifacts[0].content);
  if (request.stageId === "idea_generation") for (const candidate of rows(content.candidates)) { delete candidate.id; candidate.sourceEntryIds = ["F1"]; }
  if (request.stageId === "novelty_context_check") { delete content.boardArtifactId; delete content.searchCoverage; }
  if (request.stageId === "idea_confirmation") delete content.boardArtifactId;
  if (request.stageId === "research_target_contract") {
    for (const key of ["selectionArtifactId", "selectedCandidateIds", "question"]) delete rec(content.target)[key];
    delete rec(content.targetNovelty).assessedTarget;
    delete rec(content.claimEvidenceContract).targetQuestion;
  }
  const bindWorks = (works: unknown) => { for (const work of rows(works)) {
    for (const key of ["evidenceArtifactId", "locator", "accessLevel"]) delete work[key];
    work.ref = "L1";
  } };
  for (const assessment of rows(content.assessments)) bindWorks(assessment.closestWorks);
  bindWorks(rec(content.targetNovelty).workComparisons);
  return { ...content, read: "all", action: "advance", reason: "This synthetic authored stage is complete within its stated test-only limitations; no publication claim." };
}
function ideaRefused(body: Json, request: V4ProviderRequest, expected: RegExp): void {
  let diagnostic = "";
  try {
    const result = decodeIdeaAssessment(JSON.stringify(body), request);
    const issues = validateIdeaAssessment(result, request);
    if (issues.length) diagnostic = issues.join("; ");
    else { try { validateV4Result(JSON.stringify(result), request); } catch (error) { diagnostic = String(error); } }
  } catch (error) { diagnostic = String(error); }
  assert.ok(diagnostic, "an answer citing material outside its own reading declaration must not be accepted");
  assert.match(diagnostic, expected);
}

for (const stage of IDEA_STAGES) test(`${stage}: a partial declaration is accepted and then bounds this same answer's citations`, () => {
  const request = ideaFixture(stage), reads = request.preparedInput!.readArtifactIds;
  const body = ideaAnswer(request), cited = JSON.stringify(body);
  const run = (over: Json) => {
    const result = decodeIdeaAssessment(JSON.stringify({ ...body, ...over }), request);
    assert.deepEqual(validateV4Result(JSON.stringify(result), request), result);
    assert.deepEqual(validateIdeaAssessment(result, request), []);
    return result;
  };
  // Row 1.
  assert.deepEqual(run({}).decision.readArtifactIds, reads);
  const dropped = reads.find(id => id !== request.subject.artifactId && !cited.includes(id));
  assert.ok(dropped, "the fixture must supply an artifact this answer does not already cite");
  const partial = reads.filter(id => id !== dropped);
  // Row 2. The advancing auto-fill must follow the declaration, or the engine would cite unread material
  // on the author's behalf; 103 of the 111 stored native answers take exactly this path.
  const result = run({ read: partial });
  assert.deepEqual(result.decision.readArtifactIds, partial);
  assert.deepEqual(result.decision.evidenceIds, partial);
  // Row 4.
  ideaRefused({ ...body, read: partial, evidence: [dropped] }, request, /did not declare reading/);
  for (const [read, expected] of SHAPE_REFUSALS) ideaRefused({ ...body, read }, request, expected);
  ideaRefused({ ...body, read: [dropped] }, request, /bound subject/);
});

// ---------------------------------------------------------------------------------------------------------
// DATA & DERIVATION. The widest citation surface, through the whole manual research protocol.
// ---------------------------------------------------------------------------------------------------------
const DATA_STAGES = ["data_need_check", "data_contract", "data_auto_acquisition", "data_intake_validation"] as const;
function dataRequest(stageId: string, artifacts: V4Artifact[]): V4ProviderRequest {
  const request: V4ProviderRequest = { ...researchFixtureRequest(stageId, artifacts),
    manualProvider: { modelId: "test-only-author", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 },
    forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING, stageContinuityPolicy: STAGE_CONTINUITY_BINDING,
    evidenceIntegrityPolicy: EVIDENCE_INTEGRITY_BINDING, responseRecoveryPolicy: RESPONSE_RECOVERY_BINDING,
    remainingReadingBudget: { requests: 8, artifactAccess: 2 }, workspaceRetrievalBudget: { limit: 4, used: 0, remaining: 4 },
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING };
  request.preparedInput = manualResearchProtocol.prepare(request);
  return request;
}
const dataNative = (content: Json): Json => ({ action: "advance", read: "all",
  reason: "Complete explicitly synthetic current-stage assessment; not journal-level certification.", ...structuredClone(content) });
function dataAt(stageId: typeof DATA_STAGES[number]) {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract", ...DATA_STAGES]) {
    if (stage === stageId) break;
    const output = providedResearchTestResult(researchFixtureRequest(stage, artifacts)).artifacts[0];
    artifacts.push(researchFixtureArtifact(output.kind, output.content, stage));
  }
  const request = dataRequest(stageId, artifacts);
  return { request, content: structuredClone(providedResearchTestResult(request).artifacts[0].content) as Json };
}

for (const stage of DATA_STAGES) test(`${stage}: read may name part of the manifest and then bounds every artifact citation`, () => {
  const current = dataAt(stage), reads = current.request.preparedInput!.readArtifactIds;
  const subject = current.request.subject.artifactId;
  const body = dataNative(current.content), cited = JSON.stringify(body);
  const decode = (over: Json): V4StageResult => decodeManualResearchResponse(JSON.stringify({ ...body, ...over }), current.request);
  const run = (over: Json) => {
    const result = decode(over);
    assert.deepEqual(manualResearchProtocol.validate(result, current.request), [], stage);
    return result;
  };
  // Row 1.
  assert.deepEqual(run({}).decision.readArtifactIds, reads);
  const dropped = reads.find(id => id !== subject && !cited.includes(id));
  assert.ok(dropped, "the fixture must supply an artifact this answer does not already cite");
  const partial = reads.filter(id => id !== dropped);
  // Row 2, through the full validation chain rather than the decoder alone.
  const result = run({ read: partial });
  assert.deepEqual(result.decision.readArtifactIds, partial);
  assert.deepEqual(result.decision.evidenceIds, partial);
  // Row 4.
  assert.throws(() => decode({ read: partial, evidence: [dropped] }), /did not declare reading/);
  for (const [read, expected] of SHAPE_REFUSALS) assert.throws(() => decode({ read }), expected);
  assert.throws(() => decode({ read: [dropped] }), /bound subject/);
});
