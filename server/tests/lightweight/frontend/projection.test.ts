// M6 part A: the browser projection of lightweight tasks (src/lightweight/projection.ts; plan M6 item 1;
// interface adaptation UI-01, UI-02, UI-04, UI-17, UI-18, UI-20, UI-24). The projection is pure: views
// come from the real service over HTTP (a constructed run: real engine, scripted provider, fake PDF
// compiler) or are small synthetic views for states that are slow to construct. Nothing leaves the process.
import assert from "node:assert/strict";
import test from "node:test";
import { WORKFLOW_DEFINITION } from "../../../src/generated/workflowDefinition.generated.js";
import { BUDGET_ITEMS } from "../../../src/lightweight/budget.js";
import type { ExitInput } from "../../../src/lightweight/engine.js";
import { LIGHTWEIGHT_FLOW_ID, TASK_ID_PATTERN } from "../../../src/lightweight/identity.js";
import { EXECUTING_ACTIVITIES, TECHNICAL_PAUSE_CAUSES, TECHNICAL_PAUSE_EXITS, WAITING_USER_REASONS } from "../../../src/lightweight/types.js";
import { FILE_ORIGINS } from "../../../src/lightweight/userFiles.js";
import {
  EXECUTING_ACTIVITY_LABELS, FILE_ORIGIN_LABELS, isLightweightSession, isLightweightTaskId, LIGHTWEIGHT_TASK_ID_PATTERN, lightweightComposerPlaceholder,
  lightweightDisplayStage, lightweightPdfAction, lightweightPhaseSummary, PAUSE_CAUSE_LABELS, PAUSE_EXIT_FIELDS, PAUSE_EXIT_LABELS, projectLightweightConversation,
  projectLightweightSession, projectLightweightStageTiming, projectLightweightSummary, projectLightweightTiming, WAITING_REASON_LABELS,
} from "../../../../src/lightweight/projection.js";
import {
  LIGHTWEIGHT_BUDGET_ITEMS, LIGHTWEIGHT_EXECUTING_ACTIVITIES, LIGHTWEIGHT_FILE_ORIGINS, LIGHTWEIGHT_FLOW_ID as PAGE_FLOW_ID, LIGHTWEIGHT_PAUSE_CAUSES, LIGHTWEIGHT_PAUSE_EXITS,
  LIGHTWEIGHT_WAITING_REASONS, type LightweightEvents, type LightweightMachine, type LightweightTaskView,
} from "../../../../src/lightweight/types.js";
import { lightweightChipClass, lightweightDocumentStats, lightweightPhaseClass } from "../../../../src/lightweight/display.js";
import { legacyDisplayStage, projectV4Draft } from "../../../../src/v4OriginalProjection.js";
import { LW, startHarness } from "../helpers/lightweightHttp.js";

const STAGES = WORKFLOW_DEFINITION.navigatorStages;
const TASK = "lw-00000000-0000-4000-8000-00000000000a";
const HEX = /[a-f0-9]{64}/g;

/** A small view of the shape GET /tasks/:id answers, for states that are slow to construct. */
function syntheticView(machine: LightweightMachine, fields: { delivered?: Array<{ stageId: string; incomplete?: boolean }>; stageId?: string | null } = {}): LightweightTaskView {
  const delivered = fields.delivered ?? [];
  const stageId = fields.stageId === undefined ? STAGES[delivered.length]?.id ?? null : fields.stageId;
  return {
    schemaVersion: 1,
    task: { taskId: TASK, flowId: LIGHTWEIGHT_FLOW_ID, flowLabel: "lightweight", title: "Synthetic", archived: false, createdAt: "2026-09-25T08:00:00.000Z",
      updatedAt: "2026-09-25T09:00:00.000Z", createdDefinitionVersion: "0.2.0", machine, stateClass: machine.kind,
      position: { stageId, stageLabel: null, delivered: delivered.length, total: 25 }, auto: false, busy: false, requestCount: 2, fileCount: 1 },
    engine: { taskId: TASK, machine, position: { stageId, delivered: delivered.map(item => item.stageId) }, openCall: null,
      control: { request: "none", auto: false, requestLimit: null, modelId: null, stopAfterStageId: null, roundCap: 8, writingReserveRequests: null, updatedAt: "2026-09-25T08:00:00.000Z" }, busy: false },
    pause: machine.kind === "technical_pause" ? { cause: machine.cause, detail: machine.detail, saved: machine.saved, exits: machine.exits } : null,
    openCall: null, manualWait: null,
    runConfig: { roundCap: 8, requestLimit: null, writingReserveRequests: null, modelId: null, reviewerModelId: null, stopAfterStageId: null, auto: false, autoInThisProcess: false },
    deliveries: delivered.map((item, index) => ({ stageId: item.stageId, number: index + 1, label: STAGES.find(stage => stage.id === item.stageId)!.label,
      status: item.incomplete ? "delivered_incomplete" : "delivered", deliveredAt: `2026-09-25T08:${String(10 + index).padStart(2, "0")}:00.000Z`, definitionVersion: "0.2.0",
      releaseFingerprint: "b".repeat(64), bodyPath: `stages/0${index + 1}-${item.stageId}/body.md`, files: [],
      pdf: { status: "available", current: { attemptId: "pdf-1", pdfPath: "x.pdf" }, attempts: 1, job: null, latestError: null } })),
    files: [
      { fileId: "file-00000000-0000-4000-8000-000000000001", path: "uploads/file-1/source.pdf", origin: "user_provided", requestedBy: "user", originalName: "source.pdf",
        mediaType: "application/pdf", bytes: 10, sha256: "c".repeat(64), addedAt: "2026-09-25T08:01:00.000Z", status: "in_use", unusedAt: null },
      { fileId: "file-00000000-0000-4000-8000-000000000002", path: "uploads/file-2/old.txt", origin: "user_provided", requestedBy: "user", originalName: "old.txt",
        mediaType: "text/plain", bytes: 4, sha256: "d".repeat(64), addedAt: "2026-09-25T08:02:00.000Z", status: "unused", unusedAt: "2026-09-25T08:03:00.000Z" },
    ],
    authors: { schemaVersion: 1, version: 2, savedAt: "2026-09-25T08:05:00.000Z", source: "user", authors: [] },
    executionConfig: { schemaVersion: 1, pythonExecutable: null, workingDirectory: "working", timeoutMs: 3_600_000, savedAt: null, configured: false, detectedPython: null },
    userTools: [], serviceErrors: [], researchState: { researchNote: "run/current-research.md", revisionRecord: "run/revision-record.md", userGoal: "run/user-goal.md", anchor: null },
    workspacePath: "E:/tasks/lw",
  };
}
const noEvents: LightweightEvents = { events: [], activity: [], unreadableLines: 0, countsByClass: {} };

test("FP-W02 stage mapping equals v4OriginalProjection mapping; the navigator is the 25 definition stages in order", () => {
  assert.equal(STAGES.length, 25);
  for (const stage of STAGES) assert.equal(lightweightDisplayStage(stage.id), legacyDisplayStage[stage.id as keyof typeof legacyDisplayStage], stage.id);
  assert.deepEqual(Object.keys(legacyDisplayStage), STAGES.map(stage => stage.id), "v4OriginalProjection.ts maps exactly the navigator stages");
  const session = projectLightweightSession(syntheticView({ kind: "waiting_user", reason: "not_started" }), noEvents, { displayOrder: 1 });
  assert.deepEqual(session.workflowProjection!.stages.map(stage => stage.id), STAGES.map(stage => stage.id));
  assert.deepEqual(session.lwProjection.stages.map(stage => [stage.id, stage.label, stage.phase]), STAGES.map(stage => [stage.id, stage.label, stage.phase]));
  assert.equal(session.workflow.stage, legacyDisplayStage.reference_intake);
});

test("M205 only a full actual delivery adds the completion fill class; every existing base class and phase class stays unchanged", () => {
  const makeView = (machine: LightweightMachine = { kind: "waiting_user", reason: "between_stages" }) => syntheticView(machine,
    { delivered: [{ stageId: STAGES[0].id }, { stageId: STAGES[1].id, incomplete: true }], stageId: STAGES[3].id });
  const inherited = makeView();
  inherited.engine.position!.inherited = [STAGES[2].id];
  const session = projectLightweightSession(inherited, noEvents, { displayOrder: 1 });
  assert.deepEqual(session.lwProjection.stages.slice(0, 5).map(stage => [stage.state, lightweightChipClass(session, stage.id)]), [
    ["delivered", "delivered delivered-complete"], ["delivered_incomplete", "delivered"], ["inherited", "delivered"],
    ["current", "current"], ["upcoming", "upcoming"],
  ]);
  assert.equal(lightweightChipClass(session, "unknown_stage"), "delivered", "the old fallback is preserved");
  assert.deepEqual(session.lwProjection.stages.slice(0, 3).map(stage => stage.tone), ["neutral", "neutral", "neutral"]);
  assert.equal(lightweightPhaseClass(session, STAGES[0].phase), "current");
  assert.equal(lightweightPhaseClass(session, STAGES[4].phase), "delivered", "future phase classes do not gain a fill class");
  for (const machine of [{ kind: "executing", activity: "model_call" }, { kind: "waiting_user", reason: "user_paused" },
    { kind: "technical_pause", cause: "provider_unavailable", detail: "Synthetic failure", saved: [], exits: ["retry"] }] satisfies LightweightMachine[]) {
    const active = projectLightweightSession(makeView(machine), noEvents, { displayOrder: 1 });
    assert.equal(lightweightChipClass(active, STAGES[3].id), "current", machine.kind);
    assert.equal(lightweightChipClass(active, STAGES[0].id), "delivered delivered-complete", machine.kind);
    assert.equal(lightweightChipClass(active, STAGES[1].id), "delivered", machine.kind);
  }
  const complete = projectLightweightSession(syntheticView({ kind: "flow_complete" }, { delivered: STAGES.map(stage => ({ stageId: stage.id })), stageId: null }), noEvents, { displayOrder: 1 });
  assert.ok(complete.lwProjection.stages.every(stage => lightweightChipClass(complete, stage.id) === "delivered delivered-complete"));
  assert.ok(STAGES.every(stage => lightweightPhaseClass(complete, stage.phase) === "delivered"), "phase classes remain unchanged at completion");
});

test("the page's copies of the machine vocabulary equal the server's tables, and every value has an English label", () => {
  assert.deepEqual(LIGHTWEIGHT_PAUSE_EXITS, TECHNICAL_PAUSE_EXITS);
  assert.deepEqual([...LIGHTWEIGHT_PAUSE_CAUSES], [...TECHNICAL_PAUSE_CAUSES]);
  assert.deepEqual([...LIGHTWEIGHT_WAITING_REASONS], [...WAITING_USER_REASONS]);
  assert.deepEqual([...LIGHTWEIGHT_EXECUTING_ACTIVITIES], [...EXECUTING_ACTIVITIES]);
  assert.deepEqual([...LIGHTWEIGHT_FILE_ORIGINS], [...FILE_ORIGINS]);
  assert.equal(PAGE_FLOW_ID, LIGHTWEIGHT_FLOW_ID);
  assert.equal(LIGHTWEIGHT_TASK_ID_PATTERN.source, TASK_ID_PATTERN.source);
  for (const cause of TECHNICAL_PAUSE_CAUSES) assert.ok(PAUSE_CAUSE_LABELS[cause], cause);
  for (const exit of Object.values(TECHNICAL_PAUSE_EXITS).flat()) assert.ok(PAUSE_EXIT_LABELS[exit], exit);
  for (const reason of WAITING_USER_REASONS) assert.ok(WAITING_REASON_LABELS[reason], reason);
  for (const activity of EXECUTING_ACTIVITIES) assert.ok(EXECUTING_ACTIVITY_LABELS[activity], activity);
  for (const origin of FILE_ORIGINS) assert.ok(FILE_ORIGIN_LABELS[origin], origin);
  for (const label of [...Object.values(PAUSE_CAUSE_LABELS), ...Object.values(PAUSE_EXIT_LABELS), ...Object.values(WAITING_REASON_LABELS)])
    assert.doesNotMatch(label, /\p{Script=Han}/u, "interface text is English");
  assert.ok(isLightweightTaskId(TASK));
  for (const id of ["v4-00000000-0000-4000-8000-000000000001", "lw-1", "lw-00000000-0000-4000-8000-00000000000A", "", null, 1]) assert.equal(isLightweightTaskId(id), false, String(id));
});

// M12a part C (UI-02, UI-10; decision D24): the exits table above still equals the server's (hard_budget offers adjust_budget only); the
// page's adjust_budget fields are the three budgets, each optional, and every one is a field the server's exit input takes; the budget
// items are the server's; the usage and the limits of the view are passed through (null from an older backend); the two new activity
// kinds have conversation titles.
test("M12a part C: hard_budget is 'Hard budget reached' with 'Adjust the budget', whose three optional fields the server's exit takes; the budget items are the server's; usage and limits pass through; budget_adjusted and model_prices have titles", () => {
  assert.deepEqual(TECHNICAL_PAUSE_EXITS.hard_budget, ["adjust_budget"]);
  assert.deepEqual([PAUSE_CAUSE_LABELS.hard_budget, PAUSE_EXIT_LABELS.adjust_budget], ["Hard budget reached", "Adjust the budget"]);
  assert.deepEqual(PAUSE_EXIT_FIELDS.adjust_budget, { requestLimit: "optional", costLimit: "optional", timeLimitMs: "optional" });
  // Every key of the server's ExitInput (the compiler checks this object against the type: a missing or an extra key fails tsc).
  const serverExitFields: Record<keyof ExitInput, true> = { modelId: true, requestLimit: true, costLimit: true, timeLimitMs: true, writingReserveRequests: true,
    writingReserveCost: true, writingReserveTimeMs: true, callId: true, text: true, declaredAuthorKind: true };
  for (const fields of Object.values(PAUSE_EXIT_FIELDS))
    for (const field of Object.keys(fields ?? {})) assert.ok(field in serverExitFields, `${field} is a field of the server's exit input`);
  assert.deepEqual([...LIGHTWEIGHT_BUDGET_ITEMS], [...BUDGET_ITEMS]);
  const paused = projectLightweightSession(syntheticView({ kind: "technical_pause", cause: "hard_budget", detail: "The hard budget is reached: requests: 3 sent of 3.", saved: [], exits: ["adjust_budget"] }), noEvents, { displayOrder: 1 });
  assert.equal(paused.lwProjection.pause!.title, "Technical pause · Hard budget reached");
  assert.deepEqual(paused.lwProjection.pause!.exits.map(exit => [exit.label, exit.fields]), [["Adjust the budget", { requestLimit: "optional", costLimit: "optional", timeLimitMs: "optional" }]]);
  assert.deepEqual([paused.lwProjection.usage, paused.lwProjection.usageUnreadable, paused.lwProjection.limits], [null, null, null], "an older backend: nothing invented");
  const limits = { outputTokens: { sent: false, value: null, note: "n" }, transportGuard: { requestBytes: 1, httpJsonBytes: 2, responseBytes: 3 }, callDeadlineMs: 4 };
  const withUsage = projectLightweightSession({ ...syntheticView({ kind: "waiting_user", reason: "between_stages" }), usage: null, usageUnreadable: "calls cannot be listed", limits }, noEvents, { displayOrder: 2 });
  assert.deepEqual([withUsage.lwProjection.usage, withUsage.lwProjection.usageUnreadable, withUsage.lwProjection.limits], [null, "calls cannot be listed", limits]);
  assert.notEqual(withUsage.lwProjection.limits, limits, "a copy, not the view's object");
  const events: LightweightEvents = { ...noEvents, activity: [{ at: "2026-09-25T09:10:00.000Z", kind: "budget_adjusted", stageId: "literature_survey", detail: "Call x was set aside." },
    { at: "2026-09-25T09:11:00.000Z", kind: "model_prices", stageId: null, detail: "The user changed the declared model prices." }] };
  const titles = projectLightweightConversation(syntheticView({ kind: "waiting_user", reason: "between_stages" }), events, { title: "s", body: "b" }).map(message => message.content.split("\n")[0]);
  assert.ok(titles.includes(`### ${STAGES.find(stage => stage.id === "literature_survey")!.label} · Budget adjusted`), titles.join(" | "));
  assert.ok(titles.includes("### Declared model prices changed"), titles.join(" | "));
});

test("M5 decision: the Auto state shown is runConfig.autoInThisProcess (what this process does), not runConfig.auto (control.json); they differ when Auto off or Stop could not be saved", () => {
  const between: LightweightMachine = { kind: "waiting_user", reason: "between_stages" };
  const running: LightweightMachine = { kind: "executing", activity: "model_call" };
  for (const machine of [between, running]) {
    for (const [saved, inThisProcess] of [[true, false], [false, true]] as const) {
      const view = syntheticView(machine, { delivered: [{ stageId: STAGES[0].id }] });
      // As the backend answers after a failed Auto-off write: control.json (and the task summary) still say on.
      view.runConfig = { ...view.runConfig, auto: saved, autoInThisProcess: inThisProcess };
      view.engine.control = { ...view.engine.control, auto: saved };
      view.task = { ...view.task, auto: saved };
      const session = projectLightweightSession(view, noEvents, { displayOrder: 1 });
      const what = `${machine.kind}: saved ${saved}, in this process ${inThisProcess}`;
      assert.equal(session.autoResearchEnabled, inThisProcess, what);
      assert.equal(session.v4Workspace.autoResearchEnabled, inThisProcess, what);
      const state = session.messages.find(message => message.id === `${TASK}:state`)!;
      assert.match(state.content, inThisProcess ? /Auto is on\.$/ : /Auto is off\.$/, what);
      assert.doesNotMatch(state.content, inThisProcess ? /Auto is off/ : /Auto is on/, what);
    }
  }
});

test("M187: Auto-off choices name the latest delivery and next stage, and are absent with Auto on or an open call", () => {
  const view = syntheticView({ kind: "waiting_user", reason: "between_stages" }, { delivered: [{ stageId: STAGES[0].id }] });
  view.redo = { available: true, stageId: STAGES[0].id, reason: "", pending: null, done: [] };
  const show = () => projectLightweightSession(view, noEvents, { displayOrder: 1 });
  const waiting = show();
  for (const text of [waiting.messages.at(-1)!.content, lightweightComposerPlaceholder(waiting)]) {
    assert.ok(text.includes(`Latest delivered: ${STAGES[0].label}. Next stage: ${STAGES[1].label}.`));
    assert.match(text, /Type 1 and Send[\s\S]*Type 2 and Send to redo Reference Intake/);
    assert.doesNotMatch(text, /redo Source Resolution/);
  }
  view.runConfig.autoInThisProcess = true;
  let active = show();
  assert.doesNotMatch(active.messages.at(-1)!.content + lightweightComposerPlaceholder(active), /Type [12] and Send/);
  view.runConfig.autoInThisProcess = false;
  view.openCall = { callId: "call-00000000-0000-4000-8000-000000000002", stageId: STAGES[1].id, status: "prepared", channel: "api", model: "m", timer: null };
  active = show();
  assert.doesNotMatch(active.messages.at(-1)!.content + lightweightComposerPlaceholder(active), /Type [12] and Send/);
  view.openCall = null;
  view.engine.machine = { kind: "waiting_user", reason: "stop_boundary" };
  active = show();
  assert.match(lightweightComposerPlaceholder(active), /Type 1 and Send/);
  assert.doesNotMatch(active.messages.at(-1)!.content + lightweightComposerPlaceholder(active), /[Cc]hange the boundary/);
});

test("M187: a completed flow offers an eligible Final Report redo without inventing a next stage or a 1 command", () => {
  const view = syntheticView({ kind: "flow_complete" }, { delivered: STAGES.map(stage => ({ stageId: stage.id })), stageId: null });
  view.redo = { available: true, stageId: "final_report", reason: "", pending: null, done: [] };
  const session = projectLightweightSession(view, noEvents, { displayOrder: 1 });
  for (const text of [session.messages.at(-1)!.content, lightweightComposerPlaceholder(session)]) {
    assert.match(text, /Latest delivered: Final Report\. Type 2 and Send to redo Final Report/);
    assert.doesNotMatch(text, /Type 1|Next stage/);
    assert.match(text, /not a submission approval/);
  }
});

test("FP-W02 / FP-W03 / UI-02 a constructed run: Delivered is neutral and never a success state, the next stage waits for the user, nothing is fabricated", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { title: "Constructed" })).body.task.taskId as string;
  const started = await h.call("POST", `${LW}/tasks/${taskId}/advance`, { modelId: "route-model" });
  assert.equal(started.status, 202, JSON.stringify(started.body));
  await h.service.idle(taskId);
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body as LightweightTaskView;
  const events = (await h.call("GET", `${LW}/tasks/${taskId}/events`)).body as LightweightEvents;
  const session = projectLightweightSession(view, events, { displayOrder: 7 });
  assert.ok(isLightweightSession(session));
  assert.equal(session.id, taskId);
  assert.equal(session.workflowRevision, 7, "the page's display order, not a scientific revision");
  const [first, second, ...rest] = session.lwProjection.stages;
  assert.deepEqual([first.state, first.tone, first.statusLabel], ["delivered", "neutral", "Delivered"]);
  assert.match(first.title!, /^Delivered · flow definition \d+\.\d+\.\d+ · build [a-f0-9]{8} · \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.deepEqual([second.state, second.tone, second.statusLabel], ["current", "current", "Waiting for you · between stages"]);
  assert.ok(rest.every(stage => stage.state === "upcoming" && stage.statusLabel === "Not started"));
  assert.equal(session.workflowProjection!.badge, `${STAGES[1].label} · Waiting for you · between stages`);
  assert.equal(session.workflowProjection!.activeStageId, STAGES[1].id);
  assert.ok(!session.workflowProjection!.stages.some(stage => stage.status === "failed" || stage.status === "skipped"));
  assert.equal(session.lwProjection.pause, null);
  assert.equal(session.lwProjection.counts.delivered, 1);
  assert.equal(session.lwProjection.deliveries[0].pdfAction, "regenerate", "an available PDF offers Regenerate (a retry would answer 409)");
  assert.equal(session.autoResearchEnabled, false);
  assert.equal(session.v4Workspace.selectedModelId, "route-model");
  assert.equal(session.v4Workspace.busy, false);
  // Nothing of the legacy protocol is fabricated, and every checksum shown came from the backend.
  const text = JSON.stringify(session);
  for (const key of ["v4Projection", "v4Summary", "v4Draft", "stageProtocolId", "acceptedArtifactIds", "stageProtocolSha256", "definitionSha256"]) assert.ok(!text.includes(`"${key}"`), key);
  const source = JSON.stringify(view) + JSON.stringify(events);
  for (const hex of text.match(HEX) ?? []) assert.ok(source.includes(hex), `hash ${hex} appears in the backend's answers`);
  // Conversation: the delivery and the current state; no model answer text.
  const delivery = session.messages.find(message => message.id === `${taskId}:delivered:${STAGES[0].id}`)!;
  assert.match(delivery.content, /Delivered/);
  assert.match(delivery.content, /not a scientific pass/);
  assert.equal(session.messages.at(-1)!.id, `${taskId}:state`);
  assert.ok(session.messages.at(-1)!.content.includes(`Latest delivered: Reference Intake. Next stage: ${STAGES[1].label}. Type 1 and Send`));
  assert.match(session.messages.at(-1)!.content, /Type 2 and Send to redo Reference Intake/);
  assert.ok(!session.messages.some(message => /Synthetic delivery/.test(message.content)), "the model's answer is not shown as conversation");
  assert.ok(lightweightComposerPlaceholder(session).includes(`Latest delivered: Reference Intake. Next stage: ${STAGES[1].label}. Type 1 and Send`));
  // Summary (UI-01): the numbers come from the lw summary.
  const summary = projectLightweightSummary((await h.call("GET", `${LW}/tasks`)).body[0]);
  assert.deepEqual([summary.id, summary.lwSummary.flowLabel, summary.lwSummary.requestCount, summary.lwSummary.delivered], [taskId, "Lightweight", 1, 1]);
  assert.equal(summary.lwSummary.stateLabel, "Waiting for you · between stages");
});

test("UI-02 a technical pause keeps its stage current with the cause in the status label, never failed; its exits come from the pause record", () => {
  const machine: LightweightMachine = { kind: "technical_pause", cause: "provider_unavailable", detail: "HTTP 503 after the technical retries.", saved: ["calls/x/request.md"], exits: ["retry", "retry_after_config_change"] };
  const session = projectLightweightSession(syntheticView(machine, { delivered: [{ stageId: "reference_intake" }] }), noEvents, { displayOrder: 1 });
  const current = session.lwProjection.stages[1];
  assert.deepEqual([current.state, current.statusLabel], ["current", "Technical pause · Model provider unavailable"]);
  assert.equal(session.workflowProjection!.stages[1].status, "current");
  assert.ok(!session.workflowProjection!.stages.some(stage => stage.status === "failed"));
  assert.equal(session.workflowProjection!.badge, `${STAGES[1].label} · Technical pause · Model provider unavailable`);
  const pause = session.lwProjection.pause!;
  assert.equal(pause.scope, "engine");
  assert.deepEqual(pause.exits.map(exit => [exit.id, exit.label, exit.action]), [["retry", "Retry", "engine_exit"], ["retry_after_config_change", "Retry after changing model settings", "engine_exit"]]);
  assert.deepEqual(pause.exits[1].fields, { modelId: "optional" });
  assert.deepEqual(pause.saved, ["calls/x/request.md"]);
  assert.match(lightweightComposerPlaceholder(session), /technical pause \(Model provider unavailable\)/);
  // Every cause, every exit it offers.
  for (const cause of TECHNICAL_PAUSE_CAUSES) {
    const projected = projectLightweightSession(syntheticView({ kind: "technical_pause", cause, detail: "d", saved: [], exits: [...TECHNICAL_PAUSE_EXITS[cause]] }), noEvents, { displayOrder: 1 });
    assert.deepEqual(projected.lwProjection.pause!.exits.map(exit => exit.id), [...TECHNICAL_PAUSE_EXITS[cause]], cause);
    assert.equal(projected.lwProjection.stages[0].statusLabel, `Technical pause · ${PAUSE_CAUSE_LABELS[cause]}`);
  }
});

test("FP-W03 waiting for the user and technical pauses are counted separately; flow completion is not a submission approval", () => {
  const events: LightweightEvents = {
    events: [
      { at: "2026-09-25T08:20:00.000Z", kind: "user_control", class: "user_action", control: "pause", stageId: "source_resolution_digest", detail: "User paused." },
      { at: "2026-09-25T08:21:00.000Z", kind: "user_control", class: "user_action", control: "resume", stageId: "source_resolution_digest", detail: "User resumed." },
      { at: "2026-09-25T08:22:00.000Z", kind: "technical_pause", class: "technical_condition", cause: "call_outcome_unknown", stageId: "source_resolution_digest", detail: "Timed out." },
      { at: "2026-09-25T08:23:00.000Z", kind: "exit", class: "user_action", exitId: "retry_after_check", cause: "call_outcome_unknown", stageId: "source_resolution_digest", detail: "x" },
      { at: "2026-09-25T08:24:00.000Z", kind: "user_control", class: "user_action", control: "stop", stageId: "source_resolution_digest", detail: "User stopped." },
      { at: "2026-09-25T08:25:00.000Z", kind: "technical_pause", class: "technical_condition", cause: "identity_mismatch", scope: "frontend", stageId: null, detail: "Page and backend differ." },
    ],
    activity: [{ at: "2026-09-25T08:26:00.000Z", kind: "stop_boundary", stageId: "literature_survey", detail: "The run waits at the boundary." },
      { at: "2026-09-25T08:27:00.000Z", kind: "service_error", stageId: null, detail: "A PDF job failed." }],
    unreadableLines: 0, countsByClass: { user_action: 3, technical_condition: 2 },
  };
  const session = projectLightweightSession(syntheticView({ kind: "waiting_user", reason: "stop_boundary" }, { delivered: [{ stageId: "reference_intake" }, { stageId: "source_resolution_digest", incomplete: true }] }),
    events, { displayOrder: 2, releaseMismatchesNotYetRecorded: 1 });
  const counts = session.lwProjection.counts;
  assert.deepEqual([counts.technicalPauses, counts.waitsForYou, counts.userPauses, counts.userStops, counts.userResumes, counts.stopBoundaryWaits, counts.exitsChosen],
    [2, 3, 1, 1, 1, 1, 1]);
  assert.deepEqual(counts.technicalPausesByCause, { call_outcome_unknown: 1, identity_mismatch: 1 });
  assert.deepEqual([counts.delivered, counts.deliveredIncomplete, counts.releaseMismatchesNotYetRecorded], [1, 1, 1]);
  assert.equal(session.lwProjection.stages[1].statusLabel, "Delivered (incomplete)");
  assert.equal(session.lwProjection.stages[1].tone, "neutral");
  assert.equal(lightweightPhaseSummary(session, "source"), "1 delivered / 1 delivered (incomplete) / 1 waiting for you / 1 not started");
  assert.doesNotMatch(lightweightPhaseSummary(session, "idea"), /skipped|completed/);
  // Conversation: commands, exit, pauses and the boundary in time order; the service error only in the raw records (UI-23).
  const titles = session.messages.map(message => message.content.split("\n")[0]);
  assert.deepEqual(titles.slice(0, 2).map(title => title.replace(/^### /, "")), [`${STAGES[0].label} · Delivered`, `${STAGES[1].label} · Delivered (incomplete)`]);
  assert.deepEqual(session.messages.filter(message => message.role === "user").map(message => message.content), ["pause", "resume", "Exit: Retry with a new call after checking", "stop"]);
  assert.ok(titles.includes(`### ${STAGES[1].label} · Technical pause · Call outcome unknown`));
  assert.ok(titles.includes("### Technical pause · Frontend and backend versions differ"));
  assert.ok(titles.includes(`### ${STAGES[3].label} · Waiting for you · pause-after boundary`));
  assert.ok(!session.messages.some(message => /PDF job failed/.test(message.content)));
  // Stable ids: the same records give the same messages (a refresh repeats nothing).
  assert.deepEqual(projectLightweightSession(syntheticView({ kind: "waiting_user", reason: "stop_boundary" }, { delivered: [{ stageId: "reference_intake" }, { stageId: "source_resolution_digest", incomplete: true }] }),
    events, { displayOrder: 3 }).messages.map(message => message.id), session.messages.map(message => message.id));
  const complete = projectLightweightSession(syntheticView({ kind: "flow_complete" }, { delivered: STAGES.map(stage => ({ stageId: stage.id })), stageId: null }), noEvents, { displayOrder: 1 });
  assert.equal(complete.workflowProjection!.badge, "Flow complete · all 25 stages delivered · not a submission approval");
  assert.equal(complete.workflowProjection!.activeStageId, undefined);
  assert.ok(complete.lwProjection.stages.every(stage => stage.tone === "neutral" && stage.statusLabel === "Delivered"));
  assert.match(lightweightComposerPlaceholder(complete), /not a submission approval/);
  assert.doesNotMatch(JSON.stringify(complete), /journal[_ -]ready|submission ready|approved for submission/i);
});

test("FP-W03 (post-M8 fix A2.1): the header's events count of a lightweight task is the readable records of run/events.jsonl and run/activity.jsonl; 0 before they are read", () => {
  const events: LightweightEvents = {
    events: [
      { at: "2026-09-25T08:20:00.000Z", kind: "user_control", class: "user_action", control: "pause", stageId: "source_resolution_digest", detail: "User paused." },
      { at: "2026-09-25T08:22:00.000Z", kind: "technical_pause", class: "technical_condition", cause: "call_outcome_unknown", stageId: null, detail: "Timed out." },
    ],
    activity: [
      { at: "2026-09-25T08:26:00.000Z", kind: "stop_boundary", stageId: "literature_survey", detail: "The run waits at the boundary." },
      { at: "2026-09-25T08:27:00.000Z", kind: "service_error", stageId: null, detail: "A PDF job failed." },
      { at: "2026-09-25T08:28:00.000Z", kind: "user_goal_addition", detail: "More detail." },
    ],
    // Unreadable lines are not records: the count is the readable lines, as UI-23 lists them.
    unreadableLines: 4, countsByClass: { user_action: 1, technical_condition: 1 },
  };
  const view = syntheticView({ kind: "waiting_user", reason: "stop_boundary" }, { delivered: [{ stageId: "reference_intake" }] });
  const session = projectLightweightSession(view, events, { displayOrder: 1 });
  assert.equal(session.activity.length, 5, "App.tsx shows activeSession.activity.length as the header's events count");
  assert.equal(session.activityCount, 5);
  const label = (stageId: string) => STAGES.find(stage => stage.id === stageId)!.label;
  assert.deepEqual(session.activity.map(item => [item.kind, item.status, item.createdAt, item.summary]), [
    ["session", "info", "2026-09-25T08:20:00.000Z", `events · user_control · ${label("source_resolution_digest")}`],
    ["session", "info", "2026-09-25T08:22:00.000Z", "events · technical_pause"],
    ["session", "info", "2026-09-25T08:26:00.000Z", `activity · stop_boundary · ${label("literature_survey")}`],
    ["session", "info", "2026-09-25T08:27:00.000Z", "activity · service_error"],
    ["session", "info", "2026-09-25T08:28:00.000Z", "activity · user_goal_addition"],
  ], "kind and stage only: the record's detail is not repeated here");
  assert.equal(new Set(session.activity.map(item => item.id)).size, 5, "one id per record");
  assert.deepEqual(projectLightweightSession(view, events, { displayOrder: 2 }).activity, session.activity, "the same records give the same entries on every poll");
  for (const none of [null, noEvents]) {
    const empty = projectLightweightSession(view, none, { displayOrder: 1 });
    assert.deepEqual([empty.activity, empty.activityCount], [[], 0], "no records read yet (or none recorded): 0, nothing invented");
  }
  assert.equal(projectLightweightSummary(view.task).activityCount, 0, "the project card's summary does not read the records and is unchanged");
});

test("FP-W03 (post-M8 review): a technical pause and an exit, which the engine records in both files, count once in the header's events count; an activity copy without its events record counts", () => {
  const stage = "reference_intake";
  const events: LightweightEvents = {
    events: [
      { at: "2026-09-25T08:20:00.000Z", kind: "technical_pause", class: "technical_condition", cause: "provider_unavailable", stageId: stage, detail: "HTTP 401." },
      { at: "2026-09-25T08:21:00.000Z", kind: "exit", class: "user_action", exitId: "retry", cause: "provider_unavailable", stageId: stage, detail: "User chose exit retry." },
      // A frontend release mismatch and an identity_mismatch pause are recorded in run/events.jsonl only.
      { at: "2026-09-25T08:22:00.000Z", kind: "technical_pause", class: "technical_condition", cause: "identity_mismatch", scope: "frontend", stageId: stage, detail: "Page and backend differ." },
    ],
    activity: [
      { at: "2026-09-25T08:20:00.001Z", kind: "technical_pause", stageId: stage, detail: "provider_unavailable: HTTP 401." },
      { at: "2026-09-25T08:21:00.001Z", kind: "exit", stageId: stage, detail: "provider_unavailable: retry" },
      // Its run/events.jsonl line was never written (a restart forgot it while it was held): the activity record is the only one, and counts.
      { at: "2026-09-25T08:30:00.000Z", kind: "technical_pause", stageId: stage, detail: "storage_io: The disk is full." },
      { at: "2026-09-25T08:31:00.000Z", kind: "tool_round", stageId: stage, detail: "Call c is a tool round." },
    ],
    unreadableLines: 0, countsByClass: { technical_condition: 2, user_action: 1 },
  };
  const session = projectLightweightSession(syntheticView({ kind: "waiting_user", reason: "between_stages" }, { delivered: [{ stageId: stage }] }), events, { displayOrder: 1 });
  const label = STAGES.find(item => item.id === stage)!.label;
  assert.deepEqual(session.activity.map(item => item.summary), [`events · technical_pause · ${label}`, `events · exit · ${label}`, `events · technical_pause · ${label}`,
    `activity · technical_pause · ${label}`, `activity · tool_round · ${label}`], "the activity copies of the first pause and the exit are not counted again");
  assert.deepEqual([session.activity.length, session.activityCount], [5, 5]);
  assert.equal(new Set(session.activity.map(item => item.id)).size, 5);
});

test("FP-W03 (post-M8 review) through the real service: one technical pause (HTTP 401) and the Retry exit count 2 in the header's events count, as the conversation and the pause panel's run record show them", async t => {
  const h = await startHarness(t);
  h.fetch.script = () => ({ content: "", status: 401, body: JSON.stringify({ error: { message: "synthetic 401" } }) });
  const taskId = (await h.call("POST", `${LW}/tasks`, { title: "Pause and exit" })).body.task.taskId as string;
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, { modelId: "route-model" })).status, 202);
  await h.service.idle(taskId);
  const paused = (await h.call("GET", `${LW}/tasks/${taskId}`)).body as LightweightTaskView;
  assert.deepEqual([paused.engine.machine.kind, paused.engine.machine.kind === "technical_pause" ? paused.engine.machine.cause : null], ["technical_pause", "provider_unavailable"]);
  h.fetch.script = (_text, number) => ({ content: `Synthetic delivery ${number}.\n` });
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/exit`, { exitId: "retry" })).status, 202);
  await h.service.idle(taskId);
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body as LightweightTaskView;
  const events = (await h.call("GET", `${LW}/tasks/${taskId}/events`)).body as LightweightEvents;
  assert.deepEqual([events.events.map(item => item.kind), events.activity.map(item => item.kind)], [["technical_pause", "exit"], ["technical_pause", "exit"]],
    "the engine records the pause and the exit in both files");
  const session = projectLightweightSession(view, events, { displayOrder: 1 });
  assert.deepEqual([session.lwProjection.counts.technicalPauses, session.lwProjection.counts.exitsChosen, session.lwProjection.counts.delivered], [1, 1, 1]);
  const rows = session.messages.map(message => String(message.toolName));
  assert.deepEqual([rows.filter(name => name === "lw_technical_pause").length, rows.filter(name => name === "lw_exit").length], [1, 1]);
  assert.equal(session.activity.length, 2, `one technical pause and one exit: ${JSON.stringify(session.activity.map(item => item.summary))}`);
});

test("UI-02 / FP-E04 a frontend/backend mismatch shows as a technical pause (identity_mismatch) with Refresh page and a retry after restarting the matching backend", () => {
  const mismatch = { recordId: "rm-1", taskId: TASK, observedAt: "2026-09-25T09:00:00.000Z", source: "write_guard" as const, pageRelease: "e".repeat(64), backendRelease: "f".repeat(64),
    operation: "POST /tasks/x/advance", message: "m" };
  const session = projectLightweightSession(syntheticView({ kind: "waiting_user", reason: "between_stages" }, { delivered: [{ stageId: "reference_intake" }] }), noEvents,
    { displayOrder: 1, releaseMismatch: mismatch, releaseMismatchesNotYetRecorded: 1 });
  const pause = session.lwProjection.pause!;
  assert.deepEqual([pause.scope, pause.cause, pause.title], ["frontend", "identity_mismatch", "Technical pause · Frontend and backend versions differ"]);
  assert.deepEqual(pause.exits.map(exit => [exit.id, exit.label, exit.action]),
    [["restart_with_matching_build_and_retry", "Retry after restarting the matching backend", "retry_last_write"], ["refresh_frontend", "Refresh page", "reload_page"]]);
  assert.match(pause.detail, /^This page was built for release eeeeeeee…; the local server refused POST \/tasks\/x\/advance \(it runs ffffffff…\)/);
  assert.equal(pause.runRecordLabel, "Run record · technical pauses 0 (+1 not yet recorded) · user pauses, stops and boundary waits 0");
  assert.equal(session.workflowProjection!.badge, `${STAGES[1].label} · Technical pause · Frontend and backend versions differ`);
  assert.equal(session.lwProjection.stages[1].statusLabel, "Technical pause · Frontend and backend versions differ");
  assert.match(lightweightComposerPlaceholder(session), /different releases/);
  assert.equal(session.messages.at(-1)!.content.split("\n")[0], `### ${STAGES[1].label} · Technical pause · Frontend and backend versions differ`);
});

test("UI-22 / UI-24 a manual wait prompts for that call only, and the request timer runs only while this backend process runs the call", () => {
  const manual = syntheticView({ kind: "executing", activity: "awaiting_manual" });
  manual.manualWait = { callId: "call-00000000-0000-4000-8000-000000000001", stageId: "reference_intake", requestPackage: `${LW}/tasks/${TASK}/requests/call-00000000-0000-4000-8000-000000000001` };
  manual.engine.busy = true;
  const waiting = projectLightweightSession(manual, noEvents, { displayOrder: 1 });
  assert.equal(waiting.lwProjection.busy, false, "a manual wait keeps the composer usable for the answer");
  assert.equal(lightweightComposerPlaceholder(waiting), "Paste the complete answer for call call-00000000-0000-4000-8000-000000000001 and Send. It is imported for that call only.");
  assert.match(waiting.messages.at(-1)!.content, /Waiting for a manual answer/);
  const running = syntheticView({ kind: "executing", activity: "model_call" });
  running.engine.busy = true;
  running.openCall = { callId: "call-00000000-0000-4000-8000-000000000002", stageId: "reference_intake", status: "sent", channel: "api", model: "m",
    timer: { schemaVersion: 1, callId: "call-00000000-0000-4000-8000-000000000002", startedAt: "2026-09-25T09:00:00.000Z", deadlineAt: "2026-09-25T10:00:00.000Z", timeoutMs: 1_800_000,
      extensions: [{ at: "2026-09-25T09:10:00.000Z", additionalSeconds: 1800 }], endedAt: null, ended: null, running: true } };
  const session = projectLightweightSession(running, noEvents, { displayOrder: 1 });
  const now = Date.parse("2026-09-25T09:15:00.000Z");
  const timing = projectLightweightTiming(session, now)!;
  assert.deepEqual([timing.attemptId, timing.stageId, timing.elapsedSeconds, timing.remainingSeconds, timing.expired, timing.requestTimeoutMs],
    ["call-00000000-0000-4000-8000-000000000002", "reference_intake", 900, 2700, false, 1_800_000]);
  assert.equal(timing.deadlineAt - timing.originalDeadlineAt, 1_800_000, "the extension is in the recorded deadline");
  assert.equal(session.v4Workspace.busy, true);
  // M6 recheck, second fix: while the call runs the Stop button is shown and cancels it; the placeholder says so, in the
  // original page's words, and never "pause" (a lightweight pause keeps the call going).
  assert.equal(lightweightComposerPlaceholder(session), "AutoPhysicist is running the current stage. Wait for its result, or use Stop to interrupt the current request.");
  running.openCall.timer = { ...running.openCall.timer!, running: false, ended: "process_stopped", endedAt: "2026-09-25T09:20:00.000Z" };
  assert.equal(projectLightweightTiming(projectLightweightSession(running, noEvents, { displayOrder: 2 }), now), null, "a restarted process shows history, no countdown");
});

test("stage timing restores accumulated known time, advances one live wall-time tail, and leaves the request countdown independent", () => {
  const view = syntheticView({ kind: "executing", activity: "model_call" });
  view.stageTiming = { schemaVersion: 1, stageId: "literature_survey", at: "2026-09-25T09:00:00.000Z", knownMs: 120_000, running: true, unmeasured: 0, reasons: [] };
  view.openCall = { callId: "call-00000000-0000-4000-8000-000000000002", stageId: "literature_survey", status: "sent", channel: "api", model: "m",
    timer: { schemaVersion: 1, callId: "call-00000000-0000-4000-8000-000000000002", startedAt: "2026-09-25T08:59:50.000Z", deadlineAt: "2026-09-25T10:00:00.000Z", timeoutMs: 3_600_000,
      extensions: [], endedAt: null, ended: null, running: true } };
  const now = Date.parse("2026-09-25T09:00:15.000Z");
  const session = projectLightweightSession(view, noEvents, { displayOrder: 1 });
  assert.equal(projectLightweightStageTiming(session, now)!.elapsedSeconds, 135);
  assert.equal(projectLightweightTiming(session, now)!.elapsedSeconds, 25, "request elapsed is not the stage total");
  assert.equal(projectLightweightTiming(session, now)!.remainingSeconds, 3_585);
  assert.match(projectLightweightStageTiming(session, now)!.title, /Literature Survey.*accumulated.*including redo/);
  assert.deepEqual(view.stageTiming, session.lwProjection.stageTiming, "pass through the recorded snapshot without changing it");
  view.stageTiming.running = false;
  view.stageTiming.unmeasured = 1;
  view.stageTiming.reasons = ["A request ended unseen after restart."];
  const restarted = projectLightweightSession(view, noEvents, { displayOrder: 2 });
  const stopped = projectLightweightStageTiming(restarted, now + 86_400_000)!;
  assert.equal(stopped.elapsedSeconds, 120, "idle/restart gaps do not accumulate");
  assert.equal(stopped.incomplete, true);
  assert.match(stopped.title, /total is unknown.*ended unseen/);
  delete view.stageTiming;
  assert.equal(projectLightweightStageTiming(projectLightweightSession(view, noEvents, { displayOrder: 3 }), now), null, "older backends retain the original timer fallback");
});

test("UI-20 / UI-17 files keep their origin label and stay listed when no longer used; the author line names the snapshot version", () => {
  const session = projectLightweightSession(syntheticView({ kind: "waiting_user", reason: "not_started" }), noEvents, { displayOrder: 1 });
  assert.equal(session.documentCount, 1, "only files in use are counted");
  const [used, unused] = session.documents;
  assert.deepEqual([used.lwFile.originLabel, used.lwFile.status], ["User provided", "in_use"]);
  assert.equal(unused.lwFile.status, "unused");
  assert.match(unused.sourceResolutionNote!, /No longer used · original kept/);
  assert.equal(used.lwFile.href, `${LW}/tasks/${TASK}/files/content?path=uploads%2Ffile-1%2Fsource.pdf`);
  assert.match(session.lwProjection.authors.description, /^Task author snapshot v2 · saved \d{4}-\d{2}-\d{2} \d{2}:\d{2}\. Saving creates a new snapshot version/);
  assert.equal(lightweightPdfAction({ status: "failed", current: null, attempts: 1, job: null, latestError: "x" }), "retry");
  assert.equal(lightweightPdfAction({ status: "pending", current: null, attempts: 0, job: { reason: "delivery", state: "compiling" }, latestError: null }), null);
  assert.equal(lightweightPdfAction({ status: "failed", current: { attemptId: "a", pdfPath: "p" }, attempts: 2, job: null, latestError: "x" }), "regenerate");
  // The conversation helper is usable on its own.
  assert.equal(projectLightweightConversation(syntheticView({ kind: "flow_complete" }, { stageId: null }), null, { title: "T", body: "B" }).at(-1)!.content, "### T\n\nB");
});

test("M6 review, batch 4: the run record names the waits it counts; waits between stages with Auto off are not records and are not claimed", () => {
  // Five stages delivered one Continue at a time with Auto off (five waits between stages, none recorded), then a
  // technical pause: the recorded user waits are 0, and the label must not read as "every wait for you: 0".
  const delivered = STAGES.slice(0, 5).map(stage => ({ stageId: stage.id }));
  const events: LightweightEvents = { events: [{ at: "2026-09-25T08:30:00.000Z", kind: "technical_pause", class: "technical_condition", cause: "provider_unavailable",
    stageId: STAGES[5].id, detail: "HTTP 429 three times." }], activity: [], unreadableLines: 0, countsByClass: { technical_condition: 1 } };
  const session = projectLightweightSession(syntheticView({ kind: "technical_pause", cause: "provider_unavailable", detail: "HTTP 429 three times.", saved: [], exits: ["retry"] },
    { delivered }), events, { displayOrder: 1 });
  const pause = session.lwProjection.pause!;
  assert.deepEqual([session.lwProjection.counts.technicalPauses, session.lwProjection.counts.waitsForYou, session.lwProjection.counts.delivered], [1, 0, 5]);
  assert.equal(pause.runRecordLabel, "Run record · technical pauses 1 · user pauses, stops and boundary waits 0");
  assert.doesNotMatch(pause.runRecordLabel, /waits for you/, "the count is not labelled as every wait for the user (charter 7.1 also counts waits between stages)");
});

test("M6 review, batch 4 (UI-20): a lightweight file's statistics line is its recorded byte count, never placeholder page or character counts", () => {
  const session = projectLightweightSession(syntheticView({ kind: "waiting_user", reason: "not_started" }), noEvents, { displayOrder: 1 });
  const [pdf, text] = session.documents;
  assert.deepEqual([pdf.fileType, pdf.pageCount, pdf.charCount], ["pdf", 0, 0], "the projection's placeholders (required by SessionDocument) are still 0");
  assert.equal(lightweightDocumentStats(pdf), "10 bytes");
  assert.equal(lightweightDocumentStats(text), "4 bytes");
  for (const line of [lightweightDocumentStats(pdf), lightweightDocumentStats(text)]) assert.doesNotMatch(line!, /pages|chars/);
  const draft = projectV4Draft({ id: "v4-00000000-0000-4000-8000-0000000000dd", revision: 1, createdAt: 0, updatedAt: 0, title: "Draft", authors: [], archived: false,
    sourceFiles: [{ id: "f", fileName: "a.tex", mediaType: "text/x-tex", rawBytes: 7, rawSha256: "e".repeat(64) }], messages: [] },
  { busy: false, autoResearchEnabled: false, externalDataAcquisitionEnabled: true, selectedModelId: null, error: null, automatic: null });
  assert.equal(lightweightDocumentStats(draft.documents[0]), null, "other documents keep the original statistics line");
});
