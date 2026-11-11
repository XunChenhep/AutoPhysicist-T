import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RELEASE_CONTRACT_SCHEMA, assertReleaseCompatibility, validateReleaseContract } from "../shared/release-contract.mjs";

export const RELEASE_OUTPUTS = Object.freeze({
  frontend: "shared/release-contract.generated.mjs",
  frontendTypes: "shared/release-contract.generated.d.mts",
  backend: "server/src/generated/releaseContract.generated.ts",
});
const GENERATED = new Set(Object.values(RELEASE_OUTPUTS));
export const RELEASE_SOURCE_ROOTS = Object.freeze(["src", "server/src", "shared", "tools", "public"]);
export const RELEASE_SOURCE_FILES = Object.freeze(["package.json", "package-lock.json", "server/package.json", "server/package-lock.json",
  "workflow-definition.json", "index.html", "vite.config.ts", "tsconfig.json", "tsconfig.app.json", "tsconfig.node.json",
  "server/tsconfig.json", "eslint.config.js", "start_autophysicist.bat", "start_autophysicist.exe", ".gitattributes", ".gitignore",
  "requirements.txt", "requirements-lock-win64-py314.txt", "environment-contract.json"]);
const IGNORED_DIRECTORIES = new Set(["node_modules", "dist", "tests", "live-api", "__pycache__", ".runtime"]);
const SOURCE_EXTENSIONS = /\.(?:tsx?|mts|cts|jsx?|mjs|cjs|json|css|html|svg|png|jpe?g|webp|woff2?|ico|ps1|bat|py|cs)$/i;
const TEXT_EXTENSIONS = /\.(?:tsx?|mts|cts|jsx?|mjs|cjs|json|txt|css|html|svg|ps1|bat|py|cs)$/i;
const sha256 = value => createHash("sha256").update(value).digest("hex");

export function getReleaseProjectRoot() { return fileURLToPath(new URL("..", import.meta.url)); }

function portableBytes(name, bytes) {
  // Windows CRLF and Unix LF checkouts produce the same identity; binary assets do not change.
  return TEXT_EXTENSIONS.test(name) || name === ".gitattributes" || name === ".gitignore"
    ? Buffer.from(bytes.toString("utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), "utf8") : bytes;
}

export async function listReleaseSourceNames(root) {
  const names = new Set();
  async function visit(relative) {
    const full = path.join(root, relative);
    let entries;
    try {
      const directory = await fs.lstat(full);
      if (!directory.isDirectory() || directory.isSymbolicLink()) throw new Error(`Release source must be a real directory: ${relative}`);
      entries = await fs.readdir(full, { withFileTypes: true });
    }
    catch (error) { if (error.code === "ENOENT" && relative === "public") return; throw error; }
    for (const entry of entries) {
      const name = `${relative}/${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error(`Release source must not be a symbolic link: ${name}`);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(entry.name) && !entry.name.startsWith(".")) await visit(name);
      } else if (entry.isFile() && SOURCE_EXTENSIONS.test(name) && !GENERATED.has(name)) names.add(name);
    }
  }
  for (const directory of RELEASE_SOURCE_ROOTS) await visit(directory);
  for (const name of RELEASE_SOURCE_FILES) {
    const entry = await fs.lstat(path.join(root, name));
    if (!entry.isFile() || entry.isSymbolicLink()) throw new Error(`Release source must be a regular file: ${name}`);
    names.add(name);
  }
  return [...names].sort();
}

export async function createReleaseContract(projectRoot) {
  const root = path.resolve(projectRoot);
  const names = await listReleaseSourceNames(root);
  const entries = await Promise.all(names.map(async name => ({ name, sha256: sha256(portableBytes(name, await fs.readFile(path.join(root, name)))) })));
  const sourceFingerprint = sha256(JSON.stringify(entries));
  const workflowFingerprint = entries.find(entry => entry.name === "workflow-definition.json").sha256;
  const capacityPath = path.join(root, "shared/model-capacity.mjs");
  const capacityCodeHash = entries.find(entry => entry.name === "shared/model-capacity.mjs").sha256;
  const policyModule = await import(`${pathToFileURL(capacityPath).href}?release=${capacityCodeHash}`);
  const modelCapacity = {
    id: policyModule.MODEL_CAPACITY_POLICY?.id,
    contextTokens: policyModule.MODEL_CAPACITY_POLICY?.contextTokens,
    maxOutputTokens: policyModule.MODEL_CAPACITY_POLICY?.maxOutputTokens,
    safetyTokens: policyModule.MODEL_CAPACITY_POLICY?.safetyTokens,
    responseBytes: policyModule.MODEL_CAPACITY_RESPONSE_BYTES,
    httpJsonBytes: policyModule.MODEL_CAPACITY_HTTP_JSON_BYTES,
  };
  const packageVersion = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8")).version;
  const capacityFingerprint = sha256(JSON.stringify(modelCapacity));
  const body = { schemaVersion: RELEASE_CONTRACT_SCHEMA, application: "autophysicist", packageVersion,
    sourceFingerprint, workflowFingerprint, capacityFingerprint, modelCapacity, sourceFileCount: entries.length };
  const contract = { ...body, fingerprint: sha256(JSON.stringify(body)) };
  if (!validateReleaseContract(contract)) throw new Error("The source release contract or shared capacity policy is invalid.");
  return contract;
}

export function renderReleaseOutputs(contract) {
  const literal = JSON.stringify(contract, null, 2);
  const header = "// Generated by tools/release-contract.mjs. Do not edit; no host paths or credentials are stored.\n";
  return {
    [RELEASE_OUTPUTS.frontend]: `${header}export const FRONTEND_RELEASE_CONTRACT = Object.freeze(${literal});\n`,
    [RELEASE_OUTPUTS.frontendTypes]: `${header}import type { ReleaseContract } from "./release-contract.mjs";\nexport const FRONTEND_RELEASE_CONTRACT: Readonly<ReleaseContract>;\n`,
    [RELEASE_OUTPUTS.backend]: `${header}export const GENERATED_BACKEND_RELEASE_CONTRACT = ${literal} as const;\n`,
  };
}

export async function prepareReleaseContract(root) {
  const contract = await createReleaseContract(root);
  for (const [name, text] of Object.entries(renderReleaseOutputs(contract))) {
    const filename = path.join(root, name);
    await fs.mkdir(path.dirname(filename), { recursive: true });
    let existing;
    try { existing = await fs.readFile(filename, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (existing !== text) await fs.writeFile(filename, text, "utf8");
  }
  return contract;
}

export async function checkReleaseContract(root) {
  const contract = await createReleaseContract(root);
  for (const [name, expected] of Object.entries(renderReleaseOutputs(contract))) {
    let actual;
    try { actual = await fs.readFile(path.join(root, name), "utf8"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    if (actual?.replace(/\r\n?/g, "\n") !== expected) {
      throw new Error(`Release snapshot is missing or stale: ${name}. Run npm run release:prepare after source changes, then rebuild and restart at a safe checkpoint.`);
    }
  }
  return contract;
}

export async function checkBuiltReleaseContract(root) {
  const expected = await checkReleaseContract(root);
  const compiledPath = path.join(root, "server/dist/generated/releaseContract.generated.js");
  const compiledHash = sha256(await fs.readFile(compiledPath));
  const compiled = await import(`${pathToFileURL(compiledPath).href}?release=${compiledHash}`);
  assertReleaseCompatibility(expected, compiled.GENERATED_BACKEND_RELEASE_CONTRACT);
  const frontend = JSON.parse(await fs.readFile(path.join(root, "dist/release-contract.json"), "utf8"));
  assertReleaseCompatibility(expected, frontend);
  return expected;
}

async function main() {
  const args = process.argv.slice(2);
  const supported = new Set(["--prepare", "--check", "--check-build", "--print", "--root"]);
  if (args.some((arg, index) => !supported.has(arg) && args[index - 1] !== "--root")) throw new Error("Unknown release-contract argument.");
  const index = args.indexOf("--root");
  const root = index >= 0 ? args[index + 1] : fileURLToPath(new URL("..", import.meta.url));
  if (!root || (index >= 0 && root.startsWith("--"))) throw new Error("--root requires a project directory.");
  const modes = args.filter(arg => supported.has(arg) && arg !== "--root");
  if (modes.length !== 1) throw new Error("Choose exactly one release-contract mode.");
  const mode = modes[0];
  const contract = mode === "--prepare" ? await prepareReleaseContract(root)
    : mode === "--check" ? await checkReleaseContract(root)
      : mode === "--check-build" ? await checkBuiltReleaseContract(root) : await createReleaseContract(root);
  process.stdout.write(mode === "--print" ? `${JSON.stringify(contract)}\n`
    : `AutoPhysicist release ${contract.fingerprint} verified (${contract.sourceFileCount} source files; ${mode.slice(2)}).\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
