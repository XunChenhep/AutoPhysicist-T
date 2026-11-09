import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4SessionStore } from "../../../server/src/v4/sessionStore.js";
import { V4BlobStore } from "../../../server/src/v4/blobStore.js";
import { CompactSessionStore } from "../../../server/src/v4/compactSessionStore.js";
import type { V4Session } from "../../../server/src/v4/types.js";
import { captureCheckpoint, discoverCheckpoints, restoreCheckpoint, safeLabRoot, verifyCheckpoint } from "./storage.js";

const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
function initial(): V4Session {
  return {
    schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id: "v4-checkpoint-fixture", revision: 0,
    definitionSha256: "a".repeat(64), workflowVersion: "v4-forward-v1", artifactProtocolVersion: "v1", budgetVersion: "v1",
    createdAt: 1, lastObservedAt: 1, deadlineAt: 10_000, status: "ready", stageId: "reference_intake",
    stages: { reference_intake: { status: "active", startedAt: 1, requests: 0, calls: {
      author: 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0,
    }, acceptedArtifactIds: [], reason: null } },
    limits: { stageRequests: 1, taskRequests: 1, scientificRepairs: 0, formatRepairs: 0, transportRetries: 0,
      artifactAccess: 0, continuations: 0, stageMs: 5_000, taskMs: 10_000, requestMs: 1_000, retryBackoffMs: 1 },
    totalRequests: 0, usage: { status: "simulated_not_billable_measurement", inputTokens: null, outputTokens: null, cost: null },
    artifacts: [{ id: "seed", stageId: "reference_intake", kind: "source_seed", content: { reference: "offline fixture only", literal: { __v4BlobSlot: 0 } }, sha256: "b".repeat(64), author: "user_seed" }],
    attempts: [], activeAttemptId: null, activeCommandKey: null, commands: [], nextCallKind: "author", nextEligibleAt: 1,
    repairIssues: [], terminal: null,
  };
}
async function fixture(t: TestContext) {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), "v4-checkpoint-test-"));
  const sessionRoot = path.join(temporaryRoot, "source", "sessions");
  const blobRoot = path.join(temporaryRoot, "source", "blobs");
  const labRoot = path.join(temporaryRoot, "lab");
  const raw = new V4SessionStore(sessionRoot);
  const blobs = new V4BlobStore({ rootPath: blobRoot });
  const compact = new CompactSessionStore({ store: raw, blobs });
  const session = initial();
  await compact.create(session);
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(temporaryRoot)), path.resolve(os.tmpdir()));
    assert.match(path.basename(temporaryRoot), /^v4-checkpoint-test-[A-Za-z0-9_-]+$/);
    assert(!(await fs.lstat(temporaryRoot)).isSymbolicLink());
    await fs.rm(temporaryRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return { temporaryRoot, sourceRoot: path.join(temporaryRoot, "source"), sessionRoot, blobRoot, labRoot, raw, blobs, compact, session,
    options: { sessionRoot, blobRoot, labRoot, sessionId: session.id } };
}
async function tree(directory: string, relative = ""): Promise<Record<string, string>> {
  const output: Record<string, string> = {};
  for (const entry of (await fs.readdir(path.join(directory, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = path.join(relative, entry.name);
    if (entry.isDirectory()) Object.assign(output, await tree(directory, name));
    else output[name] = hash(await fs.readFile(path.join(directory, name)));
  }
  return output;
}
async function restoredSession(stateRoot: string, id: string) {
  return new CompactSessionStore({ store: new V4SessionStore(path.join(stateRoot, "sessions")), blobs: new V4BlobStore({ rootPath: path.join(stateRoot, "blobs") }) }).read(id);
}

test("checkpoint CAS deduplicates shared exact files and source remains byte-identical", async t => {
  const f = await fixture(t);
  const before = await tree(f.sourceRoot);
  const first = await captureCheckpoint({ ...f.options, label: "first", provenance: { kind: "synthetic-test" } });
  const second = await captureCheckpoint({ ...f.options, label: "second", provenance: { kind: "synthetic-test" } });
  assert.notEqual(first.id, second.id);
  assert.deepEqual(first.files, second.files);
  assert.equal((await fs.readdir(path.join(f.labRoot, "objects"))).length, new Set(first.files.map(file => file.sha256)).size);
  assert.deepEqual(await verifyCheckpoint(f.labRoot, first.id), first);
  assert.deepEqual(await tree(f.sourceRoot), before);
});

test("checkpoint restore retains exact journals, original identity, request budget and deadline", async t => {
  const f = await fixture(t);
  const before = await tree(f.sourceRoot);
  const manifest = await captureCheckpoint(f.options);
  const { stateRoot } = await restoreCheckpoint({ labRoot: f.labRoot, checkpointId: manifest.id, runId: "exact-restore" });
  assert.deepEqual(await tree(stateRoot), before);
  assert.deepEqual(await restoredSession(stateRoot, f.session.id), f.session);
  assert.deepEqual(await tree(f.sourceRoot), before);
  await assert.rejects(restoreCheckpoint({ labRoot: f.labRoot, checkpointId: manifest.id, runId: "exact-restore" }), /EEXIST/);
  await assert.rejects(restoreCheckpoint({ labRoot: f.labRoot, checkpointId: manifest.id, runId: "../escape" }), /Invalid session id/);
});

test("a restored run can be captured back into the same lab without duplicating or rewriting source bytes", async t => {
  const f = await fixture(t);
  const original = await captureCheckpoint(f.options);
  const first = await restoreCheckpoint({ labRoot: f.labRoot, checkpointId: original.id, runId: "first-run" });
  const sourceBefore = await tree(first.stateRoot);
  const objectCountBefore = (await fs.readdir(path.join(f.labRoot, "objects"))).length;
  const recaptured = await captureCheckpoint({ labRoot: f.labRoot, sessionRoot: path.join(first.stateRoot, "sessions"),
    blobRoot: path.join(first.stateRoot, "blobs"), sessionId: f.session.id, label: "same-lab-recapture" });
  assert.notEqual(recaptured.id, original.id);
  assert.deepEqual(recaptured.files, original.files);
  assert.equal((await fs.readdir(path.join(f.labRoot, "objects"))).length, objectCountBefore);
  assert.deepEqual(await tree(first.stateRoot), sourceBefore);
  assert.deepEqual(await verifyCheckpoint(f.labRoot, recaptured.id), recaptured);
  const second = await restoreCheckpoint({ labRoot: f.labRoot, checkpointId: recaptured.id, runId: "second-run" });
  assert.deepEqual(await tree(second.stateRoot), sourceBefore);
  assert.deepEqual(await restoredSession(second.stateRoot, f.session.id), f.session);
});

test("same-lab recapture still rejects source overlap with lab or publication directories", async t => {
  const f = await fixture(t);
  await assert.rejects(captureCheckpoint({ ...f.options, labRoot: path.join(f.sessionRoot, "nested-lab") }), /lab root must not be inside/);
  for (const name of ["objects", "manifests"]) {
    for (const sourceRoot of [path.join(f.labRoot, name), path.join(f.labRoot, name, "nested")]) {
      await assert.rejects(captureCheckpoint({ ...f.options, sessionRoot: sourceRoot }), /source overlaps/);
      await assert.rejects(captureCheckpoint({ ...f.options, blobRoot: sourceRoot }), /source overlaps/);
    }
  }
  await assert.rejects(fs.stat(f.labRoot), { code: "ENOENT" });
});

test("historical capture saves only journal prefix but honest complete current storage quota", async t => {
  const f = await fixture(t);
  const later = structuredClone(f.session);
  later.revision = 1; later.artifacts[0].content.future = "must not enter historical author input";
  later.stages.reference_intake.status = "accepted";
  later.stages.reference_intake.acceptedArtifactIds = ["seed"];
  await f.compact.commit(later.id, 0, later);
  const candidates = await discoverCheckpoints(f.options);
  assert.deepEqual(candidates.map(c => c.revision), [0, 1]);
  assert.equal(candidates[1].boundary.kind, "accepted_boundary");
  const manifest = await captureCheckpoint({ ...f.options, revision: 0 });
  assert.equal(manifest.source.latestRevision, 1);
  assert.equal(manifest.source.revision, 0);
  assert.equal(manifest.storageQuota.capturedAtRevision, 1);
  assert.equal(manifest.storageQuota.claimCount, 2);
  assert.match(manifest.storageQuota.notice, /historical storage quota cannot be reconstructed/);
  assert(!manifest.files.some(file => /revision-1\.json$/.test(file.path)));
  assert.equal(manifest.files.filter(file => /\.blob$/.test(file.path)).length, 2);
  const restored = await restoreCheckpoint({ labRoot: f.labRoot, checkpointId: manifest.id, runId: "historical" });
  assert.deepEqual(await restoredSession(restored.stateRoot, f.session.id), f.session);
});

test("full original journal is validated even when capturing an earlier prefix", async t => {
  const f = await fixture(t);
  const later = structuredClone(f.session); later.revision = 1;
  await f.compact.commit(later.id, 0, later);
  const filename = path.join(f.sessionRoot, later.id, "revision-1.json");
  const record = JSON.parse(await fs.readFile(filename, "utf8"));
  record.session.definitionSha256 = "c".repeat(64);
  record.payloadSha256 = hash(JSON.stringify(record.session));
  await fs.writeFile(filename, JSON.stringify(record));
  await assert.rejects(captureCheckpoint({ ...f.options, revision: 0 }), /cannot change definitionSha256/);
  await assert.rejects(fs.stat(path.join(f.labRoot, "manifests")), { code: "ENOENT" });
});

test("source mutation during capture leaves CAS evidence but never publishes a manifest", async t => {
  const f = await fixture(t);
  const filename = path.join(f.sessionRoot, f.session.id, "revision-0.json");
  const original = await fs.readFile(filename);
  const provenance = { get sourceMutationFixture() { writeFileSync(filename, Buffer.concat([original, Buffer.from(" ")])); return true; } };
  await assert.rejects(captureCheckpoint({ ...f.options, provenance }), /source changed during capture/);
  await assert.rejects(fs.stat(path.join(f.labRoot, "manifests")), { code: "ENOENT" });
  assert((await fs.readdir(path.join(f.labRoot, "objects"))).length > 0, "failed capture leaves immutable CAS evidence without claiming a checkpoint");
});

test("missing charged blob including an unreferenced quota charge prevents publication", async t => {
  const f = await fixture(t);
  const ref = await f.blobs.put(f.session.id, Buffer.from("unreferenced failed-CAS evidence"));
  await fs.unlink(path.join(f.blobRoot, f.session.id, `${ref.sha256}.blob`));
  await assert.rejects(captureCheckpoint(f.options), /charged blob is missing/);
  await assert.rejects(fs.stat(path.join(f.labRoot, "manifests")), { code: "ENOENT" });
});

test("corrupt blob and broken quota chain are rejected", async t => {
  const f = await fixture(t);
  const blobDirectory = path.join(f.blobRoot, f.session.id);
  const blobName = (await fs.readdir(blobDirectory)).find(name => name.endsWith(".blob"))!;
  const blobPath = path.join(blobDirectory, blobName);
  const bytes = await fs.readFile(blobPath);
  await fs.writeFile(blobPath, "polluted");
  await assert.rejects(captureCheckpoint(f.options), /corrupt or unclaimed blob/);
  await fs.writeFile(blobPath, bytes);
  const claimPath = path.join(blobDirectory, "claim-0.json");
  const claim = JSON.parse(await fs.readFile(claimPath, "utf8")); claim.previousSha256 = "a".repeat(64);
  await fs.writeFile(claimPath, JSON.stringify(claim));
  await assert.rejects(captureCheckpoint(f.options), /claim chain/);
});

test("journal gaps and source pollution are rejected without partial manifests", async t => {
  const f = await fixture(t);
  const directory = path.join(f.sessionRoot, f.session.id);
  await fs.writeFile(path.join(directory, "unexpected.txt"), "pollution");
  await assert.rejects(captureCheckpoint(f.options), /unrecognized/);
  await fs.unlink(path.join(directory, "unexpected.txt"));
  await fs.rename(path.join(directory, "revision-0.json"), path.join(directory, "revision-1.json"));
  await assert.rejects(captureCheckpoint(f.options), /journal chain mismatch/);
});

test("manifest tampering and corrupt CAS objects are rejected", async t => {
  const f = await fixture(t);
  const manifest = await captureCheckpoint(f.options);
  const filename = path.join(f.labRoot, "manifests", `${manifest.id}.json`);
  const original = await fs.readFile(filename);
  await fs.writeFile(filename, JSON.stringify({ ...manifest, label: "tampered" }));
  await assert.rejects(verifyCheckpoint(f.labRoot, manifest.id), /manifest identity mismatch/);
  await fs.writeFile(filename, original);
  const objectPath = path.join(f.labRoot, "objects", manifest.files[0].sha256);
  await fs.writeFile(objectPath, "{}");
  await assert.rejects(verifyCheckpoint(f.labRoot, manifest.id), /CAS object hash or size mismatch/);
  await assert.rejects(captureCheckpoint(f.options), /overwrite/);
});

test("signed but traversing manifest paths remain forbidden", async t => {
  const f = await fixture(t);
  const original = await captureCheckpoint(f.options);
  const body = Object.fromEntries(Object.entries(structuredClone(original)).filter(([key]) => key !== "id")) as Omit<typeof original, "id">;
  body.files[0].path = "sessions/../escaped.json";
  const id = hash(JSON.stringify(body));
  await fs.writeFile(path.join(f.labRoot, "manifests", `${id}.json`), JSON.stringify({ ...body, id }), { flag: "wx" });
  await assert.rejects(verifyCheckpoint(f.labRoot, id), /unsafe manifest path/);
});

test("directory junctions, linked outputs, out-of-scope roots and traversal are rejected", async t => {
  const f = await fixture(t);
  const alias = path.join(f.temporaryRoot, "linked-source");
  await fs.symlink(f.sessionRoot, alias, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(captureCheckpoint({ ...f.options, sessionRoot: alias }), /unsafe directory/);
  const linkedLab = path.join(f.temporaryRoot, "linked-lab");
  await fs.mkdir(f.labRoot);
  await fs.symlink(f.labRoot, linkedLab, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(safeLabRoot(linkedLab, true), /unsafe directory/);
  await assert.rejects(safeLabRoot(path.join(os.tmpdir(), "unapproved-checkpoint-root"), true), /output must be under/);
  await assert.rejects(safeLabRoot(`${f.labRoot}${path.sep}..${path.sep}other`, true), /without traversal/);
});

test("oversized source records are rejected before production store reads", async t => {
  const f = await fixture(t);
  const filename = path.join(f.sessionRoot, f.session.id, "revision-0.json");
  const handle = await fs.open(filename, "r+");
  try { await handle.truncate(64 * 1024 * 1024 + 1); } finally { await handle.close(); }
  await assert.rejects(captureCheckpoint(f.options), /oversized file/);
});

test("waiting and terminal states are preserved as facts with no dispatch or budget reset", async t => {
  const f = await fixture(t);
  const waiting = structuredClone(f.session); waiting.revision = 1; waiting.status = "running";
  waiting.activeAttemptId = "pending-attempt"; waiting.activeCommandKey = "pending-command"; waiting.totalRequests = 1;
  waiting.attempts.push({ id: "pending-attempt", commandKey: "pending-command", stageId: waiting.stageId, kind: "author", modelId: "offline", ownerId: "fixture",
    ownerPid: process.pid, status: "waiting_manual", inputFingerprint: "f".repeat(64), subject: { kind: "source_scope", artifactId: "seed" },
    startedAt: 2, deadlineAt: 3, response: null, responseSha256: null, error: null });
  await f.compact.commit(waiting.id, 0, waiting);
  const waitingManifest = await captureCheckpoint(f.options);
  assert.equal(waitingManifest.boundary.kind, "prepared_or_failure");
  const waitingRestore = await restoreCheckpoint({ labRoot: f.labRoot, checkpointId: waitingManifest.id, runId: "waiting" });
  assert.deepEqual(await restoredSession(waitingRestore.stateRoot, waiting.id), waiting);
  const terminal = structuredClone(waiting); terminal.revision = 2; terminal.status = "terminal";
  terminal.activeAttemptId = null; terminal.activeCommandKey = null;
  terminal.terminal = { kind: "technical_stop", at: 3, stageId: terminal.stageId, reason: "synthetic fixture", decisionAttemptId: null,
    subject: { kind: "source_scope", artifactId: "seed" }, simulation: true, publicationReady: false, reportText: "Fixture only" };
  await f.compact.commit(terminal.id, 1, terminal);
  const terminalManifest = await captureCheckpoint(f.options);
  const terminalRestore = await restoreCheckpoint({ labRoot: f.labRoot, checkpointId: terminalManifest.id, runId: "terminal" });
  assert.deepEqual(await restoredSession(terminalRestore.stateRoot, terminal.id), terminal);
  assert.match(terminalManifest.notice, /never starts a provider/);
});
