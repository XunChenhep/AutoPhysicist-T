// Flow 1.5.0 (M287 part B, F4): the pure parts of the grouped listing of source files (sourceListing.ts): the search addresses the
// source tools build, read back as their decoded query (any other address stays as it is), and the lines of the grouping. The engine
// side (which lines are grouped, the inventory notes, the wording with and without a reading tool) is sourceGroupedListing.test.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { searchAddressText, sourceGroupLines, type GroupedSourceFile } from "../../src/lightweight/sourceListing.js";
import { arxivIdListUrl, arxivSearchUrl, inspireSearchUrl } from "../../src/lightweight/tools/sources.js";

test("F4: searchAddressText reads back the addresses the source tools build (INSPIRE pages, arXiv query pages, arXiv identifier lookup), the query as a JSON string", () => {
  assert.equal(searchAddressText(inspireSearchUrl("refersto:recid:42", 20, 2)), 'inspirehep.net query "refersto:recid:42", page 2, 20 per page');
  assert.equal(searchAddressText(inspireSearchUrl('t "two words" and a:Some One', 5)), 'inspirehep.net query "t \\"two words\\" and a:Some One", page 1, 5 per page');
  assert.equal(searchAddressText(arxivSearchUrl("abs:synthetic AND (abs:a OR abs:b)", 15)), 'export.arxiv.org query "abs:synthetic AND (abs:a OR abs:b)", page 1, 15 per page');
  assert.equal(searchAddressText(arxivSearchUrl("abs:synthetic", 15, 3)), 'export.arxiv.org query "abs:synthetic", page 3, 15 per page');
  assert.equal(searchAddressText(arxivIdListUrl(["2401.20011", "2401.20012v2"])), 'export.arxiv.org identifier lookup "2401.20011,2401.20012v2"');
  assert.equal(searchAddressText("https://export.arxiv.org/api/query?search_query=x&start=5&max_results=10"), 'export.arxiv.org query "x", from record 6, 10 per page', "a start between pages");
  assert.equal(searchAddressText(`${inspireSearchUrl("é ü", 3)}`), 'inspirehep.net query "é ü", page 1, 3 per page', "percent-encoded text decoded");
});

test("F4: searchAddressText gives null (the address stays as it is) for any other address or parameter set", () => {
  for (const url of [
    "https://arxiv.org/src/2401.20011v1",
    "not a url",
    "http://inspirehep.net/api/literature?q=a&page=1&size=2&fields=x",
    "https://inspirehep.net/api/literature?q=a&page=1&size=2",
    "https://inspirehep.net/api/literature?q=a&page=1&size=2&fields=x&sort=mostrecent",
    "https://inspirehep.net/api/literature?q=a&q=b&page=1&size=2&fields=x",
    "https://inspirehep.net/api/literature?q=&page=1&size=2&fields=x",
    "https://inspirehep.net/api/literature?q=a&page=0&size=2&fields=x",
    "https://inspirehep.net/api/literature?q=a&page=01&size=2&fields=x",
    "https://inspirehep.net/api/other?q=a&page=1&size=2&fields=x",
    "https://inspirehep.net:8443/api/literature?q=a&page=1&size=2&fields=x",
    "https://export.arxiv.org/api/query?search_query=x&start=0&max_results=0",
    "https://export.arxiv.org/api/query?search_query=x&start=-1&max_results=5",
    "https://export.arxiv.org/api/query?search_query=x&start=0&max_results=5&sortBy=date",
    "https://export.arxiv.org/api/query?id_list=a,b&max_results=3",
    "https://export.arxiv.org/api/query?id_list=a,,b&max_results=3",
    "https://export.arxiv.org/api/query?id_list=a#x",
    "https://example.org/api/query?search_query=x&start=0&max_results=5",
  ]) assert.equal(searchAddressText(url), null, url);
});

const file = (path: string, retrievedLabel: string | null, extractedFrom: string | null, facts = "text file, 10 bytes"): GroupedSourceFile =>
  ({ path, directory: `${path.split("/").slice(0, 2).join("/")}/`, label: `label of ${path}`, facts, retrievedLabel, extractedFrom });

test("F4: sourceGroupLines: a directory of several files gets one line (each retrieved file with its label, how many files of text from which original), then its files with full paths; a file alone keeps one line", () => {
  const archive = file("sources/acquire-a/source.tar.gz", "Retrieved file (archive)", null, "binary file, 1,000 bytes");
  const lines = sourceGroupLines([
    file("sources/search-x/results.md", "Retrieved file (search results from q)", null),
    archive,
    file("sources/acquire-a/text/0001-main.tex", null, archive.path),
    file("sources/extract-b/0001-one.tex", null, "uploads/file-1/b.tar.gz"),
    file("sources/acquire-a/text/0002-refs.bib", null, archive.path, "text file, 20 bytes"),
    file("sources/extract-b/0002-two.tex", null, "uploads/file-1/b.tar.gz"),
    file("sources/extract-c/pdf-text.txt", null, "uploads/file-2/c.pdf"),
  ]);
  assert.deepEqual(lines, [
    "- sources/search-x/results.md (Retrieved file (search results from q); text file, 10 bytes)",
    "- sources/acquire-a/ (source.tar.gz: Retrieved file (archive); 2 files of text extracted from source.tar.gz)",
    "  - sources/acquire-a/source.tar.gz (binary file, 1,000 bytes)",
    "  - sources/acquire-a/text/0001-main.tex (text file, 10 bytes)",
    "  - sources/acquire-a/text/0002-refs.bib (text file, 20 bytes)",
    "- sources/extract-b/ (2 files of text extracted from uploads/file-1/b.tar.gz)",
    "  - sources/extract-b/0001-one.tex (text file, 10 bytes)",
    "  - sources/extract-b/0002-two.tex (text file, 10 bytes)",
    "- sources/extract-c/pdf-text.txt (label of sources/extract-c/pdf-text.txt; text file, 10 bytes)",
  ]);
  // Extracted text whose original is not in the grouping (it keeps its own line) is still counted against that original.
  assert.deepEqual(sourceGroupLines([file("sources/acquire-a/text/0001-main.tex", null, archive.path), file("sources/acquire-a/text/0002-refs.bib", null, archive.path)]).slice(0, 1),
    ["- sources/acquire-a/ (2 files of text extracted from source.tar.gz)"]);
  assert.deepEqual(sourceGroupLines([]), []);
});
