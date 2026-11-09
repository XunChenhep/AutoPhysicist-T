// Wiring of the lightweight flow into the backend (implementation plan 1.3, M5 items 5-6). index.ts
// calls createLightweightFlow only when AP_LIGHTWEIGHT_FLOW=1 and passes the legacy objects it owns;
// mountLegacyGuard(app, null) and mountLightweight(app, null) do nothing, so with the flag off the
// route table is the one of M4. Importing this module has no side effect: it only defines functions.
import type { Express, NextFunction, Request, RequestHandler, Response, Router } from "express";
import os from "node:os";
import path from "node:path";
import { resolveWorkflowTimeoutConfigFromEnv, WORKFLOW_TIMEOUT_ENV } from "../../../shared/workflow-timeouts.mjs";
import type { ModelConfig } from "../types.js";
import { rejectUnloggedOperation } from "./checkRegistry.js";
import {
  createLegacyMetadataStore, LegacyOverlay, mergedMetadata, type DraftReader, type LegacyAuthor, type LegacyErrors, type LegacyMetadataReader, type SessionReader,
} from "./legacy/overlay.js";
import { createLegacyPresentationService, type LegacyPresentationPort } from "./legacy/presentations.js";
import { createLegacyReadOnlyGuard } from "./legacy/readOnlyGuard.js";
import { COMPILE_SCRATCH_MAX_AGE_MS } from "./render/compile.js";
import { createLightweightRouter } from "./routes.js";
import { LightweightService, type LightweightServiceOptions } from "./service/service.js";
import { lightweightPaths } from "./service/paths.js";
import { CompositeTools } from "./tools/composite.js";
import { PythonTools } from "./tools/python.js";
import { SourceTools } from "./tools/sources.js";
import type { RuntimeModelSource } from "./transport.js";

export interface LightweightFlowOptions<Presentation extends LegacyPresentationPort> {
  /** APP_ROOT/app-data */
  appDataRoot: string;
  /** Trusted application directory for new-task output/runs storage; settings stay in appDataRoot. */
  applicationRoot?: string;
  models: RuntimeModelSource | readonly ModelConfig[];
  readDefaultAuthors: () => Promise<readonly unknown[] | null>;
  /** Saves the default authors (v4AuthorDefaults.save): PUT author-defaults and an explicit save of a task's authors (M6). */
  saveDefaultAuthors?: LightweightServiceOptions["saveDefaultAuthors"];
  detectPython?: () => Promise<string | null>;
  /** The legacy workspace metadata store (its journal is read, never written, while the flag is on). */
  legacyMetadata: LegacyMetadataReader;
  legacyErrors: LegacyErrors;
  /** Reads a legacy session (V4Controller.read): a batch archive only archives legacy sessions that exist and are idle. */
  readLegacySession: SessionReader;
  /** Confirms a legacy draft from the frozen project store, without editing it. */
  readLegacyDraft?: DraftReader;
  /** The legacy presentation service over app-data/v4/presentations (read only while the flag is on). */
  legacyPresentation: Presentation;
  /** Builds a legacy presentation service over another root (app-data/lightweight/legacy/presentations; and a reader of the frozen root with the merged authors). */
  createLegacyPresentation: (rootPath: string, readAuthors: (sessionId: string) => Promise<LegacyAuthor[]>) => Presentation;
  /** The environment the call deadline is read from (default process.env; see lightweightCallTimeoutFromEnv). */
  env?: Readonly<Record<string, string | undefined>>;
  /** Further service options (tests). */
  service?: Partial<LightweightServiceOptions>;
}

/**
 * The call deadline of every API call from the environment (implementation plan M8; runtime-defaults.md):
 * when AP_WORKFLOW_STEP_TIMEOUT_MS is set, the deadline is that step time, checked together with the outer
 * timers by the shared policy (step + 5 min <= AP_REQUEST_TIMEOUT_MS and <= AP_LIVE_RELAY_WAIT_MS; an
 * inconsistent chain is an error at startup). Unset, the flow definition's callTimeoutMs applies.
 */
export function lightweightCallTimeoutFromEnv(env: Readonly<Record<string, string | undefined>>): number | undefined {
  if (env[WORKFLOW_TIMEOUT_ENV.workflowStep] === undefined) return undefined;
  return resolveWorkflowTimeoutConfigFromEnv(env).workflowStepMs;
}

export interface LightweightFlow<Presentation extends LegacyPresentationPort> {
  service: LightweightService;
  router: Router;
  guard: RequestHandler;
  overlay: LegacyOverlay;
  legacy: { metadata: ReturnType<typeof createLegacyMetadataStore>; presentation: ReturnType<typeof createLegacyPresentationService<Presentation>> };
  dispose(): void;
}

export function createLightweightFlow<Presentation extends LegacyPresentationPort>(options: LightweightFlowOptions<Presentation>): LightweightFlow<Presentation> {
  const appDataRoot = path.dirname(lightweightPaths(options.appDataRoot, options.applicationRoot).root);
  const legacyRoot = path.join(appDataRoot, "lightweight", "legacy");
  const overlay = new LegacyOverlay(legacyRoot);
  const metadata = createLegacyMetadataStore(options.legacyMetadata, overlay, options.legacyErrors, options.readLegacyDraft);
  const mergedAuthors = async (sessionId: string) => (await mergedMetadata(options.legacyMetadata, overlay)).items.find(item => item.sessionId === sessionId)?.authors ?? [];
  const legacyPresentation = options.createLegacyPresentation(path.join(legacyRoot, "presentations"), mergedAuthors);
  // The frozen root (app-data/v4/presentations) is read with the merged authors, so a manuscript view is
  // the current recipe only for the authors the interface shows; it never renders there.
  const frozenRoot = options.legacyPresentation.rootPath;
  const frozenReader = frozenRoot ? options.createLegacyPresentation(frozenRoot, mergedAuthors) : options.legacyPresentation;
  const presentation = createLegacyPresentationService(frozenReader, legacyPresentation, options.legacyErrors);
  // The source tools (M7) and program execution (M11a) execute model tool requests and user tool requests; the source
  // tools' shared cache is app-data/lightweight/cache; a program uses the task's configured Python, else the one the
  // settings detected. Tests and the browser harness pass their own executor (options.service.tools).
  const programs = new PythonTools({ detectPython: options.detectPython });
  const tools = new CompositeTools([new SourceTools({ cacheRoot: path.join(appDataRoot, "lightweight", "cache") }), programs]);
  const callTimeoutMs = lightweightCallTimeoutFromEnv(options.env ?? process.env);
  const service = new LightweightService({ appDataRoot, applicationRoot: options.applicationRoot, models: options.models, readDefaultAuthors: options.readDefaultAuthors,
    saveDefaultAuthors: options.saveDefaultAuthors, tools, programs, ...(callTimeoutMs !== undefined ? { callTimeoutMs } : {}),
    detectPython: options.detectPython, legacy: { archive: ids => overlay.archive(ids, options.readLegacySession, options.readLegacyDraft) },
    compileScratchSweep: { directory: os.tmpdir(), maxAgeMs: COMPILE_SCRATCH_MAX_AGE_MS }, ...options.service });
  return {
    service, router: createLightweightRouter(service), guard: createLegacyReadOnlyGuard(), overlay, legacy: { metadata, presentation },
    dispose() { service.dispose(); presentation.dispose(); if (frozenReader !== options.legacyPresentation) frozenReader.dispose(); },
  };
}

/**
 * A request body the /api/v4 JSON parser could not read (not JSON, or larger than its 64 MiB limit) is
 * answered for the lightweight routes in the registry's shape (operation-input-invalid): 400 or 413,
 * instead of the backend's final 500 handler. Nothing was read or written.
 */
export function lightweightBodyErrors(error: unknown, _request: Request, response: Response, next: NextFunction): void {
  const type = (error as { type?: unknown } | null)?.type;
  if (response.headersSent || (type !== "entity.parse.failed" && type !== "entity.too.large")) { next(error); return; }
  const tooLarge = type === "entity.too.large";
  const rejection = rejectUnloggedOperation("operation-input-invalid", "user", tooLarge
    ? { location: "request body", value: "a JSON body larger than the 64 MiB limit of /api/v4", acceptable: "a JSON body of at most 64 MiB (an upload of at most 40 MiB, which is about 54 MiB as base64)" }
    : { location: "request body", value: "a body that is not valid JSON", acceptable: "a JSON object, as the operation describes" });
  const status = tooLarge ? 413 : 400;
  response.setHeader("Cache-Control", "no-store");
  response.status(status).json({ error: rejection.message, rejection: { ...rejection, httpStatus: status } });
}

/**
 * Mounts the legacy read-only guard. index.ts calls it right after the write-release guard and before
 * the /api/v4 JSON parser: the guard reads no body, so a refused legacy write is never parsed first and
 * a malformed one is refused as read-only too. With no flow (flag off) it does nothing.
 */
export function mountLegacyGuard(app: Pick<Express, "use">, flow: Pick<LightweightFlow<LegacyPresentationPort>, "guard"> | null): void {
  if (!flow) return;
  app.use("/api/v4", flow.guard);
}

/**
 * Mounts the lightweight routes. index.ts calls it after the /api/v4 JSON parser (64 MiB) and before
 * the legacy routers, so the routes inherit the write-release guard and the JSON limit; a body the
 * parser refused is answered by lightweightBodyErrors. With no flow (flag off) it does nothing.
 */
export function mountLightweight(app: Pick<Express, "use">, flow: Pick<LightweightFlow<LegacyPresentationPort>, "router"> | null): void {
  if (!flow) return;
  app.use("/api/v4/lightweight", lightweightBodyErrors);
  app.use("/api/v4/lightweight", flow.router);
}
