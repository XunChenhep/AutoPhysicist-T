// Pure export command: no engine open, model call, dependency install or scientific run.
// cd server; node --import tsx ../tools/lightweight/export-reproduction.mts --task <directory> --out <NEW outside-task.zip>
import { promises as fs } from "node:fs";
import path from "node:path";
import { reproductionBundle } from "../../server/src/lightweight/reproductionBundle.js";
import { FileRunStore, normalizeTaskPath } from "../../server/src/lightweight/store.js";

function argumentsOf(args: readonly string[]): { task: string; out: string } {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index], value = args[index + 1];
    if (!["--task", "--out"].includes(key) || values.has(key) || !value || value.startsWith("--")) throw new Error("usage: --task <task directory> --out <NEW outside-task.zip>; each option appears exactly once");
    values.set(key, value);
  }
  if (!values.has("--task") || !values.has("--out")) throw new Error("usage: --task <task directory> --out <NEW outside-task.zip>");
  return { task: values.get("--task")!, out: values.get("--out")! };
}

function outside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return path.isAbsolute(relative) || relative.split(/[\\/]/)[0] === "..";
}

async function realDirectory(directory: string): Promise<void> {
  const resolved = path.resolve(directory), parsed = path.parse(resolved), components = path.relative(parsed.root, resolved).split(path.sep).filter(Boolean);
  let current = parsed.root;
  for (const part of ["", ...components]) {
    if (part) current = path.join(current, part);
    const info = await fs.lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Output parent must already be a real directory, without links or junctions: ${current}`);
  }
}

async function main(): Promise<void> {
  const args = argumentsOf(process.argv.slice(2)), root = path.resolve(args.task), target = path.resolve(args.out);
  if (!outside(root, target)) throw new Error("Output must be outside the task; this command writes nothing in the task.");
  const base = path.basename(target);
  normalizeTaskPath(base);
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(base)) throw new Error("Output cannot name a reserved Windows device.");
  if (!/\.zip$/i.test(base) || /[<>:"|?*]/.test(base) || /[. ]$/.test(base)) throw new Error("Output must have a safe .zip file name without Windows alternate-stream syntax.");
  await realDirectory(path.dirname(target));
  const realRoot = await fs.realpath(root), realParent = await fs.realpath(path.dirname(target));
  if (!outside(realRoot, path.join(realParent, base))) throw new Error("The actual output parent resolves inside the task.");
  const bundle = await reproductionBundle(new FileRunStore(root), { taskId: path.basename(root) });
  if ("problem" in bundle) throw new Error(bundle.problem);
  // Never overwrite an existing result. The task is read-only even on a failed export.
  await fs.writeFile(target, bundle.bytes, { flag: "wx" });
  console.log(JSON.stringify({ path: target, files: bundle.files, bytes: bundle.bytes.length, sha256: bundle.sha256,
    issues: bundle.manifest.issues.length, omitted: bundle.manifest.omitted.length, scientificRerunPerformed: false }));
}

main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
