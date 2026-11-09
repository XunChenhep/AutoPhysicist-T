import { Router, type NextFunction, type Request, type Response } from "express";
import type { V4Controller } from "./controller.js";
import { defaultWorkspaceMetadata, V4WorkspaceMetadataNotFoundError, type V4WorkspaceMetadataStore } from "./workspaceMetadata.js";
import { requireSafeSessionId } from "../services/sessionIdentity.js";
import type { V4WorkspaceAuthorDefaults } from "./workspaceAuthorDefaults.js";

const handle = (run: (request: Request, response: Response) => Promise<void>) =>
  (request: Request, response: Response, next: NextFunction) => { void run(request, response).catch(next); };

/** Display-only metadata is explicitly separate from every scientific session route and authority. */
export function createWorkspaceMetadataRouter(controller: V4Controller, store: V4WorkspaceMetadataStore, authorDefaults?: V4WorkspaceAuthorDefaults): Router {
  const router = Router();
  router.param("id", (_request, response, next, value: string) => {
    try {
      if (!/^v4-[A-Za-z0-9]/.test(requireSafeSessionId(value))) throw new Error();
      next();
    } catch { response.status(400).json({ error: "A safe v4-prefixed session id is required." }); }
  });
  router.use("/workspace", (_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });
  router.get("/workspace/metadata", handle(async (_request, response) => { response.json(await store.read()); }));
  router.get("/workspace/metadata/:id", handle(async (request, response) => {
    const id = String(request.params.id);
    if (!await controller.read(id)) throw new V4WorkspaceMetadataNotFoundError("V4 session not found.");
    const snapshot = await store.read();
    response.json({ schemaVersion: snapshot.schemaVersion, revision: snapshot.revision,
      item: snapshot.items.find(item => item.sessionId === id) ?? defaultWorkspaceMetadata(id) });
  }));
  router.patch("/workspace/metadata/:id", handle(async (request, response) => {
    const id = String(request.params.id);
    const saved = await store.edit(id, request.body, target => controller.read(target));
    // Explicit Save Authors only; activation, title edits and archive/restore must not reset defaults.
    if (Object.hasOwn(request.body, "authors")) await authorDefaults?.save(saved.items.find(item => item.sessionId === id)!.authors);
    response.json(saved);
  }));
  router.post("/workspace/archive", handle(async (request, response) => {
    response.json(await store.archive(request.body, id => controller.read(id)));
  }));
  return router;
}
