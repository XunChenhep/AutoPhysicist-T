import type { ErrorRequestHandler } from "express";

import { OrphanedWorkflowGenerationRunError } from "../services/orchestrator.js";
import type { ResearchSession } from "../types.js";

export function createWorkflowGenerationRunConflictHandler(
  prepareSessionResponse: (session: ResearchSession) => ResearchSession,
): ErrorRequestHandler {
  return (error, _request, response, next) => {
    if (!(error instanceof OrphanedWorkflowGenerationRunError)) {
      next(error);
      return;
    }

    response.status(409).json({
      code: error.code,
      error: error.message,
      runId: error.runId,
      session: prepareSessionResponse(error.session),
    });
  };
}
