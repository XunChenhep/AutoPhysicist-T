// Pure LaTeX / citation-syntax helpers shared across the workflow engine.
//
// P0 refactor batch 4: mechanical moves out of orchestrator.ts. Zero `this`
// dependence, zero engine-state dependence; bodies are byte-identical to the
// originals so behavior (and every test anchored on it) is unchanged, except
// where a later fix is noted on the function itself.

// Single-pass text-mode escape: every reserved character maps to its escape at once, so
// no replacement ever re-enters a later substitution. The former chained form turned a
// backslash into \textbackslash{} and then escaped those braces again, printing a visible
// "\{}" after every backslash; a backslash now escapes to \textbackslash{} exactly.
const PLAIN_LATEX_TEXT_ESCAPES: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "&": "\\&",
  "%": "\\%",
  "$": "\\$",
  "#": "\\#",
  "_": "\\_",
  "{": "\\{",
  "}": "\\}",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
};

export function plainEscapeLatexText(value: string): string {
  return String(value ?? "").replace(/[\\&%$#_{}~^]/g, (ch) => PLAIN_LATEX_TEXT_ESCAPES[ch] ?? ch);
}

export function extractLatexCitationArgumentGroups(latex: string): string[] {
  // Keep this list explicit. REVTeX commands such as \citenamefont also begin with
  // "cite", but their arguments are author names rather than bibliography keys.
  const citationCommandPattern =
    /\\(?:cite|citep|citet|citealp|citealt|citeauthor|citeyearpar|citeyear|citeposs|parencite|textcite|autocite|footcite|smartcite|supercite|onlinecite|nocite)\*?\s*(?:\[[^\]]*\])?\s*(?:\[[^\]]*\])?\{([^}]+)\}/gi;
  return Array.from(latex.matchAll(citationCommandPattern), (match) => match[1] ?? "");
}

export function extractCitationKeys(latex: string): string[] {
  const keys = new Set<string>();
  for (const raw of extractLatexCitationArgumentGroups(latex)) {
    raw
      .split(",")
      .map((item) => item.trim())
      .filter((item) => Boolean(item) && !/[%\\\s]/.test(item))
      .forEach((key) => keys.add(key));
  }
  return [...keys];
}

export function normalizeCitationKeyForCoverage(key: string): string {
  const normalized = key.trim().toLowerCase();
  if (normalized.startsWith("arxiv_")) {
    return normalized.replace(/v\d+$/i, "");
  }
  return normalized;
}

export function extractBibciteKeysFromAux(auxContent: string): Set<string> {
  const keys = new Set<string>();
  for (const match of auxContent.matchAll(/\\bibcite\{([^}]+)\}/g)) {
    const key = match[1]?.trim();
    if (key) {
      keys.add(key);
    }
  }
  return keys;
}

export function extractLatexSectionTitles(latex: string): string[] {
  return [...latex.matchAll(/\\section\{([^}]+)\}/g)]
    .map((match) => match[1]?.replace(/\s+/g, " ").trim())
    .filter((title): title is string => Boolean(title));
}

// Strip a leading LaTeX citation-macro name that got glued onto a texkey when the
// bare-INSPIRE-key scanner matched text like "citeChen:2025fpd" (from a "\citeChen:..."
// residue or a markdown artefact). The (?=[A-Z]) guard means we only strip when a real
// capitalised texkey follows, so genuine keys are left untouched.
export function stripLeadingCitationMacro(key: string): string {
  return key.replace(
    /^(?:cite|citep|citet|citealp|citealt|citeauthor|citeyear|citeyearpar|citenum|parencite|textcite|autocite|footcite|fullcite)(?=[A-Z])/,
    "",
  );
}

// A source-archive bib entry with no real title field falls back to the citation key
// itself (e.g. @misc{u7eBSf3...} or \bibitem{hash} with no metadata), yielding a "title"
// that is merely the key restyled. Reject those placeholders so they do not pollute the
// citation-key index or source bibliography. Compares alphanumerics only, so a genuine
// multi-word title is never mistaken for its key.
export function isPlaceholderBibliographyTitle(title: string, key: string): boolean {
  const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const normalizedTitle = norm(title);
  return !normalizedTitle || normalizedTitle === norm(key);
}

