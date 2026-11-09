import type { SourceFormulaLedgerExactDisplayTemplateRow, SourceFormulaLedgerInlineMathCandidate } from "../services/sourceFormulaLedgerFidelity.js";

export const SOURCE_LAB_FIXTURE_VERSION = "synthetic-oscillator-source-v1";
export const SOURCE_LAB_SCENARIOS = Object.freeze(["success", "unknown", "ledger_format_once"] as const);
export type SourceLabScenario = typeof SOURCE_LAB_SCENARIOS[number];
export const SOURCE_LAB_CHUNK_ID = "document_001_source_chunk_0001";
export const SOURCE_LAB_DOCUMENT = Object.freeze({
  id: "synthetic:autophysicist:oscillator:v1",
  title: "Synthetic harmonic-oscillator source for offline workflow tests",
  fileName: "synthetic-harmonic-oscillator.tex",
  mediaType: "application/x-tex",
  origin: "synthetic_fixture",
  version: SOURCE_LAB_FIXTURE_VERSION,
  arxivId: null,
  doi: null,
  text: String.raw`\documentclass{article}
\usepackage{amsmath}
\begin{document}
\section{Synthetic source: not a publication}
This deliberately authored toy document tests source transport and presentation.
It is not an arXiv paper, a journal article, a literature result, or numerical evidence.
Consider a classical undamped harmonic oscillator with \(m>0\) and \(k>0\).
Here \(x(t)\) is displacement and \(t\) is time. The equation of motion is
\begin{equation}\label{eq:oscillator}
m\frac{d^{2}x}{dt^{2}}+kx=0.
\end{equation}
The source defines \(\omega_{0}=\sqrt{k/m}\) and writes the solution and energy as
\begin{align}\label{eq:solution-energy}
x(t)&=A\cos(\omega_{0}t+\phi),\\
E&=\frac{1}{2}m\left(\frac{dx}{dt}\right)^{2}+\frac{1}{2}kx^{2}.
\end{align}
The printed illustrative inputs are \(m=2\,\mathrm{kg}\),
\(k=8\,\mathrm{kg}\,\mathrm{s}^{-2}\), \(A=0.1\,\mathrm{m}\), and \(\phi=0\).
These are defined toy inputs, not fitted or inferred measurements.
No calibration, regression, uncertainty estimate, covariance matrix, experiment,
independent validation, or numerical computation is supplied.
The literal example path \texttt{data/oscillator\_v1.csv} is a notation example;
that file does not exist and must not be treated as acquired data.
No bibliography or external literature is supplied. Nothing here establishes novelty.
\end{document}
`,
});

export function createSourceLabSeed(scenario: SourceLabScenario = "success"): Record<string, unknown> {
  if (!SOURCE_LAB_SCENARIOS.includes(scenario)) throw new Error("Unknown offline Source Lab scenario.");
  return {
    profile: "source-literature-offline-v1",
    fixtureVersion: SOURCE_LAB_FIXTURE_VERSION,
    scenario,
    simulation: true,
    sourceDocument: structuredClone(SOURCE_LAB_DOCUMENT),
    capability: {
      contextTokens: 65536, maxOutputTokens: 16384, safetyTokens: 2048,
      provenance: "declared_offline_test_budget_not_measured_model_capability",
    },
    literatureInput: {
      schemaVersion: "source-lab-literature-input-v1",
      mode: "no_live_retrieval",
      liveRetrievalPerformed: false,
      queries: [],
      candidates: [],
      fullTextAccesses: [],
      limitations: ["No live query, returned hit, external abstract, or external full text was supplied in this offline fixture."],
    },
  };
}

export function sourceLabDigestFixture(unknown = false): Record<string, unknown> {
  return {
    status: "complete",
    conciseSummary: unknown
      ? "The complete synthetic source was supplied. Its oscillator equations and printed toy inputs can be identified, but this response leaves scientific interpretation and independent validation unresolved."
      : "The synthetic note defines an undamped oscillator, prints its equation of motion, a solution and energy expression, and four illustrative inputs. It reports no fit, experiment, independent validation, or novel contribution.",
    sourceRepresentation: "resolved_tex",
    physicalSystem: "A deliberately synthetic classical undamped harmonic oscillator, not a research paper.",
    mainQuestions: ["What model relations and toy inputs are explicitly printed in this synthetic note?"],
    sourceClaims: ["The note states its equation of motion and solution/energy expressions; these are source statements, not a new verification by this stage."],
    reusableInputs: ["Source labels eq:oscillator and eq:solution-energy; printed m, k, A, and phi definitions."],
    formulaLedgerPriorities: ["Preserve both complete display environments and their named labels, including the two-line align block."],
    dataAndValidationAnchors: ["The notation paragraph prints toy inputs and explicitly states that no independent data or numerical execution is supplied."],
    limitationsAndUnknowns: [
      "No external scientific paper, fit uncertainty, covariance, independent validation, or novelty evidence is supplied.",
      "data/oscillator_v1.csv is only printed example text, not an available file.",
      ...(unknown ? ["Scientific interpretation and verification beyond literal source identification remain unresolved; do not infer a pass from complete coverage."] : []),
    ],
    calibrationAndInferenceAudit: { applicability: "not_applicable", sourceSignals: [], missingAuthorityDimensions: [], downstreamDisposition: "not_applicable" },
    coverage: {
      reviewedChunkIds: [SOURCE_LAB_CHUNK_ID],
      sourceMaterialReviewed: ["The entire supplied synthetic TeX source, including both displays, definitions and limitations."],
      unresolvedMaterial: unknown ? ["Full text is present; scientific interpretation and independent checks are unresolved, not missing text."] : [],
    },
    // Intentionally absent nextStage: the protocol binds this declared mechanical constant.
  };
}

export function sourceLabLedgerFixture(
  displayTemplate: readonly SourceFormulaLedgerExactDisplayTemplateRow[],
  inlineCandidates: readonly SourceFormulaLedgerInlineMathCandidate[],
  unknown = false,
): Record<string, unknown> {
  const missing = unknown ? ["Scientific usability has not been established by this fixture response; retain the exact printed relation without treating it as validated."] : [];
  const parameters = [
    ["m", "2", "kg", "positive oscillator mass"],
    ["k", "8", "kg s^-2", "positive spring constant"],
    ["A", "0.1", "m", "defined displacement amplitude"],
    ["phi", "0", "dimensionless", "defined phase"],
  ];
  return {
    status: "complete",
    sourceRepresentations: ["Complete synthetic TeX source; not a recovered external paper."],
    coverage: {
      reviewedChunkIds: [SOURCE_LAB_CHUNK_ID],
      reviewedMaterial: ["Both complete display environments, every inline candidate, the definitions paragraph and the limitations paragraph."],
      unresolvedMaterial: [...missing],
    },
    equations: displayTemplate.map((row, index) => ({
      templateId: row.templateId ?? row.suggestedId,
      sourceLocation: index === 0 ? "eq:oscillator" : "eq:solution-energy",
      symbols: [{ symbol: "x", sourceMeaning: "Displacement as defined in the source." }, { symbol: "t", sourceMeaning: "Time as defined in the source." }],
      role: unknown ? "Exact printed relation retained; scientific usability unresolved." : index === 0 ? "Printed model equation of motion." : "Printed two-line solution and energy definition; not an independently checked derivation.",
      executableStatus: unknown ? "partial" : "executable",
      missingItems: [...missing],
    })),
    inlineMathEntries: inlineCandidates.map(row => ({
      templateId: row.templateId,
      sourceLocation: "Synthetic source notation and illustrative-input paragraphs.",
      symbols: [],
      role: "Printed domain, variable or illustrative-input definition; exact occurrence retained by the engine template.",
      executableStatus: unknown ? "partial" : "executable",
      missingItems: [...missing],
    })),
    parametersAndQuantities: parameters.map(([symbol, value, unit, role]) => ({
      id: `${SOURCE_LAB_CHUNK_ID}__parameter_${symbol}`,
      sourceLocation: "Synthetic source illustrative-input paragraph.",
      symbol, valueOrExpression: value, unit, role,
      computationalUse: unknown ? "unavailable" : "direct",
      sourceProvenanceClass: "fixed_or_defined", sourceAuthorityRole: "source_exact_definition", extrapolationUse: "not_applicable",
    })),
    statementsAndConstraints: [{
      id: `${SOURCE_LAB_CHUNK_ID}__statement_scope`,
      sourceLocation: "Synthetic source limitations paragraph.",
      statement: "No calibration, covariance, experiment, independent validation or numerical computation is supplied; the printed example path is not an acquired file.",
      classification: "valid_range", downstreamSensitivityCheck: "required",
    }],
    reportedTables: [],
    calibrationAndInferenceProvenance: [],
    baselineReproducibility: {
      status: unknown ? "partial" : "reproducible",
      reasons: [unknown ? "Source transport is complete, but usability of the printed toy relations remains unassessed." : "The synthetic note prints the toy model and illustrative inputs; reproducible denotes source completeness for this toy baseline, not an executed numerical test."],
      missingRequirements: [...missing],
    },
    sourceConsistencyFindings: [{
      id: `${SOURCE_LAB_CHUNK_ID}__finding_external_verification`,
      classification: "unresolved", sourceLocations: ["Synthetic source limitations paragraph."],
      finding: "No independent scientific verification was supplied or performed. This is not a contradiction claim and does not certify the model.",
    }],
    downstreamUseRules: [
      "Preserve exact source expressions, labels and toy-input status; do not promote them into measurements or journal evidence.",
      "Do not infer an acquired CSV from the literal path data/oscillator_v1.csv.",
      ...(unknown ? ["Do not use partial or unavailable entries as validated computational authority without a later explicit assessment."] : []),
    ],
  };
}

export function sourceLabLiteratureFixture(unknown = false): Record<string, unknown> {
  return {
    schemaVersion: "source-lab-literature-survey-v1",
    status: "limited_evidence",
    summary: "Only the supplied synthetic source was available. No live literature retrieval or novelty verification occurred.",
    referenceAssessments: [],
    coverage: { reviewedCandidateIds: [], unreviewedCandidateIds: [], liveRetrievalPerformed: false, fullTextReviewedCandidateIds: [], noveltyAssessment: "not_performed" },
    limitationsAndUnknowns: [
      "No external query was executed; an empty supplied pool is not a zero-hit search or evidence of novelty.",
      "No external title, abstract, full text or current publication-version evidence was supplied.",
      ...(unknown ? ["The relevance of external literature remains unknown. No scientific selection is fabricated to fill the empty inventory."] : []),
    ],
    downstreamUseRules: ["Treat this as an offline source-context receipt, not a live Literature Survey or a novelty pass."],
  };
}
