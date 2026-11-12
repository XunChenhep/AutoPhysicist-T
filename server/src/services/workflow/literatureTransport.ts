// Pure helpers for the single representation of the literature set in the manuscript-facing
// prompts (Manuscript Draft, Manuscript Review, Evidence Inventory).
//
// Every function here is a mechanical projection: entries are kept or dropped by exact key
// or byte equality against a set the engine already holds, and nothing is summarized,
// ranked, or rewritten. Scientific selection of references stays with the API.

export interface BibtexDedupeResult {
  /** The database with every repeated key reduced to its first occurrence, entries in original order. */
  text: string;
  /** Number of keyed entries in the input. */
  entryCount: number;
  /** Number of distinct keys (= keyed entries in the output). */
  uniqueKeyCount: number;
  /** Keys that occurred more than once (each listed once, in first-occurrence order). */
  duplicateKeys: string[];
}

interface BibtexBlock {
  key?: string;
  text: string;
}

/**
 * Split a BibTeX database into top-level blocks. A block starts at `@type{` (or `@type(`)
 * at the beginning of a line and runs to its matching closing brace; text between blocks
 * (comments, blank lines) is attached to the following block so nothing is lost. Entry keys
 * are read from the first field position (`@type{key,`); `@comment`, `@preamble`, and
 * `@string` blocks carry no citation key and are never deduplicated.
 */
function splitBibtexBlocks(bibtex: string): BibtexBlock[] {
  const blocks: BibtexBlock[] = [];
  const starts = Array.from(bibtex.matchAll(/^[ \t]*@([A-Za-z]+)\s*([{(])/gm));
  if (!starts.length) {
    return bibtex.trim() ? [{ text: bibtex }] : [];
  }
  let cursor = 0;
  for (const [index, start] of starts.entries()) {
    const startIndex = start.index ?? 0;
    if (startIndex < cursor) {
      continue;
    }
    const open = start[2] === "(" ? "(" : "{";
    const close = open === "(" ? ")" : "}";
    let depth = 0;
    let end = -1;
    for (let position = startIndex + start[0].length - 1; position < bibtex.length; position += 1) {
      const character = bibtex[position];
      if (character === open) {
        depth += 1;
      } else if (character === close) {
        depth -= 1;
        if (depth === 0) {
          end = position + 1;
          break;
        }
      }
    }
    const nextStart = starts[index + 1]?.index;
    if (end < 0 || (nextStart !== undefined && end > nextStart)) {
      // Unbalanced entry: run to the next entry start (or the end) so bytes are never dropped.
      end = nextStart ?? bibtex.length;
    }
    const text = bibtex.slice(cursor, end);
    const entryType = start[1].toLowerCase();
    const keyMatch =
      entryType === "comment" || entryType === "preamble" || entryType === "string"
        ? null
        : /^[ \t]*@[A-Za-z]+\s*[{(]\s*([^,\s]+)\s*,/m.exec(bibtex.slice(startIndex, end));
    blocks.push({ key: keyMatch?.[1], text });
    cursor = end;
  }
  if (cursor < bibtex.length && bibtex.slice(cursor).trim()) {
    blocks.push({ text: bibtex.slice(cursor) });
  }
  return blocks;
}

/**
 * Reduce a merged BibTeX database to one entry per key (the first occurrence, exactly as
 * written; bibtex itself would report every later one as a repeated entry and use the
 * first). Keys match exactly; blocks without a key pass through. The result is the exact
 * citable key set the compiled database offers.
 */
export function dedupeBibtexEntriesByKey(bibtex: string): BibtexDedupeResult {
  const blocks = splitBibtexBlocks(bibtex);
  const seen = new Set<string>();
  const duplicateKeys: string[] = [];
  const kept: string[] = [];
  let entryCount = 0;
  for (const block of blocks) {
    if (!block.key) {
      kept.push(block.text);
      continue;
    }
    entryCount += 1;
    if (seen.has(block.key)) {
      if (!duplicateKeys.includes(block.key)) {
        duplicateKeys.push(block.key);
      }
      continue;
    }
    seen.add(block.key);
    kept.push(block.text);
  }
  return {
    text: kept.join("").replace(/\n{3,}/g, "\n\n").trim(),
    entryCount,
    uniqueKeyCount: seen.size,
    duplicateKeys,
  };
}

export interface LiteratureReferenceRecordLike {
  bibtexKey?: string;
  note?: string;
}

export interface LiteratureReferenceRecordsTransport {
  /** True when every record is represented elsewhere in the same call and the segment can be dropped. */
  omitted: boolean;
  recordCount: number;
  /** Records whose key is not in the compiled database (segment must stay). */
  keysNotInBibliography: string[];
  /** Records whose note is carried by none of the accepted forms (segment must stay). */
  keysWithUnrepresentedNote: string[];
}

/**
 * Decide, mechanically, whether the "literature reference records" list duplicates what the
 * same call already carries: every record's key must be an entry of the compiled database
 * and its note must be empty, an engine key note (starts with `engineNotePrefix`), or byte-
 * identical to a note carried by the citation-plan projection. Any record outside those
 * forms keeps the complete segment; nothing is dropped per record.
 */
export function resolveLiteratureReferenceRecordsTransport(options: {
  references: ReadonlyArray<LiteratureReferenceRecordLike>;
  bibliographyKeys: ReadonlySet<string> | ReadonlyArray<string>;
  citationPlanNotes: ReadonlySet<string> | ReadonlyArray<string>;
  engineNotePrefix: string;
}): LiteratureReferenceRecordsTransport {
  const keys = options.bibliographyKeys instanceof Set
    ? options.bibliographyKeys
    : new Set(options.bibliographyKeys as ReadonlyArray<string>);
  const planNotes = options.citationPlanNotes instanceof Set
    ? options.citationPlanNotes
    : new Set(options.citationPlanNotes as ReadonlyArray<string>);
  const keysNotInBibliography: string[] = [];
  const keysWithUnrepresentedNote: string[] = [];
  for (const reference of options.references) {
    const key = (reference.bibtexKey ?? "").trim();
    if (!key || !keys.has(key)) {
      keysNotInBibliography.push(key || "[no key]");
      continue;
    }
    const note = reference.note ?? "";
    const noteRepresented =
      !note.trim() ||
      (options.engineNotePrefix.length > 0 && note.startsWith(options.engineNotePrefix)) ||
      planNotes.has(note);
    if (!noteRepresented) {
      keysWithUnrepresentedNote.push(key);
    }
  }
  return {
    omitted:
      options.references.length > 0 &&
      keysNotInBibliography.length === 0 &&
      keysWithUnrepresentedNote.length === 0,
    recordCount: options.references.length,
    keysNotInBibliography,
    keysWithUnrepresentedNote,
  };
}

/** `\bibitem{key}` / `\bibitem[label]{key}` keys of a compiled .bbl, in order, unique. */
export function collectBblCitationKeys(bbl: string): string[] {
  const keys: string[] = [];
  for (const match of bbl.matchAll(/\\bibitem\s*(?:\[[^\]]*\]\s*)?\{([^}]+)\}/g)) {
    const key = (match[1] ?? "").trim();
    if (key && !keys.includes(key)) {
      keys.push(key);
    }
  }
  return keys;
}
