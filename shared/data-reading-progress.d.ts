/** Display-only facts; never a scientific artifact, reading proof or execution permission. */
export interface DataReadingView {
  schemaVersion: string;
  completionTracking: boolean;
  totalResources: number;
  completeResources: number;
  pendingResources: number;
  resources: Array<{
    resourceArtifactId: string; resourceSha256: string;
    completion: "not_recorded" | "historical_unverified" | "incomplete" | "complete";
    status: unknown; latestNoteArtifactId: string | null; latestNoteArtifactSha256: string | null;
    incompleteReason: unknown; utf16Length: number; readUtf16Length: number;
    readRanges: Array<{ fileName: string; sha256: string; utf16Length: number; ranges: Array<{ start: number; end: number }> }>;
  }>;
  remaining: { requests: number; artifactAccess: number };
  deadlineAt: number;
  minimumRequests: number;
  next: "waiting_current_request" | "capacity_hold" | "inspect_hold" | "continue_reading" | "assess";
  reason: string | null;
  preparationRequired: true;
}
