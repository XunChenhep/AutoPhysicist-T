// Neutral fake process records only: no executable, model, service, API, native
// session, scientific task, qualification or private-record access.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { readCodexFailedAuthorEvidence, readCodexAuthorEvidence } from "../../lightweight/blind/codexAuthor.mjs";
import { codexArguments, codexPromptForManifest, loadCodexInstruction } from "../../lightweight/blind/codexChannel.mjs";
import { DIRECT_INPUT_PROTOCOL } from "../../lightweight/blind/codexReadTransport.mjs";
import { directInputObservation } from "../../lightweight/blind/codexDirectInput.mjs";
import { writePacket } from "../../lightweight/blind/packet.mjs";
import { samePath, sha256 } from "../../lightweight/blind/common.mjs";

const jsonBytes = value => Buffer.from(`${JSON.stringify(value)}\n`);
const writeJson = (file, value) => fs.writeFile(file, jsonBytes(value));
const ROOT_ID = { pid: 777, parentPid: 1, creationTime: "123456" };

async function fixture(t, { startup = false, internalPartial = true, frozenBase = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "blind-failed-proof-neutral-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const recordDir = path.join(root, "launch"), manifestFile = path.join(root, "manifest.json"), executable = path.join(root, "never-run.exe");
  await fs.mkdir(recordDir);
  await fs.writeFile(executable, "Neutral hashable placeholder, never executed.\n");
  const instruction = await loadCodexInstruction(DIRECT_INPUT_PROTOCOL);
  const manifest = await writePacket({ packetDir: path.join(root, "packet"), requestBytes: Buffer.from("Neutral synthetic request.\n"), instruction });
  await writeJson(manifestFile, manifest);
  const prompt = await codexPromptForManifest(manifest, DIRECT_INPUT_PROTOCOL), token = "neutral-exact-claim";
  const claim = { token, prompt }, reservation = { recordDir, claimToken: token, reservedAt: "2026-10-15T00:00:00.000Z" };
  const profile = { executable, executableSha256: sha256(await fs.readFile(executable)), readerTransport: DIRECT_INPUT_PROTOCOL,
    authorModel:"neutral-model", sessionsRoot: path.join(root, "DO-NOT-READ-native-sessions") };
  let baseInstructionsFile = null;
  if (frozenBase) {
    const base = Buffer.from("Neutral fixed base, not an answer.\n"), sourceFile = path.join(root, "base-source.txt");
    await fs.writeFile(sourceFile, base);
    baseInstructionsFile = path.join(recordDir, "base-instructions.txt");
    await fs.writeFile(baseInstructionsFile, base);
    profile.contextPin = { base:{ bytes:base.length, sha256:sha256(base) } };
    profile.baseInstructions = { policy:"codex-exact-qualified-base-instructions-v1", file:sourceFile, ...profile.contextPin.base };
  }
  await writeJson(path.join(recordDir, "direct-input.json"), directInputObservation(manifest, prompt));
  const modelSelection = { policy:"codex-explicit-model-selection-v1", model:profile.authorModel };
  const launch = { schemaVersion: "lightweight-codex-launch-v1", startedAt: "2026-10-15T00:00:00.001Z", executable, modelSelection,
    executableSha256: profile.executableSha256, executableReadError: null,
    args: codexArguments({ packetDir: manifest.packetDir, manifestFile, readerTransport: DIRECT_INPUT_PROTOCOL, modelSelection, baseInstructionsFile }), cwd: manifest.packetDir,
    ...(baseInstructionsFile ? { baseInstructions:{ ...profile.baseInstructions, file:baseInstructionsFile, source:profile.baseInstructions } } : {}),
    manifestSha256: sha256(await fs.readFile(manifestFile)), promptSha256: sha256(prompt), timeoutMs: 1000, cleanupGraceMs: 1000,
    maxOutputBytes: 1024 * 1024, requireAllParts: true, readerTransport: DIRECT_INPUT_PROTOCOL, manifestFile,
    promptBytes: Buffer.byteLength(prompt), input: { bytes: Buffer.byteLength(prompt), sha256: sha256(prompt) },
    directInputSha256: sha256(await fs.readFile(path.join(recordDir, "direct-input.json"))), claimToken: token };
  const stdout = startup || !internalPartial ? Buffer.alloc(0) : Buffer.from('not-json\n{"type":"item.delta","text":"neutral internal partial, not a delivered answer"}\n');
  const stderr = startup ? Buffer.alloc(0) : Buffer.from("Neutral local process failed.\n");
  const completion = { schemaVersion: "lightweight-codex-process-v1", passed: false, pid: startup ? null : ROOT_ID.pid,
    rootIdentity: startup ? null : ROOT_ID, exitCode: startup ? -4058 : 1, signal: null, startupError: startup ? "ENOENT" : null,
    startedAt: "2026-10-15T00:00:00.002Z", completedAt: "2026-10-15T00:00:00.005Z", elapsedMs: 3,
    timedOut: false, interrupted: null, outputLimitExceeded: false, stopReasons: startup ? ["startup_error"] : [],
    timeoutMs: launch.timeoutMs, cleanupGraceMs: launch.cleanupGraceMs, maxOutputBytes: launch.maxOutputBytes,
    closeConfirmed: true, cleanupConfirmed: true, logsComplete: true, cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [],
    capturedBytes: { stdout: stdout.length, stderr: stderr.length }, observedBytes: { stdout: stdout.length, stderr: stderr.length },
    observedSha256: { stdout: sha256(stdout), stderr: sha256(stderr) }, stdoutSha256: sha256(stdout), stderrSha256: sha256(stderr),
    inventoryVerification: { schemaVersion: "lightweight-codex-inventory-verification-v1", failureLimit: 3, attempts: 2, failures: 0,
      eventsTruncated: false, events: [], closeElapsedMs: 2,
      finalScan: { sequence: 2, phase: "cleanup", startedElapsedMs: 2, finishedElapsedMs: 3, closedAtStart: true } }, claimToken: token };
  const audit = { schemaVersion: "lightweight-codex-launch-failed-v1", passed: false, findings: ["codex_launch_not_normally_completed"],
    nativeTranscript: null, recordDir };
  async function save() {
    await writeJson(path.join(recordDir, "launch.json"), launch);
    completion.launchSha256 = sha256(await fs.readFile(path.join(recordDir, "launch.json")));
    await writeJson(path.join(recordDir, "completion.json"), completion);
    audit.launchSha256 = completion.launchSha256; audit.completion = structuredClone(completion);
    audit.stdout = { sha256: sha256(stdout), exitCode: completion.exitCode };
    await writeJson(path.join(recordDir, "audit.json"), audit);
    await fs.writeFile(path.join(recordDir, "stdout.jsonl"), stdout); await fs.writeFile(path.join(recordDir, "stderr.txt"), stderr);
  }
  await save();
  const args = { recordDir, manifestFile, profile, claim, reservation };
  return { root, recordDir, manifestFile, executable, manifest, launch, completion, audit, profile, claim, reservation, stdout, stderr, args, save };
}

// Inject only at real fs method/handle boundaries used by the production failed
// reader. No substitute reader, invented bytes, process or qualification runs.
// An explicit stat hook below is a labelled metadata fault, not an OS guarantee.
function observeFailureFileReads(t, target, hooks = {}) {
  const open = fs.open.bind(fs), restores = [], work = { opens: 0, reads: 0, closes: 0 };
  const mocked = t.mock.method(fs, "open", async (...args) => {
    if (typeof args[0] !== "string" || !samePath(args[0], target) || typeof args[1] !== "number") return open(...args);
    const index = ++work.opens;
    await hooks.beforeOpen?.(index);
    const handle = await open(...args);
    await hooks.afterOpen?.(index);
    if (hooks.stat) {
      const stat = handle.stat.bind(handle);
      restores.push(t.mock.method(handle, "stat", async (...values) => hooks.stat(await stat(...values), index)));
    }
    const read = handle.readFile.bind(handle), close = handle.close.bind(handle);
    restores.push(t.mock.method(handle, "readFile", async (...values) => {
      const raw = await read(...values); work.reads++; await hooks.afterRead?.(raw, index); return raw;
    }));
    restores.push(t.mock.method(handle, "close", async (...values) => { work.closes++; return close(...values); }));
    return handle;
  });
  return { work, restore() { mocked.mock.restore(); for (const value of restores) value.mock.restore(); } };
}

test("failed proof: exact owned nonzero exit retains internal partial as raw bytes without native or answer replay", async t => {
  const f = await fixture(t), result = await readCodexFailedAuthorEvidence(f.args);
  assert.equal(result.failureKind, "spawned_process_exit_failure");
  assert.deepEqual(result.files.get("stdout.jsonl"), f.stdout);
  assert.equal(result.completion.passed, false);
  for (const key of ["audit", "native", "nativeFile", "answer", "full", "channelDifferences", "noResponseConfirmed"])
    assert.equal(Object.hasOwn(result, key), false, `${key} must not be synthesized`);
  assert.equal(result.recorded.nativeTranscript, null);
  await assert.rejects(readCodexAuthorEvidence(f.args), error => error.code === "CODEX_LAUNCH_NOT_COMPLETED",
    "the same failure must remain rejected by the unchanged successful-author path");
  assert.equal(await fs.stat(f.profile.sessionsRoot).catch(error => error.code), "ENOENT");
});

test("failed proof: fully hash-bound rootless spawn error can settle technically without claiming provider non-processing", async t => {
  const f = await fixture(t, { startup: true }), result = await readCodexFailedAuthorEvidence(f.args);
  assert.equal(result.failureKind, "pre_spawn_startup_failure");
  assert.equal(result.completion.pid, null); assert.equal(result.completion.rootIdentity, null);
  assert.equal(result.files.get("stdout.jsonl").length, 0);
  assert.equal(Object.hasOwn(result, "noResponseConfirmed"), false);
});

test("failed proof: fixed-base failure binds its owned copy and refuses missing or changed base evidence", async t => {
  for (const change of ["none", "missing-envelope", "copy", "source"]) await t.test(change, async t => {
    const f = await fixture(t, { frozenBase:true });
    if (change === "missing-envelope") { delete f.launch.baseInstructions; await f.save(); }
    if (change === "copy") await fs.appendFile(path.join(f.recordDir, "base-instructions.txt"), "changed");
    if (change === "source") await fs.appendFile(f.profile.baseInstructions.file, "changed");
    if (change !== "none") await assert.rejects(readCodexFailedAuthorEvidence(f.args), error => /^CODEX_BASE_INSTRUCTIONS_/.test(error.code));
    else {
      const result = await readCodexFailedAuthorEvidence(f.args);
      assert.equal(result.failureKind, "spawned_process_exit_failure");
      assert.equal(sha256(result.files.get("base-instructions.txt")), f.profile.contextPin.base.sha256);
      assert.equal(Object.hasOwn(result, "native"), false);
    }
    assert.equal(await fs.stat(f.profile.sessionsRoot).catch(error => error.code), "ENOENT");
  });
});

test("failed proof: a passed=false flag cannot relax terminal ownership, cleanup, lifetime, log or inventory requirements", async t => {
  const changes = {
    "successful completion": f => { f.completion.passed = true; f.completion.exitCode = 0; },
    "zero exit without actual failure": f => { f.completion.exitCode = 0; },
    "unwitnessed pid": f => { f.completion.rootIdentity = null; },
    "reused root identity": f => { f.completion.rootIdentity = { ...ROOT_ID, pid: 778 }; },
    "unknown parent": f => { f.completion.rootIdentity = { ...ROOT_ID, parentPid: -1 }; },
    "zero parent": f => { f.completion.rootIdentity = { ...ROOT_ID, parentPid: 0 }; },
    "unsafe parent integer": f => { f.completion.rootIdentity = { ...ROOT_ID, parentPid: Number.MAX_SAFE_INTEGER + 1 }; },
    "unknown creation time": f => { f.completion.rootIdentity = { ...ROOT_ID, creationTime: "unknown" }; },
    "zero creation time": f => { f.completion.rootIdentity = { ...ROOT_ID, creationTime: "0" }; },
    "leading-zero creation time": f => { f.completion.rootIdentity = { ...ROOT_ID, creationTime: "0123456" }; },
    "numeric creation time": f => { f.completion.rootIdentity = { ...ROOT_ID, creationTime: 123456 }; },
    "no close": f => { f.completion.closeConfirmed = false; },
    "no cleanup": f => { f.completion.cleanupConfirmed = false; },
    "no complete logs": f => { f.completion.logsComplete = false; },
    "cleanup error": f => { f.completion.cleanupErrors = ["process_inventory_failed"]; },
    "live owned child": f => { f.completion.remainingOwned = [{ pid: 778, creationTime: "123457" }]; },
    "unverified child": f => { f.completion.unverifiedDescendantPids = [778]; },
    "timeout": f => { f.completion.timedOut = true; f.completion.stopReasons = ["timeout"]; },
    "external stop": f => { f.completion.interrupted = "aborted"; f.completion.stopReasons = ["aborted"]; },
    "signal termination": f => { f.completion.signal = "SIGTERM"; f.completion.exitCode = null; },
    "output truncated": f => { f.completion.outputLimitExceeded = true; },
    "unbounded lifetime": f => { f.completion.elapsedMs = 2001; },
    "changed timeout": f => { f.completion.timeoutMs = 999; },
    "changed output bound": f => { f.completion.maxOutputBytes = 999999; },
    "invalid completion time": f => { f.completion.completedAt = "unknown"; },
    "completion before launch": f => { f.completion.startedAt = "2026-10-14T00:00:00Z"; },
    "truncated observed bytes": f => { f.completion.observedBytes.stdout += 1; },
    "wrong captured bytes": f => { f.completion.capturedBytes.stderr += 1; },
    "wrong captured hash": f => { f.completion.stdoutSha256 = "a".repeat(64); },
    "wrong observed hash": f => { f.completion.observedSha256.stderr = "a".repeat(64); },
    "missing inventory": f => { delete f.completion.inventoryVerification; },
    "no post-close inventory": f => { f.completion.inventoryVerification.finalScan.closedAtStart = false; },
    "unresolved inventory": f => { f.completion.inventoryVerification.failures = 1; },
  };
  for (const [name, change] of Object.entries(changes)) await t.test(name, async sub => {
    const f = await fixture(sub); change(f); await f.save();
    await assert.rejects(readCodexFailedAuthorEvidence(f.args), error => /^CODEX_FAILED_/.test(error.code));
  });
});

test("failed proof: rootless startup refusal must still have hashable executable, empty exact logs and final inventory", async t => {
  const changes = {
    "unhashable executable refusal": f => { f.launch.executableSha256 = null; f.launch.executableReadError = "ENOENT"; },
    "root identity invented": f => { f.completion.rootIdentity = ROOT_ID; },
    "child pid exists": f => { f.completion.pid = 777; },
    "not startup failure": f => { f.completion.startupError = null; },
    "wrong startup stop reason": f => { f.completion.stopReasons = ["aborted"]; },
    "startup positive exit": f => { f.completion.exitCode = 1; },
    "startup inventory missing": f => { delete f.completion.inventoryVerification; },
  };
  for (const [name, change] of Object.entries(changes)) await t.test(name, async sub => {
    const f = await fixture(sub, { startup: true }); change(f); await f.save();
    await assert.rejects(readCodexFailedAuthorEvidence(f.args));
  });
});

test("failed proof: exact claim, executable, packet, prompt, args, reader policy, input and audit identity are mandatory", async t => {
  const changes = {
    "wrong reserved token": f => { f.reservation.claimToken = "foreign-claim"; },
    "wrong reserved directory": f => { f.reservation.recordDir = path.join(f.root, "foreign"); },
    "wrong claim token": f => { f.claim.token = "foreign-claim"; },
    "wrong completion token": f => { f.completion.claimToken = "foreign-claim"; },
    "wrong launch token": f => { f.launch.claimToken = "foreign-claim"; },
    "launch before reservation": f => { f.reservation.reservedAt = "2026-10-16T00:00:00Z"; },
    "invalid reservation time": f => { f.reservation.reservedAt = "unknown"; },
    "wrong executable hash": f => { f.launch.executableSha256 = "a".repeat(64); },
    "wrong executable path": f => { f.launch.executable = path.join(f.root, "foreign.exe"); },
    "wrong cwd": f => { f.launch.cwd = f.root; },
    "wrong args": f => { f.launch.args = [...f.launch.args, "--foreign"]; },
    "wrong packet hash": f => { f.launch.manifestSha256 = "a".repeat(64); },
    "wrong explicit manifest": f => { f.launch.manifestFile = path.join(f.root, "foreign.json"); },
    "wrong prompt": f => { f.claim.prompt += "foreign"; },
    "wrong prompt hash": f => { f.launch.promptSha256 = "a".repeat(64); },
    "wrong reader policy": f => { f.launch.readerTransport = "foreign"; },
    "unknown stdout diagnostic policy": f => { f.launch.stdoutReconnectPolicy = "foreign"; },
    "partial direct input": f => { f.launch.requireAllParts = false; },
    "wrong input hash": f => { f.launch.input.sha256 = "a".repeat(64); },
    "wrong input byte count": f => { f.launch.input.bytes += 1; },
    "wrong input observation hash": f => { f.launch.directInputSha256 = "a".repeat(64); },
    "audit not explicitly failed": f => { f.audit.passed = true; },
    "audit points at native answer": f => { f.audit.nativeTranscript = path.join(f.root, "DO-NOT-READ.jsonl"); },
    "audit foreign directory": f => { f.audit.recordDir = f.root; },
    "audit foreign findings": f => { f.audit.findings = []; },
  };
  for (const [name, change] of Object.entries(changes)) await t.test(name, async sub => {
    const f = await fixture(sub); change(f); await f.save();
    await assert.rejects(readCodexFailedAuthorEvidence(f.args));
  });
});

test("failed proof: changed executable/logs and linked evidence are rejected, never followed or replayed", async t => {
  await t.test("executable changed after pin", async sub => {
    const f = await fixture(sub); await fs.appendFile(f.executable, "changed");
    await assert.rejects(readCodexFailedAuthorEvidence(f.args), error => error.code === "CODEX_EXECUTABLE_CHANGED");
  });
  await t.test("stdout changed after receipt", async sub => {
    const f = await fixture(sub); await fs.appendFile(path.join(f.recordDir, "stdout.jsonl"), "changed");
    await assert.rejects(readCodexFailedAuthorEvidence(f.args), error => error.code === "CODEX_FAILED_LOGS_CHANGED");
  });
  await t.test("single-link evidence required", async sub => {
    const f = await fixture(sub); await fs.link(path.join(f.recordDir, "stdout.jsonl"), path.join(f.root, "stdout-alias"));
    await assert.rejects(readCodexFailedAuthorEvidence(f.args), error => error.code === "CODEX_FAILED_EVIDENCE_UNSAFE");
  });
  await t.test("single-link manifest required", async sub => {
    const f = await fixture(sub); await fs.link(f.manifestFile, path.join(f.root, "manifest-alias"));
    await assert.rejects(readCodexFailedAuthorEvidence(f.args), error => error.code === "CODEX_FAILED_EVIDENCE_UNSAFE");
  });
  await t.test("record-directory junction refused", async sub => {
    const f = await fixture(sub), alias = path.join(f.root, "record-alias");
    await fs.symlink(f.recordDir, alias, process.platform === "win32" ? "junction" : "dir");
    await assert.rejects(readCodexFailedAuthorEvidence({ ...f.args, recordDir: alias, reservation: { ...f.reservation, recordDir: alias } }),
      error => error.code === "CODEX_LAUNCH_REDIRECTED");
  });
});

test("failed proof: immutable launch, completion, input observation and failed audit cannot be mixed across records", async t => {
  const changes = {
    "wrong completion launch sha": async f => {
      await writeJson(path.join(f.recordDir, "completion.json"), { ...f.completion, launchSha256: "a".repeat(64) });
    },
    "wrong audit launch sha": async f => {
      await writeJson(path.join(f.recordDir, "audit.json"), { ...f.audit, launchSha256: "a".repeat(64) });
    },
    "different completion embedded in audit": async f => {
      await writeJson(path.join(f.recordDir, "audit.json"), { ...f.audit, completion: { ...f.completion, exitCode: 2 } });
    },
    "different stdout hash in audit": async f => {
      await writeJson(path.join(f.recordDir, "audit.json"), { ...f.audit, stdout: { ...f.audit.stdout, sha256: "a".repeat(64) } });
    },
    "changed direct-input observation": async f => {
      const file = path.join(f.recordDir, "direct-input.json"), observed = JSON.parse(await fs.readFile(file, "utf8"));
      await writeJson(file, { ...observed, qualified: true });
    },
    "linked direct-input observation": async f => {
      await fs.link(path.join(f.recordDir, "direct-input.json"), path.join(f.root, "input-alias"));
    },
    "linked executable": async f => { await fs.link(f.executable, path.join(f.root, "executable-alias")); },
  };
  for (const [name, change] of Object.entries(changes)) await t.test(name, async sub => {
    const f = await fixture(sub); await change(f);
    await assert.rejects(readCodexFailedAuthorEvidence(f.args));
  });
});

test("failed proof: actual FD-bound acquisition rejects equal-length rewrites, swapped read FDs and late link/canonical changes", async t => {
  await t.test("swapped actual read FD is refused even after original named inode is restored", async sub => {
    const f = await fixture(sub), file = path.join(f.recordDir, "stdout.jsonl"), alternate = path.join(f.root, "alternate-stdout"), retained = path.join(f.root, "retained-stdout");
    const foreign = Buffer.from(f.stdout); foreign[0] ^= 1; await fs.writeFile(alternate, foreign);
    const observed = observeFailureFileReads(sub, file, {
      async beforeOpen(index) { if (index === 2) { await fs.rename(file, retained); await fs.rename(alternate, file); } },
      async afterOpen(index) { if (index === 2) { await fs.rename(file, alternate); await fs.rename(retained, file); } },
    });
    try {
      await assert.rejects(readCodexFailedAuthorEvidence(f.args), error => error.code === "FD_PIN_CHANGED");
      assert.deepEqual(observed.work, { opens: 2, reads: 0, closes: 2 }, "foreign FD bytes are never read and both handles close");
    } finally { observed.restore(); }
  });
  await t.test("same inode and equal byte length cannot hide a rewrite during actual read", async sub => {
    const f = await fixture(sub), file = path.join(f.recordDir, "stdout.jsonl"), before = await fs.lstat(file, { bigint: true });
    const observed = observeFailureFileReads(sub, file, { async afterRead(raw) {
      const changed = Buffer.from(raw); changed[0] ^= 1; await fs.writeFile(file, changed);
      const later = new Date(Number(before.mtimeMs) + 60_000); await fs.utimes(file, later, later);
      const after = await fs.lstat(file, { bigint: true });
      assert.equal(after.dev, before.dev); assert.equal(after.ino, before.ino); assert.equal(after.size, before.size);
      assert.notEqual(after.mtimeNs, before.mtimeNs);
    } });
    try {
      await assert.rejects(readCodexFailedAuthorEvidence(f.args), error => error.code === "CODEX_FAILED_EVIDENCE_CHANGED");
      assert.deepEqual(observed.work, { opens: 2, reads: 1, closes: 2 });
    } finally { observed.restore(); }
  });
  await t.test("link added during actual read is caught by held FD after-stat", async sub => {
    const f = await fixture(sub), file = path.join(f.recordDir, "stdout.jsonl");
    const observed = observeFailureFileReads(sub, file, { async afterRead() { await fs.link(file, path.join(f.root, "late-link")); } });
    try {
      await assert.rejects(readCodexFailedAuthorEvidence(f.args), error => error.code === "CODEX_FAILED_EVIDENCE_CHANGED");
      assert.deepEqual(observed.work, { opens: 2, reads: 1, closes: 2 });
    } finally { observed.restore(); }
  });
  await t.test("restored actual link count cannot hide a held-FD ctime-only endpoint drift (explicit stat fault)", async sub => {
    const f = await fixture(sub), file = path.join(f.recordDir, "stdout.jsonl"), before = await fs.lstat(file, { bigint: true });
    let readCompleted = false, injectedAfterStats = 0;
    const observed = observeFailureFileReads(sub, file, {
      async afterRead() {
        const alias = path.join(f.root, "temporary-link"); await fs.link(file, alias);
        assert.equal((await fs.lstat(file, { bigint: true })).nlink, 2n);
        await fs.unlink(alias);
        const after = await fs.lstat(file, { bigint: true });
        assert.equal(after.ino, before.ino); assert.equal(after.nlink, 1n); assert.equal(after.size, before.size);
        readCompleted = true;
      },
      stat(actual, index) {
        if (index !== 1 || !readCompleted) return actual;
        // Some filesystems expose identical endpoint ctime after a fast link/unlink.
        // Test the unchanged comparator deterministically, not that OS assumption.
        const changed = Object.assign(Object.create(Object.getPrototypeOf(actual)), actual, { ctimeNs: before.ctimeNs + 1n });
        for (const field of ["dev", "ino", "mode", "nlink", "size", "birthtimeNs", "mtimeNs"])
          assert.equal(changed[field], before[field], `${field} must remain unchanged in the ctime-only fault`);
        assert.notEqual(changed.ctimeNs, before.ctimeNs);
        injectedAfterStats++;
        return changed;
      },
    });
    try {
      await assert.rejects(readCodexFailedAuthorEvidence(f.args), error => error.code === "CODEX_FAILED_EVIDENCE_CHANGED");
      assert.deepEqual(observed.work, { opens: 2, reads: 1, closes: 2 });
      assert.equal(injectedAfterStats, 1, "only the post-read held witness FD receives the labelled stat fault");
    } finally { observed.restore(); }
  });
  await t.test("canonical path changes after actual read cannot pass matching inode stats", async sub => {
    const f = await fixture(sub), file = path.join(f.recordDir, "stdout.jsonl"), realpath = fs.realpath.bind(fs);
    let read = false;
    const observed = observeFailureFileReads(sub, file, { async afterRead() { read = true; } });
    const canonical = sub.mock.method(fs, "realpath", (...args) => read && typeof args[0] === "string" && samePath(args[0], file)
      ? Promise.resolve(path.join(f.root, "foreign-canonical-stdout")) : realpath(...args));
    try {
      await assert.rejects(readCodexFailedAuthorEvidence(f.args), error => error.code === "CODEX_FAILED_EVIDENCE_CHANGED");
      assert.deepEqual(observed.work, { opens: 2, reads: 1, closes: 2 });
    } finally { canonical.mock.restore(); observed.restore(); }
  });
});
