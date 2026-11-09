/** Exact operational commands only. Never infer an action from scientific prose. */
export function workspaceChatCommand(content) {
  if (typeof content !== "string") return null;
  switch (content.trim().toLowerCase()) {
    case "1": case "continue": case "继续": return "continue";
    case "resume": return "resume";
    case "recover": return "recover";
    case "pause": case "暂停": case "安全暂停": return "pause";
    case "stop": case "停止": return "stop";
    default: return null;
  }
}

/** Lightweight-only extension; frozen/legacy workspace consumers keep the original parser. */
export function lightweightChatCommand(content) {
  if (typeof content === "string" && /^2(?:\s+[\s\S]*)?$/.test(content.trim())) return "redo";
  return workspaceChatCommand(content);
}

/** Only the explicit 2 command may carry a current-redo instruction, never general chat prose. */
export function workspaceRedoNote(content) {
  if (lightweightChatCommand(content) !== "redo") return null;
  const tail = content.slice(content.search(/\S/) + 1).replace(/^(?:\r\n|\s)/, "");
  return tail.trim() ? tail : null;
}
