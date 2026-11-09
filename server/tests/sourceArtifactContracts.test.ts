import assert from "node:assert/strict";
import test from "node:test";
import {
  collectSourceReadyPrerequisiteIssues,
  validateSourceDigestArtifactJson,
  validateSourceFormulaLedgerArtifactJson,
} from "../src/services/sourceArtifactContracts.js";

const expectedChunkIds = ["document_001_source_chunk_0001"];

function completeDigest(): Record<string, unknown> {
  return {
    status: "complete",
    conciseSummary: "A complete source-grounded digest.",
    sourceRepresentation: "resolved_tex",
    mainQuestions: ["What is the source question?"],
    sourceClaims: ["A source-explicit claim."],
    reusableInputs: ["A source-explicit input."],
    formulaLedgerPriorities: ["The source field-equation block."],
    dataAndValidationAnchors: ["Table 1."],
    limitationsAndUnknowns: [],
    calibrationAndInferenceAudit: {
      applicability: "not_applicable",
      sourceSignals: [],
      missingAuthorityDimensions: [],
      downstreamDisposition: "not_applicable",
    },
    coverage: {
      reviewedChunkIds: expectedChunkIds,
      sourceMaterialReviewed: ["Complete resolved TeX source."],
      unresolvedMaterial: [],
    },
    nextStage: "source_formula_ledger",
  };
}

function completeLedger(): Record<string, unknown> {
  return {
    status: "complete",
    sourceRepresentations: ["resolved TeX source"],
    coverage: {
      reviewedChunkIds: expectedChunkIds,
      reviewedMaterial: ["Complete resolved TeX source."],
      unresolvedMaterial: [],
    },
    equations: [
      {
        id: "eq-field",
        sourceLocation: "field-equation block",
        sourceExactTex: "E=mc^2",
        sourceFaithfulExpression: "",
        symbols: [{ symbol: "E", sourceMeaning: "energy" }],
        role: "source relation",
        executableStatus: "executable",
        missingItems: [],
      },
    ],
    parametersAndQuantities: [
      {
        id: "param-c",
        sourceLocation: "notation paragraph",
        symbol: "c",
        valueOrExpression: "299792458",
        unit: "m/s",
        role: "conversion constant",
        computationalUse: "direct",
        sourceProvenanceClass: "fixed_or_defined",
        sourceAuthorityRole: "source_exact_definition",
        extrapolationUse: "not_applicable",
        provenanceIds: [],
      },
    ],
    statementsAndConstraints: [
      {
        id: "constraint-domain",
        sourceLocation: "model section",
        statement: "The relation is used in the stated domain.",
        classification: "valid_range",
        downstreamSensitivityCheck: "required",
        provenanceIds: [],
      },
    ],
    calibrationAndInferenceProvenance: [],
    baselineReproducibility: {
      status: "reproducible",
      reasons: ["The required constant and relation are printed."],
      missingRequirements: [],
    },
    sourceConsistencyFindings: [],
    downstreamUseRules: ["Preserve source notation and provenance."],
    nextStage: "literature_survey",
  };
}

function presentCalibrationAuthority(detail: string): Record<string, unknown> {
  return {
    sourceStatus: "present",
    sourceLocation: "methods section",
    detail,
    unresolvedMaterialTag: "",
  };
}

function completeCalibrationProvenance(
  id: string,
  methodType: string,
): Record<string, unknown> {
  return {
    id,
    methodType,
    sourceLocation: "methods section",
    parameterIds: ["param-theta"],
    dependentQuantityOrStatementIds: ["quantity-prediction", "constraint-domain"],
    sourceAuthorityRole: "source_reported_baseline",
    extrapolationUse: "conditional",
    authorityDimensions: Object.fromEntries(
      [
        "objectiveFunction",
        "dataSelectionAndRange",
        "weightingAndErrorModel",
        "optimizerAndHyperparameters",
        "initializationBoundsAndConvergence",
        "parameterUncertaintyAndCovariance",
      ].map((dimension) => [dimension, presentCalibrationAuthority(`${dimension} is printed.`)]),
    ),
  };
}

function calibratedDigest(): Record<string, unknown> {
  const digest = completeDigest();
  digest.calibrationAndInferenceAudit = {
    applicability: "applicable",
    sourceSignals: ["The source reports a fitted parameter and a derived prediction."],
    missingAuthorityDimensions: [],
    downstreamDisposition: "source_reported_baseline_with_conditional_extrapolation",
  };
  return digest;
}

function calibratedLedger(): Record<string, unknown> {
  const ledger = completeLedger();
  ledger.parametersAndQuantities = [
    {
      id: "param-theta",
      sourceLocation: "parameter table",
      symbol: "theta",
      valueOrExpression: "1.25",
      unit: "dimensionless",
      role: "jointly calibrated model parameter",
      computationalUse: "direct",
      sourceProvenanceClass: "calibrated",
      sourceAuthorityRole: "source_reported_baseline",
      extrapolationUse: "conditional",
      provenanceIds: ["calibration-main", "inference-secondary"],
    },
    {
      id: "quantity-prediction",
      sourceLocation: "results section",
      symbol: "Q_pred",
      valueOrExpression: "4.2",
      unit: "dimensionless",
      role: "prediction derived from calibrated inputs",
      computationalUse: "conditional",
      sourceProvenanceClass: "derived_from_calibrated_inputs",
      sourceAuthorityRole: "source_reported_result",
      extrapolationUse: "conditional",
      provenanceIds: ["calibration-main", "inference-secondary"],
    },
  ];
  ledger.statementsAndConstraints = [
    {
      id: "constraint-domain",
      sourceLocation: "results section",
      statement: "The prediction is reported outside the calibration range.",
      classification: "valid_range",
      downstreamSensitivityCheck: "required",
      provenanceIds: ["calibration-main", "inference-secondary"],
    },
  ];
  ledger.calibrationAndInferenceProvenance = [
    completeCalibrationProvenance("calibration-main", "calibration"),
    completeCalibrationProvenance("inference-secondary", "inference"),
  ];
  return ledger;
}

function completeSourcePaths() {
  return {
    sourceDigestMarkdownPath: "source-resolution/source_digest.tex",
    sourceDigestJsonPath: "source-resolution/source_digest.json",
    sourceDigestPdfPath: "source-resolution/source_digest.pdf",
    sourceFormulaLedgerMarkdownPath: "source-formula-ledger/source_formula_ledger.tex",
    sourceFormulaLedgerJsonPath: "source-formula-ledger/source_formula_ledger.json",
    sourceFormulaLedgerPath: "source-formula-ledger/source_formula_ledger.pdf",
  };
}

test("Source Digest fails closed when the legacy payload omits reviewedChunkIds", () => {
  const legacyDigest = completeDigest();
  legacyDigest.coverage = {
    sourceMaterialReviewed: ["Complete resolved TeX source."],
    unresolvedMaterial: [],
  };

  const issues = validateSourceDigestArtifactJson(legacyDigest, { expectedChunkIds });

  assert.ok(issues.some((issue) => /reviewedChunkIds must be an array/i.test(issue)));
  assert.ok(issues.some((issue) => /missing expected source chunks/i.test(issue)));
});

test("Source JSON validators reject partial coverage and malformed ledger entries", () => {
  const digest = completeDigest();
  (digest.coverage as Record<string, unknown>).reviewedChunkIds = ["foreign_chunk"];
  const ledger = completeLedger();
  (ledger.equations as Array<Record<string, unknown>>)[0]!.sourceExactTex = "";
  (ledger.equations as Array<Record<string, unknown>>)[0]!.sourceFaithfulExpression = "";

  const digestIssues = validateSourceDigestArtifactJson(digest, { expectedChunkIds });
  const ledgerIssues = validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds });

  assert.ok(digestIssues.some((issue) => /missing expected source chunks/i.test(issue)));
  assert.ok(digestIssues.some((issue) => /unknown source chunks/i.test(issue)));
  assert.ok(ledgerIssues.some((issue) => /sourceExactTex or sourceFaithfulExpression/i.test(issue)));
});

test("ledger validation names every broken equation instead of collapsing them into one message", () => {
  // The issue list is de-duplicated with a Set, so index-less per-entry messages used to
  // collapse: N broken equations produced one anonymous "symbols must be an array." and the
  // repair call could not tell how many entries, or which, were actually wrong.
  const ledger = completeLedger();
  const template = (ledger.equations as Array<Record<string, unknown>>)[0]!;
  ledger.equations = [0, 1, 2].map((offset) => ({
    ...template,
    id: `eq-${offset}`,
    symbols: "not-an-array",
    missingItems: "not-an-array",
  }));

  const issues = validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds });

  for (const index of [0, 1, 2]) {
    assert.ok(
      issues.includes(`equations[${index}].symbols must be an array.`),
      `equations[${index}].symbols must be reported by index`,
    );
    assert.ok(
      issues.includes(`equations[${index}].missingItems must be an array.`),
      `equations[${index}].missingItems must be reported by index`,
    );
  }
  assert.equal(
    issues.filter((issue) => /must be an array\.$/.test(issue)).length,
    6,
    "three broken equations with two broken fields each must report six distinct issues",
  );
});

test("ledger validation rejects parsed JSON over-escaping without rejecting TeX row breaks", () => {
  const valid = completeLedger();
  (valid.equations as Array<Record<string, unknown>>)[0]!.sourceExactTex =
    String.raw`\begin{aligned} a&=\frac{x}{y} \\ b&=\sqrt{z} \\\text{continued} \end{aligned}`;
  assert.deepEqual(
    validateSourceFormulaLedgerArtifactJson(valid, { expectedChunkIds }),
    [],
  );

  const overEscaped = completeLedger();
  (overEscaped.equations as Array<Record<string, unknown>>)[0]!.sourceExactTex =
    String.raw`\\begin{aligned} a=\\frac{x}{y} \end{aligned}`;
  const issues = validateSourceFormulaLedgerArtifactJson(overEscaped, { expectedChunkIds });

  assert.ok(issues.some((issue) =>
    /equations\[0\]\.sourceExactTex contains a TeX command with JSON over-escaping/.test(issue)
  ));
});

test("ledger validation rejects JSON control-character corruption in TeX values", () => {
  const ledger = completeLedger();
  (ledger.equations as Array<Record<string, unknown>>)[0]!.sourceExactTex =
    `\u0008egin{aligned} E=mc^2 \\end{aligned}`;

  const issues = validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds });

  assert.ok(issues.some((issue) =>
    /equations\[0\]\.sourceExactTex contains a JSON control-character escape/.test(issue)
  ));
});

test("production ledger validation requires chunk-qualified globally unique machine ids", () => {
  const unqualified = completeLedger();
  const unqualifiedIssues = validateSourceFormulaLedgerArtifactJson(unqualified, {
    expectedChunkIds,
    requireChunkQualifiedIds: true,
  });
  assert.ok(unqualifiedIssues.some((issue) =>
    /equations\[0\]\.id must include exactly one expected source chunk id/.test(issue)
  ));
  assert.ok(unqualifiedIssues.some((issue) =>
    /parametersAndQuantities\[0\]\.id must include exactly one expected source chunk id/.test(issue)
  ));

  const duplicate = completeLedger();
  const globalId = `${expectedChunkIds[0]}__shared`;
  (duplicate.equations as Array<Record<string, unknown>>)[0]!.id = globalId;
  (duplicate.parametersAndQuantities as Array<Record<string, unknown>>)[0]!.id = globalId;
  (duplicate.statementsAndConstraints as Array<Record<string, unknown>>)[0]!.id =
    `${expectedChunkIds[0]}__statement`;
  const duplicateIssues = validateSourceFormulaLedgerArtifactJson(duplicate, {
    expectedChunkIds,
    requireChunkQualifiedIds: true,
  });
  assert.ok(duplicateIssues.some((issue) =>
    new RegExp(`parametersAndQuantities\\[0\\]\\.id repeats global id ${globalId}`).test(issue)
  ));
});

test("production ledger validation preserves global equation chunk order", () => {
  const ledger = completeLedger();
  const secondChunkId = "document_001_source_chunk_0002";
  (ledger.coverage as Record<string, unknown>).reviewedChunkIds = [
    expectedChunkIds[0],
    secondChunkId,
  ];
  const equation = (ledger.equations as Array<Record<string, unknown>>)[0]!;
  ledger.equations = [
    { ...equation, id: `${secondChunkId}__equation` },
    { ...equation, id: `${expectedChunkIds[0]}__equation` },
  ];
  (ledger.parametersAndQuantities as Array<Record<string, unknown>>)[0]!.id =
    `${expectedChunkIds[0]}__parameter`;
  (ledger.statementsAndConstraints as Array<Record<string, unknown>>)[0]!.id =
    `${expectedChunkIds[0]}__statement`;

  const issues = validateSourceFormulaLedgerArtifactJson(ledger, {
    expectedChunkIds: [expectedChunkIds[0], secondChunkId],
    requireChunkQualifiedIds: true,
  });

  assert.ok(issues.some((issue) => /equations\[1\]\.id is out of global source chunk order/.test(issue)));
});

test("a repeated ledger id is reported at every offending index", () => {
  const ledger = completeLedger();
  const template = (ledger.equations as Array<Record<string, unknown>>)[0]!;
  ledger.equations = [0, 1, 2].map(() => ({ ...template }));

  const issues = validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds });

  assert.ok(issues.includes("equations[1] repeats id eq-field (first seen earlier)."));
  assert.ok(issues.includes("equations[2] repeats id eq-field (first seen earlier)."));
});

test("effective executability is locally derived while legacy canonical rows remain readable", () => {
  const ledger = completeLedger();
  const equation = (ledger.equations as Array<Record<string, unknown>>)[0]!;
  equation.missingItems = ["A boundary condition is not printed."];

  assert.ok(
    validateSourceFormulaLedgerArtifactJson(ledger, {
      expectedChunkIds,
      requireMaterializedFields: true,
    }).includes("equations[0].effectiveExecutableStatus must be engine-materialized."),
  );

  equation.effectiveExecutableStatus = "partial";
  assert.deepEqual(
    validateSourceFormulaLedgerArtifactJson(ledger, {
      expectedChunkIds,
      requireMaterializedFields: true,
    }),
    [],
  );

  equation.effectiveExecutableStatus = "executable";
  assert.ok(validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds }).some((issue) =>
    /effectiveExecutableStatus must equal partial/.test(issue)
  ));

  delete equation.effectiveExecutableStatus;
  assert.deepEqual(validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds }), []);
});

test("reported tables use stable row identities and nested non-identity cells", () => {
  const ledger = calibratedLedger();
  ledger.reportedTables = [{
    id: "table-results",
    sourceLocation: "Table 2",
    title: "Reported predictions",
    columns: [
      { id: "case", label: "Case" },
      { id: "prediction", label: "Prediction", unit: "dimensionless" },
    ],
    rows: [{
      id: "row-case-a",
      sourceLocation: "Table 2, row A",
      role: "prediction derived from calibrated inputs",
      computationalUse: "conditional",
      sourceProvenanceClass: "derived_from_calibrated_inputs",
      sourceAuthorityRole: "source_reported_result",
      extrapolationUse: "conditional",
      provenanceIds: ["calibration-main", "inference-secondary"],
      cells: [
        { columnId: "case", valueOrExpression: "A" },
        { columnId: "prediction", valueOrExpression: "4.2" },
      ],
    }],
  }];
  for (const provenance of ledger.calibrationAndInferenceProvenance as Array<Record<string, unknown>>) {
    (provenance.dependentQuantityOrStatementIds as string[]).push("row-case-a");
  }

  assert.deepEqual(validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds }), []);

  const table = (ledger.reportedTables as Array<Record<string, unknown>>)[0]!;
  const row = (table.rows as Array<Record<string, unknown>>)[0]!;
  const cells = row.cells as Array<Record<string, unknown>>;
  cells[0]!.id = "cell-forbidden";
  cells.pop();
  const issues = validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds });
  assert.ok(issues.some((issue) => /cells\[0\]\.id is forbidden/.test(issue)));
  assert.ok(issues.some((issue) => /cells is missing columns: prediction/.test(issue)));
});

test("reported table rows participate in provenance and global-id closure", () => {
  const ledger = calibratedLedger();
  ledger.reportedTables = [{
    id: `${expectedChunkIds[0]}__table_results`,
    sourceLocation: "Table 2",
    title: "Reported predictions",
    columns: [{ id: "prediction", label: "Prediction" }],
    rows: [{
      id: "unqualified-row",
      sourceLocation: "Table 2, row A",
      role: "reported prediction",
      computationalUse: "conditional",
      sourceProvenanceClass: "derived_from_calibrated_inputs",
      sourceAuthorityRole: "source_reported_result",
      extrapolationUse: "conditional",
      provenanceIds: ["calibration-main"],
      cells: [{ columnId: "prediction", valueOrExpression: "4.2" }],
    }],
  }];
  const provenance = (ledger.calibrationAndInferenceProvenance as Array<Record<string, unknown>>)[0]!;
  (provenance.dependentQuantityOrStatementIds as string[]).push("unqualified-row");

  const issues = validateSourceFormulaLedgerArtifactJson(ledger, {
    expectedChunkIds,
    requireChunkQualifiedIds: true,
  });
  assert.ok(issues.some((issue) =>
    /reportedTables\[0\]\.rows\[0\]\.id must include exactly one expected source chunk id/.test(issue)
  ));

  provenance.dependentQuantityOrStatementIds = (
    provenance.dependentQuantityOrStatementIds as string[]
  ).filter((id) => id !== "unqualified-row");
  const closureIssues = validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds });
  assert.ok(closureIssues.some((issue) =>
    /reportedTables\[0\]\.rows\[0\]\.provenanceIds\[0\].*not mirrored/.test(issue)
  ));
});

test("selected inline-math rows validate engine identity and effective status", () => {
  const ledger = completeLedger();
  (ledger.equations as Array<Record<string, unknown>>)[0]!.effectiveExecutableStatus =
    "executable";
  ledger.inlineMathEntries = [{
    id: "inline-1",
    sourceChunkId: expectedChunkIds[0],
    inlineIndexInChunk: 1,
    delimiterKind: "inline-dollar",
    sourcePartPath: "main.tex",
    sourceStartOffset: 10,
    sourceEndOffset: 13,
    sourceLocation: "notation paragraph",
    sourceExactTex: "x=y",
    role: "inline definition",
    symbols: [],
    executableStatus: "executable",
    effectiveExecutableStatus: "executable",
    missingItems: [],
  }];

  assert.deepEqual(
    validateSourceFormulaLedgerArtifactJson(ledger, {
      expectedChunkIds,
      requireMaterializedFields: true,
    }),
    [],
  );
  const inline = (ledger.inlineMathEntries as Array<Record<string, unknown>>)[0]!;
  inline.missingItems = ["A convention is missing."];
  assert.ok(validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds }).some((issue) =>
    /inlineMathEntries\[0\]\.effectiveExecutableStatus must equal partial/.test(issue)
  ));
});

test("current materialized ledgers expose baseline readiness and source consistency", () => {
  const ledger = completeLedger();
  (ledger.equations as Array<Record<string, unknown>>)[0]!.effectiveExecutableStatus =
    "executable";
  assert.deepEqual(
    validateSourceFormulaLedgerArtifactJson(ledger, {
      expectedChunkIds,
      requireMaterializedFields: true,
    }),
    [],
  );

  delete ledger.baselineReproducibility;
  delete ledger.sourceConsistencyFindings;
  const missingIssues = validateSourceFormulaLedgerArtifactJson(ledger, {
    expectedChunkIds,
    requireMaterializedFields: true,
  });
  assert.ok(missingIssues.includes(
    "baselineReproducibility must be an object in a current materialized Ledger.",
  ));
  assert.ok(missingIssues.includes(
    "sourceConsistencyFindings must be an array in a current materialized Ledger.",
  ));

  ledger.baselineReproducibility = {
    status: "optimistic",
    reasons: [],
    missingRequirements: [],
  };
  ledger.sourceConsistencyFindings = [{
    id: "consistency-1",
    classification: "silently_repaired",
    sourceLocations: ["Section 1", "Section 2"],
    finding: "A mismatch was found.",
  }];
  const invalidIssues = validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds });
  assert.ok(invalidIssues.some((issue) => /baselineReproducibility\.status/.test(issue)));
  assert.ok(invalidIssues.some((issue) => /sourceConsistencyFindings\[0\]\.classification/.test(issue)));
});

test("a non-record artifact or coverage block reports what actually arrived", () => {
  assert.deepEqual(validateSourceDigestArtifactJson(["not", "a", "record"]), [
    "Source Digest artifactJson must be an object (received an array).",
  ]);
  assert.deepEqual(validateSourceFormulaLedgerArtifactJson("not a record"), [
    "Source Formula Ledger artifactJson must be an object (received string).",
  ]);

  const digest = completeDigest();
  digest.coverage = ["not", "a", "record"];
  const issues = validateSourceDigestArtifactJson(digest, { expectedChunkIds });
  assert.ok(issues.includes("coverage must be an object."));
});

test("source calibration provenance accepts multiple bidirectionally linked authorities", () => {
  const digest = calibratedDigest();
  const ledger = calibratedLedger();

  assert.deepEqual(validateSourceDigestArtifactJson(digest, { expectedChunkIds }), []);
  assert.deepEqual(validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds }), []);
  assert.deepEqual(
    collectSourceReadyPrerequisiteIssues({
      paths: completeSourcePaths(),
      sourceDigestJson: digest,
      sourceFormulaLedgerJson: ledger,
      expectedChunkIds,
    }),
    [],
  );
});

test("source calibration provenance fields are mandatory even when no calibration applies", () => {
  const digest = completeDigest();
  delete digest.calibrationAndInferenceAudit;
  const ledger = completeLedger();
  delete ledger.calibrationAndInferenceProvenance;

  assert.ok(
    validateSourceDigestArtifactJson(digest, { expectedChunkIds })
      .includes("calibrationAndInferenceAudit must be an object."),
  );
  assert.ok(
    validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds })
      .includes("calibrationAndInferenceProvenance must be an array."),
  );
});

test("missing calibration authority must be tagged in unresolvedMaterial", () => {
  const ledger = calibratedLedger();
  const provenance = (ledger.calibrationAndInferenceProvenance as Array<Record<string, unknown>>)[0]!;
  const dimensions = provenance.authorityDimensions as Record<string, Record<string, unknown>>;
  dimensions.parameterUncertaintyAndCovariance = {
    sourceStatus: "absent",
    sourceLocation: "not stated in the reviewed source",
    detail: "The source reports no parameter uncertainty or covariance.",
    unresolvedMaterialTag:
      "calibration-authority:calibration-main:parameterUncertaintyAndCovariance",
  };

  const missingIssues = validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds });
  assert.ok(missingIssues.some((issue) =>
    /coverage\.unresolvedMaterial must contain \[calibration-authority:calibration-main:parameterUncertaintyAndCovariance\]/.test(issue)
  ));

  (ledger.coverage as Record<string, unknown>).unresolvedMaterial = [
    "[calibration-authority:calibration-main:parameterUncertaintyAndCovariance] The source reports no parameter uncertainty or covariance.",
  ];
  assert.deepEqual(validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds }), []);
});

test("calibrated values cannot be promoted beyond source baseline or unconditional extrapolation", () => {
  const ledger = calibratedLedger();
  const parameter = (ledger.parametersAndQuantities as Array<Record<string, unknown>>)[0]!;
  const provenance = (ledger.calibrationAndInferenceProvenance as Array<Record<string, unknown>>)[0]!;
  parameter.sourceAuthorityRole = "source_exact_definition";
  parameter.extrapolationUse = "not_applicable";
  provenance.sourceAuthorityRole = "source_reported_result";
  provenance.extrapolationUse = "not_applicable";

  const issues = validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds });
  assert.ok(issues.some((issue) =>
    /parametersAndQuantities\[0\]\.sourceAuthorityRole must be source_reported_baseline/.test(issue)
  ));
  assert.ok(issues.some((issue) =>
    /parametersAndQuantities\[0\]\.extrapolationUse must be conditional/.test(issue)
  ));
  assert.ok(issues.some((issue) =>
    /calibrationAndInferenceProvenance\[0\]\.sourceAuthorityRole must be source_reported_baseline/.test(issue)
  ));
  assert.ok(issues.some((issue) =>
    /calibrationAndInferenceProvenance\[0\]\.extrapolationUse must be conditional/.test(issue)
  ));
});

test("calibration provenance links must agree in both directions", () => {
  const ledger = calibratedLedger();
  const parameter = (ledger.parametersAndQuantities as Array<Record<string, unknown>>)[0]!;
  const provenance = (ledger.calibrationAndInferenceProvenance as Array<Record<string, unknown>>)[0]!;
  provenance.parameterIds = [];
  provenance.dependentQuantityOrStatementIds = ["quantity-prediction"];
  parameter.provenanceIds = ["calibration-main", "missing-provenance"];

  const issues = validateSourceFormulaLedgerArtifactJson(ledger, { expectedChunkIds });
  assert.ok(issues.some((issue) =>
    /parametersAndQuantities\[0\]\.provenanceIds\[0\].*not mirrored.*calibration-main\.parameterIds/.test(issue)
  ));
  assert.ok(issues.some((issue) =>
    /parametersAndQuantities\[0\]\.provenanceIds\[1\] references unknown id missing-provenance/.test(issue)
  ));
  assert.ok(issues.some((issue) =>
    /statementsAndConstraints\[0\]\.provenanceIds\[0\].*not mirrored.*calibration-main\.dependentQuantityOrStatementIds/.test(issue)
  ));
});

test("Source-ready detects Digest and Ledger calibration applicability drift", () => {
  const issues = collectSourceReadyPrerequisiteIssues({
    paths: completeSourcePaths(),
    sourceDigestJson: completeDigest(),
    sourceFormulaLedgerJson: calibratedLedger(),
    expectedChunkIds,
  });

  assert.ok(issues.some((issue) =>
    /Source Digest says not_applicable but Source Formula Ledger contains provenance records/.test(issue)
  ));
});

test("Source-ready prerequisite requires both complete three-file representations", () => {
  const issues = collectSourceReadyPrerequisiteIssues({
    paths: {
      sourceDigestMarkdownPath: "source-resolution/source_digest.tex",
      sourceDigestJsonPath: "source-resolution/source_digest.json",
      sourceDigestPdfPath: "source-resolution/source_digest.pdf",
      sourceFormulaLedgerJsonPath: "source-formula-ledger/source_formula_ledger.json",
    },
    sourceDigestJson: completeDigest(),
    sourceFormulaLedgerJson: completeLedger(),
    expectedChunkIds,
  });

  assert.ok(issues.includes("Source Formula Ledger TeX path is missing."));
  assert.ok(issues.includes("Source Formula Ledger PDF path is missing."));
});

test("Source-ready prerequisite accepts a structurally complete, fully covered bundle", () => {
  assert.deepEqual(
    collectSourceReadyPrerequisiteIssues({
      paths: completeSourcePaths(),
      sourceDigestJson: completeDigest(),
      sourceFormulaLedgerJson: completeLedger(),
      expectedChunkIds,
    }),
    [],
  );
});

test("Source-ready prerequisite rejects structurally valid incomplete_source authority", () => {
  const digest = completeDigest();
  digest.status = "incomplete_source";
  (digest.coverage as Record<string, unknown>).unresolvedMaterial = ["Appendix source is unavailable."];
  const ledger = completeLedger();
  ledger.status = "incomplete_source";
  (ledger.coverage as Record<string, unknown>).unresolvedMaterial = ["One source symbol remains undefined."];

  const issues = collectSourceReadyPrerequisiteIssues({
    paths: completeSourcePaths(),
    sourceDigestJson: digest,
    sourceFormulaLedgerJson: ledger,
    expectedChunkIds,
  });

  assert.ok(issues.some((issue) => /Source Digest JSON: status must be complete before Literature Survey/i.test(issue)));
  assert.ok(issues.some((issue) => /Source Formula Ledger JSON: status must be complete before Literature Survey/i.test(issue)));
});

test("Source-ready prerequisite permits recorded unresolved material when authority status is complete", () => {
  const digest = completeDigest();
  (digest.coverage as Record<string, unknown>).unresolvedMaterial = ["A scientific unknown remains explicit."];
  const ledger = completeLedger();
  (ledger.coverage as Record<string, unknown>).unresolvedMaterial = ["EPS rendering was not audited."];

  assert.deepEqual(
    collectSourceReadyPrerequisiteIssues({
      paths: completeSourcePaths(),
      sourceDigestJson: digest,
      sourceFormulaLedgerJson: ledger,
      expectedChunkIds,
    }),
    [],
  );
});
