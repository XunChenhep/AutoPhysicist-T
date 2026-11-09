import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { V4Controller, V4ProtocolError } from "./controller.js";
import { fingerprintForSession, subjectForSession, fixedManualProviderForCreation } from "./contract.js";
import { buildSourcePackage, readSourcePackageSeed, SOURCE_PACKAGE_LIMITS } from "./sourcePackage.js";
import { manualResearchProtocol } from "./manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS, MANUAL_RESEARCH_PROTOCOL_ID, MANUAL_RESEARCH_RESPONSE_BYTES } from "./manualResearchPolicy.js";
import { prepareExternalEvidence } from "./externalEvidence.js";
import type { V4Session } from "./types.js";
import type { createExecutionBridge } from "./executionBridge.js";
import { requireSafeSessionId } from "../services/sessionIdentity.js";
import { MODEL_CAPACITY_RESPONSE_BYTES } from "../../../shared/model-capacity.mjs";
import { FORWARD_RUNTIME_POLICY, FORWARD_RUNTIME_POLICY_BINDING } from "./forwardRuntimePolicy.js";
import { SOURCE_ASSESSMENT_BINDING } from "./sourceAssessmentPolicy.js";
import { LITERATURE_ASSESSMENT_BINDING } from "./literatureAssessmentPolicy.js";
import { IDEA_ASSESSMENT_BINDING } from "./ideaAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "./dataDerivationAssessmentPolicy.js";

type Bridge = ReturnType<typeof createExecutionBridge>;
const handle = (run: (request: Request, response: Response) => Promise<void>) => (request: Request, response: Response, next: NextFunction) => { void run(request, response).catch(next); };
const rec = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
function body(value: unknown, keys: string[]): Record<string, unknown> {
  if (!rec(value) || Object.keys(value).some(key => !keys.includes(key))) throw new V4ProtocolError("Only declared manual-validation fields are accepted.");
  return value;
}
export function manualResearchStatus(enabled: boolean, execution: boolean) {
  return { enabled, protocolId: MANUAL_RESEARCH_PROTOCOL_ID, stageIds: manualResearchProtocol.stageIds,
    manualProvider: true, automaticProvider: false, liveRetrieval: false, publicationReady: false,
    limits: MANUAL_RESEARCH_LIMITS, newSessionRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING, policy: FORWARD_RUNTIME_POLICY },
    sourceLimits: SOURCE_PACKAGE_LIMITS, responseByteLimit: MODEL_CAPACITY_RESPONSE_BYTES,
    historicalResponseByteLimit: MANUAL_RESEARCH_RESPONSE_BYTES,
    execution: { enabled: execution, approvalRequired: false, isolation: "host_execution_not_sandboxed", automaticDependencyInstall: false } };
}
/** Same controller and persisted envelopes as every other entry; no direct scientific-state mutation. */
export function createManualResearchRouter(controller: V4Controller, options: { execution?: Bridge;
  preparePdfEvidence?: (value: unknown) => Promise<Record<string, unknown>> } = {}): Router {
  const router = Router();
  router.param("id", (_request, response, next, value: string) => {
    try { if (!/^v4-[A-Za-z0-9]/.test(requireSafeSessionId(value))) throw new Error("Not a v4 identity."); next(); }
    catch { response.status(400).json({ error: "A safe v4-prefixed session id is required." }); }
  });
  const read = async (id: string): Promise<V4Session> => {
    const session = await controller.read(id);
    if (!session || session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID) throw new V4ProtocolError("This endpoint requires an existing manual-research-v1 session.");
    return session;
  };
  router.post("/manual-research/sessions", handle(async (request, response) => {
    const input = body(request.body, ["mode", "sourcePackage", "manualProvider"]);
    if (input.mode !== "simulation" || !input.sourcePackage || !input.manualProvider) throw new V4ProtocolError("Explicit validation mode, source package and pinned model-capacity declaration required.");
    const seed = await buildSourcePackage(input.sourcePackage as Parameters<typeof buildSourcePackage>[0]);
    // Supporting package members are inventory only; literature/data require explicit evidence admission.
    if (seed.files.some(file => !["source", "supporting"].includes(file.role))) throw new V4ProtocolError("Create with primary source files and optional inventory-only supporting members. Add literature/data through explicit evidence upload, with their actual access level and provenance.");
    response.status(201).json(await controller.create({ seed: seed as unknown as Record<string, unknown>, stageProtocolId: MANUAL_RESEARCH_PROTOCOL_ID, sourceAssessmentPolicy: { ...SOURCE_ASSESSMENT_BINDING },
      literatureAssessmentPolicy: { ...LITERATURE_ASSESSMENT_BINDING },
      ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING },
      dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING },
      manualProvider: fixedManualProviderForCreation(input.manualProvider), limits: MANUAL_RESEARCH_LIMITS }));
  }));
  router.get("/sessions/:id/context", handle(async (request, response) => {
    const session = await read(String(request.params.id));
    response.json({ sessionId: session.id, stageId: session.stageId, inputFingerprint: fingerprintForSession(session), subject: subjectForSession(session),
      activeAttemptId: session.activeAttemptId, terminal: session.terminal?.kind ?? null,
      artifacts: session.artifacts.map(({ id, kind, stageId, sha256, author }) => ({ id, kind, stageId, sha256, author })),
      notice: "Passive catalogue, not an author request or declaration that metadata-only artifacts were read. Prepare by explicit continue; attach evidence before that request when possible." });
  }));
  router.post("/sessions/:id/evidence", handle(async (request, response) => {
    await read(String(request.params.id));
    const input = body(request.body, ["requestId", "inputFingerprint", "evidence", "replaceWaitingAttemptId"]);
    const evidence = rec(input.evidence) && input.evidence.mediaType === "application/pdf" && options.preparePdfEvidence
      ? await options.preparePdfEvidence(input.evidence) : prepareExternalEvidence(input.evidence);
    response.json(await controller.appendEvidence(String(request.params.id), {
      requestId: input.requestId as string, inputFingerprint: input.inputFingerprint as string, content: evidence,
      ...(input.replaceWaitingAttemptId === undefined ? {} : { replaceWaitingAttemptId: input.replaceWaitingAttemptId as string }),
    }));
  }));
  router.get("/sessions/:id/artifacts/:artifactId", handle(async (request, response) => {
    const session = await read(String(request.params.id));
    const artifact = session.artifacts.find(item => item.id === request.params.artifactId);
    if (!artifact) { response.status(404).json({ error: "Artifact is not in this session." }); return; }
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Disposition", 'attachment; filename="v4-accepted-artifact.json"');
    response.json(artifact);
  }));
  router.get("/sessions/:id/source-files/:index", handle(async (request, response) => {
    const session = await read(String(request.params.id));
    const seed = readSourcePackageSeed(session.artifacts.find(item => item.author === "user_seed")?.content);
    const index = String(request.params.index);
    if (!/^(?:0|[1-9][0-9]*)$/.test(index) || !seed.files[Number(index)]) { response.status(404).json({ error: "No registered source file at that index." }); return; }
    const file = seed.files[Number(index)];
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Disposition", 'attachment; filename="v4-source-original.bin"');
    response.type(file.mediaType).send(Buffer.from(file.contentBase64, "base64"));
  }));
  router.get("/sessions/:id/scientific-report", handle(async (request, response) => {
    const session = await read(String(request.params.id));
    const report = session.artifacts.find(item => item.kind === "final_report");
    if (session.forwardRuntimePolicy && report && (report.author === "local_mechanical" || report.content.schemaVersion === "v4-limited-final-report-v1")) {
      response.status(409).json({ error: "A factual or limited Final Report is available through the final-delivery and artifact downloads; it is not an accepted scientific Final Report." }); return;
    }
    if (!report || typeof report.content.report !== "string") { response.status(409).json({ error: "No accepted authored Final Report exists. Use the terminal control report for an earlier closure or technical stop." }); return; }
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.type("text/plain").send(report.content.report);
  }));
  router.get("/sessions/:id/execution", handle(async (request, response) => {
    await read(String(request.params.id));
    if (!options.execution) { response.status(409).json({ error: "Local execution is not configured. Set an explicit absolute AUTOPHYSICIST_V4_PYTHON path before starting the backend; no PATH fallback or package install occurs." }); return; }
    response.json(await options.execution.read(String(request.params.id)));
  }));
  router.post("/sessions/:id/execution/:action", handle(async (request, response) => {
    await read(String(request.params.id));
    if (!options.execution) { response.status(409).json({ error: "Explicit local interpreter configuration is required; no code ran." }); return; }
    const id = String(request.params.id), action = String(request.params.action);
    if (action === "prepare") { body(request.body, []); response.json(await options.execution.prepare(id)); return; }
    if (action === "run") {
      // Task Start/Continue intent is the current contract; retain the exact-scope
      // legacy envelope for old clients, without requiring a second approval.
      // The bridge rejects mixed envelopes and still owns replay/attempt limits.
      const input = body(request.body, ["requestId", "approved", "scopeSha256", "riskAcknowledgement", "executionIntent"]);
      response.json(await options.execution.run(id, input as unknown as Parameters<Bridge["run"]>[1])); return;
    }
    if (action === "admit") {
      const input = body(request.body, ["runId"]);
      response.json(await options.execution.admit(id, input as { runId: string })); return;
    }
    if (action === "extend") {
      const input = body(request.body, ["requestId", "runId", "additionalMs", "expectedExecutionRevision", "expectedDeadlineAt", "expectedResearchRevision"]);
      response.json(await options.execution.extend(id, input as unknown as Parameters<Bridge["extend"]>[1])); return;
    }
    if (action === "runtime-budget-amendment") {
      const input = body(request.body, ["requestId", "inputFingerprint", "basePackageArtifactId", "basePackageArtifactSha256", "reason", "files"]);
      response.json(await options.execution.amendRuntimeBudget(id, input as unknown as Parameters<Bridge["amendRuntimeBudget"]>[1])); return;
    }
    if (action === "recover" || action === "cancel") {
      const input = body(request.body, action === "cancel" ? ["requestId", "runId"] : ["requestId"]);
      response.json(action === "cancel" ? await options.execution.cancel(id, input as { requestId: string; runId: string })
        : await options.execution.recover(id, input as { requestId: string })); return;
    }
    throw new V4ProtocolError("Unknown explicit execution action.");
  }));
  return router;
}
