// Author transcripts (blind-procedure.md section 5). A Claude Code subagent writes its transcript as
// <session>/subagents/agent-<id>.jsonl (Agent tool) or <session>/subagents/workflows/<runId>/agent-<id>.jsonl
// (Workflow agents), each with a sibling agent-<id>.meta.json that names the agentType. The author of a
// request is the transcript whose opening user messages (before its first assistant message) carry that
// request's spawn prompt (it names the packet path). Each line of a transcript is one record; an assistant
// message is spread over several lines that share message.id, and its stop_reason is set on its last line.
import { promises as fs } from "node:fs";
import path from "node:path";
import { AUTHOR_AGENT_TYPE, ensure, searchForm, sha256 } from "./common.mjs";

const TRANSCRIPT = /^agent-[A-Za-z0-9_-]+\.jsonl$/;
const FIRST_LINE_BYTES = 1024 * 1024;

async function directoryEntries(directory) {
  try { return await fs.readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT" || error.code === "ENOTDIR") return []; throw error; }
}

async function subagentFiles(subagents) {
  const found = [];
  for (const entry of await directoryEntries(subagents)) {
    if (entry.isFile() && TRANSCRIPT.test(entry.name)) found.push({ file: path.join(subagents, entry.name), location: "direct", runId: null });
    if (entry.isDirectory() && entry.name === "workflows") {
      for (const run of await directoryEntries(path.join(subagents, "workflows"))) {
        if (!run.isDirectory()) continue;
        for (const inner of await directoryEntries(path.join(subagents, "workflows", run.name)))
          if (inner.isFile() && TRANSCRIPT.test(inner.name)) found.push({ file: path.join(subagents, "workflows", run.name, inner.name), location: "workflow", runId: run.name });
      }
    }
  }
  return found;
}

/**
 * Every transcript under the roots. A root is a session's "subagents" directory, a directory of sessions (a
 * Claude Code project directory) whose <session>/subagents directories are all searched, so a coordinator that
 * rotated to a new session is still covered, or a directory named "projects" (~/.claude/projects) whose
 * project directories are all searched, so a coordinator session started from another directory is covered too.
 */
export async function listTranscriptFiles(roots) {
  const found = [];
  const sessionsOf = async project => { for (const session of await directoryEntries(project))
    if (session.isDirectory()) found.push(...await subagentFiles(path.join(project, session.name, "subagents"))); };
  for (const root of roots) {
    const resolved = path.resolve(root);
    const name = path.basename(resolved).toLowerCase();
    if (name === "subagents") { found.push(...await subagentFiles(resolved)); continue; }
    // ~/.claude/projects: every project directory in it (a coordinator session started from another directory
    // writes its authors' transcripts under another project directory).
    if (name === "projects") { for (const project of await directoryEntries(resolved)) if (project.isDirectory()) await sessionsOf(path.join(resolved, project.name)); continue; }
    await sessionsOf(resolved);
  }
  const unique = new Map(found.map(item => [path.resolve(item.file).toLowerCase(), item]));
  return [...unique.values()].sort((a, b) => a.file.localeCompare(b.file));
}

/** The text of a user message's content (a string, or the text blocks of an array). */
function userText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.filter(block => block?.type === "text" && typeof block.text === "string").map(block => block.text).join("");
  return null;
}

/** A user record's text, when it is a text message and not a tool result (parseTranscript keeps text next to tool results apart: toolResultSideTexts). */
function userMessageText(record) {
  if (record?.type !== "user" || record.message?.role !== "user") return undefined;
  const content = record.message.content;
  const hasToolResult = Array.isArray(content) && content.some(block => block?.type === "tool_result");
  const hasText = typeof content === "string" || (Array.isArray(content) && content.some(block => block?.type === "text"));
  return hasText && !hasToolResult ? userText(content) : undefined;
}

/**
 * The opening user messages of a transcript: every user text message (not Claude Code's isMeta notices, not
 * tool results) before its first assistant record, read from its head only (in 64 KiB steps, at most
 * FIRST_LINE_BYTES), with the time of the earliest record read. A Workflow agent can open with two: the relayed
 * user request that resumed the workflow ("[Workflow harness - user request] ...") and then the computed task
 * that carries the spawn prompt; an author is found by any of them.
 */
export async function openingUserMessages(file) {
  const handle = await fs.open(file, "r");
  try {
    const texts = [];
    let firstTimestamp = null;
    let head = Buffer.alloc(0);
    let consumed = 0;
    const take = line => {
      if (!line.trim()) return true;
      let record;
      try { record = JSON.parse(line); } catch { return false; }
      if (typeof record?.timestamp === "string" && Number.isFinite(Date.parse(record.timestamp))
        && (firstTimestamp === null || Date.parse(record.timestamp) < Date.parse(firstTimestamp))) firstTimestamp = record.timestamp;
      if (record?.type === "assistant") return false;
      const text = userMessageText(record);
      if (text !== undefined && record.isMeta !== true) texts.push(text);
      return true;
    };
    for (let position = 0; position < FIRST_LINE_BYTES;) {
      const chunk = Buffer.alloc(64 * 1024);
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, position);
      if (!bytesRead) {
        const rest = head.subarray(consumed).toString("utf8");
        if (rest.trim()) take(rest);
        return { texts, firstTimestamp };
      }
      head = Buffer.concat([head, chunk.subarray(0, bytesRead)]);
      position += bytesRead;
      for (let end = head.indexOf(0x0a, consumed); end >= 0; end = head.indexOf(0x0a, consumed)) {
        const line = head.subarray(consumed, end).toString("utf8");
        consumed = end + 1;
        if (!take(line)) return { texts, firstTimestamp };
      }
    }
    return { texts, firstTimestamp };
  } finally { await handle.close(); }
}

/** The first user message of a transcript (see openingUserMessages). */
export async function firstUserMessage(file) {
  return (await openingUserMessages(file)).texts[0] ?? null;
}

export async function readMeta(file) {
  const metaFile = file.replace(/\.jsonl$/, ".meta.json");
  try {
    const bytes = await fs.readFile(metaFile);
    return { file: metaFile, sha256: sha256(bytes), value: JSON.parse(bytes.toString("utf8")) };
  } catch (error) { if (error.code === "ENOENT") return { file: metaFile, sha256: null, value: null }; throw error; }
}

/** Whether a text names the packet path (either slash, any case), not a longer sibling such as req-00010. */
export function namesPacket(text, packetDir) {
  if (typeof text !== "string") return false;
  const haystack = searchForm(text), needle = searchForm(path.resolve(packetDir)).replace(/\/+$/, "");
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) {
    const next = haystack[at + needle.length];
    if (next === undefined || !/[a-z0-9_-]/.test(next)) return true;
  }
  return false;
}

/**
 * The Workflow tool gives a script-computed prompt to its agent inside a fixed frame: one sentence that
 * ends "The computed task text follows:" and then the computed text with every line indented by two
 * spaces. The frame is added by the tool, not by the coordinator.
 */
const WORKFLOW_FRAME = /^\[Workflow harness[^\]\n]*\][^\n]*The computed task text follows:\n/;

/** A first user message without the Workflow frame: the computed text (indentation removed) and the frame, if any. */
export function unframe(text) {
  if (typeof text !== "string") return { framed: false, computed: null, frame: null };
  const frame = WORKFLOW_FRAME.exec(text);
  if (!frame) return { framed: false, computed: text, frame: null };
  const computed = text.slice(frame[0].length).split("\n").map(line => (line.startsWith("  ") ? line.slice(2) : line)).join("\n");
  return { framed: true, computed, frame: frame[0] };
}

/**
 * Whether a first user message is one of the recorded spawn prompts: exactly, or inside the Workflow frame
 * (framing "workflow_harness", a channel difference: the author also saw the frame sentence). A framed
 * message whose computed text is not a spawn prompt still reports the framing (the author saw the frame
 * either way), with matches false.
 */
export function spawnFraming(text, spawnPrompts) {
  if (typeof text !== "string") return { matches: false, framing: null };
  if (spawnPrompts.includes(text)) return { matches: true, framing: null };
  const { framed, computed, frame } = unframe(text);
  if (framed) return { matches: spawnPrompts.some(prompt => prompt.trimEnd() === computed.trimEnd()), framing: "workflow_harness", frame, frameSha256: sha256(frame) };
  return { matches: false, framing: null };
}

/**
 * The spawn framing of an author's opening user messages: the one that is a recorded spawn prompt (see
 * spawnFraming), else the first. extra counts the other opening messages: text the author received beside the
 * spawn prompt (for example the user request a Workflow run relays before its computed task). The opening is
 * the spawn prompt exactly (exact) only when one message matches and there is no other.
 */
export function openingFraming(texts, spawnPrompts) {
  const list = (Array.isArray(texts) ? texts : []).filter(text => typeof text === "string");
  for (const [index, text] of list.entries()) {
    const framing = spawnFraming(text, spawnPrompts);
    if (framing.matches) return { ...framing, index, extra: list.length - 1, exact: list.length === 1 };
  }
  return { ...spawnFraming(list[0] ?? null, spawnPrompts), index: 0, extra: Math.max(0, list.length - 1), exact: false };
}

/**
 * The transcripts whose opening user messages (see openingUserMessages) name the packet. An author is one
 * that was given a recorded spawn prompt in any opening message (see spawnFraming), or that is of the author
 * type (Plan); the others (for example a coordinator's helper whose own task mentions the path) are listed apart
 * and are not authors. Each entry carries the time of its earliest record (firstRecordAt).
 */
export async function findPacketTranscripts(roots, packetDir, spawnPrompts = []) {
  const authors = [], others = [];
  for (const item of await listTranscriptFiles(roots)) {
    const opening = await openingUserMessages(item.file).catch(() => ({ texts: [], firstTimestamp: null }));
    const naming = opening.texts.filter(text => namesPacket(text, packetDir));
    if (!naming.length) continue;
    const entry = { ...item, firstUserText: naming[0], openingUserTexts: opening.texts.length, firstRecordAt: opening.firstTimestamp, meta: await readMeta(item.file) };
    (opening.texts.some(text => spawnFraming(text, spawnPrompts).matches) || entry.meta.value?.agentType === AUTHOR_AGENT_TYPE ? authors : others).push(entry);
  }
  return { authors, others };
}

/** The author transcripts of one request (see findPacketTranscripts). */
export async function findAuthorTranscripts(roots, packetDir, spawnPrompts = []) {
  return (await findPacketTranscripts(roots, packetDir, spawnPrompts)).authors;
}

/**
 * Guidance in the Claude Code system prompt an author works under (not the neutral instruction, and not sent by
 * the application): marker texts found in the prompt_snapshot systemPrompt of the Plan transcripts M8 read on
 * 2026-09-26 (Agent and Workflow dispatch). Only which markers are present is kept, with the prompt's sha256,
 * never the text. The Plan prompt asks every response to end with a fixed section; a Workflow dispatch adds a
 * note that the response is a script's return value and asks for brevity.
 */
export const SYSTEM_PROMPT_GUIDANCE = Object.freeze([
  { key: "planningRole", marker: "explore the codebase and design implementation plans", detail: "role: explore the codebase and design implementation plans" },
  { key: "requiredOutputSection", marker: "## Required Output", detail: "a required output: end the response with a fixed section" },
  { key: "criticalFilesSection", marker: "### Critical Files for Implementation", detail: "the fixed closing section \"### Critical Files for Implementation\" (list 3-5 files)" },
  { key: "finalResponseFileRules", marker: "In your final response, share file paths", detail: "final-response rules: absolute file paths, code snippets only when load-bearing" },
  { key: "noEmoji", marker: "avoid using emojis", detail: "final-response rule: no emoji" },
  { key: "workflowScriptNote", marker: "NOTE: You are running inside a workflow script", detail: "Workflow dispatch: the final response is returned verbatim to a calling script" },
  { key: "beConcise", marker: "Be concise", detail: "Workflow dispatch: \"Be concise - the script will parse your output\"" },
]);
/** The closing section the Plan system prompt asks for; an answer that has it followed the system prompt, not the request. */
export const SYSTEM_PROMPT_SECTION = /^#{1,6}[ \t]+Critical Files for Implementation[ \t]*\r?$/m;
export const answerHasSystemPromptSection = text => typeof text === "string" && SYSTEM_PROMPT_SECTION.test(text);
/** Claude Code's own placeholder model of an assistant message it wrote itself (for example an API error text). */
export const SYNTHETIC_MODEL = "<synthetic>";

const toolResultText = content => (typeof content === "string" ? content
  : Array.isArray(content) ? content.filter(block => block?.type === "text").map(block => String(block.text ?? "")).join("\n") : "");

/** Claude Code's own notice after an assistant message was cut by the output limit (an isMeta user message; the application never sends it). */
export const OUTPUT_LIMIT_NOTICE = /^Output token limit hit\b/;
/**
 * Claude Code's SubagentHandback notice, whole: the text of every such notice under C:\Users\userx\.claude\projects (4 of them,
 * read 2026-09-26: sha256 06c8efabd346e70a..., 304 characters, a fixed template). It is recognized only as exactly this text (M8.1
 * review): since M8.1 the notice no longer leads to a refusal, so a prefix match would let any text written after its first
 * sentence reach the author as a Claude Code notice, not as operator input. A changed text is unrecognized (operator input).
 */
export const SUBAGENT_HANDBACK_NOTICE = "<system-reminder>\nYour final report is delivered through SubagentHandback: when your work is complete, call SubagentHandback({message: <your full report>}) and then stop. "
  + "Only a SubagentHandback call reaches your caller as your result; plain text you write at the end is not delivered.\n</system-reminder>";
/**
 * Audit rules v14 (M12b preparation part A, coordinator ruling E18 of 2026-10-03): the same notice as Claude Code 2.1.286 writes it, whole
 * (341 characters, sha256 e45814f1c2c1f302...). Its second sentence changed from "... }) and then stop." to "... }). The call ends your run,
 * so make it your last step." (P0 evidence output/lightweight-impl/M12b/prep/cc2186/cc2186-comparison.md item 3, the template $0o in the
 * program text, the full text in judge/notice-fulltexts.json: the same derivation gives 06c8efabd346 for 2.1.284, which its transcripts show;
 * the old sentence appears 0 times in 2.1.286). Recognized only as exactly this text, as the older one is (each whole, never by a prefix);
 * the older text stays recognized for the transcripts of older builds. A text that differs from both, by a single character too, is
 * unrecognized (operator input).
 */
export const SUBAGENT_HANDBACK_NOTICE_2_1_286 = "<system-reminder>\nYour final report is delivered through SubagentHandback: when your work is complete, call SubagentHandback({message: <your full report>}). "
  + "The call ends your run, so make it your last step. Only a SubagentHandback call reaches your caller as your result; plain text you write at the end is not delivered.\n</system-reminder>";
/**
 * Audit rules v15 (M286, 2026-10-29): the same notice as Claude Code 2.1.309 writes it to a subagent that also has SendMessage, whole (419
 * characters, sha256 924634f52ab1ee78...): 2.1.286's text with one sentence more, "Do not also send the report with SendMessage: your caller
 * would get it twice." (the template N2s in the 2.1.309 program text appends it when its argument is true; without it the text is 2.1.286's,
 * which stays recognized). The three Plan probes of 2026-10-29 04:42Z each received exactly this text (line 4 of each transcript). Recognized
 * only as exactly this text, as the older ones are. Claude Code 2.1.309's reminder ([handback-send-enforce]) is 2.1.286's, unchanged.
 */
export const SUBAGENT_HANDBACK_NOTICE_2_1_309 = "<system-reminder>\nYour final report is delivered through SubagentHandback: when your work is complete, call SubagentHandback({message: <your full report>}). "
  + "The call ends your run, so make it your last step. Only a SubagentHandback call reaches your caller as your result; plain text you write at the end is not delivered. "
  + "Do not also send the report with SendMessage: your caller would get it twice.\n</system-reminder>";
/** The whole texts of the hand-back notice the harness recognizes (audit rules v14: 2.1.280 to 2.1.284, and 2.1.286; v15: and 2.1.309). */
export const SUBAGENT_HANDBACK_NOTICES = Object.freeze([SUBAGENT_HANDBACK_NOTICE, SUBAGENT_HANDBACK_NOTICE_2_1_286, SUBAGENT_HANDBACK_NOTICE_2_1_309]);
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A pattern that matches exactly one of the texts, whole (audit rules v14: never a prefix or a part of one). */
const wholeText = (...texts) => new RegExp(`^(?:${texts.map(escaped).join("|")})$`);
/**
 * The notice's first sentence, as M8 and M8.1 before its review matched the notice (by this prefix). Since the review a text that
 * only begins so is operator input (unrecognized); where the notice is a sign of the background (backgroundSigns, meta.json without
 * requestShape) such a text still counts as one, so recognizing the whole text only ever makes a verdict stricter.
 */
export const SUBAGENT_HANDBACK_NOTICE_BEGINNING = /^(?:<system-reminder>\s*)?Your final report is delivered through SubagentHandback\b/;
/**
 * Claude Code's reminder to a subagent that ended with plain text after the SubagentHandback notice, whole (audit rules v8, M9:
 * the text of both such notices in run-01-blind, req-0007 line 88 and req-0010 line 182, each recorded 18 and 46 ms after the
 * author's end_turn, under the same promptId as every other record of the transcript, with no message of the coordinator's in the chain). Like the notice it is
 * recognized only as exactly this text; one that differs, also one that only begins so, is unrecognized (operator input).
 */
export const HANDBACK_SEND_ENFORCE_NOTICE = "[handback-send-enforce] Your report has not been delivered. Call SubagentHandback({message: <your full report>}) now, then stop.";
/**
 * Audit rules v14 (M12b preparation part A, ruling E18): the same reminder as Claude Code 2.1.286 writes it, whole (141 characters, sha256
 * 00a1b47bcf125903...): "now, then stop." became "now; the call ends your run." (P0 evidence cc2186-comparison.md item 3, judge/notice-fulltexts.json;
 * the old sentence appears 0 times in 2.1.286; 19 of the 90 hand-back authors of 2.1.284 received the reminder, so it is a usual path). Like
 * the older text, which stays recognized, it is recognized only as exactly this text; one that differs, by a single character too, is unrecognized.
 */
export const HANDBACK_SEND_ENFORCE_NOTICE_2_1_286 = "[handback-send-enforce] Your report has not been delivered. Call SubagentHandback({message: <your full report>}) now; the call ends your run.";
/** The whole texts of the reminder the harness recognizes (audit rules v14). */
export const HANDBACK_SEND_ENFORCE_NOTICES = Object.freeze([HANDBACK_SEND_ENFORCE_NOTICE, HANDBACK_SEND_ENFORCE_NOTICE_2_1_286]);
/** The user message Claude Code records when the user interrupts an agent ("[Request interrupted by user]", "... for tool use]"). */
export const INTERRUPTION_NOTICE = /^\[Request interrupted\b/;
/**
 * Claude Code's own isMeta notices (the application never sends them), as the transcripts under
 * C:\Users\userx\.claude\projects record them (read 2026-09-26). resume: the model goes on from where its cut message
 * stopped, so the final message can be only the continuation of an answer; cutOff: the model was asked to answer again
 * after its message was cut off mid-stream or withheld by a safety classifier; continues: the model answers again after
 * the notice (a notice of these kinds after the last assistant message means the author has not finished).
 */
export const CLAUDE_CODE_NOTICES = Object.freeze([
  { kind: "output_limit", pattern: OUTPUT_LIMIT_NOTICE, resume: true, continues: true },
  { kind: "stream_cut_resume", pattern: /^Your response above was cut off mid-stream\. Resume directly\b/, resume: true, continues: true },
  { kind: "stream_cut_rewrite", pattern: /^Your response above was cut off mid-stream and only your next message is delivered\b/, cutOff: true, continues: true },
  { kind: "safety_classifier_stop", pattern: /^Your response above was stopped by a safety classifier\b/, cutOff: true, continues: true },
  { kind: "no_visible_output", pattern: /^\[Your previous response had no visible output\b/, continues: true },
  { kind: "malformed_tool_call", pattern: /^Your tool call was malformed and could not be parsed\b/, continues: true },
  { kind: "structured_output_enforce", pattern: /^\[structured-output-enforce\]/, continues: true },
  // The Workflow tool's own Stop hook for an agent that must answer through StructuredOutput (not a hook the operator configured).
  { kind: "structured_output_hook", pattern: /^Stop hook feedback:\s*You did not call StructuredOutput\b/, continues: true },
  { kind: "image_dimensions", pattern: /^\[Image: original \d+x\d+, displayed at \d+x\d+\b/ },
  { kind: "skill_content", pattern: /^Base directory for this skill:/ },
  // Claude Code tells a subagent (in the desktop app of 2026-09-26 every Agent-tool subagent, foreground ones too) that only a
  // SubagentHandback call reaches its caller; the answer is then the hand-back's message (authorAnswer, blind-procedure.md section 5).
  // Matched as the whole fixed text (SUBAGENT_HANDBACK_NOTICE), not by its prefix like the notices above. Audit rules v14: or as the whole
  // text of 2.1.286 (SUBAGENT_HANDBACK_NOTICE_2_1_286), each whole.
  { kind: "subagent_handback", pattern: wholeText(...SUBAGENT_HANDBACK_NOTICES) },
  // Audit rules v8 (M9): Claude Code's reminder after a subagent ended with plain text instead of a SubagentHandback call; the model
  // answers again after it (both M9 authors then called SubagentHandback). Matched as the whole fixed text (HANDBACK_SEND_ENFORCE_NOTICE);
  // listed in the channel difference claude_code_notices. Audit rules v14: or as the whole text of 2.1.286 (HANDBACK_SEND_ENFORCE_NOTICE_2_1_286).
  { kind: "handback_send_enforce", pattern: wholeText(...HANDBACK_SEND_ENFORCE_NOTICES), continues: true },
]);
/**
 * isMeta user messages that carry someone's input, not a Claude Code notice: a message another session or agent sent
 * ("Another Claude session sent a message: <agent-message ...>", for example a coordinator's SendMessage), a hook's
 * feedback (hooks are the operator's configuration; the Workflow tool's own StructuredOutput hook is a Claude Code notice
 * above), and "Continue from where you left off." (the agent was resumed).
 * These, and any isMeta text the harness does not recognize, are operator input (blind-procedure.md section 7).
 */
export const OPERATOR_META = Object.freeze([
  { kind: "agent_message", pattern: /^Another Claude session sent a message\b|<agent-message\b/ },
  { kind: "hook_feedback", pattern: /^(?:[A-Za-z]+ )?hook feedback:/i },
  { kind: "resume_request", pattern: /^Continue from where you left off\b/ },
]);

/** The kind of an isMeta user text: a Claude Code notice (source claude_code), someone's input (operator), or unrecognized (counted as operator input). */
export function classifyMetaText(text) {
  const value = typeof text === "string" ? text : "";
  const notice = CLAUDE_CODE_NOTICES.find(item => item.pattern.test(value));
  if (notice) return { kind: notice.kind, source: "claude_code", resume: notice.resume === true, cutOff: notice.cutOff === true, continues: notice.continues === true };
  const operator = OPERATOR_META.find(item => item.pattern.test(value));
  return { kind: operator ? operator.kind : "unrecognized", source: operator ? "operator" : "unrecognized", resume: false, cutOff: false, continues: false };
}

/** The isMeta user messages that are operator input (not a Claude Code notice the harness recognizes). */
export const metaOperatorInputs = parsed => (parsed.metaUserMessages ?? []).filter(item => item.source !== "claude_code");

/**
 * Error results of a tool that carry someone's decision or words rather than the tool's own error: the user rejected the
 * call (Claude Code's fixed text; "To tell you how to proceed, the user said:" and the user's words follow when the user gave
 * a reason), a permission rule denied it, the auto mode classifier denied it (its reason text follows), or a hook blocked it
 * (hooks are the operator's configuration). Such a result reaches the author as operator input (counted, the finding
 * tool_result_operator_input), whatever the tool (blind-procedure.md section 6, "操作者输入"). Read on 2026-09-26 in the
 * transcripts under C:\Users\userx\.claude\projects; a hook's text was not seen there, so any error text naming a hook event
 * or a hook that blocked, denied or gave feedback is counted.
 */
export const OPERATOR_TOOL_RESULTS = Object.freeze([
  { kind: "user_rejection", pattern: /^(?:<tool_use_error>)?The user doesn't want to proceed with this tool use\b/ },
  { kind: "permission_rule", pattern: /^(?:<tool_use_error>)?Permission to use \S+ (?:has been|was) denied\b/ },
  { kind: "auto_mode_classifier", pattern: /^(?:<tool_use_error>)?Permission for this action was denied by the Claude Code auto mode classifier\b/ },
  { kind: "hook", pattern: /\b(?:PreToolUse|PostToolUse|PermissionRequest)\b|\bhooks?\b[^\n]{0,80}?\b(?:blocked|denied|feedback|error)\b/i },
]);
/** The operator kind of a tool's error result text (OPERATOR_TOOL_RESULTS), or null. */
export function operatorToolResultKind(text) {
  const value = typeof text === "string" ? text : "";
  const found = OPERATOR_TOOL_RESULTS.find(item => item.pattern.test(value));
  if (!found) return null;
  return found.kind === "user_rejection" && /To tell you how to proceed, the user said:/.test(value) ? "user_rejection_with_words" : found.kind;
}
/** The error results of a transcript that are operator input (operatorToolResultKind), as recorded (never their text). */
export const toolResultOperatorInputs = parsed => [...parsed.toolResults].filter(([, result]) => result.isError && operatorToolResultKind(result.text))
  .map(([id, result]) => ({ id, kind: operatorToolResultKind(result.text), line: result.line, sha256: sha256(result.text), length: result.text.length }));
/** The texts next to tool results in a user record that are operator input: every one that is not a Claude Code notice (classifyMetaText). */
export const sideTextOperatorInputs = parsed => (parsed.toolResultSideTexts ?? []).filter(item => item.source !== "claude_code");

/**
 * The attachments that are Claude Code's own context and notices (read 2026-09-26 in the Plan, general-purpose, Explore and
 * Workflow subagent transcripts under C:\Users\userx\.claude\projects): the system prompt and tool lists, the model, the
 * environment and session, the skill, agent and MCP instruction listings, the date, the token budget, the batching
 * reminder, auto mode, the thinking notes, a Read truncation banner, the agent's own structured output, and memory and
 * instruction files (instructions: their paths are recorded). None carries the request, the packet, another file's content,
 * another agent's message or the operator's words. A credential_org is context in its one shape only (audit rules v11,
 * isContextAttachment below). Any other attachment (edited_text_file: a file the author read changed afterwards, and Claude Code
 * shows the change; queued_command; hook_additional_context; nested_memory; file; and any type not seen) is contamination at the
 * audit (audit.mjs contextContamination); the strings of every attachment, context or not, and of the rendering Claude Code stored on
 * its record (rendered, renderedInHumanTurn), are also scanned for the canary. A type that is not a string is none of these types
 * (attachmentTypeName). Audit rules v15 (review of 2026-10-29): elapsed_time_reminder joins them: Claude Code 2.1.309 writes it, when a
 * capability gate is on, with the one text "Elapsed time so far: <m>m <ss>s" its template builds (no transcript on this machine has one yet).
 * secondary_reminder_sent does not: its text may come from the environment variable CLAUDE_CODE_GENTLE_PARASOL, so an operator could put words in it.
 */
export const CONTEXT_ATTACHMENT_TYPES = Object.freeze(new Set(["prompt_snapshot", "model", "environment", "session_context", "deferred_tools_delta", "deferred_tools_record",
  "skill_listing", "agent_listing_delta", "mcp_instructions_delta", "date", "date_change", "remote_session_change", "total_tokens_reminder", "batching_reminder_sent", "auto_mode",
  "thinking_drop", "thinking_stripped", "ultra_effort_enter", "ultra_effort_exit", "read_truncation_notice", "structured_output", "instructions", "silent_turn_reminder",
  "elapsed_time_reminder"]));

/**
 * Audit rules v11 (M10b step 0): Claude Code's record of the organization of the credentials the agent runs under. Every subagent
 * transcript of Claude Code 2.1.284 read on 2026-09-29 (33, keys and types only) has exactly one, before its first assistant record,
 * whose object has exactly the keys type and organizationUuid (a canonical UUID) and whose record has no "rendered" field; no
 * 2.1.281 transcript of 2026-09-26 to 28 (1,074) has one. The program text of both builds (claude.exe, read only; M10b step 0
 * evidence cc2184-program-text.md) writes it as {type:"credential_org",organizationUuid:<the credentials' organization, lower
 * case>} when that organization is known and differs from the last one recorded in the conversation, and renders it to nothing
 * (credential_org:()=>[]), as prompt_snapshot and deferred_tools_record: it never reaches the model. Both builds also drop it by
 * its type before they turn the transcript into messages for the model (the same filter drops thinking_drop, prompt_snapshot,
 * prompt_render_point and deferred_tools_record), so neither its object nor a rendering stored on its record would be sent. For the
 * attachments that are sent, Claude Code replays a rendering stored on the record (rendered; renderedInHumanTurn for a queued
 * command) instead of rendering the attachment again, which is why the canary scan also reads those fields (audit.mjs canaryTouches).
 * It is Claude Code's own context only in exactly that shape (credentialOrgDefects): a rendering on its record is a defect because
 * Claude Code never stores one for it (it stores one only when the rendering is not empty), a conservative shape rule and not the
 * one that keeps it from the model. Any other shape, and one naming another organization than the transcript's first (the
 * credentials changed while the author ran), stays contamination. The organization id is never copied into a record.
 */
export const CREDENTIAL_ORG_TYPE = "credential_org";
/** A UUID as Claude Code writes the organization id: lower-case hexadecimal, 8-4-4-4-12. */
export const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CREDENTIAL_ORG_KEYS = "organizationUuid,type";
/** What a JSON value is, for a finding that must not carry it: missing, an array, null, an object or a <typeof>. */
const kindOf = value => (value === undefined ? "missing" : Array.isArray(value) ? "an array" : value === null ? "null" : typeof value === "object" ? "an object" : `a ${typeof value}`);
/**
 * The type of an attachment as the harness names it (parseTranscript attachmentTypes and attachmentRecords): its type when that is a
 * string, else a description that no attachment type has, naming only what the value is. A type that is not a string (for example
 * the array ["date"] or ["credential_org"], which String() used to turn into "date" and "credential_org") is never taken for a type
 * the audit knows, so its record is contamination (audit rules v11, M10b step 0 review fix 1), and the value is never copied into a
 * record; an object whose toString is not a function no longer makes parseTranscript throw.
 */
export const attachmentTypeName = type => (typeof type === "string" ? type : `(type not a string: ${kindOf(type)})`);
/**
 * Why a credential_org attachment record is not Claude Code's own context (empty when it is), as facts that never carry its value:
 * its attachment is not an object (not_an_object, the only defect then; parseTranscript records only object attachments and an array
 * has no type, so like type_not_string this only guards a record made another way, M10b step 0 review fix 3), its type is not a
 * string (parseTranscript already names such a record by attachmentTypeName, so this only guards a record made another way), its
 * object's keys are not exactly type and organizationUuid (keys: how many, never their names), its organizationUuid is not a string
 * (nested content, for example) or not a canonical UUID, its record carries a stored rendering (rendered or renderedInHumanTurn;
 * Claude Code renders a credential_org to nothing and never stores one for it), or it names another organization than the first
 * well-formed credential_org of the transcript (firstValue; compared with the first, not with the record before it).
 */
export function credentialOrgDefects(item, firstValue = null) {
  const attachment = item?.attachment;
  if (!attachment || typeof attachment !== "object" || Array.isArray(attachment)) return [{ code: "not_an_object", detail: "the attachment is not an object" }];
  const defects = [];
  if (typeof attachment.type !== "string") defects.push({ code: "type_not_string", detail: `its type is ${kindOf(attachment.type)}, not the string credential_org` });
  const keys = Object.keys(attachment);
  if ([...keys].sort().join(",") !== CREDENTIAL_ORG_KEYS)
    defects.push({ code: "keys", detail: `its object has ${keys.length} key(s), not exactly type and organizationUuid` });
  const value = attachment.organizationUuid;
  if (typeof value !== "string") defects.push({ code: "value_not_string", detail: `its organizationUuid is ${kindOf(value)}, not a string` });
  else if (!CANONICAL_UUID.test(value)) defects.push({ code: "value_not_uuid", detail: "its organizationUuid is not a canonical UUID (lower-case hexadecimal 8-4-4-4-12)" });
  if (item.rendered === true || item.renderedInHumanTurn === true)
    defects.push({ code: "rendered", detail: "its record carries a stored rendering (Claude Code renders a credential_org to nothing and never stores one for it)" });
  if (!defects.length && typeof firstValue === "string" && value !== firstValue)
    defects.push({ code: "organization_changed", detail: "it names another organization than the transcript's first credential_org (the credentials changed while the author ran)" });
  return defects;
}
/**
 * Whether an attachment record (parseTranscript attachmentRecords) is Claude Code's own context: a type in CONTEXT_ATTACHMENT_TYPES,
 * or a credential_org that parseTranscript found of the shape Claude Code writes (credentialOrgDefects empty). A record without that
 * finding (made by hand, not by parseTranscript) is not taken for context.
 */
export const isContextAttachment = item => CONTEXT_ATTACHMENT_TYPES.has(item?.type)
  || (item?.type === CREDENTIAL_ORG_TYPE && Array.isArray(item.credentialOrgDefects) && item.credentialOrgDefects.length === 0);
/** The credential_org records of a parsed transcript that are Claude Code's own context: their lines only (never the organization id). */
export const credentialOrgContext = parsed => (parsed.attachmentRecords ?? []).filter(item => item.type === CREDENTIAL_ORG_TYPE && isContextAttachment(item)).map(item => item.line);
/** The content blocks of an assistant message the audit reads (a model's text, thinking and tool calls); any other block, such as a server tool's call or result, is contamination. */
export const ASSISTANT_BLOCK_TYPES = Object.freeze(new Set(["text", "thinking", "redacted_thinking", "tool_use"]));

/**
 * Whether a transcript's bytes end with a whole record: empty, or ending with a line break after a line that parses. A
 * transcript read while Claude Code is appending a record ends in the middle of it (abandon-author and publish then wait).
 */
export function transcriptEndsWhole(bytes) {
  if (!bytes.length) return true;
  if (bytes[bytes.length - 1] !== 0x0a) return false;
  const text = bytes.toString("utf8").replace(/\n+$/, "");
  const last = text.slice(text.lastIndexOf("\n") + 1);
  if (!last.trim()) return true;
  try { JSON.parse(last); return true; } catch { return false; }
}

/**
 * Whether an answer (authorAnswer) shows that the author finished writing: a finished answer, a final message after hand-backs none
 * of which was delivered (undelivered), a delivered hand-back that may not be its whole report and after which the author has
 * finished (unclear with ended; M8.1 review), or a final message without a stop reason whose build's handling of a cut is not
 * shown (completenessUnshown with ended, finalMessage). None of the last three is published.
 */
export const answerEnded = answer => answer?.final === true || answer?.undelivered === true || answer?.ended === true;

/**
 * Whether an author attempt ended: it has a finished answer (authorAnswer: a hand-back with nothing asking it to go on, or a
 * final message with a stop reason, also an API error text Claude Code wrote), or it finished a final message after hand-backs
 * none of which was delivered (undelivered: never published, M8.1 review), or finished after a delivered hand-back that may not be
 * its whole report (answerEnded), or it was interrupted after its last assistant message. An attempt that did not end may still go
 * on. No corroboration from outside the transcript is used here: a last message saved without a stop reason has not ended by this
 * test (the audit then needs the original to settle the attempt).
 */
export function attemptEnded(parsed) {
  if (answerEnded(authorAnswer(parsed))) return true;
  const lastAssistant = parsed.assistantMessages.at(-1)?.id ?? null;
  return parsed.interruptions.some(item => item.afterMessage === lastAssistant);
}

/**
 * Whether an author was started in the background. Claude Code records it in meta.json: requestShape "background" or
 * "foreground" (every Agent-tool subagent of the build of 2026-09-26); that alone decides. In the desktop app of that date
 * every subagent, foreground ones too, is told to hand its report back through SubagentHandback, so a hand-back is no sign
 * of the background any more (blind-procedure.md section 5, M8.1). Only when meta.json has no requestShape (an older Claude
 * Code) or one this harness does not know, the hand-back call and Claude Code's hand-back notice (also a text that only begins
 * like it: SUBAGENT_HANDBACK_NOTICE_BEGINNING) still count as background signs, as before: from the strict side, an author that
 * cannot be shown to run in the foreground is not published.
 * Audit rules v15: background stays the fact; refused says whether it keeps the author from being published. It does not
 * (forcedByBuild) only for an author started in the background by a build that starts every Agent-tool subagent so
 * (BACKGROUND_LAUNCH_FORCED_VERSIONS): meta.json says requestShape "background", and every record of the transcript names such a
 * build. A transcript that names no build, or any other build, is refused as before.
 */
export function backgroundSigns(parsed, metaValue) {
  const requestShape = typeof metaValue?.requestShape === "string" ? metaValue.requestShape : null;
  const handbackCall = parsed.toolUses.some(use => use.name === HANDBACK_TOOL);
  // The notice counts as a sign also when more text follows or its wording changed after its first sentence (it is then operator
  // input, classifyMetaText; M8.1 review, finding [3]): recognizing only the whole text must not make an older build's author look foreground.
  const handbackNotice = (parsed.metaUserMessages ?? []).some(item => item.kind === "subagent_handback" || SUBAGENT_HANDBACK_NOTICE_BEGINNING.test(item.text ?? ""));
  const recorded = requestShape === "foreground" || requestShape === "background";
  const background = recorded ? requestShape === "background" : handbackCall || handbackNotice;
  const versions = parsed.claudeCodeVersions ?? [];
  const forcedByBuild = background && requestShape === "background" && versions.length > 0 && versions.every(version => BACKGROUND_LAUNCH_FORCED_VERSIONS.includes(version));
  return { background, refused: background && !forcedByBuild, forcedByBuild, requestShape, decidedBy: recorded ? "requestShape" : "handback_signals",
    handbackCall, handbackNotice };
}
/**
 * Audit rules v15 (M286, 2026-10-29): the Claude Code builds in which the desktop app starts every Agent-tool subagent in the background.
 * In 2.1.309 the embedding app installs a background launch rule (backgroundLaunchByDefault in the program text), and the Agent tool's
 * schema has no run_in_background any more (an input that names it is accepted and the field dropped), so a foreground start cannot be
 * asked for: the three Plan probes of 2026-10-29 04:42Z were called with run_in_background false, the parent recorded "Async agent
 * launched successfully" (status async_launched) as each call's result, and meta.json says requestShape "background". Such an author is
 * not refused for its start (backgroundSigns forcedByBuild); its finish is shown by the parent session's task-notification
 * (parentAgentResult), not by the Agent call's result. A background author of any other build is refused as before.
 */
export const BACKGROUND_LAUNCH_FORCED_VERSIONS = Object.freeze(["2.1.309"]);

// ---- the SubagentHandback delivery channel (blind-procedure.md section 5, M8.1) ------------------------------------

export const HANDBACK_TOOL = "SubagentHandback";
/**
 * Claude Code's result of a SubagentHandback call that delivered the report: {"success":true,"message":"Report delivered to your
 * caller."} in a text block (every result of the call in the transcripts under C:\Users\userx\.claude\projects, read
 * 2026-09-26), or the bare sentence (the form M8 wrote down). Any other text is not taken for a delivery. Checked against Claude Code
 * 2.1.286 (M12b preparation, P0 evidence cc2186-comparison.md item 2): the same data result {success:!0,message:"Report delivered to your
 * caller."}; 2.1.286 only adds endsTurn beside it, which makes the record of the result carry toolEndsTurn: true (authorAnswer).
 */
export const HANDBACK_DELIVERED_RESULT = /^(?:Report delivered to your caller\.|\{\s*"success"\s*:\s*true\s*,\s*"message"\s*:\s*"Report delivered to your caller\."\s*\})$/;
export const handbackResultDelivered = result => Boolean(result) && result.isError !== true && HANDBACK_DELIVERED_RESULT.test(String(result.text ?? "").trim());

/** A tool's error text inside Claude Code's <tool_use_error> tags, and the lines of an input validation error (as audit.mjs reads them). */
const TOOL_USE_ERROR_TAGS = /^<tool_use_error>([\s\S]*)<\/tool_use_error>$/;
const HANDBACK_INPUT_VALIDATION = new RegExp(`^InputValidationError: ${HANDBACK_TOOL} failed due to the following issues?:\\n([\\s\\S]+)$`);
const VALIDATION_LINES = [
  { pattern: /^An unexpected parameter `([^`\n]+)` was provided$/, fits: (input, name) => name !== "message" && Object.hasOwn(input, name) },
  { pattern: /^The required parameter `([^`\n]+)` is missing$/, fits: (input, name) => name === "message" && !Object.hasOwn(input, name) },
  { pattern: /^The parameter `([^`\n]+)` type is expected as `[^`\n]+` but provided as `[^`\n]+`$/, fits: (input, name) => Object.hasOwn(input, name) && (name !== "message" || typeof input.message !== "string") },
];
/** Whether every line of a SubagentHandback input validation error fits the input it names (a parameter the input has or lacks). */
function validationFits(lines, input) {
  const value = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  return lines.every(line => VALIDATION_LINES.some(item => { const match = item.pattern.exec(line); return Boolean(match) && item.fits(value, match[1]); }));
}

/**
 * Whether a SubagentHandback call's error result shows that the call never ran, so that nothing was sent (M8.1 review), and by what.
 * Claude Code 2.1.281 (the build of 2026-09-26; its program text read on 2026-09-27, as no transcript has a failed hand-back) returns
 * every outcome of a call that ran as data, not as an error: {"success":true,"message":"Report delivered to your caller."}, or
 * {"success":false,"message":"Nothing was sent: ..."} (for example "your report was already delivered"), which the harness does not
 * take for either (unclear). An error result comes only before the call runs: its own input error, a denial (the user, a permission
 * rule, the auto mode classifier) or a PreToolUse or PermissionRequest hook. Only these forms are taken as "never ran":
 * - input_validation: "InputValidationError: SubagentHandback failed due to the following issue(s):" and its parameter lines, in
 *   <tool_use_error> tags or bare, every line fitting the recorded input and its wire copy (an unexpected parameter the input has, the
 *   missing parameter message it lacks, a type error for a parameter it has): an input that is one message string never fails it;
 * - user_rejection, user_rejection_with_words, permission_rule, auto_mode_classifier (operatorToolResultKind);
 * - pre_call_hook: a hook's text naming PreToolUse or PermissionRequest and not PostToolUse.
 * Anything else (an error thrown while the call ran, a PostToolUse hook's text, a hook's text naming no event, Claude Code's own
 * validation text "message must not be empty", which no transcript shows, any other text) does not show that nothing was sent: null.
 * Claude Code 2.1.284 (M10b step 0, program text read only on 2026-09-29 beside 2.1.281) has the same forms: the same validation
 * (errorCode 9), the same four "Nothing was sent: ..." data results and the same delivery result; it only stores the delivered report
 * for the caller as {text, warning} and checks "already delivered" once more after the recipient is chosen, which gives the same
 * data result. These rules are unchanged.
 * Claude Code 2.1.286 (M12b preparation, P0, program text read only on 2026-10-03; cc2186-comparison.md item 2): the schema, the validation, the
 * four "Nothing was sent: ..." data results and the delivery result are those of 2.1.284 (33 texts counted the same); these rules are unchanged.
 */
export function handbackRefusedBeforeRun(use, result) {
  if (!result || result.isError !== true) return null;
  const text = String(result.text ?? "").trim();
  const validation = HANDBACK_INPUT_VALIDATION.exec(TOOL_USE_ERROR_TAGS.exec(text)?.[1] ?? text);
  if (validation) return validationFits(validation[1].split("\n"), use.input) && (use.wire === undefined || validationFits(validation[1].split("\n"), use.wire)) ? "input_validation" : null;
  const denial = operatorToolResultKind(text);
  if (denial === "hook") return /\b(?:PreToolUse|PermissionRequest)\b/.test(text) && !/\bPostToolUse\b/.test(text) ? "pre_call_hook" : null;
  return denial;
}

const textOfBlocks = blocks => blocks.filter(block => block?.type === "text" && typeof block.text === "string").map(block => block.text).join("");
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The SubagentHandback calls of a transcript, in order, with what became of each (outcome):
 * - delivered: its only input is one message string, the wire copy of its input (record.wireToolInputs), when recorded, is the
 *   same, Claude Code reported the delivery (HANDBACK_DELIVERED_RESULT), and the message that carried it was not cut;
 * - error: an error result of a form Claude Code gives before the call runs (handbackRefusedBeforeRun, M8.1 review; refusedBy
 *   names it): nothing reached the caller;
 * - cut: the carrying message was cut (a truncating stop reason, or Claude Code's notice after it asks the model to resume or to
 *   write the response again), no delivery was reported, and the call has no result or an error of such a form: its input may be
 *   incomplete, it does not count;
 * - pending: no result yet, in the last assistant message (the author waits for the tool);
 * - unclear: anything else (a delivery reported for a cut message, for another input or for a wire input that differs, an error
 *   result of another form, which does not show that the call never ran, a result text the harness does not know, no result
 *   although the author went on): the harness cannot tell what reached the caller.
 * Facts only are exported (the message by its bytes and sha256); messageText stays in memory for the extraction.
 */
export function handbackCalls(parsed) {
  const indexOf = new Map(parsed.assistantMessages.map((message, index) => [message.id, index]));
  const lastIndex = parsed.assistantMessages.length - 1;
  const cutNoticeAfter = new Set((parsed.metaUserMessages ?? []).filter(item => (item.resume || item.cutOff) && item.afterMessage).map(item => item.afterMessage));
  return parsed.toolUses.filter(use => use.name === HANDBACK_TOOL).map(use => {
    const index = indexOf.get(use.message) ?? -1;
    const carrying = parsed.assistantMessages[index] ?? null;
    const input = use.input && typeof use.input === "object" ? use.input : {};
    const inputKeys = Object.keys(input);
    const messageText = typeof input.message === "string" ? input.message : null;
    const oneMessage = messageText !== null && inputKeys.length === 1;
    const wireAgrees = use.wire === undefined || sameJson(use.wire, input);
    const result = parsed.toolResults.get(use.id) ?? null;
    const cut = Boolean(carrying) && (TRUNCATING_STOP_REASONS.includes(carrying.stopReason) || cutNoticeAfter.has(carrying.id));
    const delivered = handbackResultDelivered(result);
    const refusedBy = handbackRefusedBeforeRun(use, result);
    const otherError = "an error result that is not one Claude Code gives before a call runs (the call's own input error fitting its input, a denial, "
      + "a PreToolUse or PermissionRequest hook), so the call may have run and delivered";
    let outcome, reason;
    if (delivered && !cut && oneMessage && wireAgrees) { outcome = "delivered"; reason = "Claude Code reported the report delivered to the caller"; }
    else if (delivered) { outcome = "unclear"; reason = cut ? "Claude Code reported a delivery for a message that was cut" : !oneMessage ? `Claude Code reported a delivery for an input other than one message string (keys ${inputKeys.join(", ") || "none"})` : "the wire copy of the input differs from the recorded input"; }
    else if (cut && (!result || refusedBy)) { outcome = "cut"; reason = `the message carrying the call was cut (${TRUNCATING_STOP_REASONS.includes(carrying.stopReason) ? carrying.stopReason : "Claude Code asked the author to resume or to write it again"}); it does not count`; }
    else if (cut) { outcome = "unclear"; reason = `the message carrying the call was cut, and its result is ${result.isError === true ? otherError : "not Claude Code's delivery notice or an error"}`; }
    else if (refusedBy) { outcome = "error"; reason = `the call was refused before it ran (${refusedBy}); nothing reached the caller`; }
    else if (result?.isError === true) { outcome = "unclear"; reason = otherError; }
    else if (!result && index === lastIndex) { outcome = "pending"; reason = "no result yet"; }
    else { outcome = "unclear"; reason = result ? "the result is not Claude Code's delivery notice or an error" : "no result was recorded although the author went on"; }
    return { id: use.id, line: use.line, message: use.message, index, stopReason: carrying?.stopReason ?? null, outcome, reason, refusedBy, inputKeys,
      messageBytes: messageText === null ? null : Buffer.byteLength(messageText, "utf8"), messageSha256: messageText === null ? null : sha256(messageText),
      result: result ? { line: result.line, isError: result.isError === true, sha256: sha256(String(result.text ?? "")), length: String(result.text ?? "").length } : null,
      wireAgrees, messageText };
  });
}
/** A call's facts without its message text (the text stays in memory, for the extraction only). */
const publicCall = call => Object.fromEntries(Object.entries(call).filter(([key]) => key !== "messageText"));

/**
 * Whether the parent session recorded the author's Agent tool call as completed: the parent transcript (<session>.jsonl beside
 * <session>/subagents/, for a subagent started directly by a session) holds the tool_result of the call meta.json names
 * (toolUseId), not an error, whose structured result (toolUseResult) says status "completed" for this agent. Claude Code writes
 * it when the subagent's run is over (a background start writes "async_launched" at once, which is not taken: audit rules v15, for
 * such a call of this agent the parent's last task-notification of it decides, taskNotificationOf, via "task_notification"). Read-only; only
 * facts are returned (never the text). { completed: false } whenever any part is missing; available says whether the parent
 * transcript could be read for this call at all (false: no toolUseId or agent id, a Workflow agent, no parent file).
 */
export async function parentAgentResult(file, metaValue, agentId) {
  const toolUseId = typeof metaValue?.toolUseId === "string" && metaValue.toolUseId ? metaValue.toolUseId : null;
  const session = transcriptSessionDirectory(file);
  const base = { completed: false, available: false, toolUseId, parent: session ? `${session}.jsonl` : null };
  if (!session || !toolUseId || typeof agentId !== "string" || !agentId) return { ...base, reason: "the transcript's session, its meta.json toolUseId or its agent id is unknown" };
  if (path.resolve(path.dirname(file)).toLowerCase() !== path.resolve(session, "subagents").toLowerCase())
    return { ...base, reason: "the author was not started directly by a session (a Workflow agent has no Agent tool call in a session transcript)" };
  let text;
  try { text = await fs.readFile(base.parent, "utf8"); } catch { return { ...base, reason: "the parent transcript cannot be read" }; }
  base.available = true;
  const lines = text.split("\n");
  for (const [index, line] of lines.entries()) {
    if (!line.includes(toolUseId)) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (record?.type !== "user" || !Array.isArray(record.message?.content)) continue;
    const block = record.message.content.find(item => item?.type === "tool_result" && item.tool_use_id === toolUseId);
    if (!block) continue;
    const status = typeof record.toolUseResult?.status === "string" ? record.toolUseResult.status : null;
    const resultAgent = typeof record.toolUseResult?.agentId === "string" ? record.toolUseResult.agentId : null;
    // Audit rules v15: a call started in the background (status async_launched, isAsync, this agent) finishes by the parent's task-notification.
    if (block.is_error !== true && status === "async_launched" && record.toolUseResult?.isAsync === true && resultAgent === agentId)
      return { ...base, ...taskNotificationOf(lines, index + 1, agentId, toolUseId), found: true, launch: { line: index + 1, lineSha256: sha256(line), status } };
    const completed = block.is_error !== true && status === "completed" && resultAgent === agentId;
    return { ...base, completed, found: true, line: index + 1, lineSha256: sha256(line), status, agentIdMatches: resultAgent === agentId, isError: block.is_error === true,
      reason: completed ? "the parent recorded the Agent call as completed" : `the parent's result of the Agent call is ${block.is_error === true ? "an error" : `status ${JSON.stringify(status)}${resultAgent === agentId ? "" : " for another agent"}`}` };
  }
  return { ...base, found: false, reason: "the parent transcript has no result of the Agent call yet" };
}
/**
 * Audit rules v15 (M286): the parent's record that a subagent started in the background stopped. Claude Code 2.1.309 writes the
 * notification (a text that names the agent, <task-id>, the Agent call, <tool-use-id>, and how it stopped, <status>completed</status> for
 * a run that finished) when the agent stops, as a queue-operation "enqueue" record, and delivers it as a user record of origin.kind
 * "task-notification" when the session is idle, or as a "queued_command" attachment of that origin inside a turn that is under way
 * (all three forms in the parent of the probes of 2026-10-29 04:42Z). It fires each time the agent stops, so one resumed later notifies
 * again: the last such record after the launch (from) decides, completed only when it says completed. Facts only (line and sha256,
 * never the text).
 */
function taskNotificationOf(lines, from, agentId, toolUseId) {
  let found = null, other = null;
  for (let index = from; index < lines.length; index++) {
    const line = lines[index];
    if (!line.includes(agentId)) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    const content = record?.message?.content;
    const text = record?.type === "user" && record.origin?.kind === "task-notification"
      ? (typeof content === "string" ? content : Array.isArray(content) ? content.filter(item => item?.type === "text").map(item => String(item.text ?? "")).join("") : "")
      : record?.type === "attachment" && record.attachment?.type === "queued_command" && record.attachment.origin?.kind === "task-notification" ? String(record.attachment.prompt ?? "")
        : record?.type === "queue-operation" && record.operation === "enqueue" && typeof record.content === "string" && record.content.startsWith("<task-notification>") ? record.content : "";
    if (!text.includes(`<task-id>${agentId}</task-id>`)) continue;
    const status = /<status>([^<]*)<\/status>/.exec(text)?.[1] ?? null;
    // Audit rules v15, second review fix: a notification of the agent without this call's <tool-use-id> (2.1.309 reports agents orphaned
    // by a process exit so, several <task-id> in one text at times) shows that it stopped, but never that it completed.
    if (!text.includes(`<tool-use-id>${toolUseId}</tool-use-id>`)) { other = { line: index + 1, lineSha256: sha256(line), status, form: record.type }; continue; }
    found = { line: index + 1, lineSha256: sha256(line), status, form: record.type };
  }
  if (!found) return { completed: false, via: "task_notification", notified: other !== null, ...(other ? { otherNotification: other } : {}), status: "async_launched",
    agentIdMatches: true, isError: false, reason: other ? `the Agent call was started in the background; the parent's notification of the agent at line ${other.line} (status ${JSON.stringify(other.status)}) ` + "does not name the call, so it shows that the agent stopped, not that it completed" : "the Agent call was started in the background and the parent has no task-notification that it stopped yet" };
  const completed = found.status === "completed";
  return { completed, via: "task_notification", notified: true, ...found, agentIdMatches: true, isError: false,
    reason: completed ? "the parent recorded the background Agent call as completed (task-notification)" : `the parent's last task-notification of the background Agent call says status ${JSON.stringify(found.status)}` };
}
/**
 * Audit rules v15 (its review of 2026-10-29): whether the parent shows that a background author is still running. True only when the
 * parent is the live coordinator session (the session whose shell runs the harness: CLAUDE_CODE_SESSION_ID names its transcript), it
 * recorded the Agent call as async_launched for this agent (parentAgentResult launch), and it has no task-notification of the call yet
 * (notified false). Claude Code keeps such an author alive in that session's process and writes a notification when it stops, whatever
 * its status; 2.1.309 writes a block's record only once the block is complete, so a long thinking block or report shows as a quiet
 * transcript while the author works (9 of 23 earlier real authors had a silent block of more than 10 minutes). A parent of another
 * session (an earlier coordinator, a lost session) may never notify, and an unreadable parent shows nothing: for them the quiet rule stays.
 * Second review fix: any notification of the agent counts as a stop here (notified true), also one that does not name the call (a report of
 * an agent orphaned by a process exit, after the session was resumed under the same id); and the callers bound the exemption by
 * FORCED_BACKGROUND_QUIET_CAP_MS of quiet, so a process killed without any notification is not waited for without end.
 */
/**
 * The longest quiet a background author that backgroundStillRunning shows still running is waited for (45 minutes): longer than the longest
 * silent block of the earlier real authors (33.5 minutes, run-09), well inside the relay's window (95 and 100 minutes), so a stuck author can
 * still be abandoned and redispatched. Past it the 10-minute quiet rule applies again.
 */
export const FORCED_BACKGROUND_QUIET_CAP_MS = 45 * 60 * 1000;
export function backgroundStillRunning(parentResult, sessionId = process.env.CLAUDE_CODE_SESSION_ID) {
  if (!parentResult?.available || !parentResult.launch || parentResult.via !== "task_notification" || parentResult.notified !== false) return false;
  if (typeof sessionId !== "string" || !sessionId || typeof parentResult.parent !== "string") return false;
  return path.basename(parentResult.parent, ".jsonl").toLowerCase() === sessionId.toLowerCase();
}

/**
 * The author's answer, verbatim, and whether the author has finished (blind-procedure.md section 5, M8.1 and its review). Two channels:
 * - subagent_handback: the author made at least one SubagentHandback call that Claude Code reported delivered (handbackCalls).
 *   The answer is the message of the last such call, its bytes as recorded (no byte added or removed); text the author wrote
 *   after it is a note, recorded by its sha256 only. The answer is unclear (never published; ambiguity names why, M8.1 review, the
 *   stricter reading: nothing is published that might not be the author's whole report) when Claude Code reported deliveries of
 *   different messages (deliveries_differ: each reached the caller, and which one the author meant as its report is not known; the
 *   same message delivered again is one answer), when the author called another tool beside or after the last delivered call
 *   (work_after_delivery: it worked on after handing its report back, and what it found is not in the report), or SubagentHandback
 *   again with a call that failed or was cut (handback_after_delivery: it may have meant to send another report), or when the text it
 *   wrote after that call (the note) or beside it in the same message is longer than the call's message (note_longer_than_delivery,
 *   text_beside_longer_than_delivery: the report may be that text, the hand-back only a summary or a pointer). These show as soon as
 *   they are written (work and text are only ever added), finished or not; ended says whether the author has finished since. The
 *   author has finished when no later hand-back is pending; nothing after its last message asks it to go on (a later user message,
 *   a Claude Code notice after which the model answers again, any isMeta text that is not a Claude Code notice, or an attachment
 *   that is not Claude Code's own context, for example a queued message); and its last message after the hand-back calls no tool
 *   and stopped with end_turn (M8.1 review, findings [1] and [7]). Claude Code writes each block of a message as a line of its own
 *   and sets the stop reason on the last one, so a last message without a stop reason (probe 1's note) may be only the first block
 *   of a message still being written, such as a thinking block before a tool call; and after another stop reason the model may go
 *   on (Claude Code resumes a message cut at max_tokens, one of thinking only without a notice). Such a message counts, like no
 *   message after the hand-back at all, only with the parent's completed Agent result (options.parentResult, needsParent; read
 *   after the transcript and settling it only while it is unchanged: settledAnswer).
 * - final_message: no call was made: finalMessage, where a last message saved without a stop reason counts only with the
 *   parent's completed Agent result, and is an answer only when written by a build whose handling of a cut was checked
 *   (otherwise completenessUnshown: never published).
 * A call whose outcome is unclear makes the answer unclear (never published). Calls that all failed or were cut (none delivered,
 * none pending): Claude Code told the author that plain text written at the end is not delivered, so the final message it ends with
 * may be only a note about the failed hand-back (or the second half of a report cut in a hand-back's input: finalMessage.continuation).
 * Once that final message is finished the answer is undelivered (never published, M8.1 review: the harness never falls back to it;
 * a final message Claude Code wrote itself, an API error, stays as it is: no answer); before that the author has not finished.
 * Claude Code 2.1.286 (M12b preparation, P0 evidence cc2186-comparison.md item 2; ruling E18): a delivered hand-back ends the author's run
 * (the result carries endsTurn, its record toolEndsTurn: true, and the model is not invoked again), so the transcript ends with the hand-back's
 * result and no assistant message follows: the answer is then always needsParent and is published only after the parent records the Agent
 * call as completed (finishedBy parent_tool_result, read by settledAnswer while the transcript is unchanged). Nothing here changes for it:
 * the record field is not read, and that path was already the stricter one.
 * needsParent: the answer is final only with options.parentResult (see settledAnswer). handback: the calls (facts), Claude Code's
 * hand-back notices, the delivered call, the note and the counts of tool calls beside and after the delivery, for the channel
 * difference subagent_handback_delivery.
 */
export function authorAnswer(parsed, { parentResult = null } = {}) {
  const calls = handbackCalls(parsed);
  const reminders = (parsed.metaUserMessages ?? []).filter(item => item.kind === "subagent_handback").map(item => ({ line: item.line, sha256: item.sha256, length: item.length }));
  const handback = calls.length || reminders.length ? { calls: calls.map(publicCall), reminders, delivered: null, note: null, sameMessageText: null, toolCallsAfterDelivery: null, toolCallsBesideDelivery: null } : null;
  const unclear = calls.find(call => call.outcome === "unclear");
  if (unclear) return { final: false, unclear: true, channel: "subagent_handback", handback, message: unclear.message,
    reason: `the SubagentHandback call ${unclear.id} (line ${unclear.line}) cannot be read as delivered or not: ${unclear.reason}` };
  const delivered = calls.filter(call => call.outcome === "delivered");
  if (!delivered.length) {
    const pending = calls.find(call => call.outcome === "pending");
    if (pending) return { final: false, channel: "subagent_handback", handback, message: pending.message, reason: `the author called SubagentHandback (${pending.id}) and its result is not written yet` };
    const fallback = finalMessage(parsed, { parentResult });
    const failed = calls.filter(call => call.outcome === "error" || call.outcome === "cut");
    if (failed.length && (fallback.final || fallback.completenessUnshown) && fallback.model !== SYNTHETIC_MODEL && fallback.apiError !== true)
      return { final: false, undelivered: true, channel: "subagent_handback", handback, message: fallback.id,
        finalMessage: { id: fallback.id, stopReason: fallback.stopReason, finishedBy: fallback.finishedBy, continuation: fallback.outputLimit?.continuation === true },
        ...(parentResult ? { parentResult } : {}),
        reason: `none of the author's SubagentHandback calls was delivered (${failed.map(call => `${call.id}: ${call.outcome}`).join(", ")}) and it ended with a final message; Claude Code told it that plain text written at the end is not delivered, `
          + "so that message may be only a note about the failed hand-back, not the report" };
    return { ...fallback, channel: "final_message", handback };
  }
  const chosen = delivered.at(-1);
  const carrying = parsed.assistantMessages[chosen.index];
  const after = parsed.assistantMessages.slice(chosen.index + 1);
  const last = after.at(-1) ?? null;
  const since = last ? last.lastLine : chosen.result.line;
  const laterPending = calls.slice(calls.indexOf(chosen) + 1).filter(call => call.outcome === "pending");
  // Anything after the last message that asks the author to go on, or brings it input: a user message, a Claude Code notice after
  // which the model answers again, an isMeta text that is not a Claude Code notice, an attachment that is not Claude Code's context.
  const asks = [...(parsed.laterUserTexts ?? []).filter(item => item.line > since).map(item => ({ kind: "user_message", line: item.line })),
    ...(parsed.metaUserMessages ?? []).filter(item => item.line > since && (item.continues || item.source !== "claude_code")).map(item => ({ kind: item.kind, line: item.line })),
    ...(parsed.attachmentRecords ?? []).filter(item => item.line > since && !isContextAttachment(item)).map(item => ({ kind: `attachment ${item.type}`, line: item.line }))];
  // Truncation of the delivery: cut messages before the delivering one. The delivered message may only continue a report a cut
  // message began (answer text, or a hand-back cut in its input) after the author's last call of another tool.
  const cuts = outputLimitCuts(parsed).filter(cut => cut.index < chosen.index);
  const lastWork = parsed.assistantMessages.reduce((found, message, index) => (index < chosen.index && message.blocks.some(block => block?.type === "tool_use" && block.name !== HANDBACK_TOOL) ? index : found), -1);
  const cutHandback = cut => parsed.assistantMessages[cut.index].blocks.some(block => block?.type === "tool_use" && block.name === HANDBACK_TOOL);
  const continuation = cuts.some(cut => cut.index > lastWork && (cut.textBytes > 0 || cutHandback(cut)));
  const before = new Set(parsed.assistantMessages.slice(0, chosen.index).map(message => message.id));
  const cutOff = (parsed.metaUserMessages ?? []).filter(item => item.cutOff && before.has(item.afterMessage)).map(item => ({ kind: item.kind, line: item.line, afterMessage: item.afterMessage }));
  const noteText = after.map(message => textOfBlocks(message.blocks)).join("");
  const sameText = textOfBlocks(carrying.blocks);
  handback.delivered = { id: chosen.id, line: chosen.line, message: carrying.id, bytes: chosen.messageBytes, sha256: chosen.messageSha256, resultLine: chosen.result.line };
  handback.note = after.length ? { messages: after.map(message => ({ id: message.id, stopReason: message.stopReason, textBytes: Buffer.byteLength(textOfBlocks(message.blocks), "utf8"), toolUse: hasToolUse(message),
    lines: [message.firstLine, message.lastLine] })), textBytes: Buffer.byteLength(noteText, "utf8"), sha256: sha256(noteText) } : null;
  handback.sameMessageText = sameText ? { bytes: Buffer.byteLength(sameText, "utf8"), sha256: sha256(sameText) } : null;
  // Work beside and after the delivery: the delivered report does not show what the author did then.
  const otherTools = message => message.blocks.filter(block => block?.type === "tool_use" && block.name !== HANDBACK_TOOL).length;
  handback.toolCallsAfterDelivery = after.reduce((count, message) => count + otherTools(message), 0);
  handback.toolCallsBesideDelivery = otherTools(carrying);
  // Ambiguity (M8.1 review, the stricter reading): the hand-back reached the caller, but it may not be the author's whole report.
  const work = handback.toolCallsAfterDelivery + handback.toolCallsBesideDelivery;
  const laterFailed = calls.slice(calls.indexOf(chosen) + 1).filter(call => call.outcome === "error" || call.outcome === "cut");
  const ambiguity = [
    new Set(delivered.map(call => call.messageSha256)).size > 1 ? { kind: "deliveries_differ", detail: `Claude Code reported ${delivered.length} deliveries of different messages `
      + `(${delivered.map(call => `${call.id} at line ${call.line}`).join(", ")}): each reached the caller, so which one is the author's report is not known` } : null,
    work > 0 ? { kind: "work_after_delivery", detail: `the author called ${work} other tool(s) beside or after it, so it worked on after handing its report back` } : null,
    laterFailed.length ? { kind: "handback_after_delivery", detail: `the author called SubagentHandback again after it (${laterFailed.map(call => `${call.id}: ${call.outcome}`).join(", ")}), `
      + "so it may have meant to send another report" } : null,
    handback.note && handback.note.textBytes > chosen.messageBytes ? { kind: "note_longer_than_delivery",
      detail: `the text the author wrote after it (${handback.note.textBytes} bytes) is longer than its message (${chosen.messageBytes} bytes), so the report may be that text` } : null,
    handback.sameMessageText && handback.sameMessageText.bytes > chosen.messageBytes ? { kind: "text_beside_longer_than_delivery",
      detail: `the text beside it in the same message (${handback.sameMessageText.bytes} bytes) is longer than its message (${chosen.messageBytes} bytes), so the report may be that text` } : null,
  ].filter(Boolean);
  let reason = null, finishedBy = null, needsParent = false;
  if (laterPending.length) reason = `a later SubagentHandback call (${laterPending[0].id}) has no result yet`;
  else if (asks.length) reason = `after the hand-back the author was asked to go on or given input (${asks.map(item => `${item.kind} at line ${item.line}`).join(", ")}) and has not finished since`;
  // A backstop whose verdict never stands since the review (M8.1 review, finding [9]: no test can pin it): a tool call after the
  // delivery is a later hand-back that is pending (above), unclear (returned before) or failed or cut (ambiguity handback_after_delivery),
  // or a call of another tool (ambiguity work_after_delivery); an ambiguity makes the answer unclear below.
  else if (last && hasToolUse(last)) reason = "the author called a tool after its hand-back and has not finished";
  else if (last && last.stopReason === "end_turn") finishedBy = "handback";
  else if (parentResult?.completed === true) finishedBy = "parent_tool_result";
  else {
    needsParent = true;
    reason = last ? `the author's last message after its hand-back (${last.id}) ${last.stopReason ? `stopped with ${last.stopReason}, not end_turn (the model may go on: Claude Code resumes a cut message)`
      : "has no stop reason yet (it may be only the first block of a message still being written)"}, and its parent has not recorded the Agent call as completed`
      : "the author has written nothing after its hand-back yet, and its parent has not recorded the Agent call as completed";
  }
  // Never published, finished or not (it shows at once); ended says whether the author has finished writing (attemptEnded).
  if (ambiguity.length) return { final: false, unclear: true, ambiguity: ambiguity.map(item => item.kind), ended: finishedBy !== null, finishedBy, channel: "subagent_handback", handback,
    message: carrying.id, callId: chosen.id,
    reason: `the author's delivered hand-back ${chosen.id} (line ${chosen.line}) may not be its whole report: ${ambiguity.map(item => item.detail).join("; ")}; which text is its report is not known` };
  return { final: finishedBy !== null, ...(reason ? { reason } : {}), channel: "subagent_handback", finishedBy, needsParent, id: carrying.id, callId: chosen.id, text: chosen.messageText, textBlocks: null,
    stopReason: carrying.stopReason, model: carrying.model, apiError: carrying.apiError === true, firstLine: carrying.firstLine, lastLine: carrying.lastLine, claudeCodeVersions: carrying.versions,
    outputLimit: { cutBefore: cuts.map(cut => ({ id: cut.id, stopReason: cut.stopReason, cause: cut.cause, resumed: cut.resumed, textBytes: cut.textBytes, toolUse: cut.toolUse, handback: cutHandback(cut), lines: cut.lines })),
      notices: parsed.outputLimitNotices.length, continuation },
    cutOff, handback, ...(parentResult ? { parentResult } : {}) };
}

/**
 * authorAnswer, asking the parent session only when the transcript alone cannot show that the author finished (needsParent: a
 * last message without a stop reason, or no message after the hand-back). The parent's facts are returned with the answer.
 * options.bytes: the transcript's bytes that parsed was made from. The parent's record is read after them, and Claude Code writes
 * it after the author's last record, so it settles those bytes only when the transcript has not changed since they were read (M8.1
 * review); otherwise, or without bytes, the answer stays unfinished (transcriptChanged) and the caller reads the transcript again.
 */
export async function settledAnswer(file, parsed, metaValue, { bytes = null } = {}) {
  const answer = authorAnswer(parsed);
  if (answer.final || !answer.needsParent) return answer;
  const parentResult = await parentAgentResult(file, metaValue, parsed.agentId);
  if (parentResult.completed) {
    const now = await fs.readFile(file).catch(() => null);
    if (!bytes || !now || !now.equals(bytes)) return { ...answer, parentResult, transcriptChanged: true,
      reason: `${answer.reason}; the parent has recorded the Agent call as completed, but the transcript ${bytes ? "changed after it was read" : "was read without its bytes"}, so that record does not settle it: read it again` };
  }
  return { ...authorAnswer(parsed, { parentResult }), parentResult };
}

/**
 * Parses a transcript. Only structure is kept: the opening user texts (before the first assistant message; the
 * first of them is firstUser), later user texts (operator inputs; interruptions are also listed), every isMeta user
 * message (metaUserMessages: line, kind and source by classifyMetaText, sha256, length, the message it follows; its
 * text is kept only in memory, for the canary check, and never copied into a record; the notices after which the model
 * resumes a cut message are also listed in outputLimitNotices),
 * assistant messages with their blocks and stop reason, tool uses and results, and the attachment kinds.
 * Of the context attachments only facts are kept: tool names (loaded and deferred), whether a user e-mail is
 * present (never the address), the paths and kinds of instruction files (MEMORY.md, CLAUDE.md; never their
 * contents), whether the system prompt text names MEMORY.md, CLAUDE.md or a memory index (a plain text match:
 * the Plan system prompt names CLAUDE.md in a general rule), the system prompt's sha256 and guidance markers
 * (SYSTEM_PROMPT_GUIDANCE), the model ids of "model" attachments, the earliest record time, and the working directory.
 * Kept in memory only, for the audit (the canary scan and the context rules), never copied into a record: every attachment
 * record (attachmentRecords, each named by attachmentTypeName, with whether its record carries a stored rendering, rendered or
 * renderedInHumanTurn, and those renderings themselves as renderedContent, and for a credential_org its credentialOrgDefects, audit
 * rules v11), the texts next to tool results in a user record (toolResultSideTexts, classified like isMeta
 * texts), the assistant blocks of a type the audit does not read (unknownBlocks, for example a server tool's call or
 * result), and the wire copies of tool inputs (wireToolInputs; each tool use also carries its own as wire). malformedLines counts the lines that are not JSON (malformedLineNumbers lists them); tornTail says the last line
 * is such a line with no line break after it (a record still being written, or cut off). foreignRecords (M8.1 review, finding [6])
 * lists the records that are not the author's own: a user, assistant or attachment record without an agentId, of another agent than
 * the first one named (agentId), or not marked isSidechain, and a record of any other type that names another agent. Every record of
 * the 2,640 subagent transcripts under C:\Users\userx\.claude\projects (308,862 records, all of the three types, read 2026-09-27) names
 * the agent of its file and is a sidechain record; a transcript with a foreign record is not read as one author's (a nested or
 * another agent's SubagentHandback would otherwise count as the author's delivery, and its messages as the author's).
 */
export function parseTranscript(bytes) {
  const lines = bytes.toString("utf8").split("\n");
  const parsed = { records: 0, malformedLines: 0, malformedLineNumbers: [], tornTail: false, firstUser: null, openingUserTexts: [], laterUserTexts: [], metaUserTexts: 0, metaUserMessages: [], outputLimitNotices: [], interruptions: [],
    assistantMessages: [], toolUses: [], toolResults: new Map(), toolResultSideTexts: [], unknownBlocks: [], wireToolInputs: [],
    attachmentTypes: [], attachmentRecords: [], toolNames: null, deferredToolNames: null, instructionFiles: [], userEmailPresent: false,
    systemPromptMentions: { "MEMORY.md": false, "CLAUDE.md": false, "Memory Index": false }, workingDirectory: null, agentId: null, sessionId: null, cwd: null,
    systemPrompt: { snapshots: 0, sha256: null, sha256s: [], guidance: Object.fromEntries(SYSTEM_PROMPT_GUIDANCE.map(item => [item.key, false])) },
    modelAttachments: [], firstTimestamp: null, lastTimestamp: null, foreignRecords: [], compactions: [], contextPeak: { inputTokens: null, line: null, messagesWithUsage: 0 },
    // Audit rules v12 (M11a part B, M10b H7): every Claude Code build the records name (record.version), in order of first appearance.
    claudeCodeVersions: [] };
  const byId = new Map();
  const owners = [];
  const deferred = new Set();
  let lastAssistant = null;
  lines.forEach((line, lineIndex) => {
    if (!line.trim()) return;
    let record;
    try { record = JSON.parse(line); } catch {
      parsed.malformedLines += 1;
      parsed.malformedLineNumbers.push(lineIndex + 1);
      if (lineIndex === lines.length - 1) parsed.tornTail = true;
      return;
    }
    parsed.records += 1;
    parsed.agentId ??= typeof record.agentId === "string" ? record.agentId : null;
    parsed.sessionId ??= typeof record.sessionId === "string" ? record.sessionId : null;
    parsed.cwd ??= typeof record.cwd === "string" ? record.cwd : null;
    if (typeof record.version === "string" && !parsed.claudeCodeVersions.includes(record.version)) parsed.claudeCodeVersions.push(record.version);
    // Whose record it is (foreignRecords): every user, assistant and attachment record, and a record of any other type that names an agent.
    const typed = ["user", "assistant", "attachment"].includes(record.type);
    if (typed || typeof record.agentId === "string")
      owners.push({ line: lineIndex + 1, type: String(record.type), typed, agentId: typeof record.agentId === "string" ? record.agentId : null, isSidechain: record.isSidechain === true });
    if (typeof record.timestamp === "string" && Number.isFinite(Date.parse(record.timestamp))
      && (parsed.firstTimestamp === null || Date.parse(record.timestamp) < Date.parse(parsed.firstTimestamp))) parsed.firstTimestamp = record.timestamp;
    // v9 (H5): the latest record time, the end of the author's own time.
    if (typeof record.timestamp === "string" && Number.isFinite(Date.parse(record.timestamp))
      && (parsed.lastTimestamp === null || Date.parse(record.timestamp) > Date.parse(parsed.lastTimestamp))) parsed.lastTimestamp = record.timestamp;
    const message = record.message;
    // v9 (H4): Claude Code compacted the author's context. The boundary is a system record; the summary that replaced the
    // context is a user record marked isCompactSummary (Claude Code's own record, not operator input). Field names as in the
    // compaction records of this machine's Claude Code sessions (2026-09-28, 18 sessions; keys only were read).
    if (record.type === "system" && record.subtype === "compact_boundary") {
      const meta = record.compactMetadata && typeof record.compactMetadata === "object" ? record.compactMetadata : {};
      parsed.compactions.push({ kind: "boundary", line: lineIndex + 1, at: typeof record.timestamp === "string" ? record.timestamp : null,
        trigger: typeof meta.trigger === "string" ? meta.trigger : null, preTokens: Number.isFinite(meta.preTokens) ? meta.preTokens : null,
        postTokens: Number.isFinite(meta.postTokens) ? meta.postTokens : null });
      return;
    }
    if (record.type === "user" && record.isCompactSummary === true) {
      const text = userText(message?.content) ?? "";
      parsed.compactions.push({ kind: "summary", line: lineIndex + 1, at: typeof record.timestamp === "string" ? record.timestamp : null, sha256: sha256(text), length: text.length, text });
      return;
    }
    if (record.type === "user" && message?.role === "user") {
      const content = message.content;
      if (Array.isArray(content)) for (const block of content) {
        if (block?.type === "tool_result") parsed.toolResults.set(block.tool_use_id, { text: toolResultText(block.content), isError: block.is_error === true, line: lineIndex + 1 });
      }
      // The structured copy of a tool's result (toolUseResult) is scanned for the canary like the result text.
      if (record.toolUseResult !== undefined && Array.isArray(content)) {
        const id = content.find(block => block?.type === "tool_result")?.tool_use_id;
        const entry = id ? parsed.toolResults.get(id) : undefined;
        if (entry) entry.structured = record.toolUseResult;
      }
      const text = userText(content);
      const hasToolResult = Array.isArray(content) && content.some(block => block?.type === "tool_result");
      const hasText = typeof content === "string" || (Array.isArray(content) && content.some(block => block?.type === "text"));
      // Text next to tool results in the same record reached the author with them, but is none of their text: it is kept
      // apart (scanned for the canary; operator input unless it is a Claude Code notice). Real transcripts of 2026-09-26 have none.
      if (hasText && hasToolResult) {
        const side = text ?? "";
        const notice = classifyMetaText(side);
        parsed.toolResultSideTexts.push({ line: lineIndex + 1, kind: notice.kind, source: notice.source, sha256: sha256(side), length: side.length, text: side });
      }
      if (hasText && !hasToolResult) {
        if (record.isMeta === true) {
          parsed.metaUserTexts += 1;
          const notice = classifyMetaText(text ?? "");
          parsed.metaUserMessages.push({ line: lineIndex + 1, kind: notice.kind, source: notice.source, resume: notice.resume, cutOff: notice.cutOff, continues: notice.continues,
            sha256: sha256(text ?? ""), length: (text ?? "").length, afterMessage: lastAssistant, text: text ?? "" });
          if (notice.resume) parsed.outputLimitNotices.push({ line: lineIndex + 1, afterMessage: lastAssistant, kind: notice.kind });
        } else if (lastAssistant === null) {
          parsed.openingUserTexts.push({ text, line: lineIndex + 1 });
          parsed.firstUser ??= { text, line: lineIndex + 1 };
        } else {
          parsed.laterUserTexts.push({ line: lineIndex + 1, sha256: sha256(text ?? ""), length: (text ?? "").length, text: text ?? "" });
          if (INTERRUPTION_NOTICE.test(text ?? "")) parsed.interruptions.push({ line: lineIndex + 1, afterMessage: lastAssistant });
        }
      }
      return;
    }
    if (record.type === "assistant" && message?.role === "assistant") {
      const id = typeof message.id === "string" ? message.id : `line-${lineIndex + 1}`;
      lastAssistant = id;
      let entry = byId.get(id);
      if (!entry) { entry = { id, blocks: [], stopReason: null, model: message.model ?? null, apiError: false, firstLine: lineIndex + 1, lastLine: lineIndex + 1, versions: [] }; byId.set(id, entry); parsed.assistantMessages.push(entry); }
      if (record.isApiErrorMessage === true) entry.apiError = true;
      entry.lastLine = lineIndex + 1;
      // The Claude Code build that wrote each line of the message (record.version; null when a line names none): finalMessage.
      const version = typeof record.version === "string" ? record.version : null;
      if (!entry.versions.includes(version)) entry.versions.push(version);
      if (message.stop_reason !== null && message.stop_reason !== undefined) entry.stopReason = message.stop_reason;
      // v9 (M9 F3 item 4): the author's context, as the provider counted the prompt of this message (input, cache writes and
      // cache reads); the largest is the author's peak context. Numbers only.
      const usage = message.usage && typeof message.usage === "object" ? message.usage : null;
      if (usage) {
        const count = key => (Number.isFinite(usage[key]) ? usage[key] : 0);
        const prompt = count("input_tokens") + count("cache_creation_input_tokens") + count("cache_read_input_tokens");
        parsed.contextPeak.messagesWithUsage += 1;
        if (parsed.contextPeak.inputTokens === null || prompt > parsed.contextPeak.inputTokens) parsed.contextPeak = { ...parsed.contextPeak, inputTokens: prompt, line: lineIndex + 1 };
      }
      // Claude Code also keeps the tool inputs as sent on the wire (record.wireToolInputs, by tool_use id): scanned for the canary,
      // and a hand-back whose wire input differs from its recorded input is not taken as delivered (handbackCalls).
      const wire = record.wireToolInputs && typeof record.wireToolInputs === "object" ? record.wireToolInputs : null;
      if (wire) parsed.wireToolInputs.push({ line: lineIndex + 1, value: wire });
      for (const block of Array.isArray(message.content) ? message.content : []) {
        entry.blocks.push(block);
        if (block?.type === "tool_use") parsed.toolUses.push({ id: block.id, name: block.name, input: block.input ?? {}, message: id, line: lineIndex + 1,
          ...(wire && Object.hasOwn(wire, block.id) ? { wire: wire[block.id] } : {}) });
        else if (!ASSISTANT_BLOCK_TYPES.has(block?.type)) parsed.unknownBlocks.push({ message: id, line: lineIndex + 1, type: String(block?.type ?? typeof block), block });
      }
      return;
    }
    if (record.type === "attachment" && record.attachment && typeof record.attachment === "object") {
      const attachment = record.attachment;
      const type = attachmentTypeName(attachment.type);
      parsed.attachmentTypes.push(type);
      // rendered and renderedInHumanTurn: the rendering of the attachment Claude Code stored on the record, which it replays to the
      // model instead of rendering the attachment again (2.1.281 and 2.1.284, program text). Whether the record carries each is kept;
      // their contents are kept in memory only (renderedContent), for the canary scan, and never copied into a record.
      const stored = ["rendered", "renderedInHumanTurn"].filter(field => Object.hasOwn(record, field));
      parsed.attachmentRecords.push({ line: lineIndex + 1, type, attachment, rendered: stored.includes("rendered"), renderedInHumanTurn: stored.includes("renderedInHumanTurn"),
        renderedContent: stored.map(field => ({ field, value: record[field] })) });
      if (attachment.type === "prompt_snapshot") {
        if (Array.isArray(attachment.tools)) parsed.toolNames = attachment.tools.map(tool => (typeof tool === "string" ? tool : tool?.name)).filter(Boolean);
        const system = typeof attachment.systemPrompt === "string" ? attachment.systemPrompt : JSON.stringify(attachment.systemPrompt ?? "");
        for (const marker of Object.keys(parsed.systemPromptMentions)) if (system.includes(marker)) parsed.systemPromptMentions[marker] = true;
        // The system prompt as facts: its sha256 (every distinct one) and which guidance markers it has (never its text).
        if (attachment.systemPrompt !== undefined) {
          const digest = sha256(system);
          parsed.systemPrompt.snapshots += 1;
          parsed.systemPrompt.sha256 ??= digest;
          if (!parsed.systemPrompt.sha256s.includes(digest)) parsed.systemPrompt.sha256s.push(digest);
          for (const item of SYSTEM_PROMPT_GUIDANCE) if (system.includes(item.marker)) parsed.systemPrompt.guidance[item.key] = true;
        }
      }
      // The model Claude Code told the agent it runs on.
      if (attachment.type === "model") parsed.modelAttachments.push(typeof attachment.identity?.modelId === "string" ? attachment.identity.modelId : null);
      if (attachment.type === "session_context" && attachment.context && typeof attachment.context === "object" && "userEmail" in attachment.context)
        parsed.userEmailPresent = Boolean(attachment.context.userEmail);
      if (attachment.type === "environment" && typeof attachment.snapshot?.workingDirectory === "string") parsed.workingDirectory = attachment.snapshot.workingDirectory;
      // Tools listed by name only (loaded through ToolSearch before use): the running set of the deltas.
      if (attachment.type === "deferred_tools_delta") {
        for (const name of [...(attachment.addedNames ?? []), ...(attachment.readdedNames ?? [])]) if (typeof name === "string") deferred.add(name);
        for (const name of attachment.removedNames ?? []) deferred.delete(name);
        parsed.deferredToolNames = [...deferred].sort();
      }
      // Memory and instruction files (MEMORY.md, CLAUDE.md) reach an agent as "instructions" attachments:
      // only their paths and kinds are kept, never their contents.
      if (attachment.type === "instructions" && Array.isArray(attachment.files))
        for (const file of attachment.files) parsed.instructionFiles.push({ path: typeof file?.path === "string" ? file.path : null, type: typeof file?.type === "string" ? file.type : null });
    }
  });
  parsed.foreignRecords = owners.filter(item => item.agentId !== parsed.agentId || (item.typed && (item.agentId === null || !item.isSidechain)))
    .map(item => ({ line: item.line, type: item.type, agentId: item.agentId, isSidechain: item.isSidechain }));
  // Audit rules v11: each credential_org record judged against the shape Claude Code writes and the transcript's first organization
  // (credentialOrgDefects; the value is compared in memory only).
  const credentialOrgs = parsed.attachmentRecords.filter(item => item.type === CREDENTIAL_ORG_TYPE);
  const firstOrg = credentialOrgs.find(item => credentialOrgDefects(item).length === 0)?.attachment.organizationUuid ?? null;
  for (const item of credentialOrgs) item.credentialOrgDefects = credentialOrgDefects(item, firstOrg);
  return parsed;
}

/**
 * Review fix, chunk 3 (finding idx 6; implementation-log "M11b 第 3 次尝试准备 复核修复" 第 3 批): the attachment types besides "instructions" by
 * which Claude Code 2.1.284 puts a memory or instruction file into an agent's context (its program text, read only by the review): nested_memory
 * (a CLAUDE.md loaded for a path the agent read, rendered as guidance_loaded with the file's text; path, content: the file) and relevant_memories
 * (memory files recalled by relevance; memories: the files). Neither is in CONTEXT_ATTACHMENT_TYPES, so the per-request audit judges either
 * contamination; injectedInstructions counts them for the two deployment checks, which never run that audit on a probe. None of the 3,459
 * subagent transcripts on this machine (2026-10-01, types only) has either.
 * M12b preparation part A (ruling E18 (3); P0 evidence cc2186-comparison.md item 4): account_memory_recall, a type new in Claude Code 2.1.286
 * (rendered as an isMeta message: memories recalled for the account), whose only writer returns at once for a subagent (no transcript on this
 * machine has one). It carries no file list or path, so injectedInstructions counts each one as an injection whose content is not shown
 * (unreadableAttachments): only the two deployment checks get stricter (noInstructionFiles); no audit rule reads this list.
 */
export const MEMORY_ATTACHMENT_TYPES = Object.freeze(["nested_memory", "relevant_memories", "account_memory_recall"]);
/** A stored rendering that carries something (rendered, renderedInHumanTurn): not missing, null, false, "", [] or {}. */
const renderingCarries = value => !(value === undefined || value === null || value === false || value === ""
  || (Array.isArray(value) && value.length === 0) || (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0));
const storesRendering = item => (item.renderedContent ?? []).some(entry => renderingCarries(entry.value));
const stringOrNull = value => (typeof value === "string" ? value : null);

/**
 * M11b attempt 3 (owner decision Q3 (c)): the instruction files Claude Code injected into an agent's context ("instructions" attachments:
 * MEMORY.md, CLAUDE.md and the like), paths and kinds only (parseTranscript instructionFiles, never their contents), and the number of such
 * attachments whose file list cannot be read (files not an array: what they carried is not shown). A probe or self-test author of a blind run
 * must show none (verify-probes and verify-author-selftest, check noInstructionFiles); the per-request audit does not read this.
 * Review fix, chunk 3 (finding idx 6): also the files of the other attachment types that carry one (MEMORY_ATTACHMENT_TYPES; entries with
 * attachment naming the type: a nested_memory's path and its file's kind, each recalled memory's path and kind), and as unreadable an
 * instructions attachment whose file list is empty but whose record stores a rendering that carries something (Claude Code replays the stored
 * rendering, not the list: what it carried is not shown), a relevant_memories whose memories are not a list, or an empty list with such a
 * rendering. Entries of instructions attachments keep their shape ({ path, type }). M12b preparation part A (E18 (3)): each account_memory_recall
 * attachment counts as unreadable (it names no file).
 */
export function injectedInstructions(parsed) {
  const files = (parsed.instructionFiles ?? []).map(item => ({ path: item.path ?? null, type: item.type ?? null }));
  let unreadableAttachments = 0;
  for (const item of parsed.attachmentRecords ?? []) {
    const attachment = item.attachment;
    if (item.type === "instructions") {
      if (!Array.isArray(attachment?.files) || (attachment.files.length === 0 && storesRendering(item))) unreadableAttachments += 1;
    } else if (item.type === "nested_memory") {
      files.push({ path: stringOrNull(attachment?.path) ?? stringOrNull(attachment?.content?.path), type: stringOrNull(attachment?.content?.type), attachment: item.type });
    } else if (item.type === "relevant_memories") {
      if (!Array.isArray(attachment?.memories) || (attachment.memories.length === 0 && storesRendering(item))) unreadableAttachments += 1;
      else for (const memory of attachment.memories) files.push({ path: stringOrNull(memory?.path), type: stringOrNull(memory?.type), attachment: item.type });
    } else if (item.type === "account_memory_recall") {
      // M12b preparation part A (E18 (3)): no file list or path to show; what it carried is not shown, whatever its fields.
      unreadableAttachments += 1;
    }
  }
  return { files, unreadableAttachments, none: files.length === 0 && unreadableAttachments === 0 };
}

/**
 * Review fix, chunk 3 (finding idx 8): the context attachments Claude Code writes when it starts an agent, which are seen only in builds
 * that also record the instruction files they inject. On this machine (2026-10-01, types only) every subagent transcript of builds 2.1.266
 * to 2.1.284 (2,472) has all three, and every general-purpose and workflow-subagent one of them an instructions attachment (2,411 of 2,411;
 * Plan: none, 60 of 60); no transcript of builds 2.1.181 to 2.1.255 (987) has any of the three or an instructions attachment, although such
 * builds did put MEMORY.md before the model (the review found 2.1.229 main sessions editing it with no earlier read or record naming it,
 * which Claude Code refuses for a file it has not shown). Where they are missing, injectedInstructions finding nothing shows nothing: the
 * two deployment checks then do not pass (contextRecorded).
 */
export const CONTEXT_WITNESS_ATTACHMENT_TYPES = Object.freeze(["environment", "session_context", "prompt_snapshot"]);
/** Whether a parsed transcript records the context attachments of CONTEXT_WITNESS_ATTACHMENT_TYPES, and which it lacks. */
export function contextWitness(parsed) {
  const types = new Set(parsed.attachmentTypes ?? []);
  const missing = CONTEXT_WITNESS_ATTACHMENT_TYPES.filter(type => !types.has(type));
  return { recorded: missing.length === 0, missing };
}

const textOf = message => message.blocks.filter(block => block?.type === "text" && typeof block.text === "string").map(block => block.text).join("");
const hasToolUse = message => message.blocks.some(block => block?.type === "tool_use");
/** Whether a message calls SubagentHandback, and whether it calls any other tool (work, not a delivery). */
const callsHandback = message => message.blocks.some(block => block?.type === "tool_use" && block.name === HANDBACK_TOOL);
const callsOtherTool = message => message.blocks.some(block => block?.type === "tool_use" && block.name !== HANDBACK_TOOL);

/** Stop reasons of a message cut short by a limit: the output limit, or the context window filling up while the model wrote. */
export const TRUNCATING_STOP_REASONS = Object.freeze(["max_tokens", "model_context_window_exceeded"]);

/**
 * The Claude Code builds whose handling of a cut message was read in their program text (M8.1 review, finding [2]; the
 * claude.exe of each under C:\Users\userx\AppData\Roaming\Claude\claude-code, read only on 2026-09-27): a message the output
 * limit or the context window cut (stop reasons max_tokens, model_context_window_exceeded) makes Claude Code yield its own API
 * error message (apiError max_output_tokens: "... exceeded the N output token maximum", "... The model has reached its context
 * window limit."), which it either answers with its resume notice ("Output token limit hit. Resume directly ...", then the model
 * goes on) or, once its recoveries are used up, writes as the last message; a response cut off mid-stream after some output
 * (isApiErrorMessage with truncatedAfterOutput) is recovered with its mid-stream notices or leaves its API error message last.
 * All of these the harness recognizes (outputLimitNotices, CLAUDE_CODE_NOTICES; an API error message is never an answer). So in
 * these builds a last message saved without a stop reason and followed by none of them was not cut, and once the parent session
 * recorded the Agent call as completed it is the author's whole message. For another build this is not shown: its last message
 * without a stop reason is never published (finalMessage: completenessUnshown). A build is added here only after its program
 * text was read the same way. 2.1.284 (M10b step 0, read only on 2026-09-29 beside 2.1.281; evidence
 * output/lightweight-impl/M10b/step0/cc2184/cc2184-program-text.md): the same API error messages (max_tokens,
 * model_context_window_exceeded), the same recovery (the resume notice, or the error message written last once the recoveries
 * are used up; a thinking-only cut resumed without a notice), the same mid-stream finalization (an API error message with
 * truncatedAfterOutput, then the mid-stream notice, the rewrite form for a subagent) and the same notice texts, after renaming the
 * minified identifiers; what differs there is telemetry, a timing source and the wording of which mid-stream error text is picked.
 * 2.1.282 and 2.1.283 never ran on this machine and are not read.
 * 2.1.286 (audit rules v14; M12b preparation P0, program text read only on 2026-10-03 against the 2.1.284 baseline above; evidence
 * output/lightweight-impl/M12b/prep/cc2186/cc2186-comparison.md item 1 and cc2186-extracts.txt sections 1a, 1b, 1h, 1i, 1k; ruling E18 (2)):
 * the same two API error messages (each at the same count), the same predicates, the same resume and rewrite loops (at most 3), the same
 * notice texts (sha256 0c9631554ef6, c373e56926c4, c27dd7588be3) and the same API error message construction; a thinking-only cut now writes
 * the resume notice when a flag that is off by default is off (2.1.284 transcripts show that notice after such a cut too). Not read in a
 * transcript: no 2.1.286 message cut by max_tokens exists on this machine. A build not listed here (2.1.285 among them) is not read.
 */
export const CUT_HANDLING_CHECKED_VERSIONS = Object.freeze(["2.1.280", "2.1.281", "2.1.284", "2.1.286"]);
/** Whether every line of a message was written by a build in CUT_HANDLING_CHECKED_VERSIONS. */
export const cutHandlingShown = message => message.versions.length > 0 && message.versions.every(version => CUT_HANDLING_CHECKED_VERSIONS.includes(version));

/**
 * The assistant messages cut short: stop_reason max_tokens (or model_context_window_exceeded), or followed by a notice
 * after which Claude Code asks the model to resume (its "Output token limit hit" notice, or "Your response above was
 * cut off mid-stream. Resume directly"; a cut message can be saved with stop_reason null). The model then goes on in a
 * new message. cause: output_limit, stream_cut_resume, or the truncating stop reason.
 */
export function outputLimitCuts(parsed) {
  const noticed = new Map(parsed.outputLimitNotices.filter(item => item.afterMessage).map(item => [item.afterMessage, item.kind ?? "output_limit"]));
  return parsed.assistantMessages.map((message, index) => ({ message, index })).filter(({ message }) => TRUNCATING_STOP_REASONS.includes(message.stopReason) || noticed.has(message.id))
    .map(({ message, index }) => ({ id: message.id, index, stopReason: message.stopReason, resumed: noticed.has(message.id),
      cause: noticed.get(message.id) ?? (message.stopReason === "max_tokens" ? "output_limit" : message.stopReason), textBytes: Buffer.byteLength(textOf(message), "utf8"),
      toolUse: hasToolUse(message), lines: [message.firstLine, message.lastLine] }));
}

/**
 * The final assistant message: the last assistant message, its text blocks joined with nothing between
 * them (no byte is added), and its stop_reason. It is final only when it carries no tool use, has a
 * stop reason other than tool_use, and is not followed by Claude Code's output-limit notice (the author is
 * then resuming). More than one text block is a channel difference (recorded).
 * outputLimit: the earlier messages cut by the output limit (outputLimitCuts) and whether the final message
 * continues an answer a cut message began (a cut message with text, or a cut SubagentHandback call, after the author's last
 * call of another tool): then the final message is only the continuation of the answer. apiError: Claude Code wrote it (isApiErrorMessage).
 * cutOff: Claude Code's notices before the final message after which the author answered again (a message cut off
 * mid-stream and rewritten from the start, or withheld by a safety classifier); the final message is that new answer.
 * A last message saved without a stop reason (Claude Code can write a message's last line before its stop reason arrives) is
 * final only when options.parentResult shows that the parent session recorded the author's Agent call as completed
 * (parentAgentResult; finishedBy "parent_tool_result", otherwise needsParent). A quiet transcript alone is not enough: a
 * session that died in the middle of a message leaves the same shape, and its text may be the head of an answer
 * (blind-procedure.md section 5, M8.1). The parent's record shows that the author's run is over, not that the message is
 * whole (M8.1 review, finding [2]): that rests on the build that wrote it following every cut with a notice or its own API
 * error message, which is shown only for the builds in CUT_HANDLING_CHECKED_VERSIONS. A message written by another build is
 * finished but never an answer: final false, completenessUnshown (with ended, and the model and versions of the message).
 * finishedBy is "stop_reason" for a message with one. claudeCodeVersions: the builds that wrote the message's lines.
 */
export function finalMessage(parsed, { parentResult = null } = {}) {
  const last = parsed.assistantMessages.at(-1);
  if (!last) return { final: false, reason: "no assistant message" };
  const toolUse = hasToolUse(last);
  const textBlocks = last.blocks.filter(block => block?.type === "text" && typeof block.text === "string");
  if (toolUse || last.stopReason === "tool_use") return { final: false, reason: toolUse ? "the last message asks for a tool" : "the last message stopped for a tool", message: last.id };
  // Cut short and followed by Claude Code's notice: the author is asked to resume and goes on in a new message.
  if (parsed.outputLimitNotices.some(item => item.afterMessage === last.id))
    return { final: false, reason: "the last message was cut short and Claude Code asked the author to resume; the continuation is not written yet", message: last.id };
  // Any other Claude Code notice after which the model answers again (a cut-off rewrite, a withheld response, no visible output).
  const pending = (parsed.metaUserMessages ?? []).find(item => item.afterMessage === last.id && item.continues);
  if (pending) return { final: false, reason: `Claude Code asked the author to answer again after its last message (${pending.kind}); the new answer is not written yet`, message: last.id };
  let finishedBy = "stop_reason";
  if (!last.stopReason) {
    if (parentResult?.completed !== true)
      return { final: false, needsParent: true, message: last.id, reason: "the last message has no stop reason yet, and the parent session has not recorded the author's Agent call as completed" };
    finishedBy = "parent_tool_result";
    if (!cutHandlingShown(last)) return { final: false, completenessUnshown: true, ended: true, finishedBy, message: last.id, id: last.id, model: last.model, apiError: last.apiError === true,
      stopReason: null, claudeCodeVersions: last.versions, parentResult,
      reason: `the last message has no stop reason; the parent session recorded the author's Agent call as completed, so the author has finished, but the message was written by Claude Code `
        + `${last.versions.map(version => JSON.stringify(version)).join(", ")}, whose handling of a cut message has not been checked (only ${CUT_HANDLING_CHECKED_VERSIONS.join(", ")}): `
        + "that it is whole, not the head of a cut answer, is not shown" };
  }
  const finalIndex = parsed.assistantMessages.length - 1;
  // The author's last work before the final message: a call of a tool other than SubagentHandback. A cut message after it that
  // began answer text, or a cut SubagentHandback call (the report's beginning is in its input, M8.1 review), makes the final
  // message only the continuation of the answer, as authorAnswer reads a delivered hand-back.
  const lastWork = parsed.assistantMessages.reduce((found, message, index) => (index < finalIndex && callsOtherTool(message) ? index : found), -1);
  const cutBefore = outputLimitCuts(parsed).filter(cut => cut.index < finalIndex);
  const cutHandback = cut => callsHandback(parsed.assistantMessages[cut.index]);
  const continuation = cutBefore.some(cut => cut.index > lastWork && (cutHandback(cut) || (!callsOtherTool(parsed.assistantMessages[cut.index]) && cut.textBytes > 0)));
  const beforeFinal = new Set(parsed.assistantMessages.slice(0, finalIndex).map(message => message.id));
  const cutOff = (parsed.metaUserMessages ?? []).filter(item => item.cutOff && beforeFinal.has(item.afterMessage)).map(item => ({ kind: item.kind, line: item.line, afterMessage: item.afterMessage }));
  return { final: true, finishedBy, id: last.id, text: textBlocks.map(block => block.text).join(""), textBlocks: textBlocks.length, stopReason: last.stopReason, model: last.model,
    apiError: last.apiError === true, firstLine: last.firstLine, lastLine: last.lastLine, claudeCodeVersions: last.versions, ...(parentResult ? { parentResult } : {}),
    outputLimit: { cutBefore: cutBefore.map(cut => ({ id: cut.id, stopReason: cut.stopReason, cause: cut.cause, resumed: cut.resumed, textBytes: cut.textBytes, toolUse: cut.toolUse, handback: cutHandback(cut), lines: cut.lines })),
      notices: parsed.outputLimitNotices.length, continuation },
    cutOff };
}

/**
 * The models of a transcript's assistant messages (message.model, each counted) and of its "model" attachments,
 * judged against the expected author model: every assistant message and every model attachment must name it.
 * "<synthetic>" (Claude Code's own placeholder, for example an API error it wrote in place of an answer) never does.
 */
export function authorModels(parsed, expected) {
  const counts = {};
  for (const message of parsed.assistantMessages) { const model = message.model ?? "(none)"; counts[model] = (counts[model] ?? 0) + 1; }
  const attachments = [...new Set(parsed.modelAttachments.map(item => item ?? "(none)"))];
  const differing = [...new Set([...Object.keys(counts), ...attachments])].filter(model => model !== expected);
  return { expected: expected ?? null, assistantMessages: counts, attachments, differing, synthetic: counts[SYNTHETIC_MODEL] ?? 0,
    checked: typeof expected === "string", truthful: typeof expected === "string" ? differing.length === 0 && Object.keys(counts).length > 0 : null };
}

/**
 * The Claude Code session directory of a subagent transcript (<session>/subagents/agent-*.jsonl or
 * <session>/subagents/workflows/<runId>/agent-*.jsonl): where it saves a tool result too large for the conversation
 * (<session>/tool-results/<id>.txt, as every saved result of the 2026-09-26 transcripts shows). null for another path.
 */
export function transcriptSessionDirectory(file) {
  if (typeof file !== "string" || !file) return null;
  const at = file.search(/[\\/]subagents[\\/]/i);
  return at > 0 ? file.slice(0, at) : null;
}

/** Reads and parses one transcript; the sha256 is of the bytes parsed. */
export async function loadTranscript(file) {
  const bytes = await fs.readFile(file);
  ensure(bytes.length > 0, "EMPTY_TRANSCRIPT", `The transcript ${file} is empty.`);
  return { bytes, sha256: sha256(bytes), parsed: parseTranscript(bytes) };
}
