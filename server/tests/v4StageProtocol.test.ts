import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller, V4ProtocolError } from "../src/v4/controller.js";
import { fingerprintForSession, V4_STAGE_IDS } from "../src/v4/contract.js";
import { mockStageSuccess } from "../src/v4/mockProvider.js";
import { V4SessionStore, V4StoreIntegrityError } from "../src/v4/sessionStore.js";
import type { V4PreparedInput, V4StageProtocol } from "../src/v4/stageProtocol.js";
import type { V4Provider, V4ProviderRequest, V4Session, V4StageResult } from "../src/v4/types.js";

const ID = "isolated-source-four-v1";
const SHA = "e".repeat(64);
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

function prepared(request: V4ProviderRequest): V4PreparedInput {
  const prompt = JSON.stringify({ stageId: request.stageId, inputFingerprint: request.inputFingerprint,
    artifacts: request.artifacts, repairIssues: request.repairIssues, instructions: "Synthetic protocol test only: x^2, χ₆ and complete final field." });
  const inputBytes = Buffer.byteLength(prompt);
  return { protocolId: ID, protocolSha256: SHA, prompt, promptSha256: hash(prompt), inputBytes,
    inputTokenUpperBound: inputBytes, contextTokens: 100_000, maxOutputTokens: 1000, safetyTokens: 100,
    estimateKind: "utf8_byte_upper_bound", readArtifactIds: request.artifacts.map(artifact => artifact.id),
    sourceReceipts: [{ sourceId: "fixture", status: "synthetic", complete: true, finalField: "not omitted" }],
    responseTemplate: { ...mockStageSuccess(request), note: "template, not accepted science" } };
}

function protocol(overrides: Partial<V4StageProtocol> = {}): V4StageProtocol {
  return { id: ID, definitionSha256: SHA, stageIds: V4_STAGE_IDS.slice(0, 4), prepare: prepared, validate: () => [], ...overrides };
}

async function fixture(t: TestContext, selected = protocol(), complete?: V4Provider["complete"]) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-v4-protocol-"));
  const store = new V4SessionStore(root);
  const requests: V4ProviderRequest[] = [];
  const controllers: V4Controller[] = [];
  const provider: V4Provider = { mode: "simulation", async complete(request) {
    requests.push({ ...request, artifacts: structuredClone(request.artifacts),
      ...(request.preparedInput ? { preparedInput: structuredClone(request.preparedInput) } : {}) });
    return complete ? complete(request) : JSON.stringify(mockStageSuccess(request));
  } };
  const controller = (bound = selected, nextStore = store) => {
    const engine = new V4Controller({ store: nextStore, provider, stageProtocols: [bound] });
    controllers.push(engine);
    return engine;
  };
  const engine = controller();
  const created = await engine.create({ seed: { source: "synthetic immutable source" }, stageProtocolId: ID, limits: { retryBackoffMs: 0 } });
  t.after(async () => {
    controllers.forEach(instance => instance.dispose());
    const resolved = path.resolve(root);
    const relative = path.relative(path.resolve(os.tmpdir()), resolved);
    assert.ok(relative && !relative.startsWith("..") && !path.isAbsolute(relative));
    assert.equal(path.dirname(relative), ".");
    assert.ok(path.basename(resolved).startsWith("autophysicist-v4-protocol-"));
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await fs.rm(resolved, { recursive: true, force: true, maxRetries: 0 }); return; }
      catch (error) {
        if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        if (attempt === 2) { t.diagnostic(`Locked temporary fixture retained: ${resolved}`); return; }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
  });
  return { root, store, requests, provider, engine, created, controller };
}

test("stage protocol identity is immutable, fingerprint-bound and rejected when missing or changed at restart", async t => {
  const f = await fixture(t);
  assert.equal(f.created.stageProtocolId, ID);
  assert.equal(f.created.stageProtocolSha256, SHA);
  const fingerprint = fingerprintForSession(f.created);
  assert.notEqual(fingerprint, fingerprintForSession({ ...f.created, stageProtocolSha256: "d".repeat(64) }));
  await assert.rejects(f.engine.create({ seed: { x: 1 }, stageProtocolId: "unknown" }), V4ProtocolError);
  const unregistered = new V4Controller({ store: f.store, provider: f.provider });
  t.after(() => unregistered.dispose());
  await assert.rejects(unregistered.read(f.created.id), /stage protocol binding/);
  const changed = f.controller(protocol({ definitionSha256: "d".repeat(64) }));
  await assert.rejects(changed.read(f.created.id), /stage protocol binding/);
  for (const fields of [{ stageProtocolId: "replacement" }, { stageProtocolSha256: "d".repeat(64) }]) {
    await assert.rejects(f.store.commit(f.created.id, 0, { ...f.created, revision: 1, ...fields }), V4StoreIntegrityError);
  }
  const stripped = structuredClone(f.created);
  delete stripped.stageProtocolId; delete stripped.stageProtocolSha256; stripped.revision++;
  await assert.rejects(f.store.commit(f.created.id, 0, stripped), V4StoreIntegrityError);
  assert.equal(f.requests.length, 0);
  assert.deepEqual(await f.store.read(f.created.id), f.created);
});

test("invalid duplicate/protocol stage registration is rejected before any store access", () => {
  const store = { rootPath: "not-used", read: async () => { throw new Error("unexpected read"); } };
  const provider = { mode: "simulation", complete: async () => { throw new Error("unexpected dispatch"); } };
  for (const list of [[protocol(), protocol()], [protocol({ stageIds: ["invented-stage"] })], [protocol({ definitionSha256: "wrong" })], [protocol({ stageIds: [] })]]) {
    assert.throws(() => new V4Controller({ store: store as never, provider: provider as never, stageProtocols: list }), V4ProtocolError);
  }
});

test("four accepted protocol stages each dispatch once, persist exact input, then pause before any Idea call", async t => {
  let prepares = 0;
  const f = await fixture(t, protocol({ prepare(request) { prepares++; return prepared(request); } }));
  const ended = await f.engine.command(f.created.id, { requestId: "short-chain", action: "auto" });
  assert.equal(ended.totalRequests, 4);
  assert.equal(f.requests.length, 4);
  assert.equal(prepares, 4, "finalization never prepares another prompt");
  assert.equal(ended.stageId, "idea_generation");
  assert.equal(ended.status, "paused");
  assert.equal(ended.terminal, null);
  assert.equal(ended.activeAttemptId, null);
  assert.equal(ended.activeCommandKey, null);
  assert.equal(ended.stages.idea_generation.status, "not_started");
  assert.equal(ended.stages.idea_generation.requests, 0);
  for (const [index, request] of f.requests.entries()) {
    assert.deepEqual(ended.attempts[index].preparedInput, request.preparedInput);
    assert.equal(request.preparedInput!.inputBytes, Buffer.byteLength(request.preparedInput!.prompt));
    assert.equal(request.preparedInput!.promptSha256, hash(request.preparedInput!.prompt));
    assert.equal(ended.stages[request.stageId].status, "accepted");
    assert.equal(ended.stages[request.stageId].requests, 1);
  }
  const restart = f.controller(protocol(), new V4SessionStore(f.root));
  for (const action of ["continue", "auto", "pause", "recover"] as const) {
    assert.deepEqual(await restart.command(f.created.id, { requestId: `unsupported-${action}`, action }), ended);
  }
  assert.deepEqual(await f.store.read(f.created.id), ended);
  assert.equal(f.requests.length, 4);
  const stopped = await restart.command(f.created.id, { requestId: "stop-short-checkpoint", action: "stop" });
  assert.equal(stopped.terminal?.kind, "cancelled");
  assert.equal(stopped.totalRequests, 4);
});

const preflightFaults: Array<[string, (value: V4PreparedInput) => void]> = [
  ["prompt SHA", value => { value.promptSha256 = "a".repeat(64); }],
  ["protocol SHA", value => { value.protocolSha256 = "a".repeat(64); }],
  ["protocol id", value => { value.protocolId = "another"; }],
  ["UTF8 bytes", value => { value.inputBytes--; }],
  ["optimistic tokens", value => { value.inputTokenUpperBound = value.inputBytes - 1; }],
  ["context capacity", value => { value.contextTokens = value.inputTokenUpperBound; }],
  ["unknown read id", value => { value.readArtifactIds.push("missing-source"); }],
  ["duplicate read id", value => { value.readArtifactIds.push(value.readArtifactIds[0]); }],
  ["missing subject", value => { value.readArtifactIds = []; }],
  ["non-finite receipt", value => { value.sourceReceipts[0].number = Infinity; }],
];
for (const [name, change] of preflightFaults) {
  test(`invalid prepared ${name} stops technically before reserving any provider request`, async t => {
    const f = await fixture(t, protocol({ prepare(request) { const value = prepared(request); change(value); return value; } }));
    const stopped = await f.engine.command(f.created.id, { requestId: "preflight-fault", action: "auto" });
    assert.equal(stopped.terminal?.kind, "technical_stop");
    assert.equal(stopped.terminal?.decisionAttemptId, null);
    assert.equal(stopped.totalRequests, 0);
    assert.equal(stopped.attempts.length, 0);
    assert.equal(f.requests.length, 0);
    assert.equal(stopped.stages.reference_intake.requests, 0);
    assert.deepEqual(stopped.artifacts, f.created.artifacts);
  });
}

test("prepare exception stops locally and never becomes a transport retry", async t => {
  const f = await fixture(t, protocol({ prepare() { throw new Error("source input cannot be assembled"); } }));
  const stopped = await f.engine.command(f.created.id, { requestId: "preflight-throws", action: "continue" });
  assert.equal(stopped.terminal?.kind, "technical_stop");
  assert.match(stopped.terminal?.reason ?? "", /source input cannot be assembled/);
  assert.equal(stopped.totalRequests, 0);
  assert.equal(stopped.attempts.length, 0);
  assert.equal(stopped.stages.reference_intake.calls.transport_retry, 0);
});

test("provider mutation cannot alter prepared evidence or accepted upstream authority", async t => {
  const f = await fixture(t, protocol(), async request => {
    const valid = mockStageSuccess(request);
    request.preparedInput!.sourceReceipts[0].finalField = "provider mutated its copy";
    request.preparedInput!.responseTemplate.extra = true;
    request.artifacts[0].content.source = "provider changed source";
    return JSON.stringify(valid);
  });
  const accepted = await f.engine.command(f.created.id, { requestId: "defensive-copy", action: "continue" });
  assert.deepEqual(accepted.attempts[0].preparedInput, f.requests[0].preparedInput);
  assert.deepEqual(accepted.artifacts[0], f.created.artifacts[0]);
  assert.equal(accepted.attempts[0].status, "accepted");
});

test("raw-response recovery validates the original prepared input without calling a replaced prepare function", async t => {
  let prepares = 0;
  const f = await fixture(t, protocol({ prepare(request) { prepares++; return prepared(request); } }));
  const commit = f.store.commit.bind(f.store);
  let interrupted = false;
  t.mock.method(f.store, "commit", async (id: string, revision: number, next: V4Session) => {
    if (!interrupted && next.attempts.some(attempt => attempt.status === "accepted")) {
      interrupted = true; throw new Error("isolated acceptance publication failure");
    }
    return commit(id, revision, next);
  });
  await assert.rejects(f.engine.command(f.created.id, { requestId: "save-raw", action: "continue" }), /publication failure/);
  const saved = (await new V4SessionStore(f.root).read(f.created.id))!;
  assert.equal(saved.attempts[0].status, "response_recorded");
  f.engine.dispose();
  let observed: V4PreparedInput | undefined;
  const restart = f.controller(protocol({ prepare() { throw new Error("Must not prepare during recovery"); }, validate(_result, request) {
    observed = request.preparedInput; return [];
  } }), new V4SessionStore(f.root));
  const recovered = await restart.command(f.created.id, { requestId: "recover-raw", action: "recover" });
  assert.equal(recovered.attempts[0].status, "accepted");
  assert.deepEqual(observed, saved.attempts[0].preparedInput);
  assert.deepEqual(recovered.attempts[0].preparedInput, saved.attempts[0].preparedInput);
  assert.equal(prepares, 1);
  assert.equal(f.requests.length, 1);
  assert.equal(recovered.totalRequests, 1);
});

test("protocol output issues use the existing single format repair and preserve raw author bytes", async t => {
  const raws: string[] = [];
  const f = await fixture(t, protocol({ validate(result) {
    return result.artifacts[0]?.content.status === "complete" ? [] : ["content.status must explicitly be complete or a supported incomplete state"];
  } }), async request => {
    const result = mockStageSuccess(request);
    if (request.kind === "format_repair") result.artifacts[0].content.status = "complete";
    const raw = JSON.stringify(result); raws.push(raw); return raw;
  });
  const rejected = await f.engine.command(f.created.id, { requestId: "bad-output", action: "continue" });
  assert.equal(rejected.attempts[0].status, "rejected");
  assert.equal(rejected.nextCallKind, "format_repair");
  assert.equal(rejected.stageId, "reference_intake");
  const repaired = await f.engine.command(f.created.id, { requestId: "fix-format", action: "continue" });
  assert.equal(repaired.stageId, "source_resolution_digest");
  assert.equal(repaired.stages.reference_intake.calls.format_repair, 1);
  assert.equal(repaired.stages.reference_intake.calls.scientific_repair, 0);
  assert.deepEqual(repaired.attempts.map(attempt => attempt.response), raws);
  assert.match(f.requests[1].preparedInput!.prompt, /content.status/);
});

test("materialization adds only mechanical fields and cannot rewrite scientific output or its disposition", async t => {
  const good = await fixture(t, protocol({ materialize(result) {
    result.artifacts[0].content.boundSourceId = "seed"; return result;
  } }));
  const accepted = await good.engine.command(good.created.id, { requestId: "bind-known", action: "continue" });
  assert.equal(accepted.artifacts[1].content.boundSourceId, "seed");
  assert.equal(JSON.parse(accepted.attempts[0].response!).artifacts[0].content.boundSourceId, undefined);
  const bad = await fixture(t, protocol({ materialize(result) {
    result.decision.summary = "rewritten science"; return result;
  } }));
  const rejected = await bad.engine.command(bad.created.id, { requestId: "bad-materialization", action: "continue" });
  assert.equal(rejected.stageId, "reference_intake");
  assert.equal(rejected.nextCallKind, "format_repair");
  assert.match(rejected.attempts[0].error ?? "", /changed an authored value/);
  assert.deepEqual(rejected.artifacts, bad.created.artifacts);
});

test("authored exhaustion fallback also uses the exact prepared input without preparing again", async t => {
  let prepares = 0;
  const f = await fixture(t, protocol({ prepare(request) { prepares++; return prepared(request); } }), async request => {
    const result = mockStageSuccess(request);
    result.disposition = "retry_current";
    result.artifacts = [];
    result.onExhaustion = "evidence_insufficient";
    result.decision.remainingClaims = "insufficient";
    result.decision.remainingContribution = "unassessed";
    return JSON.stringify(result);
  });
  await f.engine.command(f.created.id, { requestId: "first-defect", action: "continue" });
  const ended = await f.engine.command(f.created.id, { requestId: "one-repair", action: "continue" });
  assert.equal(ended.terminal?.kind, "evidence_insufficient");
  assert.equal(prepares, 2);
  assert.equal(ended.totalRequests, 2);
  assert.equal(ended.stages.reference_intake.calls.scientific_repair, 1);
});

function mechanicalIntake(request: V4ProviderRequest): V4StageResult {
  const result = mockStageSuccess(request);
  result.decision.reviewStatus = "not_required";
  result.decision.remainingClaims = "unassessed";
  result.decision.remainingContribution = "unassessed";
  result.artifacts[0].content = { sourceId: "synthetic-source", rawSha256: "a".repeat(64), identityOnly: true };
  return result;
}

test("local Reference Intake accepts only its mechanical artifact at zero request/attempt cost", async t => {
  let localCalls = 0;
  let prepares = 0;
  const f = await fixture(t, protocol({ localIntake(request) { localCalls++; return mechanicalIntake(request); }, prepare(request) { prepares++; return prepared(request); } }));
  const intake = await f.engine.command(f.created.id, { requestId: "mechanical-intake", action: "continue" });
  assert.equal(intake.stageId, "source_resolution_digest");
  assert.equal(intake.artifacts[1].author, "local_mechanical");
  assert.equal(intake.stages.reference_intake.status, "accepted");
  assert.equal(intake.stages.reference_intake.requests, 0);
  assert.equal(intake.totalRequests, 0);
  assert.equal(intake.attempts.length, 0);
  assert.equal(prepares, 0);
  const ended = await f.engine.command(f.created.id, { requestId: "other-three", action: "auto" });
  assert.equal(ended.status, "paused");
  assert.equal(ended.stageId, "idea_generation");
  assert.equal(ended.totalRequests, 3);
  assert.equal(f.requests.length, 3);
  assert.equal(prepares, 3);
  assert.equal(localCalls, 1, "localIntake cannot run in Digest/Ledger/Literature");
});

test("local intake cannot create a scientific verdict or declare scientific support", async t => {
  for (const bad of ["terminal", "supported"] as const) {
    const f = await fixture(t, protocol({ localIntake(request) {
      const result = mechanicalIntake(request);
      if (bad === "terminal") { result.disposition = "close_evidence_insufficient"; result.decision.reviewStatus = "complete"; }
      else result.decision.remainingClaims = "supported";
      return result;
    } }));
    const ended = await f.engine.command(f.created.id, { requestId: `bad-local-${bad}`, action: "continue" });
    assert.equal(ended.terminal?.kind, "technical_stop");
    assert.equal(ended.terminal?.decisionAttemptId, null);
    assert.equal(ended.totalRequests, 0);
    assert.equal(ended.attempts.length, 0);
    assert.deepEqual(ended.artifacts, f.created.artifacts);
  }
});
