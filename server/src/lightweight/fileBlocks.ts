// File blocks of a delivery (implementation plan M3 item 2). A block is never rejected: its name is
// made safe and placed inside the stage's files/ directory, a repeated name or an engine file name
// gets a number, nothing already saved is overwritten, and the name given is kept in the delivery
// notes (registry: file-name-normalization).
import path from "node:path";
import { isEngineLockName, isEngineTemporaryName } from "./toolRequests.js";

/** Names of files the engine writes; a file block with one of these names is numbered. */
export const ENGINE_FILE_NAMES: ReadonlySet<string> = new Set([
  "task.json", "control.json", "state.json", "rounds.json", "registry.json", "events.jsonl", "activity.jsonl",
  "current-research.md", "user-goal.md", "user-goal.json", "revision-record.md", "revision-record-index.jsonl", "anchor-research-note.md",
  "request.md", "inputs.json", "meta.json", "answer.txt", "partial-answer.txt", "tool-round.json", "outside-text.md",
  "delivery.json", "body.md", "research-note.md", "issues-and-revisions.md", "answer-spliced.txt",
]);

const WINDOWS_INVALID = /[<>:"|?*]/g;
/** Control characters (U+0000-U+001F, U+007F) are not allowed in Windows file names either. */
const withoutControls = (text: string) => [...text].map(char => (char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f ? "_" : char)).join("");
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const MAX_PART = 100;
const MAX_DEPTH = 8;

export interface NameResult { name: string; changes: string[] }

/** A safe relative name (forward slashes) for the name given after a file separator. */
export function sanitizeFileName(given: string): NameResult {
  const changes: string[] = [];
  let text = given.trim();
  const quoted = /^(["'`])([\s\S]*)\1$/.exec(text);
  if (quoted) { text = quoted[2].trim(); changes.push("surrounding quotes removed"); }
  if (text.includes("\\")) { text = text.replaceAll("\\", "/"); changes.push("backslashes read as /"); }
  if (/^[a-zA-Z]:/.test(text)) { text = text.slice(2); changes.push("drive letter removed"); }
  const raw = text.split("/");
  const parts: string[] = [];
  for (const part of raw) {
    if (part === "" || part === ".") continue;
    if (part === "..") { changes.push("`..` segment removed"); continue; }
    let safe = withoutControls(part).replace(WINDOWS_INVALID, "_");
    if (safe !== part) changes.push("characters not allowed in file names replaced by _");
    // Shortening comes first, then the end of the part is cleaned: a cut can leave a trailing dot or
    // space (which the task store refuses), and cleaning can leave a reserved device name.
    if (safe.length > MAX_PART) {
      const extension = path.posix.extname(safe).slice(0, 20);
      safe = `${safe.slice(0, MAX_PART - extension.length)}${extension}`;
      changes.push(`name part shortened to ${MAX_PART} characters`);
    }
    const trimmed = safe.replace(/[. ]+$/, "");
    if (trimmed !== safe) { changes.push("trailing dots or spaces removed"); safe = trimmed; }
    if (!safe) continue;
    if (RESERVED_NAME.test(safe) || isEngineLockName(safe) || isEngineTemporaryName(safe)) { safe = `_${safe}`; changes.push("reserved name prefixed with _"); }
    parts.push(safe);
  }
  if (raw.length > 1 && (text.startsWith("/") || raw.some(part => part === ""))) changes.push("leading or repeated slashes removed");
  if (parts.length > MAX_DEPTH) { parts.splice(0, parts.length - MAX_DEPTH); changes.push(`directory depth limited to ${MAX_DEPTH}`); }
  if (!parts.length) { changes.push(given.trim() ? "no usable name left; a generated name is used" : "no name given; a generated name is used"); return { name: "unnamed-file", changes: [...new Set(changes)] }; }
  return { name: parts.join("/"), changes: [...new Set(changes)] };
}

export interface PlannedFile {
  /** Name inside files/ (forward slashes). */
  name: string;
  givenName: string;
  manuscript: boolean;
  changes: string[];
}

/** A name part with a number added before its extension: table.csv -> table-2.csv, dir -> dir-2. */
function numberedPart(part: string, number: number): string {
  const extension = path.posix.extname(part);
  const stem = extension && extension !== part ? part.slice(0, -extension.length) : part;
  return `${stem}-${number}${extension && extension !== part ? extension : ""}`;
}

/**
 * Plans the names of the file blocks of one answer: safe names, no two blocks on the same path or
 * on each other's directories (case-insensitive, as on Windows), and no engine file name.
 * `taken(name)` reports names that cannot be used as a file on disk (a directory, or a file with
 * other content, never overwritten); `directoryTaken(prefix)` reports directory names that cannot be
 * used as a directory (a file is there). Both receive lower-case names. Numbers are handed out per
 * name family, so every candidate is tried once: planning is linear in the number of blocks and
 * conflicts, and a name is always found.
 */
export function planFileNames(blocks: readonly { givenName: string; manuscript: boolean }[], taken: (name: string) => boolean = () => false,
  directoryTaken: (prefix: string) => boolean = () => false): PlannedFile[] {
  const files = new Set<string>();
  const directories = new Set<string>();
  const nextNumber = new Map<string, number>();
  /** The index of the name part that must change, or null when the name is free. */
  const conflict = (candidate: string): number | null => {
    const parts = candidate.toLowerCase().split("/");
    for (let depth = 1; depth < parts.length; depth++) {
      const prefix = parts.slice(0, depth).join("/");
      if (files.has(prefix) || directoryTaken(prefix)) return depth - 1;
    }
    const last = parts.length - 1;
    const whole = parts.join("/");
    if (files.has(whole) || directories.has(whole) || ENGINE_FILE_NAMES.has(parts[last]) || taken(whole)) return last;
    return null;
  };
  return blocks.map(block => {
    const { name, changes } = sanitizeFileName(block.givenName);
    const reasons = [...changes];
    const originals = name.split("/");
    const parts = [...originals];
    let index = conflict(name);
    if (index !== null) reasons.push(ENGINE_FILE_NAMES.has(parts.at(-1)!.toLowerCase()) ? "the name of an engine file is numbered"
      : "the name repeats another file block or a file or directory already saved (or one of its directories); a number was added");
    while (index !== null) {
      const family = `${parts.slice(0, index).join("/")}/${originals[index]}`.toLowerCase();
      const number = nextNumber.get(family) ?? 2;
      nextNumber.set(family, number + 1);
      parts[index] = numberedPart(originals[index], number);
      for (let deeper = index + 1; deeper < parts.length; deeper++) parts[deeper] = originals[deeper];
      index = conflict(parts.join("/"));
    }
    const candidate = parts.join("/");
    const lower = candidate.toLowerCase();
    files.add(lower);
    const pieces = lower.split("/");
    for (let depth = 1; depth < pieces.length; depth++) directories.add(pieces.slice(0, depth).join("/"));
    return { name: candidate, givenName: block.givenName, manuscript: block.manuscript, changes: reasons };
  });
}
