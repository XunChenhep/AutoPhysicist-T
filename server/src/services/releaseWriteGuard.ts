import type { RequestHandler } from "express";

/** Compatibility boundary, not authentication. Explicit non-browser local clients may omit the header. */
export function createReleaseWriteGuard(fingerprint: string): RequestHandler {
  if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error("A baked release identity is required before accepting browser mutations.");
  return (request, response, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) { next(); return; }
    const release = request.get("X-AutoPhysicist-Release");
    if ((request.get("Origin") || release) && release !== fingerprint) {
      // A correctly restarted pair can still receive writes from an already-open
      // old tab. Refresh that tab first; rebuilding a healthy pair cannot update
      // JavaScript already loaded in the browser. Never retry or re-stamp it here.
      const reason = release ? "stale_client_release" : "missing_client_release";
      const detail = release ? "This page is using a different release." : "This page did not send its release identity.";
      response.status(409).json({
        error: `Frontend/backend release mismatch. ${detail} Save any unsent text, reload this page, then click the action again. Only if the mismatch persists after reloading, rebuild and restart with start_autophysicist. No mutation or provider request was admitted.`,
        code: "frontend_backend_release_mismatch",
        reason,
        expectedRelease: fingerprint,
        receivedRelease: release ?? null,
      }); return;
    }
    next();
  };
}
