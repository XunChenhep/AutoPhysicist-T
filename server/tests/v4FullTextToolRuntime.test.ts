/** TEST ONLY: synthetic papers and injected HTTP. No provider, production task or scientific program is contacted. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import type { ModelConfig } from "../src/types.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { fingerprintForSession, stageContract } from "../src/v4/contract.js";
import { V4Controller } from "../src/v4/controller.js";
import { prepareExternalEvidence } from "../src/v4/externalEvidence.js";
import { retrieveLiveFullText } from "../src/v4/liveFullText.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { hasSourceAssessmentPolicy } from "../src/v4/sourceAssessmentPolicy.js";
import { hasLiteratureAssessmentPolicy } from "../src/v4/literatureAssessmentPolicy.js";
import { hasIdeaAssessmentPolicy, IDEA_ASSESSMENT_POLICY } from "../src/v4/ideaAssessmentPolicy.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { createOriginalWorkspaceRouter } from "../src/v4/originalWorkspaceRoutes.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { readSourcePackageSeed } from "../src/v4/sourcePackage.js";
import type { V4PendingWorkspaceTool, V4ProviderRequest, V4Session } from "../src/v4/types.js";
import { V4WorkspaceMetadataStore } from "../src/v4/workspaceMetadata.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";
import { workspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";
import { checkWorkspaceToolContinuationContext } from "../src/v4/workspaceToolContext.js";
import { parseWorkspaceToolRequest, workspaceFullTextPolicyRecord, workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import { contributionEvidencePolicyRecord } from "../src/v4/contributionEvidencePolicy.js";
import { hasFlowHardeningPolicy } from "../src/v4/flowHardeningPolicy.js";
import { FULL_TEXT_READING_ROUTE } from "../src/v4/fullTextContextRouting.js";
import { hasForwardRuntimePolicy } from "../src/v4/forwardRuntimePolicy.js";
import { validatedFullTextResources } from "../src/v4/fullTextResources.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { decodeLosslessContext } from "../src/v4/losslessContextEncoding.js";
import { STAGE_CONTINUITY_BINDING } from "../src/v4/stageContinuityPolicy.js";
import { validStageContinuationAdmission } from "../src/v4/stageContinuityAdmission.js";
import type { V4PreparedInput } from "../src/v4/stageProtocol.js";
import { providedSourceTestResult } from "./helpers/v4ProvidedSourceFixture.js";
import { providedResearchTestResult } from "./helpers/v4ResearchFixture.js";
import { syntheticIdeaWire } from "./helpers/v4IdeaWireFixture.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const model: ModelConfig = { id: "test-full-text-model", provider: "openai-compatible", model: "synthetic-only", label: "Synthetic full-text test", baseUrl: "https://provider.invalid/v1" };
const query = { id: "synthetic-D1", provider: "arxiv" as const, query: "2501.00001v1" };
const sourceUrl = `https://arxiv.org/abs/${query.query}`;
const source = String.raw`\documentclass{article}\begin{document}Synthetic source fixture, not actual research. Define \(q\) and \(r\).\begin{equation}q=2r.\end{equation}\end{document}`;
const fullText = String.raw`\documentclass{article}\begin{document}Complete synthetic full-text transport fixture; not the real arXiv paper. \[u=3v\]\appendix Synthetic appendix is retained.\end{document}`;
const claimIdFor = (pending: V4PendingWorkspaceTool) => `tool:${sha(`${pending.attemptId}\0${pending.responseSha256}`)}`;
function requestFor(session: V4Session): V4ProviderRequest {
  const attempt = session.attempts.find(item => item.id === session.activeAttemptId); assert(attempt?.preparedInput);
  return { stageProtocolId: session.stageProtocolId, sessionId: session.id, attemptId: attempt.id, stageId: session.stageId,
    kind: attempt.kind, modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject,
    artifacts: session.artifacts, requiredArtifactKinds: stageContract(session.stageId).requiredArtifactKinds,
    repairIssues: session.repairIssues, signal: new AbortController().signal, preparedInput: attempt.preparedInput, manualProvider: session.manualProvider,
    sourceAssessmentPolicy: session.sourceAssessmentPolicy, literatureAssessmentPolicy: session.literatureAssessmentPolicy,
    ideaAssessmentPolicy: session.ideaAssessmentPolicy, dataDerivationAssessmentPolicy: session.dataDerivationAssessmentPolicy,
    dataSourceDiscoveryPolicy: session.dataSourceDiscoveryPolicy, retrievalIncrementPolicy: session.retrievalIncrementPolicy,
    dataSupplyPolicy: session.dataSupplyPolicy };
}
function toolAnswer(session: V4Session) {
  const request = requestFor(session), template = request.preparedInput!.responseTemplate;
  const capability = rec(rows(template.workspaceToolCapabilities).find(item => item.tool === "arxiv_full_text") ?? template.workspaceToolCapability);
  assert.equal(capability.tool, "arxiv_full_text", "Only the actual frozen full-text capability authorizes this test request.");
  return { schemaVersion: "v4-workspace-tool-request-v1", stageId: session.stageId, inputFingerprint: request.inputFingerprint,
    policyArtifactId: capability.policyArtifactId, policySha256: capability.policySha256, tool: "arxiv_full_text", queries: [query] };
}
function syntheticAnswer(session: V4Session): unknown {
  const request = requestFor(session), reads = request.preparedInput!.readArtifactIds;
  if (["source_resolution_digest", "source_formula_ledger"].includes(session.stageId)) {
    if (!hasSourceAssessmentPolicy(session)) return providedSourceTestResult(request, manualSourceContext(request));
    assert.equal(request.preparedInput!.responseTemplate.templateKind, "source_assessment_slots_v1");
    return { summary: "Synthetic exact linear source fixture; no real science or independent validation is asserted.", read: "all", questions: [], claims: [],
      annotations: [{ ref: "F1", role: "Synthetic exact source equation.", assessment: "executable", missing: [] },
        { ref: "I1", role: "Synthetic source symbol.", assessment: "executable", missing: [] },
        { ref: "I2", role: "Synthetic source symbol.", assessment: "executable", missing: [] }],
      notes: [], limitations: ["Injected protocol fixture, not real scientific evidence."] };
  }
  if (session.stageId === "literature_survey") {
    const method = session.artifacts.find(item => rec(item.content.record).title === "Synthetic supplied comparator")!;
    assert(method);
    if (hasLiteratureAssessmentPolicy(request)) {
      assert.equal(request.preparedInput!.responseTemplate.templateKind, "literature_assessment_slots_v1");
      const directory = request.preparedInput!.responseTemplate.directory as { documents: Array<{ ref: string; evidenceArtifactId: string; accessLevel: string }> };
      const document = directory.documents.find(item => item.evidenceArtifactId === method.id); assert(document); assert.equal(document.accessLevel, "full_text");
      return { summary: "Synthetic supplied-only review, not real literature research.", read: "all",
        references: [{ ref: document.ref, relevance: "Synthetic exact relation.", findings: "Test comparator only.", limitations: ["Not an actual paper."] }],
        searchNotes: [], gaps: ["No actual novelty is established."], limitations: ["No live search. Do not claim real novelty."] };
    }
    return { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: session.stageId, disposition: "advance",
      artifacts: [{ kind: "literature_survey", content: { summary: "Synthetic supplied-only review, not real literature research.", evidenceScope: "supplied_only",
        references: [{ evidenceArtifactId: method.id, locator: "/text", accessLevel: "full_text", topicRelevance: "Synthetic exact relation.", findings: "Test comparator only.", limitations: ["Not an actual paper."] }],
        searchRecords: [], unresolvedIssues: [], limitationsAndUnknowns: ["No live search."], downstreamUseRules: ["Do not claim real novelty."] } }],
      decision: { summary: "Synthetic protocol fixture.", evidenceIds: [method.id], readArtifactIds: reads, unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" } };
  }
  if (session.stageId === "data_auto_acquisition" && !session.artifacts.some(item => rec(rec(item.content.record).receiptBinding).queryId === query.id)) return toolAnswer(session);
  const answer = providedResearchTestResult(request), content = answer.artifacts[0].content;
  if (session.stageId === "research_target_contract") {
    const cec = rec(content.claimEvidenceContract);
    rows(cec.claims)[0].dependencyIds = [...rows(cec.claims)[0].dependencyIds as string[], "TXT1"];
    rows(cec.claims)[0].evidenceRequirementIds = [...rows(cec.claims)[0].evidenceRequirementIds as string[], "R4"];
    (cec.dependencies as unknown[]).push({ id: "TXT1", kind: "data", description: "Read the synthetic contracted full-text input.", dependsOn: [], status: "unresolved", evidenceIds: [] });
    (cec.obligations as unknown[]).push({ id: "R4", claimIds: ["C1"], type: "data", description: "Synthetic full-text acquisition required for this protocol fixture.", acceptanceCriterion: "Obtain the complete synthetic TeX representation with exact identity." });
  }
  if (session.stageId === "data_need_check") {
    content.status = "data_required";
    content.inputs = [{ id: "D1", obligationIds: ["R4"], purpose: "theory", description: "Synthetic contracted full text, not actual literature.", requirement: "central", availability: "to_acquire", evidenceIds: [] }];
    const coverage = rows(content.obligationCoverage).find(item => item.obligationId === "R4")!;
    Object.assign(coverage, { disposition: "input", inputIds: ["D1"], evidenceIds: [], reason: "A complete synthetic full text remains to be obtained." });
  }
  if (session.stageId === "data_contract") content.requirements = [{ dataNeedId: "D1", sourceIdentity: sourceUrl, requiredAccess: "full_text",
    quantities: ["Synthetic exact formula and appendix."], unitsAndNormalization: "Synthetic dimensionless variables.", uncertaintyRequirement: "No empirical errors claimed.",
    domainCoverage: "Complete synthetic text.", independenceRequirement: "No fit/holdout dataset.", disjointFromDataNeedIds: [],
    acceptanceChecks: ["Match identity and preserve all synthetic primary text."], fallbackBoundary: "Unavailable full text remains missing, never a scientific pass." }];
  if (session.stageId === "data_auto_acquisition") {
    const actual = session.dataSupplyPolicy
      ? validatedFullTextResources(session.artifacts).find(item => item.record.resourceBinding.queryId === query.id)!.artifact
      : session.artifacts.find(item => rec(rec(item.content.record).receiptBinding).queryId === query.id)!;
    const record = rec(actual.content.record); assert.equal(record.sourceUrl, sourceUrl); assert.equal(record.accessLevel, "full_text");
    content.acquisitions = [{ dataNeedId: "D1", status: "supplied", evidenceArtifactIds: [actual.id], sourceIdentity: sourceUrl,
      accessLevel: "full_text", reason: "The complete injected synthetic source is actually present; usability still awaits Data Intake." }];
    answer.decision.evidenceIds = [actual.id];
  }
  return hasIdeaAssessmentPolicy(request) && IDEA_ASSESSMENT_POLICY.stageIds.some(stageId => stageId === session.stageId) ? syntheticIdeaWire(answer) : answer;
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function fixture(t: TestContext, stopAt = "data_auto_acquisition", historical = false, legacyNoveltyEconomy = false, providerEnforced = false, dataSupply = false, legacyRetrievalPolicy = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-full-text-tool-runtime-"));
  const store = new CompactSessionStore({ store: new V4SessionStore(path.join(root, "sessions")), blobs: new V4BlobStore({ rootPath: path.join(root, "science-blobs") }) });
  // Historical journals did not bind the new admission policy. Seed that exact
  // absence at creation, never mutate an already-persisted policy or revision.
  // The creation-bound context economy caps Novelty full-text acquisition at two identities; the six-paper recovery
  // regressions below seed the exact historical absence of that binding at creation, never a later mutation.
  // Existing regressions exercise the historical byte-admission/routing contract; new-policy cases opt in explicitly.
  { const create = store.create.bind(store); store.create = async s => {
    // These direct-reading/economy regressions retain their historical supply contract.
    // Explicit Data supply descriptors and whole-paper intake are covered by v4DataSupplyResources.test.ts.
    if (!dataSupply) delete s.dataSupplyPolicy;
    if (!providerEnforced) delete s.providerInputAdmissionPolicy;
    const old = structuredClone(s);
    // Explicit historical coverage omits both creation bindings before the first durable snapshot.
    if (legacyRetrievalPolicy) { delete old.dataSourceDiscoveryPolicy; delete old.retrievalIncrementPolicy; }
    if (historical) delete old.contextAdmissionPolicy; if (legacyNoveltyEconomy) delete old.contextEconomyPolicy; await create(old); }; }
  const controllers: V4Controller[] = [], runtimes: V4OriginalWorkspaceRuntime[] = [];
  const projects = new V4WorkspaceProjects(path.join(root, "projects")), metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(root, "metadata") });
  let id = "", apiCalls = 0, httpCalls = 0;
  const requests: V4Session[] = [];
  let author = syntheticAnswer;
  let wire: ((session: V4Session) => Response) | undefined;
  let providerAssertion: unknown;
  let send: (url: string, init: RequestInit) => Promise<Response> = async url => {
    assert.equal(url, `https://arxiv.org/src/${query.query}`, "All HTTP stays inside the injected synthetic transport.");
    return new Response(fullText, { headers: { "Content-Type": "application/x-tex" } });
  };
  const retrieve: typeof retrieveLiveFullText = (input, dependencies) => retrieveLiveFullText(input, { ...dependencies, transport: { mode: "injected_test", send: async (url, init) => {
    httpCalls++;
    const claim = (await projects.read(id))!.retrievalClaims!.at(-1)!;
    assert.equal(claim.state, "claimed", "A durable budget claim must precede the actual injected HTTP.");
    assert.equal(claim.workspaceTool?.tool, "arxiv_full_text");
    return send(url, init);
  } } });
  const create = () => {
    const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => { throw new Error("Legacy provider forbidden."); } } }); controllers.push(controller);
    const driver = new V4AutomaticDriver({ rootPath: path.join(root, "transport"), controller, readModels: async () => [model], resolveModel: async () => model,
      fetch: (async () => { const session = (await controller.read(id))!; apiCalls++; requests.push(session);
        try {
          if (wire) return wire(session);
          return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(author(session)) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
        } catch (error) { providerAssertion = error; throw error; }
      }) as typeof fetch });
    const runtime = new V4OriginalWorkspaceRuntime({ projects, controller, driver, metadata, readModels: async () => [model], workspacePath: async () => path.join(root, "workspace"),
      acquire: async () => { throw new Error("Live source forbidden."); }, retrieve: async () => { throw new Error("Metadata search forbidden in this full-text fixture."); }, retrieveFullText: retrieve }); runtimes.push(runtime);
    return { controller, driver, runtime };
  };
  const initial = create();
  t.after(async () => {
    runtimes.forEach(runtime => runtime.dispose()); if (id) await Promise.all(runtimes.map(runtime => runtime.settle(id))); controllers.forEach(controller => controller.dispose());
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-full-text-tool-runtime-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const view = await initial.runtime.create(); id = view.draft!.id;
  await initial.runtime.file(id, { expectedRevision: view.draft!.revision, fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(source).toString("base64") });
  const action = async (input: Record<string, unknown>, runtime = initial.runtime) => { const current = await runtime.read(id);
    return runtime.action(id, { expectedRevision: current.session?.revision ?? current.draft!.revision, modelId: model.id, ...input }); };
  const settle = async (runtime = initial.runtime) => { await runtime.settle(id); return runtime.read(id); };
  for (let index = 0; index < 2; index++) {
    await action({ action: "turn" }); const current = await settle(); assert.equal(current.runtime.error, null);
    const expected = index === 0 ? "source_resolution_digest" : "source_formula_ledger";
    assert.equal(current.session!.stages[expected].status, "accepted", `${expected}: ${current.session!.repairIssues.join("; ")}`);
  }
  for (const [name, access, text] of [["Synthetic supplied comparator", "full_text", "Synthetic comparator only; no real novelty claim."], ["Synthetic abstract identity", "abstract", "Synthetic bibliographic placeholder; not full text."]] as const) {
    const current = (await initial.controller.read(id))!;
    const record = prepareExternalEvidence({ category: "literature_document", title: name, fileName: `${access}.txt`, mediaType: "text/plain", accessLevel: access,
      ...(access === "abstract" ? { sourceUrl } : {}), contentBase64: Buffer.from(text).toString("base64"), observedAt: "2026-09-08T00:00:00Z" });
    await initial.controller.appendEvidence(id, { requestId: `synthetic-fixture:${access}`, inputFingerprint: fingerprintForSession(current), content: record });
  }
  for (let index = 0; index < 8 && (await initial.controller.read(id))!.stageId !== stopAt; index++) {
    const prior = (await initial.controller.read(id))!; await action({ action: "turn" }); const current = await settle();
    assert.equal(current.runtime.error, null, `${prior.stageId}: ${current.runtime.error}`);
    assert.notEqual(current.session!.stageId, prior.stageId, `${prior.stageId}: ${current.session!.repairIssues.join("; ")}`);
  }
  assert.equal((await initial.controller.read(id))!.stageId, stopAt);
  const baselineCalls = apiCalls;
  const admitCurrentPolicy = async () => {
    // This crash-recovery fixture prepares directly through the controller, so
    // explicitly install the same current mechanical policy as a runtime Turn.
    // The retired enabled=true compatibility action is intentionally read-only.
    const current = (await initial.controller.read(id))!;
    const record = stopAt === "data_auto_acquisition" ? workspaceFullTextPolicyRecord(true, !hasFlowHardeningPolicy(current))
      : contributionEvidencePolicyRecord(true, !current.contributionEvidencePolicy);
    await initial.controller.appendEvidence(id, { requestId: "synthetic-current-full-text-permission", inputFingerprint: fingerprintForSession(current), content: record }, true);
  };
  const pending = async () => {
    await admitCurrentPolicy();
    await initial.controller.command(id, { requestId: "explicit-full-text-reservation", action: "continue" });
    const dispatched = await initial.driver.dispatch(id); assert(dispatched.session.pendingWorkspaceTool, dispatched.session.repairIssues.join("; "));
    return dispatched.session;
  };
  return { ...initial, id, root, projects, action, settle, create, pending, admitCurrentPolicy, retrieve, requests, baselineCalls,
    apiCalls: () => apiCalls, httpCalls: () => httpCalls, setAuthor: (value: typeof author) => { author = value; }, setSend: (value: typeof send) => { send = value; },
    setWire: (value: typeof wire) => { wire = value; }, assertProvider: () => { if (providerAssertion) throw providerAssertion; } };
}

test("Data supply runtime: provider-enforced acquisition reads the complete descriptor; Intake receives complete original paper", async t => {
  const f = await fixture(t, "data_auto_acquisition", false, false, true, true), before = (await f.controller.read(f.id))!;
  assert(before.dataSupplyPolicy); assert(before.providerInputAdmissionPolicy);
  await f.action({ action: "turn" }); const acquired = await f.settle(); f.assertProvider();
  assert.equal(acquired.runtime.error, null, acquired.runtime.error ?? undefined);
  const state = acquired.session!, resources = validatedFullTextResources(state.artifacts);
  assert.equal(resources.length, 1); assert.equal(f.httpCalls(), 1); assert.equal(state.totalRequests, before.totalRequests + 1);
  const completion = state.attempts.at(-1)!.workspaceToolCompletion!;
  assert.equal(completion.outcome, "completed"); assert.equal(completion.receiptArtifactIds.length, 2);
  const originals = completion.receiptArtifactIds.map(id => state.artifacts.find(item => item.id === id)!);
  assert.equal(rec(originals[0].content.record).unadmittedRetrieval, undefined);
  assert.equal(rec(originals[0].content.record).error, undefined);
  const project = (await f.projects.read(f.id))!, claim = project.retrievalClaims!.at(-1)!;
  const retained = JSON.parse((await f.projects.blobs.read(f.id, claim.receipt!)).toString("utf8"));
  assert.equal(retained.contextNonAdmission, undefined); assert.equal(retained.outcome, "completed");
  f.setAuthor(session => {
    const prepared = requestFor(session).preparedInput!;
    assert(prepared.readArtifactIds.includes(resources[0].artifact.id));
    for (const original of originals) assert(!prepared.readArtifactIds.includes(original.id));
    assert(!prepared.prompt.includes(fullText));
    return syntheticAnswer(session);
  });
  await f.action({ action: "turn" }); const accepted = await f.settle(); f.assertProvider();
  assert.equal(accepted.runtime.error, null, accepted.runtime.error ?? undefined);
  assert.equal(accepted.session!.stages.data_auto_acquisition.status, "accepted");
  assert.equal(accepted.session!.stageId, "data_intake_validation"); assert.equal(f.httpCalls(), 1);
  assert.deepEqual(accepted.session!.artifacts.filter(item => completion.receiptArtifactIds.includes(item.id)), originals);
  const intake = await f.controller.command(f.id, { requestId: "explicit-new-data-intake", action: "continue" });
  const packet = requestFor(intake).preparedInput!;
  assert.equal(packet.responseTemplate.templateKind, "v4-full-text-reading-result-v2");
  assert(packet.prompt.includes(JSON.stringify(fullText))); assert.equal(f.httpCalls(), 1);
  assert.deepEqual(intake.limits, before.limits);
});

test("contribution runtime: full text before Contract uses real dispatch, exact receipts and one shared material continuation", async t => {
  const f = await fixture(t, "novelty_context_check"), before = (await f.controller.read(f.id))!;
  assert(!before.artifacts.some(item => item.kind === "data_contract" || item.kind === "research_contract_bundle"));
  const board = before.artifacts.find(item => item.kind === "idea_board")!;
  f.setAuthor(toolAnswer);
  await f.action({ action: "external-data", enabled: true }); await f.action({ action: "turn" });
  const acquired = await f.settle(); assert.equal(acquired.runtime.error, null);
  assert.equal(acquired.session!.stageId, "novelty_context_check"); assert.equal(f.httpCalls(), 1);
  assert.equal(acquired.session!.totalRequests, before.totalRequests + 1);
  assert.equal(acquired.session!.attempts.at(-1)!.workspaceToolCompletion!.outcome, "completed");
  assert.equal(acquired.session!.stages.novelty_context_check.acceptedArtifactIds.length, 0);
  const recovered = f.create(); assert.deepEqual((await recovered.controller.read(f.id))!.artifacts, acquired.session!.artifacts);
  f.setAuthor(syntheticAnswer);
  await f.action({ action: "turn" }, recovered.runtime); const done = await f.settle(recovered.runtime);
  assert.equal(done.runtime.error, null); assert.equal(done.session!.stageId, "idea_confirmation");
  assert.equal(done.session!.totalRequests, before.totalRequests + 2); assert.equal(f.httpCalls(), 1);
  assert.equal(done.session!.stages.novelty_context_check.calls.artifact_access, 1);
  assert.deepEqual(done.session!.artifacts.find(item => item.id === board.id), board);
});

/** A multi-paper NCC starts with a tool author call, unlike an Intake author-reading fixture. */
function sixPaperPlan() {
  return Array.from({ length: 6 }, (_, index) => ({ id: `ncc-paper-${index + 1}`, provider: "arxiv" as const,
    query: `2501.${String(index + 1).padStart(5, "0")}v1` }));
}
function sixSyntheticPapers(chars: number) {
  return new Map(sixPaperPlan().map(item => [item.query, String.raw`\documentclass{article}\begin{document}Synthetic offline regression evidence only. `
    + Array.from({ length: Math.ceil(chars / 64) }, (_, index) => sha(`${item.query}:unique-synthetic-content:${index}`)).join("").slice(0, chars)
    + String.raw`\appendix Full synthetic appendix.\end{document}`]));
}
function reserveOnlyNccAnswer(session: V4Session) {
  const response = providedResearchTestResult(requestFor(session));
  for (const assessment of rows(response.artifacts[0].content.assessments)) {
    assessment.status = "reserve";
    assessment.decisiveRisks = ["Newly acquired comparison papers remain unread in this request; no novelty clearance or journal claim."];
  }
  response.artifacts[0].content.limitations = ["Synthetic fixture. Complete acquired files are retained but not read; comparison obligations remain unresolved."];
  response.decision.unresolvedIssues = ["Complete the specifically justified comparison obligations before treating any candidate as novel."];
  return hasIdeaAssessmentPolicy(session) ? syntheticIdeaWire(response) : response;
}
function nccDiagnostic(session: V4Session) {
  return JSON.stringify({ stageId: session.stageId, status: session.status, repairIssues: session.repairIssues,
    stageReason: session.stages.novelty_context_check.reason, lastError: session.attempts.at(-1)?.error,
    completion: session.attempts.at(-1)?.workspaceToolCompletion,
    roots: session.artifacts.filter(item => rec(item.content.record).schemaVersion === "v4-workspace-tool-receipt-v1")
      .map(item => ({ error: rec(item.content.record).error, unadmitted: rec(rec(item.content.record).unadmittedRetrieval).reason })) });
}

function assertCompleteMaterialAdmission(session: V4Session, input: V4PreparedInput) {
  // New creation-only policy uses a completed-tool proof, not another blind
  // risk probe. Historical absence must retain the original single-probe path.
  if (!session.stageContinuityPolicy) {
    assert.equal(input.contextAdmission?.mode, "bounded_risk_probe");
    assert.equal(input.contextAdmission?.stageContinuation, undefined);
    return "bounded_risk_probe" as const;
  }
  assert.deepEqual(session.stageContinuityPolicy, STAGE_CONTINUITY_BINDING);
  assert.equal(input.contextAdmission?.mode, "bounded_stage_continuation");
  const proof = input.contextAdmission.stageContinuation;
  assert(proof && validStageContinuationAdmission(proof, input.inputBytes), "The new mode requires its actual complete bounded proof.");
  assert.deepEqual(proof.policy, STAGE_CONTINUITY_BINDING);
  const sourceAttempt = session.attempts.find(attempt => attempt.id === proof.source.sourceAttemptId);
  assert(sourceAttempt?.preparedInput && sourceAttempt.workspaceToolCompletion);
  assert.equal(sourceAttempt.status, "tool_requested");
  assert.equal(sourceAttempt.workspaceToolCompletion.outcome, "completed");
  assert.equal(proof.source.kind, "artifact_access");
  assert.equal(proof.source.stageId, "novelty_context_check");
  assert.equal(proof.source.sourcePromptSha256, sourceAttempt.preparedInput.promptSha256);
  assert.equal(proof.source.sourceResponseSha256, sourceAttempt.responseSha256);
  assert.equal(proof.source.sourceInputFingerprint, sourceAttempt.inputFingerprint);
  assert.equal(proof.source.inputFingerprint, input.contextAdmission.inputFingerprint);
  assert.deepEqual(proof.source.addedArtifactIds, sourceAttempt.workspaceToolCompletion.receiptArtifactIds,
    "The admitted direct route adds exactly the saved root and complete document receipts.");
  return "bounded_stage_continuation" as const;
}

test("provider-enforced full-text continuation admits complete large acquired papers through the actual preview", async t => {
  const f = await fixture(t, "novelty_context_check", false, false, true), idle = (await f.controller.read(f.id))!;
  assert(idle.providerInputAdmissionPolicy);
  const prior = Array.from({ length: 4_100 }, (_, index) => sha(`provider-admission-existing-context:${index}`)).join("");
  await f.controller.appendEvidence(f.id, { requestId: "provider-admission-existing-context", inputFingerprint: fingerprintForSession(idle),
    content: prepareExternalEvidence({ category: "supporting_document", title: "Synthetic earlier complete authority", accessLevel: "supporting_material",
      fileName: "existing-context.txt", mediaType: "text/plain", observedAt: "2026-09-21T00:00:00Z", contentBase64: Buffer.from(prior).toString("base64") }) });
  const before = (await f.controller.read(f.id))!, queries = sixPaperPlan().slice(0, 2), papers = sixSyntheticPapers(470_000);
  f.setAuthor(session => ({ ...toolAnswer(session), queries }));
  f.setSend(async url => {
    assert(queries.some(item => url === `https://arxiv.org/src/${item.query}`), "Only the two injected synthetic papers may be retrieved.");
    return new Response(papers.get(url.split("/").at(-1)!), { headers: { "Content-Type": "application/x-tex" } });
  });
  const pending = await f.pending(); assert(pending.pendingWorkspaceTool);
  await f.action({ action: "resume" }); const acquired = await f.settle();
  assert.equal(acquired.runtime.error, null, acquired.runtime.error ?? undefined);
  const state = acquired.session!, completion = state.attempts.at(-1)!.workspaceToolCompletion!;
  assert.equal(completion.outcome, "completed", nccDiagnostic(state)); assert.equal(completion.receiptArtifactIds.length, 3);
  assert.equal(state.totalRequests, before.totalRequests + 1); assert.equal(f.httpCalls(), 2);
  assert.equal(validatedFullTextResources(state.artifacts).length, 0, "No byte-based economy reading route substitutes for complete acquired input.");
  const admitted = completion.receiptArtifactIds.map(id => state.artifacts.find(item => item.id === id)!);
  const rootRecord = rec(admitted[0].content.record);
  assert.equal(rootRecord.error, undefined); assert.equal(rootRecord.unadmittedRetrieval, undefined); assert.equal(rootRecord.contextRoutingReason, undefined);
  const documents = admitted.filter(item => rec(item.content.record).category === "literature_document");
  assert.equal(documents.length, 2);
  const project = (await f.projects.read(f.id))!, claim = project.retrievalClaims!.at(-1)!;
  assert.equal(project.retrievalClaims!.length, 1); assert.equal(claim.state, "recorded"); assert(claim.receipt);
  const retained = JSON.parse((await f.projects.blobs.read(f.id, claim.receipt)).toString("utf8"));
  assert.equal(retained.contextNonAdmission, undefined); assert.equal(retained.outcome, "completed");
  const recordPlan = admitted.map((item, index) => ({ requestId: index === 0 ? `retrieval:${claim.id}` : `retrieval:${claim.id}:${index - 1}`,
    content: rec(item.content.record) }));
  const preview = checkWorkspaceToolContinuationContext(pending, pending.pendingWorkspaceTool, recordPlan, workspaceRetrievalBudget(1));
  assert.equal(preview.fits, true); assert(preview.fits && preview.inputBytes > 1_168_000);
  assert.deepEqual(await f.controller.read(f.id), state, "The actual continuation preview neither reserves nor admits another request.");
  const restarted = f.create();
  f.setAuthor(session => {
    const prepared = requestFor(session).preparedInput!;
    assert(prepared.inputBytes > 1_168_000); assert.equal(prepared.contextAdmission?.mode, "provider_enforced_input");
    assert.equal(prepared.responseTemplate.fullTextLimitedJudgment, undefined);
    assert.deepEqual(prepared.workspaceRetrievalBudget, workspaceRetrievalBudget(1));
    const decoded = rows(hasIdeaAssessmentPolicy(session)
      ? decodeLosslessContext(readResearchPromptSection(prepared.prompt, "AUTHORITIES"))
      : readResearchPromptSection(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS"));
    for (const document of documents) {
      assert(prepared.readArtifactIds.includes(document.id));
      const restored = rec(rec(decoded.find(item => item.id === document.id)!.content).record);
      assert.equal(JSON.parse(String(restored.text)).files[0].text, papers.get(String(restored.sourceIdentity).split("/").at(-1)!));
    }
    return syntheticAnswer(session);
  });
  await f.action({ action: "turn" }, restarted.runtime); const done = await f.settle(restarted.runtime); f.assertProvider();
  assert.equal(done.runtime.error, null); assert.equal(done.session!.stageId, "idea_confirmation", nccDiagnostic(done.session!));
  assert.equal(done.session!.totalRequests, before.totalRequests + 2); assert.equal(f.apiCalls(), f.baselineCalls + 2); assert.equal(f.httpCalls(), 2);
  assert.equal(done.session!.stages.novelty_context_check.calls.artifact_access, 1);
  assert.deepEqual(done.session!.limits, before.limits); assert.equal(done.session!.deadlineAt, before.deadlineAt);
  assert.equal(done.session!.stages.novelty_context_check.startedAt, pending.stages.novelty_context_check.startedAt);
  assert.equal((await f.projects.read(f.id))!.retrievalClaims!.length, 1);
  for (const document of documents) assert.deepEqual(done.session!.artifacts.find(item => item.id === document.id), document);
  t.diagnostic(`Complete input: ${preview.inputBytes} bytes; API calls: 2; injected retrieval requests: 2; retrieval claims: 1; material continuations: 1.`);
});

test("NCC recovery: six acquired papers keep the admitted direct path when two reading batches cannot fit", async t => {
  const f = await fixture(t, "novelty_context_check", false, true), before = (await f.controller.read(f.id))!;
  const papers = sixSyntheticPapers(100_000);
  f.setAuthor(session => ({ ...toolAnswer(session), queries: sixPaperPlan() }));
  f.setSend(async url => {
    assert.match(url, /^https:\/\/arxiv\.org\/src\/2501\.0000[1-6]v1$/);
    return new Response(papers.get(url.split("/").at(-1)!), { headers: { "Content-Type": "application/x-tex" } });
  });
  await f.action({ action: "external-data", enabled: true }); await f.action({ action: "turn" });
  const acquired = await f.settle(); assert.equal(acquired.runtime.error, null);
  const state = acquired.session!, completion = state.attempts.at(-1)!.workspaceToolCompletion!;
  assert.equal(state.stageId, "novelty_context_check"); assert.equal(completion.outcome, "completed");
  assert.equal(f.httpCalls(), 6); assert.equal(state.totalRequests, before.totalRequests + 1);
  assert.equal(validatedFullTextResources(state.artifacts).length, 0, "An unaffordable economy route must not replace the direct route.");
  const documents = state.artifacts.filter(item => rec(rec(item.content.record).receiptBinding).queryId?.toString().startsWith("ncc-paper-"));
  assert.equal(documents.length, 6);
  const recovered = f.create();
  assert.deepEqual((await recovered.controller.read(f.id))!.artifacts, state.artifacts);
  f.setAuthor(session => {
    const prepared = requestFor(session).preparedInput!;
    assert(prepared.inputBytes > 584000 && prepared.inputBytes <= 1168000);
    assertCompleteMaterialAdmission(session, prepared);
    assert.equal(prepared.responseTemplate.fullTextLimitedJudgment, undefined);
    const decoded = rows(hasIdeaAssessmentPolicy(session)
      ? decodeLosslessContext(readResearchPromptSection(prepared.prompt, "AUTHORITIES"))
      : readResearchPromptSection(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS"));
    for (const document of documents) {
      assert(prepared.readArtifactIds.includes(document.id));
      const restored = rec(rec(decoded.find(item => item.id === document.id)!.content).record);
      assert.equal(JSON.parse(String(restored.text)).files[0].text, papers.get(String(restored.sourceIdentity).split("/").at(-1)!), "The lossless wire restores the complete original paper.");
    }
    return syntheticAnswer(session);
  });
  await f.action({ action: "turn" }, recovered.runtime); const done = await f.settle(recovered.runtime);
  f.assertProvider();
  assert.equal(done.runtime.error, null); assert.equal(done.session!.stageId, "idea_confirmation", nccDiagnostic(done.session!));
  assert.equal(done.session!.totalRequests, before.totalRequests + 2); assert.equal(f.httpCalls(), 6);
  assert.equal(done.session!.stages.novelty_context_check.calls.artifact_access, 1);
  const expectedAdmission = state.stageContinuityPolicy ? "bounded_stage_continuation" : "bounded_risk_probe";
  assert.equal(done.session!.attempts.filter(a => a.stageId === "novelty_context_check" && a.preparedInput?.contextAdmission?.mode === expectedAdmission).length, 1);
  assert.equal(done.session!.attempts.filter(a => a.stageId === "novelty_context_check" && a.preparedInput?.contextAdmission?.mode === "bounded_risk_probe").length,
    state.stageContinuityPolicy ? 0 : 1);
  assert.equal((await f.projects.read(f.id))!.retrievalClaims!.length, 1);
  for (const document of documents) assert.deepEqual(done.session!.artifacts.find(item => item.id === document.id), document);
});

test("NCC recovery: an unread oversized six-paper library reaches an authored reserve judgment without a technical cascade", async t => {
  const f = await fixture(t, "novelty_context_check", false, true), before = (await f.controller.read(f.id))!;
  const papers = sixSyntheticPapers(205_000);
  f.setAuthor(session => ({ ...toolAnswer(session), queries: sixPaperPlan() }));
  f.setSend(async url => new Response(papers.get(url.split("/").at(-1)!), { headers: { "Content-Type": "application/x-tex" } }));
  await f.action({ action: "external-data", enabled: true }); await f.action({ action: "turn" });
  const acquired = await f.settle(); assert.equal(acquired.runtime.error, null);
  const state = acquired.session!;
  let resources = validatedFullTextResources(state.artifacts);
  assert.equal(resources.length, 0, "A one-step acquisition retains the complete result; reading-resource recovery occurs on the next explicit turn.");
  assert.equal(state.stageId, "novelty_context_check");
  assert.equal(f.httpCalls(), 6); assert.equal(state.totalRequests, before.totalRequests + 1);
  const recovered = f.create(); assert.deepEqual((await recovered.controller.read(f.id))!.artifacts, state.artifacts);
  f.setAuthor(session => {
    const request = requestFor(session), prepared = request.preparedInput!, limited = rec(prepared.responseTemplate.fullTextLimitedJudgment);
    resources = validatedFullTextResources(session.artifacts);
    assert.equal(resources.length, 6);
    for (const resource of resources) {
      assert.equal(resource.record.readingStatus, "available_not_read");
      assert.equal(resource.files[0].text, papers.get(resource.record.resourceBinding.resolvedId));
    }
    assert.equal(limited.schemaVersion, "v4-full-text-limited-judgment-v1");
    assert.equal(rows(limited.availableNotRead).length, 6);
    assert(prepared.inputBytes <= 584000);
    assert.equal(prepared.responseTemplate.workspaceToolCapability, undefined);
    assert.equal(prepared.responseTemplate.workspaceToolCapabilities, undefined);
    assert(!prepared.prompt.includes("OPTIONAL WORKSPACE FULL-TEXT TOOL"));
    assert(!session.artifacts.some(item => item.kind === "full_text_reading_note"));
    for (const resource of resources) {
      assert(prepared.readArtifactIds.includes(resource.artifact.id), "The exact not-read descriptor is supplied in full.");
      assert(!prepared.readArtifactIds.includes(resource.libraryArtifact.id));
      assert(!prepared.prompt.includes(JSON.stringify(resource.files[0].text).slice(1, -1)));
    }
    const oldTool = JSON.parse(state.attempts.find(item => item.stageId === "novelty_context_check" && item.status === "tool_requested")!.response!);
    assert.throws(() => parseWorkspaceToolRequest(JSON.stringify({ ...oldTool, inputFingerprint: request.inputFingerprint }), request));
    return reserveOnlyNccAnswer(session);
  });
  await f.action({ action: "turn" }, recovered.runtime); const done = await f.settle(recovered.runtime);
  f.assertProvider();
  assert.equal(done.runtime.error, null); assert.equal(done.session!.stageId, "idea_confirmation", nccDiagnostic(done.session!));
  assert.equal(done.session!.stages.novelty_context_check.status, "accepted");
  assert.equal(done.session!.terminal, null); assert.equal(done.session!.forwardCompletion, undefined);
  assert.equal(done.session!.totalRequests, before.totalRequests + 2); assert.equal(f.httpCalls(), 6);
  assert.equal(done.session!.stages.novelty_context_check.calls.artifact_access, 1);
  assert(!done.session!.artifacts.some(item => item.kind === "full_text_reading_note"));
  const ncc = done.session!.artifacts.find(item => item.kind === "novelty_context_check")!;
  assert(rows(ncc.content.assessments).every(item => item.status === "reserve"));
  for (const original of state.artifacts) assert.deepEqual(done.session!.artifacts.find(item => item.id === original.id), original);
});

test("NCC recovery: a provider length rejection uses the final remaining material call for a limited judgment, not another risk probe", async t => {
  const f = await fixture(t, "novelty_context_check", false, true), before = (await f.controller.read(f.id))!;
  const papers = sixSyntheticPapers(100_000);
  f.setAuthor(session => ({ ...toolAnswer(session), queries: sixPaperPlan() }));
  f.setSend(async url => new Response(papers.get(url.split("/").at(-1)!), { headers: { "Content-Type": "application/x-tex" } }));
  await f.action({ action: "external-data", enabled: true }); await f.action({ action: "turn" });
  const acquired = await f.settle(); assert.equal(acquired.runtime.error, null);
  const originals = acquired.session!.artifacts;
  f.setWire(session => {
    const input = requestFor(session).preparedInput!;
    assert(input.inputBytes > 584000 && input.inputBytes <= 1168000);
    assertCompleteMaterialAdmission(session, input);
    return new Response(JSON.stringify({ error: { code: "context_length_exceeded", message: "Injected complete provider context rejection." } }),
      { status: 413, headers: { "Content-Type": "application/json" } });
  });
  await f.action({ action: "turn" }); const rejected = await f.settle();
  f.assertProvider();
  assert.equal(rejected.session!.stageId, "novelty_context_check");
  assert.equal(rejected.session!.totalRequests, before.totalRequests + 2);
  assert.equal(rejected.session!.contextRecoveryLimit?.stageId, "novelty_context_check");
  assert.equal(rejected.session!.stages.novelty_context_check.calls.artifact_access, 1);
  const rejectedAttempt = rejected.session!.attempts.at(-1)!;
  assertCompleteMaterialAdmission(rejected.session!, rejectedAttempt.preparedInput!);
  const recovered = f.create(); assert.deepEqual((await recovered.controller.read(f.id))!.attempts.at(-1), rejectedAttempt);
  assert.equal(f.httpCalls(), 6);
  f.setWire(undefined);
  f.setAuthor(session => {
    const input = requestFor(session).preparedInput!;
    assert(input.inputBytes <= 584000);
    assert.equal(input.contextAdmission?.mode, "byte_bound_within_budget");
    assert.equal(input.responseTemplate.workspaceToolCapability, undefined);
    assert.equal(input.responseTemplate.workspaceToolCapabilities, undefined);
    assert.match(input.prompt, /available_not_read/);
    assert(!input.prompt.includes("OPTIONAL WORKSPACE FULL-TEXT TOOL"));
    for (const original of originals.filter(item => rec(rec(item.content.record).receiptBinding).queryId?.toString().startsWith("ncc-paper-")))
      assert(!input.readArtifactIds.includes(original.id));
    return reserveOnlyNccAnswer(session);
  });
  await f.action({ action: "turn" }, recovered.runtime); const done = await f.settle(recovered.runtime);
  f.assertProvider();
  assert.equal(done.runtime.error, null); assert.equal(done.session!.stageId, "idea_confirmation");
  assert.equal(done.session!.stages.novelty_context_check.status, "accepted");
  assert.equal(done.session!.stages.novelty_context_check.calls.artifact_access, 2);
  assert.equal(done.session!.stages.novelty_context_check.calls.transport_retry, 0);
  assert.equal(done.session!.stages.novelty_context_check.calls.scientific_repair, 0);
  assert.equal(done.session!.totalRequests, before.totalRequests + 3);
  assert.equal(f.apiCalls(), f.baselineCalls + 3); assert.equal(f.httpCalls(), 6);
  assert.equal((await f.projects.read(f.id))!.retrievalClaims!.length, 1);
  const expectedAdmission = rejected.session!.stageContinuityPolicy ? "bounded_stage_continuation" : "bounded_risk_probe";
  assert.equal(done.session!.attempts.filter(a => a.stageId === "novelty_context_check" && a.preparedInput?.contextAdmission?.mode === expectedAdmission).length, 1);
  assert.equal(done.session!.attempts.filter(a => a.stageId === "novelty_context_check" && a.preparedInput?.contextAdmission?.mode === "bounded_risk_probe").length,
    rejected.session!.stageContinuityPolicy ? 0 : 1);
  for (const original of originals) assert.deepEqual(done.session!.artifacts.find(item => item.id === original.id), original);
  assert.deepEqual(done.session!.attempts.find(item => item.id === rejectedAttempt.id), rejectedAttempt);
});

test("full-text runtime: durable claim, injected HTTP, separate evidence admission and counted artifact-access continuation", async t => {
  const f = await fixture(t), before = (await f.controller.read(f.id))!;
  await f.action({ action: "external-data", enabled: true }); await f.action({ action: "turn" });
  const view = await f.settle(); assert.equal(view.runtime.error, null, view.runtime.error ?? undefined); const tool = view.session!;
  assert.equal(f.apiCalls(), f.baselineCalls + 1); assert.equal(f.httpCalls(), 1);
  assert.equal(tool.totalRequests, before.totalRequests + 1); assert.equal(tool.stageId, "data_auto_acquisition");
  assert.equal(tool.stages.data_auto_acquisition.acceptedArtifactIds.length, 0); assert.equal(tool.pendingWorkspaceTool, undefined); assert.equal(tool.nextCallKind, "artifact_access");
  const completion = tool.attempts.at(-1)!.workspaceToolCompletion!;
  assert.equal(completion.outcome, "completed"); assert.equal(completion.receiptArtifactIds.length, 2);
  const admitted = completion.receiptArtifactIds.map(id => tool.artifacts.find(item => item.id === id)!);
  assert(admitted.every(item => item.author === "local_mechanical" && item.content.admission === "engine_observed"));
  const document = admitted.find(item => rec(item.content.record).category === "literature_document")!;
  const record = rec(document.content.record); assert.equal(record.acquisition, "injected_test_not_live"); assert.equal(record.liveRetrievalByApplication, false);
  assert.equal(record.accessLevel, "full_text"); assert.equal(JSON.parse(String(record.text)).files[0].text, fullText);
  const receipt = rec(rec(admitted.find(item => rec(item.content.record).category === "supporting_document")!.content.record).retrievalResult);
  assert.equal(rec(receipt.receipt).transportMode, "injected_test"); assert.equal(rec(receipt.receipt).liveRetrievalPerformed, false);
  assert.equal((await f.projects.read(f.id))!.retrievalClaims!.length, 1);
  await f.action({ action: "turn" }); const done = await f.settle(); assert.equal(done.runtime.error, null, done.runtime.error ?? undefined);
  assert.equal(done.session!.stageId, "data_intake_validation"); assert.equal(done.session!.stages.data_auto_acquisition.status, "accepted");
  assert.equal(f.apiCalls(), f.baselineCalls + 2); assert.equal(f.httpCalls(), 1);
  assert.equal(f.requests.at(-1)!.attempts.at(-1)!.kind, "artifact_access");
  assert(completion.receiptArtifactIds.every(id => f.requests.at(-1)!.attempts.at(-1)!.preparedInput!.readArtifactIds.includes(id)));
  const frozenContract = done.session!.artifacts.find(item => item.kind === "research_contract_bundle")!;
  assert.deepEqual(frozenContract, before.artifacts.find(item => item.id === frozenContract.id));
  assert.equal(rows(rec(frozenContract.content.claimEvidenceContract).dependencies).find(item => item.id === "TXT1")!.status, "unresolved", "Retrieval does not discharge the data dependency before actual Intake.");
  assert.deepEqual(done.session!.artifacts.find(item => item.id === document.id), document, "Scientific author admission does not rewrite downloaded evidence.");
});

test("full-text runtime: soft-band acquisition selects counted reading resources without a false failed download or extra HTTP", async t => {
  const f = await fixture(t);
  const idle = (await f.controller.read(f.id))!;
  const prior = Array.from({ length: 4000 }, (_, index) => sha(`synthetic-cost-prior:${index}`)).join("");
  await f.controller.appendEvidence(f.id, { requestId: "synthetic-cost-existing-context", inputFingerprint: fingerprintForSession(idle), content: prepareExternalEvidence({
    category: "supporting_document", title: "Synthetic distinct cost-routing context", accessLevel: "supporting_material", fileName: "synthetic-prior.txt", mediaType: "text/plain",
    observedAt: "2026-09-08T00:00:00Z", contentBase64: Buffer.from(prior).toString("base64") }) });
  const before = (await f.controller.read(f.id))!;
  assert.equal(hasForwardRuntimePolicy(before), true);
  const downloaded = String.raw`\documentclass{article}\begin{document}Synthetic only. `
    + Array.from({ length: 5700 }, (_, index) => sha(`synthetic-cost-routing:${index}`)).join("")
    + String.raw`\appendix Complete appendix.\end{document}`;
  f.setSend(async () => new Response(downloaded, { headers: { "Content-Type": "application/x-tex" } }));
  await f.action({ action: "external-data", enabled: true }); await f.action({ action: "turn" });
  const view = await f.settle(); assert.equal(view.runtime.error, null, view.runtime.error ?? undefined);
  const state = view.session!, completion = state.attempts.at(-1)!.workspaceToolCompletion!;
  assert.equal(completion.outcome, "completed"); assert.equal(completion.receiptArtifactIds.length, 1);
  const root = state.artifacts.find(item => item.id === completion.receiptArtifactIds[0])!;
  assert.equal(rec(root.content.record).error, undefined);
  assert.equal(rec(rec(root.content.record).unadmittedRetrieval).reason, FULL_TEXT_READING_ROUTE);
  const outcomes = rec(rec(root.content.record).unadmittedRetrieval).acquisitionOutcomes as Array<Record<string, unknown>>;
  assert.equal(outcomes.length, 1); assert.equal(outcomes[0].requestedId, query.query); assert.equal(outcomes[0].status, "acquired");
  const route = rec(rec(rec(root.content.record).unadmittedRetrieval).routingPolicy);
  assert(Number(route.inputBytes) > 584000 && Number(route.inputBytes) <= 1168000);
  assert.equal(route.schemaVersion, "v4-full-text-context-routing-v2");
  assert.equal(f.apiCalls(), f.baselineCalls + 1); assert.equal(f.httpCalls(), 1);
  const claim = (await f.projects.read(f.id))!.retrievalClaims!.at(-1)!;
  const raw = await f.projects.blobs.read(f.id, claim.receipt!);
  const stored = JSON.parse(raw.toString("utf8"));
  assert.equal(stored.outcome, "completed"); assert.equal(stored.error, undefined);
  assert.equal(stored.retrievalResult.receipt.observations[0].status, "acquired");
  assert.equal(JSON.parse(stored.retrievalResult.evidenceRecords[0].text).files[0].text, downloaded);

  // Passive read/restart never reads papers, reserves a request or modifies the result.
  f.runtime.dispose(); const restarted = f.create(); await restarted.runtime.read(f.id);
  assert.deepEqual(await restarted.controller.read(f.id), state);
  f.setAuthor(session => {
    const resources = validatedFullTextResources(session.artifacts); assert.equal(resources.length, 1);
    assert.equal(resources[0].files[0].text, downloaded); assert.equal(resources[0].record.readingStatus, "available_not_read");
    const request = requestFor(session); assert(request.preparedInput!.inputBytes <= 584000);
    assert(!request.preparedInput!.prompt.includes(sha("synthetic-cost-routing:42")));
    const answer = providedResearchTestResult(request);
    answer.artifacts[0].content.acquisitions = [{ dataNeedId: "D1", status: "supplied", evidenceArtifactIds: [resources[0].artifact.id], sourceIdentity: sourceUrl,
      accessLevel: "full_text", reason: "Synthetic full text acquired and available; not yet read or validated. Intake reading remains mandatory." }];
    answer.decision.evidenceIds = [resources[0].artifact.id];
    return answer;
  });
  await f.action({ action: "turn" }, restarted.runtime); const advanced = await f.settle(restarted.runtime);
  assert.equal(advanced.runtime.error, null, advanced.runtime.error ?? undefined);
  assert.equal(advanced.session!.stageId, "data_intake_validation");
  assert.equal(f.httpCalls(), 1); assert.equal(f.apiCalls(), f.baselineCalls + 2);
  assert.deepEqual(await f.projects.blobs.read(f.id, claim.receipt!), raw);
  assert.notEqual(advanced.session!.stages.data_intake_validation.status, "accepted");
  assert.deepEqual(advanced.session!.stages.data_intake_validation.acceptedArtifactIds, []);
  const reading = await restarted.controller.command(f.id, { requestId: "synthetic-bounded-reading", action: "continue" });
  const attempt = reading.attempts.find(item => item.id === reading.activeAttemptId)!;
  assert.equal(attempt.preparedInput!.responseTemplate.templateKind, "v4-full-text-reading-result-v1");
  assert(attempt.preparedInput!.prompt.includes(JSON.stringify(downloaded)));
  assert(attempt.preparedInput!.inputBytes <= 584000);
  assert.equal(attempt.preparedInput!.contextAdmission?.mode, "byte_bound_within_budget");
  assert.equal(f.httpCalls(), 1); assert.equal(f.apiCalls(), f.baselineCalls + 2);
});

test("full-text runtime: restart of an abandoned pre-HTTP claim records outcome unknown without refund or resend", async t => {
  const f = await fixture(t), pendingSession = await f.pending(), pending = pendingSession.pendingWorkspaceTool!, project = (await f.projects.read(f.id))!;
  const claimId = claimIdFor(pending), sourceScopeSha256 = readSourcePackageSeed(pendingSession.artifacts.find(item => item.id === "seed")!.content).sourceScopeSha256;
  await f.projects.update(f.id, project.revision, next => { next.retrievalClaims = [{ id: claimId, state: "claimed", workspaceTool: pending, sourceScopeSha256, checkpointFingerprint: fingerprintForSession(pendingSession) }]; });
  f.runtime.dispose(); const restarted = f.create();
  assert((await restarted.runtime.read(f.id)).session!.pendingWorkspaceTool); assert.equal(f.httpCalls(), 0);
  await f.action({ action: "resume" }, restarted.runtime); const done = await f.settle(restarted.runtime);
  assert.equal(done.runtime.error, null, done.runtime.error ?? undefined); assert.equal(done.session!.pendingWorkspaceTool, undefined);
  assert.equal(done.session!.attempts.at(-1)!.workspaceToolCompletion!.outcome, "outcome_unknown");
  assert.equal(done.session!.nextCallKind, "artifact_access"); assert.equal(f.apiCalls(), f.baselineCalls + 1); assert.equal(f.httpCalls(), 0);
  const claims = (await f.projects.read(f.id))!.retrievalClaims!; assert.equal(claims.length, 1); assert.equal(claims[0].state, "recorded");
});

test("full-text runtime: crash after root admission replays the immutable missing document without HTTP or duplicate evidence", async t => {
  const f = await fixture(t), pendingSession = await f.pending(), pending = pendingSession.pendingWorkspaceTool!, claimId = claimIdFor(pending);
  const sourceScopeSha256 = readSourcePackageSeed(pendingSession.artifacts.find(item => item.id === "seed")!.content).sourceScopeSha256;
  let project = (await f.projects.read(f.id))!;
  project = await f.projects.update(f.id, project.revision, next => { next.retrievalClaims = [{ id: claimId, state: "claimed", workspaceTool: pending, sourceScopeSha256, checkpointFingerprint: fingerprintForSession(pendingSession) }]; });
  const result = await f.retrieve({ sourceScopeSha256, queries: [query] }); assert.equal(f.httpCalls(), 1);
  const receipt = await f.projects.blobs.put(f.id, Buffer.from(JSON.stringify({ schemaVersion: "v4-workspace-tool-recorded-outcome-v1", pending, sourceScopeSha256, outcome: "completed", retrievalResult: result })));
  await f.projects.update(f.id, project.revision, next => { next.retrievalClaims![0].state = "recorded"; next.retrievalClaims![0].receipt = receipt; });
  const first = await f.controller.appendEvidence(f.id, { requestId: `retrieval:${claimId}`, inputFingerprint: fingerprintForSession(pendingSession), content: {
    schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", workspaceToolBinding: workspaceToolReceiptBinding(pending, "completed"), retrievalResult: result } }, true);
  const rootRecord = first.artifacts.at(-1)!;
  f.runtime.dispose(); const restarted = f.create(); await f.action({ action: "resume" }, restarted.runtime); const done = await f.settle(restarted.runtime);
  assert.equal(done.runtime.error, null, done.runtime.error ?? undefined); assert.equal(done.session!.pendingWorkspaceTool, undefined);
  assert.equal(done.session!.artifacts.length, first.artifacts.length + 1); assert.equal(f.apiCalls(), f.baselineCalls + 1); assert.equal(f.httpCalls(), 1);
  assert.deepEqual(done.session!.artifacts.find(item => item.id === rootRecord.id), rootRecord);
  const completion = done.session!.attempts.at(-1)!.workspaceToolCompletion!; assert.equal(completion.outcome, "completed"); assert.equal(new Set(completion.receiptArtifactIds).size, 2);
  await restarted.runtime.read(f.id); await restarted.runtime.read(f.id); assert.equal(f.httpCalls(), 1); assert.equal(f.apiCalls(), f.baselineCalls + 1);
});

test("full-text runtime: Pause aborts HTTP, retains cancellation and explicit Resume never resends", async t => {
  const f = await fixture(t), began = deferred<void>(), release = deferred<Response>();
  f.setSend(async (_url, init) => { assert(init.signal); began.resolve(); return release.promise; });
  await f.action({ action: "external-data", enabled: true }); await f.action({ action: "auto", enabled: true }); await began.promise;
  await f.runtime.action(f.id, { action: "pause" }); await f.settle();
  const paused = (await f.controller.read(f.id))!; assert.equal(paused.status, "paused"); assert(paused.pendingWorkspaceTool);
  assert.equal((await f.projects.read(f.id))!.retrievalClaims![0].state, "recorded");
  release.resolve(new Response(fullText));
  await f.action({ action: "resume" }); const done = await f.settle(); assert.equal(done.runtime.error, null, done.runtime.error ?? undefined);
  assert.equal(done.session!.attempts.at(-1)!.workspaceToolCompletion!.outcome, "cancelled"); assert.equal(done.session!.pendingWorkspaceTool, undefined);
  assert.equal(done.session!.stageId, "data_auto_acquisition"); assert.equal(done.session!.nextCallKind, "artifact_access");
  assert.equal(f.httpCalls(), 1); assert.equal(f.apiCalls(), f.baselineCalls + 1); assert.equal((await f.projects.read(f.id))!.retrievalClaims!.length, 1);
});

test("full-text runtime: exhausted four-operation allowance is not advertised and cannot authorize a tool request", async t => {
  const f = await fixture(t), project = (await f.projects.read(f.id))!;
  const oldClaims = Array.from({ length: 4 }, (_, index) => ({ id: `synthetic-older-retrieval-${index}`, state: "claimed" as const }));
  await f.projects.update(f.id, project.revision, next => { next.retrievalClaims = structuredClone(oldClaims); });
  await f.action({ action: "external-data", enabled: true });
  await f.admitCurrentPolicy();
  // Mirror the runtime's controller boundary using the current durable claim inventory.
  const currentProject = (await f.projects.read(f.id))!;
  await f.controller.command(f.id, { requestId: "exhausted-allowance-preparation", action: "continue" },
    { workspaceRetrievalBudget: workspaceRetrievalBudget(currentProject.retrievalClaims?.length ?? 0) });
  const session = (await f.controller.read(f.id))!, request = requestFor(session), prepared = request.preparedInput!;
  assert.deepEqual(prepared.workspaceRetrievalBudget, { limit: 4, used: 4, remaining: 0 });
  assert.equal(prepared.responseTemplate.workspaceToolCapability, undefined);
  assert.equal(rows(prepared.responseTemplate.workspaceToolCapabilities).length, 0);
  assert.doesNotMatch(prepared.prompt, /OPTIONAL WORKSPACE FULL-TEXT TOOL/);
  const policy = session.artifacts.findLast(item => String(rec(item.content.record).schemaVersion).startsWith("v4-workspace-full-text-policy-")); assert(policy);
  const forged = { schemaVersion: "v4-workspace-tool-request-v1", stageId: session.stageId, inputFingerprint: request.inputFingerprint,
    policyArtifactId: policy.id, policySha256: policy.sha256, tool: "arxiv_full_text", queries: [query] };
  assert.throws(() => parseWorkspaceToolRequest(JSON.stringify(forged), request), /no matching enabled engine-admitted workspace tool capability/);
  assert.equal(session.pendingWorkspaceTool, undefined);
  assert.equal(f.httpCalls(), 0); assert.equal(f.apiCalls(), f.baselineCalls);
  assert.deepEqual((await f.projects.read(f.id))!.retrievalClaims, oldClaims);
});

test("full-text runtime: exhausted four-operation allowance performs no HTTP and preserves all claims and the counted API attempt", async t => {
  const f = await fixture(t, "data_auto_acquisition", false, false, true, true), before = (await f.controller.read(f.id))!;
  assert(before.dataSupplyPolicy); assert(before.retrievalIncrementPolicy);
  // Freeze a legitimately offered request first, then exhaust the external claim inventory.
  // This exercises the backend race guard without expecting an exhausted prompt to offer a tool.
  const pending = await f.pending(); assert(pending.pendingWorkspaceTool);
  const project = (await f.projects.read(f.id))!;
  const oldClaims = Array.from({ length: 4 }, (_, index) => ({ id: `synthetic-older-retrieval-${index}`, state: "claimed" as const }));
  await f.projects.update(f.id, project.revision, next => { next.retrievalClaims = structuredClone(oldClaims); });
  await f.action({ action: "resume" }); const done = await f.settle();
  const held = done.session!; assert(held.retrievalIncrementPolicy);
  assert.equal(held.dataStageHold?.recovery, "await_retrieval_increment");
  assert.equal(done.runtime.error, held.dataStageHold.reason);
  assert.equal(held.status, "paused"); assert.equal(held.forwardOperatorPaused, true);
  assert.deepEqual(held.pendingWorkspaceTool, pending.pendingWorkspaceTool);
  assert.equal(held.attempts.at(-1)!.status, "tool_requested"); assert.equal(held.attempts.at(-1)!.workspaceToolCompletion, undefined);
  assert.deepEqual(held.attempts, pending.attempts, "The counted original request remains intact, without a false failed retrieval completion.");
  assert.deepEqual(held.artifacts, pending.artifacts, "No search/full-text receipt is fabricated while an unfunded operation is held.");
  assert.equal(held.deadlineAt, pending.deadlineAt); assert.equal(held.stages.data_auto_acquisition.startedAt, pending.stages.data_auto_acquisition.startedAt);
  assert.equal(held.stages.data_auto_acquisition.requests, pending.stages.data_auto_acquisition.requests);
  assert.deepEqual(held.stages.data_auto_acquisition.calls, pending.stages.data_auto_acquisition.calls);
  assert.equal(held.terminal, null); assert.equal(held.forwardCompletion, undefined);
  assert.equal(f.httpCalls(), 0); assert.equal(f.apiCalls(), f.baselineCalls + 1); assert.equal(done.session!.totalRequests, before.totalRequests + 1);
  const projectAfterHold = (await f.projects.read(f.id))!;
  assert.deepEqual(projectAfterHold.retrievalClaims, oldClaims); assert.equal(projectAfterHold.retrievalGrants, undefined);
  assert.equal(held.nextCallKind, "artifact_access"); assert.equal(held.stages.data_auto_acquisition.acceptedArtifactIds.length, 0);
  f.runtime.dispose(); const restarted = f.create(); const refreshed = await restarted.runtime.read(f.id);
  assert.deepEqual(refreshed.session, held); assert.deepEqual(await f.projects.read(f.id), projectAfterHold);
  assert.deepEqual((await f.projects.read(f.id))!.retrievalClaims, oldClaims); assert.equal(f.httpCalls(), 0); assert.equal(f.apiCalls(), f.baselineCalls + 1);
});

test("full-text runtime: historical exhausted four-operation allowance retains its failed receipt without HTTP or allowance renewal", async t => {
  const f = await fixture(t, "data_auto_acquisition", false, false, false, false, true), before = (await f.controller.read(f.id))!;
  assert.equal(before.retrievalIncrementPolicy, undefined); assert.equal(before.dataSourceDiscoveryPolicy, undefined);
  const pending = await f.pending(); assert(pending.pendingWorkspaceTool);
  const project = (await f.projects.read(f.id))!;
  const oldClaims = Array.from({ length: 4 }, (_, index) => ({ id: `synthetic-older-retrieval-${index}`, state: "claimed" as const }));
  await f.projects.update(f.id, project.revision, next => { next.retrievalClaims = structuredClone(oldClaims); });
  await f.action({ action: "resume" }); const done = await f.settle();
  assert.equal(done.runtime.error, null, done.runtime.error ?? undefined); assert.equal(done.session!.pendingWorkspaceTool, undefined);
  assert.equal(done.session!.dataStageHold, undefined);
  const completion = done.session!.attempts.at(-1)!.workspaceToolCompletion!;
  assert.equal(completion.outcome, "failed"); assert.equal(completion.receiptArtifactIds.length, 1);
  assert.equal(f.httpCalls(), 0); assert.equal(f.apiCalls(), f.baselineCalls + 1); assert.equal(done.session!.totalRequests, before.totalRequests + 1);
  assert.deepEqual((await f.projects.read(f.id))!.retrievalClaims, oldClaims); assert.equal(done.session!.nextCallKind, "artifact_access");
  assert.equal(done.session!.stages.data_auto_acquisition.acceptedArtifactIds.length, 0);
  assert.match(String(rec(done.session!.artifacts.find(item => item.id === completion.receiptArtifactIds[0])!.content.record).error), /four retrieval-operation allowance is exhausted/);
  f.runtime.dispose(); const restarted = f.create(); const refreshed = await restarted.runtime.read(f.id);
  assert.deepEqual(refreshed.session, done.session);
  assert.deepEqual((await f.projects.read(f.id))!.retrievalClaims, oldClaims); assert.equal(f.httpCalls(), 0); assert.equal(f.apiCalls(), f.baselineCalls + 1);
});

test("full-text runtime: disabling after planning is rejected without changing the frozen plan or dispatching HTTP", async t => {
  const f = await fixture(t), pending = await f.pending();
  await assert.rejects(f.action({ action: "external-data", enabled: false }), /cannot be turned off/);
  assert.deepEqual(await f.controller.read(f.id), pending); assert.equal(f.httpCalls(), 0);
  await f.action({ action: "resume" }); const done = await f.settle(); assert.equal(done.runtime.error, null, done.runtime.error ?? undefined);
  assert.equal(done.session!.pendingWorkspaceTool, undefined); assert.equal(done.session!.attempts.at(-1)!.workspaceToolCompletion!.outcome, "completed");
  assert(f.httpCalls() > 0); assert.equal(f.apiCalls(), f.baselineCalls + 1);
  assert(done.session!.artifacts.some(item => rec(rec(item.content.record).receiptBinding).queryId === query.id));
});

test("full-text runtime: historical hard-bound continuation retains complete download and exposes exact read-only claim download", async t => {
  const f = await fixture(t, "data_auto_acquisition", true);
  const distinctText = (prefix: string) => Array.from({ length: 4800 }, (_, index) => sha(`${prefix}:${index}`)).join("");
  const priorText = distinctText("synthetic-prior-unique-context");
  const downloadedText = String.raw`\documentclass{article}\begin{document}Synthetic large full text, not the real paper. `
    + distinctText("synthetic-new-unique-full-text") + String.raw`\appendix Complete synthetic appendix.\end{document}`;
  assert(Buffer.byteLength(priorText) >= 300 * 1024); assert(Buffer.byteLength(downloadedText) > 300 * 1024);
  const idle = (await f.controller.read(f.id))!;
  await f.controller.appendEvidence(f.id, { requestId: "synthetic-existing-context", inputFingerprint: fingerprintForSession(idle), content: prepareExternalEvidence({
    category: "supporting_document", title: "Synthetic distinct existing context", accessLevel: "supporting_material", fileName: "synthetic-prior.txt", mediaType: "text/plain",
    observedAt: "2026-09-08T00:00:00Z", contentBase64: Buffer.from(priorText).toString("base64") }) });
  f.setSend(async url => { assert.equal(url, `https://arxiv.org/src/${query.query}`); return new Response(downloadedText, { headers: { "Content-Type": "application/x-tex" } }); });
  await f.action({ action: "external-data", enabled: true }); await f.action({ action: "turn" });
  const view = await f.settle(); assert.equal(view.runtime.error, null, view.runtime.error ?? undefined); const state = view.session!;
  assert.equal(f.httpCalls(), 1); assert.equal(f.apiCalls(), f.baselineCalls + 1);
  const completion = state.attempts.at(-1)!.workspaceToolCompletion!;
  assert.equal(completion.outcome, "failed"); assert.equal(completion.receiptArtifactIds.length, 1);
  assert.equal(state.pendingWorkspaceTool, undefined); assert.equal(state.nextCallKind, "artifact_access");
  assert.equal(state.stages.data_auto_acquisition.acceptedArtifactIds.length, 0);
  const small = state.artifacts.find(item => item.id === completion.receiptArtifactIds[0])!, record = rec(small.content.record);
  assert.equal(record.category, "supporting_document"); assert.equal(record.accessLevel, "supporting_material");
  assert.equal(record.retrievalResult, undefined); assert(Buffer.byteLength(JSON.stringify(record)) < 8192);
  assert.match(String(record.error), /(?:Complete request needs|Context capacity recovery).*584000/);
  assert(!state.artifacts.some(item => rec(rec(item.content.record).receiptBinding).queryId === query.id), "No oversized downloaded document enters accepted scientific context.");
  const project = (await f.projects.read(f.id))!, claim = project.retrievalClaims!.at(-1)!;
  assert.equal(claim.state, "recorded"); assert(claim.receipt); assert.equal(project.retrievalClaims!.length, 1);
  const retainedBytes = await f.projects.blobs.read(f.id, claim.receipt), retained = JSON.parse(retainedBytes.toString("utf8"));
  assert.equal(retained.outcome, "failed"); assert.match(retained.contextNonAdmission.reason, /584000/);
  assert.equal(retained.retrievalResult.evidenceRecords.length, 1); assert.equal(retained.retrievalResult.receipt.observations[0].status, "acquired");
  assert.equal(retained.retrievalResult.receipt.dispatchedRequests, 1);
  assert.equal(JSON.parse(retained.retrievalResult.evidenceRecords[0].text).files[0].text, downloadedText);
  assert.equal(Buffer.from(retained.retrievalResult.evidenceRecords[0].sourcePackage.files[0].contentBase64, "base64").toString("utf8"), downloadedText);
  const descriptor = rec(record.unadmittedRetrieval);
  assert.equal(descriptor.claimId, claim.id); assert.equal(descriptor.resultSha256, sha(JSON.stringify(retained.retrievalResult)));
  assert.equal(descriptor.resultBytes, Buffer.byteLength(JSON.stringify(retained.retrievalResult)));
  assert.deepEqual(descriptor.storedOutcomeBlob, claim.receipt);

  // Restart/passive read must preserve the saved failure boundary, never retry its successful download.
  f.runtime.dispose(); const restarted = f.create(); const refreshed = await restarted.runtime.read(f.id);
  assert.equal(refreshed.session!.nextCallKind, "artifact_access"); assert.equal(f.httpCalls(), 1); assert.equal(f.apiCalls(), f.baselineCalls + 1);
  const waiting = await restarted.controller.command(f.id, { requestId: "prepare-after-context-nonadmission", action: "continue" });
  assert(waiting.activeAttemptId); const attempt = waiting.attempts.find(item => item.id === waiting.activeAttemptId)!;
  assert.equal(attempt.kind, "artifact_access"); assert.equal(attempt.status, "waiting_manual"); assert(attempt.preparedInput);
  assert(attempt.preparedInput.inputBytes <= 584_000); assert(attempt.preparedInput.readArtifactIds.includes(small.id));
  assert(!attempt.preparedInput.prompt.includes(sha("synthetic-new-unique-full-text:42")), "Downloaded-but-unadmitted original must not be marked read by continuation.");
  assert.equal(f.httpCalls(), 1); assert.equal(f.apiCalls(), f.baselineCalls + 1);

  // The new route is the actual router against this exact retained claim, not a path-resolving test stub.
  const app = express(); app.use("/api/v4/workspace/projects", createOriginalWorkspaceRouter(restarted.runtime));
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const beforeRead = { session: await restarted.controller.read(f.id), project: await f.projects.read(f.id) };
  const download = await fetch(`${origin}${String(descriptor.receiptDownloadUrl)}`);
  assert.equal(download.status, 200); assert.match(download.headers.get("content-type") ?? "", /application\/json/);
  assert.equal(download.headers.get("cache-control"), "no-store"); assert.equal(download.headers.get("x-content-type-options"), "nosniff");
  assert.match(download.headers.get("content-disposition") ?? "", /attachment; filename="retrieval-receipt.json"/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), retainedBytes, "Download returns the full hash-verified original blob, not its small context descriptor.");
  const base = `${origin}/api/v4/workspace/projects`;
  for (const url of [
    `${base}/${f.id}/retrieval-receipts/${encodeURIComponent(`${claim.id}-wrong`)}`,
    `${base}/v4-00000000-0000-0000-0000-000000000000/retrieval-receipts/${encodeURIComponent(claim.id)}`,
    `${base}/${f.id}/retrieval-receipts/${encodeURIComponent("../../outside.json")}`,
  ]) { const response = await fetch(url); assert.equal(response.status, 404); await response.arrayBuffer(); }
  const invalid = await fetch(`${base}/not-a-project/retrieval-receipts/${encodeURIComponent(claim.id)}`); assert.equal(invalid.status, 400); await invalid.arrayBuffer();
  const write = await fetch(`${origin}${String(descriptor.receiptDownloadUrl)}`, { method: "POST" }); assert.equal(write.status, 404); await write.arrayBuffer();
  assert.deepEqual({ session: await restarted.controller.read(f.id), project: await f.projects.read(f.id) }, beforeRead, "Successful/failed reads and unsupported writes cannot mutate the task or claim.");
  assert.equal(f.httpCalls(), 1); assert.equal(f.apiCalls(), f.baselineCalls + 1);
  assert.deepEqual(await f.projects.blobs.read(f.id, claim.receipt), retainedBytes);
});
