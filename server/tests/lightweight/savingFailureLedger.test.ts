// Explicitly synthetic validation fixtures: these are not native I/O or measured recovery runs.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { StorageIoError } from "../../src/lightweight/store.js";
import { checkedNativeSavingFailures, type FailedSavingWrite, type InjectedSavingFailure, type NativeReplacementAttempt } from "./helpers/savingFailureLedger.js";

const relative = "calls/call-synthetic/meta.json", target = path.resolve("synthetic-test-only", relative);
const source = path.join(path.dirname(target), ".meta.json.11111111-2222-3333-4444-555555555555.tmp");
function syntheticNative() {
  const attempts: NativeReplacementAttempt[] = Array.from({ length: 8 }, (_, index) => ({ producerIndex: 7, source, target,
    error: Object.assign(new Error("EXPLICIT SYNTHETIC sharing failure"), { code: "EPERM", syscall: "rename", path: source, dest: target }),
    startMs: 10 + index * 10, endMs: 11 + index * 10 }));
  const failed: FailedSavingWrite = { phase: "received", producerIndex: 7,
    error: new StorageIoError("write", relative, attempts.at(-1)!.error), startMs: 0, endMs: 100 };
  return { attempts, failed };
}
function injected() {
  const error = new StorageIoError("write", relative, Object.assign(new Error("EXPLICIT SYNTHETIC injection"), { code: "EIO" }));
  const known: InjectedSavingFailure = { phase: "received", error };
  const failed: FailedSavingWrite = { phase: "received", producerIndex: 3, error: new StorageIoError("write", relative, error), startMs: 0, endMs: 1 };
  return { known, failed };
}

test("synthetic ledger counts eight bound native attempts as one whole failure, and only exact injected error identities as injected failures", () => {
  const actual = syntheticNative(), one = injected();
  assert.deepEqual(checkedNativeSavingFailures([one.failed], [one.known], [], target, relative, "win32"), { receipt: 0, answer: 0, received: 0 });
  assert.deepEqual(checkedNativeSavingFailures([one.failed, actual.failed], [one.known], actual.attempts, target, relative, "win32"),
    { receipt: 0, answer: 0, received: 1 });
});

for (const mutation of ["code", "target", "source", "syscall", "cause_identity", "fewer", "extra", "success",
  "producer", "outside_interval", "overlapping", "operation", "relative", "answer", "platform", "duplicate"] as const)
  test(`synthetic ledger refuses ${mutation}; no code-only or generic extra-write allowance`, () => {
    const actual = syntheticNative(); let platform = "win32";
    switch (mutation) {
      case "code": (actual.attempts[0].error as NodeJS.ErrnoException).code = "EIO"; break;
      case "target": actual.attempts[0].target += "-other"; break;
      case "source": actual.attempts[0].source += "-other"; break;
      case "syscall": (actual.attempts[0].error as NodeJS.ErrnoException).syscall = "open"; break;
      case "cause_identity": actual.failed.error = new StorageIoError("write", relative, Object.assign(new Error("same code but not native original"), { code: "EPERM" })); break;
      case "fewer": actual.attempts.shift(); break;
      case "extra": actual.attempts.push({ ...actual.attempts[0] }); break;
      case "success": actual.attempts[0].error = null; break;
      case "producer": actual.attempts[0].producerIndex++; break;
      case "outside_interval": actual.attempts[0].startMs = -1; break;
      case "overlapping": actual.attempts[1].startMs = actual.attempts[0].startMs; break;
      case "operation": actual.failed.error = new StorageIoError("append", relative, actual.attempts.at(-1)!.error); break;
      case "relative": actual.failed.error = new StorageIoError("write", `${relative}-other`, actual.attempts.at(-1)!.error); break;
      case "answer": actual.failed.phase = "answer"; break;
      case "platform": platform = "linux"; break;
      case "duplicate": break;
    }
    assert.throws(() => checkedNativeSavingFailures(mutation === "duplicate" ? [actual.failed, actual.failed] : [actual.failed],
      [], actual.attempts, target, relative, platform));
  });

test("synthetic ledger rejects a missing/duplicated injection, forged hook errors, and an injection that reached native replacement", () => {
  const one = injected();
  assert.throws(() => checkedNativeSavingFailures([], [one.known], [], target, relative, "win32"));
  assert.throws(() => checkedNativeSavingFailures([one.failed, one.failed], [one.known], [], target, relative, "win32"));
  const forged = { ...one.failed, error: new StorageIoError("write", relative, Object.assign(new Error("hook-created EPERM"), { code: "EPERM" })) };
  assert.throws(() => checkedNativeSavingFailures([forged], [], [], target, relative, "win32"));
  const actual = syntheticNative(); actual.attempts[0].producerIndex = one.failed.producerIndex;
  assert.throws(() => checkedNativeSavingFailures([one.failed], [one.known], actual.attempts, target, relative, "win32"));
});
