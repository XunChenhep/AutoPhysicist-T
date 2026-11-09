import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { prepareLiteratureAssessment, decodeLiteratureAssessment, validateLiteratureAssessment } from "../src/v4/literatureAssessmentProtocol.js";
import { parseCompactAssessment } from "../src/v4/compactAssessmentJson.js";
import { LITERATURE_ASSESSMENT_BINDING } from "../src/v4/literatureAssessmentPolicy.js";
import { parseWorkspaceToolRequest, workspaceToolPolicyRecord } from "../src/v4/workspaceToolRequests.js";
import { validateV4Result } from "../src/v4/contract.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { researchFixtureArtifact as artifact } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";

type Json = Record<string, unknown>;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const answer = () => ({ summary: "Synthetic fixture only: bounded source assessment, no novelty clearance.", read: "all" });
function external(id: string, accessLevel: string, category = "literature_document"): V4Artifact {
  return { ...artifact("external_evidence", { admission: "operator_supplied", record: { category, accessLevel, text: "Synthetic supplied text, not scientific research.", title: id } }, "literature_survey", id), author: "local_mechanical" };
}
function fixture(available = true) {
  const artifacts = [
    { ...artifact("source_seed", { text: "Synthetic source only." }, "reference_intake", "seed"), author: "user_seed" as const },
    artifact("source_resolution_digest", { summary: "Synthetic source." }),
    artifact("source_formula_ledger", { equations: [] }),
    { ...artifact("external_evidence", { admission: "engine_observed", record: workspaceToolPolicyRecord(true) }, "literature_survey", "policy"), author: "local_mechanical" as const },
    ...(available ? [external("abstract:one", "abstract"), external("uploaded:two", "full_text"), external("descriptor", "supporting_material"), external("search:raw", "metadata", "literature_search")] : []),
  ];
  const request: V4ProviderRequest = { stageProtocolId: "manual-research-v1", sessionId: "synthetic", attemptId: "synthetic-attempt", stageId: "literature_survey", kind: "author",
    modelId: "synthetic", manualProvider: { modelId: "synthetic", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 },
    literatureAssessmentPolicy: { ...LITERATURE_ASSESSMENT_BINDING }, inputFingerprint: "a".repeat(64), subject: { kind: "source_scope", artifactId: "seed" },
    artifacts, requiredArtifactKinds: ["literature_survey"], repairIssues: [], signal: new AbortController().signal,
    workspaceRetrievalBudget: { limit: 4, used: 0, remaining: 4 }, remainingReadingBudget: { requests: 8, artifactAccess: 2 } };
  prepare(request);
  return request;
}
function prepare(request: V4ProviderRequest) {
  const native = prepareLiteratureAssessment(request, request.artifacts), bytes = Buffer.byteLength(native.prompt);
  request.preparedInput = { ...native, protocolId: "manual-research-v1", protocolSha256: "b".repeat(64), promptSha256: sha(native.prompt), inputBytes: bytes,
    inputTokenUpperBound: bytes, ...request.manualProvider!, estimateKind: "utf8_byte_upper_bound", readArtifactIds: request.artifacts.map(item => item.id), sourceReceipts: [] };
}
function decode(body: unknown, request = fixture()) {
  const raw = typeof body === "string" ? body : JSON.stringify(body), result = decodeLiteratureAssessment(raw, request);
  assert.deepEqual(validateV4Result(JSON.stringify(result), request), result);
  assert.deepEqual(validateLiteratureAssessment(result, request), []);
  return result;
}

test("two-slot survey advances as an explicitly limited record, never as novelty/support", () => {
  const request = fixture(false), result = decode(answer(), request), c = result.artifacts[0].content;
  assert.equal(result.disposition, "advance"); assert.equal(result.decision.remainingContribution, "unassessed");
  assert.deepEqual(c.references, []); assert.deepEqual(c.searchRecords, []);
  assert.match(JSON.stringify(c.limitationsAndUnknowns), /No eligible external literature/);
  assert.match(JSON.stringify(c.limitationsAndUnknowns), /not a zero-hit/);
});
test("ordinary evidence, alias directory and answer form are directly readable without custom decoding", () => {
  const request = fixture(), prompt = request.preparedInput!.prompt;
  const line = prompt.split("\n").find(item => item.startsWith("AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS "))!;
  assert.equal(JSON.parse(line.slice(line.indexOf(" ") + 1)).mode, "plain");
  assert(prompt.split("\n").some(item => item.startsWith("RESPONSE_STRUCTURE ") && item.includes('"ref":"L1"')));
  assert.deepEqual(readResearchPromptSection(prompt, "RESPONSE_STRUCTURE"), request.preparedInput!.responseTemplate);
  assert.equal((readResearchPromptSection(prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as Json[]).length, request.artifacts.length);
  assert.doesNotMatch(prompt, /Expand EVERY|LOSSLESS_RESEARCH_CONTEXT /);
});

test("comparison guidance orients to supplied source fields and hands off full-text gaps without granting acquisition", () => {
  const request = fixture(), prepared = request.preparedInput!, template = prepared.responseTemplate;
  assert.match(prepared.prompt, /COMPARISON-FIRST SURVEY/);
  assert.match(prepared.prompt, /no fixed paper count establishes adequate coverage/);
  assert.match(prepared.prompt, /conciseSummary, mainQuestions, sourceClaims and limitationsAndUnknowns/);
  assert.match(prepared.prompt, /statementsAndConstraints and equation\/inline entries/);
  assert.match(prepared.prompt, /reading selected fields alone is partial reading/);
  assert.match(prepared.prompt, /does not authorize a new full-text acquisition tool/);
  assert.match(prepared.prompt, /such as Novelty Context Check/);
  assert.equal((template.workspaceToolCapability as Json).tool, "literature_search");
  assert.deepEqual(Object.keys(template.wireShape as Json), ["summary", "read", "references", "searchNotes", "gaps", "limitations"]);
  assert.match(String((template.fieldGuidance as Json).gaps), /why it could change the assessment/);
  const gap = "L1: the decisive method comparison needs full text; its abstract does not settle the assumption.";
  const c = decode({ summary: "Limited comparison, without novelty clearance.", read: ["seed", "L1"],
    references: [{ ref: "L1", findings: "A reported abstract-level method.", relevance: "A potentially close method; its difference remains unresolved." }],
    gaps: [gap] }, request).artifacts[0].content;
  assert.equal((c.references as Json[])[0].accessLevel, "abstract");
  assert((c.unresolvedIssues as string[]).includes(gap));
  assert.equal((c.literatureAssessment as Json).status, "recorded_not_scientifically_certified");
  assert.deepEqual(request.workspaceRetrievalBudget, { limit: 4, used: 0, remaining: 4 });
});

test("older saved Literature writing guidance retains its exact response binding and adverse result", () => {
  const request = fixture();
  request.preparedInput!.responseTemplate.fieldGuidance = { required: "Archived two-slot survey contract." };
  const raw = JSON.stringify({ ...answer(), gaps: ["The closest supplied work may defeat the proposed distinction."],
    references: [{ ref: "L1", findings: "Only the abstract was supplied.", limitations: ["The claimed distinction remains unresolved."] }] });
  const result = decode(raw, request), c = result.artifacts[0].content;
  assert.equal((c.literatureAssessment as Json).rawResponse, raw);
  assert((c.unresolvedIssues as string[]).includes("The closest supplied work may defeat the proposed distinction."));
  assert.equal((c.references as Json[])[0].accessLevel, "abstract");
  assert.equal(result.decision.remainingContribution, "unassessed");
});
test("larger repeated evidence retains exact text with visible directories and existing lossless fallback", () => {
  const request = fixture(), longText = "Only synthetic complete text; not a research finding. ".repeat(6500);
  for (const id of ["large-a", "large-b"]) {
    const item = external(id, "full_text"); (item.content.record as Json).text = longText; request.artifacts.push(item);
  }
  prepare(request);
  const prompt = request.preparedInput!.prompt;
  const line = prompt.split("\n").find(item => item.startsWith("AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS "))!;
  assert.equal(JSON.parse(line.slice(line.indexOf(" ") + 1)).mode, "packed");
  assert(prompt.split("\n").some(item => item.startsWith("RESPONSE_STRUCTURE ") && item.includes('"ref":"L1"')));
  const decoded = readResearchPromptSection(prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
  assert.equal((decoded.find(item => item.id === "large-a")!.content.record as Json).text, longText);
  assert.equal((decoded.find(item => item.id === "large-b")!.content.record as Json).text, longText);
});
test("short identities bind exact access/locator and accept lossless string limitations", () => {
  const result = decode({ ...answer(), references: [{ ref: "L1", findings: "Only a reported abstract finding.", relevance: "Model context.", limitations: "Abstract only." },
    { ref: "L2", findings: "Operator-supplied full text, not live acquisition." }] });
  const refs = result.artifacts[0].content.references as Json[];
  assert.equal(refs[0].evidenceArtifactId, "abstract:one"); assert.equal(refs[0].accessLevel, "abstract"); assert.equal(refs[0].locator, "/text");
  assert.deepEqual(refs[0].limitations, ["Abstract only."]); assert.equal(refs[1].accessLevel, "full_text");
  assert.doesNotMatch(JSON.stringify(refs), /policy|descriptor|search:raw|source_formula/);
});
test("Source-as-literature and explicit access upgrades are quarantined without losing a valid observation", () => {
  const result = decode({ ...answer(), references: [{ ref: "L1", findings: "Negative observation.", limitations: ["Do not upgrade."] },
    { ref: "source_formula_ledger:source_formula_ledger", findings: "Wrong identity.", limitations: "String was a previous failure." },
    { ref: "L2", findings: "Wrong override.", accessLevel: "numeric_payload" }], invented: { upstreamRoute: "go-back", evidenceIds: ["absent"] } });
  const c = result.artifacts[0].content, audit = c.literatureAssessment as Json;
  assert.equal((c.references as Json[]).length, 1); assert.equal((audit.quarantinedRows as Json[]).length, 3);
  assert.match(String(audit.rawResponse), /absent/); assert.match(JSON.stringify(c.unresolvedIssues), /Unknown/);
});
test("all conflicting duplicate rows are quarantined, independent rows survive", () => {
  const c = decode({ ...answer(), references: [{ ref: "L1", findings: "One" }, { ref: "L1", findings: "Two" }, { ref: "L2", findings: "Preserved negative." }] }).artifacts[0].content;
  assert.deepEqual((c.references as Json[]).map(item => item.evidenceArtifactId), ["uploaded:two"]);
  assert.equal(((c.literatureAssessment as Json).quarantinedRows as Json[]).length, 2);
});
for (const [name, value] of [["wrong optional arrays", { references: 13, gaps: ["Retain this concern.", false], limitations: {} }],
  ["single row", { references: { ref: "L1", findings: "Reported observation." } }], ["empty optional slots", { references: [], gaps: [], limitations: [] }]] as const) {
  test(`optional shape does not stall a usable limited survey: ${name}`, () => { assert.equal(decode({ ...answer(), ...value }).disposition, "advance"); });
}
for (const raw of ['{"summary":"one","summary":"two","read":"all"}', '{"summary":"ok","read":"all","x":{"a":1,"a":2}}', '{"summary":"ok","read":"all","x":1e999}', '{"summary":"unfinished'])
  test(`ambiguous or incomplete JSON never gains scientific acceptance: ${raw.slice(0, 50)}`, () => { assert.throws(() => decode(raw)); });
test("whole JSON fences can be removed without modifying values or source raw response", () => {
  const raw = `\uFEFF\n\x60\x60\x60json\n${JSON.stringify(answer())}\n\x60\x60\x60`;
  assert.deepEqual(parseCompactAssessment(raw), answer());
  assert.equal((decode(raw).artifacts[0].content.literatureAssessment as Json).rawResponse, raw);
});
for (const read of [undefined, false, "some", []]) test(`missing or false reading is not locally invented: ${String(read)}`, () => {
  assert.throws(() => decode({ summary: "Synthetic", ...(read === undefined ? {} : { read }) }), /read:'all'/);
});
test("frozen directory and policy cannot be switched or omitted", () => {
  const request = fixture(); request.preparedInput!.responseTemplate.directorySha256 = "c".repeat(64);
  assert.throws(() => decode(answer(), request), /immutable directory/);
  const legacy = fixture(); delete legacy.literatureAssessmentPolicy;
  assert.throws(() => decode(answer(), legacy), /creation-bound/);
});
test("canonical record is checked by deterministic replay, not trusted metadata", () => {
  const request = fixture(), result = decode(answer(), request);
  result.decision.remainingContribution = "supported";
  assert.match(validateLiteratureAssessment(result, request).join(" "), /replay/);
});
test("compact query binds existing policy, fingerprint, raw hash and deterministic IDs without another model call", () => {
  const request = fixture(), raw = JSON.stringify({ search: ["synthetic test only", { provider: "arxiv", query: "all:synthetic", maxResults: 2 }] });
  const pending = parseWorkspaceToolRequest(raw, request); assert(pending);
  assert.equal(pending.responseSha256, sha(raw)); assert.equal(pending.inputFingerprint, request.inputFingerprint);
  assert.equal(pending.policyArtifactId, "policy");
  assert.deepEqual(pending.queries, [{ provider: "inspire", query: "synthetic test only", id: "Q1" }, { provider: "arxiv", query: "all:synthetic", maxResults: 2, id: "Q2" }]);
});
test("query batch size, frozen task claims and post-current reading slots are separate beside the answer form", () => {
  const request = fixture(); request.kind = "artifact_access";
  request.workspaceRetrievalBudget = { limit: 4, used: 1, remaining: 3 };
  request.remainingReadingBudget = { requests: 6, artifactAccess: 2 };
  prepare(request);
  const template = request.preparedInput!.responseTemplate;
  const planning = template.retrievalPlanning as Json;
  assert.equal(planning.maxQueriesPerBatch, 2);
  assert.deepEqual(planning.taskRetrieval, { limit: 4, used: 1, remaining: 3 });
  assert.deepEqual(planning.stageBeforeCurrent, { requests: 6, artifactAccess: 2 });
  assert.deepEqual(planning.afterCurrentToolResponse, { requestsAfterCurrent: 5, materialAccessAfterCurrent: 1, followupCalls: 1,
    finalJudgmentCalls: 1, additionalReadingBatches: 0 });
  assert.equal(planning.searchOfferedNow, true);
  assert.match(String(planning.rule), /PER BATCH.*not two searches.*One dispatched batch consumes one task retrieval operation/);
  assert.match(String(planning.rule), /limited survey after one batch is allowed/);
  assert.match(String(template.searchRules), /short broad topic\/method query.*focused nearest-work query/);
  assert.match(String(template.searchRules), /does not rewrite, invent, broaden or automatically retry/);
  const raw = JSON.stringify({ search: ["  exact broad query  ", { provider: "inspire", query: "exact focused query" }] });
  assert.deepEqual(parseWorkspaceToolRequest(raw, request)!.queries.map(item => item.query), ["  exact broad query  ", "exact focused query"]);
  assert.equal(decode(answer(), request).disposition, "advance", "another available batch is not mandatory");
});
test("last material slot cannot offer a tool whose follow-up assessment would require a new allowance", () => {
  const request = fixture(); request.kind = "artifact_access";
  request.remainingReadingBudget = { requests: 5, artifactAccess: 1 };
  request.workspaceRetrievalBudget = { limit: 4, used: 1, remaining: 3 };
  prepare(request);
  const template = request.preparedInput!.responseTemplate, planning = template.retrievalPlanning as Json;
  assert.equal(template.alternativeSearch, undefined);
  assert.equal(planning.searchOfferedNow, false);
  assert.deepEqual(planning.taskRetrieval, { limit: 4, used: 1, remaining: 3 }, "task claims remain, even though another stage reading call cannot fit");
  assert.deepEqual(planning.afterCurrentToolResponse, { requestsAfterCurrent: 4, materialAccessAfterCurrent: 0, followupCalls: 0,
    finalJudgmentCalls: 0, additionalReadingBatches: 0 });
  assert.throws(() => parseWorkspaceToolRequest('{"search":["x"]}', request), /No bounded Literature search/);
  assert.equal(decode(answer(), request).disposition, "advance");
});
test("unknown budget is not rewritten to exhausted and author requests do not consume a material slot", () => {
  const request = fixture(); request.remainingReadingBudget = { requests: 2, artifactAccess: 1 };
  prepare(request);
  let planning = request.preparedInput!.responseTemplate.retrievalPlanning as Json;
  assert.deepEqual(planning.afterCurrentToolResponse, { requestsAfterCurrent: 1, materialAccessAfterCurrent: 1, followupCalls: 1,
    finalJudgmentCalls: 1, additionalReadingBatches: 0 });
  delete request.remainingReadingBudget; delete request.workspaceRetrievalBudget; prepare(request);
  planning = request.preparedInput!.responseTemplate.retrievalPlanning as Json;
  assert.equal(planning.taskRetrieval, null); assert.equal(planning.stageBeforeCurrent, null); assert.equal(planning.afterCurrentToolResponse, null);
  assert.match(String(planning.rule), /null means unknown, not exhausted/);
});
for (const search of [[], ["one", "two", "three"], [{ provider: "arbitrary", query: "x" }], [{ provider: "inspire", query: "x", upstreamRoute: "back" }]])
  test(`invalid search never silently dispatches a partial guessed plan: ${JSON.stringify(search)}`, () => { assert.throws(() => parseWorkspaceToolRequest(JSON.stringify({ search }), fixture())); });
test("tool/science mixing is not silently converted to a completed survey", () => {
  assert.throws(() => parseWorkspaceToolRequest(JSON.stringify({ ...answer(), search: ["x"] }), fixture()), /never mix/);
  assert.throws(() => decode({ ...answer(), search: ["x"] }), /Do not mix/);
});
for (const kind of ["retrieval", "material", "total"] as const) test(`no tool offered when ${kind} allowance cannot fund bounded follow-up`, () => {
  const request = fixture();
  if (kind === "retrieval") request.workspaceRetrievalBudget = { limit: 4, used: 4, remaining: 0 };
  if (kind === "material") request.remainingReadingBudget!.artifactAccess = 0;
  if (kind === "total") request.remainingReadingBudget!.requests = 1;
  prepare(request); assert.equal(request.preparedInput!.responseTemplate.alternativeSearch, undefined);
  assert.throws(() => parseWorkspaceToolRequest('{"search":["x"]}', request), /No bounded Literature search/);
  assert.equal(decode(answer(), request).disposition, "advance");
});
test("uploaded search stays unknown, never a program-verified zero-hit declaration", () => {
  const request = fixture(); request.artifacts.push({ ...external("operator:search", "metadata", "literature_search"),
    content: { admission: "operator_supplied", record: { category: "literature_search", accessLevel: "metadata", query: "synthetic", provider: "inspire", text: "No results reported by uploader." } } });
  prepare(request); const rows = decode(answer(), request).artifacts[0].content.searchRecords as Json[];
  assert.equal(rows.length, 1); assert.equal(rows[0].status, "unknown"); assert.match(String(rows[0].interpretation), /unassessed/);
});
