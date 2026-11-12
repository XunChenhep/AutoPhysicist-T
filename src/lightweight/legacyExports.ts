// Only a verified external storage fallback changes a historical GET/download URL.
// Normal reads, unregistered sources, and every mutation retain the original route.
import { legacyStorageFor } from "./legacyClient";

export function legacyExportHref(href: string, sessionId: string, sourceRevision?: number): string {
  const source = legacyStorageFor(sessionId, sourceRevision);
  if (!source || !("fallbackUsed" in source) || source.fallbackUsed !== true) return href;
  const match = /^\/api\/v4\/sessions\/([^/]+)(\/.*)$/.exec(href);
  if (!match || decodeURIComponent(match[1]) !== sessionId || /[?#]/.test(match[2])) return href;
  const suffix = match[2];
  if (!/^(?:\/(?:manual-request|report|scientific-report|final-delivery(?:\.txt)?)|\/artifacts\/[^/]+|\/source-files\/(?:0|[1-9][0-9]*)|\/presentations\/[^/]+(?:\/[^/]+\/(?:json|tex|text|pdf|log)(?:\/location)?|\/[^/]+\/source-package)?)$/.test(suffix)) return href;
  return `/api/v4/lightweight/legacy/${encodeURIComponent(source.rootKey)}/tasks/${encodeURIComponent(sessionId)}/revisions/${source.revision}/exports${suffix}?wireSha256=${source.wireSha256}`;
}
