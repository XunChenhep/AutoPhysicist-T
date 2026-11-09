import type { ResearchSession } from "./types";
import type { V4Session } from "../server/src/v4/types";
import { projectV4Draft, attachV4WorkspaceRuntime, type V4WorkspaceDraft, type V4WorkspaceRuntime } from "./v4OriginalProjection";
import { withReleaseIdentity } from "./releaseRequest";
import { attachV4Conversation, validateV4Conversation, type V4WorkspaceConversation } from "./v4Conversation";
import { WORKSPACE_ACQUISITION_ENABLED, WORKSPACE_ACQUISITION_FIXED_MESSAGE } from "../shared/workspace-acquisition-policy.mjs";

export interface V4WorkspaceEnvelope { draft: V4WorkspaceDraft | null; session: V4Session | null; runtime: V4WorkspaceRuntime; conversation?: V4WorkspaceConversation | null }
export type V4WorkspaceAction = "turn" | "pause" | "stop" | "resume" | "auto" | "external-data" | "model";
type Read = <T>(url: string, init?: RequestInit) => Promise<T>;
const post = (body: unknown, method = "POST"): RequestInit => withReleaseIdentity({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const pathFor = (id: string) => {
  if (!/^v4-[A-Za-z0-9][A-Za-z0-9_-]{0,123}$/.test(id)) throw new Error("A valid v4 project ID is required.");
  return `/api/v4/workspace/projects/${encodeURIComponent(id)}`;
};

export function createV4WorkspaceProjects(options: {
  read: Read; active: (session: V4Session, runtime: V4WorkspaceRuntime) => Promise<ResearchSession>; workspacePath: () => string;
}) {
  const entries = new Map<string, { sequence: number; envelope: V4WorkspaceEnvelope }>();
  const locks = new Set<string>();
  const extensionIntents = new Map<string, { identity: string; requestId: string }>();
  let sequence = 0;
  function remember(id: string, envelope: V4WorkspaceEnvelope, order: number) {
    if (!envelope || Boolean(envelope.draft) === Boolean(envelope.session) ||
        (envelope.session?.id ?? envelope.draft?.id) !== id || !envelope.runtime ||
        typeof envelope.runtime.busy !== "boolean" || typeof envelope.runtime.autoResearchEnabled !== "boolean" ||
        typeof envelope.runtime.externalDataAcquisitionEnabled !== "boolean") throw new Error("The workspace response has an invalid or different project identity.");
    const previous = entries.get(id);
    validateV4Conversation(id, envelope.conversation);
    if (previous && previous.sequence > order) return previous.envelope;
    if (previous?.envelope.session && envelope.draft) return previous.envelope;
    const before = previous?.envelope.session?.revision ?? previous?.envelope.draft?.revision ?? -1;
    const after = envelope.session?.revision ?? envelope.draft!.revision;
    if (!Number.isSafeInteger(after) || after < 0) throw new Error("The workspace response has an invalid revision.");
    if (previous && Boolean(previous.envelope.session) === Boolean(envelope.session) && after < before) return previous.envelope;
    // Request extensions are operational receipts: their revision can advance
    // without changing science. A stale poll must not undo a confirmed grant.
    const previousTransport = previous?.envelope.runtime.automatic?.revision;
    const nextTransport = envelope.runtime.automatic?.revision;
    if (previous?.envelope.session && envelope.session && after === before
      && Number.isSafeInteger(previousTransport) && Number.isSafeInteger(nextTransport)
      && nextTransport! < previousTransport!) return previous.envelope;
    const previousExecution = previous?.envelope.runtime.execution, nextExecution = envelope.runtime.execution;
    if (previous?.envelope.session && envelope.session && after === before && previousExecution
      && (!nextExecution || nextExecution.revision < previousExecution.revision)) return previous.envelope;
    if (previous?.envelope.conversation && (!envelope.conversation
      || envelope.conversation.projectRevision < previous.envelope.conversation.projectRevision))
      envelope = { ...envelope, conversation: previous.envelope.conversation };
    const retained = structuredClone(envelope);
    entries.set(id, { sequence: order, envelope: retained });
    return retained;
  }
  async function project(envelope: V4WorkspaceEnvelope) {
    return envelope.session ? attachV4Conversation(attachV4WorkspaceRuntime(await options.active(envelope.session, envelope.runtime), envelope.runtime), envelope.conversation)
      : projectV4Draft(envelope.draft!, envelope.runtime, options.workspacePath());
  }
  async function projectCurrent(id: string, envelope: V4WorkspaceEnvelope) {
    const projected = await project(envelope);
    if (entries.get(id)?.envelope !== envelope) throw new Error("The project changed while preparing its display. Refresh the read-only view; no action was retried.");
    return projected;
  }
  async function get(id: string, signal?: AbortSignal) {
    const order = ++sequence;
    const envelope = await options.read<V4WorkspaceEnvelope>(pathFor(id), { signal });
    return projectCurrent(id, remember(id, envelope, order));
  }
  async function mutate(id: string, suffix: string, fields: Record<string, unknown>, method = "POST") {
    const interrupt = suffix === "/action" && ["pause", "stop"].includes(String(fields.action));
    const key = `${id}:${interrupt ? "interrupt" : "primary"}`;
    if (locks.has(key)) throw new Error("This project already has an in-flight operation. No duplicate request was sent.");
    const shown = entries.get(id)?.envelope;
    if (!shown) throw new Error("Open the current project before changing it; no revision was guessed.");
    locks.add(key);
    const order = ++sequence;
    try {
      const expectedRevision = shown.session?.revision ?? shown.draft!.revision;
      const envelope = await options.read<V4WorkspaceEnvelope>(`${pathFor(id)}${suffix}`, post({ ...fields, expectedRevision }, method));
      return projectCurrent(id, remember(id, envelope, order));
    } finally { locks.delete(key); }
  }
  return {
    get,
    peek: (id: string) => entries.get(id)?.envelope ?? null,
    async list(signal?: AbortSignal) {
      const reply = await options.read<{ drafts: V4WorkspaceDraft[] }>("/api/v4/workspace/projects", { signal });
      if (!Array.isArray(reply.drafts)) throw new Error("The workspace draft list is invalid.");
      return reply.drafts.filter(draft => !draft.archived).map(draft => projectV4Draft(draft, {
        busy: false, autoResearchEnabled: false, externalDataAcquisitionEnabled: WORKSPACE_ACQUISITION_ENABLED, selectedModelId: null, error: null, automatic: null,
      }, options.workspacePath()));
    },
    async create(fields: Record<string, unknown>) {
      const order = ++sequence;
      const envelope = await options.read<V4WorkspaceEnvelope>("/api/v4/workspace/projects", post(fields));
      const id = envelope.draft?.id ?? envelope.session?.id;
      if (!id) throw new Error("Project creation did not return an identified draft.");
      return projectCurrent(id, remember(id, envelope, order));
    },
    /** New session from an accepted checkpoint of the shown source; not a mutation of the source project. */
    async fork(sourceId: string, fromStageId: string) {
      const shown = entries.get(sourceId)?.envelope;
      if (!shown?.session) throw new Error("Open the source project before forking it; no revision was guessed.");
      const order = ++sequence;
      const envelope = await options.read<V4WorkspaceEnvelope>(`${pathFor(sourceId)}/fork`, post({ expectedRevision: shown.session.revision, fromStageId, requestId: crypto.randomUUID() }));
      const id = envelope.session?.id;
      if (!id) throw new Error("Fork did not return an identified session.");
      return projectCurrent(id, remember(id, envelope, order));
    },
    async action(id: string, action: V4WorkspaceAction, fields: { content?: string; modelId?: string; enabled?: boolean } = {}) {
      if (action === "external-data" && fields.enabled === false) throw new Error(WORKSPACE_ACQUISITION_FIXED_MESSAGE);
      return mutate(id, "/action", { ...fields, action });
    },
    async extendRequest(id: string, attemptId: string, additionalSeconds: number) {
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,123}$/.test(attemptId) || ![1800, 3600].includes(additionalSeconds))
        throw new Error("Choose an existing request and one of the original time-extension amounts.");
      const shown = entries.get(id)?.envelope;
      const automatic = shown?.runtime.automatic;
      const matches = automatic?.receipts.filter(receipt => receipt.attemptId === attemptId) ?? [];
      if (!shown?.session || shown.session.terminal || shown.session.activeAttemptId !== attemptId
        || !shown.runtime.busy || automatic?.binding?.enabled !== true || matches.length !== 1
        || matches[0].status !== "dispatching" || !Number.isSafeInteger(automatic.revision))
        throw new Error("The displayed request is not active. Refresh its recorded state before extending it.");
      const expectedDeadlineAt = matches[0].effectiveDeadlineAt ?? matches[0].deadlineAt;
      if (!Number.isSafeInteger(expectedDeadlineAt)) throw new Error("No verified request deadline is available.");
      const identity = JSON.stringify([attemptId, additionalSeconds, shown.session.revision, automatic.revision, expectedDeadlineAt]);
      const key = `${id}:${attemptId}`;
      let intent = extensionIntents.get(key);
      if (!intent || intent.identity !== identity) {
        intent = { identity, requestId: crypto.randomUUID() }; extensionIntents.set(key, intent);
      }
      const result = await mutate(id, `/requests/${encodeURIComponent(attemptId)}/extend`, {
        requestId: intent.requestId, expectedTransportRevision: automatic.revision, expectedDeadlineAt, additionalSeconds,
      });
      extensionIntents.delete(key);
      return result;
    },
    async extendExecution(id: string, runId: string, additionalSeconds: number) {
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,123}$/.test(runId) || ![1800, 3600].includes(additionalSeconds))
        throw new Error("Choose the current run and one of the original time-extension amounts.");
      const shown = entries.get(id)?.envelope, run = shown?.runtime.execution;
      if (!shown?.session || shown.session.terminal || shown.session.stageId !== "program_execution" || !shown.runtime.busy
        || !run || run.runId !== runId || run.sessionId !== id || !["reserved", "running"].includes(run.status)
        || !Number.isSafeInteger(run.revision) || !Number.isSafeInteger(run.effectiveDeadlineAt))
        throw new Error("The displayed program run is not active. Refresh before extending it.");
      const identity = JSON.stringify([runId, additionalSeconds, shown.session.revision, run.revision, run.effectiveDeadlineAt]);
      const key = `${id}:execution:${runId}`;
      let intent = extensionIntents.get(key);
      if (!intent || intent.identity !== identity) { intent = { identity, requestId: crypto.randomUUID() }; extensionIntents.set(key, intent); }
      const result = await mutate(id, `/executions/${encodeURIComponent(runId)}/extend`, {
        requestId: intent.requestId, expectedExecutionRevision: run.revision, expectedDeadlineAt: run.effectiveDeadlineAt, additionalSeconds,
      });
      extensionIntents.delete(key); return result;
    },
    search: (id: string, provider: "arxiv" | "inspire", query: string) => mutate(id, "/search", { queries: [{ id: `user-${crypto.randomUUID()}`, provider, query }] }),
    patch: (id: string, fields: Record<string, unknown>) => mutate(id, "", fields, "PATCH"),
    async upload(id: string, file: File) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      const mediaType = /\.pdf$/i.test(file.name) ? "application/pdf"
        : /\.(tex|ltx|bib|bbl|bst|sty|cls|cfg|def|clo)$/i.test(file.name) ? "application/x-tex"
          : /\.csv$/i.test(file.name) ? "text/csv" : /\.tsv$/i.test(file.name) ? "text/tab-separated-values"
            : /\.json$/i.test(file.name) ? "application/json" : file.type || "text/plain";
      return mutate(id, "/files", { fileName: file.name, mediaType, contentBase64: btoa(binary) });
    },
    removeFile: (id: string, fileId: string) => mutate(id, `/files/${encodeURIComponent(fileId)}`, {}, "DELETE"),
  };
}
