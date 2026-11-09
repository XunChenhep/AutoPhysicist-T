// Read-only re-typesetting of an accepted manuscript, outside its task. It uses the
// production renderer/compiler, never edits scientific files, registers a delivery,
// changes PDF status, or sends a model request. Existing outputs are never replaced.
// cd server
// node --import tsx ../tools/lightweight/render-manuscript-copy.mts --task <directory> --stage <stageId> --out <new directory>
import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { deliveryPaths, type DeliveryRecord } from "../../server/src/lightweight/commit.js";
import { compileWithXelatex, isCompilePath, MANUSCRIPT_COMPILE_TIMEOUT_MS, type TexCompiler } from "../../server/src/lightweight/render/compile.js";
import { MANUSCRIPT_RENDERER } from "../../server/src/lightweight/render/manuscript/article.js";
import { prepareManuscript } from "../../server/src/lightweight/render/manuscript/prepare.js";
import { isManuscriptStage } from "../../server/src/lightweight/researchRecords.js";
import { isStageId } from "../../server/src/lightweight/stages.js";
import { FileRunStore } from "../../server/src/lightweight/store.js";

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const within = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return relative === "" || (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== "..");
};
const samePath = (left: string, right: string) => process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
// The copy's extra source/ prefix must not reduce the compile path depth allowance.
const safeOutputPath = (relative: string) => isCompilePath(relative.startsWith("source/") ? relative.slice("source/".length) : relative);
type DirectoryIdentity = Pick<BigIntStats, "dev" | "ino">;

/** Rechecks every output ancestor and directory identity at publication boundaries.
 * This detects observed replacements; it is not an atomic OS namespace lease. */
async function outputDirectories(parent: string) {
  const identities = new Map<string, DirectoryIdentity>();
  const inspect = async (directory: string): Promise<DirectoryIdentity> => {
    try {
      const info = await fs.lstat(directory, { bigint: true });
      if (!info.isDirectory() || info.isSymbolicLink() || !samePath(await fs.realpath(directory), directory))
        throw new Error("Not a plain directory.");
      return { dev: info.dev, ino: info.ino };
    } catch (cause) { throw new Error(`Output directory changed or redirects storage: ${directory}`, { cause }); }
  };
  const remember = async (directory: string) => { identities.set(directory, await inspect(directory)); };
  const ancestors: string[] = [];
  for (let directory = parent; ; directory = path.dirname(directory)) {
    ancestors.push(directory);
    if (path.dirname(directory) === directory) break;
  }
  for (const directory of ancestors.reverse()) await remember(directory);
  const verify = async () => {
    for (const [directory, expected] of identities) {
      const actual = await inspect(directory);
      if (actual.dev !== expected.dev || actual.ino !== expected.ino)
        throw new Error(`Output directory identity changed: ${directory}`);
    }
  };
  return { remember, verify, has: (directory: string) => identities.has(directory) };
}

export async function renderManuscriptCopy(options: { task: string; stage: string; out: string }, compiler: TexCompiler = compileWithXelatex) {
  if (!isStageId(options.stage) || !isManuscriptStage(options.stage)) throw new Error("Choose a manuscript stage.");
  const root = await fs.realpath(path.resolve(options.task));
  const requestedOut = path.resolve(options.out);
  // Require an existing parent and create only one new directory. Resolve the
  // parent before the containment check: a junction must not point into the task.
  const parent = await fs.realpath(path.dirname(requestedOut));
  const out = path.join(parent, path.basename(requestedOut));
  if (within(root, out)) throw new Error("The output must be outside the original task.");
  if (!samePath(parent, path.dirname(requestedOut))) throw new Error("The output parent must be a plain, unredirected directory.");
  const directories = await outputDirectories(parent);
  const store = new FileRunStore(root);
  const deliveryPath = deliveryPaths(options.stage).delivery;
  const deliveryBytes = await store.readBytes(deliveryPath);
  const delivery = JSON.parse(deliveryBytes.toString("utf8")) as DeliveryRecord;
  if (delivery.stageId !== options.stage) throw new Error("Delivery stage identity does not match.");
  const prepared = await prepareManuscript(store, options.stage, delivery);
  if (!prepared?.compile || prepared.error) throw new Error(prepared?.error ?? "No registered manuscript can be compiled.");
  if (prepared.inputs.some(input => input.asRegistered === false)) throw new Error("The manuscript differs from its registered version; no copy was made.");
  const sourceFacts = [
    { path: deliveryPath, sha256: sha256(deliveryBytes) },
    ...prepared.inputs.map(input => ({ path: input.path, sha256: input.sha256 })),
    ...(prepared.authorSnapshot ? [{ path: prepared.authorSnapshot.path, sha256: prepared.authorSnapshot.sha256 }] : []),
  ];
  const verifySources = async () => {
    for (const input of sourceFacts) if (sha256(await store.readBytes(input.path)) !== input.sha256)
      throw new Error(`An input changed during rendering: ${input.path}. No PDF was published.`);
  };
  await verifySources();
  // mkdir, not recursive: existing output or a concurrently-created link fails.
  await directories.verify();
  await fs.mkdir(out);
  await directories.remember(out);
  await directories.verify();
  const result = await compiler({ ...prepared.compile, signal: new AbortController().signal, timeoutMs: MANUSCRIPT_COMPILE_TIMEOUT_MS });
  await directories.verify();
  await verifySources();
  const makeDirectory = async (relative: string) => {
    if (!safeOutputPath(relative)) throw new Error("The output subdirectory is not a safe relative path.");
    let directory = out;
    for (const part of relative.split("/")) {
      directory = path.join(directory, part);
      if (!directories.has(directory)) {
        await directories.verify();
        await fs.mkdir(directory);
        await directories.remember(directory);
      }
      await directories.verify();
    }
  };
  const put = async (file: string, bytes: string | Uint8Array) => {
    if (!safeOutputPath(file)) throw new Error("The output file is not a safe relative path.");
    const relativeParent = path.posix.dirname(file);
    if (relativeParent !== ".") await makeDirectory(relativeParent);
    await directories.verify();
    const target = path.join(out, ...file.split("/")), handle = await fs.open(target, "wx");
    try {
      await directories.verify();
      const current = await fs.lstat(target, { bigint: true }), opened = await handle.stat({ bigint: true });
      if (!current.isFile() || current.isSymbolicLink() || current.nlink !== 1n || current.dev !== opened.dev || current.ino !== opened.ino)
        throw new Error(`Output file identity changed: ${file}`);
      await handle.writeFile(bytes);
      await directories.verify();
    } finally { await handle.close(); }
  };
  await put("compile.log", result.log);
  await put("manifest.json", JSON.stringify({
    schemaVersion: 1, kind: "read_only_manuscript_copy", createdAt: new Date().toISOString(),
    taskId: path.basename(root), stageId: options.stage, deliveredAt: delivery.deliveredAt,
    renderer: MANUSCRIPT_RENDERER, sources: sourceFacts,
    mainFile: prepared.mainFile, format: prepared.format, authorSnapshot: prepared.authorSnapshot && {
      path: prepared.authorSnapshot.path, version: prepared.authorSnapshot.version, sha256: prepared.authorSnapshot.sha256,
    }, figures: prepared.figures, warnings: [...prepared.warnings, ...(result.warnings ?? [])],
    pdf: result.pdf ? { file: "manuscript.pdf", bytes: result.pdf.length, sha256: sha256(result.pdf) } : null,
    failure: result.failure, timedOut: result.timedOut, aborted: result.aborted,
    originalTaskModified: false, scientificAcceptance: "not_assessed_by_renderer", visualAcceptance: "not_assessed_by_compiler",
  }, null, 2) + "\n");
  // The generated compile sources are a copy, not a new scientific version.
  await makeDirectory("source");
  const compileFiles = prepared.compile.tex ? [{ path: prepared.compile.main, bytes: Buffer.from(prepared.compile.tex) }, ...prepared.compile.files] : prepared.compile.files;
  for (const file of compileFiles) {
    await put(`source/${file.path}`, file.bytes);
  }
  if (prepared.authorSnapshot) await put("author-snapshot.json", prepared.authorSnapshot.bytes);
  if (!result.pdf) throw new Error(`Compilation failed; diagnostics retained in ${out}: ${result.failure}`);
  await verifySources();
  await put("manuscript.pdf", result.pdf);
  await directories.verify();
  return { directory: out, pdf: path.join(out, "manuscript.pdf"), sha256: sha256(result.pdf), warnings: [...prepared.warnings, ...(result.warnings ?? [])] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const option = (name: string) => { const index = process.argv.indexOf(name); return index > 0 ? process.argv[index + 1] : undefined; };
  const task = option("--task"), stage = option("--stage"), out = option("--out");
  if (!task || !stage || !out) { console.error("usage: --task <directory> --stage <stageId> --out <new directory>"); process.exitCode = 1; }
  else renderManuscriptCopy({ task, stage, out }).then(result => console.log(JSON.stringify(result)), error => {
    console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1;
  });
}
