import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/** Publication metadata is supplemental discovery evidence, never a replacement Source authority. */
export interface SourcePublicationMetadata {
  arxivId: string;
  currentArxivId?: string;
  title?: string;
  doi?: string;
  doiUrl?: string;
  journalReference?: string;
  submittedAt?: string;
  updatedAt?: string;
  abstractUrl: string;
}

export interface SourcePublicationRetrieval {
  url: string;
  transport: "arxiv_atom" | "arxiv_abstract_html" | "crossref_doi" | "crossref_title";
  retrievedAt: string;
  status: "retrieved" | "http_error" | "timeout" | "transport_error" | "unrecognized_metadata" | "payload_too_large";
  httpStatus?: number;
  responseSha256?: string;
  responsePath?: string;
  byteLength?: number;
  detail?: string;
  /** Each returned metadata observation remains available if two official surfaces disagree. */
  metadata?: SourcePublicationMetadata;
  queryScope?: { query: string; requestedRows: number; page: number; returnedCount?: number; totalResults?: number; exhaustive: false };
}

export interface SourcePublicationCandidate {
  title: string;
  doi?: string;
  doiUrl?: string;
  journalTitles: string[];
  authors: string[];
  publishedDateParts?: number[];
  publisherUrl?: string;
  links: Array<{ url: string; contentType?: string }>;
  identifierRelations?: Record<string, unknown>;
  identityMatch: "exact_supplied_doi" | "exact_normalized_title" | "query_result_only";
  associationConfirmed: false;
}

export interface SourcePublicationContextRecord {
  sourceDocuments: Array<{ documentId: string; suppliedArxivId: string; suppliedVersion?: number }>;
  metadata?: SourcePublicationMetadata;
  retrievals: SourcePublicationRetrieval[];
  publicationCandidates?: SourcePublicationCandidate[];
  evidenceScope: "bibliographic_metadata_only";
  fullTextInspected: false;
  sourceAuthorityChanged: false;
  cacheHit: boolean;
  warnings: string[];
}

interface CacheEntry {
  schemaVersion: 2;
  arxivId: string;
  expiresAt: string;
  metadata?: SourcePublicationMetadata;
  retrievals: SourcePublicationRetrieval[];
  publicationCandidates?: SourcePublicationCandidate[];
}

function digest(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|ndash|mdash);/gi, (whole, entity: string) => {
    const key = entity.toLowerCase();
    if (key.startsWith("#")) {
      const code = key.startsWith("#x") ? Number.parseInt(key.slice(2), 16) : Number.parseInt(key.slice(1), 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—" } as Record<string, string>)[key] ?? whole;
  });
}

function plain(value: string): string {
  return decodeEntities(value.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

/** Only explicit arXiv identifiers/official locators are accepted, never a DOI's numeric suffix. */
export function parseSourcePublicationArxivId(value: string): { id: string; baseId: string; version?: number } | undefined {
  let candidate = value.trim().replace(/^arxiv:\s*/i, "");
  if (/^https?:/i.test(candidate)) {
    try {
      const url = new URL(candidate);
      if (!["arxiv.org", "www.arxiv.org", "export.arxiv.org"].includes(url.hostname.toLowerCase())) return undefined;
      candidate = decodeURIComponent(url.pathname).replace(/^\/(?:abs|pdf|html)\//i, "").replace(/\.pdf$/i, "").replace(/\/$/, "");
    } catch { return undefined; }
  }
  const match = candidate.match(/^((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7}))(?:v([1-9]\d*))?$/i);
  if (!match) return undefined;
  const baseId = match[1].toLowerCase();
  const month = Number(baseId.match(/^(?:\d{2})(\d{2})\./)?.[1] ?? baseId.match(/\/(?:\d{2})(\d{2})\d{3}$/)?.[1]);
  if (month < 1 || month > 12) return undefined;
  const version = match[2] ? Number(match[2]) : undefined;
  if (version !== undefined && !Number.isSafeInteger(version)) return undefined;
  return { id: `${baseId}${version === undefined ? "" : `v${version}`}`, baseId, version };
}

function safeDoi(value: string): string | undefined {
  const doi = plain(value).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  return /^10\.\d{4,9}\/\S+$/i.test(doi) ? doi : undefined;
}

export function parseSourcePublicationAtom(xml: string, requestedBaseId: string): SourcePublicationMetadata | undefined {
  for (const entry of xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)) {
    const block = entry[1];
    const field = (tag: string) => plain(block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i"))?.[1] ?? "");
    const identity = parseSourcePublicationArxivId(field("id"));
    if (identity?.baseId !== requestedBaseId) continue;
    const title = field("title");
    if (!title) continue;
    const doi = safeDoi(field("arxiv:doi"));
    return {
      arxivId: requestedBaseId,
      currentArxivId: identity.version ? identity.id : undefined,
      title,
      doi,
      doiUrl: doi ? `https://doi.org/${doi}` : undefined,
      journalReference: field("arxiv:journal_ref") || undefined,
      submittedAt: field("published") || undefined,
      updatedAt: field("updated") || undefined,
      abstractUrl: `https://arxiv.org/abs/${identity.id}`,
    };
  }
  return undefined;
}

export function parseSourcePublicationHtml(html: string, requestedBaseId: string): SourcePublicationMetadata | undefined {
  const metadata = new Map<string, string>();
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = new Map<string, string>();
    for (const attr of tag[0].matchAll(/([\w:-]+)\s*=\s*(["'])([\s\S]*?)\2/g)) attrs.set(attr[1].toLowerCase(), decodeEntities(attr[3]));
    const name = attrs.get("name") ?? attrs.get("property");
    if (name && attrs.has("content")) metadata.set(name.toLowerCase(), attrs.get("content")!);
  }
  const identity = parseSourcePublicationArxivId(metadata.get("citation_arxiv_id") ?? "");
  if (identity?.baseId !== requestedBaseId) return undefined;
  const title = plain(metadata.get("citation_title") ?? "");
  if (!title) return undefined;
  // The unversioned official abstract page is the latest record. Exact same-record history
  // links can expose its version; never infer a version from a date or another paper's link.
  const versions = identity.version ? [identity.version] : [];
  for (const link of html.matchAll(/\bhref\s*=\s*(["'])([^"']+)\1/gi)) {
    const candidate = link[2].startsWith("/abs/") ? `https://arxiv.org${link[2]}` : link[2];
    const linkedId = parseSourcePublicationArxivId(candidate);
    if (linkedId?.baseId === requestedBaseId && linkedId.version) versions.push(linkedId.version);
  }
  const currentVersion = versions.length ? Math.max(...versions) : undefined;
  const doi = safeDoi(metadata.get("citation_doi") ?? metadata.get("arxiv:doi") ?? "");
  const journalCell = Array.from(html.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi))
    .find((entry) => /\bclass\s*=\s*(["'])[^"']*\bjref\b[^"']*\1/i.test(entry[1]));
  return {
    arxivId: requestedBaseId,
    currentArxivId: currentVersion ? `${requestedBaseId}v${currentVersion}` : undefined,
    title,
    doi,
    doiUrl: doi ? `https://doi.org/${doi}` : undefined,
    journalReference: plain(metadata.get("citation_journal_title") ?? journalCell?.[2] ?? "") || undefined,
    submittedAt: plain(metadata.get("citation_date") ?? "") || undefined,
    updatedAt: plain(metadata.get("citation_online_date") ?? "") || undefined,
    abstractUrl: `https://arxiv.org/abs/${currentVersion ? `${requestedBaseId}v${currentVersion}` : requestedBaseId}`,
  };
}

/** Preserve every returned Crossref candidate. Text equality is a locator clue, not paper identity. */
export function parseSourcePublicationCrossref(json: string, sourceMetadata: SourcePublicationMetadata): {
  candidates: SourcePublicationCandidate[];
  totalResults?: number;
} | undefined {
  try {
    const envelope = JSON.parse(json) as Record<string, unknown>;
    if (envelope.status !== "ok" || !envelope.message || typeof envelope.message !== "object") return undefined;
    const message = envelope.message as Record<string, unknown>;
    const works = Array.isArray(message.items) ? message.items : envelope["message-type"] === "work" ? [message] : undefined;
    if (!works || works.some((item) => !item || typeof item !== "object" || Array.isArray(item))) return undefined;
    const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
    const exactTitle = (title: string) => plain(title).normalize("NFKC").toLowerCase();
    const candidates = works.map((work: Record<string, unknown>): SourcePublicationCandidate => {
      const title = strings(work.title).map(plain).join("; ");
      const doi = typeof work.DOI === "string" ? safeDoi(work.DOI) : undefined;
      const published = work.published as { "date-parts"?: unknown[] } | undefined;
      const date = published?.["date-parts"]?.[0];
      const resource = work.resource as { primary?: { URL?: unknown } } | undefined;
      return {
        title,
        doi,
        doiUrl: doi ? `https://doi.org/${doi}` : undefined,
        journalTitles: strings(work["container-title"]).map(plain),
        authors: (Array.isArray(work.author) ? work.author : []).map((author: { given?: string; family?: string; name?: string }) =>
          plain(author.name || [author.given, author.family].filter(Boolean).join(" "))),
        publishedDateParts: Array.isArray(date) && date.every((part) => Number.isInteger(part)) ? date : undefined,
        publisherUrl: typeof resource?.primary?.URL === "string" ? resource.primary.URL : typeof work.URL === "string" ? work.URL : undefined,
        links: (Array.isArray(work.link) ? work.link : []).filter((link: { URL?: unknown }) => typeof link.URL === "string")
          .map((link: { URL: string; "content-type"?: string }) => ({ url: link.URL, contentType: link["content-type"] })),
        identifierRelations: work.relation && typeof work.relation === "object" && !Array.isArray(work.relation)
          ? work.relation as Record<string, unknown> : undefined,
        identityMatch: doi && sourceMetadata.doi && doi.toLowerCase() === sourceMetadata.doi.toLowerCase()
          ? "exact_supplied_doi" : title && sourceMetadata.title && exactTitle(title) === exactTitle(sourceMetadata.title)
            ? "exact_normalized_title" : "query_result_only",
        associationConfirmed: false,
      };
    });
    return { candidates, totalResults: typeof message["total-results"] === "number" ? message["total-results"] : works.length };
  } catch { return undefined; }
}

async function readBoundedResponse(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (declaredLength > maxBytes) {
    await response.body?.cancel();
    throw new Error("metadata_payload_too_large");
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("metadata_payload_too_large");
      }
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}

async function readVerifiedCache(cacheFile: string, cacheDirectory: string, arxivId: string, now: number): Promise<CacheEntry | undefined> {
  try {
    const cached = JSON.parse(await readFile(cacheFile, "utf8")) as CacheEntry;
    if (cached.schemaVersion !== 2 || cached.arxivId !== arxivId || !(Date.parse(cached.expiresAt) > now) || !Array.isArray(cached.retrievals)) return undefined;
    for (const retrieval of cached.retrievals) {
      if (!retrieval.responseSha256) continue;
      if (!/^[a-f\d]{64}$/.test(retrieval.responseSha256)) return undefined;
      const raw = await readFile(path.join(cacheDirectory, `${retrieval.responseSha256}.response`));
      if (digest(raw) !== retrieval.responseSha256) return undefined;
    }
    return cached;
  } catch { return undefined; }
}

/** At most two official metadata requests per unique identity; no model calls or full-text acquisition. */
export async function resolveSourcePublicationContext(options: {
  documents: ReadonlyArray<{ id: string; sourceArxivId?: string }>;
  cacheDirectory: string;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}): Promise<SourcePublicationContextRecord[]> {
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now;
  const groups = new Map<string, SourcePublicationContextRecord["sourceDocuments"]>();
  for (const document of options.documents) {
    const identity = parseSourcePublicationArxivId(document.sourceArxivId ?? "");
    if (!identity) continue;
    const group = groups.get(identity.baseId) ?? [];
    group.push({ documentId: document.id, suppliedArxivId: identity.id, suppliedVersion: identity.version });
    groups.set(identity.baseId, group);
  }
  if (!groups.size) return [];
  await mkdir(options.cacheDirectory, { recursive: true });
  const records: SourcePublicationContextRecord[] = [];
  for (const [arxivId, sourceDocuments] of groups) {
    options.signal?.throwIfAborted();
    const cacheFile = path.join(options.cacheDirectory, `${digest(arxivId)}.json`);
    const cached = await readVerifiedCache(cacheFile, options.cacheDirectory, arxivId, now());
    const retrievals: SourcePublicationRetrieval[] = cached?.retrievals ?? [];
    let metadata = cached?.metadata;
    let publicationCandidates = cached?.publicationCandidates;
    if (!cached) {
      for (let requestIndex = 0; requestIndex < 2; requestIndex++) {
        const crossrefFields = "DOI,title,container-title,author,published,URL,resource,link,relation";
        const request: Pick<SourcePublicationRetrieval, "url" | "transport" | "queryScope"> = requestIndex === 0
          ? { url: `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}&max_results=1`, transport: "arxiv_atom" }
          : !metadata
            ? { url: `https://arxiv.org/abs/${arxivId}`, transport: "arxiv_abstract_html" }
            : metadata.doi
              ? { url: `https://api.crossref.org/works/${encodeURIComponent(metadata.doi)}`, transport: "crossref_doi",
                queryScope: { query: metadata.doi, requestedRows: 1, page: 1, exhaustive: false } }
              : { url: `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(metadata.title ?? arxivId)}&rows=5&select=${encodeURIComponent(crossrefFields)}`,
                transport: "crossref_title", queryScope: { query: metadata.title ?? arxivId, requestedRows: 5, page: 1, exhaustive: false } };
        options.signal?.throwIfAborted();
        const receipt: SourcePublicationRetrieval = { ...request, retrievedAt: new Date(now()).toISOString(), status: "transport_error" };
        const controller = new AbortController();
        const relayAbort = () => controller.abort(options.signal?.reason);
        options.signal?.addEventListener("abort", relayAbort, { once: true });
        const timeout = setTimeout(() => controller.abort(new Error("Source publication metadata timeout")), options.timeoutMs ?? 8_000);
        try {
          const response = await fetcher(request.url, {
            headers: { Accept: request.transport === "arxiv_atom" ? "application/atom+xml" : request.transport.startsWith("crossref_") ? "application/json" : "text/html" },
            redirect: "error",
            signal: controller.signal,
          });
          receipt.httpStatus = response.status;
          const bytes = await readBoundedResponse(response, 512 * 1024);
          receipt.byteLength = bytes.byteLength;
          receipt.responseSha256 = digest(bytes);
          receipt.responsePath = path.join(options.cacheDirectory, `${receipt.responseSha256}.response`);
          await writeFile(receipt.responsePath, bytes);
          if (!response.ok) receipt.status = "http_error";
          else if (request.transport.startsWith("crossref_") && metadata) {
            const parsed = parseSourcePublicationCrossref(Buffer.from(bytes).toString("utf8"), metadata);
            receipt.status = parsed ? "retrieved" : "unrecognized_metadata";
            if (parsed) {
              publicationCandidates = parsed.candidates;
              receipt.queryScope = { ...request.queryScope!, returnedCount: parsed.candidates.length, totalResults: parsed.totalResults };
            }
          }
          else {
            const parsed = request.transport === "arxiv_atom"
              ? parseSourcePublicationAtom(Buffer.from(bytes).toString("utf8"), arxivId)
              : parseSourcePublicationHtml(Buffer.from(bytes).toString("utf8"), arxivId);
            receipt.status = parsed ? "retrieved" : "unrecognized_metadata";
            if (parsed) {
              receipt.metadata = parsed;
              // Fill absent mechanical metadata, never erase an earlier returned value with
              // a fallback omission. Conflicting observations remain separate in receipts.
              const presentFields = Object.fromEntries(Object.entries(metadata ?? {}).filter(([, value]) => value !== undefined));
              metadata = { ...parsed, ...presentFields } as SourcePublicationMetadata;
            }
          }
        } catch (error) {
          if (options.signal?.aborted) options.signal.throwIfAborted();
          receipt.status = error instanceof Error && error.message === "metadata_payload_too_large"
            ? "payload_too_large" : controller.signal.aborted ? "timeout" : "transport_error";
          receipt.detail = controller.signal.aborted && controller.signal.reason instanceof Error
            ? controller.signal.reason.message : error instanceof Error ? error.message : String(error);
        } finally {
          clearTimeout(timeout);
          options.signal?.removeEventListener("abort", relayAbort);
        }
        retrievals.push(receipt);
        if (metadata?.currentArxivId && metadata.doi && metadata.journalReference) break;
      }
      await writeFile(cacheFile, JSON.stringify({
        schemaVersion: 2, arxivId, metadata, retrievals, publicationCandidates,
        expiresAt: new Date(now() + (metadata && retrievals.every((receipt) => receipt.status === "retrieved") ? 6 * 60 * 60_000 : 5 * 60_000)).toISOString(),
      } satisfies CacheEntry, null, 2), "utf8");
    }
    const warnings = [
      "Bibliographic metadata only: no current-version or publisher full text was inspected; this receipt does not establish scientific agreement, novelty, or publication readiness.",
      ...(sourceDocuments.some((document) => document.suppliedVersion === undefined)
        ? ["The supplied source locator has no version suffix. The immutable Source bundle remains authoritative; its exact arXiv version cannot be inferred from current metadata."] : []),
      ...(!metadata ? ["Current source publication metadata could not be resolved; missing DOI or journal information is not evidence that no published version exists."] : []),
      ...(metadata && (!metadata.doi || !metadata.journalReference)
        ? ["The retrieved record lacks DOI and/or journal metadata; publication status remains unresolved, not unpublished."] : []),
      ...(publicationCandidates ? ["Crossref publication candidates are a bounded metadata lookup, not a confirmed source-version association or a full-text review. Every returned candidate is preserved; query scope, result counts and the unqueried remainder are declared in its receipt. Exact title equality alone does not confirm paper identity."] : []),
      ...(sourceDocuments.some((document) => document.suppliedVersion !== undefined && metadata?.currentArxivId && document.suppliedArxivId !== metadata.currentArxivId)
        ? ["The current arXiv version differs from an explicitly supplied source version. Keep both identities separate; scientific differences require later full-text inspection."] : []),
    ];
    for (const key of ["currentArxivId", "title", "doi", "journalReference"] as const) {
      const values = [...new Set(retrievals.map((receipt) => receipt.metadata?.[key]).filter(Boolean))];
      if (values.length > 1) warnings.push(`Official metadata observations disagree on ${key}: ${JSON.stringify(values)}. The metadata field is a first-observation projection, not a resolution of this conflict; inspect both receipts.`);
    }
    records.push({ sourceDocuments, metadata, retrievals, publicationCandidates, evidenceScope: "bibliographic_metadata_only", fullTextInspected: false, sourceAuthorityChanged: false, cacheHit: Boolean(cached), warnings });
  }
  return records;
}

/** Compact only by removing raw provider bytes; their exact content-addressed paths/hashes remain explicit. */
export function buildSourcePublicationContextPrompt(records: readonly SourcePublicationContextRecord[]): string {
  if (!records.length) return "Source publication/version context: no explicit arXiv source identity is available for this metadata-only check.";
  return [
    "Source publication/version bridge (engine-retrieved bibliographic metadata, not full-text scientific authority):",
    "Preserve the immutable Source Digest/Ledger as the fixed baseline. Do not equate the latest metadata record with the text that baseline inspected. Treat publication/version gaps as unresolved; do not invent an unpublished status or a novelty verdict.",
    ...records.map((record) => JSON.stringify(record)),
  ].join("\n");
}
