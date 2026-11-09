// Production-route regressions for the strictly scoped Derivation Review RC no-change recovery.
// All artifacts are temporary and storage/API boundaries are isolated; no live workflow calls.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { captureDataIntakeRepairSnapshot, readDataIntakeRepairSnapshot, readDerivationReviewRepairSnapshot, captureDerivationReviewRepairSnapshot } from "../src/services/dataIntakeRepairRecovery.js";
import { CanonicalRepairNoChangeError } from "../src/services/repairReceiptPayload.js";
import { OrchestratorService, buildResearchIdeaSemanticSignature, buildResearchTargetScientificIdentityProjection,
  buildResearchTargetScientificIdentityHash, buildResearchTargetNoveltySignature } from "../src/services/orchestrator.js";
import { mergeMonotonicWorkflowCounters, normalizeWorkflow } from "../src/services/storage.js";
import { WorkflowGenerationRunRuntimeRegistry } from "../src/services/workflowGenerationRunRuntime.js";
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
  runWorkflowGenerationInBackground(...args: unknown[]): Promise<void>;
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
    logMessageActivity: () => undefined, retitleFromFirstUserMessage: () => undefined,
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

async function derivationRcFixture(t: Context, options: { noData?: boolean; continued?: ResearchSession["workflow"]["continuedValidationGateIds"] } = {}) {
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

  const artifactFiles = ["plan.json", "plan.tex", "plan.pdf", "derivation.json", "derivation.tex", "derivation.pdf", "review.json", "review.tex", "review.pdf", "source-ledger.json"];
  for (const name of artifactFiles) {
    paths[name] = path.join(base.root, name);
    await fs.writeFile(paths[name], name === "review.json"
      ? JSON.stringify({ status: "needs_revision", blockingFailure: true, repairRoute: "research_target_contract",
          selectedIdeaId: "idea-one", selectedPlanId: "accepted-plan", derivationId: "accepted-derivation",
          summary: "Same-selection common-action obstruction remains unresolved.", journalLevelIssues: ["The common potential is not established."],
          requiredRepairActions: ["Keep the failed proof and original authority; do not manufacture a pass."] })
      : JSON.stringify({ id: name, exactContent: name + " exact accepted scientific content" }));
  }
  Object.assign(session.workflow, {
    stage: "derivation_review",
    sourceFormulaLedgerJsonPath: paths["source-ledger.json"],
    plans: [{
      id: "accepted-plan", proposerModelId: "offline", proposerLabel: "API", title: "Exact selected plan", summary: "Original planned proof",
      derivationFlow: ["Exact common-potential proof"], dataRequirements: ["D1"], computationPlan: ["Residual verification"],
      checks: ["Source-exact signs"], steps: ["S1"], checkpoints: ["Review"], risks: "Failure stays nonpass",
      aiScores: [], aggregateScore: { rigor: 1, feasibility: 1, researchValue: 1, total: 3 }, rank: 1,
      artifactJson: { exactAuthority: "plan-inline", stepId: "S1" }, artifactLatex: "Exact plan TeX",
      jsonPath: paths["plan.json"], texPath: paths["plan.tex"], pdfPath: paths["plan.pdf"]
    }],
    topPlanIds: ["accepted-plan"], selectedPlanId: "accepted-plan", planFeedbackState: "included",
    planUserFeedbackNotes: ["Exact accepted plan feedback"], planRevisionCount: 2,
    derivations: [{
      id: "accepted-derivation", proposerModelId: "offline", proposerLabel: "API", title: "Exact selected derivation",
      summary: "A negative common-action result", derivation: "Full exact negative algebra", equations: ["C(z)=0"],
      symbolTable: ["C is the obstruction"], dataRequirements: ["D1"], computationTargets: ["Independent verification"],
      checks: ["Fixed state-independent action"], figurePlan: [], aiScores: [],
      aggregateScore: { rigor: 1, consistency: 1, researchValue: 1, total: 3 }, rank: 1,
      artifactJson: { exactAuthority: "derivation-inline", outcome: "nonpass" }, artifactLatex: "Exact derivation TeX",
      jsonPath: paths["derivation.json"], texPath: paths["derivation.tex"], pdfPath: paths["derivation.pdf"]
    }],
    topDerivationId: "accepted-derivation", derivationFeedbackState: "included",
    derivationUserFeedbackNotes: ["Exact derivation reviewer feedback"], derivationRevisionCount: 3,
    derivationReviewJsonPath: paths["review.json"], derivationReviewMarkdownPath: paths["review.tex"], derivationReviewPath: paths["review.pdf"],
    validationGateRepairRounds: { data_intake_validation: 0, novelty_context_check: 1, data_contract: 1, derivation_review: 0 }
  });
  if (options.noData) {
    session.workflow.dataNeedCheck = { id: "no-data-need", overallStatus: "ready_for_derivation_plan_no_data_handoff",
      inputs: [], recommendedNextStage: "Derivation Plan" } as unknown as typeof session.workflow.dataNeedCheck;
    await fs.writeFile(paths.need, JSON.stringify(session.workflow.dataNeedCheck));
    for (const key of ["dataContractPath", "dataContractMarkdownPath", "dataContractJsonPath", "dataContractCsvPath",
      "dataIntakeValidation", "dataIntakeValidationPath", "dataIntakeValidationMarkdownPath", "dataIntakeValidationJsonPath",
      "dataAutoAcquisition", "dataAutoAcquisitionPath", "dataAutoAcquisitionMarkdownPath", "dataAutoAcquisitionJsonPath",
      "dataAutoAcquisitionFetchManifest", "dataAutoAcquisitionFetchManifestPath", "dataUploadManifest", "dataUploadManifestPath"] as const) {
      delete session.workflow[key];
    }
    session.workflow.dataAutoAcquisitionCsvPaths = []; session.workflow.dataAutoAcquisitionRawPaths = [];
    session.workflow.plans[0].dataRequirements = []; session.workflow.derivations[0].dataRequirements = [];
  }
  if (options.continued) session.workflow.continuedValidationGateIds = options.continued;
  session.workflow = normalizeWorkflow(session.workflow);
  const before = structuredClone(session.workflow);

  const production = OrchestratorService.prototype as unknown as Internals;
  internal.loadExactCanonicalRepairPacket = production.loadExactCanonicalRepairPacket.bind(internal);
  internal.writeCanonicalRepairPacketFile = production.writeCanonicalRepairPacketFile.bind(internal);
  const packet = await internal.activateCanonicalRepairPacket(session, {
    sourceGateId: "derivation_review", sourceGateLabel: "Derivation Review", targetRoute: "Research Contract",
    targetStage: "idea_selected", mode: "automatic", attempt: 1, summary: "Same-selection common-action obstruction remains unresolved.",
    issues: ["The common potential is not established."], artifactPaths: [paths["review.json"], paths["review.pdf"]],
  });
  assert.equal(packet.dataIntakeContinuationSnapshot, undefined, "DIV eligibility is not broadened.");
  assert.equal(packet.derivationReviewContinuationSnapshot?.schemaVersion, "derivation-review-repair-continuation-v1");
  base.persistBeforeRoute();
  await internal.executeStructuredValidationRepairRoute(session, [], "offline", "Research Contract", "Exact original Derivation Review repair context");
  base.trace.length = 0;
  session.workflow.generationRun = { id: "rc-run", kind: "research_target_contract", status: "stopped", activity: "paused",
    participantModelIds: [], startedAt: "2026-09-07T00:01:00.000Z", updatedAt: "2026-09-07T00:02:00.000Z", finishedAt: "2026-09-07T00:02:00.000Z" };
  const record = () => internal.recordDataIntakeNoChangeDecision(session, session.workflow.generationRun!, packet, new CanonicalRepairNoChangeError());
  return { ...base, before, packet, record, sourceUploadPath };
}


async function actualTypedCatch(f: Awaited<ReturnType<typeof derivationRcFixture>>) {
  const { session, internal } = f;
  session.autoResearchEnabled = true;
  session.workflow.generationRun = { ...session.workflow.generationRun!, status: "running", finishedAt: undefined };
  internal.recoverKnownWorkflowArtifactPaths = async () => false;
  internal.assertReadableWorkflowArtifactTriple = async () => undefined;
  internal.loadValidatedNoveltyAuthorityForResearchTarget = async () => ({});
  internal.getIdeaWorkflowModelPools = () => ({ chair: { id: "offline" } });
  let calls = 0;
  internal.generateApiResearchTargetContractMarkdown = async () => { calls++; throw new CanonicalRepairNoChangeError(); };
  await internal.runWorkflowGenerationInBackgroundWithoutRepairRollback(session.id, "rc-run", [{ id: "offline" }], "research_target_contract");
  assert.equal(calls, 1, "Exactly one isolated stubbed API response, no network.");
  return calls;
}


test("real Storage and RC retry/recovery/start survive typed no-change and restart before explicit Calc handoff", async t => {
  const f = await derivationRcFixture(t);
  const originalCwd = process.cwd();
  const isolatedServer = path.join(f.root, "persistence", "server");
  await fs.mkdir(isolatedServer, { recursive: true });
  const registry = new WorkflowGenerationRunRuntimeRegistry();
  try {
    // A nonce isolates Storage's APP_ROOT before using any read/write method.
    // Only this temporary tree is ever persisted; no production session is loaded.
    process.chdir(isolatedServer);
    const { StorageService } = await import(`../src/services/storage.js?rc-persisted-witness=${Date.now()}`);
    const storage = new StorageService();
    const initial = { ...structuredClone(f.session), workflow: structuredClone(f.before),
      id: "isolated-div", title: "Offline RC persistence witness", schemaVersion: "autophysicist-research-session-v1",
      createdAt: "2026-09-07T00:00:00.000Z", updatedAt: "2026-09-07T00:00:00.000Z", workflowRevision: 0,
      authors: [], pendingWrites: [], pendingCommands: [], isolatedRuns: [], messages: [], activity: [],
    } as ResearchSession;
    initial.workflow.continuedValidationGateIds = ["data_intake_validation"];
    initial.workflow.carriedCaveats = ["The original failed DIV remains blocked; D3 was not fabricated."];
    // Real accepted artifact pointers use canonical workspace-relative paths.
    // Source document paths intentionally remain absolute and separately hash-bound.
    for (const [key, value] of Object.entries(initial.workflow)) {
      if (key.endsWith("Path") && typeof value === "string" && path.isAbsolute(value) && value.startsWith(f.root)) {
        (initial.workflow as unknown as Record<string, unknown>)[key] = path.relative(f.root, value);
      }
    }
    for (const artifact of [...initial.workflow.plans, ...initial.workflow.derivations]) {
      for (const key of ["jsonPath", "texPath", "pdfPath"] as const) {
        if (artifact[key]) artifact[key] = path.relative(f.root, artifact[key]!);
      }
    }
    let current = await storage.saveSession(initial);
    assert.ok(await fs.stat(path.join(f.root, "persistence", "app-data", "sessions", `${initial.id}.json`)));
    current = await storage.getSession(initial.id);
    const acceptedBefore = structuredClone(current.workflow);
    const service = new OrchestratorService(storage, {} as never, {} as never, registry);
    const internal = service as unknown as Internals;
    const enqueued: unknown[][] = [];
    internal.runWorkflowGenerationInBackground = async (...args: unknown[]) => { enqueued.push(args); };
    const packet = await internal.activateCanonicalRepairPacket(current, {
      sourceGateId: "derivation_review", sourceGateLabel: "Derivation Review", targetRoute: "Research Contract",
      targetStage: "idea_selected", mode: "automatic", attempt: 1, summary: "Unresolved original failed proof",
      issues: ["Retain the failed proof."], artifactPaths: [current.workflow.derivationReviewJsonPath!],
    });
    current = await internal.executeStructuredValidationRepairRoute(current, [{ id: "offline" }] as never,
      "offline", "Research Contract", "Exact original failed review context");
    assert.equal(enqueued.length, 1);
    assert.equal(enqueued[0][3], "research_target_contract");
    assert.equal(current.workflow.generationRun?.status, "running");
    assert.deepEqual(current.workflow.continuedValidationGateIds, ["data_intake_validation"]);
    assert.deepEqual(current.workflow.plans, []);
    const runId = current.workflow.generationRun!.id;
    await readDerivationReviewRepairSnapshot(await storage.getSession(initial.id), packet);
    // The expensive upstream prerequisite reads are independent of this control
    // regression. Keep actual recoverKnown, storage, runtime and typed catch.
    internal.assertReadableWorkflowArtifactTriple = async () => undefined;
    internal.loadValidatedNoveltyAuthorityForResearchTarget = async () => ({});
    internal.getIdeaWorkflowModelPools = () => ({ chair: { id: "offline" } });
    let apiCalls = 0;
    internal.generateApiResearchTargetContractMarkdown = async () => { apiCalls++; throw new CanonicalRepairNoChangeError(); };
    await internal.runWorkflowGenerationInBackgroundWithoutRepairRollback(initial.id, runId, [{ id: "offline" }], "research_target_contract");
    current = await storage.getSession(initial.id);
    assert.equal(apiCalls, 1);
    assert.equal(current.workflow.generationRun?.status, "stopped");
    assert.equal(current.workflow.pendingValidationGateDecision?.noEffectiveChange?.repairId, packet.repairId,
      JSON.stringify(current.workflow.generationRun?.issues));
    const stoppedEpoch = current.workflow.programExecutionEpoch;
    const stoppedCounters = structuredClone(current.workflow.validationGateRepairRounds);
    const restarted = new StorageService();
    const persistenceTrace: unknown[] = [];
    const realSave = restarted.saveSession.bind(restarted);
    restarted.saveSession = async value => {
      persistenceTrace.push({ when: "before-save", stage: value.workflow.stage, plans: value.workflow.plans.length, cec: value.workflow.claimEvidenceContractJsonPath });
      const result = await realSave(value);
      persistenceTrace.push({ when: "after-save", stage: result.workflow.stage, plans: result.workflow.plans.length, cec: result.workflow.claimEvidenceContractJsonPath });
      return result;
    };
    const restartedService = new OrchestratorService(restarted, {} as never, {} as never, registry);
    const restartedInternal = restartedService as unknown as Internals;
    const downstreamHandoffs: ResearchSession[] = [];
    // This fixture's target/CEC bytes are deliberately simple authority guards,
    // not a complete accepted scientific contract in canonical directories. Keep
    // the initial RC retry/recovery/start above real, but observe the final Calc
    // handoff rather than pretending these placeholder artifacts pass its science
    // preflight. Actual storage restoration and its restarted decision are real.
    restartedInternal.retryWorkflowStage = async value => {
      downstreamHandoffs.push(structuredClone(value)); return value;
    };
    current = await restarted.getSession(initial.id);
    current = await restartedService.advanceResearchWorkflow(current, [{ id: "offline" }] as never, "1", "offline");
    assert.equal(current.workflow.stage, "calculation_need_check", JSON.stringify({
      stage: current.workflow.stage, pending: current.workflow.pendingValidationGateDecision, active: current.workflow.activeRepairPacket?.repairId,
      cec: current.workflow.claimEvidenceContract, cecPath: current.workflow.claimEvidenceContractPath,
      review: current.workflow.derivationReviewJsonPath, plans: current.workflow.plans.length,
      persistenceTrace,
      messages: current.messages.slice(-3).map(message => message.content),
    }));
    assert.equal(enqueued.length, 1, "only the RC run is enqueued in this isolated test");
    assert.equal(downstreamHandoffs.length, 1, "only explicit continuation reaches the Calc handoff observer");
    assert.equal(downstreamHandoffs[0].workflow.stage, "calculation_need_check");
    assert.deepEqual(current.workflow.plans, acceptedBefore.plans);
    assert.deepEqual(current.workflow.derivations, acceptedBefore.derivations);
    assert.equal(current.workflow.derivationReviewJsonPath, acceptedBefore.derivationReviewJsonPath);
    assert.equal(current.workflow.programExecutionEpoch, stoppedEpoch);
    assert.deepEqual(current.workflow.validationGateRepairRounds, stoppedCounters);
    assert.equal(current.workflow.dataAutoAcquisitionAttemptCount, 2);
    assert.equal(current.workflow.dataIntakeReacquisitionRounds, 1);
    assert.equal(current.workflow.activeRepairReceipt, undefined);
    assert.equal(current.workflow.activeRepairPacket, undefined);
    assert.equal(current.workflow.repairHistory?.find(entry => entry.repairId === packet.repairId)?.status, "superseded");
    assert.deepEqual(current.workflow.continuedValidationGateIds, ["data_intake_validation", "derivation_review"]);
  } finally {
    const active = registry.getBySession("isolated-div");
    if (active) registry.release(active.runId);
    process.chdir(originalCwd);
  }
});

test("production RC reset, typed catch and explicit continuation restore the exact failed derivation chain after restart", async t => {
  const { session, internal, before, packet, paths, trace } = await derivationRcFixture(t);
  assert.equal(session.workflow.researchTargetContractJsonPath, undefined);
  assert.deepEqual(session.workflow.plans, []);
  assert.deepEqual(session.workflow.derivations, []);
  assert.equal(session.workflow.derivationReviewJsonPath, undefined);
  const executionEpoch = session.workflow.programExecutionEpoch;
  await actualTypedCatch({ session, internal } as Awaited<ReturnType<typeof derivationRcFixture>>);
  assert.equal(session.workflow.generationRun?.status, "stopped");
  assert.equal(session.autoResearchEnabled, false);
  assert.equal(session.workflow.pendingValidationGateDecision?.gateId, "derivation_review");
  assert.equal(session.workflow.pendingValidationGateDecision?.continueStage, "calculation_need_check");
  assert.equal(session.workflow.pendingValidationGateDecision?.automaticRepairRounds, 0);
  assert.equal(session.workflow.pendingValidationGateDecision?.inlineVerdictJson?.status, "needs_revision");
  assert.match(session.messages.at(-1)!.content, /Calculation-Need Check/);
  assert.match(session.messages.at(-1)!.content, /does not authorize use of failed load-bearing equations/);
  assert.doesNotMatch(session.messages.at(-1)!.content, /budget.*exhausted/);
  session.workflow = normalizeWorkflow(JSON.parse(JSON.stringify(session.workflow)));
  session.workflow.dataAutoAcquisitionAttemptCount = 3;
  const snapshot = JSON.parse(await fs.readFile(packet.derivationReviewContinuationSnapshot!.path, "utf8"));
  const expectedCounters = structuredClone(session.workflow.validationGateRepairRounds);
  await internal.handlePendingValidationGateDecision(session, [], "offline", "continue", true);
  assert.deepEqual(trace, ["calculation_need_check"]);
  for (const [key, value] of Object.entries({ ...snapshot.rcInvalidation.authorityBindings, ...snapshot.dataBindings, ...snapshot.derivationBindings })) {
    if (["carriedCaveats", "carriedCaveatRecords", "continuedValidationGateIds"].includes(key)) continue;
    assert.deepEqual(JSON.parse(JSON.stringify(session.workflow[key as keyof typeof session.workflow])), value, key);
  }
  assert.deepEqual(session.workflow.plans, before.plans);
  assert.deepEqual(session.workflow.derivations, before.derivations);
  assert.equal(session.workflow.selectedPlanId, "accepted-plan");
  assert.equal(session.workflow.topDerivationId, "accepted-derivation");
  assert.equal(session.workflow.researchTargetAcceptanceId, before.researchTargetAcceptanceId);
  assert.equal(session.workflow.programExecutionEpoch, executionEpoch);
  assert.deepEqual(session.workflow.validationGateRepairRounds, expectedCounters);
  assert.equal(session.workflow.dataAutoAcquisitionAttemptCount, 3);
  assert.equal(session.workflow.dataIntakeReacquisitionRounds, 1);
  assert.equal(session.workflow.dataAutoAcquisitionDowngradeCount, 1);
  assert.equal(session.workflow.activeRepairPacket, undefined);
  assert.equal(session.workflow.activeRepairReceipt, undefined);
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
  assert.equal(session.autoResearchEnabled, false);
  assert.ok(session.workflow.continuedValidationGateIds!.includes("derivation_review"));
  assert.ok(session.workflow.continuedValidationGateIds!.includes("data_contract"));
  assert.ok(session.workflow.carriedCaveats!.some(value => value.includes("common potential is not established")));
  assert.equal(JSON.parse(await fs.readFile(paths["review.json"], "utf8")).status, "needs_revision");
  for (const file of snapshot.files) {
    const bytes = await fs.readFile(file.path);
    assert.equal(bytes.length, file.byteSize); assert.equal(hash(bytes), file.sha256);
  }
  const history = session.workflow.repairHistory!.find(entry => entry.repairId === packet.repairId);
  assert.equal(history?.status, "superseded", "Abandoning an unchanged attempt is not a passing close.");
  const persisted = JSON.parse(await fs.readFile(session.workflow.repairHistory!.find(entry => entry.repairId === packet.repairId)!.packetPath, "utf8").catch(async () =>
    fs.readFile(path.join(session.workspacePath!, session.workflow.repairHistory!.find(entry => entry.repairId === packet.repairId)!.packetPath), "utf8")));
  assert.equal(persisted.status, "superseded");
  const afterFirst = structuredClone(session.workflow);
  assert.equal(await internal.handlePendingValidationGateDecision(session, [], "offline", "continue", true), null);
  assert.deepEqual(session.workflow, afterFirst, "Duplicate continuation cannot restore or debit twice.");
});

for (const control of ["continue", "1"]) {
  test("public explicit " + control + " dispatch reaches Calculation-Need only through the bound decision", async t => {
    const f = await derivationRcFixture(t);
    await actualTypedCatch(f);
    const service = f.internal as unknown as OrchestratorService;
    await service.advanceResearchWorkflow(f.session, [{ id: "offline" }] as never, control, "offline");
    assert.deepEqual(f.trace, ["calculation_need_check"]);
    assert.equal(f.session.workflow.validationGateRepairRounds?.derivation_review, 0);
    assert.equal(f.session.workflow.activeRepairReceipt, undefined);
  });
}

for (const control of ["2", "rerun"]) {
  test("explicit " + control + " keeps the unspent packet and requires a fresh no-change run marker", async t => {
    const f = await derivationRcFixture(t);
    await actualTypedCatch(f);
    const oldMarker = structuredClone(f.session.workflow.pendingValidationGateDecision!.noEffectiveChange);
    await f.internal.handlePendingValidationGateDecision(f.session, [], "offline", control, true);
    assert.deepEqual(f.trace, ["idea_selected"]);
    assert.equal(f.session.workflow.activeRepairPacket?.repairId, f.packet.repairId);
    assert.equal(f.session.workflow.pendingValidationGateDecision, undefined);
    assert.equal(f.session.workflow.validationGateRepairRounds?.derivation_review, 0);
    f.session.workflow.generationRun = { ...f.session.workflow.generationRun!, id: "fresh-rc-run", status: "stopped",
      finishedAt: "2026-09-07T00:03:00.000Z" };
    await f.internal.recordDataIntakeNoChangeDecision(f.session, f.session.workflow.generationRun, f.packet, new CanonicalRepairNoChangeError());
    assert.equal(f.session.workflow.pendingValidationGateDecision?.noEffectiveChange?.runId, "fresh-rc-run");
    assert.notDeepEqual(f.session.workflow.pendingValidationGateDecision?.noEffectiveChange, oldMarker);
  });
}

for (const [input, explicit, auto] of [["continue", false, true], ["1", false, false], ["unexpected", true, false]] as const) {
  test("no implicit or automatic waiver: " + JSON.stringify([input, explicit, auto]), async t => {
    const f = await derivationRcFixture(t); await actualTypedCatch(f);
    f.session.autoResearchEnabled = auto;
    await f.internal.handlePendingValidationGateDecision(f.session, [], "offline", input, explicit);
    assert.deepEqual(f.trace, []);
    assert.equal(f.session.workflow.researchTargetContractJsonPath, undefined);
    assert.deepEqual(f.session.workflow.plans, []);
    assert.equal(f.session.workflow.activeRepairPacket?.status, "active");
    assert.equal(f.session.workflow.validationGateRepairRounds?.derivation_review, 0);
    assert.equal(f.session.autoResearchEnabled, false);
  });
}

const drifts = ["epoch", "selection", "novelty", "target-file", "cec-file", "plan-file", "derivation-file", "review-file", "missing-review",
  "source-bytes", "source-add", "source-delete", "source-order", "source-policy", "source-excerpt", "source-summary",
  "new-plan", "new-derivation", "post-reset-authority", "downstream-calculation", "snapshot", "run", "packet", "new-target-inline"] as const;
for (const drift of drifts) test("fail closed before any restore for " + drift, async t => {
  const f = await derivationRcFixture(t); await actualTypedCatch(f);
  const { session, internal, packet, paths, trace } = f;
  if (drift === "epoch") session.workflow.researchTargetAcceptanceId = "changed-epoch";
  if (drift === "selection") session.workflow.ideaSelectionContract!.selectionRationale = "A different selected contract";
  if (drift === "novelty") session.workflow.noveltyContextCheckJsonPath = paths.target;
  const fileNames: Record<string, string> = { "target-file": "target", "cec-file": "cec", "plan-file": "plan.json", "derivation-file": "derivation.json", "review-file": "review.json" };
  if (fileNames[drift]) await fs.appendFile(paths[fileNames[drift]], "changed exact bytes");
  if (drift === "missing-review") { assert.equal(path.dirname(paths["review.json"]), f.root); await fs.unlink(paths["review.json"]); }
  if (drift === "source-bytes") await fs.appendFile(f.sourceUploadPath, "new source equation");
  if (drift === "source-add") session.documents.push({ ...session.documents[0], id: "new-doc" });
  if (drift === "source-delete") session.documents.pop();
  if (drift === "source-order") session.documents.reverse();
  if (drift === "source-policy") session.workflow.sourcePromptPolicyVersion = "v1";
  if (drift === "source-excerpt") session.documents[1].excerpt = "New fallback authority";
  if (drift === "source-summary") session.workflow.documentSummary = "Different source summary";
  if (drift === "new-plan") session.workflow.plans = structuredClone(f.before.plans);
  if (drift === "new-derivation") session.workflow.derivations = structuredClone(f.before.derivations);
  if (drift === "post-reset-authority") session.workflow.dataContractJsonPath = paths.contract;
  if (drift === "downstream-calculation") session.workflow.calculationNeedCheckJsonPath = paths.contract;
  if (drift === "snapshot") await fs.appendFile(packet.derivationReviewContinuationSnapshot!.path, " ");
  if (drift === "run") session.workflow.generationRun!.id = "late-run";
  if (drift === "packet") session.workflow.activeRepairPacket!.packetSha256 = "f".repeat(64);
  if (drift === "new-target-inline") session.workflow.activeResearchTargetSemanticProjection!.researchQuestion = "New scientific question";
  const before = structuredClone(session.workflow);
  await internal.handlePendingValidationGateDecision(session, [], "offline", "continue", true);
  assert.deepEqual(trace, []);
  assert.deepEqual(session.workflow.plans, before.plans);
  assert.deepEqual(session.workflow.derivations, before.derivations);
  assert.equal(session.workflow.researchTargetContractJsonPath, before.researchTargetContractJsonPath);
  assert.deepEqual(session.workflow.validationGateRepairRounds, before.validationGateRepairRounds);
  assert.equal(session.workflow.activeRepairReceipt, undefined);
  assert.equal(session.workflow.activeRepairPacket?.status, "active");
});

test("ordinary error and another gate cannot record a Derivation no-change decision", async t => {
  const f = await derivationRcFixture(t);
  await f.internal.recordDataIntakeNoChangeDecision(f.session, f.session.workflow.generationRun!, f.packet, new Error("Transport failure"));
  assert.equal(f.session.workflow.pendingValidationGateDecision, undefined);
  f.session.workflow.activeRepairPacket!.sourceGateId = "computation_review";
  await f.internal.recordDataIntakeNoChangeDecision(f.session, f.session.workflow.generationRun!, f.packet, new CanonicalRepairNoChangeError());
  assert.equal(f.session.workflow.pendingValidationGateDecision, undefined);
});

test("DER snapshot cannot be used as DIV, with another packet, or after terminal supersession", async t => {
  const f = await derivationRcFixture(t);
  await assert.rejects(readDataIntakeRepairSnapshot(f.session, f.packet), /No bound DIV/);
  await assert.rejects(readDerivationReviewRepairSnapshot(f.session, { ...f.packet, repairId: "other-repair" }), /different|changed/);
  await assert.rejects(readDerivationReviewRepairSnapshot(f.session, { ...f.packet, status: "superseded" }), /No bound/);
});

test("a changed latest decision or Target in the mutation lock cannot be overwritten by an older caller", async t => {
  const f = await derivationRcFixture(t); await actualTypedCatch(f);
  const staleCaller = structuredClone(f.session);
  f.session.workflow.pendingValidationGateDecision!.decisionId = "newer-decision";
  f.session.workflow.researchTargetAcceptanceId = "newer-target-epoch";
  await f.internal.handlePendingValidationGateDecision(staleCaller, [], "offline", "continue", true);
  assert.deepEqual(f.trace, []);
  assert.equal(f.session.workflow.researchTargetAcceptanceId, "newer-target-epoch");
  assert.deepEqual(f.session.workflow.plans, []);
});

for (const mismatch of ["passing-review", "wrong-review-plan", "wrong-review-derivation", "missing-selected-plan", "missing-selected-derivation", "post-review-work", "missing-ledger", "missing-intake"] as const) {
  test("capture refuses an incomplete or mismatched accepted chain: " + mismatch, async t => {
    const f = await derivationRcFixture(t);
    const original = { ...f.session, workflow: structuredClone(f.before) };
    const review = JSON.parse(await fs.readFile(f.paths["review.json"], "utf8"));
    if (mismatch === "passing-review") review.status = "passed";
    if (mismatch === "wrong-review-plan") review.selectedPlanId = "different-plan";
    if (mismatch === "wrong-review-derivation") review.derivationId = "different-derivation";
    if (mismatch === "missing-selected-plan") original.workflow.selectedPlanId = "absent-plan";
    if (mismatch === "missing-selected-derivation") original.workflow.topDerivationId = "absent-derivation";
    if (mismatch === "post-review-work") original.workflow.calculationNeedCheckJsonPath = f.paths.contract;
    if (mismatch === "missing-ledger") original.workflow.sourceFormulaLedgerJsonPath = undefined;
    if (mismatch === "missing-intake") original.workflow.dataIntakeValidationJsonPath = undefined;
    await fs.writeFile(f.paths["review.json"], JSON.stringify(review));
    const snapshot = await captureDerivationReviewRepairSnapshot(original, "ineligible-probe", {
      targetRoute: "Research Contract", postRouteWorkflow: f.session.workflow,
    });
    assert.equal(snapshot, undefined);
    assert.equal(original.workflow.validationGateRepairRounds?.derivation_review, 0);
  });
}

test("changed science before the typed catch cannot mint a recovery decision", async t => {
  const f = await derivationRcFixture(t);
  await fs.appendFile(f.paths["derivation.json"], "genuinely revised equations");
  await actualTypedCatch(f);
  assert.equal(f.session.workflow.pendingValidationGateDecision, undefined);
  assert.equal(f.session.workflow.generationRun?.status, "stopped");
  assert.ok(f.session.workflow.generationRun?.issues?.some(issue => /recovery.*evidence changed/i.test(issue)));
  assert.equal(f.session.workflow.validationGateRepairRounds?.derivation_review, 0);
});

test("DER RC witnesses distinguish immediate reset from persisted historical continuation", async t => {
  const f = await derivationRcFixture(t, { continued: ["data_intake_validation", "novelty_context_check"] });
  const descriptor = f.packet.derivationReviewContinuationSnapshot!;
  const snapshot = JSON.parse(await fs.readFile(descriptor.path, "utf8"));
  assert.equal(snapshot.rcInvalidation.projectionWitnessVersion, "reset-and-persisted-v1");
  assert.notEqual(snapshot.rcInvalidation.postRouteProjectionSha256, snapshot.rcInvalidation.persistedProjectionSha256);
  assert.deepEqual(f.session.workflow.continuedValidationGateIds, f.before.continuedValidationGateIds);
  await readDerivationReviewRepairSnapshot(f.session, f.packet);
  await assert.rejects(readDerivationReviewRepairSnapshot(f.session, f.packet, undefined, "route_reset"), /authority changed/);
  const immediatelyReset = structuredClone(f.session);
  immediatelyReset.workflow.continuedValidationGateIds = ["novelty_context_check"];
  await readDerivationReviewRepairSnapshot(immediatelyReset, f.packet, undefined, "route_reset");
  await assert.rejects(readDerivationReviewRepairSnapshot(immediatelyReset, f.packet), /authority changed/,
    "The persisted phase cannot silently accept the earlier reset state.");
  const malformed = structuredClone(snapshot);
  delete malformed.rcInvalidation.persistedProjectionSha256;
  const bytes = Buffer.from(JSON.stringify(malformed));
  await fs.writeFile(descriptor.path, bytes);
  descriptor.sha256 = hash(bytes); descriptor.byteSize = bytes.length;
  await assert.rejects(readDerivationReviewRepairSnapshot(f.session, f.packet), /authority changed/,
    "A versioned but incomplete two-phase witness cannot downgrade to legacy.");
});

test("DER legacy immutable reset witness permits only the exact original continued markers and nothing else", async t => {
  const f = await derivationRcFixture(t, { continued: ["data_intake_validation", "novelty_context_check"] });
  const descriptor = f.packet.derivationReviewContinuationSnapshot!;
  const snapshot = JSON.parse(await fs.readFile(descriptor.path, "utf8"));
  delete snapshot.rcInvalidation.projectionWitnessVersion;
  delete snapshot.rcInvalidation.persistedProjectionSha256;
  // Construct an isolated legacy fixture; no accepted/production snapshot is rewritten.
  const bytes = Buffer.from(JSON.stringify(snapshot));
  await fs.writeFile(descriptor.path, bytes);
  descriptor.sha256 = hash(bytes); descriptor.byteSize = bytes.length;
  await readDerivationReviewRepairSnapshot(f.session, f.packet);
  assert.deepEqual(await fs.readFile(descriptor.path), bytes);
  const original = f.session.workflow.continuedValidationGateIds!;
  for (const changed of [[], original.slice(1), [...original, "calculation_need_check"] as typeof original,
    [...original].reverse(), [...original, original[0]]]) {
    const drifted = structuredClone(f.session);
    drifted.workflow.continuedValidationGateIds = changed;
    await assert.rejects(readDerivationReviewRepairSnapshot(drifted, f.packet), /authority changed/, JSON.stringify(changed));
  }
  const drifted = structuredClone(f.session);
  drifted.workflow.activeResearchTargetTitle = "An unrelated changed title";
  await assert.rejects(readDerivationReviewRepairSnapshot(drifted, f.packet), /authority changed/);
});

test("stopped or stale generation updates cannot install a new recovery decision", async t => {
  const f = await derivationRcFixture(t);
  let callbackCalls = 0;
  await f.internal.updateGenerationRunSession(f.session.id, "a-late-unowned-run", async () => { callbackCalls++; });
  assert.equal(callbackCalls, 0);
  assert.equal(f.session.workflow.pendingValidationGateDecision, undefined);
});

test("a real no-data DNC chain restores its original DC/DIV absence and failed review through RC no-change", async t => {
  const f = await derivationRcFixture(t, { noData: true });
  assert.equal(f.before.dataContractJsonPath, undefined); assert.equal(f.before.dataIntakeValidation, undefined);
  await actualTypedCatch(f);
  f.session.workflow = normalizeWorkflow(JSON.parse(JSON.stringify(f.session.workflow)));
  await f.internal.handlePendingValidationGateDecision(f.session, [], "offline", "1", true);
  assert.deepEqual(f.trace, ["calculation_need_check"]);
  assert.deepEqual(f.session.workflow.dataNeedCheck, f.before.dataNeedCheck);
  assert.equal(f.session.workflow.dataContractJsonPath, undefined);
  assert.equal(f.session.workflow.dataIntakeValidationJsonPath, undefined);
  assert.equal(f.session.workflow.dataIntakeValidation, undefined);
  assert.deepEqual(f.session.workflow.plans, f.before.plans);
  assert.deepEqual(f.session.workflow.derivations, f.before.derivations);
  assert.equal(f.session.workflow.validationGateRepairRounds?.derivation_review, 0);
  assert.equal(JSON.parse(await fs.readFile(f.paths["review.json"], "utf8")).status, "needs_revision");
});

for (const mismatch of ["nonempty-no-data", "wrong-no-data-route", "missing-original-dnc"]) {
  test("the no-data recovery cannot excuse a mechanically conflicting or absent DNC: " + mismatch, async t => {
    const f = await derivationRcFixture(t, { noData: true });
    const original = { ...f.session, workflow: structuredClone(f.before) };
    if (mismatch === "nonempty-no-data") original.workflow.dataNeedCheck!.inputs = [{ id: "actually-required-D1" }] as never;
    if (mismatch === "wrong-no-data-route") original.workflow.dataNeedCheck!.recommendedNextStage = "Data Contract";
    if (mismatch === "missing-original-dnc") original.workflow.dataNeedCheck = undefined;
    assert.equal(await captureDerivationReviewRepairSnapshot(original, "invalid-no-data", {
      targetRoute: "Research Contract", postRouteWorkflow: f.session.workflow,
    }), undefined);
  });
}

test("the real Review writer supplies the normalized route and selected IDs used by production gate recovery", async t => {
  const f = await derivationRcFixture(t);
  f.session.workflow = normalizeWorkflow(structuredClone(f.before));
  f.internal.recoverKnownWorkflowArtifactPaths = async () => false;
  (f.internal as unknown as { writeWorkflowPdfFallback: () => Promise<boolean> }).writeWorkflowPdfFallback = async () => false;
  const service = f.internal as unknown as OrchestratorService;
  await service.applyManualDerivationReview(f.session, {
    modelId: "offline", authorLabel: "Isolated API response", artifactJson: {
      status: "needs_revision", artifactReadiness: "needs_derivation_repair", projectPublicationReadiness: "not_publication_ready",
      journalLevelStatus: "needs_repair", summary: "The common-action obstruction requires a Target decision.",
      checks: [{ id: "common-action", label: "Common action", status: "needs_revision", evidence: "The supplied proof remains a blocking negative result." }],
      journalLevelIssues: ["The same-potential family is not established."], requiredJournalActions: ["Retain the exact failed authority."],
      journalLevelChecks: ["Original Target boundary"], recommendation: "Return to Research Contract without a fabricated pass.",
      repairRoute: "research_target_contract", blockingFailure: true, centralClaimDerivationGap: "fundamental_or_nonessential",
      loadBearingStepAudit: [{ step: "Common-action family", status: "asserted_unproven", loadBearing: true }],
    }, artifactLatex: "\\section*{Isolated Derivation Review} The original review remains non-passing.", preserveAutoResearch: true,
  });
  const savedReview = JSON.parse(await fs.readFile(path.resolve(f.root, f.session.workflow.derivationReviewJsonPath!), "utf8"));
  assert.equal(savedReview.repairRoute, "research_target_contract");
  assert.equal(savedReview.selectedIdeaId, f.before.selectedIdeaId);
  assert.equal(savedReview.selectedPlanId, f.before.selectedPlanId);
  assert.equal(savedReview.derivationId, f.before.topDerivationId);
  assert.equal(savedReview.status, "needs_revision");
  f.trace.length = 0;
  await service.advanceResearchWorkflow(f.session, [{ id: "offline" }] as never, "continue", "offline");
  const packet = f.session.workflow.activeRepairPacket!;
  assert.equal(packet.sourceGateId, "derivation_review");
  assert.ok(packet.derivationReviewContinuationSnapshot);
  assert.deepEqual(f.trace, ["idea_selected"]);
  f.trace.length = 0;
  f.session.workflow.generationRun = { id: "rc-run", kind: "research_target_contract", status: "running", activity: "asking_chair_ai",
    participantModelIds: ["offline"], startedAt: "2026-09-07T00:01:00.000Z", updatedAt: "2026-09-07T00:01:00.000Z" };
  await actualTypedCatch(f);
  assert.equal(f.session.workflow.pendingValidationGateDecision?.noEffectiveChange?.repairId, packet.repairId,
    JSON.stringify({ issues: f.session.workflow.generationRun?.issues, run: f.session.workflow.generationRun,
      packet: f.session.workflow.activeRepairPacket, pending: f.session.workflow.pendingValidationGateDecision }));
  await service.advanceResearchWorkflow(f.session, [{ id: "offline" }] as never, "1", "offline");
  assert.deepEqual(f.trace, ["calculation_need_check"]);
  assert.deepEqual(JSON.parse(await fs.readFile(path.resolve(f.root, f.session.workflow.derivationReviewJsonPath!), "utf8")), savedReview);
  assert.equal(f.session.workflow.validationGateRepairRounds?.derivation_review, 0);
});
