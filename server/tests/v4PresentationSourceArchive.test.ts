import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import test from "node:test";
import type { Request, Response, NextFunction } from "express";
import { buildV4PresentationSourceArchive, V4_PRESENTATION_SOURCE_ARCHIVE_SCHEMA } from "../src/v4/presentationSourceArchive.js";
import { V4PresentationService, V4_MANUSCRIPT_PRESENTATION_RENDERER_VERSION, type V4PresentationReceipt } from "../src/v4/presentation.js";
import { manuscriptFigureManifestHash, type ManuscriptFigureManifestEntry } from "../src/v4/manuscriptFigureAssets.js";
import { createV4Router } from "../src/v4/routes.js";
import type { V4Controller } from "../src/v4/controller.js";
import type { V4Session } from "../src/v4/types.js";
import { exportSourcePackage, parseSourceExportArguments, validateSourceArchive } from "../../tools/export-v4-manuscript-source.mjs";

const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function png(): Buffer {
  const chunk = (type: string, bytes: Buffer) => {
    const result = Buffer.alloc(bytes.length + 12); result.writeUInt32BE(bytes.length); result.write(type, 4, 4, "ascii"); bytes.copy(result, 8);
    result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4); return result;
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(1); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.from([0, 0, 0, 0]))), chunk("IEND", Buffer.alloc(0))]);
}
/** Independent ZIP reader checks CRC, local/central correspondence and exact end bounds. */
function unzip(bytes: Buffer): Map<string, Buffer> {
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50); assert.equal(bytes.readUInt16LE(end + 20), 0);
  const count = bytes.readUInt16LE(end + 10), centralStart = bytes.readUInt32LE(end + 16);
  assert.equal(bytes.readUInt16LE(end + 8), count); assert.equal(bytes.readUInt32LE(end + 12) + centralStart, end);
  const entries = new Map<string, Buffer>(); let central = centralStart, expectedLocal = 0;
  for (let index = 0; index < count; index++) {
    assert.equal(bytes.readUInt32LE(central), 0x02014b50);
    const nameLength = bytes.readUInt16LE(central + 28), local = bytes.readUInt32LE(central + 42);
    const name = bytes.subarray(central + 46, central + 46 + nameLength).toString("utf8"), length = bytes.readUInt32LE(central + 24);
    assert.equal(local, expectedLocal); assert.equal(bytes.readUInt32LE(local), 0x04034b50);
    assert.equal(bytes.readUInt16LE(local + 6), 0x800); assert.equal(bytes.readUInt16LE(local + 8), 0);
    assert.equal(bytes.readUInt16LE(local + 10), 0); assert.equal(bytes.readUInt16LE(local + 12), 33);
    assert.equal(bytes.readUInt16LE(local + 26), nameLength); assert.equal(bytes.readUInt16LE(local + 28), 0);
    assert.equal(bytes.readUInt32LE(local + 18), length); assert.equal(bytes.readUInt32LE(local + 22), length);
    assert.equal(bytes.subarray(local + 30, local + 30 + nameLength).toString("utf8"), name);
    assert.match(name, /^[A-Za-z0-9][A-Za-z0-9_.-]*$/); assert.ok(!entries.has(name));
    const content = bytes.subarray(local + 30 + nameLength, local + 30 + nameLength + length);
    assert.equal(crc32(content), bytes.readUInt32LE(local + 14)); assert.equal(crc32(content), bytes.readUInt32LE(central + 16));
    entries.set(name, content); expectedLocal = local + 30 + nameLength + length; central += 46 + nameLength;
  }
  assert.equal(expectedLocal, centralStart); assert.equal(central, end); return entries;
}
function fixture(withFigure = true) {
  const pixels = png(), imageName = `figure-${hash(pixels)}.png`;
  const content = { title: "Synthetic source export fixture", abstract: "Saved content.", sections: [], bibliography: [] };
  const saved = new Map<string, Buffer>([["accepted.json", Buffer.from(`${JSON.stringify(content, null, 2)}\n`)],
    ["report.tex", Buffer.from(`\\documentclass{article}\n\\begin{document}\nSaved exact Unicode 陈学.\n${withFigure ? `\\includegraphics[width=1cm]{${imageName}}\n` : ""}\\begin{thebibliography}{1}\n\\bibitem{a} Saved citation.\n\\end{thebibliography}\n\\end{document}\n`)],
    ["report.txt", Buffer.from("Saved exact text.\r\n")], ["compile.log", Buffer.from("Synthetic failed compiler receipt.\n")]]);
  if (withFigure) saved.set(imageName, pixels);
  const figures: ManuscriptFigureManifestEntry[] = withFigure ? [{ referenceId: "F1", caption: "Saved caption.", evidenceArtifactId: "external:receipt", locator: "/outputs/1",
    selection: "accepted_manuscript_reference", status: "embedded", reason: "", outputId: "F1", fileName: imageName, sha256: hash(pixels), byteLength: pixels.length,
    mediaType: "image/png", width: 1, height: 1, receiptArtifactSha256: "b".repeat(64), reviewArtifactId: "computation_review:computation_review",
    reviewArtifactSha256: "c".repeat(64), reviewRole: "illustration_only" }] : [];
  const authors = [{ id: "A1", name: "Saved Author 陈学", affiliation: "Saved Institute", address: "", email: "", orcid: "", fund: "" }];
  const receipt: V4PresentationReceipt = { schemaVersion: "autophysicist-v4-presentation-v1", sessionId: "v4-source-export-fixture", stageId: "manuscript_draft",
    artifactId: "manuscript_draft:manuscript_draft", authoritySha256: hash(canonical(content)), rendererVersion: V4_MANUSCRIPT_PRESENTATION_RENDERER_VERSION,
    attemptId: "attempt-00000000-0000-4000-8000-000000000061", attemptNumber: 1, requestIdSha256: "d".repeat(64), payloadSha256: "e".repeat(64),
    authorSnapshot: authors, authorSnapshotSha256: hash(canonical(authors)), figureManifest: figures, figureManifestSha256: manuscriptFigureManifestHash(figures),
    status: "failed", startedAt: 1, deadlineAt: 120001, completedAt: 2, ownerId: "00000000-0000-4000-8000-000000000062", ownerPid: process.pid,
    warnings: ["Synthetic transport fixture only."], files: Object.fromEntries(Object.entries({ json: "accepted.json", tex: "report.tex", text: "report.txt", log: "compile.log" })
      .map(([kind, name]) => [kind, { name, sha256: hash(saved.get(name)!), byteLength: saved.get(name)!.length }])), simulation: true, scientificAuthorityChanged: false };
  const rebind = () => {
    if (receipt.figureManifest) receipt.figureManifestSha256 = manuscriptFigureManifestHash(receipt.figureManifest);
    receipt.presentationRecipeSha256 = hash(canonical({ authoritySha256: receipt.authoritySha256, rendererVersion: receipt.rendererVersion,
      authorSnapshotSha256: receipt.authorSnapshotSha256, ...(receipt.figureManifestSha256 === undefined ? {} : { figureManifestSha256: receipt.figureManifestSha256 }) }));
  };
  rebind(); const reads: string[] = [];
  const readFile = async (name: string, expected: number) => { reads.push(name); const bytes = saved.get(name); if (!bytes) throw new Error("Missing saved file."); assert.equal(expected, bytes.length); return Buffer.from(bytes); };
  return { content, receipt, pixels, imageName, saved, reads, rebind, readFile, build: () => buildV4PresentationSourceArchive({ receipt, readFile }) };
}

test("source ZIP roundtrip preserves exact TeX, PNG, text, snapshots and inline references deterministically", async () => {
  const f = fixture(), before = JSON.stringify(f.receipt), first = await f.build(), second = await f.build();
  assert.deepEqual(first, second); assert.equal(first.contentType, "application/zip"); assert.equal(first.sha256, hash(first.bytes));
  const entries = unzip(first.bytes);
  for (const [name, bytes] of f.saved) assert.deepEqual(entries.get(name), bytes);
  assert.equal(JSON.stringify(f.receipt), before); assert.deepEqual(JSON.parse(entries.get("presentation-receipt.json")!.toString()), f.receipt);
  assert.deepEqual(JSON.parse(entries.get("author-snapshot.json")!.toString()), f.receipt.authorSnapshot);
  assert.deepEqual(JSON.parse(entries.get("figure-manifest.json")!.toString()), f.receipt.figureManifest);
  const manifest = JSON.parse(entries.get("source-package-manifest.json")!.toString());
  assert.equal(manifest.schemaVersion, V4_PRESENTATION_SOURCE_ARCHIVE_SCHEMA); assert.equal(manifest.compilationPerformed, false);
  assert.equal(manifest.files.length, entries.size - 1);
  for (const file of manifest.files) { assert.equal(file.sha256, hash(entries.get(file.name)!)); assert.equal(file.byteLength, entries.get(file.name)!.length); }
  assert.ok(![...entries.keys()].some(name => name.endsWith(".bib") || name.endsWith(".pdf")));
  assert.match(entries.get("README.txt")!.toString(), /xelatex -no-shell-escape/);
  assert.match(entries.get("report.tex")!.toString(), /thebibliography/);
});

test("old no-image recipes export only their own saved files and retain absent metadata", async () => {
  const f = fixture(false); f.receipt.rendererVersion = "v4-research-presentation-v5-local_deterministic_json_to_tex-v11";
  delete f.receipt.figureManifest; delete f.receipt.figureManifestSha256; delete f.receipt.authorSnapshot; delete f.receipt.authorSnapshotSha256; delete f.receipt.presentationRecipeSha256;
  const entries = unzip((await f.build()).bytes);
  assert.ok(!entries.has("author-snapshot.json")); assert.ok(!entries.has("figure-manifest.json"));
  assert.deepEqual(f.reads, ["accepted.json", "report.tex", "report.txt", "compile.log"]);
});

test("pending source packages do not invent a compilation log or terminal result", async () => {
  const f = fixture(); f.receipt.status = "pending"; delete f.receipt.files.log; delete f.receipt.completedAt;
  const entries = unzip((await f.build()).bytes); assert.ok(!entries.has("compile.log"));
  assert.equal(JSON.parse(entries.get("presentation-receipt.json")!.toString()).status, "pending");
});

for (const kind of ["accepted.json", "report.tex", "report.txt", "compile.log", "figure"] as const) test(`missing or changed ${kind} fails closed without alternate reads`, async () => {
  for (const missing of [false, true]) {
    const f = fixture(), name = kind === "figure" ? f.imageName : kind;
    if (missing) f.saved.delete(name); else { const bytes = Buffer.from(f.saved.get(name)!); bytes[0] ^= 1; f.saved.set(name, bytes); }
    await assert.rejects(f.build(), /unavailable|differ/);
    assert.ok(f.reads.every(read => ["accepted.json", "report.tex", "report.txt", "compile.log", f.imageName].includes(read)));
  }
});

for (const corruption of ["name", "length", "oversize", "author", "recipe", "figure_hash", "figure_name", "shared_asset", "identity"] as const)
  test(`source binding ${corruption} corruption fails before any file read`, async () => {
    const f = fixture();
    if (corruption === "name") f.receipt.files.tex!.name = "../../secret.tex";
    if (corruption === "length") f.receipt.files.tex!.byteLength = -1;
    if (corruption === "oversize") f.receipt.files.tex!.byteLength = 32 * 1024 * 1024 + 1;
    if (corruption === "author") f.receipt.authorSnapshot![0].name = "Changed Author";
    if (corruption === "recipe") f.receipt.presentationRecipeSha256 = "0".repeat(64);
    if (corruption === "figure_hash") { f.receipt.figureManifest![0].caption = "Changed caption"; }
    if (corruption === "figure_name") { f.receipt.figureManifest![0].fileName = "https://example.com/figure.png"; f.rebind(); }
    if (corruption === "shared_asset") { f.receipt.figureManifest!.push({ ...f.receipt.figureManifest![0], referenceId: "F2", width: 2 }); f.rebind(); }
    if (corruption === "identity") f.receipt.sessionId = "../another-session";
    await assert.rejects(f.build()); assert.deepEqual(f.reads, []);
  });

test("duplicate references share one exact asset; dimensions and unbound TeX dependencies still fail closed", async () => {
  const f = fixture(); f.receipt.figureManifest!.push({ ...f.receipt.figureManifest![0], referenceId: "F2" }); f.rebind();
  assert.equal([...unzip((await f.build()).bytes).keys()].filter(name => name.startsWith("figure-") && name.endsWith(".png")).length, 1);
  const changed = fixture(); changed.receipt.figureManifest![0].width = 2; changed.rebind(); await assert.rejects(changed.build(), /dimensions/);
  const unbound = fixture(false), tex = Buffer.from("\\includegraphics{C:/private/image.png}");
  unbound.saved.set("report.tex", tex); unbound.receipt.files.tex = { name: "report.tex", sha256: hash(tex), byteLength: tex.length };
  await assert.rejects(unbound.build(), /not bound/);
});

test("service source download reads old immutable attempts without author lookup, compile, journal or source mutation", async t => {
  const f = fixture(), root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-source-archive-"));
  f.receipt.rendererVersion = "v4-research-presentation-v5-local_deterministic_json_to_tex-v11-manuscript-prd-revtex-v1";
  f.rebind();
  const session = { id: f.receipt.sessionId, schemaVersion: "autophysicist-v4-session-v1", mode: "simulation", engine: "v4-forward",
    stages: { manuscript_draft: { status: "accepted", acceptedArtifactIds: [f.receipt.artifactId] } },
    artifacts: [{ id: f.receipt.artifactId, stageId: "manuscript_draft", kind: "manuscript_draft", content: f.content, sha256: f.receipt.authoritySha256 }] } as unknown as V4Session;
  const before = JSON.stringify(session), service = new V4PresentationService({ rootPath: root, readSession: async id => id === session.id ? structuredClone(session) : null,
    readAuthors: async () => { throw new Error("GET cannot look up current authors."); }, compiler: async () => { throw new Error("GET cannot compile."); } });
  t.after(async () => { service.dispose(); assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-source-archive-/); await fs.rm(root, { recursive: true, force: true }); });
  const directory = path.join(root, session.id, f.receipt.stageId, f.receipt.authoritySha256, f.receipt.rendererVersion, f.receipt.attemptId);
  await fs.mkdir(directory, { recursive: true }); await fs.mkdir(path.join(root, session.id, "claims"), { recursive: true });
  for (const [name, bytes] of f.saved) await fs.writeFile(path.join(directory, name), bytes, { flag: "wx" });
  const pending = structuredClone(f.receipt); pending.status = "pending"; delete pending.completedAt; delete pending.files.log;
  await fs.writeFile(path.join(root, session.id, "claims", "claim-1.json"), JSON.stringify({ schemaVersion: pending.schemaVersion, sequence: 1, sha256: hash(JSON.stringify(pending)), receipt: pending }), { flag: "wx" });
  await fs.writeFile(path.join(directory, "manifest.json"), JSON.stringify(f.receipt), { flag: "wx" });
  async function snapshot(dir: string): Promise<unknown[]> {
    const entries = await fs.readdir(dir, { withFileTypes: true }); entries.sort((a, b) => a.name.localeCompare(b.name));
    return await Promise.all(entries.map(async item => { const filename = path.join(dir, item.name), stat = await fs.stat(filename); return item.isDirectory()
      ? [item.name, stat.mtimeMs, await snapshot(filename)] : [item.name, stat.mtimeMs, hash(await fs.readFile(filename))]; }));
  }
  const diskBefore = await snapshot(root);
  const one = await service.readSourcePackage(session.id, "manuscript_draft", f.receipt.attemptId);
  assert.deepEqual(one, await service.readSourcePackage(session.id, "manuscript_draft", f.receipt.attemptId));
  assert.deepEqual(unzip(one.bytes).get(f.imageName), f.pixels); assert.equal(JSON.stringify(session), before); assert.deepEqual(await snapshot(root), diskBefore);
  await assert.rejects(service.readSourcePackage("v4-other", "manuscript_draft", f.receipt.attemptId), /not found/);
  await assert.rejects(service.readSourcePackage(session.id, "unknown", f.receipt.attemptId), /manuscript presentations only/);
  await assert.rejects(service.readSourcePackage(session.id, "manuscript_draft", "../outside"), /identity/);
  await fs.unlink(path.join(directory, f.imageName)); await assert.rejects(service.readSourcePackage(session.id, "manuscript_draft", f.receipt.attemptId), /unavailable/);
});

test("source-package GET precedes kind routes, forwards exact identity and rejects query paths", async () => {
  const calls: unknown[][] = [], result = await fixture().build();
  const presentation = { readSourcePackage: async (...args: unknown[]) => { calls.push(args); return result; } } as unknown as V4PresentationService;
  const router = createV4Router({} as V4Controller, { presentation });
  const routes = router.stack.filter(item => item.route), index = routes.findIndex(item => item.route.path.endsWith("/:attemptId/source-package"));
  assert.ok(index >= 0); assert.ok(index < routes.findIndex(item => item.route.path.endsWith("/:attemptId/:kind")));
  assert.deepEqual(Object.keys(routes[index].route.methods), ["get"]);
  const handler = routes[index].route.stack[0].handle as (req: Request, res: Response, next: NextFunction) => void;
  const params = { id: "v4-source-export-fixture", stageId: "manuscript_draft", attemptId: "attempt-00000000-0000-4000-8000-000000000061" };
  const headers: Record<string, string> = {};
  const invoke = (query: Record<string, string>) => new Promise<Buffer>((resolve, reject) => {
    const response = { setHeader: (name: string, value: string) => { headers[name] = value; }, type: (value: string) => { headers["Content-Type"] = value; return response; }, send: resolve };
    handler({ params, query } as unknown as Request, response as unknown as Response, reject);
  });
  assert.deepEqual(await invoke({}), result.bytes); assert.deepEqual(calls, [[params.id, params.stageId, params.attemptId]]);
  assert.equal(headers["Cache-Control"], "no-store"); assert.equal(headers["Content-Type"], "application/zip"); assert.equal(headers["X-Content-Type-Options"], "nosniff");
  assert.equal(headers["Content-Disposition"], `attachment; filename="${result.fileName}"`); assert.equal(headers["X-Source-Package-SHA256"], result.sha256);
  for (const query of [{ path: "C:/secret" }, { url: "https://example.com" }, { compile: "true" }]) await assert.rejects(invoke(query), /not supplied/);
  assert.equal(calls.length, 1);
});

test("explicit source downloader validates server ZIP bindings and exclusively saves one passive GET", async t => {
  const f = fixture(), archive = await f.build(), root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-source-cli-"));
  t.after(async () => { assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-source-cli-/); await fs.rm(root, { recursive: true, force: true }); });
  const args = [`--session=${f.receipt.sessionId}`, `--attempt=${f.receipt.attemptId}`, `--output=${path.join(root, "saved.zip")}`];
  const options = parseSourceExportArguments(args), calls: Array<{ url: string; method: string; redirect: string }> = [];
  const fetchImpl = async (url: string, init: { method: string; redirect: string }) => { calls.push({ url, method: init.method, redirect: init.redirect });
    return new Response(new Uint8Array(archive.bytes), { status: 200, headers: { "Content-Type": "application/zip", "Content-Length": String(archive.bytes.length), "X-Source-Package-SHA256": archive.sha256 } }); };
  const result = await exportSourcePackage(options, { fetchImpl });
  assert.equal(result.compilationPerformed, false); assert.equal(result.sha256, archive.sha256); assert.deepEqual(await fs.readFile(options.output), archive.bytes);
  assert.deepEqual(calls, [{ url: `http://127.0.0.1:5174/api/v4/sessions/${f.receipt.sessionId}/presentations/manuscript_draft/${f.receipt.attemptId}/source-package`, method: "GET", redirect: "error" }]);
  await assert.rejects(exportSourcePackage(options, { fetchImpl }), /already exists/); assert.equal(calls.length, 1);
  assert.deepEqual(await fs.readdir(root), ["saved.zip"]);
  const badIdentity = { ...options, attemptId: "attempt-00000000-0000-4000-8000-000000000099" };
  assert.throws(() => validateSourceArchive(archive.bytes, badIdentity, archive.sha256), /requested saved presentation/);
  const damaged = Buffer.from(archive.bytes); damaged[0] ^= 1; assert.throws(() => validateSourceArchive(damaged, options, archive.sha256), /SHA-256/);
});

test("source downloader rejects implicit selection, remote URLs, malformed archives and non-ZIP responses without an output", async t => {
  const f = fixture(), archive = await f.build(), root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-source-cli-invalid-"));
  t.after(async () => { assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-source-cli-invalid-/); await fs.rm(root, { recursive: true, force: true }); });
  const args = [`--session=${f.receipt.sessionId}`, `--attempt=${f.receipt.attemptId}`, `--output=${path.join(root, "invalid.zip")}`], options = parseSourceExportArguments(args);
  for (const bad of [args.slice(1), args.filter(arg => !arg.startsWith("--attempt=")), [...args, "--latest=true"], [...args, "--base-url=https://example.com"], [...args, "--base-url=http://localhost:5174/?path=C:/private"], [...args, "--session=v4-another"]])
    assert.throws(() => parseSourceExportArguments(bad));
  for (const response of [
    new Response("not a zip", { status: 200, headers: { "content-type": "text/html" } }),
    new Response("missing", { status: 404 }),
    new Response(new Uint8Array(archive.bytes), { status: 200, headers: { "content-type": "application/zip", "x-source-package-sha256": "a".repeat(64) } }),
    new Response(new Uint8Array(archive.bytes), { status: 200, headers: { "content-type": "application/zip", "x-source-package-sha256": archive.sha256, "content-length": String(archive.bytes.length + 1) } }),
  ]) await assert.rejects(exportSourcePackage(options, { fetchImpl: async () => response }));
  const unsafe = Buffer.from(archive.bytes), localNameLength = unsafe.readUInt16LE(26);
  unsafe.fill(46, 30, 30 + localNameLength); assert.throws(() => validateSourceArchive(unsafe, options, hash(unsafe)), /unsafe/);
  const wrongCrc = Buffer.from(archive.bytes); wrongCrc[14] ^= 1;
  assert.throws(() => validateSourceArchive(wrongCrc, options, hash(wrongCrc)), /checksum/);
  assert.deepEqual(await fs.readdir(root), []);
});
