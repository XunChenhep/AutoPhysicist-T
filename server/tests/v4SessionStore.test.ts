import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { Request, Response } from "express";
import { StorageService } from "../src/services/storage.js";
import { assertLegacySessionId, assertLegacySessionRecord, rejectV4LegacySessionRequest, V4LegacyBoundaryError } from "../src/v4/legacyBoundary.js";
import { V4SessionStore, V4StoreConflictError, V4StoreIntegrityError } from "../src/v4/sessionStore.js";
import type { V4Session } from "../src/v4/types.js";
import { CONTRIBUTION_EVIDENCE_POLICY_BINDING } from "../src/v4/contributionEvidencePolicy.js";
import { workspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";

function snapshot(id = "v4-store-test"): V4Session {
  return {
    schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id, revision: 0,
    definitionSha256: "a".repeat(64), workflowVersion: "v4-forward-v1", artifactProtocolVersion: "v1", budgetVersion: "v1",
    createdAt: 1, lastObservedAt: 1, deadlineAt: 10_000, status: "ready", stageId: "reference_intake",
    stages: { reference_intake: { status: "active", startedAt: 1, requests: 0, calls: {
      author: 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0,
    }, acceptedArtifactIds: [], reason: null } },
    limits: { stageRequests: 1, taskRequests: 1, scientificRepairs: 0, formatRepairs: 0, transportRetries: 0,
      artifactAccess: 0, continuations: 0, stageMs: 5_000, taskMs: 10_000, requestMs: 1_000, retryBackoffMs: 1 },
    totalRequests: 0, usage: { status: "simulated_not_billable_measurement", inputTokens: null, outputTokens: null, cost: null },
    artifacts: [{ id: "seed", stageId: "reference_intake", kind: "source_seed", content: { reference: "fixture only" }, sha256: "b".repeat(64), author: "user_seed" }],
    attempts: [], activeAttemptId: null, activeCommandKey: null, commands: [], nextCallKind: "author", nextEligibleAt: 1,
    repairIssues: [], terminal: null,
  };
}

async function fixture(t: TestContext) {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-v4-store-"));
  t.after(async () => {
    const resolved = path.resolve(temporaryRoot);
    const relative = path.relative(path.resolve(os.tmpdir()), resolved);
    assert.ok(relative && !relative.startsWith("..") && !path.isAbsolute(relative));
    assert.equal(path.dirname(relative), ".");
    assert.ok(path.basename(resolved).startsWith("autophysicist-v4-store-"));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try { await fs.rm(resolved, { recursive: true, force: true, maxRetries: 0 }); return; }
      catch (error) {
        if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        if (attempt === 2) { t.diagnostic(`Locked temporary fixture retained: ${resolved}`); return; }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  });
  const root = path.join(temporaryRoot, "sessions");
  return { temporaryRoot, root, store: new V4SessionStore(root), initial: snapshot() };
}

function revisionPath(root: string, id: string, revision = 0) { return path.join(root, id, `revision-${revision}.json`); }
function successor(previous: V4Session): V4Session { return { ...structuredClone(previous), revision: previous.revision + 1 }; }
function digest(value: unknown): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }

test("constructor and missing-session reads are passive and require an explicit root", async (t) => {
  const { root, store, initial } = await fixture(t);
  assert.throws(() => new V4SessionStore(""), V4StoreIntegrityError);
  assert.equal(store.rootPath, root);
  assert.equal(await store.read(initial.id), null);
  assert.equal(await new V4SessionStore(root).read(initial.id), null);
  await assert.rejects(fs.stat(root), { code: "ENOENT" });
});

test("contribution evidence binding cannot be added to history, replaced or removed", async t => {
  for (const bound of [false, true]) {
    const { store, initial } = await fixture(t);
    if (bound) initial.contributionEvidencePolicy = { ...CONTRIBUTION_EVIDENCE_POLICY_BINDING };
    await store.create(initial);
    const next = successor(initial);
    if (bound) delete next.contributionEvidencePolicy;
    else next.contributionEvidencePolicy = { ...CONTRIBUTION_EVIDENCE_POLICY_BINDING };
    await assert.rejects(store.commit(initial.id, initial.revision, next), /Contribution evidence policy is creation-only/);
    assert.deepEqual(await store.read(initial.id), initial);
  }
});

test("prepared retrieval usage cannot be reset or inserted into an old attempt", async t => {
  for (const legacy of [false, true]) {
    const { store, initial } = await fixture(t);
    initial.attempts.push({ id: "synthetic-reserved-request", commandKey: "synthetic", stageId: initial.stageId, kind: "author", modelId: "synthetic",
      ownerId: "synthetic-owner", ownerPid: process.pid, status: "waiting_manual", inputFingerprint: "c".repeat(64),
      subject: { kind: "source_scope", artifactId: "seed" }, startedAt: 1, deadlineAt: 1000, response: null, responseSha256: null, error: null,
      ...(legacy ? {} : { workspaceRetrievalBudget: workspaceRetrievalBudget(4) }) });
    await store.create(initial);
    const next = successor(initial); next.attempts[0].workspaceRetrievalBudget = workspaceRetrievalBudget(0);
    await assert.rejects(store.commit(initial.id, initial.revision, next), /retrieval budget is immutable/);
    assert.deepEqual(await store.read(initial.id), initial);
  }
});

test("create revision zero and passive reconstruction preserve complete snapshots and bytes", async (t) => {
  const { root, store, initial } = await fixture(t);
  await store.create(initial);
  const filename = revisionPath(root, initial.id);
  const before = await fs.readFile(filename);
  const timestamp = (await fs.stat(filename)).mtimeMs;
  const loaded = await new V4SessionStore(root).read(initial.id);
  assert.deepEqual(loaded, initial);
  loaded!.artifacts[0].content.reference = "caller mutation";
  assert.deepEqual(await store.read(initial.id), initial);
  assert.deepEqual(await fs.readFile(filename), before);
  assert.equal((await fs.stat(filename)).mtimeMs, timestamp);
  const record = JSON.parse(before.toString("utf8"));
  assert.equal(record.previousSha256, null);
  assert.equal(record.payloadSha256, digest(initial));
  assert.deepEqual(await fs.readdir(path.dirname(filename)), ["revision-0.json"]);
});

test("independent creators publish one immutable revision zero without overwriting", async (t) => {
  const { root, store, initial } = await fixture(t);
  const alternative = { ...structuredClone(initial), lastObservedAt: 2 };
  const results = await Promise.allSettled([store.create(initial), new V4SessionStore(root).create(alternative)]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const loser = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
  assert.ok(loser.reason instanceof V4StoreConflictError);
  const before = await fs.readFile(revisionPath(root, initial.id));
  await assert.rejects(store.create(initial), V4StoreConflictError);
  assert.deepEqual(await fs.readFile(revisionPath(root, initial.id)), before);
});

test("two independent stores competing for the final request slot have exactly one CAS winner", async (t) => {
  const { root, store, initial } = await fixture(t);
  await store.create(initial);
  const secondStore = new V4SessionStore(root);
  const left = successor((await store.read(initial.id))!);
  const right = successor((await secondStore.read(initial.id))!);
  for (const next of [left, right]) {
    assert.equal(next.limits.taskRequests - next.totalRequests, 1);
    next.totalRequests += 1;
    next.stages.reference_intake.requests += 1;
    next.stages.reference_intake.calls.author += 1;
  }
  left.activeCommandKey = "left";
  right.activeCommandKey = "right";
  const results = await Promise.allSettled([store.commit(initial.id, 0, left), secondStore.commit(initial.id, 0, right)]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.ok((results.find((result) => result.status === "rejected") as PromiseRejectedResult).reason instanceof V4StoreConflictError);
  const accepted = (await new V4SessionStore(root).read(initial.id))!;
  assert.equal(accepted.revision, 1);
  assert.equal(accepted.totalRequests, 1);
  assert.equal(accepted.stages.reference_intake.calls.author, 1);
  assert.deepEqual(accepted, results[0].status === "fulfilled" ? left : right);
  assert.deepEqual(await fs.readdir(path.join(root, initial.id)), ["revision-0.json", "revision-1.json"]);
});

test("publication failure leaves prior accepted state unchanged and cannot consume a slot", async (t) => {
  const { root, store, initial } = await fixture(t);
  await store.create(initial);
  const before = await fs.readFile(revisionPath(root, initial.id));
  const next = successor(initial);
  next.totalRequests = 1;
  const originalLink = fs.link;
  const link = t.mock.method(fs, "link", async () => { throw Object.assign(new Error("isolated publication failure"), { code: "EIO" }); });
  await assert.rejects(store.commit(initial.id, 0, next), { code: "EIO" });
  link.mock.restore();
  assert.equal(fs.link, originalLink);
  assert.deepEqual(await new V4SessionStore(root).read(initial.id), initial);
  assert.deepEqual(await fs.readFile(revisionPath(root, initial.id)), before);
  assert.deepEqual(await fs.readdir(path.join(root, initial.id)), ["revision-0.json"]);
  await store.commit(initial.id, 0, next);
  assert.equal((await store.read(initial.id))!.totalRequests, 1);
});

test("read ignores a real unpublished snapshot, and pending writes own their input copy", async (t) => {
  const { root, store, initial } = await fixture(t);
  await store.create(initial);
  const next = successor(initial);
  next.totalRequests = 1;
  const expected = structuredClone(next);
  const originalLink = fs.link.bind(fs);
  let announce!: () => void;
  let release!: () => void;
  const reached = new Promise<void>((resolve) => { announce = resolve; });
  const resume = new Promise<void>((resolve) => { release = resolve; });
  const link = t.mock.method(fs, "link", async (source: string, destination: string) => {
    announce(); await resume; return originalLink(source, destination);
  });
  const pending = store.commit(initial.id, 0, next);
  try {
    await reached;
    assert.ok((await fs.readdir(path.join(root, initial.id))).some((name) => name.startsWith(".pending-")));
    assert.deepEqual(await new V4SessionStore(root).read(initial.id), initial);
    next.totalRequests = 999;
    next.artifacts[0].content.reference = "changed after call";
  } finally { release(); await pending; link.mock.restore(); }
  assert.deepEqual(await new V4SessionStore(root).read(initial.id), expected);
});

test("reconstructed store validates a complete three-revision hash chain", async (t) => {
  const { root, store, initial } = await fixture(t);
  await store.create(initial);
  const second = successor(initial);
  second.status = "paused";
  await store.commit(initial.id, 0, second);
  const third = successor(second);
  third.status = "ready";
  await new V4SessionStore(root).commit(initial.id, 1, third);
  assert.deepEqual(await new V4SessionStore(root).read(initial.id), third);
  for (const revision of [1, 2]) {
    const record = JSON.parse(await fs.readFile(revisionPath(root, initial.id, revision), "utf8"));
    const prior = JSON.parse(await fs.readFile(revisionPath(root, initial.id, revision - 1), "utf8"));
    assert.equal(record.previousSha256, prior.payloadSha256);
  }
});

test("caller revisions, version identity and JSON validity are checked before any publication", async (t) => {
  const { root, store, initial } = await fixture(t);
  await assert.rejects(store.create({ ...initial, revision: 1 }), V4StoreIntegrityError);
  await assert.rejects(store.create({ ...initial, schemaVersion: "future" } as never), V4StoreIntegrityError);
  await assert.rejects(store.create({ ...initial, totalRequests: Number.NaN }), V4StoreIntegrityError);
  await assert.rejects(store.create({ ...initial, terminal: undefined } as never), V4StoreIntegrityError);
  await assert.rejects(store.create({ ...initial, artifacts: [new Date()] } as never), V4StoreIntegrityError);
  await assert.rejects(fs.stat(root), { code: "ENOENT" });
  await store.create(initial);
  await assert.rejects(store.commit(initial.id, 0, initial), V4StoreIntegrityError);
  await assert.rejects(store.commit(initial.id, -1, successor(initial)), V4StoreIntegrityError);
  await assert.rejects(store.commit(initial.id, 0, { ...successor(initial), id: "v4-other" }), V4StoreIntegrityError);
  for (const field of ["definitionSha256", "workflowVersion", "artifactProtocolVersion", "budgetVersion", "createdAt"] as const) {
    const next = successor(initial);
    Object.assign(next, { [field]: field === "createdAt" ? 2 : field === "definitionSha256" ? "c".repeat(64) : "future" });
    await assert.rejects(store.commit(initial.id, 0, next), V4StoreIntegrityError, field);
  }
  await assert.rejects(store.commit(initial.id, 1, { ...successor(initial), revision: 2 }), V4StoreConflictError);
  assert.deepEqual(await store.read(initial.id), initial);
});

for (const corruption of ["json", "utf8", "hash", "envelope_schema", "payload_schema", "identity", "revision", "previous_hash", "version_chain"]) {
  test(`corrupt latest revision (${corruption}) is rejected rather than silently reverting`, async (t) => {
    const { root, store, initial } = await fixture(t);
    await store.create(initial);
    await store.commit(initial.id, 0, successor(initial));
    const target = revisionPath(root, initial.id, 1);
    const record = JSON.parse(await fs.readFile(target, "utf8"));
    if (corruption === "json") await fs.writeFile(target, "{unfinished");
    else if (corruption === "utf8") await fs.writeFile(target, Buffer.from([0xff, 0xfe]));
    else {
      if (corruption === "hash") record.session.totalRequests = 12;
      if (corruption === "envelope_schema") record.schemaVersion = "autophysicist-v4-session-revision-v99";
      if (corruption === "payload_schema") record.session.schemaVersion = "autophysicist-v4-session-v99";
      if (corruption === "identity") record.sessionId = "v4-other";
      if (corruption === "revision") record.revision = 2;
      if (corruption === "previous_hash") record.previousSha256 = "f".repeat(64);
      if (corruption === "version_chain") record.session.budgetVersion = "v99";
      if (corruption !== "hash") record.payloadSha256 = digest(record.session);
      await fs.writeFile(target, JSON.stringify(record));
    }
    const corruptBytes = await fs.readFile(target);
    await assert.rejects(new V4SessionStore(root).read(initial.id), V4StoreIntegrityError);
    await assert.rejects(store.commit(initial.id, 1, { ...successor(initial), revision: 2 }), V4StoreIntegrityError);
    assert.deepEqual(await fs.readFile(target), corruptBytes, "reader never repairs a corrupt accepted revision");
  });
}

test("pending debris is ignored, but gaps and malformed accepted revision names fail closed", async (t) => {
  const { root, store, initial } = await fixture(t);
  await store.create(initial);
  const directory = path.join(root, initial.id);
  await fs.writeFile(path.join(directory, ".pending-interrupted"), "bad unpublished JSON");
  assert.deepEqual(await store.read(initial.id), initial);
  await fs.copyFile(revisionPath(root, initial.id), path.join(directory, "revision-2.json"));
  await assert.rejects(store.read(initial.id), /journal has a gap/);
  const malformed = snapshot("v4-malformed");
  await store.create(malformed);
  await fs.writeFile(path.join(root, malformed.id, "revision-01.json"), "{}");
  await assert.rejects(store.read(malformed.id), /Malformed revision filename/);
});

test("unsafe and legacy ids cannot resolve or initialize v4 storage paths", async (t) => {
  const { root, store } = await fixture(t);
  for (const id of ["legacy", "v4-", "../v4-escape", "v4-a/other", "v4-a\\other", "v4-a:stream", "v4-a.json", "V4-case", "C:\\v4-test", "v4-" + "x".repeat(128)]) {
    await assert.rejects(store.read(id), Error, id);
    await assert.rejects(store.create(snapshot(id)), Error, id);
  }
  await assert.rejects(fs.stat(root), { code: "ENOENT" });
});

test("symlink or junction directory components cannot redirect reads or writes outside the store", async (t) => {
  const { temporaryRoot, initial } = await fixture(t);
  const outside = path.join(temporaryRoot, "outside");
  await fs.mkdir(outside);
  const sentinel = path.join(outside, "sentinel.txt");
  await fs.writeFile(sentinel, "unchanged");
  const alias = path.join(temporaryRoot, "alias");
  await fs.symlink(outside, alias, process.platform === "win32" ? "junction" : "dir");
  for (const root of [alias, path.join(alias, "child")]) {
    const store = new V4SessionStore(root);
    await assert.rejects(store.read(initial.id), V4StoreIntegrityError);
    await assert.rejects(store.create(initial), V4StoreIntegrityError);
  }
  const root = path.join(temporaryRoot, "actual");
  await fs.mkdir(root);
  await fs.symlink(outside, path.join(root, initial.id), process.platform === "win32" ? "junction" : "dir");
  const store = new V4SessionStore(root);
  await assert.rejects(store.read(initial.id), V4StoreIntegrityError);
  await assert.rejects(store.create(initial), V4StoreIntegrityError);
  assert.equal(await fs.readFile(sentinel, "utf8"), "unchanged");
  assert.deepEqual(await fs.readdir(outside), ["sentinel.txt"]);
});

test("accepted revision symlinks are never followed", async (t) => {
  const { root, store, initial } = await fixture(t);
  await store.create(initial);
  const aliasId = "v4-file-alias";
  const aliasDirectory = path.join(root, aliasId);
  await fs.mkdir(aliasDirectory);
  try { await fs.symlink(revisionPath(root, initial.id), revisionPath(root, aliasId), "file"); }
  catch (error) {
    if (process.platform === "win32" && (error as NodeJS.ErrnoException).code === "EPERM") {
      t.skip("Windows host does not grant file-symlink creation; directory-junction boundary is separately exercised."); return;
    }
    throw error;
  }
  await assert.rejects(store.read(aliasId), /Unsafe revision file/);
  assert.deepEqual(await store.read(initial.id), initial);
});

test("a revision leaf replaced by a junction or directory fails closed without symlink privileges", async (t) => {
  const { temporaryRoot, root, store, initial } = await fixture(t);
  const outside = path.join(temporaryRoot, "outside-leaf");
  await fs.mkdir(outside);
  await fs.mkdir(path.join(root, initial.id), { recursive: true });
  await fs.symlink(outside, revisionPath(root, initial.id), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(store.read(initial.id), /Unsafe revision file/);
  await assert.rejects(store.create(initial), /Unsafe revision file/);
  assert.deepEqual(await fs.readdir(outside), []);
});

test("legacy boundary rejects prefixed ids and schema/engine markers without changing legacy ids", () => {
  for (const record of [snapshot(), { id: "legacy", engine: "v4-forward" }, { id: "legacy", schemaVersion: "autophysicist-v4-session-v99" }]) {
    assert.throws(() => assertLegacySessionRecord(record), V4LegacyBoundaryError);
  }
  assert.throws(() => assertLegacySessionId("V4-case"), V4LegacyBoundaryError);
  assert.doesNotThrow(() => assertLegacySessionRecord({ id: "ordinary-legacy-id", schemaVersion: 1 }));
});

test("one legacy middleware guard denies reads, manual/Auto/continue, controls and recovery paths", async () => {
  for (const endpoint of ["", "/messages", "/workflow/turn", "/manual/ideas", "/workflow/control", "/workflow/generation-run/stop", "/documents"]) {
    let status = 0;
    let payload: unknown;
    let forwarded = false;
    const response = { status(code: number) { status = code; return this; }, json(body: unknown) { payload = body; } };
    rejectV4LegacySessionRequest({ params: { id: "v4-store-test" }, path: `/api/sessions/v4-store-test${endpoint}` } as unknown as Request,
      response as unknown as Response, () => { forwarded = true; });
    assert.equal(status, 409);
    assert.equal((payload as { code: string }).code, "V4_LEGACY_ROUTE_FORBIDDEN");
    assert.equal(forwarded, false, endpoint);
  }
  let forwarded = false;
  rejectV4LegacySessionRequest({ params: { id: "legacy-id" } } as unknown as Request, {} as Response, () => { forwarded = true; });
  assert.equal(forwarded, true);
  const index = await fs.readFile(new URL("../src/index.ts", import.meta.url), "utf8");
  const guard = index.indexOf('app.use("/api/sessions/:id", rejectV4LegacySessionRequest)');
  assert.ok(guard > 0);
  assert.ok(guard < index.indexOf('app.use("/api/sessions", createSessionAccessRouter('));
  assert.ok(guard < index.indexOf('app.post("/api/sessions/:id/workflow/turn"'));
});

test("real legacy storage refuses v4 before disk lookup/write and before migration", async (t) => {
  const { temporaryRoot, initial } = await fixture(t);
  const storage = new StorageService();
  const originalReadFile = fs.readFile;
  const forbiddenDiskLookup = t.mock.method(fs, "readFile", async () => { throw new Error("Legacy disk access must not occur for a v4 id"); });
  await assert.rejects(storage.getSession(initial.id), V4LegacyBoundaryError);
  await assert.rejects(storage.readSessionAuthorityRecord(initial.id), V4LegacyBoundaryError);
  await assert.rejects(storage.saveSession(initial as never), V4LegacyBoundaryError);
  await assert.rejects(storage.deleteSession(initial.id), V4LegacyBoundaryError);
  assert.equal(forbiddenDiskLookup.mock.callCount(), 0);
  forbiddenDiskLookup.mock.restore();
  assert.equal(fs.readFile, originalReadFile);
  const internals = storage as unknown as {
    readSessionRecord(filename: string, persistMigration: boolean): Promise<unknown>;
    persistSessionSnapshot(value: unknown): Promise<void>;
  };
  const filename = path.join(temporaryRoot, "legacy-shaped-name.json");
  const misplaced = { ...initial, id: "ordinary-legacy-id" };
  await fs.writeFile(filename, JSON.stringify(misplaced));
  const before = await fs.readFile(filename);
  await assert.rejects(internals.readSessionRecord(filename, true), V4LegacyBoundaryError);
  await assert.rejects(internals.persistSessionSnapshot(misplaced), V4LegacyBoundaryError);
  assert.deepEqual(await fs.readFile(filename), before);
  assert.deepEqual(await fs.readdir(temporaryRoot), ["legacy-shaped-name.json"]);
});
