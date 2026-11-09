import assert from "node:assert/strict";
import test from "node:test";
import {
  mergeSourceBibliographyFallbackEntries,
  resolveSourceBibtexAuthority,
} from "../src/services/sourceBibliographyAuthority.js";

const normalizeKey = (value: string): string => value
  .replace(/\s+/g, "")
  .replace(/[^A-Za-z0-9:_-]/g, "");

test("raw BibTeX round-trip preserves entry type, every field, and LaTeX title markup", () => {
  const entry = String.raw`@article{Physics:2026abc,
  author = {Ada Author and B{\'e}la Researcher},
  title = {Finite-$T_c$ behavior through $\mathcal{O}(\mu_B^6)$ and Pad{\'e} approximants},
  journal = {Phys. Rev. D},
  volume = {123},
  number = {4},
  pages = {012345},
  primaryClass = {hep-ph},
  reportNumber = {TEST-26-01},
  doi = {10.1234/example},
  year = {2026}
}`;

  const resolved = resolveSourceBibtexAuthority(
    [{ sourceLabel: "paper-a/ref.bib", text: entry }],
    normalizeKey,
  );

  assert.equal(resolved.length, 1);
  assert.equal(resolved[0]?.origin, "raw_bibtex");
  assert.equal(resolved[0]?.key, "Physics:2026abc");
  assert.equal(resolved[0]?.entry, entry);
  assert.match(resolved[0]?.entry ?? "", /^@article\{/);
  assert.match(resolved[0]?.entry ?? "", /volume = \{123\}/);
  assert.match(resolved[0]?.entry ?? "", /pages = \{012345\}/);
  assert.match(resolved[0]?.entry ?? "", /\$\\mathcal\{O\}\(\\mu_B\^6\)\$/);
  assert.match(resolved[0]?.entry ?? "", /Pad\{\\'e\}/);
});

test("identical duplicate raw entries deduplicate deterministically in first-seen order", () => {
  const entry = "@article{Same:2026key,\n  title = {Same authority},\n  year = {2026}\n}";
  const resolved = resolveSourceBibtexAuthority(
    [
      { sourceLabel: "paper-a/ref.bib", text: entry },
      { sourceLabel: "paper-b/ref.bib", text: entry.replace(/\n/g, "\r\n") },
    ],
    normalizeKey,
  );

  assert.equal(resolved.length, 1);
  assert.equal(resolved[0]?.entry, entry);
  assert.deepEqual(resolved[0]?.sourceLabels, ["paper-a/ref.bib", "paper-b/ref.bib"]);
});

test("conflicting raw entries with the same normalized key fail closed", () => {
  assert.throws(
    () => resolveSourceBibtexAuthority(
      [
        {
          sourceLabel: "paper-a/ref.bib",
          text: "@article{Conflict:2026key, title={First title}, year={2026}}",
        },
        {
          sourceLabel: "paper-b/ref.bib",
          text: "@article{Conflict:2026key, title={Different title}, year={2026}}",
        },
      ],
      normalizeKey,
    ),
    /Conflicting source BibTeX entries share citation key "Conflict:2026key".*paper-a.*paper-b/,
  );
});

test("generated thebibliography fallback remains available only when raw BibTeX is absent", () => {
  const generatedFallback = "@misc{Legacy:2026key,\n  title = {Legacy bibliography item},\n  year = {2026}\n}";
  const withoutRaw = mergeSourceBibliographyFallbackEntries(
    [],
    [{ key: "Legacy:2026key", entry: generatedFallback, sourceLabel: "paper-a/thebibliography" }],
    normalizeKey,
  );
  assert.equal(withoutRaw.length, 1);
  assert.equal(withoutRaw[0]?.origin, "generated_bibitem_fallback");
  assert.equal(withoutRaw[0]?.entry, generatedFallback);

  const rawEntry = "@article{Legacy:2026key, title={Raw authority}, volume={9}, year={2026}}";
  const raw = resolveSourceBibtexAuthority(
    [{ sourceLabel: "paper-b/ref.bib", text: rawEntry }],
    normalizeKey,
  );
  const withRaw = mergeSourceBibliographyFallbackEntries(
    raw,
    [{ key: "Legacy:2026key", entry: generatedFallback, sourceLabel: "paper-a/thebibliography" }],
    normalizeKey,
  );
  assert.equal(withRaw.length, 1);
  assert.equal(withRaw[0]?.origin, "raw_bibtex");
  assert.equal(withRaw[0]?.entry, rawEntry);
});
