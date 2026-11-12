import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  notifyWorkflowProviderCallAuditEventSafely,
  rethrowSourceJsonProviderErrorAfterAudit,
  writeSourceJsonResponseReceipt,
  type SourceJsonProviderCallCapture,
} from "../src/services/orchestrator.js";
import {
  mergeMonotonicWorkflowCounters,
  normalizeWorkflow,
} from "../src/services/storage.js";
import type { ResearchWorkflowState } from "../src/types.js";

interface ParsedSourceResponseReceipt {
  schemaVersion: string;
  callId: string;
  phase: string;
  status: "provider_pending" | "provider_failed" | "rejected" | "accepted";
  createdAt: string;
  updatedAt: string;
  request: {
    inputManifestPath: string;
    inputManifestSha256: string | null;
  };
  response: {
    rawResponseSha256: string | null;
    rawResponseCharacterCount: number;
    rawResponseByteLength: number;
    storedLocally: boolean;
    storedPath: string | null;
    withheldBecauseLikelySecret: boolean;
  };
  defects: string[];
  triggeredJsonRepair: boolean;
  providerStatus: "pending" | "responded" | "failed";
  providerError: string | null;
  parseStatus: "pending" | "passed" | "failed";
  validationStatus: "pending" | "passed" | "failed";
  acceptedArtifactSha256: string | null;
  repairAccounting: {
    category: string;
    consumesScientificValidationGateRepairBudget: boolean;
  };
}

test("Source response receipt advances durably from started through response to accepted", async () => {
  const workspacePath = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "autophysicist-source-response-lifecycle-"),
  );
  const auditDirectory = path.join(
    workspacePath,
    "autophysicist-output",
    "source-session",
    "call-inputs",
    "source-call-lifecycle",
  );
  const manifestPath = path.join(auditDirectory, "call-input-manifest.json");
  await fs.promises.mkdir(auditDirectory, { recursive: true });
  await fs.promises.writeFile(manifestPath, "{}\n", "utf8");
  const startedCapture: SourceJsonProviderCallCapture = {
    kind: "started",
    callId: "source-call-lifecycle",
    auditDirectory,
    inputManifestPath: manifestPath,
    stageLabel: "Source Formula Ledger",
    modelId: "model-config-1",
    modelName: "weak-json-model",
    modelLabel: "Weak JSON Model",
    provider: "openai-compatible",
    phase: "primary",
  };
  const readReceipt = async (): Promise<ParsedSourceResponseReceipt> =>
    JSON.parse(await fs.promises.readFile(
      path.join(auditDirectory, "response-receipt.json"),
      "utf8",
    )) as ParsedSourceResponseReceipt;

  try {
    const pendingReference = await writeSourceJsonResponseReceipt(
      startedCapture,
      workspacePath,
      "source_formula_ledger",
      {
        status: "provider_pending",
        parseStatus: "pending",
        validationStatus: "pending",
        defects: [],
        triggeredJsonRepair: false,
      },
    );
    const pending = await readReceipt();
    assert.equal(pendingReference.status, "provider_pending");
    assert.equal(pending.status, "provider_pending");
    assert.equal(pending.providerStatus, "pending");
    assert.equal(pending.response.rawResponseSha256, null);
    assert.equal(pending.response.storedLocally, false);

    const rawResponse = '{"artifactJson":{"status":"complete"}}';
    const responseCapture: SourceJsonProviderCallCapture = {
      ...startedCapture,
      kind: "response",
      response: rawResponse,
    };
    await writeSourceJsonResponseReceipt(
      responseCapture,
      workspacePath,
      "source_formula_ledger",
      {
        status: "provider_pending",
        parseStatus: "pending",
        validationStatus: "pending",
        defects: [],
        triggeredJsonRepair: false,
      },
    );
    const responded = await readReceipt();
    assert.equal(responded.createdAt, pending.createdAt);
    assert.equal(responded.status, "provider_pending");
    assert.equal(responded.providerStatus, "responded");
    assert.equal(responded.parseStatus, "pending");
    assert.equal(
      await fs.promises.readFile(path.join(auditDirectory, "raw-response.private.txt"), "utf8"),
      rawResponse,
    );

    const acceptedArtifact = { status: "complete", equations: [] };
    const acceptedReference = await writeSourceJsonResponseReceipt(
      responseCapture,
      workspacePath,
      "source_formula_ledger",
      {
        status: "accepted",
        parseStatus: "passed",
        validationStatus: "passed",
        defects: [],
        triggeredJsonRepair: false,
        acceptedArtifactJson: acceptedArtifact,
      },
    );
    const accepted = await readReceipt();
    assert.equal(acceptedReference.status, "accepted");
    assert.equal(accepted.createdAt, pending.createdAt);
    assert.equal(accepted.status, "accepted");
    assert.equal(accepted.providerStatus, "responded");
    assert.equal(accepted.parseStatus, "passed");
    assert.equal(accepted.validationStatus, "passed");
    assert.equal(
      accepted.acceptedArtifactSha256,
      createHash("sha256").update(JSON.stringify(acceptedArtifact, null, 2), "utf8").digest("hex"),
    );
  } finally {
    await fs.promises.rm(workspacePath, { recursive: true, force: true });
  }
});

test("provider failure finalization preserves the provider error in the receipt", async () => {
  const workspacePath = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "autophysicist-source-provider-failure-"),
  );
  const auditDirectory = path.join(workspacePath, "source-session", "call-inputs", "failed-call");
  const manifestPath = path.join(auditDirectory, "call-input-manifest.json");
  await fs.promises.mkdir(auditDirectory, { recursive: true });
  await fs.promises.writeFile(manifestPath, "{}\n", "utf8");
  const capture: SourceJsonProviderCallCapture = {
    kind: "started",
    callId: "failed-call",
    auditDirectory,
    inputManifestPath: manifestPath,
    stageLabel: "Source Digest",
    modelId: "model-config-1",
    modelName: "test-model",
    modelLabel: "Test Model",
    provider: "openai-compatible",
    phase: "primary",
  };

  try {
    await writeSourceJsonResponseReceipt(capture, workspacePath, "source_digest", {
      status: "provider_pending",
      parseStatus: "pending",
      validationStatus: "pending",
      defects: [],
      triggeredJsonRepair: false,
    });
    await writeSourceJsonResponseReceipt(capture, workspacePath, "source_digest", {
      status: "provider_failed",
      parseStatus: "pending",
      validationStatus: "pending",
      defects: [],
      triggeredJsonRepair: false,
      providerError: "upstream connection reset",
    });
    const receipt = JSON.parse(await fs.promises.readFile(
      path.join(auditDirectory, "response-receipt.json"),
      "utf8",
    )) as ParsedSourceResponseReceipt;
    assert.equal(receipt.status, "provider_failed");
    assert.equal(receipt.providerStatus, "failed");
    assert.equal(receipt.providerError, "upstream connection reset");
    assert.equal(receipt.response.rawResponseSha256, null);
  } finally {
    await fs.promises.rm(workspacePath, { recursive: true, force: true });
  }
});

test("provider and receipt-finalization failures are both retained", async () => {
  const providerError = new Error("provider timed out");
  const receiptError = new Error("receipt disk is unavailable");
  await assert.rejects(
    rethrowSourceJsonProviderErrorAfterAudit(
      providerError,
      async () => {
        throw receiptError;
      },
      "Source Digest primary provider call",
    ),
    (error: unknown) => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.errors, [providerError, receiptError]);
      assert.equal(error.cause, receiptError);
      assert.match(error.message, /provider timed out/);
      assert.match(error.message, /receipt disk is unavailable/);
      return true;
    },
  );
});

test("provider-call audit hook failures do not change provider transport", async () => {
  const originalWarn = console.warn;
  const warnings: string[] = [];
  console.warn = (...values: unknown[]) => warnings.push(values.map(String).join(" "));
  try {
    await assert.doesNotReject(
      notifyWorkflowProviderCallAuditEventSafely(
        async () => {
          throw new Error("simulated receipt hook failure");
        },
        {
          kind: "response",
          callId: "audit-hook-call",
          auditDirectory: "C:/audit",
          inputManifestPath: "C:/audit/call-input-manifest.json",
          stageLabel: "Source Digest",
          modelId: "model-config-1",
          modelName: "test-model",
          modelLabel: "Test Model",
          provider: "openai-compatible",
          response: '{"artifactJson":{}}',
        },
      ),
    );
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? "", /without changing provider transport/i);
  } finally {
    console.warn = originalWarn;
  }
});

function minimalWorkflow(): ResearchWorkflowState {
  return {
    stage: "topic_input",
    topicPrompt: "",
    topicNotes: [],
    topicSummary: "",
    potentialDirections: [],
    documentSummary: "",
    literatureReferences: [],
    literatureCitationPlan: [],
    ideas: [],
    topIdeaIds: [],
    rejectedIdeaIds: [],
    plans: [],
    derivations: [],
    dataArtifacts: [],
    programs: [],
  };
}

test("Source JSON response receipt binds manifest, raw response, defects, and accepted artifact", async () => {
  const workspacePath = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "autophysicist-source-response-receipt-"),
  );
  const auditDirectory = path.join(
    workspacePath,
    "autophysicist-output",
    "source-session",
    "call-inputs",
    "source-call-1",
  );
  const manifestPath = path.join(auditDirectory, "call-input-manifest.json");
  const manifestText = '{"schemaVersion":"autophysicist-call-input-v1","callId":"source-call-1"}\n';
  const rawResponse = '{"artifactJson":{"status":"complete"}';
  await fs.promises.mkdir(auditDirectory, { recursive: true });
  await fs.promises.writeFile(manifestPath, manifestText, "utf8");
  const capture: SourceJsonProviderCallCapture = {
    kind: "response",
    callId: "source-call-1",
    auditDirectory,
    inputManifestPath: manifestPath,
    stageLabel: "Source Formula Ledger",
    modelId: "model-config-1",
    modelName: "weak-json-model",
    modelLabel: "Weak JSON Model",
    provider: "openai-compatible",
    response: rawResponse,
    phase: "primary",
  };

  try {
    const rejectedReference = await writeSourceJsonResponseReceipt(
      capture,
      workspacePath,
      "source_formula_ledger",
      {
        status: "rejected",
        parseStatus: "failed",
        validationStatus: "pending",
        defects: ["missing closing brace", "artifactJson envelope was incomplete"],
        triggeredJsonRepair: true,
      },
    );
    const receiptPath = path.join(workspacePath, rejectedReference.receiptPath);
    const rejected = JSON.parse(
      await fs.promises.readFile(receiptPath, "utf8"),
    ) as ParsedSourceResponseReceipt;
    assert.equal(rejected.schemaVersion, "autophysicist-source-json-response-receipt-v1");
    assert.equal(rejected.callId, capture.callId);
    assert.equal(rejected.phase, "primary");
    assert.equal(rejected.request.inputManifestPath, path.relative(workspacePath, manifestPath).replace(/\\/g, "/"));
    assert.equal(
      rejected.request.inputManifestSha256,
      createHash("sha256").update(manifestText, "utf8").digest("hex"),
    );
    assert.equal(
      rejected.response.rawResponseSha256,
      createHash("sha256").update(rawResponse, "utf8").digest("hex"),
    );
    assert.equal(rejected.response.rawResponseCharacterCount, rawResponse.length);
    assert.equal(rejected.response.rawResponseByteLength, Buffer.byteLength(rawResponse, "utf8"));
    assert.deepEqual(rejected.defects, [
      "missing closing brace",
      "artifactJson envelope was incomplete",
    ]);
    assert.equal(rejected.triggeredJsonRepair, true);
    assert.equal(rejected.repairAccounting.consumesScientificValidationGateRepairBudget, false);
    assert.equal(rejected.repairAccounting.category, "source_json_contract_repair");
    assert.equal(
      await fs.promises.readFile(path.join(workspacePath, rejected.response.storedPath), "utf8"),
      rawResponse,
    );

    const acceptedArtifact = { status: "complete", equations: [] };
    const acceptedReference = await writeSourceJsonResponseReceipt(
      { ...capture, phase: "json_repair", callId: "source-call-2" },
      workspacePath,
      "source_formula_ledger",
      {
        status: "accepted",
        parseStatus: "passed",
        validationStatus: "passed",
        defects: [],
        triggeredJsonRepair: false,
        acceptedArtifactJson: acceptedArtifact,
      },
    );
    const accepted = JSON.parse(
      await fs.promises.readFile(path.join(workspacePath, acceptedReference.receiptPath), "utf8"),
    ) as ParsedSourceResponseReceipt;
    assert.equal(
      accepted.acceptedArtifactSha256,
      createHash("sha256").update(JSON.stringify(acceptedArtifact, null, 2), "utf8").digest("hex"),
    );
  } finally {
    await fs.promises.rm(workspacePath, { recursive: true, force: true });
  }
});

test("Source response audit never stores or serializes detected API credentials", async () => {
  const workspacePath = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "autophysicist-source-response-secret-"),
  );
  const auditDirectory = path.join(
    workspacePath,
    "autophysicist-output",
    "source-session",
    "call-inputs",
    "source-call-secret",
  );
  const manifestPath = path.join(auditDirectory, "call-input-manifest.json");
  await fs.promises.mkdir(auditDirectory, { recursive: true });
  await fs.promises.writeFile(manifestPath, "{}\n", "utf8");
  const secret = "sk-testtoken0123456789";
  try {
    const reference = await writeSourceJsonResponseReceipt(
      {
        kind: "response",
        callId: "source-call-secret",
        auditDirectory,
        inputManifestPath: manifestPath,
        stageLabel: "Source Digest",
        modelId: "model-config-1",
        modelName: "weak-json-model",
        modelLabel: "Weak JSON Model",
        provider: "openai-compatible",
        response: `{"api_key":"${secret}"}`,
        phase: "primary",
      },
      workspacePath,
      "source_digest",
      {
        status: "rejected",
        parseStatus: "passed",
        validationStatus: "failed",
        defects: [`provider echoed api_key=${secret}`],
        triggeredJsonRepair: true,
      },
    );
    const receiptText = await fs.promises.readFile(
      path.join(workspacePath, reference.receiptPath),
      "utf8",
    );
    const receipt = JSON.parse(receiptText) as ParsedSourceResponseReceipt;
    assert.equal(receipt.response.storedLocally, false);
    assert.equal(receipt.response.withheldBecauseLikelySecret, true);
    assert.equal(receipt.response.storedPath, null);
    assert.doesNotMatch(receiptText, new RegExp(secret));
    assert.equal(fs.existsSync(path.join(auditDirectory, "raw-response.private.txt")), false);
  } finally {
    await fs.promises.rm(workspacePath, { recursive: true, force: true });
  }
});

test("old sessions normalize with independent zero Source JSON repair counters", () => {
  const legacy = normalizeWorkflow(minimalWorkflow());
  assert.deepEqual(legacy.sourceAuthorityJsonRepairRounds, {
    source_digest: 0,
    source_formula_ledger: 0,
  });
  assert.deepEqual(legacy.sourceAuthorityResponseReceipts, []);
  assert.deepEqual(legacy.validationGateRepairRounds?.novelty_context_check, 0);

  const reference = {
    callId: "ledger-repair-1",
    sourceStage: "source_formula_ledger" as const,
    phase: "json_repair" as const,
    receiptPath: "autophysicist-output/s/call-inputs/ledger-repair-1/response-receipt.json",
    status: "accepted" as const,
    parseStatus: "passed" as const,
    defectCount: 0,
    acceptedArtifactSha256: "a".repeat(64),
    updatedAt: "2026-09-01T00:00:00.000Z",
  };
  const latest: ResearchWorkflowState = {
    ...minimalWorkflow(),
    sourceAuthorityJsonRepairRounds: { source_formula_ledger: 1 },
    sourceAuthorityResponseReceipts: [reference],
    validationGateRepairRounds: { novelty_context_check: 1 },
  };
  const merged = mergeMonotonicWorkflowCounters(latest, minimalWorkflow());
  assert.equal(merged.sourceAuthorityJsonRepairRounds?.source_formula_ledger, 1);
  assert.deepEqual(merged.sourceAuthorityResponseReceipts, [reference]);
  assert.equal(
    merged.validationGateRepairRounds?.novelty_context_check,
    1,
    "Source JSON repair telemetry does not alter the scientific repair counter",
  );
});
