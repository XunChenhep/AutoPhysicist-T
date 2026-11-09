import type { BootstrapResponse, ResearchSession } from "./types";
import { ApiRequestError } from "./api";
import type { V4Command, V4Session, V4SessionSummary } from "../server/src/v4/types";
import { createV4LabClient, retainV4Snapshot } from "./v4ControlLabClient";
import { projectV4Session, projectV4Summary, workspaceRuntime } from "./v4OriginalProjection";
import { createV4WorkspaceProjects, type V4WorkspaceAction } from "./v4WorkspaceProjects";
import { FRONTEND_RELEASE_CONTRACT } from "../shared/release-contract.generated.mjs";
import { assertReleaseCompatibility, ReleaseContractMismatchError } from "../shared/release-contract.mjs";
import { withReleaseIdentity } from "./releaseRequest";
import { lightweightChatCommand, workspaceChatCommand } from "../shared/workspace-chat-command.mjs";
import { WORKSPACE_ACQUISITION_FIXED_MESSAGE } from "../shared/workspace-acquisition-policy.mjs";
import { arxivChatReference, lightweightClient, LightweightRequestError } from "./lightweight/client";
import { isLightweightTaskId, type LightweightSession, type LightweightSummary } from "./lightweight/projection";
import {
  lightweightDeclaredAuthorKind, lightweightDraftBinding, noteLightweightHint, setLightweightArchiveOutcome,
  setLightweightListNotice,
} from "./lightweight/uiState";
import { legacyReadOnlyRefusalText, lightweightManualDraftRefusal } from "./lightweight/display";
import { legacyDraftRoute } from "./lightweight/legacyRefusal";
import { attachLegacyStorage, clearLegacyStorage, legacyClient, legacyIndexStorageFor, legacyStorageFor, rememberLegacyStorageReply } from "./lightweight/legacyClient";

const snapshots = new Map<string, V4Session>();
const operationLocks = new Set<string>();
const api = createV4LabClient((...args) => globalThis.fetch(...args));
type Metadata = { sessionId?: string; title?: string | null; authors?: ResearchSession["authors"]; updatedAt?: number | null; archived?: boolean };
type MetadataRegistry = { revision: number; items: Metadata[] };
type MetadataReply = { revision: number; item: Metadata };
let metadataRegistryRevision = -1;
const metadataItems = new Map<string, { revision: number; item: Metadata }>();
let workspacePath = "";
let workspaceProjectsEnabled = false;
let releaseRejected = false;
/** AP_LIGHTWEIGHT_FLOW=1 on the backend (config.lightweightFlow): lw-<uuid> tasks are dispatched to /api/v4/lightweight. */
let lightweightEnabled = false;
/** UI-21: why part of the merged project list could not be shown (flag on only); the other projects are listed. */
export interface WorkspaceListNotice { message: string; details: Array<{ flow: "legacy" | "lightweight"; id: string | null; message: string }> }
let listNotice: WorkspaceListNotice | null = null;
export function originalWorkspaceLightweightEnabled(): boolean { return lightweightEnabled; }
export function originalWorkspaceListNotice(): WorkspaceListNotice | null { return listNotice ? structuredClone(listNotice) : null; }
const lightweightTask = (id: string) => lightweightEnabled && isLightweightTaskId(id);
/**
 * Flag on: a legacy v4 task (or draft) is read-only (implementation plan 1.1, M5 legacy guard). Its
 * advancement entries are disabled in the page; continuing it is a linked run from a stage boundary (M14b).
 */
export function originalWorkspaceLegacyReadOnly(id: string | null | undefined): boolean { return lightweightEnabled && typeof id === "string" && !isLightweightTaskId(id); }
function adoptListNotice(next: WorkspaceListNotice | null): void { listNotice = next; setLightweightListNotice(next ? structuredClone(next) : null); }
function assertReleaseWasNotRejected(): void {
  if (releaseRejected) throw new ReleaseContractMismatchError("The workspace release handshake failed. Rebuild matching services and reload before using project controls; no fallback request was sent.");
}
const projects = createV4WorkspaceProjects({ read, workspacePath: () => workspacePath,
  active: async next => {
    const metadata = await readHistoricalProjectionMetadata(next.id, next.revision);
    const retainedMetadata = metadata ? retainMetadataItem(metadata.revision, metadata.item) : undefined;
    rememberV4OriginalSnapshot(next);
    return projectV4Session(snapshots.get(next.id)!, projectionMetadata(retainedMetadata), workspacePath);
  },
});

/** A registered storage source can lack metadata in the MAIN workspace. A 404 is
 * absence, not an empty saved record or an invitation to write one. All other
 * errors and foreign identities retain their original rejection behavior. */
async function readHistoricalProjectionMetadata(id: string, revision: number): Promise<MetadataReply | undefined> {
  try {
    const metadata = await read<MetadataReply>(metadataPath(id));
    if (metadata.item.sessionId !== id) throw new Error("The returned metadata belongs to another project.");
    return metadata;
  } catch (error) {
    if (lightweightEnabled && error instanceof ApiRequestError && error.status === 404 && legacyStorageFor(id, revision)) return undefined;
    throw error;
  }
}
export function originalWorkspaceProjectsEnabled(): boolean { return workspaceProjectsEnabled; }
/**
 * "cancel" is the original Stop button's request-level stop on a lightweight task (M6 review, second pass; feature list
 * FP-R03, FP-R09): POST /tasks/:id/cancel aborts the call in flight and turns Auto off, as the original runtime's Stop
 * (a pause that cancelled the scheduled request) did. The page sends it only for a lightweight task; any other task
 * gets the original Stop meaning, pause.
 */
export type V4WorkspaceControlAction = V4WorkspaceAction | "cancel";
type V4WorkspaceControlFields = { content?: string; modelId?: string; enabled?: boolean; expectedDelivery?: { stageId: string; deliveredAt: string | null } };
export async function v4WorkspaceAction(id: string, requested: V4WorkspaceControlAction, fields: V4WorkspaceControlFields = {}): Promise<ResearchSession> {
  assertReleaseWasNotRejected();
  if (lightweightTask(id)) {
    const next = await lightweightAction(id, requested, fields);
    // A write's notice (for example a user search, recorded and not executed before M7) is shown where the UI-19
    // hint is, below the composer (M6 review, batch 5); editing the text clears it, as it clears the hint.
    if (next.lwProjection.notice) noteLightweightHint(id, next.lwProjection.notice);
    return next;
  }
  const action: V4WorkspaceAction = requested === "cancel" ? "pause" : requested;
  // Flag on, legacy task: choosing a ChairAI only changes this page's selection (the legacy write would be
  // refused as read-only, 409); a pure read returns the task as it is. Nothing is written. The choice is kept
  // for this page (M6 review, batch 5): the task's reads show it as the selected model, so the next poll does
  // not put the task's saved model back into the ChairAI list (and the page's remembered choice).
  if (originalWorkspaceLegacyReadOnly(id) && action === "model") {
    legacyModelChoices.set(id, fields.modelId?.trim() ? fields.modelId : null);
    return fetchV4OriginalSession(id);
  }
  if (!workspaceProjectsEnabled) throw new Error("The original project controls are unavailable in this backend release. Reload after rebuilding matching services.");
  const search = action === "turn" ? /^\/search\s+(arxiv|inspire)\s+([\s\S]+)$/i.exec(fields.content?.trim() ?? "") : null;
  if (search) return projects.search(id, search[1].toLowerCase() as "arxiv" | "inspire", search[2]);
  return projects.action(id, action, fields);
}
export function getV4OriginalSnapshot(id: string | undefined): V4Session | null { return id ? snapshots.get(id) ?? null : null; }
export function rememberV4OriginalSnapshot(next: V4Session): void {
  if (next.stageProtocolId !== "manual-research-v1") throw new Error("This workspace only opens v4 research sessions. No legacy or mock workflow was loaded.");
  const retained = retainV4Snapshot(snapshots.get(next.id) ?? null, next, next.id);
  if (!retained) throw new Error("Invalid v4 session snapshot.");
  snapshots.set(next.id, retained);
}
async function read<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await globalThis.fetch(url, withReleaseIdentity({ cache: "no-store", ...init }));
  const historicalProject = lightweightEnabled ? /^\/api\/v4\/workspace\/projects\/([^/?]+)$/.exec(url) : null;
  if (!response.ok) {
    const text = await response.text();
    if (historicalProject && response.status === 409) {
      let body: unknown;
      try { body = JSON.parse(text); } catch { /* Preserve the original non-JSON error below. */ }
      if (body && typeof body === "object" && "legacyStorageAmbiguity" in body) rememberLegacyStorageReply(body, decodeURIComponent(historicalProject[1]));
    }
    // Flag on: a legacy write refused by the read-only guard shows this build's English hint, not its JSON or its text.
    const refusal = lightweightEnabled ? legacyReadOnlyRefusalText(response.status, text, legacyDraftRoute(url, init.method)) : null;
    throw new ApiRequestError(response.status, refusal ?? (text || `HTTP ${response.status}`));
  }
  const body: unknown = await response.json();
  if (historicalProject) rememberLegacyStorageReply(body, decodeURIComponent(historicalProject[1]));
  return body as T;
}
function post(body: unknown, method = "POST"): RequestInit { return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }; }
function metadataPath(id: string): string {
  if (!/^v4-[0-9a-f-]{36}$/i.test(id)) throw new Error("A valid v4 session ID is required.");
  return `/api/v4/workspace/metadata/${encodeURIComponent(id)}`;
}
function requireMetadataRevision(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid workspace metadata revision; no display state was adopted.");
}
function retainMetadataItem(revision: number, item: Metadata): Metadata {
  requireMetadataRevision(revision);
  if (!item || typeof item.sessionId !== "string") throw new Error("Workspace metadata is missing its project identity.");
  metadataPath(item.sessionId);
  const current = metadataItems.get(item.sessionId);
  if (current && current.revision >= revision) return structuredClone(current.item);
  // A complete newer registry already established absence of user metadata for this ID.
  if (revision < metadataRegistryRevision) return { sessionId: item.sessionId, title: null, authors: [], archived: false, updatedAt: null };
  const retained = structuredClone(item);
  metadataItems.set(item.sessionId, { revision, item: retained });
  return structuredClone(retained);
}
function retainMetadataRegistry(incoming: MetadataRegistry): MetadataRegistry {
  requireMetadataRevision(incoming.revision);
  if (!Array.isArray(incoming.items) || incoming.items.some(item => !item || typeof item.sessionId !== "string")
    || new Set(incoming.items.map(item => item.sessionId)).size !== incoming.items.length)
    throw new Error("Invalid workspace metadata registry; no empty list was inferred.");
  // A response from an earlier poll cannot undo a newer save, restore or archive.
  if (incoming.revision >= metadataRegistryRevision) {
    const incomingIds = new Set(incoming.items.map(item => item.sessionId));
    for (const [id, cached] of metadataItems) {
      if (!incomingIds.has(id) && cached.revision <= incoming.revision) metadataItems.delete(id);
    }
    for (const item of incoming.items) retainMetadataItem(incoming.revision, item);
    metadataRegistryRevision = incoming.revision;
  }
  return { revision: Math.max(metadataRegistryRevision, ...[...metadataItems.values()].map(item => item.revision)),
    items: [...metadataItems.values()].map(({ item }) => structuredClone(item)) };
}
function currentMetadataRevision(): number {
  return Math.max(metadataRegistryRevision, ...[...metadataItems.values()].map(item => item.revision));
}
export async function fetchV4OriginalSession(id: string, signal?: AbortSignal): Promise<ResearchSession> {
  assertReleaseWasNotRejected();
  if (lightweightTask(id)) return lightweightClient.get(id, signal);
  if (workspaceProjectsEnabled) return withLegacyModelChoice(id, attachLegacyStorage(await projects.get(id, signal)));
  const [next, metadata] = await Promise.all([api.read(id, signal), read<MetadataReply>(metadataPath(id), { signal })]);
  if (next.id !== id || metadata.item.sessionId !== id) throw new Error("The returned session or metadata belongs to another project; nothing was adopted.");
  const retainedMetadata = retainMetadataItem(metadata.revision, metadata.item);
  rememberV4OriginalSnapshot(next);
  return withLegacyModelChoice(id, projectV4Session(snapshots.get(id)!, projectionMetadata(retainedMetadata), workspacePath));
}
/**
 * Flag on: the ChairAI chosen in this page on a read-only legacy task (null: none chosen), which nothing writes
 * (M6 review, batch 5). The task's reads show it as the runtime's selected model: the page syncs its ChairAI list
 * to that field on every read (applyActiveSession), so without it the next poll would put the task's saved model
 * back, and with it into the page's remembered choice. A task never chosen on keeps its saved model, as before.
 */
const legacyModelChoices = new Map<string, string | null>();
function withLegacyModelChoice(id: string, session: ResearchSession): ResearchSession {
  const runtime = originalWorkspaceLegacyReadOnly(id) && legacyModelChoices.has(id) ? workspaceRuntime(session) : null;
  return runtime ? { ...session, v4Workspace: { ...runtime, selectedModelId: legacyModelChoices.get(id) ?? null } } as ResearchSession : session;
}
function projectionMetadata(metadata: Metadata | undefined) {
  return metadata ? { ...(metadata.title ? { title: metadata.title } : {}), ...(metadata.authors ? { authors: metadata.authors } : {}),
    ...(metadata.updatedAt !== null && metadata.updatedAt !== undefined ? { updatedAt: metadata.updatedAt } : {}) } : undefined;
}
function currentSummary(listed: V4SessionSummary, current?: V4Session): V4SessionSummary {
  if (!current || current.revision < listed.revision) return listed;
  return { ...listed, revision: current.revision, status: current.status, stageId: current.stageId,
    lastObservedAt: current.lastObservedAt, totalRequests: current.totalRequests, artifactCount: current.artifacts.length,
    terminalKind: current.terminal?.kind ?? null };
}
type ListedProject = ResearchSession | ReturnType<typeof projectV4Summary> | LightweightSummary;
/**
 * Flag on: each flow's projects as its last successful list read gave them (M6 review, batch 5). A flow whose list
 * cannot be read keeps these, with the UI-21 notice, instead of dropping out of Projects until the next poll (with
 * the flag off a failed poll leaves the shown list as it was). Cleared by the release handshake (/api/bootstrap).
 */
const lastListed: { legacy: ListedProject[] | null; lightweight: ListedProject[] | null } = { legacy: null, lightweight: null };
/** A read failure the startup read retries (as readStartupResource does for the flag-off list): no answer, or 502/503/504. */
function transientListFailure(error: unknown): boolean {
  return error instanceof TypeError || ((error instanceof ApiRequestError || error instanceof LightweightRequestError) && [502, 503, 504].includes(error.status));
}
async function startupProjects(requestedTask: string | null, signal?: AbortSignal) {
  if (!lightweightEnabled || !requestedTask) {
    const sessions = await list(signal, true);
    return { sessions, ...(lightweightEnabled && listNotice ? { workspaceListNotice: listNotice } : {}) };
  }
  // An explicit lightweight link can be checked with its own fresh list. The
  // complete project list is refreshed after the selected task has loaded.
  const { items, issues } = await lightweightClient.list(signal).catch((error: unknown) => {
    const message = `The requested project ${requestedTask} could not be opened: the lightweight task list could not be read (${error instanceof Error ? error.message : String(error)}). No different project was selected.`;
    if (error instanceof TypeError) throw error;
    if (error instanceof LightweightRequestError && transientListFailure(error)) throw new ApiRequestError(error.status, message);
    throw new Error(message);
  });
  if (signal?.aborted) throw signal.reason ?? new DOMException("The list request was aborted.", "AbortError");
  lastListed.lightweight = items;
  const details = issues.map(item => ({ flow: "lightweight" as const, id: item.taskId, message: item.message }));
  adoptListNotice(details.length ? { details, message: `${details.length} project${details.length === 1 ? "" : "s"} could not be listed (unreadable entries). All other projects are shown.` } : null);
  return { sessions: items, projectListDeferred: true as const, ...(listNotice ? { workspaceListNotice: listNotice } : {}) };
}

function rememberCreatedLightweight(summary: LightweightSummary): void {
  const { schemaVersion, id, title, createdAt, updatedAt, workspacePath, documentCount, messageCount, pendingWriteCount,
    pendingCommandCount, activityCount, lwSummary } = summary;
  lastListed.lightweight = [{ schemaVersion, id, title, createdAt, updatedAt, workspacePath, documentCount, messageCount,
    pendingWriteCount, pendingCommandCount, activityCount, lwSummary }, ...(lastListed.lightweight ?? []).filter(item => item.id !== id)];
}
async function list(signal?: AbortSignal, startup = false) {
  if (!lightweightEnabled) return (await legacyList(signal, false)).sessions;
  // Flag on (UI-21): the legacy and lightweight lists are read independently; a failure of one flow, or a
  // legacy integrity issue, becomes an inline notice while every project that can be shown is listed.
  const [legacy, lightweight] = await Promise.allSettled([legacyList(signal, true), lightweightClient.list(signal)]);
  if (signal?.aborted) throw signal.reason ?? new DOMException("The list request was aborted.", "AbortError");
  const text = (error: unknown) => error instanceof Error ? error.message : String(error);
  if (startup) {
    // The startup read (M6 review, batch 5): a flow whose list got no answer (or 502/503/504) fails the read the way
    // the flag-off list does, so readStartupResource retries it instead of starting without that flow's projects.
    for (const [flow, outcome] of [["v4 project", legacy], ["lightweight task", lightweight]] as const) {
      if (outcome.status !== "rejected" || !transientListFailure(outcome.reason)) continue;
      if (outcome.reason instanceof TypeError) throw outcome.reason;
      throw new ApiRequestError(outcome.reason.status, `The ${flow} list could not be read: ${text(outcome.reason)}`);
    }
  }
  if (legacy.status === "rejected" && lightweight.status === "rejected")
    throw new Error(`Neither project list could be read. v4 projects: ${text(legacy.reason)}. Lightweight tasks: ${text(lightweight.reason)}.`);
  if (legacy.status === "fulfilled") lastListed.legacy = legacy.value.sessions;
  if (lightweight.status === "fulfilled") lastListed.lightweight = lightweight.value.items;
  const kept = (flow: "legacy" | "lightweight", noun: string) => {
    const count = lastListed[flow]?.length ?? 0;
    return count ? `; the ${count} ${noun}${count === 1 ? "" : "s"} listed by its last successful read ${count === 1 ? "is" : "are"} still shown` : "";
  };
  const details: WorkspaceListNotice["details"] = [];
  if (legacy.status === "rejected") details.push({ flow: "legacy", id: null, message: `The v4 project list could not be read: ${text(legacy.reason)}${kept("legacy", "v4 project")}` });
  else details.push(...legacy.value.issues.map(item => ({ flow: "legacy" as const, id: item.sessionId, message: item.message })));
  if (lightweight.status === "rejected") details.push({ flow: "lightweight", id: null, message: `The lightweight task list could not be read: ${text(lightweight.reason)}${kept("lightweight", "lightweight task")}` });
  else details.push(...lightweight.value.issues.map(item => ({ flow: "lightweight" as const, id: item.taskId, message: item.message })));
  const unlisted = details.filter(item => item.id !== null);
  adoptListNotice(details.length ? { details, message: [
    ...details.filter(item => item.id === null).map(item => `${item.message}.`),
    unlisted.length ? `${unlisted.length} project${unlisted.length === 1 ? "" : "s"} could not be listed (${unlisted.every(item => item.flow === "legacy") ? "workspace integrity check" : "unreadable entries"}).` : "",
    "All other projects are shown."].filter(Boolean).join(" ") } : null);
  if (startup) {
    // A project the page address asks for (?session=) whose flow could not be listed is not called "unavailable or
    // archived" (loadStartupConnection's message when it is not listed): the read failure is named (M6 review, batch 5).
    const requested = locationSessionId();
    const failed = requested ? (isLightweightTaskId(requested) ? lightweight : legacy) : null;
    if (requested && failed?.status === "rejected")
      throw new Error(`The requested project ${requested} could not be opened: the ${isLightweightTaskId(requested) ? "lightweight task" : "v4 project"} list could not be read (${text(failed.reason)}). No different project was selected.`);
  }
  const merged: ListedProject[] = [...(lastListed.legacy ?? []), ...(lastListed.lightweight ?? [])];
  return merged.sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
}
async function legacyList(signal: AbortSignal | undefined, isolate: boolean) {
  // Independent passive lists share the startup deadline. Do not serialize two
  // complete journal scans; presentation, integrity gates and aborts are unchanged.
  const [listing, metadata, drafts] = await Promise.all([api.sessions(signal), read<MetadataRegistry>("/api/v4/workspace/metadata", { signal }),
    workspaceProjectsEnabled ? projects.list(signal) : Promise.resolve([])]);
  if (listing.issues.length && !isolate) throw new Error(`Workspace integrity check: ${listing.issues.map(item => `${item.sessionId}: ${item.message}`).join("; ")}`);
  const byId = new Map(retainMetadataRegistry(metadata).items.map(item => [item.sessionId, item]));
  const displayRevision = currentMetadataRevision();
  const visible: V4SessionSummary[] = [];
  const historicalStorageRows = new Set<string>();
  for (const item of listing.sessions) {
    const directory = lightweightEnabled ? legacyIndexStorageFor(item) : null;
    if (item.stageProtocolId !== "manual-research-v1" && !directory) continue;
    if (directory) historicalStorageRows.add(item.id);
    if (byId.get(item.id)?.archived) {
      if (directory) {
        // Frozen source rows can lack the old protocol. Re-read only the exact
        // registered revision and its wire pin, without adopting a live snapshot
        // or enabling an export source from this sidebar locator.
        const facts = await legacyClient.facts(directory, directory.revision, signal);
        if (facts.source.wireSha256 !== directory.wireSha256 || !facts.session)
          throw new Error("The archived historical directory differs from its stored revision; no source was adopted.");
        if (facts.session.status !== "running" && !facts.session.activeAttemptId) continue;
      } else {
        // Archive is a display preference, never a stop command. Another already-open tab
        // can explicitly resume this project into paused/waiting_manual. Read only these
        // archived candidates to keep active work visible without changing scientific DTOs.
        const next = await api.read(item.id, signal);
        if (next.id !== item.id || next.stageProtocolId !== "manual-research-v1") throw new Error("An archived project read returned another project or protocol.");
        rememberV4OriginalSnapshot(next);
        const current = snapshots.get(item.id)!;
        if (current.revision < item.revision) throw new Error("The archived project read is older than its listing; active work has not been hidden.");
        if (current.status !== "running" && !current.activeAttemptId) continue;
      }
    }
    visible.push(currentSummary(item, directory ? undefined : snapshots.get(item.id)));
  }
  if (currentMetadataRevision() !== displayRevision) throw new Error("Workspace metadata changed while checking archived projects. Refresh the read-only list.");
  const active = visible.map(item => projectV4Summary(item, projectionMetadata(byId.get(item.id)), workspacePath, historicalStorageRows.has(item.id)));
  const issues = listing.issues.map(item => ({ sessionId: item.sessionId, message: item.message }));
  if (!workspaceProjectsEnabled) return { sessions: active, issues };
  return { issues, sessions: [...drafts.filter(draft => !(lightweightEnabled && byId.get(draft.id)?.archived) && !active.some(item => item.id === draft.id)), ...active]
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt)) };
}
async function updateMetadata(url: string, payload: Record<string, unknown>, method = "POST") {
  const metadata = await read<MetadataRegistry>("/api/v4/workspace/metadata");
  retainMetadataRegistry(metadata);
  // CAS uses the actual server response, not a locally synthesized scientific revision.
  // An out-of-order read will be rejected by the server instead of silently retried.
  return retainMetadataRegistry(await read<MetadataRegistry>(url, post({ ...payload, expectedRevision: metadata.revision }, method)));
}
export async function v4OriginalCommand(id: string, action: V4Command["action"]): Promise<ResearchSession> {
  assertReleaseWasNotRejected();
  const key = `${id}:${action === "pause" || action === "stop" ? "interrupt" : "primary"}`;
  if (operationLocks.has(key)) throw new Error("This project already has an in-flight operation. No duplicate request was sent.");
  operationLocks.add(key);
  try {
    const next = await api.command(id, action, crypto.randomUUID());
    if (next.id !== id) throw new Error("The command returned another project; nothing was adopted.");
    rememberV4OriginalSnapshot(next);
    return await fetchV4OriginalSession(id);
  } finally { operationLocks.delete(key); }
}
export async function extendV4WorkspaceRequest(id: string, attemptId: string, additionalSeconds: number): Promise<ResearchSession> {
  assertReleaseWasNotRejected();
  if (lightweightTask(id)) return lightweightClient.extend(id, attemptId, additionalSeconds);
  return projects.extendRequest(id, attemptId, additionalSeconds);
}
export async function extendV4WorkspaceExecution(id: string, runId: string, additionalSeconds: number): Promise<ResearchSession> {
  assertReleaseWasNotRejected();
  if (lightweightTask(id)) return lightweightClient.extendExecution(id, runId, additionalSeconds);
  return projects.extendExecution(id, runId, additionalSeconds);
}
const submissions = new Map<string, { identity: string; requestId: string }>();
export async function submitV4OriginalText(id: string, content: string): Promise<ResearchSession> {
  assertReleaseWasNotRejected();
  // A fresh read is not an authorization to change a request or choose another attempt.
  const shown = snapshots.get(id);
  if (!shown || shown.terminal) throw new Error("No active research session is available.");
  const action = workspaceChatCommand(content);
  if (action) return v4OriginalCommand(id, action === "resume" ? "recover" : action);
  const waiting = shown.attempts.find(item => item.id === shown.activeAttemptId && item.status === "waiting_manual");
  if (!waiting?.preparedInput) throw new Error("Manual API mode: type 1 or Continue to prepare a request, then submit its complete JSON response. Free-form model calls and automatic source retrieval are unavailable in this mode.");
  const key = `${id}:primary`;
  if (operationLocks.has(key)) throw new Error("This project already has an in-flight operation. No duplicate response was sent.");
  operationLocks.add(key);
  try {
  const identity = JSON.stringify({ attemptId: waiting.id, content });
  if (submissions.get(id)?.identity !== identity) submissions.set(id, { identity, requestId: crypto.randomUUID() });
  const saved = submissions.get(id)!;
  const next = await api.submitManual(id, { requestId: saved.requestId, attemptId: waiting.id,
    inputFingerprint: waiting.inputFingerprint, promptSha256: waiting.preparedInput.promptSha256, response: content });
  if (next.id !== id) throw new Error("The response receipt belongs to another project; nothing was adopted.");
  rememberV4OriginalSnapshot(next);
  return await fetchV4OriginalSession(id);
  } finally { operationLocks.delete(key); }
}

/** The original UI keeps its settings transports; every scientific legacy transport is intercepted here. */
export async function originalWorkspaceFetch(input: string, init: RequestInit = {}): Promise<Response> {
  if (!input.startsWith("/") || input.startsWith("//")) throw new Error("Only local workspace API paths are allowed.");
  const url = new URL(input, "http://workspace.invalid");
  const method = init.method ?? "GET";
  const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
  const payload = typeof init.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : {};
  if (url.pathname === "/api/bootstrap" && method === "GET") {
    const requestedTask = locationTaskId();
    releaseRejected = true; workspaceProjectsEnabled = false; lightweightEnabled = false; adoptListNotice(null);
    lastListed.legacy = null; lastListed.lightweight = null; legacyModelChoices.clear(); clearLegacyStorage();
    const config = await read<Omit<BootstrapResponse, "sessions"> & { releaseContract?: unknown; workspaceProjects?: boolean; lightweightFlow?: boolean }>("/api/v4/workspace/config", init);
    if (init.signal?.aborted) throw init.signal.reason ?? new DOMException("The workspace read was aborted.", "AbortError");
    try { assertReleaseCompatibility(FRONTEND_RELEASE_CONTRACT, config.releaseContract); }
    catch (error) {
      // Plan M6 item 3: kept for the lightweight task this page was opening, recorded after the next successful handshake.
      if (config.lightweightFlow === true) lightweightClient.noteHandshakeMismatch(requestedTask, releaseFingerprintOf(config.releaseContract));
      throw error;
    }
    releaseRejected = false;
    workspaceProjectsEnabled = config.workspaceProjects === true;
    lightweightEnabled = config.lightweightFlow === true;
    workspacePath = config.settings.workspacePath;
    if (lightweightEnabled) void lightweightClient.handshakePassed().catch(() => undefined);
    return json({ ...config, ...await startupProjects(requestedTask, init.signal ?? undefined) });
  }
  assertReleaseWasNotRejected();
  if (url.pathname === "/api/sessions" && method === "POST" && lightweightEnabled) {
    // The backend records the default research objective; the page only needs the source paper.
    const created = await lightweightClient.create({ title: typeof payload.title === "string" ? payload.title : null });
    rememberCreatedLightweight(created);
    return json(created);
  }
  if (url.pathname === "/api/sessions" && method === "POST" && workspaceProjectsEnabled) {
    const created = await projects.create({});
    return json(payload.title ? await projects.patch(created.id, { title: payload.title }) : created);
  }
  if (url.pathname === "/api/sessions" && method === "GET") return json(await list(init.signal ?? undefined));
  if (url.pathname === "/api/sessions" && method === "DELETE") {
    const sessions = await list();
    if (lightweightEnabled) {
      const outcome = await lightweightClient.recycleMany(sessions.map(item => item.id));
      const deleted = outcome.recycled.length + outcome.archivedLegacy.length;
      setLightweightArchiveOutcome({ recycled: outcome.recycled.length, archived: outcome.archivedLegacy.length, kept: outcome.kept, at: Date.now() });
      return json({ ok: true, deleted, ...outcome });
    }
    if (!sessions.length) return json({ ok: true, deleted: 0 });
    const drafts = sessions.filter(item => "v4Draft" in item);
    for (const draft of drafts) { await projects.get(draft.id); await projects.patch(draft.id, { archived: true }); }
    const active = sessions.filter(item => !("v4Draft" in item));
    if (active.length) await updateMetadata("/api/v4/workspace/archive", { sessionIds: active.map(item => item.id), archived: true });
    return json({ ok: true, deleted: sessions.length });
  }
  const match = /^\/api\/sessions\/([^/]+)(.*)$/.exec(url.pathname);
  if (match) {
    const id = decodeURIComponent(match[1]); const suffix = match[2];
    if (lightweightTask(id)) return json(await lightweightFetch(id, suffix, method, payload, init));
    metadataPath(id);
    if (!suffix && method === "GET") return json(await fetchV4OriginalSession(id, init.signal ?? undefined));
    if (workspaceProjectsEnabled) {
      if ((!suffix && ["PATCH", "DELETE"].includes(method) || suffix === "/authors") && !projects.peek(id)) await projects.get(id);
      if ((!suffix && method === "PATCH") || (suffix === "/authors" && method === "PUT")) {
        if (projects.peek(id)?.draft) return json(await projects.patch(id, payload));
      }
      if (!suffix && method === "DELETE" && projects.peek(id)?.draft && !lightweightEnabled) { await projects.patch(id, { archived: true }); return json({ ok: true }); }
      if (["/messages", "/workflow/turn"].includes(suffix) && method === "POST")
        return json(await projects.action(id, "turn", { content: String(payload.content ?? ""), modelId: String(payload.modelId ?? payload.chairAiModelId ?? "") }));
      if (suffix === "/auto-research/resume" && method === "POST") return json(await projects.action(id, "auto", { enabled: true }));
      if (suffix === "/auto-research" && method === "PATCH") return json(await projects.action(id, "auto", { enabled: Boolean(payload.autoResearchEnabled) }));
      if (suffix === "/external-data-acquisition" && method === "PATCH") return json(await projects.action(id, "external-data", { enabled: Boolean(payload.externalDataAcquisitionEnabled) }));
      if (suffix === "/documents" && method === "POST" && init.body instanceof FormData) {
        const file = init.body.get("file");
        if (!(file instanceof File)) throw new Error("Choose a real source file before uploading.");
        return json(await projects.upload(id, file));
      }
      const document = /^\/documents\/([^/]+)$/.exec(suffix);
      if (document && method === "DELETE") return json(await projects.removeFile(id, decodeURIComponent(document[1])));
    }
    if ((!suffix && method === "PATCH") || (suffix === "/authors" && method === "PUT")) {
      await updateMetadata(metadataPath(id), payload, "PATCH"); return json(await fetchV4OriginalSession(id));
    }
    if (!suffix && method === "DELETE") {
      await updateMetadata("/api/v4/workspace/archive", { sessionIds: [id], archived: true }); return json({ ok: true });
    }
    if (["/messages", "/workflow/turn"].includes(suffix) && method === "POST") return json(await submitV4OriginalText(id, String(payload.content ?? "")));
    if (suffix === "/auto-research/resume" && method === "POST") return json(await v4OriginalCommand(id, "recover"));
    if (suffix === "/auto-research" && method === "PATCH" && payload.autoResearchEnabled === false) return json(await v4OriginalCommand(id, "pause"));
    if (suffix === "/external-data-acquisition" && method === "PATCH") {
      if (payload.externalDataAcquisitionEnabled !== true) throw new Error(WORKSPACE_ACQUISITION_FIXED_MESSAGE);
      return json(await fetchV4OriginalSession(id));
    }
    throw new Error("This action is not connected to the v4 manual research protocol. No legacy workflow was called and no research state was changed. Use Manual API tools for source/evidence intake and explicit execution approval.");
  }
  const allowed = ["/api/runtime", "/api/models", "/api/models/fetch", "/api/models/scan-local", "/api/settings/workspace"];
  if (allowed.includes(url.pathname)) return globalThis.fetch(input, withReleaseIdentity(init));
  throw new Error("Legacy research calls are disabled in this v4 workspace. Use the v4 project controls; budgets and deadlines are not extended implicitly.");
}

/** The v4WorkspaceAction of a lightweight task (M6 item 4; interface adaptation section 3). */
async function lightweightAction(id: string, action: V4WorkspaceControlAction, fields: V4WorkspaceControlFields): Promise<LightweightSession> {
  switch (action) {
    case "turn": {
      const content = fields.content ?? "";
      const search = /^\/search\s+(arxiv|inspire)\s+([\s\S]+)$/i.exec(content.trim());
      // A user search is a user tool request (recorded as a user operation; executed by the source tools, M7).
      if (search) return lightweightClient.userTool(id, "search", { provider: search[1].toLowerCase(), query: search[2] });
      // FP-S02 (M7): a message that is one arXiv reference fetches that source (the user's acquire tool request), as the
      // original chat did and as the note beside Upload Source says; its result is shown below the composer like a search.
      const reference = arxivChatReference(content);
      if (reference) return lightweightClient.userTool(id, "acquire", { url: reference });
      // A command is still a command (the chat endpoint checks commands first).
      if (lightweightChatCommand(content)) return lightweightClient.turn(id, content, { modelId: fields.modelId, expectedDelivery: fields.expectedDelivery });
      // UI-22: while a call waits for a manual answer, the pasted text is imported for that call only, with the
      // declared author kind. M6 review, batch 5: "that call" is the call that waited when the text was written
      // (bound at the composer's last edit), never merely the one waiting when Send is pressed. When they differ,
      // a call waits now for text written before it did, or the text was last edited while another project was
      // open (M6 review, second pass), nothing is sent and the text stays in the composer (the original v4 path's
      // "This draft belongs to a different request"). The bound call id is what is sent: the backend imports it
      // only while that call still waits, so a stale view of this page is refused there.
      const waiting = lightweightClient.projected(id)?.lwProjection.manualWait?.callId ?? null;
      const binding = lightweightDraftBinding();
      const refusal = lightweightManualDraftRefusal(binding, id, waiting);
      if (refusal) throw new Error(refusal);
      const bound = binding?.sessionId === id ? binding.waitingCallId : null;
      return lightweightClient.turn(id, content, { modelId: fields.modelId,
        ...(bound ? { callId: bound, declaredAuthorKind: lightweightDeclaredAuthorKind() } : {}) });
    }
    // A typed pause (the composer): immediate and saved; a call in flight is not interrupted, its answer is saved and not committed.
    case "pause": return lightweightClient.pause(id);
    case "stop": return lightweightClient.stop(id);
    // The Stop button (App.tsx handleStopRequest): the call in flight is aborted and Auto is off (M5 cancel, the same as stop).
    case "cancel": return lightweightClient.cancel(id);
    // The composer sends every recognised command other than pause and stop as "resume" with its text
    // (App.tsx:3791): "continue" must reach the lightweight advance with the ChairAI model and only
    // "resume"/"recover" the lightweight resume, so the text goes to the chat endpoint, which maps it.
    case "resume": return fields.content?.trim() ? lightweightClient.turn(id, fields.content, { modelId: fields.modelId, expectedDelivery: fields.expectedDelivery }) : lightweightClient.resume(id);
    // M6 review, batch 5: Auto On is the lightweight Auto On (POST auto-research/resume; M5 decision): Auto on with
    // the ChairAI model, and a run that waits because the user paused or stopped it resumes, as the original Auto On
    // (an explicit task action) carried on from a pause. Plain POST auto only schedules between stages, so after
    // Stop the button read "Running" while nothing ran. Auto Off stays POST auto {enabled: false}.
    case "auto": {
      if (fields.enabled !== true) return lightweightClient.setAuto(id, false, fields.modelId);
      // The explicit Auto On atomically releases an old boundary and starts Auto. Reads never change it.
      return lightweightClient.autoResearchResume(id, fields.modelId, true);
    }
    case "external-data": return lightweightClient.externalData(id, fields.enabled === true);
    case "model": return lightweightClient.selectModel(id, fields.modelId?.trim() ? fields.modelId : null);
  }
  throw new Error(`The action ${String(action)} is not connected to lightweight tasks; nothing was sent.`);
}

/** Every /api/sessions/:id branch of originalWorkspaceFetch for a lightweight task (M6 item 4). */
async function lightweightFetch(id: string, suffix: string, method: string, payload: Record<string, unknown>, init: RequestInit): Promise<unknown> {
  const modelId = typeof (payload.modelId ?? payload.chairAiModelId) === "string" ? String(payload.modelId ?? payload.chairAiModelId) : null;
  if (!suffix && method === "GET") return lightweightClient.get(id, init.signal ?? undefined);
  if (!suffix && method === "PATCH") return lightweightClient.patch(id, { title: payload.title, archived: payload.archived });
  if (suffix === "/authors" && method === "PUT") return lightweightClient.saveAuthors(id, payload.authors as never); // an unusable list is refused by the backend
  if (!suffix && method === "DELETE") return lightweightClient.recycle(id);
  if (["/messages", "/workflow/turn"].includes(suffix) && method === "POST") return lightweightClient.turn(id, String(payload.content ?? ""), { modelId });
  if (suffix === "/auto-research/resume" && method === "POST") return lightweightClient.autoResearchResume(id, modelId);
  if (suffix === "/auto-research" && method === "PATCH") return lightweightClient.autoResearch(id, payload.autoResearchEnabled === true, modelId);
  if (suffix === "/external-data-acquisition" && method === "PATCH") return lightweightClient.externalData(id, payload.externalDataAcquisitionEnabled === true);
  if (suffix === "/documents" && method === "POST" && init.body instanceof FormData) {
    const file = init.body.get("file");
    if (!(file instanceof File)) throw new Error("Choose a real source file before uploading.");
    return lightweightClient.upload(id, file);
  }
  const document = /^\/documents\/([^/]+)$/.exec(suffix);
  if (document && method === "DELETE") return lightweightClient.markFileUnused(id, decodeURIComponent(document[1]));
  throw new Error("This action is not connected to the lightweight flow. No legacy workflow was called and nothing was changed.");
}

/** The lightweight task or v4 project in the page address (?session=), or null. */
function locationSessionId(): string | null {
  try {
    const href = (globalThis as { location?: { href?: string } }).location?.href;
    const id = href ? new URL(href).searchParams.get("session") : null;
    return isLightweightTaskId(id) || (typeof id === "string" && /^v4-[0-9a-f-]{36}$/i.test(id)) ? id : null;
  } catch { return null; }
}
/** The lightweight task in the page address (?session=), for a failed release handshake. */
function locationTaskId(): string | null {
  const id = locationSessionId();
  return isLightweightTaskId(id) ? id : null;
}
function releaseFingerprintOf(contract: unknown): string | null {
  const value = contract && typeof contract === "object" ? (contract as { fingerprint?: unknown }).fingerprint : null;
  return typeof value === "string" ? value : null;
}
