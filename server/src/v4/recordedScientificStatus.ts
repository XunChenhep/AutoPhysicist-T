import type { V4Artifact, V4Session, V4StageResult } from "./types.js";
import { executionCanonical, executionHash } from "./programPackage.js";
import { hasEvidenceIntegrityPolicy } from "./evidenceIntegrityPolicy.js";
import { researchRows } from "./scientificScope.js";

export interface RecordedScientificStatus {
  schemaVersion: "v4-recorded-scientific-status-v1";
  sourceArtifactId: string;
  sourceArtifactSha256: string;
  claims: Array<{ id: string; status: string }>;
  dependencies: Array<{ id: string; status: string }>;
  contributionStatus: string;
  scientificAcceptance: false;
  notice: string;
}

/** Copies accepted structured labels; neither interprets prose nor makes a new scientific judgment. */
export function recordedScientificStatus(artifacts: readonly V4Artifact[]): RecordedScientificStatus | null {
  const matches = artifacts.filter(a => a.id === "evidence_synthesis:evidence_synthesis" || a.kind === "evidence_synthesis");
  if (!matches.length) return null;
  if (matches.length !== 1) throw new TypeError("Ambiguous recorded synthesis status authority.");
  const source = matches[0];
  if (source.id !== "evidence_synthesis:evidence_synthesis" || source.stageId !== "evidence_synthesis" || source.kind !== "evidence_synthesis"
    || !["externally_supplied", "simulated_api"].includes(source.author)
    || executionHash(executionCanonical(source.content)) !== source.sha256)
    throw new TypeError("Recorded synthesis status lost its accepted artifact identity.");
  const claims = researchRows(source.content.claimAssessments).map(row => ({ id: String(row.claimId), status: String(row.status) }));
  const dependencies = researchRows(source.content.dependencyAssessments).map(row => ({ id: String(row.dependencyId), status: String(row.status) }));
  if (!claims.length || !dependencies.length || claims.some(row => !row.id || row.id === "undefined" || !["supported", "insufficient", "withdrawn", "blocked"].includes(row.status))
    || dependencies.some(row => !row.id || row.id === "undefined" || !["supported", "unresolved", "invalid"].includes(row.status))
    || new Set(claims.map(row => row.id)).size !== claims.length || new Set(dependencies.map(row => row.id)).size !== dependencies.length
    || !["supported", "insufficient"].includes(String(source.content.contributionStatus)))
    throw new TypeError("Recorded synthesis status requires complete validated structured assessments.");
  return { schemaVersion: "v4-recorded-scientific-status-v1", sourceArtifactId: source.id, sourceArtifactSha256: source.sha256,
    claims, dependencies, contributionStatus: String(source.content.contributionStatus), scientificAcceptance: false,
    notice: "Mechanical projection of accepted API assessment labels at Evidence Synthesis, not a new review or publication certification. Authored summaries are preserved explanations, not substitutes for these structured labels. Later changes remain separately bound to their original records." };
}

export function structuredScientificClosureReason(session: V4Session, result: V4StageResult): string {
  if (!hasEvidenceIntegrityPolicy(session) || session.stageId !== "evidence_synthesis") return result.decision.summary;
  const facts = recordedScientificStatus(session.artifacts);
  if (!facts) return result.decision.summary; // No scientific artifact: preserve an explicit diagnostic, never invent assessments.
  const current = result.artifacts.find(a => a.kind === "evidence_synthesis");
  if (!current || executionHash(executionCanonical(current.content)) !== facts.sourceArtifactSha256)
    throw new TypeError("Closure status must bind this exact accepted synthesis response.");
  return `Recorded ${result.disposition} from ${facts.sourceArtifactId} (SHA-256 ${facts.sourceArtifactSha256}). `
    + `Claims: ${facts.claims.map(row => `${row.id}=${row.status}`).join(", ")}. `
    + `Dependencies: ${facts.dependencies.map(row => `${row.id}=${row.status}`).join(", ")}. `
    + `Contribution=${facts.contributionStatus}. Original authored explanation and limitations remain in the immutable response; no new scientific verdict was generated.`;
}

export function renderRecordedScientificStatus(facts: RecordedScientificStatus | null): string {
  if (!facts) return "";
  return ["ENGINE RECORDED SCIENTIFIC STATUS — NOT A NEW SCIENTIFIC ASSESSMENT", facts.notice,
    `Authority: ${facts.sourceArtifactId} | SHA-256 ${facts.sourceArtifactSha256}`,
    ...facts.claims.map(row => `Claim ${row.id}: ${row.status}`),
    ...facts.dependencies.map(row => `Dependency ${row.id}: ${row.status}`),
    `Recorded contribution: ${facts.contributionStatus}`].join("\n");
}

/** Supply exact state beside author prose without asking the model to reproduce an extra schema. */
export function recordedStatusInstructions(artifacts: readonly V4Artifact[], limitedSevenSection = false): Record<string, unknown> | null {
  const facts = recordedScientificStatus(artifacts);
  return facts ? { facts, rule: "Use these exact accepted labels when reporting status; do not promote a withdrawn or insufficient claim because an earlier narrative summary says supported. Explain any inconsistent original prose explicitly. Preserve originals and cite the bound authority; do not copy this instruction object into your response. No Final Report template declares an assessment field for these labels and no field may be added, and where the template declares scopeChanges that is an append-only lifecycle event rather than a place to restate them: report the labels in your authored report text" + (limitedSevenSection ? ", and in this limited seven-section delivery inside its evidenceAssessment section." : ".") + " The engine separately stores this same structured record and appends it to the delivered report, so reproducing the whole table is unnecessary, but whatever your text says about any claim, dependency or contribution must match these labels exactly, and any retained-claim list you author must agree with them.",
    excludedComputationOutputs: artifacts.filter(a => a.kind === "computation_review").flatMap(a => researchRows(a.content.outputAssessments)
      .filter(row => row.evidenceUse === "excluded_from_claims").map(row => ({ outputId: row.outputId,
        calculationStatus: row.status, evidenceUse: row.evidenceUse, reason: row.evidenceUseReason,
        sourceArtifactId: a.id, sourceArtifactSha256: a.sha256 }))) } : null;
}
