// Legacy fixture of the M5 legacy tests: the actual legacy routers over a temporary legacy data root, the
// app of server/src/index.ts in miniature (its middleware order; flagOff.test.ts checks the order in
// index.ts) with or without the lightweight flow, and the flow wired as index.ts wires it. No model call:
// the legacy provider is a simulation (or throws), and presentations compile with an injected compiler
// when a test gives one. Nothing in server/src/v4 is changed (freeze.test.ts).
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import express from "express";
import { MODEL_CAPACITY_HTTP_JSON_BYTES } from "../../../../shared/model-capacity.mjs";
import { createLightweightFlow, mountLegacyGuard, mountLightweight, type LightweightFlow } from "../../../src/lightweight/mount.js";
import { BACKEND_RELEASE_CONTRACT } from "../../../src/services/releaseContract.js";
import { createReleaseWriteGuard } from "../../../src/services/releaseWriteGuard.js";
import { V4AutomaticDriver } from "../../../src/v4/automaticDriver.js";
import { V4Controller } from "../../../src/v4/controller.js";
import { manualResearchProtocol } from "../../../src/v4/manualResearchProtocol.js";
import { createOriginalWorkspaceRouter } from "../../../src/v4/originalWorkspaceRoutes.js";
import { V4OriginalWorkspaceRuntime } from "../../../src/v4/originalWorkspaceRuntime.js";
import { V4PresentationService, type V4PresentationCompiler } from "../../../src/v4/presentation.js";
import { providedSourceProtocol } from "../../../src/v4/providedSourceProtocol.js";
import { createV4Router } from "../../../src/v4/routes.js";
import { enforceV4RuntimeApiSurface } from "../../../src/v4/runtimeBoundary.js";
import { sourceLabProtocol } from "../../../src/v4/sourceLabProtocol.js";
import { V4SessionStore, V4StoreConflictError } from "../../../src/v4/sessionStore.js";
import type { V4Provider, V4Session } from "../../../src/v4/types.js";
import { V4WorkspaceMetadataInputError, V4WorkspaceMetadataNotFoundError, V4WorkspaceMetadataStore } from "../../../src/v4/workspaceMetadata.js";
import { V4WorkspaceProjects } from "../../../src/v4/workspaceProjects.js";
import { indexFinalErrorHandler } from "./lightweightHttp.js";
import { tempDirectory } from "./taskFixture.js";

const source = String.raw`\documentclass{article}\begin{document}Synthetic guard fixture, not a paper. \(q=2r\).\end{document}`;
export const sourcePackage = { files: [{ fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(source).toString("base64") }] };
export const manualProvider = { modelId: "test-only-manual-author", contextTokens: 2_000_000, maxOutputTokens: 32768, safetyTokens: 2048 };

export interface LegacyFixtureOptions {
  /** The legacy provider (default: one that throws; a test that needs accepted stages passes a simulation). */
  provider?: V4Provider;
  /** The compiler of every presentation service (default: the real one, which no test here reaches without it). */
  compiler?: V4PresentationCompiler;
  /** The session the presentation services read (default: the legacy controller's). */
  readPresentationSession?: (id: string) => Promise<V4Session | null>;
}

export interface Legacy {
  appData: string;
  controller: V4Controller;
  runtime: V4OriginalWorkspaceRuntime;
  metadata: V4WorkspaceMetadataStore;
  /** The legacy presentation service over app-data/v4/presentations, reading the frozen authors (as index.ts builds it). */
  presentation: V4PresentationService;
  authorSaves: unknown[];
  options: LegacyFixtureOptions;
}

export async function legacyFixture(t: TestContext, options: LegacyFixtureOptions = {}): Promise<Legacy> {
  const appData = await tempDirectory(t);
  const v4 = path.join(appData, "v4");
  const controller = new V4Controller({ store: new V4SessionStore(path.join(v4, "sessions")), stageProtocols: [sourceLabProtocol, providedSourceProtocol, manualResearchProtocol],
    provider: options.provider ?? { mode: "simulation", complete: async () => { throw new Error("No legacy provider runs in the guard test."); } } });
  const projects = new V4WorkspaceProjects(path.join(v4, "projects"));
  const metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(v4, "workspace-metadata") });
  const presentation = new V4PresentationService({ rootPath: path.join(v4, "presentations"), readSession: options.readPresentationSession ?? (id => controller.read(id)),
    readAuthors: async id => (await metadata.read()).items.find(item => item.sessionId === id)?.authors ?? [], ...(options.compiler ? { compiler: options.compiler } : {}) });
  const driver = new V4AutomaticDriver({ rootPath: path.join(v4, "automatic-provider"), controller, readModels: async () => [],
    resolveModel: async () => { throw new Error("No model in the guard test."); }, fetch: (async () => { throw new Error("No network in the guard test."); }) as typeof fetch });
  const runtime = new V4OriginalWorkspaceRuntime({ projects, controller, driver, metadata, readModels: async () => [], workspacePath: async () => path.join(appData, "workspace") });
  t.after(async () => { runtime.dispose(); presentation.dispose(); controller.dispose(); });
  return { appData, controller, runtime, metadata, presentation, authorSaves: [], options };
}

/** The app of server/src/index.ts in miniature (its order; flagOff.test.ts checks it in index.ts), with or without the lightweight flow (the flag). */
export function legacyApp(legacy: Legacy, flow: LightweightFlow<V4PresentationService> | null): express.Express {
  const app = express();
  app.use("/api", enforceV4RuntimeApiSurface);
  app.use("/api", createReleaseWriteGuard(BACKEND_RELEASE_CONTRACT.fingerprint));
  mountLegacyGuard(app, flow);
  app.use("/api/v4", express.json({ limit: MODEL_CAPACITY_HTTP_JSON_BYTES }));
  app.use(express.json({ limit: "3mb" }));
  mountLightweight(app, flow);
  app.use("/api/v4/workspace/projects", createOriginalWorkspaceRouter(legacy.runtime));
  app.use("/api/v4", createV4Router(legacy.controller, { sourceLab: true, providedSource: true, manualResearch: true,
    presentation: flow ? flow.legacy.presentation as unknown as V4PresentationService : legacy.presentation,
    workspaceMetadataStore: flow ? flow.legacy.metadata as unknown as V4WorkspaceMetadataStore : legacy.metadata,
    authorDefaults: { read: async () => [], save: async authors => { legacy.authorSaves.push(authors); } } }));
  app.use(indexFinalErrorHandler);
  return app;
}

/** The lightweight flow wired as index.ts wires it (legacy error classes, session reader, presentation services). */
export function flowFor(legacy: Legacy, extra: Partial<Pick<Parameters<typeof createLightweightFlow>[0], "env" | "models" | "service" | "applicationRoot" | "readLegacyDraft">> = {}): LightweightFlow<V4PresentationService> {
  return createLightweightFlow({
    appDataRoot: legacy.appData, readDefaultAuthors: async () => [], ...extra, models: extra.models ?? [],
    legacyMetadata: legacy.metadata, legacyPresentation: legacy.presentation, readLegacySession: id => legacy.controller.read(id),
    legacyErrors: { input: message => new V4WorkspaceMetadataInputError(message), notFound: message => new V4WorkspaceMetadataNotFoundError(message), conflict: message => new V4StoreConflictError(message) },
    createLegacyPresentation: (rootPath, readAuthors) => new V4PresentationService({ rootPath, readSession: legacy.options.readPresentationSession ?? (id => legacy.controller.read(id)), readAuthors,
      ...(legacy.options.compiler ? { compiler: legacy.options.compiler } : {}) }),
  });
}

/** Every file under root with its length and sha256 (the byte-for-byte comparison of a data root). */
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

/** The lines of app-data/lightweight/legacy/overlay.jsonl (none when the file does not exist). */
export async function overlayLines(appData: string): Promise<Array<{ action: string; sessionIds: string[]; title?: string; authors?: unknown[] }>> {
  const text = await fs.readFile(path.join(appData, "lightweight", "legacy", "overlay.jsonl"), "utf8").catch(() => "");
  return text.split("\n").filter(line => line.trim()).map(line => JSON.parse(line));
}
