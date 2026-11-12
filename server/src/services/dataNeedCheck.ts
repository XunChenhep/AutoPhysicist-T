import type {
  ResearchClaimEvidenceContract,
  ResearchClaimEvidenceRequirement,
  ResearchDataNeedCheckArtifact,
  ResearchDataNeedItem,
} from "../types.js";
import { DATA_NEED_ROUTING_MESSAGES } from "../../../shared/data-need-routing.mjs";
export { resolveDataNeedCheckContinuation } from "../../../shared/data-need-routing.mjs";
export type { DataNeedCheckContinuation } from "../../../shared/data-need-routing.mjs";

const CURRENT_OVERALL_STATUSES = new Set<ResearchDataNeedCheckArtifact["overallStatus"]>([
  "ready_for_derivation_plan",
  "ready_for_derivation_plan_no_data_handoff",
  "needs_extraction_before_derivation",
  "blocked_needs_api_acquisition",
]);

const CURRENT_INPUT_STATUSES = new Set<ResearchDataNeedItem["status"]>([
  "available",
  "candidate_needs_extraction",
  "requires_api_acquisition",
  "missing",
  "deferred",
]);

const INPUT_ROLES = new Set<NonNullable<ResearchDataNeedItem["role"]>>([
  "load_bearing",
  "supporting",
  "optional",
]);

const INPUT_KINDS = new Set<NonNullable<ResearchDataNeedItem["inputKind"]>>([
  "source_material",
  "literature_evidence",
  "numerical_data",
  "theory_authority",
  "optional_context",
]);

const PROVENANCE_CLASSES = new Set<NonNullable<ResearchDataNeedItem["provenanceClass"]>>([
  "source_explicit",
  "source_visual_only",
  "source_implicit",
  "external",
]);

const DOWNSTREAM_EVIDENCE_KINDS = new Set(["derivation", "program", "review"]);
const RECOMMENDED_NEXT_STAGES = new Set([
  "Data Contract",
  "Derivation Plan",
  "Research Contract",
  "Idea Generation",
]);
const REPAIR_TARGETS = new Set([
  "Research Contract",
  "Research Target Contract",
  "Idea Generation",
  "Data-Need Check",
]);

function dataNeedIsPublicScholarlyAuthority(
  input: ResearchDataNeedItem,
  contract?: ResearchClaimEvidenceContract | null,
): boolean {
  if (input.inputKind === "literature_evidence" || input.inputKind === "theory_authority") {
    return true;
  }
  if (!input.requiredEvidenceIds.length || !contract?.evidenceRequirements?.length) {
    return false;
  }
  const requirementKinds = new Map(
    contract.evidenceRequirements.map((requirement) => [requirement.id, requirement.kind] as const),
  );
  const boundKinds = input.requiredEvidenceIds
    .map((evidenceId) => requirementKinds.get(evidenceId))
    .filter((kind): kind is ResearchClaimEvidenceRequirement["kind"] => Boolean(kind));
  return boundKinds.length > 0 && boundKinds.every((kind) => kind === "literature");
}

/**
 * Routes Data Auto Acquisition only when the API-authored Data-Need Check
 * marked an item for extraction or acquisition. Enabling external acquisition
 * grants permission; it does not turn available or deferred inputs into work.
 */
export function dataNeedCheckRequiresAutoAcquisition(
  dataNeedCheck: ResearchDataNeedCheckArtifact | null | undefined,
  contract: ResearchClaimEvidenceContract | null | undefined,
  externalDataAcquisitionEnabled: boolean,
): boolean {
  return Boolean(
    dataNeedCheck?.inputs?.some(
      (input) =>
        input.status === "candidate_needs_extraction" ||
        (input.status === "requires_api_acquisition" &&
          (externalDataAcquisitionEnabled || dataNeedIsPublicScholarlyAuthority(input, contract))),
    ),
  );
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function nonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

// P0 refactor: every validation defect emitted by the Data-Need Check
// validator below is worded here, in ONE frozen template set, so tests (and
// any operator tooling that matches on these defects) anchor on the constant
// rather than restating implementation text. Sentence shapes shared by several
// defect sites (e.g. "<field> has unsupported value <value>") intentionally
// use a single template so the emitting sites can never drift apart.
export const DATA_NEED_CHECK_MESSAGES = Object.freeze({
  // Shapes shared across several defect sites.
  mustBeArray: (field: string): string => `${field} must be an array.`,
  mustBeNonEmptyString: (field: string): string => `${field} must be a non-empty string.`,
  entryMustBeNonEmptyString: (field: string, index: number): string =>
    `${field}[${index}] must be a non-empty string.`,
  entryMustBeObject: (field: string, index: number): string =>
    `${field}[${index}] must be an object.`,
  hasUnsupportedValue: (field: string, value: string): string =>
    `${field} has unsupported value ${value || "[empty]"}.`,
  hasUnsupportedCurrentValue: (field: string, value: string): string =>
    `${field} has unsupported current value ${value || "[empty]"}.`,
  containsDuplicateEvidenceId: (field: string, evidenceId: string): string =>
    `${field} contains duplicate evidence ID ${evidenceId}.`,
  referencesUnknownContractEvidenceId: (field: string, evidenceId: string): string =>
    `${field} references unknown Research Contract evidence ID ${evidenceId}.`,
  // Top-level identity fields.
  selectedIdeaIdMustMatch: (expectedSelectedIdeaId: string): string =>
    `selectedIdeaId must equal the active idea ID ${expectedSelectedIdeaId}.`,
  userDataTemplateMustBeEmpty:
    "userDataTemplate must be empty because post-source data work is API-operated.",
  // availableEvidenceIds / downstreamGeneratedEvidenceIds classification.
  availableEvidenceContractStatusMismatch: (evidenceId: string, contractStatus: string): string =>
    `availableEvidenceIds includes ${evidenceId}, but the Research Contract classifies it as ${contractStatus}; classify it through inputs instead.`,
  bothAvailableAndDownstreamGenerated: (evidenceId: string): string =>
    `${evidenceId} cannot be both available and downstream-generated.`,
  downstreamGeneratedKindNotAllowed: (evidenceId: string, kind: string): string =>
    `downstreamGeneratedEvidenceIds may contain only derivation, program, or review evidence; ${evidenceId} is ${kind}.`,
  downstreamGeneratedOmitsFutureEvidence: (kind: string | undefined, evidenceId: string): string =>
    `downstreamGeneratedEvidenceIds omits future ${kind} evidence ${evidenceId}.`,
  // Per-input machine-contract checks.
  inputFieldMustBeApiAuthored: (prefix: string, field: string): string =>
    `${prefix}.${field} must be a non-empty API-authored string.`,
  requiredForClaimIdsMustMapClaim: (prefix: string): string =>
    `${prefix}.requiredForClaimIds must map the input to at least one accepted claim.`,
  requiredEvidenceIdsMustMapEvidence: (prefix: string): string =>
    `${prefix}.requiredEvidenceIds must map the input to at least one evidence obligation.`,
  containsDuplicateClaimId: (prefix: string, claimId: string): string =>
    `${prefix}.requiredForClaimIds contains duplicate claim ID ${claimId}.`,
  referencesUnknownClaimId: (prefix: string, claimId: string): string =>
    `${prefix}.requiredForClaimIds references unknown accepted claim ID ${claimId}.`,
  claimLinkNotContracted: (prefix: string, claimId: string): string =>
    `${prefix}.requiredForClaimIds includes ${claimId}, but none of its requiredEvidenceIds is contracted for that claim.`,
  mixedEvidenceKinds: (prefix: string, kinds: Iterable<string>): string =>
    `${prefix}.requiredEvidenceIds mixes Research Contract evidence kinds ${[...kinds].join(", ")}; use separate Data-Need IDs so each authority or payload can be acquired and validated independently.`,
  roleMustBeLoadBearing: (prefix: string): string =>
    `${prefix}.role must be load_bearing because it links a load-bearing Research Contract evidence requirement.`,
  inputIncludesFutureEvidence: (prefix: string, kind: string | undefined, evidenceId: string): string =>
    `${prefix}.requiredEvidenceIds includes future ${kind} evidence ${evidenceId}; classify it in downstreamGeneratedEvidenceIds instead of inputs.`,
  bothAvailableAndInput: (evidenceId: string): string =>
    `${evidenceId} cannot be both available and classified through inputs.`,
  inputIncludesContractAvailableEvidence: (prefix: string, evidenceId: string): string =>
    `${prefix}.requiredEvidenceIds includes Research Contract available evidence ${evidenceId}; classify it in availableEvidenceIds instead of inputs.`,
  duplicateDataNeedId: (dataNeedId: string): string =>
    `inputs contains duplicate data-need ID ${dataNeedId}.`,
  // Contract-side coverage of every non-downstream evidence obligation.
  contractAvailableEvidenceMustBeClassifiedAvailable: (evidenceId: string): string =>
    `Research Contract available evidence ID ${evidenceId} must be classified in availableEvidenceIds.`,
  contractEvidenceMustBeClassifiedThroughInputs: (
    status: string,
    kind: string,
    evidenceId: string,
  ): string =>
    `Research Contract ${status} ${kind} evidence ID ${evidenceId} must be classified through inputs.`,
  // Status and routing consistency.
  ...DATA_NEED_ROUTING_MESSAGES,
});

function requireStringArray(
  record: Record<string, unknown>,
  field: string,
  issues: string[],
  label = field,
): string[] {
  const value = record[field];
  if (!Array.isArray(value)) {
    issues.push(DATA_NEED_CHECK_MESSAGES.mustBeArray(label));
    return [];
  }
  const result: string[] = [];
  value.forEach((entry, index) => {
    const normalized = nonEmptyString(entry);
    if (!normalized) {
      issues.push(DATA_NEED_CHECK_MESSAGES.entryMustBeNonEmptyString(label, index));
      return;
    }
    result.push(normalized);
  });
  return result;
}

function findDuplicates(values: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      duplicates.add(value);
    }
    seen.add(value);
  }
  return [...duplicates];
}

/**
 * Verifies only the machine contract and cross-reference integrity of an
 * API-authored Data-Need Check. It deliberately does not decide which
 * scientific inputs are needed, whether evidence is sufficient, or how the
 * project should be routed.
 */
export function validateDataNeedCheckArtifactJson(
  artifactJson: Record<string, unknown>,
  contract: ResearchClaimEvidenceContract,
  expectedSelectedIdeaId: string,
): string[] {
  const issues: string[] = [];
  const claimIds = new Set(contract.allowedClaims.map((claim) => claim.id).filter(Boolean));
  const evidenceById = new Map(
    contract.evidenceRequirements
      .filter((evidence) => Boolean(evidence.id))
      .map((evidence) => [evidence.id, evidence] as const),
  );
  const downstreamEvidenceIds = new Set(
    contract.evidenceRequirements
      .filter((evidence) => DOWNSTREAM_EVIDENCE_KINDS.has(evidence.kind))
      .map((evidence) => evidence.id)
      .filter(Boolean),
  );
  const contractAvailableEvidenceIds = new Set(
    contract.evidenceRequirements
      .filter(
        (evidence) =>
          !DOWNSTREAM_EVIDENCE_KINDS.has(evidence.kind) && evidence.status === "available",
      )
      .map((evidence) => evidence.id)
      .filter(Boolean),
  );

  if (!nonEmptyString(artifactJson.id)) {
    issues.push(DATA_NEED_CHECK_MESSAGES.mustBeNonEmptyString("id"));
  }
  if (nonEmptyString(artifactJson.selectedIdeaId) !== expectedSelectedIdeaId) {
    issues.push(DATA_NEED_CHECK_MESSAGES.selectedIdeaIdMustMatch(expectedSelectedIdeaId));
  }
  if (!nonEmptyString(artifactJson.selectedIdeaTitle)) {
    issues.push(DATA_NEED_CHECK_MESSAGES.mustBeNonEmptyString("selectedIdeaTitle"));
  }
  if (!nonEmptyString(artifactJson.summary)) {
    issues.push(DATA_NEED_CHECK_MESSAGES.mustBeNonEmptyString("summary"));
  }

  const overallStatus = nonEmptyString(artifactJson.overallStatus);
  if (!CURRENT_OVERALL_STATUSES.has(overallStatus as ResearchDataNeedCheckArtifact["overallStatus"])) {
    issues.push(DATA_NEED_CHECK_MESSAGES.hasUnsupportedCurrentValue("overallStatus", overallStatus));
  }

  const availableEvidenceIds = requireStringArray(artifactJson, "availableEvidenceIds", issues);
  const declaredDownstreamEvidenceIds = requireStringArray(
    artifactJson,
    "downstreamGeneratedEvidenceIds",
    issues,
  );
  requireStringArray(artifactJson, "blockers", issues);
  const userDataTemplate = requireStringArray(artifactJson, "userDataTemplate", issues);
  if (userDataTemplate.length) {
    issues.push(DATA_NEED_CHECK_MESSAGES.userDataTemplateMustBeEmpty);
  }

  for (const duplicate of findDuplicates(availableEvidenceIds)) {
    issues.push(DATA_NEED_CHECK_MESSAGES.containsDuplicateEvidenceId("availableEvidenceIds", duplicate));
  }
  for (const duplicate of findDuplicates(declaredDownstreamEvidenceIds)) {
    issues.push(
      DATA_NEED_CHECK_MESSAGES.containsDuplicateEvidenceId("downstreamGeneratedEvidenceIds", duplicate),
    );
  }

  const availableEvidenceSet = new Set(availableEvidenceIds);
  const declaredDownstreamEvidenceSet = new Set(declaredDownstreamEvidenceIds);
  for (const evidenceId of availableEvidenceIds) {
    const evidence = evidenceById.get(evidenceId);
    if (!evidence) {
      issues.push(
        DATA_NEED_CHECK_MESSAGES.referencesUnknownContractEvidenceId("availableEvidenceIds", evidenceId),
      );
    } else if (!DOWNSTREAM_EVIDENCE_KINDS.has(evidence.kind) && evidence.status !== "available") {
      issues.push(
        DATA_NEED_CHECK_MESSAGES.availableEvidenceContractStatusMismatch(evidenceId, evidence.status),
      );
    }
    if (declaredDownstreamEvidenceSet.has(evidenceId)) {
      issues.push(DATA_NEED_CHECK_MESSAGES.bothAvailableAndDownstreamGenerated(evidenceId));
    }
  }
  for (const evidenceId of declaredDownstreamEvidenceIds) {
    const evidence = evidenceById.get(evidenceId);
    if (!evidence) {
      issues.push(
        DATA_NEED_CHECK_MESSAGES.referencesUnknownContractEvidenceId(
          "downstreamGeneratedEvidenceIds",
          evidenceId,
        ),
      );
    } else if (!DOWNSTREAM_EVIDENCE_KINDS.has(evidence.kind)) {
      issues.push(DATA_NEED_CHECK_MESSAGES.downstreamGeneratedKindNotAllowed(evidenceId, evidence.kind));
    }
  }
  for (const evidenceId of downstreamEvidenceIds) {
    if (!declaredDownstreamEvidenceSet.has(evidenceId)) {
      issues.push(
        DATA_NEED_CHECK_MESSAGES.downstreamGeneratedOmitsFutureEvidence(
          evidenceById.get(evidenceId)?.kind,
          evidenceId,
        ),
      );
    }
  }

  const inputsValue = artifactJson.inputs;
  const inputEvidenceIds = new Set<string>();
  const inputIds: string[] = [];
  if (!Array.isArray(inputsValue)) {
    issues.push(DATA_NEED_CHECK_MESSAGES.mustBeArray("inputs"));
  } else {
    inputsValue.forEach((inputValue, index) => {
      const input = asRecord(inputValue);
      if (!input) {
        issues.push(DATA_NEED_CHECK_MESSAGES.entryMustBeObject("inputs", index));
        return;
      }
      const prefix = `inputs[${index}]`;
      const inputId = nonEmptyString(input.id);
      if (!inputId) {
        issues.push(DATA_NEED_CHECK_MESSAGES.mustBeNonEmptyString(`${prefix}.id`));
      } else {
        inputIds.push(inputId);
      }
      for (const field of [
        "label",
        "purpose",
        "extractionRoute",
        "validationCheck",
        "fallbackIfMissing",
      ]) {
        if (!nonEmptyString(input[field])) {
          issues.push(DATA_NEED_CHECK_MESSAGES.inputFieldMustBeApiAuthored(prefix, field));
        }
      }

      const role = nonEmptyString(input.role);
      if (!INPUT_ROLES.has(role as NonNullable<ResearchDataNeedItem["role"]>)) {
        issues.push(DATA_NEED_CHECK_MESSAGES.hasUnsupportedValue(`${prefix}.role`, role));
      }
      const inputKind = nonEmptyString(input.inputKind);
      if (!INPUT_KINDS.has(inputKind as NonNullable<ResearchDataNeedItem["inputKind"]>)) {
        issues.push(DATA_NEED_CHECK_MESSAGES.hasUnsupportedValue(`${prefix}.inputKind`, inputKind));
      }
      const provenanceClass = nonEmptyString(input.provenanceClass);
      if (!PROVENANCE_CLASSES.has(
        provenanceClass as NonNullable<ResearchDataNeedItem["provenanceClass"]>,
      )) {
        issues.push(
          DATA_NEED_CHECK_MESSAGES.hasUnsupportedValue(`${prefix}.provenanceClass`, provenanceClass),
        );
      }
      const status = nonEmptyString(input.status);
      if (!CURRENT_INPUT_STATUSES.has(status as ResearchDataNeedItem["status"])) {
        issues.push(DATA_NEED_CHECK_MESSAGES.hasUnsupportedCurrentValue(`${prefix}.status`, status));
      }

      const requiredForClaimIds = requireStringArray(
        input,
        "requiredForClaimIds",
        issues,
        `${prefix}.requiredForClaimIds`,
      );
      const requiredEvidenceIds = requireStringArray(
        input,
        "requiredEvidenceIds",
        issues,
        `${prefix}.requiredEvidenceIds`,
      );
      requireStringArray(input, "expectedFields", issues, `${prefix}.expectedFields`);
      requireStringArray(input, "sourceCandidates", issues, `${prefix}.sourceCandidates`);
      if (!requiredForClaimIds.length) {
        issues.push(DATA_NEED_CHECK_MESSAGES.requiredForClaimIdsMustMapClaim(prefix));
      }
      if (!requiredEvidenceIds.length) {
        issues.push(DATA_NEED_CHECK_MESSAGES.requiredEvidenceIdsMustMapEvidence(prefix));
      }
      for (const duplicate of findDuplicates(requiredForClaimIds)) {
        issues.push(DATA_NEED_CHECK_MESSAGES.containsDuplicateClaimId(prefix, duplicate));
      }
      for (const duplicate of findDuplicates(requiredEvidenceIds)) {
        issues.push(
          DATA_NEED_CHECK_MESSAGES.containsDuplicateEvidenceId(`${prefix}.requiredEvidenceIds`, duplicate),
        );
      }
      for (const claimId of requiredForClaimIds) {
        if (!claimIds.has(claimId)) {
          issues.push(DATA_NEED_CHECK_MESSAGES.referencesUnknownClaimId(prefix, claimId));
        }
      }
      const linkedEvidence = requiredEvidenceIds
        .map((evidenceId) => evidenceById.get(evidenceId))
        .filter((evidence): evidence is ResearchClaimEvidenceRequirement => Boolean(evidence));
      const linkedClaimIds = new Set(linkedEvidence.flatMap((evidence) => evidence.claimIds));
      for (const claimId of requiredForClaimIds) {
        if (claimIds.has(claimId) && !linkedClaimIds.has(claimId)) {
          issues.push(DATA_NEED_CHECK_MESSAGES.claimLinkNotContracted(prefix, claimId));
        }
      }
      const linkedEvidenceKinds = new Set(linkedEvidence.map((evidence) => evidence.kind));
      if (linkedEvidenceKinds.size > 1) {
        issues.push(DATA_NEED_CHECK_MESSAGES.mixedEvidenceKinds(prefix, linkedEvidenceKinds));
      }
      if (
        linkedEvidence.some((evidence) => evidence.role === "load_bearing") &&
        role !== "load_bearing"
      ) {
        issues.push(DATA_NEED_CHECK_MESSAGES.roleMustBeLoadBearing(prefix));
      }
      for (const evidenceId of requiredEvidenceIds) {
        inputEvidenceIds.add(evidenceId);
        const evidence = evidenceById.get(evidenceId);
        if (!evidence) {
          issues.push(
            DATA_NEED_CHECK_MESSAGES.referencesUnknownContractEvidenceId(
              `${prefix}.requiredEvidenceIds`,
              evidenceId,
            ),
          );
        }
        if (downstreamEvidenceIds.has(evidenceId)) {
          issues.push(
            DATA_NEED_CHECK_MESSAGES.inputIncludesFutureEvidence(
              prefix,
              evidenceById.get(evidenceId)?.kind,
              evidenceId,
            ),
          );
        }
        if (availableEvidenceSet.has(evidenceId)) {
          issues.push(DATA_NEED_CHECK_MESSAGES.bothAvailableAndInput(evidenceId));
        }
        if (
          evidence &&
          !DOWNSTREAM_EVIDENCE_KINDS.has(evidence.kind) &&
          evidence.status === "available"
        ) {
          issues.push(
            DATA_NEED_CHECK_MESSAGES.inputIncludesContractAvailableEvidence(prefix, evidenceId),
          );
        }
      }
    });
  }
  for (const duplicate of findDuplicates(inputIds)) {
    issues.push(DATA_NEED_CHECK_MESSAGES.duplicateDataNeedId(duplicate));
  }

  for (const [evidenceId, evidence] of evidenceById) {
    if (DOWNSTREAM_EVIDENCE_KINDS.has(evidence.kind)) {
      continue;
    }
    if (contractAvailableEvidenceIds.has(evidenceId)) {
      if (!availableEvidenceSet.has(evidenceId)) {
        issues.push(
          DATA_NEED_CHECK_MESSAGES.contractAvailableEvidenceMustBeClassifiedAvailable(evidenceId),
        );
      }
      continue;
    }
    if (!inputEvidenceIds.has(evidenceId)) {
      issues.push(
        DATA_NEED_CHECK_MESSAGES.contractEvidenceMustBeClassifiedThroughInputs(
          evidence.status,
          evidence.kind,
          evidenceId,
        ),
      );
    }
  }

  const inputsCount = Array.isArray(inputsValue) ? inputsValue.length : 0;
  if (overallStatus === "ready_for_derivation_plan_no_data_handoff" && inputsCount !== 0) {
    issues.push(DATA_NEED_CHECK_MESSAGES.noDataHandoffRequiresEmptyInputs);
  }
  if (inputsCount === 0 && overallStatus !== "ready_for_derivation_plan_no_data_handoff") {
    issues.push(DATA_NEED_CHECK_MESSAGES.emptyInputsRequireNoDataHandoff);
  }

  const recommendedNextStage = nonEmptyString(artifactJson.recommendedNextStage);
  if (!RECOMMENDED_NEXT_STAGES.has(recommendedNextStage)) {
    issues.push(
      DATA_NEED_CHECK_MESSAGES.hasUnsupportedValue("recommendedNextStage", recommendedNextStage),
    );
  }
  if (
    overallStatus === "ready_for_derivation_plan_no_data_handoff" &&
    recommendedNextStage !== "Derivation Plan"
  ) {
    issues.push(DATA_NEED_CHECK_MESSAGES.noDataHandoffMustRecommendDerivationPlan);
  }
  if (
    recommendedNextStage === "Derivation Plan" &&
    (inputsCount !== 0 || overallStatus !== "ready_for_derivation_plan_no_data_handoff")
  ) {
    issues.push(DATA_NEED_CHECK_MESSAGES.derivationPlanRequiresNoDataHandoff);
  }

  if (!Array.isArray(artifactJson.repairRoutes)) {
    issues.push(DATA_NEED_CHECK_MESSAGES.mustBeArray("repairRoutes"));
  } else {
    artifactJson.repairRoutes.forEach((routeValue, index) => {
      const route = asRecord(routeValue);
      if (!route) {
        issues.push(DATA_NEED_CHECK_MESSAGES.entryMustBeObject("repairRoutes", index));
        return;
      }
      const target = nonEmptyString(route.target);
      if (!REPAIR_TARGETS.has(target)) {
        issues.push(DATA_NEED_CHECK_MESSAGES.hasUnsupportedValue(`repairRoutes[${index}].target`, target));
      }
      if (!nonEmptyString(route.trigger)) {
        issues.push(DATA_NEED_CHECK_MESSAGES.mustBeNonEmptyString(`repairRoutes[${index}].trigger`));
      }
      if (!nonEmptyString(route.action)) {
        issues.push(DATA_NEED_CHECK_MESSAGES.mustBeNonEmptyString(`repairRoutes[${index}].action`));
      }
    });
  }

  return issues;
}

/**
 * Identity values of a Data-Need Check that the engine already holds: the active idea id
 * and the two evidence-id sets the Research Contract defines mechanically
 * (downstream-generated = every derivation/program/review requirement; contract-available
 * = every other requirement whose status is available). One derivation serves the
 * materialization hook, the validator, and the tests, so the injected values can never
 * drift from what the validator demands.
 */
export interface DataNeedCheckEngineEchoFields {
  selectedIdeaId: string;
  contractAvailableEvidenceIds: string[];
  downstreamGeneratedEvidenceIds: string[];
}

export function resolveDataNeedCheckEngineEchoFields(
  contract: ResearchClaimEvidenceContract,
  expectedSelectedIdeaId: string,
): DataNeedCheckEngineEchoFields {
  const requirements = (contract.evidenceRequirements ?? []).filter((evidence) =>
    Boolean(nonEmptyString(evidence.id)),
  );
  return {
    selectedIdeaId: expectedSelectedIdeaId,
    contractAvailableEvidenceIds: [
      ...new Set(
        requirements
          .filter(
            (evidence) =>
              !DOWNSTREAM_EVIDENCE_KINDS.has(evidence.kind) && evidence.status === "available",
          )
          .map((evidence) => nonEmptyString(evidence.id)),
      ),
    ],
    downstreamGeneratedEvidenceIds: [
      ...new Set(
        requirements
          .filter((evidence) => DOWNSTREAM_EVIDENCE_KINDS.has(evidence.kind))
          .map((evidence) => nonEmptyString(evidence.id)),
      ),
    ],
  };
}

/**
 * Appends every engine-known id the API left out, keeping the API's own entries (and their
 * order) untouched; a value that is not an array counts as an empty list.
 */
function completeEvidenceIdList(value: unknown, engineIds: readonly string[]): unknown[] {
  const accepted = Array.isArray(value) ? [...value] : [];
  const present = new Set(accepted.map((entry) => nonEmptyString(entry)).filter(Boolean));
  for (const evidenceId of engineIds) {
    if (!present.has(evidenceId)) {
      accepted.push(evidenceId);
      present.add(evidenceId);
    }
  }
  return accepted;
}

/**
 * materializeArtifactJson hook for the Data-Need Check transport. It copies only values
 * the engine already holds into the fields that must echo them: selectedIdeaId is set to
 * the active idea id; availableEvidenceIds and downstreamGeneratedEvidenceIds are completed
 * with every Research Contract evidence id the engine classifies there (an id the API
 * listed is kept in place, and an id that does not belong stays a validator defect - the
 * completion is a union, never a substitution). inputs, overallStatus, blockers,
 * recommendedNextStage, repairRoutes, and every other field are left exactly as authored,
 * so an input that cites contract-available evidence remains the API's own defect to
 * repair. Never emits defects; the validator still judges the accepted artifact. Applying
 * the hook to its own output changes nothing.
 */
export function materializeDataNeedCheckArtifactJson(
  artifactJson: Record<string, unknown>,
  contract: ResearchClaimEvidenceContract,
  expectedSelectedIdeaId: string,
): { artifactJson: Record<string, unknown>; issues: string[] } {
  const echo = resolveDataNeedCheckEngineEchoFields(contract, expectedSelectedIdeaId);
  const accepted = structuredClone(artifactJson);
  accepted.selectedIdeaId = echo.selectedIdeaId;
  accepted.availableEvidenceIds = completeEvidenceIdList(
    accepted.availableEvidenceIds,
    echo.contractAvailableEvidenceIds,
  );
  accepted.downstreamGeneratedEvidenceIds = completeEvidenceIdList(
    accepted.downstreamGeneratedEvidenceIds,
    echo.downstreamGeneratedEvidenceIds,
  );
  return { artifactJson: accepted, issues: [] };
}
