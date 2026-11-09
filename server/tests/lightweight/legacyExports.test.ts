// Synthetic, local GET-only route qualification. No author, compiler or old data root runs.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { createLightweightLegacyExportRouter, mountLightweightLegacyExports, type LegacyExportProjectors } from "../../src/lightweightLegacyExports.js";
import { LegacyTaskReader, legacyCanonical, legacySha256 } from "../../src/lightweight/legacy/taskReader.js";
import { V4PresentationService, V4_PRESENTATION_RENDERER_VERSION } from "../../src/v4/presentation.js";
import type { V4Session } from "../../src/v4/types.js";
import { projectFinalDelivery } from "../../src/v4/workspaceViews.js";
import { tempDirectory } from "./helpers/taskFixture.js";

async function fixture(t: TestContext) {
  const root = await tempDirectory(t), id = "v4-00000000-0000-4000-8000-000000000014", stageId = "source_formula_ledger";
  const content = { report: "Synthetic stored body; not a research result." }, artifactId = `${stageId}:${stageId}`;
  const sourceBytes = Buffer.from("Synthetic original source bytes\n"), sha = legacySha256(legacyCanonical(content));
  const session = { schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id, revision: 0,
    status: "terminal", stageId, terminal: { kind: "technical_stop", reason: "Stored synthetic stop", reportText: "Stored control report" },
    stages: { [stageId]: { status: "accepted", requests: 1, acceptedArtifactIds: [artifactId] } }, totalRequests: 1,
    artifacts: [{ id: "source_seed", author: "user_seed", stageId: "source_seed", kind: "source_seed", sha256: "b".repeat(64),
      content: { schemaVersion: "historical-source-version", limits: { historical: true }, files: [{ mediaType: "text/plain", contentBase64: sourceBytes.toString("base64"), rawBytes: sourceBytes.length, rawSha256: legacySha256(sourceBytes) }] } },
    { id: artifactId, author: "externally_supplied", stageId, kind: stageId, sha256: sha, content }],
    activeAttemptId: "historical-waiting", attempts: [{ id: "historical-waiting", stageId, status: "waiting_manual", inputFingerprint: "saved-fingerprint", deadlineAt: 9,
      preparedInput: { protocolId: "saved-old-protocol", promptSha256: "c".repeat(64), user: "Saved complete request" } }],
    manualProvider: { modelId: "synthetic-old-model", contextTokens: 1000, maxOutputTokens: 100, safetyTokens: 10 }, deadlineAt: 10 };
  const wire = Buffer.from(JSON.stringify({ schemaVersion: "autophysicist-v4-session-revision-v1", sessionId: id, revision: 0,
    previousSha256: null, payloadSha256: legacySha256(JSON.stringify(session)), session }));
  const sessionFile = path.join(root, "sessions", id, "revision-0.json"); await fs.mkdir(path.dirname(sessionFile), { recursive: true }); await fs.writeFile(sessionFile, wire);
  const attemptId = "attempt-00000000-0000-4000-8000-000000000014", rendererVersion = V4_PRESENTATION_RENDERER_VERSION;
  const directory = path.join(root, "presentations", id, stageId, sha, rendererVersion, attemptId);
  const fileBytes = { json: Buffer.from(JSON.stringify(session.artifacts[1])), tex: Buffer.from("Saved synthetic TeX"), text: Buffer.from("Saved synthetic text"), pdf: Buffer.from("%PDF-synthetic-saved-bytes"), log: Buffer.from("Saved synthetic compiler receipt") };
  const names = { json: "accepted.json", tex: "report.tex", text: "report.txt", pdf: "report.pdf", log: "compile.log" };
  const files = Object.fromEntries(Object.entries(fileBytes).map(([kind, bytes]) => [kind, { name: names[kind as keyof typeof names], byteLength: bytes.length, sha256: legacySha256(bytes) }]));
  const pending = { schemaVersion: "autophysicist-v4-presentation-v1", sessionId: id, stageId, artifactId, authoritySha256: sha,
    rendererVersion, attemptId, attemptNumber: 1, requestIdSha256: "d".repeat(64), payloadSha256: "e".repeat(64),
    status: "pending", startedAt: 1, deadlineAt: 120001, ownerPid: 1, ownerId: "00000000-0000-4000-8000-000000000014",
    warnings: ["Original stored warning; missing figures are never reconstructed."], files: { json: files.json, tex: files.tex, text: files.text }, simulation: true, scientificAuthorityChanged: false };
  await fs.mkdir(directory, { recursive: true });
  for (const [kind, bytes] of Object.entries(fileBytes)) await fs.writeFile(path.join(directory, names[kind as keyof typeof names]), bytes);
  await fs.writeFile(path.join(directory, "manifest.json"), JSON.stringify({ ...pending, status: "succeeded", completedAt: 2, files }));
  const claims = path.join(root, "presentations", id, "claims"); await fs.mkdir(claims); await fs.writeFile(path.join(claims, "claim-1.json"), JSON.stringify({ schemaVersion: pending.schemaVersion, sequence: 1, sha256: legacySha256(JSON.stringify(pending)), receipt: pending }));
  let compilerCalls = 0;
  const projectors: LegacyExportProjectors = { presentation: ({ rootPath, readSession }) => new V4PresentationService({ rootPath,
    readSession: async id => await readSession(id) as unknown as V4Session | null,
    readAuthors: async () => { throw new Error("Historical export must not read or invent current author metadata"); },
    compiler: async () => { compilerCalls++; throw new Error("Historical export must not compile"); } }),
    finalDelivery: value => projectFinalDelivery(value as unknown as V4Session) };
  const reader = new LegacyTaskReader([{ key: "copy", path: root }]);
  return { root, id, stageId, artifactId, sessionFile, wire, session, sourceBytes, directory, attemptId, fileBytes, projectors, reader, compilerCalls: () => compilerCalls,
    prefix: `/api/v4/lightweight/legacy/copy/tasks/${id}/revisions/0/exports`, query: `?wireSha256=${legacySha256(wire)}` };
}
async function serve(t: TestContext, reader: LegacyTaskReader, projectors: LegacyExportProjectors) {
  const app = express(); app.use("/api/v4/lightweight/legacy", createLightweightLegacyExportRouter(reader, projectors));
  app.use((error: Error, _request: express.Request, response: express.Response, next: express.NextFunction) => { void next; response.status(500).json({ error: error.message }); });
  const server = app.listen(0, "127.0.0.1"); await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address(); assert.ok(address && typeof address === "object"); return `http://127.0.0.1:${address.port}`;
}

test("actual existing presentation reader exports saved JSON/TEX/TXT/PDF/location, preserving receipt and source with no current metadata or compile", async t => {
  const f = await fixture(t), base = await serve(t, f.reader, f.projectors), before = await fs.stat(f.sessionFile);
  const list = await fetch(`${base}${f.prefix}/presentations/${f.stageId}${f.query}`); assert.equal(list.status, 200);
  const records = await list.json(); assert.equal(records.length, 1); assert.equal(records[0].status, "succeeded"); assert.equal(records[0].isCurrentRecipe, false);
  assert.deepEqual(records[0].warnings, ["Original stored warning; missing figures are never reconstructed."]);
  for (const kind of ["json", "tex", "text", "pdf", "log"] as const) {
    const url = `${base}${f.prefix}/presentations/${f.stageId}/${f.attemptId}/${kind}`;
    const response = await fetch(`${url}${f.query}`); assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), f.fileBytes[kind]);
    assert.equal(response.headers.get("x-historical-source-wire-sha256"), legacySha256(f.wire));
    const location = await fetch(`${url}/location${f.query}`).then(r => r.json());
    assert.equal(location.sessionId, f.id); assert.equal(location.artifactId, f.artifactId); assert.equal(location.attemptId, f.attemptId);
    assert.equal(location.sha256, legacySha256(f.fileBytes[kind])); assert.equal(location.absolutePath, path.join(f.directory, { json: "accepted.json", tex: "report.tex", text: "report.txt", pdf: "report.pdf", log: "compile.log" }[kind]));
  }
  assert.equal(f.compilerCalls(), 0); assert.deepEqual(await fs.readFile(f.sessionFile), f.wire); assert.equal((await fs.stat(f.sessionFile)).mtimeMs, before.mtimeMs);
});
test("raw historical artifact and original source bytes do not acquire a current scientific/source-package schema gate", async t => {
  const f = await fixture(t), base = await serve(t, f.reader, f.projectors);
  const artifact = await fetch(`${base}${f.prefix}/artifacts/${encodeURIComponent(f.artifactId)}${f.query}`).then(r => r.json()); assert.deepEqual(artifact, f.session.artifacts[1]);
  const source = await fetch(`${base}${f.prefix}/source-files/0${f.query}`); assert.equal(source.status, 200); assert.deepEqual(Buffer.from(await source.arrayBuffer()), f.sourceBytes);
  assert.equal(f.compilerCalls(), 0); assert.deepEqual(await fs.readFile(f.sessionFile), f.wire);
});
test("saved waiting request and control/final delivery export only existing values; no reserved request or provider declaration is regenerated", async t => {
  const f = await fixture(t), base = await serve(t, f.reader, f.projectors);
  const request = await fetch(`${base}${f.prefix}/manual-request${f.query}`).then(r => r.json()); assert.equal(request.schemaVersion, "v4-manual-request-export-v1");
  assert.deepEqual(request.preparedInput, f.session.attempts[0].preparedInput); assert.deepEqual(request.manualProvider, f.session.manualProvider);
  assert.equal(await fetch(`${base}${f.prefix}/report${f.query}`).then(r => r.text()), "Stored control report");
  const delivery = await fetch(`${base}${f.prefix}/final-delivery${f.query}`).then(r => r.json()); assert.equal(delivery.sessionId, f.id); assert.equal(delivery.publicationReady, false);
  assert.match(await fetch(`${base}${f.prefix}/final-delivery.txt${f.query}`).then(r => r.text()), /Stored control report/);
  assert.equal((await fetch(`${base}${f.prefix}/scientific-report${f.query}`)).status, 409);
  assert.equal(f.compilerCalls(), 0); assert.deepEqual(await fs.readFile(f.sessionFile), f.wire);
});
for (const [name, change, status] of [
  ["missing pin", (prefix: string) => prefix, 400],
  ["changed pin", (prefix: string) => `${prefix}?wireSha256=${"f".repeat(64)}`, 409],
  ["supplied path", (prefix: string, query: string) => `${prefix}${query}&path=C:/foreign`, 400],
  ["unregistered root", (prefix: string, query: string) => `${prefix.replace("/copy/", "/foreign/")}${query}`, 404],
  ["missing revision", (prefix: string, query: string) => `${prefix.replace("/revisions/0/", "/revisions/1/")}${query}`, 404],
] as const) test(`explicit historical export refuses ${name} without a guessed source or compile`, async t => {
  const f = await fixture(t), base = await serve(t, f.reader, f.projectors); assert.equal((await fetch(`${base}${change(`${f.prefix}/artifacts/${encodeURIComponent(f.artifactId)}`, f.query)}`)).status, status);
  assert.equal(f.compilerCalls(), 0); assert.deepEqual(await fs.readFile(f.sessionFile), f.wire);
});
test("explicit root remains explicit with duplicate IDs; no root enumeration or normal I/O catch is introduced", async t => {
  const f = await fixture(t), other = await fixture(t); await fs.writeFile(other.sessionFile, "broken second root");
  const reader = new LegacyTaskReader([{ key: "copy", path: f.root }, { key: "other", path: other.root }]);
  const base = await serve(t, reader, f.projectors); assert.equal((await fetch(`${base}${f.prefix}/artifacts/${encodeURIComponent(f.artifactId)}${f.query}`)).status, 200);
  assert.equal((await fetch(`${base}${f.prefix.replace("/copy/", "/other/")}/artifacts/${encodeURIComponent(f.artifactId)}${f.query}`)).status, 409);
  assert.deepEqual(await fs.readFile(other.sessionFile), Buffer.from("broken second root"));
});
test("actual storage I/O failure remains 500 and missing saved PDF is never generated", async t => {
  const f = await fixture(t), reader = new LegacyTaskReader([{ key: "copy", path: f.root }], { beforeRead: () => { throw Object.assign(new Error("Synthetic EIO, original failure"), { code: "EIO" }); } });
  const failed = await serve(t, reader, f.projectors), response = await fetch(`${failed}${f.prefix}/artifacts/${encodeURIComponent(f.artifactId)}${f.query}`);
  assert.equal(response.status, 500); assert.match((await response.json()).error, /Synthetic EIO/);
  await fs.unlink(path.join(f.directory, "report.pdf"));
  const base = await serve(t, f.reader, f.projectors), missing = await fetch(`${base}${f.prefix}/presentations/${f.stageId}/${f.attemptId}/pdf${f.query}`);
  assert.equal(missing.status, 500); assert.equal(f.compilerCalls(), 0); assert.deepEqual(await fs.readFile(f.sessionFile), f.wire);
  assert.equal((await fetch(`${base}${f.prefix}/presentations/${f.stageId}`, { method: "POST" })).status, 404);
});
test("source-package export calls only the saved exact read port and binds download/hash headers, never current metadata or rendering", async t => {
  const f = await fixture(t), bytes = Buffer.from("Synthetic exact saved-source ZIP receipt"), calls: unknown[][] = [];
  const projectors: LegacyExportProjectors = { ...f.projectors, presentation: () => ({
    read: async () => { throw new Error("No extra presentation read"); },
    readFile: async () => { throw new Error("No extra file read"); },
    readFileLocation: async () => { throw new Error("No extra location read"); },
    readSourcePackage: async (...args) => { calls.push(args); return { bytes, fileName: "saved-source.zip", contentType: "application/zip", sha256: legacySha256(bytes) }; },
    dispose() { calls.push(["dispose"]); },
  }) };
  const base = await serve(t, f.reader, projectors), response = await fetch(`${base}${f.prefix}/presentations/manuscript_draft/${f.attemptId}/source-package${f.query}`);
  assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  assert.equal(response.headers.get("x-source-package-sha256"), legacySha256(bytes)); assert.match(response.headers.get("content-disposition")!, /saved-source.zip/);
  assert.deepEqual(calls, [[f.id, "manuscript_draft", f.attemptId], ["dispose"]]); assert.deepEqual(await fs.readFile(f.sessionFile), f.wire);
});
test("a changed published PDF fails immutable verification without hiding I/O or replacing science", async t => {
  const f = await fixture(t); await fs.writeFile(path.join(f.directory, "report.pdf"), "Changed saved presentation bytes");
  const base = await serve(t, f.reader, f.projectors), response = await fetch(`${base}${f.prefix}/presentations/${f.stageId}/${f.attemptId}/pdf${f.query}`);
  assert.equal(response.status, 500); assert.match((await response.json()).error, /differ from the immutable manifest/);
  assert.equal(f.compilerCalls(), 0); assert.deepEqual(await fs.readFile(f.sessionFile), f.wire);
});
test("flag-off/no-reader mount performs no app, projector or storage operation", () => {
  const trap = new Proxy({}, { get: () => { throw new Error("Unexpected flag-off operation"); } });
  mountLightweightLegacyExports(trap as express.Express, null, trap as LegacyTaskReader, trap as LegacyExportProjectors);
  mountLightweightLegacyExports(trap as express.Express, {}, null, trap as LegacyExportProjectors);
});
