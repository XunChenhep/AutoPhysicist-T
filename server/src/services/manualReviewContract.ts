import type {
  ResearchManuscriptReviewFinding,
  ResearchWorkflowGenerationKind,
  ResearchWorkflowGenerationRunState,
} from "../types.js";

/**
 * An API-authored workflow artifact contradicted its declared schema or a
 * cross-field scientific contract. Only this error class is eligible for the
 * persisted "artifact needs retry" checkpoint; operational failures must keep
 * their original identity and propagate to the normal diagnostics path.
 */
export class WorkflowArtifactContractError extends Error {
  override readonly name = "WorkflowArtifactContractError";
  /**
   * Exact stage label of the call whose artifact failed, set at the throw site (never
   * parsed back out of the message text). The stage-rerun fuse records it so a kind whose
   * runs contain several labelled calls arms the degraded-artifact directive only for the
   * call that actually failed. Absent when the throw site has no call label.
   */
  readonly stageLabel?: string;

  constructor(message: string, options?: ErrorOptions & { stageLabel?: string }) {
    super(message, options);
    const stageLabel = options?.stageLabel?.trim();
    if (stageLabel) {
      this.stageLabel = stageLabel;
    }
  }
}

export function workflowArtifactContractError(
  message: string,
  cause?: unknown,
  stageLabel?: string,
): WorkflowArtifactContractError {
  return new WorkflowArtifactContractError(message, {
    ...(cause === undefined ? {} : { cause }),
    ...(stageLabel ? { stageLabel } : {}),
  });
}

export function requireWorkflowArtifactEnumValue<T extends string>(
  input: unknown,
  allowed: readonly T[],
  fieldLabel: string,
  synonyms: Record<string, T> = {},
): T {
  const raw = (typeof input === "string" ? input : "").trim().toLowerCase();
  const direct = allowed.find((value) => value.toLowerCase() === raw);
  const resolved = direct ?? synonyms[raw];
  if (!resolved) {
    throw workflowArtifactContractError(
      `${fieldLabel} must be explicitly authored by the API as one of: ${allowed.join(", ")}.`,
    );
  }
  return resolved;
}

export function hasBlockingManuscriptRefereeFinding(
  findings: readonly Pick<ResearchManuscriptReviewFinding, "severity">[],
): boolean {
  return findings.some((finding) =>
    finding.severity === "blocking" || finding.severity === "major"
  );
}

const MANUSCRIPT_REVIEW_REQUIRED_STRING_ARRAYS = [
  "passedChecks",
  "issues",
  "failedChecks",
  "refereeFindings",
  "requiredActions",
  "journalLevelIssues",
  "requiredJournalActions",
  "journalLevelChecks",
] as const;

/**
 * Validates the evidence-bearing arrays that decide whether Manuscript Review
 * can claim a clean gate. Missing or malformed evidence must not be normalized
 * to an empty list because that would turn an incomplete referee response into
 * a journal-ready verdict.
 */
export function collectManuscriptReviewEvidenceSchemaIssues(
  artifact: Record<string, unknown>,
  allowedRepairTargets: readonly string[],
): string[] {
  const issues: string[] = [];
  for (const key of MANUSCRIPT_REVIEW_REQUIRED_STRING_ARRAYS) {
    const value = artifact[key];
    if (!Array.isArray(value)) {
      issues.push(`${key} must be an explicit array.`);
      continue;
    }
    if (key !== "refereeFindings") {
      value.forEach((entry, index) => {
        if (typeof entry !== "string" || !entry.trim()) {
          issues.push(`${key}[${index}] must be a non-empty string.`);
        }
      });
    }
  }

  if (!Array.isArray(artifact.refereeFindings)) {
    return issues;
  }

  const allowedSeverities = new Set(["blocking", "major", "minor", "observation"]);
  artifact.refereeFindings.forEach((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      issues.push(`refereeFindings[${index}] must be a JSON object.`);
      return;
    }
    const record = entry as Record<string, unknown>;
    const severity = typeof record.severity === "string" ? record.severity.trim().toLowerCase() : "";
    if (!allowedSeverities.has(severity)) {
      issues.push(
        `refereeFindings[${index}].severity must be blocking, major, minor, or observation.`,
      );
    }
    for (const key of ["category", "location", "finding"] as const) {
      if (typeof record[key] !== "string" || !record[key].trim()) {
        issues.push(`refereeFindings[${index}].${key} must be a non-empty string.`);
      }
    }
    for (const key of ["requiredAction", "repairTarget"] as const) {
      if (typeof record[key] !== "string") {
        issues.push(`refereeFindings[${index}].${key} must be a string.`);
      }
    }
    const requiredAction = typeof record.requiredAction === "string" ? record.requiredAction.trim() : "";
    const repairTarget = typeof record.repairTarget === "string" ? record.repairTarget.trim() : "";
    if (severity === "blocking" || severity === "major") {
      if (!requiredAction) {
        issues.push(
          `refereeFindings[${index}].requiredAction must be non-empty for ${severity} findings.`,
        );
      }
      if (!repairTarget) {
        issues.push(
          `refereeFindings[${index}].repairTarget must be non-empty for ${severity} findings.`,
        );
      }
    }
    if (repairTarget && !allowedRepairTargets.includes(repairTarget)) {
      issues.push(
        `refereeFindings[${index}].repairTarget must be one current canonical repair target.`,
      );
    }
  });

  return issues;
}

export function collectJournalFitReviewEvidenceSchemaIssues(
  artifact: Record<string, unknown>,
): string[] {
  if (!Array.isArray(artifact.submissionBlockers)) {
    return [
      "submissionBlockers must be an explicit array (empty only when nothing blocks submission).",
    ];
  }
  return artifact.submissionBlockers.flatMap((entry, index) =>
    typeof entry === "string" && entry.trim()
      ? []
      : [`submissionBlockers[${index}] must be a non-empty string.`],
  );
}

export function workflowGenerationNeedsRetry(
  generationRun: ResearchWorkflowGenerationRunState | undefined,
  kind: ResearchWorkflowGenerationKind,
): boolean {
  return (
    generationRun?.kind === kind &&
    (generationRun.status === "failed" || generationRun.status === "stopped")
  );
}
