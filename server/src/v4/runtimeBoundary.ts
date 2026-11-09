import type { NextFunction, Request, Response } from "express";

const SHARED_API_METHODS: Readonly<Record<string, readonly string[]>> = {
  "/health": ["GET", "HEAD"],
  "/runtime": ["GET", "HEAD"],
  "/models": ["GET", "HEAD", "POST"],
  "/models/fetch": ["POST"],
  "/models/scan-local": ["POST"],
  "/settings/workspace": ["POST"],
};

/** Mounted at /api before parsers or handlers: v3 scientific routes are not a v4 escape hatch. */
export function enforceV4RuntimeApiSurface(request: Request, response: Response, next: NextFunction): void {
  const pathname = request.path;
  if (/^\/v4(?:\/|$)/.test(pathname) || SHARED_API_METHODS[pathname]?.includes(request.method)) {
    next();
    return;
  }
  response.setHeader("Cache-Control", "no-store");
  response.status(410).json({
    code: "V4_LEGACY_API_DISABLED",
    error: "This v4 application only runs the forward /api/v4 workflow. Legacy scientific routes, upstream reruns, and back-jump controls have been retired. No research operation was performed.",
  });
}
