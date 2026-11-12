import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

/** Creation-bound context economy: identity-only literature at data/derivation/computation stages,
 * downstream full-text receipt identity rows, the Novelty full-text cap and preflight capacity narrowing.
 * Historical absence keeps every prior closure, capability and preflight behaviour byte for byte. */
export const CONTEXT_ECONOMY_POLICY = Object.freeze(WORKFLOW_DEFINITION.contextEconomyPolicy);
export const CONTEXT_ECONOMY_BINDING = Object.freeze({ version: CONTEXT_ECONOMY_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(CONTEXT_ECONOMY_POLICY)).digest("hex") });
export const IDENTITY_ONLY_LITERATURE_STAGES: readonly string[] = Object.freeze([...CONTEXT_ECONOMY_POLICY.identityOnlyLiteratureStages]);
/** Earlier creation bindings stay loadable and keep their own behaviour; they are never migrated to the current version. */
export const HISTORICAL_CONTEXT_ECONOMY_BINDINGS: ReadonlyArray<{ version: string; sha256: string; behaviourVersion: number }> = Object.freeze([
  { version: "4.2.11-context-economy-v1", sha256: "27fa123617fe810075557a9a8e28cce11eca851ce4fd9dbaf588aad935a9c51f", behaviourVersion: 1 },
  { version: "4.2.12-context-economy-v2", sha256: "fc7aaf9502db0d4f959f01eead89b070011faf318e9298c25aa727a16389093b", behaviourVersion: 2 },
  { version: "4.2.13-context-economy-v3", sha256: "e2384e3e4833fca53ff1936c2d551d4cbafefca7fb220b9e7228274a84b6c4c6", behaviourVersion: 3 },
]);
/** 4 = v4: a full-text record's own sourcePackage member texts are supplied once, in that record's /record/text projection. */
export const CONTEXT_ECONOMY_BEHAVIOUR_VERSION = 4;
export function validContextEconomyPolicy(value: unknown): boolean {
  return value === undefined || isDeepStrictEqual(value, CONTEXT_ECONOMY_BINDING)
    || HISTORICAL_CONTEXT_ECONOMY_BINDINGS.some(binding => isDeepStrictEqual(value, { version: binding.version, sha256: binding.sha256 }));
}
/** 0 = no binding (historical closure), 1 = v1 (full-text identity rows only), 2 = v2 (abstract/search identity rows, mechanical empty-data stages),
 * 3 = v3 (Final Report receipt identities, readable output budget), 4 = current. */
export function contextEconomyVersion(value: { contextEconomyPolicy?: unknown }): number {
  if (!hasContextEconomyPolicy(value)) return 0;
  if (isDeepStrictEqual(value.contextEconomyPolicy, CONTEXT_ECONOMY_BINDING)) return CONTEXT_ECONOMY_BEHAVIOUR_VERSION;
  return HISTORICAL_CONTEXT_ECONOMY_BINDINGS.find(binding => isDeepStrictEqual(value.contextEconomyPolicy, { version: binding.version, sha256: binding.sha256 }))!.behaviourVersion;
}
/** Creation-only. Historical absence keeps every prior closure, capability and preflight behaviour. */
export function hasContextEconomyPolicy(value: { contextEconomyPolicy?: unknown }): boolean {
  if (!validContextEconomyPolicy(value.contextEconomyPolicy)) throw new TypeError("Unknown context economy policy; no implicit migration.");
  return value.contextEconomyPolicy !== undefined;
}
