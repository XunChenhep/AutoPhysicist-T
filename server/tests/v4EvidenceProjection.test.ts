/** Pure projection behaviour only: no model, network, filesystem or scientific judgment.
 * Every fixture here is built by a real engine producer (liveFullText makeRecord, liveLiterature addEvidence,
 * originalWorkspaceRuntime toolResultRecords) so the locked shapes are the ones the engine actually emits. */
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { evidenceTextRepresentation } from "../src/v4/evidenceTextRepresentation.js";
import { CONTEXT_ECONOMY_BINDING, HISTORICAL_CONTEXT_ECONOMY_BINDINGS } from "../src/v4/contextEconomyPolicy.js";
import { retrieveLiveLiterature, type LiveLiteratureResult } from "../src/v4/liveLiterature.js";
import { toolResultRecords } from "../src/v4/originalWorkspaceRuntime.js";
import { engine, fixture, rec, scope } from "./helpers/v4FullTextResourceFixture.js";
import type { V4Artifact } from "../src/v4/types.js";

/** The current creation binding. The package-text deduplication only applies from context economy v4. */
const V4 = { contextEconomyPolicy: CONTEXT_ECONOMY_BINDING };
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const ABSTRACT = "ONLY_READABLE_COPY_OF_THIS_ABSTRACT: a synthetic comparator abstract, never a scientific conclusion.";
const PENDING = { schemaVersion: "v4-pending-workspace-tool-v1", stageId: "literature_survey", tool: "literature_search",
  attemptId: "synthetic-attempt", responseSha256: "c".repeat(64), inputFingerprint: "b".repeat(64),
  policyArtifactId: "policy", policySha256: "d".repeat(64) };

/** Real LiveLiteratureResult from liveLiterature.addEvidence (mirrors tests/v4LiteratureIdentities.test.ts injected()). */
const literatureResult = async (): Promise<LiveLiteratureResult> => retrieveLiveLiterature(
  { sourceScopeSha256: scope, queries: [{ id: "Q1", provider: "inspire", query: "synthetic comparator query", maxResults: 3 }] },
  { transport: { mode: "injected_test", send: async () => new Response(JSON.stringify({ hits: { total: 1,
    hits: [{ id: "1", metadata: { titles: [{ title: "Synthetic comparator" }], abstracts: [{ value: ABSTRACT }] } }] } })) } });

/** The exact root receipt + child rows originalWorkspaceRuntime.toolResultRecords emits for a retrieval. */
function receiptRecords(pending: unknown, result: unknown, rejected = false): Record<string, unknown>[] {
  const stored = { schemaVersion: "v4-workspace-tool-recorded-outcome-v1", pending, sourceScopeSha256: scope,
    outcome: rejected ? "failed" : "completed",
    ...(rejected ? { rejectedRetrievalResult: result, error: "Synthetic overflow rejection." } : { retrievalResult: result }) };
  return toolResultRecords(pending as Parameters<typeof toolResultRecords>[0], stored as Parameters<typeof toolResultRecords>[1],
    { id: "synthetic-claim", receipt: null } as unknown as Parameters<typeof toolResultRecords>[2], "v4-projection-test");
}

/** Visit every key/value pair at any depth, including inside arrays. */
function walk(node: unknown, visit: (path: string, key: string, value: unknown) => void, path = ""): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { node.forEach((item, index) => walk(item, visit, `${path}/${index}`)); return; }
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) { visit(`${path}/${key}`, key, value); walk(value, visit, `${path}/${key}`); }
}

test("the projection applies only to external evidence, and to a source seed only when the limited-final flag asks", () => {
  const body = "Complete operator text.";
  const evidence = engine("external:guard", { schemaVersion: "v4-operator-evidence-record-v1", text: body, contentBase64: Buffer.from(body, "utf8").toString("base64") }, "data_auto_acquisition");
  const other: V4Artifact = { ...evidence, kind: "derivation_review" };
  const seedContent = { files: [{ fileName: "main.tex", role: "source", text: "\\alpha", contentBase64: Buffer.from("\\alpha", "utf8").toString("base64") }] };
  const seed: V4Artifact = { id: "seed", stageId: "reference_intake", kind: "source_seed", author: "user_seed", content: structuredClone(seedContent), sha256: "e".repeat(64) };

  // A non-evidence artifact and a source seed outside Limited Final Report are returned by identity, not even cloned.
  assert.equal(evidenceTextRepresentation(other), other);
  assert.equal(evidenceTextRepresentation(other, true), other);
  assert.equal(evidenceTextRepresentation(seed), seed);
  // External evidence is projected with or without the flag; the seed only with it.
  assert.notEqual(evidenceTextRepresentation(evidence), evidence);
  assert.equal(rec(evidenceTextRepresentation(evidence).content.record).contentBase64, undefined);
  const projectedSeed = evidenceTextRepresentation(seed, true);
  assert.notEqual(projectedSeed, seed);
  const seedFile = rec((projectedSeed.content.files as unknown[])[0]);
  assert.equal(seedFile.text, "\\alpha", "Seed file text is readable scientific content and is never removed.");
  assert.equal(seedFile.contentBase64, undefined);
  assert.equal(rec(seedFile.rawRepresentation).suppliedAs, "complete_byte_equivalent_utf8_text");
  // The projection is pure: the caller's artifact is untouched.
  assert.deepEqual(seed.content, seedContent);
});

test("a retrieval root receipt keeps every nested evidence record complete and readable; identity rows are forbidden", async () => {
  // WHY THIS TEST EXISTS - read it before "optimising" the projection again.
  //
  // Fix pack 8 replaced retrievalResult.evidenceRecords / rejectedRetrievalResult.evidenceRecords with short identity
  // rows, on the theory that each child record is admitted as its own external_evidence artifact in the same request.
  // That theory is false in two places the engine really reaches:
  //   1. An overflow-rejected search is NEVER admitted as child artifacts. originalWorkspaceRuntime.ts moves the whole
  //      result to rejectedRetrievalResult and emits the root alone (children come only from stored.retrievalResult).
  //      Identity rows there delete the only copy of those abstracts that exists anywhere in the request.
  //   2. At novelty_context_check, researchContext.ts force-selects the completed root receipt while archiving the
  //      child abstract records as already read. The root's nested records are then the only abstracts in the prompt,
  //      and the closestWorks judgment would be made against no abstract text at all.
  // evidenceTextRepresentation is a context-free pure function of ONE artifact. It cannot know what else a stage
  // supplies, so it must never drop a text on the assumption that something else supplies it. The only removals
  // allowed here are ones proved inside the same record (see the sourcePackage test) or a byte encoding whose
  // sha256 and length are kept in its place.
  const result = await literatureResult();
  for (const rejected of [false, true]) {
    const field = rejected ? "rejectedRetrievalResult" : "retrievalResult";
    const root = engine(`external:root-${rejected}`, receiptRecords({ ...PENDING, queries: result.receipt.queries }, result, rejected)[0], "literature_survey");
    const original = rec(rec(root.content.record)[field]).evidenceRecords as Record<string, unknown>[];
    const projected = rec(rec(evidenceTextRepresentation(root, false, V4).content.record)[field]).evidenceRecords as Record<string, unknown>[];

    assert.equal(projected.length, original.length, "Nested evidence records are never collapsed, summarised or dropped.");
    for (const [index, row] of projected.entries()) {
      assert.equal(row.text, original[index].text, "Nested record text is supplied verbatim, not replaced by an identity/hash row.");
      assert.equal(Object.keys(row).length, Object.keys(original[index]).length,
        "A nested record keeps all its fields; only contentBase64 is exchanged for rawRepresentation.");
      assert.equal(row.suppliedSeparately, undefined, "No field may claim a nested record is supplied elsewhere in the request.");
    }
    assert.ok(JSON.stringify(projected).includes(ABSTRACT), "The complete abstract text stays readable inside the root receipt.");
  }
  // The rejected root really does travel alone: there are no child artifacts to fall back on.
  assert.equal(receiptRecords({ ...PENDING, queries: result.receipt.queries }, result, true).length, 1,
    "An overflow-rejected retrieval emits the root receipt only; nothing else carries these abstracts.");
  assert.ok(receiptRecords({ ...PENDING, queries: result.receipt.queries }, result).length > 1,
    "A completed retrieval emits child rows as well, which is the case fix pack 8 generalised from.");
});

test("a record's own sourcePackage file text is deduplicated against that same record's /record/text, with a role-accurate marker", async () => {
  const f = await fixture({ count: 1 });
  const stored = rec(f.storedOutcome as unknown as Record<string, unknown>);
  const source = (rec(stored.retrievalResult).evidenceRecords as Record<string, unknown>[])[0];
  const child = engine("external:full-text-child", source, "data_auto_acquisition");
  const projected = rec(evidenceTextRepresentation(child, false, V4).content.record);
  const originalFiles = rec(source.sourcePackage).files as Record<string, unknown>[];
  const projectedFiles = rec(projected.sourcePackage).files as Record<string, unknown>[];
  assert.ok(originalFiles.some(file => file.role === "source") && originalFiles.some(file => file.role === "supporting"), "Fixture must exercise both roles.");

  // /record/text itself is never touched: it is the readable projection of the primary files.
  assert.equal(projected.text, source.text);
  const projection = JSON.parse(String(projected.text)) as { files: { fileName: string; text: string }[] };
  for (const [index, file] of projectedFiles.entries()) {
    const before = originalFiles[index];
    assert.equal(file.text, undefined, "A file text repeated inside this same record is supplied once.");
    if (before.role === "source") {
      assert.equal(file.textSuppliedIn, "/record/text (complete projection of the primary files)");
      // The marker's claim is verified rather than trusted: the exact removed text is an element of this record's own
      // /record/text. Note that the copy is JSON-escaped in there, so a naive substring check would not find it.
      assert.ok(projection.files.some(entry => entry.fileName === before.fileName && entry.text === before.text),
        `Primary member ${String(before.fileName)} claims to be supplied in /record/text but its exact text is not there.`);
    } else {
      assert.equal(file.textSuppliedIn, "not_supplied_supporting_member_inventory_only");
      assert.equal(projection.files.some(entry => entry.fileName === before.fileName), false, "A supporting member is inventory only, not a primary file.");
    }
    // Order dependence worth knowing about: the file text was removed just above, so the per-file contentBase64 branch
    // no longer sees a byte-equivalent text and labels even a UTF-8 TeX member raw_binary_omitted_not_read. That is a
    // label on bytes, not evidence loss - /record/text still carries the primary text - but change it deliberately.
    assert.equal(rec(file.rawRepresentation).suppliedAs, "raw_binary_omitted_not_read");
  }

  // Self-containment: with no /record/text on the same record there is nowhere for the copies to live, so nothing goes.
  const orphan = engine("external:orphan-package", { schemaVersion: "v4-program-evidence-record-v1", sourcePackage: structuredClone(source.sourcePackage) }, "data_auto_acquisition");
  const orphanFiles = rec(rec(evidenceTextRepresentation(orphan, false, V4).content.record).sourcePackage).files as Record<string, unknown>[];
  for (const [index, file] of orphanFiles.entries()) {
    assert.equal(file.text, originalFiles[index].text, "Without a same-record /record/text the projection removes no file text at all.");
    assert.equal(file.textSuppliedIn, undefined);
  }
});

test("contentBase64 becomes a lossless-labelled rawRepresentation everywhere, and no base64 field survives", async () => {
  const text = "Complete UTF-8 evidence text with mathematics \\(\\rho=\\partial p/\\partial\\mu\\).";
  const binary = Buffer.from([0, 255, 128, 1, 2, 3]);
  const lossless = engine("external:lossless", { text, contentBase64: Buffer.from(text, "utf8").toString("base64") }, "data_auto_acquisition");
  const opaque = engine("external:binary", { text: "Extracted text is not byte-equivalent to these bytes.", contentBase64: binary.toString("base64") }, "data_auto_acquisition");

  const a = rec(evidenceTextRepresentation(lossless).content.record), raw = rec(a.rawRepresentation);
  assert.equal(a.text, text, "Extracted text is never abridged.");
  assert.equal(a.contentBase64, undefined);
  assert.equal(raw.suppliedAs, "complete_byte_equivalent_utf8_text");
  assert.equal(raw.sha256, sha(Buffer.from(text, "utf8")));
  assert.equal(raw.bytes, Buffer.byteLength(text, "utf8"));
  assert.match(String(raw.notice), /remain downloadable/);

  const b = rec(evidenceTextRepresentation(opaque).content.record), rawB = rec(b.rawRepresentation);
  assert.equal(b.text, "Extracted text is not byte-equivalent to these bytes.");
  assert.equal(rawB.suppliedAs, "raw_binary_omitted_not_read");
  assert.equal(rawB.sha256, sha(binary));
  assert.equal(rawB.bytes, binary.length);

  // Every base64 field in a real retrieval root, however deeply nested, is exchanged for a hash+length receipt.
  const f = await fixture({ count: 1 });
  const stored = rec(f.storedOutcome as unknown as Record<string, unknown>);
  const root = engine("external:base64-root", receiptRecords(stored.pending, stored.retrievalResult)[0], "data_auto_acquisition");
  let before = 0, after = 0, receipts = 0;
  walk(root.content, (_path, key) => { if (key === "contentBase64") before++; });
  walk(evidenceTextRepresentation(root, false, V4).content, (_path, key) => { if (key === "contentBase64") after++; if (key === "rawRepresentation") receipts++; });
  assert.ok(before >= 4, "Fixture must carry several nested base64 payloads.");
  assert.equal(after, 0, "No base64 payload survives the projection at any depth.");
  assert.equal(receipts, before, "Each removed payload leaves exactly one hash+length receipt in its place.");
});

test("the projection recurses through arrays and nesting, is idempotent, and never mutates its input", async () => {
  const nested = "Complete nested text that must survive arbitrary structure.";
  const artifact = engine("external:nested", { outer: [{ inner: { deep: [{ text: nested, contentBase64: Buffer.from(nested, "utf8").toString("base64") }] } }] }, "data_auto_acquisition");
  const snapshot = JSON.stringify(artifact);
  const once = evidenceTextRepresentation(artifact);
  const outer = rec(once.content.record).outer as Record<string, unknown>[];
  const leaf = rec((rec(rec(outer[0]).inner).deep as unknown[])[0]);
  assert.equal(leaf.text, nested);
  assert.equal(leaf.contentBase64, undefined);
  assert.equal(rec(leaf.rawRepresentation).suppliedAs, "complete_byte_equivalent_utf8_text");
  assert.equal(JSON.stringify(artifact), snapshot, "The caller's artifact is never mutated.");

  const f = await fixture({ count: 1 });
  const stored = rec(f.storedOutcome as unknown as Record<string, unknown>);
  const root = engine("external:idempotent", receiptRecords(stored.pending, stored.retrievalResult)[0], "data_auto_acquisition");
  const rootSnapshot = JSON.stringify(root);
  const first = evidenceTextRepresentation(root, false, V4);
  assert.deepEqual(evidenceTextRepresentation(first, false, V4), first, "Re-projecting an already projected artifact changes nothing.");
  assert.equal(JSON.stringify(root), rootSnapshot);
});

test("INVARIANT: every readable string in the input is still reachable in the projection, except supporting-member text", async () => {
  // The case-by-case tests above can all pass while some other branch quietly drops a text. This one does not care
  // which branch: it diffs the whole string content of the artifact before and after. The single licensed removal is
  // contentBase64, which is a byte encoding rather than readable text and whose sha256 and length are kept in its
  // place. Reachability descends into embedded JSON documents, because /record/text stores the primary file texts as
  // an escaped JSON payload and not as a literal substring.
  const collect = (node: unknown, into: Map<string, string>, path = ""): Map<string, string> => {
    if (typeof node === "string") {
      if (node.length >= 24) into.set(node, path);
      if (/^\s*[[{]/.test(node)) { try { collect(JSON.parse(node), into, `${path}#json`); } catch { /* not an embedded document */ } }
      return into;
    }
    if (!node || typeof node !== "object") return into;
    if (Array.isArray(node)) { node.forEach((item, index) => collect(item, into, `${path}/${index}`)); return into; }
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) if (key !== "contentBase64") collect(value, into, `${path}/${key}`);
    return into;
  };

  // textChars gives one record a long body, so a truncating regression has something long enough to truncate.
  const f = await fixture({ count: 2, textChars: 4000 });
  const stored = rec(f.storedOutcome as unknown as Record<string, unknown>);
  const literature = await literatureResult();
  const inputs: V4Artifact[] = [
    ...receiptRecords(stored.pending, stored.retrievalResult).map((record, index) => engine(`external:inv-full-${index}`, record, "data_auto_acquisition")),
    ...receiptRecords(stored.pending, stored.retrievalResult, true).map((record, index) => engine(`external:inv-rejected-${index}`, record, "data_auto_acquisition")),
    ...receiptRecords({ ...PENDING, queries: literature.receipt.queries }, literature).map((record, index) => engine(`external:inv-lit-${index}`, record, "literature_survey")),
  ];
  assert.ok(inputs.length >= 5, "The invariant must run over real root receipts and real child records.");

  for (const artifact of inputs) {
    const before = collect(artifact.content, new Map());
    const after = collect(evidenceTextRepresentation(artifact, false, V4).content, new Map());
    // Only a supporting member's own file text may go missing, together with whatever is reachable through it.
    // Anything else in this list is readable scientific content the API can no longer see anywhere in this request.
    const supporting = new Map<string, string>();
    walk(artifact.content, (_path, key, value) => {
      if (key !== "sourcePackage" || !value || typeof value !== "object") return;
      for (const entry of (Array.isArray(rec(value).files) ? rec(value).files : []) as Record<string, unknown>[])
        if (entry.role !== "source" && typeof entry.text === "string") collect(entry.text, supporting);
    });
    assert.deepEqual([...before].filter(([value]) => !after.has(value) && !supporting.has(value)).map(([value, path]) => `${path}: ${value.slice(0, 80)}`), [],
      `${artifact.id} lost readable text that is not a supporting-member inventory entry.`);
  }
});

test("the deduplication is creation-bound: a session bound before v4, or to no policy at all, keeps every file text", async () => {
  // Charter 4.2.11 promises historical tasks keep their closure bytes exactly. The projection therefore reads the
  // session's own creation binding, never the running build. A stray `.map(evidenceTextRepresentation)` passes
  // (element, index, array); none of those carries a binding, so it resolves to version 0 and removes nothing.
  const f = await fixture({ count: 1 });
  const stored = rec(f.storedOutcome as unknown as Record<string, unknown>);
  const source = (rec(stored.retrievalResult).evidenceRecords as Record<string, unknown>[])[0];
  const child = engine("external:creation-bound", source, "data_auto_acquisition");
  const originalFiles = rec(source.sourcePackage).files as Record<string, unknown>[];
  assert.ok(originalFiles.length >= 2, "Fixture must carry several package members.");

  const earlier = [{}, ...HISTORICAL_CONTEXT_ECONOMY_BINDINGS.map(binding => ({ contextEconomyPolicy: { version: binding.version, sha256: binding.sha256 } }))];
  for (const economy of earlier) {
    const files = rec(rec(evidenceTextRepresentation(child, false, economy).content.record).sourcePackage).files as Record<string, unknown>[];
    for (const [index, file] of files.entries()) {
      assert.equal(file.text, originalFiles[index].text, "A session bound before v4 keeps its exact earlier projection bytes.");
      assert.equal(file.textSuppliedIn, undefined, "No v4 marker may appear in a pre-v4 projection.");
    }
  }
  // Positional misuse degrades to the larger, fully readable projection rather than deleting bytes.
  const misused = [child].map(evidenceTextRepresentation);
  const misusedFiles = rec(rec(misused[0].content.record).sourcePackage).files as Record<string, unknown>[];
  assert.deepEqual(misusedFiles.map(file => file.text), originalFiles.map(file => file.text));

  // Only the current binding deduplicates.
  const current = rec(rec(evidenceTextRepresentation(child, false, V4).content.record).sourcePackage).files as Record<string, unknown>[];
  assert.ok(current.every(file => file.text === undefined && typeof file.textSuppliedIn === "string"),
    "The current creation binding supplies each package member text once, in /record/text.");
});
