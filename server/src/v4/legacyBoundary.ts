import type { NextFunction, Request, Response } from "express";

export class V4LegacyBoundaryError extends Error {
  constructor() {
    super("V4 sessions must use the independent /api/v4 controller; legacy workflow access is refused.");
    this.name = "V4LegacyBoundaryError";
  }
}

export function assertLegacySessionId(id: unknown): void {
  if (typeof id === "string" && /^v4-/i.test(id)) throw new V4LegacyBoundaryError();
}

export function assertLegacySessionRecord(value: unknown): void {
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  assertLegacySessionId(record.id);
  if ((typeof record.engine === "string" && /^v4-/i.test(record.engine)) ||
      (typeof record.schemaVersion === "string" && /^autophysicist-v4-session-/i.test(record.schemaVersion))) {
    throw new V4LegacyBoundaryError();
  }
}

export function rejectV4LegacySessionRequest(request: Request, response: Response, next: NextFunction): void {
  try {
    assertLegacySessionId(Array.isArray(request.params.id) ? request.params.id[0] : request.params.id);
    next();
  } catch (error) {
    if (!(error instanceof V4LegacyBoundaryError)) { next(error); return; }
    response.status(409).json({ error: error.message, code: "V4_LEGACY_ROUTE_FORBIDDEN" });
  }
}
