// What one manuscript PDF attempt compiles (implementation plan M13a item 2; charter 4, 6, 10.1; decisions D10, D11, D12, D16, D17).
// A manuscript-stage delivery that registered a manuscript (researchRecords.ts registeredManuscript: its manuscript files, or Manuscript
// Draft's stage body) has its own manuscript PDF beside its reading version. The files are read as they are now: the delivered bytes, or
// the user's later version of them (the edit chain of that delivery in run/edits.jsonl gives each file's version; decision D2 is the
// current manuscript's rule, this is the PDF of a stage's manuscript, whichever is current). Then, by plan.ts (decision D11):
//   REVTeX source: the manuscript files placed under their given names with the files their \input, \include, \includegraphics and
//   \bibliography name (revtexSource.ts; decision D17 refuses absolute, $ and .. paths), compiled as written with XeLaTeX and BibTeX
//   ("auto": when the first pass's .aux names a database; "never" when the files hold <job>.bbl and no \bibliography found its .bib, so
//   the author's .bbl is used). The task's author snapshot is not used (the source says who the authors are);
//   a Markdown manuscript: typeset by the article (article.ts) with the task's author snapshot as it is now (the latest
//   service/authors/authors-NNNN.json, copied into the attempt with its version and sha256; decision D11; a later snapshot does not
//   recompile anything by itself, decision D12) and its figures (figures.ts; decision D16), compiled without BibTeX.
// Nothing here writes: the queue (render/queue.ts) writes the attempt. A file that cannot be read, a main file that cannot be told, a
// refused path or a snapshot that cannot be typeset gives an error instead of a compile, with no figure embedded and no file placed
// (nothingCompiled); the delivery is never affected.
import { createHash } from "node:crypto";
import path from "node:path";
import { EDITS_PATH, latestEditIn, readEdits, readFailureText, type EditRecord } from "../../edits.js";
import { registeredManuscript } from "../../researchRecords.js";
import { stageDirectory, type StageId } from "../../stages.js";
import type { FileRunStore } from "../../store.js";
import { readFileRegistry, type RegisteredFile } from "../../userFiles.js";
import { MANUSCRIPT_RENDERER, markdownManuscriptPresentation, type ManuscriptAuthor } from "./article.js";
import { markdownFigures, notEmbedded, type FigureListEntry } from "./figures.js";
import { planManuscript, type ManuscriptFormat } from "./plan.js";
import { layoutManuscriptFiles, resolveTexReferences, type PlacedFile } from "./revtexSource.js";

/** service/authors: the task's author snapshots (service/tasks.ts AUTHORS_DIRECTORY; render/ does not import the service layer). */
export const AUTHOR_SNAPSHOT_DIRECTORY = "service/authors";
/** The compile name of a Markdown manuscript's TeX. */
export const MARKDOWN_MANUSCRIPT_TEX = "manuscript.tex";

/** The fields of a delivery record (commit.ts DeliveryRecord) a manuscript attempt reads. */
export interface ManuscriptDeliveryFacts {
  bodyPath: string; deliveredAt: string; manuscriptFiles?: string[]; fileSha256?: Record<string, string>;
  fileBlocks?: { path: string; givenName: string; manuscript: boolean; terminated: boolean }[];
}

/**
 * A file an attempt compiled (render/queue.ts PdfAttempt.inputs): its task path, size and sha256 as read; placedAs: its path in the
 * compile directory (null: read but not compiled, such as a .bib beside a Markdown manuscript); for a manuscript file, its given name,
 * its version in the delivery's edit chain (1 as delivered; null when run/edits.jsonl could not be read) and whether the bytes read are
 * that version's (false: an edit whose bytes are not written yet, or a change outside the application not registered yet).
 */
export interface ManuscriptInput {
  path: string; bytes: number; sha256: string; role: "manuscript_file" | "stage_body" | "task_file"; placedAs: string | null;
  givenName?: string | null; version?: number | null; asRegistered?: boolean | null;
}

/** The registered manuscript files of a delivery with the version each has now in the delivery's edit chain (null: run/edits.jsonl unreadable). */
export interface ManuscriptFileVersion { path: string; version: number | null }

export interface PreparedManuscript {
  format: ManuscriptFormat;
  /** The main file's task path (the .tex of REVTeX source, the Markdown file or stage body); null when there is none. */
  mainFile: string | null;
  /** What to compile (render/compile.ts CompileInput without the signal); null when there is an error. */
  compile: { tex: string; main: string; files: { path: string; bytes: Buffer }[]; bibtex: "auto" | "never" } | null;
  /** Every file read; when nothing is compiled (error), none is placed: placedAs is null. */
  inputs: ManuscriptInput[];
  manuscriptFiles: ManuscriptFileVersion[];
  /** The figure list; when nothing is compiled (error), none is embedded (nothingCompiled). */
  figures: FigureListEntry[];
  /** The author snapshot a Markdown manuscript is typeset with (its bytes are copied into the attempt); null for REVTeX or without one. */
  authorSnapshot: { path: string; version: number; sha256: string; bytes: Buffer } | null;
  /** The lines of the compile log's layout header (where each file is placed, and why under another name). */
  layout: string[];
  warnings: string[];
  /** Why nothing is compiled; null when compile is given. */
  error: string | null;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const UNCHANGED = "No PDF was made; the delivery and its files are unchanged.";
/** The reason of a figure that was ready to embed in an attempt that compiled nothing. */
export const NOTHING_COMPILED = "Not embedded: nothing was compiled.";

/**
 * An attempt that compiles nothing (a refused path, decision D17; an author snapshot that cannot be used or typeset; a manuscript that
 * cannot be typeset) embeds no figure and places no file (part B review fix: it recorded its figures as embedded and its inputs as
 * placed): each embedded figure becomes not_embedded with the reason NOTHING_COMPILED (its locator, path and source kept; a figure not
 * embedded keeps its own reason), and every input's placedAs is null.
 */
function nothingCompiled(prepared: PreparedManuscript): void {
  prepared.figures = prepared.figures.map(figure => (figure.status === "embedded"
    ? notEmbedded(figure.referenceId, figure.caption, figure.locator, NOTHING_COMPILED, figure.path, figure.source) : figure));
  for (const input of prepared.inputs) input.placedAs = null;
}

/** The version of each registered file in the delivery's edit chain (<stageId>@<deliveredAt>): its last change's, else 1. */
export function manuscriptFileVersions(files: readonly string[], stageId: StageId, deliveredAt: string, edits: readonly EditRecord[] | null): ManuscriptFileVersion[] {
  const scope = `${stageId}@${deliveredAt}`;
  return files.map(file => ({ path: file, version: edits ? (latestEditIn(edits, file, scope)?.version ?? 1) : null }));
}

/** The task's latest author snapshot (service/authors/authors-NNNN.json, the highest number), or null when it has none. Pure read. */
export async function latestAuthorSnapshot(store: FileRunStore): Promise<{ path: string; version: number; bytes: Buffer } | null> {
  const versions = (await store.list(AUTHOR_SNAPSHOT_DIRECTORY)).map(name => /^authors-(\d{4,})\.json$/.exec(name)?.[1]).filter((value): value is string => Boolean(value)).map(Number);
  if (!versions.length) return null;
  const version = Math.max(...versions);
  const snapshotPath = `${AUTHOR_SNAPSHOT_DIRECTORY}/authors-${String(version).padStart(4, "0")}.json`;
  return { path: snapshotPath, version, bytes: await store.readBytes(snapshotPath) };
}

/**
 * The attempt's compile for a stage's delivery (see the header), or null when the delivery registered no manuscript (nothing to make).
 * Pure read; never throws for the manuscript's own content.
 */
export async function prepareManuscript(store: FileRunStore, stageId: StageId, delivery: ManuscriptDeliveryFacts): Promise<PreparedManuscript | null> {
  const registered = registeredManuscript({ stageId, body: delivery.bodyPath, manuscriptFiles: Array.isArray(delivery.manuscriptFiles) ? delivery.manuscriptFiles : [] });
  if (!registered) return null;
  const warnings: string[] = [];
  const layout: string[] = [`--- manuscript layout (${MANUSCRIPT_RENDERER}; ${stageId}, delivered ${delivery.deliveredAt}) ---`];
  const prepared: PreparedManuscript = { format: "none", mainFile: null, compile: null, inputs: [], manuscriptFiles: [], figures: [], authorSnapshot: null, layout, warnings, error: null };
  const fail = (error: string): PreparedManuscript => { prepared.error = `${error} ${UNCHANGED}`; layout.push(`not compiled: ${error}`); nothingCompiled(prepared); return prepared; };

  let edits: EditRecord[] | null = null;
  try { edits = await readEdits(store); }
  catch (error) { warnings.push(`${EDITS_PATH} could not be read (${readFailureText(error, store.root)}), so whether the manuscript files were changed after their delivery is not known.`); }
  prepared.manuscriptFiles = manuscriptFileVersions(registered, stageId, delivery.deliveredAt, edits);
  const scope = `${stageId}@${delivery.deliveredAt}`;
  const blocks = Array.isArray(delivery.fileBlocks) ? delivery.fileBlocks : [];
  const files: { path: string; givenName: string | null; bytes: Buffer; name: string }[] = [];
  for (const [index, file] of registered.entries()) {
    let bytes: Buffer;
    try { bytes = await store.readBytes(file); }
    catch (error) { return fail(`The manuscript file ${file} could not be read (${readFailureText(error, store.root)}).`); }
    const givenName = blocks.find(block => block?.path === file)?.givenName ?? null;
    const last = edits ? latestEditIn(edits, file, scope) : null;
    const version = prepared.manuscriptFiles[index].version;
    const registeredSha = last ? last.sha256 : delivery.fileSha256?.[file] ?? null;
    const asRegistered = edits === null || registeredSha === null ? null : registeredSha === sha256(bytes);
    if (asRegistered === false)
      warnings.push(`${file}: the bytes read are not those of its registered version ${version} (an edit whose bytes are not written yet, or a change made outside the application that is not registered yet); the PDF is made from the bytes read.`);
    prepared.inputs.push({ path: file, bytes: bytes.length, sha256: sha256(bytes), role: file === delivery.bodyPath ? "stage_body" : "manuscript_file", placedAs: null, givenName, version, asRegistered });
    files.push({ path: file, givenName, bytes, name: givenName ?? path.posix.basename(file) });
  }
  const plan = planManuscript(files);
  if (plan.format === "none") return fail(`The main file of the manuscript cannot be told: ${plan.reason} (decision D11).`);
  prepared.format = plan.format;
  prepared.mainFile = plan.main.path;
  let registry: RegisteredFile[] | null = null;
  let registryUnreadable: string | null = null;
  try { registry = await readFileRegistry(store); } catch (error) { registryUnreadable = readFailureText(error, store.root); }

  if (plan.format === "markdown") {
    layout.push(`format: Markdown manuscript typeset by the application from ${plan.main.path} as ${MARKDOWN_MANUSCRIPT_TEX}; BibTeX: never`);
    layout.push("publication readiness: Manuscript draft. Publication readiness has not been established. This workflow notice is metadata, not manuscript body text.");
    for (const file of files) if (file !== plan.main) layout.push(`${file.path}: not used (a Markdown manuscript is typeset from its main file alone)`);
    const figures = await markdownFigures(store, plan.main.bytes.toString("utf8"), registry, registryUnreadable);
    prepared.figures = figures.figures;
    for (const figure of figures.figures) {
      if (figure.status === "embedded") layout.push(`${figure.path} -> ${figure.fileName} (figure ${JSON.stringify(figure.locator)})`);
      else warnings.push(`The image ${JSON.stringify(figure.locator)} was not embedded: ${figure.reason.replace(/^Not embedded: /, "")}`);
    }
    let snapshot: Awaited<ReturnType<typeof latestAuthorSnapshot>>;
    try { snapshot = await latestAuthorSnapshot(store); }
    catch (error) { return fail(`The task's author snapshot could not be read (${readFailureText(error, store.root)}).`); }
    let authors: ManuscriptAuthor[] = [];
    if (snapshot) {
      let parsed: unknown;
      try { parsed = JSON.parse(snapshot.bytes.toString("utf8")); } catch (error) { return fail(`The task's author snapshot ${snapshot.path} is not JSON (${error instanceof Error ? error.message : String(error)}).`); }
      const list = (parsed as { authors?: unknown } | null)?.authors;
      if (!Array.isArray(list)) return fail(`The task's author snapshot ${snapshot.path} has no list of authors.`);
      authors = list as ManuscriptAuthor[];
      prepared.authorSnapshot = { path: snapshot.path, version: snapshot.version, sha256: sha256(snapshot.bytes), bytes: snapshot.bytes };
      layout.push(`authors: the task's author snapshot version ${snapshot.version} (${snapshot.path}), copied as author-snapshot.json`);
    } else warnings.push(`The task has no author snapshot (${AUTHOR_SNAPSHOT_DIRECTORY}/); the manuscript is typeset without authors.`);
    let presentation: ReturnType<typeof markdownManuscriptPresentation>;
    try {
      presentation = markdownManuscriptPresentation(figures.text, authors, figures.figures.filter(figure => figure.status === "embedded")
        .map(figure => ({ referenceId: figure.referenceId, caption: figure.caption, status: "embedded", fileName: figure.fileName, reviewRole: null })));
      warnings.push(...presentation.warnings);
    } catch (error) { return fail(`The manuscript could not be typeset: ${error instanceof Error ? error.message : String(error)}`); }
    for (const input of prepared.inputs) if (input.path === plan.main.path) input.placedAs = MARKDOWN_MANUSCRIPT_TEX;
    for (const file of figures.files) {
      const figure = figures.figures.find(item => item.fileName === file.path)!;
      if (!prepared.inputs.some(input => input.placedAs === file.path))
        prepared.inputs.push({ path: figure.path!, bytes: file.bytes.length, sha256: sha256(file.bytes), role: "task_file", placedAs: file.path });
    }
    for (const asset of presentation.assets) layout.push(`built-in manuscript asset: ${asset.path} (sha256 ${sha256(asset.bytes)})`);
    prepared.compile = { tex: presentation.tex, main: MARKDOWN_MANUSCRIPT_TEX, files: [...figures.files, ...presentation.assets], bibtex: "never" };
    return prepared;
  }

  // REVTeX source, compiled as written (decision D11): the author snapshot is not used.
  const placed = layoutManuscriptFiles(files, `${stageDirectory(stageId)}/files`);
  const main = placed.find(file => file.path === plan.main.path)!.placedAs;
  const references = await resolveTexReferences(store, placed, main, registry, registryUnreadable);
  prepared.figures = references.figures;
  warnings.push(...references.warnings);
  const job = path.posix.join(path.posix.dirname(main), `${path.posix.parse(main).name}.bbl`).toLowerCase();
  const bibtex = placed.some(file => file.placedAs.toLowerCase() === job) && !references.bibliographyFound ? "never" : "auto";
  layout.push(`format: REVTeX source compiled as written; main file ${main} (${plan.main.path}); BibTeX: ${bibtex === "auto" ? "when the first pass's .aux names a database" : `never (the manuscript files hold ${path.posix.basename(job)} and no \\bibliography found its database)`}`);
  const all: PlacedFile[] = [...placed, ...references.added];
  for (const file of all) layout.push(`${file.path} -> ${file.placedAs}${file.note ? ` (${file.note})` : ""}`);
  for (const input of prepared.inputs) input.placedAs = placed.find(file => file.path === input.path)?.placedAs ?? null;
  for (const file of references.added) prepared.inputs.push({ path: file.path, bytes: file.bytes.length, sha256: sha256(file.bytes), role: "task_file", placedAs: file.placedAs });
  if (references.refused.length)
    return fail(`The manuscript names files by an absolute path, a path with $ (an environment variable) or a path with .. (${references.refused.join("; ")}); such files are not read (decision D17).`);
  if (references.localFailures.length)
    return fail(`An already-placed image cannot be used without changing the authored compile (decision D16): ${references.localFailures.join("; ")}.`);
  prepared.compile = { tex: "", main, files: all.map(file => ({ path: file.placedAs, bytes: file.bytes })), bibtex };
  return prepared;
}
