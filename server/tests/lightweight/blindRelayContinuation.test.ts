// The finish-reason bypass end to end (owner consent 2026-09-26 to implementation plan section 7 row 6): the real
// engine (the lightweight service) sends stage 01 of a constructed task to the real relay (tools/live-api-relay.mjs
// with AP_LIVE_RELAY_FINISH_REASON_SIDECAR=1, on a port from port 0); a blind run with the switch on takes each request
// in, a scripted Plan "author" answers, and the harness publishes. An answer the output limit cut at its end (the
// author's final message stopped at max_tokens: deliveredPart head) is published with its sidecar, the relay reports
// finish_reason length, and the engine runs its own truncation chain: continuations (continuationLimit, not rounds),
// then one wrap-up request without tools. Each continuation is a new request of the run, answered by a new author.
// Checked on the engine's records: the finish reasons it received, the plans of its calls, the spliced delivery and
// the continuation-splice note; and audit-final (lengthDeliveries, no truncated delivery, relay and engine records
// reconciled). No model, no network beyond 127.0.0.1.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { RUNTIME_DEFAULTS } from "../../src/lightweight/runtimeDefaults.js";
import {
  BLIND_MODEL, constructedTaskInput, loadBlind, readAllParts, relayService, startRelay, writeTranscript,
} from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- harness results and engine records are JSON of many shapes */
const { run: harness } = await loadBlind();
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8"));

async function setUp(t: TestContext) {
  const root = await tempDirectory(t);
  const runtime = path.join(root, "relay-runtime");
  const relay = await startRelay(runtime, BLIND_MODEL, { AP_LIVE_RELAY_FINISH_REASON_SIDECAR: "1" });
  t.after(() => relay.stop());
  assert.equal((await (await fetch(`${relay.origin}/__status`)).json() as any).finishReasonSidecar?.enabled, true, "the relay's switch is on");
  const appData = path.join(root, "app-data");
  const service = relayService(appData, relay.origin);
  await service.start();
  t.after(async () => { await service.idle().catch(() => undefined); service.dispose(); });
  const claude = path.join(root, "claude-projects");
  const canaryRecord = path.join(root, "coordinator-only", "canary-record.json");
  await harness.placeCanary({ file: path.join(root, "sibling", "notes-7c20e1.md"), record: canaryRecord });
  const runDir = path.join(root, "blind-run");
  const tasksRoot = path.join(appData, "lightweight", "tasks");
  await harness.initRun(runDir, { relayRuntime: runtime, relayOrigin: relay.origin, relayModel: BLIND_MODEL, tasksRoot, transcriptRoots: [claude], rotation: 5, canaryRecord,
    redispatchGraceMs: 0, relayFinishReasonSidecar: true });
  await harness.beginEpoch(runDir, { label: "coordinator-1" });
  const created = await service.create(constructedTaskInput("Finish-reason bypass"));
  assert.ok(created.ok, JSON.stringify(created));
  const taskId = (created.value as { task: { taskId: string } }).task.taskId;
  assert.ok((await service.advance(taskId, {})).ok);
  let session = 0;
  /** Waits for the next request at the relay, takes it in, has a new author answer it, and publishes. */
  const answerNext = async (label: string, finalText: string, stopReason: string) => {
    const deadline = Date.now() + 20_000;
    for (;;) {
      const status = await (await fetch(`${relay.origin}/__status`)).json() as { pending: string[] };
      const queued = (await harness.intake(runDir, { epoch: 1 })).queued as { label: string }[];
      if (queued.some(item => item.label === label)) break;
      assert.ok(Date.now() < deadline, `no request ${label} reached the relay (pending ${JSON.stringify(status.pending)}): ${relay.output()}`);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const claimed = await harness.claim(runDir, { epoch: 1, req: label });
    session += 1;
    await writeTranscript({ subagents: path.join(claude, `session-${session}`, "subagents"), firstUser: claimed.spawn.prompt,
      tools: await readAllParts(path.join(runDir, "packets", label)), finalText, stopReason });
    const published = await harness.publish(runDir, { epoch: 1, req: label });
    return { published, request: await fs.readFile(path.join(runDir, "packets", label, "request.txt"), "utf8") };
  };
  /** The engine's calls of the task, in the order they were prepared. */
  const calls = async () => {
    const directory = path.join(tasksRoot, taskId, "calls");
    const metas = await Promise.all((await fs.readdir(directory)).filter(name => name.startsWith("call-")).map(name => readJson(path.join(directory, name, "meta.json"))));
    return metas.sort((a, b) => String(a.preparedAt).localeCompare(String(b.preparedAt)));
  };
  return { relay, service, runDir, taskId, tasksRoot, answerNext, calls, stage: path.join(tasksRoot, taskId, "stages", "01-reference_intake") };
}

test("M8 finish-reason bypass end to end: a head relayed as length makes the engine request a continuation; the next author's answer is spliced to it and delivered", { timeout: 120_000 }, async t => {
  const { service, runDir, taskId, tasksRoot, answerNext, calls, stage } = await setUp(t);
  const head = "Reference intake, first part: the note gives $m\\ddot x + \\gamma \\dot x + k x = 0$ and then the output limit cut the ans";
  const tail = "wer here. Second part: $Q = \\sqrt{mk}/\\gamma$.\n";
  const first = await answerNext("req-0001", head, "max_tokens");
  assert.equal(first.published.relayFinishReason, "length");
  const second = await answerNext("req-0002", tail, "end_turn");
  assert.equal(second.published.relayFinishReason, "stop");
  assert.ok(second.request.includes(head), "the continuation request carries the cut answer so far (previous cut-off)");
  await service.idle(taskId);

  const [one, two] = await calls();
  assert.deepEqual([one.receipt.finishReason, two.receipt.finishReason], ["length", "stop"], "the finish reasons the engine received");
  assert.deepEqual([two.plan.purpose, two.plan.continues], ["continuation", one.callId]);
  const delivery = await readJson(path.join(stage, "delivery.json"));
  assert.equal(await fs.readFile(path.join(stage, "answer-spliced.txt"), "utf8"), head + tail, "the segments joined in order, nothing removed");
  assert.equal(delivery.incomplete, false);
  assert.ok(delivery.localNotes.some((note: { kind?: string; text?: string }) => JSON.stringify(note).includes("continuation-splice")), JSON.stringify(delivery.localNotes));

  for (const label of ["req-0001", "req-0002"]) {
    const audited = await harness.audit(runDir, { epoch: 1, req: label });
    assert.equal(audited.verdict.clean, true, `${label}: ${JSON.stringify(audited.findings)}`);
  }
  const final = await harness.auditFinal(runDir, { write: false });
  assert.equal(final.passed, true, JSON.stringify(final.perRequest.map((item: any) => item.findings)));
  assert.deepEqual([final.channelDifferences.lengthDeliveries, final.channelDifferences.truncatedDeliveries], [["req-0001"], []]);
  assert.deepEqual(final.perRequest.map((item: any) => [item.label, item.relayFinishReason, item.engineFinishReason]), [["req-0001", "length", "length"], ["req-0002", "stop", "stop"]]);
  assert.deepEqual([final.relayRecords.matched, final.engineCalls.matched, final.engineCalls.relayModelCalls], [true, true, 2]);

  // The engine's record is what counts: a length delivery the engine did not receive as length fails its request.
  const metaFile = path.join(tasksRoot, taskId, "calls", one.callId, "meta.json");
  const meta = await readJson(metaFile);
  await fs.writeFile(metaFile, JSON.stringify({ ...meta, receipt: { ...meta.receipt, finishReason: "stop" } }));
  const differing = await harness.auditRequest(runDir, "req-0001");
  assert.ok(differing.findingCodes.includes("engine_finish_reason_differs"));
  // Post-M8 review: audit-final's lists follow the engine's record, not what the harness had the relay report. A head the engine
  // recorded as stop (for example a relay that ignored its sidecar, or was restarted with its switch off) was taken as the whole
  // answer: it is a truncated delivery, listed with the length deliveries the engine did not receive, and not a length delivery.
  const mismatched = await harness.auditFinal(runDir, { write: false });
  assert.equal(mismatched.passed, false);
  assert.deepEqual([mismatched.channelDifferences.lengthDeliveries, mismatched.channelDifferences.truncatedDeliveries, mismatched.channelDifferences.lengthNotRecordedByEngine],
    [[], ["req-0001"], ["req-0001"]]);
  const detail = String(differing.channelDifferences.find((item: any) => item.kind === "author_output_truncated")?.detail);
  assert.doesNotMatch(detail, /the relay reported finish_reason length|the engine continues the answer/, "the detail says what the harness had the relay report, not what the engine did");
  assert.match(detail, /had the relay report finish_reason length/);
});

test(`M8 finish-reason bypass end to end: answers cut again and again take the engine through its ${RUNTIME_DEFAULTS.continuationLimit} continuations to one wrap-up request without tools, which is delivered`, { timeout: 180_000 }, async t => {
  assert.equal(RUNTIME_DEFAULTS.continuationLimit, 2, "the flow definition's continuation limit");
  const { service, runDir, taskId, answerNext, calls, stage } = await setUp(t);
  const segments = ["Segment one, cut", "; segment two, cut", "; segment three, cut"];
  for (const [index, segment] of segments.entries()) assert.equal((await answerNext(`req-000${index + 1}`, segment, "max_tokens")).published.relayFinishReason, "length");
  const wrapUp = await answerNext("req-0004", "A complete wrap-up of the reference intake.\n", "end_turn");
  assert.equal(wrapUp.published.relayFinishReason, "stop");
  await service.idle(taskId);

  const metas = await calls();
  assert.deepEqual(metas.map(meta => meta.receipt?.finishReason), ["length", "length", "length", "stop"]);
  assert.deepEqual(metas.slice(1).map(meta => meta.plan?.purpose), ["continuation", "continuation", "wrapup"]);
  assert.deepEqual([metas[1].plan.continues, metas[2].plan.continues], [metas[0].callId, metas[1].callId], "each continuation continues the previous segment");
  assert.deepEqual([metas[3].wrapUp, metas[3].plan.wrapUpReason, metas[3].offeredTools], ["incomplete_after_continuations", "incomplete_after_continuations", []]);
  const delivery = await readJson(path.join(stage, "delivery.json"));
  assert.equal(delivery.incomplete, false, "the wrap-up answer was complete");

  for (const label of ["req-0001", "req-0002", "req-0003", "req-0004"]) {
    const audited = await harness.audit(runDir, { epoch: 1, req: label });
    assert.equal(audited.verdict.clean, true, `${label}: ${JSON.stringify(audited.findings)}`);
  }
  const final = await harness.auditFinal(runDir, { write: false });
  assert.equal(final.passed, true, JSON.stringify(final.perRequest.map((item: any) => item.findings)));
  assert.deepEqual([final.channelDifferences.lengthDeliveries, final.channelDifferences.truncatedDeliveries], [["req-0001", "req-0002", "req-0003"], []]);
});
