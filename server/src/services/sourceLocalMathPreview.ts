// Bounded source-local math projection for non-authoritative presentation only.
// A deliberately small lexical subset: unique, unparameterized local definitions
// before the first mathematical occurrence, at document level only. No TeX runs.
import { scanTexDisplays, maskTexSpans, inlineMathMatches } from "../utils/texDisplay.js";

type Alias = { body: string; delimiter: string; display?: { side: "begin" | "end"; kind: string } };
export type SourceMathProjection = { expand: (body: string) => string | undefined; reason?: string };
const LIMIT = 20_000;
const escaped = (s: string, i: number) => { let n = 0; while (i > 0 && s[--i] === "\\") n++; return n % 2 === 1; };
function uncomment(source: string): string {
  // Tokenize control words before dropping comment lines: \alpha%\nb is two
  // tokens, not \alphab, while literal a%\nb remains ab. A separator after a
  // control word is ignored by TeX; never insert one inside literal text.
  let result = "";
  for (let i = 0; i < source.length;) {
    if (source[i] === "\\") {
      const token = /^\\([a-zA-Z@]+|\r\n|[\s\S])/.exec(source.slice(i));
      if (!token) { result += source[i++]!; continue; }
      // An escaped physical endline is a control-space, not an incomplete
      // command. Keep that token explicit so adjacent names cannot concatenate.
      result += /^[\r\n]+$/.test(token[1]!) ? "\\ "
        : token[0] + (/^[a-zA-Z@]+$/.test(token[1]!) ? " " : "");
      i += token[0].length;
    } else if (source[i] === "%") {
      while (i < source.length && !/[\r\n]/.test(source[i]!)) i++;
      if (source[i] === "\r") i++;
      if (source[i] === "\n") i++;
    } else result += source[i++]!;
  }
  return result;
}
const unsupported = (reason: string): SourceMathProjection => ({ expand: () => undefined, reason });

/** A newcommand body is inert only if its control word occurs nowhere outside
 * that declaration, including in another alias body or macro target. Treat @
 * conservatively as a boundary; no changed catcodes are permitted below. */
function usedOutsideDeclaration(source: string, start: number, end: number, name: string): boolean {
  for (const part of [source.slice(0, start), source.slice(end)]) {
    for (const token of uncomment(part).matchAll(/\\([a-zA-Z]+|[\s\S])/g)) if (token[1] === name) return true;
  }
  return false;
}

export function sourceMathProjection(source: string): SourceMathProjection {
  if (source.length > 2_000_000 || source.includes("^^")) return unsupported("Source lexical limit or alternate TeX character encoding.");
  let catalog: ReturnType<typeof scanTexDisplays>;
  try { catalog = scanTexDisplays(source); } catch { return unsupported("Unresolved source math catalog."); }
  const inline = inlineMathMatches(maskTexSpans(source, [...catalog.ignored, ...catalog.displays]));
  const bodies = [...catalog.displays, ...inline].map(span => ({ start: span.bodyStart, body: source.slice(span.bodyStart, span.bodyEnd) }));
  const firstMath = Math.min(...bodies.map(item => item.start));
  if (!bodies.length) return unsupported("No bound mathematical occurrences.");
  // The existing Ledger display catalog normalizes CRLF and outer whitespace.
  // Do not normalize internal whitespace or reinterpret the scientific formula.
  const normalize = (body: string) => body.replace(/\r\n?/g, "\n").trim();
  const literalBodies = new Map<string, string[]>();
  for (const item of bodies) {
    const key = normalize(item.body);
    literalBodies.set(key, [...(literalBodies.get(key) ?? []), item.body]);
  }
  // Original offsets matter only for the definition/first-math ordering test.
  // Work on original source and skip comments without deleting their offsets.
  const aliases = new Map<string, Alias>();
  const unusedParameterizedNames = new Set<string>();
  const restoredPrimitives = new Set<string>();
  let hasExplicitAmsmath = false;
  const environments: string[] = [];
  let depth = 0;
  const skip = (at: number) => {
    while (at < source.length) {
      if (/\s/.test(source[at]!)) { at++; continue; }
      if (source[at] === "%" && !escaped(source, at)) { while (at < source.length && !/[\r\n]/.test(source[at]!)) at++; continue; }
      break;
    }
    return at;
  };
  const group = (at: number): { body: string; end: number } | undefined => {
    at = skip(at); if (source[at] !== "{") return;
    const start = ++at; let nesting = 1;
    for (; at < source.length; at++) {
      if (source[at] === "%" && !escaped(source, at)) { while (at < source.length && !/[\r\n]/.test(source[at]!)) at++; continue; }
      if (escaped(source, at)) continue;
      if (source[at] === "{") nesting++;
      if (source[at] === "}" && --nesting === 0) return { body: uncomment(source.slice(start, at)), end: at + 1 };
    }
  };
  for (let i = 0; i < source.length;) {
    if (source[i] === "%" && !escaped(source, i)) { while (i < source.length && !/[\r\n]/.test(source[i]!)) i++; continue; }
    if (source[i] === "{") { depth++; i++; continue; }
    if (source[i] === "}") { if (--depth < 0) return unsupported("Unbalanced source grouping."); i++; continue; }
    if (source[i] !== "\\") { i++; continue; }
    const token = /^\\([a-zA-Z@]+|\r\n|[\s\S])/.exec(source.slice(i));
    if (!token) return unsupported("Incomplete source control token.");
    const name = token[1]!; let at = i + token[0].length;
    if (name === "usepackage" && i < firstMath && !depth && !environments.length) {
      at = skip(at);
      if (source[at] === "[") {
        const options = /^\[[^\]\\{}]*\]/.exec(source.slice(at));
        if (!options) return unsupported("Dynamic package options are not modeled.");
        at = skip(at + options[0].length);
      }
      const packages = group(at);
      if (!packages || !/^[a-zA-Z0-9.,\s-]+$/.test(packages.body)) return unsupported("Dynamic package names are not modeled.");
      hasExplicitAmsmath ||= packages.body.split(",").some(item => item.trim() === "amsmath");
      i = packages.end; continue;
    }
    // The documented amsmath primitive-restoration idiom is a fixed lexical
    // projection, not permission to execute \let or arbitrary @-commands.
    // Check every pair and its prefix scope; all other dynamic code stays closed.
    if (name === "makeatletter") {
      if (i >= firstMath || depth || environments.length || !hasExplicitAmsmath)
        return unsupported("Unbound or scoped primitive-restoration block.");
      let count = 0;
      for (;;) {
        at = skip(at);
        const end = /^\\makeatother(?![a-zA-Z@])/.exec(source.slice(at));
        if (end) { if (!count) return unsupported("Empty primitive-restoration block."); at += end[0].length; break; }
        const letToken = /^\\let(?![a-zA-Z@])/.exec(source.slice(at));
        if (!letToken || count >= 6) return unsupported("Unsupported primitive-restoration block.");
        at = skip(at + letToken[0].length);
        const target = /^\\(overwithdelims|atopwithdelims|abovewithdelims|over|atop|above)(?![a-zA-Z@])/.exec(source.slice(at));
        if (!target || aliases.has(target[1]!) || restoredPrimitives.has(target[1]!)) return unsupported("Ambiguous primitive-restoration target.");
        at = skip(at + target[0].length);
        if (source[at] === "=") at = skip(at + 1);
        const original = /^\\@@([a-zA-Z]+)(?![a-zA-Z@])/.exec(source.slice(at));
        if (!original || original[1] !== target[1]) return unsupported("Mismatched primitive-restoration source.");
        restoredPrimitives.add(target[1]!); count++;
        at += original[0].length;
      }
      if (at > firstMath) return unsupported("Late primitive restoration.");
      i = at; continue;
    }
    if (/^(?:let|futurelet|[gex]def|global|long|outer|begingroup|endgroup|bgroup|egroup|catcode|csname|endcsname|expandafter|noexpand|scantokens|input|include|includeonly|newenvironment|renewenvironment|DeclareRobustCommand|providecommand|newif|else|fi|loop|repeat|verb|lstinline|obeylines|obeyspaces|makeatletter|makeatother|AtBeginDocument|AtEndDocument|aftergroup|afterassignment|everymath|everydisplay|toks)$/.test(name) || /^if(?:x|num|dim|odd|vmode|hmode|mmode|inner|cat|true|false|case|eof|defined|csname|fontchar)?$/.test(name)) return unsupported("Dynamic, scoped, external or unsupported source definitions.");
    if (name === "def" || name === "newcommand" || name === "renewcommand") {
      if (i >= firstMath || depth || environments.some(env => env !== "document")) return unsupported("Definitions are not unambiguous document-level prefixes.");
      if (source[at] === "*") at++;
      at = skip(at);
      let aliasName: string; let delimiter = "", parameters = 0;
      if (source[at] === "{" && name !== "def") {
        const target = group(at); if (!target || !/^\\[a-zA-Z]+$/.test(target.body.trim())) return unsupported("Unsupported macro target.");
        aliasName = target.body.trim().slice(1); at = target.end;
      } else {
        const target = /^\\([a-zA-Z]+)/.exec(source.slice(at)); if (!target) return unsupported("Unsupported macro target.");
        aliasName = target[1]!; at += target[0].length;
      }
      at = skip(at);
      if (name === "def") {
        // TeX reads \Mw2 as control word \Mw with a literal delimiter 2.
        // It is NOT a control word named Mw2. No argument substitution is done.
        const digits = /^\d{1,8}/.exec(source.slice(at));
        if (digits) {
          delimiter = digits[0];
          const afterDigits = at + delimiter.length; at = skip(afterDigits);
          // A space after a literal numeric delimiter is a parameter-text token,
          // unlike the ignored space immediately after a control word's name.
          if (/\s/.test(uncomment(source.slice(afterDigits, at)))) delimiter += " ";
        }
      } else {
        const arity = /^\[([0-9])\]/.exec(source.slice(at));
        if (arity) { parameters = Number(arity[1]); at = skip(at + arity[0].length); }
      }
      const replacement = group(at);
      if (parameters > 0) {
        // Do not expand parameterized aliases. A unique, prefix newcommand
        // with no direct OR indirect source use cannot affect any bound math.
        // renewcommand/def may redefine builtins and remain fail-closed.
        if (name !== "newcommand" || !replacement || replacement.body.length > 2048
          || aliases.has(aliasName) || unusedParameterizedNames.has(aliasName) || restoredPrimitives.has(aliasName)
          || aliases.size + unusedParameterizedNames.size >= 128
          || /\\(?:def|[gex]def|let|csname|catcode|input|include|newcommand|renewcommand)\b/.test(replacement.body)
          || /#(?![1-9])/.test(replacement.body) || [...replacement.body.matchAll(/#([1-9])/g)].some(token => Number(token[1]) > parameters)
          || usedOutsideDeclaration(source, i, replacement.end, aliasName))
          return unsupported("Used, ambiguous or unsupported parameterized source definition.");
        unusedParameterizedNames.add(aliasName);
        i = replacement.end; continue;
      }
      const display = replacement && /^\s*\\(begin|end)\s*\{\s*(equation\*?|displaymath|eqnarray\*?|align\*?|flalign\*?|gather\*?|multline\*?)\s*\}\s*$/.exec(replacement.body);
      if (!replacement || replacement.body.length > 2048 || aliases.has(aliasName) || restoredPrimitives.has(aliasName) || aliases.size >= 128
        || /[#%$]/.test(replacement.body) || /\\(?:def|[gex]def|let|csname|catcode|input|include|newcommand|renewcommand)\b/.test(replacement.body)
        || /\\(?:begin|end)\b/.test(replacement.body) && (!display || delimiter)) return unsupported("Parameterized, repeated, dynamic or oversized macro definition.");
      aliases.set(aliasName, { body: replacement.body, delimiter,
        ...(display ? { display: { side: display[1] as "begin" | "end", kind: display[2]! } } : {}) });
      i = replacement.end; continue;
    }
    const display = aliases.get(name)?.display;
    if (display) {
      // Recognize only delimiters already bound by the original source catalog.
      // The macro body itself is never inserted into a formula or executed.
      const bound = catalog.displays.some(span => span.kind === display.kind && (display.side === "begin"
        ? span.start === i && span.bodyStart === at : span.bodyEnd === i && span.end === at));
      if (!bound) return unsupported("Display alias is outside its bound catalog delimiter.");
      if (display.side === "begin") environments.push(display.kind);
      else if (environments.pop() !== display.kind) return unsupported("Unbalanced aliased display environment.");
      i = at; continue;
    }
    if (name === "begin" || name === "end") {
      const env = group(at); if (!env || !/^[a-zA-Z*]+$/.test(env.body)) return unsupported("Unsupported environment syntax.");
      if (/^(?:verbatim|Verbatim|comment|lstlisting|minted)$/.test(env.body)) return unsupported("Literal environments not modeled by alias projection.");
      if (name === "begin") environments.push(env.body);
      else if (environments.pop() !== env.body) return unsupported("Unbalanced source environments.");
      i = env.end; continue;
    }
    i = at;
  }
  if (depth || environments.length) return unsupported("Unbalanced source scope.");
  for (const alias of aliases.values()) if (!alias.display
    && [...alias.body.matchAll(/\\([a-zA-Z@]+)/g)].some(token => aliases.get(token[1]!)?.display))
    return unsupported("Indirect display aliases are not modeled.");
  const expand = (input: string, chain: string[] = []): string | undefined => {
    if (input.length > LIMIT || chain.length > 16) return;
    let result = "";
    for (let i = 0; i < input.length;) {
      if (input[i] !== "\\") { result += input[i++]!; }
      else {
        const token = /^\\([a-zA-Z@]+|\r\n|[\s\S])/.exec(input.slice(i)); if (!token) return;
        i += token[0].length;
        const alias = aliases.get(token[1]!);
        if (!alias) result += token[0];
        else {
          if (alias.display) return;
          if (chain.includes(token[1]!)) return;
          // Spaces following a control word are ignored by TeX's tokenizer.
          while (/\s/.test(input[i] ?? "") && i < input.length) i++;
          const digits = alias.delimiter.trimEnd();
          if (!input.startsWith(digits, i)) return;
          i += digits.length;
          if (alias.delimiter.endsWith(" ")) {
            if (!/\s/.test(input[i] ?? "")) return;
            while (/\s/.test(input[i] ?? "") && i < input.length) i++;
          }
          const body = expand(alias.body, [...chain, token[1]!]); if (body === undefined) return;
          if (/\\[a-zA-Z@]+$/.test(result) && /^[a-zA-Z@]/.test(body)) result += " ";
          result += body;
          // Preserve the boundary between the replacement's last control word
          // and the following original token, without grouping \frac aliases.
          if (/\\[a-zA-Z@]+$/.test(result) && /[a-zA-Z@]/.test(input[i] ?? "")) result += " ";
        }
      }
      if (result.length > LIMIT) return;
    }
    return result;
  };
  return { expand: body => {
    const originals = literalBodies.get(normalize(body)); if (!originals) return;
    const expanded = originals.map(original => expand(uncomment(original)));
    if (expanded.some(item => item === undefined)) return;
    const distinct = new Set(expanded.map(item => normalize(item!)));
    return distinct.size === 1 ? [...distinct][0] : undefined;
  } };
}
