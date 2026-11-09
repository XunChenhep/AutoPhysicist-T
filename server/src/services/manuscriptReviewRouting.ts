import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

type JsonRecord = Record<string, unknown>;

const navigatorStageById = new Map(
  WORKFLOW_DEFINITION.navigatorStages.map((stage) => [stage.id, stage]),
);

export const MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS = Object.freeze(
  WORKFLOW_DEFINITION.manuscriptReviewRepairTargetStageIds.map((stageId) => {
    const stage = navigatorStageById.get(stageId);
    if (!stage) {
      throw new Error(
        `Manuscript Review repair target ${stageId} is absent from the workflow definition.`,
      );
    }
    return stage.label;
  }),
);

export interface ManuscriptReviewPrimaryRepairRoute {
  target: string;
  reason: string;
  action: string;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function parseManuscriptReviewPrimaryRepairRoute(
  value: unknown,
): ManuscriptReviewPrimaryRepairRoute | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const target = readNonEmptyString(value.target);
  const reason = readNonEmptyString(value.reason);
  const action = readNonEmptyString(value.action);
  return target && reason && action ? { target, reason, action } : undefined;
}

// P0 refactor: validation wording lives in one exported constant so tests (and
// any operator tooling that matches on these defects) anchor on the constant
// rather than restating implementation text.
export const MANUSCRIPT_REVIEW_ROUTE_MESSAGES = Object.freeze({
  requiredForNonJournalReady: "primaryRepairRoute must be supplied for a non-journal-ready verdict.",
  mustBeObjectOrNull: "primaryRepairRoute must be a JSON object or null.",
  targetMustBeCanonical: (allowedTargets: readonly string[]): string =>
    `primaryRepairRoute.target must be one current Manuscript Review repair target: ${allowedTargets.join(" | ")}.`,
  reasonRequired: "primaryRepairRoute.reason must be a non-empty string.",
  actionRequired: "primaryRepairRoute.action must be a non-empty string.",
  mustBeNullForJournalReady: "primaryRepairRoute must be null for a journal-ready verdict.",
});

export function validateManuscriptReviewPrimaryRepairRoute(
  value: unknown,
  required: boolean,
  allowedTargets: readonly string[] = MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS,
): string[] {
  if (value === null || value === undefined) {
    return required ? [MANUSCRIPT_REVIEW_ROUTE_MESSAGES.requiredForNonJournalReady] : [];
  }
  if (!isRecord(value)) {
    return [MANUSCRIPT_REVIEW_ROUTE_MESSAGES.mustBeObjectOrNull];
  }

  const issues: string[] = [];
  const target = readNonEmptyString(value.target);
  const reason = readNonEmptyString(value.reason);
  const action = readNonEmptyString(value.action);
  if (!allowedTargets.includes(target)) {
    issues.push(MANUSCRIPT_REVIEW_ROUTE_MESSAGES.targetMustBeCanonical(allowedTargets));
  }
  if (!reason) {
    issues.push(MANUSCRIPT_REVIEW_ROUTE_MESSAGES.reasonRequired);
  }
  if (!action) {
    issues.push(MANUSCRIPT_REVIEW_ROUTE_MESSAGES.actionRequired);
  }
  if (!required) {
    issues.push(MANUSCRIPT_REVIEW_ROUTE_MESSAGES.mustBeNullForJournalReady);
  }
  return issues;
}
