type Json = Record<string, unknown>;
const AUTHOR = "<author>";
const strings = () => [AUTHOR];
const fields = (...keys: string[]): Json => Object.fromEntries(keys.map(key => [key, AUTHOR]));
const rec = (value: unknown) => value as Json;
const without = (value: unknown, ...keys: string[]): Json => Object.fromEntries(Object.entries(rec(value)).filter(([key]) => !keys.includes(key)));
const dimensions = ["objectiveFunction", "dataSelectionAndRange", "weightingAndErrorModel", "optimizerAndHyperparameters",
  "initializationBoundsAndConvergence", "parameterUncertaintyAndCovariance"];
function calibrationTagGuidance(): Json {
  return {
    groupBinding: "CURRENT_GROUP_ID means the complete id of the SAME calibrationAndInferenceProvenance array entry, including its source chunk id and every local suffix. Copy that id exactly into each tag; do not shorten it, use another group's id, or substitute the Digest namespace 'digest'.",
    sourceStatusRule: {
      partialOrAbsent: "Only for sourceStatus=partial or absent, use the matching path below with CURRENT_GROUP_ID substituted. The field holds the unbracketed tag; coverage.unresolvedMaterial must contain a string with that exact tag in square brackets, plus your actual limitation.",
      present: "For sourceStatus=present, unresolvedMaterialTag must be the empty string \"\", not a missing-authority tag. Preserve the scientific status, sourceLocation and detail; never change a status or erase a real gap to avoid a tag requirement.",
    },
    pathsForPartialOrAbsent: Object.fromEntries(dimensions.map(dimension => [
      `/calibrationAndInferenceProvenance/*/authorityDimensions/${dimension}/unresolvedMaterialTag`,
      `calibration-authority:<CURRENT_GROUP_ID>:${dimension}`,
    ])),
    symbolicExample: {
      instruction: "Notation only, not supplied IDs or scientific findings. If the current group id were <CHUNK>__<GROUP> and its objectiveFunction were assessed partial/absent, the substitution would be:",
      currentGroupId: "<CHUNK>__<GROUP>",
      unresolvedMaterialTag: "calibration-authority:<CHUNK>__<GROUP>:objectiveFunction",
      coverageUnresolvedMaterialEntry: "[calibration-authority:<CHUNK>__<GROUP>:objectiveFunction] <authored limitation>",
    },
    digestBoundary: "calibration-authority:digest:DIMENSION belongs to the Digest-level audit, not a Ledger group's unresolvedMaterialTag, and cannot satisfy that group's coverage mirror. Do not rewrite accepted Digest records. An applicable Digest requires real groups; unclear does not prove a group exists. If unclear and no groups are identified, retain the unresolved assessment and every already-declared Digest bracketed tag in coverage.unresolvedMaterial; never invent a fit or retag those historical findings as a fabricated group.",
  };
}

/** Request-only wire shapes: actual arrays/objects with no selected scientific values.
 * Descriptive vocabulary and rules live outside the envelope. This is not a new
 * response schema, validator, materializer or pre-authored scientific answer.
 */
export function sourceAuthoringTemplate(stageId: string, exactTex: boolean, descriptive: Json, legacyEnvelope: Json): {
  envelope: Json; fieldGuidance: Json;
} {
  if (!["source_resolution_digest", "source_formula_ledger"].includes(stageId)) throw new Error("Typed Source authoring is restricted to Digest and Ledger.");
  const digest = stageId === "source_resolution_digest";
  const annotation = () => ({ ...fields("sourceLocation", "role", "executableStatus"), symbols: [], missingItems: [] });
  const quantityAuthority = () => fields("computationalUse", "sourceProvenanceClass", "sourceAuthorityRole", "extrapolationUse");
  const content: Json = digest ? {
    ...fields("status", "conciseSummary", "sourceRepresentation"),
    mainQuestions: strings(), sourceClaims: strings(), reusableInputs: strings(), formulaLedgerPriorities: strings(),
    dataAndValidationAnchors: strings(), limitationsAndUnknowns: strings(),
    coverage: { reviewedChunkIds: strings(), sourceMaterialReviewed: strings(), unresolvedMaterial: strings() },
    calibrationAndInferenceAudit: { applicability: AUTHOR, sourceSignals: strings(), missingAuthorityDimensions: strings(), downstreamDisposition: AUTHOR },
  } : {
    status: AUTHOR, sourceRepresentations: strings(), coverage: { reviewedChunkIds: strings(), reviewedMaterial: strings(), unresolvedMaterial: strings() },
    equations: [{ ...(exactTex ? fields("templateId") : fields("id", "sourceFaithfulExpression")), ...annotation() }],
    inlineMathEntries: exactTex ? [{ templateId: AUTHOR, ...annotation() }] : [],
    parametersAndQuantities: [{ ...fields("id", "sourceLocation", "symbol", "valueOrExpression", "role"), ...quantityAuthority() }],
    statementsAndConstraints: [fields("id", "sourceLocation", "statement", "classification", "downstreamSensitivityCheck")],
    reportedTables: [{ ...fields("id", "sourceLocation", "title"), columns: [fields("id", "label")],
      rows: [{ ...fields("id", "sourceLocation", "role"), ...quantityAuthority(), cells: [fields("columnId", "valueOrExpression")] }] }],
    calibrationAndInferenceProvenance: [{ ...fields("id", "methodType", "sourceLocation", "sourceAuthorityRole", "extrapolationUse"),
      parameterIds: strings(), dependentQuantityOrStatementIds: strings(),
      authorityDimensions: Object.fromEntries(dimensions.map(key => [key, fields("sourceStatus", "sourceLocation", "detail", "unresolvedMaterialTag")])) }],
    baselineReproducibility: { status: AUTHOR, reasons: strings(), missingRequirements: strings() },
    sourceConsistencyFindings: [{ ...fields("id", "classification", "finding"), sourceLocations: strings() }], downstreamUseRules: strings(),
  };
  const envelope: Json = {
    schemaVersion: legacyEnvelope.schemaVersion, stageId, disposition: AUTHOR, artifacts: [{ kind: stageId, content }],
    decision: { summary: AUTHOR, evidenceIds: strings(), readArtifactIds: strings(), unresolvedIssues: strings(), blockingIssues: strings(),
      reviewStatus: AUTHOR, remainingClaims: AUTHOR, remainingContribution: AUTHOR },
  };
  const fieldGuidance: Json = {
    templateKind: "source_field_guidance_not_response_fields",
    usage: "Wire shape only: replace <author> with authored values or exact IDs. A sample array item denotes type, not required/nonempty/fixed-one cardinality; use actual evidence and coverage counts. Empty symbols/missingItems arrays are containers, not no-gap findings. Required prose/identities are nonempty; field-specific empty-string rules still apply. For retry/closure use artifacts:[]. Never return fieldGuidance, rule, shape, equationFields, binding, links or tags as scientific fields.",
    paths: "Content paths are relative to artifacts[i].content; decision paths are relative to the root. Guidance is not part of the answer.",
    "/disposition": "Select one of dispositionRules.allowedDispositions under its unchanged scientific conditions.",
    "/decision/reviewStatus": rec(legacyEnvelope.decision).reviewStatus,
    "/decision/remainingClaims and /decision/remainingContribution": rec(legacyEnvelope.decision).remainingClaims,
    contentFields: {
      "/status": descriptive.status,
      "/coverage/reviewedChunkIds": rec(descriptive.coverage).reviewedChunkIds,
      ...(digest ? {
        "/conciseSummary": descriptive.conciseSummary, "/sourceRepresentation": descriptive.sourceRepresentation,
        "/calibrationAndInferenceAudit": descriptive.calibrationAndInferenceAudit,
      } : {
        "/equations": descriptive.equations,
        "/inlineMathEntries": exactTex
          ? `${String(descriptive.inlineMathEntries)} Each occurrence also needs authored sourceLocation, role, executableStatus, symbols and missingItems as shown; templateId alone does not satisfy those authoring requirements. Exact source text, occurrence ids and offsets are joined mechanically, not re-authored.`
          : "This primary representation is plain text, not original TeX. No exact inline-template annotation is requested; the empty array is a structural placeholder, not a claim that no mathematical notation exists. Never invent original TeX or templateId values.",
        "/equations/* and /inlineMathEntries/*": { executableStatus: rec(descriptive.equationFields).executableStatus,
          templateId: exactTex ? "Use the exact supplied display/inline template id in source order, once per required occurrence. Do not copy full original TeX or engine-joined occurrence fields."
            : "No templateId or sourceExactTex in plain-text equation entries. Author the chunk-qualified id, sourceLocation and sourceFaithfulExpression instead.",
          symbols: "Array of authored symbol annotations under the existing contract; the empty shape example is not an absence finding.",
          missingItems: "Array of actual authored gaps; empty only when your assessment finds none." },
        "/parametersAndQuantities/*": without(descriptive.parametersAndQuantities, "shape"),
        "/statementsAndConstraints/*": descriptive.statementsAndConstraints,
        "/reportedTables/*": { rule: rec(descriptive.reportedTables).rule,
          presence: "Source-reported tables only. [] is permitted after assessment finds none; do not guess absence." },
        "/calibrationAndInferenceProvenance/*": { ...without(descriptive.calibrationAndInferenceProvenance, "shape", "tags"), tags: calibrationTagGuidance() },
        "/baselineReproducibility": descriptive.baselineReproducibility,
        "/sourceConsistencyFindings/*": descriptive.sourceConsistencyFindings,
        identifiers: "Parameter, statement, table, table-row and calibration-provenance group ids must each include exactly one supplied source chunk id and be globally unique. Table-column ids are unique within their table; cells refer to columnId. Do not substitute the Digest tag label 'digest' for a chunk-qualified provenance group id.",
      }),
    },
  };
  return { envelope, fieldGuidance };
}
