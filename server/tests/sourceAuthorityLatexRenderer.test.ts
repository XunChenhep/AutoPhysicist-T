import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  escapeSourceAuthorityLatexText,
  renderSourceDigestJsonAsLatex,
  renderSourceFormulaLedgerJsonAsLatex,
  renderSourceAuthorityJsonAsLatex,
  renderResearchArtifactJsonAsLatex,
  sourceAuthorityNoPreviewTexPath,
  validateSourceAuthorityPresentationBinding,
  writeSourceAuthorityCanonicalLatexPdf,
  writeSourceAuthorityPresentationBinding,
  writeSourceAuthorityJsonPdf,
  SOURCE_AUTHORITY_TEX_RENDERER_VERSION,
} from "../src/services/sourceAuthorityLatexRenderer.js";
import { OrchestratorService, pruneStaleSourceAuthorityNoPreviewTex } from "../src/services/orchestrator.js";

function availableLatexEngines(): Array<"xelatex" | "pdflatex"> {
  return (["xelatex", "pdflatex"] as const).filter((engine) => {
    const result = spawnSync(engine, ["--version"], {
      stdio: "ignore",
      timeout: 10_000,
      windowsHide: true,
    });
    return !result.error && result.status === 0;
  });
}

test("source-authority renderer escapes every active TeX delimiter", () => {
  const hostile = String.raw`\srcid{x} % comment $math$ & #1 _ ^ ~ { } \end{document}`;
  const escaped = escapeSourceAuthorityLatexText(hostile);

  assert.ok(!escaped.includes("\\srcid"), "input control sequences never remain executable");
  assert.ok(!escaped.includes("\\end{document}"), "input cannot terminate the fixed document");
  assert.match(escaped, /\\textbackslash\{\}srcid/);
  assert.ok(escaped.includes(String.raw`\% comment \$math\$`));
  assert.ok(escaped.includes(String.raw`\& \#1 \_`));
  assert.ok(escaped.includes(String.raw`\textasciicircum{} \textasciitilde{}`));
});

test("native Digest uses bound formula previews and compact complete audit appendices without changing authority", () => {
  const id = "document_001_source_chunk_0001__display_0001";
  const sourceExactTex = String.raw`\smallalias=\frac{1}{2}`;
  const artifact = { schemaVersion: "v4-source-assessment-v1", status: "recorded", conciseSummary: "Source-only observation.",
    coverage: { readChunkIds: ["document_001_source_chunk_0001"] },
    equations: [{ id, sourceChunkId: "document_001_source_chunk_0001", displayIndexInChunk: 1,
      environmentKind: "equation", sourceExactTex, assessmentStatus: "unassessed", scientificReview: "not_performed" }],
    inlineMathEntries: [], sourceAuthoring: { raw: "EXACT RAW AUDIT", authored: { summary: "Source-only observation." } },
    quarantinedAssessments: [{ raw: "REJECTED AUDIT ONLY", scientificAcceptance: false }], unknownFutureField: "RETAIN ME" };
  const before = JSON.stringify(artifact);
  const options = { sourceFormulaPreviews: new Map([[id, { sourceExactTex, previewTex: String.raw`q=\frac{1}{2}` }]]) };
  const tex = renderSourceDigestJsonAsLatex(artifact, options);
  assert.match(tex, /Source formula catalogue/);
  assert.match(tex, /Whitelisted display preview/);
  assert.ok(tex.includes(String.raw`q=\frac{1}{2}`));
  assert.ok(tex.includes(String.raw`\char92{}smallalias`), "source-exact transcription stays literal and complete");
  assert.match(tex, /Complete additional record fields/);
  for (const value of ["EXACT RAW AUDIT", "REJECTED AUDIT ONLY", "RETAIN ME"]) assert.ok(tex.includes(value));
  assert.match(tex, /not assessed/);
  assert.doesNotMatch(tex, /\[undefined\]/);
  assert.equal(JSON.stringify(artifact), before);
  const blocked = renderSourceDigestJsonAsLatex(artifact, { sourceFormulaPreviews: new Map() });
  assert.doesNotMatch(blocked, /Whitelisted display preview/);
  assert.ok(blocked.includes(String.raw`\char92{}smallalias`));
});

test("native Source audit appendices retain deeply nested future JSON fields without a depth cutoff", () => {
  let nested: unknown = { z: "DEEP SENTINEL", a: String.raw`\input{NEVER_EXECUTE}` };
  for (let i = 0; i < 40; i++) nested = { child: [nested] };
  const artifact = { schemaVersion: "v4-source-assessment-v1", status: "recorded", equations: [], inlineMathEntries: [], future: nested };
  const before = JSON.stringify(artifact);
  for (const render of [renderSourceDigestJsonAsLatex, renderSourceFormulaLedgerJsonAsLatex]) {
    const tex = render(artifact);
    assert.ok(tex.includes("DEEP SENTINEL"));
    assert.doesNotMatch(tex, /depth limit/);
    assert.ok(!tex.includes(String.raw`\input{NEVER_EXECUTE}`));
  }
  assert.equal(JSON.stringify(artifact), before);
});

test("source-authority renderer is deterministic and does not execute source-exact TeX", () => {
  const artifact = {
    status: "complete",
    equations: [
      {
        id: "eq-hostile",
        sourceExactTex: String.raw`\begin{align}\srcid{bad}&=\write18{no}\\x&=1\end{align}`,
      },
    ],
    content: String.raw`\newcommand{\attack}{owned}\attack \end{document}`,
  };
  const first = renderSourceFormulaLedgerJsonAsLatex(artifact);
  const second = renderSourceFormulaLedgerJsonAsLatex(artifact);

  assert.equal(first, second);
  assert.equal(first.match(/\\begin\{document\}/g)?.length, 1);
  assert.equal(first.match(/\\end\{document\}/g)?.length, 1);
  assert.ok(!first.includes("\\write18{no}"));
  assert.ok(!first.includes("\\newcommand{\\attack}"));
  assert.ok(first.includes("\\char92{}write18"), "the source text remains visibly represented");
  assert.match(first, /accepted JSON is the scientific authority/i);
});

test("recorded native Source reader copies distinguish record authority from scientific certification on the opening page", () => {
  const artifact = { schemaVersion: "v4-source-assessment-v1", status: "recorded", scope: "catalogued_not_scientifically_certified",
    conciseSummary: "Synthetic source observation; not an independent review.",
    equations: [{ id: "chunk_001__display_0001", sourceChunkId: "chunk_001", displayIndexInChunk: 1,
      environmentKind: "equation", sourceExactTex: "q=2r", assessmentStatus: "unassessed", scientificReview: "not_performed" }],
    inlineMathEntries: [{ id: "chunk_001__inline_0001", sourceChunkId: "chunk_001", inlineIndexInChunk: 1,
      delimiterKind: "inline-parentheses", sourceExactTex: "q", assessmentStatus: "assessed", scientificReview: "not_performed",
      role: "Source-reported symbol.", executableStatus: "partial", missingItems: ["Scientific assumptions require later review."] }],
    quarantinedAssessments: [{ path: "annotations[1]", raw: { ref: "F999", role: "Unknown source." }, reason: "Unknown reference.", scientificAcceptance: false }],
  };
  const before = JSON.stringify(artifact);
  for (const formulaPreviews of ["whitelist", "off"] as const) {
    for (const [title, render] of [["Source Digest", renderSourceDigestJsonAsLatex], ["Source Formula Ledger", renderSourceFormulaLedgerJsonAsLatex]] as const) {
      const latex = render(artifact, { formulaPreviews }), start = latex.indexOf(`\\section*{${title}}`), end = latex.indexOf("\\hrule", start);
      const opening = latex.slice(start, end);
      assert.match(opening, /canonical JSON is the authoritative record, not scientifically certified evidence/);
      assert.match(opening, /complete source catalogue does not mean complete assessment/);
      assert.match(opening, /Omitted annotations remain unassessed; invalid annotations are quarantined/);
      assert.match(opening, /Scientific use requires subsequent evidence-bound derivation and review/);
      assert.doesNotMatch(opening, /accepted JSON is the scientific authority/);
      if (title === "Source Digest") {
        assert.match(latex, /Record status/);
        assert.doesNotMatch(latex, /\\section\*\{Review status\}/);
      } else {
        assert.match(latex, /Source assessment status/);
        assert.match(latex, /\\textbf\{Assessment status:\}/);
        assert.match(latex, /\\textbf\{assessment status:\}/);
        assert.match(latex, /\\textbf\{Scientific review:\}/);
        assert.match(latex, /\\textbf\{scientific review:\}/);
        assert.doesNotMatch(latex, /\\textbf\{Effective executable status:\}/);
      }
      assert.equal(JSON.stringify(artifact), before, "Presentation must not change any source assessment or scientific value.");
      assert.equal(render(artifact, { formulaPreviews }), latex);
    }
  }
  const literal = renderSourceAuthorityJsonAsLatex(artifact, "source_formula_ledger");
  assert.match(literal, /canonical JSON is the authoritative record, not scientifically certified evidence/);
  assert.doesNotMatch(literal, /accepted JSON is the scientific authority/);
  assert.equal(JSON.stringify(artifact), before);
});

test("legacy Source reader wording and status labels remain unchanged after native recorded assessment support", () => {
  const artifact = { status: "complete", conciseSummary: "Existing legacy fixture.", equations: [], inlineMathEntries: [] };
  const digest = renderSourceDigestJsonAsLatex(artifact), ledger = renderSourceFormulaLedgerJsonAsLatex(artifact);
  for (const latex of [digest, ledger, renderSourceAuthorityJsonAsLatex(artifact, "source_digest")]) {
    assert.match(latex, /Deterministic presentation copy\. The accepted JSON is the scientific authority\./);
    assert.doesNotMatch(latex, /canonical JSON is the authoritative record, not scientifically certified evidence/);
  }
  assert.match(digest, /\\section\*\{Review status\}/);
  assert.match(ledger, /Effective executable status/);
});

test("formula-ledger renderer uses a compact semantic view and preserves d^5x exactly", () => {
  const longId = "document_001_source_chunk_0001__" + "parameter_segment_".repeat(8) + "final";
  const latex = renderSourceFormulaLedgerJsonAsLatex({
    status: "complete",
    sourceRepresentations: ["resolved main.tex"],
    coverage: {
      reviewedChunkIds: ["document_001_source_chunk_0001"],
      reviewedMaterial: ["main.tex"],
      unresolvedMaterial: [],
    },
    equations: [{
      id: longId,
      sourceChunkId: "document_001_source_chunk_0001",
      displayIndexInChunk: 1,
      environmentKind: "equation",
      sourceLocation: "main.tex lines 10-12",
      sourceExactTex: "S=-\\frac{1}{4g_5^2}\\int d^5x\\,\\sqrt{-g}\\,F_{mn}F^{mn}",
      sourceFaithfulExpression: "",
      symbols: [{ symbol: "d^5x", sourceMeaning: "five-dimensional measure" }],
      role: "action",
      executableStatus: "executable",
      effectiveExecutableStatus: "partial",
      missingItems: [],
    }],
    inlineMathEntries: [{
      id: "document_001_source_chunk_0001__inline_0001",
      delimiterKind: "inline-parentheses",
      sourceLocation: "main.tex line 13",
      sourceExactTex: "p^2=m_n^2",
      role: "mass shell relation",
      executableStatus: "executable",
      effectiveExecutableStatus: "executable",
      missingItems: [],
    }],
    parametersAndQuantities: [{
      id: longId,
      symbol: "g_5",
      valueOrExpression: "not supplied",
      unit: "none",
      sourceLocation: "main.tex",
      role: "coupling",
      computationalUse: "required",
      sourceProvenanceClass: "source_reported",
      sourceAuthorityRole: "input",
      extrapolationUse: "forbidden",
      provenanceIds: [],
    }],
    statementsAndConstraints: [],
    reportedTables: [{
      id: "document_001_source_chunk_0001__table_0001",
      title: "Masses",
      sourceLocation: "Table I",
      columns: [
        { id: "state", label: "State" },
        { id: "mass", label: "Mass", unit: "GeV" },
      ],
      rows: [{
        id: "document_001_source_chunk_0001__table_0001__row_0001",
        sourceLocation: "Table I row 1",
        role: "reported mass",
        computationalUse: "direct",
        sourceAuthorityRole: "source_reported_result",
        extrapolationUse: "not_applicable",
        provenanceIds: [],
        cells: [
          { columnId: "state", valueOrExpression: "1S" },
          { columnId: "mass", valueOrExpression: 3.1 },
        ],
      }],
    }],
    calibrationAndInferenceProvenance: [{
      id: "document_001_source_chunk_0001__fit_0001",
      methodType: "fit",
      sourceLocation: "main.tex lines 30-40",
      sourceAuthorityRole: "source_reported_baseline",
      extrapolationUse: "conditional",
      parameterIds: [longId],
      dependentQuantityOrStatementIds: [
        "document_001_source_chunk_0001__table_0001__row_0001",
      ],
      authorityDimensions: {},
    }],
    baselineReproducibility: { readiness: "partial", reasons: ["g_5 is missing"] },
    sourceConsistencyFindings: [{
      id: "document_001_source_chunk_0001__consistency_0001",
      classification: "symbol_collision",
      sourceLocations: ["main.tex line 10", "main.tex line 20"],
      finding: "g_5 is used with two meanings.",
    }],
    downstreamUseRules: ["Do not infer g_5."],
    nextStage: "literature_survey",
    futureExtension: { version: 2, retained: true },
  });

  assert.match(latex, /\\section\*\{Equations\}/);
  assert.match(latex, /AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/);
  assert.ok(latex.includes("\\int d^5x\\,\\sqrt{-g}"));
  assert.ok(!latex.includes("d^{5x}"), "the renderer never regroups a source superscript");
  assert.ok(!latex.includes("\\section*{Item 1}"), "the Ledger does not use the recursive JSON field tree");
  assert.ok(latex.includes("document\\char95{}001"), "long IDs use stable literal glyph carriers");
  assert.ok(!latex.includes("\\(document"), "long IDs are never promoted to math mode");
  assert.match(latex, /Declared executable status:[\s\S]*Effective executable status:/);
  assert.match(latex, /\\section\*\{Inline mathematics\}/);
  assert.match(latex, /\\section\*\{Reported tables\}/);
  assert.match(latex, /Mass \[GeV\]/);
  assert.match(latex, /state[\s\S]*=1S/);
  assert.match(latex, /\\section\*\{Baseline reproducibility\}/);
  assert.match(latex, /\\section\*\{Source consistency findings\}/);
  assert.match(latex, /g\\char95\{\}5 is used with two meanings/);
  assert.match(latex, /\\textbf\{Parameter IDs:\}\\par[\s\S]*\\begin\{itemize\}/);
  assert.match(latex, /\\section\*\{Additional accepted fields\}/);
  assert.ok(latex.includes("futureExtension"));
});

test("list entries that begin with a bracketed tag keep their bullet instead of becoming an \\item optional argument", () => {
  const bracketedFixture = {
    status: "complete",
    sourceRepresentations: ["[tagged] resolved main.tex", "resolved appendix.tex"],
    coverage: {
      reviewedChunkIds: ["document_001_source_chunk_0001"],
      reviewedMaterial: ["main.tex"],
      unresolvedMaterial: [
        "[parameter-authority:missing] the calibration table is not present in the source text",
        "  [leading-space-tag] spaces before the bracket are also skipped by the optional-argument scan",
        "plain entry [with a bracket later] stays untouched",
      ],
    },
    equations: [{
      id: "document_001_source_chunk_0001__display_0001",
      sourceChunkId: "document_001_source_chunk_0001",
      displayIndexInChunk: 1,
      environmentKind: "equation",
      sourceLocation: "main.tex line 4",
      sourceExactTex: "a=b",
      sourceFaithfulExpression: "",
      symbols: ["[unresolved symbol] symbol list entry given as a string", { symbol: "a", sourceMeaning: "left side" }],
      role: "definition",
      executableStatus: "executable",
      effectiveExecutableStatus: "executable",
      missingItems: [],
    }],
    inlineMathEntries: [],
    parametersAndQuantities: [{
      id: "document_001_source_chunk_0001__parameter_0001",
      symbol: "a",
      valueOrExpression: "1",
      unit: "none",
      sourceLocation: "main.tex",
      role: "input",
      computationalUse: "required",
      sourceProvenanceClass: "source_reported",
      sourceAuthorityRole: "input",
      extrapolationUse: "forbidden",
      provenanceIds: ["[bracketed-id]"],
    }],
    statementsAndConstraints: [],
    reportedTables: [],
    calibrationAndInferenceProvenance: [{
      id: "document_001_source_chunk_0001__provenance_0001",
      methodType: "source_reported",
      sourceAuthorityRole: "input",
      extrapolationUse: "forbidden",
      sourceLocation: "main.tex",
      parameterIds: ["[bracketed-id]"],
      dependentQuantityOrStatementIds: [],
    }],
    baselineReproducibility: { status: "not_applicable", parameterIds: [], notes: [] },
    sourceConsistencyFindings: [],
    downstreamUseRules: ["[rule-tag] downstream text must cite the accepted JSON"],
  };
  const latex = renderSourceFormulaLedgerJsonAsLatex(bracketedFixture);

  // Every guarded entry renders as `\item{}[...]`: the empty group terminates
  // the optional-argument scan so the bracket is typeset literally.
  assert.ok(latex.includes("\\item{}[tagged] resolved main.tex"));
  assert.ok(latex.includes("\\item{}[parameter-authority:missing] the calibration"));
  assert.ok(latex.includes("\\item{}  [leading-space-tag] spaces before the bracket"));
  assert.ok(latex.includes("\\item{}[unresolved symbol] symbol list entry"));
  assert.ok(latex.includes("\\item{}[rule-tag] downstream text"));
  // Entries that do not begin with a bracket keep the legacy `\item ` form.
  assert.ok(latex.includes("\\item resolved appendix.tex"));
  assert.ok(latex.includes("\\item plain entry [with a bracket later] stays"));
  assert.ok(latex.includes("\\item \\texttt{a} --- left side"));
  // Code-list entries are wrapped in \texttt{...}, so they never start with a bracket.
  assert.ok(latex.includes("\\item \\texttt{[bracketed-id]}"));
  // No `\item` is ever followed (after optional spaces) by a bare bracket.
  assert.ok(!/\\item +\[/.test(latex), "no \\item line leaves a bracket exposed as an optional argument");
  assert.ok(!/\\item\[/.test(latex));
  assert.equal(
    latex,
    renderSourceFormulaLedgerJsonAsLatex(JSON.parse(JSON.stringify(bracketedFixture))),
    "the guard is deterministic",
  );

  const digestLatex = renderSourceDigestJsonAsLatex({
    status: "complete",
    conciseSummary: "summary",
    mainQuestions: ["[scope-tag] which parameters are supplied by the source?"],
  });
  // The Digest reader view emits enumerate/itemize lists for array fields, so
  // every list entry must pass through the same renderListItem guard.
  assert.ok(digestLatex.includes("\\item{}[scope-tag] which parameters"));
  assert.ok(!/\\item +\[/.test(digestLatex), "no Digest \\item line leaves a bracket exposed");
  assert.ok(!/\\item\[/.test(digestLatex));
});

test("formula previews support eqnarray and multiline source bodies without altering row syntax", () => {
  const eqnarrayBody = ["\\label{safe:eqnarray}", "u&=&v \\\\", "w&=&d^5x"].join("\n");
  const alignBody = ["a &= b+c \\\\", "d &= e-f"].join("\n");
  const latex = renderSourceFormulaLedgerJsonAsLatex({
    status: "complete",
    equations: [
      {
        id: "eqnarray-row",
        sourceChunkId: "chunk_1",
        displayIndexInChunk: 1,
        environmentKind: "eqnarray",
        sourceLocation: "main.tex",
        sourceExactTex: eqnarrayBody,
        symbols: [],
        role: "two rows",
        executableStatus: "executable",
        missingItems: [],
      },
      {
        id: "align-row",
        sourceChunkId: "chunk_1",
        displayIndexInChunk: 2,
        environmentKind: "align",
        sourceLocation: "main.tex",
        sourceExactTex: alignBody,
        symbols: [],
        role: "aligned rows",
        executableStatus: "executable",
        missingItems: [],
      },
    ],
  });

  assert.ok(latex.includes("\\begin{eqnarray*}\nu&=&v \\\\\nw&=&d^5x\n\\end{eqnarray*}"));
  assert.ok(latex.includes("\\begin{align*}\na &= b+c \\\\\nd &= e-f\n\\end{align*}"));
  const previewRegions = latex.match(/AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN[\s\S]*?AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_END/g) ?? [];
  assert.equal(previewRegions.length, 2);
  assert.ok(previewRegions.every((region) => !region.includes("\\label{")), "labels are removed only from previews");
  assert.ok(latex.includes("\\char92{}label\\char123{}safe:eqnarray\\char125{}"), "the literal copy retains the label");
  assert.doesNotMatch(latex, /\[not materialized\]/);
  assert.match(latex, /Effective executable status:[\s\S]*executable/);
});

test("unsupported or dangerous source TeX is never executed as a preview", () => {
  const hostile = "x=1\\end{equation*}\\write18{owned}\\input{secret}";
  const latex = renderSourceFormulaLedgerJsonAsLatex({
    status: "complete",
    equations: [{
      id: "hostile_equation_identifier_that_must_remain_literal_and_not_be_mathized_0001",
      sourceChunkId: "chunk_1",
      displayIndexInChunk: 1,
      environmentKind: "equation",
      sourceLocation: "main.tex",
      sourceExactTex: hostile,
      symbols: [],
      role: "hostile fixture",
      executableStatus: "unresolved",
      missingItems: ["unsafe syntax"],
    }],
  });

  assert.match(latex, /Display preview omitted/);
  assert.doesNotMatch(latex, /AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/);
  assert.ok(!latex.includes("\\write18{owned}"));
  assert.ok(!latex.includes("\\input{secret}"));
  assert.ok(latex.includes("\\char92{}write18"), "hostile source remains visible as inert literal text");
});

test("source-authority renderer safely carries Unicode, control bytes, long tokens, and cycles", () => {
  const cyclic: Record<string, unknown> = {
    unicode: "π 中文 😀",
    controls: `nul:\u0000 backspace:\u0008 formfeed:\u000c`,
    longToken: "x".repeat(2_000),
  };
  cyclic.self = cyclic;

  const latex = renderSourceDigestJsonAsLatex(cyclic);
  assert.match(latex, /\[U\+03C0\]/);
  assert.match(latex, /\[U\+4E2D\]/);
  assert.match(latex, /\[U\+01F600\]/);
  assert.match(latex, /\[U\+0000\]/);
  assert.match(latex, /cyclic object reference/i);
  assert.ok((latex.match(/\\allowbreak\{\}/g) ?? []).length >= 30, "long tokens gain safe break points");
  assert.equal(
    Array.from(latex).some((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint <= 0x08 || codePoint === 0x0b || codePoint === 0x0c ||
        (codePoint >= 0x0e && codePoint <= 0x1f);
    }),
    false,
    "rendered LaTeX contains no unsafe control bytes",
  );
});

test("adversarial source-authority JSON still compiles as a local presentation document", (t) => {
  const engines = availableLatexEngines();
  if (!engines.length) {
    t.skip("A local xelatex or pdflatex binary is required for this integration regression.");
    return;
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-source-authority-render-"));
  const texPath = path.join(root, "artifact.tex");
  const artifact = {
    status: "complete",
    conciseSummary: [
      String.raw`\resizebox{\linewidth}{!}{\srcid{boom}}`,
      String.raw`100% sure & $not-math$ #1_{bad}^{worse}`,
      String.raw`\end{document}\input{secrets}\write18{never}`,
      "Unicode formula α ≤ β and CJK source title 量子场论 😀",
      `control bytes ${String.fromCharCode(0, 8, 12, 27)}`,
    ].join("\n"),
    coverage: {
      reviewedChunkIds: ["chunk_1"],
      unresolvedMaterial: ["a".repeat(4_000)],
    },
    [String.raw`hostile
heading } % \end{document}`]: "the key is rendered as inert heading text",
    nextStage: "source_formula_ledger",
  };

  try {
    fs.writeFileSync(texPath, renderSourceDigestJsonAsLatex(artifact), "utf8");
    for (const engine of engines) {
      const result = spawnSync(
        engine,
        ["-interaction=nonstopmode", "-halt-on-error", path.basename(texPath)],
        {
          cwd: root,
          encoding: "utf8",
          timeout: 30_000,
          windowsHide: true,
        },
      );
      assert.equal(
        result.status,
        0,
        `${engine} failed:\n${[result.stdout, result.stderr].filter(Boolean).join("\n").slice(-8_000)}`,
      );
      const pdf = fs.readFileSync(path.join(root, "artifact.pdf"));
      assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-", `${engine} produced a PDF`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the workflow PDF path preserves deterministic source-authority safety", async (t) => {
  if (!availableLatexEngines().length) {
    t.skip("A local xelatex or pdflatex binary is required for this integration regression.");
    return;
  }
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ap-source-authority-workflow-render-"));
  const pdfPath = path.join(root, "source_formula_ledger.pdf");
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    writeWorkflowPdfFallback(targetPath: string, title: string, latex: string): Promise<boolean>;
  };
  const latex = renderSourceFormulaLedgerJsonAsLatex({
    status: "complete",
    equations: [{
      id: "chunk_1__eq-hostile",
      sourceExactTex: String.raw`\resizebox{\linewidth}{!}{\srcid{x}}\end{document}\write18{never}`,
    }],
  });

  try {
    assert.equal(await internal.writeWorkflowPdfFallback(pdfPath, "Source Formula Ledger", latex), true);
    const pdf = await fs.promises.readFile(pdfPath);
    assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("Source canonical compiler consumes the saved TeX bytes directly and leaves no render copy", async (t) => {
  if (!availableLatexEngines().length) {
    t.skip("A local xelatex or pdflatex binary is required for this offline compile regression.");
    return;
  }
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ap-source-canonical-compile-"));
  const jsonPath = path.join(root, "source_formula_ledger.json");
  const texPath = path.join(root, "source_formula_ledger.tex");
  const pdfPath = path.join(root, "source_formula_ledger.pdf");
  const bindingPath = path.join(root, "presentation_binding.json");
  const latex = renderSourceFormulaLedgerJsonAsLatex({
    status: "complete",
    sourceRepresentations: ["main.tex"],
    coverage: { reviewedChunkIds: ["chunk_1"], reviewedMaterial: ["main.tex"], unresolvedMaterial: [] },
    equations: [{
      id: "chunk_1__display_0001",
      sourceChunkId: "chunk_1",
      displayIndexInChunk: 1,
      environmentKind: "eqnarray",
      sourceLocation: "main.tex",
      sourceExactTex: ["u&=&v \\\\", "w&=&d^5x"].join("\n"),
      symbols: [],
      role: "offline sample",
      executableStatus: "executable",
      effectiveExecutableStatus: "executable",
      missingItems: [],
    }],
    parametersAndQuantities: [],
    statementsAndConstraints: [],
    calibrationAndInferenceProvenance: [],
    downstreamUseRules: [],
    nextStage: "literature_survey",
  });

  try {
    await fs.promises.writeFile(jsonPath, '{"status":"complete"}\n', "utf8");
    await fs.promises.writeFile(texPath, latex, "utf8");
    const before = await fs.promises.readFile(texPath);
    assert.equal(await writeSourceAuthorityCanonicalLatexPdf(pdfPath, texPath), true);
    const after = await fs.promises.readFile(texPath);
    assert.deepEqual(after, before, "canonical TeX bytes are not rewritten during compilation");
    const pdf = await fs.promises.readFile(pdfPath);
    assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
    assert.match(pdf.subarray(Math.max(0, pdf.length - 2_048)).toString("latin1"), /%%EOF\s*$/);
    assert.equal(fs.existsSync(path.join(root, "source_formula_ledger.render.tex")), false);
    const bindingInput = {
      bindingPath,
      artifactKind: "source_formula_ledger" as const,
      inputEvidenceSha256: "a".repeat(64),
      sourceDigestInputFingerprint: "b".repeat(64),
      canonicalJson: { actualPath: jsonPath, canonicalPath: "output/source_formula_ledger.json" },
      tex: { actualPath: texPath, canonicalPath: "output/source_formula_ledger.tex" },
      pdf: { actualPath: pdfPath, canonicalPath: "output/source_formula_ledger.pdf" },
      pdfRenderer: "source_authority_canonical_tex_compile_ladder-v1" as const,
    };
    const binding = await writeSourceAuthorityPresentationBinding(bindingInput);
    const boundPdf = binding.pdf as Record<string, unknown>;
    const boundTex = binding.tex as Record<string, unknown>;
    assert.equal(boundTex.renderer, SOURCE_AUTHORITY_TEX_RENDERER_VERSION);
    assert.equal(boundPdf.boundInput, "tex");
    assert.equal(boundPdf.boundInputSha256, boundTex.sha256);
    assert.deepEqual(await validateSourceAuthorityPresentationBinding(bindingInput), []);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("PDFKit fallback writes a PDF without executing or interpreting model content", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ap-source-authority-pdfkit-"));
  const pdfPath = path.join(root, "source_digest.pdf");
  try {
    await writeSourceAuthorityJsonPdf(
      pdfPath,
      {
        hostile: String.raw`\write18{never}\end{document}\srcid{x}`,
        unicode: "π 中文 😀",
      },
      "source_digest",
    );
    const pdf = await fs.promises.readFile(pdfPath);
    assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
    assert.ok(pdf.length > 500, "fallback produced a non-empty presentation document");
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("source presentation binding records the actual renderer and rejects byte tampering", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ap-source-authority-binding-"));
  const jsonPath = path.join(root, "source_digest.json");
  const texPath = path.join(root, "source_digest.tex");
  const pdfPath = path.join(root, "source_digest.pdf");
  const bindingPath = path.join(root, "presentation_binding.json");
  const original = {
    json: Buffer.from('{"status":"complete"}\n', "utf8"),
    tex: Buffer.from("deterministic tex\n", "utf8"),
    pdf: Buffer.from("%PDF-1.4\nfallback\n", "utf8"),
  };
  const bindingInput = {
    bindingPath,
    artifactKind: "source_digest" as const,
    inputEvidenceSha256: "a".repeat(64),
    sourceDigestInputFingerprint: "b".repeat(64),
    canonicalJson: { actualPath: jsonPath, canonicalPath: "output/source_digest.json" },
    tex: { actualPath: texPath, canonicalPath: "output/source_digest.tex" },
    pdf: { actualPath: pdfPath, canonicalPath: "output/source_digest.pdf" },
    pdfRenderer: "source_authority_json_pdfkit-v1" as const,
  };

  try {
    await Promise.all([
      fs.promises.writeFile(jsonPath, original.json),
      fs.promises.writeFile(texPath, original.tex),
      fs.promises.writeFile(pdfPath, original.pdf),
    ]);
    const binding = await writeSourceAuthorityPresentationBinding(bindingInput);
    const pdf = binding.pdf as Record<string, unknown>;
    assert.equal(binding.authority, "transport-only");
    assert.equal(pdf.renderer, "source_authority_json_pdfkit-v1");
    assert.equal(pdf.boundInput, "canonical_json");
    assert.equal(pdf.fallbackFrom, "source_authority_canonical_tex_compile_ladder-v1");
    assert.deepEqual(await validateSourceAuthorityPresentationBinding(bindingInput), []);

    for (const [label, targetPath, bytes] of [
      ["canonicalJson", jsonPath, original.json],
      ["tex", texPath, original.tex],
      ["pdf", pdfPath, original.pdf],
    ] as const) {
      await fs.promises.appendFile(targetPath, "tampered");
      const issues = await validateSourceAuthorityPresentationBinding(bindingInput);
      assert.ok(
        issues.some((issue) => issue.includes(`${label}.sha256`) || issue.includes(`${label}.byteLength`)),
        `${label} byte tampering is detected`,
      );
      await fs.promises.writeFile(targetPath, bytes);
    }
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("only the historical shared LaTeX renderer may validate a v1 TeX presentation binding", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ap-source-authority-binding-version-"));
  const jsonPath = path.join(root, "source_digest.json");
  const texPath = path.join(root, "source_digest.tex");
  const pdfPath = path.join(root, "source_digest.pdf");
  const bindingPath = path.join(root, "presentation_binding.json");
  const baseInput = {
    bindingPath,
    artifactKind: "source_digest" as const,
    inputEvidenceSha256: "a".repeat(64),
    sourceDigestInputFingerprint: "b".repeat(64),
    canonicalJson: { actualPath: jsonPath, canonicalPath: "output/source_digest.json" },
    tex: { actualPath: texPath, canonicalPath: "output/source_digest.tex" },
    pdf: { actualPath: pdfPath, canonicalPath: "output/source_digest.pdf" },
  };

  try {
    await Promise.all([
      fs.promises.writeFile(jsonPath, '{"status":"complete"}\n', "utf8"),
      fs.promises.writeFile(texPath, "deterministic tex\n", "utf8"),
      fs.promises.writeFile(pdfPath, "%PDF-1.4\ncompiled\n", "utf8"),
    ]);

    const canonicalInput = {
      ...baseInput,
      pdfRenderer: "source_authority_canonical_tex_compile_ladder-v1" as const,
    };
    const canonicalBinding = await writeSourceAuthorityPresentationBinding(canonicalInput);
    assert.equal(
      (canonicalBinding.tex as Record<string, unknown>).renderer,
      SOURCE_AUTHORITY_TEX_RENDERER_VERSION,
    );
    (canonicalBinding.tex as Record<string, unknown>).renderer = "local_deterministic_json_to_tex-v9";
    await fs.promises.writeFile(bindingPath, `${JSON.stringify(canonicalBinding, null, 2)}\n`, "utf8");
    assert.deepEqual(await validateSourceAuthorityPresentationBinding(canonicalInput), [], "shipped v9 source bindings remain readable");
    (canonicalBinding.tex as Record<string, unknown>).renderer = "local_deterministic_json_to_tex-v1";
    await fs.promises.writeFile(bindingPath, `${JSON.stringify(canonicalBinding, null, 2)}\n`, "utf8");
    assert.ok(
      (await validateSourceAuthorityPresentationBinding(canonicalInput)).some((issue) =>
        issue.includes("tex.renderer")),
      "the canonical Source compiler rejects the pre-semantic v1 renderer identity",
    );

    const legacyInput = {
      ...baseInput,
      pdfRenderer: "latex_compile_ladder-v1" as const,
    };
    const legacyBinding = await writeSourceAuthorityPresentationBinding(legacyInput);
    (legacyBinding.tex as Record<string, unknown>).renderer = "local_deterministic_json_to_tex-v1";
    await fs.promises.writeFile(bindingPath, `${JSON.stringify(legacyBinding, null, 2)}\n`, "utf8");
    assert.deepEqual(await validateSourceAuthorityPresentationBinding(legacyInput), []);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

function compileWithEngines(
  root: string,
  latex: string,
  engines: Array<"xelatex" | "pdflatex">,
): void {
  const texPath = path.join(root, "artifact.tex");
  fs.writeFileSync(texPath, latex, "utf8");
  for (const engine of engines) {
    const result = spawnSync(
      engine,
      ["-interaction=nonstopmode", "-halt-on-error", path.basename(texPath)],
      { cwd: root, encoding: "utf8", timeout: 60_000, windowsHide: true },
    );
    assert.equal(
      result.status,
      0,
      `${engine} failed:\n${[result.stdout, result.stderr].filter(Boolean).join("\n").slice(-8_000)}`,
    );
    const pdf = fs.readFileSync(path.join(root, "artifact.pdf"));
    assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-", `${engine} produced a PDF`);
  }
}

test("formula previews fold whitespace-only lines left behind by an empty \\label{} and still compile", (t) => {
  const alignedBody = [
    "\\begin{aligned}",
    "    a=&\\frac{b}{c} \\\\",
    "    d=&e.   ",
    "    \\label{}",
    "   ",
    "\\end{aligned}",
    "  ",
  ].join("\n");
  const artifact = {
    status: "complete",
    coverage: { reviewedChunkIds: ["chunk_1"], reviewedMaterial: ["main.tex"], unresolvedMaterial: [] },
    equations: [{
      id: "chunk_1__display_0007",
      sourceChunkId: "chunk_1",
      displayIndexInChunk: 7,
      environmentKind: "equation",
      sourceLocation: "main.tex",
      sourceExactTex: alignedBody,
      symbols: [],
      role: "aligned rows followed by an empty label and trailing blank lines",
      executableStatus: "executable",
      effectiveExecutableStatus: "executable",
      missingItems: [],
    }],
    nextStage: "literature_survey",
  };
  const latex = renderSourceFormulaLedgerJsonAsLatex(artifact);
  const region = latex.match(
    /AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN\n([\s\S]*?)\n% AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_END/,
  )?.[1];
  assert.ok(region, "a whitelisted preview is emitted");
  assert.ok(!/\n[ \t]*\n/.test(region!), "the preview contains no whitespace-only line");
  assert.ok(!/[ \t]\n/.test(region!), "the preview has no trailing whitespace");
  assert.ok(!region!.includes("\\label"), "the empty label is removed from the preview");
  assert.match(
    region!,
    /^\\begin\{equation\*\}\n\\APSourceFitMath\{\\displaystyle\}\{\n\\begin\{aligned\}\n[ \t]*a=&\\frac\{b\}\{c\} \\\\\n[ \t]*d=&e\.\n\\end\{aligned\}\n\}\n\\end\{equation\*\}$/,
    "row indentation is kept verbatim; only trailing whitespace and blank lines are folded",
  );
  assert.ok(
    latex.includes("\\char92{}label\\char123{}\\char125{}"),
    "the literal transcription retains the empty label exactly",
  );
  assert.equal(latex, renderSourceFormulaLedgerJsonAsLatex(JSON.parse(JSON.stringify(artifact))));

  const engines = availableLatexEngines();
  if (!engines.length) {
    t.skip("A local xelatex or pdflatex binary is required for the compile half of this regression.");
    return;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-source-preview-fold-"));
  try {
    compileWithEngines(root, latex, engines);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("formulaPreviews 'off' replaces every preview with the omitted notice and keeps the literal transcriptions", () => {
  const artifact = {
    status: "complete",
    equations: [
      {
        id: "chunk_1__display_0001",
        sourceChunkId: "chunk_1",
        displayIndexInChunk: 1,
        environmentKind: "equation",
        sourceLocation: "main.tex",
        sourceExactTex: "x=\\frac{a}{b}",
        symbols: [],
        role: "first",
        executableStatus: "executable",
        missingItems: [],
      },
      {
        id: "chunk_1__display_0002",
        sourceChunkId: "chunk_1",
        displayIndexInChunk: 2,
        environmentKind: "align",
        sourceLocation: "main.tex",
        sourceExactTex: "u &= v \\\\ w &= z",
        symbols: [],
        role: "second",
        executableStatus: "executable",
        missingItems: [],
      },
    ],
    inlineMathEntries: [{
      id: "chunk_1__inline_0001",
      delimiterKind: "inline-dollar",
      sourceLocation: "main.tex",
      sourceExactTex: "p=q",
      role: "inline",
      executableStatus: "executable",
      missingItems: [],
    }],
  };
  const withPreviews = renderSourceFormulaLedgerJsonAsLatex(artifact);
  const withoutPreviews = renderSourceFormulaLedgerJsonAsLatex(artifact, { formulaPreviews: "off" });
  assert.equal(
    (withPreviews.match(/AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/g) ?? []).length,
    3,
    "the default mode previews every whitelisted expression",
  );
  assert.doesNotMatch(withoutPreviews, /AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/);
  assert.equal((withoutPreviews.match(/Display preview omitted/g) ?? []).length, 3);
  assert.ok(withoutPreviews.includes("x=\\char92{}frac\\char123{}a\\char125{}\\char123{}b\\char125{}"));
  assert.ok(withoutPreviews.includes("u \\char38{}= v"));
  assert.ok(withoutPreviews.includes("\\noindent p=q\\par"));
  assert.match(withoutPreviews, /accepted JSON is the scientific authority/i);
  assert.equal(
    withoutPreviews,
    renderSourceFormulaLedgerJsonAsLatex(JSON.parse(JSON.stringify(artifact)), { formulaPreviews: "off" }),
  );
  assert.equal(renderSourceFormulaLedgerJsonAsLatex(artifact, { formulaPreviews: "whitelist" }), withPreviews);
  assert.equal(
    renderSourceDigestJsonAsLatex({ status: "complete" }, { formulaPreviews: "off" }),
    renderSourceDigestJsonAsLatex({ status: "complete" }),
    "the Digest accepts the same options and renders no previews in either mode",
  );
});

test("the Digest reader view uses fixed headings, an at-a-glance table, and reader prose", () => {
  const artifact = {
    status: "complete",
    conciseSummary: "The source presents a parameter study.\nSecond paragraph.",
    sourceRepresentation: "resolved_tex",
    physicalSystem: "A generic system description.",
    mainQuestions: ["Which parameters are supplied by the source?"],
    sourceClaims: ["Claim one."],
    reusableInputs: ["Input one."],
    formulaLedgerPriorities: ["eq:one - the primary relation"],
    dataAndValidationAnchors: ["Table 1"],
    limitationsAndUnknowns: ["Unknown one."],
    calibrationAndInferenceAudit: {
      applicability: "applicable",
      sourceSignals: ["Signal one."],
      missingAuthorityDimensions: ["objectiveFunction", "weightingAndErrorModel"],
      downstreamDisposition: "conditional",
      extraAuditField: "retained verbatim",
    },
    coverage: {
      reviewedChunkIds: ["document_001_source_chunk_0001"],
      sourceMaterialReviewed: ["main.tex lines 1-10"],
      unresolvedMaterial: ["[tag] unresolved entry"],
      extraCoverageField: 3,
    },
    reviewedFileParts: ["main.tex lines 1-10"],
    nextStage: "source_formula_ledger",
    futureField: { retained: true },
  };
  const latex = renderSourceDigestJsonAsLatex(artifact);

  assert.match(latex, /\\section\*\{At a glance\}/);
  assert.match(latex, /Review status & \\texttt\{complete\}\\tabularnewline/);
  assert.match(latex, /Audit applicability & \\texttt\{applicable\}\\tabularnewline/);
  assert.match(latex, /Downstream disposition & conditional\\tabularnewline/);
  assert.match(
    latex.replace(/\\allowbreak\{\}/g, ""),
    /Missing authority dimensions & 2: \\texttt\{objectiveFunction\}; \\texttt\{weightingAndErrorModel\}\\tabularnewline/,
  );
  assert.match(latex, /Reviewed chunks & 1\\tabularnewline/);
  assert.match(latex, /Unresolved material entries & 1\\tabularnewline/);
  // Table cells may break at every separator; compare the break-free text.
  const compact = latex.replace(/\\allowbreak\{\}/g, "");
  assert.match(compact, /Next stage & \\texttt\{source\\_formula\\_ledger\}\\tabularnewline/);

  const headings = [
    "Review status", "Summary", "Source representation", "Physical system", "Research questions",
    "Claims made by the source", "Reusable inputs", "Formula ledger priorities",
    "Data and validation anchors", "Limitations and unknowns", "Calibration and inference audit",
    "Source signals", "Missing authority dimensions", "Coverage", "Source material reviewed",
    "Unresolved material", "Reviewed file parts", "Next stage", "Additional accepted fields",
  ];
  const positions = headings.map((heading) => {
    const index = latex.indexOf(`section*{${heading}}`);
    assert.ok(index >= 0, `heading ${heading} is present`);
    return index;
  });
  assert.deepEqual([...positions].sort((left, right) => left - right), positions, "headings keep the fixed order");
  assert.match(latex, /\\section\*\{Research questions\}\n\\begin\{enumerate\}/);
  assert.match(latex, /\\section\*\{Formula ledger priorities\}\n\\begin\{itemize\}/);
  assert.ok(latex.includes("\\item{}[tag] unresolved entry"));
  assert.match(compact, /Reviewed chunk IDs:\} \\texttt\{document\\_001\\_source\\_chunk\\_0001\}/);
  assert.ok(latex.includes("\\subsection*{extraAuditField}"), "unknown nested audit fields are kept");
  assert.ok(latex.includes("\\subsection*{extraCoverageField}"), "unknown nested coverage fields are kept");
  assert.ok(latex.includes("\\subsection*{futureField}"), "unknown root fields reach Additional accepted fields");
  assert.ok(!latex.includes("\\section*{Item 1}"));
  assert.ok(!latex.includes("section*{conciseSummary}"), "known keys use reader headings, not JSON key names");

  const summaryStart = latex.indexOf("\\section*{Summary}");
  const summary = latex.slice(summaryStart, latex.indexOf("\\section*{", summaryStart + 1));
  assert.ok(summary.includes("The source presents a parameter study.\\par\n\\noindent Second paragraph.\\par"));
  assert.ok(!summary.includes("\\ttfamily"), "prose is set in the roman text font");
  assert.ok(!summary.includes("\\allowbreak"), "ordinary words are not split");
  assert.ok(!summary.includes("\\("), "digest values never enter math mode");
  assert.ok(latex.includes("\\texttt{resolved\\_tex}"), "enumeration values use \\texttt");

  const longToken = renderSourceDigestJsonAsLatex({
    conciseSummary: `path ${"segment_".repeat(10)}end and a short_id`,
  });
  assert.match(longToken, /segment\\_[\s\S]*\\allowbreak\{\}/, "tokens longer than 40 characters gain break points");
  assert.ok(!longToken.includes("short\\_id\\allowbreak"), "short tokens are left intact");
  const sentence = renderSourceDigestJsonAsLatex({ conciseSummary: "word ".repeat(80).trim() });
  assert.ok(!sentence.includes("\\allowbreak"), "long sentences of short words gain no artificial break points");
  assert.equal(latex, renderSourceDigestJsonAsLatex(JSON.parse(JSON.stringify(artifact))));
  for (const packageName of ["amsmath,amssymb", "array", "longtable", "booktabs", "geometry", "graphicx", "needspace"]) {
    assert.ok(latex.includes(`{${packageName}}`), `${packageName} is loaded`);
  }
  assert.equal((latex.match(/\\usepackage/g) ?? []).length, 7, "no packages outside the allowed set");
});

test("the Ledger reader view abbreviates chunk-prefixed identifiers, tabulates parameters, and appends transcriptions", () => {
  const chunk = "document_001_source_chunk_0001";
  const artifact = {
    status: "complete",
    sourceRepresentations: ["resolved_tex"],
    coverage: { reviewedChunkIds: [chunk], reviewedMaterial: ["main.tex"], unresolvedMaterial: ["u1", "u2"] },
    equations: [{
      id: `${chunk}__display_0001`,
      sourceChunkId: chunk,
      displayIndexInChunk: 1,
      environmentKind: "equation",
      sourceLocation: "main.tex line 4",
      sourceExactTex: "a=b",
      symbols: [{ symbol: "a", sourceMeaning: "left side", extraSymbolField: "kept" }],
      role: "definition",
      executableStatus: "executable",
      effectiveExecutableStatus: "executable",
      missingItems: [],
      extraEquationField: "kept",
    }],
    inlineMathEntries: [{
      id: `${chunk}__inline_0002`,
      sourceChunkId: chunk,
      inlineIndexInChunk: 2,
      delimiterKind: "inline-dollar",
      sourcePartPath: "main.tex",
      sourceStartOffset: 10,
      sourceEndOffset: 13,
      sourceLocation: "main.tex line 5",
      sourceExactTex: "c=d",
      symbols: [{ symbol: "c", sourceMeaning: "a quantity" }],
      role: "relation",
      executableStatus: "executable",
      effectiveExecutableStatus: "partial",
      missingItems: ["e"],
    }],
    parametersAndQuantities: [{
      id: `${chunk}:PARAM-A`,
      symbol: "a",
      valueOrExpression: "1.5",
      unit: "none",
      sourceLocation: "main.tex line 6",
      role: "input",
      computationalUse: "direct",
      sourceProvenanceClass: "source_reported",
      sourceAuthorityRole: "input",
      extrapolationUse: "forbidden",
      provenanceIds: [`${chunk}:PROV-1`],
      extraParameterField: "kept",
    }],
    statementsAndConstraints: [{
      id: `${chunk}:ST-1`,
      sourceLocation: "main.tex line 9",
      statement: "a is positive.",
      classification: "constraint",
      downstreamSensitivityCheck: "required",
      provenanceIds: [],
    }],
    reportedTables: [],
    calibrationAndInferenceProvenance: [{
      id: `${chunk}:PROV-1`,
      methodType: "fit",
      sourceLocation: "main.tex lines 20-30",
      parameterIds: [`${chunk}:PARAM-A`],
      dependentQuantityOrStatementIds: [`${chunk}:ST-1`],
      sourceAuthorityRole: "source_reported_baseline",
      extrapolationUse: "conditional",
      authorityDimensions: {
        objectiveFunction: {
          sourceStatus: "absent",
          sourceLocation: "not stated",
          detail: "No objective is displayed in the reviewed source.",
          unresolvedMaterialTag: "calibration-authority:x",
        },
      },
    }],
    baselineReproducibility: { status: "partial", reasons: ["r1"] },
    sourceConsistencyFindings: [],
    downstreamUseRules: ["Rule."],
    nextStage: "literature_survey",
  };
  const latex = renderSourceFormulaLedgerJsonAsLatex(artifact);

  assert.match(latex, /\\section\*\{At a glance\}/);
  assert.match(latex, /Equations & 1\\tabularnewline/);
  assert.match(latex, /Inline mathematics entries & 1\\tabularnewline/);
  assert.match(latex, /Parameters and quantities & 1\\tabularnewline/);
  assert.match(latex, /Unresolved material entries & 2\\tabularnewline/);
  assert.match(latex, /Effective executable status & \\texttt\{executable\} 1; \\texttt\{partial\} 1\\tabularnewline/);
  assert.match(latex, /Baseline reproducibility status & \\texttt\{partial\}\\tabularnewline/);

  assert.ok(latex.includes("\\subsection*{Equation 1 (\\texttt{display\\char95{}0001})}"));
  assert.ok(latex.includes("\\subsection*{Provenance 1 (\\texttt{PROV-1})}"));
  assert.match(latex, /\\textbf\{Parameter IDs:\}\\par[\s\S]*?\\item \\texttt\{PARAM-A\}/);
  // Table cells may break at every separator; compare the break-free text.
  const compact = latex.replace(/\\allowbreak\{\}/g, "");
  assert.match(
    compact,
    /Appendix: Identifier map[\s\S]*\\texttt\{PARAM-A\} & \\texttt\{document\\char95\{\}001\\char95\{\}source\\char95\{\}chunk\\char95\{\}0001:PARAM-A\}\\tabularnewline/,
  );
  assert.ok(!latex.includes("\\(document"), "identifiers never enter math mode");

  const equationsStart = latex.indexOf("\\section*{Equations}");
  const appendixStart = latex.indexOf("\\section*{Appendix: Source-exact TeX transcriptions}");
  assert.ok(appendixStart > equationsStart, "the transcription appendix follows the body");
  assert.ok(
    !latex.slice(equationsStart, appendixStart).includes("\\ttfamily"),
    "no literal transcription block remains in the body",
  );
  const appendix = latex.slice(appendixStart);
  assert.match(appendix, /Equation 1 \(\\texttt\{display\\char95\{\}0001\}\)\}\\par\n\\begingroup\n\\small\\ttfamily\\raggedright\n\\noindent a=b\\par/);
  assert.match(appendix, /Inline entry 1 \(\\texttt\{inline\\char95\{\}0002\}\)\}\\par[\s\S]*\\noindent c=d\\par/);

  assert.match(
    latex,
    /\\begin\{longtable\}[^\n]*\n\\toprule\n\\textbf\{Symbol\} & \\textbf\{Value\} & \\textbf\{Unit\} & \\textbf\{Class\} & \\textbf\{Authority\} & \\textbf\{Extrapolation\} & \\textbf\{Use\}\\tabularnewline/,
  );
  assert.ok(compact.includes(
    "\\texttt{a} & 1.5 & none & \\texttt{source\\char95{}reported} & \\texttt{input} & \\texttt{forbidden} & \\texttt{direct}\\tabularnewline",
  ));
  assert.match(latex, /\\item \\texttt\{PARAM-A\} \(\\texttt\{a\}\): \\textbf\{location:\} main.tex line 6; \\textbf\{role:\} input; \\textbf\{provenance IDs:\} \\texttt\{PROV-1\}\./);
  assert.ok(latex.includes("\\item{}[\\texttt{constraint}, \\texttt{required}] a is positive. (main.tex line 9)"));
  assert.match(latex, /\\textbf\{Dimension\} & \\textbf\{Status\} & \\textbf\{Tag\}\\tabularnewline/);
  assert.ok(compact.includes("objectiveFunction & \\texttt{absent} & \\texttt{calibration-authority:x}\\tabularnewline"));
  assert.ok(latex.includes("No objective is displayed in the reviewed source."));
  assert.ok(latex.includes("\\item \\texttt{a} --- left side (extraSymbolField: kept)"));
  assert.ok(latex.includes("extraEquationField = kept"));
  assert.ok(latex.includes("extraParameterField = kept"));
  assert.ok(latex.includes("\\textbf{part:} \\texttt{main.tex}; \\textbf{offsets:} 10--13"));
  assert.ok(latex.includes("\\texttt{c} --- a quantity"));
  assert.match(latex, /\\subsection\*\{Downstream use rules\}[\s\S]*\\item Rule\./);
  assert.equal(latex, renderSourceFormulaLedgerJsonAsLatex(JSON.parse(JSON.stringify(artifact))));

  const collision = renderSourceFormulaLedgerJsonAsLatex({
    status: "complete",
    coverage: { reviewedChunkIds: ["c1", "c2"] },
    parametersAndQuantities: [{ id: "c1:P", symbol: "p" }, { id: "c2:P", symbol: "q" }, { id: "c2:Q", symbol: "r" }],
  });
  assert.ok(collision.includes("\\texttt{c1:P}") && collision.includes("\\texttt{c2:P}"), "ambiguous local parts keep the complete identifier");
  assert.match(collision.replace(/\\allowbreak\{\}/g, ""), /Identifier map[\s\S]*\\texttt\{Q\} & \\texttt\{c2:Q\}/);
});

test("the compile ladder falls back to the no-preview TeX variant when a whitelisted preview does not compile", async (t) => {
  if (!availableLatexEngines().length) {
    t.skip("A local xelatex or pdflatex binary is required for this ladder regression.");
    return;
  }
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ap-source-nopreview-ladder-"));
  const jsonPath = path.join(root, "source_formula_ledger.json");
  const texPath = path.join(root, "source_formula_ledger.tex");
  const pdfPath = path.join(root, "source_formula_ledger.pdf");
  const bindingPath = path.join(root, "presentation_binding.json");
  const noPreviewTexPath = sourceAuthorityNoPreviewTexPath(texPath);
  assert.equal(noPreviewTexPath, path.join(root, "source_formula_ledger.nopreview.tex"));
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    writeSourceAuthorityPresentationBundle(input: Record<string, unknown>): Promise<{ latex: string; pdfRenderer: string }>;
  };
  const artifactJson = {
    status: "complete",
    sourceRepresentations: ["main.tex"],
    coverage: { reviewedChunkIds: ["chunk_1"], reviewedMaterial: ["main.tex"], unresolvedMaterial: [] },
    equations: [{
      id: "chunk_1__display_0001",
      sourceChunkId: "chunk_1",
      displayIndexInChunk: 1,
      environmentKind: "equation",
      sourceLocation: "main.tex",
      // Operand completeness now rejects missing fraction arguments before
      // compilation. It is still not a complete TeX parser: duplicate scripts
      // remain an independent compiler failure for this legacy fallback test.
      sourceExactTex: "x_1_2",
      symbols: [],
      role: "allow-listed preview that the engine rejects",
      executableStatus: "executable",
      effectiveExecutableStatus: "executable",
      missingItems: [],
    }],
    parametersAndQuantities: [],
    statementsAndConstraints: [],
    calibrationAndInferenceProvenance: [],
    downstreamUseRules: [],
    nextStage: "literature_survey",
  };
  const bundleInput = {
    artifactKind: "source_formula_ledger",
    artifactTitle: "Source Formula Ledger",
    artifactJson,
    jsonPath,
    texPath,
    pdfPath,
    bindingPath,
    canonicalJsonPath: "output/source_formula_ledger.json",
    canonicalTexPath: "output/source_formula_ledger.tex",
    canonicalPdfPath: "output/source_formula_ledger.pdf",
    inputEvidenceSha256: "a".repeat(64),
    sourceDigestInputFingerprint: "b".repeat(64),
  };

  try {
    const result = await internal.writeSourceAuthorityPresentationBundle(bundleInput);
    assert.equal(result.pdfRenderer, "source_authority_nopreview_tex_compile_ladder-v1");
    const canonicalTex = await fs.promises.readFile(texPath, "utf8");
    const noPreviewTex = await fs.promises.readFile(noPreviewTexPath, "utf8");
    assert.match(canonicalTex, /AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/, "the canonical TeX keeps its preview");
    assert.doesNotMatch(noPreviewTex, /AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/);
    assert.match(noPreviewTex, /Display preview omitted/);
    assert.ok(noPreviewTex.includes("x\\char95{}1\\char95{}2"), "the literal transcription is unchanged");
    const pdf = await fs.promises.readFile(pdfPath);
    assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");

    const binding = JSON.parse(await fs.promises.readFile(bindingPath, "utf8")) as { pdf: Record<string, unknown> };
    const noPreviewSha = createHash("sha256").update(await fs.promises.readFile(noPreviewTexPath)).digest("hex");
    assert.equal(binding.pdf.renderer, "source_authority_nopreview_tex_compile_ladder-v1");
    assert.equal(binding.pdf.boundInput, "nopreview_tex");
    assert.equal(binding.pdf.boundInputSha256, noPreviewSha);
    assert.equal(binding.pdf.fallbackFrom, "source_authority_canonical_tex_compile_ladder-v1");
    assert.equal(binding.pdf.fallbackReasonCode, "latex_compile_failed");
    assert.equal(binding.pdf.fallbackRung, "formula_previews_off");
    assert.equal(binding.compiledTex.path, "output/source_formula_ledger.nopreview.tex");
    assert.equal(binding.compiledTex.sha256, noPreviewSha);
    assert.equal(binding.compiledTex.formulaPreviews, "off");
    assert.equal(binding.tex.path, "output/source_formula_ledger.tex", "the canonical TeX stays bound as the authored view");
    assert.notEqual(binding.tex.sha256, noPreviewSha);

    const validationInput = {
      bindingPath,
      artifactKind: "source_formula_ledger" as const,
      inputEvidenceSha256: "a".repeat(64),
      sourceDigestInputFingerprint: "b".repeat(64),
      canonicalJson: { actualPath: jsonPath, canonicalPath: "output/source_formula_ledger.json" },
      tex: { actualPath: texPath, canonicalPath: "output/source_formula_ledger.tex" },
      pdf: { actualPath: pdfPath, canonicalPath: "output/source_formula_ledger.pdf" },
      pdfRenderer: "source_authority_nopreview_tex_compile_ladder-v1" as const,
    };
    assert.deepEqual(
      await validateSourceAuthorityPresentationBinding({
        ...validationInput,
        compiledTex: { actualPath: noPreviewTexPath, canonicalPath: "output/source_formula_ledger.nopreview.tex" },
      }),
      [],
    );
    const withoutDescriptor = await validateSourceAuthorityPresentationBinding(validationInput);
    assert.ok(withoutDescriptor.some((issue) => issue.includes("no-preview")), "the compiled descriptor is required");
    await fs.promises.appendFile(noPreviewTexPath, "% tampered\n");
    const tampered = await validateSourceAuthorityPresentationBinding({
      ...validationInput,
      compiledTex: { actualPath: noPreviewTexPath, canonicalPath: "output/source_formula_ledger.nopreview.tex" },
    });
    assert.ok(tampered.some((issue) => issue.includes("compiledTex.sha256")), "no-preview byte tampering is detected");
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("alias fields that share a slot are all printed and an unprefixed identifier reserves its local text", () => {
  const latex = renderSourceFormulaLedgerJsonAsLatex({
    status: "complete",
    coverage: { reviewedChunkIds: ["c1"] },
    equations: [{
      id: "c1:display_0001",
      environmentKind: "equation",
      sourceExactTex: "a=b",
      symbols: [{ symbol: "a", sourceMeaning: "meaning-from-source", meaning: "meaning-alias-kept" }],
    }],
    inlineMathEntries: [{
      id: "c1:inline_0002",
      delimiterKind: "dollar",
      environmentKind: "environment-alias-kept",
      sourceExactTex: "c=d",
    }],
    parametersAndQuantities: [{ id: "P", symbol: "p" }, { id: "c1:P", symbol: "q" }, { id: "c1:R", symbol: "r" }],
    reportedTables: [{
      id: "c1:table_0001",
      title: "title-from-source",
      caption: "caption-alias-kept",
      columns: [{ id: "k", label: "Column K" }],
      headers: ["headers-alias-kept"],
      rows: [{ id: "c1:row_0001", cells: [{ columnId: "k", valueOrExpression: "1", extraCell: "extra-cell-kept" }] }],
    }],
    baselineReproducibility: {
      readiness: "ready",
      status: "status-alias-kept",
      reasons: ["reason-1"],
      limitations: ["limitation-alias-kept"],
    },
    reproducibilityReadiness: { readiness: "root-alias-kept" },
  });
  const compact = latex.replace(/\\allowbreak\{\}/g, "");
  for (const value of [
    "meaning-from-source", "meaning-alias-kept", "environment-alias-kept", "title-from-source", "caption-alias-kept",
    "Column K", "headers-alias-kept", "extra-cell-kept", "status-alias-kept", "limitation-alias-kept", "reason-1",
    "root-alias-kept",
  ]) {
    assert.ok(compact.includes(value), `${value} is printed`);
  }
  assert.ok(compact.includes("\\texttt{a} --- meaning-from-source (meaning: meaning-alias-kept)"));
  assert.ok(compact.includes("\\textbf{delimiter:} \\texttt{dollar}."));
  assert.ok(compact.includes("environmentKind = environment-alias-kept"));
  assert.ok(compact.includes("\\textbf{title/caption:} title-from-source."));
  assert.ok(compact.includes("\\texttt{k}=1 \\textbf{Additional fields:} extraCell = extra-cell-kept"));
  assert.match(compact, /\\section\*\{Additional accepted fields\}[\s\S]*\\subsection\*\{reproducibilityReadiness\}/);
  assert.ok(!compact.includes("\\subsection*{baselineReproducibility}"), "the rendered baseline alias is not duplicated");

  // "P" has no reviewed-chunk prefix, so "c1:P" must not be abbreviated to the same text.
  assert.ok(compact.includes("\\texttt{c1:P} (\\texttt{q})"), "a prefixed identifier colliding with a reserved one stays complete");
  assert.ok(compact.includes("\\texttt{P} (\\texttt{p})"), "the unprefixed identifier is printed complete");
  assert.ok(compact.includes("\\texttt{R} (\\texttt{r})"), "a non-colliding identifier is still abbreviated");
  assert.match(compact, /Identifier map[\s\S]*\\texttt\{R\} & \\texttt\{c1:R\}/);
  assert.doesNotMatch(compact, /\\texttt\{P\} & \\texttt\{c1:P\}/, "no abbreviation entry exists for the reserved local");
});

test("reader prose keeps non-ASCII whitespace as a code-point carrier and breaks long tokens at case boundaries", () => {
  const latex = renderSourceDigestJsonAsLatex({
    status: "complete",
    conciseSummary: "joined\u00A0by a no-break space and\u3000an ideographic space.",
    physicalSystem: "tag calibration-authority:objectiveFunction:initializationBoundsAndConvergence end",
    coverage: { reviewedChunkIds: ["c1"], reviewedMaterial: [], unresolvedMaterial: [] },
    nextStage: "literature_survey",
  });
  assert.ok(latex.includes("joined[U+00A0]by"), "U+00A0 is carried literally, not rewritten into a space");
  assert.ok(latex.includes("and[U+3000]an"), "U+3000 is carried literally");
  assert.ok(
    latex.includes("initialization\\allowbreak{}BoundsAndConvergence"),
    "a long camelCase token breaks at a case boundary instead of inside a word",
  );
  assert.ok(!latex.includes("Convergen\\allowbreak{}ce"), "no forced break remains inside the last word");
  assert.ok(latex.includes("objective\\allowbreak{}Function"));

  // Narrow table cells also permit case-boundary breaks, without changing visible text.
  const ledger = renderSourceFormulaLedgerJsonAsLatex({
    status: "complete",
    coverage: { reviewedChunkIds: ["c1"] },
    parametersAndQuantities: [{ id: "c1:P", symbol: "p", sourceProvenanceClass: "sourceReportedValue" }],
  });
  assert.ok(ledger.includes("\\texttt{source\\allowbreak{}Reported\\allowbreak{}Value}"));
  assert.ok(ledger.replace(/\\allowbreak\{\}/g, "").includes("\\texttt{sourceReportedValue}"));
});

test("table cells break camelCase authority keys without losing characters, executing keys or changing source mathematics", () => {
  const key = "parameterUncertaintyAndCovariance";
  const hostile = String.raw`parameterUncertainty\input{unsafe}_$`;
  const formula = String.raw`\mathrm{parameterUncertaintyAndCovariance}=x`;
  const artifact = {
    equations: [{ id: "synthetic-equation", environmentKind: "equation", sourceExactTex: formula, symbols: [] }],
    calibrationAndInferenceProvenance: [{ id: "synthetic-provenance", authorityDimensions: {
      [key]: { sourceStatus: "notRecorded", detail: "Synthetic layout fixture only.", sourceLocation: "Test table", unresolvedMaterialTag: `test:${key}` },
      [hostile]: { sourceStatus: "unknown", detail: "Literal hostile key, not executable TeX.", sourceLocation: "Test table", unresolvedMaterialTag: "test" },
    } }],
  };
  const before = JSON.stringify(artifact);
  const latex = renderSourceFormulaLedgerJsonAsLatex(artifact);
  const start = latex.indexOf("\\textbf{Authority dimensions:}\\par");
  const table = latex.slice(start, latex.indexOf("\\end{longtable}", start));
  const brokenKey = "parameter\\allowbreak{}Uncertainty\\allowbreak{}And\\allowbreak{}Covariance";
  assert.ok(table.includes(`${brokenKey} & \\texttt{not\\allowbreak{}Recorded}`));
  assert.ok(!table.includes("Covarianc\\allowbreak{}e"), "word boundaries replace the overwide 30-character prefix");
  assert.ok(table.replace(/\\allowbreak\{\}/g, "").includes(`${key} & \\texttt{notRecorded}`));
  assert.ok(!table.includes(String.raw`\input{unsafe}`));
  assert.ok(table.replace(/\\allowbreak\{\}/g, "").includes(String.raw`parameterUncertainty\char92{}input\char123{}unsafe\char125{}\char95{}\char36{}`));
  assert.ok(latex.includes(formula), "the complete source-exact math preview retains its original characters and no new case breaks");
  assert.ok(!latex.includes(String.raw`\mathrm{parameter\allowbreak{}Uncertainty`));
  assert.equal(JSON.stringify(artifact), before, "presentation never changes accepted authority JSON");
  assert.equal(renderSourceFormulaLedgerJsonAsLatex(artifact), latex, "layout remains deterministic");
});

test("prime-bearing EMD source equations retain display previews and exact transcriptions", () => {
  const bodies = [
    String.raw`\phi^{\prime \prime}+\phi^{\prime}\left(-\frac{3}{z}+\frac{g^{\prime}}{g}+3 A^{\prime}\right)=0`,
    String.raw`\begin{aligned} A_t^{\prime \prime}&=0\\ \phi^{\prime}(z)&=\sqrt{6\left(A^{\prime 2}-A^{\prime \prime}\right)}\end{aligned}`,
  ];
  const artifact = { equations: bodies.map((body, index) => ({
    id: `eq-${index}`, environmentKind: "equation", sourceExactTex: body, symbols: [],
  })) };
  const before = JSON.stringify(artifact);
  const latex = renderSourceFormulaLedgerJsonAsLatex(artifact);
  assert.equal((latex.match(/SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/g) ?? []).length, bodies.length);
  for (const body of bodies) assert.ok(latex.includes(body));
  assert.ok(latex.includes("\\char92{}prime"), "appendix retains literal source commands");
  assert.equal(JSON.stringify(artifact), before, "presentation does not mutate scientific JSON");
});

test("Digest explicit math uses the closed allow-list while surrounding prose and hostile TeX remain literal", () => {
  const artifact = {
    conciseSummary: String.raw`Review $G_5$ and \(\phi^{\prime}=0\); cost \$5. Reject $\input{secret}$ and unmatched $x.`,
    sourceClaims: [String.raw`The equation is $$s=\frac{1}{T^2}$$.`, String.raw`Domain \[z>0\].`],
    limitationsAndUnknowns: [String.raw`Unsupported $\unknown{x}$ stays literal.`],
  };
  const before = JSON.stringify(artifact);
  const latex = renderSourceDigestJsonAsLatex(artifact);
  assert.ok(latex.includes("\\APSourceFitMath{\\textstyle}{G_5}"));
  assert.ok(latex.includes("\\APSourceFitMath{\\textstyle}{\\phi^{\\prime}=0}"));
  assert.ok(latex.includes("\\APSourceFitMath{\\displaystyle}{s=\\frac{1}{T^2}}"));
  assert.ok(latex.includes("\\APSourceFitMath{\\displaystyle}{z>0}"));
  assert.ok(latex.includes("\\textbackslash{}\\$5"), "escaped dollar is not a math delimiter");
  assert.ok(latex.includes("\\textbackslash{}input"));
  assert.ok(!latex.includes("\\input{secret}"));
  assert.ok(!latex.includes("\\unknown{x}"));
  assert.ok(latex.includes("unmatched \\$x"));
  assert.equal(JSON.stringify(artifact), before);
});

test("Source no-preview fallback disables new Digest and mathematical-field previews", () => {
  const digest = { conciseSummary: String.raw`Relation $x=\frac{a}{b}$.` };
  const digestOff = renderSourceDigestJsonAsLatex(digest, { formulaPreviews: "off" });
  assert.ok(!digestOff.includes("\\APSourceFitMath{\\textstyle}{x="));
  assert.ok(digestOff.includes("\\$x=\\textbackslash{}frac"));
  const ledger = { parametersAndQuantities: [
    { symbol: "G_5", valueOrExpression: "T/T_c", unit: "GeV^{-2}" },
    { symbol: "a", valueOrExpression: "0.2219 GeV$^{2}$", unit: "GeV$^{2}$" },
  ] };
  const normal = renderSourceFormulaLedgerJsonAsLatex(ledger);
  const disabled = renderSourceFormulaLedgerJsonAsLatex(ledger, { formulaPreviews: "off" });
  assert.ok(normal.includes("\\APSourceFitMath{\\textstyle}{G_5}"));
  assert.ok(normal.includes("\\APSourceFitMath{\\textstyle}{T/T_c}"));
  assert.ok(normal.includes("\\APSourceFitMath{\\textstyle}{GeV^{-2}}"));
  assert.ok(normal.replace(/\\allowbreak\{\}/g, "").includes("0.2219 GeV\\APSourceFitMath{\\textstyle}{^{2}}"));
  assert.ok(!normal.includes("GeV\\hfil\\penalty500\\hfilneg\\APSourceFitMath{\\textstyle}{^{2}}"), "a superscript stays attached to its literal unit");
  assert.ok(!disabled.includes("\\APSourceFitMath{\\textstyle}{G_5}"));
  assert.ok(disabled.includes("G\\char95{}5"));
});

test("Ledger field preview never interprets prose, identifiers, or provider commands as mathematics", () => {
  const latex = renderSourceFormulaLedgerJsonAsLatex({
    equations: [{ id: "eq-1", environmentKind: "equation", sourceExactTex: "x=1", symbols: [
      { symbol: String.raw`\phi`, sourceMeaning: "source field" },
    ] }],
    parametersAndQuantities: [
      { id: "document_001:P", symbol: "source_fit_only", valueOrExpression: "not reported", unit: "dimensionless" },
      { id: "P2", symbol: String.raw`\input{bad}`, valueOrExpression: String.raw`source \phi`, unit: "source_only" },
    ],
  });
  assert.ok(latex.includes("\\APSourceFitMath{\\textstyle}{\\phi}"));
  assert.ok(!latex.includes("\\APSourceFitMath{\\textstyle}{source_fit_only}"));
  assert.ok(!latex.includes("\\APSourceFitMath{\\textstyle}{not reported}"));
  assert.ok(!latex.includes("\\input{bad}"));
  assert.ok(latex.includes("not reported"));
  assert.ok(latex.includes("dimensionless"));
  assert.ok(latex.includes("document\\char95{}001:P"));
});

test("Ledger automatic math-field previews keep ambiguous unbraced multi-token exponents literal", () => {
  const ambiguous = ["kg s^-2", "m^+10", "x^12", "q^1 2", "z^2.5"];
  const explicit = ["kg s^{-2}", "x^{12}", "q^2", String.raw`\alpha^{+10}`];
  const artifact = {
    parametersAndQuantities: [...ambiguous, ...explicit].map((value, index) => ({ id: `P${index}`, symbol: "p", unit: value, valueOrExpression: value })),
    equations: [{ id: "source-exact", environmentKind: "equation", sourceExactTex: "d^5x", symbols: [] }],
  };
  const before = JSON.stringify(artifact);
  const latex = renderSourceFormulaLedgerJsonAsLatex(artifact);
  for (const value of ambiguous) {
    assert.ok(!latex.includes(`\\APSourceFitMath{\\textstyle}{${value}}`), `${value} is not automatically promoted`);
    assert.ok(latex.replace(/\\allowbreak\{\}/g, "").includes(value.replace("^", "\\char94{}")), `${value} remains fully literal`);
  }
  for (const value of explicit) assert.ok(latex.includes(`\\APSourceFitMath{\\textstyle}{${value}}`), `${value} stays authored mathematics`);
  assert.ok(latex.includes("d^5x"));
  assert.ok(!latex.includes("d^{5x}"));
  assert.equal(JSON.stringify(artifact), before);
});

test("unmatched sizing delimiters reject only the malformed preview before compilation", () => {
  const latex = renderSourceFormulaLedgerJsonAsLatex({ equations: [
    { id: "valid", environmentKind: "equation", sourceExactTex: String.raw`x=\left(\frac{a}{b}\right)`, symbols: [] },
    { id: "missing-right", environmentKind: "equation", sourceExactTex: String.raw`x=\left(y`, symbols: [] },
    { id: "extra-right", environmentKind: "equation", sourceExactTex: String.raw`x=\right)y`, symbols: [] },
  ] });
  assert.equal((latex.match(/SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/g) ?? []).length, 1);
  assert.equal((latex.match(/Display preview omitted/g) ?? []).length, 2);
  assert.ok(latex.includes("\\char92{}left(y"));
  assert.ok(latex.includes("\\char92{}right)y"));
});

test("nested reported-table values and units render source mathematics without changing table authority", () => {
  const artifact = { reportedTables: [{
    id: "source-table", title: "Source parameters", sourceLocation: "Table I",
    columns: [
      { id: "parameter", label: "Parameter" },
      { id: "value", label: "Value", unit: "GeV$^{2}$" },
      { id: "coupling", label: "$G_5$" },
    ],
    rows: [{ id: "source-row", sourceLocation: "Table I row 1", cells: [
      { columnId: "parameter", valueOrExpression: "G_5" },
      { columnId: "value", valueOrExpression: "0.2219 GeV$^{2}$" },
      { columnId: "coupling", valueOrExpression: "not reported" },
    ] }],
  }] };
  const before = JSON.stringify(artifact);
  const normal = renderSourceFormulaLedgerJsonAsLatex(artifact);
  const disabled = renderSourceFormulaLedgerJsonAsLatex(artifact, { formulaPreviews: "off" });
  assert.ok(normal.includes("\\texttt{parameter}=\\hfil\\penalty500\\hfilneg\\APSourceFitMath{\\textstyle}{G_5}"));
  assert.ok(normal.includes("\\texttt{value}=0.2219 GeV\\APSourceFitMath{\\textstyle}{^{2}}"));
  assert.ok(normal.includes("Value [GeV\\APSourceFitMath{\\textstyle}{^{2}}]"));
  assert.ok(normal.includes("\\texttt{coupling}=not reported"));
  assert.ok(disabled.includes("G\\char95{}5"));
  assert.ok(disabled.includes("GeV\\char36{}\\char94{}\\char123{}2\\char125{}\\char36{}"));
  assert.ok(!disabled.includes("\\APSourceFitMath{\\textstyle}{G_5}"));
  assert.equal(JSON.stringify(artifact), before);
});

test("wide source equations, inline mathematics, and mathematical table cells compile without overfull math boxes", (t) => {
  const engines = availableLatexEngines();
  if (!engines.length) {
    t.skip("A local TeX engine is required for the width regression.");
    return;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-source-math-width-"));
  const longFormula = `x=${Array.from({ length: 90 }, (_, index) => `a_{${index}}`).join("+")}`;
  const mathOnlyDocument = (body: string): string => {
    const rendered = renderSourceDigestJsonAsLatex({});
    return `${rendered.slice(0, rendered.indexOf("\\begin{document}"))}\\begin{document}\n${body}\n\\end{document}\n`;
  };
  const ledger = renderSourceFormulaLedgerJsonAsLatex({ equations: [{
    id: "long", environmentKind: "equation", sourceExactTex: longFormula, symbols: [],
  }] });
  const preview = ledger.match(/% AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN[\s\S]*?% AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_END/)?.[0];
  assert.ok(preview);
  const digest = renderSourceDigestJsonAsLatex({ conciseSummary: `Before $${longFormula}$ after.` });
  const inline = digest.split("\n").find((line) => line.startsWith("Before "));
  assert.ok(inline);
  const cell = `\\begin{tabular}{p{0.18\\linewidth}}\\APSourceFitMath{\\textstyle}{${longFormula}}\\end{tabular}`;
  try {
    for (const body of [preview!, inline!, cell]) {
      for (const engine of engines) {
        compileWithEngines(root, mathOnlyDocument(body), [engine]);
        const log = fs.readFileSync(path.join(root, "artifact.log"), "utf8");
        assert.doesNotMatch(log, /Overfull \\hbox/, `${engine} must fit the current math width`);
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("fitting indivisible inline formulas can start a new line without changing math or cell measurements", (t) => {
  const formula = String.raw`\left(\frac{a_1+a_2+a_3+a_4+a_5+a_6+a_7+a_8}{b_1+b_2+b_3+b_4}\right)`;
  const artifact = { summary: `A short preceding note $${formula}$. The remaining prose follows.` };
  const before = JSON.stringify(artifact);
  const rendered = renderResearchArtifactJsonAsLatex(artifact, "Formula layout");
  assert.equal(JSON.stringify(artifact), before);
  assert.ok(rendered.includes(`\\APSourceFitMath{\\textstyle}{${formula}}.`), "the complete formula and closing punctuation stay intact");
  const paragraph = rendered.split("\n").find(line => line.startsWith("A short preceding note "))!;
  assert.ok(paragraph);
  const math = paragraph.slice(paragraph.indexOf("\\hfil"), paragraph.indexOf(". The remaining"));
  const engines = availableLatexEngines();
  if (!engines.length) { t.skip("A local TeX engine is required for the inline layout regression."); return; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-fitting-inline-math-"));
  try {
    // The formula fits at normal size but occupies about 91% of each available
    // line. This exercises the non-resizing branch that an overwide fixture misses.
    const fixture = [rendered.slice(0, rendered.indexOf("\\begin{document}")), "\\begin{document}",
      "\\newlength{\\APTestLineWidth}", `\\settowidth{\\APTestLineWidth}{$\\textstyle ${formula}$}`,
      "\\setlength{\\APTestLineWidth}{1.1\\APTestLineWidth}",
      "\\begin{minipage}{\\APTestLineWidth}", paragraph, "\\end{minipage}\\par",
      "\\begin{tabular}{p{\\APTestLineWidth}}", paragraph, "\\end{tabular}\\par",
      "\\begin{minipage}{\\APTestLineWidth}",
      `\\sbox{\\APSourceMathBox}{${math}}`,
      "\\ifdim\\wd\\APSourceMathBox>\\linewidth\\errmessage{Inline break glue inflated the measurement}\\fi",
      `\\APSourceParameterValue{1}{${math}}`, "\\end{minipage}", "\\end{document}"].join("\n");
    for (const engine of engines) {
      compileWithEngines(root, fixture, [engine]);
      assert.doesNotMatch(fs.readFileSync(path.join(root, "artifact.log"), "utf8"), /Overfull \\hbox|Missing character/, `${engine} must fit an indivisible inline expression`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("reader curly quotation marks use portable typography without activating quoted TeX", (t) => {
  const artifact = { summary: String.raw`Its “retained claims” and ‘supports’ labels preserve the author’s wording. “\input{NEVER_EXECUTE}” remains literal.` };
  const before = JSON.stringify(artifact);
  const rendered = renderResearchArtifactJsonAsLatex(artifact, "Quoted text");
  assert.equal(JSON.stringify(artifact), before);
  for (const quote of ["textquotedblleft", "textquotedblright", "textquoteleft", "textquoteright"]) assert.ok(rendered.includes(`\\${quote}{}`));
  assert.doesNotMatch(rendered, /\[U\+201[89CD]\]|\\input\{/);
  assert.match(rendered, /\\textbackslash\{\}input\\\{NEVER/);
  const engines = availableLatexEngines();
  if (!engines.length) { t.skip("A local TeX engine is required for the punctuation regression."); return; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-reader-quotation-marks-"));
  try {
    for (const engine of engines) {
      compileWithEngines(root, rendered, [engine]);
      assert.doesNotMatch(fs.readFileSync(path.join(root, "artifact.log"), "utf8"), /Missing character|Undefined control sequence/, `${engine} must render portable quotes`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("tagged equations and existing multiline environments retain their legal display contexts", (t) => {
  const equations = [
    { id: "tag", environmentKind: "equation", sourceExactTex: String.raw`x=y\tag{A}`, symbols: [] },
    { id: "tag-star", environmentKind: "equation", sourceExactTex: String.raw`u=v\tag*{B}`, symbols: [] },
    { id: "align", environmentKind: "align", sourceExactTex: String.raw`a&=b\\c&=d`, symbols: [] },
    { id: "eqnarray", environmentKind: "eqnarray", sourceExactTex: String.raw`a&=&b\\c&=&d`, symbols: [] },
    { id: "multline", environmentKind: "multline", sourceExactTex: String.raw`a+b+c\\=d+e`, symbols: [] },
  ];
  const latex = renderSourceFormulaLedgerJsonAsLatex({ equations });
  const regions = latex.match(/% AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN[\s\S]*?% AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_END/g) ?? [];
  assert.equal(regions.length, equations.length);
  assert.ok(regions.every((region) => !region.includes("APSourceFitMath")), "do not move a tag or top-level alignment into a math box");
  const engines = availableLatexEngines();
  if (!engines.length) {
    t.skip("A local TeX engine is required for the display-context compile check.");
    return;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-source-display-context-"));
  try {
    compileWithEngines(root, latex, engines);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("reader prose uses typographic dashes while identifiers and exact transcriptions remain literal", () => {
  const digest = renderSourceDigestJsonAsLatex({ conciseSummary: "lines 78–83 — source review", nextStage: "stage–id" });
  assert.ok(digest.includes("lines 78--83 --- source review"));
  assert.ok(digest.includes("stage[U+2013]id"), "code and identifier values retain their literal carrier");
  assert.ok(escapeSourceAuthorityLatexText("a–b").includes("[U+2013]"));
  const artifact = { equations: [{ id: "eq–1", environmentKind: "equation", sourceExactTex: "x=1\\text{a–b}",
    sourceLocation: "main.tex lines 78–83 — source", symbols: [] }] };
  const before = JSON.stringify(artifact);
  const ledger = renderSourceFormulaLedgerJsonAsLatex(artifact);
  assert.ok(ledger.includes("main.tex lines 78--83 --- source"));
  assert.ok(ledger.includes("eq[U+2013]1"));
  const appendix = ledger.slice(ledger.indexOf("Appendix: Source-exact TeX transcriptions"));
  assert.ok(appendix.includes("a[U+2013]b"));
  assert.equal(JSON.stringify(artifact), before);
});

test("v7 rendering still validates historical v2, v3, v4, v5 and v6 canonical and no-preview presentation bindings", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ap-source-v2-compatible-"));
  const files = {
    json: path.join(root, "source.json"), tex: path.join(root, "source.tex"),
    pdf: path.join(root, "source.pdf"), compiled: path.join(root, "source.nopreview.tex"),
    binding: path.join(root, "binding.json"),
  };
  try {
    await Promise.all([
      fs.promises.writeFile(files.json, "{}\n"), fs.promises.writeFile(files.tex, "tex\n"),
      fs.promises.writeFile(files.compiled, "no-preview tex\n"), fs.promises.writeFile(files.pdf, "%PDF-1.4\n"),
    ]);
    const common = {
      bindingPath: files.binding, artifactKind: "source_digest" as const,
      inputEvidenceSha256: "a".repeat(64), sourceDigestInputFingerprint: "b".repeat(64),
      canonicalJson: { actualPath: files.json, canonicalPath: "output/source.json" },
      tex: { actualPath: files.tex, canonicalPath: "output/source.tex" },
      pdf: { actualPath: files.pdf, canonicalPath: "output/source.pdf" },
    };
    const inputs = [
      { ...common, pdfRenderer: "source_authority_canonical_tex_compile_ladder-v1" as const },
      { ...common, pdfRenderer: "source_authority_nopreview_tex_compile_ladder-v1" as const,
        compiledTex: { actualPath: files.compiled, canonicalPath: "output/source.nopreview.tex" } },
    ];
    for (const input of inputs) for (const version of ["local_deterministic_json_to_tex-v2", "local_deterministic_json_to_tex-v3", "local_deterministic_json_to_tex-v4", "local_deterministic_json_to_tex-v5", "local_deterministic_json_to_tex-v6"]) {
      const binding = await writeSourceAuthorityPresentationBinding(input);
      (binding.tex as Record<string, unknown>).renderer = version;
      if (binding.compiledTex) (binding.compiledTex as Record<string, unknown>).renderer = version;
      await fs.promises.writeFile(files.binding, `${JSON.stringify(binding)}\n`);
      assert.deepEqual(await validateSourceAuthorityPresentationBinding(input), []);
      (binding.tex as Record<string, unknown>).renderer = "local_deterministic_json_to_tex-v999";
      await fs.promises.writeFile(files.binding, `${JSON.stringify(binding)}\n`);
      assert.ok((await validateSourceAuthorityPresentationBinding(input)).some((issue) => issue.includes("tex.renderer")));
    }
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("Digest identifier and citation paragraphs avoid stretched justified spaces without changing values", () => {
  const citations = "The caption names Borsanyi:2025dyp (arXiv:2502.10267), Clarke:2024ugt and Ecker:2025vnb.";
  const artifact = {
    conciseSummary: "Ordinary prose remains ordinarily typeset.",
    dataAndValidationAnchors: [citations],
    coverage: { reviewedChunkIds: ["document_001_source_chunk_0001", "document_002_source_chunk_0004"] },
  };
  const before = JSON.stringify(artifact);
  const latex = renderSourceDigestJsonAsLatex(artifact);
  assert.match(latex, /\\begin\{itemize\}\n[^\n]+\n\\raggedright\n\\item The caption/);
  assert(latex.includes(citations));
  assert.match(latex, /\\begingroup\\raggedright\n\\textbf\{Reviewed chunk IDs:\}/);
  assert(latex.replace(/\\allowbreak\{\}/g, "").includes("document\\_001\\_source\\_chunk\\_0001"));
  assert.equal(JSON.stringify(artifact), before);
});

test("recursive receipt Item and field headings stay on the page containing their first value", (t) => {
  const engines = availableLatexEngines();
  if (!engines.length) { t.skip("A local TeX engine is required for the receipt pagination regression."); return; }
  const artifact = { sourceReceipt: { chunks: Array.from({ length: 12 }, (_, index) => ({
    [`field-${index}`]: `value-${index}`,
  })) } };
  const before = JSON.stringify(artifact);
  const rendered = renderSourceDigestJsonAsLatex(artifact);
  // Test-only labels record the actual shipped page, including the former
  // page-foot Item 10 failure. The accepted fixture never contains TeX labels.
  const latex = rendered.replace("margin=2.2cm", "margin=2.2cm,textheight=75mm")
    .replace(/\\textbf\{Item (\d+)\}/g, "$&\\label{item-$1}")
    .replace(/\\textbf\{field-(\d+)\}/g, "$&\\label{field-$1}")
    .replace(/\\noindent value-(\d+)\\par/g, "\\noindent value-$1\\label{value-$1}\\par");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-source-heading-pages-"));
  try {
    for (const engine of engines) {
      compileWithEngines(root, latex, [engine]);
      const aux = fs.readFileSync(path.join(root, "artifact.aux"), "utf8");
      const pages = new Map(Array.from(aux.matchAll(/\\newlabel\{([^}]+)\}\{\{[^}]*\}\{(\d+)\}/g), match => [match[1], match[2]]));
      assert.equal(pages.size, 36, "every receipt heading and value is represented");
      assert(new Set(pages.values()).size > 1, "the regression exercises real page breaks");
      for (let index = 0; index < 12; index++) {
        assert.equal(pages.get(`item-${index + 1}`), pages.get(`value-${index}`), `${engine}: Item ${index + 1} follows its value onto the same page`);
        assert.equal(pages.get(`field-${index}`), pages.get(`value-${index}`), `${engine}: field ${index} stays with its value`);
      }
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  assert.equal(JSON.stringify(artifact), before);
});

test("closing punctuation stays attached to explicit inline mathematics", () => {
  const latex = renderSourceDigestJsonAsLatex({ conciseSummary:
    String.raw`Before $x$, after \(y\). Group $z$); next $w$: why $p$? Continue $q$ followed by text.` });
  for (const [body, punctuation] of [["x", ","], ["y", "."], ["z", ")"], ["w", ":"], ["p", "?"]]) {
    assert.ok(latex.includes(`\\APSourceFitMath{\\textstyle}{${body}}${punctuation}`));
    assert.ok(!latex.includes(`\\APSourceFitMath{\\textstyle}{${body}}\\allowbreak{}${punctuation}`));
  }
  assert.ok(latex.includes("\\APSourceFitMath{\\textstyle}{q}\\allowbreak{} followed"));
});

test("standard AMS lesssim and gtrsim relations remain source-exact and previewable", () => {
  const bodies = [String.raw`T \gtrsim 2T_c`, String.raw`a \lesssim b`];
  const latex = renderSourceFormulaLedgerJsonAsLatex({ inlineMathEntries: bodies.map((sourceExactTex, index) => ({
    id: `inline_${index}`, sourceExactTex, delimiterKind: "inline-dollar", symbols: [],
  })) });
  assert.equal((latex.match(/SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/g) ?? []).length, 2);
  for (const body of bodies) assert.ok(latex.includes(body));
  assert.ok(latex.includes("\\char92{}gtrsim"));
  assert.ok(latex.includes("\\char92{}lesssim"));
});

test("long parameter values move to indexed full-width details without dropping source content", (t) => {
  const longMath = String.raw`\approx 0.15\text{ at }T=150\text{ MeV},\ \mu_B=0`;
  const longMixed = "The source reports $C_s^2=0.30$ at $T=400$ MeV, with the quoted calibration scope retained.";
  const artifact = { parametersAndQuantities: [
    { id: "short", symbol: "L", valueOrExpression: "1", unit: "none" },
    { id: "sound_speed_150", symbol: "C_s^2", valueOrExpression: longMath, unit: "not stated" },
    { id: "sound_speed_400", symbol: "C_s^2", valueOrExpression: longMixed, unit: "not stated" },
  ] };
  const before = JSON.stringify(artifact);
  const latex = renderSourceFormulaLedgerJsonAsLatex(artifact);
  const tableStart = latex.indexOf("\\section*{Parameters and quantities}");
  const detailsStart = latex.indexOf("\\textbf{Parameter details:}", tableStart);
  const table = latex.slice(tableStart, detailsStart);
  const details = latex.slice(detailsStart, latex.indexOf("\\section*{Statements and constraints}", detailsStart));
  assert.ok(table.includes("\\textit{See detail 2}"));
  assert.ok(table.includes("\\textit{See detail 3}"));
  assert.ok(!table.includes(longMath));
  assert.ok(!table.includes("The source reports"));
  assert.ok(details.includes("\\textbf{Detail 2:} \\texttt{sound\\char95{}speed\\char95{}150}"));
  assert.ok(details.includes("\\textbf{Detail 3:} \\texttt{sound\\char95{}speed\\char95{}400}"));
  assert.ok(details.includes(`\\APSourceFitMath{\\textstyle}{${longMath}}`));
  assert.ok(details.includes("The source reports \\hfil\\penalty500\\hfilneg\\APSourceFitMath{\\textstyle}{C_s^2=0.30}"));
  assert.ok(details.includes("with the quoted calibration scope retained."));
  const disabled = renderSourceFormulaLedgerJsonAsLatex(artifact, { formulaPreviews: "off" });
  assert.ok(disabled.includes("\\textbf{Detail 2:}"));
  assert.ok(disabled.includes("\\char92{}approx"));
  assert.equal(JSON.stringify(artifact), before);
  const engines = availableLatexEngines();
  if (!engines.length) {
    t.skip("A local TeX engine is required for the full-width parameter compile regression.");
    return;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-source-readable-parameter-"));
  try {
    compileWithEngines(root, latex, engines);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("narrow parameter symbols break long literal segments and only absent units say not recorded", (t) => {
  const symbols = ["T_transition_at_mu_1", "WWWWWWWWWWWWWWWWWW", String.raw`transition\input{unsafe}`];
  const units = [undefined, null, "", "none", "not stated", "dimensionless", "MeV"];
  const artifact = { parametersAndQuantities: units.map((unit, index) => ({
    id: `P${index}`, symbol: symbols[index] ?? `p${index}`, valueOrExpression: "1", unit,
    sourceProvenanceClass: "source", sourceAuthorityRole: "input", extrapolationUse: "no", computationalUse: "yes",
  })) };
  const before = JSON.stringify(artifact);
  const latex = renderSourceFormulaLedgerJsonAsLatex(artifact);
  const table = latex.slice(latex.indexOf("\\section*{Parameters and quantities}"), latex.indexOf("\\subsection*{\\normalsize\\textbf{Parameter details:}"));
  assert.ok(table.includes("transiti\\allowbreak{}on\\char95{}"), "the separator-free transition segment can break inside the narrow symbol column");
  assert.ok(table.includes("WWWWWWWW\\allowbreak{}WWWWWWWW\\allowbreak{}WW"));
  const compact = table.replace(/\\allowbreak\{\}/g, "");
  assert.ok(compact.includes("\\texttt{T\\char95{}transition\\char95{}at\\char95{}mu\\char95{}1} & 1 & not recorded &"));
  assert.ok(compact.includes("\\texttt{WWWWWWWWWWWWWWWWWW} & 1 & null &"), "explicit null remains distinguishable from an absent unit");
  assert.ok(compact.includes(" & 1 & \\textit{[empty string]} &"), "an explicitly empty source value stays explicit");
  for (const unit of ["none", "not stated", "dimensionless", "MeV"]) assert.ok(compact.includes(` & 1 & ${unit} &`));
  assert.equal((compact.match(/ & not recorded &/g) ?? []).length, 1);
  assert.ok(compact.includes("transition\\char92{}input\\char123{}unsafe\\char125{}"));
  assert.ok(!table.includes(String.raw`\input{unsafe}`));
  assert.ok(!table.includes("\\APSourceFitMath{\\textstyle}{T_transition_at_mu_1}"));
  assert.equal(JSON.stringify(artifact), before);
  assert.equal(renderSourceFormulaLedgerJsonAsLatex(artifact), latex);
  const engines = availableLatexEngines();
  if (!engines.length) { t.skip("A local TeX engine is required for the narrow parameter column regression."); return; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-source-narrow-symbol-"));
  try {
    const document = `${latex.slice(0, latex.indexOf("\\begin{document}"))}\\begin{document}\n${table}\n\\end{document}\n`;
    for (const engine of engines) {
      compileWithEngines(root, document, [engine]);
      assert.doesNotMatch(fs.readFileSync(path.join(root, "artifact.log"), "utf8"), /Overfull \\hbox/, `${engine}: narrow symbols must not overflow`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("short but wide parameter mathematics use measured detail references instead of tiny table scaling", (t) => {
  const expressions = ["x^2", String.raw`d\ln(1+az^2)+d\ln(1+bz^4)`, String.raw`\mathrm{WWWWWWWWWW}`, "$$x=1$$"];
  assert.ok(expressions.every(value => value.length < 32), "raw length alone cannot find this layout failure");
  const artifact = { parametersAndQuantities: expressions.map((valueOrExpression, index) => ({
    id: `P${index + 1}`, symbol: "p", valueOrExpression, unit: "none",
    sourceLocation: "Test fixture", role: "input", provenanceIds: [],
    sourceProvenanceClass: "source", sourceAuthorityRole: "input", extrapolationUse: "no", computationalUse: "yes",
  })) };
  const before = JSON.stringify(artifact);
  const latex = renderSourceFormulaLedgerJsonAsLatex(artifact);
  const start = latex.indexOf("\\section*{Parameters and quantities}");
  const detailsStart = latex.indexOf("\\textbf{Parameter details:}", start);
  const table = latex.slice(start, detailsStart);
  const details = latex.slice(detailsStart, latex.indexOf("\\section*{Statements and constraints}", detailsStart));
  for (let index = 0; index < 3; index++) {
    assert.ok(table.includes(`\\APSourceParameterValue{${index + 1}}{`));
    assert.ok(details.includes(`\\textbf{Detail ${index + 1}:}`));
    assert.ok(details.includes(`\\APSourceFitMath{\\textstyle}{${expressions[index]}}`));
  }
  assert.ok(table.includes("\\textit{See detail 4}"), "explicit display paragraphs bypass the inline measurement box");
  assert.ok(!table.includes("\\APSourceParameterValue{4}"));
  assert.ok(details.includes("\\APSourceFitMath{\\displaystyle}{x=1}"));
  const disabled = renderSourceFormulaLedgerJsonAsLatex(artifact, { formulaPreviews: "off" });
  assert.ok(!disabled.includes("\\APSourceParameterValue{1}"), "literal fallback never executes mathematical input");
  assert.ok(disabled.replace(/\\allowbreak\{\}/g, "").includes("d\\char92{}ln(1+az\\char94{}2)+d\\char92{}ln(1+bz\\char94{}4)"));
  assert.equal(JSON.stringify(artifact), before);
  const engines = availableLatexEngines();
  if (!engines.length) { t.skip("A local TeX engine is required for measured parameter mathematics."); return; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-source-measured-parameter-"));
  try {
    // Test-only diagnostics observe the actual engine/font measurement, not
    // the JavaScript string length or a guessed mathematical token width.
    const instrumented = latex.replace(
      "\\textit{See detail #1}\\else\\usebox{\\APSourceMathBox}",
      "\\typeout{AP-PARAMETER-DETAIL-#1}\\textit{See detail #1}\\else\\typeout{AP-PARAMETER-INLINE-#1}\\usebox{\\APSourceMathBox}",
    );
    assert.notEqual(instrumented, latex);
    for (const engine of engines) {
      compileWithEngines(root, instrumented, [engine]);
      const log = fs.readFileSync(path.join(root, "artifact.log"), "utf8");
      assert.match(log, /AP-PARAMETER-INLINE-1/);
      assert.match(log, /AP-PARAMETER-DETAIL-2/);
      assert.match(log, /AP-PARAMETER-DETAIL-3/);
      assert.doesNotMatch(log, /Overfull \\hbox/, `${engine}: the value and its full-width detail must fit`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("Parameter details heading follows its first item across an actual page boundary", (t) => {
  const engines = availableLatexEngines();
  if (!engines.length) { t.skip("A local TeX engine is required for parameter-detail pagination."); return; }
  const artifact = { parametersAndQuantities: [
    { id: "first-parameter", symbol: "p", valueOrExpression: "x^2", unit: "none", sourceLocation: "Fixture", role: "input", provenanceIds: [] },
  ] };
  const before = JSON.stringify(artifact);
  const rendered = renderSourceFormulaLedgerJsonAsLatex(artifact);
  const detailsStart = rendered.indexOf("\\subsection*{\\normalsize\\textbf{Parameter details:}}");
  const details = rendered.slice(detailsStart, rendered.indexOf("\\section*{Statements and constraints}", detailsStart))
    .replace("\\textbf{Parameter details:}", "\\textbf{Parameter details:}\\label{parameter-heading}")
    .replace("\\textbf{Detail 1:}", "\\textbf{Detail 1:}\\label{parameter-first-item}")
    .replace("\\APSourceFitMath{\\textstyle}{x^2}", "\\label{parameter-first-value}\\APSourceFitMath{\\textstyle}{x^2}");
  assert.ok(detailsStart >= 0);
  const preamble = rendered.slice(0, rendered.indexOf("\\begin{document}")).replace("margin=2.2cm", "margin=2.2cm,textheight=75mm");
  // Leave enough space for an unprotected heading, but not its first item.
  const latex = `${preamble}\\begin{document}\n\\noindent Pagination fixture.\\par\n\\vspace*{\\dimexpr\\textheight-32pt\\relax}\n${details}\n\\end{document}\n`;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-source-parameter-heading-"));
  try {
    for (const engine of engines) {
      compileWithEngines(root, latex, [engine]);
      const aux = fs.readFileSync(path.join(root, "artifact.aux"), "utf8");
      const pages = new Map(Array.from(aux.matchAll(/\\newlabel\{([^}]+)\}\{\{[^}]*\}\{(\d+)\}/g), match => [match[1], match[2]]));
      assert.equal(pages.size, 3);
      assert.ok(Number(pages.get("parameter-heading")) > 1, "the heading really crosses the page boundary");
      assert.equal(pages.get("parameter-heading"), pages.get("parameter-first-item"), `${engine}: the heading is not orphaned`);
      assert.equal(pages.get("parameter-heading"), pages.get("parameter-first-value"), `${engine}: the first full-width value remains with the short detail`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  assert.equal(JSON.stringify(artifact), before);
});

test("stale no-preview TeX siblings are pruned only when the accepted binding does not reference them", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ap-source-nopreview-prune-"));
  try {
    const canonicalOnly = path.join(root, "canonical-only");
    await fs.promises.mkdir(canonicalOnly);
    await fs.promises.writeFile(path.join(canonicalOnly, "source_digest.nopreview.tex"), "stale\n");
    await fs.promises.writeFile(
      path.join(canonicalOnly, "presentation_binding.json"),
      JSON.stringify({ pdf: { boundInput: "tex", renderer: "source_authority_canonical_tex_compile_ladder-v1" } }),
    );
    const removed = await pruneStaleSourceAuthorityNoPreviewTex(canonicalOnly);
    assert.deepEqual(removed, [path.join(canonicalOnly, "source_digest.nopreview.tex")]);
    assert.ok(!fs.existsSync(path.join(canonicalOnly, "source_digest.nopreview.tex")));

    const referenced = path.join(root, "referenced");
    await fs.promises.mkdir(referenced);
    await fs.promises.writeFile(path.join(referenced, "source_formula_ledger.nopreview.tex"), "compiled\n");
    await fs.promises.writeFile(path.join(referenced, "other.nopreview.tex"), "stale\n");
    await fs.promises.writeFile(
      path.join(referenced, "presentation_binding.json"),
      JSON.stringify({
        pdf: { boundInput: "nopreview_tex", renderer: "source_authority_nopreview_tex_compile_ladder-v1" },
        compiledTex: { path: "output/source-formula-ledger/source_formula_ledger.nopreview.tex" },
      }),
    );
    assert.deepEqual(
      await pruneStaleSourceAuthorityNoPreviewTex(referenced),
      [path.join(referenced, "other.nopreview.tex")],
    );
    assert.equal(
      await fs.promises.readFile(path.join(referenced, "source_formula_ledger.nopreview.tex"), "utf8"),
      "compiled\n",
    );

    const unbound = path.join(root, "unbound");
    await fs.promises.mkdir(unbound);
    await fs.promises.writeFile(path.join(unbound, "source_digest.nopreview.tex"), "kept\n");
    assert.deepEqual(await pruneStaleSourceAuthorityNoPreviewTex(unbound), [], "a directory without a binding is left untouched");
    assert.ok(fs.existsSync(path.join(unbound, "source_digest.nopreview.tex")));
    assert.deepEqual(await pruneStaleSourceAuthorityNoPreviewTex(path.join(root, "missing")), []);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

const limitedReportSectionKeys = ["originalRequest", "actualTarget", "completedWork", "unexecutedWork", "evidenceAssessment", "failuresAndUncertainty", "nextSteps"] as const;
function limitedReportFixture() {
  // Synthetic accepted-content projection fixture; no scientific pass is claimed.
  const sections: Record<string, string> = {
    nextSteps: "NEXT-STEPS-MARKER: inspect preserved evidence.",
    evidenceAssessment: "EVIDENCE-MARKER: a conditional result only.",
    actualTarget: "TARGET-MARKER: the fixed supplied target.",
    unexecutedWork: "UNEXECUTED-MARKER: no unrecorded program.",
    completedWork: "COMPLETED-MARKER: bounded work.",
    originalRequest: "REQUEST-MARKER: complete this run honestly.",
    failuresAndUncertainty: "UNCERTAINTY-MARKER: limits remain.",
  };
  return { schemaVersion: "v4-limited-final-report-v1", outcome: "evidence_insufficient", sections,
    evidenceIds: ["fixture:source", "fixture:review"], unresolvedIssues: ["BOUND-ISSUE-MARKER: unresolved comparison."],
    nextActions: ["EXTRA-ACTION-MARKER: obtain a missing text only if authorized."], publicationReady: false,
    report: "", deliveryMode: "api_authored_limited", scientificAcceptance: false };
}
function materializeLimitedReportFixture(value: ReturnType<typeof limitedReportFixture>) {
  value.report = ["FINAL REPORT — API-AUTHORED LIMITED DELIVERY", "Not a candidate-paper acceptance or independent review.",
    ...limitedReportSectionKeys.map(key => `${key}\n${value.sections[key]}`), "Bound unresolved issues", ...value.unresolvedIssues].join("\n\n");
  return value;
}
const withoutPresentationBreaks = (text: string) => text.replaceAll("\\allowbreak{}", "");
const countLiteral = (text: string, marker: string) => text.split(marker).length - 1;

test("limited final report reader view orders seven friendly sections and prints exact derived report content once", () => {
  const artifact = materializeLimitedReportFixture(limitedReportFixture()), before = JSON.stringify(artifact);
  const latex = renderResearchArtifactJsonAsLatex(artifact, "Final Report"), body = withoutPresentationBreaks(latex);
  const headings = ["Original request", "Actual research target", "Completed work", "Work not executed", "Evidence assessment", "Failures and uncertainty", "Next steps"];
  let previous = -1;
  for (const heading of headings) {
    const position = body.indexOf(`\\section*{${heading}}`);
    assert.ok(position > previous, `${heading} follows semantic order, not insertion or alphabetical order`); previous = position;
  }
  for (const marker of ["REQUEST-MARKER", "TARGET-MARKER", "COMPLETED-MARKER", "UNEXECUTED-MARKER", "EVIDENCE-MARKER", "UNCERTAINTY-MARKER", "NEXT-STEPS-MARKER", "BOUND-ISSUE-MARKER", "EXTRA-ACTION-MARKER"])
    assert.equal(countLiteral(body, marker), 1, `${marker} is displayed exactly once`);
  assert.ok(body.includes("\\section*{Audit appendix}"));
  assert.ok(body.includes("\\subsection*{Evidence artifact identifiers}"));
  for (const id of artifact.evidenceIds) assert.ok(body.includes(id));
  assert.ok(!body.includes("\\section*{report}")); assert.ok(!body.includes("\\section*{sections}"));
  assert.equal(JSON.stringify(artifact), before, "the authority and report bytes are untouched");
  assert.equal(renderResearchArtifactJsonAsLatex(artifact, "Final Report"), latex);
});

test("limited final report deduplication uses whole exact paragraphs and preserves additional issues and actions", () => {
  const artifact = limitedReportFixture();
  artifact.sections.failuresAndUncertainty = "An exact repeated issue.\n\nA separate uncertainty.";
  artifact.sections.nextSteps = "An exact repeated action.\n\nAn additional paragraph.";
  artifact.unresolvedIssues = ["An exact repeated issue.", "A NEW-ISSUE-MARKER outside the sections.", "An exact repeated issue. With a new qualifier."];
  artifact.nextActions = ["An exact repeated action.", "A NEW-ACTION-MARKER outside nextSteps.", "An exact repeated action. With a new qualifier.", "An exact repeated action. "];
  materializeLimitedReportFixture(artifact);
  const before = JSON.stringify(artifact), body = withoutPresentationBreaks(renderResearchArtifactJsonAsLatex(artifact, "Final Report"));
  assert.ok(body.includes("Printed verbatim in the section: Failures and uncertainty."));
  assert.ok(body.includes("Printed verbatim in the section: Next steps."));
  for (const marker of ["NEW-ISSUE-MARKER", "NEW-ACTION-MARKER"]) assert.equal(countLiteral(body, marker), 1);
  for (const value of [artifact.unresolvedIssues[2], artifact.nextActions[2]]) assert.ok(body.includes(value), "a substring match is not a duplicate");
  assert.ok(body.includes("An exact repeated action. "), "trailing whitespace is not normalized away before matching");
  assert.equal(countLiteral(body, "Printed verbatim in the section:"), 2);
  assert.equal(JSON.stringify(artifact), before);
});

test("limited final report rendering uses the existing math allowlist and inert fallback, including audit lists", () => {
  const artifact = limitedReportFixture();
  artifact.sections.completedWork = String.raw`Safe \(x=\frac{1}{2}\). Unsafe \(\input{secret}\); literal \write18{never}.`;
  artifact.unresolvedIssues = [String.raw`Unknown \(\unregistered{q}\) remains text.`];
  artifact.nextActions = [String.raw`Do not execute \end{document}\input{other}.`];
  materializeLimitedReportFixture(artifact);
  const before = JSON.stringify(artifact), latex = renderResearchArtifactJsonAsLatex(artifact, "Final Report");
  assert.ok(latex.includes(String.raw`\APSourceFitMath{\textstyle}{x=\frac{1}{2}}`));
  for (const executable of [String.raw`\input{`, String.raw`\write18{`, String.raw`\unregistered{`]) assert.ok(!latex.includes(executable));
  assert.equal(latex.match(/\\end\{document\}/g)?.length, 1);
  assert.ok(latex.includes("unregistered")); assert.ok(latex.includes("secret"));
  const disabled = renderResearchArtifactJsonAsLatex(artifact, "Final Report", { formulaPreviews: "off" });
  assert.ok(!disabled.includes(String.raw`\APSourceFitMath{\textstyle}{x=\frac{1}{2}}`));
  assert.equal(JSON.stringify(artifact), before);
});

test("limited final report mismatches conservatively retain every generic field, including noncanonical report additions", () => {
  const faults: Array<[string, (value: Record<string, unknown>) => void]> = [
    ["future schema", value => { value.schemaVersion = "v4-limited-final-report-v2"; }],
    ["extra root field", value => { value.extraAuthorNote = "UNKNOWN-FIELD-MARKER"; }],
    ["additional report prose", value => { value.report += "\nDO-NOT-LOSE-REPORT-ADDITION"; }],
    ["missing report", value => { delete value.report; }],
    ["missing section", value => { delete (value.sections as Record<string, unknown>).actualTarget; }],
    ["additional section", value => { (value.sections as Record<string, unknown>).extra = "UNKNOWN-SECTION-MARKER"; }],
    ["non-string section", value => { (value.sections as Record<string, unknown>).actualTarget = { text: "NESTED-TARGET-MARKER" }; }],
    ["invalid array", value => { value.nextActions = { extra: "NESTED-ACTION-MARKER" }; }],
    ["invalid array member", value => { value.unresolvedIssues = ["BOUND-ISSUE-MARKER", null]; }],
    ["candidate outcome", value => { value.outcome = "manuscript_candidate"; }],
    ["non-string outcome", value => { value.outcome = { toString: "OUTCOME-OBJECT-MARKER" }; }],
    ["local factual mode", value => { value.deliveryMode = "local_factual_fallback"; }],
    ["publication claim", value => { value.publicationReady = true; }],
    ["acceptance claim", value => { value.scientificAcceptance = true; }],
  ];
  for (const [name, change] of faults) {
    const artifact: Record<string, unknown> = materializeLimitedReportFixture(limitedReportFixture()); change(artifact);
    const before = JSON.stringify(artifact), body = withoutPresentationBreaks(renderResearchArtifactJsonAsLatex(artifact, "Final Report"));
    assert.ok(body.includes("\\section*{sections}"), `${name}: generic sections remain`);
    assert.ok(!body.includes("\\section*{Audit appendix}"), `${name}: no speculative semantic projection`);
    assert.ok(body.includes("COMPLETED-MARKER"), `${name}: unchanged complete content remains`);
    for (const marker of ["UNKNOWN-FIELD-MARKER", "DO-NOT-LOSE-REPORT-ADDITION", "UNKNOWN-SECTION-MARKER", "NESTED-TARGET-MARKER", "NESTED-ACTION-MARKER", "OUTCOME-OBJECT-MARKER"])
      if (before.includes(marker)) assert.ok(body.includes(marker), `${name}: ${marker} is not dropped`);
    assert.equal(JSON.stringify(artifact), before, name);
  }
});

test("limited final report with empty next actions stays explicit and ordinary reports retain generic rendering", () => {
  const artifact = limitedReportFixture(); artifact.nextActions = []; materializeLimitedReportFixture(artifact);
  const body = renderResearchArtifactJsonAsLatex(artifact, "Final Report");
  assert.ok(body.includes("\\subsection*{Recorded next actions}")); assert.ok(body.includes("[empty accepted array]"));
  const ordinary = { report: "ORDINARY-REPORT-MARKER", sections: ["ORDINARY-SECTION-MARKER"], outcome: "evidence_insufficient" };
  const generic = renderResearchArtifactJsonAsLatex(ordinary, "Final Report");
  assert.ok(generic.includes("\\section*{report}")); assert.ok(generic.includes("\\section*{sections}"));
  assert.ok(!generic.includes("\\section*{Audit appendix}"));
});
