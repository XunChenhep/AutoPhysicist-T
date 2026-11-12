// Audit rules v9 of the blind harness (M10a; M9 defects H3, H4, H5; blind-procedure.md sections 4, 6 and 11):
// - H3: an output-limit cut of a message that held thinking only, before any answer text, with the answer then delivered
//   whole, is the informational channel difference author_thinking_cut_before_answer (audit-final thinkingCutsBeforeAnswer),
//   not a truncated delivery; a cut that carried answer text stays one; an author_output_truncated recorded under v8 with
//   such a cut is read so too;
// - H4: Claude Code's compaction of the author's context (compact_boundary and the isCompactSummary summary) is the channel
//   difference author_context_compacted with its lines, not operator input; the reading coverage is marked not evidence of a
//   whole reading; the summary is looked at for the canary; audit-final lists it in contextCompactions;
// - H5: each request's timing keeps the wait for a claim (the coordinator's rotation), the claim-to-author-start latency and
//   the author's own time apart, per request and in audit-final; with them, each author's peak context (M9 F3 item 4).
// Offline runs with fixture transcripts; no model is called and nothing listens.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { cleanAuthor, loadBlind, oneClaimed, REPOSITORY } from "./helpers/blindHarness.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- harness results are JSON of many shapes */
const { run: harness } = await loadBlind();
const blind = (name: string) => import(pathToFileURL(path.join(REPOSITORY, "tools", "lightweight", "blind", name)).href);
const run9 = await blind("run.mjs") as {
  reclassifyTruncation(difference: any): any; thinkingCutBeforeAnswer(difference: any): boolean; requestTiming(input: any): any; compactionDifference(parsed: any): any;
};
const audit9 = await blind("audit.mjs") as { AUDIT_RULES_VERSION: string; canaryTouches(parsed: any, canary: any, answer?: string): { where: string }[] };
const transcripts9 = await blind("transcripts.mjs") as { parseTranscript(bytes: Buffer): any };

async function publishAndAudit(runDir: string) {
  const published = await harness.publish(runDir, { epoch: 1, req: "req-0001" });
  const audited = await harness.audit(runDir, { epoch: 1, req: "req-0001" });
  return { published, audited, final: await harness.auditFinal(runDir, { write: false }) };
}
const kinds = (differences: { kind: string }[]) => differences.map(item => item.kind);

test("v9: the rules version is v9 or a later version that keeps its rules (v11 since M10b step 0, v12 since M11a part B, v13 since M11b attempt 1, v14 since M12b preparation part A)", () => {
  assert.equal(audit9.AUDIT_RULES_VERSION, "lightweight-blind-audit-rules-v16");
});

test("H3: a thinking-only cut before the answer, then the answer whole: informational (not truncated), relayed as stop without a sidecar, the audit passes", async t => {
  const { run, prompt } = await oneClaimed(t, undefined, { relayFinishReasonSidecar: true });
  await cleanAuthor(run, "req-0001", prompt, "The whole answer, delivered after a long thought.\n", { outputLimitCuts: [{}, {}] });
  const { published, audited, final } = await publishAndAudit(run.runDir);
  const difference = published.channelDifferences.find((item: { kind: string }) => item.kind === "author_thinking_cut_before_answer");
  assert.ok(difference, JSON.stringify(kinds(published.channelDifferences)));
  assert.equal(kinds(published.channelDifferences).includes("author_output_truncated"), false);
  assert.deepEqual([difference.deliveredPart, difference.relayFinishReason, difference.relayFinishRule, difference.cutMessages.length], ["whole_final_message", "stop", "thinking_cut_before_answer", 2]);
  assert.ok(difference.cutMessages.every((cut: { textBytes: number; toolUse: boolean }) => cut.textBytes === 0 && cut.toolUse === false));
  assert.match(difference.detail, /it is the answer from its beginning to its end/);
  assert.equal(published.relayFinishReason, "stop");
  assert.ok((published.notices ?? []).some((notice: string) => /author_thinking_cut_before_answer/.test(notice) && /not as a truncated delivery/.test(notice)), JSON.stringify(published.notices));
  assert.equal(audited.verdict.clean, true, JSON.stringify(audited.findings));
  assert.deepEqual([final.channelDifferences.truncatedDeliveries, final.channelDifferences.thinkingCutsBeforeAnswer, final.channelDifferences.lengthDeliveries], [[], ["req-0001"], []]);
  assert.equal(final.passed, true, JSON.stringify(final.perRequest?.[0]?.findings));
});

test("H3: a cut that carried answer text stays a truncated delivery; the reading of v8 records keeps every other shape", () => {
  const thinkingOnly = { kind: "author_output_truncated", deliveredPart: "whole_final_message", relayFinishReason: "stop", relayFinishRule: "cut_before_answer", answerChannel: "subagent_handback",
    stopReason: "tool_use", outputLimitNotices: 1, cutMessages: [{ id: "m1", stopReason: null, cause: "output_limit", resumed: true, textBytes: 0, toolUse: false, lines: [40, 40] }] };
  const read = run9.reclassifyTruncation(thinkingOnly);
  assert.equal(read.kind, "author_thinking_cut_before_answer", "M9 req-0005's shape (textBytes 0, no tool call, the hand-back delivered whole)");
  assert.deepEqual(read.recordedAs, { kind: "author_output_truncated", relayFinishRule: "cut_before_answer" });
  for (const other of [
    { ...thinkingOnly, cutMessages: [{ ...thinkingOnly.cutMessages[0], textBytes: 120 }] },
    { ...thinkingOnly, cutMessages: [{ ...thinkingOnly.cutMessages[0], toolUse: true }] },
    { ...thinkingOnly, deliveredPart: "continuation" },
    { ...thinkingOnly, deliveredPart: "head" },
    { ...thinkingOnly, cutMessages: [] },
    { kind: "subagent_handback_delivery" },
  ]) assert.deepEqual(run9.reclassifyTruncation(other), other, JSON.stringify(other));
  assert.equal(run9.thinkingCutBeforeAnswer({ deliveredPart: "whole_final_message", cutMessages: [{ textBytes: 0, toolUse: false, handback: true }] }), false, "a cut hand-back is never thinking only");
});

test("H4: a compaction of the author's context is a channel difference with its lines, not operator input; coverage is not evidence of a whole reading; listed in contextCompactions", async t => {
  const { run, prompt } = await oneClaimed(t);
  await cleanAuthor(run, "req-0001", prompt, "The answer after a compaction.\n", { compactBeforeFinal: [{ summary: "This session is being continued from a previous conversation that ran out of context. Summary of the work so far." }] });
  const { published, audited, final } = await publishAndAudit(run.runDir);
  const difference = audited.channelDifferences.find((item: { kind: string }) => item.kind === "author_context_compacted");
  assert.ok(difference, JSON.stringify(kinds(audited.channelDifferences)));
  assert.equal(difference.boundaries.length, 1);
  assert.equal(difference.summaries.length, 1);
  assert.deepEqual([difference.boundaries[0].trigger, difference.boundaries[0].preTokens, difference.boundaries[0].postTokens], ["auto", 480_000, 21_000]);
  assert.equal(difference.evidenceLines.length, 2);
  assert.match(difference.detail, /not evidence that the author held the request whole/);
  assert.equal(difference.summaries[0].text, undefined, "the summary's text is never recorded");
  assert.ok(published.channelDifferences.some((item: { kind: string }) => item.kind === "author_context_compacted"), "recorded at publication too");
  assert.ok((published.notices ?? []).some((notice: string) => /compacted the author's context/.test(notice)));
  assert.equal(audited.operatorInputs, 0, "the summary is Claude Code's own record, not operator input");
  assert.equal(audited.verdict.clean, true, JSON.stringify(audited.findings));
  assert.deepEqual([audited.coverage.contextCompacted, audited.coverage.evidenceOfWholeReading], [true, false]);
  assert.deepEqual(final.channelDifferences.contextCompactions, ["req-0001"]);
  assert.deepEqual([final.perRequest[0].coverage.contextCompacted, final.perRequest[0].coverage.evidenceOfWholeReading], [true, false]);
  assert.equal(final.passed, true, JSON.stringify(final.perRequest?.[0]?.findings));
});

test("H4: the compaction summary is looked at for the canary", () => {
  const record = (value: object) => JSON.stringify({ isSidechain: true, agentId: "afixture", timestamp: "2026-09-28T10:00:00.000Z", ...value });
  const parsed = transcripts9.parseTranscript(Buffer.from([
    record({ type: "user", message: { role: "user", content: "spawn prompt" } }),
    record({ type: "assistant", message: { id: "m1", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "working" }],
      usage: { input_tokens: 12, cache_creation_input_tokens: 3_000, cache_read_input_tokens: 510_000, output_tokens: 900 } } }),
    record({ type: "assistant", message: { id: "m2", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "after" }], usage: { input_tokens: 40, cache_read_input_tokens: 20_000 } } }),
    record({ type: "system", subtype: "compact_boundary", content: "Conversation compacted", compactMetadata: { trigger: "manual", preTokens: 10, postTokens: 2 } }),
    record({ type: "user", isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: "user", content: "Summary: the notes mention AP-CANARY-0123456789abcdef0123456789abcdef." } }),
  ].join("\n") + "\n"));
  assert.equal(parsed.laterUserTexts.length, 0, "not a later user message");
  assert.deepEqual(parsed.compactions.map((item: { kind: string; line: number }) => [item.kind, item.line]), [["boundary", 4], ["summary", 5]]);
  // M9 F3 item 4 (recorded with v9): the peak context is the largest prompt the provider counted (input, cache writes, cache reads).
  assert.deepEqual(parsed.contextPeak, { inputTokens: 513_012, line: 2, messagesWithUsage: 2 });
  const hits = audit9.canaryTouches(parsed, { token: "AP-CANARY-0123456789abcdef0123456789abcdef", path: "E:/nowhere/notes.md", repositoryRelative: null });
  assert.deepEqual(hits.map(hit => hit.where), ["context compaction summary (line 5)"]);
  assert.equal(run9.compactionDifference(parsed).boundaries[0].trigger, "manual");
  assert.equal(run9.compactionDifference(transcripts9.parseTranscript(Buffer.from(`${record({ type: "user", message: { role: "user", content: "x" } })}\n`))), null);
});

test("H5: the wait for a claim, the claim-to-author-start latency and the author's own time are recorded apart, per request and in audit-final", async t => {
  // The M9 shape (req-0006): queued 18:56:26, claimed 19:07:13 after the rotation, the author ran about three minutes.
  const timing = run9.requestTiming({ queuedAt: "2026-09-27T18:56:26.000Z", claims: ["2026-09-27T19:07:13.000Z"], authorStartedAt: "2026-09-27T19:07:25.500Z",
    authorEndedAt: "2026-09-27T19:10:31.500Z", publishedAt: "2026-09-27T19:10:40.000Z" });
  assert.deepEqual([timing.queueToClaimSeconds, timing.claimToAuthorStartSeconds, timing.authorSeconds, timing.authorEndToPublishSeconds], [647, 12.5, 186, 8.5]);
  // A redispatch: the claim that dispatched the published author is the latest one before its first record.
  const again = run9.requestTiming({ queuedAt: "2026-09-27T10:00:00.000Z", claims: ["2026-09-27T10:00:05.000Z", "2026-09-27T10:30:00.000Z"], authorStartedAt: "2026-09-27T10:30:02.000Z", authorEndedAt: null });
  assert.deepEqual([again.claims, again.firstClaimAt, again.dispatchingClaimAt, again.queueToClaimSeconds, again.claimToAuthorStartSeconds, again.authorSeconds],
    [2, "2026-09-27T10:00:05.000Z", "2026-09-27T10:30:00.000Z", 5, 2, null]);

  const { run, prompt } = await oneClaimed(t);
  await cleanAuthor(run, "req-0001", prompt, "An answer.\n", { startedAt: new Date(Date.now() + 1_000) });
  const { audited, final } = await publishAndAudit(run.runDir);
  for (const field of ["queueToClaimSeconds", "claimToAuthorStartSeconds", "authorSeconds"]) assert.equal(typeof audited.timing[field], "number", field);
  assert.ok(audited.timing.queuedAt && audited.timing.firstClaimAt && audited.timing.authorStartedAt && audited.timing.authorEndedAt && audited.timing.publishedAt);
  assert.deepEqual(final.timing.map((item: { label: string }) => item.label), ["req-0001"]);
  assert.equal(final.timing[0].authorSeconds, audited.timing.authorSeconds);
  assert.equal(final.perRequest[0].timing.claimToAuthorStartSeconds, audited.timing.claimToAuthorStartSeconds);
  // The fixture transcripts carry no usage records: the peak is null, listed all the same.
  assert.deepEqual(audited.authorContext, { peakInputTokens: null, line: null, messagesWithUsage: 0 });
  assert.deepEqual(final.authorContextPeaks, [{ label: "req-0001", peakInputTokens: null, line: null }]);
});
