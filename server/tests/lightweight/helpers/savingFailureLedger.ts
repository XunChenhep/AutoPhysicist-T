// Test-only accounting of actual failed producer writes. No storage seam, retry or substitute success.
import assert from "node:assert/strict";
import path from "node:path";
import { StorageIoError } from "../../../src/lightweight/store.js";

export type SavingPhase = "receipt" | "answer" | "received";
export interface InjectedSavingFailure { phase: SavingPhase; error: unknown }
export interface FailedSavingWrite {
  phase: SavingPhase; producerIndex: number; error: unknown; startMs: number; endMs: number;
}
export interface NativeReplacementAttempt {
  producerIndex: number; source: string; target: string; error: unknown; startMs: number; endMs: number;
}

/**
 * Only a fully exhausted, original native replacement failure can add one failed whole write.
 * Eight internal rename attempts count as ONE, not eight. An unrelated/hook-made error never qualifies.
 */
export function checkedNativeSavingFailures(failed: readonly FailedSavingWrite[], injected: readonly InjectedSavingFailure[],
  native: readonly NativeReplacementAttempt[], metaPath: string, metaRelative: string, platform: string) {
  const counts: Record<SavingPhase, number> = { receipt: 0, answer: 0, received: 0 };
  const consumed = new Set<InjectedSavingFailure>(), producers = new Set<number>(), sources = new Set<string>();
  for (const failure of failed) {
    assert.ok(!producers.has(failure.producerIndex), "one producer write has one terminal failure");
    producers.add(failure.producerIndex);
    assert.ok(failure.error instanceof StorageIoError && failure.error.operation === "write");
    const cause = failure.error.cause;
    const known = injected.find(item => item.phase === failure.phase && item.error === cause && !consumed.has(item));
    if (known) {
      assert.equal(native.filter(item => item.producerIndex === failure.producerIndex).length, 0,
        "an injected beforeWrite failure never reaches native replacement");
      consumed.add(known); continue;
    }
    assert.equal(platform, "win32", "native sharing allowance is Windows-only");
    assert.equal(failure.error.relativePath, metaRelative, "only this call's existing meta target qualifies");
    assert.ok(failure.phase === "receipt" || failure.phase === "received", "a new raw-answer target is not invented");
    assert.ok(Number.isFinite(failure.startMs) && Number.isFinite(failure.endMs) && failure.endMs >= failure.startMs);
    const attempts = native.filter(item => item.producerIndex === failure.producerIndex);
    assert.equal(attempts.length, 8, "the unchanged store replacement bound must really be exhausted");
    const source = attempts[0].source;
    assert.equal(path.dirname(source), path.dirname(metaPath));
    assert.match(path.basename(source), /^\.meta\.json\.[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.tmp$/);
    assert.ok(!sources.has(source), "each failed whole write owns a different completed temporary file");
    sources.add(source);
    assert.equal(attempts.at(-1)?.error, cause, "terminal original native error object is this whole-write cause");
    let previousEnd = failure.startMs;
    for (const attempt of attempts) {
      assert.equal(attempt.target, metaPath);
      assert.equal(attempt.source, source, "all eight native attempts retain the same completed temporary file");
      const error = attempt.error as NodeJS.ErrnoException & { dest?: string };
      assert.ok(error instanceof Error && ["EPERM", "EACCES", "EBUSY"].includes(error.code ?? ""));
      assert.equal(error.syscall, "rename"); assert.equal(error.path, source); assert.equal(error.dest, metaPath);
      assert.ok(Number.isFinite(attempt.startMs) && Number.isFinite(attempt.endMs)
        && attempt.startMs >= previousEnd && attempt.endMs >= attempt.startMs && attempt.endMs <= failure.endMs,
      "native attempts belong to this failed producer's actual interval and remain serial");
      previousEnd = attempt.endMs;
    }
    counts[failure.phase]++;
  }
  assert.equal(consumed.size, injected.length, "every injected write failure reached the saving producer exactly once");
  return counts;
}
