import type { LosslessContextEncoding, LosslessJsonValue } from "./losslessContextEncoding.js";
import { losslessWireSize } from "./losslessWireReferences.js";

type ObjectValue = { [key: string]: LosslessJsonValue };
const object = (value: LosslessJsonValue): value is ObjectValue => value !== null && typeof value === "object" && !Array.isArray(value);
const bytes = losslessWireSize;
const MAX_TEXT_CHARS = 1_000_000, MAX_STRINGS = 4096, MAX_CANDIDATES = 512;
const MIN_FRAGMENT_CHARS = 24;
// Optional local optimization only, not an input limit or an API call. Dense
// complete research packets can contain more useful literal repeats than the
// original discovery prefix; retain that exact original alternative below.
const EXTENDED_MIN_FRAGMENT_CHARS = 20, EXTENDED_MAX_CANDIDATES = 2048;
const EXTENDED_SEARCH_MIN_BYTES = 256_000;
const MAX_INTERNAL_WORK_CHARS = 128_000_000, MAX_INTERNAL_CANDIDATES = 32_768;

/** Hashes only locate candidates. Every seed and extension is verified against the exact UTF-16 text. */
function seedCandidates(texts: string[], counts: Map<string, number>, width: number): Map<string, number> {
  const found = new Map<string, number>(), seen = new Map<number, { textIndex: number; at: number }>();
  const base = 16_777_619;
  let power = 1, work = 0, visited = 0;
  for (let index = 1; index < width; index++) power = Math.imul(power, base) >>> 0;
  for (let textIndex = 0; textIndex < texts.length; textIndex++) {
    const text = texts[textIndex]; if (text.length < width * 2) continue;
    let rolling = 0, skip = 0;
    for (let index = 0; index < width; index++) rolling = (Math.imul(rolling, base) + text.charCodeAt(index)) >>> 0;
    for (let at = 0; at + width <= text.length; at++) {
      if (at) rolling = (Math.imul((rolling - Math.imul(text.charCodeAt(at - 1), power)) >>> 0, base) + text.charCodeAt(at + width - 1)) >>> 0;
      if (at < skip) continue;
      // Bounds only end optional discovery: all original text stays in the envelope.
      if (++visited > 1_000_000 || work > 64_000_000) return found;
      const prior = seen.get(rolling);
      if (!prior) { if (seen.size < 600_000) seen.set(rolling, { textIndex, at }); continue; }
      const other = texts[prior.textIndex]; work += width;
      if (!other.startsWith(text.slice(at, at + width), prior.at)) continue;
      let left = 0, right = width;
      while (at - left > 0 && prior.at - left > 0 && left + right < 24_000
        && text.charCodeAt(at - left - 1) === other.charCodeAt(prior.at - left - 1)) { left++; work++; }
      while (at + right < text.length && prior.at + right < other.length && left + right < 24_000
        && text.charCodeAt(at + right) === other.charCodeAt(prior.at + right)) { right++; work++; }
      const fragment = text.slice(at - left, at + right);
      if (found.size < 4096 || found.has(fragment)) found.set(fragment,
        (found.get(fragment) ?? counts.get(other) ?? 1) + (counts.get(text) ?? 1));
      skip = at + right;
    }
  }
  return found;
}

/** Discover repeated interior text without interpreting scientific prose, code or JSON. */
function internalCandidates(texts: string[], counts: Map<string, number>, seedWidth: number, minFragmentChars: number, retainBounded: boolean): Map<string, number> | null {
  const candidates = new Map<string, number>(); let work = 0;
  // A discovery limit is not a reason to discard repeats already verified.
  // Keep only useful candidates and run the independently bounded exact-seed
  // search. No source text is selected, truncated, normalized or interpreted.
  const boundedResult = (): Map<string, number> | null => {
    if (!retainBounded) return null; // Preserve the complete prior codec alternative.
    const retained = new Map([...candidates].filter(([, count]) => count > 1));
    for (const [fragment, count] of seedCandidates(texts, counts, seedWidth)) {
      if (retained.has(fragment) || retained.size < MAX_INTERNAL_CANDIDATES)
        retained.set(fragment, Math.max(retained.get(fragment) ?? 0, count));
    }
    return new Map([...retained].filter(([, count]) => count > 1));
  };
  for (const text of texts) {
    const lines = text.split(/(?<=\n)/);
    const fragments = new Set([text, ...text.split(/\n\s*\n/), ...text.split("\n")]);
    for (let start = 0; start < lines.length; start++) for (const span of [2, 4, 8, 16]) {
      const fragment = lines.slice(start, start + span).join("");
      work += fragment.length;
      if (work > MAX_INTERNAL_WORK_CHARS) return boundedResult();
      if (fragment.length >= minFragmentChars && fragment.length <= 24_000) fragments.add(fragment);
    }
    for (const fragment of fragments) if (fragment.length >= minFragmentChars) {
      if (!candidates.has(fragment) && candidates.size >= MAX_INTERNAL_CANDIDATES) return boundedResult();
      candidates.set(fragment, (candidates.get(fragment) ?? 0) + counts.get(text)!);
    }
  }
  const longTexts = texts.filter(text => text.length >= 256);
  for (const text of longTexts) for (const other of longTexts) if (other.length > text.length) {
    work += other.length;
    if (work > MAX_INTERNAL_WORK_CHARS) return boundedResult();
    if (other.includes(text)) { candidates.set(text, Math.max(candidates.get(text) ?? 0, 2)); break; }
  }
  for (const [fragment, count] of seedCandidates(texts, counts, seedWidth)) candidates.set(fragment, Math.max(candidates.get(fragment) ?? 0, count));
  return new Map([...candidates].filter(([, count]) => count > 1));
}

/** Visit only encoded data values; table column names, object keys and wire syntax must remain literal. */
function mapValues(node: LosslessJsonValue, text: (value: string) => LosslessJsonValue): LosslessJsonValue {
  if (typeof node === "string") return text(node);
  if (Array.isArray(node)) return node.map(value => mapValues(value, text));
  if (!object(node)) return node;
  if (node.$lossless === "ref" || node.$lossless === "negative-zero") return node;
  if (["json-string", "json-ascii-string", "json-line-string"].includes(String(node.$lossless))) return { ...node, value: mapValues(node.value, text) };
  if (node.$lossless === "json-number-spelling") return { ...node, value: mapValues(node.value, text), patches: mapValues(node.patches, text) };
  if (node.$lossless === "table") return { ...node, rows: mapValues(node.rows, text) };
  if (node.$lossless === "column-table") return { ...node, cells: (node.cells as ObjectValue[]).map(cell =>
    Object.hasOwn(cell, "values") ? { values: mapValues(cell.values, text) }
      : Object.hasOwn(cell, "constant") ? { constant: mapValues(cell.constant, text) } : cell) };
  if (node.$lossless === "object") return { ...node, entries: (node.entries as LosslessJsonValue[][]).map(([key, value]) => [key, mapValues(value, text)]) };
  const result: ObjectValue = {};
  for (const [key, value] of Object.entries(node)) Object.defineProperty(result, key, {
    value: mapValues(value, text), enumerable: true, writable: true, configurable: true,
  });
  return result;
}

/** Optional bounded text sharing; every fragment remains literal readable text and every character is reconstructed exactly. */
function shareFragments(envelope: LosslessContextEncoding, seedWidth: number,
  minFragmentChars = MIN_FRAGMENT_CHARS, maxCandidates = MAX_CANDIDATES, retainBounded = true): LosslessContextEncoding {
  if (envelope.mode !== "packed" || !envelope.shared) return envelope;
  const counts = new Map<string, number>(); let workChars = 0, exceeded = false;
  const collect = (text: string) => {
    if (text.length >= 48) {
      if (!counts.has(text)) workChars += text.length;
      if (workChars > MAX_TEXT_CHARS || counts.size >= MAX_STRINGS && !counts.has(text)) exceeded = true;
      if (!exceeded) counts.set(text, (counts.get(text) ?? 0) + 1);
    }
    return text;
  };
  mapValues(envelope.data, collect); envelope.shared.forEach(value => mapValues(value, collect));
  // This bounds optional optimization only. The untouched complete envelope remains the fallback, with no partial text selection.
  if (exceeded || counts.size < 2) return envelope;
  const texts = [...counts.keys()], candidates = new Map<string, number>();
  const addAffixes = (sorted: string[], reverse: boolean) => {
    for (let i = 1; i < sorted.length; i++) {
      let length = 0; const left = sorted[i - 1], right = sorted[i];
      while (length < left.length && length < right.length && left[length] === right[length]) length++;
      if (length < minFragmentChars) continue;
      const text = reverse ? right.slice(0, length).split("").reverse().join("") : right.slice(0, length);
      candidates.set(text, (candidates.get(text) ?? 1) + 1);
    }
  };
  addAffixes([...texts].sort(), false);
  // Reverse UTF-16 code units, not normalized Unicode. Re-concatenation preserves even unpaired surrogate code units exactly.
  addAffixes(texts.map(text => text.split("").reverse().join("")).sort(), true);
  // The prior affix-only fallback and bounded partial discovery are both exact.
  // No input value, source character or output byte is removed by either path.
  for (const [text, count] of internalCandidates(texts, counts, seedWidth, minFragmentChars, retainBounded) ?? []) candidates.set(text, count);
  const choices = [...candidates].sort(([a, countA], [b, countB]) => b.length * (countB - 1) - a.length * (countA - 1)
    || (a < b ? -1 : a > b ? 1 : 0)).slice(0, maxCandidates).map(([text]) => text);
  const parts = new Map(texts.map(text => [text, [text] as Array<string | number>]));
  const fragments: string[] = [];
  for (const fragment of choices) {
    let occurrences = 0;
    for (const [text, pieces] of parts) for (const piece of pieces) if (typeof piece === "string")
      occurrences += (piece.split(fragment).length - 1) * counts.get(text)!;
    if (occurrences < 2 || (occurrences - 1) * bytes(fragment) - occurrences * 8 < 0) continue;
    const id = fragments.length; fragments.push(fragment);
    for (const [text, pieces] of parts) parts.set(text, pieces.flatMap(piece => {
      if (typeof piece !== "string" || !piece.includes(fragment)) return [piece];
      const result: Array<string | number> = [];
      piece.split(fragment).forEach((literal, index) => { if (index) result.push(id); if (literal) result.push(literal); });
      return result;
    }));
  }
  if (!fragments.length) return envelope;
  const used = new Set<number>(), offset = envelope.shared.length;
  const encodeText = (text: string): LosslessJsonValue => {
    const pieces = parts.get(text);
    if (!pieces || pieces.every(piece => typeof piece === "string")) return text;
    const alternative = { $lossless: "concat", parts: pieces.map(piece => typeof piece === "number" ? { $lossless: "ref", id: offset + piece } : piece) };
    if (bytes(alternative) >= bytes(text)) return text;
    pieces.forEach(piece => { if (typeof piece === "number") used.add(piece); });
    return alternative;
  };
  const data = mapValues(envelope.data, encodeText), shared = envelope.shared.map(value => mapValues(value, encodeText));
  if (!used.size) return envelope;
  const ids = new Map([...used].sort((a, b) => a - b).map((old, index) => [offset + old, offset + index]));
  const remap = (node: LosslessJsonValue): LosslessJsonValue => {
    if (Array.isArray(node)) return node.map(remap);
    if (!object(node)) return node;
    if (node.$lossless === "ref" && typeof node.id === "number" && node.id >= offset) return { $lossless: "ref", id: ids.get(node.id)! };
    const result: ObjectValue = {};
    for (const [key, value] of Object.entries(node)) Object.defineProperty(result, key, { value: remap(value), enumerable: true, writable: true, configurable: true });
    return result;
  };
  const candidate: LosslessContextEncoding = { ...envelope, data: remap(data), shared: [...shared.map(remap), ...[...used].sort((a, b) => a - b).map(id => fragments[id])] };
  return bytes(candidate) < bytes(envelope) ? candidate : envelope;
}

/** Keep the original discovery alternative: shorter exact seeds can help dense
 * TeX/reference material but a greedy candidate choice must never enlarge it.
 * All bounded alternatives keep every original value and use existing v5 wire.
 */
export function shareLiteralTextFragments(envelope: LosslessContextEncoding, extendedSearch = true, retainBounded = true): LosslessContextEncoding {
  const original = shareFragments(envelope, 48, MIN_FRAGMENT_CHARS, MAX_CANDIDATES, retainBounded);
  const shorter = shareFragments(envelope, MIN_FRAGMENT_CHARS, MIN_FRAGMENT_CHARS, MAX_CANDIDATES, retainBounded);
  let best = bytes(shorter) < bytes(original) ? shorter : original;
  if (extendedSearch && bytes(envelope) >= EXTENDED_SEARCH_MIN_BYTES) {
    for (const seedWidth of [48, EXTENDED_MIN_FRAGMENT_CHARS]) {
      const extended = shareFragments(envelope, seedWidth, EXTENDED_MIN_FRAGMENT_CHARS, EXTENDED_MAX_CANDIDATES, retainBounded);
      if (bytes(extended) < bytes(best)) best = extended;
    }
  }
  return best;
}

/** Greedy first-pass choices can change the second pass. Compare both complete
 * two-pass pipelines, not only their intermediate sizes, so the prior encoder
 * stays an exact fallback for dense and adversarial packets alike. */
export function shareLiteralTextFragmentPasses(envelope: LosslessContextEncoding): LosslessContextEncoding {
  let best = envelope;
  for (const retainBounded of [false, true]) {
    const original = shareLiteralTextFragments(shareLiteralTextFragments(envelope, false, retainBounded), false, retainBounded);
    if (bytes(original) < bytes(best)) best = original;
    if (bytes(envelope) >= EXTENDED_SEARCH_MIN_BYTES) {
      const extended = shareLiteralTextFragments(shareLiteralTextFragments(envelope, true, retainBounded), true, retainBounded);
      if (bytes(extended) < bytes(best)) best = extended;
    }
  }
  return best;
}
