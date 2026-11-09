import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LegacyTaskReader, legacySha256, type LegacyTaskRead } from "../../src/lightweight/legacy/taskReader.js";
import { buildLegacyRootIndex, legacyIndexMetadata, legacyRootIndexBytes, readLegacyRootIndex, writeLegacyRootIndex, type LegacyRootIndex } from "../../src/lightweight/legacy/rootIndex.js";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const LEGACY_REPO = process.env.AP_LW_LEGACY_FIXTURE_REPOSITORY ?? REPO;
assert.ok(path.isAbsolute(LEGACY_REPO), "Legacy engineering fixture repository must be absolute.");
const WORK = path.join(REPO, ".codex-tmp", "m14-reader-20261004");
async function fixture(label: string): Promise<string> { await fs.mkdir(WORK, { recursive: true }); return fs.mkdtemp(path.join(WORK, `${label}-`)); }
const empty = (): LegacyRootIndex => ({ schemaVersion: 1, kind: "legacy-storage-index", roots: [{ key: "copy", snapshotSha256: null }], sessions: [] });
const validMetadata = () => ({ id: "v4-index-fixture", revision: 0, status: "paused", stageId: "source_resolution_digest", stageProtocolId: "stored-protocol",
  createdAt: 1, lastObservedAt: 2, totalRequests: 3, artifacts: [], terminal: null });
function metadataRead(session: Record<string, unknown>, project: Record<string, unknown> | null = null): LegacyTaskRead {
  return { storageReadOnly: true, source: { rootKey: "copy", sessionId: "v4-index-fixture", revision: 0, wireSha256: "a".repeat(64), payloadSha256: null, snapshotSha256: null, rootSnapshotSha256: null },
    session, wire: session, wireBytes: Buffer.alloc(0), project: project ? { project, revision: 0, wireBytes: Buffer.alloc(0), wireSha256: "b".repeat(64), limits: [] } : null,
    artifacts: [], lineage: [], limits: [], originalErrors: [] };
}

test("M14 index display preserves stored scalars and explicitly labels session, project, and record-identifier list titles", () => {
  const session = { ...validMetadata(), title: "Stored list label", archived: true, savedArchive: { path: "stored/archive", at: 7 } };
  const before = structuredClone(session), first = legacyIndexMetadata(metadataRead(session, { title: "Project list label", archived: false }));
  assert.deepEqual(first.summary, { id: session.id, title: session.title, revision: 0, status: "paused", stageId: session.stageId,
    createdAt: 1, lastObservedAt: 2, totalRequests: 3, artifactCount: 0, terminalKind: null });
  assert.deepEqual(session, before, "projection never edits historical fields");
  assert.equal(first.display.title, session.title);
  assert.equal(first.display.titleSource, "session");
  assert.equal(first.archived, true);
  assert.deepEqual(first.display.savedArchive, session.savedArchive);
  assert.deepEqual(first.limits, []);
  const project = legacyIndexMetadata(metadataRead(validMetadata(), { title: "Project list label", archived: false, savedArchive: ["historical", "record"] }));
  assert.equal(project.summary?.title, "Project list label");
  assert.equal(project.display.title, null, "the original session title remains missing, even when a project list label exists");
  assert.equal(project.display.titleSource, "project");
  assert.equal(project.archived, false);
  assert.deepEqual(project.display.savedArchive, ["historical", "record"]);
  assert.ok(project.limits.some(item => item.path.endsWith("#title")));
  const identifier = legacyIndexMetadata(metadataRead(validMetadata()));
  assert.equal(identifier.summary?.title, "v4-index-fixture");
  assert.equal(identifier.display.title, null);
  assert.equal(identifier.display.titleSource, "record_identifier");
  assert.ok(!Object.hasOwn(identifier, "archived"), "missing archive data is not fabricated as false");
});

test("M14 index display missing or invalid scientific metadata stays null with limits and never yields a fabricated summary", () => {
  for (const [name, value] of [["id", "v4-wrong"], ["revision", 1], ["status", "in_progress"], ["stageId", ""],
    ["createdAt", "timestamp"], ["lastObservedAt", Number.NaN], ["totalRequests", -1], ["artifacts", {}], ["terminal", { kind: "accepted" }]] as const) {
    const result = legacyIndexMetadata(metadataRead({ ...validMetadata(), title: "Original", [name]: value }));
    assert.equal(result.summary, null, name);
    assert.ok(result.limits.some(item => item.path.endsWith(`#${name}`)), name);
    if (name !== "terminal") assert.equal(result.display[name === "artifacts" ? "artifactCount" : name], null, name);
    else assert.equal(result.display.terminalKind, null);
  }
  const contradiction = legacyIndexMetadata(metadataRead({ ...validMetadata(), status: "terminal", archived: "true" }));
  assert.equal(contradiction.summary, null);
  assert.equal(contradiction.display.status, "terminal", "a legal original status remains a fact even when its terminal record disagrees");
  assert.ok(contradiction.limits.some(item => item.path.endsWith("#terminal")));
  assert.ok(contradiction.limits.some(item => item.path.endsWith("#archived")));
  assert.ok(!Object.hasOwn(contradiction, "archived"));
  for (const protocol of [undefined, "Original stored identity.", 9]) {
    const original = metadataRead({ ...validMetadata(), stageProtocolId: protocol });
    const result = legacyIndexMetadata(original);
    assert.ok(result.summary, "list metadata has no dependency on an old protocol identity");
    assert.ok(!Object.hasOwn(result.summary, "stageProtocolId"));
    assert.ok(!Object.hasOwn(result.display, "stageProtocolId"));
    assert.ok(!result.limits.some(item => item.path.endsWith("#stageProtocolId")));
    assert.equal(original.session!.stageProtocolId, protocol, "raw stored identity remains unchanged");
  }
});

test("M14 index display is frozen on disk, keeps duplicate ids in separate roots, and does not mutate the historical journals", async () => {
  const oldRoot = await fixture("index-metadata-old"), otherRoot = await fixture("index-metadata-other"), newRoot = await fixture("index-metadata-new");
  const session = { ...validMetadata(), title: "Stored label", terminal: { kind: "evidence_insufficient", reason: "Original judgement, not a new acceptance." }, status: "terminal" };
  const bytes = Buffer.from(`${JSON.stringify({ schemaVersion: "autophysicist-v4-session-revision-v1", sessionId: session.id, revision: 0, previousSha256: null, payloadSha256: legacySha256(JSON.stringify(session)), session })}\n`);
  for (const root of [oldRoot, otherRoot]) {
    await fs.mkdir(path.join(root, "sessions", session.id), { recursive: true });
    await fs.writeFile(path.join(root, "sessions", session.id, "revision-0.json"), bytes);
  }
  const reader = new LegacyTaskReader([{ key: "main", path: oldRoot }, { key: "isolated", path: otherRoot }]);
  const index = await buildLegacyRootIndex(reader);
  assert.equal((await reader.read("main", session.id, 0))?.session?.stageProtocolId, session.stageProtocolId, "the raw read preserves original identity");
  assert.ok(!legacyRootIndexBytes(index).includes(Buffer.from("stageProtocolId")), "the sidebar directory introduces no old protocol identity");
  assert.deepEqual(index.sessions.map(item => [item.rootKey, item.sessionId]), [["isolated", session.id], ["main", session.id]]);
  assert.ok(index.sessions.every(item => item.summary?.terminalKind === "evidence_insufficient" && item.summary.status === "terminal"));
  await writeLegacyRootIndex(newRoot, index, { historicalRoots: reader.roots.map(root => root.path) });
  const diskIndex = await readLegacyRootIndex(newRoot);
  assert.deepEqual(diskIndex, index);
  for (const root of [oldRoot, otherRoot]) assert.deepEqual(await fs.readFile(path.join(root, "sessions", session.id, "revision-0.json")), bytes);
  await fs.writeFile(path.join(oldRoot, "sessions", session.id, "revision-0.json"), "changed after the explicit index build\n");
  assert.deepEqual(await readLegacyRootIndex(newRoot), index, "a GET of the existing frozen index does not re-scan historical storage");
});

test("M14a frozen index bytes are deterministic, atomic, and never written inside a historical root", async () => {
  const oldRoot = await fixture("index-old"), newRoot = await fixture("index-new"), index = empty();
  const first = await writeLegacyRootIndex(newRoot, index, { historicalRoots: [oldRoot] });
  assert.equal(first.sha256, legacySha256(legacyRootIndexBytes(index)));
  assert.deepEqual(await readLegacyRootIndex(newRoot), index);
  const initial = await fs.readFile(first.path);
  await writeLegacyRootIndex(newRoot, index, { historicalRoots: [oldRoot] });
  assert.deepEqual(await fs.readFile(first.path), initial);
  await assert.rejects(writeLegacyRootIndex(path.join(oldRoot, "legacy"), index, { historicalRoots: [oldRoot] }), /historical root/);
  assert.deepEqual(await fs.readdir(oldRoot), []);
  assert.equal(await readLegacyRootIndex(path.join(newRoot, "absent")), null);
});

test("M14a index crash/failure at every publication step rebuilds to the same bytes and ignores pending files", async () => {
  for (const injected of ["temporary", "synced", "rename", "published"] as const) {
    const root = await fixture(`index-${injected}`), original = empty();
    await writeLegacyRootIndex(root, original, { historicalRoots: [] });
    const changed = { ...original, roots: [{ key: "changed", snapshotSha256: null }] };
    await assert.rejects(writeLegacyRootIndex(root, changed, { historicalRoots: [], beforeStep: step => { if (step === injected) throw new Error(`crash at ${step}`); } }), new RegExp(`crash at ${injected}`));
    assert.deepEqual(await readLegacyRootIndex(root), injected === "published" ? changed : original);
    await writeLegacyRootIndex(root, changed, { historicalRoots: [] });
    assert.deepEqual(await fs.readFile(path.join(root, "index.json")), legacyRootIndexBytes(changed));
    const leftovers = (await fs.readdir(root)).filter(name => name !== "index.json");
    assert.ok(leftovers.every(name => name.startsWith(".pending-legacy-index-")));
  }
});

test("M14a frozen index refuses link/junction output roots", async () => {
  const root = await fixture("index-link"), target = await fixture("index-target");
  await fs.symlink(target, path.join(root, "junction"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(writeLegacyRootIndex(path.join(root, "junction", "child"), empty(), { historicalRoots: [] }), /plain directory|junction/);
  assert.deepEqual(await fs.readdir(target), []);
});

test("M14a frozen index includes both registered M1 copies without science text or author data", {
  timeout: 240_000,
  skip: process.env.AP_LW_SOURCE_ONLY_TESTS === "true" && !process.env.AP_LW_LEGACY_FIXTURE_REPOSITORY
    ? "source-only verification excludes the private M1 archive" : false,
}, async () => {
  const base = path.join(LEGACY_REPO, "output", "lightweight-impl", "M1", "l0", "data");
  const reader = new LegacyTaskReader([{ key: "isolated", path: path.join(base, "isolated") }, { key: "main", path: path.join(base, "main") }]);
  const index = await buildLegacyRootIndex(reader);
  assert.equal(index.sessions.length, 76);
  assert.deepEqual(index.roots.map(item => item.key), ["isolated", "main"]);
  const gold = index.sessions.find(item => item.sessionId.startsWith("v4-9c71fb40"));
  assert.ok(gold);
  assert.equal(gold.artifactCount, 68);
  assert.equal(gold.canonicalMatches, 68);
  assert.ok(index.sessions.every(item => !Object.hasOwn(item, "session") && !Object.hasOwn(item, "authors") && !Object.hasOwn(item, "originalErrors")));
  const root = await fixture("frozen-index-m1");
  await writeLegacyRootIndex(root, index, { historicalRoots: reader.roots.map(item => item.path) });
  assert.deepEqual(await readLegacyRootIndex(root), index);
});
