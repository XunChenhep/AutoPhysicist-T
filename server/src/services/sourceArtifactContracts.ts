import {
  deriveSourceFormulaLedgerEffectiveExecutableStatus,
} from "./sourceFormulaLedgerFidelity.js";

type JsonRecord = Record<string, unknown>;

const SOURCE_PARAMETER_PROVENANCE_CLASSES = new Set([
  "fixed_or_defined",
  "calibrated",
  "inferred",
  "derived_from_calibrated_inputs",
  "reported_result",
  "unresolved",
]);
const SOURCE_PARAMETER_AUTHORITY_ROLES = new Set([
  "source_exact_definition",
  "source_reported_baseline",
  "source_reported_result",
  "unresolved",
]);
const SOURCE_EXTRAPOLATION_USE_VALUES = new Set([
  "not_applicable",
  "conditional",
  "unavailable",
]);
const SOURCE_COMPUTATIONAL_USE_VALUES = new Set([
  "direct",
  "conditional",
  "unavailable",
]);
const SOURCE_FORMULA_LEDGER_EXECUTABLE_STATUS_VALUES = new Set([
  "executable",
  "partial",
  "formula_family",
  "unreadable",
]);
const SOURCE_FORMULA_LEDGER_INLINE_DELIMITER_KINDS = new Set([
  "inline-parentheses",
  "inline-dollar",
]);
const SOURCE_BASELINE_REPRODUCIBILITY_VALUES = new Set([
  "reproducible",
  "partial",
  "not_reproducible",
  "not_applicable",
]);
const SOURCE_CONSISTENCY_FINDING_VALUES = new Set([
  "consistent",
  "contradiction",
  "arithmetic_mismatch",
  "symbol_collision",
  "unresolved",
]);
const CALIBRATION_INFERENCE_METHOD_TYPES = new Set([
  "calibration",
  "fit",
  "optimization",
  "inference",
  "estimation",
  "regression",
  "other",
]);
const CALIBRATION_INFERENCE_SOURCE_STATUS_VALUES = new Set([
  "present",
  "partial",
  "absent",
]);
const CALIBRATION_INFERENCE_DIMENSIONS = [
  "objectiveFunction",
  "dataSelectionAndRange",
  "weightingAndErrorModel",
  "optimizerAndHyperparameters",
  "initializationBoundsAndConvergence",
  "parameterUncertaintyAndCovariance",
] as const;
const CALIBRATION_INFERENCE_DEPENDENT_PARAMETER_CLASSES = new Set([
  "calibrated",
  "inferred",
  "derived_from_calibrated_inputs",
]);
const SOURCE_DIGEST_CALIBRATION_APPLICABILITY_VALUES = new Set([
  "applicable",
  "not_applicable",
  "unclear",
]);
const SOURCE_DIGEST_CALIBRATION_DISPOSITION_VALUES = new Set([
  "source_reported_baseline_with_conditional_extrapolation",
  "not_applicable",
]);

export interface SourceCoverageValidationOptions {
  expectedChunkIds?: readonly string[];
  coverageLabel?: string;
  requireChunkQualifiedIds?: boolean;
  /** Require engine-materialized fields that legacy canonical artifacts may omit. */
  requireMaterializedFields?: boolean;
}

function validateChunkQualifiedGlobalIds(
  artifact: JsonRecord,
  options: SourceCoverageValidationOptions,
  issues: string[],
): void {
  if (!options.requireChunkQualifiedIds) return;
  const expectedChunkIds = options.expectedChunkIds?.map(compact).filter(Boolean) ?? [];
  if (!expectedChunkIds.length) return;

  const seenIds = new Map<string, string>();
  let previousEquationChunkIndex = -1;
  const registerId = (value: unknown, entryPath: string, equation: boolean): void => {
    const id = compact(asRecord(value)?.id);
    if (!id) return;
    const matchingChunkIds = expectedChunkIds.filter((chunkId) => id.includes(chunkId));
    if (matchingChunkIds.length !== 1) {
      issues.push(
        `${entryPath} must include exactly one expected source chunk id (${expectedChunkIds.join(", ")}).`,
      );
    }
    if (equation && matchingChunkIds.length === 1) {
      const chunkIndex = expectedChunkIds.indexOf(matchingChunkIds[0]!);
      if (chunkIndex < previousEquationChunkIndex) {
        issues.push(
          `${entryPath} is out of global source chunk order; equations must preserve the expected chunk sequence ${expectedChunkIds.join(", ")}.`,
        );
      } else {
        previousEquationChunkIndex = chunkIndex;
      }
    }
    const earlierPath = seenIds.get(id);
    if (earlierPath) {
      issues.push(`${entryPath} repeats global id ${id} first used at ${earlierPath}.`);
    } else {
      seenIds.set(id, entryPath);
    }
  };
  for (const field of [
    "equations",
    "inlineMathEntries",
    "parametersAndQuantities",
    "statementsAndConstraints",
    "reportedTables",
    "calibrationAndInferenceProvenance",
  ]) {
    const values = Array.isArray(artifact[field]) ? artifact[field] as unknown[] : [];
    values.forEach((value, index) => {
      const entryPath = `${field}[${index}].id`;
      registerId(value, entryPath, field === "equations");
      if (field !== "reportedTables") return;
      const rows = Array.isArray(asRecord(value)?.rows) ? asRecord(value)!.rows as unknown[] : [];
      rows.forEach((row, rowIndex) => {
        registerId(row, `reportedTables[${index}].rows[${rowIndex}].id`, false);
      });
    });
  }
}

function validateParsedTexCommandEscaping(
  value: unknown,
  fieldPath: string,
  issues: string[],
): void {
  if (typeof value !== "string" || !value.trim()) return;

  // JSON transport escaping must be gone by the time artifactJson reaches this
  // validator. A TeX command has one leading slash; any preceding row-break
  // pairs therefore leave an odd-length slash run before the command name.
  // Reject over-escaped values and let the API repair call author a corrected
  // artifact. Local code must never rewrite scientific formula content.
  for (const match of value.matchAll(/\\+(?=[A-Za-z@])/g)) {
    if ((match[0]?.length ?? 0) % 2 === 0) {
      issues.push(
        `${fieldPath} contains a TeX command with JSON over-escaping after parsing; every TeX command must have exactly one leading backslash (apart from complete row-break pairs before it).`,
      );
      break;
    }
  }

  if ([...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint === 8 || codePoint === 12;
  })) {
    issues.push(
      `${fieldPath} contains a JSON control-character escape where source-faithful TeX was required.`,
    );
  }
}

export interface SourceReadyArtifactPaths {
  sourceDigestMarkdownPath?: string;
  sourceDigestJsonPath?: string;
  sourceDigestPdfPath?: string;
  sourceFormulaLedgerMarkdownPath?: string;
  sourceFormulaLedgerJsonPath?: string;
  sourceFormulaLedgerPath?: string;
}

export interface SourceReadyPrerequisiteInput {
  paths: SourceReadyArtifactPaths;
  sourceDigestJson?: JsonRecord;
  sourceFormulaLedgerJson?: JsonRecord;
  expectedChunkIds?: readonly string[];
}

function asRecord(value: unknown): JsonRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : undefined;
}

function compact(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function describeReceivedValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  return typeof value;
}

// pathPrefix defaults to "" so every existing call renders a byte-identical message. It exists
// so a check inside a per-entry loop can name the entry it failed on: the issue lists are
// de-duplicated with a Set, which silently collapses N identical index-less messages into one
// and hides how many entries are actually broken.
function requireString(record: JsonRecord, field: string, issues: string[], pathPrefix = ""): void {
  if (!compact(record[field])) {
    issues.push(`${pathPrefix}${field} must be a non-empty string.`);
  }
}

function requireArray(record: JsonRecord, field: string, issues: string[], pathPrefix = ""): unknown[] {
  const value = record[field];
  if (!Array.isArray(value)) {
    issues.push(`${pathPrefix}${field} must be an array.`);
    return [];
  }
  return value;
}

function requireStringArray(record: JsonRecord, field: string, issues: string[], pathPrefix = ""): string[] {
  const values = requireArray(record, field, issues, pathPrefix);
  const invalidIndexes = values.flatMap((value, index) => compact(value) ? [] : [index]);
  if (invalidIndexes.length) {
    issues.push(`${pathPrefix}${field} must contain only non-empty strings; invalid indexes: ${invalidIndexes.join(", ")}.`);
  }
  return values.map(compact).filter(Boolean);
}

function validateUniqueIds(
  values: unknown[],
  field: string,
  issues: string[],
  requiredFields: readonly string[],
): void {
  const seen = new Set<string>();
  values.forEach((value, index) => {
    const record = asRecord(value);
    if (!record) {
      issues.push(`${field}[${index}] must be an object.`);
      return;
    }
    const id = compact(record.id);
    if (!id) {
      issues.push(`${field}[${index}].id must be a non-empty stable identifier.`);
    } else if (seen.has(id)) {
      // Index-bearing so three entries sharing one id survive the Set de-duplication as
      // three distinct reports instead of collapsing into one anonymous message.
      issues.push(`${field}[${index}] repeats id ${id} (first seen earlier).`);
    } else {
      seen.add(id);
    }
    for (const requiredField of requiredFields) {
      if (!compact(record[requiredField])) {
        issues.push(`${field}[${index}].${requiredField} must be a non-empty string.`);
      }
    }
  });
}

function reportDuplicateStrings(values: string[], field: string, issues: string[]): void {
  const seen = new Set<string>();
  values.forEach((value, index) => {
    if (seen.has(value)) {
      issues.push(`${field}[${index}] repeats ${value} (first seen earlier).`);
    } else {
      seen.add(value);
    }
  });
}

function validateLedgerExecutableStatus(
  record: JsonRecord,
  prefix: string,
  options: SourceCoverageValidationOptions,
  issues: string[],
): void {
  const declaredStatus = compact(record.executableStatus);
  if (!SOURCE_FORMULA_LEDGER_EXECUTABLE_STATUS_VALUES.has(declaredStatus)) {
    issues.push(
      `${prefix}executableStatus must be executable, partial, formula_family, or unreadable.`,
    );
  }
  const expectedEffectiveStatus = deriveSourceFormulaLedgerEffectiveExecutableStatus(
    record.executableStatus,
    record.missingItems,
  );
  const receivedEffectiveStatus = compact(record.effectiveExecutableStatus);
  if (!receivedEffectiveStatus) {
    if (options.requireMaterializedFields) {
      issues.push(`${prefix}effectiveExecutableStatus must be engine-materialized.`);
    }
    return;
  }
  if (receivedEffectiveStatus !== expectedEffectiveStatus) {
    issues.push(
      `${prefix}effectiveExecutableStatus must equal ${expectedEffectiveStatus || "the declared executableStatus"}; local code preserves the declaration and only demotes executable to partial when missingItems is non-empty.`,
    );
  }
}

function validateSourceFormulaLedgerInlineMathEntries(
  artifact: JsonRecord,
  options: SourceCoverageValidationOptions,
  issues: string[],
): unknown[] {
  if (artifact.inlineMathEntries === undefined) return [];
  const entries = requireArray(artifact, "inlineMathEntries", issues);
  validateUniqueIds(entries, "inlineMathEntries", issues, [
    "sourceChunkId",
    "delimiterKind",
    "sourcePartPath",
    "sourceLocation",
    "sourceExactTex",
    "role",
    "executableStatus",
  ]);
  entries.forEach((value, index) => {
    const entry = asRecord(value);
    if (!entry) return;
    const prefix = `inlineMathEntries[${index}].`;
    if (!SOURCE_FORMULA_LEDGER_INLINE_DELIMITER_KINDS.has(compact(entry.delimiterKind))) {
      issues.push(`${prefix}delimiterKind must be inline-parentheses or inline-dollar.`);
    }
    if (!Number.isInteger(entry.inlineIndexInChunk) || Number(entry.inlineIndexInChunk) < 1) {
      issues.push(`${prefix}inlineIndexInChunk must be a positive integer.`);
    }
    if (!Number.isInteger(entry.sourceStartOffset) || Number(entry.sourceStartOffset) < 0) {
      issues.push(`${prefix}sourceStartOffset must be a non-negative integer.`);
    }
    if (!Number.isInteger(entry.sourceEndOffset) || Number(entry.sourceEndOffset) < 0) {
      issues.push(`${prefix}sourceEndOffset must be a non-negative integer.`);
    } else if (
      Number.isInteger(entry.sourceStartOffset) &&
      Number(entry.sourceEndOffset) < Number(entry.sourceStartOffset)
    ) {
      issues.push(`${prefix}sourceEndOffset must not precede sourceStartOffset.`);
    }
    validateParsedTexCommandEscaping(entry.sourceExactTex, `${prefix}sourceExactTex`, issues);
    requireArray(entry, "symbols", issues, prefix);
    requireArray(entry, "missingItems", issues, prefix);
    validateLedgerExecutableStatus(entry, prefix, options, issues);
  });
  return entries;
}

function validateSourceFormulaLedgerReportedTables(
  artifact: JsonRecord,
  issues: string[],
): unknown[] {
  if (artifact.reportedTables === undefined) return [];
  const tables = requireArray(artifact, "reportedTables", issues);
  validateUniqueIds(tables, "reportedTables", issues, ["sourceLocation", "title"]);
  const globalRowIds = new Map<string, string>();
  tables.forEach((value, tableIndex) => {
    const table = asRecord(value);
    if (!table) return;
    const tablePrefix = `reportedTables[${tableIndex}].`;
    const columns = requireArray(table, "columns", issues, tablePrefix);
    if (!columns.length) issues.push(`${tablePrefix}columns must not be empty.`);
    const columnIds: string[] = [];
    columns.forEach((columnValue, columnIndex) => {
      const column = asRecord(columnValue);
      const columnPrefix = `${tablePrefix}columns[${columnIndex}].`;
      if (!column) {
        issues.push(`${tablePrefix}columns[${columnIndex}] must be an object.`);
        return;
      }
      requireString(column, "id", issues, columnPrefix);
      requireString(column, "label", issues, columnPrefix);
      const columnId = compact(column.id);
      if (columnId) columnIds.push(columnId);
    });
    reportDuplicateStrings(columnIds, `${tablePrefix}columns.id`, issues);
    const expectedColumnIds = new Set(columnIds);

    const rows = requireArray(table, "rows", issues, tablePrefix);
    rows.forEach((rowValue, rowIndex) => {
      const row = asRecord(rowValue);
      const rowPrefix = `${tablePrefix}rows[${rowIndex}].`;
      if (!row) {
        issues.push(`${tablePrefix}rows[${rowIndex}] must be an object.`);
        return;
      }
      for (const field of [
        "id",
        "sourceLocation",
        "role",
        "computationalUse",
        "sourceProvenanceClass",
        "sourceAuthorityRole",
        "extrapolationUse",
      ]) {
        requireString(row, field, issues, rowPrefix);
      }
      const rowId = compact(row.id);
      if (rowId) {
        const earlierPath = globalRowIds.get(rowId);
        if (earlierPath) {
          issues.push(`${rowPrefix}id repeats global reported-table row id ${rowId} first used at ${earlierPath}.`);
        } else {
          globalRowIds.set(rowId, `${rowPrefix}id`);
        }
      }
      if (!SOURCE_COMPUTATIONAL_USE_VALUES.has(compact(row.computationalUse))) {
        issues.push(`${rowPrefix}computationalUse must be direct, conditional, or unavailable.`);
      }
      if (!SOURCE_PARAMETER_PROVENANCE_CLASSES.has(compact(row.sourceProvenanceClass))) {
        issues.push(
          `${rowPrefix}sourceProvenanceClass must be fixed_or_defined, calibrated, inferred, derived_from_calibrated_inputs, reported_result, or unresolved.`,
        );
      }
      if (!SOURCE_PARAMETER_AUTHORITY_ROLES.has(compact(row.sourceAuthorityRole))) {
        issues.push(
          `${rowPrefix}sourceAuthorityRole must be source_exact_definition, source_reported_baseline, source_reported_result, or unresolved.`,
        );
      }
      if (!SOURCE_EXTRAPOLATION_USE_VALUES.has(compact(row.extrapolationUse))) {
        issues.push(`${rowPrefix}extrapolationUse must be not_applicable, conditional, or unavailable.`);
      }
      requireStringArray(row, "provenanceIds", issues, rowPrefix);

      const cells = requireArray(row, "cells", issues, rowPrefix);
      const cellColumnIds: string[] = [];
      cells.forEach((cellValue, cellIndex) => {
        const cell = asRecord(cellValue);
        const cellPrefix = `${rowPrefix}cells[${cellIndex}].`;
        if (!cell) {
          issues.push(`${rowPrefix}cells[${cellIndex}] must be an object.`);
          return;
        }
        if (Object.prototype.hasOwnProperty.call(cell, "id")) {
          issues.push(`${cellPrefix}id is forbidden; the stable scientific identity belongs to the table row.`);
        }
        requireString(cell, "columnId", issues, cellPrefix);
        const columnId = compact(cell.columnId);
        if (columnId) {
          cellColumnIds.push(columnId);
          if (!expectedColumnIds.has(columnId)) {
            issues.push(`${cellPrefix}columnId references unknown column ${columnId}.`);
          }
        }
        if (!Object.prototype.hasOwnProperty.call(cell, "valueOrExpression")) {
          issues.push(`${cellPrefix}valueOrExpression is required.`);
        } else if (
          typeof cell.valueOrExpression === "object" && cell.valueOrExpression !== null
        ) {
          issues.push(`${cellPrefix}valueOrExpression must be a scalar value.`);
        }
      });
      reportDuplicateStrings(cellColumnIds, `${rowPrefix}cells.columnId`, issues);
      const missingColumnIds = columnIds.filter((columnId) => !cellColumnIds.includes(columnId));
      if (missingColumnIds.length) {
        issues.push(`${rowPrefix}cells is missing columns: ${missingColumnIds.join(", ")}.`);
      }
    });
  });
  return tables;
}

function validateSourceFormulaLedgerReproducibilityAndConsistency(
  artifact: JsonRecord,
  options: SourceCoverageValidationOptions,
  issues: string[],
): void {
  const baseline = asRecord(artifact.baselineReproducibility);
  if (!baseline) {
    if (options.requireMaterializedFields) {
      issues.push("baselineReproducibility must be an object in a current materialized Ledger.");
    }
  } else {
    if (!SOURCE_BASELINE_REPRODUCIBILITY_VALUES.has(compact(baseline.status))) {
      issues.push(
        "baselineReproducibility.status must be reproducible, partial, not_reproducible, or not_applicable.",
      );
    }
    requireStringArray(baseline, "reasons", issues, "baselineReproducibility.");
    requireStringArray(baseline, "missingRequirements", issues, "baselineReproducibility.");
  }

  if (artifact.sourceConsistencyFindings === undefined) {
    if (options.requireMaterializedFields) {
      issues.push("sourceConsistencyFindings must be an array in a current materialized Ledger.");
    }
    return;
  }
  const findings = requireArray(artifact, "sourceConsistencyFindings", issues);
  validateUniqueIds(findings, "sourceConsistencyFindings", issues, [
    "classification",
    "finding",
  ]);
  findings.forEach((value, index) => {
    const finding = asRecord(value);
    if (!finding) return;
    const prefix = `sourceConsistencyFindings[${index}].`;
    if (!SOURCE_CONSISTENCY_FINDING_VALUES.has(compact(finding.classification))) {
      issues.push(
        `${prefix}classification must be consistent, contradiction, arithmetic_mismatch, symbol_collision, or unresolved.`,
      );
    }
    requireStringArray(finding, "sourceLocations", issues, prefix);
  });
}

function validateSourceDigestCalibrationAudit(
  artifact: JsonRecord,
  unresolvedMaterial: string[],
  issues: string[],
): void {
  const audit = asRecord(artifact.calibrationAndInferenceAudit);
  if (!audit) {
    issues.push("calibrationAndInferenceAudit must be an object.");
    return;
  }

  const applicability = compact(audit.applicability);
  if (!SOURCE_DIGEST_CALIBRATION_APPLICABILITY_VALUES.has(applicability)) {
    issues.push("calibrationAndInferenceAudit.applicability must be applicable, not_applicable, or unclear.");
  }
  const sourceSignals = requireStringArray(
    audit,
    "sourceSignals",
    issues,
    "calibrationAndInferenceAudit.",
  );
  reportDuplicateStrings(
    sourceSignals,
    "calibrationAndInferenceAudit.sourceSignals",
    issues,
  );
  const missingDimensions = requireStringArray(
    audit,
    "missingAuthorityDimensions",
    issues,
    "calibrationAndInferenceAudit.",
  );
  reportDuplicateStrings(
    missingDimensions,
    "calibrationAndInferenceAudit.missingAuthorityDimensions",
    issues,
  );
  const validDimensions = new Set<string>(CALIBRATION_INFERENCE_DIMENSIONS);
  missingDimensions.forEach((dimension, index) => {
    if (!validDimensions.has(dimension)) {
      issues.push(
        `calibrationAndInferenceAudit.missingAuthorityDimensions[${index}] contains unknown dimension ${dimension}.`,
      );
      return;
    }
    const expectedTag = `calibration-authority:digest:${dimension}`;
    if (!unresolvedMaterial.some((item) => item.includes(`[${expectedTag}]`))) {
      issues.push(
        `coverage.unresolvedMaterial must contain [${expectedTag}] for missing calibration/inference authority.`,
      );
    }
  });

  const downstreamDisposition = compact(audit.downstreamDisposition);
  if (!SOURCE_DIGEST_CALIBRATION_DISPOSITION_VALUES.has(downstreamDisposition)) {
    issues.push(
      "calibrationAndInferenceAudit.downstreamDisposition must be source_reported_baseline_with_conditional_extrapolation or not_applicable.",
    );
  }
  if (applicability === "not_applicable") {
    if (sourceSignals.length) {
      issues.push(
        "calibrationAndInferenceAudit.sourceSignals must be empty when applicability is not_applicable.",
      );
    }
    if (missingDimensions.length) {
      issues.push(
        "calibrationAndInferenceAudit.missingAuthorityDimensions must be empty when applicability is not_applicable.",
      );
    }
    if (downstreamDisposition !== "not_applicable") {
      issues.push(
        "calibrationAndInferenceAudit.downstreamDisposition must be not_applicable when applicability is not_applicable.",
      );
    }
  } else {
    if (!sourceSignals.length) {
      issues.push(
        "calibrationAndInferenceAudit.sourceSignals must name at least one source-visible signal when applicability is applicable or unclear.",
      );
    }
    if (downstreamDisposition !== "source_reported_baseline_with_conditional_extrapolation") {
      issues.push(
        "An applicable or unclear calibration/inference audit must use source_reported_baseline_with_conditional_extrapolation.",
      );
    }
  }
}

function validateSourceFormulaLedgerCalibrationProvenance(
  artifact: JsonRecord,
  parameters: unknown[],
  statements: unknown[],
  reportedTables: unknown[],
  unresolvedMaterial: string[],
  issues: string[],
): void {
  const parameterRecords = new Map<string, JsonRecord>();
  parameters.forEach((value) => {
    const record = asRecord(value);
    const id = compact(record?.id);
    if (record && id && !parameterRecords.has(id)) {
      parameterRecords.set(id, record);
    }
  });
  const statementRecords = new Map<string, JsonRecord>();
  statements.forEach((value) => {
    const record = asRecord(value);
    const id = compact(record?.id);
    if (record && id && !statementRecords.has(id)) {
      statementRecords.set(id, record);
    }
  });
  const reportedTableRowRecords = new Map<string, { record: JsonRecord; path: string }>();
  reportedTables.forEach((tableValue, tableIndex) => {
    const table = asRecord(tableValue);
    const rows = Array.isArray(table?.rows) ? table.rows as unknown[] : [];
    rows.forEach((rowValue, rowIndex) => {
      const record = asRecord(rowValue);
      const id = compact(record?.id);
      if (record && id && !reportedTableRowRecords.has(id)) {
        reportedTableRowRecords.set(id, {
          record,
          path: `reportedTables[${tableIndex}].rows[${rowIndex}]`,
        });
      }
    });
  });

  const provenanceValues = requireArray(
    artifact,
    "calibrationAndInferenceProvenance",
    issues,
  );
  validateUniqueIds(
    provenanceValues,
    "calibrationAndInferenceProvenance",
    issues,
    ["methodType", "sourceLocation", "sourceAuthorityRole", "extrapolationUse"],
  );
  const provenanceRecords = new Map<string, JsonRecord>();
  provenanceValues.forEach((value) => {
    const record = asRecord(value);
    const id = compact(record?.id);
    if (record && id && !provenanceRecords.has(id)) {
      provenanceRecords.set(id, record);
    }
  });

  provenanceValues.forEach((value, index) => {
    const provenance = asRecord(value);
    if (!provenance) return;
    const prefix = `calibrationAndInferenceProvenance[${index}].`;
    const provenanceId = compact(provenance.id);
    const methodType = compact(provenance.methodType);
    if (!CALIBRATION_INFERENCE_METHOD_TYPES.has(methodType)) {
      issues.push(
        `${prefix}methodType must be calibration, fit, optimization, inference, estimation, regression, or other.`,
      );
    }
    if (compact(provenance.sourceAuthorityRole) !== "source_reported_baseline") {
      issues.push(`${prefix}sourceAuthorityRole must be source_reported_baseline.`);
    }
    if (compact(provenance.extrapolationUse) !== "conditional") {
      issues.push(`${prefix}extrapolationUse must be conditional.`);
    }

    const parameterIds = requireStringArray(provenance, "parameterIds", issues, prefix);
    const dependentIds = requireStringArray(
      provenance,
      "dependentQuantityOrStatementIds",
      issues,
      prefix,
    );
    reportDuplicateStrings(parameterIds, `${prefix}parameterIds`, issues);
    reportDuplicateStrings(dependentIds, `${prefix}dependentQuantityOrStatementIds`, issues);
    if (!parameterIds.length && !dependentIds.length) {
      issues.push(
        `${prefix}parameterIds and dependentQuantityOrStatementIds cannot both be empty.`,
      );
    }

    parameterIds.forEach((parameterId, parameterIndex) => {
      const parameter = parameterRecords.get(parameterId);
      if (!parameter) {
        issues.push(`${prefix}parameterIds[${parameterIndex}] references unknown id ${parameterId}.`);
        return;
      }
      const provenanceClass = compact(parameter.sourceProvenanceClass);
      if (!new Set(["calibrated", "inferred"]).has(provenanceClass)) {
        issues.push(
          `${prefix}parameterIds[${parameterIndex}] must reference a calibrated or inferred parameter, not ${provenanceClass || "an unclassified entry"}.`,
        );
      }
      const reverseIds = Array.isArray(parameter.provenanceIds)
        ? parameter.provenanceIds.map(compact).filter(Boolean)
        : [];
      if (provenanceId && !reverseIds.includes(provenanceId)) {
        issues.push(
          `${prefix}parameterIds[${parameterIndex}] is not mirrored by parametersAndQuantities id ${parameterId}.provenanceIds.`,
        );
      }
    });

    dependentIds.forEach((dependentId, dependentIndex) => {
      const dependentParameter = parameterRecords.get(dependentId);
      const dependentStatement = statementRecords.get(dependentId);
      const dependentTableRow = reportedTableRowRecords.get(dependentId);
      const dependent = dependentParameter ?? dependentStatement ?? dependentTableRow?.record;
      if (!dependent) {
        issues.push(
          `${prefix}dependentQuantityOrStatementIds[${dependentIndex}] references unknown id ${dependentId}.`,
        );
        return;
      }
      const reverseIds = Array.isArray(dependent.provenanceIds)
        ? dependent.provenanceIds.map(compact).filter(Boolean)
        : [];
      if (provenanceId && !reverseIds.includes(provenanceId)) {
        const collection = dependentParameter
          ? "parametersAndQuantities"
          : dependentStatement
            ? "statementsAndConstraints"
            : dependentTableRow?.path ?? "reportedTables.rows";
        issues.push(
          `${prefix}dependentQuantityOrStatementIds[${dependentIndex}] is not mirrored by ${collection} id ${dependentId}.provenanceIds.`,
        );
      }
    });

    const dimensions = asRecord(provenance.authorityDimensions);
    if (!dimensions) {
      issues.push(`${prefix}authorityDimensions must be an object.`);
      return;
    }
    for (const dimension of CALIBRATION_INFERENCE_DIMENSIONS) {
      const dimensionRecord = asRecord(dimensions[dimension]);
      const dimensionPrefix = `${prefix}authorityDimensions.${dimension}.`;
      if (!dimensionRecord) {
        issues.push(`${prefix}authorityDimensions.${dimension} must be an object.`);
        continue;
      }
      const sourceStatus = compact(dimensionRecord.sourceStatus);
      if (!CALIBRATION_INFERENCE_SOURCE_STATUS_VALUES.has(sourceStatus)) {
        issues.push(`${dimensionPrefix}sourceStatus must be present, partial, or absent.`);
      }
      requireString(dimensionRecord, "sourceLocation", issues, dimensionPrefix);
      requireString(dimensionRecord, "detail", issues, dimensionPrefix);
      const unresolvedMaterialTag = compact(dimensionRecord.unresolvedMaterialTag);
      if (sourceStatus === "partial" || sourceStatus === "absent") {
        const expectedTag = `calibration-authority:${provenanceId}:${dimension}`;
        if (unresolvedMaterialTag !== expectedTag) {
          issues.push(
            `${dimensionPrefix}unresolvedMaterialTag must be ${expectedTag} when sourceStatus is ${sourceStatus}.`,
          );
        }
        if (!unresolvedMaterial.some((item) => item.includes(`[${expectedTag}]`))) {
          issues.push(
            `coverage.unresolvedMaterial must contain [${expectedTag}] for ${dimensionPrefix}sourceStatus=${sourceStatus}.`,
          );
        }
      } else if (sourceStatus === "present" && unresolvedMaterialTag) {
        issues.push(`${dimensionPrefix}unresolvedMaterialTag must be empty when sourceStatus is present.`);
      }
    }
  });

  parameters.forEach((value, index) => {
    const parameter = asRecord(value);
    if (!parameter) return;
    const prefix = `parametersAndQuantities[${index}].`;
    const parameterId = compact(parameter.id);
    const provenanceClass = compact(parameter.sourceProvenanceClass);
    if (!SOURCE_PARAMETER_PROVENANCE_CLASSES.has(provenanceClass)) {
      issues.push(
        `${prefix}sourceProvenanceClass must be fixed_or_defined, calibrated, inferred, derived_from_calibrated_inputs, reported_result, or unresolved.`,
      );
    }
    const authorityRole = compact(parameter.sourceAuthorityRole);
    if (!SOURCE_PARAMETER_AUTHORITY_ROLES.has(authorityRole)) {
      issues.push(
        `${prefix}sourceAuthorityRole must be source_exact_definition, source_reported_baseline, source_reported_result, or unresolved.`,
      );
    }
    const extrapolationUse = compact(parameter.extrapolationUse);
    if (!SOURCE_EXTRAPOLATION_USE_VALUES.has(extrapolationUse)) {
      issues.push(`${prefix}extrapolationUse must be not_applicable, conditional, or unavailable.`);
    }
    if (!SOURCE_COMPUTATIONAL_USE_VALUES.has(compact(parameter.computationalUse))) {
      issues.push(`${prefix}computationalUse must be direct, conditional, or unavailable.`);
    }
    const provenanceIds = requireStringArray(parameter, "provenanceIds", issues, prefix);
    reportDuplicateStrings(provenanceIds, `${prefix}provenanceIds`, issues);
    if (CALIBRATION_INFERENCE_DEPENDENT_PARAMETER_CLASSES.has(provenanceClass) && !provenanceIds.length) {
      issues.push(
        `${prefix}provenanceIds must contain at least one calibration/inference provenance id for sourceProvenanceClass=${provenanceClass}.`,
      );
    }
    if (new Set(["calibrated", "inferred"]).has(provenanceClass)) {
      if (authorityRole !== "source_reported_baseline") {
        issues.push(`${prefix}sourceAuthorityRole must be source_reported_baseline for ${provenanceClass} values.`);
      }
      if (extrapolationUse !== "conditional") {
        issues.push(`${prefix}extrapolationUse must be conditional for ${provenanceClass} values.`);
      }
    }
    if (provenanceClass === "derived_from_calibrated_inputs") {
      if (authorityRole !== "source_reported_result") {
        issues.push(
          `${prefix}sourceAuthorityRole must be source_reported_result for values derived from calibrated inputs.`,
        );
      }
      if (extrapolationUse !== "conditional") {
        issues.push(
          `${prefix}extrapolationUse must be conditional for values derived from calibrated inputs.`,
        );
      }
    }
    provenanceIds.forEach((provenanceId, provenanceIndex) => {
      const provenance = provenanceRecords.get(provenanceId);
      if (!provenance) {
        issues.push(`${prefix}provenanceIds[${provenanceIndex}] references unknown id ${provenanceId}.`);
        return;
      }
      const expectedField = new Set(["calibrated", "inferred"]).has(provenanceClass)
        ? "parameterIds"
        : "dependentQuantityOrStatementIds";
      const reverseIds = Array.isArray(provenance[expectedField])
        ? (provenance[expectedField] as unknown[]).map(compact).filter(Boolean)
        : [];
      if (!reverseIds.includes(parameterId)) {
        issues.push(
          `${prefix}provenanceIds[${provenanceIndex}] is not mirrored by calibrationAndInferenceProvenance id ${provenanceId}.${expectedField}.`,
        );
      }
    });
  });

  statements.forEach((value, index) => {
    const statement = asRecord(value);
    if (!statement) return;
    const prefix = `statementsAndConstraints[${index}].`;
    const statementId = compact(statement.id);
    const provenanceIds = requireStringArray(statement, "provenanceIds", issues, prefix);
    reportDuplicateStrings(provenanceIds, `${prefix}provenanceIds`, issues);
    provenanceIds.forEach((provenanceId, provenanceIndex) => {
      const provenance = provenanceRecords.get(provenanceId);
      if (!provenance) {
        issues.push(`${prefix}provenanceIds[${provenanceIndex}] references unknown id ${provenanceId}.`);
        return;
      }
      const dependentIds = Array.isArray(provenance.dependentQuantityOrStatementIds)
        ? provenance.dependentQuantityOrStatementIds.map(compact).filter(Boolean)
        : [];
      if (!dependentIds.includes(statementId)) {
        issues.push(
          `${prefix}provenanceIds[${provenanceIndex}] is not mirrored by calibrationAndInferenceProvenance id ${provenanceId}.dependentQuantityOrStatementIds.`,
        );
      }
    });
  });

  for (const [rowId, { record: row, path }] of reportedTableRowRecords) {
    const prefix = `${path}.`;
    const provenanceClass = compact(row.sourceProvenanceClass);
    const authorityRole = compact(row.sourceAuthorityRole);
    const extrapolationUse = compact(row.extrapolationUse);
    const provenanceIds = requireStringArray(row, "provenanceIds", issues, prefix);
    reportDuplicateStrings(provenanceIds, `${prefix}provenanceIds`, issues);
    if (provenanceClass === "derived_from_calibrated_inputs" && !provenanceIds.length) {
      issues.push(
        `${prefix}provenanceIds must contain at least one calibration/inference provenance id for sourceProvenanceClass=derived_from_calibrated_inputs.`,
      );
    }
    if (provenanceClass === "derived_from_calibrated_inputs") {
      if (authorityRole !== "source_reported_result") {
        issues.push(
          `${prefix}sourceAuthorityRole must be source_reported_result for rows derived from calibrated inputs.`,
        );
      }
      if (extrapolationUse !== "conditional") {
        issues.push(
          `${prefix}extrapolationUse must be conditional for rows derived from calibrated inputs.`,
        );
      }
    }
    provenanceIds.forEach((provenanceId, provenanceIndex) => {
      const provenance = provenanceRecords.get(provenanceId);
      if (!provenance) {
        issues.push(`${prefix}provenanceIds[${provenanceIndex}] references unknown id ${provenanceId}.`);
        return;
      }
      const dependentIds = Array.isArray(provenance.dependentQuantityOrStatementIds)
        ? provenance.dependentQuantityOrStatementIds.map(compact).filter(Boolean)
        : [];
      if (!dependentIds.includes(rowId)) {
        issues.push(
          `${prefix}provenanceIds[${provenanceIndex}] is not mirrored by calibrationAndInferenceProvenance id ${provenanceId}.dependentQuantityOrStatementIds.`,
        );
      }
    });
  }
}

export function validateSourceCoverage(
  coverageValue: unknown,
  options: SourceCoverageValidationOptions = {},
): string[] {
  const label = options.coverageLabel?.trim() || "coverage";
  const issues: string[] = [];
  const coverage = asRecord(coverageValue);
  if (!coverage) {
    // Type guard, not a short-circuit over sibling checks: with a non-record there is no
    // field to inspect. Only the message improves - it now names what actually arrived.
    return [`${label} must be an object (received ${describeReceivedValue(coverageValue)}).`];
  }

  const reviewedChunkIds = requireStringArray(coverage, "reviewedChunkIds", issues);
  const duplicateChunkIds = reviewedChunkIds.filter(
    (chunkId, index) => reviewedChunkIds.indexOf(chunkId) !== index,
  );
  if (duplicateChunkIds.length) {
    issues.push(`${label}.reviewedChunkIds contains duplicate ids: ${Array.from(new Set(duplicateChunkIds)).join(", ")}.`);
  }

  const expectedChunkIds = Array.from(new Set((options.expectedChunkIds ?? []).map((value) => value.trim()).filter(Boolean)));
  if (expectedChunkIds.length) {
    const reviewed = new Set(reviewedChunkIds);
    const expected = new Set(expectedChunkIds);
    const missing = expectedChunkIds.filter((chunkId) => !reviewed.has(chunkId));
    const foreign = reviewedChunkIds.filter((chunkId) => !expected.has(chunkId));
    if (missing.length) {
      issues.push(`${label}.reviewedChunkIds is missing expected source chunks: ${missing.join(", ")}.`);
    }
    if (foreign.length) {
      issues.push(`${label}.reviewedChunkIds contains unknown source chunks: ${foreign.join(", ")}.`);
    }
  }

  return issues.map((issue) => issue.startsWith(`${label}.`) || issue.startsWith(`${label} `)
    ? issue
    : `${label}.${issue}`);
}

export function validateSourceDigestArtifactJson(
  value: unknown,
  options: SourceCoverageValidationOptions = {},
): string[] {
  const artifact = asRecord(value);
  if (!artifact) {
    return [`Source Digest artifactJson must be an object (received ${describeReceivedValue(value)}).`];
  }
  const issues: string[] = [];
  if (!new Set(["complete", "incomplete_source"]).has(compact(artifact.status))) {
    issues.push("status must be complete or incomplete_source.");
  }
  requireString(artifact, "conciseSummary", issues);
  requireString(artifact, "sourceRepresentation", issues);
  for (const field of [
    "mainQuestions",
    "sourceClaims",
    "reusableInputs",
    "formulaLedgerPriorities",
    "dataAndValidationAnchors",
    "limitationsAndUnknowns",
  ]) {
    requireStringArray(artifact, field, issues);
  }
  let unresolvedMaterial: string[] = [];
  const coverage = asRecord(artifact.coverage);
  if (!coverage) {
    issues.push("coverage must be an object.");
  } else {
    requireStringArray(coverage, "sourceMaterialReviewed", issues);
    unresolvedMaterial = requireStringArray(coverage, "unresolvedMaterial", issues);
    issues.push(...validateSourceCoverage(coverage, {
      ...options,
      coverageLabel: "coverage",
    }));
  }
  validateSourceDigestCalibrationAudit(artifact, unresolvedMaterial, issues);
  if (compact(artifact.nextStage) !== "source_formula_ledger") {
    issues.push("nextStage must be source_formula_ledger.");
  }
  return Array.from(new Set(issues));
}

export function validateSourceFormulaLedgerArtifactJson(
  value: unknown,
  options: SourceCoverageValidationOptions = {},
): string[] {
  const artifact = asRecord(value);
  if (!artifact) {
    return [`Source Formula Ledger artifactJson must be an object (received ${describeReceivedValue(value)}).`];
  }
  const issues: string[] = [];
  if (!new Set(["complete", "incomplete_source"]).has(compact(artifact.status))) {
    issues.push("status must be complete or incomplete_source.");
  }
  requireStringArray(artifact, "sourceRepresentations", issues);
  let unresolvedMaterial: string[] = [];
  const coverage = asRecord(artifact.coverage);
  if (!coverage) {
    issues.push("coverage must be an object.");
  } else {
    requireStringArray(coverage, "reviewedMaterial", issues);
    unresolvedMaterial = requireStringArray(coverage, "unresolvedMaterial", issues);
    issues.push(...validateSourceCoverage(coverage, {
      ...options,
      coverageLabel: "coverage",
    }));
  }

  const equations = requireArray(artifact, "equations", issues);
  validateUniqueIds(equations, "equations", issues, ["sourceLocation", "role", "executableStatus"]);
  equations.forEach((value, index) => {
    const equation = asRecord(value);
    if (!equation) return;
    if (!compact(equation.sourceExactTex) && !compact(equation.sourceFaithfulExpression)) {
      issues.push(`equations[${index}] must preserve sourceExactTex or sourceFaithfulExpression.`);
    }
    validateParsedTexCommandEscaping(
      equation.sourceExactTex,
      `equations[${index}].sourceExactTex`,
      issues,
    );
    validateParsedTexCommandEscaping(
      equation.sourceFaithfulExpression,
      `equations[${index}].sourceFaithfulExpression`,
      issues,
    );
    requireArray(equation, "symbols", issues, `equations[${index}].`);
    requireArray(equation, "missingItems", issues, `equations[${index}].`);
    validateLedgerExecutableStatus(equation, `equations[${index}].`, options, issues);
  });
  validateSourceFormulaLedgerInlineMathEntries(artifact, options, issues);

  const parameters = requireArray(artifact, "parametersAndQuantities", issues);
  validateUniqueIds(parameters, "parametersAndQuantities", issues, [
    "sourceLocation",
    "symbol",
    "valueOrExpression",
    "role",
    "computationalUse",
    "sourceProvenanceClass",
    "sourceAuthorityRole",
    "extrapolationUse",
  ]);
  const statements = requireArray(artifact, "statementsAndConstraints", issues);
  validateUniqueIds(statements, "statementsAndConstraints", issues, [
    "sourceLocation",
    "statement",
    "classification",
    "downstreamSensitivityCheck",
  ]);
  const reportedTables = validateSourceFormulaLedgerReportedTables(artifact, issues);
  validateSourceFormulaLedgerCalibrationProvenance(
    artifact,
    parameters,
    statements,
    reportedTables,
    unresolvedMaterial,
    issues,
  );
  validateSourceFormulaLedgerReproducibilityAndConsistency(artifact, options, issues);
  validateChunkQualifiedGlobalIds(artifact, options, issues);
  requireStringArray(artifact, "downstreamUseRules", issues);
  if (compact(artifact.nextStage) !== "literature_survey") {
    issues.push("nextStage must be literature_survey.");
  }
  return Array.from(new Set(issues));
}

export function collectSourceReadyPrerequisiteIssues(
  input: SourceReadyPrerequisiteInput,
): string[] {
  const issues: string[] = [];
  const requiredPaths: Array<[keyof SourceReadyArtifactPaths, string]> = [
    ["sourceDigestMarkdownPath", "Source Digest TeX"],
    ["sourceDigestJsonPath", "Source Digest JSON"],
    ["sourceDigestPdfPath", "Source Digest PDF"],
    ["sourceFormulaLedgerMarkdownPath", "Source Formula Ledger TeX"],
    ["sourceFormulaLedgerJsonPath", "Source Formula Ledger JSON"],
    ["sourceFormulaLedgerPath", "Source Formula Ledger PDF"],
  ];
  for (const [field, label] of requiredPaths) {
    if (!compact(input.paths[field])) {
      issues.push(`${label} path is missing.`);
    }
  }
  if (!input.sourceDigestJson) {
    issues.push("Source Digest JSON authority is unavailable or unreadable.");
  } else {
    // `incomplete_source` is a structurally valid durable record: it preserves
    // limitations in coverage.unresolvedMaterial. It is not, however, authority
    // that can advance the workflow into Literature Survey.
    if (compact(input.sourceDigestJson.status) !== "complete") {
      issues.push(
        "Source Digest JSON: status must be complete before Literature Survey; incomplete_source records source limitations but is not Source-ready.",
      );
    }
    issues.push(...validateSourceDigestArtifactJson(input.sourceDigestJson, {
      expectedChunkIds: input.expectedChunkIds,
    }).map((issue) => `Source Digest JSON: ${issue}`));
  }
  if (!input.sourceFormulaLedgerJson) {
    issues.push("Source Formula Ledger JSON authority is unavailable or unreadable.");
  } else {
    if (compact(input.sourceFormulaLedgerJson.status) !== "complete") {
      issues.push(
        "Source Formula Ledger JSON: status must be complete before Literature Survey; incomplete_source records source limitations but is not Source-ready.",
      );
    }
    issues.push(...validateSourceFormulaLedgerArtifactJson(input.sourceFormulaLedgerJson, {
      expectedChunkIds: input.expectedChunkIds,
    }).map((issue) => `Source Formula Ledger JSON: ${issue}`));
  }
  if (input.sourceDigestJson && input.sourceFormulaLedgerJson) {
    const digestAudit = asRecord(input.sourceDigestJson.calibrationAndInferenceAudit);
    const applicability = compact(digestAudit?.applicability);
    const provenance = Array.isArray(input.sourceFormulaLedgerJson.calibrationAndInferenceProvenance)
      ? input.sourceFormulaLedgerJson.calibrationAndInferenceProvenance
      : [];
    if (applicability === "not_applicable" && provenance.length) {
      issues.push(
        "Source authority calibration/inference mismatch: Source Digest says not_applicable but Source Formula Ledger contains provenance records.",
      );
    }
    if (new Set(["applicable", "unclear"]).has(applicability) && !provenance.length) {
      issues.push(
        "Source authority calibration/inference mismatch: Source Digest identifies calibration/inference but Source Formula Ledger contains no provenance record.",
      );
    }
  }
  return Array.from(new Set(issues));
}
