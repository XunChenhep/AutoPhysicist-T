import type {
  AppSettings,
  AuthorProfile,
  BootstrapResponse,
  EarlyFlowRunResult,
  ModelCatalogEntry,
  ModelConfig,
  ResearchSession,
  RuntimeInfo,
  SessionSummary,
} from "./types";

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || `Request failed with ${response.status}`);
  }
  return (await response.json()) as T;
}

export async function fetchBootstrap(): Promise<BootstrapResponse> {
  return readJson<BootstrapResponse>(await fetch("/api/bootstrap"));
}

export async function fetchRuntime(refresh = false): Promise<RuntimeInfo> {
  const suffix = refresh ? "?refresh=1" : "";
  return readJson<RuntimeInfo>(await fetch(`/api/runtime${suffix}`));
}

export async function runEarlySkeletonFlow(file: File): Promise<EarlyFlowRunResult> {
  const formData = new FormData();
  formData.append("file", file);

  return readJson<EarlyFlowRunResult>(
    await fetch("/api/early-flow/run", {
      method: "POST",
      body: formData,
    }),
  );
}

export async function createSession(title?: string, chairAiModelId?: string): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch("/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, chairAiModelId })
    })
  );
}

export async function fetchSession(id: string): Promise<ResearchSession> {
  return readJson<ResearchSession>(await fetch(`/api/sessions/${id}`));
}

export async function updateSessionTitle(sessionId: string, title: string): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title })
    })
  );
}

export async function updateSessionAuthors(sessionId: string, authors: AuthorProfile[]): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/authors`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ authors })
    })
  );
}

export async function updateSessionAutoResearch(
  sessionId: string,
  autoResearchEnabled: boolean,
  signal?: AbortSignal,
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/auto-research`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ autoResearchEnabled }),
      signal,
    })
  );
}

export async function deleteSession(sessionId: string): Promise<{ ok: true }> {
  return readJson<{ ok: true }>(
    await fetch(`/api/sessions/${sessionId}`, {
      method: "DELETE"
    })
  );
}

export async function deleteAllSessions(): Promise<{ ok: true; deleted: number; session?: ResearchSession }> {
  return readJson<{ ok: true; deleted: number; session?: ResearchSession }>(
    await fetch("/api/sessions", {
      method: "DELETE",
    }),
  );
}

export async function sendMessage(
  sessionId: string,
  payload: { content: string; modelId: string; requestId?: string; timeoutSeconds?: number },
  signal?: AbortSignal,
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    })
  );
}

export async function uploadSourceDocument(sessionId: string, file: File): Promise<ResearchSession> {
  const formData = new FormData();
  formData.append("file", file);

  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/documents`, {
      method: "POST",
      body: formData
    })
  );
}

export async function deleteSourceDocument(sessionId: string, documentId: string): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/documents/${documentId}`, {
      method: "DELETE"
    })
  );
}

export async function runIsolatedCoding(
  sessionId: string,
  payload: { content: string; modelIds: string[]; chairAiModelId?: string; requestId?: string; timeoutSeconds?: number },
  signal?: AbortSignal,
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/isolated-coding`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    })
  );
}

export async function advanceResearchWorkflow(
  sessionId: string,
  payload: { content: string; modelIds: string[]; chairAiModelId?: string; requestId?: string; timeoutSeconds?: number },
  signal?: AbortSignal,
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    })
  );
}

export async function extendActiveRequest(
  requestId: string,
  additionalSeconds: number,
): Promise<{ requestId: string; timeoutSeconds: number; remainingSeconds: number }> {
  return readJson<{ requestId: string; timeoutSeconds: number; remainingSeconds: number }>(
    await fetch(`/api/requests/${requestId}/extend`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ additionalSeconds }),
    }),
  );
}

export async function stopActiveRequest(requestId: string): Promise<{ requestId: string; stopped: boolean }> {
  return readJson<{ requestId: string; stopped: boolean }>(
    await fetch(`/api/requests/${requestId}/stop`, {
      method: "POST",
    }),
  );
}

export async function extendWorkflowProgramRun(
  sessionId: string,
  additionalSeconds: number,
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/program-run/extend`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ additionalSeconds }),
    }),
  );
}

export async function stopWorkflowProgramRun(sessionId: string): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/program-run/stop`, {
      method: "POST",
    }),
  );
}

export async function stopWorkflowPaperRun(sessionId: string): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/paper-run/stop`, {
      method: "POST",
    }),
  );
}

export async function stopWorkflowGenerationRun(sessionId: string): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/generation-run/stop`, {
      method: "POST",
    }),
  );
}

export async function setWorkflowUserScoringPreference(
  sessionId: string,
  payload: { participate: boolean; chairAiModelId?: string }
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/user-scoring`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

export async function setWorkflowPlanFeedbackPreference(
  sessionId: string,
  payload: { participate: boolean; chairAiModelId?: string }
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/plan-feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

export async function submitWorkflowUserScores(
  sessionId: string,
  payload: {
    chairAiModelId?: string;
    scores: Array<{ ideaId: string; novelty: number; feasibility: number; researchValue: number }>;
  }
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/user-scores`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

export async function selectWorkflowIdea(
  sessionId: string,
  payload: { ideaId: string; modelIds: string[]; chairAiModelId?: string }
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/select-idea`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

export async function selectWorkflowPlan(
  sessionId: string,
  payload: { planId: string; modelIds: string[]; chairAiModelId?: string }
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/select-plan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

export async function setWorkflowDerivationFeedbackPreference(
  sessionId: string,
  payload: { participate: boolean; modelIds: string[]; chairAiModelId?: string }
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/derivation-feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

export async function setWorkflowProgramFeedbackPreference(
  sessionId: string,
  payload: { participate: boolean; chairAiModelId?: string }
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/program-feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

export async function setWorkflowProgramScoringPreference(
  sessionId: string,
  payload: { participate: boolean; modelIds: string[]; chairAiModelId?: string }
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/program-scoring`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

export async function submitWorkflowProgramScores(
  sessionId: string,
  payload: {
    modelIds: string[];
    chairAiModelId?: string;
    scores: Array<{ programId: string; correctness: number; reproducibility: number; researchValue: number }>;
  }
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/program-scores`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

export async function setWorkflowPaperFeedbackPreference(
  sessionId: string,
  payload: { participate: boolean; chairAiModelId?: string }
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/paper-feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

export async function setWorkflowPaperScoringPreference(
  sessionId: string,
  payload: { participate: boolean; chairAiModelId?: string }
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/paper-scoring`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

export async function submitWorkflowPaperScores(
  sessionId: string,
  payload: {
    chairAiModelId?: string;
    scores: Array<{ paperId: string; clarity: number; completeness: number; publishability: number }>;
  }
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/paper-scores`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

export async function workflowControl(
  sessionId: string,
  payload: { action: "pause_auto" | "resume_auto" | "retry_stage" | "regenerate_top3"; modelIds?: string[]; chairAiModelId?: string }
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/control`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

export async function updateWorkspace(settings: AppSettings): Promise<AppSettings> {
  return readJson<AppSettings>(
    await fetch("/api/settings/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings)
    })
  );
}

export async function saveModels(models: ModelConfig[]): Promise<ModelConfig[]> {
  return readJson<ModelConfig[]>(
    await fetch("/api/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ models })
    })
  );
}

export async function fetchApiModels(payload: {
  provider?: ModelConfig["provider"];
  baseUrl: string;
  apiKey?: string;
  apiKeyEnv?: string;
  existingModelId?: string;
  allowStoredApiKey?: boolean;
}): Promise<ModelCatalogEntry[]> {
  const response = await fetch("/api/models/fetch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  return readJson<ModelCatalogEntry[]>(response);
}

export async function scanLocalModels(payload: { baseUrl: string }): Promise<ModelCatalogEntry[]> {
  const response = await fetch("/api/models/scan-local", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  return readJson<ModelCatalogEntry[]>(response);
}

export async function approveProposal(
  sessionId: string,
  proposalId: string
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/pending-writes/${proposalId}/approve`, {
      method: "POST"
    })
  );
}

export async function rejectProposal(
  sessionId: string,
  proposalId: string
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/pending-writes/${proposalId}/reject`, {
      method: "POST"
    })
  );
}

export async function approveCommandProposal(
  sessionId: string,
  proposalId: string
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/pending-commands/${proposalId}/approve`, {
      method: "POST"
    })
  );
}

export async function rejectCommandProposal(
  sessionId: string,
  proposalId: string
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/pending-commands/${proposalId}/reject`, {
      method: "POST"
    })
  );
}

export async function refreshSessions(): Promise<SessionSummary[]> {
  return readJson<SessionSummary[]>(await fetch("/api/sessions"));
}
