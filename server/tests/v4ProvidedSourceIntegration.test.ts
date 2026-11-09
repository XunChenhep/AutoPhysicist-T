import assert from "node:assert/strict";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { providedSourceProtocol } from "../src/v4/providedSourceProtocol.js";
import { createV4Router } from "../src/v4/routes.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";
import { providedSourceTestSeed, providedSourceTestResult, PROVIDED_SOURCE_TEST_MODEL } from "./helpers/v4ProvidedSourceFixture.js";

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-v4-manual-chain-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  let sends = 0;
  const provider = { mode: "simulation" as const, complete: async () => { sends++; throw new Error("Manual handoff must never invoke any provider."); } };
  const controller = new V4Controller({ store, provider, stageProtocols: [providedSourceProtocol] });
  t.after(async () => {
    controller.dispose();
    assert.equal(sends, 0);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^autophysicist-v4-manual-chain-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return { root, store, provider, controller };
}

function requestFor(session: V4Session): V4ProviderRequest {
  const attempt = session.attempts.find(item => item.id === session.activeAttemptId)!;
  assert.equal(attempt.status, "waiting_manual");
  assert(attempt.preparedInput);
  return { sessionId: session.id, attemptId: attempt.id, stageId: attempt.stageId, kind: attempt.kind, modelId: attempt.modelId,
    inputFingerprint: attempt.inputFingerprint, subject: attempt.subject, artifacts: session.artifacts,
    requiredArtifactKinds: [attempt.stageId], repairIssues: session.repairIssues, signal: new AbortController().signal,
    preparedInput: attempt.preparedInput, manualProvider: session.manualProvider };
}
function submissionFor(session: V4Session, response?: string) {
  const request = requestFor(session);
  return { requestId: `submit-${request.attemptId}`, attemptId: request.attemptId, inputFingerprint: request.inputFingerprint,
    promptSha256: request.preparedInput!.promptSha256, response: response ?? JSON.stringify(providedSourceTestResult(request)) };
}

for (const tex of [true, false]) test(`provided ${tex ? "multi-chunk TeX" : "plain text"}: real manual/store protocol stops after Literature with three reservations and zero dispatch`, async t => {
  const f = await fixture(t);
  const text = tex ? String.raw`Test-only algebra, no fit or numerical evidence. \(y\) is notation.
\[y=x^2\]
` + "Transport filler without additional scientific claims.\n".repeat(255) + String.raw`\[z=y+1\]`
    : "y=x^2\nTest-only definition, no calibration, numerical computation or novelty claim.";
  const seed = providedSourceTestSeed(text, tex);
  let state = await f.controller.create({ seed, stageProtocolId: providedSourceProtocol.id, manualProvider: PROVIDED_SOURCE_TEST_MODEL });
  state = await f.controller.command(state.id, { requestId: "intake", action: "continue" });
  assert.equal(state.stageId, "source_resolution_digest");
  assert.equal(state.totalRequests, 0);
  assert.equal(state.artifacts[1].author, "local_mechanical");
  for (const stageId of providedSourceProtocol.stageIds.slice(1)) {
    assert.equal(state.stageId, stageId);
    state = await f.controller.command(state.id, { requestId: `prepare-${stageId}`, action: "auto" });
    const req = requestFor(state);
    assert(req.preparedInput!.prompt.includes(JSON.stringify(seed.source.text).slice(1, -1).slice(0, 50)));
    const waiting = structuredClone(state);
    const restarted = new V4Controller({ store: new V4SessionStore(f.store.rootPath), provider: f.provider, stageProtocols: [providedSourceProtocol] });
    try {
      for (const action of ["continue", "auto", "pause", "recover"] as const)
        assert.deepEqual(await restarted.command(state.id, { action, requestId: `waiting-${stageId}-${action}` }), waiting);
      const submission = submissionFor(state);
      state = await restarted.submitManual(state.id, submission);
      assert.equal(state.stages[stageId].status, "accepted", JSON.stringify(state.repairIssues));
      assert.equal(state.activeAttemptId, null, "acceptance never auto-prepares next stage");
      assert.equal(state.artifacts.find(item => item.kind === stageId)!.author, "externally_supplied");
      assert.deepEqual(await restarted.submitManual(state.id, submission), state);
      assert.deepEqual(await restarted.submitManual(state.id, { ...submission, requestId: "same-answer-noop-alias" }), state);
    } finally { restarted.dispose(); }
  }
  assert.equal(state.totalRequests, 3);
  assert.equal(state.status, "paused");
  assert.equal(state.stageId, "idea_generation");
  assert.equal(state.stages.idea_generation.status, "not_started");
  assert.equal(state.terminal, null);
  assert.equal(state.usage.status, "manual_external_usage_unknown");
  assert.equal(state.usage.inputTokens, null);
  assert(state.attempts.every(item => item.manualSubmission?.usage.status === "unknown"));
  const ledger = state.artifacts.find(item => item.kind === "source_formula_ledger")!.content;
  assert.equal((ledger.equations as unknown[]).length, tex ? 2 : 1);
  if (tex) assert((ledger.coverage as { reviewedChunkIds: string[] }).reviewedChunkIds.length > 1);
  const literature = state.artifacts.find(item => item.kind === "literature_survey")!.content;
  assert.equal((literature.coverage as Record<string, unknown>).liveRetrievalPerformed, false);
  assert.equal((literature.coverage as Record<string, unknown>).noveltyAssessment, "not_performed");
  for (const action of ["continue", "auto", "pause", "recover"] as const)
    assert.deepEqual(await f.controller.command(state.id, { action, requestId: `checkpoint-${action}` }), state);
});

test("provided source: malformed Ledger spends one format repair, never reauthors accepted Digest or consumes science repair", async t => {
  const f = await fixture(t);
  let state = await f.controller.create({ seed: providedSourceTestSeed(), stageProtocolId: providedSourceProtocol.id, manualProvider: PROVIDED_SOURCE_TEST_MODEL });
  state = await f.controller.command(state.id, { requestId: "intake-digest", action: "auto" });
  state = await f.controller.submitManual(state.id, submissionFor(state));
  const digest = structuredClone(state.artifacts.find(item => item.kind === "source_resolution_digest"));
  state = await f.controller.command(state.id, { requestId: "ledger-first", action: "continue" });
  state = await f.controller.submitManual(state.id, submissionFor(state, "invalid JSON not repaired into science"));
  assert.equal(state.stageId, "source_formula_ledger");
  assert.equal(state.nextCallKind, "format_repair");
  assert.equal(state.stages.source_formula_ledger.calls.scientific_repair, 0);
  state = await f.controller.command(state.id, { requestId: "ledger-format-repair", action: "continue" });
  assert.equal(state.stages.source_formula_ledger.calls.format_repair, 1);
  state = await f.controller.submitManual(state.id, submissionFor(state));
  assert.equal(state.stageId, "literature_survey", JSON.stringify(state.repairIssues));
  assert.deepEqual(state.artifacts.find(item => item.kind === "source_resolution_digest"), digest);
  state = await f.controller.command(state.id, { requestId: "literature", action: "continue" });
  state = await f.controller.submitManual(state.id, submissionFor(state));
  assert.equal(state.stageId, "idea_generation");
  assert.equal(state.totalRequests, 4);
});

test("provided source HTTP: strict creation, passive durable packet export, bound response and disabled live entry", async t => {
  const f = await fixture(t);
  const app = express();
  app.use(express.json({ limit: "256kb" }));
  app.use("/api/v4", createV4Router(f.controller, { providedSource: true }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4`;
    const post = (suffix: string, value: unknown) => fetch(base + suffix, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
    const seed = providedSourceTestSeed();
    const source = { fileName: seed.source.fileName, mediaType: seed.source.mediaType, contentBase64: seed.source.contentBase64 };
    const body = { mode: "simulation", source, manualProvider: PROVIDED_SOURCE_TEST_MODEL };
    const status = await (await fetch(base + "/status")).json();
    assert.equal(status.sourceValidation.enabled, true);
    assert.equal(status.sourceValidation.liveRetrieval, false);
    for (const invalid of [
      { ...body, mode: "real" }, { ...body, sourcePath: "private-file" }, { ...body, modelUrl: "https://example.invalid" },
      { ...body, source: { ...source, contentBase64: "//4=" } }, { ...body, source: { ...source, fileName: "paper.pdf", mediaType: "application/pdf" } },
      { ...body, source: { ...source, fileName: "../paper.tex" } }, { ...body, manualProvider: { modelId: "" } },
      { ...body, manualProvider: { ...PROVIDED_SOURCE_TEST_MODEL, apiKey: "not-a-real-key" } },
    ]) assert.equal((await post("/source-validation/sessions", invalid)).status, 400);
    await assert.rejects(fs.access(f.store.rootPath), { code: "ENOENT" });
    const response = await post("/source-validation/sessions", body);
    assert.equal(response.status, 201, await response.clone().text());
    let state = await response.json() as V4Session;
    assert.equal((await fetch(`${base}/sessions/${state.id}/manual-request`)).status, 409);
    assert.deepEqual(await (await fetch(`${base}/sessions/${state.id}`)).json(), state);
    state = await (await post(`/sessions/${state.id}/commands`, { requestId: "prepare", action: "auto" })).json();
    const exported = await fetch(`${base}/sessions/${state.id}/manual-request`);
    assert.match(exported.headers.get("content-disposition")!, /attachment/);
    const packet = await exported.json();
    assert.deepEqual(packet.preparedInput, state.attempts[0].preparedInput);
    assert.equal(packet.attemptId, state.activeAttemptId);
    assert.deepEqual(await f.controller.read(state.id), state, "export is entirely passive");
    const submission = submissionFor(state);
    assert.equal((await post(`/sessions/${state.id}/manual-response`, { ...submission, promptSha256: "0".repeat(64) })).status, 409);
    assert.equal((await post(`/sessions/${state.id}/manual-response`, { ...submission, usage: { inputTokens: -1, outputTokens: null } })).status, 400);
    assert.deepEqual(await f.controller.read(state.id), state);
    const submitted = await post(`/sessions/${state.id}/manual-response`, { ...submission, usage: { inputTokens: 7, outputTokens: null } });
    assert.equal(submitted.status, 200, await submitted.clone().text());
    state = await submitted.json();
    assert.equal(state.stageId, "source_formula_ledger", JSON.stringify(state.repairIssues));
    assert.equal(state.totalRequests, 1);
    assert.equal(state.attempts[0].manualSubmission!.usage.status, "operator_reported");
    assert.equal(state.attempts[0].manualSubmission!.usage.outputTokens, null);
    assert.equal((await fetch(`${base}/sessions/${state.id}/manual-request`)).status, 409);
    assert.equal((await post("/retrieval", {})).status, 404);
    assert.equal((await post(`/sessions/${state.id}/manual-response`, { ...submission, response: "different" })).status, 409);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
