// Task and build identity. A task is identified by its directory name lw-<uuid>; the only
// identity comparison is the flowId recorded in task.json against the flowId of this engine.
// Definition version, content hash and release fingerprint are recorded, never compared.
import { LIGHTWEIGHT_FLOW, LIGHTWEIGHT_FLOW_CONTENT_SHA256 } from "../generated/lightweightFlow.generated.js";
import { BACKEND_RELEASE_CONTRACT } from "../services/releaseContract.js";
import type { BuildStamp } from "./types.js";

export const LIGHTWEIGHT_FLOW_ID: string = LIGHTWEIGHT_FLOW.flowId;
export const TASK_ID_PATTERN = /^lw-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface BuildIdentity extends BuildStamp { flowId: string }

/** The identity compiled into this backend; tests may substitute another build. */
export function currentBuildIdentity(): BuildIdentity {
  return {
    flowId: LIGHTWEIGHT_FLOW_ID,
    definitionVersion: LIGHTWEIGHT_FLOW.version,
    definitionContentSha256: LIGHTWEIGHT_FLOW_CONTENT_SHA256,
    releaseFingerprint: BACKEND_RELEASE_CONTRACT.fingerprint,
  };
}

export function buildStamp(build: BuildIdentity): BuildStamp {
  return { definitionVersion: build.definitionVersion, definitionContentSha256: build.definitionContentSha256, releaseFingerprint: build.releaseFingerprint };
}

/** task.json: written once at creation and never rewritten. */
export interface TaskIdentity {
  flowId: string;
  taskId: string;
  createdDefinitionVersion: string;
  createdReleaseFingerprint: string;
  createdAt: string;
}

export function newTaskIdentity(taskId: string, build: BuildIdentity, createdAt: string): TaskIdentity {
  if (!TASK_ID_PATTERN.test(taskId)) throw new Error("A lightweight task id must be lw-<uuid>.");
  return { flowId: build.flowId, taskId, createdDefinitionVersion: build.definitionVersion, createdReleaseFingerprint: build.releaseFingerprint, createdAt };
}

export type IdentityCheck =
  | { kind: "match"; recordedTaskId: string | null }
  | { kind: "flow_mismatch"; taskFlowId: string; engineFlowId: string }
  | { kind: "unreadable"; detail: string };

/** Compares flowId only. A different taskId is reported to the caller as a local defect, not a mismatch. */
export function checkTaskIdentity(recorded: unknown, engineFlowId: string): IdentityCheck {
  if (!recorded || typeof recorded !== "object" || Array.isArray(recorded)) return { kind: "unreadable", detail: "task.json is not a JSON object" };
  const { flowId, taskId } = recorded as Partial<TaskIdentity>;
  if (typeof flowId !== "string" || !flowId) return { kind: "unreadable", detail: "task.json has no flowId" };
  if (flowId !== engineFlowId) return { kind: "flow_mismatch", taskFlowId: flowId, engineFlowId };
  return { kind: "match", recordedTaskId: typeof taskId === "string" ? taskId : null };
}
