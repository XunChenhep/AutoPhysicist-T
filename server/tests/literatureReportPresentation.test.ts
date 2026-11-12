import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildLiteratureReportFontPreamble,
  LITERATURE_SYNTHESIS_SECTION_KEYS,
  renderLiteratureStructuredValueLatex,
} from "../src/services/literatureReportPresentation.js";
import {
  collectLiteratureOpenQuestionLatexFidelityIssues,
  collectProseMathLatexPresentationIssues,
  renderArtifactValueAsLatex,
  renderLiteratureSurveyReportLatex,
} from "../src/services/orchestrator.js";

const primitives = {
  renderScalar: renderArtifactValueAsLatex,
  renderFieldLabel: (key: string) => key.replaceAll("_", "\\_"),
};

test("literature font preamble guards missing glyphs even for Latin-only reports", () => {
  assert.deepEqual(buildLiteratureReportFontPreamble({ summary: "Ordinary English" }), ["\\tracinglostchars=3"]);
});

test("Chinese metadata selects installed TeX CJK fonts without altering the title or injecting text", () => {
  const artifact = { referenceInventory: [{ candidateNumber: 70, title: "有限密度 QCD 相变与临界点" }] };
  const snapshot = JSON.stringify(artifact);
  const preamble = buildLiteratureReportFontPreamble(artifact).join("\n");
  assert.match(preamble, /\\usepackage\{xeCJK\}/);
  assert.match(preamble, /FandolSong-Regular/);
  assert.match(preamble, /Noto Serif CJK SC/);
  assert.match(preamble, /SimSun/);
  assert.match(preamble, /\\PackageError\{autophysicist\}/);
  assert.doesNotMatch(preamble, /有限密度|\\write18|\\input/);
  assert.equal(JSON.stringify(artifact), snapshot);
});

test("candidate references remain exact, ordered, compact, and un-deduplicated in nested analysis", () => {
  const value = { analysis: { candidateRefs: [81, 1, 81, 44], text: "Evidence is conditional." }, candidateNumbers: [7, 5] };
  const snapshot = JSON.stringify(value);
  const tex = renderLiteratureStructuredValueLatex(value, primitives);
  assert.match(tex, /candidateRefs:\} 81, 1, 81, 44/);
  assert.match(tex, /candidateNumbers:\} 7, 5/);
  assert.doesNotMatch(tex, /\\item (?:81|44|7|5)(?:\n|$)/);
  assert.equal(JSON.stringify(value), snapshot);
});

test("deep accepted evidence is not truncated at the generic 2000-character boundary", () => {
  const evidence = "source-qualified evidence ".repeat(150) + "END-OF-ACCEPTED-EVIDENCE";
  const tex = renderLiteratureStructuredValueLatex({ a: { b: { c: { d: { evidence, absent: null, zero: 0, flag: false } } } } }, primitives);
  assert.match(tex, /END-OF-ACCEPTED-EVIDENCE/);
  assert.match(tex, /absent:\} \(empty\)/);
  assert.match(tex, /zero:\} 0/);
  assert.match(tex, /flag:\} false/);
  assert.equal((tex.match(/source-qualified evidence/g) ?? []).length, 150);
});

test("structured rendering delegates hostile strings to existing escaped prose, not raw TeX", () => {
  const tex = renderLiteratureStructuredValueLatex({ note: "Do not run \\input{secret.tex} or \\write18{bad}." }, primitives);
  assert.doesNotMatch(tex, /\\input\{secret\.tex\}|\\write18\{bad\}/);
  assert.match(tex, /secret\.tex/);
  assert.deepEqual(collectProseMathLatexPresentationIssues(tex), []);
  const many = renderLiteratureStructuredValueLatex({ note: "See \\input{a} \\include{b} \\csname c\\endcsname \\write18{d} \\unknown{x}." }, primitives);
  assert.deepEqual(collectProseMathLatexPresentationIssues(many), [], "literal unsupported commands must not send a valid artifact back to the API for formatting");
});

test("known mathematical notation remains renderable while unknown or obfuscated controls stay literal", () => {
  const safe = renderLiteratureStructuredValueLatex({ symbol: "\\mu_B", condition: "\\(T \\geq 0\\)" }, primitives);
  assert.match(safe, /\\\(\\mu_B\\\)/);
  assert.match(safe, /\\\(T \\geq 0\\\)/);
  for (const control of ["\\csname input\\endcsname", "\\catcode`x=0", "^^5cinput{secret.tex}", "\\includegraphics{secret.png}", "\\def\\x{bad}"]) {
    const literal = renderLiteratureStructuredValueLatex(control, primitives);
    assert.ok(!literal.includes(control), `unsafe raw input is escaped: ${control}`);
    assert.doesNotMatch(literal, /\\(?:csname|catcode|input|includegraphics|def)\b/);
  }
});

test("dollar-delimited scientific prose stays intact instead of being re-guessed as escaped fragments", () => {
  const values = [
    "Test the common-potential identity $\\partial_{\\mu_B}s=\\partial_T\\rho$ at fixed other intensive variables.",
    "A conditional endpoint at $(\\mu_B,T)=(0.678,0.110)\\,\\mathrm{GeV}$ is not an independently verified numerical result.",
    "Preserve $\\mu=\\mu_B=3\\mu_q$, distinguish the density expansion coefficient from a derivative, and do not repair printed formulas.",
  ];
  const tex = renderLiteratureStructuredValueLatex(values, primitives);
  for (const value of values) assert.ok(tex.includes(value), "explicit source mathematics and surrounding prose are preserved");
  assert.deepEqual(collectProseMathLatexPresentationIssues(tex), []);
  assert.doesNotMatch(tex, /\\textbackslash|partial\\_/);
});

test("all explicit mathematical delimiters are protected, escaped currency stays prose, and unsafe spans stay inert", () => {
  for (const value of ["Before $$\\mu_B=3\\mu_q$$ after.", "Before \\[\\mu_B=3\\mu_q\\] after.", "Before \\(\\mu_B=3\\mu_q\\) after."]) {
    assert.equal(renderLiteratureStructuredValueLatex(value, primitives), value);
  }
  const currency = renderLiteratureStructuredValueLatex("Cost \\$5; preserve $\\mu_B=3\\mu_q$ afterward.", primitives);
  assert.ok(currency.includes("$\\mu_B=3\\mu_q$"));
  assert.deepEqual(collectProseMathLatexPresentationIssues(currency), []);
  const unsafe = renderLiteratureStructuredValueLatex("Not instructions $\\input{private.tex}$ or $\\write18{bad}$.", primitives);
  assert.doesNotMatch(unsafe, /\\input\{|\\write18\{/);
  assert.deepEqual(collectProseMathLatexPresentationIssues(unsafe), []);
});

test("only explicit candidate-number fields receive candidate-list layout", () => {
  const tex = renderLiteratureStructuredValueLatex({ measurements: [3, 2, 1], candidateRefs: [3, 2, 1] }, primitives);
  assert.match(tex, /measurements:\} \\begin\{itemize\}/);
  assert.match(tex, /candidateRefs:\} 3, 2, 1/);
});

test("integrated Literature report presents synthesis before the inventory without changing accepted evidence", () => {
  const artifact = {
    status: "complete",
    summary: "A bounded survey.",
    sourcePosition: { candidateRefs: [70], text: "The source remains conditional." },
    closestWorkAndEvidence: [{ candidateRefs: [70], comparison: "Evidence is not a novelty certificate." }],
    searchAxisAssessment: { status: "metadata_only" },
    downstreamEvidenceRequirements: ["Read the full text before choosing an idea."],
    referenceInventory: [{ candidateNumber: 70, title: "有限密度 QCD 相变与临界点", classification: "core", sourceContext: false, reason: "Relevant.", downstreamUse: "method" }],
    referenceAssessments: [{ candidateNumber: 70, classification: "core", reason: "Relevant.", downstreamUse: "method" }],
    carryForwardCandidateNumbers: [70],
    companionSourceCandidates: [],
    citationPlan: [],
    defensibleOpenQuestions: [{ id: "G1", text: "A bounded open question.", candidateRefs: [70] }],
    coverage: {},
    limitations: ["No full-text validation."],
  };
  const snapshot = JSON.stringify(artifact);
  const tex = renderLiteratureSurveyReportLatex(artifact, "Literature Survey");
  assert.ok(tex);
  assert.match(tex, /\\usepackage\{xeCJK\}/);
  assert.match(tex, /有限密度 QCD 相变与临界点/);
  assert.match(tex, /Candidate Refs:\} 70/);
  const inventoryIndex = tex.indexOf("\\section*{Reference inventory}");
  for (const key of LITERATURE_SYNTHESIS_SECTION_KEYS) {
    const expectedText = {
      sourcePosition: "The source remains conditional.",
      closestWorkAndEvidence: "Evidence is not a novelty certificate.",
      searchAxisAssessment: "metadata",
      downstreamEvidenceRequirements: "Read the full text before choosing an idea.",
    }[key];
    assert.ok(tex.indexOf(expectedText) > 0 && tex.indexOf(expectedText) < inventoryIndex, `${key} precedes the full inventory`);
  }
  assert.deepEqual(collectLiteratureOpenQuestionLatexFidelityIssues(artifact, tex), []);
  assert.equal((tex.match(/Candidate 70\./g) ?? []).length, 1);
  assert.equal(JSON.stringify(artifact), snapshot);
});

test("Literature summaries, metadata, inventory reasons, and extra fields all use the inert local text path", () => {
  const unsafe = "Literal \\input{private.tex} and \\write18{bad}, not instructions.";
  const artifact = {
    status: "complete", summary: unsafe,
    referenceInventory: [{ candidateNumber: 1, title: "Safe title", sourceContext: true, classification: "preserved_source_context", journal: unsafe, authors: unsafe, reason: unsafe, downstreamUse: "background" }],
    referenceAssessments: [], carryForwardCandidateNumbers: [], companionSourceCandidates: [], citationPlan: [], defensibleOpenQuestions: [], coverage: {}, limitations: [unsafe],
    extra: { nested: { evidence: unsafe } },
  };
  const before = JSON.stringify(artifact);
  const tex = renderLiteratureSurveyReportLatex(artifact, "Literature Survey");
  assert.ok(tex);
  assert.doesNotMatch(tex, /\\input\{private\.tex\}|\\write18\{bad\}/);
  assert.equal((tex.match(/private\.tex/g) ?? []).length, 6);
  assert.deepEqual(collectProseMathLatexPresentationIssues(tex), []);
  assert.equal(JSON.stringify(artifact), before);
});

test("XeLaTeX preserves Chinese metadata and fails instead of silently dropping an unsupported glyph", (context) => {
  const engine = spawnSync("xelatex", ["--version"], { encoding: "utf8", windowsHide: true, timeout: 10000 });
  const extractor = spawnSync("pdftotext", ["-v"], { encoding: "utf8", windowsHide: true, timeout: 10000 });
  const font = spawnSync("kpsewhich", ["FandolSong-Regular.otf"], { encoding: "utf8", windowsHide: true, timeout: 10000 });
  if (engine.error || extractor.error || !font.stdout?.trim()) {
    context.skip("XeLaTeX, pdftotext, and Fandol are required for the local font regression.");
    return;
  }
  const directory = mkdtempSync(path.join(os.tmpdir(), "ap-literature-font-regression-"));
  try {
    const title = "有限密度 QCD 相变与临界点";
    const preamble = buildLiteratureReportFontPreamble({ title }).join("\n");
    const tex = `\\documentclass{article}\n${preamble}\n\\begin{document}\n${title}\n\\end{document}\n`;
    writeFileSync(path.join(directory, "font.tex"), tex, "utf8");
    const compiled = spawnSync("xelatex", ["-no-shell-escape", "-interaction=nonstopmode", "-halt-on-error", "font.tex"], { cwd: directory, encoding: "utf8", windowsHide: true, timeout: 45000 });
    assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
    const extracted = spawnSync("pdftotext", ["-enc", "UTF-8", "font.pdf", "font.txt"], { cwd: directory, encoding: "utf8", windowsHide: true, timeout: 10000 });
    assert.equal(extracted.status, 0, extracted.stderr);
    assert.ok(readFileSync(path.join(directory, "font.txt"), "utf8").replace(/\s/g, "").includes(title.replace(/\s/g, "")));
    // U+10FFFF is intentionally unsupported: a successful but lossy PDF must not pass.
    writeFileSync(path.join(directory, "missing.tex"), "\\documentclass{article}\n\\tracinglostchars=3\n\\begin{document}\n" + String.fromCodePoint(0x10ffff) + "\n\\end{document}\n", "utf8");
    const missing = spawnSync("xelatex", ["-no-shell-escape", "-interaction=nonstopmode", "-halt-on-error", "missing.tex"], { cwd: directory, encoding: "utf8", windowsHide: true, timeout: 45000 });
    assert.notEqual(missing.status, 0, "missing glyphs must become a local compile failure");
    assert.match(missing.stdout + missing.stderr, /Missing character/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
