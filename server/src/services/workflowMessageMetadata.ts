import type {
  SessionMessage,
  WorkflowGenerationMessageEvent,
} from "../types.js";

export type WorkflowGenerationMessageMetadata = Pick<
  SessionMessage,
  "generationRunId" | "generationRunEvent"
>;

type SessionMessageScope = Pick<
  SessionMessage,
  "generationRunId" | "generationRunEvent"
>;

function normalizeGenerationRunId(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Builds the durable metadata used to make a workflow lifecycle message
 * idempotent inside one generation run without suppressing an identical event
 * from a later rerun.
 */
export function workflowGenerationMessageMetadata(
  generationRunId: string,
  generationRunEvent: WorkflowGenerationMessageEvent,
): WorkflowGenerationMessageMetadata {
  const normalizedRunId = normalizeGenerationRunId(generationRunId);
  if (!normalizedRunId) {
    throw new Error("A generation run id is required for workflow message metadata.");
  }
  return {
    generationRunId: normalizedRunId,
    generationRunEvent,
  };
}

/**
 * Storage-level equality for message replacement/deduplication. Legacy and
 * ordinary chat messages remain in the shared unscoped domain; lifecycle
 * messages are isolated by both run id and event.
 */
export function sessionMessagesShareIdempotencyScope(
  left: SessionMessageScope,
  right: SessionMessageScope,
): boolean {
  return (
    normalizeGenerationRunId(left.generationRunId) ===
      normalizeGenerationRunId(right.generationRunId) &&
    (left.generationRunEvent ?? "") === (right.generationRunEvent ?? "")
  );
}

/** Returns true only when the requested lifecycle event was emitted by this run. */
export function hasWorkflowGenerationMessageEvent(
  messages: readonly SessionMessage[],
  generationRunId: string,
  generationRunEvent: WorkflowGenerationMessageEvent,
): boolean {
  const normalizedRunId = normalizeGenerationRunId(generationRunId);
  if (!normalizedRunId) {
    return false;
  }
  return messages.some(
    (message) =>
      message.role === "assistant" &&
      normalizeGenerationRunId(message.generationRunId) === normalizedRunId &&
      message.generationRunEvent === generationRunEvent,
  );
}

/**
 * Returns the message-log segment owned by a generation run. The exact tagged
 * start event is the boundary, so untagged detailed result messages emitted by
 * existing stage implementations remain visible to same-run checkpoint logic
 * without allowing any earlier run to suppress the current one.
 */
export function workflowGenerationRunMessageSlice(
  messages: readonly SessionMessage[],
  generationRunId: string,
): readonly SessionMessage[] {
  const normalizedRunId = normalizeGenerationRunId(generationRunId);
  if (!normalizedRunId) {
    return [];
  }
  let startIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (
      message?.role === "assistant" &&
      normalizeGenerationRunId(message.generationRunId) === normalizedRunId &&
      message.generationRunEvent === "started"
    ) {
      startIndex = index;
      break;
    }
  }
  if (startIndex >= 0) {
    return messages.slice(startIndex);
  }
  return messages.filter(
    (message) => normalizeGenerationRunId(message.generationRunId) === normalizedRunId,
  );
}
