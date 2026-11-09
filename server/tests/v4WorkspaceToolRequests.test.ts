/** Operational permission/budget tests. All source, search and model content is explicitly synthetic. */
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { fingerprintForSession, stageContract } from "../src/v4/contract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { validateManualLiterature } from "../src/v4/manualLiteratureStage.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { retrieveLiveLiterature, type LiveLiteratureResult } from "../src/v4/liveLiterature.js";
import { parseWorkspaceToolRequest, validateWorkspaceToolReceipts, workspaceToolPolicyRecord, workspaceToolReceiptBinding, workspaceToolResponseGuide } from "../src/v4/workspaceToolRequests.js";
import type { V4BudgetLimits, V4ProviderRequest, V4Session, V4StageResult, V4WorkspaceToolOutcome } from "../src/v4/types.js";
import { providedSourceTestResult } from "./helpers/v4ProvidedSourceFixture.js";
import { workspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";
import { hasForwardRuntimePolicy, remainingTaskRequests, stageCallLimit } from "../src/v4/forwardRuntimePolicy.js";
import { providerInputAdmissionForAttempt } from "../src/v4/providerInputAdmission.js";

const source = String.raw`\documentclass{article}\begin{document}
Synthetic fixture only. Define \(q\) and \(r\). \begin{equation}q=2r.\end{equation}
No real paper, actual literature search or scientific finding is supplied.\end{document}`;
const zeroFeed = '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>0</opensearch:totalResults></feed>';
function requestFor(session: V4Session): V4ProviderRequest {
  const attempt = session.attempts.find(item => item.id === session.activeAttemptId); assert(attempt?.preparedInput, `${session.stageId}: ${session.repairIssues}`);
  // The real controller prepares before charging this reservation. Recreate that
  // same operational context, rather than omitting budget facts from the fixture.
  const beforeReservation = structuredClone(session), stage = beforeReservation.stages[attempt.stageId];
  beforeReservation.totalRequests--; stage.requests--; stage.calls[attempt.kind]--;
  const providerInputPolicy = providerInputAdmissionForAttempt(session, attempt);
  return { stageProtocolId: session.stageProtocolId, sessionId: session.id, attemptId: attempt.id, stageId: session.stageId, kind: attempt.kind,
    ...(providerInputPolicy ? { providerInputAdmissionPolicy: providerInputPolicy } : {}),
    ...(session.forwardRuntimePolicy ? { forwardRuntimePolicy: session.forwardRuntimePolicy } : {}),
    ...(session.responseRecoveryPolicy ? { responseRecoveryPolicy: session.responseRecoveryPolicy } : {}),
    ...(session.stageContinuityPolicy ? { stageContinuityPolicy: session.stageContinuityPolicy } : {}),
    ...(session.evidenceIntegrityPolicy ? { evidenceIntegrityPolicy: session.evidenceIntegrityPolicy } : {}),
    ...(session.contextRecoveryPolicy ? { contextRecoveryPolicy: session.contextRecoveryPolicy } : {}),
    ...(session.contextAdmissionPolicy ? { contextAdmissionPolicy: session.contextAdmissionPolicy,
      contextRiskProbeUsed: session.attempts.some(a => a.id !== attempt.id && a.stageId === session.stageId && a.preparedInput?.contextAdmission?.mode === "bounded_risk_probe") } : {}),
    ...(session.forwardCompletion ? { forwardCompletion: session.forwardCompletion } : {}),
    ...(session.flowHardeningPolicy ? { flowHardeningPolicy: session.flowHardeningPolicy } : {}),
    ...(session.contextEconomyPolicy ? { contextEconomyPolicy: session.contextEconomyPolicy } : {}),
    ...(session.contributionEvidencePolicy ? { contributionEvidencePolicy: session.contributionEvidencePolicy } : {}),
    ...(attempt.workspaceRetrievalBudget ? { workspaceRetrievalBudget: attempt.workspaceRetrievalBudget } : {}),
    remainingReadingBudget: {
      requests: Math.min(hasForwardRuntimePolicy(beforeReservation) ? remainingTaskRequests(beforeReservation, attempt.stageId, attempt.kind)
        : beforeReservation.limits.taskRequests - beforeReservation.totalRequests, beforeReservation.limits.stageRequests - stage.requests),
      artifactAccess: stageCallLimit(beforeReservation, "artifact_access", attempt.stageId) - stage.calls.artifact_access,
      scientificRepairs: stageCallLimit(beforeReservation, "scientific_repair", attempt.stageId) - stage.calls.scientific_repair,
    },
    modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject, artifacts: session.artifacts,
    requiredArtifactKinds: stageContract(session.stageId).requiredArtifactKinds, repairIssues: session.repairIssues,
    signal: new AbortController().signal, preparedInput: attempt.preparedInput, manualProvider: session.manualProvider };
}
function submission(session: V4Session, response: unknown) {
  const request = requestFor(session);
  return { requestId: `answer:${request.attemptId}`, attemptId: request.attemptId, inputFingerprint: request.inputFingerprint,
    promptSha256: request.preparedInput!.promptSha256, response: typeof response === "string" ? response : JSON.stringify(response) };
}
function toolEnvelope(session: V4Session) {
  const request = requestFor(session), policy = request.artifacts.findLast(item => (item.content.record as Record<string, unknown>)?.schemaVersion === "v4-workspace-tool-policy-v1")!;
  return { schemaVersion: "v4-workspace-tool-request-v1", stageId: request.stageId, inputFingerprint: request.inputFingerprint,
    policyArtifactId: policy.id, policySha256: policy.sha256, tool: "literature_search", queries: [{ id: "synthetic-query", provider: "arxiv", query: 'ti:"Synthetic fixture only"', maxResults: 1 }] };
}
async function fixture(t: TestContext, limits: Partial<V4BudgetLimits> = {}, policy: "engine" | "operator" | "disabled" | "absent" = "engine") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-workspace-tools-test-")); let at = 1_800_000_000_000, commands = 0;
  const store = new V4SessionStore(path.join(root, "sessions"));
  const makeController = () => new V4Controller({ store, now: () => at, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => { throw new Error("No provider dispatch is allowed in these controller tests."); } } });
  const controller = makeController(), restarted: V4Controller[] = [];
  let session = await controller.create({ seed: await buildSourcePackage({ files: [{ fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(source).toString("base64") }] }),
    stageProtocolId: manualResearchProtocol.id, manualProvider: fixedManualProvider("test-only-tool-author"), limits: { ...MANUAL_RESEARCH_LIMITS, ...limits } });
  session = await controller.command(session.id, { requestId: "mechanical-intake", action: "continue" });
  for (const stage of ["source_resolution_digest", "source_formula_ledger"]) {
    session = await controller.command(session.id, { requestId: `prepare:${stage}`, action: "continue" });
    const request = requestFor(session);
    session = await controller.submitManual(session.id, submission(session, providedSourceTestResult(request, manualSourceContext(request))));
    assert.equal(session.stages[stage].status, "accepted", session.repairIssues.join("; "));
  }
  if (policy !== "absent") session = await controller.appendEvidence(session.id, { requestId: "workspace-policy", inputFingerprint: fingerprintForSession(session),
    content: workspaceToolPolicyRecord(policy !== "disabled") }, policy !== "operator");
  const id = session.id;
  const prepare = async () => controller.command(id, { requestId: `prepare:literature:${++commands}`, action: "continue" });
  const ask = async () => { const prepared = await prepare(); const input = submission(prepared, toolEnvelope(prepared)); return { prepared, input, pending: await controller.submitManual(id, input) }; };
  const receipt = async (outcome: V4WorkspaceToolOutcome, full = true, requestFailure = false) => {
    let state = (await controller.read(id))!;
    const pending = state.pendingWorkspaceTool!; assert(pending);
    const binding = workspaceToolReceiptBinding(pending, outcome);
    const sourceScopeSha256 = String(state.artifacts.find(item => item.kind === "source_seed")!.content.sourceScopeSha256);
    const result = full ? await retrieveLiveLiterature({ sourceScopeSha256, queries: pending.queries }, { transport: { mode: "injected_test", send: async () => {
      if (requestFailure) throw new Error("Synthetic no-response failure; no live network.");
      return new Response(zeroFeed);
    } } }) : null;
    const rootRecord = { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", workspaceToolBinding: binding,
      ...(result ? { retrievalResult: result } : { failure: "Synthetic operational failure; no provider request or scientific verdict." }) };
    const records = [rootRecord, ...(result?.evidenceRecords ?? []).map(item => ({ ...item, workspaceToolBinding: binding }))];
    const ids: string[] = [];
    for (const [index, record] of records.entries()) {
      const before = new Set(state.artifacts.map(item => item.id));
      state = await controller.appendEvidence(id, { requestId: `tool-receipt:${pending.attemptId}:${index}`, inputFingerprint: fingerprintForSession(state), content: record }, true);
      ids.push(state.artifacts.find(item => !before.has(item.id))!.id);
    }
    return { state, result, input: { attemptId: pending.attemptId, responseSha256: pending.responseSha256, inputFingerprint: fingerprintForSession(state), receiptArtifactIds: ids, outcome } };
  };
  t.after(async () => { controller.dispose(); restarted.forEach(item => item.dispose()); assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-workspace-tools-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  return { controller, id, prepare, ask, receipt, advance: (milliseconds: number) => { at += milliseconds; }, restart: () => { const next = makeController(); restarted.push(next); return next; } };
}

test("workspace tool: saved operational budget survives pause, restart and continuation without changing the original request", async t => {
  const f = await fixture(t), before = (await f.controller.read(f.id))!;
  const prepared = await f.controller.command(f.id, { requestId: "budget-prepare", action: "continue" }, { workspaceRetrievalBudget: workspaceRetrievalBudget(3) });
  const original = prepared.attempts.at(-1)!;
  assert.deepEqual(original.workspaceRetrievalBudget, workspaceRetrievalBudget(3));
  assert.deepEqual(original.preparedInput!.workspaceRetrievalBudget, workspaceRetrievalBudget(3));
  assert.equal(original.inputFingerprint, fingerprintForSession(before), "Operational counts do not rewrite scientific input identity.");
  await f.controller.command(f.id, { requestId: "budget-pause", action: "pause" });
  const restarted = f.restart();
  const resumed = await restarted.command(f.id, { requestId: "budget-resume", action: "continue" }, { workspaceRetrievalBudget: workspaceRetrievalBudget(4) });
  assert.equal(resumed.totalRequests, prepared.totalRequests);
  assert.deepEqual(resumed.attempts.at(-1)!.preparedInput, original.preparedInput);
  assert.deepEqual(resumed.attempts.at(-1)!.workspaceRetrievalBudget, workspaceRetrievalBudget(3));
  assert.equal((await restarted.submitManual(f.id, submission(resumed, toolEnvelope(resumed)))).attempts.at(-1)!.status, "tool_requested");
  await restarted.completeWorkspaceTool(f.id, (await f.receipt("failed", false)).input);
  const next = await restarted.command(f.id, { requestId: "budget-next", action: "continue" }, { workspaceRetrievalBudget: workspaceRetrievalBudget(4) });
  assert.deepEqual(next.attempts.at(-1)!.preparedInput!.workspaceRetrievalBudget, workspaceRetrievalBudget(4));
  assert.equal(next.attempts.at(-1)!.preparedInput!.responseTemplate.workspaceToolCapability, undefined);
});

test("workspace tool: malformed operational budget is rejected before any reservation", async t => {
  const f = await fixture(t), before = (await f.controller.read(f.id))!;
  await assert.rejects(f.controller.command(f.id, { requestId: "bad-budget", action: "continue" },
    { workspaceRetrievalBudget: { limit: 4, used: 4, remaining: 1 } }), /exact workspace retrieval snapshot/);
  assert.deepEqual(await f.controller.read(f.id), before);
});

test("workspace tool: actual Literature prompt can plan without prior literature; raw-first request is not scientific acceptance and blocks further reservation", async t => {
  const f = await fixture(t), { prepared, input, pending } = await f.ask();
  const request = requestFor(prepared), attempt = pending.attempts.at(-1)!;
  assert(request.preparedInput!.responseTemplate.workspaceToolCapability); assert.match(request.preparedInput!.prompt, /OPTIONAL WORKSPACE LITERATURE TOOL/);
  assert.equal(prepared.artifacts.filter(item => (item.content.record as Record<string, unknown>)?.category === "literature_document").length, 0);
  assert.equal(attempt.response, input.response); assert.equal(attempt.status, "tool_requested"); assert(attempt.manualSubmission);
  assert.equal(pending.stageId, "literature_survey"); assert.equal(pending.stages.literature_survey.status, "active");
  assert.equal(pending.stages.literature_survey.acceptedArtifactIds.length, 0); assert.deepEqual(pending.artifacts, prepared.artifacts);
  assert.equal(pending.totalRequests, 3); assert.equal(pending.activeAttemptId, null); assert.equal(pending.nextCallKind, "artifact_access");
  const preflight = await f.controller.preflightWorkspaceTool(f.id); assert(preflight.remainingMs > 0); assert.deepEqual(preflight.pending, pending.pendingWorkspaceTool);
  for (const action of ["continue", "auto", "recover"] as const) assert.deepEqual(await f.controller.command(f.id, { requestId: `blocked:${action}`, action }), pending);
  assert.deepEqual(await f.controller.submitManual(f.id, input), pending, "An identical raw response is a passive replay.");
  assert.deepEqual(await f.restart().read(f.id), pending, "Restart retains the exact frozen prompt and operational barrier.");
  await assert.rejects(f.controller.appendEvidence(f.id, { requestId: "operator-during-tool", inputFingerprint: fingerprintForSession(pending), content: { text: "unrelated" } }), /pending workspace tool/);
  const paused = await f.controller.command(f.id, { requestId: "pause-tool", action: "pause" }); assert.equal(paused.status, "paused"); assert(paused.pendingWorkspaceTool);
  const stopped = await f.controller.command(f.id, { requestId: "stop-tool", action: "stop" }); assert.equal(stopped.terminal?.kind, "cancelled"); assert.equal(stopped.totalRequests, 3);
});

test("workspace tool: strict envelope, exact policy/read binding and old prepared inputs cannot obtain an implicit capability", async t => {
  const f = await fixture(t), prepared = await f.prepare(), request = requestFor(prepared), valid = toolEnvelope(prepared);
  for (const invalid of [ { ...valid, stageId: "idea_generation" }, { ...valid, inputFingerprint: "f".repeat(64) }, { ...valid, policySha256: "f".repeat(64) },
    { ...valid, artifacts: [] }, { ...valid, disposition: "advance" }, { ...valid, tool: "execute_code" },
    { ...valid, queries: [valid.queries[0], valid.queries[0]] }, { ...valid, queries: [{ ...valid.queries[0], maxResults: 11 }] },
    { ...valid, queries: [{ ...valid.queries[0], provider: "arbitrary-url" }] }, { ...valid, queries: [] } ])
    assert.throws(() => parseWorkspaceToolRequest(JSON.stringify(invalid), request));
  const old = { ...request, preparedInput: structuredClone(request.preparedInput!) }; delete old.preparedInput.responseTemplate.workspaceToolCapability;
  assert.throws(() => parseWorkspaceToolRequest(JSON.stringify(valid), old), /frozen request/);
  const unread = { ...request, preparedInput: { ...request.preparedInput!, readArtifactIds: request.preparedInput!.readArtifactIds.filter(id => id !== valid.policyArtifactId) } };
  assert.throws(() => parseWorkspaceToolRequest(JSON.stringify(valid), unread), /capability/);
  assert.equal(parseWorkspaceToolRequest('{"schemaVersion":"autophysicist-v4-stage-result-v1"}', request), null);
  assert.equal(workspaceToolResponseGuide({ ...request, stageId: "data_need_check" }, request.preparedInput!.readArtifactIds), null);
  for (const stageId of ["literature_survey", "novelty_context_check", "journal_fit_review"])
    assert(workspaceToolResponseGuide({ ...request, stageId }, request.preparedInput!.readArtifactIds));
  const policy = request.artifacts.find(item => item.id === valid.policyArtifactId)!;
  const revoked = { ...policy, id: "later-disabled-policy", content: { ...policy.content, record: workspaceToolPolicyRecord(false) } };
  assert.equal(workspaceToolResponseGuide({ ...request, artifacts: [...request.artifacts, revoked] }, [...request.preparedInput!.readArtifactIds, revoked.id]), null);
  assert(workspaceToolResponseGuide({ ...request, artifacts: [...request.artifacts, revoked] }, request.preparedInput!.readArtifactIds), "An unread future revocation cannot rewrite a frozen prompt; current runtime permission remains separately checked.");
  const full = { ...request, artifacts: [...request.artifacts, ...Array.from({ length: 63 }, (_, index) => ({ ...policy, id: `synthetic-filled:${index}` }))] };
  assert.equal(workspaceToolResponseGuide(full, request.preparedInput!.readArtifactIds), null, "No new tool capability without a root receipt slot.");
  const rejected = await f.controller.submitManual(f.id, submission(prepared, { ...valid, artifacts: [] }));
  assert.equal(rejected.pendingWorkspaceTool, undefined); assert.equal(rejected.nextCallKind, "format_repair"); assert.equal(rejected.attempts.at(-1)!.status, "rejected");
});

test("workspace tool: disabled, missing and operator-forged policies retain the normal scientific-response path", async t => {
  for (const policy of ["absent", "disabled", "operator"] as const) await t.test(policy, async sub => {
    const f = await fixture(sub, {}, policy), prepared = await f.prepare(), request = requestFor(prepared);
    assert.deepEqual(request.responseRecoveryPolicy, prepared.responseRecoveryPolicy, "Reconstructed requests preserve the exact creation-bound policy, including absence.");
    assert.deepEqual(request.stageContinuityPolicy, prepared.stageContinuityPolicy, "Reconstructed requests preserve the exact creation-bound continuity policy, including absence.");
    assert.deepEqual(request.evidenceIntegrityPolicy, prepared.evidenceIntegrityPolicy, "Reconstructed requests preserve the exact creation-bound evidence policy, including absence.");
    assert.deepEqual(request.providerInputAdmissionPolicy, providerInputAdmissionForAttempt(prepared, { id: request.attemptId }), "Reconstructed requests preserve effective provider admission for this exact attempt.");
    assert.equal(request.preparedInput!.responseTemplate.workspaceToolCapability, undefined);
    assert(!request.preparedInput!.prompt.includes("OPTIONAL WORKSPACE LITERATURE TOOL"));
    assert.deepEqual(manualResearchProtocol.prepare(request), request.preparedInput, "Preparing the same off-path input remains byte-deterministic.");
    const policyArtifact = prepared.artifacts.find(item => (item.content.record as Record<string, unknown>)?.schemaVersion === "v4-workspace-tool-policy-v1");
    const forged = { schemaVersion: "v4-workspace-tool-request-v1", stageId: request.stageId, inputFingerprint: request.inputFingerprint,
      policyArtifactId: policyArtifact?.id ?? "not-admitted", policySha256: policyArtifact?.sha256 ?? "a".repeat(64), tool: "literature_search",
      queries: [{ id: "forged", provider: "arxiv", query: "all:untrusted" }] };
    const result = await f.controller.submitManual(f.id, submission(prepared, forged)); assert.equal(result.pendingWorkspaceTool, undefined); assert.equal(result.nextCallKind, "format_repair");
  });
});

test("workspace tool: complete exact receipts clear only the operational barrier; the next real reservation consumes artifact_access", async t => {
  const f = await fixture(t); await f.ask(); const { state, input } = await f.receipt("completed");
  for (const mutate of [
    (items: V4Session["artifacts"]) => { items.find(item => item.id === input.receiptArtifactIds[0])!.content.admission = "operator_supplied"; },
    (items: V4Session["artifacts"]) => { const root = items.find(item => item.id === input.receiptArtifactIds[0])!.content.record as { retrievalResult: LiveLiteratureResult }; root.retrievalResult.receipt.queries[0].query = "unrequested query"; },
    (items: V4Session["artifacts"]) => { const root = items.find(item => item.id === input.receiptArtifactIds[0])!.content.record as { retrievalResult: LiveLiteratureResult }; root.retrievalResult.receipt.sourceScopeSha256 = "f".repeat(64); },
    (items: V4Session["artifacts"]) => { const raw = items.find(item => item.id === input.receiptArtifactIds[1])!.content.record as Record<string, unknown>; raw.text = "changed bytes"; },
    (items: V4Session["artifacts"]) => { const root = items.find(item => item.id === input.receiptArtifactIds[0])!.content.record as { retrievalResult: { evidenceRecords: Record<string, unknown>[] } }; root.retrievalResult.evidenceRecords[0].accessLevel = "full_text"; },
  ]) { const changed = structuredClone(state.artifacts); mutate(changed); assert.throws(() => validateWorkspaceToolReceipts(state.pendingWorkspaceTool!, "completed", changed, input.receiptArtifactIds)); }
  await assert.rejects(f.controller.completeWorkspaceTool(f.id, { ...input, receiptArtifactIds: input.receiptArtifactIds.slice(0, 1) }), /complete|inventory|returned/);
  await assert.rejects(f.controller.completeWorkspaceTool(f.id, { ...input, inputFingerprint: "f".repeat(64) }), /different pending/);
  const completed = await f.controller.completeWorkspaceTool(f.id, input);
  assert.equal(completed.pendingWorkspaceTool, undefined); assert.equal(completed.totalRequests, state.totalRequests);
  assert.equal(completed.stages.literature_survey.status, "active"); assert.equal(completed.attempts.at(-1)!.status, "tool_requested");
  assert.equal(completed.attempts.at(-1)!.workspaceToolCompletion!.outcome, "completed"); assert.equal(completed.nextCallKind, "artifact_access");
  assert.deepEqual(await f.controller.completeWorkspaceTool(f.id, input), completed);
  await assert.rejects(f.controller.completeWorkspaceTool(f.id, { ...input, outcome: "failed" }), /different immutable completion/);
  const prepared = await f.prepare(), request = requestFor(prepared); assert.equal(request.kind, "artifact_access"); assert.equal(prepared.totalRequests, 4); assert.equal(prepared.stages.literature_survey.calls.artifact_access, 1);
  const search = prepared.artifacts.find(item => (item.content.record as Record<string, unknown>)?.category === "literature_search")!;
  const record = search.content.record as Record<string, unknown>, reads = request.preparedInput!.readArtifactIds;
  const result: V4StageResult = { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: "literature_survey", disposition: "advance",
    artifacts: [{ kind: "literature_survey", content: { summary: "Synthetic injected zero-hit fixture, not actual novelty evidence.", evidenceScope: "supplied_only", references: [],
      searchRecords: [{ evidenceArtifactId: search.id, query: record.query, provider: record.provider, status: "reported_zero_hits", interpretation: "Only this injected complete provider response reported zero hits; it is not a real search." }],
      unresolvedIssues: ["Real prior-work coverage remains unassessed."], limitationsAndUnknowns: ["No live retrieval or full text."], downstreamUseRules: ["Do not infer novelty from this test."] } }],
    decision: { summary: "Synthetic limited survey only.", evidenceIds: reads, readArtifactIds: reads, unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" } };
  const accepted = await f.controller.submitManual(f.id, submission(prepared, result)); assert.equal(accepted.stages.literature_survey.status, "accepted", accepted.repairIssues.join("; "));
  assert.equal(accepted.stageId, "idea_generation"); assert.deepEqual(await f.controller.completeWorkspaceTool(f.id, input), accepted, "A late completion replay cannot change an advanced checkpoint.");
});

test("workspace tool: a no-response search failure can be cited without inventing a raw-response artifact or zero hits", async t => {
  const f = await fixture(t); await f.ask(); const { input, result } = await f.receipt("completed", true, true);
  assert.equal(result!.evidenceRecords.length, 0);
  assert.equal(result!.receipt.observations[0].status, "request_failed");
  await f.controller.completeWorkspaceTool(f.id, input);
  const prepared = await f.prepare(), request = requestFor(prepared), reads = request.preparedInput!.readArtifactIds;
  const root = prepared.artifacts.find(item => item.id === input.receiptArtifactIds[0])!;
  const query = result!.receipt.queries[0];
  const content = { summary: "Synthetic limited survey with an actual injected failure receipt; not a live search.", evidenceScope: "supplied_only", references: [],
    searchRecords: [{ evidenceArtifactId: root.id, query: query.query, provider: query.provider, status: "failed", interpretation: "No response was obtained; coverage remains unknown, not zero hits." }],
    unresolvedIssues: ["No literature coverage."], limitationsAndUnknowns: ["Injected transport, not real network."], downstreamUseRules: ["Do not infer novelty."] };
  assert.deepEqual(validateManualLiterature(content, prepared.artifacts, reads), []);
  assert.deepEqual(validateManualLiterature({ ...content, searchRecords: [{ ...content.searchRecords[0], status: "unknown" }] }, prepared.artifacts, reads), []);
  for (const status of ["reported_hits", "reported_zero_hits"])
    assert(validateManualLiterature({ ...content, searchRecords: [{ ...content.searchRecords[0], status }] }, prepared.artifacts, reads).length);
  assert(validateManualLiterature(content, prepared.artifacts, reads.filter(id => id !== root.id)).length);
  for (const mutate of [
    (artifact: V4Session["artifacts"][number]) => { artifact.content.admission = "operator_supplied"; },
    (artifact: V4Session["artifacts"][number]) => { artifact.author = "externally_supplied"; },
    (artifact: V4Session["artifacts"][number]) => { (artifact.content.record as { workspaceToolBinding: { inputFingerprint: string } }).workspaceToolBinding.inputFingerprint = "f".repeat(64); },
    (artifact: V4Session["artifacts"][number]) => { (artifact.content.record as { retrievalResult: LiveLiteratureResult }).retrievalResult.receipt.observations[0].query = "other query"; },
    (artifact: V4Session["artifacts"][number]) => { (artifact.content.record as { retrievalResult: LiveLiteratureResult }).retrievalResult.receipt.observations[0].status = "zero_hits"; },
    (artifact: V4Session["artifacts"][number]) => { const receipt = (artifact.content.record as { retrievalResult: LiveLiteratureResult }).retrievalResult.receipt; receipt.queries.push({ ...receipt.queries[0], id: "ambiguous" }); },
    (artifact: V4Session["artifacts"][number]) => { (artifact.content.record as { retrievalResult: LiveLiteratureResult }).retrievalResult.receipt.http.observations = []; },
  ]) { const artifacts = structuredClone(prepared.artifacts); mutate(artifacts.find(item => item.id === root.id)!); assert(validateManualLiterature(content, artifacts, reads).length); }
  const answer: V4StageResult = { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: "literature_survey", disposition: "advance", artifacts: [{ kind: "literature_survey", content }],
    decision: { summary: "Limited synthetic survey with preserved failure.", evidenceIds: reads, readArtifactIds: reads, unresolvedIssues: content.unresolvedIssues, blockingIssues: [], reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" } };
  const accepted = await f.controller.submitManual(f.id, submission(prepared, answer));
  assert.equal(accepted.stages.literature_survey.status, "accepted", accepted.repairIssues.join("; "));
  assert.equal(accepted.stages.literature_survey.calls.format_repair, 0);
  assert.equal(accepted.stages.literature_survey.calls.artifact_access, 1);
  assert.equal(accepted.totalRequests, 4);
  assert.deepEqual(accepted.artifacts.slice(0, prepared.artifacts.length), prepared.artifacts);
  assert.equal(accepted.stageId, "idea_generation");
});

test("workspace tool: failure outcomes remain operational receipts and never locally become scientific closure", async t => {
  for (const outcome of ["failed", "outcome_unknown", "cancelled"] as const) await t.test(outcome, async sub => {
    const f = await fixture(sub); await f.ask(); const { input } = await f.receipt(outcome, false);
    const completed = await f.controller.completeWorkspaceTool(f.id, input);
    assert.equal(completed.terminal, null); assert.equal(completed.stageId, "literature_survey"); assert.equal(completed.stages.literature_survey.status, "active");
    assert.equal(completed.attempts.at(-1)!.workspaceToolCompletion!.outcome, outcome); assert.equal(completed.totalRequests, 3); assert.equal(completed.nextCallKind, "artifact_access");
  });
});

test("workspace tool: trusted late receipts preserve explicit pause until Continue, including an exhausted original request", async t => {
  for (const expired of [false, true]) await t.test(expired ? "expired request" : "complete receipt", async sub => {
    const f = await fixture(sub, expired ? { requestMs: 1000 } : {}), { pending } = await f.ask();
    const paused = await f.controller.command(f.id, { requestId: "explicit-pause-before-receipt", action: "pause" });
    assert.equal(paused.status, "paused"); assert.equal(paused.forwardOperatorPaused, true); assert(paused.pendingWorkspaceTool);
    if (expired) f.advance(1001);
    const { state, input } = await f.receipt(expired ? "failed" : "completed", !expired);
    assert.equal(state.status, "paused", "Appending a trusted receipt cannot resume an explicitly paused task.");
    const completed = await f.controller.completeWorkspaceTool(f.id, input);
    assert.equal(completed.status, "paused"); assert.equal(completed.forwardOperatorPaused, true);
    assert.equal(completed.stageId, "literature_survey"); assert.equal(completed.terminal, null);
    assert.equal(completed.pendingWorkspaceTool, undefined); assert.equal(completed.activeAttemptId, null);
    assert.equal(completed.totalRequests, pending.totalRequests); assert.equal(completed.attempts.length, pending.attempts.length);
    assert.equal(completed.attempts.at(-1)!.status, "tool_requested"); assert.equal(completed.attempts.at(-1)!.response, pending.attempts.at(-1)!.response);
    assert.equal(completed.attempts.at(-1)!.workspaceToolCompletion!.outcome, expired ? "failed" : "completed");
    assert.deepEqual(completed.artifacts.slice(0, state.artifacts.length), state.artifacts);
    assert.equal(completed.stages.literature_survey.acceptedArtifactIds.length, 0);
    assert.equal(completed.stages.literature_survey.status, expired ? "failed" : "active");
    assert.equal(completed.forwardCompletion?.outcome, expired ? "technical_stop" : undefined);
    assert.deepEqual(await f.controller.completeWorkspaceTool(f.id, input), completed, "Receipt replay cannot advance, refund or reserve an API call.");
    const resumed = await f.prepare();
    assert.equal(resumed.forwardOperatorPaused, false);
    if (expired) {
      assert.notEqual(resumed.stageId, "literature_survey"); assert.equal(resumed.totalRequests, completed.totalRequests);
      assert.equal(resumed.stages.literature_survey.status, "failed"); assert.equal(resumed.activeAttemptId, null);
    } else {
      assert.equal(resumed.stageId, "literature_survey"); assert.equal(resumed.totalRequests, completed.totalRequests + 1);
      assert.equal(resumed.attempts.at(-1)!.kind, "artifact_access"); assert.equal(resumed.attempts.at(-1)!.status, "waiting_manual");
    }
  });
});

test("workspace tool: original budgets prevent retrieval and retain failure receipts through forward degradation or factual Final Report", async t => {
  const cases: Array<{ name: string; limits: Partial<V4BudgetLimits>; advance?: number }> = [
    // Two Source authors plus one tool-plan author spend all three non-final slots; the fourth belongs to Final Report.
    { name: "artifact_access", limits: { artifactAccess: 0 } }, { name: "stage requests", limits: { stageRequests: 1 } }, { name: "task requests", limits: { taskRequests: 4 } },
    { name: "request deadline", limits: { requestMs: 1000 }, advance: 1001 }, { name: "stage deadline", limits: { stageMs: 1000 }, advance: 1001 },
    { name: "task deadline", limits: { taskMs: 1000 }, advance: 1001 },
  ];
  for (const item of cases) await t.test(item.name, async sub => {
    const f = await fixture(sub, item.limits), { pending } = await f.ask(); f.advance(item.advance ?? 0);
    await assert.rejects(f.controller.preflightWorkspaceTool(f.id), /budget|deadline/);
    assert.deepEqual(await f.controller.read(f.id), pending, "Denied retrieval preflight is read-only and reserves nothing.");
    const { state, input } = await f.receipt("failed", false), completed = await f.controller.completeWorkspaceTool(f.id, input);
    assert.equal(completed.pendingWorkspaceTool, undefined); assert.equal(completed.activeAttemptId, null);
    assert.equal(completed.forwardCompletion!.outcome, "technical_stop");
    assert.equal(completed.forwardCompletion!.issues.at(-1)!.stageId, "literature_survey");
    assert.equal(completed.forwardCompletion!.issues.at(-1)!.decisionAttemptId, null);
    assert.equal(completed.stages.literature_survey.status, "failed"); assert.equal(completed.stages.literature_survey.acceptedArtifactIds.length, 0);
    assert.equal(completed.totalRequests, pending.totalRequests); assert.equal(completed.deadlineAt, pending.deadlineAt);
    assert.deepEqual(completed.limits, pending.limits); assert.deepEqual(completed.stages.literature_survey.calls, pending.stages.literature_survey.calls);
    assert.equal(completed.stages.literature_survey.startedAt, pending.stages.literature_survey.startedAt);
    assert.equal(completed.attempts.at(-1)!.deadlineAt, pending.attempts.at(-1)!.deadlineAt);
    assert.equal(completed.attempts.at(-1)!.status, "tool_requested"); assert.equal(completed.attempts.at(-1)!.response, pending.attempts.at(-1)!.response);
    assert.equal(completed.attempts.at(-1)!.workspaceToolCompletion!.outcome, "failed");
    assert.deepEqual(completed.attempts.at(-1)!.workspaceToolCompletion!.receiptArtifactIds, input.receiptArtifactIds);
    assert.deepEqual(completed.artifacts.slice(0, state.artifacts.length), state.artifacts);
    const added = completed.artifacts.slice(state.artifacts.length), downgrade = added.find(artifact => artifact.kind === "workflow_downgrade")!;
    assert(downgrade); assert(added.every(artifact => artifact.author === "local_mechanical")); assert.equal(downgrade.content.scientificAcceptance, false);
    if (item.name === "task deadline") {
      assert.equal(completed.stageId, "final_report"); assert.equal(completed.terminal!.kind, "technical_stop");
      const report = added.find(artifact => artifact.kind === "final_report")!; assert(report);
      assert.equal(report.content.deliveryMode, "local_factual_fallback"); assert.equal(report.content.scientificAcceptance, false);
      assert.equal(completed.terminal!.reportText, report.content.report); assert.equal(added.length, 2);
    } else {
      assert.equal(completed.terminal, null); assert.equal(completed.stageId, "idea_generation"); assert.equal(completed.status, "ready");
      assert.equal(added.length, 1); assert.equal(completed.artifacts.some(artifact => artifact.kind === "final_report"), false);
    }
    assert.deepEqual(await f.controller.completeWorkspaceTool(f.id, input), completed, "The exact late failure receipt is idempotent and grants no new request.");
    if (item.name === "task requests") {
      assert.equal(completed.totalRequests, 3); assert.equal(completed.limits.taskRequests, 4);
      assert.equal(completed.stages.final_report.requests, 0, "The exclusive report request remains unspent.");
    }
  });
});

test("workspace tool: a total budget of three admits two Source requests and protects the remaining Final Report request upstream", async t => {
  const f = await fixture(t, { taskRequests: 3 }), before = (await f.controller.read(f.id))!;
  assert.equal(before.totalRequests, 2); assert.equal(before.stageId, "literature_survey");
  assert.equal(before.stages.source_resolution_digest.requests, 1); assert.equal(before.stages.source_formula_ledger.requests, 1);
  const blocked = await f.prepare();
  assert.equal(blocked.totalRequests, 2); assert.equal(blocked.attempts.length, before.attempts.length);
  assert.equal(blocked.stageId, "idea_generation"); assert.equal(blocked.terminal, null);
  assert.equal(blocked.activeAttemptId, null); assert.equal(blocked.pendingWorkspaceTool, undefined);
  assert.equal(blocked.stages.literature_survey.requests, 0); assert.equal(blocked.stages.literature_survey.status, "failed");
  assert.match(blocked.forwardCompletion!.issues[0].reason, /Final Report reservation/);
  assert.deepEqual(blocked.artifacts.slice(0, before.artifacts.length), before.artifacts);
  assert.deepEqual(blocked.limits, before.limits); assert.equal(blocked.deadlineAt, before.deadlineAt);
  const report = await f.controller.command(f.id, { requestId: "use-protected-report-request", action: "auto" });
  assert.equal(report.stageId, "final_report"); assert.equal(report.terminal, null); assert.equal(report.totalRequests, 3);
  assert.equal(report.attempts.at(-1)!.stageId, "final_report"); assert.equal(report.attempts.at(-1)!.status, "waiting_manual");
  assert.equal(report.stages.final_report.requests, 1); assert.equal(report.stages.literature_survey.requests, 0);
  assert.deepEqual(report.attempts.slice(0, before.attempts.length), before.attempts);
  assert.equal(report.artifacts.some(artifact => artifact.kind === "final_report"), false, "The reserved opportunity is not an invented API report.");
});
