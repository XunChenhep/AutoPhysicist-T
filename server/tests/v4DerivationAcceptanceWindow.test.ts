/** Isolated synthetic control tests; no research records, real API or science execution. */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { V4_STAGE_IDS, stageContract } from "../src/v4/contract.js";
import { researchArtifact, projectResearchScope } from "../src/v4/scientificScope.js";
import { DERIVATION_REPAIR_REQUEST, DERIVATION_REVISION, DERIVATION_INITIAL_REVIEW_KIND, DERIVATION_REVISION_KIND } from "../src/v4/derivationAcceptanceWindow.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { stageCallLimit } from "../src/v4/forwardRuntimePolicy.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";

function request(s: V4Session): V4ProviderRequest {
  const a = s.attempts.find(x => x.id === s.activeAttemptId);
  assert(a?.preparedInput, JSON.stringify({ stage: s.stageId, issues: s.repairIssues, reason: s.stages[s.stageId].reason }));
  return { ...researchFixtureRequest(s.stageId, s.artifacts), sessionId: s.id, attemptId: a.id, kind: a.kind, modelId: a.modelId,
    inputFingerprint: a.inputFingerprint, subject: a.subject, preparedInput: a.preparedInput, flowHardeningPolicy: s.flowHardeningPolicy };
}
async function fixture(t: TestContext, limits = {}, historical = false, native = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-proof-window-")), store = new V4SessionStore(root);
  const controllers: V4Controller[] = [];
  const restart = () => { const c = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => { throw new Error("No API allowed"); } } }); controllers.push(c); return c; };
  t.after(async () => { controllers.forEach(c => c.dispose()); assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-proof-window-/); await fs.rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  const c = restart(), created = await c.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    ...(native ? { dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING } : {}),
    manualProvider: fixedManualProvider("test-only-author"), limits: { ...MANUAL_RESEARCH_LIMITS, ...limits } });
  const artifacts = researchFixtureInitialArtifacts();
  for (const stageId of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf("idea_generation"), V4_STAGE_IDS.indexOf("derivation_review"))) {
    const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts));
    for (const a of result.artifacts) artifacts.push(researchFixtureArtifact(a.kind, a.content, stageId));
  }
  const s = { ...created, revision: 1, artifacts, stageId: "derivation_review" };
  if (historical) { delete created.flowHardeningPolicy; delete s.flowHardeningPolicy; }
  for (const id of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf(s.stageId))) {
    s.stages[id].status = "accepted"; s.stages[id].acceptedArtifactIds = artifacts.filter(a => a.stageId === id && stageContract(id).requiredArtifactKinds.includes(a.kind)).map(a => a.id);
  }
  s.stages.derivation_review.status = "active";
  if (historical) {
    // A separate original historical journal, not a migration of the new one.
    s.id = `v4-history-${crypto.randomUUID()}`; s.revision = 0; await store.create(s);
  } else await store.commit(s.id, 0, s);
  return { c, s, store, restart, open: (current = c) => current.command(s.id, { requestId: crypto.randomUUID(), action: "continue" }) };
}
async function submit(c: V4Controller, s: V4Session, body: unknown) {
  const r = request(s);
  return c.submitManual(s.id, { requestId: `answer:${r.attemptId}`, attemptId: r.attemptId, inputFingerprint: r.inputFingerprint,
    promptSha256: r.preparedInput!.promptSha256, response: JSON.stringify(body) });
}
function failed(s: V4Session) {
  const r = request(s), review = providedResearchTestResult(r), content = review.artifacts[0].content;
  review.disposition = "close_evidence_insufficient"; review.decision.remainingClaims = "insufficient"; review.decision.remainingContribution = "insufficient";
  review.decision.reviewStatus = "complete"; review.decision.unresolvedIssues = ["Synthetic local algebra defect."];
  content.status = "failed"; content.scopeChanges = []; content.checks = [{ id: "local-1", subjectId: "D-1", status: "failed",
    method: "Synthetic test only", finding: "Local test defect", evidenceIds: [researchArtifact(s.artifacts, "derivation_execution")!.id] }];
  review.decision.readArtifactIds = r.preparedInput!.readArtifactIds;
  return review;
}
function repairRequest(s: V4Session) { return { schemaVersion: DERIVATION_REPAIR_REQUEST, inputFingerprint: request(s).inputFingerprint,
  failedCheckIds: ["local-1"], repairReason: "Synthetic local correction without changing any frozen standard", review: failed(s) }; }
function revision(s: V4Session) {
  const original = researchArtifact(s.artifacts, "derivation_execution")!, review = s.artifacts.find(a => a.kind === DERIVATION_INITIAL_REVIEW_KIND)!;
  return { schemaVersion: DERIVATION_REVISION, inputFingerprint: request(s).inputFingerprint, originalArtifactId: original.id, originalSha256: original.sha256,
    reviewArtifactId: review.id, reviewSha256: review.sha256, unchangedTargetAndStandards: true,
    changes: [{ checkId: "local-1", stepIds: ["D-1"], description: "Full synthetic corrected proof supplied" }], content: { ...structuredClone(original.content), summary: "Synthetic revised proof", scopeChanges: [] } };
}
test("one local author revision plus fresh recheck survives restart, binds one final version, never rewrites original", async t => {
  const f = await fixture(t), original = structuredClone(researchArtifact(f.s.artifacts, "derivation_execution"));
  let s = await f.open(); assert.equal(s.totalRequests, 1);
  s = await submit(f.c, s, repairRequest(s)); assert.equal(s.stageId, "derivation_review"); assert.equal(s.attempts.at(-1)!.status, "revision_requested");
  assert.equal(projectResearchScope(s.artifacts).dependencyStatuses.A1, "unresolved");
  const c = f.restart(); s = await f.open(c); assert.match(request(s).preparedInput!.prompt, /CURRENT ROLE: AUTHOR/);
  s = await submit(c, s, revision(s)); assert.equal(s.attempts.at(-1)!.status, "revision_recorded");
  assert.deepEqual(researchArtifact(s.artifacts, "derivation_execution"), original, "Unreviewed candidate cannot become authority");
  s = await f.open(c); const r = request(s); assert.match(r.preparedInput!.prompt, /FINAL INDEPENDENT REVIEWER/);
  const result = providedResearchTestResult(r); result.decision.readArtifactIds = r.preparedInput!.readArtifactIds;
  const ids = [original!.id, ...s.artifacts.filter(a => [DERIVATION_INITIAL_REVIEW_KIND, DERIVATION_REVISION_KIND].includes(a.kind)).map(a => a.id)];
  result.artifacts[0].content.reviewedArtifactIds = [...new Set([...(result.artifacts[0].content.reviewedArtifactIds as string[]), ...ids])];
  s = await submit(c, s, result);
  assert.equal(s.stageId, "calculation_need_check"); assert.equal(s.totalRequests, 3); assert.equal(s.stages.derivation_review.calls.scientific_repair, 2);
  assert.equal(researchArtifact(s.artifacts, "derivation_execution")!.content.summary, "Synthetic revised proof");
  assert.deepEqual(s.artifacts.find(a => a.id === original!.id), original);
  assert.deepEqual((await f.restart().read(s.id))!.artifacts, s.artifacts);
  const next = await f.open(c); assert.equal(request(next).preparedInput!.readArtifactIds.includes("derivation_review:reviewed_derivation"), true);
});
test("a passed initial review costs one call and creates no correction records", async t => {
  const f = await fixture(t); let s = await f.open(); const r = request(s), result = providedResearchTestResult(r); result.decision.readArtifactIds = r.preparedInput!.readArtifactIds;
  s = await submit(f.c, s, result); assert.equal(s.stageId, "calculation_need_check"); assert.equal(s.totalRequests, 1);
  assert(!s.artifacts.some(a => a.kind === DERIVATION_INITIAL_REVIEW_KIND));
});
test("bad original binding is rejected; failed final review closes window with no supported revised proof", async t => {
  const f = await fixture(t); let s = await f.open(); s = await submit(f.c, s, repairRequest(s)); assert.equal(s.stageId, "derivation_review"); s = await f.open();
  const bad = revision(s); bad.originalSha256 = "b".repeat(64); s = await submit(f.c, s, bad);
  assert.equal(s.attempts.at(-1)!.status, "rejected"); assert(!s.artifacts.some(a => a.kind === DERIVATION_REVISION_KIND));
  s = await f.open(); s = await submit(f.c, s, revision(s)); assert.equal(s.attempts.at(-1)!.status, "revision_recorded"); s = await f.open();
  const result = failed(s); result.artifacts[0].content.reviewedArtifactIds = request(s).preparedInput!.readArtifactIds;
  s = await submit(f.c, s, result); assert.equal(s.stageId, "calculation_need_check"); assert(s.forwardCompletion);
  assert(!s.artifacts.some(a => a.kind === "reviewed_derivation")); assert.equal(projectResearchScope(s.artifacts).dependencyStatuses.A1, "unresolved");
});
test("new policy is creation-only and preserves original stage/task caps while allowing synthesis material work", async t => {
  const f = await fixture(t); assert.deepEqual(f.s.flowHardeningPolicy, FLOW_HARDENING_BINDING);
  assert.equal(stageCallLimit(f.s, "artifact_access", "evidence_synthesis"), 4); assert.equal(stageCallLimit(f.s, "artifact_access", "data_intake_validation"), 2);
  assert.equal(f.s.limits.stageRequests, 8); assert.equal(f.s.limits.taskRequests, 100);
  const changed = structuredClone(f.s); changed.revision++; delete changed.flowHardeningPolicy;
  await assert.rejects(f.store.commit(f.s.id, f.s.revision, changed), /flow hardening policy/);
});
test("no revision pair is opened when stage capacity cannot pay both remaining calls", async t => {
  const f = await fixture(t, { stageRequests: 2 }); let s = await f.open();
  const template = request(s).preparedInput!.responseTemplate.derivationAcceptanceWindow as { repairAvailable: boolean };
  assert.equal(template.repairAvailable, false);
  s = await submit(f.c, s, repairRequest(s)); assert.equal(s.attempts.at(-1)!.status, "rejected");
  assert(!s.artifacts.some(a => a.kind === DERIVATION_INITIAL_REVIEW_KIND)); assert.equal(s.totalRequests, 1);
});
test("historical task rejects new repair envelopes and retains original material limits", async t => {
  const f = await fixture(t, {}, true); let s = await f.open();
  assert.equal(request(s).preparedInput!.responseTemplate.derivationAcceptanceWindow, undefined);
  assert.equal(stageCallLimit(s, "artifact_access", "evidence_synthesis"), 2);
  s = await submit(f.c, s, repairRequest(s)); assert.equal(s.attempts.at(-1)!.status, "rejected");
  assert(!s.artifacts.some(a => a.kind === DERIVATION_INITIAL_REVIEW_KIND));
});
test("regression: acceptance through a bound scientific-correction diagnostic history (author, format, scientific chain) does not throw", async t => {
  // Chain at derivation_review with one frozen input: author rejected -> format_repair rejected -> scientific_repair accepted.
  // The accepted attempt's template binds scientificRepairDiagnostics; post-acceptance derivation window handling must
  // not rebuild the request against cleared repair issues (which formerly threw the diagnostic-history TypeError).
  const f = await fixture(t, {}, false, true); let s = await f.open();
  const native = (state: V4Session) => ({ action: "advance", read: "all", reason: "Synthetic complete review answer.", reviewComplete: true,
    ...providedResearchTestResult(request(state)).artifacts[0].content, reviewedArtifactIds: "all_required" });
  const undeclared = Object.fromEntries(Object.entries(native(s)).filter(([key]) => key !== "reviewComplete"));
  s = await submit(f.c, s, undeclared);
  assert.equal(s.attempts.at(-1)!.status, "rejected"); assert.equal(s.nextCallKind, "format_repair"); assert.match(s.repairIssues.join("\n"), /reviewComplete/);
  s = await f.open(); assert.equal(s.attempts.at(-1)!.kind, "format_repair");
  s = await submit(f.c, s, { patch: { reviewComplete: true, summary: "Rewritten authored summary is not a format correction." } });
  assert.equal(s.attempts.at(-1)!.status, "rejected"); assert.match(s.attempts.at(-1)!.error!, /Format repair must preserve/);
  assert.equal(s.nextCallKind, "scientific_repair");
  s = await f.open(); const repair = s.attempts.at(-1)!;
  assert.equal(repair.kind, "scientific_repair");
  assert(repair.preparedInput!.responseTemplate.scientificRepairDiagnostics, "The diagnostic-history binding must exist to exercise the bug path.");
  s = await submit(f.c, s, native(s));
  const accepted = s.attempts.find(a => a.id === repair.id)!;
  assert.equal(accepted.status, "accepted", accepted.error ?? undefined);
  assert.equal(s.stageId, "calculation_need_check"); assert.equal(s.terminal, null); assert.equal(s.activeAttemptId, null);
  assert.equal(s.stages.derivation_review.status, "accepted"); assert.equal(s.stages.derivation_review.calls.scientific_repair, 1);
  assert(accepted.preparedInput!.responseTemplate.scientificRepairDiagnostics);
  assert.deepEqual(await f.restart().read(s.id), s);
});
