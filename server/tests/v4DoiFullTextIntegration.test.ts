/** Cross-module injected engineering fixtures only: no live network, model, task or scientific verdict. */
import assert from "node:assert/strict";
import test from "node:test";
import { acquisitionHash } from "../src/v4/acquisitionHttp.js";
import { doiMetadataUrl } from "../src/v4/doiSourceIdentity.js";
import { contributionEvidencePolicyRecord } from "../src/v4/contributionEvidencePolicy.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { retrieveLiveFullText, validateStoredLiveFullTextResult, type LiveFullTextResult } from "../src/v4/liveFullText.js";
import { workspaceToolResponseGuide, parseWorkspaceToolRequest, workspaceFullTextPolicyRecord, workspaceToolReceiptBinding, validateWorkspaceToolReceipts } from "../src/v4/workspaceToolRequests.js";
import { FULL_TEXT_READING_ROUTE, fullTextContextRouting } from "../src/v4/fullTextContextRouting.js";
import { createFullTextResourceRecords, validatedFullTextResources, readResourceFiles, resourceMatchesDataRequirement } from "../src/v4/fullTextResources.js";
import { prepareFullTextReading, materializeFullTextReading, validatedReadingNotes, FULL_TEXT_READING_KIND } from "../src/v4/fullTextReading.js";
import { fullTextSourceIdentity, matchesFullTextIdentity } from "../src/v4/fullTextSourceIdentity.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import type { V4Artifact, V4PendingWorkspaceTool, V4ProviderRequest, V4Session, V4WorkspaceToolQuery } from "../src/v4/types.js";
import { engine, hash, rehash, rec, fixture as arxivFixture, scope, fingerprint } from "./helpers/v4FullTextResourceFixture.js";

const doi = "10.1000/test.paper-01", pdfUrl = "https://inspirehep.net/files/abcdef123456";
const doiPlan: V4WorkspaceToolQuery[] = [{ id: "exact-doi", provider: "inspire", query: doi }];
const pdf = "%PDF-1.7\nInjected public document bytes; not a real paper.\n%%EOF";
const firstPage = "UNIQUE-INJECTED-DOI-QUOTE: synthetic evidence only.\n" + "Complete injected PDF text, not scientific validation.\n".repeat(800);
const metadata = () => ({ hits: { total: 1, hits: [{ id: "12345", metadata: { control_number: 12345,
  titles: [{ title: "Synthetic DOI full-text integration fixture" }], dois: [{ value: doi }],
  documents: [{ key: "paper.pdf", filename: "paper.pdf", fulltext: true, hidden: false, material: "publication", url: pdfUrl }] } }] } });

async function doiResult() {
  const calls: string[] = [];
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: doiPlan }, {
    transport: { mode: "injected_test", send: async (url, init) => {
      calls.push(url); assert.equal(init.redirect, "manual");
      assert.ok([doiMetadataUrl(doi), pdfUrl].includes(url), "the fixture never dispatches another endpoint");
      return new Response(url === doiMetadataUrl(doi) ? JSON.stringify(metadata()) : pdf);
    } },
    pdfExtractor: { version: "injected-doi-integration-pages-v1", extract: async () => [{ pageNumber: 1, text: firstPage }, { pageNumber: 2, text: "" }] },
  });
  return { result, calls };
}

function permissionRequest(stageId: string, policyRecord: Record<string, unknown>) {
  const authorityStage = stageId === "novelty_context_check" ? "idea_generation" : stageId === "data_auto_acquisition" ? "data_contract" : "research_target_contract";
  const kind = stageId === "novelty_context_check" ? "idea_board" : stageId === "data_auto_acquisition" ? "data_contract" : "research_contract_bundle";
  const authority: V4Artifact = { id: `${authorityStage}:${kind}`, stageId: authorityStage, kind, author: "externally_supplied", sha256: "",
    content: stageId === "data_auto_acquisition" ? { requirements: [{ dataNeedId: "D1", requiredAccess: "full_text", sourceIdentity: doi }] }
      : { summary: "Synthetic unchanged frozen authority; no scientific result." } }; rehash(authority);
  const source: V4Artifact = { id: "source_seed:source_seed", kind: "source_seed", stageId: "reference_intake", author: "user_seed", sha256: "", content: { sourceScopeSha256: scope } }; rehash(source);
  const policy = engine("policy:doi-full-text", policyRecord, stageId), artifacts = [source, authority, policy];
  const request = { stageProtocolId: "manual-research-v1", sessionId: "v4-doi-integration-fixture", stageId, attemptId: "doi-tool-attempt", kind: "author",
    modelId: "injected-test", manualProvider: fixedManualProvider("injected-test"), inputFingerprint: fingerprint, flowHardeningPolicy: FLOW_HARDENING_BINDING,
    subject: { kind: stageId === "novelty_context_check" ? "candidate_board" : "research_target", artifactId: authority.id },
    artifacts, requiredArtifactKinds: [], repairIssues: [], signal: new AbortController().signal,
    remainingReadingBudget: { requests: 8, artifactAccess: 4 } } as V4ProviderRequest;
  const reads = artifacts.map(item => item.id), guide = workspaceToolResponseGuide(request, reads);
  request.preparedInput = { readArtifactIds: reads, responseTemplate: guide ? { workspaceToolCapability: guide.capability, workspaceToolCapabilities: guide.capabilities } : {} } as V4ProviderRequest["preparedInput"];
  const envelope = (queries = doiPlan) => JSON.stringify({ schemaVersion: "v4-workspace-tool-request-v1", stageId, inputFingerprint: fingerprint,
    policyArtifactId: policy.id, policySha256: policy.sha256, tool: "arxiv_full_text", queries });
  return { request, authority, source, policy, guide, envelope };
}

function resourceFixture(result: LiveFullTextResult, stageId: "novelty_context_check" | "evidence_synthesis", policyRecord = contributionEvidencePolicyRecord(true)) {
  const f = permissionRequest(stageId, policyRecord), pending = parseWorkspaceToolRequest(f.envelope(result.receipt.queries), f.request)!;
  assert(pending);
  const routingPolicy = fullTextContextRouting(467812, result.evidenceRecords.reduce((sum, item) => sum + item.textBytes, 0), result.evidenceRecords.length); assert(routingPolicy);
  const claimId = "doi-full-text-claim", outcome = "completed" as const;
  const storedOutcome = { schemaVersion: "v4-workspace-tool-recorded-outcome-v1", pending, sourceScopeSha256: scope, outcome, retrievalResult: result,
    contextNonAdmission: { code: FULL_TEXT_READING_ROUTE, reason: routingPolicy.notice, resultSha256: acquisitionHash(JSON.stringify(result)), resultBytes: Buffer.byteLength(JSON.stringify(result)), routingPolicy } };
  const blobRef = { schemaVersion: "v4-blob-ref-v1" as const, sha256: acquisitionHash(JSON.stringify(storedOutcome)), byteLength: Buffer.byteLength(JSON.stringify(storedOutcome)) };
  const root = engine("receipt:doi-routed", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding: workspaceToolReceiptBinding(pending, outcome), contextRoutingReason: routingPolicy.notice,
    unadmittedRetrieval: { reason: FULL_TEXT_READING_ROUTE, claimId, storedOutcomeBlob: blobRef, routingPolicy,
      resultSha256: storedOutcome.contextNonAdmission.resultSha256, resultBytes: storedOutcome.contextNonAdmission.resultBytes, sourceScopeSha256: scope,
      queries: pending.queries, receiptDownloadUrl: `/api/v4/workspace/projects/${f.request.sessionId}/retrieval-receipts/${claimId}`, notice: "Available, not read." } }, stageId);
  const session = { id: f.request.sessionId, stageId, status: "paused", artifacts: [...f.request.artifacts, root],
    stages: { [f.authority.stageId]: { status: "accepted", acceptedArtifactIds: [f.authority.id] } },
    attempts: [{ id: pending.attemptId, stageId, status: "tool_requested", inputFingerprint: fingerprint, responseSha256: pending.responseSha256,
      workspaceToolCompletion: { outcome, receiptArtifactIds: [root.id], completedAt: 1,
        payloadSha256: hash({ attemptId: pending.attemptId, responseSha256: pending.responseSha256, receiptArtifactIds: [root.id], outcome }) } }] } as unknown as V4Session;
  const admit = () => {
    const records = createFullTextResourceRecords({ session, storedOutcome, claimId, blobRef });
    const library = engine(records.index.artifactId, records.index.record, stageId);
    const resources = records.resources.map(item => engine(item.artifactId, item.record, stageId));
    session.artifacts.push(library, ...resources); return { library, resources };
  };
  return { ...f, pending, root, session, storedOutcome, blobRef, claimId, admit };
}

function directReceipt(result: LiveFullTextResult, pending: V4PendingWorkspaceTool) {
  const workspaceToolBinding = workspaceToolReceiptBinding(pending, "completed");
  const root = engine("receipt:doi-direct", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding, retrievalResult: structuredClone(result) }, pending.stageId);
  const evidence = result.evidenceRecords.map((record, index) => engine(`receipt:doi-evidence-${index}`, { ...structuredClone(record), workspaceToolBinding }, pending.stageId));
  return { root, artifacts: [root, ...evidence], ids: [root.id, ...evidence.map(item => item.id)] };
}

for (const stageId of ["novelty_context_check", "evidence_synthesis"] as const) {
  test(`${stageId}: DOI capability is additive v2 only; exact v1, disabled, unread and forged capabilities stay closed`, () => {
    const current = permissionRequest(stageId, contributionEvidencePolicyRecord(true));
    assert.equal(parseWorkspaceToolRequest(current.envelope(), current.request)?.queries[0].provider, "inspire");
    assert.ok(current.guide?.capabilities.some(item => item.tool === "arxiv_full_text" && "additionalIdentity" in item));
    const legacy = permissionRequest(stageId, contributionEvidencePolicyRecord(true, true));
    assert.throws(() => parseWorkspaceToolRequest(legacy.envelope(), legacy.request));
    assert.equal(parseWorkspaceToolRequest(legacy.envelope([{ id: "old-paper", provider: "arxiv", query: "2501.00001v1" }]), legacy.request)?.queries[0].provider, "arxiv");
    const disabled = permissionRequest(stageId, contributionEvidencePolicyRecord(false));
    assert.throws(() => parseWorkspaceToolRequest(disabled.envelope(), disabled.request));
    const unread = { ...current.request, preparedInput: structuredClone(current.request.preparedInput!) };
    unread.preparedInput.readArtifactIds = unread.preparedInput.readArtifactIds.filter(id => id !== current.authority.id);
    assert.throws(() => parseWorkspaceToolRequest(current.envelope(), unread), /unchanged accepted/);
    legacy.request.preparedInput!.responseTemplate = structuredClone(current.request.preparedInput!.responseTemplate);
    assert.throws(() => parseWorkspaceToolRequest(legacy.envelope(), legacy.request), /no matching/);
  });

  test(`${stageId}: v2 DOI complete receipt, resource recovery, counted reading and exact reuse retain original authority`, async () => {
    const { result, calls } = await doiResult(); validateStoredLiveFullTextResult(result);
    assert.equal(result.receipt.schemaVersion, "v4-live-full-text-receipt-v2");
    assert.deepEqual(calls, [doiMetadataUrl(doi), pdfUrl]); assert.equal(result.receipt.dispatchedRequests, 2);
    assert.equal(result.receipt.liveRetrievalPerformed, false); assert.equal(result.evidenceRecords.length, 1);
    const acquired = result.evidenceRecords[0];
    assert.equal(acquired.provider, "inspire"); assert.equal(acquired.sourceIdentity, `https://doi.org/${doi}`);
    assert.deepEqual(acquired.sourcePackage.claimedIdentity, { doi });
    assert.equal(acquired.sourcePackage.files[0].extraction.pageCount, 2, "empty physical pages remain in the PDF extraction record");
    const f = resourceFixture(result, stageId), direct = directReceipt(result, f.pending);
    validateWorkspaceToolReceipts(f.pending, "completed", [...f.request.artifacts, ...direct.artifacts], direct.ids);
    const before = structuredClone(f.session), authority = JSON.stringify(f.authority), originalResult = JSON.stringify(result);
    f.admit(); const resources = validatedFullTextResources(f.session.artifacts); assert.equal(resources.length, 1);
    const resource = resources[0]; assert.deepEqual(readResourceFiles(resource), JSON.parse(acquired.text).files);
    assert.equal(resource.record.provider, "inspire"); assert.equal(resource.record.sourceIdentity, doi);
    assert.equal(resource.record.readingStatus, "available_not_read"); assert.deepEqual(resource.record.resourceBinding.dataNeedIds, []);
    assert.equal(validatedReadingNotes(f.session.artifacts).length, 0);
    if (stageId === "novelty_context_check") for (const kind of ["literature_survey", "source_formula_ledger"]) {
      const content = { summary: "Synthetic complete existing authority." };
      f.session.artifacts.push({ id: `${kind}:${kind}`, stageId: kind, kind, author: "externally_supplied", content, sha256: hash(content) });
    }
    const request: V4ProviderRequest = { ...f.request, artifacts: f.session.artifacts, attemptId: "doi-reading-attempt", preparedInput: undefined };
    const prepared = prepareFullTextReading(request, 2000); assert(prepared);
    request.preparedInput = { ...prepared, promptSha256: acquisitionHash(prepared.prompt) } as V4ProviderRequest["preparedInput"];
    for (const file of resource.files) assert.ok(prepared.prompt.includes(JSON.stringify(file.text)), "the whole PDF text is supplied, not just a descriptor");
    const raw = JSON.stringify({ schemaVersion: "v4-full-text-reading-result-v1", batchId: prepared.responseTemplate.batchId, inputFingerprint: fingerprint,
      notes: [{ resourceArtifactId: resource.artifact.id, coverage: prepared.responseTemplate.resources[0].files,
        status: "read_with_limitations", comparison: "Injected mechanical reading fixture, not a scientific verdict.", unitsAndConventions: "No real conventions claimed.",
        limitations: ["Injected PDF extraction; no visual inspection."], evidenceQuotes: [{ fileName: resource.files[0].fileName, text: "UNIQUE-INJECTED-DOI-QUOTE: synthetic evidence only." }] }] });
    const note = materializeFullTextReading(raw, request); assert(note);
    request.artifacts.push({ ...note, stageId, kind: FULL_TEXT_READING_KIND, author: "externally_supplied", sha256: hash(note.content) });
    assert.equal(validatedReadingNotes(request.artifacts).length, 1);
    assert.equal(prepareFullTextReading(request, 2000), null, "complete reading is reused without another request, not promoted to a stage verdict");
    const requirement = { dataNeedId: "D1", requiredAccess: "full_text", sourceIdentity: `https://doi.org/${doi}` };
    const dataContract = { id: "data_contract:data_contract", kind: "data_contract" } as V4Artifact;
    assert.equal(resourceMatchesDataRequirement(resource, "D1", requirement, dataContract), stageId === "novelty_context_check");
    for (const sourceIdentity of ["10.1000/different", `https://doi.org/${doi}?token=other`])
      assert.equal(resourceMatchesDataRequirement(resource, "D1", { ...requirement, sourceIdentity }, dataContract), false);
    assert.equal(calls.length, 2); assert.equal(JSON.stringify(result), originalResult); assert.equal(JSON.stringify(f.authority), authority);
    assert.deepEqual(f.session.attempts, before.attempts); assert.deepEqual(f.session.stages, before.stages);
    for (const artifact of before.artifacts) assert.deepEqual(f.session.artifacts.find(item => item.id === artifact.id), artifact);
  });
}

test("Data Auto Acquisition never gains DOI acquisition through either a contribution or its own full-text policy", () => {
  for (const policy of [workspaceFullTextPolicyRecord(true), workspaceFullTextPolicyRecord(true, true), contributionEvidencePolicyRecord(true)]) {
    const f = permissionRequest("data_auto_acquisition", policy);
    assert.throws(() => parseWorkspaceToolRequest(f.envelope(), f.request));
  }
});

test("DOI receipt validation requires the exact original permitted engine policy for both direct and routed resources", async () => {
  const { result } = await doiResult();
  for (const policyRecord of [contributionEvidencePolicyRecord(true, true), contributionEvidencePolicyRecord(false), workspaceFullTextPolicyRecord(true)]) {
    const f = resourceFixture(result, "evidence_synthesis");
    f.policy.content.record = policyRecord; rehash(f.policy);
    const forged = { ...f.pending, policySha256: f.policy.sha256 }, direct = directReceipt(result, forged);
    assert.throws(() => validateWorkspaceToolReceipts(forged, "completed", [...f.request.artifacts, ...direct.artifacts], direct.ids), "even rehashed self-consistent envelopes cannot mint DOI permission");
    rec(f.root.content.record).workspaceToolBinding = workspaceToolReceiptBinding(forged, "completed"); rehash(f.root);
    assert.throws(() => validateWorkspaceToolReceipts(forged, "completed", f.session.artifacts, [f.root.id]), "the resource route cannot bypass DOI permission");
  }
  const f = resourceFixture(result, "evidence_synthesis"), direct = directReceipt(result, f.pending);
  for (const mutate of [
    (policy: V4Artifact) => { policy.author = "externally_supplied"; },
    (policy: V4Artifact) => { policy.content.admission = "operator_supplied"; rehash(policy); },
    (policy: V4Artifact) => { policy.sha256 = "f".repeat(64); },
  ]) {
    const altered = structuredClone(f.request.artifacts), policy = altered.find(item => item.id === f.policy.id)!; mutate(policy);
    assert.throws(() => validateWorkspaceToolReceipts(f.pending, "completed", [...altered, ...direct.artifacts], direct.ids));
  }
  assert.throws(() => validateWorkspaceToolReceipts(f.pending, "completed", f.request.artifacts.filter(item => item.id !== f.policy.id).concat(direct.artifacts), direct.ids));
  f.admit(); f.session.artifacts.push(engine("policy:later-disabled", contributionEvidencePolicyRecord(false), "evidence_synthesis"));
  assert.equal(validatedFullTextResources(f.session.artifacts).length, 1, "later revocation does not erase original download provenance");
  const later = { ...f.request, artifacts: f.session.artifacts };
  assert.equal(workspaceToolResponseGuide(later, later.artifacts.map(item => item.id)), null, "revocation still prevents a new contribution request");
});

test("DOI full-text v2 rejects altered identity, bytes, schema and resource metadata even after artifact rehashing", async () => {
  const { result } = await doiResult();
  const mutateResults: Array<(value: LiveFullTextResult) => void> = [
    value => { value.receipt.schemaVersion = "v4-live-full-text-receipt-v1"; },
    value => { value.evidenceRecords[0].provider = "arxiv"; },
    value => { value.evidenceRecords[0].receiptBinding.resolvedId = "10.1000/different"; },
    value => { value.evidenceRecords[0].sourcePackage.claimedIdentity = { doi: "10.1000/different" }; },
    value => { value.receipt.observations[0].acquisitionReceipt!.http.observations[0].rawResponse.contentBase64 = "e30="; },
    value => { value.evidenceRecords[0].text += "invented"; },
  ];
  for (const mutate of mutateResults) { const changed = structuredClone(result); mutate(changed); assert.throws(() => validateStoredLiveFullTextResult(changed)); }
  for (const mutation of ["provider", "identity", "receipt-version", "projection", "policy"] as const) {
    const f = resourceFixture(result, "novelty_context_check"), { library, resources } = f.admit();
    if (mutation === "provider") { rec(resources[0].content.record).provider = "arxiv"; rehash(resources[0]); }
    if (mutation === "identity") { rec(resources[0].content.record).sourceIdentity = "10.1000/different"; rehash(resources[0]); }
    if (mutation === "receipt-version") { rec(rec(library.content.record).receiptMetadata).schemaVersion = "v4-live-full-text-receipt-v1"; rehash(library); }
    if (mutation === "projection") { rec((rec(library.content.record).resources as unknown[])[0]).text = "{}"; rehash(library); }
    if (mutation === "policy") { f.policy.content.record = contributionEvidencePolicyRecord(true, true); rehash(f.policy); }
    assert.deepEqual(validatedFullTextResources(f.session.artifacts), [], mutation);
  }
});

test("pure arXiv full-text receipts remain v1 under historical contribution permission and preserve pinned-version resource reading", async () => {
  const original = await arxivFixture({ contributionStage: "evidence_synthesis", count: 1, textChars: 40000 });
  const result = original.storedOutcome.retrievalResult;
  assert.equal(result.receipt.schemaVersion, "v4-live-full-text-receipt-v1"); validateStoredLiveFullTextResult(result);
  const f = resourceFixture(result, "evidence_synthesis", contributionEvidencePolicyRecord(true, true));
  const direct = directReceipt(result, f.pending);
  validateWorkspaceToolReceipts(f.pending, "completed", [...f.request.artifacts, ...direct.artifacts], direct.ids);
  f.admit(); const resources = validatedFullTextResources(f.session.artifacts); assert.equal(resources.length, 1);
  assert.equal(resources[0].record.provider, "arxiv"); assert.equal(resources[0].record.resourceBinding.resolvedId, "2501.00001v3");
  assert.deepEqual(readResourceFiles(resources[0]), JSON.parse(result.evidenceRecords[0].text).files);
  assert.equal(fullTextSourceIdentity("arxiv", "2501.00001").version, null);
  assert.equal(matchesFullTextIdentity("2501.00001", "arxiv", "2501.00001", "2501.00001v3"), true);
  assert.equal(matchesFullTextIdentity("2501.00001v2", "arxiv", "2501.00001", "2501.00001v3"), false);
  assert.deepEqual(fullTextSourceIdentity("inspire", doi), { id: doi, baseId: doi });
  assert.equal(original.calls(), 2, "resource recovery does not reacquire the historical arXiv paper");
});
