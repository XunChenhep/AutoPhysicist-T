import assert from "node:assert/strict";
import test from "node:test";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import { V4_POLICY } from "../src/v4/contract.js";
import { projectSessionSummary } from "../src/v4/workspaceViews.js";
import type { V4Artifact, V4Session, V4StageState, V4TerminalKind } from "../src/v4/types.js";
import { attachV4WorkspaceRuntime, isV4OriginalDocument, isV4OriginalSession, isV4SessionId, projectV4Session, projectV4Summary,
  type V4WorkspaceRuntime } from "../../src/v4OriginalProjection.js";
import { createV4WorkspaceProjects, type V4WorkspaceEnvelope } from "../../src/v4WorkspaceProjects.js";

const id = "v4-00000000-0000-4000-8000-000000000091";
const hash = "a".repeat(64);
function fixture(): V4Session {
  const stages = Object.fromEntries(WORKFLOW_DEFINITION.navigatorStages.map(stage => {
    const state: V4StageState = { status: stage.id === "reference_intake" ? "active" : "not_started", startedAt: null,
      requests: 0, acceptedArtifactIds: [], reason: null,
      calls: { author: 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0 } };
    return [stage.id, state];
  }));
  return { schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id,
    revision: 1, definitionSha256: hash, workflowVersion: "test", artifactProtocolVersion: V4_POLICY.artifactProtocolVersion,
    budgetVersion: "test", stageProtocolId: "manual-research-v1", stageProtocolSha256: hash,
    manualProvider: { modelId: "test-manual", contextTokens: 262144, maxOutputTokens: 32768, safetyTokens: 16384 },
    createdAt: 1000, lastObservedAt: 2000, deadlineAt: 9999999, status: "ready", stageId: "reference_intake", stages,
    limits: structuredClone(V4_POLICY.limits), totalRequests: 0,
    usage: { status: "manual_external_usage_unknown", inputTokens: null, outputTokens: null, cost: null },
    artifacts: [], attempts: [], activeAttemptId: null, activeCommandKey: null, commands: [], nextCallKind: "author",
    nextEligibleAt: 0, repairIssues: [], terminal: null };
}
function file(name = "source.tex") {
  return { fileName: name, mediaType: "application/x-tex", rawBytes: 28, text: "Formula: $\\alpha$\r\n", extraction: { pageCount: null } };
}
function seed(files: unknown[]): V4Artifact {
  return { id: "seed:source", stageId: "reference_intake", kind: "source_scope", author: "user_seed", sha256: hash,
    content: { schemaVersion: "v4-source-package-v1", files } };
}

test("fixed capacity adoption is displayed separately from the preserved historical pause and never edits science", () => {
  const session = fixture();
  session.status = "paused";
  session.revision = 45;
  session.stages[session.stageId].reason = "Original small-capacity pause; no call reserved.";
  session.capacityPolicyAdoption = { policyId: "autophysicist-deepseek-v4-fixed-v1", previousRevision: 44, adoptedAt: 3000,
    previousManualProviderSha256: hash, manualProviderSha256: "b".repeat(64),
    manualProvider: { modelId: "test-manual", contextTokens: 1000000, maxOutputTokens: 384000, safetyTokens: 32000 } };
  const before = JSON.stringify(session);
  const projected = projectV4Session(session);
  const display = projected.messages.map(message => message.content).join("\n");
  assert.match(display, /Fixed capacity adopted: 1,000,000 total context \/ 384,000 maximum output/);
  assert.match(display, /Historical pause reason \(before capacity-policy adoption\):\nOriginal small-capacity pause/);
  assert.equal(projected.v4Projection.stageReason, session.stages[session.stageId].reason);
  assert.equal(JSON.stringify(session), before);
  session.revision++;
  session.stages[session.stageId].reason = "New recorded stage issue after an explicit command.";
  const later = projectV4Session(session).messages.map(message => message.content).join("\n");
  assert.doesNotMatch(later, /Historical pause reason/);
  assert.match(later, /Recorded checkpoint issue:\nNew recorded stage issue/);
});

test("original projection preserves exact v4 stage states and does not fabricate legacy scientific artifacts", () => {
  const session = fixture();
  for (const stage of WORKFLOW_DEFINITION.navigatorStages.slice(0, 8)) session.stages[stage.id].status = "accepted";
  session.stageId = "data_need_check"; session.stages.data_need_check.status = "active";
  session.status = "paused"; session.revision = 44; session.totalRequests = 7;
  session.stages.data_need_check.reason = "Complete request exceeds pinned capacity; no call reserved.";
  session.artifacts = [seed([file()]), { id: "research_target_contract:research_contract_bundle", stageId: "research_target_contract",
    kind: "research_contract_bundle", author: "externally_supplied", sha256: hash, content: { target: { privateScience: true } } }];
  session.stages.research_target_contract.acceptedArtifactIds = [session.artifacts[1].id];
  const before = JSON.stringify(session);
  const projected = projectV4Session(session);
  assert.equal(isV4OriginalSession(projected), true);
  assert.equal(projected.workflowProjection?.stages.filter(stage => stage.status === "done").length, 8);
  assert.deepEqual(projected.workflowProjection?.stages.find(stage => stage.id === "data_need_check"), { id: "data_need_check", status: "current", statusLabel: "Current stage" });
  assert.equal(projected.v4Projection.stageId, "data_need_check");
  assert.equal(projected.v4Projection.stageReason, session.stages.data_need_check.reason);
  assert.equal(projected.workflowRevision, 44); assert.equal(projected.v4Projection.totalRequests, 7);
  assert.equal(projected.workflow.claimEvidenceContract, undefined);
  assert.equal(projected.workflow.researchTargetContractPath, undefined);
  assert.equal(projected.workflow.computationReview, undefined);
  assert.equal(projected.workflow.programRun, undefined);
  assert.deepEqual(projected.workflow.ideas, []);
  assert.deepEqual(projected.workflow.programs, []);
  assert.equal(JSON.stringify(session), before);
  assert.deepEqual(projectV4Session(session), projected, "no clock or random projection differences");
});

test("every defined v4 stage maps to an original view stage without controller routing", () => {
  for (const stage of WORKFLOW_DEFINITION.forwardWorkflow.stages) {
    const session = fixture(); session.stageId = stage.id;
    session.stages.reference_intake.status = "not_started"; session.stages[stage.id].status = "active";
    const projected = projectV4Session(session);
    assert.equal(projected.v4Projection.stageId, stage.id);
    assert.equal(projected.workflowProjection?.activeStageId, stage.id);
    assert.equal(projected.workflowProjection?.stages.find(item => item.id === stage.id)?.status, "current");
    assert.equal(WORKFLOW_DEFINITION.runtimeStageOrder.includes(projected.workflow.stage), true);
  }
});

test("not-executed, skipped, failed, and accepted remain distinct; terminal is not publication readiness", () => {
  const outcomes: V4TerminalKind[] = ["technical_stop", "cancelled", "evidence_insufficient", "invalid_premise", "manuscript_candidate"];
  for (const kind of outcomes) {
    const session = fixture(); session.status = "terminal";
    session.stages.reference_intake.status = "failed";
    session.stages.source_resolution_digest.status = "skipped";
    session.stages.source_formula_ledger.status = "not_executed";
    session.terminal = { kind, at: 1500, stageId: "reference_intake", reason: "Recorded closure only.", decisionAttemptId: null,
      subject: { kind: "source_scope", artifactId: "seed:source" }, simulation: true, publicationReady: false, reportText: "Exact closed report." };
    const projected = projectV4Session(session);
    const stages = projected.workflowProjection!.stages;
    assert.equal(stages[0].status, "failed");
    assert.equal(stages[1].statusLabel, "Skipped by recorded rule");
    assert.equal(stages[2].statusLabel, "Not executed");
    assert.equal(stages.filter(stage => stage.status === "done").length, 0);
    assert.equal(projected.v4Projection.terminalKind, kind);
    assert.match(projected.workflowProjection!.badge, /not publication approval/);
    assert.equal(projected.workflow.finalReport, undefined);
    assert.equal(projected.workflow.exportArtifact, undefined);
  }
});

test("raw accepted and rejected API strings survive verbatim; no generated program run or usage invented", () => {
  const session = fixture();
  session.attempts = ["accepted", "rejected"].map((status, index) => ({ id: `attempt-${index}`, commandKey: `command-${index}`,
    stageId: "source_resolution_digest", kind: "author", modelId: "test-manual", ownerId: "test", ownerPid: 1,
    status: status === "accepted" ? "accepted" : "rejected", inputFingerprint: hash, subject: { kind: "source_scope", artifactId: "seed:source" },
    startedAt: 1100, deadlineAt: 99999, response: index ? "  { invalid \\beta\r\n" : " {\"text\":\"\\\\alpha\",\"n\":-0}\r\n",
    responseSha256: hash, error: index ? "Malformed JSON, not accepted." : null }));
  session.totalRequests = 2;
  const projected = projectV4Session(session);
  assert.deepEqual(projected.messages.filter(message => message.toolName === "v4_raw_response").map(message => message.content), session.attempts.map(attempt => attempt.response));
  assert.equal(projected.messages.filter(message => message.toolName === "v4_raw_response").every(message => message.role === "tool"), true);
  assert.equal(projected.v4Projection.totalRequests, 2);
  assert.equal(projected.autoResearchEnabled, false); assert.equal(projected.externalDataAcquisitionEnabled, true);
  assert.deepEqual(projected.pendingCommands, []); assert.deepEqual(projected.isolatedRuns, []);
});

test("source files, PDFs, and external records use exact byte metadata and safe v4 download links", () => {
  const session = fixture();
  session.artifacts = [seed([file(), { ...file("original.pdf"), mediaType: "application/pdf", extraction: { pageCount: 8 }, rawBytes: 506497 }]),
    { id: "external:a", stageId: "literature_survey", kind: "external_evidence", author: "externally_supplied", sha256: hash,
      content: { schemaVersion: "v4-external-evidence-v1", record: { fileName: "later.tex", mediaType: "application/x-tex", rawBytes: 7, text: "article" } } }];
  const projected = projectV4Session(session);
  assert.equal(projected.documentCount, 3); assert.equal(projected.v4Projection.unknownDocumentRecords, 0);
  const [source, pdf, evidence] = projected.documents;
  assert.equal(isV4OriginalDocument(source), true);
  assert.equal(source.v4Document.rawBytes, 28); assert.equal(source.v4Document.pageCount, null);
  assert.equal(source.v4Document.charCount, "Formula: $\\alpha$\r\n".length);
  assert.equal(source.v4Document.originalHref, `/api/v4/sessions/${id}/source-files/0`);
  assert.equal(pdf.pageCount, 8); assert.equal(pdf.v4Document.rawBytes, 506497);
  assert.equal(evidence.v4Document.originalHref, null, "artifact registration JSON is not original file bytes");
  assert.equal(evidence.v4Document.uploadedAt, null); assert.equal(evidence.uploadedAt, "");
  assert.equal(evidence.v4Document.registrationHref, `/api/v4/sessions/${id}/artifacts/external%3Aa`);
  assert.equal(projected.v4Projection.artifacts.every(artifact => artifact.href.startsWith("/api/v4/")), true);
  assert.equal(projected.v4Projection.artifacts.every(artifact => artifact.accepted === false), true);
});

test("missing file metadata is unknown, not a fabricated PDF or one-file source package", () => {
  const session = fixture(); session.artifacts = [seed([{ name: "not-a-source-file" }])];
  const projected = projectV4Session(session);
  assert.deepEqual(projected.documents, []);
  assert.equal(projected.v4Projection.unknownDocumentRecords, 1);
  assert.equal(projected.v4Summary.countsKnown, false);
});

test("compact summary admits counts are unknown rather than relabeling request/artifact counts as messages/files", () => {
  const session = fixture(); session.totalRequests = 7; session.artifacts = [seed([file()])];
  const projected = projectV4Summary(projectSessionSummary(session));
  assert.equal(projected.v4Summary.countsKnown, false);
  assert.equal(projected.v4Summary.totalRequests, 7); assert.equal(projected.v4Summary.artifactCount, 1);
  assert.equal(projected.messageCount, 0); assert.equal(projected.documentCount, 0);
});

test("workspace metadata stays detached and cannot revise scientific stage, counters, or response", () => {
  const session = fixture();
  const metadata = { title: "Journal audit", updatedAt: 5000, authors: [{ id: "a", name: "A", affiliation: "B", address: "", email: "", orcid: "", fund: "" }] };
  const projected = projectV4Session(session, metadata, "E:\\work");
  assert.equal(projected.title, "Journal audit"); assert.equal(projected.updatedAt, new Date(5000).toISOString());
  assert.equal(projected.workspacePath, "E:\\work"); assert.equal(session.lastObservedAt, 2000);
  projected.authors[0].name = "Changed only in view";
  projected.workflow.topicNotes.push("View only");
  assert.equal(metadata.authors[0].name, "A");
  assert.equal(projected.v4Projection.stageId, session.stageId);
  assert.equal(projectV4Session(session, { updatedAt: 1000 }).updatedAt, new Date(2000).toISOString());
  assert.throws(() => projectV4Session(session, { updatedAt: "not-a-date" }), /Invalid workspace metadata timestamp/);
});

test("unknown stages, malformed identities, legacy sessions and mock profiles fail closed", () => {
  for (const wrongId of ["legacy-session", "v4-../../evil", "v4-", "v4-x?next=legacy", `v4-${"x".repeat(126)}`]) {
    assert.equal(isV4SessionId(wrongId), false);
    const session = fixture(); session.id = wrongId;
    assert.throws(() => projectV4Session(session));
  }
  assert.equal(isV4OriginalSession({ id, v4Projection: { engine: "v4-forward" } }), false);
  const unknown = fixture(); unknown.stageId = "invented-stage";
  assert.throws(() => projectV4Session(unknown), /Unknown v4 stage/);
  const missing = fixture(); delete missing.stages.manuscript_review;
  assert.throws(() => projectV4Session(missing), /Missing or invalid recorded stage/);
  const mock = fixture(); mock.stageProtocolId = "source-literature-offline-v1";
  assert.throws(() => projectV4Session(mock), /only identified v4 manual-research/);
});

function awaitingFixture(): V4Session {
  const session = fixture();
  session.status = "paused"; session.stageId = "source_formula_ledger"; session.totalRequests = 1;
  session.stages.reference_intake.status = "accepted"; session.stages.source_formula_ledger.status = "active";
  session.activeAttemptId = "waiting-ledger";
  session.attempts = [{ id: session.activeAttemptId, commandKey: "ledger-command", stageId: session.stageId,
    kind: "author", modelId: "test-manual", ownerId: "operator", ownerPid: 1, status: "waiting_manual", inputFingerprint: hash,
    subject: { kind: "source_scope", artifactId: "seed:source" }, startedAt: 1200, deadlineAt: 9999999,
    response: null, responseSha256: null, error: null }];
  return session;
}
function awaitingRuntime(): V4WorkspaceRuntime {
  return { busy: true, autoResearchEnabled: false, externalDataAcquisitionEnabled: false, selectedModelId: "live-relay", error: null,
    automatic: { revision: 3, dispatchCount: 1, notice: "Recorded transport only.", sessionId: id, binding: { enabled: true },
      receipts: [{ attemptId: "waiting-ledger", model: { model: "operator" }, status: "dispatching", error: null }] } };
}

test("a current live API wait overlays paused manual storage without rewriting authority or raw historical responses", () => {
  const session = awaitingFixture(), runtime = awaitingRuntime();
  session.attempts.unshift({ ...session.attempts[0], id: "prior", stageId: "source_resolution_digest", status: "accepted",
    response: '  {"equation":"\\\\alpha"}\r\n', responseSha256: hash });
  const before = JSON.stringify(session), beforeRuntime = JSON.stringify(runtime), plain = projectV4Session(session);
  const beforePlain = JSON.stringify(plain), projected = attachV4WorkspaceRuntime(plain, runtime);
  assert.equal(projected.workflowProjection!.badge, "Source Formula Ledger · Awaiting API response");
  assert.equal(projected.workflowProjection!.reason, "running");
  assert.equal(projected.workflowProjection!.stages.find(stage => stage.id === session.stageId)!.statusLabel, "Awaiting API response");
  assert.equal(isV4OriginalSession(projected), true);
  if (!isV4OriginalSession(projected)) throw new Error("Expected v4 projection.");
  assert.equal(projected.v4Projection.status, "paused");
  assert.equal(projected.v4Summary.status, "paused");
  assert.equal(projected.v4Projection.activeAttemptStatus, "waiting_manual");
  assert.equal(projected.v4Projection.totalRequests, 1); assert.equal(projected.workflowRevision, session.revision);
  const checkpoint = projected.messages.find(message => message.toolName === "v4_checkpoint_projection")!;
  const originalCheckpoint = plain.messages.find(message => message.toolName === "v4_checkpoint_projection")!;
  assert.match(checkpoint.content, /^Source Formula Ledger · Awaiting API response\n/);
  assert.equal(checkpoint.content.slice(checkpoint.content.indexOf("\n")), originalCheckpoint.content.slice(originalCheckpoint.content.indexOf("\n")));
  assert.deepEqual(projected.messages.filter(message => message.toolName !== "v4_checkpoint_projection"), plain.messages.filter(message => message.toolName !== "v4_checkpoint_projection"));
  assert.equal(projected.messages.find(message => message.toolName === "v4_raw_response")!.content, session.attempts[0].response);
  assert.equal(JSON.stringify(session), before); assert.equal(JSON.stringify(runtime), beforeRuntime); assert.equal(JSON.stringify(plain), beforePlain);
});

test("stopped bindings, missing live ownership, wrong or duplicate receipts and unrelated attempts cannot hide a pause", () => {
  const cases: Array<(session: V4Session, runtime: V4WorkspaceRuntime) => void> = [
    (_session, runtime) => { runtime.automatic!.binding!.enabled = false; },
    (_session, runtime) => { runtime.automatic!.binding = null; },
    (_session, runtime) => { runtime.busy = false; },
    (_session, runtime) => { runtime.error = "Pause is being recorded."; },
    (_session, runtime) => { runtime.automatic!.sessionId = "v4-other-project"; },
    (_session, runtime) => { delete runtime.automatic!.sessionId; },
    (_session, runtime) => { runtime.automatic!.receipts[0].attemptId = "prior-stage-attempt"; },
    (_session, runtime) => { runtime.automatic!.receipts.push({ ...runtime.automatic!.receipts[0] }); },
    (_session, runtime) => { runtime.automatic!.receipts[0].status = "outcome_unknown"; },
    (_session, runtime) => { runtime.automatic!.receipts[0].status = "response_recorded"; },
    (_session, runtime) => { runtime.automatic!.receipts[0].error = "Interrupted"; },
    (session) => { session.attempts[0].status = "response_recorded"; },
    (session) => { session.attempts[0].stageId = "source_resolution_digest"; },
    (session) => { session.activeAttemptId = null; },
  ];
  for (const change of cases) {
    const session = awaitingFixture(), runtime = awaitingRuntime(); change(session, runtime);
    const before = JSON.stringify(session), view = attachV4WorkspaceRuntime(projectV4Session(session), runtime);
    assert.equal(view.workflowProjection!.badge, "Source Formula Ledger · Paused");
    assert.match(view.messages.find(message => message.toolName === "v4_checkpoint_projection")!.content, /^Source Formula Ledger · paused\n/);
    assert.equal(JSON.stringify(session), before);
  }
});

test("runtime-only updates remove a stale awaiting overlay and terminal cancellation always wins", () => {
  const session = awaitingFixture(), runtime = awaitingRuntime(), plain = projectV4Session(session);
  const awaiting = attachV4WorkspaceRuntime(plain, runtime);
  runtime.automatic!.binding!.enabled = false;
  const paused = attachV4WorkspaceRuntime(awaiting, runtime);
  assert.equal(paused.workflowProjection!.badge, "Source Formula Ledger · Paused");
  assert.deepEqual(paused.messages, plain.messages);
  assert.equal(paused.workflowProjection!.stages.find(stage => stage.id === session.stageId)!.statusLabel, "Current stage");
  for (const kind of ["technical_stop", "cancelled", "evidence_insufficient", "invalid_premise", "manuscript_candidate"] as const) {
    const closed = awaitingFixture(); closed.status = "terminal";
    closed.terminal = { kind, at: 2000, stageId: closed.stageId, reason: "Recorded closure", decisionAttemptId: null,
      subject: { kind: "source_scope", artifactId: "seed:source" }, simulation: true, publicationReady: false, reportText: "Exact report" };
    const base = projectV4Session(closed), displayed = attachV4WorkspaceRuntime(base, awaitingRuntime());
    assert.deepEqual(displayed.workflowProjection, base.workflowProjection); assert.deepEqual(displayed.messages, base.messages);
    assert.doesNotMatch(displayed.workflowProjection!.badge, /Awaiting|Running|Paused/);
  }
});

test("the actual workspace envelope pipeline applies a live wait and removes it on a same-revision pause read", async () => {
  const session = awaitingFixture();
  let envelope: V4WorkspaceEnvelope = { session, runtime: awaitingRuntime(), draft: null };
  let writes = 0;
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async data => projectV4Session(data),
    read: async <T>(_url: string, init: RequestInit = {}) => {
      if (init.method && init.method !== "GET") writes++;
      return structuredClone(envelope) as T;
    } });
  const running = await client.get(id);
  assert.equal(running.workflowProjection!.badge, "Source Formula Ledger · Awaiting API response");
  envelope = structuredClone(envelope); envelope.runtime.automatic!.binding!.enabled = false;
  const paused = await client.get(id);
  assert.equal(paused.workflowProjection!.badge, "Source Formula Ledger · Paused");
  assert.equal(paused.workflowRevision, running.workflowRevision);
  assert.equal(writes, 0);
});

test("registered source roles and all acquisition origins retain exact provenance without inventing upload timestamps", () => {
  const session = fixture(), retrievedAt = "2026-09-08T14:05:06.789+02:00", sourceUrl = "https://export.arxiv.org/e-print/2512.01836v1";
  const inputs = [
    { ...file("main.tex"), role: "source", provenance: { origin: "program_acquisition", sourceUrl, retrievedAt } },
    { ...file("ref.bib"), role: "source", provenance: { origin: "program_acquisition", sourceUrl, retrievedAt } },
    { ...file("00README.json"), role: "supporting", provenance: { origin: "program_acquisition", sourceUrl, retrievedAt } },
    { ...file("upload.tex"), role: "source", provenance: { origin: "operator_upload", sourceUrl, retrievedAt } },
    { ...file("injected.tex"), role: "source", provenance: { origin: "injected_test_acquisition", sourceUrl, retrievedAt } },
  ];
  session.artifacts = [seed(inputs)];
  const before = JSON.stringify(session), projected = projectV4Session(session);
  for (const [index, document] of projected.documents.entries()) {
    assert.equal(document.v4Document.sourceRole, inputs[index].role);
    assert.equal(document.v4Document.acquisitionOrigin, inputs[index].provenance.origin);
    assert.equal(document.v4Document.sourceUrl, sourceUrl); assert.equal(document.v4Document.retrievedAt, retrievedAt);
    assert.equal(document.v4Document.retrievalTimeStatus, "recorded");
    assert.equal(document.v4Document.registeredAt, session.createdAt);
    assert.equal(document.v4Document.uploadedAt, null); assert.equal(document.uploadedAt, "");
    assert.equal(document.v4Document.originalHref, `/api/v4/sessions/${id}/source-files/${index}`);
    assert.ok(document.sourceResolutionNote!.includes(retrievedAt));
    assert.match(document.sourceResolutionNote!, /not the retrieval or per-file upload time/);
  }
  assert.match(projected.documents[0].sourceResolutionNote!, /Retrieved by AutoPhysicist.*Primary source role.*Recorded retrieval time/);
  assert.match(projected.documents[2].sourceResolutionNote!, /Supporting package member \(inventory only; not admitted scientific evidence\)/);
  assert.match(projected.documents[3].sourceResolutionNote!, /Operator-uploaded source.*Operator-reported retrieval time/);
  assert.match(projected.documents[4].sourceResolutionNote!, /Injected test acquisition; not live retrieval.*Recorded test retrieval time/);
  assert.equal(JSON.stringify(session), before);
});

test("missing or invalid provenance times stay unknown and never fall back to session registration time", () => {
  const session = fixture();
  const inputs = [
    { ...file("missing.tex"), role: "source", provenance: { origin: "program_acquisition" } },
    ...["not-a-date", "2026-02-30T14:05:06Z", "2026-09-08", "2026-09-08T24:00:00Z", 1788875882].map((retrievedAt, index) =>
      ({ ...file(`invalid-${index}.tex`), role: "supporting", provenance: { origin: "program_acquisition", retrievedAt } })),
    file("historical-no-provenance.tex"),
  ];
  session.artifacts = [seed(inputs)];
  const before = JSON.stringify(session), projected = projectV4Session(session);
  assert.equal(projected.documents[0].v4Document.retrievalTimeStatus, "not_recorded");
  assert.match(projected.documents[0].sourceResolutionNote!, /Retrieval time not recorded/);
  for (const document of projected.documents.slice(1, -1)) {
    assert.equal(document.v4Document.retrievedAt, null); assert.equal(document.v4Document.retrievalTimeStatus, "invalid");
    assert.match(document.sourceResolutionNote!, /timestamp is invalid; no replacement was inferred/);
  }
  const historical = projected.documents.at(-1)!;
  assert.equal(historical.v4Document.acquisitionOrigin, null); assert.equal(historical.v4Document.sourceRole, null);
  assert.match(historical.sourceResolutionNote!, /acquisition origin not recorded.*Source role not recorded/);
  assert.doesNotMatch(historical.sourceResolutionNote!, /Retrieved by AutoPhysicist|Operator-uploaded source/);
  assert.equal(JSON.stringify(session), before);
});
