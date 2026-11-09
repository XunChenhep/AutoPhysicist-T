import assert from "node:assert/strict";
import test from "node:test";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import { V4_POLICY } from "../src/v4/contract.js";
import type { V4Artifact, V4Attempt, V4Session, V4StageState } from "../src/v4/types.js";
import type { ResearchSession, SessionMessage } from "../../src/types.js";
import { attachV4Conversation, isV4DiagnosticMessage, projectV4AssistantMessages, type V4WorkspaceConversation } from "../../src/v4Conversation.js";
import { attachV4WorkspaceRuntime, projectV4Session, type V4WorkspaceRuntime } from "../../src/v4OriginalProjection.js";
import { createV4WorkspaceProjects, type V4WorkspaceEnvelope } from "../../src/v4WorkspaceProjects.js";

const id = "v4-00000000-0000-4000-8000-000000000291";
const stageId = "source_resolution_digest";
const fingerprint = "b".repeat(64);
const artifactKind = WORKFLOW_DEFINITION.forwardWorkflow.stages.find(stage => stage.id === stageId)!.requiredArtifactKinds[0];
const startedAt = 1_800_000_000_000;
const recordedAt = startedAt + 5_000;
const artifact = (content: Record<string, unknown> = { summary: "Stored accepted summary." }): V4Artifact => ({
  id: `${stageId}:${artifactKind}`, stageId, kind: artifactKind, author: "externally_supplied", sha256: "a".repeat(64), content,
});
function result(content: Record<string, unknown>, decision: Record<string, unknown> = {}) {
  return { schemaVersion: "autophysicist-v4-stage-result-v1", stageId, disposition: "advance", inputFingerprint: fingerprint,
    artifacts: [{ kind: artifactKind, content }], decision: { summary: "Authored decision.", evidenceIds: [], readArtifactIds: [],
      blockingIssues: [], unresolvedIssues: [], reviewStatus: "complete", remainingClaims: "unassessed", remainingContribution: "unassessed", ...decision } };
}
function attempt(response: string | null, overrides: Partial<V4Attempt> = {}): V4Attempt {
  return { id: "attempt-offline-conversation", commandKey: "offline-command", stageId, kind: "author", modelId: "offline-model",
    ownerId: "offline-owner", ownerPid: 1, status: "accepted", inputFingerprint: fingerprint,
    subject: { kind: "source_scope", artifactId: "seed:source" }, startedAt, deadlineAt: startedAt + 60_000,
    response, responseSha256: "c".repeat(64), error: null,
    manualSubmission: { requestIdSha256: "d".repeat(64), payloadSha256: "e".repeat(64), recordedAt,
      usage: { status: "unknown", inputTokens: null, outputTokens: null, cost: null } }, ...overrides };
}
function session(attempts: V4Attempt[] = [], artifacts: V4Artifact[] = [artifact()]): V4Session {
  const stages = Object.fromEntries(WORKFLOW_DEFINITION.navigatorStages.map(stage => [stage.id, {
    status: stage.id === stageId ? "accepted" : "not_started", startedAt: null, requests: 0,
    acceptedArtifactIds: artifacts.filter(item => item.stageId === stage.id).map(item => item.id), reason: null,
    calls: { author: 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0 },
  } satisfies V4StageState]));
  return { schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id,
    revision: 7, definitionSha256: "a".repeat(64), workflowVersion: "test", artifactProtocolVersion: V4_POLICY.artifactProtocolVersion,
    budgetVersion: "test", stageProtocolId: "manual-research-v1", stageProtocolSha256: "a".repeat(64),
    createdAt: startedAt, lastObservedAt: recordedAt, deadlineAt: startedAt + 86400000, status: "ready", stageId, stages,
    limits: structuredClone(V4_POLICY.limits), totalRequests: attempts.length,
    usage: { status: "manual_external_usage_unknown", inputTokens: null, outputTokens: null, cost: null },
    artifacts, attempts, activeAttemptId: null, activeCommandKey: null, commands: [], nextCallKind: "author", nextEligibleAt: 0,
    repairIssues: [], terminal: null };
}
const joined = (messages: SessionMessage[]) => messages.map(message => message.content).join("\n");

test("intake chat uses plain operational guidance while historical user and scientific version text stays exact", () => {
  const scientificText = "Compare model v4.1 with v3. The v4 controller is named in this historical scientific quotation.";
  const saved = session([attempt(JSON.stringify(result({ summary: scientificText })))], [artifact({ summary: scientificText })]);
  saved.stages.reference_intake.status = "accepted";
  const before = JSON.stringify(saved);
  const projected = projectV4Session(saved), intake = projected.messages.find(message => message.toolName === "v4_source_receipt")!;
  assert.match(intake.content, /Reference Intake Completed.*\n.*accepted for processing.*intake only.*not scientific validity or formula accuracy/);
  assert.doesNotMatch(intake.content, /controller|\bv\d+(?:\.\d+)*\b/i);
  const userText = "Keep the v4.1.13 comparison and the words The v4 controller unchanged.";
  const conversation = { sessionId: id, projectRevision: 2, messages: [{ id: "operator-original", content: userText, createdAt: startedAt }] };
  const conversationBefore = JSON.stringify(conversation), view = attachV4Conversation(projected, conversation);
  assert(view.messages.some(message => message.role === "user" && message.content === userText));
  assert(view.messages.some(message => message.toolName === "v4_scientific_summary" && message.content.includes(scientificText)));
  assert.equal(JSON.stringify(saved), before); assert.equal(JSON.stringify(conversation), conversationBefore);
});

test("conversation excerpts preserve complete authored summaries, decisions, limitations and long LaTeX without copying raw audit JSON", () => {
  const math = String.raw`\[M=\begin{pmatrix}\frac{a_{11}}{\sqrt{1+x^2}} & \alpha\\ \beta & e^{-\lambda t}\end{pmatrix}\]`;
  const summary = `  ${"Detailed original scientific prose. ".repeat(35)}\n${math}\nUnicode 科学 remains exact.  `;
  const conciseSummary = "A bounded source interpretation; not a journal-readiness verdict.";
  const decision = { summary: "Only the stated source-supported claims remain.", blockingIssues: ["Calibration is not established."],
    unresolvedIssues: [String.raw`The regime $g\to0$ remains untested.`] };
  const saved = session([attempt(JSON.stringify(result({ conciseSummary, summary, privateAudit: "HIDDEN_FULL_RAW_AUDIT" }, decision)))]);
  const before = JSON.stringify(saved), messages = projectV4AssistantMessages(saved), visible = joined(messages);
  assert.equal(messages.length, 1); assert.equal(messages[0].role, "assistant");
  assert.equal(messages[0].toolName, "v4_scientific_summary"); assert.equal(messages[0].modelId, "offline-model");
  assert.equal(messages[0].createdAt, new Date(recordedAt).toISOString());
  for (const exact of [conciseSummary, summary, math, decision.summary, ...decision.blockingIssues, ...decision.unresolvedIssues]) assert.ok(visible.includes(exact));
  assert.match(visible, /### Blocking issues/); assert.match(visible, /### Limitations and open questions/);
  assert.doesNotMatch(visible, /HIDDEN_FULL_RAW_AUDIT|Input fingerprint:|Attempt:|"schemaVersion"/);
  assert.equal(JSON.stringify(saved), before, "source responses, metadata, scientific artifacts and budgets remain untouched");
});

test("accepted response prose stays with its exact historical attempt rather than the current artifact fallback", () => {
  const saved = session([
    attempt(JSON.stringify(result({ summary: "First accepted authored account." })), { id: "attempt-first" }),
    attempt(JSON.stringify(result({ summary: "Second accepted authored account." })), { id: "attempt-second", kind: "scientific_repair" }),
  ], [artifact({ summary: "CURRENT_ARTIFACT_MUST_NOT_REPLACE_HISTORY" })]);
  const before = JSON.stringify(saved), messages = projectV4AssistantMessages(saved);
  assert.deepEqual(messages.map(message => message.id), ["attempt-first:conversation", "attempt-second:conversation"]);
  assert.match(messages[0].content, /First accepted authored account/); assert.doesNotMatch(messages[0].content, /Second accepted/);
  assert.match(messages[1].content, /Second accepted authored account/); assert.doesNotMatch(joined(messages), /CURRENT_ARTIFACT/);
  assert.equal(JSON.stringify(saved), before);
});

test("rejected, pending and tool-requested attempts never become ordinary scientific replies", () => {
  for (const status of ["rejected", "dispatching", "waiting_manual", "response_recorded", "outcome_unknown", "tool_requested"] as const) {
    const saved = session([attempt(JSON.stringify(result({ summary: "NOT_ACCEPTED_PROSE" })), { status })]);
    const before = JSON.stringify(saved);
    assert.deepEqual(projectV4AssistantMessages(saved), []);
    assert.equal(JSON.stringify(saved), before);
  }
});

test("wrong-stage, wrong-fingerprint, wrong-schema and malformed raw replies are not interpreted as accepted prose", () => {
  const good = result({ summary: "WRONG_BINDING_PROSE" }, { summary: "WRONG_BINDING_DECISION" });
  for (const raw of ["{unparseable", "null", "[]", "```json\n{}\n```", JSON.stringify({ ...good, stageId: "manuscript" }),
    JSON.stringify({ ...good, inputFingerprint: "wrong" }), JSON.stringify({ ...good, schemaVersion: "unrecognized" }),
    JSON.stringify({ tool: "literature_search", queries: [], summary: "WRONG_BINDING_PROSE" })]) {
    const saved = session([attempt(raw)], []), before = JSON.stringify(saved);
    assert.deepEqual(projectV4AssistantMessages(saved), []);
    assert.equal(JSON.stringify(saved), before);
  }
});

test("a single accepted attempt may fall back to its exact accepted artifact without repairing its malformed raw reply", () => {
  const summary = String.raw`Stored formula $\rho=\frac{m}{V}$ remains verbatim.`;
  const saved = session([attempt("malformed historical raw response")], [artifact({ conciseSummary: summary })]);
  const before = JSON.stringify(saved), messages = projectV4AssistantMessages(saved);
  assert.equal(messages.length, 1); assert.ok(messages[0].content.includes(summary));
  assert.doesNotMatch(messages[0].content, /malformed historical raw response/);
  assert.equal(JSON.stringify(saved), before);
});

test("artifact fallback rejects wrong identity, wrong kind, foreign stage, unaccepted membership and user seed", () => {
  for (const invalid of [{ id: "foreign-artifact" }, { kind: "unrelated_kind" }, { stageId: "manuscript" }, { author: "user_seed" }] as const) {
    const saved = session([attempt(null)], [{ ...artifact({ summary: "UNBOUND_ARTIFACT_PROSE" }), ...invalid }]);
    assert.doesNotMatch(joined(projectV4AssistantMessages(saved)), /UNBOUND_ARTIFACT_PROSE/, JSON.stringify(invalid));
  }
  const saved = session([attempt(null)], [artifact({ summary: "UNACCEPTED_MEMBERSHIP_PROSE" })]);
  saved.stages[stageId].acceptedArtifactIds = [];
  assert.doesNotMatch(joined(projectV4AssistantMessages(saved)), /UNACCEPTED_MEMBERSHIP_PROSE/);
});

test("multiple accepted attempts never reuse one current artifact as a historical fallback", () => {
  const saved = session([attempt(null, { id: "historical-1" }), attempt("invalid", { id: "historical-2" })], [artifact({ summary: "AMBIGUOUS_FALLBACK_PROSE" })]);
  const before = JSON.stringify(saved);
  assert.doesNotMatch(joined(projectV4AssistantMessages(saved)), /AMBIGUOUS_FALLBACK_PROSE/);
  assert.equal(JSON.stringify(saved), before);
});

test("unknown completion time stays unknown and repeated identical prose is not duplicated", () => {
  const summary = String.raw`One exact conclusion with $\alpha$.`;
  const saved = session([attempt(JSON.stringify(result({ conciseSummary: summary, summary }, { summary })), { manualSubmission: undefined })]);
  const message = projectV4AssistantMessages(saved)[0];
  assert.equal(message.createdAt, "", "do not invent completion time from request start or wall clock");
  assert.equal(message.content.split(summary).length - 1, 1);
});

function conversation(projectRevision = 3, messages = [{ id: "user-first", content: "  arXiv:2512.01836\r\n原文 $\\alpha$  ", createdAt: startedAt + 1_000 }]): V4WorkspaceConversation {
  return { sessionId: id, projectRevision, messages };
}
function projected(): ResearchSession {
  return projectV4Session(session([attempt(JSON.stringify(result({ summary: "A scientific summary." })))]));
}

test("attaching conversation preserves exact user text, recorded timestamps and order without writing into the scientific projection", () => {
  const saved = projected();
  saved.messages.push({ id: "v4-user:stale", role: "user", content: "Old projected copy", createdAt: new Date(startedAt).toISOString() });
  const input = conversation(5, [
    { id: "first", content: "  Original\r\n$\\beta$ 用户内容  ", createdAt: startedAt + 1_000 },
    { id: "second", content: "continue\n", createdAt: startedAt + 7_000 },
  ]);
  const before = JSON.stringify(saved), inputBefore = JSON.stringify(input), next = attachV4Conversation(saved, input);
  assert.notEqual(next, saved);
  assert.deepEqual(next.messages.filter(message => message.role === "user"), input.messages.map(message => ({
    id: `v4-user:${message.id}`, role: "user", createdAt: new Date(message.createdAt).toISOString(), content: message.content,
  })));
  const chronological = next.messages.filter(message => message.role === "user" || message.toolName === "v4_scientific_summary")
    .sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime());
  assert.deepEqual(chronological.map(message => message.role), ["user", "assistant", "user"], "the existing App chronological rendering retains the intended conversation order");
  assert.equal(next.messageCount, next.messages.filter(message => !isV4DiagnosticMessage(message)).length);
  assert.equal(JSON.stringify(saved), before); assert.equal(JSON.stringify(input), inputBefore);
  assert.deepEqual(attachV4Conversation(next, input), next, "repeated refresh does not duplicate user messages");
});

test("null conversation retains the original projection and malformed or different-session conversation fails closed", () => {
  const saved = projected(), before = JSON.stringify(saved);
  assert.equal(attachV4Conversation(saved, null), saved); assert.equal(attachV4Conversation(saved, undefined), saved);
  const good = conversation();
  const invalid = [[], { ...good, sessionId: "v4-other" }, { ...good, projectRevision: -1 }, { ...good, projectRevision: 1.5 },
    { ...good, messages: null }, { ...good, messages: [good.messages[0], good.messages[0]] },
    ...[{ id: "" }, { content: 4 }, { createdAt: -1 }, { createdAt: 1.5 }, { createdAt: Infinity }, { createdAt: 8_640_000_000_000_001 }]
      .map(fields => ({ ...good, messages: [{ ...good.messages[0], ...fields }] }))];
  for (const value of invalid) assert.throws(() => attachV4Conversation(saved, value as V4WorkspaceConversation), /different project identity or invalid/);
  assert.equal(JSON.stringify(saved), before);
});

test("diagnostic filtering targets v4 audit messages while retaining ordinary assistant prose and user messages", () => {
  const base: SessionMessage = { id: "message", role: "tool", content: "retained raw", createdAt: "" };
  for (const toolName of ["v4_attempt_receipt", "v4_raw_response", "v4_checkpoint_projection", "v4_source_receipt"]) assert.equal(isV4DiagnosticMessage({ ...base, toolName }), true);
  assert.equal(isV4DiagnosticMessage({ ...base, role: "assistant", toolName: "v4_source_receipt" }), false);
  assert.equal(isV4DiagnosticMessage({ ...base, role: "assistant", toolName: "v4_scientific_summary" }), false);
  assert.equal(isV4DiagnosticMessage({ ...base, role: "user", toolName: undefined }), false);
});

const runtime = (): V4WorkspaceRuntime => ({ busy: false, autoResearchEnabled: false, externalDataAcquisitionEnabled: false,
  selectedModelId: "offline-model", error: null, automatic: null });
function followupSession(reading = false): V4Session {
  const saved = session(); saved.stageId = "literature_survey"; saved.stages.literature_survey.status = "active";
  saved.nextCallKind = "artifact_access";
  saved.artifacts.push({ id: "tool:receipt", stageId: "literature_survey", kind: "external_evidence", author: "local_mechanical",
    sha256: "a".repeat(64), content: { admission: "engine_observed", record: { category: "literature_search" } } });
  saved.attempts = [attempt('{"search":["exact query"]}', { stageId: saved.stageId, status: reading ? "reading_recorded" : "tool_requested",
    workspaceToolCompletion: reading ? undefined : { outcome: "completed", receiptArtifactIds: ["tool:receipt"], completedAt: recordedAt, payloadSha256: "a".repeat(64) } })];
  return saved;
}
test("manual completed retrieval shows an exact same-stage Continue hint without repeating search or claiming acceptance", () => {
  const saved = followupSession(), before = JSON.stringify(saved), runtimeValue = runtime(), runtimeBefore = JSON.stringify(runtimeValue);
  const projected = projectV4Session(saved);
  assert.equal(projected.messages.filter(message => message.toolName === "v4_followup_guidance").length, 0, "runtime Auto setting is required for display");
  const view = attachV4WorkspaceRuntime(projected, runtimeValue);
  const hints = view.messages.filter(message => message.toolName === "v4_followup_guidance");
  assert.equal(hints.length, 1); assert.equal(hints[0].role, "assistant");
  assert.equal(hints[0].createdAt, new Date(recordedAt).toISOString());
  assert.match(hints[0].content, /Retrieval has finished.*Auto Research is off.*`1` or `Continue`.*read the results.*not a repeated search.*not been accepted/);
  assert.doesNotMatch(hints[0].content, /\bv\d+(?:\.\d+)*\b|controller|Input fingerprint|Attempt:/i);
  assert.equal(view.messageCount, view.messages.filter(message => !isV4DiagnosticMessage(message)).length);
  assert.deepEqual(attachV4WorkspaceRuntime(view, runtimeValue), view, "refresh does not duplicate the guidance");
  assert.equal(JSON.stringify(saved), before); assert.equal(JSON.stringify(runtimeValue), runtimeBefore);
});
test("tool failures and reading substeps have truthful nonterminal guidance, without inventing acquisition or completed reading", () => {
  const saved = followupSession(); saved.attempts[0].workspaceToolCompletion!.outcome = "failed";
  let hint = attachV4WorkspaceRuntime(projectV4Session(saved), runtime()).messages.find(message => message.toolName === "v4_followup_guidance")!;
  assert.match(hint.content, /attempt has finished with recorded limitations.*does not mean usable sources were acquired/);
  const reading = followupSession(true); reading.stageId = "novelty_context_check";
  reading.stages[reading.stageId].status = "active"; reading.attempts[0].stageId = reading.stageId;
  hint = attachV4WorkspaceRuntime(projectV4Session(reading), runtime()).messages.find(message => message.toolName === "v4_followup_guidance")!;
  assert.match(hint.content, /reading substep has been recorded.*continue reading and assessing.*further reading may still be needed.*not been accepted/);
  assert.doesNotMatch(hint.content, /Retrieval has finished|all.*read|passed|Completed/);
});
test("no Continue hint during Auto, active work, errors, pending receipts, accepted stages or later attempts", () => {
  const shown = attachV4WorkspaceRuntime(projectV4Session(followupSession()), runtime());
  for (const fields of [{ autoResearchEnabled: true }, { busy: true }, { error: "Recorded transport failure" }]) {
    const view = attachV4WorkspaceRuntime(shown, { ...runtime(), ...fields });
    assert.equal(view.messages.some(message => message.toolName === "v4_followup_guidance"), false, JSON.stringify(fields));
  }
  const variants: Array<(saved: V4Session) => void> = [
    saved => { saved.status = "paused"; },
    saved => { saved.activeAttemptId = "prepared"; },
    saved => { saved.activeCommandKey = "command-in-progress"; },
    saved => { saved.forwardOperatorPaused = true; },
    saved => { saved.pendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", attemptId: saved.attempts[0].id,
      responseSha256: "a".repeat(64), stageId: saved.stageId, inputFingerprint: fingerprint, policyArtifactId: "policy", policySha256: "b".repeat(64),
      tool: "literature_search", queries: [{ id: "Q1", provider: "inspire", query: "uncompleted query" }] }; },
    saved => { saved.nextCallKind = "format_repair"; },
    saved => { saved.stages.literature_survey.status = "accepted"; },
    saved => { saved.attempts[0].workspaceToolCompletion = undefined; },
    saved => { saved.attempts[0].workspaceToolCompletion!.outcome = "cancelled"; },
    saved => { saved.attempts[0].workspaceToolCompletion!.receiptArtifactIds = ["not-admitted"]; },
    saved => { saved.artifacts.at(-1)!.content.admission = "operator_supplied"; },
    saved => { saved.attempts.push(attempt(null, { id: "later-rejection", stageId: "literature_survey", status: "rejected" })); },
  ];
  for (const change of variants) {
    const saved = followupSession(); change(saved); const before = JSON.stringify(saved);
    assert.equal(attachV4WorkspaceRuntime(projectV4Session(saved), runtime()).messages.some(message => message.toolName === "v4_followup_guidance"), false);
    assert.equal(JSON.stringify(saved), before);
  }
});
function rejectedLimitedFinalSession(formatRepairsUsed = 0): V4Session {
  const saved = session(); saved.stageId = "final_report"; saved.stages.final_report.status = "active";
  saved.stages.final_report.calls.format_repair = formatRepairsUsed; saved.nextCallKind = "format_repair";
  saved.forwardCompletion = { outcome: "technical_stop", issues: [{ stageId: "data_need_check", kind: "technical_stop", reason: "Complete request needs 1250301 UTF-8 input bytes.", decisionAttemptId: null }] };
  saved.attempts = [attempt(null, { id: "limited-final-rejected", stageId: "final_report", status: "rejected",
    error: "Invalid limited final-report envelope or input binding: unexpected top-level keys [forwardRuntimePolicy]; REQUEST_BINDING values are not response fields." })];
  saved.totalRequests = 1;
  return saved;
}
test("a rejected limited Final Report answer under manual driving shows what the next Continue does, without dispatching", () => {
  const saved = rejectedLimitedFinalSession(), before = JSON.stringify(saved);
  const hints = attachV4WorkspaceRuntime(projectV4Session(saved), runtime()).messages.filter(message => message.toolName === "v4_followup_guidance");
  assert.equal(hints.length, 1); assert.equal(hints[0].id, "limited-final-rejected:followup-guidance"); assert.equal(hints[0].role, "assistant");
  assert.match(hints[0].content, /Final Report .*Next step/);
  assert.match(hints[0].content, /was not accepted: Invalid limited final-report envelope or input binding: unexpected top-level keys \[forwardRuntimePolicy\]/);
  assert.match(hints[0].content, /Auto Research is off.*single remaining format-repair request \(1 left\).*rejected too.*delivers the factual local report and closes the task/);
  assert.equal(JSON.stringify(saved), before);
  const exhausted = attachV4WorkspaceRuntime(projectV4Session(rejectedLimitedFinalSession(1)), runtime()).messages.find(message => message.toolName === "v4_followup_guidance")!;
  assert.match(exhausted.content, /No format-repair request remains; the next Continue delivers the factual local report and closes the task/);
  assert.doesNotMatch(exhausted.content, /1 left/);
  for (const fields of [{ autoResearchEnabled: true }, { busy: true }, { error: "Recorded transport failure" }])
    assert.equal(attachV4WorkspaceRuntime(projectV4Session(rejectedLimitedFinalSession()), { ...runtime(), ...fields }).messages.some(message => message.toolName === "v4_followup_guidance"), false, JSON.stringify(fields));
  const variants: Array<(saved: V4Session) => void> = [
    saved => { saved.attempts[0].status = "accepted"; },
    saved => { saved.nextCallKind = "author"; },
    saved => { delete saved.forwardCompletion; },
    saved => { saved.forwardOperatorPaused = true; },
    saved => { saved.status = "paused"; },
  ];
  for (const change of variants) {
    const changed = rejectedLimitedFinalSession(); change(changed);
    assert.equal(attachV4WorkspaceRuntime(projectV4Session(changed), runtime()).messages.some(message => message.toolName === "v4_followup_guidance"), false);
  }
});
const envelope = (value?: V4WorkspaceConversation | null): V4WorkspaceEnvelope => ({ draft: null, session: session(), runtime: runtime(), conversation: value });
const userTexts = (value: ResearchSession) => value.messages.filter(message => message.role === "user").map(message => message.content);

test("same science revision can acquire new durable conversation, and later stale or missing conversation polls cannot drop it", async () => {
  const first = conversation(), second = conversation(4, [...first.messages, { id: "new-intent", content: "A second exact user intent.", createdAt: recordedAt + 1_000 }]);
  const replies = [envelope(first), envelope(second), envelope(first), envelope(undefined)];
  const before = JSON.stringify(replies), calls: Array<{ url: string; method: string }> = [];
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async value => projectV4Session(value),
    read: async <T>(url: string, init: RequestInit = {}) => { calls.push({ url, method: init.method ?? "GET" }); return structuredClone(replies[calls.length - 1]) as T; } });
  assert.deepEqual(userTexts(await client.get(id)), first.messages.map(message => message.content));
  for (let index = 0; index < 3; index++) {
    assert.deepEqual(userTexts(await client.get(id)), second.messages.map(message => message.content));
    assert.equal(client.peek(id)?.session?.revision, 7); assert.equal(client.peek(id)?.conversation?.projectRevision, 4);
  }
  assert.equal(JSON.stringify(replies), before);
  assert.ok(calls.every(call => call.method === "GET"));
});

test("an older in-flight poll cannot undo newer conversation for the same science revision", async () => {
  const first = conversation(), second = conversation(4, [...first.messages, { id: "latest", content: "Latest user content", createdAt: recordedAt + 1_000 }]);
  let resolveOld!: (value: V4WorkspaceEnvelope) => void;
  const pending = new Promise<V4WorkspaceEnvelope>(resolve => { resolveOld = resolve; }); let reads = 0;
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async value => projectV4Session(value),
    read: async <T>() => (++reads === 1 ? pending : Promise.resolve(envelope(second))) as Promise<T> });
  const older = client.get(id);
  assert.deepEqual(userTexts(await client.get(id)), second.messages.map(message => message.content));
  resolveOld(envelope(first));
  assert.deepEqual(userTexts(await older), second.messages.map(message => message.content));
  assert.equal(client.peek(id)?.conversation?.projectRevision, 4); assert.equal(reads, 2);
});

test("invalid conversation cannot replace a previously retained workspace envelope", async () => {
  let reads = 0;
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async value => projectV4Session(value),
    read: async <T>() => envelope(++reads === 1 ? conversation() : { ...conversation(99), sessionId: "v4-different" }) as T });
  await client.get(id);
  const before = JSON.stringify(client.peek(id));
  await assert.rejects(client.get(id), /different project identity or invalid/);
  assert.equal(JSON.stringify(client.peek(id)), before);
});
