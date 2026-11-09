// Neutral layout inputs only; no paper-specific equations or generated results.
import assert from "node:assert/strict";
import test from "node:test";
import { renderMarkdownBody } from "../../src/lightweight/render/markdown.js";
import { safeReadingMathPreview, type ReadingMathOptions } from "../../src/lightweight/render/readingMath.js";

const options: ReadingMathOptions = { parenthesizedTableMath: true, compactTableMath: true, inlineSmallmatrix: true };
const legacy: ReadingMathOptions = { parenthesizedTableMath: true, inlineSmallmatrix: true };
const details = "Table rendered as row details";
const table = (headers: string[], rows: string[][]) => [headers, headers.map(() => "---"), ...rows].map(r => "| " + r.join(" | ") + " |").join("\n");
const flat = (tex: string) => tex.replaceAll("\\allowbreak{}", "");

test("reading keeps a compact paired parameter table despite verbose unit spelling", () => {
  const first = String.raw`0.0471\ \mathrm{MeV}^{-2}`, second = String.raw`-0.01234\ \mathrm{m}^{-4}`;
  const body = table(["Parameter", "Value", "Parameter", "Value"], [["q", `\\(${first}\\)`, "r", `\\(${second}\\)`], ["s", "3", "t", "5"]]);
  const original = body, old = renderMarkdownBody(body, legacy), rendered = renderMarkdownBody(body, options);
  assert.ok(old.includes(details));
  assert.ok(!rendered.includes(details)); assert.ok(rendered.includes("\\begin{longtable}"));
  assert.ok(rendered.includes(`{${first}}`) && rendered.includes(`{${second}}`));
  assert.equal(body, original); assert.equal(renderMarkdownBody(body, { ...legacy, compactTableMath: false }), old);
});

test("moderate claim prose stays in a table when its complete coordinate expression fits", () => {
  const math = String.raw`(\lambda,t)=(0.135,0.002)\ \mathrm{s}`;
  const body = table(["Statement", "Location", "Evidence"], [[`The source reports \\(${math}\\).`, "Section four, second paragraph.", "A reported value, without independent measurement."]]);
  const rendered = renderMarkdownBody(body, options);
  assert.ok(renderMarkdownBody(body, legacy).includes(details));
  assert.ok(rendered.includes("\\begin{longtable}") && !rendered.includes(details));
  for (const text of ["The source reports", "Section four, second paragraph.", "without independent measurement.", `{${math}}`]) assert.ok(rendered.includes(text), text);
});

test("a long dollar spelling of a short valid fraction can use the same reading-only exception", () => {
  const math = String.raw`\frac{\mathrm{north}+\mathrm{west}+\mathrm{east}}{\mathrm{south}+\mathrm{range}}`;
  assert.ok(math.length >= 80);
  const body = table(["Name", "Expression"], [["A", `$${math}$`]]);
  assert.ok(renderMarkdownBody(body).includes(details));
  const rendered = renderMarkdownBody(body, options);
  assert.ok(!rendered.includes(details)); assert.ok(rendered.includes(`{${math}}`));
});

for (const [columns, threshold] of [[2, 45], [3, 30], [4, 22]]) {
  for (const length of [threshold - 1, threshold, threshold + 1]) {
    test(`linear math retains the ${threshold}-character fallback boundary for ${columns} columns, length ${length}`, () => {
      const math = "q=" + "x".repeat(length - 2), row = ["A", `\\(${math}\\)`, ...Array(columns - 2).fill("ok")];
      const body = table(["Name", "Expression", ...Array(columns - 2).fill("Status")], [row]);
      assert.equal(renderMarkdownBody(body, options).includes(details), length >= threshold);
      assert.equal(renderMarkdownBody(body, options).includes(`{${math}}`), true);
    });
  }
}

test("a long word inside a valid text command is measured as text, not as one command token", () => {
  const math = String.raw`\mathrm{abcdefghijklmnopqrstuvwxabcdefghijklmnopqrstuvwx}`;
  const body = table(["Name", "Expression"], [["A", `\\(${math}\\)`]]);
  assert.ok(renderMarkdownBody(body, options).includes(details));
  assert.ok(renderMarkdownBody(body, options).includes(`{${math}}`));
});

test("a long prose cell still uses complete page-breakable details", () => {
  const prose = "A neutral sentence with all details retained. ".repeat(16), body = table(["Name", "Description"], [["A", prose]]);
  const rendered = renderMarkdownBody(body, options);assert.ok(rendered.includes(details));
  assert.ok(flat(rendered).includes(prose.trim()));
});

for (const delimiters of [["\\[", "\\]"], ["$$", "$$"]]) {
  test(`display notation ${delimiters[0]} retains details rather than invoking the compact inline exception`, () => {
    const body = table(["Name", "Expression"], [["A", delimiters[0] + "q=x" + delimiters[1]]]);
    assert.ok(renderMarkdownBody(body, options).includes(details));
  });
}

test("multirow inline mathematics does not use the compact exception", () => {
  const math = String.raw`\begin{smallmatrix} a&b\\c&d\\e&f\\g&h\end{smallmatrix}`;
  assert.ok(math.length >= 45);
  const body = table(["Name", "Expression"], [["A", `\\(${math}\\)`]]);
  assert.ok(renderMarkdownBody(body, options).includes(details));
  assert.ok(renderMarkdownBody(body, options).includes(`{${math}}`));
});

for (const unsafe of [String.raw`\input{outside}`, String.raw`\write18{outside}`, String.raw`\mathrmExtra{x}`, String.raw`\frac{x}{`, String.raw`\unknown{x}`]) {
  test(`compact layout never makes unsafe or incomplete mathematics executable: ${unsafe}`, () => {
    const math = unsafe + "+" + "x".repeat(50), body = table(["Name", "Expression"], [["A", `\\(${math}\\)`]]);
    const rendered = renderMarkdownBody(body, options);
    assert.equal(safeReadingMathPreview(math, options), undefined);
    assert.ok(rendered.includes(details)); assert.ok(!rendered.includes(`{${math}}`));
    assert.ok(flat(rendered).includes("\\textbackslash{}"));
  });
}

test("independent short dollar formulas cannot be joined through a long prose gap", () => {
  const cell = "$a$ " + "neutral words ".repeat(9) + "$b$";
  const body = table(["Name", "Description"], [["A", cell]]);
  assert.ok(renderMarkdownBody(body).includes(details), "historical spelling-based behavior remains untouched");
  const rendered = renderMarkdownBody(body, options);
  assert.ok(!rendered.includes(details));assert.ok(rendered.includes("{a}") && rendered.includes("{b}"));
});

for (const cell of ["`\\(" + "q".repeat(90) + "\\)`", "[Manual](https://example.invalid/\\(" + "q".repeat(90) + "\\))", "\\\\(" + "q".repeat(90) + "\\\\)", "\\(" + "q".repeat(90)]) {
  test(`non-math or unclosed delimiters do not trigger a reading formula guard: ${cell.slice(0, 20)}`, () => {
    const body = table(["Name", "Description"], [["A", cell]]);
    assert.equal(renderMarkdownBody(body, options), renderMarkdownBody(body, legacy));
    assert.ok(!renderMarkdownBody(body, options).includes(details));
  });
}

test("a header-only table keeps the historical complete header output", () => {
  const body = table([String.raw`Graph \(p=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\)`, "Description"], []);
  assert.equal(renderMarkdownBody(body, options), renderMarkdownBody(body, legacy));
});

test("wide unbreakable columns and malformed column counts keep existing safe fallback", () => {
  const headers = Array.from({ length: 8 }, (_, i) => `Field${i}`), row = headers.map(h => h + "z".repeat(30));
  assert.ok(renderMarkdownBody(table(headers, [row]), options).includes(details));
  const malformed = "| Name | Value |\n| --- | --- |\n| A | B | C |";
  assert.equal(renderMarkdownBody(malformed, options), renderMarkdownBody(malformed));
  assert.ok(renderMarkdownBody(malformed, options).includes("inconsistent column counts"));
});

test("ordinary tables retain identical output and no caller is implicitly opted in", () => {
  const body = table(["Name", "Value"], [["A", "one"], ["B", "two"]]);
  assert.equal(renderMarkdownBody(body, options), renderMarkdownBody(body));
});
