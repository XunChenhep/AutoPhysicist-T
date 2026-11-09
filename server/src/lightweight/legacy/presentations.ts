// Legacy "generate PDF" while the lightweight flow is switched on (implementation plan M5 item 6(b)).
// index.ts builds a second legacy presentation service whose root is app-data/lightweight/legacy/
// presentations and injects this wrapper into the legacy router in place of the original service:
// rendering goes to the new root only, and every read merges both roots (the frozen historical
// attempts under app-data/v4/presentations and the attempts made since). A file read is answered by
// the root that holds that attempt. The frozen root is read by a service whose author snapshot is the
// merged one (overlay applied), so a manuscript view is the current recipe only for the authors the
// interface shows. The legacy service's guards that depend on earlier attempts hold across both
// roots: a request id already used in the frozen root answers its receipt (or a conflict when the
// recipe changed), a successful presentation of the current recipe is not generated again, a live
// compile is not duplicated, the three attempts are counted over both roots, and a new attempt after
// earlier ones needs retry:true. Two differences remain: a frozen request id is matched within the
// stage and compared by its recipe (the legacy service compares the whole request payload, which also
// binds the retry flag, across the session), and an attempt under the new root is numbered within that
// root (the legacy service numbers its own claims; the total over both roots stays at most three).
// Typed structurally; nothing from server/src/v4 is imported.
import { createHash } from "node:crypto";

/** A receipt or view as the wrapper reads it (the fields its guards compare). */
export interface LegacyPresentationRecord {
  attemptId: string;
  status?: string;
  requestIdSha256?: string;
  presentationRecipeSha256?: string;
  isCurrentRecipe?: boolean;
  deadlineAt?: number;
  ownerPid?: number;
}

/** The legacy presentation service as the legacy router uses it. */
export interface LegacyPresentationPort {
  /** The directory the service keeps its attempts in. */
  readonly rootPath?: string;
  read(sessionId: string, stageId: string): Promise<LegacyPresentationRecord[]>;
  readViews(sessionId: string, stageId: string): Promise<LegacyPresentationRecord[]>;
  render(sessionId: string, stageId: string, options: { requestId: string; retry?: boolean }): Promise<{ attemptId: string }>;
  readFileLocation(sessionId: string, stageId: string, attemptId: string, kind: never): Promise<unknown>;
  readFile(sessionId: string, stageId: string, attemptId: string, kind: never): Promise<{ bytes: Buffer; contentType: string }>;
  readSourcePackage(sessionId: string, stageId: string, attemptId: string): Promise<unknown>;
  dispose(): void;
}

/** The legacy service's attempt budget per authority (or per manuscript recipe). */
export const LEGACY_PRESENTATION_ATTEMPTS = 3;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Whether a pending attempt is still owned by a live compile (its deadline has not passed and its process runs). */
function liveCompile(record: LegacyPresentationRecord, now: number): boolean {
  if (record.status !== "pending" || typeof record.deadlineAt !== "number" || now >= record.deadlineAt) return false;
  if (typeof record.ownerPid !== "number" || record.ownerPid === process.pid) return false; // this process never renders into the frozen root
  try { process.kill(record.ownerPid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}

/** The request shape the legacy service accepts (a bounded request id and an optional boolean retry flag, nothing else). */
function usableRequest(request: unknown): request is { requestId: string; retry?: boolean } {
  if (!request || typeof request !== "object") return false;
  const { requestId, retry } = request as { requestId?: unknown; retry?: unknown };
  return typeof requestId === "string" && Boolean(requestId.trim()) && requestId.length <= 160 && (retry === undefined || typeof retry === "boolean")
    && Object.keys(request).every(key => key === "requestId" || key === "retry");
}

/**
 * Attempts that count against the budget of the current recipe: for a manuscript (its attempts carry a
 * recipe hash) the attempts of the current recipe, otherwise every attempt of the current authority.
 */
const counted = (views: readonly LegacyPresentationRecord[]) =>
  views.some(view => view.presentationRecipeSha256 !== undefined) ? views.filter(view => view.isCurrentRecipe === true) : [...views];

export function createLegacyPresentationService<Port extends LegacyPresentationPort>(original: Port, legacy: Port, errors: { conflict(message: string): Error }, options: { now?: () => number } = {}) {
  /** The service whose root holds the attempt; the original root when neither does (it answers not found as before). */
  const owner = async (sessionId: string, stageId: string, attemptId: string): Promise<Port> =>
    (await legacy.read(sessionId, stageId).catch(() => [])).some(receipt => receipt.attemptId === attemptId) ? legacy : original;
  const now = () => options.now?.() ?? Date.now();
  return {
    async read(sessionId: string, stageId: string) { return [...await original.read(sessionId, stageId), ...await legacy.read(sessionId, stageId)]; },
    async readViews(sessionId: string, stageId: string) { return [...await original.readViews(sessionId, stageId), ...await legacy.readViews(sessionId, stageId)]; },
    async render(sessionId: string, stageId: string, request: { requestId: string; retry?: boolean }) {
      // A request the legacy service refuses as input is answered by it (its input error; it writes nothing).
      if (!usableRequest(request)) return legacy.render(sessionId, stageId, request);
      // The frozen root's attempts, compared by the recipe of the merged author snapshot. A read that fails
      // (no accepted artifact, an unreadable record) fails as the legacy service's own render would.
      const frozen = await original.readViews(sessionId, stageId);
      const requestIdSha256 = sha256(request.requestId);
      const replay = frozen.find(view => view.requestIdSha256 === requestIdSha256);
      if (replay) {
        if (replay.isCurrentRecipe !== true) throw errors.conflict("This request id is already bound to another presentation payload.");
        const { isCurrentRecipe: _current, ...receipt } = replay;
        void _current;
        return receipt;
      }
      const made = await legacy.readViews(sessionId, stageId);
      // A request id already used under app-data/lightweight/legacy is answered by that service itself.
      if (made.some(view => view.requestIdSha256 === requestIdSha256)) return legacy.render(sessionId, stageId, request);
      if (frozen.some(view => view.status === "succeeded" && view.isCurrentRecipe === true))
        throw errors.conflict("A successful immutable presentation already exists for this renderer; it will not be overwritten.");
      if (frozen.some(view => liveCompile(view, now()))) throw errors.conflict("Another local compiler still owns this authority; do not duplicate it.");
      const earlier = counted(frozen), since = counted(made);
      if (earlier.length + since.length >= LEGACY_PRESENTATION_ATTEMPTS)
        throw errors.conflict(`The three local presentation attempts for this ${frozen.some(view => view.presentationRecipeSha256 !== undefined) ? "manuscript recipe" : "authority"} are exhausted (counting the attempts under app-data/v4 and app-data/lightweight/legacy); scientific JSON remains accepted.`);
      if (earlier.length && !since.length && request?.retry !== true) throw errors.conflict("An explicit retry:true is required after failed or unknown local presentation.");
      return legacy.render(sessionId, stageId, request);
    },
    async readFileLocation(sessionId: string, stageId: string, attemptId: string, kind: never) { return (await owner(sessionId, stageId, attemptId)).readFileLocation(sessionId, stageId, attemptId, kind); },
    async readFile(sessionId: string, stageId: string, attemptId: string, kind: never) { return (await owner(sessionId, stageId, attemptId)).readFile(sessionId, stageId, attemptId, kind); },
    async readSourcePackage(sessionId: string, stageId: string, attemptId: string) { return (await owner(sessionId, stageId, attemptId)).readSourcePackage(sessionId, stageId, attemptId); },
    /** The legacy-root service is disposed here; the frozen-root reader is disposed by its creator. */
    dispose() { legacy.dispose(); },
  };
}
