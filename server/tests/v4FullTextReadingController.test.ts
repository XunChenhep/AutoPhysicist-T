/** Synthetic controller/storage integration only: no live HTTP, model calls, or research task writes. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { fingerprintForSession, stageContract, V4_STAGE_IDS } from "../src/v4/contract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { finalArtifact } from "../src/v4/forwardCompletion.js";
import { remainingTaskRequests } from "../src/v4/forwardRuntimePolicy.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { FULL_TEXT_READING_KIND, FULL_TEXT_READING_VERSION, FULL_TEXT_READING_VERSION_V2, validatedReadingNotes, usableFullTextReadingNotes } from "../src/v4/fullTextReading.js";
import { dataReadingProgress } from "../src/v4/dataReadingProgress.js";
import { validatedFullTextResources } from "../src/v4/fullTextResources.js";
import { validateResearchStageContent } from "../src/v4/scientificValidation.js";
import type { V4ProviderRequest, V4Session, V4StageResult } from "../src/v4/types.js";
import { fixture as resourceFixture, admitted, rehash, rec, engine, hash, type Fixture as ResourceFixture } from "./helpers/v4FullTextResourceFixture.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

const common = { summary: "Synthetic full-text reading controller fixture only.", limitations: ["No real scientific or journal claim."], scopeChanges: [] };
const hashText = (text: string) => createHash("sha256").update(text).digest("hex");

function requestFor(session: V4Session): V4ProviderRequest {
  const attempt = session.attempts.find(item => item.id === session.activeAttemptId);
  assert(attempt?.preparedInput, JSON.stringify({ stage: session.stageId, status: session.status, reason: session.stages[session.stageId].reason, terminal: session.terminal, issues: session.repairIssues }));
  return { stageProtocolId: session.stageProtocolId, sessionId: session.id, attemptId: attempt.id, stageId: session.stageId, kind: attempt.kind,
    modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject, artifacts: session.artifacts,
    requiredArtifactKinds: stageContract(session.stageId).requiredArtifactKinds, repairIssues: session.repairIssues,
    signal: new AbortController().signal, preparedInput: attempt.preparedInput, manualProvider: session.manualProvider };
}

function submission(session: V4Session, response: unknown) {
  const request = requestFor(session);
  return { requestId: `reading-answer:${request.attemptId}`, attemptId: request.attemptId, inputFingerprint: request.inputFingerprint,
    promptSha256: request.preparedInput!.promptSha256, response: typeof response === "string" ? response : JSON.stringify(response) };
}

function readingAnswer(session: V4Session) {
  const request = requestFor(session), template = request.preparedInput!.responseTemplate;
  assert.equal(template.templateKind, FULL_TEXT_READING_VERSION);
  const envelope = structuredClone(template.envelope) as { schemaVersion: string; batchId: string; inputFingerprint: string; notes: Array<Record<string, unknown>> };
  const resources = validatedFullTextResources(session.artifacts);
  for (const note of envelope.notes) {
    const resource = resources.find(item => item.artifact.id === note.resourceArtifactId)!;
    const file = resource.files.find(item => item.fileName === "main.tex")!;
    const start = file.text.indexOf("Synthetic"); assert(start >= 0);
    Object.assign(note, { status: "read_with_limitations", comparison: "Synthetic equation fixture, not a real prior-work comparison.",
      unitsAndConventions: "The fixture declares no empirical normalization or data.", limitations: ["No journal-level conclusion follows from this synthetic test."],
      evidenceQuotes: [{ fileName: file.fileName, start, end: start + "Synthetic".length, text: "Synthetic" }] });
  }
  return envelope;
}

function intakeAnswer(session: V4Session): V4StageResult {
  const request = requestFor(session), result = providedResearchTestResult(request);
  const notes = validatedReadingNotes(session.artifacts);
  result.artifacts[0].content = { ...common, status: "usable", validations: validatedFullTextResources(session.artifacts).map(resource => {
    const reading = notes.find(item => item.resource.artifact.id === resource.artifact.id)!;
    const dataNeedId = resource.record.resourceBinding.dataNeedIds[0];
    const evidenceArtifactIds = [resource.artifact.id, reading.artifact.id];
    return { dataNeedId, status: "usable", evidenceArtifactIds,
      checks: [{ id: `check-${dataNeedId}`, subjectId: dataNeedId, status: "passed", method: "Compare complete synthetic source-file coverage and literal excerpt bindings.",
        finding: "Synthetic source and exact quote are present; no empirical support or novelty is inferred.", evidenceIds: evidenceArtifactIds }],
      unitsAndNormalization: "Synthetic symbolic notation only.", uncertaintyAssessment: "No empirical uncertainties are provided or inferred.",
      independenceAssessment: "Comparison-only input, not fit or holdout data.", independenceStatus: "not_applicable", usableSelectors: ["/notes/0/evidenceQuotes"],
      reason: "Synthetic comparison input only, under its explicit limitations." };
  }) };
  result.decision.readArtifactIds = request.preparedInput!.readArtifactIds;
  return result;
}

function limitedReadingFailureAnswer(session: V4Session): Record<string, unknown> {
  const template = structuredClone(requestFor(session).preparedInput!.responseTemplate);
  assert.equal(template.disposition, "finish_limited_report");
  const resources = validatedFullTextResources(session.artifacts), notes = validatedReadingNotes(session.artifacts);
  const unread = resources.filter(resource => !notes.some(note => note.resource.artifact.id === resource.artifact.id));
  const artifact = (template.artifacts as Array<{ content: Record<string, unknown> }>)[0];
  artifact.content.sections = {
    originalRequest: "The original task is an isolated controller fixture for complete source reading; no real scientific finding is claimed.",
    actualTarget: `The unchanged frozen contract remains identified by ${session.artifacts.find(item => item.kind === "research_contract_bundle")!.id}; failed Intake does not revise or validate its scientific claims.`,
    completedWork: `${notes.length} complete source-reading notes were durably recorded. Source-resource identities and the actual failed Intake attempt ledger remain available.`,
    unexecutedWork: "Intake was not accepted. Dependent derivation, computation and manuscript stages were not executed and have no fabricated pass.",
    evidenceAssessment: `Unread complete sources: ${unread.map(item => item.artifact.id).join(", ")}. These original source identities are not a claim that their scientific content was read or verified.`,
    failuresAndUncertainty: "The original bounded reading or repair allowance was exhausted. Every bound downgrade issue remains listed below; no negative scientific result or journal readiness follows.",
    nextSteps: "Inspect the unchanged source bytes, existing notes and original budget failure before separately authorizing future work. No extra reading or research is authorized here.",
  };
  (template.decision as Record<string, unknown>).summary = "Limited report explicitly preserves incomplete reading coverage and the failed Intake boundary.";
  return template;
}

async function fixture(t: TestContext, usedArtifactAccess = 0, taskRequests: number = MANUAL_RESEARCH_LIMITS.taskRequests, completionTracking = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-reading-controller-test-"));
  const store = new CompactSessionStore({ store: new V4SessionStore(path.join(root, "sessions")), blobs: new V4BlobStore({ rootPath: path.join(root, "blobs") }) });
  // Preserve the historical byte-bounded whole-paper batching contract under test.
  const create = store.create.bind(store);
  store.create = async session => { const historical = structuredClone(session); if (!completionTracking) { delete historical.providerInputAdmissionPolicy; delete historical.dataSupplyPolicy; } await create(historical); };
  const controllers: V4Controller[] = []; let sends = 0;
  const restart = () => { const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => {
    sends++; throw new Error("No scientific provider dispatch is allowed in synthetic manual controller tests.");
  } } }); controllers.push(controller); return controller; };
  const controller = restart();
  t.after(async () => { controllers.forEach(item => item.dispose()); assert.equal(sends, 0);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-reading-controller-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  const created = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    manualProvider: fixedManualProvider("test-only-reading-author"), limits: { ...MANUAL_RESEARCH_LIMITS, taskRequests } });
  if (!completionTracking) { delete created.providerInputAdmissionPolicy; delete created.dataSupplyPolicy; }
  const resource = await resourceFixture({ count: 2, textChars: 340_000 });
  resource.session.id = created.id;
  rec(rec(resource.root.content.record).unadmittedRetrieval).receiptDownloadUrl = `/api/v4/workspace/projects/${created.id}/retrieval-receipts/${resource.claimId}`;
  rehash(resource.root);
  const artifacts = [resource.source, ...researchFixtureInitialArtifacts().slice(1)];
  for (const stageId of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]) {
    const response = providedResearchTestResult(researchFixtureRequest(stageId, artifacts)), artifact = response.artifacts[0];
    artifacts.push(researchFixtureArtifact(artifact.kind, artifact.content, stageId));
  }
  const requirements = (resource.contract.content.requirements as Array<Record<string, unknown>>).map(item => ({ ...item,
    quantities: ["Symbolic source relation"], unitsAndNormalization: "Synthetic notation only.", uncertaintyRequirement: "No empirical uncertainties.",
    domainCoverage: "Complete synthetic source files.", independenceRequirement: "Comparison only, not fit or holdout.", disjointFromDataNeedIds: [],
    acceptanceChecks: ["Read every exact bound source file and inspect a literal quote."], fallbackBoundary: "Unavailable source stays unusable." }));
  resource.contract.content = { ...common, requirements }; rehash(resource.contract);
  const recovered = admitted(resource);
  const need = researchFixtureArtifact("data_need_check", { ...common, status: "data_required",
    inputs: requirements.map(item => ({ id: item.dataNeedId, obligationIds: ["R1"], purpose: "comparison", description: "Synthetic full-text comparison input.", requirement: "central", availability: "to_acquire", evidenceIds: [] })),
    obligationCoverage: [{ obligationId: "R1", disposition: "input", inputIds: ["D1", "D2"], evidenceIds: [], reason: "Synthetic source comparison." },
      { obligationId: "R2", disposition: "future_derivation", inputIds: [], evidenceIds: [], reason: "Future toy derivation." },
      { obligationId: "R3", disposition: "future_computation", inputIds: [], evidenceIds: [], reason: "Future toy computation." }] });
  const acquisition = researchFixtureArtifact("data_auto_acquisition", { ...common, acquisitions: requirements.map((item, index) => ({ dataNeedId: item.dataNeedId,
    status: "supplied", evidenceArtifactIds: [recovered.resources[index].id], sourceIdentity: item.sourceIdentity, accessLevel: "full_text",
    reason: "Available immutable source descriptor only; no API reading has occurred." })) });
  artifacts.push(need, resource.contract, resource.policy, resource.root, recovered.library, ...recovered.resources, acquisition);
  artifacts.forEach(rehash);
  const state = { ...created, revision: created.revision + 1, artifacts, stageId: "data_intake_validation", status: "ready" as const };
  for (const stageId of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf(state.stageId))) {
    state.stages[stageId].status = "accepted";
    state.stages[stageId].acceptedArtifactIds = artifacts.filter(item => item.stageId === stageId && item.kind !== "external_evidence").map(item => item.id);
  }
  state.stages.data_intake_validation.status = "active";
  state.stages.data_intake_validation.calls.artifact_access = usedArtifactAccess;
  state.stages.data_intake_validation.requests = usedArtifactAccess;
  state.totalRequests = usedArtifactAccess;
  await store.commit(state.id, created.revision, state);
  assert.equal(validatedFullTextResources(state.artifacts).length, 2);
  const context = { artifacts: state.artifacts, readArtifactIds: state.artifacts.filter(item => item.id !== recovered.library.id).map(item => item.id) };
  for (const artifact of [need, resource.contract, acquisition]) assert.deepEqual(validateResearchStageContent(artifact.stageId, artifact.content, context), [], artifact.stageId);
  return { controller, restart, store, state, id: state.id, root, sends: () => sends };
}

test("full-text controller: two counted whole-paper batches remain active; only the third normal Intake verdict advances", async t => {
  const f = await fixture(t), deadline = f.state.deadlineAt, originalArtifacts = structuredClone(f.state.artifacts);
  let state = await f.controller.command(f.id, { requestId: "reading-batch-1", action: "continue" });
  assert.equal(state.totalRequests, 1); assert.equal(state.stages.data_intake_validation.calls.author, 1);
  assert.equal(readingAnswer(state).notes.length, 1, "Both complete sources cannot fit in one request.");
  const firstInput = submission(state, readingAnswer(state)), prepared = requestFor(state).preparedInput;
  const restartedBeforeReply = f.restart();
  assert.deepEqual(requestFor((await restartedBeforeReply.read(f.id))!).preparedInput, prepared);
  state = await restartedBeforeReply.submitManual(f.id, firstInput);
  assert.equal(state.attempts.at(-1)!.status, "reading_recorded");
  assert.equal(state.stageId, "data_intake_validation"); assert.equal(state.stages.data_intake_validation.status, "active");
  assert.deepEqual(state.stages.data_intake_validation.acceptedArtifactIds, []);
  assert.equal(state.nextCallKind, "artifact_access"); assert.equal(state.activeAttemptId, null);
  assert.deepEqual(await restartedBeforeReply.submitManual(f.id, firstInput), state, "Identical response replay does not duplicate a note or count.");
  state = await restartedBeforeReply.command(f.id, { requestId: "pause-after-reading", action: "pause" });
  const paused = structuredClone(state), restartedAfterReading = f.restart();
  assert.deepEqual(await restartedAfterReading.read(f.id), paused);
  state = await restartedAfterReading.command(f.id, { requestId: "reading-batch-2", action: "continue" });
  assert.equal(state.totalRequests, 2); assert.equal(state.stages.data_intake_validation.calls.artifact_access, 1);
  const secondAnswer = readingAnswer(state);
  assert.notEqual(secondAnswer.notes[0].resourceArtifactId, (JSON.parse(firstInput.response) as ReturnType<typeof readingAnswer>).notes[0].resourceArtifactId);
  state = await restartedAfterReading.submitManual(f.id, submission(state, secondAnswer));
  assert.equal(state.stageId, "data_intake_validation"); assert.equal(state.stages.data_intake_validation.status, "active");
  assert.equal(state.artifacts.filter(item => item.kind === FULL_TEXT_READING_KIND).length, 2);
  assert.equal(validatedReadingNotes(state.artifacts).length, 2); assert.equal(state.totalRequests, 2);
  assert.deepEqual(state.artifacts.slice(0, originalArtifacts.length), originalArtifacts, "Original frozen authorities and exact source bytes are unchanged.");
  state = await restartedAfterReading.command(f.id, { requestId: "final-intake-verdict", action: "continue" });
  assert.notEqual(requestFor(state).preparedInput!.responseTemplate.templateKind, FULL_TEXT_READING_VERSION);
  assert.equal(state.totalRequests, 3); assert.equal(state.stages.data_intake_validation.calls.artifact_access, 2);
  state = await restartedAfterReading.submitManual(f.id, submission(state, intakeAnswer(state)));
  assert.equal(state.stages.data_intake_validation.status, "accepted", state.repairIssues.join("; "));
  assert.equal(state.stageId, "derivation_plan"); assert.equal(state.attempts.at(-1)!.status, "accepted");
  assert.equal(state.deadlineAt, deadline); assert.deepEqual(state.limits, MANUAL_RESEARCH_LIMITS);
  assert.equal(state.stages.data_intake_validation.calls.scientific_repair, 0); assert.equal(state.stages.data_intake_validation.calls.format_repair, 0);
  assert.equal(f.sends(), 0);
});

test("full-text controller: malformed reading is only a bounded format repair, never Intake acceptance", async t => {
  const f = await fixture(t);
  let state = await f.controller.command(f.id, { requestId: "malformed-reading-author", action: "continue" });
  const answer = readingAnswer(state); answer.notes[0].coverage = [];
  state = await f.controller.submitManual(f.id, submission(state, answer));
  assert.equal(state.stageId, "data_intake_validation"); assert.equal(state.attempts.at(-1)!.status, "rejected");
  assert.equal(state.nextCallKind, "format_repair"); assert.equal(state.totalRequests, 1);
  assert.equal(state.artifacts.filter(item => item.kind === FULL_TEXT_READING_KIND).length, 0);
  assert.deepEqual(state.stages.data_intake_validation.acceptedArtifactIds, []);
  state = await f.controller.command(f.id, { requestId: "repair-reading-coverage", action: "continue" });
  assert.equal(state.totalRequests, 2); assert.equal(state.stages.data_intake_validation.calls.format_repair, 1);
  state = await f.controller.submitManual(f.id, submission(state, readingAnswer(state)));
  assert.equal(state.attempts.at(-1)!.status, "reading_recorded"); assert.equal(state.nextCallKind, "artifact_access");
  assert.equal(state.stages.data_intake_validation.status, "active"); assert.equal(validatedReadingNotes(state.artifacts).length, 1);
  assert.equal(state.stages.data_intake_validation.calls.author, 1); assert.equal(state.stages.data_intake_validation.calls.scientific_repair, 0);
});

test("full-text controller: insufficient original continuation budget records unread sources before reservation and advances to factual Final Report", async t => {
  const f = await fixture(t, 1), before = structuredClone(f.state);
  let state = await f.controller.command(f.id, { requestId: "cannot-afford-complete-reading", action: "continue" });
  assert.equal(state.status, "ready"); assert.equal(state.terminal, null);
  assert.equal(state.stageId, "derivation_plan"); assert.equal(state.stages.data_intake_validation.status, "failed");
  assert.match(state.stages.data_intake_validation.reason!, /remaining original call allowance/);
  assert.equal(state.totalRequests, before.totalRequests); assert.deepEqual(state.attempts, before.attempts);
  assert.equal(state.stages.data_intake_validation.calls.author, 0); assert.equal(state.activeAttemptId, null);
  assert.deepEqual(state.stages.data_intake_validation.acceptedArtifactIds, []);
  assert.equal(validatedReadingNotes(state.artifacts).length, 0, "Neither source was read; quota exhaustion cannot manufacture a note.");
  assert.deepEqual(state.artifacts.slice(0, before.artifacts.length), before.artifacts); assert.equal(state.deadlineAt, before.deadlineAt);
  assert.equal(state.forwardCompletion?.outcome, "technical_stop");
  assert.match(state.forwardCompletion!.issues[0].reason, /Complete source reading.*remaining original call allowance/);
  const restarted = f.restart(); assert.deepEqual(await restarted.read(f.id), state);
  state = await restarted.command(f.id, { requestId: "finish-with-unread-sources", action: "auto" });
  assert.equal(state.stageId, "final_report"); assert.equal(state.terminal, null);
  assert.equal(state.totalRequests, before.totalRequests + 1); assert.equal(state.stages.final_report.calls.author, 1);
  state = await restarted.submitManual(f.id, submission(state, limitedReadingFailureAnswer(state)));
  assert.equal(state.terminal?.kind, "technical_stop"); assert.equal(state.stages.final_report.status, "accepted");
  assert.equal(state.totalRequests, before.totalRequests + 1);
  assert.equal(finalArtifact(state)?.author, "externally_supplied");
  assert.equal(finalArtifact(state)?.content.scientificAcceptance, false);
  assert.match(state.terminal!.reportText, /remaining original call allowance/);
  assert.match(state.terminal!.reportText, /Unread complete sources:/);
  for (const resource of validatedFullTextResources(state.artifacts)) assert.ok(state.terminal!.reportText.includes(resource.artifact.id));
  assert.equal(validatedReadingNotes(state.artifacts).length, 0);
  assert.equal(state.stages.derivation_plan.status, "not_executed");
  assert.equal(state.stages.program_execution.status, "not_executed");
  assert.deepEqual(state.stages.data_intake_validation.calls, before.stages.data_intake_validation.calls);
  assert.deepEqual(state.artifacts.slice(0, before.artifacts.length), before.artifacts);
  assert.equal(state.deadlineAt, before.deadlineAt); assert.equal(f.sends(), 0);
  assert.deepEqual(await restarted.command(f.id, { requestId: "cannot-renew-after-final", action: "continue" }), state);
});

test("full-text controller: a normal stage-result cannot bypass either outstanding source-reading batch", async t => {
  const f = await fixture(t);
  let state = await f.controller.command(f.id, { requestId: "cannot-skip-first-reading", action: "continue" });
  const premature = providedResearchTestResult(requestFor(state));
  state = await f.controller.submitManual(f.id, submission(state, premature));
  assert.equal(state.nextCallKind, "format_repair"); assert.equal(state.attempts.at(-1)!.status, "rejected");
  assert.equal(state.stages.data_intake_validation.status, "active");
  assert.deepEqual(state.stages.data_intake_validation.acceptedArtifactIds, []);
  assert.equal(state.artifacts.filter(item => item.kind === FULL_TEXT_READING_KIND).length, 0);
  assert.match(state.repairIssues.join(" "), /Full-text reading response must exactly bind/);
  state = await f.controller.command(f.id, { requestId: "read-first-after-bypass-rejected", action: "continue" });
  state = await f.controller.submitManual(f.id, submission(state, readingAnswer(state)));
  assert.equal(validatedReadingNotes(state.artifacts).length, 1);
  state = await f.controller.command(f.id, { requestId: "cannot-skip-second-reading", action: "continue" });
  state = await f.controller.submitManual(f.id, submission(state, providedResearchTestResult(requestFor(state))));
  assert.equal(state.attempts.at(-1)!.status, "rejected");
  assert.equal(state.stages.data_intake_validation.status, "failed");
  assert.deepEqual(state.stages.data_intake_validation.acceptedArtifactIds, []);
  assert.equal(validatedReadingNotes(state.artifacts).length, 1);
  assert.equal(state.terminal, null, "Format exhaustion degrades forward but cannot close before Final Report.");
  assert.equal(state.forwardCompletion?.outcome, "technical_stop");
  assert.equal(state.stageId, "derivation_plan");
  assert.equal(state.stages.data_intake_validation.calls.format_repair, 1, "The sole original format repair was already used, not silently renewed.");
  assert.equal(state.totalRequests, 3); assert.equal(state.stages.data_intake_validation.calls.scientific_repair, 0);
  const originalNotes = structuredClone(validatedReadingNotes(state.artifacts).map(item => item.artifact));
  state = await f.controller.command(f.id, { requestId: "finish-rejected-incomplete-reading", action: "auto" });
  assert.equal(state.stageId, "final_report"); assert.equal(state.terminal, null); assert.equal(state.totalRequests, 4);
  state = await f.controller.submitManual(f.id, submission(state, limitedReadingFailureAnswer(state)));
  assert.equal(state.terminal?.kind, "technical_stop");
  assert.equal(state.stages.final_report.status, "accepted"); assert.equal(finalArtifact(state)?.author, "externally_supplied");
  assert.equal(finalArtifact(state)?.content.scientificAcceptance, false);
  assert.equal(state.totalRequests, 4); assert.equal(state.stages.data_intake_validation.requests, 3);
  assert.deepEqual(validatedReadingNotes(state.artifacts).map(item => item.artifact), originalNotes);
  assert.equal(validatedFullTextResources(state.artifacts).length - validatedReadingNotes(state.artifacts).length, 1,
    "The second complete source remains unread; a final report does not retroactively complete its reading batch.");
  assert.deepEqual(state.stages.data_intake_validation.acceptedArtifactIds, []);
  assert.equal(state.stages.derivation_plan.status, "not_executed");
  assert.equal(state.stages.program_execution.status, "not_executed");
});

test("full-text controller: complete source reading and Intake must fit without spending the exclusive Final Report slot", async t => {
  const insufficient = await fixture(t, 0, 3);
  assert.equal(remainingTaskRequests(insufficient.state), 2);
  const rejected = await insufficient.controller.command(insufficient.id, { action: "continue", requestId: "report-slot-is-not-reading-capacity" });
  assert.equal(rejected.totalRequests, 0); assert.equal(rejected.attempts.length, 0);
  assert.equal(rejected.stages.data_intake_validation.status, "failed"); assert.equal(rejected.terminal, null);
  assert.match(rejected.stages.data_intake_validation.reason!, /remaining original call allowance/);
  assert.equal(validatedReadingNotes(rejected.artifacts).length, 0);
  assert.deepEqual(rejected.stages.data_intake_validation.acceptedArtifactIds, []);

  const sufficient = await fixture(t, 0, 4);
  let state = await sufficient.controller.command(sufficient.id, { action: "continue", requestId: "four-total-read-first" });
  for (let index = 0; index < 2; index++) {
    state = await sufficient.controller.submitManual(state.id, submission(state, readingAnswer(state)));
    assert.equal(validatedReadingNotes(state.artifacts).length, index + 1);
    state = await sufficient.controller.command(state.id, { action: "continue", requestId: `four-total-next-${index}` });
  }
  assert.equal(state.totalRequests, 3); assert.equal(state.stageId, "data_intake_validation");
  state = await sufficient.controller.submitManual(state.id, submission(state, intakeAnswer(state)));
  assert.equal(state.stages.data_intake_validation.status, "accepted"); assert.equal(state.stageId, "derivation_plan");
  assert.equal(state.totalRequests, 3); assert.equal(state.limits.taskRequests, 4);
  assert.equal(remainingTaskRequests(state), 0, "No upstream operation can spend the final remaining request.");
  assert.equal(remainingTaskRequests(state, "final_report", "author"), 1);
  assert.equal(validatedReadingNotes(state.artifacts).length, 2);
});

test("full-text controller: final Intake rejects descriptor-only, unread, forged and wrong-source reading evidence", async t => {
  const f = await fixture(t);
  let state = await f.controller.command(f.id, { requestId: "evidence-gate-reading:0", action: "continue" });
  for (let index = 0; index < 2; index++) {
    state = await f.controller.submitManual(f.id, submission(state, readingAnswer(state)));
    assert.equal(validatedReadingNotes(state.artifacts).length, index + 1);
    if (index < 1) state = await f.controller.command(f.id, { requestId: `evidence-gate-reading:${index + 1}`, action: "continue" });
  }
  state = await f.controller.command(f.id, { requestId: "evidence-gate-final-intake", action: "continue" });
  const originalRequest = requestFor(state), originalAnswer = intakeAnswer(state);
  assert.deepEqual(manualResearchProtocol.validate(originalAnswer, originalRequest), []);
  const sources = validatedFullTextResources(state.artifacts), notes = validatedReadingNotes(state.artifacts);
  const firstNote = notes.find(item => item.resource.artifact.id === sources[0].artifact.id)!.artifact;
  const secondNote = notes.find(item => item.resource.artifact.id === sources[1].artifact.id)!.artifact;
  const cases = ["descriptor_only", "note_unread", "operator_forged", "quote_forged", "wrong_source_note"] as const;
  for (const variant of cases) {
    const request = { ...originalRequest, artifacts: structuredClone(originalRequest.artifacts), preparedInput: structuredClone(originalRequest.preparedInput!) };
    const answer = structuredClone(originalAnswer);
    const first = (answer.artifacts[0].content.validations as Array<Record<string, unknown>>)[0];
    if (variant === "descriptor_only") first.evidenceArtifactIds = [sources[0].artifact.id];
    if (variant === "note_unread") {
      request.preparedInput.readArtifactIds = request.preparedInput.readArtifactIds.filter(id => id !== firstNote.id);
      answer.decision.readArtifactIds = request.preparedInput.readArtifactIds;
    }
    if (variant === "operator_forged") {
      const note = request.artifacts.find(item => item.id === firstNote.id)!;
      note.author = "local_mechanical";
      note.content = { ...note.content, admission: "operator_supplied" }; rehash(note);
    }
    if (variant === "quote_forged") {
      const note = request.artifacts.find(item => item.id === firstNote.id)!;
      const authored = note.content.notes as Array<{ evidenceQuotes: Array<{ text: string }> }>;
      authored[0].evidenceQuotes[0].text = "Fabricated source words"; rehash(note);
    }
    if (variant === "wrong_source_note") first.evidenceArtifactIds = [sources[0].artifact.id, secondNote.id];
    assert.match(manualResearchProtocol.validate(answer, request).join(" "), /actually supplied complete source-reading note/, variant);
  }
  const missingNote = structuredClone(originalAnswer);
  (missingNote.artifacts[0].content.validations as Array<Record<string, unknown>>)[0].evidenceArtifactIds = [sources[0].artifact.id];
  state = await f.controller.submitManual(f.id, submission(state, missingNote));
  assert.equal(state.attempts.at(-1)!.status, "rejected"); assert.equal(state.nextCallKind, "format_repair");
  assert.equal(state.stageId, "data_intake_validation"); assert.deepEqual(state.stages.data_intake_validation.acceptedArtifactIds, []);
  assert.equal(state.totalRequests, 3); assert.equal(state.stages.data_intake_validation.calls.artifact_access, 2);
  state = await f.controller.command(f.id, { requestId: "repair-final-intake-evidence", action: "continue" });
  assert.notEqual(requestFor(state).preparedInput!.responseTemplate.templateKind, FULL_TEXT_READING_VERSION);
  state = await f.controller.submitManual(f.id, submission(state, intakeAnswer(state)));
  assert.equal(state.stages.data_intake_validation.status, "accepted", state.repairIssues.join("; "));
  assert.equal(state.totalRequests, 4); assert.equal(state.stages.data_intake_validation.calls.format_repair, 1);
  assert.equal(state.stages.data_intake_validation.calls.author, 1); assert.equal(state.stages.data_intake_validation.calls.artifact_access, 2);
  assert.equal(validatedReadingNotes(state.artifacts).length, 2, "Final repair rereads notes, not the whole library or a third source batch.");
});

/** The private local recovery seam is exercised with no driver and memory-only project/blob/controller doubles. */
function recoveryHarness(f: ResourceFixture) {
  let state = structuredClone(f.session), appends = 0, attempts = 0, failAppendAt = 0, claimWrites = 0, http = 0;
  const project = { retrievalClaims: [{ id: f.claimId, state: "recorded", receipt: f.blobRef, workspaceTool: f.storedOutcome.pending }] };
  const originalProject = structuredClone(project);
  const options = {
    projects: { read: async (id: string) => { assert.equal(id, state.id); return structuredClone(project); },
      update: async () => { claimWrites++; throw new Error("Recovery cannot rewrite a prior HTTP budget claim."); },
      blobs: { read: async (id: string, blob: unknown) => { assert.equal(id, state.id); assert.deepEqual(blob, f.blobRef); return Buffer.from(JSON.stringify(f.storedOutcome)); } } },
    controller: { appendEvidence: async (id: string, input: { requestId: string; inputFingerprint: string; content: Record<string, unknown> }, observed: boolean) => {
      assert.equal(id, state.id); assert.equal(observed, true); assert.equal(input.inputFingerprint, fingerprintForSession(state));
      attempts++;
      if (failAppendAt === attempts) throw new Error("Synthetic interruption after the already durable prefix.");
      const artifact = engine(`external:${hash(input.requestId)}`, input.content);
      artifact.content.sourceInputFingerprint = input.inputFingerprint; rehash(artifact);
      state = { ...state, artifacts: [...state.artifacts, artifact] }; appends++;
      return structuredClone(state);
    } },
    retrieveFullText: async () => { http++; throw new Error("Recovery must not issue any new retrieval."); },
  } as unknown as ConstructorParameters<typeof V4OriginalWorkspaceRuntime>[0];
  const restart = () => new V4OriginalWorkspaceRuntime(options) as unknown as {
    recoverFullTextResources(session: V4Session, signal: AbortSignal): Promise<V4Session>;
  };
  return { current: () => structuredClone(state), project, originalProject, counts: () => ({ appends, claimWrites, http }),
    interruptAt: (index: number) => { failAppendAt = index; },
    recover: async () => { const next = await restart().recoverFullTextResources(structuredClone(state), new AbortController().signal); state = next; return structuredClone(next); } };
}

test("full-text recovery: the complete library needs original evidence slots before even its first append", async () => {
  const f = await resourceFixture();
  for (let index = 0; index < 61; index++) f.session.artifacts.push(engine(`external:synthetic-filler:${index}`, { synthetic: true, text: "Existing bounded evidence record." }));
  const h = recoveryHarness(f), before = h.current(), httpBefore = f.calls();
  assert.equal(before.artifacts.filter(item => item.kind === "external_evidence").length, 63);
  await assert.rejects(h.recover(), /complete full-text resource library cannot fit the original evidence-record allowance/);
  assert.deepEqual(h.current(), before); assert.deepEqual(h.project, h.originalProject);
  assert.deepEqual(h.counts(), { appends: 0, claimWrites: 0, http: 0 }); assert.equal(f.calls(), httpBefore);
});

test("full-text recovery: interrupted append resumes the exact missing prefix without repeat HTTP, quota changes or claim rewrites", async () => {
  const f = await resourceFixture(), h = recoveryHarness(f), before = h.current(), httpBefore = f.calls();
  h.interruptAt(2);
  await assert.rejects(h.recover(), /Synthetic interruption/);
  const partial = h.current();
  assert.equal(partial.artifacts.length, before.artifacts.length + 1);
  assert.equal(validatedFullTextResources(partial.artifacts).length, 0, "Partial library cannot count as available or read.");
  assert.deepEqual(partial.artifacts.slice(0, before.artifacts.length), before.artifacts);
  h.interruptAt(0);
  const recovered = await h.recover();
  assert.equal(validatedFullTextResources(recovered.artifacts).length, 2);
  assert.deepEqual(recovered.artifacts.slice(0, partial.artifacts.length), partial.artifacts, "Exact durable prefix is reused, not rewritten.");
  assert.deepEqual(recovered.attempts, before.attempts); assert.deepEqual(recovered.stages, before.stages);
  assert.deepEqual(h.project, h.originalProject); assert.equal(f.calls(), httpBefore);
  assert.deepEqual(h.counts(), { appends: 3, claimWrites: 0, http: 0 });
  const replay = await h.recover(); assert.deepEqual(replay, recovered);
  assert.deepEqual(h.counts(), { appends: 3, claimWrites: 0, http: 0 });
});

test("full-text acquisition: frozen arXiv prefix and PDF URL identities retain exact version and per-input resource binding", async t => {
  const f = await fixture(t), resources = validatedFullTextResources(f.state.artifacts);
  const acquisition = f.state.artifacts.find(item => item.kind === "data_auto_acquisition")!.content;
  const rows = acquisition.acquisitions as Array<Record<string, unknown>>;
  assert.equal(rows[0].sourceIdentity, "arXiv:2501.00001");
  assert.equal(rows[1].sourceIdentity, "https://arxiv.org/pdf/2501.00002v1.pdf");
  const context = { artifacts: f.state.artifacts, readArtifactIds: f.state.artifacts.map(item => item.id) };
  assert.deepEqual(validateResearchStageContent("data_auto_acquisition", acquisition, context), []);
  for (const variant of ["wrong_resource", "wrong_data_need", "changed_version", "unread_resource"]) {
    const content = structuredClone(acquisition), values = content.acquisitions as Array<Record<string, unknown>>;
    const supplied = { artifacts: structuredClone(context.artifacts), readArtifactIds: [...context.readArtifactIds] };
    if (variant === "wrong_resource") values[0].evidenceArtifactIds = [resources[1].artifact.id];
    if (variant === "wrong_data_need") values[0].dataNeedId = "D2";
    if (variant === "changed_version") values[1].sourceIdentity = "https://arxiv.org/pdf/2501.00002v2.pdf";
    if (variant === "unread_resource") supplied.readArtifactIds = supplied.readArtifactIds.filter(id => id !== resources[0].artifact.id);
    assert.notDeepEqual(validateResearchStageContent("data_auto_acquisition", content, supplied), [], variant);
  }
});

function completionAnswer(session: V4Session, incompleteResource?: string) {
  const template = requestFor(session).preparedInput!.responseTemplate;
  assert.equal(template.templateKind, FULL_TEXT_READING_VERSION_V2);
  const envelope = structuredClone(template.envelope) as { schemaVersion: string; notes: Array<Record<string, unknown>> };
  const resources = validatedFullTextResources(session.artifacts);
  for (const note of envelope.notes) {
    const resource = resources.find(item => item.artifact.id === note.resourceArtifactId)!;
    const incomplete = resource.artifact.id === incompleteResource;
    const file = resource.files.find(item => item.fileName === 'main.tex')!;
    const start = file.text.indexOf('Synthetic');
    Object.assign(note, { completion: incomplete ? 'incomplete' : 'complete', incompleteReason: incomplete ? 'Synthetic interrupted reading, not a scientific verdict.' : null,
      status: 'read_with_limitations', comparison: 'Synthetic continuation declaration; no scientific result.',
      unitsAndConventions: 'No empirical units.', limitations: ['No journal-level conclusion follows from this synthetic test.'],
      readRanges: resource.files.map(item => ({fileName:item.fileName,sha256:hashText(item.text),utf16Length:item.text.length,
        ranges: [{start:0,end: incomplete ? Math.min(item.text.length, 100) : item.text.length}]})),
      evidenceQuotes: [{fileName:file.fileName,start,end:start+'Synthetic'.length,text:'Synthetic'}] });
  }
  return envelope;
}

test('v2 Intake: incomplete reading survives restart, resupplies only unfinished source, reserves final assessment and never uses science repair', async t => {
  const f=await fixture(t,0,MANUAL_RESEARCH_LIMITS.taskRequests,true), deadline=f.state.deadlineAt;
  const originals=structuredClone(f.state.artifacts);
  let state=await f.controller.command(f.id,{requestId:'v2-first',action:'continue'});
  const resources=validatedFullTextResources(state.artifacts), incompleteId=resources[1].artifact.id;
  assert.equal((requestFor(state).preparedInput!.responseTemplate.resources as unknown[]).length,2);
  state=await f.controller.submitManual(f.id,submission(state,completionAnswer(state,incompleteId)));
  assert.equal(state.attempts.at(-1)?.status,'reading_recorded',state.repairIssues.join('; '));
  assert.equal(state.nextCallKind,'artifact_access');
  assert.equal(state.stages.data_intake_validation.calls.scientific_repair,0);
  const oldNote=structuredClone(state.artifacts.at(-1));
  const view=dataReadingProgress(state,state.lastObservedAt)!;
  assert.equal(view.completeResources,1);assert.equal(view.pendingResources,1);assert.equal(view.next,'continue_reading');
  const claimedUsable={...common,status:'usable',validations:resources.map(resource=>({dataNeedId:resource.record.resourceBinding.dataNeedIds[0],
    status:'usable',evidenceArtifactIds:[resource.artifact.id,oldNote!.id],checks:[{id:`check-${resource.artifact.id}`,subjectId:resource.record.resourceBinding.dataNeedIds[0],
      status:'passed',method:'Synthetic declaration test.',finding:'Synthetic overclaim.',evidenceIds:[resource.artifact.id,oldNote!.id]}],unitsAndNormalization:'Synthetic',uncertaintyAssessment:'Synthetic',
    independenceAssessment:'Synthetic',independenceStatus:'not_applicable',usableSelectors:['/notes/0/evidenceQuotes'],reason:'Synthetic overclaim rejected by test.'}))};
  const overclaimIssues=validateResearchStageContent('data_intake_validation',claimedUsable,{artifacts:state.artifacts,
    readArtifactIds:state.artifacts.map(item=>item.id),requireCompleteFullTextReading:true});
  assert(overclaimIssues.some(issue=>issue.includes('actually supplied complete source-reading note')),
    `An incomplete but read_with_limitations note cannot support a usable Intake claim: ${JSON.stringify(overclaimIssues)}`);
  const restarted=f.restart();assert.deepEqual(await restarted.read(f.id),state);
  state=await restarted.command(f.id,{requestId:'v2-continue',action:'continue'});
  const prepared=requestFor(state).preparedInput!;
  assert.deepEqual((prepared.responseTemplate.resources as Array<{resourceArtifactId:string}>).map(row=>row.resourceArtifactId),[incompleteId]);
  const sources=JSON.parse(prepared.prompt.split('\n\n').find(line=>line.startsWith('COMPLETE_SOURCE_FILES '))!.slice('COMPLETE_SOURCE_FILES '.length));
  assert.equal(sources.length,1);assert.equal(sources[0].resourceArtifactId,incompleteId);
  assert.deepEqual(sources[0].files.map((file:{text:string})=>file.text),resources[1].files.map(file=>file.text));
  assert(prepared.readArtifactIds.includes(oldNote!.id));
  assert.equal(state.totalRequests,2);assert.equal(state.stages.data_intake_validation.calls.artifact_access,1);
  state=await restarted.submitManual(f.id,submission(state,completionAnswer(state)));
  assert.equal(state.attempts.at(-1)?.status,'reading_recorded',state.repairIssues.join('; '));
  assert.deepEqual(state.artifacts.find(item=>item.id===oldNote!.id),oldNote);
  assert.deepEqual(state.artifacts.slice(0,originals.length),originals);
  assert.equal(usableFullTextReadingNotes(state.artifacts,true).length,2);
  state=await restarted.command(f.id,{requestId:'v2-assess',action:'continue'});
  assert.notEqual(requestFor(state).preparedInput!.responseTemplate.templateKind,FULL_TEXT_READING_VERSION_V2);
  assert.equal(state.totalRequests,3);assert.equal(state.stages.data_intake_validation.calls.artifact_access,2);
  assert.equal(state.stages.data_intake_validation.calls.scientific_repair,0);
  assert.equal(state.deadlineAt,deadline);assert.equal(state.stages.derivation_plan.requests,0);
});

test('v2 Intake: insufficient remaining material calls hold before a new reservation, preserve partial note and do not downgrade science',async t=>{
  const f=await fixture(t,1,MANUAL_RESEARCH_LIMITS.taskRequests,true);
  let state=await f.controller.command(f.id,{requestId:'v2-limited-first',action:'continue'});
  const id=validatedFullTextResources(state.artifacts)[1].artifact.id;
  state=await f.controller.submitManual(f.id,submission(state,completionAnswer(state,id)));
  const before=structuredClone(state),view=dataReadingProgress(state,state.lastObservedAt)!;
  assert.equal(view.next,'capacity_hold');
  state=await f.controller.command(f.id,{requestId:'v2-no-room',action:'continue'});
  assert.equal(state.stageId,'data_intake_validation');assert.equal(state.status,'paused');assert(state.dataStageHold);
  assert.equal(state.totalRequests,before.totalRequests);assert.deepEqual(state.artifacts,before.artifacts);
  assert.equal(state.forwardCompletion,undefined);assert.equal(state.stages.derivation_plan.requests,0);
  assert.equal(state.deadlineAt,before.deadlineAt);assert.equal(state.stages.data_intake_validation.calls.scientific_repair,0);
  assert.deepEqual(await f.restart().read(f.id),state);
});
