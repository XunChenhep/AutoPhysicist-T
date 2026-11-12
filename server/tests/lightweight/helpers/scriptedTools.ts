// Scripted tool executor for engine core M3 (the real tools arrive in M7 and M11a). It records every
// operation it receives and returns scripted results; a step may wait for a signal or throw.
import type { ToolExecutor, ToolOperation, ToolResult } from "../../../src/lightweight/toolRounds.js";

export type ToolScript = (operation: ToolOperation, number: number) => ToolResult | Promise<ToolResult>;

export class ScriptedTools implements ToolExecutor {
  readonly operations: ToolOperation[] = [];
  script?: ToolScript;
  constructor(script?: ToolScript) { this.script = script; }
  get count(): number { return this.operations.length; }
  async execute(operation: ToolOperation): Promise<ToolResult> {
    this.operations.push(operation);
    if (this.script) return this.script(operation, this.operations.length);
    return { outcome: "completed", summary: `Scripted ${operation.tool} result for entry ${operation.position}.`, output: `output of ${operation.tool} ${JSON.stringify(operation.params)}` };
  }
}

/** A tool request block in the answer format of the flow definition. */
export function toolBlock(entries: unknown[] | string, before = "I need more material first.\n"): string {
  const body = typeof entries === "string" ? entries : JSON.stringify(entries, null, 2);
  return `${before}=== AP:TOOL-REQUESTS ===\n${body}\n`;
}

/** A structured delivery answer with the optional separators. */
export function structuredAnswer(parts: { body: string; note?: string; issues?: string[]; files?: { name: string; content: string; manuscript?: boolean; end?: boolean }[] }): string {
  let text = parts.body;
  if (parts.note !== undefined) text += `=== AP:RESEARCH-NOTE ===\n${parts.note}`;
  for (const issue of parts.issues ?? []) text += `=== AP:ISSUES-AND-REVISIONS ===\n${issue}`;
  for (const file of parts.files ?? []) text += `=== AP:${file.manuscript ? "MANUSCRIPT-FILE" : "FILE"} ${file.name} ===\n${file.content}${file.end === false ? "" : "=== AP:END-FILE ===\n"}`;
  return text;
}
