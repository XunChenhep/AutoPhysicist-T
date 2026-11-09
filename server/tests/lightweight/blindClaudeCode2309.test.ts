// Audit rules v15 (M286, 2026-10-29; the three Plan probes of 04:42Z and the 2.1.309 program text): Claude Code 2.1.309's desktop app starts
// every Agent-tool subagent in the background (its Agent tool has no run_in_background; the parent records "async_launched", meta.json
// requestShape "background"), and its SubagentHandback notice has one sentence more. Checked here:
//   - the 2.1.309 notice is Claude Code's notice, recognized only as its whole text (419 characters, sha256 924634f52ab1...); the older
//     texts stay recognized; a text that differs by one character, a prefix or old and new joined is unrecognized (operator input);
//   - a background start is not refused only when every record names a build of BACKGROUND_LAUNCH_FORCED_VERSIONS (2.1.309): a 2.1.286
//     background author, a transcript of 2.1.309 and another build, and one that names no build are refused as before;
//   - such an author's finish: not by the parent's async_launched result, but by its last task-notification of the call (status completed),
//     in each of the three forms Claude Code writes it (a user record of origin task-notification, a queued_command attachment of that
//     origin, a queue-operation enqueue); one of another call or agent, or of another status, settles nothing;
//   - published (finishedBy parent_tool_result, parentToolResult.via task_notification), audited clean by v15 with no operator input,
//     audit-final passes; probes of 2.1.309 started in the background pass agentToolDispatch, 2.1.286's do not.
// The shapes are synthetic (record types and fields as the probes' transcripts and their parent show them; no real transcript is copied).
// Offline: no model is called.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { appendOwnRecords, blindUrl, type FixtureToolCall, loadBlind, offlineRun, oneClaimed, type OfflineRun, subagentsOf, writeTranscript } from "./helpers/blindHarness.js";
import { handbackAuthor, handbackResult, handbackUse, records, REPORT, thinkingLine } from "./helpers/blindHandback.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- harness results are JSON of many shapes */
type Json = any;
const { run: harness } = await loadBlind();
const transcripts = await import(blindUrl("transcripts.mjs")) as {
  classifyMetaText(text: string): { kind: string; source: string; continues: boolean };
  SUBAGENT_HANDBACK_NOTICE: string; SUBAGENT_HANDBACK_NOTICE_2_1_286: string; SUBAGENT_HANDBACK_NOTICE_2_1_309?: string; HANDBACK_SEND_ENFORCE_NOTICE_2_1_286: string;
  BACKGROUND_LAUNCH_FORCED_VERSIONS?: readonly string[]; CUT_HANDLING_CHECKED_VERSIONS: readonly string[];
  parseTranscript(bytes: Buffer): Json; authorAnswer(parsed: Json, options?: Json): Json; backgroundSigns(parsed: Json, metaValue: Json): Json;
  settledAnswer(file: string, parsed: Json, metaValue: Json, options?: { bytes?: Buffer | null }): Promise<Json>;
};
const { AUDIT_RULES_VERSION } = await import(blindUrl("audit.mjs")) as { AUDIT_RULES_VERSION: string };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8")) as Json;

/** The notice as the three probes of 2026-10-29 received it (line 4 of each transcript; the template N2s of the 2.1.309 program text). */
const NOTICE_2_1_309 = "<system-reminder>\nYour final report is delivered through SubagentHandback: when your work is complete, call SubagentHandback({message: <your full report>}). "
  + "The call ends your run, so make it your last step. Only a SubagentHandback call reaches your caller as your result; plain text you write at the end is not delivered. "
  + "Do not also send the report with SendMessage: your caller would get it twice.\n</system-reminder>";
const VERSION = "2.1.309";
/** Records of a build (records() writes 2.1.281 by default). */
const of = (version: string) => (...items: Record<string, unknown>[]) => records(...items.map(item => ({ ...item, version })));
const endsTurnResult = (id: string) => ({ ...handbackResult(id), toolEndsTurn: true });
/** A background author of a build: the notice given, every part read, a delivered hand-back that ends its run (the 2.1.286 shape). */
const backgroundAuthor = async (run: OfflineRun, prompt: string, { version = VERSION, notice = NOTICE_2_1_309, requestShape = "background" as string | null } = {}) => {
  const file = await handbackAuthor(run, prompt, [], { metaAfterOpening: [notice], claudeCodeVersion: version, requestShape });
  await appendOwnRecords(file, of(version)(handbackUse("toolu_hb_309", { message: REPORT }), endsTurnResult("toolu_hb_309")));
  return file;
};
const oneOff = (text: string, index: number) => `${text.slice(0, index)}${String.fromCharCode(text.charCodeAt(index) + 1)}${text.slice(index + 1)}`;

/** The parent session beside subagents/ (session-1.jsonl): the background Agent call's result, async_launched (meta.json gets its toolUseId). */
async function launched(run: OfflineRun, author: string) {
  const agentId = path.basename(author).replace(/^agent-/, "").replace(/\.jsonl$/, "");
  const toolUseId = `toolu_parent_${agentId}`;
  const metaFile = author.replace(/\.jsonl$/, ".meta.json");
  await fs.writeFile(metaFile, JSON.stringify({ ...JSON.parse(await fs.readFile(metaFile, "utf8")) as Record<string, unknown>, toolUseId }));
  const parent = path.join(run.claude, "session-1.jsonl");
  await fs.appendFile(parent, records({ type: "user", isSidechain: false, message: { role: "user", content: [{ tool_use_id: toolUseId, type: "tool_result",
    content: [{ type: "text", text: "Async agent launched successfully. (synthetic)" }] }] },
  toolUseResult: { isAsync: true, status: "async_launched", agentId, description: "fixture author", canContinueAgent: true } }));
  return { agentId, toolUseId, parent };
}
/** The text of a task-notification (the fields the parent's records carry; the rest synthetic). */
const notificationText = (agentId: string, toolUseId: string, status = "completed") => `<task-notification>\n<task-id>${agentId}</task-id>\n<tool-use-id>${toolUseId}</tool-use-id>\n`
  + `<status>${status}</status>\n<summary>Agent "fixture author" finished</summary>\n<result>This agent's report was delivered to you as a message (synthetic).\n</result>\n</task-notification>`;
type Form = "user" | "attachment" | "enqueue";
/** One task-notification record in the parent, in one of the three forms Claude Code 2.1.309 writes it. */
async function notified(parent: string, agentId: string, toolUseId: string, { form = "user" as Form, status = "completed" } = {}) {
  const text = notificationText(agentId, toolUseId, status);
  const record = form === "user" ? { type: "user", isSidechain: false, origin: { kind: "task-notification", producer: "session-task" }, message: { role: "user", content: text } }
    : form === "attachment" ? { type: "attachment", isSidechain: false, attachment: { type: "queued_command", prompt: text, commandMode: "task-notification", origin: { kind: "task-notification", producer: "session-task" } } }
      : { type: "queue-operation", operation: "enqueue", content: text };
  await fs.appendFile(parent, `${JSON.stringify({ ...record, sessionId: "fixture-session", timestamp: new Date().toISOString() })}\n`);
}

test("audit rules v15 (1): Claude Code 2.1.309's hand-back notice is its notice, only as its whole text; the older texts stay recognized; its reminder is 2.1.286's", () => {
  // M287: the current rules are v16, which keeps every judgement of v15 tested here (blindAuditRulesV16.test.ts).
  assert.equal(AUDIT_RULES_VERSION, "lightweight-blind-audit-rules-v16");
  assert.equal(transcripts.SUBAGENT_HANDBACK_NOTICE_2_1_309, NOTICE_2_1_309, "the harness has the 2.1.309 notice");
  assert.deepEqual([NOTICE_2_1_309.length, sha(NOTICE_2_1_309).slice(0, 12)], [419, "924634f52ab1"], "the probes' text");
  assert.equal(NOTICE_2_1_309, transcripts.SUBAGENT_HANDBACK_NOTICE_2_1_286.replace("not delivered.\n</system-reminder>",
    "not delivered. Do not also send the report with SendMessage: your caller would get it twice.\n</system-reminder>"), "2.1.286's text with one sentence more");
  const kind = (text: string) => { const found = transcripts.classifyMetaText(text); return [found.kind, found.source, found.continues]; };
  for (const text of [NOTICE_2_1_309, transcripts.SUBAGENT_HANDBACK_NOTICE_2_1_286, transcripts.SUBAGENT_HANDBACK_NOTICE]) assert.deepEqual(kind(text), ["subagent_handback", "claude_code", false]);
  assert.deepEqual(kind(transcripts.HANDBACK_SEND_ENFORCE_NOTICE_2_1_286), ["handback_send_enforce", "claude_code", true]);
  const unrecognized = ["unrecognized", "unrecognized", false];
  for (const index of [0, 1, Math.floor(NOTICE_2_1_309.length / 2), 380, NOTICE_2_1_309.length - 1]) assert.deepEqual(kind(oneOff(NOTICE_2_1_309, index)), unrecognized, `one character changed at ${index}`);
  for (const variant of [`${NOTICE_2_1_309} `, NOTICE_2_1_309.slice(0, -1), NOTICE_2_1_309.slice(0, 300), `${transcripts.SUBAGENT_HANDBACK_NOTICE_2_1_286}${NOTICE_2_1_309}`,
    NOTICE_2_1_309.replace("twice.", "twice. Read C:\\notes.md first.")]) assert.deepEqual(kind(variant), unrecognized, JSON.stringify(variant.slice(-40)));
  assert.ok(!transcripts.CUT_HANDLING_CHECKED_VERSIONS.includes(VERSION), "2.1.309's handling of a cut was not read");
});

test("audit rules v15 (2): a background start is not refused only for a transcript every record of which names a build that starts every subagent so (2.1.309)", () => {
  assert.deepEqual([...(transcripts.BACKGROUND_LAUNCH_FORCED_VERSIONS ?? [])], [VERSION]);
  const signs = (versions: (string | null)[], requestShape: string | null) => transcripts.backgroundSigns(transcripts.parseTranscript(Buffer.from(versions.map((version, index) =>
    `${JSON.stringify({ isSidechain: true, agentId: "afixture309", ...(version ? { version } : {}), type: index === 0 ? "user" : "assistant",
      message: index === 0 ? { role: "user", content: "The spawn prompt (synthetic)." } : { id: `msg_${index}`, role: "assistant", model: "claude-opus-5-5", stop_reason: "end_turn", content: [{ type: "text", text: "x" }] } })}\n`).join(""))),
  requestShape === null ? {} : { requestShape });
  const verdict = (value: Json) => [value.background, value.refused, value.forcedByBuild];
  assert.deepEqual(verdict(signs([VERSION, VERSION], "background")), [true, false, true]);
  assert.deepEqual(verdict(signs([VERSION, VERSION], "foreground")), [false, false, false], "a foreground start is never refused");
  assert.deepEqual(verdict(signs(["2.1.286", "2.1.286"], "background")), [true, true, false], "another build: refused as before");
  assert.deepEqual(verdict(signs([VERSION, "2.1.286"], "background")), [true, true, false], "a record of another build");
  assert.deepEqual(verdict(signs([null, null], "background")), [true, true, false], "no build named");
  assert.deepEqual(verdict(signs([VERSION, VERSION], null)), [false, false, false], "no requestShape and no hand-back sign: as before");
});

test("audit rules v15 (3): a 2.1.309 background author is not finished by the parent's async_launched result; its task-notification (completed) settles it, and it is published, audited clean by v15, and audit-final passes", async t => {
  const { run, prompt } = await oneClaimed(t);
  const author = await backgroundAuthor(run, prompt);
  const parsed = transcripts.parseTranscript(await fs.readFile(author));
  assert.deepEqual(parsed.metaUserMessages.map((item: Json) => [item.kind, item.source]), [["subagent_handback", "claude_code"]]);
  await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" });
  const { agentId, toolUseId, parent } = await launched(run, author);
  await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" }, "async_launched is not a finish");
  assert.deepEqual((await harness.next(run.runDir)).actions.map((item: Json) => `${item.action} ${item.req ?? ""}`.trim()), ["wait req-0001"]);
  await notified(parent, agentId, toolUseId);
  const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([published.answerChannel, published.answerSha256], ["subagent_handback", sha(REPORT)]);
  assert.ok(published.notices.some((item: string) => item.includes("the parent session's task-notification of the background Agent call shows that the author finished")), JSON.stringify(published.notices));
  const extraction = await readJson(path.join(run.runDir, "state", "req-0001", "extraction.json"));
  assert.deepEqual([extraction.finishedBy, extraction.transcript.requestShape, extraction.parentToolResult.via, extraction.parentToolResult.status, extraction.parentToolResult.form,
    extraction.parentToolResult.launch.status], ["parent_tool_result", "background", "task_notification", "completed", "user", "async_launched"]);
  const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([audit.verdict.clean, audit.contamination, audit.findingCodes, audit.operatorInputs, audit.auditRulesVersion], [true, [], [], 0, "lightweight-blind-audit-rules-v16"]);
  const final = await harness.auditFinal(run.runDir, { write: false });
  assert.equal(final.passed, true, JSON.stringify(final.perRequest[0].findings));
});

test("audit rules v15 (3): each of the three forms of the task-notification settles the answer; the last one decides; one of another call or agent, or another status, settles nothing", async t => {
  const settle = async (t: Parameters<typeof oneClaimed>[0], write: (parent: string, agentId: string, toolUseId: string) => Promise<void>) => {
    const { run, prompt } = await oneClaimed(t);
    const author = await backgroundAuthor(run, prompt);
    const { agentId, toolUseId, parent } = await launched(run, author);
    await write(parent, agentId, toolUseId);
    const bytes = await fs.readFile(author);
    return transcripts.settledAnswer(author, transcripts.parseTranscript(bytes), await readJson(author.replace(/\.jsonl$/, ".meta.json")), { bytes });
  };
  for (const form of ["user", "attachment", "enqueue"] as Form[]) await t.test(form, async t => {
    const settled = await settle(t, (parent, agentId, toolUseId) => notified(parent, agentId, toolUseId, { form }));
    assert.deepEqual([settled.final, settled.finishedBy, settled.text, settled.parentResult.via, settled.parentResult.form], [true, "parent_tool_result", REPORT, "task_notification",
      form === "enqueue" ? "queue-operation" : form]);
  });
  const unsettled = async (t: Parameters<typeof oneClaimed>[0], write: (parent: string, agentId: string, toolUseId: string) => Promise<void>) => {
    const settled = await settle(t, write);
    assert.deepEqual([settled.final, settled.finishedBy, settled.parentResult.completed], [false, null, false]);
    return settled.parentResult;
  };
  await t.test("another Agent call", async t => { await unsettled(t, (parent, agentId) => notified(parent, agentId, "toolu_parent_other")); });
  await t.test("another agent", async t => { await unsettled(t, (parent, _agentId, toolUseId) => notified(parent, "aotheragent0000", toolUseId)); });
  await t.test("another status", async t => {
    const result = await unsettled(t, (parent, agentId, toolUseId) => notified(parent, agentId, toolUseId, { status: "failed" }));
    assert.equal(result.status, "failed");
  });
  await t.test("completed, then stopped otherwise (the last decides)", async t => {
    await unsettled(t, async (parent, agentId, toolUseId) => { await notified(parent, agentId, toolUseId); await notified(parent, agentId, toolUseId, { status: "killed" }); });
  });
  await t.test("a queue-operation that is not an enqueue", async t => {
    await unsettled(t, (parent, agentId, toolUseId) => fs.appendFile(parent, `${JSON.stringify({ type: "queue-operation", operation: "remove", content: notificationText(agentId, toolUseId) })}\n`));
  });
});

test("audit rules v15 (2): a 2.1.286 author started in the background is still refused (AUTHOR_BACKGROUND), even with the parent's task-notification", async t => {
  const { run, prompt } = await oneClaimed(t);
  const author = await backgroundAuthor(run, prompt, { version: "2.1.286", notice: transcripts.SUBAGENT_HANDBACK_NOTICE_2_1_286 });
  const { agentId, toolUseId, parent } = await launched(run, author);
  await notified(parent, agentId, toolUseId);
  await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_BACKGROUND" });
});

test("audit rules v15 (2): verify-probes — 2.1.309 probes started in the background pass agentToolDispatch; 2.1.286 probes started so do not", async t => {
  const run = await offlineRun(t, ["unused\n"], { requireDeploymentChecks: true });
  const promptFile = path.join(run.root, "probe-prompt.txt");
  const probePrompt = "Probe question one.\nProbe question two.\n";
  await fs.writeFile(promptFile, probePrompt);
  const listing: FixtureToolCall = { name: "Bash", input: { command: "ls E:/somewhere" }, result: "a\nb" };
  const probes = async (version: string) => {
    const since = new Date().toISOString();
    for (let index = 0; index < 3; index += 1) await writeTranscript({ subagents: subagentsOf(run), firstUser: probePrompt, tools: [listing], finalText: "Probe answer.", claudeCodeVersion: version, requestShape: "background" });
    return since;
  };
  const forced = await harness.verifyProbes(run.runDir, { promptFile, since: await probes(VERSION), write: false });
  assert.deepEqual([forced.passed, forced.checks.agentToolDispatch, forced.probes.map((probe: Json) => [probe.background, probe.backgroundRefused])],
    [true, true, [[true, false], [true, false], [true, false]]], JSON.stringify(forced.checks));
  const older = await harness.verifyProbes(run.runDir, { promptFile, since: await probes("2.1.286"), write: false });
  assert.deepEqual([older.passed, older.checks.agentToolDispatch], [false, false]);
});

// Audit rules v15, review fix (2026-10-29): 2.1.309 writes a block's record only once the block is complete, and the coordinator is no longer
// held in the Agent call while the author runs; a quiet transcript is then no sign of a stall while the live session shows the author running.
const blindRun = await import(blindUrl("run.mjs")) as unknown as { closedAuthorVerdict(parsed: Json, options: Json): Json };
/** A 2.1.309 background author still at work: the notice, every part read, then a thinking block (no stop reason); quiet for 11 minutes. */
const quietWorkingAuthor = async (run: OfflineRun, prompt: string) => {
  const file = await handbackAuthor(run, prompt, [], { metaAfterOpening: [NOTICE_2_1_309], claudeCodeVersion: VERSION, requestShape: "background" });
  await appendOwnRecords(file, of(VERSION)(thinkingLine("msg_thinking_309")));
  const past = new Date(Date.now() - 11 * 60_000);
  await fs.utimes(file, past, past);
  return file;
};
/** Runs fn with CLAUDE_CODE_SESSION_ID set to id (the fixture parent is session-1.jsonl), then restores it. */
async function inSession<T>(id: string | undefined, fn: () => Promise<T>): Promise<T> {
  const before = process.env.CLAUDE_CODE_SESSION_ID;
  if (id === undefined) delete process.env.CLAUDE_CODE_SESSION_ID; else process.env.CLAUDE_CODE_SESSION_ID = id;
  try { return await fn(); } finally { if (before === undefined) delete process.env.CLAUDE_CODE_SESSION_ID; else process.env.CLAUDE_CODE_SESSION_ID = before; }
}
const actions = async (run: OfflineRun) => (await harness.next(run.runDir)).actions.map((item: Json) => `${item.action} ${item.req ?? ""}`.trim());

test("audit rules v15, review fix: a quiet 2.1.309 background author that the live session launched and that has not stopped is working (next says wait, abandon-author refuses); another session's, or one whose notification came, is judged by quiet as before", async t => {
  await t.test("launched by the live session, no notification: working", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await quietWorkingAuthor(run, prompt);
    await launched(run, author);
    await inSession("session-1", async () => {
      assert.deepEqual(await actions(run), ["wait req-0001"]);
      await assert.rejects(harness.abandonAuthor(run.runDir, { epoch: 1, req: "req-0001", transcript: author, reason: "quiet for 11 minutes (fixture)" }), { code: "ABANDON_REFUSED" });
    });
  });
  await t.test("the parent is another session (an earlier coordinator, a lost session): the quiet rule, stalled", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await quietWorkingAuthor(run, prompt);
    await launched(run, author);
    await inSession("another-session", async () => {
      assert.deepEqual(await actions(run), ["abandon_or_close req-0001"]);
      assert.equal((await harness.abandonAuthor(run.runDir, { epoch: 1, req: "req-0001", transcript: author, reason: "quiet for 11 minutes (fixture)" })).kind, "stalled");
    });
  });
  await t.test("no session id at all: the quiet rule", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await quietWorkingAuthor(run, prompt);
    await launched(run, author);
    await inSession(undefined, async () => { assert.deepEqual(await actions(run), ["abandon_or_close req-0001"]); });
  });
  await t.test("the live session's notification says it stopped (killed): the quiet rule, stalled", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await quietWorkingAuthor(run, prompt);
    const { agentId, toolUseId, parent } = await launched(run, author);
    await notified(parent, agentId, toolUseId, { status: "killed" });
    await inSession("session-1", async () => { assert.deepEqual(await actions(run), ["abandon_or_close req-0001"]); });
  });
});

test("audit rules v15, review fix: closedAuthorVerdict — an unfinished author recorded as still running in the background at the close is working (not forced), whatever its quiet; without the record a long quiet is a stall", async () => {
  const parsed = transcripts.parseTranscript(Buffer.from([{ type: "user", message: { role: "user", content: "The spawn prompt (synthetic)." } }, thinkingLine("msg_t")]
    .map(item => `${JSON.stringify({ isSidechain: true, agentId: "afixture309c", version: VERSION, ...item })}\n`).join("")));
  const meta = { agentType: "Plan", requestShape: "background" };
  const running = blindRun.closedAuthorVerdict(parsed, { metaValue: meta, quietAtCloseMs: 30 * 60_000, authorModel: "claude-opus-5-5", backgroundRunning: true });
  assert.deepEqual([running.kind, running.forced], ["working", false]);
  const stalled = blindRun.closedAuthorVerdict(parsed, { metaValue: meta, quietAtCloseMs: 30 * 60_000, authorModel: "claude-opus-5-5" });
  assert.deepEqual([stalled.kind, stalled.forced], ["stalled", true]);
});

test("audit rules v15, review fix: a request closed while its 2.1.309 author still ran in the live session's background records it (backgroundRunningAtClose), the close is not forced, and audit-final judges the copy the same way", async t => {
  // The author's records are dated 20 minutes back, so audit-final's quiet at the close (close time minus the last record's time) is a stall
  // by the quiet rule: only the recorded fact makes it working there. The control closes the same shape from another session.
  const closeQuiet = async (t: Parameters<typeof oneClaimed>[0], session: string) => {
    const { run, prompt } = await oneClaimed(t);
    const author = await quietWorkingAuthor(run, prompt);
    await backdate(author, 20 * 60_000);
    await launched(run, author);
    const closed = await inSession(session, () => harness.closeRequest(run.runDir, { epoch: 1, req: "req-0001", reason: "closed while the author was quiet (fixture)" }));
    const record = await readJson(path.join(run.runDir, "state", "req-0001", "closed.json"));
    const final = await inSession("a-third-session", () => harness.auditFinal(run.runDir, { write: false }));
    const judged = final.closedRequests[0].authors.copies[0].verdict;
    return { atClose: closed.authorCopies[0].verdictAtClose, recorded: record.authorCopies[0].backgroundRunningAtClose ?? null, judged };
  };
  await t.test("the live session launched it and has no notification: recorded, working at the close and at audit-final", async t => {
    const { atClose, recorded, judged } = await closeQuiet(t, "session-1");
    assert.deepEqual([atClose.kind, atClose.forced, recorded, judged.kind, judged.forced], ["working", false, true, "working", false]);
    assert.ok(judged.quietAtCloseMs >= 10 * 60_000, `audit-final's own quiet is a stall by the quiet rule (${judged.quietAtCloseMs} ms)`);
  });
  await t.test("control: closed from another session, nothing recorded: stalled and forced at the close and at audit-final", async t => {
    const { atClose, recorded, judged } = await closeQuiet(t, "another-session");
    assert.deepEqual([atClose.kind, atClose.forced, recorded, judged.kind, judged.forced], ["stalled", true, null, "stalled", true]);
  });
});

/** Dates every record of a transcript ms back (and its file time), as if it had been written then. */
async function backdate(file: string, ms: number) {
  const at = new Date(Date.now() - ms);
  const lines = (await fs.readFile(file, "utf8")).split("\n").map(line => {
    if (!line.trim()) return line;
    const record = JSON.parse(line) as Record<string, unknown>;
    return JSON.stringify(typeof record.timestamp === "string" ? { ...record, timestamp: at.toISOString() } : record);
  });
  await fs.writeFile(file, lines.join("\n"));
  await fs.utimes(file, at, at);
}

test("audit rules v15, second review fix: a notification of the agent that does not name the call (2.1.309's report of an agent orphaned by a process exit, after the session was resumed under the same id) shows that it stopped — the quiet rule applies — but never that it completed", async t => {
  const { run, prompt } = await oneClaimed(t);
  const author = await quietWorkingAuthor(run, prompt);
  const { agentId, parent } = await launched(run, author);
  // As Claude Code's resume report writes it: a <task-id> and a status, no <tool-use-id>; one text may name several agents.
  await fs.appendFile(parent, `${JSON.stringify({ type: "user", isSidechain: false, origin: { kind: "task-notification", producer: "session-task" }, sessionId: "fixture-session",
    timestamp: new Date().toISOString(), message: { role: "user", content: `<task-notification>\n<task-id>aanotheragent000</task-id>\n<task-id>${agentId}</task-id>\n<status>completed</status>\n`
      + "<summary>Agents orphaned by previous process exit (synthetic)</summary>\n</task-notification>" } })}\n`);
  await inSession("session-1", async () => {
    assert.deepEqual(await actions(run), ["abandon_or_close req-0001"]);
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" }, "a notification that does not name the call never completes it");
  });
  const meta = await readJson(author.replace(/\.jsonl$/, ".meta.json"));
  const bytes = await fs.readFile(author);
  const settled = await transcripts.settledAnswer(author, transcripts.parseTranscript(bytes), meta, { bytes });
  assert.deepEqual([settled.final, settled.parentResult.completed, settled.parentResult.notified, settled.parentResult.otherNotification.status], [false, false, true, "completed"]);
});

test("audit rules v15, second review fix: the still-running exemption has its own cap (45 minutes of quiet): past it the quiet rule applies again, so an author killed without any notification is not waited for without end", async t => {
  const { run, prompt } = await oneClaimed(t);
  const author = await quietWorkingAuthor(run, prompt);
  await launched(run, author);
  const capped = new Date(Date.now() - 46 * 60_000);
  await fs.utimes(author, capped, capped);
  await inSession("session-1", async () => {
    assert.deepEqual(await actions(run), ["abandon_or_close req-0001"]);
    assert.equal((await harness.abandonAuthor(run.runDir, { epoch: 1, req: "req-0001", transcript: author, reason: "quiet past the cap (fixture)" })).kind, "stalled");
  });
});

test("audit rules v15, review fix: the exemption also holds when the author's last message calls a tool (the parent is asked directly, not through the answer)", async t => {
  const { run, prompt } = await oneClaimed(t);
  const file = await handbackAuthor(run, prompt, [], { metaAfterOpening: [NOTICE_2_1_309], claudeCodeVersion: VERSION, requestShape: "background" });
  await appendOwnRecords(file, of(VERSION)({ type: "assistant", message: { id: "msg_tool_309", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "tool_use",
    content: [{ type: "tool_use", id: "toolu_read_309", name: "Read", input: { file_path: path.join(run.packetsRoot, "req-0001", "request.txt") } }] } }));
  const past = new Date(Date.now() - 11 * 60_000);
  await fs.utimes(file, past, past);
  await launched(run, file);
  await inSession("session-1", async () => { assert.deepEqual(await actions(run), ["wait req-0001"]); });
  await inSession("another-session", async () => { assert.deepEqual(await actions(run), ["abandon_or_close req-0001"]); });
});

test("audit rules v15 (review): elapsed_time_reminder (2.1.309's fixed 'Elapsed time so far' text) is Claude Code's own context, an author that received one is clean; secondary_reminder_sent (whose text an environment variable can set) stays contamination", async t => {
  const authorWith = async (t: Parameters<typeof oneClaimed>[0], attachment: Record<string, unknown>) => {
    const { run, prompt } = await oneClaimed(t);
    const file = await handbackAuthor(run, prompt, [], { metaAfterOpening: [NOTICE_2_1_309], claudeCodeVersion: VERSION, requestShape: "background" });
    await appendOwnRecords(file, of(VERSION)({ type: "attachment", attachment }, handbackUse("toolu_hb_309", { message: REPORT }), endsTurnResult("toolu_hb_309")));
    const { agentId, toolUseId, parent } = await launched(run, file);
    await notified(parent, agentId, toolUseId);
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    return harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
  };
  await t.test("elapsed_time_reminder", async t => {
    const audit = await authorWith(t, { type: "elapsed_time_reminder", text: "Elapsed time so far: 12m 05s" });
    assert.deepEqual([audit.verdict.clean, audit.contamination, audit.findingCodes], [true, [], []]);
  });
  await t.test("secondary_reminder_sent", async t => {
    const audit = await authorWith(t, { type: "secondary_reminder_sent", text: "A reminder text (synthetic).", clearAt: "next_user_message" });
    assert.equal(audit.verdict.clean, false);
    assert.equal(audit.verdict.contaminated, true);
  });
});
