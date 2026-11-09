import type { V4BudgetLimits, V4Command, V4Session, V4ManualProviderConfig, V4ManualSubmission, V4SessionSummary, V4SessionList } from "../server/src/v4/types";
import type { V4FinalDelivery } from "../server/src/v4/workspaceViews";
import { fixedManualProvider } from "../shared/model-capacity.mjs";
import { withReleaseIdentity } from "./releaseRequest";
import { legacyDraftRoute, legacyReadOnlyRefusalHint } from "./lightweight/legacyRefusal";
import { legacyExportHref } from "./lightweight/legacyExports";
export type { V4FinalDelivery } from "../server/src/v4/workspaceViews";
export type V4WorkspaceSummary = V4SessionSummary;
export type V4WorkspaceListing = V4SessionList;

// Browser transport shape only; server decoding/validation never enters the browser dependency graph.
export interface V4LabSourceUpload {
  fileName: string;
  mediaType: "text/plain" | "application/x-tex";
  contentBase64: string;
  claimedIdentity?: { arxivId?: string; doi?: string; version?: string };
}

export type V4LabStatus = {
  mode: "simulation";
  stages: Array<{ id: string; label: string }>;
  scenarios: string[];
  limits: V4BudgetLimits;
  sourceLab?: { enabled: boolean; protocolId: string; scenarios: string[]; stageIds: string[]; presentationEnabled: boolean };
  sourceValidation?: { enabled: boolean; protocolId: string; stageIds: string[]; mediaTypes: string[];
    manualProvider: boolean; liveRetrieval: false; realProvider: false; seedByteLimit: number; responseByteLimit: number };
  manualResearch?: { enabled: boolean; protocolId: string; stageIds: string[]; limits: V4BudgetLimits;
    sourceLimits: { maxFiles: number; maxFileBytes: number; maxRawBytes: number; maxTextBytes: number; maxSeedBytes: number };
    responseByteLimit: number; execution: { enabled: boolean; approvalRequired: boolean; isolation: string } };
};

export interface V4LabPresentation {
  attemptId: string;
  stageId: string;
  rendererVersion?: string;
  presentationRecipeSha256?: string;
  authorSnapshotSha256?: string;
  authorSnapshot?: import("./types").AuthorProfile[];
  /** Read-only server projection against the currently saved presentation inputs. */
  isCurrentRecipe?: boolean;
  status: "pending" | "succeeded" | "failed";
  warnings: string[];
  error?: string | null;
  files?: Partial<Record<"json" | "tex" | "text" | "pdf" | "log", { name: string; sha256: string; byteLength: number }>>;
}

export interface V4LabPresentationFileLocation {
  sessionId: string; stageId: string; artifactId: string; authoritySha256: string;
  rendererVersion: string; attemptId: string; kind: "json" | "tex" | "text" | "pdf" | "log";
  absolutePath: string; sha256: string; byteLength: number;
}

/** Receipts are append-only; a late GET cannot turn a completed render back into pending. */
export function retainV4Presentations(current: V4LabPresentation[], incoming: V4LabPresentation[]): V4LabPresentation[] {
  const records = new Map(current.map(record => [record.attemptId, record]));
  for (const next of incoming) {
    const previous = records.get(next.attemptId);
    if (!previous || previous.status === "pending") records.set(next.attemptId, next);
    else if (typeof next.isCurrentRecipe === "boolean") records.set(next.attemptId, { ...previous, isCurrentRecipe: next.isCurrentRecipe });
  }
  return [...records.values()];
}

const sessionIdPattern = /^v4-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function v4SessionIdFromSearch(search: string): string | null {
  const id = new URLSearchParams(search).get("session");
  if (!id) return null;
  if (!sessionIdPattern.test(id)) throw new Error("Invalid v4 session ID. No session was read or created.");
  return id;
}

export function v4SessionHref(href: string, id: string): string {
  if (!sessionIdPattern.test(id)) throw new Error("Invalid v4 session ID.");
  const url = new URL(href);
  url.searchParams.set("v4ControlTest", "1");
  url.searchParams.set("session", id);
  return url.toString();
}

/** Pure projection fence: a late read/command must not replace newer or other-session state. */
export function retainV4Snapshot(current: V4Session | null, incoming: V4Session, expectedId: string): V4Session | null {
  if (incoming.id !== expectedId || incoming.engine !== "v4-forward" || incoming.mode !== "simulation"
    || incoming.schemaVersion !== "autophysicist-v4-session-v1" || !Number.isSafeInteger(incoming.revision) || incoming.revision < 0) return current;
  if (current?.id === expectedId && (incoming.revision <= current.revision || (current.terminal && !incoming.terminal))) return current;
  return incoming;
}

export function createV4LabClient(fetcher: typeof fetch = fetch) {
  async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
    const response = await fetcher(url, withReleaseIdentity({ cache: "no-store", ...init }));
    const body: unknown = await response.json();
    if (!response.ok) {
      // Lightweight flow on: a legacy write refused by the read-only guard (409) shows this build's English hint (M6).
      const refusal = legacyReadOnlyRefusalHint(response.status, body, legacyDraftRoute(url, init.method));
      const detail = refusal ?? (body && typeof body === "object" && "error" in body ? String(body.error) : `HTTP ${response.status}`);
      throw new Error(detail);
    }
    return body as T;
  }
  function sessionPath(id: string): string {
    if (!sessionIdPattern.test(id)) throw new Error("Invalid v4 session ID.");
    return `/api/v4/sessions/${encodeURIComponent(id)}`;
  }
  return {
    // Initialization and refresh are reads only. No implicit create, recover, or retry.
    status: (signal?: AbortSignal) => request<V4LabStatus>("/api/v4/status", { signal }),
    sessions: (signal?: AbortSignal) => request<V4WorkspaceListing>("/api/v4/sessions", { signal }),
    read: (id: string, signal?: AbortSignal) => request<V4Session>(sessionPath(id), { signal }),
    finalDelivery: (id: string, signal?: AbortSignal) => request<V4FinalDelivery>(legacyExportHref(`${sessionPath(id)}/final-delivery`, id), { signal }),
    finalDeliveryHref: (id: string, sourceRevision?: number) => legacyExportHref(`${sessionPath(id)}/final-delivery.txt`, id, sourceRevision),
    create: (scenario: string) => request<V4Session>("/api/v4/sessions", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "simulation", scenario }),
    }),
    createSource: (scenario: string) => request<V4Session>("/api/v4/source-lab/sessions", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "simulation", scenario }),
    }),
    createProvidedSource: (source: V4LabSourceUpload, manualProvider: V4ManualProviderConfig) => request<V4Session>("/api/v4/source-validation/sessions", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "simulation", source, manualProvider: fixedManualProvider(manualProvider.modelId) }),
    }),
    manualRequestHref: (id: string, sourceRevision?: number) => legacyExportHref(`${sessionPath(id)}/manual-request`, id, sourceRevision),
    createResearch: (sourcePackage: { files: Array<{ fileName: string; mediaType: string; contentBase64: string }>; mainSourcePath?: string }, manualProvider: V4ManualProviderConfig) => request<V4Session>("/api/v4/manual-research/sessions", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "simulation", sourcePackage, manualProvider: fixedManualProvider(manualProvider.modelId) }),
    }),
    context: (id: string) => request<{ inputFingerprint: string; activeAttemptId: string | null }>(`${sessionPath(id)}/context`),
    evidence: (id: string, input: { requestId: string; inputFingerprint: string; evidence: Record<string, unknown>; replaceWaitingAttemptId?: string }) => request<V4Session>(`${sessionPath(id)}/evidence`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
    }),
    artifactHref: (id: string, artifactId: string, sourceRevision?: number) => legacyExportHref(`${sessionPath(id)}/artifacts/${encodeURIComponent(artifactId)}`, id, sourceRevision),
    sourceFileHref: (id: string, index: number, sourceRevision?: number) => {
      if (!Number.isSafeInteger(index) || index < 0) throw new Error("Invalid source file index. No file was read.");
      return legacyExportHref(`${sessionPath(id)}/source-files/${index}`, id, sourceRevision);
    },
    scientificReportHref: (id: string) => legacyExportHref(`${sessionPath(id)}/scientific-report`, id),
    executionRead: (id: string) => request<unknown>(`${sessionPath(id)}/execution`),
    executionAction: (id: string, action: "prepare" | "run" | "recover" | "cancel" | "admit", input: Record<string, unknown>) => request<Record<string, unknown>>(`${sessionPath(id)}/execution/${action}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
    }),
    submitManual: (id: string, submission: V4ManualSubmission) => request<V4Session>(`${sessionPath(id)}/manual-response`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(submission),
    }),
    presentations: (id: string, stageId: string, sourceRevision?: number) => request<V4LabPresentation[]>(legacyExportHref(`${sessionPath(id)}/presentations/${encodeURIComponent(stageId)}`, id, sourceRevision)),
    render: (id: string, stageId: string, requestId: string, retry: boolean) => request<V4LabPresentation>(`${sessionPath(id)}/presentations/${encodeURIComponent(stageId)}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId, retry }),
    }),
    presentationFileHref: (id: string, stageId: string, attemptId: string, kind: string, sourceRevision?: number) =>
      legacyExportHref(`${sessionPath(id)}/presentations/${encodeURIComponent(stageId)}/${encodeURIComponent(attemptId)}/${encodeURIComponent(kind)}`, id, sourceRevision),
    presentationFileLocation: (id: string, stageId: string, attemptId: string, kind: string, sourceRevision?: number) =>
      request<V4LabPresentationFileLocation>(legacyExportHref(`${sessionPath(id)}/presentations/${encodeURIComponent(stageId)}/${encodeURIComponent(attemptId)}/${encodeURIComponent(kind)}/location`, id, sourceRevision)),
    command: (id: string, action: V4Command["action"], requestId: string) => request<V4Session>(`${sessionPath(id)}/commands`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId, action }),
    }),
    reportHref: (id: string) => legacyExportHref(`${sessionPath(id)}/report`, id),
  };
}
