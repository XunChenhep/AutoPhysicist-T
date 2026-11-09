// The relay's completion and its opt-in finish-reason sidecar (owner consent 2026-09-26 to implementation plan
// section 7 row 6; docs/lightweight/blind-procedure.md sections 5 and 11). Off by default: the completion is the
// one the relay always returned (finish_reason stop), byte for byte, and a sidecar file is never read or moved.
// On (AP_LIVE_RELAY_FINISH_REASON_SIDECAR or --finish-reason-sidecar, set only for blind instances), a response
// whose valid sidecar outbox/resp-<id>.finish.json was written before it is returned with finish_reason length;
// a missing, unknown or malformed sidecar leaves stop. The real relay runs on a port the OS gave for port 0;
// no model is called and nothing leaves 127.0.0.1.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  archiveFinishReasonSidecar,
  FINISH_REASON_SIDECAR_ENV,
  FINISH_REASON_SIDECAR_MAX_BYTES,
  FINISH_REASON_SIDECAR_SCHEMA,
  finishReasonSidecarName,
  finishReasonSidecarOption,
  humanRelayCompletion,
  readFinishReasonSidecar,
  resolveFinishReasonSidecarConfig,
} from "../live-relay-response.mjs";
import { FAILURE_CLAIM_SCHEMA, RELAY_FAILURE_SCHEMA, relayFailureName, relayFailureError } from "../lightweight/blind/relayFailure.mjs";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const sha256 = (text) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
const sidecar = (id, text, overrides = {}) => ({ schemaVersion: FINISH_REASON_SIDECAR_SCHEMA, requestId: id, finishReason: "length", responseSha256: sha256(text), ...overrides });

function withRuntime(body) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "autophysicist-relay-finish-"));
  const resolved = path.resolve(root);
  assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
  const outbox = path.join(resolved, "outbox"), done = path.join(resolved, "done");
  fs.mkdirSync(outbox);
  fs.mkdirSync(done);
  const cleanup = () => fs.rmSync(resolved, { recursive: true, force: true });
  let result;
  try { result = body({ root: resolved, outbox, done }); } catch (error) { cleanup(); throw error; }
  if (result && typeof result.then === "function") return result.finally(cleanup);
  cleanup();
  return result;
}

test("the completion without a finish reason is the one the relay always returned: finish_reason stop, no usage", () => {
  const text = " exact text 公式 \\alpha\r\n";
  const before = { id: "chatcmpl-x-1", object: "chat.completion", created: 1234, model: "m",
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }] };
  assert.equal(JSON.stringify(humanRelayCompletion({ id: "chatcmpl-x-1", model: "m", text, nowMs: 1_234_567 })), JSON.stringify(before), "byte-identical JSON");
  assert.equal(JSON.stringify(humanRelayCompletion({ id: "chatcmpl-x-1", model: "m", text, nowMs: 1_234_567, finishReason: "stop" })), JSON.stringify(before));
  const length = humanRelayCompletion({ id: "chatcmpl-x-1", model: "m", text, nowMs: 1_234_567, finishReason: "length" });
  assert.equal(length.choices[0].finish_reason, "length");
  assert.equal(Object.hasOwn(length, "usage"), false);
  for (const other of ["content_filter", "LENGTH", "", null, 7]) {
    assert.equal(humanRelayCompletion({ id: "i", model: "m", text: "t", finishReason: other }).choices[0].finish_reason, "stop", `${JSON.stringify(other)} is not a finish reason the relay reports`);
  }
});

test("the switch is off by default; the environment or the command line turns it on; an invalid value is refused at start", () => {
  assert.deepEqual(resolveFinishReasonSidecarConfig({}, undefined), { enabled: false, source: "default" });
  assert.deepEqual(resolveFinishReasonSidecarConfig({ [FINISH_REASON_SIDECAR_ENV]: "" }, undefined), { enabled: false, source: "default" });
  for (const value of ["1", "true", "yes", "on", " ON "]) assert.deepEqual(resolveFinishReasonSidecarConfig({ [FINISH_REASON_SIDECAR_ENV]: value }), { enabled: true, source: "environment" });
  for (const value of ["0", "false", "no", "off"]) assert.deepEqual(resolveFinishReasonSidecarConfig({ [FINISH_REASON_SIDECAR_ENV]: value }), { enabled: false, source: "environment" });
  assert.deepEqual(resolveFinishReasonSidecarConfig({ [FINISH_REASON_SIDECAR_ENV]: "1" }, "0"), { enabled: false, source: "option" }, "the command line wins");
  assert.deepEqual(resolveFinishReasonSidecarConfig({}, true), { enabled: true, source: "option" });
  assert.throws(() => resolveFinishReasonSidecarConfig({ [FINISH_REASON_SIDECAR_ENV]: "maybe" }), /AP_LIVE_RELAY_FINISH_REASON_SIDECAR/);
  assert.throws(() => resolveFinishReasonSidecarConfig({}, "2"), /--finish-reason-sidecar/);
  const argv = (...rest) => ["node", "tools/live-api-relay.mjs", ...rest];
  assert.equal(finishReasonSidecarOption(argv("--port=1")), undefined);
  assert.equal(finishReasonSidecarOption(argv("--finish-reason-sidecar", "--port=1")), true, "a bare flag never takes the next argument as its value");
  assert.equal(finishReasonSidecarOption(argv("--finish-reason-sidecar=off")), "off");
  // Post-M8 review: the relay's other options take a value after a space (--port 9806), and it ignores arguments it does not know,
  // so "--finish-reason-sidecar off" turned the switch on without a word. A bare flag followed by an argument that is not an option is refused.
  for (const value of ["off", "0", "on", "maybe"]) {
    assert.throws(() => finishReasonSidecarOption(argv("--finish-reason-sidecar", value, "--port=1")), /--finish-reason-sidecar=on\|off/, value);
  }
  assert.equal(finishReasonSidecarOption(argv("--port=1", "--finish-reason-sidecar")), true, "a bare flag at the end");
});

test("a sidecar is applied only when it is whole, of this schema, for this request and these exact response bytes", () => withRuntime(({ outbox }) => {
  const id = "1790000000123", text = "Head of an answer cut at its end, 公式";
  const file = path.join(outbox, finishReasonSidecarName(id));
  assert.equal(finishReasonSidecarName(id), `resp-${id}.finish.json`);
  assert.deepEqual(readFinishReasonSidecar({ outbox, id, text }), { finishReason: "stop", sidecar: "absent" });
  const write = (value) => { fs.rmSync(file, { recursive: true, force: true }); fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value)); };
  write(sidecar(id, text));
  assert.deepEqual(readFinishReasonSidecar({ outbox, id, text }), { finishReason: "length", sidecar: "applied" });
  write(`${JSON.stringify(sidecar(id, text), null, 2)}\n`);
  assert.equal(readFinishReasonSidecar({ outbox, id, text }).finishReason, "length", "whitespace is JSON");
  const ignored = {
    "not JSON": "{\"schemaVersion\":",
    "a byte-order mark": `\uFEFF${JSON.stringify(sidecar(id, text))}`,
    "an array": JSON.stringify([sidecar(id, text)]),
    "another schema": sidecar(id, text, { schemaVersion: "live-relay-finish-reason-v2" }),
    "another request": sidecar(id, text, { requestId: "1790000000124" }),
    "a numeric request id": sidecar(id, text, { requestId: Number(id) }),
    "other response bytes": sidecar(id, `${text} `),
    "an upper-case digest": sidecar(id, text, { responseSha256: sha256(text).toUpperCase() }),
    "finish reason stop": sidecar(id, text, { finishReason: "stop" }),
    "an unknown finish reason": sidecar(id, text, { finishReason: "max_tokens" }),
    "an extra key": { ...sidecar(id, text), note: "x" },
    "a missing key": Object.fromEntries(Object.entries(sidecar(id, text)).filter(([key]) => key !== "responseSha256")),
    "more than the size limit": { ...sidecar(id, text), padding: "x".repeat(FINISH_REASON_SIDECAR_MAX_BYTES) },
  };
  for (const [what, value] of Object.entries(ignored)) {
    write(value);
    const result = readFinishReasonSidecar({ outbox, id, text });
    assert.deepEqual([result.finishReason, result.sidecar, typeof result.reason], ["stop", "ignored", "string"], what);
  }
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.deepEqual(Object.values(readFinishReasonSidecar({ outbox, id, text })).slice(0, 2), ["stop", "ignored"], "a directory is not a sidecar");
}));

test("an archived sidecar moves to done/ and never replaces one there", () => withRuntime(({ outbox, done }) => {
  const id = "1790000000200", name = finishReasonSidecarName(id);
  assert.deepEqual(archiveFinishReasonSidecar({ outbox, done, id }), { archived: false, reason: "absent" });
  fs.writeFileSync(path.join(outbox, name), "first");
  assert.deepEqual(archiveFinishReasonSidecar({ outbox, done, id }), { archived: true });
  assert.equal(fs.readFileSync(path.join(done, name), "utf8"), "first");
  assert.equal(fs.existsSync(path.join(outbox, name)), false);
  fs.writeFileSync(path.join(outbox, name), "second");
  const again = archiveFinishReasonSidecar({ outbox, done, id });
  assert.equal(again.archived, false);
  assert.match(again.reason, /already/);
  assert.equal(fs.readFileSync(path.join(done, name), "utf8"), "first", "the archive is never replaced");
  assert.equal(fs.readFileSync(path.join(outbox, name), "utf8"), "second", "left in the outbox");
}));

/** The real relay on a port from port 0, its own runtime, the switch as given (never inherited from the caller). */
async function startRelay(t, { env = {}, args = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "autophysicist-relay-finish-live-"));
  const runtime = path.resolve(root);
  assert.ok(runtime.startsWith(path.resolve(os.tmpdir()) + path.sep));
  const reservation = net.createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  await new Promise((resolve, reject) => reservation.close(error => (error ? reject(error) : resolve())));
  const environment = { ...process.env };
  for (const name of Object.keys(environment)) if (/^(AP_LIVE_RELAY_|NODE_TEST_CONTEXT)/i.test(name)) delete environment[name];
  Object.assign(environment, env);
  const child = spawn(process.execPath, ["tools/live-api-relay.mjs", `--runtime=${runtime}`, `--port=${port}`, "--poll-ms=10", "--model=relay-fixture", ...args],
    { cwd: projectRoot, env: environment, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", bytes => { log += bytes; });
  child.stderr.on("data", bytes => { log += bytes; });
  const closed = once(child, "close");
  const origin = `http://127.0.0.1:${port}`;
  const status = () => fetch(`${origin}/__status`, { signal: AbortSignal.timeout(2_000) }).then(response => response.json());
  const deadline = Date.now() + 15_000;
  for (;;) {
    if (child.exitCode !== null) assert.fail(`The relay exited: ${log}`);
    if (await status().then(() => true, () => false)) break;
    if (Date.now() > deadline) assert.fail(`The relay did not start: ${log}`);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  t.after(async () => {
    if (child.exitCode === null) child.kill();
    await closed;
    fs.rmSync(runtime, { recursive: true, force: true });
  });
  const inbox = path.join(runtime, "inbox"), outbox = path.join(runtime, "outbox"), done = path.join(runtime, "done");
  /** Sends one request; returns its relay id (from the inbox) and the raw response body. */
  const ask = async (content) => {
    const before = new Set(fs.readdirSync(inbox));
    const body = fetch(`${origin}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "relay-fixture", messages: [{ role: "user", content }] }) }).then(response => response.text());
    let name;
    const waitUntil = Date.now() + 10_000;
    while (!(name = fs.readdirSync(inbox).find(item => /^req-\d+\.json$/.test(item) && !before.has(item)))) {
      if (Date.now() > waitUntil) assert.fail(`No request reached the inbox: ${log}`);
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    return { id: /^req-(\d+)\.json$/.exec(name)[1], body };
  };
  return { origin, runtime, inbox, outbox, done, status, ask, log: () => log };
}

test("the actual relay returns technical failure/conflict as unknown error, never assistant content or a served answer", { timeout: 60_000 }, async t => {
  const relay = await startRelay(t);
  const notify = ({ id }, conflict = false) => {
    const claimFile = path.join(relay.runtime, "state", `req-${conflict ? "0002" : "0001"}`, "publish.claim.json");
    fs.mkdirSync(path.dirname(claimFile), { recursive: true });
    const binding = { requestId: id, requestSha256: sha256(fs.readFileSync(path.join(relay.inbox, `req-${id}.json`))), model: "relay-fixture",
      identityKey: `lw-00000000-0000-4000-8000-000000000001:call-00000000-0000-4000-8000-000000000001:${sha256("synthetic request")}`,
      taskId: "lw-00000000-0000-4000-8000-000000000001", callId: "call-00000000-0000-4000-8000-000000000001", stageId: "synthetic_stage",
      epoch: 1, label: path.basename(path.dirname(claimFile)), dispatchToken: "00000000-0000-4000-8000-000000000009", launchSha256: sha256("launch"), completionSha256: sha256("completion") };
    const claim = { schemaVersion: FAILURE_CLAIM_SCHEMA, kind: "technical_failure", token: "00000000-0000-4000-8000-000000000010",
      pid: 1, claimedAt: new Date().toISOString(), binding };
    fs.writeFileSync(claimFile, JSON.stringify(claim), { flag: "wx" });
    if (conflict) fs.writeFileSync(path.join(relay.outbox, `resp-${id}.txt`), "possible answer, must not be delivered");
    fs.writeFileSync(path.join(relay.outbox, relayFailureName(id)), JSON.stringify({ schemaVersion: RELAY_FAILURE_SCHEMA,
      code: "BLIND_AUTHOR_TERMINAL_FAILED", claimFile, claimSha256: sha256(fs.readFileSync(claimFile)), claimToken: claim.token, binding }), { flag: "wx" });
  };
  const failed = await relay.ask("SYNTHETIC technical failure, not research"); notify(failed);
  assert.deepEqual(JSON.parse(await failed.body), relayFailureError());
  assert.equal(fs.existsSync(path.join(relay.done, relayFailureName(failed.id))), true);
  assert.equal(fs.existsSync(path.join(relay.outbox, `resp-${failed.id}.txt`)), false);
  const conflict = await relay.ask("SYNTHETIC conflicting terminals, not research"); notify(conflict, true);
  assert.deepEqual(JSON.parse(await conflict.body), relayFailureError(true));
  assert.equal(fs.existsSync(path.join(relay.outbox, relayFailureName(conflict.id))), true);
  assert.equal(fs.existsSync(path.join(relay.outbox, `resp-${conflict.id}.txt`)), true);
  assert.equal(fs.existsSync(path.join(relay.inbox, `req-${conflict.id}.json`)), true, "conflict original artifacts are not archived or overwritten");
  assert.doesNotMatch(relay.log(), /served \(/);
});

test("switch off (the main instance): a sidecar is neither read nor moved; the response is the completion the relay always returned", { timeout: 60_000 }, async t => {
  const relay = await startRelay(t);
  const status = await relay.status();
  assert.equal(Object.hasOwn(status, "finishReasonSidecar"), false, "the status is unchanged when the switch is off");
  const text = "An answer the harness marked as cut.";
  const { id, body } = await relay.ask("request one");
  const sidecarBytes = JSON.stringify(sidecar(id, text));
  fs.writeFileSync(path.join(relay.outbox, finishReasonSidecarName(id)), sidecarBytes);
  fs.writeFileSync(path.join(relay.outbox, `resp-${id}.txt`), text);
  const raw = await body;
  const parsed = JSON.parse(raw);
  assert.equal(parsed.choices[0].finish_reason, "stop");
  assert.equal(raw.trim(), JSON.stringify(humanRelayCompletion({ id: `chatcmpl-relay-fixture-${id}`, model: "relay-fixture", text, nowMs: parsed.created * 1000 })),
    "the body (after the whitespace heartbeats) is the unchanged completion");
  assert.equal(fs.readFileSync(path.join(relay.outbox, finishReasonSidecarName(id)), "utf8"), sidecarBytes, "left untouched in the outbox");
  assert.equal(fs.existsSync(path.join(relay.done, finishReasonSidecarName(id))), false);
  assert.equal(fs.readFileSync(path.join(relay.done, `resp-${id}.txt`), "utf8"), text);
  assert.doesNotMatch(relay.log(), /finish-reason|finish_reason|sidecar/i, "nothing about the sidecar is logged");
});

test("switch on through the environment: a sidecar written before the response gives finish_reason length and is archived; none, or one written late, gives stop", { timeout: 60_000 }, async t => {
  const relay = await startRelay(t, { env: { [FINISH_REASON_SIDECAR_ENV]: "1" } });
  assert.deepEqual((await relay.status()).finishReasonSidecar, { enabled: true, source: "environment", schemaVersion: FINISH_REASON_SIDECAR_SCHEMA, applied: 0, ignored: 0 });

  const head = "Head of the answer, cut at its end";
  const first = await relay.ask("request with a cut answer");
  fs.writeFileSync(path.join(relay.outbox, finishReasonSidecarName(first.id)), `${JSON.stringify(sidecar(first.id, head), null, 2)}\n`);
  fs.writeFileSync(path.join(relay.outbox, `resp-${first.id}.txt`), head);
  const one = JSON.parse(await first.body);
  assert.deepEqual([one.choices[0].finish_reason, one.choices[0].message.content, Object.hasOwn(one, "usage")], ["length", head, false]);
  assert.equal(fs.existsSync(path.join(relay.outbox, finishReasonSidecarName(first.id))), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(relay.done, finishReasonSidecarName(first.id)), "utf8")).requestId, first.id, "archived beside the response");

  const second = await relay.ask("request with a whole answer");
  fs.writeFileSync(path.join(relay.outbox, `resp-${second.id}.txt`), "Whole answer.");
  assert.equal(JSON.parse(await second.body).choices[0].finish_reason, "stop", "no sidecar: stop");
  // A sidecar that arrives after the response was served is never applied (to it or to any later request) and stays where it is.
  const late = path.join(relay.outbox, finishReasonSidecarName(second.id));
  fs.writeFileSync(late, JSON.stringify(sidecar(second.id, "Whole answer.")));
  const third = await relay.ask("a later request");
  fs.writeFileSync(path.join(relay.outbox, `resp-${third.id}.txt`), "Whole answer.");
  assert.equal(JSON.parse(await third.body).choices[0].finish_reason, "stop");
  assert.equal(fs.existsSync(late), true, "the late sidecar is not consumed");
  assert.deepEqual((await relay.status()).finishReasonSidecar, { enabled: true, source: "environment", schemaVersion: FINISH_REASON_SIDECAR_SCHEMA, applied: 1, ignored: 0 });
  assert.match(relay.log(), new RegExp(`req-${first.id} served \\(${head.length} characters\\), finish_reason length`));
});

test("switch on through the command line: a malformed or mismatched sidecar is ignored safely (stop), archived, counted and logged", { timeout: 60_000 }, async t => {
  const relay = await startRelay(t, { args: ["--finish-reason-sidecar"] });
  assert.equal((await relay.status()).finishReasonSidecar.source, "option");
  const text = "An answer.";
  const cases = [["not JSON", "{"], ["other bytes", JSON.stringify(sidecar("0", "other"))]];
  for (const [what, bytes] of cases) {
    const { id, body } = await relay.ask(what);
    fs.writeFileSync(path.join(relay.outbox, finishReasonSidecarName(id)), what === "other bytes" ? JSON.stringify(sidecar(id, "other")) : bytes);
    fs.writeFileSync(path.join(relay.outbox, `resp-${id}.txt`), text);
    const parsed = JSON.parse(await body);
    assert.deepEqual([parsed.choices[0].finish_reason, parsed.choices[0].message.content], ["stop", text], what);
    assert.equal(fs.existsSync(path.join(relay.done, finishReasonSidecarName(id))), true, `${what}: archived as evidence`);
  }
  assert.deepEqual([(await relay.status()).finishReasonSidecar.applied, (await relay.status()).finishReasonSidecar.ignored], [0, 2]);
  assert.match(relay.log(), /finish-reason sidecar .*ignored/);
});

/** Starts the real relay with these arguments and environment; it must exit (not 0) at start, logging text that matches `expected`. */
async function refusedAtStart({ args = [], env = {} }, expected) {
  const environment = { ...process.env };
  for (const name of Object.keys(environment)) if (/^(AP_LIVE_RELAY_|NODE_TEST_CONTEXT)/i.test(name)) delete environment[name];
  Object.assign(environment, env);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "autophysicist-relay-finish-bad-"));
  const reservation = net.createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  await new Promise((resolve, reject) => reservation.close(error => (error ? reject(error) : resolve())));
  const child = spawn(process.execPath, ["tools/live-api-relay.mjs", `--runtime=${root}`, `--port=${port}`, ...args], { cwd: projectRoot, env: environment, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", bytes => { log += bytes; });
  child.stderr.on("data", bytes => { log += bytes; });
  const closed = once(child, "close");
  let timer;
  try {
    const outcome = await Promise.race([closed.then(([code]) => ({ code })), new Promise(resolve => { timer = setTimeout(() => resolve({ running: true }), 10_000); })]);
    assert.equal(outcome.running, undefined, `the relay started with an invalid switch value: ${log}`);
    assert.notEqual(outcome.code, 0);
    assert.match(log, expected);
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) { child.kill(); await closed; }
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("an invalid switch value stops the relay at start", { timeout: 30_000 }, async () => {
  await refusedAtStart({ env: { [FINISH_REASON_SIDECAR_ENV]: "sometimes" } }, /AP_LIVE_RELAY_FINISH_REASON_SIDECAR/);
});

test("a value after a space (--finish-reason-sidecar off) stops the relay at start instead of turning the switch on (post-M8 review)", { timeout: 30_000 }, async () => {
  await refusedAtStart({ args: ["--finish-reason-sidecar", "off"] }, /--finish-reason-sidecar=on\|off/);
});
