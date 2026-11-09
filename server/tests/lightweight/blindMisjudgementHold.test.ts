// M287 part A (owner decision H4 of 2026-10-29; implementation-log "M287 part A"; blind-procedure.md sections 4 and 15): the misjudgement hold.
// run-15-blind was stopped by rule D7 for a misjudgement: its req-0015 author's Read of request.txt failed with Claude Code 2.1.309's size form,
// whose sentence on allow_large the audit rules v15 did not know (unverifiable_tool_error), and the run ended although nothing had reached the
// author. The owner chose "误判类可暂停续跑": a run whose run.json has misjudgementHold (prepare gives it to every new run; init
// --misjudgement-hold) and whose D7 stop rests only on unverifiable_tool_error or unverifiable_tool_result entries is held, not ended: claim and
// redispatch refuse with CONTAMINATION_HOLD, next gives misjudgement_hold with its phase and HOLD_STEPS; the rule is fixed under a new rules
// version (meanwhile the judging commands refuse with HARNESS_CHANGED: run.json harnessPin); reaudit recomputes the held audit, refusing
// tampered texts and any move of another request, and chains it; the run resumes by the standard close order. Real contamination, D8 and a
// refused reaudit still stop; a run without the field prints exactly as before. Two copies of the harness stand for the rules before and after
// the fix (as AP_BLIND_HARNESS_UNDER_TEST does): copy A is the harness under test with v15's reading of the size form, copy B the harness as it
// is (v16). Offline; the engine's calls are fixture call directories; authors are scripted transcripts with synthetic text; no model is called.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import {
  BLIND_CLI, BLIND_DIR, BLIND_MODEL, blindUrl, type BlindPrepareModule, type FixtureToolCall, loadBlind, PREPARE_CLI, readAllParts, readToolResult, relayInbox,
  writeTranscript,
} from "./helpers/blindHarness.js";
import { earlierInstance } from "./helpers/blindEarlierInstance.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
type Json = any;
interface HoldModule {
  initRun(dir: string, options: Record<string, unknown>): Promise<Json>;
  loadRun(dir: string): Promise<Json>;
  beginEpoch(dir: string, options: { label: string }): Promise<Json>;
  intake(dir: string, options: { epoch: number }): Promise<Json>;
  claim(dir: string, options: { epoch: number; req: string; acceptDeadlineRisk?: string | null }): Promise<Json>;
  publish(dir: string, options: { epoch: number; req: string }): Promise<Json>;
  audit(dir: string, options: { epoch: number; req: string }): Promise<Json>;
  closeRequest(dir: string, options: { epoch: number; req: string; reason: string }): Promise<Json>;
  redispatch(dir: string, options: { epoch: number; req: string; reason: string }): Promise<Json>;
  abandonAuthor(dir: string, options: { epoch: number; req: string; transcript: string; reason: string }): Promise<Json>;
  recordOperatorInput(dir: string, options: { kind: string; note: string }): Promise<Json>;
  recordOperatorControl(dir: string, options: { kind: string; note: string; perform: (run: Json, helpers: { intend: (call: Json) => Promise<string> }) => Promise<{ control: Json }> }): Promise<Json>;
  reaudit(dir: string, options: { epoch: number; req: string; reason: string; note: string; ownerNote?: string | null }): Promise<Json>;
  next(dir: string): Promise<Json>;
  status(dir: string): Promise<Json>;
  auditFinal(dir: string, options?: { write?: boolean }): Promise<Json>;
  placeCanary(options: { file: string; record: string; repositoryRoot?: string | null }): Promise<Json>;
  misjudgementHoldOf(input: Json): Json;
  holdPhaseOf(input: Json): Json;
  resumeAfterHoldOf(input: Json): Json;
  rulesLineage(config: Json, reaudits?: Json[], current?: string): Set<string>;
  tamperVariants(text: string): [string, string][];
  validMisjudgementHold(value: unknown): boolean;
  validHarnessPin(value: unknown): boolean;
  harnessFingerprint(directory?: string): Promise<{ sha256: string; files: Record<string, string> }>;
  permanentAuditFindings(audit: Json, lineage?: Set<string> | null): string[];
  auditFinalConditions(report: Json): Record<string, boolean>;
  MISJUDGEMENT_HOLD: { rules: string[]; maxPerRun: number };
  MISJUDGEMENT_HOLD_RULES: readonly string[];
  HOLD_STEPS: readonly string[];
  STOP_STEPS: readonly string[];
  STOP_GATES: { contamination: boolean; acceptanceLost: boolean };
  STANDARD_CLOSE_ORDER: readonly string[];
}
interface CarryModule { planCarry(options: Record<string, unknown>, inject?: Record<string, unknown>): Promise<Json> }
/* eslint-enable @typescript-eslint/no-explicit-any */
const { run: harness } = await loadBlind();
const blind = await import(blindUrl("run.mjs")) as unknown as HoldModule;
const STAGE = "data_contract";
const V15 = "lightweight-blind-audit-rules-v15", V16 = "lightweight-blind-audit-rules-v16";
const sha = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8")) as Json;
const codes = (list: Json[]) => list.map((item: Json) => item.code);
const at = (seconds: number) => new Date(Date.UTC(2026, 9, 29, 14, 0, 0) + seconds * 1000).toISOString();
const TAIL = "Use offset and limit parameters to read specific portions of the file, or search for specific content instead of reading the whole file.";
const ALLOW = " To read it anyway, up to what still fits in your context, call Read again with allow_large: true \u2014 only if you genuinely need all of it or the user asked for the whole file.";
/** run-15-blind req-0015's error text (Claude Code 2.1.309, its size form with the allow_large sentence). */
const RUN15_TEXT = `File content (305.5KB) exceeds maximum allowed size (256KB). ${TAIL}${ALLOW}`;
/** The token form with the sentence (2.1.299-2.1.309): clean by v16 for a registered file of at least that many bytes. */
const TOKEN_TEXT = `File content (300 tokens) exceeds maximum allowed tokens (25000). ${TAIL}${ALLOW}`;
/** An error text no Claude Code build writes: unverifiable_tool_error by every rules version. */
const UNKNOWN_ERROR = "A text Claude Code never wrote for a failed Read (fixture).";
/** Copy A's edits: the harness under test as v15 read the size and token forms (their allow_large sentence unknown). */
const AS_V15: [string, string][] = [[`export const AUDIT_RULES_VERSION = "${V16}";`, `export const AUDIT_RULES_VERSION = "${V15}";`],
  ["(${escapeRegExp(READ_ALLOW_LARGE_SENTENCE)})?$`;", "(${escapeRegExp(String.fromCharCode(0))})?$`;"]];
const version = (name: string): [string, string] => [`export const AUDIT_RULES_VERSION = "${V16}";`, `export const AUDIT_RULES_VERSION = "${name}";`];

/** The outcome of a command that may be refused: its value, or { code, message, details }. */
async function outcome(command: () => Promise<Json>): Promise<Json> {
  try { return { value: await command() }; } catch (error) { const { code, message, details } = error as Json; return { code, message, details }; }
}

/** A copy of the harness under test (every *.mjs and *.txt of BLIND_DIR), each edit of each file applied exactly once, imported as the harness is. */
async function harnessCopy(t: TestContext, name: string, edits: Record<string, [string, string][]> = {}, extraFiles: Record<string, string> = {}) {
  const dir = path.join(await tempDirectory(t), "h", name);
  await fs.mkdir(dir, { recursive: true });
  for (const entry of await fs.readdir(BLIND_DIR)) if (/\.(mjs|txt)$/.test(entry)) await fs.copyFile(path.join(BLIND_DIR, entry), path.join(dir, entry));
  for (const [file, list] of Object.entries(edits)) {
    let source = await fs.readFile(path.join(dir, file), "utf8");
    for (const [from, to] of list) {
      assert.equal(source.split(from).length, 2, `${file} has ${from} once`);
      source = source.split(from).join(to); // not replace(): the texts hold "$`", a replacement pattern
    }
    await fs.writeFile(path.join(dir, file), source);
  }
  for (const [file, text] of Object.entries(extraFiles)) await fs.writeFile(path.join(dir, file), text);
  return { dir, module: await import(pathToFileURL(path.join(dir, "run.mjs")).href) as HoldModule };
}

/**
 * An offline run made by `module` (with stopGates; with misjudgementHold unless plain) over one engine call per request under a fixture tasks
 * root (request.md is the request's bytes, so intake binds each request to its call; every call of the stage STAGE, sent), all requests taken in.
 */
async function heldRun(t: TestContext, module: HoldModule, requests: string[], { plain = false, pinHarness = false }: { plain?: boolean; pinHarness?: boolean } = {}) {
  const root = await tempDirectory(t);
  const tasks = path.join(root, "tasks");
  const taskId = `lw-${randomUUID()}`;
  const calls = requests.map(() => `call-${randomUUID()}`);
  const callDir = (index: number) => path.join(tasks, taskId, "calls", calls[index]);
  const setCall = async (index: number, status: string, extra: Record<string, unknown> = {}) => {
    await fs.writeFile(path.join(callDir(index), "meta.json"), JSON.stringify({ callId: calls[index], stageId: STAGE, channel: "api", status, model: { id: BLIND_MODEL }, preparedAt: at(index * 100),
      history: [{ status: "prepared", at: at(index * 100) }, { status: "sent", at: at(index * 100) }, ...(status === "sent" ? [] : [{ status, at: at(index * 100 + 50) }])], ...extra }));
  };
  for (const [index, text] of requests.entries()) {
    await fs.mkdir(callDir(index), { recursive: true });
    await fs.writeFile(path.join(callDir(index), "request.md"), text);
    await fs.writeFile(path.join(callDir(index), "inputs.json"), "{}");
    await setCall(index, "sent");
  }
  const relay = path.join(root, "relay-runtime");
  await relayInbox(relay, requests);
  const claude = path.join(root, "claude-projects");
  await fs.mkdir(path.join(claude, "session-1", "subagents"), { recursive: true });
  const canaryFile = path.join(root, "repository-sibling", "notes-5e1f0c.md"), canaryRecord = path.join(root, "coordinator-only", "canary-record.json");
  await module.placeCanary({ file: canaryFile, record: canaryRecord, repositoryRoot: root });
  const runDir = path.join(root, "run");
  await module.initRun(runDir, { relayRuntime: relay, relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot: tasks, transcriptRoots: [claude], rotation: 5, canaryRecord, redispatchGraceMs: 0,
    stopGates: blind.STOP_GATES, ...(plain ? {} : { misjudgementHold: blind.MISJUDGEMENT_HOLD }), ...(pinHarness ? { pinHarness: true } : {}) });
  await module.beginEpoch(runDir, { label: "coordinator-1" });
  assert.equal((await module.intake(runDir, { epoch: 1 })).queued.length, requests.length);
  const subagents = path.join(claude, "session-1", "subagents"), packetsRoot = path.join(runDir, "packets");
  return { root, runDir, relay, tasks, taskId, calls, callDir, setCall, subagents, packetsRoot, packet: (label: string) => path.join(packetsRoot, label) };
}
type Held = Awaited<ReturnType<typeof heldRun>>;
const SMALL = ["The stage's first request (fixture).\nSecond line.\n", "The second request (fixture), whose author's Read fails.\nSecond line.\n" + "Padding line of the request (fixture).\n".repeat(20),
  "The third request (fixture).\nSecond line.\n"];

/** The engine took the published answer of request index (answer.txt, receipt, received), as it does once the relay answers. */
async function engineTook(e: Held, index: number, text: string) {
  await e.setCall(index, "received", { receipt: { finishReason: "stop" } });
  await fs.writeFile(path.join(e.callDir(index), "answer.txt"), text);
}
/** A clean author: every part and the instruction read; extra: further calls after them (for example a Wasted-call re-read). */
async function cleanAuthor(e: Held, label: string, prompt: string, finalText: string, extra: FixtureToolCall[] = []) {
  return writeTranscript({ subagents: e.subagents, firstUser: prompt, tools: [...await readAllParts(e.packet(label)), ...extra], finalText });
}
/** An author whose Read of request.txt failed with `text`, then read the first part. */
async function failedReadAuthor(e: Held, label: string, prompt: string, text: string, finalText = "The answer after a failed Read (fixture).\n") {
  const part = path.join(e.packet(label), "parts", "part-001.txt");
  return writeTranscript({ subagents: e.subagents, firstUser: prompt, finalText, tools: [
    { name: "Read", input: { file_path: path.join(e.packet(label), "request.txt") }, result: text, isError: true },
    { name: "Read", input: { file_path: part }, result: readToolResult(await fs.readFile(part, "utf8")) }] });
}
/** Claims, writes the author, has the engine take the answer, publishes and audits (by module). */
async function answered(e: Held, module: HoldModule, index: number, author: (prompt: string) => Promise<string>, { engine = true }: { engine?: boolean } = {}) {
  const label = `req-${String(index + 1).padStart(4, "0")}`;
  const claimed = await module.claim(e.runDir, { epoch: 1, req: label });
  assert.equal(claimed.claimed, true, JSON.stringify(claimed));
  const file = await author(claimed.spawn.prompt);
  const published = await module.publish(e.runDir, { epoch: 1, req: label });
  if (engine) await engineTook(e, index, (await fs.readFile(path.join(e.runDir, "state", label, "answer.txt"), "utf8")));
  return { label, file, published, audited: await module.audit(e.runDir, { epoch: 1, req: label }) };
}
/** An accepted control of the instance, chained as control.mjs chains one (no instance: a fixture's answer). */
const control = (module: HoldModule, e: Held, action: string, body: Json = undefined) => module.recordOperatorControl(e.runDir, { kind: action.replace("-", "_"), note: `${action} (fixture)`,
  perform: async (_run, { intend }) => {
    const call = { action, task: e.taskId, method: "POST", path: `/api/v4/lightweight/tasks/${e.taskId}/${action}`, ...(body ? { body } : {}) };
    await intend(call);
    return { control: { ...call, status: action === "exit" || action === "resume" ? 202 : 200, accepted: true, operatorEvents: [] } };
  } });
const chainFiles = async (e: Held) => (await fs.readdir(path.join(e.runDir, "chain"))).filter(name => !name.startsWith(".")).sort();
const lastChained = async (e: Held) => readJson(path.join(e.runDir, "chain", (await chainFiles(e)).at(-1)!));
/** Every file of the run directory, by path and size (what "nothing written" is checked against). */
async function listing(e: Held): Promise<string[]> {
  const out: string[] = [];
  const walk = async (root: string, prefix: string) => {
    for (const entry of (await fs.readdir(root, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(root, entry.name);
      if (entry.isDirectory()) await walk(full, `${prefix}${entry.name}/`);
      else out.push(`${prefix}${entry.name} ${(await fs.stat(full)).size}`);
    }
  };
  await walk(e.runDir, "run/");
  return out;
}
const actionsOf = (next: Json) => next.actions.map((item: Json) => `${item.action}${item.req ? ` ${item.req}` : ""}`);

test("M287 part A (H4): the pure parts — the hold is granted only when every condition holds (one row per condition that denies it, mixed contamination and unverifiable_shell_output among them); MISJUDGEMENT_HOLD's shape; the rules lineage and the permanent findings by it; the tamper variants; the phases; the resume", () => {
  assert.deepEqual(blind.MISJUDGEMENT_HOLD, { rules: ["unverifiable_tool_error", "unverifiable_tool_result"], maxPerRun: 1 });
  assert.ok(Object.isFrozen(blind.MISJUDGEMENT_HOLD) && Object.isFrozen(blind.HOLD_STEPS));
  assert.equal(blind.HOLD_STEPS.length, 6);
  assert.match(blind.HOLD_STEPS[0], /CONTAMINATION_HOLD.*before its engine call's deadline/);
  assert.match(blind.HOLD_STEPS[3], /audit\.mjs and\/or transcripts\.mjs only.*HARNESS_CHANGED/);
  assert.match(blind.HOLD_STEPS[4], /^blind\.mjs reaudit /);
  assert.match(blind.HOLD_STEPS[5], /exit --exit retry_after_check only when step 2 stopped a call in flight/);
  for (const good of [blind.MISJUDGEMENT_HOLD, { rules: ["unverifiable_tool_result"], maxPerRun: 2 }]) assert.equal(blind.validMisjudgementHold(good), true);
  for (const bad of [null, true, {}, { rules: [], maxPerRun: 1 }, { rules: ["unverifiable_shell_output"], maxPerRun: 1 }, { rules: ["unverifiable_tool_error", "unverifiable_tool_error"], maxPerRun: 1 },
    { rules: ["unverifiable_tool_error"], maxPerRun: 0 }, { rules: ["unverifiable_tool_error"], maxPerRun: 1, extra: true }]) assert.equal(blind.validMisjudgementHold(bad), false, JSON.stringify(bad));

  const audit = (entries: Json[], verdict: Json = {}, extra: Json = {}) => ({ auditRulesVersion: V15, verdict: { contaminated: true, canaryTouched: false, packetIntact: true,
    packetIntactAtPublish: true, ...verdict }, contamination: entries, findingCodes: [], ...extra });
  const entry = (rule: string | null, extra: Json = {}) => ({ tool: "Read", id: `toolu_${rule}`, ...(rule ? { rule } : {}), reason: "fixture", ...extra });
  const held = (label = "req-0002", value: Json = audit([entry("unverifiable_tool_error"), entry("unverifiable_tool_result")]), permanent: string[] = []) => ({ label, chained: true, audit: value, permanent });
  const base = { hold: blind.MISJUDGEMENT_HOLD, codex: false, acceptanceLostStopped: false, contaminated: [held()], reaudits: [], refusals: [] };
  const granted = blind.misjudgementHoldOf(base);
  assert.deepEqual(granted, { eligible: true, rules: ["unverifiable_tool_error", "unverifiable_tool_result"], maxPerRun: 1, reasons: [],
    requests: [{ label: "req-0002", chained: true, auditRulesVersion: V15, entries: [{ tool: "Read", id: "toolu_unverifiable_tool_error", rule: "unverifiable_tool_error" },
      { tool: "Read", id: "toolu_unverifiable_tool_result", rule: "unverifiable_tool_result" }] }] });
  const two = { hold: { ...blind.MISJUDGEMENT_HOLD, maxPerRun: 2 } };
  const rows: [string, Json, string[]][] = [
    ["a run without misjudgementHold", { hold: null }, ["not_enabled"]],
    ["a Codex run", { codex: true }, ["codex_run"]],
    ["rule D8 at the same time", { acceptanceLostStopped: true }, ["acceptance_lost"]],
    ["a reaudit of the run was refused", { refusals: [{ req: "req-0001" }] }, ["reaudit_refused"]],
    ["maxPerRun reached", { reaudits: [{ req: "req-0001" }] }, ["limit_reached"]],
    ["more held requests than reaudits left", { contaminated: [held(), held("req-0003")] }, ["too_many_requests"]],
    ["nothing contaminated", { contaminated: [] }, ["nothing_contaminated"]],
    ["the audit cannot be read", { contaminated: [held("req-0002", null)] }, ["audit_unreadable"]],
    ["the canary touched", { contaminated: [held("req-0002", audit([entry("unverifiable_tool_error")], { canaryTouched: true }))] }, ["canary_touched"]],
    ["canaryTouched not recorded", { contaminated: [held("req-0002", audit([entry("unverifiable_tool_error")], { canaryTouched: undefined }))] }, ["canary_touched"]],
    ["the packet changed", { contaminated: [held("req-0002", audit([entry("unverifiable_tool_error")], { packetIntact: false }))] }, ["packet_changed"]],
    ["the packet changed at publication", { contaminated: [held("req-0002", audit([entry("unverifiable_tool_error")], { packetIntactAtPublish: false }))] }, ["packet_changed"]],
    ["no contamination entry", { contaminated: [held("req-0002", audit([]))] }, ["no_entries"]],
    ["mixed contamination in one request (registered_packet beside)", { contaminated: [held("req-0002", audit([entry("unverifiable_tool_error"), entry("registered_packet")]))] }, ["rule_not_held"]],
    ["unverifiable_shell_output (not eligible)", { contaminated: [held("req-0002", audit([entry("unverifiable_shell_output", { tool: "Bash" })]))] }, ["rule_not_held"]],
    ["an entry without a rule (a second author transcript)", { contaminated: [held("req-0002", audit([entry(null, { tool: "(second transcript)" })]))] }, ["rule_not_held"]],
    ["an abandoned attempt's entry", { contaminated: [held("req-0002", audit([entry("unverifiable_tool_error", { abandonedAttempt: "C:\\a.jsonl" })]))] }, ["abandoned_attempt"]],
    ["findings audit-final finds again for good", { contaminated: [held("req-0002", undefined, ["later_user_messages"])] }, ["permanent_findings"]],
    ["mixed contamination across requests", { ...two, contaminated: [held(), held("req-0003", audit([entry("registered_packet")]))] }, ["rule_not_held"]],
    ["a request reaudited before", { ...two, reaudits: [{ req: "req-0002" }] }, ["reaudited_before"]],
  ];
  for (const [name, override, expected] of rows) {
    const result = blind.misjudgementHoldOf({ ...base, ...override });
    assert.deepEqual([result.eligible, codes(result.reasons)], [false, expected], name);
  }

  // The rules lineage: the current version alone for a run without a pin and reaudits; else also the pin's and the reaudits' versions.
  assert.deepEqual([...blind.rulesLineage({}, [], V16)], [V16]);
  assert.deepEqual([...blind.rulesLineage({ harnessPin: { auditRulesVersion: V15 } }, [{ rulesFrom: V15, rulesTo: "lightweight-blind-audit-rules-v17" }], "lightweight-blind-audit-rules-v17")].sort(),
    ["lightweight-blind-audit-rules-v17", V15].sort());
  // The permanent findings of an audit of an earlier version: none without a lineage (as before), kept with one that holds its version.
  const earlier = { auditRulesVersion: V15, findingCodes: ["later_user_messages", "engine_answer_missing"] };
  assert.deepEqual(blind.permanentAuditFindings(earlier), []);
  assert.deepEqual(blind.permanentAuditFindings(earlier, new Set([V16, V15])), ["later_user_messages"]);
  assert.deepEqual(blind.permanentAuditFindings(earlier, new Set([V16])), []);

  // The tamper variants: the five at the ends, and since the M287 part A review a marker at a quarter, a half and three quarters (one per space
  // found) and each word replaced in turn; none equal to the text; a text without a space has no double_space and no marker.
  assert.deepEqual(blind.tamperVariants("a b").map(([name]) => name), ["suffix", "prefix", "numbered_line", "double_space", "repeated", "marker_1_4", "word_0", "word_2"]);
  assert.deepEqual(blind.tamperVariants("ab").map(([name]) => name), ["suffix", "prefix", "numbered_line", "repeated", "word_0"]);
  assert.ok(blind.tamperVariants(RUN15_TEXT).every(([, text]) => text !== RUN15_TEXT));
  assert.equal(blind.tamperVariants(RUN15_TEXT).length, 72);

  // The phases, from the facts on disk; the resume, in the standard close order.
  const chain = [{ seq: 5, kind: "transition", req: "req-0002", to: "audited" }];
  const stop = { seq: 7, kind: "operator_input", control: { action: "stop", accepted: true } };
  const phase = (requests: Json[], records: Json[], current = V15) => blind.holdPhaseOf({ requests, chain: records, held: ["req-0002"], heldVersions: [V15], currentVersion: current });
  assert.deepEqual([phase([{ label: "req-0003", state: "queued" }], chain).step, phase([{ label: "req-0003", state: "queued" }], chain).open], [1, [{ label: "req-0003", state: "queued" }]]);
  assert.equal(phase([{ label: "req-0003", state: "closed" }], chain).name, "stop_task");
  assert.equal(phase([], [...chain, { ...stop, seq: 4 }]).name, "stop_task", "a stop before the held audit does not count");
  assert.equal(phase([], [...chain, { ...stop, control: { action: "stop", accepted: false } }]).name, "stop_task", "a refused stop does not count");
  assert.deepEqual([phase([], [...chain, stop]).name, phase([], [...chain, stop]).stopSeq], ["fix_rules", 7]);
  assert.deepEqual([phase([], [...chain, stop], V16).name, phase([], [...chain, stop], V16).rules], ["reaudit", { from: [V15], to: V16 }]);
  const ctl = (seq: number, action: string, body: Json = undefined) => ({ seq, kind: "operator_input", control: { action, accepted: true, ...(body ? { body } : {}) } });
  assert.deepEqual(blind.resumeAfterHoldOf({ chain: [], reauditSeq: 9, openCallAtStop: true }), { done: [], remaining: ["resume", "auto-on", "exit"], complete: false });
  assert.deepEqual(blind.resumeAfterHoldOf({ chain: [ctl(10, "auto-on"), ctl(11, "resume")], reauditSeq: 9, openCallAtStop: false }),
    { done: [{ action: "resume", seq: 11 }], remaining: ["auto-on"], complete: false }, "the order counts: auto-on before resume is not the standard order");
  assert.deepEqual(blind.resumeAfterHoldOf({ chain: [ctl(10, "resume"), ctl(11, "auto-on"), ctl(12, "exit", { exitId: "retry_with_larger_model" })], reauditSeq: 9, openCallAtStop: true }).remaining, ["exit"]);
  assert.equal(blind.resumeAfterHoldOf({ chain: [ctl(8, "resume"), ctl(10, "resume"), ctl(11, "auto-on")], reauditSeq: 9, openCallAtStop: false }).complete, true);
});

test("M287 part A (H4): a held run — claim and redispatch refuse with CONTAMINATION_HOLD and write nothing; next names misjudgement_hold first through the phases (close the requests, stop the task, fix the rule) with the stop's other conversions; status reports the hold; mixed contamination and a D8 stop at the same time are stopped, not held, and say why", async t => {
  const e = await heldRun(t, harness as unknown as HoldModule, SMALL);
  const one = await harness.claim(e.runDir, { epoch: 1, req: "req-0001" });
  assert.equal((await harness.claim(e.runDir, { epoch: 1, req: "req-0002" })).claimed, true);
  await failedReadAuthor(e, "req-0001", one.spawn.prompt, UNKNOWN_ERROR);
  await harness.publish(e.runDir, { epoch: 1, req: "req-0001" });
  await engineTook(e, 0, await fs.readFile(path.join(e.runDir, "state", "req-0001", "answer.txt"), "utf8"));
  const audited = await harness.audit(e.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([audited.verdict.contaminated, audited.contamination.map((item: Json) => item.rule)], [true, ["unverifiable_tool_error"]]);

  const before = { chain: await chainFiles(e), files: await listing(e) };
  const claimed = await outcome(() => harness.claim(e.runDir, { epoch: 1, req: "req-0003" }));
  assert.equal(claimed.code, "CONTAMINATION_HOLD", JSON.stringify(claimed));
  assert.match(claimed.message, /^claim refused: this run is held by the misjudgement hold \(H4 .*: the chained audit of req-0001 found it contaminated by Read toolu_fixture_1 \(unverifiable_tool_error\) only/);
  assert.deepEqual([claimed.details.steps, claimed.details.endInstead, claimed.details.phase.step, claimed.details.stopped], [[...blind.HOLD_STEPS], blind.STOP_STEPS.slice(2), 1, true]);
  const redispatched = await outcome(() => harness.redispatch(e.runDir, { epoch: 1, req: "req-0002", reason: "its author never started (fixture)" }));
  assert.equal(redispatched.code, "CONTAMINATION_HOLD");
  assert.deepEqual({ chain: await chainFiles(e), files: await listing(e) }, before, "nothing written, nothing chained");

  let next = await harness.next(e.runDir);
  const head = next.actions[0];
  assert.deepEqual([head.action, head.phase.step, head.phase.name, head.steps, head.endInstead, head.requests],
    ["misjudgement_hold", 1, "close_requests", [...blind.HOLD_STEPS], blind.STOP_STEPS.slice(2),
      [{ label: "req-0001", chained: true, auditRulesVersion: V16, entries: [{ tool: "Read", id: "toolu_fixture_1", rule: "unverifiable_tool_error" }] }]]);
  assert.deepEqual(actionsOf(next).slice(1).sort(), ["close req-0003", "wait_or_close req-0002"], "as a stopped run: no claim, no redispatch");
  const status = await harness.status(e.runDir);
  assert.deepEqual([status.stopGates.stopped, status.stopGates.contamination.hold.phase.step, status.stopGates.contamination.hold.rules], [true, 1, [...blind.MISJUDGEMENT_HOLD.rules]]);
  for (const req of ["req-0003", "req-0002"]) assert.equal((await harness.closeRequest(e.runDir, { epoch: 1, req, reason: "hold step 1 (fixture)" })).acceptanceLost.lost, false, req);
  next = await harness.next(e.runDir);
  assert.deepEqual([next.actions[0].action, next.actions[0].phase.name], ["misjudgement_hold", "stop_task"]);
  await control(harness as unknown as HoldModule, e, "stop");
  next = await harness.next(e.runDir);
  assert.deepEqual([next.actions[0].phase.step, next.actions[0].phase.name, next.actions[0].phase.harness], [4, "fix_rules", []], "the rules are still the held audit's");
  assert.equal((await outcome(() => harness.claim(e.runDir, { epoch: 1, req: "req-0003" }))).code, "CONTAMINATION_HOLD", "a closed request is not claimed either");

  // Mixed contamination in one request (an unknown error text and a shell loop): stopped as before, with why the hold is not granted.
  const mixed = await heldRun(t, harness as unknown as HoldModule, SMALL);
  const first = await harness.claim(mixed.runDir, { epoch: 1, req: "req-0001" });
  await writeTranscript({ subagents: mixed.subagents, firstUser: first.spawn.prompt, finalText: "An answer (fixture).\n", tools: [
    { name: "Read", input: { file_path: path.join(mixed.packet("req-0001"), "request.txt") }, result: UNKNOWN_ERROR, isError: true },
    { name: "Bash", input: { command: `cd "${mixed.packet("req-0001").split(path.sep).join("/")}/parts" && for f in part-0*.txt; do head -c 20 "$f"; done` }, result: "The stage" }] });
  await harness.publish(mixed.runDir, { epoch: 1, req: "req-0001" });
  await harness.audit(mixed.runDir, { epoch: 1, req: "req-0001" });
  const stopped = await outcome(() => harness.claim(mixed.runDir, { epoch: 1, req: "req-0002" }));
  assert.equal(stopped.code, "CONTAMINATION_STOP");
  assert.deepEqual(codes(stopped.details.contamination.holdNotGranted), ["rule_not_held"]);
  const mixedNext = await harness.next(mixed.runDir);
  assert.deepEqual([mixedNext.actions[0].action, codes(mixedNext.stopGates.contamination.holdNotGranted)], ["contamination_stop", ["rule_not_held"]]);

  // D8 at the same time (a close whose call can take no answer any more): stopped, not held.
  const both = await heldRun(t, harness as unknown as HoldModule, SMALL);
  await answered(both, harness as unknown as HoldModule, 0, prompt => failedReadAuthor(both, "req-0001", prompt, UNKNOWN_ERROR));
  assert.equal((await outcome(() => harness.claim(both.runDir, { epoch: 1, req: "req-0002" }))).code, "CONTAMINATION_HOLD", "held");
  await both.setCall(2, "unknown");
  const lost = await outcome(() => harness.claim(both.runDir, { epoch: 1, req: "req-0003" }));
  assert.equal(lost.code, "CONTAMINATION_STOP", JSON.stringify(lost));
  assert.deepEqual([lost.details.acceptanceLost.stopped, codes(lost.details.contamination.holdNotGranted)], [true, ["acceptance_lost"]]);
  assert.deepEqual((await harness.next(both.runDir)).actions.slice(0, 2).map((item: Json) => item.action), ["contamination_stop", "acceptance_lost_stop"]);
});

test("M287 part A (H4): the harness pin — two copies of the harness, one changed: in a pinned run the changed copy's publish, audit, claim, redispatch and abandon-author refuse with HARNESS_CHANGED and write nothing, its close, next, status, operator-input and audit-final do not (audit-final reports harness.unchanged false); a run without a pin is not gated", async t => {
  const pinned = await harnessCopy(t, "pinned");
  const changed = await harnessCopy(t, "changed", { "carry.mjs": [["// Carrying a task of an earlier blind instance into a new one", "// (a changed copy) Carrying a task of an earlier blind instance into a new one"]] },
    { "extra.mjs": "export const extra = 1;\n" });
  const P = pinned.module, Q = changed.module;
  assert.equal((await P.harnessFingerprint()).sha256, (await blind.harnessFingerprint()).sha256, "a copy of the same code has the same pin");
  const e = await heldRun(t, P, SMALL);
  const config = await readJson(path.join(e.runDir, "run.json"));
  assert.deepEqual([config.misjudgementHold, config.harnessPin.normalization, config.harnessPin.auditRulesVersion, config.harnessPin.sha256, blind.validHarnessPin(config.harnessPin)],
    [blind.MISJUDGEMENT_HOLD, "lf", V16, (await P.harnessFingerprint()).sha256, true]);
  assert.ok(Object.keys(config.harnessPin.files).includes("run.mjs") && Object.keys(config.harnessPin.files).every(name => name.endsWith(".mjs")));
  const one = await P.claim(e.runDir, { epoch: 1, req: "req-0001" });
  assert.equal((await P.claim(e.runDir, { epoch: 1, req: "req-0002" })).claimed, true);
  const author = await cleanAuthor(e, "req-0001", one.spawn.prompt, "A clean answer (fixture).\n");
  const before = { chain: await chainFiles(e), files: await listing(e) };
  for (const [command, run] of [
    ["publish", () => Q.publish(e.runDir, { epoch: 1, req: "req-0001" })],
    ["audit", () => Q.audit(e.runDir, { epoch: 1, req: "req-0001" })],
    ["claim", () => Q.claim(e.runDir, { epoch: 1, req: "req-0003" })],
    ["redispatch", () => Q.redispatch(e.runDir, { epoch: 1, req: "req-0002", reason: "fixture" })],
    ["abandon-author", () => Q.abandonAuthor(e.runDir, { epoch: 1, req: "req-0001", transcript: author, reason: "fixture" })],
  ] as const) {
    const refused = await outcome(run);
    assert.equal(refused.code, "HARNESS_CHANGED", `${command}: ${JSON.stringify(refused)}`);
    assert.match(refused.message, new RegExp(`^${command} refused: the harness's code .* is not the code this run is pinned to \\(run.json harnessPin\\): carry\\.mjs changed, extra\\.mjs added\\. `));
    assert.deepEqual(refused.details.changedFiles.map((item: Json) => item.file), ["carry.mjs", "extra.mjs"]);
  }
  assert.deepEqual({ chain: await chainFiles(e), files: await listing(e) }, before, "nothing written, nothing chained");
  // Not gated: next, status, operator-input, close, audit-final (it reports the harness and fails harnessUnchanged).
  assert.ok(actionsOf(await Q.next(e.runDir)).includes("publish req-0001"));
  assert.equal((await Q.status(e.runDir)).stopGates.stopped, false);
  assert.equal((await Q.recordOperatorInput(e.runDir, { kind: "other", note: "fixture" })).recorded, true);
  assert.equal((await Q.closeRequest(e.runDir, { epoch: 1, req: "req-0003", reason: "fixture" })).closed, true);
  const finalQ = await Q.auditFinal(e.runDir, { write: false });
  assert.deepEqual([finalQ.harness.unchanged, finalQ.harness.changedFiles, finalQ.conditions.harnessUnchanged, finalQ.harness.pinned === config.harnessPin.sha256, finalQ.reaudits],
    [false, ["carry.mjs", "extra.mjs"], false, true, []]);
  // The pinned code goes on.
  assert.equal((await P.publish(e.runDir, { epoch: 1, req: "req-0001" })).published, true);
  const finalP = await P.auditFinal(e.runDir, { write: false });
  assert.deepEqual([finalP.harness.unchanged, finalP.conditions.harnessUnchanged, Object.keys(finalP.conditions).length], [true, true, 18]);

  // A run made without a pin (every run before): the changed copy is not gated, and nothing of it is reported.
  const plain = await heldRun(t, P, SMALL, { plain: true });
  assert.equal(Object.hasOwn(await readJson(path.join(plain.runDir, "run.json")), "harnessPin"), false);
  assert.equal((await Q.claim(plain.runDir, { epoch: 1, req: "req-0001" })).claimed, true);
  assert.equal(Object.hasOwn(await Q.auditFinal(plain.runDir, { write: false }), "harness"), false);
});

/**
 * The run-15 situation, offline: a run made and judged by copy A (the rules before the fix: v15, which reads neither form's allow_large sentence),
 * with a clean req-0001, req-0002 whose author's Read of request.txt (312,798 bytes) failed with run-15 req-0015's text, and req-0003 queued.
 */
async function run15(t: TestContext, A: HoldModule, { big = true, engine = true }: { big?: boolean; engine?: boolean } = {}) {
  const line = "Synthetic request line of the regression for run-15-blind req-0015, padded to one hundred bytes ...";
  const request = big ? `${line}\n`.repeat(3127) + `${line.slice(0, 97)}\n` : SMALL[1];
  if (big) assert.equal(Buffer.byteLength(request), 312_798);
  const e = await heldRun(t, A, [SMALL[0], request, SMALL[2]]);
  const clean = await answered(e, A, 0, prompt => cleanAuthor(e, "req-0001", prompt, "A clean answer (fixture).\n", [{ name: "Read",
    input: { file_path: path.join(e.packet("req-0001"), "parts", "part-001.txt") }, result: "Wasted call \u2014 file unchanged since your last Read. Refer to that earlier tool_result instead." }]));
  assert.deepEqual([clean.audited.verdict.clean, clean.audited.auditRulesVersion], [true, V15]);
  const misjudged = await answered(e, A, 1, prompt => failedReadAuthor(e, "req-0002", prompt, big ? RUN15_TEXT : TOKEN_TEXT), { engine });
  assert.deepEqual([misjudged.audited.verdict.contaminated, misjudged.audited.contamination.map((item: Json) => [item.tool, item.rule]), misjudged.audited.auditRulesVersion],
    [true, [["Read", "unverifiable_tool_error"]], V15], "the misjudgement of v15");
  return e;
}
/** Hold steps 1 and 2 by copy A: close the queued request, stop the task (the engine records its call stopped in flight). */
async function closeAndStop(e: Held, A: HoldModule) {
  await A.closeRequest(e.runDir, { epoch: 1, req: "req-0003", reason: "hold step 1: queued, closed before its deadline (fixture)" });
  await control(A, e, "stop");
  await e.setCall(2, "sent_after_stop");
}

test("M287 part A (H4), the run-15 replay end to end: under v15 (copy A) req-0002's size-form Read error holds the run; its requests are closed and the task stopped; with the rules fixed (copy B, v16) the judging commands refuse until the reaudit, which clears exactly that entry (all 72 tamper variants refused, the interior ones of the review among them; req-0001 unchanged), moves the pin, and leads to the resume; audit-final and status report it", async t => {
  const A = (await harnessCopy(t, "rules-v15", { "audit.mjs": AS_V15 })).module;
  const B = (await harnessCopy(t, "rules-v16")).module;
  const e = await run15(t, A);
  let next = await A.next(e.runDir);
  assert.deepEqual([next.actions[0].action, next.actions[0].phase.name, actionsOf(next).slice(1)], ["misjudgement_hold", "close_requests", ["close req-0003"]]);
  await A.closeRequest(e.runDir, { epoch: 1, req: "req-0003", reason: "hold step 1: queued, closed before its deadline (fixture)" });
  assert.equal((await A.next(e.runDir)).actions[0].phase.name, "stop_task");
  await control(A, e, "stop");
  await e.setCall(2, "sent_after_stop");
  assert.deepEqual([(await A.next(e.runDir)).actions[0].phase.name, (await A.next(e.runDir)).actions[0].phase.harness], ["fix_rules", []]);
  assert.equal((await outcome(() => A.reaudit(e.runDir, { epoch: 1, req: "req-0002", reason: "r", note: "n" }))).code, "REAUDIT_RULES_UNCHANGED", "the rules are not fixed yet");

  // The rules fixed (copy B): next names the reaudit; the judging commands refuse until it.
  next = await B.next(e.runDir);
  assert.deepEqual([next.actions[0].action, next.actions[0].phase.step, next.actions[0].phase.name, next.actions[0].phase.harness, next.actions[0].phase.rules],
    ["misjudgement_hold", 5, "reaudit", ["audit.mjs"], { from: [V15], to: V16 }]);
  for (const command of [() => B.claim(e.runDir, { epoch: 1, req: "req-0003" }), () => B.audit(e.runDir, { epoch: 1, req: "req-0002" })])
    assert.equal((await outcome(command)).code, "HARNESS_CHANGED");
  const originalAudit = await fs.readFile(path.join(e.runDir, "state", "req-0002", "audit.json"));
  const result = await B.reaudit(e.runDir, { epoch: 1, req: "req-0002", reason: "Claude Code 2.1.309's size form with its allow_large sentence is the Read tool's own form (fixture)",
    note: "audit rules v16, H1 (fixture)", ownerNote: "误判类可暂停续跑 (fixture)" });
  assert.deepEqual([result.reaudited, result.rules, result.tamperCheck, result.collateral, result.verdict.contaminated, result.openCallAtStop, result.harness.changedFiles, result.next],
    [true, { from: V15, to: V16 }, { variants: blind.tamperVariants(RUN15_TEXT).length, accepted: 0 }, { requests: ["req-0001"], unchanged: true }, false, true, ["audit.mjs"], "resume_after_hold"]);
  assert.deepEqual(result.removed, [{ tool: "Read", id: "toolu_fixture_1", rule: "unverifiable_tool_error", errorTextSha256: sha(RUN15_TEXT), errorTextLength: RUN15_TEXT.length, formNow: "too_large" }]);
  assert.deepEqual(result.steps, blind.STANDARD_CLOSE_ORDER.slice(2));
  const record = await readJson(path.join(e.runDir, "state", "req-0002", "reaudit-1.json"));
  assert.deepEqual([record.schemaVersion, record.label, record.reason.startsWith("Claude Code 2.1.309"), record.ownerNote, record.hold.closedRequests, record.hold.openCallAtStop,
    record.original.sha256, record.original.auditRulesVersion, record.original.verdict.contaminated, record.audit.auditRulesVersion, record.audit.verdict.contaminated, record.harness.auditMjsSha256 === record.harness.after.files["audit.mjs"]],
  ["lightweight-blind-reaudit-v1", "req-0002", true, "误判类可暂停续跑 (fixture)", ["req-0003"], true, sha(originalAudit), V15, true, V16, false, true]);
  assert.deepEqual(record.harness.changedFiles.map((item: Json) => item.file), ["audit.mjs"]);
  const chained = await lastChained(e);
  assert.deepEqual([chained.kind, chained.action, chained.req, chained.rulesFrom, chained.rulesTo, chained.removed, Object.keys(chained.evidence), chained.harnessAfter],
    ["recovery", "reaudit", "req-0002", V15, V16, 1, ["state/req-0002/reaudit-1.json"], record.harness.after.sha256]);
  assert.ok((await fs.readFile(path.join(e.runDir, "state", "req-0002", "audit.json"))).equals(originalAudit), "audit.json is never rewritten");

  // The pin moved: copy B judges now, copy A refuses; next leads the resume (the exit too: the stop stopped a call in flight).
  assert.equal((await outcome(() => A.claim(e.runDir, { epoch: 1, req: "req-0003" }))).code, "HARNESS_CHANGED");
  next = await B.next(e.runDir);
  assert.deepEqual([next.stopGates.stopped, next.actions[0].action, next.actions[0].remaining, next.actions[0].steps, actionsOf(next).slice(1)],
    [false, "resume_after_hold", ["resume", "auto-on", "exit"], blind.STANDARD_CLOSE_ORDER.slice(2), ["intake"]]);
  assert.deepEqual(next.stopGates.historicalContamination, { rule: "D7 (blind-procedure.md section 15, step 5 item 12)", reaudited: true,
    requests: [{ label: "req-0002", reaudit: "state/req-0002/reaudit-1.json", auditRulesVersion: V15, entries: [{ tool: "Read", id: "toolu_fixture_1", rule: "unverifiable_tool_error" }] }] });
  await control(B, e, "resume");
  assert.deepEqual((await B.next(e.runDir)).actions[0].remaining, ["auto-on", "exit"]);
  await control(B, e, "auto-on");
  await control(B, e, "exit", { exitId: "retry_after_check" });
  next = await B.next(e.runDir);
  assert.deepEqual([actionsOf(next), Object.hasOwn(next.stopGates, "resumeAfterHold")], [["intake"], false]);
  assert.equal((await outcome(() => B.reaudit(e.runDir, { epoch: 1, req: "req-0002", reason: "r", note: "n" }))).code, "REAUDIT_LIMIT");

  // audit-final by the fixed rules: req-0002's chained audit is the reaudit's; the reaudit, the original contamination and the harness are listed.
  const final = await B.auditFinal(e.runDir, { write: false });
  const req2 = final.perRequest.find((item: Json) => item.label === "req-0002");
  assert.deepEqual([final.contaminated, req2.verdict.contaminated, req2.findingCodes, req2.auditRulesVersion, req2.originalAudit, req2.reaudits.map((item: Json) => [item.rulesFrom, item.rulesTo, item.removed])],
    [[], false, [], { chained: V16, current: V16 }, { file: "audit.json", auditRulesVersion: V15, contaminated: true, rules: ["unverifiable_tool_error"] }, [[V15, V16, 1]]]);
  assert.equal(Object.hasOwn(final.perRequest.find((item: Json) => item.label === "req-0001"), "originalAudit"), false);
  assert.deepEqual([final.reaudits.map((item: Json) => [item.req, item.rulesFrom, item.rulesTo]), final.historicalContamination.map((item: Json) => item.label), final.harness.unchanged,
    final.harness.transitions.length, final.harness.effective === record.harness.after.sha256, final.harness.pinned === record.harness.before.sha256, final.conditions.harnessUnchanged, final.chainRecords],
  [[["req-0002", V15, V16]], ["req-0002"], true, 1, true, true, true, (await chainFiles(e)).length]);
  const finalA = await A.auditFinal(e.runDir, { write: false });
  assert.deepEqual([finalA.harness.unchanged, finalA.conditions.harnessUnchanged, finalA.passed], [false, false, false], "audit-final by another harness than the pinned one does not pass");
});

test("M287 part A (H4): the rules lineage keeps audit-final never looser than the chained audit across a change of the rules version — in a pinned run a v15 audit that found contamination stays a finding under v16 (chained_audit_contaminated); a run without a pin is recomputed as before", async t => {
  const A = (await harnessCopy(t, "lineage-v15", { "audit.mjs": AS_V15 })).module;
  const B = (await harnessCopy(t, "lineage-v16")).module;
  for (const pinned of [true, false]) {
    const e = await heldRun(t, A, [SMALL[0], SMALL[1]], { plain: !pinned });
    await answered(e, A, 1, prompt => failedReadAuthor(e, "req-0002", prompt, TOKEN_TEXT));
    const final = await B.auditFinal(e.runDir, { write: false });
    const item = final.perRequest.find((entry: Json) => entry.label === "req-0002");
    assert.deepEqual([item.verdict.contaminated, item.findingCodes.includes("chained_audit_contaminated"), Object.hasOwn(final, "harness")], [false, pinned, pinned], `pinned ${pinned}`);
  }
});

test("M287 part A (H4): reaudit refuses before anything is written — the run has no hold, an option is missing, a request is still open, the task was not stopped, the rules are unchanged, the harness changed outside audit.mjs and transcripts.mjs, the request is not held or not audited", async t => {
  const A = (await harnessCopy(t, "refuse-v15", { "audit.mjs": AS_V15 })).module;
  const B = (await harnessCopy(t, "refuse-v16")).module;
  const commentOnly = (await harnessCopy(t, "refuse-comment", { "audit.mjs": [...AS_V15, ["const absolute = value =>", "// a comment only\nconst absolute = value =>"]] })).module;
  const e = await run15(t, A, { big: false });
  const reaudit = (module: HoldModule, req = "req-0002", extra: Json = {}) => outcome(() => module.reaudit(e.runDir, { epoch: 1, req, reason: "fixture", note: "fixture", ...extra }));
  const before = async () => ({ chain: await chainFiles(e), files: await listing(e) });
  const queued = await before();
  assert.equal((await reaudit(B)).code, "REAUDIT_REQUESTS_OPEN", "req-0003 queued");
  await A.closeRequest(e.runDir, { epoch: 1, req: "req-0003", reason: "fixture" });
  const closed = await before();
  assert.equal((await reaudit(B)).code, "REAUDIT_NOT_STOPPED");
  assert.notDeepEqual(queued, closed, "the close wrote its records; the refusals before and after it wrote none");
  assert.deepEqual(await before(), closed);
  await control(A, e, "stop");
  const snapshot = await before();
  // One at a time: each holds the run lock.
  const refusals: [string, () => Promise<Json>, string][] = [
    ["no note", () => reaudit(B, "req-0002", { note: " " }), "INVALID_OPTION"],
    ["the held audit's rules", () => reaudit(A), "REAUDIT_RULES_UNCHANGED"],
    ["a comment changed, the version not", () => reaudit(commentOnly), "REAUDIT_RULES_UNCHANGED"],
    ["a request not held", () => reaudit(B, "req-0001"), "REAUDIT_NOT_HELD"],
    ["a request closed", () => reaudit(B, "req-0003"), "INVALID_STATE"],
  ];
  for (const [name, refused, code] of refusals) assert.equal((await refused()).code, code, name);
  assert.deepEqual(await before(), snapshot, "nothing written, nothing chained");
  // run.mjs changed beside a new rules version: outside the files a hold's repair may change.
  const scope = (await harnessCopy(t, "refuse-scope", { "audit.mjs": [version("lightweight-blind-audit-rules-v16-scope")],
    "run.mjs": [["// Persistent state machine of one blind run", "// (changed) Persistent state machine of one blind run"]] })).module;
  const out = await reaudit(scope);
  assert.deepEqual([out.code, out.details.changedFiles.map((item: Json) => item.file)], ["REAUDIT_HARNESS_SCOPE", ["audit.mjs", "run.mjs"]]);
  assert.deepEqual(await before(), snapshot);
  // A run without the hold.
  const plain = await heldRun(t, B, SMALL, { plain: true });
  assert.equal((await outcome(() => B.reaudit(plain.runDir, { epoch: 1, req: "req-0001", reason: "r", note: "n" }))).code, "REAUDIT_UNSUPPORTED");
});

test("M287 part A (H4): a reaudit whose comparison fails is refused and chained (recovery reaudit_refused), the hold is void and the run stops by D7 — contamination left, a tamper variant accepted, engine_answer_missing come (only its going is allowed, the coordinator's decision of 2026-10-29), another request moved, the verdict changed", async t => {
  const A = (await harnessCopy(t, "abort-v15", { "audit.mjs": AS_V15 })).module;
  const B = (await harnessCopy(t, "abort-v16")).module;
  const unfixed = (await harnessCopy(t, "abort-unfixed", { "audit.mjs": [...AS_V15.slice(1), version("lightweight-blind-audit-rules-v16-unfixed")] })).module;
  const broad = (await harnessCopy(t, "abort-broad", { "audit.mjs": [version("lightweight-blind-audit-rules-v16-broad"),
    ["(${escapeRegExp(READ_ALLOW_LARGE_SENTENCE)})?$`;", "([^]*)$`;"]] })).module;
  const noWasted = (await harnessCopy(t, "abort-collateral", { "audit.mjs": [version("lightweight-blind-audit-rules-v16-collateral"),
    ["export const READ_UNCHANGED_NOTICE = \"Wasted call \\u2014", "export const READ_UNCHANGED_NOTICE = \"Wasted  call \\u2014"]] })).module;
  const cases: [string, HoldModule, (e: Held) => Promise<void>, string[], { engine?: boolean }][] = [
    ["the rules do not clear the entry", unfixed, async () => undefined, ["contamination_left"], {}],
    ["the rules accept tampered texts", broad, async () => undefined, ["tamper_variant_accepted"], {}],
    ["engine_answer_missing comes (the engine's saved answer is gone after the audit)", B, async e => {
      await fs.rm(path.join(e.callDir(1), "answer.txt"));
      await e.setCall(1, "sent");
    }, ["finding_codes_changed"], {}],
    ["another audited request's judgement moved", noWasted, async () => undefined, ["collateral_changed"], {}],
    ["the packet changed since the audit", B, async e => { await fs.writeFile(path.join(e.packet("req-0002"), "added.txt"), "x"); },
      ["contamination_left", "verdict_changed", "finding_codes_changed"], {}],
  ];
  for (const [name, fixed, change, expected, options] of cases) {
    const e = await run15(t, A, { big: false, ...options });
    await closeAndStop(e, A);
    await change(e);
    const refused = await outcome(() => fixed.reaudit(e.runDir, { epoch: 1, req: "req-0002", reason: "fixture", note: "fixture" }));
    assert.equal(refused.code, "REAUDIT_REFUSED", `${name}: ${JSON.stringify(refused)}`);
    assert.deepEqual(codes(refused.details.problems), expected, name);
    const chained = await lastChained(e);
    assert.deepEqual([chained.action, chained.problems, Object.keys(chained.evidence)], ["reaudit_refused", expected, ["state/req-0002/reaudit-refused-1.json"]], name);
    const record = await readJson(path.join(e.runDir, "state", "req-0002", "reaudit-refused-1.json"));
    assert.deepEqual([record.schemaVersion, codes(record.problems)], ["lightweight-blind-reaudit-refused-v1", expected], name);
    if (expected.includes("tamper_variant_accepted")) {
      // The over-broad rule takes anything after the form's tail: the variants at the end, the marker at three quarters and every word of the
      // allow_large sentence replaced (the interior variants of the review) are accepted.
      const [entry] = record.problems[0].entries;
      assert.deepEqual([record.problems[0].entries.length, entry.id, entry.variants.slice(0, 4)], [1, "toolu_fixture_1", ["suffix", "numbered_line", "repeated", "marker_3_4"]]);
      assert.ok(entry.variants.length > 20 && entry.variants.slice(4).every((item: string) => /^word_\d+$/.test(item) && Number(item.slice(5)) > TOKEN_TEXT.indexOf(ALLOW)), JSON.stringify(entry.variants));
    }
    if (expected.includes("collateral_changed")) assert.deepEqual(record.problems[0].requests.map((item: Json) => [item.label, item.after.contaminated]), [["req-0001", true]]);
    if (name.startsWith("engine_answer_missing")) assert.deepEqual([record.problems[0].appeared, record.problems[0].disappeared], [["engine_answer_missing"], []], name);
    // The hold is void: the run stops by D7 (as judged by the pinned code, copy A), and no reaudit follows.
    const next = await A.next(e.runDir);
    assert.deepEqual([next.actions[0].action, codes(next.stopGates.contamination.holdNotGranted)], ["contamination_stop", ["reaudit_refused"]], name);
    assert.equal((await outcome(() => A.claim(e.runDir, { epoch: 1, req: "req-0003" }))).code, "CONTAMINATION_STOP", name);
    assert.equal((await outcome(() => fixed.reaudit(e.runDir, { epoch: 1, req: "req-0002", reason: "fixture", note: "fixture" }))).code, "REAUDIT_HOLD_VOID", name);
  }
});

test("M287 part A (H4): a run without misjudgementHold prints as before — next, status, claim's refusal and audit-final have no field of the hold or the pin (this test uses no new interface: it passes on the harness of eb3134d too)", async t => {
  const e = await heldRun(t, harness as unknown as HoldModule, SMALL, { plain: true });
  const config = await readJson(path.join(e.runDir, "run.json"));
  assert.deepEqual([Object.hasOwn(config, "misjudgementHold"), Object.hasOwn(config, "harnessPin")], [false, false]);
  await answered(e, harness as unknown as HoldModule, 0, prompt => failedReadAuthor(e, "req-0001", prompt, UNKNOWN_ERROR));
  const refused = await outcome(() => harness.claim(e.runDir, { epoch: 1, req: "req-0002" }));
  assert.equal(refused.code, "CONTAMINATION_STOP");
  assert.match(refused.message, /^claim refused: this run is stopped by rule D7 .*: the chained audit of req-0001 found it contaminated\. Nothing was written or chained\. The pre-written steps: \(1\) /);
  assert.deepEqual(Object.keys(refused.details).sort(), ["acceptanceLost", "auditPending", "contamination", "steps", "stopped"]);
  assert.deepEqual(Object.keys(refused.details.contamination).sort(), ["enforced", "requests", "rule", "stopped"]);
  const next = await harness.next(e.runDir);
  assert.deepEqual(actionsOf(next), ["contamination_stop", "close req-0002", "close req-0003"]);
  assert.deepEqual(Object.keys(next.actions[0]).sort(), ["action", "requests", "rule", "steps", "why"]);
  assert.deepEqual(Object.keys(next.stopGates).sort(), ["acceptanceLost", "auditPending", "contamination", "stopped"]);
  assert.deepEqual(Object.keys(next.stopGates.contamination).sort(), ["enforced", "requests", "stopped"]);
  assert.deepEqual(Object.keys((await harness.status(e.runDir)).stopGates.contamination).sort(), ["enforced", "requests", "stopped"]);
  const final = await harness.auditFinal(e.runDir, { write: false });
  assert.deepEqual(Object.keys(final.conditions), ["chainValid", "allAudited", "noClosed", "noContaminated", "exactlyOneAuthorEach", "authorsDistinct", "promptShaConsistent",
    "modelIdentityTruthful", "canary", "deploymentChecks", "relayIdle", "noIntakeSkipped", "relayRecords", "engineCalls", "noUnchainedRecords", "operatorInputsRecorded", "noFindings"]);
  for (const key of ["harness", "reaudits", "reauditsRefused", "historicalContamination"]) assert.equal(Object.hasOwn(final, key), false, key);
  for (const key of ["originalAudit", "reaudits"]) assert.equal(Object.hasOwn(final.perRequest[0], key), false, key);
  // An old report (no harness field) is read by auditFinalConditions as before: no harnessUnchanged.
  assert.equal(Object.hasOwn(blind.auditFinalConditions(final), "harnessUnchanged"), false);
});

test("M287 part A (H4): blind.mjs init --misjudgement-hold needs --stop-gates and writes misjudgementHold and harnessPin; reaudit needs --reason and --note; reinit-blind-run keeps the hold and pins the new run again; carry reads an audit-final record's reaudits and harness (none and null for a record before them)", { timeout: 120_000 }, async t => {
  const root = await tempDirectory(t);
  const relay = path.join(root, "relay-runtime"), claude = path.join(root, "claude-projects");
  await fs.mkdir(claude, { recursive: true });
  const cli = (...args: string[]) => spawnSync(process.execPath, [BLIND_CLI, ...args], { encoding: "utf8" });
  const base = ["--relay-runtime", relay, "--model", BLIND_MODEL, "--transcripts", claude];
  const noGates = cli("init", "--run", path.join(root, "a"), ...base, "--misjudgement-hold");
  assert.equal(noGates.status, 1);
  assert.equal(JSON.parse(noGates.stderr).code, "INVALID_OPTION");
  assert.equal(cli("init", "--run", path.join(root, "b"), ...base, "--stop-gates", "--misjudgement-hold=yes").status, 1, "a switch takes no value");
  const made = cli("init", "--run", path.join(root, "c"), ...base, "--stop-gates", "--misjudgement-hold");
  assert.equal(made.status, 0, made.stderr);
  const config = await readJson(path.join(root, "c", "run.json"));
  assert.deepEqual([config.misjudgementHold, config.stopGates, blind.validHarnessPin(config.harnessPin), config.harnessPin.sha256], [blind.MISJUDGEMENT_HOLD, blind.STOP_GATES, true,
    (await blind.harnessFingerprint()).sha256]);
  const missing = cli("reaudit", "--run", path.join(root, "c"), "--epoch", "1", "--req", "req-0001", "--reason", "fixture");
  assert.deepEqual([missing.status, JSON.parse(missing.stderr).code, JSON.parse(missing.stderr).error], [1, "INVALID_OPTION", "--note is required."]);

  // reinit-blind-run keeps the hold (and the stop gates), and pins the new run to the harness that makes it.
  const prepare = await import(pathToFileURL(PREPARE_CLI).href) as BlindPrepareModule;
  const target = path.join(root, "instance"), blindRun = path.join(root, "blind-run"), packetsRoot = path.join(root, "bp", randomUUID().slice(0, 8));
  await fs.mkdir(path.join(target, ".lightweight-instance"), { recursive: true });
  await harness.initRun(blindRun, { relayRuntime: path.join(target, "app-data", "live-api", "blind-relay"), relayOrigin: "http://127.0.0.1:9806", relayModel: BLIND_MODEL,
    tasksRoot: path.join(target, "app-data", "lightweight", "tasks"), transcriptRoots: [claude], rotation: 5, canaryRecord: null, packetsRoot, requireDeploymentChecks: true,
    programToolSelftest: true, stopGates: blind.STOP_GATES, misjudgementHold: blind.MISJUDGEMENT_HOLD });
  await fs.writeFile(path.join(target, ".lightweight-instance", "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target, blindRun, packetsRoot }));
  await prepare.reinitBlindRun({ target, reason: "M287 part A test: the hold is kept" });
  const again = await readJson(path.join(blindRun, "run.json"));
  assert.deepEqual([again.misjudgementHold, again.stopGates, again.harnessPin.sha256], [blind.MISJUDGEMENT_HOLD, blind.STOP_GATES, (await blind.harnessFingerprint()).sha256]);

  // carry: the earlier blind run's latest audit-final record, as it gives its reaudits and harness.
  const carry = await import(blindUrl("carry.mjs")) as CarryModule;
  const earlier = await earlierInstance(t);
  const quiet = { isListening: async () => false, reparsePoints: async () => [] };
  const plan = async (name: string) => carry.planCarry({ earlier: earlier.earlier, taskId: earlier.taskId, target: path.join(earlier.root, name) }, quiet);
  await fs.mkdir(path.join(earlier.root, "new-1", ".lightweight-instance"), { recursive: true });
  await fs.mkdir(path.join(earlier.root, "new-1", "app-data"), { recursive: true });
  const old = await plan("new-1");
  assert.deepEqual([old.auditFinal.reaudits, old.auditFinal.harness], [[], null], "a record before them");
  const record = await readJson(earlier.auditFile);
  const reaudits = [{ seq: 9, req: "req-0001", file: "state/req-0001/reaudit-1.json", rulesFrom: V15, rulesTo: V16, removed: 1 }];
  const harnessFacts = { pinned: "a".repeat(64), effective: "b".repeat(64), current: "b".repeat(64), transitions: [], unchanged: true, changedFiles: [] };
  await fs.writeFile(path.join(earlier.blindRun, "audit-final-2099-01-01T00-00-00-000Z.json"), JSON.stringify({ ...record, auditedAt: "2099-01-01T00:00:00.000Z", reaudits, harness: harnessFacts }));
  await fs.mkdir(path.join(earlier.root, "new-2", ".lightweight-instance"), { recursive: true });
  await fs.mkdir(path.join(earlier.root, "new-2", "app-data"), { recursive: true });
  const later = await plan("new-2");
  assert.deepEqual([later.auditFinal.reaudits, later.auditFinal.harness, later.auditFinal.acceptedBy], [reaudits, harnessFacts, "passed"]);
  assert.deepEqual([blind.auditFinalConditions({ harness: { unchanged: false } }).harnessUnchanged, blind.auditFinalConditions({ harness: harnessFacts }).harnessUnchanged], [false, true]);
});
