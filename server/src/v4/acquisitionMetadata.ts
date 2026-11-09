export interface LiteratureHit {
  /** Exact provider-supplied identities, copied for later exact full-text requests; absent when the provider gave none. */
  arxivId?: string; doi?: string;
  providerRecordId: string; title: string; abstract: string | null; version: string | null; url: string;
  accessLevel: "metadata" | "abstract"; rawRecordLocator: string;
}
export interface ParsedLiterature { hits: LiteratureHit[]; totalAvailable: number | null; rawHitCount: number; invalidHitIndexes: number[] }
export function parseAcquisitionArxivId(value: string): { id: string; baseId: string; version: string | null } {
  if (typeof value !== "string" || value.length > 200) throw new Error("Provide one bounded arXiv identifier.");
  let id = value.trim().replace(/^arxiv:\s*/i, "");
  if (/^https?:/i.test(id)) {
    const url = new URL(id);
    if (!["arxiv.org", "export.arxiv.org"].includes(url.hostname) || url.username || url.password || url.port || url.hash || url.search
      || !/^\/(?:abs|pdf|src)\//.test(url.pathname)) throw new Error("Not an arXiv identifier URL.");
    id = url.pathname.replace(/^\/(?:abs|pdf|src)\//, "").replace(/\.pdf$/, "");
  }
  const match = id.match(/^((?:\d{2}(?:0[1-9]|1[0-2])\.\d{4,5})|(?:[a-z][a-z.-]*\/[0-9]{7}))(v[1-9][0-9]*)?$/i);
  if (!match) throw new Error("Invalid arXiv identifier; source URLs are constructed by the application.");
  return { id: match[1] + (match[2] ?? ""), baseId: match[1], version: match[2] ?? null };
}
type XmlNode = { name: string; attrs: Record<string, string>; text: string; children: XmlNode[] };
function decodeXml(value: string): string {
  return value.replace(/&([^;\s]+);/g, (_all, name: string) => {
    const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    if (Object.hasOwn(named, name)) return named[name];
    const number = /^#x[0-9a-f]+$/i.test(name) ? Number.parseInt(name.slice(2), 16) : /^#[0-9]+$/.test(name) ? Number(name.slice(1)) : NaN;
    if (!Number.isInteger(number) || number <= 0 || number > 0x10ffff || number >= 0xd800 && number <= 0xdfff) throw new Error("Unsupported XML entity.");
    return String.fromCodePoint(number);
  });
}
/** Bounded non-executing Atom subset. DTDs/entities are rejected; incomplete/malformed XML is not zero hits. */
function parseAtomXml(text: string): XmlNode {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("XML DTD/entity declarations are forbidden.");
  const root: XmlNode = { name: "root", attrs: {}, text: "", children: [] }, stack = [root];
  const pattern = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<[^>]*>|[^<]+/g;
  let end = 0, nodes = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index !== end) throw new Error("Malformed XML framing.");
    const token = match[0]; end += token.length;
    if (token.startsWith("<!--") || token.startsWith("<?")) continue;
    if (token.startsWith("<![CDATA[")) { stack.at(-1)!.text += token.slice(9, -3); continue; }
    if (!token.startsWith("<")) { if (/&(?!(?:[a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);)/.test(token)) throw new Error("Malformed entity."); stack.at(-1)!.text += decodeXml(token); continue; }
    const close = token.match(/^<\/([A-Za-z_][\w:.-]*)\s*>$/);
    if (close) { if (stack.length <= 1 || stack.pop()!.name !== close[1]) throw new Error("Mismatched XML tag."); continue; }
    const open = token.match(/^<([A-Za-z_][\w:.-]*)([\s\S]*?)(\/?)>$/);
    if (!open || ++nodes > 20_000 || stack.length > 32) throw new Error("Unsupported or excessive XML structure.");
    const attrs: Record<string, string> = {}; let rest = open[2];
    while (rest.trim()) {
      const attr = rest.match(/^\s+([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/);
      if (!attr || Object.hasOwn(attrs, attr[1])) throw new Error("Malformed XML attribute.");
      attrs[attr[1]] = decodeXml(attr[2] ?? attr[3]); rest = rest.slice(attr[0].length);
    }
    const node: XmlNode = { name: open[1], attrs, text: "", children: [] };
    stack.at(-1)!.children.push(node); if (!open[3]) stack.push(node);
  }
  if (end !== text.length || stack.length !== 1 || root.children.length !== 1 || root.text.trim()) throw new Error("Incomplete XML document.");
  return root.children[0];
}
const local = (node: XmlNode) => node.name.split(":").at(-1);
const childText = (node: XmlNode, name: string) => {
  const children = node.children.filter(item => local(item) === name);
  if (children.length !== 1 || children[0].children.length) throw new Error(`Missing or ambiguous Atom ${name}.`);
  return children[0].text.trim();
};
export function parseArxivAtom(text: string): ParsedLiterature {
  const feed = parseAtomXml(text);
  const namespaceKey = feed.name.includes(":") ? `xmlns:${feed.name.split(":")[0]}` : "xmlns";
  if (local(feed) !== "feed" || feed.attrs[namespaceKey] !== "http://www.w3.org/2005/Atom") throw new Error("Not an Atom feed.");
  const entries = feed.children.filter(node => local(node) === "entry");
  const totalNodes = feed.children.filter(node => local(node) === "totalResults");
  if (totalNodes.length !== 1 || !/^\d+$/.test(totalNodes[0].text.trim())) throw new Error("Missing valid arXiv totalResults.");
  const totalAvailable = Number(totalNodes[0].text.trim());
  if (!Number.isSafeInteger(totalAvailable) || totalAvailable < entries.length || !entries.length && totalAvailable !== 0) throw new Error("Inconsistent arXiv result count.");
  const hits: LiteratureHit[] = [], invalidHitIndexes: number[] = [];
  entries.forEach((node, index) => {
    try {
      const identity = parseAcquisitionArxivId(childText(node, "id"));
      const title = childText(node, "title"); if (!title) throw new Error("Empty title.");
      const abstract = childText(node, "summary") || null;
      hits.push({ providerRecordId: identity.id, title, abstract, version: identity.version, url: `https://arxiv.org/abs/${identity.id}`,
        accessLevel: abstract ? "abstract" : "metadata", rawRecordLocator: `Atom /feed/entry[${index + 1}]` });
    } catch { invalidHitIndexes.push(index); }
  });
  return { hits, totalAvailable, rawHitCount: entries.length, invalidHitIndexes };
}
/** Exact base identifier for new- or old-style arXiv ids; undefined when the value is not a canonical arXiv id. */
export function canonicalArxivBaseId(value: string): string | undefined {
  try { return parseAcquisitionArxivId(value.trim()).baseId; } catch { return undefined; }
}
export function parseInspireLiterature(text: string): ParsedLiterature {
  const raw = JSON.parse(text);
  if (!raw || typeof raw !== "object" || !raw.hits || !Array.isArray(raw.hits.hits)) throw new Error("Not an INSPIRE literature response.");
  const totalAvailable = typeof raw.hits.total === "number" ? raw.hits.total : raw.hits.total?.value;
  if (!Number.isSafeInteger(totalAvailable) || totalAvailable < raw.hits.hits.length || !raw.hits.hits.length && totalAvailable !== 0) throw new Error("Invalid INSPIRE count.");
  const hits: LiteratureHit[] = [], invalidHitIndexes: number[] = [];
  raw.hits.hits.forEach((item: Record<string, unknown>, index: number) => {
    const metadata = item?.metadata as { control_number?: unknown; titles?: { title?: unknown }[]; abstracts?: { value?: unknown }[] } | undefined;
    const id = String(metadata?.control_number ?? item?.id ?? ""), title = metadata?.titles?.[0]?.title;
    const abstract = metadata?.abstracts?.[0]?.value;
    if (!/^\d+$/.test(id) || typeof title !== "string" || !title.trim() || abstract !== undefined && typeof abstract !== "string") { invalidHitIndexes.push(index); return; }
    const eprint = (metadata as { arxiv_eprints?: Array<{ value?: unknown }> } | undefined)?.arxiv_eprints?.[0]?.value;
    const doi = (metadata as { dois?: Array<{ value?: unknown }> } | undefined)?.dois?.[0]?.value;
    hits.push({ providerRecordId: id, title, abstract: typeof abstract === "string" && abstract.trim() ? abstract : null, version: null,
      url: `https://inspirehep.net/literature/${id}`, accessLevel: abstract ? "abstract" : "metadata", rawRecordLocator: `/hits/hits/${index}`,
      ...(typeof eprint === "string" && canonicalArxivBaseId(eprint) ? { arxivId: canonicalArxivBaseId(eprint)! } : {}), ...(typeof doi === "string" && /^10\.\S+$/.test(doi) ? { doi: doi.toLowerCase() } : {}) });
  });
  return { hits, totalAvailable, rawHitCount: raw.hits.hits.length, invalidHitIndexes };
}
