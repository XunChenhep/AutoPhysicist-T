// Reading-only inert math typography. Historical shared/Source/manuscript
// defaults remain unchanged; a caller must explicitly enable this extension.
import { safeManuscriptMathPreview } from "../../services/sourceAuthorityLatexRenderer.js";

export const READING_CONTROL_WHITESPACE_POLICY = "reading-control-whitespace-v1";
export const READING_MATH_MAX_CHARS = 20_000;
export interface ReadingMathOptions {
  readonly boldsymbol?: boolean;
  readonly relationSymbols?: boolean;
  readonly probabilityAndBoxes?: boolean;
  readonly negatedRelations?: boolean;
  readonly parenthesizedTableMath?: boolean;
  /** Reading layout only: measure a completely validated inline formula by its visible symbols, not TeX control spelling. */
  readonly compactTableMath?: boolean;
  readonly controlWhitespace?: typeof READING_CONTROL_WHITESPACE_POLICY;
  readonly horizontalSpacing?: boolean;
  readonly textPunctuation?: boolean;
  readonly inlineSmallmatrix?: boolean;
  /** Reading-only plain text box: one explicit flat inert ASCII group. */
  readonly flatHbox?: boolean;
  /** Reading layout only: a bounded standalone bold label keeps its ordinary prose successor. */
  readonly standaloneBoldKeepWithNext?: boolean;
  /** Reading layout only: fit a validated terminal-tag display only within ten percent of linewidth. */
  readonly boundedTaggedDisplayFit?: boolean;
}

/** Boxed math needs aligned rather than the amsmath display-only split.
 * Use only on validated math or app-generated Markdown TeX. */
export function recoverMarkdownSplitTex(tex: string): string | undefined {
  if (!tex.includes("{split}")) return undefined;
  const parts: string[] = [];
  let open = false, copied = 0;
  // Consume escaped controls and comments as units, never as environment tokens.
  for (const token of tex.matchAll(/%[^\r\n]*|\\(?:(begin|end)[ \t]*\{split\}|[A-Za-z@]+|[\s\S])/g)) {
    const [control, boundary] = token;
    if (!boundary) continue;
    const begins = boundary === "begin";
    if (open === begins) return undefined;
    open = begins;
    const at = token.index!;
    parts.push(tex.slice(copied, at), control.replace("{split}", "{aligned}"));
    copied = at + control.length;
  }
  return parts.length && !open ? parts.join("") + tex.slice(copied) : undefined;
}

/** Reading-only typography for a finite inert text character. Consume complete
 * controls so escaped slashes and command-name prefixes cannot become text
 * arguments. Only a flat, complete literal text argument can be converted;
 * the entire result must still pass the unchanged protected math grammar. */
function readingTextPunctuationSurrogate(body: string): string {
  const parts: string[] = [];
  for (let at = 0; at < body.length;) {
    if (body[at] !== "\\") { parts.push(body[at++]!); continue; }
    let end = at + 1;
    if (/[A-Za-z@]/.test(body[end] ?? "")) {
      while (end < body.length && /[A-Za-z@]/.test(body[end]!)) end++;
      const control = body.slice(at, end);
      const argument = control === "\\text" ? /^([ \t\n]*\{)([^{}\\]*)\}/.exec(body.slice(end)) : null;
      if (argument?.[2]?.includes("–") && /^[\x20-\x7e\u2013]*$/.test(argument[2]) && !/[%#$^_&~]/.test(argument[2])) {
        // Group each text ligature: neighboring authored hyphens must not merge
        // into an em dash. This changes presentation only, never source bytes.
        parts.push(control, argument[1]!, argument[2].replaceAll("–", "{--}"), "}");
        at = end + argument[0].length;
        continue;
      }
    } else if (end < body.length) end++;
    parts.push(body.slice(at, end)); at = end;
  }
  return parts.join("");
}

/** Reading-only lexical surrogate, not independently safe TeX. Consume a
 * complete control word/symbol first so paired row-break slashes stay exact.
 * A single escaped LF, CRLF or tab is TeX control-space. The caller must still
 * validate the entire expression with the unchanged closed math grammar. */
export function readingControlWhitespaceSurrogate(body: string): string | undefined {
  if (typeof body !== "string" || body.length > READING_MATH_MAX_CHARS) return undefined;
  const parts: string[] = [];
  for (let at = 0; at < body.length;) {
    if (body[at] !== "\\" || at + 1 === body.length) {
      parts.push(body[at++]!);
      continue;
    }
    const next = body[at + 1]!;
    if (/[A-Za-z@]/.test(next)) {
      let end = at + 2;
      while (end < body.length && /[A-Za-z@]/.test(body[end]!)) end++;
      parts.push(body.slice(at, end)); at = end;
      continue;
    }
    if (next === "\n" || next === "\t" || next === "\r" && body[at + 2] === "\n") {
      parts.push("\\ ");
      at += next === "\r" ? 3 : 2;
      continue;
    }
    parts.push(body.slice(at, at + 2)); at += 2;
  }
  return parts.join("");
}

/** The same one-argument surrogate grammar validates grouped or single-token
 * operands, including all nested commands, before exact wrapper restoration.
 * Never infer nested operands or insert science into the original expression.
 * Unknown syntax retains the caller's complete literal fallback. */
export function safeReadingMathPreview(body: string, options: ReadingMathOptions = {}): string | undefined {
  // Charge original input before a CRLF surrogate can shorten it.
  if (typeof body !== "string" || body.length > READING_MATH_MAX_CHARS) return undefined;
  if (options.textPunctuation === true) {
    body = readingTextPunctuationSurrogate(body);
    if (body.length > READING_MATH_MAX_CHARS) return undefined;
  }
  if (options.controlWhitespace !== undefined) {
    if (options.controlWhitespace !== READING_CONTROL_WHITESPACE_POLICY) return undefined;
    const surrogate = readingControlWhitespaceSurrogate(body);
    if (surrogate === undefined) return undefined;
    body = surrogate;
  }
  if (!options.boldsymbol && !options.relationSymbols && options.probabilityAndBoxes !== true && options.negatedRelations !== true && options.flatHbox !== true) return safeManuscriptMathPreview(body, { horizontalSpacing: options.horizontalSpacing });
  // Charge original characters, not the shorter surrogate command names.
  if (body.length > 20_000) return undefined;
  const controls = /\\(?:[A-Za-z@]+|[\s\S])/g;
  // Each added control is inert. Validate zero-argument relations/operators
  // and one-argument wrappers through matching existing grammar categories,
  // never as delimiters: e.g. \\left\\mid must still be refused.
  // Record existing target controls too so mixed formulas restore exactly.
  const aliases = new Map<string, string>();
  if (options.boldsymbol) aliases.set("\\boldsymbol", "\\overline");
  if (options.relationSymbols) {
    aliases.set("\\mid", "\\leq");
    aliases.set("\\iff", "\\leq");
    aliases.set("\\perp", "\\geq");
    aliases.set("\\longmapsto", "\\mapsto");
  }
  if (options.probabilityAndBoxes === true) {
    aliases.set("\\Pr", "\\det");
    aliases.set("\\boxed", "\\overline");
  }
  // Preserve both TeX tokens: a zero-argument negation may precede only this
  // finite relation set. Never merge the pair or skip groups/spacing commands.
  // The full protected grammar still validates every token and argument.
  if (options.negatedRelations === true) aliases.set("\\not", "\\neg");
  if (options.flatHbox === true) aliases.set("\\hbox", "\\mbox");
  const negatableRelations = new Set(["=", "<", ">", "\\in", "\\ni", "\\subset", "\\subseteq", "\\supset", "\\supseteq",
    "\\equiv", "\\sim", "\\approx", "\\le", "\\leq", "\\ge", "\\geq", "\\leftrightarrow"]);
  let invalidNegation = false;
  let invalidHbox = false;
  const restored = new Map([...aliases.values()].map(control => [control, [] as string[]]));
  const surrogate = body.replace(controls, (control, offset: number) => {
    if (control === "\\hbox" && options.flatHbox === true) {
      // mbox's protected argument grammar is intentionally broader than this
      // reading extension. Check the original hbox first: no dimensions,
      // bare arguments, nested groups, controls or TeX-active text characters.
      const argument = /^[ \t\n]*\{([^{}\\]*)\}/.exec(body.slice(offset + control.length));
      if (!argument || !/^[\x20-\x7e\t\n]*$/.test(argument[1]!) || /[%#$^_&~]/.test(argument[1]!)) invalidHbox = true;
    }
    if (control === "\\not" && options.negatedRelations === true) {
      const following = /^[ \t]*(=|<|>|\\[A-Za-z@]+)/.exec(body.slice(offset + control.length));
      if (!following || !negatableRelations.has(following[1]!)) invalidNegation = true;
    }
    const target = aliases.get(control) ?? control;
    restored.get(target)?.push(control);
    return target;
  });
  if (invalidNegation || invalidHbox) return undefined;
  // overline has exactly one TeX argument. The protected grammar rejects a
  // bare/spacing/script argument, or an ungrouped macro requiring operands.
  const preview = safeManuscriptMathPreview(surrogate, { horizontalSpacing: options.horizontalSpacing });
  if (!preview) return undefined;
  const positions = new Map([...restored.keys()].map(control => [control, 0]));
  const result = preview.replace(controls, control => {
    const originals = restored.get(control);
    if (!originals) return control;
    const at = positions.get(control)!;
    positions.set(control, at + 1);
    return originals[at] ?? control;
  });
  return [...restored].every(([control, originals]) => positions.get(control) === originals.length) ? result : undefined;
}
