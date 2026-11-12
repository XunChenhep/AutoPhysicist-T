import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { captureDataIntakeRepairSnapshot, readDataIntakeRepairSnapshot } from "../src/services/dataIntakeRepairRecovery.js";
import { CanonicalRepairNoChangeError } from "../src/services/repairReceiptPayload.js";
import { OrchestratorService, buildResearchIdeaSemanticSignature, buildResearchTargetScientificIdentityProjection,
  buildResearchTargetScientificIdentityHash, buildResearchTargetNoveltySignature } from "../src/services/orchestrator.js";
import { mergeMonotonicWorkflowCounters, normalizeWorkflow } from "../src/services/storage.js";
import type { ResearchIdea, ResearchRepairPacket, ResearchSession, ResearchWorkflowGenerationRunState } from "../src/types.js";

const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
type Context = { after: (callback: () => Promise<void>) => void };
interface Internals {
  recordDataIntakeNoChangeDecision(session: ResearchSession, run: ResearchWorkflowGenerationRunState,
    attempted: Pick<ResearchRepairPacket, "repairId" | "packetSha256"> | undefined, error: Error, modelId?: string): Promise<void>;
  handlePendingValidationGateDecision(session: ResearchSession, models: never[], model: string, input: string, explicit?: boolean): Promise<ResearchSession>;
  loadExactCanonicalRepairPacket(session: ResearchSession): Promise<ResearchRepairPacket>;
  writeCanonicalRepairPacketFile(session: ResearchSession, packet: ResearchRepairPacket): Promise<void>;
  retryWorkflowStage(session: ResearchSession): Promise<ResearchSession>;
  updateGenerationRunSession(sessionId: string, runId: string,
    updater: (session: ResearchSession, run: ResearchWorkflowGenerationRunState) => Promise<void>): Promise<ResearchSession | null>;
  runWorkflowGenerationInBackgroundWithoutRepairRollback(sessionId: string, runId: string, models: unknown[], kind: string): Promise<void>;
  recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
  getSelectedWorkflowIdea(): unknown;
  getIdeaWorkflowModelPools(): unknown;
  generateApiDataAutoAcquisitionArtifact(): Promise<never>;
  activateCanonicalRepairPacket(session: ResearchSession, input: Record<string, unknown>): Promise<ResearchRepairPacket>;
  executeStructuredValidationRepairRoute(session: ResearchSession, models: never[], model: string,
    route: string, context: string): Promise<ResearchSession>;
  assertReadableWorkflowArtifactTriple(): Promise<void>;
  loadValidatedNoveltyAuthorityForResearchTarget(): Promise<Record<string, unknown>>;
  generateApiResearchTargetContractMarkdown(): Promise<never>;
}

async function fixture(t: Context) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-div-nochange-"));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^autophysicist-div-nochange-/);
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await fs.rm(root, { recursive: true, force: true, maxRetries: 0 }); return; }
      catch (error) {
        if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        if (attempt === 2) { console.warn(`Retained locked test directory: ${root}`); return; }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  });
  const paths: Record<string, string> = {};
  for (const name of ["target", "cec", "need", "contract", "intake", "acquisition", "manifest", "uploads", "numeric.csv", "raw.bin", "raw.txt"]) {
    const file = path.join(root, name);
    await fs.writeFile(file, name.endsWith(".bin") ? Buffer.from([0, 255, 128, 9]) : `exact ${name}\n`);
    paths[name] = file;
  }
  const session = {
    id: "isolated-div", workspacePath: root, autoResearchEnabled: false, messages: [], activity: [], documents: [],
    workflow: normalizeWorkflow({
      stage: "data_intake_validation", selectedIdeaId: "idea-one", activeResearchTargetSignature: "target-one", researchTargetAcceptanceId: "epoch-one",
      researchTargetContractJsonPath: paths.target, claimEvidenceContractJsonPath: paths.cec,
      dataNeedCheckJsonPath: paths.need, dataContractJsonPath: paths.contract,
      dataNeedCheck: { id: "need", inputs: [{ id: "D3", status: "requires_api_acquisition" }] },
      claimEvidenceContract: { id: "cec", claims: [{ id: "C1", claim: "Unchanged claim" }] },
      dataIntakeValidation: { id: "failed-div", status: "blocked_missing_required_data", declaredScopeReady: false,
        loadBearingInputsReady: false, summary: "D3 exact numeric table is unavailable.", issues: ["D3 must not be invented."],
        unresolvedDataNeedIds: ["D3"], acceptedDataNeedIds: ["D1"], validationRecords: [] },
      dataIntakeValidationJsonPath: paths.intake,
      dataAutoAcquisition: { id: "acquisition", unresolvedDataNeeds: ["D3"] }, dataAutoAcquisitionJsonPath: paths.acquisition,
      dataAutoAcquisitionCsvPaths: [paths["numeric.csv"]], dataAutoAcquisitionRawPaths: [paths["raw.bin"]],
      dataAutoAcquisitionFetchManifestPath: paths.manifest,
      dataAutoAcquisitionFetchManifest: { id: "external-data-isolated-div", files: [{ dataNeedId: "D1", status: "saved",
        filePath: paths["raw.bin"], textRepresentationPath: paths["raw.txt"] }] },
      dataUploadManifest: { id: "uploads", uploads: [], readyForNextStage: false, missingRequired: ["D3"] }, dataUploadManifestPath: paths.uploads,
      dataIntakeReacquisitionRounds: 1, dataAutoAcquisitionAttemptCount: 2, validationGateRepairRounds: { data_intake_validation: 0 },
    } as unknown as ResearchSession["workflow"]),
  } as ResearchSession;
  const before = structuredClone(session.workflow);
  const descriptor = await captureDataIntakeRepairSnapshot(session, "repair-one");
  assert.ok(descriptor);
  const packetWithoutHash = {
    schemaVersion: "autophysicist-repair-packet-v1", repairId: "repair-one", sourceGateId: "data_intake_validation",
    sourceGateLabel: "Data Intake Validation", targetRoute: "Data Auto Acquisition", targetStage: "data_auto_acquisition",
    mode: "automatic", attempt: 1, maxAttempts: 1, summary: before.dataIntakeValidation!.summary,
    issues: [{ id: "I1", text: "D3 must not be invented." }], verdictArtifacts: [], dataIntakeContinuationSnapshot: descriptor,
    createdAt: "2026-09-07T00:00:00.000Z",
  } as const;
  const packet = { ...packetWithoutHash, status: "active", updatedAt: packetWithoutHash.createdAt,
    packetSha256: hash(JSON.stringify(packetWithoutHash)) } as unknown as ResearchRepairPacket;
  session.workflow.activeRepairPacket = packet;
  session.workflow.stage = "data_auto_acquisition";
  // The real structured upstream route clears these accepted data pointers.
  session.workflow.dataAutoAcquisition = undefined;
  session.workflow.dataAutoAcquisitionJsonPath = undefined;
  session.workflow.dataAutoAcquisitionCsvPaths = [];
  session.workflow.dataAutoAcquisitionRawPaths = [];
  session.workflow.dataAutoAcquisitionFetchManifest = undefined;
  session.workflow.dataAutoAcquisitionFetchManifestPath = undefined;
  session.workflow.dataIntakeValidation = undefined;
  session.workflow.dataIntakeValidationJsonPath = undefined;
  session.workflow.generationRun = { id: "attempt-run", kind: "data_auto_acquisition", status: "stopped", activity: "paused",
    participantModelIds: [], startedAt: "2026-09-07T00:01:00.000Z", updatedAt: "2026-09-07T00:02:00.000Z", finishedAt: "2026-09-07T00:02:00.000Z" };
  const trace: string[] = [];
  const written: ResearchRepairPacket[] = [];
  let persistedWorkflow = structuredClone(session.workflow);
  const persistBeforeRoute = () => { persistedWorkflow = structuredClone(session.workflow); };
  const service = new OrchestratorService({
    loadSettings: async () => ({ workspacePath: root }), getSession: async () => session,
    runSessionMutation: async (_id: string, callback: () => Promise<unknown>) => callback(),
    saveSession: async (value: ResearchSession) => {
      value.workflow = normalizeWorkflow(mergeMonotonicWorkflowCounters(persistedWorkflow, value.workflow));
      persistedWorkflow = structuredClone(value.workflow);
      Object.assign(session, value); return session;
    },
    appendMessage: (value: ResearchSession, message: ResearchSession["messages"][number]) => value.messages.push(message),
    appendActivity: (value: ResearchSession, entry: ResearchSession["activity"][number]) => value.activity.push(entry),
    logMessageActivity: () => undefined,
  } as never, {} as never, {} as never, {
    get: () => ({ signal: new AbortController().signal, touchHeartbeat() {}, touchProgress() {},
      snapshot: () => ({ totalTimeoutMs: 60_000, noProgressDeadlineAt: null, aborted: false }) }),
    release() {},
  } as never);
  const internal = service as unknown as Internals;
  internal.loadExactCanonicalRepairPacket = async () => packet;
  internal.writeCanonicalRepairPacketFile = async (_value, changed) => { written.push(structuredClone(changed)); };
  internal.retryWorkflowStage = async (value) => { trace.push(value.workflow.stage); return value; };
  const record = () => internal.recordDataIntakeNoChangeDecision(session, session.workflow.generationRun!, packet, new CanonicalRepairNoChangeError());
  return { root, paths, session, before, packet, internal, record, trace, written, persistBeforeRoute };
}

test("real typed no-change creates a durable 0/1 decision, not an accepted receipt or an exhausted budget", async (t) => {
  const { session, record, packet } = await fixture(t);
  await record();
  const decision = session.workflow.pendingValidationGateDecision!;
  assert.equal(decision.automaticRepairRounds, 0);
  assert.equal(decision.noEffectiveChange?.repairId, packet.repairId);
  assert.equal(decision.inlineVerdictJson?.declaredScopeReady, false);
  const recovered = normalizeWorkflow(JSON.parse(JSON.stringify(session.workflow)));
  assert.deepEqual(recovered.pendingValidationGateDecision, decision);
  assert.equal(recovered.activeRepairReceipt, undefined);
  assert.equal(recovered.validationGateRepairRounds?.data_intake_validation, 0);
  assert.match(session.messages.at(-1)!.content, /Auto Research is paused/);
  assert.doesNotMatch(session.messages.at(-1)!.content, /budget was exhausted|exhausted automatic/);
});

for (const input of ["continue", "1"]) test(`explicit ${input} restores exact data bindings and carries the nonpass without spending any round`, async (t) => {
  const { session, before, record, internal, trace, written } = await fixture(t);
  await record();
  const stopped = structuredClone(session.workflow);
  await internal.handlePendingValidationGateDecision(session, [], "offline", input, true);
  assert.deepEqual(trace, ["plan_selection"]);
  assert.equal(session.autoResearchEnabled, false);
  assert.deepEqual(session.workflow.dataIntakeValidation, before.dataIntakeValidation);
  assert.deepEqual(session.workflow.dataAutoAcquisitionFetchManifest, before.dataAutoAcquisitionFetchManifest);
  assert.deepEqual(session.workflow.dataAutoAcquisitionRawPaths, before.dataAutoAcquisitionRawPaths);
  assert.deepEqual(session.workflow.dataAutoAcquisitionCsvPaths, before.dataAutoAcquisitionCsvPaths);
  assert.equal(session.workflow.dataUploadManifest!.readyForNextStage, false);
  assert.equal(session.workflow.validationGateRepairRounds?.data_intake_validation, 0);
  assert.equal(session.workflow.dataIntakeReacquisitionRounds, 1);
  assert.equal(session.workflow.dataAutoAcquisitionAttemptCount, 2);
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
  assert.equal(session.workflow.activeRepairPacket, undefined);
  assert.equal(written.at(-1)!.status, "superseded");
  assert.ok(session.workflow.carriedCaveats?.some((value) => value.includes("D3 must not be invented.") && value.includes("not an exhausted budget")));
  const staleMerged = mergeMonotonicWorkflowCounters(session.workflow, stopped);
  assert.equal(staleMerged.pendingValidationGateDecision, undefined);
  assert.equal(staleMerged.validationGateRepairRounds?.data_intake_validation, 0);
});

for (const input of ["rerun", "2"]) test(`explicit ${input} retries the same packet and invalidates the old decision`, async (t) => {
  const { session, packet, record, internal, trace } = await fixture(t);
  await record();
  const old = structuredClone(session.workflow.pendingValidationGateDecision!);
  await internal.handlePendingValidationGateDecision(session, [], "offline", input, true);
  assert.deepEqual(trace, ["data_auto_acquisition"]);
  assert.equal(session.workflow.activeRepairPacket?.repairId, packet.repairId);
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
  assert.equal(session.workflow.validationGateRepairRounds?.data_intake_validation, 0);
  session.workflow.generationRun = { ...session.workflow.generationRun!, id: "new-run", finishedAt: "2026-09-07T00:03:00.000Z" };
  await record();
  assert.equal(session.workflow.pendingValidationGateDecision?.noEffectiveChange?.runId, "new-run");
  assert.notEqual(session.workflow.pendingValidationGateDecision?.noEffectiveChange?.recordedAt, old.noEffectiveChange!.recordedAt);
});

for (const [input, explicit] of [["continue", false], ["1", false], ["rerun", false], ["unknown", true]] as const) {
  test(`Auto/non-control ${input}/${explicit} cannot waive or retry the pending repair`, async (t) => {
    const { session, record, internal, trace } = await fixture(t);
    await record(); session.autoResearchEnabled = true;
    const before = structuredClone(session.workflow);
    await internal.handlePendingValidationGateDecision(session, [], "offline", input, explicit);
    assert.deepEqual(trace, []); assert.equal(session.autoResearchEnabled, false);
    assert.deepEqual(session.workflow.pendingValidationGateDecision, before.pendingValidationGateDecision);
    assert.equal(session.workflow.validationGateRepairRounds?.data_intake_validation, 0);
    assert.equal(session.workflow.dataIntakeValidation, undefined);
  });
}

for (const mismatch of ["run", "packet", "snapshot", "authority", "raw"]) test(`${mismatch} drift refuses recovery without partial binding restoration`, async (t) => {
  const { session, packet, paths, record, internal, trace } = await fixture(t);
  await record();
  if (mismatch === "run") session.workflow.generationRun!.id = "late-run";
  if (mismatch === "packet") session.workflow.activeRepairPacket = { ...packet, repairId: "other-packet" };
  if (mismatch === "snapshot") await fs.appendFile(packet.dataIntakeContinuationSnapshot!.path, " ");
  if (mismatch === "authority") session.workflow.researchTargetAcceptanceId = "new-target";
  if (mismatch === "raw") await fs.writeFile(paths["raw.bin"], Buffer.from([8, 9]));
  await internal.handlePendingValidationGateDecision(session, [], "offline", "continue", true);
  assert.deepEqual(trace, []); assert.equal(session.workflow.dataAutoAcquisition, undefined);
  assert.equal(session.workflow.dataIntakeValidation, undefined);
  assert.ok(session.workflow.pendingValidationGateDecision);
  assert.equal(session.workflow.validationGateRepairRounds?.data_intake_validation, 0);
});

test("untyped failures, other gates and mismatched attempted packets do not mint a recovery control", async (t) => {
  const { session, packet, internal } = await fixture(t);
  const run = session.workflow.generationRun!;
  await internal.recordDataIntakeNoChangeDecision(session, run, packet, new Error("unchanged"));
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
  await internal.recordDataIntakeNoChangeDecision(session, run, { ...packet, repairId: "old" }, new CanonicalRepairNoChangeError());
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
  session.workflow.activeRepairPacket = { ...packet, sourceGateId: "novelty_context_check" };
  await internal.recordDataIntakeNoChangeDecision(session, run, packet, new CanonicalRepairNoChangeError());
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
});

test("late/stopped generation updates cannot install a decision or alter evidence", async (t) => {
  const { session, packet, internal } = await fixture(t);
  let callbacks = 0;
  const callback = async (value: ResearchSession, run: ResearchWorkflowGenerationRunState) => {
    callbacks++; await internal.recordDataIntakeNoChangeDecision(value, run, packet, new CanonicalRepairNoChangeError());
  };
  assert.equal(await internal.updateGenerationRunSession(session.id, "older-run", callback), null);
  assert.equal(await internal.updateGenerationRunSession(session.id, session.workflow.generationRun!.id, callback), null);
  assert.equal(callbacks, 0); assert.equal(session.workflow.pendingValidationGateDecision, undefined);
});

test("the handoff snapshot rejects path escape and a different contract before any restore", async (t) => {
  const { session, packet } = await fixture(t);
  session.workflow.dataContractJsonPath = "a-different-contract";
  await assert.rejects(readDataIntakeRepairSnapshot(session, packet), /authority changed/);
  await assert.rejects(readDataIntakeRepairSnapshot(session, { ...packet,
    dataIntakeContinuationSnapshot: { ...packet.dataIntakeContinuationSnapshot!, path: path.join(session.workspacePath!, "..") } }), /outside.*workspace|not a regular file/);
});

test("the production background catch turns one actual typed API result into an explicit recovery pause", async (t) => {
  const { session, internal, packet } = await fixture(t);
  session.autoResearchEnabled = true;
  session.workflow.generationRun = { ...session.workflow.generationRun!, status: "running", finishedAt: undefined };
  internal.recoverKnownWorkflowArtifactPaths = async () => false;
  internal.getSelectedWorkflowIdea = () => ({ id: "idea-one", title: "Exact original target" });
  internal.getIdeaWorkflowModelPools = () => ({ chair: { id: "offline" } });
  let apiCalls = 0;
  internal.generateApiDataAutoAcquisitionArtifact = async () => { apiCalls++; throw new CanonicalRepairNoChangeError(); };
  await internal.runWorkflowGenerationInBackgroundWithoutRepairRollback(session.id, session.workflow.generationRun.id, [{ id: "offline" }], "data_auto_acquisition");
  assert.equal(apiCalls, 1);
  assert.equal(session.workflow.generationRun.status, "stopped");
  assert.equal(session.workflow.pendingValidationGateDecision?.noEffectiveChange?.repairId, packet.repairId);
  assert.equal(session.workflow.pendingValidationGateDecision?.automaticRepairRounds, 0);
  assert.equal(session.autoResearchEnabled, false);
  assert.ok(session.activity.some((entry) => entry.summary.startsWith("Auto research disabled.")));
  assert.equal(session.workflow.activeRepairReceipt, undefined);
});

test("real packet activation freezes the original data handoff and its hash survives disk recovery", async (t) => {
  const { session, before, internal, paths } = await fixture(t);
  session.workflow = normalizeWorkflow(structuredClone(before));
  const production = OrchestratorService.prototype as unknown as Internals;
  internal.loadExactCanonicalRepairPacket = production.loadExactCanonicalRepairPacket.bind(internal);
  internal.writeCanonicalRepairPacketFile = production.writeCanonicalRepairPacketFile.bind(internal);
  const packet = await internal.activateCanonicalRepairPacket(session, {
    sourceGateId: "data_intake_validation", sourceGateLabel: "Data Intake Validation",
    targetRoute: "Data Auto Acquisition", targetStage: "data_auto_acquisition", mode: "automatic", attempt: 1,
    summary: before.dataIntakeValidation!.summary, issues: before.dataIntakeValidation!.issues,
    artifactPaths: [paths.intake, paths.uploads],
  });
  assert.ok(packet.dataIntakeContinuationSnapshot);
  const exact = await internal.loadExactCanonicalRepairPacket(session);
  const { status, updatedAt, packetSha256, ...identity } = exact;
  assert.equal(status, "active"); assert.ok(updatedAt);
  assert.equal(hash(JSON.stringify(identity)), packetSha256);
  // A disk JSON round trip omits only JavaScript undefined fields; no authored JSON field changes.
  assert.deepEqual((await readDataIntakeRepairSnapshot(session, exact)).dataBindings.dataIntakeValidation, JSON.parse(JSON.stringify(before.dataIntakeValidation)));
  assert.equal(session.workflow.validationGateRepairRounds?.data_intake_validation, 0);
});

test("spent candidate rotation messaging does not misrepresent scientific-gate continuation", async () => {
  const source = await fs.readFile(new URL("../src/services/orchestrator.ts", import.meta.url), "utf8");
  const annotation = source.slice(source.indexOf("function buildDataIntakeReacquisitionAnnotation("),
    source.indexOf("export function completedProgramDataPreparationSupersedesTransportValidationCheckpoint("));
  assert.match(annotation, /the recorded verdict follows normal validation-gate routing/);
  assert.match(annotation, /rotation budget alone does not authorize Derivation Plan or exhaust the scientific repair budget/);
  assert.doesNotMatch(annotation, /continuing forward with the recorded verdict/);
});

async function rcFixture(t: Context, continued?: ResearchSession["workflow"]["continuedValidationGateIds"]) {
  const base = await fixture(t);
  const { session, paths, internal } = base;
  session.workflow = normalizeWorkflow(structuredClone(base.before));
  const sourceUploadPath = `${base.root}-uploaded-source.tex`;
  await fs.writeFile(sourceUploadPath, "Exact original uploaded source bytes.\n", { flag: "wx" });
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(sourceUploadPath)), path.resolve(os.tmpdir()));
    assert.match(path.basename(sourceUploadPath), /^autophysicist-div-nochange-.*-uploaded-source\.tex$/);
    await fs.unlink(sourceUploadPath).catch(error => { if (error.code !== "ENOENT") throw error; });
  });
  session.documents = [{ id: "doc-one", name: "Original source.tex", mimeType: "text/plain", fileType: "source",
    uploadedAt: "2026-09-07T00:00:00.000Z", pageCount: 0, charCount: 38, pdfPath: "", textPath: sourceUploadPath,
    sourceTexPath: sourceUploadPath, sourceResolution: "uploaded_source", excerpt: "Exact original excerpt" },
  { id: "doc-two", name: "Second source", mimeType: "text/plain", uploadedAt: "2026-09-07T00:00:00.000Z",
    pageCount: 0, charCount: 20, pdfPath: "", textPath: "", excerpt: "Exact fallback source" }];
  session.workflow.sourcePromptPolicyVersion = "v2";
  session.workflow.documentSummary = "Exact accepted source context";
  const target = {
    selectedIdeaId: "idea-one", physicalSystem: "Exact system", regime: "Finite temperature",
    researchQuestion: "Is the conditional observable identifiable?", primaryObservableOrEstimand: "Exact observable",
    noveltyDeltaOverSource: "A bounded conditional test", allowedClaims: ["Conditional result only"], forbiddenClaims: ["Unvalidated holdout"],
    mainDeliverable: "A bounded prediction", minimalPublishableProject: "Independent conditional validation", journalTargetClass: "specialized_article",
    loadBearingFeasibilityVerdict: "fragile", loadBearingFeasibilityRationale: "D3 requires accessible original data.",
    minimumPublishableDependencyGraph: { criticalPath: ["D3"], nodes: [{ id: "D3", kind: "data", description: "Original data",
      authorityStatus: "requires_external_data", authorityOrEvidenceRoute: "Author dataset", failureConsequence: "No holdout claim" }] },
  };
  const projection = buildResearchTargetScientificIdentityProjection(target);
  const idea = { id: "idea-one", title: "Exact original idea", summary: "Exact summary", scientificTargetIdentityProjection: projection,
    loadBearingFeasibility: { centralDeliverable: target.mainDeliverable, dependencies: [{ id: "D3", description: "Original data",
      role: "load_bearing", authorityStatus: "requires_external_data", evidenceRoute: "Author dataset", failureConsequence: "No holdout claim" }],
      verdict: "fragile", rationale: target.loadBearingFeasibilityRationale }, references: [], aiScores: [] } as unknown as ResearchIdea;
  session.workflow.ideas = [idea];
  session.workflow.ideaSelectionContract = {
    schemaVersion: "autophysicist-idea-selection-v2", selectionMode: "single", selectedIdeaId: idea.id, selectedIdeaTitle: idea.title,
    constituentIdeaIds: [idea.id], constituents: [{ ideaId: idea.id, ideaTitle: idea.title,
      ideaSemanticSignature: buildResearchIdeaSemanticSignature(idea), contribution: "One conditional test", noveltyStatus: "provisionally_novel",
      standaloneRecommendation: "advance", synthesisEligibility: "constituent_eligible", evidenceAnchorIdentifiers: [], riskAdvisories: [],
      prohibitedOverclaims: [], unresolvedObligations: [], remainingRisk: "D3 remains unavailable" }],
    synergyIncrement: "Single target", minimalSufficiencyRationale: "Conditional", antiBundlingRationale: "Single target",
    journalLevelPotential: "journal_candidate", consolidatedNoveltyBoundary: "Bounded metadata", requiresConsolidatedNoveltyRecheck: false,
    selectionRationale: "Original API decision",
  };
  session.workflow.ideaLedger = [{ id: "idea-ledger", ideaId: idea.id, title: idea.title, explanation: "Bounded screening",
    status: "prior_art_passed", createdAt: "2026-09-07T00:00:00.000Z" }];
  Object.assign(session.workflow, {
    activeResearchTargetTitle: "Exact accepted Target title", activeResearchTargetSummary: "Exact accepted Target summary",
    activeResearchTargetSemanticProjection: projection, activeResearchTargetScientificIdentityHash: buildResearchTargetScientificIdentityHash(target),
    activeResearchTargetSignature: buildResearchTargetNoveltySignature(target, session.workflow.ideaSelectionContract),
    activeResearchTargetSemanticSignature: "exact-artifact-signature", activeResearchTargetUsesSelectionCompanionBindings: true,
    researchTargetAcceptanceId: "epoch-one", researchTargetNoveltyCheckedSignature: "exact-checked-signature",
    researchTargetNoveltyCheckRequired: false, researchTargetNoveltyRepairRequired: false,
    noveltyContextRouteRetryRequired: false, publicationViabilityRouteRetryRequired: false,
    selectedIdeaLiteratureCompletedForIdeaId: idea.id,
    researchTargetContractPath: paths.target, researchTargetContractMarkdownPath: paths.target,
    claimEvidenceContractPath: paths.cec, claimEvidenceContractMarkdownPath: paths.cec,
    dataNeedCheckPath: paths.need, dataNeedCheckMarkdownPath: paths.need, dataContractPath: paths.contract, dataContractMarkdownPath: paths.contract,
    ideaReportJsonPath: paths.target, ideaReportPath: paths.target, noveltyContextCheckJsonPath: paths.cec,
    noveltyContextCheckMarkdownPath: paths.cec, noveltyContextCheckPath: paths.cec,
    carriedCaveats: ["Exact prior Data Contract caveat"], continuedValidationGateIds: ["data_contract"],
    dataAutoAcquisitionAttemptCount: 2, dataAutoAcquisitionDowngradeCount: 1, dataIntakeReacquisitionRounds: 1,
    validationGateRepairRounds: { data_intake_validation: 0, novelty_context_check: 1, data_contract: 1 },
  });
  if (continued) session.workflow.continuedValidationGateIds = continued;
  session.workflow = normalizeWorkflow(session.workflow);
  const before = structuredClone(session.workflow);
  const production = OrchestratorService.prototype as unknown as Internals;
  internal.loadExactCanonicalRepairPacket = production.loadExactCanonicalRepairPacket.bind(internal);
  internal.writeCanonicalRepairPacketFile = production.writeCanonicalRepairPacketFile.bind(internal);
  const packet = await internal.activateCanonicalRepairPacket(session, {
    sourceGateId: "data_intake_validation", sourceGateLabel: "Data Intake Validation", targetRoute: "Research Contract",
    targetStage: "idea_selected", mode: "automatic", attempt: 1, summary: before.dataIntakeValidation!.summary,
    issues: before.dataIntakeValidation!.issues, artifactPaths: [paths.intake, paths.uploads],
  });
  assert.equal(packet.dataIntakeContinuationSnapshot?.schemaVersion, "data-intake-repair-continuation-v2");
  base.persistBeforeRoute();
  await internal.executeStructuredValidationRepairRoute(session, [], "offline", "Research Contract", "Exact original DIV repair context");
  base.trace.length = 0;
  session.workflow.generationRun = { id: "rc-run", kind: "research_target_contract", status: "stopped", activity: "paused",
    participantModelIds: [], startedAt: "2026-09-07T00:01:00.000Z", updatedAt: "2026-09-07T00:02:00.000Z", finishedAt: "2026-09-07T00:02:00.000Z" };
  const record = () => internal.recordDataIntakeNoChangeDecision(session, session.workflow.generationRun!, packet, new CanonicalRepairNoChangeError());
  return { ...base, before, packet, record, sourceUploadPath };
}

test("production RC reset plus typed unchanged restores the exact accepted authority after restart and explicit continue", async (t) => {
  const { session, before, packet, internal, record, trace } = await rcFixture(t);
  assert.equal(session.workflow.researchTargetContractJsonPath, undefined);
  assert.equal(session.workflow.claimEvidenceContract, undefined);
  assert.equal(session.workflow.dataNeedCheck, undefined);
  assert.equal(session.workflow.activeResearchTargetSignature, before.activeResearchTargetSignature);
  const invalidatedExecutionEpoch = session.workflow.programExecutionEpoch;
  await record();
  assert.ok(session.workflow.pendingValidationGateDecision?.noEffectiveChange);
  session.workflow = normalizeWorkflow(JSON.parse(JSON.stringify(session.workflow)));
  // Existing completed attempts may increase, but may never be rolled back.
  session.workflow.dataAutoAcquisitionAttemptCount = 3;
  await internal.handlePendingValidationGateDecision(session, [], "offline", "continue", true);
  assert.deepEqual(trace, ["plan_selection"]);
  const snapshot = JSON.parse(await fs.readFile(packet.dataIntakeContinuationSnapshot!.path, "utf8"));
  for (const [key, value] of Object.entries(snapshot.rcInvalidation.authorityBindings)) {
    if (["carriedCaveats", "carriedCaveatRecords", "continuedValidationGateIds"].includes(key)) continue;
    // Disk JSON omits undefined object members; every saved scientific value is exact.
    assert.deepEqual(JSON.parse(JSON.stringify(session.workflow[key as keyof typeof session.workflow])), value, key);
  }
  assert.deepEqual(session.workflow.dataIntakeValidation, before.dataIntakeValidation);
  assert.deepEqual(session.workflow.dataAutoAcquisitionFetchManifest, before.dataAutoAcquisitionFetchManifest);
  assert.deepEqual(session.workflow.dataAutoAcquisitionRawPaths, before.dataAutoAcquisitionRawPaths);
  assert.deepEqual(session.workflow.dataAutoAcquisitionCsvPaths, before.dataAutoAcquisitionCsvPaths);
  assert.equal(session.workflow.researchTargetRepairContext, undefined);
  assert.equal(session.workflow.researchTargetAcceptanceId, "epoch-one");
  assert.equal(session.workflow.activeResearchTargetTitle, before.activeResearchTargetTitle);
  assert.equal(session.workflow.researchTargetNoveltyCheckedSignature, before.researchTargetNoveltyCheckedSignature);
  assert.deepEqual(session.workflow.validationGateRepairRounds, before.validationGateRepairRounds);
  assert.equal(session.workflow.dataAutoAcquisitionAttemptCount, 3);
  assert.equal(session.workflow.dataAutoAcquisitionDowngradeCount, 1);
  assert.equal(session.workflow.dataIntakeReacquisitionRounds, 1);
  assert.equal(session.workflow.activeRepairReceipt, undefined);
  assert.equal(session.workflow.activeRepairPacket, undefined);
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
  assert.ok(session.workflow.carriedCaveats!.includes("Exact prior Data Contract caveat"));
  assert.ok(session.workflow.carriedCaveats!.some(value => value.includes("D3 must not be invented.")));
  assert.ok(session.workflow.continuedValidationGateIds!.includes("data_contract"));
  assert.equal(session.autoResearchEnabled, false);
  assert.equal(session.workflow.programExecutionEpoch, invalidatedExecutionEpoch, "Never roll back an execution fencing epoch.");
  for (const file of snapshot.files) {
    const current = await fs.readFile(file.path);
    assert.equal(current.length, file.byteSize);
    assert.equal(hash(current), file.sha256, "Recovery only rebinds unchanged immutable artifacts.");
  }
});

test("production RC background catch recognizes typed unchanged without authoring a replacement or receipt", async (t) => {
  const { session, internal, packet } = await rcFixture(t);
  session.autoResearchEnabled = true;
  session.workflow.generationRun = { ...session.workflow.generationRun!, status: "running", finishedAt: undefined };
  internal.recoverKnownWorkflowArtifactPaths = async () => false;
  internal.assertReadableWorkflowArtifactTriple = async () => undefined;
  internal.loadValidatedNoveltyAuthorityForResearchTarget = async () => ({});
  internal.getIdeaWorkflowModelPools = () => ({ chair: { id: "offline" } });
  let calls = 0;
  internal.generateApiResearchTargetContractMarkdown = async () => { calls++; throw new CanonicalRepairNoChangeError(); };
  await internal.runWorkflowGenerationInBackgroundWithoutRepairRollback(session.id, "rc-run", [{ id: "offline" }], "research_target_contract");
  assert.equal(calls, 1);
  assert.equal(session.workflow.generationRun.status, "stopped");
  assert.equal(session.workflow.pendingValidationGateDecision?.noEffectiveChange?.repairId, packet.repairId);
  assert.equal(session.workflow.researchTargetContractJsonPath, undefined);
  assert.equal(session.workflow.activeRepairReceipt, undefined);
  assert.equal(session.workflow.validationGateRepairRounds?.data_intake_validation, 0);
  assert.equal(session.autoResearchEnabled, false);
});

for (const drift of ["epoch", "selection", "novelty", "post-reset-binding", "file", "missing-file", "snapshot", "run", "packet"] as const) {
  test(`RC ${drift} drift cannot restore even with an explicit continue`, async (t) => {
    const { session, paths, packet, internal, record, trace } = await rcFixture(t);
    await record();
    assert.ok(session.workflow.pendingValidationGateDecision?.noEffectiveChange);
    if (drift === "epoch") session.workflow.researchTargetAcceptanceId = "new-epoch";
    if (drift === "selection") session.workflow.ideaSelectionContract!.selectionRationale = "Different accepted selection";
    if (drift === "novelty") session.workflow.noveltyContextCheckJsonPath = paths.target;
    if (drift === "post-reset-binding") session.workflow.dataContractJsonPath = paths.contract;
    if (drift === "file") await fs.appendFile(paths.cec, "new authority");
    if (drift === "missing-file") {
      assert.equal(path.dirname(path.resolve(paths.cec)), path.resolve(session.workspacePath!));
      await fs.unlink(paths.cec);
    }
    if (drift === "snapshot") await fs.appendFile(packet.dataIntakeContinuationSnapshot!.path, " ");
    if (drift === "run") session.workflow.generationRun!.id = "late-run";
    if (drift === "packet") session.workflow.activeRepairPacket!.packetSha256 = "f".repeat(64);
    const before = structuredClone(session.workflow);
    await internal.handlePendingValidationGateDecision(session, [], "offline", "1", true);
    assert.deepEqual(trace, []);
    assert.equal(session.workflow.researchTargetContractJsonPath, undefined);
    assert.equal(session.workflow.claimEvidenceContract, undefined);
    assert.equal(session.workflow.dataIntakeValidation, undefined);
    assert.equal(session.workflow.validationGateRepairRounds?.data_intake_validation, 0);
    assert.deepEqual(session.workflow.pendingValidationGateDecision, before.pendingValidationGateDecision);
    assert.equal(session.workflow.activeRepairPacket?.status, "active");
  });
}

test("RC Auto cannot waive; explicit rerun retains its packet and a later no-change gets a fresh run-bound choice", async (t) => {
  const { session, packet, record, internal, trace } = await rcFixture(t);
  await record();
  session.autoResearchEnabled = true;
  await internal.handlePendingValidationGateDecision(session, [], "offline", "continue", false);
  assert.deepEqual(trace, []);
  assert.equal(session.workflow.researchTargetContractJsonPath, undefined);
  const old = session.workflow.pendingValidationGateDecision!.noEffectiveChange!;
  await internal.handlePendingValidationGateDecision(session, [], "offline", "2", true);
  assert.deepEqual(trace, ["idea_selected"]);
  assert.equal(session.workflow.activeRepairPacket?.repairId, packet.repairId);
  session.workflow.generationRun = { ...session.workflow.generationRun!, id: "rc-retry", finishedAt: "2026-09-07T00:04:00.000Z" };
  await record();
  assert.equal(session.workflow.pendingValidationGateDecision?.noEffectiveChange?.runId, "rc-retry");
  assert.notEqual(session.workflow.pendingValidationGateDecision?.noEffectiveChange?.recordedAt, old.recordedAt);
  assert.equal(session.workflow.validationGateRepairRounds?.data_intake_validation, 0);
});

test("RC changed authority before typed unchanged stays paused without minting a restoration decision", async (t) => {
  const { session, record } = await rcFixture(t);
  session.workflow.researchTargetAcceptanceId = "genuinely-new-target-epoch";
  await record();
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
  assert.ok(session.workflow.generationRun!.issues!.some(issue => issue.includes("authority changed")));
  assert.equal(session.workflow.researchTargetContractJsonPath, undefined);
  assert.equal(session.workflow.activeRepairReceipt, undefined);
  assert.equal(session.workflow.validationGateRepairRounds?.data_intake_validation, 0);
});

test("RC snapshot stores only an explicit authority domain and selective counter floors, not the full workflow", async (t) => {
  const { packet, before } = await rcFixture(t);
  const snapshot = JSON.parse(await fs.readFile(packet.dataIntakeContinuationSnapshot!.path, "utf8"));
  assert.equal(snapshot.schemaVersion, "data-intake-repair-continuation-v2");
  assert.deepEqual(Object.keys(snapshot.rcInvalidation.counterFloors).sort(),
    ["dataAutoAcquisitionAttemptCount", "dataAutoAcquisitionDowngradeCount", "dataIntakeReacquisitionRounds"].sort());
  for (const forbidden of ["generationRun", "messages", "validationGateRepairRounds", "repairHistory", "activeRepairPacket", "programExecutionEpoch", "plans", "derivations", "programs"]) {
    assert.equal(forbidden in snapshot.rcInvalidation.authorityBindings, false);
    assert.equal(forbidden in snapshot.dataBindings, false);
  }
  assert.equal(snapshot.rcInvalidation.authorityBindings.activeResearchTargetTitle, before.activeResearchTargetTitle);
  assert.equal(snapshot.rcInvalidation.authorityBindings.researchTargetNoveltyCheckedSignature, before.researchTargetNoveltyCheckedSignature);
  assert.equal(snapshot.rcInvalidation.retainedAuthoritySha256.length, 64);
  assert.equal(snapshot.rcInvalidation.postRouteProjectionSha256.length, 64);
});

for (const drift of ["add", "delete", "reorder", "name", "excerpt", "summary", "policy", "source-bytes", "missing-source"] as const) {
  test(`RC source ${drift} drift cannot mix new original-source context with restored old contracts`, async (t) => {
    const { session, record, internal, trace, sourceUploadPath } = await rcFixture(t);
    await record();
    assert.ok(session.workflow.pendingValidationGateDecision?.noEffectiveChange);
    if (drift === "add") session.documents.push({ ...session.documents[0], id: "new-document" });
    if (drift === "delete") session.documents.pop();
    if (drift === "reorder") session.documents.reverse();
    if (drift === "name") session.documents[0].name = "Changed source label";
    if (drift === "excerpt") session.documents[1].excerpt = "Changed fallback source";
    if (drift === "summary") session.workflow.documentSummary = "Changed source summary";
    if (drift === "policy") session.workflow.sourcePromptPolicyVersion = "v1";
    if (drift === "source-bytes") await fs.appendFile(sourceUploadPath, "Changed source content");
    if (drift === "missing-source") await fs.unlink(sourceUploadPath);
    const sourceContextAfterUserChange = structuredClone(session.documents);
    session.workflow = normalizeWorkflow(JSON.parse(JSON.stringify(session.workflow)));
    await internal.handlePendingValidationGateDecision(session, [], "offline", "continue", true);
    assert.deepEqual(trace, []);
    assert.equal(session.workflow.researchTargetContractJsonPath, undefined);
    assert.equal(session.workflow.claimEvidenceContract, undefined);
    assert.equal(session.workflow.dataIntakeValidation, undefined);
    assert.equal(session.workflow.validationGateRepairRounds?.data_intake_validation, 0);
    assert.deepEqual(session.documents, sourceContextAfterUserChange, "No source document is ever restored or overwritten.");
    assert.ok(session.messages.at(-1)!.content.includes("source documents, source bytes or prompt policy changed"));
  });
}

test("unchanged original uploaded source outside the workspace is hash-bound read-only and remains recoverable", async (t) => {
  const { session, packet, record, internal, sourceUploadPath, trace } = await rcFixture(t);
  const documents = structuredClone(session.documents);
  const sourceBytes = await fs.readFile(sourceUploadPath);
  const snapshot = JSON.parse(await fs.readFile(packet.dataIntakeContinuationSnapshot!.path, "utf8"));
  const boundSource = snapshot.rcInvalidation.sourceContext.files.find((entry: { path: string }) => entry.path === sourceUploadPath);
  assert.ok(boundSource);
  assert.equal(boundSource.sha256, hash(sourceBytes));
  assert.ok(path.relative(session.workspacePath!, sourceUploadPath).startsWith(".."));
  await record();
  await internal.handlePendingValidationGateDecision(session, [], "offline", "1", true);
  assert.deepEqual(trace, ["plan_selection"]);
  assert.deepEqual(session.documents, documents);
  assert.deepEqual(await fs.readFile(sourceUploadPath), sourceBytes);
  assert.equal(session.workflow.sourcePromptPolicyVersion, "v2");
});

test("DIV RC witnesses distinguish immediate reset from persisted historical continuation", async t => {
  const f = await rcFixture(t, ["data_contract", "novelty_context_check"]);
  const descriptor = f.packet.dataIntakeContinuationSnapshot!;
  const snapshot = JSON.parse(await fs.readFile(descriptor.path, "utf8"));
  assert.equal(snapshot.rcInvalidation.projectionWitnessVersion, "reset-and-persisted-v1");
  assert.notEqual(snapshot.rcInvalidation.postRouteProjectionSha256, snapshot.rcInvalidation.persistedProjectionSha256);
  assert.deepEqual(f.session.workflow.continuedValidationGateIds, f.before.continuedValidationGateIds);
  await readDataIntakeRepairSnapshot(f.session, f.packet);
  await assert.rejects(readDataIntakeRepairSnapshot(f.session, f.packet, undefined, "route_reset"), /authority changed/);
  const immediatelyReset = structuredClone(f.session);
  immediatelyReset.workflow.continuedValidationGateIds = ["novelty_context_check"];
  await readDataIntakeRepairSnapshot(immediatelyReset, f.packet, undefined, "route_reset");
  await assert.rejects(readDataIntakeRepairSnapshot(immediatelyReset, f.packet), /authority changed/,
    "The persisted phase cannot silently accept the earlier reset state.");
  const malformed = structuredClone(snapshot);
  delete malformed.rcInvalidation.persistedProjectionSha256;
  const bytes = Buffer.from(JSON.stringify(malformed));
  await fs.writeFile(descriptor.path, bytes);
  descriptor.sha256 = hash(bytes); descriptor.byteSize = bytes.length;
  await assert.rejects(readDataIntakeRepairSnapshot(f.session, f.packet), /authority changed/,
    "A versioned but incomplete two-phase witness cannot downgrade to legacy.");
});

test("DIV legacy immutable reset witness permits only the exact original continued markers and nothing else", async t => {
  const f = await rcFixture(t, ["data_contract", "novelty_context_check"]);
  const descriptor = f.packet.dataIntakeContinuationSnapshot!;
  const snapshot = JSON.parse(await fs.readFile(descriptor.path, "utf8"));
  delete snapshot.rcInvalidation.projectionWitnessVersion;
  delete snapshot.rcInvalidation.persistedProjectionSha256;
  // Construct an isolated legacy fixture; no accepted/production snapshot is rewritten.
  const bytes = Buffer.from(JSON.stringify(snapshot));
  await fs.writeFile(descriptor.path, bytes);
  descriptor.sha256 = hash(bytes); descriptor.byteSize = bytes.length;
  await readDataIntakeRepairSnapshot(f.session, f.packet);
  assert.deepEqual(await fs.readFile(descriptor.path), bytes);
  const original = f.session.workflow.continuedValidationGateIds!;
  for (const changed of [[], original.slice(1), [...original, "calculation_need_check"] as typeof original,
    [...original].reverse(), [...original, original[0]]]) {
    const drifted = structuredClone(f.session);
    drifted.workflow.continuedValidationGateIds = changed;
    await assert.rejects(readDataIntakeRepairSnapshot(drifted, f.packet), /authority changed/, JSON.stringify(changed));
  }
  const drifted = structuredClone(f.session);
  drifted.workflow.activeResearchTargetTitle = "An unrelated changed title";
  await assert.rejects(readDataIntakeRepairSnapshot(drifted, f.packet), /authority changed/);
});
