import { parseAcquisitionArxivId } from "./acquisitionMetadata.js";
import { parseAcquisitionDoi } from "./doiSourceIdentity.js";

/** Mechanical identity equivalence only; it confers no access, reading or scientific support. */
export function fullTextSourceIdentity(provider: "arxiv" | "inspire", value: string): { id: string; baseId: string; version?: string | null } {
  if (provider === "arxiv") return parseAcquisitionArxivId(value);
  const doi = parseAcquisitionDoi(value);
  return { id: doi, baseId: doi };
}
export function fullTextSourceUrl(provider: "arxiv" | "inspire", resolvedId: string): string {
  return provider === "arxiv" ? `https://arxiv.org/abs/${resolvedId}` : `https://doi.org/${resolvedId}`;
}
export function matchesFullTextIdentity(required: unknown, provider: "arxiv" | "inspire", requestedId: string, resolvedId: string): boolean {
  try {
    if (typeof required !== "string") return false;
    if (provider === "inspire") {
      let value = required;
      if (value.startsWith("https://doi.org/")) {
        const url = new URL(value);
        if (url.origin !== "https://doi.org" || url.username || url.password || url.search || url.hash) return false;
        value = decodeURIComponent(url.pathname.slice(1));
      }
      const requested = parseAcquisitionDoi(requestedId), resolved = parseAcquisitionDoi(resolvedId);
      return requested === requestedId && resolved === resolvedId && requested === resolved && parseAcquisitionDoi(value) === resolved;
    }
    const requested = parseAcquisitionArxivId(requestedId), resolved = parseAcquisitionArxivId(resolvedId), identity = parseAcquisitionArxivId(required);
    return !!resolved.version && requested.baseId.toLowerCase() === resolved.baseId.toLowerCase()
      && (!requested.version || requested.id === resolved.id) && identity.baseId.toLowerCase() === resolved.baseId.toLowerCase()
      && (!identity.version || identity.version === resolved.version);
  } catch { return false; }
}
