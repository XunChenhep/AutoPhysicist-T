// Neutral layout and queue fixtures. No provider, real TeX process or research
// output is generated or edited by these tests.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { LIGHTWEIGHT_DIFFERENCES, MANUSCRIPT_RENDERER, manuscriptArticleTex, markdownManuscriptPresentation,
  NO_DIFFERENCES, parseManuscriptBlocks, type ManuscriptAuthor } from "../../src/lightweight/render/manuscript/article.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { prepareManuscript } from "../../src/lightweight/render/manuscript/prepare.js";
import { manuscriptPdfStatusPath, PdfQueue, readManuscriptPdfStatus } from "../../src/lightweight/render/queue.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";
import { constructedManuscriptTask, RecordingCompiler } from "./helpers/manuscriptPdf.js";

const grid = "| Input | Result |\n| :--- | ---: |\n| A | 0.25 |";
const markdown = (body: string) => `# Neutral layout fixture\n\n## Abstract\n\nNeutral summary.\n\n## Results\n\n${body}\n`;
const blocks = (body: string) => parseManuscriptBlocks(body, true, true, true, true, true);
const author = (extra: Partial<ManuscriptAuthor> = {}): ManuscriptAuthor => ({ id: "neutral", name: "Neutral Writer", affiliation: "Institute",
  address: "", email: "writer@example.test", orcid: "0000-0002-1694-233X", fund: "", ...extra });

for (const caption of ["Table 1. Neutral result.", "Table 7: Missing labels are not renumbered.", "Table 2. Out-of-order label.",
  "Table: Legacy caption.", "Table [neutral-id]: Existing identifier."]) {
  for (const position of ["before", "after"] as const) for (const gap of ["\n", "\n\n"]) {
    test(`one adjacent caption binds once (${position}, ${JSON.stringify(gap)}, ${caption})`, () => {
      const body = position === "before" ? `${caption}${gap}${grid}` : `${grid}${gap}${caption}`;
      const parsed = blocks(body), tables = parsed.filter(block => block.kind === "table");
      assert.equal(tables.length, 1); assert.equal(parsed.map(block => block.text).join(""), body);
      const table = tables[0]; assert.ok(table.kind === "table");
      assert.equal(table.caption, caption.replace(/^Table(?: \[[^\]]+\])?:\s*|^Table \d+[.:]\s*/, ""));
      const result = markdownManuscriptPresentation(markdown(body));
      assert.equal((result.tex.match(/\\caption\{/g) ?? []).length, 1);
      assert.deepEqual(result.warnings, []);
      const label = /^Table (\d+)[.:]/.exec(caption)?.[1];
      if (label) assert.ok(result.tex.includes(`\\renewcommand{\\thetable}{${label}}\n\\caption{`));
      assert.ok(!result.tex.includes(`\\caption{Table ${label ?? ""}`), "no double table prefix");
      assert.equal(body, position === "before" ? `${caption}${gap}${grid}` : `${grid}${gap}${caption}`);
    });
  }
}

test("untitled grids remain untitled; ordinary sentences, nonadjacent captions and code examples are not mined", () => {
  for (const body of [grid, `A sentence mentions Table 1. a result.\n\n${grid}`, `Table 1. Distant caption.\n\n\n${grid}`,
    `Table 1. Caption belongs to prose.\nA separate paragraph.\n\n${grid}`]) {
    const table = blocks(body).find(block => block.kind === "table"); assert.ok(table?.kind === "table");
    assert.equal(table.caption, undefined); assert.equal(blocks(body).map(block => block.text).join(""), body);
  }
  const fenced = "```markdown\nTable 1. Example only.\n" + grid + "\n```";
  assert.equal(blocks(fenced).filter(block => block.kind === "table").length, 0);
  const math = "\\[x=\nTable 1. Example only.\n" + grid + "\n\\]";
  assert.equal(blocks(math).filter(block => block.kind === "table").length, 0);
});

test("ambiguous captions retain every original line and only warn; no unique table is guessed", () => {
  for (const body of [`Table 1. First candidate.\n\n${grid}\n\nTable 2. Second candidate.`,
    `${grid}\n\nTable 1. Between grids.\n\n${grid}`,
    `Table 1. First candidate.\n${grid}\nTable 2. Second candidate.`,
    `${grid}\nTable 1. Between grids.\n${grid}`]) {
    const parsed = blocks(body); assert.equal(parsed.map(block => block.text).join(""), body);
    for (const block of parsed) if (block.kind === "table") assert.equal(block.caption, undefined);
    const result = markdownManuscriptPresentation(markdown(body));
    assert.ok(!result.tex.includes("\\caption{"));
    assert.ok(result.warnings.some(warning => warning.includes("Ambiguous adjacent table captions")));
    assert.ok(result.tex.includes("Table 1."));
  }
});

test("numeric caption safety and existing table limits remain in force", () => {
  const unsafe = `Table 9. Neutral \\input{secret} & 10%.\n${grid}`;
  const tex = markdownManuscriptPresentation(markdown(unsafe)).tex;
  assert.ok(!tex.includes(String.raw`\input{secret}`));
  assert.ok(tex.includes(String.raw`\textbackslash{}input\{secret\}`));
  assert.ok(tex.includes(String.raw`\& 10\%`));
  const tooLong = `Table 1. ${"z".repeat(301)}\n${grid}`;
  // The original 300-character guard remains on the historical/non-long path.
  // Production longTables now keeps bounded longer captions with their grid.
  const historical = parseManuscriptBlocks(tooLong, false, true, true, true, true);
  assert.equal(historical.filter(block => block.kind === "table").length, 0);
  assert.equal(historical.map(block => block.text).join(""), tooLong);
  for (const length of [301, 385, 4000]) {
    const source = `Table 1. ${"z".repeat(length)}\n${grid}`, parsed = blocks(source), table = parsed.find(block => block.kind === "table");
    assert.ok(table && table.long);assert.equal(table.caption, "z".repeat(length));
    assert.equal(parsed.map(block => block.text).join(""), source);
    assert.ok(markdownManuscriptPresentation(markdown(source)).tex.includes("\\begin{longtable}"));
  }
  const overBound = `Table 1. ${"z".repeat(4001)}\n${grid}`;
  assert.equal(blocks(overBound).filter(block => block.kind === "table").length, 0);
  assert.equal(blocks(overBound).map(block => block.text).join(""), overBound);
  for (const source of [`| A | B |\n| -- | --- |\n| x | y |`, `| A | B |\n| --- | --- |\n| ${"x".repeat(181)} | y |`,
    `| A | B |\n| --- | --- |\n| x | y | z |`, `| A | B |\n| --- | --- |\n| x | $$y$$ |`])
    assert.equal(blocks(source).filter(block => block.kind === "table").length, 0);
  const long = `Table 12. Neutral long grid.\n| A | B |\n| --- | --- |\n${Array.from({ length: 14 }, (_, i) => `| ${i} | ${i + 1} |`).join("\n")}`;
  const longTex = markdownManuscriptPresentation(markdown(`${grid}\n\nA separate paragraph.\n\n${long}`)).tex;
  assert.ok(longTex.includes("\\IfFileExists{placeins.sty}{\\usepackage{placeins}}{\\providecommand{\\FloatBarrier}{\\clearpage}}\n\\begin{document}"));
  assert.ok(longTex.includes("\\FloatBarrier\n\\begingroup\n\\renewcommand{\\thetable}{12}\n\\begin{longtable}"));
  assert.ok(longTex.includes("\\end{longtable}\n\\endgroup"));
  assert.doesNotMatch(markdownManuscriptPresentation(markdown(long)).tex, /placeins|FloatBarrier/, "no barrier is needed without preceding floats");
  assert.doesNotMatch(tex, /placeins|FloatBarrier/, "ordinary one-page tables keep their existing float layout");
});

test("authored equation tags stay intact; duplicate or empty labels warn without a new admission gate", () => {
  const body = String.raw`\[x=y\tag{3}\]` + "\n\n" + String.raw`\[u=v\tag{3}\]`;
  const original = body, result = markdownManuscriptPresentation(markdown(body));
  assert.ok(result.tex.includes(String.raw`\APManuscriptEquation{}{x=y\tag{3}}`));
  assert.ok(result.tex.includes(String.raw`\APManuscriptEquation{}{u=v\tag{3}}`));
  assert.ok(result.warnings.some(warning => /equation tags.*repeated/.test(warning)));
  assert.equal(body, original);
  const empty = markdownManuscriptPresentation(markdown(String.raw`\[x=y\tag{}\]`));
  assert.ok(empty.warnings.length > 0); assert.ok(empty.tex.includes("x=y"));
  const fenced = markdownManuscriptPresentation(markdown("```tex\n\\[x=y\\tag{3}\\]\n\\[u=v\\tag{3}\\]\n```"));
  assert.deepEqual(fenced.warnings, []);
});

test("frontmatter removes only renderer-injected workflow notices, preserves limitations and links the canonical ORCID by the author", () => {
  const source = markdown("Scientific limitation: the estimate is unresolved.\nSaved author details is literal authored prose.");
  const profiles = [author(), author({ id: "nameless", name: "", affiliation: "Other Institute" })];
  const frozen = JSON.stringify(profiles), result = markdownManuscriptPresentation(source, profiles);
  assert.ok(result.tex.includes(String.raw`\author{Neutral Writer\APAuthorOrcid{https://orcid.org/0000-0002-1694-233X}}`));
  assert.ok(!result.tex.includes("Manuscript draft. Publication readiness has not been established."));
  assert.ok(!result.tex.includes("Saved author details (name not supplied):"));
  assert.ok(result.tex.includes("Scientific limitation: the estimate is unresolved."));
  assert.ok(result.tex.includes("Saved author details is literal authored prose."));
  assert.ok(result.warnings.some(warning => warning.includes("without a name")));
  assert.equal(JSON.stringify(profiles), frozen);
  const arbitrary = markdownManuscriptPresentation(source, [author({ orcid: String.raw`not-an-ID \input{secret}` })]);
  assert.doesNotMatch(arbitrary.tex, /not-an-ID|\\input\{secret\}|\\APAuthorOrcid/);
  assert.match(arbitrary.warnings[0], /invalid ORCID iD for author 1/);
  assert.equal(manuscriptArticleTex(manuscriptFromMarkdown(source), profiles, [], NO_DIFFERENCES), renderManuscriptArticle(manuscriptFromMarkdown(source), profiles, []));
  const previous = manuscriptArticleTex(manuscriptFromMarkdown(source), profiles, [], { ...LIGHTWEIGHT_DIFFERENCES, scholarlyFrontmatter: false, adjacentTableCaptions: false });
  assert.ok(previous.includes("Manuscript draft. Publication readiness has not been established."));
  assert.ok(previous.includes("Saved author details (name not supplied): Other Institute"));
});

test("new recipe records metadata prospectively and startup scan leaves an old available v9 PDF and source untouched", async t => {
  const source = markdown(`Table 1. Neutral caption.\n${grid}`);
  const { root, delivery } = await constructedManuscriptTask(t, { stageId: "manuscript_review", files: [{ givenName: "neutral.md", content: source }], authors: [author()] });
  const store = new FileRunStore(root), compiler = new RecordingCompiler(), firstQueue = new PdfQueue({ compiler: compiler.compile });
  firstQueue.enqueue(root, "manuscript_review", "delivery", "manuscript"); await firstQueue.idle(); firstQueue.dispose();
  const status = await readManuscriptPdfStatus(store, "manuscript_review"); assert.ok(status);
  assert.equal(status.attempts[0].renderer, MANUSCRIPT_RENDERER);
  status.attempts[0].renderer = "lightweight-manuscript-v9";
  await store.writeJson(manuscriptPdfStatusPath("manuscript_review"), status);
  const paths = [manuscriptPdfStatusPath("manuscript_review"), status.attempts[0].texPath!, status.attempts[0].pdfPath!,
    status.attempts[0].logPath!, "stages/23-manuscript_review/files/neutral.md", "stages/23-manuscript_review/delivery.json"];
  const hashes = await Promise.all(paths.map(async file => createHash("sha256").update(await store.readBytes(file)).digest("hex")));
  const nextQueue = new PdfQueue({ compiler: compiler.compile });
  try {
    await nextQueue.enqueueDelivered(root); await nextQueue.idle();
    assert.equal(compiler.manuscripts.length, 1, "a new renderer version alone is not a regeneration trigger");
    assert.deepEqual(await Promise.all(paths.map(async file => createHash("sha256").update(await store.readBytes(file)).digest("hex"))), hashes);
    const prepared = await prepareManuscript(store, "manuscript_review", delivery); assert.ok(prepared?.compile);
    assert.ok(prepared.layout.some(line => line.includes("Publication readiness has not been established")));
  } finally { nextQueue.dispose(); }
});
