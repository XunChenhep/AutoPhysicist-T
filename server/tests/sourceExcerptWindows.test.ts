import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildPublicDataSourceRelevantExcerpt,
  formatSourceExcerptBundleAsLatex,
  persistDecodedPublicSourceTextFiles,
  publicDataCandidateArxivRecordIdentity,
  publicDataCandidateHepDataRecordIdentity,
  type PublicDataSearchCandidate,
  type PublicDataSourceExcerpt,
  type PublicDataSourceExcerptNeed,
} from "../src/services/orchestrator.js";
import {
  SOURCE_DATA_EXCERPT_HEURISTIC_CHARS_PER_ENTRY,
  SOURCE_DATA_EXCERPT_HEURISTIC_CHARS_PER_ENTRY_ENV,
  SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_FILE,
  SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_FILE_ENV,
  SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_NEED,
  SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_NEED_ENV,
  SOURCE_EXCERPT_HEURISTIC_WINDOW_KINDS,
  SOURCE_EXCERPT_LOCATOR_WINDOW_KINDS,
  describeSourceExcerptBundleWindowPolicy,
  describeSourceExcerptWindowPolicy,
  groupPublicDataCandidatesByRecordIdentity,
  isSourceExcerptHeuristicScanExcludedFile,
  isSourceExcerptLocatorWindowKind,
  mergeOverlappingSourceWindowTexts,
  planSourceTextPersistence,
  resolveSourceExcerptHeuristicCaps,
  selectSourceExcerptWindows,
  sourceTextPathSegment,
  unionSourceExcerptWindows,
  type SourceExcerptWindow,
} from "../src/services/workflow/sourceExcerptWindows.js";
import type { ResearchDataNeedItem } from "../src/types.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const relayArchive = path.join(repoRoot, "app-data", "live-api", "claude", "done");
const orchestratorText = fs.readFileSync(path.resolve("src/services/orchestrator.ts"), "utf8");
const moduleText = fs.readFileSync(path.resolve("src/services/workflow/sourceExcerptWindows.ts"), "utf8");
const charterText = fs.readFileSync(path.join(repoRoot, "docs/archive/autophysicist-design-charter-v3-2.0.md"), "utf8");

function functionText(name: string): string {
  const patterns = [`\nexport async function ${name}(`, `\nexport function ${name}(`, `\nasync function ${name}(`, `\nfunction ${name}(`];
  for (const pattern of patterns) {
    const start = orchestratorText.indexOf(pattern);
    if (start < 0) continue;
    const end = orchestratorText.indexOf("\n}\n", start);
    assert.ok(end > start, `function ${name} has a closing brace`);
    return orchestratorText.slice(start, end + 3);
  }
  assert.fail(`function ${name} was not found in the orchestrator`);
}

// ---------------------------------------------------------------------------------------
// Fixtures (generic records shaped like the accepted artifacts; no domain vocabulary)
// ---------------------------------------------------------------------------------------

function window(
  fileIndex: number,
  index: number,
  kind: SourceExcerptWindow["kind"],
  text = `${kind} window ${fileIndex}:${index}`,
): SourceExcerptWindow {
  return { fileIndex, fileName: `file-${fileIndex}.tex`, index, kind, text, key: text };
}

function needFixture(id: string, overrides: Partial<ResearchDataNeedItem> = {}): ResearchDataNeedItem {
  return {
    id,
    label: `Input ${id}`,
    purpose: "read the printed parameter table of the record",
    requiredForClaimIds: ["C-1"],
    requiredEvidenceIds: ["E-1"],
    role: "load_bearing",
    inputKind: "literature_evidence",
    provenanceClass: "external",
    expectedFields: ["alpha", "beta"],
    sourceCandidates: [],
    status: "candidate_needs_extraction",
    extractionRoute: "copy the rows",
    validationCheck: "compare the row count",
    fallbackIfMissing: "defer",
    ...overrides,
  };
}

function candidateFixture(
  dataNeedId: string,
  url: string,
  overrides: Partial<PublicDataSearchCandidate> = {},
): PublicDataSearchCandidate {
  return {
    dataNeedId,
    dataNeedLabel: `Input ${dataNeedId}`,
    inputKind: "literature_evidence",
    query: "exact query",
    queryOrigin: "contracted_novelty_obligation" as PublicDataSearchCandidate["queryOrigin"],
    obligationIds: [],
    title: "record title",
    url,
    source: "arXiv direct identifier",
    ...overrides,
  };
}

/**
 * A decoded source bundle: one .tex file with one printed-table block near the top, a cited
 * line, an explicit sourceCandidate phrase, and thirty spaced heuristic token hits; plus a
 * .bbl file that would produce heuristic hits and carries one explicit sourceCandidate phrase.
 */
function decodedBundleFixture(): {
  files: Array<{ name: string; content: string }>;
  citedRawLine: number;
  citedAnchor: string;
  candidatePhrase: string;
  bblCandidatePhrase: string;
  markers: string[];
} {
  const filler = (count: number): string[] => Array.from({ length: count }, () => "filler prose without any hit");
  const lines: string[] = [
    "\\documentclass{article}",
    "\\begin{document}",
    "\\section{Introduction}",
    "\\begin{table}",
    "\\caption{Optimized parameters}",
    "\\begin{tabular}{cc}",
    "alpha & 1.0 \\\\",
    "beta & 2.0 \\\\",
    "\\end{tabular}",
    "\\end{table}",
    ...filler(14),
  ];
  const markers: string[] = [];
  for (let marker = 1; marker <= 30; marker += 1) {
    const text = `alpha marker-${String(marker).padStart(2, "0")} run`;
    markers.push(text);
    lines.push(text, ...filler(7));
  }
  const citedAnchor = "cited-anchor sentence with no hit";
  lines.push(...filler(4));
  const citedRawLine = lines.length + 1;
  lines.push(citedAnchor, ...filler(7));
  const candidatePhrase = "explicit candidate anchor phrase";
  lines.push(candidatePhrase, ...filler(7), "\\end{document}");
  const bblCandidatePhrase = "bibliography candidate anchor phrase";
  const bbl = [
    "\\begin{thebibliography}{9}",
    "\\bibitem{a} alpha entry one",
    "\\bibitem{b} alpha entry two",
    `\\bibitem{c} ${bblCandidatePhrase}`,
    "\\end{thebibliography}",
  ];
  return {
    files: [
      { name: "main.tex", content: lines.join("\n") },
      { name: "refs.bbl", content: bbl.join("\n") },
    ],
    citedRawLine,
    citedAnchor,
    candidatePhrase,
    bblCandidatePhrase,
    markers,
  };
}

// ---------------------------------------------------------------------------------------
// Pure selection: locator windows are never capped, heuristic windows by document order
// ---------------------------------------------------------------------------------------

test("window kinds: three locator kinds and two heuristic kinds", () => {
  assert.deepEqual([...SOURCE_EXCERPT_LOCATOR_WINDOW_KINDS], ["printed_table", "cited_line", "source_candidate"]);
  assert.deepEqual([...SOURCE_EXCERPT_HEURISTIC_WINDOW_KINDS], ["token", "numeric"]);
  for (const kind of SOURCE_EXCERPT_LOCATOR_WINDOW_KINDS) assert.equal(isSourceExcerptLocatorWindowKind(kind), true);
  for (const kind of SOURCE_EXCERPT_HEURISTIC_WINDOW_KINDS) assert.equal(isSourceExcerptLocatorWindowKind(kind), false);
});

test("N locator + M heuristic windows: every locator window stays, heuristic windows are the first cap in document order", () => {
  const windows: SourceExcerptWindow[] = [
    // file 0: 3 locator windows interleaved with 6 heuristic windows
    window(0, 40, "token"),
    window(0, 5, "printed_table"),
    window(0, 10, "token"),
    window(0, 12, "numeric"),
    window(0, 30, "cited_line"),
    window(0, 20, "token"),
    window(0, 50, "source_candidate"),
    window(0, 60, "token"),
    window(0, 70, "numeric"),
    // file 1: 1 locator window and 3 heuristic windows
    window(1, 3, "token"),
    window(1, 1, "token"),
    window(1, 2, "printed_table"),
    window(1, 4, "numeric"),
  ];
  const selection = selectSourceExcerptWindows(windows, { windowsPerFile: 2, windowsPerNeed: 3, charsPerEntry: 100_000 });
  assert.equal(selection.locatorWindows, 4);
  assert.equal(selection.heuristicWindowsTotal, 9);
  assert.equal(selection.heuristicWindowsIncluded, 3);
  assert.equal(selection.windowCapApplied, true);
  // Document order: file 0 index 5 (locator), 10 (token), 12 (numeric), 20 (token -> per-file cap of 2
  // reached, omitted), 30 (locator), 40 (omitted), 50 (locator), 60/70 (omitted); file 1 index 1
  // (token -> per-entry cap of 3 reached), 2 (locator), 3/4 (omitted).
  assert.deepEqual(
    selection.included.map((entry) => `${entry.fileIndex}:${entry.index}:${entry.kind}`),
    ["0:5:printed_table", "0:10:token", "0:12:numeric", "0:30:cited_line", "0:50:source_candidate", "1:1:token", "1:2:printed_table"],
  );
  assert.deepEqual(selection.omittedHeuristicWindowsByFile, { "file-0.tex": 4, "file-1.tex": 2 });
});

test("no cap is recorded when every heuristic window fits", () => {
  const selection = selectSourceExcerptWindows(
    [window(0, 1, "token"), window(0, 2, "printed_table"), window(0, 3, "numeric")],
    { windowsPerFile: 8, windowsPerNeed: 24, charsPerEntry: 24_000 },
  );
  assert.equal(selection.windowCapApplied, false);
  assert.equal(selection.heuristicWindowsIncluded, 2);
  assert.deepEqual(selection.omittedHeuristicWindowsByFile, {});
});

test("the per-entry character budget caps heuristic windows but always admits the first one", () => {
  const big = "x".repeat(500);
  const selection = selectSourceExcerptWindows(
    [window(0, 1, "token", big), window(0, 2, "token", big), window(0, 3, "cited_line", big)],
    { windowsPerFile: 8, windowsPerNeed: 24, charsPerEntry: 100 },
  );
  assert.deepEqual(selection.included.map((entry) => entry.index), [1, 3]);
  assert.equal(selection.windowCapApplied, true);
  const zero = selectSourceExcerptWindows([window(0, 1, "token"), window(0, 2, "printed_table")], {
    windowsPerFile: 0,
    windowsPerNeed: 0,
    charsPerEntry: 0,
  });
  assert.deepEqual(zero.included.map((entry) => entry.kind), ["printed_table"]);
});

test("union across needs: one window per text, a locator kind upgrades a heuristic one, document order kept", () => {
  const union = unionSourceExcerptWindows([
    window(0, 9, "token", "shared window"),
    window(0, 2, "numeric", "early window"),
    window(0, 9, "source_candidate", "shared window"),
    window(0, 9, "token", "shared window"),
    window(1, 0, "token", "other file"),
  ]);
  assert.deepEqual(
    union.map((entry) => `${entry.fileIndex}:${entry.index}:${entry.kind}`),
    ["0:2:numeric", "0:9:source_candidate", "1:0:token"],
  );
  // A heuristic duplicate never downgrades a locator window.
  const kept = unionSourceExcerptWindows([window(0, 1, "cited_line", "w"), window(0, 1, "token", "w")]);
  assert.equal(kept[0].kind, "cited_line");
});

test("bibliography files are excluded from the heuristic scan only", () => {
  assert.equal(isSourceExcerptHeuristicScanExcludedFile("refs.bbl"), true);
  assert.equal(isSourceExcerptHeuristicScanExcludedFile("sections/refs.BIB"), true);
  assert.equal(isSourceExcerptHeuristicScanExcludedFile("main.tex"), false);
  assert.equal(isSourceExcerptHeuristicScanExcludedFile("source"), false);
  assert.equal(isSourceExcerptHeuristicScanExcludedFile("notes.md"), false);
});

test("heuristic caps have finite defaults and non-negative integer environment overrides", () => {
  for (const value of [
    SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_FILE,
    SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_NEED,
    SOURCE_DATA_EXCERPT_HEURISTIC_CHARS_PER_ENTRY,
  ]) {
    assert.ok(Number.isSafeInteger(value) && value > 0 && value < Number.MAX_SAFE_INTEGER, `finite default ${value}`);
  }
  assert.deepEqual(resolveSourceExcerptHeuristicCaps({}), {
    windowsPerFile: SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_FILE,
    windowsPerNeed: SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_NEED,
    charsPerEntry: SOURCE_DATA_EXCERPT_HEURISTIC_CHARS_PER_ENTRY,
  });
  assert.deepEqual(
    resolveSourceExcerptHeuristicCaps({
      [SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_FILE_ENV]: "3",
      [SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_NEED_ENV]: " 0 ",
      [SOURCE_DATA_EXCERPT_HEURISTIC_CHARS_PER_ENTRY_ENV]: "5000",
    }),
    { windowsPerFile: 3, windowsPerNeed: 0, charsPerEntry: 5000 },
  );
  assert.deepEqual(
    resolveSourceExcerptHeuristicCaps({
      [SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_FILE_ENV]: "-1",
      [SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_NEED_ENV]: "many",
      [SOURCE_DATA_EXCERPT_HEURISTIC_CHARS_PER_ENTRY_ENV]: "1.5",
    }),
    resolveSourceExcerptHeuristicCaps({}),
  );
});

test("overlapping window merge is unchanged after the move", () => {
  // Windows sharing at least three boundary lines join; a window contained in another is dropped.
  const merged = mergeOverlappingSourceWindowTexts(["a\nb\nc\nd", "b\nc\nd\ne", "b\nc", "z"]);
  assert.deepEqual(merged, ["a\nb\nc\nd\ne", "z"]);
  assert.deepEqual(mergeOverlappingSourceWindowTexts(["a\nb\nc\nd", "c\nd\ne\nf"]), ["a\nb\nc\nd", "c\nd\ne\nf"]);
  assert.equal(orchestratorText.includes("\nfunction mergeOverlappingSourceWindowTexts("), false);
  assert.ok(orchestratorText.includes("  mergeOverlappingSourceWindowTexts,\n"), "the orchestrator imports the moved helper");
});

// ---------------------------------------------------------------------------------------
// End-to-end excerpt over a decoded bundle (no network)
// ---------------------------------------------------------------------------------------

test("excerpt fixture: locator windows all stay, heuristic windows are capped in document order, the cap is recorded", () => {
  const bundle = decodedBundleFixture();
  const need = needFixture("D1", {
    sourceCandidates: [`see source line ${bundle.citedRawLine} of the record`, bundle.candidatePhrase, bundle.bblCandidatePhrase],
  });
  const needs: PublicDataSourceExcerptNeed[] = [{ input: need, candidate: candidateFixture("D1", "https://arxiv.org/abs/2401.00001") }];
  const result = buildPublicDataSourceRelevantExcerpt(bundle.files, needs, {
    windowsPerFile: 6,
    windowsPerNeed: 8,
    charsPerEntry: 100_000,
  });
  assert.equal(result.locatorMatched, true);
  assert.deepEqual(result.locatorMatchedDataNeedIds, ["D1"]);
  // Thirty spaced marker hits plus the three table lines that also match a token (the caption
  // and the two rows) are the heuristic windows of main.tex; the .bbl contributes none.
  assert.equal(result.heuristicWindowsTotal, 33);
  assert.equal(result.heuristicWindowsIncluded, 6);
  assert.equal(result.windowCapApplied, true);
  assert.deepEqual(result.heuristicScanExcludedFiles, ["refs.bbl"]);
  // Locator windows (printed table, cited line, explicit candidate) survive the cap wherever they sit.
  assert.ok(result.excerpt.includes("\\begin{tabular}{cc}"), "printed-table block kept");
  assert.ok(result.excerpt.includes(bundle.citedAnchor), "cited-line window kept although it sits after the cap");
  assert.ok(result.excerpt.includes(bundle.candidatePhrase), "explicit candidate window kept although it sits last");
  assert.ok(result.excerpt.includes(bundle.bblCandidatePhrase), "the .bbl still receives the locator scan");
  // Heuristic windows: the three table lines then the first three markers in document order, nothing later.
  for (const marker of bundle.markers.slice(0, 3)) assert.ok(result.excerpt.includes(marker), `kept ${marker}`);
  for (const marker of bundle.markers.slice(3)) assert.equal(result.excerpt.includes(marker), false, `capped ${marker}`);
  assert.ok(
    result.excerpt.includes("Source file: main.tex\nRelevant source windows:\n"),
    "the per-file section header is unchanged",
  );
  assert.ok(
    result.excerpt.includes("[27 later heuristic windows omitted by the positional cap; the complete decoded file is persisted at fullTextPaths]"),
    "the cap record names the omitted count",
  );
  assert.ok(result.excerpt.includes("Source file: refs.bbl"), "the .bbl section carries its locator window");
  // Without an explicit candidate phrase the .bbl yields no window at all: its token hits are not scanned.
  const withoutBblLocator = buildPublicDataSourceRelevantExcerpt(
    bundle.files,
    [{ input: needFixture("D1", { sourceCandidates: [bundle.candidatePhrase] }), candidate: needs[0].candidate }],
    { windowsPerFile: 100, windowsPerNeed: 100, charsPerEntry: 1_000_000 },
  );
  assert.equal(withoutBblLocator.excerpt.includes("Source file: refs.bbl"), false);
  assert.equal(withoutBblLocator.excerpt.includes("alpha entry one"), false, "the .bbl heuristic hits are not scanned");
  assert.deepEqual(withoutBblLocator.heuristicScanExcludedFiles, ["refs.bbl"]);
});

test("excerpt fixture: the heuristic-only case keeps the metadata_only gate and records zero locator matches", () => {
  const bundle = decodedBundleFixture();
  const need = needFixture("D2", { purpose: "rows of the record", sourceCandidates: [] });
  const result = buildPublicDataSourceRelevantExcerpt(
    bundle.files,
    [{ input: need, candidate: candidateFixture("D2", "https://arxiv.org/abs/2401.00001") }],
    { windowsPerFile: 8, windowsPerNeed: 24, charsPerEntry: 24_000 },
  );
  assert.equal(result.locatorMatched, false);
  assert.deepEqual(result.locatorMatchedDataNeedIds, []);
  assert.equal(result.heuristicWindowsIncluded, 8);
  assert.equal(result.windowCapApplied, true);
});

test("excerpt fixture: two needs sharing one record union their windows and list every locator-matched D-ID", () => {
  const bundle = decodedBundleFixture();
  const first = needFixture("D1", { sourceCandidates: [bundle.candidatePhrase] });
  const second = needFixture("D2", { purpose: "rows of the record", sourceCandidates: [bundle.bblCandidatePhrase] });
  const result = buildPublicDataSourceRelevantExcerpt(
    bundle.files,
    [
      { input: first, candidate: candidateFixture("D1", "https://arxiv.org/abs/2401.00001") },
      { input: second, candidate: candidateFixture("D2", "https://arxiv.org/abs/2401.00001") },
    ],
    { windowsPerFile: 2, windowsPerNeed: 2, charsPerEntry: 100_000 },
  );
  assert.deepEqual(result.locatorMatchedDataNeedIds, ["D1", "D2"]);
  // The 33 heuristic windows both needs share are one set, not two; the only addition is the
  // cited-anchor line, a token hit in this variant (no need cites its line number here).
  assert.equal(result.heuristicWindowsTotal, 34);
  assert.equal(result.heuristicWindowsIncluded, 2);
  assert.ok(result.excerpt.includes(bundle.candidatePhrase));
  assert.ok(result.excerpt.includes(bundle.bblCandidatePhrase));
});

// ---------------------------------------------------------------------------------------
// Cross-need dedupe by record identity
// ---------------------------------------------------------------------------------------

test("two D-IDs naming the same arXiv id become one group in Data-Need Check order; distinct records stay apart", () => {
  const candidates = [
    candidateFixture("D3", "https://arxiv.org/abs/2401.00001v2"),
    candidateFixture("D1", "https://arxiv.org/abs/2401.00001"),
    candidateFixture("D1", "https://arxiv.org/abs/2401.00001", { title: "second candidate of the same need" }),
    candidateFixture("D2", "https://arxiv.org/abs/2402.00002"),
    candidateFixture("D2", "https://zenodo.org/records/1/latest", { source: "Zenodo public data search" }),
    candidateFixture("D4", "https://arxiv.org/abs/2401.00001", { source: "arXiv keyword search" }),
  ];
  const groups = groupPublicDataCandidatesByRecordIdentity(candidates, publicDataCandidateArxivRecordIdentity, ["D1", "D2", "D3", "D4"]);
  assert.deepEqual(
    groups.map((group) => ({ id: group.identity.id, kind: group.identity.kind, dataNeedIds: group.dataNeedIds })),
    [
      { id: "2401.00001", kind: "arxiv", dataNeedIds: ["D1", "D3"] },
      { id: "2402.00002", kind: "arxiv", dataNeedIds: ["D2"] },
    ],
  );
  assert.equal(groups[0].members.length, 2, "one member per need; the second D1 candidate is not a second fetch");
  assert.equal(groups[0].members[0].dataNeedId, "D1");
  // A non-direct search hit for the same id is not an excerpt candidate (unchanged rule).
  assert.equal(groups[0].dataNeedIds.includes("D4"), false);
});

test("HEPData records group by record id across needs and the table catalog path carries no cap", () => {
  const candidates = [
    candidateFixture("D2", "https://www.hepdata.net/record/ins123456", { source: "HEPData direct URL" }),
    candidateFixture("D1", "https://doi.org/10.17182/hepdata.123456", { source: "HEPData direct identifier" }),
    candidateFixture("D1", "https://doi.org/10.17182/hepdata.999", { source: "HEPData direct identifier" }),
  ];
  const groups = groupPublicDataCandidatesByRecordIdentity(candidates, publicDataCandidateHepDataRecordIdentity, ["D1", "D2"]);
  assert.deepEqual(
    groups.map((group) => ({ id: group.identity.id, dataNeedIds: group.dataNeedIds })),
    [
      { id: "123456", dataNeedIds: ["D1", "D2"] },
      { id: "999", dataNeedIds: ["D1"] },
    ],
  );
  const hepData = functionText("fetchHepDataPublicDataSourceExcerpt");
  assert.ok(hepData.includes("windowCapApplied: false"), "HEPData entries record no cap");
  assert.equal(hepData.includes("selectSourceExcerptWindows("), false, "no window cap touches the table catalog");
  assert.ok(hepData.includes("compactHepDataRecordCatalogForApi(payload)"), "the complete table catalog is still supplied");
  assert.ok(hepData.includes("table directories are not capped"), "the note states the catalog is complete");
});

// ---------------------------------------------------------------------------------------
// Persisted decoded source text
// ---------------------------------------------------------------------------------------

test("the persistence plan sanitizes member paths, keeps names unique, and hashes the exact text", () => {
  assert.equal(sourceTextPathSegment("hep-th/9901001"), "hep-th_9901001");
  assert.equal(sourceTextPathSegment("D-1"), "D-1");
  assert.equal(sourceTextPathSegment(" ..:: "), "unnamed");
  const plan = planSourceTextPersistence("D-1", "2401.00001", [
    { name: "main.tex", content: "alpha\n" },
    { name: "../evil.tex", content: "beta\n" },
    { name: "sections\\intro.tex", content: "gamma\n" },
    { name: "main.tex", content: "delta\n" },
  ]);
  assert.deepEqual(
    plan.map((entry) => entry.relativePath),
    [
      "source-text/D-1/2401.00001/main.tex",
      "source-text/D-1/2401.00001/evil.tex",
      "source-text/D-1/2401.00001/sections/intro.tex",
      "source-text/D-1/2401.00001/main-2.tex",
    ],
  );
  assert.equal(plan[0].sha256, createHash("sha256").update("alpha\n", "utf8").digest("hex"));
  assert.equal(plan[0].chars, 6);
});

test("the decoded source text is written under data-web-search/source-text/<D-ID>/<record>/ with a SHA-256 per file", async (t: TestContext) => {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), "autophysicist-source-text-"));
  t.after(() => fsp.rm(directory, { recursive: true, force: true }));
  const files = [
    { name: "main.tex", content: "alpha\nbeta\n" },
    { name: "refs.bbl", content: "\\bibitem{a} entry\n" },
  ];
  const result = await persistDecodedPublicSourceTextFiles(directory, "D1", "2401.00001", files);
  assert.equal(result.error, undefined);
  assert.equal(result.root, path.join(directory, "source-text", "D1", "2401.00001"));
  assert.deepEqual(
    result.files.map((file) => ({ name: file.name, path: file.path, chars: file.chars })),
    files.map((file) => ({ name: file.name, path: path.join(directory, "source-text", "D1", "2401.00001", file.name), chars: file.content.length })),
  );
  for (const [index, file] of result.files.entries()) {
    const written = await fsp.readFile(file.path, "utf8");
    assert.equal(written, files[index].content, "bytes in, bytes out");
    assert.equal(file.sha256, createHash("sha256").update(written, "utf8").digest("hex"));
  }
  // No directory means no persistence and no error; an unwritable root is reported, not thrown.
  assert.deepEqual(await persistDecodedPublicSourceTextFiles(undefined, "D1", "2401.00001", files), { files: [] });
  const blocker = path.join(directory, "blocked");
  await fsp.writeFile(blocker, "not a directory", "utf8");
  const failed = await persistDecodedPublicSourceTextFiles(blocker, "D1", "2401.00001", files);
  assert.deepEqual(failed.files, []);
  assert.ok(typeof failed.error === "string" && failed.error.length > 0);
});

test("the mechanical note states counts, paths, and the cap policy only", () => {
  const capped = describeSourceExcerptWindowPolicy({
    persistedFileCount: 2,
    persistedRoot: "root/source-text/D1/2401.00001",
    heuristicWindowsTotal: 30,
    heuristicWindowsIncluded: 8,
    windowCapApplied: true,
    heuristicScanExcludedFiles: ["refs.bbl"],
  });
  assert.ok(capped.includes("The complete decoded source text (2 files) is persisted under root/source-text/D1/2401.00001"));
  assert.ok(capped.includes("Heuristic token/numeric windows included: 8 of 30 in document order (positional cap applied; no window was ranked or selected by content)"));
  assert.ok(capped.includes("locator windows (printed table, cited line, source candidate) are never capped."));
  assert.ok(capped.includes("Bibliography files excluded from the heuristic scan only: refs.bbl."));
  const failed = describeSourceExcerptWindowPolicy({
    persistedFileCount: 0,
    persistenceError: "EACCES",
    heuristicWindowsTotal: 0,
    heuristicWindowsIncluded: 0,
    windowCapApplied: false,
    heuristicScanExcludedFiles: [],
  });
  assert.ok(failed.includes("could not be persisted (EACCES); the e-print bytes are not retained after this call."));
  assert.equal(failed.includes("cap applied"), false);
  assert.equal(failed.includes("Bibliography"), false);
});

test("the excerpt LaTeX report lists every D-ID of a shared entry, the full-text paths, and the heuristic counts", () => {
  const excerpt: PublicDataSourceExcerpt = {
    dataNeedId: "D1",
    dataNeedLabel: "Input D1",
    dataNeedIds: ["D1", "D2"],
    dataNeedLabels: ["Input D1", "Input D2"],
    title: "record title",
    url: "https://arxiv.org/abs/2401.00001",
    source: "arXiv direct identifier",
    arxivId: "2401.00001",
    status: "excerpted",
    note: "note",
    excerpt: "window text",
    fullTextPaths: ["C:\\ws\\source-text\\D1\\2401.00001\\main.tex"],
    heuristicWindowsTotal: 30,
    heuristicWindowsIncluded: 8,
    windowCapApplied: true,
  };
  const tex = formatSourceExcerptBundleAsLatex("Title", "Note", [excerpt]);
  assert.ok(tex.includes("\\subsection*{D1, D2: Input D1}"));
  assert.ok(tex.includes("\\textbf{Full text:}"));
  assert.ok(tex.includes("\\textbf{Heuristic windows:} 8 of 30 (positional cap applied)\\par"));
  assert.ok(tex.includes("\\begin{verbatim}\nwindow text\n\\end{verbatim}"));
  // A legacy-shaped entry (no new fields) renders exactly as before.
  const legacy = formatSourceExcerptBundleAsLatex("Title", "Note", [
    { ...excerpt, dataNeedIds: undefined, dataNeedLabels: undefined, fullTextPaths: undefined, heuristicWindowsTotal: undefined, heuristicWindowsIncluded: undefined, windowCapApplied: undefined },
  ]);
  assert.ok(legacy.includes("\\subsection*{D1: Input D1}"));
  assert.equal(legacy.includes("Full text"), false);
  assert.equal(legacy.includes("Heuristic windows"), false);
});

// ---------------------------------------------------------------------------------------
// Orchestrator wiring, the dead parameter, the prompt envelope
// ---------------------------------------------------------------------------------------

test("the dead per-need character parameter is gone and the caps are wired into the excerpt scan", () => {
  assert.equal(orchestratorText.includes("SOURCE_DATA_EXCERPT_PER_NEED_MAX_CHARS"), false);
  const verbatim = functionText("sourceExcerptVerbatimBlock");
  assert.equal(verbatim.includes("void maxChars"), false);
  assert.ok(verbatim.startsWith("\nfunction sourceExcerptVerbatimBlock(value: string): string {"));
  assert.equal(functionText("formatSourceExcerptBundleAsLatex").includes("perExcerptMaxChars"), false);
  const scan = functionText("buildPublicDataSourceRelevantExcerpt");
  assert.ok(scan.includes("isSourceExcerptHeuristicScanExcludedFile(file.name)"));
  assert.ok(scan.includes("const tokenHit = heuristicScanEnabled && tokens.some("), "token scan gated by the exclusion");
  assert.ok(scan.includes("heuristicScanEnabled && /[-+]?"), "numeric scan gated by the exclusion");
  assert.ok(scan.includes("const sourceCandidateHit = input.sourceCandidates.some("), "the locator scan is not gated");
  assert.ok(scan.includes("selectSourceExcerptWindows(unionSourceExcerptWindows(taggedWindows), caps)"));
  assert.ok(scan.includes('addWindowText(tableBlock.text, tableBlock.index, "printed_table")'));
  assert.ok(scan.includes('addWindow(cleanedIndex, "cited_line")'));
  assert.ok(scan.includes('? "source_candidate"'));
  const fetchArxiv = functionText("fetchArxivPublicDataSourceExcerpt");
  assert.ok(fetchArxiv.includes("persistDecodedPublicSourceTextFiles(\n      options.sourceTextDirectory,"));
  for (const field of ["fullTextPaths:", "fullTextFiles:", "heuristicWindowsTotal:", "heuristicWindowsIncluded:", "windowCapApplied:", "locatorMatchedDataNeedIds:"]) {
    assert.ok(fetchArxiv.includes(field), `arXiv entry carries ${field}`);
  }
  assert.ok(fetchArxiv.includes("describeSourceExcerptWindowPolicy({"), "the note carries the mechanical sentence");
  const bundle = functionText("buildPublicDataSourceExcerptBundle");
  assert.equal(bundle.split("groupPublicDataCandidatesByRecordIdentity(").length - 1, 2, "arXiv and HEPData candidates are each grouped by record identity");
  const search = functionText("buildPublicDataSearchBundle");
  assert.ok(search.includes("sourceTextDirectory: directoryReady ? directory : undefined,"));
  assert.ok(search.includes("windowPolicy: sourceExcerptWindowPolicy,"), "the excerpt JSON on disk records the policy");
});

test("the Data Auto Acquisition bundle envelope gains only the window policy", () => {
  const start = orchestratorText.indexOf('"Mechanical public-data candidate bundle:",');
  assert.ok(start > 0);
  const envelope = orchestratorText.slice(start, orchestratorText.indexOf("evidenceBoundary:", start));
  for (const key of [
    "candidates: publicDataSearchBundle.candidates,",
    "sourceExcerpts: publicDataSearchBundle.sourceExcerpts,",
    "sourceExcerptWindowPolicy: publicDataSearchBundle.sourceExcerptWindowPolicy,",
    "transportNote:",
    "artifactPaths: {",
  ]) {
    assert.ok(envelope.includes(key), `envelope carries ${key}`);
  }
  const policy = describeSourceExcerptBundleWindowPolicy({ windowsPerFile: 8, windowsPerNeed: 24, charsPerEntry: 24_000 });
  assert.deepEqual(Object.keys(policy), [
    "entryIdentity",
    "locatorWindows",
    "heuristicWindows",
    "heuristicWindowsPerFile",
    "heuristicWindowsPerEntry",
    "heuristicCharsPerEntry",
    "heuristicScanExcludedFileKinds",
    "fullText",
  ]);
  assert.ok(policy.heuristicWindows.includes("first 8 per file and the first 24 per entry in document order within 24000 characters"));
  assert.deepEqual(policy.heuristicScanExcludedFileKinds, [".bbl", ".bib"]);
  assert.ok(policy.fullText.includes("fullTextPaths"));
});

test("archived req-1787774247872 replays unchanged apart from the envelope (no direct arXiv/HEPData candidate, empty sourceExcerpts)", (t: TestContext) => {
  const requestPath = path.join(relayArchive, "req-1787774247872.json");
  if (!fs.existsSync(requestPath)) {
    t.skip("recorded live relay request is not present in this checkout");
    return;
  }
  const request = JSON.parse(fs.readFileSync(requestPath, "utf8")) as { prompt?: string };
  const prompt = typeof request.prompt === "string" ? request.prompt : "";
  const marker = "Mechanical public-data candidate bundle:\n";
  const start = prompt.indexOf(marker);
  assert.ok(start > 0, "the archived prompt carries the bundle");
  const body = prompt.slice(start + marker.length);
  let depth = 0;
  let end = -1;
  for (let index = 0; index < body.length; index += 1) {
    if (body[index] === "{") depth += 1;
    else if (body[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        end = index + 1;
        break;
      }
    }
  }
  const archived = JSON.parse(body.slice(0, end)) as {
    candidates: PublicDataSearchCandidate[];
    sourceExcerpts: unknown[];
  };
  assert.deepEqual(Object.keys(archived), ["candidates", "sourceExcerpts", "transportNote", "artifactPaths", "evidenceBoundary"]);
  assert.equal(archived.candidates.length, 9);
  assert.deepEqual(archived.sourceExcerpts, []);
  // The recorded candidates are search hits without a direct arXiv or HEPData identity: the
  // cross-need grouping fetches nothing, so the sourceExcerpts list is the archived empty list.
  const dataNeedOrder = Array.from(new Set(archived.candidates.map((candidate) => candidate.dataNeedId)));
  assert.deepEqual(groupPublicDataCandidatesByRecordIdentity(archived.candidates, publicDataCandidateArxivRecordIdentity, dataNeedOrder), []);
  assert.deepEqual(groupPublicDataCandidatesByRecordIdentity(archived.candidates, publicDataCandidateHepDataRecordIdentity, dataNeedOrder), []);
});

// ---------------------------------------------------------------------------------------
// Generality guard and charter
// ---------------------------------------------------------------------------------------

test("constants, labels, and notes carry no domain vocabulary", () => {
  const domainVocabulary =
    /\b(?:quark|gluon|hadron|meson|baryon|nucleon|qcd|qgp|lattice|holograph\w*|higgs|neutrino|photon|entropy|viscosity|temperature|chemical potential|susceptibilit\w*|equation of state|critical (?:point|endpoint)|black hole|ads\/cft|cosmolog\w*|galax\w*|superconduct\w*|spin chain)\b/i;
  const codeLines = moduleText.split("\n").filter((line) => !/^\s*(?:\/\/|\*|\/\*\*)/.test(line));
  for (const line of codeLines) {
    assert.equal(domainVocabulary.test(line), false, `domain vocabulary in module line: ${line.trim()}`);
  }
  const policy = describeSourceExcerptBundleWindowPolicy(resolveSourceExcerptHeuristicCaps({}));
  assert.equal(domainVocabulary.test(JSON.stringify(policy)), false);
  const note = describeSourceExcerptWindowPolicy({
    persistedFileCount: 1,
    persistedRoot: "root",
    heuristicWindowsTotal: 2,
    heuristicWindowsIncluded: 1,
    windowCapApplied: true,
    heuristicScanExcludedFiles: ["refs.bib"],
  });
  assert.equal(domainVocabulary.test(note), false);
  for (const name of [
    "SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_FILE",
    "SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_NEED",
    "SOURCE_DATA_EXCERPT_HEURISTIC_CHARS_PER_ENTRY",
    "AP_SOURCE_EXCERPT_HEURISTIC_WINDOWS_PER_FILE",
    "AP_SOURCE_EXCERPT_HEURISTIC_WINDOWS_PER_NEED",
    "AP_SOURCE_EXCERPT_HEURISTIC_CHARS_PER_ENTRY",
  ]) {
    assert.ok(moduleText.includes(name), `constant ${name} is declared`);
    assert.equal(domainVocabulary.test(name), false);
  }
});

test("inherited v3 compatibility: the charter documents the window kinds, caps, exclusion, persistence, and cross-need dedupe", () => {
  for (const phrase of [
    "AP_SOURCE_EXCERPT_HEURISTIC_WINDOWS_PER_FILE",
    "`heuristicWindowsTotal`",
    "`windowCapApplied`",
    "Bibliography files (`.bbl`, `.bib`) are\nexcluded from the heuristic scan only",
    "HEPData table catalogs are never capped",
    "data-web-search/source-text/<D-ID>/<record>/",
    "`fullTextPaths`",
    "`dataNeedIds`",
    "`sourceExcerptWindowPolicy`",
  ]) {
    assert.ok(charterText.includes(phrase), `charter mentions ${phrase}`);
  }
});
