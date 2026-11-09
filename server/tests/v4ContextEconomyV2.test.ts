/** Creation-bound context economy v2 (CONTEXT_ECONOMY_BINDING): abstract/metadata literature and literature-search
 * root receipts / raw per-query responses become identity rows outside their stages, while the v1 binding
 * (HISTORICAL_CONTEXT_ECONOMY_BINDINGS[0]) keeps its full-text-only behaviour byte for byte.
 * Pure synthetic receipts (injected transport) and in-memory artifacts only. No live paper, provider, filesystem or session store. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { selectResearchContext, LITERATURE_IDENTITY_REASON, RECEIPT_IDENTITY_REASON, SEARCH_RECORD_IDENTITY_REASON } from "../src/v4/researchContext.js";
import { CONTEXT_ECONOMY_BINDING, CONTEXT_ECONOMY_BEHAVIOUR_VERSION, CONTEXT_ECONOMY_POLICY, HISTORICAL_CONTEXT_ECONOMY_BINDINGS, IDENTITY_ONLY_LITERATURE_STAGES, contextEconomyVersion } from "../src/v4/contextEconomyPolicy.js";
import { retrieveLiveLiterature } from "../src/v4/liveLiterature.js";
import { admittedLiveLiteratureReceipts } from "../src/v4/liveLiteratureEvidence.js";
import { workspaceToolPolicyRecord, workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import { ideaAssessmentDirectory, prepareIdeaAssessment } from "../src/v4/ideaAssessmentProtocol.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { V4_STAGE_IDS } from "../src/v4/contract.js";
import { CONTEXT_ADMISSION_BINDING } from "../src/v4/contextAdmissionPolicy.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { CONTRIBUTION_EVIDENCE_POLICY_BINDING } from "../src/v4/contributionEvidencePolicy.js";
import type { V4Artifact, V4PendingWorkspaceTool, V4ProviderRequest } from "../src/v4/types.js";
import { fixture, engine, rehash, scope, fingerprint, type Fixture } from "./helpers/v4FullTextResourceFixture.js";
import { researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest, researchFixtureReceipt, providedResearchTestResult } from "./helpers/v4ResearchFixture.js";

const rec = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const bindings = { forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING }, flowHardeningPolicy: { ...FLOW_HARDENING_BINDING },
  contributionEvidencePolicy: { ...CONTRIBUTION_EVIDENCE_POLICY_BINDING }, contextAdmissionPolicy: { ...CONTEXT_ADMISSION_BINDING },
  contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING } };
/** The exact v1 creation binding: the two-field shape a session persisted, without the registry's behaviourVersion. */
const V1_BINDING = { version: HISTORICAL_CONTEXT_ECONOMY_BINDINGS[0].version, sha256: HISTORICAL_CONTEXT_ECONOMY_BINDINGS[0].sha256 };
type Binding = "v2" | "v1" | "none";
const economyBinding = (binding: Binding) => binding === "v2" ? { contextEconomyPolicy: { ...CONTEXT_ECONOMY_BINDING } }
  : binding === "v1" ? { contextEconomyPolicy: { ...V1_BINDING } } : {};
/** Accepted-output order after Novelty Context Check with a computational chain; `before[stage]` is the complete closure a request at that stage receives. */
const STAGES = ["novelty_context_check", "idea_confirmation", "research_target_contract", "data_need_check", "data_contract", "data_auto_acquisition",
  "data_intake_validation", "derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check", "programming_plan",
  "program_data_preparation", "program_execution", "computation_review", "evidence_synthesis"] as const;
type Stage = typeof STAGES[number] | "literature_survey";
const RTC_ID = "research_target_contract:research_contract_bundle";
const ARXIV_ID = "2501.11111", DOI = "10.1000/synthetic.v2-economy.1", METADATA_ARXIV_ID = "2501.22222";
const SEARCH_STAGE = "literature_survey";

/** Same shape as v4FullTextReadingRecovery.test.ts directArtifacts: real engine_observed full-text literature_document records plus their root receipt. */
function directArtifacts(f: Fixture) {
  const result = f.storedOutcome.retrievalResult, pending = f.storedOutcome.pending;
  const binding = workspaceToolReceiptBinding(pending, "completed");
  const root = engine("external:direct-root", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding: binding, retrievalResult: result }, pending.stageId);
  const docs = result.evidenceRecords.map((record, index) => engine(`external:direct-document-${index}`, { ...record, workspaceToolBinding: binding }, pending.stageId));
  f.session.artifacts = f.session.artifacts.filter(artifact => artifact.id !== f.root.id).concat(root, ...docs);
  return { root, docs };
}
/** Same shape as v4ResearchContext.test.ts metadataFixture: a real retrieveLiveLiterature INSPIRE receipt with an injected transport,
 * stored as a v4-workspace-tool-receipt-v1 literature_search root plus its raw per-query response and per-hit abstracts at Literature Survey. */
async function literatureSearchArtifacts() {
  const queries = [{ id: "Q1", provider: "inspire" as const, query: "synthetic v2 context economy fixture", maxResults: 2 }];
  const hits = [
    { id: "1", metadata: { titles: [{ title: "Synthetic comparator with provider identities" }], abstracts: [{ value: "Complete synthetic abstract one; never a scientific conclusion." }],
      arxiv_eprints: [{ value: ARXIV_ID }], dois: [{ value: DOI.toUpperCase() }] } },
    { id: "2", metadata: { titles: [{ title: "Synthetic comparator without provider identities" }], abstracts: [{ value: "Complete synthetic abstract two; never a scientific conclusion." }] } },
  ];
  const result = structuredClone(await retrieveLiveLiterature({ sourceScopeSha256: scope, queries },
    { transport: { mode: "injected_test", send: async () => new Response(JSON.stringify({ hits: { total: hits.length, hits } }), { status: 200 }) } }));
  // Unit-test validator shape only (as in metadataFixture); never admitted by the trusted runtime and never a real retrieval claim.
  result.receipt.http.transportMode = "live"; result.receipt.http.liveRetrievalPerformed = true;
  result.evidenceRecords.forEach(record => { record.acquisition = "program_observed"; record.liveRetrievalByApplication = true; });
  const policy = engine("policy:literature-search", workspaceToolPolicyRecord(true), SEARCH_STAGE);
  const pending: V4PendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", stageId: SEARCH_STAGE, tool: "literature_search",
    attemptId: "synthetic-search-attempt", responseSha256: "e".repeat(64), inputFingerprint: fingerprint, policyArtifactId: policy.id, policySha256: policy.sha256,
    queries: structuredClone(result.receipt.queries) as V4PendingWorkspaceTool["queries"] };
  const binding = workspaceToolReceiptBinding(pending, "completed");
  const root = engine("external:search-root", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding: binding, retrievalResult: result }, SEARCH_STAGE);
  const records = result.evidenceRecords.map((record, index) => engine(`external:search-record-${index}`, { ...record, workspaceToolBinding: binding }, SEARCH_STAGE));
  const raw = records.filter(item => rec(item.content.record).category === "literature_search");
  const abstracts = records.filter(item => rec(item.content.record).category === "literature_document");
  // An operator-supplied metadata-only document (title and identity, no abstract) admitted at the same stage.
  const metadataDoc: V4Artifact = { id: "external:metadata-document", kind: "external_evidence", stageId: SEARCH_STAGE, author: "local_mechanical", sha256: "",
    content: { schemaVersion: "v4-external-evidence-v1", admission: "operator_supplied", sourceInputFingerprint: fingerprint,
      record: { schemaVersion: "v4-program-evidence-record-v1", category: "literature_document", accessLevel: "metadata", title: "Synthetic metadata-only comparator",
        sourceIdentity: `arXiv:${METADATA_ARXIV_ID}`, sourceUrl: `https://arxiv.org/abs/${METADATA_ARXIV_ID}`, arxivId: METADATA_ARXIV_ID, text: "Title-only metadata; no abstract was returned." } } };
  rehash(metadataDoc);
  return { policy, root, raw, abstracts, metadataDoc, records };
}
async function v2Fixture() {
  const f = await fixture({ contributionStage: "novelty_context_check", count: 2, textChars: 2_000 });
  const scientific = researchFixtureInitialArtifacts().slice(1);
  f.contract.content = providedResearchTestResult(researchFixtureRequest("idea_generation", [f.source, ...scientific])).artifacts[0].content; rehash(f.contract);
  const fullText = directArtifacts(f);
  const search = await literatureSearchArtifacts();
  f.session.artifacts.push(...scientific, search.policy, search.root, ...search.records, search.metadataDoc);
  const complete: V4Artifact[] = [...f.session.artifacts], before = {} as Record<Stage, V4Artifact[]>;
  before.literature_survey = complete.filter(item => V4_STAGE_IDS.indexOf(item.stageId) <= V4_STAGE_IDS.indexOf(SEARCH_STAGE));
  for (const step of STAGES) {
    before[step] = [...complete];
    if (step === "program_execution") complete.push({ ...researchFixtureReceipt(complete), author: "local_mechanical" });
    const output = providedResearchTestResult(researchFixtureRequest(step, complete)).artifacts[0];
    complete.push(researchFixtureArtifact(output.kind, output.content, step));
  }
  return { f, fullText, search, before, complete, sessionId: f.session.id };
}
type Closure = Awaited<ReturnType<typeof v2Fixture>>;
function requestAt(c: Closure, stageId: Stage, binding: Binding = "v2", artifacts = c.before[stageId]): V4ProviderRequest {
  // Literature Survey has no research value schema; its closure requires the accepted reference_intake, digest and ledger kinds.
  const base = stageId === SEARCH_STAGE
    ? { ...researchFixtureRequest("idea_generation", [...artifacts, researchFixtureArtifact("reference_intake", { summary: "Synthetic reference intake; no scientific content." })]),
      stageId: SEARCH_STAGE, attemptId: `attempt:${SEARCH_STAGE}`, requiredArtifactKinds: [SEARCH_STAGE], subject: { kind: "source_scope" as const, artifactId: c.f.source.id } }
    : researchFixtureRequest(stageId, artifacts);
  return { ...base, ...bindings, ...economyBinding(binding), sessionId: c.sessionId, manualProvider: fixedManualProvider("test-only-author") };
}
function omittedRows(prompt: string): Array<Record<string, unknown>> {
  const rows = readResearchPromptSection(prompt, "OMITTED_IDENTITIES_NOT_READ");
  assert(Array.isArray(rows)); return rows.map(rec);
}
const templateRows = (prepared: { responseTemplate: Record<string, unknown> }): Array<Record<string, unknown>> =>
  ((rec(prepared.responseTemplate.contextEconomy).identityOnly as Array<Record<string, unknown>> | undefined) ?? []).map(rec);
const searchRecordsOf = (c: Closure) => [c.search.root, ...c.search.raw];
const literatureOf = (c: Closure) => [...c.search.abstracts, c.search.metadataDoc];
const ids = (items: V4Artifact[]) => items.map(item => item.id);
const V2_SENTENCE = /(^|\n)CONTEXT ECONOMY: three kinds of earlier evidence are identity-listed at this stage instead of being read: \(1\) literature documents \(full text, abstract or metadata\) admitted before Data Need Check[^\n]*\(2\) full-text retrieval root receipts outside their requesting stage; \(3\) literature-search root receipts and raw per-query responses outside their requesting stage and Novelty Context Check[^\n]*arXiv id\/DOI when known[^\n]*RESPONSE_STRUCTURE\.contextEconomy\.identityOnly/;
const V1_SENTENCE = /(^|\n)CONTEXT ECONOMY: full-text literature admitted before Data Need Check and full-text retrieval root receipts from earlier stages are identity-listed at this stage: by identity in OMITTED_IDENTITIES_NOT_READ, and with their reason[^\n]*RESPONSE_STRUCTURE\.contextEconomy\.identityOnly/;

test("fixture sanity: real literature-search receipt at Literature Survey, abstracts carry provider identities, the v1 binding is the historical two-field shape", async () => {
  const c = await v2Fixture();
  assert.equal(CONTEXT_ECONOMY_BINDING.version, CONTEXT_ECONOMY_POLICY.version);
  assert.deepEqual(CONTEXT_ECONOMY_POLICY.identityOnlyLiteratureAccessLevels, ["full_text", "abstract", "metadata"]);
  assert.equal(CONTEXT_ECONOMY_POLICY.identityOnlyLiteratureSearchRecordsOutsideStage, true);
  assert.equal(contextEconomyVersion(requestAt(c, "data_need_check", "v2")), CONTEXT_ECONOMY_BEHAVIOUR_VERSION); // current binding; every later version keeps the v2 rules
  assert.equal(contextEconomyVersion(requestAt(c, "data_need_check", "v1")), 1);
  assert.equal(contextEconomyVersion(requestAt(c, "data_need_check", "none")), 0);
  assert.notDeepEqual(V1_BINDING, CONTEXT_ECONOMY_BINDING);
  assert.equal(c.search.raw.length, 1); assert.equal(c.search.abstracts.length, 2);
  const rootRecord = rec(c.search.root.content.record);
  assert.equal(rootRecord.schemaVersion, "v4-workspace-tool-receipt-v1");
  assert.match(String(rec(rec(rootRecord.retrievalResult).receipt).schemaVersion), /^v4-live-literature-receipt-/);
  assert.equal(rec(c.search.raw[0].content.record).category, "literature_search"); assert.equal(rec(c.search.raw[0].content.record).accessLevel, "metadata");
  for (const doc of c.search.abstracts) { assert.equal(rec(doc.content.record).category, "literature_document"); assert.equal(rec(doc.content.record).accessLevel, "abstract"); }
  assert.equal(rec(c.search.abstracts[0].content.record).arxivId, ARXIV_ID); assert.equal(rec(c.search.abstracts[0].content.record).doi, DOI);
  assert.equal(rec(c.search.abstracts[1].content.record).arxivId, undefined); assert.equal(rec(c.search.abstracts[1].content.record).doi, undefined);
  for (const item of [c.search.root, ...c.search.records, c.search.metadataDoc]) assert.equal(item.stageId, SEARCH_STAGE);
  assert.deepEqual(ids(admittedLiveLiteratureReceipts(c.before.novelty_context_check)), [c.search.root.id], "the search root is a verified completed root; the full-text root is not a literature receipt");
  assert(V4_STAGE_IDS.indexOf(SEARCH_STAGE) < V4_STAGE_IDS.indexOf(CONTEXT_ECONOMY_POLICY.identityOnlyLiteratureAdmittedBeforeStageId));
  for (const stage of ["data_need_check", "derivation_execution", "computation_review"]) assert(IDENTITY_ONLY_LITERATURE_STAGES.includes(stage));
  for (const stage of ["idea_confirmation", "research_target_contract", "evidence_synthesis", "novelty_context_check", "literature_survey"]) assert(!IDENTITY_ONLY_LITERATURE_STAGES.includes(stage));
});

test("(a) v2 at data_need_check / derivation_execution / computation_review: abstract and metadata documents and search records are identity rows", async () => {
  const c = await v2Fixture();
  for (const stageId of ["data_need_check", "derivation_execution", "computation_review"] as const) {
    const request = requestAt(c, stageId), before = structuredClone(request.artifacts), prepared = manualResearchProtocol.prepare(request), selection = selectResearchContext(request);
    assert.deepEqual(ids(selection.artifacts), prepared.readArtifactIds, stageId);
    for (const doc of literatureOf(c)) {
      assert.equal(selection.identityOnly.get(doc.id)?.reason, LITERATURE_IDENTITY_REASON, `${doc.id} at ${stageId}`);
      assert(!prepared.readArtifactIds.includes(doc.id), `${doc.id} must not be read at ${stageId}`);
    }
    for (const item of searchRecordsOf(c)) {
      assert.equal(selection.identityOnly.get(item.id)?.reason, SEARCH_RECORD_IDENTITY_REASON, `${item.id} at ${stageId}`);
      assert(!prepared.readArtifactIds.includes(item.id), `${item.id} must not be read at ${stageId}`);
    }
    // The v1 rules keep applying under v2: full-text documents and the full-text root receipt stay identity rows.
    for (const doc of c.fullText.docs) assert.equal(selection.identityOnly.get(doc.id)?.reason, LITERATURE_IDENTITY_REASON, `${doc.id} at ${stageId}`);
    assert.equal(selection.identityOnly.get(c.fullText.root.id)?.reason, RECEIPT_IDENTITY_REASON);
    // The tool policy record and the accepted scientific authorities are still read.
    assert(prepared.readArtifactIds.includes(c.search.policy.id)); assert(prepared.readArtifactIds.includes(RTC_ID));
    const rows = omittedRows(prepared.prompt), template = templateRows(prepared);
    for (const item of [...literatureOf(c), ...searchRecordsOf(c)]) {
      const row = rows.find(entry => entry.id === item.id), record = rec(item.content.record);
      assert(row, `OMITTED row for ${item.id} at ${stageId}`);
      assert.equal(row.reason, selection.identityOnly.get(item.id)!.reason);
      assert.equal(row.immutableArtifactPath, `/api/v4/sessions/${encodeURIComponent(c.sessionId)}/artifacts/${encodeURIComponent(item.id)}`);
      assert.equal(row.sha256, item.sha256); assert.equal(row.priorRead, undefined);
      if (typeof record.title === "string") assert.equal(row.title, record.title);
      if (typeof record.textSha256 === "string") { assert.equal(row.textSha256, record.textSha256); assert.equal(row.textBytes, record.textBytes); }
      assert(template.some(entry => entry.id === item.id && entry.reason === row.reason), `template identity row for ${item.id}`);
    }
    assert.deepEqual(template.map(row => row.id).sort(), [...c.search.abstracts, c.search.metadataDoc, c.search.root, ...c.search.raw, c.fullText.root, ...c.fullText.docs].map(item => item.id).sort());
    assert.deepEqual(request.artifacts, before, "the request is not mutated");
  }
});

test("(b) v2 at novelty_context_check reads every search record (root via completedRoots) and at literature_survey its own records", async () => {
  const c = await v2Fixture();
  const ncc = requestAt(c, "novelty_context_check"), selection = selectResearchContext(ncc), prepared = manualResearchProtocol.prepare(ncc);
  assert.equal(selection.identityOnly.size, 0, "nothing is identity-only at Novelty Context Check");
  for (const item of [...searchRecordsOf(c), ...literatureOf(c), c.fullText.root, ...c.fullText.docs]) {
    assert(selection.artifacts.some(entry => entry.id === item.id), `${item.id} is read at novelty_context_check`);
    assert(prepared.readArtifactIds.includes(item.id));
  }
  assert.deepEqual(ids(admittedLiveLiteratureReceipts(ncc.artifacts)), [c.search.root.id]);
  assert.deepEqual(omittedRows(prepared.prompt).filter(row => [...searchRecordsOf(c), ...literatureOf(c)].some(item => item.id === row.id)), []);
  // The search root is also the verified completed root that Novelty adds explicitly for its searchCoverage judgment.
  const survey = requestAt(c, "literature_survey"), surveySelection = selectResearchContext(survey);
  assert(survey.artifacts.every(item => V4_STAGE_IDS.indexOf(item.stageId) <= V4_STAGE_IDS.indexOf(SEARCH_STAGE)));
  for (const item of [...searchRecordsOf(c), ...literatureOf(c)]) {
    assert(surveySelection.artifacts.some(entry => entry.id === item.id), `${item.id} is read at its requesting stage ${SEARCH_STAGE}`);
    assert.equal(surveySelection.identityOnly.has(item.id), false);
  }
  const surveyPrepared = manualResearchProtocol.prepare(survey);
  assert.deepEqual(ids(surveySelection.artifacts), surveyPrepared.readArtifactIds);
  for (const item of [...searchRecordsOf(c), ...literatureOf(c)]) assert(surveyPrepared.readArtifactIds.includes(item.id));
});

test("(c) v2 at idea_confirmation / research_target_contract / evidence_synthesis reads the abstracts and metadata while search roots and raw records are identity rows", async () => {
  const c = await v2Fixture();
  for (const stageId of ["idea_confirmation", "research_target_contract", "evidence_synthesis"] as const) {
    const request = requestAt(c, stageId), prepared = manualResearchProtocol.prepare(request), selection = selectResearchContext(request);
    assert.deepEqual(ids(selection.artifacts), prepared.readArtifactIds, stageId);
    for (const doc of [...literatureOf(c), ...c.fullText.docs]) {
      assert(prepared.readArtifactIds.includes(doc.id), `${doc.id} is read at ${stageId}`);
      assert.equal(selection.identityOnly.has(doc.id), false);
      assert.equal(omittedRows(prepared.prompt).find(row => row.id === doc.id), undefined);
    }
    for (const item of searchRecordsOf(c)) {
      assert(!prepared.readArtifactIds.includes(item.id), `${item.id} is identity-only at ${stageId}`);
      assert.equal(selection.identityOnly.get(item.id)?.reason, SEARCH_RECORD_IDENTITY_REASON, `${item.id} at ${stageId}`);
      const row = omittedRows(prepared.prompt).find(entry => entry.id === item.id);
      assert(row, `OMITTED row for ${item.id} at ${stageId}`); assert.equal(row.reason, SEARCH_RECORD_IDENTITY_REASON);
    }
    assert.equal(selection.identityOnly.get(c.fullText.root.id)?.reason, RECEIPT_IDENTITY_REASON);
    assert.deepEqual(templateRows(prepared).map(row => row.id).sort(), [...searchRecordsOf(c), c.fullText.root].map(item => item.id).sort());
  }
});

test("(d) the v1 binding reads everything as before: readArtifactIds equal the unbound closure minus only the full-text rules", async () => {
  const c = await v2Fixture();
  const fullTextIds = ids([c.fullText.root, ...c.fullText.docs]);
  for (const stageId of ["novelty_context_check", "idea_confirmation", "research_target_contract", "data_need_check", "data_auto_acquisition", "derivation_execution", "computation_review", "evidence_synthesis"] as const) {
    const unbound = requestAt(c, stageId, "none"), v1 = requestAt(c, stageId, "v1");
    const unboundSelection = selectResearchContext(unbound), v1Selection = selectResearchContext(v1);
    assert.equal(unboundSelection.identityOnly.size, 0, `unbound has no identity rows at ${stageId}`);
    for (const id of v1Selection.identityOnly.keys()) assert(fullTextIds.includes(id), `v1 identity row ${id} at ${stageId} must be a full-text document or root receipt`);
    for (const doc of c.fullText.docs) assert.equal(v1Selection.identityOnly.get(doc.id)?.reason, IDENTITY_ONLY_LITERATURE_STAGES.includes(stageId) ? LITERATURE_IDENTITY_REASON : undefined, `${doc.id} at ${stageId}`);
    assert.equal(v1Selection.identityOnly.get(c.fullText.root.id)?.reason, stageId === "novelty_context_check" ? undefined : RECEIPT_IDENTITY_REASON, `full-text root at ${stageId}`);
    assert.deepEqual(ids(v1Selection.artifacts), ids(unboundSelection.artifacts).filter(id => !v1Selection.identityOnly.has(id)), `v1 closure at ${stageId}`);
    for (const item of [...searchRecordsOf(c), ...literatureOf(c)]) {
      assert(v1Selection.artifacts.some(entry => entry.id === item.id), `${item.id} is read under v1 at ${stageId}`);
      assert(unboundSelection.artifacts.some(entry => entry.id === item.id), `${item.id} is read unbound at ${stageId}`);
    }
    const unboundPrepared = manualResearchProtocol.prepare(unbound), v1Prepared = manualResearchProtocol.prepare(v1);
    assert.deepEqual(unboundPrepared.readArtifactIds, ids(unboundSelection.artifacts));
    assert.deepEqual(v1Prepared.readArtifactIds, unboundPrepared.readArtifactIds.filter(id => !v1Selection.identityOnly.has(id)), `v1 readArtifactIds at ${stageId}`);
    for (const item of [...searchRecordsOf(c), ...literatureOf(c)]) {
      assert.equal(omittedRows(v1Prepared.prompt).find(row => row.id === item.id), undefined, `no v1 OMITTED row for ${item.id} at ${stageId}`);
      assert.equal(omittedRows(unboundPrepared.prompt).find(row => row.id === item.id), undefined);
    }
    assert.deepEqual(templateRows(v1Prepared).map(row => row.id).sort(), [...v1Selection.identityOnly.keys()].sort());
    assert.equal(templateRows(unboundPrepared).length, 0);
    if (stageId === "novelty_context_check") assert.deepEqual(v1Prepared.readArtifactIds, unboundPrepared.readArtifactIds, "identical closure at NCC");
  }
});

test("(e) identity rows carry arxivId/doi when known; a Data Contract naming the arXiv identity keeps that abstract inline at data_auto_acquisition", async () => {
  const c = await v2Fixture();
  const [withIds, withoutIds] = c.search.abstracts;
  const request = requestAt(c, "derivation_execution"), prepared = manualResearchProtocol.prepare(request);
  const template = templateRows(prepared), omitted = omittedRows(prepared.prompt);
  for (const rows of [template, omitted]) {
    const identified = rows.find(row => row.id === withIds.id)!, plain = rows.find(row => row.id === withoutIds.id)!, metadata = rows.find(row => row.id === c.search.metadataDoc.id)!;
    assert(identified && plain && metadata);
    assert.equal(identified.arxivId, ARXIV_ID); assert.equal(identified.doi, DOI); assert.equal(identified.accessLevel, "abstract");
    assert.equal(Object.hasOwn(plain, "arxivId"), false); assert.equal(Object.hasOwn(plain, "doi"), false); assert.equal(plain.accessLevel, "abstract");
    assert.equal(metadata.arxivId, METADATA_ARXIV_ID); assert.equal(Object.hasOwn(metadata, "doi"), false); assert.equal(metadata.accessLevel, "metadata");
    assert.equal(metadata.sourceIdentity, `arXiv:${METADATA_ARXIV_ID}`);
    const rawRow = rows.find(row => row.id === c.search.raw[0].id)!;
    assert(rawRow); assert.equal(Object.hasOwn(rawRow, "arxivId"), false); assert.equal(Object.hasOwn(rawRow, "doi"), false);
  }
  const contracted = (sourceIdentity: string) => c.before.data_auto_acquisition.map(item => item.id === "data_contract:data_contract"
    ? researchFixtureArtifact("data_contract", { ...item.content, requirements: [{ dataNeedId: "D1", sourceIdentity, requiredAccess: "abstract" }] }, "data_contract") : item);
  for (const sourceIdentity of [ARXIV_ID, `arXiv:${ARXIV_ID}`, `https://arxiv.org/abs/${ARXIV_ID}`]) {
    const bound = requestAt(c, "data_auto_acquisition", "v2", contracted(sourceIdentity)), selection = selectResearchContext(bound);
    assert(selection.artifacts.some(item => item.id === withIds.id), `contract ${sourceIdentity} keeps the abstract inline`);
    assert.equal(selection.identityOnly.has(withIds.id), false);
    assert.equal(selection.identityOnly.get(withoutIds.id)?.reason, LITERATURE_IDENTITY_REASON, "the other abstract stays identity-only");
    assert.equal(selection.identityOnly.get(c.search.metadataDoc.id)?.reason, LITERATURE_IDENTITY_REASON);
    assert.equal(selection.identityOnly.get(c.search.root.id)?.reason, SEARCH_RECORD_IDENTITY_REASON, "a contract never restores the search root");
    const preparedBound = manualResearchProtocol.prepare(bound);
    assert(preparedBound.readArtifactIds.includes(withIds.id)); assert(!preparedBound.readArtifactIds.includes(withoutIds.id));
    assert.equal(omittedRows(preparedBound.prompt).find(row => row.id === withIds.id), undefined);
  }
  // The DOI forms and the metadata document's arXiv identity are honoured the same way; an unrelated identity keeps everything identity-only.
  for (const [sourceIdentity, kept] of [[DOI, withIds.id], [`https://doi.org/${DOI}`, withIds.id], [`arXiv:${METADATA_ARXIV_ID}`, c.search.metadataDoc.id]] as const) {
    const selection = selectResearchContext(requestAt(c, "data_auto_acquisition", "v2", contracted(sourceIdentity)));
    assert(selection.artifacts.some(item => item.id === kept), `contract ${sourceIdentity} keeps ${kept}`);
    assert.equal(selection.identityOnly.has(kept), false);
  }
  const unrelated = selectResearchContext(requestAt(c, "data_auto_acquisition", "v2", contracted("arXiv:2501.99999")));
  for (const doc of literatureOf(c)) assert.equal(unrelated.identityOnly.get(doc.id)?.reason, LITERATURE_IDENTITY_REASON, `${doc.id} stays identity-only`);
  const plain = selectResearchContext(requestAt(c, "data_auto_acquisition"));
  for (const doc of literatureOf(c)) assert.equal(plain.identityOnly.get(doc.id)?.reason, LITERATURE_IDENTITY_REASON, `${doc.id} stays identity-only with the empty contract`);
});

test("(f) the CONTEXT ECONOMY sentence is the v2 wording under the v2 binding and the v1 wording under the v1 binding", async () => {
  const c = await v2Fixture();
  for (const stageId of ["data_need_check", "derivation_execution", "evidence_synthesis"] as const) {
    const v2 = manualResearchProtocol.prepare(requestAt(c, stageId, "v2")).prompt, v1 = manualResearchProtocol.prepare(requestAt(c, stageId, "v1")).prompt;
    const unbound = manualResearchProtocol.prepare(requestAt(c, stageId, "none")).prompt;
    assert.match(v2, V2_SENTENCE, `v2 sentence at ${stageId}`); assert.match(v2, /three kinds/);
    assert.doesNotMatch(v2, V1_SENTENCE, `no v1 sentence under v2 at ${stageId}`);
    assert.match(v1, V1_SENTENCE, `v1 sentence at ${stageId}`); assert.doesNotMatch(v1, /three kinds/, `no v2 wording under v1 at ${stageId}`);
    assert.doesNotMatch(unbound, /CONTEXT ECONOMY:/, `no sentence unbound at ${stageId}`);
    assert.equal(v2.split("CONTEXT ECONOMY:").length, 2, "exactly one sentence under v2"); assert.equal(v1.split("CONTEXT ECONOMY:").length, 2, "exactly one sentence under v1");
  }
});

test("(g) the Idea document directory never lists raw literature_search records as L rows; abstracts keep their arxivId/doi", async () => {
  const c = await v2Fixture(), artifacts = c.before.novelty_context_check, reads = ids(artifacts);
  const raw = c.search.raw[0], rawRecord = rec(raw.content.record);
  // The raw record would otherwise qualify (readable metadata-level engine evidence with text); only its category excludes it.
  assert.equal(rawRecord.accessLevel, "metadata"); assert.equal(typeof rawRecord.text, "string"); assert.equal(raw.content.admission, "engine_observed");
  const directory = ideaAssessmentDirectory(artifacts, reads);
  const documents = directory.documents.map(rec);
  assert.equal(documents.find(row => row.evidenceArtifactId === raw.id), undefined, "raw literature_search record is not an L row");
  assert.equal(documents.find(row => row.evidenceArtifactId === c.search.root.id), undefined, "the root receipt is not an L row");
  for (const doc of c.search.abstracts) assert(documents.some(row => row.evidenceArtifactId === doc.id && row.accessLevel === "abstract"), `${doc.id} is an L row`);
  const identified = documents.find(row => row.evidenceArtifactId === c.search.abstracts[0].id)!, plain = documents.find(row => row.evidenceArtifactId === c.search.abstracts[1].id)!;
  assert.equal(identified.arxivId, ARXIV_ID); assert.equal(identified.doi, DOI);
  assert.equal(Object.hasOwn(plain, "arxivId"), false); assert.equal(Object.hasOwn(plain, "doi"), false);
  assert(documents.some(row => row.evidenceArtifactId === c.search.metadataDoc.id && row.accessLevel === "metadata" && row.arxivId === METADATA_ARXIV_ID));
  assert.deepEqual(documents.map(row => row.ref), documents.map((_, index) => `L${index + 1}`));
  assert(directory.artifacts.some(row => row.artifactId === raw.id), "the raw record remains an A identity row");
  // The same holds through the prepared compact Idea template at Novelty Context Check.
  const request: V4ProviderRequest = { ...requestAt(c, "novelty_context_check"), ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING } };
  const selected = selectResearchContext(request).artifacts;
  assert(selected.some(item => item.id === raw.id));
  const prepared = prepareIdeaAssessment(request, selected);
  const preparedDocs = (rec(prepared.responseTemplate.directory).documents as unknown[]).map(rec);
  assert.equal(preparedDocs.find(row => row.evidenceArtifactId === raw.id), undefined);
  assert(preparedDocs.some(row => row.evidenceArtifactId === c.search.abstracts[0].id && row.arxivId === ARXIV_ID));
});
