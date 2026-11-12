// Real native Windows replacement exhaustion in the existing stopped-call late-answer saving chain.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { callPaths, CallRecords } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { StorageIoError } from "../../src/lightweight/store.js";
import type { ProviderAnswer } from "../../src/lightweight/types.js";
import { checkedNativeSavingFailures, type FailedSavingWrite, type NativeReplacementAttempt, type SavingPhase } from "./helpers/savingFailureLedger.js";
import { deferred, ScriptedProvider, syntheticAnswer, waitFor } from "./helpers/scriptedProvider.js";
import { callIdsOnDisk, exists, newTask, readBytes, readDelivery, readJsonLines, readMeta, readState, readText } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const WINDOWS = { skip: process.platform !== "win32" && "Requires actual Windows target-open replacement semantics" };

test("late held answer: one real 8-rename native failure retries the same received producer after the target reader closes", WINDOWS, async t => {
  const { root } = await newTask(t);
  const late = deferred<ProviderAnswer>();
  const provider = new ScriptedProvider(() => late.promise); // Ordinary offline provider deliberately ignores abort.
  let callId = "", armed = false, metaPath = "";
  const attempts: Record<SavingPhase, number> = { receipt: 0, answer: 0, received: 0 };
  const observedWrites: { phase: SavingPhase; durableStatus: string; receipt: boolean; answer: boolean }[] = [];
  const failedSavingWrites: FailedSavingWrite[] = [], nativeReplacementAttempts: NativeReplacementAttempt[] = [];
  const metaUnlinks: string[] = [];
  const observationLimit = 2_048;
  let observationOverflow = false, observerError: unknown, releaseError: unknown;
  let receivedWriteCompleted = false;
  let held: FileHandle | undefined, heldClose: Promise<void> | undefined;
  let heldBytes: Buffer | undefined, heldIdentity: { dev: bigint; ino: bigint } | undefined;
  let heldAtMs = 0, releasedAtMs = 0, releasedAfterRejectedWrite = false, releaseCompleted = false;
  const closeHeld = (): Promise<void> => held ? heldClose ??= held.close() : Promise.resolve();
  const engine = await LightweightEngine.open(root, { provider, stopGraceMs: 20, store: {
    beforeWrite: async (relative, mutation) => {
      if (!armed || mutation !== "write") return;
      const paths = callPaths(callId);
      if (relative !== paths.meta && relative !== paths.answer) return;
      const durable = await readMeta(root, callId), hasRaw = await exists(root, paths.answer);
      const phase: SavingPhase = relative === paths.answer ? "answer" : hasRaw ? "received" : "receipt";
      attempts[phase]++;
      observedWrites.push({ phase, durableStatus: durable.status, receipt: Boolean(durable.receipt), answer: hasRaw });
      if (phase !== "received" || held) return;
      assert.equal(durable.status, "sent_after_stop");
      assert.ok(durable.receipt && hasRaw, "the real receipt and complete raw answer precede this actual status write");
      held = await fs.open(metaPath, "r"); // Hold only the existing real target, after the store's own temporary writer closed.
      heldAtMs = performance.now();
      heldBytes = await readBytes(root, paths.meta);
      const identity = await held.stat({ bigint: true });
      heldIdentity = { dev: identity.dev, ino: identity.ino };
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
  const paths = callPaths(callId);
  metaPath = path.join(root, paths.meta);
  const requestBefore = await readBytes(root, paths.request), inputsBefore = await readBytes(root, paths.inputs);
  const stateBefore = await readBytes(root, "run/state.json"), answer = syntheticAnswer(provider.requests[0]);

  const nativeRename = fs.rename, nativeUnlink = fs.unlink, writeText = engine.store.writeText;
  t.mock.method(fs, "rename", (...args: Parameters<typeof fs.rename>) => {
    const observed = armed && args[1] === metaPath;
    const producerIndex = observedWrites.length - 1, startMs = performance.now();
    const pending: Promise<void> = Reflect.apply(nativeRename, fs, args);
    if (!observed) return pending;
    const finish = (error: unknown) => {
      if (nativeReplacementAttempts.length >= observationLimit) { observationOverflow = true; return; }
      nativeReplacementAttempts.push({ producerIndex, source: String(args[0]), target: String(args[1]),
        error, startMs, endMs: performance.now() });
    };
    void pending.then(() => { finish(null); }, error => { finish(error); });
    return pending; // Original arguments, one original native invocation, original Promise/error object.
  });
  t.mock.method(fs, "unlink", (...args: Parameters<typeof fs.unlink>) => {
    const filename = String(args[0]);
    if (armed && (filename === metaPath || (path.dirname(filename) === path.dirname(metaPath)
      && /^\.meta\.json\.[0-9a-f-]{36}\.tmp$/.test(path.basename(filename))))) metaUnlinks.push(filename);
    return Reflect.apply(nativeUnlink, fs, args);
  });

  const failedMetaSources = (): string[] => failedSavingWrites.map(failure => {
    const original = nativeReplacementAttempts.find(item => item.producerIndex === failure.producerIndex);
    assert.ok(original, "each cleanup belongs to an observed original native producer");
    return original.source;
  });
  const releaseAfterRejection = async (failure: FailedSavingWrite): Promise<void> => {
    try {
      assert.equal(failure.phase, "received");
      assert.ok(held && heldBytes && heldIdentity);
      assert.deepEqual(checkedNativeSavingFailures([failure], [], nativeReplacementAttempts, metaPath, paths.meta, process.platform),
        { receipt: 0, answer: 0, received: 1 }, "all 8 original native failures belong to one rejected received write");
      const receiptFailures = failedSavingWrites.filter(item => item.phase === "receipt");
      assert.deepEqual(checkedNativeSavingFailures(failedSavingWrites, [], nativeReplacementAttempts, metaPath, paths.meta, process.platform),
        { receipt: receiptFailures.length, answer: 0, received: 1 }, "any earlier receipt retry also requires 8 exhausted original native attempts");
      assert.deepEqual(await readBytes(root, paths.meta), heldBytes, "the failed replacement preserves the old durable meta bytes");
      const retained = await fs.lstat(metaPath, { bigint: true });
      assert.equal(retained.dev, heldIdentity.dev);
      assert.equal(retained.ino, heldIdentity.ino, "the existing destination was not unlinked or replaced to force success");
      assert.deepEqual(metaUnlinks, failedMetaSources(), "each original failed write removed only its own completed temporary file");
      for (const source of failedMetaSources()) await assert.rejects(fs.lstat(source), { code: "ENOENT" },
        "each rejected original write completed its own temporary-file cleanup");
      assert.equal((await readMeta(root, callId)).status, "sent_after_stop");
      assert.equal(await readText(root, paths.answer), answer.text);
      assert.deepEqual(await readBytes(root, "run/state.json"), stateBefore);
      assert.equal(await exists(root, `${stageDirectory(FIRST)}/delivery.json`), false);
      assert.equal(provider.count, 1);
      releasedAfterRejectedWrite = true;
    } finally {
      await closeHeld();
      releasedAtMs = performance.now();
    }
  };
  t.mock.method(engine.store, "writeText", (...args: Parameters<typeof engine.store.writeText>) => {
    const producerIndex = observedWrites.length, startMs = performance.now();
    const pending: Promise<void> = Reflect.apply(writeText, engine.store, args);
    if (!armed || (args[0] !== paths.meta && args[0] !== paths.answer)) return pending;
    void pending.then(() => {
      // Observe the ORIGINAL whole-write completion, not a synthetic storage success.
      // Polling meta while receipt/replacement runs creates another real Windows reader
      // and can exhaust an unrelated receipt producer before the deliberately held one.
      if (observedWrites[producerIndex]?.phase === "received") receivedWriteCompleted = true;
    }, error => {
      try {
        assert.equal(observedWrites.length, producerIndex + 1, "one actual whole-write rejection belongs to one producer point");
        const failure: FailedSavingWrite = { phase: observedWrites[producerIndex].phase, producerIndex, error,
          startMs, endMs: performance.now() };
        failedSavingWrites.push(failure);
        // This side observer runs only after the ORIGINAL whole write has rejected, including temporary-file cleanup.
        if (failure.phase === "received") {
          void releaseAfterRejection(failure).then(() => { releaseCompleted = true; }, error => { releaseError = error; releaseCompleted = true; });
        } else {
          assert.equal(failure.phase, "receipt", "only a real receipt failure may precede the held received producer");
          assert.equal(held, undefined, "an earlier receipt failure cannot release the received producer's reader");
        }
      } catch (error) { observerError = error; }
    });
    return pending; // No async wrapper, synthetic rejection/success, altered arguments or observer-controlled retry.
  });

  try {
    armed = true;
    late.resolve(answer);
    // Unchanged helper/deadline, but no extra target reader races either native producer.
    // The flag can become true only after the original received write actually resolves;
    // the durable meta/answer, native rename, retry and cleanup are independently checked below.
    await waitFor(() => receivedWriteCompleted);
    await waitFor(() => releaseCompleted);
    assert.equal(observerError, undefined);
    assert.equal(releaseError, undefined);
    await waitFor(async () => (await readJsonLines<{ kind: string }>(root, "run/activity.jsonl")).some(entry => entry.kind === "late_answer_saved"));

    assert.equal(observationOverflow, false);
    assert.equal(releasedAfterRejectedWrite, true);
    const receiptFailures = failedSavingWrites.filter(item => item.phase === "receipt");
    const receivedFailures = failedSavingWrites.filter(item => item.phase === "received");
    assert.equal(receivedFailures.length, 1, "exactly one received producer fails while its real target is held");
    const failure = receivedFailures[0];
    const receivedProducers = observedWrites.flatMap((item, index) => item.phase === "received" ? [index] : []);
    assert.equal(receivedProducers.length, 2, "the received status has one exhausted write and one later retry");
    assert.ok(failure.error instanceof StorageIoError);
    assert.equal(failure.error.code, "EPERM");
    assert.equal(failure.producerIndex, receivedProducers[0]);
    assert.deepEqual(receiptFailures.map(item => item.producerIndex), receiptFailures.map((_, index) => index),
      "each earlier exhausted receipt producer precedes the successful receipt and the held received write");
    assert.deepEqual(checkedNativeSavingFailures(failedSavingWrites, [], nativeReplacementAttempts, metaPath, paths.meta, process.platform),
      { receipt: receiptFailures.length, answer: 0, received: 1 }, "each failed saving producer requires its own 8 exhausted original native attempts");
    const failedNative = nativeReplacementAttempts.filter(item => item.producerIndex === failure.producerIndex);
    for (const attempt of failedNative) {
      const error = attempt.error as NodeJS.ErrnoException;
      assert.equal(error.code, "EPERM");
      assert.equal(error.errno, -4048);
      assert.ok(attempt.startMs >= heldAtMs && attempt.endMs <= releasedAtMs);
    }
    assert.equal(failure.error.cause, failedNative[7].error, "the producer retains the actual terminal native error object");
    assert.ok(releasedAtMs >= failure.endMs, "the held reader is released after genuine whole-write rejection, never by a guessed timer");
    assert.deepEqual(attempts, { receipt: receiptFailures.length + 1, answer: 1, received: 2 });
    assert.deepEqual(observedWrites.map(item => item.phase), [...receiptFailures.map(() => "receipt"), "receipt", "answer", "received", "received"]);
    assert.ok(observedWrites.every(item => item.durableStatus === "sent_after_stop"));
    const recoveredNative = nativeReplacementAttempts.filter(item => item.producerIndex === receivedProducers[1]);
    assert.ok(recoveredNative.length > 0 && recoveredNative.at(-1)?.error === null, "the same received producer eventually succeeds through native rename");
    assert.ok(recoveredNative.every(item => item.startMs >= releasedAtMs && item.source !== failedNative[0].source));
    assert.equal(metaUnlinks.includes(metaPath), false);
    assert.deepEqual(metaUnlinks, failedMetaSources());

    const meta = await readMeta(root, callId);
    assert.deepEqual(meta.history.map(entry => entry.status), ["prepared", "sent", "sent_after_stop", "received"]);
    assert.equal(meta.receipt?.stoppedWhileInFlight, true);
    assert.deepEqual(meta.receipt?.usage, answer.usage);
    assert.equal(meta.receipt?.finishReason, answer.finishReason);
    assert.equal(await readText(root, paths.answer), answer.text);
    assert.deepEqual(await readBytes(root, paths.request), requestBefore);
    assert.deepEqual(await readBytes(root, paths.inputs), inputsBefore);
    assert.deepEqual(await readBytes(root, "run/state.json"), stateBefore, "late storage is not an advance or delivery");
    assert.equal((await readState(root)).position.delivered.length, 0);
    assert.equal(await exists(root, `${stageDirectory(FIRST)}/delivery.json`), false);
    assert.deepEqual(await callIdsOnDisk(root), [callId]);
    assert.equal(provider.count, 1);
    assert.deepEqual(provider.callIds, [callId]);
    assert.equal(await new CallRecords(engine.store, () => new Date().toISOString()).countSent(), 1);
    const activities = await readJsonLines<{ kind: string }>(root, "run/activity.jsonl");
    assert.equal(activities.filter(entry => entry.kind === "late_answer_save_retry").length, failedSavingWrites.length,
      "one actual late-save retry is recorded for each exhausted original producer");
    assert.equal(activities.filter(entry => entry.kind === "late_answer_saved").length, 1);

    armed = false;
    const resumed = await engine.resume();
    assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
    assert.deepEqual((await readDelivery(root, FIRST)).callIds, [callId]);
    assert.equal(provider.count, 1, "resume delivers the saved answer without a provider resend");
  } catch (error) {
    t.diagnostic(JSON.stringify({ actualNativeLateSaveFailure: true, runtime: { node: process.version, uv: process.versions.uv,
      platform: process.platform, execPath: process.execPath }, attempts, observedWrites, heldAtMs, releasedAtMs,
      releasedAfterRejectedWrite, releaseCompleted, receivedWriteCompleted, observationOverflow, providerCalls: provider.count,
      failedSavingWrites, nativeReplacementAttempts, metaUnlinks }));
    throw error;
  } finally { await closeHeld(); }
});
