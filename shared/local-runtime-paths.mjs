import path from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// This is a startup fence, not a filesystem sandbox. Never initialize storage
// using an unrelated shell's cwd when an entry point was invoked by absolute path.
export function requireLocalRuntimeWorkingDirectory(entryUrl, cwd, role) {
  if (role !== "backend" && role !== "relay") throw new Error("Unknown local runtime role.");
  const projectRoot = fileURLToPath(new URL(role === "backend" ? "../../" : "../", entryUrl));
  const expected = role === "backend" ? path.join(projectRoot, "server") : projectRoot;
  if (realpathSync(cwd) !== realpathSync(expected)) {
    throw new Error(`Refusing ${role} startup from another directory. Start it from ${expected}. No runtime state was initialized.`);
  }
  return path.resolve(projectRoot);
}
