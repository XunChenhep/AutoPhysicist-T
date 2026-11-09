import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { createStartupServer } from "../src/services/serverStartup.js";
import { BACKEND_RELEASE_CONTRACT } from "../src/services/releaseContract.js";

const projectRoot = "E:/isolated-test/autophysicist";

test("release health is passive and exposes the baked backend identity without calling application routes", async t => {
  let applicationCalls = 0;
  const startup = createStartupServer({ projectRoot, releaseContract: BACKEND_RELEASE_CONTRACT,
    requestListener: (_request, response) => { applicationCalls += 1; response.end(); } });
  t.after(() => closeServer(startup.server));
  await startup.start({ port: 0, host: "127.0.0.1", initialize: async () => {} });
  const port = (startup.server.address() as AddressInfo).port;
  const response = await fetch(`http://127.0.0.1:${port}/api/health`);
  assert.equal(response.status, 200);
  const body = await response.json() as { releaseContract: typeof BACKEND_RELEASE_CONTRACT };
  assert.deepEqual(body.releaseContract, BACKEND_RELEASE_CONTRACT);
  assert.equal(body.releaseContract.modelCapacity.contextTokens, 1_000_000);
  assert.equal(body.releaseContract.modelCapacity.maxOutputTokens, 384_000);
  assert.equal(applicationCalls, 0);
});

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function closeServer(server: Server): Promise<void> {
  if (!server.listening) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}

test("the bound server stays unavailable until initialization and reconciliation finish", { timeout: 5_000 }, async (t) => {
  const initialized = deferred();
  const reconciled = deferred();
  const lifecycle: string[] = [];
  const startup = createStartupServer({
    projectRoot,
    requestListener: (_request, response) => {
      lifecycle.push("business-request");
      response.end("ready business response");
    },
  });
  t.after(() => closeServer(startup.server));
  const listening = once(startup.server, "listening");
  const started = startup.start({
    host: "127.0.0.1",
    port: 0,
    initialize: async () => {
      lifecycle.push("init");
      await initialized.promise;
      lifecycle.push("reconcile");
      await reconciled.promise;
    },
  });
  await listening;
  const address = startup.server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const expectedHealth = {
    ok: false,
    service: "autophysicist",
    role: "backend",
    projectRoot,
    pid: process.pid,
    status: "starting",
  };

  const startingHealth = await fetch(`${baseUrl}/api/health`);
  assert.equal(startingHealth.status, 503);
  assert.equal(startingHealth.headers.get("retry-after"), "1");
  assert.equal(startingHealth.headers.get("cache-control"), "no-store");
  assert.deepEqual(await startingHealth.json(), expectedHealth);
  const earlyMutation = await fetch(`${baseUrl}/api/sessions/test/resume`, { method: "POST" });
  assert.equal(earlyMutation.status, 503);
  assert.deepEqual(lifecycle, ["init"]);

  initialized.resolve();
  const reconcilingHealth = await fetch(`${baseUrl}/api/health?probe=launcher`);
  assert.equal(reconcilingHealth.status, 503);
  assert.deepEqual(lifecycle, ["init", "reconcile"]);
  reconciled.resolve();
  await started;

  assert.equal((startup.server.address() as AddressInfo).port, address.port);
  const readyHealth = await fetch(`${baseUrl}/api/health`);
  assert.equal(readyHealth.status, 200);
  assert.deepEqual(await readyHealth.json(), { ...expectedHealth, ok: true, status: "ready" });
  assert.deepEqual(lifecycle, ["init", "reconcile"]);
  const business = await fetch(`${baseUrl}/api/bootstrap`);
  assert.equal(await business.text(), "ready business response");
  assert.deepEqual(lifecycle, ["init", "reconcile", "business-request"]);
});

test("a duplicate backend cannot initialize storage or reconcile sessions, even while the owner is starting", { timeout: 5_000 }, async (t) => {
  const initialized = deferred();
  const owner = createStartupServer({ projectRoot, requestListener: (_request, response) => response.end() });
  const duplicate = createStartupServer({ projectRoot, requestListener: (_request, response) => response.end() });
  t.after(async () => {
    initialized.resolve();
    await Promise.all([closeServer(owner.server), closeServer(duplicate.server)]);
  });
  const listening = once(owner.server, "listening");
  const ownerStarted = owner.start({ host: "127.0.0.1", port: 0, initialize: () => initialized.promise });
  await listening;
  const address = owner.server.address() as AddressInfo;
  const mutations: string[] = [];
  await assert.rejects(duplicate.start({
    host: "127.0.0.1",
    port: address.port,
    initialize: async () => {
      mutations.push("storage.init", "orphan-reconciliation");
    },
  }), { code: "EADDRINUSE" });
  assert.deepEqual(mutations, []);
  assert.equal(duplicate.server.listening, false);
  assert.equal(owner.server.listening, true);
  const health = await fetch(`http://127.0.0.1:${address.port}/api/health`);
  assert.equal(health.status, 503);
  assert.equal((await health.json() as { status: string }).status, "starting");
  initialized.resolve();
  await ownerStarted;
  assert.equal(owner.health().status, "ready");
});

test("initialization failure rejects and releases the reserved port for a clean retry", { timeout: 5_000 }, async (t) => {
  const initialized = deferred();
  const failed = createStartupServer({ projectRoot, requestListener: (_request, response) => response.end() });
  const replacement = createStartupServer({ projectRoot, requestListener: (_request, response) => response.end() });
  t.after(async () => {
    await Promise.all([closeServer(failed.server), closeServer(replacement.server)]);
  });
  const listening = once(failed.server, "listening");
  const started = failed.start({ host: "127.0.0.1", port: 0, initialize: () => initialized.promise });
  await listening;
  const address = failed.server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);
  assert.equal(response.status, 503);
  await response.json();
  const failure = new Error("isolated storage initialization failure");
  const rejection = assert.rejects(started, (error) => error === failure);
  initialized.reject(failure);
  await rejection;
  assert.equal(failed.server.listening, false);
  assert.equal(failed.health().status, "failed");

  await replacement.start({ host: "127.0.0.1", port: address.port, initialize: async () => {} });
  const replacementHealth = await fetch(`http://127.0.0.1:${address.port}/api/health`);
  assert.equal(replacementHealth.status, 200);
  assert.equal((await replacementHealth.json() as { status: string }).status, "ready");
});
