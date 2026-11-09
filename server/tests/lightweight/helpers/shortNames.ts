// Short 8.3 names (post-M8 sweep review, M7-14). A Windows volume with 8.3 name generation on gives a file a second, short
// name in its directory (the first six valid characters of the name without its leading dots, "~1", and the first three of
// its extension), which the file system resolves to the file itself; the request checks cannot tell such a name from any
// other. The tests that the engine's lock and temporary files are not reached through one need the name the volume really
// gave: a candidate counts only when the file system resolves it to the file. Where the volume gives none (8.3 generation
// off, a hashed name after several alike, another platform) there is no such alias, and the caller skips.
import { realpathSync } from "node:fs";
import path from "node:path";

/** The short 8.3 name the volume gave `longName` in `directory`, or null where it gave none that the usual rule predicts. */
export function shortNameOf(directory: string, longName: string): string | null {
  if (process.platform !== "win32") return null;
  const trimmed = longName.replace(/^\.+/, "");
  const dot = trimmed.lastIndexOf(".");
  const [base, extension] = dot > 0 ? [trimmed.slice(0, dot), trimmed.slice(dot + 1)] : [trimmed, ""];
  const valid = (text: string) => text.toUpperCase().replace(/[.\s+,;=[\]]/g, "");
  const stem = valid(base).slice(0, 6);
  const suffix = valid(extension).slice(0, 3);
  for (let number = 1; number <= 4; number++) {
    const candidate = `${stem}~${number}${suffix ? `.${suffix}` : ""}`;
    try { if (path.basename(realpathSync.native(path.join(directory, candidate))) === longName) return candidate; }
    catch { /* no file answers to this candidate */ }
  }
  return null;
}
