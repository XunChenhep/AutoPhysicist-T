/** Synthetic local lifecycle only: no provider dispatch, retrieval, real science or network. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore, V4StoreIntegrityError } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";
import { V4WorkspaceMetadataStore } from "../src/v4/workspaceMetadata.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { createOriginalWorkspaceRouter } from "../src/v4/originalWorkspaceRoutes.js";
import { V4_STAGE_IDS } from "../src/v4/contract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { buildForkedSession, isRecordedStageOutput } from "../src/v4/forkedCheckpoint.js";
import { projectResearchScope } from "../src/v4/scientificScope.js";
import { supplementHistoryDirectory, type SupplementHistoryInput } from "../src/v4/supplementHistory.js";
import { providedResearchTestResult, researchFixtureArtifact as artifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4Session } from "../src/v4/types.js";

const PARENT_IDS = ["data_contract:data_contract", "derivation_execution:derivation_execution", "derivation_review:derivation_review"];
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

async function fixture(t: TestContext, checkpoint = "research_target_contract") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-supplement-history-"));
  const store = new CompactSessionStore({ store: new V4SessionStore(path.join(root, "sessions")), blobs: new V4BlobStore({ rootPath: path.join(root, "blobs") }) });
  const controllers: V4Controller[] = [];
  let dispatches = 0, preparations = 0;
  const protocol = { ...manualResearchProtocol, prepare: (request: Parameters<typeof manualResearchProtocol.prepare>[0]) => {
    preparations++;
    return manualResearchProtocol.prepare(request);
  } };
  const restart = () => {
    const controller = new V4Controller({ store, stageProtocols: [protocol], provider: { mode: "simulation", complete: async () => {
      dispatches++;
      throw new Error("Synthetic supplement-history tests forbid provider dispatch.");
    } } });
    controllers.push(controller);
    return controller;
  };
  t.after(async () => {
    controllers.forEach(controller => controller.dispose());
    assert.equal(dispatches, 0);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^v4-supplement-history-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const controller = restart();
  const created = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id, dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING,
    manualProvider: fixedManualProvider("synthetic-supplement-history-author"), limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  const artifacts = researchFixtureInitialArtifacts();
  artifacts.splice(1, 0, artifact("reference_intake", { schemaVersion: "synthetic-reference-intake-v1", summary: "Synthetic checkpoint input, not a real source receipt." }));
  for (const stage of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf("idea_generation"), V4_STAGE_IDS.indexOf("program_execution"))) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    artifacts.push(...result.artifacts.map(item => artifact(item.kind, item.content, stage)));
  }
  const saved: V4Session = { ...created, revision: 1, stageId: "program_execution", status: "ready", artifacts };
  for (const stage of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf(saved.stageId))) {
    saved.stages[stage].status = "accepted";
    saved.stages[stage].acceptedArtifactIds = artifacts.filter(item => item.stageId === stage).map(item => item.id);
  }
  await store.commit(saved.id, created.revision, saved);
  const parent = (await controller.read(saved.id))!;
  const child = await controller.createForkedCheckpoint(parent.id, { expectedRevision: parent.revision, requestId: "synthetic-history-fork", fromStageId: checkpoint });
  return { root, store, controller, restart, parent, child, preparations: () => preparations };
}

function admission(child: V4Session, overrides: Partial<SupplementHistoryInput> = {}): SupplementHistoryInput {
  assert(child.forkedFrom);
  return { expectedRevision: child.revision, requestId: "admit-synthetic-history", sourceSessionId: child.forkedFrom.sourceSessionId,
    sourceRevision: child.forkedFrom.sourceRevision, sourceSnapshotSha256: child.forkedFrom.sourceSnapshotSha256, artifactIds: [...PARENT_IDS], ...overrides };
}

interface HistoryGuide { selectedArtifactIds: string[]; directory: { items: Array<{ artifactId: string; currentReadingGranted: false; currentPrimaryResourceAdmissionGranted: false }> } }
function guide(state: V4Session): HistoryGuide {
  const prepared = state.attempts.at(-1)?.preparedInput;
  assert(prepared, JSON.stringify({ status: state.status, stage: state.stageId, hold: state.dataStageHold, issues: state.repairIssues }));
  const result = prepared.responseTemplate.supplementHistory as HistoryGuide | undefined;
  assert(result, "The first request must carry the bound supplement-history guide.");
  return result;
}

function unreadAnswer(state: V4Session) {
  const selected = guide(state).selectedArtifactIds;
  return { action: "hold_history_reading", read: state.attempts.at(-1)!.preparedInput!.readArtifactIds.filter(id => !selected.includes(id)),
    reason: "Synthetic author explicitly has not read the required historical records; no scientific verdict is made.",
    historyResponses: selected.map(artifactId => ({ artifactId, readState: "unread", jsonPointer: "", quote: "", assessment: "This supplied historical record remains unread in this request." })) };
}

function submission(state: V4Session, answer: unknown) {
  const attempt = state.attempts.find(item => item.id === state.activeAttemptId);
  assert(attempt?.preparedInput);
  return { requestId: `history-answer:${attempt.id}`, attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
    promptSha256: attempt.preparedInput.promptSha256, response: JSON.stringify(answer) };
}

/** Actual workspace and HTTP wiring, bound only to loopback; credentials and external providers are forbidden. */
async function workspaceRoute(t: TestContext, f: Awaited<ReturnType<typeof fixture>>) {
  const projects = new V4WorkspaceProjects(path.join(f.root, "projects"));
  const metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(f.root, "metadata") });
  const driver = new V4AutomaticDriver({ rootPath: path.join(f.root, "automatic"), controller: f.controller, readModels: async () => [],
    resolveModel: async () => { throw new Error("Synthetic route tests forbid credential access."); } });
  const runtime = new V4OriginalWorkspaceRuntime({ controller: f.controller, projects, metadata, driver,
    readModels: async () => [], workspacePath: async () => f.root });
  t.after(() => runtime.dispose());
  const project = await projects.create(f.root, f.parent.id);
  const receipt = await projects.blobs.put(f.parent.id, Buffer.from("Synthetic recorded retrieval, not an actual retrieval."));
  await projects.update(f.parent.id, project.revision, value => {
    value.title = "Synthetic supplement history route";
    value.retrievalClaims = ["used-1", "used-2", "used-3"].map(id => ({ id, state: "recorded", receipt }));
  });
  const child = (await runtime.createForkedCheckpoint(f.parent.id,
    { expectedRevision: f.parent.revision, requestId: "http-supplement-history-fork", fromStageId: "research_target_contract" })).session!;
  const app = express(); app.use(express.json({ limit: "4mb" })); app.use("/api/v4/workspace/projects", createOriginalWorkspaceRouter(runtime));
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4/workspace/projects`;
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const request = async (id: string, body?: unknown) => {
    const response = await fetch(`${base}/${id}${body === undefined ? "" : "/supplement-history"}`,
      body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, cacheControl: response.headers.get("Cache-Control"),
      json: JSON.parse(await response.text()) as { session?: V4Session; runtime?: { busy: boolean; autoResearchEnabled: boolean }; error?: string } };
  };
  return { child, projects, metadata, driver, runtime, request };
}

test("official history admission copies only exact mechanical wrappers, preserves parent and budgets, and survives restart", async t => {
  const f = await fixture(t), before = structuredClone(f.child), parentBefore = structuredClone(f.parent);
  const input = admission(before), admitted = await f.controller.admitSupplementHistory(before.id, input);
  assert.equal(admitted.revision, before.revision + 1);
  assert.equal(admitted.stageId, "data_need_check"); assert.equal(admitted.status, "paused"); assert.equal(admitted.forwardOperatorPaused, true);
  assert.deepEqual(admitted.artifacts.slice(0, before.artifacts.length), before.artifacts);
  const appended = admitted.artifacts.slice(before.artifacts.length);
  assert.deepEqual(appended.map(item => item.kind), [...PARENT_IDS.map(() => "supplement_history_record"), "supplement_history_manifest"]);
  for (const [index, item] of appended.slice(0, -1).entries()) {
    const original = f.parent.artifacts.find(candidate => candidate.id === input.artifactIds[index])!;
    assert.equal(item.author, "local_mechanical"); assert.equal(item.stageId, before.stageId);
    assert.equal(item.content.originalArtifactJson, JSON.stringify(original));
    assert.deepEqual(JSON.parse(String(item.content.originalArtifactJson)), original);
    assert.equal(item.content.parentArtifactId, original.id); assert.equal(item.content.parentArtifactSha256, original.sha256);
    assert.equal(item.content.originalArtifactJsonSha256, sha(JSON.stringify(original)));
    assert.equal(item.content.originalArtifactBytes, Buffer.byteLength(JSON.stringify(original)));
    assert.equal(item.content.requiredResponse, true); assert.equal(isRecordedStageOutput(admitted, item), false);
    assert(!admitted.artifacts.some(candidate => candidate.id === original.id || candidate.kind === original.kind), "Historical science must never become current native science.");
  }
  assert.deepEqual(appended.at(-1)!.content.request, input);
  assert.deepEqual(admitted.stages, before.stages); assert.deepEqual(admitted.limits, before.limits); assert.deepEqual(admitted.usage, before.usage);
  assert.deepEqual(admitted.commands, before.commands); assert.deepEqual(admitted.attempts, []); assert.equal(admitted.totalRequests, 0);
  assert.equal(admitted.activeAttemptId, null); assert.equal(admitted.activeCommandKey, null); assert.equal(admitted.nextCallKind, before.nextCallKind);
  assert.equal(admitted.createdAt, before.createdAt); assert.equal(admitted.deadlineAt, before.deadlineAt); assert.equal(admitted.terminal, null);
  assert.equal(admitted.forwardCompletion, undefined); assert.deepEqual(projectResearchScope(admitted.artifacts), projectResearchScope(before.artifacts));
  assert.equal(f.preparations(), 0);
  assert.deepEqual(await f.controller.read(f.parent.id), parentBefore);
  assert.deepEqual(await f.store.read(admitted.id), admitted);
  assert.deepEqual(await f.restart().read(admitted.id), admitted);
  const directory = supplementHistoryDirectory(admitted.artifacts)!;
  assert.equal(directory.items.length, input.artifactIds.length);
  assert(directory.items.every(item => !item.currentReadingGranted && !item.currentPrimaryResourceAdmissionGranted));
});

test("the same admission replays with its original revision and exact payload; rebinding or a second admission changes nothing", async t => {
  const f = await fixture(t), input = admission(f.child);
  const first = await f.controller.admitSupplementHistory(f.child.id, input);
  assert.deepEqual(await f.controller.admitSupplementHistory(f.child.id, input), first);
  assert.deepEqual(await f.restart().admitSupplementHistory(f.child.id, input), first);
  for (const changed of [{ expectedRevision: first.revision }, { artifactIds: input.artifactIds.slice().reverse() }, { artifactIds: [input.artifactIds[0]] }]) {
    await assert.rejects(f.controller.admitSupplementHistory(first.id, { ...input, ...changed }), /request identity|immutable|different/i);
    assert.deepEqual(await f.controller.read(first.id), first);
  }
  await assert.rejects(f.controller.admitSupplementHistory(first.id, { ...input, expectedRevision: first.revision, requestId: "second-admission", artifactIds: ["program_data_preparation:program_data_preparation"] }));
  assert.deepEqual(await f.controller.read(first.id), first);
  assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
});

test("admission requires the exact saved direct-parent binding and actual selected IDs, with no caller-supplied bodies", async t => {
  const f = await fixture(t), input = admission(f.child);
  const invalid: SupplementHistoryInput[] = [
    { ...input, expectedRevision: f.child.revision + 1 },
    { ...input, sourceSessionId: f.child.id },
    { ...input, sourceRevision: input.sourceRevision + 1 },
    { ...input, sourceSnapshotSha256: "f".repeat(64) },
    { ...input, artifactIds: ["missing:parent-record"] },
    { ...input, artifactIds: [input.artifactIds[0], input.artifactIds[0]] },
    { ...input, artifactIds: [] },
    { ...input, artifactIds: PARENT_IDS.filter(id => id !== "derivation_review:derivation_review") },
    { ...input, artifacts: [{ kind: "data_contract", content: { summary: "Caller-forged historical science." } }] } as SupplementHistoryInput,
  ];
  for (const candidate of invalid) {
    await assert.rejects(f.controller.admitSupplementHistory(f.child.id, candidate));
    assert.deepEqual(await f.controller.read(f.child.id), f.child);
    assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
  }
  await assert.rejects(f.controller.admitSupplementHistory(f.parent.id, input), /direct.*parent|fork/i);
  assert.equal(f.preparations(), 0);
});

test("a parent changed since the fork cannot supply a substitute current snapshot", async t => {
  const f = await fixture(t), input = admission(f.child);
  const changed = structuredClone(f.parent); changed.revision++;
  await f.store.commit(changed.id, f.parent.revision, changed);
  await assert.rejects(f.controller.admitSupplementHistory(f.child.id, input), /source snapshot|parent snapshot/i);
  assert.deepEqual(await f.store.read(f.child.id), f.child);
  assert.deepEqual(await f.store.read(f.parent.id), changed);
  assert.equal(f.preparations(), 0);
});

test("only an unused paused fork at the first Data stages admits history; a started request closes admission", async t => {
  const f = await fixture(t, "data_need_check");
  const admitted = await f.controller.admitSupplementHistory(f.child.id, admission(f.child));
  assert.equal(admitted.stageId, "data_contract"); assert.equal(admitted.status, "paused"); assert.equal(admitted.totalRequests, 0);
  const later = await f.controller.createForkedCheckpoint(f.parent.id, { expectedRevision: f.parent.revision, requestId: "later-checkpoint", fromStageId: "data_contract" });
  await assert.rejects(f.controller.admitSupplementHistory(later.id, admission(later)));
  assert.deepEqual(await f.controller.read(later.id), later);
  const unused = await f.controller.createForkedCheckpoint(f.parent.id, { expectedRevision: f.parent.revision, requestId: "started-checkpoint", fromStageId: "research_target_contract" });
  const started = await f.controller.command(unused.id, { requestId: "first-request", action: "continue" });
  assert.equal(started.totalRequests, 1); assert.equal(started.attempts.length, 1); assert(started.activeAttemptId);
  await assert.rejects(f.controller.admitSupplementHistory(started.id, admission(started)), /unused|paused|request/i);
  assert.deepEqual(await f.controller.read(started.id), started);
  assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
});

test("the first prepared request selects all required history, while an honest unread response records a hold until explicit continue", async t => {
  const f = await fixture(t), admitted = await f.controller.admitSupplementHistory(f.child.id, admission(f.child));
  const prepared = await f.controller.command(admitted.id, { requestId: "read-historical-material", action: "continue" });
  const selected = guide(prepared), attempt = prepared.attempts.at(-1)!;
  const wrapperIds = admitted.artifacts.filter(item => item.kind === "supplement_history_record").map(item => item.id);
  assert.deepEqual(selected.selectedArtifactIds, wrapperIds);
  assert.deepEqual(selected.directory.items.map(item => item.artifactId), wrapperIds);
  assert(selected.directory.items.every(item => !item.currentReadingGranted && !item.currentPrimaryResourceAdmissionGranted));
  for (const id of wrapperIds) {
    assert(attempt.preparedInput!.readArtifactIds.includes(id), `Required history must be supplied: ${id}`);
    assert(attempt.preparedInput!.prompt.includes(id), `Required history must be shown in the prepared request: ${id}`);
  }
  assert.equal(prepared.totalRequests, 1); assert.equal(f.preparations(), 1);
  const answer = unreadAnswer(prepared);
  answer.read.push(wrapperIds[0]);
  answer.historyResponses[0] = { artifactId: wrapperIds[0], readState: "read", jsonPointer: "/content/summary",
    quote: String(f.parent.artifacts.find(item => item.id === PARENT_IDS[0])!.content.summary),
    assessment: "Read this exact historical contract summary; its status does not establish current scientific support." };
  const input = submission(prepared, answer);
  const held = await f.restart().submitManual(prepared.id, input), savedAttempt = held.attempts.find(item => item.id === attempt.id)!;
  assert.equal(savedAttempt.response, input.response); assert.equal(savedAttempt.responseSha256, sha(input.response));
  assert.equal(savedAttempt.status, "reading_recorded"); assert.equal(savedAttempt.error, null);
  assert.deepEqual(savedAttempt.preparedInput, attempt.preparedInput);
  assert.equal(held.stageId, admitted.stageId); assert.equal(held.status, "paused"); assert.equal(held.forwardOperatorPaused, true);
  assert.equal(held.dataStageHold?.recovery, "retry_preparation"); assert.equal(held.nextCallKind, "artifact_access");
  assert.equal(held.activeAttemptId, null); assert.equal(held.activeCommandKey, null); assert.equal(held.pendingWorkspaceTool, undefined);
  assert.equal(held.totalRequests, 1); assert.equal(held.attempts.length, 1); assert.equal(held.deadlineAt, admitted.deadlineAt);
  assert.deepEqual(held.limits, admitted.limits); assert.deepEqual(held.stages[held.stageId].calls, prepared.stages[prepared.stageId].calls);
  assert.deepEqual(held.stages[held.stageId].acceptedArtifactIds, []); assert.notEqual(held.stages[held.stageId].status, "accepted");
  assert.equal(held.stages.data_contract.status, "not_started"); assert.equal(held.forwardCompletion, undefined); assert.equal(held.terminal, null);
  assert.deepEqual(held.artifacts.slice(0, admitted.artifacts.length), admitted.artifacts);
  const notes = held.artifacts.slice(admitted.artifacts.length);
  assert.equal(notes.length, 1); assert.equal(notes[0].kind, "supplement_history_reading_note");
  assert.equal(notes[0].author, "externally_supplied"); assert.equal(notes[0].stageId, held.stageId);
  assert.equal(isRecordedStageOutput(held, notes[0]), false);
  assert.deepEqual(notes[0].content.readArtifactIds, answer.read);
  assert.deepEqual(notes[0].content.historyResponses, answer.historyResponses);
  assert.equal(notes[0].content.reason, answer.reason); assert.equal(notes[0].content.rawResponseSha256, sha(input.response));
  const restarted = f.restart();
  assert.deepEqual(await restarted.read(held.id), held);
  assert.deepEqual(await f.store.read(held.id), held);
  assert.deepEqual(await restarted.submitManual(held.id, input), held);
  assert.equal(f.preparations(), 1, "Readback and replay must not silently start another request.");
  assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
  const continued = await restarted.command(held.id, { requestId: "explicit-history-reading-continue", action: "continue" });
  assert.equal(continued.stageId, held.stageId); assert.equal(continued.dataStageHold, undefined); assert.equal(continued.totalRequests, 2);
  assert.equal(continued.attempts.at(-1)!.status, "waiting_manual"); assert.equal(continued.attempts.at(-1)!.kind, "artifact_access");
  assert.equal(continued.stages[held.stageId].calls.artifact_access, held.stages[held.stageId].calls.artifact_access + 1);
  assert.equal(continued.deadlineAt, held.deadlineAt); assert.equal(continued.stages[held.stageId].startedAt, held.stages[held.stageId].startedAt);
  assert.deepEqual(continued.limits, held.limits); assert.deepEqual(continued.attempts[0], savedAttempt);
  assert.deepEqual(continued.artifacts, held.artifacts); assert.equal(continued.forwardCompletion, undefined); assert.equal(continued.terminal, null);
  assert.equal(f.preparations(), 2);
});

test("malformed reading declarations cannot turn an unread history item into a recorded reading hold", async t => {
  const f = await fixture(t), admitted = await f.controller.admitSupplementHistory(f.child.id, admission(f.child));
  const prepared = await f.controller.command(admitted.id, { requestId: "inconsistent-history-read", action: "continue" });
  const answer = unreadAnswer(prepared);
  answer.read.push(answer.historyResponses[0].artifactId);
  const rejected = await f.controller.submitManual(prepared.id, submission(prepared, answer));
  assert.equal(rejected.attempts.find(item => item.id === prepared.activeAttemptId)!.status, "rejected");
  assert(!rejected.artifacts.some(item => item.kind === "supplement_history_reading_note"));
  assert.deepEqual(rejected.stages[prepared.stageId].acceptedArtifactIds, []);
  assert.equal(rejected.stageId, prepared.stageId); assert.equal(rejected.forwardCompletion, undefined); assert.equal(rejected.terminal, null);
  assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
});

test("compact store refuses changed history content even with a new hash, and refuses removal of its manifest", async t => {
  const f = await fixture(t), admitted = await f.controller.admitSupplementHistory(f.child.id, admission(f.child));
  const changed = structuredClone(admitted); changed.revision++;
  const record = changed.artifacts.find(item => item.kind === "supplement_history_record")!;
  record.content.notice = "Caller-rewritten history with a recalculated hash.";
  record.sha256 = artifact(record.kind, record.content, record.stageId, record.id).sha256;
  assert.notEqual(record.sha256, admitted.artifacts.find(item => item.id === record.id)!.sha256);
  await assert.rejects(f.store.commit(admitted.id, admitted.revision, changed), V4StoreIntegrityError);
  assert.deepEqual(await f.store.read(admitted.id), admitted);
  const removed = structuredClone(admitted); removed.revision++;
  removed.artifacts = removed.artifacts.filter(item => item.kind !== "supplement_history_manifest");
  await assert.rejects(f.store.commit(admitted.id, admitted.revision, removed), V4StoreIntegrityError);
  assert.deepEqual(await f.restart().read(admitted.id), admitted);
  assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
});

test("HTTP history admission retains paused state, project retrieval usage and scientific target; GET is passive", async t => {
  const f = await fixture(t), w = await workspaceRoute(t, f), before = w.child;
  const projectBefore = (await w.projects.read(before.id))!, parentProjectBefore = await w.projects.read(f.parent.id);
  const automaticBefore = await w.driver.read(before.id), metadataBefore = await w.metadata.read();
  const target = before.artifacts.find(item => item.kind === "research_contract_bundle")!;
  assert.equal(projectBefore.retrievalClaims!.length, 3);
  const initialRead = await w.request(before.id);
  assert.equal(initialRead.status, 200); assert.equal(initialRead.cacheControl, "no-store");
  assert.deepEqual(initialRead.json.session, before);
  const input = admission(before), response = await w.request(before.id, input);
  assert.equal(response.status, 200, JSON.stringify(response.json));
  const admitted = response.json.session!;
  assert.equal(admitted.status, "paused"); assert.equal(admitted.forwardOperatorPaused, true); assert.equal(admitted.stageId, before.stageId);
  assert.equal(admitted.totalRequests, 0); assert.deepEqual(admitted.attempts, []); assert.deepEqual(admitted.commands, []);
  assert.equal(admitted.activeAttemptId, null); assert.equal(admitted.activeCommandKey, null);
  assert.equal(response.json.runtime!.busy, false); assert.equal(response.json.runtime!.autoResearchEnabled, false);
  assert.deepEqual(admitted.artifacts.find(item => item.kind === "research_contract_bundle"), target);
  assert.deepEqual(admitted.stages, before.stages); assert.equal(admitted.deadlineAt, before.deadlineAt);
  assert.equal(admitted.artifacts.filter(item => item.kind === "supplement_history_record").length, PARENT_IDS.length);
  assert.deepEqual(await w.projects.read(before.id), projectBefore);
  assert.deepEqual(await w.projects.read(f.parent.id), parentProjectBefore);
  assert.deepEqual(await w.metadata.read(), metadataBefore); assert.deepEqual(await w.driver.read(before.id), automaticBefore);
  assert.deepEqual((await w.request(before.id)).json.session, admitted);
  assert.deepEqual((await w.request(before.id)).json.session, admitted);
  assert.deepEqual((await w.request(before.id, input)).json.session, admitted);
  assert.deepEqual(await f.store.read(before.id), admitted);
  assert.deepEqual(await w.projects.read(before.id), projectBefore); assert.deepEqual(await w.driver.read(before.id), automaticBefore);
  assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
  assert.equal(f.preparations(), 0, "HTTP admission, GET and replay never prepare a provider request.");
});

test("HTTP history admission rejects caller extras and active workspace work without modifying the saved fork", async t => {
  const f = await fixture(t), w = await workspaceRoute(t, f), before = w.child, input = admission(before);
  const projectBefore = await w.projects.read(before.id);
  const malformed = await w.request(before.id, { ...input, originalArtifactJson: "Caller-supplied history is forbidden." });
  assert.equal(malformed.status, 422); assert.match(malformed.json.error!, /requires only|no paths|supplied bodies/i);
  assert.deepEqual(await f.controller.read(before.id), before);
  let release!: () => void, entered!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const operation = w.runtime.atIdleCheckpoint(before.id, before.revision, async () => { entered(); await waiting; });
  try {
    await ready;
    const busyRead = await w.request(before.id);
    assert.equal(busyRead.status, 200); assert.equal(busyRead.json.runtime!.busy, true); assert.deepEqual(busyRead.json.session, before);
    const busy = await w.request(before.id, input);
    assert.equal(busy.status, 409); assert.match(busy.json.error!, /idle workspace|scheduled work/i);
    assert.deepEqual(await f.controller.read(before.id), before);
  } finally { release(); await operation; }
  const read = await w.request(before.id);
  assert.equal(read.json.runtime!.busy, false); assert.deepEqual(read.json.session, before);
  assert.deepEqual(await w.projects.read(before.id), projectBefore); assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
  assert.equal(f.preparations(), 0);
});

test("a later checkpoint cannot inherit supplement history, while an earlier fork remains clean and leaves its source intact", async t => {
  const f = await fixture(t), admitted = await f.controller.admitSupplementHistory(f.child.id, admission(f.child));
  const accepted = structuredClone(admitted);
  const output = providedResearchTestResult(researchFixtureRequest("data_need_check", accepted.artifacts));
  const artifacts = output.artifacts.map(item => artifact(item.kind, item.content, "data_need_check"));
  accepted.artifacts.push(...artifacts);
  accepted.revision++; accepted.stageId = "data_contract";
  accepted.stages.data_need_check.status = "accepted";
  accepted.stages.data_need_check.acceptedArtifactIds = artifacts.map(item => item.id);
  const sourceBefore = structuredClone(accepted);
  const input = { expectedRevision: accepted.revision, requestId: "nested-after-history", fromStageId: "data_need_check" };
  assert.throws(() => buildForkedSession(accepted, input, Date.now(), [f.parent]), /cannot inherit/i);
  assert.deepEqual(accepted, sourceBefore);
  const earlier = buildForkedSession(accepted, { ...input, requestId: "nested-before-history", fromStageId: "research_target_contract" }, Date.now(), [f.parent]);
  assert.equal(earlier.stageId, "data_need_check"); assert.equal(earlier.status, "paused");
  assert.equal(earlier.totalRequests, 0); assert.deepEqual(earlier.attempts, []);
  assert(!earlier.artifacts.some(item => item.kind.startsWith("supplement_history_")));
  assert.deepEqual(earlier.artifacts.find(item => item.kind === "research_contract_bundle"), sourceBefore.artifacts.find(item => item.kind === "research_contract_bundle"));
  assert.deepEqual(accepted, sourceBefore);
  assert.deepEqual(await f.controller.read(admitted.id), admitted);
  assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
  assert.equal(f.preparations(), 0);
});
