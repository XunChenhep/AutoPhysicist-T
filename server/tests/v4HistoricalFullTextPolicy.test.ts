/** Synthetic receipts and injected transport only; no historical session or actual provider is changed. */
import assert from "node:assert/strict";
import test from "node:test";
import { acquisitionHash } from "../src/v4/acquisitionHttp.js";
import { LEGACY_FULL_TEXT_LIMITS } from "../src/v4/liveFullText.js";
import { contributionAllowsDoi } from "../src/v4/contributionEvidencePolicy.js";
import { matchesVerifiedFullTextSourceIdentity } from "../src/v4/liveFullTextEvidence.js";
import { readResourceFiles, validatedFullTextResources } from "../src/v4/fullTextResources.js";
import { FULL_TEXT_READING_KIND, materializeFullTextReading, prepareFullTextReading, validatedReadingNotes } from "../src/v4/fullTextReading.js";
import { isWorkspaceFullTextPolicyRecord, parseWorkspaceToolRequest, validateWorkspaceToolReceipts,
  workspaceFullTextPolicyRecord, workspaceToolReceiptBinding, workspaceToolResponseGuide } from "../src/v4/workspaceToolRequests.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import type { V4ProviderRequest } from "../src/v4/types.js";
import { admitted, create, engine, fixture, hash, part, rec, rehash, tex, type Fixture } from "./helpers/v4FullTextResourceFixture.js";

/** Construct a synthetic original policy and consistently bind the fixture's saved outcome to it. */
async function withPolicy(policy: Record<string, unknown>, legacy = false): Promise<Fixture> {
  const f = await fixture({ count: 1 });
  f.policy.content.record = structuredClone(policy); rehash(f.policy);
  const result = f.storedOutcome.retrievalResult;
  if (legacy) {
    // A real v1 receipt declared the old smaller download limits. Keep every synthetic raw byte intact.
    result.receipt.limits = { ...LEGACY_FULL_TEXT_LIMITS };
    result.receipt.acquisitionLimits.maxResponseBytes = LEGACY_FULL_TEXT_LIMITS.maxResponseBytes;
    result.receipt.acquisitionLimits.maxTotalBytes = LEGACY_FULL_TEXT_LIMITS.maxTotalBytes;
    for (const observation of result.receipt.observations) if (observation.acquisitionReceipt) {
      const limits = observation.acquisitionReceipt.http.limits;
      limits.maxResponseBytes = Math.min(limits.maxResponseBytes, LEGACY_FULL_TEXT_LIMITS.maxResponseBytes);
      limits.maxTotalBytes = Math.min(limits.maxTotalBytes, LEGACY_FULL_TEXT_LIMITS.maxTotalBytes);
    }
  }
  f.storedOutcome.pending.policySha256 = f.policy.sha256;
  f.storedOutcome.contextNonAdmission.resultSha256 = acquisitionHash(JSON.stringify(result));
  f.storedOutcome.contextNonAdmission.resultBytes = Buffer.byteLength(JSON.stringify(result));
  f.blobRef.sha256 = acquisitionHash(JSON.stringify(f.storedOutcome));
  f.blobRef.byteLength = Buffer.byteLength(JSON.stringify(f.storedOutcome));
  const root = rec(f.root.content.record), retained = rec(root.unadmittedRetrieval);
  root.workspaceToolBinding = workspaceToolReceiptBinding(f.storedOutcome.pending, f.storedOutcome.outcome);
  retained.storedOutcomeBlob = structuredClone(f.blobRef);
  retained.resultSha256 = f.storedOutcome.contextNonAdmission.resultSha256;
  retained.resultBytes = f.storedOutcome.contextNonAdmission.resultBytes;
  rehash(f.root);
  return f;
}

function direct(f: Fixture) {
  const binding = workspaceToolReceiptBinding(f.storedOutcome.pending, "completed");
  const root = engine("direct:root", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document",
    accessLevel: "supporting_material", workspaceToolBinding: binding, retrievalResult: f.storedOutcome.retrievalResult });
  const document = engine("direct:document", { ...f.storedOutcome.retrievalResult.evidenceRecords[0], workspaceToolBinding: binding });
  const artifacts = [f.source, f.contract, f.policy, root, document];
  return { root, document, context: { artifacts, readArtifactIds: artifacts.map(item => item.id) } };
}

for (const legacy of [true, false]) {
  const version = legacy ? "v1" : "v2";
  test(`${version} arXiv permission preserves resource creation, all original files and complete counted reading`, async () => {
    const policy = workspaceFullTextPolicyRecord(true, legacy), f = await withPolicy(policy, legacy);
    const original = structuredClone({ policy: f.policy, result: f.storedOutcome.retrievalResult }), calls = f.calls();
    assert.equal(isWorkspaceFullTextPolicyRecord(policy), true);
    admitted(f);
    const resources = validatedFullTextResources(f.session.artifacts); assert.equal(resources.length, 1);
    assert.deepEqual(readResourceFiles(resources[0]).map(file => file.text), [tex, part]); // bibliography data (ref.bib) is a supporting member, not primary text
    assert.equal(validatedReadingNotes(f.session.artifacts).length, 0, "Available files are not yet an authored reading.");
    for (const kind of ["research_contract_bundle", "data_need_check", "data_auto_acquisition"]) {
      const content = { summary: "Synthetic historical reading authority only." };
      f.session.artifacts.push({ id: `${kind}:${kind}`, kind, stageId: kind, content, author: "externally_supplied", sha256: hash(content) });
    }
    const request: V4ProviderRequest = { stageProtocolId: "manual-research-v1", sessionId: f.session.id, attemptId: `historical-${version}-reading`,
      stageId: "data_intake_validation", kind: "author", modelId: "test-reading", manualProvider: fixedManualProvider("test-reading"),
      inputFingerprint: "a".repeat(64), subject: { kind: "research_target", artifactId: "research_contract_bundle:research_contract_bundle" },
      artifacts: f.session.artifacts, requiredArtifactKinds: ["data_intake_validation"], repairIssues: [], signal: new AbortController().signal,
      remainingReadingBudget: { requests: 2, artifactAccess: 1 } };
    const prepared = prepareFullTextReading(request, 1000); assert(prepared);
    resources[0].files.forEach(file => assert(prepared.prompt.includes(JSON.stringify(file.text))));
    request.preparedInput = { ...prepared, promptSha256: acquisitionHash(prepared.prompt) } as V4ProviderRequest["preparedInput"];
    const template = prepared.responseTemplate as { batchId: string; resources: Array<{ resourceArtifactId: string; files: unknown[] }> };
    const note = materializeFullTextReading(JSON.stringify({ schemaVersion: "v4-full-text-reading-result-v1", batchId: template.batchId,
      inputFingerprint: request.inputFingerprint, notes: [{ resourceArtifactId: resources[0].artifact.id, coverage: template.resources[0].files,
        status: "read_with_limitations", comparison: "Synthetic legacy compatibility only.", unitsAndConventions: "No scientific units asserted.",
        limitations: ["Synthetic fixture only."], evidenceQuotes: [{ fileName: "part.tex", text: part }] }] }), request);
    assert(note);
    request.artifacts.push({ ...note, kind: FULL_TEXT_READING_KIND, stageId: request.stageId, author: "externally_supplied", sha256: hash(note.content) });
    assert.equal(validatedReadingNotes(request.artifacts).length, 1);
    assert.equal(prepareFullTextReading(request, 1000), null);
    assert.deepEqual({ policy: f.policy, result: f.storedOutcome.retrievalResult }, original);
    assert.equal(f.calls(), calls, "Reading and validation cannot fetch again or renew a budget.");
  });

  test(`${version} arXiv direct evidence retains canonical aliases but rejects wrong versions and unread sources`, async () => {
    const f = await withPolicy(workspaceFullTextPolicyRecord(true, legacy), legacy), d = direct(f);
    for (const identity of ["2501.00001", "arXiv:2501.00001v3", "https://arxiv.org/pdf/2501.00001v3.pdf"])
      assert.equal(matchesVerifiedFullTextSourceIdentity(identity, d.document, d.context), true, identity);
    assert.equal(matchesVerifiedFullTextSourceIdentity("2501.00001v1", d.document, d.context), false);
    assert.equal(matchesVerifiedFullTextSourceIdentity("10.1000/other", d.document, d.context), false);
    d.context.readArtifactIds = d.context.readArtifactIds.filter(id => id !== d.document.id);
    assert.equal(matchesVerifiedFullTextSourceIdentity("2501.00001", d.document, d.context), false);
  });

  test(`${version} disabled and malformed policies cannot establish resource or direct-reading authority`, async () => {
    const enabled = workspaceFullTextPolicyRecord(true, legacy);
    for (const policy of [workspaceFullTextPolicyRecord(false, legacy), { ...enabled, maxQueries: 7 },
      { ...enabled, schemaVersion: "v4-workspace-full-text-policy-unknown" }, { ...enabled, provider: "inspire" }]) {
      const f = await withPolicy(policy, legacy), d = direct(f);
      assert.equal(isWorkspaceFullTextPolicyRecord(policy), false);
      assert.throws(() => create(f), /permission receipt/);
      assert.equal(matchesVerifiedFullTextSourceIdentity("2501.00001", d.document, d.context), false);
    }
  });

  test(`${version} arXiv compatibility does not grant DOI request or completion permission`, async () => {
    const policy = workspaceFullTextPolicyRecord(true, legacy), f = await withPolicy(policy, legacy);
    assert.equal(contributionAllowsDoi(policy), false);
    const request = { stageId: "data_auto_acquisition", attemptId: "no-doi", inputFingerprint: "b".repeat(64), artifacts: f.session.artifacts } as V4ProviderRequest;
    const reads = request.artifacts.map(item => item.id), guide = workspaceToolResponseGuide(request, reads); assert(guide);
    assert.equal("additionalIdentity" in guide.capability, false);
    request.preparedInput = { readArtifactIds: reads, responseTemplate: { workspaceToolCapability: guide.capability } } as V4ProviderRequest["preparedInput"];
    const doiQueries = [{ id: "forbidden-doi", provider: "inspire" as const, query: "10.1000/forbidden" }];
    assert.throws(() => parseWorkspaceToolRequest(JSON.stringify({ ...guide.requestStructure, queries: doiQueries }), request));
    assert.throws(() => validateWorkspaceToolReceipts({ ...f.storedOutcome.pending, queries: doiQueries }, "completed", request.artifacts, [f.root.id]), /v2 contribution permission/);
  });
}
