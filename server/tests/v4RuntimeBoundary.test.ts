import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import express from "express";
import { enforceV4RuntimeApiSurface } from "../src/v4/runtimeBoundary.js";

async function fixture(t: TestContext) {
  const app = express();
  let handlerCalls = 0;
  app.use("/api", enforceV4RuntimeApiSurface);
  app.use(express.json({ limit: "1kb" }));
  app.use((_request, response) => { handlerCalls++; response.json({ reached: true }); });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { request: (pathname: string, init?: RequestInit) => fetch(`${origin}${pathname}`, init), calls: () => handlerCalls };
}

test("v4 API surface retains forward routes and the exact shared configuration methods", async t => {
  const f = await fixture(t);
  const supported: Array<[string, string]> = [
    ["GET", "/api/v4/sessions"], ["POST", "/api/v4/sessions/manual-research"],
    ["POST", "/api/v4/sessions/v4-task/commands"], ["GET", "/api/v4/workspace/config"],
    ["PATCH", "/api/v4/workspace/projects/v4-task"], ["DELETE", "/api/v4/workspace/projects/v4-task/files/draft"],
    ["GET", "/api/health"], ["HEAD", "/api/health"], ["GET", "/api/runtime?refresh=1"], ["HEAD", "/api/runtime"],
    ["GET", "/api/models"], ["HEAD", "/api/models"], ["POST", "/api/models"],
    ["POST", "/api/models/fetch"], ["POST", "/api/models/scan-local"], ["POST", "/api/settings/workspace"],
  ];
  for (const [method, pathname] of supported) {
    const response = await f.request(pathname, { method });
    assert.equal(response.status, 200, `${method} ${pathname}`);
    await response.text();
  }
  assert.equal(f.calls(), supported.length);
});

test("retired scientific paths fail before parsing, storage, provider calls or legacy handlers for every ID", async t => {
  const f = await fixture(t);
  const disabled = ["/api/bootstrap", "/api/sessions", "/api/requests/current/extend", "/api/arxiv/search", "/api/programs/run"];
  for (const id of ["v4-00000000-0000-4000-8000-000000000001", "ordinary-v3-id"]) {
    for (const suffix of ["", "/messages", "/documents", "/workflow/turn", "/workflow/control", "/workflow/manual/ideas",
      "/auto-research/resume", "/workflow/generation-run/stop", "/pending-commands/proposal/approve"])
      disabled.push(`/api/sessions/${id}${suffix}`);
  }
  for (const pathname of disabled) {
    for (const method of ["GET", "POST", "DELETE"]) {
      const response = await f.request(pathname, { method,
        ...(method === "POST" ? { headers: { "Content-Type": "application/json" }, body: "{ invalid JSON" } : {}) });
      assert.equal(response.status, 410, `${method} ${pathname}`);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal((await response.json() as { code: string }).code, "V4_LEGACY_API_DISABLED");
    }
  }
  assert.equal(f.calls(), 0);
});

test("lookalike prefixes, unknown APIs and unapproved settings methods cannot reenter retired handlers", async t => {
  const f = await fixture(t);
  for (const [method, pathname] of [
    ["POST", "/api/v40/sessions"], ["POST", "/api/v4-legacy/sessions"], ["POST", "/api/v4%2fsessions"],
    ["POST", "/api/unknown"], ["DELETE", "/api/models"], ["POST", "/api/runtime"],
    ["GET", "/api/settings/workspace"], ["POST", "/api/models/unknown"],
  ]) {
    const response = await f.request(pathname, { method });
    assert.equal(response.status, 410, `${method} ${pathname}`); await response.text();
  }
  assert.equal(f.calls(), 0);
});

test("the production boundary precedes parsers and handlers; retired controls and heartbeat are deleted", async () => {
  const source = await readFile(new URL("../src/index.ts", import.meta.url), "utf8");
  const boundary = source.indexOf('app.use("/api", enforceV4RuntimeApiSurface);');
  assert.ok(boundary > 0);
  for (const marker of ['app.use("/api", createReleaseWriteGuard', 'express.json(', 'app.use("/api/v4/workspace/projects"',
    'app.get("/api/bootstrap"', 'app.post("/api/sessions"'])
    assert.ok(source.indexOf(marker) > boundary, `${marker} is behind the v4-only surface`);
  assert.doesNotMatch(source, /app\.post\("\/api\/sessions\/:id\/workflow\/control"/);
  assert.doesNotMatch(source, /AUTO_RESEARCH_HEARTBEAT_MS|autoResearchHeartbeatInFlight|heartbeatTimer/);
  for (const retired of ["rerunWorkflowStageForOperator", "rerunWorkflowCodeGeneration", "rewindWorkflowToCompletedProgramDataPreparation", "reopenWorkflowAtDataIntakeValidation", "regenerateWorkflowTopFive"])
    assert.equal(source.includes(`orchestrator.${retired}(`), false, retired);
});
