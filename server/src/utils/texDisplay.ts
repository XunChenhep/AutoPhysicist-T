import { createHash } from "node:crypto";

/** Lexical source catalog, not a TeX interpreter. Offsets always address original UTF-16 text. */
export const TEX_DISPLAY_CATALOG_VERSION = "tex-local-display-spans-v1";
const environments = /^(?:equation\*?|displaymath|eqnarray\*?|align\*?|alignat\*?|xalignat\*?|xxalignat\*?|flalign\*?|gather\*?|multline\*?|IEEEeqnarray\*?|dmath\*?|dgroup\*?|empheq)$/;
export interface TexSpan { start: number; end: number }
export interface TexDisplaySpan extends TexSpan { bodyStart: number; bodyEnd: number; kind: string }
export interface TexDisplayCatalog { displays: TexDisplaySpan[]; ignored: TexSpan[] }
type Alias = { side: "begin" | "end"; kind: string } | "unsupported" | "ordinary";
export interface TexInlineMatch { delimiterKind: "inline-parentheses" | "inline-dollar"; bodyStart:number; bodyEnd:number }
const escaped = (s: string, i: number) => { let n = 0; while (i > 0 && s[--i] === "\\") n++; return n % 2 === 1; };
export function maskTexSpans(text: string, spans: readonly TexSpan[]): string {
  const chars = text.split("");
  for (const {start, end} of spans) for (let i = start; i < end; i++) if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = " ";
  return chars.join("");
}
export function texCommentSpans(text: string): TexSpan[] {
  const spans: TexSpan[] = [];
  for (let i = 0; i < text.length; i++) if (text[i] === "%" && !escaped(text, i)) {
    const start = i; while (i < text.length && !/[\r\n]/.test(text[i]!)) i++; spans.push({start, end:i});
  }
  return spans;
}

/** Input has comments, definitions, literal text and displays masked without shifting offsets. */
export function inlineMathMatches(value:string): TexInlineMatch[] {
  const matches:TexInlineMatch[] = [];
  for (const match of value.matchAll(/(?<!\\)\\\(([\s\S]*?)(?<!\\)\\\)/g))
    matches.push({delimiterKind:"inline-parentheses",bodyStart:match.index+2,bodyEnd:match.index+match[0].length-2});
  for(let start=0;start<value.length;start++) {
    if(value[start]!=="$" || escaped(value,start) || value[start-1]==="$" || value[start+1]==="$")continue;
    for(let end=start+1;end<value.length;end++) if(value[end]==="$" && !escaped(value,end) && value[end-1]!=="$" && value[end+1]!=="$") {
      matches.push({delimiterKind:"inline-dollar",bodyStart:start+1,bodyEnd:end});start=end;break;
    }
  }
  return matches.sort((a,b)=>a.bodyStart-b.bodyStart);
}

export function scanTexDisplays(text: string): TexDisplayCatalog {
  const comments = texCommentSpans(text), s = maskTexSpans(text, comments);
  const ignored: TexSpan[] = [...comments], displays: TexDisplaySpan[] = [];
  let aliases = new Map<string, Alias>();
  const scopes: Map<string, Alias>[] = [];
  const stack: Array<{kind:string; start:number; bodyStart:number}> = [];
  const whitespace = (i: number) => { while (/\s/.test(s[i] ?? "") && i < s.length) i++; return i; };
  const group = (i: number, open = "{", close = "}"): {body:string; end:number} | undefined => {
    i = whitespace(i); if (s[i] !== open) return;
    const start = ++i; let depth = 1;
    for (; i < s.length; i++) { if (escaped(s,i)) continue; if (s[i] === open) depth++; if (s[i] === close && --depth === 0) return {body:s.slice(start,i),end:i+1}; }
    throw new Error("Unclosed TeX definition/group; no complete display catalog was inferred.");
  };
  const command = (i:number) => /^\\(?:[a-zA-Z@]+|[^\r\n])/.exec(s.slice(i))?.[0];
  const assign = (name:string, value:Alias | undefined, global=false) => {
    aliases.set(name,value ?? "ordinary");
    if (global) for (const scope of scopes) scope.set(name,value ?? "ordinary");
  };
  const delimiter = (side:"begin"|"end", kind:string, start:number, end:number) => {
    if (side === "begin") { scopes.push(new Map(aliases)); stack.push({kind,start,bodyStart:end}); }
    else {
      const opening = stack.pop();
      if (!opening || opening.kind !== kind) throw new Error(`Unmatched TeX display delimiter ${kind}; no complete catalog was inferred.`);
      if (!stack.length) displays.push({...opening, bodyEnd:start, end});
      aliases = scopes.pop() ?? aliases;
    }
  };
  let globalNext = false;
  for (let i = 0; i < s.length;) {
    if (s[i] === "{" && !escaped(s,i)) { scopes.push(new Map(aliases)); i++; continue; }
    if (s[i] === "}" && !escaped(s,i)) { aliases = scopes.pop() ?? aliases; i++; continue; }
    if (s.startsWith("$$",i) && !escaped(s,i)) { delimiter(stack.at(-1)?.kind === "double-dollar" ? "end":"begin", "double-dollar",i,i+2); i+=2; continue; }
    if (s[i] !== "\\") { i++; continue; }
    const token = command(i); if (!token) { i++; continue; }
    let end = i + token.length;
    if (token === "\\global") { globalNext = true; i=end; continue; }
    if (token === "\\begingroup") { scopes.push(new Map(aliases)); i=end; continue; }
    if (token === "\\endgroup") { aliases = scopes.pop() ?? aliases; i=end; continue; }
    if (token === "\\verb" || token === "\\lstinline") {
      if(s[end] === "*") end++; const fence=s[end];
      if(fence && !/\s/.test(fence)) { const closing=s.indexOf(fence,end+1); if(closing<0) throw new Error("Unclosed TeX verbatim command."); end=closing+1; }
      ignored.push({start:i,end}); i=end; continue;
    }
    if (/^\\(?:newcommand|renewcommand|providecommand|DeclareRobustCommand|def|gdef|edef|xdef|newenvironment|renewenvironment)$/.test(token)) {
      const start=i, isDef=/^\\[gex]?def$/.test(token), isEnvironment=token.endsWith("environment");
      if(s[end] === "*") end++; end=whitespace(end);
      let name:string;
      const nameGroup=s[end] === "{" ? group(end):undefined;
      if(nameGroup) {name=nameGroup.body.trim();end=nameGroup.end;} else {name=command(end) ?? "";end+=name.length;}
      if (!name) throw new Error("Unreadable TeX command definition.");
      let parameterized=false;
      if(isDef) {const bodyAt=s.indexOf("{",end); if(bodyAt<0) throw new Error("Missing TeX definition body."); parameterized=!!s.slice(end,bodyAt).trim();end=bodyAt;}
      else {for(let count=0;count<2;count++){const arg=group(end,"[","]");if(!arg)break;parameterized ||= arg.body.trim() !== "0";end=arg.end;}}
      const body=group(end); if(!body) throw new Error("Missing TeX definition body."); end=body.end;
      if(isEnvironment) {
        const closing=group(end);if(!closing)throw new Error("Missing TeX environment closing definition.");end=closing.end;
        const hasDisplay=[...`${body.body} ${closing.body}`.matchAll(/\\(?:begin|end)\s*\{([^}]+)\}/g)].some(m=>environments.test(m[1]!));
        assign(`environment:${name}`,hasDisplay?"unsupported":"ordinary",globalNext);
      }
      else {
        const direct=/^\s*\\(begin|end)\s*\{([^}]+)\}\s*$/.exec(body.body);
        let value:Alias|undefined;
        if(direct && environments.test(direct[2]!)) value=parameterized || /[ex]def$/.test(token) ? "unsupported" : {side:direct[1] as "begin"|"end",kind:direct[2]!};
        else if ([...body.body.matchAll(/\\(?:begin|end)\s*\{([^}]+)\}/g)].some(m=>environments.test(m[1]!))) value="unsupported";
        if(token !== "\\providecommand" || !aliases.has(name)) assign(name,value,globalNext || /[gx]def$/.test(token));
      }
      globalNext=false;ignored.push({start,end});i=end;continue;
    }
    if(token === "\\let") {
      end=whitespace(end); const name=command(end); if(name) {end=whitespace(end+name.length);if(s[end]==="=")end=whitespace(end+1);const rhs=command(end);if(rhs){end+=rhs.length;assign(name,aliases.get(rhs),globalNext);}}
      globalNext=false;ignored.push({start:i,end});i=end;continue;
    }
    if(token === "\\begin" || token === "\\end") {
      const env=group(end);
      if(env) {
        const kind=env.body.trim();end=env.end;
        if(aliases.get(`environment:${kind}`) === "unsupported") throw new Error(`Unsupported local display environment ${kind}; explicit source coverage review is required.`);
        if(token === "\\begin" && /^(?:verbatim\*?|Verbatim|lstlisting|minted|comment)$/.test(kind)) {
          const closing=new RegExp(String.raw`\\end\s*\{${kind.replace("*","\\*")}\}`,"g"); closing.lastIndex=end;
          const match=closing.exec(s);if(!match)throw new Error(`Unclosed TeX literal environment ${kind}.`);
          end=match.index+match[0].length;ignored.push({start:i,end});i=end;continue;
        }
        if(environments.test(kind)) delimiter(token === "\\begin"?"begin":"end",kind,i,end);
        else if(token === "\\begin") scopes.push(new Map(aliases));
        else aliases = scopes.pop() ?? aliases;
      }
    } else if(token === "\\[" || token === "\\]") delimiter(token === "\\["?"begin":"end","displaymath",i,end);
    else {
      const alias=aliases.get(token);
      if(alias === "unsupported") throw new Error(`Unsupported local display macro ${token}; explicit source coverage review is required.`);
      if(alias && alias !== "ordinary") delimiter(alias.side,alias.kind,i,end);
    }
    globalNext=false;i=end;
  }
  if(stack.length) throw new Error("Resolved TeX display environment is not closed.");
  return {displays, ignored:ignored.sort((a,b)=>a.start-b.start)};
}

/** A source-bound mechanical projection carries whole-file spans across prompt splits.
 * This is generated before API dispatch; it neither expands nor replaces source text. */
export function encodeTexCatalog(text:string, catalog:TexDisplayCatalog): string {
  return Buffer.from(JSON.stringify({version:TEX_DISPLAY_CATALOG_VERSION,sha256:createHash("sha256").update(text).digest("hex"),...catalog})).toString("base64url");
}
export function decodeTexCatalog(text:string, encoded:string): TexDisplayCatalog {
  const value = JSON.parse(Buffer.from(encoded,"base64url").toString("utf8")) as TexDisplayCatalog & {version:string;sha256:string};
  const validSpan=(span:TexSpan)=>span && Number.isSafeInteger(span.start) && Number.isSafeInteger(span.end) && span.start>=0 && span.end<=text.length && span.end>span.start;
  if(value.version!==TEX_DISPLAY_CATALOG_VERSION || value.sha256!==createHash("sha256").update(text).digest("hex")
    || !Array.isArray(value.displays) || !Array.isArray(value.ignored) || value.ignored.some(x=>!validSpan(x))
    || value.displays.some((x,i)=>!validSpan(x) || !Number.isSafeInteger(x.bodyStart) || !Number.isSafeInteger(x.bodyEnd)
      || x.bodyStart<x.start || x.bodyEnd<x.bodyStart || x.bodyEnd>x.end || !["double-dollar","displaymath"].includes(x.kind) && !environments.test(x.kind)
      || i>0 && x.start<value.displays[i-1]!.end)) throw new Error("Invalid source-bound TeX display catalog.");
  return {displays:value.displays,ignored:value.ignored};
}
