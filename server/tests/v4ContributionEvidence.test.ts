/** Injected engineering fixtures, never real literature or publication evidence. */
import assert from "node:assert/strict";
import test from "node:test";
import { contributionEvidencePolicyRecord } from "../src/v4/contributionEvidencePolicy.js";
import { workspaceToolResponseGuide, parseWorkspaceToolRequest, workspaceToolPolicyRecord, workspaceFullTextPolicyRecord } from "../src/v4/workspaceToolRequests.js";
import { prepareFullTextReading, materializeFullTextReading, validatedReadingNotes, FULL_TEXT_READING_KIND } from "../src/v4/fullTextReading.js";
import { validatedFullTextResources, resourceMatchesDataRequirement } from "../src/v4/fullTextResources.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { acquisitionHash } from "../src/v4/acquisitionHttp.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";
import { fixture, admitted, engine, hash } from "./helpers/v4FullTextResourceFixture.js";

for (const stageId of ["novelty_context_check", "evidence_synthesis"] as const) {
  async function requestFor() {
    const f = await fixture({ contributionStage: stageId, count: 1 });
    const request = { stageProtocolId: "manual-research-v1", sessionId: f.session.id, stageId, attemptId: "new-attempt", kind: "author",
      modelId: "synthetic", manualProvider: fixedManualProvider("synthetic"), inputFingerprint: "a".repeat(64),
      subject: { kind: stageId === "novelty_context_check" ? "candidate_board" : "research_target", artifactId: f.contract.id },
      artifacts: f.session.artifacts, requiredArtifactKinds: [], repairIssues: [], signal: new AbortController().signal,
      remainingReadingBudget: { requests: 8, artifactAccess: 2 } } as V4ProviderRequest;
    const reads = request.artifacts.map(item => item.id), guide = workspaceToolResponseGuide(request, reads)!;
    request.preparedInput = { readArtifactIds: reads, responseTemplate: { workspaceToolCapability: guide.capability, workspaceToolCapabilities: guide.capabilities } } as V4ProviderRequest["preparedInput"];
    return { f, request, guide };
  }
  test(`${stageId}: exact new permission grants both bounded tools without a fabricated Data Contract`, async () => {
    const { request, guide } = await requestFor(), before = JSON.stringify(request.artifacts);
    assert.deepEqual(guide.capabilities.map(item => item.tool), ["literature_search", "arxiv_full_text"]);
    for (const capability of guide.capabilities) {
      const envelope = { schemaVersion: "v4-workspace-tool-request-v1", stageId, inputFingerprint: request.inputFingerprint,
        policyArtifactId: capability.policyArtifactId, policySha256: capability.policySha256, tool: capability.tool,
        queries: [{ id: "direct-baseline", provider: "arxiv", query: capability.tool === "arxiv_full_text" ? "2501.00001v1" : "ti:synthetic" }] };
      assert.equal(parseWorkspaceToolRequest(JSON.stringify(envelope), request)?.tool, capability.tool);
      assert.throws(() => parseWorkspaceToolRequest(JSON.stringify({ ...envelope, inputFingerprint: "b".repeat(64) }), request));
      if (capability.tool === "arxiv_full_text") {
        const hidden = structuredClone(request.preparedInput!); hidden.readArtifactIds = hidden.readArtifactIds.filter(id => id !== request.subject.artifactId);
        assert.throws(() => parseWorkspaceToolRequest(JSON.stringify(envelope), { ...request, preparedInput: hidden }), /unchanged accepted/);
        const stripped = structuredClone(request.preparedInput!); delete stripped.responseTemplate.workspaceToolCapabilities;
        assert.throws(() => parseWorkspaceToolRequest(JSON.stringify(envelope), { ...request, preparedInput: stripped }), /no matching/);
        assert.throws(() => parseWorkspaceToolRequest(JSON.stringify({ ...envelope, artifacts: [] }), request), /separate exact envelope/);
      }
    }
    assert.equal(JSON.stringify(request.artifacts), before);
  });
  test(`${stageId}: old, disabled, forged and expanded policies do not grant contribution full text`, async () => {
    const { request } = await requestFor();
    for (const value of [workspaceToolPolicyRecord(true), workspaceFullTextPolicyRecord(true), contributionEvidencePolicyRecord(false),
      { ...contributionEvidencePolicyRecord(true), allowedStages: [stageId, "final_report"] }]) {
      const artifacts = request.artifacts.filter(item => item.id !== "policy:full-text").concat(engine("replacement", value, stageId));
      assert(!workspaceToolResponseGuide({ ...request, artifacts }, artifacts.map(item => item.id))?.capabilities.some(item => item.tool === "arxiv_full_text"));
    }
    const revoked = engine("revoked", contributionEvidencePolicyRecord(false), stageId), artifacts = [...request.artifacts, revoked];
    assert(!workspaceToolResponseGuide({ ...request, artifacts }, artifacts.map(item => item.id))?.capabilities.some(item => item.tool === "arxiv_full_text"));
    const forged = request.artifacts.map(item => item.id === "policy:full-text" ? { ...item, author: "externally_supplied" as const } : item);
    assert(!workspaceToolResponseGuide({ ...request, artifacts: forged }, forged.map(item => item.id))?.capabilities.some(item => item.tool === "arxiv_full_text"));
  });
  test(`${stageId}: whole-paper recovery, counted reading and unchanged target work outside Data Intake`, async () => {
    const { f, request } = await requestFor(), before = JSON.stringify(f.contract), retrievalCalls = f.calls();
    admitted(f);
    if (stageId === "novelty_context_check") for (const kind of ["literature_survey", "source_formula_ledger"]) {
      const content = { summary: "Synthetic existing source authority." };
      request.artifacts.push({ id: `${kind}:${kind}`, kind, stageId: kind, author: "externally_supplied", content, sha256: hash(content) });
    }
    const prepared = prepareFullTextReading(request, 2000); assert(prepared);
    request.preparedInput = { ...prepared, promptSha256: acquisitionHash(prepared.prompt) } as V4ProviderRequest["preparedInput"];
    const resource = validatedFullTextResources(request.artifacts)[0]; assert(resource);
    const template = prepared.responseTemplate;
    const raw = JSON.stringify({ schemaVersion: "v4-full-text-reading-result-v1", batchId: template.batchId, inputFingerprint: request.inputFingerprint,
      notes: [{ resourceArtifactId: resource.artifact.id, coverage: template.resources[0].files, status: "read_with_limitations",
        comparison: "Synthetic comparison only, not scientific support.", unitsAndConventions: "Synthetic conventions.", limitations: ["No real paper."],
        evidenceQuotes: [{ fileName: resource.files[0].fileName, text: resource.files[0].text }] }] });
    const note = materializeFullTextReading(raw, request); assert(note);
    request.artifacts.push({ ...note, kind: FULL_TEXT_READING_KIND, stageId, author: "externally_supplied", sha256: hash(note.content) });
    assert.equal(validatedReadingNotes(request.artifacts).length, 1);
    assert.equal(prepareFullTextReading(request, 2000), null);
    assert.equal(f.calls(), retrievalCalls); assert.equal(JSON.stringify(f.contract), before);
    assert.deepEqual(resource.record.resourceBinding.dataNeedIds, []);
    const dataContract = { id: "data_contract:data_contract", kind: "data_contract" } as V4Artifact;
    const requirement = { dataNeedId: "D1", requiredAccess: "full_text", sourceIdentity: "arXiv:2501.00001v3" };
    assert.equal(resourceMatchesDataRequirement(resource, "D1", requirement, dataContract), stageId === "novelty_context_check");
    for (const change of [{ sourceIdentity: "2501.00002v3" }, { sourceIdentity: "2501.00001v1" }, { requiredAccess: "numeric_payload" }, { dataNeedId: "D2" }])
      assert.equal(resourceMatchesDataRequirement(resource, "D1", { ...requirement, ...change }, dataContract), false);
    request.artifacts.pop();
    assert.throws(() => prepareFullTextReading({ ...request, remainingReadingBudget: { requests: 1, artifactAccess: 0 } }, 2000), /original call allowance/);
    assert.throws(() => prepareFullTextReading(request, 584000), /fixed input allowance/);
  });
}

test("contribution capabilities do not expand the stage set or original budgets", async () => {
  const f = await fixture({ contributionStage: "novelty_context_check" });
  const request = { artifacts: f.session.artifacts } as V4ProviderRequest;
  for (const stageId of ["idea_confirmation", "research_target_contract", "derivation_execution", "computation_review", "manuscript_review", "final_report"])
    assert.equal(workspaceToolResponseGuide({ ...request, stageId }, request.artifacts.map(item => item.id)), null);
});
