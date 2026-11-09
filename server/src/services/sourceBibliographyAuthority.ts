export interface SourceBibliographyTextInput {
  sourceLabel: string;
  text: string;
}

export interface SourceBibliographyEntryAuthority {
  key: string;
  rawKey: string;
  entry: string;
  origin: "raw_bibtex" | "generated_bibitem_fallback";
  sourceLabels: string[];
}

export interface SourceBibliographyFallbackEntry {
  key: string;
  entry: string;
  sourceLabel: string;
}

type NormalizeBibliographyKey = (value: string) => string;

function canonicalEntryForConflictComparison(entry: string): string {
  return entry.replace(/\r\n?/g, "\n").trim();
}

export function extractSourceBibtexEntryKey(entry: string): string | null {
  const match = entry.match(/^\s*@[A-Za-z]+\s*[{(]\s*([^,\s]+)\s*,/);
  return match?.[1]?.trim() || null;
}

function rewriteSourceBibtexEntryKey(entry: string, desiredKey: string): string {
  return entry.replace(
    /^(\s*@[A-Za-z]+\s*[{(]\s*)([^,\s]+)(\s*,)/,
    (_match, prefix: string, _originalKey: string, suffix: string) => `${prefix}${desiredKey}${suffix}`,
  );
}

/**
 * Extract complete BibTeX entries without parsing or rewriting their fields.
 * In particular, entry type, field inventory, brace structure, and LaTeX title
 * markup remain byte-for-byte identical after surrounding whitespace is trimmed.
 */
export function extractSourceBibtexEntriesFromText(text: string): string[] {
  const entries: string[] = [];
  let searchIndex = 0;

  while (searchIndex < text.length) {
    const atIndex = text.indexOf("@", searchIndex);
    if (atIndex < 0) break;

    const headerMatch = text.slice(atIndex).match(/^@([A-Za-z]+)\s*[{(]/);
    if (!headerMatch?.[1]) {
      searchIndex = atIndex + 1;
      continue;
    }

    const type = headerMatch[1].toLowerCase();
    const openIndex = atIndex + headerMatch[0].length - 1;
    const openChar = text[openIndex] ?? "{";
    const closeChar = openChar === "(" ? ")" : "}";
    let depth = 0;
    let index = openIndex;
    let closed = false;
    while (index < text.length) {
      const char = text[index] ?? "";
      if (char === openChar) {
        depth += 1;
      } else if (char === closeChar) {
        depth -= 1;
        if (depth === 0) {
          index += 1;
          closed = true;
          break;
        }
      }
      index += 1;
    }

    if (closed && !["comment", "preamble", "string"].includes(type)) {
      const entry = text.slice(atIndex, index).trim();
      if (entry) entries.push(entry);
    }
    searchIndex = closed ? Math.max(index, atIndex + 1) : atIndex + 1;
  }

  return entries;
}

/**
 * Establish one deterministic raw BibTeX authority per normalized key.
 * Identical repeated entries are deduplicated in first-seen order. A key that
 * resolves to different raw entries is ambiguous scientific metadata and fails
 * closed instead of silently mixing fields from multiple documents.
 */
export function resolveSourceBibtexAuthority(
  inputs: readonly SourceBibliographyTextInput[],
  normalizeKey: NormalizeBibliographyKey,
): SourceBibliographyEntryAuthority[] {
  const resolved: SourceBibliographyEntryAuthority[] = [];
  const byKey = new Map<string, SourceBibliographyEntryAuthority>();

  for (const input of inputs) {
    for (const rawEntry of extractSourceBibtexEntriesFromText(input.text)) {
      const rawKey = extractSourceBibtexEntryKey(rawEntry);
      if (!rawKey) continue;
      const key = normalizeKey(rawKey);
      if (!key) {
        throw new Error(
          `Source BibTeX entry from ${input.sourceLabel} has an unusable citation key ${JSON.stringify(rawKey)}.`,
        );
      }
      const entry = rawKey === key ? rawEntry : rewriteSourceBibtexEntryKey(rawEntry, key);
      const existing = byKey.get(key);
      if (existing) {
        if (
          canonicalEntryForConflictComparison(existing.entry) !==
          canonicalEntryForConflictComparison(entry)
        ) {
          throw new Error(
            `Conflicting source BibTeX entries share citation key ${JSON.stringify(key)} in ` +
            `${[...existing.sourceLabels, input.sourceLabel].join(" and ")}.`,
          );
        }
        if (!existing.sourceLabels.includes(input.sourceLabel)) {
          existing.sourceLabels.push(input.sourceLabel);
        }
        continue;
      }

      const authority: SourceBibliographyEntryAuthority = {
        key,
        rawKey,
        entry,
        origin: "raw_bibtex",
        sourceLabels: [input.sourceLabel],
      };
      byKey.set(key, authority);
      resolved.push(authority);
    }
  }

  return resolved;
}

/**
 * Preserve the historical thebibliography fallback only for keys that have no
 * raw BibTeX authority. Conflicting generated fallbacks also fail closed.
 */
export function mergeSourceBibliographyFallbackEntries(
  rawAuthority: readonly SourceBibliographyEntryAuthority[],
  fallbacks: readonly SourceBibliographyFallbackEntry[],
  normalizeKey: NormalizeBibliographyKey,
): SourceBibliographyEntryAuthority[] {
  const merged = rawAuthority.map((entry) => ({
    ...entry,
    sourceLabels: [...entry.sourceLabels],
  }));
  const byKey = new Map(merged.map((entry) => [entry.key, entry]));

  for (const fallback of fallbacks) {
    const key = normalizeKey(fallback.key);
    if (!key) {
      throw new Error(
        `Generated source-bibliography fallback from ${fallback.sourceLabel} has an unusable citation key.`,
      );
    }
    const existing = byKey.get(key);
    if (existing?.origin === "raw_bibtex") {
      continue;
    }

    const fallbackRawKey = extractSourceBibtexEntryKey(fallback.entry) ?? fallback.key;
    const entry = fallbackRawKey === key
      ? fallback.entry.trim()
      : rewriteSourceBibtexEntryKey(fallback.entry.trim(), key);
    if (existing) {
      if (
        canonicalEntryForConflictComparison(existing.entry) !==
        canonicalEntryForConflictComparison(entry)
      ) {
        throw new Error(
          `Conflicting generated source-bibliography fallbacks share citation key ${JSON.stringify(key)} in ` +
          `${[...existing.sourceLabels, fallback.sourceLabel].join(" and ")}.`,
        );
      }
      if (!existing.sourceLabels.includes(fallback.sourceLabel)) {
        existing.sourceLabels.push(fallback.sourceLabel);
      }
      continue;
    }

    const authority: SourceBibliographyEntryAuthority = {
      key,
      rawKey: fallbackRawKey,
      entry,
      origin: "generated_bibitem_fallback",
      sourceLabels: [fallback.sourceLabel],
    };
    byKey.set(key, authority);
    merged.push(authority);
  }

  return merged;
}
