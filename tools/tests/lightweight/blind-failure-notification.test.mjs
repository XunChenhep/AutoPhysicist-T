// Actual production command bodies with explicit synthetic admission ports and
// owned real files. The separate failed-process tests exercise the actual proof
// reader; no historic task, provider, Native process or relay service is used.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";
import * as common from "../../lightweight/blind/common.mjs";
import * as protocol from "../../lightweight/blind/relayFailure.mjs";

const source = await fs.readFile(new URL("../../lightweight/blind/run.mjs", import.meta.url), "utf8");
function productionBody(name, endMarker, ports) {
  const start = source.indexOf(`async function ${name}(`), end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start);
  return Function(...Object.keys(ports), `return (${source.slice(start, end)});`)(...Object.values(ports));
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "blind-notify-neutral-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, "run"), relay = path.join(root, "relay"), tasks = path.join(root, "tasks"), req = "req-0001";
  const taskId = "lw-00000000-0000-4000-8000-000000000001", callId = "call-00000000-0000-4000-8000-000000000001";
  const folder = path.join(dir, "state", req), task = path.join(tasks, taskId), call = path.join(task, "calls", callId);
  for (const directory of [folder, call, path.join(task, "run"), path.join(task, "service/timers"), ...["inbox", "outbox", "done"].map(name => path.join(relay, name))])
    await fs.mkdir(directory, { recursive: true });
  const text = "SYNTHETIC transport request, not research.\n", model = "fixture-model", relayId = "12345";
  const inboxFile = path.join(relay, "inbox", `req-${relayId}.json`), artifact = common.jsonBytes({ id: relayId, relayModel: model, requestedModel: model,
    request: { messages: [{ role: "user", content: text }] } });
  await fs.writeFile(inboxFile, artifact);
  const identity = { label: req, modelIdentity: { truthful: true }, identityKey: `${taskId}:${callId}:${common.sha256(text)}`,
    prompt: { sha256: common.sha256(text) }, relay: { id: relayId, requestName: `req-${relayId}.json`, inboxFile, inboxSha256: common.sha256(artifact) },
    engine: { taskId, callId, stageId: "synthetic_stage" } };
  const put = (file, value) => fs.writeFile(file, common.jsonBytes(value));
  await put(path.join(folder, "identity.json"), identity); await put(path.join(folder, "codex.launch.claim.json"), {});
  await put(path.join(folder, "codex.failure.json"), { failed: true }); await fs.writeFile(path.join(folder, "request.txt"), text);
  await fs.writeFile(path.join(call, "request.md"), text);
  const meta = { callId, stageId: "synthetic_stage", status: "sent", model: { id: model } };
  const state = { openCall: { callId }, position: { stageId: "synthetic_stage" }, machine: { kind: "executing", activity: "model_call" } };
  const ctl = { auto: true, request: "none" }, timer = { callId, ended: null, endedAt: null, deadlineAt: new Date(Date.now() + 60_000).toISOString() };
  const save = async () => { await put(path.join(call, "meta.json"), meta); await put(path.join(task, "run/state.json"), state);
    await put(path.join(task, "control.json"), ctl); await put(path.join(task, "service/timers", `${callId}.json`), timer); };
  await save();
  const run = { dir, config: { relayModel: model, relayRuntime: relay, relayOrigin: "http://127.0.0.1:1", tasksRoot: tasks }, latestEpoch: 1,
    requests: new Map([[req, { state: "dispatched", claims: 1 }]]), chain: [
      { action: "codex_launch_rejected", evidence: { [`state/${req}/codex.failure.json`]: "synthetic" } },
      { action: "codex_launch_reserved", evidence: { [`state/${req}/codex.launch.claim.json`]: "synthetic" } }] };
  const proof = { files: new Map([["launch.json", Buffer.from("bound synthetic launch")], ["completion.json", Buffer.from("bound synthetic failure")]]) };
  let checks = 0, appendCount = 0;
  const ports = { ...common, ...protocol, fs, path, randomUUID,
    loadRun: async () => run, requireEpoch: (_run, epoch) => assert.equal(epoch, 1), requestOf: (_run, label) => run.requests.get(label),
    stateDir: (parent, label) => path.join(parent, "state", label), isCodexRun: () => true,
    claims: async () => [{ value: { token: "00000000-0000-4000-8000-000000000009" } }], loadRunCodexProfile: async () => ({}),
    readCodexFailedAuthorEvidence: async () => { checks++; return proof; },
    relayTargets: (_config, id) => ({ outbox: path.join(relay, "outbox", `resp-${id}.txt`), done: path.join(relay, "done", `resp-${id}.txt`) }),
    assertLive: async () => true, REQUEST_COPY: "request.txt",
    appendChain: async (_run, value) => { appendCount++; run.chain.push(value); }, evidence: async (_run, keys) => Object.fromEntries(await Promise.all(keys.map(async key => [key, common.sha256(await fs.readFile(path.join(dir, key)))]))) };
  const notify = () => productionBody("notifyCodexFailureCommand", "\nexport const notifyCodexFailure", ports)(dir, { epoch: 1, req });
  return { root, dir, folder, relay, task, call, req, identity, meta, state, ctl, timer, save, put, ports, run, notify,
    checks: () => checks, appends: () => appendCount, claimFile: path.join(folder, "publish.claim.json"),
    failureFile: path.join(relay, "outbox", protocol.relayFailureName(relayId)) };
}

test("actual notification command uses one shared wx gate, rechecks proof, and duplicate needs the exact retained receipt and sidecar", async t => {
  const f = await fixture(t);
  assert.deepEqual(await f.notify(), { notified: true, code: protocol.RELAY_FAILURE_CODE });
  assert.equal(f.checks(), 2); assert.equal(f.appends(), 1);
  const original = await fs.readFile(f.failureFile);
  assert.deepEqual(await f.notify(), { notified: true, alreadyNotified: true, code: protocol.RELAY_FAILURE_CODE });
  assert.deepEqual(await fs.readFile(f.failureFile), original); assert.equal(f.appends(), 1);
  await fs.appendFile(f.failureFile, " ");
  await assert.rejects(f.notify(), error => error.code === "TERMINAL_PUBLICATION_CLAIMED");
  assert.equal(await common.exists(path.join(f.folder, "answer.txt")), false);
});

for (const mode of ["answer", "extraction", "receipt", "partial", "staging", "stop", "expired", "received", "other-call", "prompt-changed", "foreign-model", "unretained"]) {
  test(`actual notification refuses ${mode} before claiming or creating a technical sidecar`, async t => {
    const f = await fixture(t);
    if (mode === "answer") await fs.writeFile(path.join(f.folder, "answer.txt"), "possible answer");
    else if (mode === "extraction") await f.put(path.join(f.folder, "extraction.json"), {});
    else if (mode === "receipt") f.meta.receipt = {};
    else if (mode === "partial") await fs.writeFile(path.join(f.call, "partial-answer.txt"), "possible partial response");
    else if (mode === "staging") await fs.writeFile(path.join(f.relay, "outbox", ".blind-unknown.pending"), "unknown publication");
    else if (mode === "stop") f.ctl.request = "stop";
    else if (mode === "expired") f.timer.deadlineAt = "2020-01-01T00:00:00Z";
    else if (mode === "received") f.meta.status = "received";
    else if (mode === "other-call") f.state.openCall.callId = "other";
    else if (mode === "prompt-changed") await fs.appendFile(path.join(f.call, "request.md"), "changed");
    else if (mode === "foreign-model") f.meta.model.id = "foreign";
    else f.run.chain = f.run.chain.filter(item => item.action !== "codex_launch_rejected");
    await f.save(); await assert.rejects(f.notify());
    assert.equal(await common.exists(f.claimFile), false); assert.equal(await common.exists(f.failureFile), false);
  });
}

test("answer preparation appearing just after the failure gate is retained, never stolen", async t => {
  const f = await fixture(t), write = f.ports.writeJsonExclusive;
  f.ports.writeJsonExclusive = async (file, value) => { await write(file, value); if (file === f.claimFile) await fs.writeFile(path.join(f.folder, "answer.txt"), "possible answer"); };
  await assert.rejects(f.notify(), error => error.code === "PUBLICATION_OUTCOME_UNKNOWN");
  assert.equal(await common.exists(f.claimFile), true); assert.equal(await common.exists(f.failureFile), false);
  assert.equal(await fs.readFile(path.join(f.folder, "answer.txt"), "utf8"), "possible answer");
});

test("crash after sidecar but before receipt stays uncertain and is never automatically republished", async t => {
  const f = await fixture(t); await f.notify();
  await fs.unlink(path.join(f.folder, "failure-notification.receipt.json")); const original = await fs.readFile(f.failureFile);
  await assert.rejects(f.notify(), error => error.code === "TERMINAL_PUBLICATION_CLAIMED");
  assert.deepEqual(await fs.readFile(f.failureFile), original); assert.equal(f.appends(), 1);
});

test("failure and unknown terminal claims forbid ordinary publish before any author-copy/answer side effect, including --reclaim", async t => {
  for (const schemaVersion of [protocol.FAILURE_CLAIM_SCHEMA, "future-terminal-kind"]) {
    const f = await fixture(t); let prepared = false;
    await f.put(f.claimFile, { schemaVersion, kind: "technical_failure" });
    const publish = productionBody("publishCommand", "\nexport const publish =", { ...f.ports,
      publishCodexAuthor: async () => { prepared = true; throw new Error("must not prepare an answer"); } });
    await assert.rejects(publish(f.dir, { epoch: 1, req: f.req, reclaimReason: "not a bypass" }), error => error.code === "TERMINAL_PUBLICATION_CLAIMED");
    assert.equal(prepared, false); assert.equal(await common.exists(path.join(f.folder, "answer.txt")), false);
  }
});
