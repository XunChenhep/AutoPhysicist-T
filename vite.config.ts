import { defineConfig, type UserConfig } from "vite";
import react from "@vitejs/plugin-react";
import { BACKEND_ORIGIN, LOCAL_RUNTIME } from "./shared/local-runtime.mjs";
import { createReleaseContract, checkReleaseContract, getReleaseProjectRoot } from "./tools/release-contract.mjs";
import { assertReleaseCompatibility } from "./shared/release-contract.mjs";
import { writeFrontendSnapshotManifest } from "./tools/frontend-snapshot.mjs";

export default defineConfig(async ({ command }): Promise<UserConfig> => {
  const projectRoot = getReleaseProjectRoot();
  const launchContract = await createReleaseContract(projectRoot);
  if (command === "build") await checkReleaseContract(projectRoot);
  async function releaseIssue(): Promise<string | null> {
    try { assertReleaseCompatibility(launchContract, await checkReleaseContract(projectRoot)); return null; }
    catch (error) { return error instanceof Error ? error.message : "The local release snapshot is unavailable."; }
  }
  return {
  plugins: [
    react(),
    {
      name: "autophysicist-local-identity",
      configureServer(server) {
        server.middlewares.use("/__autophysicist", async (_request, response) => {
          const error = await releaseIssue();
          response.statusCode = error ? 503 : 200;
          response.setHeader("Content-Type", "application/json");
          response.setHeader("Cache-Control", "no-store");
          response.end(JSON.stringify({
            ok: !error,
            service: "autophysicist",
            role: "frontend",
            status: error ? "incompatible" : "ready",
            projectRoot: server.config.root,
            releaseContract: launchContract,
            ...(error ? { error } : {}),
          }));
        });
        // A dev server must not combine newly edited source with an old release stamp.
        // This is a passive refusal: it neither builds nor restarts a research backend.
        server.middlewares.use(async (request, response, next) => {
          const localRequest = request as { url?: string; method?: string };
          const pathname = localRequest.url?.split("?")[0];
          if (localRequest.method !== "GET" || (pathname !== "/" && pathname !== "/index.html")) return next();
          const error = await releaseIssue();
          if (!error) return next();
          response.statusCode = 503;
          response.setHeader("Content-Type", "text/plain; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          response.end(`AutoPhysicist source and running services are out of sync.\n\n${error}\n\nStop at a safe checkpoint, run npm run build, restart with start_autophysicist, then reload. No process was stopped and no research record was changed.\n`);
        });
      },
      handleHotUpdate(context) {
        context.server.ws.send({ type: "full-reload" });
        return [];
      },
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "release-contract.json", source: `${JSON.stringify(launchContract, null, 2)}\n` });
      },
      async writeBundle(options) {
        // Seal only a successful, still-matching build. Stable service startup
        // verifies every file, then pins those bytes for its whole lifetime.
        assertReleaseCompatibility(launchContract, await checkReleaseContract(projectRoot));
        await writeFrontendSnapshotManifest(options.dir ?? "dist", launchContract, projectRoot);
      },
    },
  ],
  server: {
    host: "127.0.0.1",
    port: LOCAL_RUNTIME.frontendPort,
    strictPort: true,
    watch: {
      // These hold run outputs, caches, and the Python environment rather than sources.
      // Left watched they add roughly 1.3 GB and tens of thousands of files to the
      // watcher, which is what exhausts it mid-run and drops dev:web with EBUSY.
      ignored: [
        "**/app-data/**",
        "**/autophysicist-output/**",
        "**/exports/**",
        "**/dist/**",
        "**/.venv/**",
        "**/tmp/**",
        "**/.codex-tmp/**",
        "**/.runtime/**",
        "**/__pycache__/**",
        "**/*.pdf",
        "**/*.zip",
        "**/*.aux",
        "**/*.log",
        "**/*.out",
        "**/*.synctex.gz"
      ]
    },
    proxy: {
      "/api": {
        target: BACKEND_ORIGIN,
        changeOrigin: true
      }
    }
  }
  };
});
