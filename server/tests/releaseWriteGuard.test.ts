import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { once } from "node:events";
import { createReleaseWriteGuard } from "../src/services/releaseWriteGuard.js";

test("browser release guard rejects stale and unstamped mutations before any stateful handler", async t => {
  const fingerprint = "a".repeat(64), app = express(); let writes = 0;
  app.use(createReleaseWriteGuard(fingerprint));
  app.get("/test", (_request, response) => { response.json({ writes }); });
  app.all("/test", (_request, response) => { writes++; response.json({ writes }); });
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address(); assert(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/test`;
  for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
    for (const stamp of [null, "b".repeat(64)]) {
      const response = await fetch(url, { method, headers: { Origin: "http://127.0.0.1:5174", ...(stamp ? { "X-AutoPhysicist-Release": stamp } : {}) } });
      assert.equal(response.status, 409);
      const body = await response.json();
      assert.equal(body.code, "frontend_backend_release_mismatch");
      assert.equal(body.reason, stamp ? "stale_client_release" : "missing_client_release");
      assert.equal(body.expectedRelease, fingerprint);
      assert.equal(body.receivedRelease, stamp);
      assert.match(body.error, /Save any unsent text, reload this page, then click the action again/);
      assert.match(body.error, /Only if the mismatch persists after reloading, rebuild and restart/);
      assert.match(body.error, /No mutation or provider request/); assert.equal(writes, 0);
    }
  }
  assert.equal((await fetch(url)).status, 200); assert.equal(writes, 0);
  assert.equal((await fetch(url, { method: "POST", headers: { Origin: "http://127.0.0.1:5174", "X-AutoPhysicist-Release": fingerprint } })).status, 200);
  assert.equal(writes, 1);
  // Local CLI tooling is explicit and remains supported; this is not a credential/authentication mechanism.
  assert.equal((await fetch(url, { method: "POST" })).status, 200); assert.equal(writes, 2);
  assert.equal((await fetch(url, { method: "POST", headers: { "X-AutoPhysicist-Release": "b".repeat(64) } })).status, 409); assert.equal(writes, 2);
});
test("release write guard cannot start with an unavailable identity", () => { assert.throws(() => createReleaseWriteGuard(""), /baked release identity/); });
