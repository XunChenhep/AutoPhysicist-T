import type { SourceAcquisitionReceipt } from "./sourceAcquisition.js";
import type { V4AutomaticSnapshot } from "./automaticDriver.js";
import type { V4Session } from "./types.js";

export const LEGACY_SOURCE_ACQUISITION_ERROR = "arXiv acquisition did not produce a complete usable source. The failed receipt is retained; no research was created.";
export const SOURCE_PREPARATION_INTERRUPTED_ERROR = "Source acquisition stopped before its prepared seed was published.";
export const SOURCE_UPLOAD_RECOVERY = 'In this same project, click Upload Source and upload the complete paper as PDF or TeX. After the upload finishes, type Continue and click Send, or turn Auto Research on. Do not send the arXiv ID again after uploading.';
export const SOURCE_REQUIRED_MESSAGE = 'No source is ready. Type one arXiv ID in the chat box and click Send, or click Upload Source to upload the complete PDF or TeX, then type Continue and click Send. Auto Research does not send unsent chat text. No research or model request was created.';

/** Display-only facts from the retained acquisition receipt, never a retry or an evidence verdict. */
export function sourceAcquisitionFailureMessage(receipt: SourceAcquisitionReceipt): string {
  const rows = receipt.http.observations;
  const last = rows.at(-1);
  const count = rows.filter(row => row.dispatched).length;
  // An earlier 429 may have recovered successfully. Only the final failed request
  // diagnoses the current failure; successful downloads can still fail extraction.
  const httpFailure = last?.status === "http_error" && last.httpStatus !== null;
  const reason = httpFailure && last.httpStatus === 429 ? "arXiv rate limit (HTTP 429)."
    : httpFailure ? `arXiv returned HTTP ${last.httpStatus}.`
    : last?.status === "failed" ? /timeout|timed.?out|deadline/i.test(last.error ?? "")
      ? "The arXiv request timed out before a usable source was prepared."
      : "The arXiv request could not complete."
    : "The retrieved material could not be prepared as a complete usable source; source identity, extraction or safety validation did not complete.";
  const retry = httpFailure && last.httpStatus === 429
    ? "If you prefer a network retry, wait before explicitly sending the arXiv ID again; respect any provider Retry-After instruction and avoid repeated clicks."
    : "If you prefer a network retry, check the reference and connection, then explicitly send the arXiv ID again before uploading any source.";
  return `arXiv acquisition failed: ${reason} ${count} HTTP request${count === 1 ? " was" : "s were"} dispatched. The failed receipt is retained; no research was created. No model request was sent. ${SOURCE_UPLOAD_RECOVERY} ${retry}`;
}

export function isSourceStartupError(error: string | null): boolean {
  return error === LEGACY_SOURCE_ACQUISITION_ERROR || error === SOURCE_REQUIRED_MESSAGE
    || error?.startsWith("arXiv acquisition failed:") === true
    || error?.startsWith(SOURCE_PREPARATION_INTERRUPTED_ERROR) === true;
}

/** Surface a failed dispatch even if the forward-only engine has moved its cursor.
 * Raw provider text (which may echo credentials) is deliberately never displayed here.
 * Reading this message cannot retry, change a binding, or rewrite a failed stage.
 */
export function providerFailureGuidance(session: V4Session, automatic: V4AutomaticSnapshot | null): string | null {
  const receipt = automatic?.receipts.at(-1);
  if (!receipt || !["failed", "outcome_unknown"].includes(receipt.status)) return null;
  const attempt = session.attempts.find(item => item.id === receipt.attemptId);
  if (!attempt || session.stages[attempt.stageId]?.status !== "failed") return null;
  const status = receipt.wire?.httpStatus;
  const reason = status === 401 ? "HTTP 401: authentication was rejected. In Models, edit the selected model, check its API key and Base URL, and click Save Model. Do not post your API key in chat."
    : status === 402 ? "HTTP 402: the provider rejected account payment or balance. Auto Research is off. Check the provider account balance before any explicit continuation; this failure is not a scientific conclusion."
    : status === 403 ? "HTTP 403: access was denied. Check the selected model's API key permissions and provider account access in Models."
    : status === 429 ? "HTTP 429: the provider limited this request. Check the provider's rate or quota limits and wait before any explicit continuation."
    : status !== null && status !== undefined ? `HTTP ${status}: the provider did not accept this request. Check the selected model's configuration and the retained provider receipt before continuing.`
    : "The model request did not complete. Check the connection and retained provider receipt before continuing; the provider may already have processed the request.";
  const next = attempt.stageId === "source_resolution_digest"
    ? "Source Digest failed; the later stage cursor does not mean it passed. After fixing the model configuration, use New Project and supply the source again for a complete test from the beginning."
    : "This is a failed request, not a scientific result. Continue follows the current checkpoint and does not rerun this failed upstream stage.";
  return `Model request failed. ${reason} ${next} This message does not retry a request or change any research record.`;
}
