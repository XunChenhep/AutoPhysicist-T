// Read-only guard for legacy tasks (implementation plan M5 item 6(a); charter 1.1, 11). Registered in
// server/src/index.ts right after the write-release guard and before the JSON parsers and the legacy
// routers while the lightweight flow is switched on (it never reads a body, so a refused write is not
// parsed first and a malformed or oversized body is refused as read-only too, never as a 500); nothing
// in server/src/v4 changes. Every write request of the legacy API under /api/v4 is answered 409 through
// the check registry (legacy-task-read-only, a history-compatibility check), except the three writes
// that are redirected to app-data/lightweight/legacy by the wrappers injected into the legacy router
// (rename and author edits, archive and restore, and "generate PDF"). Reads (GET, HEAD) and request
// package export pass unchanged. The table below is enumerated from the legacy route tables
// (originalWorkspaceRoutes.ts, routes.ts, manualResearchRoutes.ts, workspaceMetadataRoutes.ts); a
// write the table does not list is refused as well, so a legacy write route added later cannot slip
// through. routes.legacyGuard.test.ts walks the actual routers and checks both directions.
import type { NextFunction, Request, Response } from "express";
import { rejectUnloggedOperation } from "../checkRegistry.js";

export type LegacyWriteHandling = "read_only_409" | "overlay_metadata" | "overlay_presentation";
export interface LegacyWriteRoute {
  method: "POST" | "PUT" | "PATCH" | "DELETE"; path: string; source: string; handling: LegacyWriteHandling;
  /** A route that serves legacy drafts (projects without a session): the refusal names what a draft allows. */
  draft?: true;
}

/** Paths are relative to /api/v4, in express syntax. */
export const LEGACY_WRITE_ROUTES: readonly LegacyWriteRoute[] = Object.freeze([
  // server/src/v4/originalWorkspaceRoutes.ts, mounted at /api/v4/workspace/projects
  { method: "POST", path: "/workspace/projects", source: "originalWorkspaceRoutes.ts: draft creation", handling: "read_only_409", draft: true },
  { method: "POST", path: "/workspace/projects/:id/linked-continuation", source: "originalWorkspaceRoutes.ts: linked continuation", handling: "read_only_409" },
  { method: "POST", path: "/workspace/projects/:id/fork", source: "originalWorkspaceRoutes.ts: forked checkpoint", handling: "read_only_409" },
  { method: "POST", path: "/workspace/projects/:id/supplement-history", source: "originalWorkspaceRoutes.ts: supplement history", handling: "read_only_409" },
  { method: "POST", path: "/workspace/projects/:id/parent-primary-reuse", source: "originalWorkspaceRoutes.ts: parent primary reuse", handling: "read_only_409" },
  { method: "POST", path: "/workspace/projects/:id/retrieval-grants", source: "originalWorkspaceRoutes.ts: retrieval grants", handling: "read_only_409" },
  { method: "PATCH", path: "/workspace/projects/:id", source: "originalWorkspaceRoutes.ts: draft edit (title, archive; a project with a session uses the workspace metadata routes)", handling: "read_only_409", draft: true },
  { method: "POST", path: "/workspace/projects/:id/action", source: "originalWorkspaceRoutes.ts: workspace action (turn, Auto, resume, pause and stop, which write the session log)", handling: "read_only_409" },
  { method: "POST", path: "/workspace/projects/:id/search", source: "originalWorkspaceRoutes.ts: search", handling: "read_only_409" },
  { method: "POST", path: "/workspace/projects/:id/requests/:attemptId/extend", source: "originalWorkspaceRoutes.ts: request extension", handling: "read_only_409" },
  { method: "POST", path: "/workspace/projects/:id/executions/:runId/extend", source: "originalWorkspaceRoutes.ts: execution extension", handling: "read_only_409" },
  { method: "POST", path: "/workspace/projects/:id/execution-config", source: "originalWorkspaceRoutes.ts: execution configuration", handling: "read_only_409" },
  { method: "POST", path: "/workspace/projects/:id/files", source: "originalWorkspaceRoutes.ts: source upload", handling: "read_only_409" },
  { method: "DELETE", path: "/workspace/projects/:id/files/:fileId", source: "originalWorkspaceRoutes.ts: source removal", handling: "read_only_409" },
  // server/src/v4/manualResearchRoutes.ts (through createV4Router, mounted at /api/v4)
  { method: "POST", path: "/manual-research/sessions", source: "manualResearchRoutes.ts: session creation", handling: "read_only_409" },
  { method: "POST", path: "/sessions/:id/evidence", source: "manualResearchRoutes.ts: evidence upload", handling: "read_only_409" },
  { method: "POST", path: "/sessions/:id/execution/:action", source: "manualResearchRoutes.ts: execution prepare, run, admit, extend, cancel or recover", handling: "read_only_409" },
  // server/src/v4/workspaceMetadataRoutes.ts: redirected to app-data/lightweight/legacy/overlay.jsonl
  { method: "PATCH", path: "/workspace/metadata/:id", source: "workspaceMetadataRoutes.ts: rename and author edit", handling: "overlay_metadata" },
  { method: "POST", path: "/workspace/archive", source: "workspaceMetadataRoutes.ts: archive and restore", handling: "overlay_metadata" },
  // server/src/v4/routes.ts
  { method: "POST", path: "/sessions", source: "routes.ts: simulation session creation", handling: "read_only_409" },
  { method: "POST", path: "/source-lab/sessions", source: "routes.ts: source lab session creation", handling: "read_only_409" },
  { method: "POST", path: "/source-validation/sessions", source: "routes.ts: source validation session creation", handling: "read_only_409" },
  { method: "POST", path: "/sessions/:id/capacity-policy", source: "routes.ts: capacity policy adoption", handling: "read_only_409" },
  { method: "POST", path: "/sessions/:id/context-admission-policy", source: "routes.ts: context admission policy adoption", handling: "read_only_409" },
  { method: "POST", path: "/sessions/:id/provider-input-admission-policy", source: "routes.ts: provider input admission policy adoption", handling: "read_only_409" },
  { method: "POST", path: "/sessions/:id/program-amendment-policy", source: "routes.ts: program amendment policy adoption", handling: "read_only_409" },
  { method: "POST", path: "/sessions/:id/data-derivation-assessment-policy", source: "routes.ts: data and derivation assessment policy adoption", handling: "read_only_409" },
  { method: "POST", path: "/sessions/:id/unaccepted-stage-recovery", source: "routes.ts: unaccepted stage recovery", handling: "read_only_409" },
  { method: "POST", path: "/sessions/:id/maintenance-stage-recovery", source: "routes.ts: maintenance stage recovery", handling: "read_only_409" },
  { method: "POST", path: "/sessions/:id/manual-response", source: "routes.ts: manual response", handling: "read_only_409" },
  { method: "POST", path: "/sessions/:id/commands", source: "routes.ts: commands (continue, recover, pause and stop, which write the session log)", handling: "read_only_409" },
  { method: "POST", path: "/sessions/:id/presentations/:stageId", source: "routes.ts: generate PDF, redirected to app-data/lightweight/legacy/presentations", handling: "overlay_presentation" },
]);

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** The plan's message for the interface (Chinese in the plan; the registry's promptText says the same in English). */
export const LEGACY_READ_ONLY_MESSAGE = "旧任务只读，可从阶段边界建立关联运行";
/** What a legacy task with a session still allows while the flag is on. */
export const LEGACY_ACCEPTABLE = "reads, exports and request-package export of legacy tasks; for a legacy task with a session, rename, archive and PDF generation (kept under app-data/lightweight/legacy); a linked run created from a stage boundary for further research";
/** What a legacy draft (a project without a session) allows while the flag is on: nothing but being listed. */
export const LEGACY_DRAFT_ACCEPTABLE = "a legacy draft (a project without a session) is only listed while the lightweight flow is on: it cannot be created, edited, renamed, archived or started; create a lightweight task instead";

/** Express route syntax to a matcher; express matches case-insensitively and allows a trailing slash. */
export function routeMatcher(pattern: string): RegExp {
  const body = pattern.split("/").map(part => part.startsWith(":") ? "[^/]+" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("/");
  return new RegExp(`^${body}/?$`, "i");
}

const MATCHERS = LEGACY_WRITE_ROUTES.map(route => ({ route, pattern: routeMatcher(route.path) }));

export function legacyWriteRoute(method: string, relativePath: string): LegacyWriteRoute | null {
  return MATCHERS.find(item => item.route.method === method.toUpperCase() && item.pattern.test(relativePath))?.route ?? null;
}

/** The guard, mounted at /api/v4 (after the write-release guard, before the JSON parsers, the lightweight router and the legacy routers). */
export function createLegacyReadOnlyGuard() {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (READ_METHODS.has(request.method.toUpperCase()) || /^\/lightweight(?:\/|$)/i.test(request.path)) { next(); return; }
    const route = legacyWriteRoute(request.method, request.path);
    if (route && route.handling !== "read_only_409") { next(); return; }
    const rejection = rejectUnloggedOperation("legacy-task-read-only", "user", {
      location: `${request.method.toUpperCase()} /api/v4${request.path}`,
      value: route ? `a write to a legacy task (${route.source})` : "a write request to the legacy v4 API",
      acceptable: route?.draft ? LEGACY_DRAFT_ACCEPTABLE : LEGACY_ACCEPTABLE,
    });
    response.setHeader("Cache-Control", "no-store");
    response.status(rejection.httpStatus).json({ error: LEGACY_READ_ONLY_MESSAGE, code: "legacy_task_read_only", message: rejection.message, rejection });
  };
}
