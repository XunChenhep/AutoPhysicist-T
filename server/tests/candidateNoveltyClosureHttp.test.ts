import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { candidateNoveltyMechanicalControl } from "../../shared/candidate-novelty-presentation.mjs";

// Execute the actual registered handler, not a rewritten approximation. Importing
// index.ts would start the real application, so extract its exact callback by AST
// and erase only TypeScript syntax. Every external effect below is an in-memory mock.
const indexPath = path.resolve(import.meta.dirname, "../src/index.ts");
const indexSource = fs.readFileSync(indexPath, "utf8");
const sourceFile = ts.createSourceFile(indexPath, indexSource, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
const handlers: ts.ArrowFunction[] = [];
function visit(node: ts.Node): void {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
    node.expression.expression.getText(sourceFile) === "app" && node.expression.name.text === "post" &&
    ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "/api/sessions/:id/workflow/turn") {
    const wrapper = node.arguments[1];
    assert.ok(ts.isCallExpression(wrapper) && wrapper.expression.getText(sourceFile) === "asyncRoute");
    assert.equal(wrapper.arguments.length, 1);
    assert.ok(ts.isArrowFunction(wrapper.arguments[0]));
    handlers.push(wrapper.arguments[0]);
  }
  ts.forEachChild(node, visit);
}
visit(sourceFile);
assert.equal(handlers.length, 1, "Exactly one current workflow-turn route must be audited");
const transpiled = ts.transpileModule(`const actualWorkflowTurnHandler = (${handlers[0].getText(sourceFile)});`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  reportDiagnostics: true,
});
assert.deepEqual(transpiled.diagnostics?.filter(x => x.category === ts.DiagnosticCategory.Error), []);

type WorkflowFixture = {
  stage: string;
  candidateNoveltyClosure?: { status: string };
  pendingValidationGateDecision?: {
    gateId: string; continueStage: string; recommendedRoute: string;
    automaticRepairRounds: number; maxAutomaticRepairRounds: number;
  };
};
function exhaustedWorkflow(): WorkflowFixture {
  return { stage: "idea_generation_confirmation", pendingValidationGateDecision: {
    gateId: "novelty_context_check", continueStage: "idea_selected", recommendedRoute: "Idea Generation",
    automaticRepairRounds: 1, maxAutomaticRepairRounds: 1,
  } };
}
function closedWorkflow(): WorkflowFixture {
  return { stage: "final_report", candidateNoveltyClosure: { status: "closed" } };
}

async function invokeActualRoute(workflow: WorkflowFixture, content: string, modelIds?: string[]) {
  const session = { id: "offline-http-no-target", workflow, documents: [], autoResearchEnabled: false };
  const before = JSON.stringify(session);
  const calls = { advance: 0, claim: 0, complete: 0, finalize: 0, start: 0, release: 0, modelInventory: 0 };
  let dispatchedContent = "";
  let dispatchedModels: unknown[] | undefined;
  const signal = new AbortController().signal;
  const forbidden = () => { throw new Error("This isolated route must never touch uploads, mutations, providers or the network"); };
  class MockWorkflowRequestReceiptConflictError extends Error {}
  const context = vm.createContext({
    candidateNoveltyMechanicalControl,
    readChairAiModelId: (body: { chairAiModelId?: string }) => body.chairAiModelId ?? "",
    readRouteParam: (value: string) => value,
    readRequestId: () => "offline-http-request",
    readTimeoutSeconds: () => 30,
    secondsToRuntimeMilliseconds: (seconds: number) => seconds * 1000,
    storage: {
      getSession: async (id: string) => { assert.equal(id, session.id); return session; },
      readSession: async (id: string) => { assert.equal(id, session.id); return session; },
      loadModelsForRuntime: async () => { calls.modelInventory++; return []; },
      runSessionMutation: forbidden,
    },
    requestRuntimeRegistry: {
      start: () => { calls.start++; return { signal }; },
      release: () => { calls.release++; },
    },
    workflowRequestReceiptRegistry: {
      claim: async (request: { sessionId: string; operation: string }) => {
        calls.claim++;
        assert.equal(request.sessionId, session.id);
        assert.equal(request.operation, "workflow_turn");
        return { replayed: false, complete: async () => { calls.complete++; }, fail: async () => { calls.finalize++; } };
      },
    },
    orchestrator: {
      advanceResearchWorkflow: async (value: typeof session, models: unknown[], command: string, _chair: string,
        requestSignal: AbortSignal, options: { skipUserMessage: boolean }) => {
        calls.advance++;
        assert.equal(value, session);
        assert.equal(requestSignal, signal);
        assert.equal(options.skipUserMessage, false);
        dispatchedContent = command;
        dispatchedModels = models;
        // The engine's scientific eligibility/closure state machine has its own
        // tests. Here we prove the real HTTP route reaches it without model keys.
        return value;
      },
      tryApplyWorkflowProviderErrorCheckpoint: forbidden,
    },
    extractStandaloneArxivInput: () => null,
    buildArxivUploadPayload: forbidden,
    prepareSessionResponse: (value: unknown) => value,
    WorkflowRequestReceiptConflictError: MockWorkflowRequestReceiptConflictError,
  });
  const handler = vm.runInContext(`${transpiled.outputText}\nactualWorkflowTurnHandler`, context, { timeout: 1000 }) as
    (request: unknown, response: unknown) => Promise<void>;
  const response = {
    statusCode: 200, headersSent: false, writableEnded: false, body: undefined as unknown,
    status(code: number) { this.statusCode = code; return this; },
    send(body: unknown) { this.body = body; this.headersSent = true; return this; },
    json(body: unknown) { this.body = body; this.headersSent = true; return this; },
  };
  await handler({ params: { id: session.id }, body: { content, ...(modelIds ? { modelIds } : {}) } }, response);
  assert.equal(JSON.stringify(session), before, "This test never mutates a session");
  return { calls, response, session, dispatchedContent, dispatchedModels };
}

test("actual workflow-turn accepts explicit exhausted close with absent or empty model selection", async () => {
  for (const modelIds of [undefined, [], ["unconfigured-model"]]) {
    const result = await invokeActualRoute(exhaustedWorkflow(), " close ", modelIds);
    assert.equal(result.response.statusCode, 200);
    assert.equal(result.response.body, result.session);
    assert.equal(result.dispatchedContent, "close");
    assert.equal(result.dispatchedModels?.length, 0);
    assert.deepEqual(result.calls, { advance: 1, claim: 1, complete: 1, finalize: 1, start: 1, release: 1, modelInventory: 1 });
  }
});

test("actual workflow-turn lets closed continue/1/close reach only the engine's inert control path without keys", async () => {
  for (const command of ["continue", "1", "close", "内部结案"]) {
    const result = await invokeActualRoute(closedWorkflow(), command, []);
    assert.equal(result.response.statusCode, 200);
    assert.equal(result.calls.advance, 1);
    assert.equal(result.dispatchedContent, command);
    assert.equal(result.dispatchedModels?.length, 0);
    assert.equal(result.calls.complete, 1);
    assert.equal(result.calls.release, 1);
  }
});

test("actual workflow-turn never exempts empty-model rerun/2 or ordinary-session close", async () => {
  for (const [workflow, command] of [
    [closedWorkflow(), "rerun"], [closedWorkflow(), "2"],
    [exhaustedWorkflow(), "rerun"], [exhaustedWorkflow(), "2"],
    [{ stage: "topic_input" }, "close"], [{ stage: "idea_selected" }, "内部结案"],
    [exhaustedWorkflow(), "continue"], [exhaustedWorkflow(), "1"],
  ] as Array<[WorkflowFixture, string]>) {
    const result = await invokeActualRoute(workflow, command, []);
    assert.equal(result.response.statusCode, 400, `${workflow.stage}: ${command}`);
    assert.match(String(result.response.body), /No configured workflow models/);
    assert.equal(result.calls.advance, 0);
    assert.equal(result.calls.claim, 0);
    assert.equal(result.calls.start, 0);
  }
});
