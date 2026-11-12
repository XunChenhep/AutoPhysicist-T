// Neutral offline bibliography fixtures. No task output, provider or model.
import assert from "node:assert/strict";
import test from "node:test";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { manuscriptArticleTex, markdownManuscriptTex, NO_DIFFERENCES } from "../../src/lightweight/render/manuscript/article.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";

const source = (references: string, heading = "References", body = "The unchanged plain citations are [3] and [7].") =>
  `# Neutral title\n\n## Results\n\n${body}\n\n## ${heading}\n\n${references}`;

test("exact reference headings keep numbered entries separate from explanatory prose", () => {
  for (const heading of ["References", "Bibliography", "参考文献", "REFERENCES"]) {
    const input = source("Introductory qualification.\n\n[1] First neutral reference.\n[2] Second neutral reference.\n\nTrailing qualification.", heading);
    const parsed = manuscriptFromMarkdown(input);
    assert.deepEqual(parsed.bibliography, [{ id: "1", citation: "First neutral reference." }, { id: "2", citation: "Second neutral reference." }]);
    assert.deepEqual(parsed.sections.at(-1), { heading, text: "Introductory qualification.\n\nTrailing qualification.", level: 1, referenceNotes: true });
    const tex = markdownManuscriptTex(input);
    assert.equal(tex.match(/\\bibitem(?:\[[^\]]*\])?\{/g)?.length, 2);
    assert.ok(tex.includes("Introductory qualification.") && tex.includes("Trailing qualification."));
    assert.ok(!tex.includes("\\bibitem{reference-3}"));
    assert.equal(input, source("Introductory qualification.\n\n[1] First neutral reference.\n[2] Second neutral reference.\n\nTrailing qualification.", heading));
  }
});

test("nonconsecutive and reversed authored numeric labels are distinct from safe TeX keys", () => {
  for (const labels of [["3", "7"], ["7", "3"], ["03", "007"], ["0", "12"]]) {
    for (const heading of ["References", "Bibliography: access notes", "参考文献"]) {
      const input = source(`A note.\n\n[${labels[0]}] First.\n[${labels[1]}] Second.`, heading);
      const parsed = manuscriptFromMarkdown(input);
      assert.deepEqual(parsed.bibliography, labels.map((id, index) => ({ id, citation: index ? "Second." : "First.", displayLabel: id })));
      const tex = markdownManuscriptTex(input);
      labels.forEach((id, index) => assert.ok(tex.includes(`\\bibitem[${id}]{reference-${index + 1}}`)));
      assert.ok(tex.includes("The unchanged plain citations are [3] and [7]."), "plain authored citations are not rewritten");
    }
  }
});

test("numeric dot and parenthesis lists retain generated IDs and authored display labels", () => {
  const parsed = manuscriptFromMarkdown(source("Note.\n\n7. First.\n3) Second.\n   Wrapped continuation."));
  assert.deepEqual(parsed.bibliography, [
    { id: "reference-1", citation: "First.", displayLabel: "7" },
    { id: "reference-2", citation: "Second.\n   Wrapped continuation.", displayLabel: "3" },
  ]);
  const tex = markdownManuscriptTex(source("7. First.\n3) Second.", "References", "See [@reference-1] and [@reference-2]."));
  assert.ok(tex.includes("See \\cite{reference-1} and \\cite{reference-2}."));
  assert.ok(tex.includes("\\bibitem[7]{reference-1}") && tex.includes("\\bibitem[3]{reference-2}"));
});

test("sequential numeric labels do not add redundant metadata or change existing TeX", () => {
  const parsed = manuscriptFromMarkdown(source("[1] First.\n[2] Second."));
  assert.deepEqual(parsed.bibliography, [{ id: "1", citation: "First." }, { id: "2", citation: "Second." }]);
  assert.ok(!markdownManuscriptTex(source("[1] First.\n[2] Second.")).includes("\\bibitem["));
});

test("mixed matching and nonmatching ordinals retain each explicitly authored number", () => {
  for (const labels of [["3", "2"], ["1", "7", "3"], ["2", "2", "3"]]) {
    const parsed = manuscriptFromMarkdown(source(labels.map((label, index) => `[${label}] Item ${index + 1}.`).join("\n")));
    assert.deepEqual(parsed.bibliography.map((entry, index) => entry.displayLabel ?? String(index + 1)), labels);
    const tex = manuscriptArticleTex(parsed);
    labels.forEach((label, index) => assert.ok(tex.includes(`\\bibitem[${label}]{reference-${index + 1}}`)));
  }
  const numbered = source("1. First.\n7) Second.\n3. Third.");
  const tex = markdownManuscriptTex(numbered);
  ["1", "7", "3"].forEach((label, index) => assert.ok(tex.includes(`\\bibitem[${label}]{reference-${index + 1}}`)));
});

test("duplicate authored IDs remain ambiguous and do not pick a citation target", () => {
  const tex = markdownManuscriptTex(source("[3] First.\n[3] Second.", "References", "Plain [3]; explicit [@3]; missing [@absent]."));
  assert.ok(tex.includes("Plain [3]; explicit [@3]; missing [@absent]."));
  assert.ok(!tex.includes("\\cite{reference-"));
  assert.equal(tex.match(/\\bibitem\[3\]/g)?.length, 2);
});

test("explicit unique IDs resolve to local keys while unrecognized IDs stay literal", () => {
  const tex = markdownManuscriptTex(source("[7] First.\n[3] Second.", "References", "Plain [7]; see [@7], [@3], [@absent]."));
  assert.ok(tex.includes("Plain [7]; see \\cite{reference-1}, \\cite{reference-2}, [@absent]."));
  assert.ok(!tex.includes("\\cite{7}") && !tex.includes("\\cite{3}"));
});

test("explicit keyed reference markers resolve to their own ordinal even on adjacent lines", () => {
  const input = source("Reference scope.\n\n[@first:2024] First.\n   Wrapped continuation.\n[@second-2025] Second.\n[7] Third.\n\nFurther notes.",
    "References", "See [@second-2025], [@first:2024] and [@7]. Unresolved [@missing]. Plain [7].");
  const parsed = manuscriptFromMarkdown(input);
  assert.deepEqual(parsed.bibliography, [
    { id: "first:2024", citation: "First.\n   Wrapped continuation." },
    { id: "second-2025", citation: "Second." },
    { id: "7", citation: "Third.", displayLabel: "7" },
  ]);
  assert.equal(parsed.sections.at(-1)?.text, "Reference scope.\n\nFurther notes.");
  const tex = markdownManuscriptTex(input);
  assert.ok(tex.includes("See \\cite{reference-2}, \\cite{reference-1} and \\cite{reference-3}. Unresolved [@missing]. Plain [7]."));
  assert.ok(tex.includes("\\bibitem[7]{reference-3}"));
});

test("keyed-only bibliography preserves prose notes and refuses an ambiguous key", () => {
  const input = source("Leading notes.\n\n[@work] First.\n[@work] Second.\n\nTrailing notes.", "References", "See [@work].");
  const parsed = manuscriptFromMarkdown(input);
  assert.deepEqual(parsed.bibliography, [{ id: "work", citation: "First." }, { id: "work", citation: "Second." }]);
  assert.equal(parsed.sections.at(-1)?.text, "Leading notes.\n\nTrailing notes.");
  const tex = markdownManuscriptTex(input);
  assert.ok(tex.includes("See [@work]."));
  assert.ok(!tex.includes("\\cite{reference-"));
});

test("historical entirely unnumbered and bullet bibliography lists remain available", () => {
  assert.deepEqual(manuscriptFromMarkdown(source("First unnumbered entry.\n\nSecond unnumbered entry.")).bibliography,
    [{ id: "reference-1", citation: "First unnumbered entry." }, { id: "reference-2", citation: "Second unnumbered entry." }]);
  assert.deepEqual(manuscriptFromMarkdown(source("- First bullet entry.\n* Second bullet entry.")).bibliography,
    [{ id: "reference-1", citation: "First bullet entry." }, { id: "reference-2", citation: "Second bullet entry." }]);
});

test("symbolic IDs and their historical adjacent continuation lines remain unchanged", () => {
  assert.deepEqual(manuscriptFromMarkdown(source("[first] First line\n[second] authored continuation\n\n[third] Another entry.")).bibliography,
    [{ id: "first", citation: "First line\n[second] authored continuation" }, { id: "third", citation: "Another entry." }]);
  const mixed = manuscriptFromMarkdown(source("[1] First.\n2. Second.\n- Third.\n\n[key] Fourth\n[key2] still the fourth entry"));
  assert.deepEqual(mixed.bibliography, [{ id: "1", citation: "First." }, { id: "reference-2", citation: "Second." },
    { id: "reference-3", citation: "Third." }, { id: "key", citation: "Fourth\n[key2] still the fourth entry" }]);
});

test("literal fences never contribute numeric or symbolic bibliography entries", () => {
  for (const heading of ["References", "References and notes"]) {
    for (const fence of ["~~~", "````"]) {
      const literal = `${fence}example\n[9] Fake reference.\n3. Fake numbered entry.\n${fence}`;
      const parsed = manuscriptFromMarkdown(source(`${literal}\n\n[7] Actual reference.`, heading));
      assert.deepEqual(parsed.bibliography, [{ id: "7", citation: "Actual reference.", displayLabel: "7" }]);
      assert.ok(parsed.sections.at(-1)?.text.includes(literal));
      const fencedOnly = manuscriptFromMarkdown(source(literal, heading));
      assert.deepEqual(fencedOnly.bibliography, []);
      assert.ok(fencedOnly.sections.at(-1)?.text.includes(literal));
    }
  }
});

test("a short literal-fence closer cannot leak fake labels into bibliography", () => {
  const parsed = manuscriptFromMarkdown(source("````example\n[7] Literal.\n```\n[3] Still literal.\n````\n\n[2] Actual."));
  assert.deepEqual(parsed.bibliography, [{ id: "2", citation: "Actual.", displayLabel: "2" }]);
  assert.ok(parsed.sections.at(-1)?.text.includes("[3] Still literal."));
});

test("unrelated headings and numbered lines outside reference sections are not mined", () => {
  for (const heading of ["Reference implementation", "References implementation", "Methods", "参考文献实现"]) {
    const parsed = manuscriptFromMarkdown(source("[3] Authored prose.\n7. Authored method.", heading));
    assert.deepEqual(parsed.bibliography, []);
    assert.ok(parsed.sections.at(-1)?.text.includes("[3] Authored prose."));
  }
});

test("multiple reference blocks compare display labels to their final global ordinal", () => {
  const parsed = manuscriptFromMarkdown("# T\n\n## References\n\n[1] First.\n\n## Bibliography\n\nNote.\n\n[2] Second.\n[9] Third.");
  assert.deepEqual(parsed.bibliography, [{ id: "1", citation: "First." }, { id: "2", citation: "Second." }, { id: "9", citation: "Third.", displayLabel: "9" }]);
});

test("only ASCII decimal display labels may enter the optional TeX argument", () => {
  for (const displayLabel of [String.raw`7]\\input{private}`, "3\n7", "-2", "+3", "3.0", "３", "x", "", 3, {}, null]) {
    const tex = manuscriptArticleTex({ title: "T", abstract: "", sections: [], bibliography: [{ id: "id", citation: "Neutral citation.", displayLabel }] });
    assert.ok(tex.includes("\\bibitem{reference-1} Neutral citation."));
    assert.ok(!tex.includes("\\bibitem[") && !tex.includes(String.raw`\input{private}`));
  }
});

test("unsafe authored labels remain inert and never become internal TeX keys", () => {
  const input = source(String.raw`[\\input{private}] Neutral citation.`);
  const tex = markdownManuscriptTex(input);
  assert.ok(tex.includes("\\bibitem{reference-1} Neutral citation."));
  assert.ok(!tex.includes(String.raw`\input{private}`));
});

test("ordinary non-MD structured manuscripts keep the established v4 parity", () => {
  const value = { title: "Neutral", abstract: "", sections: [{ heading: "Results", text: "See [@id]." }], bibliography: [{ id: "id", citation: "First." }] };
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value));
  const authored = { ...value, bibliography: [{ ...value.bibliography[0], displayLabel: "7" }] };
  assert.equal(manuscriptArticleTex(authored, [], [], NO_DIFFERENCES), renderManuscriptArticle(authored));
});

test("retained reference notes use the original title without a new chapter ordinal", () => {
  for (const heading of ["References", "Bibliography", "参考文献", "References and access notes", "Bibliography: notes"]) {
    const input = `# T\n\n## 8. Conclusions\n\nThe unchanged conclusion.\n\n## ${heading}\n\nThe authored reference qualification.\n\n[1] First.\n[2] Second.`;
    const tex = markdownManuscriptTex(input);
    assert.ok(tex.includes("\\section*{8. Conclusions}"));
    assert.equal(manuscriptFromMarkdown(input).sections.at(-1)?.heading, heading);
    const sectionLines = tex.split("\n").filter(line => line.startsWith("\\section"));
    assert.equal(sectionLines.length, 2);
    assert.ok(sectionLines.every(line => line.startsWith("\\section*{")), "both headings use the starred path, including font-wrapped CJK text");
    assert.ok(tex.includes("The unchanged conclusion.") && tex.includes("The authored reference qualification."));
  }
});

test("reference notes preserve their authored subsection level without automatic numbering", () => {
  const tex = markdownManuscriptTex("# T\n\n## Results\n\nText.\n\n### References\n\nThe note.\n\n[1] First.");
  assert.ok(tex.includes("\\section{Results}") && tex.includes("\\subsection*{References}"));
  assert.ok(!tex.includes("\\subsection{References}"));
});

test("ordinary or citation-free headings do not acquire the reference-notes marker", () => {
  const parsed = manuscriptFromMarkdown("# T\n\n## Methods\n\nText.\n\n## References and methods\n\nAn ordinary section.\n\n## References\n\n```example\n[9] Literal example.\n```\n\n## Bibliography\n\n[1] Actual.");
  assert.ok(parsed.sections.every(section => !section.referenceNotes));
  const tex = manuscriptArticleTex(parsed);
  assert.ok(tex.includes("\\section{Methods}") && tex.includes("\\section{References and methods}") && tex.includes("\\section{References}"));
  assert.ok(!/^\\section\*\{/m.test(tex));
  assert.ok(tex.includes("\\renewcommand{\\bibsection}{\\section*{\\refname}}"));
});

test("reference note metadata cannot star a heading without a bibliography or in frozen v4 mode", () => {
  const value = { title: "T", abstract: "", sections: [{ heading: "References", text: "A note.", referenceNotes: true }], bibliography: [] as { id: string; citation: string }[] };
  assert.ok(manuscriptArticleTex(value).includes("\\section{References}"));
  value.bibliography.push({ id: "1", citation: "First." });
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value));
});
