// HTTP harness of the M5 route tests: the lightweight service behind an in-process express app bound to
// 127.0.0.1 on port 0, with the same middleware order as server/src/index.ts (API surface, write-release
// guard, legacy read-only guard, the /api/v4 JSON limit, the lightweight mount, the final error handler).
// No network: model calls go to an injected fetch, PDFs to an injected compiler, and every file lives in
// a temporary app-data root.
import assert from "node:assert/strict";
import { once } from "node:events";
import http, { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import express from "express";
import { MODEL_CAPACITY_HTTP_JSON_BYTES } from "../../../../shared/model-capacity.mjs";
import { createLegacyReadOnlyGuard } from "../../../src/lightweight/legacy/readOnlyGuard.js";
import { mountLegacyGuard, mountLightweight } from "../../../src/lightweight/mount.js";
import type { CompileInput, CompileResult, TexCompiler } from "../../../src/lightweight/render/compile.js";
import { createLightweightRouter } from "../../../src/lightweight/routes.js";
import { LightweightService, type LightweightServiceOptions } from "../../../src/lightweight/service/service.js";
import { BACKEND_RELEASE_CONTRACT } from "../../../src/services/releaseContract.js";
import { createReleaseWriteGuard } from "../../../src/services/releaseWriteGuard.js";
import type { ModelConfig } from "../../../src/types.js";
import { enforceV4RuntimeApiSurface } from "../../../src/v4/runtimeBoundary.js";
import { tempDirectory } from "./taskFixture.js";

export const TEST_SECRET = "sk-lightweight-route-test-secret-4f1c";
export const TEST_ENV_SECRET = "env-lightweight-route-secret-77aa";
export const TEST_EMAIL = "author.route.test@example.invalid";
export const MODEL: ModelConfig = { id: "route-model", label: "Route model", provider: "openai-compatible", model: "route-provider-model",
  baseUrl: "https://provider.invalid/v1", apiKey: TEST_SECRET };
export const ENV_MODEL: ModelConfig = { id: "route-env-model", label: "Route env model", provider: "openai-compatible", model: "route-provider-model-2",
  baseUrl: "https://provider2.invalid/v1", apiKeyEnv: "LW_ROUTE_TEST_KEY" };
export const DEFAULT_AUTHORS = [{ id: "author-1", name: "Route Test Author", affiliation: "Synthetic Laboratory", address: "Test address", email: TEST_EMAIL, orcid: "", fund: "" }];

/** A compiler that never runs TeX: it records the TeX and returns a tiny PDF, or fails when told to. */
export class FakeCompiler {
  readonly inputs: CompileInput[] = [];
  fail = false;
  hold: Promise<void> | null = null;
  /** The compiler output of a successful compile (tests put XeLaTeX messages here, such as missing characters). */
  log = "fake compile log";
  readonly compile: TexCompiler = async input => {
    this.inputs.push(input);
    if (this.hold) await this.hold;
    if (input.signal.aborted) return { pdf: null, log: "aborted", timedOut: false, aborted: true, failure: "The compile was stopped." } satisfies CompileResult;
    if (this.fail) return { pdf: null, log: "! Injected compile failure.", timedOut: false, aborted: false, failure: "XeLaTeX pass 1 ended with exit code 1." };
    return { pdf: Buffer.from(`%PDF-1.4\n% fake reading version ${this.inputs.length}\n%%EOF\n`), log: this.log, timedOut: false, aborted: false, failure: null };
  };
}

export interface ScriptedReply { content: string; finish?: string; status?: number; body?: string; wait?: Promise<void> }

/** An injected fetch that answers like an OpenAI-compatible endpoint, recording every request body. */
export class ScriptedFetch {
  readonly bodies: { url: string; body: { model: string; messages: { role: string; content: string }[] } }[] = [];
  readonly headers: Record<string, string>[] = [];
  script: (requestText: string, number: number) => ScriptedReply = (_text, number) => ({ content: `Synthetic delivery ${number}.\n` });
  get count(): number { return this.bodies.length; }
  readonly fetch = (async (url: string | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    this.bodies.push({ url: String(url), body });
    this.headers.push(Object.fromEntries(new Headers(init?.headers).entries()));
    const reply = this.script(body.messages[0].content, this.bodies.length);
    if (reply.wait) {
      await new Promise<void>((resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) { reject(signal.reason); return; }
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        void reply.wait!.then(resolve);
      });
    }
    if (reply.status && reply.status !== 200) return new Response(reply.body ?? "{}", { status: reply.status, headers: { "Content-Type": "application/json" } });
    return new Response(JSON.stringify({ choices: [{ message: { content: reply.content }, finish_reason: reply.finish ?? "stop" }], usage: { prompt_tokens: 3, completion_tokens: 5 } }),
      { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

export interface Harness {
  appData: string;
  service: LightweightService;
  base: string;
  compiler: FakeCompiler;
  fetch: ScriptedFetch;
  /** Every HTTP request the app received, as "METHOD url", in arrival order (recorded by the app's first middleware). */
  requests: string[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers are JSON of many shapes; tests assert on them
  call<T = any>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: T; raw: Buffer; headers: Headers }>;
  close(): Promise<void>;
}

/**
 * The final error handler of server/src/index.ts (an error no route answered is a 500 with its message
 * as text), so the tests see what the backend answers.
 */
export function indexFinalErrorHandler(error: Error, _request: express.Request, response: express.Response, _next: express.NextFunction): void {
  void _next;
  response.status(500).send(error.message);
}

/**
 * The app of index.ts in miniature, in its order (flagOff.test.ts checks the order in index.ts): API
 * surface, write-release guard, the legacy read-only guard, JSON limits, the lightweight mount, and the
 * final error handler. `seen` (tests) records every request that reaches the app, before any middleware.
 */
export function lightweightApp(service: LightweightService, seen?: string[]): express.Express {
  const app = express();
  if (seen) app.use((request, _response, next) => { seen.push(`${request.method} ${request.originalUrl}`); next(); });
  app.use("/api", enforceV4RuntimeApiSurface);
  app.use("/api", createReleaseWriteGuard(BACKEND_RELEASE_CONTRACT.fingerprint));
  mountLegacyGuard(app, { guard: createLegacyReadOnlyGuard() });
  app.use("/api/v4", express.json({ limit: MODEL_CAPACITY_HTTP_JSON_BYTES }));
  app.use(express.json({ limit: "3mb" }));
  mountLightweight(app, { router: createLightweightRouter(service) });
  app.use(indexFinalErrorHandler);
  return app;
}

export async function listen(t: TestContext | null, app: express.Express): Promise<{ server: Server; base: string }> {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  assert.equal(address.address, "127.0.0.1");
  t?.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  return { server, base: `http://127.0.0.1:${address.port}` };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers are JSON of many shapes; tests assert on them
export async function request<T = any>(base: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await globalThis.fetch(`${base}${path}`, { method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const raw = Buffer.from(await response.arrayBuffer());
  let parsed: unknown;
  try { parsed = JSON.parse(raw.toString("utf8")); } catch { parsed = raw.toString("utf8"); }
  return { status: response.status, body: parsed as T, raw, headers: response.headers };
}

/**
 * A request with exact bytes (node:http, not fetch), for a body that is not JSON or one larger than the
 * JSON limit; the whole body is sent. The connection is kept alive, so a server that answers before it
 * has read the body drains it instead of resetting the connection. The answer is parsed as JSON when it
 * is JSON, else kept as text.
 */
export function rawRequest(base: string, method: string, path: string, body: string | Buffer) {
  const url = new URL(path, base);
  const bytes = typeof body === "string" ? Buffer.from(body) : body;
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers are JSON of many shapes; tests assert on them
  return new Promise<{ status: number; body: any; text: string; contentType: string }>((resolve, reject) => {
    const outgoing = http.request({ host: url.hostname, port: url.port, path: url.pathname, method, agent,
      headers: { "Content-Type": "application/json", "Content-Length": String(bytes.length) } }, response => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let parsed: unknown;
        try { parsed = JSON.parse(text); } catch { parsed = text; }
        resolve({ status: response.statusCode ?? 0, body: parsed, text, contentType: String(response.headers["content-type"] ?? "") });
      });
      response.on("error", reject);
    });
    outgoing.on("error", reject);
    outgoing.end(bytes);
  }).finally(() => agent.destroy());
}

/** A JSON body larger than the /api/v4 JSON limit (64 MiB): an object whose string fills the rest. */
export function oversizedJsonBody(limit: number): Buffer {
  const bytes = Buffer.alloc(limit + 1024, 0x61);
  bytes.write("{\"x\":\"", 0, "latin1");
  bytes.write("\"}", bytes.length - 2, "latin1");
  return bytes;
}

/**
 * Starts the service (startup scan included) on a temporary app-data root (or the given one, for
 * restarts) and serves it. The model registry holds MODEL (explicit key) and ENV_MODEL (key from env).
 * beforeStart runs on the new service before its startup scan (tests inject failures); skipStart serves
 * a service whose startup scan has not run (a page that polls before the scan, as after a restart).
 */
export async function startHarness(t: TestContext, options: Partial<Omit<LightweightServiceOptions, "compiler">> & {
  appData?: string; compiler?: FakeCompiler; scripted?: ScriptedFetch; texCompiler?: TexCompiler;
  beforeStart?: (service: LightweightService) => void | Promise<void>; skipStart?: boolean;
} = {}): Promise<Harness> {
  const appData = options.appData ?? await tempDirectory(t);
  const compiler = options.compiler ?? new FakeCompiler();
  const scripted = options.scripted ?? new ScriptedFetch();
  const { appData: _appData, compiler: _compiler, scripted: _scripted, texCompiler, beforeStart, skipStart, ...rest } = options;
  void _appData; void _compiler; void _scripted;
  const service = new LightweightService({
    appDataRoot: appData, models: [MODEL, ENV_MODEL], fetch: scripted.fetch, env: { LW_ROUTE_TEST_KEY: TEST_ENV_SECRET },
    readDefaultAuthors: async () => DEFAULT_AUTHORS, compiler: texCompiler ?? compiler.compile,
    engine: { runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50 }, serviceLog: () => undefined, ...rest,
  });
  await beforeStart?.(service);
  if (!skipStart) await service.start();
  const requests: string[] = [];
  const { server, base } = await listen(null, lightweightApp(service, requests));
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await service.idle().catch(() => undefined);
    service.dispose();
    await new Promise<void>(resolve => server.close(() => resolve()));
  };
  t.after(close);
  return { appData, service, base, compiler, fetch: scripted, requests, call: (method, path, body, headers) => request(base, method, path, body, headers), close };
}

export const LW = "/api/v4/lightweight";

/**
 * FP-P04: every read route of a task delivered through source_resolution_digest, polled in the quiet state by the quick
 * layer (100 polls, routes.polls.test.ts) and the V2 layer (1000 polls, v2/routes.polls.v2.ts), so the two tables cannot
 * drift apart (M10a review, batch 4: V2 lacked the M6 reads, and both lacked the M10a ones).
 */
export function quietReadRoutes(taskId: string, ids: { callId: string; file: string; attempt: string }): string[] {
  const task = `${LW}/tasks/${taskId}`;
  return [`${LW}/tasks`, task, `${task}/events`, `${task}/files`, `${task}/pdf`,
    `${task}/pdf/reference_intake`, `${task}/pdf/reference_intake/${ids.attempt}/pdf`, `${task}/stages/reference_intake`,
    `${task}/requests/${ids.callId}`, `${task}/requests/${ids.callId}/request.md`, `${task}/authors`,
    `${task}/execution-config`, `${task}/files/content?path=${encodeURIComponent(ids.file)}`,
    `${task}/files/location?path=${encodeURIComponent(ids.file)}`, `${LW}/model-limits`, `${LW}/status`, `${LW}/tasks?includeArchived=1`,
    // M6 reads: the calls list of the raw records (UI-23) and the default authors (UI-16).
    `${task}/calls`, `${LW}/author-defaults`,
    // M6 review: the run records read from the line counts a page holds.
    `${task}/events?eventsFrom=0&activityFrom=0`, `${task}/events?eventsFrom=1&activityFrom=2`,
    // M10a part B (UI-13): the linked-run preview and the ZIP export, whole and as the checkpoint at a boundary.
    `${task}/linked-runs/preview?boundary=reference_intake`, `${task}/linked-runs/preview?boundary=source_resolution_digest`,
    `${task}/export.zip`, `${task}/export.zip?boundary=reference_intake`];
}
