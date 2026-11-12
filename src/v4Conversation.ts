import { WORKFLOW_DEFINITION } from "../server/src/generated/workflowDefinition.generated";
import type { V4Session } from "../server/src/v4/types";
import type { ResearchSession, SessionMessage } from "./types";

export interface V4WorkspaceConversation {
  sessionId: string;
  projectRevision: number;
  messages: Array<{ id: string; content: string; createdAt: number }>;
}
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const diagnostics = new Set(["v4_attempt_receipt", "v4_raw_response", "v4_checkpoint_projection"]);

/** Audit data remain available in the journal, not as ordinary conversation. */
export function isV4DiagnosticMessage(message: SessionMessage): boolean {
  return diagnostics.has(message.toolName ?? "") || message.role === "tool" && message.toolName === "v4_source_receipt";
}

/** Pending scientific follow-up, not a completed stage or an instruction to dispatch automatically. */
export function projectV4FollowupMessage(session: V4Session): SessionMessage | null {
  if (session.status === "ready" && !session.terminal && !session.activeAttemptId && !session.activeCommandKey && !session.pendingWorkspaceTool
    && !session.forwardOperatorPaused && session.stageId === "final_report" && session.forwardCompletion && session.nextCallKind === "format_repair") {
    // Auto Research is off and the limited Final Report answer was rejected: say what the next Continue does, without dispatching anything.
    const last = session.attempts[session.attempts.length - 1];
    if (last?.stageId === "final_report" && last.status === "rejected") {
      const remaining = session.limits.formatRepairs - (session.stages.final_report?.calls.format_repair ?? 0);
      const recordedAt = last.manualSubmission?.recordedAt;
      return { id: `${last.id}:followup-guidance`, role: "assistant", toolName: "v4_followup_guidance",
        createdAt: recordedAt === undefined ? "" : new Date(recordedAt).toISOString(),
        content: `### Final Report · Next step\n\nThe limited Final Report answer was not accepted: ${last.error ?? "unknown validation issue"}. Auto Research is off. ${remaining > 0
          ? `Enter \`1\` or \`Continue\` to send the single remaining format-repair request (${remaining} left). If that answer is rejected too, the engine delivers the factual local report and closes the task.`
          : "No format-repair request remains; the next Continue delivers the factual local report and closes the task."}` };
    }
  }
  if (session.status !== "ready" || session.terminal || session.activeAttemptId || session.activeCommandKey
    || session.pendingWorkspaceTool || session.forwardOperatorPaused || session.nextCallKind !== "artifact_access"
    || session.stages[session.stageId]?.status !== "active") return null;
  const attempt = session.attempts[session.attempts.length - 1];
  if (!attempt || attempt.stageId !== session.stageId) return null;
  const completion = attempt.status === "tool_requested" ? attempt.workspaceToolCompletion : null;
  const retrieval = completion && completion.outcome !== "cancelled" && completion.receiptArtifactIds.length > 0
    && completion.receiptArtifactIds.every(id => session.artifacts.some(item => item.id === id && item.kind === "external_evidence"
      && item.author === "local_mechanical" && item.content.admission === "engine_observed"));
  const reading = attempt.status === "reading_recorded";
  if (!retrieval && !reading) return null;
  const stage = WORKFLOW_DEFINITION.navigatorStages.find(item => item.id === session.stageId)?.label ?? session.stageId;
  const opening = reading ? "The reading substep has been recorded."
    : completion!.outcome === "completed" ? "Retrieval has finished; its recorded results are ready for assessment."
      : "The retrieval attempt has finished with recorded limitations; this does not mean usable sources were acquired.";
  const next = !reading && session.stageId === "literature_survey"
    ? "Enter `1` or `Continue` to read the results and prepare the Literature Survey. This follow-up is not a repeated search."
    : `Enter \`1\` or \`Continue\` to continue reading and assessing the evidence for ${stage}; further reading may still be needed.`;
  const recordedAt = completion?.completedAt ?? attempt.manualSubmission?.recordedAt;
  return { id: `${attempt.id}:followup-guidance`, role: "assistant", toolName: "v4_followup_guidance",
    createdAt: recordedAt === undefined ? "" : new Date(recordedAt).toISOString(),
    content: `### ${stage} · Next step\n\n${opening} Auto Research is off. ${next} This stage has not been accepted yet.` };
}

/** Read-only excerpts of accepted API prose. Never invent or regenerate science. */
export function projectV4AssistantMessages(session: V4Session): SessionMessage[] {
  const messages: SessionMessage[] = [];
  for (const attempt of session.attempts) {
    if (attempt.status !== "accepted") continue;
    let result: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(attempt.response ?? "null");
      if (record(parsed) && parsed.schemaVersion === "autophysicist-v4-stage-result-v1" && parsed.stageId === attempt.stageId
        && (parsed.inputFingerprint === undefined || parsed.inputFingerprint === attempt.inputFingerprint)) result = parsed;
    } catch { /* The complete original response is retained; never repair JSON for display. */ }
    const blocks: string[] = [];
    const append = (value: unknown) => { if (text(value) && !blocks.includes(value)) blocks.push(value); };
    const definition = WORKFLOW_DEFINITION.forwardWorkflow.stages.find(stage => stage.id === attempt.stageId);
    const accepted = session.artifacts.filter(artifact => artifact.stageId === attempt.stageId && artifact.author !== "user_seed"
      && artifact.id === `${attempt.stageId}:${artifact.kind}` && definition?.requiredArtifactKinds.some(kind => kind === artifact.kind)
      && session.stages[attempt.stageId]?.acceptedArtifactIds.includes(artifact.id));
    // Prefer the exact accepted response for historical attempts. The stored
    // artifact is a fallback only when there is one unambiguous accepted attempt.
    const contents = Array.isArray(result?.artifacts) ? result.artifacts.filter(record).map(item => item.content).filter(record)
      : session.attempts.filter(item => item.stageId === attempt.stageId && item.status === "accepted").length === 1
        ? accepted.map(artifact => artifact.content) : [];
    for (const content of contents) { append(content.conciseSummary); append(content.summary); }
    const decision = record(result?.decision) ? result.decision : null;
    append(decision?.summary);
    for (const [field, heading] of [["blockingIssues", "Blocking issues"], ["unresolvedIssues", "Limitations and open questions"]] as const) {
      const issues = decision?.[field];
      if (Array.isArray(issues) && issues.some(text)) blocks.push(`### ${heading}\n${issues.filter(text).map(issue => `- ${issue}`).join("\n")}`);
    }
    if (!blocks.length) {
      if (!accepted.length) continue;
      blocks.push("The accepted result is available in the stage files.");
    }
    const stage = WORKFLOW_DEFINITION.navigatorStages.find(item => item.id === attempt.stageId)?.label ?? attempt.stageId;
    const suffix = result?.disposition === "retry_current" ? " · Revision requested"
      : result?.disposition === "advance" || result?.disposition === "no_calculation_required"
        || !result && session.stages[attempt.stageId]?.status === "accepted" ? " Completed" : "";
    messages.push({ id: `${attempt.id}:conversation`, role: "assistant", toolName: "v4_scientific_summary", modelId: attempt.modelId,
      createdAt: attempt.manualSubmission ? new Date(attempt.manualSubmission.recordedAt).toISOString() : "",
      content: `### ${stage}${suffix}\n\n${blocks.join("\n\n")}` });
  }
  return messages;
}

export function validateV4Conversation(id: string, value: V4WorkspaceConversation | null | undefined): void {
  if (value == null) return;
  if (!record(value) || value.sessionId !== id || !Number.isSafeInteger(value.projectRevision) || value.projectRevision < 0
    || !Array.isArray(value.messages) || value.messages.some(message => !record(message) || !text(message.id)
      || typeof message.content !== "string" || !Number.isSafeInteger(message.createdAt) || message.createdAt < 0
      || message.createdAt > 8_640_000_000_000_000)
    || new Set(value.messages.map(message => message.id)).size !== value.messages.length)
    throw new Error("The conversation has a different project identity or invalid recorded messages.");
}

export function attachV4Conversation(session: ResearchSession, value: V4WorkspaceConversation | null | undefined): ResearchSession {
  validateV4Conversation(session.id, value);
  if (!value) return session;
  const users: SessionMessage[] = value.messages.map(message => ({ id: `v4-user:${message.id}`, role: "user",
    createdAt: new Date(message.createdAt).toISOString(), content: message.content }));
  const messages = [...users, ...session.messages.filter(message => !message.id.startsWith("v4-user:"))];
  return { ...session, messages, messageCount: messages.filter(message => !isV4DiagnosticMessage(message)).length };
}
