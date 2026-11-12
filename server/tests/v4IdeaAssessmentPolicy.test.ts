import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { Request, Response, NextFunction } from "express";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { fingerprintForSession, validateV4Result } from "../src/v4/contract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { createManualResearchRouter } from "../src/v4/manualResearchRoutes.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { LITERATURE_ASSESSMENT_BINDING } from "../src/v4/literatureAssessmentPolicy.js";
import { IDEA_ASSESSMENT_BINDING, IDEA_ASSESSMENT_POLICY,
  hasIdeaAssessmentPolicy, validIdeaAssessmentPolicy } from "../src/v4/ideaAssessmentPolicy.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";
import { researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest, providedResearchTestResult } from "./helpers/v4ResearchFixture.js";

const sourcePackage = { files: [{ fileName: "synthetic.tex", mediaType: "application/x-tex",
  contentBase64: Buffer.from(String.raw`\documentclass{article}\begin{document}Synthetic policy fixture only. \[q=2r\]\end{document}`).toString("base64") }] };
const manualProvider = { modelId: "offline-policy-test", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 };

async function fixture(t: TestContext, protocol: V4StageProtocol = manualResearchProtocol) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-idea-policy-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  let sends = 0;
  const provider = { mode: "simulation" as const, complete: async () => { sends++; throw new Error("No provider allowed in policy tests."); } };
  const controller = new V4Controller({ store, provider, stageProtocols: [protocol] });
  t.after(async () => {
    controller.dispose(); assert.equal(sends, 0);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-idea-policy-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const input = { seed: await buildSourcePackage(sourcePackage), stageProtocolId: protocol.id, manualProvider };
  return { store, controller, input, provider };
}

test("Idea policy is independent, exact and does not revise the Source or forward-workflow authority", () => {
  const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  assert.equal(SOURCE_ASSESSMENT_BINDING.sha256, "3ff88d49e1594145c107f391289730f6d4af32c20da6294c4dd96a4f0012df5b");
  assert.equal(sha(WORKFLOW_DEFINITION.forwardWorkflow), "f5aa1bcb87b62a3aee0ac1d1bca0380eb9286b357deb60f0072b635fd78e7253");
  assert.equal(LITERATURE_ASSESSMENT_BINDING.sha256, "61e1fa37330bc54a81721f7ec2ebaf8720bd9b95419930ed85098a3cd0e68e21");
  assert.deepEqual(IDEA_ASSESSMENT_POLICY.stageIds, ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]);
  assert.equal(manualResearchProtocol.definitionSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
  assert.equal(IDEA_ASSESSMENT_BINDING.sha256, sha(IDEA_ASSESSMENT_POLICY));
  assert.equal(IDEA_ASSESSMENT_POLICY.responseFormat, "idea_assessment_slots_v1");
  assert.equal(validIdeaAssessmentPolicy(undefined), true);
  assert.equal(hasIdeaAssessmentPolicy({}), false);
  assert.equal(hasIdeaAssessmentPolicy({ ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING } }), true);
  for (const value of [null, {}, [], { ...SOURCE_ASSESSMENT_BINDING },
    { ...IDEA_ASSESSMENT_BINDING, sha256: "0".repeat(64) }, { ...IDEA_ASSESSMENT_BINDING, extra: true }]) {
    assert.equal(validIdeaAssessmentPolicy(value), false);
    assert.throws(() => hasIdeaAssessmentPolicy({ ideaAssessmentPolicy: value }), /no implicit migration/);
  }
});

test("low-level creation binds only explicit independent policies, without changing allowances or stage inventory", async t => {
  const f = await fixture(t), sessions: V4Session[] = [];
  for (const source of [false, true]) for (const literature of [false, true]) {
    const state = await f.controller.create({ ...f.input,
      ...(source ? { sourceAssessmentPolicy: { ...SOURCE_ASSESSMENT_BINDING } } : {}),
      ...(literature ? { ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING } } : {}) });
    assert.deepEqual(state.sourceAssessmentPolicy, source ? SOURCE_ASSESSMENT_BINDING : undefined);
    assert.deepEqual(state.ideaAssessmentPolicy, literature ? IDEA_ASSESSMENT_BINDING : undefined);
    assert.deepEqual(await f.controller.read(state.id), state);
    assert.equal(state.totalRequests, 0); assert.deepEqual(state.attempts, []);
    sessions.push(state);
  }
  for (const state of sessions) {
    assert.deepEqual(state.limits, sessions[0].limits);
    assert.deepEqual(Object.keys(state.stages), Object.keys(sessions[0].stages));
    assert.equal(state.stageProtocolSha256, sessions[0].stageProtocolSha256);
    assert.deepEqual(state.artifacts, sessions[0].artifacts);
  }
});

test("invalid Idea bindings and non-manual creation are rejected before a session or provider reservation exists", async t => {
  const f = await fixture(t);
  for (const ideaAssessmentPolicy of [null, { ...IDEA_ASSESSMENT_BINDING, version: "unknown" },
    { ...IDEA_ASSESSMENT_BINDING, extra: true }, { ...SOURCE_ASSESSMENT_BINDING }]) {
    await assert.rejects(f.controller.create({ ...f.input,
      ideaAssessmentPolicy: ideaAssessmentPolicy as V4Session["ideaAssessmentPolicy"] }), /Idea assessment requires/);
  }
  await assert.rejects(f.controller.create({ seed: { synthetic: true }, ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING } }), /Idea assessment requires/);
  assert.deepEqual((await f.store.list()).sessions, []);
});

test("Idea policy affects input identity, while historical absence cannot be retrofitted or removed", async t => {
  const f = await fixture(t), legacy = await f.controller.create({ ...f.input, sourceAssessmentPolicy: { ...SOURCE_ASSESSMENT_BINDING } });
  const adopted = structuredClone(legacy); adopted.revision++; adopted.ideaAssessmentPolicy = { ...IDEA_ASSESSMENT_BINDING };
  assert.notEqual(fingerprintForSession(adopted), fingerprintForSession(legacy));
  assert.deepEqual(adopted.sourceAssessmentPolicy, legacy.sourceAssessmentPolicy);
  assert.deepEqual(adopted.artifacts, legacy.artifacts);
  await assert.rejects(f.store.commit(legacy.id, legacy.revision, adopted), /Idea assessment policy is creation-only/);
  const native = await f.controller.create({ ...f.input, ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING } });
  const removed = structuredClone(native); removed.revision++; delete removed.ideaAssessmentPolicy;
  await assert.rejects(f.store.commit(native.id, native.revision, removed), /Idea assessment policy is creation-only/);
  const replaced = structuredClone(native); replaced.revision++; replaced.ideaAssessmentPolicy!.sha256 = "0".repeat(64);
  await assert.rejects(f.store.commit(native.id, native.revision, replaced), /Invalid Idea assessment policy/);
  assert.deepEqual(await f.controller.read(legacy.id), legacy);
  assert.deepEqual(await f.controller.read(native.id), native);
});

test("store publication and controller reads reject unknown Idea policy without inferring a migration", async t => {
  const f = await fixture(t), legacy = await f.controller.create(f.input);
  const malformed = structuredClone(legacy); malformed.id = `v4-${randomUUID()}`;
  malformed.ideaAssessmentPolicy = { ...IDEA_ASSESSMENT_BINDING, sha256: "0".repeat(64) };
  await assert.rejects(f.store.create(malformed), /Invalid Idea assessment policy/);
  const reader = new V4Controller({ stageProtocols: [manualResearchProtocol], provider: f.provider,
    store: { rootPath: f.store.rootPath, read: async () => structuredClone(malformed),
      create: async () => { throw new Error("Read-only fixture."); }, commit: async () => { throw new Error("Read-only fixture."); } } });
  try { await assert.rejects(reader.read(malformed.id), /Unknown Idea assessment policy; no historical migration/); }
  finally { reader.dispose(); }
  assert.equal((await f.store.list()).sessions.length, 1);
});

test("reserved manual requests receive a detached exact Idea binding, preserving authoritative input identity", async t => {
  const captured: Array<{ binding: unknown; fingerprint: string; stageId: string }> = [];
  const protocol: V4StageProtocol = { ...manualResearchProtocol, prepare(request: V4ProviderRequest) {
    captured.push({ binding: structuredClone(request.ideaAssessmentPolicy), fingerprint: request.inputFingerprint, stageId: request.stageId });
    const prepared = manualResearchProtocol.prepare(request);
    request.ideaAssessmentPolicy!.sha256 = "0".repeat(64);
    return prepared;
  } };
  const f = await fixture(t, protocol), supplied = { ...IDEA_ASSESSMENT_BINDING };
  let state = await f.controller.create({ ...f.input, sourceAssessmentPolicy: { ...SOURCE_ASSESSMENT_BINDING }, ideaAssessmentPolicy: supplied });
  supplied.sha256 = "0".repeat(64);
  state = await f.controller.command(state.id, { requestId: "local-intake", action: "continue" });
  state = await f.controller.command(state.id, { requestId: "prepare-source", action: "continue" });
  assert.equal(state.stageId, "source_resolution_digest"); assert(state.activeAttemptId);
  assert.equal(captured.length, 1); assert.equal(captured[0].stageId, state.stageId);
  assert.deepEqual(captured[0].binding, IDEA_ASSESSMENT_BINDING);
  assert.equal(captured[0].fingerprint, fingerprintForSession(state));
  assert.deepEqual(state.ideaAssessmentPolicy, IDEA_ASSESSMENT_BINDING);
  assert.deepEqual((await f.controller.read(state.id))?.ideaAssessmentPolicy, IDEA_ASSESSMENT_BINDING);
  assert.equal(state.totalRequests, 1);
});

test("public manual session creation opts into all three independent policies without accepting caller-controlled policy flags", async t => {
  const f = await fixture(t), router = createManualResearchRouter(f.controller);
  const layer = router.stack.find(item => item.route?.path === "/manual-research/sessions" && item.route.methods.post);
  assert(layer);
  const handler = layer.route.stack[0].handle as (request: Request, response: Response, next: NextFunction) => void;
  let status = 0;
  const invoke = (body: unknown) => new Promise<V4Session>((resolve, reject) => handler({ body } as Request,
    { status(code: number) { status = code; return this; }, json(value: V4Session) { resolve(value); } } as Response, reject));
  const body = { mode: "simulation", sourcePackage, manualProvider };
  const state = await invoke(body);
  assert.equal(status, 201);
  assert.deepEqual(state.sourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING);
  assert.deepEqual(state.ideaAssessmentPolicy, IDEA_ASSESSMENT_BINDING);
  assert.deepEqual(state.literatureAssessmentPolicy, LITERATURE_ASSESSMENT_BINDING);
  assert.deepEqual(await f.controller.read(state.id), state);
  await assert.rejects(invoke({ ...body, ideaAssessmentPolicy: null }), /Only declared manual-validation fields/);
  assert.equal((await f.store.list()).sessions.length, 1);
});

test("Idea audit envelope admission is scoped to the bound scientific profile and does not relax candidate or route fields", () => {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stageId of IDEA_ASSESSMENT_POLICY.stageIds) {
    const legacy = researchFixtureRequest(stageId, structuredClone(artifacts)), result = providedResearchTestResult(legacy);
    if (stageId !== "novelty_context_check") {
      const audited = structuredClone(result);
      audited.artifacts[0].content.ideaAssessment = { rawResponseJson: "Synthetic inert audit; production decoder replay remains required." };
      assert.throws(() => validateV4Result(JSON.stringify(audited), legacy), /ideaAssessment is not a declared field/);
      const bound = { ...legacy, ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING } };
      assert.deepEqual(validateV4Result(JSON.stringify(audited), bound), { ...audited, subject: bound.subject, inputFingerprint: bound.inputFingerprint });
      assert.throws(() => validateV4Result(JSON.stringify(audited), { ...bound, stageProtocolId: undefined }), /ideaAssessment is not a declared field/);
      audited.artifacts[0].content.ideaAssessment = { upstreamRoute: "source_resolution_digest" };
      assert.throws(() => validateV4Result(JSON.stringify(audited), bound), /not an allowed routing instruction/);
      if (stageId === "idea_generation") {
        const malformed = structuredClone(result);
        (malformed.artifacts[0].content.candidates as Array<Record<string, unknown>>)[0].inventedScienceField = true;
        assert.throws(() => validateV4Result(JSON.stringify(malformed), bound), /candidate.inventedScienceField is not a declared field/);
        (malformed.artifacts[0].content.candidates as unknown[]).pop();
        assert.throws(() => validateV4Result(JSON.stringify(malformed), bound), /exactly 5 candidates/);
      }
    }
    const output = result.artifacts[0]; artifacts.push(researchFixtureArtifact(output.kind, output.content, stageId));
  }
});
