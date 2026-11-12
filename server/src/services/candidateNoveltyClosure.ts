import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ResearchCandidateNoveltyClosure, ResearchSession, ResearchValidationGateDecision, ResearchWorkflowState } from "../types.js";

const sha256 = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");
const recordValue = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));

export class CandidateNoveltyClosureError extends Error {
  override name = "CandidateNoveltyClosureError";
}

export function normalizeCandidateNoveltyClosure(value: unknown): ResearchCandidateNoveltyClosure | undefined {
  if (value === undefined || value === null) return undefined;
  if (!recordValue(value) || value.schemaVersion !== "candidate-novelty-closure-v1" ||
    !["closed", "reopened"].includes(String(value.status)) ||
    value.outcome !== "no_publishable_target_selected" || value.terminalClass !== "internal_report_closure" ||
    !["closureId", "createdAt", "artifactPath", "artifactSha256", "sourceStage"].every(key => typeof value[key] === "string" && value[key].trim()) ||
    !/^[a-f0-9]{64}$/i.test(String(value.artifactSha256)) || !Number.isFinite(Date.parse(String(value.createdAt))) ||
    !recordValue(value.sourceDecision) || value.sourceDecision.gateId !== "novelty_context_check" ||
    !Array.isArray(value.sourceDecision.issues) ||
    (value.status === "reopened" && (typeof value.reopenedAt !== "string" || !Number.isFinite(Date.parse(value.reopenedAt))))) {
    // A malformed terminal marker must not disappear and reopen an expensive route.
    throw new CandidateNoveltyClosureError("Candidate Novelty internal-closure control record is malformed; preserve this checkpoint for recovery.");
  }
  return structuredClone(value) as unknown as ResearchCandidateNoveltyClosure;
}

/** Closure is monotonic per immutable record; a stale closed writer cannot undo its explicit reopen. */
export function mergeCandidateNoveltyClosures(
  latestValue: unknown, incomingValue: unknown,
): ResearchCandidateNoveltyClosure | undefined {
  const latest = normalizeCandidateNoveltyClosure(latestValue);
  const incoming = normalizeCandidateNoveltyClosure(incomingValue);
  if (!latest || !incoming) return incoming ?? latest;
  if (latest.closureId !== incoming.closureId) {
    return Date.parse(incoming.createdAt) > Date.parse(latest.createdAt) ? incoming : latest;
  }
  const immutable = (value: ResearchCandidateNoveltyClosure) => {
    const { status, reopenedAt, reopenRepairId, ...rest } = value;
    void status; void reopenedAt; void reopenRepairId;
    return rest;
  };
  if (!isDeepStrictEqual(immutable(latest), immutable(incoming))) return latest;
  return latest.status === "reopened" ? latest : incoming;
}

export function isCandidateNoveltyClosureCommand(value: string): boolean {
  return /^(?:close|internal[ _-]+closure|内部结案|结案)$/i.test(value.trim());
}

export function isCandidateNoveltyReopenCommand(value: string): boolean {
  return /^(?:rerun|2)$/i.test(value.trim());
}

export function assertCandidateNoveltyClosureAllowsScientificMutation(session: ResearchSession): void {
  if (session.workflow.candidateNoveltyClosure?.status === "closed") {
    throw new Error("This run is internally closed without a publishable target. Explicitly reply rerun or 2 to reopen its recorded Idea Generation repair before importing or generating scientific artifacts.");
  }
}

/** Board regeneration is a repair within this gate lineage, not a newly accepted Research Contract. */
export function captureCandidateNoveltyRepairControlState(workflow: ResearchWorkflowState): Partial<ResearchWorkflowState> | undefined {
  const packet = workflow.activeRepairPacket;
  if (packet?.sourceGateId !== "novelty_context_check" || packet.targetStage !== "idea_generation_confirmation" ||
    !["active", "receipt_recorded"].includes(packet.status)) return undefined;
  return structuredClone({
    validationGateTargetSignature: workflow.validationGateTargetSignature,
    validationGateRepairRounds: workflow.validationGateRepairRounds,
    resolvedValidationGateDecisionIds: workflow.resolvedValidationGateDecisionIds,
    activeManualValidationGateRoute: workflow.activeManualValidationGateRoute,
    activeRepairPacket: packet, activeRepairPacketPath: workflow.activeRepairPacketPath,
    activeRepairReceipt: workflow.activeRepairReceipt, activeRepairReceiptPath: workflow.activeRepairReceiptPath,
    repairHistory: workflow.repairHistory, scientificRepairContext: workflow.scientificRepairContext,
    candidateNoveltyClosure: workflow.candidateNoveltyClosure,
  });
}

export interface CandidateNoveltyClosureRecord {
  schemaVersion: "candidate-novelty-closure-record-v1";
  artifactClass: "control";
  scientificAuthority: false;
  closureId: string;
  createdAt: string;
  sessionId: string;
  outcome: "no_publishable_target_selected";
  terminalClass: "internal_report_closure";
  sourceStage: ResearchSession["workflow"]["stage"];
  sourceDecision: ResearchValidationGateDecision;
  operatorAuthorization: { actor: "operator"; command: string; explicit: true };
  evidenceSnapshot: Record<string, unknown>;
  nextActions: { command: string; effect: string }[];
  previousClosure?: ResearchCandidateNoveltyClosure;
}

function scopedClosurePath(workspacePath: string, sessionId: string, closureId: string): string {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(sessionId) || !/^candidate-novelty-closure-[a-f0-9]{64}$/.test(closureId)) {
    throw new Error("Invalid identity for the internal-closure artifact path.");
  }
  return path.join(workspacePath, "autophysicist-output", sessionId, "internal-closures", `${closureId}.json`);
}

export async function persistCandidateNoveltyClosure(
  session: ResearchSession,
  decision: ResearchValidationGateDecision,
  operatorCommand: string,
): Promise<ResearchCandidateNoveltyClosure> {
  if (!isCandidateNoveltyClosureCommand(operatorCommand)) {
    throw new CandidateNoveltyClosureError("An exact explicit closure command is required for the internal control record.");
  }
  const workflow = session.workflow;
  const evidenceFiles = await Promise.all([...new Set([
    ...(decision.artifactPaths ?? []), workflow.sourceDigestJsonPath,
    workflow.sourceFormulaLedgerJsonPath, workflow.literatureSurveyJsonPath,
    workflow.noveltyContextCheckJsonPath,
  ].filter((value): value is string => typeof value === "string" && Boolean(value.trim())))].map(async value => {
    const filePath = path.resolve(session.workspacePath, value);
    try {
      const bytes = await readFile(filePath);
      return { path: filePath, status: "readable", sha256: sha256(bytes), byteSize: bytes.length };
    } catch (error) {
      return { path: filePath, status: "unreadable", errorCode: (error as NodeJS.ErrnoException).code ?? "read_failed" };
    }
  }));
  // Full, exact values are an audit snapshot, not a locally selected scientific result.
  const evidenceSnapshot = {
    evidenceFiles,
    ideas: workflow.ideas, ideaLedger: workflow.ideaLedger,
    topIdeaIds: workflow.topIdeaIds, rejectedIdeaIds: workflow.rejectedIdeaIds,
    validationGateRepairRounds: workflow.validationGateRepairRounds,
    validationGateTargetSignature: workflow.validationGateTargetSignature,
    carriedCaveats: workflow.carriedCaveats, carriedCaveatRecords: workflow.carriedCaveatRecords,
    repairHistory: workflow.repairHistory,
    activeRepairPacket: workflow.activeRepairPacket, activeRepairReceipt: workflow.activeRepairReceipt,
    sourceDigestJsonPath: workflow.sourceDigestJsonPath,
    sourceFormulaLedgerJsonPath: workflow.sourceFormulaLedgerJsonPath,
    literatureSurveyJsonPath: workflow.literatureSurveyJsonPath,
    noveltyContextCheckJsonPath: workflow.noveltyContextCheckJsonPath,
  };
  const closureId = `candidate-novelty-closure-${sha256(JSON.stringify({ sessionId: session.id, decision, evidenceSnapshot }))}`;
  const artifactPath = scopedClosurePath(session.workspacePath, session.id, closureId);
  const candidate: CandidateNoveltyClosureRecord = {
    schemaVersion: "candidate-novelty-closure-record-v1", artifactClass: "control", scientificAuthority: false,
    closureId, createdAt: new Date().toISOString(), sessionId: session.id,
    outcome: "no_publishable_target_selected", terminalClass: "internal_report_closure",
    sourceStage: workflow.stage, sourceDecision: structuredClone(decision),
    operatorAuthorization: { actor: "operator", command: operatorCommand, explicit: true },
    evidenceSnapshot: structuredClone(evidenceSnapshot),
    nextActions: [
      { command: "continue / 1", effect: "Remain internally closed; no model call or scientific stage advancement." },
      { command: "rerun / 2", effect: "Explicitly reopen the API-authored Idea Generation repair; retain exhausted automatic budgets and this immutable closure." },
    ],
    ...(workflow.candidateNoveltyClosure ? { previousClosure: structuredClone(workflow.candidateNoveltyClosure) } : {}),
  };
  await mkdir(path.dirname(artifactPath), { recursive: true });
  try {
    await writeFile(artifactPath, `${JSON.stringify(candidate, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const bytes = await readFile(artifactPath);
  const accepted = JSON.parse(bytes.toString("utf8")) as CandidateNoveltyClosureRecord;
  if (accepted.closureId !== closureId || accepted.sessionId !== session.id ||
    accepted.artifactClass !== "control" || accepted.scientificAuthority !== false ||
    !isDeepStrictEqual(accepted.sourceDecision, JSON.parse(JSON.stringify(decision))) ||
    !isDeepStrictEqual(accepted.evidenceSnapshot, JSON.parse(JSON.stringify(evidenceSnapshot)))) {
    throw new Error("The existing internal-closure artifact does not match this exact failed candidate board; it was not overwritten.");
  }
  return {
    schemaVersion: "candidate-novelty-closure-v1", closureId, status: "closed", createdAt: accepted.createdAt,
    outcome: accepted.outcome, terminalClass: accepted.terminalClass,
    artifactPath, artifactSha256: sha256(bytes), sourceStage: accepted.sourceStage,
    sourceDecision: structuredClone(accepted.sourceDecision),
  };
}

export async function readBoundCandidateNoveltyClosure(session: ResearchSession): Promise<CandidateNoveltyClosureRecord> {
  const marker = normalizeCandidateNoveltyClosure(session.workflow.candidateNoveltyClosure);
  if (!marker) throw new Error("The internal-closure control record is missing.");
  const expectedPath = scopedClosurePath(session.workspacePath, session.id, marker.closureId);
  if (path.resolve(marker.artifactPath) !== path.resolve(expectedPath)) throw new Error("Internal-closure artifact path is not bound to this session.");
  const bytes = await readFile(expectedPath);
  if (sha256(bytes) !== marker.artifactSha256) throw new Error("Internal-closure artifact SHA-256 mismatch; no repair was launched.");
  const record = JSON.parse(bytes.toString("utf8")) as CandidateNoveltyClosureRecord;
  if (record.sessionId !== session.id || record.closureId !== marker.closureId ||
    record.artifactClass !== "control" || record.scientificAuthority !== false ||
    !isDeepStrictEqual(record.sourceDecision, marker.sourceDecision)) {
    throw new Error("Internal-closure artifact authority mismatch; no repair was launched.");
  }
  const evidenceFiles = record.evidenceSnapshot.evidenceFiles;
  if (!Array.isArray(evidenceFiles)) throw new Error("Internal-closure exact evidence inventory is missing.");
  for (const file of evidenceFiles) {
    if (!recordValue(file) || file.status !== "readable") continue;
    const current = await readFile(String(file.path));
    if (sha256(current) !== file.sha256 || current.length !== file.byteSize) {
      throw new Error(`Internal-closure evidence changed at ${String(file.path)}; preserve the original evidence before reopening.`);
    }
  }
  return record;
}
