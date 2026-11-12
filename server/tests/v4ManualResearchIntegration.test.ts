import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { V4Controller } from "../src/v4/controller.js";
import { fingerprintForSession, stageContract, V4_STAGE_IDS } from "../src/v4/contract.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { hasSourceAssessmentPolicy } from "../src/v4/sourceAssessmentPolicy.js";
import { hasLiteratureAssessmentPolicy } from "../src/v4/literatureAssessmentPolicy.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { prepareExternalEvidence } from "../src/v4/externalEvidence.js";
import { createV4Router } from "../src/v4/routes.js";
import { createExecutionBridge } from "../src/v4/executionBridge.js";
import type { V4ProviderRequest, V4Session, V4StageResult } from "../src/v4/types.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import { providedSourceTestResult } from "./helpers/v4ProvidedSourceFixture.js";
import { providedResearchTestResult } from "./helpers/v4ResearchFixture.js";
import { syntheticIdeaWire } from "./helpers/v4IdeaWireFixture.js";

const model = { modelId: "test-only-manual-author", contextTokens: 2_000_000, maxOutputTokens: 32768, safetyTokens: 2048 };
const sourcePackage = { files: [{ fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(String.raw`\documentclass{article}\begin{document}
Test-only algebra fixture, not a real paper. Define \(r\) and \(q\).
\begin{equation}q=2r.\end{equation}
No experiment or real novelty evidence is supplied.\end{document}`).toString("base64") }] };
const methodEvidence = { category: "literature_document", title: "Synthetic comparator, not a real paper", fileName: "method.txt", mediaType: "text/plain",
  accessLevel: "full_text", observedAt: "2026-09-08T00:00:00Z", contentBase64: Buffer.from("Synthetic test method comparison for exact linear q=2r. This is not real literature evidence.").toString("base64") };
async function fixture(t: TestContext, protocol: V4StageProtocol = manualResearchProtocol) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-full-manual-test-"));
  let at = Date.now(); let sends = 0;
  const store = new CompactSessionStore({ store: new V4SessionStore(path.join(root, "sessions")), blobs: new V4BlobStore({ rootPath: path.join(root, "blobs") }) });
  const provider = { mode: "simulation" as const, complete: async () => { sends++; throw new Error("No provider dispatch is allowed in manual validation."); } };
  const controller = new V4Controller({ store, provider, stageProtocols: [protocol], now: () => at });
  t.after(async () => { controller.dispose(); assert.equal(sends, 0); assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-full-manual-test-/); await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  return { root, store, provider, controller, advanceTime: (ms: number) => { at += ms; } };
}
function requestFor(state: V4Session): V4ProviderRequest {
  const attempt = state.attempts.find(item => item.id === state.activeAttemptId);
  assert(attempt?.preparedInput, JSON.stringify({ stage: state.stageId, status: state.status, reason: state.stages[state.stageId].reason, terminal: state.terminal, issues: state.repairIssues }));
  return { stageProtocolId: state.stageProtocolId, sessionId: state.id, attemptId: attempt.id, stageId: state.stageId, kind: attempt.kind,
    modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject, artifacts: state.artifacts,
    requiredArtifactKinds: stageContract(state.stageId).requiredArtifactKinds, repairIssues: state.repairIssues,
    signal: new AbortController().signal, preparedInput: attempt.preparedInput, manualProvider: state.manualProvider,
    evidenceIntegrityPolicy: state.evidenceIntegrityPolicy, sourceAssessmentPolicy: state.sourceAssessmentPolicy,
    literatureAssessmentPolicy: state.literatureAssessmentPolicy, ideaAssessmentPolicy: state.ideaAssessmentPolicy,
    dataSourceDiscoveryPolicy: state.dataSourceDiscoveryPolicy, retrievalIncrementPolicy: state.retrievalIncrementPolicy,
    dataDerivationAssessmentPolicy: state.dataDerivationAssessmentPolicy };
}
function answerFor(state: V4Session, computational = true): V4StageResult | string {
  const request = requestFor(state);
  if (["source_resolution_digest", "source_formula_ledger"].includes(state.stageId)) {
    if (hasSourceAssessmentPolicy(request)) {
      assert.equal(request.preparedInput?.responseTemplate.templateKind, "source_assessment_slots_v1");
      return JSON.stringify({ summary: "Synthetic q=2r source fixture, not a scientific certification.", read: "all",
        questions: ["What follows from the stipulated test equality?"], claims: ["The synthetic source stipulates q=2r."],
        annotations: [], notes: [], limitations: ["No physical validation, empirical data or real novelty is supplied."] });
    }
    return providedSourceTestResult(request, manualSourceContext(request));
  }
  const reads = request.preparedInput!.readArtifactIds;
  if (state.stageId === "literature_survey") {
    const evidence = state.artifacts.find(item => item.kind === "external_evidence"
      && (item.content.record as Record<string, unknown>)?.title === methodEvidence.title)!;
    assert(evidence, "Only the explicitly admitted synthetic comparator is literature evidence.");
    if (hasLiteratureAssessmentPolicy(request)) {
      assert.equal(request.preparedInput!.responseTemplate.templateKind, "literature_assessment_slots_v1");
      const directory = request.preparedInput!.responseTemplate.directory as { documents: Array<{ ref: string; evidenceArtifactId: string; accessLevel: string }> };
      const row = directory.documents.find(item => item.evidenceArtifactId === evidence.id); assert(row); assert.equal(row.accessLevel, "full_text");
      return JSON.stringify({ summary: "Supplied synthetic comparator only, not an actual survey.", read: "all",
        references: [{ ref: row.ref, relevance: "Synthetic relation audit.", findings: "Test-only comparison.", limitations: ["No real novelty evidence."] }],
        searchNotes: [], gaps: ["Real novelty remains unassessed."], limitations: ["No live search was performed. No real journal judgment follows from this fixture."] });
    }
    return { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: state.stageId, disposition: "advance",
      artifacts: [{ kind: "literature_survey", content: { summary: "Supplied synthetic comparator only, not an actual survey.", evidenceScope: "supplied_only",
        references: [{ evidenceArtifactId: evidence.id, locator: "/text", accessLevel: "full_text", topicRelevance: "Synthetic relation audit.", findings: "Test-only comparison.", limitations: ["No real novelty evidence."] }], searchRecords: [], unresolvedIssues: [], limitationsAndUnknowns: ["No live search was performed."], downstreamUseRules: ["No real journal judgment follows from this fixture."] } }],
      decision: { summary: "Test-only bounded survey.", evidenceIds: reads, readArtifactIds: reads, unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" } };
  }
  const result = providedResearchTestResult(request, { calculationRequired: computational });
  result.decision.readArtifactIds = reads;
  if (request.ideaAssessmentPolicy && ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"].includes(request.stageId)) return JSON.stringify(syntheticIdeaWire(result));
  return result;
}
function submission(state: V4Session, value: V4StageResult | string) {
  const request = requestFor(state);
  return { requestId: `submit-${request.attemptId}`, attemptId: request.attemptId, inputFingerprint: request.inputFingerprint,
    promptSha256: request.preparedInput!.promptSha256, response: typeof value === "string" ? value : JSON.stringify(value) };
}
async function newSession(f: Awaited<ReturnType<typeof fixture>>) {
  return f.controller.create({ seed: await buildSourcePackage(sourcePackage), stageProtocolId: manualResearchProtocol.id, manualProvider: model, limits: MANUAL_RESEARCH_LIMITS });
}
async function attachMethod(controller: V4Controller, state: V4Session) {
  return controller.appendEvidence(state.id, { requestId: "synthetic-method", inputFingerprint: fingerprintForSession(state), content: prepareExternalEvidence(methodEvidence) });
}

test("full manual no-calculation chain: complete scientific stages, immutable store restart, Final Report, zero provider calls", async t => {
  const f = await fixture(t); let state = await newSession(f);
  state = await f.controller.command(state.id, { requestId: "intake", action: "continue" });
  for (let i = 0; i < 26 && !state.terminal; i++) {
    if (state.stageId === "literature_survey") state = await attachMethod(f.controller, state);
    const stage = state.stageId;
    state = await f.controller.command(state.id, { requestId: `prepare-${stage}`, action: "continue" });
    const saved = requestFor(state).preparedInput;
    if (stage === "research_target_contract") {
      const restarted = new V4Controller({ store: f.store, provider: f.provider, stageProtocols: [manualResearchProtocol] });
      try { assert.deepEqual(requestFor((await restarted.read(state.id))!).preparedInput, saved); } finally { restarted.dispose(); }
    }
    state = await f.controller.submitManual(state.id, submission(state, answerFor(state, false)));
    assert.equal(state.stages[stage].status, "accepted", `${stage}: ${state.repairIssues}`);
  }
  assert.equal(state.terminal?.kind, "manuscript_candidate");
  assert.equal(state.terminal.publicationReady, false);
  assert.equal(state.totalRequests, 18); // 25 stages minus mechanical intake, the two mechanical empty-contract data stages and four legal computation skips.
  for (const stage of ["programming_plan", "program_data_preparation", "program_execution", "computation_review"]) assert.equal(state.stages[stage].status, "skipped");
  assert.equal(state.stages.final_report.status, "accepted");
  assert.equal(state.usage.status, "manual_external_usage_unknown");
  assert.deepEqual(await f.controller.read(state.id), state);
});

test("Literature preflight accepts only a valid unread Source identity and rejects forged receipt or read coverage before reservation", async t => {
  for (const scenario of ["valid", "missing_receipt", "malformed_receipt", "wrong_hash", "duplicate_read"]) {
    await t.test(scenario, async subtest => {
      const protocol: V4StageProtocol = { ...manualResearchProtocol, prepare(request) {
        const value = manualResearchProtocol.prepare(request);
        if (request.stageId !== "literature_survey") return value;
        if (scenario === "missing_receipt") value.sourceReceipts = [];
        if (scenario === "malformed_receipt") value.sourceReceipts = [null] as unknown as typeof value.sourceReceipts;
        if (scenario === "wrong_hash") value.sourceReceipts[0].inputArtifactSha256 = "f".repeat(64);
        if (scenario === "duplicate_read") value.readArtifactIds.push(value.readArtifactIds[0]);
        return value;
      } };
      const f = await fixture(subtest, protocol);
      let state = await newSession(f);
      state = await f.controller.command(state.id, { requestId: "intake", action: "continue" });
      for (const stage of ["source_resolution_digest", "source_formula_ledger"]) {
        assert.equal(state.stageId, stage);
        state = await f.controller.command(state.id, { requestId: `prepare-${stage}`, action: "continue" });
        state = await f.controller.submitManual(state.id, submission(state, answerFor(state)));
      }
      assert.equal(state.stageId, "literature_survey"); assert.equal(state.totalRequests, 2);
      const acceptedBefore = structuredClone(state.artifacts);
      state = await f.controller.command(state.id, { requestId: `literature-${scenario}`, action: "continue" });
      assert.deepEqual(state.artifacts.slice(0, acceptedBefore.length), acceptedBefore);
      if (scenario === "valid") {
        assert.equal(state.totalRequests, 3); assert.equal(state.terminal, null);
        const prepared = requestFor(state).preparedInput!;
        assert.ok(!prepared.readArtifactIds.includes("seed"));
        assert.equal(prepared.sourceReceipts[0].inputArtifactId, "seed");
        assert.equal(prepared.sourceReceipts[0].inputArtifactSha256, state.artifacts.find(item => item.id === "seed")!.sha256);
      } else {
        assert.equal(state.totalRequests, 2); assert.equal(state.activeAttemptId, null);
        assert.equal(state.terminal, null, "New policy preserves the failure and routes forward instead of terminating Literature.");
        assert.equal(state.stageId, "idea_generation");
        assert.equal(state.forwardCompletion?.outcome, "technical_stop");
        assert.match(state.forwardCompletion!.issues[0].reason, /Prepared input (?:read coverage|requires source receipts)/);
        assert.doesNotMatch(state.forwardCompletion!.issues[0].reason, /TypeError|Cannot read/);
        assert.equal(state.artifacts[acceptedBefore.length].kind, "workflow_downgrade");
      }
    });
  }
});

test("HTTP complete computation chain: exact operator approval, real trusted toy execution bytes, same-key replay and authored report export", async t => {
  const f = await fixture(t);
  const python = process.env.AUTOPHYSICIST_V4_TEST_PYTHON || execFileSync(process.platform === "win32" ? "python" : "python3",
    ["-I", "-c", "import os, sys; print(os.path.realpath(sys.executable))"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim();
  await fs.access(python); // Deliberately fail, not silently skip the computation readiness gate.
  const execution = createExecutionBridge(f.controller, { rootPath: path.join(f.root, "executions"), pythonExecutable: python, limits: { timeoutMs: 10_000 } });
  const app = express(); app.use(express.json({ limit: "40mb" })); app.use("/api/v4", createV4Router(f.controller, { manualResearch: true, execution }));
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4`;
  t.after(async () => { execution.dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  async function post<T>(url: string, input: unknown, expected = 200): Promise<T> {
    const response = await fetch(`${base}${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    const text = await response.text(); assert.equal(response.status, expected, text); return JSON.parse(text) as T;
  }
  let state = await post<V4Session>("/manual-research/sessions", { mode: "simulation", sourcePackage, manualProvider: model }, 201);
  const endpoint = `/sessions/${state.id}`;
  state = await post<V4Session>(`${endpoint}/commands`, { requestId: "intake", action: "continue" });
  for (let i = 0; i < 26 && !state.terminal; i++) {
    if (state.stageId === "literature_survey") state = await post<V4Session>(`${endpoint}/evidence`, { requestId: "synthetic-method", inputFingerprint: fingerprintForSession(state), evidence: methodEvidence });
    const stage = state.stageId;
    if (stage === "program_execution") {
      const before = state.totalRequests;
      state = await post<V4Session>(`${endpoint}/commands`, { requestId: "execution-awaits-operator", action: "continue" });
      assert.equal(state.status, "paused"); assert.equal(state.totalRequests, before); assert.equal(state.activeAttemptId, null);
      const scope = await post<{ scopeSha256: string }>(`${endpoint}/execution/prepare`, {});
      await post(`${endpoint}/execution/run`, { requestId: "trusted-fixed-test-only", approved: true, scopeSha256: scope.scopeSha256 }, 400);
      const authorization = { requestId: "trusted-fixed-test-only", approved: true, scopeSha256: scope.scopeSha256, riskAcknowledgement: "host_execution_not_sandboxed" };
      const run = await post<Awaited<ReturnType<typeof execution.run>>>(`${endpoint}/execution/run`, authorization);
      state = run.session; assert.equal(run.attempt.receipt?.status, "completed", JSON.stringify(run.attempt));
      assert(run.attempt.receipt.outputs.some(file => file.text?.includes('"q": 6')));
      const replay = await post<Awaited<ReturnType<typeof execution.run>>>(`${endpoint}/execution/run`, authorization);
      assert.equal(replay.attempt.runId, run.attempt.runId); assert.equal(replay.session.revision, state.revision);
    }
    state = await post<V4Session>(`${endpoint}/commands`, { requestId: `prepare-${stage}`, action: "continue" });
    const exported = await (await fetch(`${base}${endpoint}/manual-request`)).json();
    assert.equal(exported.preparedInput.promptSha256, requestFor(state).preparedInput!.promptSha256);
    state = await post<V4Session>(`${endpoint}/manual-response`, submission(state, answerFor(state)));
    assert.equal(state.stages[stage].status, "accepted", `${stage}: ${state.repairIssues}`);
  }
  assert.equal(state.terminal?.kind, "manuscript_candidate"); assert.equal(state.totalRequests, V4_STAGE_IDS.length - 3); // mechanical intake + empty-contract data_auto_acquisition/data_intake_validation
  const report = await fetch(`${base}${endpoint}/scientific-report`); assert.equal(report.status, 200);
  assert.equal(await report.text(), state.artifacts.find(item => item.kind === "final_report")!.content.report);
  const files = await fetch(`${base}${endpoint}/source-files/0`); assert.equal(await files.text(), Buffer.from(sourcePackage.files[0].contentBase64, "base64").toString());
  await post(`${endpoint}/evidence`, { requestId: "fake-execution", inputFingerprint: fingerprintForSession(state), evidence: { ...methodEvidence, admission: "engine_observed" } }, 400);
});

test("manual evidence replacement preserves original author count, rejects old reply, charges bounded artifact access and never science repair", async t => {
  const f = await fixture(t); let state = await newSession(f);
  state = await f.controller.command(state.id, { requestId: "intake", action: "continue" });
  state = await f.controller.command(state.id, { requestId: "prepare", action: "continue" });
  const old = submission(state, answerFor(state));
  const input = { requestId: "explicit-new-evidence", inputFingerprint: fingerprintForSession(state), content: prepareExternalEvidence(methodEvidence), replaceWaitingAttemptId: state.activeAttemptId! };
  await assert.rejects(f.controller.appendEvidence(state.id, { ...input, replaceWaitingAttemptId: "wrong-attempt" }), /idle|currently waiting/);
  state = await f.controller.appendEvidence(state.id, input);
  assert.equal(state.totalRequests, 1); assert.equal(state.attempts[0].status, "outcome_unknown");
  assert.deepEqual(await f.controller.appendEvidence(state.id, input), state);
  await assert.rejects(f.controller.submitManual(state.id, old), /current|active|waiting|binding|attempt/i);
  state = await f.controller.command(state.id, { requestId: "prepare-with-evidence", action: "continue" });
  const newEvidence = state.artifacts.find(item => item.kind === "external_evidence")!;
  assert(requestFor(state).preparedInput!.readArtifactIds.includes(newEvidence.id), "replacement must actually provide the added evidence, not only charge access");
  assert(requestFor(state).preparedInput!.prompt.includes("Synthetic test method comparison"));
  assert.equal(state.totalRequests, 2); assert.equal(state.stages.source_resolution_digest.calls.artifact_access, 1);
  assert.equal(state.stages.source_resolution_digest.calls.author, 1); assert.equal(state.stages.source_resolution_digest.calls.scientific_repair, 0);
  state = await f.controller.submitManual(state.id, submission(state, answerFor(state)));
  assert.equal(state.stages.source_resolution_digest.status, "accepted");
});

test("fixed manual deadlines survive a next-day restart and expired handoff cannot be renewed by evidence or refresh", async t => {
  const f = await fixture(t); let state = await newSession(f);
  assert.equal(state.deadlineAt - state.createdAt, MANUAL_RESEARCH_LIMITS.taskMs);
  state = await f.controller.command(state.id, { requestId: "intake", action: "continue" });
  state = await f.controller.command(state.id, { requestId: "prepare", action: "continue" });
  const attempt = state.attempts[0]; assert.equal(attempt.deadlineAt - attempt.startedAt, 24 * 60 * 60 * 1000);
  f.advanceTime(23 * 60 * 60 * 1000); assert.deepEqual(await f.controller.read(state.id), state);
  state = await f.controller.submitManual(state.id, submission(state, answerFor(state)));
  assert.equal(state.stages.source_resolution_digest.status, "accepted");
  state = await f.controller.command(state.id, { requestId: "ledger", action: "continue" });
  f.advanceTime(25 * 60 * 60 * 1000);
  await assert.rejects(f.controller.appendEvidence(state.id, { requestId: "too-late", inputFingerprint: fingerprintForSession(state), content: prepareExternalEvidence(methodEvidence), replaceWaitingAttemptId: state.activeAttemptId! }), /expired|deadline|allowance/i);
});
