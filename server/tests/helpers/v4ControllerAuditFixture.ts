/** Offline controller admission fixtures. Never import a workspace, dispatch a model, or certify science. */
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import tls from "node:tls";
import http from "node:http";
import https from "node:https";
import type { TestContext } from "node:test";
import type { Request, Response, NextFunction } from "express";
import { fixedManualProvider } from "../../../shared/model-capacity.mjs";
import { V4Controller } from "../../src/v4/controller.js";
import { V4SessionStore } from "../../src/v4/sessionStore.js";
import { createManualResearchRouter } from "../../src/v4/manualResearchRoutes.js";
import { manualResearchProtocol } from "../../src/v4/manualResearchProtocol.js";
import { V4_STAGE_IDS } from "../../src/v4/contract.js";
import type { V4ProviderRequest, V4Session } from "../../src/v4/types.js";
import { CURRENT_AUDIT_POLICY_BINDINGS, currentPolicyRequest } from "./v4CurrentPolicyRequest.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts,
  researchFixtureReceipt, researchFixtureRequest } from "./v4ResearchFixture.js";

const PREFIX = "ap-v4-controller-audit-";
const SOURCE = String.raw`\documentclass{article}\begin{document}
Synthetic controller fixture only; no scientific validation. \[q=2r\]
\end{document}`;

export const sourceAuditAnswer = () => ({ summary: "Synthetic Source reading, not scientific certification.",
  read: "all", annotations: [], notes: [], limitations: ["Synthetic controller fixture only."] });

export function controllerAuditSubmission(state: V4Session, response: unknown, requestId?: string) {
  const attempt = state.attempts.find(row => row.id === state.activeAttemptId);
  assert(attempt?.preparedInput, "A real prepared controller request is required.");
  assert.equal(attempt.status, "waiting_manual");
  return { requestId: requestId ?? `answer-${attempt.id}`, attemptId: attempt.id,
    inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput.promptSha256,
    response: typeof response === "string" ? response : JSON.stringify(response) };
}

export async function controllerAuditFixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), PREFIX));
  const store = new V4SessionStore(path.join(root, "sessions"));
  const controllers: V4Controller[] = [], requests = new Map<string, V4ProviderRequest>();
  let dispatches = 0, networkAttempts = 0, commandNumber = 0;
  const denyNetwork = () => { networkAttempts++; throw new Error("No network is allowed in the controller audit fixture."); };
  t.mock.method(globalThis, "fetch", denyNetwork);
  t.mock.method(net.Socket.prototype, "connect", denyNetwork);
  t.mock.method(tls, "connect", denyNetwork);
  for (const module of [http, https]) for (const method of ["request", "get"] as const) t.mock.method(module, method, denyNetwork);
  const provider = { mode: "simulation" as const, complete: async () => {
    dispatches++; throw new Error("No model dispatch is allowed in the controller audit fixture.");
  } };
  const protocol = { ...manualResearchProtocol, prepare(request: V4ProviderRequest) {
    const prepared = manualResearchProtocol.prepare(request);
    // Observational capture only: do not alter the request, policies, prompt or validator.
    requests.set(request.attemptId, { ...request, preparedInput: prepared });
    return prepared;
  } };
  const restart = () => {
    controllers.forEach(controller => controller.dispose());
    const controller = new V4Controller({ store: new V4SessionStore(store.rootPath), provider, stageProtocols: [protocol] });
    controllers.push(controller);
    return controller;
  };
  t.after(async () => {
    controllers.forEach(controller => controller.dispose());
    assert.equal(dispatches, 0, "Manual-only tests must never dispatch a provider.");
    assert.equal(networkAttempts, 0, "The audit must not attempt any network operation.");
    const resolved = path.resolve(root);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert(path.basename(resolved).startsWith(PREFIX));
    await fs.rm(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const controller = restart();
  const router = createManualResearchRouter(controller);
  const route = router.stack.find(item => item.route?.path === "/manual-research/sessions")?.route;
  assert(route);
  const handler = route.stack[0].handle as (req: Request, res: Response, next: NextFunction) => void;
  let status = 0;
  // Invoke the actual public creation handler, without opening an HTTP socket.
  const created = await new Promise<V4Session>((resolve, reject) => handler({ body: {
    mode: "simulation", manualProvider: fixedManualProvider("offline-controller-audit"),
    sourcePackage: { files: [{ fileName: "synthetic.tex", mediaType: "application/x-tex",
      contentBase64: Buffer.from(SOURCE).toString("base64") }] },
  } } as Request, { status(value: number) { status = value; return this; }, json(value: V4Session) { resolve(value); } } as unknown as Response, reject));
  assert.equal(status, 201);
  for (const [key, value] of Object.entries(CURRENT_AUDIT_POLICY_BINDINGS))
    assert.deepEqual(created[key as keyof V4Session], value, `Creation policy parity: ${key}`);
  const step = (engine: V4Controller, state: V4Session) => engine.command(state.id,
    { requestId: `step-${++commandNumber}`, action: "continue" });
  const request = (state: V4Session) => {
    const captured = requests.get(state.activeAttemptId ?? "");
    assert(captured, "Request must come from real controller preparation, not a synthetic request projection.");
    return captured;
  };
  return { root, store, controller, created, restart, step, request };
}

/** Explicit fixture-state injection for isolated late-stage tests, NOT accepted upstream execution. */
export async function injectSyntheticControllerStage(
  store: V4SessionStore, created: V4Session, stageId: "idea_generation" | "final_report",
): Promise<V4Session> {
  assert.equal(created.revision, 0);
  assert.equal(created.attempts.length, 0);
  const artifacts = researchFixtureInitialArtifacts();
  for (const kind of ["source_resolution_digest", "source_formula_ledger"]) {
    const index = artifacts.findIndex(row => row.kind === kind), artifact = artifacts[index];
    artifacts[index] = researchFixtureArtifact(kind, { ...artifact.content, sourceReceipt: {
      inputArtifactId: created.artifacts[0].id, inputArtifactSha256: created.artifacts[0].sha256,
      notice: "TEST FIXTURE identity only; not an executed upstream Source reading.",
    } }, artifact.stageId, artifact.id);
  }
  for (const upstream of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf("idea_generation"), V4_STAGE_IDS.indexOf(stageId))) {
    if (upstream === "program_execution") artifacts.push(researchFixtureReceipt(artifacts));
    const result = providedResearchTestResult(currentPolicyRequest(researchFixtureRequest(upstream, artifacts)));
    artifacts.push(...result.artifacts.map(row => researchFixtureArtifact(row.kind, row.content, upstream)));
  }
  const next: V4Session = { ...structuredClone(created), revision: created.revision + 1, stageId, status: "ready",
    artifacts: [...created.artifacts, ...artifacts.filter(row => row.kind !== "seed")] };
  for (const prior of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf(stageId))) {
    next.stages[prior].status = "accepted";
    next.stages[prior].reason = "TEST FIXTURE STATE INJECTION: not executed or scientifically certified.";
    next.stages[prior].acceptedArtifactIds = next.artifacts.filter(row => row.stageId === prior).map(row => row.id);
  }
  await store.commit(next.id, created.revision, next);
  return next;
}
