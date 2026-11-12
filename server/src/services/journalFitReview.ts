import type {
  ResearchJournalFitReviewArtifact,
  ResearchManuscriptReviewArtifact,
} from "../types.js";

export type JournalFitStatus = ResearchJournalFitReviewArtifact["status"];

const JOURNAL_FIT_STATUS_ALIASES: Readonly<Record<string, JournalFitStatus>> = {
  journal_ready: "journal_ready",
  journal: "journal_ready",
  arxiv_ready: "arxiv_ready",
  fit_for_preprint_or_note: "arxiv_ready",
  preprint_ready: "arxiv_ready",
  internal_only: "internal_only",
  needs_reframing: "internal_only",
};

function readText(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

/** A supplied verdict cannot be replaced by a legacy export flag when it is unknown. */
export function parseJournalFitStatus(artifact: Record<string, unknown>): JournalFitStatus | undefined {
  for (const field of ["status", "readinessLevel"]) {
    if (artifact[field] !== undefined) {
      const explicitStatus = readText(artifact[field]).toLowerCase();
      return Object.hasOwn(JOURNAL_FIT_STATUS_ALIASES, explicitStatus)
        ? JOURNAL_FIT_STATUS_ALIASES[explicitStatus]
        : undefined;
    }
  }
  return artifact.allowedJournalSubmission === true
    ? "journal_ready"
    : artifact.allowedArxivExport === true
      ? "arxiv_ready"
      : undefined;
}

const JOURNAL_FIT_STATUS_RANK: Record<JournalFitStatus, number> = {
  internal_only: 0,
  arxiv_ready: 1,
  journal_ready: 2,
};

/**
 * Journal-Fit Review classifies the manuscript accepted from Manuscript Review.
 * It may make a more conservative venue assessment, but it cannot silently
 * overrule an unresolved upstream readiness verdict.
 */
export function getJournalFitReadinessCeiling(
  review: Pick<ResearchManuscriptReviewArtifact, "manuscriptReadiness" | "allowedToProceed">,
): JournalFitStatus {
  if (review.manuscriptReadiness === "journal_ready" && review.allowedToProceed === true) {
    return "journal_ready";
  }
  if (
    review.manuscriptReadiness === "journal_ready" ||
    review.manuscriptReadiness === "arxiv_ready"
  ) {
    return "arxiv_ready";
  }
  return "internal_only";
}

export function validateJournalFitReadinessCeiling(
  status: JournalFitStatus,
  review: Pick<ResearchManuscriptReviewArtifact, "manuscriptReadiness" | "allowedToProceed">,
): string[] {
  const ceiling = getJournalFitReadinessCeiling(review);
  if (JOURNAL_FIT_STATUS_RANK[status] <= JOURNAL_FIT_STATUS_RANK[ceiling]) {
    return [];
  }
  return [
    `Journal-Fit Review status=${status} exceeds the accepted Manuscript Review readiness ceiling ${ceiling}.`,
  ];
}

/**
 * Mechanical apply-time requirements also run before presentation rendering, inside the
 * existing single contract-repair opportunity. These checks never choose the venue or
 * rewrite the reviewer's verdict; they expose all inconsistencies in one response.
 */
export function collectJournalFitReviewTransportConjunctIssues(
  artifact: Record<string, unknown>,
  review: Pick<ResearchManuscriptReviewArtifact, "manuscriptReadiness" | "allowedToProceed">,
  diagnosticBlocker?: string,
): string[] {
  const issues: string[] = [];
  const status = parseJournalFitStatus(artifact);
  if (!status) {
    issues.push("Journal-Fit Review status must be journal_ready | arxiv_ready | internal_only; an unknown explicit status cannot be replaced by legacy export flags.");
  } else {
    issues.push(...validateJournalFitReadinessCeiling(status, review));
    if (status === "journal_ready") {
      for (const [field, expected] of [
        ["contractAlignmentStatus", "aligned"],
        ["implementationValidityStatus", "validated"],
        ["scientificContributionReadiness", "journal_sufficient"],
      ] as const) {
        const actual = readText(artifact[field]).toLowerCase().replace(/[\s-]+/g, "_");
        if (actual !== expected) {
          issues.push(`Journal-Fit Review status=journal_ready requires ${field}=${expected}; the artifact states ${actual || "[empty]"}.`);
        }
      }
      if (!Array.isArray(artifact.submissionBlockers) || artifact.submissionBlockers.length > 0) {
        issues.push("Journal-Fit Review status=journal_ready requires submissionBlockers to be an explicit empty array.");
      }
    }
    for (const [field, expected] of Object.entries({
      allowedInternalExport: true,
      allowedArxivExport: status !== "internal_only",
      allowedJournalSubmission: status === "journal_ready",
    })) {
      if (typeof artifact[field] === "boolean" && artifact[field] !== expected) {
        issues.push(`Journal-Fit Review status=${status} requires ${field}=${expected}; omit engine-derived export flags or make them consistent.`);
      }
    }
  }
  if (diagnosticBlocker) {
    if (status !== "internal_only") {
      issues.push("An operator-forced diagnostic continuation requires Journal-Fit Review status=internal_only.");
    }
    if (readText(artifact.scientificContributionReadiness).toLowerCase() !== "internal_only") {
      issues.push("An operator-forced diagnostic continuation requires scientificContributionReadiness=internal_only.");
    }
    if (!Array.isArray(artifact.submissionBlockers) || !artifact.submissionBlockers.includes(diagnosticBlocker)) {
      issues.push(`An operator-forced diagnostic continuation requires this exact submissionBlockers entry: ${diagnosticBlocker}`);
    }
  }
  if (readText(artifact.nextStageRecommendation).toLowerCase().replace(/[_\s-]+/g, "") !== "finalreport") {
    issues.push("Journal-Fit Review nextStageRecommendation must be Final Report; this terminal classification does not initiate another repair route.");
  }
  return issues;
}
