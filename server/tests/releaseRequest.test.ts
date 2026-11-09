import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { once } from "node:events";
import { withReleaseIdentity, RELEASE_REQUEST_HEADER } from "../../src/releaseRequest.js";
import { FRONTEND_RELEASE_CONTRACT } from "../../shared/release-contract.generated.mjs";
import { createV4LabClient } from "../../src/v4ControlLabClient.js";
import { saveModels } from "../../src/api.js";
import { createReleaseWriteGuard } from "../src/services/releaseWriteGuard.js";

test("write identity covers every mutation method while preserving body, signals and caller headers", () => {
  const signal = new AbortController().signal;
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "post"]) {
    const headers = new Headers({ "Content-Type": "application/json", [RELEASE_REQUEST_HEADER]: "caller-stale-value" });
    const input = { method, signal, headers, body: "exact body" }, output = withReleaseIdentity(input);
    assert.equal(new Headers(output.headers).get(RELEASE_REQUEST_HEADER), FRONTEND_RELEASE_CONTRACT.fingerprint);
    assert.equal(headers.get(RELEASE_REQUEST_HEADER), "caller-stale-value");
    assert.equal(output.body, input.body); assert.equal(output.signal, signal);
    assert.equal(new Headers(output.headers).get("Content-Type"), "application/json");
  }
  for (const method of ["GET", "HEAD", "OPTIONS"]) {
    const input = { method }; assert.equal(withReleaseIdentity(input), input);
  }
});

test("legacy settings and v4 manual controls both send the same frontend release header", async t => {
  const calls: RequestInit[] = [];
  t.mock.method(globalThis, "fetch", async (_url, init: RequestInit = {}) => {
    calls.push(init); return new Response(JSON.stringify([]), { headers: { "Content-Type": "application/json" } });
  });
  await saveModels([]);
  await createV4LabClient((...args) => globalThis.fetch(...args)).command("v4-11111111-1111-4111-8111-111111111111", "pause", "explicit-request");
  assert.equal(calls.length, 2);
  assert.ok(calls.every(init => new Headers(init.headers).get(RELEASE_REQUEST_HEADER) === FRONTEND_RELEASE_CONTRACT.fingerprint));
});

test("Generate PDF and an explicit retry preserve the compiled release, JSON content type and exact render intent", async () => {
  const sessionId = "v4-11111111-1111-4111-8111-111111111111", stageId = "source_formula_ledger";
  const calls: Array<{ url: string; method: string | undefined; release: string | null; contentType: string | null; body: unknown }> = [];
  const client = createV4LabClient(async (input, init = {}) => {
    assert.equal(typeof init.body, "string");
    const headers = new Headers(init.headers);
    calls.push({ url: String(input), method: init.method, release: headers.get(RELEASE_REQUEST_HEADER),
      contentType: headers.get("Content-Type"), body: JSON.parse(init.body as string) });
    return new Response(JSON.stringify({ attemptId: `mock-${calls.length}`, stageId, status: "succeeded", warnings: [] }),
      { headers: { "Content-Type": "application/json" } });
  });
  for (const intent of [{ requestId: "pdf-initial-intent", retry: false }, { requestId: "pdf-explicit-retry-intent", retry: true }]) {
    await client.render(sessionId, stageId, intent.requestId, intent.retry);
    assert.deepEqual(calls.at(-1), { url: `/api/v4/sessions/${sessionId}/presentations/${stageId}`, method: "POST",
      release: FRONTEND_RELEASE_CONTRACT.fingerprint, contentType: "application/json", body: intent });
  }
  assert.equal(calls.length, 2, "Only the two explicitly requested presentation calls may be dispatched.");
});

test("a stale PDF tab is rejected without writes or retry; a fresh client can explicitly submit the same intent and headerless reads still work", async t => {
  // Isolated ephemeral server only: no application router, PDF renderer, research record or provider is installed.
  const fingerprint = FRONTEND_RELEASE_CONTRACT.fingerprint;
  const staleFingerprint = `${fingerprint[0] === "0" ? "1" : "0"}${fingerprint.slice(1)}`;
  const sessionId = "v4-11111111-1111-4111-8111-111111111111", stageId = "source_formula_ledger";
  const route = `/api/v4/sessions/${sessionId}/presentations/${stageId}`;
  const intent = { requestId: "same-unadmitted-pdf-intent", retry: false };
  const app = express(), seen: Array<{ method: string; release: string | undefined }> = [];
  const admitted: Array<{ body: unknown; contentType: string | undefined }> = [];
  app.use((request, _response, next) => { seen.push({ method: request.method, release: request.get(RELEASE_REQUEST_HEADER) }); next(); });
  app.use(createReleaseWriteGuard(fingerprint));
  app.use(express.json());
  app.get(route, (_request, response) => { response.json([]); });
  app.post(route, (request, response) => {
    admitted.push({ body: request.body, contentType: request.get("Content-Type") });
    response.json({ attemptId: "mock-accepted-presentation", stageId, status: "succeeded", warnings: [] });
  });
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address(); assert(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const fetchToFixture = (simulateOldCompiledTab: boolean): typeof fetch => async (input, init = {}) => {
    // Resolve the client's relative URL only against this fixture. Never forward a test to a running application.
    assert.equal(typeof input, "string");
    const url = new URL(String(input), origin);
    assert.equal(url.origin, origin); assert.equal(url.pathname, route); assert.equal(url.search, "");
    const headers = new Headers(init.headers);
    headers.set("Origin", origin);
    if (simulateOldCompiledTab && !["GET", "HEAD", "OPTIONS"].includes((init.method ?? "GET").toUpperCase()))
      headers.set(RELEASE_REQUEST_HEADER, staleFingerprint); // Test-only equivalent of an older in-memory bundle's compiled value.
    return globalThis.fetch(url, { ...init, headers, signal: AbortSignal.timeout(5_000) });
  };
  const oldTab = createV4LabClient(fetchToFixture(true));
  await assert.rejects(oldTab.render(sessionId, stageId, intent.requestId, intent.retry), /release mismatch/i);
  assert.deepEqual(seen, [{ method: "POST", release: staleFingerprint }]);
  assert.equal(admitted.length, 0, "A release rejection must precede every stateful handler and must not trigger an automatic retry.");

  assert.deepEqual(await oldTab.presentations(sessionId, stageId), []);
  assert.deepEqual(seen.at(-1), { method: "GET", release: undefined });
  assert.equal(admitted.length, 0, "A headerless read with Origin remains read-only and available.");

  // Explicit caller action after loading the matching frontend; preserve the unadmitted operation's request identity.
  const freshTab = createV4LabClient(fetchToFixture(false));
  const receipt = await freshTab.render(sessionId, stageId, intent.requestId, intent.retry);
  assert.equal(receipt.status, "succeeded");
  assert.deepEqual(seen.at(-1), { method: "POST", release: fingerprint });
  assert.deepEqual(admitted, [{ body: intent, contentType: "application/json" }]);
  assert.equal(seen.filter(row => row.method === "POST").length, 2,
    "Exactly one rejected old-tab send and one explicit fresh-tab send; no identity regeneration or automatic retry.");
});
