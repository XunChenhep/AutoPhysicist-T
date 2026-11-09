import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import {
  decodeArxivSourceTextFiles,
  formatArxivSourceTextRepresentation,
} from "../src/services/arxivSourceText.js";
import {
  fetchArxivPublicDataSourceExcerpt,
  persistExternalDataTextRepresentation,
  type PublicDataSourceExcerptNeed,
} from "../src/services/orchestrator.js";
import type { ResearchDataAutoAcquisitionSource } from "../src/types.js";

const sha256 = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex");

function tar(entries: Array<{ name: string; content: string | Buffer; type?: string; prefix?: string }>): Buffer {
  return Buffer.concat([
    ...entries.flatMap((entry) => {
      const bytes = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content);
      const header = Buffer.alloc(512);
      header.write(entry.name, 0, 100);
      header.write(bytes.length.toString(8).padStart(11, "0") + "\0", 124, 12);
      header.fill(32, 148, 156);
      header.write(entry.type ?? "0", 156, 1);
      header.write("ustar\0", 257, 6);
      if (entry.prefix) header.write(entry.prefix, 345, 155);
      const checksum = header.reduce((sum, byte) => sum + byte, 0);
      header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148, 8);
      return [header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512)];
    }),
    Buffer.alloc(1024),
  ]);
}

const body = "\\documentclass{article}\r\n\\input{table_chi2_extrap_rev2.text}\r\n\\input{nested/rows.dat}\r\n";
const table = "\\begin{tabular}{rr}\r\n" +
  Array.from({ length: 900 }, (_, index) => `${index} & ${(index + 0.25).toFixed(2)} \\\\`).join("\r\n") +
  "\r\n\\end{tabular}\r\n";
const entries = [
  { name: "HRG_fluctuations_rev2.tex", content: body },
  { name: "table_chi2_extrap_rev2.text", content: table },
  { name: "nested/rows.dat", content: "T value\n120 0.345\n" },
  { name: "more.csv", content: "x,y\n1,2\n" },
  { name: "more.tsv", content: "x\ty\n3\t4\n" },
  { name: "more.tbl", content: "5 6\n" },
  { name: "more.source", content: "\\input{nested/rows.dat}\n" },
];

async function cleanup(directory: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 0 });
      return;
    } catch (error) {
      if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      if (attempt === 2) {
        process.emitWarning(`Retained locked isolated test directory: ${directory}`);
      } else {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  }
}

test("TeX input .text and all numerical text formats survive complete, byte-exact decoding", () => {
  const bytes = gzipSync(tar(entries));
  const before = Buffer.from(bytes);
  const result = decodeArxivSourceTextFiles(bytes);
  assert.equal(result.diagnostics.status, "extracted");
  assert.equal(result.diagnostics.format, "tar");
  assert.deepEqual(result.files, entries);
  assert.deepEqual(bytes, before);
  assert.equal(result.diagnostics.rawSha256, sha256(bytes));
  assert.deepEqual(result.diagnostics.members.map((member) => member.sha256), entries.map((entry) => sha256(entry.content)));
  const formatted = formatArxivSourceTextRepresentation(result);
  for (const entry of entries) {
    assert.ok(formatted.includes(`[[AP_EXTERNAL_SOURCE_FILE_BEGIN path=${JSON.stringify(entry.name)}]]\n${entry.content}\n[[AP_EXTERNAL_SOURCE_FILE_END`));
  }
  assert.ok(formatted.includes("899 & 899.25"), "late table rows are not first-N truncated");
});

test("extensions never grant binary or invalid UTF-8 members a text interpretation", () => {
  const result = decodeArxivSourceTextFiles(tar([
    { name: "main.tex", content: body },
    { name: "binary.dat", content: Buffer.from([0, 1, 2, 3]) },
    { name: "binary.text", content: Buffer.from([0x80, 0xfe, 0xff]) },
    { name: "unknown.bin", content: "this extension requires an explicit reader" },
  ]));
  assert.deepEqual(result.files, [{ name: "main.tex", content: body }]);
  assert.equal(result.diagnostics.status, "partial");
  assert.deepEqual(result.diagnostics.members.slice(1).map((member) => member.reason), [
    "binary_or_unsupported_control_bytes", "invalid_utf8_requires_explicit_reader",
    "unsupported_member_extension_requires_explicit_reader",
  ]);
  assert.equal((formatArxivSourceTextRepresentation(result).match(/AP_EXTERNAL_SOURCE_FILE_BEGIN/g) ?? []).length, 1);
});

test("binary-only archives never fall back to decoding tar headers as a source file", () => {
  const result = decodeArxivSourceTextFiles(tar([{ name: "data.npz", content: Buffer.from([80, 75, 0, 0]) }]));
  assert.equal(result.diagnostics.format, "tar");
  assert.equal(result.diagnostics.status, "unavailable");
  assert.deepEqual(result.files, []);
  assert.doesNotMatch(formatArxivSourceTextRepresentation(result), /AP_EXTERNAL_SOURCE_FILE_BEGIN/);
  assert.match(formatArxivSourceTextRepresentation(result), /unsupported_member_extension_requires_explicit_reader/);
});

test("path traversal, absolute paths and links are inventoried but never followed or decoded", () => {
  const result = decodeArxivSourceTextFiles(tar([
    { name: "../private.text", content: "1 2" },
    { name: "/private.text", content: "3 4" },
    { name: "C:/private.text", content: "5 6" },
    { name: "link.text", content: "main.tex", type: "2" },
    { name: "table.text", content: table, prefix: "nested" },
  ]));
  assert.deepEqual(result.files, [{ name: "nested/table.text", content: table }]);
  assert.ok(result.diagnostics.members.slice(0, 4).every((member) => member.status === "not_decoded"));
});

test("GNU and PAX member paths preserve nested numeric text without writing archive paths", () => {
  const longName = "nested/" + "table-".repeat(20) + ".text";
  const paxPath = "tables/pax-data.dat";
  const result = decodeArxivSourceTextFiles(tar([
    { name: "././@LongLink", content: longName + "\0", type: "L" },
    { name: "short.text", content: table },
    { name: "PaxHeader", content: `31 path=${paxPath}\n`, type: "x" },
    { name: "short.dat", content: "1 2\n" },
  ]));
  assert.deepEqual(result.files.map((file) => file.name), [longName, paxPath]);
  assert.deepEqual(result.diagnostics.members.map((member) => member.status), [
    "archive_metadata", "decoded", "archive_metadata", "decoded",
  ]);
});

test("truncated or corrupt archive members are explicit failures, never partly accepted text", () => {
  const truncated = tar([{ name: "table.text", content: table }]).subarray(0, 600);
  const result = decodeArxivSourceTextFiles(truncated);
  assert.deepEqual(result.files, []);
  assert.equal(result.diagnostics.status, "unavailable");
  assert.match(result.diagnostics.issues[0], /invalid_or_incomplete_tar_member/);
  const corrupt = tar([{ name: "main.tex", content: body }]);
  corrupt[148] = 57;
  assert.deepEqual(decodeArxivSourceTextFiles(corrupt).files, []);
});

test("decompression overflow and invalid gzip preserve an explicit raw-bound failure", () => {
  const bytes = gzipSync(Buffer.from("a".repeat(1024)));
  for (const result of [
    decodeArxivSourceTextFiles(bytes, { maxDecodedBytes: 128 }),
    decodeArxivSourceTextFiles(Buffer.from([0x1f, 0x8b, 0, 0])),
  ]) {
    assert.deepEqual(result.files, []);
    assert.equal(result.diagnostics.status, "unavailable");
    assert.match(result.diagnostics.issues[0], /source_decode_failed/);
    assert.match(result.diagnostics.rawSha256, /^[a-f0-9]{64}$/);
  }
});

test("plain or gzip single text preserves BOM and CRLF while plain binary is not text", () => {
  const content = "\uFEFF" + body;
  for (const bytes of [Buffer.from(content), gzipSync(Buffer.from(content))]) {
    assert.deepEqual(decodeArxivSourceTextFiles(bytes).files, [{ name: "source", content }]);
  }
  assert.deepEqual(decodeArxivSourceTextFiles(Buffer.from([0, 1, 2])).files, []);
});

test("formal raw-to-text persistence includes every table and exact original byte hashes", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ap-source-representation-"));
  try {
    const bytes = gzipSync(tar(entries));
    const source = { sourceType: "arxiv" } as ResearchDataAutoAcquisitionSource;
    const result = await persistExternalDataTextRepresentation({
      rawDirectory: directory, stem: "D2", source, bytes,
      resolvedUrl: "https://export.arxiv.org/e-print/9000.12345", contentType: "application/gzip",
    });
    assert.ok(result);
    const representation = await fs.readFile(result.path, "utf8");
    assert.equal(result.sha256, sha256(representation));
    assert.equal(representation, formatArxivSourceTextRepresentation(decodeArxivSourceTextFiles(bytes)));
    assert.ok(representation.includes(table));
    assert.ok(representation.includes(sha256(Buffer.from(table))));
  } finally { await cleanup(directory); }
});

test("formal unavailable extraction records diagnostics without inventing text source blocks", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ap-source-unavailable-"));
  try {
    const result = await persistExternalDataTextRepresentation({
      rawDirectory: directory, stem: "D2", source: { sourceType: "arxiv" } as ResearchDataAutoAcquisitionSource,
      bytes: tar([{ name: "data.dat", content: Buffer.from([0, 1, 2]) }]),
      resolvedUrl: "https://export.arxiv.org/e-print/9000.12345", contentType: "application/gzip",
    });
    assert.ok(result);
    const representation = await fs.readFile(result.path, "utf8");
    assert.match(representation, /"status": "unavailable"/);
    assert.doesNotMatch(representation, /AP_EXTERNAL_SOURCE_FILE_BEGIN/);
  } finally { await cleanup(directory); }
});

test("discovery uses the same decoder and persists all input table members without network", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ap-source-discovery-"));
  const bytes = gzipSync(tar(entries));
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request) => {
    urls.push(String(url));
    if (String(url).includes("e-print")) return new Response(bytes);
    return new Response("<feed><entry><id>https://arxiv.org/abs/2509.54321</id><title>Fixture</title><summary>Metadata only</summary></entry></feed>");
  });
  try {
    const need = {
      input: { id: "D2", label: "printed table", purpose: "printed table", expectedFields: [], sourceCandidates: [], extractionRoute: "read table", validationCheck: "inspect" },
      candidate: { dataNeedId: "D2", dataNeedLabel: "printed table", title: "Fixture", url: "https://arxiv.org/abs/2509.54321", source: "arXiv direct identifier", note: "" },
    } as PublicDataSourceExcerptNeed;
    const result = await fetchArxivPublicDataSourceExcerpt([need], { sourceTextDirectory: directory });
    assert.equal(urls.length, 2);
    assert.equal(result.sourceExtraction?.rawSha256, sha256(bytes));
    assert.equal(result.fullTextFiles?.length, entries.length);
    for (const entry of entries) {
      const saved = result.fullTextFiles?.find((file) => file.name === entry.name);
      assert.ok(saved, entry.name);
      assert.equal(await fs.readFile(saved.path, "utf8"), entry.content);
      assert.equal(saved.sha256, sha256(entry.content));
      assert.ok(path.resolve(saved.path).startsWith(path.resolve(directory) + path.sep));
    }
  } finally { await cleanup(directory); }
});
