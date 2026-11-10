// Generic manuscript layout fixtures only. prepareManuscript is a pure read;
// no provider, research run, real TeX compiler or historical task is invoked.
import assert from "node:assert/strict";
import test from "node:test";
import { LIGHTWEIGHT_DIFFERENCES, manuscriptArticleTex, markdownManuscriptTex, NO_DIFFERENCES } from "../../src/lightweight/render/manuscript/article.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { prepareManuscript } from "../../src/lightweight/render/manuscript/prepare.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";
import { constructedManuscriptTask, sha256, syntheticPng } from "./helpers/manuscriptPdf.js";
import { snapshotTree } from "./helpers/taskFixture.js";

test("composite authored appendix headings retain their complete label at every level without a second REVTeX number", () => {
  const headings = ["Appendix A. Neutral definitions", "A.1 First relation", "A.2 Second relation", "A.2.1 Local check",
    "Appendix B. Neutral records", "B.1 Recorded output", "IV.2.1 Roman-parent label", "a.3 Lowercase-parent label", "Appendix C.2. Nested label"];
  const value = { title: "Neutral appendix typography", abstract: "", bibliography: [],
    sections: headings.map((heading, index) => ({ heading, text: "Preserved authored text.", level: index === 0 || index === 4 ? 1 : index === 3 ? 3 : 2 })) };
  const before = JSON.stringify(value), tex = manuscriptArticleTex(value);
  for (const section of value.sections) {
    const command = section.level === 1 ? "section" : section.level === 2 ? "subsection" : "subsubsection";
    assert.ok(tex.includes(`\\${command}*{${section.heading}}`), section.heading);
    assert.ok(!tex.includes(`\\${command}{${section.heading}}`), "an authored label does not gain an automatic label");
  }
  assert.equal(JSON.stringify(value), before);
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value, [], []));
});

test("ordinary and scientific number-bearing headings do not accidentally become authored ordinals", () => {
  for (const heading of ["Introduction", "Appendix analysis", "A method", "A.1e-2 regime", "A.1x definition", "2026 observations", "2D response", "Appendix A discussion"]) {
    const tex = markdownManuscriptTex(`# Neutral\n\n## ${heading}\n\nText.`);
    assert.ok(tex.includes(`\\section{${heading}}`), heading);
  }
  const bold = markdownManuscriptTex("# Neutral\n\n## Appendix D. Notes\n\n### **D.1 Bold label**\n\nText.");
  assert.ok(bold.includes("\\subsection*{\\textbf{D.1 Bold label}}"));
});

test("soft-wrapped prose is one flowing paragraph while authored blank paragraphs and hard breaks remain visible", () => {
  const source = "# Neutral\n\n## Body\n\nA sentence starts here\nand continues here.\n\nA separate paragraph.  \nA deliberate next line.\n\nLast paragraph.";
  const parsed = manuscriptFromMarkdown(source), before = JSON.stringify(parsed), tex = markdownManuscriptTex(source);
  assert.ok(tex.includes("A sentence starts here and continues here."));
  assert.ok(tex.includes("here.\\par\n\\par\nA separate paragraph."));
  assert.ok(tex.includes("A separate paragraph.\\newline{}\nA deliberate next line."));
  assert.equal(JSON.stringify(parsed), before, "source paragraphs and author bytes are never edited");
  assert.equal(parsed.sections[0].text, source.slice(source.indexOf("A sentence")));
  const trailingSpaces = markdownManuscriptTex("# N\n\n## Body\n\nFirst paragraph.  \n\nSecond paragraph.");
  assert.ok(trailingSpaces.includes("First paragraph.  \\par\n\\par\nSecond paragraph."));
});

test("soft breaks next to code, emphasis, citations and inline math flow without interpreting their contents", () => {
  const source = "# Neutral\n\n## Body\n\nBefore\n`a_b` then\n**strong** and\n$x=y$ then\n[@r] ends.\n\n## References\n\n[r] A neutral citation.";
  const tex = markdownManuscriptTex(source);
  assert.ok(tex.replaceAll("\\allowbreak{}", "").includes("Before {\\ttfamily\\NoCaseChange{a\\_b}} then \\textbf{strong} and \\APManuscriptInlineMath{x=y}"));
  assert.ok(tex.includes(" then \\cite{reference-1} ends."));
  assert.ok(!tex.includes("Before\\par") && !tex.includes("then\\par"));
});

test("backslash hard breaks honor odd/even escape parity without turning literal slashes into TeX commands", () => {
  for (let count = 1; count <= 4; count++) {
    const slashes = "\\".repeat(count), source = `# Neutral\n\n## Body\n\nFirst${slashes}\r\nSecond.`;
    const tex = markdownManuscriptTex(source), section = tex.slice(tex.indexOf("\\section{Body}"));
    const literalSlashes = "\\textbackslash{}".repeat(count - count % 2);
    assert.ok(section.includes(`First${literalSlashes}${count % 2 ? "\\newline{}\n" : " "}Second.`), `slash count ${count}`);
    assert.equal((section.match(/\\newline\{\}/g) ?? []).length, count % 2);
    assert.equal(source.includes(slashes + "\r\nSecond."), true);
    assert.ok(!section.includes("\\Second"));
  }
});

test("multiple whitespace-only blank lines keep every authored paragraph boundary", () => {
  const tex = markdownManuscriptTex("# Neutral\n\n## Body\n\nFirst.\n \n\t\n\nSecond.");
  const section = tex.slice(tex.indexOf("\\section{Body}"));
  assert.ok(section.includes("First.\\par\n \\par\n \\par\n\\par\nSecond."));
  assert.equal((section.match(/\\par\n/g) ?? []).length, 5, "four authored blank-line separators plus the final paragraph terminator");
});

test("short inline mathematics does not make a one-word line artificially cheap while all wide guards remain intact", () => {
  const source = "# Neutral\n\n## Body\n\nLet $q$ be a neutral quantity. Equal $q$ therefore labels the same quantity. Given $r$, take ($s$).";
  const parsed = manuscriptFromMarkdown(source), tex = markdownManuscriptTex(source);
  const macro = tex.split("\n").find(line => line.startsWith("\\newcommand{\\APManuscriptInlineMath}"))!;
  assert.ok(macro.includes("\\else\\hskip0pt plus 2em\\penalty500\\hskip0pt plus -2em$#1$#3\\fi}"),
    "the fitting branch uses native math breaks and bounded canceling stretch");
  assert.ok(!macro.includes("\\hfil"), "no infinite stretch can reward an early break before tiny inline math");
  assert.ok(macro.includes("\\wd\\APManuscriptEquationBox>0.90\\columnwidth\\APManuscriptEquation{}{#1}{}{#2}"));
  assert.ok(tex.includes("Let \\APManuscriptInlineMath{q}{\\$q\\$}{\\allowbreak{}} be") && tex.includes("Equal \\APManuscriptInlineMath{q}"));
  assert.ok(tex.includes("Given \\APManuscriptInlineMath{r}{\\$r\\$}{}, take (\\APManuscriptInlineMath{s}{\\$s\\$}{})."));
  const historical = manuscriptArticleTex(parsed, [], [], { ...LIGHTWEIGHT_DIFFERENCES, softLineBreaks: false });
  assert.ok(historical.includes("\\hfil\\penalty500\\hfilneg\\usebox{\\APManuscriptEquationBox}\\allowbreak{}\\fi}"), "the original layout remains available for historical byte checks");
  assert.ok(historical.includes("Given \\APManuscriptInlineMath{r}{\\$r\\$}, take"));
  assert.equal(manuscriptArticleTex(parsed, [], [], NO_DIFFERENCES), renderManuscriptArticle(parsed, [], []));
});

test("list and quote markers keep line boundaries while continuation prose can wrap", () => {
  const source = "# Neutral\n\n## Body\n\nA lead-in:\n- First item\n  continued text.\n- Second item.\n1. Numbered item.\n2) Another item.\n> Quoted line.\n> Another quoted line.";
  const tex = markdownManuscriptTex(source);
  assert.ok(tex.includes("A lead-in:\\par\n- First item   continued text.\\par\n- Second item.\\par\n1. Numbered item.\\par\n2) Another item.\\par\n> Quoted line.\\par\n> Another quoted line."));
});

test("math operands, raw fallback line boundaries and literal code are not rewritten by prose wrapping", () => {
  const source = String.raw`# Neutral

## Body

Before
\[
x = y + z
\]
After.

$$\unknown{a}
\unknown{b}$$

~~~text
first_source_line
second_source_line
~~~`;
  const tex = markdownManuscriptTex(source);
  assert.ok(tex.includes("\\APManuscriptEquation{}{x = y + z}"));
  assert.ok(tex.includes("\\APManuscriptRawMath{") && tex.includes("\\newline{}\n"), "unsupported math retains explicit source line boundaries");
  assert.ok(!tex.includes("\\unknown{"));
  const code = tex.slice(tex.indexOf("\\begingroup\\small\\ttfamily\\raggedright"));
  assert.equal((code.match(/\\noindent\\strut /g) ?? []).length, 2);
  assert.ok(code.replaceAll("\\allowbreak{}", "").includes("first\\_source\\_line\\par\n\\noindent\\strut second\\_source\\_line\\par"));
});

test("long literal paths remain complete and breakable, and legacy prose paragraph bytes remain available", () => {
  const path = String.raw`C:\neutral\long_component_identifier_for_a_synthetic_export\results.json`;
  const source = `# Neutral\n\n## Body\n\nFirst line\nsecond line. Read \`${path}\`.`;
  const tex = markdownManuscriptTex(source), value = manuscriptFromMarkdown(source);
  assert.ok(tex.includes("\\allowbreak{}"));
  assert.ok(tex.replaceAll("\\allowbreak{}", "").includes("C:\\textbackslash{}neutral\\textbackslash{}long\\_component\\_identifier\\_for\\_a\\_synthetic\\_export\\textbackslash{}results.json"));
  assert.ok(manuscriptArticleTex(value, [], [], { ...LIGHTWEIGHT_DIFFERENCES, softLineBreaks: false }).includes("First line\\par\nsecond line."));
  assert.equal(manuscriptArticleTex(value, [], [], NO_DIFFERENCES), renderManuscriptArticle(value, [], []));
});

test("verified image and no-image manuscripts share appendix/wrapping behavior without fabricated figures or task writes", async t => {
  const png = syntheticPng(11, 7, [30, 120, 210]);
  for (const withImage of [false, true]) {
    const body = `# Neutral engineering manuscript\n\n## Results\n\nA soft-wrapped\nneutral paragraph.\n\n${withImage ? "![Neutral colour patch](working/patch.png)\n\n" : ""}## Appendix E. Records\n\n### E.1 Source check\n\nNo scientific claim is inferred.`;
    const { root, delivery } = await constructedManuscriptTask(t, { stageId: "manuscript_draft", body,
      taskFiles: withImage ? [{ path: "working/patch.png", content: png }] : [],
      registry: withImage ? [{ schemaVersion: 1, event: "registered", fileId: "file-00000000-0000-4000-8000-000000000230", path: "working/patch.png", origin: "user", requestedBy: "user",
        originalName: "patch.png", mediaType: "image/png", bytes: png.length, sha256: sha256(png), at: "2026-10-23T10:00:00.000Z" }] : [] });
    const before = await snapshotTree(root), prepared = await prepareManuscript(new FileRunStore(root), "manuscript_draft", delivery);
    assert.ok(prepared?.compile && !prepared.error);
    assert.ok(prepared.compile.tex.includes("A soft-wrapped neutral paragraph.") && prepared.compile.tex.includes("\\subsection*{E.1 Source check}"));
    assert.equal(prepared.figures.length, withImage ? 1 : 0);
    assert.equal(prepared.compile.files.length, withImage ? 1 : 0);
    assert.equal(prepared.compile.tex.includes("\\includegraphics["), withImage);
    assert.ok(!prepared.warnings.some(warning => /not embedded/.test(warning)));
    if (withImage) {
      const figure = prepared.figures[0];
      assert.deepEqual([figure.status, figure.sha256, figure.width, figure.height], ["embedded", sha256(png), 11, 7]);
      assert.deepEqual(prepared.compile.files[0].bytes, png);
      assert.ok(prepared.compile.tex.includes(`{figure-${sha256(png)}.png}`));
      assert.equal(figure.source?.kind, "task_file");
      assert.equal(figure.source?.kind === "task_file" && figure.source.matchesRegistration, true);
      assert.equal(figure.reviewRole, null, "copying an image is not scientific verification");
    }
    assert.deepEqual(await snapshotTree(root), before, "preparing a manuscript only reads the fixture");
  }
});

test("missing image keeps its original reference and explicit warning instead of fabricating a successful figure", async t => {
  const body = "# Neutral\n\n## Results\n\n![Unavailable neutral image](working/missing.png)\n\n## Appendix F. Notes\n\n### F.1 Absence\n\nThe file was not supplied.";
  const { root, delivery } = await constructedManuscriptTask(t, { stageId: "manuscript_draft", body });
  const before = await snapshotTree(root), prepared = await prepareManuscript(new FileRunStore(root), "manuscript_draft", delivery);
  assert.ok(prepared?.compile && !prepared.error);
  assert.equal(prepared.figures[0].status, "not_embedded");
  assert.equal(prepared.figures[0].sha256, null);
  assert.deepEqual(prepared.compile.files, []);
  assert.ok(!prepared.compile.tex.includes("\\includegraphics["));
  assert.ok(prepared.compile.tex.includes("![Unavailable neutral image](working/missing.png)"));
  assert.ok(prepared.warnings.some(warning => warning === "The image \"working/missing.png\" was not embedded: no such file in this task."));
  assert.deepEqual(await snapshotTree(root), before);
});
