import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkReleaseContract, listReleaseSourceNames, RELEASE_OUTPUTS, RELEASE_SOURCE_FILES } from "./release-contract.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const PACKAGE_ROOTS = Object.freeze(["src", "server/src", "server/tests", "shared", "tools", "public", "docs", ".github"]);
export const PACKAGE_FILES = Object.freeze([...RELEASE_SOURCE_FILES, ...Object.values(RELEASE_OUTPUTS), "README.md", "MIGRATION_AND_DEVELOPMENT.md",
  "V4_EXECUTION_PLAN.md", ".env.example", "data/models.example.json", "data/settings.example.json"]);
const OMIT_DIRS = new Set(["node_modules", "dist", "app-data", ".venv", "venv", ".git", ".runtime", ".tmp", "__pycache__", "live-api", "output", "research-workspace"]);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
// ignoreBOM keeps the original UTF-8 signature as text instead of consuming it.
// Only line endings are normalized; BOM presence is part of the shipped bytes.
const sourceBytes = (file, bytes) => /\.(?:[cm]?[jt]sx?|json|md|txt|yml|yaml|css|html|svg|ps1|bat|py|tex|bib|cs)$/i.test(file)
  || [".gitattributes", ".gitignore", ".env.example"].includes(file)
  ? Buffer.from(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes).replace(/\r\n?/g, "\n")) : bytes;
const portable = (root, file) => {
  const target = path.resolve(root, file);
  if (!target.startsWith(path.resolve(root) + path.sep) || file.includes("\\") || file.split("/").some(part => !part || [".", ".."].includes(part)))
    throw new Error("Package paths must remain inside their explicit root.");
  return target;
};
export function privatePackagePath(file) {
  return file.split("/").some(part => OMIT_DIRS.has(part) || part.startsWith(".tmp_") || part.startsWith("tmp_") || part.startsWith("tmp-"))
    || /(?:^|\/)(?:models\.json(?:\.bak)?|settings\.json|\.env(?:\..*)?)$/.test(file) && file !== ".env.example"
    || /\.(?:bak|log|pyc|pfx|p12)$/i.test(file);
}
async function safeFile(root, file) {
  const target = portable(root, file);
  let cursor = root;
  for (const part of file.split("/")) {
    cursor = path.join(cursor, part);
    if ((await fs.lstat(cursor)).isSymbolicLink()) throw new Error(`Source links cannot ship: ${file}`);
  }
  const stat = await fs.lstat(target);
  if (!stat.isFile()) throw new Error(`Required package file is not regular: ${file}`);
  if (stat.size > 32 * 1024 * 1024) throw new Error(`Unexpectedly large source file requires explicit review: ${file}`);
  return fs.readFile(target);
}
export async function packageFileNames(root) {
  const names = new Set();
  async function visit(relative) {
    if (privatePackagePath(relative)) return;
    const stat = await fs.lstat(portable(root, relative));
    if (stat.isSymbolicLink()) throw new Error(`Source links cannot ship: ${relative}`);
    if (stat.isDirectory()) {
      for (const entry of await fs.readdir(portable(root, relative))) await visit(`${relative}/${entry}`);
    } else if (stat.isFile()) names.add(relative);
    else throw new Error(`Unsupported source entry: ${relative}`);
  }
  for (const directory of PACKAGE_ROOTS) await visit(directory);
  for (const file of PACKAGE_FILES) {
    if (privatePackagePath(file)) throw new Error(`Required file is excluded by privacy policy: ${file}`);
    await safeFile(root, file); names.add(file);
  }
  const license = "LICENSE.md";
  try {
    await fs.lstat(portable(root, license));
    await safeFile(root, license);
    names.add(license);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  for (const name of await listReleaseSourceNames(root)) if (!names.has(name)) throw new Error(`Runtime source would be omitted from package: ${name}`);
  return [...names].sort();
}
/** Copy source only. Never initializes Git in the user's checkout or overwrites an existing destination. */
export async function exportReleaseSource({ root = ROOT, destination }) {
  root = await fs.realpath(path.resolve(root));
  if (!destination) throw new Error("An explicit new destination directory is required.");
  destination = path.resolve(destination);
  if (destination === root || root.startsWith(destination + path.sep)) throw new Error("The source or an ancestor cannot be a package destination.");
  const parent = await fs.realpath(path.dirname(destination));
  destination = path.join(parent, path.basename(destination));
  if (destination === root || root.startsWith(destination + path.sep)) throw new Error("The resolved source or an ancestor cannot be a package destination.");
  if (destination.startsWith(root + path.sep) && !destination.startsWith(path.join(root, "output") + path.sep))
    throw new Error("In-project packages must remain under output, outside all source roots.");
  const release = await checkReleaseContract(root);
  const names = await packageFileNames(root);
  const prepared = [];
  for (const file of names) {
    const bytes = sourceBytes(file, await safeFile(root, file));
    // Semantic inspection must not let one or several leading BOMs hide a key
    // block. This never changes the artifact or its manifest's byte/SHA binding.
    const content = bytes.toString("utf8").replace(/^\uFEFF+/, "");
    // A scoped safeguard, not a general secret-scanning or publication-approval claim.
    if (/^-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----\r?$/m.test(content)) throw new Error(`Private key material cannot ship: ${file}`);
    prepared.push({ file, bytes, sha256: hash(bytes), byteLength: bytes.length });
  }
  await fs.mkdir(destination); // exclusive boundary: partial or previous exports remain recoverable, never replaced
  for (const entry of prepared) {
    const target = portable(destination, entry.file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, entry.bytes, { flag: "wx" });
  }
  const manifest = { schemaVersion: "autophysicist-source-package-v1", releaseFingerprint: release.fingerprint,
    sourceOnly: true, excludedPrivateRuntimePaths: true, privacyScope: "Known private runtime paths excluded; private-key blocks rejected. Review staged files before public upload.",
    entries: prepared.map(({ file, sha256, byteLength }) => ({ file, sha256, byteLength })) };
  manifest.manifestSha256 = hash(JSON.stringify(manifest));
  await fs.writeFile(path.join(destination, "release-package-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  const copied = await checkReleaseContract(destination);
  assert.equal(copied.fingerprint, release.fingerprint, "The copied package must retain the exact source release.");
  return { destination, fileCount: prepared.length, releaseFingerprint: release.fingerprint, manifestSha256: manifest.manifestSha256 };
}
export async function verifySourcePackage(root) {
  root = await fs.realpath(path.resolve(root));
  const manifest = JSON.parse(await fs.readFile(path.join(root, "release-package-manifest.json"), "utf8"));
  const { manifestSha256, ...body } = manifest;
  if (manifest.schemaVersion !== "autophysicist-source-package-v1" || hash(JSON.stringify(body)) !== manifestSha256 || !Array.isArray(manifest.entries))
    throw new Error("Source package manifest is invalid.");
  const seen = new Set();
  for (const entry of manifest.entries) {
    if (seen.has(entry.file) || privatePackagePath(entry.file)) throw new Error("Duplicate or private file in source manifest.");
    seen.add(entry.file);
    const bytes = await safeFile(root, entry.file);
    if (bytes.length !== entry.byteLength || hash(bytes) !== entry.sha256) throw new Error(`Copied source differs from its manifest: ${entry.file}`);
  }
  for (const required of await packageFileNames(root)) if (!seen.has(required)) throw new Error(`Package inventory omitted a required source/test/document: ${required}`);
  const release = await checkReleaseContract(root);
  if (release.fingerprint !== manifest.releaseFingerprint) throw new Error("Package release binding changed.");
  return { fileCount: seen.size, releaseFingerprint: release.fingerprint, manifestSha256 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), values = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!["--root", "--destination", "--verify"].includes(args[i]) || !args[i + 1] || values[args[i]]) throw new Error("Use --root PATH --destination NEW_PATH, or --verify PACKAGE_PATH.");
    values[args[i]] = args[i + 1];
  }
  if (values["--verify"] && (values["--root"] || values["--destination"])) throw new Error("Verification and export cannot be mixed.");
  console.log(JSON.stringify(values["--verify"] ? await verifySourcePackage(values["--verify"])
    : await exportReleaseSource({ root: values["--root"] ?? ROOT, destination: values["--destination"] }), null, 2));
}
