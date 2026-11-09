import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BoundedAcquisitionClient, acquisitionHash, isPublicAcquisitionAddress, type AcquisitionDependencies } from "../src/v4/acquisitionHttp.js";
import { parseAcquisitionArxivId, parseArxivAtom, parseInspireLiterature } from "../src/v4/acquisitionMetadata.js";
import { acquireArxivSource } from "../src/v4/sourceAcquisition.js";
import { buildAcquiredSourcePackage, buildSourcePackage, readSourcePackageSeed } from "../src/v4/sourcePackage.js";
import { assertTrustedLiveLiteratureResult, retrieveLiveLiterature } from "../src/v4/liveLiterature.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { stageContract } from "../src/v4/contract.js";
import type { V4ProviderRequest } from "../src/v4/types.js";
import { providedSourceTestResult } from "./helpers/v4ProvidedSourceFixture.js";

const scope = "a".repeat(64);
const tex = "\\documentclass{article}\r\n\\begin{document}\r\nExact $x^2$ text.\r\n\\end{document}\r\n";
const feed = (entries: string, total = entries ? 1 : 0) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>${total}</opensearch:totalResults>${entries}</feed>`;
const entry = (id = "2512.01836v3") => `<entry><id>http://arxiv.org/abs/${id}</id><title>A &amp; B</title><summary>Complete abstract &lt;x&gt;.</summary></entry>`;
const injected = (send: (url: string, init: RequestInit) => Promise<Response>): AcquisitionDependencies => ({ transport: { mode: "injected_test", send } });
function tar(entries: { name: string; content: string; type?: string }[]) {
  return Buffer.concat([...entries.flatMap(entry => {
    const bytes = Buffer.from(entry.content), header = Buffer.alloc(512);
    header.write(entry.name, 0, 100); header.write(bytes.length.toString(8).padStart(11, "0") + "\0", 124, 12);
    header.fill(32, 148, 156); header.write(entry.type ?? "0", 156); header.write("ustar\0", 257);
    header.write(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ", 148, 8);
    return [header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512)];
  }), Buffer.alloc(1024)]);
}

test("identifiers and private-address families are rejected before any dispatch", async () => {
  assert.equal(parseAcquisitionArxivId("https://arxiv.org/pdf/2512.01836v1.pdf").id, "2512.01836v1");
  assert.equal(parseAcquisitionArxivId("hep-th/9901001v2").baseId, "hep-th/9901001");
  for (const value of ["https://localhost/abs/2512.01836", "2512.01836/../../x", "https://arxiv.org:999/abs/2512.01836"]) assert.throws(() => parseAcquisitionArxivId(value));
  for (const address of ["127.0.0.1", "10.2.3.4", "172.16.1.2", "100.64.0.1", "169.254.1.2", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "2001:db8::1", "2001::1", "fe80::1", "fd00::1"]) assert.equal(isPublicAcquisitionAddress(address), false, address);
  assert.equal(isPublicAcquisitionAddress("8.8.8.8"), true);
  let dispatched = 0;
  const client = new BoundedAcquisitionClient({}, { ...injected(async () => { dispatched++; return new Response("unexpected"); }), resolveHost: async () => [{ address: "127.0.0.1", family: 4 }] });
  assert.equal((await client.get("https://arxiv.org/src/2512.01836v1")).status, "failed");
  assert.equal((await client.get("https://127.0.0.1/private")).status, "failed");
  assert.equal(dispatched, 0);
});

test("redirects cannot leave official HTTPS endpoints and every hop consumes budget", async () => {
  const bad = new BoundedAcquisitionClient({}, injected(async () => new Response("redirect body", { status: 302, headers: { location: "http://127.0.0.1/secret" } })));
  assert.equal((await bad.get("https://arxiv.org/src/2512.01836v1")).status, "failed");
  assert.equal(bad.snapshot().dispatchedRequests, 1);
  assert.equal(bad.snapshot().observations[0].rawResponse.complete, true);
  const limited = new BoundedAcquisitionClient({ maxRequests: 1 }, injected(async () => new Response("", { status: 302, headers: { location: "https://export.arxiv.org/src/2512.01836v1" } })));
  assert.match((await limited.get("https://arxiv.org/src/2512.01836v1")).error!, /request_budget/);
  assert.equal(limited.snapshot().dispatchedRequests, 1);
});

test("stream byte caps retain explicitly incomplete prefixes and share total accounting", async () => {
  const client = new BoundedAcquisitionClient({ maxResponseBytes: 4, maxTotalBytes: 5 }, injected(async () => new Response(new Uint8Array([1, 2, 3, 4, 5, 6]))));
  const first = await client.get("https://arxiv.org/src/2512.01836v1");
  assert.equal(first.rawResponse.byteLength, 4); assert.equal(first.observedBytes, 6); assert.equal(first.rawResponse.complete, false);
  assert.match((await client.get("https://arxiv.org/src/2512.01836v1")).error!, /byte_budget/);
  assert.equal(client.snapshot().dispatchedRequests, 1);
});

test("ignored transport abort and stalled streams remain wall-time bounded", async () => {
  const start = performance.now();
  const client = new BoundedAcquisitionClient({ requestMs: 20, totalMs: 60 }, injected(async () => new Promise<Response>(() => undefined)));
  assert.equal((await client.get("https://arxiv.org/src/2512.01836v1")).status, "failed");
  assert.ok(performance.now() - start < 1000);
  const stalled = new BoundedAcquisitionClient({ requestMs: 20 }, injected(async () => new Response(new ReadableStream({ start() {} }))));
  assert.equal((await stalled.get("https://arxiv.org/src/2512.01836v1")).rawResponse.complete, false);
});

test("Atom/INSPIRE distinguish complete zero hits from malformed and invalid records", () => {
  assert.equal(parseArxivAtom(feed("")).rawHitCount, 0);
  assert.equal(parseArxivAtom(feed(entry())).hits[0].abstract, "Complete abstract <x>.");
  assert.throws(() => parseArxivAtom(feed(entry()).slice(0, -5)));
  assert.throws(() => parseArxivAtom("<!DOCTYPE feed [<!ENTITY x SYSTEM 'file:///secret'>]>" + feed("")));
  assert.throws(() => parseArxivAtom('<bad:feed xmlns:bad="https://evil.invalid" xmlns:atom="http://www.w3.org/2005/Atom"><totalResults>0</totalResults></bad:feed>'));
  const partial = parseArxivAtom(feed(entry("not-an-id")));
  assert.deepEqual(partial.invalidHitIndexes, [0]); assert.equal(partial.rawHitCount, 1); assert.equal(partial.hits.length, 0);
  assert.throws(() => parseInspireLiterature('{"error":"rate limited"}'));
  assert.equal(parseInspireLiterature('{"hits":{"total":0,"hits":[]}}').rawHitCount, 0);
});

test("version-pinned TeX acquisition preserves exact bytes and cannot forge internal admission", async () => {
  const urls: string[] = [];
  const acquired = await acquireArxivSource({ arxivId: "2512.01836", representation: "tex" }, injected(async url => { urls.push(url); return new Response(url.includes("api/query") ? feed(entry()) : tex); }));
  assert.equal(acquired.acquisitionReceipt.resolvedId, "2512.01836v3");
  assert.match(urls[1], /2512\.01836v3$/); assert.equal(acquired.acquisitionReceipt.http.liveRetrievalPerformed, false);
  assert.ok(acquired.sourcePackageInput);
  const seed = await buildAcquiredSourcePackage(acquired.sourcePackageInput, acquired.acquisitionReceipt);
  assert.equal(seed.files[0].text, tex); assert.equal(seed.files[0].rawSha256, acquisitionHash(tex));
  assert.equal(seed.files[0].provenance.origin, "injected_test_acquisition"); assert.deepEqual(readSourcePackageSeed(seed), seed);
  await assert.rejects(buildAcquiredSourcePackage(acquired.sourcePackageInput, structuredClone(acquired.acquisitionReceipt)), /fresh unmodified/);
  await assert.rejects(buildSourcePackage({ ...acquired.sourcePackageInput, acquisitionReceipt: acquired.acquisitionReceipt }), /unsupported fields/);
  const forged = structuredClone(seed); forged.acquisitionReceipt!.http.liveRetrievalPerformed = true;
  assert.throws(() => readSourcePackageSeed(forged), /accounting/);
});

test("archive tables/styles retain names and CRLF text; binary figures remain inventoried", async () => {
  const archive = gzipSync(tar([{ name: "./main.tex", content: tex }, { name: "tables/rows.dat", content: "1 2\r\n3 4\r\n" },
    { name: "references.bst", content: "ENTRY{}{}{}\n" }, { name: "figure.eps", content: "%!PS\n" }]));
  const acquired = await acquireArxivSource({ arxivId: "2512.01836v1", representation: "tex" }, injected(async () => new Response(archive)));
  assert.ok(acquired.sourcePackageInput);
  const seed = await buildAcquiredSourcePackage(acquired.sourcePackageInput, acquired.acquisitionReceipt);
  assert.deepEqual(seed.files.map(file => file.fileName), ["main.tex", "tables/rows.dat", "references.bst"]);
  assert.deepEqual(seed.files.map(file => file.role), ["source", "supporting", "supporting"]); // a .bst style carries no paper prose
  assert.equal(seed.files[1].text, "1 2\r\n3 4\r\n"); assert.equal(seed.acquisitionReceipt!.archive!.members.length, 4);
  assert.equal(seed.acquisitionReceipt!.http.observations[0].rawResponse.sha256, acquisitionHash(archive));
  assert.deepEqual(readSourcePackageSeed(seed), seed);
});

test("arXiv README/main/bibliography archive reaches Source Ledger with exact bytes, inventory-only metadata and no provider dispatch", async t => {
  // Reproduces the real three-member layout; contents remain explicitly synthetic test data.
  const readme = '{"description":"Synthetic archive metadata $not_a_source_formula$","process":{"compiler":"pdflatex"}}\r\n';
  const bibliography = '@article{test,title={Synthetic bibliography entry, not novelty evidence}}\r\n';
  const main = String.raw`\documentclass{article}\begin{document}Synthetic source defines \(q\).\begin{equation}q=2r\end{equation}\bibliography{ref}\end{document}`;
  const members = [{ name: "00README.json", content: readme }, { name: "main.tex", content: main }, { name: "ref.bib", content: bibliography }];
  const archive = gzipSync(tar(members));
  const acquired = await acquireArxivSource({ arxivId: "2512.01836v1", representation: "tex" }, injected(async () => new Response(archive)));
  assert.ok(acquired.sourcePackageInput, acquired.acquisitionReceipt.issues.join("; "));
  assert.deepEqual(acquired.sourcePackageInput.files.map(file => [file.fileName, file.role]), [["00README.json", "supporting"], ["main.tex", "source"], ["ref.bib", "supporting"]]);
  const seed = await buildAcquiredSourcePackage(acquired.sourcePackageInput, acquired.acquisitionReceipt);
  assert.equal(seed.mainSourcePath, "main.tex");
  for (const [index, member] of members.entries()) {
    assert.equal(seed.files[index].text, member.content);
    assert.equal(seed.files[index].rawSha256, acquisitionHash(member.content));
    assert.equal(seed.files[index].contentBase64, Buffer.from(member.content).toString("base64"));
  }
  assert.equal(seed.acquisitionReceipt!.archive!.members.length, 3);
  assert.equal(seed.acquisitionReceipt!.http.observations[0].rawResponse.sha256, acquisitionHash(archive));
  assert.deepEqual(readSourcePackageSeed(seed), seed);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-acquired-source-test-"));
  let dispatches = 0;
  const controller = new V4Controller({ store: new V4SessionStore(path.join(root, "sessions")), stageProtocols: [manualResearchProtocol],
    provider: { mode: "simulation", complete: async () => { dispatches++; throw new Error("No provider in a source acquisition fixture."); } } });
  t.after(async () => {
    controller.dispose(); assert.equal(dispatches, 0);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-acquired-source-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  let state = await controller.create({ seed, stageProtocolId: manualResearchProtocol.id,
    manualProvider: { modelId: "synthetic-human", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 }, limits: MANUAL_RESEARCH_LIMITS });
  state = await controller.command(state.id, { requestId: "intake", action: "continue" });
  assert.equal(state.stages.reference_intake.status, "accepted"); assert.equal(state.totalRequests, 0); assert.equal(state.terminal, null);
  for (const stage of ["source_resolution_digest", "source_formula_ledger"]) {
    state = await controller.command(state.id, { requestId: `prepare-${stage}`, action: "continue" });
    const attempt = state.attempts.find(item => item.id === state.activeAttemptId)!;
    assert.equal(attempt.status, "waiting_manual"); assert.ok(attempt.preparedInput);
    assert.doesNotMatch(attempt.preparedInput.prompt, /not_a_source_formula/);
    assert.match(attempt.preparedInput.prompt, /00README\.json/);
    const request: V4ProviderRequest = { sessionId: state.id, attemptId: attempt.id, stageId: stage, kind: attempt.kind,
      modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject, artifacts: state.artifacts,
      requiredArtifactKinds: stageContract(stage).requiredArtifactKinds, repairIssues: [], signal: new AbortController().signal,
      preparedInput: attempt.preparedInput, manualProvider: state.manualProvider };
    const context = manualSourceContext(request);
    assert.equal(context.exactTex, true); assert.equal(context.displayTemplate.length, 1);
    assert.deepEqual(context.sourceReceipt.sourceTextFileNames, ["main.tex"]); // bibliography data is an inventory-only supporting member
    assert.equal(context.sourceReceipt.externalFetchPerformed, false);
    assert.equal(context.sourceReceipt.externalFetchScope, "this_local_source_preparation_only");
    state = await controller.submitManual(state.id, { requestId: `answer-${stage}`, attemptId: attempt.id,
      inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput.promptSha256,
      response: JSON.stringify(providedSourceTestResult(request, context)) });
    assert.equal(state.stages[stage].status, "accepted", state.repairIssues.join("; "));
  }
  assert.equal(state.stageId, "literature_survey"); assert.equal(state.totalRequests, 2); assert.equal(state.terminal, null);
});

test("supporting text cannot hide a literal TeX source input, while comments and non-source assets do not become primary", async () => {
  for (const command of [String.raw`\input{tables/rows.dat}`, String.raw`\input tables/rows.dat`, String.raw`\include{tables/rows.dat}`,
    String.raw`\subfile{tables/rows.dat}`, String.raw`\import{tables/}{rows.dat}`]) {
    const bytes = tar([{ name: "main.tex", content: tex.replace("Exact", `${command}\nExact`) }, { name: "tables/rows.dat", content: String.raw`\[q=2r\]` }]);
    const acquired = await acquireArxivSource({ arxivId: "2512.01836v1", representation: "tex" }, injected(async () => new Response(bytes)));
    assert.equal(acquired.sourcePackageInput, null, command);
    assert.match(acquired.acquisitionReceipt.issues.join(" "), /inventory-only supporting member/);
    assert.equal(acquired.acquisitionReceipt.sourceFiles.length, 2, "failed preparation retains exact decoded member inventory");
  }
  const archive = tar([{ name: "main.tex", content: tex + "% \\input{notes.txt}\n" }, { name: "notes.txt", content: "Supplemental notes, not read." },
    { name: "metadata.yaml", content: "format: tex\n" }]);
  const accepted = await acquireArxivSource({ arxivId: "2512.01836v1", representation: "tex" }, injected(async () => new Response(archive)));
  assert.ok(accepted.sourcePackageInput);
  assert.deepEqual(accepted.sourcePackageInput.files.map(file => file.role), ["source", "supporting", "supporting"]);
  const wrongMain = await acquireArxivSource({ arxivId: "2512.01836v1", representation: "tex", mainSourcePath: "notes.txt" }, injected(async () => new Response(archive)));
  assert.equal(wrongMain.sourcePackageInput, null); assert.match(wrongMain.acquisitionReceipt.issues.join(" "), /primary TeX/);
});

test("recognizable TeX roots with non-TeX filenames fail at acquisition, never as an all-supporting scientific seed", async () => {
  for (const entries of [[{ name: "paper.txt", content: tex }], [{ name: "main.tex", content: tex }, { name: "appendix.txt", content: tex }]]) {
    const result = await acquireArxivSource({ arxivId: "2512.01836v1", representation: "tex" }, injected(async () => new Response(tar(entries))));
    assert.equal(result.sourcePackageInput, null);
    assert.match(result.acquisitionReceipt.issues.join(" "), /document root has a non-TeX filename/);
    assert.equal(result.acquisitionReceipt.archive!.members.length, entries.length);
  }
});

test("failed preferred TeX and PDF extraction preserve both receipts and all pages", async () => {
  const pdf = Buffer.from("%PDF-1.7\nfixture raw bytes\n"); let count = 0;
  const acquired = await acquireArxivSource({ arxivId: "2512.01836v1" }, injected(async () => ++count === 1 ? new Response("not available", { status: 404 }) : new Response(pdf)));
  assert.equal(acquired.acquisitionReceipt.representation, "pdf"); assert.equal(acquired.acquisitionReceipt.http.observations.length, 2);
  assert.ok(acquired.sourcePackageInput);
  const seed = await buildAcquiredSourcePackage(acquired.sourcePackageInput, acquired.acquisitionReceipt, { pdfExtractor: { version: "injected-pages-v1", extract: async () => [{ pageNumber: 1, text: "page one" }, { pageNumber: 2, text: "" }] } });
  assert.equal(seed.files[0].extraction.pageCount, 2); assert.equal(seed.files[0].extraction.visualInspectionPerformed, false);
  assert.equal(seed.files[0].rawSha256, acquisitionHash(pdf)); assert.deepEqual(readSourcePackageSeed(seed), seed);
});

test("unsafe source archives and mismatched version metadata are not admitted", async () => {
  const bytes = tar([{ name: "main.tex", content: tex }, { name: "../secret.tex", content: tex }]);
  const unsafe = await acquireArxivSource({ arxivId: "2512.01836v1", representation: "tex" }, injected(async () => new Response(bytes)));
  assert.equal(unsafe.sourcePackageInput, null); assert.match(unsafe.acquisitionReceipt.issues.join(" "), /unsafe/);
  const mismatch = await acquireArxivSource({ arxivId: "2512.01836" }, injected(async () => new Response(feed(entry("2512.06044v3")))));
  assert.equal(mismatch.sourcePackageInput, null); assert.equal(mismatch.acquisitionReceipt.http.dispatchedRequests, 1);
});

test("live connector keeps exact authored queries, raw responses and actual abstract access", async () => {
  const rawArxiv = feed(entry()), rawInspire = JSON.stringify({ hits: { total: 1, hits: [{ id: "123", metadata: { titles: [{ title: "Inspire title" }], abstracts: [{ value: "Exact abstract.\n" }] } }] } });
  const queries = [{ id: "a", provider: "arxiv" as const, query: 'ti:"Exact title"' }, { id: "i", provider: "inspire" as const, query: "find title Exact title" }];
  const urls: string[] = [];
  const result = await retrieveLiveLiterature({ sourceScopeSha256: scope, queries }, injected(async url => { urls.push(url); return new Response(url.includes("inspire") ? rawInspire : rawArxiv); }));
  assert.equal(new URL(urls[0]).searchParams.get("search_query"), queries[0].query);
  assert.deepEqual(result.receipt.observations.map(item => item.status), ["hits", "hits"]);
  assert.equal(result.evidenceRecords.length, 4); assert.equal(result.evidenceRecords[0].text, rawArxiv);
  assert.equal(result.evidenceRecords[0].rawSha256, acquisitionHash(rawArxiv)); assert.equal(result.evidenceRecords[3].text, "Exact abstract.\n");
  assert.ok(result.evidenceRecords.every(record => !record.liveRetrievalByApplication && record.acquisition === "injected_test_not_live"));
  assert.ok(result.evidenceRecords.every(record => ["metadata", "abstract"].includes(record.accessLevel)));
  assertTrustedLiveLiteratureResult(result); assert.throws(() => assertTrustedLiveLiteratureResult(structuredClone(result)), /fresh unmodified/);
});

test("failed, malformed and exhausted queries never become verified zero hits", async () => {
  const queries = [1, 2, 3, 4].map(n => ({ id: `q${n}`, provider: "arxiv" as const, query: `all:test${n}` })); let count = 0;
  const result = await retrieveLiveLiterature({ sourceScopeSha256: scope, queries, limits: { maxRequests: 3 } }, injected(async () => {
    count++; return count === 1 ? new Response("provider error", { status: 429 }) : count === 2 ? new Response("<feed>truncated") : new Response(feed(""));
  }));
  assert.deepEqual(result.receipt.observations.map(item => item.status), ["request_failed", "invalid_schema", "zero_hits", "request_failed"]);
  assert.equal(result.receipt.http.dispatchedRequests, 3); assert.equal(result.evidenceRecords[0].text, "provider error");
});
