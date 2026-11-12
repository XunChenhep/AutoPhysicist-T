// Mechanical capacity compatibility only. This never changes a qualified
// profile, its planning declaration, request bytes or model identity.
import { DIRECT_INPUT_PROTOCOL } from "./codexReadTransport.mjs";

export const CODEX_WINDOW_COMPATIBILITY_SCHEMA = "lightweight-codex-window-compatibility-v1";
export const CODEX_WINDOW_COMPATIBILITY_POLICY = "codex-qualified-window-nondecreasing-v1";
export const CODEX_FROZEN_WORKING_FLOOR_SCHEMA = "lightweight-codex-frozen-working-floor-compatibility-v1";
export const CODEX_FROZEN_WORKING_FLOOR_POLICY = "codex-frozen-working-floor-v1";

/** Select only the policy explicitly bound by a profile. Historical profiles
 * cannot acquire the new policy by adding an unversioned optional field. */
export function codexWindowPolicyForProfile(profile) {
  if (profile?.schemaVersion === "lightweight-codex-profile-v1"
    && !Object.hasOwn(profile, "windowPolicy") && !Object.hasOwn(profile, "workingContextFloor")) return CODEX_WINDOW_COMPATIBILITY_POLICY;
  if (profile?.schemaVersion === "lightweight-codex-profile-v2" && profile.readerTransport === DIRECT_INPUT_PROTOCOL
    && profile.windowPolicy === CODEX_FROZEN_WORKING_FLOOR_POLICY
    && codexWindowCompatibility({ qualifiedWindow: profile.observedContextWindow, actualWindow: profile.observedContextWindow,
      planningInputTokens: profile.planningInputTokens, planningReserve: profile.planningReserve,
      workingContextFloor: profile.workingContextFloor, policy: profile.windowPolicy }).compatible) return profile.windowPolicy;
  throw new TypeError("The Codex profile has no valid explicitly versioned window policy.");
}

/** Planning fields are the SHA-bound qualified profile's original values,
 * never a larger allowance recomputed from actualWindow. An absent policy
 * retains historical exact-window semantics. */
export function codexWindowCompatibility({ qualifiedWindow, actualWindow, planningInputTokens, planningReserve, policy = null, workingContextFloor = null }) {
  const positive = value => Number.isSafeInteger(value) && value > 0;
  const windowsValid = positive(qualifiedWindow) && positive(actualWindow);
  if (policy === CODEX_FROZEN_WORKING_FLOOR_POLICY) {
    // A frozen workload declaration is not a tokenizer result or a measured
    // output allowance. Keep the real qualification and actual windows intact.
    const planningUnchanged = positive(workingContextFloor) && positive(qualifiedWindow) && workingContextFloor <= qualifiedWindow
      && positive(planningInputTokens) && positive(planningReserve) && Number.isSafeInteger(planningInputTokens + planningReserve)
      && planningInputTokens + planningReserve === workingContextFloor;
    const compatible = windowsValid && planningUnchanged && actualWindow >= workingContextFloor;
    return { schemaVersion: CODEX_FROZEN_WORKING_FLOOR_SCHEMA, policy, qualifiedWindow, actualWindow,
      planningInputTokens, planningReserve, planningUnchanged, expanded: windowsValid && actualWindow > qualifiedWindow,
      compatible, workingContextFloor, warningCodes: compatible && actualWindow < qualifiedWindow
        ? ["reported_window_below_qualified_above_frozen_floor"] : [] };
  }
  const planningUnchanged = positive(planningInputTokens) && positive(planningReserve)
    && Number.isSafeInteger(planningInputTokens + planningReserve)
    && planningInputTokens + planningReserve === qualifiedWindow;
  // Exact historical callers never supplied planning fields to this primitive.
  // The full profile validator remains unchanged; only v4 expansion needs this DTO's planning proof.
  const compatible = windowsValid && (policy === null ? actualWindow === qualifiedWindow
    : planningUnchanged && policy === CODEX_WINDOW_COMPATIBILITY_POLICY && actualWindow >= qualifiedWindow);
  return { schemaVersion: CODEX_WINDOW_COMPATIBILITY_SCHEMA, policy, qualifiedWindow, actualWindow,
    planningInputTokens, planningReserve, planningUnchanged, expanded: windowsValid && actualWindow > qualifiedWindow, compatible };
}
