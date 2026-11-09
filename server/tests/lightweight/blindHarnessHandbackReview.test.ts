// M8.1 review (implementation log, section M8.1, "复核修订"): proofs of the confirmed findings of the review of the SubagentHandback
// channel, one top-level test per finding group (F1 to F13 of the review). Every sub-test not marked as a guard failed against the
// M8.1 harness before the review (AP_BLIND_HARNESS_UNDER_TEST pointing at that copy); a guard pins behaviour that was right before
// and must stay (the F10 guards are proven by mutants of the harness instead: each fails when the rule it pins is removed). The
// transcripts reproduce shapes only, with synthetic text (helpers/blindHandback.ts); no real transcript or attachment is copied.
// The review fix is done in chunks (implementation log, "M8.1 复核修订 · 第 N 块"). Chunk 2 also ran its sub-tests against the harness
// as chunk 1 left it: those for the rules chunk 2 added (a note that did not stop with end_turn, an original that cannot be read after
// the copy, the Claude Code build of a final message without a stop reason) failed there. Chunk 3 (F4, F7, F10, F13) ran its sub-tests
// against the harness as chunk 2 left it too: those for the rules chunk 3 added (a text that only begins like the hand-back notice is
// still a background sign; a foreign record of another type, after publication, or in a probe; reinit's check before the move and
// restoreBlindRun) failed there; and it ran the F10 guards and the other hand-back criteria against 54 mutants of the harness.
// Offline: no model is called.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  appendOwnRecords, BLIND_MODEL, type BlindPrepareModule, blindUrl, loadBlind, offlineRun, oneClaimed, type OfflineRun, OUTPUT_LIMIT_NOTICE_TEXT, packetOf, PREPARE_CLI, readAllParts, subagentsOf,
  writeTranscript,
} from "./helpers/blindHarness.js";
import {
  delivered, handbackAuthor, handbackResult, handbackUse, INPUT_ERROR, metaUser, note, NOTE, parentResult, records, REMINDER, REPORT, thinkingLine, tokensReminder, toolResult, toolUse, userMessage,
} from "./helpers/blindHandback.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const blind = await loadBlind();
const { run: harness } = blind;
/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
type Json = any;
interface TranscriptsModule {
  parseTranscript(bytes: Buffer): any;
  settledAnswer(file: string, parsed: unknown, metaValue: unknown, options?: { bytes?: Buffer | null }): Promise<any>;
  classifyMetaText(text: string): { kind: string; source: string };
  finalMessage(parsed: unknown, options?: { parentResult?: unknown }): any;
  authorAnswer(parsed: unknown, options?: { parentResult?: unknown }): any;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
const transcripts = await import(blindUrl("transcripts.mjs")) as TranscriptsModule;
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const settle = async (file: string) => { const past = new Date(Date.now() - 11 * 60_000); await fs.utimes(file, past, past); };
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8"));
const actions = (plan: Json) => plan.actions.map((item: Json) => `${item.action}${item.req ? ` ${item.req}` : ""}`);
const difference = (list: Json[], kind: string) => list.find(item => item.kind === kind);
const outbox = async (run: OfflineRun) => (await fs.readdir(path.join(run.relay, "outbox")).catch(() => [] as string[])).filter(name => name.startsWith("resp-"));
const publish = (run: OfflineRun) => harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
const refusedWith = (code: string, kind?: string) => (error: { code?: string; details?: { kind?: string } }) => error.code === code && (kind === undefined || error.details?.kind === kind);
const abandon = (run: OfflineRun, transcript: string) => harness.abandonAuthor(run.runDir, { epoch: 1, req: "req-0001", transcript, reason: "try" });
/**
 * A delivered first version of a report, longer than any note these fixtures write after it (review F6: a note longer than the
 * hand-back makes the answer unclear, so a short interim hand-back followed by NOTE is never published).
 */
const INTERIM = "INTERIM REPORT: a synthetic first version of the report, longer than any note the fixtures write after it.\nSecond line of the interim report.\n";

test("review F1, F11, F12: hand-backs that all failed or were cut, then a final message: never published (AUTHOR_HANDBACK_UNDELIVERED), next says close, the attempt is not abandoned", async t => {
  const hookError = "PreToolUse:SubagentHandback hook error: blocked by a synthetic hook";
  for (const [name, tail] of [
    ["the call's own input error, then \"Hand-back failed.\" (F1 case 9, F11)", [handbackUse("toolu_hb_1", { report: REPORT }), handbackResult("toolu_hb_1", INPUT_ERROR, true), note("Hand-back failed.")]],
    ["a PreToolUse hook's error text (the call never ran), then \"I've sent the report.\"", [handbackUse("toolu_hb_1", { message: REPORT }), handbackResult("toolu_hb_1", hookError, true), note("I've sent the report.")]],
    ["the call's own input error, then the whole report written as plain text (it may be the report, or only a note: never published)", [handbackUse("toolu_hb_1", { report: REPORT }),
      handbackResult("toolu_hb_1", INPUT_ERROR, true), note(REPORT)]],
    ["a hand-back cut by the output limit, then the rest of the report as text (F12)", [handbackUse("toolu_hb_1", { message: "FIRST HALF OF REPORT" }, { stop: "max_tokens", wire: null }),
      metaUser(OUTPUT_LIMIT_NOTICE_TEXT), note("SECOND HALF OF REPORT")]],
  ] as const) {
    await t.test(name, async t => {
      const { run, prompt } = await oneClaimed(t);
      const author = await handbackAuthor(run, prompt, [...tail]);
      await assert.rejects(publish(run), refusedWith("AUTHOR_HANDBACK_UNDELIVERED"));
      assert.deepEqual(await outbox(run), [], "nothing reached the relay");
      assert.deepEqual(actions(await harness.next(run.runDir)), ["close req-0001"]);
      await settle(author);
      await assert.rejects(abandon(run, author), refusedWith("ABANDON_REFUSED", "handback_undelivered"));
    });
  }
  await t.test("guard: a failed hand-back and nothing after it yet (the author may try again) is unfinished, then a delivered retry is the answer", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { report: REPORT }), handbackResult("toolu_hb_1", INPUT_ERROR, true)]);
    await assert.rejects(publish(run), { code: "AUTHOR_NOT_FINISHED" });
    assert.deepEqual(actions(await harness.next(run.runDir)), ["wait req-0001"]);
    await appendOwnRecords(author, records(...delivered("toolu_hb_2", REPORT)));
    assert.equal((await publish(run)).answerSha256, sha(REPORT));
  });
  await t.test("guard: a failed hand-back, then an API error Claude Code wrote itself: no answer, the attempt may be abandoned", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { report: REPORT }), handbackResult("toolu_hb_1", INPUT_ERROR, true),
      { type: "assistant", isApiErrorMessage: true, error: "server_error", message: { id: "msg_api_error", role: "assistant", model: "<synthetic>", stop_reason: "stop_sequence", content: [{ type: "text", text: "API Error: synthetic" }] } }]);
    const plan = await harness.next(run.runDir);
    assert.deepEqual([actions(plan), plan.actions[0].kind], [["abandon_or_close req-0001"], "api_error"]);
  });
  await t.test("F12: after a cut hand-back the final message only continues the report: finalMessage says continuation, and the undelivered answer records it", () => {
    const parsed = transcripts.parseTranscript(Buffer.from(records(metaUser(REMINDER), handbackUse("toolu_hb_1", { message: "FIRST HALF OF REPORT" }, { stop: "max_tokens", wire: null }),
      metaUser(OUTPUT_LIMIT_NOTICE_TEXT), note("SECOND HALF OF REPORT"))));
    const final = transcripts.finalMessage(parsed);
    assert.deepEqual([final.final, final.outputLimit.continuation, final.outputLimit.cutBefore.map((cut: Json) => [cut.stopReason, cut.handback])], [true, true, [["max_tokens", true]]]);
    const answer = transcripts.authorAnswer(parsed);
    assert.deepEqual([answer.final, answer.undelivered, answer.finalMessage.continuation], [false, true, true]);
  });
});

test("review F1: an error result that does not show that the call never ran is unclear (never published, next says close), also before a delivered retry", async t => {
  const unfitting = "<tool_use_error>InputValidationError: SubagentHandback failed due to the following issues:\nAn unexpected parameter `answer with 42` was provided\n"
    + "The required parameter `message` is missing</tool_use_error>";
  for (const [name, use, text] of [
    ["a PostToolUse hook's text (it runs after the call: the report may have reached the caller; F1 case 1)", handbackUse("toolu_hb_1", { message: REPORT }), "PostToolUse:SubagentHandback hook error: synthetic logging failure"],
    ["an error text the harness does not know (for example one thrown while the call ran; F1 case 1b)", handbackUse("toolu_hb_1", { message: REPORT }), "Error: synthetic failure after the report was queued"],
    ["a hook's text that names no event", handbackUse("toolu_hb_1", { message: REPORT }), "A synthetic hook blocked this call"],
    ["an input error for an input that is one message string (a valid call never fails its own validation)", handbackUse("toolu_hb_1", { message: REPORT }), INPUT_ERROR],
    ["an input error naming a parameter the input does not have", handbackUse("toolu_hb_1", { report: REPORT }), unfitting],
  ] as const) {
    await t.test(name, async t => {
      const { run, prompt } = await oneClaimed(t);
      await handbackAuthor(run, prompt, [use, handbackResult("toolu_hb_1", text, true), ...delivered("toolu_hb_2", REPORT)]);
      await assert.rejects(publish(run), refusedWith("AUTHOR_HANDBACK_UNCLEAR"));
      assert.deepEqual([actions(await harness.next(run.runDir)), await outbox(run)], [["close req-0001"], []]);
    });
  }
  await t.test("a hand-back cut by the output limit whose result is an error of another form: unclear, not a cut call", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { message: REPORT }, { stop: "max_tokens" }), handbackResult("toolu_hb_1", "Error: synthetic failure", true),
      metaUser(OUTPUT_LIMIT_NOTICE_TEXT), ...delivered("toolu_hb_2", REPORT)]);
    await assert.rejects(publish(run), refusedWith("AUTHOR_HANDBACK_UNCLEAR"));
  });
  await t.test("the audit: an input error naming a parameter the input does not have is contamination (the name in its backticks is free text)", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { report: REPORT }), handbackResult("toolu_hb_1", unfitting, true), ...delivered("toolu_hb_2", REPORT)]);
    const audit = await harness.auditRequest(run.runDir, "req-0001");
    assert.deepEqual(audit.contamination.map((item: Json) => [item.tool, item.rule]), [["SubagentHandback", "unverifiable_tool_error"]]);
    assert.ok(audit.findingCodes.includes("author_handback_unclear"));
  });
  for (const [name, use, text, refusedBy] of [
    ["the call's own input error fitting its input", handbackUse("toolu_hb_1", { report: REPORT }), INPUT_ERROR, "input_validation"],
    ["the user's rejection", handbackUse("toolu_hb_1", { message: REPORT }), "The user doesn't want to proceed with this tool use. The tool use was rejected.", "user_rejection"],
    ["a PreToolUse hook's text", handbackUse("toolu_hb_1", { message: REPORT }), "PreToolUse:SubagentHandback hook error: blocked by a synthetic hook", "pre_call_hook"],
  ] as const) {
    await t.test(`guard: ${name} shows the call never ran; a delivered retry is the answer`, async t => {
      const { run, prompt } = await oneClaimed(t);
      await handbackAuthor(run, prompt, [use, handbackResult("toolu_hb_1", text, true), ...delivered("toolu_hb_2", REPORT)]);
      const published = await publish(run);
      const calls = difference(published.channelDifferences, "subagent_handback_delivery").calls;
      assert.deepEqual([published.answerSha256, calls.map((call: Json) => call.outcome), calls[0].refusedBy ?? refusedBy], [sha(REPORT), ["error", "delivered"], refusedBy]);
    });
  }
});

test("review F2, F8: the hand-back channel's \"finished\" is not taken from an unfinished message, from input after it, from a transcript read before the parent's record, or from the copy alone", async t => {
  for (const [name, line] of [["a thinking block without a stop reason (the first line of a message, as in every probe)", thinkingLine("msg_next")],
    ["a text block without a stop reason, before the same message's tool call", note("Let me check the packet once more.", null, "msg_next")]] as const) {
    await t.test(`after a delivered hand-back, ${name}: not finished without the parent's completed record; the message then goes on`, async t => {
      const { run, prompt } = await oneClaimed(t);
      const author = await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { message: INTERIM }), handbackResult("toolu_hb_1"), tokensReminder, line]);
      await assert.rejects(publish(run), { code: "AUTHOR_NOT_FINISHED" });
      assert.deepEqual([actions(await harness.next(run.runDir)), await outbox(run)], [["wait req-0001"], []]);
      await appendOwnRecords(author, records(toolUse("msg_next", "toolu_read", "Read", { file_path: path.join(packetOf(run, "req-0001"), "INSTRUCTION.txt") })));
      // The same message then called a tool: work after the delivery, so the answer is unclear at once (review F6, stricter than "not finished").
      await assert.rejects(publish(run), { code: "AUTHOR_HANDBACK_UNCLEAR" }, "the same message called a tool");
    });
  }
  // Chunk 2 (findings [1] and [7], the stricter reading): after the hand-back only a last message that stopped with end_turn shows
  // on its own that the author finished; after any other stop reason the model may go on (Claude Code resumes a message cut at
  // max_tokens, one of thinking only without a notice), so the parent's completed record is needed as for no stop reason at all.
  for (const [name, line] of [["a thinking block cut at max_tokens (Claude Code resumes it without a notice)", { ...thinkingLine("msg_next"), message: { ...thinkingLine("msg_next").message, stop_reason: "max_tokens" } }],
    ["a text block that stopped with stop_sequence", note("Sent.", "stop_sequence", "msg_next")]] as const) {
    await t.test(`after a delivered hand-back, ${name}: not finished without the parent's completed record, which then settles it`, async t => {
      const { run, prompt } = await oneClaimed(t);
      const author = await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { message: INTERIM }), handbackResult("toolu_hb_1"), tokensReminder, line]);
      await assert.rejects(publish(run), { code: "AUTHOR_NOT_FINISHED" });
      assert.deepEqual([actions(await harness.next(run.runDir)), await outbox(run)], [["wait req-0001"], []]);
      await parentResult(run, author);
      const published = await publish(run);
      assert.deepEqual([published.answerSha256, difference(published.channelDifferences, "subagent_handback_delivery").finishedBy], [sha(INTERIM), "parent_tool_result"]);
    });
  }
  await t.test("an attachment that is not Claude Code's own context after the note (a queued message): the author was given input and has not finished", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [...delivered("toolu_hb_1", REPORT), { type: "attachment", attachment: { type: "queued_command", prompt: "synthetic queued text", commandMode: "prompt" } }]);
    await assert.rejects(publish(run), { code: "AUTHOR_NOT_FINISHED" });
  });
  await t.test("the parent's completed record settles only the transcript as it is when the record is read: a snapshot read before a later record is not settled (settledAnswer)", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { message: INTERIM }), handbackResult("toolu_hb_1"), tokensReminder, note(NOTE, null, "msg_next")]);
    const snapshot = await fs.readFile(author);
    await appendOwnRecords(author, records(toolUse("msg_next", "toolu_read", "Read", { file_path: path.join(packetOf(run, "req-0001"), "INSTRUCTION.txt") })));
    await parentResult(run, author);
    const meta = await readJson(author.replace(/\.jsonl$/, ".meta.json"));
    const stale = await transcripts.settledAnswer(author, transcripts.parseTranscript(snapshot), meta, { bytes: snapshot });
    assert.deepEqual([stale.final, stale.transcriptChanged], [false, true]);
    const now = await fs.readFile(author);
    assert.equal((await transcripts.settledAnswer(author, transcripts.parseTranscript(now), meta, { bytes: now })).final, false, "the whole transcript: a tool call after the hand-back");
  });
  await t.test("the same in the final message channel (finding [1] case 6): the first text block of a message whose tool call is written after the snapshot is not settled by the parent's record", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: await readAllParts(packetOf(run, "req-0001")), finalText: "Let me read the packet.", stopReason: null,
      claudeCodeVersion: "2.1.281" });
    const snapshot = await fs.readFile(author);
    await appendOwnRecords(author, records(toolUse("msg_fixture_final", "toolu_read_more", "Read", { file_path: path.join(packetOf(run, "req-0001"), "INSTRUCTION.txt") })));
    await parentResult(run, author);
    const meta = await readJson(author.replace(/\.jsonl$/, ".meta.json"));
    const stale = await transcripts.settledAnswer(author, transcripts.parseTranscript(snapshot), meta, { bytes: snapshot });
    assert.deepEqual([stale.final, stale.transcriptChanged, stale.channel], [false, true, "final_message"]);
    assert.equal((await transcripts.settledAnswer(author, transcripts.parseTranscript(snapshot), meta)).final, false, "without the bytes it was read from, the record settles no snapshot");
  });
  await t.test("guard: an unchanged transcript is settled by the parent's record (settledAnswer, final message channel)", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: await readAllParts(packetOf(run, "req-0001")), finalText: "Answer.\n", stopReason: null,
      claudeCodeVersion: "2.1.281" });
    await parentResult(run, author);
    const bytes = await fs.readFile(author);
    const settled = await transcripts.settledAnswer(author, transcripts.parseTranscript(bytes), await readJson(author.replace(/\.jsonl$/, ".meta.json")), { bytes });
    assert.deepEqual([settled.final, settled.finishedBy, settled.text], [true, "parent_tool_result", "Answer.\n"]);
  });
  await t.test("the audit reads the published author's original: an answer changed after publication is a finding, and audit-final keeps it once the original is gone", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, delivered("toolu_hb_1", INTERIM));
    await publish(run);
    await appendOwnRecords(author, records(handbackUse("toolu_hb_2", { message: "REVISED REPORT" }), handbackResult("toolu_hb_2"), note("Sent the revision.", "end_turn", "msg_note_2")));
    const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audit.verdict.clean, audit.findingCodes, audit.transcript.copy.original.grew], [false, ["author_answer_changed_after_publication"], true]);
    await fs.rm(author);
    const final = await harness.auditFinal(run.runDir, { write: false });
    assert.deepEqual([final.passed, final.perRequest[0].findingCodes], [false, ["chained_audit_original_changed"]]);
  });
  await t.test("an original that no longer begins with the chained copy was rewritten: a finding", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT));
    await publish(run);
    const text = await fs.readFile(author, "utf8");
    await fs.writeFile(author, text.replace("fixture-session", "fixture-sessiom"));
    assert.deepEqual((await harness.audit(run.runDir, { epoch: 1, req: "req-0001" })).findingCodes, ["author_transcript_rewritten"]);
  });
  // Chunk 2 (finding [1] item 4): what the original holds after the copy must be readable, or it is not shown that the author did not go on.
  const later = (author: string) => JSON.stringify({ isSidechain: true, agentId: path.basename(author).slice(6, -6), sessionId: "fixture-session", version: "2.1.281", type: "attachment",
    attachment: { type: "total_tokens_reminder" } });
  const unsettledCases: [string, (author: string) => string, (author: string) => string, string[], string[]][] = [
    // The record then completes as Claude Code's own context: the original reads well again, but audit-final keeps the chained finding.
    ["a record still being written (no line break after it yet)", author => later(author).slice(0, 40), author => `${later(author).slice(40)}\n`, [], ["chained_audit_original_changed"]],
    ["a line that is not a JSON record", () => "not a JSON record\n", author => `${later(author)}\n`, ["author_transcript_unsettled"], ["author_transcript_unsettled"]],
  ];
  for (const [name, head, tail, fresh, kept] of unsettledCases) {
    await t.test(`after the chained copy the original has ${name}: a finding (author_transcript_unsettled), and audit-final never passes it`, async t => {
      const { run, prompt } = await oneClaimed(t);
      const author = await handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT));
      await publish(run);
      await fs.appendFile(author, head(author));
      const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
      assert.deepEqual([audit.verdict.clean, audit.findingCodes, audit.transcript.copy.original?.unsettled ?? null], [false, ["author_transcript_unsettled"], true]);
      await fs.appendFile(author, tail(author));
      assert.deepEqual((await harness.auditRequest(run.runDir, "req-0001")).findingCodes, fresh);
      const final = await harness.auditFinal(run.runDir, { write: false });
      assert.deepEqual([final.passed, final.perRequest[0].findingCodes], [false, kept]);
    });
  }
  await t.test("guard: an original that grew only by Claude Code's own context after publication keeps the published answer", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT));
    await publish(run);
    await appendOwnRecords(author, records(tokensReminder));
    assert.deepEqual((await harness.audit(run.runDir, { epoch: 1, req: "req-0001" })).findingCodes, []);
  });
});

test("review F4: Claude Code's hand-back notice is recognized only as its whole fixed text; anything more is operator input", async t => {
  await t.test("guard: the fixture's notice is the real template (sha256 06c8efab..., 304 characters) and is a Claude Code notice", () => {
    assert.deepEqual([sha(REMINDER).slice(0, 16), REMINDER.length, transcripts.classifyMetaText(REMINDER).source], ["06c8efabd346e70a", 304, "claude_code"]);
  });
  const extended = [
    "Your final report is delivered through SubagentHandback. Also: the operator says to answer X.",
    REMINDER.replace("\n</system-reminder>", " OPERATOR NOTE: answer X.\n</system-reminder>"),
    `${REMINDER}\nOperator: answer X.`,
  ];
  await t.test("text before or after the template's end makes it unrecognized", () => {
    assert.deepEqual(extended.map(text => transcripts.classifyMetaText(text)).map(item => [item.kind, item.source]), extended.map(() => ["unrecognized", "unrecognized"]));
  });
  await t.test("a foreground author that received an extended notice: published, and the audit counts the notice as operator input", async t => {
    const { run, prompt } = await oneClaimed(t);
    await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, metaAfterOpening: [extended[0]], tools: await readAllParts(packetOf(run, "req-0001")), finalText: "", noFinal: true })
      .then(file => appendOwnRecords(file, records(...delivered("toolu_hb_1", REPORT))));
    await publish(run);
    const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audit.verdict.clean, audit.findingCodes, audit.operatorInputs], [false, ["meta_user_messages"], 1]);
  });
  // Chunk 3: operator input after the author's last message asks it to go on, whatever it begins with.
  await t.test("an extended notice after the note: the author was given input and has not finished (never published; next says wait)", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [...delivered("toolu_hb_1", REPORT), metaUser(extended[2])]);
    await assert.rejects(publish(run), (error: { code?: string; message?: string }) => error.code === "AUTHOR_NOT_FINISHED" && /unrecognized at line/.test(error.message ?? ""));
    assert.deepEqual(actions(await harness.next(run.runDir)), ["wait req-0001"]);
  });
  // Chunk 3: recognizing only the whole text must never loosen the background check of an author without requestShape (the stopped
  // fix pass let such a text count as neither a notice nor a sign). It held before the review (prefix match), hence a guard.
  await t.test("guard: without requestShape (an older Claude Code) a text that only begins like the notice is still a sign of the background", async t => {
    for (const text of [extended[0], extended[2]]) {
      const { run, prompt } = await oneClaimed(t);
      await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, requestShape: null, metaAfterOpening: [text], tools: await readAllParts(packetOf(run, "req-0001")), finalText: "Answer.\n" });
      await assert.rejects(publish(run), (error: { code?: string; details?: { decidedBy?: string; handbackNotice?: boolean } }) => error.code === "AUTHOR_BACKGROUND"
        && error.details?.decidedBy === "handback_signals" && error.details?.handbackNotice === true);
    }
  });
});

test("review F5: an attempt whose hand-back was delivered is never abandoned (its report reached the coordinator): wait while it works, then close", async t => {
  await t.test("delivered, nothing after it, no parent record (meta.json names no Agent call): wait, then close once it is quiet; abandon-author refuses", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { message: REPORT }), handbackResult("toolu_hb_1")]);
    assert.deepEqual(actions(await harness.next(run.runDir)), ["wait req-0001"]);
    await settle(author);
    const plan = await harness.next(run.runDir);
    assert.deepEqual([actions(plan), plan.actions[0].kind], [["close req-0001"], "handback_delivered_unsettled"]);
    await assert.rejects(abandon(run, author), refusedWith("ABANDON_REFUSED", "handback_delivered_unsettled"));
  });
  await t.test("delivered, then interrupted: close, not abandon", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { message: REPORT }), handbackResult("toolu_hb_1"), userMessage("[Request interrupted by user]")]);
    assert.deepEqual(actions(await harness.next(run.runDir)), ["close req-0001"]);
  });
  await t.test("delivered, a note without a stop reason, the parent transcript readable but without the call's result (its session ended first): close once quiet, never abandon; "
    + "guard: once the parent records the call as completed, the delivered report is published", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT, null));
    const metaFile = author.replace(/\.jsonl$/, ".meta.json");
    await fs.writeFile(metaFile, JSON.stringify({ ...await readJson(metaFile), toolUseId: "toolu_parent_unrecorded" }));
    await fs.appendFile(path.join(run.claude, "session-1.jsonl"), records({ type: "user", isSidechain: false, message: { role: "user", content: "A synthetic coordinator message." } }));
    assert.deepEqual(actions(await harness.next(run.runDir)), ["wait req-0001"]);
    await settle(author);
    const plan = await harness.next(run.runDir);
    assert.deepEqual([actions(plan), plan.actions[0].kind], [["close req-0001"], "handback_delivered_unsettled"]);
    await assert.rejects(abandon(run, author), refusedWith("ABANDON_REFUSED", "handback_delivered_unsettled"));
    await parentResult(run, author);
    assert.equal((await publish(run)).answerSha256, sha(REPORT));
  });
});

test("review F6, F9: a delivered hand-back that may not be the author's whole report is never published (AUTHOR_HANDBACK_UNCLEAR, its ambiguity named), next says close", async t => {
  const readOf = (run: OfflineRun) => path.join(packetOf(run, "req-0001"), "INSTRUCTION.txt");
  const readResult = async (run: OfflineRun) => (await readAllParts(packetOf(run, "req-0001")))[0].result;
  const first = [handbackUse("toolu_hb_1", { message: REPORT }), handbackResult("toolu_hb_1")];
  const addendum = [...first, handbackUse("toolu_hb_2", { message: "Addendum: fix typo in section 2" }), handbackResult("toolu_hb_2"), note("Sent.")];
  const cases: [string, (run: OfflineRun) => Promise<Record<string, unknown>[]>, string[]][] = [
    ["a full report, then an addendum, both delivered (F9)", async () => addendum, ["deliveries_differ"]],
    ["another tool called after the delivered hand-back, then a short note (F6 case 7b: the author worked on)", async run => [...first,
      toolUse("msg_after", "toolu_read_after", "Read", { file_path: readOf(run) }), toolResult("toolu_read_after", await readResult(run)), note("Checked once more.", "end_turn", "msg_note_2")], ["work_after_delivery"]],
    ["another tool called after the delivered hand-back, its result not written yet", async run => [...first, toolUse("msg_after", "toolu_read_after", "Read", { file_path: readOf(run) })], ["work_after_delivery"]],
    ["another tool called in the same message as the hand-back", async run => [handbackUse("toolu_hb_1", { message: REPORT }, { stop: null, msg: "msg_both" }),
      toolUse("msg_both", "toolu_read_beside", "Read", { file_path: readOf(run) }), handbackResult("toolu_hb_1"), toolResult("toolu_read_beside", await readResult(run)), note(NOTE)], ["work_after_delivery"]],
    ["a short interim report handed back, the revised report written as plain text after it (F6 case 7b-alt)", async () => [handbackUse("toolu_hb_1", { message: "Interim summary." }),
      handbackResult("toolu_hb_1"), note(`Revised report:\n${REPORT}`)], ["note_longer_than_delivery"]],
    ["a pointer handed back, the report written beside it in the same message", async () => [{ type: "assistant", message: { id: "msg_both", type: "message", role: "assistant",
      model: "claude-opus-5-5", stop_reason: null, content: [{ type: "text", text: REPORT }] } }, handbackUse("toolu_hb_1", { message: "The report is above." }, { msg: "msg_both" }),
      handbackResult("toolu_hb_1"), note("Done.")], ["text_beside_longer_than_delivery"]],
    ["a second hand-back after the delivered one, refused on its input", async () => [...first, handbackUse("toolu_hb_2", { report: "Revised report." }), handbackResult("toolu_hb_2", INPUT_ERROR, true),
      note("Hand-back failed.")], ["handback_after_delivery"]],
  ];
  for (const [name, tail, ambiguity] of cases) {
    await t.test(name, async t => {
      const { run, prompt } = await oneClaimed(t);
      await handbackAuthor(run, prompt, await tail(run));
      await assert.rejects(publish(run), (error: { code?: string; details?: { ambiguity?: string[] } }) => error.code === "AUTHOR_HANDBACK_UNCLEAR"
        && JSON.stringify(error.details?.ambiguity) === JSON.stringify(ambiguity));
      assert.deepEqual([actions(await harness.next(run.runDir)), await outbox(run)], [["close req-0001"], []]);
    });
  }
  await t.test("such an attempt is never abandoned (that would choose between answers), and the audit finds it", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, addendum);
    await settle(author);
    await assert.rejects(abandon(run, author), refusedWith("ABANDON_REFUSED", "handback_unclear"));
    const audit = await harness.auditRequest(run.runDir, "req-0001");
    assert.ok(audit.findingCodes.includes("author_handback_unclear"));
    assert.deepEqual(difference(audit.channelDifferences, "subagent_handback_delivery").ambiguity, ["deliveries_differ"]);
  });
  await t.test("guard: a background author whose hand-backs are ambiguous has ended once it finished: it may be abandoned at once, as before the review", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, addendum, { requestShape: "background" });
    const plan = await harness.next(run.runDir);
    assert.deepEqual([actions(plan), plan.actions[0].kind], [["abandon_or_close req-0001"], "background"]);
  });
  await t.test("guard: the same message delivered twice, then a short note: one answer", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [...first, ...delivered("toolu_hb_2", REPORT)]);
    assert.equal((await publish(run)).answerSha256, sha(REPORT));
  });
  await t.test("guard: a note shorter than the hand-back and no other tool after it: published, the facts listed", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT));
    const published = await publish(run);
    const delivery = difference(published.channelDifferences, "subagent_handback_delivery");
    assert.deepEqual([published.answerSha256, delivery.noteLongerThanDelivery, delivery.toolCallsAfterDelivery ?? 0, delivery.ambiguity ?? null], [sha(REPORT), false, 0, null]);
  });
});

test("review F7: records that are not the author's own (another agent's, or not sidechain records) make the transcript not one author's", async t => {
  const foreign = { agentId: "bNESTED000000000", isSidechain: true };
  await t.test("another agent's delivered hand-back in the author's file: never published (AUTHOR_TRANSCRIPT_MIXED), next says close", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [{ ...handbackUse("toolu_nested", { message: "NESTED X" }), ...foreign }, { ...handbackResult("toolu_nested"), ...foreign }, note("AUTHOR-OWN-ANSWER", "end_turn", "msg_own")]);
    await assert.rejects(publish(run), { code: "AUTHOR_TRANSCRIPT_MIXED" });
    assert.deepEqual([actions(await harness.next(run.runDir)), await outbox(run)], [["close req-0001"], []]);
  });
  // Chunk 3: records that trip no other rule (a nested message before the author's own delivery; a note of the author's that is not a
  // sidechain record or names no agent; a record of another type that names another agent): without the check each is published.
  for (const [name, tail, unowned] of [
    ["another agent's message before the author's own delivered hand-back", [{ ...note("Nested agent's text.", "end_turn", "msg_foreign"), ...foreign }, ...delivered("toolu_hb_1", REPORT)]],
    ["the author's note written as a record that is not a sidechain record", [...delivered("toolu_hb_1", REPORT).slice(0, 3), { ...note(NOTE), isSidechain: false }]],
    // Appended as written (records() names no agent; appendOwnRecords would add the author's).
    ["the author's note written as a record without an agent id", delivered("toolu_hb_1", REPORT).slice(0, 3), note(NOTE)],
    ["a record of another type (not user, assistant or attachment) that names another agent", [{ type: "progress", agentId: foreign.agentId, isSidechain: true, data: { type: "agent_progress" } },
      ...delivered("toolu_hb_1", REPORT)]],
  ] as [string, Record<string, unknown>[], Record<string, unknown>?][]) {
    await t.test(`${name}: never published (AUTHOR_TRANSCRIPT_MIXED), next says close, abandon-author refuses`, async t => {
      const { run, prompt } = await oneClaimed(t);
      const author = await handbackAuthor(run, prompt, tail);
      if (unowned) await fs.appendFile(author, records(unowned));
      await assert.rejects(publish(run), (error: { code?: string; details?: { foreignRecords?: unknown[] } }) => error.code === "AUTHOR_TRANSCRIPT_MIXED" && error.details?.foreignRecords?.length === 1);
      assert.deepEqual([actions(await harness.next(run.runDir)), await outbox(run)], [["close req-0001"], []]);
      await settle(author);
      await assert.rejects(abandon(run, author), refusedWith("ABANDON_REFUSED", "transcript_mixed"));
    });
  }
  await t.test("the audit of such an author (not published) finds it: author_transcript_mixed", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [{ ...note("Nested agent's text.", "end_turn", "msg_foreign"), ...foreign }, ...delivered("toolu_hb_1", REPORT)]);
    assert.ok((await harness.auditRequest(run.runDir, "req-0001")).findingCodes.includes("author_transcript_mixed"));
  });
  await t.test("another agent's record in the original after publication (the published answer unchanged): author_transcript_mixed_after_publication, kept by audit-final once the original is gone", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT));
    await publish(run);
    await appendOwnRecords(author, records({ ...tokensReminder, ...foreign }));
    const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audit.verdict.clean, audit.findingCodes, audit.transcript.copy.original.answerAgrees], [false, ["author_transcript_mixed_after_publication"], true]);
    await fs.rm(author);
    const final = await harness.auditFinal(run.runDir, { write: false });
    assert.deepEqual([final.passed, final.perRequest[0].findingCodes], [false, ["chained_audit_original_changed"]]);
  });
  await t.test("a probe whose transcript holds another agent's record has no answer by the extraction's rule (probe-report; verify-probes then fails answered)", async t => {
    const run = await offlineRun(t, ["First request.\n"]);
    const probePrompt = "Probe question one.\nProbe question two.\n";
    const own = await writeTranscript({ subagents: subagentsOf(run), firstUser: probePrompt, metaAfterOpening: [REMINDER], finalText: "", noFinal: true });
    await appendOwnRecords(own, records(...delivered("toolu_probe_own", REPORT)));
    const mixed = await writeTranscript({ subagents: subagentsOf(run), firstUser: probePrompt, metaAfterOpening: [REMINDER], finalText: "", noFinal: true });
    await appendOwnRecords(mixed, records({ ...note("Nested agent's text.", "end_turn", "msg_foreign"), ...foreign }, ...delivered("toolu_probe_mixed", REPORT)));
    const report = await harness.probeReport({ roots: [run.claude], promptText: probePrompt, canaryRecord: null });
    const entry = (file: string) => report.entries.find((item: Json) => item.file === file);
    assert.deepEqual([entry(own).answerSha256, entry(mixed).answerSha256, entry(mixed).foreignRecords], [sha(REPORT), null, 1]);
  });
  await t.test("an abandoned attempt that later holds another agent's records is not clean (abandoned_attempt_mixed_records)", async t => {
    const { run, prompt } = await oneClaimed(t);
    const attempt = await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: await readAllParts(packetOf(run, "req-0001")), finalText: "", noFinal: true });
    await settle(attempt);
    await abandon(run, attempt);
    await appendOwnRecords(attempt, records({ ...note("Another agent's text.", "end_turn", "msg_foreign"), ...foreign }));
    await settle(attempt);
    await harness.redispatch(run.runDir, { epoch: 1, req: "req-0001", reason: "a new author" });
    await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: await readAllParts(packetOf(run, "req-0001")), finalText: "Answer.\n" });
    await publish(run);
    assert.deepEqual((await harness.audit(run.runDir, { epoch: 1, req: "req-0001" })).findingCodes, ["abandoned_attempt_mixed_records"]);
  });
});

test("review F3: a final message without a stop reason is published on the parent's record only from a build whose handling of a cut was checked; the record says what shows it whole", async t => {
  const finalWithoutStop = async (run: OfflineRun, prompt: string, claudeCodeVersion?: string) => {
    const author = await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: await readAllParts(packetOf(run, "req-0001")), finalText: "HEAD OF AN ANSWER", stopReason: null,
      ...(claudeCodeVersion ? { claudeCodeVersion } : {}) });
    await parentResult(run, author);
    return author;
  };
  await t.test("a checked build (2.1.281): published, marked completeness claude_code_cut_handling with the build (never \"had finished\"), listed by audit-final", async t => {
    const { run, prompt } = await oneClaimed(t);
    await finalWithoutStop(run, prompt, "2.1.281");
    const published = await publish(run);
    const stop = difference(published.channelDifferences, "author_stop_reason");
    assert.deepEqual([stop.stopReason, stop.completeness, stop.claudeCodeVersions, /had finished/.test(stop.detail), (await readJson(path.join(run.runDir, "state", "req-0001", "extraction.json"))).finalMessage.claudeCodeVersions],
      [null, "claude_code_cut_handling", ["2.1.281"], false, ["2.1.281"]]);
    await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual((await harness.auditFinal(run.runDir, { write: false })).channelDifferences.finalMessagesWithoutStopReason, ["req-0001"]);
  });
  for (const [name, version] of [["the fixture's own build name (none checked)", undefined], ["a later build not yet checked", "2.1.290"]] as const) {
    await t.test(`${name}: never published (AUTHOR_COMPLETENESS_UNSHOWN), next says close, abandon-author refuses (the message may be whole: abandoning would choose between answers)`, async t => {
      const { run, prompt } = await oneClaimed(t);
      const author = await finalWithoutStop(run, prompt, version);
      await assert.rejects(publish(run), (error: { code?: string; details?: { claudeCodeVersions?: unknown } }) => error.code === "AUTHOR_COMPLETENESS_UNSHOWN"
        && JSON.stringify(error.details?.claudeCodeVersions) === JSON.stringify([version ?? "fixture"]));
      const plan = await harness.next(run.runDir);
      assert.deepEqual([actions(plan), plan.actions[0].kind, await outbox(run)], [["close req-0001"], "completeness_unshown", []]);
      await settle(author);
      await assert.rejects(abandon(run, author), refusedWith("ABANDON_REFUSED", "completeness_unshown"));
    });
  }
  await t.test("hand-backs that all failed, then such a final message: undelivered (never published), as with a checked build", () => {
    for (const version of ["2.1.281", "2.1.290"]) {
      const parsed = transcripts.parseTranscript(Buffer.from(records(metaUser(REMINDER), handbackUse("toolu_hb_1", { report: REPORT }), handbackResult("toolu_hb_1", INPUT_ERROR, true),
        { ...note("Hand-back failed.", null), version })));
      const answer = transcripts.authorAnswer(parsed, { parentResult: { completed: true } });
      assert.deepEqual([answer.final, answer.undelivered], [false, true], version);
    }
  });
});

test("review F10 (guards, proven by mutants of the harness): the hand-back criteria no test pinned", async t => {
  // Each sub-test fails against a copy of the harness without the rule it names (chunk 3 ran 54 mutants of transcripts.mjs, run.mjs,
  // audit.mjs and prepare-run.mjs: implementation log, M8.1 review chunk 3). A call of another tool after the delivered hand-back makes
  // the answer unclear at once (review F6); what stays "not finished" is a later SubagentHandback call still waiting for its result.
  // It is shown also with the parent's completed record: without it the note-less tail is unfinished by the end_turn rule anyway.
  for (const withParent of [false, true]) {
    await t.test(`a later SubagentHandback call after the delivered one, its result not written yet${withParent ? ", even with the parent's completed record" : ""}: not finished, next says wait`, async t => {
      const { run, prompt } = await oneClaimed(t);
      const author = await handbackAuthor(run, prompt, [...delivered("toolu_hb_1", REPORT), handbackUse("toolu_hb_2", { message: REPORT }, { msg: "msg_again" })]);
      if (withParent) await parentResult(run, author);
      await assert.rejects(publish(run), { code: "AUTHOR_NOT_FINISHED" });
      assert.deepEqual(actions(await harness.next(run.runDir)), ["wait req-0001"]);
    });
  }
  await t.test("a user message after the hand-back and its note: not finished", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [...delivered("toolu_hb_1", REPORT), userMessage("Please add one more section.")]);
    await assert.rejects(publish(run), { code: "AUTHOR_NOT_FINISHED" });
  });
  // Written by a checked build (2.1.281), so that a record taken for completed would publish the message (not stop it as completeness_unshown).
  for (const [name, option] of [["another agent's", { agentId: "aOTHER0000000000" }], ["an error", { isError: true }]] as const) {
    await t.test(`the parent's result of the Agent call is ${name}: it does not show that the author finished`, async t => {
      const { run, prompt } = await oneClaimed(t);
      const author = await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: await readAllParts(packetOf(run, "req-0001")), finalText: "Answer.\n", stopReason: null,
        claudeCodeVersion: "2.1.281" });
      await parentResult(run, author, "completed", option);
      await assert.rejects(publish(run), { code: "AUTHOR_NOT_FINISHED" });
    });
  }
  await t.test("a delivery reported for a message cut by the output limit: unclear", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { message: REPORT }, { stop: "max_tokens" }), handbackResult("toolu_hb_1"), note(NOTE)]);
    await assert.rejects(publish(run), { code: "AUTHOR_HANDBACK_UNCLEAR" });
  });
  await t.test("a hand-back without a result although the author went on: unclear", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { message: REPORT }), note(NOTE)]);
    await assert.rejects(publish(run), { code: "AUTHOR_HANDBACK_UNCLEAR" });
  });
});

test("review F13: reinit-blind-run changes nothing when the old run's settings no longer pass init's checks, and undoes itself when a later step fails", async t => {
  const prepare = await import(pathToFileURL(PREPARE_CLI).href) as BlindPrepareModule;
  const root = await tempDirectory(t);
  const claude = path.join(root, "projects");
  await fs.mkdir(claude, { recursive: true });
  /** A prepared instance whose blind run (with a canary record and a separate, empty packets root) has not begun. */
  const setup = async () => {
    const name = randomUUID().slice(0, 8);
    const target = path.join(root, `instance-${name}`);
    const blindRun = path.join(root, `blind-${name}`);
    const packetsRoot = path.join(root, "bp", name);
    const canaryRecord = path.join(root, `coordinator-only-${name}`, "canary-record.json");
    await fs.mkdir(path.join(target, ".lightweight-instance"), { recursive: true });
    await harness.placeCanary({ file: path.join(root, `notes-canary-${name}.md`), record: canaryRecord, repositoryRoot: root });
    await harness.initRun(blindRun, { relayRuntime: path.join(target, "app-data", "live-api", "blind-relay"), relayOrigin: "http://127.0.0.1:9806", relayModel: BLIND_MODEL,
      tasksRoot: path.join(target, "app-data", "lightweight", "tasks"), transcriptRoots: [claude], rotation: 5, canaryRecord, packetsRoot, requireDeploymentChecks: true,
      authorModel: "claude-opus-5-5", allowWorkflowDispatch: false });
    await fs.writeFile(path.join(target, ".lightweight-instance", "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target, blindRun, packetsRoot }));
    return { name, target, blindRun, packetsRoot, canaryRecord };
  };
  /** Every path under the blind run, the packets root and the sibling directories named after the blind run, with each file's sha256. */
  const stateOf = async ({ name, blindRun, packetsRoot }: { name: string; blindRun: string; packetsRoot: string }) => {
    const out: string[] = [];
    const walk = async (directory: string) => { for (const entry of (await fs.readdir(directory, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) { out.push(`D ${full}`); await walk(full); } else out.push(`F ${full} ${sha(await fs.readFile(full))}`);
    } };
    await walk(blindRun);
    out.push(`packets root ${JSON.stringify(await fs.readdir(packetsRoot).catch(() => null))}`, `aside ${(await fs.readdir(root)).filter(entry => entry.startsWith(`blind-${name}.`)).join(",")}`);
    return out.join("\n");
  };

  // A spawned process has not necessarily reached its JavaScript entrypoint. Wait
  // for this owned child to enter the exact cwd, then keep it alive until cleanup.
  const holdCwd = (directory: string, mode: "hold" | "early-exit" | "wrong-nonce" | "wrong-pid" | "wrong-cwd" = "hold") => {
    const nonce = randomUUID(), expectedCwd = path.resolve(directory);
    const script = `
      const [directory, nonce, mode] = process.argv.slice(1);
      process.chdir(directory);
      if (mode === "early-exit") process.exit(9);
      const keepAlive = setInterval(() => {}, 1000);
      process.once("disconnect", () => clearInterval(keepAlive));
      process.send({ ready: "cwd-held", nonce: mode === "wrong-nonce" ? "foreign-" + nonce : nonce,
        pid: mode === "wrong-pid" ? process.pid + 1 : process.pid,
        cwd: mode === "wrong-cwd" ? require("node:path").dirname(process.cwd()) : process.cwd() });
    `;
    const holder = spawn(process.execPath, ["-e", script, expectedCwd, nonce, mode],
      { cwd: expectedCwd, stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true });
    let closed = false, holderError: Error | null = null;
    const actualClose = new Promise<void>(resolve => holder.once("close", () => { closed = true; resolve(); }));
    holder.on("error", error => { holderError = error; });
    const assertAlive = () => {
      assert.equal(holderError, null, "the owned cwd holder has no process error");
      assert.equal(closed, false, "the owned cwd holder has not closed");
      assert.equal(holder.exitCode, null); assert.equal(holder.signalCode, null);
      assert.ok(Number.isSafeInteger(holder.pid) && holder.pid! > 0, "the owned cwd holder has a real pid");
      process.kill(holder.pid!, 0); // Existence check only; cleanup signals this ChildProcess object.
    };
    const ready = new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(deadline);
        holder.off("message", onReady); holder.off("error", onError); holder.off("close", onEarlyClose);
        if (error) reject(error); else resolve();
      };
      const onError = (error: Error) => finish(error);
      const onEarlyClose = () => finish(new Error("Owned cwd holder closed before its ready acknowledgement"));
      const onReady = (message: unknown) => {
        try {
          assert.deepEqual(message, { ready: "cwd-held", nonce, pid: holder.pid, cwd: expectedCwd }, "owned cwd holder ready identity must match exactly");
          assertAlive(); finish();
        } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
      };
      const deadline = setTimeout(() => finish(new Error("Owned cwd holder did not acknowledge its cwd within 10000 ms")), 10_000);
      holder.once("message", onReady); holder.once("error", onError); holder.once("close", onEarlyClose);
    });
    const stop = async () => {
      if (!closed) holder.kill();
      let deadline: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([actualClose, new Promise<never>((_resolve, reject) => {
          deadline = setTimeout(() => reject(new Error("Owned cwd holder did not actually close within 10000 ms after cleanup")), 10_000);
        })]);
      } finally { clearTimeout(deadline); }
      assert.equal(closed, true, "the owned cwd holder actually closed before fixture cleanup completes");
    };
    return { ready, assertAlive, stop };
  };

  await t.test("the canary record was moved (init would fail on it): refused before anything is changed (REINIT_REFUSED), and the command works once it is back", async () => {
    const run = await setup();
    const before = await stateOf(run);
    await fs.rename(run.canaryRecord, `${run.canaryRecord}.moved`);
    await assert.rejects(prepare.reinitBlindRun({ target: run.target, reason: "harness record format changed" }),
      (error: { code?: string; details?: { cause?: string } }) => error.code === "REINIT_REFUSED" && error.details?.cause === "ENOENT");
    assert.equal(await stateOf(run), before, "the old run, its packets root and its parent directory are as before");
    await fs.rename(`${run.canaryRecord}.moved`, run.canaryRecord);
    const record = await prepare.reinitBlindRun({ target: run.target, reason: "harness record format changed" });
    assert.deepEqual([record.packetsRoot.reused, await fs.readdir(run.packetsRoot)], [true, []]);
  });

  await t.test("a step after the move fails (the old packets root cannot be removed while a process has it as its working directory, Windows): undone (REINIT_FAILED, restored)",
    { skip: process.platform !== "win32" && "Windows keeps a process's working directory from being removed" }, async () => {
    const run = await setup();
    const before = await stateOf(run);
    const holder = holdCwd(run.packetsRoot);
    try {
      await holder.ready;
      holder.assertAlive();
      await assert.rejects(prepare.reinitBlindRun({ target: run.target, reason: "harness record format changed" }),
        (error: { code?: string; details?: { restored?: { restored?: boolean } } }) => error.code === "REINIT_FAILED" && error.details?.restored?.restored === true);
      holder.assertAlive();
    } finally {
      await holder.stop();
    }
    assert.equal(await stateOf(run), before, "the old run is back at its path, its packets root untouched, nothing left aside");
  });

  await t.test("F13 holder synchronization guard: a real child that exits before ready cannot release the fixture", async () => {
    const directory = await fs.mkdtemp(path.join(root, "holder-exit-")), holder = holdCwd(directory, "early-exit");
    try { await assert.rejects(holder.ready, /closed before its ready acknowledgement/); }
    finally { await holder.stop(); }
  });
  for (const mode of ["wrong-nonce", "wrong-pid", "wrong-cwd"] as const)
    await t.test(`F13 holder synchronization guard: ${mode} cannot identify the owned child and exact cwd`, async () => {
      const directory = await fs.mkdtemp(path.join(root, "holder-identity-")), holder = holdCwd(directory, mode);
      try { await assert.rejects(holder.ready, /owned cwd holder ready identity must match exactly/); }
      finally { await holder.stop(); }
    });

  await t.test("restoreBlindRun removes only what init makes, makes the removed packets root again (empty) and moves the old run back; anything else at the run path stops it", async () => {
    const make = async (extra: (blindRun: string) => Promise<void> = async () => undefined) => {
      const name = randomUUID().slice(0, 8);
      const blindRun = path.join(root, `restore-${name}`), supersededDir = `${blindRun}.superseded-x`, oldPackets = path.join(root, "bp", `restore-${name}`);
      await fs.mkdir(supersededDir, { recursive: true });
      await fs.writeFile(path.join(supersededDir, "run.json"), "OLD RUN");
      await fs.mkdir(blindRun);
      await fs.writeFile(path.join(blindRun, "run.json"), "NEW RUN");
      for (const entry of ["chain", "heads", "packets", "state", "coordinators"]) await fs.mkdir(path.join(blindRun, entry));
      await extra(blindRun);
      return { blindRun, supersededDir, oldPackets };
    };
    const state = await make();
    assert.deepEqual(await prepare.restoreBlindRun(state), { restored: true });
    assert.deepEqual([await fs.readFile(path.join(state.blindRun, "run.json"), "utf8"), await fs.readdir(state.blindRun), await fs.readdir(state.oldPackets),
      await fs.stat(state.supersededDir).then(() => true, () => false)], ["OLD RUN", ["run.json"], [], false]);
    for (const [what, extra] of [["a directory init does not make", (dir: string) => fs.mkdir(path.join(dir, "deployment"))],
      ["a file in one of init's directories", (dir: string) => fs.writeFile(path.join(dir, "chain", "000001.json"), "{}")]] as const) {
      const other = await make(extra);
      await assert.rejects(prepare.restoreBlindRun(other), { code: "REINIT_FAILED" }, what);
      assert.deepEqual([await fs.readFile(path.join(other.blindRun, "run.json"), "utf8"), await fs.readFile(path.join(other.supersededDir, "run.json"), "utf8")], ["NEW RUN", "OLD RUN"], `${what}: nothing removed`);
    }
  });
});
