import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

/** Independently creation-bound; old sessions and frozen requests keep their original capabilities. */
export const DATA_SOURCE_DISCOVERY_POLICY = Object.freeze(WORKFLOW_DEFINITION.dataSourceDiscoveryPolicy);
export const DATA_SOURCE_DISCOVERY_BINDING = Object.freeze({ version: DATA_SOURCE_DISCOVERY_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(DATA_SOURCE_DISCOVERY_POLICY)).digest("hex") });
export function validDataSourceDiscoveryPolicy(value: unknown): boolean {
  return value === undefined || isDeepStrictEqual(value, DATA_SOURCE_DISCOVERY_BINDING);
}
export function hasDataSourceDiscoveryPolicy(value: { dataSourceDiscoveryPolicy?: unknown }): boolean {
  if (!validDataSourceDiscoveryPolicy(value.dataSourceDiscoveryPolicy)) throw new TypeError("Unknown Data Source Discovery policy; no historical migration.");
  return value.dataSourceDiscoveryPolicy !== undefined;
}

/** Engine admission is separate from the creation binding and from retrieval funding. */
export function workspaceDataDiscoveryPolicyRecord(enabled: boolean): Record<string, unknown> {
  if (typeof enabled !== "boolean") throw new TypeError("An explicit discovery permission is required.");
  return { schemaVersion: "v4-workspace-data-discovery-policy-v1", category: "supporting_document", accessLevel: "supporting_material",
    enabled, policy: { ...DATA_SOURCE_DISCOVERY_BINDING }, tool: "literature_search", allowedStages: ["data_contract"],
    maxQueries: 2, maxResults: 10, maxQueryChars: 4096 };
}
