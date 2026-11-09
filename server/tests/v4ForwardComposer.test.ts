import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import { isV4DraftSession, isV4OriginalSession, workspaceRuntime } from "../../src/v4OriginalProjection.js";
// M6 (plan item 6): App functions evaluated here may use the lightweight dispatch helpers (isLightweightTaskId,
// isLightweightSession, the projection, the client, and in part B the display helpers and the page-local UI state);
// they are provided like the other imports.
import * as lightweightClient from "../../src/lightweight/client.js";
import * as lightweightProjection from "../../src/lightweight/projection.js";
import * as lightweightDisplay from "../../src/lightweight/display.js";
import * as lightweightUi from "../../src/lightweight/uiState.js";

const filename = new URL("../../src/App.tsx", import.meta.url);
const sourceText = fs.readFileSync(filename, "utf8");
const source = ts.createSourceFile(filename.pathname, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declaration = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "getSkeletonComposerPlaceholder");
assert.ok(declaration);
const compiled = ts.transpileModule(`exports.hint = (${declaration.getText(source)});`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const exported: { hint?: (session: unknown) => string } = {};
new vm.Script(compiled).runInNewContext({ exports: exported, isV4DraftSession, isV4OriginalSession, workspaceRuntime, ...lightweightProjection, ...lightweightClient, ...lightweightDisplay, ...lightweightUi,
  SKELETON_FLOW_STAGES: WORKFLOW_DEFINITION.navigatorStages });
const hint = exported.hint!;
function session(stageId = "literature_survey") {
  return { id: "v4-00000000-0000-4000-8000-000000000001", v4Projection: {
    schemaVersion: "v4-original-session-projection-v1", engine: "v4-forward", projectionOnly: true,
    stageId, status: "ready", terminalKind: null as string | null, activeAttemptId: null as string | null,
  }, v4Workspace: { busy: false },
  get workflow() { throw new Error("A v4 composer must not read v3 control fields."); } };
}

test("every v4 stage uses its actual forward checkpoint without upstream or rerun instructions", () => {
  for (const stage of WORKFLOW_DEFINITION.forwardWorkflow.stages) {
    const value = session(stage.id), before = { ...value.v4Projection };
    const text = hint(value);
    assert.match(text, /1 or Continue.*Send.*current checkpoint/);
    assert.doesNotMatch(text, /\bv\d+(?:\.\d+)*\b|controller/i);
    const navigatorLabel = WORKFLOW_DEFINITION.navigatorStages.find(item => item.id === stage.id)?.label;
    assert.ok(navigatorLabel && text.includes(navigatorLabel));
    assert.doesNotMatch(text, /rerun|reply.*2|upstream|regenerat|repair route|request revisions/i);
    assert.deepEqual(value.v4Projection, before);
  }
});

test("v4 paused, pending and busy hints preserve recovery without suggesting a new call or backjump", () => {
  const paused = session(); paused.v4Projection.status = "paused";
  assert.match(hint(paused), /1 or Continue.*Send.*recorded budgets/);
  const pending = session(); pending.v4Projection.activeAttemptId = "waiting-manual";
  assert.match(hint(pending), /pending API request.*stop the current request/);
  const running = session(); running.v4Workspace.busy = true;
  assert.match(hint(running), /Wait for its result.*Stop to interrupt the current request/);
  assert.doesNotMatch(hint(running), /\bPause\b/);
  for (const value of [paused, pending, running]) assert.doesNotMatch(hint(value), /rerun|upstream|regenerat|repair route|\bv\d+(?:\.\d+)*\b|controller/i);
});

test("all terminal categories instruct a new task and cannot be described as ready for scientific rerun", () => {
  for (const kind of ["technical_stop", "cancelled", "evidence_insufficient", "invalid_premise", "manuscript_candidate"]) {
    const value = session(); value.v4Projection.status = "terminal"; value.v4Projection.terminalKind = kind;
    value.v4Workspace.busy = true;
    assert.match(hint(value), /task is closed.*Start a new task/);
    assert.doesNotMatch(hint(value), /Continue|Resume|rerun|ready to publish|publication approval/i);
  }
});

test("v4 draft intake stays available without legacy source controls", () => {
  const value = { id: "v4-draft", v4Draft: { revision: 1 }, documents: [] as unknown[] };
  assert.match(hint(value), /Upload.*arXiv ID/);
  value.documents.push({ fileName: "paper.tex" });
  assert.match(hint(value), /1 or Continue.*Send.*start the research workflow/);
  assert.doesNotMatch(hint(value), /rerun|upstream|repair route/i);
  assert.doesNotMatch(sourceText, /legacyFormatLatexMathPreview/);
  assert.match(sourceText, /function formatLatexMathPreview\(/);
});
