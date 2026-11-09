// Browser harness of the lightweight flow (implementation plan M6 item 7; feature list section 0 item 4):
// the built original frontend served by an in-process express app that carries the real lightweight routes
// (createLightweightFlow, mounted as server/src/index.ts mounts it), the real legacy v4 routers over a
// synthetic legacy root, the real model registry and settings store (StorageService) and the configuration
// route, all on one temporary root. A scripted OpenAI-compatible provider listens on an ephemeral 127.0.0.1
// port and counts calls; the backend's fetch refuses every non-loopback URL; headless msedge (Playwright)
// blocks every request that is not for this origin. Nothing touches app-data/, data/ or any port of the
// main or isolated instances (5173-5177, 8788-8791, 9803-9806): every listener binds 127.0.0.1:0.
//
// StorageService fixes its root from the working directory when its module is first imported, so this
// module has no static server imports: startBrowserHarness first creates the temporary root, changes the
// working directory to <root>/server, and only then imports the server modules. One harness per process.
//
// Environment (all optional): AP_LW_BROWSER_DIST (the page built once by run-browser-layer.mjs);
// AP_LW_BROWSER_TMP (the directory the temporary root is created in; run-browser-layer.mjs gives each run its
// own, so a run removes only what it created); AP_LW_BROWSER_RUN (a tag passed to the browser's command line,
// by which the runner finds its own leftover headless msedge); AP_LW_BROWSER_EVIDENCE (where the result JSON
// and screenshots go; default output/lightweight-impl/M6, the M6 evidence); AP_LW_BROWSER_KEEP (keep the root).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, promises as fs } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
export const EVIDENCE = process.env.AP_LW_BROWSER_EVIDENCE ? path.resolve(process.env.AP_LW_BROWSER_EVIDENCE) : path.join(REPO, "output", "lightweight-impl", "M6");
export const SCREENSHOTS = path.join(EVIDENCE, "screenshots");
const requireRoot = createRequire(path.join(REPO, "package.json"));
const requireServer = createRequire(path.join(REPO, "server", "package.json"));
const FORBIDDEN_PORTS = new Set([5173, 5174, 5175, 5176, 5177, 8788, 8789, 8790, 8791, 9803, 9804, 9805, 9806]);
/** Upper bound of a wait for the lightweight service to be idle (restart, flag switch, waitIdle); within the runner's 15 min per file (AP_LW_BROWSER_IDLE_LIMIT_MS overrides it). */
const IDLE_LIMIT_MS = Number(process.env.AP_LW_BROWSER_IDLE_LIMIT_MS) || 240_000;
const TEXLIVE = "D:\\texlive\\2026\\bin\\windows";

/* eslint-disable @typescript-eslint/no-explicit-any -- server modules are imported dynamically (after chdir); their shapes are the server's own types */
type Any = any;

// ---------------------------------------------------------------- scripted provider

export interface ProviderReply { content?: string; finish?: string; status?: number; body?: string; hold?: Promise<void> }
export interface ProviderCall { at: number; path: string; model: string; requestText: string; bytes: number; aborted: boolean }

/** An OpenAI-compatible provider on 127.0.0.1:0 that answers from a script and counts every call (and every catalog read). */
export class ScriptedProvider {
  readonly calls: ProviderCall[] = [];
  readonly catalogReads: string[] = [];
  base = "";
  script: (call: ProviderCall, number: number) => ProviderReply = (_call, number) => ({ content: `Synthetic delivery ${number}. Browser harness fixture; not a scientific result.\n` });
  private server: http.Server | null = null;
  private readonly releases = new Set<() => void>();
  async start(): Promise<void> {
    this.server = http.createServer((request, response) => void this.handle(request, response));
    this.server.listen(0, "127.0.0.1");
    await once(this.server, "listening");
    const port = (this.server.address() as AddressInfo).port;
    assert.ok(!FORBIDDEN_PORTS.has(port), `ephemeral port ${port} is reserved`);
    this.base = `http://127.0.0.1:${port}/v1`;
  }
  /** Releases every held answer (a held call then answers with its script). */
  releaseAll(): void { for (const release of [...this.releases]) release(); }
  /** Answers still held (named when the service does not become idle). */
  heldCount(): number { return this.releases.size; }
  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = request.url ?? "";
    if (request.method === "GET" && /\/models$/.test(url)) {
      this.catalogReads.push(url);
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ data: [{ id: "browser-catalog-model" }] }));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks);
    let body: Any = null;
    try { body = JSON.parse(raw.toString("utf8")); } catch { /* recorded as not JSON */ }
    const call: ProviderCall = { at: Date.now(), path: url, model: String(body?.model ?? ""), requestText: String(body?.messages?.[0]?.content ?? ""), bytes: raw.length, aborted: false };
    this.calls.push(call);
    response.once("close", () => { if (!response.writableEnded) call.aborted = true; });
    const reply = this.script(call, this.calls.length);
    if (reply.hold) {
      await new Promise<void>(resolve => {
        const release = () => { this.releases.delete(release); resolve(); };
        this.releases.add(release);
        void reply.hold!.then(release);
        response.once("close", release);
      });
    }
    if (response.destroyed || call.aborted) return;
    response.statusCode = reply.status ?? 200;
    response.setHeader("Content-Type", "application/json");
    if (reply.status && reply.status !== 200) { response.end(reply.body ?? JSON.stringify({ error: { message: "scripted failure" } })); return; }
    response.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: reply.content ?? "" }, finish_reason: reply.finish ?? "stop" }],
      usage: { prompt_tokens: 11, completion_tokens: 7 } }));
  }
  async close(): Promise<void> {
    this.releaseAll();
    if (!this.server) return;
    this.server.closeAllConnections?.();
    await new Promise<void>(resolve => this.server!.close(() => resolve()));
    this.server = null;
  }
}

// ---------------------------------------------------------------- frontend build

/** The built frontend: AP_LW_BROWSER_DIST (built once by run-browser-layer.mjs), else built here into the temporary root. */
export async function builtFrontend(into: string): Promise<string> {
  const shared = process.env.AP_LW_BROWSER_DIST;
  if (shared && existsSync(path.join(shared, "index.html"))) return shared;
  const outDir = path.join(into, "dist");
  await buildFrontend(outDir);
  return outDir;
}

/** vite build of the page (build-frontend.mjs). */
export async function buildFrontend(outDir: string): Promise<void> {
  const { buildFrontend: build } = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "build-frontend.mjs")).href);
  await build(REPO, outDir);
}

// ---------------------------------------------------------------- data helpers

/** Every file under root as "size:sha256" (byte-for-byte comparison of a directory). */
export async function manifest(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const entry of await fs.readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile()) continue;
    const absolute = path.join(entry.parentPath, entry.name);
    const bytes = await fs.readFile(absolute);
    files[path.relative(root, absolute).split(path.sep).join("/")] = `${bytes.length}:${createHash("sha256").update(bytes).digest("hex")}`;
  }
  return files;
}
export const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

/**
 * A stricter manifest for "reading changed nothing": every directory (so an added or removed empty directory
 * counts) and every file as "size:sha256:mtimeMs" (a rewrite with the same bytes counts too).
 */
export async function strictManifest(root: string): Promise<{ directories: string[]; files: Record<string, string> }> {
  const directories: string[] = [], files: Record<string, string> = {};
  for (const entry of await fs.readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])) {
    const absolute = path.join(entry.parentPath, entry.name);
    const relative = path.relative(root, absolute).split(path.sep).join("/");
    if (entry.isDirectory()) { directories.push(relative); continue; }
    const [bytes, stat] = await Promise.all([fs.readFile(absolute), fs.stat(absolute)]);
    files[relative] = `${bytes.length}:${createHash("sha256").update(bytes).digest("hex")}:${stat.mtimeMs}`;
  }
  return { directories: directories.sort(), files };
}

const legacySource = String.raw`\documentclass{article}\begin{document}Synthetic legacy fixture for the browser harness, not a paper. \(q=2r\).\end{document}`;

// ---------------------------------------------------------------- the harness

export interface HarnessOptions {
  /** AP_LW_BROWSER_FLOW=1 equivalent: the lightweight flow is mounted and config.lightweightFlow is true. */
  flag: boolean;
  /** Models in the registry (none: the manual channel). */
  models?: Array<{ id: string; label: string }>;
  /** Legacy data made before the flag is switched on: one manual-research session and one draft. */
  legacy?: boolean;
  /** M14: explicitly supplied external M1 read-only COPIES; never ambient AP_LW_LEGACY_ROOTS or a real historical data root. */
  legacyRoots?: Array<{ key: string; path: string; snapshotSha256?: string }>;
  /** "real": XeLaTeX (TeX Live first on PATH); "fake": a tiny PDF, never TeX. */
  compiler?: "real" | "fake";
  /** Engine technical retry delays (short in tests). */
  retryDelaysMs?: number[];
  /** Call deadline of the lightweight transport (ms). */
  callTimeoutMs?: number;
  /**
   * M11a review fix batch 11 (finding idx 30): program execution beside the source tools, as mount.ts composes them, over fake
   * processes (server/tests/lightweight/helpers/fakePrograms.ts): a python request runs through the real executor (tools/python.ts,
   * its records, timer, extension and process-tree termination); only the interpreter is absent (the harness's `programs`).
   */
  programs?: boolean;
  label: string;
}

export interface BrowserHarness {
  root: string; appData: string; origin: string; provider: ScriptedProvider; options: HarnessOptions;
  /** The fake program processes (FakePrograms: its script, runs, running, terminatedPids) when options.programs; else null. */
  programs: Any;
  /** Every HTTP request the app received ("METHOD /path status"), in arrival order. */
  requests: Array<{ method: string; path: string; status: number; at: number }>;
  /** Non-loopback URLs the backend tried to fetch (refused). */
  blockedBackend: string[];
  /** Browser requests to any other origin (aborted). */
  blockedBrowser: string[];
  pageErrors: string[];
  legacyIds: { session: string | null; draft: string | null };
  storage: Any;
  service(): Any;
  page: Any; context: Any; browser: Any;
  /** A new lightweight service on the same data (the backend restarted): Auto is off afterwards. */
  restartBackend(): Promise<void>;
  /** Mount or unmount the lightweight flow (the flag), on the same data and origin. */
  setFlag(flag: boolean): Promise<void>;
  /** Injects a different backend release into the write guard (true) or restores the real one (false). */
  setWriteRelease(mismatch: boolean): void;
  /** Reports a different release in the configuration handshake (true) or the real one (false). */
  setConfigRelease(mismatch: boolean): void;
  /** The next n configuration reads answer 503 (a backend that is still starting). */
  setConfigFailures(count: number): void;
  /** Makes the reading-version compiles fail (true) or succeed again (false). */
  setCompileFailure(fail: boolean): void;
  compileCount(): number;
  taskRoot(taskId: string): string;
  screenshot(name: string, options?: { fullPage?: boolean; locator?: Any }): Promise<string>;
  waitIdle(): Promise<void>;
  gotoApp(query?: string): Promise<void>;
  close(): Promise<void>;
}

export async function startBrowserHarness(options: HarnessOptions): Promise<BrowserHarness> {
  const root = await fs.mkdtemp(path.join(process.env.AP_LW_BROWSER_TMP || os.tmpdir(), `ap-lw-browser-${options.label}-`));
  const appData = path.join(root, "app-data");
  for (const directory of ["server", "data", "app-data", "research-workspace"]) await fs.mkdir(path.join(root, directory), { recursive: true });
  // The registry and settings of this root only: the tracked example files are never read.
  await fs.writeFile(path.join(root, "data", "models.json"), "[]\n");
  await fs.writeFile(path.join(root, "data", "models.example.json"), "[]\n");
  await fs.writeFile(path.join(root, "data", "settings.example.json"), `${JSON.stringify({ workspacePath: path.join(root, "research-workspace"), defaultAuthors: [] }, null, 2)}\n`);
  await fs.writeFile(path.join(appData, "settings.json"), `${JSON.stringify({ workspacePath: path.join(root, "research-workspace"), defaultAuthors: [] }, null, 2)}\n`);
  const previousCwd = process.cwd();
  process.chdir(path.join(root, "server"));
  if (options.compiler === "real" && existsSync(TEXLIVE)) process.env.PATH = `${TEXLIVE};${process.env.PATH ?? ""}`;

  // The backend's outbound fetch: loopback only (the scripted provider and the Check fixture); anything else is refused and recorded.
  const blockedBackend: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") { blockedBackend.push(url.href); throw new Error(`External request refused by the browser harness: ${url.href}`); }
    return realFetch(input, init);
  }) as typeof fetch;

  const serverModule = (relative: string) => import(pathToFileURL(path.join(REPO, "server", "src", relative)).href);
  const [{ StorageService }, mount, releaseContractModule, releaseGuard, runtimeBoundary, v4Controller, sessionStore, protocols1, protocols2, protocols3, originalRoutes,
    originalRuntime, presentationModule, v4Routes, workspaceMetadata, workspaceProjects, automaticDriver, authorDefaultsModule, modelCatalog, credentialOrigin, compileModule, sourceToolsModule,
    legacyReads, legacyReaderModule, legacyExports, workspaceViews, lightweightAuthorDefaultsModule] = await Promise.all([
    serverModule("services/storage.ts"), serverModule("lightweight/mount.ts"), serverModule("services/releaseContract.ts"), serverModule("services/releaseWriteGuard.ts"),
    serverModule("v4/runtimeBoundary.ts"), serverModule("v4/controller.ts"), serverModule("v4/sessionStore.ts"), serverModule("v4/sourceLabProtocol.ts"),
    serverModule("v4/providedSourceProtocol.ts"), serverModule("v4/manualResearchProtocol.ts"), serverModule("v4/originalWorkspaceRoutes.ts"),
    serverModule("v4/originalWorkspaceRuntime.ts"), serverModule("v4/presentation.ts"), serverModule("v4/routes.ts"), serverModule("v4/workspaceMetadata.ts"),
    serverModule("v4/workspaceProjects.ts"), serverModule("v4/automaticDriver.ts"), serverModule("v4/workspaceAuthorDefaults.ts"), serverModule("services/modelCatalog.ts"),
    serverModule("services/modelCredentialOrigin.ts"), serverModule("lightweight/render/compile.ts"), serverModule("lightweight/tools/sources.ts"),
    serverModule("lightweightLegacyReads.ts"), serverModule("lightweight/legacy/taskReader.ts"), serverModule("lightweightLegacyExports.ts"), serverModule("v4/workspaceViews.ts"),
    serverModule("lightweight/authorDefaults.ts")]);
  // Fake program processes (options.programs), imported after the working directory is the root's, like the server modules.
  const [fakeProgramsModule, compositeModule] = options.programs
    ? await Promise.all([import(pathToFileURL(path.join(REPO, "server", "tests", "lightweight", "helpers", "fakePrograms.ts")).href), serverModule("lightweight/tools/composite.ts")])
    : [null, null];
  const fakePrograms: Any = fakeProgramsModule ? new fakeProgramsModule.FakePrograms() : null;
  const { MODEL_CAPACITY_HTTP_JSON_BYTES } = await import(pathToFileURL(path.join(REPO, "shared", "model-capacity.mjs")).href);
  const { resolveWorkflowTimeoutConfigFromEnv } = await import(pathToFileURL(path.join(REPO, "shared", "workflow-timeouts.mjs")).href);
  const express = requireServer("express");
  const BACKEND_RELEASE_CONTRACT = releaseContractModule.BACKEND_RELEASE_CONTRACT;

  const storage = new StorageService();
  // The storage root is this harness's root (checked before anything is written through it).
  assert.equal(path.resolve((await storage.loadSettings()).workspacePath), path.join(root, "research-workspace"), "StorageService must use the harness root");
  const provider = new ScriptedProvider();
  await provider.start();
  if (options.models?.length) await storage.saveModels(options.models.map(model => ({ id: model.id, label: model.label, provider: "openai-compatible", model: `${model.id}-provider-name`,
    baseUrl: provider.base, apiKey: "sk-browser-harness-0000" })));

  // Legacy v4 objects over <root>/app-data/v4 (as index.ts builds them; the legacy provider never runs).
  const v4Root = path.join(appData, "v4");
  const controller = new v4Controller.V4Controller({ store: new sessionStore.V4SessionStore(path.join(v4Root, "sessions")),
    stageProtocols: [protocols1.sourceLabProtocol, protocols2.providedSourceProtocol, protocols3.manualResearchProtocol],
    provider: { mode: "simulation", complete: async () => { throw new Error("No legacy provider runs in the browser harness."); } } });
  const projects = new workspaceProjects.V4WorkspaceProjects(path.join(v4Root, "projects"));
  const metadata = new workspaceMetadata.V4WorkspaceMetadataStore({ rootPath: path.join(v4Root, "workspace-metadata") });
  const authorDefaults = authorDefaultsModule.createSettingsAuthorDefaults(storage);
  const lightweightAuthorDefaults = lightweightAuthorDefaultsModule.createLightweightAuthorDefaults(storage);
  const presentation = new presentationModule.V4PresentationService({ rootPath: path.join(v4Root, "presentations"), readSession: (id: string) => controller.read(id),
    readAuthors: async (id: string) => (await metadata.read()).items.find((item: Any) => item.sessionId === id)?.authors ?? [] });
  const driver = new automaticDriver.V4AutomaticDriver({ rootPath: path.join(v4Root, "automatic-provider"), controller, readModels: async () => [],
    resolveModel: async () => { throw new Error("No legacy model in the browser harness."); }, fetch: (async () => { throw new Error("No legacy network in the browser harness."); }) as unknown as typeof fetch });
  const runtime = new originalRuntime.V4OriginalWorkspaceRuntime({ projects, controller, driver, metadata, authorDefaults, readModels: () => storage.readModelsForDisplay(),
    workspacePath: async () => (await storage.loadSettings()).workspacePath });

  let flow: Any = null;
  let lightweightLegacyReader: Any = null;
  let historicalRoots: Any[] | null = null;
  async function createLegacyReader(): Promise<Any> {
    if (!flow) return null;
    // Copy explicit historical COPIES into this run's own temporary root before the first flag-on.
    // Reject links/junctions before copying; a flag-off app performs none of these reads or writes.
    if (historicalRoots === null) {
      historicalRoots = [];
      async function plainTree(directory: string): Promise<void> {
        const stat = await fs.lstat(directory);
        if (!stat.isDirectory() || stat.isSymbolicLink() || path.resolve(await fs.realpath(directory)) !== path.resolve(directory))
          throw new Error("The browser historical copy must be a plain directory, without redirected roots.");
        for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
          if (entry.isSymbolicLink()) throw new Error("The browser historical copy cannot contain links or junctions.");
          if (entry.isDirectory()) await plainTree(path.join(directory, entry.name));
          else if (!entry.isFile()) throw new Error("The browser historical copy contains a non-file entry.");
        }
      }
      for (const [index, external] of (options.legacyRoots ?? []).entries()) {
        const source = path.resolve(external.path), target = path.join(root, "historical-read-only-copies", String(index));
        await plainTree(source);
        await fs.cp(source, target, { recursive: true, dereference: false, errorOnExist: true, force: false });
        historicalRoots.push({ ...external, path: target });
      }
    }
    // Never inherit the production registry environment. The primary root is also a temporary copy.
    return new legacyReaderModule.LegacyTaskReader(legacyReads.legacyRootsFromEnvironment(v4Root,
      options.legacyRoots === undefined ? undefined : JSON.stringify(historicalRoots)));
  }
  let writeMismatch = false, configMismatch = false, configFailures = 0;
  /** What keeps the service busy (for the error of a bounded idle wait). */
  const busyReport = () => {
    const runner = flow?.service?.runner, operations: Map<string, Set<unknown>> | undefined = runner?.operations, scheduled: Set<string> | undefined = runner?.autoScheduled;
    const tasks = [...new Set([...(operations?.keys() ?? []), ...(scheduled ?? [])])].map(id => ({ taskId: id, operations: operations?.get(id)?.size ?? 0, autoScheduled: Boolean(scheduled?.has(id)) }));
    return JSON.stringify({ tasks, pdfQueueDraining: Boolean(flow?.service?.pdf?.draining), heldProviderAnswers: provider.heldCount() });
  };
  /** Waits for the service to be idle, at most IDLE_LIMIT_MS; then fails and names what was still running. */
  const idleBounded = async (what: string) => {
    if (!flow) return;
    let timer: NodeJS.Timeout | undefined;
    const outcome = await Promise.race([flow.service.idle().then(() => "idle", () => "idle"), new Promise(resolve => { timer = setTimeout(() => resolve("timeout"), IDLE_LIMIT_MS); })]);
    clearTimeout(timer);
    if (outcome === "timeout") throw new Error(`${what}: the lightweight service was not idle after ${IDLE_LIMIT_MS / 1000} s; still running: ${busyReport()}`);
  };
  const realGuard = releaseGuard.createReleaseWriteGuard(BACKEND_RELEASE_CONTRACT.fingerprint);
  const otherRelease = "0".repeat(63) + "1";
  const otherGuard = releaseGuard.createReleaseWriteGuard(otherRelease);
  const timeoutPolicy = resolveWorkflowTimeoutConfigFromEnv({});
  let compileFails = false, compiles = 0;
  // "real": XeLaTeX (render/compile.ts); "fake": a tiny PDF. setCompileFailure(true) makes the next compiles fail (PDF status failed, Retry offered).
  const compiler = async (input: Any) => {
    compiles++;
    if (compileFails) return { pdf: null, log: "! Injected compile failure (browser harness).", timedOut: false, aborted: false, failure: "Injected compile failure (browser harness)." };
    if (options.compiler === "real") return compileModule.compileWithXelatex(input);
    return { pdf: Buffer.from(`%PDF-1.4\n% browser harness reading version ${compiles}\n%%EOF\n`), log: "fake compile", timedOut: false, aborted: false, failure: null };
  };

  // M7: the source tools answer from injected bytes (an arXiv search gives one synthetic record, the TeX source of 2401.00001 is a
  // gzipped synthetic TeX file (FP-S02: an arXiv reference typed in the chat); anything else is a 404),
  // so a user search or a model tool request never reaches the network; their results are labelled injected_test.
  const sourceFetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://arxiv.org/src/2401.00001") return new Response(gzipSync(Buffer.from(String.raw`\documentclass{article}\begin{document}Synthetic TeX source of the browser harness, not a paper. \(E = m c^2\).\end{document}` + "\n")), { headers: { "content-type": "application/gzip" } });
    if (url.startsWith("https://export.arxiv.org/api/query")) return new Response(`<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>1</opensearch:totalResults><entry><id>https://arxiv.org/abs/2401.00001</id><title>Synthetic browser harness record</title><summary>Synthetic abstract of the browser harness, not research.</summary></entry></feed>`);
    return new Response("Not found (browser harness)", { status: 404 });
  }) as typeof fetch;

  function createFlow(): Any {
    const sourceTools = new sourceToolsModule.SourceTools({ cacheRoot: path.join(appData, "lightweight", "cache"), fetch: sourceFetch });
    // options.programs: python beside the source tools (as mount.ts composes them); each backend (restart) gets its executor from the same fake processes.
    const python = fakePrograms ? fakePrograms.tools() : null;
    return mount.createLightweightFlow({
      appDataRoot: appData, models: storage, readDefaultAuthors: lightweightAuthorDefaults.read, saveDefaultAuthors: lightweightAuthorDefaults.save,
      detectPython: async () => null, legacyMetadata: metadata, readLegacySession: (id: string) => controller.read(id),
      readLegacyDraft: async (id: string) => Boolean(await projects.read(id)),
      legacyErrors: { input: (message: string) => new workspaceMetadata.V4WorkspaceMetadataInputError(message), notFound: (message: string) => new workspaceMetadata.V4WorkspaceMetadataNotFoundError(message),
        conflict: (message: string) => new sessionStore.V4StoreConflictError(message) },
      legacyPresentation: presentation,
      createLegacyPresentation: (rootPath: string, readAuthors: Any) => new presentationModule.V4PresentationService({ rootPath, readSession: (id: string) => controller.read(id), readAuthors }),
      service: { compiler, serviceLog: () => undefined, compileScratchSweep: null,
        // Reversible disk moves inside this harness replace the Windows Shell call.
        // No browser fixture places files in the user's actual Recycle Bin.
        recycleDirectory: async (source: string) => {
          assert.equal(path.dirname(path.resolve(source)), path.join(appData, "lightweight", "tasks"));
          const destination = path.join(root, "recycle-bin-fixture");
          await fs.mkdir(destination, { recursive: true });
          await fs.rename(source, path.join(destination, path.basename(source)));
        },
        tools: python ? new compositeModule.CompositeTools([sourceTools, python]) : sourceTools, ...(python ? { programs: python } : {}),
        engine: { runtime: { technicalRetryDelaysMs: options.retryDelaysMs ?? [5, 5, 5] }, stopGraceMs: 50 },
        ...(options.callTimeoutMs ? { callTimeoutMs: options.callTimeoutMs } : {}) },
    });
  }

  /** The app of server/src/index.ts in its order, for the current flag and flow. */
  function buildApp(): Any {
    const app = express();
    app.use("/api", runtimeBoundary.enforceV4RuntimeApiSurface);
    app.use("/api", (request: Any, response: Any, next: Any) => (writeMismatch ? otherGuard : realGuard)(request, response, next));
    mount.mountLegacyGuard(app, flow);
    app.use("/api/v4", express.json({ limit: MODEL_CAPACITY_HTTP_JSON_BYTES }));
    app.use(express.json({ limit: "3mb" }));
    mount.mountLightweight(app, flow);
    legacyReads.mountLightweightLegacyHistory(app, flow, lightweightLegacyReader, { project: (id: string) => runtime.read(id), session: (id: string) => controller.read(id), list: () => controller.list() });
    legacyExports.mountLightweightLegacyExports(app, flow, lightweightLegacyReader, {
      presentation: ({ rootPath, readSession }: Any) => new presentationModule.V4PresentationService({ rootPath, readSession,
        compiler: async () => { throw new Error("Historical browser export never compiles"); } }),
      finalDelivery: (session: Any) => workspaceViews.projectFinalDelivery(session),
    });
    app.use("/api/v4/workspace/projects", originalRoutes.createOriginalWorkspaceRouter(runtime));
    app.use("/api/v4", v4Routes.createV4Router(controller, { sourceLab: true, providedSource: true, manualResearch: true,
      presentation: flow ? flow.legacy.presentation : presentation, workspaceMetadataStore: flow ? flow.legacy.metadata : metadata, authorDefaults }));
    app.get("/api/v4/workspace/config", async (_request: Any, response: Any, next: Any) => {
      // A backend that is not ready yet answers 503 (FP-E03: the page retries with its startup delays).
      if (configFailures > 0) { configFailures--; response.status(503).send("The backend is starting (browser harness)."); return; }
      try {
        const [models, settings, runtimeInfo] = await Promise.all([storage.readModelsForDisplay(), storage.loadSettings(), storage.getRuntimeInfo()]);
        response.setHeader("Cache-Control", "no-store");
        const releaseContract = configMismatch ? { ...BACKEND_RELEASE_CONTRACT, fingerprint: otherRelease, sourceFingerprint: otherRelease } : BACKEND_RELEASE_CONTRACT;
        response.json({ models, settings, runtime: runtimeInfo, timeoutPolicy, workspaceProjects: true, releaseContract, ...(flow ? { lightweightFlow: true } : {}) });
      } catch (error) { next(error); }
    });
    app.get("/api/runtime", async (request: Any, response: Any, next: Any) => { try { response.json(await storage.getRuntimeInfo(String(request.query.refresh ?? "") === "1")); } catch (error) { next(error); } });
    app.get("/api/models", async (_request: Any, response: Any, next: Any) => { try { response.json(await storage.loadModels()); } catch (error) { next(error); } });
    // POST /api/models, /api/models/fetch and /api/settings/workspace as server/src/index.ts answers them.
    app.post("/api/models", async (request: Any, response: Any, next: Any) => {
      try {
        const payload = Array.isArray(request.body?.models) ? request.body.models : null;
        if (!payload) { response.status(400).send("models array is required."); return; }
        if (payload.length > 5) { response.status(400).send("Model Registry supports up to 5 models."); return; }
        if (payload.some((entry: Any) => !entry || typeof entry !== "object" || ["id", "label", "provider", "model", "baseUrl"].some(key => typeof entry[key] !== "string"))) {
          response.status(400).send("each model must include id, label, provider, model, and baseUrl."); return;
        }
        if (payload.some((entry: Any) => !["openai-compatible", "ollama"].includes(entry.provider))) { response.status(400).send("provider must be one of: openai-compatible, ollama."); return; }
        response.json(await storage.saveModels(payload));
      } catch (error) { next(error); }
    });
    app.post("/api/models/fetch", async (request: Any, response: Any, next: Any) => {
      try {
        const baseUrl = String(request.body?.baseUrl ?? "").trim();
        if (!baseUrl) { response.status(400).send("baseUrl is required."); return; }
        const existingModelId = typeof request.body?.existingModelId === "string" ? request.body.existingModelId.trim() : "";
        const existingModel = existingModelId ? (await storage.loadModelsForRuntime()).find((model: Any) => model.id === existingModelId) : undefined;
        const credentials = credentialOrigin.resolveModelCatalogCredentials({ baseUrl, apiKey: typeof request.body?.apiKey === "string" ? request.body.apiKey.trim() : "",
          apiKeyEnv: typeof request.body?.apiKeyEnv === "string" ? request.body.apiKeyEnv.trim() : "", existingModel, allowStoredApiKey: request.body?.allowStoredApiKey !== false });
        response.json(await modelCatalog.fetchOpenAICompatibleModelCatalog({ baseUrl, ...credentials }));
      } catch (error) { next(error); }
    });
    app.post("/api/models/scan-local", async (request: Any, response: Any, next: Any) => {
      try {
        const baseUrl = String(request.body?.baseUrl ?? "").trim();
        if (!baseUrl) { response.status(400).send("baseUrl is required."); return; }
        response.json(await modelCatalog.scanOllamaModelCatalog(baseUrl));
      } catch (error) { next(error); }
    });
    app.post("/api/settings/workspace", async (request: Any, response: Any, next: Any) => {
      try {
        const workspacePath = String(request.body?.workspacePath ?? "").trim();
        if (!workspacePath) { response.status(400).send("workspacePath is required."); return; }
        const resolved = path.resolve(workspacePath);
        await storage.saveSettings({ workspacePath: resolved });
        await storage.getRuntimeInfo(true, resolved);
        response.json({ workspacePath: resolved });
      } catch (error) { next(error); }
    });
    app.use(express.static(dist, { index: "index.html" }));
    app.use((error: Error, _request: Any, response: Any, _next: Any) => { void _next; response.status(500).send(error.message); });
    return app;
  }

  // Legacy data made before the flag is switched on (flag-off app), as an existing installation would have it.
  const dist = await builtFrontend(root);
  let currentApp: Any = buildApp();
  const requests: BrowserHarness["requests"] = [];
  const server = http.createServer((request, response) => {
    const started = Date.now(), pathname = (request.url ?? "").split("?")[0];
    response.once("finish", () => { if (pathname.startsWith("/api/")) requests.push({ method: request.method ?? "", path: pathname, status: response.statusCode, at: started }); });
    currentApp(request, response);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  assert.ok(!FORBIDDEN_PORTS.has(port), `ephemeral port ${port} is reserved`);
  const origin = `http://127.0.0.1:${port}`;
  const call = async (method: string, url: string, body?: unknown) => {
    const response = await realFetch(`${origin}${url}`, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    let parsed: Any = text; try { parsed = JSON.parse(text); } catch { /* text */ }
    return { status: response.status, body: parsed };
  };
  const legacyIds: BrowserHarness["legacyIds"] = { session: null, draft: null };
  if (options.legacy) {
    const sourcePackage = { files: [{ fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(legacySource).toString("base64") }] };
    const created = await call("POST", "/api/v4/manual-research/sessions", { mode: "simulation", sourcePackage,
      manualProvider: { modelId: "test-only-manual-author", contextTokens: 2_000_000, maxOutputTokens: 32768, safetyTokens: 2048 } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    legacyIds.session = created.body.id;
    assert.equal((await call("PATCH", `/api/v4/workspace/metadata/${legacyIds.session}`, { title: "Legacy v4 task (synthetic)", expectedRevision: 0 })).status, 200);
    const draft = await call("POST", "/api/v4/workspace/projects", {});
    assert.ok(draft.status === 200 || draft.status === 201, JSON.stringify(draft.body));
    legacyIds.draft = draft.body.draft.id;
  }
  if (options.flag) {
    flow = createFlow(); lightweightLegacyReader = await createLegacyReader();
    await legacyReads.prepareLightweightLegacyIndex(flow, lightweightLegacyReader);
    await flow.service.start(); currentApp = buildApp();
  }

  const { chromium } = requireRoot("playwright");
  // The tag lets run-browser-layer.mjs tell its own leftover browser from another run's (the browser ignores an unknown switch).
  const browser = await chromium.launch({ channel: "msedge", headless: true,
    args: ["--disable-background-networking", "--disable-component-update", "--disable-default-apps", "--disable-sync", "--no-first-run",
      ...(process.env.AP_LW_BROWSER_RUN ? [`--ap-lw-browser-run=${process.env.AP_LW_BROWSER_RUN}`] : [])] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, locale: "en-US", serviceWorkers: "block", acceptDownloads: true });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  const blockedBrowser: string[] = [];
  await context.route("**/*", (route: Any) => {
    const url = route.request().url();
    if (url.startsWith(origin) || /^(data|blob):/.test(url)) return route.continue();
    blockedBrowser.push(url);
    return route.abort("blockedbyclient");
  });
  const pageErrors: string[] = [];
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error: Error) => pageErrors.push(error.message));
  await fs.mkdir(SCREENSHOTS, { recursive: true });

  let closed = false;
  const harness: BrowserHarness = {
    root, appData, origin, provider, options, programs: fakePrograms, requests, blockedBackend, blockedBrowser, pageErrors, legacyIds, storage, page, context, browser,
    service: () => flow?.service ?? null,
    async restartBackend() {
      if (!flow) throw new Error("The lightweight flow is not mounted.");
      await idleBounded("restartBackend");
      flow.dispose();
      flow = createFlow();
      lightweightLegacyReader = await createLegacyReader();
      await legacyReads.prepareLightweightLegacyIndex(flow, lightweightLegacyReader);
      await flow.service.start();
      currentApp = buildApp();
    },
    async setFlag(flag: boolean) {
      if (flow) { await idleBounded("setFlag"); flow.dispose(); flow = null; lightweightLegacyReader = null; }
      if (flag) {
        flow = createFlow(); lightweightLegacyReader = await createLegacyReader();
        await legacyReads.prepareLightweightLegacyIndex(flow, lightweightLegacyReader);
        await flow.service.start();
      }
      currentApp = buildApp();
    },
    setWriteRelease(mismatch: boolean) { writeMismatch = mismatch; },
    setConfigRelease(mismatch: boolean) { configMismatch = mismatch; },
    setCompileFailure(fail: boolean) { compileFails = fail; },
    setConfigFailures(count: number) { configFailures = count; },
    compileCount: () => compiles,
    taskRoot: (taskId: string) => path.join(appData, "lightweight", "tasks", taskId),
    async screenshot(name: string, shot: { fullPage?: boolean; locator?: Any } = {}) {
      const file = path.join(SCREENSHOTS, `${name}.png`);
      if (shot.locator) await shot.locator.screenshot({ path: file, animations: "disabled" });
      else await page.screenshot({ path: file, fullPage: shot.fullPage ?? false, animations: "disabled" });
      return file;
    },
    async waitIdle() { await idleBounded("waitIdle"); },
    async gotoApp(query = "") {
      // Startup owns a single navigation budget; unrelated presentation reads and
      // periodic polling need not become quiet after the requested project is ready.
      const target = new URL(`${origin}/${query}`), expectedSession = target.searchParams.get("session") || null;
      const deadline = performance.now() + 30_000;
      const remaining = () => {
        const milliseconds = Math.ceil(deadline - performance.now());
        if (milliseconds <= 0) throw new Error("Browser app navigation exceeded its 30 second readiness deadline.");
        return milliseconds;
      };
      await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: remaining() });
      const settled = await page.waitForFunction(({ expectedSession }: { expectedSession: string | null }) => {
        const startup = document.querySelector("main.conversation-column > .workspace-global-message");
        const startupError = startup?.querySelector(':scope > .error-banner[role="alert"] > p')?.textContent ?? "";
        if (startupError.startsWith("Could not load AutoPhysicist.")) return { error: startupError };
        const session = new URL(window.location.href).searchParams.get("session");
        const frozen = document.querySelector("[data-lw-legacy-frozen]")?.getAttribute("data-lw-legacy-frozen");
        if (expectedSession && frozen && frozen !== expectedSession) return { error: "The displayed frozen project differs from the requested project." };
        const connected = [...document.querySelectorAll("button")].some(button => button.textContent === "New Project" && !(button as HTMLButtonElement).disabled);
        const connecting = startup?.querySelector(':scope > .panel[role="status"][aria-live="polite"]');
        return startup && connected && !connecting && (!expectedSession || session === expectedSession) ? { error: "" } : false;
      }, { expectedSession }, { timeout: remaining() });
      try {
        const state = await settled.jsonValue();
        remaining();
        if (state.error) throw new Error(state.error);
      } finally { await settled.dispose(); }
    },
    async close() {
      if (closed) return;
      closed = true;
      await context.close().catch(() => undefined);
      await browser.close().catch(() => undefined);
      provider.releaseAll();
      // A fake program still running ends as its process tree would (a test that leaves one is shown by its own checks).
      for (const run of fakePrograms?.running ?? []) await fakePrograms.terminate(run.pid);
      await Promise.race([flow?.service.idle().catch(() => undefined), new Promise(resolve => setTimeout(resolve, 10_000))]);
      flow?.dispose();
      runtime.dispose?.(); presentation.dispose?.(); controller.dispose?.();
      await provider.close();
      server.closeAllConnections?.();
      await new Promise<void>(resolve => server.close(() => resolve()));
      globalThis.fetch = realFetch;
      process.chdir(previousCwd);
      if (!process.env.AP_LW_BROWSER_KEEP) await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    },
  };
  return harness;
}

/** Waits until check() holds (polling the backend, never the page). */
export async function until<T>(check: () => Promise<T | null | undefined | false> | T | null | undefined | false, what: string, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value as T;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

/** Result record of one browser test file (written under output/lightweight-impl/M6/browser/). */
export async function writeResult(name: string, value: unknown): Promise<string> {
  const directory = path.join(EVIDENCE, "browser");
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, `${name}.json`);
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
}
