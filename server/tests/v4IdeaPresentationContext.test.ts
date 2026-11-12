import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { ideaPresentationContext } from "../src/v4/ideaPresentationContext.js";
import { ideaAssessmentDirectory, IDEA_ASSESSMENT_TEMPLATE_KIND } from "../src/v4/ideaAssessmentProtocol.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import { retrieveLiveLiterature, assertTrustedLiveLiteratureResult } from "../src/v4/liveLiterature.js";
import { retrieveLiveFullText } from "../src/v4/liveFullText.js";
import { contributionEvidencePolicyRecord } from "../src/v4/contributionEvidencePolicy.js";
import { workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import type { V4Artifact, V4PendingWorkspaceTool, V4Session } from "../src/v4/types.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const hash = (value: unknown) => sha(canonical(value));
const rec = (value: unknown) => value as Record<string, unknown>;
const rehash = (artifact: V4Artifact) => { artifact.sha256 = hash(artifact.content); };
const scope = sha("Synthetic display-only source scope; never admitted to a running workflow.");
const stageKinds: Record<string, string> = { idea_generation: "idea_board", novelty_context_check: "novelty_context_check",
  idea_confirmation: "idea_selection", research_target_contract: "research_contract_bundle" };
const candidates = Array.from({ length: 5 }, (_, index) => ({ id: index ? `I${index + 1}` : "custom-candidate", title: `Frozen candidate ${index + 1}` }));
const entry = (id = "2501.00001v2", title = "Synthetic exact paper title", extra = "<author><name>First &amp; Author</name></author><author><name>Second Author</name></author><published>2025-01-02T00:00:00Z</published>") =>
  `<entry><id>http://arxiv.org/abs/${id}</id><title>${title}</title><summary>Synthetic abstract for ${id}.</summary>${extra}</entry>`;
const atom = (...entries: string[]) => `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>${entries.length}</opensearch:totalResults>${entries.join("")}</feed>`;
function artifact(id: string, kind: string, stageId: string, content: Record<string, unknown>, author: V4Artifact["author"] = "local_mechanical"): V4Artifact {
  return { id, kind, stageId, content, author, sha256: hash(content) };
}
const external = (name: string, record: Record<string, unknown>, stage = "literature_survey") => artifact(`external:${sha(name)}`, "external_evidence", stage,
  { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", sourceInputFingerprint: sha("Synthetic input"), record });

/** Injected transport only. Artificial historical-live fields exercise stored
 * receipt projection and are explicitly refused by fresh live admission. */
async function fixture(options: { stage?: string; body?: string; provider?: "arxiv" | "inspire"; fullText?: boolean; fullVersion?: string } = {}) {
  const provider = options.provider ?? "arxiv", stage = options.stage ?? "novelty_context_check";
  const result = structuredClone(await retrieveLiveLiterature({ sourceScopeSha256: scope,
    queries: [{ id: "Q1", provider, query: "synthetic presentation fixture", maxResults: 3 }] },
  { transport: { mode: "injected_test", send: async () => new Response(options.body ?? atom(entry(), entry("2501.00002v1", "Another exact paper")), { status: 200 }) } }));
  result.receipt.http.transportMode = "live"; result.receipt.http.liveRetrievalPerformed = true;
  result.evidenceRecords.forEach(record => { record.acquisition = "program_observed"; record.liveRetrievalByApplication = true; });
  assert.throws(() => assertTrustedLiveLiteratureResult(result));
  const seed = artifact("seed", "source_seed", "reference_intake", { sourceScopeSha256: scope }, "user_seed");
  const root = external("literature receipt", { schemaVersion: "v4-workspace-retrieval-evidence-v1", category: "supporting_document", accessLevel: "supporting_material", receipt: result.receipt });
  const evidence = result.evidenceRecords.map((record, index) => external(`literature-${index}`, record));
  const documents = evidence.filter(item => rec(item.content.record).category === "literature_document");
  const ledger = artifact("source_formula_ledger:source_formula_ledger", "source_formula_ledger", "source_formula_ledger", { equations: [{ id: "equation-original-7", latex: "x=y" }] }, "externally_supplied");
  const board = artifact("idea_generation:idea_board", "idea_board", "idea_generation", { candidates: structuredClone(candidates) }, "externally_supplied");
  const upstream = [seed, root, ...evidence, ledger, ...(stage === "idea_generation" ? [] : [board])];
  let full: V4Artifact | undefined, fullRoot: V4Artifact | undefined;
  if (options.fullText) {
    const policy = external("full-text policy", contributionEvidencePolicyRecord(true), "novelty_context_check");
    const queries = [{ id: "original-full-text", provider: "arxiv" as const, query: `2501.00001${options.fullVersion ?? "v2"}` }];
    const acquired = await retrieveLiveFullText({ sourceScopeSha256: scope, queries }, { transport: { mode: "injected_test", send: async () =>
      new Response(String.raw`\documentclass{article}\title{NEVER PARSE THIS GUESSED TITLE}\author{NEVER PARSE AUTHOR}\begin{document}Synthetic original text.\end{document}`) } });
    const pending: V4PendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", stageId: "novelty_context_check", tool: "arxiv_full_text",
      attemptId: "synthetic-full-text-attempt", inputFingerprint: sha("input"), responseSha256: sha("request"), policyArtifactId: policy.id, policySha256: policy.sha256, queries };
    const workspaceToolBinding = workspaceToolReceiptBinding(pending, "completed");
    fullRoot = external("full-text root", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", workspaceToolBinding, retrievalResult: acquired }, "novelty_context_check");
    full = external("full-text document", { ...acquired.evidenceRecords[0], workspaceToolBinding }, "novelty_context_check");
    upstream.push(policy, fullRoot, full);
  }
  const kind = stageKinds[stage], accepted = artifact(`${stage}:${kind}`, kind, stage,
    { summary: "Accepted science remains byte-for-byte unchanged.", ...(stage === "idea_generation" ? { candidates: structuredClone(candidates) } : {}),
      ideaAssessment: { schemaVersion: "v4-idea-assessment-v1", policy: IDEA_ASSESSMENT_BINDING, directorySha256: "" } }, "externally_supplied");
  const session = { id: "synthetic-idea-display-session", ideaAssessmentPolicy: IDEA_ASSESSMENT_BINDING,
    artifacts: [...upstream, accepted], stages: { source_formula_ledger: { status: "accepted", acceptedArtifactIds: [ledger.id] },
      idea_generation: { status: "accepted", acceptedArtifactIds: [board.id] }, [stage]: { status: "accepted", acceptedArtifactIds: [accepted.id] } },
    attempts: [{ id: "original-accepted-attempt", status: "accepted", stageId: stage,
      preparedInput: { readArtifactIds: upstream.filter(item => item !== fullRoot).map(item => item.id), responseTemplate: {} } }],
  } as unknown as V4Session;
  const bind = () => {
    const prepared = session.attempts[0].preparedInput!, directory = ideaAssessmentDirectory(session.artifacts, prepared.readArtifactIds);
    const directorySha256 = sha(JSON.stringify(directory));
    prepared.responseTemplate = { templateKind: IDEA_ASSESSMENT_TEMPLATE_KIND, ideaAssessmentPolicy: IDEA_ASSESSMENT_BINDING, directory, directorySha256 };
    rec(accepted.content.ideaAssessment).directorySha256 = directorySha256; rehash(accepted);
    return directory;
  };
  const directory = bind();
  return { session, accepted, root, result, documents, ledger, board, full, fullRoot, directory, bind };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const context = (f: Fixture) => ideaPresentationContext(f.session, f.accepted)!;

for (const stage of Object.keys(stageKinds)) test(`${stage} uses original aliases and exact frozen candidate titles without mutating science`, async () => {
  const f = await fixture({ stage }), before = JSON.stringify(f.session), output = context(f);
  assert.equal(output.references.length, 2); assert.equal(output.references[0].status, "bound");
  assert.equal(output.references[0].title, "Synthetic exact paper title");
  assert.deepEqual(output.references[0].authors, ["First & Author", "Second Author"]); assert.equal(output.references[0].year, "2025");
  assert.equal(output.references[0].sourceUrl, "https://arxiv.org/abs/2501.00001v2");
  assert.deepEqual(output.candidates.map(({ id, title }) => ({ id, title })), candidates);
  if (stage !== "idea_generation") assert.equal(output.candidates[0].ref, "I1");
  assert.deepEqual(output.sourceEntries, [{ ref: "F1", sourceEntryId: "equation-original-7" }]);
  assert.deepEqual(output.artifactAliases.map(({ ref, artifactId, sha256 }) => ({ ref, artifactId, sha256 })), f.directory.artifacts.map(({ ref, artifactId, sha256 }) => ({ ref, artifactId, sha256 })));
  assert.deepEqual(output.references[0].aliases, ["L1", output.artifactAliases.find(item => item.artifactId === f.documents[0].id)!.ref]);
  assert.equal(JSON.stringify(f.session), before);
  assert.equal(ideaPresentationContext(structuredClone(f.session), structuredClone(f.accepted))!.bindingSha256, output.bindingSha256);
  assert.doesNotMatch(JSON.stringify(output), /Synthetic abstract for|contentBase64|rawResponse/);
});

test("full-text generic labels inherit only unanimous same-version receipt metadata, even when later stages omit the original tool receipt from reads", async () => {
  const f = await fixture({ stage: "idea_confirmation", fullText: true, body: atom(entry(), entry()) });
  assert(!f.session.attempts[0].preparedInput!.readArtifactIds.includes(f.fullRoot!.id));
  const before = JSON.stringify(f.session), row = context(f).references.find(item => item.evidenceArtifactId === f.full!.id)!;
  assert.equal(row.status, "bound"); assert.equal(row.title, "Synthetic exact paper title");
  assert.deepEqual(row.authors, ["First & Author", "Second Author"]); assert.equal(row.year, "2025"); assert.equal(row.accessLevel, "full_text");
  assert.equal(JSON.stringify(f.session), before); assert.doesNotMatch(JSON.stringify(row), /NEVER PARSE/);
});

test("conflicting same-identity titles or authors never select the first matching paper", async () => {
  for (const second of [entry(undefined, "A conflicting exact provider title"), entry(undefined, undefined, "<author><name>Conflicting Author</name></author><published>2025-01-02</published>")]) {
    const f = await fixture({ fullText: true, body: atom(entry(), second) });
    const row = context(f).references.find(item => item.evidenceArtifactId === f.full!.id)!;
    assert.equal(row.status, "unavailable"); assert.match(row.title!, /^arXiv 2501\.00001v2/);
    assert.equal(row.authors, null); assert.match(row.issues.join(" "), /disagree/);
  }
});

test("a different arXiv version cannot fill full-text bibliography and TeX author/title commands are never interpreted", async () => {
  const f = await fixture({ fullText: true, fullVersion: "v3" });
  const row = context(f).references.find(item => item.evidenceArtifactId === f.full!.id)!;
  assert.equal(row.status, "unavailable"); assert.equal(row.authors, null); assert.equal(row.year, null);
  assert.match(row.title!, /2501\.00001v3/); assert.doesNotMatch(JSON.stringify(context(f)), /NEVER PARSE/);
});

test("optional metadata stays missing and other entries and foreign namespaces supply no replacements", async () => {
  const f = await fixture({ body: atom(entry(undefined, undefined, '<author xmlns="urn:other"><name>Wrong author</name></author><published xmlns="urn:other">1999-01-01</published>'), entry("2501.00002v1")) });
  const row = context(f).references[0];
  assert.equal(row.status, "bound"); assert.equal(row.authors, null); assert.equal(row.year, null);
  assert.match(row.issues.join(" "), /Authors.*unavailable.*year.*unavailable/);
});

test("exact INSPIRE records supply all authors and a unique recorded year without guessing from the arXiv number", async () => {
  const body = JSON.stringify({ hits: { total: 1, hits: [{ id: "123", metadata: { titles: [{ title: "Exact INSPIRE title" }],
    abstracts: [{ value: "Synthetic INSPIRE abstract." }], arxiv_eprints: [{ value: "2501.00001" }], dois: [{ value: "10.1234/synthetic" }],
    authors: [{ full_name: "First Author" }, { full_name: "Second Author" }], publication_info: [{ year: 2023 }] } }] } });
  const f = await fixture({ provider: "inspire", body }), row = context(f).references[0];
  assert.equal(row.status, "bound"); assert.equal(row.title, "Exact INSPIRE title");
  assert.deepEqual(row.authors, ["First Author", "Second Author"]); assert.equal(row.year, "2023");
});

for (const [name, mutate] of Object.entries({
  "missing accepted attempt": (f: Fixture) => { f.session.attempts = []; },
  "ambiguous accepted attempt": (f: Fixture) => { f.session.attempts.push(structuredClone(f.session.attempts[0])); },
  "wrong directory hash": (f: Fixture) => { f.directory.documents[0].title = "Forged display title"; },
  "missing exact evidence identity": (f: Fixture) => { f.session.artifacts = f.session.artifacts.filter(item => item !== f.documents[0]); },
  "duplicate evidence identity": (f: Fixture) => { f.session.artifacts.push(structuredClone(f.documents[0])); },
  "wrong evidence content hash": (f: Fixture) => { f.documents[0].sha256 = "0".repeat(64); },
  "rehashed changed evidence": (f: Fixture) => { rec(f.documents[0].content.record).title = "Changed provider title"; rehash(f.documents[0]); },
  "wrong receipt hash": (f: Fixture) => { f.root.sha256 = "0".repeat(64); },
  "duplicate receipt identity": (f: Fixture) => { f.session.artifacts.push(structuredClone(f.root)); },
  "changed frozen board title": (f: Fixture) => { (f.board.content.candidates as Array<{ title: string }>)[0].title = "Different frozen candidate"; rehash(f.board); },
  "unaccepted frozen board": (f: Fixture) => { f.session.stages.idea_generation.status = "active"; },
  "unaccepted frozen ledger": (f: Fixture) => { f.session.stages.source_formula_ledger.status = "active"; },
  "changed source entry alias": (f: Fixture) => { f.directory.sourceEntries[0].sourceEntryId = "another-equation"; },
  "missing original read binding": (f: Fixture) => { f.session.attempts[0].preparedInput!.readArtifactIds = []; },
})) test(`${name} cannot enrich or relabel the accepted artifact`, async () => {
  const f = await fixture(); mutate(f); const before = JSON.stringify(f.session), output = context(f);
  assert.deepEqual(output.artifactAliases, []); assert.deepEqual(output.candidates, []); assert.deepEqual(output.references, []);
  assert.match(output.warning, /missing, ambiguous or mismatched/); assert.equal(JSON.stringify(f.session), before);
});

test("a self-consistently rehashed but false original candidate directory still fails exact frozen-title validation", async () => {
  const f = await fixture(); f.directory.candidates[0].title = "Invented original title";
  const digest = sha(JSON.stringify(f.directory)); f.session.attempts[0].preparedInput!.responseTemplate.directorySha256 = digest;
  rec(f.accepted.content.ideaAssessment).directorySha256 = digest; rehash(f.accepted);
  assert.deepEqual(context(f).candidates, []);
});

test("altered full-text acquisition receipt prevents companion metadata enrichment without changing the exact source label", async () => {
  const f = await fixture({ fullText: true });
  rec(f.fullRoot!.content.record).retrievalResult = {}; rehash(f.fullRoot!);
  const row = context(f).references.find(item => item.evidenceArtifactId === f.full!.id)!;
  assert.equal(row.status, "unavailable"); assert.equal(row.authors, null); assert.match(row.title!, /^arXiv/);
});

test("an operator copy of a receipt-bound record cannot borrow engine-observed metadata authority", async () => {
  const f = await fixture();
  const copy = structuredClone(f.documents[0]); copy.id = "operator-copy"; copy.content.admission = "operator_supplied"; rehash(copy);
  f.session.artifacts.push(copy); f.session.attempts[0].preparedInput!.readArtifactIds.push(copy.id); f.bind();
  const row = context(f).references.find(item => item.evidenceArtifactId === copy.id)!;
  assert.equal(row.status, "unavailable"); assert.equal(row.authors, null); assert.equal(row.year, null);
});

test("unsafe URLs stay absent even for an exact accepted operator-supplied record", async () => {
  for (const sourceUrl of ["file:///C:/private.txt", "javascript:alert(1)", "https://127.0.0.1/private", "https://[::1]/private", "https://user:secret@example.com/", "https://server.internal/private"]) {
    const f = await fixture(), document = f.documents[0];
    document.content.admission = "operator_supplied"; rec(document.content.record).sourceUrl = sourceUrl; rehash(document); f.bind();
    const row = context(f).references.find(item => item.evidenceArtifactId === document.id)!;
    assert.equal(row.status, "unavailable"); assert.equal(row.sourceUrl, null);
    assert.ok(!JSON.stringify(context(f)).includes(sourceUrl));
  }
});

test("top-level native authority rejects forged or nonaccepted science and leaves unbound and legacy fixtures on their existing renderer", async () => {
  const f = await fixture(), forged = structuredClone(f.accepted); forged.content.summary = "Forged";
  assert.throws(() => ideaPresentationContext(f.session, forged), /exact unique accepted/);
  f.session.stages[f.accepted.stageId].status = "active"; assert.throws(() => context(f), /exact unique accepted/);
  assert.equal(ideaPresentationContext(f.session, { ...f.accepted, content: {} }), undefined);
  delete f.session.ideaAssessmentPolicy; assert.equal(context(f), undefined);
});

test("bindings cover companion evidence and receipt bytes, and returned arrays are detached", async () => {
  const f = await fixture({ fullText: true }), before = JSON.stringify(f.session), original = context(f);
  original.references[0].authors!.push("Output-only mutation"); original.candidates[0].title = "Output-only candidate";
  assert.equal(JSON.stringify(f.session), before);
  const digest = context(f).bindingSha256;
  // An unselected receipt still influences exact full-text identity validation.
  rec(f.fullRoot!.content.record).displayOnlyDiagnostic = "Changed immutable contributor"; rehash(f.fullRoot!);
  assert.notEqual(context(f).bindingSha256, digest);
});
