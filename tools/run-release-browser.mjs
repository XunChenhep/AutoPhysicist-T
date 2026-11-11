import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { LOCAL_RUNTIME } from "../shared/local-runtime.mjs";
import { FRONTEND_RELEASE_CONTRACT } from "../shared/release-contract.generated.mjs";
import { assertReleaseCompatibility } from "../shared/release-contract.mjs";
import { readFrontendSnapshot } from "./frontend-snapshot.mjs";

const moduleRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const inside = (root, target) => { const relative = path.relative(root, target); return relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); };
export function parseRunnerArguments(args, root = moduleRoot) {
  const values = {};
  for (const arg of args) {
    const match = /^--(source-root|output|browser)=(.+)$/.exec(arg);
    if (!match || Object.hasOwn(values, match[1])) throw new Error("Use unique --source-root=ORIGINAL --output=EMPTY_CLONE_DIRECTORY [--browser=chromium|msedge].");
    values[match[1]] = match[2];
  }
  if (!values["source-root"] || !values.output || values.browser && !["chromium", "msedge"].includes(values.browser)) throw new Error("Explicit original source/output and a supported browser are required.");
  return { expectedAppRoot: path.resolve(root), sourceRoot: path.resolve(values["source-root"]), output: path.resolve(values.output), browser: values.browser ?? "chromium" };
}
async function empty(directory) {
  try { return !(await fs.readdir(directory)).length; } catch (error) { if (error.code === "ENOENT") return true; throw error; }
}
export async function assertVirginRunnerRoot(options, scriptRoot = moduleRoot) {
  const requestedRoot = path.resolve(options.expectedAppRoot);
  const root = await fs.realpath(requestedRoot), sourceRoot = await fs.realpath(options.sourceRoot);
  if (root !== await fs.realpath(scriptRoot) || root === sourceRoot || inside(root, sourceRoot) || inside(sourceRoot, root))
    throw new Error("Run only the separate fresh clone's own runner; neither source root nor a nested checkout is a service target.");
  const outputRoot = inside(root, options.output) ? root : requestedRoot;
  if (!inside(outputRoot, options.output)) throw new Error("Browser evidence must stay in an empty nested directory of the separate clone.");
  // Rebase only the verified clone prefix. Check each descendant before any write.
  const relativeOutput = path.relative(outputRoot, options.output);
  const output = path.join(root, relativeOutput);
  let cursor = root;
  for (const part of relativeOutput.split(path.sep)) {
    cursor = path.join(cursor, part);
    const stat = await fs.lstat(cursor).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw new Error("Browser output cannot traverse a file or symbolic link.");
  }
  if (!await empty(output) || !await empty(path.join(root, "app-data"))) throw new Error("Existing evidence or app-data is not a virgin browser workspace; nothing was started or removed.");
  for (const name of ["data/models.json", "data/settings.json"]) {
    if (await fs.lstat(path.join(root, name)).then(() => true, error => { if (error.code === "ENOENT") return false; throw error; }))
      throw new Error("Existing local configuration is never overwritten or seeded away for a release test.");
  }
  for (const name of ["release-package-manifest.json", "server/dist/index.js", "tools/stable-frontend.mjs", "tools/release-browser-smoke.mjs"]) {
    const stat = await fs.lstat(path.join(root, name));
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Missing regular fresh-clone release input: ${name}`);
  }
  await readFrontendSnapshot(path.join(root, "dist"), FRONTEND_RELEASE_CONTRACT.fingerprint);
  return { ...options, expectedAppRoot: root, sourceRoot, output };
}

/** Probe by exclusive loopback bind, not by killing or adopting the listener that happens to own a port. */
export async function assertPortsAvailable(ports, createServer = () => net.createServer()) {
  for (const port of ports) {
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error("Invalid explicit local service port.");
    await new Promise((resolve, reject) => {
      const server = createServer();
      server.once("error", error => reject(new Error(`Port ${port} is unavailable (${error.code ?? error.message}); no foreign process was stopped.`)));
      server.listen({ host: "127.0.0.1", port, exclusive: true }, () => server.close(error => error ? reject(error) : resolve()));
    });
  }
}
function boundedLog(item, bytes) {
  const text = item.log + bytes.toString("utf8");
  item.logTruncated ||= text.length > 256 * 1024;
  item.log = text.slice(-256 * 1024);
}
async function stopOwned(item) {
  if (item.exited) return;
  item.child.kill("SIGTERM");
  let timer;
  await Promise.race([item.done, new Promise(resolve => { timer = setTimeout(resolve, 5000); })]); clearTimeout(timer);
  if (!item.exited) {
    item.child.kill("SIGKILL");
    await Promise.race([item.done, new Promise(resolve => { timer = setTimeout(resolve, 5000); })]); clearTimeout(timer);
  }
  if (!item.exited) throw new Error(`Owned ${item.name} child did not confirm exit; inspect its recorded PID. No broader process cleanup was attempted.`);
}
/** Injectable lifecycle tests use fake child handles; production never discovers or kills arbitrary PIDs/process trees. */
export async function withOwnedServices(definitions, work, { spawnChild = spawn, signal } = {}) {
  const owned = [];
  let result, workError, failed = false;
  const cleanupErrors = [];
  try {
    for (const definition of definitions) {
      signal?.throwIfAborted();
      const child = spawnChild(process.execPath, definition.args, { cwd: definition.cwd, env: definition.env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      const item = { name: definition.name, child, pid: child.pid ?? null, exited: false, error: null, log: "", logTruncated: false };
      item.done = new Promise(resolve => {
        child.once("error", error => { item.error = error.message; item.exited = true; resolve(); });
        child.once("exit", (code, childSignal) => { item.exitCode = code; item.exitSignal = childSignal; item.exited = true; resolve(); });
      });
      child.stdout?.on("data", bytes => boundedLog(item, bytes)); child.stderr?.on("data", bytes => boundedLog(item, bytes));
      owned.push(item);
    }
    result = await work(owned);
  } catch (error) {
    failed = true; workError = error;
  } finally {
    for (const item of [...owned].reverse()) try { await stopOwned(item); } catch (error) { cleanupErrors.push(error); }
  }
  if (cleanupErrors.length) throw new AggregateError([...(failed ? [workError] : []), ...cleanupErrors], "Owned service cleanup could not be confirmed.");
  if (failed) throw workError;
  return result;
}
async function waitIdentity(url, role, root, item, signal) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    if (item.exited) throw new Error(`Owned ${role} exited before readiness: ${item.error ?? item.exitCode}; ${item.log}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]), redirect: "error" });
      if (response.ok) {
        const value = await response.json();
        if (path.resolve(value.projectRoot ?? "") !== root || value.service !== "autophysicist" || value.role !== role
          || !value.ok || value.status !== "ready" || role === "backend" && value.pid !== item.pid)
          throw Object.assign(new Error(`Listening ${role} identity does not match this runner's exact owned service.`), { fatal: true });
        assertReleaseCompatibility(FRONTEND_RELEASE_CONTRACT, value.releaseContract); return value;
      }
    } catch (error) { if (error.fatal || signal.aborted || error.name === "ReleaseContractMismatchError") throw error; }
    await delay(200, undefined, { signal });
  }
  throw new Error(`Owned ${role} did not become ready within 60 seconds; ${item.log}`);
}
export async function runReleaseBrowser(options) {
  const safe = await assertVirginRunnerRoot(options);
  await assertPortsAvailable([LOCAL_RUNTIME.backendPort, LOCAL_RUNTIME.frontendPort]);
  const abort = new AbortController();
  const cancel = () => abort.abort(new Error("Browser runner interrupted; stopping only its owned children."));
  process.once("SIGINT", cancel); process.once("SIGTERM", cancel);
  const environment = { ...process.env, PORT: String(LOCAL_RUNTIME.backendPort), AP_AUTO_RESEARCH_HEARTBEAT_MS: "0",
    AP_ALLOW_UNSANDBOXED_MODEL_TERMINAL: "false" };
  delete environment.AUTOPHYSICIST_V4_PYTHON;
  delete environment.AP_LIGHTWEIGHT_FLOW;
  const definitions = [{ name: "backend", cwd: path.join(safe.expectedAppRoot, "server"), args: ["dist/index.js"], env: environment },
    { name: "frontend", cwd: safe.expectedAppRoot, args: [path.join(safe.expectedAppRoot, "tools/stable-frontend.mjs"),
      "--root", safe.expectedAppRoot, "--port", String(LOCAL_RUNTIME.frontendPort),
      "--backend-port", String(LOCAL_RUNTIME.backendPort), "--expected-release", FRONTEND_RELEASE_CONTRACT.fingerprint], env: environment }];
  const receipt = { schemaVersion: "autophysicist-release-browser-runner-v1", projectRoot: safe.expectedAppRoot, sourceRoot: safe.sourceRoot,
    startedAt: new Date().toISOString(), status: "failed", heartbeatDisabled: true, modelRegistrySeeded: false, owned: [],
    limitations: ["Synthetic lightweight task/UI acceptance only. No model generation, external retrieval, research execution or journal assessment is authorized."] };
  try {
    await withOwnedServices(definitions, async owned => {
      receipt.owned = owned;
      await waitIdentity(`http://127.0.0.1:${LOCAL_RUNTIME.backendPort}/api/health`, "backend", safe.expectedAppRoot, owned[0], abort.signal);
      await waitIdentity(`http://127.0.0.1:${LOCAL_RUNTIME.frontendPort}/__autophysicist`, "frontend", safe.expectedAppRoot, owned[1], abort.signal);
      abort.signal.throwIfAborted();
      const { runBrowserSmoke } = await import("./release-browser-smoke.mjs");
      const smoke = await runBrowserSmoke({ ...safe, baseUrl: `http://127.0.0.1:${LOCAL_RUNTIME.frontendPort}`, signal: abort.signal });
      receipt.browserStatus = smoke.status;
      if (smoke.status !== "passed") throw new Error("Functional browser smoke failed; inspect its separate receipt and screenshots.");
    }, { signal: abort.signal });
    receipt.status = "passed";
  } catch (error) { receipt.error = error.stack ?? String(error); }
  finally {
    process.removeListener("SIGINT", cancel); process.removeListener("SIGTERM", cancel);
    receipt.finishedAt = new Date().toISOString();
    receipt.owned = receipt.owned.map(item => ({ name: item.name, pid: item.pid, exited: item.exited, exitCode: item.exitCode ?? null,
      exitSignal: item.exitSignal ?? null, error: item.error, log: item.log, logTruncated: item.logTruncated }));
    await fs.mkdir(safe.output, { recursive: true });
    await fs.writeFile(path.join(safe.output, "browser-runner-receipt.json"), JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
  }
  return receipt;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const receipt = await runReleaseBrowser(parseRunnerArguments(process.argv.slice(2))); console.log(JSON.stringify(receipt, null, 2)); if (receipt.status !== "passed") process.exitCode = 1; }
  catch (error) { console.error(error.stack ?? String(error)); process.exitCode = 1; }
}
