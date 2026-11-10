// Pure syntax/layout regression: no compiler, engine, science input, service or API.
import assert from "node:assert/strict";
import test from "node:test";
import { LIGHTWEIGHT_DIFFERENCES, MANUSCRIPT_RENDERER, manuscriptArticleTex, markdownManuscriptTex, NO_DIFFERENCES, parseManuscriptBlocks } from "../../src/lightweight/render/manuscript/article.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";

const TABLE = "| A | B |\n| --- | --- |\n| one | two |\n";
const blocks = (text: string) => parseManuscriptBlocks(text, true, true);

for (const [open, close] of [["\\[", "\\]"], ["$$", "$$"], ["\\(", "\\)"], ["$", "$"]])
  test(`closed ${open} math keeps a line-leading absolute-value pipe atomic before table detection`, () => {
    const source = `Before ${open}\n|x|\\le y\n${close}\nAfter \\(r_i\\).\n\n${TABLE}`;
    const parsed = blocks(source);
    assert.deepEqual(parsed.map(block => block.kind), ["prose", "table"]);
    assert.equal(parsed[0].text, source.slice(0, source.indexOf(TABLE)));
    assert.equal(parsed.map(block => block.text).join(""), source);
    assert.equal(parsed[1].startLine, 6);
  });

test("closed math owns interior table, caption and fence-looking lines without consuming the next real table", () => {
  const source = `\\[\n| A | B |\n| --- | --- |\nTable [inside]: literal mathematics tokens\n~~~\n\\]\n\n${TABLE}`;
  const parsed = blocks(source);
  assert.deepEqual(parsed.map(block => block.kind), ["prose", "table"]);
  assert.equal(parsed.map(block => block.text).join(""), source);
  assert.equal(parsed[1].startLine, 8);
});

test("a second closed span starting on the first closing line is atomic too, including CRLF offsets", () => {
  const source = `\\[\r\n|x|\r\n\\] then $$\r\n|y|\r\n$$ after.\r\n\r\n${TABLE.replaceAll("\n", "\r\n")}`;
  const parsed = blocks(source);
  assert.deepEqual(parsed.map(block => block.kind), ["prose", "table"]);
  assert.equal(parsed.map(block => block.text).join(""), source);
  assert.equal(parsed[1].startOffset, source.indexOf("| A | B |"));
});

test("escaped closers cannot cut a span; escaped openers and unclosed math keep the old literal boundary", () => {
  const closed = "\\[\n|x| + \\\\]\n|y|\n\\]\n";
  assert.deepEqual(blocks(closed).map(block => block.kind), ["prose"]);
  for (const source of [`\\\\[\n|x|\n\n${TABLE}`, `\\[\n|x|\n\n${TABLE}`]) {
    const parsed = blocks(source);
    assert.ok(parsed.some(block => block.kind === "literal"));
    assert.equal(parsed.at(-1)!.kind, "table");
    assert.equal(parsed.map(block => block.text).join(""), source);
  }
});

test("fenced source math remains literal and cannot consume real tables after the fence", () => {
  const source = `~~~tex\n\\[\n|x|\n\\]\n~~~\n\n${TABLE}`;
  const parsed = blocks(source);
  assert.deepEqual(parsed.map(block => block.kind), ["literal", "prose", "table"]);
  assert.equal(parsed.map(block => block.text).join(""), source);
});

test("the lightweight v2 article typesets safe math and following inline notation without changing its source", () => {
  const body = "# Synthetic title\n\n## Synthetic section\n\n\\[\n|x|\\le y\n\\]\nAfter \\(r_i\\).\n";
  const original = body;
  const tex = markdownManuscriptTex(body, []);
  assert.equal(MANUSCRIPT_RENDERER, "lightweight-manuscript-v22");
  assert.ok(tex.includes("\\APManuscriptEquation{}{|x|\\le y}{}"));
  assert.ok(tex.includes("After \\APManuscriptInlineMath{r_i}{") && tex.includes("r\\_i"));
  assert.equal(body, original);
  assert.equal(LIGHTWEIGHT_DIFFERENCES.closedMathBlocks, true);
});

test("atomic parsing never widens the math grammar or changes wide-table literal decisions", () => {
  for (const command of ["input", "write18"]) {
    const body = `# Synthetic title\n\n## Section\n\n\\[\n|x| + \\${command}{x}\n\\]\n`;
    const tex = markdownManuscriptTex(body, []);
    assert.ok(tex.replaceAll("\\allowbreak{}", "").includes(`\\textbackslash{}${command}`), command);
    assert.ok(!tex.includes(`\\${command}{x}`), command);
  }
  // Structural opt-in alone still has the protected closed grammar. The
  // independent future wrapper option is covered by FutureLayout tests.
  for (const command of ["boxed", "boldsymbol"]) {
    const value = manuscriptFromMarkdown(`# Synthetic title\n\n## Section\n\n\\[\n|x| + \\${command}{x}\n\\]\n`);
    const tex = manuscriptArticleTex(value, [], [], { ...LIGHTWEIGHT_DIFFERENCES, safeMathWrappers: false, boundedMath: false });
    assert.ok(tex.includes(`\\textbackslash{}${command}`), command);
    assert.ok(!tex.includes(`\\${command}{x}`), command);
  }
  const source = "| A | B |\n| --- | --- |\n| \\(a+b+c+d+e+f+g+h+i+j+k+l\\) | x |\n";
  const parsed = blocks(source);
  const rejected = parsed[0];
  assert.ok(rejected.kind === "literal");
  assert.match(rejected.reason!, /inline math too wide/);
  assert.equal(rejected.text, source);
});

test("the new parser opt-in leaves the default and every-off frozen v4 article byte-identical", () => {
  const source = "\\[\n|x|\\le y\n\\]\nAfter \\(r_i\\).\n";
  assert.deepEqual(parseManuscriptBlocks(source, true), parseManuscriptBlocks(source, true, false));
  assert.ok(parseManuscriptBlocks(source, true).some(block => block.kind === "literal"));
  const value = manuscriptFromMarkdown(`# Synthetic title\n\n## Section\n\n${source}`);
  assert.equal(NO_DIFFERENCES.closedMathBlocks, false);
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value, [], []));
});
