// vite build of the original page for the browser layer (implementation plan M6 item 7): the same sources and
// React plugin as vite.config.ts, into a temporary directory. The release stamp check and snapshot manifest of
// vite.config.ts are left out: they seal a release build and refuse a working tree whose generated release
// contract predates the last edit. The page and the in-process backend read the generated contract files of the
// same release:prepare run, so their handshake is the real one.
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

export async function buildFrontend(repo, outDir) {
  const requireRoot = createRequire(path.join(repo, "package.json"));
  const vite = await import(pathToFileURL(requireRoot.resolve("vite")).href);
  const react = (await import(pathToFileURL(requireRoot.resolve("@vitejs/plugin-react")).href)).default;
  await vite.build({ configFile: false, root: repo, logLevel: "warn", plugins: [react()], build: { outDir, emptyOutDir: true } });
}
