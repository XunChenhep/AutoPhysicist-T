/** Typography only, after the closed mathematical grammar has accepted the
 * complete expression. Slice at complete top-level comma/semicolon tokens,
 * the binary sign of a plain complex decimal literal, or (when enabled) the
 * multiplication sign of a decimal in scientific notation. Never split a
 * macro, its grouped operands, or visual delimiters. Joining the
 * rows is byte-identical to the input, including control-space commands.
 * Ambiguous delimiter structure simply disables wrapping (not validation). */
export function manuscriptCellMathRows(body: string, scientificCellBreaks = false): string[] {
  if (scientificCellBreaks) {
    // Keep the sign and every digit with the mantissa. Measure these rows
    // only when the existing one-line cell is too wide.
    const scientific = /^([+-]?[ \t]*(?:\d+(?:\.\d*)?|\.\d+)[ \t]*)(\\times[ \t]*10[ \t]*\^[ \t]*\{[+-]?\d+\})$/.exec(body);
    if (scientific) return [scientific[1], scientific[2]];
  }
  // A two-term complex literal has a single unambiguous break. Keep the
  // authored sign and both terms intact, including decimal precision.
  const complex = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)[ \t]*)([+-][ \t]*(?:\d+(?:\.\d*)?|\.\d+)[ \t]*i)$/.exec(body);
  if (complex) return [complex[1], complex[2]];
  // The safety grammar proves token completeness, not the scope of a layout
  // row. TeX can take punctuation as an unbraced macro operand, and legacy
  // declarations/infix fractions can affect the rest of the current group.
  // Lex controls first: an escaped slash is not a command named by its suffix.
  const tokens = body.match(/\\(?:[A-Za-z@]+|[\s\S])|[^\s]/g) ?? [];
  const twoOperands = new Set(["\\frac", "\\dfrac", "\\tfrac", "\\binom", "\\dbinom", "\\tbinom"]);
  const oneOperand = new Set(["\\sqrt", "\\mathrm", "\\mathbf", "\\mathit", "\\mathsf", "\\mathtt", "\\mathcal", "\\mathscr", "\\mathbb", "\\mathfrak",
    "\\operatorname", "\\text", "\\textrm", "\\textnormal", "\\mbox", "\\overline", "\\underline", "\\widehat", "\\widetilde",
    "\\hat", "\\bar", "\\vec", "\\dot", "\\ddot", "\\tilde", "\\label", "\\boxed", "\\boldsymbol"]);
  const groupEnds = new Map<number, number>(), groups: number[] = [];
  for (const [at, token] of tokens.entries()) {
    if (["\\\\", "\\begin", "\\end", "\\tag", "\\over", "\\rm", "\\cal", "\\scriptstyle", "\\scriptscriptstyle", "\\textstyle", "\\displaystyle"].includes(token)) return [body];
    if (token === "{") groups.push(at);
    else if (token === "}") {
      const opening = groups.pop();
      if (opening === undefined) return [body];
      groupEnds.set(opening, at);
    }
  }
  if (groups.length) return [body];
  for (const [at, token] of tokens.entries()) {
    if (twoOperands.has(token)) {
      const firstEnd = tokens[at + 1] === "{" ? groupEnds.get(at + 1) : undefined;
      if (firstEnd === undefined || tokens[firstEnd + 1] !== "{" || !groupEnds.has(firstEnd + 1)) return [body];
    } else if (oneOperand.has(token)) {
      let operand = at + 1;
      if (token === "\\operatorname" && tokens[operand] === "*") operand++;
      if (token === "\\sqrt" && tokens[operand] === "[") {
        for (operand++; operand < tokens.length && tokens[operand] !== "]"; operand++)
          if (tokens[operand] === "{") operand = groupEnds.get(operand) ?? tokens.length;
        if (tokens[operand++] !== "]") return [body];
      }
      // Do not infer a nested operand from a macro token: TeX captures that
      // token itself. Explicit groups retain their original enclosing scope.
      if (oneOperand.has(tokens[operand]) || twoOperands.has(tokens[operand])) return [body];
    }
  }
  const pairs: Readonly<Record<string, string>> = { "{": "}", "(": ")", "[": "]", "\\{": "\\}",
    "\\langle": "\\rangle", "\\lvert": "\\rvert", "\\lVert": "\\rVert" };
  const closes = new Set(Object.values(pairs)), stack: string[] = [], boundaries: number[] = [];
  let sized = 0;
  for (let at = 0; at < body.length; at++) {
    const control = body[at] === "\\" ? /^\\(?:[A-Za-z]+|[\s\S])/.exec(body.slice(at))?.[0] : undefined;
    const token = control ?? body[at];
    if (token === "\\left") sized++;
    else if (token === "\\right") { if (--sized < 0) return [body]; }
    else if (Object.hasOwn(pairs, token)) stack.push(pairs[token]);
    else if (closes.has(token)) { if (stack.pop() !== token) return [body]; }
    // Bare vertical bars cannot be paired unambiguously; do not guess.
    else if (["|", "\\vert", "\\Vert"].includes(token)) return [body];
    else if (!stack.length && !sized && (token === "," || token === ";")) boundaries.push(at + 1);
    if (control) at += control.length - 1;
  }
  if (stack.length || sized) return [body];
  // A terminal separator is not an empty mathematical row.
  const rows: string[] = []; let start = 0;
  for (const end of boundaries) if (body.slice(end).trim()) { rows.push(body.slice(start, end)); start = end; }
  rows.push(body.slice(start));
  return rows;
}
