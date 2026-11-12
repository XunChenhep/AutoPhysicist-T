import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { OllamaAdapter } from "../src/adapters/ollama.js";
import { StorageService } from "../src/services/storage.js";
import { OrchestratorService, promoteValidatedWorkflowFiles } from "../src/services/orchestrator.js";
import {
  bindRepairReceiptPayload, canonicalRepairScientificPayload, CanonicalRepairNoChangeError,
  readRepairTargetPayloadSnapshot, REPAIR_PAYLOAD_HASH_DOMAIN,
} from "../src/services/repairReceiptPayload.js";
import type { ModelConfig, ResearchRepairPacket, ResearchRepairReceipt, ResearchSession } from "../src/types.js";

const MODEL: ModelConfig = { id: "receipt-test", label: "Receipt test", provider: "ollama", model: "fixture", baseUrl: "http://invalid.test" };
const packet = (): ResearchRepairPacket => ({
  schemaVersion: "autophysicist-repair-packet-v1", repairId: "repair-test", sourceGateId: "data_contract",
  sourceGateLabel: "Data Contract", targetRoute: "Data Contract", targetStage: "data_contract", mode: "automatic",
  attempt: 1, maxAttempts: 1, summary: "Repair the input mapping", issues: [{ id: "issue-1", text: "Correct the mapping." }],
  verdictArtifacts: [], packetSha256: "a".repeat(64), status: "active", createdAt: "before", updatedAt: "before",
});
const explanation = (overrides: Record<string, unknown> = {}) => ({
  addressedIssueIds: ["issue-1"], unresolvedIssueIds: [], revisedArtifactIds: ["D-1"], effectiveChangeStatus: "changed",
  revisionEvidence: [{ artifactId: "D-1", changeKind: "content_changed", summary: "Corrected the input mapping." }],
  ...overrides,
});

type Internals = {
  ensureCanonicalRepairReceipt(model: ModelConfig, stage: string, completion: string, current: ResearchRepairPacket,
    timeout: number, signal: AbortSignal | undefined, options: object, expected?: string[]): Promise<ResearchRepairReceipt>;
  prepareManualCanonicalRepairReceipt(session: ResearchSession, payload: Record<string, unknown>, stage: string, model: string):
    Promise<{ packet: ResearchRepairPacket; receipt: ResearchRepairReceipt }>;
  ensureCanonicalRepairTargetPayloadBaseline(session: ResearchSession, current: ResearchRepairPacket): unknown;
  readCanonicalRepairTargetPayload(session: ResearchSession, current: ResearchRepairPacket): ReturnType<typeof readRepairTargetPayloadSnapshot>;
  applyCanonicalRepairReceiptState(session: ResearchSession, current: ResearchRepairPacket, receipt: ResearchRepairReceipt,
    packetPath: string, receiptPath: string): void;
  prepareCanonicalRepairPromotion(session: ResearchSession, staged: object): Promise<{
    entries: Array<{ sourcePath: string; targetPath: string }>;
    relativePacketPath: string; relativeReceiptPath: string; cleanup(): Promise<void>;
  }>;
  ensureCanonicalRepairReceiptArtifactBinding(session: ResearchSession, model: ModelConfig, stage: string, artifacts: object[]): Promise<void>;
};

function service(): Internals {
  return new OrchestratorService({
    loadSettings: async () => ({}),
  } as never, {} as never, {} as never, {} as never) as unknown as Internals;
}

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-receipt-domain-"));
  t.after(() => fs.rm(workspace, { recursive: true, force: true, maxRetries: 0 }));
  const current = packet();
  const session = { id: "session-test", workspacePath: workspace, workflow: {
    activeRepairPacket: current, programs: [], validationGateRepairRounds: { data_contract: 0 },
  } } as unknown as ResearchSession;
  const root = path.join(workspace, "autophysicist-output", session.id);
  const target = path.join(root, "data-contract", "data-contract.json");
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, JSON.stringify({ id: "engine-before", createdAt: "before", scientificMapping: "old" }));
  return { workspace, current, session, root, target, internal: service() };
}

test("v2 inline receipts omit or miscopy hashes without another API call or reclassifying the change", async (t) => {
  const { workspace, session } = await fixture(t);
  let calls = 0;
  t.mock.method(OllamaAdapter.prototype, "complete", async () => { calls++; throw new Error("Unexpected provider call"); });
  for (const hashFields of [{}, { beforeSha256: "wrong", afterSha256: "wrong" }]) {
    const receipt = await service().ensureCanonicalRepairReceipt(MODEL, "Data Contract", JSON.stringify({
      artifactJson: { scientificMapping: "new", repairReceipt: explanation({
        revisionEvidence: [{ artifactId: "D-1", changeKind: "content_changed", summary: "Mapping repaired", ...hashFields }],
      }) },
    }), packet(), 1_000, undefined, { workspacePath: workspace, sessionId: session.id });
    assert.equal(receipt.schemaVersion, "autophysicist-repair-receipt-v2");
    assert.equal(receipt.revisionEvidence[0].changeKind, "content_changed");
    assert.equal(receipt.revisionEvidence[0].beforeSha256, "");
    assert.equal(receipt.revisionEvidence[0].afterSha256, "");
    assert.equal(receipt.payloadBinding, undefined, "unaccepted response is not a durable payload proof");
  }
  assert.equal(calls, 0);
});

test("a separate receipt uses one API acknowledgment and never hashes that receipt as scientific evidence", async (t) => {
  const { workspace, session, root, internal } = await fixture(t);
  const defaultAuditRoot = fileURLToPath(new URL("../../app-data/workflow-call-inputs/", import.meta.url));
  const defaultAuditEntries = async () => fs.readdir(defaultAuditRoot)
    .then((entries) => entries.sort(), (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
  const defaultBefore = await defaultAuditEntries();
  let calls = 0;
  t.mock.method(OllamaAdapter.prototype, "complete", async () => { calls++; return JSON.stringify({ repairReceipt: explanation() }); });
  // Mocking the provider does not mock transport audit persistence. Bind the
  // real manifest writer to this test's workspace, never the application root.
  const receipt = await internal.ensureCanonicalRepairReceipt(MODEL, "Data Contract", JSON.stringify({ artifactJson: { scientificMapping: "new" } }), packet(), 1_000, undefined,
    { workspacePath: workspace, sessionId: session.id });
  assert.equal(calls, 1);
  assert.equal(receipt.payloadBinding, undefined);
  assert.equal(receipt.revisionEvidence[0].afterSha256, "");
  const callDirectories = await fs.readdir(path.join(root, "call-inputs"));
  assert.equal(callDirectories.length, 1, "The real transport still records its one acknowledgment.");
  const manifest = JSON.parse(await fs.readFile(path.join(root, "call-inputs", callDirectories[0], "call-input-manifest.json"), "utf8"));
  assert.equal(manifest.stage, "Data Contract [Repair Receipt]");
  assert.equal(manifest.modelId, MODEL.id);
  assert.equal(manifest.artifactAccess.activationReason, "skipped_transport_only_call");
  assert.deepEqual(await defaultAuditEntries(), defaultBefore, "No audit directory was added to the application runtime.");
});

test("honest unchanged with no revised IDs/evidence exits before expected-ID checks and never requests format repair", async (t) => {
  const { workspace, session } = await fixture(t);
  let calls = 0;
  t.mock.method(OllamaAdapter.prototype, "complete", async () => { calls++; throw new Error("Unexpected provider call"); });
  await assert.rejects(service().ensureCanonicalRepairReceipt(MODEL, "Data Contract", JSON.stringify({
    artifactJson: { repairReceipt: explanation({ effectiveChangeStatus: "unchanged", revisedArtifactIds: [], revisionEvidence: [] }) },
  }), packet(), 1_000, undefined, { workspacePath: workspace, sessionId: session.id }, ["expected-final-artifact"]), CanonicalRepairNoChangeError);
  assert.equal(calls, 0);
});

test("payload domain excludes inline receipt/key order and schema-owned epochs, but preserves nested science and unknown metadata", () => {
  assert.equal(canonicalRepairScientificPayload({ artifactJson: { b: 2, a: 1, repairReceipt: { anything: "one" } } }),
    canonicalRepairScientificPayload({ artifactJson: { a: 1, b: 2, repairReceipt: { anything: "two" } } }));
  assert.equal(canonicalRepairScientificPayload({ researchQuestion: "same", researchTargetAcceptanceId: "epoch-one" }, "research_target_contract.json"),
    canonicalRepairScientificPayload({ researchQuestion: "same", researchTargetAcceptanceId: "epoch-two" }, "research_target_contract.json"));
  assert.notEqual(canonicalRepairScientificPayload({ createdAt: "scientific-one", id: "one" }),
    canonicalRepairScientificPayload({ createdAt: "scientific-two", id: "two" }));
  assert.notEqual(canonicalRepairScientificPayload({ claims: [{ id: "C1", coefficient: 1 }] }),
    canonicalRepairScientificPayload({ claims: [{ id: "C2", coefficient: 1 }] }));
  assert.notEqual(canonicalRepairScientificPayload({ apiArtifact: { createdAt: "science-one" } }, "data-contract.json"),
    canonicalRepairScientificPayload({ apiArtifact: { createdAt: "science-two" } }, "data-contract.json"));
});

test("v2 actual promotion computes both hashes and persists exactly once; a duplicate retry preserves receipt bytes", async (t) => {
  const { internal, session, current, root, target } = await fixture(t);
  const preparedReceipt = await internal.prepareManualCanonicalRepairReceipt(session, { repairReceipt: explanation() }, "Data Contract", MODEL.id);
  const commit = async (receipt: ResearchRepairReceipt, mapping: string, fail = false, timestamp = "new") => {
    const staged = { sessionId: session.id, scope: "operation-one", repairId: current.repairId, packetSha256: current.packetSha256,
      normalizedTargetStage: "data contract", packet: current, receipt, receiptNeedsCommit: true };
    const prepared = await internal.prepareCanonicalRepairPromotion(session, staged);
    const candidate = path.join(root, "candidate.json");
    await fs.writeFile(candidate, JSON.stringify({ scientificMapping: mapping, id: "engine-new", createdAt: timestamp }));
    const candidateSession = structuredClone(session);
    try {
      const saved = await promoteValidatedWorkflowFiles([{ sourcePath: candidate, targetPath: target }, ...prepared.entries], { commit: async () => {
        internal.applyCanonicalRepairReceiptState(candidateSession, current, receipt, prepared.relativePacketPath, prepared.relativeReceiptPath);
        if (fail) throw new Error("save rejected");
        return candidateSession;
      } });
      Object.assign(session, saved);
    } finally { await prepared.cleanup(); }
  };
  await commit(preparedReceipt.receipt, "new");
  const accepted = session.workflow.activeRepairReceipt!;
  assert.equal(accepted.payloadBinding?.hashDomain, REPAIR_PAYLOAD_HASH_DOMAIN);
  assert.deepEqual(accepted.payloadBinding?.changedArtifactPaths, ["data-contract/data-contract.json"]);
  assert.equal(accepted.revisionEvidence[0].beforeSha256, accepted.payloadBinding!.before.payloadSha256);
  assert.equal(accepted.revisionEvidence[0].afterSha256, accepted.payloadBinding!.after.payloadSha256);
  assert.equal(session.workflow.validationGateRepairRounds?.data_contract, 1);
  const receiptPath = path.join(root, "repairs", current.repairId, "repair-receipt.json");
  const bytes = await fs.readFile(receiptPath, "utf8");
  await commit({ ...structuredClone(accepted), payloadBinding: undefined, createdAt: "retry-later" }, "new");
  assert.equal(await fs.readFile(receiptPath, "utf8"), bytes);
  assert.equal(session.workflow.validationGateRepairRounds?.data_contract, 1);
  const acceptedArtifactBytes = await fs.readFile(target, "utf8");
  await assert.rejects(commit({ ...structuredClone(accepted), payloadBinding: undefined }, "new", false, "newer-metadata"), CanonicalRepairNoChangeError);
  assert.equal(await fs.readFile(target, "utf8"), acceptedArtifactBytes);
  assert.equal(await fs.readFile(receiptPath, "utf8"), bytes);
  await assert.rejects(commit({ ...structuredClone(accepted), payloadBinding: undefined }, "another-target"), /completed repair cannot accept a different retry/);
  assert.equal(await fs.readFile(receiptPath, "utf8"), bytes);
});

test("claimed change with only new metadata or same science rolls back files and leaves active packet/unspent round", async (t) => {
  const { internal, session, current, root, target } = await fixture(t);
  const oldBytes = await fs.readFile(target, "utf8");
  const { receipt } = await internal.prepareManualCanonicalRepairReceipt(session, { repairReceipt: explanation() }, "Data Contract", MODEL.id);
  const prepared = await internal.prepareCanonicalRepairPromotion(session, { sessionId: session.id, scope: "no-change", repairId: current.repairId,
    packetSha256: current.packetSha256, normalizedTargetStage: "data contract", packet: current, receipt, receiptNeedsCommit: true });
  const candidate = path.join(root, "candidate.json");
  await fs.writeFile(candidate, JSON.stringify({ scientificMapping: "old", id: "new-engine-id", createdAt: "later", repairReceipt: explanation() }, null, 3));
  try {
    await assert.rejects(promoteValidatedWorkflowFiles([{ sourcePath: candidate, targetPath: target }, ...prepared.entries], { commit: async () => {
      internal.applyCanonicalRepairReceiptState(structuredClone(session), current, receipt, prepared.relativePacketPath, prepared.relativeReceiptPath);
    } }), CanonicalRepairNoChangeError);
  } finally { await prepared.cleanup(); }
  assert.equal(await fs.readFile(target, "utf8"), oldBytes);
  assert.equal(session.workflow.activeRepairPacket?.status, "active");
  assert.equal(session.workflow.activeRepairReceipt, undefined);
  assert.equal(session.workflow.validationGateRepairRounds?.data_contract, 0);
  await assert.rejects(fs.access(path.join(root, "repairs", current.repairId, "repair-receipt.json")));
});

test("old/cross-packet receipt IDs and a tampered baseline cannot gain acceptance", async (t) => {
  const { internal, session, current } = await fixture(t);
  for (const wrong of [{ repairId: "old-packet" }, { reviewedPacketSha256: "b".repeat(64) }]) {
    await assert.rejects(internal.prepareManualCanonicalRepairReceipt(session, { repairReceipt: explanation(wrong) }, "Data Contract", MODEL.id), /stale|cross-run/);
  }
  const before = internal.readCanonicalRepairTargetPayload(session, current);
  assert.throws(() => bindRepairReceiptPayload({ sessionId: session.id, repairId: current.repairId, packetSha256: current.packetSha256,
    targetRoute: "data contract", before: { ...before, sessionId: "other-session" }, after: before }), /mismatched/);
  assert.throws(() => bindRepairReceiptPayload({ sessionId: session.id, repairId: current.repairId, packetSha256: current.packetSha256,
    targetRoute: "data contract", before: { ...before, payloadSha256: "b".repeat(64) }, after: before }), /mismatched/);
});

test("a legacy accepted receipt is not migrated or model-rewritten for later engine artifact IDs", async (t) => {
  const { internal, session, current } = await fixture(t);
  current.status = "receipt_recorded";
  const old = { ...explanation(), schemaVersion: "autophysicist-repair-receipt-v1", repairId: current.repairId,
    reviewedPacketSha256: current.packetSha256, reviewedVerdictHashes: [], createdAt: "legacy", stageLabel: "Data Contract" } as ResearchRepairReceipt;
  session.workflow.activeRepairReceipt = old;
  const before = JSON.stringify(old);
  await internal.ensureCanonicalRepairReceiptArtifactBinding(session, MODEL, "Data Contract", [{ id: "later-engine-id" }]);
  assert.equal(JSON.stringify(session.workflow.activeRepairReceipt), before);
});

test("manuscript payload retains full accepted authorial text while ignoring renderer-only files", async (t) => {
  const { root } = await fixture(t);
  const directory = path.join(root, "manuscript-draft");
  await fs.mkdir(directory);
  const input = { outputRoot: root, sessionId: "session-test", targetRoute: "manuscript draft", artifactPaths: ["manuscript-draft/manuscript-draft.json"] };
  const record = { apiArtifact: { title: "Title", abstract: "Abstract" }, paper: { latex: "Full authorial argument." } };
  await fs.writeFile(path.join(directory, "manuscript-draft.json"), JSON.stringify(record));
  const before = readRepairTargetPayloadSnapshot(input);
  await fs.writeFile(path.join(directory, "manuscript-draft.tex"), "Renderer-only new style and timestamp");
  assert.equal(readRepairTargetPayloadSnapshot(input).payloadSha256, before.payloadSha256);
  record.paper.latex = "Full revised authorial argument.";
  await fs.writeFile(path.join(directory, "manuscript-draft.json"), JSON.stringify(record));
  assert.notEqual(readRepairTargetPayloadSnapshot(input).payloadSha256, before.payloadSha256);
});

test("declared output logical identity ignores run directory renaming and preserves exact binary changes", async (t) => {
  const { root } = await fixture(t);
  for (const run of ["run-old", "run-new"]) {
    await fs.mkdir(path.join(root, run));
    await fs.writeFile(path.join(root, run, "output.bin"), Buffer.from([0xff, 0x00, 0xc3]));
  }
  const snapshot = (run: string) => readRepairTargetPayloadSnapshot({ outputRoot: root, sessionId: "session-test", targetRoute: "program execution",
    artifactPaths: [`${run}/output.bin`], logicalArtifactPaths: { [`${run}/output.bin`]: "@execution/output.bin" } });
  const before = snapshot("run-old");
  assert.equal(snapshot("run-new").payloadSha256, before.payloadSha256);
  assert.notEqual(snapshot("run-new").artifacts[0].sourcePath, before.artifacts[0].sourcePath);
  await fs.writeFile(path.join(root, "run-new", "output.bin"), Buffer.from([0xfe, 0x00, 0xc3]));
  assert.notEqual(snapshot("run-new").payloadSha256, before.payloadSha256);
});

test("current declared helper modules participate in Code Generation hashing; unselected historical files do not", async (t) => {
  const { internal, session, current, root } = await fixture(t);
  current.targetRoute = "Code Generation";
  current.targetStage = "program_feedback_choice";
  session.workflow.programs = [{ id: "accepted-program", files: [
    { path: "top-program.py", type: "python", content: "from helper import VALUE" },
    { path: "helper.py", type: "python", content: "VALUE = 1" },
  ] }, { id: "historical-program", files: [{ path: "unused.py", type: "python", content: "unused" }] }] as never;
  session.workflow.topProgramId = "accepted-program";
  await fs.writeFile(path.join(root, "top-program.py"), "from helper import VALUE");
  await fs.writeFile(path.join(root, "helper.py"), "VALUE = 1");
  await fs.writeFile(path.join(root, "unused.py"), "old unused file");
  const before = internal.readCanonicalRepairTargetPayload(session, current);
  await fs.writeFile(path.join(root, "unused.py"), "changed unused file");
  assert.equal(internal.readCanonicalRepairTargetPayload(session, current).payloadSha256, before.payloadSha256);
  await fs.writeFile(path.join(root, "helper.py"), "VALUE = 2");
  const after = internal.readCanonicalRepairTargetPayload(session, current);
  assert.notEqual(after.payloadSha256, before.payloadSha256);
  assert.deepEqual(bindRepairReceiptPayload({ sessionId: session.id, repairId: current.repairId, packetSha256: current.packetSha256,
    targetRoute: "code generation", before, after }).changedArtifactPaths, ["helper.py"]);
});

test("storage recovers a committed v2 binding but cannot promote an orphan or cross-session binding", async (t) => {
  const { internal, session, current, target, root } = await fixture(t);
  const before = internal.readCanonicalRepairTargetPayload(session, current);
  await fs.writeFile(target, JSON.stringify({ scientificMapping: "new" }));
  const after = internal.readCanonicalRepairTargetPayload(session, current);
  const payloadBinding = bindRepairReceiptPayload({ sessionId: session.id, repairId: current.repairId,
    packetSha256: current.packetSha256, targetRoute: "data contract", before, after });
  const receipt = { ...explanation(), schemaVersion: "autophysicist-repair-receipt-v2", payloadBinding,
    repairId: current.repairId, reviewedPacketSha256: current.packetSha256,
    reviewedVerdictHashes: [], stageLabel: "Data Contract", createdAt: "accepted" } as ResearchRepairReceipt;
  const directory = path.join(root, "repairs", current.repairId);
  await fs.mkdir(directory, { recursive: true });
  const packetPath = path.join(directory, "repair-packet.json");
  const receiptPath = path.join(directory, "repair-receipt.json");
  await fs.writeFile(packetPath, JSON.stringify({ ...current, status: "receipt_recorded" }));
  await fs.writeFile(receiptPath, JSON.stringify(receipt));
  session.workflow.activeRepairPacketPath = packetPath;
  session.workflow.activeRepairReceiptPath = receiptPath;
  const storage = new StorageService() as unknown as { reconcileCanonicalRepairArtifacts(value: ResearchSession): Promise<boolean> };
  const orphan = structuredClone(session);
  await storage.reconcileCanonicalRepairArtifacts(orphan);
  assert.equal(orphan.workflow.activeRepairPacket?.status, "active");
  assert.equal(orphan.workflow.activeRepairReceipt, undefined);
  session.workflow.activeRepairPacket!.status = "receipt_recorded";
  await storage.reconcileCanonicalRepairArtifacts(session);
  assert.deepEqual(session.workflow.activeRepairReceipt?.payloadBinding, payloadBinding);
  await fs.writeFile(receiptPath, JSON.stringify({ ...receipt, payloadBinding: { ...payloadBinding, sessionId: "wrong-session" } }));
  const mismatched = structuredClone(orphan);
  await storage.reconcileCanonicalRepairArtifacts(mismatched);
  assert.equal(mismatched.workflow.activeRepairPacket?.status, "active");
  assert.equal(mismatched.workflow.activeRepairReceipt, undefined);
});
