import { promises as fs } from "node:fs";
import path from "node:path";
import {
  buildWorkflowAttachmentHeadWindowOmissionLine,
  isWorkflowAttachmentHeadWindowLabel,
  parseWorkflowAttachmentHeadWindowLine,
  sha256Text,
} from "./workflow/attachmentPolicy.js";
import { parseWorkflowArtifactMarkers } from "./workflowPromptInput.js";
import type { WorkflowArtifactCatalog } from "./workflowArtifactStore.js";

/**
 * A current engine head window explicitly carries its complete body's identity.
 * A stale output-classification manifest must not hide that body from this call.
 * Verify the immutable bytes and positional window, then expose only that exact
 * body in a call-local catalog. Never persist a promotion or open other history.
 * Every prepare (including cached-ready/restart) repeats these integrity checks.
 */
export async function projectCurrentHeadWindowAccessCatalog(options: {
  storeRoot: string;
  catalog: WorkflowArtifactCatalog;
  currentArtifactIds: string[];
  content: string;
}): Promise<WorkflowArtifactCatalog> {
  const currentIds = new Set(options.currentArtifactIds);
  const entries = new Map(options.catalog.artifacts.map((entry) => [entry.id, entry]));
  const bodyIds = new Set<string>();
  const checkedContents = new Map<string, string>();
  function fail(id: string, reason: string): never {
    throw new Error(`Current head-window ${id} failed complete-body integrity verification: ${reason}.`);
  }
  for (const marker of parseWorkflowArtifactMarkers(options.content)) {
    if (!currentIds.has(marker.id) || !isWorkflowAttachmentHeadWindowLabel(marker.label)) continue;
    const window = entries.get(marker.id);
    if (!window || window.artifactClass !== "canonical" || window.sessionId !== options.catalog.sessionId
      || window.sha256 !== marker.sha256 || sha256Text(marker.content) !== marker.sha256) {
      fail(marker.id, "current window is not a hash-matched canonical call attachment");
    }
    const header = parseWorkflowAttachmentHeadWindowLine(marker.content);
    if (!header || header.artifactStoreId === marker.id) fail(marker.id, "invalid or self-referencing complete-body header");
    const body = entries.get(header.artifactStoreId);
    if (!body || body.sessionId !== options.catalog.sessionId || body.mode !== "full"
      || body.artifactClass === "presentation" || isWorkflowAttachmentHeadWindowLabel(body.label)) {
      fail(marker.id, "complete body is missing, presentation-only, or another window");
    }
    if (body.sha256 !== header.sourceArtifactSha256) fail(marker.id, "header and catalog SHA-256 differ");
    if ((body.sourcePath ?? "").replace(/\\/g, "/") !== header.sourceArtifactPath.replace(/\\/g, "/")) {
      fail(marker.id, "header and complete-body source paths differ");
    }
    const bodyPath = path.resolve(options.storeRoot, body.storedPath);
    const relative = path.relative(path.resolve(options.storeRoot), bodyPath);
    if (!relative || relative.startsWith(`..${path.sep}`) || relative === ".." || path.isAbsolute(relative)) {
      fail(marker.id, "complete-body object path is outside its Artifact Store");
    }
    let content = checkedContents.get(body.id);
    if (content === undefined) {
      const raw = await fs.readFile(bodyPath);
      content = raw.toString("utf8");
      if (sha256Text(content) !== header.sourceArtifactSha256 || !Buffer.from(content, "utf8").equals(raw)
        || raw.length !== body.byteLength || content.length !== body.charCount) {
        fail(marker.id, "immutable complete-body bytes or lengths do not match");
      }
      checkedContents.set(body.id, content);
    }
    const counts = [header.charCount, header.headCharCount, header.tailCharCount, header.inlinedCharCount, header.omittedCharCount];
    if (counts.some((count) => !Number.isSafeInteger(count) || count < 0)
      || header.charCount !== content.length || header.omittedCharCount <= 0
      || header.inlinedCharCount !== header.headCharCount + header.tailCharCount
      || header.charCount !== header.inlinedCharCount + header.omittedCharCount) {
      fail(marker.id, "complete-body and positional window character counts differ");
    }
    const firstLine = marker.content.split(/\r?\n/, 1)[0]!;
    const expectedWindow = `${firstLine}\n${content.slice(0, header.headCharCount)}\n${buildWorkflowAttachmentHeadWindowOmissionLine(header.omittedCharCount)}\n${header.tailCharCount ? content.slice(-header.tailCharCount) : ""}`;
    if (expectedWindow !== marker.content) fail(marker.id, "head/tail bytes are not the declared body's positional window");
    bodyIds.add(body.id);
  }
  if (!bodyIds.size) return options.catalog;
  return {
    ...options.catalog,
    artifacts: options.catalog.artifacts.map((entry) => bodyIds.has(entry.id)
      ? { ...entry, artifactClass: "canonical" as const } : entry),
  };
}
