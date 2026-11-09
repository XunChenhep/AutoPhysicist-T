#!/usr/bin/env node
// Cross-version test of a flow revision (implementation plan M7 item 8 and its acceptance "跨版本（升版前完成）";
// README.md in this directory). One command reruns both phases:
//   node tools/lightweight/cross-version/run.mjs --from <previous commit> [--out <directory>] [--keep]
// Phase A runs phaseA.mts inside an export of the previous commit (git archive; refs and index are not touched), with
// junctions to this checkout's node_modules, so the tasks are made by that build. Phase B runs phaseB.mts with this
// working tree on copies of those tasks. Both run offline (the deny-network shim of server/tests/offline-audit). The
// phase A and phase B reports and logs are written to --out (default output/lightweight-impl/cross-version/<commit>-<time>/).
// The export, the junctions and the task directories are temporary and removed at the end (--keep leaves them).
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..", "..");
const args = process.argv.slice(2);
const option = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const from = option("--from");
const keep = args.includes("--keep");
if (!from) {
  console.error("usage: node tools/lightweight/cross-version/run.mjs --from <previous commit> [--out <directory>] [--keep]");
  process.exit(2);
}

/** Runs a command; its output goes to the console and to the log file. Rejects on a non-zero exit. */
function run(command, commandArgs, { cwd, log }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { cwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const chunks = [];
    for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { chunks.push(chunk); if (log) process.stdout.write(chunk); });
    child.on("error", reject);
    child.on("close", async code => {
      const output = Buffer.concat(chunks);
      if (log) await fs.writeFile(log, output);
      if (code === 0) resolve(output.toString("utf8"));
      else reject(new Error(`${command} ${commandArgs.join(" ")} exited with ${code}${log ? ` (log: ${log})` : `: ${output.toString("utf8").slice(-2000)}`}`));
    });
  });
}

/** Removes a junction without following it (the target, this checkout's node_modules, is never touched). */
async function removeJunction(link) {
  const stat = await fs.lstat(link).catch(() => null);
  if (!stat) return;
  if (!stat.isSymbolicLink()) throw new Error(`${link} is not a junction; it is left in place`);
  await fs.unlink(link).catch(() => fs.rmdir(link));
  if (await fs.lstat(link).then(() => true, () => false)) throw new Error(`the junction ${link} could not be removed`);
}

const commit = (await run("git", ["-C", repoRoot, "rev-parse", "--verify", `${from}^{commit}`], {})).trim();
const short = commit.slice(0, 7);
const stamp = new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 14);
const out = path.resolve(option("--out") ?? path.join(repoRoot, "output", "lightweight-impl", "cross-version", `${short}-${stamp}`));
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "lw-cross-version-"));
const tree = path.join(scratch, "tree");
const junctions = [path.join(tree, "node_modules"), path.join(tree, "server", "node_modules")];
const denyNetwork = pathToFileURL(path.join(repoRoot, "server", "tests", "offline-audit", "deny-network.mjs")).href;
await fs.mkdir(out, { recursive: true });
console.log(`cross-version: phase A from ${commit}, phase B on the working tree ${repoRoot}; reports in ${out}`);
let failed = null;
try {
  // Phase A: the previous commit's build, exported as a tree of files.
  await run("git", ["-C", repoRoot, "archive", "--format=tar", "-o", path.join(scratch, "tree.tar"), commit], {});
  await fs.mkdir(tree);
  // A relative archive path: GNU tar (Git Bash) and bsdtar (Windows) both read it, neither takes C: as a host.
  await run("tar", ["-xf", "../tree.tar"], { cwd: tree });
  await fs.rm(path.join(scratch, "tree.tar"));
  await fs.symlink(path.join(repoRoot, "node_modules"), junctions[0], "junction");
  await fs.symlink(path.join(repoRoot, "server", "node_modules"), junctions[1], "junction");
  const tasksRoot = path.join(scratch, "tasks");
  await run(process.execPath, ["--import", denyNetwork, "--import", "tsx", path.join(here, "phaseA.mts"), tree, tasksRoot, short],
    { cwd: path.join(tree, "server"), log: path.join(out, `phaseA-${short}.log`) });
  const phaseAReport = path.join(tasksRoot, `phaseA-${short}.json`);
  await fs.copyFile(phaseAReport, path.join(out, `phaseA-${short}.json`));
  // Phase B: this working tree on copies of the tasks phase A left.
  const workRoot = path.join(scratch, "work");
  await run(process.execPath, ["--import", denyNetwork, "--import", "tsx", path.join(here, "phaseB.mts"), repoRoot, phaseAReport, workRoot],
    { cwd: path.join(repoRoot, "server"), log: path.join(out, `phaseB-${short}.log`) });
  await fs.copyFile(path.join(workRoot, `phaseB-${short}.json`), path.join(out, `phaseB-${short}.json`));
  console.log(`cross-version: passed (phase A ${commit}, phase B working tree); reports in ${out}`);
} catch (error) {
  failed = error;
  console.error(`cross-version: FAILED: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  for (const link of junctions) await removeJunction(link).catch(error => { failed ??= error; console.error(String(error)); });
  if (keep) console.log(`cross-version: kept ${scratch}`);
  else if (!(await Promise.all(junctions.map(link => fs.lstat(link).then(() => true, () => false)))).some(Boolean)) await fs.rm(scratch, { recursive: true, force: true });
  else console.error(`cross-version: ${scratch} is left in place because a junction could not be removed`);
}
process.exitCode = failed ? 1 : 0;
