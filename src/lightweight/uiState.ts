// Page-local display state of the lightweight interface elements (implementation plan M6 items 2 and 5;
// interface adaptation UI-19, UI-21, UI-22 and the Delete All outcome of section 3). A tiny
// external store read with useSyncExternalStore: the data layer (src/v4OriginalApi.ts) and the page's
// handlers write to it, the components in LightweightPanels.tsx read it. Nothing here is sent to a model,
// written to disk or read from a model's text; it only holds what this page shows until it is replaced.
import { useSyncExternalStore } from "react";
import type { WorkspaceListNotice } from "../v4OriginalApi";

/** UI-22: who wrote a manually imported answer (recorded with the import as declared). */
export const DECLARED_AUTHOR_KINDS = [
  { value: "manual", label: "Declared: manual answer" },
  { value: "api_model", label: "Declared: API model" },
  { value: "person", label: "Declared: a person" },
] as const;

/** The Delete All outcome separates Windows Recycle Bin moves from legacy archive records. */
export interface LightweightArchiveOutcome {
  recycled: number; archived: number; kept: Array<{ id: string; reason: string }>; at: number;
}

interface State {
  hints: Record<string, { hint: string; waitingCallId: string | null }>;
  declaredAuthorKind: string;
  listNotice: WorkspaceListNotice | null;
  archiveOutcome: LightweightArchiveOutcome | null;
}

let state: State = { hints: {}, declaredAuthorKind: "manual", listNotice: null, archiveOutcome: null };
const listeners = new Set<() => void>();
function update(next: Partial<State>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** useSyncExternalStore with the same snapshot for a server render (the page never renders on a server; the tests of the elements do). */
function useStore<T>(snapshot: () => T): T { return useSyncExternalStore(subscribe, snapshot, snapshot); }

/** UI-19: the inline hint of a free-text send (nothing was sent to a model; the text stays in the composer). */
export function noteLightweightHint(sessionId: string, hint: string, waitingCallId: string | null = null): void {
  update({ hints: { ...state.hints, [sessionId]: { hint, waitingCallId } } });
}
export function clearLightweightHint(sessionId: string): void {
  if (!state.hints[sessionId]) return;
  const hints = { ...state.hints };
  delete hints[sessionId];
  update({ hints });
}
export function useLightweightHint(sessionId: string): { hint: string; waitingCallId: string | null } | null {
  return useStore(() => state.hints[sessionId] ?? null);
}

/**
 * UI-22 (M6 review, batch 5): where the composer's text was last edited: the project open then (null: none, or a task
 * that is not a lightweight task) and the call that waited for a manual answer on the page then (null: none waited).
 * A manual answer is imported only for that call of that task: when another call waits at Send, none does any more,
 * or the text was last edited while another project was open, it is not sent (the draft binding of the original v4
 * path, v4DraftBinding, which records the session too). The page has one composer, shared by every project (a project
 * switch keeps its text), so there is one binding, replaced by every edit (M6 review, second pass: one binding per
 * task let text replaced in another task pass as the answer written in this one). Kept outside the rendered state:
 * nothing is drawn from it, so an edit re-renders nothing.
 */
export interface LightweightDraftBinding { sessionId: string | null; waitingCallId: string | null }
let draftBinding: LightweightDraftBinding | null = null;
/**
 * The composer's text was edited (flag on): binds it to the project open and the call shown waiting; clears that
 * task's hint (UI-19). sessionId is null when no lightweight task is open (a legacy task, or no project).
 */
export function noteLightweightDraftEdit(sessionId: string | null, waitingCallId: string | null): void {
  draftBinding = { sessionId, waitingCallId: sessionId ? waitingCallId : null };
  if (sessionId) clearLightweightHint(sessionId);
}
/** The binding of the composer's text, or null when it was not edited in this page. */
export function lightweightDraftBinding(): LightweightDraftBinding | null {
  return draftBinding ? { ...draftBinding } : null;
}

export function lightweightDeclaredAuthorKind(): string { return state.declaredAuthorKind; }
export function setLightweightDeclaredAuthorKind(value: string): void { update({ declaredAuthorKind: value }); }
export function useLightweightDeclaredAuthorKind(): string { return useStore(() => state.declaredAuthorKind); }

/** UI-21: set by the merged list (flag on) on every read; null when every project could be listed. */
export function setLightweightListNotice(notice: WorkspaceListNotice | null): void {
  if (JSON.stringify(notice) === JSON.stringify(state.listNotice)) return;
  update({ listNotice: notice });
}
export function useLightweightListNotice(): WorkspaceListNotice | null { return useStore(() => state.listNotice); }

export function setLightweightArchiveOutcome(outcome: LightweightArchiveOutcome | null): void { update({ archiveOutcome: outcome }); }
export function useLightweightArchiveOutcome(): LightweightArchiveOutcome | null { return useStore(() => state.archiveOutcome); }
