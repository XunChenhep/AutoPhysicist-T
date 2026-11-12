import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import {
  persistApiSelectedExternalDataSources,
} from "../src/services/orchestrator.js";
import type {
  ResearchDataAutoAcquisitionSource,
  ResearchExternalDataFile,
} from "../src/types.js";

const sessionId = "rotation-session";
const sha256 = (value: Buffer | string): string => createHash("sha256").update(value).digest("hex");
const source = (id: string, url = `https://data.example/${id}.csv`): ResearchDataAutoAcquisitionSource => ({
  id: `source-${id}`,
  dataNeedId: id,
  title: `${id} exact input`,
  sourceType: "public_repository",
  inputKind: "numerical_data",
  status: "selected_for_download",
  url,
  numericalDataProfile: { payloadUrl: url },
  notes: "API selected this exact payload; numerical acceptance remains pending.",
} as ResearchDataAutoAcquisitionSource);

type FetchBytes = NonNullable<Parameters<typeof persistApiSelectedExternalDataSources>[4]>["fetchBytes"];
const downloader = (calls: string[], failure?: string): NonNullable<FetchBytes> => async (url) => {
  calls.push(url);
  if (url === failure) throw new Error("isolated download failure");
  return {
    bytes: Buffer.from(`T,value,error\n150,${url.length},0.2\n`),
    resolvedUrl: url,
    contentType: "text/csv",
    downloadDiagnostics: [],
  };
};
const filePath = (workspace: string, file: ResearchExternalDataFile): string => path.resolve(workspace, file.filePath!);

async function workspace(context: { after: (callback: () => Promise<void>) => void }): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-daa-persistence-"));
  context.after(async () => {
    const resolved = path.resolve(directory);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert.match(path.basename(resolved), /^autophysicist-daa-persistence-/);
    await fs.rm(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return directory;
}

test("a real second D3 rotation downloads only D3 and preserves five unchanged payload bindings and all history", async (context) => {
  const directory = await workspace(context);
  const sources = Array.from({ length: 6 }, (_, index) => source(`D${index + 1}`));
  const originalSources = JSON.stringify(sources);
  const calls: string[] = [];
  const first = await persistApiSelectedExternalDataSources(directory, sessionId, sources, undefined, { fetchBytes: downloader(calls) });
  assert.equal(calls.length, 6);
  const firstManifestBytes = await fs.readFile(first.manifestPath);
  const oldPaths = first.manifest.files.map((file) => filePath(directory, file));
  const oldBytes = await Promise.all(oldPaths.map((entry) => fs.readFile(entry)));
  const nextSources = sources.map((item) => item.dataNeedId === "D3" ? source("D3", "https://data.example/D3-independent-v2.csv") : item);
  const nextSourcesBytes = JSON.stringify(nextSources);
  calls.length = 0;
  const second = await persistApiSelectedExternalDataSources(directory, sessionId, nextSources, undefined, {
    previousManifest: JSON.parse(firstManifestBytes.toString("utf8")), fetchBytes: downloader(calls),
  });
  assert.deepEqual(calls, [nextSources[2].url]);
  assert.notEqual(first.manifestPath, second.manifestPath);
  assert.deepEqual(await fs.readFile(first.manifestPath), firstManifestBytes);
  assert.deepEqual(await Promise.all(oldPaths.map((entry) => fs.readFile(entry))), oldBytes);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(path.dirname(second.manifestPath), "previous_manifest.json"), "utf8")), JSON.parse(JSON.stringify(first.manifest)));
  for (const id of ["D1", "D2", "D4", "D5", "D6"]) {
    assert.deepEqual(second.manifest.files.find((file) => file.dataNeedId === id), JSON.parse(JSON.stringify(first.manifest.files.find((file) => file.dataNeedId === id))));
  }
  assert.notEqual(second.manifest.files[2].filePath, first.manifest.files[2].filePath);
  assert.equal(second.manifest.files[2].sourceUrl, nextSources[2].url);
  assert.equal(second.savedPaths.length, 6);
  assert.ok(!second.savedPaths.includes(oldPaths[2]));
  assert.equal(JSON.stringify(sources), originalSources);
  assert.equal(JSON.stringify(nextSources), nextSourcesBytes);
});

for (const defect of ["corrupt", "missing", "missing_checksum", "wrong_byte_size", "missing_byte_size"] as const) {
  test(`a ${defect} old payload cannot masquerade as a reusable saved file`, async (context) => {
    const directory = await workspace(context);
    const calls: string[] = [];
    const sources = [source("D1")];
    const first = await persistApiSelectedExternalDataSources(directory, sessionId, sources, undefined, { fetchBytes: downloader(calls) });
    const previous = structuredClone(first.manifest);
    const oldPath = filePath(directory, previous.files[0]);
    if (defect === "corrupt") await fs.writeFile(oldPath, "tampered bytes");
    if (defect === "missing") await fs.unlink(oldPath);
    if (defect === "missing_checksum") delete previous.files[0].sha256;
    if (defect === "wrong_byte_size") previous.files[0].byteSize = previous.files[0].byteSize! + 1;
    if (defect === "missing_byte_size") delete previous.files[0].byteSize;
    calls.length = 0;
    const second = await persistApiSelectedExternalDataSources(directory, sessionId, sources, undefined, {
      previousManifest: previous, fetchBytes: downloader(calls),
    });
    assert.deepEqual(calls, [sources[0].url]);
    assert.equal(second.manifest.files[0].status, "saved");
    assert.notEqual(second.manifest.files[0].filePath, previous.files[0].filePath);
    assert.equal(sha256(await fs.readFile(filePath(directory, second.manifest.files[0]))), second.manifest.files[0].sha256);
    if (defect === "corrupt") assert.equal(await fs.readFile(oldPath, "utf8"), "tampered bytes");
  });
}

test("a failed new D3 selection preserves old raw/manifest but never counts old D3 as current success", async (context) => {
  const directory = await workspace(context);
  const calls: string[] = [];
  const sources = [source("D1"), source("D3")];
  const first = await persistApiSelectedExternalDataSources(directory, sessionId, sources, undefined, { fetchBytes: downloader(calls) });
  const oldManifest = await fs.readFile(first.manifestPath);
  const oldD3 = first.manifest.files[1];
  const newD3 = source("D3", "https://data.example/unavailable-v2.csv");
  calls.length = 0;
  const second = await persistApiSelectedExternalDataSources(directory, sessionId, [sources[0], newD3], undefined, {
    previousManifest: first.manifest, fetchBytes: downloader(calls, newD3.url),
  });
  assert.deepEqual(calls, [newD3.url]);
  assert.deepEqual(await fs.readFile(first.manifestPath), oldManifest);
  assert.equal(sha256(await fs.readFile(filePath(directory, oldD3))), oldD3.sha256);
  assert.equal(second.manifest.files[0].status, "saved");
  assert.equal(second.manifest.files[1].status, "failed");
  assert.equal(second.manifest.files[1].sourceUrl, newD3.url);
  assert.equal(second.manifest.files[1].filePath, undefined);
  assert.deepEqual(second.savedPaths, [filePath(directory, first.manifest.files[0])]);
});

test("exact path/query case is preserved and changed locators are not deduplicated or reused", async (context) => {
  const directory = await workspace(context);
  const calls: string[] = [];
  const firstSource = source("D3", "https://data.example/Data.csv?version=A");
  const first = await persistApiSelectedExternalDataSources(directory, sessionId, [firstSource], undefined, { fetchBytes: downloader(calls) });
  calls.length = 0;
  const nextSources = [source("D3", "https://data.example/data.csv?version=A"), source("D4", "https://data.example/data.csv?version=a")];
  const second = await persistApiSelectedExternalDataSources(directory, sessionId, nextSources, undefined, {
    previousManifest: first.manifest, fetchBytes: downloader(calls),
  });
  assert.deepEqual(calls, nextSources.map((item) => item.url));
  assert.deepEqual(second.manifest.files.map((file) => file.sourceUrl), calls);
  assert.notEqual(second.manifest.files[0].filePath, second.manifest.files[1].filePath);
});

test("usable_for_extraction only reuses an existing same-D-ID checksum binding and never authorizes a download", async (context) => {
  const directory = await workspace(context);
  const calls: string[] = [];
  const selected = source("D1");
  const first = await persistApiSelectedExternalDataSources(directory, sessionId, [selected], undefined, { fetchBytes: downloader(calls) });
  calls.length = 0;
  const usable = { ...selected, status: "usable_for_extraction" as const };
  const second = await persistApiSelectedExternalDataSources(directory, sessionId, [usable], undefined, {
    previousManifest: first.manifest, fetchBytes: downloader(calls),
  });
  assert.deepEqual(calls, []);
  assert.equal(second.manifest.files[0].status, "saved");
  assert.equal(second.manifest.files[0].candidateStatus, "usable_for_extraction");
  assert.equal(second.manifest.files[0].filePath, first.manifest.files[0].filePath);
  const unbound = await persistApiSelectedExternalDataSources(directory, sessionId, [usable, { ...usable, dataNeedId: "D2" }], undefined, { fetchBytes: downloader(calls) });
  assert.deepEqual(calls, []);
  assert.ok(unbound.manifest.files.every((file) => file.status === "skipped" && !file.filePath));
  await fs.writeFile(filePath(directory, first.manifest.files[0]), "corrupt");
  const corrupt = await persistApiSelectedExternalDataSources(directory, sessionId, [usable], undefined, {
    previousManifest: first.manifest, fetchBytes: downloader(calls),
  });
  assert.deepEqual(calls, []);
  assert.equal(corrupt.manifest.files[0].status, "skipped");
});

test("newly selected same-URL records are fetched after a skipped attempt; current insufficient is not revived from history", async (context) => {
  const directory = await workspace(context);
  const calls: string[] = [];
  const selected = source("D1");
  const insufficient = { ...selected, status: "insufficient" as const };
  const first = await persistApiSelectedExternalDataSources(directory, sessionId, [insufficient], undefined, { fetchBytes: downloader(calls) });
  assert.equal(calls.length, 0);
  const second = await persistApiSelectedExternalDataSources(directory, sessionId, [selected], undefined, {
    previousManifest: first.manifest, fetchBytes: downloader(calls),
  });
  assert.deepEqual(calls, [selected.url]);
  calls.length = 0;
  const third = await persistApiSelectedExternalDataSources(directory, sessionId, [insufficient], undefined, {
    previousManifest: second.manifest, fetchBytes: downloader(calls),
  });
  assert.deepEqual(calls, []);
  assert.equal(third.manifest.files[0].status, "skipped");
  assert.equal(third.manifest.files[0].candidateStatus, "insufficient");
  assert.equal(third.manifest.files[0].filePath, undefined);
  assert.equal(await fs.readFile(filePath(directory, second.manifest.files[0]), "utf8"), `T,value,error\n150,${selected.url.length},0.2\n`);
});

test("prior bindings from another session or another D-ID cannot supply a reuse hit", async (context) => {
  const directory = await workspace(context);
  const calls: string[] = [];
  const selected = source("D1");
  const first = await persistApiSelectedExternalDataSources(directory, sessionId, [selected], undefined, { fetchBytes: downloader(calls) });
  calls.length = 0;
  const other = await persistApiSelectedExternalDataSources(directory, "other-session", [selected], undefined, {
    previousManifest: first.manifest, fetchBytes: downloader(calls),
  });
  assert.deepEqual(calls, [selected.url]);
  assert.notEqual(other.manifest.files[0].filePath, first.manifest.files[0].filePath);
  calls.length = 0;
  const forged = { ...first.manifest, id: "external-data-third-session" };
  await persistApiSelectedExternalDataSources(directory, "third-session", [selected], undefined, {
    previousManifest: forged, fetchBytes: downloader(calls),
  });
  assert.deepEqual(calls, [selected.url], "even a rewritten manifest id cannot authorize a foreign session path");
  calls.length = 0;
  await persistApiSelectedExternalDataSources(directory, sessionId, [{ ...selected, dataNeedId: "D2" }], undefined, {
    previousManifest: first.manifest, fetchBytes: downloader(calls),
  });
  assert.deepEqual(calls, [selected.url]);
});

test("legacy flat raw payload and its canonical manifest remain byte-identical after rotation", async (context) => {
  const directory = await workspace(context);
  const artifactDirectory = path.join(directory, "autophysicist-output", sessionId, "data-auto-acquisition");
  const rawDirectory = path.join(artifactDirectory, "raw_public_data");
  await fs.mkdir(rawDirectory, { recursive: true });
  const rawPath = path.join(rawDirectory, "legacy.csv");
  const bytes = Buffer.from("T,value,error\n150,0.2,0.1\n");
  await fs.writeFile(rawPath, bytes);
  const selected = source("D1");
  const prior = { id: `external-data-${sessionId}`, createdAt: "2026-01-01T00:00:00Z", files: [{
    dataNeedId: "D1", sourceTitle: selected.title, sourceUrl: selected.url, candidateStatus: selected.status,
    status: "saved" as const, filePath: rawPath, sha256: sha256(bytes), byteSize: bytes.byteLength,
  }] };
  const canonical = path.join(artifactDirectory, "raw_public_data_manifest.json");
  const manifestBytes = Buffer.from(`${JSON.stringify(prior)}\n`);
  await fs.writeFile(canonical, manifestBytes);
  const calls: string[] = [];
  const next = await persistApiSelectedExternalDataSources(directory, sessionId, [selected, source("D3")], undefined, {
    previousManifest: prior, fetchBytes: downloader(calls),
  });
  assert.deepEqual(calls, [source("D3").url]);
  assert.deepEqual(await fs.readFile(canonical), manifestBytes);
  assert.deepEqual(await fs.readFile(rawPath), bytes);
  assert.notEqual(next.manifestPath, canonical);
});

test("aborted rotation cannot replace the old manifest or remove old raw evidence", async (context) => {
  const directory = await workspace(context);
  const calls: string[] = [];
  const first = await persistApiSelectedExternalDataSources(directory, sessionId, [source("D1")], undefined, { fetchBytes: downloader(calls) });
  const before = await fs.readFile(first.manifestPath);
  const controller = new AbortController();
  await assert.rejects(persistApiSelectedExternalDataSources(directory, sessionId, [source("D3")], controller.signal, {
    previousManifest: first.manifest,
    fetchBytes: async () => { controller.abort(); controller.signal.throwIfAborted(); throw new Error("unreachable"); },
  }), { name: "AbortError" });
  assert.deepEqual(await fs.readFile(first.manifestPath), before);
  assert.equal(sha256(await fs.readFile(filePath(directory, first.manifest.files[0]))), first.manifest.files[0].sha256);
});

test("an intact raw source reuses its complete projection; a damaged projection regenerates without any download", async (context) => {
  const directory = await workspace(context);
  const selected = { ...source("D4", "https://arxiv.org/e-print/2312.09689v1"), sourceType: "arxiv" as const };
  const bytes = gzipSync(Buffer.from("\\documentclass{article}\n\\begin{document}\neq:mu and source text.\n\\end{document}\n"));
  let calls = 0;
  const fetchBytes: NonNullable<FetchBytes> = async (url) => {
    calls += 1;
    return { bytes, resolvedUrl: url, contentType: "application/x-eprint", downloadDiagnostics: [] };
  };
  const first = await persistApiSelectedExternalDataSources(directory, sessionId, [selected], undefined, { fetchBytes });
  const firstFile = first.manifest.files[0];
  assert.equal(firstFile.textRepresentationKind, "arxiv_source_bundle");
  assert.ok(firstFile.textRepresentationPath);
  const projectionPath = path.resolve(directory, firstFile.textRepresentationPath);
  const originalProjection = await fs.readFile(projectionPath);
  const second = await persistApiSelectedExternalDataSources(directory, sessionId, [selected], undefined, {
    previousManifest: first.manifest, fetchBytes,
  });
  assert.equal(calls, 1);
  assert.deepEqual(second.manifest.files, first.manifest.files);
  assert.deepEqual(second.savedPaths, [filePath(directory, firstFile), projectionPath]);
  await fs.writeFile(projectionPath, "corrupt projection");
  const third = await persistApiSelectedExternalDataSources(directory, sessionId, [selected], undefined, {
    previousManifest: second.manifest, fetchBytes,
  });
  assert.equal(calls, 1);
  assert.equal(third.manifest.files[0].filePath, firstFile.filePath);
  assert.notEqual(third.manifest.files[0].textRepresentationPath, firstFile.textRepresentationPath);
  assert.deepEqual(await fs.readFile(path.resolve(directory, third.manifest.files[0].textRepresentationPath!)), originalProjection);
  assert.equal(await fs.readFile(projectionPath, "utf8"), "corrupt projection");
  assert.equal(sha256(await fs.readFile(filePath(directory, firstFile))), firstFile.sha256);
});
