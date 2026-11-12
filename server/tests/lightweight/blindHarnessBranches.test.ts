// Branches of the blind harness that earlier tests left without a negative case (implementation plan M8 item 3 and its
// acceptance "no double and no missed dispatch"; blind-procedure.md sections 2, 4, 5 and 6; M8 review, fourth batch):
// the chain's end is anchored, so records removed from its end are CHAIN_TRUNCATED and record files the chain does not
// account for fail audit-final; in a live run next closes a request the relay no longer waits for instead of publishing
// or claiming it; an untruthful model identity, a prompt sha that differs, an engine call not found or ambiguous, a
// publication claim left without an answer (PUBLISH_CLAIMED, --reclaim), a publication completed after an interruption
// and an answer that changed are each shown; a claim left without its chain record by a lost chain race is completed
// once. Offline apart from a loopback /__status stub on a port from port 0: authors are scripted transcripts; no model
// is called.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import {
  BLIND_MODEL, cleanAuthor, dropLastChainRecord, loadBlind, offlineRun, oneClaimed, readAllParts, relayInbox, writeTranscript,
} from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const { run: harness } = await loadBlind();
const chainFiles = async (runDir: string) => (await fs.readdir(path.join(runDir, "chain"))).filter(name => !name.startsWith(".")).sort();
const outbox = async (relay: string) => (await fs.readdir(path.join(relay, "outbox")).catch(() => [] as string[])).filter(name => name.startsWith("resp-"));
const actions = (plan: { actions: { action: string; req?: string }[] }) => plan.actions.map(item => `${item.action}${item.req ? ` ${item.req}` : ""}`);

/** One request taken in, claimed, answered, published and audited; then two operator inputs. */
async function auditedRun(t: test.TestContext) {
  const { run, prompt } = await oneClaimed(t);
  await cleanAuthor(run, "req-0001", prompt, "Answer.\n");
  await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
  await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
  await harness.recordOperatorInput(run.runDir, { kind: "create", note: "task created" });
  await harness.recordOperatorInput(run.runDir, { kind: "auto_on", note: "auto mode on" });
  return run;
}

test("M8 chain anchors: a record removed from the end of the chain (for example the last operator input) is CHAIN_TRUNCATED and audit-final does not pass; records removed with their anchors leave record files the chain does not account for, which fail audit-final", async t => {
  await t.test("the last operator input removed", async t => {
    const run = await auditedRun(t);
    const clean = await harness.auditFinal(run.runDir, { write: false });
    assert.deepEqual([clean.passed, clean.operatorInputs.total, clean.chainHeads.anchored, clean.chainHeads.lastAnchored], [true, 2, clean.chainRecords, true]);
    const names = await chainFiles(run.runDir);
    await fs.rm(path.join(run.runDir, "chain", names.at(-1)!));
    await assert.rejects(harness.status(run.runDir), (error: { code?: string; message: string }) => error.code === "CHAIN_TRUNCATED" && error.message.includes(names.at(-1)!));
    const truncated = await harness.auditFinal(run.runDir, { write: false });
    assert.deepEqual([truncated.chainValid, truncated.passed], [false, false]);
    assert.match(truncated.chainError, /^CHAIN_TRUNCATED /);
    await assert.rejects(harness.recordOperatorInput(run.runDir, { kind: "other", note: "x" }), { code: "CHAIN_TRUNCATED" });
    assert.equal((await chainFiles(run.runDir)).length, names.length - 1, "nothing was appended");
  });
  await t.test("a whole request's records removed with their anchors", async t => {
    const run = await offlineRun(t, ["One.\n"]);
    await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
    const lifecycle = async (req: string) => {
      await harness.intake(run.runDir, { epoch: 1 });
      const { spawn } = await harness.claim(run.runDir, { epoch: 1, req });
      await cleanAuthor(run, req, spawn.prompt, `Answer ${req}.\n`);
      await harness.publish(run.runDir, { epoch: 1, req });
      await harness.audit(run.runDir, { epoch: 1, req });
    };
    await lifecycle("req-0001");
    await relayInbox(run.relay, ["Two.\n"], 1_790_000_000_002);
    await lifecycle("req-0002");
    assert.equal((await harness.auditFinal(run.runDir, { write: false })).passed, true);
    const loaded = await harness.loadRun(run.runDir);
    assert.deepEqual(loaded.chain.slice(-4).map((record: { req: string; to: string }) => `${record.req} ${record.to}`), ["req-0002 queued", "req-0002 dispatched", "req-0002 published", "req-0002 audited"]);
    // Its dispatched, published and audited records removed with their anchors: the request is incomplete.
    for (let index = 0; index < 3; index += 1) await dropLastChainRecord(run.runDir);
    const final = await harness.auditFinal(run.runDir, { write: false });
    assert.equal(final.chainValid, true, "the shortened chain is consistent with its anchors");
    assert.deepEqual([final.passed, final.incomplete.map((item: { label: string }) => item.label)], [false, ["req-0002"]]);
    // Its queued record removed too (the whole request): its state directory and packet are left without a chain record.
    await dropLastChainRecord(run.runDir);
    const gone = await harness.auditFinal(run.runDir, { write: false });
    assert.equal(gone.chainValid, true);
    assert.deepEqual([gone.passed, gone.unchainedRecords.requests, gone.unchainedRecords.packets, gone.requests], [false, ["req-0002"], ["req-0002"], 1]);
  });
  await t.test("an append interrupted between its record and its anchor is anchored by the next; an anchored last record that is unreadable is CHAIN_INVALID, an unanchored one CHAIN_TORN; a changed anchor is CHAIN_INVALID", async t => {
    const run = await auditedRun(t);
    const names = await chainFiles(run.runDir);
    await fs.rm(path.join(run.runDir, "heads", names.at(-1)!));
    const unanchored = await harness.auditFinal(run.runDir, { write: false });
    assert.deepEqual([unanchored.chainValid, unanchored.passed, unanchored.chainHeads.lastAnchored], [true, true, false]);
    await harness.recordOperatorInput(run.runDir, { kind: "other", note: "after an interrupted append" });
    assert.deepEqual((await fs.readdir(path.join(run.runDir, "heads"))).filter(name => !name.startsWith(".")).sort(), await chainFiles(run.runDir), "every record anchored again");
    const last = (await chainFiles(run.runDir)).at(-1)!;
    const bytes = await fs.readFile(path.join(run.runDir, "chain", last));
    await fs.writeFile(path.join(run.runDir, "chain", last), "");
    await assert.rejects(harness.status(run.runDir), (error: { code?: string; message: string }) => error.code === "CHAIN_INVALID" && /anchored/.test(error.message));
    await fs.rm(path.join(run.runDir, "heads", last));
    await assert.rejects(harness.status(run.runDir), { code: "CHAIN_TORN" });
    await fs.writeFile(path.join(run.runDir, "chain", last), bytes);
    const head = path.join(run.runDir, "heads", "000001.json");
    const value = JSON.parse(await fs.readFile(head, "utf8"));
    await fs.writeFile(head, JSON.stringify({ ...value, sha256: "0".repeat(64) }));
    await assert.rejects(harness.status(run.runDir), { code: "CHAIN_INVALID" });
  });
});

/** A loopback stand-in for the relay's /__status (pending names, reachable or not) over a runtime directory. */
async function statusStub(t: test.TestContext, runtime: string, pending: string[]) {
  const state = { pending: [...pending], orphaned: [] as string[], down: false };
  const server = http.createServer((_request, response) => {
    if (state.down) { response.writeHead(503); response.end("unavailable"); return; }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ mode: "human_in_the_loop", model: BLIND_MODEL, runtimeRoot: runtime, pending: state.pending, orphaned: state.orphaned, served: 0, timeouts: {} }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  return { state, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

async function liveRun(t: test.TestContext, requests: string[]) {
  const root = await tempDirectory(t);
  const runtime = path.join(root, "relay-runtime");
  const names = await relayInbox(runtime, requests);
  const stub = await statusStub(t, runtime, names);
  const claude = path.join(root, "claude-projects");
  const runDir = path.join(root, "run");
  await harness.initRun(runDir, { relayRuntime: runtime, relayOrigin: stub.origin, relayModel: BLIND_MODEL, transcriptRoots: [claude], rotation: 5, redispatchGraceMs: 0 });
  await harness.beginEpoch(runDir, { label: "coordinator-1" });
  await harness.intake(runDir, { epoch: 1 });
  const author = async (req: string, prompt: string, answer: string) => writeTranscript({ subagents: path.join(claude, "session-1", "subagents"), firstUser: prompt,
    tools: await readAllParts(path.join(runDir, "packets", req)), finalText: answer });
  return { runDir, runtime, names, stub, author };
}

test("M8 next in a live run: a request the relay no longer waits for is closed, not published (publish is REQUEST_NOT_LIVE and writes nothing to the outbox) and not claimed; an unreachable relay is check_relay; a publication interrupted after the relay got its answer is completed", async t => {
  await t.test("the relay's wait ends", async t => {
    const live = await liveRun(t, ["One.\n", "Two.\n"]);
    const { spawn } = await harness.claim(live.runDir, { epoch: 1, req: "req-0001" });
    await live.author("req-0001", spawn.prompt, "Answer one.\n");
    assert.deepEqual(actions(await harness.next(live.runDir)), ["publish req-0001", "claim req-0002"]);
    live.stub.state.pending = [live.names[1]];
    const plan = await harness.next(live.runDir);
    assert.deepEqual(actions(plan), ["close req-0001", "claim req-0002"]);
    assert.match(plan.actions[0].why, /no longer waits/);
    await assert.rejects(harness.publish(live.runDir, { epoch: 1, req: "req-0001" }), { code: "REQUEST_NOT_LIVE" });
    assert.deepEqual(await outbox(live.runtime), [], "nothing was published");
    assert.equal(await fs.stat(path.join(live.runDir, "state", "req-0001", "publish.claim.json")).then(() => true, () => false), false, "no publication claim");
    live.stub.state.pending = [];
    assert.deepEqual(actions(await harness.next(live.runDir)), ["close req-0001", "close req-0002"], "no author for a request no one waits for");
    live.stub.state.down = true;
    const down = await harness.next(live.runDir);
    assert.deepEqual([down.actions[0].action, down.relay.live], ["check_relay", false]);
  });
  await t.test("a publication interrupted after its hard link and before its receipt completes, as a completion after an interruption", async t => {
    const live = await liveRun(t, ["One.\n"]);
    const { spawn } = await harness.claim(live.runDir, { epoch: 1, req: "req-0001" });
    await live.author("req-0001", spawn.prompt, "Answer one.\n");
    const first = await harness.publish(live.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(first.liveRelayChecked, true);
    await fs.rm(path.join(live.runDir, "state", "req-0001", "publish.receipt.json"));
    await dropLastChainRecord(live.runDir);
    live.stub.state.pending = []; // the relay served the answer
    assert.deepEqual(actions(await harness.next(live.runDir)), ["publish req-0001"]);
    const completed = await harness.publish(live.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(completed.published, true);
    const receipt = JSON.parse(await fs.readFile(path.join(live.runDir, "state", "req-0001", "publish.receipt.json"), "utf8"));
    assert.deepEqual([receipt.completedAfterInterruption, (await outbox(live.runtime)).length], [true, 1]);
  });
});

test("M8 negative branches: an untruthful model identity in the relay record, a prompt sha that differs from the engine's request.md, an engine call not found or ambiguous", async t => {
  await t.test("the relay record names another model", async t => {
    const run = await offlineRun(t, ["A request.\n"]);
    const inbox = path.join(run.relay, "inbox");
    const [name] = await fs.readdir(inbox);
    const record = JSON.parse(await fs.readFile(path.join(inbox, name), "utf8"));
    await fs.writeFile(path.join(inbox, name), JSON.stringify({ ...record, relayModel: "codex-live" }));
    await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
    await harness.intake(run.runDir, { epoch: 1 });
    const { spawn } = await harness.claim(run.runDir, { epoch: 1, req: "req-0001" });
    await cleanAuthor(run, "req-0001", spawn.prompt, "Answer.\n");
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audited.verdict.modelIdentityTruthful, audited.modelIdentity.recordsTruthful, audited.findingCodes], [false, false, ["model_identity"]]);
    const final = await harness.auditFinal(run.runDir, { write: false });
    assert.deepEqual([final.modelIdentityTruthful, final.passed], [false, false]);
  });
  const engineCall = async (tasks: string, bytes: string) => {
    const call = path.join(tasks, `lw-${randomUUID()}`, "calls", `call-${randomUUID()}`);
    await fs.mkdir(call, { recursive: true });
    await fs.writeFile(path.join(call, "request.md"), bytes);
    await fs.writeFile(path.join(call, "meta.json"), JSON.stringify({ status: "sent", channel: "api", stageId: "reference_intake", model: { id: BLIND_MODEL } }));
    return call;
  };
  await t.test("the engine's request.md changed after intake", async t => {
    const tasks = await tempDirectory(t);
    const request = "A request.\n";
    const call = await engineCall(tasks, request);
    const { run, prompt } = await oneClaimed(t, request, { tasksRoot: tasks });
    await cleanAuthor(run, "req-0001", prompt, "Answer.\n");
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    await fs.writeFile(path.join(call, "answer.txt"), "Answer.\n");
    assert.equal((await harness.auditRequest(run.runDir, "req-0001")).verdict.promptShaConsistent, true);
    await fs.writeFile(path.join(call, "request.md"), "A request, changed.\n");
    const audited = await harness.auditRequest(run.runDir, "req-0001");
    assert.deepEqual([audited.verdict.promptShaConsistent, audited.findingCodes.includes("prompt_sha_inconsistent"), audited.verdict.clean], [false, true, false]);
  });
  await t.test("no engine call, or two, with the request's bytes", async t => {
    for (const [calls, code] of [[["Other bytes.\n"], "ENGINE_CALL_NOT_FOUND"], [["A request.\n", "A request.\n"], "ENGINE_CALL_AMBIGUOUS"]] as const) {
      const tasks = await tempDirectory(t);
      for (const bytes of calls) await engineCall(tasks, bytes);
      const run = await offlineRun(t, ["A request.\n"], { tasksRoot: tasks });
      await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
      await assert.rejects(harness.intake(run.runDir, { epoch: 1 }), { code });
      assert.deepEqual([(await harness.status(run.runDir)).requests, await fs.readdir(path.join(run.runDir, "state"))], [[], []], "nothing queued");
    }
  });
});

test("M8 publication recovery: a publication claim left without an answer is PUBLISH_CLAIMED until --reclaim (chained with its reason); an answer that changed since an interrupted publication is ANSWER_CHANGED", async t => {
  await t.test("PUBLISH_CLAIMED and --reclaim", async t => {
    const { run, prompt } = await oneClaimed(t);
    await cleanAuthor(run, "req-0001", prompt, "Answer.\n");
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    // Interrupted after its publication claim and before the hard link: no answer at the relay, no receipt, no chain record.
    for (const name of await outbox(run.relay)) await fs.rm(path.join(run.relay, "outbox", name));
    await fs.rm(path.join(run.runDir, "state", "req-0001", "publish.receipt.json"));
    await dropLastChainRecord(run.runDir);
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "PUBLISH_CLAIMED" });
    assert.deepEqual(await outbox(run.relay), [], "nothing published without a reason");
    const reclaimed = await harness.publish(run.runDir, { epoch: 1, req: "req-0001", reclaimReason: "the first publication was killed before its hard link; the relay has no answer" });
    assert.equal(reclaimed.published, true);
    assert.equal((await outbox(run.relay)).length, 1);
    const loaded = await harness.loadRun(run.runDir);
    assert.deepEqual(loaded.recoveries.map((item: { action: string; reason: string }) => [item.action, item.reason]),
      [["publish_reclaim", "the first publication was killed before its hard link; the relay has no answer"]]);
    assert.ok(await fs.stat(path.join(run.runDir, "state", "req-0001", "publish.reclaim-1.json")));
  });
  await t.test("ANSWER_CHANGED", async t => {
    const { run, prompt } = await oneClaimed(t);
    const file = await cleanAuthor(run, "req-0001", prompt, "Answer.\n");
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    await dropLastChainRecord(run.runDir);
    await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("\"Answer.\\n\"", "\"Another answer.\\n\""));
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "ANSWER_CHANGED" });
    assert.equal((await outbox(run.relay)).length, 1, "never a second answer");
  });
});

test("M8 lost chain race: a claim whose chain record was not written (another command appended first) is completed once when run again after that command's record, so the request is neither dispatched twice nor missed", async t => {
  const run = await offlineRun(t, ["One.\n", "Two.\n"]);
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  await harness.intake(run.runDir, { epoch: 1 });
  await harness.claim(run.runDir, { epoch: 1, req: "req-0001" });
  const lost = await harness.claim(run.runDir, { epoch: 1, req: "req-0002" });
  await dropLastChainRecord(run.runDir); // req-0002's claim file is left without its chain record
  await harness.recordOperatorInput(run.runDir, { kind: "other", note: "the command that won the race" });
  assert.equal((await harness.status(run.runDir)).requests[1].state, "queued");
  assert.ok(actions(await harness.next(run.runDir)).includes("claim req-0002"), "not missed");
  const completed = await harness.claim(run.runDir, { epoch: 1, req: "req-0002" });
  assert.deepEqual([completed.claimed, completed.completedInterruptedClaim, completed.spawn.prompt], [true, true, lost.spawn.prompt]);
  const again = await harness.claim(run.runDir, { epoch: 1, req: "req-0002" });
  assert.deepEqual([again.claimed, again.alreadyClaimed], [false, true]);
  const loaded = await harness.loadRun(run.runDir);
  assert.deepEqual(loaded.chain.filter((record: { to?: string }) => record.to === "dispatched").map((record: { req: string }) => record.req), ["req-0001", "req-0002"], "each dispatched once");
  assert.equal(loaded.heads.lastAnchored, true);
});
