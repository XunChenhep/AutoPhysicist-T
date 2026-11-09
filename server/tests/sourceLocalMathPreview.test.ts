import assert from "node:assert/strict";
import test from "node:test";
import { sourceMathProjection } from "../src/services/sourceLocalMathPreview.js";
import { renderSourceFormulaLedgerJsonAsLatex } from "../src/services/sourceAuthorityLatexRenderer.js";
const formula = String.raw`\f{a}{b}+\Mw2+\w x`;
const source = String.raw`\documentclass{article}
\def\f{\frac}\def\w{\omega}\def\Mw2{M-\f{\w}{2}}
\begin{document}\begin{equation}` + formula + String.raw`\end{equation}\end{document}`;

test("source-local preview expands bound prefix aliases without grouping function aliases", () => {
  const projection = sourceMathProjection(source), expanded = projection.expand(formula);
  assert.equal(projection.reason, undefined);
  assert.match(expanded!, /\\frac *\{a\}\{b\}\+M-\\frac *\{\\omega *\}\{2\}\+\\omega +x/);
  assert.doesNotMatch(expanded!, /\{\\frac\}\{/);
  assert.equal(projection.expand(String.raw`\w+invented`), undefined);
  assert.equal(projection.expand(String.raw`\W`), undefined);
});

test("source-local preview handles numeric parameter delimiters as tokens, never a digit-bearing control word", () => {
  const good = String.raw`\def\Mw2 {M}\begin{equation}\Mw2 \end{equation}`;
  assert.equal(sourceMathProjection(good).expand(String.raw`\Mw2`), "M", "catalog-trimmed body uses the actual original delimiter space");
  const missing = String.raw`\def\Mw2 {M}\begin{equation}\Mw2+1\end{equation}`;
  assert.equal(sourceMathProjection(missing).expand(String.raw`\Mw2+1`), undefined);
});

test("source-local preview preserves comment and empty-alias token boundaries", () => {
  for (const body of [String.raw`\alpha\z b`, String.raw`\alpha\z`]) {
    const doc = String.raw`\def\z{b}\begin{equation}` + body + String.raw`\end{equation}`;
    assert.doesNotMatch(sourceMathProjection(doc).expand(body)!, /\\alphab/);
  }
  const body = "\\alpha% ignored\nb+\\text{a% ignored\nb}";
  const expanded = sourceMathProjection("\\begin{equation}" + body + "\\end{equation}").expand(body);
  assert.match(expanded!, /\\alpha +b/); assert.match(expanded!, /\\text *\{ab\}/);
  const empty = String.raw`\def\z{}\begin{equation}\alpha\z b\end{equation}`;
  assert.match(sourceMathProjection(empty).expand(String.raw`\alpha\z b`)!, /^\\alpha +b$/);
});

test("source-local preview refuses scoped, late, repeated, parameterized, recursive and dynamic definitions", () => {
  const bad = [
    source.replace("\\end{document}", "\\def\\w{v}\\end{document}"),
    source.replace("\\def\\w{\\omega}", "{\\def\\w{\\omega}}"),
    source.replace("\\def\\w{\\omega}", "\\def\\w#1{#1}"),
    source.replace("\\def\\w{\\omega}", "\\let\\w=\\omega"),
    source.replace("\\def\\w{\\omega}", "\\input{secret}"),
    source.replace("\\def\\w{\\omega}", "\\def\\w{\\w}"),
    source.replace("\\def\\w{\\omega}", "\\def\\w{\\z}\\def\\z{\\w}"),
    source.replace("\\def\\w{\\omega}", "\\def\\w{v}\\def\\w{\\omega}"),
    source.replace("\\def\\w{\\omega}", "\\iftrue\\def\\w{\\omega}\\fi"),
    source.replace("\\def\\w{\\omega}", "\\catcode`@=11"),
    source + "^^input",
  ];
  for (const doc of bad) assert.equal(sourceMathProjection(doc).expand(formula), undefined);
});

test("source-local preview supports simple newcommand and preserves old standard math", () => {
  const body = String.raw`\w+{a\over b}+{\rm Im}S+A\iff B`;
  const doc = String.raw`\newcommand{\w}[0]{\omega}\begin{equation}` + body + String.raw`\end{equation}`;
  const expanded = sourceMathProjection(doc).expand(body);
  assert.match(expanded!, /\\omega/); assert.match(expanded!, /\\over/); assert.match(expanded!, /\\iff/);
});

test("unused prefix parameterized newcommand cannot suppress unrelated source-bound math", () => {
  const unused = String.raw`\newcommand{\AuthorNote}[1]{{\textcolor{red}{\bm{#1}}}}`;
  const body = String.raw`\w+\frac{a}{b}`;
  const doc = unused + String.raw`\def\w{\omega}\begin{document}\begin{equation}` + body + String.raw`\end{equation}\end{document}`;
  const projection = sourceMathProjection(doc);
  assert.equal(projection.reason, undefined);
  assert.match(projection.expand(body)!, /\\omega.*\\frac/);
  assert.equal(projection.expand(String.raw`\AuthorNote{x}`), undefined);
  const tex = renderSourceFormulaLedgerJsonAsLatex({ equations: [{ id: "E1", sourceExactTex: body, environmentKind: "equation" }] }, {
    sourceFormulaPreviews: new Map([["E1", { sourceExactTex: body, previewTex: projection.expand(body) }]]),
  });
  assert.match(tex, /SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/);
  assert.doesNotMatch(tex, /\\(?:AuthorNote|textcolor|bm)\b/);
  assert.equal(sourceMathProjection(doc + "% \\AuthorNote{comment only}\n").expand(body), projection.expand(body));
});

test("parameterized macro uses, transitive alias dependencies, redefinitions and unsupported scope remain closed", () => {
  const prefix = String.raw`\newcommand{\AuthorNote}[1]{{\textcolor{red}{\bm{#1}}}}`;
  const body = String.raw`x+\frac{a}{b}`, math = String.raw`\begin{equation}` + body + String.raw`\end{equation}`;
  for (const doc of [
    prefix + String.raw`\AuthorNote{text}` + math,
    prefix + String.raw`\AuthorNote@text` + math,
    prefix + String.raw`\def\via{\AuthorNote{x}}` + math,
    prefix + String.raw`\newcommand{\via}{\AuthorNote{x}}` + math,
    prefix + String.raw`\newcommand{\via}[1]{\AuthorNote{#1}}\via{text}` + math,
    String.raw`\def\via{\AuthorNote{x}}` + prefix + math,
    prefix.replace("newcommand", "renewcommand") + math,
    String.raw`\renewcommand{\frac}[2]{#2/#1}` + math,
    "{" + prefix + "}" + math,
    prefix + prefix + math,
    math + prefix,
    prefix.replace("[1]", "[1][default]") + math,
    prefix.replace("#1", "#2") + math,
    prefix.replace("#1", String.raw`\csname unknown\endcsname`) + math,
  ]) assert.equal(sourceMathProjection(doc).expand(body), undefined, doc);
  const unknown = String.raw`\UnknownSymbol+x`, doc = prefix + String.raw`\begin{equation}` + unknown + String.raw`\end{equation}`;
  const rendered = renderSourceFormulaLedgerJsonAsLatex({ equations: [{ id: "E1", sourceExactTex: unknown, environmentKind: "equation" }] }, {
    sourceFormulaPreviews: new Map([["E1", { sourceExactTex: unknown, previewTex: sourceMathProjection(doc).expand(unknown) }]]),
  });
  assert.doesNotMatch(rendered, /SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/);
});

test("source-local preview expansion remains bounded and always enters the closed renderer grammar", () => {
  const huge = "x".repeat(2049);
  assert.equal(sourceMathProjection(String.raw`\def\a{` + huge + String.raw`}\begin{equation}\a\end{equation}`).expand(String.raw`\a`), undefined);
  const body = String.raw`\a`, malicious = String.raw`\def\a{\write18{danger}}\begin{equation}\a\end{equation}`;
  const projected = sourceMathProjection(malicious).expand(body);
  const ledger = { equations: [{ id: "E1", sourceExactTex: body, environmentKind: "equation" }] };
  const before = JSON.stringify(ledger);
  const tex = renderSourceFormulaLedgerJsonAsLatex(ledger, { sourceFormulaPreviews: new Map([["E1", { sourceExactTex: body, previewTex: projected }]]) });
  assert.doesNotMatch(tex, /SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/);
  assert.doesNotMatch(tex, /\\write18/);
  assert.equal(JSON.stringify(ledger), before);
});

test("source-bound renderer keeps exact transcriptions and never guesses an omitted/redefined alias", () => {
  const original = String.raw`\root+{a\over b}+{\rm Im}S+\scriptstyle x`;
  const ledger = { equations: [{ id: "E1", sourceExactTex: original, environmentKind: "equation" }] };
  const previewTex = String.raw`\sqrt{M^2-Q^2}+{a\over b}+{\rm Im}S+\scriptstyle x`;
  const render = (preview: string | undefined, bound = original) => renderSourceFormulaLedgerJsonAsLatex(ledger, {
    sourceFormulaPreviews: new Map([["E1", { sourceExactTex: bound, previewTex: preview }]]),
  });
  const tex = render(previewTex);
  assert.match(tex, /SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/); assert.match(tex, /\\sqrt\{M\^2-Q\^2\}/);
  const marker = "\\section*{Appendix: Source-exact TeX transcriptions}";
  assert(tex.includes(marker));
  const literal = tex.slice(tex.indexOf(marker));
  assert.equal(render(undefined).slice(render(undefined).indexOf(marker)), literal);
  assert.doesNotMatch(render(undefined), /SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/);
  assert.doesNotMatch(render(previewTex, "wrong-source"), /SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/);
});

test("source-local preview accepts catalog-bound equation wrappers without inserting their definitions", () => {
  const doc = String.raw`\newcommand{\be}{\begin{equation}}
\newcommand{\ee}{\end{equation}}
\newcommand{\bea}{\begin{eqnarray}}
\newcommand{\eea}{\end{eqnarray}}
\def\p{\partial}
\begin{document}\be T_L={d\over 2\pi x}\ee
\bea a&=&b\\c&=&\p_r f\eea\end{document}`;
  const projection = sourceMathProjection(doc);
  assert.equal(projection.reason, undefined);
  assert.match(projection.expand(String.raw`T_L={d\over 2\pi x}`)!, /T_L=\{d\\over +2\\pi +x\}/);
  assert.match(projection.expand(String.raw`a&=&b\\c&=&\p_r f`)!, /\\partial *_r f/);
  for (const unsafe of [
    doc.replace(String.raw`\be T_L`, String.raw`{\def\p{v}}\be T_L`),
    doc.replace(String.raw`\newcommand{\be}{\begin{equation}}`, String.raw`\newcommand{\be}[1]{\begin{equation}#1}`),
    doc.replace(String.raw`\newcommand{\be}{\begin{equation}}`, String.raw`\newcommand{\be}{\begin{equation}\input{secret}}`),
    doc.replace(String.raw`\be T_L`, String.raw`\ee T_L`),
    doc.replace(String.raw`\def\p{\partial}`, String.raw`\def\p{\partial}\def\indirect{\be}`),
  ]) assert.equal(sourceMathProjection(unsafe).expand(String.raw`T_L={d\over 2\pi x}`), undefined);
});

const primitivePrefix = String.raw`\usepackage{amsmath}
\makeatletter
\let\over=\@@over \let\overwithdelims=\@@overwithdelims
\let\atop=\@@atop \let\atopwithdelims=\@@atopwithdelims
\let\above=\@@above \let\abovewithdelims=\@@abovewithdelims
\makeatother`;

test("escaped physical endlines preserve control-space without disabling or concealing source math", () => {
  for (const newline of ["\n", "\r\n", "\r"]) {
    const body = "\\alpha\\" + newline + "b";
    const doc = String.raw`\begin{document}\begin{equation}` + body
      + String.raw`\end{equation}Commun.\ Math.` + "\\" + newline + String.raw`Phys.\end{document}`;
    const projection = sourceMathProjection(doc);
    assert.equal(projection.reason, undefined);
    assert.equal(projection.expand(body), String.raw`\alpha \ b`);
    assert.equal(sourceMathProjection(doc + "\\" + newline + String.raw`\input{secret}`).expand(body), undefined);
    assert.equal(sourceMathProjection(doc + "\\").expand(body), undefined);
  }
});

test("source-local preview recognizes only exact prefix amsmath primitive restoration", () => {
  const math = String.raw`T_L={r_+-M\over 2\pi(r_+-a)}`;
  const doc = primitivePrefix + String.raw`\begin{document}\begin{equation}` + math + String.raw`\end{equation}\end{document}`;
  const projection = sourceMathProjection(doc);
  assert.equal(projection.reason, undefined);
  assert.match(projection.expand(math)!, /\\over/);
  assert.doesNotMatch(projection.expand(math)!, /\\(?:let|makeatletter|makeatother|@@)/);
  const spaced = doc.replace(String.raw`\let\over=\@@over`, "\\let % comment\n \\over % comment\n = % comment\n \\@@over");
  assert.equal(sourceMathProjection(spaced).expand(math), projection.expand(math));
  const bad = [
    doc.replace(String.raw`\@@over `, String.raw`\@@atop `),
    doc.replace(String.raw`\let\over=\@@over`, String.raw`\let\sqrt=\@@over`),
    doc.replace(String.raw`\makeatother`, String.raw`\input{secret}\makeatother`),
    doc.replace(String.raw`\makeatother`, String.raw`\catcode65=13\makeatother`),
    doc.replace(String.raw`\makeatother`, String.raw`\def\x{y}\makeatother`),
    doc.replace(String.raw`\makeatother`, String.raw`\let\over=\@@over\makeatother`),
    doc.replace(String.raw`\usepackage{amsmath}`, ""),
    doc.replace(String.raw`\usepackage{amsmath}`, String.raw`\def\fake{\usepackage{amsmath}}`),
    doc.replace(String.raw`\makeatletter`, String.raw`{\makeatletter`).replace(String.raw`\makeatother`, String.raw`\makeatother}`),
    doc.replace(String.raw`\makeatletter`, String.raw`\def\over{x}\makeatletter`),
    doc.replace(String.raw`\makeatother`, String.raw`\makeatother\def\over{x}`),
    String.raw`\begin{equation}x\end{equation}` + doc,
    doc.replace(String.raw`\@@over `, String.raw`\@@over@ `),
  ];
  for (const unsafe of bad) assert.equal(sourceMathProjection(unsafe).expand(math), undefined);
});

test("catalog-bound wrappers plus legacy restoration preserve literal ledger transcriptions", () => {
  const math = String.raw`\p_r f+{a\over b}`;
  const doc = primitivePrefix + String.raw`\def\p{\partial}\newcommand{\be}{\begin{equation}}\newcommand{\ee}{\end{equation}}\begin{document}\be ` + math + String.raw`\ee\end{document}`;
  const projection = sourceMathProjection(doc), ledger = { equations: [{ id: "E1", sourceExactTex: math, environmentKind: "equation" }] };
  const before = JSON.stringify(ledger);
  const options = { sourceFormulaPreviews: new Map([["E1", { sourceExactTex: math, previewTex: projection.expand(math) }]]) };
  const tex = renderSourceFormulaLedgerJsonAsLatex(ledger, options);
  const off = renderSourceFormulaLedgerJsonAsLatex(ledger, { ...options, formulaPreviews: "off" });
  assert.match(tex, /SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/);
  assert.doesNotMatch(tex, /\\(?:makeatletter|makeatother|let)\b/);
  const marker = "\\section*{Appendix: Source-exact TeX transcriptions}";
  assert.equal(tex.slice(tex.indexOf(marker)), off.slice(off.indexOf(marker)));
  assert.equal(JSON.stringify(ledger), before);
});

test("closed preview grammar retains legacy calligraphic, literal box and affiliation symbols", () => {
  const bodies = [String.raw`{\cal L}_\tau`, String.raw`{\mbox{Area}\over 4\hbar G}`, String.raw`^{\dag\S\ddag}`];
  const render = (body: string) => renderSourceFormulaLedgerJsonAsLatex({ equations: [{ id: "E1", sourceExactTex: body, environmentKind: "equation" }] });
  for (const body of bodies) assert.match(render(body), /SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/);
  for (const body of [String.raw`\mbox{\input{secret}}`, String.raw`\mbox{\write18{danger}}`, String.raw`{\cal\csname input\endcsname}`])
    assert.doesNotMatch(render(body), /SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/);
});
