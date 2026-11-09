import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import ts from "typescript";
import {
  BACKEND_ORIGIN,
  BROWSER_STORAGE_KEYS,
  FRONTEND_ORIGIN,
  isAllowedLocalBrowserOrigin,
  LOCAL_RUNTIME,
  RELAY_ORIGIN,
  validateLocalRuntimeProfile,
} from "../../shared/local-runtime.mjs";
import { requireLocalRuntimeWorkingDirectory } from "../../shared/local-runtime-paths.mjs";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const read = (name: string) => fs.readFile(path.join(projectRoot, name), "utf8");

test("v4 runtime defaults have one profile and distinct ports, separate from v3", async () => {
  const raw = JSON.parse(await read("shared/local-runtime.json"));
  assert.deepEqual(LOCAL_RUNTIME, raw);
  assert.deepEqual([raw.frontendPort, raw.backendPort, raw.relayPort], [5174, 8788, 9803]);
  assert.equal(FRONTEND_ORIGIN, "http://127.0.0.1:5174");
  assert.equal(BACKEND_ORIGIN, "http://127.0.0.1:8788");
  assert.equal(RELAY_ORIGIN, "http://127.0.0.1:9803");
  const models = JSON.parse(await read("data/models.example.json"));
  assert.equal(models.length, 1);
  assert.equal(models[0].baseUrl, `${RELAY_ORIGIN}/v1`, "Readable example mirror must stay synchronized.");
  assert.equal(models[0].apiKey, undefined);
  assert.equal(models[0].encryptedApiKey, undefined);
});

test("invalid shared runtime profiles fail closed without filesystem or network work", () => {
  for (const change of [
    { profileId: "autophysicist-v3" },
    { browserStorageNamespace: "autophysicist" },
    { frontendPort: "5174" },
    { backendPort: 0 },
    { relayPort: 65536 },
    { relayPort: 1.5 },
    { relayPort: LOCAL_RUNTIME.backendPort },
  ]) assert.throws(() => validateLocalRuntimeProfile({ ...LOCAL_RUNTIME, ...change }));
  assert.throws(() => validateLocalRuntimeProfile(null));
});

test("v4 browser origins are admitted; v3, lookalikes and foreign origins are rejected", () => {
  for (const origin of [undefined, "", FRONTEND_ORIGIN, "http://localhost:5174", "http://[::1]:5174"])
    assert.equal(isAllowedLocalBrowserOrigin(origin), true, origin);
  for (const origin of [
    "http://127.0.0.1:5173", "http://localhost:5173", "http://[::1]:5173",
    "http://127.0.0.1.example:5174", "https://127.0.0.1:5174", "null", "not a URL",
  ]) assert.equal(isAllowedLocalBrowserOrigin(origin), false, origin);
});

test("browser preferences, active requests and author drafts use v4-only keys", async () => {
  assert.deepEqual(BROWSER_STORAGE_KEYS, {
    selectedModel: "autophysicist:v4:selected-model-id",
    activeRequest: "autophysicist:v4:active-request",
    authorDraftPrefix: "autophysicist:v4:author-draft:",
  });
  const app = await read("src/App.tsx");
  assert.match(app, /const SELECTED_MODEL_STORAGE_KEY = BROWSER_STORAGE_KEYS\.selectedModel/);
  assert.match(app, /const ACTIVE_REQUEST_STORAGE_KEY = BROWSER_STORAGE_KEYS\.activeRequest/);
  assert.match(app, /const AUTHOR_DRAFT_STORAGE_KEY_PREFIX = BROWSER_STORAGE_KEYS\.authorDraftPrefix/);
  assert.doesNotMatch(app, /LEGACY_SELECTED_MODEL_STORAGE_KEY|["'](?:research-workbench|autophysicist):(?!v4:)(?:selected-model-id|active-request|author-draft:)/);
  // Evaluate the actual hydration expression, not a second implementation.
  const expression = app.match(/const storedModelId =\s*([\s\S]*?);/)?.[1];
  assert.ok(expression);
  const oldEntries = new Map([
    ["autophysicist:selected-model-id", "old-v3-model"],
    ["research-workbench:selected-model-id", "older-model"],
  ]);
  const calls: string[] = [];
  const getItem = (key: string) => { calls.push(key); return oldEntries.get(key) ?? null; };
  const hydrate = new Function("window", "SELECTED_MODEL_STORAGE_KEY", `return (${expression});`);
  assert.equal(hydrate({ localStorage: { getItem } }, BROWSER_STORAGE_KEYS.selectedModel), "");
  assert.deepEqual(calls, [BROWSER_STORAGE_KEYS.selectedModel]);
  assert.equal(oldEntries.size, 2, "Legacy preferences were not migrated or deleted.");
});

test("all standard launch routes consume shared defaults and preserve identity/exclusive guards", async () => {
  const [vite, index, launcher, checker, relay, packageText, startup] = await Promise.all([
    read("vite.config.ts"), read("server/src/index.ts"), read("tools/start-autophysicist.ps1"),
    read("tools/check_environment.ps1"), read("tools/live-api-relay.mjs"), read("package.json"),
    read("server/src/services/serverStartup.ts"),
  ]);
  assert.match(vite, /port: LOCAL_RUNTIME\.frontendPort/);
  assert.match(vite, /target: BACKEND_ORIGIN/);
  assert.match(vite, /strictPort: true/);
  assert.match(index, /process\.env\.PORT \?\? LOCAL_RUNTIME\.backendPort/);
  assert.match(index, /import \{ isAllowedLocalBrowserOrigin, LOCAL_RUNTIME \}/);
  assert.match(index, /if \(!isAllowedLocalBrowserOrigin\(request\.headers\.origin\)\)/);
  assert.match(launcher, /Get-AutoPhysicistRuntimeProfile/);
  assert.match(checker, /Get-AutoPhysicistRuntimeProfile/);
  for (const role of ["frontend", "backend", "relay"]) {
    assert.match(launcher, new RegExp(`Port = \\$script:LocalRuntimeProfile\\.${role}Port`));
    assert.match(checker, new RegExp(`Test-Port \\$localRuntimeProfile\\.${role}Port`));
  }
  assert.match(launcher, /Test-SameProject \$value\.projectRoot \$ProjectRoot/);
  assert.match(launcher, /Test-SameProject \$value\.runtimeRoot/);
  assert.match(launcher, /No process was stopped/);
  assert.match(relay, /String\(LOCAL_RUNTIME\.relayPort\)/);
  assert.match(relay, /path\.resolve\(projectRoot, readOption\("runtime", "app-data\/live-api\/codex"\)\)/);
  const relayCommand = JSON.parse(packageText).scripts["dev:codex-live"];
  assert.match(relayCommand, /node tools\/live-api-relay\.mjs/);
  assert.doesNotMatch(relayCommand, /--port|--runtime/);
  assert.match(startup, /exclusive: true/);
  assert.ok(startup.indexOf("server.listen(") < startup.indexOf("await input.initialize()"));
});

async function removeProjectFixture(root: string) {
  assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
  assert.match(path.basename(root), /^autophysicist-v4-runtime-/);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { await fs.rm(root, { recursive: true, force: true, maxRetries: 0 }); break; }
    catch (error) {
      if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 50));
      else console.warn(`Retained locked isolated fixture: ${root}`);
    }
  }
}

async function withProjectFixture(run: (root: string, foreign: string) => Promise<void>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-v4-runtime-"));
  const fixture = path.join(root, "project with spaces");
  try {
    await Promise.all([fs.mkdir(path.join(fixture, "server", "src"), { recursive: true }),
      fs.mkdir(path.join(fixture, "server", "dist"), { recursive: true }),
      fs.mkdir(path.join(fixture, "tools"), { recursive: true })]);
    await run(fixture, root);
  } finally {
    await removeProjectFixture(root);
  }
}

test("source and compiled backend entry points require their own server cwd", async () => {
  await withProjectFixture(async (root, foreign) => {
    for (const entry of ["server/src/index.ts", "server/dist/index.js"]) {
      const url = pathToFileURL(path.join(root, entry));
      assert.equal(requireLocalRuntimeWorkingDirectory(url, path.join(root, "server"), "backend"), root);
      for (const cwd of [root, foreign])
        assert.throws(() => requireLocalRuntimeWorkingDirectory(url, cwd, "backend"), /Refusing backend startup/);
    }
  });
});

test("relay defaults belong to its script root and reject an unrelated shell cwd", async () => {
  await withProjectFixture(async (root, foreign) => {
    const entry = pathToFileURL(path.join(root, "tools/live-api-relay.mjs"));
    assert.equal(requireLocalRuntimeWorkingDirectory(entry, root, "relay"), root);
    assert.throws(() => requireLocalRuntimeWorkingDirectory(entry, foreign, "relay"), /Refusing relay startup/);
    assert.equal(await fs.stat(path.join(root, "app-data")).then(() => true, () => false), false);
  });
});

test("actual backend and relay top-level fences run before any runtime state or service setup", async () => {
  // Execute the actual startup prefix with all runtime imports/side effects
  // unavailable. No real server entry, provider, listener or workflow is started.
  for (const [filename, boundary, role] of [
    ["server/src/index.ts", "const app = express();", "backend"],
    ["tools/live-api-relay.mjs", "const port = Number(", "relay"],
  ] as const) {
    const source = await read(filename);
    const boundaryIndex = source.indexOf(boundary);
    assert.ok(boundaryIndex > 0);
    const prefix = source.slice(0, boundaryIndex);
    assert.match(prefix, /requireLocalRuntimeWorkingDirectory\(import\.meta\.url, process\.cwd\(\),/);
    assert.doesNotMatch(prefix, /new StorageService\(|mkdirSync\(|server\.listen\(|fs\.write/);
    const ast = ts.createSourceFile(filename, prefix, ts.ScriptTarget.Latest, true);
    const executable = ast.statements
      .filter((statement) => !ts.isImportDeclaration(statement) && !ts.isImportEqualsDeclaration(statement))
      .map((statement) => statement.getText(ast)).join("\n").replaceAll("import.meta.url", "entryUrl");
    const js = ts.transpile(executable, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
    await withProjectFixture(async (root, foreign) => {
      const entryUrl = pathToFileURL(path.join(root, role === "backend" ? "server/src/index.ts" : "tools/live-api-relay.mjs")).href;
      const startPrefix = new Function("requireLocalRuntimeWorkingDirectory", "process", "entryUrl", js);
      assert.throws(() => startPrefix(requireLocalRuntimeWorkingDirectory, { cwd: () => foreign }, entryUrl),
        new RegExp(`Refusing ${role} startup`));
      assert.equal(await fs.stat(path.join(foreign, "app-data")).then(() => true, () => false), false);
    });
  }
});
