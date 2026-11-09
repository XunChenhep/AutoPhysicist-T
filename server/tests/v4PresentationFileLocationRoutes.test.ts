import assert from "node:assert/strict";
import test from "node:test";
import type { Request, Response, NextFunction } from "express";
import { V4Controller } from "../src/v4/controller.js";
import { createV4Router } from "../src/v4/routes.js";
import type { V4PresentationService } from "../src/v4/presentation.js";

const routePath = "/sessions/:id/presentations/:stageId/:attemptId/:kind/location";
const params = { id: "v4-00000000-0000-4000-8000-000000000081", stageId: "literature_survey", attemptId: "attempt-00000000-0000-4000-8000-000000000082", kind: "json" };

/** Invoke the actual Express GET handler in process: no listener, HTTP request, app-data, compiler, or provider. */
function fixture(enabled = true) {
  const calls: unknown[][] = [];
  const location = { sessionId: params.id, stageId: params.stageId, artifactId: `${params.stageId}:literature_survey`,
    authoritySha256: "a".repeat(64), rendererVersion: "bound-renderer", attemptId: params.attemptId,
    kind: "json", absolutePath: "E:\\frozen\\accepted.json", sha256: "b".repeat(64), byteLength: 123 };
  const presentation = { readFileLocation: async (...args: unknown[]) => { calls.push(args); return structuredClone(location); } } as unknown as V4PresentationService;
  const router = createV4Router({} as V4Controller, enabled ? { presentation } : {});
  const layer = router.stack.find(item => item.route?.path === routePath);
  assert.ok(layer?.route);
  assert.deepEqual(Object.keys(layer.route.methods), ["get"]);
  const handler = layer.route.stack[0].handle as (request: Request, response: Response, next: NextFunction) => void;
  return { calls, location, async invoke(overrides: Partial<typeof params> = {}, query: Record<string, unknown> = {}) {
    let status = 200;
    const headers: Record<string, string> = {};
    const body = await new Promise<unknown>((resolve, reject) => {
      const reply = { status: (value: number) => { status = value; return reply; },
        setHeader: (name: string, value: string) => { headers[name] = value; }, json: resolve };
      handler({ params: { ...params, ...overrides }, query } as unknown as Request, reply as unknown as Response, reject);
    });
    return { status, headers, body };
  } };
}

test("presentation Copy Path GET forwards only fixed file identities and returns a no-store read-only projection", async () => {
  const f = fixture();
  for (const kind of ["json", "tex", "text", "pdf", "log"]) {
    const result = await f.invoke({ kind });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, f.location);
    assert.equal(result.headers["Cache-Control"], "no-store");
    assert.deepEqual(f.calls.at(-1), [params.id, params.stageId, params.attemptId, kind]);
  }
  assert.equal(f.calls.length, 5);
});

test("presentation Copy Path rejects supplied paths and unknown kinds before invoking the file service", async () => {
  const f = fixture();
  for (const query of [{ path: "C:\\private\\secret.txt" }, { absolutePath: "/etc/passwd" }, { url: "https://example.com" }]) {
    await assert.rejects(f.invoke({}, query), /not a supplied path/);
  }
  for (const kind of ["../../outside", "constructor", "toString", "unknown"]) {
    await assert.rejects(f.invoke({ kind }), /Unknown presentation file kind/);
  }
  assert.deepEqual(f.calls, []);
});

test("presentation Copy Path is unavailable when the presentation service is disabled", async () => {
  const f = fixture(false);
  const result = await f.invoke();
  assert.equal(result.status, 404);
  assert.deepEqual(result.body, { error: "Presentation service is not enabled." });
  assert.deepEqual(f.calls, []);
});
