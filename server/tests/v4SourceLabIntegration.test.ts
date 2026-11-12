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
import { sourceLabProtocol, createSourceLabSeed, SOURCE_LAB_SCENARIOS } from "../src/v4/sourceLabProtocol.js";
import { V4SourceLabProvider } from "../src/v4/sourceLabProvider.js";
import { createV4Router } from "../src/v4/routes.js";
import { V4PresentationService } from "../src/v4/presentation.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-v4-source-chain-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  const calls: V4ProviderRequest[] = [];
  const sourceProvider = new V4SourceLabProvider();
  const provider = { mode: "simulation" as const, complete(request: V4ProviderRequest) {
    calls.push({ ...request, artifacts: structuredClone(request.artifacts), preparedInput: structuredClone(request.preparedInput) });
    return sourceProvider.complete(request);
  } };
  const controller = new V4Controller({ store, provider, stageProtocols: [sourceLabProtocol] });
  t.after(async () => {
    controller.dispose();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^autophysicist-v4-source-chain-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return { root, store, calls, provider, controller };
}

for (const scenario of ["success", "unknown", "ledger_format_once"] as const) {
  test(`actual Source protocol ${scenario}: local intake, bounded JSON authors, frozen Literature checkpoint`, async t => {
    const f = await fixture(t);
    const initial = await f.controller.create({ seed: createSourceLabSeed(scenario), stageProtocolId: sourceLabProtocol.id,
      limits: { retryBackoffMs: 0 } });
    const result = await f.controller.command(initial.id, { action: "auto", requestId: "source-auto" });
    assert.equal(result.status, "paused");
    assert.equal(result.stageId, "idea_generation");
    assert.equal(result.terminal, null, "a short-chain checkpoint is not a scientific final outcome");
    assert.equal(result.totalRequests, scenario === "ledger_format_once" ? 4 : 3);
    assert.equal(f.calls.length, result.totalRequests);
    for (const stageId of sourceLabProtocol.stageIds) assert.equal(result.stages[stageId].status, "accepted");
    assert.equal(result.stages.reference_intake.requests, 0);
    assert.equal(result.artifacts.find(artifact => artifact.stageId === "reference_intake" && artifact.kind === "reference_intake")?.author, "local_mechanical");
    assert.equal(result.stages.source_resolution_digest.requests, 1);
    assert.equal(result.stages.source_formula_ledger.calls.scientific_repair, 0);
    assert.equal(result.stages.source_formula_ledger.calls.format_repair, scenario === "ledger_format_once" ? 1 : 0);
    assert.equal(result.stages.literature_survey.requests, 1);
    assert.equal(result.stages.idea_generation.status, "not_started");
    assert.equal(result.artifacts.some(artifact => artifact.kind === "idea_board"), false);
    for (const call of f.calls) {
      const saved = result.attempts.find(attempt => attempt.id === call.attemptId)!;
      assert.deepEqual(saved.preparedInput, call.preparedInput, "the exact request survives dispatch and finalization");
      assert.ok(saved.preparedInput!.inputBytes > 0);
      assert.ok(saved.preparedInput!.inputTokenUpperBound + saved.preparedInput!.maxOutputTokens + saved.preparedInput!.safetyTokens <= saved.preparedInput!.contextTokens);
    }
    const digest = result.artifacts.find(artifact => artifact.kind === "source_resolution_digest")!;
    const ledgerCall = f.calls.find(call => call.stageId === "source_formula_ledger")!;
    assert.deepEqual(ledgerCall.artifacts.find(artifact => artifact.id === digest.id), digest);
    const before = JSON.stringify(result);
    const recovered = new V4Controller({ store: new V4SessionStore(f.store.rootPath), provider: f.provider, stageProtocols: [sourceLabProtocol] });
    try {
      for (const action of ["continue", "auto", "pause", "recover"] as const)
        assert.equal(JSON.stringify(await recovered.command(initial.id, { requestId: `checkpoint-${action}`, action })), before);
      assert.equal(f.calls.length, result.totalRequests);
    } finally { recovered.dispose(); }
  });
}

test("a saved Source response recovers using its exact prepared input without another author request", async t => {
  const f = await fixture(t);
  const initial = await f.controller.create({ seed: createSourceLabSeed(), stageProtocolId: sourceLabProtocol.id });
  await f.controller.command(initial.id, { action: "continue", requestId: "local-intake" });
  const commit = f.store.commit.bind(f.store);
  let failed = false;
  t.mock.method(f.store, "commit", async (id: string, revision: number, next: V4Session) => {
    if (!failed && next.stages.source_resolution_digest.status === "accepted") {
      failed = true; throw new Error("isolated acceptance write fault");
    }
    return commit(id, revision, next);
  });
  await assert.rejects(f.controller.command(initial.id, { action: "continue", requestId: "digest-author" }), /write fault/);
  const recorded = (await f.store.read(initial.id))!;
  const attempt = recorded.attempts[0];
  assert.equal(attempt.status, "response_recorded");
  assert.ok(attempt.preparedInput?.prompt);
  f.controller.dispose();
  const restarted = new V4Controller({ store: new V4SessionStore(f.store.rootPath), provider: f.provider, stageProtocols: [sourceLabProtocol] });
  try {
    const result = await restarted.command(initial.id, { action: "recover", requestId: "recover-digest" });
    assert.equal(result.stages.source_resolution_digest.status, "accepted");
    assert.equal(f.calls.length, 1);
    assert.deepEqual(result.attempts[0].preparedInput, attempt.preparedInput);
    assert.equal(result.attempts[0].responseSha256, attempt.responseSha256);
  } finally { restarted.dispose(); }
});

test("Source HTTP entry requires explicit fixture simulation and stops before Idea Generation", async t => {
  const f = await fixture(t);
  let compiles = 0;
  const presentation = new V4PresentationService({ rootPath: path.join(f.root, "presentations"),
    readSession: id => f.controller.read(id), compiler: async () => { compiles++; return { log: "Injected local compiler failure; no model fallback." }; } });
  const app = express();
  app.use(express.json());
  app.use("/api/v4", createV4Router(f.controller, { sourceLab: true, presentation }));
  app.use((error: Error, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    void next;
    res.status(500).json({ error: error.message });
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4`;
    const post = (suffix: string, value: unknown) => fetch(base + suffix, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
    const status = await (await fetch(base + "/status")).json();
    assert.equal(status.sourceLab.enabled, true);
    assert.equal(status.sourceLab.liveRetrieval, false);
    assert.deepEqual(status.sourceLab.scenarios, SOURCE_LAB_SCENARIOS);
    assert.equal(f.calls.length, 0);
    for (const body of [{ mode: "real", scenario: "success" }, { mode: "simulation", scenario: "success", sourcePath: "private-file" }, { mode: "simulation", scenario: "success", modelId: "real-provider" }])
      assert.equal((await post("/source-lab/sessions", body)).status, 400);
    await assert.rejects(fs.access(f.store.rootPath), { code: "ENOENT" });
    const created = await post("/source-lab/sessions", { mode: "simulation", scenario: "success" });
    assert.equal(created.status, 201);
    const session = await created.json() as V4Session;
    const first = await post(`/sessions/${session.id}/commands`, { action: "auto", requestId: "http-short-chain" });
    assert.equal(first.status, 200);
    const completed = await first.json() as V4Session;
    assert.equal(completed.stageId, "idea_generation");
    assert.equal(completed.status, "paused");
    assert.equal(completed.totalRequests, 3);
    const replay = await post(`/sessions/${session.id}/commands`, { action: "auto", requestId: "another-click" });
    assert.deepEqual(await replay.json(), completed);
    const endpoint = `/sessions/${session.id}/presentations/source_formula_ledger`;
    assert.deepEqual(await (await fetch(base + endpoint)).json(), []);
    assert.equal(compiles, 0, "passive reads cannot generate reports");
    const render = await post(endpoint, { requestId: "failed-pdf" });
    assert.equal(render.status, 200, await render.clone().text());
    const failed = await render.json();
    assert.equal(failed.status, "failed");
    assert.equal(compiles, 1);
    const repeated = await post(endpoint, { requestId: "failed-pdf" });
    assert.deepEqual(await repeated.json(), failed);
    const unapproved = await post(endpoint, { requestId: "not-a-retry" });
    assert.equal(unapproved.status, 409);
    assert.equal(compiles, 1, "new request IDs cannot silently retry a failed presentation");
    for (let index = 2; index <= 3; index++) {
      const retry = await post(endpoint, { requestId: `explicit-retry-${index}`, retry: true });
      assert.equal(retry.status, 200);
      assert.equal((await retry.json()).status, "failed");
    }
    assert.equal((await post(endpoint, { requestId: "over-cap", retry: true })).status, 409);
    assert.equal(compiles, 3);
    const receipts = await (await fetch(base + endpoint)).json();
    assert.equal(receipts.length, 3);
    const accepted = await fetch(base + endpoint + `/${failed.attemptId}/json`);
    assert.equal(accepted.status, 200);
    assert.deepEqual(await accepted.json(), completed.artifacts.find(item => item.kind === "source_formula_ledger")!.content);
    assert.equal((await fetch(base + endpoint + `/${failed.attemptId}/pdf`)).status, 404);
    assert.deepEqual(await f.controller.read(session.id), completed, "PDF failure/retries must not change the scientific checkpoint");
    assert.equal(f.calls.length, 3, "presentation never falls back to a model");
  } finally {
    presentation.dispose();
    await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); });
  }
});
