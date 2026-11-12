import type {
  ResearchClaimEvidenceContract,
  ResearchDataNeedCheckArtifact,
  ResearchDataNeedItem,
} from "../types.js";
import { dataNeedCheckRequiresAutoAcquisition } from "./dataNeedCheck.js";

const CONTRACT_STATUSES = new Set([
  "ready_for_intake",
  "needs_materialization",
  "blocked",
  "no_data_handoff_required",
]);

const NEXT_STAGES = new Set([
  "Data Auto Acquisition",
  "Data Intake Validation",
  "Data-Need Check",
  "Derivation Plan",
  "Research Contract",
]);

const CSV_COMPATIBLE_INPUT_KINDS = new Set<NonNullable<ResearchDataNeedItem["inputKind"]>>([
  "source_material",
  "numerical_data",
]);

const CSV_MATERIALIZABLE_STATUSES = new Set<ResearchDataNeedItem["status"]>([
  "available",
  "candidate_needs_extraction",
]);

const DATA_CONTRACT_AUTHORITY_ARTIFACT_KINDS = new Set([
  "source_formula_ledger",
]);

const DATA_CONTRACT_AUTHORITY_USES = new Set([
  "source_variable_mapping",
]);

const SOURCE_BOUND_PROVENANCE_CLASSES = new Set([
  "source_explicit",
  "source_visual_only",
  "source_implicit",
]);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function nonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readStringArray(
  record: Record<string, unknown>,
  field: string,
  issues: string[],
  label = field,
): string[] {
  const value = record[field];
  if (!Array.isArray(value)) {
    issues.push(DATA_CONTRACT_MESSAGES.arrayRequired(label));
    return [];
  }
  const result: string[] = [];
  value.forEach((entry, index) => {
    const normalized = nonEmptyString(entry);
    if (!normalized) {
      issues.push(DATA_CONTRACT_MESSAGES.arrayEntryMustBeNonEmptyString(label, index));
      return;
    }
    result.push(normalized);
  });
  return result;
}

function duplicates(values: string[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      repeated.add(value);
    }
    seen.add(value);
  }
  return [...repeated];
}

function sameStringSet(left: string[], right: string[]): boolean {
  return left.length === right.length &&
    new Set(left).size === left.length &&
    new Set(right).size === right.length &&
    left.every((value) => right.includes(value));
}

// P0 refactor: defect wording lives in one exported constant so tests (and
// any operator tooling that matches on these defects) anchor on the constant
// rather than restating implementation text.
export const DATA_CONTRACT_MESSAGES = Object.freeze({
  arrayRequired: (label: string): string => `${label} must be an array.`,
  arrayEntryMustBeNonEmptyString: (label: string, index: number): string =>
    `${label}[${index}] must be a non-empty string.`,
  idRequired: "id must be a non-empty string.",
  selectedIdeaIdMustEqualActiveIdea: (expectedSelectedIdeaId: string): string =>
    `selectedIdeaId must equal the active idea ID ${expectedSelectedIdeaId}.`,
  selectedIdeaTitleRequired: "selectedIdeaTitle must be a non-empty string.",
  sourceDataNeedCheckIdMustEqual: (dataNeedCheckId: string): string =>
    `sourceDataNeedCheckId must equal ${dataNeedCheckId}.`,
  statusUnsupported: (status: string): string =>
    `status has unsupported value ${status || "[empty]"}.`,
  noDataHandoffRequiresExplicitUpstreamSkip:
    "no_data_handoff_required is allowed only when the current Data-Need Check explicitly declares ready_for_derivation_plan_no_data_handoff, or ready_for_derivation_plan with no D-ID inputs. Existing or historical Data Intake evidence must be revalidated against the current Data Contract instead of skipping Data Intake Validation.",
  downstreamGeneratedEvidenceIdsMustPreserveSet:
    "downstreamGeneratedEvidenceIds must preserve the complete Data-Need Check set without additions, omissions, or duplicates.",
  requirementMustBeObject: (index: number): string => `requirements[${index}] must be an object.`,
  requirementDataNeedIdRequired: (prefix: string): string =>
    `${prefix}.dataNeedId must be a non-empty string.`,
  requirementDataNeedIdUnknown: (prefix: string, dataNeedId: string): string =>
    `${prefix}.dataNeedId references unknown Data-Need Check ID ${dataNeedId}.`,
  requirementFieldRequired: (prefix: string, field: string): string =>
    `${prefix}.${field} must be a non-empty API-authored string.`,
  requirementFieldMustPreserveUpstream: (prefix: string, field: string, expected: unknown): string =>
    `${prefix}.${field} must preserve Data-Need Check value ${String(expected ?? "[empty]")}.`,
  requirementClaimIdsMustPreserveSet: (prefix: string): string =>
    `${prefix}.requiredForClaimIds must preserve the complete upstream claim-ID set.`,
  requirementEvidenceIdsMustPreserveSet: (prefix: string): string =>
    `${prefix}.requiredEvidenceIds must preserve the complete upstream evidence-ID set.`,
  requirementArrayMustIncludeUpstreamEntries: (
    prefix: string,
    field: string,
    upstreamField: string,
  ): string =>
    `${prefix}.${field} must preserve every Data-Need Check ${upstreamField} entry verbatim.`,
  authorityDependencyMustBeObject: (prefix: string, index: number): string =>
    `${prefix}.authorityDependencies[${index}] must be an object.`,
  authorityDependencyArtifactKindUnsupported: (prefix: string, index: number, value: string): string =>
    `${prefix}.authorityDependencies[${index}].artifactKind has unsupported value ${value || "[empty]"}.`,
  authorityDependencyUseUnsupported: (prefix: string, index: number, value: string): string =>
    `${prefix}.authorityDependencies[${index}].use has unsupported value ${value || "[empty]"}.`,
  authorityDependencyDuplicate: (prefix: string, artifactKind: string, use: string): string =>
    `${prefix}.authorityDependencies contains duplicate dependency ${artifactKind}:${use}.`,
  requirementsDuplicateDataNeedId: (dataNeedId: string): string =>
    `requirements contains duplicate Data-Need Check ID ${dataNeedId}.`,
  requirementsMustCoverEveryDataNeedId:
    "requirements must cover every current Data-Need Check ID exactly once without additions, omissions, renumbering, or duplicates.",
  csvPolicyMustBeObject: "csvPolicy must be an object.",
  generateCsvMustBeBoolean: "csvPolicy.generateCsv must be a boolean.",
  csvReasonRequired: "csvPolicy.reason must be a non-empty API-authored string.",
  csvColumnsMustBeEmptyWhenDisabled: "csvPolicy.columns must be empty when generateCsv is false.",
  csvRowsMustBeEmptyWhenDisabled: "simpleNumericCsvRows must be empty when csvPolicy.generateCsv is false.",
  csvColumnsRequiredWhenEnabled: "csvPolicy.columns must declare the complete CSV schema when generateCsv is true.",
  csvRowsRequiredWhenEnabled: "simpleNumericCsvRows must contain API-authored rows when generateCsv is true.",
  csvRowMustBeObject: (index: number): string => `simpleNumericCsvRows[${index}] must be an object.`,
  csvRowDataNeedIdUnknown: (index: number, dataNeedId: string): string =>
    `simpleNumericCsvRows[${index}].data_need_id references unknown ID ${dataNeedId || "[empty]"}.`,
  csvRowIncompatibleInputKind: (
    index: number,
    inputKind: ResearchDataNeedItem["inputKind"],
    dataNeedId: string,
  ): string =>
    `simpleNumericCsvRows[${index}] cannot serialize ${inputKind} input ${dataNeedId} as numeric data.`,
  csvRowNotYetAcquired: (
    index: number,
    dataNeedId: string,
    status: ResearchDataNeedItem["status"],
  ): string =>
    `simpleNumericCsvRows[${index}] cannot serialize ${dataNeedId} before its ${status} input is acquired.`,
  nextStageUnsupported: (nextStage: string): string =>
    `nextStage has unsupported value ${nextStage || "[empty]"}.`,
  statusMustRouteTo: (status: string, expectedNextStages: readonly string[]): string =>
    `${status} must route to ${expectedNextStages.join(" or ")}.`,
  readyForIntakeCannotSkipMaterialization:
    "ready_for_intake cannot skip Data Auto Acquisition while the current Data-Need Check contains an API-marked input that requires materialization in the current acquisition mode.",
});

export interface DataContractValidationOptions {
  claimEvidenceContract?: ResearchClaimEvidenceContract | null;
  externalDataAcquisitionEnabled?: boolean;
}

export interface DataIntakeSourceAuthorityRequirements {
  needsSourceManifest: boolean;
  needsSourceFormulaLedger: boolean;
  sourceVariableMappingDataNeedIds: string[];
}

/**
 * Resolves Data Intake source-authority inputs only from mechanical ownership
 * fields and the accepted Data Contract marker. Scientific prose is never
 * inspected or interpreted here.
 */
export function resolveDataIntakeSourceAuthorityRequirements(
  dataNeedCheck: ResearchDataNeedCheckArtifact,
  dataContract?: Record<string, unknown> | null,
): DataIntakeSourceAuthorityRequirements {
  const needsSourceManifest = dataNeedCheck.inputs.some(
    (input) =>
      input.inputKind === "source_material" ||
      SOURCE_BOUND_PROVENANCE_CLASSES.has(nonEmptyString(input.provenanceClass)),
  );
  const currentDataNeedIds = new Set(
    dataNeedCheck.inputs.map((input) => nonEmptyString(input.id)).filter(Boolean),
  );
  const sourceVariableMappingDataNeedIds = Array.isArray(dataContract?.requirements)
    ? dataContract.requirements.flatMap((requirementValue) => {
        const requirement = asRecord(requirementValue);
        const dataNeedId = nonEmptyString(requirement?.dataNeedId);
        if (!requirement || !currentDataNeedIds.has(dataNeedId) || !Array.isArray(requirement.authorityDependencies)) {
          return [];
        }
        const hasSourceVariableMapping = requirement.authorityDependencies.some((dependencyValue) => {
          const dependency = asRecord(dependencyValue);
          return nonEmptyString(dependency?.artifactKind) === "source_formula_ledger" &&
            nonEmptyString(dependency?.use) === "source_variable_mapping";
        });
        return hasSourceVariableMapping ? [dataNeedId] : [];
      })
    : [];

  return {
    needsSourceManifest,
    needsSourceFormulaLedger:
      needsSourceManifest || sourceVariableMappingDataNeedIds.length > 0,
    sourceVariableMappingDataNeedIds,
  };
}

/**
 * Checks only Data Contract transport structure and continuity with the
 * accepted API-authored Data-Need Check. It does not decide which data are
 * scientifically sufficient, which source is authoritative, or whether the
 * project should proceed.
 */
export function validateDataContractArtifactJson(
  artifactJson: Record<string, unknown>,
  dataNeedCheck: ResearchDataNeedCheckArtifact,
  expectedSelectedIdeaId: string,
  options: DataContractValidationOptions = {},
): string[] {
  const issues: string[] = [];
  const expectedInputs = new Map(
    dataNeedCheck.inputs.map((input) => [input.id, input] as const),
  );
  const expectedInputIds = [...expectedInputs.keys()];

  if (!nonEmptyString(artifactJson.id)) {
    issues.push(DATA_CONTRACT_MESSAGES.idRequired);
  }
  if (nonEmptyString(artifactJson.selectedIdeaId) !== expectedSelectedIdeaId) {
    issues.push(DATA_CONTRACT_MESSAGES.selectedIdeaIdMustEqualActiveIdea(expectedSelectedIdeaId));
  }
  if (!nonEmptyString(artifactJson.selectedIdeaTitle)) {
    issues.push(DATA_CONTRACT_MESSAGES.selectedIdeaTitleRequired);
  }
  if (nonEmptyString(artifactJson.sourceDataNeedCheckId) !== dataNeedCheck.id) {
    issues.push(DATA_CONTRACT_MESSAGES.sourceDataNeedCheckIdMustEqual(dataNeedCheck.id));
  }

  const status = nonEmptyString(artifactJson.status);
  if (!CONTRACT_STATUSES.has(status)) {
    issues.push(DATA_CONTRACT_MESSAGES.statusUnsupported(status));
  }
  const upstreamExplicitlySkipsDataHandoff =
    dataNeedCheck.overallStatus === "ready_for_derivation_plan_no_data_handoff" ||
    (dataNeedCheck.overallStatus === "ready_for_derivation_plan" && dataNeedCheck.inputs.length === 0);
  if (status === "no_data_handoff_required" && !upstreamExplicitlySkipsDataHandoff) {
    issues.push(DATA_CONTRACT_MESSAGES.noDataHandoffRequiresExplicitUpstreamSkip);
  }

  const downstreamGeneratedEvidenceIds = readStringArray(
    artifactJson,
    "downstreamGeneratedEvidenceIds",
    issues,
  );
  if (!sameStringSet(
    downstreamGeneratedEvidenceIds,
    dataNeedCheck.downstreamGeneratedEvidenceIds,
  )) {
    issues.push(DATA_CONTRACT_MESSAGES.downstreamGeneratedEvidenceIdsMustPreserveSet);
  }

  const requirementIds: string[] = [];
  const requirements = artifactJson.requirements;
  if (!Array.isArray(requirements)) {
    issues.push(DATA_CONTRACT_MESSAGES.arrayRequired("requirements"));
  } else {
    requirements.forEach((requirementValue, index) => {
      const requirement = asRecord(requirementValue);
      if (!requirement) {
        issues.push(DATA_CONTRACT_MESSAGES.requirementMustBeObject(index));
        return;
      }
      const prefix = `requirements[${index}]`;
      const dataNeedId = nonEmptyString(requirement.dataNeedId);
      if (!dataNeedId) {
        issues.push(DATA_CONTRACT_MESSAGES.requirementDataNeedIdRequired(prefix));
        return;
      }
      requirementIds.push(dataNeedId);
      const upstream = expectedInputs.get(dataNeedId);
      if (!upstream) {
        issues.push(DATA_CONTRACT_MESSAGES.requirementDataNeedIdUnknown(prefix, dataNeedId));
        return;
      }

      for (const field of [
        "purpose",
        "unitsAndNormalization",
        "uncertaintyRequirement",
        "materializationStage",
        "materializationRoute",
        "missingAction",
      ]) {
        if (!nonEmptyString(requirement[field])) {
          issues.push(DATA_CONTRACT_MESSAGES.requirementFieldRequired(prefix, field));
        }
      }
      const requiredFields = readStringArray(
        requirement,
        "requiredFields",
        issues,
        `${prefix}.requiredFields`,
      );
      const acceptedSources = readStringArray(
        requirement,
        "acceptedSources",
        issues,
        `${prefix}.acceptedSources`,
      );
      readStringArray(requirement, "rejectedSubstitutes", issues, `${prefix}.rejectedSubstitutes`);
      const validationChecks = readStringArray(
        requirement,
        "validationChecks",
        issues,
        `${prefix}.validationChecks`,
      );
      const authorityDependencies = requirement.authorityDependencies;
      if (!Array.isArray(authorityDependencies)) {
        issues.push(DATA_CONTRACT_MESSAGES.arrayRequired(`${prefix}.authorityDependencies`));
      } else {
        const dependencyKeys = new Set<string>();
        authorityDependencies.forEach((dependencyValue, dependencyIndex) => {
          const dependency = asRecord(dependencyValue);
          if (!dependency) {
            issues.push(
              DATA_CONTRACT_MESSAGES.authorityDependencyMustBeObject(prefix, dependencyIndex),
            );
            return;
          }
          const artifactKind = nonEmptyString(dependency.artifactKind);
          const use = nonEmptyString(dependency.use);
          if (!DATA_CONTRACT_AUTHORITY_ARTIFACT_KINDS.has(artifactKind)) {
            issues.push(
              DATA_CONTRACT_MESSAGES.authorityDependencyArtifactKindUnsupported(
                prefix,
                dependencyIndex,
                artifactKind,
              ),
            );
          }
          if (!DATA_CONTRACT_AUTHORITY_USES.has(use)) {
            issues.push(
              DATA_CONTRACT_MESSAGES.authorityDependencyUseUnsupported(
                prefix,
                dependencyIndex,
                use,
              ),
            );
          }
          const dependencyKey = `${artifactKind}\u0000${use}`;
          if (dependencyKeys.has(dependencyKey)) {
            issues.push(
              DATA_CONTRACT_MESSAGES.authorityDependencyDuplicate(prefix, artifactKind, use),
            );
          }
          dependencyKeys.add(dependencyKey);
        });
      }

      const identityFields: Array<[string, unknown]> = [
        ["purpose", upstream.purpose],
        ["role", upstream.role],
        ["inputKind", upstream.inputKind],
        ["provenanceClass", upstream.provenanceClass],
        ["status", upstream.status],
      ];
      for (const [field, expected] of identityFields) {
        if (nonEmptyString(requirement[field]) !== nonEmptyString(expected)) {
          issues.push(DATA_CONTRACT_MESSAGES.requirementFieldMustPreserveUpstream(prefix, field, expected));
        }
      }

      const claimIds = readStringArray(
        requirement,
        "requiredForClaimIds",
        issues,
        `${prefix}.requiredForClaimIds`,
      );
      if (!sameStringSet(claimIds, upstream.requiredForClaimIds)) {
        issues.push(DATA_CONTRACT_MESSAGES.requirementClaimIdsMustPreserveSet(prefix));
      }
      const evidenceIds = readStringArray(
        requirement,
        "requiredEvidenceIds",
        issues,
        `${prefix}.requiredEvidenceIds`,
      );
      if (!sameStringSet(evidenceIds, upstream.requiredEvidenceIds)) {
        issues.push(DATA_CONTRACT_MESSAGES.requirementEvidenceIdsMustPreserveSet(prefix));
      }

      const continuityArrays: Array<[string, string, string[], string[]]> = [
        ["requiredFields", "expectedFields", requiredFields, upstream.expectedFields],
        ["acceptedSources", "sourceCandidates", acceptedSources, upstream.sourceCandidates],
        ["validationChecks", "validationCheck", validationChecks, [upstream.validationCheck]],
      ];
      for (const [field, upstreamField, actual, expected] of continuityArrays) {
        const normalizedExpected = expected.map(nonEmptyString).filter(Boolean);
        if (!normalizedExpected.every((entry) => actual.includes(entry))) {
          issues.push(
            DATA_CONTRACT_MESSAGES.requirementArrayMustIncludeUpstreamEntries(
              prefix,
              field,
              upstreamField,
            ),
          );
        }
      }
      for (const [field, expected] of [
        ["materializationRoute", upstream.extractionRoute],
        ["missingAction", upstream.fallbackIfMissing],
      ] as const) {
        if (nonEmptyString(requirement[field]) !== nonEmptyString(expected)) {
          issues.push(
            DATA_CONTRACT_MESSAGES.requirementFieldMustPreserveUpstream(prefix, field, expected),
          );
        }
      }
    });
  }

  for (const duplicate of duplicates(requirementIds)) {
    issues.push(DATA_CONTRACT_MESSAGES.requirementsDuplicateDataNeedId(duplicate));
  }
  if (!sameStringSet(requirementIds, expectedInputIds)) {
    issues.push(DATA_CONTRACT_MESSAGES.requirementsMustCoverEveryDataNeedId);
  }

  const csvPolicy = asRecord(artifactJson.csvPolicy);
  const rows = artifactJson.simpleNumericCsvRows;
  if (!csvPolicy) {
    issues.push(DATA_CONTRACT_MESSAGES.csvPolicyMustBeObject);
  }
  if (!Array.isArray(rows)) {
    issues.push(DATA_CONTRACT_MESSAGES.arrayRequired("simpleNumericCsvRows"));
  }
  if (csvPolicy) {
    if (typeof csvPolicy.generateCsv !== "boolean") {
      issues.push(DATA_CONTRACT_MESSAGES.generateCsvMustBeBoolean);
    }
    if (!nonEmptyString(csvPolicy.reason)) {
      issues.push(DATA_CONTRACT_MESSAGES.csvReasonRequired);
    }
    const columns = readStringArray(csvPolicy, "columns", issues, "csvPolicy.columns");
    if (csvPolicy.generateCsv === false) {
      if (columns.length) {
        issues.push(DATA_CONTRACT_MESSAGES.csvColumnsMustBeEmptyWhenDisabled);
      }
      if (Array.isArray(rows) && rows.length) {
        issues.push(DATA_CONTRACT_MESSAGES.csvRowsMustBeEmptyWhenDisabled);
      }
    }
    if (csvPolicy.generateCsv === true) {
      if (!columns.length) {
        issues.push(DATA_CONTRACT_MESSAGES.csvColumnsRequiredWhenEnabled);
      }
      if (!Array.isArray(rows) || !rows.length) {
        issues.push(DATA_CONTRACT_MESSAGES.csvRowsRequiredWhenEnabled);
      }
    }
  }

  if (Array.isArray(rows)) {
    rows.forEach((rowValue, index) => {
      const row = asRecord(rowValue);
      if (!row) {
        issues.push(DATA_CONTRACT_MESSAGES.csvRowMustBeObject(index));
        return;
      }
      const dataNeedId = nonEmptyString(row.data_need_id);
      const upstream = expectedInputs.get(dataNeedId);
      if (!upstream) {
        issues.push(DATA_CONTRACT_MESSAGES.csvRowDataNeedIdUnknown(index, dataNeedId));
        return;
      }
      if (!CSV_COMPATIBLE_INPUT_KINDS.has(
        upstream.inputKind as NonNullable<ResearchDataNeedItem["inputKind"]>,
      )) {
        issues.push(
          DATA_CONTRACT_MESSAGES.csvRowIncompatibleInputKind(index, upstream.inputKind, dataNeedId),
        );
      }
      if (!CSV_MATERIALIZABLE_STATUSES.has(upstream.status)) {
        issues.push(
          DATA_CONTRACT_MESSAGES.csvRowNotYetAcquired(index, dataNeedId, upstream.status),
        );
      }
    });
  }

  const nextStage = nonEmptyString(artifactJson.nextStage);
  if (!NEXT_STAGES.has(nextStage)) {
    issues.push(DATA_CONTRACT_MESSAGES.nextStageUnsupported(nextStage));
  }
  const expectedNextStages = status === "ready_for_intake"
    ? ["Data Intake Validation"]
    : status === "needs_materialization"
      ? ["Data Auto Acquisition"]
      : status === "no_data_handoff_required"
        ? ["Derivation Plan"]
        : status === "blocked"
          ? ["Data-Need Check", "Research Contract"]
          : [];
  if (expectedNextStages.length && !expectedNextStages.includes(nextStage)) {
    issues.push(DATA_CONTRACT_MESSAGES.statusMustRouteTo(status, expectedNextStages));
  }
  if (
    status === "ready_for_intake" &&
    dataNeedCheckRequiresAutoAcquisition(
      dataNeedCheck,
      options.claimEvidenceContract,
      options.externalDataAcquisitionEnabled === true,
    )
  ) {
    issues.push(DATA_CONTRACT_MESSAGES.readyForIntakeCannotSkipMaterialization);
  }

  if (!Array.isArray(artifactJson.issues)) {
    issues.push(DATA_CONTRACT_MESSAGES.arrayRequired("issues"));
  }

  return issues;
}

/**
 * Requirement fields the Data Contract must carry verbatim from the current Data-Need
 * Check item, paired with the upstream field they echo. The validator demands exact
 * equality for every one of them, so the engine copies them instead of asking the model
 * to transcribe them.
 */
const DATA_CONTRACT_REQUIREMENT_ECHO_STRING_FIELDS: ReadonlyArray<
  readonly [field: string, upstreamField: keyof ResearchDataNeedItem]
> = [
  ["purpose", "purpose"],
  ["role", "role"],
  ["inputKind", "inputKind"],
  ["provenanceClass", "provenanceClass"],
  ["status", "status"],
  ["materializationRoute", "extractionRoute"],
  ["missingAction", "fallbackIfMissing"],
];

const DATA_CONTRACT_REQUIREMENT_ECHO_ARRAY_FIELDS: ReadonlyArray<
  readonly [field: string, upstreamField: "requiredForClaimIds" | "requiredEvidenceIds"]
> = [
  ["requiredForClaimIds", "requiredForClaimIds"],
  ["requiredEvidenceIds", "requiredEvidenceIds"],
];

/**
 * materializeArtifactJson hook for the Data Contract transport. It copies only values the
 * engine already holds into the fields that must echo them: selectedIdeaId,
 * sourceDataNeedCheckId, and downstreamGeneratedEvidenceIds from the current Data-Need
 * Check, and - for every requirement whose dataNeedId is a current D-ID - that item's
 * purpose, role, inputKind, provenanceClass, status, requiredForClaimIds,
 * requiredEvidenceIds, extractionRoute (as materializationRoute), and fallbackIfMissing
 * (as missingAction), and completes requiredFields / acceptedSources / validationChecks
 * with every expectedFields / sourceCandidates / validationCheck entry the API left out
 * (a union: the API's own entries and their order are kept). A requirement whose
 * dataNeedId is unknown, and the contract-level
 * status, nextStage, issues, csvPolicy, and simpleNumericCsvRows, are left exactly as
 * authored: the API's disagreement channel stays status=blocked + nextStage=Data-Need
 * Check. An upstream field that carries no value is not written. Never emits defects;
 * the validator still judges the accepted artifact. Applying the hook to its own output
 * changes nothing.
 */
export function materializeDataContractArtifactJson(
  artifactJson: Record<string, unknown>,
  dataNeedCheck: ResearchDataNeedCheckArtifact,
  expectedSelectedIdeaId: string,
): { artifactJson: Record<string, unknown>; issues: string[] } {
  const accepted = structuredClone(artifactJson);
  accepted.selectedIdeaId = expectedSelectedIdeaId;
  if (nonEmptyString(dataNeedCheck.id)) {
    accepted.sourceDataNeedCheckId = dataNeedCheck.id;
  }
  if (Array.isArray(dataNeedCheck.downstreamGeneratedEvidenceIds)) {
    accepted.downstreamGeneratedEvidenceIds = [...dataNeedCheck.downstreamGeneratedEvidenceIds];
  }
  const upstreamById = new Map(
    (dataNeedCheck.inputs ?? []).map((input) => [nonEmptyString(input.id), input] as const),
  );
  if (Array.isArray(accepted.requirements)) {
    for (const requirementValue of accepted.requirements) {
      const requirement = asRecord(requirementValue);
      const upstream = requirement
        ? upstreamById.get(nonEmptyString(requirement.dataNeedId))
        : undefined;
      if (!requirement || !upstream) {
        continue;
      }
      for (const [field, upstreamField] of DATA_CONTRACT_REQUIREMENT_ECHO_STRING_FIELDS) {
        const upstreamValue = upstream[upstreamField];
        if (typeof upstreamValue === "string" && nonEmptyString(upstreamValue)) {
          requirement[field] = upstreamValue;
        }
      }
      for (const [field, upstreamField] of DATA_CONTRACT_REQUIREMENT_ECHO_ARRAY_FIELDS) {
        const upstreamValue = upstream[upstreamField];
        if (Array.isArray(upstreamValue)) {
          requirement[field] = [...upstreamValue];
        }
      }
      // The validator requires these three arrays to include every upstream entry verbatim
      // (a superset rule); the engine appends what the API left out and keeps the API's own
      // entries and their order. A value that is not an array counts as an empty list.
      const continuityUnions: ReadonlyArray<readonly [field: string, upstreamEntries: unknown[]]> = [
        ["requiredFields", Array.isArray(upstream.expectedFields) ? upstream.expectedFields : []],
        ["acceptedSources", Array.isArray(upstream.sourceCandidates) ? upstream.sourceCandidates : []],
        ["validationChecks", [upstream.validationCheck]],
      ];
      for (const [field, upstreamEntries] of continuityUnions) {
        const expectedEntries = upstreamEntries.map(nonEmptyString).filter(Boolean);
        if (expectedEntries.length === 0) {
          continue;
        }
        const current = Array.isArray(requirement[field]) ? [...(requirement[field] as unknown[])] : [];
        const present = new Set(current.map((entry) => nonEmptyString(entry)).filter(Boolean));
        for (const entry of expectedEntries) {
          if (!present.has(entry)) {
            current.push(entry);
            present.add(entry);
          }
        }
        requirement[field] = current;
      }
    }
  }
  return { artifactJson: accepted, issues: [] };
}
