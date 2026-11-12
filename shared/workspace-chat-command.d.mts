export type WorkspaceChatCommand = "continue" | "resume" | "recover" | "pause" | "stop";
export type LightweightChatCommand = WorkspaceChatCommand | "redo";
export function workspaceChatCommand(content: unknown): WorkspaceChatCommand | null;
export function lightweightChatCommand(content: unknown): LightweightChatCommand | null;
export function workspaceRedoNote(content: unknown): string | null;
