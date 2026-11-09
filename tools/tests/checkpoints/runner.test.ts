import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { V4Controller } from "../../../server/src/v4/controller.js";
import { CompactSessionStore } from "../../../server/src/v4/compactSessionStore.js";
import { V4SessionStore } from "../../../server/src/v4/sessionStore.js";
import { V4BlobStore } from "../../../server/src/v4/blobStore.js";
import { buildSourcePackage } from "../../../server/src/v4/sourcePackage.js";
import { manualResearchProtocol } from "../../../server/src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../../../server/src/v4/manualResearchPolicy.js";
import { PROVIDER_INPUT_ADMISSION_BINDING, PROVIDER_INPUT_ADMISSION_POLICY,
  providerInputAdmissionSnapshotSha256 } from "../../../server/src/v4/providerInputAdmission.js";
import { PROGRAM_AMENDMENT_BINDING, PROGRAM_AMENDMENT_POLICY,
  programAmendmentSnapshotSha256 } from "../../../server/src/v4/programAmendmentPolicy.js";
import { stageContract } from "../../../server/src/v4/contract.js";
import { manualSourceContext } from "../../../server/src/v4/manualSourceStages.js";
import { providedSourceTestResult } from "../../../server/tests/helpers/v4ProvidedSourceFixture.js";
import type { V4ProviderRequest, V4Session, V4Store } from "../../../server/src/v4/types.js";
import { captureCheckpoint } from "./storage.js";
import { adoptProgramAmendmentReplay, adoptProviderInputReplay, createReplay, inspectReplay, prepareReplay, submitReplay } from "./runner.js";

const FROZEN_AT = 1_600_000_000_000;
const hash = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const model = { modelId: "test-only-offline-manual-author", contextTokens: 2_000_000, maxOutputTokens: 32768, safetyTokens: 2048 };
const answer = JSON.stringify({ summary: "Synthetic q=2r source fixture, not a scientific certification.", read: "all",
  questions: ["What follows from the stipulated test equality?"], claims: ["The synthetic source stipulates q=2r."],
  annotations: [], notes: [], limitations: ["No physical validation, empirical data or real novelty is supplied."] });

function storeAt(root: string) {
  return new CompactSessionStore({ store: new V4SessionStore(path.join(root, "sessions")),
    blobs: new V4BlobStore({ rootPath: path.join(root, "blobs") }) });
}
async function tree(root: string, relative = ""): Promise<Array<{ path: string; sha256: string }>> {
  let entries;
  try { entries = await fs.readdir(path.join(root, relative), { withFileTypes: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  const files: Array<{ path: string; sha256: string }> = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const name = path.join(relative, entry.name);
    assert.equal(entry.isSymbolicLink(), false);
    if (entry.isDirectory()) files.push(...await tree(root, name));
    else files.push({ path: name, sha256: hash(await fs.readFile(path.join(root, name))) });
  }
  return files;
}
async function json(file: string) { return JSON.parse(await fs.readFile(file, "utf8")); }

async function fixture(t: TestContext, legacyInputAdmission = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-checkpoint-test-runner-"));
  const sourceRoot = path.join(root, "source"), labRoot = path.join(root, "lab");
  const store = storeAt(sourceRoot);
  if (legacyInputAdmission) {
    const create = store.create.bind(store);
    store.create = async session => { delete session.providerInputAdmissionPolicy; await create(session); };
  }
  let sends = 0;
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], now: () => FROZEN_AT,
    provider: { mode: "simulation", complete: async () => { sends++; throw Error("Test must never dispatch a provider"); } } });
  const state = await controller.create({ seed: await buildSourcePackage({ files: [{ fileName: "synthetic.tex", mediaType: "application/x-tex",
    contentBase64: Buffer.from(String.raw`\documentclass{article}\begin{document}
Test-only algebra fixture, not a real paper. Define \(r\) and \(q\).
\begin{equation}q=2r.\end{equation}
No experiment or real novelty evidence is supplied.\end{document}`).toString("base64") }] }),
    stageProtocolId: manualResearchProtocol.id, manualProvider: model, limits: MANUAL_RESEARCH_LIMITS });
  const source = await controller.command(state.id, { requestId: "synthetic-intake", action: "continue" });
  assert.equal(source.stageId, "source_resolution_digest");
  let originalBytes: Awaited<ReturnType<typeof tree>> | undefined;
  t.after(async () => {
    controller.dispose();
    try {
      assert.equal(sends, 0, "Real Controller fixtures never call provider.complete");
      if (originalBytes) assert.deepEqual(await tree(sourceRoot), originalBytes, "Original session journal and all blobs remain byte-identical");
      for (const file of (await tree(labRoot)).filter(row => row.path.endsWith(".result.json"))) {
        const audit = await json(path.join(labRoot, file.path));
        assert.equal(audit.forbiddenProviderAttempts, 0);
        assert.equal(audit.externalProviderCalls, 0);
        assert.equal(audit.executionRuns, 0);
        assert.equal(audit.retrievalRequests, 0);
      }
    } finally {
      assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
      assert.match(path.basename(root), /^v4-checkpoint-test-runner-[A-Za-z0-9_-]+$/);
      await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  });
  return { root, sourceRoot, labRoot, store, controller, source,
    async capture() {
      originalBytes = await tree(sourceRoot);
      const manifest = await captureCheckpoint({ labRoot, sessionRoot: path.join(sourceRoot, "sessions"), blobRoot: path.join(sourceRoot, "blobs"),
        sessionId: source.id, provenance: { fixture: "Synthetic mechanical regression only; no scientific certification" } });
      assert.deepEqual(await tree(sourceRoot), originalBytes);
      return manifest;
    },
    async readRun(runId = "replay") {
      const value = await storeAt(path.join(labRoot, "runs", runId, "state")).read(source.id);
      assert(value); return value;
    },
    async answerFile(value: string | Buffer = answer, name = "answer.txt") {
      const file = path.join(root, name); await fs.writeFile(file, value, { flag: "wx" }); return file;
    },
    async diagnosticState(change: (session: V4Session) => void) {
      const current = await store.read(source.id); assert(current);
      const next = structuredClone(current); change(next); next.revision++;
      // Only operational refusal fixtures are constructed here; no accepted scientific artifact is fabricated.
      await store.commit(current.id, current.revision, next); return next;
    } };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
function sourceAnswer(state: V4Session) {
  const attempt = state.attempts.find(row => row.id === state.activeAttemptId);
  assert(attempt?.preparedInput);
  if (attempt.preparedInput.responseTemplate.templateKind === "source_assessment_slots_v1") return answer;
  const request: V4ProviderRequest = { stageProtocolId: state.stageProtocolId, sessionId: state.id, attemptId: attempt.id,
    stageId: state.stageId, kind: attempt.kind, modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint,
    subject: attempt.subject, artifacts: state.artifacts, requiredArtifactKinds: stageContract(state.stageId).requiredArtifactKinds,
    repairIssues: state.repairIssues, signal: new AbortController().signal, preparedInput: attempt.preparedInput,
    manualProvider: state.manualProvider, sourceAssessmentPolicy: state.sourceAssessmentPolicy, evidenceIntegrityPolicy: state.evidenceIntegrityPolicy };
  return JSON.stringify(providedSourceTestResult(request, manualSourceContext(request)));
}
async function preparedOriginal(f: Fixture, withStopBoundary = false) {
  if (withStopBoundary) {
    const state = await f.store.read(f.source.id); assert(state);
    await f.controller.setStageStopBoundary(state.id, { expectedRevision: state.revision, afterStageId: state.stageId });
  }
  return f.controller.command(f.source.id, { requestId: "synthetic-original-prepare", action: "continue" });
}
async function acceptedOriginal(f: Fixture) {
  const state = await preparedOriginal(f);
  const attempt = state.attempts.find(row => row.id === state.activeAttemptId)!;
  const after = await f.controller.submitManual(state.id, { requestId: "synthetic-original-answer", attemptId: attempt.id,
    inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput!.promptSha256, response: sourceAnswer(state) });
  assert.equal(after.stages.source_resolution_digest.status, "accepted"); return after;
}
async function start(f: Fixture, runId = "replay", clockAt?: number) {
  const manifest = await f.capture();
  const binding = await createReplay({ labRoot: f.labRoot, checkpointId: manifest.id, runId, ...(clockAt === undefined ? {} : { clockAt }) });
  return { manifest, binding };
}
async function prepared(f: Fixture, runId = "replay") {
  const value = await prepareReplay(f.labRoot, runId);
  assert.equal(value.kind, "waiting_manual");
  assert(value.bindingPath); assert(value.promptPath); return { ...value, bindingPath: value.bindingPath, promptPath: value.promptPath };
}
async function submit(f: Fixture, bindingPath: string, answerPath: string, runId = "replay") {
  return submitReplay({ labRoot: f.labRoot, runId, bindingPath, answerPath, answerOrigin: "historical_replay" });
}
function adoptionInput(f: Fixture, state: V4Session) {
  return { labRoot: f.labRoot, runId: "replay", expectedRevision: state.revision,
    previousSessionSha256: providerInputAdmissionSnapshotSha256(state) };
}

test("capture then fresh Source request inherits charged history and deadlines; historical answer is mechanical regression only", async t => {
  const f = await fixture(t), original = await acceptedOriginal(f);
  assert.equal(original.totalRequests, 1);
  const { binding } = await start(f);
  assert.equal(binding.initialRevision, original.revision); assert.equal(binding.initialTotalRequests, 1);
  assert.equal(binding.clockAt, FROZEN_AT);
  assert.deepEqual(await f.readRun(), original);
  const request = await prepared(f), during = await f.readRun();
  assert.equal(request.representation, "new_request_from_inherited_checkpoint");
  assert.equal(during.totalRequests, original.totalRequests + 1);
  assert.equal(during.stages.source_formula_ledger.requests, 1);
  assert.equal(during.stages.source_formula_ledger.calls.author, 1);
  assert.equal(during.deadlineAt, original.deadlineAt); assert.deepEqual(during.limits, original.limits);
  assert.deepEqual(during.attempts.slice(0, original.attempts.length), original.attempts);
  assert.equal(hash(await fs.readFile(request.promptPath)), request.promptSha256);
  const exported = await json(request.bindingPath);
  assert.equal(exported.requestDeadlineAt, during.attempts.at(-1)!.deadlineAt);
  assert.equal(exported.preparedInput.prompt, await fs.readFile(request.promptPath, "utf8"));
  const authored = sourceAnswer(during);
  const result = await submit(f, request.bindingPath, await f.answerFile(authored));
  assert.equal(result.attemptStatus, "accepted"); assert.equal(result.stageStatus, "accepted");
  assert.equal(result.interpretation, "mechanical_regression_only");
  assert.equal(result.state.totalRequests, 2); assert.equal(result.state.deadlineAt, original.deadlineAt);
  const after = await f.readRun();
  assert.equal(after.terminal, null); assert.equal(after.stageId, "literature_survey");
  assert.equal(after.stageStopBoundary?.paused, true);
  assert.equal((await inspectReplay(f.labRoot, "replay")).blockingReason, "single_stage_boundary_complete");
  const provenance = (await tree(path.dirname(request.bindingPath))).find(row => row.path.endsWith(".answer-provenance.json"));
  assert(provenance);
  const saved = await json(path.join(path.dirname(request.bindingPath), provenance.path));
  assert.equal(saved.answerOrigin, "historical_replay"); assert.equal(saved.sha256, hash(authored));
  assert.equal(await fs.readFile(path.join(path.dirname(request.bindingPath), saved.answerFile), "utf8"), authored);
  assert.match(saved.historicalInterpretation, /never counts as a new blind or scientific pass/);
});

test("an existing manual request is exported byte-for-byte without another reservation; declared blind answer stays uncertified", async t => {
  const f = await fixture(t), original = await preparedOriginal(f, true);
  await start(f);
  const request = await prepared(f), again = await prepared(f);
  assert.equal(request.representation, "original_frozen_prepared_request");
  assert.equal(again.promptSha256, request.promptSha256);
  assert.deepEqual(await f.readRun(), original);
  assert.equal(await fs.readFile(request.promptPath, "utf8"), original.attempts.at(-1)!.preparedInput!.prompt);
  const result = await submitReplay({ labRoot: f.labRoot, runId: "replay", bindingPath: again.bindingPath,
    answerPath: await f.answerFile(sourceAnswer(original)), answerOrigin: "new_blind_answer" });
  assert.equal(result.attemptStatus, "accepted", result.error ?? "");
  assert.equal(result.interpretation, "operator_declared_new_answer_not_independently_certified");
  assert.equal(result.state.totalRequests, original.totalRequests);
});

test("every current answer binding field is checked before recording any response", async t => {
  const f = await fixture(t); await start(f);
  const request = await prepared(f), initial = await f.readRun(), answerPath = await f.answerFile();
  const saved = await json(request.bindingPath);
  for (const key of ["schemaVersion", "runId", "checkpointId", "sessionId", "stageId", "attemptId", "inputFingerprint", "promptSha256"]) {
    const invalid = path.join(path.dirname(request.bindingPath), `invalid-${key}.json`);
    await fs.writeFile(invalid, JSON.stringify({ ...saved, [key]: "wrong-binding" }), { flag: "wx" });
    await assert.rejects(submit(f, invalid, answerPath), /stale or from another replay\/request/);
    assert.deepEqual(await f.readRun(), initial);
  }
  assert.equal((await tree(path.dirname(request.bindingPath))).filter(row => row.path.endsWith(".original-answer.txt")).length, 0);
});

test("cross-run answers are refused even when both runs retain the identical original attempt", async t => {
  const f = await fixture(t); await preparedOriginal(f, true);
  const { manifest } = await start(f, "first");
  await createReplay({ labRoot: f.labRoot, checkpointId: manifest.id, runId: "second" });
  const first = await prepared(f, "first"), second = await prepared(f, "second");
  assert.equal((await json(first.bindingPath)).attemptId, (await json(second.bindingPath)).attemptId);
  const before = await f.readRun("second"), answerPath = await f.answerFile();
  await assert.rejects(submit(f, first.bindingPath, answerPath, "second"), /Binding must be an exported request in this replay/);
  const copied = path.join(path.dirname(second.bindingPath), "copied-first-request.json");
  await fs.copyFile(first.bindingPath, copied);
  await assert.rejects(submit(f, copied, answerPath, "second"), /stale or from another replay\/request/);
  assert.deepEqual(await f.readRun("second"), before);
});

test("duplicate submissions and continuing past the target stage cannot mutate accepted replay state", async t => {
  const f = await fixture(t); await start(f);
  const request = await prepared(f), answerPath = await f.answerFile(sourceAnswer(await f.readRun()));
  await submit(f, request.bindingPath, answerPath);
  const accepted = await f.readRun();
  assert.equal(accepted.stages.source_resolution_digest.status, "accepted");
  await assert.rejects(submit(f, request.bindingPath, answerPath), /single_stage_boundary_complete|stage_already_finished/);
  await assert.rejects(prepareReplay(f.labRoot, "replay"), /single_stage_boundary_complete|stage_already_finished/);
  await assert.rejects(adoptProviderInputReplay(adoptionInput(f, accepted)), /single_stage_boundary_complete|stage_already_finished/);
  assert.deepEqual(await f.readRun(), accepted);
});

test("bad JSON is recorded as a rejection; a charged same-stage correction preserves the rejected bytes", async t => {
  const f = await fixture(t); await start(f);
  const request = await prepared(f), invalid = "{ definitely not JSON";
  const rejected = await submit(f, request.bindingPath, await f.answerFile(invalid, "invalid.txt"));
  assert.equal(rejected.attemptStatus, "rejected"); assert(rejected.error);
  const afterReject = await f.readRun(), firstAttempt = structuredClone(afterReject.attempts.at(-1)!);
  assert.equal(firstAttempt.response, invalid); assert.equal(firstAttempt.responseSha256, hash(invalid));
  assert.equal(afterReject.stages.source_resolution_digest.status, "active");
  const repair = await prepared(f), reserved = await f.readRun();
  assert.equal(reserved.stageId, "source_resolution_digest");
  assert.equal(reserved.totalRequests, afterReject.totalRequests + 1);
  assert.equal(reserved.deadlineAt, afterReject.deadlineAt);
  assert(["format_repair", "scientific_repair"].includes(reserved.attempts.at(-1)!.kind));
  assert.deepEqual(reserved.attempts[0], firstAttempt);
  await assert.rejects(submit(f, request.bindingPath, await f.answerFile(answer, "stale-answer.txt")), /stale or from another replay\/request/);
  const accepted = await submit(f, repair.bindingPath, await f.answerFile(sourceAnswer(reserved), "correction.txt"));
  assert.equal(accepted.attemptStatus, "accepted", accepted.error ?? "");
  assert.equal(accepted.interpretation, "mechanical_regression_only");
  assert.deepEqual((await f.readRun()).attempts[0], firstAttempt);
});

test("repeated malformed answers exhaust inherited correction allowance without unlimited retries", async t => {
  const f = await fixture(t); await start(f);
  const invalid = await f.answerFile("not-json");
  let last: V4Session | undefined;
  for (let count = 0; count < 5; count++) {
    const status = await inspectReplay(f.labRoot, "replay");
    if (status.blockingReason) break;
    const result = await prepareReplay(f.labRoot, "replay");
    if (result.kind !== "waiting_manual") break;
    assert(result.bindingPath); await submit(f, result.bindingPath, invalid);
    last = await f.readRun();
  }
  assert(last);
  const after = await f.readRun(), stage = after.stages.source_resolution_digest;
  assert(stage.calls.author === 1);
  assert(stage.calls.scientific_repair <= after.limits.scientificRepairs);
  assert(stage.calls.format_repair <= after.limits.formatRepairs);
  assert(stage.requests <= 1 + after.limits.scientificRepairs + after.limits.formatRepairs);
  assert((await inspectReplay(f.labRoot, "replay")).blockingReason);
  await assert.rejects(prepareReplay(f.labRoot, "replay"));
  assert.deepEqual(await f.readRun(), after);
});

test("terminal checkpoints remain inspectable and refuse all replay operations", async t => {
  const f = await fixture(t);
  const stopped = await f.controller.command(f.source.id, { requestId: "synthetic-stop", action: "stop" });
  assert(stopped.terminal);
  await start(f);
  const report = await inspectReplay(f.labRoot, "replay");
  assert.equal(report.blockingReason, "terminal_checkpoint_inspection_only");
  assert.deepEqual(report.state.terminal, stopped.terminal);
  await assert.rejects(prepareReplay(f.labRoot, "replay"), /terminal_checkpoint_inspection_only/);
  await assert.rejects(submit(f, path.join(f.root, "absent.json"), path.join(f.root, "absent.txt")), /terminal_checkpoint_inspection_only/);
  assert.deepEqual(await f.readRun(), stopped);
});

test("unknown, dispatching, recorded and active-command checkpoints never auto-recover or dispatch", async t => {
  const cases = ["dispatching", "response_recorded", "active_unknown", "unknown_without_active", "missing_active", "active_command", "running_command"] as const;
  for (const scenario of cases) await t.test(scenario, async subtest => {
    const f = await fixture(subtest); await preparedOriginal(f);
    const state = await f.diagnosticState(session => {
      const attempt = session.attempts.at(-1)!;
      if (scenario === "dispatching") attempt.status = "dispatching";
      if (scenario === "response_recorded") { attempt.status = "response_recorded"; attempt.response = answer; attempt.responseSha256 = hash(answer); }
      if (scenario === "active_unknown" || scenario === "unknown_without_active") attempt.status = "outcome_unknown";
      if (scenario === "unknown_without_active") session.activeAttemptId = null;
      if (scenario === "missing_active") session.activeAttemptId = "missing-synthetic-attempt";
      if (scenario === "active_command") session.activeCommandKey = "synthetic-active-command";
      if (scenario === "running_command") session.commands.at(-1)!.status = "running";
    });
    await start(f);
    const expected = scenario.includes("command") ? "active_command_requires_separate_diagnosis"
      : scenario === "unknown_without_active" ? "unknown_outcome_no_automatic_recovery" : "active_or_recorded_outcome_requires_separate_diagnosis";
    assert.equal((await inspectReplay(f.labRoot, "replay")).blockingReason, expected);
    await assert.rejects(prepareReplay(f.labRoot, "replay"), new RegExp(expected));
    assert.deepEqual(await f.readRun(), state);
  });
});

test("pending retrieval tools require an external adapter and remain unchanged", async t => {
  const f = await fixture(t); await preparedOriginal(f);
  const state = await f.diagnosticState(session => {
    const attempt = session.attempts.at(-1)!;
    attempt.status = "tool_requested"; session.activeAttemptId = null;
    session.pendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", attemptId: attempt.id,
      responseSha256: hash("synthetic-tool-request"), stageId: session.stageId, inputFingerprint: attempt.inputFingerprint,
      policyArtifactId: "synthetic-policy", policySha256: hash("synthetic-policy"), tool: "literature_search",
      queries: [{ id: "synthetic-query", provider: "arxiv", query: "synthetic test only" }] };
  });
  await start(f);
  assert.equal((await inspectReplay(f.labRoot, "replay")).blockingReason, "needs_external_tool_not_installed_in_offline_lab");
  await assert.rejects(prepareReplay(f.labRoot, "replay"), /needs_external_tool_not_installed_in_offline_lab/);
  assert.deepEqual(await f.readRun(), state);
});

test("program execution with no prepared request refuses to invent an execution adapter", async t => {
  const f = await fixture(t);
  const state = await f.diagnosticState(session => { session.stageId = "program_execution"; });
  await start(f);
  assert.equal((await inspectReplay(f.labRoot, "replay")).blockingReason, "execution_adapter_not_installed_in_offline_lab");
  await assert.rejects(prepareReplay(f.labRoot, "replay"), /execution_adapter_not_installed_in_offline_lab/);
  assert.deepEqual(await f.readRun(), state);
});

test("historical clocks are explicit: backwards clocks fail, expired task/request budgets never renew", async t => {
  for (const scenario of ["backwards", "expired_task", "expired_request"] as const) await t.test(scenario, async subtest => {
    const f = await fixture(subtest);
    const original = scenario === "expired_request" ? await preparedOriginal(f, true) : f.source;
    const manifest = await f.capture();
    if (scenario === "backwards") {
      await assert.rejects(createReplay({ labRoot: f.labRoot, checkpointId: manifest.id, runId: "replay", clockAt: FROZEN_AT - 1 }), /clock cannot precede/i);
      return;
    }
    const clockAt = scenario === "expired_task" ? original.deadlineAt + 1 : original.attempts.at(-1)!.deadlineAt + 1;
    await createReplay({ labRoot: f.labRoot, checkpointId: manifest.id, runId: "replay", clockAt });
    const request = await prepareReplay(f.labRoot, "replay");
    if (scenario === "expired_request") {
      assert.equal(request.kind, "waiting_manual"); assert(request.bindingPath);
      await assert.rejects(submit(f, request.bindingPath, await f.answerFile()), /expired|budget|deadline|clock/i);
    } else assert.equal(request.kind, "no_request_prepared");
    const after = await f.readRun();
    assert.equal(after.deadlineAt, original.deadlineAt);
    assert.equal(after.totalRequests, original.totalRequests);
    assert.deepEqual(after.limits, original.limits);
    if (scenario === "expired_request") assert.equal(after.attempts.at(-1)!.deadlineAt, original.attempts.at(-1)!.deadlineAt);
    assert(after.terminal || after.stageId !== original.stageId || after.stages[original.stageId].status === "failed");
  });
});

test("source/harness identity mismatches are refused without editing real source files", async t => {
  for (const scenario of ["source", "harness", "session", "revision"] as const) await t.test(scenario, async subtest => {
    const f = await fixture(subtest); await start(f);
    const filename = path.join(f.labRoot, "runs", "replay", "run.json"), binding = await json(filename);
    if (scenario === "source") binding.version.release.fingerprint = "f".repeat(64);
    if (scenario === "harness") binding.version.harnessSha256 = "f".repeat(64);
    if (scenario === "session") binding.sessionId = "v4-other-synthetic-session";
    if (scenario === "revision") binding.initialRevision++;
    await fs.writeFile(filename, JSON.stringify(binding));
    const before = await tree(path.join(f.labRoot, "runs", "replay", "state"));
    await assert.rejects(inspectReplay(f.labRoot, "replay"), /binding checksum mismatch/);
    // Re-seal only this temporary run to exercise source/identity comparison beyond the checksum guard.
    await fs.writeFile(path.join(path.dirname(filename), "run.sha256"), hash(await fs.readFile(filename)) + "\n");
    await assert.rejects(inspectReplay(f.labRoot, "replay"), /code\/harness changed|identity differs/);
    await assert.rejects(prepareReplay(f.labRoot, "replay"), /code\/harness changed|identity differs/);
    await assert.rejects(adoptProviderInputReplay(adoptionInput(f, await f.readRun())), /code\/harness changed|identity differs/);
    assert.deepEqual(await tree(path.join(f.labRoot, "runs", "replay", "state")), before);
  });
});

test("held operation lock and invalid UTF-8 answers fail without consuming or replacing the manual request", async t => {
  const f = await fixture(t); await start(f);
  const request = await prepared(f), before = await f.readRun();
  const lock = path.join(path.dirname(request.bindingPath), "operation.lock");
  await fs.writeFile(lock, "another operation owns this lock", { flag: "wx" });
  await assert.rejects(prepareReplay(f.labRoot, "replay"), /EEXIST/);
  await assert.rejects(adoptProviderInputReplay(adoptionInput(f, before)), /EEXIST/);
  assert.equal(await fs.readFile(lock, "utf8"), "another operation owns this lock");
  await fs.unlink(lock);
  const invalid = await f.answerFile(Buffer.from([0xc3, 0x28]), "invalid-utf8.txt");
  await assert.rejects(submit(f, request.bindingPath, invalid), /encoded data|UTF-8|encoding/i);
  assert.deepEqual(await f.readRun(), before);
  await assert.rejects(fs.stat(lock), { code: "ENOENT" });
});

test("frozen requests without a target stop boundary or explicitly paused are export-only", async t => {
  for (const paused of [false, true]) await t.test(paused ? "explicitly paused" : "no target stop boundary", async subtest => {
    const f = await fixture(subtest);
    let original = await preparedOriginal(f, paused);
    if (paused) original = await f.controller.command(original.id, { requestId: "synthetic-explicit-pause", action: "pause" });
    await start(f);
    const request = await prepared(f);
    assert.equal(request.representation, "original_frozen_prepared_request");
    assert.deepEqual(await f.readRun(), original);
    await assert.rejects(submit(f, request.bindingPath, await f.answerFile(sourceAnswer(original))), /boundary|paused|single.stage|idle checkpoint/i);
    assert.deepEqual(await f.readRun(), original);
  });
});

test("explicit provider-input adoption changes only the receipt and revision, without preparing or renewing anything", async t => {
  const f = await fixture(t, true);
  await acceptedOriginal(f);
  const before = await f.controller.command(f.source.id, { requestId: "pause-for-adoption", action: "pause" });
  assert.equal(before.totalRequests, 1);
  assert(before.attempts[0].preparedInput);
  assert.equal(before.providerInputAdmissionPolicy, undefined);
  assert.equal(before.providerInputAdmissionAdoption, undefined);
  await start(f);
  const runRoot = path.join(f.labRoot, "runs", "replay"), filesBeforeInspection = await tree(runRoot);
  const inspected = await inspectReplay(f.labRoot, "replay");
  assert.deepEqual(await tree(runRoot), filesBeforeInspection, "Inspect never writes a receipt, prompt, intent or journal entry");
  assert.equal(inspected.providerInputAdmission.blockingReason, null);
  assert.equal(inspected.providerInputAdmission.expectedRevision, before.revision);
  assert.equal(inspected.providerInputAdmission.previousSessionSha256, providerInputAdmissionSnapshotSha256(before));
  assert.equal(inspected.providerInputAdmission.policyId, PROVIDER_INPUT_ADMISSION_POLICY.id);
  assert.equal(inspected.providerInputAdmission.version, PROVIDER_INPUT_ADMISSION_POLICY.version);
  const input = adoptionInput(f, before), result = await adoptProviderInputReplay(input), after = await f.readRun();
  assert.equal(after.revision, before.revision + 1);
  assert.deepEqual(result.adoption, after.providerInputAdmissionAdoption);
  assert.deepEqual(result.adoption?.binding, PROVIDER_INPUT_ADMISSION_BINDING);
  assert.equal(result.adoption?.previousSessionSha256, input.previousSessionSha256);
  assert.deepEqual(result.adoption?.previousAttemptIds, before.attempts.map(attempt => attempt.id));
  const unchanged = structuredClone(after);
  delete unchanged.providerInputAdmissionAdoption;
  unchanged.revision = before.revision;
  assert.deepEqual(unchanged, before, "Only the additive adoption receipt and revision may change");
  assert.equal(JSON.stringify(after.attempts), JSON.stringify(before.attempts));
  assert.equal(JSON.stringify(after.artifacts), JSON.stringify(before.artifacts));
  assert.equal(after.activeAttemptId, null);
  assert.equal(after.forwardOperatorPaused, true);
  assert.equal(after.totalRequests, 1);
  assert.equal(after.deadlineAt, before.deadlineAt);
  assert.deepEqual(after.stageStopBoundary, before.stageStopBoundary);
  const files = await tree(runRoot);
  assert.equal(files.filter(row => /\.(?:prompt\.txt|request\.json)$/.test(row.path)).length, 0);
  const intentFile = files.find(row => row.path.endsWith(".intent.json")); assert(intentFile);
  const intent = await json(path.join(runRoot, intentFile.path));
  assert.deepEqual(intent.input, { expectedRevision: before.revision, policyId: PROVIDER_INPUT_ADMISSION_POLICY.id,
    version: PROVIDER_INPUT_ADMISSION_POLICY.version, previousSessionSha256: input.previousSessionSha256 });
  const resultFile = files.find(row => row.path.endsWith(".result.json")); assert(resultFile);
  assert.equal((await json(path.join(runRoot, resultFile.path))).addedReservations, 0);
  assert.match((await inspectReplay(f.labRoot, "replay")).providerInputAdmission.blockingReason!, /already bound/);
  await adoptProviderInputReplay(input); // Exact controller retry is idempotent, never another adoption or request.
  assert.deepEqual(await f.readRun(), after);
  await assert.rejects(fs.stat(path.join(runRoot, "operation.lock")), { code: "ENOENT" });
});

test("provider-input adoption rejects stale or malformed bindings and records failed intent without state changes", async t => {
  const f = await fixture(t, true);
  const before = await f.controller.command(f.source.id, { requestId: "pause-for-adoption", action: "pause" });
  await start(f);
  const input = adoptionInput(f, before);
  for (const bad of [{ expectedRevision: before.revision + 1 }, { expectedRevision: -1 },
    { previousSessionSha256: "0".repeat(64) }, { previousSessionSha256: "not-a-snapshot-sha" }]) {
    await assert.rejects(adoptProviderInputReplay({ ...input, ...bad }));
    assert.deepEqual(await f.readRun(), before);
  }
  const runRoot = path.join(f.labRoot, "runs", "replay");
  const results = (await tree(runRoot)).filter(row => row.path.endsWith(".result.json"));
  assert.equal(results.length, 4);
  for (const file of results) {
    const record = await json(path.join(runRoot, file.path));
    assert.equal(record.kind, "adopt-provider-input"); assert(record.error);
    assert.equal(record.addedReservations, 0);
    assert.equal(record.after.revision, before.revision);
  }
});

test("provider-input adoption refuses active, terminal, unknown and unpaused legacy checkpoints", async t => {
  for (const scenario of ["active", "terminal", "unknown", "unpaused"] as const) await t.test(scenario, async subtest => {
    const f = await fixture(subtest, true);
    if (scenario === "active" || scenario === "unknown") await preparedOriginal(f);
    if (scenario !== "unpaused") await f.controller.command(f.source.id,
      { requestId: "synthetic-adoption-boundary", action: scenario === "terminal" ? "stop" : "pause" });
    if (scenario === "unknown") await f.diagnosticState(state => {
      state.attempts.at(-1)!.status = "outcome_unknown";
      state.activeAttemptId = null;
    });
    await start(f);
    const before = await f.readRun(), report = await inspectReplay(f.labRoot, "replay");
    assert(report.providerInputAdmission.blockingReason);
    await assert.rejects(adoptProviderInputReplay(adoptionInput(f, before)),
      /operator-paused nonterminal|terminal_checkpoint_inspection_only|unknown_outcome_no_automatic_recovery/);
    assert.deepEqual(await f.readRun(), before);
  });
});

test("creation-bound provider policy cannot be replaced through the checkpoint adoption command", async t => {
  const f = await fixture(t);
  const before = await f.controller.command(f.source.id, { requestId: "pause-for-adoption", action: "pause" });
  assert.deepEqual(before.providerInputAdmissionPolicy, PROVIDER_INPUT_ADMISSION_BINDING);
  await start(f);
  await assert.rejects(adoptProviderInputReplay(adoptionInput(f, before)), /already bound/);
  assert.deepEqual(await f.readRun(), before);
});

test("CLI exposes exact adoption commitment and requires explicit revision and snapshot arguments", async t => {
  const f = await fixture(t, true);
  const before = await f.controller.command(f.source.id, { requestId: "pause-for-adoption", action: "pause" });
  await start(f);
  const invoke = (...args: string[]) => execFileSync(process.execPath, ["--import",
    new URL("../../../server/node_modules/tsx/dist/loader.mjs", import.meta.url).href,
    fileURLToPath(new URL("./cli.ts", import.meta.url)), ...args, "--lab", f.labRoot],
  { encoding: "utf8", windowsHide: true, timeout: 30_000, stdio: "pipe" });
  const inspected = JSON.parse(invoke("inspect", "--run", "replay"));
  assert.equal(inspected.providerInputAdmission.expectedRevision, before.revision);
  assert.equal(inspected.providerInputAdmission.previousSessionSha256, providerInputAdmissionSnapshotSha256(before));
  for (const args of [[], ["--expected-revision", String(before.revision)],
    ["--expected-revision", "1.5", "--snapshot-sha256", inspected.providerInputAdmission.previousSessionSha256]]) {
    assert.throws(() => invoke("adopt-provider-input", "--run", "replay", ...args), /Missing --|Invalid --/);
    assert.deepEqual(await f.readRun(), before);
  }
  const adopted = JSON.parse(invoke("adopt-provider-input", "--run", "replay", "--expected-revision", String(before.revision),
    "--snapshot-sha256", inspected.providerInputAdmission.previousSessionSha256));
  assert.equal(adopted.state.revision, before.revision + 1);
  assert.equal(adopted.state.totalRequests, before.totalRequests);
  const after = await f.readRun();
  assert.equal(after.attempts.length, before.attempts.length);
  assert.equal(after.activeAttemptId, null);
  assert.equal(after.stageId, before.stageId);
});

async function programFixture(t: TestContext, change?: (session: V4Session) => void, clockAt?: number) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-checkpoint-test-program-adoption-"));
  const sourceRoot = path.join(root, "history"), labRoot = path.join(root, "lab"), store = storeAt(sourceRoot);
  let sends = 0;
  const provider = { mode: "simulation" as const, async complete() { sends++; throw Error("No provider permitted in policy adoption fixtures"); } };
  const seedStore: V4Store = { rootPath: "unused-memory", async create() {}, async read() { return null; }, async commit() { throw Error("No seed mutation"); } };
  const seedController = new V4Controller({ store: seedStore, stageProtocols: [manualResearchProtocol], now: () => FROZEN_AT, provider });
  const seed = await seedController.create({ seed: { synthetic: true, text: "Historical checkpoint fixture; no scientific conclusion." },
    stageProtocolId: manualResearchProtocol.id, manualProvider: model, limits: MANUAL_RESEARCH_LIMITS });
  seedController.dispose();
  // Before the independent historical store's first write; no durable creation binding is removed.
  const source = structuredClone(seed); delete source.programAmendmentPolicy;
  source.stageId = "programming_plan"; source.status = "paused"; source.forwardOperatorPaused = true;
  change?.(source);
  await store.create(source);
  const originalBytes = await tree(sourceRoot);
  const manifest = await captureCheckpoint({ labRoot, sessionRoot: path.join(sourceRoot, "sessions"), blobRoot: path.join(sourceRoot, "blobs"),
    sessionId: source.id, provenance: { fixture: "Synthetic pre-program policy journal, not a real research checkpoint" } });
  await createReplay({ labRoot, checkpointId: manifest.id, runId: "replay", ...(clockAt === undefined ? {} : { clockAt }) });
  t.after(async () => {
    try {
      assert.equal(sends, 0); assert.deepEqual(await tree(sourceRoot), originalBytes);
      for (const row of (await tree(labRoot)).filter(item => item.path.endsWith(".result.json"))) {
        const record = await json(path.join(labRoot, row.path));
        assert.equal(record.forbiddenProviderAttempts, 0); assert.equal(record.externalProviderCalls, 0);
        assert.equal(record.executionRuns, 0); assert.equal(record.retrievalRequests, 0); assert.equal(record.addedReservations, 0);
      }
    } finally {
      assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
      assert.match(path.basename(root), /^v4-checkpoint-test-program-adoption-/);
      await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  });
  return { root, sourceRoot, labRoot, source, input: { labRoot, runId: "replay", expectedRevision: source.revision,
    previousSessionSha256: programAmendmentSnapshotSha256(source) }, async readRun() {
    const value = await storeAt(path.join(labRoot, "runs", "replay", "state")).read(source.id); assert(value); return value;
  } };
}

test("program amendment checkpoint command appends only its passive policy receipt and exact inspect commitment", async t => {
  const f = await programFixture(t), before = await f.readRun(), inspected = await inspectReplay(f.labRoot, "replay");
  assert.equal(before.programAmendmentPolicy, undefined); assert.equal(before.programAmendmentAdoption, undefined);
  assert.equal(inspected.programAmendment.blockingReason, null);
  assert.equal(inspected.programAmendment.policyId, PROGRAM_AMENDMENT_POLICY.id);
  assert.equal(inspected.programAmendment.version, PROGRAM_AMENDMENT_POLICY.version);
  assert.equal(inspected.programAmendment.expectedRevision, before.revision);
  assert.equal(inspected.programAmendment.previousSessionSha256, programAmendmentSnapshotSha256(before));
  const result = await adoptProgramAmendmentReplay(f.input), after = await f.readRun();
  assert.deepEqual(result.adoption, after.programAmendmentAdoption);
  assert.deepEqual(after.programAmendmentAdoption!.binding, PROGRAM_AMENDMENT_BINDING);
  const restored = structuredClone(after); delete restored.programAmendmentAdoption; restored.revision = before.revision;
  assert.deepEqual(restored, before);
  assert.match((await inspectReplay(f.labRoot, "replay")).programAmendment.blockingReason!, /already bound/);
  await adoptProgramAmendmentReplay(f.input);
  assert.deepEqual(await f.readRun(), after);
  const records = (await tree(path.join(f.labRoot, "runs", "replay"))).filter(item => item.path.endsWith(".result.json"));
  assert.equal(records.length, 2);
  for (const row of records) assert.equal((await json(path.join(f.labRoot, "runs", "replay", row.path))).kind, "adopt-program-amendment");
});

test("program amendment checkpoint command rejects stale snapshots and obeys the exclusive operation lock", async t => {
  const f = await programFixture(t), before = await f.readRun();
  for (const bad of [{ expectedRevision: before.revision + 1 }, { expectedRevision: -1 },
    { previousSessionSha256: "0".repeat(64) }, { previousSessionSha256: "invalid" }]) {
    await assert.rejects(adoptProgramAmendmentReplay({ ...f.input, ...bad }));
    assert.deepEqual(await f.readRun(), before);
  }
  const lock = path.join(f.labRoot, "runs", "replay", "operation.lock");
  await fs.writeFile(lock, "fixture-owned-lock", { flag: "wx" });
  await assert.rejects(adoptProgramAmendmentReplay(f.input), /EEXIST/);
  assert.equal(await fs.readFile(lock, "utf8"), "fixture-owned-lock");
  assert.deepEqual(await f.readRun(), before);
  await fs.unlink(lock);
});

test("program amendment checkpoint command refuses bound, used, degraded, unpaused and post-program histories", async t => {
  const scenarios: Array<[string, (state: V4Session) => void]> = [
    ["already bound", state => { state.programAmendmentPolicy = { ...PROGRAM_AMENDMENT_BINDING }; }],
    ["plan started", state => { state.stages.programming_plan.requests = 1; state.stages.programming_plan.calls.author = 1; state.totalRequests = 1; }],
    ["plan accepted", state => { state.stages.programming_plan.status = "accepted"; }],
    ["degraded", state => { state.forwardCompletion = { outcome: "technical_stop", issues: [] }; }],
    ["unpaused", state => { state.status = "ready"; delete state.forwardOperatorPaused; }],
    ["post-program", state => { state.stageId = "computation_review"; }],
  ];
  for (const [name, change] of scenarios) await t.test(name, async subtest => {
    const f = await programFixture(subtest, change), before = await f.readRun();
    assert((await inspectReplay(f.labRoot, "replay")).programAmendment.blockingReason);
    await assert.rejects(adoptProgramAmendmentReplay(f.input));
    assert.deepEqual(await f.readRun(), before);
  });
});

test("program amendment inspect reports the fixed replay clock's task and stage expiry without renewing either", async t => {
  for (const kind of ["task", "stage"] as const) await t.test(kind, async subtest => {
    const f = await programFixture(subtest, state => {
      if (kind === "task") state.deadlineAt = FROZEN_AT + 1;
      else { state.stages.programming_plan.startedAt = FROZEN_AT; state.limits.stageMs = 1; }
    }, FROZEN_AT + 1);
    const before = await f.readRun(), inspected = await inspectReplay(f.labRoot, "replay");
    assert.equal(inspected.programAmendment.blockingReason, `program_amendment_${kind}_deadline_expired`);
    await assert.rejects(adoptProgramAmendmentReplay(f.input));
    assert.deepEqual(await f.readRun(), before);
  });
});

test("program amendment CLI requires exact policy-specific commitment and never prepares a scientific request", async t => {
  const f = await programFixture(t), before = await f.readRun();
  const invoke = (...args: string[]) => execFileSync(process.execPath, ["--import",
    new URL("../../../server/node_modules/tsx/dist/loader.mjs", import.meta.url).href,
    fileURLToPath(new URL("./cli.ts", import.meta.url)), ...args, "--lab", f.labRoot],
  { encoding: "utf8", windowsHide: true, timeout: 30_000, stdio: "pipe" });
  const inspected = JSON.parse(invoke("inspect", "--run", "replay"));
  assert.equal(inspected.programAmendment.previousSessionSha256, f.input.previousSessionSha256);
  for (const args of [[], ["--expected-revision", String(before.revision)],
    ["--expected-revision", "1.5", "--snapshot-sha256", f.input.previousSessionSha256],
    ["--expected-revision", String(before.revision), "--snapshot-sha256", inspected.providerInputAdmission.previousSessionSha256]]) {
    assert.throws(() => invoke("adopt-program-amendment", "--run", "replay", ...args));
    assert.deepEqual(await f.readRun(), before);
  }
  const result = JSON.parse(invoke("adopt-program-amendment", "--run", "replay", "--expected-revision", String(before.revision),
    "--snapshot-sha256", f.input.previousSessionSha256));
  assert.equal(result.state.revision, before.revision + 1); assert.equal(result.state.totalRequests, before.totalRequests);
  assert.equal(result.state.deadlineAt, before.deadlineAt); assert.equal(result.state.activeAttemptId, null);
  assert.equal(result.state.stageId, "programming_plan"); assert.equal(result.state.status, "paused");
  assert.equal((await f.readRun()).attempts.length, before.attempts.length);
});
