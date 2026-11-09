import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { fingerprintForSession } from "../src/v4/contract.js";
import { SOURCE_ASSESSMENT_BINDING, sourceAssessmentReferenceView } from "../src/v4/sourceAssessmentPolicy.js";
import type { V4Session } from "../src/v4/types.js";

const source = String.raw`\documentclass{article}\begin{document}Synthetic test only: \(q\) and \(r\).
\[q=2r\] No research result is asserted.\end{document}`;
const response = () => ({ summary: "Synthetic Source reading, not a scientific certification.", read: "all", annotations: [], notes: [], limitations: ["Synthetic fixture only."] });
async function fixture(t: TestContext, native = true) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-native-source-integration-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  let sends = 0;
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => { sends++; throw new Error("No provider allowed."); } } });
  t.after(async () => { controller.dispose(); assert.equal(sends, 0);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-native-source-integration-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  const session = await controller.create({ seed: await buildSourcePackage({ files: [{ fileName: "test.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(source).toString("base64") }] }),
    stageProtocolId: manualResearchProtocol.id, manualProvider: { modelId: "offline-test", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 },
    ...(native ? { sourceAssessmentPolicy: { ...SOURCE_ASSESSMENT_BINDING } } : {}) });
  let n = 0;
  const step = (state: V4Session) => controller.command(state.id, { requestId: `step-${++n}`, action: "continue" });
  const submit = (state: V4Session, body: unknown) => {
    const attempt = state.attempts.find(row => row.id === state.activeAttemptId); assert(attempt?.preparedInput);
    return controller.submitManual(state.id, { requestId: `reply-${++n}`, attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
      promptSha256: attempt.preparedInput.promptSha256, response: typeof body === "string" ? body : JSON.stringify(body) });
  };
  return { store, controller, session, step, submit };
}

test("new Source policy is durable and cannot be retroactively adopted, removed or replaced", async t => {
  const f = await fixture(t), original = await f.controller.read(f.session.id); assert(original);
  assert.deepEqual(original.sourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING);
  const removed = structuredClone(original); removed.revision++; delete removed.sourceAssessmentPolicy;
  assert.notEqual(fingerprintForSession(removed), fingerprintForSession(original));
  await assert.rejects(f.store.commit(original.id, original.revision, removed), /creation-only/);
  const legacy = await fixture(t, false), next = structuredClone(legacy.session); next.revision++; next.sourceAssessmentPolicy = { ...SOURCE_ASSESSMENT_BINDING };
  await assert.rejects(legacy.store.commit(next.id, legacy.session.revision, next), /creation-only/);
  assert.deepEqual(await f.controller.read(original.id), original);
});

test("invalid routing/reference text remains inert retained diagnostic data through actual Source and Literature preparation", async t => {
  const f = await fixture(t);
  let state = await f.step(f.session); state = await f.step(state);
  const raw = { ...response(), accidental: { upstreamRoute: "do-not-execute", evidenceIds: ["missing-scientific-authority"] } };
  state = await f.submit(state, raw);
  assert.equal(state.stages.source_resolution_digest.status, "accepted", state.repairIssues.join("; "));
  state = await f.step(state); state = await f.submit(state, raw);
  assert.equal(state.stages.source_formula_ledger.status, "accepted", state.repairIssues.join("; "));
  const ledger = state.artifacts.find(row => row.kind === "source_formula_ledger")!;
  assert.match(JSON.stringify(ledger.content.sourceAuthoring), /missing-scientific-authority/);
  assert.equal((ledger.content.quarantinedAssessments as unknown[]).length, 1);
  state = await f.step(state);
  assert.equal(state.stageId, "literature_survey");
  assert(state.activeAttemptId, state.stages.literature_survey.reason ?? "missing Literature request");
  assert.equal(state.terminal, null);
  assert.equal(state.totalRequests, 3);
});

test("a failed Ledger does not block a valid Digest-only Literature request or pretend the missing Ledger was read", async t => {
  const f = await fixture(t);
  let state = await f.step(f.session); state = await f.step(state); state = await f.submit(state, response());
  state = await f.step(state); state = await f.submit(state, "{}");
  assert.equal(state.nextCallKind, "format_repair");
  state = await f.step(state); state = await f.submit(state, "{}");
  assert.equal(state.stages.source_formula_ledger.status, "failed");
  assert(!state.artifacts.some(row => row.kind === "source_formula_ledger"));
  state = await f.step(state);
  assert.equal(state.stageId, "literature_survey"); assert.equal(state.terminal, null);
  const attempt = state.attempts.find(row => row.id === state.activeAttemptId); assert(attempt?.preparedInput, state.stages.literature_survey.reason ?? "missing request");
  assert(attempt.preparedInput.readArtifactIds.includes("source_resolution_digest:source_resolution_digest"));
  assert(!attempt.preparedInput.readArtifactIds.includes("source_formula_ledger:source_formula_ledger"));
  assert.equal(state.stages.literature_survey.status, "active");
});

test("inert Source reference projection never hides genuine scientific fields, other schemas or unbound artifacts", () => {
  const content = { schemaVersion: "v4-source-assessment-v1", sourceAuthoring: { evidenceIds: ["bad"] }, quarantinedAssessments: [{ evidenceIds: ["bad"] }], evidenceIds: ["real"] };
  const artifact = { kind: "source_formula_ledger", stageId: "source_formula_ledger", content };
  assert.deepEqual(sourceAssessmentReferenceView(artifact, true), { schemaVersion: content.schemaVersion, evidenceIds: ["real"] });
  assert.equal(sourceAssessmentReferenceView(artifact, false), content);
  assert.equal(sourceAssessmentReferenceView({ ...artifact, kind: "external_evidence" }, true), content);
  assert.equal(sourceAssessmentReferenceView({ ...artifact, content: { ...content, schemaVersion: "other" } }, true).sourceAuthoring, content.sourceAuthoring);
});
