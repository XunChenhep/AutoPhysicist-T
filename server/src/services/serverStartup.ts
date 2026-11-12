import { createServer, type RequestListener } from "node:http";
import type { ReleaseContract } from "../../../shared/release-contract.mjs";

export type BackendHealth = {
  ok: boolean;
  service: "autophysicist";
  role: "backend";
  projectRoot: string;
  pid: number;
  status: "starting" | "ready" | "failed";
  releaseContract?: Readonly<ReleaseContract>;
};

/** Own the real listener before any initialization can read or change sessions. */
export function createStartupServer(options: {
  requestListener: RequestListener;
  projectRoot: string;
  releaseContract?: Readonly<ReleaseContract>;
}) {
  let status: BackendHealth["status"] = "starting";
  let startCalled = false;
  const health = (): BackendHealth => ({
    ok: status === "ready",
    service: "autophysicist",
    role: "backend",
    projectRoot: options.projectRoot,
    pid: process.pid,
    status,
    ...(options.releaseContract ? { releaseContract: options.releaseContract } : {}),
  });
  const server = createServer((request, response) => {
    const isHealthRequest = (request.method === "GET" || request.method === "HEAD")
      && request.url?.split("?")[0] === "/api/health";
    if (isHealthRequest || status !== "ready") {
      response.statusCode = status === "ready" ? 200 : 503;
      response.setHeader("Content-Type", "application/json; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      if (status !== "ready") {
        response.setHeader("Retry-After", "1");
      }
      response.end(JSON.stringify(isHealthRequest
        ? health()
        : { ...health(), error: "AutoPhysicist is starting. Please retry shortly." }));
      return;
    }
    options.requestListener(request, response);
  });

  async function start(input: {
    port: number;
    host: string;
    initialize: () => Promise<void>;
  }): Promise<void> {
    if (startCalled) {
      throw new Error("AutoPhysicist server startup was already requested.");
    }
    startCalled = true;
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error) => {
          server.off("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          server.off("error", onError);
          resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen({ port: input.port, host: input.host, exclusive: true });
      });
      await input.initialize();
      status = "ready";
    } catch (error) {
      status = "failed";
      if (server.listening) {
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
          // Only startup responses can be in flight; do not leave failed startup
          // holding the port open because a client keeps a connection alive.
          server.closeAllConnections();
        });
      }
      throw error;
    }
  }

  return { server, start, health };
}
