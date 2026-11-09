/** Provider identity propagation (run 9 fix 11) and LaTeX support-member dependency guard (fix 4). Injected transports only; no network. */
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { parseInspireLiterature } from "../src/v4/acquisitionMetadata.js";
import { retrieveLiveLiterature, assertTrustedLiveLiteratureResult, type LiveLiteratureResult } from "../src/v4/liveLiterature.js";
import { admittedLiveLiteratureReceipts } from "../src/v4/liveLiteratureEvidence.js";
import { supportingInputDependencies } from "../src/v4/sourceAcquisition.js";
import type { SourcePackageUpload } from "../src/v4/sourcePackage.js";
import type { V4Artifact } from "../src/v4/types.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}` : JSON.stringify(value) ?? "null";
function artifact(id: string, kind: string, content: Record<string, unknown>, stageId: string, author: V4Artifact["author"]): V4Artifact {
  return { id, kind, stageId, content, sha256: sha(canonical(content)), author };
}
type InspireHit = { id: string; metadata: Record<string, unknown> };
const inspireHit = (id: string, title: string, extra: Record<string, unknown> = {}, abstract = `Synthetic complete abstract ${id}; never a scientific conclusion.`): InspireHit =>
  ({ id, metadata: { titles: [{ title }], abstracts: [{ value: abstract }], ...extra } });
const inspireBody = (hits: InspireHit[]) => JSON.stringify({ hits: { total: hits.length, hits } });
const atomFeed = (entries: string, total = entries ? 1 : 0) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>${total}</opensearch:totalResults>${entries}</feed>`;
const atomEntry = (id: string) => `<entry><id>http://arxiv.org/abs/${id}</id><title>Synthetic arXiv comparator</title><summary>Complete synthetic abstract for ${id}.</summary></entry>`;
const sourceScope = sha("synthetic literature identity fixture");
const NEW_STYLE = { arxiv_eprints: [{ value: "2405.06179" }], dois: [{ value: "10.1103/PhysRevD.110.014001" }] };
const OLD_STYLE = { arxiv_eprints: [{ value: "hep-ph/0605123" }] };

async function injected(responses: Record<"inspire" | "arxiv", string>, queries: Array<{ id: string; provider: "inspire" | "arxiv" }>): Promise<LiveLiteratureResult> {
  return retrieveLiveLiterature({ sourceScopeSha256: sourceScope, queries: queries.map(query => ({ ...query, query: `synthetic identity query ${query.id}`, maxResults: 3 })) },
    { transport: { mode: "injected_test", send: async (url: string) => new Response(url.startsWith("https://inspirehep.net/") ? responses.inspire : responses.arxiv, { status: 200 }) } });
}
/** Validator-unit shape only (mirrors v4LiveLiteratureEvidence): a serialized/modified result never passes trusted admission. */
function receiptShape(result: LiveLiteratureResult): LiveLiteratureResult {
  const copy = structuredClone(result);
  copy.receipt.http.transportMode = "live"; copy.receipt.http.liveRetrievalPerformed = true;
  for (const record of copy.evidenceRecords) { record.acquisition = "program_observed"; record.liveRetrievalByApplication = true; }
  assert.throws(() => assertTrustedLiveLiteratureResult(copy), /fresh unmodified/);
  return copy;
}
function stored(result: LiveLiteratureResult) {
  const external = (id: string, record: Record<string, unknown>) => artifact(id, "external_evidence",
    { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", sourceInputFingerprint: "a".repeat(64), record }, "literature_survey", "local_mechanical");
  const root = external("external:root", { schemaVersion: "v4-workspace-retrieval-evidence-v1", category: "supporting_document", accessLevel: "supporting_material", receipt: result.receipt });
  const artifacts = [artifact("seed", "source_seed", { sourceScopeSha256: sourceScope }, "reference_intake", "user_seed"), root,
    ...result.evidenceRecords.map((record, i) => external(`external:child-${i}`, record))];
  return { artifacts, root };
}

test("parseInspireLiterature copies new-style and old-style arxiv_eprints plus lowercased DOI onto the hit, and omits absent identities", () => {
  const parsed = parseInspireLiterature(inspireBody([
    inspireHit("1", "New-style identity", NEW_STYLE),
    inspireHit("2", "Old-style identity", OLD_STYLE),
    inspireHit("3", "Versioned prefixed identity", { arxiv_eprints: [{ value: "arXiv:2512.01836v3" }], dois: [{ value: "not-a-doi" }] }),
    inspireHit("4", "No identity"),
  ]));
  assert.deepEqual(parsed.invalidHitIndexes, []); assert.equal(parsed.hits.length, 4);
  assert.equal(parsed.hits[0].arxivId, "2405.06179"); assert.equal(parsed.hits[0].doi, "10.1103/physrevd.110.014001");
  assert.equal(parsed.hits[1].arxivId, "hep-ph/0605123"); assert.equal("doi" in parsed.hits[1], false);
  assert.equal(parsed.hits[2].arxivId, "2512.01836", "prefix and version are stripped to the exact base identifier"); assert.equal("doi" in parsed.hits[2], false);
  assert.equal("arxivId" in parsed.hits[3], false); assert.equal("doi" in parsed.hits[3], false);
  for (const hit of parsed.hits) { assert.equal(hit.url, `https://inspirehep.net/literature/${hit.providerRecordId}`); assert.equal(hit.accessLevel, "abstract"); }
});

test("retrieveLiveLiterature attaches arxivId/doi to abstract document records only, never to the raw search record", async () => {
  const result = await injected({ inspire: inspireBody([inspireHit("1", "Identified comparator", NEW_STYLE), inspireHit("2", "Unidentified comparator")]), arxiv: atomFeed("") },
    [{ id: "Q1", provider: "inspire" }]);
  assert.equal(result.receipt.observations[0].status, "hits");
  assert.equal(result.receipt.observations[0].hits[0].arxivId, "2405.06179"); assert.equal(result.receipt.observations[0].hits[0].doi, "10.1103/physrevd.110.014001");
  const search = result.evidenceRecords.filter(record => record.category === "literature_search");
  const documents = result.evidenceRecords.filter(record => record.category === "literature_document");
  assert.equal(search.length, 1); assert.equal(documents.length, 2);
  assert.equal("arxivId" in search[0], false); assert.equal("doi" in search[0], false);
  assert.equal(documents[0].arxivId, "2405.06179"); assert.equal(documents[0].doi, "10.1103/physrevd.110.014001");
  assert.equal(documents[0].sourceUrl, "https://inspirehep.net/literature/1");
  assert.equal("arxivId" in documents[1], false); assert.equal("doi" in documents[1], false);
  assert.equal(documents[0].acquisition, "injected_test_not_live");
});

test("an arXiv-URL hit derives its base arxivId from the entry URL without inventing a DOI", async () => {
  const result = await injected({ inspire: inspireBody([]), arxiv: atomFeed(atomEntry("2512.01836v3")) }, [{ id: "A1", provider: "arxiv" }]);
  assert.equal(result.receipt.observations[0].status, "hits");
  assert.equal("arxivId" in result.receipt.observations[0].hits[0], false, "the Atom parser itself carries the identity in the entry URL, not a provider field");
  const documents = result.evidenceRecords.filter(record => record.category === "literature_document");
  assert.equal(documents.length, 1);
  assert.equal(documents[0].sourceUrl, "https://arxiv.org/abs/2512.01836v3");
  assert.equal(documents[0].arxivId, "2512.01836"); assert.equal("doi" in documents[0], false);
  assert.equal("arxivId" in result.evidenceRecords.find(record => record.category === "literature_search")!, false);
});

test("admission still verifies a legacy stored receipt whose hits and records predate arxivId/doi", async () => {
  const live = receiptShape(await injected({ inspire: inspireBody([inspireHit("1", "Identified comparator", NEW_STYLE), inspireHit("2", "Old comparator", OLD_STYLE)]), arxiv: atomFeed("") },
    [{ id: "Q1", provider: "inspire" }]));
  const current = stored(structuredClone(live));
  assert.deepEqual(admittedLiveLiteratureReceipts(current.artifacts).map(item => item.id), [current.root.id], "a current receipt with identities is admitted");
  const legacy = structuredClone(live);
  for (const hit of legacy.receipt.observations[0].hits) { delete hit.arxivId; delete hit.doi; }
  for (const record of legacy.evidenceRecords) { delete record.arxivId; delete record.doi; }
  assert.ok(legacy.receipt.observations[0].hits.every(hit => !("arxivId" in hit) && !("doi" in hit)));
  const data = stored(legacy);
  assert.deepEqual(admittedLiveLiteratureReceipts(data.artifacts).map(item => item.id), [data.root.id]);
});

test("admission rejects a stored receipt whose hit title or stored identity differs from the exact response", async () => {
  const live = receiptShape(await injected({ inspire: inspireBody([inspireHit("1", "Identified comparator", NEW_STYLE)]), arxiv: atomFeed("") }, [{ id: "Q1", provider: "inspire" }]));
  const retitled = structuredClone(live);
  retitled.receipt.observations[0].hits[0].title = "A different stored title";
  assert.deepEqual(admittedLiveLiteratureReceipts(stored(retitled).artifacts), []);
  const relabelled = structuredClone(live);
  relabelled.receipt.observations[0].hits[0].arxivId = "9999.99999";
  assert.deepEqual(admittedLiveLiteratureReceipts(stored(relabelled).artifacts), [], "a present but wrong stored identity is not a legacy omission");
  const dropped = structuredClone(live);
  dropped.evidenceRecords = dropped.evidenceRecords.filter(record => record.category !== "literature_document");
  assert.deepEqual(admittedLiveLiteratureReceipts(stored(dropped).artifacts), [], "the returned abstract must still be supplied");
});

const upload = (fileName: string, mediaType: SourcePackageUpload["mediaType"], text: string, role?: SourcePackageUpload["role"]): SourcePackageUpload =>
  ({ fileName, mediaType, contentBase64: Buffer.from(text).toString("base64"), ...(role ? { role } : {}) });

test("supportingInputDependencies ignores \\input of an x-tex support member but still flags non-TeX supporting figure/data members", () => {
  const style = upload("epsf.sty", "application/x-tex", "% epsf support macros, no paper prose", "supporting");
  const cls = upload("elsarticle.cls", "application/x-tex", "% class file", "supporting");
  const main = (body: string) => upload("main.tex", "application/x-tex", String.raw`\documentclass{article}` + "\n" + body + "\n" + String.raw`\begin{document}q=2r\end{document}`, "source");
  assert.deepEqual(supportingInputDependencies([main(String.raw`\input{epsf.sty}` + "\n" + String.raw`\input{elsarticle.cls}`), style, cls]), []);
  const table = upload("data/table1.csv", "text/csv", "r,q\n3,6\n", "supporting");
  const figure = upload("figures/fig1.json", "application/json", '{"figure":"not read"}', "supporting");
  const flagged = supportingInputDependencies([main(String.raw`\input{epsf.sty}` + "\n" + String.raw`\input{data/table1.csv}` + "\n" + String.raw`\include{figures/fig1.json}`), style, table, figure]);
  assert.equal(flagged.length, 2, flagged.join("\n"));
  assert.match(flagged[0], /main\.tex: \\input references inventory-only supporting member data\/table1\.csv/);
  assert.match(flagged[1], /main\.tex: \\include references inventory-only supporting member figures\/fig1\.json/);
  assert.ok(flagged.every(issue => !issue.includes("epsf.sty")), "the x-tex support member never appears as an omitted dependency");
  assert.deepEqual(supportingInputDependencies([main(String.raw`\input{data/table1.csv}`), style]), [], "an \\input of a file that is not an uploaded supporting member is not this guard's concern");
  assert.deepEqual(supportingInputDependencies([main(String.raw`% \input{data/table1.csv}`), table]), [], "commented references are not dependencies");
});
