// Fixtures of the SubagentHandback delivery channel (M8.1; blind-procedure.md section 5): the shapes of the three probe transcripts
// read on 2026-09-26 (record types and fields, Claude Code's notice, tool_use and tool_result pairs, the result's text block,
// wireToolInputs, stop reasons, the parent session's Agent result), with synthetic text only: no real transcript or attachment is
// copied. Shared by blindHarnessHandback.test.ts and blindHarnessHandbackReview.test.ts.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { appendOwnRecords, type FixtureTranscript, type OfflineRun, packetOf, readAllParts, subagentsOf, writeTranscript } from "./blindHarness.js";

/** Claude Code's notice to every Agent-tool subagent of the desktop app (the text real transcripts record; it names no user data). */
export const REMINDER = "<system-reminder>\nYour final report is delivered through SubagentHandback: when your work is complete, call SubagentHandback({message: <your full report>}) and then stop. "
  + "Only a SubagentHandback call reaches your caller as your result; plain text you write at the end is not delivered.\n</system-reminder>";
/** Claude Code's result of a delivered hand-back: one text block, as real transcripts record it. */
export const DELIVERED = [{ type: "text", text: "{\"success\":true,\"message\":\"Report delivered to your caller.\"}" }];
/** The call's own input error, as Claude Code writes it. */
export const INPUT_ERROR = "<tool_use_error>InputValidationError: SubagentHandback failed due to the following issue:\nThe required parameter `message` is missing</tool_use_error>";
/** A synthetic report: several lines, non-ASCII text, leading and trailing white space (published verbatim, never trimmed). */
export const REPORT = "  Synthetic report for the fixture request.\nLine two: 合成的第二行 — with a dash.\n\n  Closing line with trailing spaces.   \n\n";
export const NOTE = "I've sent the full report back through SubagentHandback. In short: a synthetic summary of the fixture.";

const base = { isSidechain: true, sessionId: "fixture-session", cwd: "F:\\", userType: "external", version: "2.1.281" };
/** JSON lines of records (appendOwnRecords adds the transcript's agent id to those that name none). */
export const records = (...items: Record<string, unknown>[]) => items.map(item => `${JSON.stringify({ ...base, uuid: randomUUID(), timestamp: new Date().toISOString(), ...item })}\n`).join("");
/** An assistant record carrying a SubagentHandback call (the real shape: caller direct, the wire copy of the input on the record). */
export function handbackUse(id: string, input: Record<string, unknown>, { stop = "tool_use", wire = input as Record<string, unknown> | null, msg = `msg_${id}` }: { stop?: string | null; wire?: Record<string, unknown> | null; msg?: string } = {}) {
  return { type: "assistant", ...(wire ? { wireToolInputs: { [id]: wire } } : {}), attributionAgent: "Plan",
    message: { id: msg, type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: stop, content: [{ type: "tool_use", id, name: "SubagentHandback", input, caller: { type: "direct" } }] } };
}
export const handbackResult = (id: string, content: unknown = DELIVERED, isError = false) =>
  ({ type: "user", classifierBoundary: true, message: { role: "user", content: [{ tool_use_id: id, type: "tool_result", content, ...(isError ? { is_error: true } : {}) }] } });
export const tokensReminder = { type: "attachment", attachment: { type: "total_tokens_reminder" } };
export const note = (text: string, stop: string | null = "end_turn", msg = "msg_note") => ({ type: "assistant", message: { id: msg, type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: stop, content: [{ type: "text", text }] } });
/** The first line of a message Claude Code is still writing: a thinking block, saved without a stop reason (the shape of every probe's line 11). */
export const thinkingLine = (msg: string) => ({ type: "assistant", message: { id: msg, type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: null, content: [{ type: "thinking", thinking: "", signature: "x" }] } });
/** A tool call in a message (its own line; stop reason tool_use) and its result. */
export const toolUse = (msg: string, id: string, name: string, input: Record<string, unknown>) => ({ type: "assistant", message: { id: msg, type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "tool_use",
  content: [{ type: "tool_use", id, name, input }] } });
export const toolResult = (id: string, content: string) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } });
export const metaUser = (text: string) => ({ type: "user", isMeta: true, message: { role: "user", content: text } });
export const userMessage = (text: string) => ({ type: "user", message: { role: "user", content: text } });
/** The usual tail of a delivered hand-back: the call, Claude Code's result, a token reminder, the note. */
export const delivered = (id: string, report: string, noteStop: string | null = "end_turn") => [handbackUse(id, { message: report }), handbackResult(id), tokensReminder, note(NOTE, noteStop)];

/** An author that received the notice, read every part of the packet, then did what tail says (appended records). */
export async function handbackAuthor(run: OfflineRun, prompt: string, tail: Record<string, unknown>[], extra: Partial<FixtureTranscript> = {}) {
  const file = await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, metaAfterOpening: [REMINDER], tools: await readAllParts(packetOf(run, "req-0001")), finalText: "", noFinal: true, ...extra });
  await appendOwnRecords(file, records(...tail));
  return file;
}

/**
 * The tail of M10b's req-0011 (defect H2; its publish record, record types and sizes only): the SubagentHandback call in a message that
 * was cut (here max_tokens), an error result of no form Claude Code gives before a call runs (the classifier's; synthetic text), then a
 * short note that ends with end_turn. The hand-back cannot be read as delivered or not (AUTHOR_HANDBACK_UNCLEAR): a forced close.
 */
export const cutHandbackTail = (id = "toolu_hb_cut") => [handbackUse(id, { message: "The first part of a report, cut in its hand-back (fixture)." }, { stop: "max_tokens" }),
  handbackResult(id, "API Error: the response was stopped before it was complete (synthetic fixture text).", true), note("The report could not be delivered in full (fixture).", "end_turn", "msg_after_cut")];

/**
 * A Plan author of any packet whose hand-back was cut as req-0011's was (cutHandbackTail): it received the notice, read every part of
 * the packet, then tail. options: the subagents directory, the spawn prompt, the packet, and writeTranscript's own fields (extra).
 */
export async function cutHandbackAuthor({ subagents, prompt, packet, extra = {} }: { subagents: string; prompt: string; packet: string; extra?: Partial<FixtureTranscript> }) {
  const file = await writeTranscript({ subagents, firstUser: prompt, metaAfterOpening: [REMINDER], tools: await readAllParts(packet), finalText: "", noFinal: true, ...extra });
  await appendOwnRecords(file, records(...cutHandbackTail()));
  return file;
}

/**
 * The parent session's transcript beside <session>/subagents (session-1.jsonl), with the author's Agent call result (meta.json gets
 * the call's toolUseId). options: the result's status, another agent id in it, or an error result.
 */
export async function parentResult(run: OfflineRun, author: string, status = "completed", { agentId: otherAgent = null, isError = false }: { agentId?: string | null; isError?: boolean } = {}) {
  const agentId = path.basename(author).replace(/^agent-/, "").replace(/\.jsonl$/, "");
  const toolUseId = `toolu_parent_${agentId}`;
  const metaFile = author.replace(/\.jsonl$/, ".meta.json");
  await fs.writeFile(metaFile, JSON.stringify({ ...JSON.parse(await fs.readFile(metaFile, "utf8")) as Record<string, unknown>, toolUseId }));
  const parent = path.join(run.claude, "session-1.jsonl");
  await fs.appendFile(parent, records({ type: "user", isSidechain: false, message: { role: "user", content: [{ tool_use_id: toolUseId, type: "tool_result",
    content: [{ type: "text", text: "The agent finished (synthetic parent result)." }], ...(isError ? { is_error: true } : {}) }] }, toolUseResult: { status, agentId: otherAgent ?? agentId, agentType: "Plan", handback: "send" } }));
  return parent;
}
