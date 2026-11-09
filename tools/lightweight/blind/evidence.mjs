// Evidence a blind run must leave unchanged (M11a review fix batch 1, finding idx 17; blind-procedure.md section 14, steps 1, 8 and 15).
// The programs a blind run executes are not sandboxed (charter 9.3): they can write wherever the backend's user can, so the frozen
// evidence of earlier runs (the earlier instance and its blind run, their packets root, the read-only archive) and the development
// environment are listed before the run and listed again after it, and the archive is checked against its manifest. Nothing here
// prevents a write; it makes one visible.
//
//   evidence-snapshot --out FILE --root DIR [--root DIR]... [--expect SHA256]
//        lists each root without following links: one line per entry, "<root name>\t<path>\t<kind>" and, for a file, its size, sha256
//        and mtimeMs, for a link its target (the format of the M11a part B dry-run listing, so the combined listing sha256 of run-02 and
//        run-02-blind, in that order, is the b9cbe2b5… recorded there). Writes FILE (new, its directory made when missing; not inside a root) with every line, each
//        root's count and listing sha256 and the combined one; --expect (a sha256 or a prefix of at least 8 hex digits) is compared with
//        the combined listing sha256, and passed says whether it matched.
//   evidence-compare --snapshot FILE [--out FILE] [--root DIR]...
//        lists the same roots again and names, per root, the entries added, removed and changed (first 200 of each); passed is true only
//        when every root is unchanged. The roots are the snapshot's (what it recorded), not the command line's: a snapshot of other trees
//        compares those trees. With --root (M11b review fix batch 2: section 15 of the procedure had run-04 compare against attempt 1's
//        lists, whose only instance root was run-03's .venv), the snapshot's roots must be exactly the roots given (the same set, the
//        order free), otherwise SNAPSHOT_ROOTS_DIFFER and nothing is listed or written.
//   verify-archive --archive DIR [--expect-manifest SHA256]
//        checks a read-only archive against its MANIFEST.sha256.tsv ("<path>\t<size>\t<sha256>" per file): every listed file present
//        with its size and sha256, no other file than the manifest and README.md, no link, and every file read-only (the Windows
//        read-only attribute; no write permission elsewhere). Reports the manifest's own sha256.
// Only reads what it lists; writes nothing but the --out file.
import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { BlindError, ensure, nowIso, readJson, samePath, within, writeJsonExclusive } from "./common.mjs";

export const EVIDENCE_SNAPSHOT_SCHEMA = "lightweight-blind-evidence-listing-v1";
export const EVIDENCE_COMPARE_SCHEMA = "lightweight-blind-evidence-compare-v1";
export const ARCHIVE_MANIFEST = "MANIFEST.sha256.tsv";
/** Files at the archive's root that the manifest does not list: the manifest itself and the archive's README. */
const ARCHIVE_OWN_FILES = Object.freeze([ARCHIVE_MANIFEST, "README.md"]);
/** How many added, removed or changed entries (or archive problems) a result names per kind; the counts are always whole. */
const NAMED = 200;

const fileSha256 = file => new Promise((resolve, reject) => {
  const hash = createHash("sha256");
  createReadStream(file).on("data", chunk => hash.update(chunk)).on("end", () => resolve(hash.digest("hex"))).on("error", reject);
});

/** The sha256 of a listing: its lines joined by line feeds, without a final one (as the M11a part B dry-run computed it). */
export const listingSha256 = lines => createHash("sha256").update(lines.join("\n")).digest("hex");

/**
 * The listing of one directory tree, links not followed: entries in name order at each level (JavaScript string order), each directory
 * before its contents. A line is "<name of the root>\t<path below it, with />\t<kind>", then for a file "\t<size>\t<sha256>\t<mtimeMs>"
 * and for a link (a symbolic link or a junction) "\t<its target>". Anything that is neither a link nor a directory is listed as a file.
 */
export async function listTree(root) {
  const name = path.basename(path.resolve(root));
  const lines = [];
  async function walk(directory, relative) {
    for (const entry of (await fs.readdir(directory)).sort()) {
      const full = path.join(directory, entry), below = relative ? `${relative}/${entry}` : entry;
      const info = await fs.lstat(full);
      if (info.isSymbolicLink()) lines.push(`${name}\t${below}\tlink\t${await fs.readlink(full).catch(() => "?")}`);
      else if (info.isDirectory()) { lines.push(`${name}\t${below}\tdir`); await walk(full, below); }
      else lines.push(`${name}\t${below}\tfile\t${info.size}\t${await fileSha256(full)}\t${info.mtimeMs}`);
    }
  }
  await walk(path.resolve(root), "");
  return lines;
}

const kindOf = line => line.split("\t")[2];
const keyOf = line => line.split("\t").slice(0, 2).join("\t");
const summaryOf = lines => ({ entries: lines.length, files: lines.filter(line => kindOf(line) === "file").length,
  bytes: lines.filter(line => kindOf(line) === "file").reduce((sum, line) => sum + Number(line.split("\t")[3]), 0), listingSha256: listingSha256(lines) });

/** A root to list: an existing real directory (not a link), named apart from the others by its last path segment. */
async function checkRoots(roots) {
  ensure(Array.isArray(roots) && roots.length > 0, "INVALID_OPTION", "At least one --root DIR is required.");
  const resolved = roots.map(root => path.resolve(root));
  for (const root of resolved) {
    const info = await fs.lstat(root).catch(() => null);
    ensure(info?.isDirectory() === true && !info.isSymbolicLink(), "INVALID_OPTION", `--root ${root} is not a directory (a link or junction is not listed as a root).`);
  }
  const names = resolved.map(root => path.basename(root).toLowerCase());
  ensure(new Set(names).size === names.length, "INVALID_OPTION", "Two roots share a last path segment; the listing names each root by it, so they could not be told apart.");
  for (const [index, root] of resolved.entries()) for (const other of resolved.slice(index + 1))
    ensure(!within(root, other) && !within(other, root), "INVALID_OPTION", `--root ${root} and --root ${other} overlap; list each tree once.`);
  return resolved;
}

const checkOutside = (file, roots, option) => {
  for (const root of roots) ensure(!within(root, file), "INVALID_OPTION", `--${option} ${file} lies inside --root ${root}; it would be part of what it lists.`);
};

const expected = (value, option) => {
  if (value === undefined) return null;
  ensure(/^[0-9a-f]{8,64}$/i.test(String(value)), "INVALID_OPTION", `--${option} must be a sha256 or a prefix of it (8 to 64 hex digits).`);
  return String(value).toLowerCase();
};

/** evidence-snapshot (the header): lists the roots and writes the snapshot file (new). */
export async function evidenceSnapshot({ roots, out, expect }) {
  ensure(typeof out === "string" && out, "INVALID_OPTION", "--out FILE is required (a new file outside the roots).");
  const listed = await checkRoots(roots);
  const file = path.resolve(out);
  checkOutside(file, listed, "out");
  const want = expected(expect, "expect");
  const startedAt = nowIso();
  const perRoot = [];
  const lines = [];
  for (const root of listed) {
    const rootLines = await listTree(root);
    perRoot.push({ root, name: path.basename(root), ...summaryOf(rootLines) });
    lines.push(...rootLines);
  }
  const combined = listingSha256(lines);
  const expectation = want === null ? null : { value: want, matches: combined.startsWith(want) };
  await fs.mkdir(path.dirname(file), { recursive: true });
  const snapshot = { schemaVersion: EVIDENCE_SNAPSHOT_SCHEMA, startedAt, finishedAt: nowIso(), roots: perRoot, listingSha256: combined, entries: lines.length,
    expect: expectation, format: "one line per entry: root name, path, kind, then size, sha256 and mtimeMs of a file or the target of a link; links are not followed", lines };
  await writeJsonExclusive(file, snapshot);
  return { passed: expectation ? expectation.matches : true, snapshot: file, listingSha256: combined, entries: lines.length, expect: expectation,
    roots: perRoot };
}

/** evidence-compare (the header): the roots of a snapshot listed again and compared entry by entry. */
export async function evidenceCompare({ snapshot, out, roots: expectedRoots = [] }) {
  ensure(typeof snapshot === "string" && snapshot, "INVALID_OPTION", "--snapshot FILE is required (written by evidence-snapshot).");
  let before;
  try { before = await readJson(path.resolve(snapshot)); }
  catch (error) { throw new BlindError("INVALID_OPTION", `--snapshot ${snapshot} cannot be read (${error.code ?? error.message}).`); }
  ensure(before?.schemaVersion === EVIDENCE_SNAPSHOT_SCHEMA && Array.isArray(before.roots) && Array.isArray(before.lines), "INVALID_OPTION",
    `--snapshot ${snapshot} is not a snapshot written by evidence-snapshot (${EVIDENCE_SNAPSHOT_SCHEMA}).`);
  ensure(listingSha256(before.lines) === before.listingSha256, "SNAPSHOT_INCONSISTENT", `The lines of ${snapshot} do not give its own listing sha256; it was changed after it was written.`);
  const roots = before.roots.map(item => item.root);
  // M11b review fix batch 2: the roots the caller means to compare, when given, are the snapshot's (a list of other trees compares
  // those trees and may pass without a word).
  ensure(Array.isArray(expectedRoots), "INVALID_OPTION", "--root is a list of directories.");
  if (expectedRoots.length) {
    const given = expectedRoots.map(root => path.resolve(root));
    const missing = given.filter(root => !roots.some(item => samePath(item, root)));
    const extra = roots.filter(item => !given.some(root => samePath(item, root)));
    ensure(!missing.length && !extra.length && given.length === roots.length, "SNAPSHOT_ROOTS_DIFFER",
      `--snapshot ${snapshot} lists the roots ${roots.join(", ")}, not the --root given (${given.join(", ")}): it is a list of other trees `
      + `(${[...missing.map(root => `not in the snapshot: ${root}`), ...extra.map(root => `only in the snapshot: ${root}`)].join("; ") || "a root given twice"}). Nothing was compared or written.`,
      { snapshotRoots: roots, givenRoots: given });
  }
  const file = out === undefined ? null : path.resolve(out);
  if (file) checkOutside(file, roots, "out");
  const checkedAt = nowIso();
  const results = [];
  const now = [];
  for (const item of before.roots) {
    const info = await fs.lstat(item.root).catch(() => null);
    const was = before.lines.filter(line => line.split("\t")[0] === item.name);
    const lines = info?.isDirectory() && !info.isSymbolicLink() ? await listTree(item.root) : null;
    if (lines) now.push(...lines);
    const oldByKey = new Map(was.map(line => [keyOf(line), line]));
    const newByKey = new Map((lines ?? []).map(line => [keyOf(line), line]));
    const added = [...newByKey.keys()].filter(key => !oldByKey.has(key));
    const removed = [...oldByKey.keys()].filter(key => !newByKey.has(key));
    const changed = [...newByKey.keys()].filter(key => oldByKey.has(key) && oldByKey.get(key) !== newByKey.get(key));
    const pathOf = key => key.split("\t")[1];
    results.push({ root: item.root, name: item.name, present: lines !== null, unchanged: lines !== null && !added.length && !removed.length && !changed.length,
      before: { entries: item.entries, listingSha256: item.listingSha256 }, after: lines ? summaryOf(lines) : null,
      counts: { added: added.length, removed: removed.length, changed: changed.length },
      added: added.slice(0, NAMED).map(pathOf), removed: removed.slice(0, NAMED).map(pathOf),
      changed: changed.slice(0, NAMED).map(key => ({ path: pathOf(key), before: oldByKey.get(key).split("\t").slice(2).join("\t"), after: newByKey.get(key).split("\t").slice(2).join("\t") })) });
  }
  const result = { schemaVersion: EVIDENCE_COMPARE_SCHEMA, checkedAt, snapshot: path.resolve(snapshot), snapshotListingSha256: before.listingSha256, listingSha256: listingSha256(now),
    passed: results.every(item => item.unchanged), rootsChecked: expectedRoots.length > 0, roots: results };
  if (file) { await fs.mkdir(path.dirname(file), { recursive: true }); await writeJsonExclusive(file, result); }
  const shown = { ...result };
  delete shown.schemaVersion;
  return file ? { ...shown, record: file } : shown;
}

/** verify-archive (the header): the archive against its manifest, and its files read-only. */
export async function verifyArchive({ archive, expectManifest }) {
  ensure(typeof archive === "string" && archive, "INVALID_OPTION", "--archive DIR is required.");
  const root = path.resolve(archive);
  const want = expected(expectManifest, "expect-manifest");
  const manifestFile = path.join(root, ARCHIVE_MANIFEST);
  let manifestBytes;
  try { manifestBytes = await fs.readFile(manifestFile); }
  catch (error) { throw new BlindError("ARCHIVE_UNREADABLE", `${manifestFile} cannot be read (${error.code ?? error.message}).`); }
  const manifestSha256 = createHash("sha256").update(manifestBytes).digest("hex");
  const malformed = [];
  const listed = new Map();
  for (const [index, line] of manifestBytes.toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/).entries()) {
    if (!line) continue;
    const match = /^([^\t]+)\t(\d+)\t([0-9a-f]{64})$/.exec(line);
    if (!match || match[1].split("/").some(part => part === "" || part === "." || part === "..") || listed.has(match[1])) { malformed.push(index + 1); continue; }
    listed.set(match[1], { size: Number(match[2]), sha256: match[3] });
  }
  const onDisk = new Map();
  const links = [];
  async function walk(directory, relative) {
    for (const entry of (await fs.readdir(directory)).sort()) {
      const full = path.join(directory, entry), below = relative ? `${relative}/${entry}` : entry;
      const info = await fs.lstat(full);
      if (info.isSymbolicLink()) links.push(below);
      else if (info.isDirectory()) await walk(full, below);
      else onDisk.set(below, { full, info });
    }
  }
  await walk(root, "");
  const missing = [], mismatched = [], notReadOnly = [];
  let bytes = 0;
  for (const [relative, entry] of listed) {
    const found = onDisk.get(relative);
    if (!found) { missing.push(relative); continue; }
    bytes += found.info.size;
    const digest = await fileSha256(found.full);
    if (found.info.size !== entry.size || digest !== entry.sha256)
      mismatched.push({ path: relative, manifest: { size: entry.size, sha256: entry.sha256 }, onDisk: { size: found.info.size, sha256: digest } });
  }
  const extra = [...onDisk.keys()].filter(relative => !listed.has(relative) && !ARCHIVE_OWN_FILES.includes(relative));
  for (const [relative, { info }] of onDisk) if ((info.mode & 0o222) !== 0) notReadOnly.push(relative);
  const manifestMatches = want === null ? null : manifestSha256.startsWith(want);
  const checks = { manifestWellFormed: malformed.length === 0, allPresent: missing.length === 0, allMatch: mismatched.length === 0, nothingElse: extra.length === 0,
    noLinks: links.length === 0, allReadOnly: notReadOnly.length === 0, ...(manifestMatches === null ? {} : { manifestExpected: manifestMatches }) };
  return { passed: Object.values(checks).every(Boolean), checkedAt: nowIso(), archive: root, checks,
    manifest: { file: manifestFile, sha256: manifestSha256, entries: listed.size, ...(want === null ? {} : { expected: want }) },
    filesChecked: listed.size - missing.length, bytesChecked: bytes,
    counts: { malformedLines: malformed.length, missing: missing.length, mismatched: mismatched.length, extra: extra.length, links: links.length, notReadOnly: notReadOnly.length },
    malformedLines: malformed.slice(0, NAMED), missing: missing.slice(0, NAMED), mismatched: mismatched.slice(0, NAMED), extra: extra.slice(0, NAMED), links: links.slice(0, NAMED),
    notReadOnly: notReadOnly.slice(0, NAMED),
    ...(notReadOnly.length ? { note: "A file without the read-only attribute is not changed by this check; the coordinator sets the attribute (attrib +R) after comparing it with the manifest." } : {}) };
}

