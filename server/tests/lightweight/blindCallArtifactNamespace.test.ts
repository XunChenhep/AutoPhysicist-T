// SYNTHETIC / NOT RESEARCH. Real disk writers, complete production boundary
// reads and scripted engine requests only; no Native, relay, Python or science.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { callPaths } from "../../src/lightweight/calls.js";
import { writeRegistry, type DeliveryRecord } from "../../src/lightweight/commit.js";
import { buildStamp, currentBuildIdentity } from "../../src/lightweight/identity.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { ScriptedProvider, deferred, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { assertInvariants, assertRequestRecords, callIdsOnDisk, newTask, readDelivery, readJson,
  readState, readText, restart, tempDirectory } from "./helpers/taskFixture.js";

const blind = await import(new URL("../../../tools/lightweight/blind/run.mjs", import.meta.url).href);
const preparation = await import(new URL("../../../tools/lightweight/blind/boundaryPreparation.mjs", import.meta.url).href);
const MODEL = "synthetic-m142-no-network";
const CALL = "call-00000000-0000-4000-8000-000000000002";
const ARTIFACTS = ["request.md", "inputs.json", "meta.json", "records-summary.md"] as const;
const LABEL = "SYNTHETIC M142 NAMESPACE FIXTURE - NOT RESEARCH\n";
const rawJson = (value: unknown) => Buffer.from(`${JSON.stringify(value)}\n`);
const digest = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");
const resolved = (value: unknown) => typeof value === "string" || Buffer.isBuffer(value) || value instanceof URL
  ? path.resolve(value instanceof URL ? fileURLToPath(value) : value.toString()) : "";
const inside = (root: string, file: string) => { const rel = path.relative(root, file); return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel); };
type ArtifactStore = FileRunStore & { writeCallArtifact?: (relative: string, content: string | Uint8Array) => Promise<void> };

// Before the producer fix, the same test runs the original writeText producer
// and fails on its actual in-calls temporary namespace. The fallback is not an
// acceptance path: every positive case also requires the dedicated new API.
const publish = (store: ArtifactStore, relative: string, body: string) =>
  store.writeCallArtifact ? store.writeCallArtifact(relative, body) : store.writeText(relative, body);

async function boundaryFixture(t: TestContext) {
  const { root, tasksRoot } = await newTask(t, { modelId: MODEL, roundCap: 8 });
  const store = new FileRunStore(root), state = await readState(root);
  await store.writeState({ ...state, machine: { kind: "executing", activity: "model_call" },
    openCall: { callId: CALL, stageId: state.position.stageId!, plan: { purpose: "stage" } },
    requestShape: "full", updatedAt: new Date().toISOString() });
  const identity = await readJson<{ createdReleaseFingerprint: string }>(root, "task.json");
  const dir = await tempDirectory(t);
  const config = { schemaVersion: blind.RUN_SCHEMA, mode: "blind", relayModel: MODEL, rotation: 5,
    chainHeads: true, tasksRoot, relayOrigin: null };
  const configRaw = rawJson(config), epoch = { schemaVersion: blind.CHAIN_SCHEMA, seq: 1,
    previousSha256: digest(configRaw), at: "2026-10-16T00:00:00.000Z", kind: "epoch", epoch: 1, label: "neutral" };
  const epochRaw = rawJson(epoch);
  await fs.mkdir(path.join(dir, "chain")); await fs.mkdir(path.join(dir, "heads"));
  await fs.writeFile(path.join(dir, "run.json"), configRaw, { flag: "wx" });
  await fs.writeFile(path.join(dir, "chain", "000001.json"), epochRaw, { flag: "wx" });
  await fs.writeFile(path.join(dir, "heads", "000001.json"), rawJson({ schemaVersion: "lightweight-blind-chain-head-v1", seq: 1, sha256: digest(epochRaw) }), { flag: "wx" });
  const context = { root, task: path.basename(root), releaseFingerprint: identity.createdReleaseFingerprint, modelId: MODEL };
  let samples = 0;
  const sample = async () => { samples++; return { boundary: await blind.inspectBoundary(dir, { preparation: context }), snapshot: { observationOnly: true } }; };
  return { root, store, dir, sample, samples: () => samples };
}

// Holds the actual fs.rename, not a source-extracted writer or a fabricated
// boundary witness. All patched descriptors are restored before fixture cleanup.
async function whilePublicationHeld(f: Awaited<ReturnType<typeof boundaryFixture>>, artifact: string,
  check: (source: string, names: string[]) => Promise<void>) {
  const target = path.join(f.root, "calls", CALL, artifact), calls = path.join(f.root, "calls");
  const oldRename = Object.getOwnPropertyDescriptor(fs, "rename")!, oldRead = Object.getOwnPropertyDescriptor(fs, "readdir")!;
  const rename = fs.rename, readdir = fs.readdir, entered = deferred<{ source: string; names: string[] }>(), release = deferred<void>();
  let injected = false, writing: Promise<{ error?: unknown }> | null = null;
  const getWriting = (): Promise<{ error?: unknown }> | null => writing;
  let writeFailure: unknown;
  Object.defineProperty(fs, "rename", { ...oldRename, value: async (...args: unknown[]) => {
    if (resolved(args[1]) === path.resolve(target)) {
      entered.resolve({ source: resolved(args[0]), names: await readdir(path.dirname(target)) });
      await release.promise;
    }
    return Reflect.apply(rename, fs, args);
  } });
  Object.defineProperty(fs, "readdir", { ...oldRead, value: async (...args: unknown[]) => {
    let value: unknown, problem: unknown;
    try { value = await Reflect.apply(readdir, fs, args); } catch (error) { problem = error; }
    if (!injected && resolved(args[0]) === path.resolve(calls)) {
      injected = true;
      writing = publish(f.store, `calls/${CALL}/${artifact}`, LABEL).then(() => ({}), error => ({ error }));
      await Promise.race([entered.promise, writing.then(result => { throw result.error ?? new Error("Writer completed without the expected physical rename."); })]);
    }
    if (problem) throw problem;
    return value;
  } });
  try {
    // sample() invokes the read hook and starts the real writer. The independent
    // check can inspect the held source after the complete production snapshot.
    const observing = preparation.resamplePreparationBoundary(f.sample, { witnessOf: blind.readBoundaryPreparationWitness });
    const atRename = await Promise.race([entered.promise, observing.then(() => { throw new Error("The expected real writer was not held."); })]);
    try {
      const result = await observing;
      assert.equal(result.boundary.observationOnly, true);
      assert.equal(result.boundary.qualificationEstablished, false);
      assert.equal(result.boundary.atomicSnapshot, false);
      await check(atRename.source, atRename.names);
    } finally { release.resolve(); }
  } finally {
    release.resolve();
    const pending = getWriting();
    const result: { error?: unknown } | null = pending ? await pending : null;
    Object.defineProperty(fs, "rename", oldRename); Object.defineProperty(fs, "readdir", oldRead);
    writeFailure = result?.error;
  }
  // Preserve a primary observation failure; cleanup never replaces it with a writer failure.
  if (writeFailure !== undefined) throw writeFailure;
  assert.equal(await readText(f.root, `calls/${CALL}/${artifact}`), LABEL);
}

for (const artifact of ARTIFACTS) test(`M142 real full boundary accepts held ${artifact} publication without exposing producer tmp (SYNTHETIC)`, async t => {
  const f = await boundaryFixture(t);
  await whilePublicationHeld(f, artifact, async (source, names) => {
    assert.ok(inside(f.root, source), "the real staging file stays inside this task");
    assert.equal(inside(path.join(f.root, "calls"), source), false, "producer temporary bytes never enter the call snapshot namespace");
    assert.ok(names.every(name => (ARTIFACTS as readonly string[]).includes(name)), "only the original four final names may appear during preparation");
    assert.equal((await fs.lstat(source)).nlink, 1);
    assert.equal((await fs.lstat(source)).dev, (await fs.lstat(path.dirname(path.join(f.root, "calls", CALL, artifact)))).dev);
    assert.equal(typeof (f.store as ArtifactStore).writeCallArtifact, "function", "old producer fallback cannot count as green");
    assert.equal(f.samples(), 2, "the real growing namespace is observed again, not cached or silently accepted");
    assert.deepEqual(preparation.PREPARATION_SAMPLE_LIMITS, { attempts: 3, wallMs: 10_000 });
  });
});

for (const name of [".evil", ".request.md.11111111-1111-4111-8111-111111111111.tmp"]) test(`M142 complete boundary still rejects direct unknown call entry ${name} (SYNTHETIC)`, async t => {
  const f = await boundaryFixture(t), calls = path.join(f.root, "calls");
  const oldRead = Object.getOwnPropertyDescriptor(fs, "readdir")!, readdir = fs.readdir;
  let injected = false;
  Object.defineProperty(fs, "readdir", { ...oldRead, value: async (...args: unknown[]) => {
    let value: unknown, problem: unknown;
    try { value = await Reflect.apply(readdir, fs, args); } catch (error) { problem = error; }
    if (!injected && resolved(args[0]) === path.resolve(calls)) {
      injected = true;
      await publish(f.store, `calls/${CALL}/request.md`, LABEL);
      await fs.writeFile(path.join(calls, CALL, name), LABEL, { flag: "wx" });
    }
    if (problem) throw problem;
    return value;
  } });
  try {
    await assert.rejects(preparation.resamplePreparationBoundary(f.sample, { witnessOf: blind.readBoundaryPreparationWitness }), { code: "BOUNDARY_CHANGED" });
    assert.equal(f.samples(), 1, "an unknown real namespace entry cannot acquire a resampling exception");
    assert.equal(await readText(f.root, `calls/${CALL}/${name}`), LABEL, "the observer never removes the adverse evidence");
  } finally { Object.defineProperty(fs, "readdir", oldRead); }
});

test("M142 unrelated writeText keeps its existing same-parent atomic publication (SYNTHETIC)", async t => {
  const { root } = await newTask(t), store = new FileRunStore(root), target = path.join(root, "working", "neutral.txt");
  const descriptor = Object.getOwnPropertyDescriptor(fs, "rename")!, rename = fs.rename;
  let observed = false;
  Object.defineProperty(fs, "rename", { ...descriptor, value: async (...args: unknown[]) => {
    if (resolved(args[1]) === path.resolve(target)) {
      observed = true;
      assert.equal(path.dirname(resolved(args[0])), path.dirname(target));
      assert.match(path.basename(resolved(args[0])), /^\.neutral\.txt\.[0-9a-f-]{36}\.tmp$/);
    }
    return Reflect.apply(rename, fs, args);
  } });
  try { await store.writeText("working/neutral.txt", LABEL); } finally { Object.defineProperty(fs, "rename", descriptor); }
  assert.equal(observed, true); assert.equal(await readText(root, "working/neutral.txt"), LABEL);
});

async function constructedReviewCheckpoint(t: TestContext) {
  const first: StageId = "derivation_review", { root } = await newTask(t, { modelId: MODEL, roundCap: 8 });
  const store = new FileRunStore(root), state = await readState(root), prefix = LIGHTWEIGHT_STAGES.slice(0, stageIndex(first));
  for (const [index, stage] of prefix.entries()) {
    const bodyPath = `${stageDirectory(stage.id)}/body.md`, body = `${LABEL}Constructed ${stage.id}; not an actual upstream call.\n`;
    const delivery: DeliveryRecord = { schemaVersion: 1, stageId: stage.id, stageNumber: index + 1, callIds: [], stageCallIds: [], rawAnswerPaths: [], bodyPath,
      researchNote: { givenSeparately: false, path: "run/current-research.md" }, issuesAndRevisions: { givenSeparately: false, path: null },
      files: [], fileSha256: { [bodyPath]: sha256(body) }, fileBlocks: [], manuscriptFiles: [], incomplete: false,
      author: null, model: { id: "constructed-prefix-not-a-call" }, localNotes: [], pdf: { status: "pending" },
      deliveredAt: state.updatedAt, ...buildStamp(currentBuildIdentity()) };
    await store.writeText(bodyPath, body); await store.writeJson(`${stageDirectory(stage.id)}/delivery.json`, delivery);
  }
  const delivered = prefix.map(stage => stage.id); await writeRegistry(store, delivered, first);
  await store.writeState({ ...state, position: { stageId: first, delivered }, machine: { kind: "waiting_user", reason: "between_stages" } });
  assert.deepEqual(await callIdsOnDisk(root), [], "constructed prefix never claims actual upstream execution");
  return { root, first };
}

test("M142 actual scripted engine transports all four call preparation artifacts through the scoped producer (SYNTHETIC)", async t => {
  const { root, first } = await constructedReviewCheckpoint(t), descriptor = Object.getOwnPropertyDescriptor(fs, "rename")!, rename = fs.rename;
  const seen = new Set<string>(), summary = `${LABEL}Mechanical review record summary, no scientific finding.\n`;
  let providerEntered = false;
  const provider = new ScriptedProvider(request => { providerEntered = true; return syntheticAnswer(request); });
  Object.defineProperty(fs, "rename", { ...descriptor, value: async (...args: unknown[]) => {
    const target = resolved(args[1]), relative = path.relative(root, target).replaceAll("\\", "/");
    const match = /^calls\/call-[0-9a-f-]{36}\/(request\.md|inputs\.json|meta\.json|records-summary\.md)$/.exec(relative);
    if (match && !providerEntered) {
      seen.add(match[1]);
      assert.ok(inside(root, resolved(args[0])));
      assert.equal(inside(path.join(root, "calls"), resolved(args[0])), false, "every actual preparation write uses private task staging");
      assert.ok((await fs.readdir(path.dirname(target))).every(name => (ARTIFACTS as readonly string[]).includes(name)));
    }
    return Reflect.apply(rename, fs, args);
  } });
  try {
    const engine = await restart(root, { provider, offeredTools: [], recordsSummary: async () => summary });
    assert.equal((await engine.advance()).rejection, undefined);
  } finally { Object.defineProperty(fs, "rename", descriptor); }
  assert.equal(provider.count, 1); assert.deepEqual([...seen].sort(), [...ARTIFACTS].sort());
  assert.ok(provider.requests[0].requestText.includes(summary), "actual provider request contains saved summary bytes");
  const delivered = await readDelivery(root, first);
  assert.deepEqual(delivered.callIds, provider.callIds); assert.equal(delivered.incomplete, false);
  assert.equal(await readText(root, `${callPaths(provider.callIds[0]).dir}/records-summary.md`), summary);
  assert.equal((await readState(root)).position.delivered.at(-1), first);
  await assertInvariants(root); await assertRequestRecords(root, provider.requests);
});
