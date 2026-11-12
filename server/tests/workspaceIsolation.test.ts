import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { resolveNewSessionWorkspacePath } from "../src/services/storage.js";

const appRoot = path.resolve("..");

test("new sessions never expose the repository root or private app-data as their workspace", () => {
  const expected = path.join(appRoot, "research-workspace");
  assert.equal(resolveNewSessionWorkspacePath(appRoot), expected);
  assert.equal(resolveNewSessionWorkspacePath(path.join(appRoot, "app-data")), expected);
  assert.equal(resolveNewSessionWorkspacePath(path.join(appRoot, "app-data", "nested")), expected);
});

test("an explicitly separate research workspace is preserved", () => {
  const externalWorkspace = path.join(os.tmpdir(), "autophysicist-research-workspace");
  assert.equal(resolveNewSessionWorkspacePath(externalWorkspace), path.resolve(externalWorkspace));
});
