import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSourceFormulaLedgerInlineMathCandidateTemplate,
  extractSourceFormulaLedgerDisplayEnvironments,
  extractSourceFormulaLedgerInlineMathCandidates,
  groupSourceFormulaLedgerInlineMathCandidatesForPrompt,
  materializeSourceFormulaLedgerArtifactJson,
  projectSourceFormulaLedgerExactDisplayTemplateForPrompt,
  SOURCE_FORMULA_LEDGER_INLINE_PROMPT_CONTEXT_CHARS,
  validateSourceFormulaLedgerExactDisplayTemplate,
  validateSourceFormulaLedgerResolvedTexFidelity,
} from "../src/services/sourceFormulaLedgerFidelity.js";

function chunk(tex: string): string {
  return [
    'BEGIN SOURCE FILE PART path="main.tex" lines=1-20 file_sha256=test part_sha256=test',
    tex,
    'END SOURCE FILE PART path="main.tex" lines=1-20',
    '',
    'BEGIN SOURCE FILE PART path="notes.txt" lines=1-2 file_sha256=test part_sha256=test',
    String.raw`\begin{equation}ignored=text\end{equation}`,
    'END SOURCE FILE PART path="notes.txt" lines=1-2',
  ].join("\n");
}

function namedChunk(fileName: string, tex: string): string {
  return [
    `BEGIN SOURCE FILE PART path="${fileName}" lines=1-20 file_sha256=test part_sha256=test`,
    tex,
    `END SOURCE FILE PART path="${fileName}" lines=1-20`,
  ].join("\n");
}

function ledger(...sourceExactTex: string[]): Record<string, unknown> {
  return {
    equations: sourceExactTex.map((value, index) => ({
      id: `eq-${index + 1}`,
      sourceExactTex: value,
    })),
  };
}

const exactDisplayTemplate = [{
  suggestedId: "document_001_source_chunk_0001__display_0001",
  sourceChunkId: "document_001_source_chunk_0001",
  displayIndexInChunk: 1,
  environmentKind: "equation",
  sourceExactTex: "E=mc^2",
}];

function exactTemplateLedger(): Record<string, unknown> {
  return {
    equations: [{
      id: exactDisplayTemplate[0]!.suggestedId,
      sourceChunkId: exactDisplayTemplate[0]!.sourceChunkId,
      displayIndexInChunk: exactDisplayTemplate[0]!.displayIndexInChunk,
      environmentKind: exactDisplayTemplate[0]!.environmentKind,
      sourceExactTex: exactDisplayTemplate[0]!.sourceExactTex,
    }],
  };
}

test("an exact display-template row passes unchanged", () => {
  assert.deepEqual(
    validateSourceFormulaLedgerExactDisplayTemplate(exactTemplateLedger(), exactDisplayTemplate),
    [],
  );
});

test("every engine-owned exact display-template field rejects tampering", () => {
  const mutations: Array<[field: string, replacement: unknown]> = [
    ["id", "document_001_source_chunk_0001__display_tampered"],
    ["sourceChunkId", "document_999_source_chunk_9999"],
    ["displayIndexInChunk", 99],
    ["environmentKind", "align"],
    ["sourceExactTex", "E=mc^3"],
  ];

  for (const [field, replacement] of mutations) {
    const artifact = exactTemplateLedger();
    const equations = artifact.equations as Array<Record<string, unknown>>;
    equations[0]![field] = replacement;
    assert.match(
      validateSourceFormulaLedgerExactDisplayTemplate(artifact, exactDisplayTemplate).join("\n"),
      new RegExp(`equations\\[0\\]\\.${field} must exactly equal`, "i"),
      `${field} tampering must fail closed`,
    );
  }
});

test("annotation-only equations are merged with engine-owned exact display fields", () => {
  const result = materializeSourceFormulaLedgerArtifactJson({
    equations: [{
      templateId: exactDisplayTemplate[0]!.suggestedId,
      id: "api-spoofed-id",
      sourceChunkId: "api-spoofed-chunk",
      displayIndexInChunk: 99,
      environmentKind: "align",
      sourceExactTex: "E=mc^3",
      sourceLocation: "source equation",
      role: "mass-energy relation",
      symbols: [],
      executableStatus: "executable",
      missingItems: ["The source does not state the numerical mass."],
    }],
    parametersAndQuantities: [],
    statementsAndConstraints: [],
    calibrationAndInferenceProvenance: [],
  }, { exactDisplayTemplate });

  assert.deepEqual(result.issues, []);
  const equation = (result.artifactJson!.equations as Array<Record<string, unknown>>)[0]!;
  assert.equal(equation.id, exactDisplayTemplate[0]!.suggestedId);
  assert.equal(equation.sourceChunkId, exactDisplayTemplate[0]!.sourceChunkId);
  assert.equal(equation.displayIndexInChunk, 1);
  assert.equal(equation.environmentKind, "equation");
  assert.equal(equation.sourceExactTex, "E=mc^2");
  assert.equal(equation.executableStatus, "executable");
  assert.equal(equation.effectiveExecutableStatus, "partial");
  assert.equal("templateId" in equation, false);
});

test("legacy canonical equations remain accepted and gain only the effective status projection", () => {
  const legacy = exactTemplateLedger();
  const equation = (legacy.equations as Array<Record<string, unknown>>)[0]!;
  Object.assign(equation, {
    executableStatus: "formula_family",
    missingItems: ["A separately specified recurrence solver is required."],
  });

  const result = materializeSourceFormulaLedgerArtifactJson(legacy, { exactDisplayTemplate });
  assert.deepEqual(result.issues, []);
  const materialized = (result.artifactJson!.equations as Array<Record<string, unknown>>)[0]!;
  assert.equal(materialized.sourceExactTex, "E=mc^2");
  assert.equal(materialized.executableStatus, "formula_family");
  assert.equal(materialized.effectiveExecutableStatus, "formula_family");
});

test("forward provenance declarations materialize reverse links on rows, not cells", () => {
  const result = materializeSourceFormulaLedgerArtifactJson({
    equations: [],
    parametersAndQuantities: [{ id: "parameter-1", provenanceIds: ["stale"] }],
    statementsAndConstraints: [{ id: "statement-1" }],
    reportedTables: [{
      id: "table-1",
      columns: [{ id: "column-1", label: "value" }],
      rows: [{
        id: "row-1",
        cells: [{ columnId: "column-1", valueOrExpression: "4.2" }],
      }],
    }],
    calibrationAndInferenceProvenance: [{
      id: "fit-1",
      parameterIds: ["parameter-1"],
      dependentQuantityOrStatementIds: ["statement-1", "row-1"],
    }],
  });

  assert.deepEqual(result.issues, []);
  const artifact = result.artifactJson!;
  assert.deepEqual(
    (artifact.parametersAndQuantities as Array<Record<string, unknown>>)[0]!.provenanceIds,
    ["fit-1"],
  );
  assert.deepEqual(
    (artifact.statementsAndConstraints as Array<Record<string, unknown>>)[0]!.provenanceIds,
    ["fit-1"],
  );
  const table = (artifact.reportedTables as Array<Record<string, unknown>>)[0]!;
  const row = (table.rows as Array<Record<string, unknown>>)[0]!;
  const cell = (row.cells as Array<Record<string, unknown>>)[0]!;
  assert.deepEqual(row.provenanceIds, ["fit-1"]);
  assert.equal("provenanceIds" in table, false);
  assert.equal("provenanceIds" in cell, false);
});

test("inline candidate indexing ignores comments, display math, and escaped dollars", () => {
  const source = namedChunk("paper.tex", [
    String.raw`A relation \(x=y\) appears before $p^2=m^2$.`,
    String.raw`% $commented=fake$`,
    String.raw`\[display=ignored\] and $$also=ignored$$ and price \$5.`,
  ].join("\n"));
  const candidates = extractSourceFormulaLedgerInlineMathCandidates(source, "chunk_0001");

  assert.equal(candidates.length, 2);
  assert.deepEqual(candidates.map((candidate) => ({
    templateId: candidate.templateId,
    kind: candidate.delimiterKind,
    path: candidate.sourcePartPath,
    tex: candidate.sourceExactTex,
  })), [
    {
      templateId: "chunk_0001__inline_0001",
      kind: "inline-parentheses",
      path: "paper.tex",
      tex: "x=y",
    },
    {
      templateId: "chunk_0001__inline_0002",
      kind: "inline-dollar",
      path: "paper.tex",
      tex: "p^2=m^2",
    },
  ]);
  assert.deepEqual(
    buildSourceFormulaLedgerInlineMathCandidateTemplate([
      { id: "chunk_0001", text: source },
    ]),
    candidates,
  );
});

test("the API can select one inline candidate by templateId without reauthoring TeX", () => {
  const candidates = extractSourceFormulaLedgerInlineMathCandidates(
    String.raw`First $x=y$, then \(p=q\).`,
    "chunk_0001",
  );
  const selected = candidates[1]!;
  const result = materializeSourceFormulaLedgerArtifactJson({
    equations: [],
    inlineMathEntries: [{
      templateId: selected.templateId,
      sourceExactTex: "tampered",
      sourceLocation: "sentence one",
      role: "secondary relation",
      symbols: [],
      executableStatus: "executable",
      missingItems: [],
    }],
    parametersAndQuantities: [],
    statementsAndConstraints: [],
    calibrationAndInferenceProvenance: [],
  }, { inlineMathCandidates: candidates });

  assert.deepEqual(result.issues, []);
  const entries = result.artifactJson!.inlineMathEntries as Array<Record<string, unknown>>;
  assert.equal(entries.length, 1);
  assert.equal(entries[0]!.id, selected.templateId);
  assert.equal(entries[0]!.sourceExactTex, "p=q");
  assert.equal(entries[0]!.effectiveExecutableStatus, "executable");
  assert.equal("templateId" in entries[0]!, false);
});

const twoEquationSource = chunk(String.raw`\begin{equation}
E=mc^2
\end{equation}
Text between displays.
\begin{equation*}
p=mv
\end{equation*}`);

test("two resolved TeX environments match two source-exact records in order", () => {
  assert.deepEqual(
    validateSourceFormulaLedgerResolvedTexFidelity(ledger("E=mc^2", "p=mv"), twoEquationSource),
    [],
  );
});

test("joining independent environments into one record fails closed", () => {
  const issues = validateSourceFormulaLedgerResolvedTexFidelity(
    ledger(String.raw`E=mc^2; \quad p=mv`),
    twoEquationSource,
  );
  assert.match(issues.join("\n"), /not an exact contiguous transcription/i);
  assert.match(issues.join("\n"), /received 0 matching record.*1 source environment/i);
});

test("an omitted display environment is reported", () => {
  const issues = validateSourceFormulaLedgerResolvedTexFidelity(ledger("E=mc^2"), twoEquationSource);
  assert.match(issues.join("\n"), /received 0 matching record.*1 source environment/i);
});

test("a duplicate record is rejected even when its text exists in the source", () => {
  const issues = validateSourceFormulaLedgerResolvedTexFidelity(
    ledger("E=mc^2", "E=mc^2", "p=mv"),
    twoEquationSource,
  );
  assert.match(issues.join("\n"), /received 2 matching record.*1 source environment/i);
});

test("reversed records fail the source-order comparison", () => {
  const issues = validateSourceFormulaLedgerResolvedTexFidelity(
    ledger("p=mv", "E=mc^2"),
    twoEquationSource,
  );
  assert.match(issues.join("\n"), /missing, duplicated, or out of source order/i);
});

test("an additional exact inline formula record is rejected", () => {
  const source = chunk(String.raw`Inline relation $x=y$.
\begin{equation}
E=mc^2
\end{equation}`);
  const issues = validateSourceFormulaLedgerResolvedTexFidelity(
    ledger("x=y", "E=mc^2"),
    source,
  );
  assert.match(issues.join("\n"), /received 2 record.*1 source environment/i);
  assert.match(issues.join("\n"), /equations\[0\].*not an exact contiguous transcription/i);
});

test("an additional record cannot bypass display counting with sourceFaithfulExpression", () => {
  const source = chunk(String.raw`Inline relation $x=y$.
\begin{equation}
E=mc^2
\end{equation}`);
  const artifact = ledger("E=mc^2");
  (artifact.equations as Array<Record<string, unknown>>).push({
    id: "eq-2",
    sourceFaithfulExpression: "x=y",
  });
  assert.match(
    validateSourceFormulaLedgerResolvedTexFidelity(artifact, source).join("\n"),
    /received 2 record.*1 source environment/i,
  );
});

test("standard displaymath and eqnarray environments in ltx sources are authoritative", () => {
  const source = namedChunk("paper.ltx", String.raw`\begin{displaymath}
x=y
\end{displaymath}
\begin{eqnarray*}
u&=&v
\end{eqnarray*}`);
  assert.deepEqual(extractSourceFormulaLedgerDisplayEnvironments(source), [
    { kind: "displaymath", body: "x=y" },
    { kind: "eqnarray*", body: "u&=&v" },
  ]);
  assert.deepEqual(
    validateSourceFormulaLedgerResolvedTexFidelity(ledger("x=y", "u&=&v"), source),
    [],
  );
});

test("spaced and package display environments are recognized", () => {
  const source = namedChunk("paper.tex", String.raw`\begin {equation}
a=b
\end {equation}
\begin{IEEEeqnarray}{rCl}
c&=&d
\end{IEEEeqnarray}
\begin{dmath}
e=f
\end{dmath}`);
  assert.deepEqual(extractSourceFormulaLedgerDisplayEnvironments(source), [
    { kind: "equation", body: "a=b" },
    { kind: "IEEEeqnarray", body: "{rCl}\nc&=&d" },
    { kind: "dmath", body: "e=f" },
  ]);
});

test("commented display commands are ignored while comments inside real bodies stay exact", () => {
  const body = "E=mc^2 % preserve this source comment";
  const source = chunk([
    String.raw`% \begin{equation}fake=1\end{equation}`,
    String.raw`\begin{equation}`,
    body,
    String.raw`\end{equation}`,
    String.raw`Text with escaped \% and no display.`,
  ].join("\n"));
  assert.deepEqual(extractSourceFormulaLedgerDisplayEnvironments(source), [
    { kind: "equation", body },
  ]);
  assert.deepEqual(validateSourceFormulaLedgerResolvedTexFidelity(ledger(body), source), []);
});

test("Unicode in TeX comments cannot shift exact display offsets", () => {
  const source = chunk([
    String.raw`% 😀 𝛼 \begin{equation}fake=1\end{equation}`,
    String.raw`\begin{equation}`,
    "E=mc^2",
    String.raw`\end{equation}`,
  ].join("\n"));
  assert.deepEqual(extractSourceFormulaLedgerDisplayEnvironments(source), [
    { kind: "equation", body: "E=mc^2" },
  ]);
  assert.deepEqual(validateSourceFormulaLedgerResolvedTexFidelity(ledger("E=mc^2"), source), []);
});

test("an extra inline exact record cannot be sourced only from a TeX comment", () => {
  const source = chunk([
    String.raw`% fake=1`,
    String.raw`\begin{equation}`,
    "E=mc^2",
    String.raw`\end{equation}`,
  ].join("\n"));
  assert.match(
    validateSourceFormulaLedgerResolvedTexFidelity(ledger("fake=1", "E=mc^2"), source).join("\n"),
    /not an exact contiguous transcription/i,
  );
});

test("aligned nested in one equation remains one display record", () => {
  const body = String.raw`\begin{aligned}
x &= y \\
u &= v
\end{aligned}`;
  const source = chunk(`\\begin{equation}\n${body}\n\\end{equation}`);
  assert.deepEqual(extractSourceFormulaLedgerDisplayEnvironments(source), [
    { kind: "equation", body },
  ]);
  assert.deepEqual(validateSourceFormulaLedgerResolvedTexFidelity(ledger(body), source), []);
});

test("matrix row spacing cannot consume a later bracket display", () => {
  const source = chunk(String.raw`Inline array $\begin{array}{cc}a&b\\[2mm]c&d\end{array}$.
\[
E=mc^2
\]`);
  assert.deepEqual(extractSourceFormulaLedgerDisplayEnvironments(source), [
    { kind: "displaymath", body: "E=mc^2" },
  ]);
  assert.deepEqual(validateSourceFormulaLedgerResolvedTexFidelity(ledger("E=mc^2"), source), []);
});

test("resolved TeX fidelity catches ambiguous JSON newline and tab escape damage", () => {
  const source = chunk(String.raw`\begin{equation}
\theta+\nu+\times
\end{equation}`);
  const corrupted = JSON.parse(
    String.raw`{"value":"\theta+\nu+\times"}`,
  ) as { value: string };
  const issues = validateSourceFormulaLedgerResolvedTexFidelity(ledger(corrupted.value), source);
  assert.match(issues.join("\n"), /not an exact contiguous transcription/i);
});

test("CRLF and outer display-body whitespace are the only normalized differences", () => {
  const source = chunk("\\begin{equation}\r\n  E=mc^2  \r\n\\end{equation}");
  assert.deepEqual(validateSourceFormulaLedgerResolvedTexFidelity(ledger("\n  E=mc^2  \n"), source), []);
  assert.match(
    validateSourceFormulaLedgerResolvedTexFidelity(ledger("E = mc^2"), source).join("\n"),
    /not an exact contiguous transcription/i,
  );
});

test("the display-template prompt projection sends only the join key and the mechanical facts", () => {
  const rows = [
    { ...exactDisplayTemplate[0]!, templateId: exactDisplayTemplate[0]!.suggestedId },
    {
      suggestedId: "document_001_source_chunk_0001__display_0002",
      sourceChunkId: "document_001_source_chunk_0001",
      displayIndexInChunk: 2,
      environmentKind: "align",
      sourceExactTex: "p=mv",
    },
  ];
  assert.deepEqual(projectSourceFormulaLedgerExactDisplayTemplateForPrompt(rows), [
    { templateId: rows[0]!.suggestedId, environmentKind: "equation", sourceExactTex: "E=mc^2" },
    { templateId: rows[1]!.suggestedId, environmentKind: "align", sourceExactTex: "p=mv" },
  ]);

  // The join does not read the transport fields back: an annotation that carries only the
  // prompt-side templateId still materializes id/sourceChunkId/displayIndexInChunk from the
  // engine row and passes the exact-template acceptance check.
  const result = materializeSourceFormulaLedgerArtifactJson({
    equations: projectSourceFormulaLedgerExactDisplayTemplateForPrompt(rows).map((row) => ({
      templateId: row.templateId,
      sourceLocation: "display",
      role: "relation",
      symbols: [],
      executableStatus: "executable",
      missingItems: [],
    })),
    parametersAndQuantities: [],
    statementsAndConstraints: [],
    calibrationAndInferenceProvenance: [],
  }, { exactDisplayTemplate: rows });
  assert.deepEqual(result.issues, []);
  assert.deepEqual(validateSourceFormulaLedgerExactDisplayTemplate(result.artifactJson!, rows), []);
  const equations = result.artifactJson!.equations as Array<Record<string, unknown>>;
  assert.deepEqual(
    equations.map((equation) => [equation.id, equation.sourceChunkId, equation.displayIndexInChunk]),
    rows.map((row) => [row.suggestedId, row.sourceChunkId, row.displayIndexInChunk]),
  );
});

test("inline candidates are grouped by chunk and only repeated bodies within a chunk carry context", () => {
  const chunkOne = namedChunk("paper.tex", [
    "The first relation $x=y$ holds at the start, and later the same relation $x=y$ holds again in the end.",
    String.raw`A unique relation \(p=q\) appears once.`,
  ].join("\n"));
  const chunkTwo = namedChunk("notes.tex", "Another chunk also writes $x=y$ exactly once.");
  const candidates = buildSourceFormulaLedgerInlineMathCandidateTemplate([
    { id: "document_001_source_chunk_0001", text: chunkOne },
    { id: "document_001_source_chunk_0002", text: chunkTwo },
  ]);
  assert.equal(candidates.length, 4);

  const groups = groupSourceFormulaLedgerInlineMathCandidatesForPrompt(candidates);
  assert.deepEqual(Object.keys(groups), ["document_001_source_chunk_0001", "document_001_source_chunk_0002"]);
  const [first, second, third] = groups["document_001_source_chunk_0001"]!;
  const [crossChunk] = groups["document_001_source_chunk_0002"]!;

  // Keys stay complete templateIds; the chunk id is a group header only.
  assert.deepEqual(
    Object.values(groups).flat().map((candidate) => candidate.templateId),
    candidates.map((candidate) => candidate.templateId),
  );
  // Same body twice in one chunk: both occurrences carry bounded context and differ by it.
  assert.equal(first!.sourceExactTex, "x=y");
  assert.equal(second!.sourceExactTex, "x=y");
  assert.equal(typeof first!.contextBefore, "string");
  assert.equal(typeof first!.contextAfter, "string");
  assert.notDeepEqual(
    [first!.contextBefore, first!.contextAfter],
    [second!.contextBefore, second!.contextAfter],
  );
  for (const candidate of [first!, second!]) {
    assert.ok((candidate.contextBefore ?? "").length <= SOURCE_FORMULA_LEDGER_INLINE_PROMPT_CONTEXT_CHARS);
    assert.ok((candidate.contextAfter ?? "").length <= SOURCE_FORMULA_LEDGER_INLINE_PROMPT_CONTEXT_CHARS);
  }
  assert.match(first!.contextAfter ?? "", /holds at the start/);
  assert.match(second!.contextAfter ?? "", /holds again in the end/);
  // A unique body in the chunk, and the same body in a different chunk, carry no context.
  assert.deepEqual(third, { templateId: candidates[2]!.templateId, sourceExactTex: "p=q" });
  assert.deepEqual(crossChunk, { templateId: candidates[3]!.templateId, sourceExactTex: "x=y" });
  // No transport field leaks into the prompt view.
  for (const candidate of Object.values(groups).flat()) {
    for (const key of ["sourceChunkId", "inlineIndexInChunk", "sourcePartPath", "sourceStartOffset", "sourceEndOffset", "delimiterKind"]) {
      assert.equal(key in candidate, false, key);
    }
  }

  // Selecting by the grouped prompt's templateId still joins back to the exact engine row.
  const result = materializeSourceFormulaLedgerArtifactJson({
    equations: [],
    inlineMathEntries: [{
      templateId: second!.templateId,
      sourceLocation: "closing sentence",
      role: "repeated relation",
      symbols: [],
      executableStatus: "executable",
      missingItems: [],
    }],
    parametersAndQuantities: [],
    statementsAndConstraints: [],
    calibrationAndInferenceProvenance: [],
  }, { inlineMathCandidates: candidates });
  assert.deepEqual(result.issues, []);
  const entries = result.artifactJson!.inlineMathEntries as Array<Record<string, unknown>>;
  assert.equal(entries.length, 1);
  assert.equal(entries[0]!.id, candidates[1]!.templateId);
  assert.equal(entries[0]!.sourceStartOffset, candidates[1]!.sourceStartOffset);
  assert.equal(entries[0]!.sourceExactTex, "x=y");
});
