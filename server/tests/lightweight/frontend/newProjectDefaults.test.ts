// M187: New Project creates immediately with the server's recorded default objective.
// The removed goal and stop-boundary inputs have no replacement panel or mount-time mutation.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { FRONTEND_RELEASE_CONTRACT } from "../../../../shared/release-contract.generated.mjs";
import { configureWorkspaceTransport, createSession } from "../../../../src/api.js";
import { isLightweightSession } from "../../../../src/lightweight/projection.js";
import { originalWorkspaceFetch } from "../../../../src/v4OriginalApi.js";
import { LW, startHarness } from "../helpers/lightweightHttp.js";

configureWorkspaceTransport(originalWorkspaceFetch);
const filename = path.resolve(import.meta.dirname, "../../../../src/App.tsx");
const appText = fs.readFileSync(filename, "utf8");

test("M187: the removed goal and Pause after components are absent, including the old two-column contract comparison", () => {
  const panels = fs.readFileSync(path.resolve(import.meta.dirname, "../../../../src/lightweight/LightweightPanels.tsx"), "utf8");
  assert.doesNotMatch(appText + panels, /LightweightCreationGoal|LightweightGoalAppend|LightweightStopBoundary|data-lw-goal-create|data-lw-goal-append|data-lw-rc-goal|aria-label="Pause after"/);
});

test("M187: New Project creates once with a project open or closed; the backend keeps its default objective and sends no model request", async t => {
  const h = await startHarness(t);
  const real = globalThis.fetch;
  const writes: Array<{ route: string; body: Record<string, unknown> }> = [];
  const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    if (/^https?:/.test(url)) return real(url, init);
    if (url.startsWith(`${LW}/`)) {
      if ((init.method ?? "GET") !== "GET") writes.push({ route: `${init.method} ${url}`, body: typeof init.body === "string" ? JSON.parse(init.body) : {} });
      return real(`${h.base}${url}`, init);
    }
    if (url === "/api/v4/workspace/config") return json({ models: [], settings: { workspacePath: "E:/workspace" }, runtime: {}, timeoutPolicy: {},
      releaseContract: FRONTEND_RELEASE_CONTRACT, workspaceProjects: true, lightweightFlow: true });
    if (url === "/api/v4/sessions") return json({ sessions: [], issues: [] });
    if (url === "/api/v4/workspace/metadata") return json({ schemaVersion: "v4-workspace-metadata-v1", revision: 0, items: [], audit: [] });
    if (url === "/api/v4/workspace/projects") return json({ drafts: [] });
    throw new Error(`Unexpected transport: ${init.method ?? "GET"} ${url}`);
  });
  await originalWorkspaceFetch("/api/bootstrap");
  const source = ts.createSourceFile(filename, appText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const app = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "App")!;
  const declared = app.body!.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "handleCreateSession")!;
  const compiled = ts.transpileModule(`exports.entry = (${declared.getText(source)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  for (const activeSession of [null, { id: "lw-00000000-0000-4000-8000-0000000000f1" }]) {
    const exported: { entry?: () => Promise<void> } = {};
    let createdId = "", createdCount = 0;
    const projectListRefreshPending = { current: false };
    new vm.Script(compiled, { filename }).runInNewContext({ exports: exported, activeSession, selectedModelId: "",
      persistAuthorsBeforeProjectChange: async () => true,
      createSession: async (...args: [string?, string?]) => { createdCount++; return createSession(...args); },
      creatingProject: { current: false }, projectListRefreshPending, isLightweightSession,
      applyActiveSession: (next: { id: string }) => { createdId = next.id; }, setSessions: () => undefined,
      refreshSessions: async () => { throw new Error("Creating a lightweight project must not wait for the full list."); },
      setBusy: () => undefined, setError: (message: string) => { assert.equal(message, ""); },
      setV4UploadFile: () => undefined, setV4Tools: () => undefined, setDraft: () => undefined,
    });
    await Promise.all([exported.entry!(), exported.entry!()]);
    assert.equal(createdCount, 1);
    assert.equal(projectListRefreshPending.current, true);
    const metadata = JSON.parse(await fs.promises.readFile(path.join(h.appData, "lightweight", "tasks", createdId, "run", "user-goal.json"), "utf8"));
    assert.deepEqual([metadata.submissionPotential, metadata.submissionPotentialDefaulted], ["seek an independent scientific addition with journal-submission potential; complete an honest, reviewable draft; actual contribution and suitability remain to be assessed; explicit reproduction or verification aims take precedence", true]);
  }
  assert.equal(writes.length, 2);
  assert.ok(writes.every(write => write.route === `POST ${LW}/tasks` && write.body.userGoal === undefined));
  assert.equal(h.fetch.count, 0);
});
