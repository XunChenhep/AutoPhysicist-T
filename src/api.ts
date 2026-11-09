import type {
  AppSettings,
  AuthorProfile,
  BootstrapResponse,
  ModelCatalogEntry,
  ModelConfig,
  ResearchSession,
  RuntimeInfo,
  SessionSummary,
} from "./types";
import { withReleaseIdentity } from "./releaseRequest";

let workspaceTransport: (url: string, init?: RequestInit) => Promise<Response> = (url, init) => globalThis.fetch(url, init);
/** The desktop entry installs its v4-only adapter before any component can hydrate. */
export function configureWorkspaceTransport(transport: typeof workspaceTransport): void { workspaceTransport = transport; }
const fetch = (url: string, init?: RequestInit) => workspaceTransport(url, withReleaseIdentity(init));

export class ApiRequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "ApiRequestError";
  }
}

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const text = await response.text();
    throw new ApiRequestError(response.status, text || `Request failed with ${response.status}`);
  }
  return (await response.json()) as T;
}

export async function fetchBootstrap(signal?: AbortSignal): Promise<BootstrapResponse> {
  return readJson<BootstrapResponse>(await fetch("/api/bootstrap", { signal }));
}

export async function fetchRuntime(refresh = false): Promise<RuntimeInfo> {
  const suffix = refresh ? "?refresh=1" : "";
  return readJson<RuntimeInfo>(await fetch(`/api/runtime${suffix}`));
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

export async function fetchSession(id: string, signal?: AbortSignal): Promise<ResearchSession> {
  return readJson<ResearchSession>(await fetch(`/api/sessions/${id}`, { signal }));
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

export async function resumeSessionAutoResearch(
  sessionId: string,
  signal?: AbortSignal,
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/auto-research/resume`, {
      method: "POST",
      signal,
    }),
  );
}

export async function updateSessionExternalDataAcquisition(
  sessionId: string,
  externalDataAcquisitionEnabled: boolean,
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/external-data-acquisition`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ externalDataAcquisitionEnabled }),
    }),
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

export async function extendWorkflowGenerationRun(
  sessionId: string,
  additionalSeconds: number,
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/generation-run/extend`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ additionalSeconds }),
    }),
  );
}

export async function extendWorkflowPaperRun(
  sessionId: string,
  additionalSeconds: number,
): Promise<ResearchSession> {
  return readJson<ResearchSession>(
    await fetch(`/api/sessions/${sessionId}/workflow/paper-run/extend`, {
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

export async function refreshSessions(signal?: AbortSignal): Promise<SessionSummary[]> {
  return readJson<SessionSummary[]>(await fetch("/api/sessions", { signal }));
}
