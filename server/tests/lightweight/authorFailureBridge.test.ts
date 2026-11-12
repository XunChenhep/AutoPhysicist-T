// Neutral producer -> real owned loopback relay -> production transport/channel -> engine.
// No model, Native, DeepSeek, research computation, manual Continue or scientific repair.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import fsSync from "node:fs";
import net from "node:net";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { NO_DECLARED_PRICES, readUsage } from "../../src/lightweight/budget.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { ModelChannel, type CallTimer } from "../../src/lightweight/service/handoff.js";
import { readRescueAttempts } from "../../src/lightweight/technicalRescueRecords.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import type { ModelConfig } from "../../src/types.js";
import { beforeRemoval, callIdsOnDisk, copyTask, exists, isPause, newTask, readBytes, readDelivery, readJson, readMeta, readState, restart, tempDirectory } from "./helpers/taskFixture.js";
import { waitFor } from "./helpers/scriptedProvider.js";

const protocol = await import(new URL("../../../tools/lightweight/blind/relayFailure.mjs", import.meta.url).href);
const projectRoot = fileURLToPath(new URL("../../../", import.meta.url));
const MODEL = "cooperative-fixture-live";
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const jsonBytes = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const ORIGINAL = "# Neutral result\nNo scientific claim is made.\r\nOriginal trailing spaces.  \n";

async function actualRelay(t: TestContext) {
  const runtime = await tempDirectory(t), reservation = net.createServer();
  reservation.listen(0, "127.0.0.1"); await once(reservation, "listening");
  const port = (reservation.address() as net.AddressInfo).port;
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (/^(AP_|LW_|NODE_TEST_CONTEXT|OPENAI_|DEEPSEEK_|ANTHROPIC_)/i.test(name) || /API_KEY|SECRET|PASSWORD|TOKEN/i.test(name)) delete env[name];
  const child = spawn(process.execPath, ["tools/live-api-relay.mjs", `--runtime=${runtime}`, `--port=${port}`, "--poll-ms=10", `--model=${MODEL}`],
    { cwd: projectRoot, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; child.stdout.on("data", bytes => { log += bytes; }); child.stderr.on("data", bytes => { log += bytes; });
  const closed = once(child, "close"), origin = `http://127.0.0.1:${port}`;
  beforeRemoval(runtime, async () => { if (child.exitCode === null) child.kill(); await closed; });
  await waitFor(async () => {
    if (child.exitCode !== null) assert.fail(`Neutral relay exited: ${log}`);
    return fetch(`${origin}/__status`, { signal: AbortSignal.timeout(1000) }).then(response => response.ok, () => false);
  }, 15_000);
  return { runtime, origin, log: () => log };
}

async function fixture(t: TestContext, setup: { diagnostic?: boolean; callTimeoutMs?: number; requestLimit?: number; clock?: () => Date } = {}) {
  const relay = await actualRelay(t), { tasksRoot, root } = await newTask(t, { technicalRescue: true, modelId: MODEL });
  const receiverRoot = await tempDirectory(t);
  for (const directory of ["receiver", "packets"]) await fs.mkdir(path.join(receiverRoot, directory));
  const model: ModelConfig = { id: MODEL, label: "Synthetic cooperative worker", provider: "openai-compatible", model: MODEL, baseUrl: `${relay.origin}/v1` };
  let posts = 0;
  const channel = new ModelChannel({ models: [model], callTimeoutMs: setup.callTimeoutMs ?? 20_000, fetch: (async (...args: Parameters<typeof fetch>) => {
    if (String(args[0]).endsWith("/chat/completions")) posts++;
    return fetch(...args);
  }) as typeof fetch });
  const engine = await LightweightEngine.open(root, { provider: channel.providerFor(root, MODEL), modelId: MODEL, clock: setup.clock,
    runtime: { technicalRetryDelaysMs: [0, 0, 0] } });
  if (setup.requestLimit !== undefined) { await engine.setRequestLimit(setup.requestLimit); await engine.setRunConfig({ writingReserveRequests: 0 }); }
  const advancing = engine.advance();
  beforeRemoval(root, async () => { await engine.stop(); await advancing; });
  const seen = new Set<string>();
  async function receive(number: number) {
    let received: { requestName: string; relayBytes: Buffer; wire: { id: string; request: { messages: { content: string }[] } } } | undefined;
    await waitFor(async () => {
      const requestName = (await fs.readdir(path.join(relay.runtime, "inbox"))).find(name => /^req-\d+\.json$/.test(name) && !seen.has(name));
      if (!requestName) return false;
      // The relay's filename can be listed before the complete JSON is written.
      const relayBytes = await fs.readFile(path.join(relay.runtime, "inbox", requestName)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (relayBytes?.at(-1) !== 10) return false;
      try { received = { requestName, relayBytes, wire: JSON.parse(relayBytes.toString("utf8")) }; }
      catch (error) { if (error instanceof SyntaxError) return false; throw error; }
      return true;
    }, 15_000);
    assert.ok(received);
    const { requestName, relayBytes, wire } = received;
    seen.add(requestName);
    const state = await readState(root), callId = state.openCall!.callId, meta = await readMeta(root, callId);
    assert.equal(meta.status, "sent"); assert.equal(meta.technicalRescue, undefined);
    const request = Buffer.from(wire.request.messages[0].content, "utf8");
    assert.deepEqual(await readBytes(root, `calls/${callId}/request.md`), request);
    const label = "p" + String(number).padStart(4, "0"), packetDir = path.join(receiverRoot, "packets", label);
    await fs.mkdir(packetDir);
    const parts: { file: string; bytes: number; sha256: string }[] = [];
    let part = "";
    const savePart = async () => {
      const file = "part-" + String(parts.length + 1).padStart(3, "0") + ".txt";
      await fs.writeFile(path.join(packetDir, file), part, { flag: "wx" });
      parts.push({ file, bytes: Buffer.byteLength(part), sha256: sha(part) }); part = "";
    };
    for (const char of request.toString("utf8")) {
      if (Buffer.byteLength(part + char) > 12_000) await savePart();
      part += char;
    }
    if (part) await savePart();
    const packet = { label, model: MODEL, taskId: path.basename(root), taskRoot: root, callId, stageId: meta.stageId,
      requestBytes: request.length, requestSha256: sha(request), relayRuntime: relay.runtime, relayFile: requestName, relayId: String(wire.id),
      relaySha256: sha(relayBytes), packet: packetDir, answerFile: path.join(packetDir, "answer.raw.txt"), ackFile: path.join(packetDir, "read-ack.json"),
      parts };
    for (const [name, bytes] of [["request.md", request], ["packet.json", jsonBytes(packet)]] as const)
      await fs.writeFile(path.join(packetDir, name), bytes, { flag: "wx" });
    const agentId = "/root/synthetic_worker_" + number;
    const dispatch = { label, taskId: packet.taskId, callId, requestSha256: packet.requestSha256, agentId, forkTurns: "none",
      responseContract: protocol.COOPERATIVE_RESPONSE_CONTRACT, sharedTerminalGate: "publish.claim.json",
      ...(setup.diagnostic ? { terminalDiagnosticContract: "terminal_incomplete_packet_no_answer_v1" } : {}) };
    await fs.writeFile(path.join(receiverRoot, "receiver", label + ".dispatch.json"), jsonBytes(dispatch), { flag: "wx" });
    const options = { receiverRoot, label, tasksRoot, relayRuntime: relay.runtime, modelId: MODEL };
    const diagnose = async () => {
      const ack = { requestSha256: packet.requestSha256, requestBytes: packet.requestBytes, partsRead: [],
        joinedBytesVerified: false, joinedHashVerified: false };
      const ackBytes = jsonBytes(ack);
      await fs.writeFile(packet.ackFile, ackBytes, { flag: "wx" });
      const completion = { schemaVersion: "cooperative-author-terminal-diagnostic-v1", outcome: "no_deliverable_answer",
        taskId: packet.taskId, callId, stageId: packet.stageId, requestSha256: packet.requestSha256, acknowledgementSha256: sha(ackBytes) };
      return { agents: [{ agent_name: agentId, agent_status: { completed: JSON.stringify(completion) } }] };
    };
    const fail = async () => {
      // A scripted trusted terminal event is injected at the actual producer boundary.
      // It deliberately does not claim that upstream reasoning/tools/cost were zero.
      const event = setup.diagnostic ? await diagnose() : { agents: [{ agent_name: agentId, agent_status: { errored: protocol.COOPERATIVE_CAPACITY_MESSAGE } }] };
      const eventBytes = jsonBytes(event);
      await fs.writeFile(path.join(receiverRoot, "receiver", label + ".failure-event.json"), eventBytes, { flag: "wx" });
      const notified = protocol.publishCooperativeAuthorFailure(options);
      assert.equal(notified.notified, true); assert.equal(notified.alreadyNotified, false);
      assert.deepEqual(await fs.readFile(path.join(packetDir, "failure.event.json")), Buffer.from(eventBytes));
      return notified;
    };
    const answer = async () => {
      await fs.writeFile(packet.answerFile, ORIGINAL, { flag: "wx" });
      await fs.writeFile(packet.ackFile, jsonBytes({ requestSha256: packet.requestSha256, requestBytes: packet.requestBytes,
        partsRead: packet.parts.map(p => p.file), joinedBytesVerified: true, joinedHashVerified: true }), { flag: "wx" });
      const permit = protocol.claimCooperativeAuthorAnswer(options);
      assert.equal(permit.publicationAuthorized, true); assert.equal(permit.answerSha256, sha(ORIGINAL));
      const staging = permit.responsePath + ".stage-" + permit.claimToken;
      await fs.copyFile(packet.answerFile, staging, 1); await fs.link(staging, permit.responsePath); await fs.unlink(staging);
      return permit;
    };
    return { ...packet, options, fail, answer, diagnose, agentId, eventFile: path.join(receiverRoot, "receiver", label + ".failure-event.json") };
  }
  return { root, relay, receiverRoot, engine, channel, advancing, receive, posts: () => posts };
}

test("normal cooperative answer uses one shared terminal gate, no rescue and identical original bytes", { timeout: 30_000 }, async t => {
  const f = await fixture(t), packet = await f.receive(1);
  await packet.answer(); const done = await f.advancing;
  assert.equal(done.view.machine.kind, "waiting_user"); assert.equal(f.posts(), 1);
  assert.deepEqual(await readBytes(f.root, `calls/${packet.callId}/answer.txt`), Buffer.from(ORIGINAL));
  assert.deepEqual((await readState(f.root)).position.delivered, ["reference_intake"]);
  assert.equal((await readRescueAttempts(new FileRunStore(f.root))).length, 0);
});

test("Pause preserves a sent cooperative answer through the real relay without delivery or another dispatch", { timeout: 30_000 }, async t => {
  const f = await fixture(t), packet = await f.receive(1);
  await f.engine.pause();
  await packet.answer(); const done = await f.advancing;
  assert.deepEqual(done.view.machine, { kind: "waiting_user", reason: "user_paused" });
  assert.equal(f.posts(), 1); assert.equal((await readMeta(f.root, packet.callId)).status, "received");
  assert.deepEqual(await readBytes(f.root, `calls/${packet.callId}/answer.txt`), Buffer.from(ORIGINAL));
  assert.deepEqual((await readState(f.root)).position.delivered, []);
  assert.equal((await readRescueAttempts(new FileRunStore(f.root))).length, 0);
  assert.equal(f.channel.isRunning(f.root, packet.callId), false);
});

test("Pause records a sent cooperative capacity failure through the real relay without reserving or dispatching recovery", { timeout: 30_000 }, async t => {
  const f = await fixture(t), packet = await f.receive(1);
  await f.engine.pause();
  await packet.fail(); const done = await f.advancing;
  assert.deepEqual(done.view.machine, { kind: "waiting_user", reason: "user_paused" });
  assert.equal(f.posts(), 1); assert.equal((await callIdsOnDisk(f.root)).length, 1);
  const meta = await readMeta(f.root, packet.callId);
  assert.equal(meta.status, "no_response_confirmed"); assert.equal(meta.confirmedFailure?.kind, "author_no_answer"); assert.ok(meta.endedAt);
  assert.equal(await exists(f.root, `calls/${packet.callId}/answer.txt`), false);
  assert.deepEqual((await readState(f.root)).position.delivered, []);
  assert.equal((await readRescueAttempts(new FileRunStore(f.root))).length, 0);
  assert.equal((await readUsage(new FileRunStore(f.root), NO_DECLARED_PRICES)).calls.sent, 1);
  assert.equal(f.channel.isRunning(f.root, packet.callId), false);
});

test("terminal capacity event traverses producer/real relay/channel and automatically retries ordinary science without Continue", { timeout: 40_000 }, async t => {
  const f = await fixture(t), failed = await f.receive(1);
  const notification = await failed.fail();
  const replacement = await f.receive(2); assert.notEqual(replacement.callId, failed.callId);
  const old = await readMeta(f.root, failed.callId);
  assert.equal(old.status, "no_response_confirmed"); assert.equal(old.confirmedFailure?.kind, "author_no_answer");
  assert.ok(old.endedAt); assert.equal(await exists(f.root, `calls/${failed.callId}/answer.txt`), false);
  const oldTimer = await readJson<CallTimer>(f.root, `service/timers/${failed.callId}.json`);
  assert.equal(oldTimer.ended, "failed"); assert.ok(oldTimer.endedAt);
  const second = await readMeta(f.root, replacement.callId);
  assert.equal(second.technicalRescue, undefined); assert.equal(second.plan?.resendOf?.reason, "technical_retry");
  await replacement.answer(); const done = await f.advancing;
  assert.equal(done.view.machine.kind, "waiting_user"); assert.equal(f.posts(), 2);
  const state = await readState(f.root); assert.deepEqual(state.position.delivered, ["reference_intake"]); assert.equal(state.openCall, null);
  const delivery = await readDelivery(f.root, "reference_intake"); assert.equal(delivery.incomplete, false);
  assert.deepEqual(await readBytes(f.root, `calls/${replacement.callId}/answer.txt`), Buffer.from(ORIGINAL));
  const attempts = await readRescueAttempts(new FileRunStore(f.root)); assert.equal(attempts.length, 1); assert.ok(attempts[0].endedAt);
  const usage = await readUsage(new FileRunStore(f.root), NO_DECLARED_PRICES);
  assert.equal(usage.calls.sent, 2, "original failed and replacement API attempts both consume budget");
  assert.equal(usage.tokens.callsWithoutUsage, 2, "no fabricated zero-token capacity inference");
  assert.equal(f.channel.isRunning(f.root, failed.callId), false); assert.equal(f.channel.isRunning(f.root, replacement.callId), false);
  assert.equal(notification.evidence.callId, failed.callId);
});

test("repeated terminal capacity events consume the shared three recovery slots and settle without a fifth dispatch", { timeout: 40_000 }, async t => {
  const f = await fixture(t);
  for (let n = 1; n <= 4; n++) { const packet = await f.receive(n); await packet.fail(); }
  const done = await f.advancing;
  assert.ok(isPause(done.view, "provider_unavailable")); assert.equal(f.posts(), 4);
  const calls = await callIdsOnDisk(f.root); assert.equal(calls.length, 4);
  for (const callId of calls) { const meta = await readMeta(f.root, callId); assert.equal(meta.status, "no_response_confirmed"); assert.equal(meta.confirmedFailure?.kind, "author_no_answer"); assert.equal(meta.technicalRescue, undefined); }
  const attempts = await readRescueAttempts(new FileRunStore(f.root)); assert.equal(attempts.length, 3); assert(attempts.every(x => x.endedAt));
  assert.deepEqual((await readState(f.root)).position.delivered, []);
  const usage = await readUsage(new FileRunStore(f.root), NO_DECLARED_PRICES); assert.equal(usage.calls.sent, 4);
  assert.equal(usage.tokens.callsWithoutUsage, 4);
});

test("declared completed diagnostic traverses the real relay and recovers exactly once without manual answer or state repair", { timeout: 40_000 }, async t => {
  const f = await fixture(t, { diagnostic: true }), failed = await f.receive(1);
  const notification = await failed.fail(), ack = await fs.readFile(failed.ackFile);
  assert.equal(notification.evidence.code, "TERMINAL_PACKET_INCOMPLETE");
  assert.equal(protocol.publishCooperativeAuthorFailure(failed.options).alreadyNotified, true);
  const replacement = await f.receive(2);
  const original = await readMeta(f.root, failed.callId);
  assert.equal(original.status, "no_response_confirmed");
  assert.equal(original.confirmedFailure?.authorNoAnswer?.code, "TERMINAL_PACKET_INCOMPLETE");
  assert.equal(await exists(f.root, `calls/${failed.callId}/answer.txt`), false);
  assert.deepEqual(await fs.readFile(failed.ackFile), ack);
  await replacement.answer(); await f.advancing;
  assert.equal(f.posts(), 2); assert.deepEqual((await readState(f.root)).position.delivered, ["reference_intake"]);
  const attempts = await readRescueAttempts(new FileRunStore(f.root));
  assert.equal(attempts.length, 1); assert.equal(attempts[0].outcome, "repaired");
  assert.equal(attempts[0].schemaVersion, 3); assert.equal((await readMeta(f.root, replacement.callId)).technicalRescue, undefined);
  const usage = await readUsage(new FileRunStore(f.root), NO_DECLARED_PRICES);
  assert.equal(usage.calls.sent, 2); assert.equal(usage.tokens.callsWithoutUsage, 2); assert.equal(usage.cost.amount, null);
  // Reopening retains the completed reservation; it does not repeat transport.
  const reopened = await LightweightEngine.open(f.root, { provider: f.channel.providerFor(f.root, MODEL), modelId: MODEL });
  assert.equal((await readRescueAttempts(reopened.store)).length, 1); assert.equal(f.posts(), 2);
  assert.deepEqual((await readState(reopened.store.root)).position.delivered, ["reference_intake"]);
});

for (const fault of ["running", "paths-only", "foreign-worker", "foreign-call", "foreign-request", "changed-ack", "partial", "late-answer"] as const)
  test(`diagnostic bridge rejects ${fault} and the actual channel times out unknown without a replacement`, { timeout: 30_000 }, async t => {
    const f = await fixture(t, { diagnostic: true, callTimeoutMs: 1_500 }), packet = await f.receive(1);
    const event = await packet.diagnose();
    if (fault === "running") Reflect.set(event.agents[0], "agent_status", "running");
    else if (fault === "paths-only") event.agents[0].agent_status.completed = packet.answerFile + "\n" + packet.ackFile;
    else if (fault === "foreign-worker") event.agents[0].agent_name = "/root/different_worker";
    else if (fault === "changed-ack") await fs.appendFile(packet.ackFile, " ");
    else if (fault === "partial") await fs.writeFile(path.join(f.root, `calls/${packet.callId}/partial-answer.txt`), "Retained neutral partial\n");
    else if (fault === "late-answer") await fs.writeFile(packet.answerFile, ORIGINAL);
    else {
      const value = JSON.parse(event.agents[0].agent_status.completed);
      if (fault === "foreign-call") value.callId = "call-00000000-0000-4000-8000-000000000001";
      else value.requestSha256 = "d".repeat(64);
      event.agents[0].agent_status.completed = JSON.stringify(value);
    }
    await fs.writeFile(packet.eventFile, jsonBytes(event), { flag: "wx" });
    assert.throws(() => protocol.publishCooperativeAuthorFailure(packet.options));
    assert.equal(await exists(f.receiverRoot, `packets/${packet.label}/publish.claim.json`), false);
    const done = await f.advancing;
    assert.ok(isPause(done.view, "call_outcome_unknown"), JSON.stringify(done.view.machine));
    assert.equal(f.posts(), 1); assert.equal((await readRescueAttempts(new FileRunStore(f.root))).length, 0);
    assert.equal((await readMeta(f.root, packet.callId)).confirmedFailure, undefined);
  });

test("late answer during the diagnostic shared claim cannot publish no-answer or trigger a relay replacement", { timeout: 60_000 }, async t => {
  // This case tests the shared publication race, not a short preparation SLA.
  // Keep the ordinary fixture window; the explicit expiry cases stay separate.
  const f = await fixture(t, { diagnostic: true }), packet = await f.receive(1);
  await fs.writeFile(packet.eventFile, jsonBytes(await packet.diagnose()), { flag: "wx" });
  const timer = await readJson<CallTimer>(f.root, `service/timers/${packet.callId}.json`);
  assert.equal(timer.ended, null); assert.equal((await readMeta(f.root, packet.callId)).status, "sent");
  assert.ok(Date.parse(timer.deadlineAt) > Date.now(), "the race fixture must still be active before claim injection");
  const claimFile = path.join(packet.packet, "publish.claim.json"), originalWrite = fsSync.writeFileSync;
  let injected = false;
  fsSync.writeFileSync = ((file, ...args) => {
    const result = originalWrite(file, ...args);
    if (file === claimFile) { injected = true; originalWrite(packet.answerFile, ORIGINAL, { flag: "wx" }); }
    return result;
  }) as typeof fsSync.writeFileSync;
  try { assert.throws(() => protocol.publishCooperativeAuthorFailure(packet.options), (error: unknown) =>
    error instanceof Error && Reflect.get(error, "code") === "COOPERATIVE_TERMINAL_REFUSED"
      && error.message === "Cooperative terminal publication refused: answer, partial answer or publication evidence already exists"); }
  finally { fsSync.writeFileSync = originalWrite; }
  assert.equal(injected, true); assert.equal(await exists(f.receiverRoot, `packets/${packet.label}/publish.claim.json`), true);
  assert.throws(() => protocol.claimCooperativeAuthorAnswer(packet.options));
  assert.ok(isPause((await f.advancing).view, "call_outcome_unknown")); assert.equal(f.posts(), 1);
  assert.equal((await readRescueAttempts(new FileRunStore(f.root))).length, 0);
  assert.deepEqual(await fs.readFile(packet.answerFile), Buffer.from(ORIGINAL));
});

test("host terminal diagnostic followed by replacement ACK and raw answer remains unknown through the actual relay", { timeout: 30_000 }, async t => {
  const f = await fixture(t, { diagnostic: true, callTimeoutMs: 1_500 }), packet = await f.receive(1);
  const eventBytes = jsonBytes(await packet.diagnose());
  await fs.writeFile(packet.eventFile, eventBytes, { flag: "wx" });
  await fs.writeFile(packet.answerFile, ORIGINAL, { flag: "wx" });
  await fs.writeFile(packet.ackFile, jsonBytes({ requestSha256: packet.requestSha256, requestBytes: packet.requestBytes,
    partsRead: packet.parts.map(part => part.file), joinedBytesVerified: true, joinedHashVerified: true }));
  assert.throws(() => protocol.claimCooperativeAuthorAnswer(packet.options));
  assert.throws(() => protocol.publishCooperativeAuthorFailure(packet.options));
  assert.equal(await exists(f.receiverRoot, `packets/${packet.label}/publish.claim.json`), false);
  assert.ok(isPause((await f.advancing).view, "call_outcome_unknown")); assert.equal(f.posts(), 1);
  assert.equal((await readRescueAttempts(new FileRunStore(f.root))).length, 0);
  assert.deepEqual(await fs.readFile(packet.eventFile), Buffer.from(eventBytes));
});

test("diagnostic bridge honors shared max3 through four actual failed relay requests", { timeout: 40_000 }, async t => {
  const f = await fixture(t, { diagnostic: true });
  for (let n = 1; n <= 4; n++) await (await f.receive(n)).fail();
  assert.ok(isPause((await f.advancing).view, "provider_unavailable")); assert.equal(f.posts(), 4);
  const attempts = await readRescueAttempts(new FileRunStore(f.root));
  assert.deepEqual(attempts.map(row => [row.attempt, row.outcome]), [[1, "failed_no_answer"], [2, "failed_no_answer"], [3, "failed_no_answer"]]);
  assert.equal((await readUsage(new FileRunStore(f.root), NO_DECLARED_PRICES)).calls.sent, 4);
});

test("restart of a sent diagnostic replacement retains the interrupted reservation and sends nothing", { timeout: 30_000 }, async t => {
  const f = await fixture(t, { diagnostic: true }), failed = await f.receive(1);
  await failed.fail(); const replacement = await f.receive(2);
  const crashCopy = await copyTask(t, { root: f.root });
  // Release the original owned fixture after taking the real in-flight bytes.
  // Its later answer cannot change the independent pre-crash snapshot.
  await replacement.answer(); await f.advancing;
  const reopened = await restart(crashCopy, { provider: f.channel.providerFor(crashCopy, MODEL), modelId: MODEL });
  const machine = (await readState(crashCopy)).machine;
  assert.ok(machine.kind === "technical_pause" && machine.cause === "call_outcome_unknown");
  assert.equal(f.posts(), 2);
  const attempts = await readRescueAttempts(reopened.store);
  assert.equal(attempts.length, 1); assert.equal(attempts[0].outcome, "interrupted"); assert.equal(attempts[0].endedAt, undefined);
  assert.equal((await readMeta(crashCopy, failed.callId)).confirmedFailure?.authorNoAnswer?.code, "TERMINAL_PACKET_INCOMPLETE");
  assert.equal((await readUsage(reopened.store, NO_DECLARED_PRICES)).calls.sent, 2);
});

for (const stop of ["pause", "request-budget", "time-budget"] as const)
  test(`diagnostic bridge obeys ${stop} without another dispatch`, { timeout: 30_000 }, async t => {
    let now = Date.now();
    const f = await fixture(t, { diagnostic: true, requestLimit: stop === "request-budget" ? 1 : undefined, clock: () => new Date(now) });
    const packet = await f.receive(1);
    if (stop === "pause") await f.engine.pause();
    if (stop === "time-budget") { await f.engine.setRunSettings({ timeLimitMs: 1_000, writingReserveTimeMs: 0 }); now += 2_000; }
    await packet.fail(); const done = await f.advancing;
    if (stop === "pause") assert.deepEqual(done.view.machine, { kind: "waiting_user", reason: "user_paused" });
    else assert.ok(isPause(done.view, "hard_budget"));
    assert.equal(f.posts(), 1); assert.equal((await readRescueAttempts(new FileRunStore(f.root))).length, 0);
    assert.equal((await readMeta(f.root, packet.callId)).confirmedFailure?.authorNoAnswer?.code, "TERMINAL_PACKET_INCOMPLETE");
  });
