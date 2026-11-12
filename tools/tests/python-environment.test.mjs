import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../..", import.meta.url));
test("Python environment contract guards use only standard-library isolated fixtures, never the running .venv", () => {
  const python = process.env.AP_V4_TEST_PYTHON ?? (process.platform === "win32" ? "python" : "python3");
  const result = spawnSync(python, ["-I", "-B", path.join(root, "tools/tests/test_python_environment.py"), "-v"], {
    encoding: "utf8", windowsHide: true, timeout: 30000,
  });
  assert.equal(result.status, 0, `${result.error?.message ?? ""}\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /Ran 11 tests/);
});

test("PDF prerequisite checks include PRD/REVTeX and fail passively on missing dependencies or pdflatex-only installs", { skip: process.platform !== "win32" }, () => {
  const result = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "tools/tests/check-pdf-environment.tests.ps1")], {
    encoding: "utf8", windowsHide: true, timeout: 30000,
  });
  assert.equal(result.status, 0, `${result.error?.message ?? ""}\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /4 PDF environment cases passed/);
  assert.match(result.stdout, /including PRD\/REVTeX/);
});
