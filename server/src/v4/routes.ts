import { Router } from "express";
import { createHash } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { V4Controller, V4CommandConflictError, V4ProtocolError } from "./controller.js";
import { V4_POLICY, effectiveManualProvider, fixedManualProviderForCreation } from "./contract.js";
import { V4StoreConflictError, V4StoreIntegrityError } from "./sessionStore.js";
import { V4BlobIntegrityError } from "./blobStore.js";
import { createWorkspaceRouter } from "./workspaceRoutes.js";
import { requireSafeSessionId } from "../services/sessionIdentity.js";
import { V4_MOCK_SCENARIOS, type V4MockScenario } from "./mockProvider.js";
import { sourceLabProtocol, SOURCE_LAB_SCENARIOS, createSourceLabSeed } from "./sourceLabProtocol.js";
import { providedSourceProtocol, prepareProvidedSource } from "./providedSourceProtocol.js";
import { V4PresentationInputError, V4PresentationNotFoundError, V4PresentationConflictError, type V4PresentationService } from "./presentation.js";
import { createManualResearchRouter, manualResearchStatus } from "./manualResearchRoutes.js";
import { V4ExecutionConflictError, V4ExecutionInputError } from "./execution.js";
import { createWorkspaceMetadataRouter } from "./workspaceMetadataRoutes.js";
import { V4WorkspaceMetadataNotFoundError, type V4WorkspaceMetadataStore } from "./workspaceMetadata.js";
import { MODEL_CAPACITY_RESPONSE_BYTES } from "../../../shared/model-capacity.mjs";
import type { V4WorkspaceAuthorDefaults } from "./workspaceAuthorDefaults.js";

const handle = (run: (request: Request, response: Response) => Promise<void>) =>
  (request: Request, response: Response, next: NextFunction) => { void run(request, response).catch(next); };

/** Explicit simulation entry. It never falls back to legacy workflow routes or a configured real model. */
export function createV4Router(controller: V4Controller, options: { sourceLab?: boolean; providedSource?: boolean; presentation?: V4PresentationService;
  workspaceMetadataStore?: V4WorkspaceMetadataStore;
  authorDefaults?: V4WorkspaceAuthorDefaults;
  beforeInterrupt?: (id: string) => Promise<void>;
  manualResearch?: boolean; execution?: NonNullable<Parameters<typeof createManualResearchRouter>[1]>["execution"];
  preparePdfEvidence?: NonNullable<Parameters<typeof createManualResearchRouter>[1]>["preparePdfEvidence"] } = {}): Router {
  const router = Router();
  router.param("id", (_request, response, next, value: string) => {
    try {
      if (!/^v4-[A-Za-z0-9]/.test(requireSafeSessionId(value))) throw new Error("Not a v4 session id.");
      next();
    } catch {
      response.status(400).json({ error: "A safe v4-prefixed session id is required." });
    }
  });
  router.get("/status", (_request, response) => {
    response.json({ engine: "v4-forward", mode: "simulation", runtimeAdoption: "pending", realScientificAdapters: false,
      workflowVersion: V4_POLICY.workflowVersion, limits: V4_POLICY.limits, scenarios: V4_MOCK_SCENARIOS,
      sourceLab: { enabled: options.sourceLab === true, protocolId: sourceLabProtocol.id, scenarios: SOURCE_LAB_SCENARIOS,
        stageIds: sourceLabProtocol.stageIds, presentationEnabled: Boolean(options.presentation), liveRetrieval: false, realProvider: false },
      sourceValidation: { enabled: options.providedSource === true, protocolId: providedSourceProtocol.id,
        stageIds: providedSourceProtocol.stageIds, mediaTypes: ["text/plain", "application/x-tex"],
        manualProvider: true, liveRetrieval: false, realProvider: false, seedByteLimit: 65536,
        responseByteLimit: MODEL_CAPACITY_RESPONSE_BYTES, historicalResponseByteLimit: 131072 },
      manualResearch: manualResearchStatus(options.manualResearch === true, Boolean(options.execution)),
      stages: WORKFLOW_DEFINITION.navigatorStages.map(({ id, label }) => ({ id, label })) });
  });
  if (options.manualResearch) router.use(createManualResearchRouter(controller, options));
  if (options.workspaceMetadataStore) router.use(createWorkspaceMetadataRouter(controller, options.workspaceMetadataStore, options.authorDefaults));
  router.use(createWorkspaceRouter(controller));
  router.post("/sessions", handle(async (request, response) => {
    const body = request.body as Record<string, unknown> | null;
    if (!body || Array.isArray(body) || body.mode !== "simulation" || !V4_MOCK_SCENARIOS.includes(body.scenario as V4MockScenario)
      || Object.keys(body).some(key => !["mode", "scenario", "limits"].includes(key))
      || (body.limits !== undefined && (!body.limits || typeof body.limits !== "object" || Array.isArray(body.limits))))
      throw new V4ProtocolError("Choose an explicit simulation scenario; real research/session migration is not enabled.");
    const session = await controller.create({ seed: { scenario: body.scenario, simulation: true, note: "Synthetic control-test source only." }, limits: body.limits as never });
    response.status(201).json(session);
  }));
  router.post("/source-lab/sessions", handle(async (request, response) => {
    if (!options.sourceLab) { response.status(404).json({ error: "Source lab is not enabled in this runtime." }); return; }
    const body = request.body as Record<string, unknown> | null;
    if (!body || body.mode !== "simulation" || !SOURCE_LAB_SCENARIOS.includes(body.scenario as typeof SOURCE_LAB_SCENARIOS[number])
      || Object.keys(body).some(key => !["mode", "scenario"].includes(key)))
      throw new V4ProtocolError("Only an explicit synthetic Source lab scenario is accepted; live sources and APIs are not connected.");
    response.status(201).json(await controller.create({ stageProtocolId: sourceLabProtocol.id,
      seed: createSourceLabSeed(body.scenario as typeof SOURCE_LAB_SCENARIOS[number]) }));
  }));
  router.get("/sessions/:id", handle(async (request, response) => {
    const session = await controller.read(String(request.params.id));
    if (!session) { response.status(404).json({ error: "V4 simulation session not found." }); return; }
    response.json(session);
  }));
  router.post("/source-validation/sessions", handle(async (request, response) => {
    if (!options.providedSource) { response.status(404).json({ error: "Provided-source validation is not enabled." }); return; }
    const body = request.body as Record<string, unknown> | null;
    if (!body || Array.isArray(body) || body.mode !== "simulation" || !body.source || !body.manualProvider
      || Object.keys(body).some(key => !["mode", "source", "manualProvider"].includes(key)))
      throw new V4ProtocolError("Explicit offline source and model-capacity declaration required; paths, credentials and live endpoints are not accepted.");
    const seed = prepareProvidedSource(body.source as Parameters<typeof prepareProvidedSource>[0]);
    response.status(201).json(await controller.create({ seed, stageProtocolId: providedSourceProtocol.id,
      manualProvider: fixedManualProviderForCreation(body.manualProvider) }));
  }));
  router.post("/sessions/:id/capacity-policy", handle(async (request, response) => {
    if (!await controller.read(String(request.params.id))) {
      response.status(404).json({ error: "V4 validation session not found." }); return;
    }
    response.json(await controller.adoptCapacityPolicy(String(request.params.id), request.body));
  }));
  router.post("/sessions/:id/context-admission-policy", handle(async (request, response) => {
    response.json(await controller.adoptContextAdmissionPolicy(String(request.params.id), request.body));
  }));
  router.post("/sessions/:id/provider-input-admission-policy", handle(async (request, response) => {
    response.json(await controller.adoptProviderInputAdmissionPolicy(String(request.params.id), request.body));
  }));
  router.post("/sessions/:id/program-amendment-policy", handle(async (request, response) => {
    response.json(await controller.adoptProgramAmendmentPolicy(String(request.params.id), request.body));
  }));
  router.post("/sessions/:id/data-derivation-assessment-policy", handle(async (request, response) => {
    response.json(await controller.adoptDataDerivationAssessmentPolicy(String(request.params.id), request.body));
  }));
  router.post("/sessions/:id/unaccepted-stage-recovery", handle(async (request, response) => {
    response.json(await controller.recoverUnacceptedStage(String(request.params.id), request.body));
  }));
  router.post("/sessions/:id/maintenance-stage-recovery", handle(async (request, response) => {
    response.json(await controller.recoverMaintenanceStage(String(request.params.id), request.body));
  }));
  // Export only an already-reserved request. A download never prepares, retries or renews it.
  router.get("/sessions/:id/manual-request", handle(async (request, response) => {
    const session = await controller.read(String(request.params.id));
    if (!session) { response.status(404).json({ error: "V4 validation session not found." }); return; }
    const attempt = session.attempts.find(item => item.id === session.activeAttemptId && item.status === "waiting_manual");
    if (!attempt?.preparedInput || !session.manualProvider) {
      response.status(409).json({ error: "No saved manual request is waiting. A read cannot create one." }); return;
    }
    response.setHeader("Content-Disposition", 'attachment; filename="v4-manual-request.json"');
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.json({ schemaVersion: "v4-manual-request-export-v1", sessionId: session.id, stageId: attempt.stageId,
      attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput.promptSha256,
      requestDeadlineAt: attempt.deadlineAt, sessionDeadlineAt: session.deadlineAt,
      manualProvider: effectiveManualProvider(session), preparedInput: attempt.preparedInput,
      usageNotice: "Reserved request slot only. This download does not invoke an API. Consult separate automatic-provider receipts for application dispatches and provider-reported tokens; external cost is unknown." });
  }));
  router.post("/sessions/:id/manual-response", handle(async (request, response) => {
    if (!await controller.read(String(request.params.id))) {
      response.status(404).json({ error: "V4 validation session not found." }); return;
    }
    response.json(await controller.submitManual(String(request.params.id), request.body));
  }));
  router.post("/sessions/:id/commands", handle(async (request, response) => {
    const id = String(request.params.id);
    const before = await controller.read(id);
    if (!before) {
      response.status(404).json({ error: "V4 simulation session not found." }); return;
    }
    const command = request.body as Record<string, unknown> | null;
    const explicitInterrupt = command && !Array.isArray(command) && ["pause", "stop"].includes(String(command.action))
      && typeof command.requestId === "string" && !!command.requestId.trim() && command.requestId.length <= 160
      && Object.keys(command).every(key => ["requestId", "action", "modelId"].includes(key))
      && (command.modelId === undefined || (typeof command.modelId === "string" && !!command.modelId.trim() && command.modelId.length <= 160
        && command.modelId === before.manualProvider?.modelId));
    let executionFailure: unknown;
    let executionInterruptionFailed = false;
    if (explicitInterrupt && options.beforeInterrupt && !before.commands.some(item => item.key === createHash("sha256").update(JSON.stringify(command.requestId)).digest("hex")))
      await options.beforeInterrupt(id);
    if (explicitInterrupt && options.execution && before.stageProtocolId === "manual-research-v1") {
      const key = createHash("sha256").update(JSON.stringify(command.requestId)).digest("hex");
      // Old command replay is read-only. In particular, an earlier pause must not
      // cancel a later explicitly approved execution using a new request identity.
      if (!before.commands.some(item => item.key === key)) {
        try { await options.execution.interrupt(id, { requestId: `workflow-control:${createHash("sha256").update(JSON.stringify([command.action, command.requestId])).digest("hex")}` }); }
        catch (error) { executionFailure = error; executionInterruptionFailed = true; }
      }
    }
    const saved = await controller.command(id, request.body);
    if (executionInterruptionFailed) {
      response.status(409).json({ error: `Research ${String(command?.action)} was persisted, but local execution interruption was not confirmed: ${executionFailure instanceof Error ? executionFailure.message : String(executionFailure)}`,
        controlPersisted: true, executionInterruptionConfirmed: false, session: saved });
      return;
    }
    response.json(saved);
  }));
  router.get("/sessions/:id/report", handle(async (request, response) => {
    const session = await controller.read(String(request.params.id));
    if (!session) { response.status(404).json({ error: "V4 simulation session not found." }); return; }
    if (!session.terminal) { response.status(409).json({ error: "No terminal control report has been committed." }); return; }
    response.type("text/plain").send(session.terminal.reportText);
  }));
  router.get("/sessions/:id/presentations/:stageId", handle(async (request, response) => {
    if (!options.presentation) { response.status(404).json({ error: "Presentation service is not enabled." }); return; }
    response.json(await options.presentation.readViews(String(request.params.id), String(request.params.stageId)));
  }));
  router.post("/sessions/:id/presentations/:stageId", handle(async (request, response) => {
    if (!options.presentation) { response.status(404).json({ error: "Presentation service is not enabled." }); return; }
    const body = request.body as Record<string, unknown> | null;
    if (!body || typeof body.requestId !== "string" || !body.requestId.trim()
      || (body.retry !== undefined && typeof body.retry !== "boolean")
      || Object.keys(body).some(key => !["requestId", "retry"].includes(key)))
      throw new V4ProtocolError("Presentation accepts only a request identity and an explicit local retry flag.");
    const sessionId = String(request.params.id), stageId = String(request.params.stageId);
    const receipt = await options.presentation.render(sessionId, stageId, { requestId: body.requestId, retry: body.retry as boolean | undefined });
    response.json((await options.presentation.readViews(sessionId, stageId)).find(item => item.attemptId === receipt.attemptId));
  }));
  router.get("/sessions/:id/presentations/:stageId/:attemptId/source-package", handle(async (request, response) => {
    if (!options.presentation) { response.status(404).json({ error: "Presentation service is not enabled." }); return; }
    if (Object.keys(request.query).length) throw new V4ProtocolError("Source package accepts only the saved presentation identity, not supplied paths or options.");
    const result = await options.presentation.readSourcePackage(String(request.params.id), String(request.params.stageId), String(request.params.attemptId));
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Disposition", `attachment; filename="${result.fileName}"`);
    response.setHeader("X-Source-Package-SHA256", result.sha256);
    response.type(result.contentType).send(result.bytes);
  }));
  router.get("/sessions/:id/presentations/:stageId/:attemptId/:kind/location", handle(async (request, response) => {
    if (!options.presentation) { response.status(404).json({ error: "Presentation service is not enabled." }); return; }
    if (Object.keys(request.query).length) throw new V4ProtocolError("Copy Path accepts only the registered presentation file identity, not a supplied path.");
    const kind = String(request.params.kind);
    if (!["json", "tex", "text", "pdf", "log"].includes(kind)) throw new V4ProtocolError("Unknown presentation file kind.");
    response.setHeader("Cache-Control", "no-store");
    response.json(await options.presentation.readFileLocation(String(request.params.id), String(request.params.stageId),
      String(request.params.attemptId), kind as "json" | "tex" | "text" | "pdf" | "log"));
  }));
  router.get("/sessions/:id/presentations/:stageId/:attemptId/:kind", handle(async (request, response) => {
    if (!options.presentation) { response.status(404).json({ error: "Presentation service is not enabled." }); return; }
    const kind = String(request.params.kind);
    if (!["json", "tex", "text", "pdf", "log"].includes(kind)) throw new V4ProtocolError("Unknown presentation file kind.");
    const result = await options.presentation.readFile(String(request.params.id), String(request.params.stageId),
      String(request.params.attemptId), kind as "json" | "tex" | "text" | "pdf" | "log");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.type(result.contentType).send(result.bytes);
  }));
  router.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
    if (response.headersSent) { next(error); return; }
    if (error instanceof V4WorkspaceMetadataNotFoundError) { response.status(404).json({ error: error.message }); return; }
    if (error instanceof V4PresentationNotFoundError) { response.status(404).json({ error: error.message }); return; }
    if (error instanceof V4PresentationInputError) { response.status(400).json({ error: error.message }); return; }
    if (error instanceof V4PresentationConflictError) { response.status(409).json({ error: error.message }); return; }
    if (error instanceof V4ExecutionConflictError) { response.status(409).json({ error: error.message }); return; }
    if (error instanceof V4ExecutionInputError) { response.status(400).json({ error: error.message }); return; }
    if (error instanceof V4StoreIntegrityError || error instanceof V4BlobIntegrityError) {
      response.status(500).json({ error: "V4 stored records could not be safely verified. No recovery, author call or state mutation was performed.", code: "v4_store_integrity_error" }); return;
    }
    if (error instanceof V4CommandConflictError || error instanceof V4StoreConflictError) { response.status(409).json({ error: error.message }); return; }
    if (error instanceof V4ProtocolError || error instanceof TypeError) { response.status(400).json({ error: error.message }); return; }
    next(error);
  });
  return router;
}
