// The files of a REVTeX manuscript in its compile directory (implementation plan M13a item 2; decisions D11, D16, D17). REVTeX source is
// compiled as written: nothing in it is changed, and the application adds no author information (decision D11). Two mechanical steps:
//   layout: each manuscript file is placed under the name its block gave (delivery.json fileBlocks[].givenName), so that \input{sec/intro}
//     and \bibliography{refs} find it although the engine saved it under another name (planFileNames numbers a name already taken, say
//     refs.bib as refs-2.bib, and makes names safe); a given name that is not a safe relative path, or that another file of the
//     manuscript already takes, falls back to the saved name (and then to a numbered one). Every placement under another name than given
//     is said in the compile log and the source bundle's manifest;
//   references: the targets of \includegraphics, \input, \include and \bibliography (comments left out; a braced name, and also TeX's
//     own \input <name> without braces; double quotes left out, as XeTeX leaves them out of a file name) in every placed manuscript file
//     but a .bib or .bbl (a .sty, .cls, .def, .clo or .ltx among them is read by TeX as well; part B review fix: only the .tex files
//     were read), and in every file an \input or \include names (whatever its extension, a .bbl too) are
//     looked for first among the manuscript files (relative to the main file's directory, where the passes run) and then in this task
//     (the same path from the task root, a file of this task by the tools' rule, checkToolPath: since M13a not under final/ or a
//     manuscript PDF attempt either); a task file found is copied to that path in the compile directory. Without an extension
//     \includegraphics tries .pdf, .png and .jpg, \input and \include .tex and then the name as written, \bibliography .bib. A target that is found nowhere is not made up: the compile goes on without it (TeX says
//     what it misses) and a warning names it. A figure must be a PNG or JPEG (checked as figures.ts checks one) or a PDF (its %PDF-
//     header), within the bounds of figures.ts, whether already placed or newly found. An invalid already-placed image fails only
//     the local PDF attempt: dropping it would change the author's compile, while leaving it in would evade these bounds.
// Decision D17 (B): such a target written as an absolute path (or with a leading ~), with a $ (kpathsea puts an environment variable's
// value there, measured) or with a .. part is refused: no file is compiled, and the attempt says which. The scan reads only these four
// commands in these forms, in those files. A name made by a macro or \csname, a catcode change, every other command that reads a file
// (\@@input after \makeatletter, \openin, a package's \lstinputlisting or \verbatiminput, say), and a .bib or .bbl no \input names (a
// .bib field is copied into the .bbl that TeX reads) go around it, and TeX can read files of the computer by itself (openin_any=p does
// not stop XeLaTeX, measured). It is not a security boundary (runtime-defaults.md, the source bundle's README, the local part of the
// Final Report): what TeX reads goes into the local PDF and its compile log. The application puts neither into a model's request, and
// the file tools neither list nor open a manuscript PDF attempt (toolRequests.ts isLocalOnlyPath; M13a, the coordinator's ruling on
// part D's N21); a program run with the python tool is not sandboxed (tools/python.ts) and can read them, as any file of the computer.
import path from "node:path";
import { isCompilePath } from "../compile.js";
import type { FileRunStore } from "../../store.js";
import type { RegisteredFile } from "../../userFiles.js";
import { embedded, FIGURE_BYTE_LIMIT, FigureBudget, manuscriptImageInfo, notEmbedded, readNamedTaskFile, taskFileSource, type FigureListEntry } from "./figures.js";

/** A file in the compile directory: where it is placed, the task file it is a copy of, and why it is there. */
export interface PlacedFile {
  placedAs: string;
  path: string;
  bytes: Buffer;
  role: "manuscript_file" | "task_file";
  /** The name the manuscript-file block gave (manuscript files); null for a task file. */
  givenName: string | null;
  /** Why it is placed under another name than given, or which command named it (a task file). */
  note: string | null;
}

/** The most task files the references of one manuscript copy into its compile directory. */
export const REFERENCED_FILE_LIMIT = 200;

/** A name given to a block as a compile path: backslashes as slashes, a leading ./ and empty parts left out. */
function givenPath(name: string): string {
  return name.replaceAll("\\", "/").split("/").filter(part => part !== "" && part !== ".").join("/");
}

/** Names taken in a compile directory, compared without regard to case (as on Windows), files and their directories apart. */
class Names {
  private readonly files = new Set<string>();
  private readonly directories = new Set<string>();
  free(name: string): boolean {
    const parts = name.toLowerCase().split("/");
    if (this.files.has(parts.join("/")) || this.directories.has(parts.join("/"))) return false;
    for (let depth = 1; depth < parts.length; depth++) if (this.files.has(parts.slice(0, depth).join("/"))) return false;
    return true;
  }
  take(name: string): void {
    const parts = name.toLowerCase().split("/");
    this.files.add(parts.join("/"));
    for (let depth = 1; depth < parts.length; depth++) this.directories.add(parts.slice(0, depth).join("/"));
  }
  has(name: string): boolean { return this.files.has(name.toLowerCase()); }
}

/**
 * Places the manuscript files (in their delivery's order) under their given names, else their saved names (the path below
 * filesDirectory), else a numbered name; a stage body keeps its file name.
 */
export function layoutManuscriptFiles(files: readonly { path: string; givenName: string | null; bytes: Buffer }[], filesDirectory: string): PlacedFile[] {
  const names = new Names();
  return files.map(file => {
    const saved = file.path.startsWith(`${filesDirectory}/`) ? file.path.slice(filesDirectory.length + 1) : path.posix.basename(file.path);
    const given = file.givenName === null ? null : givenPath(file.givenName);
    let placedAs: string;
    let note: string | null = null;
    if (given !== null && isCompilePath(given) && names.free(given)) placedAs = given;
    else {
      const why = given === null ? null : !isCompilePath(given) ? "the given name is not a safe relative path" : "another manuscript file takes the given name";
      placedAs = saved;
      for (let number = 2; !(isCompilePath(placedAs) && names.free(placedAs)); number++) {
        const parsed = path.posix.parse(saved);
        placedAs = `${parsed.dir ? `${parsed.dir}/` : ""}${parsed.name}-${number}${parsed.ext}`;
        if (number > 999) throw new Error(`No compile name could be found for ${file.path}.`);
      }
      if (why) note = `given as ${JSON.stringify(file.givenName)}; placed as ${placedAs} (${why})`;
      else if (placedAs !== saved) note = `placed as ${placedAs} (its saved name is taken)`;
    }
    names.take(placedAs);
    return { placedAs, path: file.path, bytes: file.bytes, role: "manuscript_file", givenName: file.givenName, note };
  });
}

export type TexCommand = "includegraphics" | "input" | "include" | "bibliography";
/** A target as TeX reads the name (double quotes left out), and the command as written (for messages: \input{…}, or \input <name>). */
export interface TexReference { command: TexCommand; target: string; written: string }

/** A file name as XeTeX reads it: every double quote left out (a quote only lets the name hold spaces), trimmed. */
const unquoted = (name: string) => name.replaceAll("\"", "").trim();

/** A line of TeX without its comment: from the first % that is not escaped (an odd number of backslashes before it) on. */
function withoutComment(line: string): string {
  for (let index = 0; index < line.length; index++) {
    if (line[index] !== "%") continue;
    let backslashes = 0;
    for (let before = index - 1; before >= 0 && line[before] === "\\"; before--) backslashes++;
    if (backslashes % 2 === 0) return line.slice(0, index);
  }
  return line;
}

/**
 * The targets of \includegraphics, \input, \include and \bibliography in a TeX text (outside comments), in order; a \bibliography gives
 * each of its names. A braced name of each, and TeX's own form \input <name> that LaTeX's \input reads when no { follows (the name up
 * to a space, a brace, a % or a backslash; a "…" part, spaces and all, belongs to it). The target leaves out the double quotes.
 */
export function texReferences(text: string): TexReference[] {
  const source = text.replace(/\r\n?/g, "\n").split("\n").map(withoutComment).join("\n");
  const found: { index: number; reference: TexReference }[] = [];
  const add = (index: number, command: TexCommand, name: string, written: string) => { found.push({ index, reference: { command, target: unquoted(name), written } }); };
  for (const match of source.matchAll(/\\includegraphics\s*\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/g)) add(match.index!, "includegraphics", match[1], `\\includegraphics{${match[1].trim()}}`);
  for (const match of source.matchAll(/\\(input|include)\s*\{([^{}]*)\}/g)) add(match.index!, match[1] as TexCommand, match[2], `\\${match[1]}{${match[2].trim()}}`);
  for (const match of source.matchAll(/\\input(?![A-Za-z@])\s*((?:"[^"\n]*"?|[^\s{}%\\"])+)/g)) add(match.index!, "input", match[1], `\\input ${match[1]}`);
  for (const match of source.matchAll(/\\bibliography\s*\{([^{}]*)\}/g))
    for (const name of match[1].split(",")) if (name.trim()) add(match.index!, "bibliography", name, `\\bibliography{${name.trim()}}`);
  return found.sort((a, b) => a.index - b.index).map(item => item.reference);
}

/**
 * Decision D17 (B): a target (its double quotes left out) written as an absolute path (a leading /, a drive letter, a network path
 * \\server, a home ~), with a $ anywhere (kpathsea puts the value of an environment variable there: \input{$VAR/x} read a file outside
 * the compile directory, measured), or with a .. part (between / or \). A leading \ followed by a name is a TeX macro, not a path:
 * written with a macro, it is not looked for at all.
 */
export function unsafeTarget(target: string): boolean {
  const name = unquoted(target);
  return /^[/~]/.test(name) || /^[A-Za-z]:/.test(name) || /^\\\\/.test(name) || name.includes("$") || name.split(/[\\/]/).some(part => part === "..");
}

/** The names TeX would try for a target (decision D16 for graphics), in order. */
function candidates(reference: TexReference): string[] {
  const { target } = reference;
  const extension = path.posix.extname(target).toLowerCase();
  if (reference.command === "includegraphics") return extension ? [target] : [".pdf", ".png", ".jpg"].map(item => `${target}${item}`);
  if (reference.command === "bibliography") return [extension === ".bib" ? target : `${target}.bib`];
  return extension === ".tex" ? [target] : [`${target}.tex`, target];
}

const IMAGE_EXTENSIONS = /\.(?:pdf|png|jpe?g)$/i;
/** Manuscript files the scan does not read unless an \input or \include names them: BibTeX's database and its output. */
const NOT_SCANNED = /\.(?:bib|bbl)$/i;
/** The commands whose target TeX reads as TeX (so the file is scanned in turn); \includegraphics and \bibliography name an image or a database. */
const readsTex = (command: TexCommand) => command === "input" || command === "include";

/** Decision D16: the same mechanical format/size checks and shared byte budget for every image, already placed or newly found. */
function checkedFigure(name: string, bytes: Buffer, budget: FigureBudget):
  { info: { mediaType: FigureListEntry["mediaType"]; width: number | null; height: number | null } } | { problem: string } {
  if (bytes.length > FIGURE_BYTE_LIMIT) return { problem: `it has ${bytes.length} bytes, more than the ${FIGURE_BYTE_LIMIT} bytes one file may have here` };
  if (!IMAGE_EXTENSIONS.test(name)) return { problem: "only PNG, JPEG and PDF images are placed" };
  let info: { mediaType: FigureListEntry["mediaType"]; width: number | null; height: number | null };
  if (/\.pdf$/i.test(name)) {
    if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") return { problem: "it is not a PDF (no %PDF- header)" };
    info = { mediaType: "application/pdf", width: null, height: null };
  } else {
    try { const image = manuscriptImageInfo(bytes); info = { mediaType: image.mediaType, width: image.width, height: image.height }; }
    catch (error) { return { problem: `it is not a complete PNG or JPEG image (${error instanceof Error ? error.message : String(error)})` }; }
  }
  const problem = budget.take(bytes);
  return problem ? { problem } : { info };
}

export interface ResolvedReferences {
  /** The task files copied into the compile directory. */
  added: PlacedFile[];
  figures: FigureListEntry[];
  /** Decision D17: the commands refused (an absolute path, a $ or a .. part), as written: "\\input{…} in <file>" or "\\input <name> in <file>". */
  refused: string[];
  /** Decision D16: already-placed images that cannot be used; the local PDF must fail rather than drop or compile their authored bytes. */
  localFailures: string[];
  warnings: string[];
  /** Whether a \bibliography found its database. */
  bibliographyFound: boolean;
}

/**
 * Looks for the targets of the placed manuscript files but a .bib or .bbl, and of every file an \input or \include of theirs names (a
 * manuscript file or a task file it brings in, in turn): see the header. Pure read of the task. main: the main file's compile path (its
 * directory is where the passes run).
 */
export async function resolveTexReferences(store: FileRunStore, placed: readonly PlacedFile[], main: string, registry: readonly RegisteredFile[] | null,
  registryUnreadable: string | null): Promise<ResolvedReferences> {
  const base = path.posix.dirname(main);
  const inBase = (name: string) => (base === "." ? name : `${base}/${name}`);
  const names = new Names();
  for (const file of placed) names.take(file.placedAs);
  const byPath = new Map(placed.map(file => [file.placedAs.toLowerCase(), file]));
  const result: ResolvedReferences = { added: [], figures: [], refused: [], localFailures: [], warnings: [], bibliographyFound: false };
  const budget = new FigureBudget();
  // The files scanned, in order: each once (part B review fix: the .tex files alone were scanned, so a .sty of the manuscript, or a
  // file \input named without the .tex extension, went around decision D17's scan).
  const queue: PlacedFile[] = [];
  const scanned = new Set<string>();
  const scan = (file: PlacedFile) => { if (!scanned.has(file.placedAs.toLowerCase())) { scanned.add(file.placedAs.toLowerCase()); queue.push(file); } };
  for (const file of placed) if (!NOT_SCANNED.test(file.placedAs)) scan(file);
  const handled = new Set<string>();
  for (let index = 0; index < queue.length; index++) {
    const file = queue[index];
    for (const reference of texReferences(file.bytes.toString("utf8"))) {
      const { written } = reference;
      if (!reference.target) continue;
      if (unsafeTarget(reference.target)) { result.refused.push(`${written} in ${file.placedAs}`); continue; }
      const key = `${reference.command === "includegraphics" ? "graphics" : reference.command === "bibliography" ? "bib" : "tex"} ${reference.target}`;
      if (handled.has(key)) continue;
      handled.add(key);
      const figureId = `figure-${result.figures.length + 1}`;
      const caption = `${written} in ${file.placedAs}`;
      if (/[\\#]/.test(reference.target)) {
        result.warnings.push(`${written} in ${file.placedAs} is written with a macro or parameter; the application did not look for it.`);
        if (reference.command === "includegraphics") result.figures.push(notEmbedded(figureId, caption, reference.target, "Not looked for: the path is written with a macro or parameter."));
        continue;
      }
      // Among the manuscript files (and the task files already placed), relative to the main file's directory.
      const tried = candidates(reference);
      const known = tried.map(name => byPath.get(path.posix.normalize(inBase(name)).toLowerCase())).find(item => item !== undefined);
      if (known) {
        if (reference.command === "bibliography") result.bibliographyFound = true;
        if (reference.command === "includegraphics") {
          const source = known.role === "manuscript_file" ? { kind: "manuscript_file" as const } : taskFileSource(registry, known.path, known.bytes, registryUnreadable);
          const checked = checkedFigure(known.placedAs, known.bytes, budget);
          if ("problem" in checked) {
            result.localFailures.push(`${written} in ${file.placedAs}: already-placed image ${known.path} cannot be used (${checked.problem})`);
            result.figures.push(notEmbedded(figureId, caption, reference.target, `Not embedded: ${checked.problem}.`, known.path, source));
          } else result.figures.push(embedded(figureId, caption, reference.target, { path: known.path, fileName: known.placedAs, bytes: known.bytes, ...checked.info, source }));
        }
        // A manuscript file TeX reads by \input or \include is scanned whatever its name (a .bbl too).
        if (readsTex(reference.command)) scan(known);
        continue;
      }
      // In the task, from its root.
      if (result.added.length >= REFERENCED_FILE_LIMIT) {
        result.warnings.push(`${written} in ${file.placedAs}: more than ${REFERENCED_FILE_LIMIT} task files are named, so it was not looked for.`);
        if (reference.command === "includegraphics") result.figures.push(notEmbedded(figureId, caption, reference.target, `Not looked for: more than ${REFERENCED_FILE_LIMIT} task files are named.`));
        continue;
      }
      let found: { name: string; path: string; bytes: Buffer } | null = null;
      const problems: string[] = [];
      for (const name of tried) {
        const read = await readNamedTaskFile(store, name, FIGURE_BYTE_LIMIT);
        if ("missing" in read) continue;
        if ("problem" in read) { problems.push(`${name}: ${read.problem}`); continue; }
        found = { name, ...read };
        break;
      }
      if (!found) {
        const why = problems.length ? problems.join("; ") : `no ${tried.join(", no ")} among the manuscript files or in this task`;
        result.warnings.push(`${written} in ${file.placedAs} names a file that was not supplied (${why}); TeX goes on without it.`);
        if (reference.command === "includegraphics") result.figures.push(notEmbedded(figureId, caption, reference.target, `Not supplied: ${why}.`));
        continue;
      }
      const placedAs = path.posix.normalize(inBase(found.name));
      if (!isCompilePath(placedAs) || !names.free(placedAs)) {
        result.warnings.push(`${written} in ${file.placedAs}: ${found.path} could not be placed at ${placedAs} in the compile directory (another file or directory has that name); TeX goes on without it.`);
        if (reference.command === "includegraphics") result.figures.push(notEmbedded(figureId, caption, reference.target, `Not placed: ${placedAs} is taken in the compile directory.`, found.path));
        continue;
      }
      const source = taskFileSource(registry, found.path, found.bytes, registryUnreadable);
      if (reference.command === "includegraphics") {
        const checked = checkedFigure(found.name, found.bytes, budget);
        if ("problem" in checked) {
          result.warnings.push(`${written} in ${file.placedAs}: ${found.path} was not placed (${checked.problem}); TeX goes on without it.`);
          result.figures.push(notEmbedded(figureId, caption, reference.target, `Not placed: ${checked.problem}.`, found.path, source));
          continue;
        }
        result.figures.push(embedded(figureId, caption, reference.target, { path: found.path, fileName: placedAs, bytes: found.bytes, ...checked.info, source }));
      }
      if (reference.command === "bibliography") result.bibliographyFound = true;
      const added: PlacedFile = { placedAs, path: found.path, bytes: found.bytes, role: "task_file", givenName: null, note: `named by ${written} in ${file.placedAs}` };
      names.take(placedAs);
      byPath.set(placedAs.toLowerCase(), added);
      result.added.push(added);
      if (readsTex(reference.command)) scan(added);
    }
  }
  return result;
}

