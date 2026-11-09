// M18: generic reading-version link typography. All fixtures are synthetic; no
// provider, filesystem target lookup or PDF compiler is involved.
import assert from "node:assert/strict";
import test from "node:test";
import { literalText, renderMarkdownBody, renderMarkdownDocument, tableCellLines } from "../../src/lightweight/render/markdown.js";
import { LIGHTWEIGHT_DIFFERENCES, manuscriptArticleTex, markdownManuscriptTex } from "../../src/lightweight/render/manuscript/article.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";

const withoutBreaks = (tex: string) => tex.replaceAll("\\allowbreak{}", "");
const destination = (path: string) => `(\\texttt{${withoutBreaks(literalText(path))}})`;

test("M18: relative paths, anchors, absolute paths and Windows destinations retain both label and complete target", () => {
  for (const path of ["stages/19-final/files/report.md", "../sources/result.json#L12", "#validation", "/recorded/results.csv",
    String.raw`E:\research\results\fit.json`, String.raw`\\server\research\report.pdf`]) {
    const tex = renderMarkdownBody(`See [Recorded result](${path}).`);
    assert.equal(withoutBreaks(tex), `See Recorded result ${destination(path)}.\\par`, path);
    assert.doesNotMatch(tex, /\\(?:href|url|input|includegraphics)\b/);
  }
});

test("M18: HTTP links keep their established inert label-and-address typography, including query punctuation", () => {
  const target = "https://example.org/paper_v2?q=a%2Fb&size=25#result";
  const tex = renderMarkdownBody(`[Source](${target})`);
  assert.equal(withoutBreaks(tex), `Source ${destination(target)}\\par`);
  assert.ok(tex.includes("example.\\allowbreak{}org/\\allowbreak{}"));
  assert.doesNotMatch(tex, /\\(?:href|url)\b/);
});

test("M18: balanced parentheses, angle-enclosed spaces and escaped parentheses keep the complete destination", () => {
  for (const [source, path] of [
    ["[Proof](results/check_(v2_(full)).md)", "results/check_(v2_(full)).md"],
    [String.raw`[Proof](results/check\(v2\).md)`, String.raw`results/check\(v2\).md`],
    ["[Proof](<results/final report (v2).md>)", "results/final report (v2).md"],
    [String.raw`[Proof](<E:\research draft\Final (v2).md>)`, String.raw`E:\research draft\Final (v2).md`],
    ["[Proof](https://example.org/Function_(mathematics))", "https://example.org/Function_(mathematics)"],
  ]) assert.equal(withoutBreaks(renderMarkdownBody(`${source}, after.`)), `Proof ${destination(path)}, after.\\par`, source);
});

test("M18: labels retain safe math, code, emphasis and nested brackets without losing the target", () => {
  const tex = renderMarkdownBody("[$x_i$ **fit** `a]b` [record]](results/fit.json)");
  assert.ok(tex.includes("\\APSourceFitMath{\\textstyle}{x_i}"), tex);
  assert.ok(tex.includes("\\textbf{fit}"), tex);
  assert.ok(tex.includes("\\texttt{a]b} [record]"), tex);
  assert.ok(withoutBreaks(tex).includes(destination("results/fit.json")), tex);
  assert.ok(!tex.includes("](results/"), tex);
});

test("M18: an unmatched label dollar stays literal and cannot consume the formula after the HTTP link", () => {
  const target = "https://example.org/paper";
  const tex = withoutBreaks(renderMarkdownBody(`[price $5](${target}) and $x$`));
  assert.equal(tex, `price \\$5 ${destination(target)} and \\APSourceFitMath{\\textstyle}{x}\\par`);
});

test("M18: an unmatched label backtick stays literal and cannot consume the code span after the HTTP link", () => {
  const target = "https://example.org/paper";
  const tex = withoutBreaks(renderMarkdownBody(`[code \`open](${target}) then \`z\``));
  assert.equal(tex, `code \`open ${destination(target)} then \\texttt{z}\\par`);
});

test("M18: bounded literal fallback for an unmatched dollar label preserves the following formula and next link", () => {
  const first = "[price $5](https://example.org/paper)";
  const tex = withoutBreaks(renderMarkdownBody(`${first} and $x$; [Next](next.md)`));
  assert.equal(tex, `${withoutBreaks(literalText(first))} and \\APSourceFitMath{\\textstyle}{x}; Next ${destination("next.md")}\\par`);
});

test("M18: bounded literal fallback for an unmatched backtick label preserves the following code and next link", () => {
  const first = "[code `open](https://example.org/paper)";
  const tex = withoutBreaks(renderMarkdownBody(`${first} then \`z\`; [Next](next.md)`));
  assert.equal(tex, `${withoutBreaks(literalText(first))} then \\texttt{z}; Next ${destination("next.md")}\\par`);
});

test("M18: a closed code label owns its internal link delimiter and keeps the true outer destination", () => {
  for (const [source, label] of [["[`a](b)`](local.md)", "\\texttt{a](b)}"],
    ["[prefix `a](b)` suffix](local.md)", "prefix \\texttt{a](b)} suffix"]])
    assert.equal(withoutBreaks(renderMarkdownBody(source)), `${label} ${destination("local.md")}\\par`, source);
  for (const ambiguous of ["[`a](b)`]", "[`a](b)` suffix]"])
    assert.equal(withoutBreaks(renderMarkdownBody(ambiguous)), `${withoutBreaks(literalText(ambiguous))}\\par`);
  const ambiguous = withoutBreaks(renderMarkdownBody("[`a](b)` [$open](local.md)"));
  assert.equal(ambiguous, `[\`a](b)\` \\$open ${destination("local.md")}\\par`);
  assert.ok(!ambiguous.includes(destination("b")), "the ambiguous internal candidate remains literal, never a claimed destination");
});

test("M18: a closed math label owns its internal link delimiter and keeps the true outer destination", () => {
  const tex = withoutBreaks(renderMarkdownBody("[$x](y)$](local.md)"));
  assert.equal(tex, `\\APSourceFitMath{\\textstyle}{x](y)} ${destination("local.md")}\\par`);
});

test("M18: code spans, fenced code and mathematics own their link-shaped contents", () => {
  const link = "[record](results/fit.json)";
  for (const source of [`\`${link}\``, `\`\`${link} \` note\`\``, `~~~text\n${link}\n~~~`, `$${link}$`, `\\[${link}\\]`]) {
    const tex = withoutBreaks(renderMarkdownBody(source));
    assert.ok(tex.includes(link), `${source}: ${tex}`);
    assert.ok(!tex.includes(`record ${destination("results/fit.json")}`), `${source}: link syntax must stay owned by its enclosing span`);
  }
});

test("M18: escaped links, images, incomplete syntax and unsupported titles remain complete literal text", () => {
  for (const source of [String.raw`\[record](results/fit.json)`, "![plot](figures/plot.png)", "[label](results/(open.md)",
    "[label](<results/open.md)", '[label](results/fit.json "title")', "[label](results/final report.md)", "[label](results/\nfit.json)",
    "[label]", "[label]()", "[](results/fit.json)"]) {
    assert.equal(withoutBreaks(renderMarkdownBody(source)), `${withoutBreaks(literalText(source))}\\par`, source);
  }
});

test("M18: unsupported URI schemes stay literal, and source TeX in any label or target never becomes executable", () => {
  for (const path of ["javascript:alert(1)", "data:text/html,<script>", "file:///C:/secret", "vbscript:run", "ftp://example.org/x", "mailto:a@example.org"]) {
    const source = `[unsafe](${path})`;
    assert.equal(withoutBreaks(renderMarkdownBody(source)), `${withoutBreaks(literalText(source))}\\par`, path);
  }
  const tex = renderMarkdownBody(String.raw`[\input{secret}](results/\write18{cmd}_#%&.md) and [$\input{secret}$](safe.md)`);
  assert.doesNotMatch(tex, /\\(?:input|write|href|url)\b/);
  assert.ok(tex.includes("\\textbackslash{}input\\{secret\\}"), tex);
  assert.ok(tex.includes("\\textbackslash{}\\allowbreak{}write18\\{cmd\\}"), tex);
  assert.ok(withoutBreaks(tex).includes(destination(String.raw`results/\write18{cmd}_#%&.md`)), tex);
});

test("M18: links in table cells stay whole across a label's br, and only the outer br splits the cell", () => {
  const source = "[first<br>second](results/check_(v2).md)<br>after";
  assert.deepEqual(tableCellLines(source, true), ["[first<br>second](results/check_(v2).md)", "after"]);
  const tex = renderMarkdownBody(`| Source | Value |\n| --- | --- |\n| ${source} | $x_i$ |`);
  assert.ok(withoutBreaks(tex).includes(`{}first<br>second ${destination("results/check_(v2).md")}\\newline{}after`), tex);
  assert.ok(tex.includes("\\APSourceFitMath{\\textstyle}{x_i}"), tex);
});

test("M18: long path segments and Windows separators allow line breaks while every destination character survives", () => {
  const path = "E:\\recorded\\" + "a".repeat(180) + "/stage-19/results_v2.json#final";
  const tex = renderMarkdownBody(`[Long result](${path})`);
  assert.equal(withoutBreaks(tex), `Long result ${destination(path)}\\par`);
  assert.ok(tex.includes("\\textbackslash{}\\allowbreak{}"), tex);
  assert.ok(tex.includes(`${"a".repeat(36)}\\allowbreak{}`), tex);
  assert.ok(tex.includes("results\\_\\allowbreak{}v2.\\allowbreak{}json\\#\\allowbreak{}final"), tex);
});

test("M18: the same reading renderer covers headings, lists, document body and Markdown appendix blocks; literalText stays literal", () => {
  const source = "[Record](stages/19-final/files/report.md)";
  const rendered = `Record ${destination("stages/19-final/files/report.md")}`;
  const tex = withoutBreaks(renderMarkdownDocument({ title: "T", notices: [], body: `## ${source}\n\n- ${source}\n\n${source}`,
    sections: [{ heading: "Issues", markdown: source }, { heading: "Appendix", blocks: [{ markdown: source, keepTogether: true }] }] }));
  assert.equal(tex.split(rendered).length - 1, 5, tex);
  assert.equal(withoutBreaks(literalText(source)), source, "the manuscript's literal encoder contract does not parse links");
});

test("M18: historical HTTP-only table boundaries remain unchanged while v4 displays closed HTTP links inertly", () => {
  const local = "[first<br>second](local.md)", http = "[web<br>source](https://example.org/x)";
  assert.deepEqual(tableCellLines(`${local}<br>after`), ["[first", "second](local.md)", "after"]);
  assert.deepEqual(tableCellLines(`${http}<br>after`), [http, "after"]);
  const markdown = `# Title\n\n## Results\n\n| Local | HTTP |\n| --- | --- |\n| ${local} | ${http} |`;
  // The original boundary policy and pre-v4 literal link presentation remain
  // independently testable; do not replace them with the reading local-link rule.
  const historical = withoutBreaks(manuscriptArticleTex(manuscriptFromMarkdown(markdown), [], [], {
    ...LIGHTWEIGHT_DIFFERENCES, markdownLinks: false,
  }));
  assert.ok(historical.includes("[first\\newline{}second](local.md)"), historical);
  assert.ok(historical.includes(http), historical);
  assert.ok(!historical.includes(local), "historical local-link boundary still splits only its br");
  assert.doesNotMatch(historical, /\\(?:href|url)\b/);

  const tex = withoutBreaks(markdownManuscriptTex(markdown));
  assert.ok(tex.includes("[first\\newline{}second](local.md)"), tex);
  assert.ok(tex.includes("web<br>source ({\\ttfamily\\NoCaseChange{https://example.org/x}})"), tex);
  assert.ok(!tex.includes(http), "v4 removes only closed HTTP link markup, preserving the complete label and URL");
  assert.ok(!tex.includes(local), "the manuscript retains its original two-line local-link cell");
  assert.doesNotMatch(tex, /\\(?:href|url)\b/);
});
