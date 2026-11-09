// Flow 1.5.0 (M287 part B, F4; owner-approved scope 2026-10-29): the source files the tools saved under sources/, listed by path,
// grouped by directory in the list of materials not provided complete (request.ts sourceGroupedDirectory decides which files; never
// one a tool request of the stage named). Presentation of registry facts only: a directory of several files has one line giving the
// label of each file retrieved into it and which of its files are text extracted from which file, then one line per file with its full
// path, its type and its size, so every path not provided complete stays in the request literally (taskFixture.ts, charter 5: each
// file's identity and location); a file alone in its directory keeps one line with its label, a search address given as its decoded
// query (searchAddressText). The line each file has without the grouping goes, verbatim, into the note of its inventory entry
// (request.ts). Nothing is read, selected by content or summarised.

/** A source file of the grouping: registry facts and what its ungrouped line says after the label. */
export interface GroupedSourceFile {
  path: string;
  /** sources/<directory>/, with the trailing slash. */
  directory: string;
  /** Its label as the ungrouped line gives it (a file alone in its directory that is extracted text keeps it). */
  label: string;
  /** The ungrouped line's facts after the label and the level: the type and the size ("text file, 1,234 bytes"). */
  facts: string;
  /** A retrieved file: its label with a search address given as its decoded query; null for extracted text. */
  retrievedLabel: string | null;
  /** Extracted text: the file it was extracted from (the registry's extraction.from); null for a retrieved file. */
  extractedFrom: string | null;
}

/**
 * The lines of the grouping, directories in the order their first file is listed, files in listing order. A directory's line names
 * each retrieved file by its name in the directory with its label, then, for each original, how many files of text were extracted
 * from it (named by its name in the directory when it lies there, else by its path); its files follow, indented, with their full
 * paths. A file alone in its directory has one line: path, label (retrievedLabel, or the label of extracted text) and facts.
 */
export function sourceGroupLines(files: readonly GroupedSourceFile[]): string[] {
  const groups = new Map<string, GroupedSourceFile[]>();
  for (const file of files) groups.set(file.directory, [...groups.get(file.directory) ?? [], file]);
  const lines: string[] = [];
  for (const [directory, members] of groups) {
    if (members.length === 1) {
      const [file] = members;
      lines.push(`- ${file.path} (${file.retrievedLabel ?? file.label}; ${file.facts})`);
      continue;
    }
    const name = (relative: string) => (relative.startsWith(directory) ? relative.slice(directory.length) : relative);
    const extracted = new Map<string, number>();
    for (const file of members) if (file.extractedFrom !== null) extracted.set(file.extractedFrom, (extracted.get(file.extractedFrom) ?? 0) + 1);
    const parts = [
      ...members.filter(file => file.retrievedLabel !== null).map(file => `${name(file.path)}: ${file.retrievedLabel}`),
      ...[...extracted].map(([from, count]) => `${count === 1 ? "1 file" : `${count} files`} of text extracted from ${name(from)}`),
    ];
    lines.push(`- ${directory} (${parts.join("; ")})`, ...members.map(file => `  - ${file.path} (${file.facts})`));
  }
  return lines;
}

/**
 * The search addresses the source tools build (tools/sources.ts inspireSearchUrl, arxivSearchUrl, arxivIdListUrl), read back as the
 * query they send: INSPIRE's literature search (q, page, size; the fields parameter, the record fields asked for, is left out),
 * arXiv's query (search_query, start, max_results) and arXiv's identifier lookup (id_list with max_results equal to the number of
 * identifiers). The query is given as a JSON string (quotes in it escaped). Any other address, or one with another parameter, a
 * repeated or missing one, or a count that is not a plain whole number, is null: it is given as it is. Mechanical; no network.
 */
export function searchAddressText(url: string): string | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port || parsed.hash) return null;
  const keys = [...parsed.searchParams.keys()];
  const exactly = (...names: string[]) => keys.length === names.length && names.every(name => keys.filter(key => key === name).length === 1);
  const value = (name: string) => parsed.searchParams.get(name) ?? "";
  const whole = (text: string) => (/^(?:0|[1-9]\d{0,8})$/.test(text) ? Number(text) : null);
  if (parsed.hostname === "inspirehep.net" && parsed.pathname === "/api/literature" && exactly("q", "page", "size", "fields")) {
    const page = whole(value("page")), size = whole(value("size"));
    if (!value("q") || !page || !size) return null;
    return `inspirehep.net query ${JSON.stringify(value("q"))}, page ${page}, ${size} per page`;
  }
  if (parsed.hostname !== "export.arxiv.org" || parsed.pathname !== "/api/query") return null;
  if (exactly("search_query", "start", "max_results")) {
    const start = whole(value("start")), size = whole(value("max_results"));
    if (!value("search_query") || start === null || !size) return null;
    return `export.arxiv.org query ${JSON.stringify(value("search_query"))}, ${start % size === 0 ? `page ${start / size + 1}` : `from record ${start + 1}`}, ${size} per page`;
  }
  if (exactly("id_list", "max_results")) {
    const ids = value("id_list").split(",");
    if (!value("id_list") || ids.some(id => !id) || whole(value("max_results")) !== ids.length) return null;
    return `export.arxiv.org identifier lookup ${JSON.stringify(value("id_list"))}`;
  }
  return null;
}
