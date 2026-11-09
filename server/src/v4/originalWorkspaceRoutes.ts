import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { V4OriginalWorkspaceRuntime } from "./originalWorkspaceRuntime.js";
import { requireV4ProjectId } from "./workspaceProjects.js";
import { V4CommandConflictError } from "./controller.js";
import { V4StoreConflictError } from "./sessionStore.js";
import { V4ExecutionConflictError, V4ExecutionInputError } from "./programPackage.js";
import type { createConfigurableExecutionBridge } from "./configurableExecutionBridge.js";

const handle = (run: (request: Request, response: Response) => Promise<void>) => (request: Request, response: Response, next: NextFunction) => { void run(request, response).catch(next); };
const body = (request: Request) => {
  if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) throw new TypeError("An explicit JSON object is required.");
  return request.body as Record<string, unknown>;
};
/** This router never forwards to the legacy scientific engine. */
export function createOriginalWorkspaceRouter(runtime: V4OriginalWorkspaceRuntime, options: { execution?: ReturnType<typeof createConfigurableExecutionBridge> } = {}): Router {
  const router = Router();
  router.use((_request, response, next) => { response.setHeader("Cache-Control", "no-store"); next(); });
  router.param("id", (_request, response, next, value: string) => { try { requireV4ProjectId(value); next(); } catch { response.status(400).json({ error: "Invalid v4 project identity." }); } });
  router.get("/", handle(async (_request, response) => { response.json(await runtime.list()); }));
  router.post("/", handle(async (request, response) => { if (Object.keys(body(request)).length) throw new TypeError("New project creation accepts no copied scientific state."); response.status(201).json(await runtime.create()); }));
  router.get("/:id", handle(async (request, response) => { response.json(await runtime.read(String(request.params.id))); }));
  router.post("/:id/linked-continuation", handle(async (request, response) => { response.status(201).json(await runtime.createLinkedContinuation(String(request.params.id), body(request))); }));
  router.post("/:id/fork", handle(async (request, response) => { response.status(201).json(await runtime.createForkedCheckpoint(String(request.params.id), body(request))); }));
  router.post("/:id/supplement-history", handle(async (request, response) => { response.json(await runtime.admitSupplementHistory(String(request.params.id), body(request))); }));
  router.post("/:id/parent-primary-reuse", handle(async (request, response) => { response.json(await runtime.admitParentPrimaryReuse(String(request.params.id), body(request))); }));
  router.post("/:id/retrieval-grants", handle(async (request, response) => { response.json(await runtime.grantRetrievalOperations(String(request.params.id), body(request))); }));
  router.patch("/:id", handle(async (request, response) => { response.json(await runtime.edit(String(request.params.id), body(request))); }));
  router.post("/:id/action", handle(async (request, response) => { response.json(await runtime.action(String(request.params.id), body(request))); }));
  router.post("/:id/search", handle(async (request, response) => { response.json(await runtime.search(String(request.params.id), body(request))); }));
  router.post("/:id/requests/:attemptId/extend", handle(async (request, response) => {
    response.json(await runtime.extendRequest(String(request.params.id), String(request.params.attemptId), body(request)));
  }));
  router.post("/:id/executions/:runId/extend", handle(async (request, response) => {
    response.json(await runtime.extendExecution(String(request.params.id), String(request.params.runId), body(request)));
  }));
  router.get("/:id/execution-config", handle(async (request, response) => {
    if (!options.execution) { response.status(409).json({ error: "Execution configuration is unavailable in this test runtime." }); return; }
    response.json(await options.execution.configuration(String(request.params.id)));
  }));
  router.post("/:id/execution-config", handle(async (request, response) => {
    if (!options.execution) { response.status(409).json({ error: "Execution configuration is unavailable in this test runtime." }); return; }
    const input = body(request), id = String(request.params.id), execution = options.execution;
    response.json(await runtime.atIdleCheckpoint(id, input.expectedRevision, () => execution.configure(id, input as unknown as Parameters<typeof execution.configure>[1])));
  }));
  router.post("/:id/files", handle(async (request, response) => { response.json(await runtime.file(String(request.params.id), body(request))); }));
  router.delete("/:id/files/:fileId", handle(async (request, response) => { response.json(await runtime.file(String(request.params.id), body(request), String(request.params.fileId))); }));
  router.get("/:id/files/:fileId", handle(async (request, response) => {
    const project = await runtime.options.projects.read(String(request.params.id));
    const file = project?.sourceFiles.find(item => item.id === request.params.fileId);
    if (!project || !file) { response.status(404).json({ error: "Draft source not found." }); return; }
    const source = await runtime.options.projects.source(project);
    const original = source.files.find(item => item.fileName === file.fileName);
    if (!original) throw new Error("Draft source bytes do not match their stored reference.");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Disposition", `attachment; filename="source-original.bin"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
    response.type(file.mediaType).send(Buffer.from(original.contentBase64, "base64"));
  }));
  router.get("/:id/provider-receipts/:attemptId", handle(async (request, response) => {
    const receipt = await runtime.options.driver.readReceipt(String(request.params.id), String(request.params.attemptId));
    if (!receipt) { response.status(404).json({ error: "No provider receipt at this exact attempt." }); return; }
    response.setHeader("Content-Disposition", 'attachment; filename="provider-receipt.json"'); response.json(receipt);
  }));
  router.get("/:id/retrieval-receipts/:claimId", handle(async (request, response) => {
    // Read only the hash-verified blob owned by this exact project claim; no caller path or URL is used.
    const id = String(request.params.id), project = await runtime.options.projects.read(id);
    const claim = project?.retrievalClaims?.find(item => item.id === request.params.claimId);
    if (!claim || claim.state !== "recorded" || !claim.receipt) { response.status(404).json({ error: "No recorded retrieval at this exact project claim." }); return; }
    const bytes = await runtime.options.projects.blobs.read(id, claim.receipt);
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Disposition", 'attachment; filename="retrieval-receipt.json"');
    response.type("application/json").send(bytes);
  }));
  router.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    void _next;
    const status = error instanceof V4StoreConflictError || error instanceof V4CommandConflictError || error instanceof V4ExecutionConflictError ? 409
      : error instanceof TypeError || error instanceof V4ExecutionInputError ? 400 : 422;
    response.status(status).json({ error: error instanceof Error ? error.message : "Workspace operation failed; no legacy fallback was called." });
  });
  return router;
}
