// Entry points for local checks that may reject an operation, rewrite content or record a local
// defect. Every such check is listed in shared/lightweight-flow/check-registry.json (charter 7.2);
// its consequence is only "reject the operation" or "record a limitation and continue", never a
// pause. Four entry points, one per entry kind (a fifth, rejectUnloggedOperation, rejects an HTTP
// operation on a legacy task and writes nothing):
//   rejectOperation(checkId, origin)  reject: the operation is not executed. From a model tool
//                                     request the whole answer counts as one round (rounds.ts);
//                                     from the user or a driver no round is counted.
//   localDefect(checkId, detail)      localDefect: the rule is skipped, the operation executed, the
//                                     round refunded, and the event is a local defect.
//   rewriteContent(checkId, detail)   rewrite: content was normalized (names, continuation splice,
//                                     line endings, lenient tool parameters); a note is recorded.
//   limitApplied(checkId, detail)     limit (M7): a safety limit of a tool (size and disk, where a
//                                     download may come from, what an archive may unpack) stopped part
//                                     of an operation; its result names the limit and what was kept, and
//                                     the run continues (charter 9.3: size and disk protection and the
//                                     download and unpacking limits are kept).
import { LIGHTWEIGHT_CHECK_REGISTRY } from "../generated/lightweightFlow.generated.js";
import type { RunLog } from "./events.js";
import type { StageId } from "./stages.js";
import type { EventClass, LocalNote, OperationOrigin } from "./types.js";

type RegistryEntry = typeof LIGHTWEIGHT_CHECK_REGISTRY.entries[number];
export type CheckId = RegistryEntry["checkId"];
export type RejectCheckId = Extract<RegistryEntry, { entryKind: "reject" }>["checkId"];
export type LocalDefectCheckId = Extract<RegistryEntry, { entryKind: "localDefect" }>["checkId"];
export type RewriteCheckId = Extract<RegistryEntry, { entryKind: "rewrite" }>["checkId"];
export type LimitCheckId = Extract<RegistryEntry, { entryKind: "limit" }>["checkId"];

export function registryEntry(checkId: CheckId): RegistryEntry {
  const entry = LIGHTWEIGHT_CHECK_REGISTRY.entries.find(item => item.checkId === checkId);
  if (!entry) throw new Error(`Unregistered local check: ${checkId}`);
  return entry;
}

/** Returned to the caller (HTTP 409 in the service layer for user and driver operations); the run itself is not paused. */
export interface OperationRejection {
  checkId: RejectCheckId;
  consequence: "reject_operation";
  origin: OperationOrigin;
  httpStatus: 409;
  message: string;
  location: string;
  value: string;
  acceptable: string;
}

/**
 * Rejects one operation. It is recorded in run/events.jsonl: a user, driver or Auto operation as
 * a user action, a model tool request entry as a format or representation event (charter 12:
 * these are flow defects to fix, not author failures). This entry point never touches
 * run/rounds.json: an answer with tool requests counts as one round in rounds.ts, however many of
 * its entries are rejected, and a user or driver rejection is never a round.
 */
export async function rejectOperation(
  log: RunLog, checkId: RejectCheckId, origin: OperationOrigin,
  context: { stageId: StageId | null; location: string; value: string; acceptable: string },
): Promise<OperationRejection> {
  const entry = registryEntry(checkId);
  if (entry.entryKind !== "reject" || entry.consequence !== "reject_operation") throw new Error(`Check ${checkId} is not a rejection entry.`);
  const rejection: OperationRejection = {
    checkId, consequence: "reject_operation", origin, httpStatus: 409, message: entry.promptText,
    location: context.location, value: context.value, acceptable: context.acceptable,
  };
  const eventClass: EventClass = origin === "model" ? "format_or_representation" : "user_action";
  const event = { kind: "rejection" as const, class: eventClass, checkId, origin, stageId: context.stageId, detail: `${context.location}: ${context.value}. Acceptable: ${context.acceptable}` };
  // A user or driver operation is answered whatever happens to the record (a line that cannot be appended
  // is held and appended before the next append, events.ts); a model tool request is part of the stage
  // step, which is repeated after a failed write (the engine writes it once).
  if (origin === "model") await log.event(event); else await log.eventBestEffort(event);
  return rejection;
}

/**
 * Rejects an HTTP operation that concerns no lightweight task (M5: a write to a legacy task while the
 * lightweight flow is switched on). Nothing is written anywhere, because the target is a frozen legacy
 * task that has no lightweight run log; the caller answers 409 with the rejection.
 */
export function rejectUnloggedOperation(checkId: RejectCheckId, origin: OperationOrigin, context: { location: string; value: string; acceptable: string }): OperationRejection {
  const entry = registryEntry(checkId);
  if (entry.entryKind !== "reject" || entry.consequence !== "reject_operation") throw new Error(`Check ${checkId} is not a rejection entry.`);
  return { checkId, consequence: "reject_operation", origin, httpStatus: 409, message: entry.promptText, location: context.location, value: context.value, acceptable: context.acceptable };
}

/**
 * Several unusable parameters of one operation as the context of one rejection (charter 7.2: one
 * report names every problem found): each location, the value received there and its accepted form.
 */
export function combinedProblem(problems: readonly { location: string; value: string; acceptable: string }[]): { location: string; value: string; acceptable: string } {
  if (problems.length === 1) return { ...problems[0] };
  return {
    location: problems.map(problem => problem.location).join("; "),
    value: problems.map(problem => `${problem.location} = ${problem.value}`).join("; "),
    acceptable: problems.map(problem => `${problem.location}: ${problem.acceptable}`).join("; "),
  };
}

/** Records a local defect: the rule is skipped, the operation continues, and the next delivery carries the note. */
export async function localDefect(log: RunLog, checkId: LocalDefectCheckId, stageId: StageId | null, detail: string, at: string): Promise<LocalNote> {
  const entry = registryEntry(checkId);
  if (entry.entryKind !== "localDefect" || entry.consequence !== "record_limitation_continue") throw new Error(`Check ${checkId} is not a local-defect entry.`);
  await log.event({ kind: "local_defect", class: "local_defect", checkId, stageId, detail });
  return { kind: "local_defect", checkId, text: `${entry.promptText} (${detail})`, at };
}

/** What a registered safety limit of a tool left out, as the operation's result states it (M7). */
export interface AppliedLimit { checkId: LimitCheckId; text: string }

/**
 * Records that a registered safety limit applied to a tool operation (M7: file size and disk protection,
 * download and unpacking safety). Nothing is rejected or paused: the operation ran as far as the limit
 * allowed, and the returned text goes into its result, which names the limit and what was kept. The rule
 * itself is quoted in the capability text of the tools it applies to (toolRequests.ts checksForTool).
 */
export function limitApplied(checkId: LimitCheckId, detail: string): AppliedLimit {
  const entry = registryEntry(checkId);
  if (entry.entryKind !== "limit" || entry.consequence !== "record_limitation_continue") throw new Error(`Check ${checkId} is not a limit entry.`);
  return { checkId, text: detail };
}

/** Records a registered rewrite of content as a local note for the delivery record; nothing is rejected or paused. */
export function rewriteContent(checkId: RewriteCheckId, detail: string, at: string): LocalNote {
  const entry = registryEntry(checkId);
  if (entry.entryKind !== "rewrite" || entry.consequence !== "record_limitation_continue") throw new Error(`Check ${checkId} is not a rewrite entry.`);
  return { kind: "rewrite", checkId, text: detail, at };
}
