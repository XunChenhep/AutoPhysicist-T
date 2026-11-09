/** Independent protocol tests: all scientific content is explicitly synthetic, not production authorship. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { prepareIdeaAssessment, decodeIdeaAssessment, validateIdeaAssessment, IDEA_ASSESSMENT_TEMPLATE_KIND } from "../src/v4/ideaAssessmentProtocol.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import { rejectedReferenceIds } from "../src/v4/scientificValidation.js";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { responseCorrectionGuidance } from "../src/v4/responseRecoveryGuidance.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { validateV4Result } from "../src/v4/contract.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { researchRecord as rec, researchRows as rows, researchArtifact, projectResearchScope } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest, V4StageResult } from "../src/v4/types.js";

type Json = Record<string, unknown>;
const stages = ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"] as const;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

function fixture(stageId: typeof stages[number] = "idea_generation") {
  const artifacts = researchFixtureInitialArtifacts();
  rows(researchArtifact(artifacts, "source_formula_ledger")!.content.equations)[0].id = "SOURCE-EQUATION-17";
  for (const kind of ["source_resolution_digest", "source_formula_ledger"]) researchArtifact(artifacts, kind)!.content.sourceReceipt = {
    inputArtifactId: artifacts[0].id, inputArtifactSha256: artifacts[0].sha256, notice: "Synthetic fixture identity only; not original text rereading." };
  rec(artifacts.find(a => a.id === "external:method")!.content.record).category = "literature_document";
  for (const stage of stages) {
    if (stage === stageId) break;
    const output = providedResearchTestResult(researchFixtureRequest(stage, artifacts)).artifacts[0];
    artifacts.push(researchFixtureArtifact(output.kind, output.content, stage));
  }
  const request: V4ProviderRequest = { ...researchFixtureRequest(stageId, artifacts), ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING },
    manualProvider: { modelId: "test-only-author", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 },
    remainingReadingBudget: { requests: 8, artifactAccess: 2 }, workspaceRetrievalBudget: { limit: 4, used: 0, remaining: 4 } };
  prepare(request);
  return request;
}

function prepare(request: V4ProviderRequest) {
  const native = prepareIdeaAssessment(request, request.artifacts), bytes = Buffer.byteLength(native.prompt);
  request.preparedInput = { ...native, protocolId: "manual-research-v1", protocolSha256: "b".repeat(64), promptSha256: sha(native.prompt), inputBytes: bytes,
    inputTokenUpperBound: bytes, ...request.manualProvider!, estimateKind: "utf8_byte_upper_bound", readArtifactIds: request.artifacts.map(a => a.id), sourceReceipts: [] };
}

/** Remove only the agreed engine-owned envelope and redundant frozen identity fields. */
function answer(request: V4ProviderRequest): Json {
  const content = structuredClone(providedResearchTestResult(request).artifacts[0].content);
  if (request.stageId === "idea_generation") for (const candidate of rows(content.candidates)) {
    delete candidate.id;
    candidate.sourceEntryIds = ["F1"];
  }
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

function decode(body: unknown, request: V4ProviderRequest): V4StageResult {
  const result = decodeIdeaAssessment(typeof body === "string" ? body : JSON.stringify(body), request);
  assert.deepEqual(validateV4Result(JSON.stringify(result), request), result);
  assert.deepEqual(validateIdeaAssessment(result, request), []);
  return result;
}

function rejected(body: unknown, request: V4ProviderRequest, expected?: RegExp): void {
  let diagnostic = "";
  try {
    const result = decodeIdeaAssessment(typeof body === "string" ? body : JSON.stringify(body), request);
    const issues = validateIdeaAssessment(result, request);
    if (issues.length) diagnostic = issues.join("; ");
    else { try { validateV4Result(JSON.stringify(result), request); } catch (error) { diagnostic = String(error); } }
  } catch (error) { diagnostic = String(error); }
  assert.ok(diagnostic, "Invalid scientific or identity input must not be accepted through the native protocol.");
  if (expected) assert.match(diagnostic, expected);
}

function correction(request: V4ProviderRequest, previous: Json) {
  const raw = JSON.stringify(previous), prepared = request.preparedInput!;
  request.kind = "format_repair";
  request.responseCorrection = { sourceAttemptId: "original-attempt", sourcePromptSha256: prepared.promptSha256, sourceInputBytes: prepared.inputBytes,
    sourceResponseSha256: sha(raw), sourceResponse: raw, inputFingerprint: request.inputFingerprint, stageId: request.stageId, modelId: request.modelId,
    repairIssuesSha256: "c".repeat(64), authoritySha256: "d".repeat(64), providerSha256: "e".repeat(64) };
  return request;
}

for (const stage of stages) test(`native ${stage} retains authored science while removing mechanical envelope copying`, () => {
  const request = fixture(stage), result = decode(answer(request), request);
  assert.equal(result.disposition, "advance");
  assert.equal(result.artifacts.length, 1);
  assert.equal(result.decision.remainingClaims, "unassessed");
  assert.equal(result.decision.remainingContribution, "unassessed");
  assert.equal(request.preparedInput!.responseTemplate.templateKind, IDEA_ASSESSMENT_TEMPLATE_KIND);
  assert.equal(typeof rec(result.artifacts[0].content.ideaAssessment).rawResponse, "string");
});

test("ordinary Idea input and response template are literally visible without a decoding task", () => {
  const request = fixture(), prompt = request.preparedInput!.prompt;
  assert.deepEqual(readResearchPromptSection(prompt, "RESPONSE_STRUCTURE"), JSON.parse(JSON.stringify(request.preparedInput!.responseTemplate)));
  const line = prompt.split("\n").find(item => item.startsWith("AUTHORITIES "))!;
  assert.equal(JSON.parse(line.slice(line.indexOf(" ") + 1)).mode, "plain");
  assert.equal((rec(readResearchPromptSection(prompt, "AUTHORITIES")).data as unknown[]).length, request.artifacts.length);
});

for (const stage of stages) test(`native ${stage} gives optional math and concise reasoning guidance without requiring new answer fields`, () => {
  const request = fixture(stage), fields = rec(request.preparedInput!.responseTemplate.fields);
  assert.match(String(fields.presentation), /explicit \$\.\.\.\$/);
  assert.match(String(fields.presentation), /plain notation remains accepted/);
  assert.match(String(fields.presentation), /Never change a frozen question/);
  assert.match(String(fields.concision), /concision never authorizes omitting it/);
  assert.equal(Object.hasOwn(rec(request.preparedInput!.responseTemplate.wireShape), "presentation"), false);
  assert.equal(Object.hasOwn(rec(request.preparedInput!.responseTemplate.wireShape), "concision"), false);
  assert.equal(decode(answer(request), request).disposition, "advance");
});

test("candidate IDs and Source entry aliases are exact bindings, never an inferred scientific choice", () => {
  const request = fixture(), result = decode(answer(request), request), candidates = rows(result.artifacts[0].content.candidates);
  assert.deepEqual(candidates.map(c => c.id), ["I1", "I2", "I3", "I4", "I5"]);
  assert.deepEqual(candidates.map(c => c.sourceEntryIds), Array.from({ length: 5 }, () => ["SOURCE-EQUATION-17"]));
});

for (const count of [4, 6]) test(`${count} candidates cannot be locally completed or truncated to five`, () => {
  const request = fixture(), body = answer(request), candidates = rows(body.candidates);
  body.candidates = count === 4 ? candidates.slice(0, 4) : [...candidates, structuredClone(candidates[0])];
  rejected(body, request);
});

for (const field of ["question", "noveltyProposition", "method", "assumptions", "successCriteria", "centralFailureConsequence"]) {
  test(`missing candidate ${field} requires authorship, not a generated placeholder`, () => {
    const request = fixture(), body = answer(request); delete rows(body.candidates)[0][field]; rejected(body, request);
  });
}

test("authored scalar list entries are losslessly accepted; missing optional lists do not require a repair call", () => {
  const request = fixture(), body = answer(request), candidate = rows(body.candidates)[0];
  for (const field of ["assumptions", "evidenceRequirements", "successCriteria"]) candidate[field] = (candidate[field] as string[])[0];
  delete body.limitations; delete candidate.sourceEntryIds;
  const c = rows(decode(body, request).artifacts[0].content.candidates)[0];
  assert.deepEqual(c.assumptions, [candidate.assumptions]); assert.deepEqual(c.sourceEntryIds, []);
});

test("unknown source identities and ambiguous candidate IDs are not guessed", () => {
  const request = fixture(), body = answer(request);
  rows(body.candidates)[0].sourceEntryIds = ["E404"]; rejected(body, request);
  const duplicate = answer(request); rows(duplicate.candidates)[0].id = "same"; rows(duplicate.candidates)[1].id = "same"; rejected(duplicate, request);
});

test("NCC binds five exact candidates and a supplied work without claiming live search", () => {
  const request = fixture("novelty_context_check"), result = decode(answer(request), request), c = result.artifacts[0].content;
  assert.equal(c.boardArtifactId, researchArtifact(request.artifacts, "idea_board")!.id);
  assert.equal(c.searchCoverage, "supplied_only");
  const work = rows(rows(c.assessments)[0].closestWorks)[0];
  assert.equal(work.evidenceArtifactId, "external:method"); assert.equal(work.locator, "/text"); assert.equal(work.accessLevel, "full_text");
});

test("missing and duplicate NCC rows are not replaced with eligibility", () => {
  const request = fixture("novelty_context_check"), missing = answer(request); rows(missing.assessments).pop();
  missing.assessments = rows(missing.assessments).slice(0, 4); rejected(missing, request);
  const duplicate = answer(request); rows(duplicate.assessments)[1].candidateId = "I1"; rejected(duplicate, request);
});

test("abstract comparisons remain abstract; explicit full-text upgrades are not granted", () => {
  const request = fixture("novelty_context_check"); rec(request.artifacts.find(a => a.id === "external:method")!.content.record).accessLevel = "abstract"; prepare(request);
  const body = answer(request), result = decode(body, request);
  assert.equal(rows(rows(result.artifacts[0].content.assessments)[0].closestWorks)[0].accessLevel, "abstract");
  rows(rows(body.assessments)[0].closestWorks)[0].accessLevel = "full_text"; rejected(body, request);
});

test("an unread full-text descriptor cannot be substituted for actual document text", () => {
  const request = fixture("novelty_context_check"), record = rec(request.artifacts.find(a => a.id === "external:method")!.content.record);
  delete record.text; record.schemaVersion = "v4-full-text-resource-v1"; record.readingStatus = "available_not_read"; prepare(request);
  rejected(answer(request), request);
});

for (const count of [1, 2, 3]) test(`selection may coherently retain ${count} authored frozen candidate(s)`, () => {
  const request = fixture("idea_confirmation"), body = answer(request), selected = Array.from({ length: count }, (_, i) => `I${i + 1}`);
  body.selectedCandidateIds = selected;
  body.contributionRoles = selected.map(candidateId => ({ candidateId, contribution: "Explicit synthetic component of the same question, not an additional target." }));
  body.rejectedAlternatives = ["I1", "I2", "I3", "I4", "I5"].filter(id => !selected.includes(id)).map(candidateId => ({ candidateId, reason: "Not required by the authored bounded synthetic question." }));
  assert.deepEqual(decode(body, request).artifacts[0].content.selectedCandidateIds, selected);
});

test("reserve candidates remain selectable without silently upgrading them", () => {
  const request = fixture("idea_confirmation"), novelty = researchArtifact(request.artifacts, "novelty_context_check")!;
  rows(novelty.content.assessments)[0].status = "reserve"; prepare(request);
  assert.deepEqual(decode(answer(request), request).artifacts[0].content.selectedCandidateIds, ["I1"]);
  assert.equal(rows(novelty.content.assessments)[0].status, "reserve");
});

test("every advertised candidate alias resolves its own row even when custom IDs collide with ordinary aliases", () => {
  const request = fixture("idea_confirmation"), board = researchArtifact(request.artifacts, "idea_board")!, novelty = researchArtifact(request.artifacts, "novelty_context_check")!;
  const actualIds = ["I2", "I1", "I3", "I4", "I5"];
  rows(board.content.candidates).forEach((item, index) => { item.id = actualIds[index]; });
  rows(novelty.content.assessments).forEach((item, index) => { item.candidateId = actualIds[index]; });
  prepare(request);
  const directory = rows(rec(request.preparedInput!.responseTemplate.directory).candidates), first = directory[0];
  const body = answer(request);
  body.selectedCandidateIds = [first.ref];
  body.contributionRoles = [{ candidateId: first.ref, contribution: "The first exact frozen synthetic candidate, not the second." }];
  body.rejectedAlternatives = directory.slice(1).map(item => ({ candidateId: item.ref, reason: "Not selected in this bounded synthetic question." }));
  const content = decode(body, request).artifacts[0].content;
  assert.deepEqual(content.selectedCandidateIds, [first.candidateId]);
  assert.deepEqual(content.selectedCandidateIds, ["I2"]);
  assert.equal(rows(content.contributionRoles)[0].candidateId, "I2");
});

test("excluded candidates cannot be selected through the compact alias path", () => {
  const request = fixture("idea_confirmation"); rows(researchArtifact(request.artifacts, "novelty_context_check")!.content.assessments)[0].status = "excluded"; prepare(request);
  rejected(answer(request), request, /Excluded|excluded/);
});

test("selection cannot omit scientific rejection reasons or smuggle a fourth candidate", () => {
  const request = fixture("idea_confirmation"), missing = answer(request); missing.rejectedAlternatives = []; rejected(missing, request);
  const tooMany = answer(request); tooMany.selectedCandidateIds = ["I1", "I2", "I3", "I4"]; rejected(tooMany, request);
});

test("Research Contract copies the frozen question, selection order and complete target exactly", () => {
  const request = fixture("research_target_contract"), selection = researchArtifact(request.artifacts, "idea_selection")!;
  selection.content.synthesisQuestion = "  Exact synthetic question with deliberate whitespace?  "; prepare(request);
  const body = answer(request), result = decode(body, request), content = result.artifacts[0].content;
  assert.equal(rec(content.target).question, selection.content.synthesisQuestion);
  assert.equal(rec(content.target).selectionArtifactId, selection.id);
  assert.deepEqual(rec(content.target).selectedCandidateIds, selection.content.selectedCandidateIds);
  assert.deepEqual(rec(content.targetNovelty).assessedTarget, content.target);
  assert.equal(rec(content.claimEvidenceContract).targetQuestion, selection.content.synthesisQuestion);
});

test("an explicit conflicting frozen target is rejected, never silently overwritten", () => {
  const request = fixture("research_target_contract"), body = answer(request); rec(body.target).question = "Different scientific question."; rejected(body, request);
});

test("provisional contract can proceed without full text while novelty remains unresolved", () => {
  const request = fixture("research_target_contract"), body = answer(request), novelty = rec(body.targetNovelty), cec = rec(body.claimEvidenceContract);
  rec(request.artifacts.find(a => a.id === "external:method")!.content.record).accessLevel = "abstract"; prepare(request);
  novelty.status = "provisional"; novelty.unresolvedIssues = ["Direct full-text novelty comparison is still required at Evidence Synthesis."];
  for (const dep of rows(cec.dependencies)) if (["novelty", "minimum_contribution"].includes(String(dep.kind))) { dep.status = "unresolved"; dep.evidenceIds = []; }
  const result = decode(body, request), content = result.artifacts[0].content;
  const projected = projectResearchScope([...request.artifacts, researchFixtureArtifact("research_contract_bundle", content, "research_target_contract")]);
  assert.equal(projected.centralTargetViable, true); assert.equal(projected.minimumContributionViable, true);
  assert.equal(projected.dependencyStatuses.N1, "unresolved"); assert.equal(projected.retainedDependenciesSupported, false);
});

test("provisional novelty without disclosed unresolved work is not silently completed", () => {
  const request = fixture("research_target_contract"), body = answer(request), novelty = rec(body.targetNovelty);
  novelty.status = "provisional"; novelty.unresolvedIssues = [];
  rows(rec(body.claimEvidenceContract).dependencies).filter(dep => dep.kind === "novelty").forEach(dep => { dep.status = "unresolved"; dep.evidenceIds = []; });
  rejected(body, request, /Provisional|provisional|unresolved/);
});

test("distinct novelty cannot bypass missing full text with compact work aliases", () => {
  const request = fixture("research_target_contract"), body = answer(request);
  rec(request.artifacts.find(a => a.id === "external:method")!.content.record).accessLevel = "abstract"; prepare(request);
  rejected(body, request, /full.text|Novelty|novelty/);
});

test("contract auto IDs preserve an explicitly authored dependency graph and reciprocal obligations", () => {
  const request = fixture("research_target_contract"), body = answer(request), cec = rec(body.claimEvidenceContract), deps = rows(cec.dependencies), obs = rows(cec.obligations);
  const depMap = new Map(deps.map((dep, index) => [String(dep.id), `D${index + 1}`]));
  const obMap = new Map(obs.map((ob, index) => [String(ob.id), `O${index + 1}`]));
  const mapped = (value: unknown, map: Map<string, string>) => (value as string[]).map(id => map.get(id)!);
  for (const dep of deps) { delete dep.id; dep.dependsOn = mapped(dep.dependsOn, depMap); }
  for (const ob of obs) delete ob.id;
  for (const claim of rows(cec.claims)) { delete claim.id; claim.dependencyIds = mapped(claim.dependencyIds, depMap); claim.evidenceRequirementIds = mapped(claim.evidenceRequirementIds, obMap); }
  rec(body.targetNovelty).noveltyDependencyIds = mapped(rec(body.targetNovelty).noveltyDependencyIds, depMap);
  rec(cec.minimumContribution).dependencyIds = mapped(rec(cec.minimumContribution).dependencyIds, depMap);
  const result = decode(body, request), contract = rec(result.artifacts[0].content.claimEvidenceContract);
  assert.deepEqual(rows(contract.dependencies).map(dep => dep.id), deps.map((_dep, i) => `D${i + 1}`));
  assert.deepEqual(rows(contract.obligations).map(ob => ob.id), obs.map((_ob, i) => `O${i + 1}`));
  assert.deepEqual(rows(contract.claims).map(claim => claim.id), ["C1"]);
});

for (const defect of ["cycle", "missing reciprocal obligation", "pre-supported future computation", "missing minimum novelty", "blocked exact novelty"] as const) {
  test(`contract integrity is not weakened for native ${defect}`, () => {
    const request = fixture("research_target_contract"), body = answer(request), cec = rec(body.claimEvidenceContract), deps = rows(cec.dependencies);
    if (defect === "cycle") deps[0].dependsOn = [deps[0].id];
    if (defect === "missing reciprocal obligation") rows(cec.obligations)[0].claimIds = [];
    if (defect === "pre-supported future computation") deps.find(dep => dep.kind === "computation")!.status = "supported";
    if (defect === "missing minimum novelty") rec(cec.minimumContribution).dependencyIds = ["M1"];
    if (defect === "blocked exact novelty") rec(body.targetNovelty).status = "blocked";
    rejected(body, request);
  });
}

test("explicit completed boundary assessment records honest closure without inventing an Idea artifact", () => {
  const request = fixture(), body = { read: "all", action: "close_evidence_insufficient", reason: "The author has assessed the supplied synthetic evidence and cannot formulate five defensible questions from it.", boundaryComplete: true, evidence: ["A3"], issues: ["Insufficient usable source grounding; not proof of an invalid premise."] };
  const result = decode(body, request);
  assert.equal(result.disposition, "close_evidence_insufficient"); assert.deepEqual(result.artifacts, []);
  assert.equal(result.decision.reviewStatus, "complete");
  assert(result.decision.evidenceIds.includes(researchArtifact(request.artifacts, "source_formula_ledger")!.id));
});

test("closure cannot fabricate completed scientific boundary review from an action string alone", () => {
  const request = fixture(); rejected({ read: "all", action: "close_evidence_insufficient", reason: "Missing evidence.", evidence: ["A3"], issues: ["Unknown."] }, request);
});

for (const read of [undefined, false, "some"]) test(`native Idea never infers missing all-input reading: ${String(read)}`, () => {
  const request = fixture(), body = answer(request); if (read === undefined) delete body.read; else body.read = read; rejected(body, request);
});

test("native response raw bytes and canonical scientific values are replay-bound", () => {
  const request = fixture(), result = decode(answer(request), request), forged = structuredClone(result);
  rows(forged.artifacts[0].content.candidates)[0].question = "Altered after authorship.";
  assert.ok(validateIdeaAssessment(forged, request).length);
  const forgedStatus = structuredClone(result); forgedStatus.decision.remainingContribution = "supported";
  assert.ok(validateIdeaAssessment(forgedStatus, request).length);
  const forgedAudit = structuredClone(result); rec(forgedAudit.artifacts[0].content.ideaAssessment).rawResponse = JSON.stringify({ read: "all" });
  assert.ok(validateIdeaAssessment(forgedAudit, request).length);
});

test("creation-bound protocol and immutable directory cannot be silently swapped", () => {
  const request = fixture(), body = answer(request); request.preparedInput!.responseTemplate.directorySha256 = "f".repeat(64); rejected(body, request);
  const legacy = fixture(); delete legacy.ideaAssessmentPolicy; rejected(answer(legacy), legacy);
});

test("ambiguous JSON and missing scientific content do not gain native acceptance", () => {
  const request = fixture();
  for (const body of ['{"read":"all","read":"some"}', '{"read":"all","candidate":', { read: "all", action: "advance", reason: "No actual candidate board." }]) rejected(body, request);
});

test("undeclared routing and forged auxiliary evidence are inert diagnostics, not accepted authority", () => {
  const request = fixture(), body = { ...answer(request), upstreamRoute: "source_formula_ledger", auxiliary: { evidenceIds: ["missing"], candidateId: "sixth" } };
  const result = decode(body, request), content = result.artifacts[0].content, audit = rec(content.ideaAssessment);
  assert.equal(result.disposition, "advance"); assert.equal(content.upstreamRoute, undefined); assert.equal(content.auxiliary, undefined);
  assert(rows(audit.quarantinedRows).some(row => String(row.rawJson).includes("source_formula_ledger")));
  assert(rows(audit.quarantinedRows).some(row => String(row.rawJson).includes("missing")));
  assert(!result.decision.evidenceIds.includes("missing"));
});

test("same-input bound format patch fills missing read without repeating or changing candidate science", () => {
  const request = fixture(), old = answer(request); delete old.read; correction(request, old);
  const result = decode({ patch: { read: "all" } }, request);
  assert.equal(rows(result.artifacts[0].content.candidates)[0].question, rows(old.candidates)[0].question);
  assert.equal(rec(result.artifacts[0].content.ideaAssessment).rawResponse, '{"patch":{"read":"all"}}');
});

test("same-stage correction cannot omit an adverse scientific limitation through a full replacement", () => {
  const request = fixture(), old = answer(request); old.limitations = ["A synthetic independent control refutes the proposed interpretation; this adverse observation must remain."];
  delete old.read; correction(request, old);
  const replacement = { ...old, read: "all" }; delete replacement.limitations;
  rejected(replacement, request);
});

test("format correction may fix an invalid enum spelling while preserving the real scientific fields", () => {
  const request = fixture(), old = answer(request); rows(old.candidates)[0].feasibility = "uncertan"; correction(request, old);
  const replacement = structuredClone(old); rows(replacement.candidates)[0].feasibility = "uncertain";
  assert.equal(rows(decode(replacement, request).artifacts[0].content.candidates)[0].feasibility, "uncertain");
});

for (const binding of ["inputFingerprint", "modelId", "stageId", "sourceResponseSha256"] as const) test(`a format patch cannot consume a mismatched ${binding} correction source`, () => {
  const request = fixture(), old = answer(request); delete old.read; correction(request, old);
  request.responseCorrection![binding] = "unrelated";
  rejected({ patch: { read: "all" } }, request);
});

for (const stage of stages) test(`registered manual protocol dispatches new ${stage} to native decoding and scientific validation`, () => {
  const request = fixture(stage); request.preparedInput = manualResearchProtocol.prepare(request);
  const result = decodeManualResearchResponse(JSON.stringify(answer(request)), request);
  assert.equal(request.preparedInput.responseTemplate.templateKind, IDEA_ASSESSMENT_TEMPLATE_KIND);
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
});

test("an unbound legacy Idea session retains its original full-envelope protocol", () => {
  const request = fixture(); delete request.ideaAssessmentPolicy; request.preparedInput = manualResearchProtocol.prepare(request);
  assert.notEqual(request.preparedInput.responseTemplate.templateKind, IDEA_ASSESSMENT_TEMPLATE_KIND);
  const old = providedResearchTestResult(request), result = decodeManualResearchResponse(JSON.stringify(old), request);
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
  assert.equal(result.artifacts[0].content.ideaAssessment, undefined);
});

test("scientific Idea repair without a bound correction source requests a complete response, not a patch", () => {
  const request = fixture("research_target_contract");
  request.kind = "scientific_repair"; request.responseRecoveryPolicy = { ...RESPONSE_RECOVERY_BINDING };
  request.repairIssues = ["Synthetic requested scientific correction within this same unaccepted contract."]; delete request.responseCorrection;
  prepare(request);
  const field = String(rec(request.preparedInput!.responseTemplate.fields).corrections), guidance = responseCorrectionGuidance(request)[0];
  for (const text of [field, guidance]) {
    assert.match(text, /complete compact (?:Idea )?response/);
    assert.match(text, /not a patch/);
    assert.match(text, /format_repair/); assert.match(text, /responseCorrection/);
    assert.doesNotMatch(text, /\{patch:/);
  }
});

test("only an actually bound format repair offers the compact Idea patch option", () => {
  const request = fixture(), previous = answer(request); delete previous.read; correction(request, previous);
  request.responseRecoveryPolicy = { ...RESPONSE_RECOVERY_BINDING }; request.repairIssues = ["Synthetic missing read declaration."];
  prepare(request);
  for (const text of [String(rec(request.preparedInput!.responseTemplate.fields).corrections), responseCorrectionGuidance(request)[0]]) {
    assert.match(text, /format_repair request carries its bound responseCorrection/);
    assert.match(text, /\{patch:/);
  }
  delete request.responseCorrection; prepare(request);
  for (const text of [String(rec(request.preparedInput!.responseTemplate.fields).corrections), responseCorrectionGuidance(request)[0]]) {
    assert.match(text, /not a patch/); assert.doesNotMatch(text, /\{patch:/);
  }
});

/** Fix pack 17 regression: the research_target_contract deadlock observed on 2026-09-19 in blind-API
 *  run 85af50f1. targetNovelty.noveltyDependencyIds admits only kind:"novelty" rows, of which a
 *  contract holds exactly one; the author had also listed the minimum_contribution row. The rejection
 *  therefore demanded that ID be dropped and the anti-erase rule refused to let it go, so the stage
 *  had no legal answer at all, failed, and downgraded the run. These pin the escape open and both of
 *  its boundaries shut. The fixture mirrors the live shape: N1 is the sole novelty row, M1 the
 *  minimum_contribution one, exactly as D9 and D10 stood in the run. */

/** An engine rejection naming exactly these IDs, in the shape scientificValidation now emits: the offenders
 *  on the operative line, the accepted set on a trailing REFERENCE_ONLY line that licenses nothing. */
function subsetRejection(field: string, unknown: string[], accepted: string[]): string {
  return `${field} must be distinct accepted IDs; unknown ${JSON.stringify(unknown)}.`
    + `\nreference only, no ID on this line is licensed for deletion: accepted ${JSON.stringify(accepted)}\n`;
}

/** The authored answer with the sole novelty row plus the minimum_contribution row cross-linked,
 *  which is the exact input the validator rejects and the anti-erase rule then refused to repair. */
function deadlockedContract(): { request: V4ProviderRequest; keep: string; drop: string } {
  const request = fixture("research_target_contract"), previous = answer(request);
  const deps = rows(rec(previous.claimEvidenceContract).dependencies);
  const keep = String(deps.find(row => row.kind === "novelty")!.id);
  const drop = String(deps.find(row => row.kind === "minimum_contribution")!.id);
  rec(previous.targetNovelty).noveltyDependencyIds = [keep, drop];
  correction(request, previous);
  return { request, keep, drop };
}

test("a format repair may drop the cross-link ID its own rejection named", () => {
  const { request, keep, drop } = deadlockedContract();
  request.repairIssues = [subsetRejection("Exact novelty dependencies", [drop], [keep])];
  const result = decode({ patch: { targetNovelty: { noveltyDependencyIds: [keep] } } }, request);
  assert.deepEqual(rec(result.artifacts[0].content.targetNovelty).noveltyDependencyIds, [keep],
    "the one repair the rejection admits must be reachable, or the stage has no legal answer at all");
});

test("a format repair cannot empty a cross-link even when the rejection named every entry it held", () => {
  const { request, keep, drop } = deadlockedContract();
  // The accepted set now prints on a reference-only line, so `keep` carries no deletion licence at all.
  // Clearing the field must still fail with the dedicated non-empty floor, which is evaluated before the
  // erase rule precisely so this boundary keeps being the one reported: citing nothing may never be
  // cheaper than citing the right ID.
  request.repairIssues = [subsetRejection("Exact novelty dependencies", [drop], [keep])];
  rejected({ patch: { targetNovelty: { noveltyDependencyIds: [] } } }, request, /cannot empty/);
});

test("an ID printed only on a reference-only line carries no deletion licence", () => {
  const { request, keep, drop } = deadlockedContract();
  // This is the whole of B1: the accepted set is still printed, so one round can repair the field, but
  // being shown to be valid must not be what makes a valid ID erasable.
  const licensed = rejectedReferenceIds([subsetRejection("Exact novelty dependencies", [drop], [keep])]);
  assert.equal(licensed.has(drop), true, "the offender the rejection names stays licensed");
  assert.equal(licensed.has(keep), false, "an accepted ID shown for reference must never become deletable");
  request.repairIssues = [subsetRejection("Exact novelty dependencies", [drop], [keep])];
  rejected({ patch: { targetNovelty: { noveltyDependencyIds: [drop] } } }, request, /cannot erase/);
});

test("a format repair cannot drop a cross-link ID no rejection named", () => {
  const { request, keep } = deadlockedContract();
  // A rejection about an unrelated field names neither ID, so it licenses no deletion here.
  request.repairIssues = ["Target scope must state an honest actual value, not an invented default."];
  rejected({ patch: { targetNovelty: { noveltyDependencyIds: [keep] } } }, request, /cannot erase/);
});

/** Blind-API run of 2026-09-19, derivation_execution: the engine names an offending source-use pair
 *  as "P7/entry" (derivationSourceUse.ts:78,84), so the whole compound was one token and the bare
 *  entry ID carried no deletion licence. The only repair that rejection admits was refused, and the
 *  stage had to spend its scarcer scientific allowance. A compound must license each identity it is
 *  built from - and nothing beyond them. */
test("a compound rejection notation licenses dropping either identity it names", () => {
  const { request, keep, drop } = deadlockedContract();
  request.repairIssues = [`Source-use pair ${keep}/${drop} must be present in the frozen novelty closure.`];
  const result = decode({ patch: { targetNovelty: { noveltyDependencyIds: [keep] } } }, request);
  assert.deepEqual(rec(result.artifacts[0].content.targetNovelty).noveltyDependencyIds, [keep],
    "a pair rejection can only be repaired by dropping one of its own halves");
});

test("a compound rejection notation licenses nothing beyond the identities it names", () => {
  const { request, keep } = deadlockedContract();
  // The compound names keep on both sides and the other entry nowhere, so removing that one stays refused.
  request.repairIssues = [`Source-use pair ${keep}/${keep} must be present in the frozen novelty closure.`];
  rejected({ patch: { targetNovelty: { noveltyDependencyIds: [keep] } } }, request, /cannot erase/);
});

test("the erase refusal reports the licence it applied instead of leaving it to be inferred", () => {
  const { request, keep } = deadlockedContract();
  request.repairIssues = ["Target scope must state an honest actual value, not an invented default."];
  rejected({ patch: { targetNovelty: { noveltyDependencyIds: [keep] } } }, request, /of what you removed they name none/);
});

/** The tokeniser IS the licence, so its widening needs its own boundary test. Every identity this
 *  engine assigns or displays carries a digit; ordinary words, pointer segments and URL hosts do
 *  not, which is the whole of the rule. */
test("only an identity join contributes its parts to a deletion licence", () => {
  const licence = (issue: string) => [...rejectedReferenceIds([issue])];
  assert(licence("Source-use pair P7/document_001_source_chunk_0008__inline_0020 must be present in the frozen plan and selected source closure.")
    .includes("document_001_source_chunk_0008__inline_0020"), "the compound the observed run deadlocked on must license its own halves");
  for (const [issue, absent] of [
    ["Algorithm A1 needs its generator/data binding.", "data"],
    ["Input D4 selector /records/0/value does not resolve in supplied evidence.", "records"],
    ["See https://arxiv.org/abs/2601.18133v2 for the admitted identity.", "abs"],
    ["Unknown evidence external:method; use a displayed A alias.", "method"],
  ] as const) assert(!licence(issue).includes(absent), `${issue} must not license dropping ${absent}`);
});
