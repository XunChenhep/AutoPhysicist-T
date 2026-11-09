import { Router, type NextFunction, type Request, type Response } from "express";
import { requireSafeSessionId } from "../services/sessionIdentity.js";
import type { V4Controller } from "./controller.js";
import { V4StoreIntegrityError } from "./sessionStore.js";
import { projectFinalDelivery } from "./workspaceViews.js";

const handle = (run: (request: Request, response: Response) => Promise<void>) =>
  (request: Request, response: Response, next: NextFunction) => { void run(request, response).catch(next); };

/** Workspace navigation and final delivery are pure reads, independent of author dispatch or terminal mutations. */
export function createWorkspaceRouter(controller: V4Controller): Router {
  const router = Router();
  // Router parameters are scoped to their own router, so do not rely on the parent's :id guard.
  router.param("id", (_request, response, next, value: string) => {
    try {
      if (!/^v4-[A-Za-z0-9]/.test(requireSafeSessionId(value))) throw new Error("Not a v4 session id.");
      next();
    } catch { response.status(400).json({ error: "A safe v4-prefixed session id is required." }); }
  });
  router.get("/sessions", handle(async (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    try { response.json(await controller.list()); }
    catch { throw new V4StoreIntegrityError("Workspace listing could not be verified; no state was changed."); }
  }));
  const delivery = (download: boolean) => handle(async (request, response) => {
    const session = await controller.read(String(request.params.id));
    if (!session) { response.status(404).json({ error: "V4 session not found." }); return; }
    const projected = projectFinalDelivery(session);
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (!download) { response.json(projected); return; }
    if (!projected.reportText) { response.status(409).json({ error: "This task has not closed; no final delivery has been inferred." }); return; }
    response.setHeader("Content-Disposition", 'attachment; filename="v4-final-delivery.txt"');
    response.type("text/plain").send(projected.reportText);
  });
  router.get("/sessions/:id/final-delivery", delivery(false));
  router.get("/sessions/:id/final-delivery.txt", delivery(true));
  return router;
}
