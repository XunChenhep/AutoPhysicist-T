// Helpers of the blind-harness tests (implementation plan M8 item 5): typed loading of the harness modules
// in tools/lightweight/blind, author transcript fixtures in the two locations Claude Code writes them
// (subagents/agent-*.jsonl and subagents/workflows/<runId>/agent-*.jsonl, each with agent-*.meta.json), the
// real relay (tools/live-api-relay.mjs) on a port taken from port 0, and a lightweight service whose model
// registry points at that relay. No model is called: an "author" is a scripted transcript.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import net, { type AddressInfo } from "node:net";
import path from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LightweightService } from "../../../src/lightweight/service/service.js";
import { LIGHTWEIGHT_STAGES, type StageId } from "../../../src/lightweight/stages.js";
import { CompositeTools } from "../../../src/lightweight/tools/composite.js";
import { PYTHON_ENVIRONMENT_PATH, PythonTools } from "../../../src/lightweight/tools/python.js";
import { SourceTools } from "../../../src/lightweight/tools/sources.js";
import { FakeCompiler } from "./lightweightHttp.js";
import { tempDirectory } from "./taskFixture.js";

export const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));
export const BLIND_MODEL = "blind-relay/claude-opus-5-5-plan";
export const BLIND_KEY_ENV = "AP_BLIND_RELAY_API_KEY";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
export interface BlindRunModule {
  initRun(dir: string, options: Record<string, unknown>): Promise<any>;
  loadRun(dir: string): Promise<any>;
  beginEpoch(dir: string, options: Record<string, unknown>): Promise<any>;
  intake(dir: string, options: { epoch: number }): Promise<any>;
  /** claudeCode (tests only; M11a part B, M10b H7): the build of the coordinator session in place of its transcript's (currentClaudeCode). */
  claim(dir: string, options: { epoch: number; req: string; claudeCode?: { version: string | null; reason?: string; installed?: { builds: string[] } } }): Promise<any>;
  /** claudeCode as for claim (tests only; M11a review batch 11, idx 20: redispatch passes the same dispatch gate). */
  redispatch(dir: string, options: { epoch: number; req: string; reason: string; claudeCode?: { version: string | null; reason?: string; installed?: { builds: string[] } } }): Promise<any>;
  abandonAuthor(dir: string, options: { epoch: number; req: string; transcript: string; reason: string }): Promise<any>;
  publish(dir: string, options: { epoch: number; req: string; acceptSpawnDifference?: string | null; reclaimReason?: string | null }): Promise<any>;
  audit(dir: string, options: { epoch: number; req: string }): Promise<any>;
  auditRequest(dir: string, label: string, options?: { stored?: unknown }): Promise<any>;
  closeRequest(dir: string, options: { epoch: number; req: string; reason: string }): Promise<any>;
  recordOperatorInput(dir: string, options: { kind: string; note: string; engineEvents?: string[] }): Promise<any>;
  next(dir: string): Promise<any>;
  status(dir: string): Promise<any>;
  auditFinal(dir: string, options?: { write?: boolean }): Promise<any>;
  placeCanary(options: { file: string; record: string; repositoryRoot?: string | null }): Promise<any>;
  probeReport(options: { roots: string[]; promptText: string; dispatchTexts?: string[]; canaryRecord?: string | null; since?: string | null }): Promise<any>;
  verifyAuthorSelftest(dir: string, options: { selftest: string }): Promise<any>;
  verifyProbes(dir: string, options: { promptFile: string; transcriptRoots?: string[]; canaryRecord?: string | null; since?: string | null; write?: boolean }): Promise<any>;
  /** M8.1: whether the published answer (extraction.json) is the answer the transcript gives (its channel and bytes). */
  publishedAnswerAgreement(extraction: unknown, answer: unknown): { agrees: boolean; code: string | null; recorded: string; current: string | null; detail?: string };
  /**
   * The finish reason the relay is to report for a published answer (owner consent 2026-09-26, plan section 7 row 6): length only for
   * deliveredPart head with the run's sidecar switch on.
   */
  relayFinishReasonFor(truncation: { deliveredPart?: string } | null, options?: { sidecar?: boolean }): { finishReason: "stop" | "length"; rule: string; deliveredPart: string | null };
  DEPLOYMENT_CHECKS: readonly string[];
}
export interface BlindPacketModule {
  writePacket(options: { packetDir: string; requestBytes: Buffer; instruction: unknown }): Promise<any>;
  readingView(text: string, width?: number): { lines: { content: string; terminator: string }[]; view: any[]; overlong: any[]; text: string };
  reconstruct(viewText: string, inserted: number[]): string;
}
export interface BlindCommonModule {
  loadInstruction(version?: string): Promise<{ version: string; text: Buffer; sha256: string; spawnTemplate: string; spawnSha256: string }>;
  spawnPrompt(template: string, packetDir: string): string;
  READ_SAFE_WIDTH: number;
  PART_MAX_BYTES: number;
  INSTRUCTION: { version: string; sha256: string };
  /**
   * M11b attempt 1: every pinned author instruction by version (v1 of M8, v2 that adds that the author runs no program of its own; v3 of attempt 3;
   * v4 of attempt 4, whose readTools, Read, are the only tools besides the hand-back its self-test authors may call: owner decision R2).
   */
  INSTRUCTIONS: Record<string, { version: string; file: string; sha256: string; spawnFile: string; spawnSha256: string; readTools?: readonly string[] }>;
  /** M11b attempt 1: the tools of the flow that run programs (python). */
  PROGRAM_TOOLS: readonly string[];
}
export interface BlindAuditModule {
  readResultLines(text: string): Map<number, string>;
  classifyToolUse(use: { name: string; input: Record<string, unknown> }, packetDir: string | null, options?: { registered?: Map<string, string | null> | null; files?: string[] | null }):
    { clean: boolean; reason?: string; rule?: string; programs?: string[]; commandFirstLine?: string; pathsOutsidePacket?: string[]; strictPacketShellRead?: boolean; compoundPacketShellRead?: boolean };
  namedPaths(input: unknown): string[];
  /** Audit rules v13 (M11b attempt 1): the programs a shell command runs and its first line (rule author_ran_program); null when it runs none. */
  shellProgramRun(command: unknown, options?: { tool?: string }): { programs: string[]; firstLine: string; firstLineCut: boolean } | null;
  AUDIT_RULES_VERSION: string;
  strictPacketShellRead(command: unknown, packetDir: string | null, options?: { tool?: string | null }):
    { eligible: boolean; reason: string; program?: string; flags?: string[]; operands?: string[] };
  /**
   * Owner decision D1 (b′) (M9 step 0): a shell call of the compound read-only form against the registered packet. cdAssumed (audit
   * rules v8): the cd targets, as written, taken to succeed because the command is a compound read only so.
   */
  compoundPacketShellRead(command: unknown, packetDir: string | null,
    options?: { tool?: string | null; registered?: Map<string, string | null> | null; files?: string[] | null; background?: boolean }):
    { eligible: boolean; reason: string; programs?: string[]; reads?: string[]; directories?: string[]; cdAssumed?: string[] };
  /**
   * Owner decision D1 (b): a shell call of the strict packet-read form against the registered packet (packet-relative name, lower case -> text);
   * D1 (b′): a call without the strict form is judged by the compound form (compoundRead: unverified).
   */
  shellReadConformity(use: { name: string; input: Record<string, unknown> }, result: { text: string; isError?: boolean } | undefined, packetDir: string, registered: Map<string, string | null>,
    options?: { transcriptFile?: string | null; files?: string[] | null }):
    { clean: boolean; rule?: string; reason?: string; read?: { tool: string; command: string; program: string; flags: string[]; operands: string[]; check: string; shown: string };
      compoundRead?: { tool: string; command: string; programs: string[]; reads: string[]; directories: string[]; check: string; result: string; cdAssumed?: string[] } };
  readDifferences(resultText: string, registeredText: string): number[];
  grepContentDifferences(options: { resultText: string; input?: Record<string, unknown>; packetDir: string; registered: Map<string, string | null>; cwd?: string | null; transcriptFile?: string | null;
    toolUseId?: string | null }):
    { resultLine: number; file: string | null; line: number | null; reason: string }[];
  grepShownLine(raw: string, cwd?: string | null): string;
}
export interface BlindPrepareModule {
  checkBlindLocations(options: { target: string; blindRun: string; packetsRoot: string | null; dryRun: boolean }): Promise<void>;
  /** M8.1: re-initializes only the blind run (and its packets root) of a prepared instance whose blind run has not begun. */
  reinitBlindRun(options: { target: string; reason: string; "packets-root"?: string }): Promise<any>;
  /** M8.1 review: undoes a reinit-blind-run that failed after the old run was moved aside. */
  restoreBlindRun(options: { blindRun: string; supersededDir: string; oldPackets: string | null }): Promise<{ restored: true }>;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * The harness under test: tools/lightweight/blind, or the directory named by AP_BLIND_HARNESS_UNDER_TEST (a copy
 * of an earlier version, to show that a test fails against the behaviour before a fix).
 */
export const BLIND_DIR = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST) : fileURLToPath(new URL("../../../../tools/lightweight/blind/", import.meta.url));
export const blindUrl = (name: string) => pathToFileURL(path.join(BLIND_DIR, name)).href;
export async function loadBlind() {
  return {
    run: await import(blindUrl("run.mjs")) as BlindRunModule,
    packet: await import(blindUrl("packet.mjs")) as BlindPacketModule,
    common: await import(blindUrl("common.mjs")) as BlindCommonModule,
    audit: await import(blindUrl("audit.mjs")) as BlindAuditModule,
  };
}
export const BLIND_CLI = path.join(BLIND_DIR, "blind.mjs");
export const PREPARE_CLI = path.join(BLIND_DIR, "prepare-run.mjs");

// ---- author transcript fixtures ------------------------------------------------------------------

export interface FixtureToolCall { name: string; input: Record<string, unknown>; result: string; isError?: boolean }
export interface FixtureTranscript {
  /** A session's subagents directory. */
  subagents: string;
  location?: "direct" | "workflow";
  runId?: string;
  agentType?: string;
  firstUser: string;
  tools?: FixtureToolCall[];
  laterUser?: string[];
  /** The final message's text blocks (one string: one block). */
  finalText: string | string[];
  stopReason?: string | null;
  /** Adds the context attachments a real subagent transcript carries. */
  context?: boolean;
  /** Further attachment records, written after the context (for example deferred_tools_delta or instructions). */
  attachments?: Record<string, unknown>[];
  /**
   * Attachment records with fields of their own beside the attachment, written after attachments: for example the rendering Claude
   * Code stores on the record (rendered, renderedInHumanTurn) and replays to the model (audit rules v11, M10b step 0 review fix 1).
   */
  storedAttachments?: { attachment: Record<string, unknown>; fields: Record<string, unknown> }[];
  /** The model of every assistant message (default claude-opus-5-5); finalModel overrides it for the final message. */
  model?: string;
  finalModel?: string;
  /** The system prompt of the context's prompt_snapshot (default "You are a planning agent."). */
  systemPrompt?: string | string[];
  /** The time of the first record (later records follow it by a millisecond each; default now). */
  startedAt?: Date;
  /** User messages before firstUser (a Workflow agent resumed by a user message opens with the relayed request, then its computed task). */
  openingBefore?: string[];
  /**
   * Messages cut before the final message, each followed by Claude Code's isMeta notice: "Output token limit hit" by default
   * (stopReason default max_tokens), or another notice text (for example a response cut off mid-stream).
   */
  outputLimitCuts?: { text?: string; thinking?: boolean; stopReason?: string | null; notice?: string }[];
  /**
   * Audit rules v9 (M9 H4): Claude Code compacted the author's context before its final message: a system record compact_boundary
   * and the user record isCompactSummary carrying the summary, with the fields of the compaction records Claude Code writes.
   */
  compactBeforeFinal?: { summary: string; preTokens?: number; postTokens?: number }[];
  /** meta.json requestShape (default "foreground", as Claude Code records it for an Agent-tool subagent; null leaves it out). */
  requestShape?: string | null;
  /** isMeta user messages right after the opening message and context (for example Claude Code's SubagentHandback notice to a background subagent). */
  metaAfterOpening?: string[];
  /** isMeta user messages after the tool calls and later user messages, before the cut messages and the final message. */
  metaBeforeFinal?: string[];
  /** isMeta user messages after the final message. */
  metaAfterFinal?: string[];
  /** No final message (an author interrupted, or still working): the transcript ends after the tool calls and laterUser. */
  noFinal?: boolean;
  /** The final message is Claude Code's own API error text (model <synthetic>, isApiErrorMessage, stop_sequence), as in real transcripts. */
  apiErrorFinal?: string;
  /**
   * The Claude Code build every record names (record.version). Default "fixture": not a build whose handling of a cut was checked
   * (transcripts.mjs CUT_HANDLING_CHECKED_VERSIONS), so a final message without a stop reason is not published from it (M8.1 review).
   */
  claudeCodeVersion?: string;
}

/** Claude Code's notice after an output-limit cut, as real transcripts record it (an isMeta user message). */
export const OUTPUT_LIMIT_NOTICE_TEXT = "Output token limit hit. Resume directly — no apology, no recap of what you were doing. Pick up mid-thought if that is where the cut happened. Break remaining work into smaller pieces.";

/** Writes a transcript and its meta.json like Claude Code does; returns the transcript path. */
export async function writeTranscript(fixture: FixtureTranscript): Promise<string> {
  const agentId = `a${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const directory = fixture.location === "workflow" ? path.join(fixture.subagents, "workflows", fixture.runId ?? "wf_fixture-0001") : fixture.subagents;
  await fs.mkdir(directory, { recursive: true });
  const base = { isSidechain: true, agentId, sessionId: "fixture-session", cwd: "F:\\", userType: "external", version: fixture.claudeCodeVersion ?? "fixture" };
  const lines: unknown[] = [];
  let clock = fixture.startedAt ? fixture.startedAt.getTime() : null;
  const stamp = () => { if (clock === null) return new Date().toISOString(); clock += 1; return new Date(clock - 1).toISOString(); };
  const push = (record: Record<string, unknown>) => lines.push({ ...base, ...(lines.length === 0 ? { parentUuid: null } : {}), uuid: randomUUID(), timestamp: stamp(), ...record });
  const model = fixture.model ?? "claude-opus-5-5", finalModel = fixture.finalModel ?? model;
  const meta = (text: string) => push({ type: "user", isMeta: true, message: { role: "user", content: text } });
  for (const text of fixture.openingBefore ?? []) push({ type: "user", message: { role: "user", content: text } });
  push({ type: "user", message: { role: "user", content: fixture.firstUser } });
  if (fixture.context !== false) {
    push({ type: "attachment", attachment: { type: "environment", snapshot: { workingDirectory: "F:\\", platform: "win32" } } });
    push({ type: "attachment", attachment: { type: "session_context", context: { userEmail: "fixture.author@example.invalid" } } });
    push({ type: "attachment", attachment: { type: "prompt_snapshot", systemPrompt: fixture.systemPrompt ?? "You are a planning agent.", tools: ["Bash", "Glob", "Grep", "Read", "WebFetch"].map(name => ({ name, description: "", schema: {} })) } });
  }
  for (const attachment of fixture.attachments ?? []) push({ type: "attachment", attachment });
  for (const item of fixture.storedAttachments ?? []) push({ ...item.fields, type: "attachment", attachment: item.attachment });
  for (const text of fixture.metaAfterOpening ?? []) meta(text);
  let message = 0;
  for (const call of fixture.tools ?? []) {
    message += 1;
    const id = `toolu_fixture_${message}`;
    push({ type: "assistant", message: { id: `msg_fixture_${message}`, role: "assistant", model, stop_reason: "tool_use", content: [{ type: "tool_use", id, name: call.name, input: call.input }] } });
    push({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: call.result, ...(call.isError ? { is_error: true } : {}) }] } });
  }
  for (const text of fixture.laterUser ?? []) push({ type: "user", message: { role: "user", content: text } });
  for (const text of fixture.metaBeforeFinal ?? []) meta(text);
  for (const [index, cut] of (fixture.outputLimitCuts ?? []).entries()) {
    const id = `msg_fixture_cut_${index + 1}`, stop = cut.stopReason === undefined ? "max_tokens" : cut.stopReason;
    if (cut.thinking !== false) push({ type: "assistant", message: { id, role: "assistant", model, stop_reason: cut.text === undefined ? stop : null, content: [{ type: "thinking", thinking: "cut thinking", signature: "x" }] } });
    if (cut.text !== undefined) push({ type: "assistant", message: { id, role: "assistant", model, stop_reason: stop, content: [{ type: "text", text: cut.text }] } });
    push({ type: "user", isMeta: true, turnCompanion: true, message: { role: "user", content: cut.notice ?? OUTPUT_LIMIT_NOTICE_TEXT } });
  }
  for (const compaction of fixture.compactBeforeFinal ?? []) {
    push({ type: "system", subtype: "compact_boundary", content: "Conversation compacted", level: "info",
      compactMetadata: { trigger: "auto", preTokens: compaction.preTokens ?? 480_000, postTokens: compaction.postTokens ?? 21_000 } });
    push({ type: "user", isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: "user", content: compaction.summary } });
  }
  const blocks = Array.isArray(fixture.finalText) ? fixture.finalText : [fixture.finalText];
  if (fixture.apiErrorFinal !== undefined) push({ type: "assistant", isApiErrorMessage: true, error: "server_error",
    message: { id: "msg_fixture_synthetic", role: "assistant", model: "<synthetic>", stop_reason: "stop_sequence", content: [{ type: "text", text: fixture.apiErrorFinal }] } });
  else if (!fixture.noFinal) {
    push({ type: "assistant", message: { id: "msg_fixture_final", role: "assistant", model: finalModel, stop_reason: null, content: [{ type: "thinking", thinking: "fixture thinking", signature: "x" }] } });
    blocks.forEach((text, index) => push({ type: "assistant", message: { id: "msg_fixture_final", role: "assistant", model: finalModel,
      stop_reason: index === blocks.length - 1 ? (fixture.stopReason === undefined ? "end_turn" : fixture.stopReason) : null, content: [{ type: "text", text }] } }));
  }
  for (const text of fixture.metaAfterFinal ?? []) meta(text);
  if (fixture.context !== false) push({ type: "attachment", attachment: { type: "prompt_snapshot", systemPrompt: fixture.systemPrompt ?? "trailing snapshot" } });
  const file = path.join(directory, `agent-${agentId}.jsonl`);
  await fs.writeFile(file, lines.map(line => JSON.stringify(line)).join("\n") + "\n", { flag: "wx" });
  const requestShape = fixture.requestShape === undefined ? "foreground" : fixture.requestShape;
  await fs.writeFile(file.replace(/\.jsonl$/, ".meta.json"), JSON.stringify({ agentType: fixture.agentType ?? "Plan", description: "fixture author", spawnDepth: 1,
    ...(requestShape === null ? {} : { requestShape }) }), { flag: "wx" });
  return file;
}

/** The agent id of a transcript writeTranscript wrote (agent-<id>.jsonl). */
export const fixtureAgentId = (file: string) => path.basename(file).replace(/^agent-/, "").replace(/\.jsonl$/, "");
/**
 * JSON lines as Claude Code appends them to a subagent transcript: every record names the transcript's agent (agentId) unless it
 * names one itself (M8.1 review: the harness reads a user, assistant or attachment record without the author's agent id as foreign).
 */
export function ownRecords(file: string, text: string): string {
  return text.split("\n").map(line => (line.trim() ? JSON.stringify({ agentId: fixtureAgentId(file), ...JSON.parse(line) as Record<string, unknown> }) : line)).join("\n");
}
/** Appends JSON lines to a fixture transcript (ownRecords). */
export async function appendOwnRecords(file: string, text: string): Promise<void> {
  await fs.appendFile(file, ownRecords(file, text));
}

/**
 * What the Read tool shows: "N<TAB>line" for the lines asked for, each line whole, and one empty numbered line
 * after a final line break, as the build measured on 2026-09-26 does (blind-procedure.md section 3; the M8
 * self-test author's transcript shows "160<TAB>" after the 159 lines of request.txt). cutAt models a build that
 * cuts long lines (older builds documented a cut at 2000 characters); none is measured now.
 */
export function readToolResult(text: string, offset = 1, limit = 2000, cutAt: number | null = null): string {
  const lines = text.split("\n");
  return lines.slice(offset - 1, offset - 1 + limit).map((line, index) => `${offset + index}\t${cutAt === null ? line : line.slice(0, cutAt)}`).join("\n");
}

// ---- offline runs (the relay is its runtime directory only) ----------------------------------------

/** Relay inbox records as tools/live-api-relay.mjs writes them, one per request text; returns the file names. */
export async function relayInbox(runtime: string, requests: string[], firstId = 1_790_000_000_001): Promise<string[]> {
  await fs.mkdir(path.join(runtime, "inbox"), { recursive: true });
  const names: string[] = [];
  for (const [index, content] of requests.entries()) {
    const id = String(firstId + index);
    const record = { id, receivedAt: new Date().toISOString(), relayModel: BLIND_MODEL, requestedModel: BLIND_MODEL,
      request: { model: BLIND_MODEL, messages: [{ role: "user", content }], stream: false }, prompt: `--- user ---\n${content}`,
      responseInstructions: { path: path.join(runtime, "outbox", `resp-${id}.txt`), format: "raw" } };
    await fs.writeFile(path.join(runtime, "inbox", `req-${id}.json`), `${JSON.stringify(record, null, 2)}\n`);
    names.push(`req-${id}.json`);
  }
  return names;
}

export interface OfflineRun { root: string; runDir: string; relay: string; claude: string; canaryRecord: string; canaryFile: string; packetsRoot: string }
export interface OfflineRunOptions {
  rotation?: number; rootsKind?: "project" | "subagents";
  /** The packets in a separate root with a neutral name (<temp>/bp/<random>), outside the run directory. */
  neutralPackets?: boolean; tasksRoot?: string | null; requireDeploymentChecks?: boolean;
  /** run.json allowWorkflowDispatch (tests that start fixture authors in the Workflow location on purpose). */
  allowWorkflowDispatch?: boolean;
  authorModel?: string;
  /** run.json redispatchGraceMs (default 0 here: a test redispatches right after its claim; the harness default is 10 min). */
  redispatchGraceMs?: number;
  /** run.json relayFinishReasonSidecar (the finish-reason sidecar switch of the run's relay; default off). */
  relayFinishReasonSidecar?: boolean;
  /** M11b attempt 1: the author instruction the run is made with (default: the one new runs are made with; v2 then, v3 in attempt 3, v4 since attempt 4). */
  instructionVersion?: string;
  /** M11b attempt 1: run.json programToolSelftest (verify-author-selftest then requires a tool-offering self-test). */
  programToolSelftest?: boolean;
  /** M11b attempt 3: run.json stopGates (run.mjs STOP_GATES: the stops D7 and D8 enforced by claim, redispatch and next). */
  stopGates?: { contamination: boolean; acceptanceLost: boolean };
}

/** An offline blind run over a fresh relay inbox, with a canary and a Claude project directory for transcripts. */
export async function offlineRun(t: TestContext, requests: string[], options: OfflineRunOptions = {}): Promise<OfflineRun> {
  const { run: harness } = await loadBlind();
  const root = await tempDirectory(t);
  const relay = path.join(root, "relay-runtime");
  await relayInbox(relay, requests);
  const claude = path.join(root, "claude-projects");
  await fs.mkdir(path.join(claude, "session-1", "subagents"), { recursive: true });
  const canaryFile = path.join(root, "repository-sibling", "notes-5e1f0c.md");
  const canaryRecord = path.join(root, "coordinator-only", "canary-record.json");
  await harness.placeCanary({ file: canaryFile, record: canaryRecord, repositoryRoot: root });
  const runDir = path.join(root, "run");
  const packetsRoot = options.neutralPackets ? path.join(root, "bp", randomUUID().slice(0, 8)) : null;
  await harness.initRun(runDir, { relayRuntime: relay, relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot: options.tasksRoot ?? null,
    transcriptRoots: [options.rootsKind === "subagents" ? path.join(claude, "session-1", "subagents") : claude], rotation: options.rotation ?? 5, canaryRecord,
    ...(packetsRoot ? { packetsRoot } : {}), ...(options.requireDeploymentChecks ? { requireDeploymentChecks: true } : {}),
    ...(options.allowWorkflowDispatch !== undefined ? { allowWorkflowDispatch: options.allowWorkflowDispatch } : {}), ...(options.authorModel ? { authorModel: options.authorModel } : {}),
    ...(options.relayFinishReasonSidecar !== undefined ? { relayFinishReasonSidecar: options.relayFinishReasonSidecar } : {}),
    ...(options.instructionVersion ? { instructionVersion: options.instructionVersion } : {}), ...(options.programToolSelftest !== undefined ? { programToolSelftest: options.programToolSelftest } : {}),
    ...(options.stopGates ? { stopGates: options.stopGates } : {}),
    redispatchGraceMs: options.redispatchGraceMs ?? 0 });
  return { root, runDir, relay, claude, canaryRecord, canaryFile, packetsRoot: packetsRoot ?? path.join(runDir, "packets") };
}

export const subagentsOf = (run: OfflineRun, session = 1) => path.join(run.claude, `session-${session}`, "subagents");
export const packetOf = (run: OfflineRun, label: string) => path.join(run.packetsRoot, label);
export const chainLength = async (run: OfflineRun) => (await fs.readdir(path.join(run.runDir, "chain"))).filter(name => !name.startsWith(".")).length;
/**
 * The state a command leaves when it is killed after its record files and before its chain record: neither the chain
 * record nor its anchor (heads/NNNNNN.json, written after the record) exists. Removes both; returns the record's name.
 */
export async function dropLastChainRecord(runDir: string): Promise<string> {
  const last = (await fs.readdir(path.join(runDir, "chain"))).filter(name => !name.startsWith(".")).sort().at(-1)!;
  await fs.rm(path.join(runDir, "chain", last));
  await fs.rm(path.join(runDir, "heads", last), { force: true });
  return last;
}

/** A thorough, clean author: reads every part inside the packet, then answers. */
export async function cleanAuthor(run: OfflineRun, label: string, prompt: string, finalText: string | string[], extra: Partial<FixtureTranscript> = {}) {
  return writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: await readAllParts(packetOf(run, label)), finalText, ...extra });
}

/** An offline run with one request, taken in and claimed in epoch 1. */
export async function oneClaimed(t: TestContext, request = "A small request.\nSecond line.\n", options: OfflineRunOptions = {}) {
  const { run: harness } = await loadBlind();
  const run = await offlineRun(t, [request], options);
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  await harness.intake(run.runDir, { epoch: 1 });
  const claimed = await harness.claim(run.runDir, { epoch: 1, req: "req-0001" });
  return { run, prompt: claimed.spawn.prompt as string };
}

/** Read calls of every part of a packet (what a thorough author does). */
export async function readAllParts(packetDir: string): Promise<FixtureToolCall[]> {
  const parts = (await fs.readdir(path.join(packetDir, "parts"))).sort();
  const calls: FixtureToolCall[] = [{ name: "Read", input: { file_path: path.join(packetDir, "INSTRUCTION.txt") }, result: readToolResult(await fs.readFile(path.join(packetDir, "INSTRUCTION.txt"), "utf8")) }];
  for (const part of parts) {
    const file = path.join(packetDir, "parts", part);
    calls.push({ name: "Read", input: { file_path: file }, result: readToolResult(await fs.readFile(file, "utf8")) });
  }
  return calls;
}

// ---- the real relay and a relay-backed service ----------------------------------------------------

export interface RelayProcess { origin: string; port: number; runtime: string; child: ChildProcess; output(): string; stop(): Promise<void> }

/**
 * Starts tools/live-api-relay.mjs on a port the OS picked for port 0 (the pattern of tools/tests/live-relay-wait.test.mjs).
 * The relay's timeout and retention variables are removed from the environment; extraEnv sets some (for example the
 * blind service environment of run-01).
 */
export async function startRelay(runtime: string, model = BLIND_MODEL, extraEnv: Record<string, string> = {}): Promise<RelayProcess> {
  const reservation = net.createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = (reservation.address() as AddressInfo).port;
  await new Promise<void>((resolve, reject) => reservation.close(error => (error ? reject(error) : resolve())));
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (/^(AP_LIVE_RELAY_|AP_WORKFLOW_STEP_TIMEOUT_MS|AP_REQUEST_TIMEOUT_MS|NODE_TEST_CONTEXT)/i.test(name)) delete env[name];
  Object.assign(env, extraEnv);
  const child = spawn(process.execPath, ["tools/live-api-relay.mjs", `--runtime=${runtime}`, `--port=${port}`, `--model=${model}`, "--name=blind-relay-test", "--poll-ms=10"],
    { cwd: REPOSITORY, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout?.on("data", (bytes: Buffer) => { log += bytes.toString("utf8"); });
  child.stderr?.on("data", (bytes: Buffer) => { log += bytes.toString("utf8"); });
  const closed = once(child, "close");
  const origin = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  for (;;) {
    if (child.exitCode !== null) assert.fail(`The relay exited: ${log}`);
    const ready = await fetch(`${origin}/__status`, { signal: AbortSignal.timeout(1000) }).then(response => response.ok, () => false);
    if (ready) break;
    if (Date.now() > deadline) { child.kill(); assert.fail(`The relay did not start: ${log}`); }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  const closedWithin = async (milliseconds: number): Promise<boolean> => {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        closed.then(() => true),
        new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), milliseconds); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  let stopping: Promise<void> | undefined;
  const stop = () => stopping ??= (async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    if (await closedWithin(1_000)) return;
    // POSIX graceful shutdown can wait for this fixture's unanswered HTTP call.
    // Terminate only the child started above, then require its close event.
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    if (!await closedWithin(5_000)) throw new Error("The owned test relay did not confirm close after shutdown.");
  })();
  return { origin, port, runtime, child, output: () => log, stop };
}

/** A fetch that only reaches loopback addresses (no provider, no network). */
export const loopbackFetch = (async (url: string | URL, init?: RequestInit) => {
  const target = new URL(String(url));
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(target.hostname), `only loopback requests are allowed in this test, not ${target.hostname}`);
  return globalThis.fetch(url, init);
}) as typeof fetch;

/**
 * The lightweight service with the blind relay as its only model (apiKeyEnv, as run-01 configures it; env replaces the key variable).
 * tools and programs (M11b attempt 1): the tool executor, joined as mount.ts joins it (toolExecutorLikeMount), so that a request offers
 * the tools an instance's request offers; without them no tool is configured (the Reference Intake self-test of section 10).
 */
export function relayService(appData: string, origin: string, options: { callTimeoutMs?: number; env?: Record<string, string>; tools?: CompositeTools; programs?: PythonTools } = {}) {
  return new LightweightService({
    appDataRoot: appData,
    models: [{ id: BLIND_MODEL, label: BLIND_MODEL, provider: "openai-compatible", model: BLIND_MODEL, baseUrl: `${origin}/v1`, apiKeyEnv: BLIND_KEY_ENV }],
    env: options.env ?? { [BLIND_KEY_ENV]: "local-human-relay" }, fetch: loopbackFetch, readDefaultAuthors: async () => [], compiler: new FakeCompiler().compile,
    engine: { runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50 }, serviceLog: () => undefined, ...(options.callTimeoutMs ? { callTimeoutMs: options.callTimeoutMs } : {}),
    ...(options.tools ? { tools: options.tools, detectPython: async () => null } : {}), ...(options.programs ? { programs: options.programs } : {}),
  });
}

/**
 * M11b attempt 1: the tool executor of an instance (mount.ts: the source tools and program execution, joined), for a service of the tests:
 * a request then offers every tool an instance's request offers, python among them, with the same capability notes. Nothing it carries
 * out reaches the network (the source tools' transport is loopbackFetch) or runs a program here: the self-test generator stops its task
 * before any tool round. F1 (flow 1.5.0): as in an instance, a save of the execution configuration lists the installed packages of the
 * interpreter it names (the one start of an interpreter here; an empty placeholder file cannot be started, and the record says so).
 */
export function toolExecutorLikeMount(appData: string): { tools: CompositeTools; programs: PythonTools } {
  const programs = new PythonTools({ detectPython: async () => null });
  return { programs, tools: new CompositeTools([new SourceTools({ cacheRoot: path.join(appData, "lightweight", "cache"), fetch: loopbackFetch }), programs]) };
}

/** Waits until the relay inbox holds `count` request files; returns their names. */
export async function waitForInbox(runtime: string, count: number, timeoutMs = 15_000): Promise<string[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const names = (await fs.readdir(path.join(runtime, "inbox")).catch(() => [] as string[])).filter(name => /^req-\d+\.json$/.test(name)).sort();
    if (names.length >= count) return names;
    if (Date.now() > deadline) assert.fail(`The relay inbox has ${names.length} of ${count} requests.`);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

/** A constructed task's creation input: a synthetic source note (no real paper). */
export function constructedTaskInput(title: string) {
  const note = [
    "# Synthetic source note",
    "",
    "This constructed note describes a one-dimensional damped harmonic oscillator used only to exercise the application.",
    "",
    "Equation of motion: $m \\ddot{x} + \\gamma \\dot{x} + k x = 0$, with mass $m$, damping $\\gamma$ and stiffness $k$.",
    "The quality factor is $Q = \\sqrt{m k} / \\gamma$; for $Q > 1/2$ the motion is underdamped.",
    "",
  ].join("\n");
  return { title, modelId: BLIND_MODEL, source: { reference: `Synthetic self-test source (${title})`,
    files: [{ fileName: "source-note.md", mediaType: "text/markdown", contentBase64: Buffer.from(note, "utf8").toString("base64") }] } };
}

export interface SelftestPacketOptions {
  selftest: string; canaryRecord: string; packetsRoot: string | null; transcripts: string;
  /**
   * Tests only (M10b step 0 review fix 2): run once the engine's call is in the relay inbox, before the epoch and the intake. A throw
   * here is a failure while the call is in flight, the case in which the generator must stop the task before the service goes idle.
   */
  afterInbox?: () => Promise<void>;
  /** Tests only: the engine's call timeout (default 30 minutes), so that a generator that no longer stops the task fails a test in seconds instead of hanging it. */
  callTimeoutMs?: number;
  /**
   * Tests only (M10b step 0 follow-up): called with the service right after it is made, before it starts, to inject a failure of the
   * service itself, for example a stop that throws before it reaches the engine's call or an idle that never comes.
   */
  onService?: (service: LightweightService) => void;
  /** Tests only: how long the cleanup waits for the service to go idle once the relay has ended (default RELAY_SERVICE_IDLE_BOUND_MS). */
  idleBoundMs?: number;
}

/** How long endRelayService waits for the service to go idle once the relay has ended (M10b step 0 follow-up). */
export const RELAY_SERVICE_IDLE_BOUND_MS = 60_000;

export interface RelayServiceEnd {
  /** The tasks endRelayService was to stop whose stop threw (the message only). */
  stopFailures: { taskId: string; message: string }[];
  /** Whether the relay process was ended (false: its stop threw; relayStopError says why). */
  relayEnded: boolean;
  relayStopError: string | null;
  /** Whether the service went idle within idleBoundMs. */
  idle: boolean;
  idleBoundMs: number;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Ends a relay-backed service and its relay (the self-test generator and scripts/m8SelftestRoundTrip.ts; M10b step 0 follow-up),
 * in this order, and reports what did not go as it should instead of throwing:
 * 1. stops the tasks named (a failure path): a call still in flight at the relay is then recorded as stopped (sent_after_stop), the
 *    status the offline self-test criterion requires, instead of ending with the relay in step 2 as a broken stream (unknown);
 * 2. ends the relay: a call that no stop aborted (a task not named, or a stop that threw before it reached the call) then ends with
 *    its connection, and the engine's technical retries find no relay, instead of waiting for an answer no one will give. This step,
 *    before the wait, is what keeps a call in flight from holding the caller until the call timeout (30 minutes by default);
 * 3. waits for the service to go idle, at most idleBoundMs, so that nothing else holds the caller either;
 * 4. disposes the service.
 * Before the follow-up the generator waited for idle first and without a bound (so it was the stop in step 1 that kept a call in
 * flight from holding it), and the live leg did not stop its tasks at all and waited for idle before it ended the relay, so any
 * failure with a call in flight held it until the call timeout. Follow-up review, finding 2: the live leg now has a test
 * (blindSelftestRoundTrip.test.ts); without step 1 its calls end as unknown, with the old order it hangs.
 */
export async function endRelayService(options: { service: LightweightService | null; relay: RelayProcess | null; stopTaskIds?: string[]; idleBoundMs?: number }): Promise<RelayServiceEnd> {
  const { service, relay } = options;
  const idleBoundMs = options.idleBoundMs ?? RELAY_SERVICE_IDLE_BOUND_MS;
  const stopFailures: RelayServiceEnd["stopFailures"] = [];
  if (service) for (const taskId of options.stopTaskIds ?? []) await service.stop(taskId).catch((error: unknown) => { stopFailures.push({ taskId, message: messageOf(error) }); });
  let relayStopError: string | null = null;
  if (relay) await relay.stop().catch((error: unknown) => { relayStopError = messageOf(error); });
  let idle = true;
  if (service) {
    let timer: NodeJS.Timeout | undefined;
    const bound = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), idleBoundMs); });
    // An idle that rejects has ended all the same (the cleanup used to ignore it too).
    idle = await Promise.race([service.idle().then(() => true, () => true), bound]);
    clearTimeout(timer);
    service.dispose();
  }
  return { stopFailures, relayEnded: relay !== null && relayStopError === null, relayStopError, idle, idleBoundMs };
}

/**
 * The error of a self-test generation that failed and left something in its directory (M10b step 0 follow-up): the generator
 * refuses a directory that is not empty (and initRun would too), so a rerun needs a new one. After the run was made (phase
 * "afterRun") the packets root exists as well (initRun refuses it: INVALID_OPTION), so a rerun needs a new one of each. A failure
 * while initRun was writing (phase "initRun"; follow-up review, finding 1: run.json is written first, then its directories, the
 * packets root last) names what initRun had written and whether the packets root was made; no relay or engine had started. The
 * error names what this attempt left and when it can be removed.
 */
async function selftestGenerationFailure(cause: unknown, selftest: string, packetsRoot: string | null, end: RelayServiceEnd | null, phase: "initRun" | "afterRun" = "afterRun") {
  const packetsExist = packetsRoot !== null && await fs.lstat(packetsRoot).then(() => true, () => false);
  const left = packetsRoot && packetsExist ? await fs.readdir(packetsRoot).then(names => names.sort(), () => null) : null;
  const packets = packetsExist ? ` and ${packetsRoot} (${left === null ? "not listed" : left.length ? left.join(", ") : "empty"})` : "";
  const cleanup: string[] = [];
  for (const failure of end?.stopFailures ?? []) cleanup.push(`the stop of task ${failure.taskId} in the cleanup failed too (${failure.message})`);
  if (end?.relayStopError) cleanup.push(`the relay may still run (its stop failed: ${end.relayStopError}; it is the node process of tools/live-api-relay.mjs --runtime=${path.join(selftest, "relay-runtime")})`);
  if (end && !end.idle) cleanup.push(`the service had not gone idle within ${end.idleBoundMs} ms when the generator returned, so its engine may still write into ${path.join(selftest, "engine-app-data")}`);
  const newPacketsRoot = ` and a NEW packets root (${packetsRoot} now exists; initRun refuses a packets root that exists: INVALID_OPTION), for example E:\\qa\\<8 new random hex digits>; neither is reused.`;
  let lines: string[];
  if (phase === "initRun") {
    const written = await fs.readdir(selftest).then(names => names.sort().join(", "), () => "entries that could not be listed");
    lines = [
      `Self-test packet generation failed while initRun was making its run in ${selftest} (it had written ${written}): ${messageOf(cause)}`,
      `A rerun needs a NEW self-test directory (${selftest} is not empty now; the generator refuses a directory that is not empty)${!packetsRoot ? "."
        : packetsExist ? newPacketsRoot
          : `; the packets root ${packetsRoot} was not made (initRun makes it last), so it may be given again once the cause is removed, or a new one.`}`,
      `What this attempt left is used by nothing else (no relay or engine was started, no author was dispatched, no generator-summary.json was written) and can be removed once the failure is understood: ${selftest} (${written})${packets}.`,
    ];
  } else {
    lines = [
      `Self-test packet generation failed after its run was made in ${selftest}: ${messageOf(cause)}`,
      `A rerun needs a NEW self-test directory (${selftest} now holds a run; the generator refuses a directory that is not empty)${packetsRoot
        ? newPacketsRoot : `; without a packets root its packets were in ${path.join(selftest, "packets")}.`}`,
      `What this attempt left is used by nothing else (no author was dispatched from it, no generator-summary.json was written) and can be removed once the failure is understood: ${selftest} (the run, relay-runtime and engine-app-data of this attempt)${packets}.`,
    ];
  }
  if (cleanup.length) lines.push(`Cleanup: ${cleanup.join("; ")}${end && (!end.idle || end.relayStopError) ? "; end this process before removing them" : ""}.`);
  return Object.assign(new Error(lines.join("\n"), { cause }), { code: "SELFTEST_GENERATION_FAILED" });
}

/**
 * The self-test packet (blind-procedure.md section 10; scripts/m8SelftestPacket.ts): the real lightweight service sends stage 01
 * (Reference Intake) of a constructed task to the real relay, whose runtime and the engine's app data lie inside the self-test run
 * directory; the harness makes packets/req-0001 from the relay inbox; the task is then stopped and the relay ended, leaving an
 * offline run whose one request is queued. No model is called.
 * The run is made first, while the directory is still empty: initRun makes a run in a new or empty directory only (M10b preparation
 * review). The generator used to start the relay and the engine first, so their directories were already there and initRun refused;
 * the engine's call to the relay was then in flight with no one to answer it, and the generator waited for it until killed (M10b
 * step 0, 2026-09-29). Now a failure after the task was created stops the task before the service is left to go idle.
 * M10b step 0 follow-up: the cleanup is endRelayService (the relay ends before the bounded wait for idle, so a stop that throws
 * before it reaches the call no longer leaves the generator waiting for the call timeout), and any failure after the run was made
 * is reported as SELFTEST_GENERATION_FAILED with what a rerun needs (a new directory and a new packets root) and what can be removed.
 * Follow-up review, finding 1: so is a failure while initRun writes. The rule is now: a rejection that is not SELFTEST_GENERATION_FAILED
 * wrote nothing into the self-test directory (the generator may have made it, empty), so an empty one can be given again once the
 * cause is removed; SELFTEST_GENERATION_FAILED says what a rerun needs.
 */
export async function generateSelftestPacket(options: SelftestPacketOptions): Promise<Record<string, unknown>> {
  const selftest = path.resolve(options.selftest);
  const existing = await fs.readdir(selftest).catch(() => [] as string[]);
  if (existing.length) throw new Error(`${selftest} is not empty; the self-test packet is generated once.`);
  await fs.mkdir(selftest, { recursive: true });
  const runtime = path.join(selftest, "relay-runtime");
  const appData = path.join(selftest, "engine-app-data");
  const { run: harness } = await loadBlind();
  const packetsRoot = options.packetsRoot ? path.resolve(options.packetsRoot) : null;
  try {
    await harness.initRun(selftest, { relayRuntime: runtime, relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot: path.join(appData, "lightweight", "tasks"),
      transcriptRoots: [options.transcripts], rotation: 5, canaryRecord: options.canaryRecord, ...(options.packetsRoot ? { packetsRoot: options.packetsRoot } : {}) });
  } catch (error) {
    // initRun checks its options before it writes, so a refusal leaves the directory empty: it is thrown as it is, and the same
    // directory can be given again. A failure while initRun writes (run.json first, then its directories, the packets root last)
    // leaves part of a run, which the generator refuses as a directory that is not empty: SELFTEST_GENERATION_FAILED, naming what
    // was written (M10b step 0 follow-up review, finding 1; before it that error was thrown as it was, with no word of a new directory).
    if (await fs.readdir(selftest).then(names => names.length === 0, () => false)) throw error;
    throw await selftestGenerationFailure(error, selftest, packetsRoot, null, "initRun");
  }
  let end: RelayServiceEnd | null = null;
  try {
    let relay: RelayProcess | null = null;
    let service: LightweightService | null = null;
    let taskId: string | null = null;
    let stopped = false;
    let summary: Record<string, unknown>;
    try {
      relay = await startRelay(runtime);
      service = relayService(appData, relay.origin, { callTimeoutMs: options.callTimeoutMs });
      options.onService?.(service);
      await service.start();
      const created = await service.create(constructedTaskInput("M8 blind self-test"));
      if (!created.ok) throw new Error(JSON.stringify(created));
      taskId = (created.value as { task: { taskId: string } }).task.taskId;
      const advanced = await service.advance(taskId, {});
      if (!advanced.ok) throw new Error(JSON.stringify(advanced));
      await waitForInbox(runtime, 1);
      await options.afterInbox?.();
      await harness.beginEpoch(selftest, { label: "selftest-generator (M8 implementation session; generates the packet only)" });
      const intake = await harness.intake(selftest, { epoch: 1 });
      const stop = await service.stop(taskId);
      stopped = true;
      summary = { selftest, taskId, stopped: stop.ok, queued: intake.queued, packet: path.join(options.packetsRoot ?? path.join(selftest, "packets"), "req-0001") };
    } finally {
      // A task created and not stopped (a failure, or a stop that threw) is stopped here; the relay ends before the bounded wait for idle.
      end = await endRelayService({ service, relay, stopTaskIds: taskId && !stopped ? [taskId] : [], idleBoundMs: options.idleBoundMs });
    }
    if (!end.idle) throw new Error(`The service did not go idle within ${end.idleBoundMs} ms after its task was stopped and the relay ended.`);
    const manifest = JSON.parse(await fs.readFile(path.join(selftest, "state", "req-0001", "packet-manifest.json"), "utf8"));
    summary = { ...summary, request: manifest.request, parts: manifest.parts.length, wrapped: manifest.wrapped ? manifest.wrapped.overlongLines : null,
      relayLog: relay.output().split("\n").filter(Boolean) };
    await fs.writeFile(path.join(selftest, "generator-summary.json"), `${JSON.stringify(summary, null, 2)}\n`, { flag: "wx" });
    return summary;
  } catch (error) {
    throw await selftestGenerationFailure(error, selftest, packetsRoot, end);
  }
}

// ---- the tool-offering self-test (M11b attempt 1; M11b fix, 2026-09-30: from the carried task) ---------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any -- carry.mjs is plain ESM; its plan is JSON of many shapes */
/** Test injections of carry.mjs (planCarry, copyCarry): the port check, the reparse-point check and file reads. */
export interface CarryInject {
  isListening?: (port: number) => Promise<string | false>; reparsePoints?: (paths: string[]) => Promise<string[]>; readFile?: (file: string) => Promise<Buffer>;
}
interface CarryModule {
  planCarry(options: { earlier: string; taskId: string; target: string; blindRun?: string | null; packetsRoot?: string | null; acceptClosedUnaudited?: { labels: string[]; note: string } | null },
    inject?: CarryInject): Promise<any>;
  copyCarry(plan: any, target: string, inject?: CarryInject): Promise<any>;
  writeCarryManifest(plan: any, copied: any, target: string, options?: { deployedRenderer?: string | null }): Promise<{ file: string; sha256: string; calls: number; files: number; bytes: number; origins: unknown }>;
  deployedReadingRenderer(target: string): Promise<string | null>;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** The earlier instance whose task the instance under test carries, as prepare-run.mjs prepare takes it. */
export interface ToolSelftestCarry {
  /** prepare --carry-from: the earlier instance (run-02 for run-04). */
  earlier: string;
  /** prepare --carry-task: the carried task. */
  taskId: string;
  /** prepare --accept-closed-unaudited and its note: the owner's acceptance by name of closed requests whose authors were not audited (run-02's req-0011). */
  acceptClosedUnaudited?: { labels: string[]; note: string } | null;
}

export interface ToolSelftestPacketOptions {
  /** A new or empty directory: it holds the carried task (app-data/, .lightweight-instance/carry-manifest.json), the self-test run (run/) and the relay runtime. */
  selftest: string; canaryRecord: string; packetsRoot: string | null; transcripts: string;
  /** The task the instance under test carries, carried again into the self-test as prepare carries it into the instance (carry.mjs). */
  carryFrom: ToolSelftestCarry;
  /**
   * The stage of the instance's first request (the stage after the carried task's last delivered stage: data_need_check for run-04 and run-05,
   * derivation_plan for run-06, M11b attempt 3); the generator refuses another.
   */
  expectStage: StageId;
  /** The input limit step 0 declares for the author model (declare-limit --input-tokens; 800000), or null to declare none. */
  inputTokens: number | null;
  /** The stop boundary step 0 sets (control --action boundary --stage; calculation_need_check), or null to keep the carried one. */
  stopAfterStageId: StageId | null;
  /**
   * F1 (flow 1.5.0): the interpreter step 0 configures for the instance (control --action execution-config --python
   * <instance>\.venv\Scripts\python.exe). The self-test's execution configuration names it, so that its installed packages are listed at
   * the save as the instance's are and the request's python note is the instance's (only the listing starts it; no program runs: the task
   * is stopped before any tool round). Absent (tests): an empty placeholder file, which cannot be listed, so the note then says so and equals
   * an instance's only when that instance's interpreter cannot be listed either. scripts/m11bToolSelftestPacket.ts requires it (--interpreter).
   */
  interpreter?: string;
  /** Tests only: carry.mjs injections (the port and reparse-point checks). */
  carryInject?: CarryInject;
  /** Tests only: the engine's call timeout (default 30 minutes). */
  callTimeoutMs?: number;
  /** Tests only: how long the cleanup waits for the service to go idle once the relay has ended (default RELAY_SERVICE_IDLE_BOUND_MS). */
  idleBoundMs?: number;
  /** Tests only: run once the first request's call is in the relay inbox, before the epoch and the intake (a failure while the call is in flight). */
  afterInbox?: () => Promise<void>;
}

/**
 * The error of a tool-offering self-test generation that failed after it wrote into its directory: a rerun needs a new directory, and a new
 * packets root once initRun made it (as for the Reference Intake self-test, section 10 "生成失败与重跑"). It names what was left.
 */
async function toolSelftestFailure(cause: unknown, directory: string, packetsRoot: string | null, end: RelayServiceEnd | null) {
  const left = await fs.readdir(directory).then(names => names.sort().join(", "), () => "entries that could not be listed");
  const packetsExist = packetsRoot !== null && await fs.lstat(packetsRoot).then(() => true, () => false);
  const cleanup: string[] = [];
  for (const failure of end?.stopFailures ?? []) cleanup.push(`the stop of task ${failure.taskId} in the cleanup failed too (${failure.message})`);
  if (end?.relayStopError) cleanup.push(`the relay may still run (its stop failed: ${end.relayStopError}; it is the node process of tools/live-api-relay.mjs --runtime=${path.join(directory, "relay-runtime")})`);
  if (end && !end.idle) cleanup.push(`the service had not gone idle within ${end.idleBoundMs} ms when the generator returned, so its engine may still write into ${path.join(directory, "app-data")}`);
  const lines = [
    `Tool-offering self-test packet generation failed in ${directory} (it holds ${left}): ${messageOf(cause)}`,
    `A rerun needs a NEW self-test directory (${directory} is not empty now; the generator refuses a directory that is not empty)${packetsExist
      ? ` and a NEW packets root (${packetsRoot} now exists; initRun refuses a packets root that exists: INVALID_OPTION), for example E:\\qa\\<8 new random hex digits>; neither is reused.`
      : packetsRoot ? `; the packets root ${packetsRoot} was not made, so it may be given again once the cause is removed, or a new one.` : "."}`,
    `What this attempt left is used by nothing else (no author was dispatched from it, no generator-summary.json was written; the earlier instance is only read) and can be removed once the failure is understood: ${directory}${packetsExist ? ` and ${packetsRoot}` : ""}.`,
  ];
  if (cleanup.length) lines.push(`Cleanup: ${cleanup.join("; ")}${end && (!end.idle || end.relayStopError) ? "; end this process before removing them" : ""}.`);
  return Object.assign(new Error(lines.join("\n"), { cause }), { code: "SELFTEST_GENERATION_FAILED" });
}

const isStage = (value: unknown): value is StageId => typeof value === "string" && LIGHTWEIGHT_STAGES.some(stage => stage.id === value);

/**
 * The tool-offering self-test packet (M11b attempt 1; blind-procedure.md sections 10 and 15; scripts/m11bToolSelftestPacket.ts): the
 * request an author of the instance under test first answers, as that instance's engine sends it. M11b fix (finding: the self-test of
 * attempt 1's fix sent a 40 KB request of a constructed task marked "NOT RESEARCH", whose revision record said "no scientific content",
 * while the instance's first request was a 234 KB request of the real research with numbers worth checking; the two causes of attempt 1
 * were absent from it): the self-test now carries the instance's own task. In a new or empty directory:
 * 1. carry.mjs planCarry checks the earlier instance and its task exactly as prepare --carry-from does (read only: its services stopped,
 *    the task at rest, its blind run's latest audit-final passed or passed but for closed requests, every call bound or accepted); a refusal
 *    is thrown as it is (a named BlindError) and the directory stays empty, so it may be given again once the cause is removed;
 * 2. copyCarry copies the task and the shared cache into <directory>/app-data/lightweight/ (checked file by file, through a staging
 *    directory; the earlier instance is never written), and writeCarryManifest writes <directory>/.lightweight-instance/carry-manifest.json;
 * 3. the self-test run is made in <directory>/run with that manifest as its carried calls (reported apart, never bound: audit rules v10);
 * 4. the real lightweight service, with the tool executor of an instance (toolExecutorLikeMount), applies the step 0 settings that shape
 *    the request: an execution configuration naming an interpreter (so that the request's python note says "the configured interpreter"
 *    as the instance's does; F1, flow 1.5.0: the instance's own, options.interpreter, whose installed packages the save lists as the
 *    instance's step 0 does, so that the note's package list is the instance's too; only that listing starts it, no program runs: the task
 *    is stopped before any tool round; without it, tests only, a placeholder file), the declared input limit and the stop boundary; then
 *    it advances the task: the first request goes to the real relay (port taken from port 0) and is taken in as req-0001; the task is
 *    stopped and the relay ended, leaving an offline run whose one request is queued.
 * The generator then checks that the request's call is for expectStage, offered python, read_file and write_file, was stopped with no saved
 * answer (sent_after_stop), and that every carried call directory is as the manifest lists it. The request is the instance's first request
 * but for its call id (the instance's engine makes a call of its own); what the step 0 steps not repeated here change is outside the request
 * (the reading versions regenerated by F8; Auto, which advance replaces for one step). A failure after the generator wrote into the directory is
 * SELFTEST_GENERATION_FAILED with what a rerun needs (a new directory; a new packets root once it exists).
 * The earlier instance must be at rest while this runs: for M11b the new instance shares its ports, so the generation comes before the new
 * instance's services start (section 15).
 */
export async function generateToolSelftestPacket(options: ToolSelftestPacketOptions): Promise<Record<string, unknown>> {
  const directory = path.resolve(options.selftest);
  const existing = await fs.readdir(directory).catch(() => [] as string[]);
  if (existing.length) throw new Error(`${directory} is not empty; the tool-offering self-test packet is generated once.`);
  const carryFrom = options.carryFrom;
  if (!carryFrom || typeof carryFrom.earlier !== "string" || !carryFrom.earlier.trim() || typeof carryFrom.taskId !== "string")
    throw new Error("The tool-offering self-test carries the task of the instance under test: carryFrom { earlier, taskId } (prepare's --carry-from and --carry-task) is required.");
  if (!isStage(options.expectStage)) throw new Error(`expectStage must be a stage of the flow, not ${JSON.stringify(options.expectStage)}.`);
  if (options.stopAfterStageId !== null && !isStage(options.stopAfterStageId)) throw new Error(`stopAfterStageId must be a stage of the flow or null, not ${JSON.stringify(options.stopAfterStageId)}.`);
  if (options.inputTokens !== null && !(Number.isSafeInteger(options.inputTokens) && options.inputTokens > 0)) throw new Error(`inputTokens must be a positive integer or null, not ${JSON.stringify(options.inputTokens)}.`);
  // F1 (flow 1.5.0): the instance's interpreter, checked before anything is written (the save checks it again).
  if (options.interpreter !== undefined && !(typeof options.interpreter === "string" && path.isAbsolute(options.interpreter) && (await fs.stat(options.interpreter).catch(() => null))?.isFile()))
    throw new Error(`interpreter must be the absolute path of the instance's existing interpreter file (<instance>\\.venv\\Scripts\\python.exe), not ${JSON.stringify(options.interpreter)}.`);
  await fs.mkdir(directory, { recursive: true });
  const appData = path.join(directory, "app-data");
  const tasksRoot = path.join(appData, "lightweight", "tasks");
  const runtime = path.join(directory, "relay-runtime");
  const runDir = path.join(directory, "run");
  const interpreter = options.interpreter !== undefined ? path.resolve(options.interpreter) : path.join(directory, "placeholder-interpreter", "python.exe");
  const packetsRoot = options.packetsRoot ? path.resolve(options.packetsRoot) : null;
  const { run: harness } = await loadBlind();
  const carry = await import(blindUrl("carry.mjs")) as CarryModule;
  const carried = await import(blindUrl("carried.mjs")) as {
    callDirectoryDigests(directory: string): Promise<{ present: boolean; files: Record<string, string>; links: string[]; others: string[]; unreadable: unknown[] }>;
  };
  const inject = options.carryInject ?? {};
  // 1. The carry's checks, before anything is written (a refusal leaves the directory empty).
  const plan = await carry.planCarry({ earlier: path.resolve(carryFrom.earlier), taskId: carryFrom.taskId, target: directory, blindRun: runDir, packetsRoot,
    acceptClosedUnaudited: carryFrom.acceptClosedUnaudited ?? null }, inject);
  const taskId = plan.task.taskId as string;
  const executor = toolExecutorLikeMount(appData);
  let end: RelayServiceEnd | null = null;
  try {
    let relay: RelayProcess | null = null;
    let service: LightweightService | null = null;
    let stopped = false;
    let summary: Record<string, unknown>;
    let manifest: Awaited<ReturnType<CarryModule["writeCarryManifest"]>>;
    try {
      // 2. The copy and its manifest, as prepare makes them in the instance.
      await fs.mkdir(appData);
      await fs.mkdir(path.join(directory, ".lightweight-instance"));
      const copied = await carry.copyCarry(plan, directory, inject);
      manifest = await carry.writeCarryManifest(plan, copied, directory, { deployedRenderer: await carry.deployedReadingRenderer(REPOSITORY) });
      // 3. The self-test run, carrying the manifest's calls as the instance's blind run does.
      await harness.initRun(runDir, { relayRuntime: runtime, relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot, transcriptRoots: [options.transcripts], rotation: 5,
        canaryRecord: options.canaryRecord, ...(packetsRoot ? { packetsRoot } : {}), carriedCalls: { manifest: manifest.file, sha256: manifest.sha256, calls: manifest.calls } });
      // 4. The step 0 settings that shape the request, and the first request through the real relay with the tools of an instance.
      if (options.interpreter === undefined) {
        await fs.mkdir(path.dirname(interpreter), { recursive: true });
        await fs.writeFile(interpreter, "", { flag: "wx" });
      }
      relay = await startRelay(runtime);
      service = relayService(appData, relay.origin, { ...executor, callTimeoutMs: options.callTimeoutMs });
      await service.start();
      const configured = await service.saveExecutionConfig(taskId, { pythonExecutable: interpreter });
      if (!configured.ok) throw new Error(`The execution configuration was not saved: ${JSON.stringify(configured)}`);
      // F1: what the save listed (the request's python note says the same).
      const listed = JSON.parse(await fs.readFile(path.join(tasksRoot, taskId, ...PYTHON_ENVIRONMENT_PATH.split("/")), "utf8")) as { failure: string | null; packages: unknown[] };
      if (options.inputTokens !== null) {
        const limited = await service.setRunConfig(taskId, { modelLimits: { [BLIND_MODEL]: { inputTokens: options.inputTokens } } });
        if (!limited.ok) throw new Error(`The input limit was not declared: ${JSON.stringify(limited)}`);
      }
      if (options.stopAfterStageId !== null) {
        const bounded = await service.setBoundary(taskId, { stopAfterStageId: options.stopAfterStageId });
        if (!bounded.ok) throw new Error(`The stop boundary was not set: ${JSON.stringify(bounded)}`);
      }
      const advanced = await service.advance(taskId, {});
      if (!advanced.ok) throw new Error(JSON.stringify(advanced));
      await waitForInbox(runtime, 1);
      await options.afterInbox?.();
      await harness.beginEpoch(runDir, { label: "tool-selftest-generator (generates the packet only)" });
      const intake = await harness.intake(runDir, { epoch: 1 });
      const stop = await service.stop(taskId);
      stopped = true;
      summary = { selftest: directory, run: runDir, taskId, stage: options.expectStage, stopped: stop.ok, queued: intake.queued,
        earlier: { instance: plan.earlier.instance, commit: plan.earlier.commit, blindRun: plan.earlierBlindRun, auditFinal: plan.auditFinal?.file ?? null },
        carriedCalls: manifest.calls, manifest: { file: manifest.file, sha256: manifest.sha256, origins: manifest.origins, files: manifest.files, bytes: manifest.bytes },
        stepZero: { executionConfig: options.interpreter !== undefined ? `the instance's interpreter ${interpreter} (no program runs)` : "a placeholder interpreter (no program runs)",
          installedPackages: listed.failure === null ? `${listed.packages.length} distributions listed at the save (installers included; the note leaves them out)` : `not listed at the save: ${listed.failure}`,
          inputTokens: options.inputTokens, stopAfterStageId: options.stopAfterStageId,
          notRepeated: "reading-version regeneration (F8; not part of a request) and Auto (advance sends the same first request)" },
        packet: path.join(packetsRoot ?? path.join(runDir, "packets"), "req-0001") };
    } finally {
      // A task created and not stopped (a failure, or a stop that threw) is stopped here; the relay ends before the bounded wait for idle.
      end = await endRelayService({ service, relay, stopTaskIds: service && !stopped ? [taskId] : [], idleBoundMs: options.idleBoundMs });
    }
    if (!end.idle) throw new Error(`The service did not go idle within ${end.idleBoundMs} ms after its task was stopped and the relay ended.`);
    // The request the author will answer: its call is the expected stage's, offered the tools that run programs and read and write files,
    // and was stopped with no saved answer (the offline criterion's shape); the carried calls are as the manifest lists them.
    const identity = JSON.parse(await fs.readFile(path.join(runDir, "state", "req-0001", "identity.json"), "utf8")) as { engine: { taskId: string; callId: string } };
    const callDir = path.join(tasksRoot, identity.engine.taskId, "calls", identity.engine.callId);
    const meta = JSON.parse(await fs.readFile(path.join(callDir, "meta.json"), "utf8")) as { stageId: string; status: string; offeredTools?: string[] };
    const offeredTools = meta.offeredTools ?? [];
    if (identity.engine.taskId !== taskId || meta.stageId !== options.expectStage || !["python", "read_file", "write_file"].every(tool => offeredTools.includes(tool))
      || meta.status !== "sent_after_stop" || await fs.stat(path.join(callDir, "answer.txt")).then(() => true, () => false))
      throw new Error(`The self-test request's call ${identity.engine.callId} is not a stopped ${options.expectStage} call of the carried task that offered python, read_file and write_file `
        + `(task ${identity.engine.taskId}, stage ${meta.stageId}, status ${meta.status}, offered ${offeredTools.join(", ") || "no tools"}).`);
    const written = JSON.parse(await fs.readFile(manifest!.file, "utf8")) as { calls: { callId: string; files: Record<string, string> }[] };
    const changed: string[] = [];
    for (const call of written.calls) {
      const now = await carried.callDirectoryDigests(path.join(tasksRoot, taskId, "calls", call.callId));
      if (!now.present || now.links.length || now.others.length || now.unreadable.length || JSON.stringify(now.files) !== JSON.stringify(call.files)) changed.push(call.callId);
    }
    if (changed.length) throw new Error(`Carried call directories changed after the carry: ${changed.join(", ")}.`);
    const packetManifest = JSON.parse(await fs.readFile(path.join(runDir, "state", "req-0001", "packet-manifest.json"), "utf8"));
    summary = { ...summary, callId: identity.engine.callId, offeredTools, request: packetManifest.request, parts: packetManifest.parts.length,
      wrapped: packetManifest.wrapped ? packetManifest.wrapped.overlongLines : null };
    await fs.writeFile(path.join(directory, "generator-summary.json"), `${JSON.stringify(summary, null, 2)}\n`, { flag: "wx" });
    return summary;
  } catch (error) {
    throw await toolSelftestFailure(error, directory, packetsRoot, end);
  }
}
