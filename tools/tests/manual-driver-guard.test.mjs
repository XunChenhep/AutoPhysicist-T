import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import test from "node:test";
import { parseRequestIdentity, prepareManualDriver, submitManualDriver, releaseManualDriver,
  readLiveSnapshot, runManualDriverGuard } from "../manual-driver-guard.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const expected = { sessionId: "v4-guard-fixture", attemptId: "attempt-1", inputFingerprint: "a".repeat(64) };
const now = 2_000_000;
function sourceRequest(stageId = "source_formula_ledger") {
  // Ordinary source JSON deliberately has no lossless envelope. Past drivers guessed its stage incorrectly.
  const prompt = `Source Ledger instruction\nREQUEST_BINDING ${JSON.stringify({ stageId, inputFingerprint: expected.inputFingerprint })}\n`
    + 'ACCEPTED_UPSTREAM_JSON [{"id":"digest","content":{"status":"ready"}}]';
  const metadata = { schemaVersion: "v4-manual-request-export-v1", ...expected, stageId, promptSha256: hash(prompt),
    preparedInput: { prompt, promptSha256: hash(prompt) }, requestDeadlineAt: now + 10_000, sessionDeadlineAt: now + 20_000 };
  const record = { id: "123456", relayModel: "codex-live", request: { messages: [{ role: "user", content: prompt }] },
    waitPolicy: { finalDeadlineAtMs: now + 15_000 } };
  return { record, metadata };
}
async function fixture(run) {
  // The runner may report its trusted temporary directory via a Windows alias.
  const tempRoot = await fs.realpath(os.tmpdir());
  const root = await fs.mkdtemp(path.join(tempRoot, "ap-manual-driver-guard-"));
  const runtime = path.join(root, "relay"), builder = path.join(root, "answer-builder.mjs");
  await Promise.all(["inbox", "outbox", "done"].map(name => fs.mkdir(path.join(runtime, name), { recursive: true })));
  const { record, metadata } = sourceRequest();
  record.responseInstructions = { path: path.join(runtime, "outbox", "resp-123456.txt") };
  const requestPath = path.join(runtime, "inbox", "req-123456.json"), responsePath = path.join(root, "draft.json");
  await Promise.all([
    fs.writeFile(builder, "// immutable builder v1\n"), fs.writeFile(path.join(root, "workflow-definition.json"), '{"version":"fixture"}\n'),
    fs.writeFile(requestPath, JSON.stringify(record)), fs.writeFile(responsePath, JSON.stringify({ schemaVersion: "autophysicist-v4-stage-result-v1",
      stageId: metadata.stageId, inputFingerprint: expected.inputFingerprint, artifacts: [{ kind: "source_formula_ledger", content: { note: "Author draft, not scientific acceptance" } }] }) + "\n"),
  ]);
  const snapshot = { session: { id: expected.sessionId, activeAttemptId: expected.attemptId, stageId: metadata.stageId, status: "paused",
    terminal: null, attempts: [{ id: expected.attemptId, stageId: metadata.stageId, inputFingerprint: expected.inputFingerprint, status: "waiting_manual" }] },
  request: metadata, health: { ok: true, role: "backend", service: "autophysicist", projectRoot: root,
    releaseContract: { fingerprint: "b".repeat(64), sourceFingerprint: "c".repeat(64) } },
  relay: { mode: "human_in_the_loop", model: "codex-live", runtimeRoot: runtime, pending: ["req-123456.json"], orphaned: [] } };
  const dependencies = { now: () => now, readLive: async () => structuredClone(snapshot) };
  const options = { projectRoot: root, requestPath, expected, builderPath: builder, sourceVersion: "fixture-v1" };
  try { await run({ root, runtime, builder, record, snapshot, dependencies, options, requestPath, responsePath }); }
  finally { await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
}
const hasCode = code => error => error.code === code;
async function noResponse(f) { await assert.rejects(fs.stat(path.join(f.runtime, "outbox", "resp-123456.txt")), { code: "ENOENT" }); }

test("ordinary Source Ledger metadata routes without requiring or decoding a lossless envelope", () => {
  const { record, metadata } = sourceRequest();
  assert.deepEqual(parseRequestIdentity(record, metadata, expected), { ...expected, stageId: "source_formula_ledger", promptSha256: metadata.promptSha256 });
  assert.equal(parseRequestIdentity(metadata, metadata, expected).stageId, "source_formula_ledger");
});

test("structured meta and REQUEST_BINDING disagreement refuses rather than guessing a stage", () => {
  const { record, metadata } = sourceRequest();
  record.meta = { ...expected, stageId: "programming_plan" };
  assert.throws(() => parseRequestIdentity(record, metadata, expected), hasCode("BINDING_CONFLICT"));
  delete record.meta;
  record.request.messages[0].content += `\nREQUEST_BINDING ${JSON.stringify({ stageId: "programming_plan" })}`;
  assert.throws(() => parseRequestIdentity(record, metadata, expected), hasCode("INVALID_BINDING"));
});

test("wrong explicit session or fingerprint cannot take an otherwise valid request", async () => fixture(async f => {
  await assert.rejects(prepareManualDriver({ ...f.options, expected: { ...expected, sessionId: "v4-other" } }, f.dependencies), hasCode("BINDING_CONFLICT"));
  await assert.rejects(prepareManualDriver({ ...f.options, expected: { ...expected, inputFingerprint: "d".repeat(64) } }, f.dependencies), hasCode("BINDING_CONFLICT"));
  await noResponse(f);
}));

test("preparation only freezes identities; successful submit publishes authored bytes exactly once", async () => fixture(async f => {
  const before = await fs.readFile(f.responsePath), prepared = await prepareManualDriver(f.options, f.dependencies);
  assert.equal(prepared.researchAdvanced, false);
  await noResponse(f);
  const receipt = await submitManualDriver({ ticketPath: prepared.ticketPath, responsePath: f.responsePath }, f.dependencies);
  assert.equal(receipt.deliveredToRelay, true);
  assert.equal(receipt.scientificAcceptance, false);
  assert.equal(receipt.responseSha256, hash(before));
  assert.deepEqual(await fs.readFile(receipt.responsePath), before);
  assert.deepEqual(await fs.readFile(f.responsePath), before);
  await assert.rejects(submitManualDriver({ ticketPath: prepared.ticketPath, responsePath: f.responsePath }, f.dependencies), hasCode("ALREADY_ANSWERED"));
  const released = await releaseManualDriver({ ticketPath: prepared.ticketPath, reason: "Fixture publication complete; no consumer remains." });
  assert.equal(released.researchAdvanced, false);
  assert.deepEqual(await fs.readFile(receipt.responsePath), before);
}));

test("one session has a single exclusive lease even across simultaneous preparers", async () => fixture(async f => {
  const results = await Promise.allSettled([prepareManualDriver(f.options, f.dependencies), prepareManualDriver(f.options, f.dependencies)]);
  assert.equal(results.filter(item => item.status === "fulfilled").length, 1);
  assert.equal(results.find(item => item.status === "rejected").reason.code, "LEASE_CONFLICT");
  await noResponse(f);
}));

test("two consumers of the same ticket cannot race two publications", async () => fixture(async f => {
  const prepared = await prepareManualDriver(f.options, f.dependencies);
  const options = { ticketPath: prepared.ticketPath, responsePath: f.responsePath };
  const results = await Promise.allSettled([submitManualDriver(options, f.dependencies), submitManualDriver(options, f.dependencies)]);
  assert.equal(results.filter(item => item.status === "fulfilled").length, 1);
  assert.ok(["CONCURRENT_SUBMIT", "ALREADY_ANSWERED"].includes(results.find(item => item.status === "rejected").reason.code));
  assert.deepEqual(await fs.readFile(path.join(f.runtime, "outbox", "resp-123456.txt")), await fs.readFile(f.responsePath));
}));

test("explicit release refuses an in-flight consumer and cannot race a replacement lease", async () => fixture(async f => {
  const prepared = await prepareManualDriver(f.options, f.dependencies);
  let reached, proceed;
  const atFinalCheck = new Promise(resolve => { reached = resolve; });
  const continueCheck = new Promise(resolve => { proceed = resolve; });
  let reads = 0;
  const publishing = submitManualDriver({ ticketPath: prepared.ticketPath, responsePath: f.responsePath }, {
    ...f.dependencies, readLive: async () => { reads += 1; if (reads === 2) { reached(); await continueCheck; } return structuredClone(f.snapshot); },
  });
  await atFinalCheck;
  await assert.rejects(releaseManualDriver({ ticketPath: prepared.ticketPath, reason: "Do not release an active consumer." }), hasCode("CONSUMER_ACTIVE"));
  await assert.rejects(prepareManualDriver(f.options, f.dependencies), hasCode("LEASE_CONFLICT"));
  proceed(); await publishing;
  assert.equal((await releaseManualDriver({ ticketPath: prepared.ticketPath, reason: "Consumer completed." })).released, true);
}));

test("release during passive submit checks wins the same gate and prevents late publication", async () => fixture(async f => {
  const prepared = await prepareManualDriver(f.options, f.dependencies);
  let reached, proceed;
  const atCheck = new Promise(resolve => { reached = resolve; });
  const continueCheck = new Promise(resolve => { proceed = resolve; });
  const publishing = submitManualDriver({ ticketPath: prepared.ticketPath, responsePath: f.responsePath }, {
    ...f.dependencies, readLive: async () => { reached(); await continueCheck; return structuredClone(f.snapshot); },
  });
  await atCheck;
  assert.equal((await releaseManualDriver({ ticketPath: prepared.ticketPath, reason: "Relinquish before publication claim." })).released, true);
  proceed();
  await assert.rejects(publishing, hasCode("CONCURRENT_SUBMIT"));
  await noResponse(f);
}));

test("builder modification after preparation stops before any outbox publication", async () => fixture(async f => {
  const prepared = await prepareManualDriver(f.options, f.dependencies);
  await fs.appendFile(f.builder, "// changed while the driver was waiting\n");
  await assert.rejects(submitManualDriver({ ticketPath: prepared.ticketPath, responsePath: f.responsePath }, f.dependencies), hasCode("SOURCE_CHANGED"));
  await noResponse(f);
}));

test("explicit builder dependency and backend release version are both frozen", async () => fixture(async f => {
  const dependency = path.join(f.root, "source-input.json"); await fs.writeFile(dependency, '{"value":1}');
  const prepared = await prepareManualDriver({ ...f.options, sourcePaths: [dependency] }, f.dependencies);
  f.snapshot.health.releaseContract.sourceFingerprint = "e".repeat(64);
  await assert.rejects(submitManualDriver({ ticketPath: prepared.ticketPath, responsePath: f.responsePath }, f.dependencies), hasCode("SOURCE_CHANGED"));
  f.snapshot.health.releaseContract.sourceFingerprint = "c".repeat(64);
  await fs.writeFile(dependency, '{"value":2}');
  await assert.rejects(submitManualDriver({ ticketPath: prepared.ticketPath, responsePath: f.responsePath }, f.dependencies), hasCode("SOURCE_CHANGED"));
  await noResponse(f);
}));

test("old attempt, stale fingerprint, user pause and orphaned inbox are refused", async () => fixture(async f => {
  const prepared = await prepareManualDriver(f.options, f.dependencies), options = { ticketPath: prepared.ticketPath, responsePath: f.responsePath };
  f.snapshot.session.activeAttemptId = "attempt-2";
  await assert.rejects(submitManualDriver(options, f.dependencies), hasCode("INACTIVE_REQUEST"));
  f.snapshot.session.activeAttemptId = expected.attemptId;
  f.snapshot.request.inputFingerprint = "d".repeat(64);
  await assert.rejects(submitManualDriver(options, f.dependencies), hasCode("BINDING_CONFLICT"));
  f.snapshot.request.inputFingerprint = expected.inputFingerprint;
  f.snapshot.session.forwardOperatorPaused = true;
  await assert.rejects(submitManualDriver(options, f.dependencies), hasCode("INACTIVE_REQUEST"));
  f.snapshot.session.forwardOperatorPaused = false;
  f.snapshot.relay.pending = []; f.snapshot.relay.orphaned = ["req-123456.json"];
  await assert.rejects(submitManualDriver(options, f.dependencies), hasCode("INACTIVE_RELAY"));
  await noResponse(f);
}));

test("expired request and conflicting authored response cannot be sent or rewritten", async () => fixture(async f => {
  const prepared = await prepareManualDriver(f.options, f.dependencies), options = { ticketPath: prepared.ticketPath, responsePath: f.responsePath };
  f.snapshot.request.requestDeadlineAt = now;
  await assert.rejects(submitManualDriver(options, f.dependencies), hasCode("EXPIRED_REQUEST"));
  f.snapshot.request.requestDeadlineAt = now + 10_000;
  const wrong = '{"stageId":"programming_plan","inputFingerprint":"' + expected.inputFingerprint + '"}\n';
  await fs.writeFile(f.responsePath, wrong);
  await assert.rejects(submitManualDriver(options, f.dependencies), hasCode("BINDING_CONFLICT"));
  assert.equal(await fs.readFile(f.responsePath, "utf8"), wrong);
  await noResponse(f);
}));

test("a request or builder change during final live recheck leaves a claim and no answer", async () => fixture(async f => {
  const prepared = await prepareManualDriver(f.options, f.dependencies);
  let reads = 0;
  const dependencies = { ...f.dependencies, readLive: async () => {
    reads += 1;
    if (reads === 2) await fs.appendFile(f.builder, "// final-boundary change\n");
    return structuredClone(f.snapshot);
  } };
  await assert.rejects(submitManualDriver({ ticketPath: prepared.ticketPath, responsePath: f.responsePath }, dependencies), hasCode("SOURCE_CHANGED"));
  await noResponse(f);
  assert.ok((await fs.readdir(path.dirname(prepared.ticketPath))).some(name => name.endsWith(".submission.json")));
}));

test("relay request bytes cannot be replaced after preparation", async () => fixture(async f => {
  const prepared = await prepareManualDriver(f.options, f.dependencies);
  await fs.appendFile(f.requestPath, "\n");
  await assert.rejects(submitManualDriver({ ticketPath: prepared.ticketPath, responsePath: f.responsePath }, f.dependencies), hasCode("STALE_REQUEST"));
  await noResponse(f);
}));

test("tampered ticket and unknown/duplicate CLI options fail closed", async () => fixture(async f => {
  const prepared = await prepareManualDriver(f.options, f.dependencies);
  const ticket = JSON.parse(await fs.readFile(prepared.ticketPath, "utf8")); ticket.expected.attemptId = "attempt-2";
  await fs.writeFile(prepared.ticketPath, JSON.stringify(ticket));
  await assert.rejects(submitManualDriver({ ticketPath: prepared.ticketPath, responsePath: f.responsePath }, f.dependencies), hasCode("LEASE_CONFLICT"));
  await assert.rejects(runManualDriverGuard(["resume"]), hasCode("INVALID_COMMAND"));
  await assert.rejects(runManualDriverGuard(["submit", "--ticket", "one", "--ticket", "two", "--response", "draft"]), hasCode("INVALID_OPTION"));
  await assert.rejects(runManualDriverGuard(["submit", "--ticket", "one"]), hasCode("INVALID_OPTION"));
  assert.equal((await runManualDriverGuard(["--help"])).usage.length, 3);
  await noResponse(f);
}));

test("production state reader uses only four passive GET endpoints and rejects external origins", async () => {
  const originalFetch = globalThis.fetch, observed = [];
  globalThis.fetch = async (url, options) => { observed.push({ url, options }); return new Response("{}", { status: 200 }); };
  try {
    await readLiveSnapshot({ backendOrigin: "http://127.0.0.1:8788", relayOrigin: "http://127.0.0.1:9803", expected });
    assert.equal(observed.length, 4);
    assert.ok(observed.every(item => item.options.method === "GET" && item.options.redirect === "error"));
    assert.deepEqual(observed.map(item => new URL(item.url).pathname).sort(), ["/__status", "/api/health",
      `/api/v4/sessions/${expected.sessionId}`, `/api/v4/sessions/${expected.sessionId}/manual-request`].sort());
    await assert.rejects(readLiveSnapshot({ backendOrigin: "https://example.com", relayOrigin: "http://127.0.0.1:9803", expected }), hasCode("INVALID_ORIGIN"));
    assert.equal(observed.length, 4);
  } finally { globalThis.fetch = originalFetch; }
});
