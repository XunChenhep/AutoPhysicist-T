import { parseAcquisitionArxivId } from "./acquisitionMetadata.js";

const guidance = "Provide one valid arXiv reference, for example arXiv:gr-qc/9504004v2 or https://arxiv.org/abs/2512.01836v1. No source was changed.";
const unframe = (value: string) => value.replace(/^[([<"'`]+/, "").replace(/[)\]>,.;"'`]+$/, "");

/** Identify an explicit source selection; acquisition remains the authority for ID/URL validation. */
export function workspaceSourceReference(content: string): string | null {
  const candidates: string[] = [];
  // Mask complete URLs before looking for markers, so a valid-looking substring in an
  // untrusted host, path or query can never become a different accepted source URL.
  const remaining = content.replace(/(?:arxiv\s*:\s*)?https?:\/\/[^\s<>"`]+|(?:^|[\s([<])(?:export\.)?arxiv\.org\/[^\s<>"`]+/gi, token => {
    const url = unframe(token.trim()).replace(/^arxiv\s*:\s*/i, "");
    if (/arxiv\.org/i.test(url)) candidates.push(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return " ";
  });
  for (const match of remaining.matchAll(/(?:^|[^a-z0-9_])arxiv\s*:\s*([^\s<>"`]*)/gi)) candidates.push(unframe(match[1]));
  if (!candidates.length) {
    const bare = unframe(content.trim());
    if (!/^(?:\d{4}\.\S*|[a-z][a-z.-]*\/\d\S*)$/i.test(bare)) return null;
    candidates.push(bare);
  }
  let ids: string[];
  try { ids = candidates.map(value => parseAcquisitionArxivId(value).id); }
  catch { throw new Error(guidance); }
  if (new Set(ids).size !== 1) throw new Error(`Choose a single arXiv source per task. ${guidance}`);
  return ids[0];
}
