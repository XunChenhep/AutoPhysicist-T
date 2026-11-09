// Audit rules v14 (M12b preparation part A; coordinator ruling E18 of 2026-10-03 on the P0 comparison of Claude Code 2.1.286 with 2.1.284,
// output/lightweight-impl/M12b/prep/cc2186/cc2186-comparison.md): 2.1.286 rewrote its SubagentHandback notice and its "[handback-send-enforce]"
// reminder, and a delivered hand-back now ends the author's run (the result's record carries toolEndsTurn: true and no assistant message
// follows it). Checked here:
//   - the two 2.1.286 texts are Claude Code's notices, each recognized only as its whole text (341 and 141 characters, the sha256 of the P0
//     judge's notice-fulltexts.json); the older texts stay recognized; a text that differs by one character, a prefix, or old and new joined is
//     unrecognized (operator input), and an author that received such a text is not clean;
//   - 2.1.286 is a build whose handling of a cut was checked (the list of four); a build not read (2.1.285) still is not;
//   - the 2.1.286 hand-back shape (endsTurn): not finished on the transcript alone (needsParent; next says wait; attemptEnded false), published
//     after the parent records the Agent call as completed (finishedBy parent_tool_result) and audited clean with no operator input, also after
//     the 2.1.286 reminder; a transcript that changed after it was read is not settled by the parent's record (transcriptChanged);
//   - account_memory_recall (a 2.1.286 attachment type) counts as an injection whose content is not shown, so noInstructionFiles fails.
// The shapes are synthetic (record types and fields as the P0 evidence documents them; no real transcript or attachment is copied).
// Offline: no model is called.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { appendOwnRecords, blindUrl, type FixtureToolCall, loadBlind, offlineRun, oneClaimed, type OfflineRun, subagentsOf, writeTranscript } from "./helpers/blindHarness.js";
import { handbackAuthor, handbackResult, handbackUse, note, parentResult, records, REPORT } from "./helpers/blindHandback.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- harness results are JSON of many shapes */
type Json = any;
const { run: harness } = await loadBlind();
const transcripts = await import(blindUrl("transcripts.mjs")) as {
  classifyMetaText(text: string): { kind: string; source: string; continues: boolean };
  SUBAGENT_HANDBACK_NOTICE: string; SUBAGENT_HANDBACK_NOTICE_2_1_286?: string; HANDBACK_SEND_ENFORCE_NOTICE: string; HANDBACK_SEND_ENFORCE_NOTICE_2_1_286?: string;
  SUBAGENT_HANDBACK_NOTICE_BEGINNING: RegExp; CUT_HANDLING_CHECKED_VERSIONS: readonly string[]; MEMORY_ATTACHMENT_TYPES: readonly string[];
  parseTranscript(bytes: Buffer): Json; finalMessage(parsed: Json, options?: Json): Json; authorAnswer(parsed: Json, options?: Json): Json; attemptEnded(parsed: Json): boolean;
  settledAnswer(file: string, parsed: Json, metaValue: Json, options?: { bytes?: Buffer | null }): Promise<Json>; injectedInstructions(parsed: Json): Json;
  backgroundSigns(parsed: Json, metaValue: Json): Json;
};
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8")) as Json;

/** The texts as the P0 judge derived them from the 2.1.286 program text (judge/notice-fulltexts.json: lengths and sha256 prefixes). */
const NOTICE_2_1_286 = "<system-reminder>\nYour final report is delivered through SubagentHandback: when your work is complete, call SubagentHandback({message: <your full report>}). "
  + "The call ends your run, so make it your last step. Only a SubagentHandback call reaches your caller as your result; plain text you write at the end is not delivered.\n</system-reminder>";
const ENFORCE_2_1_286 = "[handback-send-enforce] Your report has not been delivered. Call SubagentHandback({message: <your full report>}) now; the call ends your run.";
const VERSION = "2.1.286";
/** A record of 2.1.286 (records() writes 2.1.281 by default). */
const v286 = (...items: Record<string, unknown>[]) => records(...items.map(item => ({ ...item, version: VERSION })));
/** The result of a delivered 2.1.286 hand-back: the same text block, its record marked toolEndsTurn (the run ends; no assistant message follows). */
const endsTurnResult = (id: string) => ({ ...handbackResult(id), toolEndsTurn: true });
/** A 2.1.286 author: the notice text given (default 2.1.286's), every part read, then tail (each a 2.1.286 record). */
const author286 = async (run: OfflineRun, prompt: string, tail: Record<string, unknown>[], notice = NOTICE_2_1_286) => {
  const file = await handbackAuthor(run, prompt, [], { metaAfterOpening: [notice], claudeCodeVersion: VERSION });
  await appendOwnRecords(file, v286(...tail));
  return file;
};
/** One character changed at index (the next code unit), so the text differs from the whole text by exactly one character. */
const oneOff = (text: string, index: number) => `${text.slice(0, index)}${String.fromCharCode(text.charCodeAt(index) + 1)}${text.slice(index + 1)}`;

test("audit rules v14 (E18 (1)): Claude Code 2.1.286's hand-back notice and reminder are its notices, each only as its whole text; the older texts stay recognized", () => {
  assert.equal(transcripts.SUBAGENT_HANDBACK_NOTICE_2_1_286, NOTICE_2_1_286, "the harness has the 2.1.286 notice");
  assert.equal(transcripts.HANDBACK_SEND_ENFORCE_NOTICE_2_1_286, ENFORCE_2_1_286, "the harness has the 2.1.286 reminder");
  // The P0 judge's facts of the texts (judge/notice-fulltexts.json), and of the older ones (as their 2.1.284 transcripts show).
  assert.deepEqual([NOTICE_2_1_286.length, sha(NOTICE_2_1_286).slice(0, 12), ENFORCE_2_1_286.length, sha(ENFORCE_2_1_286).slice(0, 12)], [341, "e45814f1c2c1", 141, "00a1b47bcf12"]);
  assert.deepEqual([transcripts.SUBAGENT_HANDBACK_NOTICE.length, sha(transcripts.SUBAGENT_HANDBACK_NOTICE).slice(0, 12), transcripts.HANDBACK_SEND_ENFORCE_NOTICE.length,
    sha(transcripts.HANDBACK_SEND_ENFORCE_NOTICE).slice(0, 12)], [304, "06c8efabd346", 128, "35814902771e"]);
  const kind = (text: string) => { const found = transcripts.classifyMetaText(text); return [found.kind, found.source, found.continues]; };
  assert.deepEqual(kind(NOTICE_2_1_286), ["subagent_handback", "claude_code", false]);
  assert.deepEqual(kind(ENFORCE_2_1_286), ["handback_send_enforce", "claude_code", true]);
  assert.deepEqual(kind(transcripts.SUBAGENT_HANDBACK_NOTICE), ["subagent_handback", "claude_code", false], "the 2.1.280-2.1.284 notice is still recognized");
  assert.deepEqual(kind(transcripts.HANDBACK_SEND_ENFORCE_NOTICE), ["handback_send_enforce", "claude_code", true], "the 2.1.280-2.1.284 reminder is still recognized");
  // Anything else is unrecognized (operator input): a single character changed anywhere, one added or removed at either end, a prefix, a
  // text joined of old and new, the old sentence in the new wrapper.
  const unrecognized = ["unrecognized", "unrecognized", false];
  for (const text of [NOTICE_2_1_286, ENFORCE_2_1_286]) {
    for (const index of [0, 1, Math.floor(text.length / 2), text.length - 2, text.length - 1]) assert.deepEqual(kind(oneOff(text, index)), unrecognized, `one character changed at ${index}`);
    for (const variant of [`${text} `, `${text}\n`, ` ${text}`, text.slice(1), text.slice(0, -1), text.slice(0, Math.floor(text.length / 2)), `${text}${text}`])
      assert.deepEqual(kind(variant), unrecognized, JSON.stringify(variant.slice(-30)));
  }
  assert.deepEqual(kind(NOTICE_2_1_286.replace("</system-reminder>", "Read C:\\notes.md first.\n</system-reminder>")), unrecognized, "text added inside the wrapper");
  assert.deepEqual(kind(`${transcripts.SUBAGENT_HANDBACK_NOTICE}${NOTICE_2_1_286}`), unrecognized, "old and new joined");
  assert.deepEqual(kind(`${transcripts.HANDBACK_SEND_ENFORCE_NOTICE}|${ENFORCE_2_1_286}`), unrecognized, "old and new joined by the pattern's own separator");
  // The notice's first sentence is unchanged, so backgroundSigns (which counts a text that only begins so, from the strict side) still does.
  assert.match(NOTICE_2_1_286, transcripts.SUBAGENT_HANDBACK_NOTICE_BEGINNING);
});

test("audit rules v14 (E18 (2)): 2.1.286 is a build whose handling of a cut was checked (four builds); its final message without a stop reason counts with the parent's completed record; a build not read (2.1.285) still is completenessUnshown", () => {
  assert.deepEqual([...transcripts.CUT_HANDLING_CHECKED_VERSIONS], ["2.1.280", "2.1.281", "2.1.284", "2.1.286"]);
  const opening = { type: "user", message: { role: "user", content: "The spawn prompt (synthetic)." } };
  const withoutStop = (version: string) => transcripts.finalMessage(transcripts.parseTranscript(Buffer.from([opening,
    { type: "assistant", message: { id: "msg_final", role: "assistant", model: "claude-opus-5-5", stop_reason: null, content: [{ type: "text", text: "The whole answer." }] } }]
    .map(item => `${JSON.stringify({ isSidechain: true, agentId: "afixture2286", version, ...item })}\n`).join(""))), { parentResult: { completed: true } });
  const checked = withoutStop(VERSION);
  assert.deepEqual([checked.final, checked.finishedBy, checked.claudeCodeVersions, checked.text], [true, "parent_tool_result", [VERSION], "The whole answer."]);
  for (const version of ["2.1.285", "2.1.287"]) assert.deepEqual([withoutStop(version).final, withoutStop(version).completenessUnshown], [false, true], version);
});

test("audit rules v14 (E18; P0 item 2): the 2.1.286 hand-back ends the author's run — the transcript ends with the hand-back's result (toolEndsTurn) and no assistant message: not finished on the transcript alone (needsParent, next says wait, attemptEnded false); published once the parent records the Agent call as completed (parent_tool_result), clean, no operator input", async t => {
  const { run, prompt } = await oneClaimed(t);
  const author = await author286(run, prompt, [handbackUse("toolu_hb_286", { message: REPORT }), endsTurnResult("toolu_hb_286")]);
  const parsed = transcripts.parseTranscript(await fs.readFile(author));
  assert.equal(parsed.assistantMessages.at(-1).blocks[0].name, "SubagentHandback", "the hand-back's message is the last assistant message");
  const alone = transcripts.authorAnswer(parsed);
  assert.deepEqual([alone.final, alone.needsParent, alone.channel, alone.finishedBy, alone.handback.reminders.length], [false, true, "subagent_handback", null, 1]);
  assert.match(alone.reason, /the author has written nothing after its hand-back yet, and its parent has not recorded the Agent call as completed/);
  assert.equal(transcripts.attemptEnded(parsed), false, "the transcript alone does not show that the author ended (only the original's quiet can, more strictly)");
  assert.deepEqual(parsed.metaUserMessages.map((item: Json) => [item.kind, item.source]), [["subagent_handback", "claude_code"]]);
  await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" });
  assert.deepEqual((await harness.next(run.runDir)).actions.map((item: Json) => `${item.action} ${item.req ?? ""}`.trim()), ["wait req-0001"]);
  await parentResult(run, author);
  const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([published.answerChannel, published.answerSha256], ["subagent_handback", sha(REPORT)]);
  // Review fix batch 1 (finding idx 1): publish says what finished the author as it is: nothing written after the delivered hand-back (not
  // "the author's last message had no stop reason", the final message's wording, which every 2.1.286 hand-back would have got).
  assert.deepEqual(published.notices.filter((item: string) => /parentToolResult/.test(item)), [`The author wrote nothing after its delivered hand-back (the message that carried it was written by `
    + `Claude Code ${VERSION}; from 2.1.286 a delivered hand-back ends the author's run); the parent session's completed Agent result shows that the author finished (extraction.json parentToolResult).`]);
  assert.ok(!published.notices.some((item: string) => /had no stop reason/.test(item)), JSON.stringify(published.notices));
  const extraction = await readJson(path.join(run.runDir, "state", "req-0001", "extraction.json"));
  assert.deepEqual([extraction.finishedBy, extraction.handbackCall], ["parent_tool_result", "toolu_hb_286"]);
  const delivery = extraction.channelDifferences.find((item: Json) => item.kind === "subagent_handback_delivery");
  assert.deepEqual([delivery.reminder.count, delivery.reminder.sha256, delivery.note, delivery.finishedBy], [1, sha(NOTICE_2_1_286), null, "parent_tool_result"]);
  const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([audit.verdict.clean, audit.contamination, audit.findingCodes, audit.operatorInputs, audit.auditRulesVersion], [true, [], [], 0, "lightweight-blind-audit-rules-v16"]);
  const final = await harness.auditFinal(run.runDir, { write: false });
  assert.equal(final.passed, true, JSON.stringify(final.perRequest[0].findings));
});

test("audit rules v14 (E18; P0 item 3): an author that ended with plain text gets 2.1.286's reminder, then hands back (endsTurn): published after the parent's record, clean, the reminder listed as Claude Code's notice", async t => {
  const { run, prompt } = await oneClaimed(t);
  const author = await author286(run, prompt, [note("Here is my report in plain text (synthetic).", "end_turn", "msg_plain"),
    { type: "user", isMeta: true, message: { role: "user", content: ENFORCE_2_1_286 } }, handbackUse("toolu_hb_286", { message: REPORT }), endsTurnResult("toolu_hb_286")]);
  await parentResult(run, author);
  const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(published.answerSha256, sha(REPORT));
  const notices = published.channelDifferences.find((item: Json) => item.kind === "claude_code_notices");
  assert.ok(notices && JSON.stringify(notices).includes("handback_send_enforce"), JSON.stringify(published.channelDifferences.map((item: Json) => item.kind)));
  const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([audit.verdict.clean, audit.operatorInputs, audit.findingCodes], [true, 0, []]);
});

test("audit rules v14 (E18; never looser): an author whose notice or reminder differs from 2.1.286's by one character received operator input — it is not clean", async t => {
  await t.test("the notice", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await author286(run, prompt, [handbackUse("toolu_hb_286", { message: REPORT }), endsTurnResult("toolu_hb_286")], oneOff(NOTICE_2_1_286, 200));
    await parentResult(run, author);
    const parsed = transcripts.parseTranscript(await fs.readFile(author));
    assert.deepEqual(parsed.metaUserMessages.map((item: Json) => item.source), ["unrecognized"]);
    assert.equal((await harness.publish(run.runDir, { epoch: 1, req: "req-0001" })).published, true, "published, and the audit then finds the input");
    const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audit.verdict.clean, audit.operatorInputs, audit.findingCodes], [false, 1, ["meta_user_messages"]]);
    assert.equal((await harness.auditFinal(run.runDir, { write: false })).passed, false);
  });
  await t.test("the reminder", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await author286(run, prompt, [note("Plain text (synthetic).", "end_turn", "msg_plain"),
      { type: "user", isMeta: true, message: { role: "user", content: oneOff(ENFORCE_2_1_286, 40) } }, handbackUse("toolu_hb_286", { message: REPORT }), endsTurnResult("toolu_hb_286")]);
    await parentResult(run, author);
    assert.equal((await harness.publish(run.runDir, { epoch: 1, req: "req-0001" })).published, true);
    const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audit.verdict.clean, audit.operatorInputs, audit.findingCodes], [false, 1, ["meta_user_messages"]]);
  });
});

test("audit rules v14 (E18; P0 item 2): the parent's completed record settles the 2.1.286 hand-back only while the transcript is as it was read (transcriptChanged otherwise; without the bytes it settles nothing)", async t => {
  const { run, prompt } = await oneClaimed(t);
  const author = await author286(run, prompt, [handbackUse("toolu_hb_286", { message: REPORT }), endsTurnResult("toolu_hb_286")]);
  const snapshot = await fs.readFile(author);
  await parentResult(run, author);
  const meta = await readJson(author.replace(/\.jsonl$/, ".meta.json"));
  // Unchanged: settled by the parent's record.
  const settled = await transcripts.settledAnswer(author, transcripts.parseTranscript(snapshot), meta, { bytes: snapshot });
  assert.deepEqual([settled.final, settled.finishedBy, settled.text, settled.parentResult.completed], [true, "parent_tool_result", REPORT, true]);
  assert.equal((await transcripts.settledAnswer(author, transcripts.parseTranscript(snapshot), meta)).final, false, "without the bytes it was read from, the record settles no snapshot");
  // A record written after the snapshot was read (here an attachment): the snapshot is not settled; the whole transcript is read again.
  await appendOwnRecords(author, v286({ type: "attachment", attachment: { type: "queued_command", prompt: "synthetic queued text", commandMode: "prompt" } }));
  const stale = await transcripts.settledAnswer(author, transcripts.parseTranscript(snapshot), meta, { bytes: snapshot });
  assert.deepEqual([stale.final, stale.transcriptChanged, stale.needsParent], [false, true, true]);
  assert.match(stale.reason, /the transcript changed after it was read, so that record does not settle it: read it again/);
  const now = await fs.readFile(author);
  assert.equal((await transcripts.settledAnswer(author, transcripts.parseTranscript(now), meta, { bytes: now })).final, false, "the whole transcript: input after the hand-back");
});

// Review fix batch 1 (finding idx 1): the other answers the parent's record finishes keep a notice that says what the transcript lacked (only
// the text; publish, the audit and the channel differences are as before): a note after the hand-back saved without a stop reason, or stopped
// otherwise than with end_turn, and a final message without a stop reason (the text of before, unchanged).
test("review fix batch 1 (finding idx 1): publish's notice of an answer finished by the parent's record says what the transcript lacked — a note after the hand-back without a stop reason or stopped otherwise, a final message without a stop reason (as before)", async t => {
  const PARENT = "the parent session's completed Agent result shows that the author finished (extraction.json parentToolResult)";
  const publishedAfterParent = async (t: Parameters<typeof oneClaimed>[0], tail: Record<string, unknown>[]) => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, tail);
    await parentResult(run, author);
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    assert.equal((await readJson(path.join(run.runDir, "state", "req-0001", "extraction.json"))).finishedBy, "parent_tool_result");
    return { published, notices: published.notices.filter((item: string) => /parentToolResult/.test(item)) };
  };
  await t.test("a note after the hand-back without a stop reason (2.1.281)", async t => {
    const { published, notices } = await publishedAfterParent(t, [handbackUse("toolu_hb_note", { message: REPORT }), handbackResult("toolu_hb_note"), note("A short note (synthetic).", null, "msg_note")]);
    assert.equal(published.answerChannel, "subagent_handback");
    assert.deepEqual(notices, [`The author's last message after its delivered hand-back (msg_note) had no stop reason; ${PARENT}.`]);
  });
  await t.test("a note after the hand-back stopped otherwise than with end_turn", async t => {
    const { published, notices } = await publishedAfterParent(t, [handbackUse("toolu_hb_note", { message: REPORT }), handbackResult("toolu_hb_note"), note("A short note (synthetic).", "stop_sequence", "msg_note")]);
    assert.equal(published.answerChannel, "subagent_handback");
    assert.deepEqual(notices, [`The author's last message after its delivered hand-back (msg_note) stopped with stop_sequence, not end_turn; ${PARENT}.`]);
  });
  await t.test("a final message without a stop reason: the text of before", async t => {
    const { published, notices } = await publishedAfterParent(t, [note("The whole answer as a final message (synthetic).", null, "msg_final")]);
    assert.equal(published.answerChannel, "final_message");
    assert.deepEqual(notices, [`The author's last message had no stop reason; ${PARENT}, and the final message was written by a Claude Code build whose handling of a cut was checked (2.1.281); `
      + "listed in audit-final finalMessagesWithoutStopReason."]);
  });
});

test("E18 (3): account_memory_recall (new in 2.1.286) counts as an injection whose content is not shown; probes that carry one fail noInstructionFiles", async t => {
  assert.ok(transcripts.MEMORY_ATTACHMENT_TYPES.includes("account_memory_recall"));
  const run = await offlineRun(t, ["unused\n"], { requireDeploymentChecks: true });
  const write = (attachments: Record<string, unknown>[]) => writeTranscript({ subagents: subagentsOf(run), firstUser: "x", finalText: "y", attachments });
  const read = async (file: string) => transcripts.injectedInstructions(transcripts.parseTranscript(await fs.readFile(file)));
  const RECALL = { type: "account_memory_recall", content: "A synthetic recalled memory line." };
  assert.deepEqual(await read(await write([RECALL])), { files: [], unreadableAttachments: 1, none: false });
  assert.deepEqual(await read(await write([{ type: "account_memory_recall" }, RECALL])), { files: [], unreadableAttachments: 2, none: false }, "each one counts, whatever its fields");
  assert.doesNotMatch(JSON.stringify(await read(await write([RECALL]))), /synthetic recalled/, "never the contents");
  const promptFile = path.join(run.root, "probe-prompt.txt");
  const probePrompt = "Probe question one.\nProbe question two.\n";
  await fs.writeFile(promptFile, probePrompt);
  const listing: FixtureToolCall = { name: "Bash", input: { command: "ls E:/somewhere" }, result: "a\nb" };
  const probes = async (attachments: Record<string, unknown>[]) => {
    const since = new Date().toISOString();
    for (let index = 0; index < 3; index += 1) await writeTranscript({ subagents: subagentsOf(run), firstUser: probePrompt, tools: [listing], finalText: "Probe answer.", attachments });
    return since;
  };
  const clean = await harness.verifyProbes(run.runDir, { promptFile, since: await probes([]), write: false });
  assert.deepEqual([clean.passed, clean.checks.noInstructionFiles], [true, true], JSON.stringify(clean.checks));
  const recalled = await harness.verifyProbes(run.runDir, { promptFile, since: await probes([RECALL]), write: false });
  assert.deepEqual([recalled.passed, recalled.checks.noInstructionFiles, recalled.probes.map((probe: Json) => probe.instructionAttachmentsUnreadable)], [false, false, [1, 1, 1]]);
});
