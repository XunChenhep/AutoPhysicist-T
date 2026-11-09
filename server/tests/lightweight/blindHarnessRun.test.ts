// A blind run as a whole (implementation plan M8 acceptance "no double and no missed dispatch"; charter §12 "every
// actual model request gets a new author instance"; blind-procedure.md sections 2, 4 and 6; M8 review, second
// batch): audit-final of a live run passes only with the relay reachable and idle and with every engine call of the
// relay model bound to one request; a request that left the relay before its intake is chained and fails it; the
// commands of one run never interleave (the run lock), a lock left by a killed command is broken only with a reason
// in the chain, and an interrupted redispatch completes. The real relay and the real engine run on 127.0.0.1 (ports
// from port 0); authors are scripted transcripts; no model is called.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import {
  BLIND_CLI, BLIND_MODEL, chainLength, cleanAuthor, dropLastChainRecord, constructedTaskInput, loadBlind, offlineRun, oneClaimed, readAllParts, relayService, startRelay, waitForInbox, writeTranscript,
} from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const { run: harness } = await loadBlind();
const relayStatus = async (origin: string) => (await fetch(`${origin}/__status`)).json() as Promise<{ pending: string[]; orphaned: string[] }>;

test("M8 audit-final of a live run: a request still waiting at the relay, an engine call no request is bound to (its wait ended before any intake), and an unreachable relay each fail it", { timeout: 120_000 }, async t => {
  const root = await tempDirectory(t);
  const runtime = path.join(root, "relay-runtime");
  const relay = await startRelay(runtime);
  t.after(() => relay.stop());
  const appData = path.join(root, "app-data");
  const service = relayService(appData, relay.origin);
  await service.start();
  t.after(async () => { await service.idle().catch(() => undefined); service.dispose(); });
  const newTask = async (title: string) => {
    const created = await service.create(constructedTaskInput(title));
    assert.ok(created.ok, JSON.stringify(created));
    const taskId = (created.value as { task: { taskId: string } }).task.taskId;
    assert.ok((await service.advance(taskId, {})).ok);
    return taskId;
  };
  const first = await newTask("Live audit A");
  await waitForInbox(runtime, 1);
  const claude = path.join(root, "claude-projects");
  const runDir = path.join(root, "blind-run");
  await harness.initRun(runDir, { relayRuntime: runtime, relayOrigin: relay.origin, relayModel: BLIND_MODEL, tasksRoot: path.join(appData, "lightweight", "tasks"), transcriptRoots: [claude], rotation: 5 });
  await harness.beginEpoch(runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(runDir, { epoch: 1 })).queued.length, 1);
  const { spawn: dispatched } = await harness.claim(runDir, { epoch: 1, req: "req-0001" });
  await writeTranscript({ subagents: path.join(claude, "session-1", "subagents"), firstUser: dispatched.prompt, tools: await readAllParts(path.join(runDir, "packets", "req-0001")), finalText: "Answer A.\n" });
  await harness.publish(runDir, { epoch: 1, req: "req-0001" });
  await service.idle(first);
  await harness.audit(runDir, { epoch: 1, req: "req-0001" });
  const clean = await harness.auditFinal(runDir, { write: false });
  assert.equal(clean.passed, true, JSON.stringify(clean.perRequest[0]?.findings));
  assert.deepEqual([clean.relay.idle, clean.engineCalls.relayModelCalls, clean.engineCalls.matched], [true, 1, true]);

  // A second engine request reaches the relay and is not taken in: waiting at the relay, and its call has no request.
  const second = await newTask("Live audit B");
  await waitForInbox(runtime, 1);
  const waiting = await harness.auditFinal(runDir, { write: false });
  assert.deepEqual([waiting.passed, waiting.relay.idle, waiting.relay.pending.length], [false, false, 1]);
  assert.deepEqual(waiting.engineCalls.unmatched.map((call: { taskId: string }) => call.taskId), [second]);

  // Its wait ends (the task is stopped) before any intake: the relay is idle again, the engine call stays unbound.
  await service.stop(second);
  for (const deadline = Date.now() + 15_000; (await relayStatus(relay.origin)).pending.length;) {
    assert.ok(Date.now() < deadline, "the relay ends the stopped task's wait");
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.deepEqual((await harness.intake(runDir, { epoch: 1 })).queued, [], "nothing is left to take in");
  const missed = await harness.auditFinal(runDir, { write: false });
  assert.deepEqual([missed.passed, missed.relay.idle, missed.engineCalls.matched], [false, true, false]);
  assert.deepEqual(missed.engineCalls.unmatched.map((call: { taskId: string; requests: string[] }) => [call.taskId, call.requests]), [[second, []]]);

  await relay.stop();
  const down = await harness.auditFinal(runDir, { write: false });
  assert.deepEqual([down.passed, down.relay.live, down.relay.idle], [false, false, false]);
});

test("M8 intake: a request the relay lists but whose inbox file is gone (answered, timed out or aborted before its intake) is chained once as intake_skipped, and audit-final lists it and does not pass", async t => {
  const root = await tempDirectory(t);
  const runtime = path.join(root, "relay-runtime");
  await fs.mkdir(path.join(runtime, "inbox"), { recursive: true });
  const status = { mode: "human_in_the_loop", model: BLIND_MODEL, runtimeRoot: runtime, pending: ["req-1790000000009.json"], orphaned: [] as string[], served: 0, timeouts: {} };
  const server = http.createServer((_request, response) => { response.writeHead(200, { "Content-Type": "application/json" }); response.end(JSON.stringify(status)); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const runDir = path.join(root, "run");
  await harness.initRun(runDir, { relayRuntime: runtime, relayOrigin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, relayModel: BLIND_MODEL,
    transcriptRoots: [path.join(root, "claude")], rotation: 5 });
  await harness.beginEpoch(runDir, { label: "coordinator-1" });
  const before = (await harness.loadRun(runDir)).chain.length;
  const first = await harness.intake(runDir, { epoch: 1 });
  assert.deepEqual([first.queued, first.skipped.map((item: { requestName: string }) => item.requestName)], [[], ["req-1790000000009.json"]]);
  const loaded = await harness.loadRun(runDir);
  assert.deepEqual([loaded.chain.length, loaded.chain.at(-1).kind, loaded.skippedIntakes.length], [before + 1, "intake_skipped", 1]);
  const again = await harness.intake(runDir, { epoch: 1 });
  assert.deepEqual([again.skipped, again.skippedEarlier], [[], ["req-1790000000009.json"]], "chained once");
  assert.equal((await harness.loadRun(runDir)).chain.length, before + 1);
  status.pending = [];
  const final = await harness.auditFinal(runDir, { write: false });
  assert.deepEqual([final.relay.idle, final.intakeSkipped.map((item: { requestName: string }) => item.requestName), final.passed], [true, ["req-1790000000009.json"], false]);
});

test("M8 run lock: a command that changes the run is refused with RUN_LOCKED, writing nothing, while another holds the lock; commands started together (in one process or as two CLI processes) never race on the chain and all complete", async t => {
  await t.test("a held lock", async t => {
    const run = await offlineRun(t, ["One.\n", "Two.\n"]);
    await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
    await harness.intake(run.runDir, { epoch: 1 });
    const lock = path.join(run.runDir, "lock");
    await fs.writeFile(lock, JSON.stringify({ schemaVersion: "lightweight-blind-lock-v1", token: "held", pid: process.pid, command: "publish", acquiredAt: new Date().toISOString() }));
    const chain = await chainLength(run);
    await assert.rejects(harness.claim(run.runDir, { epoch: 1, req: "req-0001" }), (error: { code?: string; message: string }) => error.code === "RUN_LOCKED" && /publish, pid/.test(error.message));
    assert.equal(await fs.stat(path.join(run.runDir, "state", "req-0001", "dispatch.claim.json")).then(() => true, () => false), false, "no claim file");
    assert.equal(await chainLength(run), chain);
    await assert.rejects(harness.recordOperatorInput(run.runDir, { kind: "create", note: "x" }), { code: "RUN_LOCKED" });
    assert.equal((await harness.status(run.runDir)).requests.length, 2, "reading commands take no lock");
    await fs.rm(lock);
    assert.equal((await harness.claim(run.runDir, { epoch: 1, req: "req-0001" })).claimed, true);
    assert.equal(await fs.stat(lock).then(() => true, () => false), false, "the lock is released");
  });
  await t.test("publish and claim started together in one process (parallel tool calls)", async t => {
    for (let round = 0; round < 4; round += 1) {
      const run = await offlineRun(t, ["One.\n", "Two.\n"]);
      await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
      await harness.intake(run.runDir, { epoch: 1 });
      const one = await harness.claim(run.runDir, { epoch: 1, req: "req-0001" });
      await cleanAuthor(run, "req-0001", one.spawn.prompt, "Answer one.\n");
      const results = await Promise.allSettled([harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), harness.claim(run.runDir, { epoch: 1, req: "req-0002" })]);
      for (const result of results) if (result.status === "rejected") assert.equal((result.reason as { code?: string }).code, "RUN_LOCKED", String(result.reason));
      if (results[0].status === "rejected") {
        assert.equal(await fs.stat(path.join(run.runDir, "state", "req-0001", "publish.claim.json")).then(() => true, () => false), false, "the refused publish wrote nothing");
        assert.equal((await harness.publish(run.runDir, { epoch: 1, req: "req-0001" })).published, true);
      }
      if (results[1].status === "rejected") {
        assert.equal(await fs.stat(path.join(run.runDir, "state", "req-0002", "dispatch.claim.json")).then(() => true, () => false), false, "the refused claim wrote nothing");
        assert.equal((await harness.claim(run.runDir, { epoch: 1, req: "req-0002" })).claimed, true);
      }
      assert.deepEqual((await harness.status(run.runDir)).requests.map((request: { state: string }) => request.state), ["published", "dispatched"]);
    }
  });
  await t.test("two CLI processes claim at once", async t => {
    const run = await offlineRun(t, ["One.\n", "Two.\n"]);
    await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
    await harness.intake(run.runDir, { epoch: 1 });
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const cli = (req: string) => new Promise<{ code: number | null; stdout: string; stderr: string }>(resolve => {
      const child = spawn(process.execPath, [BLIND_CLI, "claim", "--run", run.runDir, "--epoch", "1", "--req", req], { env, windowsHide: true });
      let stdout = "", stderr = "";
      child.stdout.on("data", (bytes: Buffer) => { stdout += bytes.toString("utf8"); });
      child.stderr.on("data", (bytes: Buffer) => { stderr += bytes.toString("utf8"); });
      child.on("close", code => resolve({ code, stdout, stderr }));
    });
    const outcomes = await Promise.all([cli("req-0001"), cli("req-0002")]);
    for (const [index, outcome] of outcomes.entries()) {
      if (outcome.code === 0) continue;
      assert.equal(JSON.parse(outcome.stderr).code, "RUN_LOCKED", outcome.stderr);
      const retried = spawnSync(process.execPath, [BLIND_CLI, "claim", "--run", run.runDir, "--epoch", "1", "--req", `req-000${index + 1}`], { encoding: "utf8", env, windowsHide: true });
      assert.equal(retried.status, 0, retried.stderr);
    }
    const loaded = await harness.loadRun(run.runDir);
    assert.deepEqual(loaded.chain.filter((record: { to?: string }) => record.to === "dispatched").map((record: { req: string }) => record.req).sort(), ["req-0001", "req-0002"], "each dispatched once");
  });
});

test("M8 break-lock: a lock left by a killed command is removed only when its holder is not running, with a reason chained as a recovery; a running holder's lock is not broken", async t => {
  const run = await offlineRun(t, ["One.\n"]);
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  const breakLock = (await loadBlind()).run as unknown as { breakLock(dir: string, options: { reason: string }): Promise<{ broken: boolean; recorded: string[] }> };
  const lock = path.join(run.runDir, "lock");
  // A holder that is running: a child process that waits.
  const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { windowsHide: true, stdio: "ignore" });
  t.after(() => { if (holder.exitCode === null) holder.kill(); });
  await fs.writeFile(lock, JSON.stringify({ schemaVersion: "lightweight-blind-lock-v1", token: "t1", pid: holder.pid, command: "intake", acquiredAt: new Date().toISOString() }));
  await assert.rejects(breakLock.breakLock(run.runDir, { reason: "test" }), { code: "LOCK_HELD" });
  await assert.rejects(harness.intake(run.runDir, { epoch: 1 }), (error: { code?: string; details?: { holderRunning: boolean } }) => error.code === "RUN_LOCKED" && error.details?.holderRunning === true);
  holder.kill();
  await once(holder, "exit");
  await assert.rejects(harness.intake(run.runDir, { epoch: 1 }), (error: { code?: string; details?: { holderRunning: boolean } }) => error.code === "RUN_LOCKED" && error.details?.holderRunning === false);
  await assert.rejects(breakLock.breakLock(run.runDir, { reason: " " }), { code: "INVALID_OPTION" });
  const broken = await breakLock.breakLock(run.runDir, { reason: "the intake command was killed (its process no longer runs)" });
  assert.deepEqual([broken.broken, broken.recorded.length], [true, 1]);
  const loaded = await harness.loadRun(run.runDir);
  assert.deepEqual([loaded.recoveries.at(-1).action, loaded.recoveries.at(-1).reason], ["break_lock", "the intake command was killed (its process no longer runs)"]);
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 1, "the run continues");
  assert.equal((await harness.auditFinal(run.runDir, { write: false })).recoveries.some((item: { action: string }) => item.action === "break_lock"), true);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const cli = spawnSync(process.execPath, [BLIND_CLI, "break-lock", "--run", run.runDir, "--reason", "nothing to break"], { encoding: "utf8", env, windowsHide: true });
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual([JSON.parse(cli.stdout).broken, JSON.parse(cli.stdout).recorded], [false, []]);
});

test("M8 interrupted redispatch: a redispatch interrupted after its claim file completes when run again (its spawn prompt returned once, no third claim file)", async t => {
  const { run, prompt } = await oneClaimed(t);
  await harness.beginEpoch(run.runDir, { label: "coordinator-2", takeover: true, reason: "coordinator 1 was lost before spawning" });
  const first = await harness.redispatch(run.runDir, { epoch: 2, req: "req-0001", reason: "no author started" });
  await dropLastChainRecord(run.runDir);
  const completed = await harness.redispatch(run.runDir, { epoch: 2, req: "req-0001", reason: "another reason" });
  assert.deepEqual([completed.completedInterruptedRedispatch, completed.reason, completed.spawn.prompt], [true, "no author started", first.spawn.prompt]);
  assert.deepEqual((await fs.readdir(path.join(run.runDir, "state", "req-0001"))).filter(name => name.startsWith("dispatch.claim")).sort(), ["dispatch.claim-2.json", "dispatch.claim.json"]);
  assert.equal(completed.spawn.prompt, prompt);
  await cleanAuthor(run, "req-0001", prompt, "Answer.\n");
  await harness.publish(run.runDir, { epoch: 2, req: "req-0001" });
  await harness.audit(run.runDir, { epoch: 2, req: "req-0001" });
  assert.equal((await harness.auditFinal(run.runDir, { write: false })).passed, true);
});
