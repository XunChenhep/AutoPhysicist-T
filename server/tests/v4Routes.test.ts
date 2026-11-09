import assert from "node:assert/strict";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { enforceSafeSessionId } from "../src/routes/sessionAccess.js";
import { V4Controller } from "../src/v4/controller.js";
import { rejectV4LegacySessionRequest } from "../src/v4/legacyBoundary.js";
import { V4MockProvider } from "../src/v4/mockProvider.js";
import { createV4Router } from "../src/v4/routes.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import type { V4Session } from "../src/v4/types.js";

async function fixture(t: TestContext) {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-v4-routes-"));
  const root = path.join(temporaryRoot, "uninitialized-sessions");
  const store = new V4SessionStore(root);
  const provider = new V4MockProvider();
  const controller = new V4Controller({ store, provider });
  const app = express();
  let legacyCalls = 0;
  app.use(express.json({ limit: "256kb" }));
  app.use("/api/v4", createV4Router(controller));
  // The same guard order as the real entry, without importing or starting index.
  app.use("/api/sessions/:id", enforceSafeSessionId);
  app.use("/api/sessions/:id", rejectV4LegacySessionRequest);
  app.use("/api/sessions/:id", (_request, response) => { legacyCalls++; response.json({ legacy: true }); });
  app.use((error: Error & { status?: number }, _request: express.Request, response: express.Response, next: express.NextFunction) => {
    if (response.headersSent) { next(error); return; }
    response.status(error.status ?? 500).json({ error: error.message, unhandledByV4Router: true });
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    controller.dispose();
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
    const resolved = path.resolve(temporaryRoot);
    const relative = path.relative(path.resolve(os.tmpdir()), resolved);
    assert.ok(relative && !relative.startsWith("..") && !path.isAbsolute(relative));
    assert.equal(path.dirname(relative), ".");
    assert.ok(path.basename(resolved).startsWith("autophysicist-v4-routes-"));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try { await fs.rm(resolved, { recursive: true, force: true, maxRetries: 0 }); return; }
      catch (error) {
        if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        if (attempt === 2) { t.diagnostic(`Locked temporary fixture retained: ${resolved}`); return; }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
  });
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  assert.equal(address.address, "127.0.0.1");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const request = (url: string, body?: unknown, method = body === undefined ? "GET" : "POST") => fetch(`${baseUrl}${url}`, {
    method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const create = async (scenario = "success") => {
    const reply = await request("/api/v4/sessions", { mode: "simulation", scenario, limits: { retryBackoffMs: 0 } });
    assert.equal(reply.status, 201);
    return await reply.json() as V4Session;
  };
  return { root, store, provider, controller, request, create, legacyCalls: () => legacyCalls };
}

async function journalBytes(root: string, id: string) {
  const directory = path.join(root, id);
  const entries = (await fs.readdir(directory)).sort();
  return Promise.all(entries.map(async filename => ({ filename, bytes: (await fs.readFile(path.join(directory, filename))).toString("base64") })));
}

test("v4 HTTP status and missing-session GETs are passive and do not initialize storage", async t => {
  const f = await fixture(t);
  const status = await f.request("/api/v4/status");
  assert.equal(status.status, 200);
  const descriptor = await status.json();
  assert.equal(descriptor.engine, "v4-forward");
  assert.equal(descriptor.mode, "simulation");
  assert.equal(descriptor.runtimeAdoption, "pending");
  assert.equal(descriptor.realScientificAdapters, false);
  assert.ok(descriptor.stages.length > 0);
  for (const suffix of ["", "/report"]) {
    const reply = await f.request(`/api/v4/sessions/v4-missing${suffix}`);
    assert.equal(reply.status, 404);
    assert.match((await reply.json()).error, /not found/i);
  }
  const missingCommand = await f.request("/api/v4/sessions/v4-missing/commands", { requestId: "missing-command", action: "continue" });
  assert.equal(missingCommand.status, 404);
  assert.match((await missingCommand.json()).error, /not found/i);
  assert.equal(f.provider.calls.length, 0);
  assert.equal(f.legacyCalls(), 0);
  await assert.rejects(fs.stat(f.root), { code: "ENOENT" });
});

test("v4 HTTP creation requires explicit simulation and rejects real/migrated/unknown input before persistence", async t => {
  const f = await fixture(t);
  for (const body of [
    {}, { scenario: "success" }, { mode: "real", scenario: "success" }, { mode: "simulation", scenario: "unknown" },
    { mode: "simulation", scenario: "success", modelId: "real-api" },
    { mode: "simulation", scenario: "success", id: "old-session" },
    { mode: "simulation", scenario: "success", artifacts: [{ id: "source" }] },
    { mode: "simulation", scenario: "success", limits: [] },
    { mode: "simulation", scenario: "success", limits: { taskRequests: 0 } },
    { mode: "simulation", scenario: "success", limits: { inventedBudget: 1 } },
    [],
  ]) {
    const reply = await f.request("/api/v4/sessions", body);
    assert.equal(reply.status, 400, JSON.stringify(body));
    assert.ok((await reply.json()).error);
  }
  assert.equal(f.provider.calls.length, 0);
  await assert.rejects(fs.stat(f.root), { code: "ENOENT" });
});

test("v4 HTTP create is revision zero and repeated GET/report inspection preserves exact journal bytes", async t => {
  const f = await fixture(t);
  const created = await f.create();
  assert.match(created.id, /^v4-/);
  assert.equal(created.revision, 0);
  assert.equal(created.mode, "simulation");
  assert.equal(created.status, "ready");
  assert.equal(created.totalRequests, 0);
  const before = await journalBytes(f.root, created.id);
  for (let index = 0; index < 3; index++) {
    const reply = await f.request(`/api/v4/sessions/${created.id}`);
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), created);
  }
  const report = await f.request(`/api/v4/sessions/${created.id}/report`);
  assert.equal(report.status, 409);
  assert.match((await report.json()).error, /No terminal control report/);
  assert.deepEqual(await journalBytes(f.root, created.id), before);
  assert.equal(f.provider.calls.length, 0);
});

test("v4 HTTP continue/replay is durable and a changed payload cannot reuse its command id", async t => {
  const f = await fixture(t);
  const created = await f.create();
  const endpoint = `/api/v4/sessions/${created.id}/commands`;
  const command = { requestId: "http-continue-1", action: "continue", modelId: "mock-a" };
  const first = await f.request(endpoint, command);
  assert.equal(first.status, 200);
  const accepted = await first.json() as V4Session;
  assert.equal(accepted.totalRequests, 1);
  assert.equal(accepted.attempts[0].status, "accepted");
  assert.equal(accepted.stageId, "source_resolution_digest");
  const before = await journalBytes(f.root, created.id);
  const replay = await f.request(endpoint, command);
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), accepted);
  for (const changed of [{ ...command, action: "auto" }, { ...command, modelId: "mock-b" }]) {
    const conflict = await f.request(endpoint, changed);
    assert.equal(conflict.status, 409);
    assert.match((await conflict.json()).error, /requestId.*different command or model/);
  }
  assert.equal(f.provider.calls.length, 1);
  assert.deepEqual(await journalBytes(f.root, created.id), before);
});

test("v4 HTTP rejects unknown back-jump commands and attempts to rewrite accepted authority", async t => {
  const f = await fixture(t);
  const created = await f.create();
  const endpoint = `/api/v4/sessions/${created.id}/commands`;
  const initial = await f.request(endpoint, { requestId: "one-stage", action: "continue" });
  assert.equal(initial.status, 200);
  const accepted = await initial.json() as V4Session;
  const before = await journalBytes(f.root, created.id);
  for (const body of [
    { requestId: "rewind", action: "rewind" }, { requestId: "rerun", action: "rerun" },
    { requestId: "new-board", action: "regenerate_ideas" },
    { requestId: "route", action: "continue", repairRoute: "Research Contract" },
    { requestId: "stage", action: "continue", stageId: "reference_intake" },
    { requestId: "replace", action: "continue", artifacts: [{ ...accepted.artifacts[0], content: { rewritten: true } }] },
    { requestId: "reset", action: "continue", totalRequests: 0 },
  ]) {
    const reply = await f.request(endpoint, body);
    assert.equal(reply.status, 400, JSON.stringify(body));
    assert.match((await reply.json()).error, /Unknown command|malformed command/);
  }
  assert.equal(f.provider.calls.length, 1);
  assert.deepEqual(await f.store.read(created.id), accepted);
  assert.deepEqual(await journalBytes(f.root, created.id), before);
});

test("v4 HTTP terminal report is explicitly simulated and never publication-ready", { timeout: 120_000 }, async t => {
  const f = await fixture(t);
  const created = await f.create("success");
  const endpoint = `/api/v4/sessions/${created.id}/commands`;
  const completed = await f.request(endpoint, { requestId: "offline-full-chain", action: "auto" });
  assert.equal(completed.status, 200);
  const terminal = await completed.json() as V4Session;
  assert.equal(terminal.status, "terminal");
  assert.equal(terminal.terminal?.kind, "manuscript_candidate");
  assert.equal(terminal.terminal?.simulation, true);
  assert.equal(terminal.terminal?.publicationReady, false);
  assert.equal(terminal.usage.status, "simulated_not_billable_measurement");
  assert.equal(terminal.usage.cost, null);
  const count = f.provider.calls.length;
  assert.equal(terminal.totalRequests, count);
  const before = await journalBytes(f.root, created.id);
  const report = await f.request(`/api/v4/sessions/${created.id}/report`);
  assert.equal(report.status, 200);
  assert.match(report.headers.get("content-type") ?? "", /^text\/plain/);
  const text = await report.text();
  assert.equal(text, terminal.terminal?.reportText);
  assert.match(text, /SIMULATION ONLY/);
  assert.match(text, /not a scientific paper or publication assessment/);
  const later = await f.request(endpoint, { requestId: "after-terminal", action: "continue" });
  assert.equal(later.status, 200);
  assert.deepEqual(await later.json(), terminal);
  assert.equal(f.provider.calls.length, count);
  assert.deepEqual(await journalBytes(f.root, created.id), before);
});

test("v4 HTTP malformed or non-v4 session identifiers are client errors, not internal 500 failures", async t => {
  const f = await fixture(t);
  for (const encodedId of ["v4-a%2Fb", "v4-a%5Cb", "v4-a%3Astream", "v4-a%2Ejson", "v4-a%252Fb", "legacy-id", "v4-", "V4-case"]) {
    for (const suffix of ["", "/report", "/commands"]) {
      const body = suffix === "/commands" ? { requestId: `invalid-${encodedId}`, action: "pause" } : undefined;
      const reply = await f.request(`/api/v4/sessions/${encodedId}${suffix}`, body);
      assert.equal(reply.status, 400, `${encodedId}${suffix}`);
      const error = await reply.json();
      assert.ok(error.error);
      assert.equal(error.unhandledByV4Router, undefined);
    }
  }
  assert.equal(f.provider.calls.length, 0);
  await assert.rejects(fs.stat(f.root), { code: "ENOENT" });
});

test("real legacy middleware rejects every v4 id path before any legacy handler executes", async t => {
  const f = await fixture(t);
  const created = await f.create();
  for (const [method, suffix] of [
    ["GET", ""], ["POST", "/messages"], ["POST", "/workflow/turn"], ["POST", "/manual/ideas"],
    ["POST", "/workflow/control"], ["PATCH", "/auto-research"], ["POST", "/auto-research/resume"],
    ["POST", "/workflow/generation-run/stop"], ["DELETE", ""], ["POST", "/documents"],
  ]) {
    const reply = await f.request(`/api/sessions/${created.id}${suffix}`, method === "GET" ? undefined : {}, method);
    assert.equal(reply.status, 409, `${method} ${suffix}`);
    assert.equal((await reply.json()).code, "V4_LEGACY_ROUTE_FORBIDDEN");
  }
  assert.equal(f.legacyCalls(), 0);
  assert.equal(f.provider.calls.length, 0);
  assert.deepEqual(await f.store.read(created.id), created);
  const legacy = await f.request("/api/sessions/ordinary-legacy-id");
  assert.equal(legacy.status, 200);
  assert.deepEqual(await legacy.json(), { legacy: true });
  assert.equal(f.legacyCalls(), 1, "ordinary legacy routes remain unaffected");
});
