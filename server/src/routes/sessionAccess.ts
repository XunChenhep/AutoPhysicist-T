import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { requireSafeSessionId } from "../services/sessionIdentity.js";
import type { ResearchSession } from "../types.js";

export interface SessionAccessDependencies {
  getSession(sessionId: string): Promise<ResearchSession | null>;
  resumeAutoResearch(sessionId: string): Promise<ResearchSession | null>;
  prepareSessionResponse(session: ResearchSession): ResearchSession;
}

function routeParam(value: string | string[]): string {
  return Array.isArray(value) ? value[0] ?? "" : value;
}

function asyncHandler(
  handler: (request: Request, response: Response) => Promise<void>,
): (request: Request, response: Response, next: NextFunction) => void {
  return (request, response, next) => {
    void handler(request, response).catch(next);
  };
}

function sendSessionNotFound(response: Response, sessionId: string): void {
  response.status(404).json({ error: "Session not found", sessionId });
}

export function enforceSafeSessionId(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  try {
    requireSafeSessionId(routeParam(request.params.id));
    next();
  } catch {
    response.status(400).json({ error: "Invalid session id." });
  }
}

export function createSessionAccessRouter(dependencies: SessionAccessDependencies): Router {
  const router = Router();

  router.use("/:id", enforceSafeSessionId);

  // Session reads are deliberately passive. They may derive a fresh in-memory projection from
  // immutable artifacts, but must not persist recovered workflow state, reconcile active runtime,
  // or schedule Auto Research. Those mutations belong to explicit command endpoints so opening
  // the UI cannot restart or rewrite an old project.
  router.get("/:id", asyncHandler(async (request, response) => {
    const sessionId = routeParam(request.params.id);
    const session = await dependencies.getSession(sessionId);
    if (!session) {
      sendSessionNotFound(response, sessionId);
      return;
    }

    response.json(dependencies.prepareSessionResponse(session));
  }));

  router.post("/:id/auto-research/resume", asyncHandler(async (request, response) => {
    const sessionId = routeParam(request.params.id);
    const session = await dependencies.resumeAutoResearch(sessionId);
    if (!session) {
      sendSessionNotFound(response, sessionId);
      return;
    }

    response.json(dependencies.prepareSessionResponse(session));
  }));

  return router;
}
