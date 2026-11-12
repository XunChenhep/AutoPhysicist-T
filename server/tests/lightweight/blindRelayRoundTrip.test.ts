// Blind round trip through the real relay and the real engine (implementation plan M8 item 5): the lightweight
// service sends stage 01 of two constructed tasks to tools/live-api-relay.mjs (started on a port the OS gave
// for port 0), the harness makes packets from the relay inbox, scripted Plan "authors" answer in transcript
// files, the harness publishes their final messages to the relay outbox, and the engine saves them. Checked:
// request.md = packet request.txt = the relay's record, and answer.txt = the final message = the relay's
// response, byte for byte; the call records carry the blind-relay model id; a coordinator rotation between the
// two requests neither dispatches one twice nor misses one; audit-final passes. No model, no network beyond
// 127.0.0.1.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { BLIND_MODEL, constructedTaskInput, loadBlind, readAllParts, relayService, startRelay, waitForInbox, writeTranscript } from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const { run: harness } = await loadBlind();

test("M8 round trip: engine -> relay -> packet -> author transcript -> outbox -> relay -> engine is byte-identical, with a coordinator rotation between the two requests", { timeout: 120_000 }, async t => {
  const root = await tempDirectory(t);
  const runtime = path.join(root, "relay-runtime");
  const relay = await startRelay(runtime);
  t.after(() => relay.stop());
  const appData = path.join(root, "app-data");
  const service = relayService(appData, relay.origin);
  await service.start();
  t.after(async () => { await service.idle().catch(() => undefined); service.dispose(); });
  const taskIds: string[] = [];
  for (const title of ["Round trip A", "Round trip B"]) {
    const created = await service.create(constructedTaskInput(title));
    assert.ok(created.ok, JSON.stringify(created));
    const taskId = (created.value as { task: { taskId: string } }).task.taskId;
    taskIds.push(taskId);
    assert.ok((await service.advance(taskId, {})).ok);
  }
  await waitForInbox(runtime, 2);

  const claude = path.join(root, "claude-projects");
  const canaryRecord = path.join(root, "coordinator-only", "canary-record.json");
  await harness.placeCanary({ file: path.join(root, "sibling", "notes-a41c77.md"), record: canaryRecord });
  const runDir = path.join(root, "blind-run");
  const tasksRoot = path.join(appData, "lightweight", "tasks");
  // The second author is in the Workflow location on purpose (both locations end to end); this run allows that dispatch.
  await harness.initRun(runDir, { relayRuntime: runtime, relayOrigin: relay.origin, relayModel: BLIND_MODEL, tasksRoot, transcriptRoots: [claude], rotation: 1, canaryRecord,
    allowWorkflowDispatch: true });

  // Coordinator 1: both requests are queued; it may dispatch one, then must rotate.
  await harness.beginEpoch(runDir, { label: "coordinator-1" });
  const queued = (await harness.intake(runDir, { epoch: 1 })).queued as { label: string; identityKey: string }[];
  assert.deepEqual(queued.map(item => item.label), ["req-0001", "req-0002"]);
  for (const item of queued) assert.match(item.identityKey, /^lw-[0-9a-f-]{36}:call-[0-9a-f-]{36}:[0-9a-f]{64}$/, "identity = taskId + callId + prompt sha256");
  const answers: Record<string, string> = {
    "req-0001": "Reference intake of the constructed source.\n\nThe note gives $m\\ddot x + \\gamma \\dot x + k x = 0$ and $Q = \\sqrt{mk}/\\gamma$.\nRésumé: 阻尼振子。\n",
    "req-0002": "Second constructed answer, kept verbatim.\r\n  trailing spaces  \n",
  };
  const first = await harness.claim(runDir, { epoch: 1, req: "req-0001" });
  await assert.rejects(harness.claim(runDir, { epoch: 1, req: "req-0002" }), { code: "ROTATION_DUE" });
  await writeTranscript({ subagents: path.join(claude, "session-1", "subagents"), firstUser: first.spawn.prompt,
    tools: await readAllParts(path.join(runDir, "packets", "req-0001")), finalText: answers["req-0001"] });
  const published1 = await harness.publish(runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([published1.published, published1.liveRelayChecked], [true, true]);

  // Coordinator 2: a new session with nothing but the files.
  await harness.beginEpoch(runDir, { label: "coordinator-2" });
  await assert.rejects(harness.publish(runDir, { epoch: 1, req: "req-0002" }), { code: "EPOCH_STALE" });
  const plan = await harness.next(runDir);
  assert.ok(plan.actions.some((action: { action: string; req?: string }) => action.action === "claim" && action.req === "req-0002"), JSON.stringify(plan));
  const second = await harness.claim(runDir, { epoch: 2, req: "req-0002" });
  await writeTranscript({ subagents: path.join(claude, "session-2", "subagents"), location: "workflow", runId: "wf_roundtrip", firstUser: second.spawn.prompt,
    tools: await readAllParts(path.join(runDir, "packets", "req-0002")), finalText: answers["req-0002"] });
  await harness.publish(runDir, { epoch: 2, req: "req-0002" });
  for (const taskId of taskIds) await service.idle(taskId);

  for (const label of ["req-0001", "req-0002"]) {
    const audited = await harness.audit(runDir, { epoch: 2, req: label });
    assert.equal(audited.verdict.clean, true, `${label}: ${JSON.stringify(audited.findings)}`);
    const identity = JSON.parse(await fs.readFile(path.join(runDir, "state", label, "identity.json"), "utf8"));
    const call = path.join(tasksRoot, identity.engine.taskId, "calls", identity.engine.callId);
    const packetRequest = await fs.readFile(path.join(runDir, "packets", label, "request.txt"));
    const relayRecord = JSON.parse(await fs.readFile(path.join(runtime, "done", identity.relay.requestName), "utf8"));
    assert.deepEqual(await fs.readFile(path.join(call, "request.md")), packetRequest, "request.md = packet request.txt");
    assert.deepEqual(Buffer.from(relayRecord.request.messages[0].content, "utf8"), packetRequest, "the relay's record = packet request.txt");
    const expected = Buffer.from(answers[label], "utf8");
    assert.deepEqual(await fs.readFile(path.join(call, "answer.txt")), expected, "the engine saved the final message byte for byte");
    assert.deepEqual(await fs.readFile(path.join(runtime, "done", `resp-${identity.relay.id}.txt`)), expected);
    const meta = JSON.parse(await fs.readFile(path.join(call, "meta.json"), "utf8"));
    assert.deepEqual([meta.model.id, meta.channel, meta.status, meta.receipt.finishReason], [BLIND_MODEL, "api", "received", "stop"]);
    assert.equal(relayRecord.requestedModel, BLIND_MODEL, "the model identity on the wire is the blind-relay id");
    assert.equal(await fs.stat(path.join(tasksRoot, identity.engine.taskId, "stages", "01-reference_intake", "delivery.json")).then(() => true, () => false), true,
      "stage 01 was delivered");
  }
  const final = await harness.auditFinal(runDir, { write: false });
  assert.equal(final.passed, true, JSON.stringify(final, null, 1).slice(0, 3000));
  assert.deepEqual([final.relay.pending, final.relay.idle], [[], true], "nothing is left waiting at the relay");
  assert.deepEqual([final.engineCalls.relayModelCalls, final.engineCalls.unmatched, final.engineCalls.matched], [2, [], true], "every engine call has its request");
  assert.equal(final.epochs.length, 2);
  const loaded = await harness.loadRun(runDir);
  assert.deepEqual(loaded.chain.filter((record: { kind: string; to?: string }) => record.kind === "transition" && record.to === "dispatched").map((record: { req: string }) => record.req),
    ["req-0001", "req-0002"], "each request dispatched once, none missed");
});
