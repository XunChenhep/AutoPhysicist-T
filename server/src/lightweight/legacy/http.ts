// Mounted explicitly by index.ts beneath the lightweight namespace; no old controller is involved.
import { Router, type NextFunction, type Request, type Response } from "express";
import { LegacyBridge, LegacyBridgeError } from "./bridge.js";

type Handler = (request: Request) => Promise<unknown>;
const route = (work: Handler, status = 200) => (request: Request, response: Response, next: NextFunction) => {
  void work(request).then(value => { response.status(status).json(value); }).catch(next);
};
const key = (request: Request) => String(request.params.rootKey), id = (request: Request) => String(request.params.id);

/** Only GETs and creation of a NEW lightweight task are exposed. No historical mutation routes exist. */
export function createLegacyRouter(bridge: LegacyBridge): Router {
  const router = Router();
  router.use((_request, response, next) => { response.setHeader("Cache-Control", "no-store"); next(); });
  router.get("/roots", route(() => bridge.roots()));
  router.get("/:rootKey/tasks/:id/revisions/:revision", route(request => bridge.read(key(request), id(request), request.params.revision)));
  router.get("/:rootKey/tasks/:id/linked-runs/preview", route(request => bridge.preview(key(request), id(request), request.query.revision, request.query.boundary)));
  router.post("/:rootKey/tasks/:id/linked-runs", route(request => bridge.create(key(request), id(request), request.body), 201));
  router.get("/:rootKey/tasks/:id", route(request => bridge.read(key(request), id(request))));
  router.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
    if (!(error instanceof LegacyBridgeError)) { next(error); return; }
    response.status(error.status).json({ error: error.message, cause: error.kind, storageReadOnly: true, created: Boolean(error.createdTaskId),
      ...(error.createdTaskId ? { taskId: error.createdTaskId } : {}) });
  });
  return router;
}
