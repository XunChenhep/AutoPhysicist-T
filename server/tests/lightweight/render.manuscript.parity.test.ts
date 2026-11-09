// Parity of the ported manuscript article (render/manuscript/article.ts; implementation plan M13a item 2, decision D9, first
// step of the port): with every lightweight difference off (NO_DIFFERENCES) the port's TeX is the frozen v4 original's
// (server/src/v4/manuscriptArticlePresentation.ts renderManuscriptArticle) byte for byte. The inputs are the shapes of the v4
// tests' fixtures (tests/v4ManuscriptArticlePresentation.test.ts, tests/v4ManuscriptAuthorFormat.test.ts) and more: authors of
// every kind, mathematics inline and displayed (labelled, wide, with a bracketed note), citations known, unknown, duplicate and
// unsafe, pipe tables within and beyond every limit, captions and bound table references, figures embedded and not, MathML in
// references, unsafe TeX in every field, Unicode text, and 300 manuscripts mixed from these pieces by a seeded generator; inputs
// the original refuses are refused alike. This test imports the v4 original as the reference; the engine never does
// (importRules.test.ts). The differences themselves are in render.manuscript.test.ts. Author fixtures carry no real address.
import assert from "node:assert/strict";
import test from "node:test";
import { isManuscriptArticleContent, LIGHTWEIGHT_DIFFERENCES, manuscriptArticleTex, NO_DIFFERENCES, normalizeSimpleMathMlForDisplay } from "../../src/lightweight/render/manuscript/article.js";
import type { AuthorProfile } from "../../src/types.js";
import { isManuscriptArticleContent as v4IsContent, normalizeSimpleMathMlForDisplay as v4Normalize, renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";
import type { ManuscriptFigureManifestEntry } from "../../src/v4/manuscriptFigureAssets.js";
import { fuzzSeed, random } from "./helpers/random.js";

const author = (name = "Saved Author", extra: Partial<AuthorProfile> = {}): AuthorProfile => ({ id: "saved-author-1", name, affiliation: "Saved Institute", address: "Saved Address",
  email: "mail-field-of-the-saved-author", orcid: "0000-0000-0000-000X", fund: "Saved grant support", ...extra });
const AUTHOR_SETS: AuthorProfile[][] = [
  [], [author()], [author("Name\nSurname", { affiliation: "", address: "", email: "long\nmail field" })],
  [author("陈学 / Zoë"), author("陈学（合成测试）", { id: "a2", affiliation: "单位：中文标点，分号；感叹！问号？", fund: "资助：合成测试，未有真实资助。" })],
  [author("", { affiliation: "Only saved affiliation", address: "", email: "", orcid: "", fund: "" })],
  [author("", { affiliation: "Lab", address: "Street 1", email: "nameless mail field", orcid: "0000-0001", fund: "A fund without a name" }), author("Second Author", { id: "a2", orcid: "", fund: "" })],
  [author(String.raw`\end{document}\input{/secret}\write18{run}\csname input\endcsname % $ & # _ { }`, { affiliation: "αβ σ ≈ GeV⁴ T′", address: "Ünïcödé — dash – en" })],
];
function content(): Record<string, unknown> & { title: string; abstract: string; sections: { heading: string; text: string }[]; bibliography: { id?: string; citation: string }[] } {
  return { title: "Bounded analytical study", abstract: String.raw`We retain the relation \(x=\frac{1}{2}\).`,
    sections: [{ heading: "Introduction", text: "Complete introduction paragraph.\n\nA second paragraph." }, { heading: "Results", text: String.raw`The derived relation is $q=2r$.` }],
    bibliography: [{ id: "b1", citation: "Source Writer, Recorded source title (2020)." }],
    figureTableReferences: [{ id: "fig1", caption: "Recorded figure caption only.", locator: "/private/raw/path" }],
    limitations: ["Recorded limitation remains visible."] };
}
const TABLE = String.raw`Table: Author-selected quantities and units [@b1]
| Parameter | Value (m) | Note |
| :--- | ---: | :---: |
| $q$ | 1.2300 +/- 0.0040 | retained |
| $\|x\|$ | -0.00020 | a\|b |`;
const LONG = ["| A | B |", "| --- | --- |", ...Array.from({ length: 13 }, (_, index) => `| ${index}.000 | retained |`)].join("\n");
const SECTION_TEXTS = [
  `Before the table [@b1].\n\n${TABLE}\n\nAfter the table.`, LONG, `| A | B |\n| --- | --- |\n| ${"x".repeat(181)} | 2 |`,
  "| A | B | C | D | E | F | G |\n| --- | --- | --- | --- | --- | --- | --- |\n| 1 | 2 | 3 | 4 | 5 | 6 | 7 |", "| A | B |\n| --- | --- |\n| $$q=1$$ | 2 |",
  "| A | B |\n| --- | --- |\n| $WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW$ | 2 |", ["| A | B |", "| --- | --- |", ...Array.from({ length: 12 }, () => `| ${"word ".repeat(25).trim()} | retained |`)].join("\n"),
  "| A | B |\n| --- | --- |\n| only one |", "| A | B |\n| -- | --- |\n| 1 | 2 |", `Before with no blank separator.\n${TABLE}`, `\`\`\`markdown\n${TABLE}\n\`\`\``,
  String.raw`| A | B |
| --- | --- |
| \input{secret} [@b1] \|preserved\| | missing | extra |`,
  String.raw`Table: Inert cells
| A | B |
| --- | --- |
| \input{secret} & % _ # | $q=2$ |`,
  TABLE.replace("Table:", "Table [table-metadata]:"), `${TABLE.replace("Table:", "Table [table-metadata]:")}\n\n${TABLE.replace("Table:", "Table [table-metadata]:")}`,
  "Known [@b1]. Unknown [@absent]. Duplicate [@twice]. Safe ID [@source}\\input{secret}%].",
  String.raw`$[@b1]$ \([@b1]\) \[@b1] [@b1]`,
  String.raw`The equation (E1) $$E = m c^2$$ [with c the speed of light] and \[ a^2 + b^2 = c^2 \] then an inline $\frac{1}{2}$ and an unsafe \(\input{secret}\).`,
  String.raw`A long display $$\sum_{n=0}^{\infty} \frac{(-1)^n x^{2n+1}}{(2n+1)!} = \sin x \approx x - \frac{x^3}{6} + \frac{x^5}{120} - \frac{x^7}{5040} + \frac{x^9}{362880} \quad \text{for small } x, \; y = \left( \frac{a+b}{c} \right)$$ in prose.`,
  "Unicode text: σ, GeV⁴, z_h ≈4.1 GeV⁻¹, T ≤ T′, ∂P/∂T, ɛ, “quotes” and \"straight\" ones, – and — dashes, 中文。",
  "<br> in prose and | A | B | in a line.\n\n| A<br>b | B |\n| --- | --- |\n| 1<br>2 | `x<br>y` |",
  String.raw`\end{document}\input{/secret}\write18{run}\csname input\endcsname % $ & # _ { } ~ ^`,
];
const HEADINGS = ["Introduction", "Methods", "Results", "Discussion", "Saved\r\nheading", String.raw`\section{x} % & $q$`, "Thermodynamic consistency", "Conclusion", "α-decay ≈ fit"];
const sha = (index: number) => index.toString(16).padStart(64, "0");
function figure(index: number, status: ManuscriptFigureManifestEntry["status"], reviewRole: ManuscriptFigureManifestEntry["reviewRole"], referenceId = `fig${index}`): ManuscriptFigureManifestEntry {
  return { referenceId, caption: `Recorded figure ${index} caption with $x_${index}$ and & %.`, evidenceArtifactId: "", locator: `working/plot-${index}.png`,
    selection: "recorded_calculation_illustration", status, reason: status === "embedded" ? "Recorded local image bytes." : "Image unavailable.", outputId: null,
    fileName: status === "embedded" ? `figure-${sha(index)}.${index % 2 ? "png" : "jpg"}` : null, sha256: status === "embedded" ? sha(index) : null, byteLength: null,
    mediaType: null, width: null, height: null, receiptArtifactSha256: null, reviewArtifactId: null, reviewArtifactSha256: null, reviewRole };
}
const FIGURE_SETS: ManuscriptFigureManifestEntry[][] = [[], [figure(1, "embedded", "illustration_only", "fig1")], [figure(2, "embedded", "eligible_for_claims"), figure(3, "not_embedded", null)],
  [figure(4, "embedded", null), figure(5, "embedded", "illustration_only"), figure(6, "not_embedded", "illustration_only")]];

/** The port (every difference off) and the original give the same TeX, or both refuse; refused says which is expected. */
function same(value: unknown, authors: AuthorProfile[] = [], figures: ManuscriptFigureManifestEntry[] = [], label = "", refused = false): void {
  let expected: string | Error, actual: string | Error;
  try { expected = renderManuscriptArticle(value, authors, figures); } catch (error) { expected = error as Error; }
  try { actual = manuscriptArticleTex(value, authors, figures, NO_DIFFERENCES); } catch (error) { actual = error as Error; }
  assert.equal(typeof expected === "string", !refused, `${label}: ${typeof expected === "string" ? "TeX" : expected.message}`);
  if (typeof expected === "string") assert.equal(actual, expected, label);
  else {
    assert.ok(actual instanceof Error, `${label}: the original refused (${expected.message}); the port gave TeX`);
    assert.equal(actual.constructor, expected.constructor, `${label}: ${actual.message} / ${expected.message}`);
  }
}

test("M13a B2 parity (decision D9): with every difference off, the ported article's TeX is the v4 original's byte for byte on the v4 tests' fixtures, every author set and every figure set", () => {
  for (const [index, authors] of AUTHOR_SETS.entries()) for (const [figureIndex, figures] of FIGURE_SETS.entries()) same(content(), authors, figures, `authors ${index}, figures ${figureIndex}`);
  for (const [index, text] of SECTION_TEXTS.entries()) {
    const value = content();
    value.sections[0].text = text;
    value.bibliography.push({ id: "twice", citation: "First ambiguous entry." }, { id: "twice", citation: "Second ambiguous entry." },
      { id: "source}\\input{secret}%", citation: String.raw`\write18{inert} source text.` });
    (value.figureTableReferences as unknown[]).push({ id: "table-metadata", caption: "Table: a caption does not supply rows", locator: "/data" });
    for (const [authorIndex, authors] of [[], [author()], AUTHOR_SETS[6]].entries()) same(value, authors, FIGURE_SETS[3], `section text ${index}, authors ${authorIndex}`);
  }
  // MathML in references, attack strings in every field, empty abstract and limitations, title and heading newlines.
  const math = '<math display="inline"><mrow><mn>2</mn><mo>+</mo><mn>1</mn></mrow></math>';
  const attack = String.raw`\end{document}\input{/secret}\write18{run}\csname input\endcsname % $ & # _ { }`;
  const variants: ((value: ReturnType<typeof content>) => void)[] = [
    value => { value.bibliography[0].citation = `Recorded ${math}-flavor title.`; },
    value => { value.bibliography[0].citation = String.raw`<math><mtext>\input{secret}\write18{run}</mtext></math>`; },
    value => { value.title = attack; value.abstract = `Unsafe math \\(\\input{secret}\\) ${attack}`; value.sections[0].heading = attack; value.sections[0].text = attack; value.bibliography[0].citation = attack; },
    value => { value.title = "Saved\ntitle"; value.sections[0].heading = "Saved\r\nheading"; value.abstract = ""; delete value.limitations; },
    value => { value.limitations = ["First $x$ limitation.", "", 3, "Second with [@b1]."]; value.figureTableReferences = "not a list"; },
    value => { value.bibliography = []; value.sections = []; },
    value => { value.sections = HEADINGS.map((heading, index) => ({ heading, text: SECTION_TEXTS[index % SECTION_TEXTS.length] })); },
  ];
  for (const [index, change] of variants.entries()) for (const figures of FIGURE_SETS) {
    const value = content();
    change(value);
    same(value, [author()], figures, `variant ${index}`);
  }
  for (const value of [`Title ${math}-flavor`, '<math><msub><mi>x</mi><mn>2</mn></msub></math>', '<math><mn>&external;</mn></math>', '<math href="file:///secret"><mn>2</mn></math>', "plain"])
    assert.equal(normalizeSimpleMathMlForDisplay(value), v4Normalize(value), value);
});

test("M13a B2 parity: inputs the original refuses (not an article, an empty title, authors that are not complete profiles or too many, an embedded figure not named figure-<sha256>) are refused alike", () => {
  const refused: [unknown, unknown, unknown][] = [
    [null, [], []], [{ title: "", abstract: "", sections: [], bibliography: [] }, [], []], [{ title: "T", abstract: 1, sections: [], bibliography: [] }, [], []],
    [{ title: "T", abstract: "", sections: [{ heading: "H" }], bibliography: [] }, [], []], [{ title: "T", abstract: "", sections: [], bibliography: [{ id: "x" }] }, [], []],
    [content(), [{ name: "invented incomplete profile" }], []], [content(), Array.from({ length: 51 }, () => author()), []], [content(), "not a list", []],
    [content(), [author("x".repeat(2001))], []], [content(), [], [{ ...figure(1, "embedded", null), fileName: "plot.png" }]], [content(), [], [{ ...figure(1, "embedded", null), fileName: null }]],
  ];
  for (const [index, [value, authors, figures]] of refused.entries()) {
    assert.throws(() => renderManuscriptArticle(value, authors as AuthorProfile[], figures as ManuscriptFigureManifestEntry[]), TypeError, `original ${index}`);
    same(value, authors as AuthorProfile[], figures as ManuscriptFigureManifestEntry[], `refused ${index}`, true);
    assert.throws(() => manuscriptArticleTex(value, authors as AuthorProfile[], figures as ManuscriptFigureManifestEntry[], LIGHTWEIGHT_DIFFERENCES), TypeError, `lightweight ${index}`);
  }
  for (const value of [null, content(), { title: " ", abstract: "", sections: [], bibliography: [] }, { ...content(), sections: [{ heading: 1, text: "" }] }])
    assert.equal(isManuscriptArticleContent(value), v4IsContent(value));
});

test("M13a B2 parity: 300 manuscripts mixed from these pieces by a seeded generator give the original's TeX byte for byte", () => {
  const seed = fuzzSeed(1300);
  const next = random(seed);
  const pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  for (let index = 0; index < 300; index++) {
    const sections = Array.from({ length: 1 + Math.floor(next() * 5) }, () => ({ heading: pick(HEADINGS),
      text: Array.from({ length: 1 + Math.floor(next() * 3) }, () => pick(SECTION_TEXTS)).join(next() < 0.7 ? "\n\n" : "\n") }));
    const bibliography = Array.from({ length: Math.floor(next() * 4) }, (_, entry) => ({ ...(next() < 0.8 ? { id: pick(["b1", "b2", "twice", "table-metadata", `e${entry}`]) } : {}),
      citation: pick(["Plain entry (2020).", "Entry with $x^2$ and <math><mn>3</mn></math> MathML.", String.raw`\input{x} & % entry`, "[7] Numbered entry.", "Entrée ≈ σ⁴ 中文"]) }));
    const value = { title: pick(["T", "Title with $q$ and [@b1]", "Saved\ntitle", "αβ ≈ title"]), abstract: pick(["", "An abstract with [@b1] and $$x=1$$.", SECTION_TEXTS[17]]), sections, bibliography,
      ...(next() < 0.5 ? { figureTableReferences: [{ id: pick(["fig1", "fig4", "table-metadata"]), caption: "Recorded caption $y$." }] } : {}),
      ...(next() < 0.5 ? { limitations: [pick(["A limitation.", "With $z$ [@b1].", ""])] } : {}) };
    same(value, pick(AUTHOR_SETS), pick(FIGURE_SETS), `generated ${index} (seed ${seed})`);
  }
});
