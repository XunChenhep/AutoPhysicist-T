import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_LIVE_RELAY_WAIT_MS,
  LIVE_RELAY_SOCKET_MARGIN_MS,
  NODE_TIMER_MAX_MS,
} from "../../shared/workflow-timeouts.mjs";
import {
  RELAY_WAIT_CEILING_HEADER,
  RELAY_WAIT_EXTENSION_MAX_MS,
  RELAY_WAIT_EXTENSION_POLICY,
  RELAY_WAIT_POLICY_HEADER,
  resolveLiveRelayWaitPolicy,
  waitForLiveRelayResponseFile,
  waitForRelayDelay,
} from "../live-relay-wait.mjs";

const acceptedAtMs = 1_800_000_000_000;
const originalWaitMs = DEFAULT_LIVE_RELAY_WAIT_MS;
const extensionHeaders = (deadline) => ({
  [RELAY_WAIT_POLICY_HEADER]: RELAY_WAIT_EXTENSION_POLICY,
  [RELAY_WAIT_CEILING_HEADER]: String(deadline),
});
const resolvePolicy = (headers, overrides = {}) => resolveLiveRelayWaitPolicy({
  headers,
  remoteAddress: "127.0.0.1",
  originalWaitMs,
  acceptedAtMs,
  ...overrides,
});

test("relay status distinguishes live HTTP waits from reboot orphans without consuming retained bytes", { timeout: 30_000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "autophysicist-relay-status-"));
  const resolved = path.resolve(directory);
  assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
  const inbox = path.join(resolved, "inbox"), outbox = path.join(resolved, "outbox"), done = path.join(resolved, "done");
  for (const target of [inbox, outbox, done]) fs.mkdirSync(target);
  const oldId = String(Date.now() + 1_000_000), oldName = `req-${oldId}.json`;
  const oldRequest = Buffer.from('{"id":"' + oldId + '","retained":"unanswered before reboot"}\n');
  const oldResponse = Buffer.from("Retained old answer must never satisfy a new request.\n");
  const oldFailureId = String(Number(oldId) + 1_000), oldFailure = Buffer.from("Opaque old technical-failure evidence.\n");
  fs.writeFileSync(path.join(inbox, oldName), oldRequest);
  fs.writeFileSync(path.join(outbox, `resp-${oldId}.txt`), oldResponse);
  fs.writeFileSync(path.join(done, `resp-${oldFailureId}.failure.json`), oldFailure);
  fs.writeFileSync(path.join(inbox, "operator-note.txt"), "not a relay request");
  const reservation = net.createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  const origin = `http://127.0.0.1:${port}`;
  const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
  const testEnvironment = { ...process.env };
  for (const name of Object.keys(testEnvironment)) {
    if (/^AP_LIVE_RELAY_RETENTION_/i.test(name)) delete testEnvironment[name];
  }
  const controllers = [];
  let child, childClosed, log = "";
  const status = () => fetch(origin + "/__status", { signal: AbortSignal.timeout(1_000) }).then(response => response.json());
  const until = async (predicate) => {
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      const value = await predicate();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Isolated relay condition did not complete: ${log}`);
  };
  const start = async () => {
    child = spawn(process.execPath, ["tools/live-api-relay.mjs", `--runtime=${resolved}`, `--port=${port}`, "--poll-ms=10"], {
      cwd: projectRoot, windowsHide: true,
      env: testEnvironment,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", bytes => { log += bytes; });
    child.stderr.on("data", bytes => { log += bytes; });
    childClosed = once(child, "close");
    await until(async () => {
      if (child.exitCode !== null) assert.fail(`Isolated relay exited: ${log}`);
      try { return await status(); } catch { return false; }
    });
  };
  const stop = async () => {
    if (child && child.exitCode === null) child.kill("SIGKILL");
    if (childClosed) await childClosed;
    child = undefined;
  };
  const post = async (headers = {}) => {
    const controller = new AbortController(); controllers.push(controller);
    const response = await fetch(origin + "/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ model: "offline-status-fixture", messages: [{ role: "user", content: "Isolated transport test; no model called." }] }),
      signal: controller.signal,
    });
    assert.equal(response.status, 200);
    const completion = response.json().then(value => ({ value }), error => ({ error }));
    return { controller, completion };
  };
  const assertRetained = () => {
    assert.deepEqual(fs.readFileSync(path.join(inbox, oldName)), oldRequest);
    assert.deepEqual(fs.readFileSync(path.join(outbox, `resp-${oldId}.txt`)), oldResponse);
    assert.deepEqual(fs.readFileSync(path.join(done, `resp-${oldFailureId}.failure.json`)), oldFailure);
  };
  try {
    await start();
    await t.test("startup lists old files only as orphaned", async () => {
      const current = await status();
      assert.deepEqual(current.pending, []);
      assert.deepEqual(current.orphaned, [oldName]);
      assert.equal(current.served, 0);
      assertRetained();
    });
    let second, secondName;
    await t.test("concurrent live waits are pending and only the matching new response is served", async () => {
      const first = await post();
      const firstName = (await status()).pending[0];
      assert.ok(Number(firstName.match(/\d+/)[0]) > Number(oldId), "retained request IDs must not be reused");
      assert.ok(Number(firstName.match(/\d+/)[0]) > Number(oldFailureId), "even a lone archived failure sidecar reserves its old request ID");
      second = await post();
      const current = await status();
      assert.equal(current.pending.length, 2);
      assert.deepEqual(current.orphaned, [oldName]);
      assert.equal(current.served, 0, "a retained old response cannot complete either new request");
      secondName = current.pending.find(name => name !== firstName);
      fs.writeFileSync(path.join(outbox, firstName.replace("req-", "resp-").replace(".json", ".txt")), "Exact new response.");
      const completed = await first.completion;
      assert.equal(completed.value.choices[0].message.content, "Exact new response.");
      const after = await status();
      assert.deepEqual(after.pending, [secondName]);
      assert.deepEqual(after.orphaned, [oldName]);
      assert.equal(after.served, 1);
      assertRetained();
    });
    await t.test("client cancellation clears only the cancelled live wait", async () => {
      second.controller.abort();
      assert.ok((await second.completion).error);
      const after = await until(async () => { const value = await status(); return value.pending.length === 0 && value; });
      assert.deepEqual(after.orphaned, [oldName]);
      assert.equal(after.served, 1);
      assert.ok(fs.existsSync(path.join(done, secondName.replace(".json", "-aborted.json"))));
      assertRetained();
    });
    await t.test("fixed timeout clears the live wait while retaining its ordinary timeout archive", async () => {
      const request = await post(extensionHeaders(Date.now() + 1_000));
      const name = (await status()).pending[0];
      assert.ok(name);
      const completed = await request.completion;
      assert.equal(completed.value.error.type, "live_relay_timeout");
      const after = await status();
      assert.deepEqual(after.pending, []);
      assert.deepEqual(after.orphaned, [oldName]);
      assert.equal(after.served, 1);
      assert.ok(fs.existsSync(path.join(done, name.replace(".json", "-timeout.json"))));
      assertRetained();
    });
    await t.test("a real process restart retains the interrupted request but never recreates its wait", async () => {
      const request = await post();
      const name = (await status()).pending[0];
      const bytes = fs.readFileSync(path.join(inbox, name));
      await stop();
      assert.ok((await request.completion).error);
      await start();
      const after = await status();
      assert.deepEqual(after.pending, []);
      assert.deepEqual(after.orphaned, [oldName, name]);
      assert.equal(after.served, 0, "served is a process-local count, not a workflow budget");
      assert.deepEqual(fs.readFileSync(path.join(inbox, name)), bytes);
      assertRetained();
    });
  } finally {
    for (const controller of controllers) controller.abort();
    await stop();
    fs.rmSync(resolved, { recursive: true, force: true });
  }
});

async function withResponseFile(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "autophysicist-relay-wait-"));
  const resolved = path.resolve(directory);
  assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
  try {
    return await run(path.join(resolved, "resp-offline.txt"));
  } finally {
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}

function simulatedClock(start = acceptedAtMs) {
  let current = start;
  const waits = [];
  return {
    nowMs: () => current,
    delay: async (duration) => {
      waits.push(duration);
      current += duration;
    },
    waits,
  };
}

test("no opt-in headers preserve the configured wait, including the default 35 minutes", () => {
  assert.equal(originalWaitMs, 35 * 60_000);
  const policy = resolvePolicy({});
  assert.deepEqual(policy, {
    mode: "default_wait",
    acceptedAtMs,
    originalWaitMs,
    originalDeadlineAtMs: acceptedAtMs + originalWaitMs,
    finalDeadlineAtMs: acceptedAtMs + originalWaitMs,
    ceilingSource: "configured_relay_wait",
    fixedCap: true,
  });
  const custom = resolvePolicy({}, { originalWaitMs: 50 * 60_000 });
  assert.equal(custom.finalDeadlineAtMs, acceptedAtMs + 50 * 60_000);
  assert.ok(Object.isFrozen(policy));
});

test("an explicit local bridge records the original wait and immutable final ceiling", () => {
  const deadline = acceptedAtMs + 2 * 60 * 60_000;
  const headers = extensionHeaders(deadline);
  const before = structuredClone(headers);
  const policy = resolvePolicy(headers);
  assert.deepEqual(headers, before);
  assert.equal(policy.mode, "bounded_user_extension");
  assert.equal(policy.policy, RELAY_WAIT_EXTENSION_POLICY);
  assert.equal(policy.originalWaitMs, originalWaitMs);
  assert.equal(policy.originalDeadlineAtMs, acceptedAtMs + originalWaitMs);
  assert.equal(policy.finalDeadlineAtMs, deadline);
  assert.equal(policy.ceilingSource, RELAY_WAIT_CEILING_HEADER);
  assert.equal(policy.maximumWaitMs, 24 * 60 * 60_000);
  assert.equal(policy.applicationTimerAuthority, "client_disconnect");
  assert.equal(policy.fixedCap, true);
  assert.ok(Object.isFrozen(policy));
  assert.throws(() => { policy.finalDeadlineAtMs += 60_000; }, TypeError);
  headers[RELAY_WAIT_CEILING_HEADER] = String(deadline + 60_000);
  assert.equal(policy.finalDeadlineAtMs, deadline);
});

test("a nearer fixed attempt/stage/task ceiling is respected rather than raised to 35 minutes", () => {
  const deadline = acceptedAtMs + 60_000;
  assert.equal(resolvePolicy(extensionHeaders(deadline)).finalDeadlineAtMs, deadline);
});

test("24-hour exact bound is accepted and remains below the Node timer cap", () => {
  const deadline = acceptedAtMs + RELAY_WAIT_EXTENSION_MAX_MS;
  assert.equal(resolvePolicy(extensionHeaders(deadline)).finalDeadlineAtMs, deadline);
  assert.ok(RELAY_WAIT_EXTENSION_MAX_MS + LIVE_RELAY_SOCKET_MARGIN_MS <= NODE_TIMER_MAX_MS);
  assert.throws(() => resolvePolicy(extensionHeaders(deadline + 1)), /no more than 24 hours/);
});

test("only explicit local peers can opt in", () => {
  const headers = extensionHeaders(acceptedAtMs + 60_000);
  for (const remoteAddress of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    assert.equal(resolvePolicy(headers, { remoteAddress }).mode, "bounded_user_extension");
  }
  for (const remoteAddress of [undefined, "", "localhost", "192.168.1.2", "203.0.113.9"]) {
    assert.throws(() => resolvePolicy(headers, { remoteAddress }), /local peer/);
  }
});

test("partial, duplicate, unsupported, expired, and malformed headers fail closed", () => {
  const deadline = acceptedAtMs + 60_000;
  const valid = extensionHeaders(deadline);
  const invalidHeaders = [
    { [RELAY_WAIT_POLICY_HEADER]: RELAY_WAIT_EXTENSION_POLICY },
    { [RELAY_WAIT_CEILING_HEADER]: String(deadline) },
    { ...valid, [RELAY_WAIT_POLICY_HEADER]: "future-policy" },
    { ...valid, [RELAY_WAIT_POLICY_HEADER]: `${RELAY_WAIT_EXTENSION_POLICY}, ${RELAY_WAIT_EXTENSION_POLICY}` },
    { ...valid, [RELAY_WAIT_POLICY_HEADER]: [RELAY_WAIT_EXTENSION_POLICY] },
    ...["", "0", "-1", "1e15", "0x12", "Infinity", "NaN", "1.5", " 1800000060000 ",
      String(acceptedAtMs), String(acceptedAtMs - 1), "9007199254740992", `${deadline}, ${deadline}`,
      deadline, [String(deadline)]].map((value) => ({ ...valid, [RELAY_WAIT_CEILING_HEADER]: value })),
  ];
  for (const headers of invalidHeaders) {
    assert.throws(() => resolvePolicy(headers), /Relay wait extension requires/);
  }
});

test("default missing-file wait expires at 35 minutes with no real wall-clock wait", () => withResponseFile(async (responsePath) => {
  const clock = simulatedClock();
  const policy = resolvePolicy({});
  const result = await waitForLiveRelayResponseFile({
    responsePath,
    deadlineAtMs: policy.finalDeadlineAtMs,
    pollMs: 60_000,
    signal: new AbortController().signal,
    ...clock,
  });
  assert.deepEqual(result, { status: "timeout" });
  assert.equal(clock.nowMs(), acceptedAtMs + originalWaitMs);
}));

test("explicit bridge remains available beyond original wait but cannot refresh its ceiling", () => withResponseFile(async (responsePath) => {
  const clock = simulatedClock();
  const finalDeadlineAtMs = acceptedAtMs + originalWaitMs + 60 * 60_000 + 123;
  const policy = resolvePolicy(extensionHeaders(finalDeadlineAtMs));
  const result = await waitForLiveRelayResponseFile({
    responsePath,
    deadlineAtMs: policy.finalDeadlineAtMs,
    pollMs: 60_000,
    signal: new AbortController().signal,
    ...clock,
  });
  assert.deepEqual(result, { status: "timeout" });
  assert.equal(clock.nowMs(), finalDeadlineAtMs);
  assert.equal(clock.waits.at(-1), 123);
  assert.equal(policy.originalWaitMs, originalWaitMs);
}));

test("stable response returns exact text without modifying the file or any scientific state", () => withResponseFile(async (responsePath) => {
  const text = "  {\"latex\":\"\\\\frac{a}{b}\",\"note\":\"测试\"}\n";
  fs.writeFileSync(responsePath, text);
  const result = await waitForLiveRelayResponseFile({
    responsePath,
    deadlineAtMs: acceptedAtMs + originalWaitMs,
    pollMs: 500,
    signal: new AbortController().signal,
    ...simulatedClock(),
  });
  assert.deepEqual(result, { status: "response", text });
  assert.equal(fs.readFileSync(responsePath, "utf8"), text);
}));

test("a deadline during stability checks rejects the response and never overshoots", () => withResponseFile(async (responsePath) => {
  fs.writeFileSync(responsePath, "late response");
  const clock = simulatedClock();
  const result = await waitForLiveRelayResponseFile({
    responsePath,
    deadlineAtMs: acceptedAtMs + 300,
    pollMs: 500,
    signal: new AbortController().signal,
    ...clock,
  });
  assert.deepEqual(result, { status: "timeout" });
  assert.equal(clock.nowMs(), acceptedAtMs + 300);
  assert.deepEqual(clock.waits, [250, 50]);
  assert.equal(fs.readFileSync(responsePath, "utf8"), "late response");
}));

test("disconnect immediately wakes a 60-second poll", { timeout: 2_000 }, () => withResponseFile(async (responsePath) => {
  const controller = new AbortController();
  const resultPromise = waitForLiveRelayResponseFile({
    responsePath,
    deadlineAtMs: Date.now() + 24 * 60 * 60_000,
    pollMs: 60_000,
    signal: controller.signal,
  });
  controller.abort();
  assert.deepEqual(await resultPromise, { status: "aborted" });
}));

test("disconnect during response stability leaves the file unconsumed", () => withResponseFile(async (responsePath) => {
  fs.writeFileSync(responsePath, "unfinished response");
  const controller = new AbortController();
  let delays = 0;
  const result = await waitForLiveRelayResponseFile({
    responsePath,
    deadlineAtMs: acceptedAtMs + originalWaitMs,
    pollMs: 60_000,
    signal: controller.signal,
    nowMs: () => acceptedAtMs,
    delay: async () => { delays += 1; controller.abort(); },
  });
  assert.deepEqual(result, { status: "aborted" });
  assert.equal(delays, 1);
  assert.equal(fs.readFileSync(responsePath, "utf8"), "unfinished response");
}));

test("an already aborted client neither waits nor consumes an existing response", () => withResponseFile(async (responsePath) => {
  fs.writeFileSync(responsePath, "keep this response");
  const controller = new AbortController();
  controller.abort();
  const result = await waitForLiveRelayResponseFile({
    responsePath,
    deadlineAtMs: acceptedAtMs + originalWaitMs,
    pollMs: 60_000,
    signal: controller.signal,
    nowMs: () => acceptedAtMs,
    delay: async () => assert.fail("must not wait after disconnect"),
  });
  assert.deepEqual(result, { status: "aborted" });
  await waitForRelayDelay(60_000, controller.signal);
  assert.equal(fs.readFileSync(responsePath, "utf8"), "keep this response");
}));

test("relay validates policy before queueing and wires both disconnect signals without a new endpoint", () => {
  const source = fs.readFileSync(new URL("../live-api-relay.mjs", import.meta.url), "utf8");
  assert.ok(source.indexOf("waitPolicy = resolveLiveRelayWaitPolicy({") < source.indexOf("const requestArtifact = {"));
  assert.match(source, /remoteAddress: request\.socket\.remoteAddress/);
  assert.match(source, /requestedModel: payload\.model,\s+waitPolicy,/);
  assert.match(source, /request\.once\("aborted", \(\) => abortController\.abort\(\)\)/);
  assert.match(source, /response\.once\("close",[\s\S]*?!response\.writableEnded\) abortController\.abort\(\)/);
  assert.match(source, /deadlineAtMs: waitPolicy\.finalDeadlineAtMs/);
  assert.match(source, /server\.timeout = waitLimitMs \+ LIVE_RELAY_SOCKET_MARGIN_MS/);
  assert.match(source, /server\.listen\(port, "127\.0\.0\.1"/);
  assert.doesNotMatch(source, /pathname === "[^"\n]*(?:extend|wait-ceiling)/);
});
