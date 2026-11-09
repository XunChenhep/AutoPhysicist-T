import { validateArxivRateLimitRecoveries, type AcquisitionHttpReceipt } from "./acquisitionHttp.js";
import { parseAcquisitionArxivId, parseArxivAtom } from "./acquisitionMetadata.js";

export const arxivMetadataUrl = (id: string) => `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}&max_results=1`;
export const arxivAbstractUrl = (id: string) => `https://arxiv.org/abs/${id}`;
export function isExactArxivDownloadUrl(value: string, id: string, representation?: "src" | "pdf"): boolean {
  const url = new URL(value);
  return ["https://arxiv.org", "https://export.arxiv.org"].includes(url.origin) && !url.search && !url.hash && !url.username && !url.password
    && (representation ? [representation] : ["src", "pdf"]).some(kind => url.pathname === `/${kind}/${id}`);
}
const textOf = (response: AcquisitionHttpReceipt) => new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(response.rawResponse.contentBase64, "base64"));

/** No immediate alternate-endpoint or next-paper dispatch while the provider asks us to wait.
 * Only a new explicit same-endpoint, waited, successful recovery proof resolves an earlier 429.
 * Historical 429 receipts without this additive proof keep their original deferred meaning. */
export function arxivAcquisitionDeferred(observations: AcquisitionHttpReceipt[], now = Date.now()): boolean {
  const recovered = validateArxivRateLimitRecoveries(observations);
  return observations.some((response, index) => {
    if (response.httpStatus === 429 && recovered.has(index)) return false;
    const header = response.headers["retry-after"]?.trim();
    if (header && /^\d+$/.test(header) && Number(header) > 0 && !Number.isSafeInteger(Number(header))) return true;
    const until = header && /^\d+$/.test(header) ? Date.parse(response.finishedAt) + Number(header) * 1000
      : header ? Date.parse(header) : NaN;
    return response.httpStatus === 429 || Number.isFinite(until) && until > now;
  });
}

export function canFallbackArxivMetadata(response: AcquisitionHttpReceipt): boolean {
  // A failed recovery is not a fresh transient failure granting an alternate endpoint.
  // Its proof needs the full original pair and cannot be validated as a singleton here.
  return response.rateLimitRecovery === undefined && response.dispatched && !arxivAcquisitionDeferred([response], Date.parse(response.finishedAt))
    && (response.status === "failed" && response.httpStatus === null
      || response.status === "http_error" && response.httpStatus !== null && response.httpStatus >= 500 && response.httpStatus <= 599);
}

/** A deliberately narrow, non-executing metadata parser; page layout changes fail closed.
 * Only the head's explicit og:url + citation_arxiv_id pair pins the observed version.
 * Arbitrary links/history, scripts and comments cannot choose the version; this is not a latest-version guarantee. */
export function parseArxivAbstractVersion(text: string, requestedId: string): string {
  if (Buffer.byteLength(text) > 256 * 1024) throw new Error("Abstract metadata page exceeds the parser bound.");
  const clean = text.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|template|title|textarea|xmp|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  if (!/^\s*(?:<!doctype html\s*>\s*)?<html\b[^>]*>/i.test(clean) || !/<\/html>\s*$/i.test(clean)
    || [...clean.matchAll(/<html(?:\s[^>]*)?>/gi)].length !== 1 || [...clean.matchAll(/<\/html\s*>/gi)].length !== 1
    || [...clean.matchAll(/<head(?:\s[^>]*)?>/gi)].length !== 1 || [...clean.matchAll(/<\/head\s*>/gi)].length !== 1)
    throw new Error("Incomplete or ambiguous abstract HTML framing.");
  const head = clean.match(/^\s*(?:<!doctype html\s*>\s*)?<html\b[^>]*>\s*<head(?:\s[^>]*)?>([\s\S]*?)<\/head\s*>\s*<body\b[^>]*>[\s\S]*<\/body\s*>\s*<\/html>\s*$/i)?.[1];
  if (!head || /<!--|<(?:script|style|template|title|textarea|xmp|noscript|plaintext)\b/i.test(head)) throw new Error("Incomplete abstract metadata head.");
  const values = new Map<string, string[]>();
  for (const match of head.matchAll(/<meta\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    let rest = match[1].replace(/\/\s*$/, "");
    const attrs: Record<string, string> = {};
    while (rest.trim()) {
      const attr = rest.match(/^\s+([a-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      if (!attr || Object.hasOwn(attrs, attr[1].toLowerCase())) throw new Error("Malformed or duplicate abstract metadata attribute.");
      attrs[attr[1].toLowerCase()] = attr[2] ?? attr[3]; rest = rest.slice(attr[0].length);
    }
    const key = attrs.property ?? attrs.name;
    if (key === "og:url" || key === "citation_arxiv_id") {
      if (!attrs.content || /[&<>\s]/.test(attrs.content) || attrs.property && attrs.name)
        throw new Error("Ambiguous abstract identity metadata.");
      values.set(key, [...(values.get(key) ?? []), attrs.content]);
    }
  }
  if (values.get("og:url")?.length !== 1 || values.get("citation_arxiv_id")?.length !== 1)
    throw new Error("Missing or duplicate abstract identity metadata.");
  const url = values.get("og:url")![0], citation = values.get("citation_arxiv_id")![0];
  const requested = parseAcquisitionArxivId(requestedId), resolved = parseAcquisitionArxivId(url);
  const cited = parseAcquisitionArxivId(citation);
  if (!resolved.version || url !== arxivAbstractUrl(resolved.id) || requested.baseId.toLowerCase() !== resolved.baseId.toLowerCase()
    || cited.baseId.toLowerCase() !== resolved.baseId.toLowerCase() || cited.version && cited.id !== resolved.id
    || requested.version && requested.id !== resolved.id) throw new Error("Abstract metadata does not pin the requested source version.");
  return resolved.id;
}

export function parseArxivAtomVersion(response: AcquisitionHttpReceipt, requestedId: string): string {
  const parsed = parseArxivAtom(textOf(response));
  if (parsed.invalidHitIndexes.length || parsed.hits.length !== 1) throw new Error("Ambiguous metadata identity.");
  const requested = parseAcquisitionArxivId(requestedId), resolved = parseAcquisitionArxivId(parsed.hits[0].providerRecordId);
  if (resolved.baseId.toLowerCase() !== requested.baseId.toLowerCase() || !resolved.version)
    throw new Error("Metadata does not pin the requested source version.");
  return resolved.id;
}

/** Shared live/stored proof; old Atom receipts remain valid without rewriting their bytes. */
export function validateArxivVersionProof(requestedId: string, resolvedId: string, observations: AcquisitionHttpReceipt[]): void {
  validateArxivRateLimitRecoveries(observations);
  if (observations.some(response => response.httpStatus === 429) && arxivAcquisitionDeferred(observations))
    throw new Error("Unversioned full text cannot bypass an unresolved arXiv rate limit.");
  const matching = observations.filter(response => response.requestUrl === arxivMetadataUrl(requestedId));
  // Historical same-URL redirect receipts selected the completed Atom response.
  const primary = matching.find(response => response.status === "ok" && response.rawResponse.complete) ?? matching[0];
  if (!primary) throw new Error("Unversioned full text has no version-resolution response.");
  let observedId: string;
  if (primary.status === "ok" && primary.rawResponse.complete) observedId = parseArxivAtomVersion(primary, requestedId);
  else {
    const fallback = observations.find(response => response.requestUrl === arxivAbstractUrl(requestedId) && response.status === "ok" && response.rawResponse.complete);
    if (!canFallbackArxivMetadata(primary) || !fallback) throw new Error("Unversioned full text has no complete version-resolution response.");
    observedId = parseArxivAbstractVersion(textOf(fallback), requestedId);
  }
  if (observedId !== resolvedId) throw new Error("Stored version-resolution identity changed.");
}
