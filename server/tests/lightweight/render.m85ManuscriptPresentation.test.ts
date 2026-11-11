// M85 presentation-only regressions. Synthetic prose and paths, no research
// answer, model call, compiler, filesystem operation or scientific gate.
import assert from "node:assert/strict";
import test from "node:test";
import { LIGHTWEIGHT_DIFFERENCES, MANUSCRIPT_RENDERER, manuscriptArticleTex, markdownManuscriptTex, NO_DIFFERENCES,
  type ManuscriptDifferences } from "../../src/lightweight/render/manuscript/article.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";

const valueOf = (body: string, heading = "Synthetic section") => ({ title: "Synthetic presentation", abstract: "",
  sections: [{ heading, text: body, level: 1 }], bibliography: [{ id: "r1", citation: "A. Writer, Synthetic reference (2020)." }] });
const article = (body: string, options: Readonly<ManuscriptDifferences> = LIGHTWEIGHT_DIFFERENCES) => manuscriptArticleTex(valueOf(body), [], [], options);
const unbroken = (tex: string) => tex.replaceAll("\\allowbreak{}", "");

test("M85 presentation identity and opt-ins never affect the frozen original path", () => {
  assert.equal(MANUSCRIPT_RENDERER, "lightweight-manuscript-v23");
  assert.deepEqual([LIGHTWEIGHT_DIFFERENCES.inlineMarkup, LIGHTWEIGHT_DIFFERENCES.authoredHeadingNumbers], [true, true]);
  assert.deepEqual([NO_DIFFERENCES.inlineMarkup, NO_DIFFERENCES.authoredHeadingNumbers], [false, false]);
  const value = valueOf("**Table `2`** and $x*y$ [@r1].", "3. Authored title");
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value, [], []));
});

test("M85 explicitly numbered headings keep their entire title without a second REVTeX ordinal at all levels", () => {
  const headings = ["1. First title", "2) Second title", "3.1 Subordinate title", "3.1.1. Detailed title", "IV. Roman title", "A. Appendix title", "**5. Bold title**"];
  const value = { ...valueOf(""), sections: headings.map((heading, index) => ({ heading, text: "Retained body.", level: index % 3 + 1 })) };
  const before = JSON.stringify(value);
  const tex = manuscriptArticleTex(value);
  for (const [index, heading] of headings.entries()) {
    const command = ["section", "subsection", "subsubsection"][index % 3];
    assert.ok(tex.includes(`\\${command}*{${heading.startsWith("**") ? "\\textbf{5. Bold title}" : heading}}`), heading);
  }
  assert.equal(JSON.stringify(value), before);
  assert.ok(manuscriptArticleTex(value, [], [], { ...LIGHTWEIGHT_DIFFERENCES, authoredHeadingNumbers: false }).includes("\\section{1. First title}"));
});

test("M85 unnumbered or number-bearing scientific headings retain ordinary REVTeX numbering", () => {
  for (const heading of ["Introduction", "2D geometry", "2 dimensions", "2026 observations", "3.14e-2 limit", "Ionic analysis", "A method", "(1) remains literal"])
    assert.ok(manuscriptArticleTex(valueOf("Retained.", heading)).includes(`\\section{${heading}}`), heading);
});

test("M85 an explicit Appendix label retains its complete authored title without a second automatic ordinal", () => {
  for (const heading of ["Appendix A. Retained definitions", "Appendix IV: Retained convention", "Appendix 12) Retained records", "**Appendix B. Bold title**"]) {
    const tex = manuscriptArticleTex(valueOf("Retained text.", heading));
    const rendered = heading.startsWith("**") ? "\\textbf{Appendix B. Bold title}" : heading;
    assert.ok(tex.includes(`\\section*{${rendered}}`), heading);
    assert.ok(manuscriptArticleTex(valueOf("Retained.", heading), [], [], { ...LIGHTWEIGHT_DIFFERENCES, authoredHeadingNumbers: false })
      .includes(`\\section{${rendered}}`), "the old heading flag path remains available");
  }
  for (const heading of ["Appendix analysis", "Appendix A discussion", "Appendix Alpha. Analysis", "Appendix 2D. Geometry", "Appendix A."])
    assert.ok(manuscriptArticleTex(valueOf("Retained.", heading)).includes(`\\section{${heading}}`), heading);
});

test("M85 nonnested prose emphasis owns complete inline code instead of splitting its delimiter stars", () => {
  const tex = article("**Table `2` — retained label.** Then *use `helper_name` safely*.");
  assert.ok(tex.includes("\\textbf{Table {\\ttfamily\\NoCaseChange{2}} --- retained label.}"));
  assert.ok(unbroken(tex).includes("\\emph{use {\\ttfamily\\NoCaseChange{helper\\_name}} safely}"));
  assert.ok(!tex.includes("**Table") && !tex.includes("`2`"));
});

test("M85 code, safe inline math and exact citations may coexist inside one ordinary emphasized phrase", () => {
  const tex = article("**Use `q` with $x*y$ [@r1]**. *Missing [@absent] stays visible*.");
  assert.ok(tex.includes("\\textbf{Use {\\ttfamily\\NoCaseChange{q}} with \\APManuscriptCellMath{x*y}{}{\\$x*y\\$} \\cite{reference-1}}"));
  assert.ok(tex.includes("\\emph{Missing [@absent] stays visible}"));
  assert.equal(tex.match(/\\cite\{reference-1\}/g)?.length, 1);
});

test("M85 a wide inline formula in emphasis uses a complete measured fallback, never a float inside its argument", () => {
  const body = "W".repeat(180), tex = article(`**Retain $${body}$ here**.`);
  assert.ok(tex.includes(`\\textbf{Retain \\APManuscriptCellMath{${body}}{`));
  assert.ok(tex.includes("\\newcommand{\\APManuscriptCellMath}[3]") && tex.includes("0.95\\linewidth"));
  assert.ok(!tex.includes(`\\textbf{Retain \\APManuscriptEquation{`) && !tex.includes(`\\textbf{Retain \\begin{figure}`));
  assert.ok(unbroken(tex).includes(`{\\$${body}\\$} here}`));
});

test("M85 inline code is monospaced, case protected and never interprets its code/math/citation content", () => {
  const tex = article("Literal `*code* $x$ [@r1] \\input{secret}`.");
  const plain = unbroken(tex);
  assert.ok(plain.includes("{\\ttfamily\\NoCaseChange{*code* \\$x\\$ [@r1] \\textbackslash{}input\\{secret\\}}}"));
  assert.ok(!tex.includes("\\input{secret}") && !tex.includes("\\cite{") && !tex.includes("\\emph{code}"));
  const heading = manuscriptArticleTex(valueOf("Retained.", "Case of `lowerCase`"));
  assert.ok(unbroken(heading).includes("\\section{Case of {\\ttfamily\\NoCaseChange{lowerCase}}}"));
});

test("M85 exact backtick runs preserve a shorter run within inert code without consuming a longer closing run", () => {
  const tex = article("``a`b`` then `x``y`.");
  assert.ok(tex.includes("{\\ttfamily\\NoCaseChange{a`b}} then {\\ttfamily\\NoCaseChange{x``y}}"));
  for (const source of ["`unclosed", "``bad`", "\\`escaped\\`", "`two\nlines`"])
    assert.ok(!article(source).includes("{\\ttfamily\\NoCaseChange{"), source);
});

test("M85 long path and unpunctuated code wrapping is source-owned and loses no literal characters", () => {
  const source = String.raw`C:\fixture\verylong_component_identifier\values.json`;
  const tex = article(`Read \`${source}\` and \`${"a".repeat(73)}\`.`);
  assert.ok(tex.includes("\\allowbreak{}"));
  const plain = unbroken(tex);
  assert.ok(plain.includes("C:\\textbackslash{}fixture\\textbackslash{}verylong\\_component\\_identifier\\textbackslash{}values.json"));
  assert.equal((plain.match(/a{73}/g) ?? []).length, 1);
  assert.ok(!/\\(?:input|include|href)\{C:/.test(tex));
});

test("M85 malformed, escaped, multiline, display and ambiguous emphasis is not promoted as one formatted argument", () => {
  for (const source of ["***ambiguous***", "\\*escaped*", "*two\nlines*", "**$$x=y$$**", "**before \\[x=y\\] after**", "**unclosed"])
    assert.ok(!article(source).includes("\\textbf{") && !article(source).includes("\\emph{"), source);
});

test("M85 text commands and citation identities remain inert and duplicate identities remain unresolved", () => {
  const attack = String.raw`\input{secret}\write18{run}\csname input\endcsname % & # _ { }`;
  const value = valueOf(`**${attack}** and \`${attack}\` [@r1].`, `1. ${attack}`);
  value.bibliography.push({ id: "r1", citation: "Another ambiguous entry." });
  const tex = manuscriptArticleTex(value);
  assert.ok(tex.includes("\\textbf{") && tex.includes("\\section*{1."));
  for (const token of ["\\input{secret}", "\\write18{run}", "\\csname input", "\\cite{reference-"])
    assert.ok(!tex.includes(token), token);
  assert.ok(tex.includes("[@r1]") && tex.includes("\\textbackslash{}"));
});

test("M85 markup cannot turn a fenced sample into executable science or consume adjacent real text", () => {
  const source = "# Synthetic title\n\n## 1. Example\n\n```text\n**Table `2`** $x$ [@r1]\n\\input{secret}\n```\n\nReal **Table `3`** text.";
  const tex = markdownManuscriptTex(source);
  assert.ok(tex.includes("\\section*{1. Example}"));
  assert.ok(tex.includes("\\textbf{Table {\\ttfamily\\NoCaseChange{3}}}"));
  assert.ok(!tex.includes("\\textbf{Table {\\ttfamily\\NoCaseChange{2}}}") && !tex.includes("\\input{secret}") && !tex.includes("\\cite{"));
});

test("M85 normal safe displays and explicit bracketed explanation stay together with their complete formula", () => {
  const tex = article("Before.\n\\[x=y\\] [an explicitly authored explanation]\nAfter.");
  assert.ok(tex.includes("\\APManuscriptEquation{}{x=y}{[an explicitly authored explanation]}"));
  assert.ok(tex.includes("Before.") && tex.includes("After."));
});

test("M85 prose outside a table and its authored caption remain complete without a new float ordering claim", () => {
  const source = "# Synthetic title\n\n## 2. Data\n\nRetained explanation before.\n\nTable: Authored caption\n| A | B |\n| --- | --- |\n| `sample_id` | **retained** |\n\nRetained explanation after.";
  const parsed = manuscriptFromMarkdown(source), original = JSON.stringify(parsed);
  const tex = markdownManuscriptTex(source);
  assert.ok(tex.includes("\\caption{Authored caption}") && tex.includes("\\begin{table}[tp]"));
  assert.ok(unbroken(tex).includes("{\\ttfamily\\NoCaseChange{sample\\_id}}") && tex.includes("\\textbf{retained}"));
  assert.ok(tex.indexOf("Retained explanation before.") < tex.indexOf("\\begin{table}[tp]"));
  assert.ok(tex.indexOf("Retained explanation after.") > tex.indexOf("\\end{table}"));
  assert.equal(JSON.stringify(parsed), original);
});

test("M85 opting out of the new scanner retains the prior basic-emphasis-only behavior", () => {
  const tex = article("*Retained emphasis* **31** `*literal* $x$`.", { ...NO_DIFFERENCES, basicEmphasis: true });
  assert.ok(tex.includes("\\emph{Retained emphasis}") && tex.includes("\\textbf{31}"));
  assert.ok(tex.includes("`*literal* \\$x\\$`"));
});

test("M85 ordinary table words and whitespace stay intact; only a long nonblank token gains character breaks", () => {
  const sixteen = "a".repeat(16), seventeen = "b".repeat(17), greek = "σ".repeat(17);
  const source = `| Extended retained | Identifier |\n| --- | --- |\n| extended  retained results | ${sixteen} ${seventeen} ${greek} |`;
  const tex = article(source);
  assert.ok(tex.includes("\\raggedright Extended retained") && tex.includes("\\raggedright extended  retained results"));
  assert.ok(tex.includes(`${sixteen} ${"b".repeat(8)}\\allowbreak{}${"b".repeat(8)}\\allowbreak{}b`));
  assert.ok(tex.includes(`{\\APSourceGreek ${"σ".repeat(8)}}\\allowbreak{}{\\APSourceGreek ${"σ".repeat(8)}}\\allowbreak{}{\\APSourceGreek σ}`));
  assert.ok(unbroken(tex).includes(`${sixteen} ${seventeen}`));
  const old = article(source, { ...LIGHTWEIGHT_DIFFERENCES, inlineMarkup: false });
  assert.ok(old.includes("Extended\\allowbreak{} retaine\\allowbreak{}d"), "the previous stream break positions are retained only on the old flag path");
});

test("M85 table emphasis retains ordinary words while explicit inline code keeps its dedicated punctuation breaks", () => {
  const source = "| Label | Path |\n| --- | --- |\n| **extended retained** | `fixture/results.json` |";
  const tex = article(source);
  assert.ok(tex.includes("\\textbf{extended retained}"));
  assert.ok(tex.includes("{\\ttfamily\\NoCaseChange{fixture/\\allowbreak{}results.\\allowbreak{}json}}"));
});

test("M85 multipage cells also preserve ordinary words and escape long command-looking tokens", () => {
  const attack = String.raw`\input{secret}abcdefghijklmnopqrstuv`;
  const source = ["| Label | Token |", "| --- | --- |", ...Array.from({ length: 13 }, () => `| extended retained | ${attack} |`)].join("\n");
  const tex = article(source);
  assert.ok(tex.includes("\\begin{longtable}") && tex.includes("\\strut extended retained\\strut}"));
  assert.ok(!tex.includes("\\input{secret}"));
  assert.ok(unbroken(tex).includes("\\textbackslash{}input\\{secret\\}abcdefghijklmnopqrstuv"));
});
