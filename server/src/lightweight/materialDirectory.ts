// Mechanical, reversible directory encoding only. No scientific content selection,
// summaries, reads, writes, new capability or scientific acceptance rules.
import { estimateTokens } from "./modelLimits.js";

export interface DirectoryListingLine { text: string; path?: string; label?: string }
type DirectoryFragment = number | string | { prefix: number | null; literal: string; suffix: number | null };
export interface EncodedDirectory {
  prefixes: string[]; labels: string[]; suffixes: string[];
  labelPrefixes: string[]; labelSuffixes: string[];
  suffixPrefixes?: string[]; suffixSuffixes?: string[];
  rows: ({ raw: string } | { prefix: number | null; leaf: string; label: DirectoryFragment; suffix: DirectoryFragment })[];
}
const parentOf = (relative: string) => relative.slice(0, relative.lastIndexOf("/") + 1);
function dictionary(values: readonly string[], minimum: number): string[] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].filter(([value, count]) => count > 1 && Buffer.byteLength(value) >= minimum).map(([value]) => value);
}

/** Lexical neighbours yield repeated edge candidates. Rank their mechanical byte savings,
 * then share each edge only among still-unassigned strings; no content semantics. */
function sharedEdges(values: readonly string[], end: boolean): { dictionary: string[]; assigned: Map<string, number> } {
  const ordered = [...new Set(values)].sort((a, b) => {
    const left = end ? a.split("").reverse().join("") : a, right = end ? b.split("").reverse().join("") : b;
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const edge = (a: string, b: string) => {
    let count = 0;
    while (count < Math.min(a.length, b.length) && a[end ? a.length - count - 1 : count] === b[end ? b.length - count - 1 : count]) count++;
    return end ? a.slice(a.length - count) : a.slice(0, count);
  };
  const matches = (value: string, candidate: string) => end ? value.endsWith(candidate) : value.startsWith(candidate);
  const score = (candidate: string, count: number) => Buffer.byteLength(candidate) * (count - 1) - 12 * count;
  const candidates = [...new Set(ordered.slice(1).map((value, index) => edge(value, ordered[index])))].filter(value => Buffer.byteLength(value) >= 16)
    .map((value, index) => ({ value, index, score: score(value, ordered.filter(label => matches(label, value)).length) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const dictionary: string[] = [], assigned = new Map<string, number>();
  for (const candidate of candidates) {
    const group = ordered.filter(label => !assigned.has(label) && matches(label, candidate.value));
    if (group.length < 2 || score(candidate.value, group.length) <= 0) continue;
    const index = dictionary.length; dictionary.push(candidate.value);
    for (const label of group) assigned.set(label, index);
  }
  return { dictionary, assigned };
}

/** Exact JSON string literals make dictionary markers, quotes and Unicode unambiguous. */
export function encodeMaterialDirectory(lines: readonly DirectoryListingLine[]): EncodedDirectory {
  const parts = lines.map(line => {
    if (line.path === undefined || line.label === undefined) return null;
    const beginning = `- ${line.path} (${line.label}`;
    if (!line.text.startsWith(beginning) || !line.text.endsWith(")")) return null;
    return { path: line.path, label: line.label, suffix: line.text.slice(beginning.length, -1) };
  });
  const complete = parts.filter((part): part is NonNullable<typeof part> => part !== null);
  // A short shared parent must pay for its own definition and every reference;
  // label savings must not subsidise a longer path spelling (e.g. three working/ paths).
  const prefixes = dictionary(complete.map(part => parentOf(part.path)), 8).filter(prefix => {
    const count = complete.filter(part => parentOf(part.path) === prefix).length;
    return Buffer.byteLength(prefix) * (count - 1) > 12 * count + 20;
  }), labels = dictionary(complete.map(part => part.label), 16),
    suffixes = dictionary(complete.map(part => part.suffix), 12);
  const indices = (values: string[]) => new Map(values.map((value, index) => [value, index]));
  const paths = indices(prefixes), names = indices(labels), ends = indices(suffixes);
  const uniqueLabels = [...new Set(complete.map(part => part.label).filter(label => !names.has(label)))];
  const initialEdges = sharedEdges(uniqueLabels, false), labelPrefixes = initialEdges.dictionary;
  const remainders = new Map(uniqueLabels.map(label => { const index = initialEdges.assigned.get(label); return [label, index === undefined ? label : label.slice(labelPrefixes[index].length)]; }));
  const lastEdges = sharedEdges([...remainders.values()], true), labelSuffixes = lastEdges.dictionary;
  // Provenance suffixes often differ only by a saved-body hash or range. Share
  // exact string edges just like labels; every identity/status remains reversible.
  const uniqueSuffixes = [...new Set(complete.map(part => part.suffix).filter(suffix => !ends.has(suffix)))];
  const suffixInitial = sharedEdges(uniqueSuffixes, false), suffixPrefixes = suffixInitial.dictionary;
  const suffixRemainders = new Map(uniqueSuffixes.map(suffix => { const index = suffixInitial.assigned.get(suffix);
    return [suffix, index === undefined ? suffix : suffix.slice(suffixPrefixes[index].length)]; }));
  const suffixLast = sharedEdges([...suffixRemainders.values()], true), suffixSuffixes = suffixLast.dictionary;
  return { prefixes, labels, suffixes, labelPrefixes, labelSuffixes, suffixPrefixes, suffixSuffixes, rows: parts.map((part, index) => {
    if (!part) return { raw: lines[index].text };
    const prefix = paths.get(parentOf(part.path));
    const prefixIndex = initialEdges.assigned.get(part.label), remainder = remainders.get(part.label), suffixIndex = remainder === undefined ? undefined : lastEdges.assigned.get(remainder);
    const label = names.get(part.label) ?? (prefixIndex === undefined && suffixIndex === undefined ? part.label : {
      prefix: prefixIndex ?? null, literal: suffixIndex === undefined ? remainder! : remainder!.slice(0, remainder!.length - labelSuffixes[suffixIndex].length), suffix: suffixIndex ?? null });
    const suffixPrefix = suffixInitial.assigned.get(part.suffix), suffixRemainder = suffixRemainders.get(part.suffix),
      suffixEnd = suffixRemainder === undefined ? undefined : suffixLast.assigned.get(suffixRemainder);
    const suffix = ends.get(part.suffix) ?? (suffixPrefix === undefined && suffixEnd === undefined ? part.suffix : {
      prefix: suffixPrefix ?? null,
      literal: suffixEnd === undefined ? suffixRemainder! : suffixRemainder!.slice(0, suffixRemainder!.length - suffixSuffixes[suffixEnd].length),
      suffix: suffixEnd ?? null });
    return { prefix: prefix ?? null, leaf: prefix === undefined ? part.path : part.path.slice(prefixes[prefix].length), label, suffix };
  }) };
}

/** Used to prove the view is a bijection, not to open a file or infer scientific provenance. */
export function decodeMaterialDirectory(directory: EncodedDirectory): string[] {
  const fragment = (value: DirectoryFragment, whole: string[], prefixes: string[], suffixes: string[]) => typeof value === "number" ? whole[value]
    : typeof value === "string" ? value : `${value.prefix === null ? "" : prefixes[value.prefix]}${value.literal}${value.suffix === null ? "" : suffixes[value.suffix]}`;
  return directory.rows.map(row => "raw" in row ? row.raw : `- ${row.prefix === null ? "" : directory.prefixes[row.prefix]}${row.leaf} (`
    + `${fragment(row.label, directory.labels, directory.labelPrefixes, directory.labelSuffixes)}`
    + `${fragment(row.suffix, directory.suffixes, directory.suffixPrefixes ?? [], directory.suffixSuffixes ?? [])})`);
}

/** Only choose the encoded view after charging every dictionary and disclosure in bytes and estimate. */
export function renderMaterialDirectory(lines: readonly DirectoryListingLine[], options: { compactShort?: boolean } = {}): string {
  const original = lines.map(line => line.text).join("\n");
  // Small directories retain the established literal-line affordance. This is
  // presentation only, not a file/tool/scientific quota or input-capacity change.
  if (lines.length < 64 && !options.compactShort) return original;
  const directory = encodeMaterialDirectory(lines);
  if (decodeMaterialDirectory(directory).some((line, index) => line !== lines[index].text)) throw new Error("Mechanical directory round-trip changed a listing.");
  const fragment = (value: DirectoryFragment, whole: string, prefix: string, suffix: string) => typeof value === "number" ? `${whole}${value}`
    : typeof value === "string" ? JSON.stringify(value)
      : `${value.prefix === null ? "" : `${prefix}${value.prefix} + `}${JSON.stringify(value.literal)}${value.suffix === null ? "" : ` + ${suffix}${value.suffix}`}`;
  const text = [
    `Compact mechanical directory: all ${lines.length} entries remain in their original order. This directory supplies no file bodies and does not establish reading or scientific support.`,
    "Each row shows the complete task-relative read_file path as one exact JSON string literal: no path-prefix concatenation is required. A label is L or LP + literal + LS; a provenance suffix is D or DP + literal + DS. Concatenate exact strings only. No rows or distinct paths are merged.",
    ...directory.labels.map((value, index) => `L${index} = ${JSON.stringify(value)}`),
    ...directory.labelPrefixes.map((value, index) => `LP${index} = ${JSON.stringify(value)}`),
    ...directory.labelSuffixes.map((value, index) => `LS${index} = ${JSON.stringify(value)}`),
    ...directory.suffixes.map((value, index) => `D${index} = ${JSON.stringify(value)}`),
    ...(directory.suffixPrefixes ?? []).map((value, index) => `DP${index} = ${JSON.stringify(value)}`),
    ...(directory.suffixSuffixes ?? []).map((value, index) => `DS${index} = ${JSON.stringify(value)}`),
    "Directory rows: path | label | suffix (literal strings, or dictionary references above)",
    ...directory.rows.map(row => "raw" in row ? row.raw : `- ${JSON.stringify(`${row.prefix === null ? "" : directory.prefixes[row.prefix]}${row.leaf}`)} | `
      + `${fragment(row.label, "L", "LP", "LS")} | ${fragment(row.suffix, "D", "DP", "DS")}`),
  ].join("\n");
  return Buffer.byteLength(text) < Buffer.byteLength(original) && estimateTokens(text) < estimateTokens(original) ? text : original;
}
