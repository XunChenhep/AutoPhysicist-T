import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { parseAcquisitionArxivId, parseArxivAtom } from "./acquisitionMetadata.js";
import { ideaAssessmentDirectory, IDEA_ASSESSMENT_TEMPLATE_KIND } from "./ideaAssessmentProtocol.js";
import { IDEA_ASSESSMENT_BINDING } from "./ideaAssessmentPolicy.js";
import { admittedLiveLiteratureReceipts } from "./liveLiteratureEvidence.js";
import { fullTextQueries, isWorkspaceFullTextPolicyRecord, validateWorkspaceToolReceipts, WORKSPACE_TOOL_OUTCOMES } from "./workspaceToolRequests.js";
import { contributionAllowsDoi, isContributionEvidencePolicyRecord, FULL_TEXT_ACQUISITION_STAGES } from "./contributionEvidencePolicy.js";
import { validatedReadingNotes } from "./fullTextReading.js";
import { isFullTextResourceArtifact } from "./fullTextResources.js";
import type { V4Artifact, V4PendingWorkspaceTool, V4Session, V4WorkspaceToolOutcome } from "./types.js";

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
const stages: Record<string, string> = { idea_board: "idea_generation", novelty_context_check: "novelty_context_check",
  idea_selection: "idea_confirmation", research_contract_bundle: "research_target_contract" };

export interface IdeaPresentationContext {
  bindingSha256: string;
  artifactAliases: Array<{ ref: string; artifactId: string; sha256: string; label: string }>;
  candidates: Array<{ id: string; title: string; ref?: string }>;
  sourceEntries: Array<{ ref: string; sourceEntryId: string }>;
  references: Array<{ evidenceArtifactId: string; aliases: string[]; title: string | null; authors: string[] | null;
    year: string | null; sourceUrl: string | null; accessLevel: string | null; status: "bound" | "unavailable"; issues: string[] }>;
  warning: string;
}

/** Public bibliography links only. No link is ever opened by this projection. */
function safeUrl(value: unknown): string | null {
  if (typeof value !== "string" || /[\s\\]/u.test(value)) return null;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port
      || !url.hostname.includes(".") || url.hostname.endsWith(".local") || url.hostname.endsWith(".localhost")
      || url.hostname.endsWith(".internal") || url.hostname.endsWith(".") || /^\d+(?:\.\d+){3}$/.test(url.hostname) || url.hostname.startsWith("[")) return null;
    return value;
  } catch { return null; }
}

// Same direct-child, namespace-aware extraction as literaturePresentationContext.
// Complete-receipt admission reparses the exact HTTP bytes before this is called.
// No TeX, arbitrary source text, neighbouring entries or inferred dates are read.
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
  parseArxivAtom(body);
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
    const names = direct(entry, "author").map(author => singleText(author, "name")), published = singleText(entry, "published");
    return { authors: names.length && names.every((name): name is string => name !== null) ? names : null,
      year: published && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(published) ? published.slice(0, 4) : null };
  }
  if (provider === "inspire") {
    const match = /^\/hits\/hits\/(0|[1-9]\d*)$/.exec(locator), parsed = rec(JSON.parse(body));
    const entry = match ? rows(rec(parsed.hits).hits)[Number(match[1])] : undefined, metadata = rec(entry?.metadata);
    if (!entry || String(metadata.control_number ?? entry.id ?? "") !== hit.providerRecordId) throw new Error("Raw INSPIRE identity mismatch.");
    const names = rows(metadata.authors).map(author => text(author.full_name));
    const years = [...new Set(rows(metadata.publication_info).map(info => String(info.year ?? "")).filter(year => /^\d{4}$/.test(year)))];
    return { authors: names.length && names.every((name): name is string => name !== null) ? names : null, year: years.length === 1 ? years[0] : null };
  }
  throw new Error("Unsupported metadata representation.");
}

/** Versioned and unversioned identities remain distinct. Conflicting explicit
 * identities fail closed; no version is guessed from the year or title. */
function arxivIdentity(record: Json): string | null {
  try {
    const binding = rec(record.receiptBinding), resource = rec(record.resourceBinding);
    const values = [record.arxivId, record.sourceIdentity, record.sourceUrl, binding.resolvedId, resource.resolvedId]
      .filter(value => value !== undefined && value !== null);
    const identities = values.map(value => parseAcquisitionArxivId(String(value)));
    const bases = new Set(identities.map(item => item.baseId.toLowerCase()));
    const versions = [...new Set(identities.map(item => item.version).filter(value => value !== null))];
    return bases.size === 1 && versions.length <= 1 ? `arxiv:${[...bases][0]}${versions[0] ?? ""}` : null;
  } catch { return null; }
}

/** Validate the immutable acquisition identity and inventory only. This is
 * deliberately independent of a later stage's reading declaration: looking up
 * a bibliography neither imports an earlier read nor asserts a new one. */
function fullTextIdentityBound(evidence: V4Artifact, artifacts: V4Artifact[]): boolean {
  try {
    const record = rec(evidence.content.record), binding = rec(record.workspaceToolBinding);
    if (!FULL_TEXT_ACQUISITION_STAGES.includes(evidence.stageId) || evidence.author !== "local_mechanical"
      || evidence.content.admission !== "engine_observed" || record.schemaVersion !== "v4-program-evidence-record-v1"
      || record.category !== "literature_document" || record.accessLevel !== "full_text" || binding.stageId !== evidence.stageId
      || !WORKSPACE_TOOL_OUTCOMES.includes(binding.outcome as V4WorkspaceToolOutcome)
      || ![binding.responseSha256, binding.inputFingerprint, binding.policySha256].every(validHash)
      || !text(binding.attemptId) || !text(binding.policyArtifactId)) return false;
    const matching = artifacts.filter(item => isDeepStrictEqual(rec(item.content.record).workspaceToolBinding, binding));
    const roots = matching.filter(item => rec(item.content.record).schemaVersion === "v4-workspace-tool-receipt-v1");
    const policy = artifacts.find(item => item.id === binding.policyArtifactId);
    if (roots.length !== 1 || !policy || policy.sha256 !== binding.policySha256 || policy.kind !== "external_evidence"
      || policy.author !== "local_mechanical" || policy.content.admission !== "engine_observed"
      || !(evidence.stageId === "data_auto_acquisition" ? isWorkspaceFullTextPolicyRecord(policy.content.record)
        : isContributionEvidencePolicyRecord(policy.content.record))) return false;
    const receipt = rec(rec(rec(roots[0].content.record).retrievalResult).receipt);
    const pending: V4PendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", stageId: evidence.stageId, tool: "arxiv_full_text",
      attemptId: String(binding.attemptId), inputFingerprint: String(binding.inputFingerprint), responseSha256: String(binding.responseSha256),
      policyArtifactId: policy.id, policySha256: policy.sha256, queries: fullTextQueries(receipt.queries, contributionAllowsDoi(policy.content.record)) };
    validateWorkspaceToolReceipts(pending, binding.outcome as V4WorkspaceToolOutcome, artifacts, matching.map(item => item.id));
    return true;
  } catch { return false; }
}

type Metadata = { title: string; authors: string[] | null; year: string | null; sourceUrl: string | null; identity: string | null };
function receiptMetadata(evidence: V4Artifact, receipts: readonly V4Artifact[]): Metadata | null {
  const record = rec(evidence.content.record), own = rec(record.receiptBinding), workspace = record.workspaceToolBinding;
  if (evidence.kind !== "external_evidence" || evidence.author !== "local_mechanical" || evidence.content.schemaVersion !== "v4-external-evidence-v1"
    || evidence.content.admission !== "engine_observed" || record.category !== "literature_document"
    || record.accessLevel !== "abstract" || typeof record.text !== "string") return null;
  const roots = receipts.filter(artifact => {
    const root = rec(artifact.content.record), receipt = rec(rec(root.retrievalResult).receipt ?? root.receipt);
    return receipt.planSha256 === own.planSha256 && receipt.sourceScopeSha256 === own.sourceScopeSha256
      && (workspace === undefined ? root.workspaceToolBinding === undefined : isDeepStrictEqual(root.workspaceToolBinding, workspace));
  });
  if (roots.length !== 1) return null;
  const root = rec(roots[0].content.record), receipt = rec(rec(root.retrievalResult).receipt ?? root.receipt);
  const observations = rows(receipt.observations).filter(item => item.queryId === own.queryId && item.responseSha256 === own.responseSha256
    && item.provider === record.provider && item.query === record.query);
  const hits = observations.length === 1 ? rows(observations[0].hits).filter(item => item.rawRecordLocator === own.sourceResponseLocator
    && item.abstract === record.text && item.url === record.sourceUrl) : [];
  const responses = rows(rec(receipt.http).observations).filter(item => rec(item.rawResponse).sha256 === own.responseSha256
    && item.finishedAt === observations[0]?.observedAt && item.status === "ok");
  if (hits.length !== 1 || responses.length !== 1) return null;
  const hit = hits[0], title = text(hit.title);
  const locatorIndex = Number(String(own.sourceResponseLocator).match(/(?:\[|\/)(\d+)\]?$/)?.[1]);
  const ordinal = locatorIndex + (record.provider === "inspire" ? 1 : 0);
  if (!title || record.title !== title && !(title.length > 512 && record.title === `${record.provider} returned abstract abstract-${ordinal} (full title retained in response)`)) return null;
  const identity = arxivIdentity(record);
  if (record.provider === "arxiv" && (!identity || identity !== `arxiv:${parseAcquisitionArxivId(String(hit.providerRecordId)).id.toLowerCase()}`)) return null;
  if (record.arxivId !== undefined && record.provider === "inspire" && record.arxivId !== hit.arxivId) return null;
  if (record.doi !== undefined && record.doi !== hit.doi) return null;
  let extra: { authors: string[] | null; year: string | null } = { authors: null, year: null };
  try {
    const body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.from(String(rec(responses[0].rawResponse).contentBase64), "base64"));
    extra = rawMetadata(body, record.provider, String(own.sourceResponseLocator), hit);
  } catch { /* Optional metadata stays missing; the exact title/identity binding remains necessary. */ }
  return { title, ...extra, sourceUrl: safeUrl(hit.url), identity };
}

const labels: Record<string, string> = { source_seed: "Original source", source_digest: "Source digest", source_formula_ledger: "Source formula ledger",
  literature_survey: "Literature survey", idea_board: "Candidate board", novelty_context_check: "Novelty context check",
  idea_selection: "Idea selection", research_contract_bundle: "Research target contract", full_text_reading_note: "Recorded source reading" };
const warning = "Display-only metadata from the accepted stage's exact original directory and hash-bound stored evidence. Bibliographic metadata, downloaded full text and descriptor availability do not establish scientific reading, independent review, novelty or support. Missing or conflicting metadata remains unavailable.";

/** Pure presentation projection: no session writes, filesystem reads, model or
 * network calls. The accepted scientific content is never changed. */
export function ideaPresentationContext(session: V4Session, artifact: V4Artifact): IdeaPresentationContext | undefined {
  if (!Object.hasOwn(stages, artifact.kind) || rec(artifact.content.ideaAssessment).schemaVersion !== "v4-idea-assessment-v1"
    || !isDeepStrictEqual(session.ideaAssessmentPolicy, IDEA_ASSESSMENT_BINDING)
    || !isDeepStrictEqual(rec(artifact.content.ideaAssessment).policy, IDEA_ASSESSMENT_BINDING)) return;
  const inventory = session.artifacts.map(item => ({ id: item.id, kind: item.kind, stageId: item.stageId, author: item.author,
    sha256: item.sha256, observedSha256: hash(item.content) }));
  const unique = session.artifacts.filter((item, index) => session.artifacts.filter(other => other.id === item.id).length === 1
    && validHash(item.sha256) && inventory[index].observedSha256 === item.sha256);
  const actual = unique.find(item => item.id === artifact.id), stageId = stages[artifact.kind];
  if (!actual || !isDeepStrictEqual(actual, artifact) || artifact.stageId !== stageId || artifact.id !== `${stageId}:${artifact.kind}`
    || session.stages[stageId]?.status !== "accepted" || !session.stages[stageId].acceptedArtifactIds.includes(artifact.id))
    throw new Error("Idea presentation requires the exact unique accepted artifact.");
  const audit = rec(artifact.content.ideaAssessment);
  const attempts = session.attempts.filter(attempt => attempt.stageId === stageId && attempt.status === "accepted"
    && rec(attempt.preparedInput?.responseTemplate).directorySha256 === audit.directorySha256);
  const template = rec(attempts[0]?.preparedInput?.responseTemplate), directory = rec(template.directory);
  const reads = attempts[0]?.preparedInput?.readArtifactIds ?? [];
  const output: IdeaPresentationContext = { bindingSha256: "", artifactAliases: [], candidates: [], sourceEntries: [], references: [], warning };
  const finish = () => {
    // All evidence that can affect receipt admission, companion selection or
    // ambiguity is bound, including every agreeing same-identity contributor.
    output.bindingSha256 = hash({ sessionId: session.id, artifactId: artifact.id, authoritySha256: artifact.sha256,
      directorySha256: audit.directorySha256, reads, inventory, output });
    return output;
  };
  let directoryValid: boolean;
  try {
    directoryValid = attempts.length === 1 && template.templateKind === IDEA_ASSESSMENT_TEMPLATE_KIND
      && isDeepStrictEqual(template.ideaAssessmentPolicy, IDEA_ASSESSMENT_BINDING) && validHash(audit.directorySha256)
      && sha(JSON.stringify(directory)) === audit.directorySha256 && new Set(reads).size === reads.length
      && reads.every(id => unique.some(item => item.id === id))
      && isDeepStrictEqual(directory, ideaAssessmentDirectory(unique, reads));
    for (const binding of rows(directory.artifacts).filter(row => ["idea_board", "source_formula_ledger"].includes(String(row.kind)))) {
      const source = unique.find(item => item.id === binding.artifactId), state = source && session.stages[source.stageId];
      if (!source || state?.status !== "accepted" || !state.acceptedArtifactIds.includes(source.id)) directoryValid = false;
    }
  } catch { directoryValid = false; }
  if (!directoryValid) {
    output.warning += " The original accepted directory, its unique artifact hashes or frozen identities are missing, ambiguous or mismatched; display aliases and bibliographic enrichment are unavailable.";
    return finish();
  }
  const boundArtifacts = rows(directory.artifacts);
  output.artifactAliases = boundArtifacts.map(row => {
    const item = unique.find(value => value.id === row.artifactId)!;
    return { ref: String(row.ref), artifactId: item.id, sha256: item.sha256,
      label: labels[item.kind] ?? text(rec(item.content.record).title) ?? item.kind.replaceAll("_", " ") };
  });
  output.candidates = artifact.kind === "idea_board" ? rows(artifact.content.candidates).flatMap(row => text(row.id) && text(row.title)
    ? [{ id: String(row.id), title: String(row.title) }] : []) : rows(directory.candidates).map(row => ({ id: String(row.candidateId), title: String(row.title), ref: String(row.ref) }));
  output.sourceEntries = rows(directory.sourceEntries).map(row => ({ ref: String(row.ref), sourceEntryId: String(row.sourceEntryId) }));
  const seeds = unique.filter(item => item.kind === "source_seed" && item.author === "user_seed");
  const receipts = seeds.length === 1 ? admittedLiveLiteratureReceipts(unique) : [];
  const metadata = new Map<string, Metadata>();
  for (const evidence of unique.filter(item => item.kind === "external_evidence")) {
    try { const found = receiptMetadata(evidence, receipts); if (found) metadata.set(evidence.id, found); } catch { /* unavailable */ }
  }
  const notes = rows(directory.documents).some(row => Array.isArray(row.readingNoteIds) && row.readingNoteIds.length) ? validatedReadingNotes(unique) : [];
  for (const document of rows(directory.documents)) {
    const evidence = unique.find(item => item.id === document.evidenceArtifactId)!;
    const record = rec(evidence.content.record), alias = output.artifactAliases.find(item => item.artifactId === evidence.id);
    const row: IdeaPresentationContext["references"][number] = { evidenceArtifactId: evidence.id,
      aliases: [String(document.ref), ...(alias ? [alias.ref] : [])], title: text(document.title), authors: null, year: null,
      sourceUrl: safeUrl(record.sourceUrl), accessLevel: text(document.accessLevel), status: "unavailable", issues: [] };
    let found = metadata.get(evidence.id);
    if (!found && record.accessLevel === "full_text") {
      const identity = arxivIdentity(record);
      const identityBound = isFullTextResourceArtifact(evidence)
        ? notes.some(note => note.resource.artifact.id === evidence.id && note.note.status !== "unusable" && reads.includes(note.artifact.id)
          && Array.isArray(document.readingNoteIds) && document.readingNoteIds.includes(note.artifact.id))
        : identity && fullTextIdentityBound(evidence, unique);
      const companions = identity && identityBound ? [...metadata.values()].filter(value => value.identity === identity) : [];
      if (companions.length && companions.every(value => isDeepStrictEqual(value, companions[0]))) found = companions[0];
      else row.issues.push(companions.length ? "Exact same-identity metadata records disagree; no bibliographic title or authors were selected."
        : "No unambiguous receipt-bound metadata record matches this exact full-text identity and version; the original source label is retained.");
    }
    if (found) {
      row.title = found.title; row.authors = found.authors ? [...found.authors] : null; row.year = found.year;
      row.sourceUrl = safeUrl(record.sourceUrl) ?? found.sourceUrl; row.status = "bound";
      if (alias) alias.label = found.title;
    } else if (!row.issues.length) row.issues.push("Exact recorded bibliography metadata is unavailable; the original supplied source label is retained.");
    if (!row.authors) row.issues.push("Authors are unavailable in the exact bound metadata.");
    if (!row.year) row.issues.push("Publication year is unavailable in the exact bound metadata.");
    if (!row.sourceUrl) row.issues.push("No suitable public bibliography URL is available.");
    output.references.push(row);
  }
  return finish();
}
