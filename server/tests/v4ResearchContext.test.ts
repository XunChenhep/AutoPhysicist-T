/** Context mechanics only. Synthetic retrieval-shaped records never enter a real session or execution path. */
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { researchContextReadingHistory, selectResearchContext } from "../src/v4/researchContext.js";
import { retrieveLiveLiterature, assertTrustedLiveLiteratureResult } from "../src/v4/liveLiterature.js";
import { admittedLiveLiteratureReceipts } from "../src/v4/liveLiteratureEvidence.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { EVIDENCE_INTEGRITY_BINDING } from "../src/v4/evidenceIntegrityPolicy.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { encodeResearchPromptSections, readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import type { V4Artifact, V4Attempt, V4ProviderRequest } from "../src/v4/types.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}` : JSON.stringify(value) ?? "null";
function artifact(id: string, kind: string, content: Record<string, unknown> = {}, stageId = kind, author: V4Artifact["author"] = "externally_supplied"): V4Artifact {
  return { id, kind, stageId, content, sha256: sha(canonical(content)), author };
}
function request(artifacts: V4Artifact[]): V4ProviderRequest {
  return { sessionId: "synthetic-context-only", stageProtocolId: "manual-research-v1", stageId: "program_execution", attemptId: "unreserved-test", kind: "author", modelId: "synthetic-test",
    manualProvider: { modelId: "synthetic-test", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 },
    subject: { kind: "research_target", artifactId: "research_target_contract:research_contract_bundle" }, inputFingerprint: "a".repeat(64),
    artifacts, requiredArtifactKinds: ["program_execution"], repairIssues: [], signal: new AbortController().signal };
}
function base() {
  return [artifact("research_target_contract:research_contract_bundle", "research_contract_bundle"),
    artifact("programming_plan:programming_plan", "programming_plan"), artifact("program_data_preparation:program_data_preparation", "program_data_preparation")];
}
function previousReads(artifacts: V4Artifact[], ids = artifacts.map(item => item.id)) {
  const output = artifact("literature_survey:literature_survey", "literature_survey", { summary: "Synthetic prior comparison; no scientific support inferred." });
  if (!artifacts.some(item => item.id === output.id)) artifacts.push(output);
  const subject = { kind: "source_scope", artifactId: "seed" } as const, inputFingerprint = "a".repeat(64);
  const prompt = `REQUEST_BINDING ${JSON.stringify({ stageId: "literature_survey", subject, inputFingerprint })}\nREAD_MANIFEST ${JSON.stringify(ids.map(id => ({ id, sha256: artifacts.find(item => item.id === id)!.sha256, representation: "complete_json" })))}`;
  const response = JSON.stringify({ stageId: "literature_survey", artifacts: [{ kind: output.kind, content: output.content }], decision: { readArtifactIds: ids } });
  const attempt = { id: "previous-exact-read", stageId: "literature_survey", subject, inputFingerprint, status: "accepted", response, responseSha256: sha(response), preparedInput: {
    protocolId: "manual-research-v1", protocolSha256: manualResearchProtocol.definitionSha256, prompt, promptSha256: sha(prompt), readArtifactIds: ids,
  } } as V4Attempt;
  const session = { attempts: [attempt], artifacts };
  return { session, attempt, history: researchContextReadingHistory(session) };
}
async function metadataFixture() {
  const sourceScopeSha256 = sha("synthetic bounded metadata fixture"), artifacts = base();
  artifacts.unshift(artifact("seed", "source_seed", { sourceScopeSha256 }, "reference_intake", "user_seed"));
  const result = structuredClone(await retrieveLiveLiterature({ sourceScopeSha256, queries: [{ id: "Q1", provider: "inspire", query: "synthetic archive unit fixture", maxResults: 1 }] },
    { transport: { mode: "injected_test", send: async () => new Response(JSON.stringify({ hits: { total: 1, hits: [{ id: "1", metadata: { titles: [{ title: "Synthetic comparator" }], abstracts: [{ value: "Complete synthetic metadata, never a scientific conclusion." }] } }] } }), { status: 200 }) } }));
  // Unit-test adversarial validator shape only; never admitted by the trusted runtime and never a real retrieval claim.
  result.receipt.http.transportMode = "live"; result.receipt.http.liveRetrievalPerformed = true;
  result.evidenceRecords.forEach(record => { record.acquisition = "program_observed"; record.liveRetrievalByApplication = true; });
  assert.throws(() => assertTrustedLiveLiteratureResult(result), /fresh unmodified/);
  const external = (id: string, record: Record<string, unknown>) => artifact(id, "external_evidence", { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", sourceInputFingerprint: "a".repeat(64), record }, "literature_survey", "local_mechanical");
  const root = external("external:root", { schemaVersion: "v4-workspace-retrieval-evidence-v1", category: "supporting_document", accessLevel: "supporting_material", receipt: result.receipt });
  artifacts.push(root, ...result.evidenceRecords.map((record, i) => external(`external:child-${i}`, record)));
  assert.deepEqual(admittedLiveLiteratureReceipts(artifacts).map(item => item.id), [root.id]);
  return { artifacts, root };
}

test("new Programming Plan sourceBindings retain exact complete references without promoting unrelated artifactId metadata", async () => {
  const { artifacts } = await metadataFixture(), { history } = previousReads(artifacts);
  const target = artifacts.find(a => a.id === "external:child-0")!;
  const plan = artifacts.find(a => a.kind === "programming_plan")!;
  plan.content = { algorithms: [{ calculationId: "CALC-1", sourceBindings: [{ artifactId: target.id, sha256: target.sha256, locator: "/record" }],
    provenance: { artifactId: "external:root" } }] };
  plan.sha256 = sha(canonical(plan.content));
  const original = structuredClone(artifacts);
  const legacy = selectResearchContext({ ...request(artifacts), contextReadingHistory: history });
  assert(legacy.archived.has(target.id), "Historical requests do not adopt the new reference semantics.");
  const current = selectResearchContext({ ...request(artifacts), contextReadingHistory: history, evidenceIntegrityPolicy: EVIDENCE_INTEGRITY_BINDING });
  assert(current.artifacts.some(a => a.id === target.id)); assert(!current.archived.has(target.id));
  assert(current.archived.has("external:root"), "Unrelated artifactId provenance does not become a scientific citation.");
  assert.deepEqual(artifacts, original);
  (plan.content.algorithms as Array<{ sourceBindings: Array<{ artifactId: string }> }>)[0].sourceBindings[0].artifactId = "reading:other-task";
  assert.throws(() => selectResearchContext({ ...request(artifacts), contextReadingHistory: history, evidenceIntegrityPolicy: EVIDENCE_INTEGRITY_BINDING }), /missing referenced artifact reading:other-task/);
});

test("historical reading coverage needs exact accepted output, response, prompt and read identity", () => {
  const artifacts = base(), original = previousReads(artifacts);
  assert.equal(original.history.length, 1);
  for (const change of [
    (item: typeof original) => { item.attempt.response += " "; },
    (item: typeof original) => { item.attempt.preparedInput!.prompt += " "; },
    (item: typeof original) => { item.attempt.status = "rejected"; },
    (item: typeof original) => { item.session.artifacts[0].content.changed = true; },
    (item: typeof original) => { item.session.artifacts.at(-1)!.content.summary = "Replaced authority."; },
    (item: typeof original) => { item.attempt.preparedInput!.readArtifactIds = []; },
    (item: typeof original) => { item.attempt.inputFingerprint = "b".repeat(64); },
    (item: typeof original) => { item.attempt.subject = { kind: "source_scope", artifactId: "different" }; },
    (item: typeof original) => { item.attempt.preparedInput!.prompt = item.attempt.preparedInput!.prompt.replaceAll('"complete_json"', '"identity_only"'); item.attempt.preparedInput!.promptSha256 = sha(item.attempt.preparedInput!.prompt); },
  ]) {
    const copy = structuredClone(original); change(copy);
    assert.deepEqual(researchContextReadingHistory(copy.session), [], "Corrupt evidence cannot authorize metadata omission.");
  }
});

test("joint prompt manifests retain exact accepted historical reading without granting omitted reads", () => {
  const original = previousReads(base()), prepared = original.attempt.preparedInput!;
  const manifest = readResearchPromptSection(prepared.prompt, "READ_MANIFEST");
  const binding = prepared.prompt.split("\n").find(line => line.startsWith("REQUEST_BINDING "))!;
  prepared.prompt = `${binding}\n${encodeResearchPromptSections({ READ_MANIFEST: manifest, OMITTED_IDENTITIES_NOT_READ: [{ id: "not-read" }] })}`;
  prepared.promptSha256 = sha(prepared.prompt);
  const after = researchContextReadingHistory(original.session);
  assert.equal(after.length, 1);
  assert.deepEqual(after[0].readArtifacts, original.history[0].readArtifacts);
  assert(!after[0].readArtifacts.some(item => item.id === "not-read"));
  prepared.prompt += "\nREAD_MANIFEST []"; prepared.promptSha256 = sha(prepared.prompt);
  assert.deepEqual(researchContextReadingHistory(original.session), []);
});

test("only successful already-read metadata with no scientific citation is archived; original JSON remains unchanged", async () => {
  const { artifacts } = await metadataFixture(), { history } = previousReads(artifacts), before = structuredClone(artifacts);
  const full = selectResearchContext(request(artifacts));
  assert(full.artifacts.some(item => item.id === "external:root"));
  const selection = selectResearchContext({ ...request(artifacts), contextReadingHistory: history });
  assert.equal(selection.archived.size, 3);
  assert(!selection.artifacts.some(item => item.id === "external:root"));
  assert.deepEqual(artifacts, before);
});

test("prompt explicitly labels archived metadata as unread with exact history and immutable access path", async () => {
  const { artifacts } = await metadataFixture(), { history } = previousReads(artifacts);
  artifacts.push(artifact("data_intake_validation:data_intake_validation", "data_intake_validation"), artifact("calculation_need_check:calculation_need_check", "calculation_need_check"));
  const current = { ...request(artifacts), stageId: "program_data_preparation", requiredArtifactKinds: ["program_data_preparation"], contextReadingHistory: history };
  const prepared = manualResearchProtocol.prepare(current);
  assert(!prepared.readArtifactIds.includes("external:root"));
  const omitted = readResearchPromptSection(prepared.prompt, "OMITTED_IDENTITIES_NOT_READ") as Array<{ id: string; reason: string; priorRead: { attemptId: string }; immutableArtifactPath: string }>;
  const root = omitted.find(item => item.id === "external:root")!;
  assert.match(root.reason, /not_read_in_this_request/);
  assert.equal(root.priorRead.attemptId, history[0].attemptId);
  assert.equal(root.immutableArtifactPath, "/api/v4/sessions/synthetic-context-only/artifacts/external%3Aroot");
  assert.match(prepared.prompt, /no separate per-run user approval is required/);
  assert.match(prepared.prompt, /30 minutes, extendable only by an explicit user action without renewing call counts/);
  assert.match(prepared.prompt, /supersedes historical separate-approval/);
  assert.match(prepared.prompt, /never authorizes changing scientific formulas/);
  assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
});

test("inactive historical citations do not keep successful already-read metadata in every later request", async () => {
  const { artifacts } = await metadataFixture(), { history } = previousReads(artifacts);
  artifacts.push(artifact("historical:survey", "older_scientific_authority", { evidenceIds: ["external:child-1"], summary: "Prior metadata screening only." }));
  const before = structuredClone(artifacts);
  const selected = selectResearchContext({ ...request(artifacts), contextReadingHistory: history });
  assert(!selected.artifacts.some(item => item.id === "historical:survey"));
  assert(selected.archived.has("external:child-1"));
  assert.deepEqual(artifacts, before);

  // The current contract now explicitly requires that historical authority.
  // Its entire scientific closure, not a summary or provenance-only link, returns.
  artifacts.find(item => item.kind === "research_contract_bundle")!.content.evidenceIds = ["historical:survey"];
  const restored = selectResearchContext({ ...request(artifacts), contextReadingHistory: history });
  for (const id of ["historical:survey", "external:child-1"]) {
    assert.deepEqual(restored.artifacts.find(item => item.id === id), artifacts.find(item => item.id === id));
    assert(!restored.archived.has(id));
  }
});

test("a complete adverse review restores prior metadata through multiple scientific reference levels", async () => {
  const { artifacts } = await metadataFixture(), { history } = previousReads(artifacts);
  artifacts.push(artifact("historical:survey", "older_scientific_authority", { evidenceIds: ["external:child-1"], finding: "Specific earlier metadata limitation." }),
    artifact("derivation_review:derivation_review", "derivation_review", { status: "failed", checks: [{ evidenceIds: ["historical:survey"], finding: "Unresolved adverse comparison." }] }));
  const selected = selectResearchContext({ ...request(artifacts), contextReadingHistory: history });
  for (const id of ["derivation_review:derivation_review", "historical:survey", "external:child-1"]) {
    assert.deepEqual(selected.artifacts.find(item => item.id === id), artifacts.find(item => item.id === id));
    assert(!selected.archived.has(id));
  }
  assert(selected.archived.has("external:child-0"), "An unrelated read metadata sibling is not silently marked read again.");
});

test("an adverse nonreview stage restores all cited metadata, with its complete downgrade and output", async () => {
  const { artifacts } = await metadataFixture(), { history } = previousReads(artifacts);
  const adverse = artifact("data_intake_validation:data_intake_validation", "data_intake_validation",
    { status: "failed", checks: [{ evidenceArtifactId: "external:child-1", finding: "Unresolved comparison failure." }] });
  const downgrade = artifact("data_intake_validation:workflow_downgrade:1", "workflow_downgrade",
    { reason: "Complete failed comparison.", scientificAcceptance: false }, "data_intake_validation", "local_mechanical");
  artifacts.push(adverse, downgrade);
  const current = { ...request(artifacts), contextReadingHistory: history, forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING };
  const selected = selectResearchContext(current);
  for (const id of [adverse.id, downgrade.id, "external:child-1"]) {
    assert.deepEqual(selected.artifacts.find(item => item.id === id), artifacts.find(item => item.id === id));
    assert(!selected.archived.has(id));
  }
  assert.throws(() => selectResearchContext({ ...current, artifacts: artifacts.filter(item => item.id !== "external:child-1") }),
    /missing referenced artifact external:child-1/);
});

test("failed, unknown, operator, unbound and newly supplied evidence cannot disappear into archive", async () => {
  const { artifacts } = await metadataFixture(), { history } = previousReads(artifacts);
  const retained = [artifact("external:failure", "external_evidence", { admission: "engine_observed", record: { schemaVersion: "v4-workspace-tool-receipt-v1", error: "Failed retrieval", workspaceToolBinding: { outcome: "failed" } } }, "literature_survey", "local_mechanical"),
    artifact("external:user", "external_evidence", { admission: "operator_supplied", record: { text: "Complete explicit user instruction." } }, "reference_intake", "local_mechanical"),
    artifact("external:unknown", "external_evidence", { admission: "engine_observed", record: { schemaVersion: "v4-program-evidence-record-v1", accessLevel: "metadata" } }, "literature_survey", "local_mechanical"),
    artifact("external:amendment", "external_evidence", { admission: "engine_observed", record: { schemaVersion: "v4-execution-runtime-amendment-v1", files: [{ path: "run.py", content: "complete effective code" }] } }, "program_execution", "local_mechanical")];
  artifacts.push(...retained);
  const selected = selectResearchContext({ ...request(artifacts), contextReadingHistory: history });
  retained.forEach(item => assert.deepEqual(selected.artifacts.find(a => a.id === item.id), item));
  const now = selectResearchContext({ ...request(artifacts), stageId: "literature_survey", artifacts: artifacts.concat([
    artifact("digest", "source_resolution_digest"), artifact("ledger", "source_formula_ledger"), artifact("intake", "reference_intake")]), contextReadingHistory: history });
  assert(now.artifacts.some(item => item.id === "external:root"), "Current stage metadata is always supplied.");
});

test("complete adverse reviews and transitive references survive even if not required by the current schema", () => {
  const artifacts = base();
  const review = artifact("derivation_review:derivation_review", "derivation_review", { status: "failed", checks: [{ evidenceIds: ["evidence:direct"], finding: "Complete adverse mathematical finding." }] });
  const direct = artifact("evidence:direct", "support", { evidenceIds: ["evidence:transitive"], formula: "Exact formula" });
  const transitive = artifact("evidence:transitive", "support", { text: "Complete transitive evidence" });
  artifacts.push(review, direct, transitive);
  const selected = selectResearchContext(request(artifacts)).artifacts;
  for (const item of [review, direct, transitive]) assert.deepEqual(selected.find(a => a.id === item.id), item);
});

test("missing explicit references, duplicate identities and direct unread-library dependencies fail closed", () => {
  const artifacts = base(); artifacts[0].content.evidenceIds = ["missing:decisive"];
  assert.throws(() => selectResearchContext(request(artifacts)), /missing referenced artifact missing:decisive/);
  artifacts[0].content.evidenceIds = [];
  assert.throws(() => selectResearchContext(request([...artifacts, artifacts[0]])), /duplicate artifact identities/);
  artifacts.push(artifact("library", "external_evidence", { record: { schemaVersion: "v4-full-text-resource-index-v1" } }));
  artifacts[0].content.evidenceIds = ["library"];
  assert.throws(() => selectResearchContext(request(artifacts)), /directly requires the original full-text library/);
});

test("corrupt reading notes cannot establish a complete descriptor-reading pair", () => {
  const artifacts = base(); artifacts.push(artifact("reading:bad", "full_text_reading_note", { notes: [{ resourceArtifactId: "absent" }] }, "data_intake_validation"));
  assert.throws(() => selectResearchContext(request(artifacts)), /no valid immutable resource coverage/);
});

test("fresh computation review includes the exact frozen plan and calculation need without author citations", () => {
  const artifacts = base().concat([
    artifact("calculation_need_check:calculation_need_check", "calculation_need_check", { calculations: [{ id: "Q1", acceptanceCriterion: "Frozen threshold, not the executed output's replacement." }] }),
    artifact("program_execution:program_execution", "program_execution", { status: "completed" }),
    artifact("derivation_execution:derivation_execution", "derivation_execution"),
    artifact("data_intake_validation:data_intake_validation", "data_intake_validation"),
  ]);
  const plan = artifacts.find(item => item.kind === "programming_plan")!;
  plan.content = { algorithms: [{ calculationId: "Q1", outputs: ["original-output"], validationChecks: ["Exact pre-result schedule"] }] };
  plan.sha256 = sha(canonical(plan.content));
  const before = structuredClone(artifacts), current = { ...request(artifacts), stageId: "computation_review", requiredArtifactKinds: ["computation_review"] };
  const selected = selectResearchContext(current);
  for (const kind of ["programming_plan", "calculation_need_check"]) {
    const original = artifacts.find(item => item.kind === kind)!;
    assert.deepEqual(selected.artifacts.find(item => item.id === original.id), original);
    assert(!selected.archived.has(original.id));
  }
  const prepared = manualResearchProtocol.prepare(current);
  assert(prepared.readArtifactIds.includes(plan.id));
  const omitted = readResearchPromptSection(prepared.prompt, "OMITTED_IDENTITIES_NOT_READ") as Array<{ id: string }>;
  assert(!omitted.some(item => item.id === plan.id));
  assert.deepEqual(artifacts, before);
  assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
});

test("frozen numerical plan restores complete transitive evidence for review, never an unchecked summary", () => {
  const artifacts = base().concat([
    artifact("program_execution:program_execution", "program_execution", { status: "completed" }),
    artifact("derivation_execution:derivation_execution", "derivation_execution"),
    artifact("data_intake_validation:data_intake_validation", "data_intake_validation"),
    artifact("plan:decisive-control", "support", { specification: "Complete predeclared independent control." }),
  ]);
  artifacts.find(item => item.kind === "programming_plan")!.content.evidenceIds = ["plan:decisive-control"];
  const current = { ...request(artifacts), stageId: "computation_review" };
  assert.deepEqual(selectResearchContext(current).artifacts.find(item => item.id === "plan:decisive-control"), artifacts.at(-1));
  assert.throws(() => selectResearchContext({ ...current, artifacts: artifacts.filter(item => item.id !== "plan:decisive-control") }), /missing referenced artifact plan:decisive-control/);
});

test("execution assessment, synthesis and report retain original plans even when content omits plan citations", () => {
  const artifacts = base().concat([
    artifact("literature_survey:literature_survey", "literature_survey"),
    artifact("calculation_need_check:calculation_need_check", "calculation_need_check", { frozen: "original calculation obligations" }),
    artifact("source_formula_ledger:source_formula_ledger", "source_formula_ledger"),
    artifact("derivation_execution:derivation_execution", "derivation_execution"),
    artifact("derivation_review:derivation_review", "derivation_review"),
    artifact("data_intake_validation:data_intake_validation", "data_intake_validation"),
    artifact("evidence_synthesis:evidence_synthesis", "evidence_synthesis"),
    artifact("manuscript_draft:manuscript_draft", "manuscript_draft"),
    artifact("manuscript_review:manuscript_review", "manuscript_review"),
    artifact("journal_fit_review:journal_fit_review", "journal_fit_review"),
    artifact("computation_review:computation_review", "computation_review", { checks: [], evidenceIds: [] }),
  ]);
  for (const stageId of ["program_execution", "evidence_synthesis", "manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"]) {
    const selection = selectResearchContext({ ...request(artifacts), stageId });
    for (const kind of ["programming_plan", "calculation_need_check"]) assert.deepEqual(selection.artifacts.find(item => item.kind === kind), artifacts.find(item => item.kind === kind), stageId);
  }
});

test("early idea stages do not preload unrelated future numerical plans", () => {
  const artifacts = base().concat([
    artifact("source_resolution_digest:source_resolution_digest", "source_resolution_digest"),
    artifact("source_formula_ledger:source_formula_ledger", "source_formula_ledger"),
    artifact("literature_survey:literature_survey", "literature_survey"),
  ]);
  const selected = selectResearchContext({ ...request(artifacts), stageId: "idea_generation", subject: { kind: "source_scope", artifactId: "seed" } });
  assert(!selected.artifacts.some(item => item.kind === "programming_plan"));
});
