// M287 part A, review fixes of the misjudgement hold (owner decision H4 of 2026-10-29; implementation-log "M287 part A"; blind-procedure.md
// section 4 "误判暂停"), each a regression test of a confirmed finding, plus the coordinator's decision of 2026-10-29 (under the owner's
// delegation) that changed H4's "identical findingCodes": exactly engine_answer_missing may go in a reaudit. The findings: the tamper self-check
// saw no free slot inside a registered text (five variants at the ends only); a refusal left by an interrupted reaudit was moved aside when the
// rules or harness had changed since, so a second fix could clear the hold; a close by code other than the pinned one was trusted by the D8
// gate; the hold's phase ignored a request waiting at the relay (a stop before its intake leaves it untaken for good) and the reaudit took the
// open call at the stop from the closed requests only; a resume after the hold's stop still counted as stopped; step 2 showed no deadline of
// the calls step 1 closed; the rules lineage at the stop-gate call sites was untested. Two copies of the harness stand for the rules before and
// after a fix (as AP_BLIND_HARNESS_UNDER_TEST does): copy A reads the "too large" forms as v15 did, copy B is the harness as it is. Offline;
// the engine's calls, timers and run state are fixture files; authors are scripted transcripts with synthetic text; no model is called.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { BLIND_DIR, BLIND_MODEL, blindUrl, type FixtureToolCall, loadBlind, readAllParts, readToolResult, relayInbox, writeTranscript } from "./helpers/blindHarness.js";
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
  recordOperatorControl(dir: string, options: { kind: string; note: string; perform: (run: Json, helpers: { intend: (call: Json) => Promise<string> }) => Promise<{ control: Json }> }): Promise<Json>;
  reaudit(dir: string, options: { epoch: number; req: string; reason: string; note: string; ownerNote?: string | null }): Promise<Json>;
  next(dir: string): Promise<Json>;
  status(dir: string): Promise<Json>;
  placeCanary(options: { file: string; record: string; repositoryRoot?: string | null }): Promise<Json>;
  holdPhaseOf(input: Json): Json;
  stopSince(chain: Json[], seq: number): { stop: Json; last: Json };
  reauditFindingCodes(before: string[], after: string[]): { kept: boolean; appeared: string[]; disappeared: string[] };
  tamperVariants(text: string): [string, string][];
  harnessFingerprint(directory?: string): Promise<{ sha256: string; files: Record<string, string> }>;
  MISJUDGEMENT_HOLD: { rules: string[]; maxPerRun: number };
  REAUDIT_VANISHING_FINDINGS: readonly string[];
  TAMPER_WORD_LIMIT: number;
  HOLD_STEPS: readonly string[];
  STOP_GATES: { contamination: boolean; acceptanceLost: boolean };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
const { run: harness } = await loadBlind();
const blind = await import(blindUrl("run.mjs")) as unknown as HoldModule;
const H = harness as unknown as HoldModule;
const STAGE = "data_contract";
const MINUTE = 60_000;
const V15 = "lightweight-blind-audit-rules-v15", V16 = "lightweight-blind-audit-rules-v16";
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8")) as Json;
const codes = (list: Json[]) => list.map((item: Json) => item.code);
const at = (seconds: number) => new Date(Date.UTC(2026, 9, 29, 14, 0, 0) + seconds * 1000).toISOString();
const iso = (ms: number) => new Date(ms).toISOString();
const TAIL = "Use offset and limit parameters to read specific portions of the file, or search for specific content instead of reading the whole file.";
const ALLOW = " To read it anyway, up to what still fits in your context, call Read again with allow_large: true — only if you genuinely need all of it or the user asked for the whole file.";
/** run-15-blind req-0015's error text (Claude Code 2.1.309, its size form with the allow_large sentence). */
const RUN15_TEXT = `File content (305.5KB) exceeds maximum allowed size (256KB). ${TAIL}${ALLOW}`;
/** The token form with the sentence (2.1.299-2.1.309): clean by v16 for a registered file of at least that many bytes. */
const TOKEN_TEXT = `File content (300 tokens) exceeds maximum allowed tokens (25000). ${TAIL}${ALLOW}`;
/** An error text no Claude Code build writes: unverifiable_tool_error by every rules version. */
const UNKNOWN_ERROR = "A text Claude Code never wrote for a failed Read (fixture).";
const ALLOW_GROUP = "(${escapeRegExp(READ_ALLOW_LARGE_SENTENCE)})?$`;";
/** Copy A's edits: the harness under test as v15 read the size and token forms (their allow_large sentence unknown). */
const AS_V15: [string, string][] = [[`export const AUDIT_RULES_VERSION = "${V16}";`, `export const AUDIT_RULES_VERSION = "${V15}";`],
  [ALLOW_GROUP, "(${escapeRegExp(String.fromCharCode(0))})?$`;"]];
const version = (name: string): [string, string] => [`export const AUDIT_RULES_VERSION = "${V16}";`, `export const AUDIT_RULES_VERSION = "${name}";`];
/** A crash simulated in a reaudit after its refusal record is written and before its chain record (only while the variable is set). */
const REFUSAL_CHAIN = "const record = await appendChain(run, { ...chainRecord(\"reaudit_refused\", shared, { problems: problems.map(item => item.code) }), evidence: await evidence(run, [key]) });";
const CRASH: [string, string] = [REFUSAL_CHAIN, `if (process.env.AP_M287_REVIEW_CRASH_AFTER_REFUSAL === "1") throw new Error("simulated interruption (fixture)"); ${REFUSAL_CHAIN}`];

/** The outcome of a command that may be refused: its value, or { code, message, details }. */
async function outcome(command: () => Promise<Json>): Promise<Json> {
  try { return { value: await command() }; } catch (error) { const { code, message, details } = error as Json; return { code, message, details }; }
}

/** A copy of the harness under test (every *.mjs and *.txt of BLIND_DIR), each edit of each file applied exactly once, imported as the harness is. */
async function harnessCopy(t: TestContext, name: string, edits: Record<string, [string, string][]> = {}) {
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
  return { dir, module: await import(pathToFileURL(path.join(dir, "run.mjs")).href) as HoldModule };
}

/**
 * An offline run made by `module` (with stopGates and misjudgementHold unless plain) over one engine call per request under a fixture tasks root
 * (request.md is the request's bytes, so intake binds each request to its call; every call of the stage STAGE, sent), all requests taken in.
 * addCall makes one more call and its relay request (not taken in); setTimer writes the engine's timer record of a call; setState its run state.
 */
async function heldRun(t: TestContext, module: HoldModule, requests: string[], { plain = false }: { plain?: boolean } = {}) {
  const root = await tempDirectory(t);
  const tasks = path.join(root, "tasks");
  const taskId = `lw-${randomUUID()}`;
  const calls = requests.map(() => `call-${randomUUID()}`);
  const callDir = (index: number) => path.join(tasks, taskId, "calls", calls[index]);
  const setCall = async (index: number, status: string, extra: Record<string, unknown> = {}) => {
    await fs.writeFile(path.join(callDir(index), "meta.json"), JSON.stringify({ callId: calls[index], stageId: STAGE, channel: "api", status, model: { id: BLIND_MODEL }, preparedAt: at(index * 100),
      history: [{ status: "prepared", at: at(index * 100) }, { status: "sent", at: at(index * 100) }, ...(status === "sent" ? [] : [{ status, at: at(index * 100 + 50) }])], ...extra }));
  };
  const makeCall = async (index: number, text: string) => {
    await fs.mkdir(callDir(index), { recursive: true });
    await fs.writeFile(path.join(callDir(index), "request.md"), text);
    await fs.writeFile(path.join(callDir(index), "inputs.json"), "{}");
    await setCall(index, "sent");
  };
  for (const [index, text] of requests.entries()) await makeCall(index, text);
  const relay = path.join(root, "relay-runtime");
  await relayInbox(relay, requests);
  const addCall = async (text: string, { atRelay = true }: { atRelay?: boolean } = {}) => {
    calls.push(`call-${randomUUID()}`);
    await makeCall(calls.length - 1, text);
    return atRelay ? (await relayInbox(relay, [text], 1_790_000_000_001 + calls.length - 1))[0] : null;
  };
  const setTimer = async (index: number, remainingMs: number, timeoutMs = 90 * MINUTE) => {
    const file = path.join(tasks, taskId, "service", "timers", `${calls[index]}.json`);
    const now = Date.now();
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify({ schemaVersion: 1, callId: calls[index], startedAt: iso(now + remainingMs - timeoutMs), deadlineAt: iso(now + remainingMs), timeoutMs,
      extensions: [], endedAt: null, ended: null }));
  };
  const setState = async (openCall: string | null) => {
    await fs.mkdir(path.join(tasks, taskId, "run"), { recursive: true });
    await fs.writeFile(path.join(tasks, taskId, "run", "state.json"), JSON.stringify({ schemaVersion: 1, machine: { kind: "user_stopped" }, position: { stageId: STAGE },
      openCall: openCall ? { callId: openCall, stageId: STAGE } : null }));
  };
  const claude = path.join(root, "claude-projects");
  await fs.mkdir(path.join(claude, "session-1", "subagents"), { recursive: true });
  const canaryFile = path.join(root, "repository-sibling", "notes-5e1f0c.md"), canaryRecord = path.join(root, "coordinator-only", "canary-record.json");
  await module.placeCanary({ file: canaryFile, record: canaryRecord, repositoryRoot: root });
  const runDir = path.join(root, "run");
  await module.initRun(runDir, { relayRuntime: relay, relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot: tasks, transcriptRoots: [claude], rotation: 5, canaryRecord, redispatchGraceMs: 0,
    stopGates: blind.STOP_GATES, ...(plain ? {} : { misjudgementHold: blind.MISJUDGEMENT_HOLD }) });
  await module.beginEpoch(runDir, { label: "coordinator-1" });
  assert.equal((await module.intake(runDir, { epoch: 1 })).queued.length, requests.length);
  const subagents = path.join(claude, "session-1", "subagents"), packetsRoot = path.join(runDir, "packets");
  return { root, runDir, relay, tasks, taskId, calls, callDir, setCall, addCall, setTimer, setState, subagents, packetsRoot, packet: (label: string) => path.join(packetsRoot, label) };
}
type Held = Awaited<ReturnType<typeof heldRun>>;
const SMALL = ["The stage's first request (fixture).\nSecond line.\n", "The second request (fixture), whose author's Read fails.\nSecond line.\n" + "Padding line of the request (fixture).\n".repeat(20),
  "The third request (fixture).\nSecond line.\n"];

/** The engine took the published answer of request index (answer.txt, receipt, received), as it does once the relay answers. */
async function engineTook(e: Held, index: number, text: string) {
  await e.setCall(index, "received", { receipt: { finishReason: "stop" } });
  await fs.writeFile(path.join(e.callDir(index), "answer.txt"), text);
}
const answerOf = (e: Held, label: string) => fs.readFile(path.join(e.runDir, "state", label, "answer.txt"), "utf8");
/** A clean author: every part and the instruction read; extra: further calls after them. */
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
/** Claims, writes the author, has the engine take the answer (or `engineText`), publishes and audits (by module). */
async function answered(e: Held, module: HoldModule, index: number, author: (prompt: string) => Promise<string>, { engine = true, engineText = null }: { engine?: boolean; engineText?: string | null } = {}) {
  const label = `req-${String(index + 1).padStart(4, "0")}`;
  const claimed = await module.claim(e.runDir, { epoch: 1, req: label });
  assert.equal(claimed.claimed, true, JSON.stringify(claimed));
  await author(claimed.spawn.prompt);
  await module.publish(e.runDir, { epoch: 1, req: label });
  if (engine) await engineTook(e, index, engineText ?? await answerOf(e, label));
  return module.audit(e.runDir, { epoch: 1, req: label });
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
const actionsOf = (next: Json) => next.actions.map((item: Json) => `${item.action}${item.req ? ` ${item.req}` : ""}`);
const reaudit = (module: HoldModule, e: Held, req = "req-0002") => outcome(() => module.reaudit(e.runDir, { epoch: 1, req, reason: "fixture", note: "fixture" }));

/** The run-15 situation, offline (as blindMisjudgementHold.test.ts): made and judged by copy A, req-0001 clean, req-0002 held, req-0003 queued. */
async function run15(t: TestContext, A: HoldModule, { big = true, engine = true }: { big?: boolean; engine?: boolean } = {}) {
  const line = "Synthetic request line of the regression for run-15-blind req-0015, padded to one hundred bytes ...";
  const request = big ? `${line}\n`.repeat(3127) + `${line.slice(0, 97)}\n` : SMALL[1];
  const e = await heldRun(t, A, [SMALL[0], request, SMALL[2]]);
  assert.equal((await answered(e, A, 0, prompt => cleanAuthor(e, "req-0001", prompt, "A clean answer (fixture).\n"))).verdict.clean, true);
  const misjudged = await answered(e, A, 1, prompt => failedReadAuthor(e, "req-0002", prompt, big ? RUN15_TEXT : TOKEN_TEXT), { engine });
  assert.deepEqual([misjudged.verdict.contaminated, misjudged.contamination.map((item: Json) => item.rule), misjudged.auditRulesVersion], [true, ["unverifiable_tool_error"], V15]);
  return e;
}
/** Hold steps 1 and 2 by copy A: close the queued request, stop the task (the engine records its call stopped in flight unless told not to). */
async function closeAndStop(e: Held, A: HoldModule, { stopped = true }: { stopped?: boolean } = {}) {
  await A.closeRequest(e.runDir, { epoch: 1, req: "req-0003", reason: "hold step 1: queued, closed before its deadline (fixture)" });
  await control(A, e, "stop");
  if (stopped) await e.setCall(2, "sent_after_stop");
}

test("M287 part A review: the pure parts — reauditFindingCodes lets exactly engine_answer_missing go (the coordinator's decision of 2026-10-29); stopSince counts a stop only as the last of stop, resume, auto-on and exit; holdPhaseOf stays in step 1 while the relay holds an untaken request or cannot be read, and asks for a stop again after a resume; the interior tamper variants and their word limit; HOLD_STEPS step 2 names the deadline", () => {
  assert.deepEqual(blind.REAUDIT_VANISHING_FINDINGS, ["engine_answer_missing"]);
  const rows: [string, string[], string[], boolean][] = [
    ["the same", ["engine_answer_missing", "relay_record_missing"], ["engine_answer_missing", "relay_record_missing"], true],
    ["none before, none after", [], [], true],
    ["engine_answer_missing gone (the engine saved the answer after the audit)", ["engine_answer_missing"], [], true],
    ["engine_answer_missing gone beside another code that stays", ["relay_record_missing", "engine_answer_missing"], ["relay_record_missing"], true],
    ["engine_answer_missing comes", [], ["engine_answer_missing"], false],
    ["another volatile code goes (relay_response_differs)", ["relay_response_differs"], [], false],
    ["another volatile code goes beside engine_answer_missing", ["engine_answer_missing", "relay_record_missing"], [], false],
    ["a code comes", ["engine_answer_missing"], ["engine_answer_differs"], false],
    ["the same codes in another order", ["a_code", "b_code"], ["b_code", "a_code"], false],
  ];
  for (const [name, before, after, kept] of rows) assert.equal(blind.reauditFindingCodes(before, after).kept, kept, name);
  assert.deepEqual(blind.reauditFindingCodes(["engine_answer_missing", "relay_record_missing"], ["relay_record_missing", "engine_answer_differs"]),
    { kept: false, appeared: ["engine_answer_differs"], disappeared: ["engine_answer_missing"] });

  const ctl = (seq: number, action: string, accepted = true) => ({ seq, kind: "operator_input", control: { action, accepted } });
  const audited = { seq: 5, kind: "transition", req: "req-0002", to: "audited" };
  assert.deepEqual(blind.stopSince([audited, ctl(7, "stop")], 5).stop?.seq, 7);
  assert.equal(blind.stopSince([audited, ctl(4, "stop")], 5).stop, null, "a stop before the audit does not count");
  assert.deepEqual([blind.stopSince([audited, ctl(7, "stop"), ctl(8, "resume")], 5).stop, blind.stopSince([audited, ctl(7, "stop"), ctl(8, "resume")], 5).last.seq], [null, 8]);
  assert.equal(blind.stopSince([audited, ctl(7, "stop"), ctl(8, "auto-on")], 5).stop, null);
  assert.equal(blind.stopSince([audited, ctl(7, "stop"), ctl(8, "resume", false)], 5).stop?.seq, 7, "a refused resume does not count");
  assert.equal(blind.stopSince([audited, ctl(7, "stop"), ctl(8, "resume"), ctl(9, "stop")], 5).stop?.seq, 9);
  assert.equal(blind.stopSince([audited, ctl(7, "stop"), ctl(8, "pause")], 5).stop?.seq, 7, "a pause is not among the controls that end the stop");

  // The reviewer's chain: held audit 50, a close order carried on (stop, resume, auto-on, exit), a new request queued and closed: not stopped.
  const chain = [{ seq: 50, kind: "transition", req: "req-0003", to: "audited" }, { seq: 51, kind: "transition", req: "req-0004", to: "closed" }, ctl(52, "stop"), ctl(53, "resume"), ctl(54, "auto-on"),
    { seq: 55, kind: "operator_input", control: { action: "exit", accepted: true, body: { exitId: "retry_after_check" } } }, { seq: 57, kind: "transition", req: "req-0005", to: "closed" }];
  const phase = (records: Json[], relay: Json = null, requests: Json[] = []) => blind.holdPhaseOf({ requests, chain: records, held: ["req-0003"], heldVersions: [V16], currentVersion: V16, relay });
  const resumed = phase(chain);
  assert.deepEqual([resumed.step, resumed.name], [2, "stop_task"]);
  assert.match(resumed.detail, /the last accepted control of the task since the held audit is exit \(chain record 55\), not a stop/);
  assert.deepEqual([phase([...chain, ctl(58, "stop")]).name, phase([...chain, ctl(58, "stop")]).stopSeq], ["fix_rules", 58]);
  // The relay: an untaken request keeps step 1 (intake first), with nothing queued too; so does a relay that cannot be read; none read: as before.
  const stopped = [...chain, ctl(58, "stop")];
  const pending = phase(stopped, { pending: ["req-1790000000004.json"], error: null });
  assert.deepEqual([pending.step, pending.name, pending.open, pending.relayPending], [1, "close_requests", [], ["req-1790000000004.json"]]);
  assert.match(pending.detail, /^the relay holds req-1790000000004\.json, which no request of the run binds: intake first \(before the stop\), then close what it queues \(step 1\)$/);
  const unreadable = phase(stopped, { pending: [], error: "ECONNREFUSED fixture" });
  assert.deepEqual([unreadable.step, unreadable.relayError], [1, "ECONNREFUSED fixture"]);
  assert.deepEqual([phase(stopped, { pending: [], error: null }).name, phase(stopped, null).name], ["fix_rules", "fix_rules"]);
  assert.match(phase(stopped, { pending: ["req-1790000000004.json"], error: null }, [{ label: "req-0004", state: "queued" }]).detail, /intake first .*; req-0004 \(queued\): close what is queued/);

  // The interior tamper variants: markers at a quarter, a half and three quarters; each word replaced; at most TAMPER_WORD_LIMIT words, spread.
  const names = blind.tamperVariants(RUN15_TEXT).map(([name]) => name);
  assert.deepEqual(names.slice(0, 8), ["suffix", "prefix", "numbered_line", "double_space", "repeated", "marker_1_4", "marker_2_4", "marker_3_4"]);
  assert.deepEqual([[...RUN15_TEXT.matchAll(/[A-Za-z]+/g)].length, names.filter(name => name.startsWith("word_")).length, names.length], [66, 64, 72], "66 words, 64 of them replaced");
  const marker = Object.fromEntries(blind.tamperVariants("one two three four five six seven eight"));
  assert.equal(marker.marker_2_4, "one two three four five [tampered] six seven eight");
  assert.equal(marker.word_8, "one two zz four five six seven eight");
  const long = Array.from({ length: 200 }, (_, index) => `w${String.fromCharCode(97 + (index % 26))}`).join(" ");
  const words = blind.tamperVariants(long).filter(([name]) => name.startsWith("word_"));
  assert.equal(blind.TAMPER_WORD_LIMIT, 64);
  assert.equal(words.length, 64);
  assert.ok(Number(words.at(-1)![0].slice(5)) > long.length * 0.9, "spread over the whole text, not its first 64 words");
  assert.equal(blind.tamperVariants("zz").some(([name]) => name.startsWith("word_")), false, "a word that is already zz gives no variant");
  assert.ok(blind.tamperVariants("File content (300 tokens)").every(([, text]) => text.includes("300")), "no digit is changed");

  assert.match(blind.HOLD_STEPS[1], /stop .* before the closed calls' deadline \(next shows the time left\).*the last of the controls stop, resume, auto-on and exit after the held audit is this stop/);
});

test("M287 part A review (the coordinator's decision of 2026-10-29): a reaudit after the engine saved the answer passes although engine_answer_missing is gone; the record names the code gone and the resume follows", async t => {
  const A = (await harnessCopy(t, "gone-v15", { "audit.mjs": AS_V15 })).module;
  const B = (await harnessCopy(t, "gone-v16")).module;
  const e = await run15(t, A, { big: false, engine: false });
  const held = await readJson(path.join(e.runDir, "state", "req-0002", "audit.json"));
  assert.ok(held.findingCodes.includes("engine_answer_missing"), JSON.stringify(held.findingCodes));
  await closeAndStop(e, A);
  await engineTook(e, 1, await answerOf(e, "req-0002"));
  const result = await B.reaudit(e.runDir, { epoch: 1, req: "req-0002", reason: "the size form is the Read tool's own (fixture)", note: "audit rules v16 (fixture)" });
  assert.deepEqual([result.reaudited, result.findingCodesGone, result.findingCodes.includes("engine_answer_missing"), result.verdict.contaminated], [true, ["engine_answer_missing"], false, false]);
  const record = await readJson(path.join(e.runDir, "state", "req-0002", "reaudit-1.json"));
  assert.deepEqual([record.findingCodesGone, record.original.findingCodes.includes("engine_answer_missing"), record.audit.findingCodes.includes("engine_answer_missing")],
    [["engine_answer_missing"], true, false]);
  assert.equal((await B.next(e.runDir)).actions[0].action, "resume_after_hold");
});

test("M287 part A review: a fix that leaves a free slot inside the registered text (the allow_large sentence as \"[^.]*\") passes the five variants at the ends but not the interior ones, so its reaudit is refused (tamper_variant_accepted) and the hold is void", async t => {
  const A = (await harnessCopy(t, "slot-v15", { "audit.mjs": AS_V15 })).module;
  const slot = (await harnessCopy(t, "slot-fix", { "audit.mjs": [version("lightweight-blind-audit-rules-v16-slot"), [ALLOW_GROUP, "( To read it anyway,[^.]* the whole file[.])?$`;"]] })).module;
  const e = await run15(t, A);
  await closeAndStop(e, A);
  const refused = await reaudit(slot, e);
  assert.equal(refused.code, "REAUDIT_REFUSED", JSON.stringify(refused));
  assert.deepEqual(codes(refused.details.problems), ["tamper_variant_accepted"]);
  const [entry] = refused.details.problems[0].entries;
  assert.equal(entry.variants.some((name: string) => ["suffix", "prefix", "numbered_line", "double_space", "repeated"].includes(name)), false, "the five at the ends are refused");
  assert.ok(entry.variants.includes("marker_3_4") && entry.variants.filter((name: string) => name.startsWith("word_")).length >= 20, JSON.stringify(entry.variants));
  assert.deepEqual([(await lastChained(e)).action, (await A.next(e.runDir)).actions[0].action], ["reaudit_refused", "contamination_stop"]);
});

test("M287 part A review: a refusal left by a reaudit interrupted before its chain record is chained as reaudit_refused by the next reaudit, even when audit.mjs was changed since (rules and harness of the left record), so a second fix cannot clear the hold", async t => {
  const A = (await harnessCopy(t, "left-v15", { "audit.mjs": AS_V15, "run.mjs": [CRASH] })).module;
  const broad = (await harnessCopy(t, "left-broad", { "audit.mjs": [version("lightweight-blind-audit-rules-v16-broad"), [ALLOW_GROUP, "([^]*)$`;"]], "run.mjs": [CRASH] })).module;
  const B = (await harnessCopy(t, "left-v16", { "run.mjs": [CRASH] })).module;
  const e = await run15(t, A, { big: false });
  await closeAndStop(e, A);
  process.env.AP_M287_REVIEW_CRASH_AFTER_REFUSAL = "1";
  let first: Json;
  try { first = await reaudit(broad, e); } finally { delete process.env.AP_M287_REVIEW_CRASH_AFTER_REFUSAL; }
  assert.match(first.message, /simulated interruption/);
  const left = await readJson(path.join(e.runDir, "state", "req-0002", "reaudit-refused-1.json"));
  assert.deepEqual([codes(left.problems), (await B.loadRun(e.runDir)).reauditRefusals.length], [["tamper_variant_accepted"], 0], "written, not chained");
  // A correct fix now: the left refusal is chained first, as it is, and the reaudit fails.
  const second = await reaudit(B, e);
  assert.equal(second.code, "REAUDIT_REFUSED", JSON.stringify(second));
  assert.match(second.message, /left by an interrupted reaudit by lightweight-blind-audit-rules-v16-broad, chained now as record \d+, whatever rules and harness run now/);
  const chained = await lastChained(e);
  assert.deepEqual([chained.action, chained.problems, chained.completesInterruptedReaudit, chained.rulesTo, chained.harnessAfter, Object.keys(chained.evidence)],
    ["reaudit_refused", ["tamper_variant_accepted"], true, "lightweight-blind-audit-rules-v16-broad", left.harness.after.sha256, ["state/req-0002/reaudit-refused-1.json"]]);
  assert.notEqual(chained.harnessAfter, (await B.harnessFingerprint()).sha256);
  assert.deepEqual([(await A.next(e.runDir)).actions[0].action, codes((await A.next(e.runDir)).stopGates.contamination.holdNotGranted)], ["contamination_stop", ["reaudit_refused"]]);
  assert.equal((await reaudit(B, e)).code, "REAUDIT_HOLD_VOID");
});

test("M287 part A review: in a pinned run a close judged by code other than the pin counts as lost (evaluated_by_other_harness, closed.json names the harness), so D8 stops the run as the pinned rules would; a close by the pinned code keeps its acceptance; a run without a pin records no harness", async t => {
  const P = (await harnessCopy(t, "close-pinned")).module;
  const Q = (await harnessCopy(t, "close-changed", { "carry.mjs": [["// Carrying a task of an earlier blind instance into a new one", "// (a changed copy) Carrying a task of an earlier blind instance into a new one"]] })).module;
  const e = await heldRun(t, P, SMALL);
  const other = await Q.closeRequest(e.runDir, { epoch: 1, req: "req-0003", reason: "closed by another harness (fixture)" });
  assert.deepEqual([other.closed, other.acceptanceLost.lost, codes(other.acceptanceLost.reasons)], [true, true, ["evaluated_by_other_harness"]]);
  const closed = await readJson(path.join(e.runDir, "state", "req-0003", "closed.json"));
  assert.equal(closed.harness.sha256, (await Q.harnessFingerprint()).sha256);
  const next = await P.next(e.runDir);
  assert.deepEqual([next.actions[0].action, next.stopGates.acceptanceLost.requests.map((item: Json) => [item.label, item.reasons])],
    ["acceptance_lost_stop", [["req-0003", ["evaluated_by_other_harness"]]]]);
  assert.equal((await outcome(() => P.claim(e.runDir, { epoch: 1, req: "req-0001" }))).code, "ACCEPTANCE_LOST");

  const same = await heldRun(t, P, SMALL);
  const kept = await P.closeRequest(same.runDir, { epoch: 1, req: "req-0003", reason: "closed by the pinned harness (fixture)" });
  assert.deepEqual([kept.acceptanceLost.lost, (await readJson(path.join(same.runDir, "state", "req-0003", "closed.json"))).harness.sha256], [false, (await P.harnessFingerprint()).sha256]);
  assert.equal((await P.claim(same.runDir, { epoch: 1, req: "req-0001" })).claimed, true);

  const plain = await heldRun(t, P, SMALL, { plain: true });
  await Q.closeRequest(plain.runDir, { epoch: 1, req: "req-0003", reason: "no pin (fixture)" });
  assert.equal(Object.hasOwn(await readJson(path.join(plain.runDir, "state", "req-0003", "closed.json")), "harness"), false);
  assert.equal((await P.claim(plain.runDir, { epoch: 1, req: "req-0001" })).claimed, true, "a run without a pin is not judged by it");
});

test("M287 part A review: a held run stays in step 1 while the relay holds a request it has not taken in (reaudit refuses REAUDIT_RELAY_PENDING), step 2 shows the deadline of each call step 1 closed, and a resume after the stop asks for the stop again (REAUDIT_NOT_STOPPED)", async t => {
  const e = await heldRun(t, H, SMALL);
  const audited = await answered(e, H, 0, prompt => failedReadAuthor(e, "req-0001", prompt, UNKNOWN_ERROR));
  assert.deepEqual(audited.contamination.map((item: Json) => item.rule), ["unverifiable_tool_error"]);
  await e.setTimer(1, 30 * MINUTE);
  await e.setTimer(2, 40 * MINUTE);
  // The engine's next call reached the relay after the held audit.
  const name = await e.addCall("The fourth request, sent after the held audit (fixture).\nSecond line.\n");
  for (const req of ["req-0002", "req-0003"]) await harness.closeRequest(e.runDir, { epoch: 1, req, reason: "hold step 1 (fixture)" });
  let next = await harness.next(e.runDir);
  assert.deepEqual([next.actions[0].action, next.actions[0].phase.step, next.actions[0].phase.relayPending], ["misjudgement_hold", 1, [name]]);
  assert.match(next.actions[0].phase.detail, /intake first \(before the stop\)/);
  const pending = await reaudit(H, e, "req-0001");
  assert.deepEqual([pending.code, pending.details.pending], ["REAUDIT_RELAY_PENDING", [name]]);
  assert.equal((await harness.intake(e.runDir, { epoch: 1 })).queued[0].label, "req-0004");
  await e.setTimer(3, 50 * MINUTE);
  await harness.closeRequest(e.runDir, { epoch: 1, req: "req-0004", reason: "hold step 1 (fixture)" });
  // Step 2: the calls step 1 closed are still in flight; the phase shows their time left.
  next = await harness.next(e.runDir);
  const phase = next.actions[0].phase;
  assert.deepEqual([phase.step, phase.name, phase.deadlines.map((item: Json) => [item.req, item.source, item.remainingMinutes > 25 && item.remainingMinutes <= 50])],
    [2, "stop_task", [["req-0002", "timer", true], ["req-0003", "timer", true], ["req-0004", "timer", true]]]);
  assert.match(phase.detail, /^no accepted control --action stop is chained since the held audit: stop the task before the deadline of the call of req-0002 \(\d+(?:\.\d)? min left, \S+\), req-0003 .*the hold is lost \(step 2\)$/);
  await control(H, e, "stop");
  for (const index of [1, 2, 3]) await e.setCall(index, "sent_after_stop");
  next = await harness.next(e.runDir);
  assert.deepEqual([next.actions[0].phase.name, Object.hasOwn(next.actions[0].phase, "deadlines")], ["fix_rules", false]);
  // A resume after the stop: the task may run again, so the phase asks for the stop again and reaudit refuses.
  await control(H, e, "resume");
  next = await harness.next(e.runDir);
  assert.deepEqual([next.actions[0].phase.step, next.actions[0].phase.name], [2, "stop_task"]);
  assert.match(next.actions[0].phase.detail, /last accepted control of the task since the held audit is resume \(chain record \d+\), not a stop/);
  const resumed = await reaudit(H, e, "req-0001");
  assert.deepEqual([resumed.code, resumed.details.lastControl.action], ["REAUDIT_NOT_STOPPED", "resume"]);
  await control(H, e, "stop");
  assert.equal((await harness.next(e.runDir)).actions[0].phase.name, "fix_rules");
});

test("M287 part A review: the reaudit takes whether the resume needs the exit from the engine's own run state (its open call stopped in flight, no answer), not only from the requests closed after the held audit", async t => {
  const A = (await harnessCopy(t, "open-v15", { "audit.mjs": AS_V15 })).module;
  const B = (await harnessCopy(t, "open-v16")).module;
  // The engine has no open call: no exit, although the closed request's call reads sent_after_stop.
  const none = await run15(t, A, { big: false });
  await closeAndStop(none, A);
  await none.setState(null);
  const noExit = await reaudit(B, none);
  assert.deepEqual([noExit.value.openCallAtStop, noExit.value.steps.length], [false, 2]);
  assert.equal((await readJson(path.join(none.runDir, "state", "req-0002", "reaudit-1.json"))).hold.openCallFrom, "engine_state");
  assert.deepEqual((await B.next(none.runDir)).actions[0].remaining, ["resume", "auto-on"]);
  // The engine's open call is one no closed request binds (stopped in flight, no answer): the exit, although no closed request's call was stopped.
  const open = await run15(t, A, { big: false });
  await closeAndStop(open, A, { stopped: false });
  const unbound = open.calls.length;
  await open.addCall("A call the stop aborted before its request was taken in (fixture).\n", { atRelay: false }); // the relay archived it as aborted
  await open.setCall(unbound, "sent_after_stop");
  await open.setState(open.calls[unbound]);
  const exit = await reaudit(B, open);
  assert.equal(exit.value.openCallAtStop, true);
  assert.equal((await readJson(path.join(open.runDir, "state", "req-0002", "reaudit-1.json"))).hold.openCallFrom, "engine_state");
  assert.deepEqual((await B.next(open.runDir)).actions[0].remaining, ["resume", "auto-on", "exit"]);
});

test("M287 part A review: the rules lineage at the stop-gate call sites — a pinned v15 run whose req-0001 audit has a permanent finding (engine_answer_differs) and whose req-0002 is held stays stopped by D8 when read by the v16 harness, the hold is not granted and reaudit refuses (REAUDIT_NOT_HELD)", async t => {
  const A = (await harnessCopy(t, "lineage-v15", { "audit.mjs": AS_V15 })).module;
  const B = (await harnessCopy(t, "lineage-v16")).module;
  const e = await heldRun(t, A, SMALL);
  // Both claimed first: once req-0001's audit is chained, D8 refuses every claim.
  const [one, two] = [await A.claim(e.runDir, { epoch: 1, req: "req-0001" }), await A.claim(e.runDir, { epoch: 1, req: "req-0002" })];
  await cleanAuthor(e, "req-0001", one.spawn.prompt, "A clean answer (fixture).\n");
  await A.publish(e.runDir, { epoch: 1, req: "req-0001" });
  await engineTook(e, 0, "Another answer the engine saved (fixture).\n");
  const first = await A.audit(e.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([first.auditRulesVersion, first.findingCodes.includes("engine_answer_differs")], [V15, true]);
  await failedReadAuthor(e, "req-0002", two.spawn.prompt, TOKEN_TEXT);
  await A.publish(e.runDir, { epoch: 1, req: "req-0002" });
  await engineTook(e, 1, await answerOf(e, "req-0002"));
  const held = await A.audit(e.runDir, { epoch: 1, req: "req-0002" });
  assert.deepEqual(held.contamination.map((item: Json) => item.rule), ["unverifiable_tool_error"]);
  await A.closeRequest(e.runDir, { epoch: 1, req: "req-0003", reason: "fixture" });
  await control(A, e, "stop");
  await e.setCall(2, "sent_after_stop");
  for (const [name, module] of [["the pinned v15 harness", A], ["the fixed v16 harness", B]] as const) {
    const next = await module.next(e.runDir);
    assert.ok(actionsOf(next).includes("acceptance_lost_stop"), `${name}: ${JSON.stringify(actionsOf(next))}`);
    assert.deepEqual([next.stopGates.acceptanceLost.stopped, codes(next.stopGates.contamination.holdNotGranted ?? []), Object.hasOwn(next.stopGates.contamination, "hold")],
      [true, ["acceptance_lost"], false], name);
    const lost = next.actions.find((item: Json) => item.action === "acceptance_lost_stop").requests.find((item: Json) => item.label === "req-0001");
    assert.deepEqual(lost.reasons.map((item: Json) => [item.code, item.findings]), [["audit_findings_permanent", ["engine_answer_differs"]]], name);
  }
  assert.equal((await reaudit(B, e)).code, "REAUDIT_NOT_HELD");
});
