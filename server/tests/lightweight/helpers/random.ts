// Deterministic generators for the fuzz tests (splitter, revision record). Arbitrary answers mix text,
// separator lines in many spellings, file blocks with arbitrary names, code fences and JSON-like lines,
// with LF, CRLF and CR line endings. The seed can be changed with LW_FUZZ_SEED (fuzzSeed).
/** Deterministic pseudo-random numbers (mulberry32), so a failing case can be reproduced from its seed. */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * The seed of a fuzz test: the default, or LW_FUZZ_SEED when set (a failure message names the seed, so
 * a case can be reproduced and other seeds can be tried: LW_FUZZ_SEED=123 npm run test:lightweight).
 */
export function fuzzSeed(defaultSeed: number): number {
  const override = process.env.LW_FUZZ_SEED;
  if (override === undefined || override === "") return defaultSeed;
  const seed = Number(override);
  if (!Number.isSafeInteger(seed)) throw new Error(`LW_FUZZ_SEED must be an integer, got ${JSON.stringify(override)}.`);
  return seed + defaultSeed;
}

const NAME_PARTS = ["notes", "a.md", "table.csv", "..", ".", "", "con", "NUL.txt", "lpt1", "aux .md", "con.txt.", "trailing. ", "  spaced  ", "Paper.TEX", "paper.tex",
  "研究说明.md", "αβγ.txt", "e\u0301.md", "tab\there", "ctl\u0001x", "a:b", "q?.txt", "<x>", "pipe|y", "star*.py", "delivery.json", "request.md", ".engine-lock",
  `${"x".repeat(99)} tail`, `${"y".repeat(90)}.abcdefghijklmnopqr stuff`, `${"z".repeat(140)}.md`, `${"w".repeat(100)}.`, "C:", "server\\share"];

/** An arbitrary file block name: deep paths, Unicode, case collisions, reserved and engine names, control characters, overlong parts (review of M3). */
export function arbitraryFileName(next: () => number): string {
  const pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const depth = 1 + Math.floor(next() * (next() < 0.1 ? 12 : 3));
  const parts: string[] = [];
  for (let index = 0; index < depth; index++) parts.push(pick(NAME_PARTS));
  const separator = next() < 0.2 ? "\\" : next() < 0.1 ? "//" : "/";
  return `${next() < 0.1 ? "/" : ""}${parts.join(separator)}`;
}

const MARKER_LINES = [
  "=== AP:RESEARCH-NOTE ===", "  ===ap : research note===  ", "=== AP:RESEARCH_NOTE ===", "=== AP:ISSUES-AND-REVISIONS ===", "=== ap:Issues & Revisions ===",
  "=== AP:TOOL-REQUESTS ===", "=== ap:tool requests ===", "=== AP:FILE notes/a.md ===", "=== AP:FILE ===", "=== AP:FILE ../../etc/passwd ===", "=== AP:FILE C:\\x\\y.txt ===",
  "=== AP:FILE delivery.json ===", "=== AP:MANUSCRIPT-FILE paper.tex ===", "=== AP:END-FILE ===", "==== AP:END_FILE ====", "=== AP:UNKNOWN ===", "== AP:FILE short ==",
  "text === AP:RESEARCH-NOTE ===", "=== AP:RESEARCH-NOTE === trailing",
];
const FENCES = ["```", "```python", "~~~", "````", "   ```json", "```` ```"];
const JSONISH = ["[]", "none", "None.", "[{\"tool\":\"read_file\",\"path\":\"a.txt\"}]", "{\"tool\":\"search\",\"query\":\"x\"}", "[{\"tool\":", "}", "null", "[1, 2,]",
  "[none]", "{N/A}", "[\"none\"]", "[{\"tool\":\"write_file\",\"path\":\"working/a.py\",\"content\":\"xs = [1, 2, ]\"},]", "[{\"tool\":\"list_files\"}] then some prose",
  "{“tool”: “read_file”, “path”: “b.txt”}", "[see above]"];
const ALPHABET = "abcdefghijklmnopqrstuvwxyz ABCDEFGHIJ 0123456789 .,;:=-_*#`~[]{}()\"'\\/<>|?\t 研究说明问题与修订 αβγ 𝛼𝛽 ∑∫ é ü";
const ENDINGS = ["\n", "\n", "\n", "\r\n", "\r"];

/** An arbitrary non-empty answer with at least one non-whitespace character, built from text, separators, fences and JSON-like lines. */
export function arbitraryAnswer(next: () => number): string {
  const pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const chars = [...ALPHABET];
  const lines: string[] = [];
  const count = 1 + Math.floor(next() * 30);
  for (let index = 0; index < count; index++) {
    const kind = next();
    if (kind < 0.04) lines.push(`=== AP:${next() < 0.2 ? "MANUSCRIPT-FILE" : "FILE"} ${arbitraryFileName(next)} ===`);
    else if (kind < 0.18) lines.push(pick(MARKER_LINES));
    else if (kind < 0.28) lines.push(pick(FENCES));
    else if (kind < 0.36) lines.push(pick(JSONISH));
    else {
      let line = "";
      const length = Math.floor(next() * 60);
      for (let char = 0; char < length; char++) line += pick(chars);
      lines.push(line);
    }
  }
  let text = "";
  for (const line of lines) text += line + (next() < 0.9 ? pick(ENDINGS) : "");
  if (next() < 0.3) text = text.replace(/[\r\n]+$/, "");
  return text.trim() ? text : `${text}x`;
}
