// Reference access levels (implementation plan M13a item 3; design M13a Part C, R12, V4; decisions D18, D20-D22): the references of the
// current manuscript (a .bib, a \bibitem list of a .tex or apsrev .bbl, a Markdown manuscript's References section) matched by arXiv
// identifier and DOI with the task's records (saved search results, originals and their extracted text, reading records, the materials
// of sent requests, acquire operations and the user's tool requests, and in a linked run its inherited records), each with the highest
// level its records reach. Constructed records in the shapes the engine and the tools write (synthetic identifiers; the shapes of the
// first real run's cases, never its text), plus one task whose records the real source tools wrote (an injected transport). The
// round trip of the search listing format itself is in tools.sources.test.ts; the section of the records summary is in
// recordsSummary.test.ts; the table of FP-MS05 is in render.manuscript.test.ts.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { gzipSync } from "node:zlib";
import type { ReadingRecord } from "../../src/lightweight/provenance.js";
import {
  ACCESS_LEVELS, arxivIdentifier, doiIdentifier, identifiersInText, matchManuscriptReferences, NO_REFERENCE_LIST, NOT_MATCHED_CHINESE, REFERENCE_ACCESS_EXPLANATION, REFERENCE_ROWS,
  referenceAccessMarkdown, referencesOf, type ReadingLine, type ReferenceAccessReport, type ReferenceRow,
} from "../../src/lightweight/referenceMatch.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { tar, toolsFixture } from "./helpers/sourceFixtures.js";
import { newTask, tempDirectory } from "./helpers/taskFixture.js";

const AT = "2026-10-04T10:00:00.000Z";
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const CALL = (n: number) => `call-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const lineCount = (text: string) => text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
const [NOT_MATCHED, METADATA_ONLY, WITH_ABSTRACT, NOT_OBTAINED, IN_HAND, PART_SUPPLIED, ALL_SUPPLIED] = ACCESS_LEVELS;
// Compile-time check: a reading record as provenance.ts writes it is a record this module reads (its type is not imported there).
const READING_SHAPE: ReadingLine = {} as ReadingRecord;
void READING_SHAPE;

/** Records of a constructed task, in the shapes the engine and the tools write them. */
class Records {
  private fileIds = 0;
  private readonly rounds = new Map<string, { position: number; executable: boolean; tool: string }[]>();
  constructor(readonly root: string) {}

  async write(relative: string, content: string | Buffer): Promise<string> {
    const file = path.join(this.root, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content);
    return sha(content);
  }
  async line(relative: string, value: unknown): Promise<void> {
    await fs.mkdir(path.dirname(path.join(this.root, relative)), { recursive: true });
    await fs.appendFile(path.join(this.root, relative), `${JSON.stringify(value)}\n`);
  }
  /** Writes a file and registers it in run/files.jsonl. */
  async register(relative: string, content: string | Buffer, details: Record<string, unknown>): Promise<string> {
    const digest = await this.write(relative, content);
    await this.line("run/files.jsonl", { schemaVersion: 1, event: "registered", fileId: `file-00000000-0000-4000-8000-${String(++this.fileIds).padStart(12, "0")}`, path: relative, requestedBy: "model",
      originalName: path.posix.basename(relative), mediaType: "text/plain", bytes: Buffer.byteLength(content), sha256: digest, at: AT, ...details });
    return digest;
  }
  /** A saved search result in the listing format of tools/sources.ts hitLines. */
  async listing(tag: string, provider: "arxiv" | "inspire", records: { arxiv?: string; record?: string; doi?: string; abstract?: string }[], options: { mode?: string; under?: string } = {}): Promise<string> {
    const lines = [`# ${provider === "arxiv" ? "arXiv" : "INSPIRE"} search results`, "", "Query: synthetic", "Request: https://example.invalid/query", `Obtained: ${AT} in task lw-synthetic`,
      `Records: ${records.length}; metadata and abstracts as the index returned them, not full text.`, ""];
    records.forEach((record, index) => lines.push(`## ${index + 1}. Synthetic record ${index + 1}`,
      `${[record.arxiv ? `arXiv ${record.arxiv}` : `record ${record.record}`, record.doi ? `DOI ${record.doi}` : ""].filter(Boolean).join(" · ")} · https://example.invalid/record/${index + 1}`,
      "Authors: Synthetic Author (2021)", record.abstract ? `Abstract: ${record.abstract}` : "Abstract: (none returned)", ""));
    const relative = `${options.under ?? ""}sources/search-${provider}-${tag}/results.md`;
    await this.register(relative, `${lines.join("\n").replace(/\n+$/, "")}\n`, { origin: "retrieved", operation: { opId: `${CALL(90)}-op-01`, tool: "search" },
      retrieval: { mode: options.mode ?? "injected_test", url: "https://export.arxiv.org/api/query?search_query=synthetic", obtainedAt: AT, representation: "search results (metadata and abstracts)" } });
    return relative;
  }
  /**
   * An arXiv original as acquire keeps it and the text files extracted from it (registered by the same operation). registered: only the
   * first n of them are registered, their fileCount still the number produced (an extraction cut short by a stop or a failed write).
   */
  async original(directory: string, url: string, texts: { name: string; text: string }[],
    options: { kind?: "TeX source" | "PDF"; bytes?: string; status?: "complete" | "partial"; opId?: string; registered?: number } = {}) {
    const kind = options.kind ?? "TeX source";
    const name = kind === "PDF" ? "paper.pdf" : "source.tar.gz";
    const opId = options.opId ?? `${CALL(91)}-op-${directory.length % 90 + 10}`;
    const original = `${directory}/${name}`;
    const originalSha = await this.register(original, options.bytes ?? `SYNTHETIC ORIGINAL OF ${url}`, { origin: "retrieved", operation: { opId, tool: "acquire" },
      retrieval: { mode: "injected_test", url, obtainedAt: AT, representation: kind } });
    const files = [];
    for (const text of texts.slice(0, options.registered ?? texts.length)) {
      const relative = `${directory}/text/${text.name}`;
      const representation = kind === "PDF" ? "pdf_text" : /\.(?:tex|ltx|bib|bbl|sty)$/.test(text.name) ? "tex_source" : "plain_text";
      const digest = await this.register(relative, text.text, { origin: "extracted_from_source", operation: { opId, tool: "acquire" },
        extraction: { from: original, fromSha256: originalSha, representation, location: `member ${text.name}`, extractor: "synthetic", status: options.status ?? "complete", fileCount: texts.length } });
      files.push({ path: relative, sha256: digest, lines: lineCount(text.text) });
    }
    return { original, originalSha, files };
  }
  async read(file: { path: string; sha256: string; lines: number }, record: Partial<ReadingRecord> = {}, relative = "run/reading.jsonl"): Promise<void> {
    await this.line(relative, { schemaVersion: 1, at: AT, path: file.path, sha256: file.sha256, bytes: 1, totalLines: file.lines, startLine: 1, endLine: file.lines,
      representation: "text", opId: `${CALL(92)}-op-01`, requestedBy: "model", ...record });
  }
  /** A call with its materials (inputs.json), sent unless said otherwise. */
  async call(n: number, entries: Record<string, unknown>[], meta: Record<string, unknown> = {}, under = ""): Promise<void> {
    const callId = CALL(n);
    await this.write(`${under}calls/${callId}/meta.json`, JSON.stringify({ schemaVersion: 1, callId, stageId: "derivation_review", channel: "api", status: "received", history: [],
      model: { id: "synthetic-model" }, author: { kind: "api", declared: false }, requestShape: "full", preparedAt: AT, definitionVersion: "0.7.0", definitionContentSha256: "0".repeat(64),
      releaseFingerprint: "0".repeat(64), ...meta }));
    await this.write(`${under}calls/${callId}/inputs.json`, JSON.stringify({ schemaVersion: 1, callId, stageId: "derivation_review", requestShape: "full", entries }));
  }
  /** An acquire operation of a call, with its result, as the engine records it (tool-round.json and ops/NN.json). */
  async acquire(n: number, url: string, outcome: string, files?: string[], under = ""): Promise<string> {
    const callId = CALL(n);
    const entries = this.rounds.get(`${under}${callId}`) ?? [];
    const position = entries.length + 1;
    entries.push({ position, executable: true, tool: "acquire" });
    this.rounds.set(`${under}${callId}`, entries);
    await this.write(`${under}calls/${callId}/tool-round.json`, JSON.stringify({ schemaVersion: 1, callId, stageId: "literature_survey", segments: [], at: AT, blockForms: [], entries, outsidePath: "", offeredTools: [], notes: [] }));
    const opId = `${callId}-op-${String(position).padStart(2, "0")}`;
    await this.write(`${under}calls/${callId}/ops/${String(position).padStart(2, "0")}.json`, JSON.stringify({ schemaVersion: 1, opId, callId, stageId: "literature_survey", position, tool: "acquire",
      params: { url }, status: "result_saved", history: [], result: { outcome, summary: "synthetic", ...(files ? { files } : {}) } }));
    return opId;
  }
  /** A manuscript file (as a stage would hold it). */
  manuscript(name: string, text: string): Promise<string> { return this.write(`stages/23-manuscript_review/files/${name}`, text).then(() => `stages/23-manuscript_review/files/${name}`); }
  match(files: readonly string[]): Promise<ReferenceAccessReport> { return matchManuscriptReferences({ root: this.root, manuscriptFiles: files, now: AT }); }
}

const records = async (t: TestContext) => new Records(await tempDirectory(t));

test("M13a whole review: invalid arXiv suffixes never borrow the access level of a valid identifier prefix", async t => {
  const r = await records(t);
  await r.listing("identifier-boundary", "arxiv", [{ arxiv: "2101.00012", abstract: "A constructed abstract." }]);
  const malformed = ["arXiv:2101.0001234", "https://arxiv.org/abs/2101.0001234", "arXiv:2101.00012v2extra",
    "https://arxiv.org/pdf/2101.00012_extra", "arXiv:hep-th/99010012"];
  for (const text of malformed) assert.deepEqual(identifiersInText(text).arxiv, [], text);
  const file = await r.manuscript("refs.bib", bib({ malformed: "note={arXiv:2101.0001234}" }));
  assert.equal((await r.match([file])).rows[0].level, NOT_MATCHED);
  for (const text of ["arXiv:2101.00012v2.", "https://arxiv.org/pdf/2101.00012.pdf", "https://arxiv.org/abs/2101.00012?download=1"])
    assert.equal(identifiersInText(text).arxiv[0]?.key, "2101.00012", text);
});

test("M13a whole review: a DOI field keeps inner semicolons and commas instead of matching a different suffix", async t => {
  const r = await records(t);
  await r.listing("doi-punctuation", "inspire", [
    { doi: "10.1000/alpha;beta", abstract: "A constructed abstract." },
    { doi: "10.1000/gamma,delta", abstract: "Another constructed abstract." },
  ]);
  const file = await r.manuscript("refs.bib", bib({ semicolon: "doi={10.1000/alpha;beta}", comma: "doi={10.1000/gamma,delta}" }));
  const report = await r.match([file]);
  assert.deepEqual(report.rows.map(row => row.level), [WITH_ABSTRACT, WITH_ABSTRACT]);
  assert.deepEqual(referencesOf("refs.bib", await fs.readFile(path.join(r.root, file), "utf8")).map(row => row.identifiers.dois.map(item => item.key)),
    [["10.1000/alpha;beta"], ["10.1000/gamma,delta"]]);
});

test("M13a whole review: percent-encoded DOI separators are recognized in URL and free-text reference entries", async t => {
  const r = await records(t);
  await r.listing("doi-encoded", "inspire", [{ doi: "10.1000/encoded", abstract: "A constructed abstract." }]);
  for (const text of ["https://doi.org/10.1000%2Fencoded", "doi:10.1000%2fencoded", "10.1000%2Fencoded"])
    assert.equal(identifiersInText(text).dois[0]?.key, "10.1000/encoded", text);
  for (const [name, text] of [
    ["refs.bib", bib({ encoded: "url={https://doi.org/10.1000%2Fencoded}" })],
    ["refs.md", "# A constructed manuscript\n\n## References\n\nA constructed note, https://doi.org/10.1000%2Fencoded.\n"],
  ]) {
    const report = await r.match([await r.manuscript(name, text)]);
    assert.equal(report.rows[0].level, WITH_ABSTRACT, name);
  }
  assert.deepEqual(referencesOf("refs.bbl", "\\begin{thebibliography}{1}\n\\bibitem{encoded} doi:10.1000%2Fencoded.\n\\end{thebibliography}\n")[0].identifiers.dois, [],
    "an unescaped percent in TeX starts a comment; do not decode identifiers out of comments");
});

const rowOf = (report: ReferenceAccessReport, label: string): ReferenceRow => {
  const row = report.rows.find(item => item.label === label);
  assert.ok(row, `a row ${label} in ${report.rows.map(item => item.label).join(", ")}`);
  return row;
};
const levels = (report: ReferenceAccessReport) => Object.fromEntries(report.rows.map(row => [row.label, row.level]));
const bib = (entries: Record<string, string>) => Object.entries(entries).map(([key, fields]) => `@article{${key}, title = {Title of ${key}}${fields ? `, ${fields}` : ""}}`).join("\n\n");

test("identifiers (design Part C): arXiv identifiers checked by the application's parser, compared by base identifier in lower case with an old-style subject class left out and the version apart (one identifier per paper, the versions written kept); DOIs without their address or prefix, percent-decoded, BibTeX braces and \\_ undone (in free text too), trailing punctuation and unopened brackets trimmed; free text gives addresses, arXiv: prefixes, old-style identifiers of a known archive and DOIs, never a bare new-style number", () => {
  assert.deepEqual(arxivIdentifier("arXiv:2101.00011v2"), { key: "2101.00011", version: "v2", written: "arXiv:2101.00011v2" });
  assert.deepEqual(arxivIdentifier("ARXIV: 2101.00011")?.key, "2101.00011");
  assert.deepEqual(arxivIdentifier("https://arxiv.org/abs/2101.00011v3"), { key: "2101.00011", version: "v3", written: "https://arxiv.org/abs/2101.00011v3" });
  assert.deepEqual(arxivIdentifier("https://arxiv.org/pdf/2101.00011.pdf")?.key, "2101.00011");
  assert.deepEqual(arxivIdentifier("2101.00011 [hep-ph]")?.key, "2101.00011");
  assert.deepEqual(arxivIdentifier("hep-th/9901001")?.key, "hep-th/9901001");
  assert.deepEqual(arxivIdentifier("math.GT/0309136"), { key: "math/0309136", version: null, written: "math.GT/0309136" }, "the subject class is not part of the identifier");
  assert.deepEqual(arxivIdentifier("Math.GT/0309136V1"), { key: "math/0309136", version: "v1", written: "Math.GT/0309136V1" });
  for (const invalid of ["2113.00011", "2101.123", "2101.0001234", "hep-th/99010", "not an identifier", "https://example.org/abs/2101.00011"]) assert.equal(arxivIdentifier(invalid), null, invalid);

  assert.deepEqual(doiIdentifier("https://doi.org/10.1007/JHEP09(2010)073."), { key: "10.1007/jhep09(2010)073", written: "https://doi.org/10.1007/JHEP09(2010)073." }, "inner brackets kept, the full stop trimmed");
  assert.equal(doiIdentifier("doi:10.1103/PhysRevD.1.000002")?.key, "10.1103/physrevd.1.000002");
  assert.equal(doiIdentifier("http://dx.doi.org/10.1103/PhysRevD.1.000002")?.key, "10.1103/physrevd.1.000002");
  assert.equal(doiIdentifier("10.1007%2FJHEP09%282010%29073")?.key, "10.1007/jhep09(2010)073", "percent-encoding read");
  assert.equal(doiIdentifier("{10.1000/AB\\_CD}")?.key, "10.1000/ab_cd", "BibTeX braces and \\_ undone");
  assert.equal(doiIdentifier("10.1000/xyz),")?.key, "10.1000/xyz", "an unopened closing bracket and a comma trimmed");
  assert.equal(doiIdentifier("10.1000/a(b)")?.key, "10.1000/a(b)");
  for (const invalid of ["11.1000/x", "10.12/x", "10.1000", "doi:", "a DOI"]) assert.equal(doiIdentifier(invalid), null, invalid);

  const found = identifiersInText("See 10.48550/arXiv.2101.00012 and arXiv: 2101.00013 [hep-th], https://arxiv.org/pdf/2101.00014v1.pdf and hep-lat/0601001; "
    + "page 1234.5678, a bare 2101.00015 and Phys. Rev. D 95, 054504, DOI 10.1103/PhysRevD.95.054504.");
  assert.deepEqual(found.arxiv.map(item => `${item.key}${item.version ?? ""}`).sort(), ["2101.00012", "2101.00013", "2101.00014v1", "hep-lat/0601001"],
    "addresses, arXiv: prefixes, an old-style identifier of a known archive and arXiv's DOI; not the bare number or the page");
  assert.deepEqual(found.dois.map(item => item.key), ["10.1103/physrevd.95.054504"]);
  assert.deepEqual(identifiersInText("unknown/0601001 and xhep-th/0601001").arxiv, [], "an old-style identifier of no known archive, or inside a word, is not taken from free text");

  // One identifier per paper by its comparison key: the same paper written with and without a version (or with two) is one identifier
  // that keeps the versions written.
  assert.deepEqual(referencesOf("refs.bib", "@article{same, title={Same}, eprint={2101.00202v2}, url={https://arxiv.org/abs/2101.00202}}")[0].identifiers,
    { arxiv: [{ key: "2101.00202", version: "v2", written: "2101.00202v2" }], dois: [] });
  assert.deepEqual(identifiersInText("https://arxiv.org/abs/2101.00203, https://arxiv.org/abs/2101.00203v3 and arXiv:2101.00203v2").arxiv,
    [{ key: "2101.00203", version: null, written: "2101.00203", otherVersions: ["v3", "v2"] }]);
  // A \_ inside a DOI in free text (\doibase, a \bibitem, a .bib url field, a Markdown entry) is part of it.
  assert.deepEqual(identifiersInText("\\doibase 10.1000/ab\\_cd and https://doi.org/10.1000/ef\\_gh.").dois.map(item => [item.key, item.written]),
    [["10.1000/ab_cd", "10.1000/ab\\_cd"], ["10.1000/ef_gh", "10.1000/ef\\_gh."]]);
  assert.deepEqual(referencesOf("refs.bib", "@article{u, title={U}, url={https://doi.org/10.1000/ij\\_kl}}")[0].identifiers.dois.map(item => item.key), ["10.1000/ij_kl"]);
  assert.deepEqual(referencesOf("paper.tex", "\\begin{thebibliography}{1}\n\\bibitem{b} B. Author, doi:10.1000/mn\\_op.\n\\end{thebibliography}\n")[0].identifiers.dois.map(item => item.key), ["10.1000/mn_op"]);
  assert.deepEqual(referencesOf("draft.md", "# T\n\n## Abstract\n\nA.\n\n## References\n\n[1] C. Author, https://doi.org/10.1000/qr\\_st\n")[0].identifiers.dois.map(item => item.key), ["10.1000/qr_st"]);
});

test("entries: a .bib by its entries (eprint with or without archivePrefix, arXiv: prefix, old-style and subject-class forms, arxivid, url, note, doi in every written form; another archive prefix is not arXiv; @comment and @string skipped; an unclosed entry is left out without an error); a \\bibitem list of a .tex (comments and the text outside it never read) and of an apsrev .bbl (\\Eprint, \\doibase, an [{…}] label); a Markdown References section numbered as its PDF numbers it", () => {
  const bibText = [
    "@comment{ @article{inside, eprint = {2101.00099}} }",
    "@string{jhep = \"JHEP\"}",
    "@article{alpha, title = {An {Alpha} Paper}, eprint = {2101.00021v2}, archivePrefix = {arXiv}, primaryClass = {hep-th}}",
    "@article{beta, title = \"Beta\", eprint = \"arXiv:2101.00022\", doi = {10.1103/PhysRevD.1.000002}}",
    "@article{gamma, title = {Gamma}, eprint = {hep-lat/0601003}}",
    "@article{delta, title = {Delta}, arxivid = {math.GT/0309136}}",
    "@misc{epsilon, title = {Epsilon}, url = {https://arxiv.org/abs/2101.00025}, note = {doi: 10.1007/JHEP09(2010)073}}",
    "@article{zeta, title = {Zeta}, doi = {https://doi.org/10.1000/ZETA\\_X}}",
    "@article{eta, title = {Eta}, eprint = {1234}, eprinttype = {hal}}",
    "@article{theta, title = {Theta}, journal = jhep # \" Lett.\", pages = {073}, year = 2010}",
    "@article{kappa, title = {Kappa}, eprint = 2101.00030}",
    "@article{iota, title = {Unclosed {brace}, eprint = {2101.00029}",
  ].join("\n\n");
  const fromBib = referencesOf("refs.bib", bibText);
  const ids = (label: string) => { const reference = fromBib.find(item => item.label === label)!; return [...reference.identifiers.arxiv.map(item => `${item.key}${item.version ?? ""}`), ...reference.identifiers.dois.map(item => item.key)]; };
  assert.deepEqual(fromBib.map(item => item.label), ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "kappa"], "in file order; comment, string and the unclosed entry left out");
  assert.deepEqual(ids("alpha"), ["2101.00021v2"]);
  assert.deepEqual(ids("beta"), ["2101.00022", "10.1103/physrevd.1.000002"]);
  assert.deepEqual(ids("gamma"), ["hep-lat/0601003"]);
  assert.deepEqual(ids("delta"), ["math/0309136"]);
  assert.deepEqual(ids("epsilon"), ["2101.00025", "10.1007/jhep09(2010)073"]);
  assert.deepEqual(ids("zeta"), ["10.1000/zeta_x"]);
  assert.deepEqual(ids("eta"), [], "an eprint of another archive is not an arXiv identifier");
  assert.deepEqual(ids("theta"), []);
  assert.deepEqual(ids("kappa"), ["2101.00030"], "a bare value of an eprint field is an identifier");
  assert.equal(fromBib[0].text, "An Alpha Paper");

  const tex = ["\\documentclass{revtex4-2}", "\\begin{document}", "See arXiv:2101.00041 in the text.",
    "\\begin{thebibliography}{2}", "\\bibitem{first} A. Author, a title, arXiv:2101.00042 [hep-ph].", "% \\bibitem{commented} arXiv:2101.00049",
    "\\bibitem[Second(2020)]{second} B. Author, Phys. Rev. D, doi:10.1103/PhysRevD.2.2. % not arXiv:2101.00048", "100\\% of a sentence stays.",
    "\\end{thebibliography}", "\\end{document}", ""].join("\n");
  const fromTex = referencesOf("paper.tex", tex);
  assert.deepEqual(fromTex.map(item => [item.label, item.identifiers.arxiv.map(id => id.key).join(), item.identifiers.dois.map(id => id.key).join()]),
    [["first", "2101.00042", ""], ["second", "", "10.1103/physrevd.2.2"]], "the text outside the list and the comments (a commented \\bibitem, a comment after an entry) are not read");
  assert.equal(fromTex[1].text, "B. Author, Phys. Rev. D, doi:10.1103/PhysRevD.2.2. 100\\% of a sentence stays.", "an escaped % is not a comment; the comment after the entry is gone");
  const bbl = ["\\begin{thebibliography}{2}%", "\\makeatletter", "\\providecommand \\@ifxundefined [1]{\\@ifx{#1\\undefined}}", "\\makeatother",
    "\\bibitem [{\\citenamefont {Author}(2021)}]{key21}%", "  \\BibitemOpen", "  \\bibfield  {author} {\\bibinfo {author} {\\bibfnamefont {A.}~\\bibnamefont {Author}},\\ }\\href {https://doi.org/10.1103/PhysRevD.3.3} {\\bibfield  {journal} {\\bibinfo  {journal} {Phys. Rev. D}\\ }\\textbf {\\bibinfo {volume} {3}},\\ \\bibinfo {pages} {3} (\\bibinfo {year} {2021})},\\ \\Eprint {https://arxiv.org/abs/2101.00043} {arXiv:2101.00043 [hep-th]} \\BibitemShut {NoStop}%",
    "\\bibitem [{\\citenamefont {Other}(2019)}]{key19}%", "  \\BibitemOpen \\doibase 10.1007/JHEP09(2010)073 \\BibitemShut {NoStop}%", "\\end{thebibliography}%", ""].join("\n");
  const fromBbl = referencesOf("paper.bbl", bbl);
  assert.deepEqual(fromBbl.map(item => [item.label, item.identifiers.arxiv.map(id => id.key).join(), item.identifiers.dois.map(id => id.key).join()]),
    [["key21", "2101.00043", "10.1103/physrevd.3.3"], ["key19", "", "10.1007/jhep09(2010)073"]]);

  const markdown = ["# A constructed manuscript", "", "## Abstract", "", "Constructed.", "", "## Introduction", "", "Cites arXiv:2101.00051 in the text [@r1].", "", "## References", "",
    "[r1] A. Author, arXiv:2101.00052.", "", "[2] B. Author, https://doi.org/10.1000/md.2", "", "- C. Author, no identifier.", ""].join("\n");
  const fromMarkdown = referencesOf("draft.md", markdown);
  assert.equal(manuscriptFromMarkdown(markdown).bibliography.length, 3);
  assert.deepEqual(fromMarkdown.map(item => [item.label, item.identifiers.arxiv.map(id => id.key).join(), item.identifiers.dois.map(id => id.key).join()]),
    [["Ref. 1 (r1)", "2101.00052", ""], ["Ref. 2", "", "10.1000/md.2"], ["Ref. 3", "", ""]], "numbered as the PDF numbers them (reference-i); the citation in the text is not an entry");
});

test("qualified Markdown reference access uses exactly the PDF list, never its introductory or trailing access notes", async t => {
  const r = await records(t);
  const source = "# Neutral manuscript\n\n## References and access qualifications\n\nAcquisition of arXiv:2101.00051 is not support.\n\n[1] First reference, arXiv:2101.00052.\n[2] Second reference, doi:10.1000/example.\n\nA postscript mentioning arXiv:2101.00053 is not an entry.";
  const file = await r.manuscript("draft.md", source);
  const entries = referencesOf("draft.md", source);
  assert.deepEqual(entries.map(entry => [entry.label, entry.identifiers.arxiv.map(item => item.key), entry.identifiers.dois.map(item => item.key)]),
    [["Ref. 1", ["2101.00052"], []], ["Ref. 2", [], ["10.1000/example"]]]);
  const report = await r.match([file]);
  assert.equal(report.entries, 2);
  assert.ok(!report.notes.includes(NO_REFERENCE_LIST));
  assert.deepEqual(report.rows.map(row => row.level), [NOT_MATCHED, NOT_MATCHED], "recognition alone grants no acquisition, reading or scientific-support status");
  assert.equal(manuscriptFromMarkdown(source).bibliography.length, report.entries);
  const adjacentExample = "# T\n\n## References and notes\n\n[1] Actual arXiv:2101.00052.\n~~~example\n[2] Literal arXiv:2101.00053.\n~~~\nUnlabelled DOI:10.1000/note.";
  assert.deepEqual(referencesOf("example.md", adjacentExample).map(entry => entry.identifiers),
    [{ arxiv: [arxivIdentifier("2101.00052")!], dois: [] }], "a fence can interrupt an entry without a blank line, but its example identifiers must remain notes");
});

test("decision D20, one case per level: not matched (no identifier; no record names it); a search record without and with an abstract; an acquisition attempted that obtained nothing (a model's and a user's); full text in hand with none of its text supplied; part of its text supplied (k of n TeX files complete, m in part); all its text files supplied (two ranges and a find that together cover each file)", async t => {
  const r = await records(t);
  const listing = await r.listing("t1", "arxiv", [{ arxiv: "2101.00061v1" }, { arxiv: "2101.00062v1", abstract: "A synthetic abstract." }, { arxiv: "2101.00063v1", abstract: "Another one." }]);
  await r.acquire(70, "2101.00063", "not_obtained");
  await r.line("service/user-tools.jsonl", { schemaVersion: 1, operationId: "user-op-1", at: AT, origin: "user", tool: "acquire", params: { url: "https://arxiv.org/abs/2101.00068" }, status: "failed", summary: "synthetic" });
  await r.line("service/user-tools.jsonl", { schemaVersion: 1, operationId: "user-op-2", at: AT, origin: "user", tool: "acquire", params: { url: "2101.00069" }, status: "not_executed", summary: "synthetic" });
  await r.original("sources/acquire-2101.00064v1-t2", "https://arxiv.org/src/2101.00064v1", [{ name: "0001-main.tex", text: "a\nb\nc\n" }, { name: "0002-refs.bib", text: "@misc{x}\n" }]);
  const part = await r.original("sources/acquire-2101.00065v1-t3", "https://arxiv.org/src/2101.00065v1", [{ name: "0001-main.tex", text: "a\nb\nc\nd\n" }, { name: "0002-sec.tex", text: "e\nf\n" }]);
  await r.read(part.files[0], { startLine: 1, endLine: 2 });
  // Decision D20 (b): a paper split into a main file and a section file it reads by \input, with only the main file supplied whole, is "part".
  const split = await r.original("sources/acquire-2101.00060v1-t5", "https://arxiv.org/src/2101.00060v1",
    [{ name: "0001-main.tex", text: "\\begin{document}\n\\input{sec}\n\\end{document}\n" }, { name: "0002-sec.tex", text: "Body.\n" }]);
  await r.read(split.files[0]);
  // Its .bib is registered with it (an extraction is whole when each file it produced is registered, of any representation).
  const all = await r.original("sources/acquire-2101.00066v1-t4", "https://arxiv.org/src/2101.00066v1",
    [{ name: "0001-main.tex", text: "a\nb\nc\nd\n" }, { name: "0002-sec.tex", text: "e\nf\n" }, { name: "0003-refs.bib", text: "@misc{y}\n" }]);
  await r.read(all.files[0], { startLine: 1, endLine: 2 });
  await r.read(all.files[0], { startLine: 3, endLine: 4 });
  await r.read(all.files[1], { startLine: undefined, endLine: undefined, find: "e", searchedLines: { start: 1, end: 2 }, suppliedLines: [1, 2] });
  const refs = await r.manuscript("refs.bib", bib({ none: "", meta: "eprint = {2101.00061}", abstract: "eprint = {2101.00062}", attempted: "eprint = {2101.00063}", user: "eprint = {2101.00068}",
    notExecuted: "eprint = {2101.00069}", inHand: "eprint = {2101.00064}", part: "eprint = {2101.00065}", all: "eprint = {2101.00066v1}", unknown: "eprint = {2101.00067}", split: "eprint = {2101.00060}" }));
  const report = await r.match([refs]);
  assert.deepEqual(levels(report), { none: NOT_MATCHED, meta: METADATA_ONLY, abstract: WITH_ABSTRACT, attempted: NOT_OBTAINED, user: NOT_OBTAINED, notExecuted: NOT_MATCHED, inHand: IN_HAND,
    part: PART_SUPPLIED, all: ALL_SUPPLIED, unknown: NOT_MATCHED, split: PART_SUPPLIED });
  assert.match(rowOf(report, "split").facts[0], /: 1 of 2 TeX files complete, 0 in part$/, "the main file whole does not make the paper's text all supplied");
  assert.deepEqual(rowOf(report, "none").facts, ["the entry writes no arXiv identifier or DOI"]);
  assert.deepEqual(rowOf(report, "none").identifiers, []);
  assert.deepEqual(rowOf(report, "unknown").facts, ["no record of this task names it"]);
  assert.deepEqual(rowOf(report, "meta").facts, [`1 search record (0 with abstract): ${listing}`]);
  assert.match(rowOf(report, "attempted").facts.join("; "), new RegExp(`acquisition attempted without result: ${CALL(70)}-op-01 not_obtained; 1 search record \\(1 with abstract\\)`));
  assert.match(rowOf(report, "user").facts.join("; "), /acquisition attempted without result: user-op-1 \(user request\) failed/);
  assert.match(rowOf(report, "inHand").facts.join("; "), /^TeX source sources\/acquire-2101\.00064v1-t2\/source\.tar\.gz: 0 of 1 TeX files complete, 0 in part; obtained v1$/, "the .bib is not part of its text");
  assert.match(rowOf(report, "part").facts.join("; "), /0 of 2 TeX files complete, 1 in part/);
  assert.match(rowOf(report, "all").facts.join("; "), /2 of 2 TeX files complete, 0 in part; cited v1; obtained v1/);
  assert.equal(report.withoutIdentifier, 1);
  assert.deepEqual(Object.entries(report.counts).filter(([, n]) => n), [[NOT_MATCHED, 3], [METADATA_ONLY, 1], [WITH_ABSTRACT, 1], [NOT_OBTAINED, 2], [IN_HAND, 1], [PART_SUPPLIED, 2], [ALL_SUPPLIED, 1]]);
  const markdown = referenceAccessMarkdown(report);
  assert.ok(markdown.startsWith(`${REFERENCE_ACCESS_EXPLANATION}\n\n11 rows for the 11 entries of ${refs} (BibTeX, 11 entries); by level: not matched 3 (1 without an arXiv identifier or DOI); `), markdown.slice(0, 400));
  assert.match(markdown, /\| Reference \| Entry \| Identifiers \| Access in this task's records \| Records \|/);
  assert.match(markdown, /\n\| none \| Title of none \| — \| not matched \| the entry writes no arXiv identifier or DOI \|\n/);
  assert.match(markdown, /\n\| all \| Title of all \| arXiv 2101\.00066v1 \| full text, all its text files supplied \| TeX source /);
});

test("decision D18 (b), what counts as supplied: a file a sent request carried complete (a prepared call, or one withheld after it was marked sent, did not supply it; path_only did not; in part makes it in part); read_file and the previews of acquire and extract_source by the model, by the file's sha256 (never a reading of earlier bytes, a hex reading, a find that showed no line, or a reading the user asked for); a line cut where it was shown is in part; a partial extraction, or one cut short (fewer files registered than it produced), is never all; a PDF's text", async t => {
  const r = await records(t);
  const one = async (id: string, texts = [{ name: "0001-main.tex", text: "a\nb\nc\n" }], options: Parameters<Records["original"]>[3] = {}) =>
    r.original(`sources/acquire-${id}-t`, `https://arxiv.org/src/${id}`, texts, options);
  const sent = await one("2101.00071");
  await r.call(1, [{ role: "source_file", path: sent.files[0].path, delivery: "provided", bytes: 6, sha256: sent.files[0].sha256, level: 2 }]);
  const prepared = await one("2101.00072");
  await r.call(2, [{ role: "source_file", path: prepared.files[0].path, delivery: "provided", bytes: 6, sha256: prepared.files[0].sha256 }], { status: "prepared" });
  await r.call(3, [{ role: "source_file", path: prepared.files[0].path, delivery: "provided", bytes: 6, sha256: prepared.files[0].sha256 }], { status: "sent", notSent: true });
  const notCounted = await one("2101.00073");
  await r.call(4, [{ role: "source_file", path: notCounted.files[0].path, delivery: "path_only", bytes: 6, sha256: notCounted.files[0].sha256 }]);
  await r.read(notCounted.files[0], { representation: "hex", totalLines: null, startLine: undefined, endLine: undefined, byteRanges: [{ start: 0, end: 6 }] });
  await r.read(notCounted.files[0], { startLine: undefined, endLine: undefined, find: "zzz", searchedLines: { start: 1, end: 3 }, suppliedLines: [] });
  const stale = await one("2101.00074");
  await r.read({ ...stale.files[0], sha256: sha("earlier bytes of the file\n") });
  const byUser = await one("2101.00075");
  await r.read(byUser.files[0], { requestedBy: "user" });
  const preview = await one("2101.00076");
  await r.read(preview.files[0], { suppliedBy: "acquire" });
  const inPart = await one("2101.00077");
  await r.call(5, [{ role: "source_file", path: inPart.files[0].path, delivery: "partial", bytes: 6, sha256: inPart.files[0].sha256, ranges: [{ start: 0, end: 2, label: "head" }], fileType: "text" }]);
  const cut = await one("2101.00078");
  await r.read(cut.files[0], { cutLines: [2] });
  const partial = await one("2101.00079", undefined, { status: "partial" });
  await r.read(partial.files[0]);
  const pdf = await r.original("sources/acquire-2101.00080-t", "https://arxiv.org/pdf/2101.00080v1", [{ name: "pdf-text.txt", text: "----- PDF page 1 of 1 -----\ntext\n" }], { kind: "PDF" });
  await r.read(pdf.files[0]);
  const binary = await one("2101.00081");
  await r.call(6, [{ role: "source_file", path: binary.files[0].path, delivery: "partial", bytes: 6, sha256: binary.files[0].sha256, ranges: [{ start: 0, end: 2, label: "hex" }], fileType: "binary" }]);
  // An extraction cut short (a stop or a failed write between two of its files: status complete, fewer files registered than its
  // fileCount): the section file it never registered could be read by \input, so the main file supplied whole is not all.
  const cutShort = await one("2101.00082", [{ name: "0001-main.tex", text: "\\begin{document}\n\\input{sec}\n\\end{document}\n" }, { name: "0002-sec.tex", text: "Body.\n" }], { registered: 1 });
  await r.read(cutShort.files[0]);
  await one("2101.00083", [{ name: "0001-refs.bib", text: "@misc{z}\n" }, { name: "0002-main.tex", text: "a\n" }], { registered: 1 });
  const ids = ["2101.00071", "2101.00072", "2101.00073", "2101.00074", "2101.00075", "2101.00076", "2101.00077", "2101.00078", "2101.00079", "2101.00080", "2101.00081", "2101.00082", "2101.00083"];
  const report = await r.match([await r.manuscript("refs.bib", bib(Object.fromEntries(ids.map(id => [`r${id.slice(-2)}`, `eprint = {${id}}`]))))]);
  assert.deepEqual(levels(report), { r71: ALL_SUPPLIED, r72: IN_HAND, r73: IN_HAND, r74: IN_HAND, r75: IN_HAND, r76: ALL_SUPPLIED, r77: PART_SUPPLIED, r78: PART_SUPPLIED, r79: PART_SUPPLIED,
    r80: ALL_SUPPLIED, r81: IN_HAND, r82: PART_SUPPLIED, r83: IN_HAND });
  assert.match(rowOf(report, "r79").facts[0], /1 of 1 TeX files complete, 0 in part \(its extraction is partial\)/);
  assert.match(rowOf(report, "r82").facts[0], /: 1 of 1 TeX files complete, 0 in part \(its extraction was cut short: 1 of 2 files registered\)$/);
  assert.match(rowOf(report, "r83").facts[0], /: no TeX files among the files extracted from it \(its extraction was cut short: 1 of 2 files registered\)$/);
  assert.match(rowOf(report, "r80").facts[0], /^PDF sources\/acquire-2101\.00080-t\/paper\.pdf: 1 of 1 PDF text files complete, 0 in part/);
  assert.match(rowOf(report, "r71").facts.join("; "), /version obtained not recorded/, "an address without a version");
});

test("cooperative no-answer attempts preserve supplied-source coverage without claiming a reading; old not-sent calls remain excluded", async t => {
  const r = await records(t);
  const add = async (id: string, meta: Record<string, unknown>, n: number) => {
    const original = await r.original(`sources/acquire-${id}-capacity`, `https://arxiv.org/src/${id}`, [{ name: "0001-main.tex", text: "synthetic source\n" }]);
    await r.call(n, [{ role: "source_file", path: original.files[0].path, delivery: "provided", bytes: 17, sha256: original.files[0].sha256 }], meta);
  };
  await add("2101.00901", { status: "no_response_confirmed", confirmedFailure: { kind: "author_no_answer" } }, 1);
  await add("2101.00902", { status: "no_response_confirmed", notSent: true, confirmedFailure: { kind: "not_sent" } }, 2);
  await add("2101.00903", { status: "no_response_confirmed" }, 3);
  const report = await r.match([await r.manuscript("refs.bib", bib({ cooperative: "eprint={2101.00901}", notSent: "eprint={2101.00902}", unbound: "eprint={2101.00903}" }))]);
  assert.deepEqual(levels(report), { cooperative: ALL_SUPPLIED, notSent: IN_HAND, unbound: IN_HAND });
  assert.equal(await fs.stat(path.join(r.root, "run/reading.jsonl")).then(() => true, () => false), false, "supplying a request does not invent a read receipt");
});

test("one original by its bytes (the shapes of the first real run, synthetic): two acquisitions of the same bytes, one from an address without a version, are one original whose lines supplied under either path count together and whose version comes from either; an acquisition that named the bytes already kept adds the version its request named", async t => {
  const r = await records(t);
  const bytes = "SYNTHETIC ORIGINAL SHARED BY TWO ADDRESSES";
  const first = await r.original("sources/acquire-2101.00091-t1", "https://arxiv.org/src/2101.00091", [{ name: "0001-main.tex", text: "a\nb\nc\nd\n" }], { bytes, opId: `${CALL(93)}-op-01` });
  const second = await r.original("sources/acquire-2101.00091v2-t2", "https://arxiv.org/src/2101.00091v2", [{ name: "0001-main.tex", text: "a\nb\nc\nd\n" }], { bytes, opId: `${CALL(93)}-op-02` });
  assert.equal(first.originalSha, second.originalSha);
  await r.read(first.files[0], { startLine: 1, endLine: 2 });
  await r.read(second.files[0], { startLine: 3, endLine: 4 });
  const named = await r.original("sources/acquire-2101.00092-t3", "https://arxiv.org/src/2101.00092", [{ name: "0001-main.tex", text: "only\n" }]);
  await r.acquire(71, "2101.00092v1", "completed", [named.original, "tool-receipts/x/http.json"]);
  const report = await r.match([await r.manuscript("refs.bib", bib({ merged: "eprint = {2101.00091}", named: "eprint = {2101.00092v1}" }))]);
  assert.equal(rowOf(report, "merged").level, ALL_SUPPLIED, "the two ranges were read under two paths of the same bytes");
  assert.match(rowOf(report, "merged").facts.join("; "), /^TeX source sources\/acquire-2101\.00091-t1\/source\.tar\.gz \+1 more: 1 of 1 TeX files complete, 0 in part; obtained v2$/);
  assert.equal(rowOf(report, "named").level, IN_HAND);
  assert.match(rowOf(report, "named").facts.join("; "), /cited v1; obtained v1$/, "the version from the acquisition that named the kept bytes");
});

test("DOI matching: a DOI alone is linked through a search record that lists it with an arXiv identifier (linked via); when the entry writes its own arXiv identifier, another one listed with its DOI is stated and not used for the level; a DOI listed without an arXiv identifier is a search record of its own", async t => {
  const r = await records(t);
  const inspire = await r.listing("t9", "inspire", [{ arxiv: "2101.00101", doi: "10.1000/linked.1", abstract: "Synthetic." }, { record: "77", doi: "10.1000/nolink.2" }]);
  const linked = await r.original("sources/acquire-2101.00101v1-t", "https://arxiv.org/src/2101.00101v1", [{ name: "0001-main.tex", text: "x\n" }]);
  await r.read(linked.files[0]);
  const report = await r.match([await r.manuscript("refs.bib", bib({ byDoi: "doi = {10.1000/LINKED.1}", conflict: "eprint = {2101.00102}, doi = {10.1000/linked.1}", recordOnly: "doi = {https://doi.org/10.1000/NoLink.2}" }))]);
  assert.equal(rowOf(report, "byDoi").level, ALL_SUPPLIED);
  assert.match(rowOf(report, "byDoi").facts.join("; "), new RegExp(`^DOI linked to arXiv 2101\\.00101 via ${inspire.replaceAll(".", "\\.")}; TeX source `));
  assert.equal(rowOf(report, "conflict").level, WITH_ABSTRACT, "the other paper's full text does not raise the level");
  assert.match(rowOf(report, "conflict").facts.join("; "), new RegExp(`${inspire.replaceAll(".", "\\.")} lists this DOI with arXiv 2101\\.00101, not the entry's \\(not used for the level\\)`));
  assert.equal(rowOf(report, "recordOnly").level, METADATA_ONLY);
});

test("not matched (charter 8: 未能匹配): an entry with no identifier, and a paper that appears only in the bibliography or text of another paper the tools obtained and supplied; without any reference list one sentence says so and the manuscript's text is not searched", async t => {
  const r = await records(t);
  const other = await r.original("sources/acquire-2101.00111v1-t", "https://arxiv.org/src/2101.00111v1",
    [{ name: "0001-main.tex", text: "See arXiv:2101.00112.\n" }, { name: "0002-ref.bib", text: "@article{cited, eprint = {2101.00112}}\n" }]);
  for (const file of other.files) await r.read(file);
  await r.listing("t10", "arxiv", [{ arxiv: "2101.00041v1", abstract: "In the text of the manuscript only." }]);
  const report = await r.match([await r.manuscript("refs.bib", bib({ citedElsewhere: "eprint = {2101.00112}", plain: "journal = {A Journal}" }))]);
  assert.deepEqual(levels(report), { citedElsewhere: NOT_MATCHED, plain: NOT_MATCHED });
  const tex = await r.manuscript("paper.tex", "\\documentclass{revtex4-2}\n\\begin{document}\nAs arXiv:2101.00041 shows.\n\\end{document}\n");
  const md = await r.manuscript("paper.md", "# Title\n\n## Abstract\n\nSee arXiv:2101.00041.\n");
  const none = await r.match([tex, md]);
  assert.deepEqual([none.rows, none.sources], [[], []]);
  assert.equal(referenceAccessMarkdown(none), `${REFERENCE_ACCESS_EXPLANATION}\n\n${NO_REFERENCE_LIST}\n`);
  assert.match(referenceAccessMarkdown(report, { chinese: true }), new RegExp(`by level: ${NOT_MATCHED_CHINESE} \\(not matched\\) 2 \\(1 without an arXiv identifier or DOI\\)\\.[\\s\\S]*\\| ${NOT_MATCHED_CHINESE} \\(not matched\\) \\|`),
    "decision D22: the plan's Chinese label first where the reader asks for it");
  assert.doesNotMatch(referenceAccessMarkdown(report), new RegExp(NOT_MATCHED_CHINESE), "the request's text is English");
});

test("a linked run: the registered files its inheritance list names, the reading records cut at its boundary (and an earlier lineage's), and the inherited calls' materials and acquire operations count, said to be in the origin task; an extraction the list holds only in part is never all", async t => {
  const r = await records(t);
  // Registered as the origin registered them (paths in inherited/ here), then listed in the inheritance list as linkedRun.ts writes it.
  const listing = await r.listing("o1", "arxiv", [{ arxiv: "2101.00121v1", abstract: "Synthetic." }], { under: "inherited/" });
  const original = await r.original("inherited/sources/acquire-2101.00122v1-o2", "https://arxiv.org/src/2101.00122v1", [{ name: "0001-main.tex", text: "a\nb\n" }]);
  // An extraction of which the inheritance list holds only the main file (its section file was set aside in the origin, so not inherited).
  const listedInPart = await r.original("inherited/sources/acquire-2101.00124v1-o3", "https://arxiv.org/src/2101.00124v1",
    [{ name: "0001-main.tex", text: "\\begin{document}\n\\input{sec}\n\\end{document}\n" }, { name: "0002-sec.tex", text: "Body.\n" }]);
  const registeredFiles = (await fs.readFile(path.join(r.root, "run/files.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line) as Record<string, unknown>)
    .filter(line => line.path !== listedInPart.files[1].path)
    .map(line => ({ ...line, addedAt: line.at, status: "in_use", unusedAt: null, originPath: String(line.path).replace(/^inherited\//, ""), registeredInTask: "lw-origin" }));
  await fs.rm(path.join(r.root, "run/files.jsonl"));
  await r.write("inherited/inheritance.json", JSON.stringify({ schemaVersion: 1, kind: "autophysicist-lightweight-inheritance", inheritedStages: [], registeredFiles }));
  // Read in the origin (its reading records cut at the boundary) and in a task earlier in its lineage, under the origin's paths.
  const read = { ...original.files[0], path: original.files[0].path.replace(/^inherited\//, "") };
  await r.read(read, { startLine: 1, endLine: 1 }, "inherited/run/reading.jsonl");
  await r.read(read, { startLine: 2, endLine: 2 }, "inherited/earlier/lw-earlier/run/reading.jsonl");
  await r.acquire(72, "2101.00123", "not_obtained", undefined, "inherited/");
  await r.read({ ...listedInPart.files[0], path: listedInPart.files[0].path.replace(/^inherited\//, "") }, {}, "inherited/run/reading.jsonl");
  const report = await r.match([await r.manuscript("refs.bib", bib({ searched: "eprint = {2101.00121}", obtained: "eprint = {2101.00122}", attempted: "eprint = {2101.00123}",
    listedInPart: "eprint = {2101.00124}" }))]);
  assert.deepEqual(levels(report), { searched: WITH_ABSTRACT, obtained: ALL_SUPPLIED, attempted: NOT_OBTAINED, listedInPart: PART_SUPPLIED });
  assert.match(rowOf(report, "listedInPart").facts[0],
    /\(in the origin task\): 1 of 1 TeX files complete, 0 in part \(1 of the 2 files its extraction produced are in the inheritance list\), counting text supplied in the origin task$/);
  assert.match(rowOf(report, "searched").facts.join("; "), new RegExp(`1 search record \\(1 with abstract, 1 in the origin task\\): ${listing.replaceAll(".", "\\.")}`));
  assert.match(rowOf(report, "obtained").facts.join("; "), /\(in the origin task\): 1 of 1 TeX files complete, 0 in part, counting text supplied in the origin task/);
  assert.match(rowOf(report, "attempted").facts.join("; "), new RegExp(`${CALL(72)}-op-01 not_obtained in the origin task`));
  // Without the inheritance list nothing of inherited/ counts (a task that is not a linked run has no inherited/ records).
  await fs.rm(path.join(r.root, "inherited/inheritance.json"));
  assert.deepEqual(levels(await r.match(report.manuscriptFiles)), { searched: NOT_MATCHED, obtained: NOT_MATCHED, attempted: NOT_MATCHED, listedInPart: NOT_MATCHED });
});

test("the table (design Part C): the first column is \"Ref. i\" or the key (a key that does not begin with a letter or digit is written after \"key\", so no row begins with \"[\"); no <br>; long cells cut with a pointer to the records; rows beyond the bound counted; an entry naming several papers has a row per identifier (one paper with and without a version is one row); a key listed by an earlier file, or by an earlier entry of the same file, is listed once and the note says which; files that hold no reference list, a manuscript file that cannot be read and a saved search result whose bytes changed are named; the same records give the same bytes", async t => {
  const r = await records(t);
  const listing = await r.listing("t11", "arxiv", [{ arxiv: "2101.00131v1" }]);
  await fs.appendFile(path.join(r.root, listing), "changed after it was registered\n");
  const many = Object.fromEntries(Array.from({ length: REFERENCE_ROWS + 3 }, (_, index) => [`k${index}`, ""]));
  const refs = await r.manuscript("refs.bib", `@article{[odd, title={An odd key}}\n\n@article{*star, title={${"long ".repeat(60)}}}\n\n${bib(many)}`);
  const bbl = await r.manuscript("paper.bbl", "\\begin{thebibliography}{3}\n\\bibitem{k0} Again.\n\\bibitem{K1} Again, other case.\n\\bibitem{two} arXiv:2101.00132 and arXiv:2101.00133.\n\\end{thebibliography}\n");
  const report = await r.match([refs, bbl, "stages/23-manuscript_review/files/figure.png", "stages/23-manuscript_review/files/missing.bib"]);
  assert.deepEqual(report.rows.slice(0, 2).map(row => row.label), ["key [odd", "key *star"]);
  assert.deepEqual(report.rows.slice(-2).map(row => row.label), ["two (identifier 1 of 2)", "two (identifier 2 of 2)"]);
  assert.equal(report.entries, REFERENCE_ROWS + 3 + 2 + 1);
  assert.deepEqual(report.sources.map(source => [source.file, source.entries]), [[refs, REFERENCE_ROWS + 5], [bbl, 1]]);
  assert.ok(report.notes.includes("2 entries whose key an earlier file of the manuscript lists already are listed once, from that file."), report.notes.join(" | "));
  assert.ok(report.notes.includes("Files of the manuscript not read for references (not a .bib, .tex, .ltx, .bbl or Markdown file): stages/23-manuscript_review/files/figure.png."));
  assert.ok(report.notes.some(note => note.startsWith(`${listing} is not the bytes its registration names`)));
  assert.deepEqual(report.unreadable, ["stages/23-manuscript_review/files/missing.bib (the file does not exist)"]);
  const markdown = referenceAccessMarkdown(report);
  const rows = markdown.split("\n").filter(line => line.startsWith("| ") && !line.startsWith("| Reference") && !line.startsWith("| ---"));
  assert.equal(rows.length, REFERENCE_ROWS);
  assert.ok(rows.every(line => !/^\| [[*]/.test(line)), "no row begins with [ or *");
  assert.doesNotMatch(markdown, /<br/i);
  assert.match(markdown, /\| key \*star \| \(refs\.bib\) long long [^|]*… \|/, "a long entry shortened");
  assert.match(markdown, new RegExp(`The other ${report.rows.length - REFERENCE_ROWS} rows are not listed here; the entries are in ${refs.replaceAll(".", "\\.")}, ${bbl.replaceAll(".", "\\.")}\\.`));
  assert.match(markdown, /These records could not be read, so what they hold is missing above: stages\/23-manuscript_review\/files\/missing\.bib \(the file does not exist\)\./);
  assert.match(markdown, /\n\| k0 \| \(refs\.bib\) Title of k0 \| — \| not matched \|/, "with two files each row names its file");
  assert.deepEqual(report.rows.slice(-1).map(row => [row.text, row.identifiers]), [["arXiv:2101.00132 and arXiv:2101.00133.", ["arXiv 2101.00133"]]]);
  const again = await r.match([refs, bbl, "stages/23-manuscript_review/files/figure.png", "stages/23-manuscript_review/files/missing.bib"]);
  assert.equal(referenceAccessMarkdown(again), markdown, "the same records give the same bytes");
  // One paper written with and without a version is one row (rows per identifier only for distinct identifiers).
  const same = await r.match([await r.manuscript("same.bib", "@article{same, title={Same}, eprint={2101.00202v2}, url={https://arxiv.org/abs/2101.00202}}\n")]);
  assert.deepEqual(same.rows.map(row => [row.label, row.identifiers]), [["same", ["arXiv 2101.00202v2"]]]);
  // A key a file repeats of its own earlier entry (the same key, or one that differs only in case) is listed once, from the first entry,
  // and the note says so of that file, naming the key left out; it never says an earlier file listed it (review fix, part C minor).
  const dupBib = await r.manuscript("dup.bib", "@article{Alpha, title={First alpha}}\n\n@article{alpha, title={Second alpha}}\n\n@article{beta, title={First beta}}\n\n@article{beta, title={Second beta}}\n");
  const dupBbl = await r.manuscript("dup.bbl", "\\begin{thebibliography}{3}\n\\bibitem{x} First x.\n\\bibitem{x} Second x.\n\\bibitem{BETA} Beta again.\n\\end{thebibliography}\n");
  const repeats = await r.match([dupBib, dupBbl]);
  assert.deepEqual(repeats.rows.map(row => [row.label, row.text]), [["Alpha", "First alpha"], ["beta", "First beta"], ["x", "First x."]]);
  // (The task's other records add their own notes after these: the saved search result changed above.)
  assert.deepEqual(repeats.notes.slice(0, 3), [
    "1 entry whose key an earlier file of the manuscript lists already is listed once, from that file.",
    `2 entries repeat keys listed earlier in the same file (${dupBib}) and are listed once, as BibTeX uses the first; left out: alpha, beta.`,
    `1 entry repeats a key listed earlier in the same file (${dupBbl}) and is listed once, from the first entry; left out: x.`,
  ]);
  const alone = await r.match([dupBib]);
  assert.ok(!alone.notes.some(note => note.includes("earlier file")), alone.notes.join(" | "));
  assert.match(referenceAccessMarkdown(alone), /2 entries repeat keys listed earlier in the same file \(stages\/23-manuscript_review\/files\/dup\.bib\) and are listed once, as BibTeX uses the first; left out: alpha, beta\./);
  // A cell cut by length points to the records.
  const facts = { ...report.rows[0], facts: ["x".repeat(400)] };
  assert.match(referenceAccessMarkdown({ ...report, rows: [facts] }), /x… \[cut here; the records are in run\/files\.jsonl, run\/reading\.jsonl, calls\/\*\/inputs\.json and calls\/\*\/ops\/\] \|/);
});

test("records the real source tools wrote (injected transport): an arXiv search, an acquisition of a TeX source whose preview shows its main text from \\begin{document}, then read_file of each TeX file; the levels follow each step", async t => {
  const { root } = await newTask(t);
  const archive = gzipSync(tar([
    { name: "main.tex", content: "\\documentclass{article}\n% synthetic\n\\begin{document}\n\\input{sections/intro}\nText.\n\\end{document}\n" },
    { name: "sections/intro.tex", content: "\\section{Intro}\nIntroduction line.\n" },
  ]));
  const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>2</opensearch:totalResults>`
    + "<entry><id>https://arxiv.org/abs/2101.00141v1</id><title>One</title><summary>An abstract.</summary></entry><entry><id>https://arxiv.org/abs/2101.00142v1</id><title>Two</title><summary></summary></entry></feed>";
  const f = await toolsFixture(t, url => (url.includes("export.arxiv.org") ? { body: atom } : { body: archive }));
  assert.equal((await f.run(root, "search", { provider: "arxiv", query: "all:synthetic" })).outcome, "completed");
  const r = new Records(root);
  const manuscript = await r.manuscript("refs.bib", bib({ one: "eprint = {arXiv:2101.00141}", two: "eprint = {2101.00142}" }));
  const step = async () => levels(await r.match([manuscript]));
  assert.deepEqual(await step(), { one: WITH_ABSTRACT, two: METADATA_ONLY });
  const acquired = await f.run(root, "acquire", { url: "2101.00141v1" });
  assert.equal(acquired.outcome, "completed", acquired.summary);
  assert.deepEqual(await step(), { one: PART_SUPPLIED, two: METADATA_ONLY }, "the preview showed the main text from its \\begin{document} line");
  for (const file of acquired.files!.filter(item => item.endsWith(".tex"))) assert.equal((await f.run(root, "read_file", { path: file })).outcome, "completed");
  const report = await r.match([manuscript]);
  assert.deepEqual(levels(report), { one: ALL_SUPPLIED, two: METADATA_ONLY });
  assert.match(rowOf(report, "one").facts.join("; "), /2 of 2 TeX files complete, 0 in part; obtained v1; 1 search record \(1 with abstract\)/);
});
