import type { V4AutomaticWireResponse } from "./automaticTransport.js";

export const CONTEXT_CAPACITY_FAILURE = "CONTEXT_CAPACITY_EXCEEDED:";
/** Complete provider rejection only. Never classify timeouts, arbitrary output,
 * authentication errors or temporary service failures as a known rejection. */
export function isContextCapacityFailure(wire: V4AutomaticWireResponse): boolean {
  if (!wire.complete || wire.failure || ![400, 413, 422].includes(wire.httpStatus ?? 0)) return false;
  if (wire.httpStatus === 413) return true;
  try {
    const body = JSON.parse(wire.responseText), error = body?.error;
    if (!error || typeof error !== "object" || Array.isArray(error)) return false;
    if (["context_length_exceeded", "max_context_length_exceeded", "prompt_too_long", "input_too_long"].includes(error.code)) return true;
    return typeof error.message === "string" && /maximum context length|context length.{0,40}exceed|prompt.{0,30}too long|input.{0,30}token.{0,30}exceed/i.test(error.message);
  } catch { return false; }
}
