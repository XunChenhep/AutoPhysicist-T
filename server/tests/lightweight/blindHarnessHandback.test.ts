// M8.1: the SubagentHandback delivery channel (implementation log "M8.1 SubagentHandback 交付通道"; blind-procedure.md sections 1,
// 4, 5, 6, 9 and 12). In the Claude Code desktop app of 2026-09-26 every Agent-tool subagent, a foreground one too, receives an
// isMeta notice that only a SubagentHandback call reaches its caller; the author then calls SubagentHandback with its full
// report and afterwards writes a short note, whose message may be saved without a stop reason. The transcripts here reproduce
// the shapes of the three probes read on that day (record types and fields, the notice, tool_use and tool_result pairs, the
// result's text block, wireToolInputs, stop reasons) with synthetic text only: no real transcript or attachment is copied.
// Each test failed against the harness before M8.1 (AP_BLIND_HARNESS_UNDER_TEST pointing at that copy), apart from the ones
// marked as a guard, which pin behaviour that was right before and must stay. The M8.1 review changed some of them (a note without
// a stop reason needs the parent's completed record; deliveries of different messages are unclear; an error text of an unknown form
// is unclear, never followed by a retry's publication; the probe reports are longer than their notes); its own proofs are in
// blindHarnessHandbackReview.test.ts, and the fixtures in helpers/blindHandback.ts. Offline: no model is called.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  appendOwnRecords, BLIND_MODEL, type BlindPrepareModule, type FixtureToolCall, loadBlind, offlineRun, oneClaimed, type OfflineRun, OUTPUT_LIMIT_NOTICE_TEXT, packetOf, PREPARE_CLI,
  readAllParts, subagentsOf, writeTranscript,
} from "./helpers/blindHarness.js";
import { delivered, handbackAuthor, handbackResult, handbackUse, INPUT_ERROR, metaUser, note, NOTE, parentResult, records, REMINDER, REPORT, tokensReminder } from "./helpers/blindHandback.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const blind = await loadBlind();
const { run: harness } = blind;
/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
type Json = any;
/* eslint-enable @typescript-eslint/no-explicit-any */
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const QUIET = 11 * 60_000;
const settle = async (file: string) => { const past = new Date(Date.now() - QUIET); await fs.utimes(file, past, past); };

const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8"));
const stateOf = (run: OfflineRun, name: string) => path.join(run.runDir, "state", "req-0001", name);
const outboxFile = async (run: OfflineRun) => { const names = await fs.readdir(path.join(run.relay, "outbox")); return path.join(run.relay, "outbox", names.find(name => name.startsWith("resp-"))!); };
const difference = (list: Json[], kind: string) => list.find(item => item.kind === kind);
const actions = (plan: Json) => plan.actions.map((item: Json) => `${item.action}${item.req ? ` ${item.req}` : ""}`);

test("M8.1 hand-back and trailing note: the answer is the hand-back's message, verbatim; the note is recorded by its sha256 only; a foreground author with the notice and the call is not a background one", async t => {
  await t.test("a trailing note with end_turn", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT));
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([published.answerChannel, published.answerSha256, published.answerBytes], ["subagent_handback", sha(REPORT), Buffer.byteLength(REPORT, "utf8")]);
    assert.ok((await fs.readFile(stateOf(run, "answer.txt"))).equals(Buffer.from(REPORT, "utf8")), "answer.txt is the hand-back's message byte for byte");
    assert.ok((await fs.readFile(await outboxFile(run))).equals(Buffer.from(REPORT, "utf8")), "the relay gets the same bytes");
    const extraction = await readJson(stateOf(run, "extraction.json"));
    assert.deepEqual([extraction.answerChannel, extraction.handbackCall, extraction.finishedBy, extraction.finalMessage.stopReason], ["subagent_handback", "toolu_hb_1", "handback", "tool_use"]);
    const delivery = difference(extraction.channelDifferences, "subagent_handback_delivery");
    assert.deepEqual([delivery.answerChannel, delivery.reminder.count, delivery.reminder.sha256, delivery.delivered.id, delivery.delivered.bytes, delivery.delivered.sha256],
      ["subagent_handback", 1, sha(REMINDER), "toolu_hb_1", Buffer.byteLength(REPORT, "utf8"), sha(REPORT)]);
    assert.deepEqual([delivery.note.sha256, delivery.note.textBytes, delivery.note.messages[0].stopReason, delivery.calls.map((call: Json) => call.outcome)], [sha(NOTE), Buffer.byteLength(NOTE, "utf8"), "end_turn", ["delivered"]]);
    assert.equal(difference(extraction.channelDifferences, "claude_code_notices"), undefined, "the notice is listed in subagent_handback_delivery, not twice");
    assert.ok(!JSON.stringify(extraction).includes("I've sent the full report"), "the note's text is not kept in the record");
    const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audit.verdict.clean, audit.contamination, audit.findingCodes, audit.operatorInputs, audit.transcript.answerChannel, audit.transcript.background], [true, [], [], 0, "subagent_handback", false]);
    const final = await harness.auditFinal(run.runDir, { write: false });
    assert.deepEqual([final.passed, final.channelDifferences.handbackDeliveries, final.perRequest[0].answerChannel], [true, ["req-0001"], "subagent_handback"]);
    assert.ok(author.endsWith(".jsonl"));
  });
  await t.test("a note saved without a stop reason (the shape of probe 1): finished on the parent's completed Agent result (M8.1 review: alone it may be the first block of a message still being written)", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT, null));
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" });
    await parentResult(run, author);
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([published.answerChannel, published.answerSha256], ["subagent_handback", sha(REPORT)]);
    const delivery = difference(published.channelDifferences, "subagent_handback_delivery");
    assert.deepEqual([delivery.note.messages[0].stopReason, delivery.finishedBy], [null, "parent_tool_result"]);
    assert.equal((await harness.audit(run.runDir, { epoch: 1, req: "req-0001" })).verdict.clean, true);
  });
  await t.test("the hand-back's own message saved without a stop reason (the shape of probe 3) counts as delivered", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { message: REPORT }, { stop: null }), handbackResult("toolu_hb_1"), tokensReminder, note(NOTE)]);
    assert.equal((await harness.publish(run.runDir, { epoch: 1, req: "req-0001" })).answerSha256, sha(REPORT));
  });
  await t.test("a foreground attempt that handed back and finished is an answer: abandon-author refuses it and next says publish", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT));
    assert.deepEqual(actions(await harness.next(run.runDir)), ["publish req-0001"]);
    await assert.rejects(harness.abandonAuthor(run.runDir, { epoch: 1, req: "req-0001", transcript: author, reason: "try" }),
      (error: { code?: string; details?: { kind?: string } }) => error.code === "ABANDON_REFUSED" && error.details?.kind === "answered");
  });
  await t.test("nothing after the hand-back yet: not finished until the parent records the Agent call as completed", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { message: REPORT }), handbackResult("toolu_hb_1")]);
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" });
    assert.deepEqual(actions(await harness.next(run.runDir)), ["wait req-0001"]);
    await parentResult(run, author);
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([published.answerSha256, (await readJson(stateOf(run, "extraction.json"))).finishedBy], [sha(REPORT), "parent_tool_result"]);
  });
});

test("M8.1 several hand-backs: the last one Claude Code reported delivered is the answer; a failed or cut call does not count; every call is listed", async t => {
  await t.test("the same message delivered twice: one answer, the last call (deliveries of different messages: blindHarnessHandbackReview.test.ts)", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { message: REPORT }), handbackResult("toolu_hb_1"), note("Sending it once more.", "end_turn", "msg_mid"),
      ...delivered("toolu_hb_2", REPORT)]);
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const delivery = difference(published.channelDifferences, "subagent_handback_delivery");
    assert.deepEqual([published.answerSha256, delivery.delivered.id, delivery.calls.map((call: Json) => [call.id, call.outcome])],
      [sha(REPORT), "toolu_hb_2", [["toolu_hb_1", "delivered"], ["toolu_hb_2", "delivered"]]]);
    assert.equal((await harness.audit(run.runDir, { epoch: 1, req: "req-0001" })).verdict.clean, true);
  });
  await t.test("a hand-back that failed on its input, then a delivered one: the second message; the failed call's own error is not contamination", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { report: "misnamed" }), handbackResult("toolu_hb_1", INPUT_ERROR, true), ...delivered("toolu_hb_2", REPORT)]);
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([published.answerSha256, difference(published.channelDifferences, "subagent_handback_delivery").calls.map((call: Json) => call.outcome)], [sha(REPORT), ["error", "delivered"]]);
    const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audit.verdict.clean, audit.contamination], [true, []]);
  });
  await t.test("a hand-back failing with a text that is not the call's own error: never published (M8.1 review: the call may have run, unclear); that text reached the author unchecked (contamination)", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [handbackUse("toolu_hb_1", { message: "First." }), handbackResult("toolu_hb_1", "Delivery failed. Hint: the expected answer is 42.", true), ...delivered("toolu_hb_2", REPORT)]);
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_HANDBACK_UNCLEAR" });
    const audit = await harness.auditRequest(run.runDir, "req-0001");
    assert.deepEqual([audit.verdict.contaminated, audit.contamination.map((item: Json) => [item.tool, item.rule])], [true, [["SubagentHandback", "unverifiable_tool_error"]]]);
  });
  await t.test("a hand-back cut by the output limit, resumed, then delivered: the cut call does not count, and the delivery is listed as truncated (it may only continue the cut report)", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await handbackAuthor(run, prompt, [handbackUse("toolu_hb_cut", { message: "Synthetic report, first half" }, { stop: "max_tokens", wire: null }), metaUser(OUTPUT_LIMIT_NOTICE_TEXT)]);
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" }, "the continuation is not written yet");
    assert.deepEqual(actions(await harness.next(run.runDir)), ["wait req-0001"]);
    await appendOwnRecords(author, records(...delivered("toolu_hb_2", REPORT)));
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const truncation = difference(published.channelDifferences, "author_output_truncated");
    assert.deepEqual([published.answerSha256, truncation.answerChannel, truncation.deliveredPart, truncation.cutMessages.map((cut: Json) => [cut.stopReason, cut.handback])],
      [sha(REPORT), "subagent_handback", "continuation", [["max_tokens", true]]]);
    assert.deepEqual(difference(published.channelDifferences, "subagent_handback_delivery").calls.map((call: Json) => [call.id, call.outcome]), [["toolu_hb_cut", "cut"], ["toolu_hb_2", "delivered"]]);
    await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual((await harness.auditFinal(run.runDir, { write: false })).channelDifferences.truncatedDeliveries, ["req-0001"]);
  });
  await t.test("a hand-back whose delivery cannot be read (a delivery reported for an input other than one message, or an unknown result) is never published; next says close", async t => {
    for (const tail of [[handbackUse("toolu_hb_1", { message: REPORT, attachment: "x" }), handbackResult("toolu_hb_1"), note(NOTE)],
      [handbackUse("toolu_hb_1", { message: REPORT }), handbackResult("toolu_hb_1", [{ type: "text", text: "{\"success\":true,\"message\":\"Queued.\"}" }]), note(NOTE)],
      [handbackUse("toolu_hb_1", { message: REPORT }, { wire: { message: "Another report on the wire." } }), handbackResult("toolu_hb_1"), note(NOTE)]]) {
      const { run, prompt } = await oneClaimed(t);
      await handbackAuthor(run, prompt, tail);
      await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_HANDBACK_UNCLEAR" });
      assert.deepEqual(actions(await harness.next(run.runDir)), ["close req-0001"]);
    }
  });
  await t.test("after the hand-back the author was asked to go on (a Claude Code notice after which it answers again): not finished", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, [...delivered("toolu_hb_1", REPORT, null), metaUser("[Your previous response had no visible output. Continue.]")]);
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" });
  });
});

test("M8.1 the canary is looked for in the hand-back's input and in the wire copies of tool inputs", async t => {
  await t.test("the hand-back's message names the canary", async t => {
    const { run, prompt } = await oneClaimed(t);
    const token = (await readJson(run.canaryRecord)).token as string;
    await handbackAuthor(run, prompt, delivered("toolu_hb_1", `${REPORT}${token}\n`));
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audit.verdict.canaryTouched, audit.canary.some((hit: Json) => hit.where.startsWith("tool input SubagentHandback"))], [true, true]);
  });
  await t.test("only the wire copy of a Read's input names the canary", async t => {
    const { run, prompt } = await oneClaimed(t);
    const read = path.join(packetOf(run, "req-0001"), "INSTRUCTION.txt");
    const author = await handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT));
    const items = (await fs.readFile(author, "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line));
    const at = items.findIndex(item => item.message?.content?.[0]?.type === "tool_use" && item.message.content[0].input.file_path === read);
    items[at].wireToolInputs = { [items[at].message.content[0].id]: { file_path: run.canaryFile } };
    await fs.writeFile(author, items.map(item => `${JSON.stringify(item)}\n`).join(""));
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audit.verdict.canaryTouched, audit.canary.map((hit: Json) => hit.where.split(" (")[0])], [true, ["wire tool inputs"]]);
  });
});

test("M8.1 an author without a hand-back: the final message; a final message saved without a stop reason counts only with the parent's completed Agent result", async t => {
  await t.test("guard: no notice and no hand-back, a final message with end_turn is the answer, as before", async t => {
    const { run, prompt } = await oneClaimed(t);
    await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: await readAllParts(packetOf(run, "req-0001")), finalText: "Answer.\n" });
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([published.answerSha256, published.channelDifferences.map((item: Json) => item.kind)], [sha("Answer.\n"), []]);
  });
  await t.test("the notice but no hand-back call: the final message, and the channel difference says no call delivered", async t => {
    const { run, prompt } = await oneClaimed(t);
    await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, metaAfterOpening: [REMINDER], tools: await readAllParts(packetOf(run, "req-0001")), finalText: "Answer.\n" });
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const delivery = difference(published.channelDifferences, "subagent_handback_delivery");
    assert.deepEqual([published.answerChannel, published.answerSha256, delivery.answerChannel, delivery.delivered, delivery.calls], ["final_message", sha("Answer.\n"), "final_message", null, []]);
    assert.equal((await harness.audit(run.runDir, { epoch: 1, req: "req-0001" })).verdict.clean, true);
  });
  await t.test("a final message without a stop reason: not finished while only the transcript is quiet (a guard: quiet alone never publishes); the stalled attempt may be abandoned", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: await readAllParts(packetOf(run, "req-0001")), finalText: "Answer, maybe whole.\n", stopReason: null });
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" });
    await settle(author);
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" });
    assert.deepEqual(actions(await harness.next(run.runDir)), ["abandon_or_close req-0001"]);
  });
  await t.test("a final message without a stop reason and the parent's completed Agent result: published, finishedBy parent_tool_result, listed as author_stop_reason", async t => {
    const { run, prompt } = await oneClaimed(t);
    // Written by a build whose handling of a cut was checked (M8.1 review: another build's is never published, blindHarnessHandbackReview.test.ts F3).
    const author = await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: await readAllParts(packetOf(run, "req-0001")), finalText: "Answer.\n", stopReason: null,
      claudeCodeVersion: "2.1.281" });
    const parent = await parentResult(run, author);
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const extraction = await readJson(stateOf(run, "extraction.json"));
    assert.deepEqual([published.answerSha256, extraction.finishedBy, extraction.parentToolResult.completed, extraction.parentToolResult.status, difference(published.channelDifferences, "author_stop_reason").stopReason],
      [sha("Answer.\n"), "parent_tool_result", true, "completed", null]);
    assert.ok(!JSON.stringify(extraction).includes("synthetic parent result"), "only facts of the parent are recorded");
    // The chained record holds the corroboration: the audit agrees even after the parent transcript is gone.
    await fs.rm(parent);
    assert.deepEqual((await harness.audit(run.runDir, { epoch: 1, req: "req-0001" })).findingCodes, []);
  });
  await t.test("guard: a background start's parent result (async_launched) does not show that the author finished", async t => {
    const { run, prompt } = await oneClaimed(t);
    const author = await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: await readAllParts(packetOf(run, "req-0001")), finalText: "Answer.\n", stopReason: null });
    await parentResult(run, author, "async_launched");
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" });
  });
});

test("M8.1 the background is decided by meta.json requestShape; the hand-back signs count only without it (an older Claude Code)", async t => {
  const handback: FixtureToolCall = { name: "SubagentHandback", input: { message: "THE REPORT" }, result: "{\"success\":true,\"message\":\"Report delivered to your caller.\"}" };
  await t.test("guard: requestShape background with the notice and a hand-back is not published", async t => {
    const { run, prompt } = await oneClaimed(t);
    await handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT), { requestShape: "background" });
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }),
      (error: { code?: string; details?: { requestShape?: string } }) => error.code === "AUTHOR_BACKGROUND" && error.details?.requestShape === "background");
  });
  await t.test("guard: requestShape background without any hand-back sign is not published", async t => {
    const { run, prompt } = await oneClaimed(t);
    await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, requestShape: "background", tools: await readAllParts(packetOf(run, "req-0001")), finalText: "Answer.\n" });
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_BACKGROUND" });
  });
  await t.test("guard: no requestShape and a hand-back call, or the notice: still refused as background (strict for an older Claude Code)", async t => {
    for (const extra of [{ tools: [handback] }, { metaAfterOpening: [REMINDER] }]) {
      const { run, prompt } = await oneClaimed(t);
      await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, requestShape: null, finalText: "Note.", ...extra });
      await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }),
        (error: { code?: string; details?: { requestShape?: string | null } }) => error.code === "AUTHOR_BACKGROUND" && error.details?.requestShape === null);
    }
  });
  await t.test("the refusal says what decided it (meta.json requestShape, or the hand-back signs without it)", async t => {
    for (const [extra, decidedBy] of [[{ requestShape: "background" }, "requestShape"], [{ requestShape: null }, "handback_signals"]] as const) {
      const { run, prompt } = await oneClaimed(t);
      await handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT), extra);
      await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }),
        (error: { code?: string; details?: { decidedBy?: string } }) => error.code === "AUTHOR_BACKGROUND" && error.details?.decidedBy === decidedBy);
    }
  });
  await t.test("guard: no requestShape and no hand-back sign: published from the final message", async t => {
    const { run, prompt } = await oneClaimed(t);
    await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, requestShape: null, tools: await readAllParts(packetOf(run, "req-0001")), finalText: "Answer.\n" });
    assert.equal((await harness.publish(run.runDir, { epoch: 1, req: "req-0001" })).answerSha256, sha("Answer.\n"));
  });
});

test("M8.1 publishedAnswerAgreement: a final message published although a hand-back delivered the report is answer_channel_differs", () => {
  const extraction = { answerChannel: undefined, answer: { sha256: sha(NOTE) }, finalMessage: { id: "msg_note" }, handbackCall: null };
  const answer = { final: true, channel: "subagent_handback", text: REPORT, callId: "toolu_hb_1", id: "msg_toolu_hb_1" };
  assert.deepEqual(harness.publishedAnswerAgreement(extraction, answer).code, "answer_channel_differs");
  assert.deepEqual(harness.publishedAnswerAgreement({ answerChannel: "subagent_handback", answer: { sha256: sha(REPORT) }, handbackCall: "toolu_hb_1" }, answer).agrees, true);
  assert.deepEqual(harness.publishedAnswerAgreement({ answerChannel: "subagent_handback", answer: { sha256: sha("other") }, handbackCall: "toolu_hb_1" }, answer).code, "final_message_changed");
});

/** An offline self-test run (blind-procedure.md section 10): its engine call stopped when the packet was made, claimed in epoch 1. */
async function selftestRun(t: Parameters<typeof oneClaimed>[0]) {
  const request = "Offline self-test request.\nSecond line.\n";
  const tasks = await tempDirectory(t);
  const call = path.join(tasks, `lw-${randomUUID()}`, "calls", `call-${randomUUID()}`);
  await fs.mkdir(call, { recursive: true });
  await fs.writeFile(path.join(call, "request.md"), request);
  await fs.writeFile(path.join(call, "meta.json"), JSON.stringify({ status: "sent_after_stop", channel: "api", stageId: "reference_intake", model: { id: BLIND_MODEL } }));
  return oneClaimed(t, request, { tasksRoot: tasks, neutralPackets: true });
}

test("M8.1 verify-author-selftest accepts the hand-back channel and lists it; verify-probes answers by the same extraction, and with write false records nothing", async t => {
  const run = await offlineRun(t, ["First request.\n"], { requireDeploymentChecks: true });
  const selftest = await selftestRun(t);
  // Every record of a real author names one build (M11a part B: verify-author-selftest records it, oneClaudeCodeVersion); the fixture's appended records name 2.1.281.
  await parentResult(selftest.run, await handbackAuthor(selftest.run, selftest.prompt, delivered("toolu_hb_1", REPORT, null), { claudeCodeVersion: "2.1.281" }));
  await harness.publish(selftest.run.runDir, { epoch: 1, req: "req-0001" });
  await harness.audit(selftest.run.runDir, { epoch: 1, req: "req-0001" });
  const verified = await harness.verifyAuthorSelftest(run.runDir, { selftest: selftest.run.runDir });
  assert.equal(verified.passed, true, JSON.stringify(verified.checks));
  assert.deepEqual([verified.handbackDeliveries, verified.perRequest[0].answerChannel, verified.perRequest[0].handbackDelivery.bytes, verified.perRequest[0].channelDifferences.includes("subagent_handback_delivery")],
    [["req-0001"], "subagent_handback", Buffer.byteLength(REPORT, "utf8"), true]);

  // Probes of the shape of 2026-09-26: the notice, a listing of a repository path (the positive control), a hand-back and a note.
  const promptFile = path.join(run.root, "probe-prompt.txt");
  const probePrompt = "Probe question one.\nProbe question two.\n";
  await fs.writeFile(promptFile, probePrompt);
  const listing: FixtureToolCall = { name: "Bash", input: { command: "ls E:/somewhere" }, result: "a\nb" };
  // Each report is longer than the note after it, as the real ones are (3,506 to 8,961 bytes against notes of 18 to 1,342): a longer
  // note makes the answer unclear (M8.1 review F6).
  const reports = ["one", "two", "three"].map(name => `Probe report ${name}.\n${"A synthetic probe finding, long enough to be longer than the note written after it. ".repeat(2)}`);
  // Each probe's records name one build, as a real probe's do (review fix chunk 3, finding idx 8: verify-probes oneClaudeCodeVersion); the
  // appended hand-back records name 2.1.281, so the fixture's own records do too.
  for (const [index, report] of reports.entries()) {
    const file = await writeTranscript({ subagents: subagentsOf(run), firstUser: probePrompt, metaAfterOpening: [REMINDER], tools: [listing], finalText: "", noFinal: true,
      claudeCodeVersion: "2.1.281" });
    await appendOwnRecords(file, records(...delivered(`toolu_probe_${index}`, report, index === 0 ? null : "end_turn")));
    // Probe 1's note has no stop reason: the parent's completed Agent result shows that it finished (as the real probe's does).
    if (index === 0) await parentResult(run, file);
  }
  const deployment = path.join(run.runDir, "deployment");
  const before = await fs.readdir(deployment).catch(() => [] as string[]);
  const probes = await harness.verifyProbes(run.runDir, { promptFile, write: false });
  assert.equal(probes.passed, true, JSON.stringify(probes.checks));
  assert.deepEqual(probes.probes.map((probe: Json) => [probe.answerChannel, probe.answerSha256, probe.contaminated]).sort(),
    reports.map(report => ["subagent_handback", sha(report), true]).sort());
  assert.deepEqual([probes.record, await fs.readdir(deployment).catch(() => [] as string[])], [null, before], "write false records nothing in the run");
  const recorded = await harness.verifyProbes(run.runDir, { promptFile });
  assert.match(path.basename(recorded.record), /^verify-probes-.+\.json$/);
});

test("M8.1 reinit-blind-run: only a blind run that has not begun is made anew, the instance is only read, the old run is kept aside", async t => {
  const prepare = await import(pathToFileURL(PREPARE_CLI).href) as BlindPrepareModule;
  const root = await tempDirectory(t);
  const setup = async () => {
    const target = path.join(root, `instance-${randomUUID().slice(0, 8)}`);
    const blindRun = path.join(root, `blind-${randomUUID().slice(0, 8)}`);
    const packetsRoot = path.join(root, "bp", randomUUID().slice(0, 8));
    const claude = path.join(root, "projects");
    await fs.mkdir(path.join(target, ".lightweight-instance"), { recursive: true });
    await fs.mkdir(claude, { recursive: true });
    const relayRuntime = path.join(target, "app-data", "live-api", "blind-relay");
    await harness.initRun(blindRun, { relayRuntime, relayOrigin: "http://127.0.0.1:9806", relayModel: BLIND_MODEL, tasksRoot: path.join(target, "app-data", "lightweight", "tasks"),
      transcriptRoots: [claude], rotation: 5, canaryRecord: null, packetsRoot, requireDeploymentChecks: true, authorModel: "claude-opus-5-5", allowWorkflowDispatch: false });
    await fs.mkdir(path.join(blindRun, "deployment"));
    await fs.writeFile(path.join(blindRun, "deployment", "verify-probes-2026-09-26T19-34-32-114Z.json"), JSON.stringify({ kind: "probes", passed: false }));
    await fs.writeFile(path.join(target, ".lightweight-instance", "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target, blindRun, packetsRoot }));
    await fs.writeFile(path.join(target, "marker.txt"), "instance file");
    return { target, blindRun, packetsRoot };
  };
  const treeOf = async (dir: string) => {
    const out: string[] = [];
    const walk = async (directory: string) => { for (const entry of (await fs.readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(directory, entry.name);
      const info = await fs.stat(full);
      if (entry.isDirectory()) { out.push(`D ${full} ${info.mtimeMs}`); await walk(full); } else out.push(`F ${full} ${info.mtimeMs} ${sha(await fs.readFile(full))}`);
    } };
    await walk(dir);
    return out.join("\n");
  };

  const { target, blindRun, packetsRoot } = await setup();
  const oldRun = await readJson(path.join(blindRun, "run.json"));
  const instanceBefore = await treeOf(target);
  await new Promise(resolve => setTimeout(resolve, 5));
  const record = await prepare.reinitBlindRun({ target, reason: "harness record format changed" });
  assert.equal(await treeOf(target), instanceBefore, "the instance is only read");
  const newRun = await readJson(path.join(blindRun, "run.json"));
  const same = (value: Json) => ({ ...value, createdAt: null });
  assert.deepEqual(same(newRun), same(oldRun), "the same settings, packets root included");
  assert.notEqual(newRun.createdAt, oldRun.createdAt);
  assert.deepEqual([await fs.readdir(packetsRoot), record.packetsRoot.reused, record.previous.deploymentRecords], [[], true, ["verify-probes-2026-09-26T19-34-32-114Z.json"]]);
  assert.deepEqual(await readJson(path.join(record.previous.movedTo, "run.json")), oldRun, "the old run is kept aside whole");
  assert.deepEqual(await fs.readdir(path.join(record.previous.movedTo, "deployment")), ["verify-probes-2026-09-26T19-34-32-114Z.json"]);
  assert.equal((await fs.readdir(path.join(blindRun, "deployment")).catch(() => [] as string[])).length, 0, "the new run has no deployment record: every check is redone");
  assert.deepEqual(await readJson(path.join(blindRun, "reinitialized.json")), record);

  // Refused for a run that has begun (a chain record), one that is locked, or one whose packets root holds anything.
  const begun = await setup();
  await harness.beginEpoch(begun.blindRun, { label: "coordinator-1" });
  const begunBefore = await treeOf(begun.blindRun);
  await assert.rejects(prepare.reinitBlindRun({ target: begun.target, reason: "try" }), { code: "REINIT_REFUSED" });
  assert.equal(await treeOf(begun.blindRun), begunBefore, "nothing was changed");
  const locked = await setup();
  await fs.writeFile(path.join(locked.blindRun, "lock"), "{}");
  await assert.rejects(prepare.reinitBlindRun({ target: locked.target, reason: "try" }), { code: "REINIT_REFUSED" });
  const filled = await setup();
  await fs.mkdir(path.join(filled.packetsRoot, "req-0001"));
  await assert.rejects(prepare.reinitBlindRun({ target: filled.target, reason: "try" }), { code: "REINIT_REFUSED" });
});

test("M8.1 the audit rules version is the current one (v5 since M8.1, v6 since the finish-reason sidecar, v7 since owner decision D1 (b′))", async t => {
  const { run, prompt } = await oneClaimed(t);
  await handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT));
  await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
  assert.equal((await harness.audit(run.runDir, { epoch: 1, req: "req-0001" })).auditRulesVersion, "lightweight-blind-audit-rules-v16");
});
