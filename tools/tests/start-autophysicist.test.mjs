import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("Windows launcher handles stable frontend modes, identity, reuse, readiness, and concurrent clicks", {
  skip: process.platform !== "win32",
  timeout: 30_000,
}, async () => {
  const script = fileURLToPath(new URL("./start-autophysicist.test.ps1", import.meta.url));
  const { stdout } = await promisify(execFile)("powershell.exe", [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
  ], { windowsHide: true, timeout: 25_000, maxBuffer: 1024 * 1024 });
  assert.match(stdout, /All 51 offline launcher tests passed/);
});
