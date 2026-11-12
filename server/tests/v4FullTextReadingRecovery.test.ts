/** Pure synthetic receipts and in-memory controller only. No live paper, provider or filesystem. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { FullTextReadingPlanError, FULL_TEXT_READING_VERSION, prepareFullTextReading, contributionFullTextRecoveryEnabled } from "../src/v4/fullTextReading.js";
import { CONTEXT_ADMISSION_BINDING } from "../src/v4/contextAdmissionPolicy.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { CONTRIBUTION_EVIDENCE_POLICY_BINDING } from "../src/v4/contributionEvidencePolicy.js";
import { rejectedDirectFullTextView } from "../src/v4/fullTextReadingRecovery.js";
import { parseWorkspaceToolRequest, workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import { checkWorkspaceFullTextReadingRoute } from "../src/v4/workspaceToolContext.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4StoreConflictError } from "../src/v4/sessionStore.js";
import { fingerprintForSession } from "../src/v4/contract.js";
import type { V4ProviderRequest, V4Session, V4Store } from "../src/v4/types.js";
import { fixture, admitted, engine, rehash, type Fixture } from "./helpers/v4FullTextResourceFixture.js";
import { researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest, providedResearchTestResult } from "./helpers/v4ResearchFixture.js";

const bindings = { forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING }, flowHardeningPolicy: { ...FLOW_HARDENING_BINDING },
  contributionEvidencePolicy: { ...CONTRIBUTION_EVIDENCE_POLICY_BINDING }, contextAdmissionPolicy: { ...CONTEXT_ADMISSION_BINDING },
  contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING } };
async function requestFixture(count = 6, textChars = 100_000, stageId: "novelty_context_check" | "evidence_synthesis" = "novelty_context_check") {
  const f = await fixture({ contributionStage: stageId, count, textChars, proactiveRouting: true });
  const scientific = researchFixtureInitialArtifacts().slice(1);
  if (stageId === "novelty_context_check") {
    f.contract.content = providedResearchTestResult(researchFixtureRequest("idea_generation", [f.source, ...scientific])).artifacts[0].content;
    rehash(f.contract);
  } else {
    const complete = [f.source, ...scientific], initialCount = complete.length;
    for (const step of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract", "data_need_check", "data_contract",
      "data_auto_acquisition", "data_intake_validation", "derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check"]) {
      const output = providedResearchTestResult(researchFixtureRequest(step, complete), { calculationRequired: false }).artifacts[0];
      complete.push(researchFixtureArtifact(output.kind, output.content, step));
    }
    f.contract.content = complete.find(item => item.kind === "research_contract_bundle")!.content; rehash(f.contract);
    scientific.push(...complete.slice(initialCount).filter(item => item.id !== f.contract.id));
  }
  f.session.artifacts.push(...scientific);
  const request: V4ProviderRequest = { ...researchFixtureRequest(stageId, f.session.artifacts), ...bindings,
    sessionId: f.session.id, kind: "artifact_access", manualProvider: fixedManualProvider("test-only-author"),
    remainingReadingBudget: { requests: 7, artifactAccess: 2 } };
  return { f, request };
}
function directArtifacts(f: Fixture) {
  const result = f.storedOutcome.retrievalResult, pending = f.storedOutcome.pending;
  const binding = workspaceToolReceiptBinding(pending, "completed");
  const root = engine("external:direct-root", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding: binding, retrievalResult: result }, pending.stageId);
  const docs = result.evidenceRecords.map((record, index) => engine(`external:direct-document-${index}`, { ...record, workspaceToolBinding: binding }, pending.stageId));
  f.session.artifacts = f.session.artifacts.filter(artifact => artifact.id !== f.root.id).concat(root, ...docs);
  return { root, docs };
}
const rejection = { stageId: "novelty_context_check", inputBytes: 584_000, attemptId: "length-rejected-attempt", receiptSha256: "d".repeat(64) };

test("NCC acquired on author: two remaining materials cannot fund two reading batches and a verdict", async () => {
  const { f, request } = await requestFixture(); admitted(f);
  assert.throws(() => prepareFullTextReading(request, 1000), error => error instanceof FullTextReadingPlanError && error.code === "call_budget");
  const before = structuredClone(request.artifacts), prepared = manualResearchProtocol.prepare(request);
  assert.equal(prepared.responseTemplate.templateKind, "descriptive_schema_not_a_scientific_answer");
  const limited = prepared.responseTemplate.fullTextLimitedJudgment as { reasonCode: string; availableNotRead: Array<{ readingStatus: string; resourceArtifactId: string }> };
  assert.equal(limited.reasonCode, "call_budget"); assert.equal(limited.availableNotRead.length, 6);
  limited.availableNotRead.forEach(item => { assert.equal(item.readingStatus, "available_not_read"); assert(prepared.readArtifactIds.includes(item.resourceArtifactId)); });
  assert(prepared.inputBytes <= 584000); assert.match(prepared.prompt, /ordinary current-stage scientific judgment/);
  assert.doesNotMatch(prepared.prompt, /OPTIONAL WORKSPACE (?:FULL-TEXT|LITERATURE) TOOL/);
  assert.equal(prepared.responseTemplate.workspaceToolCapability, undefined); assert.equal(prepared.responseTemplate.workspaceToolCapabilities, undefined);
  assert.throws(() => parseWorkspaceToolRequest(JSON.stringify({ schemaVersion: "v4-workspace-tool-request-v1", stageId: request.stageId,
    inputFingerprint: request.inputFingerprint, policyArtifactId: f.policy.id, policySha256: f.policy.sha256, tool: "arxiv_full_text", queries: f.storedOutcome.pending.queries }),
    { ...request, preparedInput: prepared }), /no matching enabled/);
  assert.deepEqual(request.artifacts, before); assert.deepEqual(request.remainingReadingBudget, { requests: 7, artifactAccess: 2 });
});

test("one affordable NCC reading batch remains a complete counted read, not a limited judgment", async () => {
  const { f, request } = await requestFixture(1); admitted(f);
  const prepared = manualResearchProtocol.prepare(request);
  assert.equal(prepared.responseTemplate.templateKind, FULL_TEXT_READING_VERSION);
  assert.equal(prepared.responseTemplate.fullTextLimitedJudgment, undefined);
});

test("Synthesis can judge unread contribution resources without replacing its frozen target or mandatory authorities", async () => {
  const { f, request } = await requestFixture(6, 100_000, "evidence_synthesis"); admitted(f);
  const before = structuredClone(request.artifacts), prepared = manualResearchProtocol.prepare(request);
  assert.equal(prepared.responseTemplate.templateKind, "descriptive_schema_not_a_scientific_answer");
  const limited = prepared.responseTemplate.fullTextLimitedJudgment as { reason: string; availableNotRead: unknown[] };
  assert.match(limited.reason, /evidence_synthesis/); assert.equal(limited.availableNotRead.length, 6);
  for (const kind of ["research_contract_bundle", "data_intake_validation", "derivation_review", "derivation_execution", "calculation_need_check"])
    assert(prepared.readArtifactIds.includes(request.artifacts.find(item => item.kind === kind)!.id));
  assert.equal(prepared.responseTemplate.workspaceToolCapability, undefined); assert.deepEqual(request.artifacts, before);
});

test("historical or invalid binding never acquires contribution recovery", async () => {
  const { f, request } = await requestFixture(); admitted(f);
  for (const key of ["forwardRuntimePolicy", "flowHardeningPolicy", "contextAdmissionPolicy", "contributionEvidencePolicy"] as const) {
    const old = { ...request }; delete old[key];
    assert.equal(contributionFullTextRecoveryEnabled(old), false);
    assert.throws(() => manualResearchProtocol.prepare(old));
    const altered = { ...request, [key]: { ...request[key]!, sha256: "0".repeat(64) } };
    assert.throws(() => manualResearchProtocol.prepare(altered));
  }
  assert.equal(contributionFullTextRecoveryEnabled({ ...request, stageId: "data_intake_validation" }), false);
});

test("damaged resource, missing authority and explicit library citation do not become capacity fallbacks", async () => {
  const { f, request } = await requestFixture(), resources = admitted(f), original = structuredClone(request.artifacts);
  resources.resources[0].sha256 = "0".repeat(64);
  assert.throws(() => manualResearchProtocol.prepare(request), /incomplete or lost its immutable binding/);
  request.artifacts = original.filter(item => item.kind !== "source_formula_ledger");
  assert.throws(() => manualResearchProtocol.prepare(request), /Complete accepted source_formula_ledger/);
  request.artifacts = structuredClone(original);
  const ledger = request.artifacts.find(item => item.kind === "source_formula_ledger")!;
  ledger.content.evidenceIds = [resources.library.id]; rehash(ledger);
  assert.throws(() => manualResearchProtocol.prepare(request), /directly requires the original full-text library/);
});

test("only a current-stage explicit length rejection permits verified direct originals to become an unread request view", async () => {
  const { f, request } = await requestFixture(); const { root, docs } = directArtifacts(f); request.artifacts = f.session.artifacts;
  assert.equal(rejectedDirectFullTextView({ ...request, contextRiskProbeUsed: true }, request.artifacts), null);
  assert.equal(rejectedDirectFullTextView({ ...request, contextRecoveryLimit: { ...rejection, stageId: "another-stage" } }, request.artifacts), null);
  request.contextRecoveryLimit = { ...rejection }; request.contextRiskProbeUsed = true;
  const before = structuredClone(request.artifacts), prepared = manualResearchProtocol.prepare(request);
  const limited = prepared.responseTemplate.fullTextLimitedJudgment as { reasonCode: string; availableNotRead: unknown[] };
  assert.equal(limited.reasonCode, "provider_context_rejection"); assert.equal(limited.availableNotRead.length, 6);
  for (const item of [root, ...docs]) assert(!prepared.readArtifactIds.includes(item.id));
  assert.equal(prepared.contextAdmission?.mode, "byte_bound_within_budget"); assert(prepared.inputBytes <= rejection.inputBytes);
  assert.equal(prepared.responseTemplate.workspaceToolCapability, undefined); assert.match(prepared.prompt, /available_not_read/);
  assert.deepEqual(request.artifacts, before);
});

test("direct recovery cannot omit a scientific reference or excuse changed completed receipt bytes", async () => {
  const { f, request } = await requestFixture(1); const { docs } = directArtifacts(f); request.artifacts = f.session.artifacts; request.contextRecoveryLimit = { ...rejection };
  const board = request.artifacts.find(item => item.kind === "idea_board")!, before = structuredClone(board);
  board.content.evidenceIds = [docs[0].id]; rehash(board);
  assert.throws(() => manualResearchProtocol.prepare(request), /requires original full-text artifact/);
  Object.assign(board, before); docs[0].sha256 = "0".repeat(64);
  assert.throws(() => manualResearchProtocol.prepare(request), /exact intact completed source receipts/);
});

class MemoryStore implements V4Store {
  readonly rootPath = "memory-only-full-text-reading-recovery";
  session: V4Session | null = null;
  async create(session: V4Session) { this.session = structuredClone(session); delete this.session.providerInputAdmissionPolicy; }
  async read(id: string) { return this.session?.id === id ? structuredClone(this.session) : null; }
  async commit(id: string, revision: number, next: V4Session) {
    if (this.session?.id !== id || this.session.revision !== revision) throw new V4StoreConflictError();
    this.session = structuredClone(next);
  }
}
async function controllerFixture(count = 6) {
  const store = new MemoryStore();
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => { throw new Error("No provider permitted."); } } });
  const created = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id, manualProvider: fixedManualProvider("test-only-author") });
  // These scenarios retain the historical byte-bounded NCC reading plan.
  delete created.providerInputAdmissionPolicy;
  const { f } = await requestFixture(count);
  const stage = { ...created.stages.novelty_context_check, status: "active" as const, requests: 1, startedAt: created.createdAt,
    calls: { ...created.stages.novelty_context_check.calls, author: 1 } };
  const session: V4Session = { ...created, ...f.session, ...bindings, revision: created.revision, createdAt: created.createdAt,
    limits: created.limits, stages: { ...created.stages, ...f.session.stages, novelty_context_check: stage }, totalRequests: 1,
    activeAttemptId: null, activeCommandKey: null, status: "ready", nextCallKind: "artifact_access" };
  f.session = session; store.session = session;
  return { controller, store, f };
}

for (const count of [1, 6]) test(`economy projection requires an actual affordable reading path for ${count} papers`, async t => {
  const { controller, f } = await controllerFixture(count); t.after(() => controller.dispose());
  f.session.artifacts = f.session.artifacts.filter(artifact => artifact.id !== f.root.id);
  f.session.pendingWorkspaceTool = f.storedOutcome.pending;
  const before = structuredClone(f.session);
  const result = checkWorkspaceFullTextReadingRoute({ session: f.session, pending: f.storedOutcome.pending,
    records: [{ requestId: "preview-root", content: f.root.content.record as Record<string, unknown> }],
    storedOutcome: f.storedOutcome, claimId: f.claimId, blobRef: f.blobRef });
  assert.equal(result, count === 1); assert.deepEqual(f.session, before);
});

test("NCC controller reserves its existing artifact-access judgment instead of terminalizing the infeasible reading plan", async t => {
  const { controller, store, f } = await controllerFixture(); t.after(() => controller.dispose()); admitted(f);
  const before = structuredClone(f.session), prepared = await controller.command(f.session.id, { requestId: "limited-current-judgment", action: "continue" });
  assert.equal(prepared.terminal, null); assert.equal(prepared.forwardCompletion, undefined);
  assert.equal(prepared.stageId, "novelty_context_check"); assert.equal(prepared.stages.novelty_context_check.status, "active");
  assert.equal(prepared.totalRequests, before.totalRequests + 1); assert.equal(prepared.stages.novelty_context_check.calls.artifact_access, 1);
  assert.equal(prepared.stages.novelty_context_check.calls.author, 1);
  assert.equal(prepared.attempts.at(-1)!.preparedInput!.responseTemplate.fullTextLimitedJudgment !== undefined, true);
  assert.equal(prepared.attempts.at(-1)!.inputFingerprint, fingerprintForSession(before));
  const frozen = structuredClone(prepared.attempts.at(-1)!.preparedInput);
  assert.deepEqual((await controller.read(f.session.id))!.attempts.at(-1)!.preparedInput, frozen);
  assert.deepEqual((await store.read(f.session.id))!.artifacts, before.artifacts);
});
