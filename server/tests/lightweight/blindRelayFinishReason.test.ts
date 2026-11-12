// The blind harness's side of the relay's finish-reason sidecar (owner consent 2026-09-26 to implementation plan
// section 7 row 6; blind-procedure.md sections 5, 6 and 11). Which delivered truncation is relayed as length: only
// a head (deliveredPart head: the published bytes are the author's answer from its beginning, cut at its end by the
// output limit or the context window), and only in a run whose relay has the switch on (run.json
// relayFinishReasonSidecar). A delivery that lacks the answer's beginning (continuation, middle) is never sent as
// length: the engine would join its continuation to a text that is not the answer's beginning; it stays a truncated
// delivery that is not evidence of a complete one. The sidecar is written before the answer is linked (checked with
// a relay that stops being live between the two), recorded in extraction.json, the receipt, the chain and the audit,
// and reconciled against the relay runtime. Offline runs and a relay stub on a port from port 0; no model is called.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import {
  BLIND_CLI, BLIND_MODEL, cleanAuthor, loadBlind, offlineRun, oneClaimed, readAllParts, REPOSITORY, startRelay, subagentsOf, writeTranscript, type OfflineRun,
} from "./helpers/blindHarness.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- harness results are JSON of many shapes */
const { run: harness } = await loadBlind();
const relayModule = await import(pathToFileURL(path.join(REPOSITORY, "tools", "live-relay-response.mjs")).href) as {
  FINISH_REASON_SIDECAR_ENV: string; FINISH_REASON_SIDECAR_SCHEMA: string;
  readFinishReasonSidecar(options: { outbox: string; id: string; text: string }): { finishReason: string; sidecar: string; reason?: string };
};
const common = await import(pathToFileURL(path.join(REPOSITORY, "tools", "lightweight", "blind", "common.mjs")).href) as {
  RELAY_FINISH_SIDECAR: { env: string; schemaVersion: string };
};
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const relayIdOf = async (run: OfflineRun, label: string) => JSON.parse(await fs.readFile(path.join(run.runDir, "state", label, "identity.json"), "utf8")).relay.id as string;
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8"));
const exists = (file: string) => fs.stat(file).then(() => true, () => false);
const truncationOf = (differences: { kind: string }[]) => differences.find(item => item.kind === "author_output_truncated") as any;

test("M8 finish-reason bypass: the harness names the relay's switch and sidecar schema exactly as the relay does", () => {
  assert.deepEqual([common.RELAY_FINISH_SIDECAR.env, common.RELAY_FINISH_SIDECAR.schemaVersion], [relayModule.FINISH_REASON_SIDECAR_ENV, relayModule.FINISH_REASON_SIDECAR_SCHEMA]);
});

test("M8 finish-reason bypass mapping: only a head (the answer from its beginning, cut at its end) is relayed as length, and only with the run's switch on", () => {
  const map = harness.relayFinishReasonFor;
  assert.deepEqual(map(null, { sidecar: true }), { finishReason: "stop", rule: "not_truncated", deliveredPart: null });
  assert.deepEqual(map({ deliveredPart: "head" }, { sidecar: true }), { finishReason: "length", rule: "head_cut_at_end", deliveredPart: "head" });
  assert.deepEqual(map({ deliveredPart: "head" }, { sidecar: false }), { finishReason: "stop", rule: "sidecar_switch_off", deliveredPart: "head" });
  assert.deepEqual(map({ deliveredPart: "head" }), { finishReason: "stop", rule: "sidecar_switch_off", deliveredPart: "head" }, "off unless the run says on");
  for (const part of ["continuation", "middle"]) for (const sidecar of [true, false])
    assert.deepEqual(map({ deliveredPart: part }, { sidecar }), { finishReason: "stop", rule: "beginning_missing", deliveredPart: part }, `${part}: never length`);
  assert.deepEqual(map({ deliveredPart: "whole_final_message" }, { sidecar: true }), { finishReason: "stop", rule: "cut_before_answer", deliveredPart: "whole_final_message" });
  assert.deepEqual(map({ deliveredPart: "something new" }, { sidecar: true }), { finishReason: "stop", rule: "unknown_part", deliveredPart: "something new" });
});

async function publishAndAudit(run: OfflineRun, label = "req-0001") {
  const published = await harness.publish(run.runDir, { epoch: 1, req: label });
  const audited = await harness.audit(run.runDir, { epoch: 1, req: label });
  return { published, audited, final: await harness.auditFinal(run.runDir, { write: false }) };
}

test("M8 finish-reason bypass, switch on: a head is published with its sidecar (relayed as length), recorded in extraction, receipt, chain and audit, and listed in lengthDeliveries, not truncatedDeliveries", async t => {
  const { run, prompt } = await oneClaimed(t, undefined, { relayFinishReasonSidecar: true });
  const head = "Head of the answer: $E = mc^2$ and then the output limit cut it in the midd";
  await cleanAuthor(run, "req-0001", prompt, head, { stopReason: "max_tokens" });
  const { published, audited, final } = await publishAndAudit(run);
  const id = await relayIdOf(run, "req-0001");
  const outbox = path.join(run.relay, "outbox");
  const sidecarFile = path.join(outbox, `resp-${id}.finish.json`);
  assert.deepEqual([published.stopReason, published.relayFinishReason], ["max_tokens", "length"]);
  assert.equal(await fs.readFile(path.join(outbox, `resp-${id}.txt`), "utf8"), head, "the answer verbatim");
  const sidecarBytes = await fs.readFile(sidecarFile);
  assert.deepEqual(JSON.parse(sidecarBytes.toString("utf8")), { schemaVersion: relayModule.FINISH_REASON_SIDECAR_SCHEMA, requestId: id, finishReason: "length", responseSha256: sha256(Buffer.from(head, "utf8")) });
  assert.deepEqual(relayModule.readFinishReasonSidecar({ outbox, id, text: head }), { finishReason: "length", sidecar: "applied" }, "the relay's own reader accepts the harness's sidecar");
  const folder = path.join(run.runDir, "state", "req-0001");
  assert.deepEqual(await fs.readFile(path.join(folder, "finish-sidecar.json")), sidecarBytes, "the coordinator's copy");
  const extraction = await readJson(path.join(folder, "extraction.json"));
  assert.deepEqual(extraction.relayFinishReason, { finishReason: "length", rule: "head_cut_at_end", deliveredPart: "head", sidecarSwitch: true,
    sidecar: { name: `resp-${id}.finish.json`, sha256: sha256(sidecarBytes), copy: "finish-sidecar.json" } });
  assert.equal(truncationOf(extraction.channelDifferences).relayFinishReason, "length");
  assert.match(truncationOf(extraction.channelDifferences).detail, /finish_reason length/);
  assert.equal((await readJson(path.join(folder, "publish.receipt.json"))).finishReason, "length");
  const chain = (await harness.loadRun(run.runDir)).chain.find((record: any) => record.kind === "transition" && record.to === "published");
  assert.equal(chain.evidence["state/req-0001/finish-sidecar.json"], sha256(sidecarBytes), "the copy is chained with the publication");
  assert.ok((published.notices ?? []).some((notice: string) => /finish_reason length/.test(notice)), JSON.stringify(published.notices));
  assert.equal(audited.verdict.clean, true, JSON.stringify(audited.findings));
  assert.deepEqual([audited.delivered.relayFinishReason, audited.delivered.finishSidecar.relayMatches, audited.delivered.finishSidecar.relayFile], ["length", true, `outbox/resp-${id}.finish.json`]);
  assert.deepEqual([final.channelDifferences.lengthDeliveries, final.channelDifferences.truncatedDeliveries], [["req-0001"], []]);
  assert.deepEqual(final.channelDifferences.standing.map((item: { kind: string }) => item.kind).filter((kind: string) => kind.startsWith("relay_finish_reason")), ["relay_finish_reason_sidecar"]);
  assert.deepEqual([final.relayRecords.matched, final.relayRecords.finishSidecarsOutsideHarness], [true, []]);
  assert.equal(final.passed, true, JSON.stringify(final.perRequest?.[0]?.findings));

  // The sidecar in the relay runtime is compared with the chained copy at every audit (the copy itself is chain evidence).
  await fs.writeFile(sidecarFile, JSON.stringify({ changed: true }));
  const changed = await harness.auditRequest(run.runDir, "req-0001");
  assert.ok(changed.findingCodes.includes("finish_sidecar_differs"), JSON.stringify(changed.findingCodes));
  const reconciled = await harness.auditFinal(run.runDir, { write: false });
  assert.deepEqual([reconciled.relayRecords.matched, reconciled.relayRecords.finishSidecarsOutsideHarness.map((item: { id: string }) => item.id)], [false, [id]]);
});

test("M8 finish-reason bypass, switch on: deliveries that lack the answer's beginning (continuation, middle) are relayed as stop, without a sidecar, and stay truncated deliveries", async t => {
  // A thinking-only cut before the answer (whole_final_message in these fixtures) is the informational difference of audit rules v9 (blindHarnessV9.test.ts).
  const shapes = [
    { name: "continuation", extra: { outputLimitCuts: [{ text: "PART ONE, cut in the midd", stopReason: "max_tokens" }] }, final: "dle. PART TWO.", rule: "beginning_missing" },
    { name: "middle", extra: { outputLimitCuts: [{ text: "PART ONE, cut", stopReason: "max_tokens" }], stopReason: "max_tokens" }, final: " PART TWO, cut again", rule: "beginning_missing" },
  ];
  for (const shape of shapes) await t.test(shape.name, async t => {
    const { run, prompt } = await oneClaimed(t, undefined, { relayFinishReasonSidecar: true });
    await cleanAuthor(run, "req-0001", prompt, shape.final, shape.extra as any);
    const { published, audited, final } = await publishAndAudit(run);
    const id = await relayIdOf(run, "req-0001");
    assert.equal(truncationOf(published.channelDifferences).deliveredPart, shape.name);
    assert.equal(published.relayFinishReason, "stop");
    assert.equal(await exists(path.join(run.relay, "outbox", `resp-${id}.finish.json`)), false, "no sidecar");
    assert.equal(await exists(path.join(run.runDir, "state", "req-0001", "finish-sidecar.json")), false);
    const extraction = await readJson(path.join(run.runDir, "state", "req-0001", "extraction.json"));
    assert.deepEqual(extraction.relayFinishReason, { finishReason: "stop", rule: shape.rule, deliveredPart: shape.name, sidecarSwitch: true, sidecar: null });
    assert.equal(truncationOf(extraction.channelDifferences).relayFinishReason, "stop");
    assert.match(truncationOf(extraction.channelDifferences).detail, /Not evidence of a complete delivery/);
    if (shape.rule === "beginning_missing") assert.match(truncationOf(extraction.channelDifferences).detail, /lack the beginning/);
    assert.equal(audited.verdict.clean, true, JSON.stringify(audited.findings));
    assert.deepEqual([final.channelDifferences.truncatedDeliveries, final.channelDifferences.lengthDeliveries], [["req-0001"], []]);
  });
});

test("M8 finish-reason bypass, switch off (every run made before it, and run-01): a head is relayed as stop without a sidecar and stays a truncated delivery", async t => {
  const { run, prompt } = await oneClaimed(t);
  assert.equal((await harness.loadRun(run.runDir)).config.relayFinishReasonSidecar, false, "run.json records the switch, off by default");
  await cleanAuthor(run, "req-0001", prompt, "Cut off in the midd", { stopReason: "max_tokens" });
  const { published, final } = await publishAndAudit(run);
  const id = await relayIdOf(run, "req-0001");
  assert.equal(published.relayFinishReason, "stop");
  assert.equal(await exists(path.join(run.relay, "outbox", `resp-${id}.finish.json`)), false);
  const extraction = await readJson(path.join(run.runDir, "state", "req-0001", "extraction.json"));
  assert.deepEqual(extraction.relayFinishReason, { finishReason: "stop", rule: "sidecar_switch_off", deliveredPart: "head", sidecarSwitch: false, sidecar: null });
  assert.match(truncationOf(extraction.channelDifferences).detail, /switch is off/);
  assert.doesNotMatch(truncationOf(extraction.channelDifferences).detail, /not authorized/);
  assert.deepEqual([final.channelDifferences.truncatedDeliveries, final.channelDifferences.lengthDeliveries], [["req-0001"], []]);
  assert.deepEqual(final.channelDifferences.standing.map((item: { kind: string }) => item.kind).filter((kind: string) => kind.startsWith("relay_finish_reason")), ["relay_finish_reason_fixed"]);
});

test("M8 finish-reason bypass: init refuses a switch that is not true or false; blind.mjs init sets it only with --relay-finish-reason-sidecar", async t => {
  const base = await offlineRun(t, ["x"]);
  await assert.rejects(offlineRun(t, ["x"], { relayFinishReasonSidecar: "yes" as unknown as boolean }), { code: "INVALID_OPTION" });
  const init = (name: string, ...extra: string[]) => spawnSync(process.execPath, [BLIND_CLI, "init", "--run", path.join(base.root, name), "--relay-runtime", base.relay, "--model", BLIND_MODEL,
    "--transcripts", base.claude, ...extra], { encoding: "utf8", windowsHide: true });
  for (const [name, extra, expected] of [["cli-off", [], false], ["cli-on", ["--relay-finish-reason-sidecar"], true]] as const) {
    const result = init(name, ...extra);
    assert.equal(result.status, 0, result.stderr);
    assert.equal((await readJson(path.join(base.root, name, "run.json"))).relayFinishReasonSidecar, expected, name);
  }
  // Post-M8 review: a switch given a value ("=false", "=off") was recorded as on, since a switch never read what follows "=".
  // A switch with a value is refused and no run is made; leaving the switch out is the way to keep it off.
  for (const [index, extra] of ["--relay-finish-reason-sidecar=false", "--relay-finish-reason-sidecar=off", "--relay-finish-reason-sidecar=true"].entries()) {
    const result = init(`cli-value-${index}`, extra);
    assert.equal(result.status, 1, `${extra}: ${result.stdout}`);
    assert.match(result.stderr, /INVALID_OPTION.*takes no value/, extra);
    assert.equal(await exists(path.join(base.root, `cli-value-${index}`, "run.json")), false, `${extra}: no run is made`);
  }
  const cli = await import(pathToFileURL(BLIND_CLI).href) as { parseArguments(argv: string[]): { command: string; options: Record<string, unknown> } };
  for (const flag of ["takeover", "allow-workflow-dispatch", "relay-finish-reason-sidecar"]) {
    assert.equal(cli.parseArguments(["init", `--${flag}`]).options[flag], true, flag);
    assert.throws(() => cli.parseArguments(["init", `--${flag}=false`]), { code: "INVALID_OPTION" }, flag);
  }
});

/**
 * A relay stub that reports itself as tools/live-api-relay.mjs does (/__status only). pendingWhen(call) decides for each status call
 * whether the request is still an active wait; finishReasonSidecar is the switch it reports.
 */
async function relayStub(t: TestContext, runtime: string, options: { names: () => string[]; finishReasonSidecar: boolean }) {
  let calls = 0;
  let live: (call: number) => boolean = () => true;
  const server = http.createServer((request, response) => {
    if (request.url !== "/__status") { response.writeHead(404); response.end(); return; }
    calls += 1;
    const body = { mode: "human_in_the_loop", model: BLIND_MODEL, displayName: "stub", runtimeRoot: runtime, pending: live(calls) ? options.names() : [], orphaned: [], served: 0,
      ...(options.finishReasonSidecar ? { finishReasonSidecar: { enabled: true, source: "environment", schemaVersion: relayModule.FINISH_REASON_SIDECAR_SCHEMA, applied: 0, ignored: 0 } } : {}) };
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls: () => calls, setLive(rule: (call: number) => boolean) { live = rule; } };
}

/** A live run (relayOrigin = the stub) over a relay inbox with one request, taken in and claimed. */
async function liveRun(t: TestContext, options: { finishReasonSidecar: boolean }) {
  const base = await offlineRun(t, ["A request whose answer the output limit cut.\n"], { relayFinishReasonSidecar: true });
  const names = async () => (await fs.readdir(path.join(base.relay, "inbox"))).filter(name => /^req-\d+\.json$/.test(name));
  const inboxNames = await names();
  const stub = await relayStub(t, base.relay, { names: () => inboxNames, finishReasonSidecar: options.finishReasonSidecar });
  const runDir = path.join(base.root, "live-run");
  await harness.initRun(runDir, { relayRuntime: base.relay, relayOrigin: stub.origin, relayModel: BLIND_MODEL, transcriptRoots: [base.claude], canaryRecord: base.canaryRecord,
    redispatchGraceMs: 0, relayFinishReasonSidecar: true });
  await harness.beginEpoch(runDir, { label: "coordinator-1" });
  await harness.intake(runDir, { epoch: 1 });
  const claimed = await harness.claim(runDir, { epoch: 1, req: "req-0001" });
  await writeTranscript({ subagents: subagentsOf(base), firstUser: claimed.spawn.prompt, tools: await readAllParts(path.join(runDir, "packets", "req-0001")),
    finalText: "The head of an answer, cut", stopReason: "max_tokens" });
  const id = JSON.parse(await fs.readFile(path.join(runDir, "state", "req-0001", "identity.json"), "utf8")).relay.id as string;
  return { base, runDir, stub, id, outbox: path.join(base.relay, "outbox") };
}

test("M8 finish-reason bypass ordering: the sidecar is linked before the answer; a publication stopped between the two leaves only the sidecar, and --reclaim completes it with the same sidecar", async t => {
  const { runDir, stub, id, outbox } = await liveRun(t, { finishReasonSidecar: true });
  // Status calls of publish: 1 the live check before the claim, 2 the relay's switch (also before the claim), 3 the live check after the
  // answer is staged. The relay stops waiting at call 3: the answer is never linked, the sidecar already is.
  stub.setLive(call => call < 3);
  await assert.rejects(harness.publish(runDir, { epoch: 1, req: "req-0001" }), { code: "REQUEST_NOT_LIVE" });
  assert.equal(await exists(path.join(outbox, `resp-${id}.finish.json`)), true, "the sidecar was linked first");
  assert.equal(await exists(path.join(outbox, `resp-${id}.txt`)), false, "the answer was not linked");
  assert.deepEqual((await fs.readdir(outbox)).filter(name => name.startsWith(".")), [], "no staging file is left");
  const sidecarBefore = await fs.readFile(path.join(outbox, `resp-${id}.finish.json`));
  stub.setLive(() => true);
  await assert.rejects(harness.publish(runDir, { epoch: 1, req: "req-0001" }), { code: "PUBLISH_CLAIMED" });
  const published = await harness.publish(runDir, { epoch: 1, req: "req-0001", reclaimReason: "the relay check failed after the sidecar was linked (test)" });
  assert.deepEqual([published.published, published.relayFinishReason], [true, "length"]);
  assert.deepEqual(await fs.readFile(path.join(outbox, `resp-${id}.finish.json`)), sidecarBefore, "the same sidecar, not a second one");
  assert.equal(await exists(path.join(outbox, `resp-${id}.txt`)), true);
});

test("M8 finish-reason bypass: a sidecar of other bytes already in the outbox is never replaced (SIDECAR_EXISTS), and a live relay without the switch refuses the publication (RELAY_SIDECAR_OFF); nothing is published", async t => {
  await t.test("other bytes", async t => {
    const { runDir, id, outbox } = await liveRun(t, { finishReasonSidecar: true });
    await fs.mkdir(outbox, { recursive: true });
    await fs.writeFile(path.join(outbox, `resp-${id}.finish.json`), "someone else's sidecar");
    await assert.rejects(harness.publish(runDir, { epoch: 1, req: "req-0001" }), { code: "SIDECAR_EXISTS" });
    assert.equal(await fs.readFile(path.join(outbox, `resp-${id}.finish.json`), "utf8"), "someone else's sidecar");
    assert.equal(await exists(path.join(outbox, `resp-${id}.txt`)), false);
  });
  await t.test("relay switch off", async t => {
    const { runDir, id, outbox } = await liveRun(t, { finishReasonSidecar: false });
    await assert.rejects(harness.publish(runDir, { epoch: 1, req: "req-0001" }), { code: "RELAY_SIDECAR_OFF" });
    assert.equal(await exists(path.join(runDir, "state", "req-0001", "publish.claim.json")), false, "refused before the publication claim");
    assert.equal(await exists(path.join(outbox, `resp-${id}.finish.json`)), false);
    assert.equal(await exists(path.join(outbox, `resp-${id}.txt`)), false);
  });
});

test("M8 finish-reason bypass: a sidecar in the relay runtime that the harness did not write fails the relay reconciliation", async t => {
  const run = await offlineRun(t, ["One.\n"], { relayFinishReasonSidecar: true });
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  await harness.intake(run.runDir, { epoch: 1 });
  const claimed = await harness.claim(run.runDir, { epoch: 1, req: "req-0001" });
  await cleanAuthor(run, "req-0001", claimed.spawn.prompt, "A whole answer.\n");
  await publishAndAudit(run);
  const id = await relayIdOf(run, "req-0001");
  await fs.mkdir(path.join(run.relay, "done"), { recursive: true });
  await fs.writeFile(path.join(run.relay, "done", `resp-${id}.finish.json`), JSON.stringify({ schemaVersion: relayModule.FINISH_REASON_SIDECAR_SCHEMA, requestId: id, finishReason: "length",
    responseSha256: sha256("A whole answer.\n") }));
  const final = await harness.auditFinal(run.runDir, { write: false });
  assert.deepEqual([final.relayRecords.matched, final.relayRecords.finishSidecarsOutsideHarness.map((item: { id: string }) => item.id), final.passed], [false, [id], false]);
});

test("M8 finish-reason bypass through the real relay: the harness's sidecar makes the relay answer finish_reason length", { timeout: 60_000 }, async t => {
  const base = await offlineRun(t, ["unused"], {});
  const relay = await startRelay(path.join(base.root, "real-relay"), BLIND_MODEL, { [relayModule.FINISH_REASON_SIDECAR_ENV]: "1" });
  t.after(() => relay.stop());
  const runDir = path.join(base.root, "real-run");
  await harness.initRun(runDir, { relayRuntime: relay.runtime, relayOrigin: relay.origin, relayModel: BLIND_MODEL, transcriptRoots: [base.claude], canaryRecord: base.canaryRecord,
    redispatchGraceMs: 0, relayFinishReasonSidecar: true });
  const answer = fetch(`${relay.origin}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: BLIND_MODEL, messages: [{ role: "user", content: "A request.\n" }] }) }).then(response => response.json());
  const deadline = Date.now() + 10_000;
  while (!(await fs.readdir(path.join(relay.runtime, "inbox")).catch(() => [] as string[])).some(name => /^req-\d+\.json$/.test(name))) {
    assert.ok(Date.now() < deadline, relay.output());
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  await harness.beginEpoch(runDir, { label: "coordinator-1" });
  await harness.intake(runDir, { epoch: 1 });
  const claimed = await harness.claim(runDir, { epoch: 1, req: "req-0001" });
  await writeTranscript({ subagents: subagentsOf(base), firstUser: claimed.spawn.prompt, tools: await readAllParts(path.join(runDir, "packets", "req-0001")),
    finalText: "Head, cut at the output lim", stopReason: "max_tokens" });
  assert.equal((await harness.publish(runDir, { epoch: 1, req: "req-0001" })).relayFinishReason, "length");
  const completion = await answer as any;
  assert.deepEqual([completion.choices[0].finish_reason, completion.choices[0].message.content], ["length", "Head, cut at the output lim"]);
  const final = await harness.auditFinal(runDir, { write: false });
  assert.deepEqual([final.channelDifferences.lengthDeliveries, final.relayRecords.matched], [[], true], "req-0001 is not audited yet; the archived sidecar is the harness's");
  const id = JSON.parse(await fs.readFile(path.join(runDir, "state", "req-0001", "identity.json"), "utf8")).relay.id;
  assert.equal(await exists(path.join(relay.runtime, "done", `resp-${id}.finish.json`)), true, "the relay archived the sidecar beside the response");
});
