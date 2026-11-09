import { withReleaseIdentity } from "./releaseRequest";
export interface V4ExecutionConfiguration {
  schemaVersion: "v4-execution-configuration-v1"; sessionId: string; configured: boolean;
  source: "project" | "environment" | "unconfigured"; revision: number; pinnedAfterExecution: boolean;
  configuration: null | { revision: number; pythonExecutable: string; workspacePath: string; rootPath: string };
  effective: null | { rootPath: string; pythonExecutable: string };
  approvalRequired: false; isolation: "host_execution_not_sandboxed"; automaticDependencyInstall: false; notice: string;
}
const configPath = (id: string) => {
  if (!/^v4-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error("A valid v4 project ID is required for execution configuration.");
  return `/api/v4/workspace/projects/${encodeURIComponent(id)}/execution-config`;
};
export async function readExecutionConfiguration(id: string, signal?: AbortSignal): Promise<V4ExecutionConfiguration> {
  return configurationRequest(id, { signal });
}
async function configurationRequest(id: string, init: RequestInit): Promise<V4ExecutionConfiguration> {
  const response = await fetch(configPath(id), withReleaseIdentity({ cache: "no-store", ...init }));
  if (!response.ok) throw new Error(await response.text() || `Execution configuration request failed (${response.status}).`);
  const value = await response.json() as V4ExecutionConfiguration;
  if (value.schemaVersion !== "v4-execution-configuration-v1" || value.sessionId !== id || !Number.isSafeInteger(value.revision) || value.revision < 0
      || typeof value.configured !== "boolean" || typeof value.pinnedAfterExecution !== "boolean" || typeof value.notice !== "string"
      || !["project", "environment", "unconfigured"].includes(value.source) || value.automaticDependencyInstall !== false
      || value.approvalRequired !== false || value.isolation !== "host_execution_not_sandboxed")
    throw new Error("Invalid or different-project execution configuration; no configuration was adopted.");
  return value;
}
export function saveExecutionConfiguration(id: string, expectedRevision: number, shown: V4ExecutionConfiguration, pythonExecutable: string, workspacePath: string): Promise<V4ExecutionConfiguration> {
  if (shown.sessionId !== id || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || !Number.isSafeInteger(shown.revision) || shown.revision < 0)
    throw new Error("Inspect this project's current configuration and revision before saving.");
  if (shown.pinnedAfterExecution) throw new Error("Execution configuration is pinned after an execution record. It cannot be changed here.");
  return configurationRequest(id, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
    expectedRevision, expectedConfigRevision: shown.revision, pythonExecutable, workspacePath,
  }) });
}
