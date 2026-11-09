// Same-call late-answer storage recovery; actual engine/store fault injection.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { callPaths, CallRecords } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { StorageIoError } from "../../src/lightweight/store.js";
import type { ProviderAnswer } from "../../src/lightweight/types.js";
import { deferred, ScriptedProvider, syntheticAnswer, waitFor } from "./helpers/scriptedProvider.js";
import { exists, newTask, readBytes, readDelivery, readJsonLines, readMeta, readState, readText } from "./helpers/taskFixture.js";
import { checkedNativeSavingFailures, type FailedSavingWrite, type InjectedSavingFailure, type NativeReplacementAttempt, type SavingPhase } from "./helpers/savingFailureLedger.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const cases = [
  { phase: "receipt", failures: 1 },
  { phase: "answer", failures: 1 },
  { phase: "received", failures: 1 },
  { phase: "received", failures: 2 },
] as const;

interface MetaIoEvent {
  sequence: number;
  operation: "readFile" | "rename";
  startMs: number;
  endMs?: number;
  source?: string;
  target: string;
  readsInFlightAtStart: number;
  readsInFlightAtEnd?: number;
  outcome?: "ok" | "error";
  error?: { code?: string; errno?: number; syscall?: string; path?: string; dest?: string };
}

for (const injected of cases) test(`late held answer: actual ${injected.phase} write fails ${injected.failures} time(s), same call saves without a provider resend`, async t => {
  const { root } = await newTask(t);
  const late = deferred<ProviderAnswer>();
  const provider = new ScriptedProvider(() => late.promise); // Offline synthetic provider deliberately ignores abort.
  let callId = "", armed = false, failures = 0, rawWrites = 0;
  const attempts: Record<"receipt" | "answer" | "received", number> = { receipt: 0, answer: 0, received: 0 };
  const observedWrites: { phase: SavingPhase; durableStatus: string; receipt: boolean; answer: boolean; stack: string }[] = [];
  const durableAtFailures: { phase: string; status: string; receipt: boolean; answer: boolean; history: string[] }[] = [];
  const injectedSavingFailures: InjectedSavingFailure[] = [];
  const engine = await LightweightEngine.open(root, { provider, stopGraceMs: 20, store: {
    beforeWrite: async (relative, mutation) => {
      if (!armed || mutation !== "write") return;
      const paths = callPaths(callId);
      if (relative !== paths.meta && relative !== paths.answer) return;
      const durable = await readMeta(root, callId), hasRaw = await exists(root, paths.answer);
      // This observes actual durable producer output. It never fabricates meta/receipt/status/answer bytes.
      const phase = relative === paths.answer ? "answer" : hasRaw ? "received" : "receipt";
      attempts[phase]++;
      observedWrites.push({ phase, durableStatus: durable.status, receipt: Boolean(durable.receipt), answer: hasRaw,
        stack: new Error("Observed actual saving producer").stack ?? "" });
      if (relative === paths.answer) rawWrites++;
      if (phase !== injected.phase || failures >= injected.failures) return;
      durableAtFailures.push({ phase, status: durable.status, receipt: Boolean(durable.receipt), answer: hasRaw,
        history: durable.history.map(entry => entry.status) });
      failures++;
      const failure = new StorageIoError("write", relative, Object.assign(new Error("DETERMINISTIC SYNTHETIC TRANSIENT EIO"), { code: "EIO" }));
      injectedSavingFailures.push({ phase, error: failure });
      throw failure;
    },
  } });
  const running = engine.advance();
  await waitFor(() => provider.count === 1);
  callId = provider.requests[0].callId;
  await engine.stop();
  const settled = await running;
  assert.deepEqual(settled.view.machine, { kind: "waiting_user", reason: "user_stopped" });
  assert.equal((await readMeta(root, callId)).status, "sent_after_stop");
  assert.equal(await exists(root, ".engine-lock"), false);
  const requestBefore = await readBytes(root, callPaths(callId).request);
  const inputsBefore = await readBytes(root, callPaths(callId).inputs);
  const stateBefore = await readBytes(root, "run/state.json");
  const answer = syntheticAnswer(provider.requests[0]);
  const actualWriteFailures: { phase: string; code: string | null; causeCode: string | null; message: string }[] = [];
  const failedSavingWrites: FailedSavingWrite[] = [], nativeReplacementAttempts: NativeReplacementAttempt[] = [];
  const writeText = engine.store.writeText.bind(engine.store);
  t.mock.method(engine.store, "writeText", async (relative: string, content: string | Uint8Array) => {
    const before = observedWrites.length;
    const startMs = performance.now();
    try { await writeText(relative, content); }
    catch (error) {
      if (armed && observedWrites.length > before) {
        const observed = observedWrites.at(-1)!;
        assert.equal(observedWrites.length, before + 1, "one failed whole write has one saving producer point");
        failedSavingWrites.push({ phase: observed.phase, producerIndex: before, error, startMs, endMs: performance.now() });
        actualWriteFailures.push({ phase: observed.phase, code: (error as NodeJS.ErrnoException).code ?? null,
          causeCode: ((error as Error).cause as NodeJS.ErrnoException | undefined)?.code ?? null,
          message: error instanceof Error ? error.message : String(error) });
      }
      throw error; // Passthrough: no retry, substitute success or changed write arguments here.
    }
  });
  const metaPath = path.join(root, callPaths(callId).meta);
  const metaIoLimit = 2_048;
  const metaIoEvents: MetaIoEvent[] = [];
  let metaIoSequence = 0, metaReadsInFlight = 0;
  const observeMetaIo = <T>(operation: MetaIoEvent["operation"], target: string, invoke: () => Promise<T>, source?: string): Promise<T> => {
    if (operation === "readFile") metaReadsInFlight++;
    const event: MetaIoEvent = { sequence: ++metaIoSequence, operation, startMs: performance.now(), target,
      ...(source === undefined ? {} : { source }), readsInFlightAtStart: metaReadsInFlight };
    metaIoEvents.push(event);
    const producerIndex = observedWrites.length - 1;
    if (metaIoEvents.length > metaIoLimit) metaIoEvents.shift();
    const finish = (outcome: "ok" | "error", error?: unknown) => {
      if (operation === "readFile") metaReadsInFlight--;
      event.endMs = performance.now();
      event.readsInFlightAtEnd = metaReadsInFlight;
      event.outcome = outcome;
      if (outcome === "error") {
        const failure = error as NodeJS.ErrnoException & { path?: string; dest?: string };
        event.error = { code: failure?.code, errno: failure?.errno, syscall: failure?.syscall, path: failure?.path, dest: failure?.dest };
      }
      if (operation === "rename") nativeReplacementAttempts.push({ producerIndex, source: source!, target,
        error: outcome === "error" ? error : null, startMs: event.startMs, endMs: event.endMs });
    };
    let pending: Promise<T>;
    try { pending = invoke(); }
    catch (error) { finish("error", error); throw error; }
    // Observers retain no file content and never await, retry, replace or reject the native Promise.
    void pending.then(() => { finish("ok"); }, error => { finish("error", error); });
    return pending;
  };
  const nativeRename = fs.rename.bind(fs), nativeReadFile = fs.readFile.bind(fs);
  t.mock.method(fs, "rename", (...args: Parameters<typeof fs.rename>) => {
    if (!armed || (args[0] !== metaPath && args[1] !== metaPath)) return nativeRename(...args);
    return observeMetaIo("rename", String(args[1]), () => nativeRename(...args), String(args[0]));
  });
  t.mock.method(fs, "readFile", (...args: Parameters<typeof fs.readFile>) => {
    if (!armed || args[0] !== metaPath) return nativeReadFile(...args);
    return observeMetaIo("readFile", metaPath, () => nativeReadFile(...args));
  });
  const metaIoDiagnostic = () => ({ runtime: { node: process.version, uv: process.versions.uv, execPath: process.execPath,
    platform: process.platform, pid: process.pid, performanceTimeOriginEpochMs: performance.timeOrigin },
    metaIo: { clock: "process-performance-now-ms", limit: metaIoLimit, total: metaIoSequence,
      dropped: metaIoSequence - metaIoEvents.length, readsInFlight: metaReadsInFlight, events: metaIoEvents } });
  armed = true;
  late.resolve(answer);
  try {
    // EXACT existing helper/default 5 s deadline. No user resume/advance/reopen assists background saving.
    await waitFor(async () => (await readMeta(root, callId)).status === "received");
  } catch (error) {
    const meta = await readMeta(root, callId);
    t.diagnostic(JSON.stringify({ syntheticLateSaveFailure: true, callId, status: meta.status, hasReceipt: Boolean(meta.receipt),
      hasAnswer: await exists(root, callPaths(callId).answer), failures, attempts, durableAtFailures, providerCalls: provider.count,
      ...metaIoDiagnostic() }));
    throw error;
  }
  await waitFor(async () => (await readJsonLines<{ kind: string }>(root, "run/activity.jsonl")).some(entry => entry.kind === "late_answer_saved"));
  if (attempts[injected.phase] !== injected.failures + 1) t.diagnostic(JSON.stringify({ savingAdditionalNativeFailure: true,
    injected, failures, attempts, observedWrites, actualWriteFailures, activities: await readJsonLines(root, "run/activity.jsonl"),
    ...metaIoDiagnostic() }));
  assert.equal(failures, injected.failures);
  const nativeFailures = checkedNativeSavingFailures(failedSavingWrites, injectedSavingFailures, nativeReplacementAttempts,
    metaPath, callPaths(callId).meta, process.platform);
  assert.equal(attempts[injected.phase], injected.failures + nativeFailures[injected.phase] + 1,
    "each injected or exact native whole-write failure is retried at the same producer point; extra successes fail");
  for (const phase of ["receipt", "answer", "received"] as const)
    assert.equal(attempts[phase], 1 + failedSavingWrites.filter(item => item.phase === phase).length
      + (phase === "receipt" ? failedSavingWrites.filter(item => item.phase === "answer").length : 0),
    "each phase keeps the original save sequence: a failed raw answer repeats its receipt, no other extra success is admitted");
  assert.equal(durableAtFailures.length, injected.failures);
  assert.ok(durableAtFailures.every(item => item.status === "sent_after_stop" && item.history.at(-1) === "sent_after_stop"));
  assert.ok(durableAtFailures.every(item => item.receipt === (injected.phase !== "receipt") && item.answer === (injected.phase === "received")));
  assert.equal(rawWrites, injected.phase === "answer" ? 2 : 1, "an already saved raw answer is never rewritten by final-status recovery");
  const meta = await readMeta(root, callId);
  assert.deepEqual(meta.history.map(entry => entry.status), ["prepared", "sent", "sent_after_stop", "received"]);
  assert.equal(meta.receipt?.stoppedWhileInFlight, true);
  assert.deepEqual(meta.receipt?.usage, answer.usage);
  assert.equal(await readText(root, callPaths(callId).answer), answer.text);
  assert.deepEqual(await readBytes(root, callPaths(callId).request), requestBefore);
  assert.deepEqual(await readBytes(root, callPaths(callId).inputs), inputsBefore);
  assert.deepEqual(await readBytes(root, "run/state.json"), stateBefore, "late storage is not an advance or delivery");
  assert.equal((await readState(root)).position.delivered.length, 0);
  assert.equal(await exists(root, `${stageDirectory(FIRST)}/delivery.json`), false);
  assert.equal(provider.count, 1);
  assert.deepEqual(provider.callIds, [callId]);
  assert.equal(await new CallRecords(engine.store, () => new Date().toISOString()).countSent(), 1);
  const activities = await readJsonLines<{ kind: string; detail: string }>(root, "run/activity.jsonl");
  assert.equal(activities.filter(entry => entry.kind === "late_answer_save_retry").length, 1, "one best-effort retry notice, even after two storage failures");
  assert.equal(activities.filter(entry => entry.kind === "late_answer_saved").length, 1);
  armed = false;
  const resumed = await engine.resume();
  assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
  assert.deepEqual((await readDelivery(root, FIRST)).callIds, [callId]);
  assert.equal(provider.count, 1, "the saved answer, not a new provider request, supplies resume");
});
