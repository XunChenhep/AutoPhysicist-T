import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exportReleaseSource, verifySourcePackage } from "./release-source.mjs";
import { isolatedReleaseGitEnvironment } from "./release-git-environment.mjs";

// Local Git is used only in the new export/clone directories. No remote is contacted,
// no Git repository is created in the user's source checkout, and no service is stopped.
const root = fileURLToPath(new URL("..", import.meta.url));
function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: isolatedReleaseGitEnvironment() });
    let output = "";
    child.stdout.on("data", bytes => { output += bytes.toString(); });
    child.stderr.on("data", bytes => { output += bytes.toString(); });
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve(output) : reject(new Error(`${command} ${args[0]} failed (${code}): ${output.slice(-4000)}`)));
  });
}
const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--parent") throw new Error("Use --parent EXISTING_PARENT. A new unique validation directory will be created below it.");
const parent = await fs.realpath(path.resolve(args[1]));
const realRoot = await fs.realpath(root);
if ((parent === realRoot || parent.startsWith(realRoot + path.sep)) && !parent.startsWith(path.join(realRoot, "output") + path.sep))
  throw new Error("In-project validation must use a directory below output, outside all source roots.");
const area = await fs.mkdtemp(path.join(parent, "autophysicist-clean-release-"));
const source = path.join(area, "source-package"), clone = path.join(area, "clean-clone");
await fs.mkdir(path.join(area, "empty-git-template"));
const packaged = await exportReleaseSource({ root, destination: source });
await run("git", ["-c", "core.autocrlf=false", "init", "--template", path.join(area, "empty-git-template"), source], root);
await run("git", ["-c", "core.autocrlf=false", "add", "--", "."], source);
const staged = (await run("git", ["-c", "core.quotepath=false", "ls-files", "-z"], source)).split("\0").filter(Boolean).sort();
const manifest = JSON.parse(await fs.readFile(path.join(source, "release-package-manifest.json"), "utf8"));
const required = [...manifest.entries.map(entry => entry.file), "release-package-manifest.json"].sort();
if (JSON.stringify(staged) !== JSON.stringify(required)) throw new Error("Git staging omitted or added files relative to the source package. No commit/clone was made; inspect the preserved validation directory.");
await run("git", ["-c", "user.name=AutoPhysicist local verification", "-c", "user.email=local-verification@example.invalid", "-c", "commit.gpgSign=false", "commit", "--no-verify", "-m", "Local source-only release verification; not a publication"], source);
await run("git", ["-c", "core.autocrlf=false", "clone", "--no-hardlinks", "--local", "--template", path.join(area, "empty-git-template"), source, clone], root);
const verified = await verifySourcePackage(clone);
if (verified.releaseFingerprint !== packaged.releaseFingerprint) throw new Error("The fresh clone does not match the source release.");
const receipt = { schemaVersion: "autophysicist-clean-clone-v1", sourceRoot: root, area, clone, localOnly: true, uploadedToGitHub: false,
  installed: false, functionalSmokePassed: false, commit: (await run("git", ["rev-parse", "HEAD"], clone)).trim(), ...verified };
await fs.writeFile(path.join(area, "clean-clone-receipt.json"), JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify(receipt, null, 2));
