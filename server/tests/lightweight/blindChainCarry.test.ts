// M11a part B: the chained carry of plan M11a item 7 (as revised in the M10b preparation and by owner decision H1 (b)), on run-02's
// real shape, offline (blind-procedure.md section 14): run-01 -> run-02 -> run-03 with the real engine, the real relay (127.0.0.1,
// port from port 0), the harness and scripted Plan authors. The second instance continues the carried task: the reading version of
// the carried stage (made by an older renderer: F8) is regenerated and its delivery without fileSha256 gets its engine baseline (F10),
// both checked by verify-first-call; its first request is closed (the author's transcript chained with the close, H4) and its
// in-flight call retired with blind.mjs control (stop, resume, Auto, exit retry_after_check: H3/H11), the stage is asked again and
// answered; a linked run is made and archived; its latest audit-final does not pass (the closed request) but passes except for it
// (passedExceptClosed). The third carry then takes the calls of both levels (the first level's through the second run's manifest, the
// closed call as it is) and is refused by name when a manifest, a record or a call directory does not agree; a record made before
// audit rules v12 is accepted by the same rule, derived. The earlier instances and blind runs are only read. No model is called.
// M11a review fix batch 9: run-02's operator events are each accounted for by the control that caused it (finding idx 21); the F10 check
// fails on a forged or missing first baseline (finding idx 26); a fourth instance planned from run-03 names, on every hop, the level
// whose request bound each call (boundBy, finding idx 23).
// M11a review fix batch 10 (findings idx 18, 19): run-02's closed author is req-0011's shape (a hand-back cut by the classifier), which its
// audit-final audits and finds clean and forcing the close; the carry reads that audit from the record, refuses a record that found the
// closed author not clean, and carries a close whose authors a record did not audit (run-02's real v11 record) only when the owner accepts
// it by name (--accept-closed-unaudited), which names nothing else.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import net, { type AddressInfo } from "node:net";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { BACKEND_RELEASE_CONTRACT } from "../../src/services/releaseContract.js";
import { READING_VERSION_RENDERER } from "../../src/lightweight/render/readingVersion.js";
import {
  BLIND_MODEL, blindUrl, constructedTaskInput, loadBlind, PREPARE_CLI, readAllParts, relayInbox, relayService, startRelay, waitForInbox, writeTranscript,
} from "./helpers/blindHarness.js";
import { cutHandbackAuthor } from "./helpers/blindHandback.js";
import { lightweightApp, listen } from "./helpers/lightweightHttp.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results (and the records read in the tests below) are JSON of many shapes */
const { run: harness } = await loadBlind();
const carry = await import(blindUrl("carry.mjs")) as {
  planCarry(options: Record<string, unknown>, inject?: Record<string, unknown>): Promise<any>; copyCarry(plan: any, target: string, inject?: Record<string, unknown>): Promise<any>;
  carryOptions(options: Record<string, unknown>): any;
  writeCarryManifest(plan: any, copied: any, target: string, options?: { deployedRenderer?: string | null }): Promise<any>;
};
const carriedModule = await import(blindUrl("carried.mjs")) as {
  loadCarriedCalls(config: unknown): Promise<any>; recordedEarlierLevels?(carried: any): any[]; recordedEarlierLevelProblems(records: any[]): Promise<any[]>;
};
const controlModule = await import(blindUrl("control.mjs")) as { control(options: Record<string, unknown>, inject?: { backendOrigin?: string }): Promise<any> };
const prepareModule = await import(blindUrl("prepare-run.mjs")) as { verifyFirstCall(options: { target: string; task: string }): Promise<any> };
const RECORDS = ".lightweight-instance";
// The reading-version renderer this build deploys (v3 until M13a B0, v4 since) and an earlier one the carry finds stale.
const V2 = "lightweight-reading-v2", DEPLOYED = READING_VERSION_RENDERER;
const quiet = { isListening: async () => false, reparsePoints: async () => [] as string[] };
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const exists = (file: string) => fs.lstat(file).then(() => true, () => false);

async function freePort(): Promise<number> {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

/** Every entry below root without following links: files with size, sha256 and mtime, directories, links. */
async function snapshot(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (directory: string, prefix: string) => {
    for (const name of (await fs.readdir(directory)).sort()) {
      const full = path.join(directory, name), rel = prefix ? `${prefix}/${name}` : name;
      const info = await fs.lstat(full);
      if (info.isSymbolicLink()) out.set(rel, `link ${await fs.readlink(full)}`);
      else if (info.isDirectory()) { out.set(rel, "dir"); await walk(full, rel); }
      else out.set(rel, `file ${info.size} ${sha256(await fs.readFile(full))} ${info.mtimeMs}`);
    }
  };
  await walk(root, "");
  return out;
}

async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) assert.fail(`Timed out waiting for ${what}.`);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8"));
const stageDir = async (task: string, kind: "stages" | "presentations", stageId: string) => {
  const name = (await fs.readdir(path.join(task, kind))).find(entry => entry.replace(/^\d+-/, "") === stageId);
  assert.ok(name, `${kind} of ${stageId}`);
  return path.join(task, kind, name);
};
/** The current attempt of a stage's reading version (presentations/<NN-stage>/status.json). */
const currentReading = async (task: string, stageId: string) => {
  const status = await readJson(path.join(await stageDir(task, "presentations", stageId), "status.json")).catch(() => null);
  return status?.attempts?.find((item: { attemptId: string }) => item.attemptId === status?.current?.attemptId) ?? null;
};
/** The request files of a relay inbox, by id. */
const inboxIds = async (runtime: string) => (await fs.readdir(path.join(runtime, "inbox")).catch(() => [] as string[])).filter(name => /^req-\d+\.json$/.test(name)).map(name => name.slice(4, -5));

/** A lightweight service of an instance behind the real routes, with the health route verify and control read, on a port from port 0. */
async function instanceApp(t: TestContext, service: ReturnType<typeof relayService>, projectRoot: string) {
  const app = express();
  app.get("/api/health", (_request, response) => { response.json({ status: "ready", projectRoot, releaseContract: { fingerprint: BACKEND_RELEASE_CONTRACT.fingerprint } }); });
  app.use(lightweightApp(service));
  const { server, base } = await listen(null, app);
  let closed = false;
  const close = async () => { if (closed) return; closed = true; server.closeAllConnections?.(); await new Promise<void>(resolve => server.close(() => resolve())); };
  t.after(close);
  return { base, port: Number(new URL(base).port), close };
}

/** The records prepare-run.mjs writes for a prepared (not dry-run) instance. */
async function preparedRecords(target: string, blindRun: string, ports: { frontend: number; backend: number; relay: number }, carryRecord: object | null = null) {
  await fs.mkdir(path.join(target, RECORDS), { recursive: true });
  await fs.writeFile(path.join(target, RECORDS, "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target, blindRun, ports,
    fingerprint: { current: BACKEND_RELEASE_CONTRACT.fingerprint }, carry: carryRecord }));
  await fs.writeFile(path.join(target, RECORDS, "deploy-record.json"), JSON.stringify({ commit: "c".repeat(40), release: { built: { fingerprint: BACKEND_RELEASE_CONTRACT.fingerprint } } }));
}

/** A scripted Plan author of a request: reads every part of its packet, then answers. */
async function author(claude: string, runDir: string, label: string, prompt: string, answer: string) {
  return writeTranscript({ subagents: path.join(claude, "session-1", "subagents"), firstUser: prompt, tools: await readAllParts(path.join(runDir, "packets", label)), finalText: answer });
}

test("M11a part B chained carry on run-02's shape: a carried run with a closed request (its call stopped by control and retried), an archived linked run and regenerated reading versions carries on to a third instance; manifests chained, the closed call carried as it is, F8 and F10 checked by verify-first-call; every level's refusal is named and nothing is written under the earlier instances", { timeout: 240_000 }, async t => {
  const root = await tempDirectory(t);

  // ---- run-01: one stage delivered through a blind run whose audit-final passed; then made to look like a 0.3.0 delivery (F8, F10).
  const first = path.join(root, "run-01"), firstBlind = path.join(root, "run-01-blind"), claude1 = path.join(root, "claude-1");
  const firstRuntime = path.join(first, "app-data", "live-api", "blind-relay");
  let taskId = "";
  {
    const relay = await startRelay(firstRuntime);
    const service = relayService(path.join(first, "app-data"), relay.origin);
    await service.start();
    try {
      const created = await service.create(constructedTaskInput("Chained carry"));
      assert.ok(created.ok, JSON.stringify(created));
      taskId = (created.value as { task: { taskId: string } }).task.taskId;
      assert.ok((await service.setBoundary(taskId, { stopAfterStageId: "reference_intake" })).ok);
      assert.ok((await service.advance(taskId, {})).ok);
      await waitForInbox(firstRuntime, 1);
      await harness.initRun(firstBlind, { relayRuntime: firstRuntime, relayOrigin: relay.origin, relayModel: BLIND_MODEL, tasksRoot: path.join(first, "app-data", "lightweight", "tasks"),
        transcriptRoots: [claude1], rotation: 5 });
      await harness.beginEpoch(firstBlind, { label: "run-01 coordinator" });
      await harness.intake(firstBlind, { epoch: 1 });
      const { spawn } = await harness.claim(firstBlind, { epoch: 1, req: "req-0001" });
      await author(claude1, firstBlind, "req-0001", spawn.prompt, "Reference intake of the synthetic note (run-01).\n");
      await harness.publish(firstBlind, { epoch: 1, req: "req-0001" });
      await service.idle(taskId);
      await harness.audit(firstBlind, { epoch: 1, req: "req-0001" });
      assert.equal((await harness.auditFinal(firstBlind)).passed, true);
      await until("run-01's reading version", async () => (await currentReading(path.join(first, "app-data", "lightweight", "tasks", taskId), "reference_intake"))?.status === "available");
    } finally { await relay.stop(); await service.idle().catch(() => undefined); service.dispose(); }
  }
  const firstTask = path.join(first, "app-data", "lightweight", "tasks", taskId);
  // As run-01's 0.3.0 deliveries were: a reading version made by renderer v2, a delivery record without fileSha256.
  const statusFile = path.join(await stageDir(firstTask, "presentations", "reference_intake"), "status.json");
  const status = await readJson(statusFile);
  await fs.writeFile(statusFile, JSON.stringify({ ...status, attempts: status.attempts.map((item: object) => ({ ...item, renderer: V2 })) }));
  const deliveryFile = path.join(await stageDir(firstTask, "stages", "reference_intake"), "delivery.json");
  const delivery = await readJson(deliveryFile);
  delete delivery.fileSha256;
  await fs.writeFile(deliveryFile, JSON.stringify(delivery));
  await preparedRecords(first, firstBlind, { frontend: await freePort(), backend: await freePort(), relay: await freePort() });
  const firstCalls = (await fs.readdir(path.join(firstTask, "calls"))).filter(name => name.startsWith("call-")).sort();

  // ---- run-02: carried from run-01 (one level), continued by the engine.
  const second = path.join(root, "run-02"), secondBlind = path.join(root, "run-02-blind"), claude2 = path.join(root, "claude-2");
  await fs.mkdir(path.join(second, "app-data"), { recursive: true });
  await fs.mkdir(path.join(second, RECORDS), { recursive: true });
  const plan1 = await carry.planCarry({ earlier: first, taskId, target: second, blindRun: secondBlind }, quiet);
  const manifest1 = await carry.writeCarryManifest(plan1, await carry.copyCarry(plan1, second, quiet), second, { deployedRenderer: DEPLOYED });
  const manifest1Record = await readJson(manifest1.file);
  const bodyPath = delivery.bodyPath as string;
  assert.deepEqual([manifest1Record.readingVersions.stale, manifest1Record.deliveryBaselines.lacking], [[{ stageId: "reference_intake", renderer: V2, status: "available" }], [bodyPath]]);
  const carriedBody = manifest1Record.deliveryBaselines.files.find((item: { path: string }) => item.path === bodyPath).carriedSha256;
  const secondRuntime = path.join(second, "app-data", "live-api", "blind-relay");
  const secondTask = path.join(second, "app-data", "lightweight", "tasks", taskId);
  const relay2 = await startRelay(secondRuntime);
  const service2 = relayService(path.join(second, "app-data"), relay2.origin, { callTimeoutMs: 90 * 60_000 });
  await service2.start();
  let linkedTask: string | undefined;
  try {
    const app = await instanceApp(t, service2, second);
    await preparedRecords(second, secondBlind, { frontend: await freePort(), backend: app.port, relay: relay2.port },
      { manifest: { file: manifest1.file, sha256: manifest1.sha256 }, calls: manifest1.calls });
    await harness.initRun(secondBlind, { relayRuntime: secondRuntime, relayOrigin: relay2.origin, relayModel: BLIND_MODEL, tasksRoot: path.join(second, "app-data", "lightweight", "tasks"),
      transcriptRoots: [claude2], rotation: 5, carriedCalls: { manifest: manifest1.file, sha256: manifest1.sha256, calls: manifest1.calls } });
    await harness.beginEpoch(secondBlind, { label: "run-02 coordinator" });
    const control = (action: string, note: string, extra: Record<string, unknown> = {}) =>
      controlModule.control({ run: secondBlind, action, task: taskId, note, ...extra }, { backendOrigin: app.base });
    // Step 0: the stop boundary and Auto through control (each an operator input with its API call), then the first request.
    await control("boundary", "stop after source_resolution_digest", { stage: "source_resolution_digest" });
    await control("auto-on", "turn Auto on");
    const [firstRequest] = await until("the first request of run-02", async () => { const ids = await inboxIds(secondRuntime); return ids.length ? ids : null; });
    // verify-first-call: the reading version of renderer v2 was not regenerated yet (F8), the engine's first baseline is the carried sha256 (F10).
    let verified = await prepareModule.verifyFirstCall({ target: second, task: taskId });
    assert.deepEqual([verified.passed, verified.checks.carriedReadingVersions, verified.checks.carriedDeliveryBaselines], [false, false, true], JSON.stringify(verified.checks));
    assert.deepEqual(verified.carriedDeliveryBaselines.files.map((item: any) => [item.path, item.engineRecord.kind, item.engineRecord.sha256]), [[bodyPath, "baseline", carriedBody]]);
    await control("regenerate", "F8: regenerate the reading version renderer v2 made", { stage: "reference_intake" });
    await until("the regenerated reading version", async () => { const current = await currentReading(secondTask, "reference_intake"); return current?.renderer === DEPLOYED && current.status === "available"; });
    verified = await prepareModule.verifyFirstCall({ target: second, task: taskId });
    assert.equal(verified.passed, true, JSON.stringify(verified.checks));

    // req-0001: taken in and claimed; its author's hand-back cannot be taken, so it is closed (H4: the author's transcript is chained).
    await harness.intake(secondBlind, { epoch: 1 });
    const one = await harness.claim(secondBlind, { epoch: 1, req: "req-0001" });
    // Review fix batch 10: req-0011's shape (its hand-back cut by the classifier: AUTHOR_HANDBACK_UNCLEAR), which forces the close.
    const closedAuthor = await cutHandbackAuthor({ subagents: path.join(claude2, "session-1", "subagents"), prompt: one.spawn.prompt, packet: path.join(secondBlind, "packets", "req-0001") });
    const closed = await harness.closeRequest(secondBlind, { epoch: 1, req: "req-0001", reason: "AUTHOR_HANDBACK_UNCLEAR (fixture of M10b req-0011)" });
    assert.deepEqual(closed.authorCopies.map((item: any) => item.file), [closedAuthor]);
    // The standard sequence that retires the closed request's call in flight (blind-procedure.md section 5): stop, resume, Auto on, exit.
    const stopped = await control("stop", "retire the in-flight call of closed req-0001: stop", { req: "req-0001" });
    assert.deepEqual([stopped.control.status, stopped.control.accepted, stopped.control.engineEvents.some((item: any) => item.kind === "user_control" && item.control === "stop")], [200, true, true]);
    const resumed = await control("resume", "retire the in-flight call of closed req-0001: resume", { req: "req-0001" });
    assert.equal(resumed.control.accepted, true, JSON.stringify(resumed.control));
    await until("the technical pause call_outcome_unknown", async () => {
      const machine = (await readJson(path.join(secondTask, "run", "state.json"))).machine;
      return machine?.kind === "technical_pause" && machine.cause === "call_outcome_unknown";
    });
    await control("auto-on", "retire the in-flight call of closed req-0001: Auto on", { req: "req-0001" });
    const exit = await control("exit", "retire the in-flight call of closed req-0001: exit retry_after_check", { exit: "retry_after_check", req: "req-0001" });
    assert.equal(exit.control.accepted, true, JSON.stringify(exit.control));
    await until("the stage asked again", async () => (await inboxIds(secondRuntime)).some(id => id !== firstRequest));

    // req-0002: the same stage asked again, answered and audited clean.
    await harness.intake(secondBlind, { epoch: 1 });
    const two = await harness.claim(secondBlind, { epoch: 1, req: "req-0002" });
    await author(claude2, secondBlind, "req-0002", two.spawn.prompt, "Source resolution digest of the synthetic note (run-02).\n");
    await harness.publish(secondBlind, { epoch: 1, req: "req-0002" });
    await until("the stage delivered at the boundary", async () => (await readJson(path.join(secondTask, "run", "state.json"))).machine?.kind === "waiting_user");
    await service2.idle(taskId);
    await harness.audit(secondBlind, { epoch: 1, req: "req-0002" });

    // A linked run after reference_intake, then archived (as run-02's lw-afb2f95e: its task stays in the tasks root).
    const preview = await service2.linkPreview(taskId, "reference_intake");
    assert.ok(preview.ok, JSON.stringify(preview));
    const linked = await service2.createLinked(taskId, { boundaryStageId: "reference_intake", boundaryDeliveredAt: (preview.value as any).preview.boundaryDeliveredAt });
    assert.ok(linked.ok, JSON.stringify(linked));
    linkedTask = (await fs.readdir(path.join(second, "app-data", "lightweight", "tasks"))).find(name => name !== taskId)!;
    await harness.recordOperatorInput(secondBlind, { kind: "linked_run", note: "linked run after reference_intake (preview and create through the service)" });
    await controlModule.control({ run: secondBlind, action: "archive", task: linkedTask, note: "archive the linked run (not chosen)" }, { backendOrigin: app.base });
    await until("the reading versions", async () => (await currentReading(secondTask, "source_resolution_digest"))?.status === "available");
    await service2.idle();

    // run-02's audit-final (services up, relay idle): not passed (req-0001 is closed), passed but for it.
    const final2 = await harness.auditFinal(secondBlind);
    assert.equal(final2.passed, false);
    assert.deepEqual(Object.entries(final2.conditions).filter(([, holds]) => !holds).map(([name]) => name), ["noClosed"], JSON.stringify(final2.perRequest.map((item: any) => item.findings)));
    assert.equal(final2.passedExceptClosed, true, JSON.stringify(final2.closedRequests));
    assert.deepEqual([final2.closedRequests[0].engineCall.status, final2.closedRequests[0].engineCall.files, final2.closedRequests[0].engineCall.resolution.exit, final2.closedRequests[0].retry.request],
      ["sent_after_stop", ["inputs.json", "meta.json", "request.md"], "retry_after_check", "req-0002"]);
    assert.deepEqual([final2.engineCalls.carried.count, final2.engineCalls.carried.unchanged], [firstCalls.length, firstCalls.length]);
    const controls = final2.operatorInputs.entries.filter((item: any) => item.control).map((item: any) => [item.kind, item.control.action, item.control.status]);
    // resume, exit and regenerate start work in the background (202); the others answer with the task view (200).
    assert.deepEqual(controls, [["boundary", "boundary", 200], ["auto_on", "auto-on", 200], ["regenerate", "regenerate", 202], ["stop", "stop", 200], ["resume", "resume", 202],
      ["auto_on", "auto-on", 200], ["exit", "exit", 202], ["archive", "archive", 200]]);
    // Review fix, batch 9 (finding idx 21): each control's record names the engine's record of it (resume and exit answer 202 and write
    // their event after the answer); the operator events of the tasks root after run-02-blind was made are accounted for once each.
    assert.deepEqual(final2.operatorInputs.entries.filter((item: any) => item.control?.operatorEvents?.length)
      .map((item: any) => [item.control.action, item.control.operatorEvents[0].kind, item.control.operatorEvents[0].control ?? item.control.operatorEvents[0].exitId]),
    [["stop", "user_control", "stop"], ["resume", "user_control", "resume"], ["exit", "exit", "retry_after_check"]]);
    const reconciliation = final2.operatorInputs.engineReconciliation;
    assert.deepEqual([final2.conditions.operatorInputsRecorded, reconciliation.events, reconciliation.accounted, reconciliation.unrecorded, reconciliation.recordedTwice, reconciliation.unknownAccounts],
      [true, 3, 3, [], [], []]);
  } finally {
    await relay2.stop();
    await service2.idle().catch(() => undefined);
    service2.dispose();
  }
  // Review fix, batch 9 (finding idx 26): the F10 check of verify-first-call fails when the engine's first baseline of a carried delivery
  // file is not the carried sha256 (the file was changed between the carry and the engine's first check) and when there is none. Forged
  // in the task's run/edits.jsonl with the instance stopped, then restored: only carriedDeliveryBaselines turns, with the file's agrees.
  // (Before, only the passing case was tested: the check turned always true was not caught.)
  {
    const editsFile = path.join(secondTask, "run", "edits.jsonl");
    const editsBytes = await fs.readFile(editsFile);
    const lines = editsBytes.toString("utf8").split("\n");
    const ofBody = lines.map((line, index) => (line.trim() && JSON.parse(line).path === bodyPath ? index : -1)).filter(index => index >= 0);
    assert.equal(JSON.parse(lines[ofBody[0]]).sha256, carriedBody, "the engine's first baseline of the body is the carried sha256");
    const unforged = await prepareModule.verifyFirstCall({ target: second, task: taskId });
    const turned = (a: any, b: any) => Object.keys({ ...a.checks, ...b.checks }).filter(name => a.checks[name] !== b.checks[name]);
    const forgedSha = sha256("the body as changed after the carry (fixture)");
    try {
      await fs.writeFile(editsFile, lines.map((line, index) => (index === ofBody[0] ? JSON.stringify({ ...JSON.parse(line), sha256: forgedSha }) : line)).join("\n"));
      const forged = await prepareModule.verifyFirstCall({ target: second, task: taskId });
      assert.deepEqual([unforged.checks.carriedDeliveryBaselines, forged.checks.carriedDeliveryBaselines, forged.passed, turned(unforged, forged)], [true, false, false, ["carriedDeliveryBaselines"]]);
      assert.deepEqual(forged.carriedDeliveryBaselines.files.map((item: any) => [item.path, item.carriedSha256, item.engineRecord?.sha256, item.agrees]), [[bodyPath, carriedBody, forgedSha, false]]);
      await fs.writeFile(editsFile, lines.filter((_, index) => !ofBody.includes(index)).join("\n"));
      const none = await prepareModule.verifyFirstCall({ target: second, task: taskId });
      assert.deepEqual([none.checks.carriedDeliveryBaselines, turned(unforged, none), none.carriedDeliveryBaselines.files.map((item: any) => [item.engineRecord, item.agrees])],
        [false, ["carriedDeliveryBaselines"], [[null, false]]]);
    } finally { await fs.writeFile(editsFile, editsBytes); }
    assert.equal((await prepareModule.verifyFirstCall({ target: second, task: taskId })).checks.carriedDeliveryBaselines, true, "restored");
  }
  // As run-02's 01 was at its stop: a stage whose current reading version is by renderer v2 (emulated on stage 2 here).
  const status2File = path.join(await stageDir(secondTask, "presentations", "source_resolution_digest"), "status.json");
  const status2 = await readJson(status2File);
  await fs.writeFile(status2File, JSON.stringify({ ...status2, attempts: status2.attempts.map((item: object) => ({ ...item, renderer: V2 })) }));
  const secondCalls = (await fs.readdir(path.join(secondTask, "calls"))).filter(name => name.startsWith("call-")).sort();
  const closedCall = (await readJson(path.join(secondBlind, "state", "req-0001", "identity.json"))).engine.callId as string;
  const retriedCall = (await readJson(path.join(secondBlind, "state", "req-0002", "identity.json"))).engine.callId as string;
  assert.deepEqual((await fs.readdir(path.join(secondTask, "calls", closedCall))).sort(), ["inputs.json", "meta.json", "request.md"], "run-02's shape: the stopped call has only three files");

  // ---- run-03: carried from run-02 (a chained carry).
  const third = path.join(root, "run-03"), thirdBlind = path.join(root, "run-03-blind");
  const before = { first: await snapshot(first), firstBlind: await snapshot(firstBlind), second: await snapshot(second), secondBlind: await snapshot(secondBlind) };
  const planOf = (acceptClosedUnaudited: { labels: string[]; note: string } | null = null) =>
    carry.planCarry({ earlier: second, taskId, target: third, blindRun: thirdBlind, ...(acceptClosedUnaudited ? { acceptClosedUnaudited } : {}) }, quiet);
  const plan2 = await planOf();
  assert.deepEqual(plan2.calls.map((call: any) => [call.callId, call.origin, call.level, call.closed === true, call.request]).sort(), [
    ...firstCalls.map(callId => [callId, "carried", 2, false, "req-0001"]), [closedCall, "closed", 1, true, "req-0001"], [retriedCall, "bound", 1, false, "req-0002"]].sort());
  assert.equal(plan2.calls.length, secondCalls.length);
  assert.deepEqual([plan2.auditFinal.acceptedBy, plan2.auditFinal.passed, plan2.auditFinal.passedExceptClosed, plan2.auditFinal.closed], ["passedExceptClosed", false, true, ["req-0001"]]);
  assert.deepEqual([plan2.previousManifest.file, plan2.previousManifest.sha256, plan2.previousManifest.calls, plan2.previousManifest.earlierBlindRun], [manifest1.file, manifest1.sha256, firstCalls.length, firstBlind]);
  // Review fix, batch 8 (finding idx 28): the record of the level further back (run-01-blind's audit-final) was compared with its file.
  assert.deepEqual(plan2.previousManifest.earlierLevelsCompared, [{ kind: "audit-final", file: manifest1Record.auditFinal.file, sha256: manifest1Record.auditFinal.sha256 }]);
  assert.deepEqual(plan2.notCarried.otherTaskDetails, [{ taskId: linkedTask, archived: true, linkedFrom: { taskId, boundaryStageId: "reference_intake" }, calls: 0 }]);
  assert.deepEqual([plan2.deliveryBaselines.lacking, plan2.deliveryBaselines.changedSinceExpected], [[], []]);
  assert.deepEqual(plan2.readingVersions.stages.map((stage: any) => [stage.stageId, stage.renderer, stage.attempts.map((item: any) => item.renderer)]),
    [["reference_intake", DEPLOYED, [V2, DEPLOYED]], ["source_resolution_digest", V2, [V2]]]);
  assert.deepEqual([await snapshot(first), await snapshot(firstBlind), await snapshot(second), await snapshot(secondBlind)], [before.first, before.firstBlind, before.second, before.secondBlind]);

  // Every level refuses by name when it does not agree; each change is undone after it; nothing is created and nothing written.
  const refused = async (what: string, code: string, reason: RegExp, acceptance: { labels: string[]; note: string } | null = null) => {
    const beforeRefusal = [await snapshot(first), await snapshot(firstBlind), await snapshot(second), await snapshot(secondBlind)];
    await assert.rejects(planOf(acceptance), (error: { code?: string; message: string }) => {
      assert.equal(error.code, code, `${what}: ${error.message}`); assert.match(error.message, reason, what); assert.match(error.message, /Nothing was created\.$/); return true;
    });
    assert.deepEqual([await exists(third), await exists(thirdBlind)], [false, false], what);
    assert.deepEqual([await snapshot(first), await snapshot(firstBlind), await snapshot(second), await snapshot(secondBlind)], beforeRefusal, `${what}: only read`);
  };
  const closedDir = path.join(secondTask, "calls", closedCall);
  await fs.writeFile(path.join(closedDir, "answer.txt"), "an answer saved after all");
  try { await refused("the closed call has a saved answer", "CARRY_CALLS_UNBOUND", /the call of the closed request req-0001, which passedExceptClosed does not accept: .*has a saved answer/); }
  finally { await fs.rm(path.join(closedDir, "answer.txt")); }
  const closedMeta = await fs.readFile(path.join(closedDir, "meta.json"));
  await fs.writeFile(path.join(closedDir, "meta.json"), JSON.stringify({ ...JSON.parse(closedMeta.toString("utf8")), resolution: { exit: "continue_with_limitation_new_call", at: new Date().toISOString() } }));
  try { await refused("the closed call's exit is another", "CARRY_CALLS_UNBOUND", /not the exit retry_after_check/); } finally { await fs.writeFile(path.join(closedDir, "meta.json"), closedMeta); }
  const manifest1Bytes = await fs.readFile(manifest1.file);
  await fs.appendFile(manifest1.file, " ");
  try { await refused("run-02's own manifest changed", "CARRY_CALLS_UNBOUND", /carries calls itself, and its carry manifest cannot be used/); } finally { await fs.writeFile(manifest1.file, manifest1Bytes); }
  // Review fix, batch 8 (finding idx 28): run-01-blind's audit-final, which run-02's manifest names by path and sha256, rewritten or gone.
  const firstRecord = manifest1Record.auditFinal.file as string;
  assert.ok(firstRecord.startsWith(firstBlind + path.sep), "run-02's manifest names run-01-blind's audit-final");
  const firstRecordBytes = await fs.readFile(firstRecord);
  await fs.writeFile(firstRecord, JSON.stringify({ ...JSON.parse(firstRecordBytes.toString("utf8")), passed: false }));
  try {
    await refused("run-01-blind's audit-final rewritten", "CARRY_AUDIT_UNUSABLE",
      /names audit-final records of the levels further back that are not the files it recorded: the audit-final record the carry manifest .* rests on \(auditFinal\): .* has sha256 [0-9a-f]{64}, not the [0-9a-f]{64} recorded/);
  } finally { await fs.writeFile(firstRecord, firstRecordBytes); }
  await fs.rename(firstRecord, `${firstRecord}.moved`);
  try { await refused("run-01-blind's audit-final gone", "CARRY_AUDIT_UNUSABLE", /rests on \(auditFinal\): .* cannot be read \(ENOENT\)/); }
  finally { await fs.rename(`${firstRecord}.moved`, firstRecord); }
  assert.equal(sha256(await fs.readFile(firstRecord)), manifest1Record.auditFinal.sha256, "restored");
  const firstLevelAnswer = path.join(secondTask, "calls", firstCalls[0], "answer.txt");
  const firstLevelBytes = await fs.readFile(firstLevelAnswer);
  await fs.appendFile(firstLevelAnswer, " changed");
  try { await refused("a first-level call directory changed", "CARRY_CALLS_UNBOUND", /carried by the earlier run, and its files differ from its manifest now: answer\.txt changed/); }
  finally { await fs.writeFile(firstLevelAnswer, firstLevelBytes); }
  const latestRecord = (await fs.readdir(secondBlind)).filter(name => /^audit-final-.+\.json$/.test(name)).sort().at(-1)!;
  const record2 = await readJson(path.join(secondBlind, latestRecord));
  const later = path.join(secondBlind, "audit-final-9999-12-31T00-00-00-000Z.json");
  await fs.writeFile(later, JSON.stringify({ ...record2, auditedAt: "9999-12-31T00:00:00.000Z", passedExceptClosed: false }));
  try { await refused("a later record that did not pass except for the closed request", "CARRY_AUDIT_UNUSABLE", /cannot be used: it did not pass, and its passedExceptClosed is false/); } finally { await fs.rm(later); }
  // Review fix batch 10 (finding idx 18): a record whose audit found the closed author not clean (its passedExceptClosed true all the same:
  // a record edited, or made by a harness that did not judge it) is refused; so is an acceptance of a close whose authors were audited.
  const uncleanAuthors = record2.closedRequests.map((item: any) => ({ ...item, authors: { ...item.authors, clean: false, unclean: ["closed-author-1.jsonl: canary (fixture)"] } }));
  await fs.writeFile(later, JSON.stringify({ ...record2, auditedAt: "9999-12-31T00:00:00.000Z", closedRequests: uncleanAuthors }));
  try { await refused("a record whose closed author is not clean", "CARRY_CALLS_UNBOUND", /the call of the closed request req-0001, which passedExceptClosed does not accept: its authors are not clean \(closed-author-1\.jsonl: canary \(fixture\)\)/); }
  finally { await fs.rm(later); }
  const ownerNote = "owner decision (fixture): req-0001 closed before the harness copied its author";
  await refused("an acceptance of a close whose authors were audited", "CARRY_OPTIONS", /--accept-closed-unaudited names req-0001, which is not a closed request of the earlier blind run whose authors its audit-final did not audit \(the closed ones: req-0001: authors audited\)/,
    { labels: ["req-0001"], note: ownerNote });
  // A record made before audit rules v12 (run-02's real one: no passedExceptClosed, conditions or closedRequests): derived by the same rule,
  // its closed request's authors not audited (review fix batch 10: before, accepted as it was); carried only by the owner's acceptance by name.
  const { passedExceptClosed: _field, closedRequests: _evidence, conditions: _conditions, ...v11Record } = record2;
  void _field; void _evidence; void _conditions;
  await fs.writeFile(later, JSON.stringify({ ...v11Record, auditRulesVersion: "lightweight-blind-audit-rules-v11", auditedAt: "9999-12-31T00:00:00.000Z" }));
  try {
    await refused("a record before v12, its closed request's authors not audited, no acceptance", "CARRY_CALLS_UNBOUND",
      /the call of the closed request req-0001, which passedExceptClosed does not accept: its authors were not audited \(the audit-final record \(lightweight-blind-audit-rules-v11\) has no audit of a closed request's authors/);
    await refused("an acceptance that names a request that is not closed", "CARRY_OPTIONS", /--accept-closed-unaudited names req-0002, which is not a closed request/, { labels: ["req-0001", "req-0002"], note: ownerNote });
    const derived = await planOf({ labels: ["req-0001"], note: ownerNote });
    assert.deepEqual([derived.auditFinal.acceptedBy, derived.auditFinal.passedExceptClosedSource, derived.auditFinal.auditRulesVersion, derived.auditFinal.closedUnauditedAccepted.map((item: any) => [item.label, item.note]),
      derived.closedRequests[0].acceptedUnaudited, derived.closedRequests[0].conditions.closedAuthorsClean],
    ["passedExceptClosed derived from the record (it predates the field, audit rules v12)", "derived from the record", "lightweight-blind-audit-rules-v11", [["req-0001", ownerNote]], ownerNote, null]);
    const accepted = { labels: ["req-0001"], note: ownerNote };
    await fs.writeFile(later, JSON.stringify({ ...v11Record, auditRulesVersion: "lightweight-blind-audit-rules-v11", auditedAt: "9999-12-31T00:00:00.000Z", relay: { ...v11Record.relay, idle: false } }));
    await refused("a record before v12 made while the relay was not idle", "CARRY_AUDIT_UNUSABLE", /passedExceptClosed does not hold \(derived from the record, which predates the field\) \(the condition relayIdle does not hold\)/, accepted);
    // A finding of the request that answered the stage again: its call is no retry by a request audited clean, so the closed call is refused.
    await fs.writeFile(later, JSON.stringify({ ...v11Record, auditRulesVersion: "lightweight-blind-audit-rules-v11", auditedAt: "9999-12-31T00:00:00.000Z",
      perRequest: v11Record.perRequest.map((item: any) => ({ ...item, findings: ["a finding (fixture)"] })) }));
    await refused("a record before v12 whose retry request has a finding", "CARRY_CALLS_UNBOUND", /req-0002, not audited clean\) are not answered by a request audited clean/, accepted);
  } finally { await fs.rm(later); }
  // Review fix batch 10: the closed author's audit, from the record: clean, and it forced the close; nothing accepted unaudited. (Checked
  // after the refusals above, so that the harness before this batch fails on the refusals themselves: it accepted both records.)
  assert.deepEqual([plan2.closedRequests[0].conditions.closedAuthorsClean, plan2.closedRequests[0].conditions.closureForced, plan2.closedRequests[0].authors.audited, plan2.auditFinal.closedUnauditedAccepted],
    [true, true, true, []]);
  // The options: with a carry only, both or neither, request labels each once.
  const options = (extra: Record<string, unknown>) => carry.carryOptions({ "carry-from": second, "carry-task": taskId, ...extra });
  assert.deepEqual(options({ "accept-closed-unaudited": "req-0011,req-0012", "accept-closed-unaudited-note": " owner " }).acceptClosedUnaudited, { labels: ["req-0011", "req-0012"], note: "owner" });
  for (const extra of [{ "accept-closed-unaudited": "req-0011" }, { "accept-closed-unaudited-note": "owner" }, { "accept-closed-unaudited": "11", "accept-closed-unaudited-note": "owner" },
    { "accept-closed-unaudited": "req-0011,req-0011", "accept-closed-unaudited-note": "owner" }, { "accept-closed-unaudited": "req-0011", "accept-closed-unaudited-note": " " }])
    assert.throws(() => options(extra), { code: "CARRY_OPTIONS" }, JSON.stringify(extra));
  assert.throws(() => carry.carryOptions({ "accept-closed-unaudited": "req-0011", "accept-closed-unaudited-note": "owner" }), { code: "CARRY_OPTIONS" }, "without a carry");

  // The carry: the manifest chains run-02's, the closed call is listed as "closed, not bound"; nothing written under the earlier ones.
  // (The refusals above changed files and restored their bytes, so their times differ from the first snapshot; compare from here.)
  const beforeCopy = [await snapshot(first), await snapshot(firstBlind), await snapshot(second), await snapshot(secondBlind)];
  await fs.mkdir(path.join(third, "app-data"), { recursive: true });
  await fs.mkdir(path.join(third, RECORDS), { recursive: true });
  const manifest2 = await carry.writeCarryManifest(plan2, await carry.copyCarry(plan2, third, quiet), third, { deployedRenderer: DEPLOYED });
  const manifest2Record = await readJson(manifest2.file);
  assert.deepEqual(manifest2Record.origins, { bound: 1, carried: firstCalls.length, closed: 1, levels: [1, 2] });
  const closedEntry = manifest2Record.calls.find((call: any) => call.callId === closedCall);
  assert.deepEqual([closedEntry.binding, closedEntry.status, closedEntry.answerSha256, Object.keys(closedEntry.files).sort()], ["closed, not bound", "sent_after_stop", null, ["inputs.json", "meta.json", "request.md"]]);
  assert.deepEqual(manifest2Record.closedRequests.map((item: any) => [item.label, item.callId, item.meets, item.retry.callId, item.authors]),
    [["req-0001", closedCall, true, retriedCall, { audited: true, clean: true, forced: true }]]);
  assert.deepEqual(manifest2Record.readingVersions.stale, [{ stageId: "source_resolution_digest", renderer: V2, status: "available" }]);
  assert.deepEqual([manifest2Record.previousManifest.file, manifest2Record.previousManifest.auditFinal.file], [manifest1.file, manifest1Record.auditFinal.file]);
  assert.deepEqual([await snapshot(first), await snapshot(firstBlind), await snapshot(second), await snapshot(secondBlind)], beforeCopy,
    "every earlier instance and blind run is byte-identical after the chained carry");

  // run-03's blind run: every carried call (both levels and the closed one) is carried, unchanged; no request of it ever binds one.
  const thirdRuntime = path.join(root, "run-03-relay");
  await harness.initRun(thirdBlind, { relayRuntime: thirdRuntime, relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot: path.join(third, "app-data", "lightweight", "tasks"),
    transcriptRoots: [path.join(root, "claude-3")], rotation: 5, carriedCalls: { manifest: manifest2.file, sha256: manifest2.sha256, calls: manifest2.calls } });
  const final3 = await harness.auditFinal(thirdBlind);
  assert.deepEqual([final3.passed, final3.engineCalls.carried.count, final3.engineCalls.carried.unchanged, final3.engineCalls.unmatched], [true, secondCalls.length, secondCalls.length, []]);
  // Review fix, batch 9 (finding idx 23): a fourth instance planned from run-03 (a level-3 carry). On every hop, boundBy names the level
  // whose request bound the call, or that closed it: run-01-blind for the first level's calls (level 3 now), run-02-blind for the closed
  // call and its retry (level 2). Before, the first hop of every call named run-03's own earlier run (run-02-blind), a blind run where no
  // request answered the first level's calls.
  await preparedRecords(third, thirdBlind, { frontend: await freePort(), backend: await freePort(), relay: await freePort() },
    { manifest: { file: manifest2.file, sha256: manifest2.sha256 }, calls: manifest2.calls });
  const plan3 = await carry.planCarry({ earlier: third, taskId, target: path.join(root, "run-04"), blindRun: path.join(root, "run-04-blind") }, quiet);
  const firstRecordOf = manifest1Record.auditFinal, secondRecordOf = manifest2Record.auditFinal;
  assert.deepEqual(plan3.calls.map((call: any) => [call.callId, call.origin, call.level, call.closed === true, call.via.map((hop: any) => hop.blindRun),
    call.via.map((hop: any) => hop.boundBy?.blindRun ?? null), call.via.map((hop: any) => hop.boundBy?.auditFinal?.sha256 ?? null)]).sort(), [
    ...firstCalls.map(callId => [callId, "carried", 3, false, [thirdBlind, secondBlind], [firstBlind, firstBlind], [firstRecordOf.sha256, firstRecordOf.sha256]]),
    [closedCall, "carried", 2, true, [thirdBlind], [secondBlind], [secondRecordOf.sha256]],
    [retriedCall, "carried", 2, false, [thirdBlind], [secondBlind], [secondRecordOf.sha256]]].sort());
  assert.equal(plan3.previousManifest.file, manifest2.file);
  await relayInbox(thirdRuntime, [await fs.readFile(path.join(third, "app-data", "lightweight", "tasks", taskId, "calls", closedCall, "request.md"), "utf8")]);
  await harness.beginEpoch(thirdBlind, { label: "run-03 coordinator" });
  await assert.rejects(harness.intake(thirdBlind, { epoch: 1 }), { code: "ENGINE_CALL_CARRIED" }, "the closed call is never bound by a new request");
});

test("M11a review fix batch 8 (finding idx 28): the records of the levels further back that a chained manifest names (auditFinal, previousManifest and its auditFinal, and each carried call's via: manifest, auditFinal, boundBy.auditFinal) are listed once each and compared with their files: unchanged passes; rewritten, gone, unnamed or relative is named", async t => {
  if (!carriedModule.recordedEarlierLevels) assert.fail("carried.mjs has no recordedEarlierLevels (the harness before review fix batch 8)");
  const root = await tempDirectory(t);
  const write = async (name: string, content: string) => { const file = path.join(root, name); await fs.writeFile(file, content); return { file, sha256: sha256(content) }; };
  // A run-04 carry from run-03 (synthetic): run-03's manifest rests on run-02-blind's record (A) and chained run-02's manifest (M2), which
  // rests on run-01-blind's record (B); the calls run-03 carried again came through M2 with A, bound at B.
  const recordA = await write("run-02-blind-audit-final.json", "{\"record\":\"A\"}"), recordB = await write("run-01-blind-audit-final.json", "{\"record\":\"B\"}");
  const manifestM2 = await write("run-02-carry-manifest.json", "{\"manifest\":\"M2\"}");
  const via = [{ manifest: manifestM2.file, sha256: manifestM2.sha256, blindRun: path.join(root, "run-02-blind"), auditFinal: recordA, boundBy: { blindRun: path.join(root, "run-01-blind"), auditFinal: recordB } }];
  const call = (callId: string, extra: object = {}) => ({ taskId: "lw-00000000-0000-4000-8000-000000000001", callId, files: { "request.md": "0".repeat(64) }, ...extra });
  const manifest = { schemaVersion: "lightweight-blind-carry-v1", auditFinal: { ...recordA, passed: false }, previousManifest: { ...manifestM2, calls: 2, auditFinal: recordB },
    calls: [call("call-1", { origin: "bound", level: 1 }), call("call-2", { origin: "carried", level: 2, via }), call("call-3", { origin: "carried", level: 2, via })] };
  const manifestFile = await write("run-03-carry-manifest.json", JSON.stringify(manifest));
  const load = async () => carriedModule.loadCarriedCalls({ carriedCalls: { manifest: manifestFile.file, sha256: sha256(await fs.readFile(manifestFile.file)), calls: 3 } });
  const carried = await load();
  assert.equal(carried.problem, null);
  const records = carriedModule.recordedEarlierLevels!(carried);
  assert.deepEqual(records.map((item: any) => [item.kind, item.file, item.sha256]), [["audit-final", recordA.file, recordA.sha256], ["manifest", manifestM2.file, manifestM2.sha256], ["audit-final", recordB.file, recordB.sha256]]);
  assert.deepEqual(await carriedModule.recordedEarlierLevelProblems(records), []);
  // Each changed or gone record is named once, with where the manifest names it.
  await fs.appendFile(recordB.file, " ");
  await fs.rm(manifestM2.file);
  const problems = await carriedModule.recordedEarlierLevelProblems(records);
  assert.deepEqual(problems.map((item: any) => [item.kind, item.where.replace(manifestFile.file, "<m>"), item.now === null, /has sha256 [0-9a-f]{64}, not the|cannot be read \(ENOENT\)/.test(item.problem)]), [
    ["manifest", "the carry manifest <m> chained (previousManifest)", true, true],
    ["audit-final", "the audit-final record of the manifest <m> chained (previousManifest.auditFinal)", false, true]]);
  // A record a call's via names only there (another level's record), one not named, and a relative path are named too.
  const recordC = await write("run-00-blind-audit-final.json", "{\"record\":\"C\"}");
  const deeper = { ...manifest, calls: [...manifest.calls, call("call-4", { origin: "carried", level: 3, via: [...via, { manifest: "relative/manifest.json", sha256: "1".repeat(64), auditFinal: recordC, boundBy: { auditFinal: null } }] })] };
  await fs.writeFile(manifestFile.file, JSON.stringify(deeper));
  const loaded = await carriedModule.loadCarriedCalls({ carriedCalls: { manifest: manifestFile.file, sha256: sha256(await fs.readFile(manifestFile.file)), calls: 4 } });
  const deeperRecords = carriedModule.recordedEarlierLevels!(loaded);
  assert.deepEqual(deeperRecords.slice(3).map((item: any) => [item.kind, item.file, item.where]), [
    ["manifest", "relative/manifest.json", "the carry manifest of level 2 of the way the call call-4 came (via[1])"],
    ["audit-final", recordC.file, "the audit-final record of level 2 of the way the call call-4 came (via[1])"],
    ["audit-final", null, "the audit-final record that bound the call at level 2 of the way the call call-4 came (via[1]) (boundBy.auditFinal)"]]);
  assert.deepEqual((await carriedModule.recordedEarlierLevelProblems(deeperRecords.slice(3))).map((item: any) => item.problem),
    ["relative/manifest.json is not an absolute path", "the manifest names no file and sha256 for it"]);
});

test("M11a part B: one task is carried per prepare: a second --carry-task (or any option given twice) is refused before anything is done", async () => {
  const { spawnSync } = await import("node:child_process");
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const task = () => `lw-${randomUUID()}`;
  const result = spawnSync(process.execPath, [PREPARE_CLI, "prepare",
    "--target", "never-made", "--commit", "HEAD", "--blind-run", "never-made-blind", "--dry-run", "--carry-from", "never-made-earlier", "--carry-task", task(), "--carry-task", task()],
  { encoding: "utf8", env, windowsHide: true });
  assert.equal(result.status, 1);
  const refusal = JSON.parse(result.stderr);
  assert.deepEqual([refusal.code, /--carry-task is given twice \(one task is carried per prepare\)/.test(refusal.error)], ["INVALID_OPTION", true], result.stderr);
});
