import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { assertPortsAvailable, assertVirginRunnerRoot, parseRunnerArguments, withOwnedServices } from "../run-release-browser.mjs";
import { writeFrontendSnapshotManifest } from "../frontend-snapshot.mjs";
import { FRONTEND_RELEASE_CONTRACT } from "../../shared/release-contract.generated.mjs";

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
function fakeChild(pid) {
  const child = new EventEmitter(); child.pid = pid; child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.signals = [];
  child.kill = signal => { child.signals.push(signal); child.emit("exit", null, signal); return true; };
  return child;
}
async function fixture(t) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), "v4-browser-runner-test-"));
  const clone = path.join(parent, "clone"), sourceRoot = path.join(parent, "original");
  await fs.mkdir(clone); await fs.mkdir(sourceRoot);
  for (const file of ["release-package-manifest.json", "server/dist/index.js", "tools/stable-frontend.mjs", "tools/release-browser-smoke.mjs",
    "dist/index.html", "dist/assets/main.js"]) {
    await fs.mkdir(path.dirname(path.join(clone, file)), { recursive: true }); await fs.writeFile(path.join(clone, file), "synthetic runner guard fixture only");
  }
  await fs.writeFile(path.join(clone, "dist/release-contract.json"), JSON.stringify(FRONTEND_RELEASE_CONTRACT));
  await writeFrontendSnapshotManifest(path.join(clone, "dist"), FRONTEND_RELEASE_CONTRACT);
  t.after(async () => {
    assert.equal(path.dirname(parent), path.resolve(os.tmpdir())); assert.match(path.basename(parent), /^v4-browser-runner-test-/);
    await fs.rm(parent, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  });
  return { expectedAppRoot: clone, sourceRoot, output: path.join(clone, "output", "qa", "browser"), browser: "chromium" };
}

test("release browser runner requires separate explicit roots and rejects unrelated or duplicate controls", () => {
  const parsed = parseRunnerArguments(["--source-root=/original", "--output=/clone/output/qa", "--browser=chromium"], "/clone");
  assert.equal(parsed.browser, "chromium"); assert.equal(parsed.expectedAppRoot, path.resolve("/clone"));
  for (const args of [[], ["--source-root=/original"], ["--source-root=/original", "--output=/clone/out", "--port=5173"],
    ["--source-root=/original", "--output=/clone/out", "--browser=firefox"], ["--source-root=/a", "--source-root=/b", "--output=/clone/out"]])
    assert.throws(() => parseRunnerArguments(args));
});

test("release browser runner refuses source, existing app-data/config and output overwrite before any service starts", async t => {
  const options = await fixture(t); await assertVirginRunnerRoot(options, options.expectedAppRoot);
  await assert.rejects(assertVirginRunnerRoot(options, options.sourceRoot), /fresh clone/);
  await assert.rejects(assertVirginRunnerRoot({ ...options, sourceRoot: options.expectedAppRoot }, options.expectedAppRoot), /fresh clone/);
  await assert.rejects(assertVirginRunnerRoot({ ...options, output: path.join(options.sourceRoot, "qa") }, options.expectedAppRoot), /nested directory/);
  await fs.mkdir(path.join(options.expectedAppRoot, "app-data")); await fs.writeFile(path.join(options.expectedAppRoot, "app-data", "retain.txt"), "retain");
  await assert.rejects(assertVirginRunnerRoot(options, options.expectedAppRoot), /virgin/);
  assert.equal(await fs.readFile(path.join(options.expectedAppRoot, "app-data", "retain.txt"), "utf8"), "retain");
});

test("release browser runner preserves preexisting registry and output rather than seeding empty replacements", async t => {
  const options = await fixture(t); await fs.mkdir(path.join(options.expectedAppRoot, "data"));
  await fs.writeFile(path.join(options.expectedAppRoot, "data/models.json"), '[{"id":"do-not-overwrite"}]');
  await assert.rejects(assertVirginRunnerRoot(options, options.expectedAppRoot), /local configuration/);
  assert.equal(await fs.readFile(path.join(options.expectedAppRoot, "data/models.json"), "utf8"), '[{"id":"do-not-overwrite"}]');
  await fs.mkdir(options.output, { recursive: true }); await fs.writeFile(path.join(options.output, "prior.json"), "retain");
  await assert.rejects(assertVirginRunnerRoot(options, options.expectedAppRoot), /Existing evidence/);
});

test("release browser runner resolves a clone path alias and still refuses links below the clone", async t => {
  const options = await fixture(t);
  const alias = path.join(path.dirname(options.expectedAppRoot), "clone-alias");
  const linkType = process.platform === "win32" ? "junction" : "dir";
  await fs.symlink(options.expectedAppRoot, alias, linkType);
  const aliased = { ...options, expectedAppRoot: alias, output: path.join(alias, "output", "qa", "browser") };
  const safe = await assertVirginRunnerRoot(aliased, options.expectedAppRoot);
  assert.equal(safe.output, path.join(await fs.realpath(options.expectedAppRoot), "output", "qa", "browser"));
  await fs.symlink(options.sourceRoot, path.join(options.expectedAppRoot, "output"), linkType);
  await assert.rejects(assertVirginRunnerRoot(aliased, options.expectedAppRoot), /symbolic link/);
});

test("release browser runner verifies built assets and their release before starting services", async t => {
  const options = await fixture(t), directory = path.join(options.expectedAppRoot, "dist");
  await assertVirginRunnerRoot(options, options.expectedAppRoot);
  await fs.writeFile(path.join(directory, "assets/main.js"), "changed build bytes");
  await assert.rejects(assertVirginRunnerRoot(options, options.expectedAppRoot), /snapshot file failed verification/);
  const otherRelease = { ...FRONTEND_RELEASE_CONTRACT, fingerprint: "0".repeat(64) };
  await fs.writeFile(path.join(directory, "release-contract.json"), JSON.stringify(otherRelease));
  await writeFrontendSnapshotManifest(directory, otherRelease);
  await assert.rejects(assertVirginRunnerRoot(options, options.expectedAppRoot), /snapshot does not match/);
  assert.equal(await fs.stat(path.join(options.expectedAppRoot, ".runtime")).then(() => true, () => false), false);
});

test("release browser runner probes only canonical loopback and never closes an occupied listener", async () => {
  const seen = [];
  const factory = occupied => () => {
    const server = new EventEmitter(); server.listen = (options, ready) => { seen.push(options); queueMicrotask(() => occupied ? server.emit("error", { code: "EADDRINUSE" }) : ready()); };
    server.close = done => { seen.push("closed-owned-probe"); done(); }; return server;
  };
  await assertPortsAvailable([5174, 8788], factory(false));
  assert.equal(seen.filter(value => value === "closed-owned-probe").length, 2);
  assert(seen.filter(value => typeof value === "object").every(value => value.host === "127.0.0.1" && value.exclusive === true));
  const before = seen.length; await assert.rejects(assertPortsAvailable([5174], factory(true)), /unavailable.*no foreign process/);
  assert.equal(seen.length, before + 1, "An occupied listener is not adopted or closed.");
});

test("release browser runner finally stops only tracked children on success and browser failure", async () => {
  const definitions = [{ name: "backend", cwd: "/clone/server", args: ["dist/index.js"], env: {} }, { name: "frontend", cwd: "/clone", args: ["tools/stable-frontend.mjs"], env: {} }];
  for (const failing of [false, true]) {
    const children = [], calls = [];
    const run = withOwnedServices(definitions, async owned => { assert.equal(owned.length, 2); if (failing) throw new Error("synthetic browser failure"); return "finished"; },
      { spawnChild: (executable, args, options) => { calls.push({ executable, args, options }); const child = fakeChild(children.length + 10); children.push(child); return child; } });
    if (failing) await assert.rejects(run, /synthetic browser failure/); else assert.equal(await run, "finished");
    assert.deepEqual(children.map(child => child.signals), [["SIGTERM"], ["SIGTERM"]]);
    assert(calls.every(call => call.executable === process.execPath && call.options.windowsHide && call.options.stdio[0] === "ignore"));
  }
});

test("release browser runner startup failure and pre-cancellation cannot leave an earlier owned service running", async () => {
  const child = fakeChild(21), definitions = [{ name: "one", args: [], env: {}, cwd: "/fixture" }, { name: "two", args: [], env: {}, cwd: "/fixture" }];
  let calls = 0;
  await assert.rejects(withOwnedServices(definitions, async () => assert.fail("work must not start"), { spawnChild: () => { if (++calls === 2) throw new Error("spawn failed"); return child; } }), /spawn failed/);
  assert.deepEqual(child.signals, ["SIGTERM"]);
  const abort = new AbortController(); abort.abort();
  await assert.rejects(withOwnedServices(definitions, async () => assert.fail("cancelled work"), { signal: abort.signal, spawnChild: () => assert.fail("cancelled spawn") }), /abort/i);
});

test("release browser runner and CI keep isolated actual defaults, fixed versions, clone-only verification and no legacy service cleanup", async () => {
  const code = await fs.readFile(path.join(root, "tools/run-release-browser.mjs"), "utf8"), ci = await fs.readFile(path.join(root, ".github/workflows/ci.yml"), "utf8");
  assert.match(code, /AP_AUTO_RESEARCH_HEARTBEAT_MS: "0"/); assert.match(code, /await import\("\.\/release-browser-smoke\.mjs"\)/);
  assert.match(code, /delete environment\.AP_LIGHTWEIGHT_FLOW;/, "The production browser gate proves the default without a caller's old flag.");
  assert.match(code, /path\.join\(safe\.expectedAppRoot, "tools\/stable-frontend\.mjs"\)/);
  assert.match(code, /"--root", safe\.expectedAppRoot, "--port", String\(LOCAL_RUNTIME\.frontendPort\)/);
  assert.match(code, /"--backend-port", String\(LOCAL_RUNTIME\.backendPort\), "--expected-release", FRONTEND_RELEASE_CONTRACT\.fingerprint/);
  assert.doesNotMatch(code, /node_modules\/vite\/bin\/vite\.js|--strictPort/);
  assert.doesNotMatch(code, /taskkill|Stop-Process|process\.kill\(|models\.json[^\n]*writeFile|live-api-relay/);
  assert.match(ci, /node-version: 24\.16\.0/); assert.match(ci, /python-version: 3\.14\.5/);
  assert.match(ci, /prepare-clean-release\.mjs --parent \$env:RUNNER_TEMP/);
  for (const command of ["npm ci", "npm --prefix server ci", "npm run check:release", "npm run verify", "npm run check:release-build"])
    assert(ci.includes(`working-directory: \${{ env.CLEAN_RELEASE_ROOT }}\n        run: ${command}`));
  assert.match(ci, /bootstrap_python_environment\.py --install --json/); assert.match(ci, /Linux core only/);
  assert.match(ci, /run: npx playwright install chromium/); assert.match(ci, /run: node tools\/run-release-browser\.mjs/);
});
