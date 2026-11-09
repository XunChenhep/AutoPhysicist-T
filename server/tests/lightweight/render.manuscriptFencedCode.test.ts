// Neutral presentation/security regressions only. No provider, compiler,
// queue, engine, scientific output or frozen instance is invoked.
import assert from "node:assert/strict";
import test from "node:test";
import { literalText, renderMarkdownBody } from "../../src/lightweight/render/markdown.js";
import { LIGHTWEIGHT_DIFFERENCES, manuscriptArticleTex, NO_DIFFERENCES, parseManuscriptBlocks,
  type ManuscriptDifferences } from "../../src/lightweight/render/manuscript/article.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";

const value = (text: string) => ({ title: "Neutral code presentation", abstract: "",
  sections: [{ heading: "Body", text }], bibliography: [{ id: "source", citation: "Neutral reference." }] });
const article = (text: string, differences: Readonly<ManuscriptDifferences> = LIGHTWEIGHT_DIFFERENCES) => manuscriptArticleTex(value(text), [], [], differences);
const withoutBreaks = (tex: string) => tex.replaceAll("\\allowbreak{}", "");
const code = (tex: string) => {
  const start = tex.indexOf("\\begingroup\\small\\ttfamily\\raggedright");
  assert.ok(start >= 0, "a manuscript code block uses monospaced ragged-right lines");
  return tex.slice(start, tex.indexOf("\\endgroup", start) + "\\endgroup".length);
};
const blocks = (text: string) => parseManuscriptBlocks(text, true, true, true, true);

test("future manuscript fences hide delimiter/language lines and keep ordinary prose before and after the code", () => {
  const source = "Before $a$.\n\n```powershell\nnode tools/check.mjs --mode=neutral\n```\n\nAfter $b$.", original = source;
  const tex = article(source), rendered = withoutBreaks(code(tex));
  assert.ok(rendered.includes("node") && rendered.includes("tools/check.mjs") && rendered.includes("mode=neutral"));
  assert.ok(!tex.includes("```") && !tex.includes("powershell") && !tex.includes("Source code"));
  assert.ok(tex.includes("Before \\APManuscriptInlineMath{a}") && tex.includes("After \\APManuscriptInlineMath{b}"));
  assert.equal(source, original);
  assert.equal(LIGHTWEIGHT_DIFFERENCES.fencedCode, true);
  assert.equal(NO_DIFFERENCES.fencedCode, false);
});

test("fence parsing preserves every raw byte, start offset, line number, indentation and empty line", () => {
  const interior = ["  first", "\tsecond", "", "   ", "last"], fenced = `  ~~~~text\r\n${interior.join("\r\n")}\r\n  ~~~~~\r\n`;
  const source = `Before.\r\n\r\n${fenced}\r\nAfter.`, parsed = blocks(source);
  assert.equal(parsed.map(block => block.text).join(""), source);
  assert.deepEqual(parsed.map(block => block.kind), ["prose", "fencedCode", "prose"]);
  const found = parsed[1]; assert.ok(found.kind === "fencedCode");
  assert.equal(found.text, fenced); assert.equal(found.startOffset, source.indexOf("  ~~~~text")); assert.equal(found.startLine, 3);
  assert.deepEqual(found.codeLines, interior);
  const rendered = code(article(source));
  assert.equal((rendered.match(/\\noindent\\strut /g) ?? []).length, interior.length);
  assert.ok(rendered.includes("\\noindent\\strut \\hspace*{1.2em}") && rendered.includes("\\noindent\\strut \\hspace*{2.4em}"), "spaces and tabs retain visible leading indentation");
  assert.ok(rendered.includes("\\noindent\\strut \\par"), "an empty line keeps a visible baseline");
});

test("both delimiter characters require a same-character whitespace-only close at least as long as the opener", () => {
  for (const delimiter of ["`", "~"]) {
    const opening = delimiter.repeat(4), opposite = delimiter === "`" ? "~~~~" : "````";
    const interior = ["first", delimiter.repeat(3), opposite, `${opening} trailing-text`, "last"];
    const source = `${opening}neutral\n${interior.join("\n")}\n${delimiter.repeat(5)}\nAfter.`;
    const parsed = blocks(source), found = parsed[0]; assert.ok(found.kind === "fencedCode");
    assert.deepEqual(found.codeLines, interior);
    assert.equal(parsed.map(block => block.text).join(""), source);
    assert.equal(parsed[1].text, "After.");
    const rendered = withoutBreaks(code(article(source)));
    for (const line of interior) assert.ok(rendered.includes(literalText(line).replaceAll(" ", "\\hspace*{0.6em}")), line);
    assert.ok(!rendered.includes(`${opening}neutral`));
  }
});

test("unclosed fences retain their whole remaining source as inert code, including apparent tables/headings", () => {
  for (const opening of ["```neutral", "~~~~neutral"]) {
    const interior = ["first", "", "## Still code", "| A | B |", "| --- | --- |", "| x | y |"];
    const source = `${opening}\n${interior.join("\n")}`, found = blocks(source)[0];
    assert.ok(found.kind === "fencedCode"); assert.equal(found.text, source); assert.deepEqual(found.codeLines, interior);
    const tex = article(source);
    assert.ok(!tex.includes(opening) && !tex.includes("\\section{Still code}") && !tex.includes("\\begin{table}"));
    assert.equal((code(tex).match(/\\noindent\\strut /g) ?? []).length, interior.length);
  }
});

test("a fence adjacent to a table remains an independent literal code block without changing historical parsing", () => {
  for (const delimiter of ["```", "~~~~"]) {
    const table = "| A | B |\n| --- | --- |\n| x | y |\n";
    const source = `${table}${delimiter}text\nnode check.mjs\n${delimiter}\nAfter $u$.`;
    const parsed = blocks(source);
    assert.deepEqual(parsed.map(block => block.kind), ["table", "fencedCode", "prose"]);
    assert.equal(parsed.map(block => block.text).join(""), source);
    assert.equal(parsed[1].startOffset, table.length);
    assert.equal(parsed[1].startLine, 4);
    const rendered = article(source);
    assert.ok(withoutBreaks(code(rendered)).includes("check.mjs"));
    assert.ok(!rendered.includes(`${delimiter}text`));
    assert.ok(rendered.includes("\\APManuscriptInlineMath{u}"));
    assert.equal(manuscriptArticleTex(value(source), [], [], NO_DIFFERENCES), renderManuscriptArticle(value(source), [], []));
    assert.deepEqual(parseManuscriptBlocks(source).map(block => block.kind), ["literal"]);
    const bound = { ...value(`Table [table-a]: Neutral caption\n${source}`),
      figureTableReferences: [{ id: "table-a", caption: "Neutral caption", kind: "table" }] };
    assert.ok(!manuscriptArticleTex(bound).includes("Referenced material not embedded"), "a rendered adjacent table cannot be reported as absent");
    assert.equal(manuscriptArticleTex(bound, [], [], NO_DIFFERENCES), renderManuscriptArticle(bound, [], []));
  }
});

test("code owns citation/math/TeX/table/heading/emphasis tokens, and an unsafe language label remains inert", () => {
  const interior = [String.raw`$x$ \[y=z\tag{1}\] [@source] **bold**`, String.raw`\input{secret}\write18{run}\end{document}`,
    "## References", "[1] A code example.", "| A | B |", "| --- | --- |", "| x | y |"];
  const source = "```" + String.raw`\input{label}\write18{run}` + `\n${interior.join("\n")}\n\`\`\`\n\nReal [@source] and $u$.`;
  const tex = article(source), rendered = withoutBreaks(code(tex));
  assert.ok(rendered.includes("\\$x\\$") && rendered.includes("[@source]") && rendered.includes("**bold**"));
  assert.ok(rendered.includes(String.raw`\textbackslash{}tag\{1\}`));
  for (const token of ["\\cite{", "\\APManuscriptEquation{", "\\APManuscriptInlineMath{", "\\section{", "\\begin{table}", "\\textbf{",
    "\\input{secret}", "\\write18{run}", "\\end{document}"]) assert.ok(!rendered.includes(token), token);
  assert.ok(rendered.includes(String.raw`\textbackslash{}input\{secret\}`) && rendered.includes(String.raw`\textbackslash{}write18\{run\}`));
  assert.ok(!tex.includes("APManuscriptMeasurementTag") && !tex.includes("label"));
  assert.equal((tex.match(/\\cite\{reference-1\}/g) ?? []).length, 1, "only the real prose citation is active");
  assert.ok(tex.includes("\\APManuscriptInlineMath{u}"));
});

test("long Windows paths and unpunctuated arguments wrap only between complete escaped characters", () => {
  const component = "abcdefgh".repeat(24), path = `C:\\neutral\\${component}\\result_file.json`, token = "UVWXYZab".repeat(20);
  const rendered = code(article("```text\n" + path + "\n" + token + "\n```"));
  assert.ok(rendered.includes("abcdefgh\\allowbreak{}abcdefgh") && rendered.includes("UVWXYZab\\allowbreak{}UVWXYZab"));
  assert.ok(withoutBreaks(rendered).includes(withoutBreaks(literalText(path))) && withoutBreaks(rendered).includes(token));
  assert.ok(!/\\textback\\allowbreak|\\textbackslash\{\\allowbreak/.test(rendered), "breaks cannot split an escaping command");
  assert.ok(!/\\(?:resizebox|scalebox)|\\tiny/.test(rendered));
});

test("fenced code alone is independent of Unicode font opt-in and the historical reading-code output", () => {
  const source = "```text\nσ α ≈ x⁴\n```";
  const tex = article(source, { ...NO_DIFFERENCES, fencedCode: true });
  assert.ok(!tex.includes("\\APSourceGreek") && !tex.includes("\\APSourceSymbol"), "disabled text fallback cannot leave undefined code-font macros");
  const reading = renderMarkdownBody("```text\nabcdefghabcdefgh\n```"), rendered = code(article("```text\nabcdefghabcdefgh\n```"));
  assert.ok(reading.includes("Source code (text, literal)") && reading.includes("abcdefghabcdefgh"));
  assert.ok(rendered.includes("abcdefgh\\allowbreak{}abcdefgh"));
});

test("every-off output retains frozen v4 bytes across closed/mismatched/unclosed fences, tables and inert math", () => {
  const fixtures = ["```text\nnode check.mjs\n```", "~~~~text\n~~~\n```\n## Still code\n~~~~~\nAfter $x$.",
    "```text\n\\input{secret} [@source] $x$\n\n| A | B |\n| --- | --- |\n| x | y |", "Before.\r\n~~~\r\n  x\r\n\r\n~~~\r\nAfter."];
  for (const source of fixtures) {
    assert.equal(manuscriptArticleTex(value(source), [], [], NO_DIFFERENCES), renderManuscriptArticle(value(source), [], []), source);
    assert.deepEqual(parseManuscriptBlocks(source), parseManuscriptBlocks(source, false, false, false, false));
    assert.equal(parseManuscriptBlocks(source).map(block => block.text).join(""), source);
    const manuscript = manuscriptFromMarkdown(`# Title\n\n## Body\n\n${source}`);
    assert.equal(manuscriptArticleTex(manuscript, [], [], NO_DIFFERENCES), renderManuscriptArticle(manuscript, [], []));
  }
  const ordinary = "Before $x$.\n\n| A | B |\n| --- | --- |\n| x | y |";
  assert.equal(article(ordinary), article(ordinary, { ...LIGHTWEIGHT_DIFFERENCES, fencedCode: false }), "no-fence manuscripts keep exact pre-fix bytes");
});
