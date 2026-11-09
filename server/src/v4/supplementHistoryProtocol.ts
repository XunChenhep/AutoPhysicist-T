import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { assessmentObject, assessmentText, assessmentError, declaredReading, parseCompactAssessment } from "./compactAssessmentJson.js";
import { supplementHistoryDirectory } from "./supplementHistory.js";
import { V4OperatorActionRequired } from "./manualResearchPolicy.js";
import type { V4ProviderRequest } from "./types.js";

export const SUPPLEMENT_HISTORY_GUIDE_SCHEMA = "v4-supplement-history-guide-v1";
export const SUPPLEMENT_HISTORY_HOLD_KIND = "supplement_history_reading_hold";
const STAGES = ["data_need_check", "data_contract"];
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const object = (value: unknown): Record<string, unknown> => assessmentObject(value) ? value : {};
function fail(message: string): never { return assessmentError(`Supplement history: ${message}`); }

export interface SupplementHistoryResponse {
  artifactId: string;
  readState: "read" | "unread" | "partial";
  jsonPointer: string;
  quote: string;
  assessment: string;
}

function newGuide(request: V4ProviderRequest, selectedIds: readonly string[]) {
  if (!STAGES.includes(request.stageId)) return undefined;
  const directory = supplementHistoryDirectory(request.artifacts);
  if (!directory) return undefined;
  const selectedArtifactIds = directory.items.filter(item => item.requiredResponse).map(item => item.artifactId);
  if (selectedArtifactIds.some(id => !selectedIds.includes(id)))
    throw new V4OperatorActionRequired("Supplement history: complete required historical records must be supplied before preparing this stage; an incomplete selection cannot remove its response obligations.");
  if (!selectedArtifactIds.length) return undefined;
  return {
    schemaVersion: SUPPLEMENT_HISTORY_GUIDE_SCHEMA,
    directory: structuredClone(directory),
    directorySha256: sha(JSON.stringify(directory)),
    selectedArtifactIds,
    responseShape: { historyResponses: [{ artifactId: "<exact selected history artifact ID>", readState: "<read | unread | partial>",
      jsonPointer: "<exact /content/... JSON Pointer into originalArtifactJson for read; empty string otherwise>",
      quote: "<short exact quote from that primitive value for read; empty string otherwise>",
      assessment: "<what this record preserves, changes or leaves unresolved in your present assessment; disclose unread material honestly>" }] },
    holdResponseShape: { action: "hold_history_reading", read: ["<supplied artifact ID or A alias actually read in full>"],
      reason: "<why required historical material remains unread or partially read>", historyResponses: "<one response row for every selectedArtifactId>" },
    instructions: "Respond exactly once to every selectedArtifactId. These are complete historical records, not accepted science or original full text admitted in this branch. "
      + "A read row must cite an exact /content/... JSON Pointer into the parsed originalArtifactJson and a short literal quote from that string or primitive; explain what you preserve, change or leave unresolved. Original artifact metadata such as /id or /sha256 cannot substitute for its substantive content. "
      + "Pointer and quote verification establish citation identity only, never understanding, scientific support or agreement. Preserve actual adverse findings when still warranted. "
      + "Only declare read for records present in your current truthful read declaration. For unread or partial records use empty jsonPointer and quote, explain the limitation, and omit that whole record from read. "
      + "Any unread or partial selected record requires the separate hold_history_reading response with exactly action, read, reason and historyResponses. This records a current-stage reading hold, no scientific result, rejection, new full-text reading, allowance refund or automatic follow-up. "
      + "After actual reading, ordinary advance, retry_current and close actions remain subject to all existing scientific checks; a critical record may still be insufficient.",
  };
}

/** New preparation opts in only through formally admitted history. Missing markers on saved requests remain absent. */
export function supplementHistoryGuide(request: V4ProviderRequest, selectedIds: readonly string[]) {
  const prepared = request.preparedInput;
  if (prepared && prepared.responseTemplate.supplementHistory === undefined) return undefined;
  const guide = newGuide(request, selectedIds);
  if (prepared && !isDeepStrictEqual(prepared.responseTemplate.supplementHistory, guide))
    fail("the exact prepared history directory or selection changed.");
  return guide;
}

function boundGuide(request: V4ProviderRequest) {
  const prepared = request.preparedInput;
  if (!prepared || prepared.responseTemplate.supplementHistory === undefined) return undefined;
  const expected = newGuide(request, prepared.readArtifactIds);
  if (!expected || !isDeepStrictEqual(prepared.responseTemplate.supplementHistory, expected))
    fail("the exact prepared history directory, hash or selected identities changed.");
  return expected;
}

function primitiveAt(root: unknown, pointer: string): string {
  if (!pointer.startsWith("/content/")) fail("a read citation requires an exact /content/... JSON Pointer into the original substantive content.");
  let value = root;
  for (const part of pointer.slice(1).split("/")) {
    if (/~(?:[^01]|$)/.test(part)) fail("JSON Pointer contains an invalid escape.");
    const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
    if (!value || typeof value !== "object" || !Object.hasOwn(value, key)
      || Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key)) fail("JSON Pointer does not identify an original record value.");
    value = (value as Record<string, unknown>)[key];
  }
  if (value !== null && !["string", "number", "boolean"].includes(typeof value))
    fail("JSON Pointer must reach a string or primitive, not an entire object or array.");
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Validate authored responses against the exact prepared opt-in. It never supplies an interpretation. */
export function validateSupplementHistoryResponses(body: Record<string, unknown>, request: V4ProviderRequest,
  declaredReadIds: readonly string[]): SupplementHistoryResponse[] {
  const guide = boundGuide(request);
  if (!guide) {
    if (body.historyResponses !== undefined || body.action === "hold_history_reading")
      fail("history responses require a formally admitted manifest in this exact prepared request.");
    return [];
  }
  if (!Array.isArray(body.historyResponses)) fail("historyResponses must cover every selected required historical record.");
  const required = guide.selectedArtifactIds;
  if (body.historyResponses.length !== required.length) fail("historyResponses must cover every selected required historical record exactly once.");
  const seen = new Set<string>();
  const supplied = request.preparedInput!.readArtifactIds;
  if (declaredReadIds.some(id => !supplied.includes(id))) fail("a declared read was not supplied by this request.");
  const responses = body.historyResponses.map((value, index): SupplementHistoryResponse => {
    const row = object(value);
    if (Object.keys(row).sort().join() !== "artifactId,assessment,jsonPointer,quote,readState"
      || typeof row.artifactId !== "string" || !required.includes(row.artifactId) || seen.has(row.artifactId)
      || !["read", "unread", "partial"].includes(String(row.readState)) || typeof row.jsonPointer !== "string"
      || typeof row.quote !== "string" || !assessmentText(row.assessment)) fail(`historyResponses[${index}] needs one exact selected identity, reading state, locator, quote and authored assessment.`);
    seen.add(row.artifactId);
    if (row.readState !== "read") {
      if (row.jsonPointer !== "" || row.quote !== "" || declaredReadIds.includes(row.artifactId))
        fail("an unread or partial record cannot carry a complete-read declaration or a claimed reading citation.");
    } else {
      if (!declaredReadIds.includes(row.artifactId)) fail("a read history response lies outside the current declared reads.");
      const artifact = request.artifacts.find(item => item.id === row.artifactId)!;
      const originalJson = artifact.content.originalArtifactJson;
      if (typeof originalJson !== "string") fail("the selected historical original is unavailable.");
      let original: unknown;
      try { original = JSON.parse(originalJson); } catch { fail("the selected historical original is not valid JSON."); }
      const text = primitiveAt(original, row.jsonPointer);
      if (!row.quote.trim() || Buffer.byteLength(row.quote) > 1024 || !text.includes(row.quote))
        fail("a read citation needs a short exact quote from the original value at its JSON Pointer.");
    }
    return structuredClone(row) as unknown as SupplementHistoryResponse;
  });
  if (responses.some(row => row.readState !== "read") && body.action !== "hold_history_reading")
    fail("unread or partial critical history requires hold_history_reading before an ordinary scientific decision.");
  return responses;
}

/** Separate operational receipt: never materializes a scientific stage result or a full-text reading note. */
export function materializeSupplementHistoryHold(raw: string, request: V4ProviderRequest): { id: string; content: Record<string, unknown> } | null {
  let body: Record<string, unknown>;
  try { body = parseCompactAssessment(raw); }
  catch { return null; } // Ordinary scientific parsing retains responsibility for malformed non-hold responses.
  if (body.action !== "hold_history_reading") return null;
  const guide = boundGuide(request);
  if (!guide) fail("hold_history_reading requires this request's exact admitted history manifest.");
  if (Object.keys(body).sort().join() !== "action,historyResponses,read,reason" || !assessmentText(body.reason))
    fail("a reading hold accepts exactly action, read, reason and historyResponses, with an authored reason.");
  const supplied = request.preparedInput!.readArtifactIds;
  const used = new Set(supplied); let next = 1;
  // Same alias allocation and order as the native Data/Derivation directory.
  const aliases = request.artifacts.filter(item => supplied.includes(item.id)).map(item => {
    let ref = `A${next++}`; while (used.has(ref)) ref = `A${next++}`; used.add(ref);
    return { ref, id: item.id };
  });
  const reading = declaredReading({ read: body.read, supplied, subjectId: request.subject.artifactId, aliases });
  const responses = validateSupplementHistoryResponses(body, request, reading.ids);
  if (!responses.some(row => row.readState !== "read")) fail("a reading hold requires actual unread or partial critical history.");
  return { id: `${SUPPLEMENT_HISTORY_HOLD_KIND}:${request.attemptId}`, content: {
    schemaVersion: "v4-supplement-history-reading-hold-v1", attemptId: request.attemptId, stageId: request.stageId,
    inputFingerprint: request.inputFingerprint, directorySha256: guide.directorySha256,
    readingBinding: { attemptId: request.attemptId, inputFingerprint: request.inputFingerprint },
    rawResponseSha256: sha(raw), readArtifactIds: [...reading.ids], historyResponses: responses, reason: body.reason,
    scientificAcceptance: false, fullTextReading: false,
    notice: "Authored historical-material reading limitation. No scientific stage, new primary-text reading or prior scientific judgment is accepted; existing request charges and deadlines remain unchanged.",
  } };
}
