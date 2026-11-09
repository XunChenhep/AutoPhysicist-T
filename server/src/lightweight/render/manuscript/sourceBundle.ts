// The source bundle of a manuscript PDF attempt (implementation plan M13a item 2, "提供源文件包导出"; feature preservation FP-MS06; design R10;
// decisions D17, D29). A read-only ZIP of what the attempt compiled, from its directory (render/queue.ts): source/ (every byte the compile
// used, at the path it used: the main file, the other manuscript files under their given names, the task files they named, the figure
// copies), author-snapshot.json (the author snapshot a Markdown manuscript was typeset with), figures.json (the figure list), compile.log
// (the attempt's own log: the layout, then the compiler's output), and two files written here: README.txt (what the bundle is, the
// commands that compile it again, that a compile again is not promised to give the same bytes, and that the application's scan of
// author-written TeX is not a security boundary, decision D17) and manifest.json (each file of the bundle with its bytes and sha256, and
// the attempt's facts). Nothing is read from anywhere else, nothing is written, and the bundle of an attempt is the same bytes each time
// (entries in path order, the ZIP's fixed packaging time, no export time). There is no button for it on the page (FP-MS06; decision
// D29): the route GET …/pdf/:stageId/manuscript/:attemptId/source.zip and the read-only command tools/lightweight/export-manuscript-source.mts.
import { createHash } from "node:crypto";
import { createArchive } from "../../exports.js";
import { stageIndex, stageLabel, type StageId } from "../../stages.js";
import type { FileRunStore } from "../../store.js";
import type { PdfAttempt } from "../queue.js";

export interface SourceBundle { name: string; bytes: Buffer; sha256: string; files: number }

/** The most files a bundle lists from an attempt's directory (a manuscript with its named files is far below it). */
const BUNDLE_FILE_LIMIT = 5000;

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
/** One PowerShell argument: nonplain filenames are literal, including $, &, spaces and a single quote. */
const powershellArgument = (value: string) => /^[A-Za-z0-9_.-]+$/.test(value) ? value : `'${value.replaceAll("'", "''")}'`;

/** Every regular file below a task directory, in path order (links and other entries are named apart; the store refuses links). */
async function filesBelow(store: FileRunStore, directory: string, leftOut: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const name of await store.list(directory)) {
    const child = `${directory}/${name}`;
    let kind: Awaited<ReturnType<FileRunStore["pathKind"]>>;
    try { kind = await store.pathKind(child); } catch { leftOut.push(`${child}: not a regular file (a link or junction is not followed)`); continue; }
    if (kind === "directory") found.push(...await filesBelow(store, child, leftOut));
    else if (kind === "file") found.push(child);
    else if (kind !== "missing") leftOut.push(`${child}: not a regular file`);
    if (found.length > BUNDLE_FILE_LIMIT) throw new Error(`${directory} holds more than ${BUNDLE_FILE_LIMIT} files.`);
  }
  return found;
}

/** The README of a bundle (fixed sentences and the attempt's facts). */
function readme(input: { stageId: StageId; attempt: PdfAttempt; main: string; bibtex: boolean; renamed: string[]; leftOut: string[] }): string {
  const { attempt, main } = input;
  const directory = main.includes("/") ? main.slice(0, main.lastIndexOf("/")) : "";
  const mainName = main.slice(main.lastIndexOf("/") + 1);
  const job = mainName.replace(/\.tex$/i, "");
  const xelatex = `xelatex -no-shell-escape -interaction=nonstopmode -halt-on-error -file-line-error ${powershellArgument(mainName)}`;
  return [
    `Manuscript source of Stage ${String(stageIndex(input.stageId) + 1).padStart(2, "0")} ${stageLabel(input.stageId)}, attempt ${attempt.number} (${attempt.attemptId}).`,
    "Generated locally by the application from the files of that attempt; mechanical facts only. Nothing here was written or checked by a model.",
    "",
    attempt.format === "revtex" ? `REVTeX source compiled as written. Main file: source/${main} (from ${attempt.mainFile}).`
      : `A Markdown manuscript (${attempt.mainFile}) typeset by the application (${attempt.renderer}) as source/${main}${attempt.authorSnapshot ? `, with the task's author snapshot version ${attempt.authorSnapshot.version} (author-snapshot.json)` : ""}.`,
    `The attempt ended as: ${attempt.status}${attempt.completedAt ? ` (${attempt.completedAt})` : ""}.`,
    "",
    `To compile it again (TeX Live with XeLaTeX${input.bibtex ? " and BibTeX" : ""}), using PowerShell, in the directory source/${directory}:`,
    `  ${xelatex}`,
    ...(input.bibtex ? [`  bibtex ${powershellArgument(job)}`] : []),
    `  ${xelatex}`,
    ...(input.bibtex ? [`  ${xelatex}`] : []),
    ...(input.bibtex ? [`The application runs BibTeX when ${job}.aux names a bibliography database (\\bibdata).`] : []),
    "Compiling again is not promised to give the same bytes: a PDF records when it was made, and other TeX installations, versions and fonts may lay it out otherwise.",
    "",
    "source/ holds every byte the compile used, at the path it used. manifest.json lists every file of this bundle with its bytes and sha256, and the task file each source file is a copy of.",
    ...(input.renamed.length ? ["Placed under another name than its manuscript-file block gave (the compile log says why):", ...input.renamed.map(line => `  ${line}`)] : []),
    ...(input.leftOut.length ? ["Not in this bundle:", ...input.leftOut.map(line => `  ${line}`)] : []),
    "",
    "TeX written by an author can read files of the computer it runs on. Before a compile the application scans the manuscript files (but a .bib or .bbl), and every",
    "file an \\input or \\include in them names, for \\input, \\include, \\includegraphics",
    "and \\bibliography with a name in braces, and for \\input followed by a name without braces (double quotes left out), and refuses a name that is an absolute path,",
    "starts with ~, holds a $ (an environment variable) or has a .. part (decision D17). But this mechanical scan is not a security boundary: it reads nothing else, so",
    "a name made by a macro or \\csname, a catcode change, every other command that reads a file (\\@@input after \\makeatletter, \\openin, a package's",
    "\\lstinputlisting or \\verbatiminput, say), and a .bib or .bbl that no \\input names (a .bib field is copied into the .bbl TeX reads) go around it.",
    "",
  ].join("\n");
}

/**
 * The bundle of one attempt of a stage's manuscript PDF. directory: the manuscript PDF's directory in the task (presentations/NN-<stage>/manuscript,
 * or under inherited/ for a stage a linked run inherited), whose paths the attempt (as given) names. Pure read. An attempt that compiled
 * nothing (its main file could not be told, say) has no bundle: the answer says why.
 */
export async function manuscriptSourceBundle(store: FileRunStore, input: { taskId: string; stageId: StageId; attempt: PdfAttempt; directory: string }): Promise<SourceBundle | { problem: string }> {
  const { attempt, stageId } = input;
  const folder = `${input.directory}/${attempt.attemptId}`;
  const sourceDirectory = attempt.sourceDirectory;
  if (!sourceDirectory || !attempt.texPath || !sourceDirectory.startsWith(`${folder}/`))
    return { problem: `Attempt ${attempt.number} (${attempt.attemptId}) compiled nothing${attempt.error ? ` (${attempt.error})` : ""}, so it has no source bundle.` };
  const leftOut: string[] = [];
  const sources = await filesBelow(store, sourceDirectory, leftOut);
  const besides = ["author-snapshot.json", "figures.json", "compile.log"].map(name => `${folder}/${name}`);
  const present: string[] = [];
  for (const file of besides) if (await store.pathKind(file).catch(() => "missing") === "file") present.push(file);
  // A short top directory (the stage number and the attempt's number; the attempt id is in the manifest): TeX's tools on Windows stop at
  // the path length limit, and a figure copy's name alone has 75 characters.
  const prefix = `${String(stageIndex(stageId) + 1).padStart(2, "0")}-manuscript-attempt-${attempt.number}`;
  const entries: { path: string; bytes: Buffer }[] = [];
  const listed: { path: string; bytes: number; sha256: string; copyOf?: string | null }[] = [];
  for (const file of [...sources, ...present]) {
    const bytes = await store.readBytes(file);
    const inBundle = file.slice(folder.length + 1);
    entries.push({ path: `${prefix}/${inBundle}`, bytes });
    const placed = inBundle.startsWith("source/") ? inBundle.slice("source/".length) : null;
    listed.push({ path: inBundle, bytes: bytes.length, sha256: sha256(bytes), ...(placed !== null ? { copyOf: attempt.inputs.find(item => item.placedAs === placed)?.path ?? null } : {}) });
  }
  const recorded = attempt.inputs.filter(item => item.placedAs);
  for (const item of recorded) if (!sources.includes(`${sourceDirectory}/${item.placedAs}`)) leftOut.push(`source/${item.placedAs} (a copy of ${item.path}): the attempt recorded it, but it is not in ${sourceDirectory}`);
  const main = attempt.texPath.slice(sourceDirectory.length + 1);
  const bibtex = attempt.bibtex === "auto";
  const renamed = attempt.inputs.filter(item => item.givenName && item.placedAs && item.placedAs !== item.givenName.replaceAll("\\", "/").replace(/^\.\//, ""))
    .map(item => `${item.path}: given as ${JSON.stringify(item.givenName)}, placed as source/${item.placedAs}`);
  const manifest = {
    schemaVersion: 1, kind: "lightweight-manuscript-source", taskId: input.taskId, stageId, attemptId: attempt.attemptId, attemptNumber: attempt.number,
    renderer: attempt.renderer, status: attempt.status, format: attempt.format ?? null, mainFile: attempt.mainFile ?? null, main: `source/${main}`,
    bibtex: bibtex ? "when the first pass's .aux names a database" : "never", authorSnapshot: attempt.authorSnapshot ?? null,
    inputs: attempt.inputs, files: listed, leftOut,
    ...(attempt.technicalRescue ? { technicalRescue: attempt.technicalRescue } : {}),
  };
  entries.push({ path: `${prefix}/README.txt`, bytes: Buffer.from(readme({ stageId, attempt, main, bibtex, renamed, leftOut }), "utf8") });
  entries.push({ path: `${prefix}/manifest.json`, bytes: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8") });
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const bytes = createArchive(entries);
  return { name: `${prefix}.zip`, bytes, sha256: sha256(bytes), files: entries.length };
}
