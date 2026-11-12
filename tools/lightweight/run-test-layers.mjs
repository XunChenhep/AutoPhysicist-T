// Runs test layers one after another, whatever the exit code of the previous one, and reports each
// layer's exit code. Used by the server "test" script, so a failing legacy suite (for example the
// Git Bash pdftotext environment failure recorded at M0) never hides the lightweight quick layer.
// Exits 1 when any layer failed, 0 otherwise.
import { spawnSync } from "node:child_process";

const commands = process.argv.slice(2);
if (commands.length === 0) {
  console.error("usage: node tools/lightweight/run-test-layers.mjs \"<command>\" [\"<command>\" ...]");
  process.exit(2);
}

// node --test must not inherit the test context of an outer runner.
const env = { ...process.env };
delete env.NODE_TEST_CONTEXT;

const results = [];
for (const command of commands) {
  const started = Date.now();
  const run = spawnSync(command, { shell: true, stdio: "inherit", env, windowsHide: true });
  results.push({ command, status: run.status ?? 1, seconds: ((Date.now() - started) / 1000).toFixed(1) });
}

console.log("\n== test layers ==");
for (const { command, status, seconds } of results) console.log(`${status === 0 ? "pass" : "FAIL"}  exit ${status}  ${seconds} s  ${command}`);
process.exit(results.some(result => result.status !== 0) ? 1 : 0);
