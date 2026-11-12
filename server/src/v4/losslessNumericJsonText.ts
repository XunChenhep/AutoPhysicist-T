import type { LosslessJsonValue } from "./losslessContextEncoding.js";

const numeric = /^(?:-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)$/;
type Token = { at: number; end: number; literal: string };
export type NumericJsonForm = "compact" | "ascii" | "line" | "ascii-line" | "python" | "python-ascii" | "python-line" | "python-ascii-line"
  | "pretty2" | "pretty2-line" | "pretty2-ascii" | "pretty2-ascii-line";
export type NumericJsonString = { value: LosslessJsonValue; form: NumericJsonForm; patches: [number, string][] };
const forms: NumericJsonForm[] = ["compact", "ascii", "line", "ascii-line", "python", "python-ascii", "python-line", "python-ascii-line",
  "pretty2", "pretty2-line", "pretty2-ascii", "pretty2-ascii-line"];

/** Tokenize numbers only outside JSON strings; escaped quotes/backslashes are
 * skipped. Callers first parse valid JSON. This is not a scientific parser. */
function tokens(text: string): Token[] {
  const result: Token[] = [];
  for (let at = 0; at < text.length;) {
    if (text[at] === '"') {
      for (at++; at < text.length; at++) {
        if (text[at] === "\\") { at++; continue; }
        if (text[at] === '"') { at++; break; }
      }
    } else if (text[at] === "-" || /[0-9]/.test(text[at])) {
      const start = at;
      while (at < text.length && /[0-9eE.+-]/.test(text[at])) at++;
      const literal = text.slice(start, at);
      if (!numeric.test(literal) || !Number.isFinite(Number(literal))) throw new TypeError("Invalid finite numeric JSON literal.");
      result.push({ at: start, end: at, literal });
    } else at++;
  }
  return result;
}

/** A lexical baseline, not a claim to emulate every Python float conversion.
 * Exact spelling patches retain all deviations. No additional rounding. */
function pythonStyleNumber(literal: string): string {
  const sign = literal.startsWith("-") ? "-" : "", unsigned = sign ? literal.slice(1) : literal;
  const scientific = (coefficient: string, exponent: number) => `${sign}${coefficient}e${exponent < 0 ? "-" : "+"}${String(Math.abs(exponent)).padStart(2, "0")}`;
  if (unsigned.includes("e")) {
    const [coefficient, exponent] = unsigned.split("e");
    return scientific(coefficient, Number(exponent));
  }
  const point = unsigned.includes(".") ? unsigned.indexOf(".") : unsigned.length;
  const digits = unsigned.replace(".", ""), first = digits.search(/[1-9]/);
  if (first < 0) return `${sign}0.0`;
  const exponent = point - first - 1;
  if (exponent < -4 || exponent >= 16) {
    const significant = digits.slice(first).replace(/0+$/, "");
    return scientific(significant.length === 1 ? significant : `${significant[0]}.${significant.slice(1)}`, exponent);
  }
  return unsigned.includes(".") ? literal : `${literal}.0`;
}

function rendered(value: LosslessJsonValue, form: NumericJsonForm): string {
  let text = form.startsWith("pretty2") ? JSON.stringify(value, null, 2) : JSON.stringify(value);
  if (form.startsWith("python")) {
    const pieces: string[] = []; let end = 0;
    for (const token of tokens(text)) {
      pieces.push(text.slice(end, token.at), pythonStyleNumber(token.literal)); end = token.end;
    }
    pieces.push(text.slice(end)); text = pieces.join("");
  }
  if (form.includes("ascii")) text = text.replace(/[\u007f-\uffff]/g,
    c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return form.endsWith("line") ? text + "\n" : text;
}

/** Rebuild exact number spellings without changing their finite parsed value.
 * Strict increasing token indices preclude overlap, reordering or injection. */
export function restoreNumericJsonString(value: LosslessJsonValue, form: unknown, patches: unknown): string {
  if (!forms.includes(form as NumericJsonForm) || !Array.isArray(patches))
    throw new TypeError("Invalid numeric JSON spelling form or patches.");
  const base = rendered(value, form as NumericJsonForm), locations = tokens(base);
  const parts: string[] = []; let end = 0, previous = -1;
  for (const patch of patches) {
    if (!Array.isArray(patch) || patch.length !== 2 || typeof patch[0] !== "number" || !Number.isSafeInteger(patch[0])
      || Object.is(patch[0], -0) || patch[0] <= previous || patch[0] >= locations.length
      || typeof patch[1] !== "string" || !numeric.test(patch[1]) || !Number.isFinite(Number(patch[1])))
      throw new TypeError("Invalid numeric JSON spelling patch.");
    const token = locations[patch[0]];
    if (Number(patch[1]) !== Number(token.literal) || patch[1] === token.literal)
      throw new TypeError("Numeric JSON spelling patch changes a value or is redundant.");
    parts.push(base.slice(end, token.at), patch[1]); end = token.end; previous = patch[0];
  }
  parts.push(base.slice(end));
  return parts.join("");
}

/** Only exact original-string matches earn this optional optimization. Key
 * reordering, whitespace, duplicate keys and arbitrary escapes stay literal. */
export function numericJsonString(text: string, value: LosslessJsonValue): NumericJsonString | null {
  // Numeric patch literals are themselves strings. Never recursively wrap a
  // scalar number spelling in a representation containing that same spelling.
  if (value === null || typeof value !== "object") return null;
  try {
    const original = tokens(text);
    let best: NumericJsonString | null = null, bestBytes = Infinity;
    for (const form of forms) {
      const expected = tokens(rendered(value, form));
      if (expected.length !== original.length) continue;
      const patches: [number, string][] = [];
      let same = true;
      for (let index = 0; index < expected.length; index++) {
        if (Number(original[index].literal) !== Number(expected[index].literal)) { same = false; break; }
        if (original[index].literal !== expected[index].literal) patches.push([index, original[index].literal]);
      }
      if (same && restoreNumericJsonString(value, form, patches) === text) {
        const bytes = JSON.stringify([form, patches]).length;
        if (bytes < bestBytes) { best = { value, form, patches }; bestBytes = bytes; }
      }
    }
    return best;
  } catch { /* Exact text remains untouched when an optimization is ineligible. */ }
  return null;
}
