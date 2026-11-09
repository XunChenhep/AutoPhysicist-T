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
import { fingerprintForSession } from "../src/v4/contract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { createManualResearchRouter } from "../src/v4/manualResearchRoutes.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { LITERATURE_ASSESSMENT_BINDING } from "../src/v4/literatureAssessmentPolicy.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING, DATA_DERIVATION_ASSESSMENT_POLICY,
  hasDataDerivationAssessmentPolicy, validDataDerivationAssessmentPolicy } from "../src/v4/dataDerivationAssessmentPolicy.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";

const sourcePackage = { files: [{ fileName: "synthetic.tex", mediaType: "application/x-tex",
  contentBase64: Buffer.from(String.raw`\documentclass{article}\begin{document}Synthetic policy fixture only. \[q=2r\]\end{document}`).toString("base64") }] };
const manualProvider = { modelId: "offline-policy-test", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 };

async function fixture(t: TestContext, protocol: V4StageProtocol = manualResearchProtocol) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-data-derivation-policy-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  let sends = 0;
  const provider = { mode: "simulation" as const, complete: async () => { sends++; throw new Error("No provider allowed in policy tests."); } };
  const controller = new V4Controller({ store, provider, stageProtocols: [protocol] });
  t.after(async () => {
    controller.dispose(); assert.equal(sends, 0);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-data-derivation-policy-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const input = { seed: await buildSourcePackage(sourcePackage), stageProtocolId: protocol.id, manualProvider };
  return { store, controller, input, provider };
}

test("Data and Derivation policy pins eight stages independently without changing prior policy or workflow hashes", () => {
  const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  assert.equal(SOURCE_ASSESSMENT_BINDING.sha256, "3ff88d49e1594145c107f391289730f6d4af32c20da6294c4dd96a4f0012df5b");
  assert.equal(LITERATURE_ASSESSMENT_BINDING.sha256, "61e1fa37330bc54a81721f7ec2ebaf8720bd9b95419930ed85098a3cd0e68e21");
  assert.equal(IDEA_ASSESSMENT_BINDING.sha256, "ea3e6638b257b9417353068ba51abc26ef9661e79adf22adffa25f625b757fb6");
  assert.equal(sha(WORKFLOW_DEFINITION.forwardWorkflow), "f5aa1bcb87b62a3aee0ac1d1bca0380eb9286b357deb60f0072b635fd78e7253");
  assert.equal(manualResearchProtocol.definitionSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
  assert.equal(DATA_DERIVATION_ASSESSMENT_POLICY.version, "4.2.3-data-derivation-assessment-v1");
  assert.equal(DATA_DERIVATION_ASSESSMENT_POLICY.responseFormat, "data_derivation_assessment_slots_v1");
  assert.deepEqual(DATA_DERIVATION_ASSESSMENT_POLICY.stageIds, ["data_need_check", "data_contract", "data_auto_acquisition", "data_intake_validation",
    "derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check"]);
  assert.equal(DATA_DERIVATION_ASSESSMENT_BINDING.sha256, sha(DATA_DERIVATION_ASSESSMENT_POLICY));
  assert.equal(validDataDerivationAssessmentPolicy(undefined), true);
  assert.equal(hasDataDerivationAssessmentPolicy({}), false);
  assert.equal(hasDataDerivationAssessmentPolicy({ dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING } }), true);
  for (const value of [null, {}, [], { ...IDEA_ASSESSMENT_BINDING },
    { ...DATA_DERIVATION_ASSESSMENT_BINDING, sha256: "0".repeat(64) }, { ...DATA_DERIVATION_ASSESSMENT_BINDING, extra: true }]) {
    assert.equal(validDataDerivationAssessmentPolicy(value), false);
    assert.throws(() => hasDataDerivationAssessmentPolicy({ dataDerivationAssessmentPolicy: value }), /no implicit migration/);
  }
});

test("low-level Data and Derivation opt-in is independent of all three earlier bindings and preserves allowances", async t => {
  const f = await fixture(t), sessions: V4Session[] = [];
  for (const source of [false, true]) for (const literature of [false, true]) for (const idea of [false, true]) for (const native of [false, true]) {
    const state = await f.controller.create({ ...f.input,
      ...(source ? { sourceAssessmentPolicy: { ...SOURCE_ASSESSMENT_BINDING } } : {}),
      ...(literature ? { literatureAssessmentPolicy: { ...LITERATURE_ASSESSMENT_BINDING } } : {}),
      ...(idea ? { ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING } } : {}),
      ...(native ? { dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING } } : {}) });
    assert.deepEqual(state.sourceAssessmentPolicy, source ? SOURCE_ASSESSMENT_BINDING : undefined);
    assert.deepEqual(state.literatureAssessmentPolicy, literature ? LITERATURE_ASSESSMENT_BINDING : undefined);
    assert.deepEqual(state.ideaAssessmentPolicy, idea ? IDEA_ASSESSMENT_BINDING : undefined);
    assert.deepEqual(state.dataDerivationAssessmentPolicy, native ? DATA_DERIVATION_ASSESSMENT_BINDING : undefined);
    assert.deepEqual(await f.controller.read(state.id), state);
    assert.equal(state.totalRequests, 0); assert.deepEqual(state.attempts, []); sessions.push(state);
  }
  for (const state of sessions) {
    assert.deepEqual(state.limits, sessions[0].limits);
    assert.deepEqual(Object.keys(state.stages), Object.keys(sessions[0].stages));
    assert.equal(state.stageProtocolSha256, sessions[0].stageProtocolSha256);
    assert.deepEqual(state.artifacts, sessions[0].artifacts);
  }
  assert.equal((await f.controller.create({ seed: { synthetic: true } })).dataDerivationAssessmentPolicy, undefined);
});

test("invalid bindings and non-manual Data and Derivation opt-in fail before persistence or dispatch", async t => {
  const f = await fixture(t);
  for (const dataDerivationAssessmentPolicy of [null, { ...DATA_DERIVATION_ASSESSMENT_BINDING, version: "unknown" },
    { ...DATA_DERIVATION_ASSESSMENT_BINDING, extra: true }, { ...IDEA_ASSESSMENT_BINDING }]) {
    await assert.rejects(f.controller.create({ ...f.input,
      dataDerivationAssessmentPolicy: dataDerivationAssessmentPolicy as V4Session["dataDerivationAssessmentPolicy"] }), /Data and Derivation assessment requires/);
  }
  await assert.rejects(f.controller.create({ seed: { synthetic: true }, dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING } }), /Data and Derivation assessment requires/);
  assert.deepEqual((await f.store.list()).sessions, []);
});

test("Data and Derivation changes input identity but cannot be added to, removed from or replaced in an existing journal", async t => {
  const f = await fixture(t), legacy = await f.controller.create({ ...f.input, ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING } });
  const adopted = structuredClone(legacy); adopted.revision++; adopted.dataDerivationAssessmentPolicy = { ...DATA_DERIVATION_ASSESSMENT_BINDING };
  assert.notEqual(fingerprintForSession(adopted), fingerprintForSession(legacy));
  assert.deepEqual(adopted.ideaAssessmentPolicy, legacy.ideaAssessmentPolicy); assert.deepEqual(adopted.artifacts, legacy.artifacts);
  await assert.rejects(f.store.commit(legacy.id, legacy.revision, adopted), /Data and Derivation assessment policy is creation-only/);
  const native = await f.controller.create({ ...f.input, dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING } });
  const removed = structuredClone(native); removed.revision++; delete removed.dataDerivationAssessmentPolicy;
  await assert.rejects(f.store.commit(native.id, native.revision, removed), /Data and Derivation assessment policy is creation-only/);
  const replaced = structuredClone(native); replaced.revision++; replaced.dataDerivationAssessmentPolicy!.sha256 = "0".repeat(64);
  await assert.rejects(f.store.commit(native.id, native.revision, replaced), /Invalid Data and Derivation assessment policy/);
  assert.deepEqual(await f.controller.read(legacy.id), legacy); assert.deepEqual(await f.controller.read(native.id), native);
});

test("store publication and controller reads reject malformed Data and Derivation binding without migration", async t => {
  const f = await fixture(t), legacy = await f.controller.create(f.input);
  const malformed = structuredClone(legacy); malformed.id = `v4-${randomUUID()}`;
  malformed.dataDerivationAssessmentPolicy = { ...DATA_DERIVATION_ASSESSMENT_BINDING, sha256: "0".repeat(64) };
  await assert.rejects(f.store.create(malformed), /Invalid Data and Derivation assessment policy/);
  const reader = new V4Controller({ stageProtocols: [manualResearchProtocol], provider: f.provider,
    store: { rootPath: f.store.rootPath, read: async () => structuredClone(malformed),
      create: async () => { throw new Error("Read-only fixture."); }, commit: async () => { throw new Error("Read-only fixture."); } } });
  try { await assert.rejects(reader.read(malformed.id), /Unknown Data and Derivation assessment policy; no historical migration/); }
  finally { reader.dispose(); }
  assert.equal((await f.store.list()).sessions.length, 1);
});

test("prepared manual requests receive detached exact Data and Derivation policy and legacy prepared requests stay unchanged", async t => {
  const captured: Array<{ binding: unknown; fingerprint: string; stageId: string }> = [];
  const protocol: V4StageProtocol = { ...manualResearchProtocol, prepare(request: V4ProviderRequest) {
    captured.push({ binding: structuredClone(request.dataDerivationAssessmentPolicy), fingerprint: request.inputFingerprint, stageId: request.stageId });
    const prepared = manualResearchProtocol.prepare(request);
    if (request.dataDerivationAssessmentPolicy) request.dataDerivationAssessmentPolicy.sha256 = "0".repeat(64);
    return prepared;
  } };
  const f = await fixture(t, protocol), supplied = { ...DATA_DERIVATION_ASSESSMENT_BINDING };
  for (const native of [false, true]) {
    let state = await f.controller.create({ ...f.input, sourceAssessmentPolicy: { ...SOURCE_ASSESSMENT_BINDING },
      ...(native ? { dataDerivationAssessmentPolicy: supplied } : {}) });
    if (native) supplied.sha256 = "0".repeat(64);
    state = await f.controller.command(state.id, { requestId: "local-intake", action: "continue" });
    state = await f.controller.command(state.id, { requestId: "prepare-source", action: "continue" });
    assert.equal(state.stageId, "source_resolution_digest"); assert(state.activeAttemptId);
    const observed = captured.at(-1)!;
    assert.deepEqual(observed.binding, native ? DATA_DERIVATION_ASSESSMENT_BINDING : undefined);
    assert.equal(observed.fingerprint, fingerprintForSession(state)); assert.equal(state.totalRequests, 1);
    assert.deepEqual(state.dataDerivationAssessmentPolicy, native ? DATA_DERIVATION_ASSESSMENT_BINDING : undefined);
    const before = JSON.stringify(state.attempts), persisted = await f.controller.read(state.id);
    assert.deepEqual(persisted, state); assert.equal(JSON.stringify(persisted!.attempts), before);
    if (!native) {
      const adopted = structuredClone(state); adopted.revision++; adopted.dataDerivationAssessmentPolicy = { ...DATA_DERIVATION_ASSESSMENT_BINDING };
      await assert.rejects(f.store.commit(state.id, state.revision, adopted), /Data and Derivation assessment policy is creation-only/);
      assert.equal(JSON.stringify((await f.controller.read(state.id))!.attempts), before);
    }
  }
  assert.equal(captured.length, 2);
});

test("public manual creation binds Data and Derivation server-side and rejects client-controlled policy flags", async t => {
  const f = await fixture(t), router = createManualResearchRouter(f.controller);
  const layer = router.stack.find(item => item.route?.path === "/manual-research/sessions" && item.route.methods.post); assert(layer);
  const handler = layer.route.stack[0].handle as (request: Request, response: Response, next: NextFunction) => void;
  let status = 0;
  const invoke = (body: unknown) => new Promise<V4Session>((resolve, reject) => handler({ body } as Request,
    { status(code: number) { status = code; return this; }, json(value: V4Session) { resolve(value); } } as Response, reject));
  const body = { mode: "simulation", sourcePackage, manualProvider }, state = await invoke(body);
  assert.equal(status, 201);
  assert.deepEqual(state.sourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING);
  assert.deepEqual(state.literatureAssessmentPolicy, LITERATURE_ASSESSMENT_BINDING);
  assert.deepEqual(state.ideaAssessmentPolicy, IDEA_ASSESSMENT_BINDING);
  assert.deepEqual(state.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING);
  assert.deepEqual(await f.controller.read(state.id), state);
  for (const flag of [null, DATA_DERIVATION_ASSESSMENT_BINDING])
    await assert.rejects(invoke({ ...body, dataDerivationAssessmentPolicy: flag }), /Only declared manual-validation fields/);
  assert.equal((await f.store.list()).sessions.length, 1);
});
