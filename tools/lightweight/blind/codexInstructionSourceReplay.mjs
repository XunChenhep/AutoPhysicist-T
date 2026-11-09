// Read-only, explicitly versioned replay of an original neutral instruction
// locator. No record rewriting, replacement source search, Native or authority.
import { promises as fs } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ensure, samePath, sha256 } from "./common.mjs";
import { DIRECT_INSTRUCTION_VERSION, DIRECT_INSTRUCTION_SHA, CODEX_DIRECT_INSTRUCTION_BYTES } from "./codexDirectInput.mjs";

export const CODEX_INSTRUCTION_SOURCE_REPLAY_POLICY = "codex-direct-instruction-source-reference-v1";
export const CODEX_INSTRUCTION_SOURCE_REPLAY_SCHEMA = "lightweight-codex-instruction-source-replay-v1";
const CODE = "CODEX_DIRECT_INSTRUCTION_SOURCE_INVALID", BASENAME = "instruction-codex-direct-v1.txt";
const need = (condition, message) => ensure(condition, CODE, message);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const exact = value => object(value) && isDeepStrictEqual(Object.keys(value).sort(), ["bytes", "sha256", "sourceFile", "version"]);
const fileIdentity = stat => ({ dev: String(stat.dev), ino: String(stat.ino), size: String(stat.size), nlink: String(stat.nlink),
  mtime: String(stat.mtimeNs ?? stat.mtimeMs), ctime: String(stat.ctimeNs ?? stat.ctimeMs) });
const sameFile = (a, b) => isDeepStrictEqual(fileIdentity(a), fileIdentity(b));

function validateInstruction(value) {
  need(exact(value) && value.version === DIRECT_INSTRUCTION_VERSION && value.bytes === CODEX_DIRECT_INSTRUCTION_BYTES
    && value.sha256 === DIRECT_INSTRUCTION_SHA, "Only the complete known direct instruction identity may replay.");
  need(typeof value.sourceFile === "string" && path.isAbsolute(value.sourceFile)
    && !/^(?:\\\\|\/\/)/.test(value.sourceFile) && path.basename(value.sourceFile) === BASENAME,
  "Only the original absolute local neutral-instruction locator may be read.");
}

async function inspectDirectories(file, expected = null) {
  const directories = [];
  for (let directory = path.dirname(path.resolve(file)); ; directory = path.dirname(directory)) {
    const stat = await fs.lstat(directory, { bigint: true }), canonical = await fs.realpath(directory);
    need(stat.isDirectory() && !stat.isSymbolicLink() && samePath(canonical, directory), "An instruction source ancestor redirects its locator.");
    directories.push({ directory, canonical, dev: String(stat.dev), ino: String(stat.ino) });
    if (path.dirname(directory) === directory) break;
  }
  need(expected === null || isDeepStrictEqual(directories, expected), "An instruction source ancestor changed during replay.");
  return directories;
}

async function inspectLeaf(file, expected = null) {
  const stat = await fs.lstat(file, { bigint: true }), canonical = await fs.realpath(file);
  need(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1n && stat.size === BigInt(CODEX_DIRECT_INSTRUCTION_BYTES)
    && samePath(canonical, file), "The bound instruction is not a canonical single-link regular 578-byte source.");
  need(expected === null || sameFile(stat, expected.stat) && canonical === expected.canonical, "The original instruction source identity or locator changed.");
  return { stat, canonical };
}

async function readBounded(witness) {
  const before = await witness.handle.stat({ bigint: true });
  need(before.isFile() && sameFile(before, witness.leaf.stat), "The opened instruction handle does not match its original source.");
  const buffer = Buffer.alloc(CODEX_DIRECT_INSTRUCTION_BYTES + 1);
  let used = 0;
  while (used < buffer.length) {
    const { bytesRead } = await witness.handle.read(buffer, used, buffer.length - used, used);
    if (bytesRead === 0) break;
    used += bytesRead;
  }
  need(used === CODEX_DIRECT_INSTRUCTION_BYTES && sha256(buffer.subarray(0, used)) === DIRECT_INSTRUCTION_SHA,
    "The bounded original instruction bytes differ from the known neutral instruction.");
  const after = await witness.handle.stat({ bigint: true });
  need(sameFile(before, after), "The opened instruction source changed while its bytes were read.");
}

async function openWitness(sourceFile) {
  const directories = await inspectDirectories(sourceFile), leaf = await inspectLeaf(sourceFile);
  const handle = await fs.open(sourceFile, "r"), witness = { sourceFile, directories, leaf, handle };
  try {
    await inspectDirectories(sourceFile, directories); await inspectLeaf(sourceFile, leaf); await readBounded(witness);
    return witness;
  } catch (error) { await handle.close(); throw error; }
}

async function fence(witness) {
  await inspectDirectories(witness.sourceFile, witness.directories);
  await inspectLeaf(witness.sourceFile, witness.leaf);
  await readBounded(witness);
  await inspectLeaf(witness.sourceFile, witness.leaf);
  await inspectDirectories(witness.sourceFile, witness.directories);
}
const metadata = witness => ({ bytes: CODEX_DIRECT_INSTRUCTION_BYTES, sha256: DIRECT_INSTRUCTION_SHA,
  canonicalPath: witness.leaf.canonical, fileIdentity: fileIdentity(witness.leaf.stat) });

/** The caller must separately bind the saved observation/launch/profile bytes.
 * This proves only both known instruction sources at the read window. It never
 * proves that a caller-supplied locator belonged to an original Native run. */
export async function replayCodexInstructionSource({ recordedInstruction, currentInstruction, policy = null } = {}) {
  validateInstruction(recordedInstruction); validateInstruction(currentInstruction);
  need(policy === null || policy === CODEX_INSTRUCTION_SOURCE_REPLAY_POLICY, "Unknown instruction source replay policy.");
  need(policy !== null || isDeepStrictEqual(recordedInstruction, currentInstruction), "The legacy default cannot change an instruction source pointer.");
  const witnesses = [];
  try {
    const original = await openWitness(recordedInstruction.sourceFile); witnesses.push(original);
    const current = await openWitness(currentInstruction.sourceFile); witnesses.push(current);
    await fence(original); await fence(current);
    await inspectLeaf(original.sourceFile, original.leaf); await inspectDirectories(original.sourceFile, original.directories);
    return { schemaVersion: CODEX_INSTRUCTION_SOURCE_REPLAY_SCHEMA, policy, verified: true,
      sourceFile: recordedInstruction.sourceFile, currentSourceFile: currentInstruction.sourceFile,
      locationChanged: !samePath(recordedInstruction.sourceFile, currentInstruction.sourceFile),
      original: metadata(original), current: metadata(current), authorMutationAuthorized: false };
  } catch (error) {
    if (error?.code === CODE) throw error;
    need(false, "The bound instruction source is absent, unreadable or changed.");
  } finally {
    const closed = await Promise.allSettled(witnesses.map(witness => witness.handle.close()));
    need(closed.every(row => row.status === "fulfilled"), "An instruction source handle did not close cleanly.");
  }
}
