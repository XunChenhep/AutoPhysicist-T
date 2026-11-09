import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { acquireArxivSource, SOURCE_ARCHIVE_LIMITS } from "../src/v4/sourceAcquisition.js";
import { acquisitionHash, type AcquisitionDependencies } from "../src/v4/acquisitionHttp.js";
import { retrieveLiveFullText, validateStoredLiveFullTextResult } from "../src/v4/liveFullText.js";
import { decodeArxivSourceTextFiles } from "../src/services/arxivSourceText.js";

const tex = String.raw`\documentclass{article}\begin{document}Synthetic test only: \(x=y\).\end{document}`;
function tar(entries: { name: string; content: Buffer; type?: string }[]): Buffer {
  return Buffer.concat([...entries.flatMap(entry => {
    const header = Buffer.alloc(512), bytes = entry.content;
    header.write(entry.name, 0, 100); header.write(bytes.length.toString(8).padStart(11, "0") + "\0", 124, 12);
    header.fill(32, 148, 156); header.write(entry.type ?? "0", 156); header.write("ustar\0", 257);
    header.write(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ", 148, 8);
    return [header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512)];
  }), Buffer.alloc(1024)]);
}
const injected = (send: (url: string) => Promise<Response>): AcquisitionDependencies => ({ transport: { mode: "injected_test", send } });
const source = { name: "main.tex", content: Buffer.from(tex) };

test("compressed HTTP cap no longer falsely caps a safe expanded archive; no PDF request or byte loss", async () => {
  const raw = tar([source, { name: "figure.eps", content: Buffer.alloc(2200000, 65) }]), archive = gzipSync(raw);
  const cap = archive.length + 16, urls: string[] = [];
  assert(raw.length > cap);
  const result = await retrieveLiveFullText({ sourceScopeSha256: "a".repeat(64),
    queries: [{ id: "synthetic", provider: "arxiv", query: "2501.00001v1" }], limits: { maxResponseBytes: cap, maxTotalBytes: cap } },
  injected(async url => { urls.push(url); return new Response(archive); }));
  assert.deepEqual(urls, ["https://arxiv.org/src/2501.00001v1"]);
  assert.equal(result.evidenceRecords.length, 1);
  assert.equal(result.evidenceRecords[0].representation, "tex");
  assert.equal(result.evidenceRecords[0].sourcePackage.files[0].text, tex);
  const receipt = result.receipt.observations[0].acquisitionReceipt!;
  assert.equal(receipt.archive!.decodedByteSize, raw.length);
  assert.equal(receipt.http.limits.maxTotalBytes, cap);
  assert.equal(receipt.http.observations[0].rawResponse.contentBase64, archive.toString("base64"));
  assert.equal(receipt.archive!.members.length, 2);
  validateStoredLiveFullTextResult(result);
});

test("expanded archive bomb is still bounded and classified as budget, never unsafe science or success", async () => {
  const archive = gzipSync(Buffer.alloc(SOURCE_ARCHIVE_LIMITS.maxDecodedBytes + 1, 65));
  const result = await acquireArxivSource({ arxivId: "2501.00001v1", representation: "tex" }, injected(async () => new Response(archive)));
  assert.equal(result.sourcePackageInput, null);
  assert.match(result.acquisitionReceipt.issues.join(" "), /source_decode_budget_exceeded/);
  assert.doesNotMatch(result.acquisitionReceipt.issues.join(" "), /unsafe|linked/i);
  assert.equal(result.acquisitionReceipt.http.observations[0].rawResponse.sha256, acquisitionHash(archive));
});

test("explicit prefer_tex fallback preserves exact decoding failure instead of hiding it", async () => {
  const urls: string[] = [], broken = Buffer.from([31, 139, 0, 0]);
  const result = await acquireArxivSource({ arxivId: "2501.00001v1", representation: "prefer_tex" }, injected(async url => {
    urls.push(url); return new Response(url.includes("/src/") ? broken : Buffer.from("%PDF-1.7\nsynthetic"));
  }));
  assert.equal(urls.length, 2); assert.equal(result.acquisitionReceipt.representation, "pdf");
  assert.match(result.acquisitionReceipt.issues.join(" "), /source_decode_failed/);
  assert.doesNotMatch(result.acquisitionReceipt.issues.join(" "), /source_decode_budget_exceeded|unsafe/i);
  assert.equal(result.acquisitionReceipt.http.observations[0].rawResponse.contentBase64, broken.toString("base64"));
});

test("independent member, decoded-text and inventory guards reject partial TeX admission", async () => {
  const cases = [
    { entries: [source, ...Array.from({ length: SOURCE_ARCHIVE_LIMITS.maxMembers }, (_, i) => ({ name: `f${i}.eps`, content: Buffer.alloc(0) }))], reason: /archive_member_budget_exceeded/ },
    { entries: [{ ...source, content: Buffer.from(tex + "a".repeat(SOURCE_ARCHIVE_LIMITS.maxTextBytes)) }], reason: /source_text_budget_exceeded/ },
  ];
  for (const item of cases) {
    const archive = gzipSync(tar(item.entries));
    const result = await acquireArxivSource({ arxivId: "2501.00001v1", representation: "tex" }, injected(async () => new Response(archive)));
    assert.equal(result.sourcePackageInput, null); assert.match(result.acquisitionReceipt.issues.join(" "), item.reason);
    assert.equal(result.acquisitionReceipt.http.observations[0].rawResponse.contentBase64, archive.toString("base64"));
  }
  const inventory = decodeArxivSourceTextFiles(tar([source]), { maxInventoryBytes: 20 });
  assert.deepEqual(inventory.files, []); assert.match(inventory.diagnostics.issues.join(" "), /archive_inventory_budget_exceeded/);
});

test("path traversal, links and corrupt archives still cannot be admitted after budget separation", async () => {
  for (const extra of [{ name: "../escape.tex", content: Buffer.from(tex) }, { name: "linked.tex", content: Buffer.alloc(0), type: "2" }]) {
    const result = await acquireArxivSource({ arxivId: "2501.00001v1", representation: "tex" }, injected(async () => new Response(gzipSync(tar([source, extra])))));
    assert.equal(result.sourcePackageInput, null); assert.match(result.acquisitionReceipt.issues.join(" "), /unsafe|linked/);
  }
  const corrupted = tar([source]); corrupted[148] = 0;
  const result = await acquireArxivSource({ arxivId: "2501.00001v1", representation: "tex" }, injected(async () => new Response(corrupted)));
  assert.equal(result.sourcePackageInput, null); assert.match(result.acquisitionReceipt.issues.join(" "), /invalid_or_incomplete_tar_member/);
});

test("raw network overrun is still bounded independently of archive decoding", async () => {
  const result = await acquireArxivSource({ arxivId: "2501.00001v1", representation: "tex", limits: { maxResponseBytes: 4, maxTotalBytes: 4 } },
    injected(async () => new Response(tex)));
  assert.equal(result.sourcePackageInput, null);
  assert.equal(result.acquisitionReceipt.http.observations[0].rawResponse.complete, false);
  assert.equal(result.acquisitionReceipt.archive, null);
});
