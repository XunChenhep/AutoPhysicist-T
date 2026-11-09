import { createHash } from "node:crypto";
import type { V4PresentationReceipt } from "./presentation.js";
import { manuscriptAuthorSnapshot } from "./manuscriptArticlePresentation.js";
import { manuscriptFigureManifestHash, manuscriptImageInfo, validateManuscriptFigureManifest,
  type ManuscriptFigureManifestEntry } from "./manuscriptFigureAssets.js";
import { V4_PRESENTATION_STAGE_IDS } from "./researchArtifactPresentation.js";

export class V4PresentationSourceArchiveError extends Error {}
export const V4_PRESENTATION_SOURCE_ARCHIVE_SCHEMA = "autophysicist-v4-presentation-source-package-v1";
const MiB = 1024 * 1024;
const MAX_FILE_BYTES = 32 * MiB, MAX_FIGURE_BYTES = 64 * MiB, MAX_TOTAL_BYTES = 160 * MiB;
const MAX_METADATA_BYTES = 8 * MiB, MAX_ENTRIES = 140;
const HASH = /^[a-f0-9]{64}$/;
const FILES = { json: "accepted.json", tex: "report.tex", text: "report.txt", log: "compile.log" } as const;
type SourceFile = { name: string; sha256: string; byteLength: number };
type Entry = { name: string; bytes: Buffer };
export interface V4PresentationSourceArchive {
  bytes: Buffer; contentType: "application/zip"; fileName: string; sha256: string;
}

function fail(message: string): never { throw new V4PresentationSourceArchiveError(message); }
function hash(bytes: string | Buffer): string { return createHash("sha256").update(bytes).digest("hex"); }
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function json(value: unknown): Buffer {
  const bytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
  if (bytes.length > MAX_METADATA_BYTES) fail("Source package metadata exceeds its fixed size bound.");
  return bytes;
}
function descriptor(entry: Entry): SourceFile { return { name: entry.name, sha256: hash(entry.bytes), byteLength: entry.bytes.length }; }

const CRC_TABLE = new Uint32Array(256);
for (let index = 0; index < 256; index++) {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  CRC_TABLE[index] = value >>> 0;
}
function crc32(bytes: Buffer): number {
  let value = 0xffffffff;
  for (const byte of bytes) value = (value >>> 8) ^ CRC_TABLE[(value ^ byte) & 0xff];
  return (value ^ 0xffffffff) >>> 0;
}

/** ZIP32 STORE: fixed order, DOS epoch, UTF-8 names, no extensions or compression variability. */
function zip(entries: readonly Entry[]): Buffer {
  const names = new Set<string>();
  const local: Buffer[] = [], directory: Buffer[] = [];
  let offset = 0, total = 0;
  if (entries.length > MAX_ENTRIES) fail("Source package has too many entries.");
  for (const entry of entries) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(entry.name) || names.has(entry.name)
      || !Buffer.isBuffer(entry.bytes) || entry.bytes.length > MAX_FILE_BYTES || (total += entry.bytes.length) > MAX_TOTAL_BYTES)
      fail("Source package entry exceeds its safe flat-name or size envelope.");
    names.add(entry.name);
    const name = Buffer.from(entry.name, "utf8"), checksum = crc32(entry.bytes);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6);
    header.writeUInt16LE(33, 12); header.writeUInt32LE(checksum, 14);
    header.writeUInt32LE(entry.bytes.length, 18); header.writeUInt32LE(entry.bytes.length, 22); header.writeUInt16LE(name.length, 26);
    local.push(header, name, entry.bytes);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(0x314, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8); central.writeUInt16LE(33, 14); central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(entry.bytes.length, 20); central.writeUInt32LE(entry.bytes.length, 24); central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(0x81a40000, 38); central.writeUInt32LE(offset, 42);
    directory.push(central, name); offset += header.length + name.length + entry.bytes.length;
  }
  const centralSize = directory.reduce((sum, bytes) => sum + bytes.length, 0), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...directory, end]);
}

function sourceBindings(receipt: V4PresentationReceipt): { sources: SourceFile[]; figures: ManuscriptFigureManifestEntry[] } {
  if (!receipt || receipt.schemaVersion !== "autophysicist-v4-presentation-v1"
    || !/^v4-[A-Za-z0-9][A-Za-z0-9_-]{0,155}$/.test(receipt.sessionId)
    || !V4_PRESENTATION_STAGE_IDS.includes(receipt.stageId) || !/^attempt-[a-f0-9-]{36}$/.test(receipt.attemptId)
    || !HASH.test(receipt.authoritySha256) || !/^[a-z0-9][a-z0-9_-]{0,199}$/.test(receipt.rendererVersion)
    || !["pending", "failed", "succeeded"].includes(receipt.status) || !receipt.files)
    fail("Source package receipt has an invalid presentation identity.");
  const sources: SourceFile[] = [];
  for (const [kind, name] of Object.entries(FILES)) {
    const file = receipt.files[kind as keyof typeof FILES];
    if (!file && kind === "log") continue;
    if (!file || file.name !== name || !HASH.test(file.sha256) || !Number.isSafeInteger(file.byteLength)
      || file.byteLength < 0 || file.byteLength > MAX_FILE_BYTES) fail("Source package has an invalid immutable source binding.");
    sources.push({ ...file });
  }
  if (receipt.authorSnapshot !== undefined || receipt.authorSnapshotSha256 !== undefined || receipt.presentationRecipeSha256 !== undefined) {
    let authors;
    try { authors = manuscriptAuthorSnapshot(receipt.authorSnapshot); } catch { fail("Source package has an invalid recorded author snapshot."); }
    if (!Array.isArray(receipt.authorSnapshot) || receipt.authorSnapshotSha256 !== hash(canonical(authors))
      || receipt.presentationRecipeSha256 !== hash(canonical({ authoritySha256: receipt.authoritySha256,
        rendererVersion: receipt.rendererVersion, authorSnapshotSha256: receipt.authorSnapshotSha256,
        ...(receipt.figureManifestSha256 === undefined ? {} : { figureManifestSha256: receipt.figureManifestSha256 }) })))
      fail("Source package author snapshot or recipe hash mismatch.");
  }
  const figures = receipt.figureManifest ?? [];
  if (receipt.figureManifest !== undefined || receipt.figureManifestSha256 !== undefined) {
    try { validateManuscriptFigureManifest(receipt.figureManifest); } catch { fail("Source package has an invalid recorded figure manifest."); }
    if (receipt.figureManifestSha256 !== manuscriptFigureManifestHash(figures)) fail("Source package figure manifest hash mismatch.");
  }
  const unique = new Map<string, ManuscriptFigureManifestEntry>();
  let figureBytes = 0;
  for (const figure of figures) if (figure.status === "embedded") {
    const previous = unique.get(figure.fileName!);
    if (previous) {
      if (["sha256", "byteLength", "mediaType", "width", "height"].some(key => previous[key as keyof ManuscriptFigureManifestEntry] !== figure[key as keyof ManuscriptFigureManifestEntry]))
        fail("Source package figure references disagree about shared asset bytes.");
    } else {
      unique.set(figure.fileName!, figure); figureBytes += figure.byteLength!;
      sources.push({ name: figure.fileName!, sha256: figure.sha256!, byteLength: figure.byteLength! });
    }
  }
  if (figureBytes > MAX_FIGURE_BYTES || sources.reduce((sum, item) => sum + item.byteLength, 0) > MAX_TOTAL_BYTES)
    fail("Source package recorded bytes exceed their fixed size envelope.");
  return { sources, figures: [...unique.values()] };
}

const README = `AutoPhysicist saved presentation source package

This archive contains the exact saved report.tex, accepted.json, report.txt and
each image bound to this presentation attempt. compile.log is included only when
recorded. presentation-receipt.json is the verified receipt snapshot used for this
export; source-package-manifest.json binds every other package entry by SHA-256
and byte length. The manifest does not hash itself. The original report.pdf is a
separate presentation download and is not part of this source archive.

No source, figure, author, caption or bibliography was regenerated during export.
The figure manifest preserves existing provenance and scientific review roles.
Older recipes retain their own recorded metadata and assets; an absent historical
snapshot stays absent. Downloading never compiles or changes workflow state.

To compile a working copy:
1. Extract all entries into one new directory, preserving the flat filenames.
2. Install a XeLaTeX distribution with the packages named in report.tex. Manuscript
   articles use REVTeX 4.2, fontspec and Latin Modern Roman. For Chinese text, install
   Microsoft YaHei or Noto Serif CJK SC when required by the saved preamble.
3. Open a terminal in that extracted directory and run each command in sequence:

   xelatex -no-shell-escape -interaction=nonstopmode -halt-on-error -file-line-error report.tex
   xelatex -no-shell-escape -interaction=nonstopmode -halt-on-error -file-line-error report.tex

References are recorded inline in report.tex (thebibliography). No .bib file,
BibTeX metadata, citations or bibliography entries have been invented. No BibTeX
step is required for the saved inline bibliography.

Local compilation creates files in the extracted working copy. TeX package and
font versions can change the resulting PDF; byte-identical recompilation and
journal readiness are not asserted by this archive. Refer to the saved receipt
and accepted.json for the original status and accepted scientific content.
`;

/** Pure bounded export. The caller resolves the validated receipt and reads only its own attempt directory. */
export async function buildV4PresentationSourceArchive(input: {
  receipt: V4PresentationReceipt; readFile: (name: string, expectedByteLength: number) => Promise<Buffer>;
}): Promise<V4PresentationSourceArchive> {
  const receipt = structuredClone(input.receipt);
  const { sources, figures } = sourceBindings(receipt);
  // Serialize bounded metadata before opening any source bytes.
  const metadata: Entry[] = [{ name: "presentation-receipt.json", bytes: json(receipt) }, { name: "README.txt", bytes: Buffer.from(README) }];
  if (receipt.authorSnapshot !== undefined) metadata.push({ name: "author-snapshot.json", bytes: json(receipt.authorSnapshot) });
  if (receipt.figureManifest !== undefined) metadata.push({ name: "figure-manifest.json", bytes: json(receipt.figureManifest) });
  const entries: Entry[] = [];
  for (const source of sources) {
    let bytes: Buffer;
    try { bytes = await input.readFile(source.name, source.byteLength); }
    catch { fail(`Recorded source package file is unavailable or unsafe: ${source.name}`); }
    if (!Buffer.isBuffer(bytes) || bytes.length !== source.byteLength || hash(bytes) !== source.sha256)
      fail(`Source package file bytes differ from the saved binding: ${source.name}`);
    const figure = figures.find(item => item.fileName === source.name);
    if (figure) {
      let info;
      try { info = manuscriptImageInfo(bytes); } catch { fail(`Source package image bytes are invalid: ${source.name}`); }
      if (info.mediaType !== figure.mediaType || info.width !== figure.width || info.height !== figure.height)
        fail(`Source package image dimensions or media differ from the saved binding: ${source.name}`);
    }
    entries.push({ name: source.name, bytes });
  }
  const tex = entries.find(entry => entry.name === "report.tex")!.bytes.toString("utf8");
  for (const match of tex.matchAll(/\\includegraphics\*?(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g)) {
    if (!figures.some(figure => figure.fileName === match[1])) fail("Saved TeX references an image that is not bound to this attempt.");
  }
  entries.push(...metadata);
  entries.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
  entries.push({ name: "source-package-manifest.json", bytes: json({ schemaVersion: V4_PRESENTATION_SOURCE_ARCHIVE_SCHEMA,
    sessionId: receipt.sessionId, stageId: receipt.stageId, artifactId: receipt.artifactId, authoritySha256: receipt.authoritySha256,
    rendererVersion: receipt.rendererVersion, attemptId: receipt.attemptId, status: receipt.status,
    ...(receipt.presentationRecipeSha256 === undefined ? {} : { presentationRecipeSha256: receipt.presentationRecipeSha256 }),
    authorSnapshotRecorded: receipt.authorSnapshot !== undefined, figureManifestRecorded: receipt.figureManifest !== undefined,
    exactSavedSourceBytes: true, scientificAuthorityChanged: false, compilationPerformed: false,
    files: entries.map(descriptor) }) });
  const bytes = zip(entries);
  return { bytes, contentType: "application/zip", fileName: `${receipt.stageId}-${receipt.attemptId}-source.zip`, sha256: hash(bytes) };
}
