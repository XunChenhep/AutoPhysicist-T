// Engineering fixtures only: complete quiescent plain tree -> a fresh private test directory.
// Every copy observes the current tree. No byte/DTO/path-fact cache, links, filtering or fallback.
// This path-based operation is not an atomic snapshot against a hostile concurrent writer.
import { constants, promises as fs, type BigIntStats } from "node:fs";
import os from "node:os";
import path from "node:path";

const runtime = import(new URL("../../../../tools/lightweight/quick-layer-runtime.mjs", import.meta.url).href) as
  Promise<{ assertPlainDirectory(directory: string): Promise<BigIntStats> }>;
const contains = (parent: string, child: string): boolean => {
  const relative = path.relative(parent, child);
  return relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
function ownedFixture(value: string): string {
  if (!path.isAbsolute(value)) throw new Error("Fixture copy requires absolute paths");
  const resolved = path.resolve(value), relative = path.relative(path.resolve(os.tmpdir()), resolved);
  if (!relative || path.isAbsolute(relative) || !relative.split(path.sep)[0].startsWith("ap-lightweight-test-"))
    throw new Error("Fixture copy is limited to the current test TEMP and its private fixture directories");
  return resolved;
}
interface Entry { relative: string; directory: boolean; info: BigIntStats }

/** Fresh serial inventory, then at most four independent COPYFILE_EXCL pipelines; targets are never merged. */
export async function copyPlainFixture(sourceGiven: string, targetGiven: string): Promise<void> {
  const source = ownedFixture(sourceGiven), target = ownedFixture(targetGiven);
  if (contains(source, target) || contains(target, source)) throw new Error("Fixture copy roots must be disjoint");
  const { assertPlainDirectory } = await runtime;
  const sourceRoot = await assertPlainDirectory(source);
  await assertPlainDirectory(path.dirname(target));
  const entries: Entry[] = [];
  async function visit(directory: string, relative: string): Promise<void> {
    for (const name of (await fs.readdir(directory)).sort()) {
      const next = relative ? path.join(relative, name) : name;
      const info = await fs.lstat(path.join(source, next), { bigint: true });
      if (info.isSymbolicLink()) throw new Error("Fixture copy links and junctions are forbidden");
      if (info.isDirectory()) { entries.push({ relative: next, directory: true, info }); await visit(path.join(source, next), next); }
      else if (info.isFile() && info.nlink === 1n) entries.push({ relative: next, directory: false, info });
      else throw new Error("Fixture copy entry must be a plain unlinked file or directory");
      if (entries.length > 10_000) throw new Error("Fixture copy entry bound exceeded");
    }
  }
  // Whole live tree preflight before any destination publication. The plan exists only in this call.
  await visit(source, "");
  // Match fs.cp: copying must finish before a read-only source directory's mode is applied.
  await fs.mkdir(target);
  // Publish every parent directory before admitting any file job. Keep the original DFS order.
  for (const entry of entries) if (entry.directory) await fs.mkdir(path.join(target, entry.relative));
  const files = entries.filter(entry => !entry.directory);
  let cursor = 0, failed = false, failure: unknown;
  async function worker(): Promise<void> {
    while (!failed && cursor < files.length) {
      const entry = files[cursor++];
      try {
        const destination = path.join(target, entry.relative);
        await fs.copyFile(path.join(source, entry.relative), destination, constants.COPYFILE_EXCL);
        await fs.chmod(destination, Number(entry.info.mode));
        const copy = await fs.lstat(destination, { bigint: true });
        if (!copy.isFile() || copy.isSymbolicLink() || copy.nlink !== 1n
          || copy.dev === entry.info.dev && copy.ino === entry.info.ino) throw new Error("Fixture file copy is not independent");
      } catch (reason) {
        // First observed failure, including a falsy thrown reason. Do not admit another file.
        if (!failed) { failed = true; failure = reason; }
      }
    }
  }
  // Await the whole pipelines, not just copyFile: no in-flight copy/chmod/lstat may outlive this call.
  // The independently owned partial tree is retained on failure; do not clean, retry or fall back.
  const outcomes = await Promise.allSettled(Array.from({ length: Math.min(4, files.length) }, () => worker()));
  if (failed) throw failure;
  for (const outcome of outcomes) if (outcome.status === "rejected") throw outcome.reason;
  for (const entry of [...entries].reverse()) if (entry.directory)
    await fs.chmod(path.join(target, entry.relative), Number(entry.info.mode));
  await fs.chmod(target, Number(sourceRoot.mode));
}
