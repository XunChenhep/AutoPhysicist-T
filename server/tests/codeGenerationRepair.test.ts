import assert from "node:assert/strict";
import test from "node:test";
import {
  isCanonicalRepairSourceReviewCall,
  OrchestratorService,
} from "../src/services/orchestrator.js";
import type {
  ResearchRepairPacket,
  ResearchRepairReceipt,
  ResearchSession,
} from "../src/types.js";

function makeCodeGenerationIntegrationPacket(): ResearchRepairPacket {
  return {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "code-generation-integration-repair-1",
    sourceGateId: "code_generation_integration",
    sourceGateLabel: "Code Generation Integration Review",
    targetRoute: "Program Data Preparation",
    targetStage: "program_data_preparation",
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: "Repair the upstream data binding and re-review the package.",
    issues: [{ id: "issue-1", text: "One runtime binding is incomplete." }],
    verdictArtifacts: [],
    packetSha256: "a".repeat(64),
    status: "receipt_recorded",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:01:00.000Z",
  };
}

test("Code Generation integration review is the canonical source-review call, not another package subcall", () => {
  const packet = makeCodeGenerationIntegrationPacket();

  assert.equal(
    isCanonicalRepairSourceReviewCall(packet, "Code Generation [integration review 1]"),
    true,
  );
  assert.equal(
    isCanonicalRepairSourceReviewCall(packet, "Code Generation [integration review 2]"),
    true,
  );
  assert.equal(
    isCanonicalRepairSourceReviewCall(packet, "Code Generation [package manifest]"),
    false,
  );
  assert.equal(
    isCanonicalRepairSourceReviewCall(packet, "Code Generation [module science.py]"),
    false,
  );
});

test("a passed Code Generation integration re-review closes its recorded repair receipt", async () => {
  const packet = makeCodeGenerationIntegrationPacket();
  const receipt: ResearchRepairReceipt = {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: packet.repairId,
    reviewedPacketSha256: packet.packetSha256,
    reviewedVerdictHashes: [],
    addressedIssueIds: ["issue-1"],
    unresolvedIssueIds: [],
    revisedArtifactIds: ["program-data-preparation.json"],
    effectiveChangeStatus: "changed",
    revisionEvidence: [],
    stageLabel: "Program Data Preparation",
    createdAt: "2026-01-01T00:01:00.000Z",
  };
  const session = {
    workflow: {
      activeRepairPacket: packet,
      activeRepairReceipt: receipt,
    },
  } as unknown as ResearchSession;
  let closeCount = 0;
  const internal = Object.create(OrchestratorService.prototype) as {
    closeCanonicalRepairAfterPassedReview(
      startedSession: ResearchSession,
      stageLabel: string,
      completion: string,
    ): Promise<void>;
    closeCanonicalRepairPacket(startedSession: ResearchSession, sourceGateId: string): Promise<void>;
  };
  internal.closeCanonicalRepairPacket = async (_startedSession, sourceGateId) => {
    assert.equal(sourceGateId, "code_generation_integration");
    closeCount += 1;
  };

  await internal.closeCanonicalRepairAfterPassedReview(
    session,
    "Code Generation [integration review 1]",
    JSON.stringify({ artifactJson: { status: "passed" } }),
  );
  assert.equal(closeCount, 1);

  await internal.closeCanonicalRepairAfterPassedReview(
    session,
    "Code Generation [integration review 2]",
    JSON.stringify({ artifactJson: { status: "needs_revision" } }),
  );
  assert.equal(closeCount, 1);
});
