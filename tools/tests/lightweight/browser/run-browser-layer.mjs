// Runs the lightweight browser layer (implementation plan M6 item 7; acceptance procedure V4):
// tools/tests/lightweight/browser/*.test.mjs, each file in its own process (node --test with the tsx loader of
// server/), a few files at a time. The page is built once (vite build of the working tree, into a temporary
// directory) and shared through AP_LW_BROWSER_DIST. Every harness binds 127.0.0.1:0 only; nothing listens on
// the main or isolated instance ports. The last lines report the wall time and any headless msedge left
// behind (none is expected: every test closes its browser).
//
// A run removes only what it created, so runs of other reviewers or agents sharing %TEMP% are left alone: the
// page and every harness root of this run live in one directory of its own (AP_LW_BROWSER_TMP), removed at
// the end; a leftover browser is one whose command line carries this run's tag (AP_LW_BROWSER_RUN, given to
// msedge by the harness), not any headless msedge that started meanwhile. The result JSON and screenshots go
// to output/lightweight-impl/M6 (the M6 evidence) unless AP_LW_BROWSER_EVIDENCE names another directory.
//
// Usage: node tools/tests/lightweight/browser/run-browser-layer.mjs [--concurrency=N] [name-filter ...]
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..", "..", "..");
const tsx = pathToFileURL(createRequire(path.join(REPO, "server", "package.json")).resolve("tsx")).href.replace(/\/dist\/.*$/, "/dist/loader.mjs");
const args = process.argv.slice(2);
const option = args.find(argument => argument.startsWith("--concurrency="));
const concurrency = option ? Number(option.slice("--concurrency=".length)) : 3;
const filters = args.filter(argument => !argument.startsWith("--"));
const files = readdirSync(HERE).filter(name => name.endsWith(".test.mjs")).filter(name => !filters.length || filters.some(filter => name.includes(filter))).sort()
  .map(name => path.join(HERE, name));

/** Headless msedge processes started by this run's harnesses (their command line carries the run's tag). */
function ownHeadlessEdges(tag) {
  if (process.platform !== "win32") return [];
  try {
    const out = execFileSync("powershell.exe", ["-NoProfile", "-Command",
      `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*--headless*' -and $_.CommandLine -like '*--ap-lw-browser-run=${tag}*' } | ForEach-Object { $_.ProcessId }`],
    { encoding: "utf8" });
    return out.split(/\s+/).filter(Boolean).map(Number);
  } catch { return []; }
}

const started = Date.now();
const runRoot = mkdtempSync(path.join(os.tmpdir(), "ap-lw-browser-run-"));
const tag = path.basename(runRoot);
const dist = path.join(runRoot, "dist");
process.env.AP_LW_BROWSER_TMP = runRoot;
process.env.AP_LW_BROWSER_RUN = tag;
try {
  const { buildFrontend } = await import(pathToFileURL(path.join(HERE, "build-frontend.mjs")).href);
  const built = Date.now();
  await buildFrontend(REPO, dist);
  console.log(`browser layer: page built in ${((Date.now() - built) / 1000).toFixed(1)} s into ${dist}`);
  process.env.AP_LW_BROWSER_DIST = dist;
  delete process.env.NODE_TEST_CONTEXT;
  const stream = run({ files, concurrency, execArgv: ["--import", tsx], timeout: 15 * 60_000 });
  stream.on("test:fail", () => { process.exitCode = 1; });
  await new Promise((resolve, reject) => { stream.compose(spec).pipe(process.stdout); stream.once("end", resolve); stream.once("error", reject); });
} finally {
  // A harness removes its temporary root when it closes; a root a test process could not remove (a file still
  // held while it closed) is removed here, once every test process has ended: only the roots of this run's own directory.
  const leftover = existsSync(runRoot) ? readdirSync(runRoot).filter(name => name.startsWith("ap-lw-browser-")) : [];
  let kept = [];
  try { rmSync(runRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
  catch (error) { kept = [`${runRoot} (${error instanceof Error ? error.message : String(error)})`]; }
  const left = ownHeadlessEdges(tag);
  console.log(`browser layer: ${files.length} files, concurrency ${concurrency}, wall ${((Date.now() - started) / 1000).toFixed(1)} s; headless msedge left behind: ${left.length ? left.join(", ") : "none"}; `
    + `temporary roots removed after the run: ${leftover.length}${kept.length ? `, not removable: ${kept.join(", ")}` : ""}`);
  if (left.length || kept.length) process.exitCode = 1;
}
