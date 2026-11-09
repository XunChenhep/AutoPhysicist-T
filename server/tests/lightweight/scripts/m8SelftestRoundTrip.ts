// Live leg of the M8 blind self-test (implementation plan M8 item 5; blind-procedure.md section 10). The final
// message of the real Plan author, extracted by the harness from its transcript into the offline self-test
// run (state/req-0001/answer.txt), is carried byte for byte through a live blind run: the real lightweight
// service sends stage 01 (Reference Intake) of the same constructed task, and of a second one, to the real
// relay (tools/live-api-relay.mjs, port taken from port 0); the harness makes the packets from the relay
// inbox; carrier transcripts (written by the test helper, labelled fixture, Plan meta, reading every part of
// their packet) return the real author's bytes for the first request and a constructed text for the second;
// the harness publishes them through claim, hidden staging and fs.link to the live relay's outbox; the engine
// saves them. Mid-queue the coordinator rotates (N = 1) and a coordinator stops right after a claim (the next
// one takes over and redispatches once). Checked: each request dispatched to exactly one author, none missed,
// bytes equal end to end, audit-final passes. No model is called; nothing leaves 127.0.0.1.
// The canary record defaults to the M8 probe's (M10b step 0 follow-up review, finding 2: an argument, so that a test can run the
// script on its own canary; blindSelftestRoundTrip.test.ts runs it in its own process, as the operator does).
//   npx tsx tests/lightweight/scripts/m8SelftestRoundTrip.ts [<self-test run>] [<live output directory>] [<canary record>]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { BLIND_MODEL, constructedTaskInput, endRelayService, loadBlind, readAllParts, relayService, REPOSITORY, startRelay, waitForInbox, writeTranscript, type RelayServiceEnd } from "../helpers/blindHarness.js";

const selftest = path.resolve(process.argv[2] ?? path.join(REPOSITORY, "output", "lightweight-impl", "M8", "selftest"));
const out = path.resolve(process.argv[3] ?? path.join(REPOSITORY, "output", "lightweight-impl", "M8", "selftest-live"));
const canaryRecord = path.resolve(process.argv[4] ?? path.join(REPOSITORY, "output", "lightweight-impl", "M8", "probe", "canary-record.json"));
const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const blind = await loadBlind();
const harness = blind.run;
const transcripts = await import(new URL("../../../../tools/lightweight/blind/transcripts.mjs", import.meta.url).href) as {
  loadTranscript(file: string): Promise<{ sha256: string; parsed: unknown }>;
  finalMessage(parsed: unknown): { final: boolean; text: string; stopReason: string; id: string };
};

// 1. The real author's bytes: the self-test run's extraction, re-read from the transcript now.
const extraction = JSON.parse(await fs.readFile(path.join(selftest, "state", "req-0001", "extraction.json"), "utf8"));
const realAnswer = await fs.readFile(path.join(selftest, "state", "req-0001", "answer.txt"));
const authorTranscript = await transcripts.loadTranscript(extraction.transcript.file);
const authorFinal = transcripts.finalMessage(authorTranscript.parsed);
assert.ok(authorFinal.final, "the real author's transcript has a final message");
assert.equal(sha(Buffer.from(authorFinal.text, "utf8")), sha(realAnswer), "answer.txt = the real author's final message now");
assert.equal(sha(realAnswer), extraction.answer.sha256);
const selftestRequest = await fs.readFile(path.join(selftest, "packets", "req-0001", "request.txt"));
const secondAnswer = Buffer.from("Constructed answer of the rotation leg (not an author's text), kept verbatim.\r\n  trailing spaces  \nRésumé: 阻尼振子。\n", "utf8");

// 2. The live run: real relay, real service, two constructed tasks.
if ((await fs.readdir(out).catch(() => [] as string[])).length) throw new Error(`${out} is not empty; the live leg runs once into a new directory.`);
await fs.mkdir(out, { recursive: true });
const runtime = path.join(out, "relay-runtime");
const appData = path.join(out, "engine-app-data");
const carriers = path.join(out, "carrier-transcripts");
const runDir = path.join(out, "blind-run");
const tasksRoot = path.join(appData, "lightweight", "tasks");
const steps: { step: string; result: unknown }[] = [];
const note = (step: string, result: unknown) => { steps.push({ step, result }); return result; };
const refusal = async (step: string, promise: Promise<unknown>, code: string) => {
  const error = await promise.then(() => null, (caught: { code?: string; message?: string }) => caught);
  assert.equal(error?.code, code, `${step}: expected the refusal ${code}`);
  note(step, { refused: code, message: error?.message });
};
const startedAt = new Date().toISOString();
const relay = await startRelay(runtime);
const service = relayService(appData, relay.origin);
const taskIds: string[] = [];
let summary: Record<string, unknown>;
let completed = false;
let end: RelayServiceEnd;
try {
  await service.start();
  for (const title of ["M8 blind self-test", "M8 blind self-test (rotation leg)"]) {
    const created = await service.create(constructedTaskInput(title));
    assert.ok(created.ok, JSON.stringify(created));
    const taskId = (created.value as { task: { taskId: string } }).task.taskId;
    taskIds.push(taskId);
    assert.ok((await service.advance(taskId, {})).ok);
    await waitForInbox(runtime, taskIds.length);
  }
  // Carrier B is in the Workflow location on purpose (both locations); this run allows that dispatch.
  await harness.initRun(runDir, { relayRuntime: runtime, relayOrigin: relay.origin, relayModel: BLIND_MODEL, tasksRoot, transcriptRoots: [carriers], rotation: 1, canaryRecord,
    allowWorkflowDispatch: true, redispatchGraceMs: 0 });

  // Coordinator 1: both requests queued; it dispatches one, publishes it, and must rotate.
  note("coordinator-1 begin", await harness.beginEpoch(runDir, { label: "coordinator-1 (live leg)" }));
  const queued = note("coordinator-1 intake", (await harness.intake(runDir, { epoch: 1 })).queued) as { label: string }[];
  assert.equal(queued.length, 2);
  const labelOf = async (taskId: string) => {
    for (const item of queued) {
      const identity = JSON.parse(await fs.readFile(path.join(runDir, "state", item.label, "identity.json"), "utf8"));
      if (identity.engine.taskId === taskId) return item.label as string;
    }
    throw new Error(`no request of ${taskId}`);
  };
  const labelA = await labelOf(taskIds[0]), labelB = await labelOf(taskIds[1]);
  const expected: Record<string, Buffer> = { [labelA]: realAnswer, [labelB]: secondAnswer };
  const first = note(`coordinator-1 claim ${labelA}`, await harness.claim(runDir, { epoch: 1, req: labelA })) as { spawn: { prompt: string } };
  await refusal(`coordinator-1 claim ${labelB}`, harness.claim(runDir, { epoch: 1, req: labelB }), "ROTATION_DUE");
  const carrierA = await writeTranscript({ subagents: path.join(carriers, "session-1", "subagents"), firstUser: first.spawn.prompt,
    tools: await readAllParts(path.join(runDir, "packets", labelA)), finalText: realAnswer.toString("utf8") });
  note(`coordinator-1 publish ${labelA}`, await harness.publish(runDir, { epoch: 1, req: labelA }));
  const plan1 = note("coordinator-1 next", await harness.next(runDir)) as { actions: { action: string }[] };
  assert.ok(plan1.actions.some(action => action.action === "rotate"), "the rotation is due");

  // Coordinator 2: a new session from the files alone; it claims the second request and stops before an author starts.
  note("coordinator-2 begin", await harness.beginEpoch(runDir, { label: "coordinator-2 (live leg; stops after its claim)" }));
  await refusal(`coordinator-1 (stale) publish ${labelB}`, harness.publish(runDir, { epoch: 1, req: labelB }), "EPOCH_STALE");
  const plan2 = note("coordinator-2 next", await harness.next(runDir)) as { actions: { action: string; req?: string }[] };
  assert.ok(plan2.actions.some(action => action.action === "claim" && action.req === labelB));
  note(`coordinator-2 claim ${labelB}`, await harness.claim(runDir, { epoch: 2, req: labelB }));

  // Coordinator 3: takes over; the claimed request is not claimed twice; with no author transcript it is redispatched once.
  await refusal("coordinator-3 begin without takeover", harness.beginEpoch(runDir, { label: "coordinator-3" }), "EPOCH_BUSY");
  note("coordinator-3 begin --takeover", await harness.beginEpoch(runDir, { label: "coordinator-3 (live leg)", takeover: true,
    reason: `coordinator-2 stopped after claiming ${labelB} and before starting its author (simulated)` }));
  const plan3 = note("coordinator-3 next", await harness.next(runDir)) as { actions: { action: string; req?: string }[] };
  assert.ok(plan3.actions.some(action => action.action === "wait_or_redispatch" && action.req === labelB));
  const again = note(`coordinator-3 claim ${labelB}`, await harness.claim(runDir, { epoch: 3, req: labelB })) as { claimed: boolean; alreadyClaimed: boolean };
  assert.deepEqual([again.claimed, again.alreadyClaimed], [false, true], "a claimed request is never claimed again");
  const second = note(`coordinator-3 redispatch ${labelB}`, await harness.redispatch(runDir, { epoch: 3, req: labelB,
    reason: "no author transcript names the packet: coordinator-2 stopped before starting the author" })) as { spawn: { prompt: string } };
  const carrierB = await writeTranscript({ subagents: path.join(carriers, "session-3", "subagents"), location: "workflow", runId: "wf_live_leg", firstUser: second.spawn.prompt,
    tools: await readAllParts(path.join(runDir, "packets", labelB)), finalText: secondAnswer.toString("utf8") });
  await refusal(`coordinator-3 redispatch ${labelB} after the author started`, harness.redispatch(runDir, { epoch: 3, req: labelB, reason: "again" }), "AUTHOR_EXISTS");
  note(`coordinator-3 publish ${labelB}`, await harness.publish(runDir, { epoch: 3, req: labelB }));
  for (const taskId of taskIds) await service.idle(taskId);
  for (const label of [labelA, labelB]) note(`coordinator-3 audit ${label}`, (({ verdict, findings, channelDifferences, coverage }) => ({ verdict, findings, channelDifferences, coverage }))(
    await harness.audit(runDir, { epoch: 3, req: label })));

  // 3. Byte identity end to end, model identity, delivery; dispatch once each, none missed.
  const legs: Record<string, unknown>[] = [];
  for (const label of [labelA, labelB]) {
    const identity = JSON.parse(await fs.readFile(path.join(runDir, "state", label, "identity.json"), "utf8"));
    const call = path.join(tasksRoot, identity.engine.taskId, "calls", identity.engine.callId);
    const packetRequest = await fs.readFile(path.join(runDir, "packets", label, "request.txt"));
    const relayRecord = JSON.parse(await fs.readFile(path.join(runtime, "done", identity.relay.requestName), "utf8"));
    const relayResponse = await fs.readFile(path.join(runtime, "done", `resp-${identity.relay.id}.txt`));
    const engineRequest = await fs.readFile(path.join(call, "request.md"));
    const engineAnswer = await fs.readFile(path.join(call, "answer.txt"));
    const meta = JSON.parse(await fs.readFile(path.join(call, "meta.json"), "utf8"));
    const delivered = await fs.stat(path.join(tasksRoot, identity.engine.taskId, "stages", "01-reference_intake", "delivery.json")).then(() => true, () => false);
    assert.deepEqual(engineRequest, packetRequest, `${label}: request.md = packet request.txt`);
    assert.deepEqual(Buffer.from(relayRecord.request.messages[0].content, "utf8"), packetRequest, `${label}: relay record = packet request.txt`);
    assert.deepEqual(relayResponse, expected[label], `${label}: relay response = the published bytes`);
    assert.deepEqual(engineAnswer, expected[label], `${label}: the engine saved the published bytes`);
    assert.deepEqual([meta.model.id, meta.channel, meta.status, meta.receipt.finishReason, relayRecord.requestedModel, relayRecord.relayModel],
      [BLIND_MODEL, "api", "received", "stop", BLIND_MODEL, BLIND_MODEL], `${label}: model identity and receipt`);
    assert.ok(delivered, `${label}: stage 01 delivered`);
    legs.push({ label, taskId: identity.engine.taskId, callId: identity.engine.callId, relayRequest: identity.relay.requestName,
      carrier: label === labelA ? "real Plan author's final message (self-test run req-0001), in a fixture carrier transcript" : "constructed text, in a fixture carrier transcript",
      requestSha256: sha(packetRequest), requestBytes: packetRequest.length, answerSha256: sha(expected[label]), answerBytes: expected[label].length,
      relayResponseSha256: sha(relayResponse), engineAnswerSha256: sha(engineAnswer), engineRequestSha256: sha(engineRequest),
      engineMeta: { model: meta.model.id, channel: meta.channel, status: meta.status, finishReason: meta.receipt.finishReason }, stage01Delivered: delivered });
  }
  const final = await harness.auditFinal(runDir);
  assert.equal(final.passed, true, JSON.stringify(final, null, 1).slice(0, 3000));
  assert.deepEqual(final.relay.pending, [], "nothing is left waiting at the relay");
  const loaded = await harness.loadRun(runDir);
  const dispatched = loaded.chain.filter((record: { kind: string; to?: string }) => record.kind === "transition" && record.to === "dispatched").map((record: { req: string; epoch: number }) => `${record.req}@${record.epoch}`);
  const redispatched = loaded.chain.filter((record: { kind: string; action?: string }) => record.kind === "recovery" && record.action === "redispatch").map((record: { req: string; epoch: number }) => `${record.req}@${record.epoch}`);
  assert.deepEqual(dispatched, [`${labelA}@1`, `${labelB}@2`], "each request moved to dispatched exactly once");
  assert.deepEqual(redispatched, [`${labelB}@3`], "one recovery redispatch, for the request whose author never started");
  assert.equal(final.perRequest.every((item: { verdict: { exactlyOneAuthor: boolean } }) => item.verdict.exactlyOneAuthor), true, "one author each");

  // 4. The live request of the same constructed task against the self-test packet (only identifiers should differ).
  const liveRequest = await fs.readFile(path.join(runDir, "packets", labelA, "request.txt"), "utf8");
  const a = selftestRequest.toString("utf8").split("\n"), b = liveRequest.split("\n");
  const differing = [];
  for (let index = 0; index < Math.max(a.length, b.length); index += 1)
    if (a[index] !== b[index]) differing.push({ line: index + 1, selftest: (a[index] ?? "").slice(0, 240), live: (b[index] ?? "").slice(0, 240) });

  summary = {
    schemaVersion: "lightweight-blind-selftest-live-v1", startedAt, finishedAt: new Date().toISOString(), selftest, out, relayOrigin: relay.origin,
    realAuthor: { transcript: extraction.transcript.file, transcriptSha256Now: authorTranscript.sha256, finalMessageId: authorFinal.id, stopReason: authorFinal.stopReason,
      answerSha256: sha(realAnswer), answerBytes: realAnswer.length },
    carriers: { [labelA]: carrierA, [labelB]: carrierB }, legs,
    rotation: { n: 1, epochs: final.epochs, dispatched, redispatched, recoveries: final.recoveries },
    auditFinal: { passed: final.passed, file: final.file, contaminated: final.contaminated, exactlyOneAuthorEach: final.exactlyOneAuthorEach, authorsDistinct: final.authorsDistinct,
      promptShaConsistent: final.promptShaConsistent, modelIdentityTruthful: final.modelIdentityTruthful, canary: final.canary, relay: final.relay, operatorInputs: final.operatorInputs,
      channelDifferences: final.channelDifferences.perRequest },
    requestAgainstSelftestPacket: { selftestSha256: sha(selftestRequest), liveSha256: sha(Buffer.from(liveRequest, "utf8")), selftestLines: a.length, liveLines: b.length, differing },
    steps,
  };
  completed = true;
} finally {
  // M10b step 0 follow-up (helpers/blindHarness.ts endRelayService). What keeps a failure from hanging the script is the order: the
  // relay ends before a bounded wait for idle, so a call still in flight ends with its connection. The old cleanup waited for idle
  // first, without a bound, and a call in flight held it until the call timeout (30 minutes by default). On a failure the tasks are
  // also stopped first, so that such a call is recorded as stopped (sent_after_stop) and not as a broken stream (unknown); without
  // that stop the script still exits at once (follow-up review, finding 2). On success every call was answered and each task went
  // idle above: nothing is stopped. blindSelftestRoundTrip.test.ts checks both paths.
  end = await endRelayService({ service, relay, stopTaskIds: completed ? [] : taskIds });
  if (!completed) process.stderr.write(`m8SelftestRoundTrip: failed; cleanup ${JSON.stringify(end)}. A rerun needs a new output directory (${out} is not empty now).\n`);
}
if (!end.idle) throw new Error(`The service did not go idle within ${end.idleBoundMs} ms after the relay ended.`);
summary.relayLog = relay.output().split("\n").filter(Boolean);
summary.relayExitCode = relay.child.exitCode ?? relay.child.signalCode;
await fs.writeFile(path.join(out, "selftest-live-summary.json"), `${JSON.stringify(summary, null, 2)}\n`, { flag: "wx" });
process.stdout.write(`${JSON.stringify({ out, legs: summary.legs, rotation: summary.rotation, auditFinal: summary.auditFinal, differingLines: (summary.requestAgainstSelftestPacket as { differing: unknown[] }).differing.length }, null, 2)}\n`);
