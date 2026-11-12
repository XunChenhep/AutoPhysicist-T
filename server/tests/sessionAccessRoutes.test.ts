import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import {
  createSessionAccessRouter,
  enforceSafeSessionId,
} from "../src/routes/sessionAccess.js";
import { resolveSessionStorageTarget } from "../src/services/sessionIdentity.js";
import type { ResearchSession } from "../src/types.js";

function researchSession(id: string, autoResearchEnabled = true): ResearchSession {
  return {
    id,
    title: `Session ${id}`,
    autoResearchEnabled,
  } as ResearchSession;
}

async function withSessionAccessServer(
  dependencies: Parameters<typeof createSessionAccessRouter>[0],
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use("/api/sessions", createSessionAccessRouter(dependencies));
  app.use((error: Error, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    void _request;
    void _next;
    response.status(500).send(error.message);
  });

  await withExpressServer(app, run);
}

async function withExpressServer(
  app: express.Express,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

test("GET session is passive and cannot resume Auto Research", async () => {
  const calls: string[] = [];
  const storedSession = researchSession("old-project");

  await withSessionAccessServer({
    async getSession(sessionId) {
      calls.push(`get:${sessionId}`);
      return storedSession;
    },
    async resumeAutoResearch(sessionId) {
      calls.push(`resume:${sessionId}`);
      return storedSession;
    },
    prepareSessionResponse(session) {
      calls.push(`prepare:${session.id}`);
      return session;
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/sessions/old-project`);
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { id: string }).id, "old-project");
  });

  assert.deepEqual(calls, ["get:old-project", "prepare:old-project"]);
});

test("POST session Auto Research resume is the explicit recovery boundary", async () => {
  const calls: string[] = [];
  const resumedSession = researchSession("old-project");

  await withSessionAccessServer({
    async getSession(sessionId) {
      calls.push(`get:${sessionId}`);
      return resumedSession;
    },
    async resumeAutoResearch(sessionId) {
      calls.push(`resume:${sessionId}`);
      return resumedSession;
    },
    prepareSessionResponse(session) {
      calls.push(`prepare:${session.id}`);
      return session;
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/sessions/old-project/auto-research/resume`, {
      method: "POST",
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { id: string; autoResearchEnabled: boolean };
    assert.equal(body.id, "old-project");
    assert.equal(body.autoResearchEnabled, true);
  });

  assert.deepEqual(calls, ["resume:old-project", "prepare:old-project"]);
});

test("missing session reads and resumes have the same stable 404 response", async () => {
  await withSessionAccessServer({
    async getSession() {
      return null;
    },
    async resumeAutoResearch() {
      return null;
    },
    prepareSessionResponse(session) {
      return session;
    },
  }, async (baseUrl) => {
    for (const [url, method] of [
      [`${baseUrl}/api/sessions/missing`, "GET"],
      [`${baseUrl}/api/sessions/missing/auto-research/resume`, "POST"],
    ] as const) {
      const response = await fetch(url, { method });
      assert.equal(response.status, 404);
      assert.deepEqual(await response.json(), { error: "Session not found", sessionId: "missing" });
    }
  });
});

test("session access routes reject separator, dot, colon, and encoded-residual ids before storage", async () => {
  const calls: string[] = [];
  await withSessionAccessServer({
    async getSession(sessionId) {
      calls.push(`get:${sessionId}`);
      return researchSession(sessionId);
    },
    async resumeAutoResearch(sessionId) {
      calls.push(`resume:${sessionId}`);
      return researchSession(sessionId);
    },
    prepareSessionResponse(session) {
      calls.push(`prepare:${session.id}`);
      return session;
    },
  }, async (baseUrl) => {
    for (const [encodedId, method, suffix] of [
      ["..%5C..%5Cpackage", "GET", ""],
      ["session%2Ejson", "GET", ""],
      ["session%3A%3A%24DATA", "GET", ""],
      ["safe%252Fname", "POST", "/auto-research/resume"],
    ] as const) {
      const response = await fetch(`${baseUrl}/api/sessions/${encodedId}${suffix}`, { method });
      assert.equal(response.status, 400, `${method} ${encodedId}`);
      assert.deepEqual(await response.json(), { error: "Invalid session id." });
    }
  });
  assert.deepEqual(calls, []);
});

test("the shared HTTP boundary and storage resolver contain destructive session targets", async () => {
  const temporaryRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-session-id-"));
  const sessionsRoot = path.join(temporaryRoot, "sessions");
  const sentinelPath = path.join(temporaryRoot, "sentinel.json");
  await fs.promises.mkdir(sessionsRoot, { recursive: true });
  await fs.promises.writeFile(sentinelPath, "must survive", "utf8");

  try {
    assert.equal(
      resolveSessionStorageTarget(sessionsRoot, "session-safe_1", ".json"),
      path.join(sessionsRoot, "session-safe_1.json"),
    );
    for (const invalidId of [
      "..",
      ".",
      "../sentinel",
      "..\\sentinel",
      "session.json",
      "x%2Fy",
      "x:y",
      "CON",
      "com1",
    ]) {
      assert.throws(
        () => resolveSessionStorageTarget(sessionsRoot, invalidId, ".json"),
        /Invalid session id/,
      );
    }

    let destructiveCalls = 0;
    const app = express();
    app.use("/api/sessions/:id", enforceSafeSessionId);
    app.delete("/api/sessions/:id", async (request, response, next) => {
      try {
        destructiveCalls += 1;
        const target = path.resolve(sessionsRoot, `${String(request.params.id)}.json`);
        await fs.promises.rm(target, { force: true });
        response.json({ ok: true });
      } catch (error) {
        next(error);
      }
    });

    await withExpressServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/sessions/..%5Csentinel`, { method: "DELETE" });
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: "Invalid session id." });
    });
    assert.equal(destructiveCalls, 0);
    assert.equal(await fs.promises.readFile(sentinelPath, "utf8"), "must survive");
  } finally {
    await fs.promises.rm(temporaryRoot, { recursive: true, force: true });
  }
});

test("the server mount and client action preserve the explicit read-resume split", () => {
  const projectRoot = path.resolve("..");
  const serverIndexText = fs.readFileSync(path.resolve("src/index.ts"), "utf8");
  const sessionAccessText = fs.readFileSync(path.resolve("src/routes/sessionAccess.ts"), "utf8");
  const storageText = fs.readFileSync(path.resolve("src/services/storage.ts"), "utf8");
  const clientApiText = fs.readFileSync(path.join(projectRoot, "src/api.ts"), "utf8");
  const clientAppText = fs.readFileSync(path.join(projectRoot, "src/App.tsx"), "utf8");
  const startupConnectionText = fs.readFileSync(path.join(projectRoot, "src/startupConnection.ts"), "utf8");
  const bootstrapEffect = clientAppText.match(
    /useEffect\(\(\) => \{\s*const controller = new AbortController\(\);[\s\S]*?loadStartupConnection\([\s\S]*?\}, \[connectionRetryKey\]\);/,
  )?.[0] ?? "";
  const startupApiImports = startupConnectionText.match(/import \{([^}]+)\} from "\.\/api";/)?.[1]
    .split(",").map((name) => name.trim()).sort();
  const sessionIdBoundaryOffset = serverIndexText.indexOf(
    'app.use("/api/sessions/:id", enforceSafeSessionId)',
  );
  const inlineSessionRouteOffsets = [
    ...serverIndexText.matchAll(
      /app\.(?:get|post|put|patch|delete)\("\/api\/sessions\/:id/g,
    ),
  ].map((match) => match.index);

  assert.notEqual(sessionIdBoundaryOffset, -1);
  assert.ok(inlineSessionRouteOffsets.length > 0);
  assert.ok(inlineSessionRouteOffsets.every((offset) => offset > sessionIdBoundaryOffset));
  assert.match(serverIndexText, /app\.use\("\/api\/sessions", createSessionAccessRouter\(/);
  assert.match(sessionAccessText, /router\.use\("\/:id", enforceSafeSessionId\)/);
  assert.match(serverIndexText, /getSession: \(sessionId\) => storage\.readSession\(sessionId\)/);
  assert.doesNotMatch(serverIndexText, /app\.get\("\/api\/sessions\/:id"/);
  assert.match(
    serverIndexText,
    /async function explicitlyResumeAutoResearch[\s\S]*?storage\.updateAutoResearch\(sessionId, true\)[\s\S]*?scheduleAutoResearchResumeById\(session\.id\)/,
  );
  assert.match(storageText, /async readSession\(sessionId: string\)[\s\S]*?loadSession\(sessionId, false\)/);
  assert.match(storageText, /migration\.migrated && persistMigration/);
  assert.match(storageText, /changed && persistChanges/);
  assert.doesNotMatch(sessionAccessText, /reconcileWorkflowRuntime|scheduleAutoResearchResume/);
  assert.match(bootstrapEffect, /await loadStartupConnection\(\{\s*signal: controller\.signal/);
  assert.deepEqual(startupApiImports, ["ApiRequestError", "fetchBootstrap", "fetchSession"]);
  assert.match(startupConnectionText, /readStartupResource\("workspace", fetchBootstrap, options\)/);
  assert.match(startupConnectionText, /const sessionId = requestedId \?\? bootstrap\.sessions\[0\]\?\.id/);
  assert.match(startupConnectionText, /requestedId && !bootstrap\.sessions\.some/);
  assert.match(startupConnectionText, /readStartupResource\("session", \(signal\) => fetchSession\(sessionId, signal\), options\)/);
  assert.doesNotMatch(
    bootstrapEffect + startupConnectionText,
    /resumeSessionAutoResearch|updateSessionAutoResearch|handleSetAutoResearch/,
  );
  assert.doesNotMatch(startupConnectionText, /\bfetch\(|method:\s*["'](?:POST|PUT|PATCH|DELETE)["']/);
  assert.match(
    clientApiText,
    /fetch\(`\/api\/sessions\/\$\{sessionId\}\/auto-research\/resume`,\s*\{\s*method: "POST"/,
  );
  assert.match(
    clientAppText,
    /autoResearchEnabled\s*\?\s*await resumeSessionAutoResearch\(activeSession\.id/,
  );
  assert.doesNotMatch(
    clientAppText,
    /activeSession\.autoResearchEnabled === autoResearchEnabled/,
  );
});

test("StorageService passive reads normalize and rehydrate without persisting", async () => {
  const temporaryRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-read-session-"));
  const temporaryServerRoot = path.join(temporaryRoot, "server");
  const temporaryDataRoot = path.join(temporaryRoot, "data");
  const originalCwd = process.cwd();
  let primaryTestError: unknown;

  await fs.promises.mkdir(temporaryServerRoot, { recursive: true });
  await fs.promises.mkdir(temporaryDataRoot, { recursive: true });
  await fs.promises.writeFile(
    path.join(temporaryDataRoot, "settings.example.json"),
    JSON.stringify({ workspacePath: temporaryRoot, defaultAuthors: [] }, null, 2),
    "utf8",
  );

  try {
    process.chdir(temporaryServerRoot);
    const { StorageService } = await import("../src/services/storage.js");
    const storage = new StorageService();
    await storage.init();
    const deletionSentinel = path.join(temporaryRoot, "delete-sentinel.json");
    await fs.promises.writeFile(deletionSentinel, "must survive", "utf8");
    await assert.rejects(storage.deleteSession("..\\delete-sentinel"), /Invalid session id/);
    assert.equal(await fs.promises.readFile(deletionSentinel, "utf8"), "must survive");
    const created = await storage.createSession("Read-only boundary");
    const storedPath = path.join(temporaryRoot, "app-data", "sessions", `${created.id}.json`);
    const legacyRecord = JSON.parse(await fs.promises.readFile(storedPath, "utf8")) as Record<string, unknown>;
    delete legacyRecord.schemaVersion;
    const legacyText = `${JSON.stringify(legacyRecord, null, 2)}\n`;
    await fs.promises.writeFile(storedPath, legacyText, "utf8");

    const readOnlyResult = await storage.readSession(created.id);
    assert.equal(readOnlyResult.schemaVersion, "autophysicist-research-session-v1");
    assert.equal(await fs.promises.readFile(storedPath, "utf8"), legacyText);

    await storage.getSession(created.id);
    const persistedAfterExplicitLoad = JSON.parse(
      await fs.promises.readFile(storedPath, "utf8"),
    ) as Record<string, unknown>;
    assert.equal(persistedAfterExplicitLoad.schemaVersion, "autophysicist-research-session-v1");
    const artifactPath = path.join(temporaryRoot, "claim-evidence-contract.json");
    const authoritativeArtifact = {
      id: "claim-contract-authority",
      createdAt: "2026-08-16T00:00:00.000Z",
      selectedIdeaId: "idea-1",
      selectedIdeaTitle: "Passive read test",
      claimBoundarySummary: "Recovered in memory only.",
      noveltyEvidenceStatus: "bounded",
      activeNoveltyObligations: [],
      archivalNoveltyObligations: [],
      allowedClaims: [],
      forbiddenClaims: [],
      evidenceRequirements: [],
      dataNeedPreview: [],
      derivationNeedPreview: [],
      programNeedPreview: [],
      journalEvidencePackage: [],
      manuscriptRules: [],
      stopConditions: [],
      repairRoutes: [],
      nextStageHandoff: [],
    };
    await fs.promises.writeFile(artifactPath, `${JSON.stringify(authoritativeArtifact, null, 2)}\n`, "utf8");

    const storedRecord = JSON.parse(await fs.promises.readFile(storedPath, "utf8")) as {
      workflow: Record<string, unknown>;
    };
    storedRecord.workflow.claimEvidenceContractJsonPath = artifactPath;
    storedRecord.workflow.claimEvidenceContract = {
      ...authoritativeArtifact,
      claimBoundarySummary: "Stale persisted projection.",
    };
    delete storedRecord.workflow.exportArtifact;
    const staleText = `${JSON.stringify(storedRecord, null, 2)}\n`;
    await fs.promises.writeFile(storedPath, staleText, "utf8");
    const beforeStat = await fs.promises.stat(storedPath);

    const artifactReadResult = await storage.readSession(created.id);
    assert.equal(
      artifactReadResult.workflow.claimEvidenceContract?.claimBoundarySummary,
      "Recovered in memory only.",
    );
    assert.equal(await fs.promises.readFile(storedPath, "utf8"), staleText);

    await storage.listSessions();
    const afterStat = await fs.promises.stat(storedPath);
    assert.equal(await fs.promises.readFile(storedPath, "utf8"), staleText);
    assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);
  } catch (error) {
    primaryTestError = error;
    throw error;
  } finally {
    process.chdir(originalCwd);
    // Windows may briefly retain the temporary cwd. Retry the whole tree a
    // bounded number of times, not recursively at every level of that tree.
    const cleanupTemporaryDirectory = async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await fs.promises.rm(temporaryRoot, { recursive: true, force: true, maxRetries: 0 });
          break;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes(code ?? "")) {
            if (primaryTestError !== undefined) {
              throw new AggregateError([primaryTestError, error], "The passive-read test and its temporary cleanup both failed.", { cause: error });
            }
            throw error;
          }
          if (attempt === 2) {
            process.emitWarning(`Retained locked passive-read test directory after 3 cleanup attempts (${code}): ${temporaryRoot}`);
          } else {
            await new Promise(resolve => setTimeout(resolve, 50));
          }
        }
      }
    };
    await cleanupTemporaryDirectory();
  }
});
