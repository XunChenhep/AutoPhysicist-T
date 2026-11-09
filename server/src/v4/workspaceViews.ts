import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import type { V4Session, V4SessionList, V4SessionSummary, V4StageStatus, V4TerminalKind } from "./types.js";

export type { V4SessionList, V4SessionSummary } from "./types.js";

/** Does not inspect scientific payloads: compact journals deliberately contain only blob markers there. */
export function projectSessionSummary(session: V4Session): V4SessionSummary {
  if (!["ready", "running", "paused", "terminal"].includes(session.status)
    || !Number.isSafeInteger(session.totalRequests) || session.totalRequests < 0
    || !Number.isFinite(session.createdAt) || !Number.isFinite(session.lastObservedAt)
    || typeof session.stageId !== "string" || !session.stageId
    || !Array.isArray(session.artifacts)
    || (session.status === "terminal") !== Boolean(session.terminal)
    || session.terminal && !["manuscript_candidate", "evidence_insufficient", "invalid_premise", "technical_stop", "cancelled"].includes(session.terminal.kind)) {
    throw new Error("Invalid session metadata; no status has been inferred.");
  }
  return { id: session.id, title: session.id, revision: session.revision, status: session.status,
    stageId: session.stageId, ...(session.stageProtocolId ? { stageProtocolId: session.stageProtocolId } : {}),
    createdAt: session.createdAt, lastObservedAt: session.lastObservedAt, totalRequests: session.totalRequests,
    artifactCount: session.artifacts.length, terminalKind: session.terminal?.kind ?? null };
}

export function emptySessionList(): V4SessionList {
  return { schemaVersion: "v4-workspace-sessions-v1", integrityScope: "revision_metadata_only", sessions: [], issues: [] };
}

export interface V4FinalDelivery {
  schemaVersion: "v4-final-delivery-v1";
  sessionId: string;
  revision: number;
  status: "in_progress" | "closed";
  terminalKind: V4TerminalKind | null;
  terminalReason: string | null;
  reportText: string | null;
  controlReportText: string | null;
  scientificFinalReportExecuted: boolean;
  scientificFinalReport: { artifactId: string; sha256: string; content: Record<string, unknown> } | null;
  factualFinalReport?: { artifactId: string; sha256: string; content: Record<string, unknown> } | null;
  limitedFinalReport?: { artifactId: string; sha256: string; content: Record<string, unknown> } | null;
  publicationReady: false;
  projectionOnly: true;
  stages: Array<{ id: string; label: string; status: V4StageStatus; requests: number; reason: string | null }>;
  execution: { executedStageIds: string[]; skippedStageIds: string[]; notExecutedStageIds: string[] };
  artifacts: Array<{ id: string; stageId: string; kind: string; sha256: string }>;
  claims: Array<{ claimId: string; sourceArtifactId: string; designation: "retained_by_authored_final_report" }>;
  limitations: string[];
}

/** A read-only delivery envelope, never a new artifact or a locally invented scientific conclusion. */
export function projectFinalDelivery(session: V4Session): V4FinalDelivery {
  // A scientifically accepted closing disposition may leave its stage marked
  // failed; acceptedArtifactIds, not a green stage status, is the durable receipt.
  const accepted = session.artifacts.filter(artifact => session.stages[artifact.stageId]?.acceptedArtifactIds.includes(artifact.id));
  // Controller/storage validate the pinned binding before projection. Keep this
  // read-only module safe for the original browser client's shared DTO imports.
  const forwardPolicy = session.forwardRuntimePolicy !== undefined;
  const finalArtifacts = accepted.filter(artifact => artifact.stageId === "final_report" && artifact.kind === "final_report");
  const isLimitedReport = (content: Record<string, unknown>) => content.schemaVersion === "v4-limited-final-report-v1";
  const final = finalArtifacts.find(artifact => ["externally_supplied", "simulated_api"].includes(artifact.author)
    && !isLimitedReport(artifact.content));
  const factual = forwardPolicy ? finalArtifacts.find(artifact => artifact.author === "local_mechanical"
    && isLimitedReport(artifact.content) && artifact.content.deliveryMode === "local_factual_fallback"
    && artifact.content.scientificAcceptance === false) : undefined;
  const limited = forwardPolicy ? finalArtifacts.find(artifact => artifact.author === "externally_supplied"
    && isLimitedReport(artifact.content) && artifact.content.scientificAcceptance === false) : undefined;
  const stages = WORKFLOW_DEFINITION.navigatorStages.map(({ id, label }) => {
    const saved = session.stages[id];
    return { id, label, status: saved?.status ?? "not_started", requests: saved?.requests ?? 0, reason: saved?.reason ?? null };
  });
  const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  const limitations = [...new Set(accepted.flatMap(artifact => strings(artifact.content.limitations)))];
  const claims = final ? strings(final.content.retainedClaimIds).map(claimId => ({ claimId,
    sourceArtifactId: final.id, designation: "retained_by_authored_final_report" as const })) : [];
  const executed = stages.filter(stage => stage.status === "accepted" || stage.requests > 0 || (session.stages[stage.id]?.acceptedArtifactIds.length ?? 0) > 0);
  const executedIds = new Set(executed.map(stage => stage.id));
  const delivery: V4FinalDelivery = {
    schemaVersion: "v4-final-delivery-v1", sessionId: session.id, revision: session.revision,
    status: session.terminal ? "closed" : "in_progress", terminalKind: session.terminal?.kind ?? null,
    terminalReason: session.terminal?.reason ?? null, reportText: null,
    controlReportText: session.terminal?.reportText ?? null,
    scientificFinalReportExecuted: forwardPolicy ? Boolean(final) || !factual && !limited && !session.forwardCompletion
      && session.attempts.some(attempt => attempt.stageId === "final_report" && attempt.kind === "author")
      : executed.some(stage => stage.id === "final_report"),
    scientificFinalReport: final ? { artifactId: final.id, sha256: final.sha256, content: structuredClone(final.content) } : null,
    ...(forwardPolicy ? {
      factualFinalReport: factual ? { artifactId: factual.id, sha256: factual.sha256, content: structuredClone(factual.content) } : null,
      limitedFinalReport: limited ? { artifactId: limited.id, sha256: limited.sha256, content: structuredClone(limited.content) } : null,
    } : {}),
    publicationReady: false, projectionOnly: true, stages,
    execution: { executedStageIds: executed.map(stage => stage.id), skippedStageIds: stages.filter(stage => stage.status === "skipped").map(stage => stage.id),
      notExecutedStageIds: stages.filter(stage => stage.status !== "skipped" && !executedIds.has(stage.id)).map(stage => stage.id) },
    artifacts: session.artifacts.map(({ id, stageId, kind, sha256 }) => ({ id, stageId, kind, sha256 })), claims, limitations,
  };
  if (session.terminal) delivery.reportText = [
    "AutoPhysicist v4 — Final delivery / 最终交付",
    "Read-only control projection; not a new scientific artifact or a publication-readiness certification.",
    `Session: ${session.id}`, `Revision: ${session.revision}`, `Terminal outcome: ${session.terminal.kind}`,
    `Reason: ${session.terminal.reason}`, "Publication ready: false",
    `Scientific Final Report: ${final ? "accepted artifact available" : delivery.scientificFinalReportExecuted ? "stage attempted; no accepted scientific report"
      : forwardPolicy ? "no accepted scientific report; actual report delivery is recorded separately" : "not executed; no scientific report produced"}`,
    ...(factual ? ["Final Report delivery: local factual fallback; no API scientific acceptance or journal approval."]
      : limited ? ["Final Report delivery: API-authored limited report; no scientific acceptance or journal approval."] : []),
    "", "=== Original terminal control report ===", session.terminal.reportText,
    ...(final ? ["", "=== Existing authored scientific Final Report ===", typeof final.content.report === "string" ? final.content.report : JSON.stringify(final.content, null, 2)] : []),
    ...(factual ? ["", "=== Existing local factual Final Report ===", typeof factual.content.report === "string" ? factual.content.report : JSON.stringify(factual.content, null, 2)] : []),
    ...(limited ? ["", "=== Existing API-authored limited Final Report ===", typeof limited.content.report === "string" ? limited.content.report : JSON.stringify(limited.content, null, 2)] : []),
    "", "=== Retained claims declared by the existing Final Report ===", ...(claims.length ? claims.map(item => item.claimId) : ["None available. This projection does not infer scientific support."]),
    "", "=== Limitations stated in accepted artifacts ===", ...(limitations.length ? limitations : ["No authored limitations available; absence does not mean there are no limitations."]),
    "", "=== Actual stage ledger ===", ...stages.map(stage => `${stage.label}: ${stage.status}; requests=${stage.requests}${stage.reason ? `; ${stage.reason}` : ""}`),
    "", "=== Existing artifact inventory ===", ...delivery.artifacts.map(artifact => `${artifact.id} | ${artifact.stageId} | ${artifact.kind} | SHA-256 ${artifact.sha256}`),
  ].join("\n");
  return delivery;
}
