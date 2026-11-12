import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { retrieveLiveLiterature, assertTrustedLiveLiteratureResult } from "../src/v4/liveLiterature.js";
import { literaturePresentationContext } from "../src/v4/literaturePresentationContext.js";
import type { V4Artifact, V4Session } from "../src/v4/types.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const hash = (value: unknown) => sha(canonical(value));
const scope = sha("Synthetic presentation-only source. Never admitted to any running workflow.");
const atom = (extra = "<author><name>First &amp; Author</name></author><author><name>Second Author</name></author><published>2025-01-02T00:00:00Z</published>") =>
  `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>2</opensearch:totalResults>
  <entry><id>http://arxiv.org/abs/2501.00001v2</id><title>Synthetic first title</title><summary>Synthetic abstract one.</summary>${extra}</entry>
  <entry><id>http://arxiv.org/abs/2501.00002</id><title>Synthetic second title</title><summary>Synthetic abstract two.</summary><author><name>Other Entry Author</name></author><published>2024-12-01T00:00:00Z</published></entry></feed>`;
const inspire = (metadata: Record<string, unknown> = {}) => JSON.stringify({ hits: { total: 1, hits: [{ id: "123", metadata: {
  titles: [{ title: "Synthetic INSPIRE title" }], abstracts: [{ value: "Synthetic INSPIRE abstract." }],
  arxiv_eprints: [{ value: "2501.00001" }], dois: [{ value: "10.1234/synthetic" }], ...metadata,
} }] } });

/** Only a validator fixture: the injected HTTP transport performs no networking.
 * Fabricated stored-live fields never pass fresh runtime admission and never
 * reach a controller/store. They exercise old immutable receipt presentation. */
async function fixture(provider: "arxiv" | "inspire" = "arxiv", body = atom()) {
  const result = structuredClone(await retrieveLiveLiterature({ sourceScopeSha256: scope,
    queries: [{ id: "Q1", provider, query: "synthetic fixture", maxResults: 2 }] },
  { transport: { mode: "injected_test", send: async () => new Response(body, { status: 200 }) } }));
  result.receipt.http.transportMode = "live"; result.receipt.http.liveRetrievalPerformed = true;
  result.evidenceRecords.forEach(record => { record.acquisition = "program_observed"; record.liveRetrievalByApplication = true; });
  assert.throws(() => assertTrustedLiveLiteratureResult(result));
  const artifact = (id: string, kind: string, content: Record<string, unknown>, author: V4Artifact["author"] = "local_mechanical"): V4Artifact =>
    ({ id, kind, content, sha256: hash(content), author, stageId: kind === "source_seed" ? "reference_intake" : "literature_survey" });
  const external = (name: string, record: Record<string, unknown>) => artifact(`external:${sha(name)}`, "external_evidence", {
    schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", sourceInputFingerprint: sha("synthetic source input"), record });
  const seed = artifact("seed", "source_seed", { sourceScopeSha256: scope }, "user_seed");
  const root = external("receipt", { schemaVersion: "v4-workspace-retrieval-evidence-v1", category: "supporting_document", accessLevel: "supporting_material", receipt: result.receipt });
  const evidence = result.evidenceRecords.map((record, index) => external(`evidence-${index}`, record));
  const documents = evidence.filter(item => (item.content.record as Record<string, unknown>).category === "literature_document");
  const directory = { documents: documents.map((item, index) => ({ ref: `L${index + 1}`, evidenceArtifactId: item.id, sha256: item.sha256,
    locator: "/text", accessLevel: "abstract", title: (item.content.record as Record<string, unknown>).title, admission: "engine_observed" })), searches: [], acquisitionFacts: [] };
  const directorySha256 = sha(JSON.stringify(directory));
  const literature = artifact("literature_survey:literature_survey", "literature_survey", {
    summary: "Synthetic accepted author content remains unchanged.",
    references: documents.map(item => ({ evidenceArtifactId: item.id, locator: "/text", accessLevel: "abstract", findings: "Synthetic authored observation." })),
    literatureAssessment: { schemaVersion: "v4-literature-assessment-v1", directorySha256 },
  }, "externally_supplied");
  const session = { id: "synthetic-literature-display-session", artifacts: [seed, root, ...evidence, literature],
    stages: { literature_survey: { status: "accepted", acceptedArtifactIds: [literature.id] } },
    attempts: [{ id: "accepted-synthetic-attempt", status: "accepted", stageId: "literature_survey",
      preparedInput: { readArtifactIds: evidence.map(item => item.id), responseTemplate: { directory, directorySha256 } } }],
  } as unknown as V4Session;
  return { session, literature, root, documents, directory, result };
}
function rehash(artifact: V4Artifact) { artifact.sha256 = hash(artifact.content); }

test("bound arXiv metadata preserves exact entry identity, all authors and publication year without changing accepted science", async () => {
  const f = await fixture(), before = JSON.stringify(f.session), result = literaturePresentationContext(f.session, f.literature)!;
  assert.equal(result.references.length, 2);
  assert.equal(result.references[0].status, "bound");
  assert.equal(result.references[0].title, "Synthetic first title");
  assert.deepEqual(result.references[0].authors, ["First & Author", "Second Author"]);
  assert.equal(result.references[0].year, "2025");
  assert.equal(result.references[0].sourceUrl, "https://arxiv.org/abs/2501.00001v2");
  assert.equal(result.references[0].arxivId, "2501.00001");
  assert.deepEqual(result.references[1].authors, ["Other Entry Author"]);
  assert.equal(result.references[0].binding?.evidenceSha256, f.documents[0].sha256);
  assert.equal(result.references[0].binding?.receiptSha256, f.root.sha256);
  assert.match(result.bindingSha256, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(f.session), before);
  assert.equal(literaturePresentationContext(structuredClone(f.session), structuredClone(f.literature))!.bindingSha256, result.bindingSha256);
});

test("INSPIRE missing authors stay missing while exact recorded year, DOI and arxiv identity are projected", async () => {
  const f = await fixture("inspire", inspire({ publication_info: [{ year: 2023 }], privateOtherPayload: "DO_NOT_PROJECT" }));
  const result = literaturePresentationContext(f.session, f.literature)!, row = result.references[0];
  assert.equal(row.status, "bound"); assert.equal(row.authors, null); assert.equal(row.year, "2023");
  assert.equal(row.doi, "10.1234/synthetic"); assert.equal(row.arxivId, "2501.00001");
  assert.deepEqual(row.missingFields, ["authors"]);
  assert.doesNotMatch(JSON.stringify(result), /DO_NOT_PROJECT|Synthetic INSPIRE abstract|contentBase64|privateOtherPayload/);
});

test("INSPIRE complete author lists are preserved; conflicting years remain explicitly missing", async () => {
  const f = await fixture("inspire", inspire({ authors: [{ full_name: "A, First" }, { full_name: "B, Second" }], publication_info: [{ year: 2024 }, { year: 2025 }] }));
  const row = literaturePresentationContext(f.session, f.literature)!.references[0];
  assert.deepEqual(row.authors, ["A, First", "B, Second"]); assert.equal(row.year, null); assert.ok(row.missingFields.includes("year"));
});

test("missing optional Atom fields are not filled from arxiv ID or other entries", async () => {
  const f = await fixture("arxiv", atom("")), row = literaturePresentationContext(f.session, f.literature)!.references[0];
  assert.equal(row.status, "bound"); assert.equal(row.authors, null); assert.equal(row.year, null);
  assert.ok(row.missingFields.includes("authors")); assert.ok(row.missingFields.includes("year"));
});

test("foreign namespace fields do not become Atom author/date metadata", async () => {
  const extra = `<author xmlns="urn:unrelated" other=" xmlns='http://www.w3.org/2005/Atom'"><name>Wrong namespace author</name></author><published xmlns="urn:unrelated">2000-01-01</published>`;
  const f = await fixture("arxiv", atom(extra)), row = literaturePresentationContext(f.session, f.literature)!.references[0];
  assert.equal(row.authors, null); assert.equal(row.year, null);
});

test("long original titles are recovered from the bound record without truncating bibliography", async () => {
  const title = "Long synthetic title ".repeat(40), f = await fixture("arxiv", atom().replace("Synthetic first title", title));
  assert.notEqual((f.documents[0].content.record as Record<string, unknown>).title, title.trim());
  const row = literaturePresentationContext(f.session, f.literature)!.references[0];
  assert.equal(row.status, "bound"); assert.equal(row.title, title.trim());
});

test("the current workspace-tool receipt route binds the exact full evidence inventory", async () => {
  const f = await fixture();
  const binding = { attemptId: "synthetic-tool", responseSha256: sha("synthetic tool request"), stageId: "literature_survey",
    inputFingerprint: sha("synthetic input"), policyArtifactId: `external:${sha("synthetic policy")}`, policySha256: sha("synthetic policy content"), outcome: "completed" };
  for (const item of f.session.artifacts.filter(item => item.kind === "external_evidence" && item.id !== f.root.id)) {
    item.content.record = { ...(item.content.record as Record<string, unknown>), workspaceToolBinding: binding }; rehash(item);
  }
  f.root.content.record = { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding: binding, retrievalResult: f.result }; rehash(f.root);
  for (const row of f.directory.documents) row.sha256 = f.documents.find(item => item.id === row.evidenceArtifactId)!.sha256;
  const digest = sha(JSON.stringify(f.directory));
  f.session.attempts[0].preparedInput!.responseTemplate.directorySha256 = digest;
  (f.literature.content.literatureAssessment as Record<string, unknown>).directorySha256 = digest; rehash(f.literature);
  const row = literaturePresentationContext(f.session, f.literature)!.references[0];
  assert.equal(row.status, "bound"); assert.deepEqual(row.authors, ["First & Author", "Second Author"]);
  const item = f.session.artifacts.find(item => item.kind === "external_evidence" && item.id !== f.root.id)!;
  delete (item.content.record as Record<string, unknown>).workspaceToolBinding; rehash(item);
  assert.equal(literaturePresentationContext(f.session, f.literature)!.references[0].status, "unavailable");
});

for (const [name, mutate] of Object.entries({
  "wrong evidence content hash": (f: Awaited<ReturnType<typeof fixture>>) => { f.documents[0].sha256 = "0".repeat(64); },
  "newly rehashed evidence differs from original accepted directory": (f: Awaited<ReturnType<typeof fixture>>) => { (f.documents[0].content.record as Record<string, unknown>).title = "Different record"; rehash(f.documents[0]); },
  "duplicate evidence identity": (f: Awaited<ReturnType<typeof fixture>>) => { f.session.artifacts.push(structuredClone(f.documents[0])); },
  "wrong receipt hash": (f: Awaited<ReturnType<typeof fixture>>) => { f.root.sha256 = "0".repeat(64); },
  "duplicate receipt identity": (f: Awaited<ReturnType<typeof fixture>>) => { f.session.artifacts.push(structuredClone(f.root)); },
  "unaccepted original directory": (f: Awaited<ReturnType<typeof fixture>>) => { f.session.attempts[0].status = "rejected"; },
  "modified original directory": (f: Awaited<ReturnType<typeof fixture>>) => { f.directory.documents[0].sha256 = "0".repeat(64); },
  "ambiguous accepted directories": (f: Awaited<ReturnType<typeof fixture>>) => { f.session.attempts.push(structuredClone(f.session.attempts[0])); },
  "missing original reading identity": (f: Awaited<ReturnType<typeof fixture>>) => { f.session.attempts[0].preparedInput!.readArtifactIds = []; },
  "receipt raw bytes altered": (f: Awaited<ReturnType<typeof fixture>>) => { f.result.receipt.http.observations[0].rawResponse.contentBase64 = Buffer.from("<fake/>").toString("base64"); rehash(f.root); },
  "incomplete receipt": (f: Awaited<ReturnType<typeof fixture>>) => { f.result.receipt.http.observations[0].rawResponse.complete = false; rehash(f.root); },
  "unbound response SHA": (f: Awaited<ReturnType<typeof fixture>>) => { f.result.receipt.observations[0].responseSha256 = "0".repeat(64); rehash(f.root); },
  "duplicate source identity": (f: Awaited<ReturnType<typeof fixture>>) => { f.session.artifacts.push(structuredClone(f.session.artifacts[0])); },
})) test(`${name} cannot supply bibliography metadata`, async () => {
  const f = await fixture(); mutate(f);
  const before = JSON.stringify(f.session), row = literaturePresentationContext(f.session, f.literature)!.references[0];
  assert.equal(row.status, "unavailable"); assert.equal(row.title, null); assert.equal(row.authors, null);
  assert.equal(row.sourceUrl, null); assert.equal(row.binding, null); assert.ok(row.issues.length);
  assert.equal(JSON.stringify(f.session), before);
});

test("wrong locator and claimed full-text access do not inherit bibliography from a nearby document", async () => {
  for (const update of [{ locator: "/other" }, { accessLevel: "full_text" }]) {
    const f = await fixture(); Object.assign((f.literature.content.references as Record<string, unknown>[])[0], update); rehash(f.literature);
    assert.equal(literaturePresentationContext(f.session, f.literature)!.references[0].status, "unavailable");
  }
});

test("unsafe URL payloads never appear as links and never cause file/network reads", async () => {
  for (const url of ["file:///C:/private.txt", "javascript:alert(1)", "https://127.0.0.1/private", "https://user:secret@example.com/"]) {
    const f = await fixture();
    (f.documents[0].content.record as Record<string, unknown>).sourceUrl = url; rehash(f.documents[0]);
    f.directory.documents[0].sha256 = f.documents[0].sha256;
    const digest = sha(JSON.stringify(f.directory));
    f.session.attempts[0].preparedInput!.responseTemplate.directorySha256 = digest;
    (f.literature.content.literatureAssessment as Record<string, unknown>).directorySha256 = digest; rehash(f.literature);
    const result = literaturePresentationContext(f.session, f.literature)!;
    assert.equal(result.references[0].sourceUrl, null); assert.equal(result.references[0].status, "unavailable");
    assert.ok(!JSON.stringify(result).includes(url));
  }
});

test("the top-level projection refuses nonaccepted or mismatched authority and does not upgrade legacy records", async () => {
  const f = await fixture();
  const wrong = structuredClone(f.literature); wrong.content.summary = "Forged";
  assert.throws(() => literaturePresentationContext(f.session, wrong), /exact unique accepted/);
  f.session.stages.literature_survey.status = "active";
  assert.throws(() => literaturePresentationContext(f.session, f.literature), /exact unique accepted/);
  assert.equal(literaturePresentationContext(f.session, { ...f.literature, content: { references: [] } }), undefined);
});

test("binding snapshots are detached from session and bind bibliography ordering", async () => {
  const f = await fixture(), before = JSON.stringify(f.session), result = literaturePresentationContext(f.session, f.literature)!;
  result.references[0].authors!.push("Output-only edit");
  assert.equal(JSON.stringify(f.session), before);
  (f.literature.content.references as unknown[]).reverse(); rehash(f.literature);
  assert.notEqual(literaturePresentationContext(f.session, f.literature)!.bindingSha256, result.bindingSha256);
});
