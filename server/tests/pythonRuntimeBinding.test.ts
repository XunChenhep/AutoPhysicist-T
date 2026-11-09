import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { buildPythonCandidates, StorageService } from "../src/services/storage.js";
import { formatRuntimeCapabilityDescriptorForMode } from "../src/services/orchestrator.js";
import type { PythonRuntimeInfo } from "../src/types.js";

const appRoot = path.resolve("test-application");
const researchWorkspace = path.join(appRoot, "research-workspace");

test("separate research workspace uses the prepared application venv before system fallbacks", () => {
  const candidates = buildPythonCandidates(researchWorkspace, appRoot, {});
  const workspaceCandidates = candidates.filter((entry) => /^workspace \.?venv$/.test(entry.source));
  const applicationCandidates = candidates.filter((entry) => entry.source === "application .venv");
  assert.equal(workspaceCandidates.length, 4);
  assert.deepEqual(applicationCandidates.map((entry) => entry.executable), [
    path.join(appRoot, ".venv", "Scripts", "python.exe"),
    path.join(appRoot, ".venv", "bin", "python"),
  ]);
  assert.ok(workspaceCandidates.every((entry) => candidates.indexOf(entry) < candidates.indexOf(applicationCandidates[0])));
  const firstSystemFallback = candidates.findIndex((entry) => entry.source === "python launcher");
  assert.ok(applicationCandidates.every((entry) => candidates.indexOf(entry) < firstSystemFallback));
  assert.ok(candidates.some((entry) => entry.executable === "python" && entry.source === "PATH"));
});

test("explicit Python overrides remain ahead of workspace and prepared application environments", () => {
  const explicitExecutable = path.join(appRoot, "custom", "python.exe");
  const explicitPath = path.join(appRoot, "other", "python.exe");
  const candidates = buildPythonCandidates(researchWorkspace, appRoot, {
    PYTHON_EXECUTABLE: explicitExecutable,
    PYTHON_PATH: explicitPath,
  });
  assert.deepEqual(candidates.slice(0, 2), [
    { executable: explicitExecutable, source: "environment" },
    { executable: explicitPath, source: "environment" },
  ]);
  assert.equal(candidates[2].source, "workspace .venv");
});

test("empty installation prefixes never create relative Conda or user-install candidates", () => {
  for (const environment of [{}, { CONDA_PREFIX: " ", USERPROFILE: " ", LOCALAPPDATA: " " }]) {
    const candidates = buildPythonCandidates(researchWorkspace, appRoot, environment);
    assert.ok(candidates.every(entry => !["conda prefix", "anaconda", "miniconda", "user install"].includes(entry.source)));
    assert.deepEqual(candidates.filter(entry => !path.isAbsolute(entry.executable) && !path.win32.isAbsolute(entry.executable)).map(entry => entry.executable),
      ["py", "python", "python3"]);
  }
});

test("nonempty installation prefixes retain their original position and absolute paths", () => {
  const conda = path.join(appRoot, "Conda"), user = path.join(appRoot, "User"), local = path.join(user, "AppData", "Local");
  const candidates = buildPythonCandidates(researchWorkspace, appRoot, { CONDA_PREFIX: conda, USERPROFILE: user, LOCALAPPDATA: local });
  const condaCandidate = candidates.find(entry => entry.source === "conda prefix");
  assert.deepEqual(condaCandidate, { executable: path.join(conda, "python.exe"), source: "conda prefix" });
  assert.ok(candidates.indexOf(condaCandidate!) < candidates.findIndex(entry => entry.executable === "py"));
  assert.deepEqual(candidates.filter(entry => entry.source === "user install").map(entry => entry.executable),
    ["Python313", "Python312", "Python311", "Python310", "Python39"].map(version => path.join(local, "Programs", "Python", version, "python.exe")));
  assert.ok(candidates.filter(entry => ["conda prefix", "anaconda", "miniconda", "user install"].includes(entry.source)).every(entry => path.isAbsolute(entry.executable)));
});

test("application-root sessions deduplicate the shared venv without replacing workspace priority", () => {
  const candidates = buildPythonCandidates(appRoot, appRoot, {});
  const executable = path.join(appRoot, ".venv", "Scripts", "python.exe");
  assert.deepEqual(candidates.filter((entry) => entry.executable === executable), [
    { executable, source: "workspace .venv" },
  ]);
  assert.equal(new Set(candidates.map((entry) => entry.executable.toLowerCase())).size, candidates.length);
});

test("default application candidate matches the project-root venv prepared by the launcher", () => {
  const candidates = buildPythonCandidates(researchWorkspace, undefined, {});
  assert.ok(candidates.some((entry) =>
    entry.source === "application .venv" &&
    entry.executable === path.resolve(import.meta.dirname, "..", "..", ".venv", "Scripts", "python.exe"),
  ));
});

test("runtime resolution remains workspace-scoped and reuses one interpreter across capability and execution lookups", async () => {
  const storage = new StorageService();
  const lookups: string[] = [];
  const internal = storage as unknown as {
    detectPythonRuntime(workspacePath: string): Promise<PythonRuntimeInfo>;
  };
  internal.detectPythonRuntime = async (workspacePath) => {
    lookups.push(workspacePath);
    return {
      detected: true,
      executable: path.join(workspacePath, ".venv", "Scripts", "python.exe"),
      source: "workspace .venv",
      checkedAt: "2026-09-07T00:00:00.000Z",
    };
  };
  const ideationRuntime = await storage.getRuntimeInfo(false, researchWorkspace);
  const executionRuntime = await storage.getRuntimeInfo(false, researchWorkspace);
  assert.strictEqual(executionRuntime, ideationRuntime);
  assert.deepEqual(lookups, [researchWorkspace]);
  const otherWorkspace = path.join(appRoot, "other-research-workspace");
  const otherRuntime = await storage.getRuntimeInfo(false, otherWorkspace);
  assert.notEqual(otherRuntime.python.executable, executionRuntime.python.executable);
  assert.deepEqual(lookups, [researchWorkspace, otherWorkspace]);
});

test("capability descriptor distinguishes status tails from complete persisted review evidence", () => {
  const descriptor = formatRuntimeCapabilityDescriptorForMode(false).join("\n");
  assert.match(descriptor, /Live status shows only the last \d+ characters of each stream/);
  assert.match(descriptor, /Complete persisted stdout\/stderr logs and declared text outputs are supplied as review evidence/);
  assert.doesNotMatch(descriptor, /characters of each stream come back for review/);
});

test("capability descriptor separates resumable workflow checkpoints from numerical-process state", () => {
  const descriptor = formatRuntimeCapabilityDescriptorForMode(false).join("\n");
  assert.match(descriptor, /same resolved interpreter as the capability inventory/);
  assert.match(descriptor, /Workflow and code-authoring checkpoints can be resumed or reused/);
  assert.match(descriptor, /does not automatically restore an interrupted Python process's numerical state/);
  assert.doesNotMatch(descriptor, /There is no checkpoint or resume/);
  assert.match(descriptor, /default wall-clock deadline/);
  assert.match(descriptor, /explicit deadline extension/);
  assert.match(descriptor, /manual bounded-execution path also terminates/);
});

test("capability descriptor separates catalogue adapters from explicit public URL retrieval", () => {
  for (const mode of [false, true]) {
    const descriptor = formatRuntimeCapabilityDescriptorForMode(mode).join("\n");
    assert.match(descriptor, /Other catalogues have no built-in keyword-search adapter/);
    assert.match(descriptor, /an explicit public HTTPS URL named by an upstream artifact can still be retrieved under the transport limits above/);
    assert.match(descriptor, /reachability does not establish numerical-data readiness/);
    assert.doesNotMatch(descriptor, /No other catalogue or endpoint is reachable/);
  }
});
