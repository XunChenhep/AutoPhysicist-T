// Owned synthetic files only; no task, author, Native or external API.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { FAILURE_CLAIM_SCHEMA, RELAY_FAILURE_SCHEMA, RELAY_FAILURE_CODE, RELAY_FAILURE_MAX_BYTES,
  readRelayFailure, relayFailureError, relayFailureName, validFailureClaim } from "../lightweight/blind/relayFailure.mjs";
import { waitForLiveRelayResponseFile } from "../live-relay-wait.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const bytes = value => `${JSON.stringify(value)}\n`;
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-failure-transport-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const outbox = path.join(root, "outbox"), done = path.join(root, "done"), folder = path.join(root, "state", "req-0001");
  for (const directory of [outbox, done, folder]) fs.mkdirSync(directory, { recursive: true });
  const binding = { requestId: "12345", requestSha256: hash("original synthetic relay artifact"), model: "fixture-model",
    identityKey: `lw-00000000-0000-4000-8000-000000000001:call-00000000-0000-4000-8000-000000000001:${hash("request")}`,
    taskId: "lw-00000000-0000-4000-8000-000000000001", callId: "call-00000000-0000-4000-8000-000000000001",
    stageId: "synthetic_stage", epoch: 1, label: "req-0001", dispatchToken: randomUUID(), launchSha256: hash("launch"), completionSha256: hash("completion") };
  const claimFile = path.join(folder, "publish.claim.json"), failureFile = path.join(outbox, relayFailureName(binding.requestId));
  const claim = { schemaVersion: FAILURE_CLAIM_SCHEMA, kind: "technical_failure", token: randomUUID(), pid: 1,
    claimedAt: new Date().toISOString(), binding };
  fs.writeFileSync(claimFile, bytes(claim), { flag: "wx" });
  const failure = { schemaVersion: RELAY_FAILURE_SCHEMA, code: RELAY_FAILURE_CODE, claimFile,
    claimSha256: hash(fs.readFileSync(claimFile)), claimToken: claim.token, binding };
  fs.writeFileSync(failureFile, bytes(failure), { flag: "wx" });
  const read = (overrides = {}) => readRelayFailure({ outbox, done, id: binding.requestId, model: binding.model, requestSha256: binding.requestSha256, ...overrides });
  return { root, outbox, done, folder, binding, claimFile, failureFile, claim, failure, read,
    responsePath: path.join(outbox, `resp-${binding.requestId}.txt`) };
}

test("a bounded exact technical claim yields only a stable unknown error, never assistant content", t => {
  const f = fixture(t);
  assert.equal(validFailureClaim(f.claim), true);
  assert.deepEqual(f.read(), { file: f.failureFile, sha256: hash(fs.readFileSync(f.failureFile)), code: RELAY_FAILURE_CODE, conflict: false });
  const error = relayFailureError();
  assert.equal(error.error.type, "live_relay_author_failed"); assert.equal(error.error.code, RELAY_FAILURE_CODE);
  assert.equal(Object.hasOwn(error, "choices"), false);
  assert.match(error.error.message, /unknown.*no automatic resend/);
  assert.doesNotMatch(JSON.stringify(error), /launchSha256|stdout|claimFile|requestSha256/);
});

for (const field of ["requestId", "requestSha256", "model"]) test(`stale or foreign active ${field} cannot settle a request`, t => {
  const f = fixture(t), value = field === "requestSha256" ? hash("other") : "foreign";
  assert.equal(f.read({ [field === "requestId" ? "id" : field]: value }), null);
});

for (const field of ["taskId", "callId", "stageId", "epoch", "dispatchToken", "launchSha256", "completionSha256", "identityKey"]) {
  test(`a changed ${field} must still match the actual exclusive claim`, t => {
    const f = fixture(t);
    f.failure.binding = { ...f.binding, [field]: field === "epoch" ? 2 : field.endsWith("Sha256") ? hash("other") : `${f.binding[field]}changed` };
    fs.writeFileSync(f.failureFile, bytes(f.failure));
    assert.equal(f.read(), null); assert.equal(fs.existsSync(f.failureFile), true);
  });
}

for (const mode of ["malformed", "oversize", "extra-science", "claim-hash", "claim-token", "claim-missing", "answer-claim", "claim-directory", "sidecar-directory", "hardlink"]) {
  test(`invalid ${mode} failure stays evidence and does not throw or end a foreign wait`, t => {
    const f = fixture(t);
    if (mode === "malformed") fs.writeFileSync(f.failureFile, "{");
    else if (mode === "oversize") fs.writeFileSync(f.failureFile, "x".repeat(RELAY_FAILURE_MAX_BYTES + 1));
    else if (mode === "extra-science") { f.failure.stdout = "must never be relayed"; fs.writeFileSync(f.failureFile, bytes(f.failure)); }
    else if (mode === "claim-hash") fs.appendFileSync(f.claimFile, " ");
    else if (mode === "claim-token") { f.failure.claimToken = randomUUID(); fs.writeFileSync(f.failureFile, bytes(f.failure)); }
    else if (mode === "claim-missing") fs.unlinkSync(f.claimFile);
    else if (mode === "answer-claim") { fs.writeFileSync(f.claimFile, bytes({ ...f.claim, schemaVersion: "lightweight-blind-publish-claim-v1", kind: "answer" }));
      f.failure.claimSha256 = hash(fs.readFileSync(f.claimFile)); fs.writeFileSync(f.failureFile, bytes(f.failure)); }
    else if (mode === "claim-directory") { fs.unlinkSync(f.claimFile); fs.mkdirSync(f.claimFile); }
    else if (mode === "sidecar-directory") { fs.unlinkSync(f.failureFile); fs.mkdirSync(f.failureFile); }
    else fs.linkSync(f.failureFile, path.join(f.root, "another-link"));
    assert.doesNotThrow(() => assert.equal(f.read(), null));
  });
}

test("the existing wx publication gate has only one winner and never overwrites a claim", t => {
  const f = fixture(t), original = fs.readFileSync(f.claimFile);
  assert.throws(() => fs.writeFileSync(f.claimFile, "answer claim", { flag: "wx" }), { code: "EEXIST" });
  assert.deepEqual(fs.readFileSync(f.claimFile), original);
  assert.throws(() => fs.writeFileSync(f.failureFile, bytes(f.failure), { flag: "wx" }), { code: "EEXIST" });
});

test("valid notification settles the original wait without file deletion or deadline extension", async t => {
  const f = fixture(t), controller = new AbortController(); let clock = 0, waits = 0;
  const result = await waitForLiveRelayResponseFile({ responsePath: f.responsePath, deadlineAtMs: 100, pollMs: 10,
    signal: controller.signal, nowMs: () => clock, delay: async ms => { waits++; clock += ms; }, readFailure: f.read });
  assert.equal(result.status, "author_failed"); assert.equal(waits, 0); assert.equal(clock, 0);
  assert.equal(fs.existsSync(f.failureFile), true);
});

test("simultaneous valid answer/failure is a conflict, not an arbitrary terminal choice", async t => {
  const f = fixture(t); fs.writeFileSync(f.responsePath, "possibly published answer"); let clock = 0;
  assert.equal(f.read().conflict, true);
  const result = await waitForLiveRelayResponseFile({ responsePath: f.responsePath, deadlineAtMs: 800, pollMs: 10,
    signal: new AbortController().signal, nowMs: () => clock, delay: async ms => { clock += ms; }, readFailure: f.read });
  assert.deepEqual(result, { status: "terminal_conflict" }); assert.equal(clock, 0);
  assert.equal(fs.readFileSync(f.responsePath, "utf8"), "possibly published answer"); assert.equal(fs.existsSync(f.failureFile), true);
});

test("a failure appearing during answer stability does not steal or deliver that conflicting answer", async t => {
  const f = fixture(t), sidecar = fs.readFileSync(f.failureFile); fs.unlinkSync(f.failureFile);
  fs.writeFileSync(f.responsePath, "possibly published answer"); let clock = 0;
  const result = await waitForLiveRelayResponseFile({ responsePath: f.responsePath, deadlineAtMs: 800, pollMs: 10,
    signal: new AbortController().signal, nowMs: () => clock, delay: async ms => { clock += ms; if (clock === 250) fs.writeFileSync(f.failureFile, sidecar); }, readFailure: f.read });
  assert.deepEqual(result, { status: "terminal_conflict" }); assert.equal(clock, 500);
});

test("abort and expired deadline win even over a valid technical notification", async t => {
  const f = fixture(t), controller = new AbortController(); controller.abort();
  for (const [signal, now, status] of [[controller.signal, 0, "aborted"], [new AbortController().signal, 100, "timeout"]]) {
    assert.deepEqual(await waitForLiveRelayResponseFile({ responsePath: f.responsePath, deadlineAtMs: 100, pollMs: 10,
      signal, nowMs: () => now, delay: async () => assert.fail("no wait"), readFailure: f.read }), { status });
  }
});
