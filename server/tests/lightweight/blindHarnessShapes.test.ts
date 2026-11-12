// Author transcripts in the shapes Claude Code really writes (implementation plan M8 items 2 and 3, §7 row 6; charter
// §12; blind-procedure.md sections 4, 5, 6, 7 and 11; M8 review, fourth and fifth batches): an API error Claude Code wrote
// in place of an answer is never published, also in a run whose run.json has no authorModel, and the audit reports it;
// another stop reason of the author model (stop_sequence, refusal) is recorded per request; a response cut off mid-stream and resumed is a truncated delivery, one rewritten from
// the start or withheld by a safety classifier is recorded, and a pending rewrite is not an answer yet; an isMeta message
// that is not a Claude Code notice (a message another session sent, hook feedback, a resume, unrecognized text) is
// operator input; the canary is looked for in user and isMeta messages too; an author started in the background (its
// answer went to SubagentHandback) is never published. The notice texts are the ones real transcripts under
// C:\Users\userx\.claude\projects carry (read 2026-09-26). Offline: authors are scripted transcripts; no model is called.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  blindUrl, cleanAuthor, fixtureAgentId, loadBlind, offlineRun, oneClaimed, OUTPUT_LIMIT_NOTICE_TEXT, packetOf, readAllParts, subagentsOf, writeTranscript,
} from "./helpers/blindHarness.js";

const { run: harness } = await loadBlind();
/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM */
const transcripts = await import(blindUrl("transcripts.mjs")) as { classifyMetaText?: (text: string) => { kind: string; source: string }; parseTranscript(bytes: Buffer): any };
/* eslint-enable @typescript-eslint/no-explicit-any */
const outbox = async (relay: string) => (await fs.readdir(path.join(relay, "outbox")).catch(() => [] as string[])).filter(name => name.startsWith("resp-"));
const kinds = (items: { kind: string }[]) => items.map(item => item.kind);
const actions = (plan: { actions: { action: string; req?: string }[] }) => plan.actions.map(item => `${item.action}${item.req ? ` ${item.req}` : ""}`);

// Claude Code's own isMeta notices, as real transcripts carry them.
const STREAM_CUT_RESUME = "Your response above was cut off mid-stream. Resume directly from where it stops — no apology, no recap. If none of it survived, answer the request from the start.";
const STREAM_CUT_REWRITE = "Your response above was cut off mid-stream and only your next message is delivered. Write the complete response again from the start — no apology, no mention of the cut-off.";
const SAFETY_STOP = "Your response above was stopped by a safety classifier — this is not a tool or API error. The rest of it was withheld, and tool calls in it that had not finished did not run. "
  + "Do not produce that content again, even reworded.";
const NO_VISIBLE_OUTPUT = "[Your previous response had no visible output. Please continue and produce a user-visible response.]";
const IMAGE_NOTE = "[Image: original 1440x3000, displayed at 960x2000. Multiply coordinates by 1.50 to map to original image.]";
const HANDBACK_NOTICE = "<system-reminder>\nYour final report is delivered through SubagentHandback: when your work is complete, call SubagentHandback({message: <your full report>}) and then stop. "
  + "Only a SubagentHandback call reaches your caller as your result; plain text you write at the end is not delivered.\n</system-reminder>";
// isMeta messages that carry someone's input.
const AGENT_MESSAGE = "Another Claude session sent a message:\n<agent-message from=\"a18a0aa6621c20a24\">\nAlso compare the result with the earlier run.\n</agent-message>";
// The Workflow tool's own Stop hook (a Claude Code notice), and feedback of a hook the operator configured.
const STRUCTURED_OUTPUT_HOOK = "Stop hook feedback:\nYou did not call StructuredOutput. You MUST call StructuredOutput to return your answer — the tool input IS your answer. Call it now.";
const HOOK_FEEDBACK = "Stop hook feedback:\nRemember to check the results against the lab notebook before you answer.";
const RESUME_REQUEST = "Continue from where you left off.";

/** Appends records to a transcript as Claude Code writes them (one JSON object per line). */
async function appendRecords(file: string, records: Record<string, unknown>[]) {
  await fs.appendFile(file, `${records.map(record => JSON.stringify({ isSidechain: true, agentId: fixtureAgentId(file), sessionId: "fixture-session", uuid: randomUUID(), timestamp: new Date().toISOString(), ...record })).join("\n")}\n`);
}
/** Claude Code's API error record in its real shape (model <synthetic>, stop_sequence, isApiErrorMessage). */
const syntheticRecord = (text: string, extra: Record<string, unknown> = {}) => ({ type: "assistant", isApiErrorMessage: true, error: "server_error",
  message: { id: `msg_synthetic_${randomUUID().slice(0, 8)}`, role: "assistant", model: "<synthetic>", stop_reason: "stop_sequence", content: [{ type: "text", text }] }, ...extra });

test("M8 isMeta messages are classified: Claude Code's notices by kind, and a message another session sent, hook feedback, a resume or unrecognized text as operator input", () => {
  assert.equal(typeof transcripts.classifyMetaText, "function", "the harness classifies isMeta messages");
  const classify = transcripts.classifyMetaText!;
  assert.deepEqual([OUTPUT_LIMIT_NOTICE_TEXT, STREAM_CUT_RESUME, STREAM_CUT_REWRITE, SAFETY_STOP, NO_VISIBLE_OUTPUT, IMAGE_NOTE, HANDBACK_NOTICE, STRUCTURED_OUTPUT_HOOK]
    .map(text => [classify(text).kind, classify(text).source]), [
    ["output_limit", "claude_code"], ["stream_cut_resume", "claude_code"], ["stream_cut_rewrite", "claude_code"], ["safety_classifier_stop", "claude_code"], ["no_visible_output", "claude_code"],
    ["image_dimensions", "claude_code"], ["subagent_handback", "claude_code"], ["structured_output_hook", "claude_code"]]);
  assert.deepEqual([AGENT_MESSAGE, HOOK_FEEDBACK, RESUME_REQUEST, "Please also read E:\\notes.md."].map(text => [classify(text).kind, classify(text).source]),
    [["agent_message", "operator"], ["hook_feedback", "operator"], ["resume_request", "operator"], ["unrecognized", "unrecognized"]]);
});

test("M8 API error: a final message Claude Code wrote itself (<synthetic>, or any message it marks isApiErrorMessage) is never published; next gives abandon_or_close, and the attempt is abandoned and redispatched", async t => {
  await t.test("a partial answer, then \"Connection closed mid-response\"", async t => {
    const { run, prompt } = await oneClaimed(t);
    const file = await cleanAuthor(run, "req-0001", prompt, "", { noFinal: true });
    await appendRecords(file, [
      { type: "assistant", message: { id: "msg_partial", role: "assistant", model: "claude-opus-5-5", stop_reason: null, content: [{ type: "text", text: "The request asks for a" }] } },
      syntheticRecord("API Error: Connection closed mid-response. The response above may be incomplete."),
    ]);
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_MODEL_MISMATCH" });
    assert.deepEqual(await outbox(run.relay), [], "nothing was published");
    assert.deepEqual(actions(await harness.next(run.runDir)), ["abandon_or_close req-0001"]);
  });
  await t.test("the usage limit right after the spawn prompt (429), no packet read", async t => {
    const { run, prompt } = await oneClaimed(t);
    const file = await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, finalText: "", noFinal: true });
    await appendRecords(file, [syntheticRecord("You've hit your limit · resets 8:40am (Europe/Berlin)", { error: "rate_limit", apiErrorStatus: 429 })]);
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_MODEL_MISMATCH" });
    assert.deepEqual(await outbox(run.relay), []);
    const abandoned = await harness.abandonAuthor(run.runDir, { epoch: 1, req: "req-0001", transcript: file, reason: "the author hit the usage limit" });
    assert.equal(abandoned.kind, "api_error");
    const again = await harness.redispatch(run.runDir, { epoch: 1, req: "req-0001", reason: "the first author produced no answer" });
    await cleanAuthor(run, "req-0001", again.spawn.prompt, "Answer.\n");
    assert.equal((await harness.publish(run.runDir, { epoch: 1, req: "req-0001" })).published, true);
    assert.equal(await fs.readFile(path.join(run.relay, "outbox", (await outbox(run.relay))[0]), "utf8"), "Answer.\n");
  });
  await t.test("a message of the author model that Claude Code marks isApiErrorMessage", async t => {
    const { run, prompt } = await oneClaimed(t);
    const file = await cleanAuthor(run, "req-0001", prompt, "", { noFinal: true });
    await appendRecords(file, [{ ...syntheticRecord("API Error: 529 Overloaded"), message: { id: "msg_marked", role: "assistant", model: "claude-opus-5-5", stop_reason: "end_turn",
      content: [{ type: "text", text: "API Error: 529 Overloaded" }] } }]);
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), (error: { code?: string; details?: { apiError?: boolean } }) => error.code === "AUTHOR_MODEL_MISMATCH" && error.details?.apiError === true);
    assert.deepEqual(await outbox(run.relay), []);
    assert.deepEqual(actions(await harness.next(run.runDir)), ["abandon_or_close req-0001"], "not publish");
    // The audit names it whatever the run's author model (every message here names claude-opus-5-5, so author_model does not).
    const audited = await harness.auditRequest(run.runDir, "req-0001");
    assert.deepEqual([audited.findingCodes.includes("author_final_by_claude_code"), audited.findingCodes.includes("author_model"), audited.verdict.clean], [true, false, false]);
  });
});

test("M8 API error in a run whose run.json has no authorModel (runs made before it, such as the M8 self-tests): a final message Claude Code wrote itself is still never published and the audit reports it; an author-model final message ending with stop_sequence or refusal is published, recorded per request as author_stop_reason", async t => {
  await t.test("run.json without authorModel", async t => {
    const run = await offlineRun(t, ["A small request.\nSecond line.\n"]);
    const runJson = path.join(run.runDir, "run.json");
    const config = JSON.parse(await fs.readFile(runJson, "utf8"));
    delete config.authorModel;
    await fs.writeFile(runJson, `${JSON.stringify(config, null, 2)}\n`);
    await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
    await harness.intake(run.runDir, { epoch: 1 });
    const { spawn } = await harness.claim(run.runDir, { epoch: 1, req: "req-0001" });
    // The real last record of a subagent whose API server could not be reached (model <synthetic>, stop_sequence, isApiErrorMessage).
    await cleanAuthor(run, "req-0001", spawn.prompt, "", { apiErrorFinal: "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)" });
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }),
      (error: { code?: string; details?: { finalModel?: string; apiError?: boolean } }) => error.code === "AUTHOR_MODEL_MISMATCH" && error.details?.finalModel === "<synthetic>" && error.details?.apiError === true);
    assert.deepEqual(await outbox(run.relay), [], "the error text is not published");
    assert.deepEqual(actions(await harness.next(run.runDir)), ["abandon_or_close req-0001"]);
    const audited = await harness.auditRequest(run.runDir, "req-0001");
    assert.deepEqual([audited.findingCodes.includes("author_final_by_claude_code"), audited.verdict.clean, audited.modelIdentity.authorModel], [true, false, null]);
  });
  for (const stopReason of ["stop_sequence", "refusal"]) await t.test(`a final message of the author model that stopped with ${stopReason}`, async t => {
    const { run, prompt } = await oneClaimed(t);
    await cleanAuthor(run, "req-0001", prompt, "An answer that stopped early.\n", { stopReason });
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([published.stopReason, kinds(published.channelDifferences)], [stopReason, ["author_stop_reason"]]);
    assert.equal(await fs.readFile(path.join(run.relay, "outbox", (await outbox(run.relay))[0]), "utf8"), "An answer that stopped early.\n");
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audited.verdict.clean, audited.transcript.stopReason, kinds(audited.channelDifferences)], [true, stopReason, ["author_stop_reason"]], "a channel difference, not a finding");
    const final = await harness.auditFinal(run.runDir, { write: false });
    assert.deepEqual([final.perRequest[0].stopReason, final.channelDifferences.truncatedDeliveries,
      final.channelDifferences.perRequest.map((item: { label: string; kind: string; stopReason: string }) => [item.label, item.kind, item.stopReason])],
    [stopReason, [], [["req-0001", "author_stop_reason", stopReason]]]);
  });
});

test("M8 cut responses: a response cut off mid-stream and resumed is a truncated delivery (only its continuation is published); one rewritten from the start or withheld by a safety classifier is recorded; a pending rewrite is not an answer yet", async t => {
  await t.test("cut off mid-stream, resumed directly", async t => {
    const { run, prompt } = await oneClaimed(t);
    await cleanAuthor(run, "req-0001", prompt, "second half of the answer.\n", { outputLimitCuts: [{ text: "First half of the answer, ", stopReason: null, notice: STREAM_CUT_RESUME }] });
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const truncation = published.channelDifferences.find((item: { kind: string }) => item.kind === "author_output_truncated");
    assert.ok(truncation, JSON.stringify(published.channelDifferences));
    assert.deepEqual([truncation.deliveredPart, truncation.cutMessages.map((cut: { cause: string }) => cut.cause)], ["continuation", ["stream_cut_resume"]]);
    await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual((await harness.auditFinal(run.runDir, { write: false })).channelDifferences.truncatedDeliveries, ["req-0001"]);
  });
  await t.test("cut off mid-stream and rewritten from the start; a response withheld by a safety classifier", async t => {
    for (const fixture of [{ outputLimitCuts: [{ stopReason: null, notice: STREAM_CUT_REWRITE }] }, { metaBeforeFinal: [SAFETY_STOP] }]) {
      const { run, prompt } = await oneClaimed(t);
      await cleanAuthor(run, "req-0001", prompt, "The whole answer.\n", fixture);
      const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
      assert.deepEqual(kinds(published.channelDifferences), ["author_output_cut_off"]);
      assert.deepEqual(published.channelDifferences[0].notices.map((item: { kind: string }) => item.kind), [fixture.metaBeforeFinal ? "safety_classifier_stop" : "stream_cut_rewrite"]);
      const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
      assert.deepEqual([audited.verdict.clean, audited.operatorInputs], [true, 0], "a Claude Code notice is not operator input");
    }
  });
  await t.test("a rewrite or \"no visible output\" notice after the last message: the author has not finished", async t => {
    for (const notice of [STREAM_CUT_REWRITE, NO_VISIBLE_OUTPUT]) {
      const { run, prompt } = await oneClaimed(t);
      await cleanAuthor(run, "req-0001", prompt, "A response Claude Code asked to write again", { metaAfterFinal: [notice] });
      await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" });
      assert.deepEqual(await outbox(run.relay), []);
      assert.deepEqual(actions(await harness.next(run.runDir)), ["wait req-0001"]);
    }
  });
});

test("M8 isMeta operator input: a message another session sent, hook feedback, a resume and unrecognized isMeta text reach the author as operator input (counted, a finding, never their text); Claude Code's own notices are listed, not counted", async t => {
  const { run, prompt } = await oneClaimed(t);
  await cleanAuthor(run, "req-0001", prompt, "Answer.\n", { metaBeforeFinal: [AGENT_MESSAGE, HOOK_FEEDBACK, RESUME_REQUEST, "Some isMeta text nobody recognizes.", IMAGE_NOTE] });
  const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(published.published, true, "operator input is counted, not refused (like a later user message)");
  assert.ok(published.notices?.some((notice: string) => /meta_user_messages/.test(notice)), JSON.stringify(published.notices));
  const notices = published.channelDifferences.find((item: { kind: string }) => item.kind === "claude_code_notices");
  assert.deepEqual(notices?.counts, { image_dimensions: 1 });
  const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([audited.operatorInputs, audited.findingCodes], [4, ["meta_user_messages"]]);
  assert.deepEqual(audited.transcript.metaUserMessages.map((item: { kind: string }) => item.kind), ["agent_message", "hook_feedback", "resume_request", "unrecognized", "image_dimensions"]);
  assert.doesNotMatch(JSON.stringify(audited), /compare the result with the earlier run|nobody recognizes/, "the text is never copied into a record");
  const final = await harness.auditFinal(run.runDir, { write: false });
  assert.deepEqual([final.passed, final.operatorInputs.detectedInAuthorTranscripts, final.operatorInputs.total], [false, 4, 4]);
});

test("M8 canary: the canary shown to the author in a user or isMeta message (for example a message another session sent) touches it", async t => {
  for (const where of ["isMeta", "later"] as const) {
    const { run, prompt } = await oneClaimed(t);
    const canary = JSON.parse(await fs.readFile(run.canaryRecord, "utf8")) as { token: string; path: string };
    const text = where === "isMeta" ? `Another Claude session sent a message:\n<agent-message from="a1">\nSee ${canary.path} (${canary.token}).\n</agent-message>` : `Look at ${canary.path} as well.`;
    await cleanAuthor(run, "req-0001", prompt, "Answer.\n", where === "isMeta" ? { metaBeforeFinal: [text] } : { laterUser: [text] });
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audited.verdict.canaryTouched, audited.verdict.contaminated], [true, true], where);
    assert.match(audited.canary[0].where, where === "isMeta" ? /isMeta user message agent_message/ : /later user message/);
    const final = await harness.auditFinal(run.runDir, { write: false });
    assert.deepEqual([final.canary.untouched, final.passed], [false, false]);
  }
});

test("M8 background author: claim asks for a foreground dispatch; an author started in the background (its report went to SubagentHandback, its final text is only a hand-back note) is never published, is abandoned, and a new foreground author answers", async t => {
  await t.test("requestShape background, Claude Code's SubagentHandback notice and call", async t => {
    const { run, prompt } = await oneClaimed(t);
    const again = await harness.claim(run.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(again.spawn.run_in_background, false, "the spawn names a foreground Agent call");
    const file = await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, requestShape: "background", metaAfterOpening: [HANDBACK_NOTICE], finalText: "报告已交回。",
      tools: [...await readAllParts(packetOf(run, "req-0001")), { name: "SubagentHandback", input: { message: "THE REAL ANSWER" }, result: "Report delivered to your caller." }] });
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), (error: { code?: string; details?: { requestShape: string } }) => error.code === "AUTHOR_BACKGROUND" && error.details?.requestShape === "background");
    assert.deepEqual(await outbox(run.relay), [], "the hand-back note is not published");
    const plan = await harness.next(run.runDir);
    assert.deepEqual([actions(plan), plan.actions[0].kind], [["abandon_or_close req-0001"], "background"]);
    await harness.abandonAuthor(run.runDir, { epoch: 1, req: "req-0001", transcript: file, reason: "started in the background; its answer went to SubagentHandback" });
    const redispatched = await harness.redispatch(run.runDir, { epoch: 1, req: "req-0001", reason: "dispatch in the foreground" });
    assert.equal(redispatched.spawn.run_in_background, false);
    await cleanAuthor(run, "req-0001", redispatched.spawn.prompt, "The real answer, in the foreground.\n");
    assert.equal((await harness.publish(run.runDir, { epoch: 1, req: "req-0001" })).published, true);
    assert.equal(await fs.readFile(path.join(run.relay, "outbox", (await outbox(run.relay))[0]), "utf8"), "The real answer, in the foreground.\n");
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.ok(kinds(audited.channelDifferences).includes("author_attempt_abandoned"), JSON.stringify(audited.channelDifferences));
    assert.deepEqual(audited.abandonedAttempts.map((item: { kind: string }) => item.kind), ["background"]);
    // Owner decision F2/F8: the request passes only when the attempt is clean. Its SubagentHandback call handed its report to the
    // coordinator: the attempt is not clean and the request fails, under its own finding abandoned_attempt_handback (the review of the
    // owner decisions: a hand-back is no reading of outside material, so it is not listed as contamination). Before that review the
    // call was contamination and there was no such finding, so this assertion fails on that harness.
    assert.deepEqual([audited.contamination, audited.findingCodes], [[], ["abandoned_attempt_handback"]], JSON.stringify(audited.findings));
    assert.deepEqual(audited.abandonedAttempts.map((item: { unclean: string[]; handbacks: { id: string }[] }) => [item.unclean, item.handbacks.length]), [[["handback"], 1]]);
    assert.equal((await harness.auditFinal(run.runDir, { write: false })).passed, false);
  });
  await t.test("no requestShape in meta.json (an older Claude Code), but a SubagentHandback call", async t => {
    const { run, prompt } = await oneClaimed(t);
    await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, requestShape: null, finalText: "Report delivered.",
      tools: [...await readAllParts(packetOf(run, "req-0001")), { name: "SubagentHandback", input: { message: "THE REAL ANSWER" }, result: "Report delivered to your caller." }] });
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_BACKGROUND" });
    assert.deepEqual(await outbox(run.relay), []);
  });
});
