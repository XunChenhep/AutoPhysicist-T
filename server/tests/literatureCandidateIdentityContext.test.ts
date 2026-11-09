import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { buildAcceptedLiteratureIdentityContext } from "../src/services/literatureCandidateIdentityContext.js";
import { OrchestratorService } from "../src/services/orchestrator.js";
import { resolveAttachmentHeadWindowEligibility } from "../src/services/workflow/attachmentPolicy.js";
import type { ModelConfig, ResearchIdea, ResearchSession } from "../src/types.js";

const SOURCE_PATH = "autophysicist-output/offline/literature-survey/literature_survey.json";
const INVENTORY = [
  { candidateNumber: 58, title: "Equation of state in (2+1)-flavor QCD", doi: "10.1103/PhysRevD.90.094503", url: "https://arxiv.org/abs/1407.6387", bibtexKey: "HotQCD:2014kol", sourceContext: true, classification: "preserved_source_context", reason: "Historical scientific judgment, not a new obligation." },
  { candidateNumber: 82, id: "arxiv:2312.09689v1", title: "Version-specific method record", url: "https://arxiv.org/abs/2312.09689v1", version: "v1", classification: "excluded", abstract: "Do not inject this old scientific claim." },
  { candidateNumber: 59, title: "Fluctuations and Correlations", doi: "10.1103/PhysRevD.86.034509", url: "https://arxiv.org/abs/1203.0784", bibtexKey: "HotQCD:2012fhj", sourceContext: true },
];

test("accepted identity projection retains every original number, order, identity and explicit version without scientific filtering", () => {
  const input = { referenceInventory: structuredClone(INVENTORY), carryForwardCandidateNumbers: [58], unresolvedNoveltyObligations: ["Old action must not reappear"] };
  const raw = JSON.stringify(input, null, 2) + "\r\n";
  const projected = buildAcceptedLiteratureIdentityContext(raw, SOURCE_PATH);
  assert.equal(projected.status, "available");
  assert.equal(projected.inventoryJsonPointer, "/referenceInventory");
  assert.equal(projected.inventoryRowCount, 3);
  assert.deepEqual(projected.rows.map(row => row.identity.candidateNumber), [58, 82, 59]);
  assert.deepEqual(projected.rows.map(row => row.sourceInventoryIndex), [0, 1, 2]);
  assert.equal(projected.rows[0].identity.url, INVENTORY[0].url);
  assert.equal(projected.rows[0].identity.doi, INVENTORY[0].doi);
  assert.equal(projected.rows[2].identity.bibtexKey, INVENTORY[2].bibtexKey);
  assert.equal(projected.rows[1].identity.version, "v1");
  assert.ok(projected.rows[1].explicitArxivLocators.every(locator => locator.version === 1));
  assert.equal(projected.rows[0].explicitArxivLocators[0].version, null, "Unversioned is unknown, not latest.");
  assert.ok(projected.rows[1].omittedFields.includes("classification"));
  assert.ok(projected.rows[1].omittedFields.includes("abstract"));
  assert.doesNotMatch(JSON.stringify(projected), /Old action must not reappear|Do not inject this old scientific claim|Historical scientific judgment/);
  assert.deepEqual(input.referenceInventory, INVENTORY);
});

test("source hash binds exact bytes and accepted artifactJson envelope preserves its original inventory pointer", () => {
  const raw = JSON.stringify({ artifactJson: { referenceInventory: INVENTORY } });
  const result = buildAcceptedLiteratureIdentityContext(raw, SOURCE_PATH);
  assert.equal(result.inventoryJsonPointer, "/artifactJson/referenceInventory");
  assert.equal(result.sourceArtifactPath, SOURCE_PATH);
  assert.equal(result.sourceArtifactSha256, createHash("sha256").update(raw, "utf8").digest("hex"));
  assert.equal(result.sourceArtifactByteSize, Buffer.byteLength(raw, "utf8"));
  const reformatted = buildAcceptedLiteratureIdentityContext(`${raw}\n`, SOURCE_PATH);
  assert.notEqual(result.sourceArtifactSha256, reformatted.sourceArtifactSha256);
  assert.deepEqual(result.rows, reformatted.rows);
});

test("missing or malformed accepted inventory stays unknown without reindexing a different references array", () => {
  for (const raw of ["", "not json", JSON.stringify({ references: INVENTORY }), JSON.stringify({ artifactJson: {}, referenceInventory: INVENTORY })]) {
    const result = buildAcceptedLiteratureIdentityContext(raw, SOURCE_PATH);
    assert.notEqual(result.status, "available");
    assert.deepEqual(result.rows, []);
    assert.ok(result.warnings.length);
  }
  const noPath = buildAcceptedLiteratureIdentityContext(JSON.stringify({ referenceInventory: INVENTORY }));
  assert.equal(noPath.status, "unavailable");
  assert.deepEqual(noPath.rows, []);
});

test("ambiguous and malformed rows are retained in place and never assigned a local replacement identity", () => {
  const result = buildAcceptedLiteratureIdentityContext(JSON.stringify({ referenceInventory: [INVENTORY[0], { ...INVENTORY[2], candidateNumber: 58 }, null, { id: "known-id-without-number", title: "Legacy record" }] }), SOURCE_PATH);
  assert.equal(result.status, "invalid_inventory");
  assert.equal(result.rows.length, 4);
  assert.deepEqual(result.rows.map(row => row.identity.candidateNumber), [58, 58, undefined, undefined]);
  assert.equal(result.rows[3].identity.id, "known-id-without-number");
  assert.match(result.warnings.join("\n"), /Duplicate candidateNumber 58.*ambiguous/);
  assert.match(result.warnings.join("\n"), /row 2 is not an object/);
});

test("DOI suffixes and foreign-host URL paths are not parsed as arXiv version authority", () => {
  const result = buildAcceptedLiteratureIdentityContext(JSON.stringify({ referenceInventory: [
    { candidateNumber: 1, doi: "10.9999/2312.09689v1", url: "https://example.test/abs/2312.09689v1", title: "Foreign locator" },
  ] }), SOURCE_PATH);
  assert.deepEqual(result.rows[0].explicitArxivLocators, []);
  assert.equal(result.rows[0].identity.doi, "10.9999/2312.09689v1");
});

test("large complete identity maps remain structured JSON and cannot lose middle candidate identities to attachment head windows", () => {
  const referenceInventory = Array.from({ length: 202 }, (_, index) => ({ ...INVENTORY[index % INVENTORY.length], candidateNumber: index + 1 }));
  const projection = buildAcceptedLiteratureIdentityContext(JSON.stringify({ referenceInventory }), SOURCE_PATH);
  const content = JSON.stringify(projection);
  assert.equal(projection.rows.length, 202);
  assert.equal(projection.rows[126].identity.candidateNumber, 127);
  assert.ok(content.length > 1000);
  assert.deepEqual(resolveAttachmentHeadWindowEligibility({ content, mode: "full" }, 1000), { eligible: false, reason: "json_record" });
});

for (const sourceAvailable of [true, false]) {
  test(`actual Data-Need builder registers the accepted identity projection with no model or session-reference fallback (${sourceAvailable ? "available" : "missing"})`, async () => {
    type Attachment = { id?: string; label: string; content?: string; path?: string; required?: boolean; mode?: "full" };
    const reads: Array<string | undefined> = [];
    let capturedPrompt = "";
    let capturedAttachments: Attachment[] = [];
    const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
    const internal = service as unknown as {
      assertClaimEvidenceAuthorityReadyForDataNeed(session: ResearchSession): Promise<void>;
      readWorkflowCriticalArtifactForPrompt(path?: string, session?: ResearchSession): Promise<string>;
      buildStagePolicyAttachments(session: ResearchSession, stage: string, kind: string, entry: Attachment): Promise<Attachment[]>;
      buildCriticalWorkflowArtifactBundleForPrompt(artifacts: Attachment[]): Promise<string>;
      resolveWorkflowStageRetryRepairContext(): Promise<undefined>;
      generateApiBackHalfArtifactPayload(model: ModelConfig, stage: string, prompt: string): Promise<never>;
      generateApiDataNeedCheckArtifact(session: ResearchSession, idea: ResearchIdea, model: ModelConfig): Promise<unknown>;
    };
    internal.assertClaimEvidenceAuthorityReadyForDataNeed = async () => undefined;
    internal.readWorkflowCriticalArtifactForPrompt = async (source) => {
      reads.push(source);
      assert.equal(source, SOURCE_PATH);
      return sourceAvailable ? JSON.stringify({ referenceInventory: INVENTORY }) : "";
    };
    internal.buildStagePolicyAttachments = async (_session, _stage, _kind, entry) => [entry];
    internal.buildCriticalWorkflowArtifactBundleForPrompt = async (artifacts) => {
      capturedAttachments = artifacts;
      return artifacts.map(entry => `${entry.label}\n${entry.content || "[other exact upstream authority]"}`).join("\n");
    };
    internal.resolveWorkflowStageRetryRepairContext = async () => undefined;
    internal.generateApiBackHalfArtifactPayload = async (_model, _stage, prompt) => {
      capturedPrompt = prompt;
      throw new Error("offline prompt captured");
    };
    const session = { id: "offline", externalDataAcquisitionEnabled: true, workflow: {
      literatureSurveyJsonPath: SOURCE_PATH,
      literatureReferences: [{ candidateNumber: 58, title: "WRONG REINDEXED SESSION REFERENCE", url: "https://invalid.test/wrong" }],
      claimEvidenceContract: { activeNoveltyObligations: [], evidenceRequirements: [{ id: "E-THEORY", kind: "literature", status: "required" }] },
    } } as unknown as ResearchSession;
    const before = structuredClone(session);
    await assert.rejects(internal.generateApiDataNeedCheckArtifact(session, { id: "idea", title: "Title" } as ResearchIdea, { id: "offline-model" } as ModelConfig), /offline prompt captured/);
    assert.deepEqual(session, before);
    assert.deepEqual(reads, [SOURCE_PATH]);
    const identity = capturedAttachments.find(entry => entry.id === "data-need-accepted-literature-identities")!;
    assert.equal(identity.required, true);
    assert.equal(identity.mode, "full");
    assert.equal(identity.path, undefined, "A projected body must not pretend its own hash is the original full-file hash.");
    const body = JSON.parse(identity.content!);
    assert.equal(body.status, sourceAvailable ? "available" : "unavailable");
    assert.equal(body.sourceArtifactPath, SOURCE_PATH);
    assert.match(capturedPrompt, /not the current session reference-array positions/);
    assert.doesNotMatch(capturedPrompt, /WRONG REINDEXED SESSION REFERENCE|invalid\.test\/wrong/);
    if (sourceAvailable) {
      assert.match(capturedPrompt, /1407\.6387/);
      assert.match(capturedPrompt, /1203\.0784/);
      assert.match(capturedPrompt, /2312\.09689v1/);
      assert.equal(capturedAttachments.filter(entry => entry.id === "data-need-current-novelty-authority").length, 1);
    } else assert.match(capturedPrompt, /candidate-number identities are unknown/);
  });
}
