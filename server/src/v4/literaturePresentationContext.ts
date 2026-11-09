import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { admittedLiveLiteratureReceipts } from "./liveLiteratureEvidence.js";
import { parseAcquisitionArxivId, parseArxivAtom } from "./acquisitionMetadata.js";
import type { V4Artifact, V4Session } from "./types.js";

type Json = Record<string, unknown>;
const rec = (value: unknown): Json => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
const rows = (value: unknown): Json[] => Array.isArray(value) ? value.map(rec) : [];
const text = (value: unknown): string | null => typeof value === "string" && value.trim()
  && !Array.from(value).some(character => character.charCodeAt(0) < 0x20 && ![9, 10, 13].includes(character.charCodeAt(0))) ? value : null;
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const sha = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const hash = (value: unknown) => sha(canonical(value));
const validHash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const validArtifact = (value: V4Artifact) => validHash(value.sha256) && hash(value.content) === value.sha256;

export interface LiteraturePresentationReference {
  referenceIndex: number;
  evidenceArtifactId: string;
  status: "bound" | "unavailable";
  title: string | null;
  authors: string[] | null;
  year: string | null;
  sourceUrl: string | null;
  arxivId: string | null;
  doi: string | null;
  accessLevel: string | null;
  missingFields: string[];
  issues: string[];
  binding: { evidenceSha256: string; receiptArtifactId: string; receiptSha256: string; responseSha256: string; sourceResponseLocator: string } | null;
}
export interface LiteraturePresentationContext {
  references: LiteraturePresentationReference[];
  bindingSha256: string;
  warning: string;
}

/** Only public HTTP(S) bibliography links are emitted; this helper never opens them. */
function safeUrl(value: unknown): string | null {
  if (typeof value !== "string" || /[\s\\]/u.test(value)) return null;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port
      || !url.hostname.includes(".") || url.hostname.endsWith(".local") || url.hostname.endsWith(".localhost")
      || /^\d+(?:\.\d+){3}$/.test(url.hostname) || url.hostname.startsWith("[")) return null;
    return value;
  } catch { return null; }
}

// Metadata extraction runs only after the existing complete-receipt validator
// has reparsed the exact HTTP bytes. This local tree retains direct-child scope;
// regex searches for author tags across entries would misattribute authors.
type XmlNode = { name: string; namespace: string; namespaces: Record<string, string>; text: string; children: XmlNode[] };
function xmlText(value: string): string {
  return value.replace(/&([^;\s]+);/g, (_all, name: string) => {
    const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    if (Object.hasOwn(named, name)) return named[name];
    const code = /^#x[0-9a-f]+$/i.test(name) ? Number.parseInt(name.slice(2), 16) : /^#\d+$/.test(name) ? Number(name.slice(1)) : NaN;
    if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff || code >= 0xd800 && code <= 0xdfff) throw new Error("Unsupported XML entity.");
    return String.fromCodePoint(code);
  });
}
function atomTree(body: string): XmlNode {
  parseArxivAtom(body); // Rejects entities/DTD, malformed XML and oversized trees.
  const root: XmlNode = { name: "root", namespace: "", namespaces: {}, text: "", children: [] }, stack = [root];
  for (const match of body.matchAll(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<[^>]*>|[^<]+/g)) {
    const token = match[0];
    if (token.startsWith("<!--") || token.startsWith("<?")) continue;
    if (token.startsWith("<![CDATA[")) { stack.at(-1)!.text += token.slice(9, -3); continue; }
    if (!token.startsWith("<")) { stack.at(-1)!.text += xmlText(token); continue; }
    if (token.startsWith("</")) { stack.pop(); continue; }
    const tag = /^<([A-Za-z_][\w:.-]*)([\s\S]*?)(\/?)>$/.exec(token)!;
    const namespaces = { ...stack.at(-1)!.namespaces };
    let attributes = tag[2];
    while (attributes.trim()) {
      const attribute = /^\s+([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(attributes);
      if (!attribute) throw new Error("Unsupported XML metadata attribute.");
      if (attribute[1] === "xmlns" || attribute[1].startsWith("xmlns:"))
        namespaces[attribute[1] === "xmlns" ? "" : attribute[1].slice(6)] = xmlText(attribute[2] ?? attribute[3]);
      attributes = attributes.slice(attribute[0].length);
    }
    const prefix = tag[1].includes(":") ? tag[1].split(":")[0] : "";
    const node: XmlNode = { name: tag[1], namespace: namespaces[prefix] ?? "", namespaces, text: "", children: [] };
    stack.at(-1)!.children.push(node); if (!/\/>$/.test(token)) stack.push(node);
  }
  return root.children[0];
}
const direct = (node: XmlNode, name: string) => node.children.filter(child => child.name.split(":").at(-1) === name && child.namespace === "http://www.w3.org/2005/Atom");
function singleText(node: XmlNode, name: string): string | null {
  const matches = direct(node, name);
  return matches.length === 1 && !matches[0].children.length ? text(matches[0].text.trim()) : null;
}
function rawMetadata(body: string, provider: unknown, locator: string, hit: Json): { authors: string[] | null; year: string | null } {
  if (provider === "arxiv") {
    const match = /^Atom \/feed\/entry\[([1-9]\d*)\]$/.exec(locator);
    const entry = match ? direct(atomTree(body), "entry")[Number(match[1]) - 1] : undefined;
    const id = entry && singleText(entry, "id");
    if (!entry || !id || parseAcquisitionArxivId(id).id !== hit.providerRecordId) throw new Error("Raw Atom identity mismatch.");
    const names = direct(entry, "author").map(author => singleText(author, "name"));
    const published = singleText(entry, "published");
    return { authors: names.length && names.every((name): name is string => name !== null) ? names : null,
      year: published && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(published) ? published.slice(0, 4) : null };
  }
  if (provider === "inspire") {
    const match = /^\/hits\/hits\/(0|[1-9]\d*)$/.exec(locator), parsed = rec(JSON.parse(body));
    const entry = match ? rows(rec(parsed.hits).hits)[Number(match[1])] : undefined;
    const metadata = rec(entry?.metadata);
    if (!entry || String(metadata.control_number ?? entry.id ?? "") !== hit.providerRecordId) throw new Error("Raw INSPIRE identity mismatch.");
    const names = rows(metadata.authors).map(author => text(author.full_name));
    const years = [...new Set(rows(metadata.publication_info).map(info => String(info.year ?? "")).filter(year => /^\d{4}$/.test(year)))];
    return { authors: names.length && names.every((name): name is string => name !== null) ? names : null,
      year: years.length === 1 ? years[0] : null };
  }
  throw new Error("Unsupported metadata representation.");
}

/** A display-only projection of immutable existing evidence. No file reads,
 * network/model calls, scientific assertions or session writes are performed.
 * Native references bind to the accepted author's original directory; legacy
 * records without that exact identity map keep their existing rendering. */
export function literaturePresentationContext(session: V4Session, literature: V4Artifact): LiteraturePresentationContext | undefined {
  if (literature.kind !== "literature_survey" || rec(literature.content.literatureAssessment).schemaVersion !== "v4-literature-assessment-v1") return;
  const matches = session.artifacts.filter(item => item.id === literature.id);
  if (matches.length !== 1 || !validArtifact(literature) || !isDeepStrictEqual(matches[0], literature)
    || literature.id !== "literature_survey:literature_survey" || literature.stageId !== "literature_survey"
    || session.stages.literature_survey?.status !== "accepted" || !session.stages.literature_survey.acceptedArtifactIds.includes(literature.id))
    throw new Error("Literature presentation requires the exact unique accepted artifact.");
  const audit = rec(literature.content.literatureAssessment);
  const attempts = session.attempts.filter(attempt => attempt.stageId === "literature_survey" && attempt.status === "accepted"
    && rec(attempt.preparedInput?.responseTemplate).directorySha256 === audit.directorySha256);
  const template = rec(attempts[0]?.preparedInput?.responseTemplate), directory = rec(template.directory);
  const directoryValid = attempts.length === 1 && validHash(audit.directorySha256)
    && sha(JSON.stringify(directory)) === audit.directorySha256;
  // Drop every duplicate identity rather than choosing the first occurrence.
  const unique = session.artifacts.filter(item => session.artifacts.filter(other => other.id === item.id).length === 1 && validArtifact(item));
  const seeds = unique.filter(item => item.kind === "source_seed" && item.author === "user_seed");
  const receipts = seeds.length === 1 ? admittedLiveLiteratureReceipts(unique) : [];
  const references = rows(literature.content.references).map((reference, referenceIndex): LiteraturePresentationReference => {
    const output: LiteraturePresentationReference = { referenceIndex, evidenceArtifactId: text(reference.evidenceArtifactId) ?? "",
      status: "unavailable", title: null, authors: null, year: null, sourceUrl: null, arxivId: null, doi: null,
      accessLevel: null, missingFields: ["title", "authors", "year", "sourceUrl", "arxivId", "doi"], issues: [], binding: null };
    const unavailable = (reason: string) => { output.issues.push(reason); return output; };
    if (!directoryValid) return unavailable("The accepted reference directory is missing, ambiguous or has a mismatched hash.");
    const bindings = rows(directory.documents).filter(item => item.evidenceArtifactId === output.evidenceArtifactId);
    const evidence = unique.find(item => item.id === output.evidenceArtifactId), binding = bindings[0];
    if (bindings.length !== 1 || !evidence || evidence.kind !== "external_evidence" || evidence.sha256 !== binding.sha256
      || binding.locator !== reference.locator || binding.accessLevel !== reference.accessLevel
      || !attempts[0].preparedInput!.readArtifactIds.includes(evidence.id))
      return unavailable("The exact reference evidence identity, content hash, locator or access binding is unavailable.");
    const record = rec(evidence.content.record), own = rec(record.receiptBinding), workspace = record.workspaceToolBinding;
    if (record.category !== "literature_document" || reference.locator !== "/text" || record.accessLevel !== reference.accessLevel
      || record.title !== binding.title || typeof record.text !== "string") return unavailable("The reference has no supported exact literature text binding.");
    const roots = receipts.filter(receiptArtifact => {
      const root = rec(receiptArtifact.content.record), receipt = rec(rec(root.retrievalResult).receipt ?? root.receipt);
      return receipt.planSha256 === own.planSha256 && receipt.sourceScopeSha256 === own.sourceScopeSha256
        && (workspace === undefined ? root.workspaceToolBinding === undefined : isDeepStrictEqual(root.workspaceToolBinding, workspace));
    });
    if (roots.length !== 1) return unavailable("No unique complete recorded retrieval receipt binds this reference.");
    const root = rec(roots[0].content.record), receipt = rec(rec(root.retrievalResult).receipt ?? root.receipt);
    const observations = rows(receipt.observations).filter(item => item.queryId === own.queryId && item.responseSha256 === own.responseSha256
      && item.provider === record.provider && item.query === record.query);
    const hits = observations.length === 1 ? rows(observations[0].hits).filter(item => item.rawRecordLocator === own.sourceResponseLocator
      && item.abstract === record.text && item.url === record.sourceUrl) : [];
    const responses = rows(rec(receipt.http).observations).filter(item => rec(item.rawResponse).sha256 === own.responseSha256
      && item.finishedAt === observations[0]?.observedAt && item.status === "ok");
    if (hits.length !== 1 || responses.length !== 1) return unavailable("The recorded response or provider record locator is missing or ambiguous.");
    const hit = hits[0];
    const originalTitle = text(hit.title);
    const locatorIndex = Number(String(own.sourceResponseLocator).match(/(?:\[|\/)(\d+)\]?$/)?.[1]);
    const ordinal = locatorIndex + (record.provider === "inspire" ? 1 : 0);
    const abbreviatedTitle = `${record.provider} returned abstract abstract-${ordinal} (full title retained in response)`;
    if (!originalTitle || record.title !== originalTitle && !(originalTitle.length > 512 && record.title === abbreviatedTitle))
      return unavailable("The evidence title does not bind the original provider record.");
    output.title = originalTitle;
    output.sourceUrl = safeUrl(hit.url);
    const arxiv = text(record.arxivId);
    try { output.arxivId = arxiv && parseAcquisitionArxivId(arxiv).baseId === (hit.arxivId ?? (record.provider === "arxiv" ? parseAcquisitionArxivId(String(hit.providerRecordId)).baseId : null)) ? arxiv : null; } catch { /* unavailable */ }
    output.doi = text(record.doi) && record.doi === hit.doi && /^10\.\S+$/.test(String(hit.doi)) ? String(hit.doi) : null;
    try {
      const body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.from(String(rec(responses[0].rawResponse).contentBase64), "base64"));
      Object.assign(output, rawMetadata(body, record.provider, String(own.sourceResponseLocator), hit));
    } catch { output.issues.push("Additional author/year metadata could not be unambiguously read from the exact stored response."); }
    output.accessLevel = String(reference.accessLevel);
    output.status = "bound";
    output.binding = { evidenceSha256: evidence.sha256, receiptArtifactId: roots[0].id, receiptSha256: roots[0].sha256,
      responseSha256: String(own.responseSha256), sourceResponseLocator: String(own.sourceResponseLocator) };
    output.missingFields = ["title", "authors", "year", "sourceUrl", "arxivId", "doi"].filter(key => output[key as keyof LiteraturePresentationReference] === null);
    if (!output.sourceUrl) output.issues.push("The recorded URL is missing or unsuitable for a public bibliography link.");
    return output;
  });
  return { references, bindingSha256: hash({ sessionId: session.id, artifactId: literature.id, authoritySha256: literature.sha256,
    directorySha256: audit.directorySha256, references }),
    warning: "Bibliographic metadata is projected only from exact hash-bound stored retrieval records. Missing metadata remains missing; these links and authors do not establish full-text reading, independent review or novelty." };
}
