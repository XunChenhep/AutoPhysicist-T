import { safeManuscriptMathPreview } from "../services/sourceAuthorityLatexRenderer.js";

/** Split only between complete, top-level mathematical terms. This is a layout
 * operation: joining the rows gives the original token sequence. In particular,
 * fractions, text arguments and sized delimiters are never cut apart. */
export function manuscriptMathRows(body: string): string[] {
  if (/\\(?:begin|end|tag)\b|\\\\/.test(body)) return [body];
  const boundaries: number[] = [];
  let braces = 0, parentheses = 0, brackets = 0, sized = 0;
  for (let index = 0; index < body.length; index++) {
    const character = body[index];
    if (character === "\\") {
      const command = /^\\(?:[A-Za-z]+|[\s\S])/.exec(body.slice(index))![0];
      if (command === "\\left") sized++;
      if (command === "\\right") sized--;
      if (!braces && !parentheses && !brackets && !sized
        && ["\\equiv", "\\approx", "\\simeq", "\\qquad", "\\quad"].includes(command)) boundaries.push(index);
      index += command.length - 1;
      continue;
    }
    if (character === "{") braces++;
    else if (character === "}") braces--;
    else if (!braces) {
      if (character === "(") parentheses++;
      else if (character === ")") parentheses--;
      else if (character === "[") brackets++;
      else if (character === "]") brackets--;
    }
    if (!braces && !parentheses && !brackets && !sized) {
      if (character === "=" || character === "+" || character === "-") {
        // Do not split a combined relation or an unbraced signed exponent.
        if (index > 0 && !/[<>^_]/.test(body[index - 1])) boundaries.push(index);
      } else if (character === "," || character === ";") boundaries.push(index + 1);
    }
  }
  const rows: string[] = [];
  let start = 0;
  const width = (text: string) => text.replace(/\\[A-Za-z]+/g, "X").replace(/[{}\s]/g, "").length;
  for (;;) {
    if (width(body.slice(start)) <= 38) break;
    const possible = boundaries.filter(at => at > start && width(body.slice(start, at)) >= 16);
    const fitting = possible.filter(at => width(body.slice(start, at)) <= 38);
    const end = fitting.at(-1) ?? possible[0];
    if (end === undefined || end >= body.length) break;
    rows.push(body.slice(start, end)); start = end;
  }
  rows.push(body.slice(start));
  return rows;
}

export function renderManuscriptProse(text: string, literal: (value: string) => string, displays = true): string {
  const parts: string[] = [];
  const escaped = (at: number) => {
    let count = 0; while (at > 0 && text[--at] === "\\") count++;
    return count % 2 === 1;
  };
  let start = 0;
  for (let at = 0; at < text.length; at++) {
    if (escaped(at)) continue;
    const opening = text.startsWith("\\(", at) ? "\\(" : text.startsWith("\\[", at) ? "\\["
      : text.startsWith("$$", at) ? "$$" : text[at] === "$" ? "$" : undefined;
    if (!opening) continue;
    const closing = opening === "\\(" ? "\\)" : opening === "\\[" ? "\\]" : opening;
    let end = text.indexOf(closing, at + opening.length);
    while (end >= 0 && escaped(end)) end = text.indexOf(closing, end + closing.length);
    if (end < 0) continue;
    const raw = text.slice(at, end + closing.length), body = safeManuscriptMathPreview(text.slice(at + opening.length, end));
    let before = text.slice(start, at);
    const label = /\((E[0-9]+[a-z]?)\)\s*$/.exec(before);
    const display = displays && (Boolean(label) || opening === "$$" || opening === "\\[" || (body?.length ?? 0) > 100);
    if (body && display && label) before = before.slice(0, label.index);
    parts.push(literal(before));
    if (!body || (!display && /\\(?:begin|end|tag|notag|nonumber)\b|\\\\/.test(body))) parts.push(literal(raw));
    else if (display) {
      const rows = manuscriptMathRows(body);
      const arranged = rows.length > 1 ? `\\begin{aligned}\n${rows.map(row => `& ${row.trim()}`).join(" \\\\\n")}\n\\end{aligned}` : body;
      // Keep an explicitly bracketed, adjacent explanation with its equation,
      // including when a wide equation floats. Never infer or rewrite prose.
      const note = /^\s*\[[^[\]]*\]/.exec(text.slice(end + closing.length));
      const explanation = note ? renderManuscriptProse(note[0].trim(), literal, false) : "";
      parts.push(`\n\\APManuscriptEquation{${label?.[1] ?? ""}}{${arranged}}{${explanation}}\n`);
      if (note) end += note[0].length;
    } else parts.push(`\\(${body}\\)`);
    at = end + closing.length - 1; start = at + 1;
  }
  parts.push(literal(text.slice(start)));
  return parts.join("");
}

/** Measure at normal size. Wide equations use a double-column float, without
 * a figure caption/counter. Repeated widetext grid switches can corrupt page
 * output in REVTeX; fixed-grid floats avoid that and never shrink the notation. */
export const MANUSCRIPT_EQUATION_PREAMBLE = [
  "\\newsavebox{\\APManuscriptEquationBox}",
  "\\newcommand{\\APManuscriptEquationBody}[3]{\\begin{equation*}\\if\\relax\\detokenize{#1}\\relax\\else\\tag{#1}\\fi #2\\end{equation*}\\if\\relax\\detokenize{#3}\\relax\\else\\par\\noindent #3\\par\\fi}",
  "\\newcommand{\\APManuscriptWideEquation}[3]{\\begin{figure*}[tbp]\\APManuscriptEquationBody{#1}{#2}{#3}\\end{figure*}}",
  "\\newcommand{\\APManuscriptEquation}[3]{\\par\\sbox{\\APManuscriptEquationBox}{$\\displaystyle #2$}\\ifdim\\wd\\APManuscriptEquationBox>0.90\\columnwidth\\expandafter\\APManuscriptWideEquation\\else\\expandafter\\APManuscriptEquationBody\\fi{#1}{#2}{#3}}",
];
