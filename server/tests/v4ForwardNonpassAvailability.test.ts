/** Isolated controller/protocol integration; no model, network, real research store or program runs. */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { stageContract } from "../src/v4/contract.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { V4StoreConflictError } from "../src/v4/sessionStore.js";
import type { V4Artifact, V4Session, V4StageResult, V4Store } from "../src/v4/types.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

class MemoryStore implements V4Store {
  readonly rootPath = "memory-only-nonpass-availability";
  private saved: V4Session | null = null;
  async create(session: V4Session) { assert.equal(this.saved, null); this.saved = structuredClone(session); }
  async read(id: string) { return this.saved?.id === id ? structuredClone(this.saved) : null; }
  async commit(id: string, revision: number, next: V4Session) {
    if (this.saved?.id !== id || this.saved.revision !== revision) throw new V4StoreConflictError();
    assert.equal(next.revision, revision + 1); this.saved = structuredClone(next);
  }
  checkpoint(edit: (state: V4Session) => void) {
    assert.ok(this.saved); const copy = structuredClone(this.saved); edit(copy); copy.revision++;
    this.saved = copy; return structuredClone(copy);
  }
}

function upstream(): V4Artifact[] {
  const artifacts = researchFixtureInitialArtifacts().slice(1);
  for (const stage of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stage === "data_intake_validation") break;
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    const content = result.artifacts[0].content;
    if (stage === "research_target_contract") {
      const novelty = content.targetNovelty as Record<string, unknown>;
      novelty.status = "provisional"; novelty.unresolvedIssues = ["Required comparison is not yet validated."];
      const cec = content.claimEvidenceContract as { dependencies: Array<Record<string, unknown>> };
      for (const dependency of cec.dependencies.filter(item => ["N1", "M1"].includes(String(item.id)))) {
        dependency.status = "unresolved"; dependency.evidenceIds = [];
      }
    }
    if (stage === "data_need_check") {
      content.status = "data_required";
      content.inputs = [
        { id: "D1", obligationIds: ["R1"], purpose: "theory", description: "Exact supplied synthetic theory text.", requirement: "central", availability: "supplied", evidenceIds: ["external:method"] },
        { id: "D2", obligationIds: ["R2"], purpose: "comparison", description: "Separate missing comparison, not an algebra prerequisite.", requirement: "central", availability: "unresolved", evidenceIds: [] },
      ];
      content.obligationCoverage = [
        { obligationId: "R1", disposition: "input", inputIds: ["D1"], evidenceIds: ["external:method"], reason: "Supplied synthetic source." },
        { obligationId: "R2", disposition: "input", inputIds: ["D2"], evidenceIds: [], reason: "Missing comparison remains unresolved." },
        { obligationId: "R3", disposition: "future_computation", inputIds: [], evidenceIds: [], reason: "No computation has run." },
      ];
    }
    if (stage === "data_contract") content.requirements = ["D1", "D2"].map(dataNeedId => ({
      dataNeedId, sourceIdentity: dataNeedId === "D1" ? "synthetic-method-v1" : "missing-comparison-v1", requiredAccess: "full_text",
      quantities: ["Exact text"], unitsAndNormalization: "Original symbolic conventions.", uncertaintyRequirement: "Disclose missing evidence.",
      domainCoverage: "Declared toy model only.", independenceRequirement: "No empirical fit or holdout.", disjointFromDataNeedIds: [],
      acceptanceChecks: ["Actual exact complete text."], fallbackBoundary: "Comparison missing: no novelty acceptance; unaffected source-only algebra remains available.",
    }));
    if (stage === "data_auto_acquisition") content.acquisitions = [
      { dataNeedId: "D1", status: "supplied", evidenceArtifactIds: ["external:method"], sourceIdentity: "synthetic-method-v1", accessLevel: "full_text", limitations: ["Synthetic fixture."], provenance: "Supplied fixture text." },
      { dataNeedId: "D2", status: "unavailable", evidenceArtifactIds: [], sourceIdentity: "missing-comparison-v1", accessLevel: "none", limitations: ["No comparison was obtained."], provenance: "No acquisition claimed." },
    ];
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, content, stage));
  }
  return artifacts;
}

async function fixture(t: TestContext, bound = true) {
  const store = new MemoryStore();
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], now: () => 1_000_000,
    provider: { mode: "simulation", async complete() { assert.fail("No model or network is allowed."); } } });
  t.after(() => controller.dispose());
  const initial = await controller.create({ seed: { description: "Synthetic nonpass routing test, not research evidence." },
    stageProtocolId: manualResearchProtocol.id, manualProvider: { modelId: "offline-nonpass", contextTokens: 1_000_000, maxOutputTokens: 4_000, safetyTokens: 100 },
    limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  store.checkpoint(state => {
    if (!bound) delete state.forwardRuntimePolicy;
    state.stageId = "data_intake_validation";
    state.artifacts.push(...upstream());
    for (const artifact of state.artifacts.filter(item => item.author !== "user_seed" && item.kind !== "external_evidence")) {
      assert.ok(stageContract(artifact.stageId).requiredArtifactKinds.includes(artifact.kind));
      state.stages[artifact.stageId].status = "accepted";
      state.stages[artifact.stageId].acceptedArtifactIds.push(artifact.id);
    }
  });
  const pending = await controller.command(initial.id, { action: "continue", requestId: "prepare-real-intake-protocol" });
  assert.equal(pending.stageId, "data_intake_validation"); assert.ok(pending.activeAttemptId);
  const attempt = pending.attempts.find(item => item.id === pending.activeAttemptId)!;
  const request = { ...researchFixtureRequest(pending.stageId, pending.artifacts), preparedInput: attempt.preparedInput,
    subject: attempt.subject, inputFingerprint: attempt.inputFingerprint };
  const result = providedResearchTestResult(request);
  result.disposition = "close_evidence_insufficient";
  result.decision.summary = "Comparison validation remains blocked; usable source theory is preserved for unaffected algebra.";
  result.decision.reviewStatus = "complete";
  result.decision.remainingClaims = "insufficient"; result.decision.remainingContribution = "insufficient";
  result.decision.blockingIssues = ["D2 comparison validation failed; novelty remains unresolved."];
  result.decision.unresolvedIssues = [...result.decision.blockingIssues];
  Object.assign(result.artifacts[0].content, { status: "blocked", validations: [
    { dataNeedId: "D1", status: "usable", evidenceArtifactIds: ["external:method"],
      checks: [{ id: "source-check", subjectId: "D1", status: "passed", method: "Read complete supplied synthetic theory.", finding: "Exact toy text is supplied.", evidenceIds: ["external:method"] }],
      unitsAndNormalization: "Unchanged symbolic convention.", uncertaintyAssessment: "Conditional toy assumption.", independenceAssessment: "No fit or holdout.", independenceStatus: "not_applicable", usableSelectors: ["/text"], reason: "Source-only algebra can inspect supplied text." },
    { dataNeedId: "D2", status: "unresolved", evidenceArtifactIds: [],
      checks: [{ id: "comparison-check", subjectId: "D2", status: "failed", method: "Inspect actual supplied evidence.", finding: "Required comparison text is absent.", evidenceIds: [] }],
      unitsAndNormalization: "Not validated.", uncertaintyAssessment: "Unavailable comparison.", independenceAssessment: "Not determined.", independenceStatus: "unresolved", usableSelectors: [], reason: "No novelty support is inferred." },
  ] });
  const submit = (answer: V4StageResult = result) => controller.submitManual(initial.id, {
    requestId: `answer-${attempt.id}`, attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
    promptSha256: attempt.preparedInput!.promptSha256, response: JSON.stringify(answer),
  });
  return { store, controller, pending, result, submit };
}

test("the real blocked-intake prompt declares the envelope pairing before the first answer, preserving one-call forward downgrade", async t => {
  const f = await fixture(t);
  const prepared = f.pending.attempts.find(x => x.id === f.pending.activeAttemptId)!.preparedInput!;
  assert.match(prepared.prompt, /NONPASS ENVELOPE GUIDE/);
  assert.match(prepared.prompt, /content.status=blocked.*disposition=close_evidence_insufficient/);
  assert.match(prepared.prompt, /decision.reviewStatus=complete/);
  assert.match(prepared.prompt, /not a task-terminal command before Final Report/);
  assert.match(prepared.prompt, /Never change scientific content to make an envelope pass/);
  const before = structuredClone(f.pending.artifacts), authored = structuredClone(f.result.artifacts);
  const state = await f.submit();
  assert.equal(state.totalRequests, 1);
  assert.equal(state.stages.data_intake_validation.calls.format_repair, 0);
  assert.equal(state.stages.data_intake_validation.status, "failed");
  assert.equal(state.terminal, null);
  for (const artifact of before) assert.deepEqual(state.artifacts.find(x => x.id === artifact.id), artifact);
  const saved = state.artifacts.find(x => x.kind === "data_intake_validation")!;
  assert.deepEqual(saved.content, authored[0].content);
  const next = await f.controller.advanceDegradedCheckpoint(state.id);
  assert.equal(next.stageId, "derivation_plan");
  assert.equal(next.totalRequests, 1);
});

test("validated authored nonpass intake stays failed while its exact output permits a real Derivation Plan request", async t => {
  const f = await fixture(t), state = await f.submit();
  const intake = state.artifacts.find(item => item.kind === "data_intake_validation")!;
  assert.ok(intake); assert.equal(intake.content.status, "blocked");
  assert.equal(state.stages.data_intake_validation.status, "failed");
  assert.deepEqual(state.stages.data_intake_validation.acceptedArtifactIds, [intake.id]);
  assert.equal(state.forwardCompletion?.outcome, "evidence_insufficient"); assert.equal(state.terminal, null);
  assert.equal(state.attempts.at(-1)!.status, "accepted", "Validated response acceptance is not a scientific pass.");
  const frozen = structuredClone(state.artifacts), intakeState = structuredClone(state.stages.data_intake_validation);
  const available = await f.controller.advanceDegradedCheckpoint(state.id);
  assert.equal(available.stageId, "derivation_plan"); assert.equal(available.totalRequests, 1);
  const next = await f.controller.command(state.id, { action: "continue", requestId: "source-only-plan" });
  assert.equal(next.stageId, "derivation_plan"); assert.equal(next.totalRequests, 2); assert.ok(next.activeAttemptId);
  assert.deepEqual(next.stages.data_intake_validation, intakeState);
  assert.deepEqual(next.artifacts, frozen);
  const prepared = next.attempts.find(item => item.id === next.activeAttemptId)!.preparedInput!;
  assert.ok(prepared.readArtifactIds.includes(intake.id));
  const authorities = readResearchPromptSection(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
  assert.deepEqual(authorities.find(item => item.id === intake.id), intake, "Complete adverse and usable findings must both reach the real prompt.");
  const downgrade = state.artifacts.find(item => item.kind === "workflow_downgrade")!;
  assert.ok(prepared.readArtifactIds.includes(downgrade.id));
  assert.deepEqual(authorities.find(item => item.id === downgrade.id), downgrade, "The complete bound failure receipt is not merely an unread inventory row.");
  assert.equal(next.stages.derivation_plan.calls.author, 1); assert.equal(next.terminal, null);
});

test("diagnostic-only closure does not fabricate an intake prerequisite", async t => {
  const f = await fixture(t), diagnostic = structuredClone(f.result); diagnostic.artifacts = [];
  const state = await f.submit(diagnostic);
  assert.deepEqual(state.stages.data_intake_validation.acceptedArtifactIds, []);
  assert.ok(state.artifacts.some(item => item.kind === "workflow_downgrade"));
  const next = await f.controller.advanceDegradedCheckpoint(state.id);
  assert.equal(next.stages.derivation_plan.status, "not_executed"); assert.equal(next.stages.derivation_plan.requests, 0);
  assert.match(next.stages.derivation_plan.reason!, /data_intake_validation/);
});

for (const defect of ["missing", "unrecorded", "changed-content", "wrong-origin", "wrong-id", "unexecuted-origin"] as const) {
  test(`a ${defect} intake artifact cannot satisfy availability`, async t => {
    const f = await fixture(t), state = await f.submit();
    f.store.checkpoint(current => {
      const artifact = current.artifacts.find(item => item.kind === "data_intake_validation")!;
      if (defect === "missing") current.artifacts = current.artifacts.filter(item => item !== artifact);
      if (defect === "unrecorded") current.stages.data_intake_validation.acceptedArtifactIds = [];
      if (defect === "changed-content") artifact.content.status = "usable";
      if (defect === "wrong-origin") {
        artifact.stageId = "data_auto_acquisition"; artifact.id = `${artifact.stageId}:${artifact.kind}`;
        current.stages.data_auto_acquisition.acceptedArtifactIds.push(artifact.id);
      }
      if (defect === "wrong-id") {
        artifact.id = "invented:unrecorded-intake"; current.stages.data_intake_validation.acceptedArtifactIds = [artifact.id];
      }
      if (defect === "unexecuted-origin") current.stages.data_intake_validation.status = "not_executed";
    });
    const next = await f.controller.advanceDegradedCheckpoint(state.id);
    assert.equal(next.stages.derivation_plan.status, "not_executed"); assert.equal(next.stages.derivation_plan.requests, 0);
    assert.match(next.stages.derivation_plan.reason!, /data_intake_validation/); assert.equal(next.totalRequests, 1);
  });
}

test("an unbound historical task retains terminal closure and is never adopted by this routing change", async t => {
  const f = await fixture(t, false);
  const ended = await f.submit();
  assert.equal(ended.status, "terminal"); assert.equal(ended.terminal?.kind, "evidence_insufficient");
  assert.equal(ended.forwardCompletion, undefined); assert.equal(ended.stageId, "data_intake_validation");
  assert.deepEqual(await f.controller.advanceDegradedCheckpoint(ended.id), ended);
});
