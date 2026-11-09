// Presentation-only helpers: accepted scientific JSON remains the authority. These
// functions neither choose references nor rewrite, truncate, or infer scientific text.

export const LITERATURE_SYNTHESIS_SECTION_KEYS = [
  "sourcePosition",
  "closestWorkAndEvidence",
  "searchAxisAssessment",
  "downstreamEvidenceRequirements",
] as const;

export interface LiteraturePresentationPrimitives {
  renderScalar: (value: unknown, depth: number) => string;
  renderFieldLabel: (key: string) => string;
}

const CANDIDATE_NUMBER_ARRAY_KEY = /^(?:candidateRefs|candidateNumbers|carryForwardCandidateNumbers|reviewedCandidateNumbers|unreviewedCandidateNumbers)$/;

// Literature fields are data, not executable TeX. This deliberately conservative
// vocabulary permits common inline mathematical notation; unsupported macros remain
// visible literal text, without paying for an API serialization repair. In particular
// no document commands, file access, macro definitions, or dynamic control names are
// accepted here. Source-authority display equations use their separate strict renderer.
const LITERATURE_INLINE_MATH_COMMANDS = new Set((
  "alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi omicron pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega "
  + "Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega "
  + "frac dfrac tfrac sqrt partial nabla infty prime "
  + "mathrm mathbf mathit mathsf mathtt mathcal mathbb mathscr boldsymbol bm text textrm textbf textit operatorname "
  + "left right middle big Big bigg Bigg bigl bigr Bigl Bigr biggl biggr Biggl Biggr "
  + "hat widehat tilde widetilde bar overline underline vec dot ddot "
  + "sin cos tan cot sec csc sinh cosh tanh exp log ln lim min max sup inf det gcd Pr "
  + "int iint iiint oint sum prod coprod "
  + "le leq ge geq neq ne approx sim simeq equiv propto ll gg lesssim gtrsim "
  + "times cdot pm mp div ast star circ bullet "
  + "in notin subset supset subseteq supseteq cup cap emptyset forall exists "
  + "to rightarrow leftarrow Rightarrow Leftarrow leftrightarrow Leftrightarrow mapsto "
  + "langle rangle lvert rvert lVert rVert vert Vert lceil rceil lfloor rfloor "
  + "ldots cdots vdots ddots quad qquad thinspace negthinspace displaystyle textstyle scriptstyle scriptscriptstyle"
).split(/\s+/));

/** Share the existing inert mathematical vocabulary with generic JSON renderers. */
export function isKnownLiteratureInlineMathCommand(command: string): boolean {
  return LITERATURE_INLINE_MATH_COMMANDS.has(command);
}

function renderLiteratureLiteralControlText(value: string): string {
  // Brace-free escapes keep the entire literal span recognizable to the existing
  // prose-math validator. Unknown commands are data/code, not failed mathematics.
  const escapes: Record<string, string> = {
    "\\": "\\textbackslash ", "{": "\\char123 ", "}": "\\char125 ",
    "&": "\\&", "%": "\\%", "$": "\\$", "#": "\\#", "_": "\\_",
    "~": "\\char126 ", "^": "\\char94 ",
  };
  return `\\texttt{${value.replace(/[\\&%$#_{}~^]/g, (character) => escapes[character]!)}}`;
}

// Preserve explicit mathematics before the older prose renderer can guess at its
// component tokens. In particular, that renderer protects \(...\) but not $...$.
// This scanner does not invent delimiters or reinterpret undelimited metadata.
function renderLiteratureExplicitMathSpans(
  value: string,
  renderScalar: LiteraturePresentationPrimitives["renderScalar"],
  depth: number,
): string | undefined {
  const escapedAt = (index: number): boolean => {
    let backslashes = 0;
    for (let before = index - 1; before >= 0 && value[before] === "\\"; before -= 1) backslashes += 1;
    return backslashes % 2 === 1;
  };
  const openers = /\$\$|\$|\\\(|\\\[/g;
  const parts: string[] = [];
  let cursor = 0;
  let hasSpan = false;
  for (let match = openers.exec(value); match; match = openers.exec(value)) {
    if (escapedAt(match.index)) continue;
    const opening = match[0];
    const closing = opening === "\\(" ? "\\)" : opening === "\\[" ? "\\]" : opening;
    const bodyStart = match.index + opening.length;
    let end = value.indexOf(closing, bodyStart);
    while (end >= 0 && escapedAt(end)) end = value.indexOf(closing, end + closing.length);
    if (end < 0) continue;
    if (match.index > cursor) parts.push(renderScalar(value.slice(cursor, match.index), Math.min(depth, 1)));
    // The complete source-delimited span is unchanged. The scalar's command allowlist
    // has already rejected file access, definitions and other executable controls.
    parts.push(value.slice(match.index, end + closing.length));
    cursor = end + closing.length;
    openers.lastIndex = cursor;
    hasSpan = true;
  }
  if (!hasSpan) return undefined;
  if (cursor < value.length) parts.push(renderScalar(value.slice(cursor), Math.min(depth, 1)));
  return parts.join("");
}

export function renderLiteratureScalarLatex(
  value: unknown,
  renderScalar: LiteraturePresentationPrimitives["renderScalar"],
  depth = 0,
): string {
  if (typeof value === "string") {
    const commands = [...value.matchAll(/\\([A-Za-z@]+)/g)].map((match) => match[1]!);
    if (value.includes("^^") || commands.some((command) => !LITERATURE_INLINE_MATH_COMMANDS.has(command))) {
      return renderLiteratureLiteralControlText(value);
    }
    const explicitMath = renderLiteratureExplicitMathSpans(value, renderScalar, depth);
    if (explicitMath !== undefined) return explicitMath;
  }
  return renderScalar(value, Math.min(depth, 1));
}

/** Project nested accepted fields without the generic renderer's depth truncation.
 * Candidate identities retain their accepted order and duplicates; only their layout
 * changes from one bullet per number to a run-in list. Deep containers flatten, not
 * truncate, so an unusually rich model response cannot silently lose evidence text.
 */
export function renderLiteratureStructuredValueLatex(
  value: unknown,
  primitives: LiteraturePresentationPrimitives,
  depth = 0,
  fieldKey?: string,
): string {
  if (value === null || value === undefined || typeof value !== "object") {
    return renderLiteratureScalarLatex(value, primitives.renderScalar, depth);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "(none)";
    if (
      fieldKey !== undefined
      && CANDIDATE_NUMBER_ARRAY_KEY.test(fieldKey)
      && value.every((entry) => typeof entry === "number" && Number.isInteger(entry) && entry > 0)
    ) {
      return value.join(", ");
    }
    const entries = value.map((entry) => renderLiteratureStructuredValueLatex(entry, primitives, depth + 1));
    return depth >= 2
      ? entries.join("; ")
      : `\\begin{itemize}\n${entries.map((entry) => `\\item ${entry}`).join("\n")}\n\\end{itemize}`;
  }
  const entries = Object.entries(value).map(([key, entry]) => (
    `\\textbf{${primitives.renderFieldLabel(key)}:} ${renderLiteratureStructuredValueLatex(entry, primitives, depth + 1, key)}`
  ));
  if (entries.length === 0) return "(empty)";
  return depth >= 2
    ? entries.join("; ")
    : `\\begin{itemize}\n${entries.map((entry) => `\\item ${entry}`).join("\n")}\n\\end{itemize}`;
}

/** XeTeX's Latin default fonts can silently discard Chinese bibliography titles even
 * on a successful compile. Load an available CJK font only when Han text is present,
 * and treat any remaining missing glyph as a compile error instead of success. The
 * installed TeX-distribution font is preferred over machine-specific system fonts.
 * Unsupported scripts are never transliterated or stripped to manufacture a PDF.
 */
export function buildLiteratureReportFontPreamble(artifactJson: Record<string, unknown>): string[] {
  const lines = ["\\tracinglostchars=3"];
  if (!/\p{Script=Han}/u.test(JSON.stringify(artifactJson))) return lines;
  lines.push(
    "\\usepackage{iftex}",
    "\\ifXeTeX",
    "\\usepackage{xeCJK}",
    "\\IfFontExistsTF{FandolSong-Regular}{",
    "  \\setCJKmainfont[BoldFont=FandolSong-Bold,ItalicFont=FandolKai-Regular]{FandolSong-Regular}",
    "  \\setCJKsansfont{FandolHei-Regular}",
    "  \\setCJKmonofont{FandolFang-Regular}",
    "}{\\IfFontExistsTF{Noto Serif CJK SC}{",
    "  \\setCJKmainfont{Noto Serif CJK SC}\\setCJKsansfont{Noto Serif CJK SC}\\setCJKmonofont{Noto Serif CJK SC}",
    "}{\\IfFontExistsTF{SimSun}{",
    "  \\setCJKmainfont[AutoFakeBold=true]{SimSun}\\setCJKsansfont{SimSun}\\setCJKmonofont{SimSun}",
    "}{\\PackageError{autophysicist}{No CJK font available for accepted literature text}{Install Fandol or Noto Serif CJK SC; accepted text must not be dropped.}}}}",
    "\\else",
    "\\PackageError{autophysicist}{Chinese literature metadata requires XeLaTeX}{Use XeLaTeX with a CJK font; accepted text must not be dropped.}",
    "\\fi",
  );
  return lines;
}
