import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PACKAGE_ROOTS, PACKAGE_FILES, exportReleaseSource, verifySourcePackage, privatePackagePath } from "../release-source.mjs";
import { prepareReleaseContract } from "../release-contract.mjs";
import { isolatedReleaseGitEnvironment } from "../release-git-environment.mjs";

const actual = fileURLToPath(new URL("../..", import.meta.url));
async function fixture(t) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-source-export-"));
  t.after(async () => {
    assert.equal(path.dirname(parent), path.resolve(os.tmpdir()));
    assert.ok(path.basename(parent).startsWith("autophysicist-source-export-"));
    await fs.rm(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const root = path.join(parent, "source"); await fs.mkdir(root);
  for (const directory of PACKAGE_ROOTS) {
    await fs.mkdir(path.join(root, directory), { recursive: true });
    await fs.writeFile(path.join(root, directory, ".gitkeep"), "");
  }
  for (const file of PACKAGE_FILES) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), file.endsWith("package.json") ? '{"type":"module","version":"0.1.0"}\n' : file.endsWith(".json") ? '{}\n' : 'synthetic portable source\r\n');
  }
  await fs.copyFile(path.join(actual, "shared/model-capacity.mjs"), path.join(root, "shared/model-capacity.mjs"));
  await fs.writeFile(path.join(root, "src/feature.ts"), "export const present=true;\r\n");
  await fs.writeFile(path.join(root, "server/tests/feature.test.ts"), "// synthetic test inventory\n");
  await prepareReleaseContract(root);
  return { root, destination: path.join(parent, "package"), parent };
}
test("source export retains runtime, generated files, tests and docs without private runtime data", async t => {
  const f = await fixture(t);
  for (const name of ["app-data/private.json", ".venv/private.txt", "data/models.json", ".env", "output/private.txt", "server/dist/private.js"]) {
    await fs.mkdir(path.dirname(path.join(f.root, name)), { recursive: true }); await fs.writeFile(path.join(f.root, name), "synthetic-secret-not-for-export");
  }
  const receipt = await exportReleaseSource(f);
  assert.equal((await verifySourcePackage(f.destination)).releaseFingerprint, receipt.releaseFingerprint);
  for (const name of ["app-data", ".venv", "data/models.json", ".env", "output", "server/dist"]) await assert.rejects(fs.stat(path.join(f.destination, name)), { code: "ENOENT" });
  assert.equal(await fs.readFile(path.join(f.destination, "src/feature.ts"), "utf8"), "export const present=true;\n");
  assert.ok((await fs.stat(path.join(f.destination, "server/tests/feature.test.ts"))).isFile());
  const manifest = await fs.readFile(path.join(f.destination, "release-package-manifest.json"), "utf8");
  assert.ok(!manifest.includes(f.root)); assert.ok(!manifest.includes("synthetic-secret"));
});
// Byte-only source fixtures: no PowerShell process, service or real credential.
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
for (const bomCount of [0, 1, 2]) {
  test(`UTF-8 PowerShell export preserves ${bomCount} original BOMs and Chinese text while normalizing CRLF; manifest pins the shipped bytes`, async t => {
    const f = await fixture(t), relative = "tools/synthetic-encoding.ps1";
    const text = "# Synthetic encoding fixture, never executed\r\nWrite-Output '中文路径与编码'\r\n";
    const prefix = Buffer.concat(Array.from({ length: bomCount }, () => UTF8_BOM));
    const original = Buffer.concat([prefix, Buffer.from(text, "utf8")]);
    const expected = Buffer.concat([prefix, Buffer.from(text.replace(/\r\n/g, "\n"), "utf8")]);
    const source = path.join(f.root, relative), copied = path.join(f.destination, relative);
    await fs.writeFile(source, original);
    await prepareReleaseContract(f.root);
    const receipt = await exportReleaseSource(f);
    const actualBytes = await fs.readFile(copied);
    assert.deepEqual(actualBytes, expected, "BOM bytes are retained, never invented; only the existing newline policy changes bytes");
    assert.deepEqual(await fs.readFile(source), original, "export never rewrites the original source");
    assert.equal(actualBytes.toString("utf8").includes("中文路径与编码"), true);
    assert.equal(actualBytes.includes(Buffer.from("\r")), false);
    const manifest = JSON.parse(await fs.readFile(path.join(f.destination, "release-package-manifest.json"), "utf8"));
    const entry = manifest.entries.find(item => item.file === relative);
    assert.equal(entry.byteLength, actualBytes.length);
    assert.equal(entry.sha256, digest(actualBytes));
    assert.equal(entry.sha256, digest(expected));
    assert.equal((await verifySourcePackage(f.destination)).releaseFingerprint, receipt.releaseFingerprint);
    if (bomCount === 1) {
      await fs.writeFile(copied, actualBytes.subarray(UTF8_BOM.length));
      await assert.rejects(verifySourcePackage(f.destination), /differs from its manifest/, "BOM-only mutation is rejected even though release fingerprints normalize BOM");
    }
  });
}
for (const bomCount of [1, 2, 3]) {
  test(`semantic private-key rejection removes ${bomCount} leading BOMs without exporting or rewriting the synthetic source`, async t => {
    const f = await fixture(t), file = path.join(f.root, "docs/synthetic-private.txt");
    const original = Buffer.concat([...Array.from({ length: bomCount }, () => UTF8_BOM),
      Buffer.from("-----BEGIN PRIVATE KEY-----\r\nSYNTHETIC-NOT-A-REAL-KEY\r\n", "utf8")]);
    await fs.writeFile(file, original);
    await assert.rejects(exportReleaseSource(f), /Private key material/);
    await assert.rejects(fs.stat(f.destination), { code: "ENOENT" });
    assert.deepEqual(await fs.readFile(file), original);
  });
}
test("a BOM does not make invalid UTF-8 PowerShell source exportable", async t => {
  const f = await fixture(t), file = path.join(f.root, "tools/synthetic-invalid.ps1");
  const original = Buffer.concat([UTF8_BOM, Buffer.from([0xc3, 0x28])]);
  await fs.writeFile(file, original);
  await prepareReleaseContract(f.root);
  await assert.rejects(exportReleaseSource(f), TypeError);
  await assert.rejects(fs.stat(f.destination), { code: "ENOENT" });
  assert.deepEqual(await fs.readFile(file), original);
});
test("an existing destination is never overwritten or cleaned", async t => {
  const f = await fixture(t); await fs.mkdir(f.destination); await fs.writeFile(path.join(f.destination, "user.txt"), "keep");
  await assert.rejects(exportReleaseSource(f), { code: "EEXIST" });
  assert.equal(await fs.readFile(path.join(f.destination, "user.txt"), "utf8"), "keep");
});
test("copied source mutations and omissions fail manifest verification", async t => {
  const f = await fixture(t); await exportReleaseSource(f);
  await fs.appendFile(path.join(f.destination, "src/feature.ts"), "// changed\n");
  await assert.rejects(verifySourcePackage(f.destination), /differs from its manifest/);
});
test("private key material fails before creating a package", async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.root, "docs/private.txt"), "-----BEGIN PRIVATE KEY-----\nsynthetic-test-only\n");
  await assert.rejects(exportReleaseSource(f), /Private key material/);
  await assert.rejects(fs.stat(f.destination), { code: "ENOENT" });
});
test("a linked source directory cannot pull external files into a package", async t => {
  const f = await fixture(t); const outside = path.join(f.parent, "outside"); await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "external.txt"), "synthetic outside file");
  await fs.symlink(outside, path.join(f.root, "docs", "linked"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(exportReleaseSource(f), /Source links/);
  await assert.rejects(fs.stat(f.destination), { code: "ENOENT" });
});
test("private path policy covers source-only exclusions without hiding example configuration", () => {
  for (const name of [".env", ".env.local", "app-data/session.json", "data/models.json.bak", "server/node_modules/x.js", "tools/live-api/session.json"])
    assert.equal(privatePackagePath(name), true, name);
  for (const name of [".env.example", "data/models.example.json", "docs/guide.md", "server/tests/session.test.ts"])
    assert.equal(privatePackagePath(name), false, name);
});
test("in-project exports cannot pollute shipped source directories", async t => {
  const f = await fixture(t);
  await assert.rejects(exportReleaseSource({ ...f, destination: path.join(f.root, "tools", "accidental-package") }), /outside all source roots/);
  await assert.rejects(fs.stat(path.join(f.root, "tools", "accidental-package")), { code: "ENOENT" });
});
test("local Git verification strips every inherited Git path and injected configuration", () => {
  const environment = isolatedReleaseGitEnvironment({ PATH: "keep", GIT_DIR: "foreign", GIT_WORK_TREE: "foreign", GIT_INDEX_FILE: "foreign",
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: "foreign", git_object_directory: "foreign" });
  assert.equal(environment.PATH, "keep");
  assert.deepEqual(Object.keys(environment).filter(key => key.toUpperCase().startsWith("GIT_")).sort(), ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_TERMINAL_PROMPT"]);
  assert.equal(environment.GIT_TERMINAL_PROMPT, "0");
});
