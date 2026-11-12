import assert from "node:assert/strict";
import test from "node:test";
import {
  buildWorkflowDataAuthorityEnvelope,
  type WorkflowAuthorityPointer,
} from "../src/services/workflowAuthorityEnvelope.js";

test("data authority envelope preserves the upstream baseline without scientific rewriting", () => {
  const baseline = {
    id: "data-1",
    title: "API-authored data state",
    status: "historical_status",
    scientificStatement: "Preserve this text exactly.",
    generatedDataFiles: [
      "autophysicist-output/session/program-data-preparation/old-manifest.json",
    ],
  };
  const before = JSON.parse(JSON.stringify(baseline));

  const envelope = buildWorkflowDataAuthorityEnvelope({
    baselineArtifact: baseline,
    baselineArtifactId: baseline.id,
    baselineTitle: baseline.title,
    dataRequired: true,
    authorityPointers: [],
    correctionLedgerPath: "autophysicist-output/session/api-correction-ledger.json",
    excludedOperationalPaths: baseline.generatedDataFiles,
  });

  assert.strictEqual(envelope.baseline.exactArtifact, baseline);
  assert.deepEqual(baseline, before);
  assert.equal(envelope.baseline.role, "upstream_workflow_snapshot");
  assert.match(envelope.resolutionPolicy.join(" "), /Local code does not decide scientific authority/i);
  assert.match(envelope.resolutionPolicy.join(" "), /API must read the relevant exact authority artifacts/i);
});

test("data authority envelope preserves every authority pointer and operational exclusion", () => {
  const pointers: WorkflowAuthorityPointer[] = Array.from({ length: 37 }, (_, index) => ({
    artifactId: `authority-${index}`,
    stage: `Stage ${index}`,
    artifactPath: `artifacts/stage-${index}.json`,
    role: `Exact authority role ${index}`,
  }));
  const excludedPaths = [
    "old/a.json",
    "old/b.json",
    "old/a.json",
  ];

  const envelope = buildWorkflowDataAuthorityEnvelope({
    baselineArtifact: { id: "data-2" },
    baselineArtifactId: "data-2",
    baselineTitle: "Data baseline",
    dataRequired: false,
    authorityPointers: pointers,
    excludedOperationalPaths: excludedPaths,
  });

  assert.equal(envelope.authorityPointers.length, pointers.length);
  assert.deepEqual(
    envelope.authorityPointers.map((entry) => entry.artifactId),
    pointers.map((entry) => entry.artifactId),
  );
  assert.deepEqual(
    envelope.operationalInputPolicy.excludedFromAutomaticPreparedInputRegistration,
    ["old/a.json", "old/b.json"],
  );
  assert.equal(envelope.correctionLedgerPath, null);
});
