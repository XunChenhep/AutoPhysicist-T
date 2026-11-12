import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "./dataDerivationAssessmentPolicy.js";
import { effectiveDataDerivationAssessmentPolicy } from "./dataDerivationAssessmentAdoption.js";
import { isRecordedStageOutput } from "./forkedCheckpoint.js";
import { hasForwardRuntimePolicy } from "./forwardRuntimePolicy.js";
import { MANUAL_RESEARCH_PROTOCOL_ID } from "./manualResearchPolicy.js";
import { fingerprintForSession } from "./contract.js";
import type { V4Session } from "./types.js";

export const EMPTY_CALCULATION_PROGRAM_STAGES = ["programming_plan", "program_data_preparation", "program_execution", "computation_review"] as const;
type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);
const empty = (value: unknown): boolean => Array.isArray(value) && value.length === 0;
const sha = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");
// Match the scientific artifact journal's localeCompare key ordering, which is
// distinct from the code-point ordering used by program execution receipts.
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : record(value) ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}`
    : JSON.stringify(value) ?? "null";
const contentHash = (value: unknown): string => sha(canonical(value));
const origin = "calculation_need_check";

export interface BlockedEmptyCalculationRouting {
  artifactId: string; artifactSha256: string; attemptId: string; responseSha256: string; reason: string;
}

/** Recognize an already authored absence of executable specifications, never decide
 * that computation is scientifically unnecessary. The controller owns all mutation,
 * pause boundaries and forward movement. Missing/ambiguous provenance gets no route.
 * This deliberately excludes inherited and patched assessments; neither is inferred
 * from a mapped empty array or a renderer's display projection. */
export function blockedEmptyCalculationRouting(session: V4Session): BlockedEmptyCalculationRouting | null {
  const current = EMPTY_CALCULATION_PROGRAM_STAGES.findIndex(id => id === session.stageId);
  if (current < 0 || session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID || !hasForwardRuntimePolicy(session)
    || !session.forwardCompletion || session.terminal || session.forwardOperatorPaused || session.activeAttemptId
    || session.pendingWorkspaceTool || session.stages[origin]?.status !== "failed") return null;
  const candidates = session.artifacts.filter(a => a.stageId === origin && a.kind === origin);
  const artifact = candidates[0];
  if (candidates.length !== 1 || !artifact || !["externally_supplied", "simulated_api"].includes(artifact.author)
    || !isRecordedStageOutput(session, artifact) || artifact.content.status !== "blocked" || !empty(artifact.content.calculations)
    || session.forkedFrom?.inheritedArtifacts.some(a => a.id === artifact.id)
    || session.linkedContinuation?.inheritedArtifacts.some(a => a.id === artifact.id)) return null;
  const audit = artifact.content.dataDerivationAssessment;
  if (!record(audit) || audit.schemaVersion !== "v4-data-derivation-assessment-v1"
    || !isDeepStrictEqual(audit.policy, DATA_DERIVATION_ASSESSMENT_BINDING) || !empty(audit.quarantinedRows)
    || audit.correctionSource !== undefined || audit.scientificCorrection !== undefined) return null;
  const science = Object.fromEntries(Object.entries(artifact.content).filter(([key]) => key !== "dataDerivationAssessment"));
  if (sha(JSON.stringify(science)) !== audit.mappedContentSha256) return null;
  const attempts = session.attempts.filter(a => a.stageId === origin && a.status === "accepted" && a.responseSha256 === audit.rawResponseSha256);
  const attempt = attempts[0], template = attempt?.preparedInput?.responseTemplate;
  if (attempts.length !== 1 || typeof attempt?.response !== "string" || sha(attempt.response) !== attempt.responseSha256
    || !isDeepStrictEqual(effectiveDataDerivationAssessmentPolicy(session, attempt), DATA_DERIVATION_ASSESSMENT_BINDING)
    || template?.templateKind !== "data_derivation_assessment_slots_v1"
    || !isDeepStrictEqual(template.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING)
    || !record(template.directory) || sha(JSON.stringify(template.directory)) !== audit.directorySha256
    || template.directorySha256 !== audit.directorySha256) return null;
  const directory = template.directory.artifacts, reads = attempt.preparedInput!.readArtifactIds;
  if (!Array.isArray(directory) || !Array.isArray(reads) || new Set(reads).size !== reads.length
    || directory.length !== reads.length || directory.some(row => !record(row))
    || new Set(directory.map(row => row.ref)).size !== directory.length
    || new Set(directory.map(row => row.artifactId)).size !== directory.length) return null;
  for (const row of directory) {
    const supplied = session.artifacts.filter(a => a.id === row.artifactId);
    if (typeof row.ref !== "string" || !/^A[1-9]\d*$/.test(row.ref) || !reads.includes(row.artifactId)
      || supplied.length !== 1 || supplied[0].kind !== row.kind || supplied[0].sha256 !== row.sha256
      || supplied[0].sha256 !== contentHash(supplied[0].content)) return null;
  }
  let body: unknown;
  try {
    const raw = attempt.response.trim(), fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(raw);
    body = JSON.parse(fence ? fence[1] : raw);
  } catch { return null; }
  // Native normalization can default an omitted calculations array to []. Only
  // the author's explicit array can establish that no specification was selected.
  if (!record(body) || body.action !== "close_evidence_insufficient" || body.boundaryComplete !== true
    || body.status !== "blocked" || !Object.hasOwn(body, "calculations") || !empty(body.calculations)
    || ["patch", "scientificPatch", "artifacts", "disposition", "decision"].some(key => Object.hasOwn(body, key))
    || typeof body.reason !== "string" || !body.reason.trim()) return null;
  const issues = session.forwardCompletion.issues.filter(i => i.stageId === origin && i.decisionAttemptId === attempt.id);
  const issue = issues[0];
  if (issues.length !== 1 || issue.kind !== "evidence_insufficient" || issue.reason !== body.reason
    || session.stages[origin].reason !== issue.reason) return null;
  // Reconstruct only the recorded input prefix, not any science. The session ID
  // is part of its original fingerprint: copying valid-looking receipts into a
  // different task must not acquire a same-task routing authority. If later
  // policy adoption prevents exact reconstruction, conservatively keep normal routing.
  let previous: V4Session["forwardCompletion"];
  for (const prior of session.forwardCompletion.issues.slice(0, session.forwardCompletion.issues.indexOf(issue))) {
    if (!previous) previous = { outcome: prior.kind, issues: [] };
    if (prior.kind === "cancelled" || previous.outcome === "technical_stop" && prior.kind !== "technical_stop") previous.outcome = prior.kind;
    previous.issues.push(prior);
  }
  const input = { ...session, stageId: origin, artifacts: session.artifacts.slice(0, session.artifacts.indexOf(artifact)) };
  if (previous) input.forwardCompletion = previous; else delete input.forwardCompletion;
  if (fingerprintForSession(input) !== attempt.inputFingerprint) return null;
  const diagnostics = session.artifacts.filter(a => a.stageId === origin && a.kind === "workflow_downgrade"
    && a.content.decisionAttemptId === attempt.id);
  const diagnostic = diagnostics[0];
  if (diagnostics.length !== 1 || diagnostic.id !== `${origin}:workflow_downgrade:${session.forwardCompletion.issues.indexOf(issue) + 1}`
    || diagnostic.author !== "local_mechanical" || diagnostic.sha256 !== contentHash(diagnostic.content)
    || diagnostic.content.schemaVersion !== "v4-forward-downgrade-record-v1" || diagnostic.content.stageId !== origin
    || diagnostic.content.kind !== issue.kind || diagnostic.content.reason !== issue.reason || diagnostic.content.scientificAcceptance !== false
    || diagnostic.content.authoredResponse !== attempt.response || diagnostic.content.responseSha256 !== attempt.responseSha256) return null;
  const reason = `Recorded blocked Calculation-Need assessment ${artifact.id} (${artifact.sha256}), attempt ${attempt.id}, response ${attempt.responseSha256}, explicitly selects no calculations. No executable specification was supplied for this program stage; not executed, not no_calculation_required or a scientific pass. The evidence_insufficient finding and unresolved obligations remain; applicable Evidence Synthesis and mandatory Final Report are still required.`;
  const inProgram = (stageId: string) => EMPTY_CALCULATION_PROGRAM_STAGES.some(id => id === stageId);
  if (session.attempts.some(a => inProgram(a.stageId)) || session.artifacts.some(a => inProgram(a.stageId))) return null;
  for (let i = 0; i < EMPTY_CALCULATION_PROGRAM_STAGES.length; i++) {
    const stage = session.stages[EMPTY_CALCULATION_PROGRAM_STAGES[i]];
    if (!stage || stage.requests !== 0 || stage.startedAt !== null || !empty(stage.acceptedArtifactIds)
      || Object.values(stage.calls).some(count => count !== 0)
      || (i < current ? stage.status !== "not_executed" || stage.reason !== reason : stage.status !== "not_started" || stage.reason !== null)) return null;
  }
  return { artifactId: artifact.id, artifactSha256: artifact.sha256, attemptId: attempt.id, responseSha256: attempt.responseSha256!, reason };
}
